// A CONCILIAÇÃO DE VENDAS, TAXAS E BANCO na tela (protótipo `mockups/regem-conciliacao.html`, CN-1 a CN-18; servidor em
// `backend/src/modules/conciliacao`). As regras puras, sem React e sem rede: as listas dos filtros, os tons, o que cada célula mostra, os
// botões da gaveta, os textos do protótipo, os endereços e os corpos que vão à porta, só com os campos que ela lê.
//
// A situação, as partes da diferença, as frases e o que dá para fazer saem do SERVIDOR: nada aqui decide de novo (V74). O que os dois
// lados precisam dizer igual é comparado por `npm run check:conciliacao`.

export type Tom = 'ok' | 'aviso' | 'critico' | 'info' | 'neutro';

// ─────────────────────────────── as listas ───────────────────────────────

/** Na ordem do que custa mais esperar (a mesma do servidor). */
export const SITUACOES = ['retido', 'golpe', 'naocaiu', 'diferenca', 'acima', 'semvenda', 'faltadado', 'caminho', 'aceito', 'bateu'] as const;
export type Situacao = (typeof SITUACOES)[number];
export const TOM_DA_SITUACAO: Record<Situacao, Tom> = {
  retido: 'critico', golpe: 'critico', naocaiu: 'critico', diferenca: 'aviso', acima: 'aviso',
  semvenda: 'aviso', faltadado: 'neutro', caminho: 'info', aceito: 'ok', bateu: 'ok',
};

export const CANAIS = ['ifood', '99', 'maq', 'pix', 'vale', 'dep', 'anota', 'fora'] as const;
export type Canal = (typeof CANAIS)[number];
export const ROTULO_DO_CANAL: Record<Canal, string> = {
  ifood: 'iFood',
  '99': '99',
  maq: 'Maquininha',
  pix: 'Pix do cardápio',
  vale: 'Vale refeição',
  dep: 'Dinheiro depositado',
  anota: 'Anota AI · iFood Pago',
  fora: 'Sem venda',
};

export const PARTES_DO_MES = ['retido', 'naocaiu', 'golpe', 'taxa', 'exp', 'falta'] as const;
export type ParteDoMes = (typeof PARTES_DO_MES)[number];

export const SITUACOES_DA_TAXA = ['acima', 'prazo', 'semcomb', 'falta', 'igual'] as const;
export type SituacaoDaTaxa = (typeof SITUACOES_DA_TAXA)[number];
export const TOM_DA_TAXA: Record<SituacaoDaTaxa, Tom> = { acima: 'aviso', prazo: 'aviso', semcomb: 'aviso', falta: 'neutro', igual: 'ok' };

/** As formas de que se informa o combinado aqui. A do iFood e a da 99 ficam em Taxas e margem (CN-4). */
export const FORMAS_COMBINADAS = ['credito', 'debito', 'pix_maquininha', 'pix_cardapio', 'vr', 'va', 'anota'] as const;
export type FormaCombinada = (typeof FORMAS_COMBINADAS)[number];

export type TomDoServidor = 'crit' | 'warn' | 'info' | 'ok';
export const TOM_DA_FAIXA: Record<TomDoServidor, Tom> = { crit: 'critico', warn: 'aviso', info: 'info', ok: 'ok' };
export interface FaixaDoServidor { tom: TomDoServidor; titulo: string; texto: string }

export interface Nomeada { id: string; nome: string }

/** "O que cada situação quer dizer", o quadro no pé da lista. */
export const LEGENDA: readonly { situacao: Situacao; nome: string; texto: string }[] = [
  { situacao: 'retido', nome: 'Retido', texto: 'A plataforma informou o repasse, mas segurou o dinheiro: um contrato de crédito ou uma negociação de recebíveis ligada ao CNPJ. Pergunta se você reconhece.' },
  { situacao: 'golpe', nome: 'Devolvido por golpe', texto: 'O provedor do Pix devolveu um Pix porque quem pagou disse ao banco dele que foi golpe. Não é erro de caixa, e dá para contestar.' },
  { situacao: 'naocaiu', nome: 'Não caiu', texto: 'Passou o dia previsto mais os dias de espera, e nada parecido apareceu no extrato da loja.' },
  { situacao: 'diferenca', nome: 'Diferença a explicar', texto: 'Caiu, mas diferente do que devia cair, e uma parte ninguém explicou ainda.' },
  { situacao: 'acima', nome: 'Acima do combinado', texto: 'A taxa ou o prazo cobrado passa do combinado em Formas de pagamento ou em Taxas e margem.' },
  { situacao: 'semvenda', nome: 'Sem venda', texto: 'Entrou dinheiro sem venda que explique. Pergunta o que é.' },
  { situacao: 'faltadado', nome: 'Falta o dado', texto: 'Falta o relatório, a planilha ou a porta da plataforma. O Regem mostra o que tem e não estima.' },
  { situacao: 'caminho', nome: 'A caminho', texto: 'O dia previsto ainda não passou do extrato importado.' },
  { situacao: 'aceito', nome: 'Ajuste aceito', texto: 'A diferença ficou, com o motivo e o PIN de quem aceitou. Dá para desfazer, também com o PIN.' },
  { situacao: 'bateu', nome: 'Bateu', texto: 'O que caiu é o que devia cair, no prazo.' },
];

export const LEGENDA_DAS_TAXAS: readonly { situacao: SituacaoDaTaxa; nome: string; texto: string }[] = [
  { situacao: 'acima', nome: 'Acima do combinado', texto: 'A taxa cobrada passa da combinada. A diferença do mês aparece em reais, aqui e na conciliação.' },
  { situacao: 'prazo', nome: 'Prazo acima', texto: 'A taxa é a combinada, mas o dinheiro caiu depois do prazo combinado.' },
  { situacao: 'semcomb', nome: 'Sem o combinado', texto: 'Ninguém informou o contrato desta forma.' },
  { situacao: 'falta', nome: 'Falta o dado', texto: 'Falta o relatório ou a porta de quem cobra. O Regem não calcula a taxa pelo que caiu.' },
  { situacao: 'igual', nome: 'Igual ao combinado', texto: 'A taxa e o prazo conferem.' },
];

// ─────────────────────────────── o que o servidor devolve ───────────────────────────────

export interface LinhaDaTela {
  chave: string;
  canal: Canal;
  canalRotulo: string;
  unidadeId: string | null;
  loja: string;
  nome: string;
  detalhe: string;
  situacao: Situacao;
  situacaoRotulo: string;
  /** Vazia no que não pede nada. */
  frase: string;
  previsto: string | null;
  /** O dia do último movimento, em quantos ele veio e em que contas (o final de cada uma). */
  caiuEm: string | null;
  vezes: number;
  contas: string[];
  /** Nulo: não se sabe (falta o dado, ou entrou sem venda). */
  deviaCentavos: number | null;
  caiuCentavos: number;
  diferencaCentavos: number | null;
  aExplicarCentavos: number;
  /** Falso: fora da conta do mês (a caminho, sem venda, falta o dado). */
  conta: boolean;
  pede: boolean;
  /** Volta em toda decisão: o servidor recusa se o recebível mudou depois (V141). */
  versao: string;
}

