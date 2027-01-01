import { sql } from 'drizzle-orm';
import { dataNoFuso, horaNoFuso, somarDias } from '../../common/data';
import { ehDia } from '../../common/regras-escala';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O DÓLAR DO BANCO CENTRAL (D-AG-79, mig 672): a conta da IA vem em dólar, e a tela do presidente mostra em reais pelo valor de VENDA do PTAX. Quem pede
// ao site e quem grava é a rotina (`dolar.rotina.ts`); aqui se lê a resposta e a cotação guardada. Um dólar só para a tela inteira, o último, com o dia.

export type Dolar = { /** Reais por dólar: 5.6768. */ venda: number; /** O dia da cotação (AAAA-MM-DD). */ dia: string };

/** O Carnaval e a virada do ano juntam poucos dias sem cotação: 15 dias para trás sempre trazem uma. */
const DIAS_PARA_TRAS = 15;
/** Fora disto, não é o preço do dólar em reais. */
const [MENOR, MAIOR] = [1, 50];

/** O Banco Central lê a data como mês-dia-ano. */
const noFormatoDele = (iso: string): string => `${iso.slice(5, 7)}-${iso.slice(8, 10)}-${iso.slice(0, 4)}`;

export const enderecoDoDolar = (hoje: string): string =>
  'https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/CotacaoDolarPeriodo(dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)' +
  `?@dataInicial='${noFormatoDele(somarDias(hoje, -DIAS_PARA_TRAS))}'&@dataFinalCotacao='${noFormatoDele(hoje)}'` +
  `&$orderby=${encodeURIComponent('dataHoraCotacao desc')}&$top=5&$format=json&$select=cotacaoVenda,dataHoraCotacao`;

/** A cotação mais nova da resposta. O que não é a cotação esperada é recusado: não se adivinha dólar. */
export function lerDolarDaResposta(resposta: unknown, hoje: string): Dolar {
  const crus = (resposta as any)?.value;
  if (!Array.isArray(crus)) throw new Error('a resposta não é a cotação do dólar');
  const L = crus.flatMap((x: any) => {
    const quando = typeof x?.dataHoraCotacao === 'string' ? x.dataHoraCotacao : '';
    const dia = quando.slice(0, 10);
    return ehDia(dia) && dia <= hoje && typeof x?.cotacaoVenda === 'number' ? [{ quando, dia, venda: x.cotacaoVenda as number }] : [];
  });
  if (!L.length) throw new Error('a resposta veio sem nenhuma cotação');
  const maisNova = L.reduce((m, x) => (x.quando > m.quando ? x : m));
  if (!(maisNova.venda >= MENOR && maisNova.venda <= MAIOR)) throw new Error('o valor que veio não parece o do dólar');
  return { venda: maisNova.venda, dia: maisNova.dia };
}

/** O fechamento sai no começo da tarde. Depois desta hora, a leitura da véspera já não serve. */
export const HORA_DA_COTACAO = '14:30';
/** A última vez que o relógio de Brasília passou pela hora da cotação ('AAAA-MM-DD HH:MM'). */
export function ultimaHoraDaCotacao(agora: Date): string {
  const dia = dataNoFuso(agora);
  return `${horaNoFuso(agora) >= HORA_DA_COTACAO ? dia : somarDias(dia, -1)} ${HORA_DA_COTACAO}`;
}

/** A cotação guardada, ou null (nenhuma lida ainda, ou o banco sem a tabela). */
export async function dolarGuardado(ex: { execute: (q: any) => Promise<any> }): Promise<Dolar | null> {
  try {
    const r = await ex.execute(sql`select venda::float8 as venda, dia::text as dia from bc_dolar where moeda = 'USD' and venda is not null`);
    const l = (r?.rows ?? r ?? [])[0];
    return l ? { venda: Number(l.venda), dia: String(l.dia) } : null;
  } catch (e: any) {
    if (e?.code === '42P01' || e?.cause?.code === '42P01') return null; // o banco sem a 672
    throw e;
  }
}
