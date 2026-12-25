-- @cloud-only
-- 618 — Desfaz as 8 vendas em DOBRO de 21/10 a 24/12/2026 (ERR-1921; decisão do dono, 24/12/2026). Continua a 328, a 497 e a 500.
--
-- O mesmo pedido foi aceito duas vezes e virou duas vendas: ele ficou ligado a uma, e a outra sobrou, fechada, contando como venda de
-- balcão. Em sete, desde 14/11, aceitaram a loja e a nuvem: o aceite da loja não chegou a tempo, e a nuvem aceitou de novo (ERR-1921);
-- a sobra ora é a venda da loja, ora a da nuvem. Na de 21/10 foram dois aceites da nuvem, com 0,3 segundo entre eles: a corrida
-- corrigida em 11/11 (ERR-439). Medido na nuvem em 24/12: 8 sobras, R$ 399,00, de uma empresa, cada uma com a sua entrada no caixa
-- (R$ 399,00). Nenhuma tem nota, pagamento, TEF, estoque, alteração nem entrada em sessão de caixa; cashback, pontos, cupom e prêmio
-- se ligam ao pedido, que é um só, e não à sobra. A venda ligada ao pedido fica como está (numa delas o pedido foi cancelado, e a
-- sobra não).
--
-- O que é uma sobra: comanda de delivery (senha D) FECHADA que nenhum pedido aponta, e que tem EXATAMENTE um pedido da mesma loja,
-- criado de 3 horas antes a 5 minutos depois dela, ligado a OUTRA comanda com o mesmo cliente, o mesmo total e os mesmos itens. Conta
-- pela comanda, não pelo cartão da cozinha: duas das sobras não têm cartão (ERR-254).
--
-- Com cada sobra, o mesmo da 497 e da 500: estorna a entrada (saída 'estorno', mesma forma, `estorno_de`, fora de sessão, id tirado
-- da entrada), cancela o cartão e a comanda, nas DATAS da venda, e registra na auditoria — na corrente 'nuvem', com a cabeça presa,
-- como o `AuditoriaService` faz desde a mig 586.
--
-- SÓ NUVEM: na loja tudo isto chega pela sincronização. Não apaga nada. Idempotente: na segunda vez não há sobra.
-- TRAVA: outro número de vendas, de entradas ou outra soma = critério diferente do que o dono aprovou, e nada é gravado.
set local lock_timeout = '5s';

do $$
declare
  c_qtd constant integer := 8;
  c_soma constant numeric := 399.00;
  c_de constant timestamptz := timestamptz '2026-10-21 00:00:00-03';
  c_ate constant timestamptz := timestamptz '2026-12-24 06:00:00-03';
  c_motivo constant text := 'Venda em dobro: o mesmo pedido foi aceito duas vezes e virou duas vendas (ERR-1921). Desfeita pela migration 618.';
  c_estorno constant text := 'Estorno · venda em dobro (ERR-1921, mig 618)';
  c_cadeia constant text := 'nuvem';
  v_sobras uuid[];
  v_gemeas uuid[];
  v_pedidos uuid[];
  v_soma numeric;
  v_pares integer;
  v_n integer;
  v_entradas integer;
  v_caixa numeric;
  v_mudou integer;
  r record;
  v_seq bigint;
  v_prev text;
  v_hash text;
  v_em timestamptz;
  v_det jsonb;
  v_canon text;
