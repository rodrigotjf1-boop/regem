// O QUE CHEGOU DIFERENTE (fase F4 das compras; protótipo `mockups/regem-compras-e-fornecedores.html`, "Chegou diferente", CF-10 e CF-11): o que
// a porta `/compras-prontas/diferencas` devolve e as regras puras de Estoque › Recebimento › "Diferenças". Os títulos, as frases, os valores e os
// botões são do servidor (V74): aqui só se junta o que a pessoa respondeu, se escolhe a conta e se diz o que falta. O
// `npm run check:compras-entrega` compara com a porta.
import { lerQuantidade } from './compras-prontas';
import type { EnvioNaTela } from './envio-ao-fornecedor';

// ─── O que a porta devolve ───────────────────────────────────────────────────

export type SituacaoDaDiferenca = 'cobrar' | 'nao_veio' | 'abater' | 'cobrada' | 'acertada';
/** O tom como a porta o diz. Quem desenha traduz com `TOM_DO_SELO` e `TOM_DA_FAIXA`. */
export type TomDaPorta = 'warn' | 'crit' | 'gold' | 'info' | 'ok' | 'neutral';

export type DiferencaNaLista = {
  id: string;
  /** Volta em cada passo: se alguém mexeu no meio, a porta recusa e manda como está agora. */
  versao: number;
  titulo: string;
  produto: string;
  fornecedor: string | null;
  dia: string;
  loja: { id: string; nome: string };
  /** O pedido ou a nota avulsa que a loja recebeu. */
  documento: { tipo: 'pedido' | 'nota'; id: string };
  situacao: SituacaoDaDiferenca;
  selo: string;
  tom: TomDaPorta;
  sub: string;
  /** Nulo para quem não vê valores, e enquanto falta dizer alguma coisa. */
  valorCentavos: number | null;
};
export type ListaDeDiferencas = {
  faixa: { titulo: string; texto: string } | null;
  itens: DiferencaNaLista[];
  /** O que se lê quando não há nenhuma aberta. */
  vazio: string | null;
};

export type EmQueMedida = 'embalagem' | 'unidade';
export type MedidaNaTela = { em: EmQueMedida; nome: string };
export type FaltaDizer = 'nota' | 'quantas' | 'preco' | 'fornecedor';
export type Pergunta = {
  falta: FaltaDizer;
  /** `falta`: sem a resposta não há valor. `opcional`: ajuda a cobrar certo. `respondida`: a pessoa já disse, e pode mudar. */
  situacao: 'falta' | 'opcional' | 'respondida';
  titulo: string;
  texto: string;
  dita: string | null;
  /** As respostas de um toque de "Quanto a nota cobrou?". */
  respostas: { vale: 'pedido' | 'chegou'; nome: string }[];
  /** Quantas outras desta mesma entrega esperam a mesma resposta. */
  outras: number;
  /** A conta da validade curta, para a pessoa conferir. */
  proposta: { n: number; em: EmQueMedida; frase: string } | null;
  /** Falso: a resposta é um valor em R$, e quem olha não vê valores. */
  responde: boolean;
};
export type RespostaDele = { em: string; quando: string; texto: string; quem: string | null; alertas: string[] };
export type ContaParaAbater = {
  id: string;
  versao: string;
  nome: string;
  vence: string | null;
  hojeCentavos: number;
  ficaCentavos: number;
  /** É a conta desta mesma entrega. */
  desta: boolean;
  porQueNao: string | null;
};
export type ContasDoAbate = { aviso: string | null; itens: ContaParaAbater[] };
export type AcaoNaDiferenca = 'conferir' | 'foto' | 'mandar' | 'ler_a_mensagem' | 'falar' | 'ler_a_resposta' | 'acertar' | 'abater' | 'desfazer' | 'reabrir';
/** Na conta a pagar do fornecedor, ou em mercadoria na próxima entrega. */
export type OQueEleDisse = 'desconto' | 'proxima';

