import { sql, type SQL } from 'drizzle-orm';
import type { Achado, Guardado, Situacao } from './achado';
import { linhas, sqlInstante, uuids, type Executor } from './comum';
import type { Mudancas } from './perceber';

// OS ACHADOS NO BANCO (`aplicativo_achado`, mig 646): ler, abrir, mudar e fechar. Quem decide o quê é `perceber.ts`; aqui só se grava, dentro
// da vez da loja e pela conexão de quem chama (V136). O que já acabou nunca volta a mudar: o mesmo erro de novo é uma linha nova.

/** O que foi pedido ao aplicativo e ainda espera a resposta dele. */
export const ACOES = ['abrir', 'pausar', 'religar', 'tirar_da_tv', 'acertar_preco', 'por_foto'] as const;
export type Acao = (typeof ACOES)[number];

export type AchadoLido = Omit<Guardado, 'situacao'> & {
  situacao: Situacao;
  acao: Acao | null;
  acaoEm: string | null;
  /** Há quanto tempo foi pedido, pelo relógio do banco, que é quem o carimba (V144). */
  acaoHaMs: number | null;
  resolvidoEm: string | null;
  quemDisse: { id: string | null; nome: string | null };
  /** O gerente pediu ao presidente. */
  pedidoEm: string | null;
  quemPediu: { id: string | null; nome: string | null };
};
export type Vivo = AchadoLido & Guardado;
export const estaVivo = (a: AchadoLido): a is Vivo => a.situacao !== 'resolvido';

const ler = async (ex: Executor, tenantId: string, onde: SQL): Promise<AchadoLido[]> =>
  linhas(
    await ex.execute(sql`
      select id::text as id, unidade_id::text as "lojaId", aplicativo, assunto, alvo, produto_id::text as "produtoId", situacao, visto, ${sqlInstante(sql`leitura_em`)} as "leituraEm",
             ${sqlInstante(sql`aberto_em`)} as "abertoEm", quieto_ate::text as "quietoAte", ${sqlInstante(sql`quieto_em`)} as "quietoEm", quieto_por::text as quem, quieto_por_nome as quem_nome,
             ${sqlInstante(sql`mudei_em`)} as "mudeiEm", acao, ${sqlInstante(sql`acao_em`)} as "acaoEm", extract(epoch from clock_timestamp() - acao_em)::float8 * 1000 as "acaoHaMs",
             ${sqlInstante(sql`resolvido_em`)} as "resolvidoEm", ${sqlInstante(sql`pedido_em`)} as "pedidoEm", pedido_por::text as pediu, pedido_por_nome as pediu_nome
        from aplicativo_achado
       where tenant_id = ${tenantId}::uuid and ${onde}
       order by aberto_em, id`),
  ).map(({ quem, quem_nome, pediu, pediu_nome, ...a }) => ({ ...a, quemDisse: { id: quem ?? null, nome: quem_nome ?? null }, quemPediu: { id: pediu ?? null, nome: pediu_nome ?? null } }));

/** O que está vivo em cada loja. */
export const lerVivos = async (ex: Executor, tenantId: string, lojaIds: readonly string[]): Promise<Vivo[]> =>
  (await ler(ex, tenantId, sql`unidade_id in (${uuids(lojaIds)}) and situacao <> 'resolvido'`)).filter(estaVivo);
/** Pelos ids que a tela mandou, com o que já acabou: quem chama confere a loja e a situação. */
export const lerPelosIds = (ex: Executor, tenantId: string, ids: readonly string[]): Promise<AchadoLido[]> => ler(ex, tenantId, sql`id in (${uuids(ids)})`);

export type Gravado = { abriu: Pick<Achado, 'aplicativo' | 'assunto' | 'alvo'>[]; fechou: string[] };

/** O que mudou nesta loja, numa instrução para cada coisa. */
export async function gravarMudancas(tx: Executor, tenantId: string, lojaId: string, m: Mudancas, agora: Date): Promise<Gravado> {
  const em = agora.toISOString();
  const daLoja = sql`a.tenant_id = ${tenantId}::uuid and a.unidade_id = ${lojaId}::uuid and a.situacao <> 'resolvido'`;
  if (m.fechar.length)
    await tx.execute(sql`
      update aplicativo_achado a set situacao = 'resolvido', resolvido_em = ${em}::timestamptz, acao = null, acao_em = null, updated_at = clock_timestamp()
       where ${daLoja} and a.id in (${uuids(m.fechar)})`);
  if (m.mudar.length)
    await tx.execute(sql`
      update aplicativo_achado a
         set situacao = x.situacao, visto = x.visto, leitura_em = x."leituraEm", updated_at = clock_timestamp(),
             aberto_em = case when x.reabre then ${em}::timestamptz else a.aberto_em end,
             quieto_ate = case when x.reabre then null else a.quieto_ate end, quieto_em = case when x.reabre then null else a.quieto_em end,
             quieto_por = case when x.reabre then null else a.quieto_por end, quieto_por_nome = case when x.reabre then null else a.quieto_por_nome end,
             mudei_em = case when x.reabre then null else a.mudei_em end, mudei_por = case when x.reabre then null else a.mudei_por end,
             mudei_por_nome = case when x.reabre then null else a.mudei_por_nome end,
             acao = case when x.reabre then null else a.acao end, acao_em = case when x.reabre then null else a.acao_em end,
             pedido_em = case when x.reabre then null else a.pedido_em end, pedido_por = case when x.reabre then null else a.pedido_por end,
             pedido_por_nome = case when x.reabre then null else a.pedido_por_nome end
        from jsonb_to_recordset(${JSON.stringify(m.mudar)}::jsonb) as x(id uuid, situacao text, visto jsonb, "leituraEm" timestamptz, reabre boolean)
       where ${daLoja} and a.id = x.id`);
  const abriu = m.novos.length
    ? linhas(
        await tx.execute(sql`
          insert into aplicativo_achado (tenant_id, unidade_id, aplicativo, assunto, alvo, produto_id, situacao, visto, leitura_em, aberto_em)
          select ${tenantId}::uuid, ${lojaId}::uuid, x.aplicativo, x.assunto, x.alvo, x."produtoId", x.situacao, x.visto, x."leituraEm", ${em}::timestamptz
            from jsonb_to_recordset(${JSON.stringify(m.novos)}::jsonb) as x(aplicativo text, assunto text, alvo text, "produtoId" uuid, situacao text, visto jsonb, "leituraEm" timestamptz)
          on conflict (unidade_id, aplicativo, assunto, alvo) where situacao <> 'resolvido' do nothing
          returning aplicativo, assunto, alvo`),
      )
    : [];
  // O "de propósito" do preço é o "Ignorar" de "Conferir com os apps": quem disse e até quando vêm de lá, também quando foi dito lá.
  await tx.execute(sql`
    update aplicativo_achado a set quieto_ate = i.ate, quieto_em = i.criado_em, quieto_por = i.criado_por, quieto_por_nome = c.nome, updated_at = clock_timestamp()
      from conferencia_app_ignorado i left join colaborador c on c.id = i.criado_por and c.tenant_id = i.tenant_id
     where ${daLoja} and a.assunto = 'preco' and a.situacao = 'proposito'
       and i.tenant_id = a.tenant_id and i.unidade_id = a.unidade_id and i.canal = a.aplicativo and i.tipo = 'item' and i.chave = a.visto->>'chave'
       and (a.quieto_em is distinct from i.criado_em or a.quieto_ate is distinct from i.ate)`);
  return { abriu: abriu as Gravado['abriu'], fechou: m.fechar };
}
