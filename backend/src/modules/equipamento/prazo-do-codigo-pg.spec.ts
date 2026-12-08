import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import * as servico from './equipamento.service';

const { EquipamentoService } = servico;
type EquipamentoService = servico.EquipamentoService;

/* eslint-disable @typescript-eslint/no-explicit-any */

// EDGE-R1-113 (auditoria do Edge, PDF 345cb252, 07/12/2026; V144) — o contador do pareamento declarava vencido o código que acabava
// de sair: a tela contava `expiraEm − Date.now()` com o relógio do PC (20 min adiantado: "Este código venceu" na hora; 20 min
// atrasado: 35:00). Agora "gerar código" e o código inicial da reativação levam a DURAÇÃO (`validoPorSeg`) junto do vencimento, e a
// tela conta pela duração num relógio monotônico (`frontend/src/lib/prazo-do-codigo.ts`, provado em `check:equipamentos`).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('prazo-do-codigo-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

descrever('EDGE-R1-113 — o código de pareamento leva a duração junto do vencimento', () => {
  let pool: Pool;
  let svc: EquipamentoService;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  const A = randomUUID();
  const modoAntes = process.env.EDGE_MODE;

  const equip = async (tipo: string, nome: string, extra: Record<string, any> = {}) => {
    const cols = { id: randomUUID(), tenant_id: T, unidade_id: A, tipo, nome, token: 'tok-' + randomUUID(), ...extra };
    const nomes = Object.keys(cols);
    await q(`insert into equipamento (${nomes.join(',')}) values (${nomes.map((_, i) => `$${i + 1}`).join(',')})`, Object.values(cols));
    return cols.id as string;
  };

  beforeAll(async () => {
    process.env.EDGE_MODE = 'false';
    pool = new Pool({ connectionString: URL_PG });
    svc = new EquipamentoService(drizzle(pool, { schema }) as any, { registrar: async () => undefined, listarPorEntidade: async () => [] } as any);
    await q(`insert into empresa (id, nome) values ($1, 'teste EDGE-R1-113')`, [T]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1, $2, 'Loja A')`, [A, T]);
  });
  afterAll(async () => {
    if (modoAntes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = modoAntes;
    if (!pool) return;
    await q('delete from equipamento where tenant_id = $1', [T]).catch(() => undefined);
    await q('delete from unidade where tenant_id = $1', [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  it('gerar código: a API dá 15 min — `validoPorSeg` = 900 e o vencimento gravado é o mesmo da resposta', async () => {
    const pdv = await equip('pdv', 'Caixa 1');
    const antes = Date.now();
    const r: any = await svc.gerarCodigo(T, pdv, null, 'gerente');
    expect(r.validoPorSeg).toBe(900); // antes: só o `expiraEm` — a tela dependia do relógio do PC
    expect((servico as any).CODIGO_VALE_MS).toBe(15 * 60_000);
    const fim = new Date(r.expiraEm).getTime();
    expect(fim - antes).toBeGreaterThanOrEqual(900_000 - 1);
    expect(fim - Date.now()).toBeLessThanOrEqual(900_000);
    const [gravado] = await q('select pareamento_expira_em from equipamento where id = $1', [pdv]);
    expect(new Date(gravado.pareamento_expira_em).getTime()).toBe(fim);
  });

  it('o código inicial da reativação também leva a duração; a volta sem código (terminal de ponto), nenhuma', async () => {
    const pdv = await equip('pdv', 'Caixa revogado', { ativo: false, revogado_em: new Date() });
    const r: any = await svc.reativar(T, pdv, null, 'gerente');
    expect(String(r.codigo)).toMatch(/^\d{6}$/);
    expect(r.validoPorSeg).toBe(900);
    const ponto = await equip('terminal_ponto', 'Ponto revogado', { ativo: false, revogado_em: new Date() });
    const semCodigo: any = await svc.reativar(T, ponto, null, 'gerente');
    expect(semCodigo.codigo).toBeNull();
    expect(semCodigo.validoPorSeg).toBeNull();
  });
});
