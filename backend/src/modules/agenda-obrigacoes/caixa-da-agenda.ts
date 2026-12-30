import { diaCurto } from '../../common/horario-da-data';
import { diasEntre } from '../../common/regras-escala';
import { normalizarNome } from '../contas-a-pagar/quem-recebe';
import { deFora, nomes } from '../fiscal-conferencia/fiscal-conferencia.textos';
import type { LeituraDoCaixa } from '../mister/mister-caixa-banco';
import { saldoVale } from '../mister/mister-indicadores';
import { EM_BANCO, type Falta } from './agenda-na-tela';
import { acabou } from './agenda.regras';
import { lojasEscritas } from './agenda.textos';
import type { Cadastro, EmpresaDaAgenda } from './cadastro-da-agenda';
import { diaEscrito } from './datas-das-obrigacoes';
import { entradasPorDiaDaSemana, type SaidaDoCaixa } from './dinheiro-da-agenda';
import type { Obrigacao } from './obrigacao-da-agenda';
import { OBRIGACOES, type Tipo } from './obrigacoes';

// DE ONDE SAI A CONTA DO CAIXA (AO-11) — o saldo e o que costuma entrar vêm dos extratos; o que sai, das contas a pagar e desta agenda, cada
// coisa uma vez só. Funções puras: a soma, dia por dia, é a do `dinheiro-da-agenda.ts`. Sem extrato ou sem folha não há conta: sai o que
// falta, com o lugar onde se resolve.

// ─── O que os extratos dizem ─────────────────────────────────────────────────────────────

export type ContaNoCaixa = {
  lojaId: string;
  loja: string;
  saldoCentavos: number;
  saldoEm: string;
  /** Quanto costuma entrar em cada dia da semana (domingo primeiro), e em quantas semanas se mediu. */
  entradas: readonly number[];
  semanas: number;
};
/** Quantos dias de extrato se lê: as 8 semanas da média, com a folga do saldo, que pode ter até uma semana. */
export const DIAS_DE_EXTRATO = 70;
const FOLGA_DO_PERIODO = 7;

/** Cada empresa precisa de um extrato que valha. A loja sem conta própria, numa empresa que tem outra, não impede: sai o aviso. */
export function oQueOExtratoDiz(l: LeituraDoCaixa, empresas: readonly EmpresaDaAgenda[], hoje: string): { contas: ContaNoCaixa[]; faltam: Falta[]; avisos: string[] } {
  const contas: ContaNoCaixa[] = [];
  const faltam: Falta[] = [];
  const avisos: string[] = [];
  const falta = (texto: string): void => {
    faltam.push({ oQue: 'extrato', texto, onde: EM_BANCO });
  };
  for (const e of empresas) {
    const daLoja = (id: string) => l.contas.find((c) => c.unidadeId === id);
    const sem = e.lojas.filter((x) => !daLoja(x.id)).map((x) => x.nome);
    if (sem.length === e.lojas.length) {
      if (sem.length) falta(`Falta o extrato do banco${empresas.length > 1 ? ` da ${e.escopo}` : ''}. Baixe em OFX, no site ou no app do banco, e importe.`);
      continue;
    }
    if (sem.length) avisos.push(`Não há extrato de ${lojasEscritas(sem)}: se ${sem.length > 1 ? 'elas têm' : 'ela tem'} conta própria no banco, o dinheiro que está lá não entrou na conta.`);
    for (const loja of e.lojas) {
      const c = daLoja(loja.id);
      if (!c) continue;
      const nome = `da ${deFora(loja.nome, 40)}`;
      if (c.saldoCentavos === null || !c.saldoEm) {
        falta(`O último extrato ${nome} não trouxe o saldo da conta. Importe outro, em OFX.`);
        continue;
      }
      if (!saldoVale(c.saldoEm, hoje)) {
        falta(`O saldo do extrato ${nome} é de ${diaCurto(c.saldoEm)}, e já passou de uma semana. Importe o de hoje.`);
        continue;
      }
      const periodos = l.periodos.filter((p) => p.contaId === c.id);
      const coberto = periodos.reduce((maior, p) => (p.ate > maior ? p.ate : maior), '');
      const ate = coberto < c.saldoEm ? coberto : c.saldoEm;
      const media = !coberto || diasEntre(ate, c.saldoEm) > FOLGA_DO_PERIODO ? null : entradasPorDiaDaSemana({
        ate, periodos, dias: l.dias.filter((d) => d.contaId === c.id), vendas: new Set(l.vendas.filter((v) => v.unidadeId === loja.id || v.unidadeId === null).map((v) => v.dia)),
      });
      if (!media) {
        falta(`O extrato ${nome} não cobre as últimas 4 semanas por inteiro. Importe um arquivo com os últimos 60 dias.`);
        continue;
      }
      contas.push({ lojaId: loja.id, loja: loja.nome, saldoCentavos: c.saldoCentavos, saldoEm: c.saldoEm, entradas: media.porDia, semanas: media.semanas });
    }
  }
  return { contas, faltam, avisos };
}

