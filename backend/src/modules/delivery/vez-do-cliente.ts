/* eslint-disable @typescript-eslint/no-explicit-any */
import { sql } from 'drizzle-orm';
import { appDoEntregadorLigadoSql } from '../../common/app-do-entregador';
import { ENTREGA_MARCADA_TARDE_MIN } from '../../common/entrega-marcada-tarde';

// A VEZ DO CLIENTE NA ENTREGA (pedido do dono, 07/12/2026): "quando o entregador sai com mais de um pedido… o cliente não deve
// ficar ciente de paradas, para evitar reclamações por ter passado em outros pontos antes. Ideal é só conseguir acompanhar o
// entregador quando ele estiver indo na direção do pedido do cliente". O cliente cujo pedido saiu com o entregador da loja junto
// com outros, e que ainda não é o próximo, recebe o aviso de que o pedido já está na rua com o link do rastreio — mas a página
// não mostra o entregador, a rota nem a previsão; quando ele termina a entrega de antes, o cliente recebe "o entregador está
// indo até você" e a página passa a mostrá-lo. Nunca se diz quantas entregas há antes nem em que lugar da fila ele está.
//
// Quem vem ANTES de um pedido `p` na rua (status `despachado`) com o entregador `E`:
//   • na mesma saída do app do entregador (o roteiro): a parada de número menor;
//   • fora dela (o despacho pelo painel, pelo QR ou uma saída de antes): o pedido do mesmo entregador despachado antes — e só se
//     saiu até SAIRAM_JUNTOS_MIN minutos antes (a mesma viagem). Um pedido despachado bem antes e que ninguém marcou como
//     entregue é de outra viagem: não segura a vez de quem saiu agora.
// Sem entregador no pedido, não há fila conhecida: é a vez (como sempre foi). Pedido fora da rua também (antes de sair, o mapa
// não mostra o entregador de qualquer jeito — `rastreioPublico`).
//
// Roda nos DOIS lados (só lê `pedido_externo`, que existe na loja e na nuvem — mig 212): a loja diz à nuvem, no aviso de
// "saiu", se o pedido espera a vez (`encaminharAvisoParaNuvem`); a nuvem decide o aviso de quem chegou à vez
// (`EntregadorService.avisarQuemChegouAVez`, com o registro `pedido_aviso_vez` da mig 568, só da nuvem).
//
// QUEM DIZ QUE O ENTREGADOR ESTÁ INDO É ELE (25/12/2026, ERR-1950). O aviso saía quando a entrega de antes era fechada, por quem quer
// que fosse. Com os entregadores sem o app, quem fecha é a loja, no acerto, com ele já no balcão: na noite de 23/12, 15 clientes
// receberam "o entregador está indo até você", metade mais de 1 h 55 depois da saída e a maioria entre 1 e 2 da manhã. Agora ele só
// sai quando o ENTREGADOR conclui a entrega de antes no app, ou quando a loja a cancela com o app dele ligado (o app manda seguir
// para a próxima) — e nunca mais de 2 horas depois da saída (a régua da entrega marcada tarde, ERR-1891). A entrega de antes fechada
// pela loja não avisa ninguém. Quem é a vez, na página do rastreio e no atendente, não muda: lá aparece a posição ao vivo, se houver.

/** Pedidos do mesmo entregador despachados até estes minutos antes "saíram juntos" (a mesma viagem). */
export const SAIRAM_JUNTOS_MIN = 20;

const JANELA = sql.raw(`interval '${SAIRAM_JUNTOS_MIN} minutes'`);

/**
 * "Há outra entrega do mesmo entregador antes desta, ainda na rua" — sobre a linha `p` de `pedido_externo` (o apelido é fixo:
 * quem usa escreve `from pedido_externo p`). Usa o índice da empresa; o conjunto `despachado` de uma empresa é pequeno.
 */
export const TEM_ENTREGA_ANTES = sql`exists (
  select 1 from pedido_externo q
   where q.tenant_id = p.tenant_id
     and q.entregador_id = p.entregador_id
     and q.status = 'despachado'
     and q.id <> p.id
     and (
       (p.saida_id is not null and q.saida_id = p.saida_id
         and (q.ordem_parada < p.ordem_parada or (q.ordem_parada = p.ordem_parada and q.id < p.id)))
       or ((p.saida_id is null or q.saida_id is distinct from p.saida_id)
         and q.despachado_em is not null and p.despachado_em is not null
         and q.despachado_em > p.despachado_em - ${JANELA}
         and (q.despachado_em < p.despachado_em or (q.despachado_em = p.despachado_em and q.id < p.id)))
     ))`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Dos `ids`, os pedidos que estão na rua com o entregador da loja e ainda NÃO são a vez do cliente (há outra entrega antes).
 * Uma consulta para a lista inteira. Pode rejeitar (quem chama decide o que fazer sem a resposta).
 */
