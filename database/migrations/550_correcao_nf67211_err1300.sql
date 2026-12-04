-- @cloud-only
-- 550 — ERR-1300: a correção da NF 67211 lançada pelo Mister em 04/12/2026, 00:05 (o ERR-628 de novo).
--
-- Duas linhas da nota entraram com a conta da embalagem errada. O valor total de cada linha está certo; a quantidade e, por
-- isso, o custo médio não:
--   Maionese  "MAIONESE ... VIGOR 1KG", 24 UN a R$ 10,39 → entraram 24 caixas; eram 24 potes de 1 kg = 4 caixas (1 caixa = 6 kg)
--             a R$ 62,34 a caixa. O custo médio caiu de R$ 52,20 para R$ 26,80; o certo é R$ 54,28.
--   Fanta Uva "BEB FANTA UVA LT 6X350ML", 28 FD a R$ 20,34 → entraram 28 fardos de 12; eram 28 fardinhos de 6 latas = 14 fardos
--             (1 fardo = 12 unidades) a R$ 40,68 o fardo (a compra de 27/11: R$ 39,99 o fardo de 12). O custo médio caiu de
--             R$ 39,99 para R$ 29,80; o certo é R$ 40,23.
--
-- Como corrige (o modelo da 510, sem apagar nem mudar o que foi lançado):
--   · um AJUSTE com a diferença (negativo) — linha NOVA, que desce ao servidor da loja pelo sync (o movimento só viaja como linha
--     nova); não conta como compra nem como consumo. O id é fixo: rodar de novo não lança outra vez;
--   · o custo médio pela MESMA conta do recebimento (`custoMedioPonderado`: o saldo antes da entrada, o custo de antes e a entrada
--     certa), conferido contra o valor esperado;
--   · o recebido do pedido (compra_item) com a quantidade e o custo certos;
--   · a memória do fornecedor (mister_de_para) pela CHAVE da linha desta nota — nunca as outras memórias do mesmo insumo (a caixa
--     da Maionese de outro fornecedor, com 1 UN = 1 caixa, está certa e fica).
-- Mais estrita que a 510: se o insumo mudou desde a leitura de 04/12 (outra entrada, um ajuste ou uma contagem depois, um lote da
-- linha, o pedido mexido, um custo que não reproduz a conta), PARA com erro e nada fica — relê-se e refaz-se a conta. Só da nuvem:
-- a loja recebe o ajuste, o custo e o pedido pelo sync. Nada que apague objeto (LIC-171).

set local lock_timeout = '5s';

do $$
declare
  r record;
  m record;
  v_correcao uuid;
  v_lojas int;
  v_saldo_antes numeric;
  v_custo_atual numeric;
  v_custo_errado numeric;
  v_custo_antes numeric;
  v_novo numeric;
  v_n int;
