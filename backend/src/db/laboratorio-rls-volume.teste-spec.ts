import type { Pool } from 'pg';

// O VOLUME DE UMA LOJA DE VERDADE, para o laboratório da separação por empresa (`laboratorio-rls.lab.spec.ts`, LAB_RLS_VOLUME; E4 do
// docs/rls-multitenant.md). Tudo inventado: nenhum nome, telefone ou valor de loja nenhuma. Só as QUANTIDADES são as de uma loja com 5
// meses de uso, medidas em 31/12/2026: 20 mil vendas, 31 mil itens, 19 mil pedidos, 15 mil clientes, 14 mil mensagens.
//
// Entra direto nas tabelas, pela conexão do laboratório e com os gatilhos parados: aqui interessa o tamanho, não o efeito. Os números não
// são sorteados (saem da conta sobre o número da linha), para duas medidas serem comparáveis.

/** Os dias para trás em que o movimento se espalha. */
const DIAS = 150;

/** Um id que é sempre o mesmo para a mesma linha da mesma empresa. */
const id = (tipo: string, n: string) => `md5($1::text || '${tipo}' || ${n})::uuid`;
/** O instante da linha `n` de `total`: espalhado pelos dias, entre 11h e 23h. */
const quando = (n: string, total: string) =>
  `(now() - ((${total} - ${n})::float8 / ${total} * ${DIAS}) * interval '1 day' - ((${n} * 37) % 720) * interval '1 minute')`;
/** A forma de pagamento, os canais e as situações, em proporção parecida com a de uma loja. */
const FORMA = `(array['Pix','Dinheiro','Cartão de crédito','Cartão de débito'])[1 + n % 4]`;
const CANAL = `(array['cardapio','cardapio','cardapio','ifood','manual'])[1 + n % 5]`;

