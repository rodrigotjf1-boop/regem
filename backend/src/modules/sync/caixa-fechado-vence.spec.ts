import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { SyncService } from './sync.service';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CAIXA FECHADO NÃO REABRE PELO SYNC (FIN-R2-28, auditoria do Financeiro, 29/11/2026). A loja fecha o caixa sem internet; a
// cópia aberta do outro lado recebe um carimbo 10 s depois. Pela data, o fechamento que subia era recusado (a nuvem ficava com o
// caixa aberto) e a cópia aberta da nuvem que descia reabria o caixa da loja, apagando a data do fechamento. Regra: o fechado
// não reabre por uma cópia aberta do outro lado, e o fechado que chega vence mesmo mais velho. Entre dois fechados, a data.
// Postgres real no push (nuvem); o SQL do daemon no pull (loja).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('caixa-fechado-vence.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

const RAIZ = join(__dirname, '..', '..', '..');
const FONTE_DAEMON = readFileSync(join(RAIZ, 'edge', 'sync-daemon.mjs'), 'utf8').replace(/\r\n/g, '\n');

// Cada caso: situação deste lado → a outra ponta manda (com a data: 'nova' ou 'velha') → o que fica.
const CASOS: [string, string, 'nova' | 'velha', string][] = [
  ['fechada', 'aberta', 'nova', 'fechada'], // o fechado não reabre pela cópia aberta "mais nova"
  ['aberta', 'fechada', 'velha', 'fechada'], // o fechamento vence a cópia aberta carimbada depois
  ['aberta', 'aberta', 'nova', 'aberta'], // aberto × aberto: a data, como sempre
  ['fechada', 'fechada', 'nova', 'fechada'], // fechado × fechado: a data (o valor de quem é mais novo)
];

