// "ARRUMAR NOS APLICATIVOS" (Delivery › Gestão do catálogo; protótipo `mockups/regem-lojas-nos-aplicativos.html`, AP-1 a AP-6, AP-14 e AP-15;
// mig 646, só nuvem, desligado de fábrica). O servidor manda a aba pronta, com as frases: aqui ficam a forma do que ele manda, os corpos que a
// tela devolve e as contas da lista. O `npm run check:lojas-nos-aplicativos` compara as duas pontas.

export type Aplicativo = 'ifood' | '99food' | 'gogem' | 'regemboard';
export type AppDeEntrega = 'ifood' | '99food';
export type Nivel = 'toque' | 'pin' | 'portal' | 'quieto';
export type AcaoDaLinha =
  | 'abrir' | 'pausar' | 'religar' | 'tirar_da_tv' | 'acertar_preco' | 'por_foto' | 'de_proposito' | 'hoje_nao_abre' | 'deixar_pausado' | 'ja_mudei' | 'copiar_passos' | 'voltar_a_avisar' | 'ver_estoque' | 'pedir';
export type Botao = { acao: AcaoDaLinha; rotulo: string; principal?: true };
export type Vitrine = { titulo: string; valor: string; sub: string | null };
export type Parte = { titulo: string; pares?: [rotulo: string, valor: string][]; pontos?: string[]; passos?: string[]; texto?: string; previa?: { hoje: Vitrine[]; depois: Vitrine[] } };
export type QuandoNaoAbre = 'hoje' | 'ate_eu_dizer' | 'nunca';
/** "A loja não abre hoje?": o que dá para responder. `pin`: muda o horário, e pede o PIN de aprovação. */
export type Escolha = { quando: QuandoNaoAbre; titulo: string; texto: string; pin?: true };
export type Andamento = { como: 'indo' | 'nao_deu'; frase: string };

export type LinhaDaTela = {
  id: string;
  /** Um por aplicativo da linha: é o que as ações levam. */
  ids: string[];
  assunto: 'fora_de_venda' | 'loja_fechada' | 'sem_estoque' | 'voltou' | 'preco' | 'horario' | 'foto' | 'tv' | 'feriado';
  nivel: Nivel;
  lojaId: string;
  loja: string;
  produtoId: string | null;
  nome: string;
  onde: Aplicativo[];
  ondeTexto: string;
  errado: string;
  /** `escondido`: é em dinheiro, e quem olha não é o presidente (AP-15). O valor nem chega. */
  peso: { texto: string; escondido?: true };
  andamento: Andamento | null;
  gaveta: { tom: 'crit' | 'warn' | 'info'; frase: string; partes: Parte[]; botoes: Botao[] };
  escolhas?: Escolha[];
  comoConfiro?: string;
  /** O que a pessoa está vendo: a ação leva de volta, e o servidor recusa se mudou no meio. */
  visto: { noRegem?: number; noApp?: number; temFoto?: boolean };
};
export type Pedido = { id: string; titulo: string; texto: string; botao: { acao: AcaoDaLinha | 'ver'; rotulo: string; principal?: true } };
export type LojaAgora = { id: string; nome: string; texto: string; chip: { tom: 'ok' | 'warn' | 'crit' | 'neu'; texto: string } };
export type AppPausado = { aplicativo: Aplicativo; nome: string; ate: string; situacao: 'pedida' | 'feita' | 'recusada'; motivo: string | null };
/** A pausa da loja inteira. Nula com mais de uma loja à vista. */
export type PausaDaLoja = {
  lojaId: string;
  pausaveis: { aplicativo: Aplicativo; nome: string }[];
  pausados: AppPausado[];
  motivos: { motivo: string; rotulo: string }[];
  motivoTextoMax: number;
  /** A hora em que a loja fecha hoje: sem ela, não há "até fechar". */
  fecha: string | null;
};
export type Quadro = {
  presidente: boolean;
  titulo: string;
  olhei: string | null;
  faixa: { titulo: string; texto: string } | null;
  pedem: Pedido[];
  agora: LojaAgora[];
  dica: string;
  avisos: string[];
  tudoCerto: boolean;
  nenhumAplicativo: boolean;
  aplicativos: { aplicativo: Aplicativo; nome: string }[];
  /** "Só por 30 dias": o dia em que a pergunta volta. */
  perguntoEm: string;
  pausa: PausaDaLoja | null;
  linhas: LinhaDaTela[];
};
/** `indo`: o aplicativo ainda não respondeu, e a tela pergunta de novo por `acompanhar`. */
export type Resultado = { como: 'feito' | 'indo' | 'nao_deu'; frase: string; acompanhar: string[] };
export type Resposta = { resultado: Resultado; quadro: Quadro | null };

