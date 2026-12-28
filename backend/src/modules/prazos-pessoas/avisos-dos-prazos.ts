import type { OndeFica } from '../fiscal-conferencia/fiscal-conferencia.textos';
import type { AjustesDosPrazos } from './ajustes';
import { somarDias } from './contas-dos-prazos';
import type { LinhaDoPrazo, TipoDePrazo } from './linhas-dos-prazos';
import { NOS_AVISOS_DO_MISTER } from './textos';

// O QUE AVISAR, e quando (protótipo, "As regras e quando ele avisa"): funções puras sobre as MESMAS linhas da tela. Aqui não sai mensagem
// nenhuma: o que ela diz está em `frases-do-aviso.ts`, e quem manda é a volta dos avisos do Mister (`mister/mister-avisos-prazos.ts`), que
// guarda a marca da última mensagem para não repetir.

/**
 * Os dois que o desenho diz que não se desligam (DP-15): o último dia seguro da rescisão e o do papel das férias. ESPERA O SIM DO DONO: até
 * lá são avisos comuns, ligados de fábrica, que a pessoa pode adiar, calar e desligar. Com o sim, isto vira `true` e `prazo_dia_seguro` entra
 * em `AVISOS_OBRIGATORIOS` (`mister/mister-travas.ts`); a spec do Mister cobra os dois juntos.
 */
export const OS_DOIS_NAO_SE_DESLIGAM: boolean = false;

/** Como os Ajustes dizem este aviso. Sem `onde`, ele não se muda em lugar nenhum, e a tela põe o cadeado. */
export interface AvisoNosAjustes {
  texto: string;
  onde: OndeFica | null;
}
export const diaSeguroNosAjustes = (ligado: boolean, semDesligar = OS_DOIS_NAO_SE_DESLIGAM): AvisoNosAjustes =>
  semDesligar ? { texto: 'Sempre avisa', onde: null } : { texto: ligado ? 'Ligado' : 'Desligado', onde: NOS_AVISOS_DO_MISTER };

export interface MarcaDoAviso {
  marca: string;
  /** O dia em que ela chega. Vazio: desde que o prazo apareceu. */
  dia: string;
  /** É um dos dois da DP-15. */
  diaSeguro: boolean;
}

export interface AvisoDoPrazo {
  /** A do prazo: um aviso por prazo. A marca é que diz se é hora de falar de novo. */
  chave: string;
  linhaId: string;
  tipo: TipoDePrazo;
  colaboradorId: string | null;
  unidadeId: string | null;
  marca: string;
  marcaEm: string;
  /** Até quando faz diferença responder: o último dia seguro e, depois dele, o da lei. Nulo quando não há mais um dia assim. */
  ate: string | null;
  /** O último dia seguro da rescisão ou do papel das férias chegou, ou já passou. */
  diaSeguro: boolean;
  /** Não se desliga nem se adia. */
  obrigatorio: boolean;
}

/** Os outros dois avisos de férias, conforme o primeiro. */
const DEPOIS_DO_PRIMEIRO: Record<AjustesDosPrazos['primeiroAvisoDeFerias'], readonly number[]> = { 120: [120, 60, 45], 90: [90, 60, 45], 60: [60, 45, 30] };
const ANTES_DO_FIM: Record<AjustesDosPrazos['avisoDaExperiencia'], readonly number[]> = { 15: [15, 5], 10: [10, 3], 3: [3] };
const NO_ULTIMO_DIA = 0;
/** Nestes, a data da linha é outra coisa: o limite do período, o primeiro dia das férias e até quando a soma vale. */
const SO_O_DIA_SEGURO: readonly TipoDePrazo[] = ['ferias', 'papel', 'afasta'];

const antes = (dia: string, dias: readonly number[], temDiaSeguro = false): MarcaDoAviso[] =>
  dias.map((n) => ({ marca: `${n}`, dia: somarDias(dia, -n), diaSeguro: temDiaSeguro && n === NO_ULTIMO_DIA }));

function marcasDoTipo(l: Pick<LinhaDoPrazo, 'tipo' | 'data' | 'seguro'> & { data: string }, a: AjustesDosPrazos): MarcaDoAviso[] {
  const { data, seguro } = l;
  switch (l.tipo) {
    case 'exper':
      return antes(data, ANTES_DO_FIM[a.avisoDaExperiencia]);
    case 'ferias':
      return seguro ? antes(seguro, [...DEPOIS_DO_PRIMEIRO[a.primeiroAvisoDeFerias], 2, NO_ULTIMO_DIA], true) : [];
    case 'papel':
      return seguro ? antes(seguro, [7, 2, NO_ULTIMO_DIA], true) : [];
    case 'rescisao':
      return seguro ? antes(seguro, [5, 2, NO_ULTIMO_DIA], true) : [];
    case 'pagar':
      return seguro ? antes(seguro, [5, 2, NO_ULTIMO_DIA]) : [];
    // O que a loja não esperava avisa quando aparece, e de novo no último dia seguro.
    case 'afasta':
    case 'pai':
    case 'piso':
      return [{ marca: 'apareceu', dia: '', diaSeguro: false }, ...(seguro ? antes(seguro, [NO_ULTIMO_DIA]) : [])];
    case 'base':
      return a.lembrarDoReajuste ? antes(data, [60, 30, 7]) : [];
    default:
      return [];
  }
}

/**
 * Os dias em que este prazo avisa, do primeiro ao último. O que não tem data (falta o dado) não avisa: a lista é que mostra. O dia que a pessoa
 * pediu em "Lembrar depois" é mais um deles.
 */
export function marcasDoAviso(l: Pick<LinhaDoPrazo, 'tipo' | 'data' | 'seguro' | 'situacao' | 'lembrarEm'>, a: AjustesDosPrazos): MarcaDoAviso[] {
  if (l.situacao === 'falta' || !l.data) return [];
  const marcas = marcasDoTipo({ ...l, data: l.data }, a);
  if (!marcas.length || !l.lembrarEm) return marcas;
  return [...marcas, { marca: `lembrar:${l.lembrarEm}`, dia: l.lembrarEm, diaSeguro: false }].sort((x, y) => (x.dia === y.dia ? 0 : x.dia < y.dia ? -1 : 1));
}

/** O aviso que vale hoje: a última marca já alcançada, e não uma mensagem por marca perdida. O prazo adiado fica quieto até o dia pedido. */
export function avisoDeHoje(l: LinhaDoPrazo, a: AjustesDosPrazos, hoje: string): AvisoDoPrazo | null {
  const alcancadas = marcasDoAviso(l, a).filter((m) => m.dia <= hoje);
  const m = alcancadas[alcancadas.length - 1];
  if (!m) return null;
  const diaSeguro = alcancadas.some((x) => x.diaSeguro);
  const obrigatorio = diaSeguro && OS_DOIS_NAO_SE_DESLIGAM;
  if (l.adiadoAte && !obrigatorio) return null;
  const ate = [l.seguro, SO_O_DIA_SEGURO.includes(l.tipo) ? null : l.data].find((d) => !!d && d >= hoje) ?? null;
  return {
    chave: l.chave, linhaId: l.id, tipo: l.tipo, colaboradorId: l.colaboradorId, unidadeId: l.unidadeId, marca: m.marca, marcaEm: m.dia, ate, diaSeguro, obrigatorio,
  };
}
