import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { SyncService } from './sync.service';
import { alteracaoNaoVista } from '../producao-pedido/producao-pedido.service';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO KDS, RODADA 3 — as DUAS pontas do sync juntas (V60, V66): a nuvem é o banco do teste (push pelo SyncService de
// verdade) e o servidor da loja é um esquema à parte, gravado pelo SQL que o sync-daemon monta (`condicaoSobrescrever` lida do
// texto do daemon + `edge/mescla-do-kds.mjs`). Cada caso troca as cópias nas DUAS ordens (push primeiro / pull primeiro) e
// confere que as pontas terminam IGUAIS:
//  • KDS-R3-02: a passagem da Chapa à Montagem feita sem internet não leva embora o aviso da alteração feita na nuvem — nem
//    num lote de 200;
//  • KDS-R2-04: a cópia de um servidor da loja ANTERIOR à mig 334 (sem `estacoes`) não devolve à Chapa o cartão que já passou;
//  • KDS-R1-18 / R1-28: o Visto e o "Ciente" dados na MESMA hora por pessoas diferentes nas duas pontas convergem.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('kds-sync-r3-pg.spec: sem TEST_PG_URL — PULADO');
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

descrever('KDS rodada 3 — nuvem e servidor da loja convergem (push e pull juntos)', () => {
  let nuvem: Pool;
  let loja: Pool;
  let svc: SyncService;
  let mescla: Record<string, any>;
  let condicao: (tabela: string, cols: Set<string>) => string;
  const esquema = `teste_kds_sync_r3_${Date.now()}`;
  const T = randomUUID();
  const SERVIDOR = randomUUID();
  const CHAPA = randomUUID();
  const MONT = randomUUID();
  const DESPACHO = randomUUID();
  const qn = (s: string, p: any[] = []) => nuvem.query(s, p).then((r) => r.rows);
  const ql = (s: string, p: any[] = []) => loja.query(s, p).then((r) => r.rows);
  const json = (v: unknown) => (v !== null && typeof v === 'object' && !(v instanceof Date) ? JSON.stringify(v) : v);
  // As colunas que cada ponta tem (o daemon grava só as colunas da tabela local; o push, só as da nuvem).
  const COLS_CARTAO = ['id', 'tenant_id', 'status', 'destino_equipamento_id', 'estacoes', 'obs', 'alterado_em', 'visto_em', 'visto_por', 'updated_at'];
  const COLS_AVISO = ['id', 'tenant_id', 'titulo', 'ciente_em', 'ciente_por_id', 'ciente_por_nome', 'ciente_kds_id', 'updated_at'];

  // Na NUVEM, com a sessão do sync (o gatilho de `updated_at` não troca a data que o caso fixa).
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
  // A NUVEM grava — o "do outro lado" de cada caso.
  const naNuvem = (tabela: string, id: string, campos: Record<string, unknown>) => {
    const ks = Object.keys(campos);
    return comSessaoDoSync(`update ${tabela} set ${ks.map((k, i) => `${k} = $${i + 2}`).join(', ')} where id = $1`, [
      id,
      ...ks.map((k) => json(campos[k])),
    ]);
  };
  const naLoja = (tabela: string, id: string, campos: Record<string, unknown>) => {
    const ks = Object.keys(campos);
    return ql(`update ${tabela} set ${ks.map((k, i) => `${k} = $${i + 2}`).join(', ')} where id = $1`, [id, ...ks.map((k) => json(campos[k]))]);
  };
  // O PULL como o daemon monta (`upsertLote`: um insert de várias linhas + a mescla à parte), só com as colunas daqui.
  async function descer(tabela: string, ids: string[]) {
    const cols = tabela === 'producao_pedido' ? COLS_CARTAO : COLS_AVISO;
    const rows = (await qn(`select ${cols.join(', ')} from ${tabela} where id = any($1::uuid[]) order by id`, [ids])).map((r) =>
      JSON.parse(JSON.stringify(r)),
    );
    if (!rows.length) return;
    const set = cols.filter((k) => k !== 'id').map((k) => `"${k}" = ${mescla.valorMescladoDoKds(tabela, k) ?? `excluded."${k}"`}`);
    const vals: unknown[] = [];
    const tuplas = rows.map((r) => `(${cols.map((k) => (vals.push(json(r[k])), `$${vals.length}`)).join(',')})`);
    await ql(
      `insert into ${tabela} (${cols.map((k) => `"${k}"`).join(',')}) values ${tuplas.join(',')}
       on conflict (id) do update set ${set.join(', ')}${condicao(tabela, new Set(cols))}`,
      vals,
    );
    const extra = mescla.sqlMesclaDoKds(tabela, rows);
    if (extra) await ql(extra.text, extra.values);
  }
  // O PUSH: a cópia da loja (`select *` da tabela daqui) sobe num lote só, pelo SyncService.
  async function subir(tabela: string, ids: string[], semColunas: string[] = []) {
    const linhas = (await ql(`select * from ${tabela} where id = any($1::uuid[]) order by id`, [ids])).map((r) => {
      const l = JSON.parse(JSON.stringify(r));
      for (const c of semColunas) delete l[c];
      return l;
    });
    await svc.push({ tenantId: T, unidadeId: null, equipamentoId: SERVIDOR, token: 'tok' } as any, [{ tabela, linhas } as any]);
  }
  const ler = async (p: Pool, ids: string[]) =>
    (
      await p.query(
        // As datas em ISO, em UTC: cada ponta tem o fuso da sua sessão (a do teste em UTC — V46 — e a "loja" no da máquina).
        `select id, status, destino_equipamento_id, jsonb_array_length(estacoes) as passagens, obs, visto_por,
                to_char(alterado_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as alterado_em,
                to_char(visto_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as visto_em
           from producao_pedido where id = any($1::uuid[]) order by id`,
        [ids],
      )
    ).rows.map((r) => JSON.parse(JSON.stringify(r)));

  beforeAll(async () => {
    nuvem = new Pool({ connectionString: URL_PG, max: 3 });
    loja = new Pool({ connectionString: URL_PG, max: 3, options: `-c search_path=${esquema}` });
    svc = new SyncService(drizzle(nuvem, { schema }) as any);
    mescla = carregarMjs('mescla-do-kds.mjs');
    condicao = condicaoDoDaemon();
    await qn(`insert into empresa (id, nome) values ($1, 'teste kds sync r3')`, [T]);
    await qn(`insert into equipamento (id, tenant_id, tipo, nome, token) values ($1,$2,'servidor_local','Servidor',$3)`, [SERVIDOR, T, 'tok-' + SERVIDOR]);
    for (const [id, nome] of [[CHAPA, 'Chapa'], [MONT, 'Montagem'], [DESPACHO, 'Despacho']])
      await qn(`insert into equipamento (id, tenant_id, tipo, nome, token, ativo) values ($1,$2,'kds',$3,$4,true)`, [id, T, nome, 'tok-' + id]);
    await qn(`create schema ${esquema}`);
    await ql(`create table producao_pedido (id uuid primary key, tenant_id uuid, status text, destino_equipamento_id uuid,
                estacoes jsonb default '[]', obs text, alterado_em timestamptz, visto_em timestamptz, visto_por text, updated_at timestamptz)`);
    await ql(`create table alerta_kds (id uuid primary key, tenant_id uuid, titulo text, ciente_em timestamptz, ciente_por_id uuid,
                ciente_por_nome text, ciente_kds_id uuid, updated_at timestamptz)`);
  });
  afterAll(async () => {
    if (!nuvem) return;
    await qn('delete from sync_push_lock where equipamento_id = $1', [SERVIDOR]).catch(() => undefined);
    await qn('delete from producao_pedido where tenant_id = $1', [T]).catch(() => undefined);
    await qn('delete from alerta_kds where tenant_id = $1', [T]).catch(() => undefined);
    await qn('update equipamento set proximo_kds_id = null where tenant_id = $1', [T]).catch(() => undefined);
    await qn('delete from equipamento where tenant_id = $1', [T]).catch(() => undefined);
    await qn('delete from empresa where id = $1', [T]).catch(() => undefined);
    await qn(apagarEsquemaDeTeste(esquema)).catch(() => undefined);
    await loja.end();
    await nuvem.end();
  });

  // N cartões na Chapa, em preparo, iguais nas duas pontas (como depois de um sync em dia) — 10h00.
  async function cartoesNaChapa(n: number): Promise<string[]> {
    const ids = Array.from({ length: n }, () => randomUUID());
    await comSessaoDoSync(
      `insert into producao_pedido (id, tenant_id, destino_tipo, origem, status, destino_equipamento_id, estacoes, updated_at)
       select x, $2, 'kds', 'balcao', 'preparo', $3, '[]'::jsonb, '2026-11-29T10:00:00Z' from unnest($1::uuid[]) x`,
      [ids, T, CHAPA],
    );
    await descer('producao_pedido', ids);
    return ids;
  }
  const PASSOU = { status: 'recebido', destino_equipamento_id: MONT, estacoes: [{ kds: CHAPA, pronto: '2026-11-29T10:01:00.000Z' }], updated_at: '2026-11-29T10:01:00Z' };
  const ALTERADO = { obs: 'ALTERADO', alterado_em: '2026-11-29T10:02:00Z', updated_at: '2026-11-29T10:02:00Z' };

  for (const ordem of ['push primeiro', 'pull primeiro'] as const) {
    it(`KDS-R3-02 (${ordem}): a passagem feita sem internet e a alteração feita na nuvem ficam AS DUAS, nas duas pontas`, async () => {
      const [id] = await cartoesNaChapa(1);
      await naLoja('producao_pedido', id, PASSOU); // a Chapa terminou a parte dela sem internet, às 10h01
      await naNuvem('producao_pedido', id, ALTERADO); // a alteração do pedido marcou o cartão na nuvem, às 10h02
      if (ordem === 'push primeiro') {
        await subir('producao_pedido', [id]);
        await descer('producao_pedido', [id]);
      } else {
        await descer('producao_pedido', [id]);
        await subir('producao_pedido', [id]);
        await descer('producao_pedido', [id]);
      }
      const [n] = await ler(nuvem, [id]);
      const [l] = await ler(loja, [id]);
      expect(n).toMatchObject({ destino_equipamento_id: MONT, passagens: 1, obs: 'ALTERADO' });
      expect(new Date(n.alterado_em).toISOString()).toBe('2026-11-29T10:02:00.000Z');
      expect(alteracaoNaoVista({ alteradoEm: n.alterado_em, vistoEm: n.visto_em })).toBe(true);
      expect(l).toEqual(n);
      // V66: a linha mesclada da nuvem fica com a data MAIOR (10h02) — passa do cursor de quem ainda não a viu.
      const [{ updated_at }] = await qn('select updated_at from producao_pedido where id = $1', [id]);
      expect(new Date(updated_at).toISOString()).toBe('2026-11-29T10:02:00.000Z');
    });
  }

  for (const ordem of ['push primeiro', 'pull primeiro'] as const) {
    it(`KDS-R3-02 (${ordem}): lote de 200 — os 100 que mudaram de praça não perdem o aviso; os outros 100 também o têm`, async () => {
      const ids = await cartoesNaChapa(200);
      const passaram = ids.slice(0, 100);
      for (const id of passaram) await naLoja('producao_pedido', id, PASSOU);
      await comSessaoDoSync(
        `update producao_pedido set obs = 'ALTERADO', alterado_em = '2026-11-29T10:02:00Z', updated_at = '2026-11-29T10:02:00Z'
          where id = any($1::uuid[])`,
        [ids],
      );
      if (ordem === 'push primeiro') {
        await subir('producao_pedido', ids);
        await descer('producao_pedido', ids);
      } else {
        await descer('producao_pedido', ids);
        await subir('producao_pedido', ids);
        await descer('producao_pedido', ids);
      }
      const n = await ler(nuvem, ids);
      const l = await ler(loja, ids);
      expect(l).toEqual(n);
      expect(n.filter((c: any) => c.obs === 'ALTERADO' && c.alterado_em)).toHaveLength(200);
      expect(n.filter((c: any) => c.destino_equipamento_id === MONT && c.passagens === 1)).toHaveLength(100);
    });
  }

  it('KDS-R3-02: o Visto da alteração dado na loja vale contra a alteração mesclada; uma alteração MAIS NOVA volta a pedir o Visto', async () => {
    const [id] = await cartoesNaChapa(1);
    await naLoja('producao_pedido', id, PASSOU);
    await naNuvem('producao_pedido', id, ALTERADO);
    await descer('producao_pedido', [id]);
    await naLoja('producao_pedido', id, { visto_em: '2026-11-29T10:03:00Z', visto_por: 'Ana', updated_at: '2026-11-29T10:03:00Z' });
    await subir('producao_pedido', [id]);
    await descer('producao_pedido', [id]);
    const [n] = await ler(nuvem, [id]);
    expect(alteracaoNaoVista({ alteradoEm: n.alterado_em, vistoEm: n.visto_em })).toBe(false);
    expect(await ler(loja, [id])).toEqual([n]);
    // a nuvem altera de novo às 10h04: a loja, que ainda está com o Visto das 10h03, volta a mostrar o aviso
    await naNuvem('producao_pedido', id, { obs: 'ALTERADO', alterado_em: '2026-11-29T10:04:00Z', updated_at: '2026-11-29T10:04:00Z' });
    await descer('producao_pedido', [id]);
    const [l] = await ler(loja, [id]);
    expect(alteracaoNaoVista({ alteradoEm: l.alterado_em, vistoEm: l.visto_em })).toBe(true);
  });

  // A atualização gradual: a nuvem já no código novo e o servidor da loja ainda no pacote ANTERIOR à mig 334 (o daemon dele
  // nem conhece `estacoes` — a proteção é a do push).
  it('KDS-R2-04: a cópia de um servidor da loja SEM a coluna estacoes não devolve à Chapa o cartão que já passou', async () => {
    const [id] = await cartoesNaChapa(1);
    // a nuvem: o cartão já passou à Montagem (recebido, uma passagem) — 10h01
    await naNuvem('producao_pedido', id, PASSOU);
    // o servidor da loja ainda no pacote antigo (sem `estacoes`): a Chapa em preparo, um minuto MAIS NOVA
    await naLoja('producao_pedido', id, { status: 'preparo', updated_at: '2026-11-29T10:02:00Z' });
    await subir('producao_pedido', [id], ['estacoes']);
    const [n] = await ler(nuvem, [id]);
    expect(n).toMatchObject({ status: 'recebido', destino_equipamento_id: MONT, passagens: 1 });
  });

  it('KDS-R2-04: a cópia antiga (sem estacoes) que manda o cartão a uma estação NOVA (Montagem → Despacho) continua entrando', async () => {
    const [id] = await cartoesNaChapa(1);
    await naNuvem('producao_pedido', id, PASSOU);
    await naLoja('producao_pedido', id, { status: 'recebido', destino_equipamento_id: DESPACHO, updated_at: '2026-11-29T10:05:00Z' });
    await subir('producao_pedido', [id], ['estacoes']);
    const [n] = await ler(nuvem, [id]);
    expect(n).toMatchObject({ destino_equipamento_id: DESPACHO, passagens: 1 });
    // e o controle de sempre: a cópia nova com estacoes=[] também não volta à Chapa
    const [id2] = await cartoesNaChapa(1);
    await naNuvem('producao_pedido', id2, PASSOU);
    await naLoja('producao_pedido', id2, { status: 'preparo', estacoes: [], updated_at: '2026-11-29T10:02:00Z' });
    await subir('producao_pedido', [id2]);
    expect((await ler(nuvem, [id2]))[0]).toMatchObject({ destino_equipamento_id: MONT, passagens: 1 });
  });

  for (const ordem of ['push primeiro', 'pull primeiro'] as const) {
    it(`KDS-R1-18 (${ordem}): Ana na loja e Bia na nuvem dão o Visto na MESMA hora — depois de 4 trocas as pontas ficam iguais`, async () => {
      const [id] = await cartoesNaChapa(1);
      const MESMA = '2026-11-29T10:03:00.000Z';
      await naNuvem('producao_pedido', id, { status: 'cancelado', visto_em: MESMA, visto_por: 'Bia', updated_at: '2026-11-29T10:03:00Z' });
      await naLoja('producao_pedido', id, { status: 'cancelado', visto_em: MESMA, visto_por: 'Ana', updated_at: '2026-11-29T10:03:00Z' });
      for (let i = 0; i < 2; i++) {
        if (ordem === 'push primeiro') {
          await subir('producao_pedido', [id]);
          await descer('producao_pedido', [id]);
        } else {
          await descer('producao_pedido', [id]);
          await subir('producao_pedido', [id]);
        }
      }
      const [n] = await ler(nuvem, [id]);
      const [l] = await ler(loja, [id]);
      expect(l.visto_por).toBe(n.visto_por);
      expect(n.visto_por).toBe('Bia'); // na mesma hora, a maior chave (byte a byte) — o mesmo nas duas ordens
    });
  }

  for (const ordem of ['push primeiro', 'pull primeiro'] as const) {
    it(`KDS-R1-28 (${ordem}): Ana na loja e Bia na nuvem dão o "Ciente" na MESMA hora — depois de 4 trocas as pontas ficam iguais`, async () => {
      const id = randomUUID();
      const MESMA = '2026-11-29T10:03:00.000Z';
      await comSessaoDoSync(
        `insert into alerta_kds (id, tenant_id, titulo, ciente_em, ciente_por_nome, updated_at) values ($1,$2,'Óleo',$3,'Bia',$3)`,
        [id, T, MESMA],
      );
      await ql(`insert into alerta_kds (id, tenant_id, titulo, ciente_em, ciente_por_nome, updated_at) values ($1,$2,'Óleo',$3,'Ana',$3)`, [id, T, MESMA]);
      for (let i = 0; i < 2; i++) {
        if (ordem === 'push primeiro') {
          await subir('alerta_kds', [id]);
          await descer('alerta_kds', [id]);
        } else {
          await descer('alerta_kds', [id]);
          await subir('alerta_kds', [id]);
        }
      }
      const [n] = await qn('select ciente_por_nome from alerta_kds where id = $1', [id]);
      const [l] = await ql('select ciente_por_nome from alerta_kds where id = $1', [id]);
      expect(l.ciente_por_nome).toBe(n.ciente_por_nome);
      expect(n.ciente_por_nome).toBe('Ana'); // o primeiro; na mesma hora, a MENOR chave — o mesmo nas duas ordens
    });
  }
});
