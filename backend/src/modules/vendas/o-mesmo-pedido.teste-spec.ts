import { createHash, randomInt, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { CardapioService } from '../cardapio/cardapio.service';
import { CashbackService } from '../cashback/cashback.service';
import { DeliveryService } from '../delivery/delivery.service';
import { EstoqueService } from '../estoque/estoque.service';
import { FichasService } from '../fichas/fichas.service';
import { FidelidadeService } from '../fidelidade/fidelidade.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { CatalogoIntegracaoService } from '../integracao-api/catalogo-integracao.service';
import { Food99CatalogoEnvioService } from '../integracoes/food99/food99-catalogo-envio.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { ProdutoService } from '../produto/produto.service';
import { SyncService } from '../sync/sync.service';
import { VendasService } from './vendas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O MESMO PEDIDO — os caminhos que a loja usa todo dia, percorridos por inteiro numa empresa nova, com os serviços de verdade.
//
// Serve à pergunta "para quem não tem nenhum produto tirado de venda, mudou alguma coisa?". `percorrer` monta a loja, passa por cada
// caminho e guarda o que ele respondeu, o que ficou gravado em TODAS as tabelas da empresa, o que saiu (avisos e envios rápidos) e quantas
// vezes foi ao banco. Quem compara é a `o-mesmo-pedido-pg.spec.ts` (com a peça e sem ela). Este arquivo não conhece a peça: assim ele roda
// também no código de antes dela, e as duas saídas se comparam.

export type Passagem = {
  resposta: unknown;
  /** As linhas que o caminho gravou, mudou ou apagou, em qualquer tabela da empresa. */
  gravou: string[];
  apagou: string[];
  /** Quem aponta para quem, na empresa inteira: o resumo das linhas com o retrato de cada linha apontada no lugar do id. */
  ligacoes: string;
  saiu: string[];
  /** O começo de cada ida ao banco, na ordem. */
  consultas: string[];
};

type Linha = { t: string; l: Record<string, any> };
type Servicos = ReturnType<typeof servicos>;
type Loja = Awaited<ReturnType<typeof montarLoja>>;

const calado = { warn: () => undefined, log: () => undefined, error: () => undefined, debug: () => undefined };

function servicos(pool: Pool, saiu: unknown[]) {
  const db = drizzle(pool, { schema }) as any;
  const anotar = (quem: string) => new Proxy({}, { get: (_, nome) => (...a: unknown[]) => (saiu.push([quem, String(nome), ...a]), Promise.resolve(undefined)) }) as any;
  const eventos = { emit: (nome: string, ...a: unknown[]) => (saiu.push(['evento', nome, ...a]), true) } as any;
  const flash = anotar('envio rápido');
  const auditoria = new AuditoriaService(db);
  const fichas = new FichasService(db);
  const fidelidade = new FidelidadeService(db);
  const cashback = new CashbackService(db);
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
  const delivery = new DeliveryService(db, vendas, producao, cashback, fidelidade, eventos, flash);
  const cardapio = new CardapioService(db, vendas, delivery, {} as any, fidelidade, cashback, eventos, flash, auditoria);
  const produtos = new (ProdutoService as any)(db, auditoria, flash, fichas) as any;
  const estoque = new (EstoqueService as any)(db, auditoria, eventos) as any;
  const na99 = new (Food99CatalogoEnvioService as any)(db, {} as any, auditoria) as any;
  const parceiros = new CatalogoIntegracaoService(db) as any;
  const sync = new SyncService(db) as any;
  for (const s of [vendas, delivery, cardapio, sync, producao, produtos, estoque] as any[]) s.logger = calado;
  return { db, vendas: vendas as any, delivery: delivery as any, cardapio: cardapio as any, produtos, estoque, na99, parceiros, sync };
}

/**
 * Lojas A e B. O lanche (R$ 20) baixa o blend e vai para a cozinha; o suco (R$ 8) não controla estoque; o combo leva os dois; o "Monte" tem
 * o lanche como opção; o pudim está esgotado na loja A pela pausa comum do estoque.
 */
async function montarLoja(q: (s: string, p?: any[]) => Promise<any[]>, s: Servicos) {
  // Os ids nascem em ordem: a loja A vem sempre antes da B e o lanche antes do suco, como quer que o código percorra a lista.
  const comeco = randomUUID().slice(0, 13);
  let ultimo = 0;
  const inserir = async (tabela: string, dados: Record<string, unknown>): Promise<string> => {
    const valores: Record<string, unknown> = { id: `${comeco}-4000-8000-${(++ultimo).toString(16).padStart(12, '0')}`, ...dados };
    const ks = Object.keys(valores);
    await q(`insert into ${tabela} (${ks.join(',')}) values (${ks.map((_, i) => `$${i + 1}`).join(',')})`, ks.map((k) => valores[k]));
    return String(valores.id);
  };
  const t = await inserir('empresa', { nome: 'teste o mesmo pedido' });
  const a = await inserir('unidade', { tenant_id: t, nome: 'Loja A' });
  const b = await inserir('unidade', { tenant_id: t, nome: 'Loja B' });
  const funcao = await inserir('funcao', { tenant_id: t, nome: 'Presidente', categoria: 'presidente' });
  const ator = await inserir('colaborador', { tenant_id: t, nome: 'Pessoa de teste', funcao_id: funcao });
  const caixas: string[] = [];
  for (const unidade of [a, b]) caixas.push(await inserir('caixa_sessao', { tenant_id: t, unidade_id: unidade, status: 'aberta', origem: 'pdv', aberta_por_id: ator }));
  const totem = await inserir('equipamento', { tenant_id: t, unidade_id: a, tipo: 'totem', nome: 'Totem de teste', token: randomUUID(), ativo: true });
  const servidor = await inserir('equipamento', { tenant_id: t, unidade_id: b, tipo: 'servidor_local', nome: 'Servidor de teste', token: randomUUID(), ativo: true });
  await inserir('forma_pagamento', { tenant_id: t, nome: 'Pix transferido', tipo: 'pix_transferido', ativo: true });

  const quemMove = { colaboradorId: ator, categoria: 'presidente' };
  const insumo = async (nome: string, emA: number, emB: number) => {
    const { id } = await s.estoque.createItem(t, { nome, unidadeMedida: 'unidade' }, null, quemMove);
    for (const [loja, quantidade] of [[a, emA], [b, emB]] as const) if (quantidade) await s.estoque.createMovimento(t, { itemId: id, tipo: 'entrada', quantidade }, loja, quemMove);
    return id as string;
  };
  const blend = await insumo('Blend de teste', 40, 10);
  const leite = await insumo('Leite de teste', 0, 5);

  const cat = await inserir('categoria_produto', { tenant_id: t, nome: 'Lanches de teste' });
  const produto = (codigo: string, nome: string, preco: number, extra: Record<string, unknown> = {}) =>
    inserir('produto', { tenant_id: t, codigo, nome, categoria_id: cat, preco_venda: String(preco), vai_para_producao: false, controla_estoque: false, na_99: true, ...extra });
  const lanche = await produto('LT1', 'Lanche de teste', 20, { item_id: blend, item_fator: '1', controla_estoque: true, vai_para_producao: true });
  const suco = await produto('SU1', 'Suco de teste', 8);
  const pudim = await produto('PU1', 'Pudim de teste', 9, { item_id: leite, item_fator: '1', controla_estoque: true });
  const combo = await produto('CB1', 'Combo de teste', 25, { tipo: 'combo' });
  for (const parte of [lanche, suco]) await inserir('produto_combo_item', { tenant_id: t, combo_produto_id: combo, componente_produto_id: parte, quantidade: '1' });
  const monte = await produto('MO1', 'Monte o seu de teste', 22);
  const daOrigem = [
    await s.produtos.criarOpcaoCatalogo(t, { nome: 'O lanche', codigoPdv: 'OPL', produtoRefId: lanche }),
    await s.produtos.criarOpcaoCatalogo(t, { nome: 'O de queijo', codigoPdv: 'OPQ' }),
  ];
  const etapa = await s.produtos.criarComplemento(t, { nome: 'Escolha de teste', regra: 'varias_com_repeticao', itens: daOrigem.map((o: any) => ({ opcaoId: o.id, preco: 0 })) });
  await s.produtos.setProdutoComplementos(t, monte, [etapa.id]);
  const daEtapa = async (nome: string) =>
    (await q(`select co.id from complemento_opcao co join complemento_grupo g on g.id = co.grupo_id where g.produto_id = $1 and co.nome = $2 and co.deleted_at is null`, [monte, nome]))[0]
      .id as string;
  const [opLanche, opQueijo] = [await daEtapa('O lanche'), await daEtapa('O de queijo')];
  await inserir('produto_sugestao', { tenant_id: t, produto_id: suco, sugerido_id: lanche });
  const cardapioDe = async (unidade: string | null) => {
    const token = `tk-${randomUUID()}`;
    await inserir('cardapio_config', { tenant_id: t, unidade_id: unidade, token, ativo: true, modo: 'retirada', pagamentos: '["pix","cartao","entrega"]' });
    return token;
  };
  const [daA, daRede] = [await cardapioDe(a), await cardapioDe(null)];
  await s.cardapio.sincronizarEsgotados(t); // o pudim esgota na A
  const nomes = new Map(
    Object.entries({ EMPRESA: t, LOJA_A: a, LOJA_B: b, PESSOA: ator, CAIXA_A: caixas[0], CAIXA_B: caixas[1], TOTEM: totem, SERVIDOR: servidor, BLEND: blend, LEITE: leite, CATEGORIA: cat, LANCHE: lanche, SUCO: suco, PUDIM: pudim, COMBO: combo, MONTE: monte, OPCAO_LANCHE: opLanche, OPCAO_QUEIJO: opQueijo }).map(
      ([nome, id]) => [id, nome],
    ),
  );
  return { t, a, b, ator, quemMove, totem, servidor, blend, lanche, suco, pudim, combo, monte, opLanche, opQueijo, cat, daA, daRede, nomes, q };
}

// ─── Os caminhos ────────────────────────────────────────────────────────────

const um = (itens: any[]) => itens.map((i) => ({ quantidade: 1, ...i }));
const PDV = (codigoPdv: string, quantidade = 1) => ({ codigoPdv, quantidade });
/** Um de cada: o lanche, o combo que o leva, o "Monte" com ele de opção e o suco. */
const doCardapio = (l: Loja) => um([{ produtoId: l.lanche, quantidade: 2 }, { produtoId: l.combo }, { produtoId: l.monte, complementos: [l.opLanche] }, { produtoId: l.suco }]);
/** E o pudim, que está só esgotado: o balcão e quem lança à mão o vendem (a pausa comum é do cardápio digital e dos aplicativos). */
const deTudo = (l: Loja) => [...doCardapio(l), ...um([{ produtoId: l.pudim }])];
/** A recusa, para comparar como uma resposta qualquer. */
const recusado = (e: any) => ({ recusa: e?.getStatus?.() ?? 'erro', corpo: e?.getResponse?.() ?? String(e?.message ?? e) });
const vender = (l: Loja, s: Servicos, itens: any[], extra: any = {}) =>
  s.vendas.vendaBalcao(l.t, l.ator, 'presidente', { itens: um(itens), forma: 'dinheiro', unidadeId: l.a, ...extra }, null);

/** Uma linha da pausa por loja do jeito que cada lado a teria: à venda ou esgotada, viva ou apagada. */
const ESTADOS_DA_PAUSA = [
  { pausado: false, motivo: null, apagada: false },
  { pausado: true, motivo: 'Estoque do insumo esgotado', apagada: false },
  { pausado: true, motivo: 'Fechado para balanço', apagada: false },
  { pausado: true, motivo: 'Estoque do insumo esgotado', apagada: true },
];
const DATAS = { 'mais velha': -60, igual: 0, 'mais nova': 60 } as const;

/** A regra de "gravar por cima" do programa da loja, tirada do texto dele. */
export function regraDaLoja(): (tabela: string, cols: Set<string>) => string {
  const fonte = readFileSync(join(__dirname, '..', '..', '..', 'edge', 'sync-daemon.mjs'), 'utf8').replace(/\r\n/g, '\n');
  const i = fonte.indexOf('function condicaoSobrescrever(');
  const funcao = i < 0 ? '' : fonte.slice(i, fonte.indexOf('\n}\n', i) + 3);
  const pecas = [/^const q = .*$/m, /^const ESTADOS_TERMINAIS = .*$/m].map((r) => fonte.match(r)?.[0]);
  if (!funcao || pecas.some((p) => !p)) throw new Error('sync-daemon.mjs mudou: não achei condicaoSobrescrever e o que ela usa');
  return new Function(`${pecas.join('\n')}\n${funcao}\nreturn condicaoSobrescrever;`)();
}

/** O que fica na loja depois de receber da nuvem, para cada par de estados e cada diferença de data, com a regra pedida. */
export async function receberNaLoja(q: (s: string, p?: any[]) => Promise<any[]>, regraDe: string): Promise<string[]> {
  const colunas = ['id', 'pausado', 'motivo', 'deleted_at', 'updated_at'];
  const condicao = regraDaLoja()(regraDe, new Set(colunas)).replaceAll(`"${regraDe}"`, 'linha_da_loja').replaceAll(`${regraDe}.`, 'linha_da_loja.');
  const base = new Date('2027-01-19T12:00:00Z').getTime();
  const ficou: string[] = [];
  await q('create temp table if not exists linha_da_loja (id uuid primary key, pausado boolean not null, motivo text, deleted_at timestamptz, updated_at timestamptz)');
  const gravar = (id: string, e: (typeof ESTADOS_DA_PAUSA)[number], em: number, fim: string) =>
    q(`insert into linha_da_loja (id, pausado, motivo, deleted_at, updated_at) values ($1,$2,$3,$4,$5) ${fim}`, [id, e.pausado, e.motivo, e.apagada ? new Date(em) : null, new Date(em)]);
  for (const daqui of ESTADOS_DA_PAUSA)
    for (const daNuvem of ESTADOS_DA_PAUSA)
      for (const [data, segundos] of Object.entries(DATAS)) {
        const id = randomUUID();
        await gravar(id, daqui, base, '');
        await gravar(
          id,
          daNuvem,
          base + segundos * 1000,
          `on conflict (id) do update set pausado = excluded.pausado, motivo = excluded.motivo, deleted_at = excluded.deleted_at, updated_at = excluded.updated_at${condicao}`,
        );
        const [l] = await q('select pausado, motivo, deleted_at is not null as apagada, extract(epoch from updated_at)::int as em from linha_da_loja where id = $1', [id]);
        ficou.push(`${JSON.stringify(daqui)} + ${JSON.stringify(daNuvem)} ${data} = ${JSON.stringify({ ...l, em: l.em - base / 1000 })}`);
      }
  return ficou;
}

/**
 * Os caminhos, na ordem em que uma loja os percorreria. `naLoja` = roda também no servidor da loja (o resto é só da nuvem: a 99, os
 * parceiros, o cardápio digital que ela serve e o recebimento do que a loja envia).
 */
export const CAMINHOS: { nome: string; naLoja: boolean; fazer: (l: Loja, s: Servicos) => Promise<unknown> }[] = [
  {
    nome: 'a venda no balcão, e a repetição dela',
    naLoja: true,
    fazer: async (l, s) => {
      const idempotencyKey = randomUUID();
      return [await vender(l, s, deTudo(l), { idempotencyKey }), await vender(l, s, deTudo(l), { idempotencyKey })];
    },
  },
  {
    nome: 'a venda no balcão que o cliente já pagou',
    naLoja: true,
    fazer: (l, s) =>
      vender(l, s, [{ produtoId: l.lanche }, { produtoId: l.suco }], {
        forma: undefined,
        pagamentos: [{ forma: 'pix transferido', valor: 28, conferencia: { viuComprovante: true, donoConfirmou: false } }],
      }),
  },
  {
    nome: 'a comanda: três itens, um tirado, a conta fechada',
    naLoja: true,
    fazer: async (l, s) => {
      const c = await s.vendas.abrirComanda(l.t, l.ator, { cliente: 'Mesa de teste', unidadeId: l.a });
      const postos: any[] = [];
      for (const i of [{ produtoId: l.lanche }, { produtoId: l.combo }, { produtoId: l.monte, complementos: [l.opLanche] }])
        postos.push(await s.vendas.adicionarItem(l.t, l.ator, c.id, { quantidade: 1, ...i }));
      const [{ id }] = await l.q(`select id from comanda_item where comanda_id = $1 and produto_id = $2`, [c.id, l.combo]);
      // A linha mexida muda de lugar na tabela: a via do cliente segue na ordem em que os itens entraram.
      await l.q(`update comanda_item set observacao = repeat('x', 200) where comanda_id = $1 and produto_id = $2`, [c.id, l.lanche]);
      await l.q(`update comanda_item set observacao = null where comanda_id = $1 and produto_id = $2`, [c.id, l.lanche]);
      return [c, postos, await s.vendas.removerItem(l.t, l.ator, 'presidente', id, 'Desistiu, de teste'), await s.vendas.fecharComanda(l.t, l.ator, 'presidente', c.id, { forma: 'dinheiro' }, null)];
    },
  },
  {
    nome: 'o delivery lançado à mão, do aceite à entrega',
    naLoja: true,
    fazer: async (l, s) => {
      const p = await s.delivery.criarManual(l.t, l.a, {
        tipo: 'entrega', clienteNome: 'Cliente de teste', clienteTelefone: '21900000001', enderecoRua: 'Rua de teste', enderecoNumero: '10', enderecoBairro: 'Bairro de teste', itens: deTudo(l),
      });
      const passos = [await s.delivery.aceitar(l.t, l.ator, p.id)];
      for (let i = 0; i < 3; i++) passos.push(await s.delivery.avancar(l.t, p.id, {}));
      return [p, passos];
    },
  },
  {
    nome: 'o pedido aceito que muda: põe um item, troca a quantidade de outro, tira um',
    naLoja: true,
    fazer: async (l, s) => {
      const p = await s.delivery.criarManual(l.t, l.a, { tipo: 'retirada', clienteNome: 'Cliente de teste', itens: um([{ produtoId: l.lanche, quantidade: 2 }]) });
      const { comandaId } = await s.delivery.aceitar(l.t, l.ator, p.id);
      const doPedido = async (produtoId: string) => (await l.q(`select id from comanda_item where comanda_id = $1 and produto_id = $2`, [comandaId, produtoId]))[0].id;
      const alterar = (dto: any) => s.delivery.alterar({ tenantId: l.t, colaboradorId: l.ator }, p.id, dto);
      return [
        await alterar({ adicionar: [{ produtoId: l.suco, quantidade: 1 }] }),
        await alterar({ remover: [await doPedido(l.lanche)], adicionar: [{ produtoId: l.lanche, quantidade: 3 }] }),
        await alterar({ remover: [await doPedido(l.suco)] }),
      ];
    },
  },
  {
    nome: 'o totem: a conferência, a venda paga e o pedido em dinheiro cobrado no balcão',
    naLoja: true,
    fazer: async (l, s) => {
      const ctx = { unidadeId: l.a, equipamentoId: l.totem };
      const itens = [PDV('LT1'), PDV('CB1'), PDV('MO1'), PDV('OPL'), PDV('SU1')];
      const conferido = [await s.vendas.conferirVendaTotem(l.t, ctx, { itens, totalCentavos: 7500 }), await s.vendas.conferirVendaTotem(l.t, ctx, { itens: [PDV('PU1')], totalCentavos: 900 })];
      const paga = await s.vendas.venderTotem(l.t, ctx, { idempotencyKey: randomUUID(), itens, pagamentos: [{ forma: 'credito', valor: 75 }], plataforma: 'GoGeM Totem' });
      const retido = await s.delivery.criarPedidoTotemRetido(l.t, ctx, { idempotencyKey: randomUUID(), formaPagamento: 'dinheiro', itens: [PDV('LT1'), PDV('SU1')], totalCentavos: 2800 });
      const aceito = await s.delivery.aceitar(l.t, l.ator, retido.id);
      return [conferido, paga, retido, aceito, await s.delivery.entregarBalcao(l.t, l.ator, retido.id, null, { forma: 'dinheiro' })];
    },
  },
  {
    nome: 'o cardápio que o totem lê, da loja e da rede',
    naLoja: true,
    fazer: async (l, s) => [await s.produtos.catalogoParaSync(l.t, l.a), await s.produtos.catalogoParaSync(l.t, null)],
  },
  {
    nome: 'o cardápio digital: a vitrine da loja, a da rede e o "Peça também"',
    naLoja: false,
    fazer: async (l, s) => [await s.cardapio.menu(l.daA), await s.cardapio.menu(l.daRede), await s.cardapio.pecaTambem(l.daA, l.suco)],
  },
  {
    nome: 'o pedido feito no cardápio digital, até o aceite',
    naLoja: false,
    fazer: async (l, s) => {
      const pedir = (itens: any[]) =>
        s.cardapio.receberPedido(l.daA, { tipo: 'retirada', cliente: 'Cliente de teste', telefone: '21900000002', formaPagamento: 'entrega', confirmarRepetido: true, itens }) as Promise<any>;
      const comOEsgotado = await pedir(deTudo(l)).catch(recusado);
      const p = await pedir(doCardapio(l));
      const [{ id, status }] = await l.q(`select id, status from pedido_externo where tenant_id = $1 and cliente_telefone like '%900000002'`, [l.t]);
      return [comOEsgotado, p, status, status === 'novo' ? await s.delivery.aceitar(l.t, l.ator, id) : null];
    },
  },
  {
    nome: 'o pedido do iFood, até o aceite',
    naLoja: true,
    fazer: async (l, s) => {
      const p = await s.delivery.ingest(l.t, l.a, 'ifood', {
        id: `if-${randomUUID()}`, displayId: '4321', orderType: 'DELIVERY', customer: { id: 'cliente-de-teste', name: 'Cliente de teste' },
        items: [{ externalCode: 'LT1', name: 'Lanche de teste', quantity: 1, totalPrice: 20 }, { externalCode: 'CB1', name: 'Combo de teste', quantity: 1, totalPrice: 25 }],
        total: { orderAmount: 45 }, payments: { pending: 0, methods: [{ type: 'ONLINE' }] },
      });
      return [p, p.status === 'novo' ? await s.delivery.aceitar(l.t, l.ator, p.id) : null];
    },
  },
  {
    nome: 'a 99, os parceiros e a planilha do cardápio',
    naLoja: false,
    fazer: async (l, s) => {
      const na99: any[] = [];
      for (const produto of [l.lanche, l.pudim])
        for (const unidadeId of [l.a, l.b, null]) na99.push((await s.na99.montarChamada({ tipo: 'status_item', alvo: 'produto', ref_id: produto, tenant_id: l.t }, { unidadeId })).status);
      const parceiros: any[] = [];
      for (const unidadeId of [l.a, null]) {
        const { versao, ...resto } = await s.parceiros.catalogo({ tenantId: l.t, unidadeId, lojaUnica: false, escopos: ['catalogo.ler', 'catalogo.disponibilidade.ler'] });
        parceiros.push({ ...resto, temVersao: !!versao }); // a versão é o resumo de tudo, com os ids dentro: muda de uma empresa para a outra
      }
      return [na99, parceiros, await s.delivery.lerCatalogoParaExport(l.t, 'cardapio_web', {}), await s.delivery.lerCatalogoParaExport(l.t, '99food', { comPausados: true, unidadeId: l.a })];
    },
  },
  {
    nome: 'o insumo que acaba e volta: a pausa automática põe e tira, é desligada e religada',
    naLoja: true,
    fazer: async (l, s) => {
      const saldo = async () => Number((await l.q(`select coalesce(sum(case when tipo = 'entrada' then quantidade else -quantidade end), 0) as s from movimento_estoque where item_id = $1 and unidade_id = $2`, [l.blend, l.a]))[0].s);
      const mover = (tipo: string, quantidade: number) => s.estoque.createMovimento(l.t, { itemId: l.blend, tipo, quantidade }, l.a, l.quemMove);
      const pausas = () => l.q(`select produto_id, unidade_id, pausado, motivo from produto_pausa_estoque where tenant_id = $1 order by motivo, pausado, produto_id::text`, [l.t]);
      const fotos: any[] = [];
      await mover('saida', await saldo());
      await s.cardapio.sincronizarEsgotados(l.t);
      fotos.push((await pausas()).length, await vender(l, s, [{ produtoId: l.lanche }]));
      await s.cardapio.setAutoPausa(l.t, false);
      await s.cardapio.setAutoPausa(l.t, true);
      await mover('entrada', 30);
      fotos.push(await s.cardapio.recalcularPausa(l.t));
      fotos.push(await s.produtos.permiteNegativo(l.t, l.pudim, true, l.a), await s.produtos.permiteNegativo(l.t, l.pudim, false, l.a));
      await s.cardapio.sincronizarEsgotados(l.t);
      return fotos;
    },
  },
  {
    nome: 'o cadastro: a lista, o produto, a pausa por canal, a edição, a cópia, o combo novo e o inativo de volta',
    naLoja: true,
    fazer: async (l, s) => {
      const quem = { id: l.ator, perfil: 'presidente' };
      const saida: unknown[] = [await s.produtos.listar(l.t, true, l.a), await s.produtos.listar(l.t, false, null), await s.produtos.getOne(l.t, l.lanche, { unidadeAtual: l.a }), await s.produtos.getOne(l.t, l.monte, {})];
      for (const pausado of [true, false]) saida.push(await s.produtos.pausaDoCanal(l.t, l.lanche, 'regem', pausado, quem, l.a));
      saida.push(await s.produtos.atualizar(l.t, l.lanche, { nome: 'Lanche de teste, outro nome', disponivelBalcao: true }, quem, true, l.a));
      saida.push(await s.produtos.duplicar(l.t, l.lanche));
      saida.push(
        await s.produtos.criar(l.t, l.ator, 'presidente', { nome: 'Combo novo de teste', codigo: 'CN1', tipo: 'combo', categoriaId: l.cat, precoVenda: 30, combo: [{ componenteProdutoId: l.lanche, quantidade: 1 }] }),
      );
      await l.q(`update produto set ativo = false where id = $1`, [l.suco]);
      saida.push(await s.produtos.reativarProduto(l.t, l.suco, quem, l.a));
      return saida;
    },
  },
  {
    nome: 'o que a loja envia: a venda, e a pausa do estoque em cada estado e data',
    naLoja: false,
    fazer: async (l, s) => {
      const ctx = { tenantId: l.t, unidadeId: l.b, equipamentoId: l.servidor, token: 'de-teste' };
      const daNuvem = (tabela: string, ids: string[]) => l.q(`select to_jsonb(x) as l from ${tabela} x where id = any($1::uuid[]) order by array_position($1::uuid[], id)`, [ids]).then((r) => r.map((x) => x.l));
      const maisNova = (linha: any, extra: any) => ({ ...linha, ...extra, updated_at: new Date(Date.parse(linha.updated_at) + 60_000).toISOString() });
      const [{ id: comanda }] = await l.q(`select id from comanda where tenant_id = $1 order by criado_em, id limit 1`, [l.t]).catch(() => l.q(`select id from comanda where tenant_id = $1 order by aberta_em, id limit 1`, [l.t]));
      const venda = await s.sync.push(ctx, [{ tabela: 'comanda', linhas: (await daNuvem('comanda', [comanda])).map((x) => maisNova(x, { cliente: 'Mudou na loja' })) }]);
      // Cada par de estados e cada diferença de data, num lote só: um produto para cada linha.
      const casos: { id: string; daLoja: any; segundos: number }[] = [];
      for (const daqui of ESTADOS_DA_PAUSA)
        for (const daLoja of ESTADOS_DA_PAUSA)
          for (const segundos of Object.values(DATAS)) {
            const [{ id: produto }] = await l.q(`insert into produto (tenant_id, nome) values ($1, $2) returning id`, [l.t, `Caso ${casos.length}`]);
            const id = randomUUID();
            l.nomes.set(id, `PAUSA_${casos.length}`);
            l.nomes.set(produto, `PRODUTO_${casos.length}`);
            await l.q(
              `insert into produto_pausa_estoque (id, tenant_id, produto_id, unidade_id, pausado, motivo, deleted_at, updated_at)
               values ($1, $2, $3, $4, $5, $6, $7, date_trunc('milliseconds', now()) - interval '1 hour')`,
              [id, l.t, produto, l.b, daqui.pausado, daqui.motivo, daqui.apagada ? new Date() : null],
            );
            casos.push({ id, daLoja, segundos });
          }
      const linhas = await daNuvem('produto_pausa_estoque', casos.map((c) => c.id));
      const lote = linhas.map((x, i) => {
        const { daLoja, segundos } = casos[i];
        const em = new Date(Date.parse(x.updated_at) + segundos * 1000).toISOString();
        return { ...x, pausado: daLoja.pausado, motivo: daLoja.motivo, deleted_at: daLoja.apagada ? em : null, updated_at: em };
      });
      const pausas = await s.sync.push(ctx, [{ tabela: 'produto_pausa_estoque', linhas: lote }]);
      // A data de cada linha entra na conta: a que a nuvem recusou fica com a dela, a aceita com a da loja.
      const depois = await daNuvem('produto_pausa_estoque', casos.map((c) => c.id));
      return [venda, pausas, depois.map((x, i) => [x.pausado, x.motivo, x.deleted_at != null, (Date.parse(x.updated_at) - Date.parse(linhas[i].updated_at)) / 1000])];
    },
  },
  {
    nome: 'o que a loja recebe: a pausa do estoque em cada estado e data',
    naLoja: false,
    fazer: (l) => receberNaLoja(l.q, 'produto_pausa_estoque'),
  },
];

// ─── O que fica de cada caminho ─────────────────────────────────────────────

const UUIDS = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const INSTANTES = /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)?/g;
/** As colunas com código sorteado ou resumo que leva ids: o valor muda a cada vez, por natureza. */
const SORTEADO = /token|hash|codigo_?(entrega|retirada|confirmacao|cliente)|client_?ref|idempot|external_?id|externo_?id/i;

