-- @cloud-only
-- 567 — o saldo de cashback e de pontos nunca fica negativo: a soma que já está abaixo de zero é ZERADA (regra do dono,
-- 07/12/2026: "os pontos ou cashback nunca ficam negativos ficam somente zerados. cliente não pode dever cashback nem ponto
-- fidelidade"; ERR-1546).
--
-- O saldo é a soma do extrato, nunca abaixo de zero (mig 274: `cashback_saldo` e `fidelidade_cliente`). Mas a SOMA podia ficar
-- negativa — o saldo mostrava 0 e a dívida escondida comia os próximos créditos do cliente. Na leitura de 07/12/2026: um
-- telefone com o cashback em −R$ 15,12 (o estorno antigo do crédito que ele já tinha gasto, de antes da #1682) e nenhuma conta
-- de pontos negativa.
--
-- A gravação é a MESMA das rotinas do serviço (V74), sem o recorte de tempo:
--   · cashback (`CashbackService.lancarZerados`): um lançamento `zerado` com exatamente a falta, id de 'cashback-zerado' +
--     empresa + telefone + tipo + o último lançamento do extrato (a rotina e o crédito da nuvem dão o MESMO id: não entra duas
--     vezes);
--   · pontos (`FidelidadeService.lancarZerados`): um ajuste (`fidelidade_ajuste`) com exatamente a falta, id de
--     'fidelidade-zerado' + empresa + plano + telefone + a conta (pontos válidos, ajustes, custo dos prêmios).
-- Os gatilhos do extrato (274, 563) refazem o saldo — continua 0; os próximos créditos passam a ser do cliente.
-- Só da nuvem: o lançamento é linha NOVA do extrato e desce ao servidor da loja pelo sync (`cashback_movimento` e
-- `fidelidade_ajuste`, os dois sentidos). Idempotente (`on conflict (id) do nothing`). Nada que apague objeto (LIC-171).

set local lock_timeout = '5s';

-- Cashback: o "zerado" de cada telefone e tipo com a soma do extrato abaixo de zero.
insert into cashback_movimento (id, tenant_id, telefone, cliente_id, tipo, delta, origem)
select md5('cashback-zerado' || d.tenant_id::text || d.telefone || d.tipo || d.ultimo::text)::uuid,
       d.tenant_id, d.telefone, d.cliente_id, d.tipo, -d.soma, 'zerado'
  from (select m.tenant_id, m.telefone, m.tipo, sum(m.delta) as soma,
               (array_agg(m.id order by m.criado_em desc, m.id desc))[1] as ultimo,
               (array_agg(m.cliente_id order by m.criado_em desc, m.id desc) filter (where m.cliente_id is not null))[1] as cliente_id
          from cashback_movimento m
         where m.tenant_id is not null
         group by m.tenant_id, m.telefone, m.tipo
        having sum(m.delta) < 0) d
on conflict (id) do nothing;

-- Pontos: o ajuste que zera a conta negativa de cada participante (a conta do gatilho `fidelidade_pontos_do_extrato`).
insert into fidelidade_ajuste (id, tenant_id, plano_id, telefone, cliente_id, delta, motivo)
select md5('fidelidade-zerado' || x.tenant_id::text || x.plano_id::text || x.telefone || x.ganhos::text || ':' || x.ajustes::text || ':' || x.custo::text)::uuid,
       x.tenant_id, x.plano_id, x.telefone, x.cliente_id, -(x.ganhos + x.ajustes - x.custo),
       'Saldo zerado: o cliente nunca fica devendo pontos (o que já foi usado em prêmio se perde).'
  from (select c.tenant_id, c.plano_id, c.telefone, c.cliente_id,
               (select count(*) from fidelidade_ponto p
                 where p.tenant_id = c.tenant_id and p.plano_id = c.plano_id and p.telefone = c.telefone
                   and p.estornado = false)::int as ganhos,
               (select coalesce(sum(a.delta), 0) from fidelidade_ajuste a
                 where a.tenant_id = c.tenant_id and a.plano_id = c.plano_id and a.telefone = c.telefone)::int as ajustes,
               (select coalesce(sum(coalesce(r.pontos_custo, coalesce(pl.pontos_meta, 0), 0)), 0) from fidelidade_resgate r
                 where r.tenant_id = c.tenant_id and r.plano_id = c.plano_id and r.telefone = c.telefone)::int as custo
          from fidelidade_cliente c
          join fidelidade_plano pl on pl.id = c.plano_id and pl.tenant_id = c.tenant_id
         where c.plano_id is not null) x
 where x.ganhos + x.ajustes - x.custo < 0
on conflict (id) do nothing;