/** As tabelas, na ordem em que entram: o nome, quantas linhas de uma loja e o `insert` (recebe a empresa, a loja e o total). */
const TABELAS: readonly [string, number, string][] = [
  ['cliente', 15_000, `insert into cliente (id, tenant_id, nome, telefone, criado_em, atualizado_em, primeiro_pedido_em, ultimo_pedido_em, total_pedidos, total_gasto, origem)
    select ${id('cliente', 'n')}, $1::uuid, 'Cliente ' || n, '5500' || lpad(n::text, 9, '0'), q, q, q, q, 1 + n % 9, (1 + n % 9) * 38.5, 'cardapio'
      from generate_series(1, $3::int) n, lateral (select ${quando('n', '$3::int')} as q) x where $2::uuid is not null`],
  ['comanda', 20_000, `insert into comanda (id, tenant_id, unidade_id, cliente, status, aberta_em, fechada_em, created_at, updated_at, total, forma, senha, consumo)
    select ${id('comanda', 'n')}, $1::uuid, $2::uuid, 'Cliente ' || (1 + n % 15000), case when n % 40 = 0 then 'cancelada' when n > $3::int - 3 then 'aberta' else 'fechada' end, q,
           case when n > $3::int - 3 then null else q + interval '20 minutes' end, q, q, 20 + n % 90, ${FORMA}, 1 + n % 99, 'viagem'
      from generate_series(1, $3::int) n, lateral (select ${quando('n', '$3::int')} as q) x`],
  ['comanda_item', 31_000, `insert into comanda_item (id, tenant_id, comanda_id, descricao, quantidade, preco_unitario, created_at, updated_at, produto_id)
    select ${id('item', 'n')}, $1::uuid, ${id('comanda', "(1 + n % ($3::int * 20 / 31))")}, 'Produto ' || (1 + n % 60), 1 + n % 2, 12 + n % 30, q, q, ${id('produto', "(1 + n % 60)")}
      from generate_series(1, $3::int) n, lateral (select ${quando("(1 + n % ($3::int * 20 / 31))", '($3::int * 20 / 31)')} as q) x where $2::uuid is not null`],
  ['comanda_pagamento', 2_300, `insert into comanda_pagamento (id, tenant_id, comanda_id, forma, valor, created_at)
    select ${id('pagamento', 'n')}, $1::uuid, ${id('comanda', '(n * 8)')}, ${FORMA}, 20 + n % 60, ${quando('n', '$3::int')} from generate_series(1, $3::int) n where $2::uuid is not null`],
  ['lancamento_caixa', 21_000, `insert into lancamento_caixa (id, tenant_id, unidade_id, tipo, valor, data, categoria, forma, created_at, updated_at, comanda_id)
    select ${id('lancamento', 'n')}, $1::uuid, $2::uuid, case when n % 50 = 0 then 'saida' else 'entrada' end, 20 + n % 90, (q at time zone 'America/Sao_Paulo')::date,
           case when n % 50 = 0 then 'sangria' else 'venda' end, ${FORMA}, q, q, ${id('comanda', "(1 + n % 20000)")}
      from generate_series(1, $3::int) n, lateral (select ${quando('n', '$3::int')} as q) x`],
  ['pedido_externo', 19_000, `insert into pedido_externo (id, tenant_id, unidade_id, canal, external_id, display_id, cliente_nome, cliente_telefone, cliente_id, tipo, endereco, endereco_bairro, itens, total,
           forma_pagamento, status, comanda_id, raw, criado_em, confirmado_em, pronto_em, despachado_em, concluido_em, updated_at, taxa_entrega, numero, pago, status_pagamento)
    select ${id('pedido', 'n')}, $1::uuid, $2::uuid, ${CANAL}, 'lab-' || n, n::text, 'Cliente ' || (1 + n % 15000), '5500' || lpad((1 + n % 15000)::text, 9, '0'), ${id('cliente', '(1 + n % 15000)')},
           case when n % 6 = 0 then 'retirada' else 'entrega' end, 'Rua do Laboratório, ' || n, 'Bairro ' || (1 + n % 20),
           jsonb_build_array(jsonb_build_object('nome', 'Produto ' || (1 + n % 60), 'quantidade', 1 + n % 2, 'preco', 12 + n % 30)), 20 + n % 90, ${FORMA},
           case when n % 30 = 0 then 'cancelado' when n > $3::int - 4 then 'preparando' else 'concluido' end, ${id('comanda', '(1 + n % 20000)')},
           jsonb_build_object('origem', 'laboratorio', 'texto', repeat(md5(n::text), 60)), q, q + interval '1 minute', q + interval '20 minutes', q + interval '25 minutes', q + interval '45 minutes', q, 6, n,
           n % 4 = 0, case when n % 4 = 0 then 'pago' else 'pendente' end
      from generate_series(1, $3::int) n, lateral (select ${quando('n', '$3::int')} as q) x`],
  ['producao_pedido', 17_000, `insert into producao_pedido (id, tenant_id, unidade_id, comanda_id, destino_tipo, numero, origem, status, criado_em, iniciado_em, pronto_em, entregue_em, created_at, updated_at, senha)
    select ${id('producao', 'n')}, $1::uuid, $2::uuid, ${id('comanda', 'n')}, 'kds', n, 'delivery', 'entregue', q, q, q + interval '18 minutes', q + interval '22 minutes', q, q, 1 + n % 99
      from generate_series(1, $3::int) n, lateral (select ${quando('n', '$3::int')} as q) x`],
  ['producao_pedido_item', 29_000, `insert into producao_pedido_item (id, tenant_id, pedido_id, descricao, quantidade, status, updated_at)
    select ${id('producao-item', 'n')}, $1::uuid, ${id('producao', "(1 + n % ($3::int * 17 / 29))")}, 'Produto ' || (1 + n % 60), 1, 'pronto', ${quando('n', '$3::int')}
      from generate_series(1, $3::int) n where $2::uuid is not null`],
  ['cashback_movimento', 23_000, `insert into cashback_movimento (id, tenant_id, telefone, cliente_id, tipo, delta, origem, criado_em)
    select ${id('cashback', 'n')}, $1::uuid, '5500' || lpad((1 + n % 15000)::text, 9, '0'), ${id('cliente', '(1 + n % 15000)')}, 'valor', 1 + n % 5, 'pedido', ${quando('n', '$3::int')}
      from generate_series(1, $3::int) n where $2::uuid is not null`],
  ['whatsapp_mensagem', 14_700, `insert into whatsapp_mensagem (id, tenant_id, telefone, direcao, tipo, texto, wamid, criado_em)
    select ${id('mensagem', 'n')}, $1::uuid, '5500' || lpad((1 + n % 1500)::text, 9, '0'), case when n % 2 = 0 then 'entrada' else 'saida' end, 'texto', 'Mensagem de teste ' || n || ' ' || repeat('x', 80), 'lab-' || n,
           ${quando('n', '$3::int')} from generate_series(1, $3::int) n where $2::uuid is not null`],
  ['pedido_envio', 10_400, `insert into pedido_envio (id, tenant_id, unidade_id, pedido_id, destino, acao, resultado, criado_em)
    select ${id('envio', 'n')}, $1::uuid, $2::uuid, ${id('pedido', 'n')}, 'ifood', 'pronto', 'enviado', ${quando('n', '$3::int')} from generate_series(1, $3::int) n`],
  ['movimento_estoque', 2_200, `insert into movimento_estoque (id, tenant_id, unidade_id, item_id, tipo, quantidade, data, created_at, custo_unitario)
    select ${id('movimento', 'n')}, $1::uuid, $2::uuid, i.id, 'saida', 1, (q at time zone 'America/Sao_Paulo')::date, q, 3
      from generate_series(1, $3::int) n, lateral (select ${quando('n', '$3::int')} as q) x,
           lateral (select id from item_estoque where tenant_id = $1::uuid order by id offset (n % greatest(1, (select count(*) from item_estoque where tenant_id = $1::uuid)::int)) limit 1) i`],
  ['estoque_snapshot', 13_800, `insert into estoque_snapshot (tenant_id, unidade_id, item_id, data, saldo, custo_medio)
    select $1::uuid, $2::uuid, ${id('insumo', '(n % 92)')}, (now() at time zone 'America/Sao_Paulo')::date - (n / 92), 10, 3 from generate_series(0, $3::int - 1) n`],
  ['audit_log', 7_500, `insert into audit_log (id, tenant_id, unidade_id, acao, entidade_tipo, detalhe, created_at)
    select ${id('auditoria', 'n')}, $1::uuid, $2::uuid, (array['login','abriu_caixa','pausou_canal','alterou_pedido'])[1 + n % 4], 'pedido', jsonb_build_object('n', n), ${quando('n', '$3::int')}
      from generate_series(1, $3::int) n`],
  ['cardapio_evento', 7_200, `insert into cardapio_evento (id, tenant_id, token, sessao, tipo, criado_em)
    select ${id('evento', 'n')}, $1::uuid, 'lab', 'sessao-' || (n / 6), (array['visita','produto','sacola'])[1 + n % 3], ${quando('n', '$3::int')} from generate_series(1, $3::int) n where $2::uuid is not null`],
];

/** Põe na empresa do laboratório o movimento de `vezes` lojas. Devolve quantas linhas entraram em cada tabela. */
export async function semearVolume(pool: Pool, empresa: string, loja: string, vezes: number): Promise<Record<string, number>> {
  const entrou: Record<string, number> = {};
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query(`set local session_replication_role = 'replica'`);
    for (const [tabela, linhas, sql] of TABELAS) {
      try {
        entrou[tabela] = (await c.query(sql, [empresa, loja, Math.round(linhas * vezes)])).rowCount ?? 0;
      } catch (e) {
        throw new Error(`laboratório: o volume de ${tabela} não entrou: ${(e as Error).message}`);
      }
    }
    await c.query('commit');
  } catch (e) {
    await c.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
  // Sem as estatísticas, o banco escolheria o plano de uma tabela vazia.
  for (const [tabela] of TABELAS) await pool.query(`vacuum analyze ${tabela}`);
  return entrou;
}