export type DiferencaNaGaveta = DiferencaNaLista & {
  topo: { tom: TomDaPorta; titulo: string; texto: string };
  colunas: { pedido: string; nota: string; chegou: string };
  quantidade: string | null;
  mudou: string | null;
  perguntas: Pergunta[];
  medidas: MedidaNaTela[];
  foto: string | null;
  nota: string | null;
  conferiu: string;
  escreveu: { quando: string; texto: string; diz: OQueEleDisse; vale: boolean; alertas: string[] } | null;
  /** A mensagem pronta, e quantas outras diferenças vão nela. */
  rascunho: { id: string; numero: number; outras: number } | null;
  envio: EnvioNaTela | null;
  respostas: RespostaDele[];
  outrasDaResposta: number;
  contas: ContasDoAbate | null;
  acoes: AcaoNaDiferenca[];
};

// ─── Como cada situação aparece ──────────────────────────────────────────────

export type TomDoSelo = 'ok' | 'aviso' | 'critico' | 'info' | 'neutro';
export type TomDaFaixa = TomDoSelo | 'marca';
export const TOM_DO_SELO: Readonly<Record<TomDaPorta, TomDoSelo>> = { warn: 'aviso', crit: 'critico', gold: 'aviso', info: 'info', ok: 'ok', neutral: 'neutro' };
export const TOM_DA_FAIXA: Readonly<Record<TomDaPorta, TomDaFaixa>> = { warn: 'aviso', crit: 'critico', gold: 'marca', info: 'info', ok: 'ok', neutral: 'neutro' };

/** As situações, na ordem da tela. O nome de cada linha vem da porta; aqui é o do filtro, que conta várias. */
export const SITUACOES_DA_DIFERENCA: readonly { id: SituacaoDaDiferenca; rotulo: string; tom?: 'aviso' | 'critico' }[] = [
  { id: 'cobrar', rotulo: 'A cobrar', tom: 'aviso' },
  { id: 'nao_veio', rotulo: 'Prometido e não veio', tom: 'critico' },
  { id: 'abater', rotulo: 'Abater na conta', tom: 'aviso' },
  { id: 'cobrada', rotulo: 'Cobradas' },
  { id: 'acertada', rotulo: 'Acertadas' },
];
export const abertaAinda = (d: Pick<DiferencaNaLista, 'situacao'>): boolean => d.situacao !== 'acertada';
export const quantasAbertas = (itens: readonly Pick<DiferencaNaLista, 'situacao'>[]): number => itens.filter(abertaAinda).length;

/** O texto que a busca da lista lê. */
export const textoDaDiferenca = (d: DiferencaNaLista): string => [d.fornecedor, d.titulo, d.produto, d.loja.nome].filter(Boolean).join(' ');

// ─── Do pedido e da nota para a diferença ────────────────────────────────────

/** O pedido recebido (ou a nota) e as diferenças dele, da que mais pede alguém para a menos: a ordem é a da porta. */
export const doDocumento = (itens: readonly DiferencaNaLista[], tipo: 'pedido' | 'nota', id: string): DiferencaNaLista[] =>
  itens.filter((d) => d.documento.tipo === tipo && d.documento.id === id);

// ─── O que falta dizer ───────────────────────────────────────────────────────

/** Folga larga, a mesma da porta: o que passa disto é dedo a mais no teclado. */
export const QUANTIDADE_MAXIMA = 1_000_000;
export const RESPOSTA_MINIMA = 3;
export const RESPOSTA_MAXIMA = 4_000;
export const ACERTO_MAXIMO = 300;

export type CamposDaResposta = {
  /** Uma das respostas de um toque; vazio: a pessoa escreve o número. */
  igual: '' | 'pedido' | 'chegou';
  paraTodas: boolean;
  quanto: string;
  em: EmQueMedida;
  /** Como o campo de dinheiro guarda: "48.00". */
  preco: string;
  fornecedorId: string;
};

const VAZIO: Readonly<Record<FaltaDizer, string>> = {
  nota: 'Escreva quantas a nota cobrou.',
  quantas: 'Escreva quantas não servem. Se todas servem, use 0.',
  preco: 'Escreva o preço que está na nota.',
  fornecedor: 'Escolha o fornecedor.',
};

/** Os campos de uma pergunta ao abrir: a proposta da conta já vem escrita, e a medida é a da compra. */
export const camposDaPergunta = (p: Pick<Pergunta, 'proposta'>, medidas: readonly MedidaNaTela[]): CamposDaResposta => ({
  igual: '',
  paraTodas: false,
  quanto: p.proposta ? String(p.proposta.n).replace('.', ',') : '',
  em: p.proposta?.em ?? medidas[0]?.em ?? 'unidade',
  preco: '',
  fornecedorId: '',
});

