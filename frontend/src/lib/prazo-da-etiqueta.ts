// O PRAZO DA ETIQUETA CONTRA O MÁXIMO DO ESTADO (fase S2 da "Segurança dos alimentos"; protótipo
// `mockups/regem-seguranca-dos-alimentos.html`, SA-7). O máximo, os textos, o que mudar e a ordem da lista vêm prontos do servidor
// (`modules/etiqueta-validade/prazo-da-etiqueta.ts`): a tela não faz conta com a regra. Aqui ficam a forma da resposta e a única escolha
// que é da tela: com qual dos dois prazos a etiqueta da gaveta "Gerar etiqueta" vai sair. Sem importar nada.

export type FonteDoPrazo = 'produto' | 'ficha';
/** A data de quem está fechado (ou acabou de ser feito) e a de depois de aberto. */
export type UsoDaEtiqueta = 'fechado' | 'aberto';
export type SituacaoDoPrazo = 'fabricante' | 'sem_limite' | 'passou' | 'vai_passar' | 'dentro';

export interface PrazoDaEtiqueta {
  fonte: FonteDoPrazo;
  id: string;
  nome: string;
  uso: UsoDaEtiqueta;
  dias: number;
  situacao: SituacaoDoPrazo;
  pedeAtencao: boolean;
  /** O tipo que a pessoa escolheu; nulo = ninguém escolheu, e a comparação é com a comida pronta. */
  tipo: string | null;
  sugestao: { tipo: string; texto: string; passa: boolean } | null;
  texto: string;
  /** O prazo que "Mudar para N dias" grava, e de onde vem o máximo. */
  mudarPara: number | null;
  maximo: string | null;
  /** O aviso da hora de imprimir. */
  aviso: string | null;
  regra: string | null;
  /** Por que a data é a do fabricante: o produto comprado pronto e fechado, ou porque alguém da loja disse. */
  doFabricante: 'comprado_pronto' | 'dito' | null;
}
export interface PrazosDaEtiqueta {
  faixa: { tom: 'atencao' | 'ok' | 'neutro'; texto: string; aviso: string | null; fontes: string[] };
  /** O ajuste "Avisar na impressão da etiqueta". */
  avisarAoImprimir: boolean;
  variasLojas: boolean;
  opcoesDeTipo: { id: string; nome: string; exemplo: string }[];
  dicaDaTroca: string;
  prazos: PrazoDaEtiqueta[];
}
/** Uma mudança por vez: o prazo que o Regem propôs, "é do fabricante" ou o tipo da comida. `de` = os dias que a tela mostrava. */
export type MudancaDoPrazo = { uso: UsoDaEtiqueta; de: number; para: number } | { uso: UsoDaEtiqueta; de: number; fabricante: boolean } | { tipo: string | null };

/** Resposta sem a lista não é "nenhum prazo": é leitura que falhou. */
export function conferirPrazos(r: unknown): PrazosDaEtiqueta {
  const d = r as PrazosDaEtiqueta | null;
  if (!Array.isArray(d?.prazos) || !Array.isArray(d.opcoesDeTipo) || !d.faixa) throw new Error('');
  return d;
}

export const emDias = (n: number): string => (n === 1 ? '1 dia' : `${n} dias`);
export const chaveDoPrazo = (p: Pick<PrazoDaEtiqueta, 'fonte' | 'id' | 'uso'>): string => `${p.fonte}:${p.id}:${p.uso}`;
/** Pede alguém agora: passou do máximo, vai passar, ou passaria se a comida for do tipo que o nome lembra. */
export const pedeAlguem = (p: PrazoDaEtiqueta): boolean => p.pedeAtencao || p.sugestao?.passa === true;

const DIA = 86_400_000;
const emMs = (dia: unknown): number => (typeof dia === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dia) ? Date.parse(`${dia}T00:00:00Z`) : NaN);
/** Quantos dias se passaram da fabricação até hoje. Sem as duas datas, ou com a fabricação no futuro, zero. */
export function diasDesdeAFabricacao(fabricacao: unknown, hoje: unknown): number {
  const n = Math.round((emMs(hoje) - emMs(fabricacao)) / DIA);
  return n > 0 ? n : 0;
}

/**
 * O prazo com que a etiqueta da gaveta sai. Nulo = a data não vem do cadastro (o lote e o insumo levam a do fabricante).
 * Em "Usado" vale o que vencer primeiro: o de fechado conta da fabricação, e o de aberto, de hoje. É a conta do servidor ao gerar.
 */
export function prazoDaGaveta(prazos: readonly PrazoDaEtiqueta[], fonteKey: string, tipoUso: 'novo' | 'usado', desdeAFabricacao: number): PrazoDaEtiqueta | null {
  const do_ = (uso: UsoDaEtiqueta) => prazos.find((p) => chaveDoPrazo(p) === `${fonteKey}:${uso}`) ?? null;
  const fechado = do_('fechado');
  if (tipoUso === 'novo') return fechado;
  const aberto = do_('aberto');
  if (!fechado || !aberto) return aberto ?? fechado;
  return aberto.dias < fechado.dias - desdeAFabricacao ? aberto : fechado;
}
