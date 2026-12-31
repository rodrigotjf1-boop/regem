// CONTAS DE CONSUMO (fase LP4; protótipo `mockups/regem-lucro-do-prato-e-taxas.html`, LP-11 a LP-13): o que a porta `/lucro-do-prato/consumo`
// devolve e as frases puras da tela. A situação, as partes da diferença e a ordem são do servidor: aqui só se escreve por extenso. Para o gerente,
// todo valor em reais já chega nulo. O `npm run check:taxas-e-consumo` compara com a porta.
import { diaBr, emLista, emReais, nomeDoMes, quantos } from './conciliacao';
import { dataHoraNaLoja, hojeNaLoja } from './hoje-na-loja';
import { lerValorDigitado } from './valor-digitado';

// ─── O que a porta devolve ───────────────────────────────────────────────────

export type TipoDeConsumo = 'luz' | 'agua' | 'gas';
export type SituacaoDaConta = 'subiu' | 'desceu' | 'normal' | 'sem_comparar';
export type ChaveDaParte = 'reajuste' | 'consumo' | 'bandeira' | 'iluminacao' | 'separar';
export type FaltaParaSeparar = 'bandeira' | 'iluminacao' | 'faixas' | 'consumo';
export type ParteDaDiferenca = { chave: ChaveDaParte; centavos: number };
export type MedidaDaConta = { mes: string; nome: string; dias: number; consumo: string; porDia: string; centavos: number | null };
export type PedacosDaLuz = { energiaCentavos: number | null; bandeiraCentavos: number | null; bandeiraCor: string | null; iluminacaoCentavos: number | null };
export type ContaNaTela = {
  chave: string;
  unidadeId: string;
  loja: string;
  tipo: TipoDeConsumo;
  nome: string;
  agora: MedidaDaConta;
  antes: MedidaDaConta | null;
  /** Quanto o consumo por dia mudou, em décimos de %. */
  mudouDecimos: number | null;
  situacao: SituacaoDaConta;
  /** A última conta lida já tem mais de dois meses. */
  antiga: boolean;
  texto: string;
  vendaPct: number | null;
  papelId: string | null;
  porQue: { diferencaCentavos: number; partes: ParteDaDiferenca[]; falta: FaltaParaSeparar[] } | null;
  luz: { agora: PedacosDaLuz; antes: PedacosDaLuz | null } | null;
  branca: { hojeCentavos: number; brancaCentavos: number; diferencaCentavos: number } | null;
};
export type LeituraNaTela = { numero: string; em: string; por: string | null };
export type AguaDaNoite = { litros: number; oQue: 'parado' | 'quase_nada' | 'correu' };
export type RelogioNaTela = {
  id: string;
  versao: number;
  unidadeId: string;
  loja: string;
  motivo: 'conta' | 'semana' | 'pessoa';
  porQue: string;
  passo: 'fechar' | 'abrir' | 'feito';
  /** A primeira foto é de uma noite que já passou. */
  refazer: boolean;
  pedidoEm: string;
  fechou: LeituraNaTela | null;
  abriu: LeituraNaTela | null;
  agua: AguaDaNoite | null;
  resolvidoEm: string | null;
  resolvidoPor: string | null;
};
export type QuedasDoMes = {
  mes: string;
  nome: string;
  quedas: { id: string; caiuEm: string; voltouEm: string; duracao: string }[];
  minutos: number;
  total: string;
  descontoCentavos: number | null;
  /** O computador desligou ou reiniciou, ou não deu para saber: fica fora da soma. */
  foraDaConta: number;
};
export type InternetNaTela = {
  unidadeId: string;
  loja: string;
  temServidor: boolean;
  semSinalDesde: string | null;
  contrato: { mensalCentavos: number | null; fidelidadeAte: string | null; avisarEm: string | null; acabando: boolean; acabou: boolean; versao: number; quem: string | null } | null;
  meses: QuedasDoMes[];
  proposta: string | null;
};
export type ContaQueNaoChegou = { unidadeId: string; loja: string; nome: string; esperada: string };
export type AparelhoQueimado = { casoId: string; unidadeId: string; loja: string; aparelho: string };
export type PedeNoConsumo = { tipo: 'agua_correu' | 'fotos' | 'olhar' | 'nao_chegou' | 'aparelho' | 'fidelidade'; alvo: string; titulo: string; texto: string };
export type TelaDoConsumo = {
  vista: 'presidente' | 'gerente';
  hoje: string;
  leitorLigado: boolean;
  lojas: { id: string; nome: string }[];
  contas: ContaNaTela[];
  naoChegaram: ContaQueNaoChegou[];
  relogios: RelogioNaTela[];
  internet: InternetNaTela[];
  aparelhos: AparelhoQueimado[];
  faixa: { tom: 'crit' | 'warn' | 'info' | 'ok'; titulo: string; texto: string };
  pede: PedeNoConsumo[];
  horariosDaBranca: { nome: string; parte: number; preco: number }[];
  ajuste: { consumoAcima: number; aguaSemanal: boolean; somarQuedas: boolean } | null;
};
export type FotoLida = { numero: string | null; motivo: 'lida' | 'sem_numero' | 'sem_leitura' | 'demorou'; texto: string };
export type ContratoDaInternet = { loja: string; mensalCentavos: number | null; fidelidadeAte: string | null; versao: number };