begin
  for r in
    select * from (values
      ('55f0fc2a-569e-416a-90ef-1b2af35911eb'::uuid, '40abfc33-3929-41ff-abe9-a6d1dfc3d0be'::uuid,
       24::numeric, 4::numeric, 10.39::numeric, 62.34::numeric, 54.28::numeric,
       'cod:1216', (1::numeric / 6),
       'Correção da NF 67211 de 03/12 (ERR-1300): eram 24 potes de 1 kg = 4 caixas de 6 kg'),
      ('98354597-d1da-4908-98d2-1f7dc246004e'::uuid, 'd12f3c61-5c9e-4c69-a7c5-91f110b01c05'::uuid,
       28::numeric, 14::numeric, 20.34::numeric, 40.68::numeric, 40.2315::numeric,
       'cod:10692', 0.5::numeric,
       'Correção da NF 67211 de 03/12 (ERR-1300): eram 28 fardinhos de 6 latas = 14 fardos de 12')
    ) as t(mov_id, compra_item_id, errada, certa, custo_errado, custo_certo, custo_esperado, chave_memoria, fator_certo, motivo)
  loop
    select id, tenant_id, unidade_id, item_id, data, created_at, ref_id, custo_unitario
      into m
      from movimento_estoque
     where id = r.mov_id and tipo = 'entrada' and quantidade = r.errada and ref_tipo = 'compra_item' and ref_id = r.compra_item_id;
    if not found then
      continue; -- outro banco (o local, o do CI): o lançamento não existe aqui
    end if;

    v_correcao := md5('err1300:' || r.mov_id::text)::uuid;
    if exists (select 1 from movimento_estoque where id = v_correcao) then
      continue; -- já corrigido
    end if;

    -- O insumo travado, como no recebimento (`travarInsumos`): a venda não espera (a chave estrangeira do movimento é key share).
    perform 1 from item_estoque where id = m.item_id and tenant_id = m.tenant_id for no key update;

    -- O mundo como foi lido em 04/12. Qualquer diferença para tudo: a correção por cima de um acerto feito à mão contaria duas vezes.
    if exists (
      select 1 from movimento_estoque x
       where x.tenant_id = m.tenant_id and x.item_id = m.item_id and x.id <> m.id
         and x.tipo in ('entrada', 'ajuste') and x.created_at >= m.created_at
    ) then
      raise exception 'ERR-1300: o insumo % teve entrada, ajuste ou contagem depois da NF 67211 — releia antes de corrigir', m.item_id;
    end if;
    if exists (select 1 from lote l where l.compra_item_id = r.compra_item_id and l.deleted_at is null) then
      raise exception 'ERR-1300: a linha % da NF 67211 tem lote — esta correção não trata lote', r.compra_item_id;
    end if;
    if m.custo_unitario is distinct from r.custo_errado then
      raise exception 'ERR-1300: a entrada % não tem o custo lido (R$ %)', m.id, r.custo_errado;
    end if;
    select count(*) into v_lojas from unidade where tenant_id = m.tenant_id and deleted_at is null;
    if v_lojas <> 1 then
      raise exception 'ERR-1300: a empresa tem % lojas — o custo médio desta correção é o do cadastro (uma loja)', v_lojas;
    end if;

    -- O ajuste com a diferença: a linha nova que desce à loja.
    insert into movimento_estoque (id, tenant_id, unidade_id, item_id, tipo, quantidade, motivo, data, ref_tipo, ref_id)
    values (v_correcao, m.tenant_id, m.unidade_id, m.item_id, 'ajuste', -(r.errada - r.certa), r.motivo, m.data, 'correcao_nota', r.mov_id);

    -- O custo médio pela conta do recebimento, com a entrada certa. O saldo de antes é o que a tela da loja única mostra (as lojas
    -- ativas e o sem loja, como `ponderarCustoDaEntrada`).
    select coalesce(sum(case tipo when 'entrada' then quantidade when 'saida' then -quantidade else quantidade end), 0)
      into v_saldo_antes
      from movimento_estoque
     where tenant_id = m.tenant_id and item_id = m.item_id and created_at < m.created_at
       and (unidade_id is null or unidade_id in (select u.id from unidade u where u.tenant_id = m.tenant_id and u.deleted_at is null));
    select coalesce(custo_medio, 0) into v_custo_atual from item_estoque where id = m.item_id and tenant_id = m.tenant_id;
    v_custo_errado := r.custo_errado;
    if v_saldo_antes <= 0 then
      raise exception 'ERR-1300: o insumo % não tinha saldo antes da nota (%): a conta lida não vale', m.item_id, v_saldo_antes;
    end if;
    -- O custo de ANTES da entrada, desfeito da conta que o recebimento gravou: atual = (antes·saldo + errada·custo_errado) / (saldo + errada).
    v_custo_antes := ((v_custo_atual * (v_saldo_antes + r.errada)) - (r.errada * v_custo_errado)) / v_saldo_antes;
    v_novo := (v_saldo_antes * v_custo_antes + r.certa * r.custo_certo) / (v_saldo_antes + r.certa);
    if v_custo_antes <= 0 or abs(v_novo - r.custo_esperado) > 0.005 then
      raise exception 'ERR-1300: o custo do insumo % não reproduz a conta lida (antes %, novo %, esperado %)',
        m.item_id, round(v_custo_antes, 4), round(v_novo, 4), r.custo_esperado;
    end if;
    update item_estoque set custo_medio = round(v_novo, 6), updated_at = now() where id = m.item_id and tenant_id = m.tenant_id;

    -- O recebido do pedido: a quantidade (pedida e recebida — o pedido nasceu da própria nota) e o custo certos.
    update compra_item
       set qtd_recebida = r.certa,
           custo_unitario = r.custo_certo,
           quantidade = case when quantidade = r.errada then r.certa else quantidade end,
           updated_at = now()
     where id = r.compra_item_id and tenant_id = m.tenant_id and qtd_recebida = r.errada and custo_unitario = r.custo_errado;
    get diagnostics v_n = row_count;
    if v_n <> 1 then
      raise exception 'ERR-1300: a linha % do pedido não está como foi lida', r.compra_item_id;
    end if;

    -- A memória do fornecedor: a conta certa para a próxima nota, só na chave da linha desta nota.
    if to_regclass('mister_de_para') is not null then
      update mister_de_para
         set fator = r.fator_certo, atualizado_em = now()
       where tenant_id = m.tenant_id and chave = r.chave_memoria and item_id = m.item_id and fator = 1;
      get diagnostics v_n = row_count;
      if v_n <> 1 then
        raise notice 'ERR-1300: a memória % do insumo % não estava com fator 1 (% linhas) — não mexi', r.chave_memoria, m.item_id, v_n;
      end if;
    end if;
  end loop;
