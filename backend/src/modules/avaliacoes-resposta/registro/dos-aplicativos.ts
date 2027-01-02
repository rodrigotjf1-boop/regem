import { sql } from 'drizzle-orm';
import { instanteDe } from '../../../common/fuso-sql';
import { diaDe, emMs, horaDe, linhas, listaPg, type Executor, type Loja } from '../avaliacoes.comum';
import { ehProblema } from '../problemas/problemas.regras';
import { assuntoDoRegistro } from '../problemas/problemas.textos';
import type { LinhaDoRegistro } from './registro.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O REGISTRO DO QUE CHEGOU PELO iFOOD E PELA 99 (o pedido de cancelamento ou de reembolso e o chat), além da avaliação. Uma linha por pedido. O que
// conta é o que o aplicativo mandou num campo fechado ou o que a equipe marcou no caso: o texto do cliente e o nome dele nem são lidos (RC-14).

/** Um caso de Atendimento de um pedido do iFood ou da 99, só com os campos fechados. */
export interface CasoDoAplicativo {
  id: string;
  /** Nulo: o pedido não está no Regem. */
  pedidoId: string | null;
  lugar: 'ifood' | '99food';
  lojaId: string | null;
  tipo: string;
  aberto: boolean;
  emMs: number;
  fechadoEm: number | null;
  /** Como acabou, pela decisão gravada no caso. */
  decisao: string | null;
  /** O que o cliente aceitou no lugar do que pediu. */
  proposta: string | null;
  /** O motivo do iFood (`handshakeType`). Nulo: só chegou o fim da conversa. */
  disputa: string | null;
  /** O que a equipe marcou no caso. */
  motivo: string | null;
  produtos: readonly string[];
  cancelado: boolean;
}

/** O que o cliente pediu ao aplicativo, por motivo do iFood. Quem desiste enquanto o pedido ainda está sendo feito não reclamou de nada. */
const DA_DISPUTA: Readonly<Record<string, string>> = {
  DELAY: 'Quis cancelar pela demora', AFTER_DELIVERY: 'Pediu o dinheiro de volta', AFTER_DELIVERY_PARTIALLY: 'Pediu de volta uma parte do dinheiro',
};
const DESISTIU = 'PREPARATION_TIME';
/** O que a equipe marca e não é reclamação do pedido. */
const NAO_CONTA: readonly string[] = ['nao', 'qualidade'];

/** O assunto da linha, ou nulo: não é reclamação. */
export function assuntoDoCaso(c: Pick<CasoDoAplicativo, 'tipo' | 'disputa' | 'motivo' | 'produtos' | 'cancelado'>): string | null {
  if (c.motivo && NAO_CONTA.includes(c.motivo)) return null;
  if (ehProblema(c.motivo)) return assuntoDoRegistro({ motivo: c.motivo, confirmado: true, atraso: null, produtos: c.produtos });
  if (c.tipo === 'reembolso_99') return 'Pediu o dinheiro de volta';
  if (c.tipo === 'disputa') {
    if (c.disputa === DESISTIU) return null;
    // Sem o motivo, o pedido cancelado pode ser só de quem desistiu: não dá para dizer que reclamou.
    return DA_DISPUTA[c.disputa ?? ''] ?? (c.cancelado ? null : 'Quis cancelar ou receber o dinheiro de volta');
  }
  return c.tipo === 'erro' ? assuntoDoRegistro({ motivo: null, confirmado: true, atraso: null, produtos: [] }) : null;
}

const COMO_ACABOU: Readonly<Record<string, string>> = {
  aceito: 'A loja aceitou', recusado: 'A loja não aceitou', recusado_automatico: 'A loja não aceitou', expirou: 'O prazo acabou sem resposta', reembolsado_pela_99: 'A 99 devolveu o dinheiro',
  encerrado_na_99: 'A 99 encerrou o assunto',
};
/** O que foi feito, e o dia em que acabou. */
export function feitoDoCaso(c: Pick<CasoDoAplicativo, 'aberto' | 'fechadoEm' | 'decisao' | 'proposta'>, fuso: string | null): Pick<LinhaDoRegistro, 'feito' | 'resolvida'> {
  if (c.aberto || c.fechadoEm === null) return { feito: 'A equipe está cuidando em Atendimento', resolvida: null };
  const proposta = c.proposta === 'ADDITIONAL_TIME' ? 'O cliente aceitou esperar mais' : 'O cliente aceitou a proposta da loja';
  return { feito: c.decisao === 'proposta_aceita' ? proposta : (COMO_ACABOU[c.decisao ?? ''] ?? 'Resolvida em Atendimento'), resolvida: diaDe(c.fechadoEm, fuso) };
}

