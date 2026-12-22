-- @cloud-only
-- 608 — o cashback de todos os clientes da loja-piloto zerado, a pedido do dono (21/12/2026): "o Regem não pode pegar o uso de
-- cashback dos pedidos do Anota AI, zere o cashback de todos os clientes que ainda têm cashback".
--
-- A leitura de 21/12/2026, antes de aplicar: 1.959 telefones com saldo, R$ 28.991 — R$ 19.759 de clientes do Anota AI (quase tudo
-- do plano de 10%, desligado em 18/11), R$ 8.256 em 13 números 0800 da central do iFood (ERR-1868: o crédito do pedido do iFood
-- caía no telefone do pedido, que é o da central) e R$ 970 de clientes da 99. Só a empresa da loja-piloto; nenhuma outra.
--
-- Como (a mesma forma da 567 — o extrato só anexa, V8/V161): um lançamento `zerado_pela_loja` com exatamente a soma do extrato de
-- cada telefone e tipo, para baixo; o gatilho do extrato (mig 274) refaz o saldo, que fica em zero. Nada é apagado. Daqui em diante
-- o cliente volta a juntar pelo plano que vale, só nos pedidos que ganham cashback (`canais-sem-cashback.ts`: nem o Anota AI, nem
-- o iFood).
--   · o id vem da empresa, do telefone, do tipo e do último lançamento ANTES do corte: rodar de novo não lança duas vezes;
--   · o corte (22/12/2026, 12:00 de Brasília) fecha a conta: o que entrar depois dele não é zerado por esta migration, nem se ela
--     rodar de novo. O "zerado" lançado antes do corte entra na soma — uma segunda rodada antes do corte só pega o que entrou no
--     meio (o crédito que o servidor da loja ainda deu com a versão antiga);
--   · o saldo de cada telefone é travado antes da soma (a mesma trava do crédito e do consumo — V114): nenhum consumo do cardápio
--     entra no meio da conta.
-- Só da nuvem: o lançamento é linha nova do extrato e desce ao servidor da loja pelo sync (`cashback_movimento`, os dois sentidos).
-- Nada que apague objeto (LIC-171).

set local lock_timeout = '5s';

-- A trava do saldo de cada telefone da empresa, antes de somar o extrato.
select s.id
  from cashback_saldo s
 where s.tenant_id = '4b324104-f283-4685-96c0-add58e362391'
 order by s.id
   for update;

-- O "zerado pela loja" de cada telefone e tipo com a soma do extrato acima de zero (até o corte).
insert into cashback_movimento (id, tenant_id, telefone, cliente_id, tipo, delta, origem)
select md5('cashback-zerado-pela-loja' || d.tenant_id::text || d.telefone || d.tipo || d.ultimo::text)::uuid,
       d.tenant_id, d.telefone, d.cliente_id, d.tipo, -d.soma, 'zerado_pela_loja'
  from (select m.tenant_id, m.telefone, m.tipo, sum(m.delta) as soma,
               (array_agg(m.id order by m.criado_em desc, m.id desc))[1] as ultimo,
               (array_agg(m.cliente_id order by m.criado_em desc, m.id desc) filter (where m.cliente_id is not null))[1] as cliente_id
          from cashback_movimento m
         where m.tenant_id = '4b324104-f283-4685-96c0-add58e362391'
           and m.criado_em < timestamptz '2026-12-22 12:00:00-03'
         group by m.tenant_id, m.telefone, m.tipo
        having sum(m.delta) > 0) d
on conflict (id) do nothing;