export type RespostaPronta = Record<string, unknown> & { versao: number };
/** Uma resposta por vez, com a versão que a tela mostrou. O que falta vira a frase do campo, e nada vai à porta. */
export function respostaDaPergunta(falta: FaltaDizer, c: CamposDaResposta, versao: number): { corpo: RespostaPronta } | { erro: string } {
  if (falta === 'fornecedor') return c.fornecedorId ? { corpo: { versao, fornecedorId: c.fornecedorId } } : { erro: VAZIO.fornecedor };
  if (falta === 'preco') {
    const centavos = Math.round(Number(c.preco) * 100);
    return centavos > 0 ? { corpo: { versao, preco: { centavos, em: c.em } } } : { erro: VAZIO.preco };
  }
  if (falta === 'nota' && c.igual) return { corpo: { versao, notaIgual: c.igual, ...(c.paraTodas ? { paraTodas: true } : {}) } };
  if (!c.quanto.trim()) return { erro: VAZIO[falta] };
  const lido = lerQuantidade(c.quanto, false, QUANTIDADE_MAXIMA);
  if ('erro' in lido) return lido;
  const dita = { n: lido.valor, em: c.em };
  return { corpo: falta === 'nota' ? { versao, nota: dita } : { versao, naoServe: dita } };
}

/** A que abre sozinha: a que falta, se quem olha pode responder. */
export const perguntaDeInicio = (perguntas: readonly Pergunta[]): FaltaDizer | null => perguntas.find((p) => p.situacao === 'falta' && p.responde)?.falta ?? null;

// ─── O que ele respondeu ─────────────────────────────────────────────────────

export type CamposDaLeitura = {
  /** Qual das respostas que chegaram; vazio: a pessoa cola o que ele mandou por fora. */
  em: string;
  texto: string;
  dia: string;
  diz: '' | OQueEleDisse;
  paraTodas: boolean;
};
export type ErrosDaLeitura = Partial<Record<'texto' | 'dia' | 'diz', string>>;

/** A última que chegou já vem escolhida. Sem nenhuma, a pessoa cola a que ele mandou por fora, com o dia de hoje. */
export const leituraDeInicio = (respostas: readonly RespostaDele[], hoje: string): CamposDaLeitura => ({
  em: [...respostas].reverse().find((r) => r.texto)?.em ?? '', texto: '', dia: hoje, diz: '', paraTodas: false,
});

export function corpoDaLeitura(c: CamposDaLeitura, d: Pick<DiferencaNaGaveta, 'versao' | 'dia'>, hoje: string): { corpo: RespostaPronta } | { erros: ErrosDaLeitura } {
  const erros: ErrosDaLeitura = {};
  const texto = c.texto.trim();
  if (!c.em) {
    if (texto.length < RESPOSTA_MINIMA) erros.texto = 'Cole o que ele escreveu.';
    if (!c.dia) erros.dia = 'Diga o dia em que ele escreveu.';
    else if (c.dia < d.dia || c.dia > hoje) erros.dia = 'O dia fica entre o da entrega e hoje.';
  }
  if (!c.diz) erros.diz = 'Diga o que ele combinou.';
  if (Object.keys(erros).length) return { erros };
  return { corpo: { versao: d.versao, diz: c.diz, ...(c.em ? { em: c.em } : { texto, dia: c.dia }), ...(c.paraTodas ? { paraTodas: true } : {}) } };
}

// ─── Abater na conta ─────────────────────────────────────────────────────────

/** A que já vem marcada: a desta entrega; senão, a única. Com mais de uma, quem escolhe é a pessoa. */
export function contaDeInicio(contas: ContasDoAbate | null): string {
  const servem = (contas?.itens ?? []).filter((c) => c.porQueNao === null);
  return (servem.find((c) => c.desta) ?? (servem.length === 1 ? servem[0] : null))?.id ?? '';
}
export const corpoDoAbate = (versao: number, conta: Pick<ContaParaAbater, 'id' | 'versao'>, pin: string) => ({ versao, contaId: conta.id, contaVersao: conta.versao, ...(pin ? { pin } : {}) });

// ─── Os botões da gaveta ─────────────────────────────────────────────────────