/** Troca o que muda a cada vez (id, hora, dia, código sorteado) por um nome ou uma marca. O nulo continua nulo. */
function semOQueMuda(v: any, nomes: ReadonlyMap<string, string>, chave = ''): any {
  if (v == null || typeof v === 'boolean') return v;
  if (v instanceof Date) return '<quando>';
  if (Array.isArray(v)) return v.map((x) => semOQueMuda(x, nomes, chave));
  if (typeof v === 'object')
    return Object.fromEntries(
      Object.entries(v)
        .map(([k, x]) => [k.replace(UUIDS, (id) => nomes.get(id.toLowerCase()) ?? '<id>'), semOQueMuda(x, nomes, k)] as const)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    );
  if (SORTEADO.test(chave)) return '<sorteado>';
  if (typeof v !== 'string') return v;
  return v
    .replace(UUIDS, (id) => nomes.get(id.toLowerCase()) ?? '<id>')
    .replace(INSTANTES, '<quando>')
    .replace(/\d{4}-\d{2}-\d{2}/g, '<dia>')
    .replace(/\b\d{2}:\d{2}\b/g, '<hora>');
}

const emTexto = (l: Linha, nomes: ReadonlyMap<string, string>) => `${l.t} ${JSON.stringify(semOQueMuda(l.l, nomes))}`;
const resumo = (x: string) => createHash('sha256').update(x).digest('hex').slice(0, 16);