end $$;

-- A conferência no MESMO Run: cada entrada errada que existe neste banco termina com UMA correção da diferença certa, o pedido com
-- o recebido certo e — enquanto nenhuma entrada veio depois — o custo médio esperado. Senão, nada desta migration fica.
do $$
declare
  v_problema text;
begin
  select string_agg(t.mov_id::text, ', ') into v_problema
    from (values
      ('55f0fc2a-569e-416a-90ef-1b2af35911eb'::uuid, '40abfc33-3929-41ff-abe9-a6d1dfc3d0be'::uuid, 24::numeric, 4::numeric, 62.34::numeric, 54.28::numeric),
      ('98354597-d1da-4908-98d2-1f7dc246004e'::uuid, 'd12f3c61-5c9e-4c69-a7c5-91f110b01c05'::uuid, 28::numeric, 14::numeric, 40.68::numeric, 40.2315::numeric)
    ) as t(mov_id, compra_item_id, errada, certa, custo_certo, custo_esperado)
    join movimento_estoque m on m.id = t.mov_id and m.tipo = 'entrada' and m.quantidade = t.errada
   where (select count(*) from movimento_estoque c
           where c.id = md5('err1300:' || m.id::text)::uuid and c.tipo = 'ajuste' and c.quantidade = -(t.errada - t.certa)
             and c.item_id = m.item_id and c.ref_tipo = 'correcao_nota' and c.ref_id = m.id) <> 1
      or not exists (select 1 from compra_item ci where ci.id = t.compra_item_id and ci.qtd_recebida = t.certa and ci.custo_unitario = t.custo_certo)
      or (not exists (select 1 from movimento_estoque x
                       where x.tenant_id = m.tenant_id and x.item_id = m.item_id and x.tipo = 'entrada' and x.id <> m.id
                         and x.created_at > m.created_at)
          and abs((select custo_medio from item_estoque i where i.id = m.item_id) - t.custo_esperado) > 0.005);
  if v_problema is not null then
    raise exception 'ERR-1300: a correção não fechou para a entrada %', v_problema;
  end if;
end $$;
