import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { avisoNoInicioDaLoja, chovendoNosPedidos, cozinhaCheiaDosPedidos } from '../../common/prazo-do-pedido';
import { AJUSTES_DO_TEMPO_PADRAO, prazoDaConta } from '../../common/tempo-estimado-ajustes';
import { NIL_UUID } from '../../auth/unidade-atual.decorator';
import { TempoAgoraService } from './tempo-agora.service';
import { SOMBRA_DIAS, SOMBRA_MINIMO_ENTREGAS, TempoAjustesService } from './tempo-ajustes.service';
import { medidasDaLoja } from '../../common/tempo-estimado-niveis';
import * as regras from './tempo-estimado.regras';
import { TempoEstimadoService } from './tempo-estimado.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A ROTINA DO TEMPO ESTIMADO (F1, modo sombra — mig 560) contra o Postgres real, com EMPRESAS, LOJAS E PEDIDOS INVENTADOS
// (nenhum número de loja de verdade). O que se prova: a promessa de cada pedido (iFood, 99, Anota Aí, o tempo da loja no
// cardápio; o agendado e o pedido sem venda de fora); a foto da loja nova (nível 0, nada publicado); o fechamento pelo fim
// real (o app do entregador, o concluído do iFood, a retirada pronta, o balcão que não é a entrega, o cancelado); o prazo NA
// ENTRADA pela foto de antes; a loja que aprendeu (nível 4) na alta demanda, com duas réplicas na mesma volta (uma foto, um
// episódio) e o episódio fechado depois de duas leituras normais; os níveis refeitos pela rotina (nível 3 com 5 semanas) só
// depois da segunda 5h; a loja que falha nos níveis não trava as outras (V84); o pedido sem loja em todas as lojas da
// empresa (V4); as fotos com mais de 35 dias; e o número de consultas da volta, que não cresce com as lojas (V166).
// Cada volta leva `soDaEmpresa` (V32): no CI os arquivos de teste dividem o banco.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('tempo-estimado-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

// A 560 (a rotina) e a 561 (os ajustes da loja e a chuva — F2b), nessa ordem.
const MIGS = ['560_tempo_estimado.sql', '561_tempo_estimado_ajustes_chuva.sql'].map((m) => join(__dirname, '../../../../database/migrations', m));
const MIN = 60_000;
const DIA = 24 * 60 * MIN;
// Sábado, 21/11/2026, 21h00 em Brasília. Data FIXA no passado do relógio (V46, ERR-1016): os níveis gravados durante o teste
// (`calculado_em` = o relógio de verdade) já são "desta semana" para as voltas, e os pedidos ficam longe das janelas de "agora"
// das rotinas das outras specs.
const AGORA = new Date('2026-11-22T00:00:00.000Z');
const em = (min: number) => new Date(AGORA.getTime() + min * MIN);
const iso = (min: number) => em(min).toISOString();
const tok = () => `tok-tempo-${randomUUID()}`;

/** Um pedido do teste: `k` é a chave (vai no `display_id`); os tempos em minutos a partir de AGORA (negativo = antes). */
type Ped = {
  k: string;
  loja?: string | null;
  canal?: string;
  tipo?: string;
  status?: string;
  criado: number;
  pronto?: number;
  despachado?: number;
  entregue?: number;
  concluido?: number;
  raw?: unknown;
  agendamento?: number;
  semVenda?: boolean;
};