export interface ContaDoBanco { unidadeId: string; loja: string; final: string; ate: string | null; importadoEm: string | null }
export interface Informado { canal: Canal; unidadeId: string; loja: string; ate: string | null; lidoEm: string | null }
/** Nula: a empresa não tem a 99 ligada. */
export type LeituraDa99 = { lidoEm: string | null; comErro: boolean } | null;
export interface LeituraDasFontes { contas: ContaDoBanco[]; '99': LeituraDa99; informados: Informado[] }

interface LadoDaMudanca { situacao: Situacao; rotulo: string; deviaCentavos: number | null; caiuCentavos: number }
/** O que o mês fechado guardou × o que a conta de agora daria. Nada disso foi gravado. */
export interface Mudaria {
  chave: string;
  motivo: 'novo' | 'mudou' | 'saiu';
  nome: string;
  detalhe: string;
  loja: string;
  antes: LadoDaMudanca | null;
  agora: LadoDaMudanca | null;
  texto: string;
}

export interface MesDaConciliacao {
  mes: string;
  nome: string;
  hoje: string;
  situacao: 'aberto' | 'fechado';
  /** `resumo`: como está o e-mail à contabilidade; nulo = ele não vai. */
  fechamento: {
    id: string; recebiveis: number; deviaCentavos: number; caiuCentavos: number; partes: Record<ParteDoMes, number>; ajustes: number; extratoAte: string | null; em: string; texto: string;
    resumo: { situacao: 'na_fila' | 'enviado' | 'nao_saiu'; texto: string } | null;
  } | null;
  /** Do mês de todas as lojas, com ou sem o filtro: é a que vai no "Fechar o mês". */
  versao: string;
  lojas: Nomeada[];
  loja: string | null;
  conta: {
    recebiveis: number;
    deviaCentavos: number;
    caiuCentavos: number;
    diferencaCentavos: number;
    partes: { chave: ParteDoMes; rotulo: string; centavos: number }[];
    foraDaConta: { situacao: Situacao; rotulo: string; recebiveis: number; caiuCentavos: number }[];
  };
  canais: { canal: Canal; recebiveis: number; deviaCentavos: number; caiuCentavos: number; rotulo: string }[];
  vendas: { totalCentavos: number; porForma: { grupo: string; centavos: number; rotulo: string }[] };
  pedeVoce: { total: number; itens: LinhaDaTela[] };
  lista: { itens: LinhaDaTela[]; total: number; pagina: number; porPagina: number; contagem: { situacao: Situacao | 'todas'; n: number; rotulo: string }[] };
  leitura: LeituraDasFontes;
  /** Nulo no mês fechado. `resumoPara`: a quem o resumo vai quando fechar; nulo = a ninguém. */
  fechar: { pode: boolean; motivos: { codigo: string; texto: string }[]; resumoPara: string | null } | null;
  mudaria: Mudaria[];
}

export interface FiltroDoMes { mes: string | null; situacao: Situacao | 'todas'; canal: Canal | ''; loja: string; busca: string; pagina: number }
export const SEM_FILTRO: FiltroDoMes = { mes: null, situacao: 'todas', canal: '', loja: '', busca: '', pagina: 1 };
export const temFiltroDeLista = (f: FiltroDoMes): boolean => f.situacao !== 'todas' || !!f.canal || !!f.busca;

export interface MesNaLista {
  mes: string;
  nome: string;
  situacao: 'aberto' | 'fechado';
  faltaExtrato: { loja: string; de: string; ate: string }[];
  fechamento: { em: string; recebiveis: number; deviaCentavos: number; caiuCentavos: number; ajustes: number; texto: string } | null;
  reaberturas: { fechadoEm: string; em: string; motivo: string; texto: string }[];
}

export type TipoDaMarca = 'golpe' | 'nao_reconheco' | 'perguntei' | 'contestei' | 'ciente_prazo';
export interface Credito { id: string; dia: string; centavos: number; conta: string; texto: string }
/** `diferencaCentavos`: a que viraria ajuste, com o motivo de quem casa (positiva: caiu a menos). Zero: é o valor esperado. */
export interface CreditoACasar extends Credito { diferencaCentavos: number }

export interface RecebivelAberto {
  mes: string;
  hoje: string;
  mesAberto: boolean;
  /** Até onde vai o extrato da loja dele. */
  extratoAte: string | null;
  linha: LinhaDaTela & {
    informadoCentavos: number | null;
    vendCentavos: number;
    pedidos: number | null;
    de: string | null;
    ate: string | null;
    partes: { chave: string; rotulo: string; centavos: number; detalhe?: string }[];
    debitos: { tipo: 'retido' | 'golpe' | 'taxa' | 'exp' | 'falta' | 'aceito'; centavos: number; texto: string; dia?: string | null; pedido?: string | null; naoCaiu?: boolean; ajusteId?: string }[];
    caiu: { lancamentoId: string | null; dia: string; centavos: number; conta?: string; texto?: string; como: 'sozinho' | 'mao' | 'extrato' | 'marcado' }[];
    falta: string | null;
    prazo: { combinado: number; real: number; passou: boolean } | null;
    /** Em centésimos de por cento: 2,49% = 249. */
    taxa: { combinada: number | null; cobrada: number | null; baseCentavos: number } | null;
    marcas: { tipo: TipoDaMarca; em: string; por: string | null }[];
    quemCobra: string | null;
  };
  faixa: FaixaDoServidor;
  deOndeVem: { numero: string; origem: string; falta?: boolean }[];
  prova: {
    frases: string[];
    pedidos: { pedido: string | null; dia: string | null; vendaCentavos: number | null; repasseCentavos: number | null; texto: string | null }[];
    porDia: { dia: string; centavos: number }[];
    temMais: boolean;
  };
  pergunta: { para: string; texto: string } | null;
  contestar: { ate: string; texto: string; passou: boolean } | null;
  acoes: {
    aceitar: { tipo: 'diferenca' | 'taxa' | 'golpe' | 'nao_caiu'; centavos: number } | null;
    reconhecer: { centavos: number } | null;
    naoReconheco: boolean;
    casar: boolean;
    /** O lançamento do extrato que ninguém explicou. */
    issoEOQue: string | null;
    cienteDoPrazo: boolean;
    contestei: boolean;
    perguntei: boolean;
    verATaxa: boolean;
  };
  creditos: CreditoACasar[];
  desfazer: { tipo: 'ajuste' | 'casamento'; id: string; centavos: number; texto: string }[];
  desmarcarGolpe: boolean;
  aconteceu: { dia: string; em: string | null; texto: string }[];
}

export interface PixAchado { id: string; unidadeId: string | null; pedido: string; centavos: number; pagoEm: string; entregueEm: string | null; marcado: boolean; saidas: Credito[] }

/** A decisão feita. O mês pode ser outro (quem casa um crédito leva a linha com ele); sem a chave, a linha deixou de existir. */
export interface Feito { mes: string; chave: string | null; feito: string }

