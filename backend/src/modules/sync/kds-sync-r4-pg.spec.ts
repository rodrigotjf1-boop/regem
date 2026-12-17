import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { SyncService } from './sync.service';
import { alteracaoNaoVista } from '../producao-pedido/producao-pedido.service';
import { vistoCobreCancelado } from '../../common/visto-do-kds';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO KDS, RODADA 4 — as DUAS pontas do sync juntas (V60, V66, V139): a nuvem é o banco do teste (o envio pelo
// SyncService de verdade) e o servidor da loja é um esquema à parte, gravado pelo SQL que o sync-daemon monta
// (`condicaoSobrescrever` lida do texto do daemon + `edge/mescla-do-kds.mjs` com as colunas daqui, como o `upsertLote`). Cada caso
// troca as cópias nas DUAS ordens e confere que as pontas terminam IGUAIS:
//  • KDS-R4-02: o Visto dado depois na cópia desconectada (ainda "recebido") não devolve a "recebido" o cartão que a Chapa já
//    pôs em preparo; o começo do preparo fica o primeiro; a passagem normal (a próxima estação começa "recebido") segue;
//  • KDS-R1-02: o Visto da alteração das 21h14 dado às 21h19 (loja sem conexão) não cobre a alteração NEM o cancelamento das
//    21h17 da nuvem; o "Ciente" do cancelamento cobre;
//  • KDS-R4-03: a loja tira um item e a nuvem o outro — o cartão é cancelado UMA vez nas duas pontas, com o cabeçalho e os itens
//    em envios diferentes e repetidos; o cartão cujo item NOVO ainda não chegou espera.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('kds-sync-r4-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const EDGE = join(__dirname, '..', '..', '..', 'edge');

function condicaoDoDaemon(): (tabela: string, cols: Set<string>) => string {
  const fonte = readFileSync(join(EDGE, 'sync-daemon.mjs'), 'utf8').replace(/\r\n/g, '\n');
  const i = fonte.indexOf('function condicaoSobrescrever(');
  const funcao = fonte.slice(i, fonte.indexOf('\n}\n', i) + 3);
  const q = fonte.match(/^const q = .*$/m)?.[0];
  const terminais = fonte.match(/^const ESTADOS_TERMINAIS = .*$/m)?.[0];
  if (!q || !terminais) throw new Error('sync-daemon.mjs mudou: q / ESTADOS_TERMINAIS não encontrados');
  return new Function(`${q}\n${terminais}\n${funcao}\nreturn condicaoSobrescrever;`)();
}
function carregarMjs(arquivo: string): Record<string, any> {
  const fonte = readFileSync(join(EDGE, arquivo), 'utf8');
  const nomes = [...fonte.matchAll(/^export (?:const|async function|function) (\w+)/gm)].map((m) => m[1]);
  const corpo = fonte.replace(/^export (const|async function|function) /gm, '$1 ') + `\nreturn { ${nomes.join(', ')} };`;
  return new Function(corpo)();
}

descrever('KDS rodada 4 — nuvem e servidor da loja convergem (push e pull juntos)', () => {
  let nuvem: Pool;
  let loja: Pool;
  let svc: SyncService;
  let mescla: Record<string, any>;
  let condicao: (tabela: string, cols: Set<string>) => string;
  const avisos: any[] = [];
  const esquema = `teste_kds_sync_r4_${Date.now()}`;
  const T = randomUUID();
  const SERVIDOR = randomUUID();
  const CHAPA = randomUUID();
  const MONT = randomUUID();
  const qn = (s: string, p: any[] = []) => nuvem.query(s, p).then((r) => r.rows);
  const ql = (s: string, p: any[] = []) => loja.query(s, p).then((r) => r.rows);
  const json = (v: unknown) => (v !== null && typeof v === 'object' && !(v instanceof Date) ? JSON.stringify(v) : v);
  // As colunas da loja (o daemon grava só as colunas da tabela local — `colunas(tabela)`).
  const COLS: Record<string, string[]> = {
    producao_pedido: [
      'id', 'tenant_id', 'destino_tipo', 'status', 'destino_equipamento_id', 'estacoes', 'obs', 'alterado_em', 'visto_em', 'visto_por', 'visto_evento',
      'visto_revisao', 'iniciado_em', 'cancelado_em', 'tempo_preparo_min', 'updated_at',
    ],
    producao_pedido_item: ['id', 'tenant_id', 'pedido_id', 'comanda_item_id', 'descricao', 'quantidade', 'status', 'mudou_em', 'updated_at'],
  };

  async function comSessaoDoSync(texto: string, params: any[]) {
    const c = await nuvem.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('regem.sync','on',true)`);
      await c.query(texto, params);
      await c.query('commit');
    } catch (e) {
      await c.query('rollback').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }
  const naNuvem = (tabela: string, id: string, campos: Record<string, unknown>) => {
    const ks = Object.keys(campos);
    return comSessaoDoSync(`update ${tabela} set ${ks.map((k, i) => `${k} = $${i + 2}`).join(', ')} where id = $1`, [id, ...ks.map((k) => json(campos[k]))]);
  };
  const naLoja = (tabela: string, id: string, campos: Record<string, unknown>) => {
    const ks = Object.keys(campos);
    return ql(`update ${tabela} set ${ks.map((k, i) => `${k} = $${i + 2}`).join(', ')} where id = $1`, [id, ...ks.map((k) => json(campos[k]))]);
  };
  // O PULL como o daemon monta (`upsertLote`): um insert de várias linhas com o valor de cada coluna (`valorDaNuvem` →
  // `valorMescladoDoKds` com as colunas daqui) e a condição; depois a mescla à parte e o cancelamento do cartão sem item vivo.
  async function descer(tabela: string, ids: string[]) {
    const cols = COLS[tabela];
    const locais = new Set(cols);
    const rows = (await qn(`select ${cols.join(', ')} from ${tabela} where id = any($1::uuid[]) order by id`, [ids])).map((r) => JSON.parse(JSON.stringify(r)));
    if (!rows.length) return;
    const set = cols.filter((k) => k !== 'id').map((k) => `"${k}" = ${mescla.valorMescladoDoKds(tabela, k, locais) ?? `excluded."${k}"`}`);
    const vals: unknown[] = [];
    const tuplas = rows.map((r) => `(${cols.map((k) => (vals.push(json(r[k])), `$${vals.length}`)).join(',')})`);
    await ql(
      `insert into ${tabela} (${cols.map((k) => `"${k}"`).join(',')}) values ${tuplas.join(',')}
       on conflict (id) do update set ${set.join(', ')}${condicao(tabela, locais)}`,
      vals,
    );
    const extra = mescla.sqlMesclaDoKds(tabela, rows, locais);
    if (extra) await ql(extra.text, extra.values);
    // (`?.`: a prova no código antigo roda esta spec com a mescla de antes, que não tinha o cancelamento)
    const cancelar = mescla.sqlCancelarCartoesSemItens?.(rows.map((r: any) => (tabela === 'producao_pedido' ? r.id : r.pedido_id)));
    if (cancelar) await ql(cancelar.text, cancelar.values);
  }
  // O PUSH: a cópia da loja (`select *` da tabela daqui) sobe num lote só, pelo SyncService.
  async function subir(tabela: string, ids: string[]) {
    const linhas = (await ql(`select * from ${tabela} where id = any($1::uuid[]) order by id`, [ids])).map((r) => JSON.parse(JSON.stringify(r)));
    await svc.push({ tenantId: T, unidadeId: null, equipamentoId: SERVIDOR, token: 'tok' } as any, [{ tabela, linhas } as any]);
  }
  const ler = async (p: Pool, ids: string[]) =>
    (
      await p.query(
        `select id, status, destino_equipamento_id, jsonb_array_length(estacoes) as passagens, obs, visto_por, visto_evento,
                to_char(alterado_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as alterado_em,
                to_char(visto_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as visto_em,
                to_char(visto_revisao at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as visto_revisao,
                to_char(iniciado_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as iniciado_em,
                to_char(cancelado_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as cancelado_em
           from producao_pedido where id = any($1::uuid[]) order by id`,
        [ids],
      )
    ).rows.map((r) => JSON.parse(JSON.stringify(r)));
  const comoCartao = (l: any) => ({ alteradoEm: l.alterado_em, vistoEm: l.visto_em, vistoEvento: l.visto_evento, vistoRevisao: l.visto_revisao, canceladoEm: l.cancelado_em });
  // As 4 trocas (2 ciclos) na ordem pedida.
  async function trocar(ordem: 'push primeiro' | 'pull primeiro', tabelas: string[], ids: Record<string, string[]>) {
    for (let i = 0; i < 2; i++) {
      if (ordem === 'push primeiro') {
        for (const t of tabelas) await subir(t, ids[t]);
        for (const t of tabelas) await descer(t, ids[t]);
      } else {
        for (const t of tabelas) await descer(t, ids[t]);
        for (const t of tabelas) await subir(t, ids[t]);
      }
    }
  }

  beforeAll(async () => {
    nuvem = new Pool({ connectionString: URL_PG, max: 3 });
    loja = new Pool({ connectionString: URL_PG, max: 3, options: `-c search_path=${esquema}` });
    svc = new SyncService(drizzle(nuvem, { schema }) as any, { emit: (nome: string, p: any) => (avisos.push({ nome, ...p }), true) } as any);
    mescla = carregarMjs('mescla-do-kds.mjs');
    condicao = condicaoDoDaemon();
    await qn(`insert into empresa (id, nome) values ($1, 'teste kds sync r4')`, [T]);
    await qn(`insert into equipamento (id, tenant_id, tipo, nome, token) values ($1,$2,'servidor_local','Servidor',$3)`, [SERVIDOR, T, 'tok-' + SERVIDOR]);
    for (const [id, nome] of [[CHAPA, 'Chapa'], [MONT, 'Montagem']])
      await qn(`insert into equipamento (id, tenant_id, tipo, nome, token, ativo) values ($1,$2,'kds',$3,$4,true)`, [id, T, nome, 'tok-' + id]);
    await qn(`create schema ${esquema}`);
    await ql(`create table producao_pedido (id uuid primary key, tenant_id uuid, unidade_id uuid, setor_id uuid, destino_tipo text,
                status text, destino_equipamento_id uuid,
                estacoes jsonb default '[]', obs text, alterado_em timestamptz, visto_em timestamptz, visto_por text, visto_evento text,
                visto_revisao timestamptz, iniciado_em timestamptz, cancelado_em timestamptz, tempo_preparo_min integer,
                criado_em timestamptz default now(), updated_at timestamptz)`);
    await ql(`create table producao_pedido_item (id uuid primary key, tenant_id uuid, pedido_id uuid references producao_pedido(id),
                comanda_item_id uuid, descricao text, quantidade numeric, status text, mudou_em timestamptz, updated_at timestamptz)`);
  });
  afterAll(async () => {
    if (!nuvem) return;
    await qn('delete from sync_push_lock where equipamento_id = $1', [SERVIDOR]).catch(() => undefined);
    await qn('delete from producao_pedido_item where tenant_id = $1', [T]).catch(() => undefined);
    await qn('delete from producao_pedido where tenant_id = $1', [T]).catch(() => undefined);
    await qn('delete from equipamento where tenant_id = $1', [T]).catch(() => undefined);
    await qn('delete from empresa where id = $1', [T]).catch(() => undefined);
    await qn(apagarEsquemaDeTeste(esquema)).catch(() => undefined);
    await loja.end();
    await nuvem.end();
  });

  // Um cartão na Chapa, igual nas duas pontas (como depois de um sync em dia), com os itens dados.
  async function cartaoNaChapa(campos: Record<string, unknown>, itens: string[] = []): Promise<{ id: string; itens: string[] }> {
    const id = randomUUID();
    const base = { status: 'recebido', estacoes: [], updated_at: '2026-11-29T10:00:00Z', ...campos };
    const ks = Object.keys(base);
    await comSessaoDoSync(
      `insert into producao_pedido (id, tenant_id, destino_tipo, origem, destino_equipamento_id, ${ks.join(', ')})
       values ($1, $2, 'kds', 'balcao', $3, ${ks.map((_, i) => `$${i + 4}`).join(', ')})`,
      [id, T, CHAPA, ...ks.map((k) => json((base as any)[k]))],
    );
    const ids: string[] = [];
    for (const nome of itens) {
      const it = randomUUID();
      ids.push(it);
      await comSessaoDoSync(
        `insert into producao_pedido_item (id, tenant_id, pedido_id, comanda_item_id, descricao, quantidade, status, updated_at)
         values ($1, $2, $3, $4, $5, 1, 'ok', '2026-11-29T10:00:00Z')`,
        [it, T, id, randomUUID(), nome],
      );
    }
    await descer('producao_pedido', [id]);
    if (ids.length) await descer('producao_pedido_item', ids);
    return { id, itens: ids };
  }

  // ── KDS-R4-02 ──
  for (const ordem of ['push primeiro', 'pull primeiro'] as const) {
    it(`KDS-R4-02 (${ordem}): o Visto da cópia desconectada não devolve a "recebido" o cartão em preparo; o começo fica o primeiro`, async () => {
      const ALT = '2026-11-29T10:00:00.000Z';
      const { id } = await cartaoNaChapa({ obs: 'ALTERADO', alterado_em: ALT });
      // a Chapa (na nuvem) dá o Visto da alteração às 10h01 e inicia o preparo às 10h02
      await naNuvem('producao_pedido', id, {
        visto_em: '2026-11-29T10:01:00Z', visto_por: 'Bia', visto_evento: 'alteracao', visto_revisao: ALT,
        status: 'preparo', iniciado_em: '2026-11-29T10:02:00Z', updated_at: '2026-11-29T10:02:00Z',
      });
      // a cópia desconectada (na loja, ainda "recebido") só dá o Visto da MESMA alteração às 10h03
      await naLoja('producao_pedido', id, {
        visto_em: '2026-11-29T10:03:00Z', visto_por: 'Ana', visto_evento: 'alteracao', visto_revisao: ALT, updated_at: '2026-11-29T10:03:00Z',
      });
      await trocar(ordem, ['producao_pedido'], { producao_pedido: [id] });
      const [n] = await ler(nuvem, [id]);
      const [l] = await ler(loja, [id]);
      expect(n).toMatchObject({ status: 'preparo', iniciado_em: '2026-11-29T10:02:00.000Z', visto_por: 'Ana', visto_evento: 'alteracao', visto_revisao: ALT });
      expect(alteracaoNaoVista(comoCartao(n))).toBe(false);
      expect(l).toEqual(n);
    });
  }

  it('KDS-R4-02: as duas pontas iniciam o preparo — o começo é o PRIMEIRO; a passagem à próxima estação começa "recebido"', async () => {
    const { id } = await cartaoNaChapa({});
    await naNuvem('producao_pedido', id, { status: 'preparo', iniciado_em: '2026-11-29T10:02:00Z', updated_at: '2026-11-29T10:02:00Z' });
    await naLoja('producao_pedido', id, { status: 'preparo', iniciado_em: '2026-11-29T10:04:00Z', updated_at: '2026-11-29T10:04:00Z' });
    await trocar('push primeiro', ['producao_pedido'], { producao_pedido: [id] });
    const [n] = await ler(nuvem, [id]);
    expect(n).toMatchObject({ status: 'preparo', iniciado_em: '2026-11-29T10:02:00.000Z' });
    expect(await ler(loja, [id])).toEqual([n]);
    // a Chapa (na loja) termina e o cartão passa à Montagem, "recebido"; a nuvem dá um Visto na cópia em preparo depois
    await naLoja('producao_pedido', id, {
      status: 'recebido', destino_equipamento_id: MONT, estacoes: [{ kds: CHAPA, pronto: '2026-11-29T10:05:00.000Z' }], updated_at: '2026-11-29T10:05:00Z',
    });
    await naNuvem('producao_pedido', id, { visto_em: '2026-11-29T10:06:00Z', visto_por: 'Bia', updated_at: '2026-11-29T10:06:00Z' });
    await trocar('pull primeiro', ['producao_pedido'], { producao_pedido: [id] });
    const [n2] = await ler(nuvem, [id]);
    expect(n2).toMatchObject({ status: 'recebido', destino_equipamento_id: MONT, passagens: 1, iniciado_em: '2026-11-29T10:02:00.000Z' });
    expect(await ler(loja, [id])).toEqual([n2]);
  });

  // ── KDS-R4-05 ──
  for (const ordem of ['push primeiro', 'pull primeiro'] as const) {
    it(`KDS-R4-05 (${ordem}): o prazo que a alteração da nuvem recalculou fica, mesmo com a cópia da loja vencendo a linha`, async () => {
      const { id } = await cartaoNaChapa({ tempo_preparo_min: 5 });
      // a nuvem acrescenta o prato de 25 min (10h02); a loja inicia o preparo (10h03, mais adiantada e mais nova)
      await naNuvem('producao_pedido', id, { obs: 'ALTERADO', alterado_em: '2026-11-29T10:02:00Z', tempo_preparo_min: 25, updated_at: '2026-11-29T10:02:00Z' });
      await naLoja('producao_pedido', id, { status: 'preparo', iniciado_em: '2026-11-29T10:03:00Z', updated_at: '2026-11-29T10:03:00Z' });
      await trocar(ordem, ['producao_pedido'], { producao_pedido: [id] });
      const prazo = async (p: Pool) => (await p.query('select status, tempo_preparo_min from producao_pedido where id = $1', [id])).rows[0];
      expect(await prazo(nuvem)).toEqual({ status: 'preparo', tempo_preparo_min: 25 });
      expect(await prazo(loja)).toEqual({ status: 'preparo', tempo_preparo_min: 25 });
    });
  }

  // ── KDS-R1-02 ──
  for (const ordem of ['push primeiro', 'pull primeiro'] as const) {
    it(`KDS-R1-02 (${ordem}): o Visto das 21h19 da alteração das 21h14 não cobre a alteração NOVA das 21h17 da nuvem`, async () => {
      const { id } = await cartaoNaChapa({ status: 'preparo' });
      // a loja sem conexão: alteração das 21h14, Ana vê às 21h19
      await naLoja('producao_pedido', id, {
        obs: 'ALTERADO', alterado_em: '2026-11-29T21:14:00Z', visto_em: '2026-11-29T21:19:00Z', visto_por: 'Ana',
        visto_evento: 'alteracao', visto_revisao: '2026-11-29T21:14:00Z', updated_at: '2026-11-29T21:19:00Z',
      });
      // a nuvem: a alteração das 21h17
      await naNuvem('producao_pedido', id, { obs: 'ALTERADO', alterado_em: '2026-11-29T21:17:00Z', updated_at: '2026-11-29T21:17:00Z' });
      await trocar(ordem, ['producao_pedido'], { producao_pedido: [id] });
      const [n] = await ler(nuvem, [id]);
      const [l] = await ler(loja, [id]);
      expect(n.alterado_em).toBe('2026-11-29T21:17:00.000Z');
      expect(alteracaoNaoVista(comoCartao(n))).toBe(true); // antes: o Visto das 21h19 "cobria" as 21h17
      expect(l).toEqual(n);
    });

    it(`KDS-R1-02 (${ordem}): o Visto da alteração não tira da fila o cancelamento das 21h17; o "Ciente" do cancelado tira`, async () => {
      const { id } = await cartaoNaChapa({ status: 'preparo' });
      await naLoja('producao_pedido', id, {
        obs: 'ALTERADO', alterado_em: '2026-11-29T21:14:00Z', visto_em: '2026-11-29T21:19:00Z', visto_por: 'Ana',
        visto_evento: 'alteracao', visto_revisao: '2026-11-29T21:14:00Z', updated_at: '2026-11-29T21:19:00Z',
      });
      await naNuvem('producao_pedido', id, { status: 'cancelado', cancelado_em: '2026-11-29T21:17:00Z', updated_at: '2026-11-29T21:17:00Z' });
      await trocar(ordem, ['producao_pedido'], { producao_pedido: [id] });
      const [n] = await ler(nuvem, [id]);
      expect(n.status).toBe('cancelado');
      expect(vistoCobreCancelado(comoCartao(n))).toBe(false); // antes: o Visto das 21h19 tirava o cancelado da fila
      expect(await ler(loja, [id])).toEqual([n]);
      // o "Ciente" do cancelado na loja (21h20): sobe e vale nas duas pontas, mesmo com a nuvem mexendo no cartão depois
      await naLoja('producao_pedido', id, { visto_em: '2026-11-29T21:20:00Z', visto_por: 'Ana', visto_evento: 'cancelado', visto_revisao: '2026-11-29T21:17:00Z', updated_at: '2026-11-29T21:20:00Z' });
      await naNuvem('producao_pedido', id, { visto_em: '2026-11-29T21:21:00Z', visto_por: 'Bia', visto_evento: 'alteracao', visto_revisao: '2026-11-29T21:14:00Z', updated_at: '2026-11-29T21:21:00Z' });
      await trocar(ordem, ['producao_pedido'], { producao_pedido: [id] });
      const [n2] = await ler(nuvem, [id]);
      expect(n2).toMatchObject({ visto_evento: 'cancelado', visto_por: 'Ana' });
      expect(vistoCobreCancelado(comoCartao(n2))).toBe(true);
      expect(await ler(loja, [id])).toEqual([n2]);
    });
  }

  // ── KDS-R4-03 ──
  for (const ordem of ['push primeiro', 'pull primeiro'] as const) {
    it(`KDS-R4-03 (${ordem}): a loja tira um item e a nuvem o outro — o cartão é cancelado UMA vez nas duas pontas`, async () => {
      const { id, itens: [a, b] } = await cartaoNaChapa({ status: 'preparo' }, ['Burger', 'Batata']);
      // a loja sem internet tira o 1º (10h01) — a alteração viu um item vivo: só "Alterado"
      await naLoja('producao_pedido_item', a, { status: 'removido', mudou_em: '2026-11-29T10:01:00Z', updated_at: '2026-11-29T10:01:00Z' });
      await naLoja('producao_pedido', id, { obs: 'ALTERADO', alterado_em: '2026-11-29T10:01:00Z', updated_at: '2026-11-29T10:01:00Z' });
      // a nuvem tira o 2º (10h02)
      await naNuvem('producao_pedido_item', b, { status: 'removido', mudou_em: '2026-11-29T10:02:00Z', updated_at: '2026-11-29T10:02:00Z' });
      await naNuvem('producao_pedido', id, { obs: 'ALTERADO', alterado_em: '2026-11-29T10:02:00Z', updated_at: '2026-11-29T10:02:00Z' });
      avisos.length = 0;
      await trocar(ordem, ['producao_pedido', 'producao_pedido_item'], { producao_pedido: [id], producao_pedido_item: [a, b] });
      const [n] = await ler(nuvem, [id]);
      expect(n).toMatchObject({ status: 'cancelado', cancelado_em: '2026-11-29T10:02:00.000Z' });
      expect(await ler(loja, [id])).toEqual([n]);
      // o aviso às telas da nuvem sai no máximo UMA vez (as trocas repetidas não cancelam de novo). Com o envio primeiro, é a
      // mescla daqui que cancela (1 aviso); com o recebimento primeiro, quem cancela é a loja e o cancelado sobe pronto.
      expect(avisos.filter((x) => x.pedidoId === id && x.tipo === 'cancelado')).toHaveLength(ordem === 'push primeiro' ? 1 : 0);
    });
  }

  it('KDS-R4-03: o cabeçalho e os itens em envios diferentes — cancela quando os itens chegam; o item NOVO que ainda não chegou segura', async () => {
    const { id, itens: [a, b] } = await cartaoNaChapa({ status: 'preparo' }, ['Burger', 'Batata']);
    await naLoja('producao_pedido_item', a, { status: 'removido', mudou_em: '2026-11-29T10:01:00Z', updated_at: '2026-11-29T10:01:00Z' });
    await naLoja('producao_pedido', id, { obs: 'ALTERADO', alterado_em: '2026-11-29T10:01:00Z', updated_at: '2026-11-29T10:01:00Z' });
    await naNuvem('producao_pedido_item', b, { status: 'removido', mudou_em: '2026-11-29T10:02:00Z', updated_at: '2026-11-29T10:02:00Z' });
    await naNuvem('producao_pedido', id, { obs: 'ALTERADO', alterado_em: '2026-11-29T10:02:00Z', updated_at: '2026-11-29T10:02:00Z' });
    // só o cabeçalho sobe: a nuvem ainda vê o Burger vivo
    await subir('producao_pedido', [id]);
    expect((await ler(nuvem, [id]))[0].status).toBe('preparo');
    // os itens sobem no envio seguinte (e de novo, repetido): cancelado uma vez
    avisos.length = 0;
    await subir('producao_pedido_item', [a, b]);
    await subir('producao_pedido_item', [a, b]);
    expect((await ler(nuvem, [id]))[0].status).toBe('cancelado');
    expect(avisos.filter((x) => x.pedidoId === id)).toHaveLength(1);

    // O CONTROLE: a nuvem tira o 2º e PÕE um item novo (10h03) no mesmo cartão; à loja desce primeiro o cabeçalho e o item
    // tirado — o novo, na página seguinte. A loja não cancela (as horas da alteração não batem); com o novo, ele segue vivo.
    const c2 = await cartaoNaChapa({ status: 'preparo' }, ['Burger', 'Batata']);
    const [a2, b2] = c2.itens;
    await naLoja('producao_pedido_item', a2, { status: 'removido', mudou_em: '2026-11-29T10:01:00Z', updated_at: '2026-11-29T10:01:00Z' });
    await naLoja('producao_pedido', c2.id, { obs: 'ALTERADO', alterado_em: '2026-11-29T10:01:00Z', updated_at: '2026-11-29T10:01:00Z' });
    await naNuvem('producao_pedido_item', b2, { status: 'removido', mudou_em: '2026-11-29T10:02:00Z', updated_at: '2026-11-29T10:02:00Z' });
    const novo = randomUUID();
    await comSessaoDoSync(
      `insert into producao_pedido_item (id, tenant_id, pedido_id, comanda_item_id, descricao, quantidade, status, mudou_em, updated_at)
       values ($1, $2, $3, $4, 'Salada', 1, 'novo', '2026-11-29T10:03:00Z', '2026-11-29T10:03:00Z')`,
      [novo, T, c2.id, randomUUID()],
    );
    await naNuvem('producao_pedido', c2.id, { obs: 'ALTERADO', alterado_em: '2026-11-29T10:03:00Z', updated_at: '2026-11-29T10:03:00Z' });
    await descer('producao_pedido', [c2.id]);
    await descer('producao_pedido_item', [b2]);
    expect((await ler(loja, [c2.id]))[0].status).toBe('preparo'); // antes de a página com o novo chegar, não cancela
    await descer('producao_pedido_item', [novo]);
    expect((await ler(loja, [c2.id]))[0].status).toBe('preparo');
  });
});