/**
 * Quem aponta para quem, sem depender dos ids: cada linha ganha o resumo do que ela guarda, depois o resumo do que ela guarda com o resumo
 * das que ela aponta, e assim por quatro voltas (item → comanda → pedido → cliente).
 */
function ligacoes(linhas: Linha[], nomes: ReadonlyMap<string, string>): string {
  let retratos: ReadonlyMap<string, string> = nomes;
  for (let volta = 0; volta < 4; volta++) {
    const novos = new Map(nomes);
    for (const x of linhas) {
      const id = typeof x.l.id === 'string' ? x.l.id.toLowerCase() : '';
      if (id && !nomes.has(id)) novos.set(id, `<${resumo(emTexto({ t: x.t, l: { ...x.l, id: null } }, retratos))}>`);
    }
    retratos = novos;
  }
  return resumo(linhas.map((x) => emTexto(x, retratos)).sort().join('\n'));
}

/** O que está em `a` e não em `b`, contando as repetidas. */
export function sobra(a: string[], b: string[]): string[] {
  const falta = new Map<string, number>();
  for (const x of b) falta.set(x, (falta.get(x) ?? 0) + 1);
  return a.filter((x) => {
    const n = falta.get(x) ?? 0;
    if (n) falta.set(x, n - 1);
    return !n;
  });
}