begin
  select coalesce(array_agg(x.sobra order by x.criada_em, x.sobra), '{}'),
         coalesce(array_agg(x.gemeas[1] order by x.criada_em, x.sobra), '{}'),
         coalesce(array_agg(x.pedidos[1] order by x.criada_em, x.sobra), '{}'),
         coalesce(sum(x.total), 0),
         coalesce(max(cardinality(x.pedidos)), 0)
    into v_sobras, v_gemeas, v_pedidos, v_soma, v_pares
    from (
      select o.id as sobra, o.created_at as criada_em, o.total, array_agg(g.id order by pe.id) as gemeas, array_agg(pe.id order by pe.id) as pedidos
        from comanda o
        join pedido_externo pe on pe.tenant_id = o.tenant_id
         and pe.unidade_id is not distinct from o.unidade_id
         and pe.criado_em between o.created_at - interval '3 hours' and o.created_at + interval '5 minutes'
        join comanda g on g.id = pe.comanda_id and g.tenant_id = o.tenant_id and g.id <> o.id
       where o.senha_prefixo = 'D'
         and o.status = 'fechada' and o.cancelada_em is null
         and o.created_at >= c_de and o.created_at < c_ate
         and not exists (select 1 from pedido_externo x where x.tenant_id = o.tenant_id and x.comanda_id = o.id)
         and g.senha_prefixo = 'D'
         and g.total = o.total
         and coalesce(g.cliente, '') = coalesce(o.cliente, '')
         and (select array_agg(concat_ws('|', coalesce(i.produto_id::text, i.descricao), i.quantidade, i.preco_unitario)
                               order by concat_ws('|', coalesce(i.produto_id::text, i.descricao), i.quantidade, i.preco_unitario) collate "C")
                from comanda_item i where i.comanda_id = g.id)
           = (select array_agg(concat_ws('|', coalesce(i.produto_id::text, i.descricao), i.quantidade, i.preco_unitario)
                               order by concat_ws('|', coalesce(i.produto_id::text, i.descricao), i.quantidade, i.preco_unitario) collate "C")
                from comanda_item i where i.comanda_id = o.id)
       group by o.id, o.created_at, o.total
    ) x;

  v_n := cardinality(v_sobras);
  if v_n = 0 then
    raise notice '618: nenhuma venda em dobro a desfazer.';
    return;
  end if;
  if v_pares <> 1 then
    raise exception '618: uma sobra casa com mais de um pedido; nada foi gravado.';
  end if;

  -- Presas até o fim: ninguém cancela nem cobra uma delas entre a conferência e a gravação.
  perform 1 from comanda where id = any(v_sobras) order by id for update;

  select count(*), coalesce(sum(l.valor), 0) into v_entradas, v_caixa
    from lancamento_caixa l
   where l.comanda_id = any(v_sobras) and l.tipo = 'entrada';
  if v_n <> c_qtd or v_soma <> c_soma or v_entradas <> c_qtd or v_caixa <> c_soma then
    raise exception '618: % sobras (R$ %) e % entradas (R$ %) — diferente do aprovado; nada foi gravado.', v_n, v_soma, v_entradas, v_caixa;
  end if;
  if (select count(distinct g) from unnest(v_gemeas) g) <> v_n or (select count(distinct p) from unnest(v_pedidos) p) <> v_n then
    raise exception '618: uma venda ou um pedido aparece em mais de um par; nada foi gravado.';
  end if;
  if exists (select 1 from lancamento_caixa l where l.comanda_id = any(v_sobras) and (l.sessao_id is not null or l.tipo <> 'entrada'))
     or exists (select 1 from movimento_estoque m where m.ref_id = any(v_sobras))
     or exists (select 1 from estoque_baixa_pendente b where b.comanda_id = any(v_sobras))
     or exists (select 1 from nota_fiscal n where n.comanda_id = any(v_sobras))
     or exists (select 1 from comanda_pagamento p where p.comanda_id = any(v_sobras))
     or exists (select 1 from pagamento_tef t where t.comanda_id = any(v_sobras))
     or exists (select 1 from pedido_alteracao a where a.comanda_id = any(v_sobras)) then
    raise exception '618: uma sobra tem sessão de caixa, estorno, estoque, nota, pagamento ou alteração; nada foi gravado.';
  end if;

  -- 1) Estorno de cada entrada no caixa, com a data da venda.
  insert into lancamento_caixa (id, tenant_id, unidade_id, sessao_id, comanda_id, tipo, valor, data, categoria, forma,
                                estorno_de, descricao, criado_por_id)
  select md5('regem:618:estorno:' || l.id::text)::uuid, l.tenant_id, l.unidade_id, l.sessao_id, l.comanda_id,
         'saida', l.valor, l.data, 'estorno', l.forma, l.id, c_estorno, null
    from lancamento_caixa l
   where l.comanda_id = any(v_sobras)
     and l.tipo = 'entrada';
  get diagnostics v_mudou = row_count;
  if v_mudou <> v_n then
    raise exception '618: % estornos para % vendas; nada foi gravado.', v_mudou, v_n;
  end if;

  -- 2) O cartão de produção da sobra.
  update producao_pedido
     set status = 'cancelado', cancelado_em = created_at, cancelado_por_id = null, obs = c_motivo
   where comanda_id = any(v_sobras)
     and status <> 'cancelado';

  -- 3) A comanda.
  update comanda
     set status = 'cancelada', cancelada_em = created_at, cancelada_por_id = null, motivo_cancelamento = c_motivo
   where id = any(v_sobras)
     and status = 'fechada';
  get diagnostics v_mudou = row_count;
  if v_mudou <> v_n then
    raise exception '618: % comandas canceladas de %; nada foi gravado.', v_mudou, v_n;
  end if;

  -- 4) Auditoria, uma linha por comanda, na corrente da nuvem.
  for r in
    select c.id, c.tenant_id, c.unidade_id, c.total, u.gemea_id, u.pedido_id
      from unnest(v_sobras, v_gemeas, v_pedidos) as u(sobra_id, gemea_id, pedido_id)
      join comanda c on c.id = u.sobra_id
     order by c.tenant_id, c.created_at, c.id
  loop
    insert into audit_cadeia_cabeca (tenant_id, cadeia, seq, hash)
    values (r.tenant_id, c_cadeia, 0, '')
    on conflict (tenant_id, cadeia) do nothing;
    select k.seq + 1, k.hash into strict v_seq, v_prev
      from audit_cadeia_cabeca k
     where k.tenant_id = r.tenant_id and k.cadeia = c_cadeia
       for update;
    -- O instante em milissegundos entra no resumo e é o gravado (mig 586).
    v_em := date_trunc('milliseconds', clock_timestamp());
    v_det := jsonb_build_object(
      'motivo', c_motivo,
      'comandaGemeaId', r.gemea_id::text,
      'pedidoExternoId', r.pedido_id::text,
      'valor', r.total::text,
      'migration', '618');
    -- A forma canônica do AuditoriaService: as chaves em ordem; `at` entra porque o ator não é 'usuario'; `c` e `q`, a corrente e o
    -- instante.
    v_canon := '{"ac":' || to_json('desfez_venda_em_dobro'::text)::text
            || ',"ai":null'
            || ',"ap":' || to_json('servico'::text)::text
            || ',"at":' || to_json('distribuicao'::text)::text
            || ',"c":' || to_json(c_cadeia)::text
            || ',"d":{"comandaGemeaId":' || to_json(r.gemea_id::text)::text
            ||       ',"migration":' || to_json('618'::text)::text
            ||       ',"motivo":' || to_json(c_motivo)::text
            ||       ',"pedidoExternoId":' || to_json(r.pedido_id::text)::text
            ||       ',"valor":' || to_json(r.total::text)::text || '}'
            || ',"ei":' || to_json(r.id::text)::text
            || ',"et":' || to_json('comanda'::text)::text
            || ',"o":' || to_json('migracao'::text)::text
            || ',"q":' || to_json(to_char(v_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))::text
            || ',"s":' || v_seq::text
            || ',"t":' || to_json(r.tenant_id::text)::text
            || ',"ti":' || to_json('venda'::text)::text
            || ',"u":' || coalesce(to_json(r.unidade_id::text)::text, 'null')
            || '}';
    v_hash := encode(sha256(convert_to(v_prev || '|' || v_canon, 'UTF8')), 'hex');
    insert into audit_log (tenant_id, unidade_id, actor_tipo, actor_id, actor_perfil, tipo, acao, entidade_tipo,
                           entidade_id, detalhe, origem, created_at, cadeia, seq, prev_hash, hash)
    values (r.tenant_id, r.unidade_id, 'distribuicao', null, 'servico', 'venda', 'desfez_venda_em_dobro', 'comanda',
            r.id, v_det, 'migracao', v_em, c_cadeia, v_seq, v_prev, v_hash);
    update audit_cadeia_cabeca
       set seq = v_seq, hash = v_hash, atualizada_em = now()
     where tenant_id = r.tenant_id and cadeia = c_cadeia;
  end loop;

  raise notice '618: % vendas em dobro desfeitas (R$ %), % estornos (R$ %).', v_n, v_soma, v_entradas, v_caixa;
