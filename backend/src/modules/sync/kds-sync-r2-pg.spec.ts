import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { SyncService } from './sync.service';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO KDS, RODADA 2 — o que a cozinha marcou não se perde quando a loja e a nuvem voltam a conversar (V60, V66):
//  • KDS-R2-04: o cartão que passou da Chapa à Montagem sem internet (uma passagem a mais em `estacoes`) não volta à Chapa
//    pela cópia da nuvem com o relógio à frente — a cópia com MAIS passagens vence, nos dois sentidos;
//  • KDS-R1-03: o item tirado do pedido ("removido") não volta a "ok" pela cópia mais nova do outro lado;
//  • KDS-R1-18: o Visto do cancelamento não some pela cópia sem Visto mais nova — o Visto mais novo vence;
//  • KDS-R1-28: dois "Ciente" do mesmo aviso — o PRIMEIRO vence nos dois lados.
// Postgres real: o push (sync.service) e o pull (sync-daemon `condicaoSobrescrever` + `edge/mescla-do-kds.mjs`).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('kds-sync-r2-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

const RAIZ = join(__dirname, '..', '..', '..');
const EDGE = join(RAIZ, 'edge');
const MIN = 60_000;
const agoraMenos = (ms: number) => new Date(Date.now() - ms).toISOString();
const PASSAGEM_CHAPA = [{ kds: '00000000-0000-4000-8000-000000000001', pronto: '2026-11-29T10:00:00.000Z' }];

