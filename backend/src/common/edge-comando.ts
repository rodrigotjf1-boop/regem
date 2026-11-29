import { sql } from 'drizzle-orm';

/* eslint-disable @typescript-eslint/no-explicit-any */

// COMANDOS REMOTOS COM DESTINO (mig 269).
//
// `edge_comando` era por EMPRESA: numa rede com duas lojas, cada uma com o seu servidor local, o
// primeiro servidor que buscava executava e confirmava — o outro nunca recebia. Valia para o
// "testar impressora" (a loja B clicava e quem testava era a loja A) e para o ROLLBACK da
// distribuição (só um servidor voltava de versão).
//
// Agora o comando vira UMA LINHA POR SERVIDOR LOCAL de destino:
//  • `unidadeId` informado → os servidores daquela loja (e os sem loja definida);
//  • sem `unidadeId`        → todos os servidores ativos da empresa.
// Sem nenhum servidor cadastrado, grava a linha sem destino (comportamento antigo).
// `dados` leva conteúdo (ex.: o texto da DANFE). Banco sem a mig 269 → linha antiga, sem dados.
// A credencial do GoGeM (`integrador`, mig 290) também é um `servidor_local`, mas não é servidor
// de loja: nunca busca comando, e a linha endereçada a ela ficaria pendente para sempre (ERR-108).
// `equipamentoId` (F4.4 do Mister): só aquele servidor — o do aviso. Se ele não está mais ativo na empresa, vale a loja.
export async function enfileirarComandoEdge(
  db: any,
  tenantId: string,
  comando: string,
  opts: { unidadeId?: string | null; dados?: any; solicitadoPor?: string | null; equipamentoId?: string | null } = {},
): Promise<number> {
  const uni = opts.unidadeId ?? null;
  const so = opts.equipamentoId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(opts.equipamentoId) ? opts.equipamentoId : null;
  const dados = opts.dados != null ? JSON.stringify(opts.dados) : null;
  try {
    const r: any = await db.execute(sql`
      insert into edge_comando (tenant_id, comando, solicitado_por, equipamento_id, unidade_id, dados)
      select ${tenantId}, ${comando}, ${opts.solicitadoPor ?? null}, e.id, e.unidade_id, ${dados}::jsonb
        from equipamento e
       where e.tenant_id = ${tenantId} and e.tipo = 'servidor_local' and e.ativo
         and e.integrador is null
         and (${uni}::uuid is null or e.unidade_id = ${uni}::uuid or e.unidade_id is null)
         and (${so}::uuid is null or e.id = ${so}::uuid)
      returning id`);
    const n = (r.rows ?? r).length;
    if (n) return n;
    if (so) return enfileirarComandoEdge(db, tenantId, comando, { ...opts, equipamentoId: null });
    await db.execute(sql`
      insert into edge_comando (tenant_id, comando, solicitado_por, unidade_id, dados)
      values (${tenantId}, ${comando}, ${opts.solicitadoPor ?? null}, ${uni}, ${dados}::jsonb)`);
    return 1;
  } catch (e: any) {
    if (e?.code !== '42703') throw e; // só "coluna não existe" (nuvem ainda sem a mig 269)
    await db.execute(sql`
      insert into edge_comando (tenant_id, comando, solicitado_por)
      values (${tenantId}, ${comando}, ${opts.solicitadoPor ?? null})`);
    return 1;
  }
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Comandos pendentes PARA ESTE servidor local: os endereçados a ele + os sem destino (antigos).
// `impressorasEsperando` (IMP-R1-06, auditoria de Impressão): as impressoras que ainda não desceram para o servidor — o comando
// "imprimir" delas espera lá sem confirmar (até 20 min) e, pendente, ocuparia a vez dos outros (são 10 por vez — V84). O servidor
// manda a lista e o pulo fica no `where`, antes do `limit`. Só ids; no máximo 50.
// `depois` (IMP-R2-13, rodada 2): o id do último comando de uma página que o servidor só pôde deixar esperando (as impressoras
// além das 50 da lista) — a próxima página começa depois dele. Sem isso, 10 comandos de impressoras ausentes fora da lista
// ocupavam a página para sempre e o comando de uma impressora disponível nunca chegava. `criadoEm` vai junto: o servidor não
// reimprime o comando velho que volta depois de a fila dele já ter sido limpa (IMP-R1-05).
export async function comandosDoServidor(
  db: any,
  tenantId: string,
  equipamentoId?: string | null,
  impressorasEsperando?: unknown,
  depois?: unknown,
) {
  const esperando = (Array.isArray(impressorasEsperando) ? impressorasEsperando : [])
    .map((x) => String(x ?? '').trim())
    .filter((x) => ID.test(x))
    .slice(0, 50);
  const semAsQueEsperam = esperando.length
    ? sql`and not (comando = 'imprimir' and coalesce(dados->>'equipamentoId', '') in (${sql.join(
        esperando.map((x) => sql`${x}`),
        sql`, `,
      )}))`
    : sql``;
  const apos = typeof depois === 'string' && ID.test(depois.trim()) ? depois.trim() : null;
  const depoisDe = apos
    ? sql`and (criado_em, id) > (select c.criado_em, c.id from edge_comando c where c.id = ${apos}::uuid and c.tenant_id = ${tenantId})`
    : sql``;
  try {
    const r: any = await db.execute(sql`
      select id, comando, dados, criado_em as "criadoEm" from edge_comando
       where tenant_id = ${tenantId} and status = 'pendente'
         and (equipamento_id is null or equipamento_id = ${equipamentoId ?? null}::uuid)
         ${semAsQueEsperam}
         ${depoisDe}
       order by criado_em asc, id asc limit 10`);
    return r.rows ?? r;
  } catch (e: any) {
    if (e?.code !== '42703') throw e;
    const r: any = await db.execute(sql`
      select id, comando from edge_comando
       where tenant_id = ${tenantId} and status = 'pendente'
       order by criado_em asc limit 10`);
    return r.rows ?? r;
  }
}
