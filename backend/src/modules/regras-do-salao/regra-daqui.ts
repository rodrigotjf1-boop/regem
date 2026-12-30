import { somarDias } from '../../common/data';
import { CONFERIDA_DIAS, type LugarDaLoja, type Regra, regraDoLugar, situacaoDaRegra } from '../vencimento-regras/vencimento-regras';

// A REGRA DO SALÃO NO LUGAR DA LOJA. A escolha é a das regras por cidade (cidade, estado, Brasil), com duas diferenças: aqui a regra só é CERTA
// nos 180 dias da conferência (nos 30 seguintes ela já aparece como "a DMS está conferindo"), e a regra que não é daqui não aparece.

export interface RegraCerta {
  estado: 'certa';
  /** A frase que a loja lê. */
  lei: string;
  norma: string;
  normaUrl: string | null;
  conferidaEm: string;
  /** O último dia em que ela vale como certa, sem conferência nova. */
  valeAte: string;
  observacao: string | null;
}
export type RegraDaqui = RegraCerta | { estado: 'conferindo' };

/** Nulo: não há esta regra aqui (nem conferida, nem esperando a conferência). */
export function regraDaqui(regras: readonly Regra[], tipo: string, lugar: LugarDaLoja | null, hoje: string): RegraDaqui | null {
  const { regra, motivo } = regraDoLugar(regras, tipo, lugar, hoje);
  if (!regra) return motivo === 'sem_conferencia' ? { estado: 'conferindo' } : null;
  if (situacaoDaRegra(regra.conferidaEm, hoje) !== 'conferida' || !regra.prazoTexto) return { estado: 'conferindo' };
  return {
    estado: 'certa',
    lei: regra.prazoTexto,
    norma: regra.norma,
    normaUrl: regra.normaUrl ?? null,
    conferidaEm: regra.conferidaEm!,
    valeAte: somarDias(regra.conferidaEm!, CONFERIDA_DIAS),
    observacao: regra.observacao ?? null,
  };
}

export const ehCerta = (r: RegraDaqui | null | undefined): r is RegraCerta => r?.estado === 'certa';

/** O que entra nos lugares marcados da arte. */
export interface ValoresDaArte {
  lotacao?: number | null;
  couvert?: string | null;
  de?: string | null;
  ate?: string | null;
}
export interface ArteDaPlaca {
  /** Nulo: a regra não traz arte, ou falta dizer o que ela escreve. */
  linhas: string[] | null;
  /** O que a loja precisa dizer antes de a arte sair. */
  falta: 'lotacao' | 'show' | null;
  dica: string | null;
}

/** A arte que a regra manda escrever, com os números da loja no lugar. */
export function arteDaRegra(observacao: string | null, v: ValoresDaArte): ArteDaPlaca {
  const t = String(observacao ?? '');
  const parte = (nome: string) => new RegExp(`${nome}:\\s*(.*?)(?=\\s*(?:Arte|Dica):|$)`, 's').exec(t)?.[1].trim() || null;
  const dica = parte('Dica');
  const arte = parte('Arte');
  if (!arte) return { linhas: null, falta: null, dica };
  let falta: ArteDaPlaca['falta'] = null;
  const no = (valor: string | number | null | undefined, oQue: 'lotacao' | 'show') => {
    if (valor === null || valor === undefined || valor === '') falta ??= oQue;
    return String(valor ?? '');
  };
  const linhas = arte
    .split('|')
    .map((l) =>
      l
        .trim()
        .replace(/\{lotacao\}/g, () => no(v.lotacao, 'lotacao'))
        .replace(/\{couvert\}/g, () => no(v.couvert, 'show'))
        .replace(/\{de\}/g, () => no(v.de, 'show'))
        .replace(/\{ate\}/g, () => no(v.ate, 'show')),
    )
    .filter(Boolean);
  return { linhas: falta ? null : linhas, falta, dica };
}
