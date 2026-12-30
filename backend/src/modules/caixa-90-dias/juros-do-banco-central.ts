import { sql } from 'drizzle-orm';
import { somarDias } from '../../common/data';
import { ehDia } from '../../common/regras-escala';
import { linhas, type Executor } from '../contas-a-pagar/contas.comum';
import { TIPOS_DE_CREDITO, type TaxasDoDinheiro, type TipoDeCredito } from './credito';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O JURO DA SEMANA, DO BANCO CENTRAL (CX-7) — a lista pública com o que cada banco cobrou das empresas em cada tipo de crédito. O Regem guarda
// o do meio da lista, com a semana dele. Quem pede ao site e quem grava é a rotina (`juros.rotina.ts`); aqui se lê a resposta e o guardado.

/** O código de cada tipo na lista, sempre no juro combinado na hora (pré-fixado). */
export const CODIGO_DO_JURO: Record<TipoDeCredito, string> = { antecipar: '303101', giro: '210101', garantida: '217101', especial: '216101' };
/** O segmento das empresas. O outro é o das pessoas. */
const DAS_EMPRESAS = '2';
/** Cabem algumas semanas em cada leitura: é pela virada para a anterior que se sabe que a mais nova veio inteira. */
export const LINHAS_POR_LEITURA = 300;
export const enderecoDoJuro = (codigo: string): string =>
  'https://olinda.bcb.gov.br/olinda/servico/taxaJuros/versao/v2/odata/ConsultaUnificada' +
  `?$filter=${encodeURIComponent(`codigoSegmento eq '${DAS_EMPRESAS}' and codigoModalidade eq '${codigo}'`)}&$top=${LINHAS_POR_LEITURA}&$format=json`;

export type JuroDaSemana = { de: string; ate: string; /** 1646 é 16,46% ao ano. */ anoCentesimos: number; bancos: number };

/** O do meio da lista, na semana mais nova que a resposta traz inteira. O que não é a lista esperada é recusado: não se adivinha juro. */
export function lerJuroDaSemana(resposta: unknown, codigo: string): JuroDaSemana {
  const crus = (resposta as any)?.value;
  if (!Array.isArray(crus)) throw new Error('a resposta não é a lista de juros');
  const L = crus.flatMap((x: any) => {
    const [de, ate, ano] = [x?.InicioPeriodo, x?.FimPeriodo, x?.TaxaJurosAoAno];
    const serve = String(x?.codigoSegmento) === DAS_EMPRESAS && String(x?.codigoModalidade) === codigo && ehDia(de) && ehDia(ate) && typeof ano === 'number' && ano >= 0;
    return serve ? [{ de: de as string, ate: ate as string, ano: ano as number }] : [];
  });
  if (!L.length) throw new Error('a lista veio sem este tipo de crédito');
  const maisNova = L.reduce((m, x) => (x.ate > m.ate ? x : m));
  if (crus.length >= LINHAS_POR_LEITURA && L[L.length - 1].ate === maisNova.ate) throw new Error('a semana mais nova não veio inteira');
  const taxas = L.filter((x) => x.ate === maisNova.ate).map((x) => x.ano).sort((a, b) => a - b);
  const meio = (taxas[Math.floor((taxas.length - 1) / 2)] + taxas[Math.ceil((taxas.length - 1) / 2)]) / 2;
  return { de: maisNova.de, ate: maisNova.ate, anoCentesimos: Math.round(meio * 100), bancos: taxas.length };
}

// ─── O que está guardado ──────────────────────────────────────────────────────────────────

/** Mais velha que isto, a taxa não é mais a "da semana": a conta diz que falta. */
export const JURO_VALE_POR_DIAS = 60;
export type JuroGuardado = { tipo: TipoDeCredito; /** 0,17 é 17% ao ano. */ porAno: number; de: string; ate: string };

/** Do mais barato ao mais caro. O que falta não vem. */
export async function lerJuros(ex: Executor, hoje: string): Promise<JuroGuardado[]> {
  const L = linhas(
    await ex.execute(sql`select tipo, de::text as de, ate::text as ate, ano_centesimos as ano from bc_juro where ano_centesimos is not null and ate >= ${somarDias(hoje, -JURO_VALE_POR_DIAS)}::date`),
  );
  return TIPOS_DE_CREDITO.flatMap((tipo) => L.filter((l) => l.tipo === tipo).map((l) => ({ tipo, porAno: Number(l.ano) / 10_000, de: l.de ?? l.ate, ate: l.ate })));
}
export const taxasDe = (juros: readonly JuroGuardado[]): TaxasDoDinheiro => Object.fromEntries(juros.map((j) => [j.tipo, j.porAno]));
