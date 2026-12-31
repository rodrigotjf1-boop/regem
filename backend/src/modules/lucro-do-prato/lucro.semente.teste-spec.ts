// SÓ PARA AS SPECS do lucro de cada prato com Postgres (o jest só roda `.spec.ts`). O que é só da nuvem sobe num esquema de cada spec, com a
// trilha da auditoria junto, para sair tudo no fim; o cadastro e as vendas vão nas tabelas da loja, em empresas que só o teste usa. A 370 e
// a 402 nunca entram inteiras: elas põem gatilho em `produto`, que as outras specs usam ao mesmo tempo. Tudo inventado.
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as bcrypt from 'bcryptjs';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool, type PoolClient } from 'pg';
import type { AuthUser } from '../../auth/auth-user';
import { cifrar } from '../../common/cifra-segredo';
import { apagarEsquemaDeTeste, comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { TelemetriaExceptionFilter } from '../../common/telemetria-exception.filter';
import * as schema from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { inserir, inserirVarias, receberNota, type Consulta } from '../compras-prontas/compras-prontas.semente.teste-spec';
import { TaxasService } from '../conferencia/taxas.service';
import { ProdutoService } from '../produto/produto.service';
import { HOJE_DO_DESENHO, PRATOS_DO_DESENHO, TAXAS_DO_DESENHO } from './desenho-do-lucro.teste-spec';
import { LUGARES, type Lugar } from './conta-do-prato';
import { CustoQueMudouService } from './custo-que-mudou.service';
import { LucroAjustesService } from './lucro-ajustes.service';
import { LucroDoPratoService } from './lucro-do-prato.service';
import { LucroParaAvisarService } from './lucro-para-avisar.service';
import { LucroPinService } from './lucro-pin.service';
import { LucroPrecoService } from './lucro-preco.service';
import { LucroReajusteService } from './lucro-reajuste.service';
import { QuadroDoLucroService } from './quadro-do-lucro.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const URL_PG = process.env.TEST_PG_URL;
export const PIN = '730951';
export const PIN_ERRADO = '111111';
/** O meio-dia de um dia no relógio da loja. */
export const aoMeioDia = (dia: string): string => `${dia}T12:00:00-03:00`;

const SO_O_RELOGIO: any[] = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance'];
const CHAVES_DO_AMBIENTE = ['EDGE_MODE', 'LUCRO_DO_PRATO', 'COMPRAS_PRONTAS', 'CONCILIACAO', 'CONTAS_CONFERIDAS', 'LEITOR_DE_PAPEIS', 'SEGREDOS_CHAVE', 'RESEND_API_KEY', 'MAIL_FROM', 'APP_URL'];
/** Algumas também mexem na campanha, que nada daqui usa e que o banco do teste pode não ter. */
const migration = (arquivo: string): string =>
  readFileSync(join(__dirname, '../../../../database/migrations', arquivo), 'utf8').replace(/\r\n/g, '\n').replace(/^alter table campanha\b[^;]*;/gm, '');
/** Aqui a espera pela trava é curta: as specs dividem o banco, e quem não conseguiu repete. */
const comEsperaCurta = (texto: string): string => texto.replace(/^set local lock_timeout = '\d+s';/m, "set local lock_timeout = '300ms';");
/** As duas migrations da frente: a conta do prato, e o vale com as contas de consumo. */
export const A_645 = comEsperaCurta(migration('645_lucro_do_prato.sql'));
export const A_659 = comEsperaCurta(migration('659_vale_e_contas_de_consumo.sql'));
/** De outras migrations só da nuvem, uma tabela cada, com os índices dela. */
const SO_A_TABELA: readonly [arquivo: string, tabela: string][] = [
  ['407_taxas_e_margem_por_loja.sql', 'catalogo_taxas'], ['598_mister_pin_de_aprovacao.sql', 'mister_aprovacao'], ['619_conciliacao.sql', 'taxa_combinada'],
  ['370_orzuni_envio.sql', 'orzuni_envio'], ['402_food99_envio.sql', 'food99_envio'], ['605_vencimento_regra_cidade.sql', 'vencimento_regra'],
  ['623_pedido_pronto_e_precos.sql', 'compra_cotacao'], ['623_pedido_pronto_e_precos.sql', 'compra_rascunho'],
];
/** Uma tabela só, de uma migration que tem mais, com os índices dela. */
export function soATabela(arquivo: string, tabela: string): string {
  const texto = migration(arquivo);
  const inicio = texto.indexOf(`create table if not exists ${tabela} (`);
  const fim = `alter table ${tabela} enable row level security;`;
  const ate = texto.indexOf(fim, inicio);
  if (inicio < 0 || ate < 0) throw new Error(`não achei a tabela ${tabela} na ${arquivo}`);
  return texto.slice(inicio, ate + fim.length);
}
/**
 * As colunas que vieram depois (400 e 404). Com outra spec no mesmo banco, o gatilho do `produto` existe e grava nestas cópias: sem elas, o
 * preço que muda aqui falha lá dentro.
 */
const O_QUE_VEIO_DEPOIS: Readonly<Record<string, string>> = {
  orzuni_envio: 'alter table orzuni_envio add column if not exists dados jsonb; alter table orzuni_envio drop constraint if exists ck_orzuni_envio_tipo;',
  food99_envio: "alter table food99_envio add column if not exists alvo text not null default 'produto';",
};
/** O que o lucro de cada prato lê e grava, para a spec de outra área que também o usa. `menos`: as tabelas que ela já tem. */
export const tabelasDoLucro = (menos: readonly string[] = []): string[] => [
  SO_A_TABELA.filter(([, tabela]) => !menos.includes(tabela)).map(([arquivo, tabela]) => `${soATabela(arquivo, tabela)}\n${O_QUE_VEIO_DEPOIS[tabela] ?? ''}`).join('\n'), A_645, A_659,
];
/** Numa transação, com a `empresa` travada primeiro: as specs dividem o banco. */
export const aplicarNoEsquema = (pool: Pool, texto: string): Promise<void> =>
  repetirNaCorridaDeCatalogo(async () => {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(comTravaDaEmpresa(texto));
      await c.query('commit');
    } catch (e) {
      await c.query('rollback').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }, 15, 100);

export type LinhaDaFicha = { nome: string; item?: string; sub?: string; quantidade?: number; custo?: number; fator?: number; so?: 'delivery' | 'balcao' };
export type NovoPrato = {
  nome: string;
  grupo?: string | null;
  ficha?: string | null;
  item?: string | null;
  /** Em reais, como o cadastro grava. Sem preço num aplicativo, o prato não está nele. */
  venda: number;
  cardapio?: number | null;
  ifood?: number | null;
  na99?: number | null;
  /** Qualquer outra coluna de `produto`. */
  mais?: Record<string, unknown>;
};
export type ItemVendido = { prato: string; variacao?: string; quantidade: number; preco: number };
export type Venda = { canal?: string; tipo?: string; forma?: string | null; pix?: boolean; status?: string; comanda?: string };
export type Pessoa = { unidade?: string | null; valores?: boolean; pin?: boolean };

/** Uma empresa do teste, e o que se põe nela. */
export type Casa = {
  t: string;
  lojas: string[];
  pessoa(nome: string, categoria: string, o?: Pessoa): Promise<AuthUser>;
  grupo(nome: string): Promise<string>;
  insumo(nome: string, custo: number, porLoja?: Record<string, number>): Promise<string>;
  ficha(nome: string, linhas: readonly LinhaDaFicha[], mais?: Record<string, unknown>): Promise<string>;
  prato(p: NovoPrato): Promise<string>;
  /** Uma venda do balcão ou, com `canal`, de um pedido; ao meio-dia do dia. */
  venda(loja: string | null, dia: string, itens: readonly ItemVendido[], o?: Venda): Promise<string>;
  /** A linha que a Gestão do catálogo e o Cadastros gravam quando um preço muda. */
  troca(produto: string, dia: string, de: number | null, para: number | null, o?: { canal?: string; variacao?: string }): Promise<void>;
  direito(modulo: string): Promise<void>;
  combinado(loja: string, forma: string, centesimos: number): Promise<void>;
};

export type Bancada = {
  esquema: string;
  pool: Pool;
  db: any;
  q: Consulta;
  /** A de verdade, na trilha deste esquema. */
  auditoria: AuditoriaService;
  novaEmpresa(lojas?: readonly string[]): Promise<Casa>;
  /** As linhas da trilha de uma empresa com esta ação, da mais antiga à mais nova. */
  trilha(t: string, acao: string): Promise<any[]>;
  /** Segura uma trava noutra conexão até `quantas` desta spec ficarem na fila atrás dela, e só então solta (V72). */
  comTudoNaFila(segurar: (c: PoolClient) => Promise<unknown>, quantas: number, disparar: () => Promise<unknown>[]): Promise<PromiseSettledResult<unknown>[]>;
  /** A vez da empresa, a que `naVezDaEmpresa` pega. */
  vezDaEmpresa(t: string): (c: PoolClient) => Promise<unknown>;
  aplicar(texto: string): Promise<void>;
  fechar(): Promise<void>;
};

/** O que as specs daqui deixam nas tabelas da loja, na ordem em que sai. */
const DA_LOJA = [
  'recebimento_item', 'movimento_estoque', 'recebimento', 'pedido_externo', 'comanda_pagamento', 'comanda_item', 'comanda', 'entitlement', 'fiscal_config', 'integracao',
  'produto_combo_item', 'produto_variacao', 'produto', 'categoria_produto', 'ficha_ingrediente', 'ficha_tecnica', 'item_estoque_unidade', 'item_estoque', 'fornecedor',
  'edge_status', 'equipamento', 'aparelho', 'colaborador', 'perfil_acesso', 'funcao', 'unidade',
];

/** O que se põe numa empresa que já existe, por esta conexão. */
export function aCasa(q: Consulta, t: string, lojas: string[]): Casa {
  const da = (linha: Record<string, unknown>) => ({ tenant_id: t, ...linha });
  return {
    t, lojas,
    pessoa: async (quem, categoria, { unidade = null, valores = false, pin = false } = {}) => {
      const funcao = await inserir(q, 'funcao', da({ nome: `${categoria} · ${quem}`, categoria }));
      const colaboradorId = await inserir(q, 'colaborador', da({ nome: quem, unidade_id: unidade, vinculo: 'clt', status: 'ativo', funcao_id: funcao }));
      if (pin)
        await q('insert into mister_aprovacao (tenant_id, colaborador_id, pin_hash, frase) values ($1, $2, $3, $4)', [t, colaboradorId, await bcrypt.hash(PIN, 4), cifrar('a frase do teste')]);
      return { tenantId: t, colaboradorId, categoria, nome: quem, permissoes: valores ? { ver_financeiro: true } : {} } as unknown as AuthUser;
    },
    grupo: (n) => inserir(q, 'categoria_produto', da({ nome: n })),
    insumo: async (n, custo, porLoja = {}) => {
      const id = await inserir(q, 'item_estoque', da({ nome: n, custo_medio: custo }));
      for (const [loja, dela] of Object.entries(porLoja)) await inserir(q, 'item_estoque_unidade', da({ item_id: id, unidade_id: loja, custo_medio: dela }));
      return id;
    },
    ficha: async (n, linhas, mais = {}) => {
      const id = await inserir(q, 'ficha_tecnica', da({ nome: n, ...mais }));
      await inserirVarias(q, 'ficha_ingrediente', linhas.map((l, ordem) => da({
        id: randomUUID(), ficha_id: id, item_id: l.item ?? null, sub_ficha_id: l.sub ?? null, insumo_nome: l.nome, quantidade: l.quantidade ?? 1, custo_unitario: l.custo ?? 0,
        fator_correcao: l.fator ?? 1, somente_delivery: l.so === 'delivery', somente_balcao: l.so === 'balcao', ordem,
      })));
      return id;
    },
    prato: ({ nome: n, grupo = null, ficha = null, item = null, venda, cardapio = null, ifood = null, na99 = null, mais = {} }) =>
      inserir(q, 'produto', da({
        nome: n, categoria_id: grupo, ficha_id: ficha, item_id: item, preco_venda: venda, preco_cardapio: cardapio, no_ifood: ifood !== null, preco_ifood: ifood,
        na_99: na99 !== null, preco_99: na99, ...mais,
      })),
    venda: async (loja, dia, itens, { canal, tipo = 'entrega', forma = 'credito', pix = false, status = 'concluido', comanda = 'fechada' } = {}) => {
      const total = itens.reduce((n, i) => n + i.quantidade * i.preco, 0).toFixed(2);
      const quando = aoMeioDia(dia);
      const id = await inserir(q, 'comanda', da({ unidade_id: loja, status: comanda, total, forma: pix ? null : forma, aberta_em: quando, fechada_em: quando }));
      await inserirVarias(q, 'comanda_item', itens.map((i) => da({
        id: randomUUID(), comanda_id: id, produto_id: i.prato, variacao_id: i.variacao ?? null, descricao: 'item do teste', quantidade: i.quantidade, preco_unitario: i.preco,
      })));
      if (canal)
        await inserir(q, 'pedido_externo', da({
          unidade_id: loja, canal, tipo, status, total, criado_em: quando, comanda_id: id, external_id: randomUUID(), pago: pix, status_pagamento: pix ? 'aprovado' : 'na_entrega',
          gateway_provider: pix ? 'mercadopago' : null, gateway_payment_id: pix ? 'pagamento-do-teste' : null,
        }));
      return id;
    },
    troca: async (produto, dia, de, para, { canal = 'regem', variacao } = {}) => {
      const detalhe = { nome: 'prato do teste', canal, de: de === null ? null : de.toFixed(2), para: para === null ? null : para.toFixed(2), ...(variacao ? { variacaoId: variacao } : {}) };
      await inserir(q, 'audit_log', da({ tipo: 'cadastro', acao: 'mudou_preco_do_canal', entidade_tipo: 'produto', entidade_id: produto, detalhe, created_at: aoMeioDia(dia) }));
    },
    direito: async (modulo) => void (await inserir(q, 'entitlement', da({ modulo, ativo: true }))),
    combinado: async (loja, forma, centesimos) =>
      void (await inserir(q, 'taxa_combinada', da({ unidade_id: loja, forma, quem_cobra: 'Maquininha do teste', taxa_centesimos: centesimos, prazo_dias: 1, vale_desde: '2026-01-01' }))),
  };
}

/**
 * O Postgres da frente, na nuvem, com a chave ligada e o relógio do JavaScript no "hoje" do desenho (o do banco é sempre o de verdade).
 * `migrations`: outras só da nuvem, inteiras, que entram antes das daqui. `textos`: o que mais entrar depois delas.
 */
export async function abrirABancada(
  nome: string,
  { agora = aoMeioDia(HOJE_DO_DESENHO), migrations = [], textos = [] }: { agora?: string | null; migrations?: readonly string[]; textos?: readonly string[] } = {},
): Promise<Bancada> {
  const antes = CHAVES_DO_AMBIENTE.map((k) => [k, process.env[k]] as const);
  for (const k of CHAVES_DO_AMBIENTE) delete process.env[k];
  process.env.LUCRO_DO_PRATO = '1';
  process.env.SEGREDOS_CHAVE = randomBytes(32).toString('base64');
  if (agora) jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: new Date(agora) });
  const esquema = `teste_${nome}_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const admin = new Pool({ connectionString: URL_PG, max: 1 });
  const pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${esquema},public`, application_name: esquema, max: 12 });
  const q: Consulta = async (texto, valores = []) => (await pool.query(texto, valores)).rows;
  const db = drizzle(pool, { schema }) as any;
  const empresas: string[] = [];
  const aplicar = (texto: string): Promise<void> => aplicarNoEsquema(pool, texto);
  const fechar = async (): Promise<void> => {
    if (agora) jest.useRealTimers();
    for (const [k, v] of antes)
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    await admin.query(apagarEsquemaDeTeste(esquema)).catch(() => undefined);
    for (const tabela of empresas.length ? [...DA_LOJA, 'empresa'] : [])
      await admin.query(`delete from ${tabela} where ${tabela === 'empresa' ? 'id' : 'tenant_id'} = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await pool.end();
    await admin.end();
  };

  const novaEmpresa: Bancada['novaEmpresa'] = async (nomes = ['Loja Centro']) => {
    const t = randomUUID();
    empresas.push(t);
    await inserir(q, 'empresa', { id: t, nome: 'Rede de Teste' });
    const lojas: string[] = [];
    for (const nomeDaLoja of nomes) lojas.push(await inserir(q, 'unidade', { tenant_id: t, nome: nomeDaLoja }));
    return aCasa(q, t, lojas);
  };

  try {
    await admin.query(`create schema ${esquema}`);
    // A trilha e a cabeça dela num esquema só do teste: a de verdade não se apaga.
    await aplicar(['audit_log', 'audit_cadeia_cabeca'].map((x) => `create table if not exists ${esquema}.${x} (like public.${x} including defaults including indexes);`).join('\n'));
    for (const texto of [...migrations.map(migration), ...textos]) await aplicar(comEsperaCurta(texto));
    for (const texto of tabelasDoLucro()) await aplicar(texto);
  } catch (e) {
    await fechar();
    throw e;
  }

  return {
    esquema, pool, db, q, auditoria: new AuditoriaService(db), novaEmpresa, aplicar, fechar,
    trilha: (t, acao) => q('select actor_id, entidade_id, detalhe from audit_log where tenant_id = $1 and acao = $2 order by created_at, seq', [t, acao]),
    vezDaEmpresa: (t) => (c) => c.query('select pg_advisory_xact_lock(hashtext($1), 0)', [`lucro-do-prato:${t}`]),
    comTudoNaFila: async (segurar, quantas, disparar) => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        await segurar(c);
        const { pid } = (await c.query('select pg_backend_pid() as pid')).rows[0];
        const todas = Promise.allSettled(disparar());
        for (let vez = 0; ; vez++) {
          // A fila pode ter fila: quem espera por quem já está na fila também conta.
          const [{ n }] = await q(
            `with recursive presos as (
               select pid from pg_stat_activity where application_name = $2 and $1 = any(pg_blocking_pids(pid))
               union select a.pid from pg_stat_activity a join presos p on p.pid = any(pg_blocking_pids(a.pid)) where a.application_name = $2)
             select count(*)::int as n from presos`,
            [pid, esquema],
          );
          if (n >= quantas) break;
          if (vez > 400) throw new Error(`só ${n} na fila`);
          await new Promise((ok) => setTimeout(ok, 25));
        }
        await c.query('commit');
        return await todas;
      } finally {
        await c.query('rollback').catch(() => undefined);
        c.release();
      }
    },
  };
}

/** Os serviços da frente montados como o módulo os monta. `naLoja`: os produtos mandados à loja na hora. */
export function servicosDo(b: Pick<Bancada, 'db' | 'auditoria'>) {
  const naLoja: string[][] = [];
  const produto = new ProdutoService(b.db, b.auditoria, { flashProdutos: (ids: string[]) => void naLoja.push(ids) } as any, {} as any);
  const quadro = new QuadroDoLucroService(b.db, new TaxasService(b.db, b.auditoria));
  const pin = new LucroPinService(b.db, b.auditoria);
  const preco = new LucroPrecoService(b.db, quadro, produto, pin);
  const reajuste = new LucroReajusteService(b.db, quadro);
  const custos = new CustoQueMudouService(b.db, quadro, b.auditoria);
  return {
    naLoja, produto, quadro, pin, preco, reajuste, ajustes: new LucroAjustesService(b.db, b.auditoria), tela: new LucroDoPratoService(b.db, quadro, preco, b.auditoria, reajuste),
    custos, paraAvisar: new LucroParaAvisarService(b.db, custos, quadro),
  };
}
/** O motivo e os detalhes de uma recusa; quem não recusou reprova. */
export async function recusado(p: Promise<unknown>): Promise<{ code: string; status: number; message: string; details?: any }> {
  const e: any = await p.then((v) => Object.assign(new Error('não recusou'), { v }), (x) => x);
  if (typeof e?.getResponse !== 'function') throw e;
  return { status: e.getStatus(), ...e.getResponse() };
}
/** Para as respostas dos roteiros de tela: o corpo inteiro com que uma falha sai pela porta, com a situação dela. */
export function pelaPorta(e: unknown): { status: number; corpo: any } {
  const saiu = { status: 0, corpo: null as any };
  const res = { headersSent: false, status: (s: number) => ((saiu.status = s), res), json: (c: any) => ((saiu.corpo = c), res), setHeader: () => undefined };
  const host: any = { getType: () => 'http', switchToHttp: () => ({ getRequest: () => ({ requestId: 'pedido-do-teste', url: '/x', method: 'POST' }), getResponse: () => res }) };
  new TelemetriaExceptionFilter().catch(e, host);
  return saiu;
}
/** O mesmo para uma recusa; quem não recusou, ou quebrou por dentro, reprova. */
export async function recusaPelaPorta(p: Promise<unknown>): Promise<{ status: number; corpo: any }> {
  const e: any = await p.then(() => null, (x) => x);
  if (typeof e?.getResponse !== 'function') throw e ?? new Error('não recusou');
  return pelaPorta(e);
}

// ─── O desenho dentro do banco ───────────────────────────────────────────────

/** A receita dos pratos que o desenho abre, em reais; os outros têm um insumo só. O músculo está sem custo. */
export const RECEITAS: Record<string, [insumo: string, custo: number][]> = {
  exec: [['Carne', 12.21], ['Arroz, feijão e salada', 5.69]],
  escond: [['Carne-seca', 11.1], ['Mandioca e queijo', 10.4]],
  caldo: [['Músculo', 0], ['Legumes', 2]],
};
const CANAL_DO_LUGAR: Record<Lugar, Venda> = {
  balcao: { forma: 'Crédito' }, cardapio: { canal: 'cardapio', pix: true }, ifood: { canal: 'ifood', forma: 'online' }, '99food': { canal: '99food', forma: 'online' },
};

export type Desenho = {
  casa: Casa;
  t: string;
  loja: string;
  /** O id no banco de cada prato do desenho, e o caminho de volta. */
  id: Record<string, string>;
  doDesenho: Map<string, string>;
  /** O insumo e a ficha pelo nome. */
  insumo: Record<string, string>;
  ficha: Record<string, string>;
};

/** A loja do desenho: os 11 pratos com a ficha, as taxas dela, as vendas dos 30 dias em dois dias, e a data da última subida de cada um. */
export async function semearODesenho(b: Bancada, nomes: readonly string[] = ['Loja Centro']): Promise<Desenho> {
  const casa = await b.novaEmpresa(nomes);
  const { t, lojas: [loja] } = casa;
  await casa.direito('ifood_pelo_orzuni');
  await casa.direito('precos_na_99');
  await inserir(b.q, 'catalogo_taxas', { tenant_id: t, unidade_id: loja, taxas: TAXAS_DO_DESENHO });
  await casa.combinado(loja, 'credito', 290);
  await casa.combinado(loja, 'pix_cardapio', 100);
  const grupos = new Map<string, string>();
  const [id, insumo, ficha]: Record<string, string>[] = [{}, {}, {}];
  for (const p of PRATOS_DO_DESENHO) {
    if (!grupos.has(p.grupo)) grupos.set(p.grupo, await casa.grupo(p.grupo));
    const receita = RECEITAS[p.id] ?? [[`Insumo: ${p.nome}`, p.custo!.ficha / 100]];
    const linhas: LinhaDaFicha[] = [];
    for (const [nome, custo] of receita) linhas.push({ nome, item: (insumo[nome] = await casa.insumo(nome, custo)) });
    const embalagem = (p.custo?.embalagem ?? 110) / 100;
    if (embalagem) linhas.push({ nome: 'Embalagem', item: await casa.insumo(`Embalagem: ${p.nome}`, embalagem), so: 'delivery' });
    ficha[p.id] = await casa.ficha(p.nome, linhas);
    const emReais = (l: Lugar) => (p.precos[l] === null ? null : p.precos[l]! / 100);
    id[p.id] = await casa.prato({
      nome: p.nome, grupo: grupos.get(p.grupo), ficha: ficha[p.id], venda: emReais('balcao')!, ifood: emReais('ifood'), na99: emReais('99food'), mais: { created_at: aoMeioDia('2025-06-01'), codigo: `D-${p.id}` },
    });
    await casa.troca(id[p.id], p.subiu, emReais('balcao')! - 1, emReais('balcao'));
  }
  // Metade no primeiro dia do período e metade hoje: os dois contam. A véspera do período, não.
  for (const lugar of LUGARES) {
    const vendidos = (parte: (n: number) => number): ItemVendido[] =>
      PRATOS_DO_DESENHO.filter((p) => parte(p.vendeu[lugar]) > 0).map((p) => ({ prato: id[p.id], quantidade: parte(p.vendeu[lugar]), preco: p.precos[lugar]! / 100 }));
    await casa.venda(loja, PRIMEIRO_DIA, vendidos((n) => Math.floor(n / 2)), CANAL_DO_LUGAR[lugar]);
    await casa.venda(loja, HOJE_DO_DESENHO, vendidos((n) => n - Math.floor(n / 2)), CANAL_DO_LUGAR[lugar]);
    await casa.venda(loja, VESPERA, vendidos((n) => n), CANAL_DO_LUGAR[lugar]);
  }
  return { casa, t, loja, id, doDesenho: new Map(Object.entries(id).map(([d, uuid]) => [uuid, d])), insumo, ficha };
}
/** O primeiro dos 30 dias que terminam em 05/01/2027, e o dia de antes dele. */
export const PRIMEIRO_DIA = '2026-12-07';
export const VESPERA = '2026-12-06';

/** Uma nota de compra entra, e o custo médio de cada insumo passa a ser o dito: o da empresa ou, com `naLoja`, o desta loja. */
export async function chegouANota(b: Pick<Bancada, 'q'>, t: string, loja: string, dia: string, itens: Record<string, number>, naLoja = false): Promise<void> {
  await receberNota(b.q, t, loja, { fornecedor: null, dia, itens: Object.entries(itens).map(([item, custo]) => ({ item, quantidade: 10, custo })) });
  for (const [item, custo] of Object.entries(itens))
    if (naLoja) await b.q('update item_estoque_unidade set custo_medio = $3 where item_id = $1 and unidade_id = $2', [item, loja, custo]);
    else await b.q('update item_estoque set custo_medio = $2 where id = $1', [item, custo]);
}
/** A loja do desenho antes das duas notas dele: a carne e a carne-seca no preço velho, e o custo de cada prato já olhado uma vez. */
export async function semearAntesDasNotas(b: Bancada, nomes?: readonly string[]): Promise<Desenho> {
  const d = await semearODesenho(b, nomes);
  await chegouANota(b, d.t, d.loja, '2026-12-04', { [d.insumo['Carne-seca']]: 10 });
  await chegouANota(b, d.t, d.loja, '2026-12-15', { [d.insumo.Carne]: 10.71 });
  const naoLidas = await servicosDo(b).custos.conferir([d.t], new Date(aoMeioDia('2026-12-16')));
  const [{ n }] = await b.q('select count(*)::int as n from lucro_custo_mudou where tenant_id = $1', [d.t]);
  if (naoLidas.length || n) throw new Error('a primeira olhada só guarda o custo, e não diz que algum mudou');
  return d;
}
