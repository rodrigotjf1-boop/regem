import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../../db/schema';
import { AppError } from '../../../common/errors/app-error';
import { IfoodAvaliacoesPoller } from './ifood-avaliacoes.poller';
import { IfoodService } from './ifood.service';
import { reservarNoConfigDaIntegracao } from '../config-da-integracao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS AVALIAÇÕES DO iFOOD com mais de uma instância da nuvem, contra o Postgres real (auditoria de Integrações, rodada 3):
//  • INT-R2-08: duas instâncias com a mesma marca vencida gravavam as duas a marca e consultavam as duas o iFood no mesmo
//    minuto — a trava (`rodando`) é só do processo e a gravação não conferia a marca lida. Agora a marca é RESERVA por
//    gravação condicional: uma grava, a outra não lê; a marca vale 30 min (quem caiu no meio libera a loja depois).
//  • INT-R1-25: 1.001 avaliações na janela — as 20 páginas somavam mil e a leitura dizia "acabou"; a 1.001ª nunca era lida.
//    Agora o cursor (a mesma janela e a página) fica na integração, a falta vai ao log e a volta seguinte continua dele.
// Cada instância tem o SEU banco (duas conexões) e um iFood de mentira que conta as consultas. A integração é só desta
// empresa: o CI divide o banco entre as specs (nada de varrer as integrações das outras).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('ifood-avaliacoes-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const MIN = 60_000;

/** Uma barreira de `n`: cada um espera os `n` chegarem — força as instâncias a lerem a MESMA marca antes de gravar (V98). */
function barreiraDe(n: number): () => Promise<void> {
  let chegaram = 0;
  let soltar!: () => void;
  const todos = new Promise<void>((r) => (soltar = r));
  return async () => {
    if (++chegaram >= n) soltar();
    await todos;
  };
}

