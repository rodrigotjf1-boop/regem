import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { LicencaService } from './licenca.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DP-4 (conferência da rodada 2 do edge, 30/11/2026 — vizinho do EDGE-R2-14): só a batida do FIM do ciclo (`comSaude`) mede o
// disco. A batida antecipada (ciclo anterior longo, restauração) gravava `disco_livre_mb = null` por cima da medida: entre ela e
// a batida seguinte, a tela do servidor dizia "medição indisponível" e o vigia fechava o "disco baixo" como recuperado para
// reabri-lo um minuto depois — justo nos ciclos longos, quando o disco importa. Postgres real (a regra é o `on conflict`).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('heartbeat-disco-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

descrever('heartbeat — a batida antecipada não apaga o disco medido (DP-4)', () => {
  let pool: Pool;
  let licenca: LicencaService;
  const q = (s: string, p: any[] = []) => pool.query(s, p);
  const criadas: string[] = [];

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    // Só-nuvem, ausente no banco do CI (montado como servidor local): a batida grava nela.
    await q(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
             ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz,
             disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
             recebido_em timestamptz not null default now())`);
    // No CI as specs dividem o banco e mais de dez criam a `edge_heartbeat` cada uma com as SUAS colunas (ERR-329): se outra
    // chegou antes, o `if not exists` não acrescenta nada e o insert do serviço falhava ("ativacao_id não existe"). Garante as
    // colunas que o `heartbeat` grava, qualquer que seja quem criou a tabela.
    for (const [col, tipo] of [
      ['id', 'uuid default gen_random_uuid()'], // o `impressao-fila.spec` cria a tabela sem o id; o Drizzle manda `id` (default)
      ['ativacao_id', 'uuid'], ['tenant_id', 'uuid'], ['unidade_id', 'uuid'], ['versao', 'text'], ['estado', 'text'],
      ['ultimo_sync', 'timestamptz'], ['disco_livre_mb', 'integer'], ['clientes', 'integer'], ['fingerprint', 'text'],
      ['saude', 'jsonb'], ['erro', 'text'], ['recebido_em', 'timestamptz not null default now()'],
    ])
      await q(`alter table edge_heartbeat add column if not exists ${col} ${tipo}`);
    licenca = new LicencaService(drizzle(pool, { schema }) as any, {} as any, {} as any);
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of criadas) {
      await q('delete from edge_status where tenant_id = $1', [t]).catch(() => {});
      await q('delete from edge_heartbeat where tenant_id = $1', [t]).catch(() => {});
      await q('delete from unidade where tenant_id = $1', [t]).catch(() => {});
      await q('delete from empresa where id = $1', [t]).catch(() => {});
    }
    await pool.end();
  });

  const disco = async (eq: string) =>
    (await q('select disco_livre_mb from edge_status where equipamento_id = $1', [eq])).rows[0]?.disco_livre_mb ?? null;

  it('rica com 300 → leve (sem disco) continua 300 → rica que não mediu grava null; edge antigo com o disco vale', async () => {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste disco da batida')`, [t]);
    criadas.push(t);
    const eq = randomUUID();
    const base = { versao: '1.30.17', estado: 'sync_ok' };
    await licenca.heartbeat(t, null, { ...base, comSaude: true, discoLivreMb: 300, saude: {} }, eq);
    expect(await disco(eq)).toBe(300);
    // A batida antecipada do daemon: `comSaude: false` e sem o disco.
    await licenca.heartbeat(t, null, { ...base, comSaude: false }, eq);
    expect(await disco(eq)).toBe(300); // antes: null — "medição indisponível" e o vigia fechava o aviso
    // A do fim do ciclo que não conseguiu medir: null (EDGE-R2-14, nunca 0).
    await licenca.heartbeat(t, null, { ...base, comSaude: true, saude: {} }, eq);
    expect(await disco(eq)).toBeNull();
    // Edge antigo (sem o `comSaude`) que mandou o disco: vale.
    await licenca.heartbeat(t, null, { ...base, discoLivreMb: 120 }, eq);
    expect(await disco(eq)).toBe(120);
  });

  // ===== Auditoria do Edge, PDF 345cb252, frente K: o estado corrente e a amostra de 30 min =====
  const linha = async (eq: string) =>
    (await q('select estado, erro, ultimo_sync, disco_livre_mb, recebido_em from edge_status where equipamento_id = $1', [eq])).rows[0];
  const amostras = async (t: string) =>
    (
      await q(
        'select estado, erro, disco_livre_mb, saude, fingerprint, ultimo_sync from edge_heartbeat where tenant_id = $1 order by recebido_em, id',
        [t],
      )
    ).rows;
  const novaEmpresa = async (nome: string) => {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, nome]);
    criadas.push(t);
    return t;
  };
  /** O instante gravado está a menos de `folgaMs` de `alvoMs` (o Postgres e o teste na mesma máquina). */
  const perto = (d: any, alvoMs: number, folgaMs = 5_000) => d != null && Math.abs(new Date(d).getTime() - alvoMs) < folgaMs;

  // EDGE-R1-127: o daemon mandava `ultimoSync = agora` em TODA batida, também na do ciclo que falhou, e a nuvem gravava por cima.
  it('EDGE-R1-127 (daemon antigo): a batida do ciclo que falhou não vira o "último sync" — fica o do último ciclo em dia', async () => {
    const t = await novaEmpresa('teste ultimo sync 127');
    const eq = randomUUID();
    const emDia = new Date(Date.now() - 8 * 60_000).toISOString(); // "18h00": o último ciclo que deu certo
    await licenca.heartbeat(t, null, { versao: '1.30.17', estado: 'sync_ok', comSaude: true, ultimoSync: emDia, saude: {} }, eq);
    expect(new Date((await linha(eq)).ultimo_sync).toISOString()).toBe(emDia);
    // "18h08": o ciclo falha e o daemon antigo manda a hora desta batida no `ultimoSync`, junto com o erro.
    await licenca.heartbeat(
      t,
      null,
      { versao: '1.30.17', estado: 'erro', erro: 'push: HTTP 502', comSaude: true, ultimoSync: new Date().toISOString(), saude: {} },
      eq,
    );
    const l = await linha(eq);
    expect([l.estado, l.erro]).toEqual(['erro', 'push: HTTP 502']);
    expect(new Date(l.ultimo_sync).toISOString()).toBe(emDia); // antes: a hora da batida que falhou
  });

  it('EDGE-R1-127 (daemon novo): o último ciclo concluído pela idade — com o relógio do PC 3 h adiantado, na hora da nuvem', async () => {
    const t = await novaEmpresa('teste ultimo sync relogio');
    const eq = randomUUID();
    const relogioDoPc = Date.now() + 3 * 3_600_000;
    const corpo = {
      versao: '1.30.19',
      estado: 'erro',
      erro: 'pull: sem rede',
      comSaude: true,
      saude: {},
      batidaEm: new Date(relogioDoPc).toISOString(),
      ultimoSync: new Date(relogioDoPc - 8 * 60_000).toISOString(), // o último ciclo em dia, 8 min antes, no relógio do PC
    };
    await licenca.heartbeat(t, null, corpo, eq);
    const guardado = (await linha(eq)).ultimo_sync;
    expect(perto(guardado, Date.now() - 8 * 60_000)).toBe(true); // antes: 2 h 52 min no futuro (e a frota via "em dia")
    // A batida seguinte sem o último ok (o banco da loja não respondeu a leitura): fica o guardado, nunca null.
    await licenca.heartbeat(t, null, { ...corpo, ultimoSync: null, batidaEm: new Date(relogioDoPc + 60_000).toISOString() }, eq);
    expect(new Date((await linha(eq)).ultimo_sync).getTime()).toBe(new Date(guardado).getTime());
    // A amostra de 30 min leva o mesmo último sync do estado corrente.
    expect((await amostras(t)).map((a: any) => new Date(a.ultimo_sync).getTime())).toEqual([new Date(guardado).getTime()]);
  });

  // EDGE-R1-108: a batida antecipada (ciclo anterior longo, restauração pedida) mandava "sync_ok" sem erro, sem saúde e sem disco —
  // trocava o estado do ciclo que falhou e ocupava a amostra de 30 min, deixando de fora a do fim do ciclo.
  it('EDGE-R1-108: a presença não troca o estado nem o erro e não ocupa a amostra; a do fim do ciclo grava a amostra com a saúde e o disco', async () => {
    const t = await novaEmpresa('teste presenca 108');
    const eq = randomUUID();
    const ok = new Date(Date.now() - 90_000).toISOString();
    // A antecipada do daemon novo: presença.
    await licenca.heartbeat(
      t,
      null,
      { versao: '1.30.19', estado: 'sync_ok', comSaude: false, presenca: true, batidaEm: new Date().toISOString(), ultimoSync: ok },
      eq,
    );
    expect(await amostras(t)).toEqual([]); // antes: a amostra de 30 min sem a saúde e sem o disco
    // O fim do mesmo ciclo: falhou, com a saúde e 9.000 MB livres.
    await licenca.heartbeat(
      t,
      null,
      {
        versao: '1.30.19',
        estado: 'erro',
        erro: 'push: HTTP 502',
        comSaude: true,
        discoLivreMb: 9000,
        saude: { servicos: { pg: 'Running' } },
        fingerprint: 'fp-108',
        batidaEm: new Date().toISOString(),
        ultimoSync: ok,
      },
      eq,
    );
    const lista = await amostras(t);
    expect(lista).toHaveLength(1); // antes: só a da antecipada ("sync_ok", sem nada) — a do fim do ciclo ficava de fora
    expect([lista[0].estado, lista[0].erro, lista[0].disco_livre_mb, lista[0].saude?.servicos?.pg, lista[0].fingerprint]).toEqual([
      'erro',
      'push: HTTP 502',
      9000,
      'Running',
      'fp-108',
    ]);
    // A antecipada do ciclo seguinte pelo daemon ANTIGO (`comSaude: false`, "sync_ok", sem erro, a hora dela no `ultimoSync`).
    await licenca.heartbeat(t, null, { versao: '1.30.17', estado: 'sync_ok', comSaude: false, ultimoSync: new Date().toISOString() }, eq);
    const l = await linha(eq);
    expect([l.estado, l.erro, l.disco_livre_mb]).toEqual(['erro', 'push: HTTP 502', 9000]); // antes: "sync_ok" sem o erro
    expect(perto(l.recebido_em, Date.now())).toBe(true); // a presença conta: o servidor está vivo
    expect(perto(l.ultimo_sync, Date.parse(ok), 1_000)).toBe(true); // e não vira "último sync"
    expect(await amostras(t)).toHaveLength(1);
  });

  // EDGE-R1-107: a janela de 30 min da amostra era da empresa e da loja — na troca do servidor da loja, a batida da máquina velha
  // suprimia a amostra da nova (e vice-versa): o histórico guardava uma só.
  it('EDGE-R1-107: duas máquinas na mesma loja — cada uma com a sua amostra; a mesma máquina dentro dos 30 min, nenhuma nova', async () => {
    const t = await novaEmpresa('teste duas maquinas 107');
    const u = (await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja da troca') returning id`, [t])).rows[0].id;
    const velha = randomUUID();
    const nova = randomUUID();
    const batida = (fp: string) => ({ versao: '1.30.19', estado: 'sync_ok', comSaude: true, saude: {}, discoLivreMb: 5000, fingerprint: fp });
    await licenca.heartbeat(t, u, batida('fp-velha'), velha);
    await licenca.heartbeat(t, u, batida('fp-nova'), nova);
    await licenca.heartbeat(t, u, batida('fp-velha'), velha);
    await licenca.heartbeat(t, u, batida('fp-nova'), nova);
    expect((await amostras(t)).map((a: any) => a.fingerprint)).toEqual(['fp-velha', 'fp-nova']); // antes: ['fp-velha']
  });

  // ===== EDGE-R2-28 (auditoria do Edge R2, PDF cdf7a7e3): a batida fora de ordem =====
  // Duas batidas entregues fora de ordem (a rede segurou a mais velha): a mais nova diz "último ok 06:22:41"; a mais velha, a do
  // ciclo que falhou ("último ok 06:12:41"), chega DEPOIS — e o `coalesce(excluded.ultimo_sync, …)` voltava o último sucesso
  // 10 min para trás. Agora vale o maior instante de sucesso (`greatest`, que ignora o nulo).
  const ultimoSync = async (eq: string) => new Date((await linha(eq)).ultimo_sync).getTime();

  it('EDGE-R2-28 (daemon novo, batidaEm + ultimoSync): a batida mais velha que chega depois não volta o último sync', async () => {
    const t = await novaEmpresa('teste batida fora de ordem r2-28');
    const eq = randomUUID();
    const relogioDoPc = Date.now(); // "06:22:45" no relógio do servidor da loja
    // A batida MAIS NOVA chega primeiro: o ciclo das 06:22:41 deu certo (4 s antes da batida).
    await licenca.heartbeat(
      t,
      null,
      { versao: '1.30.19', estado: 'sync_ok', comSaude: true, saude: {}, batidaEm: new Date(relogioDoPc).toISOString(), ultimoSync: new Date(relogioDoPc - 4_000).toISOString() },
      eq,
    );
    const novo = await ultimoSync(eq);
    expect(perto(novo, Date.now() - 4_000)).toBe(true);
    // A MAIS VELHA chega depois: a do ciclo que falhou às 06:22:41, com o último ok das 06:12:41 (10 min antes).
    await licenca.heartbeat(
      t,
      null,
      {
        versao: '1.30.19',
        estado: 'erro',
        erro: 'push: HTTP 502',
        comSaude: true,
        saude: {},
        batidaEm: new Date(relogioDoPc - 4_000).toISOString(),
        ultimoSync: new Date(relogioDoPc - 4_000 - 10 * 60_000).toISOString(),
      },
      eq,
    );
    expect(await ultimoSync(eq)).toBe(novo); // antes: 10 min para trás (06:22:41 → 06:12:41)
  });

  it('EDGE-R2-28 (daemon antigo, o instante no ultimoSync): a batida mais velha que chega depois não volta o último sync', async () => {
    const t = await novaEmpresa('teste batida fora de ordem antigo r2-28');
    const eq = randomUUID();
    const as062241 = new Date(Date.now() - 60_000).toISOString();
    const as061241 = new Date(Date.now() - 11 * 60_000).toISOString();
    await licenca.heartbeat(t, null, { versao: '1.30.17', estado: 'sync_ok', comSaude: true, ultimoSync: as062241, saude: {} }, eq);
    await licenca.heartbeat(t, null, { versao: '1.30.17', estado: 'sync_ok', comSaude: true, ultimoSync: as061241, saude: {} }, eq);
    expect(new Date((await linha(eq)).ultimo_sync).toISOString()).toBe(as062241); // antes: 06:12:41
    // A batida em dia seguinte (mais nova) continua andando o último sync para a frente.
    const as062341 = new Date(Date.now() - 1_000).toISOString();
    await licenca.heartbeat(t, null, { versao: '1.30.17', estado: 'sync_ok', comSaude: true, ultimoSync: as062341, saude: {} }, eq);
    expect(new Date((await linha(eq)).ultimo_sync).toISOString()).toBe(as062341);
  });

  it('EDGE-R2-28: o maior instante nunca fica no futuro — o relógio adiantado do daemon antigo e o guardado de antes no futuro', async () => {
    const t = await novaEmpresa('teste batida futuro r2-28');
    const eq = randomUUID();
    // O daemon antigo com o relógio do PC 3 h adiantado: o instante dele não passa da hora da nuvem.
    await licenca.heartbeat(
      t,
      null,
      { versao: '1.30.17', estado: 'sync_ok', comSaude: true, ultimoSync: new Date(Date.now() + 3 * 3_600_000).toISOString(), saude: {} },
      eq,
    );
    expect(await ultimoSync(eq)).toBeLessThanOrEqual(Date.now() + 1_000);
    // O guardado de ANTES desta correção, no futuro: a batida em dia seguinte o troca (o `greatest` não o segura)…
    await q(`update edge_status set ultimo_sync = now() + interval '3 hours' where equipamento_id = $1`, [eq]);
    const relogioDoPc = Date.now();
    await licenca.heartbeat(
      t,
      null,
      { versao: '1.30.19', estado: 'sync_ok', comSaude: true, saude: {}, batidaEm: new Date(relogioDoPc).toISOString(), ultimoSync: new Date(relogioDoPc - 8 * 60_000).toISOString() },
      eq,
    );
    const guardado = await ultimoSync(eq);
    expect(perto(guardado, Date.now() - 8 * 60_000)).toBe(true);
    // …e a batida que não diz o último sync (presença) mantém o guardado, como antes.
    await licenca.heartbeat(t, null, { versao: '1.30.19', estado: 'sync_ok', comSaude: false, presenca: true, batidaEm: new Date().toISOString(), ultimoSync: null }, eq);
    expect(await ultimoSync(eq)).toBe(guardado);
  });
});