/** Ele respondeu à cobrança, e ninguém disse ainda o que a resposta vale. */
export const respondeuSemLeitura = (d: Pick<DiferencaNaGaveta, 'situacao' | 'topo'>): boolean => d.situacao === 'cobrada' && d.topo.tom === 'gold';
/** Há uma conta dele em que o crédito cabe. */
export const temOndeAbater = (d: Pick<DiferencaNaGaveta, 'contas'>): boolean => !!d.contas?.itens.some((c) => c.porQueNao === null);
/** As que o Regem recebeu à cobrança, menos a que uma pessoa já leu: essa aparece à parte, com o que ela vale. */
export const respostasPorLer = (d: Pick<DiferencaNaGaveta, 'respostas' | 'escreveu'>): RespostaDele[] =>
  d.respostas.filter((r) => !d.escreveu || r.texto !== d.escreveu.texto);

export type BotoesDaDiferenca = { principal: AcaoNaDiferenca | null; aoLado: AcaoNaDiferenca | null; outras: AcaoNaDiferenca[] };
/**
 * O que cada situação pede primeiro, entre o que a porta deixa. A conferência e a foto têm lugar próprio no corpo; "Abater" só aparece com uma conta
 * em que o crédito cabe, porque sem ela o próprio corpo diz o que falta.
 */
export function botoesDaDiferenca(d: Pick<DiferencaNaGaveta, 'situacao' | 'topo' | 'contas' | 'acoes'>): BotoesDaDiferenca {
  const pode = (a: AcaoNaDiferenca): boolean => d.acoes.includes(a) && (a !== 'abater' || temOndeAbater(d));
  const primeira = (...quais: AcaoNaDiferenca[]): AcaoNaDiferenca | null => quais.find(pode) ?? null;
  const cobrada = d.situacao === 'cobrada';
  const principal =
    d.situacao === 'abater'
      ? primeira('abater', 'acertar')
      : cobrada
        ? primeira(...((respondeuSemLeitura(d) ? ['ler_a_resposta', 'acertar'] : ['acertar']) as AcaoNaDiferenca[]))
        : primeira('mandar', 'ler_a_mensagem');
  const depois: Partial<Record<AcaoNaDiferenca, AcaoNaDiferenca>> = cobrada
    ? { acertar: 'ler_a_resposta', ler_a_resposta: 'acertar' }
    : { mandar: 'falar', abater: 'acertar', acertar: 'ler_a_resposta' };
  const seguinte = principal ? depois[principal] : undefined;
  const aoLado = principal ? (seguinte && pode(seguinte) ? seguinte : null) : primeira('desfazer', 'reabrir');
  const noCorpo: readonly AcaoNaDiferenca[] = ['conferir', 'foto'];
  return { principal, aoLado, outras: d.acoes.filter((a) => a !== principal && a !== aoLado && !noCorpo.includes(a) && pode(a)) };
}

const NOME_DA_ACAO: Readonly<Record<AcaoNaDiferenca, string>> = {
  conferir: 'Responder',
  foto: 'Pôr a foto',
  mandar: 'Mandar a cobrança',
  ler_a_mensagem: 'Ver a mensagem',
  falar: 'Eu falo com ele',
  ler_a_resposta: 'Ele respondeu',
  acertar: 'Já acertei',
  abater: 'Abater com o PIN',
  desfazer: 'Desfazer',
  reabrir: 'Abrir de novo',
};
/** O que chegou pelo Regem se lê; o que ele disse por fora, a pessoa conta. */
export const nomeDaAcao = (a: AcaoNaDiferenca, d: Pick<DiferencaNaGaveta, 'situacao' | 'topo' | 'escreveu'>): string =>
  a !== 'ler_a_resposta' ? NOME_DA_ACAO[a] : respondeuSemLeitura(d) ? 'Ler a resposta' : d.escreveu ? 'Ele respondeu de novo' : NOME_DA_ACAO[a];

// ─── O que a recusa traz junto ───────────────────────────────────────────────

/** A diferença de agora, quando alguém mexeu nela enquanto a pessoa lia. */
export function diferencaDaRecusa(details: unknown): DiferencaNaGaveta | null {
  const d = (details as { diferenca?: DiferencaNaGaveta } | null | undefined)?.diferenca;
  return d && typeof d === 'object' && Array.isArray(d.perguntas) && Array.isArray(d.acoes) ? d : null;
}
