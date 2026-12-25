/* eslint-disable @typescript-eslint/no-explicit-any */
import { sql } from 'drizzle-orm';
import { appDoEntregadorLigadoSql } from './app-do-entregador';
import { HORAS_DO_AVISO_ABERTO } from './aviso-ao-entregador';

// O NOME DO ENTREGADOR QUE O CLIENTE PODE VER (26/11/2026, ERR-623 — a análise do atendente achou o nome indo ao robô sem
// a permissão do entregador): a mesma regra do rastreio (`EntregadorService.rastreioPublico`, que já fazia assim). O entregador
// da LOJA (com `entregador_id`, um colaborador) só aparece se ele marcou "compartilhar contato" no app
// (`entregador_preferencia`, mig 208); o de fora (o da plataforma, sem cadastro na loja — o app dela já mostra ao cliente)
// segue como veio. Sem permissão: null.

/**
 * Quem da lista deixou o nome aparecer ao cliente — UMA consulta para a lista toda. A tabela é só da nuvem (mig 208,
 * `@cloud-only`): no servidor da loja ela não existe e ninguém compartilhou (o nome não vai — o lado seguro).
 */
export async function entregadoresQueCompartilham(db: any, tenantId: string, ids: readonly unknown[]): Promise<Set<string>> {
  const uns = [...new Set(ids.map((x) => String(x ?? '').trim()).filter((x) => /^[0-9a-f-]{36}$/i.test(x)))];
  if (!uns.length || !tenantId) return new Set();
  try {
    const r: any = await db.execute(sql`
      select colaborador_id::text as id from entregador_preferencia
       where tenant_id = ${tenantId}::uuid and compartilha_contato
         and colaborador_id::text = any(string_to_array(${uns.join(',')}, ','))`);
    return new Set((r?.rows ?? r ?? []).map((x: any) => String(x.id)));
  } catch (e: any) {
    if (e?.code === '42P01') return new Set(); // a tabela só da nuvem não existe aqui (servidor da loja)
    throw e;
  }
}

/**
 * O TELEFONE do entregador da LOJA que o cliente pode receber (Q6 do `docs/plano-atendente-qualidade.md`, 30/11/2026 — pedido
 * do dono: "se tiver contato liberado, já encaminhar ao cliente se ele quiser"): só de quem ligou "compartilhar contato" no
 * app — a MESMA permissão do nome (acima) e do aviso "chegando" (`EntregadorService.contatoAutorizado`). O telefone é o do
 * cadastro do colaborador DA MESMA empresa. Uma consulta para a lista toda; a tabela é só da nuvem (sem ela, ninguém).
 */
export async function telefonesDosQueCompartilham(db: any, tenantId: string, ids: readonly unknown[]): Promise<Map<string, string>> {
  const uns = [...new Set(ids.map((x) => String(x ?? '').trim()).filter((x) => /^[0-9a-f-]{36}$/i.test(x)))];
  if (!uns.length || !tenantId) return new Map();
  try {
    const r: any = await db.execute(sql`
      select p.colaborador_id::text as id, c.telefone from entregador_preferencia p
        join colaborador c on c.id = p.colaborador_id and c.tenant_id = p.tenant_id
       where p.tenant_id = ${tenantId}::uuid and p.compartilha_contato
         and p.colaborador_id::text = any(string_to_array(${uns.join(',')}, ','))`);
    const saida = new Map<string, string>();
    for (const x of r?.rows ?? r ?? []) {
      const tel = telefoneParaOCliente(x.telefone);
      if (tel) saida.set(String(x.id), tel);
    }
    return saida;
  } catch (e: any) {
    if (e?.code === '42P01') return new Map(); // a tabela só da nuvem não existe aqui (servidor da loja)
    throw e;
  }
}

/** O que o ACOMPANHAR do atendente leva do entregador da loja (Q6): o contato liberado, o aviso aberto no app e o app ligado. */
export type EntregadorNoAcompanhar = {
  contatoDoEntregador: { nome: string | null; telefone: string } | null;
  entregadorAvisado: boolean;
  /** O app dele está ligado agora: é o que faz sair o "está indo até você" e o mostra no mapa (ERR-1950). */
  appLigado: boolean;
};

/**
 * De cada pedido que SAIU com o entregador da LOJA (`despachado`, com `entregadorId`): o contato que o cliente pode receber
 * (só com a permissão dele — `telefonesDosQueCompartilham`) e se ESSE entregador já tem no app um aviso aberto de que o
 * cliente perguntou pelo pedido (mig 391: o automático "onde está"/"demora" ou o que a equipe encaminhou; sem resposta, das
 * últimas `HORAS_DO_AVISO_ABERTO`) que ele VIU ou que está num app ligado agora — o aviso parado num app fechado não é
 * "o entregador já foi avisado" (ERR-1943). E se o app dele está ligado agora, para o atendente saber se o "está indo até você" vai
 * sair (ERR-1950). Duas consultas para a lista toda; as tabelas são só da nuvem — sem elas (servidor da loja), nada. Nunca rejeita:
 * o acompanhar segue sem (o atendente não diz o que não sabe).
 */
