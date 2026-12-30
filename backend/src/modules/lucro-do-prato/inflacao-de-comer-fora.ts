import { REGIOES_DO_INDICE, type RegiaoDoIndice } from './regioes-do-indice';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A INFLAÇÃO DE COMER FORA (LP-8): só a leitura da resposta e a escolha do lugar, sem rede e sem banco. É a "Alimentação fora do domicílio" do
// IPCA, somada em 12 meses (tabela 7060 do IBGE, variável 2265, categoria 7432): pública, grátis e sem chave, com um número por mês para o
// país, dez regiões metropolitanas e seis cidades. O conteúdo é DADO de fora: cada campo é conferido, e a resposta que não é mais aquela é
// recusada inteira. O número guardado continua, com o mês dele.

export const BASE_DO_IBGE = 'https://servicodados.ibge.gov.br';
export const ENDERECO_DA_INFLACAO = `${BASE_DO_IBGE}/api/v3/agregados/7060/periodos/-1/variaveis/2265?localidades=${encodeURIComponent('N1[all]|N6[all]|N7[all]')}&classificacao=${encodeURIComponent('315[7432]')}`;

/** O código do Brasil na tabela. */
export const PAIS = '1';
/** Quanto subiu num lugar em 12 meses, até um mês (AAAA-MM), em centésimos de por cento: 679 = 6,79%. */
export type NoMes = { lugar: string; mes: string; centesimos: number };

const CONHECIDOS: ReadonlySet<string> = new Set([PAIS, ...REGIOES_DO_INDICE.map((r) => r.codigo)]);

export function lerInflacao(corpo: any): NoMes[] {
  const series = corpo?.[0]?.resultados?.[0]?.series;
  const lidos = new Map<string, NoMes>();
  for (const s of Array.isArray(series) ? series : []) {
    const lugar = String(s?.localidade?.id ?? '');
    const [periodo, valor] = Object.entries(s?.serie ?? {}).at(-1) ?? ['', ''];
    const mes = /^(\d{4})(0[1-9]|1[0-2])$/.exec(periodo);
    // O mês sem número vem com "..." ou "-": aquele lugar fica com o que já está guardado.
    if (CONHECIDOS.has(lugar) && mes && /^-?\d{1,2}(\.\d+)?$/.test(String(valor))) lidos.set(lugar, { lugar, mes: `${mes[1]}-${mes[2]}`, centesimos: Math.round(Number(valor) * 100) });
  }
  if (!lidos.has(PAIS)) throw new Error('a resposta não está no formato esperado');
  return [...lidos.values()];
}

// ─── Com que número esta loja se compara ─────────────────────────────────────

/** Por que ficou a do país, quando a loja pediu a da cidade: não se sabe a cidade, o IBGE não calcula a de lá, ou as lojas são de regiões diferentes. */
export type PorqueDoPais = 'sem_cidade' | 'sem_indice' | 'lojas_diferentes';
export type Inflacao = NoMes & { nome: string; onde: string; porque: PorqueDoPais | null };

const ONDE: Readonly<Record<string, string>> = { '3201': 'na Grande Vitória', '3301': 'no Rio de Janeiro' };

/**
 * `escolha`: a do ajuste — 'cidade', 'pais' ou o código de uma região. `municipios`: o código IBGE da cidade de cada loja; nulo quando o
 * cadastro não diz. O preço é um só para a empresa: com lojas em regiões diferentes, vale a do país. Nulo: nada foi lido ainda.
 */
export function escolherInflacao(escolha: string, municipios: readonly (number | null)[], guardados: readonly NoMes[]): Inflacao | null {
  const de = new Map(guardados.map((g) => [g.lugar, g]));
  const doPais = (porque: PorqueDoPais | null): Inflacao | null => {
    const g = de.get(PAIS);
    return g ? { ...g, nome: 'Brasil', onde: 'no país', porque } : null;
  };
  const daRegiao = (r: RegiaoDoIndice | undefined): Inflacao | null => {
    const g = r && de.get(r.codigo);
    return g ? { ...g, nome: r.nome, onde: ONDE[r.codigo] ?? `em ${r.nome}`, porque: null } : null;
  };
  if (escolha === 'pais') return doPais(null);
  if (escolha !== 'cidade') return daRegiao(REGIOES_DO_INDICE.find((r) => r.codigo === escolha)) ?? doPais('sem_indice');
  if (!municipios.length || municipios.includes(null)) return doPais('sem_cidade');
  const regioes = new Set(municipios.map((m) => REGIOES_DO_INDICE.find((r) => r.cidades.includes(m!))));
  return regioes.size > 1 ? doPais('lojas_diferentes') : (daRegiao([...regioes][0]) ?? doPais('sem_indice'));
}
