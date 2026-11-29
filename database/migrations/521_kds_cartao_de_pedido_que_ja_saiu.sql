-- 524 — O CARTÃO DA COZINHA DE UM PEDIDO QUE JÁ SAIU DA LOJA FECHA EM QUALQUER ORDEM (auditoria do KDS, rodada 2,
-- 29/11/2026 — KDS-R1-04 e KDS-R1-21).
--
-- A 330 fecha os cartões abertos quando o pedido de canal MUDA para despachado/entregue/concluído. Três buracos:
--  • o cartão que nasce DEPOIS de o pedido sair (o despacho chegou antes do cartão, ou o cartão desceu pela sincronização
--    depois) ficava "recebido" para sempre — e repetir o despacho não mudava a situação, então nada o fechava;
--  • o pedido que CHEGA já concluído (inserido assim pela sincronização, com o cartão em preparo) não disparava nada —
--    o gatilho era só da mudança;
--  • a exceção do TOTEM conhecia só o canal 'totem' — o GoGeM grava 'gogem' e o cartão pronto dele saía da TV de senhas
--    antes de o cliente buscar (o resto do código já trata os dois nomes como totem).
-- O que esta migration faz:
--  1. a mesma função da 330 (por `create or replace`);
--  2. o gatilho da mudança agora também olha a `comanda_id` (o pedido ligado à venda depois de já ter saído) e deixa de
--     fora os DOIS nomes do totem;
--  3. gatilho novo na INSERÇÃO do pedido que já entra fora da loja;
--  4. gatilho novo no cartão: o que nasce de um pedido que já saiu nasce 'entregue' (com a data de entrega e a data de
--     mudança, para o fechamento chegar ao outro lado da sincronização — como a 330 faz);
--  5. o índice (empresa, comanda) do pedido de canal — o gatilho do cartão e várias consultas procuram o pedido por ele.
-- Idempotente; funções e gatilhos por `create or replace` (Postgres 14+), sem remover objeto antes (V9, LIC-171); não apaga nada.
-- Vale nos DOIS lados (nuvem e servidor da loja): não é só da nuvem.
set local lock_timeout = '5s';

create index if not exists idx_pedido_externo_comanda on pedido_externo (tenant_id, comanda_id);

create or replace function producao_fecha_ao_sair_da_loja() returns trigger
language plpgsql as $$
begin
  update producao_pedido pp
     set status = 'entregue', entregue_em = coalesce(pp.entregue_em, now()), updated_at = now()
   where pp.tenant_id = new.tenant_id
     and pp.comanda_id = new.comanda_id
     and pp.status in ('recebido', 'preparo', 'pronto');
  return null;
end;
$$;

create or replace trigger trg_pedido_externo_fecha_producao
  after update of status, comanda_id on pedido_externo
  for each row
  when (new.comanda_id is not null
        and new.canal is distinct from 'totem' and new.canal is distinct from 'gogem'
        and new.status in ('despachado', 'entregue', 'concluido')
        and (old.status is distinct from new.status or old.comanda_id is distinct from new.comanda_id))
  execute function producao_fecha_ao_sair_da_loja();

create or replace trigger trg_pedido_externo_fecha_producao_ao_inserir
  after insert on pedido_externo
  for each row
  when (new.comanda_id is not null
        and new.canal is distinct from 'totem' and new.canal is distinct from 'gogem'
        and new.status in ('despachado', 'entregue', 'concluido'))
  execute function producao_fecha_ao_sair_da_loja();

create or replace function producao_nasce_fechado_se_o_pedido_saiu() returns trigger
language plpgsql as $$
begin
  if new.comanda_id is not null
     and new.status in ('recebido', 'preparo', 'pronto')
     and exists (select 1 from pedido_externo pe
                  where pe.tenant_id = new.tenant_id and pe.comanda_id = new.comanda_id
                    and pe.canal is distinct from 'totem' and pe.canal is distinct from 'gogem'
                    and pe.status in ('despachado', 'entregue', 'concluido')) then
    new.status := 'entregue';
    new.entregue_em := coalesce(new.entregue_em, now());
    new.updated_at := now();
  end if;
  return new;
end;
$$;

create or replace trigger trg_producao_nasce_fechado
  before insert on producao_pedido
  for each row
  execute function producao_nasce_fechado_se_o_pedido_saiu();

-- Conferência no MESMO Run: `ok` tem de vir true — os três gatilhos e o índice existem.
select (x.mudanca and x.insercao and x.cartao and x.indice) as ok, x.*
  from (
    select
      exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
               where c.relname = 'pedido_externo' and t.tgname = 'trg_pedido_externo_fecha_producao'
                 and c.relnamespace = current_schema()::regnamespace) as mudanca,
      exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
               where c.relname = 'pedido_externo' and t.tgname = 'trg_pedido_externo_fecha_producao_ao_inserir'
                 and c.relnamespace = current_schema()::regnamespace) as insercao,
      exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
               where c.relname = 'producao_pedido' and t.tgname = 'trg_producao_nasce_fechado'
                 and c.relnamespace = current_schema()::regnamespace) as cartao,
      to_regclass(current_schema() || '.idx_pedido_externo_comanda') is not null as indice
  ) x;