// ─── O que uma conta digitada à mão parece ser ──────────────────────────────────────────────────

/** Uma conta a pagar em aberto, a próxima de uma que se repete, ou um pagamento que o extrato ainda não mostra. */
export type Titulo = {
  id: string;
  lojaId: string | null;
  nome: string;
  categoria: string | null;
  dia: string;
  centavos: number;
  /** Ainda não é conta: é a próxima da que se repete. */
  prevista: boolean;
  fornecedorId?: string | null;
};

/**
 * Pelo nome ou, se ele não diz, pela categoria: vale a primeira linha que casa. A linha sem tipo é o que se paga à equipe e não é a folha do
 * mês: a agenda não a conhece, e ela sai do caixa por conta própria.
 */
const PELO_NOME: readonly (readonly [RegExp, readonly Tipo[]])[] = [
  [/\bfgts\b/, ['fgts']],
  [/\b(inss|darf|irrf)\b.*\b(13o?|decimo)\b|\b(13o?|decimo)\b.*\b(inss|darf|irrf)\b/, ['inss_13']],
  [/\b(inss|darf|irrf|dctfweb)\b/, ['inss_ir']],
  [/\bparcelamento\b.*\b(simples|das|impostos?|receita|divida ativa)\b/, ['parcelamento']],
  [/^(das|simples)\b|\b(guia|boleto) (do )?das\b|\bsimples nacional\b|\bimposto do simples\b/, ['das']],
  [/\b(tfe|tff|tlf|tlif)\b|\btaxa de (fiscalizacao|funcionamento|localizacao)\b/, ['taxa_prefeitura']],
  [/\b13o? salario\b|\bdecimo terceiro\b|\b(parcela|acerto) do 13o?\b/, ['decimo_1', 'decimo_2', 'decimo_variavel']],
  [/\b(vales?|adiantamentos?|ferias|rescis(ao|oes)|pro ?labore|diarias?|diaristas?|free ?lancers?|extras?|gorjetas?|comiss(ao|oes)|beneficios?|intermitentes?)\b/, []],
  [/\b(folha|salarios?|holerites?)\b|^pessoal$|\b(pagamento|despesas?|gastos?) (de|com) pessoal\b/, ['salario']],
];
export function pareceSer(t: Pick<Titulo, 'nome' | 'categoria'>): readonly Tipo[] {
  for (const texto of [t.nome, t.categoria]) {
    const achada = PELO_NOME.find(([casa]) => casa.test(normalizarNome(texto)));
    if (achada) return achada[1];
  }
  return [];
}

// ─── O que sai, cada coisa uma vez só ───────────────────────────────────────────────────────

/** Uma obrigação que sai do caixa num dia. `certo`: o valor é o da guia, o da conta ou o da folha, e não uma estimativa. */
export type SaiDaAgenda = { o: Pick<Obrigacao, 'id' | 'tipo' | 'competencia' | 'vence'>; nome: string; dia: string; centavos: number | null; certo: boolean; lojas: readonly string[] };

/** A quantos dias do vencimento a conta digitada ainda parece ser a mesma. */
const PERTO_EM_DIAS = 7;
/** Somando pelo menos esta parte do valor, as contas digitadas são ele; abaixo, são só um pedaço (o salário de uma pessoa não é a folha). */
const PARTE_QUE_BASTA = 0.7;
/** Sem o valor destas, a conta diria que o caixa cobre uma folha que ela não viu. */
const SEM_ELA_NAO_HA_CONTA: ReadonlySet<Tipo> = new Set<Tipo>(['salario', 'decimo_1', 'decimo_2']);