// ─────────────────────────────── dinheiro e datas ───────────────────────────────

/** "R$ 1.234,56", com o menos na frente. O espaço não deixa o "R$" ficar sozinho no fim da linha. */
export function emReais(centavos: number): string {
  const a = Math.abs(Math.trunc(centavos));
  const inteiro = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${centavos < 0 ? '−' : ''}R$\u00a0${inteiro},${String(a % 100).padStart(2, '0')}`;
}

export const diaCurto = (dia: string): string => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
export const diaInteiro = (dia: string): string => `${diaCurto(dia)}/${dia.slice(0, 4)}`;
/** "22/12", com o ano quando não é o de hoje. */
export const diaBr = (dia: string, hoje: string): string => (dia.slice(0, 4) === hoje.slice(0, 4) ? diaCurto(dia) : diaInteiro(dia));
const DIAS_DA_SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
/** "quarta, 16/12". */
export const diaComSemana = (dia: string, hoje: string): string => `${DIAS_DA_SEMANA[new Date(`${dia}T12:00:00Z`).getUTCDay()]}, ${diaBr(dia, hoje)}`;

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
/** "dezembro", com o ano quando não é o de hoje. */
export const nomeDoMes = (mes: string, hoje: string): string => `${MESES[Number(mes.slice(5, 7)) - 1]}${mes.slice(0, 4) === hoje.slice(0, 4) ? '' : ` de ${mes.slice(0, 4)}`}`;
export const comMaiuscula = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const comMinuscula = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
export const quantos = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;

/** "na Loja Norte", "na loja Matriz". */
export const naLoja = (nome: string): string => (/^(loja|filial|unidade)\b/i.test(nome) ? `na ${nome}` : `na loja ${nome}`);
/** ", na Loja Norte", ", nas duas lojas"; com uma loja só, nada. */
export const nasLojas = (lojas: readonly Nomeada[], loja: string | null): string => {
  const uma = lojas.find((l) => l.id === loja);
  if (uma) return `, ${naLoja(uma.nome)}`;
  return lojas.length < 2 ? '' : lojas.length === 2 ? ', nas duas lojas' : `, nas ${lojas.length} lojas`;
};
/** "a", "a e b", "a, b e c". */
export const emLista = (xs: readonly string[]): string => (xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} e ${xs[xs.length - 1]}`);

export const primeiroDia = (mes: string): string => `${mes}-01`;
export const ultimoDia = (mes: string): string => `${mes}-${new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 0)).getUTCDate()}`;
export const mesAnterior = (mes: string): string => new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);

// ─────────────────────────────── o alto da tela ───────────────────────────────

const doMesmo = <T,>(xs: readonly T[], de: (x: T) => string): [string, T[]][] => {
  const grupos = new Map<string, T[]>();
  for (const x of xs) grupos.set(de(x), [...(grupos.get(de(x)) ?? []), x]);
  return [...grupos];
};
const ateQuando = (x: { ate: string | null }, hoje: string): string => (x.ate ? `até ${diaBr(x.ate, hoje)}` : 'nunca');

/** A 99, o iFood e a maquininha: até onde cada um foi lido. */
function asOutrasFontes(l: Pick<LeituraDasFontes, '99' | 'informados'>, lojas: readonly Nomeada[], hoje: string, quando: (iso: string) => string): string[] {
  const do_ = (canal: Canal) => l.informados.filter((i) => i.canal === canal);
  const partes = l['99'] ? [l['99'].lidoEm ? `99 lida ${quando(l['99'].lidoEm)}${l['99'].comErro ? ', e a última tentativa falhou' : ''}` : '99: ainda não lida'] : [];
  return [
    ...partes,
    do_('ifood').length ? `iFood: ${do_('ifood').map((i) => `${i.loja} ${ateQuando(i, hoje)}`).join(', ')}` : 'iFood: não lido (sem a porta financeira)',
    `relatório da maquininha: ${lojas.map((x) => `${x.nome} ${ateQuando(do_('maq').find((i) => i.unidadeId === x.id) ?? { ate: null }, hoje)}`).join(', ') || 'nunca'}`,
  ];
}

/** Os pedaços de "Extrato até terça, 22/12, nas contas 4821 e 7730…". `quando`: o instante escrito no relógio da loja. */
export function fraseDaLeitura(l: LeituraDasFontes, lojas: readonly Nomeada[], hoje: string, quando: (iso: string) => string): string[] {
  const comExtrato = l.contas.filter((c) => c.ate);
  const partes: string[] = [];
  if (!comExtrato.length) partes.push('Extrato: nenhum importado');
  else {
    const trechos = doMesmo(comExtrato, (c) => c.ate!).map(([ate, cs]) => `até ${diaComSemana(ate, hoje)}, ${cs.length === 1 ? 'na conta' : 'nas contas'} ${emLista(cs.map((c) => c.final))}`);
    const ultimo = comExtrato.map((c) => c.importadoEm ?? '').sort().pop();
    partes.push(`Extrato ${emLista(trechos)}${ultimo ? `, importado ${quando(ultimo)}` : ''}`);
    const sem = lojas.filter((x) => !comExtrato.some((c) => c.unidadeId === x.id));
    if (sem.length) partes.push(`sem extrato: ${emLista(sem.map((x) => x.nome))}`);
  }
  return [...partes, ...asOutrasFontes(l, lojas, hoje, quando)];
}

/** O mesmo no alto das taxas: até que dia vai o extrato, sem o número da conta, que é só do presidente. */
export function fraseDaLeituraDasTaxas(t: Pick<TaxasDoMes, 'hoje' | 'lojas' | 'loja' | 'leitura'>, quando: (iso: string) => string): string[] {
  const { hoje } = t;
  const com = t.leitura.extratoAte.filter((x) => x.ate);
  const sem = t.leitura.extratoAte.filter((x) => !x.ate);
  const porDia = doMesmo(com, (x) => x.ate!);
  const extrato = !com.length
    ? 'Extrato: nenhum importado'
    : porDia.length === 1 && !sem.length
      ? `Extrato até ${diaComSemana(com[0].ate!, hoje)}`
      : `Extrato: ${[...porDia.map(([ate, xs]) => `${emLista(xs.map((x) => x.loja))} até ${diaBr(ate, hoje)}`), ...(sem.length ? [`${emLista(sem.map((x) => x.loja))} sem extrato`] : [])].join(', ')}`;
  return [extrato, ...asOutrasFontes(t.leitura, t.loja ? t.lojas.filter((x) => x.id === t.loja) : t.lojas, hoje, quando)];
}

/** Até onde o extrato da loja vai; sem a conta dela, nulo. */
export const extratoDaLoja = (contas: readonly ContaDoBanco[], unidadeId: string | null): string | null => contas.find((c) => c.unidadeId === unidadeId)?.ate ?? null;

/** Ainda não há banco nenhum aqui: a tela explica por onde começar. */
export const primeiraVez = (l: LeituraDasFontes): boolean => l.contas.length === 0;
/** Há conta, mas nenhuma alcança o mês: sem o extrato, nada vira "Não caiu". */
export const semExtratoDoMes = (l: LeituraDasFontes, mes: string): boolean => !l.contas.some((c) => c.ate && c.ate >= primeiroDia(mes));