export async function pedidosForaDaVez(db: any, tenantId: string, ids: readonly unknown[]): Promise<Set<string>> {
  const validos = [...new Set(ids.map((id) => String(id ?? '').toLowerCase()).filter((id) => UUID.test(id)))];
  if (!validos.length || !UUID.test(String(tenantId ?? ''))) return new Set();
  const r: any = await db.execute(sql`
    select p.id::text as id
      from pedido_externo p
     where p.tenant_id = ${tenantId}::uuid
       and p.id = any(string_to_array(${validos.join(',')}, ',')::uuid[])
       and p.status = 'despachado'
       and p.entregador_id is not null
       and ${TEM_ENTREGA_ANTES}`);
  return new Set((r?.rows ?? r ?? []).map((l: any) => String(l.id)));
}

/** Este pedido é a vez do cliente? (fora da rua, sem entregador ou sem outra entrega antes = sim). Pode rejeitar. */
export async function estaNaVez(db: any, tenantId: string, pedidoId: string): Promise<boolean> {
  return !(await pedidosForaDaVez(db, tenantId, [pedidoId])).has(String(pedidoId ?? '').toLowerCase());
}

// ── O REGISTRO DA VEZ (mig 568, `pedido_aviso_vez`, SÓ DA NUVEM) ───────────────────────────────────────────────────────────
// Quem chama confere o lado (`ehServidorLocal()`): no servidor da loja a tabela não existe.

/**
 * NUVEM: o pedido saiu fora da vez — fica esperando o aviso "o entregador está indo até você". O pedido que voltou para a loja e
 * saiu de novo reabre o registro (o aviso é desta saída).
 */
export async function esperarAVez(db: any, tenantId: string, pedidoId: string): Promise<void> {
  await db.execute(sql`
    insert into pedido_aviso_vez (pedido_id, tenant_id) values (${pedidoId}::uuid, ${tenantId}::uuid)
    on conflict (pedido_id) do update
       set situacao = 'aguardando', criado_em = clock_timestamp(), resolvido_em = null, motivo = null
     where pedido_aviso_vez.tenant_id = excluded.tenant_id`);
}

/**
 * NUVEM: o pedido saiu de novo já na vez do cliente (voltou para a loja e saiu sozinho, ou primeiro): a espera de antes acaba —
 * o "saiu" desta saída já disse que o entregador está indo até ele. Só mexe em quem ainda espera.
 */
export async function encerrarAEsperaDaVez(db: any, tenantId: string, pedidoId: string, motivo: string): Promise<void> {
  await db.execute(sql`
    update pedido_aviso_vez set situacao = 'encerrado', resolvido_em = clock_timestamp(), motivo = ${motivo.slice(0, 200)}
     where pedido_id = ${pedidoId}::uuid and tenant_id = ${tenantId}::uuid and situacao = 'aguardando'`);
}

/**
 * NUVEM: este pedido tem o registro da vez? (a saída que começou antes desta regra não tem — segue o link de sempre; sem a
 * tabela, também não). Outro erro rejeita: quem chama decide.
 */
export async function temRegistroDaVez(db: any, tenantId: string, pedidoId: string): Promise<boolean> {
  try {
    const r: any = await db.execute(sql`
      select 1 from pedido_aviso_vez where pedido_id = ${pedidoId}::uuid and tenant_id = ${tenantId}::uuid`);
    return (r?.rows ?? r ?? []).length > 0;
  } catch (e: any) {
    if (e?.code === '42P01') return false;
    throw e;
  }
}

/** O motivo do registro de quem saiu há mais de 2 horas sem a vez chegar (ERR-1950). */
export const MOTIVO_SAIU_HA_MUITO = 'saiu há mais de 2 h — o aviso "está indo até você" não sai tão tarde';

/**
 * O pedido `p`, com o registro da vez `v`, saiu há no máximo 2 horas (a régua da entrega marcada tarde, ERR-1891)? Sem a hora da
 * saída, vale a do registro, gravado logo depois do "saiu". Os apelidos são fixos, como em `TEM_ENTREGA_ANTES`.
 */
const SAIU_HA_POUCO = sql`coalesce(p.despachado_em, v.criado_em) >= now() - make_interval(mins => ${ENTREGA_MARCADA_TARDE_MIN})`;

/**
 * NUVEM: encerra, sem aviso, quem não espera mais — o pedido foi entregue, concluído ou cancelado, ou saiu há mais de 2 horas.
 * Devolve quantos. O pedido que voltou para a loja continua esperando (saindo de novo, o registro reabre).
 */