const daFolha = (tipo: Tipo): boolean => OBRIGACOES[tipo].area === 'folha';
const soma = (L: readonly { centavos: number | null }[]): number => L.reduce((s, x) => s + (x.centavos ?? 0), 0);
const eAMesma = (t: Titulo, i: Pick<SaiDaAgenda, 'o' | 'dia' | 'lojas'>): boolean =>
  pareceSer(t).includes(i.o.tipo) && (t.lojaId === null || i.lojas.includes(t.lojaId)) && [i.o.vence, i.dia].some((dia) => Math.abs(diasEntre(t.dia, dia)) <= PERTO_EM_DIAS);
/** 'A conta "DAS" parece' ou 'As contas "Salário do João" e "Salário da Ana" parecem'. */
const asContas = (L: readonly Titulo[]): string =>
  `${L.length > 1 ? 'As contas' : 'A conta'} ${nomes([...new Set(L.map((t) => `"${deFora(t.nome, 40)}"`))])} ${L.length > 1 ? 'parecem' : 'parece'}`;

/** Como os avisos chamam a agenda. Na tela dela é "desta agenda"; o caixa de 90 dias, que é outra tela, diz o nome. Nulo: não se diz. */
export type FalaDaAgenda = {
  de: string;
  em: string;
  /** Onde se dá a baixa que falta. */
  nasContas: string;
  naAgenda: string;
  semRegime: ((dela: string) => string) | null;
  semGente: ((dela: string, varias: boolean) => string) | null;
};
const FALA_DA_AGENDA: FalaDaAgenda = {
  de: 'desta agenda', em: 'nesta agenda', nasContas: 'lá', naAgenda: 'aqui',
  semRegime: (dela) => `Os impostos ${dela} não estão nesta agenda, e ficam fora da conta.`,
  semGente: (dela, varias) => `Ninguém ${dela} está de carteira assinada no cadastro: a conta não tem salário${varias ? ' dela' : ''}.`,
};

/** De que conta a pagar veio cada saída. A que não está aqui é só da agenda. */
export type DeQueConta = ReadonlyMap<SaidaDoCaixa, Titulo>;

/**
 * As obrigações e as contas a pagar numa lista só, sem contar duas vezes a que alguém digitou lá e que é uma desta agenda. Com o valor certo
 * aqui, vale o daqui; se a agenda só estima, vale o que foi digitado, a não ser que seja só um pedaço.
 */
export function semContarDuasVezes(
  itens: readonly SaiDaAgenda[], titulos: readonly Titulo[], paga: boolean, fala: Pick<FalaDaAgenda, 'de'> = FALA_DA_AGENDA,
): { saidas: SaidaDoCaixa[]; semValor: SaiDaAgenda[]; avisos: string[]; daConta: DeQueConta } {
  const livres = new Set(titulos);
  const saidas: SaidaDoCaixa[] = [];
  const semValor: SaiDaAgenda[] = [];
  const avisos: string[] = [];
  const deQual = new Map<SaidaDoCaixa, Titulo>();
  const daConta = (t: Titulo, de: readonly SaiDaAgenda[]): SaidaDoCaixa => {
    const sai: SaidaDoCaixa = {
      dia: t.dia, nome: deFora(t.nome, 60), centavos: t.centavos, estimado: t.prevista, paga, ids: paga ? [] : de.map((i) => i.o.id), folha: !paga && pareceSer(t).some(daFolha),
    };
    deQual.set(sai, t);
    return sai;
  };
  for (const vez of new Set(itens.map((i) => `${i.o.tipo}.${i.o.competencia}`))) {
    const grupo = itens.filter((i) => `${i.o.tipo}.${i.o.competencia}` === vez);
    const dele = [...livres].filter((t) => grupo.some((i) => eAMesma(t, i)));
    // A conta sem loja pode ser a de todas: aí a comparação é com a soma delas.
    const partes = dele.some((t) => t.lojaId === null) ? [{ is: grupo, ts: dele }] : grupo.map((i) => ({ is: [i], ts: dele.filter((t) => eAMesma(t, i)) }));
    for (const { is, ts } of partes) {
      const valemAsContas = ts.length > 0 && is.some((i) => !i.certo) && soma(ts) >= soma(is) * PARTE_QUE_BASTA;
      for (const t of ts) livres.delete(t);
      if (ts.length) avisos.push(`${asContas(ts)} ser ${nomes(is.map((i) => i.nome))}: contei uma vez só, pelo valor ${valemAsContas ? 'de Contas a pagar' : fala.de}.`);
      if (valemAsContas) {
        saidas.push(...ts.map((t) => daConta(t, is)));
        continue;
      }
      for (const i of is)
        if (i.centavos === null) semValor.push(i);
        else saidas.push({ dia: i.dia, nome: i.nome, centavos: i.centavos, estimado: !i.certo, paga, ids: paga ? [] : [i.o.id], folha: !paga && daFolha(i.o.tipo) });
    }
  }
  return { saidas: [...saidas, ...[...livres].map((t) => daConta(t, []))], semValor, avisos, daConta: deQual };
}

