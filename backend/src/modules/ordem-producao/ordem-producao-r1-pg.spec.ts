import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FichasService } from '../fichas/fichas.service';
import { ProducaoService } from '../producao/producao.service';
import { OrdemProducaoService } from './ordem-producao.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE (prompt único, "Rodada 1" — EST-R1-36, 37 e 38), contra o Postgres real (TEST_PG_URL), com os serviços de
// verdade (fichas, produção e ordem):
//  • EST-R1-36: a ficha que rende 1 kg com porção de 100 g — a ordem de UMA porção movimentava 100 kg de farinha e 100 kg de massa;
//  • EST-R1-37: a ordem assinada como NÃO concluída reabria pelo "Iniciar" de uma tela aberta e a conclusão total movimentava estoque;
//  • EST-R1-38: a recorrência criada de novo com a resposta perdida nascia em dobro — duas ordens de 4 em cada dia.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('ordem-producao-r1-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('ordem de produção — auditoria do Estoque R1 (36, 37, 38)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const fichas = new FichasService(db, auditoria);
  const producao = new ProducaoService(db, auditoria);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const PIN = '4321';

  afterAll(async () => {
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  }, 120_000);

  async function empresa(nome: string) {
    const t = (await q(`insert into empresa (nome) values ($1) returning id`, [`teste ${nome}`]))[0].id as string;
    empresas.push(t);
    const loja = (await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [t]))[0].id as string;
    await q(`insert into colaborador (tenant_id, nome, pin_hash) values ($1, 'Cozinheira', $2)`, [t, await bcrypt.hash(PIN, 4)]);
    const farinha = (await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Farinha', 'kg') returning id`, [t]))[0].id as string;
    const massa = (await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Massa', 'kg') returning id`, [t]))[0].id as string;
    const svc = new OrdemProducaoService(db, producao, auditoria);
    const movimentos = async () =>
      (await q(
        `select i.nome, m.tipo, m.quantidade::float8 as q from movimento_estoque m join item_estoque i on i.id = m.item_id
          where m.tenant_id = $1 order by i.nome, m.tipo`,
        [t],
      )) as { nome: string; tipo: string; q: number }[];
    return { t, loja, farinha, massa, svc, movimentos };
  }

  // A ficha do auditor, pela API (o serviço): rende 1 kg, consome 1 kg de farinha, porção de 100 g.
  async function fichaDaMassa(e: Awaited<ReturnType<typeof empresa>>, porcao: { porcaoTamanho?: number; porcaoUnidade?: string } = { porcaoTamanho: 100, porcaoUnidade: 'g' }) {
    const f: any = await fichas.create(e.t, {
      nome: 'Massa de pão',
      rendimento: 1,
      rendimentoUnidade: 'kg',
      ...porcao,
      ingredientes: [{ insumoNome: 'Farinha', itemId: e.farinha, quantidade: 1, unidade: 'kg', fatorCorrecao: 1, custoUnitario: 5 } as any],
    } as any);
    return f.id as string;
  }

  describe('EST-R1-36 — a porção vai para a unidade do rendimento', () => {
    it('ficha de 1 kg com porção de 100 g: concluir UMA porção movimenta 0,1 kg de farinha e 0,1 kg de massa (antes: 100 e 100)', async () => {
      const e = await empresa('porcao 100 g');
      const ficha = await fichaDaMassa(e);
      const ordem: any = await e.svc.criar(e.t, null as any, {
        fichaId: ficha, itemSaidaId: e.massa, quantidadePlanejada: 1, unidade: 'porção', dataProducao: '2026-12-05', unidadeId: e.loja, liberar: true,
      });
      const r: any = await e.svc.concluir(e.t, ordem.id, { tipo: 'total', pin: PIN });
      expect(r.status).toBe('concluida_total');
      expect(await e.movimentos()).toEqual([
        { nome: 'Farinha', tipo: 'saida', q: 0.1 },
        { nome: 'Massa', tipo: 'entrada', q: 0.1 },
      ]);
    });

    it('o controle do auditor: a porção já em kg (0,1 kg) dá a mesma conta', async () => {
      const e = await empresa('porcao 0,1 kg');
      const ficha = await fichaDaMassa(e, { porcaoTamanho: 0.1, porcaoUnidade: 'kg' });
      const ordem: any = await e.svc.criar(e.t, null as any, {
        fichaId: ficha, itemSaidaId: e.massa, quantidadePlanejada: 1, unidade: 'porção', dataProducao: '2026-12-05', unidadeId: e.loja, liberar: true,
      });
      await e.svc.concluir(e.t, ordem.id, { tipo: 'total', pin: PIN });
      expect(await e.movimentos()).toEqual([
        { nome: 'Farinha', tipo: 'saida', q: 0.1 },
        { nome: 'Massa', tipo: 'entrada', q: 0.1 },
      ]);
    });

    it('a porção que não se converte no rendimento (100 ml numa ficha em kg) é recusada ao gravar a ficha e ao criar a ordem', async () => {
      const e = await empresa('porcao sem conversao');
      const erroFicha: any = await fichaDaMassa(e, { porcaoTamanho: 100, porcaoUnidade: 'ml' }).catch((x) => x);
      expect(erroFicha?.status).toBe(400);
      expect(erroFicha?.message).toMatch(/não se converte em kg/);
      // A ficha gravada antes da regra (direto no banco): a ordem é recusada, nada se movimenta.
      const ficha = await fichaDaMassa(e, {});
      await q(`update ficha_tecnica set porcao_tamanho = 100, porcao_unidade = 'ml' where id = $1`, [ficha]);
      const erroOrdem: any = await e.svc
        .criar(e.t, null as any, { fichaId: ficha, quantidadePlanejada: 1, dataProducao: '2026-12-05', unidadeId: e.loja })
        .catch((x) => x);
      expect(erroOrdem?.status).toBe(400);
      expect(Number((await q(`select count(*)::int as n from ordem_producao where tenant_id = $1`, [e.t]))[0].n)).toBe(0);
      expect(await e.movimentos()).toEqual([]);
    });

    it('editar a porção confere contra o rendimento que vai valer; a ficha sem porção segue em fichas inteiras', async () => {
      const e = await empresa('porcao editar');
      const ficha = await fichaDaMassa(e, {});
      const erro: any = await fichas.update(e.t, ficha, { porcaoTamanho: 2, porcaoUnidade: 'litro' } as any).catch((x) => x);
      expect(erro?.status).toBe(400);
      const ok: any = await fichas.update(e.t, ficha, { porcaoTamanho: 250, porcaoUnidade: 'gramas' } as any);
      expect([Number(ok.porcaoTamanho), ok.porcaoUnidade]).toEqual([250, 'grama']);
      const sem: any = await fichas.update(e.t, ficha, { porcaoTamanho: null } as any);
      expect(sem.porcaoTamanho).toBeNull();
      // Sem porção: 1 = a ficha inteira (1 kg).
      const ordem: any = await e.svc.criar(e.t, null as any, { fichaId: ficha, itemSaidaId: e.massa, quantidadePlanejada: 1, dataProducao: '2026-12-05', unidadeId: e.loja, liberar: true });
      await e.svc.concluir(e.t, ordem.id, { tipo: 'total', pin: PIN });
      expect(await e.movimentos()).toEqual([
        { nome: 'Farinha', tipo: 'saida', q: 1 },
        { nome: 'Massa', tipo: 'entrada', q: 1 },
      ]);
    });
  });

  describe('EST-R1-37 — a ordem só inicia do que está a fazer', () => {
    it('assinada como NÃO concluída: o "Iniciar" da tela aberta é 409, a conclusão total segue recusada e nada se movimenta', async () => {
      const e = await empresa('nao concluida reabre');
      const ficha = await fichaDaMassa(e, {});
      const ordem: any = await e.svc.criar(e.t, null as any, { fichaId: ficha, itemSaidaId: e.massa, quantidadePlanejada: 1, dataProducao: '2026-12-05', unidadeId: e.loja, liberar: true });
      await e.svc.concluir(e.t, ordem.id, { tipo: 'nao', pin: PIN, motivo: 'faltou farinha' });
      const iniciar: any = await e.svc.iniciar(e.t, ordem.id).catch((x) => x);
      expect(iniciar?.status).toBe(409); // antes: reabria em produção
      expect(iniciar?.response?.code).toBe('ORDEM_MUDOU');
      expect(iniciar?.response?.ordem?.status).toBe('nao_concluida');
      const concluir: any = await e.svc.concluir(e.t, ordem.id, { tipo: 'total', pin: PIN }).catch((x) => x);
      expect(concluir?.status).toBe(400);
      const [o] = await q(`select status, motivo from ordem_producao where id = $1`, [ordem.id]);
      expect(o).toEqual({ status: 'nao_concluida', motivo: 'faltou farinha' });
      expect(await e.movimentos()).toEqual([]); // antes: saída de farinha e entrada de massa
      // Cancelar por cima do desfecho também não: o motivo e quem assinou ficam.
      const cancelar: any = await e.svc.cancelar(e.t, null as any, ordem.id, 'outro').catch((x) => x);
      expect(cancelar?.status).toBe(409);
      expect((await q(`select status, motivo from ordem_producao where id = $1`, [ordem.id]))[0]).toEqual({ status: 'nao_concluida', motivo: 'faltou farinha' });
    });

    it('planejada e liberada iniciam; em produção, aguardando lançamento e cancelada são 409', async () => {
      const e = await empresa('iniciar estados');
      const ficha = await fichaDaMassa(e, {});
      const nova = async (liberar: boolean) =>
        (await e.svc.criar(e.t, null as any, { fichaId: ficha, quantidadePlanejada: 1, dataProducao: '2026-12-05', unidadeId: e.loja, liberar })) as any;
      const planejada = await nova(false);
      expect(((await e.svc.iniciar(e.t, planejada.id)) as any).status).toBe('em_producao');
      expect(((await e.svc.iniciar(e.t, planejada.id).catch((x) => x)) as any)?.status).toBe(409); // já em produção
      const liberada = await nova(true);
      expect(((await e.svc.iniciar(e.t, liberada.id)) as any).status).toBe('em_producao');
      const impressa = await nova(true);
      await e.svc.concluir(e.t, impressa.id, { tipo: 'total', viaImpressa: true });
      expect(((await e.svc.iniciar(e.t, impressa.id).catch((x) => x)) as any)?.status).toBe(409);
      const cancelada = await nova(true);
      await e.svc.cancelar(e.t, null as any, cancelada.id, 'não vai');
      expect(((await e.svc.iniciar(e.t, cancelada.id).catch((x) => x)) as any)?.status).toBe(409);
    });
  });

  describe('EST-R1-38 — a recorrência reenviada não duplica a produção', () => {
    async function cenario(nome: string) {
      const e = await empresa(nome);
      const ficha = await fichaDaMassa(e, {});
      const corpo = (extra: Record<string, unknown> = {}) => ({
        fichaId: ficha, quantidadePlanejada: 4, unidade: 'unidade', canais: ['linha_tempo'], titulo: 'Massa de pão', unidadeId: e.loja, ...extra,
      });
      const ordensDe = async (dia: string) =>
        (await q(`select quantidade_planejada::float8 as q from ordem_producao where tenant_id = $1 and data_producao = $2`, [e.t, dia])).map((r: any) => r.q);
      const defs = async () => Number((await q(`select count(*)::int as n from tarefa_def where tenant_id = $1 and origem = 'recorrente'`, [e.t]))[0].n);
      return { ...e, corpo, ordensDe, defs };
    }

    it('perder a resposta e repetir na mesma gaveta (a mesma chave): UMA definição e uma ordem de 4 em cada dia (antes: duas e duas)', async () => {
      const c = await cenario('recorrencia reenviada');
      const chave = randomUUID();
      const a: any = await c.svc.criarRecorrencia(c.t, null as any, c.corpo({ chave }));
      const b: any = await c.svc.criarRecorrencia(c.t, null as any, c.corpo({ chave }));
      expect(b.id).toBe(a.id);
      expect(await c.defs()).toBe(1);
      await c.svc.gerarRecorrentes(c.t, '2026-12-10');
      await c.svc.gerarRecorrentes(c.t, '2026-12-11');
      expect(await c.ordensDe('2026-12-10')).toEqual([4]);
      expect(await c.ordensDe('2026-12-11')).toEqual([4]);
    });

    it('a mesma chave com OUTRO conteúdo é 409 com o que foi gravado — e não cria a segunda', async () => {
      const c = await cenario('recorrencia reenviada diferente');
      const chave = randomUUID();
      await c.svc.criarRecorrencia(c.t, null as any, c.corpo({ chave }));
      const erro: any = await c.svc.criarRecorrencia(c.t, null as any, c.corpo({ chave, quantidadePlanejada: 6 })).catch((x) => x);
      expect(erro?.status).toBe(409);
      expect(erro?.response?.code).toBe('RECORRENCIA_JA_CRIADA');
      expect(erro?.message).toMatch(/4 unidade de Massa de pão/);
      const outraHora: any = await c.svc.criarRecorrencia(c.t, null as any, c.corpo({ chave, horaInicio: '09:00' })).catch((x) => x);
      expect(outraHora?.status).toBe(409);
      expect(await c.defs()).toBe(1);
    });

    it('duas chamadas JUNTAS com a mesma chave criam uma definição só; chaves diferentes (ou sem chave) seguem duas', async () => {
      const c = await cenario('recorrencia junta');
      const chave = randomUUID();
      const [a, b]: any[] = await Promise.all([
        c.svc.criarRecorrencia(c.t, null as any, c.corpo({ chave })),
        c.svc.criarRecorrencia(c.t, null as any, c.corpo({ chave })),
      ]);
      expect(b.id).toBe(a.id);
      expect(await c.defs()).toBe(1);
      await c.svc.criarRecorrencia(c.t, null as any, c.corpo({ chave: randomUUID() }));
      await c.svc.criarRecorrencia(c.t, null as any, c.corpo());
      expect(await c.defs()).toBe(3);
    });
  });
});
