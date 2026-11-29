import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { ForbiddenException } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { TefService } from './tef.service';
import { TefController } from './tef.controller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A COBRANÇA DA MAQUININHA VAI UMA VEZ E O RESULTADO NÃO SE PERDE — auditoria do Financeiro, rodada 2 (29/11/2026):
//  • FIN-R2-27: dois ciclos do agente liam a mesma pendente e a mandavam duas vezes ao pinpad. Agora a lista vem reservada.
//  • FIN-R2-26: o "aprovado" que não chegou à API virava "negado" no agente, e a API recusava a mesma resposta repetida.
//  • FIN-R2-25: o PDV, sem conseguir ler o pagamento por 4 min, marcava "cancelado" uma cobrança JÁ aprovada.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('tef-maquininha-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('a cobrança da maquininha vai uma vez e o resultado não se perde (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();
  const svc = new TefService(db, { registrar: async () => undefined } as any);
  const ctrl = new TefController(svc) as any; // `as any`: a spec também roda contra o código antigo (a prova de que falhava)
  const ctx = { tenantId: T, unidadeId: null, equipamentoId: randomUUID(), token: 'x' } as any;
  const caixa = { tenantId: T, colaboradorId: randomUUID(), categoria: 'execucao' } as any;
  const gerente = { tenantId: T, colaboradorId: randomUUID(), categoria: 'gerente' } as any;
  const nova = async (status = 'pendente') =>
    (await q(`insert into pagamento_tef (tenant_id, valor, forma, status) values ($1, 45.90, 'debito', $2) returning id`, [T, status]))[0].id as string;
  const situacao = async (id: string) => (await q(`select status, nsu from pagamento_tef where id = $1`, [id]))[0];

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'teste maquininha uma vez')`, [T]);
  });
  afterAll(async () => {
    await q(`delete from pagamento_tef where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from tef_config where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  it('FIN-R2-30: ligar o TEF pela tela não troca o provedor (configuração da distribuição) e "false" em texto não liga', async () => {
    await q(`insert into tef_config (tenant_id, unidade_id, ativo, provedor) values ($1, null, false, 'sitef')`, [T]);
    await ctrl.setConfig(gerente, { ativo: true, provedor: 'mock' }); // o corpo que a tela mandava com a leitura falhando
    expect((await q(`select ativo, provedor from tef_config where tenant_id = $1`, [T]))[0]).toEqual({ ativo: true, provedor: 'sitef' });
    await ctrl.setConfig(gerente, { ativo: 'false' });
    expect((await q(`select ativo from tef_config where tenant_id = $1`, [T]))[0].ativo).toBe(false);
  });

  it('FIN-R2-27: dois ciclos do agente pedem as pendentes juntos — a cobrança sai UMA vez, já reservada', async () => {
    const id = await nova();
    const [a, b] = await Promise.all([ctrl.pendentes(ctx), ctrl.pendentes(ctx)]);
    const vezes = [...(a as any[]), ...(b as any[])].filter((p) => p.id === id).length;
    expect(vezes).toBe(1);
    expect((await situacao(id)).status).toBe('processando');
    // O resultado da maquininha vale para a reservada.
    await ctrl.resultado(ctx, id, { status: 'aprovado', nsu: '901' });
    expect(await situacao(id)).toEqual({ status: 'aprovado', nsu: '901' });
  });

  it('FIN-R2-26: a MESMA resposta repetida (a primeira se perdeu na rede) é aceita; outra resposta continua recusada', async () => {
    const id = await nova();
    await svc.resultado(T, id, { status: 'aprovado', nsu: '902' });
    await expect((svc as any).resultado(T, id, { status: 'aprovado', nsu: '902' })).resolves.toMatchObject({ status: 'aprovado', nsu: '902' });
    await expect(svc.resultado(T, id, { status: 'negado', nsu: '902' })).rejects.toThrow('não está pendente');
    expect(await situacao(id)).toEqual({ status: 'aprovado', nsu: '902' });
  });

  it('FIN-R2-25: o PDV que desiste da espera NÃO cancela a cobrança já aprovada — recebe a situação de verdade', async () => {
    const id = await nova();
    await svc.resultado(T, id, { status: 'aprovado', nsu: '903' });
    const r: any = await ctrl.cancelar(caixa, id, { soPendente: true });
    expect(r).toMatchObject({ cancelado: false, status: 'aprovado', nsu: '903' });
    expect(await situacao(id)).toEqual({ status: 'aprovado', nsu: '903' });
  });

  it('FIN-R2-25: a cobrança que a maquininha já pegou (processando) também não é cancelada pela espera do PDV', async () => {
    const id = await nova('processando');
    expect(await ctrl.cancelar(caixa, id, { soPendente: true })).toMatchObject({ cancelado: false, status: 'processando' });
  });

  it('FIN-R2-25 (controle): a que a maquininha ainda não pegou é cancelada pela espera do PDV', async () => {
    const id = await nova();
    expect(await ctrl.cancelar(caixa, id, { soPendente: true })).toMatchObject({ cancelado: true, status: 'cancelado' });
  });

  it('cancelar à mão uma cobrança já aprovada: o caixa não pode; o gestor pode (depois de conferir na maquininha)', async () => {
    const id = await nova();
    await svc.resultado(T, id, { status: 'aprovado', nsu: '904' });
    await expect(ctrl.cancelar(caixa, id, {})).rejects.toBeInstanceOf(ForbiddenException);
    expect((await situacao(id)).status).toBe('aprovado');
    await expect(ctrl.cancelar(gerente, id, {})).resolves.toMatchObject({ status: 'cancelado' });
  });
});