/** "Dezembro, até o extrato de 22/12". */
export function tituloDoMes(m: Pick<MesDaConciliacao, 'mes' | 'hoje' | 'leitura'>): string {
  const nome = comMaiuscula(nomeDoMes(m.mes, m.hoje));
  const ates = [...new Set(m.leitura.contas.filter((c) => c.ate && c.ate >= primeiroDia(m.mes)).map((c) => (c.ate! < ultimoDia(m.mes) ? c.ate! : ultimoDia(m.mes))))];
  if (!ates.length) return `${nome}, sem o extrato`;
  if (ates.length > 1) return `${nome}, até o extrato de cada loja`;
  return ates[0] === ultimoDia(m.mes) ? `${nome}, o mês inteiro` : `${nome}, até o extrato de ${diaBr(ates[0], m.hoje)}`;
}

const FORA: Partial<Record<Situacao, string>> = { caminho: 'a caminho', semvenda: 'sem venda', faltadado: 'sem o dado' };
/** Quantos recebíveis entram na conta e o que fica de fora dela. */
export function fraseDaConta(m: Pick<MesDaConciliacao, 'conta' | 'lojas' | 'loja'>): string {
  const { recebiveis, foraDaConta } = m.conta;
  const fora = foraDaConta.map((x) => `${x.recebiveis} ${FORA[x.situacao] ?? x.rotulo.toLowerCase()}${x.caiuCentavos ? ` (${emReais(x.caiuCentavos)} no extrato)` : ''}`);
  return `${quantos(recebiveis, 'recebível', 'recebíveis')} com o prazo dentro do extrato${nasLojas(m.lojas, m.loja)}.${fora.length ? ` Ficam fora da conta: ${emLista(fora)}.` : ''}`;
}

/** O mês em aberto que não está na tela: em curso, ou o que falta de extrato para fechar. */
export const fraseDoMesAberto = (m: Pick<MesNaLista, 'mes' | 'faltaExtrato'>, hoje: string): string => {
  const emCurso = m.mes === hoje.slice(0, 7);
  return [emCurso && 'O mês ainda não acabou.', (!emCurso || m.faltaExtrato.length > 0) && fraseDoQueFalta(m.faltaExtrato, hoje)].filter(Boolean).join(' ');
};

/** "Falta o extrato de 23 a 31/12: Loja Centro." */
export const fraseDoQueFalta = (falta: MesNaLista['faltaExtrato'], hoje: string): string =>
  falta.length
    ? falta.map((f) => `Falta o extrato de ${f.de === f.ate ? diaBr(f.de, hoje) : `${f.de.slice(0, 7) === f.ate.slice(0, 7) ? f.de.slice(8, 10) : diaCurto(f.de)} a ${diaBr(f.ate, hoje)}`}: ${f.loja}.`).join(' ')
    : 'O extrato cobre o mês inteiro.';

// ─────────────────────────────── as células da lista ───────────────────────────────

export interface Celula { valor: string; apoio: string | null }
const nada = (apoio: string | null = null): Celula => ({ valor: '—', apoio });

export function celulaDevia(l: LinhaDaTela, hoje: string): Celula {
  if (l.deviaCentavos === null) return nada(l.situacao === 'semvenda' ? 'sem venda' : l.canal === 'ifood' ? 'o iFood não informa ainda' : 'falta o dado');
  return { valor: emReais(l.deviaCentavos), apoio: l.previsto ? `previsto ${diaComSemana(l.previsto, hoje)}` : null };
}

/** `extratoAte`: até onde vai o extrato da loja da linha. O Pix do cardápio não passa por ele, e por isso não diz "nada até". */
export function celulaCaiu(l: LinhaDaTela, extratoAte: string | null, hoje: string): Celula {
  if (!l.caiuEm) return nada(l.canal === 'pix' ? 'falta o dado' : extratoAte ? `nada até ${diaBr(extratoAte, hoje)}` : 'sem o extrato da loja');
  const conta = l.contas.length ? ` · ${l.contas.length === 1 ? 'conta' : 'contas'} ${emLista(l.contas)}` : '';
  return { valor: emReais(l.caiuCentavos), apoio: `${l.vezes > 1 ? `em ${l.vezes} vezes, a última ` : ''}${diaComSemana(l.caiuEm, hoje)}${conta}` };
}

export function celulaDiferenca(l: LinhaDaTela): Celula {
  if (l.diferencaCentavos === null) return nada();
  if (l.situacao === 'caminho') return nada('ainda não caiu');
  if (!l.diferencaCentavos) return { valor: emReais(0), apoio: l.situacao === 'acima' ? comMinuscula(l.frase).replace(/\.$/, '') : null };
  const apoio = l.situacao === 'diferenca' ? (l.aExplicarCentavos ? `${emReais(Math.abs(l.aExplicarCentavos))} a explicar` : 'explicada, falta aceitar') : l.situacao === 'aceito' ? 'aceita com o PIN' : null;
  return { valor: emReais(l.diferencaCentavos), apoio };
}

/** "Repasse da 99, Loja Norte, semana de 07 a 13/12": a linha para o leitor de tela. */
export const nomeDaLinha = (l: Pick<LinhaDaTela, 'nome' | 'loja' | 'detalhe'>): string => [l.nome, l.loja, l.detalhe].filter(Boolean).join(', ');

/** A largura das duas barras do canal, de 0 a 100. O que saiu da conta (negativo) não tem barra. */
export function barrasDoCanal(canais: MesDaConciliacao['canais']): { devia: number; caiu: number }[] {
  const maior = Math.max(1, ...canais.flatMap((c) => [c.deviaCentavos, c.caiuCentavos]));
  const parte = (v: number) => Math.round((Math.max(v, 0) / maior) * 1000) / 10;
  return canais.map((c) => ({ devia: parte(c.deviaCentavos), caiu: parte(c.caiuCentavos) }));
}

// ─────────────────────────────── a gaveta ───────────────────────────────

/** Quem paga cada canal: o botão, o título do diálogo, onde mandar o texto, e o nome dele na frase. Sem dono: ninguém a quem perguntar. */
export const A_QUEM: Partial<Record<Canal, { botao: string; onde: string; ele: string }>> = {
  ifood: { botao: 'Perguntar ao iFood', onde: 'No Portal do Parceiro do iFood.', ele: 'o iFood' },
  '99': { botao: 'Perguntar à 99', onde: 'No suporte da 99 para lojas.', ele: 'a 99' },
  maq: { botao: 'Texto para a maquininha', onde: 'No canal da maquininha que está no contrato.', ele: 'a maquininha' },
  pix: { botao: 'Perguntar ao provedor do Pix', onde: 'No suporte do provedor do Pix do cardápio.', ele: 'o provedor do Pix' },
  vale: { botao: 'Perguntar à operadora', onde: 'No canal da operadora que está no contrato.', ele: 'a operadora do vale' },
  anota: { botao: 'Perguntar ao iFood Pago', onde: 'No suporte do iFood Pago.', ele: 'o iFood Pago' },
};

