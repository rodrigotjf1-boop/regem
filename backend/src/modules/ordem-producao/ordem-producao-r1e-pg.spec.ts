import * as bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FichasService } from '../fichas/fichas.service';
import { ProducaoService } from '../producao/producao.service';
import { OrdemProducaoService } from './ordem-producao.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE (PDF "Regem_Estoque_R1_c5dbae1", frente E — ordens de produção), contra o Postgres real (TEST_PG_URL), com os
// serviços de verdade (fichas, produção e ordem). Os números são os do auditor: a ficha da massa rende 1 kg, consome 1 kg de farinha
// e tem porção de 100 g; a ordem de 2 porções movimenta 0,2 kg. Cada teste cria a SUA empresa (o CI divide o banco entre as specs).
// Só o relógio (`Date`) é simulado: os temporizadores do pg seguem os de verdade.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('ordem-producao-r1e-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const SO_O_RELOGIO: any[] = [
  'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
  'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
];
/** 07/12/2026 03h30 UTC = 23h30 de 06/12 em Manaus e 00h30 de 07/12 em São Paulo — o instante do auditor. */
const NOITE_EM_MANAUS = new Date('2026-12-07T03:30:00Z');

descrever('ordens de produção — auditoria do Estoque R1, frente E (78, 82, 98, 99, 100, 101)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const registros: any[] = [];
  const auditoria = { registrar: async (r: any) => void registros.push(r) } as any;
  const fichas = new FichasService(db, auditoria);
  const producao = new ProducaoService(db, auditoria);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const PIN = '4321';

  afterEach(() => jest.useRealTimers());
  afterAll(async () => {
    jest.useRealTimers();
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  }, 120_000);

  const as = (instante: Date) => jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: instante });

  /** Uma empresa com uma loja no fuso `fuso`, a cozinheira com PIN, a farinha e a massa (kg). */
  async function empresa(nome: string, fuso = 'America/Sao_Paulo', opcoes: { massaObrigatoria?: boolean } = {}) {
    const t = (await q(`insert into empresa (nome) values ($1) returning id`, [`teste r1e ${nome}`]))[0].id as string;
    empresas.push(t);
    const loja = (await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja', $2) returning id`, [t, fuso]))[0].id as string;
    await q(`insert into colaborador (tenant_id, nome, pin_hash) values ($1, 'Cozinheira', $2)`, [t, await bcrypt.hash(PIN, 4)]);
    const farinha = (await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Farinha', 'kg') returning id`, [t]))[0].id as string;
    const massa = (
      await q(`insert into item_estoque (tenant_id, nome, unidade_medida, validade_obrigatoria) values ($1, 'Massa', 'kg', $2) returning id`, [
        t,
        opcoes.massaObrigatoria === true,
      ])
    )[0].id as string;
    const eventos: any[] = [];
    const svc = new (OrdemProducaoService as any)(db, producao, auditoria, { emit: (nome: string, p: any) => eventos.push({ nome, ...p }) }) as OrdemProducaoService;
    const movimentos = async () =>
      (await q(
        `select i.nome, m.tipo, m.quantidade::float8 as q, m.data::text as data from movimento_estoque m join item_estoque i on i.id = m.item_id
          where m.tenant_id = $1 order by i.nome, m.tipo`,
        [t],
      )) as { nome: string; tipo: string; q: number; data: string }[];
    const lotes = async () =>
      (await q(
        `select i.nome, l.quantidade::float8 as q, l.validade::text as validade, l.validade_pendente as pendente, l.entrada::text as entrada,
                l.unidade_id as loja
           from lote l join item_estoque i on i.id = l.item_id where l.tenant_id = $1 order by i.nome`,
        [t],
      )) as any[];
    return { t, loja, farinha, massa, svc, movimentos, lotes, eventos };
  }

  /** A ficha do auditor, pelo serviço: rende 1 kg, consome 1 kg de farinha, porção de 100 g. */
  async function fichaDaMassa(e: Awaited<ReturnType<typeof empresa>>) {
    const f: any = await fichas.create(e.t, {
      nome: 'Massa de pão',
      rendimento: 1,
      rendimentoUnidade: 'kg',
      porcaoTamanho: 100,
      porcaoUnidade: 'g',
      ingredientes: [{ insumoNome: 'Farinha', itemId: e.farinha, quantidade: 1, unidade: 'kg', fatorCorrecao: 1, custoUnitario: 5 } as any],
    } as any);
    return f.id as string;
  }

  /** Cria a ordem do auditor (liberada, na loja, com a massa de saída) e devolve o id. */
  async function ordem(e: Awaited<ReturnType<typeof empresa>>, ficha: string, extra: Record<string, unknown> = {}) {
    const o: any = await e.svc.criar(e.t, null as any, {
      fichaId: ficha, itemSaidaId: e.massa, quantidadePlanejada: 2, unidade: 'porção', dataProducao: '2026-12-06', unidadeId: e.loja, liberar: true, ...extra,
    });
    return o.id as string;
  }

  describe('EST-R1-101 — a produção entra no razão no dia da LOJA', () => {
    it('concluída em Manaus às 23h30 de 06/12 (03h30 UTC de 07/12): as duas movimentações de 0,2 kg ficam em 06/12 (antes: 07/12)', async () => {
      const e = await empresa('dia manaus', 'America/Manaus');
      const ficha = await fichaDaMassa(e);
      const id = await ordem(e, ficha);
      as(NOITE_EM_MANAUS);
      await e.svc.concluir(e.t, id, { tipo: 'total', pin: PIN });
      expect(await e.movimentos()).toEqual([
        { nome: 'Farinha', tipo: 'saida', q: 0.2, data: '2026-12-06' },
        { nome: 'Massa', tipo: 'entrada', q: 0.2, data: '2026-12-06' },
      ]);
    });

    it('o controle: a mesma conclusão na loja de São Paulo (00h30 de 07/12) entra em 07/12', async () => {
      const e = await empresa('dia sao paulo', 'America/Sao_Paulo');
      const ficha = await fichaDaMassa(e);
      const id = await ordem(e, ficha);
      as(NOITE_EM_MANAUS);
      await e.svc.concluir(e.t, id, { tipo: 'total', pin: PIN });
      expect((await e.movimentos()).map((m) => m.data)).toEqual(['2026-12-07', '2026-12-07']);
    });
  });

  describe('EST-R1-82 — a unidade da ordem entra na conta', () => {
    const semData = (ms: { nome: string; tipo: string; q: number }[]) => ms.map(({ nome, tipo, q }) => ({ nome, tipo, q }));

    it('ficha de 1 kg com porção de 100 g: a ordem de 1 kg diz 1 kg e movimenta 1 kg de farinha e de massa (antes: 0,1 kg — contava porções)', async () => {
      const e = await empresa('unidade kg');
      const ficha = await fichaDaMassa(e);
      const id = await ordem(e, ficha, { quantidadePlanejada: 1, unidade: 'kg' });
      await e.svc.concluir(e.t, id, { tipo: 'total', pin: PIN });
      expect((await q(`select quantidade_planejada::float8 as q, unidade from ordem_producao where id = $1`, [id]))[0]).toEqual({ q: 1, unidade: 'kg' });
      expect(semData(await e.movimentos())).toEqual([
        { nome: 'Farinha', tipo: 'saida', q: 1 },
        { nome: 'Massa', tipo: 'entrada', q: 1 },
      ]);
    });

    it('o controle do auditor (2 porções = 0,2 kg), 500 grama = 0,5 kg e o parcial em grama (300 de 500 = 0,3 kg)', async () => {
      const e = await empresa('unidade controle');
      const ficha = await fichaDaMassa(e);
      await e.svc.concluir(e.t, await ordem(e, ficha), { tipo: 'total', pin: PIN });
      expect(semData(await e.movimentos())).toEqual([
        { nome: 'Farinha', tipo: 'saida', q: 0.2 },
        { nome: 'Massa', tipo: 'entrada', q: 0.2 },
      ]);
      const g = await empresa('unidade grama');
      const fg = await fichaDaMassa(g);
      await g.svc.concluir(g.t, await ordem(g, fg, { quantidadePlanejada: 500, unidade: 'g' }), { tipo: 'total', pin: PIN });
      expect(semData(await g.movimentos()).map((m) => m.q)).toEqual([0.5, 0.5]);
      const p = await empresa('unidade parcial');
      const fp = await fichaDaMassa(p);
      await p.svc.concluir(p.t, await ordem(p, fp, { quantidadePlanejada: 500, unidade: 'grama' }), { tipo: 'parcial', quantidadeProduzida: 300, pin: PIN });
      expect(semData(await p.movimentos()).map((m) => m.q)).toEqual([0.3, 0.3]);
    });

    it('a unidade que não se converte no rendimento (litro numa ficha em kg) é recusada ao criar a ordem e a recorrência — nada se grava', async () => {
      const e = await empresa('unidade sem conta');
      const ficha = await fichaDaMassa(e);
      const erro: any = await ordem(e, ficha, { quantidadePlanejada: 1, unidade: 'litro' }).catch((x) => x);
      expect(erro?.status).toBe(400);
      expect(erro?.response?.code).toBe('UNIDADE_DA_ORDEM');
      expect(erro?.message).toMatch(/rende em kg\. Escolha porção, kg, grama/);
      const rec: any = await e.svc
        .criarRecorrencia(e.t, null as any, { fichaId: ficha, quantidadePlanejada: 1, unidade: 'litro', titulo: 'Massa', unidadeId: e.loja })
        .catch((x) => x);
      expect(rec?.status).toBe(400);
      expect(Number((await q(`select count(*)::int as n from ordem_producao where tenant_id = $1`, [e.t]))[0].n)).toBe(0);
      expect(Number((await q(`select count(*)::int as n from tarefa_def where tenant_id = $1`, [e.t]))[0].n)).toBe(0);
    });

    it('quem não escolhe ("unidade", a ordem do atacado e a API) segue como sempre: com porção, porções; sem porção, fichas inteiras', async () => {
      const e = await empresa('unidade padrao');
      const ficha = await fichaDaMassa(e);
      await e.svc.concluir(e.t, await ordem(e, ficha, { quantidadePlanejada: 2, unidade: undefined }), { tipo: 'total', pin: PIN });
      expect(semData(await e.movimentos()).map((m) => m.q)).toEqual([0.2, 0.2]);
    });
  });

  describe('EST-R1-78 — o produto feito entra com lote', () => {
    it('validade obrigatória: 2 porções de 100 g → +0,2 kg no razão e UM lote de 0,2 kg com a validade pendente, na loja e no dia dela (antes: 0 lote)', async () => {
      const e = await empresa('lote obrigatoria', 'America/Manaus', { massaObrigatoria: true });
      const ficha = await fichaDaMassa(e);
      const id = await ordem(e, ficha);
      as(NOITE_EM_MANAUS);
      const r: any = await e.svc.concluir(e.t, id, { tipo: 'total', pin: PIN });
      expect((await e.movimentos()).find((m) => m.tipo === 'entrada')).toMatchObject({ nome: 'Massa', q: 0.2 });
      expect(await e.lotes()).toEqual([{ nome: 'Massa', q: 0.2, validade: null, pendente: true, entrada: '2026-12-06', loja: e.loja }]);
      expect(r.estoque.lote).toEqual({ validade: null, validadePendente: true }); // a tela avisa "validade a confirmar"
    });

    it('a ficha com validade de fechado (3 dias): o lote vence no dia da produção + 3, sem pendência — obrigatória ou não', async () => {
      for (const obrigatoria of [true, false]) {
        const e = await empresa(`lote validade ficha ${obrigatoria}`, 'America/Sao_Paulo', { massaObrigatoria: obrigatoria });
        const ficha = await fichaDaMassa(e);
        await q(`update ficha_tecnica set validade_dias = 3 where id = $1`, [ficha]);
        const id = await ordem(e, ficha);
        as(new Date('2026-12-06T15:00:00Z'));
        await e.svc.concluir(e.t, id, { tipo: 'total', pin: PIN });
        jest.useRealTimers();
        expect(await e.lotes()).toEqual([{ nome: 'Massa', q: 0.2, validade: '2026-12-09', pendente: false, entrada: '2026-12-06', loja: e.loja }]);
      }
    });

    it('o controle: produto sem validade obrigatória e ficha sem validade — sem lote (nada a rastrear), como a compra sem validade', async () => {
      const e = await empresa('lote nenhum');
      const ficha = await fichaDaMassa(e);
      const id = await ordem(e, ficha);
      const r: any = await e.svc.concluir(e.t, id, { tipo: 'total', pin: PIN });
      expect(await e.lotes()).toEqual([]);
      expect(r.estoque.lote).toBeNull();
    });

    it('o lote do produzido é o que a venda seguinte consome em FEFO (entra no PVPS)', async () => {
      const e = await empresa('lote fefo', 'America/Sao_Paulo', { massaObrigatoria: true });
      const ficha = await fichaDaMassa(e);
      await q(`update ficha_tecnica set validade_dias = 2 where id = $1`, [ficha]);
      await e.svc.concluir(e.t, await ordem(e, ficha), { tipo: 'total', pin: PIN });
      // Uma ficha que usa 0,05 kg de massa por porção, produzida direto: a saída de massa sai do lote do produzido.
      const usa: any = await fichas.create(e.t, {
        nome: 'Pão', rendimento: 1, rendimentoUnidade: 'unidade',
        ingredientes: [{ insumoNome: 'Massa', itemId: e.massa, quantidade: 0.05, unidade: 'kg', fatorCorrecao: 1, custoUnitario: 0 } as any],
      } as any);
      await producao.produzir(e.t, null as any, 'gerente', { fichaId: usa.id, quantidade: 1 } as any, undefined, e.loja);
      const [l] = await q(`select (l.quantidade - coalesce((select sum(ml.quantidade) from movimento_lote ml where ml.lote_id = l.id), 0))::float8 as saldo
                             from lote l where l.tenant_id = $1`, [e.t]);
      expect(l.saldo).toBeCloseTo(0.15, 9);
    });
  });

  describe('EST-R1-98 — a pendência só vira crítica depois do fim do dia da PRÓPRIA loja', () => {
    const situacao = async (id: string) => (await q(`select status from ordem_producao where id = $1`, [id]))[0].status as string;

    it('ordens de 06/12 aguardando em Manaus e em São Paulo (mesma empresa): às 03h30 UTC de 07/12 só a de São Paulo fica crítica; às 04h30 UTC, a de Manaus também (antes: as duas às 03h30)', async () => {
      const e = await empresa('critica dois fusos', 'America/Manaus');
      const sp = (await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja SP', 'America/Sao_Paulo') returning id`, [e.t]))[0].id as string;
      const ficha = await fichaDaMassa(e);
      const manaus = await ordem(e, ficha);
      const saoPaulo = await ordem(e, ficha, { unidadeId: sp });
      const semLoja = await ordem(e, ficha, { unidadeId: null }); // empresa de duas lojas: sem loja = o fuso da operação
      for (const id of [manaus, saoPaulo, semLoja]) await e.svc.concluir(e.t, id, { tipo: 'total', viaImpressa: true });
      as(NOITE_EM_MANAUS);
      expect(await (e.svc as any).promoverPendenciasCriticas(e.t, NOITE_EM_MANAUS)).toBe(2);
      expect([await situacao(manaus), await situacao(saoPaulo), await situacao(semLoja)]).toEqual([
        'aguardando_lancamento', 'pendencia_critica', 'pendencia_critica',
      ]);
      const depois = new Date('2026-12-07T04:30:00Z'); // 00h30 de 07/12 em Manaus: o dia dela acabou
      as(depois);
      expect(await (e.svc as any).promoverPendenciasCriticas(e.t, depois)).toBe(1);
      expect(await situacao(manaus)).toBe('pendencia_critica');
    });

    it('sem loja numa empresa de UMA loja (Manaus): vale o fuso dela; e a ordem do dia que ainda corre não muda', async () => {
      const e = await empresa('critica sem loja', 'America/Manaus');
      const ficha = await fichaDaMassa(e);
      const semLoja = await ordem(e, ficha, { unidadeId: null });
      const hoje = await ordem(e, ficha, { dataProducao: '2026-12-07' });
      for (const id of [semLoja, hoje]) await e.svc.concluir(e.t, id, { tipo: 'total', viaImpressa: true });
      as(NOITE_EM_MANAUS);
      expect(await (e.svc as any).promoverPendenciasCriticas(e.t, NOITE_EM_MANAUS)).toBe(0);
      const depois = new Date('2026-12-08T04:30:00Z');
      as(depois);
      expect(await (e.svc as any).promoverPendenciasCriticas(e.t, depois)).toBe(2);
      expect([await situacao(semLoja), await situacao(hoje)]).toEqual(['pendencia_critica', 'pendencia_critica']);
    });
  });

  describe('EST-R1-99 — "Lançar depois" não rebaixa a pendência crítica', () => {
    const situacao = async (id: string) => (await q(`select status from ordem_producao where id = $1`, [id]))[0].status as string;

    it('ordem crítica + "Lançar depois" → 409 que diz o que fazer, e continua crítica (antes: voltava a "aguardando lançamento")', async () => {
      const e = await empresa('lancar depois critica');
      const id = await ordem(e, await fichaDaMassa(e));
      await q(`update ordem_producao set status = 'pendencia_critica' where id = $1`, [id]);
      const erro: any = await e.svc.concluir(e.t, id, { tipo: 'total', viaImpressa: true }).catch((x) => x);
      expect(erro?.status).toBe(409);
      expect(erro?.response?.code).toBe('ORDEM_MUDOU');
      expect(erro?.message).toMatch(/pendência crítica: registre como a produção terminou \(total, parcial ou não concluída\) ou cancele-a/);
      expect(erro?.response?.ordem?.status).toBe('pendencia_critica');
      expect(await situacao(id)).toBe('pendencia_critica');
      // As ações compatíveis continuam: o lançamento com PIN encerra a crítica.
      await e.svc.concluir(e.t, id, { tipo: 'parcial', quantidadeProduzida: 1, pin: PIN });
      expect(await situacao(id)).toBe('concluida_parcial');
    });

    it('o controle: liberada e em produção vão para "aguardando lançamento"; a repetição em "aguardando" devolve a ordem sem mudar; encerrada é 400', async () => {
      const e = await empresa('lancar depois controle');
      const ficha = await fichaDaMassa(e);
      const liberada = await ordem(e, ficha);
      const emProducao = await ordem(e, ficha);
      await e.svc.iniciar(e.t, emProducao);
      for (const id of [liberada, emProducao]) {
        const r: any = await e.svc.concluir(e.t, id, { tipo: 'total', viaImpressa: true });
        expect(r.status).toBe('aguardando_lancamento');
      }
      const de_novo: any = await e.svc.concluir(e.t, liberada, { tipo: 'total', viaImpressa: true });
      expect(de_novo).toMatchObject({ id: liberada, status: 'aguardando_lancamento' });
      await e.svc.concluir(e.t, liberada, { tipo: 'total', pin: PIN });
      const encerrada: any = await e.svc.concluir(e.t, liberada, { tipo: 'total', viaImpressa: true }).catch((x) => x);
      expect(encerrada?.status).toBe(400);
      expect(await situacao(liberada)).toBe('concluida_total');
    });
  });

  describe('EST-R1-100 — a recorrência confere a ficha a cada ocorrência', () => {
    const dosDia = async (t: string, dia: string) =>
      Number((await q(`select count(*)::int as n from ordem_producao where tenant_id = $1 and data_producao = $2::date`, [t, dia]))[0].n);

    it('ficha excluída: a ocorrência seguinte não gera ordem, a definição fica suspensa e o gestor recebe UM aviso de gestão (antes: ordem liberada todo dia)', async () => {
      const e = await empresa('recorrencia ficha excluida');
      const ficha = await fichaDaMassa(e);
      const def: any = await e.svc.criarRecorrencia(e.t, null as any, {
        fichaId: ficha, itemSaidaId: e.massa, quantidadePlanejada: 2, unidade: 'porção', titulo: 'Massa de pão', unidadeId: e.loja,
      });
      expect(await e.svc.gerarRecorrentes(e.t, '2027-02-01')).toBe(1); // com a ficha viva, gera
      await fichas.remove(e.t, ficha);
      e.eventos.length = 0;
      expect(await e.svc.gerarRecorrentes(e.t, '2027-02-02')).toBe(0);
      expect(await dosDia(e.t, '2027-02-02')).toBe(0);
      const [d] = await q(`select recorrencia_config -> 'suspensa' as s from tarefa_def where id = $1`, [def.id]);
      expect(d.s).toMatchObject({ motivo: 'ficha_excluida', fichaId: ficha });
      expect(e.eventos).toEqual([
        expect.objectContaining({
          nome: 'kds.alerta.sistema', tenantId: e.t, unidadeId: e.loja, soNovo: true, prioridade: 'alta', tipo: 'gestao',
          titulo: 'Produção recorrente suspensa: Massa de pão',
        }),
      ]);
      expect(e.eventos[0].detalhe).toMatch(/Tarefas › Pedidos de produção › "Nova ordem"/);
      expect(registros.filter((r) => r.tenantId === e.t && r.acao === 'recorrencia_suspensa')).toEqual([
        expect.objectContaining({ entidadeTipo: 'tarefa_def', entidadeId: def.id, detalhe: { motivo: 'ficha_excluida', fichaId: ficha } }),
      ]);
      // A passada seguinte: nem ordem, nem aviso de novo.
      expect(await e.svc.gerarRecorrentes(e.t, '2027-02-03')).toBe(0);
      expect(await dosDia(e.t, '2027-02-03')).toBe(0);
      expect(e.eventos).toHaveLength(1);
    });

    it('o controle: a outra recorrência da mesma empresa, com a ficha viva, segue gerando; criar recorrência de ficha excluída → 404 sem gravar', async () => {
      const e = await empresa('recorrencia controle');
      const viva = await fichaDaMassa(e);
      const morta = (await fichas.create(e.t, { nome: 'Molho', rendimento: 1, rendimentoUnidade: 'kg', ingredientes: [] } as any) as any).id as string;
      await e.svc.criarRecorrencia(e.t, null as any, { fichaId: viva, quantidadePlanejada: 2, unidade: 'porção', titulo: 'Massa', unidadeId: e.loja });
      await e.svc.criarRecorrencia(e.t, null as any, { fichaId: morta, quantidadePlanejada: 1, unidade: 'kg', titulo: 'Molho', unidadeId: e.loja });
      await fichas.remove(e.t, morta);
      expect(await e.svc.gerarRecorrentes(e.t, '2027-02-02')).toBe(1);
      expect((await q(`select ficha_id from ordem_producao where tenant_id = $1 and data_producao = '2027-02-02'`, [e.t])).map((o: any) => o.ficha_id)).toEqual([viva]);
      const antes = Number((await q(`select count(*)::int as n from tarefa_def where tenant_id = $1`, [e.t]))[0].n);
      const erro: any = await e.svc
        .criarRecorrencia(e.t, null as any, { fichaId: morta, quantidadePlanejada: 1, unidade: 'kg', titulo: 'Molho', unidadeId: e.loja })
        .catch((x) => x);
      expect(erro?.status).toBe(404);
      expect(Number((await q(`select count(*)::int as n from tarefa_def where tenant_id = $1`, [e.t]))[0].n)).toBe(antes);
    });
  });
});
