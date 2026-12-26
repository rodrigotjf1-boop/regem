import {
  EMPRESA_TODA, idDaObrigacao, situacaoDaObrigacao, TIPOS_DA_LISTA, type GuiaParada, type Identidade, type LinhaDaAgenda,
} from './agenda.regras';
import { aEmpresaTem, aLojaTem, disseSim, type Cadastro, type EmpresaDaAgenda, type LojaDaAgenda, type Respostas } from './cadastro-da-agenda';
import { dataDaObrigacao, guiaEsperadaAte, mesDoDia, mesEscrito, queVencem, ultimoDiaSeguro, type DataDaObrigacao } from './datas-das-obrigacoes';
import { conferirGuia, type Esperado, type ResultadoDaGuia } from './guia.regras';
import { temMarca, type GuiaNaAgenda, type LinhaGravada } from './guias-da-agenda';
import { OBRIGACOES, podeVirMaior, quemFazAObrigacao, type Contexto, type Tipo } from './obrigacoes';
import { podeVirAcima, valorEsperado, type DeOndeVem, type ValorEsperado } from './valores-da-agenda';

// UMA OBRIGAÇÃO DA AGENDA — a regra e o cadastro dizem que ela existe, quando vence e quanto deve dar (`Prevista`); o que está gravado diz o
// que já aconteceu. `montarObrigacao` junta os dois, e é a ÚNICA que faz isso: a lista, a gaveta e a gravação, já com a linha travada,
// chegam ao mesmo resultado. Funções puras.

export type Prevista = Identidade & {
  id: string;
  lojaId: string | null;
  /** A loja da conta a pagar: a dela ou, na da empresa toda, a matriz. Conta sem loja não aparece para ninguém em Contas a pagar. */
  lojaDaConta: string;
  /** De que empresa: a dela, ou a da loja. */
  empresa: string;
  nome: string;
  sub: string;
  escopo: string;
  oQueE: string;
  /** O fuso e o dia de hoje na loja (ou na empresa) dela. */
  fuso: string | null;
  hoje: string;
  daRegra: DataDaObrigacao;
  feriados: readonly string[];
  diaDaGuia: number;
  /** O CNPJ que a guia tem de trazer. */
  cnpj: string | null;
  esperado: ValorEsperado | null;
  podeVirAcima: boolean;
};

export type GuiaConferida = GuiaNaAgenda & { resultado: ResultadoDaGuia };

export type Obrigacao = Prevista & LinhaDaAgenda & {
  linha: LinhaGravada | null;
  /** As que não foram descartadas, na ordem em que chegaram. */
  guias: GuiaConferida[];
  guiaAte: string | null;
  valorDe: 'pago' | 'conta' | 'guia' | 'folha' | 'estimado' | null;
  /** O contador disse que a empresa não tem: sai da lista e das contagens, e fica no mês, com a resposta dele à vista. */
  fora: boolean;
};

export const nasContas = (g: GuiaNaAgenda): boolean => g.agora !== 'chegou' && g.agora !== 'descartada';

/** "DAS de novembro de 2026", "Parcelamento do Simples, a parcela de novembro de 2026". A empresa só entra quando há mais de uma. */
export function nomeCompleto(o: Pick<Obrigacao, 'tipo' | 'competencia' | 'nome' | 'sub' | 'lojaId' | 'escopo'>): string {
  const ano = o.competencia.slice(0, 4);
  const nome = o.tipo === 'parcelamento' ? `${o.nome}, ${o.sub.charAt(0).toLowerCase()}${o.sub.slice(1)}` : o.nome;
  const deQuem = o.lojaId === null && o.escopo !== EMPRESA_TODA ? ` (${o.escopo})` : '';
  return `${nome}${nome.includes(ano) ? '' : ` de ${ano}`}${deQuem}`;
}