/** O nome do texto pronto: o do repasse retido diz só a quem ele vai, porque o assunto é o contrato, e não a diferença. */
export const nomeDoTexto = (l: Pick<LinhaDaTela, 'situacao' | 'canal'>): string =>
  (l.situacao === 'retido' ? A_QUEM[l.canal] && `O texto para ${A_QUEM[l.canal]!.ele}` : A_QUEM[l.canal]?.botao) ?? 'O texto para perguntar';

/** O que fazer com o repasse retido por um contrato que a pessoa não reconhece (CN-11). */
export const passosDeQuemNaoReconhece = (canal: Canal): { passo: string; apoio: string }[] => [
  { passo: canal === 'ifood' ? 'Ligue para o iFood pelo telefone do Portal do Parceiro' : `Fale com ${A_QUEM[canal]?.ele ?? 'quem paga'} pelo canal oficial`, apoio: 'Peça o número do contrato, a instituição e a data.' },
  { passo: 'Ligue para o seu banco pelo número do site oficial ou do cartão', apoio: 'Diga que não reconhece a negociação dos recebíveis.' },
  { passo: 'Nunca use um telefone que chegou por mensagem', apoio: 'Nem pelo WhatsApp, nem por e-mail.' },
];

export type AcaoDoRecebivel = 'ver_taxa' | 'aceitar' | 'reconhecer' | 'ciente' | 'nao_reconheco' | 'contestar' | 'perguntar' | 'classificar';
export interface BotaoDoRecebivel { acao: AcaoDoRecebivel; rotulo: string; principal: boolean }

/** O que o Pix devolvido tem de seu: contestar é pelo provedor, e continua valendo depois de aceitar a perda. */
export const ehGolpe = (l: Pick<LinhaDaTela, 'chave'>): boolean => l.chave.startsWith('golpe:');

/** Os botões do pé da gaveta, o principal por último. Quais cabem é o servidor que diz (`acoes`). Nenhum paga nem contesta. */
export function botoesDoRecebivel(r: Pick<RecebivelAberto, 'acoes' | 'pergunta' | 'linha'>): BotaoDoRecebivel[] {
  const { acoes: a, linha, pergunta } = r;
  const L: BotaoDoRecebivel[] = [];
  const pe = (acao: AcaoDoRecebivel, rotulo: string, principal = false) => void L.push({ acao, rotulo, principal });
  if (a.verATaxa) pe('ver_taxa', 'Ver a taxa');
  if (a.aceitar) pe('aceitar', a.aceitar.tipo === 'golpe' ? 'Aceitar a perda' : a.aceitar.tipo === 'nao_caiu' ? 'Aceitar que não vem' : `Aceitar ${emReais(a.aceitar.centavos)}`);
  if (a.reconhecer) pe('reconhecer', 'Reconheço');
  if (a.cienteDoPrazo) pe('ciente', 'Ciente do prazo');
  if (a.naoReconheco) pe('nao_reconheco', 'Não reconheço', true);
  else if (ehGolpe(linha) && pergunta) pe('contestar', a.contestei ? 'Contestar a devolução' : 'O texto da contestação', a.contestei);
  else if (pergunta) pe('perguntar', nomeDoTexto(linha), linha.situacao !== 'retido');
  if (a.issoEOQue) pe('classificar', 'Isso é o quê?', true);
  return L;
}

/** O que está de pé e a pessoa pode tirar: a decisão com o PIN, a marca do Pix devolvido e as anotações. */
export type ParaTirar =
  | { que: 'decisao'; tipo: 'ajuste' | 'casamento'; id: string; centavos: number; texto: string }
  | { que: 'golpe'; texto: string }
  | { que: 'marca'; tipo: MarcaQueSeTira; texto: string };
export type MarcaQueSeTira = Exclude<TipoDaMarca, 'golpe'>;
const NOME_DA_MARCA: Record<MarcaQueSeTira, string> = {
  nao_reconheco: 'A anotação "não reconheço o contrato"',
  perguntei: 'A anotação "já perguntei a quem paga"',
  contestei: 'A anotação "já contestei a devolução"',
  ciente_prazo: 'A anotação "ciente do prazo"',
};
export function paraTirar(r: Pick<RecebivelAberto, 'desfazer' | 'desmarcarGolpe' | 'mesAberto' | 'linha'>): ParaTirar[] {
  const marcas = r.linha.marcas.map((m) => m.tipo).filter((t): t is MarcaQueSeTira => t !== 'golpe' && (r.mesAberto || t === 'perguntei' || t === 'contestei'));
  return [
    ...r.desfazer.map((d) => ({ que: 'decisao' as const, ...d })),
    ...(r.desmarcarGolpe ? [{ que: 'golpe' as const, texto: 'A marca de Pix devolvido por golpe' }] : []),
    ...marcas.map((tipo) => ({ que: 'marca' as const, tipo, texto: NOME_DA_MARCA[tipo] })),
  ];
}

export interface ParteDaConta { rotulo: string; apoio: string | null; /** Em centavos, ou o que se escreve no lugar do número. */ valor: number | string; total?: boolean }
const juntos = (...xs: (string | false | null | undefined)[]): string | null => xs.filter(Boolean).join(' · ') || null;

/** De onde saiu o "devia cair". */
function comoDevia(l: Pick<LinhaDaTela, 'canal' | 'chave'>): string | null {
  if (ehGolpe(l)) return 'a venda continua na conta do Pix do cardápio';
  if (l.canal === 'dep') return 'a soma das sangrias';
  if (l.canal === 'maq' || l.canal === 'vale') return 'a venda menos a taxa combinada';
  const ele = A_QUEM[l.canal]?.ele;
  return ele ? `pelo que ${ele} informou de cada pedido` : null;
}

function debitoNaConta(d: RecebivelAberto['linha']['debitos'][number], hoje: string): ParteDaConta {
  const dia = d.dia && diaComSemana(d.dia, hoje);
  const valor = -d.centavos;
  if (d.tipo === 'retido') return { rotulo: 'Retido', apoio: juntos(d.texto, dia), valor };
  if (d.tipo === 'taxa') return { rotulo: 'Taxa acima do combinado', apoio: juntos(d.texto, dia), valor };
  if (d.tipo === 'aceito') return { rotulo: 'Aceito com o PIN', apoio: juntos(`"${d.texto}"`, dia), valor };
  return { rotulo: d.texto, apoio: juntos(d.tipo === 'falta' && 'ninguém explicou ainda', dia), valor };
}