descrever('tempo estimado — a rotina em modo sombra (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const svc = new TempoEstimadoService(db);
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const empresas: string[] = [];

  async function empresa(nome: string, lojas: { nome: string; fuso?: string }[]): Promise<{ t: string; lojas: string[] }> {
    const t = randomUUID();
    empresas.push(t);
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, nome]);
    const ids: string[] = [];
    for (const l of lojas) {
      const [{ id }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, $2, $3) returning id`, [t, l.nome, l.fuso ?? 'America/Sao_Paulo']);
      ids.push(id);
    }
    return { t, lojas: ids };
  }

  /** Grava os pedidos numa instrução só; devolve chave → id. */
  async function inserir(tenant: string, lojaPadrao: string | null, lista: Ped[]): Promise<Record<string, string>> {
    const quando = (m?: number) => (m == null ? null : iso(m));
    const rs = lista.map((p) => ({
      tenant_id: tenant,
      unidade_id: p.loja === undefined ? lojaPadrao : p.loja,
      canal: p.canal ?? 'cardapio',
      tipo: p.tipo ?? 'entrega',
      status: p.status ?? 'em_preparo',
      comanda_id: p.semVenda ? null : randomUUID(),
      criado_em: iso(p.criado),
      pronto_em: quando(p.pronto),
      despachado_em: quando(p.despachado),
      entregue_em: quando(p.entregue),
      concluido_em: quando(p.concluido),
      raw: p.raw ?? null,
      agendamento: quando(p.agendamento),
      display_id: p.k,
    }));
    const linhas = await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, comanda_id, criado_em, pronto_em, despachado_em, entregue_em,
                                   concluido_em, raw, agendamento, display_id, itens, total)
       select x.tenant_id, x.unidade_id, x.canal, x.tipo, x.status, x.comanda_id, x.criado_em, x.pronto_em, x.despachado_em, x.entregue_em,
              x.concluido_em, x.raw, x.agendamento, x.display_id, '[]'::jsonb, 30
         from jsonb_to_recordset($1::jsonb) as x(tenant_id uuid, unidade_id uuid, canal text, tipo text, status text, comanda_id uuid,
              criado_em timestamptz, pronto_em timestamptz, despachado_em timestamptz, entregue_em timestamptz, concluido_em timestamptz,
              raw jsonb, agendamento timestamptz, display_id text)
       returning id, display_id`,
      [JSON.stringify(rs)],
    );
    return Object.fromEntries(linhas.map((x: any) => [x.display_id, x.id]));
  }

  /** As promessas da empresa por chave do pedido. */
  async function prazos(tenant: string): Promise<Record<string, any>> {
    const r = await q(
      `select pp.*, p.display_id as k from pedido_prazo pp join pedido_externo p on p.id = pp.pedido_id where pp.tenant_id = $1`,
      [tenant],
    );
    return Object.fromEntries(r.map((x: any) => [x.k, x]));
  }
  const quandoFoi = (v: any) => (v == null ? null : new Date(v).toISOString());
  const foto = async (loja: string, min: number) => (await q(`select * from tempo_loja_foto where unidade_id = $1 and instante = $2`, [loja, em(min)]))[0];

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM
    // A 560 e a 561 são só da nuvem: o banco do CI é o de uma loja (ERR-273). Só esta spec aplica a 560 (ERR-451); a 561 também a
    // rodada da avaliação do atendente (a chuva da C18), com `migrationJaCriada` e a trava da empresa — tabelas novas, sem gatilho.
    await repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        for (const m of MIGS) await c.query(comTravaDaEmpresa(readFileSync(m, 'utf8')));
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });
  });

  afterAll(async () => {
    for (const t of ['tempo_chuva', 'tempo_loja_ajuste', 'pedido_prazo', 'tempo_episodio', 'tempo_loja_foto', 'tempo_loja_hora', 'tempo_loja_aprendizado', 'pedido_externo', 'cardapio_config', 'colaborador', 'unidade'])
      await q(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
    await q(`delete from empresa where id = any($1::uuid[])`, [empresas]).catch(() => {});
    await pool.end();
  });

  // ── 1. a loja nova, no primeiro dia ──────────────────────────────────────────────────────────────────────────────────────
  describe('a loja nova, no primeiro dia', () => {
    let T: string;
    let A: string;

    beforeAll(async () => {
      ({ t: T, lojas: [A] } = await empresa('teste tempo — loja nova', [{ nome: 'Loja nova' }]));
      // O tempo da EMPRESA (sem loja): 40 min a entrega, 20 a retirada.
      await q(`insert into cardapio_config (tenant_id, unidade_id, token, tempo_entrega_min, tempo_retirada_min) values ($1, null, $2, 40, 20)`, [T, tok()]);
      await inserir(T, A, [
        { k: 'if1', canal: 'ifood', status: 'despachado', criado: -50, pronto: -38, despachado: -37, raw: { delivery: { deliveredBy: 'MERCHANT', deliveryDateTime: iso(-5) } } },
        { k: 'if2', canal: 'ifood', status: 'despachado', criado: -45, pronto: -33, despachado: -32, raw: { delivery: { deliveredBy: 'IFOOD', deliveryDateTime: iso(5) } } },
        { k: 'n99', canal: '99food', status: 'despachado', criado: -40, pronto: -30, despachado: -29, raw: { delivery_type: 2, expected_arrived_eta: Math.floor(em(10).getTime() / 1000) } },
        { k: 'ana', canal: 'anotaai', status: 'em_preparo', criado: -31, raw: { time_max: iso(9) } },
        { k: 'card', status: 'em_preparo', criado: -20 },
        { k: 'ret', tipo: 'retirada', status: 'pronto', criado: -15, pronto: -5 },
        { k: 'agd', status: 'aceito', criado: -10, agendamento: 120 },
        // O agendado do iFood que veio sem o horário de início (sem `agendamento`): o `orderTiming` basta.
        { k: 'ifs', canal: 'ifood', status: 'aceito', criado: -8, raw: { orderTiming: 'SCHEDULED', delivery: { deliveredBy: 'MERCHANT', deliveryDateTime: iso(100) } } },
        { k: 'can', status: 'cancelado', criado: -25 },
        // O pedido do cardápio esperando o Pix (sem venda): não é promessa nem carga.
        { k: 'sem', status: 'novo', criado: -5, semVenda: true },
      ]);
      // Uma foto de 36 dias (sai) e uma de 34 (fica): as fotos valem 35 dias.
      await q(`insert into tempo_loja_foto (tenant_id, unidade_id, instante) values ($1, $2, $3), ($1, $2, $4)`, [
        T,
        A,
        new Date(AGORA.getTime() - 36 * DIA),
        new Date(AGORA.getTime() - 34 * DIA),
      ]);
    });

    it('grava a promessa de cada canal, deixa de fora o agendado e o pedido sem venda, e fecha a retirada pronta', async () => {
      const r = await svc.volta(AGORA, T);
      expect(r).toMatchObject({ lojas: 1, fotos: 1, aprendidas: 1, prazosNovos: 9, prazosFechados: 1 });
      expect(r.instante.toISOString()).toBe(AGORA.toISOString());

      const pz = await prazos(T);
      expect(Object.keys(pz).sort()).toEqual(['agd', 'ana', 'can', 'card', 'if1', 'if2', 'ifs', 'n99', 'ret']);
      const linha = (k: string) => [quandoFoi(pz[k].prometido_ate), pz[k].promessa_fonte, pz[k].modo];
      expect(linha('if1')).toEqual([iso(-5), 'ifood', 'loja']);
      expect(linha('if2')).toEqual([iso(5), 'ifood', 'plataforma']);
      expect(linha('n99')).toEqual([iso(10), '99food', 'loja']);
      expect(linha('ana')).toEqual([iso(9), 'anotaai', 'loja']);
      expect(linha('card')).toEqual([iso(20), 'loja', 'loja']); // os 40 min da empresa
      expect(linha('ret')).toEqual([iso(5), 'loja', 'retirada']); // os 20 min da retirada
      expect(linha('agd')).toEqual([null, null, 'loja']);
      expect(linha('ifs')).toEqual([null, null, 'loja']);
      expect(pz.can.situacao).toBe('cancelado');
      // A retirada que ficou pronta fecha na mesma volta: o fim dela é a hora do pronto.
      expect(pz.ret).toMatchObject({ situacao: 'terminado', fim_fonte: 'pronto' });
      expect(quandoFoi(pz.ret.fim_em)).toBe(iso(-5));
      expect([Number(pz.ret.total_min), Number(pz.ret.atraso_min)]).toEqual([10, -10]);
      expect(pz.card.situacao).toBe('andamento');
    });

    it('a foto da loja nova mede tudo e não calcula prazo (nível 0) — nada é publicado', async () => {
      const f = await foto(A, 0);
      expect(f).toMatchObject({
        nivel: 0,
        carga: 2, // o cardápio e a retirada nos últimos 30 min (o Anota Aí entrou há 31)
        em_andamento: 6,
        atrasados: 1, // o iFood prometido para 5 min atrás
        preparo_n: 4,
        regime: 'sem_dados',
        motivo: null,
        chuva: 'nao_sei',
        ultima_hora: 6,
        prazo_configurado_min: 40,
        prazo_calculado_min: null,
        prazo_sombra_min: null,
        margem_min: null, // sem conta, nada entrou (mig 561)
        chuva_extra_min: null,
      });
      expect(Number(f.preparo_min)).toBe(11);
      expect(f.sinais).toEqual([]);
      expect(f.canais).toEqual({ ifood: { n: 2, min: 12 }, '99food': { n: 1, min: 10 }, cardapio: { n: 1, min: 10 } });
      const [c] = await q(`select tempo_entrega_min, tempo_retirada_min from cardapio_config where tenant_id = $1`, [T]);
      expect(c).toEqual({ tempo_entrega_min: 40, tempo_retirada_min: 20 });
    });

    it('os níveis da loja nova: nível 0 com o que falta, contando só os pedidos com venda', async () => {
      const [a] = await q(`select * from tempo_loja_aprendizado where unidade_id = $1`, [A]);
      expect(a).toMatchObject({ tenant_id: T, nivel: 0, semanas: 0, preparo_n: 4, ponto_virada: null });
      expect(quandoFoi(a.primeiro_pedido_em)).toBe(iso(-50));
      expect(a.medidas.map((m: any) => [m.chave, m.pronta])).toEqual([
        ['medida_recente', false],
        ['trajeto', false],
        ['curva', false],
        ['padrao', false],
        ['chuva', false],
      ]);
      expect(a.medidas[0].falta).toBe('faltam 16 pedidos com o tempo de preparo medido');
    });

    it('o resumo por hora, no relógio da loja: as quatro horas, os pedidos e a foto da hora', async () => {
      const hs = await q(`select * from tempo_loja_hora where unidade_id = $1 order by hora`, [A]);
      expect(hs.map((h: any) => quandoFoi(h.hora))).toEqual([
        '2026-11-21T21:00:00.000Z',
        '2026-11-21T22:00:00.000Z',
        '2026-11-21T23:00:00.000Z',
        '2026-11-22T00:00:00.000Z',
      ]);
      expect(hs[2]).toMatchObject({ dia_semana: 6, hora_local: 20, pedidos: 6, preparo_n: 4, fotos: 0 });
      expect(hs[3]).toMatchObject({ dia_semana: 6, hora_local: 21, pedidos: 0, fotos: 1, fotos_chuva: 0, carga_max: 2, regime: 'sem_dados' });
    });

    it('as fotos com mais de 35 dias saem; as de 34 ficam', async () => {
      const fs = await q(`select instante from tempo_loja_foto where unidade_id = $1 and instante < $2`, [A, AGORA]);
      expect(fs.map((x: any) => new Date(x.instante).getTime())).toEqual([AGORA.getTime() - 34 * DIA]);
    });

    it('o pedido novo leva o prazo da foto de ANTES de entrar; os que terminaram fecham pelo fim real', async () => {
      await inserir(T, A, [
        { k: 'n1', status: 'em_preparo', criado: 2 },
        { k: 'n2', canal: 'ifood', status: 'em_preparo', criado: 4, raw: { delivery: { deliveredBy: 'MERCHANT', deliveryDateTime: iso(44) } } },
      ]);
      // O app do entregador: entregue 44 min depois de a cozinha terminar (o concluído depois, diferente).
      await q(`update pedido_externo set status = 'entregue', entregue_em = $2, concluido_em = $3 where tenant_id = $1 and display_id = 'if1'`, [T, em(6), em(7)]);
      // O iFood que entregou: o concluído dele, 37 min depois da cozinha.
      await q(`update pedido_externo set status = 'concluido', concluido_em = $2 where tenant_id = $1 and display_id = 'if2'`, [T, em(4)]);
      // O balcão grava a entrega IGUAL ao concluído: não é a hora da entrega (V153: sem fim medido, sem atraso).
      await q(`update pedido_externo set status = 'concluido', entregue_em = $2, concluido_em = $2 where tenant_id = $1 and display_id = 'n99'`, [T, em(3)]);
      await q(`update pedido_externo set status = 'cancelado' where tenant_id = $1 and display_id = 'ana'`, [T]);

      const r = await svc.volta(em(10), T);
      expect(r).toMatchObject({ fotos: 1, aprendidas: 0, prazosNovos: 2, prazosFechados: 4 });
      const pz = await prazos(T);
      // A foto de AGORA (carga 2), não a desta volta (carga 3, que já conta os dois).
      expect(pz.n1).toMatchObject({ regime: 'sem_dados', carga: 2, chuva: 'nao_sei', prazo_sombra_min: null });
      expect(pz.n2).toMatchObject({ regime: 'sem_dados', carga: 2 });
      expect((await foto(A, 10)).carga).toBe(3);
      // O que entrou antes da primeira foto da loja fica sem: valia o tempo configurado.
      expect(pz.card.regime).toBeNull();

      expect(pz.if1).toMatchObject({ situacao: 'terminado', fim_fonte: 'entregador' });
      expect([quandoFoi(pz.if1.fim_em), Number(pz.if1.total_min), Number(pz.if1.atraso_min)]).toEqual([iso(6), 56, 11]);
      expect(pz.if2).toMatchObject({ situacao: 'terminado', fim_fonte: 'ifood_concluido' });
      expect([Number(pz.if2.total_min), Number(pz.if2.atraso_min)]).toEqual([49, -1]);
      expect(pz.n99).toMatchObject({ situacao: 'terminado', fim_em: null, fim_fonte: null, total_min: null, atraso_min: null });
      expect(pz.ana.situacao).toBe('cancelado');
      expect(pz.card.situacao).toBe('andamento');

      // A volta seguinte junta os que terminaram no resumo da hora em que entraram: 3 com a promessa medida, 1 atrasado.
      await svc.volta(em(15), T);
      const [h] = await q(`select * from tempo_loja_hora where unidade_id = $1 and hora = $2`, [A, new Date('2026-11-21T23:00:00.000Z')]);
      expect(h).toMatchObject({ com_promessa: 3, atrasados: 1 });
    });
  });

  // ── 2. a loja que aprendeu, na alta demanda ──────────────────────────────────────────────────────────────────────────────
  describe('a loja que aprendeu, na alta demanda (nível 4, ponto de virada 15)', () => {
    let T: string;
    let C: string;
    const pool2 = new Pool({ connectionString: URL_PG });
    const replica = new TempoEstimadoService(drizzle(pool2, { schema }) as any);
    afterAll(() => pool2.end());

    beforeAll(async () => {
      ({ t: T, lojas: [C] } = await empresa('teste tempo — loja cheia', [{ nome: 'Loja cheia' }]));
      await q(`insert into cardapio_config (tenant_id, unidade_id, token, tempo_entrega_min) values ($1, $2, $3, 45)`, [T, C, tok()]);
      const { nivel, medidas } = medidasDaLoja({
        semanas: 8,
        preparoN: 2000,
        trajetoN: 400,
        curvaMenorFaixa: { n: 200, rotulo: '20 a 29' },
        horariosComPadrao: 100,
        horasChuva: 0,
      });
      const curva = [
        { de: 0, ate: 4, n: 300, p50: 12, p80: 18 },
        { de: 5, ate: 9, n: 600, p50: 12, p80: 19 },
        { de: 10, ate: 14, n: 500, p50: 13, p80: 20 },
        { de: 15, ate: 19, n: 400, p50: 18, p80: 30 },
        { de: 20, ate: 29, n: 200, p50: 32, p80: 45 },
        { de: 30, ate: null, n: 3, p50: 50, p80: 50 },
      ];
      // Os níveis calculados agora (`calculado_em` = o relógio de verdade): a rotina não os refaz nesta semana.
      await q(
        `insert into tempo_loja_aprendizado (unidade_id, tenant_id, nivel, medidas, semanas, preparo_n, preparo_normal_min, curva, ponto_virada,
                                             trajeto_n, trajeto_normal_min, trajeto_por_hora, padrao)
         values ($1, $2, $3, $4::jsonb, 8, 2000, 12, $5::jsonb, 15, 400, 12, '{"21": 13}'::jsonb, '{}'::jsonb)`,
        [C, T, nivel, JSON.stringify(medidas), JSON.stringify(curva)],
      );
      // 16 pedidos nos últimos 30 min: a carga passou do ponto de virada.
      await inserir(T, C, Array.from({ length: 16 }, (_, i) => ({ k: `c${i}`, criado: -28 + i * 1.75 })));
    });

    it('duas réplicas na mesma volta: uma foto, uma promessa por pedido e o episódio de alta aberto UMA vez', async () => {
      const [r1, r2] = await Promise.all([svc.volta(AGORA, T), replica.volta(AGORA, T)]);
      expect(r1.fotos + r2.fotos).toBe(1);
      expect(r1.episodiosAbertos + r2.episodiosAbertos).toBe(1);
      expect(r1.prazosNovos + r2.prazosNovos).toBe(16);

      const fs = await q(`select * from tempo_loja_foto where unidade_id = $1`, [C]);
      expect(fs).toHaveLength(1);
      expect(fs[0]).toMatchObject({
        nivel: 4,
        carga: 16,
        regime: 'alta',
        motivo: 'muitos_pedidos',
        sinais: ['alta_demanda'],
        trajeto_fonte: 'historico',
        prazo_configurado_min: 45,
        prazo_calculado_min: 50, // a curva na carga 16 (18) + o trajeto das 21h (13) + 15 de margem = 46 → 50
        prazo_sombra_min: 50,
      });
      expect([Number(fs[0].preparo_esperado_min), Number(fs[0].preparo_usado_min), Number(fs[0].trajeto_min)]).toEqual([18, 18, 13]);

      const eps = await q(`select * from tempo_episodio where unidade_id = $1`, [C]);
      expect(eps).toHaveLength(1);
      expect(eps[0]).toMatchObject({ tipo: 'alta_demanda', canal: '', fim: null, pico_carga: 16 });
      expect(quandoFoi(eps[0].inicio)).toBe(AGORA.toISOString());
      expect(Number(eps[0].esperado_min)).toBe(18);
      expect((await q(`select count(*)::int as n from tempo_loja_hora where unidade_id = $1`, [C]))[0].n).toBe(4);
    });

    it('o pedido que entra na alta leva o prazo de então; duas leituras normais fecham o episódio com os pedidos e os atrasados', async () => {
      await inserir(T, C, [
        { k: 'e1', criado: 2 },
        { k: 'e2', criado: 3 },
        { k: 'e3', criado: 4 },
      ]);
      const r5 = await svc.volta(em(5), T);
      expect(r5).toMatchObject({ fotos: 1, episodiosAbertos: 0, episodiosFechados: 0 });
      const pz = await prazos(T);
      for (const k of ['e1', 'e2', 'e3']) expect(pz[k]).toMatchObject({ regime: 'alta', carga: 16, prazo_sombra_min: 50 });
      expect((await foto(C, 5)).carga).toBe(17); // 14 dos de antes ainda nos 30 min + os 3 novos
      expect((await q(`select pico_carga from tempo_episodio where unidade_id = $1`, [C]))[0].pico_carga).toBe(17);

      // O e1 sai e chega 11 min depois do prometido (45 min do cardápio da loja).
      await q(`update pedido_externo set status = 'entregue', pronto_em = $2, entregue_em = $3 where tenant_id = $1 and display_id = 'e1'`, [T, em(20), em(58)]);
      const r60 = await svc.volta(em(60), T);
      expect(r60).toMatchObject({ episodiosFechados: 0 });
      const [aberto] = await q(`select * from tempo_episodio where unidade_id = $1`, [C]);
      expect(aberto).toMatchObject({ fim: null, normais_seguidas: 1 });

      const r65 = await svc.volta(em(65), T);
      expect(r65.episodiosFechados).toBe(1);
      const [fechado] = await q(`select * from tempo_episodio where unidade_id = $1`, [C]);
      expect(quandoFoi(fechado.fim)).toBe(iso(65));
      expect(fechado).toMatchObject({ pedidos: 3, atrasados: 1 });
      expect(Number((await prazos(T)).e1.atraso_min)).toBe(11);
    });

    // F2 (06/12/2026): o motivo do atraso que o ATENDENTE recebe ("a cozinha está com muitos pedidos") sai daqui — a última
    // foto da loja (até 12 min) na alta, ou a alta gravada na entrada do pedido. Fica nesta spec porque só ela aplica a 560.
    it('a cozinha cheia para o atendente: a foto de agora (até 12 min) ou a alta na entrada do pedido; o pedido sem loja; outra empresa, não', async () => {
      const id = async (k: string) => (await q(`select id from pedido_externo where tenant_id = $1 and display_id = $2`, [T, k]))[0].id as string;
      const { sl } = await inserir(T, null, [{ k: 'sl', loja: null, criado: 6 }]);
      const [c0, e2] = [await id('c0'), await id('e2')];
      const cheios = async (min: number, ids = [c0, e2, sl]) => [...(await cozinhaCheiaDosPedidos(db, T, ids, em(min)))].sort();
      // +16: a foto de +5 (11 min) está na alta — todos, o sem loja também (V4)
      expect(await cheios(16)).toEqual([c0, e2, sl].sort());
      // +18: a de +5 passou de 12 min e não há outra: só o e2, que ENTROU na alta
      expect(await cheios(18)).toEqual([e2]);
      // +65: a foto de agora é normal: de novo só o e2
      expect(await cheios(65)).toEqual([e2]);
      // outra empresa não lê os pedidos desta, nem com os ids certos; id que não é uuid é ignorado
      expect((await cozinhaCheiaDosPedidos(db, randomUUID(), [c0, e2, sl], em(16))).size).toBe(0);
      expect((await cozinhaCheiaDosPedidos(db, T, ['nao-e-uuid'], em(16))).size).toBe(0);
    });

    // F2b (06/12/2026, mig 561): os ajustes da loja e a chuva marcada entram na conta da rotina; a foto guarda de onde veio a chuva;
    // o atendente lê a chuva dos pedidos e o "Avisar no início" pela mesma régua de tempo (a foto de até 12 min). Depois das voltas
    // de +65 (o episódio fechado), nesta loja que aprendeu.
    it('os ajustes e a chuva na conta da rotina; a chuva dos pedidos e o "Avisar no início" para o atendente', async () => {
      const ajustes = { margemMin: 20, minimoMin: null, maximoMin: 90, extraChuvaMin: 10, avisoNoInicio: false };
      await q(`insert into tempo_loja_ajuste (unidade_id, tenant_id, margem_min, maximo_min, extra_chuva_min) values ($1, $2, 20, 90, 10)`, [C, T]);
      await q(`insert into tempo_chuva (tenant_id, unidade_id, inicio, ate, fonte) values ($1, $2, $3, $4, 'botao')`, [T, C, em(68), em(68 + 120)]);
      await svc.volta(em(70), T);
      const f = await foto(C, 70);
      expect(f).toMatchObject({ chuva: 'sim', chuva_fonte: 'botao', nivel: 4 });
      expect(quandoFoi(f.chuva_em)).toBe(iso(68));
      const [preparo, trajeto] = [Number(f.preparo_usado_min), Number(f.trajeto_min)];
      const esperado = prazoDaConta({ preparoMin: preparo, trajetoMin: trajeto, chovendo: true, ajustes, configuradoMin: 45 });
      expect(f.prazo_calculado_min).toBe(esperado);
      // A foto guarda o que entrou na conta (a tela mostra estes, não o ajuste cru): a margem da loja e os 10 da chuva inteiros.
      expect([Number(f.margem_min), Number(f.chuva_extra_min)]).toEqual([20, 10]);
      // Com o padrão (15 de margem) e sem a chuva, o prazo seria menor: a margem da loja e o extra da chuva entraram.
      expect(esperado).toBeGreaterThan(prazoDaConta({ preparoMin: preparo, trajetoMin: trajeto, chovendo: false, ajustes: AJUSTES_DO_TEMPO_PADRAO, configuradoMin: 45 }));

      // A chuva dos pedidos (o motivo do atraso): valendo em +70 para o pedido da loja e o sem loja (V4); antes dela, não; outra empresa, não.
      const id = async (k: string) => (await q(`select id from pedido_externo where tenant_id = $1 and display_id = $2`, [T, k]))[0].id as string;
      const [c0, sl] = [await id('c0'), await id('sl')];
      expect([...(await chovendoNosPedidos(db, T, [c0, sl], em(70)))].sort()).toEqual([c0, sl].sort());
      expect((await chovendoNosPedidos(db, T, [c0, sl], em(60))).size).toBe(0);
      expect((await chovendoNosPedidos(db, randomUUID(), [c0, sl], em(70))).size).toBe(0);
      // "Parou de chover" em +80: em +90 não chove mais.
      await q(`update tempo_chuva set fim = $2, fim_motivo = 'parou' where unidade_id = $1 and fim is null`, [C, em(80)]);
      expect((await chovendoNosPedidos(db, T, [c0, sl], em(90))).size).toBe(0);
      expect((await chovendoNosPedidos(db, T, [c0, sl], em(75))).size).toBe(2);

      // "Avisar no início": desligado, nunca; ligado, só com a foto de até 12 min na alta (a de +5 em +16; a de +70 é normal).
      expect(await avisoNoInicioDaLoja(db, T, C, em(16))).toBe(false);
      await q(`update tempo_loja_ajuste set aviso_no_inicio = true where unidade_id = $1`, [C]);
      expect(await avisoNoInicioDaLoja(db, T, C, em(16))).toBe(true);
      expect(await avisoNoInicioDaLoja(db, T, null, em(16))).toBe(true); // o cardápio sem loja: qualquer loja da empresa
      expect(await avisoNoInicioDaLoja(db, T, C, em(18))).toBe(false); // a de +5 passou de 12 min
      expect(await avisoNoInicioDaLoja(db, T, C, em(72))).toBe(false); // a de agora é normal
      expect(await avisoNoInicioDaLoja(db, randomUUID(), C, em(16))).toBe(false); // outra empresa
      expect(await avisoNoInicioDaLoja(db, T, 'nao-e-uuid', em(16))).toBe(false); // id de loja inválido: sem aviso
    });
  });

  // ── 3. os níveis aprendidos pela rotina ──────────────────────────────────────────────────────────────────────────────────
  describe('os níveis aprendidos pela rotina (loja com 5 semanas e o app do entregador)', () => {
    let T: string;
    let D: string;

    /** Noites calmas (entregues pelo app do entregador), sextas médias e sábados cheios — a cozinha leva o dobro da carga 15 em diante. */
    function historico(semanas: number): Ped[] {
      const ps: Ped[] = [];
      const base = 12;
      let n = 0;
      // O dia `d` antes de AGORA às `hora`:`minuto` de Brasília (−3), em minutos a partir de AGORA.
      const naHora = (d: number, hora: number, minuto = 0) => (Date.UTC(2026, 10, 21 - d, hora + 3, minuto) - AGORA.getTime()) / MIN;
      const grupo = (inicio: number, qtd: number, intervalo: number, preparo: (carga: number) => number, comEntregador = false) => {
        const teto = Math.ceil(30 / intervalo);
        for (let i = 0; i < qtd; i++) {
          const criado = inicio + i * intervalo;
          const prep = preparo(Math.min(i + 1, teto));
          ps.push(
            comEntregador
              ? { k: `h${n++}`, status: 'entregue', criado, pronto: criado + prep, entregue: criado + prep + 12 }
              : { k: `h${n++}`, status: 'concluido', criado, pronto: criado + prep },
          );
        }
      };
      for (let d = semanas * 7 + 1; d >= 1; d--) {
        const ds = new Date(Date.UTC(2026, 10, 21 - d, 21)).getUTCDay();
        grupo(naHora(d, 18), 12, 15, () => base, true);
        if (ds === 5) {
          grupo(naHora(d, 21, 30), 18, 5, () => base);
          grupo(naHora(d, 23, 30), 30, 2.5, () => base);
        }
        if (ds === 6) grupo(naHora(d, 21, 30), 45, 2, (c) => (c >= 15 ? base * 2 : base));
      }
      return ps;
    }

    beforeAll(async () => {
      ({ t: T, lojas: [D] } = await empresa('teste tempo — loja de 5 semanas', [{ nome: 'Loja de 5 semanas' }]));
      await inserir(T, D, [...historico(5), { k: 'agora', criado: -20 }]);
    });

    it('chega ao nível 3 com a curva e o ponto de virada; o padrão da semana ainda falta', async () => {
      const r = await svc.volta(AGORA, T);
      expect(r).toMatchObject({ lojas: 1, fotos: 1, aprendidas: 1 });
      const [a] = await q(`select * from tempo_loja_aprendizado where unidade_id = $1`, [D]);
      expect(a).toMatchObject({ nivel: 3, semanas: 5, ponto_virada: 15 });
      expect([Number(a.preparo_normal_min), Number(a.trajeto_normal_min)]).toEqual([12, 12]);
      expect(a.medidas.map((m: any) => m.pronta)).toEqual([true, true, true, false, false]);
      const faixa15 = a.curva.find((x: any) => x.de === 15);
      expect(faixa15).toMatchObject({ n: 155, p50: 24 });
      expect(a.trajeto_por_hora['21']).toBe(12);

      // A foto usa os níveis desta volta: carga 1, a curva (12) + o trajeto das 21h (12) + 15 = 39 → 40 (sem tempo configurado).
      expect(await foto(D, 0)).toMatchObject({ nivel: 3, carga: 1, regime: 'normal', trajeto_fonte: 'historico', prazo_calculado_min: 40 });
    });

    it('refaz os níveis só depois da segunda às 5h (no fuso da operação)', async () => {
      expect((await svc.volta(em(5), T)).aprendidas).toBe(0);
      // Segunda 16/11 às 5h30 de Brasília: depois do corte da semana — não refaz.
      await q(`update tempo_loja_aprendizado set calculado_em = '2026-11-16T08:30:00Z' where unidade_id = $1`, [D]);
      expect((await svc.volta(em(10), T)).aprendidas).toBe(0);
      // Segunda 16/11 às 4h30 de Brasília: antes do corte — refaz.
      await q(`update tempo_loja_aprendizado set calculado_em = '2026-11-16T07:30:00Z' where unidade_id = $1`, [D]);
      expect((await svc.volta(em(15), T)).aprendidas).toBe(1);
      const [a] = await q(`select calculado_em, nivel from tempo_loja_aprendizado where unidade_id = $1`, [D]);
      expect(new Date(a.calculado_em).getTime()).toBeGreaterThan(new Date('2026-11-16T08:00:00Z').getTime());
      expect(a.nivel).toBe(3);
    });
  });

  // ── 4. a loja que falha nos níveis não trava as outras (V84) ─────────────────────────────────────────────────────────────
  describe('a loja que falha no cálculo dos níveis', () => {
    let T: string;
    let M1: string;
    let M2: string;
    let espiao: jest.SpyInstance;

    beforeAll(async () => {
      ({ t: T, lojas: [M1, M2] } = await empresa('teste tempo — falha nos níveis', [
        { nome: 'Loja que falha', fuso: 'America/Manaus' },
        { nome: 'Loja que segue' },
      ]));
      await inserir(T, null, [
        { k: 'm1', loja: M1, criado: -10 },
        { k: 'm2', loja: M2, criado: -10 },
      ]);
      const original = regras.aprenderLoja;
      espiao = jest.spyOn(regras, 'aprenderLoja').mockImplementation((e: any) => {
        if (e.fuso === 'America/Manaus') throw new Error('falha inventada no cálculo dos níveis');
        return original(e);
      });
    });
    afterAll(() => espiao.mockRestore());

    it('ganha a data assim mesmo (fica para a próxima semana) e a outra loja é calculada; as duas têm foto', async () => {
      const r = await svc.volta(AGORA, T);
      expect(r).toMatchObject({ lojas: 2, fotos: 2, aprendidas: 1 });
      const as = await q(`select unidade_id, nivel, medidas, calculado_em from tempo_loja_aprendizado where tenant_id = $1`, [T]);
      const de = (u: string) => as.find((x: any) => x.unidade_id === u);
      expect(de(M1)).toMatchObject({ nivel: 0, medidas: [] });
      expect(de(M2).medidas).toHaveLength(5);
      expect((await svc.volta(em(5), T)).aprendidas).toBe(0);
    });
  });

  // ── 5. o pedido sem loja (V4) ────────────────────────────────────────────────────────────────────────────────────────────
  describe('o pedido sem loja', () => {
    it('conta em todas as lojas da empresa e guarda a promessa sem loja', async () => {
      const { t: T, lojas: [X, Y] } = await empresa('teste tempo — sem loja', [{ nome: 'Loja X' }, { nome: 'Loja Y' }]);
      await q(`insert into cardapio_config (tenant_id, unidade_id, token, tempo_entrega_min) values ($1, null, $2, 40)`, [T, tok()]);
      await inserir(T, null, [{ k: 'semLoja', loja: null, criado: -10 }]);
      const r = await svc.volta(AGORA, T);
      expect(r).toMatchObject({ lojas: 2, fotos: 2 });
      for (const u of [X, Y]) expect(await foto(u, 0)).toMatchObject({ carga: 1, ultima_hora: 1, em_andamento: 1 });
      const pz = await prazos(T);
      expect(pz.semLoja).toMatchObject({ unidade_id: null, promessa_fonte: 'loja' });
      expect(quandoFoi(pz.semLoja.prometido_ate)).toBe(iso(30));
    });
  });

  // ── 6. a escala da volta (V166) ──────────────────────────────────────────────────────────────────────────────────────────
  describe('a escala da volta', () => {
    it('o número de consultas é o mesmo com uma loja e com três', async () => {
      let consultas = 0;
      const contado = new Proxy(db, {
        get(alvo: any, nome: string | symbol) {
          const v = Reflect.get(alvo, nome);
          if (nome === 'execute') {
            return (...a: any[]) => {
              consultas++;
              return v.apply(alvo, a);
            };
          }
          return typeof v === 'function' ? v.bind(alvo) : v;
        },
      });
      const medido = new TempoEstimadoService(contado);
      const uma = await empresa('teste tempo — uma loja', [{ nome: 'Loja 1' }]);
      const tres = await empresa('teste tempo — três lojas', [{ nome: 'Loja 1' }, { nome: 'Loja 2' }, { nome: 'Loja 3' }]);
      await inserir(uma.t, uma.lojas[0], [{ k: 'u1', criado: -10 }]);
      await inserir(tres.t, null, tres.lojas.map((l, i) => ({ k: `t${i}`, loja: l, criado: -10 + i })));

      consultas = 0;
      expect((await medido.volta(AGORA, uma.t)).fotos).toBe(1);
      const comUma = consultas;
      consultas = 0;
      expect((await medido.volta(AGORA, tres.t)).fotos).toBe(3);
      expect(consultas).toBe(comUma);
    });
  });

  // ── 5. o painel: o "tempo agora", a chuva, a causa e os ajustes (F2b, mig 561) ──────────────────────────────────────────
  // Com o relógio de verdade (as gravações usam o `clock_timestamp()` do banco). A auditoria é falsa e anota o que receberia.
  describe('o painel: o tempo agora, "Está chovendo", a causa do episódio e os ajustes (F2b)', () => {
    let T: string;
    let E: string;
    let P: string;
    let T2: string;
    let lojas2: string[];
    let EP: string; // o episódio de alta demanda (pede causa)
    let EPS: string; // a medida suspeita (não pede)
    const auditadas: any[] = [];
    const auditoria = { registrar: async (x: any) => void auditadas.push(x) } as any;
    const agoraSvc = new TempoAgoraService(db, auditoria);
    const ajustesSvc = new TempoAjustesService(db, auditoria, agoraSvc);
    const user = () => ({ tenantId: T, colaboradorId: P, categoria: 'gerente' });
    const abertas = async () => q(`select id from tempo_chuva where unidade_id = $1 and fim is null`, [E]);

    beforeAll(async () => {
      ({ t: T, lojas: [E] } = await empresa('teste tempo — painel', [{ nome: 'Loja do painel' }]));
      ({ t: T2, lojas: lojas2 } = await empresa('teste tempo — painel de duas lojas', [{ nome: 'Loja A' }, { nome: 'Loja B' }]));
      P = (await q(`insert into colaborador (tenant_id, nome, unidade_id) values ($1, 'Pessoa de teste', $2) returning id`, [T, E]))[0].id;
      await q(`insert into cardapio_config (tenant_id, unidade_id, token, tempo_entrega_min) values ($1, $2, $3, 40)`, [T, E, tok()]);
      await q(
        `insert into tempo_loja_foto (tenant_id, unidade_id, instante, nivel, regime, carga, prazo_configurado_min)
         values ($1, $2, now() - interval '3 minutes', 2, 'alta', 16, 40)`,
        [T, E],
      );
      EP = (await q(`insert into tempo_episodio (tenant_id, unidade_id, tipo, inicio) values ($1, $2, 'alta_demanda', now() - interval '20 minutes') returning id`, [T, E]))[0].id;
      EPS = (await q(`insert into tempo_episodio (tenant_id, unidade_id, tipo, canal, inicio) values ($1, $2, 'medida_suspeita', 'ifood', now() - interval '10 minutes') returning id`, [T, E]))[0].id;
    });

    it('o tempo agora: a foto de até 12 min, os episódios abertos (o que pede causa), os ajustes padrão e nada publicado', async () => {
      const a = await agoraSvc.agora(T, null);
      expect(a).toMatchObject({ unidadeId: E, chuva: null, ajustes: AJUSTES_DO_TEMPO_PADRAO, publicado: false });
      expect(a.foto).toMatchObject({ nivel: 2, regime: 'alta', carga: 16, prazoConfiguradoMin: 40 });
      const eps = a.episodios.map((e) => `${e.id}|${e.tipo}|${e.pedeCausa}`).sort();
      expect(eps).toEqual([`${EP}|alta_demanda|true`, `${EPS}|medida_suspeita|false`].sort());
      expect(await agoraSvc.agora(T, E)).toMatchObject({ unidadeId: E });
      // A foto passou de 12 min: sem foto (a tela diz "sem medida agora", não um número velho).
      expect((await agoraSvc.lerAgora(T, E, new Date(Date.now() + 13 * MIN))).foto).toBeNull();
      // Duas lojas sem escolher: "escolha a loja"; a loja de outra empresa e a conta sem loja: 400.
      expect(await agoraSvc.agora(T2, null)).toMatchObject({ unidadeId: null, escolhaALoja: true });
      await expect(agoraSvc.agora(T, lojas2[0])).rejects.toThrow('Essa loja não é desta empresa.');
      await expect(agoraSvc.agora(T, NIL_UUID)).rejects.toThrow('Sua conta não tem loja');
    });

    it('"Está chovendo": vale 2 h, de novo estende a mesma marca, dois toques juntos fazem uma; "Parou" fecha; a vencida fecha como venceu', async () => {
      const a1 = await agoraSvc.marcarChuva(user(), null, { chovendo: true });
      expect(a1.chuva).toMatchObject({ fonte: 'botao' });
      expect(Math.round((new Date(a1.chuva!.ate).getTime() - new Date(a1.chuva!.desde).getTime()) / MIN)).toBe(120);
      const a2 = await agoraSvc.marcarChuva(user(), E, { chovendo: true });
      expect(a2.chuva!.id).toBe(a1.chuva!.id);
      expect(new Date(a2.chuva!.ate).getTime()).toBeGreaterThanOrEqual(new Date(a1.chuva!.ate).getTime());
      await Promise.all([agoraSvc.marcarChuva(user(), null, { chovendo: true }), agoraSvc.marcarChuva(user(), null, { chovendo: true })]);
      expect(await abertas()).toHaveLength(1);
      expect(auditadas.filter((x) => x.entidadeTipo === 'tempo_chuva').map((x) => x.acao)).toEqual(['chuva_marcada', 'chuva_estendida', 'chuva_estendida', 'chuva_estendida']);
      // O atendente vê a chuva no pedido da loja (o motivo do atraso).
      const { pc } = await inserir(T, E, [{ k: 'pc', criado: -5 }]);
      expect([...(await chovendoNosPedidos(db, T, [pc]))]).toEqual([pc]);
      // O corpo: só `chovendo`, verdadeiro ou falso (V15, V158).
      for (const corpo of [{ chovendo: 'sim' }, { chovendo: true, ate: '23:00' }, null, [true]]) await expect(agoraSvc.marcarChuva(user(), null, corpo)).rejects.toThrow();
      const a3 = await agoraSvc.marcarChuva(user(), null, { chovendo: false });
      expect(a3.chuva).toBeNull();
      expect((await q(`select fim_motivo, fim_por::text as fim_por from tempo_chuva where id = $1`, [a1.chuva!.id]))[0]).toEqual({ fim_motivo: 'parou', fim_por: P });
      const antes = auditadas.length;
      await agoraSvc.marcarChuva(user(), null, { chovendo: false }); // nada aberto: nada muda, nada auditado
      expect(auditadas.length).toBe(antes);
      expect((await chovendoNosPedidos(db, T, [pc])).size).toBe(0);
      // A marca que venceu aberta (o "até" no passado) fecha como "venceu", no próprio "até", quando a loja marca de novo.
      await q(`insert into tempo_chuva (tenant_id, unidade_id, inicio, ate) values ($1, $2, now() - interval '3 hours', now() - interval '1 hour')`, [T, E]);
      const a4 = await agoraSvc.marcarChuva(user(), null, { chovendo: true });
      expect(await q(`select fim_motivo, fim = ate as no_ate from tempo_chuva where unidade_id = $1 and inicio < now() - interval '2 hours'`, [E])).toEqual([
        { fim_motivo: 'venceu', no_ate: true },
      ]);
      expect(await abertas()).toHaveLength(1);
      expect(a4.chuva!.id).not.toBe(a1.chuva!.id);
      await agoraSvc.marcarChuva(user(), null, { chovendo: false });
      // Duas lojas sem escolher: recusa (o tempo é de cada loja).
      await expect(agoraSvc.marcarChuva({ ...user(), tenantId: T2 }, null, { chovendo: true })).rejects.toThrow('Escolha a loja');
    });

    it('as leituras usam a hora do BANCO: com o relógio da API 2 s atrás, a marca de agora aparece e o "Parou" some na hora (ERR-1505)', async () => {
      const { pr } = await inserir(T, E, [{ k: 'pr', criado: -5 }]);
      // Só o `Date` fica falso (a API e o banco em máquinas diferentes); os relógios do pg e do jest seguem.
      jest.useFakeTimers({
        now: Date.now() - 2000,
        doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'hrtime', 'performance'],
      });
      try {
        // Antes: `inicio <= <a hora da API>` escondia a marca que o banco acabara de gravar — o painel e o atendente sem chuva.
        expect((await agoraSvc.marcarChuva(user(), null, { chovendo: true })).chuva).toMatchObject({ fonte: 'botao' });
        expect([...(await chovendoNosPedidos(db, T, [pr]))]).toEqual([pr]);
        expect((await agoraSvc.marcarChuva(user(), null, { chovendo: false })).chuva).toBeNull();
        expect((await chovendoNosPedidos(db, T, [pr])).size).toBe(0);
      } finally {
        jest.useRealTimers();
      }
    });

    it('a causa do episódio: só nos tipos que pedem, a "Outra" com o texto, só desta empresa; campo a mais é 400', async () => {
      expect(await agoraSvc.anotarCausa(user(), null, EP, { causa: 'chuva' })).toEqual({ ok: true, causa: 'chuva', causaTexto: null });
      await expect(agoraSvc.anotarCausa(user(), null, EP, { causa: 'outra' })).rejects.toThrow('Conte o que houve');
      expect(await agoraSvc.anotarCausa(user(), E, EP, { causa: 'outra', texto: '  festa no bairro  ' })).toMatchObject({ causa: 'outra', causaTexto: 'festa no bairro' });
      await expect(agoraSvc.anotarCausa(user(), null, EPS, { causa: 'chuva' })).rejects.toThrow('não pede causa');
      await expect(agoraSvc.anotarCausa(user(), null, EP, { causa: 'chuva', quem: 'x' })).rejects.toThrow('Campo desconhecido');
      await expect(agoraSvc.anotarCausa({ ...user(), tenantId: T2 }, null, EP, { causa: 'chuva' })).rejects.toThrow('não é desta loja');
      await expect(agoraSvc.anotarCausa(user(), null, 'nao-e-uuid', { causa: 'chuva' })).rejects.toThrow('Episódio inválido');
      expect((await q(`select causa, causa_texto, causa_por::text as por from tempo_episodio where id = $1`, [EP]))[0]).toEqual({
        causa: 'outra',
        causa_texto: 'festa no bairro',
        por: P,
      });
      expect(auditadas.filter((x) => x.acao === 'tempo_causa_anotada')).toHaveLength(2);
    });

    it('os ajustes: o padrão, salvar só o que mudou (a outra tela não é desfeita), mínimo × máximo, "Avisar no início" só com a curva', async () => {
      expect(await ajustesSvc.ler(T, null)).toMatchObject({ unidadeId: E, ajustes: AJUSTES_DO_TEMPO_PADRAO, configuradoMin: 40, nivel: 0, curvaPronta: false });
      const l1 = await ajustesSvc.salvar(user(), null, { margemMin: 20 });
      expect(l1.ajustes).toMatchObject({ margemMin: 20, maximoMin: 90 });
      expect(auditadas.find((x) => x.acao === 'tempo_ajustes_alterados')?.detalhe).toEqual({ margemMin: { de: 15, para: 20 } });
      const n = auditadas.length;
      await ajustesSvc.salvar(user(), null, { margemMin: 20 }); // o mesmo: nada muda, nada auditado
      expect(auditadas.length).toBe(n);
      // Outra tela salvou o máximo (100) depois que esta leu: salvar a margem não desfaz o máximo dela (V16 no banco).
      const lida = await ajustesSvc.ler(T, null);
      await q(`update tempo_loja_ajuste set maximo_min = 100 where unidade_id = $1`, [E]);
      jest.spyOn(ajustesSvc, 'ler').mockResolvedValueOnce(lida);
      expect((await ajustesSvc.salvar(user(), null, { margemMin: 25 })).ajustes).toMatchObject({ margemMin: 25, maximoMin: 100 });
      // O mínimo que cruza o máximo que outra tela gravou ao mesmo tempo: a regra do banco recusa → 409.
      await q(`update tempo_loja_ajuste set maximo_min = 30 where unidade_id = $1`, [E]);
      jest.spyOn(ajustesSvc, 'ler').mockResolvedValueOnce(lida);
      await expect(ajustesSvc.salvar(user(), null, { minimoMin: 40 })).rejects.toThrow('mudaram ao mesmo tempo');
      await q(`update tempo_loja_ajuste set maximo_min = 90 where unidade_id = $1`, [E]);
      // As recusas antes de gravar (V86, V158).
      await expect(ajustesSvc.salvar(user(), null, { minimoMin: 95 })).rejects.toThrow('O mínimo precisa ser menor que o máximo.');
      await expect(ajustesSvc.salvar(user(), null, { margemMin: 40 })).rejects.toThrow('Use de 5 a 30 min');
      await expect(ajustesSvc.salvar(user(), null, { publicarIfood: true })).rejects.toThrow('ainda não está disponível');
      await expect(ajustesSvc.salvar(user(), null, { margem: 20 })).rejects.toThrow('Ajuste desconhecido');
      await expect(ajustesSvc.salvar(user(), null, { avisoNoInicio: true })).rejects.toThrow('curva da carga');
      await expect(ajustesSvc.salvar({ ...user(), tenantId: T2 }, null, { margemMin: 20 })).rejects.toMatchObject({ response: { code: 'ESCOLHA_A_LOJA' } });
      expect((await q(`select margem_min, maximo_min, aviso_no_inicio from tempo_loja_ajuste where unidade_id = $1`, [E]))[0]).toEqual({
        margem_min: 25,
        maximo_min: 90,
        aviso_no_inicio: false,
      });
      // A curva pronta (a loja aprendeu): "Avisar no início" liga, e o atendente avisa com a foto de agora na alta.
      const { nivel, medidas } = medidasDaLoja({
        semanas: 8,
        preparoN: 2000,
        trajetoN: 400,
        curvaMenorFaixa: { n: 200, rotulo: '20 a 29' },
        horariosComPadrao: 100,
        horasChuva: 0,
      });
      await q(`insert into tempo_loja_aprendizado (unidade_id, tenant_id, nivel, medidas, semanas) values ($1, $2, $3, $4::jsonb, 8)`, [E, T, nivel, JSON.stringify(medidas)]);
      expect(await avisoNoInicioDaLoja(db, T, E)).toBe(false);
      expect(await ajustesSvc.salvar(user(), null, { avisoNoInicio: true })).toMatchObject({ curvaPronta: true, ajustes: { avisoNoInicio: true } });
      expect(await avisoNoInicioDaLoja(db, T, E)).toBe(true);
      expect(await avisoNoInicioDaLoja(db, T2, E)).toBe(false);
    });

    it('o tempo agora traz o que a faixa mostra: o que a loja aprendeu, o normal do horário e o pico de cada episódio', async () => {
      const {
        t: T3,
        lojas: [L, L2],
      } = await empresa('teste tempo — o que a faixa mostra', [{ nome: 'Loja que aprendeu' }, { nome: 'Loja nova' }]);
      // O instante da foto é fixo (a chave do padrão sai dele, no fuso da loja); a leitura, 2 min depois.
      const inst = em(-5 * 60);
      const leitura = new Date(inst.getTime() + 2 * MIN);
      const desde = new Date(inst.getTime() - 30 * MIN);
      await q(
        `insert into tempo_loja_foto (tenant_id, unidade_id, instante, nivel, regime, carga, em_andamento, atrasados, preparo_n, preparo_min,
                                      preparo_normal_min, preparo_esperado_min, preparo_usado_min, trajeto_n, trajeto_min, trajeto_fonte,
                                      ultima_hora, chuva, margem_min, chuva_extra_min, prazo_configurado_min, prazo_calculado_min,
                                      prazo_sombra_min, prazo_sombra_desde)
         values ($1, $2, $3, 4, 'normal', 3, 2, 0, 6, 11.5, 13, null, 14, 5, 14, 'recente', 4, 'sim', 20, 6.5, 40, 55, 55, $4),
                ($1, $5, $3, 0, 'sem_dados', 9, 4, 1, 2, 12, null, null, null, 0, null, null, 9, 'nao_sei', null, null, 40, null, null, null)`,
        [T3, L, inst, desde, L2],
      );
      const pronta = medidasDaLoja({ semanas: 8, preparoN: 2000, trajetoN: 400, curvaMenorFaixa: { n: 200, rotulo: '20 a 29' }, horariosComPadrao: 100, horasChuva: 0 });
      const chave = regras.horarioDaUltimaHora(inst, 'America/Sao_Paulo');
      await q(`insert into tempo_loja_aprendizado (unidade_id, tenant_id, nivel, medidas, semanas, padrao) values ($1, $2, $3, $4::jsonb, 8, $5::jsonb)`, [
        L,
        T3,
        pronta.nivel,
        JSON.stringify(pronta.medidas),
        JSON.stringify({ [chave]: [19.6, 28, 35.4] }),
      ]);
      await q(
        `insert into tempo_episodio (tenant_id, unidade_id, tipo, inicio, fim, pico_carga, pico_preparo_min, esperado_min, pedidos, atrasados)
         values ($1, $2, 'atraso_fora_padrao', $3, null, 18, 31.5, 22, 9, 4),
                ($1, $2, 'alta_demanda', $4, $3, 30, 40, 25, 20, 10)`,
        [T3, L, new Date(inst.getTime() - 20 * MIN), new Date(inst.getTime() - 90 * MIN)],
      );

      const a = await agoraSvc.lerAgora(T3, L, leitura);
      expect(pronta.nivel).toBe(4);
      expect(a.aprendizado).toEqual({ nivel: 4, curvaPronta: true, faltaCurva: null });
      // Os pedidos da última hora e o normal do horário (p10 a p90 do padrão, arredondados) — os números da faixa "Poucos pedidos".
      expect(a.demanda).toEqual({ ultimaHora: 4, normalDe: 20, normalAte: 35 });
      expect(a.foto).toMatchObject({
        preparoMin: 14, // o que entrou na conta
        preparoMedidoMin: 11.5,
        preparoNormalMin: 13,
        preparoEsperadoMin: null,
        trajetoMin: 14,
        trajetoFonte: 'recente',
        chuva: 'sim',
        ultimaHora: 4,
        margemMin: 20,
        chuvaExtraMin: 6.5,
        prazoCalculadoMin: 55,
        prazoSombraMin: 55,
        prazoSombraDesde: desde.toISOString(),
      });
      // Só o episódio aberto, com o pico, o esperado, os pedidos e os atrasados (o fechado sai da lista).
      expect(a.episodios).toEqual([
        expect.objectContaining({ tipo: 'atraso_fora_padrao', pedeCausa: true, causa: null, picoCarga: 18, picoPreparoMin: 31.5, esperadoMin: 22, pedidos: 9, atrasados: 4 }),
      ]);

      // A curva ainda não pronta: o que falta (a frase dos níveis); o padrão da semana não pronto não dá o normal do horário,
      // mesmo com o horário gravado.
      const aprendendo = medidasDaLoja({ semanas: 2, preparoN: 2000, trajetoN: 400, curvaMenorFaixa: { n: 200, rotulo: '20 a 29' }, horariosComPadrao: 100, horasChuva: 0 });
      const faltaCurva = aprendendo.medidas.find((m) => m.chave === 'curva')!.falta;
      expect(faltaCurva).toBeTruthy();
      await q(`update tempo_loja_aprendizado set nivel = $2, medidas = $3::jsonb where unidade_id = $1`, [L, aprendendo.nivel, JSON.stringify(aprendendo.medidas)]);
      const b = await agoraSvc.lerAgora(T3, L, leitura);
      expect(b.aprendizado).toEqual({ nivel: aprendendo.nivel, curvaPronta: false, faltaCurva });
      expect(b.demanda).toBeNull();
      // O padrão pronto, mas sem este horário: sem o normal (a faixa não inventa número).
      await q(`update tempo_loja_aprendizado set nivel = $2, medidas = $3::jsonb, padrao = $4::jsonb where unidade_id = $1`, [
        L,
        pronta.nivel,
        JSON.stringify(pronta.medidas),
        JSON.stringify({ [chave === '0-0' ? '0-1' : '0-0']: [19.6, 28, 35.4] }),
      ]);
      expect((await agoraSvc.lerAgora(T3, L, leitura)).demanda).toBeNull();

      // A loja sem o aprendizado gravado (a rotina ainda não passou): nível 0, nada pronto, sem o normal do horário.
      const c = await agoraSvc.lerAgora(T3, L2, leitura);
      expect(c.aprendizado).toEqual({ nivel: 0, curvaPronta: false, faltaCurva: null });
      expect(c.demanda).toBeNull();
      expect(c.foto).toMatchObject({ regime: 'sem_dados', margemMin: null, chuvaExtraMin: null, prazoCalculadoMin: null, ultimaHora: 9 });
      expect(c.episodios).toEqual([]);
    });

    it('o relatório do modo sombra: as entregas terminadas das últimas 4 semanas, por situação da cozinha, só desta loja (V144)', async () => {
      const {
        t: TS,
        lojas: [SA, SB],
      } = await empresa('teste tempo — sombra', [{ nome: 'Loja A' }, { nome: 'Loja B' }]);
      const {
        t: TO,
        lojas: [SO],
      } = await empresa('teste tempo — sombra de outra empresa', [{ nome: 'Loja de fora' }]);
      const DIA_MIN = 24 * 60;
      type Pz = { k: string; loja?: string; tenant?: string; tipo?: string; situacao?: string; regime: string | null; quando: number; prazo: number | null; total: number; atraso: number };
      const lista: Pz[] = [];
      // Cozinha tranquila: 12 entregas; no prazo se ligado, 9 (a 9ª exatamente no prazo); no prazo hoje, 6 (a 6ª com atraso 0).
      [35, 35, 40, 40, 40, 45, 45, 45, 50, 50, 55, 60].forEach((p, i) =>
        lista.push({ k: `n${i}`, regime: 'normal', quando: -(i * DIA_MIN + 60), prazo: p, total: i < 8 ? p - 5 : i === 8 ? p : p + 10, atraso: i < 5 ? -3 : i === 5 ? 0 : 7 }),
      );
      // Cozinha cheia: 8 entregas; 4 no prazo se ligado, 2 hoje.
      [60, 60, 65, 65, 70, 70, 75, 80].forEach((p, i) =>
        lista.push({ k: `a${i}`, regime: 'alta', quando: -((i + 1) * 2 * DIA_MIN), prazo: p, total: i < 4 ? p - 2 : p + 5, atraso: i < 2 ? -1 : 4 }),
      );
      // Sem medida (o regime vazio e o "sem_dados" são a mesma situação); a primeira na borda das 4 semanas: entra.
      lista.push({ k: 's0', regime: null, quando: -28 * DIA_MIN, prazo: 40, total: 38, atraso: -5 });
      lista.push({ k: 's1', regime: 'sem_dados', quando: -20 * DIA_MIN, prazo: 50, total: 60, atraso: 0 });
      // As que ficam fora — cada uma contaria "no prazo" nas duas contas se entrasse.
      const fora = { regime: 'normal', prazo: 40, total: 30, atraso: -5 };
      lista.push({ k: 'x-antes', ...fora, quando: -28 * DIA_MIN - 1 });
      lista.push({ k: 'x-depois', ...fora, quando: 1 });
      lista.push({ k: 'x-retirada', ...fora, quando: -100, tipo: 'retirada' });
      lista.push({ k: 'x-andamento', ...fora, quando: -100, situacao: 'andamento' });
      lista.push({ k: 'x-cancelado', ...fora, quando: -100, situacao: 'cancelado' });
      lista.push({ k: 'x-sem-sombra', ...fora, quando: -100, prazo: null });
      lista.push({ k: 'x-loja-b', ...fora, quando: -100, loja: SB });
      lista.push({ k: 'x-outra', ...fora, quando: -100, loja: SO, tenant: TO });

      const ids = {
        ...(await inserir(TS, SA, lista.filter((x) => !x.tenant).map((x) => ({ k: x.k, loja: x.loja ?? SA, tipo: x.tipo, criado: x.quando })))),
        ...(await inserir(TO, SO, lista.filter((x) => x.tenant).map((x) => ({ k: x.k, criado: x.quando })))),
      };
      await q(
        `insert into pedido_prazo (pedido_id, tenant_id, unidade_id, canal, tipo, modo, pedido_em, regime, prazo_sombra_min, total_min, atraso_min, situacao)
         select x.pedido_id, x.tenant_id, x.unidade_id, 'cardapio', x.tipo, 'loja', x.pedido_em, x.regime, x.prazo, x.total, x.atraso, x.situacao
           from jsonb_to_recordset($1::jsonb) as x(pedido_id uuid, tenant_id uuid, unidade_id uuid, tipo text, pedido_em timestamptz, regime text,
                prazo integer, total numeric, atraso numeric, situacao text)`,
        [
          JSON.stringify(
            lista.map((x) => ({
              pedido_id: ids[x.k],
              tenant_id: x.tenant ?? TS,
              unidade_id: x.loja ?? SA,
              tipo: x.tipo ?? 'entrega',
              pedido_em: iso(x.quando),
              regime: x.regime,
              prazo: x.prazo,
              total: x.total,
              atraso: x.atraso,
              situacao: x.situacao ?? 'terminado',
            })),
          ),
        ],
      );

      const r = await ajustesSvc.sombra(TS, SA, AGORA);
      expect(r).toMatchObject({ unidadeId: SA, dias: SOMBRA_DIAS, entregas: 22, suficiente: true, noPrazoSeLigado: 64, noPrazoHoje: 45 }); // 14 e 10 de 22
      expect(r.escolhaALoja).toBeUndefined();
      expect([r.desde, r.ate]).toEqual([iso(-28 * DIA_MIN), iso(-60)]);
      // "Prometeria" = do 1º ao 3º quartil (percentile_disc: um valor que existiu); a ordem: tranquila, cheia, sem medida.
      expect(r.situacoes).toEqual([
        { regime: 'normal', entregas: 12, prometeriaDe: 40, prometeriaAte: 50, noPrazoSeLigado: 75, noPrazoHoje: 50 },
        { regime: 'alta', entregas: 8, prometeriaDe: 60, prometeriaAte: 70, noPrazoSeLigado: 50, noPrazoHoje: 25 },
        { regime: 'sem_dados', entregas: 2, prometeriaDe: 40, prometeriaAte: 50, noPrazoSeLigado: 50, noPrazoHoje: 100 },
      ]);

      // A janela anda com o `agora` (a hora do banco quando não vem — V144): 3 dias antes, 19 entregas — abaixo do mínimo, a
      // tela diz "ainda poucas" (a de 28 dias e 1 min antes de AGORA entra nesta janela).
      expect(await ajustesSvc.sombra(TS, SA, em(-3 * DIA_MIN))).toMatchObject({ entregas: SOMBRA_MINIMO_ENTREGAS - 1, suficiente: false });
      // Nada na janela: vazio, sem período.
      expect(await ajustesSvc.sombra(TS, SA, em(-60 * DIA_MIN))).toEqual({
        unidadeId: SA,
        dias: SOMBRA_DIAS,
        desde: null,
        ate: null,
        entregas: 0,
        suficiente: false,
        noPrazoSeLigado: null,
        noPrazoHoje: null,
        situacoes: [],
      });
      // Cada loja vê a sua; a empresa de duas lojas sem escolher: "escolha a loja"; a loja de outra empresa: 400.
      expect(await ajustesSvc.sombra(TS, SB, AGORA)).toMatchObject({ unidadeId: SB, entregas: 1 });
      expect(await ajustesSvc.sombra(TS, null, AGORA)).toMatchObject({ unidadeId: null, escolhaALoja: true, entregas: 0, situacoes: [] });
      await expect(ajustesSvc.sombra(TS, SO, AGORA)).rejects.toThrow('Essa loja não é desta empresa.');
      expect(await ajustesSvc.sombra(TO, null, AGORA)).toMatchObject({ unidadeId: SO, entregas: 1, suficiente: false });
    });

    it('no servidor da loja: pede à nuvem (o painel, a chuva e a causa); a recusa chega com a mensagem; sem a nuvem = "sem conexão" ou 503', async () => {
      const nuvem = new TempoAgoraService(db, auditoria);
      const loja = new TempoAgoraService(db, auditoria);
      const pedidos: Array<{ url: string; corpo: any }> = [];
      const resposta = (status: number, j: any) => ({ ok: status < 300, status, json: async () => j, text: async () => JSON.stringify(j) });
      // A nuvem de mentira: as rotas do token do sincronismo, pelo serviço de verdade (a loja do token é a E).
      loja.transporteDaNuvem = async (url, pedido) => {
        const corpo = pedido.body ? JSON.parse(String(pedido.body)) : undefined;
        pedidos.push({ url, corpo });
        const u = new URL(url);
        try {
          if (u.pathname.endsWith('/tempo-estimado/agora/loja')) return resposta(200, await nuvem.agoraParaOServidor(T, E, u.searchParams.get('unidadeId')));
          if (u.pathname.endsWith('/tempo-estimado/chuva/loja')) return resposta(201, await nuvem.chuvaDoServidor(T, E, corpo));
          const m = u.pathname.match(/\/tempo-estimado\/episodios\/([^/]+)\/causa\/loja$/);
          if (m) return resposta(201, await nuvem.causaDoServidor(T, E, m[1], corpo));
          return resposta(404, { message: 'rota desconhecida' });
        } catch (e: any) {
          return resposta(typeof e?.getStatus === 'function' ? e.getStatus() : 500, { message: e?.message });
        }
      };
      const antes = { edge: process.env.EDGE_MODE, nuvem: process.env.CLOUD_API, token: process.env.SYNC_TOKEN };
      process.env.EDGE_MODE = 'true';
      process.env.CLOUD_API = 'https://nuvem.teste/api/v1';
      process.env.SYNC_TOKEN = 'tok-teste';
      try {
        const a = await loja.agora(T, null);
        expect(a).toMatchObject({ unidadeId: E, publicado: false });
        expect(a.semConexao).toBeUndefined();
        expect((await loja.marcarChuva(user(), null, { chovendo: true })).chuva).toMatchObject({ fonte: 'botao' });
        expect(pedidos[pedidos.length - 1].corpo).toEqual({ chovendo: true, colaboradorId: P, categoria: 'gerente', unidadeId: null });
        expect((await loja.marcarChuva(user(), null, { chovendo: false })).chuva).toBeNull();
        expect(await loja.anotarCausa(user(), null, EP, { causa: 'insumo' })).toEqual({ ok: true, causa: 'insumo', causaTexto: null });
        // As recusas da nuvem chegam com a mensagem dela.
        await expect(loja.anotarCausa(user(), null, EPS, { causa: 'chuva' })).rejects.toThrow('não pede causa');
        await expect(loja.anotarCausa(user(), null, randomUUID(), { causa: 'chuva' })).rejects.toThrow('não é desta loja');
        await expect(loja.marcarChuva({ ...user(), colaboradorId: randomUUID() }, null, { chovendo: true })).rejects.toThrow('não é desta empresa');
        // O corpo errado nem sai do servidor da loja (V158).
        const n = pedidos.length;
        await expect(loja.marcarChuva(user(), null, { chovendo: 'sim' })).rejects.toThrow();
        await expect(loja.anotarCausa(user(), null, EP, { causa: 'chuva', x: 1 })).rejects.toThrow('Campo desconhecido');
        expect(pedidos.length).toBe(n);
        // Sem a nuvem: o painel diz "sem conexão" (não "sem dados" — V37); a chuva pede para tentar de novo (503).
        loja.transporteDaNuvem = async () => {
          throw new Error('recusado pelo teste');
        };
        expect(await loja.agora(T, null)).toMatchObject({ semConexao: true, foto: null });
        await expect(loja.marcarChuva(user(), null, { chovendo: true })).rejects.toThrow('Sem conexão com a nuvem');
        // A nuvem respondeu por outra empresa: "sem conexão", nunca os dados dela.
        loja.transporteDaNuvem = async () => resposta(200, { tenantId: T2, agora: { unidadeId: lojas2[0] } });
        expect(await loja.agora(T, null)).toMatchObject({ semConexao: true, unidadeId: null });
      } finally {
        for (const [k, v] of [['EDGE_MODE', antes.edge], ['CLOUD_API', antes.nuvem], ['SYNC_TOKEN', antes.token]] as const) {
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
        }
      }
    });
  });
});