export function montarObrigacao(p: Prevista, linha: LinhaGravada | null, gravadas: readonly GuiaNaAgenda[]): Obrigacao {
  const { especie } = OBRIGACOES[p.tipo];
  const vence = linha?.contadorData ?? p.daRegra.vence;
  const guias = gravadas.filter((g) => g.agora !== 'descartada');
  const naConta = guias.find((g) => g.agora === 'paga') ?? guias.find((g) => g.agora === 'lancada') ?? null;
  const pagaAqui = linha?.pagaEm ?? null;

  const conferir = (g: GuiaNaAgenda, outra: GuiaNaAgenda | null): ResultadoDaGuia => {
    const e: Esperado = {
      obrigacao: p, cnpj: p.cnpj, vence, naRegra: linha?.contadorData ? p.daRegra.vence : p.daRegra.naRegra,
      valorCentavos: p.esperado?.compara ? p.esperado.centavos : null, podeVirAcima: p.podeVirAcima,
      pagaEm: pagaAqui ?? (outra?.agora === 'paga' ? outra.pagaEm : null) ?? linha?.confirmadaEm ?? null,
      outra: outra && { valorCentavos: outra.lida.valorCentavos, vencimento: outra.lida.vencimento, lancada: nasContas(outra) },
    };
    return conferirGuia(g.lida, e, !!g.confirmada, g.fechada);
  };
  // A guia que nunca poderia valer (de outra empresa, de outro mês) não faz a certa parecer repetida, nem conta como a que chegou.
  const podem = guias.filter((g) => nasContas(g) || conferir(g, null).situacao !== 'nunca');
  const conferidas = guias.map((g): GuiaConferida => {
    const outras = podem.filter((x) => x.id !== g.id);
    return { ...g, resultado: conferir(g, outras.find(nasContas) ?? outras[0] ?? null) };
  });

  const paga = pagaAqui !== null || naConta?.agora === 'paga';
  const abertas = conferidas.filter((g) => g.agora === 'chegou');
  const confere = abertas.find((g) => g.resultado.situacao === 'confere');
  const parada: GuiaParada = paga || naConta ? null
    : guias.some((g) => g.agora === 'segurada_nas_contas') ? 'nas_contas' : confere ? 'para_lancar' : abertas.length ? 'segurada' : null;
  const guiaAte = guiaEsperadaAte(p.tipo, vence, p.diaDaGuia, p.feriados);
  const naMao = naConta ? naConta.naContaVence : parada === 'para_lancar' ? (confere?.lida.vencimento ?? null) : null;

  const chegou = podem.find((g) => g.agora === 'segurada_nas_contas') ?? confere ?? podem[0];
  const [valorCentavos, valorDe]: [number | null, Obrigacao['valorDe']] = especie !== 'pagar' ? [null, null]
    : pagaAqui ? [linha?.pagaCentavos ?? null, 'pago']
      : naConta ? [naConta.pagaCentavos ?? naConta.naContaCentavos, naConta.agora === 'paga' ? 'pago' : 'conta']
        : chegou ? [chegou.lida.valorCentavos, 'guia']
          : linha?.valorCentavos ? [linha.valorCentavos, 'folha'] : p.esperado ? [p.esperado.centavos, 'estimado'] : [null, null];

  return {
    ...p,
    situacao: situacaoDaObrigacao(
      p.tipo, { vence, guiaAte, guiaChegou: podem.length > 0, lancada: naConta !== null, paga, entregue: !!linha?.entregueEm, confirmada: !!linha?.confirmadaEm }, p.hoje,
    ),
    parada,
    naConta: naConta !== null,
    guiaVence: !paga && naMao && naMao > vence && naMao >= p.hoje ? naMao : null,
    abre: p.daRegra.abre,
    vence,
    ultimoDiaSeguro: ultimoDiaSeguro(p.tipo, vence, p.feriados),
    pagaEm: pagaAqui ?? naConta?.pagaEm ?? null,
    entregueEm: linha?.entregueEm ?? null,
    quemFaz: quemFazAObrigacao(p.tipo),
    valorCentavos,
    estimado: valorDe === 'estimado',
    podeVirMaior: podeVirMaior(p.tipo, p.competencia) && (valorDe === 'estimado' || valorDe === null),
    linha,
    guias: conferidas,
    guiaAte,
    valorDe: valorCentavos === null ? null : valorDe,
    fora: linha?.disse === 'nao_tem' && !paga && !linha.entregueEm && !guias.length,
  };
}

// ─── Quais existem ───────────────────────────────────────────────────────────────────────────────────

/** O que uma pessoa gravou de uma obrigação. */
export type Gravada = { linha: LinhaGravada; guias: readonly GuiaNaAgenda[] };
/** De quando a quando a agenda olha: as do mês e as do 13º, até o fim do mês que vem; as de uma vez por ano, um ano à frente. */
export type Janela = { de: string; ateDoMes: string; ateDoAno: string };
const DE_LONGE: ReadonlySet<Tipo> = new Set<Tipo>(['defis', 'janela_ibs_cbs', 'janela_simples', 'taxa_prefeitura']);

type Dona = { loja: LojaDaAgenda | null; empresa: EmpresaDaAgenda };
/** De quem é um lugar. Nula: a loja saiu, ou a empresa não está mais na conta. */
function dona(c: Cadastro, tipo: Tipo, lugar: string): Dona | null {
  const loja = OBRIGACOES[tipo].deQuem === 'loja' ? (c.lojas.find((l) => l.id === lugar) ?? null) : null;
  const empresa = c.empresas.find((e) => e.lugar === (loja ? loja.empresa : lugar));
  return empresa && (loja || OBRIGACOES[tipo].deQuem === 'empresa') ? { loja, empresa } : null;
}