/** O que diz mais do pedido: a marca da equipe, depois o motivo do aplicativo. */
const peso = (c: CasoDoAplicativo): number => (ehProblema(c.motivo) ? 3 : c.tipo === 'reembolso_99' || DA_DISPUTA[c.disputa ?? ''] ? 2 : 1);

/**
 * Uma linha por pedido: dois casos do mesmo pedido são a mesma reclamação, que chegou no primeiro e fica aberta enquanto um deles estiver. `jaContados`: os
 * pedidos que já entraram pela avaliação.
 */
export function linhasDosAplicativos(casos: readonly CasoDoAplicativo[], lojas: readonly Loja[], jaContados: ReadonlySet<string>): LinhaDoRegistro[] {
  const lojaDe = new Map(lojas.map((l) => [l.id, l]));
  const porPedido = new Map<string, CasoDoAplicativo[]>();
  for (const c of casos) {
    if ((c.pedidoId && jaContados.has(c.pedidoId)) || assuntoDoCaso(c) === null) continue;
    const chave = c.pedidoId ?? c.id;
    porPedido.set(chave, [...(porPedido.get(chave) ?? []), c]);
  }
  return [...porPedido.values()].map((dele): LinhaDoRegistro => {
    const porHora = [...dele].sort((a, b) => a.emMs - b.emMs || (a.id < b.id ? -1 : 1));
    const diz = porHora.reduce((a, b) => (peso(b) > peso(a) ? b : a));
    // A linha abre o caso que ainda está aberto; sem nenhum, o último que fechou.
    const abre = porHora.find((c) => c.aberto) ?? porHora.reduce((a, b) => ((b.fechadoEm ?? 0) >= (a.fechadoEm ?? 0) ? b : a));
    const loja = (abre.lojaId && lojaDe.get(abre.lojaId)) || null;
    const fuso = loja?.fuso ?? null;
    const { emMs: em } = porHora[0];
    return {
      tipo: 'atendimento', id: abre.id, lugar: abre.lugar, lojaId: abre.lojaId, loja: loja?.nome ?? null, emMs: em, dia: diaDe(em, fuso), hora: horaDe(em, fuso), assunto: assuntoDoCaso(diz)!,
      ...feitoDoCaso(abre, fuso),
    };
  });
}

/** Os casos do iFood e da 99 de um dia para cá. */
export async function lerCasosDosAplicativos(ex: Executor, o: { tenantId: string; lojas: readonly Loja[]; semLoja: boolean }, desde: string): Promise<CasoDoAplicativo[]> {
  const loja = sql`coalesce(p.unidade_id, c.unidade_id)`;
  const ids = listaPg(o.lojas.map((l) => l.id));
  return linhas(await ex.execute(sql`
    select c.id::text as id, c.pedido_id::text as "pedidoId", c.canal as lugar, ${loja}::text as "lojaId", c.tipo, (c.status <> 'resolvido') as aberto, ${emMs(sql`c.criado_em`)} as "emMs",
           ${emMs(sql`c.resolvido_em`)} as "fechadoEm", c.decisao, c.detalhe -> 'encerramento' -> 'proposta' ->> 'tipo' as proposta, nullif(c.detalhe -> 'disputa' ->> 'tipo', '') as disputa,
           c.detalhe -> 'classificacao' ->> 'motivo' as motivo, c.detalhe -> 'classificacao' -> 'produtos' as produtos, coalesce(p.status = 'cancelado', false) as cancelado
      from atendimento_chamado c left join pedido_externo p on p.id = c.pedido_id and p.tenant_id = c.tenant_id
     where c.tenant_id = ${o.tenantId}::uuid and c.criado_em >= ${instanteDe(desde)} and c.canal in ('ifood', '99food')
       and (c.tipo in ('disputa', 'reembolso_99', 'erro') or c.detalhe -> 'classificacao' ->> 'motivo' not in ('nao', 'outro', 'qualidade'))
       and ${o.semLoja ? sql`(${loja} = any(${ids}::uuid[]) or ${loja} is null)` : sql`${loja} = any(${ids}::uuid[])`}
     order by c.criado_em, c.id`)).map((x: any): CasoDoAplicativo => ({
    ...x, produtos: Array.isArray(x.produtos) ? x.produtos.filter((y: unknown) => typeof y === 'string') : [],
  }));
}
