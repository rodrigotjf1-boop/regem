-- @cloud-only
-- 545 — Corrige os pedidos da 99 gravados antes das correções da forma de pagamento (#1600, ERR-1149) e do telefone (#1599,
-- ERR-1148). O dono, 02/12/2026: "3 corrigir" — os pedidos da maquininha gravados "Dinheiro" e os cadastros criados pelo número
-- virtual. O cashback que esses pedidos creditaram no número virtual vai na 546 (ERR-1200), que roda também na loja.
-- Aplicada na nuvem em 02/12/2026 com o nome `543_99_forma_e_cliente_de_antes.sql` (pelo SQL Editor) e renumerada depois: a
-- 543 da main é a do atendente (#1607; ERR-526). A marca 'migration' = '543' da auditoria fica como a nuvem gravou.
--
-- 1) A FORMA DE PAGAMENTO (ERR-1149). A 99 marca o pagamento na maquininha da entrega com o `pay_type` 2 — o mesmo do dinheiro —
--    e diz o meio no `pay_channel` (262 crédito, 263 débito, 264 vale-refeição; o `pay_type` é legado na doc "Get Order Details").
--    O adaptador lia só o `pay_type`: de 18/08 a 01/12/2026, 132 pedidos de uma empresa (52 crédito, 50 débito, 30 vale;
--    R$ 9.122,32) entraram como "Dinheiro" — no pedido, na venda e no caixa. Nenhum era dinheiro (o 153, o dinheiro, nunca veio).
--    Em cada pedido assim (da 99, não pago, `forma_pagamento` "Dinheiro", com um desses `pay_channel`):
--      • o pedido: `forma_pagamento` e o rótulo e o código do pagamento em `pagamentos`, como o adaptador grava hoje;
--      • a venda: `comanda.forma`;
--      • o caixa: a forma das entradas da venda e do estorno do cancelado (V8: o estorno leva a forma da entrada).
--    O pedido que um atendente conferiu na tela (pago, com a forma escolhida) fica como está. 95 das entradas estão em 3 turnos do
--    caixa de entregas já fechados (o `reconciliarDinheiro` as amarrou como dinheiro): o fechamento gravado não muda — os 3 foram
--    fechados com o valor contado 0, e o esperado inteiro já era diferença —; muda a forma da entrada, que os relatórios por forma leem.
-- 2) O CLIENTE (ERR-1148). Desde a noite de 01/12 a 99 manda o número VIRTUAL no lugar do celular, e de 01/12 19:13 a 02/12 00:25 o
--    pedido sem o celular virou um cadastro novo pelo número virtual (o #1599 passou a achar o cliente pelo `uid` da 99). Com a
--    mesma regra do `clienteDa99PeloUid` (o cadastro do canal pelo uid; senão o do pedido mais recente do mesmo uid que trazia o
--    celular):
--      • o pedido ligado ao cadastro do número virtual, ou a nenhum, passa ao cadastro certo (7); os totais do cliente se recalculam;
--      • o cadastro do número virtual que ficou sem pedido sai (6) — só sem nenhuma outra ligação (endereço, perfil, cupom,
--        fidelidade, mensagens…); o extrato do cashback dele fica como histórico;
--      • o do cliente novo (o uid sem pedido anterior com o celular) vira o cadastro do canal — origem 99food, o uid, sem telefone (4).
-- TRAVA: outros números = critério diferente do que o dono aprovou, e nada é gravado. Na segunda vez não há o que corrigir.
-- Uma linha de auditoria por empresa e por parte, encadeada como o AuditoriaService faz (o molde da 514), com os ids e o antes.
-- Nenhum id de pedido, de cliente ou telefone fica no repositório: o critério acha as linhas.
-- SÓ NUVEM: o pedido, a venda e o cadastro descem ao servidor da loja pela sincronização (a exclusão do cadastro espera o pedido
-- religado chegar — `aplicarExclusoes`). A entrada no caixa não desce (só as novas descem): a cópia da loja fica com a forma antiga.
set local lock_timeout = '5s';

do $$
declare
  -- O que o dono aprovou (contado na nuvem em 02/12/2026).
  c_pedidos constant integer := 132;
  c_soma constant numeric := 9122.32;
  c_religados constant integer := 7;
  c_convertidos constant integer := 4;
  c_removidos constant integer := 6;
  -- A forma: os pedidos de antes do #1600. O cliente: a noite de 01/12, antes do #1599.
  c_forma_de constant timestamptz := timestamptz '2026-08-01 00:00:00-03';
  c_forma_ate constant timestamptz := timestamptz '2026-12-02 12:00:00-03';
  c_cliente_de constant timestamptz := timestamptz '2026-12-01 00:00:00-03';
  c_cliente_ate constant timestamptz := timestamptz '2026-12-02 06:00:00-03';
  c_criterio_forma constant text := 'pedido da 99 pago na maquininha da entrega (pay_channel 262, 263 ou 264) gravado "Dinheiro" (ERR-1149): o pedido, a venda e o caixa passam ao cartão ou vale';
  c_criterio_cliente constant text := 'pedido da 99 sem o celular ligado ao cadastro criado pelo número virtual (ERR-1148): o pedido passa ao cadastro do mesmo uid; o cadastro sem pedido sai; o do cliente novo vira o cadastro do canal';
  c_ligacoes constant text[] := array['cliente_endereco', 'cliente_link', 'cliente_perfil', 'cliente_aniversario', 'cliente_escolha',
    'cliente_declarado', 'cliente_evento_sensibilidade', 'cardapio_interacao', 'cliente_lembrete_viu', 'cliente_aviso_perfil',
    'campanha_envio', 'cupom_uso', 'cupom_regra', 'cashback_vale', 'fidelidade_cliente', 'fidelidade_ponto', 'fidelidade_resgate',
    'fidelidade_ajuste', 'marketing_consentimento', 'marketing_optout', 'pedido_notificacao', 'relacionamento_envio',
    'encomenda_recorrencia', 'clube_direito'];
  v_forma jsonb;
  v_n integer;
  v_soma numeric;
  v_cli jsonb;
  v_religar integer;
  v_converter integer;
  v_errados integer;
  v_removidos jsonb := '[]'::jsonb;
  v_aud jsonb := '[]'::jsonb;
  v_tab text;
  v_tem boolean;
  r record;
  v_a jsonb;
  v_ult record;
  v_seq integer;
  v_prev text;
  v_canon text;
begin
  -- Servidor da loja: não tem `edge_status`; tudo chega pela sincronização.
  if to_regclass(current_schema() || '.edge_status') is null then
    return;
  end if;

  -- ── 1) A forma de pagamento ──────────────────────────────────────────────────────────────────────────────────────────────
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id::text, 'tenant', p.tenant_id::text, 'comanda', p.comanda_id::text,
                                               'canal', f.canal, 'para', f.rotulo) order by p.tenant_id, p.id::text), '[]'::jsonb),
         count(*), coalesce(sum(p.total), 0)
    into v_forma, v_n, v_soma
    from pedido_externo p
    join (values ('262', 'Cartão de crédito'), ('263', 'Cartão de débito'), ('264', 'Vale-refeição')) f(canal, rotulo)
      on f.canal = p.raw->>'pay_channel'
   where p.canal = '99food'
     and p.pago is not true
     and p.forma_pagamento = 'Dinheiro'
     and p.criado_em >= c_forma_de and p.criado_em < c_forma_ate;

  if v_n > 0 then
    if v_n <> c_pedidos or v_soma <> c_soma then
      raise exception '545: % pedidos da maquininha (R$ %) — diferente do aprovado; nada foi gravado.', v_n, v_soma;
    end if;
    -- A venda.
    update comanda c
       set forma = e->>'para'
      from jsonb_array_elements(v_forma) e
     where c.id = (e->>'comanda')::uuid and c.tenant_id = (e->>'tenant')::uuid and c.forma = 'Dinheiro';
    -- O caixa: a entrada da venda e o estorno do cancelado.
    update lancamento_caixa l
       set forma = e->>'para'
      from jsonb_array_elements(v_forma) e
     where l.comanda_id = (e->>'comanda')::uuid and l.tenant_id = (e->>'tenant')::uuid and l.forma in ('Dinheiro', 'dinheiro');
    -- O pedido (por último: o critério acima é o dele).
    update pedido_externo p
       set forma_pagamento = e->>'para',
           pagamentos = case when jsonb_typeof(p.pagamentos) = 'array' then
                          case when jsonb_array_length(p.pagamentos) = 1 and p.pagamentos->0->>'rotulo' = 'Dinheiro'
                               then jsonb_build_array((p.pagamentos->0)
                                      || jsonb_build_object('codigo', 'pay_channel_' || (e->>'canal'), 'rotulo', e->>'para'))
                               else p.pagamentos end
                        else p.pagamentos end
      from jsonb_array_elements(v_forma) e
     where p.id = (e->>'id')::uuid and p.forma_pagamento = 'Dinheiro';

    for r in
      select e->>'tenant' as tenant_id,
             count(*)::int as n,
             jsonb_agg(jsonb_build_object('de', 'Dinheiro', 'id', e->>'id', 'para', e->>'para') order by e->>'id') as trocas,
             '[' || string_agg('{"de":"Dinheiro","id":' || to_json(e->>'id')::text || ',"para":' || to_json(e->>'para')::text || '}',
                               ',' order by e->>'id') || ']' as trocas_txt
        from jsonb_array_elements(v_forma) e
       group by e->>'tenant'
    loop
      v_aud := v_aud || jsonb_build_array(jsonb_build_object(
        'tenant', r.tenant_id, 'acao', 'corrigiu_forma_da_99', 'et', 'pedido_externo',
        'd', jsonb_build_object('criterio', c_criterio_forma, 'migration', '543', 'pedidos', r.n, 'trocas', r.trocas),
        'dtxt', '{"criterio":' || to_json(c_criterio_forma)::text || ',"migration":"543","pedidos":' || r.n::text
                || ',"trocas":' || r.trocas_txt || '}'));
    end loop;
  end if;

  -- ── 2) O cliente ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  with sem as (
    -- O pedido da 99 em que a 99 mandou um número que NÃO é o celular (`semCelularDa99`, a mesma régua do `sqlSemCelularDa99`).
    select p.id, p.tenant_id, p.cliente_id, p.criado_em, p.raw->'receive_address'->>'uid' as uid,
           ltrim(regexp_replace(coalesce(p.raw->'receive_address'->>'virtual_phone_number', ''), '\D', '', 'g'), '0') as virtual
      from pedido_externo p
     where p.canal = '99food'
       and p.criado_em >= c_cliente_de and p.criado_em < c_cliente_ate
       and coalesce(p.raw->'receive_address'->>'uid', '') <> ''
       and (coalesce(p.raw->'receive_address'->>'phone', '') <> '' or coalesce(p.raw->'receive_address'->>'virtual_phone_number', '') <> '')
       and not (
         position('*' in coalesce(p.raw->'receive_address'->>'phone', '')) = 0
         and regexp_replace(coalesce(p.raw->'receive_address'->>'phone', ''), '\D', '', 'g') ~ '^[1-9][0-9]{9,10}$'
         and ltrim(regexp_replace(coalesce(p.raw->'receive_address'->>'phone', ''), '\D', '', 'g'), '0')
             <> ltrim(regexp_replace(coalesce(p.raw->'receive_address'->>'virtual_phone_number', ''), '\D', '', 'g'), '0'))
  ), com_errado as (
    -- Ligado ao cadastro criado pelo número virtual (sem origem, o telefone É o número virtual) — ou a nenhum.
    select s.*, c.id as errado
      from sem s
      left join cliente c
        on c.id = s.cliente_id and c.tenant_id = s.tenant_id and c.origem is null and s.virtual <> ''
       and ltrim(regexp_replace(coalesce(c.telefone, ''), '\D', '', 'g'), '0') = s.virtual
     where s.cliente_id is null or c.id is not null
  ), alvo as (
    select e.*,
           (select x.id from cliente x where x.tenant_id = e.tenant_id and x.origem = '99food' and x.origem_id = e.uid) as do_canal,
           (select o.cliente_id
              from pedido_externo o
             where o.tenant_id = e.tenant_id and o.canal = '99food' and o.id <> e.id and o.cliente_id is not null
               and o.raw->'receive_address'->>'uid' = e.uid
               and position('*' in coalesce(o.raw->'receive_address'->>'phone', '')) = 0
               and regexp_replace(coalesce(o.raw->'receive_address'->>'phone', ''), '\D', '', 'g') ~ '^[1-9][0-9]{9,10}$'
               and ltrim(regexp_replace(coalesce(o.raw->'receive_address'->>'phone', ''), '\D', '', 'g'), '0')
                   <> ltrim(regexp_replace(coalesce(o.raw->'receive_address'->>'virtual_phone_number', ''), '\D', '', 'g'), '0')
             order by o.criado_em desc
             limit 1) as anterior
      from com_errado e
  )
  select coalesce(jsonb_agg(jsonb_build_object('pedido', a.id::text, 'tenant', a.tenant_id::text, 'uid', a.uid,
                                               'errado', a.errado::text, 'certo', coalesce(a.do_canal, a.anterior)::text)
                            order by a.tenant_id, a.criado_em, a.id), '[]'::jsonb)
    into v_cli
    from alvo a
   where a.errado is not null or coalesce(a.do_canal, a.anterior) is not null;

  select count(*) filter (where e->>'certo' is not null),
         count(*) filter (where e->>'certo' is null),
         count(distinct e->>'errado') filter (where e->>'certo' is not null)
    into v_religar, v_converter, v_errados
    from jsonb_array_elements(v_cli) e;

  if v_religar + v_converter > 0 then
    if v_religar <> c_religados or v_converter <> c_convertidos or v_errados <> c_removidos then
      raise exception '545: % pedidos a religar (% cadastros a tirar) e % cadastros a converter — diferente do aprovado; nada foi gravado.',
        v_religar, v_errados, v_converter;
    end if;
    if exists (select 1 from jsonb_array_elements(v_cli) e where e->>'certo' is null
                group by e->>'tenant', e->>'uid' having count(*) > 1) then
      raise exception '545: dois cadastros do número virtual para o mesmo cliente novo; nada foi gravado.';
    end if;

    -- O cliente novo: o cadastro do número virtual vira o do canal (como o `clienteDa99PeloUid` cria hoje).
    update cliente c
       set origem = '99food', origem_id = e->>'uid', telefone = null
      from jsonb_array_elements(v_cli) e
     where e->>'certo' is null and c.id = (e->>'errado')::uuid and c.origem is null
       and not exists (select 1 from cliente x where x.tenant_id = c.tenant_id and x.origem = '99food' and x.origem_id = e->>'uid');

    -- O pedido passa ao cadastro certo (o gatilho recalcula os totais dos dois; o pedido que estava sem cadastro, não — abaixo).
    update pedido_externo p
       set cliente_id = (e->>'certo')::uuid
      from jsonb_array_elements(v_cli) e
     where e->>'certo' is not null and p.id = (e->>'pedido')::uuid
       and p.cliente_id is not distinct from (e->>'errado')::uuid;
    perform cliente_recalcula_agregados((e->>'tenant')::uuid, (e->>'certo')::uuid)
       from jsonb_array_elements(v_cli) e
      where e->>'certo' is not null;

    -- O cadastro do número virtual que ficou sem pedido sai — só sem nenhuma outra ligação.
    for r in
      select distinct (e->>'errado')::uuid as id, e->>'tenant' as tenant_id
        from jsonb_array_elements(v_cli) e
       where e->>'certo' is not null and e->>'errado' is not null
    loop
      if exists (select 1 from pedido_externo x where x.cliente_id = r.id) then
        raise exception '545: o cadastro % ainda tem pedido; nada foi gravado.', r.id;
      end if;
      foreach v_tab in array c_ligacoes loop
        if to_regclass(current_schema() || '.' || v_tab) is not null then
          execute format('select exists (select 1 from %I where cliente_id = $1)', v_tab) into v_tem using r.id;
          if v_tem then
            raise exception '545: o cadastro % tem ligação em %; nada foi gravado.', r.id, v_tab;
          end if;
        end if;
      end loop;
      delete from cliente c where c.id = r.id and c.tenant_id = r.tenant_id::uuid and c.origem is null;
      v_removidos := v_removidos || jsonb_build_array(jsonb_build_object('id', r.id::text, 'tenant', r.tenant_id));
    end loop;
    if jsonb_array_length(v_removidos) <> c_removidos then
      raise exception '545: % cadastros tirados — diferente do aprovado; nada foi gravado.', jsonb_array_length(v_removidos);
    end if;

    for r in
      select e->>'tenant' as tenant_id,
             coalesce(jsonb_agg(e->>'errado' order by e->>'errado') filter (where e->>'certo' is null), '[]'::jsonb) as convertidos,
             coalesce('[' || string_agg(to_json(e->>'errado')::text, ',' order by e->>'errado') filter (where e->>'certo' is null) || ']', '[]')
               as convertidos_txt,
             coalesce(jsonb_agg(jsonb_build_object('de', e->'errado', 'id', e->>'pedido', 'para', e->>'certo') order by e->>'pedido')
                        filter (where e->>'certo' is not null), '[]'::jsonb) as religados,
             coalesce('[' || string_agg('{"de":' || coalesce(to_json(e->>'errado')::text, 'null') || ',"id":' || to_json(e->>'pedido')::text
                                        || ',"para":' || to_json(e->>'certo')::text || '}', ',' order by e->>'pedido')
                               filter (where e->>'certo' is not null) || ']', '[]') as religados_txt
        from jsonb_array_elements(v_cli) e
       group by e->>'tenant'
    loop
      v_a := (select coalesce(jsonb_agg(x->>'id' order by x->>'id'), '[]'::jsonb) from jsonb_array_elements(v_removidos) x
             where x->>'tenant' = r.tenant_id);
      v_aud := v_aud || jsonb_build_array(jsonb_build_object(
        'tenant', r.tenant_id, 'acao', 'corrigiu_cliente_da_99', 'et', 'cliente',
        'd', jsonb_build_object('convertidos', r.convertidos, 'criterio', c_criterio_cliente, 'migration', '543',
                                'religados', r.religados, 'removidos', v_a),
        'dtxt', '{"convertidos":' || r.convertidos_txt || ',"criterio":' || to_json(c_criterio_cliente)::text
                || ',"migration":"543","religados":' || r.religados_txt
                || ',"removidos":' || (select coalesce('[' || string_agg(to_json(x #>> '{}')::text, ',' order by x #>> '{}') || ']', '[]')
                                         from jsonb_array_elements(v_a) x) || '}'));
    end loop;
  end if;

  -- ── Auditoria encadeada (a forma canônica do AuditoriaService: chaves em ordem; `at` entra porque o ator não é 'usuario') ──
  for v_a in select x from jsonb_array_elements(v_aud) x order by x->>'tenant', x->>'acao' desc loop
    perform pg_advisory_xact_lock(hashtext(v_a->>'tenant'), 0);
    select l.seq, l.hash into v_ult
      from audit_log l
     where l.tenant_id = (v_a->>'tenant')::uuid and l.seq is not null
     order by l.seq desc
     limit 1;
    v_seq := coalesce(v_ult.seq, 0) + 1;
    v_prev := coalesce(v_ult.hash, '');
    v_canon := '{"ac":' || to_json(v_a->>'acao')::text
            || ',"ai":null'
            || ',"ap":' || to_json('servico'::text)::text
            || ',"at":' || to_json('distribuicao'::text)::text
            || ',"d":' || (v_a->>'dtxt')
            || ',"ei":null'
            || ',"et":' || to_json(v_a->>'et')::text
            || ',"o":' || to_json('migracao'::text)::text
            || ',"s":' || v_seq::text
            || ',"t":' || to_json(v_a->>'tenant')::text
            || ',"ti":' || to_json('delivery'::text)::text
            || ',"u":null'
            || '}';
    insert into audit_log (tenant_id, unidade_id, actor_tipo, actor_id, actor_perfil, tipo, acao, entidade_tipo,
                           entidade_id, detalhe, origem, seq, prev_hash, hash)
    values ((v_a->>'tenant')::uuid, null, 'distribuicao', null, 'servico', 'delivery', v_a->>'acao', v_a->>'et', null,
            v_a->'d', 'migracao', v_seq, v_prev,
            encode(sha256(convert_to(v_prev || '|' || v_canon, 'UTF8')), 'hex'));
  end loop;
end
$$;

-- Conferência no MESMO Run: `ok` tem de vir true — na nuvem, nenhum pedido da maquininha segue "Dinheiro" (nem a venda, nem o caixa
-- dele) e nenhum pedido da noite de 01/12 segue ligado a um cadastro do número virtual. À parte, o que ficou (em banco sem esses
-- pedidos, tudo 0; no servidor da loja — sem `edge_status` — não se aplica).
with maq as (
  select p.* from pedido_externo p
   where p.canal = '99food' and p.raw->>'pay_channel' in ('262', '263', '264') and p.pago is not true
     and p.criado_em >= timestamptz '2026-08-01 00:00:00-03' and p.criado_em < timestamptz '2026-12-02 12:00:00-03'
), noite as (
  select p.* from pedido_externo p
   where p.canal = '99food' and p.criado_em >= timestamptz '2026-12-01 00:00:00-03' and p.criado_em < timestamptz '2026-12-02 06:00:00-03'
)
select (not x.nuvem or (x.maquininha_dinheiro = 0 and x.vendas_dinheiro = 0 and x.caixa_dinheiro = 0 and x.no_cadastro_virtual = 0)) as ok, x.*
  from (
    select
      to_regclass(current_schema() || '.edge_status') is not null as nuvem,
      (select count(*) from maq where forma_pagamento = 'Dinheiro') as maquininha_dinheiro,
      (select count(*) from maq where forma_pagamento in ('Cartão de crédito', 'Cartão de débito', 'Vale-refeição')) as maquininha_certa,
      (select count(*) from maq m join comanda c on c.id = m.comanda_id where c.forma = 'Dinheiro') as vendas_dinheiro,
      (select count(*) from maq m join lancamento_caixa l on l.comanda_id = m.comanda_id where l.forma in ('Dinheiro', 'dinheiro')) as caixa_dinheiro,
      (select count(*) from noite n join cliente c on c.id = n.cliente_id
        where c.origem is null
          and ltrim(regexp_replace(coalesce(c.telefone, ''), '\D', '', 'g'), '0')
              = ltrim(regexp_replace(coalesce(n.raw->'receive_address'->>'virtual_phone_number', ''), '\D', '', 'g'), '0')
          and coalesce(n.raw->'receive_address'->>'virtual_phone_number', '') <> '') as no_cadastro_virtual,
      (select count(*) from audit_log where acao in ('corrigiu_forma_da_99', 'corrigiu_cliente_da_99') and detalhe->>'migration' = '543') as auditoria
  ) x;
