import type { AjustesDosPrazos } from './ajustes';
import { somarDias } from './contas-dos-prazos';
import { frasePedindo, type LinhaDoPrazo, type TipoDePrazo } from './linhas-dos-prazos';

// O QUE AVISAR, e quando (protótipo, "As regras e quando ele avisa"): funções puras sobre as MESMAS linhas da tela. Aqui não sai mensagem
// nenhuma: quem manda (a fase D5) pega o aviso de hoje de cada prazo e guarda a `chave`, para não repetir.
//
// Dois não se desligam (DP-15): o último dia seguro da rescisão e o do papel das férias. Eles saem mesmo com o prazo adiado.

export interface MarcaDoAviso {
  marca: string;
  dia: string;
  obrigatorio: boolean;
}

export interface AvisoDoPrazo {
  /** Um aviso por prazo e por marca: a mesma chave nunca sai duas vezes. */
  chave: string;
  linhaId: string;
  tipo: TipoDePrazo;
  colaboradorId: string | null;
  unidadeId: string | null;
  marca: string;
  obrigatorio: boolean;
  /** Sem valor em reais: serve ao presidente e ao gerente. Quem recebe cada tipo é decidido por quem manda. */
  texto: string;
}

/** Os outros dois avisos de férias, conforme o primeiro. */
const DEPOIS_DO_PRIMEIRO: Record<AjustesDosPrazos['primeiroAvisoDeFerias'], readonly number[]> = { 120: [120, 60, 45], 90: [90, 60, 45], 60: [60, 45, 30] };
const ANTES_DO_FIM: Record<AjustesDosPrazos['avisoDaExperiencia'], readonly number[]> = { 15: [15, 5], 10: [10, 3], 3: [3] };
const NO_ULTIMO_DIA = 0;

const antes = (dia: string, dias: readonly number[], obrigatorioNoUltimo = false): MarcaDoAviso[] =>
  dias.map((n) => ({ marca: `${n}`, dia: somarDias(dia, -n), obrigatorio: obrigatorioNoUltimo && n === NO_ULTIMO_DIA }));

/** Os dias em que este prazo avisa, do primeiro ao último. O que não tem data (falta o dado) não avisa: a lista é que mostra. */
export function marcasDoAviso(l: Pick<LinhaDoPrazo, 'tipo' | 'data' | 'seguro' | 'situacao'>, a: AjustesDosPrazos): MarcaDoAviso[] {
  const { data, seguro } = l;
  if (l.situacao === 'falta' || !data) return [];
  const desdeQueApareceu: MarcaDoAviso = { marca: 'apareceu', dia: '', obrigatorio: false };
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
      return [desdeQueApareceu, ...(seguro ? antes(seguro, [NO_ULTIMO_DIA]) : [])];
    case 'base':
      return a.lembrarDoReajuste ? antes(data, [60, 30, 7]) : [];
    default:
      return [];
  }
}

/**
 * O aviso que vale hoje: a última marca já alcançada, e não uma mensagem por marca perdida. O prazo adiado fica quieto até o dia escolhido,
 * menos nos dois que não se desligam.
 */
export function avisoDeHoje(l: LinhaDoPrazo, a: AjustesDosPrazos, hoje: string): AvisoDoPrazo | null {
  const alcancadas = marcasDoAviso(l, a).filter((m) => m.dia <= hoje);
  const m = alcancadas[alcancadas.length - 1];
  if (!m || (l.adiadoAte && !m.obrigatorio)) return null;
  return {
    chave: `${l.chave}@${m.marca}`, linhaId: l.id, tipo: l.tipo, colaboradorId: l.colaboradorId, unidadeId: l.unidadeId, marca: m.marca,
    obrigatorio: m.obrigatorio, texto: `${l.quem}: ${frasePedindo(l, hoje)}`,
  };
}

/** Todos os avisos de hoje, na ordem das linhas. */
export const avisosDeHoje = (linhas: readonly LinhaDoPrazo[], a: AjustesDosPrazos, hoje: string): AvisoDoPrazo[] =>
  linhas.map((l) => avisoDeHoje(l, a, hoje)).filter((x): x is AvisoDoPrazo => x !== null);
