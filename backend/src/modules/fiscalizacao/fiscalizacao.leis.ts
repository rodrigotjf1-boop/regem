import { dataNaTela } from '../vencimentos/vencimentos.regras';
import type { Orgao, Prazo, TipoDoCaso, UnidadeDoPrazo } from './fiscalizacao.regras';

// QUANDO O FISCAL CHEGA — A TABELA DAS LEIS (QF-3). Vale sempre o prazo escrito no papel: esta tabela só CONFERE, e avisa quando os dois
// não batem, com a fonte e o dia em que ela foi lida. Nada aqui muda uma data. Também é daqui o desconto da multa (QF-6): quanto baixa e o
// que a loja perde ao aceitar, sem recomendar pagar.
//
// Regra nova entra com a lei aberta e lida, nunca de memória. O que ainda não tem fonte fica de fora: o prazo da prefeitura, e o da
// Vigilância e do Procon no Rio e em Campinas [confirmar no papel e com o advogado].

/** O dia em que as normas abaixo foram abertas e lidas. */
export const LEIS_LIDAS_EM = '2026-12-14';

export interface LugarDaRegra {
  uf: string;
  /** O código do IBGE da cidade; `null` = o estado inteiro. */
  codigoMunicipio: number | null;
}
export interface LeiDoPrazo {
  orgao: Orgao;
  tipos: readonly TipoDoCaso[];
  /** `null` = a regra nacional. */
  onde: LugarDaRegra | null;
  quantos: number;
  unidade: UnidadeDoPrazo;
  lei: string;
  link: string;
}
export interface LeiDoDesconto {
  orgao: Orgao;
  onde: LugarDaRegra | null;
  porcento: number;
  dias: number;
  /** O que a loja perde ao pagar com ele. */
  perde: string;
  lei: string;
  link: string;
}

const SP: LugarDaRegra = { uf: 'SP', codigoMunicipio: null };
const CAPITAL_PAULISTA: LugarDaRegra = { uf: 'SP', codigoMunicipio: 3550308 };
const LEI_6437 = 'https://www.planalto.gov.br/ccivil_03/leis/l6437.htm';
const DECRETO_2181 = 'https://www.planalto.gov.br/ccivil_03/decreto/d2181.htm';
const PORTARIA_229 = 'https://www.procon.sp.gov.br/wp-content/uploads/2024/08/PORTARIA_NORMATIVA_229_2022.pdf';

export const LEIS_DO_PRAZO: readonly LeiDoPrazo[] = [
  { orgao: 'vigilancia', tipos: ['auto'], onde: null, quantos: 15, unidade: 'dias', lei: 'Lei 6.437/1977, art. 22', link: LEI_6437 },
  {
    orgao: 'vigilancia', tipos: ['auto'], onde: SP, quantos: 10, unidade: 'dias',
    lei: 'Código Sanitário do estado de São Paulo (Lei 10.083/1998), arts. 124 e 132',
    link: 'https://www.al.sp.gov.br/repositorio/legislacao/lei/1998/lei-10083-23.09.1998.html',
  },
  {
    orgao: 'vigilancia', tipos: ['auto'], onde: CAPITAL_PAULISTA, quantos: 10, unidade: 'dias',
    lei: 'Código Sanitário da cidade de São Paulo (Lei 13.725/2004), arts. 131, 139 e 147',
    link: 'https://legislacao.prefeitura.sp.gov.br/leis/lei-13725-de-09-de-janeiro-de-2004',
  },
  { orgao: 'procon', tipos: ['auto'], onde: null, quantos: 20, unidade: 'dias', lei: 'Decreto 2.181/1997, arts. 42 e 44', link: DECRETO_2181 },
  { orgao: 'procon', tipos: ['auto'], onde: SP, quantos: 15, unidade: 'dias', lei: 'Procon-SP, Portaria Normativa 229/2022, arts. 13 e 30 a 32', link: PORTARIA_229 },
  { orgao: 'procon', tipos: ['informacao'], onde: SP, quantos: 7, unidade: 'dias', lei: 'Procon-SP, Portaria Normativa 229/2022', link: PORTARIA_229 },
  {
    orgao: 'bombeiros', tipos: ['auto', 'orientacao'], onde: SP, quantos: 30, unidade: 'dias_uteis',
    lei: 'Decreto 69.118/2024 do estado de São Paulo, arts. 52 e 54',
    link: 'https://www.al.sp.gov.br/repositorio/legislacao/decreto/2024/decreto-69118-09.12.2024.html',
  },
  {
    orgao: 'trabalho', tipos: ['auto'], onde: null, quantos: 10, unidade: 'dias', lei: 'CLT, art. 629, e Portaria 667/2021',
    link: 'https://www.planalto.gov.br/ccivil_03/decreto-lei/del5452.htm',
  },
];

