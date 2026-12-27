import type { PassosDaRescisao, Respostas } from './linhas-dos-prazos';

// O QUE CADA EVENTO QUER DIZER. O histórico (`prazo_pessoa_evento`, mig 625) só cresce, e é dele que sai o que está resolvido, adiado,
// renovado ou pago: não há coluna de situação para ficar para trás. Sem banco e sem relógio; quem lê já deixou de fora os desfeitos.

export const ACOES_DO_EVENTO = [
  'feito', 'adiado', 'desfeito', 'renovou', 'segue', 'fica', 'normal', 'encerra', 'conta', 'pago', 'comprovante', 'exame', 'papeis', 'recado', 'combinou',
  'dados', 'protecao', 'licenca', 'guardou', 'mudou', 'conferiu', 'confirmou', 'apagou',
] as const;
export type AcaoDoEvento = (typeof ACOES_DO_EVENTO)[number];

/** O que a loja respondeu sobre a experiência. */
export const DECISOES_DA_EXPERIENCIA = ['renovou', 'segue', 'fica', 'normal', 'encerra'] as const;
export type DecisaoDaExperiencia = (typeof DECISOES_DA_EXPERIENCIA)[number];
/** O que já foi feito da rescisão, cada um com o dia. */
export const PASSOS_DA_RESCISAO = ['conta', 'pago', 'exame', 'papeis'] as const;
export type PassoDaRescisao = (typeof PASSOS_DA_RESCISAO)[number];

/** O que se faz com a convenção guardada. */
export const PASSOS_DA_CONVENCAO = ['guardou', 'mudou', 'conferiu', 'confirmou', 'apagou'] as const;
export type PassoDaConvencao = (typeof PASSOS_DA_CONVENCAO)[number];

/** Os que dizem como um prazo está agora. */
export const QUE_DIZEM_COMO_ESTA: readonly AcaoDoEvento[] = ['feito', 'adiado', ...DECISOES_DA_EXPERIENCIA, ...PASSOS_DA_RESCISAO];
/** Os que se desfazem um a um. As férias combinadas voltam pela porta delas, junto com a Escala; dado se corrige, não se desfaz. */
export const QUE_SE_DESFAZEM: readonly AcaoDoEvento[] = QUE_DIZEM_COMO_ESTA;

export interface EventoLido {
  colaboradorId: string | null;
  chave: string;
  acao: AcaoDoEvento;
  dia: string | null;
  ate: string | null;
  /** O dia em que foi anotado, para quando o evento não diz outro. */
  em: string;
}

type PassosSemComprovante = Omit<PassosDaRescisao, 'comComprovante'>;

export interface EstadoDosPrazos extends Respostas {
  /** Chave da experiência → a última resposta. */
  experiencia: ReadonlyMap<string, DecisaoDaExperiencia>;
  /** Chave da rescisão → os passos. */
  rescisao: ReadonlyMap<string, PassosSemComprovante>;
  /** Pessoa → o dia em que a loja disse o contrato dela pela última vez. */
  contratoDitoEm: ReadonlyMap<string, string>;
}

const CAMPO_DO_PASSO: Record<PassoDaRescisao, keyof PassosSemComprovante> = { conta: 'contaEm', pago: 'pagoEm', exame: 'exameEm', papeis: 'papeisEm' };
const e = <T extends string>(lista: readonly T[], v: string): v is T => (lista as readonly string[]).includes(v);

/** O estado de agora, dos eventos na ordem em que aconteceram: no mesmo prazo, o último vale. */
export function estadoDosPrazos(eventos: readonly EventoLido[]): EstadoDosPrazos {
  const resolvidos = new Set<string>();
  const adiados = new Map<string, string>();
  const experiencia = new Map<string, DecisaoDaExperiencia>();
  const rescisao = new Map<string, PassosSemComprovante>();
  const contratoDitoEm = new Map<string, string>();
  for (const x of eventos) {
    if (x.acao === 'feito') resolvidos.add(x.chave);
    else if (x.acao === 'adiado' && x.ate) adiados.set(x.chave, x.ate);
    else if (x.acao === 'dados' && x.colaboradorId) contratoDitoEm.set(x.colaboradorId, x.dia ?? x.em);
    else if (e(DECISOES_DA_EXPERIENCIA, x.acao)) experiencia.set(x.chave, x.acao);
    else if (e(PASSOS_DA_RESCISAO, x.acao)) {
      const antes = rescisao.get(x.chave) ?? { contaEm: null, pagoEm: null, exameEm: null, papeisEm: null };
      rescisao.set(x.chave, { ...antes, [CAMPO_DO_PASSO[x.acao]]: x.dia ?? x.em });
    }
  }
  return { resolvidos, adiados, experiencia, rescisao, contratoDitoEm };
}