// O agente da loja (scripts/tef-worker.mjs é ESM — roda num node à parte, com a API e o pinpad de mentira).
describe('o agente TEF da loja (FIN-R2-26 e FIN-R2-27)', () => {
  const rodar = (roteiro: string) => {
    const mod = join(__dirname, '..', '..', '..', 'scripts', 'tef-worker.mjs').replace(/\\/g, '/');
    const code = `import { criarAgenteTef, ErroDaApi } from 'file:///${mod.replace(/^\//, '')}';
      const chamadas = []; const cobradas = []; const guardados = {};
      const resultados = {
        lista: () => Object.entries(guardados).map(([id, r]) => ({ id, r })),
        tem: (id) => id in guardados, guardar: (id, r) => { guardados[id] = r; }, tirar: (id) => { delete guardados[id]; },
      };
      let falharEntrega = 0; let pendentes = [{ id: 'p1', forma: 'debito', valor: '45.90' }];
      const api = async (caminho, op = {}) => {
        chamadas.push((op.method ?? 'GET') + ' ' + caminho + (op.body ? ' ' + op.body.status + ' ' + (op.body.nsu ?? '') : ''));
        if (caminho === '/tef/pendentes') return pendentes;
        if (falharEntrega > 0) { falharEntrega--; throw new TypeError('fetch failed'); }
        return {};
      };
      const cobrar = async (pag) => { cobradas.push(pag.id); await new Promise((r) => setTimeout(r, 30)); return { status: 'aprovado', nsu: '777' }; };
      const silencio = { log() {}, error() {} };
      const agente = criarAgenteTef({ api, cobrar, resultados, log: silencio });
      ${roteiro}
      process.stdout.write(JSON.stringify({ chamadas, cobradas, guardados }));`;
    return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code]).toString()) as {
      chamadas: string[];
      cobradas: string[];
      guardados: Record<string, any>;
    };
  };

  it('o "aprovado" que não chegou à API NÃO vira "negado": fica guardado e vai de novo, com o mesmo NSU', () => {
    // A API reservou a cobrança (ela não volta na lista); a entrega do resultado cai uma vez na rede.
    const r = rodar(`falharEntrega = 1; await agente.tick(); pendentes = []; await agente.tick();`);
    expect(r.cobradas).toEqual(['p1']); // a maquininha foi chamada uma vez só
    expect(r.chamadas.filter((c) => c.startsWith('POST'))).toEqual(['POST /tef/p1/resultado aprovado 777', 'POST /tef/p1/resultado aprovado 777']);
    expect(r.chamadas.some((c) => c.includes('negado'))).toBe(false);
    expect(r.guardados).toEqual({});
  });

  it('com a API antiga (sem reserva) listando a mesma pendente e a entrega caindo de novo, a maquininha não é chamada outra vez', () => {
    const r = rodar(`falharEntrega = 2; await agente.tick(); await agente.tick();`);
    expect(r.cobradas).toEqual(['p1']);
    expect(r.guardados).toEqual({ p1: { status: 'aprovado', nsu: '777' } }); // segue guardado para a próxima volta
  });

  it('dois ciclos ao mesmo tempo: a cobrança vai UMA vez à maquininha', () => {
    const r = rodar(`await Promise.all([agente.tick(), agente.tick()]);`);
    expect(r.cobradas).toEqual(['p1']);
  });
});