export async function entregadorParaOAcompanhar(
  db: any,
  tenantId: string,
  pedidos: readonly { id?: unknown; status?: unknown; entregadorId?: unknown; entregadorNome?: unknown }[],
): Promise<Map<string, EntregadorNoAcompanhar>> {
  const saida = new Map<string, EntregadorNoAcompanhar>();
  const uuid = (v: unknown) => {
    const s = String(v ?? '').trim();
    return /^[0-9a-f-]{36}$/i.test(s) ? s : null;
  };
  const sairam = pedidos.filter((p) => String(p.status ?? '') === 'despachado' && uuid(p.id) && uuid(p.entregadorId));
  if (!sairam.length || !tenantId) return saida;
  let telefones = new Map<string, string>();
  const avisados = new Set<string>();
  const ligados = new Set<string>();
  try {
    telefones = await telefonesDosQueCompartilham(db, tenantId, sairam.map((p) => p.entregadorId));
  } catch {
    telefones = new Map();
  }
  try {
    // O aviso do MESMO entregador que está com o pedido agora (se o pedido trocou de mão, o aviso antigo não vale).
    const ligado = appDoEntregadorLigadoSql(tenantId, sql`pe.entregador_id`);
    const r: any = await db.execute(sql`
      select pe.id::text as id, ${ligado} as app,
             exists (select 1 from entregador_aviso a
                      where a.tenant_id = pe.tenant_id and a.pedido_id = pe.id and a.colaborador_id = pe.entregador_id
                        and a.respondido_em is null
                        and a.criado_em > now() - make_interval(hours => ${HORAS_DO_AVISO_ABERTO})
                        and (a.origem = 'atendimento' or a.motivo in ('onde_esta', 'demora'))
                        and (a.visto_em is not null or ${ligado})) as avisado
        from pedido_externo pe
       where pe.tenant_id = ${tenantId}::uuid
         and pe.id = any(string_to_array(${sairam.map((p) => uuid(p.id)).join(',')}, ',')::uuid[])`);
    for (const x of r?.rows ?? r ?? []) {
      if (x.avisado === true) avisados.add(String(x.id));
      if (x.app === true) ligados.add(String(x.id));
    }
  } catch {
    /* sem a tabela (servidor da loja) ou falha na leitura: ninguém avisado e nenhum app ligado — o atendente não promete */
  }
  for (const p of sairam) {
    const id = String(p.id);
    const tel = telefones.get(String(p.entregadorId)) ?? null;
    const nome = p.entregadorNome ? String(p.entregadorNome) : null;
    saida.set(id, { contatoDoEntregador: tel ? { nome, telefone: tel } : null, entregadorAvisado: avisados.has(id), appLigado: ligados.has(id) });
  }
  return saida;
}

/**
 * O telefone como o cliente lê: com DDD, "(32) 99999-1234" (o 55 do país sai); sem DDD, os dígitos como estão; com menos
 * de 8 dígitos (cadastro incompleto), nada — um número pela metade não serve a quem vai ligar.
 */
export function telefoneParaOCliente(v: unknown): string | null {
  let d = String(v ?? '').replace(/\D/g, '');
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return d.length >= 8 && d.length <= 9 ? d : null;
}

/** O nome que o cliente pode ver: o da plataforma (sem `entregadorId`) como veio; o da loja só se ele compartilha. */
export function nomeDoEntregadorParaOCliente(
  p: { entregadorId?: unknown; entregadorNome?: string | null },
  compartilham: ReadonlySet<string>,
): string | null {
  const nome = p.entregadorNome ? String(p.entregadorNome) : null;
  if (!nome) return null;
  const id = String(p.entregadorId ?? '').trim();
  if (!id) return nome;
  return compartilham.has(id) ? nome : null;
}

/** As linhas com o nome do entregador já filtrado e SEM o `entregadorId` (o id não sai para o cliente nem para o robô). */
export async function comNomeDoEntregadorParaOCliente<T extends { entregadorId?: unknown; entregadorNome?: string | null }>(
  db: any,
  tenantId: string,
  linhas: T[],
): Promise<(Omit<T, 'entregadorId'> & { entregadorNome: string | null })[]> {
  const compartilham = await entregadoresQueCompartilham(
    db,
    tenantId,
    linhas.map((l) => l.entregadorId),
  );
  return linhas.map((l) => {
    const { entregadorId: _id, ...resto } = l;
    return { ...resto, entregadorNome: nomeDoEntregadorParaOCliente(l, compartilham) };
  });
}