descrever('avaliações do iFood: duas instâncias da nuvem (INT-R2-08, Postgres)', () => {
  let poolA: Pool;
  let poolB: Pool;
  let dbA: any;
  let dbB: any;
  const T = randomUUID();
  let igId = '';
  const avisos: string[] = [];
  const edge = process.env.EDGE_MODE;

  const config = async () => (await poolA.query(`select config from integracao where id = $1`, [igId])).rows[0].config;
  const porConfig = async (c: Record<string, unknown>) => poolA.query(`update integracao set config = $2::jsonb where id = $1`, [igId, JSON.stringify(c)]);

  /** Uma instância: o poller com o seu banco; o iFood lê a integração desta empresa do banco (como o real lê todas). */
  function instancia(pool: Pool, db: any, antesDeSeguir?: () => Promise<void>, ler?: (ig: any, o: any) => Promise<any>) {
    const consultas: number[] = [];
    const ifood: any = {
      integracoesAtivas: async () => {
        const [l] = (await pool.query(`select id, tenant_id, unidade_id, merchant_id, config from integracao where id = $1`, [igId])).rows;
        await antesDeSeguir?.();
        return [{ id: l.id, tenantId: l.tenant_id, unidadeId: l.unidade_id, merchantId: l.merchant_id, clientId: '', clientSecret: '', token: null, config: l.config ?? {} }];
      },
      avaliacoes: async (ig: any, o: any) => {
        consultas.push(Date.now());
        return ler ? ler(ig, o) : { ok: true, status: 200, itens: [] };
      },
    };
    return { poller: new IfoodAvaliacoesPoller(db, ifood), consultas };
  }

  beforeAll(async () => {
    poolA = new Pool({ connectionString: URL_PG, max: 2 });
    poolB = new Pool({ connectionString: URL_PG, max: 2 });
    dbA = drizzle(poolA, { schema });
    dbB = drizzle(poolB, { schema });
    await poolA.query(`insert into empresa (id, nome) values ($1, 'teste avaliações iFood R2-08')`, [T]);
    const [l] = (
      await poolA.query(
        `insert into integracao (tenant_id, canal, ativo, merchant_id, client_id, client_secret, config)
         values ($1, 'ifood', true, 'm-r208', 'cli', 'seg', '{}'::jsonb) returning id`,
        [T],
      )
    ).rows;
    igId = l.id;
  });
  afterAll(async () => {
    if (edge === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edge;
    if (!poolA) return;
    await poolA.query(`delete from integracao where tenant_id = $1`, [T]).catch(() => {});
    await poolA.query(`delete from empresa where id = $1`, [T]).catch(() => {});
    await poolA.end();
    await poolB.end();
  });
  beforeEach(() => {
    delete process.env.EDGE_MODE; // a rotina é da nuvem
    avisos.length = 0;
    jest.spyOn(Logger.prototype, 'warn').mockImplementation((m: any) => void avisos.push(String(m)));
  });
  afterEach(() => jest.restoreAllMocks());

  it('duas instâncias com a MESMA marca vencida: só uma reserva a volta e consulta o iFood (antes, as duas)', async () => {
    const T0 = Date.parse('2026-12-01T12:00:00Z');
    const vencida = new Date(T0 - 31 * MIN).toISOString();
    await porConfig({ atendimentoIfood: { avaliacoes: true }, avaliacoesUltimaVolta: vencida });
    const juntas = barreiraDe(2);
    const a = instancia(poolA, dbA, juntas);
    const b = instancia(poolB, dbB, juntas);
    // As duas leem a marca vencida (a barreira segura até as duas terem lido) e gravam ao mesmo tempo.
    await Promise.all([a.poller.tick(T0), b.poller.tick(T0 + 1000)]);
    expect(a.consultas.length + b.consultas.length).toBe(1);
    // A marca gravada é a de quem consultou; a outra chave do config ficou (V82).
    const c = await config();
    expect(c.avaliacoesUltimaVolta).toBe(new Date(a.consultas.length ? T0 : T0 + 1000).toISOString());
    expect(c.atendimentoIfood).toEqual({ avaliacoes: true });
    expect(avisos).toEqual([]);
  });

  it('a reserva vale 30 min: quem reservou e caiu no meio não trava a loja — aos 10 min ninguém lê, aos 30 min uma lê', async () => {
    const T0 = Date.parse('2026-12-01T13:00:00Z');
    await porConfig({ atendimentoIfood: { avaliacoes: true }, avaliacoesUltimaVolta: new Date(T0 - 40 * MIN).toISOString() });
    // A instância A reserva e "cai" no meio da leitura (o iFood nunca responde a ela).
    const caiu = instancia(poolA, dbA, undefined, () => new Promise(() => undefined));
    void caiu.poller.tick(T0);
    for (let i = 0; i < 50 && (await config()).avaliacoesUltimaVolta !== new Date(T0).toISOString(); i++) await new Promise((r) => setTimeout(r, 20));
    expect((await config()).avaliacoesUltimaVolta).toBe(new Date(T0).toISOString());
    // A B (outro processo) aos 10 min: a marca da A ainda vale — não lê.
    const b = instancia(poolB, dbB);
    await b.poller.tick(T0 + 10 * MIN);
    expect(b.consultas).toHaveLength(0);
    // Aos 30 min a reserva venceu: a B lê (uma vez) e a marca passa a ser dela.
    await b.poller.tick(T0 + 30 * MIN);
    expect(b.consultas).toHaveLength(1);
    expect((await config()).avaliacoesUltimaVolta).toBe(new Date(T0 + 30 * MIN).toISOString());
  });

  it('INT-R1-25: 1.001 avaliações — a 1ª volta lê mil, grava o cursor na integração e AVISA a falta; a de 30 min depois lê a 1.001ª da mesma janela e tira o cursor', async () => {
    const T0 = Date.parse('2026-12-01T14:00:00Z');
    await porConfig({ atendimentoIfood: { avaliacoes: true } });
    // A leitura DE VERDADE (`IfoodService.avaliacoes`) com o iFood de mentira: 1.001 avaliações, 50 por página. Sem `id`
    // (o `lerAvaliacao` pula): o teste mede a leitura e o cursor, não a abertura de caso.
    const pedidas: Array<{ page: number; de: string; ate: string }> = [];
    const servidos: string[] = [];
    const leitura: any = Object.create(IfoodService.prototype);
    leitura.req = async (_ig: any, path: string) => {
      const u = new URL(`https://x${path}`);
      const page = Number(u.searchParams.get('page'));
      pedidas.push({ page, de: String(u.searchParams.get('dateFrom')), ate: String(u.searchParams.get('dateTo')) });
      const inicio = (page - 1) * 50;
      const lote = Array.from({ length: Math.max(0, Math.min(50, 1001 - inicio)) }, (_, i) => ({ codigo: `r${inicio + i}` }));
      servidos.push(...lote.map((x) => x.codigo));
      return { ok: true, status: 200, json: async () => ({ reviews: lote }) };
    };
    const b = instancia(poolB, dbB, undefined, (ig, o) => leitura.avaliacoes(ig, o));

    await b.poller.tick(T0);
    expect(pedidas.map((p) => p.page)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(servidos).toHaveLength(1000);
    expect(servidos).not.toContain('r1000');
    const janela = { dateFrom: pedidas[0].de, dateTo: pedidas[0].ate };
    expect((await config()).avaliacoesCursor).toEqual({ merchantId: 'm-r208', ...janela, pagina: 20 });
    expect(avisos.filter((a) => a.includes('bateu no teto'))).toHaveLength(1);

    // Aos 10 min a marca vale: ninguém lê. Aos 30 min a volta continua do cursor — a MESMA janela, da página 20.
    pedidas.length = 0;
    servidos.length = 0;
    avisos.length = 0;
    await b.poller.tick(T0 + 10 * MIN);
    expect(pedidas).toHaveLength(0);
    await b.poller.tick(T0 + 30 * MIN);
    expect(pedidas.map((p) => p.page)).toEqual([20, 21]);
    expect(pedidas.every((p) => p.de === janela.dateFrom && p.ate === janela.dateTo)).toBe(true);
    expect(servidos).toContain('r1000'); // a 1.001ª
    const c = await config();
    expect(c.avaliacoesCursor).toBeUndefined();
    expect(c.atendimentoIfood).toEqual({ avaliacoes: true });
    expect(avisos).toEqual([]);

    // A janela esgotou: a volta seguinte é uma leitura nova, da página 1.
    pedidas.length = 0;
    await b.poller.tick(T0 + 60 * MIN);
    expect(pedidas[0].page).toBe(1);
  });

  // INT-R4-11 (rodada 4): a página 1 traz 50 avaliações com uma nota 1 que pede caso, e a conexão CAI na página 2. Antes a
  // queda lançava e descartava a página 1: duas voltas, zero casos e nenhum cursor. Com o 503 na mesma página (o controle do
  // auditor) o caso abria uma vez e o cursor ficava. Agora a queda vale o mesmo que o 503.
  const quedaDeRede = () => {
    throw AppError.external('Falha de rede ao falar com o serviço externo.', new TypeError('fetch failed'));
  };
  it.each<[string, string, () => any]>([
    ['a conexão cai', 'queda', quedaDeRede],
    ['controle: HTTP 503', 'h503', () => ({ ok: false, status: 503, json: async () => ({}) })],
  ])('INT-R4-11: %s na página 2 — a nota 1 da página 1 vira caso (uma vez em duas voltas) e o cursor fica; a página 2 respondendo encerra', async (_n, marca, pagina2) => {
    const T0 = Date.parse(marca === 'queda' ? '2026-12-02T15:00:00Z' : '2026-12-02T17:00:00Z');
    await porConfig({ atendimentoIfood: { avaliacoes: true } });
    let falhaNaPagina2 = true;
    const pedidas: number[] = [];
    const leitura: any = Object.create(IfoodService.prototype);
    leitura.req = async (_ig: any, path: string) => {
      const page = Number(new URL(`https://x${path}`).searchParams.get('page'));
      pedidas.push(page);
      if (page === 1) {
        const lote = Array.from({ length: 50 }, (_, i) =>
          i === 7 ? { id: `${marca}-ruim`, score: 1, status: 'NOT_REPLIED' } : { id: `${marca}-${i}`, score: 5, status: 'NOT_REPLIED' },
        );
        return { ok: true, status: 200, json: async () => ({ reviews: lote }) };
      }
      if (falhaNaPagina2) return pagina2();
      return { ok: true, status: 200, json: async () => ({ reviews: [] }) };
    };
    const casos = async () =>
      Number((await poolA.query(`select count(*)::int as n from atendimento_chamado where tenant_id = $1 and externo_id = $2`, [T, `avaliacao:${marca}-ruim`])).rows[0].n);
    const b = instancia(poolB, dbB, undefined, (ig, o) => leitura.avaliacoes(ig, o));

    await b.poller.tick(T0);
    expect(pedidas).toEqual([1, 2]);
    expect(await casos()).toBe(1); // antes, na queda: 0
    const cursor = (await config()).avaliacoesCursor;
    expect(cursor).toMatchObject({ merchantId: 'm-r208', pagina: 1 }); // antes, na queda: sem cursor
    expect(avisos.filter((a) => a.includes('avaliações lidas só até a página 1'))).toHaveLength(1);
    if (marca === 'queda') expect(avisos.find((a) => a.includes('avaliações lidas só até'))).toMatch(/a 2 não respondeu: Falha de rede/);

    // A 2ª volta (30 min depois) cai de novo na página 2: relê do cursor (página 1, a mesma janela), o caso não repete.
    pedidas.length = 0;
    await b.poller.tick(T0 + 30 * MIN);
    expect(pedidas).toEqual([1, 2]);
    expect(await casos()).toBe(1);
    expect((await config()).avaliacoesCursor).toEqual(cursor);

    // A 3ª volta: a página 2 responde (vazia) — a janela acaba e o cursor sai.
    falhaNaPagina2 = false;
    pedidas.length = 0;
    await b.poller.tick(T0 + 60 * MIN);
    expect(pedidas).toEqual([1, 2]);
    expect((await config()).avaliacoesCursor).toBeUndefined();
    expect(await casos()).toBe(1);
  });

  it('INT-R4-11: a conexão cai na 1ª página (sem conteúdo ainda) — nada é tratado e o cursor de antes fica para a volta seguinte', async () => {
    const T0 = Date.parse('2026-12-02T19:00:00Z');
    const cursor = { merchantId: 'm-r208', dateFrom: '2026-11-25T19:00:00Z', dateTo: '2026-12-02T18:00:00Z', pagina: 3 };
    await porConfig({ atendimentoIfood: { avaliacoes: true }, avaliacoesCursor: cursor });
    const leitura: any = Object.create(IfoodService.prototype);
    leitura.req = async () => quedaDeRede();
    const b = instancia(poolB, dbB, undefined, (ig, o) => leitura.avaliacoes(ig, o));
    await b.poller.tick(T0);
    expect(b.consultas).toHaveLength(1);
    expect((await config()).avaliacoesCursor).toEqual(cursor);
    expect(avisos.filter((a) => /avaliações não lidas agora \(Falha de rede/.test(a))).toHaveLength(1);
  });

  // INT-R4-12 (rodada 4): "Avaliações do iFood na fila" desligada ENTRE a leitura da lista de lojas e a reserva da volta.
  // Antes: o banco já dizia desligado, mas a volta reservava, consultava o iFood e abria um caso urgente. Controles do
  // auditor: desligada antes da leitura da lista → zero consultas e zero casos; ligada a volta inteira → uma e um.
  it.each<[string, 'no-meio' | 'antes' | 'nunca', number]>([
    ['desligada entre a lista e a reserva: nenhuma consulta e nenhum caso', 'no-meio', 0],
    ['controle — desligada antes da lista: nenhuma consulta e nenhum caso', 'antes', 0],
    ['controle — ligada a volta inteira: uma consulta e um caso', 'nunca', 1],
  ])('INT-R4-12: %s', async (_n, quando, esperado) => {
    const T0 = Date.parse('2026-12-02T21:00:00Z');
    const desligar = () => poolA.query(`update integracao set config = jsonb_set(config, '{atendimentoIfood,avaliacoes}', 'false'::jsonb) where id = $1`, [igId]);
    await porConfig({ atendimentoIfood: { avaliacoes: true } });
    if (quando === 'antes') await desligar();
    const id = `r412-${quando}`;
    const a = instancia(poolB, dbB, quando === 'no-meio' ? async () => void (await desligar()) : undefined, async () => ({
      ok: true,
      status: 200,
      itens: [{ id, score: 1, status: 'NOT_REPLIED', comment: 'veio frio' }],
    }));
    await a.poller.tick(T0);
    const casos = Number((await poolA.query(`select count(*)::int as n from atendimento_chamado where tenant_id = $1 and externo_id = $2`, [T, `avaliacao:${id}`])).rows[0].n);
    expect({ consultas: a.consultas.length, casos }).toEqual({ consultas: esperado, casos: esperado });
    // A opção desligada continua desligada (a reserva não a reescreve) e a marca da volta só existe se a volta leu.
    const c = await config();
    expect(c.atendimentoIfood.avaliacoes).toBe(quando === 'nunca');
    expect(c.avaliacoesUltimaVolta).toBe(quando === 'nunca' ? new Date(T0).toISOString() : undefined);
  });

  it('a reserva condicional: compara o valor lido (ausente = sem a chave ou `null`), mescla só as suas chaves e tira as pedidas', async () => {
    await porConfig({ outro: 1, velho: true, marca: null });
    // `null` no JSON vale ausente.
    expect(await reservarNoConfigDaIntegracao(dbA, igId, { chave: 'marca', esperado: null }, { marca: 'm1' }, { tirar: ['velho'] })).toEqual({ outro: 1, marca: 'm1' });
    // Quem leu "ausente" antes perde: a chave agora vale 'm1'.
    expect(await reservarNoConfigDaIntegracao(dbB, igId, { chave: 'marca', esperado: undefined }, { marca: 'm2' })).toBeNull();
    // Quem leu 'm1' grava; outra chave gravada no meio por outro escritor fica.
    await poolB.query(`update integracao set config = config || '{"daTela": "x"}'::jsonb where id = $1`, [igId]);
    expect(await reservarNoConfigDaIntegracao(dbB, igId, { chave: 'marca', esperado: 'm1' }, { marca: 'm2' })).toEqual({ outro: 1, marca: 'm2', daTela: 'x' });
    // A integração que não existe: `null`.
    expect(await reservarNoConfigDaIntegracao(dbA, randomUUID(), { chave: 'marca', esperado: null }, { marca: 'm3' })).toBeNull();
  });
});