/** Tudo o que sai de hoje até `ate`, com o que já foi pago depois do dia do extrato: o saldo do banco ainda não sabia. */
export function saidasDoCaixa(o: {
  hoje: string; ate: string; cadastro: Cadastro; obrigacoes: readonly Obrigacao[]; contas: readonly Pick<ContaNoCaixa, 'lojaId' | 'saldoEm'>[];
  abertos: readonly Titulo[]; pagos: readonly Titulo[]; fala?: FalaDaAgenda;
}): { saidas: SaidaDoCaixa[]; faltam: Falta[]; semValor: SaiDaAgenda[]; avisos: string[]; daConta: DeQueConta } {
  const { lojas, empresas } = o.cadastro;
  const fala = o.fala ?? FALA_DA_AGENDA;
  const lojasDaEmpresa = (lugar: string | undefined): string[] => empresas.find((e) => e.lugar === lugar)?.lojas.map((l) => l.id) ?? [];
  const sai = (x: Obrigacao, dia: string, centavos: number | null, certo = true): SaiDaAgenda => ({
    o: x, dia, centavos, certo: certo && centavos !== null, lojas: x.lojaId ? [x.lojaId] : lojasDaEmpresa(x.empresa),
    nome: (x.lojaId ? lojas : empresas).length > 1 ? `${x.nome} (${deFora(x.escopo, 40)})` : x.nome,
  });
  /** O dia do saldo de onde o dinheiro saiu: o da conta da loja; sem ela, o das outras da mesma empresa; sem loja, o mais antigo de todos. */
  const diaDoSaldo = (ids: readonly string[]): string => {
    const maisAntigo = (L: readonly string[] | null): string | undefined => o.contas.filter((c) => !L || L.includes(c.lojaId)).map((c) => c.saldoEm).sort()[0];
    return maisAntigo(ids) ?? maisAntigo(ids.flatMap((id) => lojasDaEmpresa(lojas.find((l) => l.id === id)?.empresa))) ?? maisAntigo(null) ?? o.hoje;
  };
  const pagos = o.pagos.filter((t) => t.dia > diaDoSaldo(t.lojaId ? [t.lojaId] : []));
  const aPagar = o.obrigacoes.filter((x) => !x.fora && OBRIGACOES[x.tipo].especie === 'pagar');

  // A guia que já virou conta sai pela conta: é lá que o valor e o dia podem ter mudado.
  const daGuia = new Set<Titulo>();
  const emAberto = aPagar.filter((x) => !acabou(x.situacao) && x.vence <= o.ate).map((x) => {
    const conta = o.abertos.find((t) => x.guias.some((g) => g.agora === 'lancada' && g.tituloId === t.id));
    if (conta) daGuia.add(conta);
    return conta ? sai(x, conta.dia, conta.centavos) : sai(x, x.vence, x.valorCentavos, !x.estimado);
  }).sort((a, b) => (a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : 0));
  // O que está pago de um lado só: a baixa foi dada aqui e a conta ficou aberta lá, ou o contrário.
  const pagasAqui = aPagar.flatMap((x) => (x.linha?.pagaEm ? [sai(x, x.linha.pagaEm, x.linha.pagaCentavos)] : []));
  const soAbertasLa = o.abertos.filter((t) => !daGuia.has(t) && pagasAqui.some((i) => eAMesma(t, i)));
  const soAbertasAqui = emAberto.filter((i) => {
    const ts = pagos.filter((t) => eAMesma(t, i));
    return ts.length > 0 && (i.centavos === null ? !SEM_ELA_NAO_HA_CONTA.has(i.o.tipo) : soma(ts) >= i.centavos * PARTE_QUE_BASTA);
  });

  const abertas = semContarDuasVezes(emAberto.filter((i) => !soAbertasAqui.includes(i)), o.abertos.filter((t) => !daGuia.has(t) && !soAbertasLa.includes(t)), false, fala);
  const jaPagas = semContarDuasVezes(pagasAqui.filter((i) => i.dia > diaDoSaldo(i.lojas)), pagos, true, fala);

  const trava = (i: SaiDaAgenda): boolean => i.centavos === null && SEM_ELA_NAO_HA_CONTA.has(i.o.tipo);
  const faltam = emAberto.filter(trava).map((i): Falta => ({
    oQue: 'folha', texto: `Falta o valor: ${i.nome}, para ${diaEscrito(i.o.vence)}. Informe o total da folha que o contador mandou.`, onde: null, obrigacaoId: i.o.id,
  }));
  const semValor = abertas.semValor.filter((i) => !trava(i));
  const vencidas = abertas.saidas.filter((s) => s.dia < o.hoje).map((s) => s.nome);
  const deCada = (e: EmpresaDaAgenda): string => (empresas.length > 1 ? `da ${e.escopo}` : 'da empresa');
  const avisos = [
    ...abertas.avisos,
    ...jaPagas.avisos,
    ...(soAbertasLa.length ? [`${asContas(soAbertasLa)} ser o que já teve baixa ${fala.em}, e não saiu de novo. Se for, dê baixa ${fala.nasContas} também.`] : []),
    ...(soAbertasAqui.length ? [`Parece já pago em Contas a pagar, e não saiu de novo: ${nomes(soAbertasAqui.map((i) => i.nome))}. Se foi, dê baixa ${fala.naAgenda} também.`] : []),
    ...(vencidas.length ? [`Já venceu, e a conta tira hoje: ${nomes(vencidas)}. Se já foi pago, dê baixa, e sai daqui.`] : []),
    ...(jaPagas.semValor.length ? [`Teve baixa sem o valor, depois do dia do extrato, e ficou fora da conta: ${nomes(jaPagas.semValor.map((i) => i.nome))}.`] : []),
    ...(semValor.length ? [`Ainda sem valor, e fora da conta: ${nomes(semValor.map((i) => `${i.nome}, para ${diaEscrito(i.o.vence)}`))}.`] : []),
    ...empresas.filter((e) => !e.regime.cobre).flatMap((e) => fala.semRegime?.(deCada(e)) ?? []),
    ...empresas.filter((e) => !e.empregados).flatMap((e) => fala.semGente?.(deCada(e), empresas.length > 1) ?? []),
  ];
  return { saidas: [...abertas.saidas, ...jaPagas.saidas], faltam, semValor, avisos, daConta: new Map([...abertas.daConta, ...jaPagas.daConta]) };
}

// ─── Como a conta se faz ────────────────────────────────────────────────────────────────

/** De onde sai cada número, para a pessoa ler embaixo da conta. */
export function comoSeFazOCaixa(contas: readonly ContaNoCaixa[]): string {
  const dias = contas.map((c) => c.saldoEm).sort();
  const semanas = contas.map((c) => c.semanas).sort((a, b) => a - b);
  const [menos, mais] = [semanas[0] ?? 8, semanas[semanas.length - 1] ?? 8];
  return [
    `A conta usa o saldo do extrato ${dias.length ? `importado até ${diaCurto(dias[0])}` : 'do banco'}, o que costuma entrar em cada dia da semana`,
    `(a média das últimas ${menos === mais ? menos : `${menos} a ${mais}`} semanas, sem transferência entre contas nem o que não é da loja), as contas a pagar lançadas e esta agenda.`,
    'Compra paga na hora e conta que ainda não foi lançada ficam de fora. O Regem mostra o dia e quanto falta; o que pagar primeiro é com você.',
  ].join(' ');
}