export const LEIS_DO_DESCONTO: readonly LeiDoDesconto[] = [
  { orgao: 'vigilancia', onde: null, porcento: 20, dias: 20, perde: 'É desistir da defesa', lei: 'Lei 6.437/1977, art. 21', link: LEI_6437 },
  { orgao: 'procon', onde: SP, porcento: 30, dias: 15, perde: 'É confessar e desistir da defesa', lei: 'Procon-SP, Portaria Normativa 229/2022', link: PORTARIA_229 },
];

/** A visita que só orienta (QF-5): o direito da micro e da pequena empresa. */
export const LEI_DA_PRIMEIRA_VISITA = { lei: 'Lei Complementar 123/2006, art. 55', link: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp123.htm' };

const vale = (onde: LugarDaRegra | null, loja: LugarDaRegra | null): boolean =>
  !onde || (!!loja && onde.uf === loja.uf && (onde.codigoMunicipio === null || onde.codigoMunicipio === loja.codigoMunicipio));
const peso = (onde: LugarDaRegra | null): number => (!onde ? 0 : onde.codigoMunicipio === null ? 1 : 2);
/** A regra mais perto da loja: a da cidade vence a do estado, que vence a nacional. */
const aMaisPerto = <T extends { onde: LugarDaRegra | null }>(l: readonly T[], loja: LugarDaRegra | null): T | null =>
  [...l].filter((x) => vale(x.onde, loja)).sort((a, b) => peso(b.onde) - peso(a.onde))[0] ?? null;

export const leiDoPrazo = (orgao: Orgao, tipo: TipoDoCaso, loja: LugarDaRegra | null): LeiDoPrazo | null =>
  aMaisPerto(LEIS_DO_PRAZO.filter((l) => l.orgao === orgao && l.tipos.includes(tipo)), loja);
export const leiDoDesconto = (orgao: Orgao, loja: LugarDaRegra | null): LeiDoDesconto | null => aMaisPerto(LEIS_DO_DESCONTO.filter((l) => l.orgao === orgao), loja);

const NA_UNIDADE: Record<UnidadeDoPrazo, [string, string]> = { dias: ['dia', 'dias'], dias_uteis: ['dia útil', 'dias úteis'], horas: ['hora', 'horas'] };
/** "10 dias", "30 dias úteis", "48 horas". */
export const quantoTempo = (quantos: number, unidade: UnidadeDoPrazo): string => `${quantos} ${NA_UNIDADE[unidade][quantos === 1 ? 0 : 1]}`;

export interface ConferenciaDaLei {
  frase: string;
  lei: string;
  link: string;
  lidaEm: string;
}

/**
 * O prazo do papel contra o da lei. `null` = batem, ou não há regra lida para esta loja. A regra nacional que não é a da cidade vem com o
 * aviso de que a daqui pode ser outra: a lei local pode encurtar o prazo.
 */
export function conferirComALei(c: { orgao: Orgao; tipo: TipoDoCaso; prazo: Prazo | null }, loja: LugarDaRegra | null): ConferenciaDaLei | null {
  const l = leiDoPrazo(c.orgao, c.tipo, loja);
  // O papel que traz a data pronta não diz quantos dias deu: não há o que comparar.
  if (!l || !c.prazo || (typeof c.prazo === 'object' && 'ate' in c.prazo)) return null;
  if (c.prazo !== 'sem' && c.prazo.quantos === l.quantos && c.prazo.unidade === l.unidade) return null;
  const daLei = quantoTempo(l.quantos, l.unidade);
  const outra = l.onde ? '' : ' A regra do estado ou da cidade pode ser outra.';
  const frase =
    c.prazo === 'sem'
      ? `O papel não diz o prazo. A lei dá ${daLei}.${outra} Confirme com quem responde.`
      : `O papel dá ${quantoTempo(c.prazo.quantos, c.prazo.unidade)}, e a lei dá ${daLei}. Vale o do papel.${outra} Confirme com quem responde.`;
  return { frase, lei: `${l.lei}, lida em ${dataNaTela(LEIS_LIDAS_EM)}`, link: l.link, lidaEm: LEIS_LIDAS_EM };
}