/** "A conta" da gaveta, de cima para baixo: a venda, o que foi descontado, o que devia cair, o que tirou do repasse, o que caiu e a diferença. */
export function contaDoRecebivel({ linha: l, extratoAte, hoje }: Pick<RecebivelAberto, 'linha' | 'extratoAte' | 'hoje'>): ParteDaConta[] {
  const movimentos = l.caiu.map((c): ParteDaConta => ({
    rotulo: c.centavos < 0 ? 'Saiu' : 'Caiu',
    apoio: juntos(diaComSemana(c.dia, hoje), c.conta && `conta ${c.conta}`, c.texto, c.como === 'mao' && 'casado à mão', c.como === 'marcado' && !c.lancamentoId && 'como você marcou'),
    valor: c.centavos,
  }));
  const nenhum = l.canal === 'pix' ? 'falta o relatório do provedor' : extratoAte ? `nada até ${diaComSemana(extratoAte, hoje)}` : 'sem o extrato da loja';
  const caiu: ParteDaConta[] = movimentos.length ? movimentos : [{ rotulo: 'Caiu', apoio: nenhum, valor: '—' }];
  if (l.situacao === 'semvenda') return [...caiu, { rotulo: 'Venda desse valor', apoio: null, valor: 'nenhuma' }];

  const L: ParteDaConta[] = ehGolpe(l) ? [] : [{ rotulo: l.canal === 'dep' ? 'Sangrias do caixa' : 'Vendas', apoio: l.detalhe || null, valor: l.vendCentavos }];
  if (l.deviaCentavos === null) return [...L, { rotulo: 'As taxas e o prazo', apoio: 'falta o dado', valor: '—' }, ...caiu];
  for (const p of l.partes) L.push({ rotulo: p.rotulo, apoio: p.detalhe ?? null, valor: -p.centavos });
  L.push({ rotulo: 'Devia cair', apoio: comoDevia(l), valor: l.deviaCentavos, total: true });
  L.push(...l.debitos.map((d) => debitoNaConta(d, hoje)));
  if (l.informadoCentavos !== null && l.informadoCentavos !== l.deviaCentavos && !ehGolpe(l))
    L.push({ rotulo: `${comMaiuscula(A_QUEM[l.canal]?.ele ?? 'o canal')} informou no repasse`, apoio: null, valor: l.informadoCentavos, total: true });
  L.push(...caiu);
  if (l.situacao !== 'caminho') L.push({ rotulo: 'Diferença', apoio: null, valor: l.diferencaCentavos ?? 0, total: true });
  return L;
}

/** 249 → "2,49%". */
export const emPorcento = (centesimos: number): string => `${String(centesimos / 100).replace('.', ',')}%`;

// ─────────────────────────────── as decisões ───────────────────────────────

/** O recebível ou o mês mudou com o diálogo aberto: ele fecha, e a tela lê de novo com a frase do servidor (V141). */
export const PEDE_RELER: ReadonlySet<string> = new Set([
  'MUDOU', 'MES_FECHADO', 'MES_JA_FECHADO', 'MES_JA_ABERTO', 'RECEBIVEL_NAO_ENCONTRADO', 'JA_DESFEITO', 'NADA_A_ACEITAR', 'NADA_A_RECONHECER', 'NAO_CASA', 'CREDITO_JA_USADO',
  'CREDITO_NAO_E_DA_LOJA', 'LANCAMENTO_NAO_ENCONTRADO', 'LANCAMENTO_JA_USADO', 'LANCAMENTO_NAO_E_DA_LOJA', 'AINDA_NAO_FECHA', 'NAO_CABE', 'JA_MARCADO', 'DESFACA_O_AJUSTE', 'DESFACA_O_CASAMENTO',
  'SEM_EMAIL_DO_CONTADOR', 'CONCILIACAO_INDISPONIVEL',
]);

export const MOTIVO_MINIMO = 3;
export const MOTIVO_MAXIMO = 300;
export const motivoServe = (motivo: string): boolean => motivo.trim().length >= MOTIVO_MINIMO;

/** "Isso é o quê?": as mesmas marcas de Banco e repasses, só as que cabem num dinheiro que entrou. */
export const O_QUE_E = [
  { v: 'pix_cliente', rotulo: 'Pix de cliente (venda paga por fora)' },
  { v: 'transferencia_contas', rotulo: 'Transferência entre contas' },
  { v: 'outra_entrada', rotulo: 'Outra entrada' },
  { v: 'nao_e_da_loja', rotulo: 'Não é da loja' },
] as const;

// ─────────────────────────────── as taxas do mês ───────────────────────────────

export interface Combinado { taxa: string; centesimos: number; prazo: string; prazoDias: number | null; desde: string | null; contratoId: string | null }
export interface ProximoCombinado { taxa: string; prazo: string; desde: string }
export interface ItemDaTaxa {
  chave: string;
  forma: string;
  nome: string;
  quemCobra: string;
  unidadeId: string;
  loja: string;
  /** Nulo: ninguém muda (as vendas no cartão que não dizem crédito ou débito). */
  ondeMuda: 'aqui' | 'taxas_e_margem' | null;
  situacao: SituacaoDaTaxa;
  situacaoRotulo: string;
  /** Daqui para baixo, só a quem vê valores: sem a permissão, o servidor não manda. */
  falta?: string | null;
  combinado?: Combinado | null;
  cobrado?: { taxa: string | null; centesimos: number | null; prazo: string | null; prazoDias: number | null; deOnde: string } | null;
  baseCentavos?: number;
  aMaisCentavos?: number;
  recebivel?: string | null;
  versao?: string;
  faixa?: FaixaDoServidor;
  proximo?: ProximoCombinado | null;
}
export interface TaxasDoMes {
  mes: string;
  nome: string;
  hoje: string;
  situacao: 'aberto' | 'fechado';
  lojas: Nomeada[];
  loja: string | null;
  veValores: boolean;
  podeMudar: boolean;
  resumo: { aMaisCentavos: number | null; contagem: { situacao: SituacaoDaTaxa; rotulo: string; n: number }[] };
  itens: ItemDaTaxa[];
  formas: { forma: FormaCombinada; nome: string; porLoja: { unidadeId: string; versao: string; proximo: ProximoCombinado | null }[] }[];
  leitura: { extratoAte: { unidadeId: string; loja: string; ate: string | null }[]; '99': LeituraDa99; informados: Informado[] };
}

/** Quem paga cada forma: é a ele que o texto pergunta. */
export const CANAL_DA_FORMA: Record<string, Canal> = { credito: 'maq', debito: 'maq', cartao: 'maq', pix_maquininha: 'maq', pix_cardapio: 'pix', vr: 'vale', va: 'vale', anota: 'anota', ifood: 'ifood', '99': '99' };
/** As formas com combinado que cada tipo de Formas de pagamento cobre. */
export const FORMAS_DO_TIPO: Record<string, readonly FormaCombinada[]> = { credito: ['credito'], debito: ['debito'], pix: ['pix_maquininha', 'pix_cardapio'], vr: ['vr', 'va'] };

/** "Ver a taxa": a linha da forma do recebível. A chave dele começa pelo canal e pela loja, e a do cartão e a do vale dizem a forma. */
export function taxaDoRecebivel(itens: readonly ItemDaTaxa[], chave: string): ItemDaTaxa | null {
  const exata = itens.find((t) => t.recebivel === chave);
  if (exata) return exata;
  const [canal, unidadeId, ...resto] = chave.split(':');
  const doCanal = itens.filter((t) => t.unidadeId === unidadeId && CANAL_DA_FORMA[t.forma] === canal);
  return doCanal.find((t) => resto.includes(t.forma)) ?? (doCanal.length === 1 ? doCanal[0] : null);
}

