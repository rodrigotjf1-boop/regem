import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { acharEntregador, recusaDoAcerto, resumoDoPagamento, type LinhaDoAcerto } from '../mister/mister-acoes-entregador';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { EntregadorService } from './entregador.service';
import { EntregadorController } from './entregador.controller';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from '../../auth/roles.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { AcertoEntregadorService } from '../delivery/acerto-entregador.service';
import { FinanceiroService } from '../financeiro/financeiro.service';
import { hojeISO } from '../../common/data';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// PAGAR O ENTREGADOR NÃO PAGA EM DOBRO (ERR-565, 22/11/2026). O fechamento não tem índice único desde a mig 207 (um período
// pode ter vários acertos): quem impede pagar duas vezes é a marca no pedido. Dois pedidos juntos liam os mesmos pedidos antes
// de qualquer um marcar, e uma falha no meio deixava o fechamento sem a sangria. As tabelas são só da nuvem: o teste aplica as
// três migrations delas (o banco do CI é o de uma loja).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('pagar-entregador-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const MIG = (a: string) => join(__dirname, '../../../../database/migrations', a);

descrever('pagar o entregador (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 8 });
  const db = drizzle(pool, { schema }) as any;
  // No banco dividido do CI, a instrução pode cair em impasse com a migration ou a limpeza de outra spec (ERR-570). Cada uma aqui
  // é sozinha na transação: repetir é seguro.
  const q = async (s: string, p: any[] = []) => (await repetirNaCorridaDeCatalogo(() => pool.query(s, p))).rows;
  const svc = new EntregadorService(db, {} as any, {} as any);
  const empresas: string[] = [];

  beforeAll(async () => {
    // 203 (o raio), 210 (o lote por entregador) e 527 (o aviso da portaria): as colunas que a configuração lê e grava.
    for (const a of ['202_entregador_pagamento.sql', '205_entregador_perfil_pagamento.sql', '207_entregador_fechamento_periodo.sql', '203_entregador_raio_chegada.sql', '210_entregador_saida_rastreio.sql', '527_aviso_portaria.sql']) {
      await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIG(a), 'utf8'))));
    }
  });
  afterAll(async () => {
    if (empresas.length) {
      await pool.query('delete from pedido_externo where tenant_id = any($1::uuid[])', [empresas]).catch(() => {});
      await pool.query('delete from entregador_fechamento where tenant_id = any($1::uuid[])', [empresas]).catch(() => {});
      await pool.query('delete from entregador_perfil_pagamento where tenant_id = any($1::uuid[])', [empresas]).catch(() => {});
      await pool.query('delete from entregador_config where tenant_id = any($1::uuid[])', [empresas]).catch(() => {});
      await pool.query('delete from lancamento_caixa where tenant_id = any($1::uuid[])', [empresas]).catch(() => {});
      await pool.query('delete from caixa_sessao where tenant_id = any($1::uuid[])', [empresas]).catch(() => {});
      await pool.query('delete from colaborador where tenant_id = any($1::uuid[])', [empresas]).catch(() => {});
      await pool.query('delete from unidade where tenant_id = any($1::uuid[])', [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  /** Uma loja com o caixa de entregas aberto e um entregador com 3 entregas de R$ 8 ainda sem acerto. */
  async function montar() {
    const t = (await q(`insert into empresa (nome) values ('teste pagar entregador') returning id`))[0].id as string;
    empresas.push(t);
    const p = (await q(`insert into colaborador (tenant_id, nome) values ($1, 'Moto Um') returning id`, [t]))[0].id as string;
    await q(
      `insert into entregador_perfil_pagamento (tenant_id, colaborador_id, modelo, base_taxa, periodicidade) values ($1, $2, 'so_taxas', 'real', 'dia')`,
      [t, p],
    );
    await q(`insert into caixa_sessao (tenant_id, status, origem) values ($1, 'aberta', 'delivery')`, [t]);
    for (let i = 0; i < 3; i++) {
      await q(
        `insert into pedido_externo (tenant_id, canal, tipo, status, total, taxa_entrega, entregador_id, concluido_em)
         values ($1, 'cardapio', 'entrega', 'concluido', 40, 8, $2, now())`,
        [t, p],
      );
    }
    return { t, p };
  }
  const contas = async (t: string) => ({
    fechamentos: (await q(`select count(*)::int as n from entregador_fechamento where tenant_id = $1`, [t]))[0].n,
    sangrias: (await q(`select count(*)::int as n, coalesce(sum(valor), 0)::float8 as v from lancamento_caixa where tenant_id = $1 and categoria = 'pagamento_entregador'`, [t]))[0],
    semAcerto: (await q(`select count(*)::int as n from pedido_externo where tenant_id = $1 and entregador_fechamento_id is null`, [t]))[0].n,
  });

  it('o Mister lê o acerto e paga por este serviço (etapa 2 de 24/11): as linhas têm o que as conferências dele leem', async () => {
    const { t, p } = await montar();
    // `listarEntregadores` é do DeliveryService: aqui, o entregador da empresa montada.
    const comLista = new EntregadorService(db, { listarEntregadores: async () => [{ id: p, nome: 'Moto Um' }] } as any, {} as any);
    const [l] = (await comLista.fechamentoEntregadores(t)) as LinhaDoAcerto[];
    expect(l).toMatchObject({ colaboradorId: p, nome: 'Moto Um', modelo: 'so_taxas', entregas: 3, diaria: 0, taxas: 2400, total: 2400, turnoAberto: true, pagoNoTurno: false, pagoCentavos: 0 });
    expect(acharEntregador([l], 'moto um')).toEqual({ linha: l });
    expect(recusaDoAcerto(l)).toBeNull();
    const hoje = hojeISO();
    expect(resumoDoPagamento(l)).toBe(
      `Pagar R$ 24,00 a Moto Um (só taxas: 3 entregas de ${hoje.slice(8, 10)}/${hoje.slice(5, 7)}; taxas R$ 24,00). Sai como sangria do caixa de entregas, e essas entregas ficam acertadas.`,
    );
    expect(await comLista.pagarEntregador(t, null, p)).toMatchObject({ ok: true, entregas: 3, total: 2400, fechamentoId: expect.any(String) });
    const [depois] = (await comLista.fechamentoEntregadores(t)) as LinhaDoAcerto[];
    expect(depois).toMatchObject({ entregas: 0, total: 0, pagoNoTurno: true, pagoCentavos: 2400 });
    expect(recusaDoAcerto(depois)).toBe('Moto Um já foi pago neste turno do caixa de entregas (R$ 24,00). Um novo pagamento só no próximo turno.');
  });

  // O AVISO DO "FINALIZAR E PAGAR" (AE-10, a frente do acerto do entregador): "Depois de receber as comandas" é o pagamento com as
  // comandas que ele ainda tem em aberto finalizadas — a mesma `calcular`, cada comanda como uma entrega, com a taxa dela. O
  // recebimento conclui o pedido agora (o caminho inteiro, pelo "Finalizar", está em `delivery/acerto-entregador-pg.spec.ts`); aqui,
  // a conclusão é a que o pagamento lê. As comandas e a soma por forma são as do acerto (`emAbertoParaOPagamento`, que só lê).
  describe('o que ele tem em aberto com a loja (AE-10)', () => {
    /** O pedido de entrega a receber, que saiu com ele e ainda não voltou à loja. */
    const emAberto = async (t: string, p: string, o: { status: string; total: number; taxa: number; forma: string; trocoPara: number | null }) =>
      (
        await q(
          `insert into pedido_externo (tenant_id, canal, tipo, status, total, taxa_entrega, entregador_id, forma_pagamento, troco_para, pago,
                                       status_pagamento, despachado_em, entregue_em)
           values ($1, 'cardapio', 'entrega', $3, $4, $5, $2, $6, $7, false, 'na_entrega', now(), case when $3 = 'entregue' then now() end)
           returning id`,
          [t, p, o.status, o.total, o.taxa, o.forma, o.trocoPara],
        )
      )[0].id as string;

    it('"Depois de receber" é o que o pagamento paga depois que as comandas em aberto são finalizadas', async () => {
      const { t, p } = await montar();
      const acerto = new AcertoEntregadorService(db, {} as any, {} as any);
      const comAcerto = new EntregadorService(
        db,
        { listarEntregadores: async () => [{ id: p, nome: 'Moto Um' }] } as any,
        {} as any,
        undefined,
        undefined,
        undefined,
        undefined,
        acerto,
      );
      // Além das 3 entregas concluídas de R$ 8: R$ 40 em dinheiro com troco para R$ 50 (taxa R$ 6) e R$ 30 no crédito (taxa R$ 7,50).
      const a = await emAberto(t, p, { status: 'entregue', total: 40, taxa: 6, forma: 'dinheiro', trocoPara: 50 });
      const b = await emAberto(t, p, { status: 'despachado', total: 30, taxa: 7.5, forma: 'Crédito', trocoPara: null });

      const [antes] = await comAcerto.fechamentoEntregadores(t);
      expect(antes).toMatchObject({ entregas: 3, diaria: 0, taxas: 2400, total: 2400 });
      expect(antes.emAberto).toEqual({
        comandas: 2,
        apresentar: 80,
        formas: [
          { grupo: 'dinheiro', rotulo: 'Dinheiro', apresentar: 50 },
          { grupo: 'credito', rotulo: 'Crédito', apresentar: 30 },
        ],
        incompleto: false,
      });
      expect(antes.depoisDeReceber).toEqual({ entregas: 5, diaria: 0, taxas: 3750, total: 3750 });

      await q(`update pedido_externo set status = 'concluido', pago = true, status_pagamento = 'aprovado', concluido_em = now() where id = any($1::uuid[])`, [
        [a, b],
      ]);
      const [depois] = await comAcerto.fechamentoEntregadores(t);
      expect(depois).toMatchObject({ entregas: 5, taxas: 3750, total: 3750, depoisDeReceber: null });
      expect(depois.emAberto).toEqual({ comandas: 0, apresentar: 0, formas: [], incompleto: false });
      expect(await comAcerto.pagarEntregador(t, null, p)).toMatchObject({ entregas: 5, taxas: 3750, total: 3750 });
    });

    it('o pedido pago e o de outro entregador não entram; sem o serviço do acerto, o fechamento diz que não leu', async () => {
      const { t, p } = await montar();
      const outro = (await q(`insert into colaborador (tenant_id, nome) values ($1, 'Moto Dois') returning id`, [t]))[0].id as string;
      await emAberto(t, outro, { status: 'entregue', total: 25, taxa: 5, forma: 'dinheiro', trocoPara: null });
      await q(
        `insert into pedido_externo (tenant_id, canal, tipo, status, total, taxa_entrega, entregador_id, forma_pagamento, pago, status_pagamento, entregue_em)
         values ($1, 'cardapio', 'entrega', 'entregue', 36, 4, $2, 'pix', true, 'aprovado', now())`,
        [t, p],
      );
      const lista = { listarEntregadores: async () => [{ id: p, nome: 'Moto Um' }] } as any;
      const comAcerto = new EntregadorService(db, lista, {} as any, undefined, undefined, undefined, undefined, new AcertoEntregadorService(db, {} as any, {} as any));
      const [l] = await comAcerto.fechamentoEntregadores(t);
      expect(l).toMatchObject({ entregas: 3, total: 2400, emAberto: { comandas: 0, apresentar: 0, formas: [], incompleto: false }, depoisDeReceber: null });
      const [semAcerto] = await new EntregadorService(db, lista, {} as any).fechamentoEntregadores(t);
      expect(semAcerto).toMatchObject({ entregas: 3, total: 2400, emAberto: null, depoisDeReceber: null });
    });
  });

  it('paga uma vez: fechamento, sangria e os pedidos marcados; pagar de novo diz que não há nada', async () => {
    const { t, p } = await montar();
    expect(await svc.pagarEntregador(t, null, p)).toMatchObject({ ok: true, entregas: 3, total: 2400 });
    expect(await contas(t)).toEqual({ fechamentos: 1, sangrias: { n: 1, v: 24 }, semAcerto: 0 });
    await expect(svc.pagarEntregador(t, null, p)).rejects.toThrow('Nada a pagar');
    expect((await contas(t)).sangrias.n).toBe(1);
  });

  it('o segundo pagamento espera a trava do entregador e, depois dela, não acha o que pagar', async () => {
    const { t, p } = await montar();
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query('select 1 from colaborador where id = $1 for no key update', [p]);
      const eu = (await c.query('select pg_backend_pid() as pid')).rows[0].pid;
      const pagando = svc.pagarEntregador(t, null, p);
      pagando.catch(() => undefined);
      let preso = false;
      for (let i = 0; i < 100 && !preso; i++) {
        preso = (await q(`select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [eu]))[0].n > 0;
        if (!preso) await new Promise((r) => setTimeout(r, 30));
      }
      expect(preso).toBe(true);
      // Enquanto ele espera, os pedidos são acertados: ele tem de ler DEPOIS da trava.
      await c.query(`update pedido_externo set entregador_fechamento_id = gen_random_uuid() where tenant_id = $1`, [t]);
      await c.query('commit');
      await expect(pagando).rejects.toThrow('Nada a pagar');
      expect((await contas(t)).sangrias.n).toBe(0);
    } finally {
      c.release();
    }
  });

  it('vários cliques juntos pagam uma vez só', async () => {
    const { t, p } = await montar();
    const r = await Promise.allSettled(Array.from({ length: 6 }, () => svc.pagarEntregador(t, null, p)));
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(await contas(t)).toEqual({ fechamentos: 1, sangrias: { n: 1, v: 24 }, semAcerto: 0 });
  });

  it('a falha no meio não deixa fechamento sem sangria nem pedido marcado', async () => {
    const { t, p } = await montar();
    const comFalha = Object.create(db);
    comFalha.transaction = (fn: any) =>
      db.transaction((tx: any) => {
        const falso = Object.create(tx);
        falso.execute = (consulta: any) => {
          const texto = JSON.stringify(consulta?.queryChunks ?? '');
          if (texto.includes('insert into lancamento_caixa')) throw new Error('falha na sangria');
          return tx.execute(consulta);
        };
        return fn(falso);
      });
    const quebrado = new EntregadorService(comFalha, {} as any, {} as any);
    await expect(quebrado.pagarEntregador(t, null, p)).rejects.toThrow('falha na sangria');
    expect(await contas(t)).toEqual({ fechamentos: 0, sangrias: { n: 0, v: 0 }, semAcerto: 3 });
  });

  describe('a loja do lançamento', () => {
    const financeiro = new FinanceiroService(db, { registrar: async () => undefined } as any, {} as any);
    const loja = async (t: string, nome: string) => (await q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id`, [t, nome]))[0].id as string;
    const lojaDaSangria = async (t: string) =>
      (await q(`select unidade_id from lancamento_caixa where tenant_id = $1 and categoria = 'pagamento_entregador'`, [t]))[0].unidade_id as string | null;
    const pedidosDaLoja = (t: string, ...lojas: (string | null)[]) =>
      Promise.all(
        lojas.map((l, i) =>
          q(`update pedido_externo set unidade_id = $2 where id = (select id from pedido_externo where tenant_id = $1 order by id offset $3 limit 1)`, [t, l, i]),
        ),
      );
    const saidasDaDre = async (t: string, l: string | null) => {
      const hoje = hojeISO();
      const dre: any = await financeiro.dreCaixa(t, hoje, hoje, l);
      return dre.despesas.find((d: any) => d.categoria === 'Entregadores')?.valor ?? 0; // o grupo dos gastos (mig 640), no lugar do nome técnico
    };

    it('a sessão com loja: grava a loja da sessão, mesmo com pedido de outra', async () => {
      const { t, p } = await montar();
      const [a, b] = [await loja(t, 'Loja A'), await loja(t, 'Loja B')];
      await q(`update caixa_sessao set unidade_id = $2 where tenant_id = $1`, [t, a]);
      await pedidosDaLoja(t, b, b, b);
      await svc.pagarEntregador(t, null, p);
      expect(await lojaDaSangria(t)).toBe(a);
    });

    it('a sessão sem loja (como o caixa de entregas nasce): vale a loja dos pedidos, e o relatório da loja passa a contar', async () => {
      const { t, p } = await montar();
      const [a, b] = [await loja(t, 'Loja A'), await loja(t, 'Loja B')];
      await pedidosDaLoja(t, a, a, a);
      await svc.pagarEntregador(t, null, p);
      expect(await lojaDaSangria(t)).toBe(a);
      expect(await saidasDaDre(t, a)).toBe(24);
      expect(await saidasDaDre(t, b)).toBe(0);
      expect(await saidasDaDre(t, null)).toBe(24); // em "todas", uma vez só
    });

    it('a sessão sem loja e pedidos de duas lojas: fica sem loja, sem atribuir por palpite, e segue em "todas"', async () => {
      const { t, p } = await montar();
      const [a, b] = [await loja(t, 'Loja A'), await loja(t, 'Loja B')];
      await pedidosDaLoja(t, a, a, b);
      await svc.pagarEntregador(t, null, p);
      expect(await lojaDaSangria(t)).toBeNull();
      expect(await saidasDaDre(t, a)).toBe(0);
      expect(await saidasDaDre(t, null)).toBe(24);
    });

    it('a sessão e os pedidos sem loja (empresa de uma loja antiga): fica sem loja, como sempre', async () => {
      const { t, p } = await montar();
      await svc.pagarEntregador(t, null, p);
      expect(await lojaDaSangria(t)).toBeNull();
      expect(await saidasDaDre(t, null)).toBe(24);
    });
  });

  // O aviso da PORTARIA (Q5, mig 527): nasce desligado; só desligado, 2, 3 ou 5 minutos; AUSENTE MANTÉM (V16 — a tela antiga
  // não manda o campo e não pode desligar o aviso); o inválido é recusado e não muda nada.
  it('a configuração do aviso da portaria: desligado, 2, 3 ou 5; ausente mantém; o resto é recusado', async () => {
    const t = (await q(`insert into empresa (nome) values ('teste config da portaria') returning id`))[0].id as string;
    empresas.push(t);
    expect((await svc.configPagamento(t)).avisoPortariaMin).toBe(0);
    let c: any = await svc.salvarConfigPagamento(t, { modelo: 'so_taxas', avisoPortariaMin: 3 });
    expect(c.avisoPortariaMin).toBe(3);
    c = await svc.salvarConfigPagamento(t, { modelo: 'so_taxas', raioChegadaM: 40 });
    expect(c).toMatchObject({ avisoPortariaMin: 3, raioChegadaM: 40 });
    c = await svc.salvarConfigPagamento(t, { modelo: 'so_taxas', avisoPortariaMin: 0 });
    expect(c.avisoPortariaMin).toBe(0);
    await expect(svc.salvarConfigPagamento(t, { modelo: 'so_taxas', avisoPortariaMin: 4 })).rejects.toThrow('desligado, 2, 3 ou 5 minutos');
    expect((await svc.configPagamento(t)).avisoPortariaMin).toBe(0);
  });

  it('sem o caixa de entregas aberto não paga', async () => {
    const { t, p } = await montar();
    await q(`update caixa_sessao set status = 'fechada' where tenant_id = $1`, [t]);
    await expect(svc.pagarEntregador(t, null, p)).rejects.toThrow('Abra o caixa de entregas');
    expect(await contas(t)).toEqual({ fechamentos: 0, sangrias: { n: 0, v: 0 }, semAcerto: 3 });
  });

  // RELATÓRIO POR ENTREGADOR, DA LOJA EM USO (REL-R1-05, auditoria de Relatórios R1, 07/12/2026): a rota passava a loja do
  // CADASTRO (`user.unidadeId`) — o presidente com a Loja A escolhida recebia a rede inteira — e o tempo das saídas não olhava
  // a loja. Mora aqui porque o relatório lê as tabelas só da nuvem que esta spec cria (ERR-451, ERR-606). A chamada passa pela
  // ROTA de verdade: os argumentos saem dos decoradores do Nest (`@CurrentUser()`, `@UnidadeAtual()`, `@Query()`).
  describe('relatório por entregador: a loja em uso (REL-R1-05)', () => {
    const DIA = '2026-09-10';
    const br = (relogio: string) => `${DIA} ${relogio}-03`;
    let t: string, A: string, B: string, p: string;
    const comLista = () => new EntregadorService(db, { listarEntregadores: async () => [{ id: p, nome: 'Moto Um' }] } as any, {} as any);

    /** Chama o método da rota como o Nest chama: cada argumento pelo seu decorador. */
    function pelaRota(metodo: 'relatorio', req: any) {
      const rota: any = new EntregadorController(comLista(), {} as any, {} as any);
      const meta: Record<string, any> = Reflect.getMetadata(ROUTE_ARGS_METADATA, EntregadorController, metodo) ?? {};
      const ctx: any = { switchToHttp: () => ({ getRequest: () => req }) };
      const args: any[] = [];
      for (const [chave, m] of Object.entries(meta)) {
        if (m.factory) args[m.index] = m.factory(m.data, ctx);
        else if (chave.startsWith('4:')) args[m.index] = req.query?.[m.data]; // RouteParamtypes.QUERY
        else throw new Error(`argumento da rota sem tratamento no teste: ${chave}`);
      }
      return rota[metodo](...args);
    }
    const req = (user: any, loja?: string) => ({ user, headers: loja ? { 'x-unidade-id': loja } : {}, query: { inicio: DIA, fim: DIA } });
    const presidente = () => ({ tenantId: t, colaboradorId: 'p', categoria: 'presidente', unidadeId: null });
    const gerenteDaA = () => ({ tenantId: t, colaboradorId: 'g', categoria: 'gerente', unidadeId: A });
    const resumo = (r: any) => ({
      totais: r.totais,
      linhas: r.entregadores.map((l: any) => ({ entregas: l.entregas, ganhos: l.ganhosCentavos, ciclos: l.ciclos, tempo: l.tempoMedioSeg, bairros: l.bairros })),
    });

    beforeAll(async () => {
      t = (await q(`insert into empresa (nome) values ('teste relatório do entregador por loja') returning id`))[0].id as string;
      empresas.push(t);
      A = (await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [t]))[0].id as string;
      B = (await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [t]))[0].id as string;
      p = (await q(`insert into colaborador (tenant_id, nome) values ($1, 'Moto Um') returning id`, [t]))[0].id as string;
      await q(`insert into entregador_perfil_pagamento (tenant_id, colaborador_id, modelo, base_taxa, periodicidade) values ($1, $2, 'so_taxas', 'real', 'dia')`, [t, p]);
      const saida = async (de: string, ate: string, paradas: number) =>
        (await q(
          `insert into entregador_saida (tenant_id, colaborador_id, status, total_paradas, criado_em, concluida_em)
           values ($1, $2, 'concluida', $3, $4::timestamptz, $5::timestamptz) returning id`,
          [t, p, paradas, br(de), br(ate)],
        ))[0].id as string;
      const entrega = (loja: string | null, taxa: number, bairro: string, quando: string, saidaId: string | null) =>
        q(
          `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, taxa_entrega, endereco_bairro, entregador_id, concluido_em, saida_id)
           values ($1, $2, 'cardapio', 'entrega', 'concluido', 40, $3, $4, $5, $6::timestamptz, $7)`,
          [t, loja, taxa, bairro, p, br(quando), saidaId],
        );
      // O MESMO entregador nas duas lojas, no mesmo dia (horário de Brasília):
      const s1 = await saida('11:50:00', '12:30:00', 2); // 40 min, só a Loja A
      await entrega(A, 8, 'Centro A', '12:00:00', s1);
      await entrega(A, 8, 'Centro A', '12:20:00', s1);
      const s2 = await saida('22:10:00', '22:30:00', 1); // 20 min, só a Loja B — às 22h30 de Brasília já é dia 11 em UTC
      await entrega(B, 10, 'Bairro B', '22:25:00', s2);
      const s3 = await saida('16:00:00', '17:00:00', 2); // 60 min, um pedido de cada loja (entregador sem loja fixa)
      await entrega(A, 8, 'Vila A', '16:20:00', s3);
      await entrega(B, 10, 'Bairro B', '16:50:00', s3);
      await entrega(null, 5, 'Sem loja', '18:00:00', null); // pedido sem loja: só no total (como os outros relatórios — V48)
    });
    afterAll(async () => {
      await pool.query('delete from entregador_saida where tenant_id = any($1::uuid[])', [empresas]).catch(() => {});
    });

    it('a Loja A soma só a A (o tempo da saída dividida pela parte da A); a B só a B; o total, as duas', async () => {
      // Com "Ver valores em R$" (o último argumento): os ganhos de cada loja.
      const r = async (loja: string | null) => resumo(await comLista().relatorioEntregadores(t, DIA, DIA, loja, true));
      // Loja A: 3 entregas (R$ 24 de taxa); saídas 1 (inteira: 2.400 s, 2 paradas) e 3 (metade: 1.800 s, 1 parada) → 1.400 s.
      expect(await r(A)).toEqual({
        totais: { entregadores: 1, entregas: 3, ganhosCentavos: 2400, tempoMedioSeg: 1400 },
        linhas: [{ entregas: 3, ganhos: 2400, ciclos: 2, tempo: 1400, bairros: [{ bairro: 'Centro A', n: 2 }, { bairro: 'Vila A', n: 1 }] }],
      });
      // Loja B: 2 entregas (R$ 20); saídas 2 (inteira: 1.200 s, 1 parada) e 3 (metade: 1.800 s, 1 parada) → 1.500 s.
      expect(await r(B)).toEqual({
        totais: { entregadores: 1, entregas: 2, ganhosCentavos: 2000, tempoMedioSeg: 1500 },
        linhas: [{ entregas: 2, ganhos: 2000, ciclos: 2, tempo: 1500, bairros: [{ bairro: 'Bairro B', n: 2 }] }],
      });
      // Total: as 6 entregas (com a sem loja), as 3 saídas inteiras (7.200 s ÷ 5 paradas = 1.440 s) — A + B = o total das saídas.
      const total = await r(null);
      expect(total.totais).toEqual({ entregadores: 1, entregas: 6, ganhosCentavos: 4900, tempoMedioSeg: 1440 });
      expect(total.linhas[0]).toMatchObject({ entregas: 6, ganhos: 4900, ciclos: 3, tempo: 1440 });
    });

    it('pela rota: o presidente com a Loja A escolhida recebe a A; com "todas", o total; o gerente da A nunca recebe a B', async () => {
      const entregas = async (r: any) => (await pelaRota('relatorio', r)).totais.entregas;
      expect(await entregas(req(presidente(), A))).toBe(3);
      expect(await entregas(req(presidente(), B))).toBe(2);
      expect(await entregas(req(presidente(), 'todas'))).toBe(6);
      expect(await entregas(req(gerenteDaA(), B))).toBe(3); // o cabeçalho de outra loja não vale para quem é de uma loja
      expect(await entregas(req(gerenteDaA()))).toBe(3);
      // Quem não é presidente e não tem loja (cadastro incompleto) não vê nada da rede.
      // (sem "Ver valores em R$" no token: os ganhos vêm nulos — L2, o caso abaixo)
      const semLoja = await pelaRota('relatorio', req({ tenantId: t, colaboradorId: 'x', categoria: 'supervisao', unidadeId: null }, 'todas'));
      expect(semLoja.totais).toEqual({ entregadores: 0, entregas: 0, ganhosCentavos: null, tempoMedioSeg: null });
    });

    // L2 da auditoria de Relatórios R1 (lateral da frente C, 07/12/2026): a rota abre para a EXECUÇÃO e a supervisão com a
    // permissão "Delivery" e mandava os ganhos em R$ a todos — a tela mostrava "Ganhos no período" e a coluna "Ganhos" a quem
    // não tem "Ver valores em R$". Agora o servidor manda os ganhos nulos e `verFinanceiro: false`; as contagens e o tempo
    // seguem iguais.
    it('L2: sem "Ver valores em R$", nenhum valor em R$ na resposta (por entregador e no total); com ela, os ganhos', async () => {
      const execucaoDaA = { tenantId: t, colaboradorId: 'e', categoria: 'execucao', unidadeId: A, permissoes: { delivery: true } };
      // A rota abre para a execução com só "Delivery" — as guardas de verdade, com os metadados da rota.
      const reflector = new Reflector();
      const ctx: any = {
        getHandler: () => EntregadorController.prototype.relatorio,
        getClass: () => EntregadorController,
        switchToHttp: () => ({ getRequest: () => ({ user: execucaoDaA }) }),
      };
      expect(new RolesGuard(reflector).canActivate(ctx)).toBe(true);
      expect(new PermissoesGuard(reflector).canActivate(ctx)).toBe(true);

      /** Toda folha numérica da resposta, com o caminho (sem os índices das listas). */
      const folhas = (x: any, caminho = '', saida: string[] = []): string[] => {
        if (Array.isArray(x)) x.forEach((y) => folhas(y, caminho, saida));
        else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) folhas(v, caminho ? `${caminho}.${k}` : k, saida);
        else if (typeof x === 'number') saida.push(caminho);
        return saida;
      };
      const CONTAGENS = ['entregadores.entregas', 'entregadores.dias', 'entregadores.tempoMedioSeg', 'entregadores.ciclos', 'entregadores.bairros.n', 'totais.entregadores', 'totais.entregas', 'totais.tempoMedioSeg'];

      const semValores = [
        execucaoDaA,
        { tenantId: t, colaboradorId: 's', categoria: 'supervisao', unidadeId: A, permissoes: { delivery: true, ver_financeiro: false } },
        { tenantId: t, colaboradorId: 'g', categoria: 'gerente', unidadeId: A, permissoes: { delivery: true } },
      ];
      for (const user of semValores) {
        const r = await pelaRota('relatorio', req(user));
        expect([...new Set(folhas(r))].filter((c) => !CONTAGENS.includes(c))).toEqual([]);
        expect(r.totais).toEqual({ entregadores: 1, entregas: 3, ganhosCentavos: null, tempoMedioSeg: 1400 });
        expect(r.entregadores.map((l: any) => [l.entregas, l.ganhosCentavos, l.tempoMedioSeg])).toEqual([[3, null, 1400]]);
        expect(r.verFinanceiro).toBe(false);
      }
      // Quem tem "Ver valores em R$" (gerente da A, presidente com a A no seletor): os ganhos, os mesmos de antes.
      const comValores = [
        req({ tenantId: t, colaboradorId: 'g', categoria: 'gerente', unidadeId: A, permissoes: { delivery: true, ver_financeiro: true } }),
        req({ ...presidente(), permissoes: { ver_financeiro: true } }, A),
      ];
      for (const pedido of comValores) {
        const r = await pelaRota('relatorio', pedido);
        expect(r.verFinanceiro).toBe(true);
        expect(r.totais).toEqual({ entregadores: 1, entregas: 3, ganhosCentavos: 2400, tempoMedioSeg: 1400 });
        expect(r.entregadores[0].ganhosCentavos).toBe(2400);
      }
    });
  });

  // OS DIAS DO RELATÓRIO POR ENTREGADOR PELO INTERVALO NA COLUNA (lateral L3 da auditoria de Relatórios R1, 08/12/2026): as
  // entregas, os bairros, os dias trabalhados e as saídas comparavam a data convertida NA coluna — `(concluido_em at time zone
  // …)::date between` — e a V48 pede o intervalo sobre a própria coluna (`noPeriodoDeDias`), a regra da R2 de Desempenho
  // (DES-R1-25). Correção de regra, não de número: a prova é (1) a GUARDA sobre o código (no fim do arquivo, reprova no antigo)
  // e (2) a EQUIVALÊNCIA com a cópia literal das consultas antigas, com a sessão do banco em três fusos, nas viradas do dia — a
  // entrega e a saída às 00:00:00 entram, às 23:59:59,500 entram, as da véspera e do dia seguinte não —, com e sem a loja.
  describe('relatório por entregador: os dias pelo intervalo na coluna (L3, V48)', () => {
    const DIA = '2026-09-10';
    const DIARIA = 1000; // a diária conta pelos dias trabalhados: os ganhos provam também os "dias"
    let t: string, A: string, B: string, p: string;
    const instante = (relogio: string) => `${relogio}-03`; // horário de Brasília

    /** As consultas ANTIGAS do `relatorioEntregadores` (cópia literal: a data convertida na coluna), montadas como o serviço monta. */
    const antigo = async (conexao: Pool, ini: string, fim: string, loja: string | null) => {
      const sel = async (s: string, extra: any[] = []) => (await conexao.query(s, [t, ini, fim, ...extra])).rows;
      const uni = loja ? `and unidade_id = $4` : '';
      const daLoja = loja ? [loja] : [];
      const [q1] = await sel(
        `select entregador_id,
             count(*)::int entregas,
             coalesce(round(sum(coalesce(taxa_entrega, 0)) * 100), 0)::bigint taxas_centavos,
             count(distinct (concluido_em at time zone 'America/Sao_Paulo')::date)::int dias
      from pedido_externo
      where tenant_id = $1 and entregador_id is not null and status = 'concluido'
        and (concluido_em at time zone 'America/Sao_Paulo')::date between $2::date and $3::date
        ${uni}
      group by entregador_id`,
        daLoja,
      );
      const q2 = await sel(
        `select entregador_id, coalesce(nullif(trim(endereco_bairro), ''), '—') bairro, count(*)::int n
      from pedido_externo
      where tenant_id = $1 and entregador_id is not null and status = 'concluido'
        and (concluido_em at time zone 'America/Sao_Paulo')::date between $2::date and $3::date
        ${uni}
      group by entregador_id, bairro order by n desc`,
        daLoja,
      );
      const daSaida = `s.tenant_id = $1 and s.status = 'concluida' and s.concluida_em is not null
        and (s.criado_em at time zone 'America/Sao_Paulo')::date between $2::date and $3::date`;
      const [q3] = loja
        ? await sel(
            `with saida as (
        select s.id, s.colaborador_id, extract(epoch from (s.concluida_em - s.criado_em)) as dur, s.total_paradas
          from entregador_saida s
         where ${daSaida}
      ), parte as (
        select pe.saida_id, (count(*) filter (where pe.unidade_id = $4))::numeric / count(*) as fracao
          from pedido_externo pe
         where pe.tenant_id = $1 and pe.saida_id in (select id from saida)
         group by pe.saida_id
      )
      select s.colaborador_id,
             coalesce(round(sum(s.dur * p.fracao)), 0)::bigint dur_seg,
             coalesce(sum(s.total_paradas * p.fracao), 0)::float8 paradas,
             count(*)::int ciclos
        from saida s join parte p on p.saida_id = s.id
       where p.fracao > 0
       group by s.colaborador_id`,
            daLoja,
          )
        : await sel(`
      select s.colaborador_id,
             coalesce(sum(extract(epoch from (s.concluida_em - s.criado_em))), 0)::bigint dur_seg,
             coalesce(sum(s.total_paradas), 0)::int paradas,
             count(*)::int ciclos
      from entregador_saida s
      where ${daSaida}
      group by s.colaborador_id`);
      // O que o serviço monta com elas (um entregador só, "diária + taxas", taxa real).
      const entregas = Number(q1?.entregas ?? 0);
      const dias = Number(q1?.dias ?? 0);
      const ganhos = DIARIA * dias + (entregas > 0 ? Number(q1?.taxas_centavos ?? 0) : 0);
      const dur = Number(q3?.dur_seg ?? 0);
      const paradas = Number(q3?.paradas ?? 0);
      const tempo = paradas > 0 ? Math.round(dur / paradas) : null;
      const ciclos = Number(q3?.ciclos ?? 0);
      const linhas =
        entregas > 0 || ciclos > 0
          ? [{ entregas, dias, ganhos, tempo, ciclos, bairros: ordenar(q2.map((b: any) => ({ bairro: String(b.bairro), n: Number(b.n) }))) }]
          : [];
      return { linhas, totais: { entregadores: linhas.length, entregas, ganhosCentavos: ganhos, tempoMedioSeg: tempo } };
    };
    /** Os bairros empatados saem em qualquer ordem nas duas versões (`order by n desc`): compara-se pela contagem e pelo nome. */
    const ordenar = (bs: { bairro: string; n: number }[]) => [...bs].sort((a, b) => b.n - a.n || (a.bairro < b.bairro ? -1 : a.bairro > b.bairro ? 1 : 0));
    const doServico = (r: any) => ({
      linhas: r.entregadores.map((l: any) => ({
        entregas: l.entregas, dias: l.dias, ganhos: l.ganhosCentavos, tempo: l.tempoMedioSeg, ciclos: l.ciclos, bairros: ordenar(l.bairros),
      })),
      totais: r.totais,
    });

    beforeAll(async () => {
      t = (await q(`insert into empresa (nome) values ('teste relatório do entregador pelos dias') returning id`))[0].id as string;
      empresas.push(t);
      A = (await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [t]))[0].id as string;
      B = (await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [t]))[0].id as string;
      p = (await q(`insert into colaborador (tenant_id, nome) values ($1, 'Moto Dois') returning id`, [t]))[0].id as string;
      await q(
        `insert into entregador_perfil_pagamento (tenant_id, colaborador_id, modelo, base_taxa, periodicidade, diaria_centavos)
         values ($1, $2, 'diaria_taxas', 'real', 'dia', $3)`,
        [t, p, DIARIA],
      );
      const saida = async (de: string, ate: string, paradas: number) =>
        (await q(
          `insert into entregador_saida (tenant_id, colaborador_id, status, total_paradas, criado_em, concluida_em)
           values ($1, $2, 'concluida', $3, $4::timestamptz, $5::timestamptz) returning id`,
          [t, p, paradas, instante(de), instante(ate)],
        ))[0].id as string;
      const entrega = (loja: string, taxa: number, bairro: string, quando: string, saidaId: string | null, status = 'concluido') =>
        q(
          `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, taxa_entrega, endereco_bairro, entregador_id, concluido_em, saida_id)
           values ($1, $2, 'cardapio', 'entrega', $3, 40, $4, $5, $6, $7::timestamptz, $8)`,
          [t, loja, status, taxa, bairro, p, instante(quando), saidaId],
        );
      // As viradas do dia 10, no horário de Brasília (as entregas pela conclusão; as saídas pela criação):
      const s0 = await saida('2026-09-09 23:59:59.500', '2026-09-10 00:20:00', 1); // criada na véspera, meio segundo antes: fora do dia 10
      await entrega(A, 3, 'Véspera', '2026-09-09 23:59:59.500', s0); // véspera: fora do dia 10
      const s1 = await saida('2026-09-10 00:00:00', '2026-09-10 00:30:00', 1); // 00:00:00 em ponto: entra
      await entrega(A, 4, 'Meia-noite', '2026-09-10 00:00:00', s1); // 00:00:00 em ponto: entra
      const s2 = await saida('2026-09-10 21:00:00', '2026-09-10 21:45:00', 1); // 21h de Brasília: já é dia 11 em UTC
      await entrega(B, 5, 'Noite', '2026-09-10 21:30:00', s2);
      const s3 = await saida('2026-09-10 23:59:59.500', '2026-09-11 00:09:59.500', 2); // o último meio segundo do dia 10: entra
      await entrega(A, 6, 'Fim do dia', '2026-09-10 23:59:59.500', s3); // o último meio segundo do dia 10: entra
      await entrega(B, 7, 'Dia seguinte', '2026-09-11 00:00:00', s3); // a meia-noite seguinte: é do dia 11
      const s4 = await saida('2026-09-11 01:50:00', '2026-09-11 02:10:00', 1);
      await entrega(A, 8, 'Madrugada', '2026-09-11 02:00:00', s4);
      await entrega(A, 9, 'Cancelado', '2026-09-10 12:00:00', null, 'cancelado'); // não concluído: fora de tudo
    });
    afterAll(async () => {
      await pool.query('delete from pedido_externo where tenant_id = $1', [t]).catch(() => {});
      await pool.query('delete from entregador_saida where tenant_id = $1', [t]).catch(() => {});
    });

    it.each(['UTC', 'America/Sao_Paulo', 'Asia/Tokyo'])(
      'EQUIVALÊNCIA: entregas, dias, ganhos, bairros e saídas iguais aos das consultas antigas, nas viradas do dia (sessão em %s)',
      async (fuso) => {
        const p2 = new Pool({ connectionString: URL_PG, max: 2, options: `-c timezone=${fuso}` });
        try {
          const svc2 = new EntregadorService(drizzle(p2, { schema }) as any, { listarEntregadores: async () => [{ id: p, nome: 'Moto Dois' }] } as any, {} as any);
          const relatorio = async (ini: string, fim: string, loja: string | null) =>
            doServico(await svc2.relatorioEntregadores(t, ini, fim, loja, true));
          const periodos: [string, string][] = [[DIA, DIA], ['2026-09-09', '2026-09-09'], ['2026-09-11', '2026-09-11'], ['2026-09-09', '2026-09-11'], ['2026-09-12', '2026-09-12']];
          for (const [ini, fim] of periodos)
            for (const loja of [null, A, B]) expect({ ini, fim, loja, r: await relatorio(ini, fim, loja) }).toEqual({ ini, fim, loja, r: await antigo(p2, ini, fim, loja) });
          // Os números do dia 10, pela construção: as entregas das 00:00:00, das 21h30 e das 23:59:59,500 (R$ 15 de taxa + 1 diária);
          // as saídas das 00:00 (1.800 s), das 21h (2.700 s) e das 23:59:59,500 (600 s, 2 paradas) → 5.100 s ÷ 4 paradas.
          expect(await relatorio(DIA, DIA, null)).toEqual({
            linhas: [{
              entregas: 3, dias: 1, ganhos: 2500, tempo: 1275, ciclos: 3,
              bairros: [{ bairro: 'Fim do dia', n: 1 }, { bairro: 'Meia-noite', n: 1 }, { bairro: 'Noite', n: 1 }],
            }],
            totais: { entregadores: 1, entregas: 3, ganhosCentavos: 2500, tempoMedioSeg: 1275 },
          });
          // A Loja A no dia 10: as entregas das 00:00:00 e das 23:59:59,500 (R$ 10 + 1 diária); a saída das 00:00 inteira (1.800 s,
          // 1 parada) e a das 23:59:59,500 pela metade (300 s, 1 parada) → 1.050 s.
          expect(await relatorio(DIA, DIA, A)).toEqual({
            linhas: [{ entregas: 2, dias: 1, ganhos: 2000, tempo: 1050, ciclos: 2, bairros: [{ bairro: 'Fim do dia', n: 1 }, { bairro: 'Meia-noite', n: 1 }] }],
            totais: { entregadores: 1, entregas: 2, ganhosCentavos: 2000, tempoMedioSeg: 1050 },
          });
          // Os dias 10 e 11 juntos: 2 dias trabalhados (a diária duas vezes) e as 5 entregas desses dias.
          expect((await relatorio(DIA, '2026-09-11', null)).linhas[0]).toMatchObject({ entregas: 5, dias: 2, ganhos: 2000 + 3000 });
        } finally {
          await p2.end();
        }
      },
    );
  });
});

describe('GUARDA (V48): o relatório por entregador não compara a data convertida na coluna (L3)', () => {
  it('nenhum `(coluna at time zone …)::date between|=` no corpo do relatorioEntregadores', () => {
    const fonte = readFileSync(join(__dirname, 'entregador.service.ts'), 'utf8');
    const inicio = fonte.indexOf('async relatorioEntregadores(');
    const fim = fonte.indexOf('\n  async ', inicio + 1);
    expect(inicio).toBeGreaterThan(0);
    const corpo = fonte.slice(inicio, fim);
    expect(corpo).toContain('noPeriodoDeDias(');
    const convertidas = corpo.match(/\(\s*[a-z_][a-z0-9_.]*\s+at time zone\s+'America\/Sao_Paulo'\s*\)\s*::\s*date\s*(between|=|>=|<=|<|>)/gi) ?? [];
    expect(convertidas).toEqual([]);
  });
});
