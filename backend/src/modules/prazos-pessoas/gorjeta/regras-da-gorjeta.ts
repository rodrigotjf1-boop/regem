// AS REGRAS DA GORJETA (fase D4): de onde vem cada número, com o dia em que a página foi lida, até quanto a loja pode ficar e o que muda na
// conta do imposto em 2027. A lei não diz como dividir: diz que a regra é a da convenção, do acordo ou, sem eles, a que a equipe aprovou. Por
// isso o Regem nasce sem regra, e nada aqui escolhe por ninguém.
import { CONFIGURACAO, type OndeFica } from '../../fiscal-conferencia/fiscal-conferencia.textos';
import type { Fonte } from '../regras-dos-prazos';
import { emReais } from '../textos';
import { ficaNaLoja } from './conta-da-gorjeta';

export const FONTES_DA_GORJETA = {
  lei: { nome: 'Lei 13.419/2017, que mudou o art. 457 da CLT', url: 'https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2017/lei/l13419.htm', lidaEm: '2026-12-28' },
  simples: { nome: 'Resolução CGSN 190/2026', url: 'https://normas.receita.fazenda.gov.br/sijut2consulta/link.action?idAto=152832', lidaEm: '2026-12-14' },
} as const satisfies Record<string, Fonte>;

/** De onde vem a regra que a loja confirmou. */
export const ORIGENS_DA_REGRA = ['convencao', 'acordo', 'contrato'] as const;
export type OrigemDaRegra = (typeof ORIGENS_DA_REGRA)[number];
export const DE_ONDE_VEM: Readonly<Record<OrigemDaRegra, string>> = { convencao: 'da convenção', acordo: 'de um acordo da loja', contrato: 'do contrato' };

/** Os de cada função. Todos com o mesmo número é o mesmo que dividir só pelas horas. */
export const PONTOS = { min: 1, max: 100 } as const;

/** O que a lei deixa a empresa do Simples reter para os encargos, quando a convenção ou o acordo dizem (§ 6º, I). */
export const RETER_NO_SIMPLES = 20;
const OFERECE = [0, 10, 20] as const;

export const NO_SINDICATO: OndeFica = { texto: 'Pessoas › Prazos e sindicato › Sindicato', rota: '/prazos-pessoas?parte=sindicato' };
export const NA_GORJETA: OndeFica = { texto: 'Pessoas › Prazos e sindicato › Gorjeta', rota: '/prazos-pessoas?parte=gorjeta' };

// ─── Até quanto a loja pode ficar ─────────────────────────────────────────────────────

export interface Teto {
  /** Em %, inteiro. Zero: nada. */
  ate: number;
  /** Por que é zero, e onde se resolve. */
  porque: string | null;
  onde: OndeFica | null;
}
/** O que decide o teto: o regime da loja e a cláusula da convenção que ela segue. */
export interface BaseDoTeto {
  /** Nulo: a loja ainda não disse o regime. */
  simples: boolean | null;
  /** A cláusula diz até quanto, em %. Nulo: não há cláusula marcada. */
  clausula: number | null;
  /** Alguém conferiu a convenção como ela está agora. */
  conferida: boolean;
}

/** Nasce em zero. Só passa disso com as três coisas juntas: o Simples, a cláusula marcada e a convenção conferida. */
export function tetoDaLoja(b: BaseDoTeto): Teto {
  const nada = (porque: string, onde: OndeFica | null): Teto => ({ ate: 0, porque, onde });
  if (b.clausula === null) return nada('A loja só fica com uma parte se a convenção deixar. Marque essa cláusula na ficha da convenção.', NO_SINDICATO);
  if (!b.conferida) return nada('A ficha da convenção ainda não foi conferida como está agora.', NO_SINDICATO);
  if (b.simples === null) return nada('Falta dizer o regime da loja.', CONFIGURACAO);
  if (!b.simples) return nada('Por enquanto, o Regem só separa uma parte para a loja que está no Simples.', null);
  return { ate: Math.min(Math.floor(b.clausula), RETER_NO_SIMPLES), porque: null, onde: null };
}

/** O que a tela oferece: nada, 10% e 20%, até onde a cláusula deixa, e o número dela. */
export const opcoesDeReter = (ate: number): number[] => [...new Set([...OFERECE.filter((x) => x <= ate), ate])].sort((a, b) => a - b);

// ─── A conta de 2027 ─────────────────────────────────────────────────────────

/** Desde este dia, no Simples, a gorjeta repassada inteira não entra na receita. */
export const REPASSADA_FICA_FORA = '2027-01-01';

export interface RecadoDoImposto {
  titulo: string;
  texto: string;
  /** O que falta para dizer o número. */
  onde: OndeFica | null;
  fonte: Fonte;
}

/** "8,5%", de 8.5: até duas casas, sem zero à direita. */
export const porcentoEscrito = (v: number): string => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;

/**
 * O que reter ou repassar muda na conta do imposto. Diz a regra e o número da loja, sem dizer o que fazer: quem escolhe é ela, com a
 * contabilidade. Nulo: a loja não está no Simples, ou não houve taxa no mês. `aliquota`: a efetiva do mês, em %. `mes`: o do número, quando a
 * tela não está aberta num mês.
 */
export function recadoDoImposto(
  o: { hoje: string; total: number; retem: number; teto: number; simples: boolean | null; aliquota: number | null; mes?: string },
): RecadoDoImposto | null {
  if (!o.simples || o.total <= 0) return null;
  const vai = o.hoje < REPASSADA_FICA_FORA;
  const regra = `No Simples, a gorjeta repassada inteira ${vai ? 'sai da conta do imposto a partir de 01/01/2027' : 'fica fora da conta do imposto desde 01/01/2027'}.`;
  const imposto = o.aliquota === null
    ? 'Falta a receita dos 12 meses para dizer quanto é na sua loja.'
    : `Num mês como ${o.mes ?? 'este'}, com ${porcentoEscrito(o.aliquota)} de imposto, são ${emReais(Math.round((o.total * o.aliquota) / 100))}.`;
  const guarda = o.teto > 0 ? ` Reter ${o.teto}% guarda ${emReais(ficaNaLoja(o.total, o.teto))} para os encargos.` : '';
  return {
    titulo: o.retem > 0 ? `Reter ${o.retem}% deixa a gorjeta na conta do imposto` : 'Repassar tudo tira a gorjeta da conta do imposto',
    texto: `${regra} ${imposto}${guarda} A contabilidade diz qual fica.`,
    onde: o.aliquota === null ? CONFIGURACAO : null, fonte: FONTES_DA_GORJETA.simples,
  };
}
