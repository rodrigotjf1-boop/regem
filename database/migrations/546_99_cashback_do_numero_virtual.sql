-- 546 — O cashback dos pedidos da 99 sem o celular que entrou no NÚMERO VIRTUAL passa ao celular do cliente (ERR-1200; o dono,
-- 02/12/2026: "3 corrigir").
-- Aplicada na nuvem em 02/12/2026 com o nome `544_99_cashback_do_numero_virtual.sql` e renumerada depois: a 544 da main é a do
-- atendente (#1607; ERR-526). Os ids ('regem:544:saida:…', 'regem:544:entrada:…') NÃO mudam: são os que a nuvem gravou, e o
-- servidor da loja, ao reaplicar, tem de gerar os mesmos (senão o sync traz o lançamento em dobro).
--
-- O extrato do cashback é por telefone, e o aceite creditava no telefone do pedido. Desde a noite de 01/12 a 99 manda o número
-- virtual no lugar do celular (ERR-1148): o crédito caía num número que não é do cliente, que a 99 reaproveita entre clientes e
-- com que ninguém entra no cardápio — preso ali. O aceite agora credita no celular do pedido anterior do mesmo `uid`
-- (`telefoneDoCashback`). Aqui, o que já entrou: para cada crédito de um pedido da 99 CONCLUÍDO, sem o celular, lançado no
-- número virtual, com um pedido anterior do mesmo uid que trazia o celular,
--   • uma saída no número virtual ('estorno', o valor do crédito) e
--   • a entrada no celular do cliente ('credito', o mesmo valor e o mesmo plano — o prazo conta de agora),
-- as duas com o pedido. Só o pedido concluído (que não se cancela mais: o estorno do cancelamento lê o telefone do 1º lançamento
-- do pedido); o que ainda não concluiu passa na próxima vez. Só enquanto o crédito ainda está no número virtual (nem usado, nem
-- vencido, nem já passado). O cliente sem pedido anterior com o celular fica como está: não há para onde passar.
--
-- NOS DOIS LADOS (não é só da nuvem): o extrato sincroniza nos dois sentidos e só anexa; o saldo é recalculado por gatilho em
-- cada lado (mig 274). Os ids saem do lançamento original (md5): a nuvem e o servidor da loja gravam as MESMAS linhas, e a que
-- chega pela sincronização não entra de novo. O servidor da loja ainda credita no número virtual até receber o `.zip` com o
-- aceite novo; ao instalá-lo, reaplica as migrations e esta passa o que entrou até ali. Idempotente: na segunda vez, nada.
insert into cashback_movimento (id, tenant_id, telefone, cliente_id, tipo, delta, origem, plano_id, pedido_id)
with credito as (
  select m.id, m.tenant_id, m.telefone, m.cliente_id, m.tipo, m.delta, m.plano_id, m.pedido_id,
         p.raw->'receive_address'->>'uid' as uid,
         ltrim(regexp_replace(coalesce(p.raw->'receive_address'->>'virtual_phone_number', ''), '\D', '', 'g'), '0') as virtual
    from cashback_movimento m
    join pedido_externo p on p.id = m.pedido_id and p.tenant_id = m.tenant_id
   where m.origem = 'credito' and m.delta > 0
     and p.canal = '99food' and p.status = 'concluido'
     and p.criado_em >= timestamptz '2026-12-01 00:00:00-03'
     and coalesce(p.raw->'receive_address'->>'uid', '') <> ''
     -- A 99 mandou um número que NÃO é o celular (`semCelularDa99`).
     and (coalesce(p.raw->'receive_address'->>'phone', '') <> '' or coalesce(p.raw->'receive_address'->>'virtual_phone_number', '') <> '')
     and not (
       position('*' in coalesce(p.raw->'receive_address'->>'phone', '')) = 0
       and regexp_replace(coalesce(p.raw->'receive_address'->>'phone', ''), '\D', '', 'g') ~ '^[1-9][0-9]{9,10}$'
       and ltrim(regexp_replace(coalesce(p.raw->'receive_address'->>'phone', ''), '\D', '', 'g'), '0')
           <> ltrim(regexp_replace(coalesce(p.raw->'receive_address'->>'virtual_phone_number', ''), '\D', '', 'g'), '0'))
), destino as (
  select c.*, ant.cliente_id as cliente_certo, regexp_replace(ant.cliente_telefone, '\D', '', 'g') as telefone_certo
    from credito c
    cross join lateral (
      -- O pedido mais recente do mesmo uid que trazia o celular (o mesmo de `telefoneDoCashback`).
      select o.cliente_id, o.cliente_telefone
        from pedido_externo o
       where o.tenant_id = c.tenant_id and o.canal = '99food' and o.id <> c.pedido_id
         and o.raw->'receive_address'->>'uid' = c.uid
         and coalesce(o.cliente_telefone, '') <> ''
         and position('*' in coalesce(o.raw->'receive_address'->>'phone', '')) = 0
         and regexp_replace(coalesce(o.raw->'receive_address'->>'phone', ''), '\D', '', 'g') ~ '^[1-9][0-9]{9,10}$'
         and ltrim(regexp_replace(coalesce(o.raw->'receive_address'->>'phone', ''), '\D', '', 'g'), '0')
             <> ltrim(regexp_replace(coalesce(o.raw->'receive_address'->>'virtual_phone_number', ''), '\D', '', 'g'), '0')
       order by o.criado_em desc
       limit 1
    ) ant
   -- O crédito está no número virtual (com ou sem o 55, com ou sem o 0 da frente)…
   where c.virtual <> ''
     and ltrim(regexp_replace(regexp_replace(c.telefone, '\D', '', 'g'), '^55', ''), '0') = c.virtual
     and regexp_replace(ant.cliente_telefone, '\D', '', 'g') <> c.telefone
     -- …e ainda está lá (nem usado, nem vencido, nem já passado).
     and (select coalesce(sum(z.delta), 0) from cashback_movimento z
           where z.tenant_id = c.tenant_id and z.telefone = c.telefone and z.tipo = c.tipo) >= c.delta
)
select md5('regem:544:saida:' || d.id::text)::uuid, d.tenant_id, d.telefone, d.cliente_id, d.tipo, -d.delta, 'estorno', null::uuid, d.pedido_id
  from destino d
union all
select md5('regem:544:entrada:' || d.id::text)::uuid, d.tenant_id, d.telefone_certo, d.cliente_certo, d.tipo, d.delta, 'credito', d.plano_id, d.pedido_id
  from destino d
on conflict (id) do nothing;

-- Conferência no MESMO Run: `ok` tem de vir true — cada crédito passado tem a saída e a entrada (em banco sem esses pedidos, 0 e 0).
select (x.saidas = x.entradas) as ok, x.*
  from (
    select (select count(*) from cashback_movimento m
             where m.id in (select md5('regem:544:saida:' || o.id::text)::uuid from cashback_movimento o where o.origem = 'credito')) as saidas,
           (select count(*) from cashback_movimento m
             where m.id in (select md5('regem:544:entrada:' || o.id::text)::uuid from cashback_movimento o where o.origem = 'credito')) as entradas,
           (select coalesce(sum(m.delta), 0) from cashback_movimento m
             where m.id in (select md5('regem:544:entrada:' || o.id::text)::uuid from cashback_movimento o where o.origem = 'credito')) as valor_passado
  ) x;
