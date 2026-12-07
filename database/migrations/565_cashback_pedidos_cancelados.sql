-- @cloud-only
-- 565 — o cashback ganho em pedidos que depois foram CANCELADOS e nunca saiu do saldo (PROMO-R1-02 da rodada 1 de Promoções;
-- decisão do dono de 07/12/2026: "pode eliminar o cashback gerado" e "o cashback é perdido").
--
-- Até a correção da PROMO-R1-02 (#1648, 04/12/2026), o cancelamento de alguns caminhos não estornava o cashback do pedido. Na
-- leitura de 07/12/2026 eram 30 pedidos cancelados (jul–out/2026, uma empresa; 5 do cardápio Regem, 12 do iFood, 7 da 99 e 6 do
-- Anota Aí), R$ 137,27 creditados e nenhum estorno.
--
-- A regra é a do serviço (`CashbackService.estornarPedido` + `contasDoCreditoDoPedido`, V74 — a MESMA conta, aqui em SQL):
--   · tira só o que RESTA do crédito do pedido no saldo: a parte que já venceu o "venceu" tirou (PROMO-R1-27), e a que o
--     cliente já gastou se perde (decisão do dono de 07/12/2026: o saldo nunca fica devendo);
--   · o resgate e o "venceu" levam o crédito mais antigo primeiro; o estorno de um pedido leva primeiro o crédito dele; a saída
--     maior que o saldo é dívida que a entrada seguinte paga antes de virar saldo (a soma do extrato, mig 274);
--   · antes da conta, a mesma trava do saldo e o "venceu" que já devia ter entrado, com o MESMO id da rotina;
--   · o estorno com o MESMO id do serviço (`uuidDeChave('cashback-estorno', empresa, pedido, tipo)`): rodar de novo, ou o serviço
--     estornar o mesmo pedido depois, não tira duas vezes. O gatilho do extrato (mig 274) refaz o saldo.
-- Pela simulação com a leitura de 07/12/2026: R$ 69,65 já tinham vencido, R$ 12,31 foram gastos (se perdem) e R$ 55,31 ainda
-- estavam no saldo — 13 estornos.
-- Só da nuvem: o estorno é linha NOVA do extrato e desce ao servidor da loja pelo sync (`cashback_movimento`, os dois sentidos).
-- Nada que apague objeto (LIC-171).

set local lock_timeout = '5s';

do $$
declare
  g record;          -- cada telefone e tipo com pedido a estornar
  lanc record;       -- cada lançamento do extrato, em ordem
  a record;          -- cada pedido a estornar do telefone e tipo
  v_ped uuid[];      -- o pedido de cada lote (null = saldo comum)
  v_resto bigint[];  -- o que sobrou de cada lote, em centésimos
  v_venc bigint[];   -- o que de cada lote saiu pelo "venceu"
  v_divida bigint;
  v_d bigint;
  v_paga bigint;
  v_falta bigint;
  v_t bigint;
  v_lotes int;
  i int;
  v_resta bigint;
  v_vencida bigint;
  v_tirar bigint;
begin
  for g in
    with pedidos as (
      select m.tenant_id, m.pedido_id, m.tipo,
             (array_agg(m.telefone order by m.criado_em, m.id))[1] as telefone,
             sum(round(m.delta * 100)::bigint) filter (where m.origem in ('credito', 'estorno')) as liquido
        from cashback_movimento m
       where m.pedido_id is not null
         and exists (select 1 from pedido_externo pe
                      where pe.id = m.pedido_id and pe.tenant_id = m.tenant_id and pe.status = 'cancelado')
       group by m.tenant_id, m.pedido_id, m.tipo)
    select distinct p.tenant_id, p.telefone, p.tipo
      from pedidos p
     where p.liquido > 0
       and not exists (select 1 from cashback_movimento e
                        where e.id = md5('cashback-estorno' || p.tenant_id::text || p.pedido_id::text || p.tipo)::uuid)
     order by p.tenant_id, p.telefone, p.tipo
  loop
    -- A trava do saldo (a mesma do crédito e do consumo) e o "venceu" que já devia ter entrado, com o id da rotina.
    perform 1 from cashback_saldo s
      where s.tenant_id = g.tenant_id and s.telefone = g.telefone and s.tipo = g.tipo for update;
    insert into cashback_movimento (id, tenant_id, telefone, cliente_id, tipo, delta, origem)
    select md5('cashback-expiracao' || s.tenant_id::text || s.telefone || s.tipo || u.id::text)::uuid,
           s.tenant_id, s.telefone, s.cliente_id, s.tipo, -s.saldo, 'expiracao'
      from cashback_saldo s
      cross join lateral (select x.id from cashback_movimento x
                           where x.tenant_id = s.tenant_id and x.telefone = s.telefone and x.tipo = s.tipo and x.delta > 0
                           order by x.criado_em desc, x.id desc limit 1) u
     where s.tenant_id = g.tenant_id and s.telefone = g.telefone and s.tipo = g.tipo
       and s.expira_em < now() and s.saldo > 0
    on conflict (id) do nothing;

    -- Os lotes do extrato, como o serviço os segue (`contasDoCreditoDoPedido`).
    v_ped := '{}'; v_resto := '{}'; v_venc := '{}'; v_divida := 0; v_lotes := 0;
    for lanc in
      select x.delta, x.origem, x.pedido_id from cashback_movimento x
       where x.tenant_id = g.tenant_id and x.telefone = g.telefone and x.tipo = g.tipo
       order by x.criado_em, x.id
    loop
      v_d := round(lanc.delta * 100)::bigint;
      if v_d > 0 then
        v_paga := least(v_d, v_divida);
        v_divida := v_divida - v_paga;
        if v_d > v_paga then
          v_lotes := v_lotes + 1;
          v_ped[v_lotes] := case when lanc.origem = 'credito' then lanc.pedido_id end;
          v_resto[v_lotes] := v_d - v_paga;
          v_venc[v_lotes] := 0;
        end if;
        continue;
      end if;
      continue when v_d = 0;
      v_falta := -v_d;
      if lanc.origem = 'estorno' and lanc.pedido_id is not null then
        for i in 1 .. v_lotes loop
          exit when v_falta = 0;
          if v_resto[i] > 0 and v_ped[i] = lanc.pedido_id then
            v_t := least(v_resto[i], v_falta);
            v_resto[i] := v_resto[i] - v_t;
            v_falta := v_falta - v_t;
          end if;
        end loop;
      end if;
      for i in 1 .. v_lotes loop
        exit when v_falta = 0;
        if v_resto[i] > 0 then
          v_t := least(v_resto[i], v_falta);
          v_resto[i] := v_resto[i] - v_t;
          v_falta := v_falta - v_t;
          if lanc.origem = 'expiracao' then v_venc[i] := v_venc[i] + v_t; end if;
        end if;
      end loop;
      v_divida := v_divida + v_falta;
    end loop;

    -- Cada pedido cancelado do telefone e tipo: tira o que resta dele (nunca mais que o crédito menos o que venceu).
    for a in
      select m.pedido_id, (array_agg(m.cliente_id order by m.criado_em, m.id))[1] as cliente_id,
             sum(round(m.delta * 100)::bigint) filter (where m.origem in ('credito', 'estorno')) as liquido
        from cashback_movimento m
       where m.tenant_id = g.tenant_id and m.tipo = g.tipo and m.pedido_id is not null
         and exists (select 1 from pedido_externo pe
                      where pe.id = m.pedido_id and pe.tenant_id = m.tenant_id and pe.status = 'cancelado')
       group by m.pedido_id
      having (array_agg(m.telefone order by m.criado_em, m.id))[1] = g.telefone
         and sum(round(m.delta * 100)::bigint) filter (where m.origem in ('credito', 'estorno')) > 0
         and not exists (select 1 from cashback_movimento e
                          where e.id = md5('cashback-estorno' || g.tenant_id::text || m.pedido_id::text || g.tipo)::uuid)
    loop
      v_resta := 0;
      v_vencida := 0;
      for i in 1 .. v_lotes loop
        if v_ped[i] = a.pedido_id then
          v_resta := v_resta + v_resto[i];
          v_vencida := v_vencida + v_venc[i];
        end if;
      end loop;
      v_tirar := least(a.liquido - v_vencida, v_resta);
      continue when v_tirar <= 0;
      insert into cashback_movimento (id, tenant_id, telefone, cliente_id, tipo, delta, origem, pedido_id)
      values (md5('cashback-estorno' || g.tenant_id::text || a.pedido_id::text || g.tipo)::uuid,
              g.tenant_id, g.telefone, a.cliente_id, g.tipo, -round(v_tirar::numeric / 100, 2), 'estorno', a.pedido_id)
      on conflict (id) do nothing;
    end loop;
  end loop;
end $$;
