-- @cloud-only
-- 548 — O nome das promoções da 99 nos pedidos já gravados (ERR-1233). O dono, 03/12/2026: "o cupom da 99 na entrega é parte do
-- contrato deles: todos os novos clientes têm direito a ao menos 2 cupons de taxa de entrega grátis na loja; no 3º pedido a taxa
-- já é cobrada" — e, depois de pedir a leitura da documentação, "pode começar".
--
-- A documentação da 99 (Order API › Promotion, a tabela "Types of Promotions Supported", lida com o login do dono em 03/12/2026)
-- chama o `promo_type` 3 de "Free Delivery Event". O adaptador o chamava "Frete grátis por valor" — tirado da DESCRIÇÃO ("quando o
-- cliente atinge um valor"), não do nome —, e na Mister Burger o 3 é justamente a entrega grátis do 1º e do 2º pedido do cliente
-- novo (542 dos 729 primeiros pedidos, 98 dos 191 segundos, 2 dos 60 terceiros, nenhum depois), paga pela loja (o
-- `shop_subside_price` = o desconto inteiro). O nome "por valor" escondia isso. O adaptador passa a gravar "Campanha de entrega
-- grátis"; e o código que a tabela oficial não lista (o 1000: 7 vezes, pago pela 99, nos itens) passa de "promo_type 1000" a
-- "Promoção não listada pela 99 (tipo 1000)".
--
-- O nome fica gravado em cada pedido, em `pedido_externo.descontos` (o `rotulo` "Loja · …" / "99food · …" e a `campanha`), e é o
-- que os relatórios e o Mister mostram. Esta migration troca o texto nos pedidos de antes, para a mesma coisa não aparecer com
-- dois nomes. Só o texto: o valor, quem paga (`quemBanca`), a origem e o alvo de cada desconto ficam como estão — o dinheiro não
-- muda.
-- TRAVA: os números que o dono aprovou (contados na nuvem em 03/12/2026: 642 e 7, de uma empresa). Outros números = nada é
-- gravado. Na segunda vez não há o que trocar. Uma linha de auditoria por empresa, encadeada como o AuditoriaService faz (o molde
-- da 545), com as contagens e o antes e o depois. Nenhum id fica no repositório: o critério acha as linhas.
-- SÓ NUVEM: a 99 só existe na nuvem; o pedido desce ao servidor da loja pela sincronização (o `trg_bump_updated_at` anda a data).
-- O gatilho de integração anota os pedidos como mudados para os aplicativos ligados à empresa (o nome mudou de fato).
set local lock_timeout = '5s';

do $$
declare
  -- O que o dono aprovou (contado na nuvem em 03/12/2026).
  c_entrega constant integer := 642;
  c_nao_listada constant integer := 7;
  c_de_entrega constant text := 'Frete grátis por valor';
  c_para_entrega constant text := 'Campanha de entrega grátis';
  c_de_1000 constant text := 'promo_type 1000';
  c_para_1000 constant text := 'Promoção não listada pela 99 (tipo 1000)';
  c_criterio constant text := 'pedido da 99 com o nome antigo da promoção em descontos (ERR-1233): o promo_type 3 passa ao nome da documentação, "Campanha de entrega grátis", e o 1000, que a documentação não lista, a "Promoção não listada pela 99 (tipo 1000)"; o valor e quem paga não mudam';
  v_n_entrega integer;
  v_n_1000 integer;
  v_resto integer;
  r record;
  v_aud jsonb := '[]'::jsonb;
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

  select count(*) filter (where p.descontos::text like '%' || c_de_entrega || '%'),
         count(*) filter (where p.descontos::text like '%' || c_de_1000 || '%')
    into v_n_entrega, v_n_1000
    from pedido_externo p
   where p.canal = '99food' and jsonb_typeof(p.descontos) = 'array';

  -- Já trocado (ou banco sem esses pedidos): nada a fazer.
  if v_n_entrega = 0 and v_n_1000 = 0 then
    return;
  end if;
  if v_n_entrega <> c_entrega or v_n_1000 <> c_nao_listada then
    raise exception '548: % pedidos com "%" e % com "%" — diferente do aprovado; nada foi gravado.',
      v_n_entrega, c_de_entrega, v_n_1000, c_de_1000;
  end if;

  -- A auditoria primeiro (o critério ainda acha as linhas): as contagens de cada empresa.
  for r in
    select p.tenant_id::text as tenant_id,
           count(*) filter (where p.descontos::text like '%' || c_de_entrega || '%')::int as entrega,
           count(*) filter (where p.descontos::text like '%' || c_de_1000 || '%')::int as nao_listada,
           count(*)::int as n
      from pedido_externo p
     where p.canal = '99food' and jsonb_typeof(p.descontos) = 'array'
       and (p.descontos::text like '%' || c_de_entrega || '%' or p.descontos::text like '%' || c_de_1000 || '%')
     group by p.tenant_id
  loop
    v_aud := v_aud || jsonb_build_array(jsonb_build_object(
      'tenant', r.tenant_id, 'acao', 'renomeou_promocao_da_99', 'et', 'pedido_externo',
      'd', jsonb_build_object('criterio', c_criterio, 'migration', '548', 'pedidos', r.n,
                              'trocas', jsonb_build_array(
                                jsonb_build_object('de', c_de_entrega, 'para', c_para_entrega, 'pedidos', r.entrega),
                                jsonb_build_object('de', c_de_1000, 'para', c_para_1000, 'pedidos', r.nao_listada))),
      'dtxt', '{"criterio":' || to_json(c_criterio)::text || ',"migration":"548","pedidos":' || r.n::text
              || ',"trocas":[{"de":' || to_json(c_de_entrega)::text || ',"para":' || to_json(c_para_entrega)::text
              || ',"pedidos":' || r.entrega::text || '},{"de":' || to_json(c_de_1000)::text || ',"para":' || to_json(c_para_1000)::text
              || ',"pedidos":' || r.nao_listada::text || '}]}'));
  end loop;

  -- A troca: em cada desconto, o `rotulo` ("Loja · …" / "99food · …") e a `campanha`, só onde estão — nenhuma chave nasce.
  update pedido_externo p
     set descontos = (
       select jsonb_agg(
                case
                  when d ? 'rotulo' and position(c_de_entrega in d->>'rotulo') > 0 or d->>'campanha' = c_de_entrega then
                    d || case when d ? 'rotulo' then jsonb_build_object('rotulo', replace(d->>'rotulo', c_de_entrega, c_para_entrega)) else '{}'::jsonb end
                      || case when d->>'campanha' = c_de_entrega then jsonb_build_object('campanha', c_para_entrega) else '{}'::jsonb end
                  when d ? 'rotulo' and position(c_de_1000 in d->>'rotulo') > 0 or d->>'campanha' = c_de_1000 then
                    d || case when d ? 'rotulo' then jsonb_build_object('rotulo', replace(d->>'rotulo', c_de_1000, c_para_1000)) else '{}'::jsonb end
                      || case when d->>'campanha' = c_de_1000 then jsonb_build_object('campanha', c_para_1000) else '{}'::jsonb end
                  else d
                end
                order by x.o)
         from jsonb_array_elements(p.descontos) with ordinality x(d, o))
   where p.canal = '99food' and jsonb_typeof(p.descontos) = 'array'
     and (p.descontos::text like '%' || c_de_entrega || '%' or p.descontos::text like '%' || c_de_1000 || '%');

  -- O nome antigo em outro lugar do desconto (fora do rótulo e da campanha) = critério diferente: nada é gravado.
  select count(*) into v_resto
    from pedido_externo p
   where p.canal = '99food' and jsonb_typeof(p.descontos) = 'array'
     and (p.descontos::text like '%' || c_de_entrega || '%' or p.descontos::text like '%' || c_de_1000 || '%');
  if v_resto > 0 then
    raise exception '548: % pedidos ainda com o nome antigo fora do rótulo e da campanha; nada foi gravado.', v_resto;
  end if;

  -- ── Auditoria encadeada (a forma canônica do AuditoriaService: chaves em ordem; `at` entra porque o ator não é 'usuario') ──
  for v_a in select x from jsonb_array_elements(v_aud) x order by x->>'tenant' loop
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

-- Conferência no MESMO Run: `ok` tem de vir true — na nuvem, nenhum pedido da 99 segue com o nome antigo. À parte, quantos estão
-- com o nome novo e a auditoria (em banco sem esses pedidos, tudo 0; no servidor da loja — sem `edge_status` — não se aplica).
select (not x.nuvem or (x.nome_antigo_entrega = 0 and x.nome_antigo_1000 = 0)) as ok, x.*
  from (
    select
      to_regclass(current_schema() || '.edge_status') is not null as nuvem,
      (select count(*) from pedido_externo where canal = '99food' and descontos::text like '%Frete grátis por valor%') as nome_antigo_entrega,
      (select count(*) from pedido_externo where canal = '99food' and descontos::text like '%promo_type 1000%') as nome_antigo_1000,
      (select count(*) from pedido_externo where canal = '99food' and descontos::text like '%Campanha de entrega grátis%') as nome_novo_entrega,
      (select count(*) from pedido_externo where canal = '99food' and descontos::text like '%Promoção não listada pela 99 (tipo 1000)%') as nome_novo_1000,
      (select count(*) from audit_log where acao = 'renomeou_promocao_da_99' and detalhe->>'migration' = '548') as auditoria
  ) x;