/**
 * Anota as idas ao banco por estas conexões. Ficam de fora o abrir e fechar de transação e a conferência de "esta coluna existe?", que cada
 * processo faz uma vez e guarda.
 */
function anotador(pool: Pool): string[] {
  const idas: string[] = [];
  pool.on('connect', (c: any) => {
    const mandar = c.query.bind(c);
    c.query = (...a: any[]) => {
      const texto = String(typeof a[0] === 'string' ? a[0] : (a[0]?.text ?? '')).replace(/\s+/g, ' ').trim();
      if (!/^(begin|commit|rollback|savepoint|release)\b/i.test(texto) && !/information_schema|to_regclass/i.test(texto)) idas.push(texto.slice(0, 160));
      return mandar(...a);
    };
  });
  return idas;
}

/** Espera o que o caminho deixou correndo por trás (o aviso, a pausa, a impressão) terminar. */
async function sossegar(pool: Pool): Promise<void> {
  for (let quietas = 0; quietas < 4; ) {
    await new Promise((r) => setTimeout(r, 10));
    quietas = pool.waitingCount === 0 && pool.idleCount === pool.totalCount ? quietas + 1 : 0;
  }
}

/** Percorre os caminhos numa empresa nova e devolve o que cada um fez. `naLoja` = como o servidor da loja. */
export async function percorrer(url: string, naLoja: boolean): Promise<Record<string, Passagem>> {
  const antes = { edge: process.env.EDGE_MODE, segredo: process.env.CLIENTE_TOKEN_SECRET };
  const pool = new Pool({ connectionString: url, max: 6 });
  const leitor = new Pool({ connectionString: url, max: 1 }); // a montagem e a foto não entram na conta
  const idas = anotador(pool);
  const saiu: unknown[] = [];
  const q = (s: string, p: any[] = []) => leitor.query(s, p).then((r) => r.rows);
  const s = servicos(pool, saiu);
  let empresa: string | null = null;
  try {
    delete process.env.EDGE_MODE; // a loja é montada como na nuvem
    if (!process.env.JWT_SECRET && !antes.segredo) process.env.CLIENTE_TOKEN_SECRET = `teste-${randomInt(1e14)}`;
    for (const t of [
      `edge_status (equipamento_id uuid primary key, tenant_id uuid not null, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz, disco_livre_mb integer,
         clientes integer, fingerprint text, saude jsonb, erro text, recebido_em timestamptz not null default now())`,
      `edge_heartbeat (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`,
    ])
      await leitor.query(`create table if not exists ${t}`).catch((e: any) => {
        if (!['23505', '42P07'].includes(e?.code)) throw e;
      });
    const l = await montarLoja(q, s);
    empresa = l.t;
    await sossegar(pool);
    if (naLoja) process.env.EDGE_MODE = 'true';
    const tabelas = (
      await q(`select c.table_name as t from information_schema.columns c join information_schema.tables x using (table_schema, table_name)
                where c.table_schema = 'public' and c.column_name = 'tenant_id' and x.table_type = 'BASE TABLE' order by 1`)
    ).map((x) => String(x.t));
    const daEmpresa = tabelas.map((t) => `select '${t}' as t, to_jsonb(x) as l from "${t}" x where x.tenant_id::text = $1`);
    const foto = async (): Promise<Linha[]> => {
      const linhas: Linha[] = await q([...daEmpresa, `select 'empresa' as t, to_jsonb(x) as l from empresa x where x.id::text = $1`].join(' union all '), [l.t]);
      // O marcador do sincronismo divide cada tabela em baldes pela conexão que gravou: o que importa é que tabela mudou.
      const marcadas = new Set(linhas.filter((x) => x.t === 'sync_marcador').map((x) => String(x.l.tabela)));
      return [...linhas.filter((x) => x.t !== 'sync_marcador'), ...[...marcadas].map((tabela) => ({ t: 'sync_marcador', l: { tabela } }))];
    };
    const passagens: Record<string, Passagem> = {};
    let ultima = (await foto()).map((x) => emTexto(x, l.nomes));
    for (const c of CAMINHOS.filter((x) => !naLoja || x.naLoja)) {
      saiu.length = 0;
      idas.length = 0;
      const resposta = await c.fazer(l, s).catch((e: any) => {
        throw Object.assign(new Error(`${c.nome}${naLoja ? ' (no servidor da loja)' : ''}: ${e?.message ?? e}`), { cause: e });
      });
      await sossegar(pool);
      const consultas = [...idas];
      const linhas = await foto();
      const agora = linhas.map((x) => emTexto(x, l.nomes));
      passagens[c.nome] = {
        resposta: semOQueMuda(JSON.parse(JSON.stringify(resposta ?? null)), l.nomes),
        gravou: sobra(agora, ultima).sort(),
        apagou: sobra(ultima, agora).sort(),
        ligacoes: ligacoes(linhas, l.nomes),
        // A ordem dos ids de um aviso segue os ids, que mudam a cada vez: cada lista de textos sai em ordem.
        saiu: saiu.map((x) => JSON.stringify(semOQueMuda(JSON.parse(JSON.stringify(x)), l.nomes), (_, v) => (Array.isArray(v) && v.length && v.every((y) => typeof y === 'string') ? [...v].sort() : v))).sort(),
        consultas,
      };
      ultima = agora;
    }
    return passagens;
  } finally {
    for (const [nome, valor] of [['EDGE_MODE', antes.edge], ['CLIENTE_TOKEN_SECRET', antes.segredo]] as const) {
      if (valor === undefined) delete process.env[nome];
      else process.env[nome] = valor;
    }
    if (empresa) {
      await leitor.query('delete from sync_push_lock where equipamento_id in (select id from equipamento where tenant_id = $1)', [empresa]).catch(() => undefined);
      for (const t of ['pedido_envio', 'pedido_notificacao', 'impressao_job', 'producao_pedido', 'pedido_externo', 'lancamento_caixa', 'comanda', 'caixa_sessao'])
        await leitor.query(`delete from ${t} where tenant_id = $1`, [empresa]).catch(() => undefined);
      await leitor.query('delete from empresa where id = $1', [empresa]).catch(() => undefined);
    }
    await pool.end();
    await leitor.end();
  }
}