/** Os meses que as taxas oferecem: os seis últimos, do mais novo para trás, e o que a pessoa já abriu. */
export function mesesDasTaxas(hoje: string, aberto: string | null): string[] {
  const meses = [hoje.slice(0, 7)];
  while (meses.length < 6) meses.push(mesAnterior(meses[meses.length - 1]));
  return aberto && !meses.includes(aberto) ? [...meses, aberto].sort().reverse() : meses;
}

/** Até onde a conta das taxas vai: "até 22/12", ou nada quando o extrato cobre o mês. */
export function ateNasTaxas(t: Pick<TaxasDoMes, 'mes' | 'hoje' | 'leitura'>): string | null {
  const ate = t.leitura.extratoAte.map((x) => x.ate ?? '').sort().pop();
  if (!ate || ate < primeiroDia(t.mes)) return 'sem o extrato';
  return ate >= ultimoDia(t.mes) ? null : `até ${diaBr(ate, t.hoje)}`;
}

/** "Dezembro, até 22/12". */
export const mesDasTaxas = (t: Pick<TaxasDoMes, 'mes' | 'hoje' | 'leitura'>): string => {
  const ate = ateNasTaxas(t);
  return `${comMaiuscula(nomeDoMes(t.mes, t.hoje))}${ate ? `, ${ate}` : ''}`;
};

const NA_CONTAGEM: Record<Exclude<SituacaoDaTaxa, 'igual'>, string> = { acima: 'acima do combinado', prazo: 'com o prazo acima', falta: 'sem o dado', semcomb: 'sem o combinado' };
/** A faixa do alto das taxas: quanto a mais (só a quem vê valores) e quantas formas em cada situação. */
export function resumoDasTaxas(t: Pick<TaxasDoMes, 'mes' | 'hoje' | 'leitura' | 'resumo' | 'veValores'>): { tom: Tom; titulo: string; texto: string } {
  const mes = mesDasTaxas(t);
  const n = (s: SituacaoDaTaxa) => t.resumo.contagem.find((c) => c.situacao === s)?.n ?? 0;
  const vistas = (['acima', 'prazo', 'falta', 'semcomb'] as const).filter((s) => n(s) > 0);
  const texto = vistas.length
    ? `${emLista(vistas.map((s, i) => (i ? `${n(s)} ${NA_CONTAGEM[s]}` : `${quantos(n(s), 'forma', 'formas')} ${NA_CONTAGEM[s]}`)))}.`
    : t.resumo.contagem.some((c) => c.n) ? 'A taxa e o prazo de todas as formas conferem.' : 'Nenhuma venda para conferir neste mês.';
  const aMais = t.veValores ? t.resumo.aMaisCentavos : null;
  return { tom: n('acima') || n('prazo') ? 'aviso' : 'info', titulo: aMais === null ? mes : `${mes}: ${aMais ? `${emReais(aMais)} a mais` : 'nada a mais na taxa'}`, texto };
}

export function celulaCombinado(t: ItemDaTaxa): Celula {
  if (t.combinado) return { valor: t.combinado.taxa, apoio: t.combinado.prazo };
  return nada(t.ondeMuda === 'taxas_e_margem' ? 'em Taxas e margem' : t.ondeMuda === 'aqui' ? 'informe o combinado' : null);
}
export function celulaCobrado(t: ItemDaTaxa): Celula {
  if (t.cobrado) return { valor: t.cobrado.taxa ?? '—', apoio: t.cobrado.prazo };
  return nada(t.forma === 'ifood' ? 'o iFood não informa ainda' : 'falta o dado');
}
/** Sem o combinado ou sem o que foi cobrado, as vendas aparecem, mas ninguém as conferiu. */
export const conferidas = (t: ItemDaTaxa): boolean => t.situacao !== 'falta' && t.situacao !== 'semcomb';

const semAcento = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** A lista das taxas vem inteira (uma linha por forma e por loja): a busca e a situação filtram aqui, e a contagem é a do que sobrou da busca. */
export function filtrarTaxas(itens: readonly ItemDaTaxa[], f: { busca: string; situacao: SituacaoDaTaxa | 'todas' }) {
  const b = semAcento(f.busca.trim());
  const base = b ? itens.filter((t) => semAcento(`${t.nome} ${t.quemCobra} ${t.loja}`).includes(b)) : [...itens];
  return { base, vistos: base.filter((t) => f.situacao === 'todas' || t.situacao === f.situacao) };
}

export interface FormularioDoCombinado { quemCobra: string; taxa: string; dias: string; desde: string }

/** "2,49", "2.49" ou "2,49%" → 249. Nulo: não é uma taxa de 0 a 100, com até duas casas. */
export function lerTaxa(texto: string): number | null {
  const t = texto.replace(/[%\s]/g, '').replace(',', '.');
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return null;
  const [inteiro, casas = ''] = t.split('.');
  const centesimos = Number(inteiro) * 100 + Number(casas.padEnd(2, '0'));
  return centesimos <= 10_000 ? centesimos : null;
}
/** 249 → "2,49", como se digita de novo no campo. */
export const taxaNoCampo = (centesimos: number): string => (centesimos / 100).toFixed(2).replace('.', ',');
export const PRAZO_MAXIMO = 60;
/** O contrato em PDF que a porta aceita. */
export const CONTRATO_MAXIMO = 5 * 1024 * 1024;
const DIA = /^\d{4}-\d{2}-\d{2}$/;
/** O que a data escolhida faz com os meses: o fechado é a cópia guardada, e só o que está em aberto se confere de novo. */
export const oQueADataMuda = (desde: string, hoje: string): string =>
  !DIA.test(desde) || desde <= hoje
    ? 'O que já foi fechado fica como está. Os meses em aberto, deste dia em diante, são conferidos de novo.'
    : `Começa em ${diaBr(desde, hoje)}. Até lá vale o combinado de agora, e o que já foi fechado fica como está.`;

/** O que falta no combinado, em ordem; nulo = pode mandar (o servidor confere tudo de novo). */
export function faltaNoCombinado(f: FormularioDoCombinado): string | null {
  if (!f.quemCobra.trim()) return 'Diga quem cobra.';
  if (lerTaxa(f.taxa) === null) return 'Digite a taxa de 0 a 100, como 2,49.';
  if (!/^\d{1,2}$/.test(f.dias) || Number(f.dias) > PRAZO_MAXIMO) return `Diga em quantos dias cai, de 0 a ${PRAZO_MAXIMO}.`;
  return DIA.test(f.desde) ? null : 'Escolha desde quando vale.';
}

/** Os campos do combinado, todos em texto: vão num formulário, porque o contrato pode ir junto. */
export const corpoDoCombinado = (alvo: { unidadeId: string; forma: FormaCombinada; versao: string }, f: FormularioDoCombinado, pin: string) => ({
  unidadeId: alvo.unidadeId,
  forma: alvo.forma,
  quemCobra: f.quemCobra.trim(),
  taxaCentesimos: String(lerTaxa(f.taxa)),
  prazoDias: String(Number(f.dias)),
  valeDesde: f.desde,
  versao: alvo.versao,
  pin,
});