// ─── A lista das contas ──────────────────────────────────────────────────────

type Tom = 'ok' | 'aviso' | 'critico' | 'info' | 'neutro';
type Situacao = { rotulo: string; tom: Tom };
const SITUACAO_DA_CONTA: Readonly<Record<SituacaoDaConta, Situacao>> = {
  subiu: { rotulo: 'Gastou mais', tom: 'aviso' }, desceu: { rotulo: 'Gastou menos', tom: 'ok' }, normal: { rotulo: 'Normal', tom: 'ok' }, sem_comparar: { rotulo: 'Sem comparar', tom: 'neutro' },
};
export type LinhaDoConsumo = {
  chave: string;
  loja: string;
  nome: string;
  /** "Dezembro de 2026". Nulo: a conta não chegou, ou é a internet. */
  mes: string | null;
  consumo: string | null;
  centavos: number | null;
  texto: string;
  situacao: Situacao;
  /** O que o "Abrir" da linha abre. Nulo: não há o que abrir. */
  abre: { qual: 'conta' | 'internet'; alvo: string } | null;
};

const quando = (iso: string): string => dataHoraNaLoja(iso);
const quedasEm = (m: QuedasDoMes, hoje: string): string => `${quantos(m.quedas.length, 'queda', 'quedas')} em ${nomeDoMes(m.mes, hoje)}, ${m.total} no total.`;

/** O que o Regem sabe da internet da loja, numa frase. */
export function resumoDaInternet(i: Pick<InternetNaTela, 'semSinalDesde' | 'meses' | 'temServidor'>, hoje: string): { texto: string; situacao: Situacao } {
  if (i.semSinalDesde) return { texto: `O servidor da loja está sem falar com o Regem desde ${quando(i.semSinalDesde)}. Ainda não dá para saber se é a internet.`, situacao: { rotulo: 'Sem sinal', tom: 'aviso' } };
  if (!i.meses.length) return { texto: 'A soma das quedas está desligada nos ajustes.', situacao: { rotulo: 'Sem somar', tom: 'neutro' } };
  const com = i.meses.find((m) => m.quedas.length);
  if (com) return { texto: quedasEm(com, hoje), situacao: { rotulo: 'Teve queda', tom: 'info' } };
  if (!i.temServidor) return { texto: 'Esta loja não tem o servidor do Regem. É por ele que eu vejo as quedas.', situacao: { rotulo: 'Sem ver', tom: 'neutro' } };
  return { texto: `Nenhuma queda desde o começo de ${nomeDoMes(i.meses[i.meses.length - 1].mes, hoje)}.`, situacao: { rotulo: 'Normal', tom: 'ok' } };
}

