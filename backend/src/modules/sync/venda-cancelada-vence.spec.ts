import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { SyncService } from './sync.service';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A VENDA CANCELADA É FINAL NO SYNC (mig 626, 26/12/2026). O pedido de cancelamento passou a escrever na venda "fechada" (pedir,
// recusar, desistir). A loja cancela e, segundos depois, alguém pede o cancelamento da mesma venda pela nuvem, que ainda a vê
// "fechada": pela data, a cópia "fechada" desfazia o cancelamento com o caixa já estornado. Regra, nos dois sentidos: a cancelada
// não volta a "fechada", e a cancelada que chega vence mesmo mais velha. Entre duas iguais, a data — é assim que o pedido desce.
// Postgres real no push (nuvem); o SQL do daemon no pull (loja).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('venda-cancelada-vence.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const FONTE_DAEMON = readFileSync(join(__dirname, '..', '..', '..', 'edge', 'sync-daemon.mjs'), 'utf8').replace(/\r\n/g, '\n');

// Cada caso: a venda deste lado → a outra ponta manda (com a data 'nova' ou 'velha') → a situação e o motivo do pedido que ficam.
const CASOS: [string, string, 'nova' | 'velha', string, string][] = [
  ['cancelada', 'fechada', 'nova', 'cancelada', 'daqui'], // o pedido feito do outro lado não desfaz o cancelamento
  ['fechada', 'cancelada', 'velha', 'cancelada', 'de lá'], // o cancelamento vence o pedido carimbado depois
  ['fechada', 'fechada', 'nova', 'fechada', 'de lá'], // o pedido de cancelamento chega do outro lado
  ['fechada', 'fechada', 'velha', 'fechada', 'daqui'],
  ['cancelada', 'cancelada', 'nova', 'cancelada', 'de lá'],
];

descrever('venda cancelada — a nuvem recebendo da loja (push)', () => {
  let pool: Pool;
  let svc: SyncService;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  const SERVIDOR = randomUUID();

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    svc = new SyncService(drizzle(pool, { schema }) as any);
    await q(`insert into empresa (id, nome) values ($1, 'teste venda cancelada sync')`, [T]);
    await q(`insert into equipamento (id, tenant_id, tipo, nome, token) values ($1,$2,'servidor_local','Servidor',$3)`, [SERVIDOR, T, 'tok-venda-' + SERVIDOR]);
  });
  afterAll(async () => {
    if (!pool) return;
    await q('delete from sync_push_lock where equipamento_id = $1', [SERVIDOR]).catch(() => undefined);
    await q('delete from comanda where tenant_id = $1', [T]).catch(() => undefined);
    await q('delete from equipamento where tenant_id = $1', [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  it.each(CASOS)('nuvem "%s", a loja manda "%s" (%s) → fica "%s", com o motivo %s', async (aqui, daLoja, data, fica, motivo) => {
    const id = randomUUID();
    await q(`insert into comanda (id, tenant_id, status, cancelamento_pedido_em, cancelamento_pedido_motivo) values ($1,$2,$3,now(),'daqui')`, [id, T, aqui]);
    await q(`begin; select set_config('regem.sync','on',true);
             update comanda set updated_at = now() - interval '30 minutes' where id = '${id}'; commit;`);
    const linha = JSON.parse(JSON.stringify((await q('select * from comanda where id = $1', [id]))[0]));
    const quando = new Date(Date.now() - (data === 'nova' ? 0 : 3_600_000)).toISOString();
    await svc.push({ tenantId: T, unidadeId: null, equipamentoId: SERVIDOR, token: 'tok-servidor' } as any, [
      { tabela: 'comanda', linhas: [{ ...linha, status: daLoja, cancelamento_pedido_motivo: 'de lá', updated_at: quando }] } as any,
    ]);
    const [r] = await q('select status, cancelamento_pedido_motivo as motivo from comanda where id = $1', [id]);
    expect(r).toEqual({ status: fica, motivo });
  });
});

// O lado do SERVIDOR DA LOJA: o SQL que o daemon monta, avaliado a partir do texto do arquivo.
function condicaoDoDaemon(): (tabela: string, cols: Set<string>) => string {
  const i = FONTE_DAEMON.indexOf('function condicaoSobrescrever(');
  const funcao = FONTE_DAEMON.slice(i, FONTE_DAEMON.indexOf('\n}\n', i) + 3);
  const q = FONTE_DAEMON.match(/^const q = .*$/m)?.[0];
  const terminais = FONTE_DAEMON.match(/^const ESTADOS_TERMINAIS = .*$/m)?.[0];
  if (i < 0 || !q || !terminais) throw new Error('sync-daemon.mjs mudou: q / ESTADOS_TERMINAIS / condicaoSobrescrever não encontrados');
  return new Function(`${q}\n${terminais}\n${funcao}\nreturn condicaoSobrescrever;`)();
}

descrever('venda cancelada — o servidor da loja recebendo da nuvem (pull)', () => {
  let pool: Pool;
  let condicao: string;
  const esquema = `teste_venda_${Date.now()}`;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const aplicar = (id: string, status: string, motivo: string, updatedAt: Date) =>
    q(
      `insert into comanda (id, status, motivo, updated_at) values ($1, $2, $3, $4)
       on conflict (id) do update set status = excluded.status, motivo = excluded.motivo, updated_at = excluded.updated_at${condicao}`,
      [id, status, motivo, updatedAt],
    );

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${esquema}` });
    await q(`create schema ${esquema}`);
    await q(`create table comanda (id uuid primary key, status text not null, motivo text, updated_at timestamptz)`);
    condicao = condicaoDoDaemon()('comanda', new Set(['id', 'status', 'motivo', 'updated_at']));
  });
  afterAll(async () => {
    if (!pool) return;
    await q(apagarEsquemaDeTeste(esquema)).catch(() => undefined);
    await pool.end();
  });

  it.each(CASOS)('loja "%s", a nuvem manda "%s" (%s) → fica "%s", com o motivo %s', async (aqui, daNuvem, data, fica, motivo) => {
    const id = randomUUID();
    await aplicar(id, aqui, 'daqui', new Date(Date.now() - 1_800_000));
    await aplicar(id, daNuvem, 'de lá', new Date(Date.now() - (data === 'nova' ? 0 : 3_600_000)));
    expect((await q('select status, motivo from comanda where id = $1', [id]))[0]).toEqual({ status: fica, motivo });
  });

  it.each(['fechada', 'cancelada'])('a venda "%s" aqui não reabre por uma cópia "aberta" da nuvem, como sempre', async (aqui) => {
    const id = randomUUID();
    await aplicar(id, aqui, 'daqui', new Date(Date.now() - 1_800_000));
    await aplicar(id, 'aberta', 'de lá', new Date());
    expect((await q('select status from comanda where id = $1', [id]))[0].status).toBe(aqui);
  });
});
