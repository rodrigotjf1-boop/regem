import { sql, type SQL } from 'drizzle-orm';
import type { CasoDaDecisao } from './gestor-whatsapp-decisao';

// UMA VOZ SÓ (PV2c). O aviso da Central ao gestor pode sair pelo Mister. A Central continua dona da fila e da marca do que já saiu
// (`aviso_gestor_whatsapp`: por caso, pessoa e nível), e só na hora de mandar pergunta se o Mister fala com aquela pessoa:
//  • `saiu` ou `guardado`: o caso daquela pessoa está entregue. Pelo número da loja não vai.
//  • `nao_pode`: o Mister não tem como falar com ela agora. Vai pelo número da loja, como sempre foi, a quem o tem ligado.
// Quem fala é o Mister, que se apresenta quando o servidor sobe. Sem ele, ou sem nenhuma empresa que tenha ligado os avisos, a rotina é a de antes.

export type TipoDoAvisoDaCentral = 'decisao' | 'ninguem_pegou';
export type SaidaPelaVoz = 'saiu' | 'guardado' | 'nao_pode';
/** Uma empresa em que o Mister leva este aviso, e a que níveis. */
export type OndeAVozFala = { tenantId: string; tipo: TipoDoAvisoDaCentral; niveis: string[] };

export type AvisoPelaVoz = {
  /** O id da marca na Central: a mesma marca nunca sai duas vezes. */
  marca: string;
  tenantId: string;
  unidadeId: string | null;
  colaboradorId: string;
  tipo: TipoDoAvisoDaCentral;
  caso: CasoDaDecisao;
  /** "Aceitar pelo WhatsApp até", em centavos; nulo = sem limite. */
  limite: number | null;
};

/** Alguém pegou o caso de que esta pessoa foi avisada. */
export type PegouPelaVoz = { tenantId: string; unidadeId: string | null; colaboradorId: string; chamadoId: string; texto: string };

export interface VozDoGestor {
  /** Onde o Mister fala agora. Lista vazia = em nenhum lugar. Nunca lança. */
  ondeFala(soEmpresas?: string[]): Promise<OndeAVozFala[]>;
  /** Nunca lança: o que deu errado é `nao_pode`. */
  avisar(p: AvisoPelaVoz): Promise<SaidaPelaVoz>;
  pegou(p: PegouPelaVoz): Promise<SaidaPelaVoz>;
}

/** O Mister leva este tipo a este nível, nesta empresa? */
export const aVozFala = (onde: readonly OndeAVozFala[], p: { tenantId: string; tipo: string; nivel: string | null | undefined }): boolean =>
  onde.some((o) => o.tenantId === p.tenantId && o.tipo === p.tipo && !!p.nivel && o.niveis.includes(p.nivel));

/** `(empresa, tipo, nível)` está entre os lugares em que o Mister fala? */
export function sqlAVozFala(onde: readonly OndeAVozFala[], empresa: SQL, tipo: SQL, nivel: SQL): SQL {
  const trios = onde.flatMap((o) => o.niveis.map((n) => sql`(${o.tenantId}::uuid, ${o.tipo}::text, ${n}::text)`));
  return trios.length ? sql`(${empresa}, ${tipo}, ${nivel}) in (${sql.join(trios, sql`, `)})` : sql`false`;
}
