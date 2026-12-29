import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';
import { MOTIVO_FORA_DE_VENDA } from '../../common/fora-de-venda';
import * as schema from '../../db/schema';
import { SyncService } from './sync.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PRODUTO TIRADO DE VENDA NO SINCRONISMO — a trava nasce e morre só na NUVEM, com o PIN (`common/fora-de-venda.ts`).
//
// O sincronismo é última-escrita-vence pela data. Sem a regra, o servidor da loja que ainda não conhece a trava religa o prato quando o
// estoque entra, sobe a linha dele, mais nova, e a nuvem inteira volta a vender. Aqui, contra o Postgres (TEST_PG_URL): a nuvem recebendo da
// loja (push, `sync.service`) e a loja recebendo da nuvem (pull, `condicaoSobrescrever` do `sync-daemon.mjs`, avaliada pelo texto dele).

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('fora-de-venda-no-sync-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const RAIZ = join(__dirname, '..', '..', '..');
const ESGOTADO = 'Estoque do insumo esgotado';
const H = 3_600_000;

descrever('tirado de venda: a nuvem recebendo da loja (push)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 4 });
  const svc = new SyncService(drizzle(pool, { schema }) as any);
  (svc as any).logger = { warn: () => undefined, log: () => undefined, error: () => undefined, debug: () => undefined };
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  const SERVIDOR = randomUUID();
  const U = randomUUID();
  const ctx = { tenantId: T, unidadeId: U, equipamentoId: SERVIDOR, token: 'tok-servidor' } as any;

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'teste fora de venda no sync')`, [T]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1, $2, 'Loja de teste')`, [U, T]);
    await q(`insert into equipamento (id, tenant_id, unidade_id, tipo, nome, token) values ($1,$2,$3,'servidor_local','Servidor',$4)`, [SERVIDOR, T, U, 'tok-' + SERVIDOR]);
  });
  afterAll(async () => {
    await q('delete from sync_push_lock where equipamento_id = $1', [SERVIDOR]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  /** A linha da nuvem, com a data de meia hora atrás; e o que a loja manda dela. */
  async function linha(nuvem: { pausado: boolean; motivo: string | null }) {
    const produto = (await q(`insert into produto (tenant_id, nome) values ($1, 'Prato de teste') returning id`, [T]))[0].id as string;
    const id = randomUUID();
    await q(`begin; select set_config('regem.sync','on',true);
             insert into produto_pausa_estoque (id, tenant_id, produto_id, unidade_id, pausado, motivo, updated_at)
             values ('${id}', '${T}', '${produto}', '${U}', ${nuvem.pausado}, ${nuvem.motivo ? `'${nuvem.motivo}'` : 'null'}, now() - interval '30 minutes'); commit;`);
    const ler = async () =>
      (await q(`select pausado, motivo, updated_at, updated_at > now() - interval '1 minute' as agora from produto_pausa_estoque where id = $1`, [id]))[0];
    const base = JSON.parse(JSON.stringify((await q('select * from produto_pausa_estoque where id = $1', [id]))[0]));
    const subir = (daLoja: { pausado: boolean; motivo: string | null }, quando: Date) =>
      svc.push(ctx, [{ tabela: 'produto_pausa_estoque', linhas: [{ ...base, ...daLoja, updated_at: quando.toISOString() }] } as any]);
    return { id, ler, subir };
  }
  const TRAVADA = { pausado: true, motivo: MOTIVO_FORA_DE_VENDA };

  it.each([
    ['religado pelo estoque da loja', { pausado: false, motivo: null }],
    ['esgotado na loja', { pausado: true, motivo: ESGOTADO }],
  ])('a loja manda o prato %s, mais novo: a nuvem não desfaz a trava, e a linha dela ganha data nova para descer de novo', async (_, daLoja) => {
    const l = await linha(TRAVADA);
    const daLojaEm = new Date();
    await l.subir(daLoja, daLojaEm);
    const depois = await l.ler();
    expect(depois).toMatchObject(TRAVADA);
    expect(new Date(depois.updated_at).getTime()).toBeGreaterThan(daLojaEm.getTime()); // passa a data da loja: ela recebe a trava de volta
  });

  it('a loja com o relógio adiantado: a data nova passa a dela, sem mandar a posição de leitura para muito à frente', async () => {
    const l = await linha(TRAVADA);
    const emCinco = new Date(Date.now() + 5 * 60_000);
    await l.subir({ pausado: false, motivo: null }, emCinco);
    expect(new Date((await l.ler()).updated_at).getTime()).toBeGreaterThan(emCinco.getTime());
    const outra = await linha(TRAVADA);
    await outra.subir({ pausado: false, motivo: null }, new Date(Date.now() + 5 * H));
    const { updated_at, pausado } = await outra.ler();
    expect(pausado).toBe(true);
    expect(new Date(updated_at).getTime()).toBeLessThan(Date.now() + 11 * 60_000);
  });

  it('a loja devolve a trava como a recebeu: nada muda, e a linha não fica indo e voltando', async () => {
    const l = await linha(TRAVADA);
    const antes = await l.ler();
    await l.subir(TRAVADA, new Date());
    expect(await l.ler()).toEqual(antes);
  });

  it('depois de liberada na nuvem, a cópia antiga da loja com a trava não a traz de volta', async () => {
    const l = await linha({ pausado: false, motivo: null });
    await l.subir(TRAVADA, new Date());
    expect(await l.ler()).toMatchObject({ pausado: false, motivo: null, agora: false });
  });

  it('a pausa comum do estoque segue a data, como sempre, nos dois sentidos', async () => {
    const l = await linha({ pausado: false, motivo: null });
    await l.subir({ pausado: true, motivo: ESGOTADO }, new Date());
    expect(await l.ler()).toMatchObject({ pausado: true, motivo: ESGOTADO });
    await l.subir({ pausado: false, motivo: null }, new Date(Date.now() - 2 * H)); // cópia velha
    expect(await l.ler()).toMatchObject({ pausado: true, motivo: ESGOTADO });
    await l.subir({ pausado: false, motivo: null }, new Date(Date.now() + 1_000));
    expect(await l.ler()).toMatchObject({ pausado: false, motivo: null });
  });
});

function condicaoDoDaemon(): (tabela: string, cols: Set<string>) => string {
  const fonte = readFileSync(join(RAIZ, 'edge', 'sync-daemon.mjs'), 'utf8').replace(/\r\n/g, '\n');
  const i = fonte.indexOf('function condicaoSobrescrever(');
  if (i < 0) throw new Error('não achei condicaoSobrescrever no sync-daemon.mjs');
  const funcao = fonte.slice(i, fonte.indexOf('\n}\n', i) + 3);
  const q = fonte.match(/^const q = .*$/m)?.[0];
  const terminais = fonte.match(/^const ESTADOS_TERMINAIS = .*$/m)?.[0];
  if (!q || !terminais) throw new Error('sync-daemon.mjs mudou: q / ESTADOS_TERMINAIS não encontrados');
  return new Function(`${q}\n${terminais}\n${funcao}\nreturn condicaoSobrescrever;`)();
}

descrever('tirado de venda: o servidor da loja recebendo da nuvem (pull)', () => {
  const esquema = `teste_fora_de_venda_${Date.now()}`;
  const pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${esquema}`, max: 2 });
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const COLUNAS = ['id', 'pausado', 'motivo', 'deleted_at', 'updated_at'];
  const condicao = condicaoDoDaemon()('produto_pausa_estoque', new Set(COLUNAS));
  const receber = (l: any) =>
    q(
      `insert into produto_pausa_estoque (id, pausado, motivo, updated_at) values ($1,$2,$3,$4)
       on conflict (id) do update set pausado = excluded.pausado, motivo = excluded.motivo, deleted_at = excluded.deleted_at, updated_at = excluded.updated_at${condicao}`,
      [l.id, l.pausado, l.motivo, l.em],
    );
  const ficou = async (id: string) => (await q('select pausado, motivo from produto_pausa_estoque where id = $1', [id]))[0];

  beforeAll(async () => {
    await q(`create schema ${esquema}`);
    await q(`create table produto_pausa_estoque (id uuid primary key, pausado boolean not null, motivo text, deleted_at timestamptz, updated_at timestamptz)`);
  });
  afterAll(async () => {
    await q(apagarEsquemaDeTeste(esquema)).catch(() => undefined);
    await pool.end();
  });

  const agora = () => new Date();
  const antes = () => new Date(Date.now() - H);

  it('a trava desce mesmo mais velha que a linha que a loja acabou de recalcular', async () => {
    for (const daqui of [{ pausado: false, motivo: null }, { pausado: true, motivo: ESGOTADO }]) {
      const id = randomUUID();
      await receber({ id, ...daqui, em: agora() });
      await receber({ id, pausado: true, motivo: MOTIVO_FORA_DE_VENDA, em: antes() });
      expect(await ficou(id)).toEqual({ pausado: true, motivo: MOTIVO_FORA_DE_VENDA });
    }
  });

  it('a volta à venda desce mesmo mais velha que a trava daqui, como esgotado ou à venda', async () => {
    for (const daNuvem of [{ pausado: false, motivo: null }, { pausado: true, motivo: ESGOTADO }]) {
      const id = randomUUID();
      await receber({ id, pausado: true, motivo: MOTIVO_FORA_DE_VENDA, em: agora() });
      await receber({ id, ...daNuvem, em: antes() });
      expect(await ficou(id)).toEqual(daNuvem);
    }
  });

  it('a pausa comum segue a data, como sempre; e a regra é só desta tabela', async () => {
    const id = randomUUID();
    await receber({ id, pausado: true, motivo: ESGOTADO, em: agora() });
    await receber({ id, pausado: false, motivo: null, em: antes() });
    expect(await ficou(id)).toEqual({ pausado: true, motivo: ESGOTADO });
    await receber({ id, pausado: false, motivo: null, em: new Date(Date.now() + 1_000) });
    expect(await ficou(id)).toEqual({ pausado: false, motivo: null });
    expect(condicao).toContain(MOTIVO_FORA_DE_VENDA);
    for (const tabela of ['produto', 'pedido_externo', 'opcao']) expect(condicaoDoDaemon()(tabela, new Set([...COLUNAS, 'status']))).not.toContain(MOTIVO_FORA_DE_VENDA);
  });
});