/** A data da que tem coisa gravada e a regra não dá mais: o papel da taxa foi renovado, e a data do ano dela saiu de Vencimentos. */
const diaGravado = ({ linha, guias }: Gravada): string | null =>
  linha.contadorData ?? guias.find((g) => g.agora !== 'descartada' && g.lida.vencimento)?.lida.vencimento ?? linha.pagaEm;

/** As que a empresa tem para vencer na janela e as que alguém já mexeu, cada uma uma vez. Ainda sem o valor. */
export function quaisExistem(c: Cadastro, r: Respostas, janela: Janela, gravadas: readonly Gravada[]): { o: Identidade; daRegra: DataDaObrigacao; dona: Dona }[] {
  const achadas = new Map<string, { o: Identidade; daRegra: DataDaObrigacao; dona: Dona }>();
  const por = (o: Identidade, daRegra: DataDaObrigacao | null, d: Dona): void => {
    const id = idDaObrigacao(o);
    if (daRegra && daRegra.vence >= janela.de && !achadas.has(id)) achadas.set(id, { o, daRegra, dona: d });
  };
  for (const tipo of TIPOS_DA_LISTA) {
    const ate = DE_LONGE.has(tipo) ? janela.ateDoAno : janela.ateDoMes;
    if (OBRIGACOES[tipo].deQuem === 'empresa') {
      for (const e of c.empresas)
        if (aEmpresaTem(tipo, e, r)) for (const x of queVencem(tipo, janela.de, ate)) por({ tipo, competencia: x.competencia, lugar: e.lugar }, x.data, { loja: null, empresa: e });
      continue;
    }
    for (const l of c.lojas) {
      const empresa = c.empresas.find((e) => e.lugar === l.empresa);
      if (!empresa || !aLojaTem(tipo, l, r)) continue;
      const datas = tipo === 'taxa_prefeitura'
        ? l.taxa.datas.flatMap((dia) => queVencem(tipo, janela.de, ate, { daCidade: dia }))
        : queVencem(tipo, janela.de, ate, { feriadosDaCidade: l.feriados });
      for (const x of datas) por({ tipo, competencia: x.competencia, lugar: l.id }, x.data, { loja: l, empresa });
    }
  }
  for (const g of gravadas) {
    if (!temMarca(g.linha) && !g.guias.some((x) => x.agora !== 'descartada')) continue;
    const { tipo, competencia, lugar } = g.linha;
    const d = dona(c, tipo, lugar);
    if (d) por({ tipo, competencia, lugar }, dataDaObrigacao(tipo, competencia, { feriadosDaCidade: d.loja?.feriados, daCidade: diaGravado(g) }), d);
  }
  return [...achadas.values()];
}

/** Com o nome, o que é e o valor que se espera. */
export function prever(
  { o, daRegra, dona: d }: { o: Identidade; daRegra: DataDaObrigacao; dona: Dona }, r: Respostas, h: DeOndeVem, diaDaGuia: number,
): Prevista {
  const { loja, empresa } = d;
  const { hoje, fuso } = loja ?? empresa;
  const doMes = o.competencia.length > 4;
  const consignado = disseSim(r, empresa.lugar, 'consignado');
  const contexto: Contexto = {
    mes: doMes ? mesEscrito(o.competencia) : '', numero: doMes ? Number(o.competencia.slice(5)) : 0, ano: Number(o.competencia.slice(0, 4)), consignado,
    // Quantas pessoas a folha tem HOJE: num mês que já passou, o número seria outro.
    pessoas: loja && mesDoDia(daRegra.vence) >= mesDoDia(hoje) ? loja.pessoas : null,
  };
  const t = OBRIGACOES[o.tipo];
  return {
    ...o,
    id: idDaObrigacao(o),
    lojaId: loja?.id ?? null,
    lojaDaConta: loja?.id ?? empresa.matriz,
    empresa: empresa.lugar,
    nome: t.nome(contexto),
    sub: t.sub(contexto),
    oQueE: t.oQueE(contexto),
    escopo: loja?.nome ?? empresa.escopo,
    fuso,
    hoje,
    daRegra,
    feriados: loja?.feriados ?? [],
    diaDaGuia,
    // A taxa é de cada endereço: a guia traz o CNPJ da loja. A raiz é a mesma, e é por ela que se confere.
    cnpj: loja?.cnpj ?? empresa.cnpj,
    esperado: valorEsperado(o, d, h),
    podeVirAcima: podeVirAcima(o, consignado),
  };
}