descrever('KDS — a nuvem recebendo da loja (push)', () => {
  let pool: Pool;
  let svc: SyncService;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  const SERVIDOR = randomUUID();
  const ctx = () => ({ tenantId: T, unidadeId: null, equipamentoId: SERVIDOR, token: 'tok-servidor' });
  const envelhecer = (tabela: string, id: string, ms: number) =>
    q(`begin; select set_config('regem.sync','on',true);
       update ${tabela} set updated_at = now() - interval '${Math.round(ms / 1000)} seconds' where id = '${id}'; commit;`);
  const linhaDe = async (tabela: string, id: string) => JSON.parse(JSON.stringify((await q(`select * from ${tabela} where id = $1`, [id]))[0]));
  const mandar = (tabela: string, linha: any) => svc.push(ctx() as any, [{ tabela, linhas: [linha] } as any]);

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    svc = new SyncService(drizzle(pool, { schema }) as any);
    const tem = (await q(`select to_regclass(current_schema() || '.alerta_kds') is not null as ok`))[0].ok;
    if (!tem) await pool.query(readFileSync(join(RAIZ, '..', 'database', 'migrations', '412_alerta_kds.sql'), 'utf8'));
    await q(`insert into empresa (id, nome) values ($1, 'teste kds sync r2')`, [T]);
    await q(`insert into equipamento (id, tenant_id, tipo, nome, token) values ($1,$2,'servidor_local','Servidor',$3)`, [SERVIDOR, T, 'tok-' + SERVIDOR]);
  });
  afterAll(async () => {
    if (!pool) return;
    await q('delete from sync_push_lock where equipamento_id = $1', [SERVIDOR]).catch(() => undefined);
    await q('delete from producao_pedido_item where tenant_id = $1', [T]).catch(() => undefined);
    await q('delete from producao_pedido where tenant_id = $1', [T]).catch(() => undefined);
    await q('delete from alerta_kds where tenant_id = $1', [T]).catch(() => undefined);
    await q('delete from equipamento where tenant_id = $1', [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  const novoCartao = async (status: string, estacoes: unknown[] = [], extra: Record<string, unknown> = {}) => {
    const id = randomUUID();
    const cols = ['id', 'tenant_id', 'destino_tipo', 'origem', 'status', 'estacoes', ...Object.keys(extra)];
    const vals = [id, T, 'kds', 'balcao', status, JSON.stringify(estacoes), ...Object.values(extra)];
    await q(`insert into producao_pedido (${cols.join(',')}) values (${cols.map((_, i) => `$${i + 1}`).join(',')})`, vals);
    return id;
  };

  it('KDS-R2-04: a Montagem (com a passagem) da loja vence a Chapa da nuvem, mesmo MAIS VELHA', async () => {
    const id = await novoCartao('preparo'); // a nuvem: ainda na Chapa, em preparo, sem passagem — e a data mais nova
    await envelhecer('producao_pedido', id, 1 * MIN);
    const l = await linhaDe('producao_pedido', id);
    await mandar('producao_pedido', { ...l, status: 'recebido', estacoes: PASSAGEM_CHAPA, updated_at: agoraMenos(2 * MIN) });
    const r = (await q('select status, estacoes from producao_pedido where id = $1', [id]))[0];
    expect(r.status).toBe('recebido');
    expect(r.estacoes).toHaveLength(1);
  });

  it('KDS-R2-04: a cópia da loja com MENOS passagens não desfaz a passagem daqui, mesmo mais nova', async () => {
    const id = await novoCartao('recebido', PASSAGEM_CHAPA);
    await envelhecer('producao_pedido', id, 2 * MIN);
    const l = await linhaDe('producao_pedido', id);
    await mandar('producao_pedido', { ...l, status: 'preparo', estacoes: [], updated_at: new Date().toISOString() });
    const r = (await q('select status, estacoes from producao_pedido where id = $1', [id]))[0];
    expect(r.status).toBe('recebido');
    expect(r.estacoes).toHaveLength(1);
  });

  it('KDS-R2-04: mesmo número de passagens → a data de sempre; o cancelado da loja entra mesmo com menos passagens', async () => {
    const id = await novoCartao('recebido');
    await envelhecer('producao_pedido', id, 2 * MIN);
    await mandar('producao_pedido', { ...(await linhaDe('producao_pedido', id)), status: 'preparo', updated_at: new Date().toISOString() });
    expect((await q('select status from producao_pedido where id = $1', [id]))[0].status).toBe('preparo');
    const id2 = await novoCartao('recebido', PASSAGEM_CHAPA);
    await envelhecer('producao_pedido', id2, 2 * MIN);
    await mandar('producao_pedido', { ...(await linhaDe('producao_pedido', id2)), status: 'cancelado', estacoes: [], updated_at: new Date().toISOString() });
    expect((await q('select status from producao_pedido where id = $1', [id2]))[0].status).toBe('cancelado');
  });

  // Os casos que o relatório pediu e faltavam: as marcas IGUAIS e a cadeia de três estações; e o empate total.
  const MARCA = '2026-11-29T10:05:00.000Z';
  const marcar = (id: string, iso: string) =>
    q(`begin; select set_config('regem.sync','on',true); update producao_pedido set updated_at = '${iso}' where id = '${id}'; commit;`);
  const PASSAGENS_2 = [...PASSAGEM_CHAPA, { kds: '00000000-0000-4000-8000-000000000002', pronto: '2026-11-29T10:03:00.000Z' }];

  it('KDS-R2-04: marcas IGUAIS — a cópia da loja com a passagem vence a da nuvem sem ela', async () => {
    const id = await novoCartao('preparo');
    await marcar(id, MARCA);
    await mandar('producao_pedido', { ...(await linhaDe('producao_pedido', id)), status: 'recebido', estacoes: PASSAGEM_CHAPA, updated_at: MARCA });
    const r = (await q('select status, estacoes from producao_pedido where id = $1', [id]))[0];
    expect(r).toMatchObject({ status: 'recebido' });
    expect(r.estacoes).toHaveLength(1);
  });

  it('KDS-R2-04: cadeia de três estações — a loja no Despacho (2 passagens) vence a nuvem na Montagem (1), mesmo mais velha', async () => {
    const id = await novoCartao('preparo', PASSAGEM_CHAPA); // a nuvem: na Montagem, em preparo, data mais nova
    await envelhecer('producao_pedido', id, 1 * MIN);
    await mandar('producao_pedido', { ...(await linhaDe('producao_pedido', id)), status: 'recebido', estacoes: PASSAGENS_2, updated_at: agoraMenos(3 * MIN) });
    expect((await q('select estacoes from producao_pedido where id = $1', [id]))[0].estacoes).toHaveLength(2);
    // e a volta: a cópia com 1 passagem (mais nova) não desfaz as 2
    await mandar('producao_pedido', { ...(await linhaDe('producao_pedido', id)), status: 'preparo', estacoes: PASSAGEM_CHAPA, updated_at: new Date().toISOString() });
    expect((await q('select estacoes from producao_pedido where id = $1', [id]))[0].estacoes).toHaveLength(2);
  });

  it('KDS-R2-04: empate TOTAL (mesma marca, mesmas passagens) — a situação mais adiantada vence, nas duas ordens', async () => {
    // a nuvem "recebido", a loja "preparo": vence "preparo"
    const id = await novoCartao('recebido', PASSAGEM_CHAPA);
    await marcar(id, MARCA);
    await mandar('producao_pedido', { ...(await linhaDe('producao_pedido', id)), status: 'preparo', updated_at: MARCA });
    expect((await q('select status from producao_pedido where id = $1', [id]))[0].status).toBe('preparo');
    // a nuvem "preparo", a loja "recebido": fica "preparo" (antes: cada lado ficava com o seu para sempre)
    const id2 = await novoCartao('preparo', PASSAGEM_CHAPA);
    await marcar(id2, MARCA);
    await mandar('producao_pedido', { ...(await linhaDe('producao_pedido', id2)), status: 'recebido', updated_at: MARCA });
    expect((await q('select status from producao_pedido where id = $1', [id2]))[0].status).toBe('preparo');
  });

  it('KDS-R1-03: o item "removido" da loja vence o "ok" daqui mesmo mais velho; o "ok" da loja não tira o "removido" daqui', async () => {
    const cartao = await novoCartao('preparo');
    const item = randomUUID();
    await q(`insert into producao_pedido_item (id, tenant_id, pedido_id, descricao, status) values ($1,$2,$3,'Batata','ok')`, [item, T, cartao]);
    await envelhecer('producao_pedido_item', item, 1 * MIN);
    const l = await linhaDe('producao_pedido_item', item);
    await mandar('producao_pedido_item', { ...l, status: 'removido', updated_at: agoraMenos(2 * MIN) });
    expect((await q('select status from producao_pedido_item where id = $1', [item]))[0].status).toBe('removido');
    await mandar('producao_pedido_item', { ...l, status: 'ok', updated_at: new Date().toISOString() });
    expect((await q('select status from producao_pedido_item where id = $1', [item]))[0].status).toBe('removido');
  });

  it('KDS-R1-18: o Visto do cancelamento dado na loja entra aqui mesmo com a cópia mais velha; a cópia sem Visto não o apaga', async () => {
    const id = await novoCartao('cancelado', [], { cancelado_em: agoraMenos(5 * MIN) });
    await envelhecer('producao_pedido', id, 1 * MIN); // a nuvem: cancelado, sem Visto, a data mais nova
    const l = await linhaDe('producao_pedido', id);
    await mandar('producao_pedido', { ...l, visto_em: agoraMenos(3 * MIN), visto_por: 'Ana (loja)', updated_at: agoraMenos(2 * MIN) });
    expect((await q('select visto_por from producao_pedido where id = $1', [id]))[0].visto_por).toBe('Ana (loja)');
    await mandar('producao_pedido', { ...l, visto_em: null, visto_por: null, updated_at: new Date().toISOString() });
    expect((await q('select visto_por from producao_pedido where id = $1', [id]))[0].visto_por).toBe('Ana (loja)');
  });

  it('KDS-R1-18: o Visto mais NOVO vence (o Visto de uma alteração nova não volta ao antigo)', async () => {
    const id = await novoCartao('preparo', [], { visto_em: agoraMenos(1 * MIN), visto_por: 'Bia (nuvem, novo)' });
    await envelhecer('producao_pedido', id, 3 * MIN);
    const l = await linhaDe('producao_pedido', id);
    await mandar('producao_pedido', { ...l, visto_em: agoraMenos(10 * MIN), visto_por: 'Ana (loja, antigo)', updated_at: new Date().toISOString() });
    expect((await q('select visto_por from producao_pedido where id = $1', [id]))[0].visto_por).toBe('Bia (nuvem, novo)');
  });

  it('KDS-R1-28: o PRIMEIRO "Ciente" vence — nos dois sentidos da data', async () => {
    const aviso = async (cienteEm: string, nome: string) => {
      const id = randomUUID();
      await q(`insert into alerta_kds (id, tenant_id, titulo, ciente_em, ciente_por_nome) values ($1,$2,'Óleo',$3,$4)`, [id, T, cienteEm, nome]);
      return id;
    };
    // a nuvem tem a Bia (10 min atrás) com a linha mais nova; a loja manda a Ana (20 min atrás) com a linha mais velha
    const a = await aviso(agoraMenos(10 * MIN), 'Bia (nuvem)');
    await envelhecer('alerta_kds', a, 1 * MIN);
    await mandar('alerta_kds', { ...(await linhaDe('alerta_kds', a)), ciente_em: agoraMenos(20 * MIN), ciente_por_nome: 'Ana (loja)', updated_at: agoraMenos(5 * MIN) });
    expect((await q('select ciente_por_nome from alerta_kds where id = $1', [a]))[0].ciente_por_nome).toBe('Ana (loja)');
    // a nuvem tem a Ana (20 min atrás) com a linha mais velha; a loja manda a Bia (10 min atrás) com a linha mais nova
    const b = await aviso(agoraMenos(20 * MIN), 'Ana (nuvem)');
    await envelhecer('alerta_kds', b, 5 * MIN);
    await mandar('alerta_kds', { ...(await linhaDe('alerta_kds', b)), ciente_em: agoraMenos(10 * MIN), ciente_por_nome: 'Bia (loja)', updated_at: new Date().toISOString() });
    expect((await q('select ciente_por_nome from alerta_kds where id = $1', [b]))[0].ciente_por_nome).toBe('Ana (nuvem)');
  });
});

// O lado do SERVIDOR DA LOJA (pull): `condicaoSobrescrever` avaliada a partir do TEXTO do sync-daemon (o SQL que ele monta,
// como em aviso-ciente.spec) e o `edge/mescla-do-kds.mjs` (o valor de cada coluna e a mescla à parte).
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

descrever('KDS — o servidor da loja recebendo da nuvem (pull)', () => {
  let pool: Pool;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const esquema = `teste_kds_sync_r2_${Date.now()}`;
  let mescla: Record<string, any>;
  let condicao: (tabela: string, cols: Set<string>) => string;
  // O upsert como o daemon monta (`upsertLocal`): o valor de cada coluna (`valorDaNuvem` → `valorMescladoDoKds`) e a condição;
  // depois a mescla à parte (`sqlMesclaDoKds`).
  async function descer(tabela: string, row: Record<string, unknown>) {
    const keys = Object.keys(row);
    const cols = new Set(keys);
    const set = keys.filter((k) => k !== 'id').map((k) => `"${k}" = ${mescla.valorMescladoDoKds(tabela, k) ?? `excluded."${k}"`}`);
    await q(
      `insert into ${tabela} (${keys.map((k) => `"${k}"`).join(',')}) values (${keys.map((_, i) => `$${i + 1}`).join(',')})
       on conflict (id) do update set ${set.join(', ')}${condicao(tabela, cols)}`,
      keys.map((k) => (row[k] !== null && typeof row[k] === 'object' && !(row[k] instanceof Date) ? JSON.stringify(row[k]) : row[k])),
    );
    const extra = mescla.sqlMesclaDoKds(tabela, [row]);
    if (extra) await q(extra.text, extra.values);
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${esquema}` });
    await q(`create schema ${esquema}`);
    await q(`create table producao_pedido (id uuid primary key, status text, estacoes jsonb default '[]', visto_em timestamptz, visto_por text, updated_at timestamptz)`);
    await q(`create table producao_pedido_item (id uuid primary key, status text, updated_at timestamptz)`);
    await q(`create table alerta_kds (id uuid primary key, ciente_em timestamptz, ciente_por_id uuid, ciente_por_nome text, ciente_kds_id uuid, updated_at timestamptz)`);
    mescla = carregarMjs('mescla-do-kds.mjs');
    condicao = condicaoDoDaemon();
  });
  afterAll(async () => {
    if (!pool) return;
    await q(apagarEsquemaDeTeste(esquema)).catch(() => undefined);
    await pool.end();
  });

  it('KDS-R2-04: a Chapa da nuvem (relógio à frente) não desfaz a passagem daqui; a passagem da nuvem entra mesmo mais velha', async () => {
    const id = randomUUID();
    await descer('producao_pedido', { id, status: 'recebido', estacoes: PASSAGEM_CHAPA, updated_at: agoraMenos(2 * MIN) });
    await descer('producao_pedido', { id, status: 'preparo', estacoes: [], updated_at: new Date().toISOString() });
    let r = (await q('select status, estacoes from producao_pedido where id = $1', [id]))[0];
    expect(r.status).toBe('recebido');
    expect(r.estacoes).toHaveLength(1);
    const id2 = randomUUID();
    await descer('producao_pedido', { id: id2, status: 'preparo', estacoes: [], updated_at: new Date().toISOString() });
    await descer('producao_pedido', { id: id2, status: 'recebido', estacoes: PASSAGEM_CHAPA, updated_at: agoraMenos(2 * MIN) });
    r = (await q('select status, estacoes from producao_pedido where id = $1', [id2]))[0];
    expect(r.status).toBe('recebido');
    expect(r.estacoes).toHaveLength(1);
  });

  it('KDS-R2-04: marcas iguais, cadeia de três estações e o empate TOTAL — o mesmo resultado do envio', async () => {
    await q(`alter table producao_pedido add column if not exists destino_equipamento_id uuid`);
    const MARCA = '2026-11-29T10:05:00.000Z';
    const PASSAGENS_2 = [...PASSAGEM_CHAPA, { kds: '00000000-0000-4000-8000-000000000002', pronto: '2026-11-29T10:03:00.000Z' }];
    const ler = async (id: string) => (await q('select status, estacoes from producao_pedido where id = $1', [id]))[0];
    // marcas iguais: a passagem da nuvem entra
    const a = randomUUID();
    await descer('producao_pedido', { id: a, status: 'preparo', estacoes: [], destino_equipamento_id: null, updated_at: MARCA });
    await descer('producao_pedido', { id: a, status: 'recebido', estacoes: PASSAGEM_CHAPA, destino_equipamento_id: null, updated_at: MARCA });
    expect((await ler(a)).estacoes).toHaveLength(1);
    // cadeia: 2 passagens daqui não voltam a 1 pela cópia mais nova; 2 da nuvem entram sobre 1 daqui mais nova
    const b = randomUUID();
    await descer('producao_pedido', { id: b, status: 'recebido', estacoes: PASSAGENS_2, destino_equipamento_id: null, updated_at: agoraMenos(3 * MIN) });
    await descer('producao_pedido', { id: b, status: 'preparo', estacoes: PASSAGEM_CHAPA, destino_equipamento_id: null, updated_at: new Date().toISOString() });
    expect((await ler(b)).estacoes).toHaveLength(2);
    const c = randomUUID();
    await descer('producao_pedido', { id: c, status: 'preparo', estacoes: PASSAGEM_CHAPA, destino_equipamento_id: null, updated_at: new Date().toISOString() });
    await descer('producao_pedido', { id: c, status: 'recebido', estacoes: PASSAGENS_2, destino_equipamento_id: null, updated_at: agoraMenos(3 * MIN) });
    expect((await ler(c)).estacoes).toHaveLength(2);
    // empate total: a situação mais adiantada, nas duas ordens (o mesmo do envio — as pontas convergem)
    const d = randomUUID();
    await descer('producao_pedido', { id: d, status: 'recebido', estacoes: PASSAGEM_CHAPA, destino_equipamento_id: null, updated_at: MARCA });
    await descer('producao_pedido', { id: d, status: 'preparo', estacoes: PASSAGEM_CHAPA, destino_equipamento_id: null, updated_at: MARCA });
    expect((await ler(d)).status).toBe('preparo');
    const e = randomUUID();
    await descer('producao_pedido', { id: e, status: 'preparo', estacoes: PASSAGEM_CHAPA, destino_equipamento_id: null, updated_at: MARCA });
    await descer('producao_pedido', { id: e, status: 'recebido', estacoes: PASSAGEM_CHAPA, destino_equipamento_id: null, updated_at: MARCA });
    expect((await ler(e)).status).toBe('preparo');
  });

  it('KDS-R1-03: o "removido" daqui não volta a "ok"; o "removido" da nuvem entra mesmo mais velho', async () => {
    const a = randomUUID();
    await descer('producao_pedido_item', { id: a, status: 'removido', updated_at: agoraMenos(2 * MIN) });
    await descer('producao_pedido_item', { id: a, status: 'ok', updated_at: new Date().toISOString() });
    expect((await q('select status from producao_pedido_item where id = $1', [a]))[0].status).toBe('removido');
    const b = randomUUID();
    await descer('producao_pedido_item', { id: b, status: 'ok', updated_at: new Date().toISOString() });
    await descer('producao_pedido_item', { id: b, status: 'removido', updated_at: agoraMenos(2 * MIN) });
    expect((await q('select status from producao_pedido_item where id = $1', [b]))[0].status).toBe('removido');
  });

  it('KDS-R1-18: o Visto daqui não some pela cópia sem Visto mais nova; o Visto da nuvem entra mesmo mais velho', async () => {
    const a = randomUUID();
    await descer('producao_pedido', { id: a, status: 'cancelado', visto_em: agoraMenos(3 * MIN), visto_por: 'Ana (loja)', updated_at: agoraMenos(2 * MIN) });
    await descer('producao_pedido', { id: a, status: 'cancelado', visto_em: null, visto_por: null, updated_at: new Date().toISOString() });
    expect((await q('select visto_por from producao_pedido where id = $1', [a]))[0].visto_por).toBe('Ana (loja)');
    const b = randomUUID();
    await descer('producao_pedido', { id: b, status: 'cancelado', visto_em: null, visto_por: null, updated_at: new Date().toISOString() });
    await descer('producao_pedido', { id: b, status: 'cancelado', visto_em: agoraMenos(3 * MIN), visto_por: 'Bia (nuvem)', updated_at: agoraMenos(2 * MIN) });
    expect((await q('select visto_por from producao_pedido where id = $1', [b]))[0].visto_por).toBe('Bia (nuvem)');
  });

  it('KDS-R1-28: o PRIMEIRO "Ciente" vence aqui também', async () => {
    const a = randomUUID();
    await descer('alerta_kds', { id: a, ciente_em: agoraMenos(20 * MIN), ciente_por_nome: 'Ana (loja)', ciente_por_id: null, ciente_kds_id: null, updated_at: agoraMenos(5 * MIN) });
    await descer('alerta_kds', { id: a, ciente_em: agoraMenos(10 * MIN), ciente_por_nome: 'Bia (nuvem)', ciente_por_id: null, ciente_kds_id: null, updated_at: new Date().toISOString() });
    expect((await q('select ciente_por_nome from alerta_kds where id = $1', [a]))[0].ciente_por_nome).toBe('Ana (loja)');
    const b = randomUUID();
    await descer('alerta_kds', { id: b, ciente_em: agoraMenos(10 * MIN), ciente_por_nome: 'Bia (loja)', ciente_por_id: null, ciente_kds_id: null, updated_at: new Date().toISOString() });
    await descer('alerta_kds', { id: b, ciente_em: agoraMenos(20 * MIN), ciente_por_nome: 'Ana (nuvem)', ciente_por_id: null, ciente_kds_id: null, updated_at: agoraMenos(5 * MIN) });
    expect((await q('select ciente_por_nome from alerta_kds where id = $1', [b]))[0].ciente_por_nome).toBe('Ana (nuvem)');
  });
});