/** Uma linha por conta, na ordem das lojas: as lidas, as que não chegaram e a internet. */
export function linhasDoConsumo(t: Pick<TelaDoConsumo, 'contas' | 'naoChegaram' | 'internet' | 'hoje'>): LinhaDoConsumo[] {
  return t.internet.flatMap((i) => {
    const daLoja = <T extends { unidadeId: string }>(xs: readonly T[]) => xs.filter((x) => x.unidadeId === i.unidadeId);
    const { texto, situacao } = resumoDaInternet(i, t.hoje);
    return [
      ...daLoja(t.contas).map((c): LinhaDoConsumo => ({
        chave: c.chave, loja: c.loja, nome: c.nome, mes: c.agora.nome, consumo: `${c.agora.consumo} em ${quantos(c.agora.dias, 'dia', 'dias')}`, centavos: c.agora.centavos, texto: c.texto,
        situacao: c.antiga ? { rotulo: 'Conta antiga', tom: 'neutro' } : SITUACAO_DA_CONTA[c.situacao], abre: { qual: 'conta', alvo: c.chave },
      })),
      ...daLoja(t.naoChegaram).map((n): LinhaDoConsumo => ({
        chave: `${n.unidadeId}:falta:${n.nome}`, loja: n.loja, nome: n.nome, mes: null, consumo: null, centavos: null, texto: `Costuma chegar até ${diaBr(n.esperada, t.hoje)}.`,
        situacao: { rotulo: 'Não chegou', tom: 'critico' }, abre: null,
      })),
      { chave: `${i.unidadeId}:internet`, loja: i.loja, nome: 'Internet', mes: null, consumo: null, centavos: i.contrato?.mensalCentavos ?? null, texto, situacao, abre: { qual: 'internet', alvo: i.unidadeId } },
    ];
  });
}

// ─── A gaveta de uma conta ───────────────────────────────────────────────────