export async function encerrarQuemNaoEspera(db: any, tenantId?: string | null): Promise<number> {
  const daEmpresa = tenantId ? sql`and v.tenant_id = ${tenantId}::uuid` : sql``;
  const r: any = await db.execute(sql`
    update pedido_aviso_vez v
       set situacao = 'encerrado', resolvido_em = clock_timestamp(),
           motivo = case when p.status = 'despachado' then ${MOTIVO_SAIU_HA_MUITO}::text else 'o pedido ficou ' || p.status end
      from pedido_externo p
     where v.situacao = 'aguardando' and p.id = v.pedido_id and p.tenant_id = v.tenant_id
       and (p.status in ('entregue', 'concluido', 'cancelado') or (p.status = 'despachado' and not (${SAIU_HA_POUCO}))) ${daEmpresa}
    returning v.pedido_id`);
  return (r?.rows ?? r ?? []).length;
}

/**
 * NUVEM: os pedidos DESTE entregador que chegaram à vez, do mais antigo ao mais novo — esperam o aviso, seguem na rua, saíram há no
 * máximo 2 horas e não têm mais entrega antes. `comOAppLigado`: quem mexeu no roteiro foi a loja, então só com o app dele ligado
 * agora. Tudo no `where`, antes do `limit` (V84): quem ainda espera nunca ocupa o lugar de quem já pode ser avisado.
 */
export async function quemChegouAVez(
  db: any,
  filtro: { tenantId: string; entregadorId: string; comOAppLigado?: boolean },
): Promise<string[]> {
  if (!UUID.test(String(filtro.tenantId ?? '')) || !UUID.test(String(filtro.entregadorId ?? ''))) return [];
  const peloApp = filtro.comOAppLigado ? sql`and ${appDoEntregadorLigadoSql(filtro.tenantId, sql`p.entregador_id`)}` : sql``;
  const r: any = await db.execute(sql`
    select v.pedido_id::text as id
      from pedido_aviso_vez v
      join pedido_externo p on p.id = v.pedido_id and p.tenant_id = v.tenant_id
     where v.situacao = 'aguardando' and v.tenant_id = ${filtro.tenantId}::uuid
       and p.entregador_id = ${filtro.entregadorId}::uuid and p.status = 'despachado'
       and ${SAIU_HA_POUCO} and not ${TEM_ENTREGA_ANTES} ${peloApp}
     order by v.criado_em, v.pedido_id
     limit 50`);
  return (r?.rows ?? r ?? []).map((l: any) => String(l.id));
}

/**
 * NUVEM: pega a vez de avisar — uma só vez por pedido, conferindo NA MESMA instrução que ele ainda espera, continua na rua, saiu há no
 * máximo 2 horas e não tem outra entrega antes (dois toques juntos no "entregue" não avisam duas vezes). true = este chamador avisa.
 */
export async function pegarOAvisoDaVez(db: any, tenantId: string, pedidoId: string): Promise<boolean> {
  const r: any = await db.execute(sql`
    update pedido_aviso_vez v
       set situacao = 'avisado', resolvido_em = clock_timestamp()
     where v.pedido_id = ${pedidoId}::uuid and v.tenant_id = ${tenantId}::uuid and v.situacao = 'aguardando'
       and exists (
         select 1 from pedido_externo p
          where p.id = v.pedido_id and p.tenant_id = v.tenant_id and p.status = 'despachado'
            and ${SAIU_HA_POUCO} and not ${TEM_ENTREGA_ANTES})
    returning v.pedido_id`);
  return (r?.rows ?? r ?? []).length === 1;
}

/** NUVEM: o resultado do aviso da vez (para conferir depois; a linha do tempo do pedido também guarda). Nunca rejeita. */
export async function anotarOAvisoDaVez(db: any, tenantId: string, pedidoId: string, motivo: string): Promise<void> {
  await db
    .execute(sql`update pedido_aviso_vez set motivo = ${motivo.slice(0, 200)} where pedido_id = ${pedidoId}::uuid and tenant_id = ${tenantId}::uuid`)
    .catch(() => undefined);
}

/** NUVEM: tira os registros velhos (resolvidos há mais de 3 dias; esperando há mais de 1 dia — o pedido esquecido na rua). */
export async function limparRegistrosDaVez(db: any): Promise<number> {
  const r: any = await db.execute(sql`
    delete from pedido_aviso_vez
     where (situacao <> 'aguardando' and resolvido_em < now() - interval '3 days')
        or (situacao = 'aguardando' and criado_em < now() - interval '1 day')
    returning 1`);
  return (r?.rows ?? r ?? []).length;
}