export type AjustesDosAplicativos = {
  lojaFechada: boolean;
  semEstoque: boolean;
  voltou: boolean;
  /** Centavos: a diferença de preço que já conta. */
  limitePreco: number;
  horario: boolean;
  /** Quantos vendidos no mês; 0 é "Não avisar". */
  fotoVende: number;
  /** Centavos: de que valor em diante o cancelamento avisa. */
  contestarDe: number;
  /** Quantos dias antes do prazo. */
  contestarLembrar: number;
  /** O aviso antes de aceitar um acordo, em Atendimento. */
  contestarAcordo: boolean;
};
export type AjustesLidos = { valores: AjustesDosAplicativos; deFabrica: AjustesDosAplicativos };

// ───────────────────────────────────────────── o que a tela manda ─────────────────────────────

export type Prazo = 'hoje' | '30dias' | 'sempre';
export type CorpoDoAcerto = { id: string; de: number; para: number; pin: string };
export type CorpoDaFoto = { ids: string[]; temFoto: boolean; imagemRef?: string; quadrada?: string; pin: string };
export type CorpoDaPausa = { aplicativos: Aplicativo[]; motivo: string; motivoTexto?: string; tempo: '30min' | 'ate_fechar'; pin: string };

/** Quem abre a aba: a do gerente chega sem valor em reais. O suporte entra como a pessoa que ele atende. */
export const VEEM_OS_APLICATIVOS: readonly string[] = ['presidente', 'gerente', 'suporte'];

/** O que a pessoa viu já não é o que está lá: o aviso diz, e a tela lê de novo. */
export const PEDE_RELER: ReadonlySet<string> = new Set([
  'ACHADO_NAO_ENCONTRADO', 'JA_ARRUMADO', 'MUDOU', 'UMA_DE_CADA_VEZ', 'NAO_SE_ARRUMA_AQUI', 'NAO_E_DE_UM_TOQUE', 'PRODUTO_NAO_ENCONTRADO', 'PRESIDENTE_NAO_RECEBE', 'APLICATIVOS_DESLIGADO',
]);

// ───────────────────────────────────────────── a lista ─────────────────────────────

export const NIVEIS: readonly { nivel: Nivel; situacao: string; selo: string; tom: 'ok' | 'aviso' | 'info' | 'neutro' }[] = [
  { nivel: 'toque', situacao: 'Um toque', selo: 'Um toque', tom: 'ok' },
  { nivel: 'pin', situacao: 'Com o PIN', selo: 'Com o PIN', tom: 'aviso' },
  { nivel: 'portal', situacao: 'Só no Portal', selo: 'Só no Portal', tom: 'info' },
  { nivel: 'quieto', situacao: 'De propósito', selo: 'De propósito', tom: 'neutro' },
];
export const nivelDe = (n: Nivel) => NIVEIS.find((x) => x.nivel === n)!;

export type FiltroDaLista = { nivel: Nivel | null; aplicativo: string; busca: string };
export const SEM_FILTRO: FiltroDaLista = { nivel: null, aplicativo: '', busca: '' };

export const semAcento = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** As linhas da busca e do aplicativo: é sobre elas que cada situação conta. */
export function filtrar(linhas: readonly LinhaDaTela[], f: Pick<FiltroDaLista, 'aplicativo' | 'busca'>): LinhaDaTela[] {
  const procura = semAcento(f.busca.trim());
  return linhas.filter((l) => (!f.aplicativo || l.onde.includes(f.aplicativo as Aplicativo)) && (!procura || semAcento(`${l.nome} ${l.errado} ${l.ondeTexto} ${l.loja}`).includes(procura)));
}
/** A situação sem nenhuma linha some, menos a escolhida: ela continua ali para a pessoa sair dela. */
export const situacoesComLinha = (base: readonly LinhaDaTela[], escolhida: Nivel | null) => NIVEIS.filter((n) => n.nivel === escolhida || base.some((l) => l.nivel === n.nivel));

/**
 * A mesma linha depois de uma resposta: os ids diminuem quando um dos aplicativos já respondeu, e o primeiro deixa de ser o de antes.
 */
export const acharLinha = (linhas: readonly LinhaDaTela[], ids: readonly string[]): LinhaDaTela | null => linhas.find((l) => l.ids.some((id) => ids.includes(id))) ?? null;

// ───────────────────────────────────────────── as ações ─────────────────────────────

