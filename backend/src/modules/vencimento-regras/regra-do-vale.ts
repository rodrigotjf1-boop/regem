import { lucroDoPratoLigado } from '../../common/lucro-do-prato';
import type { Prazo } from './vencimento-regras';

// O LIMITE DO VALE (LP3 de "Lucro de cada prato, taxas e contas de consumo"; mig 659): a taxa que a operadora do vale-refeição e do
// vale-alimentação pode cobrar da loja, e em quantos dias ela repassa. É da distribuição e mora na tabela das regras por lugar, com a norma.
//
// ⚠️ Não vale por 180 dias, como as outras: a norma já foi suspensa e voltou, e a loja escreve a uma empresa com base nela. A leitura vale SÓ NO
// DIA em que alguém da DMS a fez. No outro dia, a mensagem à operadora espera outra leitura. Suspensa a norma, a DMS desliga a regra: a loja
// para de comparar. Ninguém abre o endereço da norma sozinho.
//
// O prazo em palavras tem forma fixa, porque daqui saem os dois números: "Taxa de até 3,6% e repasse em até 15 dias corridos".

export const TIPO_DO_VALE = 'vale_limite';
const DO_VALE = { tipo: TIPO_DO_VALE, nome: 'Vale: limite da taxa e prazo do repasse', folga: 0 } as const;

/** O que o console oferece hoje: só com a peça ligada. */
export const regrasLidasNoDia = (): readonly { tipo: string; nome: string; folga: number }[] => (lucroDoPratoLigado() ? [DO_VALE] : []);
export const regraDoVale = (tipo: unknown): typeof DO_VALE | undefined => (tipo === TIPO_DO_VALE ? DO_VALE : undefined);

export interface LimiteDoVale {
  /** Em centésimos de 1%: 360 = 3,6%. */
  tetoCentesimos: number;
  prazoDias: number;
}
const FORMA = /^Taxa de até (\d{1,2})(?:,(\d{1,2}))?% e repasse em até (\d{1,2}) dias corridos$/;
export function limiteDoVale(texto: unknown): LimiteDoVale | null {
  const m = typeof texto === 'string' ? FORMA.exec(texto.replace(/\s+/g, ' ').trim()) : null;
  if (!m) return null;
  const l = { tetoCentesimos: Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')), prazoDias: Number(m[3]) };
  return l.tetoCentesimos > 0 && l.prazoDias > 0 ? l : null;
}

/** O que falta para a regra do vale valer. Nulo: está certo. */
export function oQueFaltaNaRegraDoVale(p: Pick<Prazo, 'prazoTipo' | 'prazoTexto'>, folgaDias: number | null): string | null {
  if (p.prazoTipo !== 'texto' || !limiteDoVale(p.prazoTexto)) return 'Escreva assim, só mudando os números: "Taxa de até 3,6% e repasse em até 15 dias corridos".';
  return folgaDias === null ? null : 'A regra do vale não tem folga.';
}