// ─────────────────────────────── os ajustes ───────────────────────────────

export interface AjustesDaConciliacao {
  diasDeEspera: number;
  avisoMinimoCentavos: number;
  lembrarExtrato: 'segunda' | 'todo_dia_util' | 'nao';
  avisarNaoCaiu: boolean;
  avisarTaxa: boolean;
  avisarGolpe: boolean;
  avisarMesBateu: boolean;
  resumoContadora: boolean;
  lembrarFecharDia: number | null;
}
export interface AjustesLidos {
  ajustes: AjustesDaConciliacao;
  deFabrica: AjustesDaConciliacao;
  /** O cadastro da contabilidade (o e-mail é o de agora, que a gerência também muda) e para onde o resumo vai hoje: o endereço que você
   *  confirmou com o PIN. */
  contador: { nome: string | null; email: string | null; onde: { texto: string; rota: string }; resumoVaiPara: string | null };
}

export const OPCOES_DOS_AJUSTES = {
  diasDeEspera: [{ v: '3', rotulo: '3 dias' }, { v: '5', rotulo: '5 dias' }, { v: '7', rotulo: '7 dias' }],
  avisoMinimoCentavos: [{ v: '100', rotulo: 'R$ 1,00' }, { v: '500', rotulo: 'R$ 5,00' }, { v: '2000', rotulo: 'R$ 20,00' }],
  lembrarExtrato: [{ v: 'segunda', rotulo: 'Toda segunda' }, { v: 'todo_dia_util', rotulo: 'Todo dia útil' }, { v: 'nao', rotulo: 'Não lembrar' }],
  lembrarFecharDia: [{ v: '5', rotulo: 'No dia 5' }, { v: '10', rotulo: 'No dia 10' }, { v: 'nao', rotulo: 'Não lembrar' }],
};

/** Como os controles guardam: a lista em texto, o liga e desliga em sim ou não. */
export const ajustesNaTela = (a: AjustesDaConciliacao): Record<keyof AjustesDaConciliacao, string | boolean> => ({
  diasDeEspera: String(a.diasDeEspera),
  avisoMinimoCentavos: String(a.avisoMinimoCentavos),
  lembrarExtrato: a.lembrarExtrato,
  avisarNaoCaiu: a.avisarNaoCaiu,
  avisarTaxa: a.avisarTaxa,
  avisarGolpe: a.avisarGolpe,
  avisarMesBateu: a.avisarMesBateu,
  resumoContadora: a.resumoContadora,
  lembrarFecharDia: a.lembrarFecharDia === null ? 'nao' : String(a.lembrarFecharDia),
});

/** O endereço que esta gravação confirma para o resumo: ao ligar, ou quando o do cadastro mudou e a pessoa pede. Pede o PIN. */
export interface Confirmar { resumoPara: string; pin: string }

/** Só o que mudou vai ao servidor (V16): dois presidentes na tela não se desfazem. */
export function corpoDosAjustes(valores: Record<string, string | boolean | number>, mudaram: readonly string[], confirmar: Confirmar | null) {
  const corpo: Partial<AjustesDaConciliacao> & Partial<Confirmar> = {};
  for (const id of mudaram as (keyof AjustesDaConciliacao)[]) {
    const v = valores[id];
    if (id === 'diasDeEspera' || id === 'avisoMinimoCentavos') corpo[id] = Number(v);
    else if (id === 'lembrarFecharDia') corpo[id] = v === 'nao' ? null : Number(v);
    else if (id === 'lembrarExtrato') corpo[id] = v as AjustesDaConciliacao['lembrarExtrato'];
    else corpo[id] = !!v;
  }
  return confirmar ? { ...corpo, resumoContadora: true, resumoPara: confirmar.resumoPara, pin: confirmar.pin } : corpo;
}

/** O resumo está ligado, e o e-mail do cadastro já não é o que você confirmou: continua indo ao de antes até você confirmar o novo. */
export const enderecoMudou = ({ ajustes, contador }: Pick<AjustesLidos, 'ajustes' | 'contador'>): boolean => ajustes.resumoContadora && contador.email !== contador.resumoVaiPara;

// ─────────────────────────────── os endereços ───────────────────────────────

const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
const CHAVE = /^[0-9A-Za-z:_-]{1,160}$/;
const daBusca = (q: URLSearchParams, nome: string, serve: RegExp): string | null => {
  const v = q.get(nome);
  return v && serve.test(v) ? v : null;
};
const comBusca = (rota: string, q: Record<string, string | null | undefined>): string => {
  const s = new URLSearchParams(Object.entries(q).filter((x): x is [string, string] => !!x[1])).toString();
  return s ? `${rota}?${s}` : rota;
};

export const ABAS_DO_BANCO = ['conciliacao', 'extrato', 'ajustes'] as const;
export type AbaDoBanco = (typeof ABAS_DO_BANCO)[number];
export const ROTULO_DA_ABA: Record<AbaDoBanco, string> = { conciliacao: 'Conciliação', extrato: 'Extrato', ajustes: 'Ajustes' };
export interface LugarNoBanco { aba: AbaDoBanco; mes: string | null; recebivel: string | null }

/** `/financeiro/banco?aba=…&mes=…&recebivel=…`: é por ele que o Mister e a tela das taxas abrem um recebível. */
export function lerEnderecoDoBanco(busca: string): LugarNoBanco {
  const q = new URLSearchParams(busca);
  const aba = q.get('aba');
  return { aba: ABAS_DO_BANCO.find((a) => a === aba) ?? 'conciliacao', mes: daBusca(q, 'mes', MES), recebivel: daBusca(q, 'recebivel', CHAVE) };
}
export const enderecoDoBanco = (aba: AbaDoBanco = 'conciliacao', x: { mes?: string | null; recebivel?: string | null } = {}): string =>
  comBusca('/financeiro/banco', { aba: aba === 'conciliacao' && !x.recebivel && !x.mes ? null : aba, mes: x.mes, recebivel: x.recebivel });

export type AbaDasFormas = 'formas' | 'taxas' | 'pix';
export interface LugarNasFormas { aba: AbaDasFormas; mes: string | null; recebivel: string | null }
/** `/formas-pagamento?aba=taxas&mes=…&recebivel=…`: "Ver a taxa" abre a forma do recebível. */
export function lerEnderecoDasFormas(busca: string): LugarNasFormas {
  const q = new URLSearchParams(busca);
  const aba = q.get('aba');
  return { aba: aba === 'taxas' || aba === 'pix' ? aba : 'formas', mes: daBusca(q, 'mes', MES), recebivel: daBusca(q, 'recebivel', CHAVE) };
}
export const enderecoDasFormas = (aba: AbaDasFormas, x: { mes?: string | null; recebivel?: string | null } = {}): string =>
  comBusca('/formas-pagamento', { aba: aba === 'formas' ? null : aba, mes: x.mes, recebivel: x.recebivel });