descrever('caixa fechado — a nuvem recebendo da loja (push)', () => {
  let pool: Pool;
  let svc: SyncService;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  const SERVIDOR = randomUUID();
  const ctx = () => ({ tenantId: T, unidadeId: null, equipamentoId: SERVIDOR, token: 'tok-servidor' });

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    svc = new SyncService(drizzle(pool, { schema }) as any);
    await q(`insert into empresa (id, nome) values ($1, 'teste caixa fechado sync')`, [T]);
    await q(`insert into equipamento (id, tenant_id, tipo, nome, token) values ($1,$2,'servidor_local','Servidor',$3)`, [SERVIDOR, T, 'tok-servidor-' + SERVIDOR]);
  });
  afterAll(async () => {
    if (!pool) return;
    await q('delete from sync_push_lock where equipamento_id = $1', [SERVIDOR]).catch(() => undefined);
    await q('delete from caixa_sessao where tenant_id = $1', [T]).catch(() => undefined);
    await q('delete from equipamento where tenant_id = $1', [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  it.each(CASOS)('nuvem "%s", a loja manda "%s" (%s) → fica "%s"', async (aqui, daLoja, data, fica) => {
    const id = randomUUID();
    await q(
      `insert into caixa_sessao (id, tenant_id, status, valor_abertura, fechada_em, valor_informado)
       values ($1, $2, $3, 100, case when $3 = 'fechada' then now() - interval '1 hour' end, case when $3 = 'fechada' then 150 end)`,
      [id, T, aqui],
    );
    await q(`begin; select set_config('regem.sync','on',true);
             update caixa_sessao set updated_at = now() - interval '30 minutes' where id = '${id}'; commit;`);
    const linha = JSON.parse(JSON.stringify((await q('select * from caixa_sessao where id = $1', [id]))[0]));
    const quando = data === 'nova' ? new Date() : new Date(Date.now() - 3_600_000);
    const daLojaLinha =
      daLoja === 'fechada'
        ? { ...linha, status: 'fechada', fechada_em: new Date(Date.now() - 3_700_000).toISOString(), valor_informado: '137.00', updated_at: quando.toISOString() }
        : { ...linha, status: 'aberta', fechada_em: null, valor_informado: null, updated_at: quando.toISOString() };
    await svc.push(ctx() as any, [{ tabela: 'caixa_sessao', linhas: [daLojaLinha] } as any]);
    const [r] = await q('select status, fechada_em from caixa_sessao where id = $1', [id]);
    expect(r.status).toBe(fica);
    // o fechado sempre fica com a data do fechamento
    if (fica === 'fechada') expect(r.fechada_em).not.toBeNull();
  });

  // FIN-R3-12 (mig 523): o fechamento da loja venceu o da nuvem — a contagem que a nuvem PERDEU fica na auditoria daqui.
  it('a contagem do fechamento que perde no sync fica guardada na auditoria (gatilho da caixa_sessao)', async () => {
    const id = randomUUID();
    await q(
      `insert into caixa_sessao (id, tenant_id, status, valor_abertura, fechada_em, valor_informado, valores_informados)
       values ($1, $2, 'fechada', 100, now() - interval '1 hour', 150, '{"dinheiro": 150}')`,
      [id, T],
    );
    await q(`begin; select set_config('regem.sync','on',true);
             update caixa_sessao set updated_at = now() - interval '30 minutes' where id = '${id}'; commit;`);
    const linha = JSON.parse(JSON.stringify((await q('select * from caixa_sessao where id = $1', [id]))[0]));
    await svc.push(ctx() as any, [
      { tabela: 'caixa_sessao', linhas: [{ ...linha, valor_informado: '137.00', valores_informados: { dinheiro: 137 }, updated_at: new Date().toISOString() }] } as any,
    ]);
    expect((await q('select valor_informado::text as v from caixa_sessao where id = $1', [id]))[0].v).toBe('137.00');
    const [aud] = await q(`select acao, tipo, detalhe from audit_log where tenant_id = $1 and entidade_id = $2`, [T, id]);
    expect(aud).toMatchObject({ acao: 'contagem_divergente_no_sync', tipo: 'caixa' });
    expect(Number(aud.detalhe.perdeu.valorInformado)).toBe(150);
    expect(Number(aud.detalhe.ficou.valorInformado)).toBe(137);
  });

  // FIN-R3-12, reteste da rodada 4 (mig 525): a MESMA contagem e o esperado diferente — a troca também fica na trilha, com os dois
  // fechamentos inteiros (contado, esperado e diferença).
  it('a mesma contagem com o esperado diferente também fica na trilha, com os dois fechamentos', async () => {
    const id = randomUUID();
    await q(
      `insert into caixa_sessao (id, tenant_id, status, valor_abertura, fechada_em, valor_informado, valor_esperado, diferenca)
       values ($1, $2, 'fechada', 0, now() - interval '1 hour', 50, 50, 0)`,
      [id, T],
    );
    await q(`begin; select set_config('regem.sync','on',true);
             update caixa_sessao set updated_at = now() - interval '30 minutes' where id = '${id}'; commit;`);
    const linha = JSON.parse(JSON.stringify((await q('select * from caixa_sessao where id = $1', [id]))[0]));
    await svc.push(ctx() as any, [
      { tabela: 'caixa_sessao', linhas: [{ ...linha, valor_esperado: '60.00', diferenca: '-10.00', updated_at: new Date().toISOString() }] } as any,
    ]);
    const [aud] = await q(`select detalhe from audit_log where tenant_id = $1 and entidade_id = $2`, [T, id]);
    expect(aud).toBeTruthy();
    expect(Number(aud.detalhe.perdeu.valorEsperado)).toBe(50);
    expect(Number(aud.detalhe.perdeu.diferenca)).toBe(0);
    expect(Number(aud.detalhe.ficou.valorEsperado)).toBe(60);
    expect(Number(aud.detalhe.ficou.diferenca)).toBe(-10);
    expect(Number(aud.detalhe.ficou.valorInformado)).toBe(50);
  });
});

// O lado do SERVIDOR DA LOJA (pull e restore do sync-daemon): a regra mora em `condicaoSobrescrever` e em `ESTADOS_TERMINAIS`,
// avaliados a partir do TEXTO do arquivo — é exatamente o SQL que o daemon monta.
function condicaoDoDaemon(): (tabela: string, cols: Set<string>) => string {
  const i = FONTE_DAEMON.indexOf('function condicaoSobrescrever(');
  if (i < 0) throw new Error('não achei condicaoSobrescrever no sync-daemon.mjs');
  const funcao = FONTE_DAEMON.slice(i, FONTE_DAEMON.indexOf('\n}\n', i) + 3);
  const q = FONTE_DAEMON.match(/^const q = .*$/m)?.[0];
  const terminais = FONTE_DAEMON.match(/^const ESTADOS_TERMINAIS = .*$/m)?.[0];
  if (!q || !terminais) throw new Error('sync-daemon.mjs mudou: q / ESTADOS_TERMINAIS não encontrados');
  return new Function(`${q}\n${terminais}\n${funcao}\nreturn condicaoSobrescrever;`)();
}

descrever('caixa fechado — o servidor da loja recebendo da nuvem (pull)', () => {
  let pool: Pool;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  let condicao: string;
  const esquema = `teste_caixa_${Date.now()}`;
  const aplicar = (id: string, status: string, updatedAt: Date) =>
    q(
      `insert into caixa_sessao (id, status, fechada_em, updated_at) values ($1, $2, case when $2 = 'fechada' then $3::timestamptz end, $3)
       on conflict (id) do update set status = excluded.status, fechada_em = excluded.fechada_em, updated_at = excluded.updated_at${condicao}`,
      [id, status, updatedAt],
    );

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${esquema}` });
    await q(`create schema ${esquema}`);
    await q(`create table caixa_sessao (id uuid primary key, status text not null, fechada_em timestamptz, updated_at timestamptz)`);
    condicao = condicaoDoDaemon()('caixa_sessao', new Set(['id', 'status', 'fechada_em', 'updated_at']));
  });
  afterAll(async () => {
    if (!pool) return;
    await q(apagarEsquemaDeTeste(esquema)).catch(() => undefined);
    await pool.end();
  });

  it.each(CASOS)('loja "%s", a nuvem manda "%s" (%s) → fica "%s"', async (aqui, daNuvem, data, fica) => {
    const id = randomUUID();
    await aplicar(id, aqui, new Date(Date.now() - 1_800_000)); // a daqui: meia hora atrás
    await aplicar(id, daNuvem, data === 'nova' ? new Date() : new Date(Date.now() - 3_600_000));
    const [r] = await q('select status, fechada_em from caixa_sessao where id = $1', [id]);
    expect(r.status).toBe(fica);
    if (fica === 'fechada') expect(r.fechada_em).not.toBeNull();
  });

  it('a regra do caixa só vale para o caixa (a ordem e a comanda seguem com as delas)', () => {
    const daComanda = condicaoDoDaemon()('comanda', new Set(['id', 'status', 'updated_at']));
    expect(daComanda).not.toContain(`excluded.status = 'fechada' and "comanda".status <> 'fechada'`);
  });
});

// DOIS FECHADOS COM A MESMA DATA (FIN-R3-12, auditoria do Financeiro, rodada 3): a loja e a nuvem fecharam o MESMO caixa com
// contagens diferentes e o mesmo `updated_at`. Pela data nenhum vencia: a nuvem ficava com a dela e a loja com a dela, para
// sempre. Agora o desempate é o mesmo nos dois sentidos — os dois lados terminam com a MESMA contagem.
descrever('caixa fechado dos dois lados com a mesma data — o mesmo vencedor no push e no pull', () => {
  let pool: Pool;
  let loja: Pool;
  let svc: SyncService;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const ql = (s: string, p: any[] = []) => loja.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  const SERVIDOR = randomUUID();
  const esquema = `teste_caixa_empate_${Date.now()}`;
  const COLS = ['id', 'status', 'fechada_em', 'updated_at', 'valor_informado', 'valores_informados', 'obs', 'fechada_por_id', 'valor_esperado', 'diferenca', 'esperado_por_forma', 'diferenca_por_forma'];
  const MESMA_DATA = '2026-11-29T10:00:00.000Z';
  let condicao: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    loja = new Pool({ connectionString: URL_PG, options: `-c search_path=${esquema}` });
    svc = new SyncService(drizzle(pool, { schema }) as any);
    await q(`insert into empresa (id, nome) values ($1, 'teste caixa empate sync')`, [T]);
    await q(`insert into equipamento (id, tenant_id, tipo, nome, token) values ($1,$2,'servidor_local','Servidor',$3)`, [SERVIDOR, T, 'tok-empate-' + SERVIDOR]);
    await ql(`create schema ${esquema}`);
    await ql(
      `create table caixa_sessao (id uuid primary key, status text not null, fechada_em timestamptz, updated_at timestamptz,
        valor_informado numeric, valores_informados jsonb, obs text, fechada_por_id uuid,
        valor_esperado numeric, diferenca numeric, esperado_por_forma jsonb, diferenca_por_forma jsonb)`,
    );
    condicao = condicaoDoDaemon()('caixa_sessao', new Set(COLS));
  });
  afterAll(async () => {
    if (pool) {
      await q('delete from sync_push_lock where equipamento_id = $1', [SERVIDOR]).catch(() => undefined);
      await q('delete from caixa_sessao where tenant_id = $1', [T]).catch(() => undefined);
      await q('delete from equipamento where tenant_id = $1', [T]).catch(() => undefined);
      await q('delete from empresa where id = $1', [T]).catch(() => undefined);
      await pool.end();
    }
    if (loja) {
      await ql(apagarEsquemaDeTeste(esquema)).catch(() => undefined);
      await loja.end();
    }
  });

  type Fechamento = { fechada_em: string; valor_informado: string; dinheiro: number; esperado?: string; diferenca?: string };
  /** A nuvem tem `daNuvem`; a loja manda `daLoja` (push) → o que fica na nuvem. */
  async function noPush(id: string, daNuvem: Fechamento, daLoja: Fechamento) {
    await q(
      `insert into caixa_sessao (id, tenant_id, status, valor_abertura, fechada_em, valor_informado, valores_informados, valor_esperado, diferenca)
       values ($1, $2, 'fechada', 100, $3, $4, $5, $6, $7)`,
      [id, T, daNuvem.fechada_em, daNuvem.valor_informado, JSON.stringify({ dinheiro: daNuvem.dinheiro }), daNuvem.esperado ?? null, daNuvem.diferenca ?? null],
    );
    await q(`begin; select set_config('regem.sync','on',true);
             update caixa_sessao set updated_at = '${MESMA_DATA}' where id = '${id}'; commit;`);
    const linha = JSON.parse(JSON.stringify((await q('select * from caixa_sessao where id = $1', [id]))[0]));
    const daLojaLinha = {
      ...linha,
      fechada_em: daLoja.fechada_em,
      valor_informado: daLoja.valor_informado,
      valores_informados: { dinheiro: daLoja.dinheiro },
      valor_esperado: daLoja.esperado ?? null,
      diferenca: daLoja.diferenca ?? null,
      updated_at: MESMA_DATA,
    };
    await svc.push({ tenantId: T, unidadeId: null, equipamentoId: SERVIDOR, token: 'tok' } as any, [{ tabela: 'caixa_sessao', linhas: [daLojaLinha] } as any]);
    return (await q(`select concat_ws('|', valor_informado::numeric(12,2), valor_esperado::numeric(12,2), diferenca::numeric(12,2)) as v from caixa_sessao where id = $1`, [id]))[0].v as string;
  }
  /** A loja tem `daLoja`; a nuvem manda `daNuvem` (pull, o SQL do daemon) → o que fica na loja. */
  async function noPull(id: string, daNuvem: Fechamento, daLoja: Fechamento) {
    const gravar = (f: Fechamento, onde: string) =>
      ql(
        `insert into caixa_sessao (id, status, fechada_em, updated_at, valor_informado, valores_informados, obs, fechada_por_id, valor_esperado, diferenca)
         values ($1, 'fechada', $2, $3, $4, $5, null, null, $6, $7)
         on conflict (id) do update set status = excluded.status, fechada_em = excluded.fechada_em, updated_at = excluded.updated_at,
           valor_informado = excluded.valor_informado, valores_informados = excluded.valores_informados,
           valor_esperado = excluded.valor_esperado, diferenca = excluded.diferenca${onde}`,
        [id, f.fechada_em, MESMA_DATA, f.valor_informado, JSON.stringify({ dinheiro: f.dinheiro }), f.esperado ?? null, f.diferenca ?? null],
      );
    await gravar(daLoja, '');
    await gravar(daNuvem, condicao);
    return (await ql(`select concat_ws('|', valor_informado::numeric(12,2), valor_esperado::numeric(12,2), diferenca::numeric(12,2)) as v from caixa_sessao where id = $1`, [id]))[0].v as string;
  }

  const CENARIOS: [string, Fechamento, Fechamento][] = [
    ['mesma hora de fechamento, contagens diferentes', { fechada_em: '2026-11-29T09:00:00Z', valor_informado: '150.00', dinheiro: 150 }, { fechada_em: '2026-11-29T09:00:00Z', valor_informado: '137.00', dinheiro: 137 }],
    ['a loja fechou mais tarde', { fechada_em: '2026-11-29T09:00:00Z', valor_informado: '150.00', dinheiro: 150 }, { fechada_em: '2026-11-29T09:05:00Z', valor_informado: '137.00', dinheiro: 137 }],
    ['a nuvem fechou mais tarde', { fechada_em: '2026-11-29T09:05:00Z', valor_informado: '150.00', dinheiro: 150 }, { fechada_em: '2026-11-29T09:00:00Z', valor_informado: '137.00', dinheiro: 137 }],
    // Rodada 4: a MESMA contagem (R$ 50), o mesmo operador e a mesma hora — mas um lado esperava R$ 50 e o outro R$ 60.
    [
      'mesma contagem, esperado diferente (rodada 4)',
      { fechada_em: '2026-11-29T09:00:00Z', valor_informado: '50.00', dinheiro: 50, esperado: '50.00', diferenca: '0.00' },
      { fechada_em: '2026-11-29T09:00:00Z', valor_informado: '50.00', dinheiro: 50, esperado: '60.00', diferenca: '-10.00' },
    ],
  ];

  it.each(CENARIOS)('%s → a nuvem e a loja terminam com a mesma contagem', async (_nome, daNuvem, daLoja) => {
    const id = randomUUID();
    const naNuvem = await noPush(id, daNuvem, daLoja);
    const naLoja = await noPull(id, daNuvem, daLoja);
    expect(naNuvem).toBe(naLoja);
  });

  it('o fechamento mais tarde vence, dos dois lados', async () => {
    const [, daNuvem, daLoja] = CENARIOS[1];
    expect(await noPush(randomUUID(), daNuvem, daLoja)).toBe('137.00');
    expect(await noPull(randomUUID(), daNuvem, daLoja)).toBe('137.00');
    // (sem esperado nem diferença: o `concat_ws` deixa só a contagem)
  });
});
