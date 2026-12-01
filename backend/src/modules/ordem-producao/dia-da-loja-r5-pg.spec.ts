import { randomBytes, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { OrdemProducaoService } from './ordem-producao.service';
import { ContagemService } from '../contagem/contagem.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O DIA DA LOJA NO AJUSTE DA CONTAGEM E NA ORDEM RECORRENTE (EST-R5-03, auditoria do Estoque, rodada 5) — contra Postgres
// (TEST_PG_URL). O relógio em 01/01/2027 03h30 UTC = 31/12/2026 23h30 em Manaus e 01/01 00h30 no Rio: o ajuste da contagem da loja
// de Manaus gravava `movimento_estoque.data` 01/01, e a 1ª ordem da recorrência criada ali nascia para 01/01 (conferindo a
// SEXTA no dia da semana, não a quinta). Agora vale o dia do fuso gravado da loja (`unidade.timezone`); a filial do Rio, da
// MESMA empresa, segue com o dela. Só o relógio (`Date`) é simulado: os temporizadores do pg seguem os de verdade.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('dia-da-loja-r5-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const SO_O_RELOGIO: any[] = [
  'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
  'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
];
const ENTRE = new Date('2027-01-01T03:30:00Z'); // Manaus 23h30 de 31/12 (quinta) · Rio 00h30 de 01/01 (sexta) — o caso do auditor

descrever('o dia da loja no ajuste da contagem e na ordem recorrente (EST-R5-03)', () => {
  let pool: Pool;
  let db: any;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  let ordens: OrdemProducaoService;
  let contagem: ContagemService;
  let manaus: string;
  let rio: string;
  let quem: string;
  let ficha: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema }) as any;
    ordens = new OrdemProducaoService(db, null as any, auditoria);
    contagem = new (ContagemService as any)(db, eventos, auditoria);
    await q(`insert into empresa (id, nome) values ($1, 'teste dia da loja R5')`, [T]);
    [{ id: manaus }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja Manaus', 'America/Manaus') returning id`, [T]);
    [{ id: rio }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja Rio', 'America/Sao_Paulo') returning id`, [T]);
    [{ id: quem }] = await q(`insert into colaborador (tenant_id, nome) values ($1, 'Bia de teste') returning id`, [T]);
    [{ id: ficha }] = await q(`insert into ficha_tecnica (tenant_id, nome, rendimento) values ($1, 'Molho de teste', 1) returning id`, [T]);
  });
  afterEach(() => jest.useRealTimers());
  afterAll(async () => {
    if (!pool) return;
    for (const t of ['impressao_job', 'ordem_producao', 'tarefa_def', 'equipamento', 'movimento_lote', 'movimento_estoque', 'contagem_item',
      'contagem_execucao', 'contagem_lista_item', 'contagem_lista', 'item_estoque', 'ficha_tecnica', 'colaborador', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  const as = (instante: Date) => jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: instante });
  const minutosAtras = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

  /** Conta 8 onde o sistema tem 10, na lista da loja, com o ajuste ligado; devolve o dia gravado no movimento do ajuste. */
  async function ajusteDaContagem(loja: string) {
    const [{ id: item }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, $2, 'unidade') returning id`, [T, `Arroz ${randomUUID().slice(0, 6)}`]);
    await q(`insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, created_at) values ($1, $2, $3, 'entrada', 10, 'teste', $4::timestamptz)`, [T, loja, item, minutosAtras(120)]);
    const lista: any = await contagem.createLista(T, { nome: `Diária ${loja.slice(0, 4)}`, recorrencia: 'diaria', itemIds: [item] } as any, loja);
    const exec: any = await contagem.iniciarExecucao(T, lista.id, quem, loja);
    await q(`update contagem_execucao set created_at = $2::timestamptz where id = $1`, [exec.id, minutosAtras(60)]);
    const r: any = await contagem.salvarContagem(T, exec.id, quem, { aplicarAjuste: true, itens: [{ itemId: item, contado: 8, contadoEm: minutosAtras(10) }] } as any);
    expect(r).toMatchObject({ ajustados: 1 });
    const movs = await q(`select data::text as d from movimento_estoque where tenant_id = $1 and item_id = $2 and motivo = 'contagem'`, [T, item]);
    expect(movs).toHaveLength(1);
    return movs[0].d as string;
  }

  it('EST-R5-03: o ajuste da contagem da loja de Manaus às 23h30 de 31/12 entra em 31/12; o da loja do Rio, em 01/01', async () => {
    as(ENTRE);
    expect(await ajusteDaContagem(manaus)).toBe('2026-12-31'); // antes: 2027-01-01 (o dia de São Paulo)
    expect(await ajusteDaContagem(rio)).toBe('2027-01-01');
  });

  it('EST-R5-03: a 1ª ordem da recorrência nasce no dia de CADA loja da mesma empresa — e o dia da semana é o da loja', async () => {
    as(ENTRE);
    const recorrencia = (loja: string, extra: Record<string, unknown> = {}) =>
      ordens.criarRecorrencia(T, quem, { fichaId: ficha, quantidadePlanejada: 4, unidade: 'un', titulo: 'Molho de teste', canais: [], ...extra }, loja) as Promise<any>;
    const doRio = await recorrencia(rio);
    const deManaus = await recorrencia(manaus);
    const quinta = await recorrencia(manaus, { recorrenciaTipo: 'semanal', dias: [4] }); // 31/12/2026 é quinta
    const sexta = await recorrencia(manaus, { recorrenciaTipo: 'semanal', dias: [5] }); // 01/01/2027 é sexta
    const dias = async (def: string) =>
      (await q(`select data_producao::text as d from ordem_producao where tenant_id = $1 and tarefa_def_id = $2 order by d`, [T, def])).map((o: any) => o.d);
    expect(await dias(doRio.id)).toEqual(['2027-01-01']);
    expect(await dias(deManaus.id)).toEqual(['2026-12-31']); // antes: ['2027-01-01']
    expect(await dias(quinta.id)).toEqual(['2026-12-31']); // antes: [] (conferia a sexta)
    expect(await dias(sexta.id)).toEqual([]); // antes: ['2027-01-01']
    // A rotina gerar de novo (o job, sem data) não cria outra nem muda o dia.
    expect(await ordens.gerarRecorrentes(T)).toBe(0);
    expect(await dias(deManaus.id)).toEqual(['2026-12-31']);
  });

  it('EST-R5-03: a via em papel da ordem de 31/12 da loja de Manaus sai às 23h30 dela (é a de HOJE ali)', async () => {
    as(ENTRE);
    const [{ id: imp }] = await q(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token) values ($1, $2, 'impressora', 'Impressora de Manaus', $3) returning id`, [T, manaus, randomBytes(12).toString('hex')]);
    const def: any = await ordens.criarRecorrencia(T, quem, { fichaId: ficha, quantidadePlanejada: 2, unidade: 'un', titulo: 'Molho impresso', canais: ['impressao'], impressoraId: imp }, manaus);
    const [o] = await q(`select id, data_producao::text as d from ordem_producao where tenant_id = $1 and tarefa_def_id = $2`, [T, def.id]);
    expect(o.d).toBe('2026-12-31');
    const vias = await q(`select id from impressao_job where tenant_id = $1 and equipamento_id = $2`, [T, imp]);
    expect(vias).toHaveLength(1);
    expect(await ordens.imprimirRecorrentesDoDia(T)).toBe(0); // uma vez só
  });
});
