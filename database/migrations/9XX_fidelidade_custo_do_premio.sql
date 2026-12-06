-- 9XX — O CUSTO DO PRÊMIO DA FIDELIDADE GRAVADO NO PRÊMIO (PROMO-R1-30 da auditoria de Promoções, rodada 1 — 2º PDF, 06/12/2026).
--
-- ⚠️ NÃO é @cloud-only: a nuvem e o servidor da loja recalculam os pontos por gatilho (mig 274) e geram prêmios.
-- ⚠️ Vai pelo MCP do Supabase: sem instrução destrutiva — a função é trocada por `create or replace`; os gatilhos (274, 341)
--    ficam como estão (LIC-171, ERR-225). Aplicar na NUVEM ANTES do merge: o serviço grava a coluna nova ao gerar o prêmio
--    e o `select` completo do Drizzle lê a coluna (V9 e). Idempotente.
-- ⚠️ `fidelidade_resgate` já sincroniza nos dois sentidos (sync-config e daemon, cursor `atualizado_em`); o sync escolhe as
--    colunas pelas que existem em cada lado (introspecção), então a loja que ainda não tem a coluna não quebra — a linha
--    chega sem o custo e o gatilho usa a meta do plano, como antes. Sem tabela nova: nada a classificar no daemon.
--
-- POR QUE EXISTE
--
-- O saldo de pontos é recalculado do extrato: pontos válidos + ajustes − (meta × prêmios). A META usada era a de HOJE, lida
-- do plano a cada recálculo. Editar a meta mudava o custo dos prêmios JÁ ganhos: cartela de 3, quatro pedidos (um prêmio,
-- sobra 1 ponto); a loja muda a meta para 5; no pedido seguinte o serviço dizia "ganhou 1 ponto" e o saldo caía de 1 para 0
-- (5 − 5 × 1). Com o custo de quando o prêmio saiu, ficam 2 (5 − 3). Agora o prêmio guarda quanto custou (`pontos_custo`,
-- gravado pelo serviço ao gerar) e o recálculo desconta a SOMA dos custos; a meta nova vale só para os próximos prêmios.
--
-- OS PRÊMIOS QUE JÁ EXISTEM: não há histórico da meta do plano, então não dá para saber a de quando cada prêmio saiu. Ficam
-- com a meta de hoje — o mesmo número que o gatilho já usava, então nenhum saldo muda ao aplicar; daqui em diante uma
-- mudança da meta não os mexe mais. Medido na nuvem em 06/12/2026, só lendo: nenhum prêmio gravado.

alter table fidelidade_resgate add column if not exists pontos_custo integer;

update fidelidade_resgate r
   set pontos_custo = p.pontos_meta
  from fidelidade_plano p
 where p.id = r.plano_id and r.pontos_custo is null and p.pontos_meta is not null;

-- O recálculo com o custo de cada prêmio. O prêmio sem o custo (linha que chegou de uma loja que ainda não tem a coluna)
-- vale a meta do plano, como antes. A 274 traz a MESMA função, a coluna e a correção 4b com a mesma conta: o servidor da
-- loja reaplica todas as migrations a cada atualização (ERR-640) e a 274 roda antes desta — com a conta antiga, a 4b
-- criaria um lançamento de abertura falso para quem ganhou um prêmio antes de a meta mudar. Na NUVEM a 274 não roda de
-- novo: basta esta. O `promo-r1-fidelidade-pg.spec` confere que as duas funções são iguais.
create or replace function fidelidade_pontos_do_extrato() returns trigger as $$
declare
  v_tenant uuid; v_plano uuid; v_tel text; v_cliente uuid;
  v_ganhos int; v_custo int; v_meta int; v_pontos int; v_ajustes int;
begin
  -- Em DELETE não existe `new` (ler new.* ali é erro em tempo de execução), então a
  -- origem dos dados depende da operação.
  if tg_op = 'DELETE' then
    v_tenant := old.tenant_id; v_plano := old.plano_id; v_tel := old.telefone; v_cliente := old.cliente_id;
  else
    v_tenant := new.tenant_id; v_plano := new.plano_id; v_tel := new.telefone; v_cliente := new.cliente_id;
  end if;
  if v_plano is null or v_tel is null then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;
  -- EXCLUSÃO EM CASCATA: apagar a empresa (ou o plano) remove as linhas filhas, e cada
  -- remoção chamaria este recálculo, que tentaria RECRIAR a linha do cliente apontando
  -- para uma empresa que está sumindo — erro de chave estrangeira no meio do delete.
  -- Se o pai já não existe, não há saldo para recalcular.
  if not exists (select 1 from fidelidade_plano where id = v_plano)
     or not exists (select 1 from empresa where id = v_tenant) then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;

  select coalesce(pontos_meta, 0) into v_meta from fidelidade_plano where id = v_plano;
  select count(*) into v_ganhos from fidelidade_ponto
   where tenant_id = v_tenant and plano_id = v_plano and telefone = v_tel and estornado = false;
  -- PROMO-R1-30: cada prêmio desconta o que CUSTOU quando saiu (não a meta de hoje).
  select coalesce(sum(coalesce(pontos_custo, v_meta, 0)), 0) into v_custo from fidelidade_resgate
   where tenant_id = v_tenant and plano_id = v_plano and telefone = v_tel;
  select coalesce(sum(delta), 0) into v_ajustes from fidelidade_ajuste
   where tenant_id = v_tenant and plano_id = v_plano and telefone = v_tel;

  v_pontos := greatest(0, v_ganhos + v_ajustes - v_custo);

  insert into fidelidade_cliente (tenant_id, plano_id, telefone, cliente_id, pontos)
  values (v_tenant, v_plano, v_tel, v_cliente, v_pontos)
  on conflict (plano_id, telefone) do update
    set pontos = excluded.pontos,
        cliente_id = coalesce(fidelidade_cliente.cliente_id, excluded.cliente_id),
        atualizado_em = now();
  if tg_op = 'DELETE' then return old; else return new; end if;
end;
$$ language plpgsql;

-- ── Conferência (rodar no MESMO Run) ──────────────────────────────────────────────────
select 'coluna fidelidade_resgate.pontos_custo' as item,
       case when exists (select 1 from information_schema.columns
                          where table_schema = current_schema() and table_name = 'fidelidade_resgate' and column_name = 'pontos_custo')
            then 'ok' else 'FALTA' end as estado
union all
select 'prêmios sem o custo (com plano)',
       case when not exists (select 1 from fidelidade_resgate r join fidelidade_plano p on p.id = r.plano_id
                              where r.pontos_custo is null and p.pontos_meta is not null)
            then 'ok' else 'FALTA' end
union all
select 'recálculo com o custo de cada prêmio',
       case when position('pontos_custo' in pg_get_functiondef('fidelidade_pontos_do_extrato'::regproc)) > 0 then 'ok' else 'FALTA' end;