/** 74 → "7,4%". */
export const decimosEmTexto = (d: number): string => `${(Math.abs(d) / 10).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
const BANDEIRA: Readonly<Record<string, string>> = { verde: 'verde', amarela: 'amarela', vermelha: 'vermelha', vermelha_1: 'vermelha 1', vermelha_2: 'vermelha 2' };
export const nomeDaBandeira = (cor: string): string => BANDEIRA[cor] ?? cor.replace(/_/g, ' ');

export function topoDaConta(c: ContaNaTela): { tom: 'aviso' | 'info' | 'ok'; titulo: string; texto: string } {
  if (!c.antes || c.mudouDecimos === null) return { tom: 'info', titulo: 'Ainda não há outra conta para comparar', texto: 'Quando a conta de outro mês for lida, a diferença aparece aqui.' };
  const porDia = c.mudouDecimos === 0 ? 'O consumo por dia é o mesmo.' : `O consumo por dia ${c.mudouDecimos > 0 ? 'subiu' : 'caiu'} ${decimosEmTexto(c.mudouDecimos)}.`;
  const tom = c.situacao === 'subiu' ? 'aviso' : 'info';
  if (!c.porQue) return { tom, titulo: porDia.slice(0, -1), texto: `Contra ${c.antes.nome.toLowerCase()}.` };
  const d = c.porQue.diferencaCentavos;
  return { tom, titulo: d === 0 ? 'O mesmo valor' : `${d > 0 ? 'Subiu' : 'Caiu'} ${emReais(Math.abs(d))}`, texto: `${porDia} Contra ${c.antes.nome.toLowerCase()}.` };
}

const FALTA: Readonly<Record<FaltaParaSeparar, string>> = {
  bandeira: 'o valor da bandeira, que uma das contas não trouxe', iluminacao: 'a iluminação da rua dos dois meses', faixas: '', consumo: 'o consumo da conta de antes',
};
function textoDaParte(c: ContaNaTela, p: ParteDaDiferenca): { titulo: string; texto: string } {
  const [a, b] = [c.antes!, c.agora];
  if (p.chave === 'reajuste') return { titulo: p.centavos > 0 ? 'Reajuste da distribuidora' : 'O preço da energia', texto: `O preço de cada kWh ${p.centavos > 0 ? 'subiu' : 'caiu'}.` };
  if (p.chave === 'consumo') return { titulo: 'Consumo', texto: `Antes, ${a.consumo} em ${quantos(a.dias, 'dia', 'dias')}. Agora, ${b.consumo} em ${quantos(b.dias, 'dia', 'dias')}.` };
  if (p.chave === 'iluminacao') return { titulo: 'Iluminação da rua', texto: 'A prefeitura cobra junto.' };
  if (p.chave === 'bandeira') {
    const [de, para] = [c.luz?.antes?.bandeiraCor, c.luz?.agora.bandeiraCor];
    return { titulo: 'Bandeira', texto: !de || !para ? 'O valor dela mudou de uma conta para a outra.' : de === para ? `A cor é a mesma, ${nomeDaBandeira(para)}, e o valor mudou.` : `De ${nomeDaBandeira(de)} para ${nomeDaBandeira(para)}.` };
  }
  const falta = (c.porQue?.falta ?? []).map((f) => FALTA[f]).filter(Boolean);
  const daFaixa = c.tipo === 'agua' ? 'O preço de cada metro muda com a faixa de consumo, e a conta lida não diz quanto.' : 'O preço também mudou, e a conta lida não diz quanto.';
  return { titulo: 'Não deu para separar', texto: falta.length ? `Falta ${emLista(falta)}.` : daFaixa };
}
/** As partes da diferença, na ordem do servidor. Somam sempre a diferença. */
export const linhasDoPorQue = (c: ContaNaTela): { chave: ChaveDaParte; titulo: string; texto: string; centavos: number }[] =>
  c.antes && c.porQue ? c.porQue.partes.map((p) => ({ chave: p.chave, centavos: p.centavos, ...textoDaParte(c, p) })) : [];

export type LinhaDaConta = { oQue: string; antes: string | null; agora: string };
/** A conta de agora ao lado da de antes. O que não veio na conta aparece com esse nome, e nunca como zero. */
export function linhasDaConta(c: ContaNaTela): LinhaDaConta[] {
  const linha = (oQue: string, valor: (m: MedidaDaConta, luz: PedacosDaLuz | null) => string): LinhaDaConta => ({
    oQue, antes: c.antes && valor(c.antes, c.luz?.antes ?? null), agora: valor(c.agora, c.luz?.agora ?? null),
  });
  const ou = (centavos: number | null | undefined, sem: string) => (centavos === null || centavos === undefined ? sem : emReais(centavos));
  return [
    linha('Consumo', (m) => m.consumo),
    linha('Dias', (m) => String(m.dias)),
    linha('Por dia', (m) => m.porDia),
    ...(c.luz
      ? [
          linha('Energia', (_m, l) => ou(l?.energiaCentavos, 'Falta separar')),
          linha('Bandeira', (_m, l) => `${ou(l?.bandeiraCentavos, 'Não veio na conta')}${l?.bandeiraCor ? `, ${nomeDaBandeira(l.bandeiraCor)}` : ''}`),
          linha('Iluminação da rua', (_m, l) => ou(l?.iluminacaoCentavos, 'Falta dizer')),
        ]
      : []),
    ...(c.agora.centavos !== null || c.antes?.centavos ? [linha('Total', (m) => ou(m.centavos, 'Não veio na conta'))] : []),
  ];
}

const OLHAR: Readonly<Record<TipoDeConsumo, string>> = {
  luz: 'Vale olhar a porta da câmara fria e o que fica ligado à noite.',
  agua: 'Vale olhar torneira, descarga e vazamento.',
  gas: 'Vale olhar a mangueira, o registro e o que fica aceso sem uso. Chama amarela gasta mais.',
};
/** O que dá para fazer com esta conta. */
export function oQueDaParaFazer(c: ContaNaTela): string[] {
  const partes = c.porQue?.partes ?? [];
  const deTodos = partes.filter((p) => (p.chave === 'reajuste' || p.chave === 'bandeira') && p.centavos > 0).map((p) => p.chave);
  return [
    ...(c.situacao === 'subiu' ? [OLHAR[c.tipo]] : []),
    ...(deTodos.length === 2 ? ['Nada com o reajuste nem com a bandeira: valem para todos.'] : deTodos.length ? [`Nada com ${deTodos[0] === 'reajuste' ? 'o reajuste: vale' : 'a bandeira: vale'} para todos.`] : []),
    ...(c.porQue?.falta.includes('iluminacao') ? ['Copie da conta a iluminação da rua, aqui em cima. Com ela, eu separo o consumo do reajuste.'] : []),
    ...(c.tipo === 'agua' ? ['Feche o registro ao sair hoje. Se o relógio parar, é na loja.', 'O comércio paga mais caro por metro quanto mais gasta.'] : []),
  ];
}
/** "No horário caro, no começo da noite: 18% do consumo, a 1,9 vez o preço de hoje." */
export const linhaDoHorario = (h: TelaDoConsumo['horariosDaBranca'][number]): string =>
  `${h.nome}: ${h.parte}% do consumo, a ${(h.preco / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} ${h.preco < 200 ? 'vez' : 'vezes'} o preço de hoje.`;
export const vendaNoPeriodo = (pct: number): string => (Math.round(pct) === 0 ? 'A venda por dia ficou igual no mesmo período.' : `A venda por dia ${pct > 0 ? 'subiu' : 'caiu'} ${Math.abs(Math.round(pct))}% no mesmo período.`);

/** O que a pessoa escreveu no campo de reais. `undefined`: não é um valor. Nulo: ela deixou vazio. */
export function centavosDoCampo(texto: string): number | null | undefined {
  const v = lerValorDigitado(texto);
  if (v === null) return null;
  return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : undefined;
}
export const reaisNoCampo = (centavos: number | null): string => (centavos === null ? '' : (centavos / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

// ─── O relógio da água ───────────────────────────────────────────────────────

export const litros = (n: number): string => `${n.toLocaleString('pt-BR')} ${n === 1 ? 'litro' : 'litros'}`;
/** Em que pé está a noite medida, em uma linha. */
export function resumoDoRelogio(r: RelogioNaTela): { tom: 'aviso' | 'ok' | 'info'; titulo: string; texto: string } {
  if (r.agua) {
    if (r.agua.oQue === 'correu')
      return r.resolvidoEm
        ? { tom: 'ok', titulo: `Passaram ${litros(r.agua.litros)}, e já foi resolvido`, texto: `${r.resolvidoPor ? `${r.resolvidoPor} disse` : 'Disseram'} em ${quando(r.resolvidoEm)}. Para ter certeza, meça outra noite.` }
        : { tom: 'aviso', titulo: 'Correu água com a loja fechada', texto: `Foram ${litros(r.agua.litros)}. Pode ser vazamento, descarga ou máquina de gelo. Quem confirma é o encanador.` };
    return r.agua.oQue === 'parado'
      ? { tom: 'ok', titulo: 'O relógio ficou parado', texto: 'Nenhuma água passou com a loja fechada.' }
      : { tom: 'ok', titulo: `Passaram só ${litros(r.agua.litros)}`, texto: 'É pouco. Se quiser ter certeza, meça outra noite.' };
  }
  if (r.passo === 'abrir') return { tom: 'info', titulo: 'Falta a foto de amanhã cedo', texto: 'Ao abrir, antes de usar a água.' };
  return r.refazer
    ? { tom: 'aviso', titulo: 'A primeira foto já passou da noite dela', texto: 'A loja abriu no meio. Tire outra hoje, ao fechar.' }
    : { tom: 'info', titulo: 'Falta a foto de hoje, ao fechar', texto: 'Depois dela, a de amanhã, ao abrir, antes de usar a água.' };
}
export const linhaDaFoto = (l: LeituraNaTela): string => [`${l.numero} m³, em ${quando(l.em)}`, l.por].filter(Boolean).join('. ');
/** Só o que aparece num relógio de água: números, ponto e vírgula. */
export const limparNumero = (texto: string): string => texto.replace(/[^\d.,]/g, '').slice(0, 20);
/** O de uma loja que interessa agora: o pedido aberto; sem ele, a última noite medida. */
export const relogioDaLoja = (relogios: readonly RelogioNaTela[], unidadeId: string): RelogioNaTela | null => {
  const dela = relogios.filter((r) => r.unidadeId === unidadeId);
  return dela.find((r) => r.passo !== 'feito') ?? dela[0] ?? null;
};

/** O que a pessoa acabou de mandar vale até a tela ler de novo: entra no lugar do de antes, ou na frente quando o pedido é novo. */
export function comOMaisNovo(relogios: readonly RelogioNaTela[], mandado: RelogioNaTela | null): RelogioNaTela[] {
  if (!mandado) return [...relogios];
  if (!relogios.some((r) => r.id === mandado.id)) return [mandado, ...relogios];
  return relogios.map((r) => (r.id === mandado.id && mandado.versao > r.versao ? mandado : r));
}

// ─── A internet ──────────────────────────────────────────────────────────────

/** "12/12, 20:10 até 22:20". O dia da volta só aparece quando é outro. */
export function linhaDaQueda(q: QuedasDoMes['quedas'][number]): string {
  const hora = dataHoraNaLoja(q.voltouEm, { hour: '2-digit', minute: '2-digit' });
  return `${quando(q.caiuEm)} até ${hojeNaLoja(new Date(q.caiuEm)) === hojeNaLoja(new Date(q.voltouEm)) ? hora : quando(q.voltouEm)}`;
}
export const foraDaSoma = (n: number): string => `${n === 1 ? 'Mais uma vez a loja ficou' : `Mais ${n} vezes a loja ficou`} sem sinal, e não entrou na conta: foi o computador, ou não deu para saber.`;
/** O que fazer com a fidelidade. */
export function fraseDaFidelidade(c: NonNullable<InternetNaTela['contrato']>, hoje: string): { tom: 'aviso' | 'info'; texto: string } | null {
  if (!c.fidelidadeAte) return null;
  if (c.acabou) return { tom: 'info', texto: `A fidelidade acabou em ${diaBr(c.fidelidadeAte, hoje)}. Confira se o contrato não começou outra sozinho.` };
  if (c.acabando) return { tom: 'aviso', texto: `A fidelidade acaba em ${diaBr(c.fidelidadeAte, hoje)}. Peça duas propostas agora: as quedas ajudam a negociar.` };
  return { tom: 'info', texto: `Eu aviso em ${diaBr(c.avisarEm!, hoje)}, 60 dias antes de a fidelidade acabar.` };
}

/** O que está guardado agora, para quem vê a própria mudança recusada. */
export function contratoGuardado(c: NonNullable<InternetNaTela['contrato']>, hoje: string): string {
  const partes = [c.mensalCentavos === null ? '' : `${emReais(c.mensalCentavos)} por mês`, c.fidelidadeAte ? `fidelidade até ${diaBr(c.fidelidadeAte, hoje)}` : ''].filter(Boolean);
  return `Guardado${c.quem ? ` por ${c.quem}` : ''}: ${partes.join(', ')}.`;
}

// ─── O que a tela abre ───────────────────────────────────────────────────────

/** A gaveta aberta: uma conta pela chave, ou a internet e o relógio da água de uma loja. */
export type AbertoNoConsumo = { qual: 'conta' | 'internet' | 'relogio'; alvo: string };
const QUAIS: readonly string[] = ['luz', 'agua', 'gas', 'internet', 'relogio'];
/** O link de um aviso: `?consumo=contas` abre a aba; `?consumo=relogio&loja=<id>`, já na gaveta. Sem a loja, vale a primeira que tem o assunto. */
export function abrirPeloEndereco(busca: string, t: Pick<TelaDoConsumo, 'contas' | 'relogios' | 'internet'>): AbertoNoConsumo | null {
  const q = new URLSearchParams(busca);
  const qual = q.get('consumo') ?? '';
  const loja = q.get('loja');
  if (!QUAIS.includes(qual)) return null;
  const daLoja = <T extends { unidadeId: string }>(xs: readonly T[]): T | undefined => xs.find((x) => !loja || x.unidadeId === loja);
  if (qual === 'relogio') {
    const r = daLoja(t.relogios.filter((x) => x.passo !== 'feito')) ?? daLoja(t.relogios);
    return r ? { qual, alvo: r.unidadeId } : null;
  }
  if (qual === 'internet') {
    const i = daLoja(t.internet);
    return i ? { qual, alvo: i.unidadeId } : null;
  }
  const c = daLoja(t.contas.filter((x) => x.tipo === qual));
  return c ? { qual: 'conta', alvo: c.chave } : null;
}
/** O que cada pedido de "O que pede você" abre. Nulo: ele leva a outra tela. */
export const oQueOPedidoAbre = (p: PedeNoConsumo, t: Pick<TelaDoConsumo, 'relogios'>): AbertoNoConsumo | null => {
  if (p.tipo === 'olhar') return { qual: 'conta', alvo: p.alvo };
  if (p.tipo === 'fidelidade') return { qual: 'internet', alvo: p.alvo };
  if (p.tipo !== 'agua_correu' && p.tipo !== 'fotos') return null;
  const r = t.relogios.find((x) => x.id === p.alvo);
  return r ? { qual: 'relogio', alvo: r.unidadeId } : null;
};