end
$$;

-- Conferência no MESMO Run: `ok` tem de vir true — as 8 canceladas e estornadas, a soma certa e a corrente da auditoria ligada.
select (x.canceladas = 8 and x.valor_cancelado = 399.00 and x.estornos = 8 and x.valor_estornado = 399.00
        and x.auditadas = 8 and x.elos_quebrados = 0) as ok,
       x.*
  from (
    select
      (select count(*) from comanda
        where motivo_cancelamento = 'Venda em dobro: o mesmo pedido foi aceito duas vezes e virou duas vendas (ERR-1921). Desfeita pela migration 618.') as canceladas,
      (select coalesce(sum(total), 0) from comanda
        where motivo_cancelamento = 'Venda em dobro: o mesmo pedido foi aceito duas vezes e virou duas vendas (ERR-1921). Desfeita pela migration 618.') as valor_cancelado,
      (select count(*) from lancamento_caixa where descricao = 'Estorno · venda em dobro (ERR-1921, mig 618)') as estornos,
      (select coalesce(sum(valor), 0) from lancamento_caixa where descricao = 'Estorno · venda em dobro (ERR-1921, mig 618)') as valor_estornado,
      (select count(*) from audit_log where acao = 'desfez_venda_em_dobro' and detalhe->>'migration' = '618') as auditadas,
      (select count(*) from audit_log a
        where a.acao = 'desfez_venda_em_dobro' and a.detalhe->>'migration' = '618'
          and a.prev_hash is distinct from coalesce((select b.hash from audit_log b
                                                      where b.tenant_id = a.tenant_id and b.cadeia = a.cadeia and b.seq = a.seq - 1), '')) as elos_quebrados
  ) x;