/** "no iFood", "na 99". */
export const NO: Record<Aplicativo, string> = { ifood: 'no iFood', '99food': 'na 99', gogem: 'no totem', regemboard: 'na TV' };
export const O: Record<Aplicativo, string> = { ifood: 'o iFood', '99food': 'a 99', gogem: 'o totem', regemboard: 'a TV' };
export const junta = (l: readonly string[]): string => (l.length < 2 ? (l[0] ?? '') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`);

const DE_UM_TOQUE: readonly AcaoDaLinha[] = ['abrir', 'pausar', 'religar', 'tirar_da_tv'];
export const ehDeUmToque = (a: AcaoDaLinha | 'ver'): boolean => a !== 'ver' && DE_UM_TOQUE.includes(a);

/** O passo a passo do Portal, para colar numa mensagem: numerado, com o que se vai mudar no alto. */
export function passosParaCopiar(l: Pick<LinhaDaTela, 'nome' | 'loja' | 'gaveta'>): string {
  const com = l.gaveta.partes.filter((p) => p.passos?.length);
  return [`${l.nome} · ${l.loja}`, ...com.flatMap((p) => ['', `${p.titulo}:`, ...p.passos!.map((x, i) => `${i + 1}. ${x}`)])].join('\n');
}

/** "R$ 41,90" → como o cliente vai ver. O valor é centavo inteiro. */
export const emReais = (centavos: number): string => (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** De quanto em quanto tempo perguntar de novo: de 2 em 2 segundos no começo, mais espaçado depois. Nulo: parou de esperar. */
export const ESPERA_RAPIDA_MS = 30_000;
export const ESPERA_TOTAL_MS = 150_000;
export function proximaPergunta(esperandoHaMs: number): number | null {
  if (esperandoHaMs >= ESPERA_TOTAL_MS) return null;
  return esperandoHaMs < ESPERA_RAPIDA_MS ? 2_000 : 5_000;
}

/** Enquanto algum aplicativo não respondeu, a aba se relê mais vezes. */
export const temAlgoIndo = (q: Pick<Quadro, 'linhas' | 'pausa'>): boolean => q.linhas.some((l) => l.andamento?.como === 'indo') || !!q.pausa?.pausados.some((p) => p.situacao === 'pedida');

/** O tempo da pausa pelo relógio da loja: "14:30". */
export const horaDaPausa = (iso: string): string => new Date(iso).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });

// ───────────────────────────────────────────── os ajustes ─────────────────────────────

export const LIMITES_DO_PRECO: readonly { v: string; rotulo: string }[] = [
  { v: '0', rotulo: 'Qualquer diferença' },
  { v: '100', rotulo: 'A partir de R$\u00a01,00' },
  { v: '200', rotulo: 'A partir de R$\u00a02,00' },
];
export const VENDAS_DA_FOTO: readonly { v: string; rotulo: string }[] = [
  { v: '30', rotulo: 'Vendeu 30 ou mais no mês' },
  { v: '60', rotulo: 'Vendeu 60 ou mais no mês' },
  { v: '0', rotulo: 'Não avisar' },
];
/** Os cancelamentos para contestar, em Atendimento. */
export const CONTESTAR_DE: readonly { v: string; rotulo: string }[] = [
  { v: '0', rotulo: 'Qualquer valor' },
  { v: '3000', rotulo: 'R$\u00a030,00' },
  { v: '5000', rotulo: 'R$\u00a050,00' },
];
export const CONTESTAR_LEMBRAR: readonly { v: string; rotulo: string }[] = [
  { v: '1', rotulo: 'Na véspera' },
  { v: '2', rotulo: '2 dias antes' },
  { v: '3', rotulo: '3 dias antes' },
];
const NUMEROS: readonly string[] = ['limitePreco', 'fotoVende', 'contestarDe', 'contestarLembrar'];
/** Na tela, a escolha é texto. */
export const ajustesNaTela = (v: AjustesDosAplicativos): Record<string, string | boolean> => ({
  lojaFechada: v.lojaFechada, semEstoque: v.semEstoque, voltou: v.voltou, limitePreco: String(v.limitePreco), horario: v.horario, fotoVende: String(v.fotoVende),
  contestarDe: String(v.contestarDe), contestarLembrar: String(v.contestarLembrar), contestarAcordo: v.contestarAcordo,
});
/** Só o que mudou, no formato da porta (V16). */
export const corpoDosAjustes = (valores: Record<string, string | number | boolean>, mudaram: readonly string[]): Partial<AjustesDosAplicativos> =>
  Object.fromEntries(mudaram.map((k) => [k, NUMEROS.includes(k) ? Number(valores[k]) : !!valores[k]]));
