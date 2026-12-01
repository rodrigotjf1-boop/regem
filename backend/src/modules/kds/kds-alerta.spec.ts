import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { KdsAlertaService, passaDoLimite } from './kds-alerta.service';
import { AlertaKdsService } from './alerta-kds.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO KDS (11/11/2026) — o motor dos alertas cadastrados:
//  • o CONDICIONAL olha cada loja, só os pedidos em andamento das últimas 12 h (sem a encomenda de outro dia) — antes
//    somava a empresa inteira sem janela, e as retiradas paradas para sempre (ERR-438) faziam o alerta disparar sempre;
//  • o disparo vai para a sala da LOJA (o agendado de uma loja também);
//  • a loja do alerta é conferida na empresa; editar valida como criar; liga/desliga explícito (V15).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('kds-alerta.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(90_000);

describe('passaDoLimite (regra pura)', () => {
  it('cada operador; sem operador = ">="; limite vazio = 0', () => {
    expect(passaDoLimite(3, { operador: '>=', limiar: 3 })).toBe(true);
    expect(passaDoLimite(3, { operador: '>', limiar: 3 })).toBe(false);
    expect(passaDoLimite(0, { operador: '<', limiar: 1 })).toBe(true);
    expect(passaDoLimite(1, { operador: '<=', limiar: 1 })).toBe(true);
    expect(passaDoLimite(2, { operador: '==', limiar: 2 })).toBe(true);
    expect(passaDoLimite(5, { limiar: 5 })).toBe(true);
  });
});

descrever('Alertas do KDS — motor por loja (Postgres)', () => {
  let pool: Pool;
  let db: any;
  let svc: KdsAlertaService;
  const emitidos: any[] = [];
  const T = randomUUID();
  const OUTRA = randomUUID();
  const [A, B, C, LOJA_OUTRA] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const doTeste = () => emitidos.filter((e) => e.tenantId === T);
  let ext = 0;
  const pedido = (loja: string, o: { tipo?: string; status?: string; criado?: string; agendamento?: string | null } = {}) =>
    q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, tipo, status, itens, total, criado_em, agendamento)
       values ($1,$2,'ifood',$3,$4,$5,'[]'::jsonb,10, now() - ($6)::interval, $7::timestamptz)`,
      [T, loja, `alerta-${++ext}-${randomUUID()}`, o.tipo ?? 'entrega', o.status ?? 'confirmado', o.criado ?? '10 minutes', o.agendamento ?? null],
    );

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
    svc = new KdsAlertaService(db as any, { emit: (_n: string, d: any) => (emitidos.push(d), true) } as any, { registrar: async () => undefined } as any);
    await q(`insert into empresa (id, nome) values ($1,'alertas kds'), ($2,'outra empresa')`, [T, OUTRA]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$5,'Loja A'), ($2,$5,'Loja B'), ($3,$5,'Loja C'), ($4,$6,'Loja de outra empresa')`, [A, B, C, LOJA_OUTRA, T, OUTRA]);
    // Loja A: 3 em andamento agora. Loja B: 1 agora + 5 parados há 2 dias + 1 encomenda de amanhã. Loja C: nenhum.
    for (let i = 0; i < 3; i++) await pedido(A);
    await pedido(B, { tipo: 'retirada', status: 'pronto' });
    for (let i = 0; i < 5; i++) await pedido(B, { tipo: 'retirada', status: 'pronto', criado: '2 days' });
    await pedido(B, { agendamento: new Date(Date.now() + 24 * 3600_000).toISOString() });
    await pedido(A, { status: 'concluido' }); // concluído não conta
  });

  afterAll(async () => {
    if (!pool) return;
    for (const t of ['kds_alerta_config', 'alerta_kds', 'pedido_externo', 'unidade'])
      await q(`delete from ${t} where tenant_id = any($1::uuid[])`, [[T, OUTRA]]).catch(() => undefined);
    await q(`delete from empresa where id = any($1::uuid[])`, [[T, OUTRA]]).catch(() => undefined);
    await pool.end();
  });

  beforeEach(() => {
    emitidos.length = 0;
  });

  it('a contagem é por loja, só das últimas 12 h e sem a encomenda de outro dia (a loja vazia vem com zero)', async () => {
    const m = (await svc.contarPedidos([T])).get(T)!;
    expect(m.get(A)).toEqual({ balcao: 0, delivery: 3, total: 3 });
    expect(m.get(B)).toEqual({ balcao: 1, delivery: 0, total: 1 });
    expect(m.get(C)).toEqual({ balcao: 0, delivery: 0, total: 0 });
  });

  // Auditoria do KDS, rodada 5 ("a confirmar"): o pedido EXCLUÍDO (`deleted_at`, o contrato do sync) com o estado ainda em
  // andamento não conta — nem no "mais de N", nem tira a loja do "menos de N".
  it('o pedido excluído (deleted_at) não entra na contagem, mesmo confirmado ou pronto', async () => {
    const antes = (await svc.contarPedidos([T])).get(T)!.get(C);
    expect(antes).toEqual({ balcao: 0, delivery: 0, total: 0 });
    await pedido(C, { tipo: 'entrega', status: 'confirmado' });
    await pedido(C, { tipo: 'retirada', status: 'pronto' });
    try {
      await q(`update pedido_externo set deleted_at = now() where tenant_id = $1 and unidade_id = $2`, [T, C]);
      expect((await svc.contarPedidos([T])).get(T)!.get(C)).toEqual({ balcao: 0, delivery: 0, total: 0 });
      // Controle: o mesmo pedido sem a exclusão conta.
      await q(`update pedido_externo set deleted_at = null where tenant_id = $1 and unidade_id = $2`, [T, C]);
      expect((await svc.contarPedidos([T])).get(T)!.get(C)).toEqual({ balcao: 1, delivery: 1, total: 2 });
    } finally {
      await q(`delete from pedido_externo where tenant_id = $1 and unidade_id = $2`, [T, C]);
    }
  });

  it('o condicional da EMPRESA avisa só a loja que passou do limite, na sala dela, com o número dela', async () => {
    await svc.criar(T, null, { titulo: 'Muitos pedidos', tipo: 'condicional', condicao: { fonte: 'pedidos_total', operador: '>=', limiar: 3 }, duracaoSeg: 30 });
    await (svc as any).umaVolta();
    expect(doTeste().map((e) => [e.unidadeId, e.titulo])).toEqual([[A, 'Muitos pedidos (3)']]);
    // Repetido logo depois: o cooldown segura (não empilha cópias).
    emitidos.length = 0;
    await (svc as any).umaVolta();
    expect(doTeste()).toEqual([]);
    await q(`update kds_alerta_config set ativo = false where tenant_id = $1`, [T]);
  });

  it('o condicional de UMA loja olha só ela; "menos de N" vale na loja vazia', async () => {
    await svc.criar(T, null, { titulo: 'Balcão cheio em B', unidadeId: B, tipo: 'condicional', condicao: { fonte: 'pedidos_balcao', operador: '>=', limiar: 2 } });
    await svc.criar(T, null, { titulo: 'Loja parada', tipo: 'condicional', condicao: { fonte: 'pedidos_total', operador: '<', limiar: 1 } });
    await (svc as any).umaVolta();
    // B tem 1 de balcão nas últimas 12 h (os 5 parados há 2 dias não contam): não dispara. C está vazia: "parada".
    expect(doTeste().map((e) => [e.unidadeId, e.titulo])).toEqual([[C, 'Loja parada (0)']]);
    await q(`update kds_alerta_config set ativo = false where tenant_id = $1`, [T]);
  });

  // KDS-R1-16 (rodadas 1 e 2 da auditoria do KDS): a contagem que falhava virava o mapa vazio, e a loja do alerta caía
  // em "zero pedidos" — "Conferir bancada (0)" com a leitura quebrada. Erro de leitura não é zero (V37).
  it('KDS-R1-16: a contagem que falha não vira zero — o "menos de N" não dispara com a leitura quebrada', async () => {
    await svc.criar(T, null, { titulo: 'Conferir bancada', unidadeId: C, tipo: 'condicional', condicao: { fonte: 'pedidos_total', operador: '<', limiar: 1 } });
    const espiao = jest.spyOn(svc, 'contarPedidos').mockRejectedValueOnce(new Error('conexão caiu'));
    try {
      await (svc as any).umaVolta();
      expect(doTeste()).toEqual([]);
    } finally {
      espiao.mockRestore();
    }
    await (svc as any).umaVolta(); // com a leitura de volta, a loja vazia dispara
    expect(doTeste().map((e) => e.titulo)).toEqual(['Conferir bancada (0)']);
    await q(`update kds_alerta_config set ativo = false where tenant_id = $1`, [T]);
  });

  // KDS-R1-17 (decisão do dono, a recomendada: a hora local de cada filial). O agendador usava a hora de São Paulo: o
  // alerta das 00:30 de Manaus tocava 01:30 de lá. Agora vale o fuso cadastrado na loja; o da rede, o de cada filial.
  it('KDS-R1-17: o agendado toca na hora da LOJA (Manaus); o da rede, na hora de cada filial', async () => {
    const T3 = randomUUID();
    const [MAO, SP2] = [randomUUID(), randomUUID()];
    await q(`insert into empresa (id, nome) values ($1,'rede em dois fusos')`, [T3]);
    await q(`insert into unidade (id, tenant_id, nome, timezone) values ($1,$3,'Manaus','America/Manaus'), ($2,$3,'São Paulo','America/Sao_Paulo')`, [MAO, SP2, T3]);
    // 28/11/2026 04:30 UTC = 00:30 em Manaus e 01:30 em São Paulo
    (svc as any).agora = () => new Date('2026-11-28T04:30:00Z');
    try {
      await svc.criar(T3, null, { titulo: 'Manaus 00:30', unidadeId: MAO, tipo: 'agendado', horarios: ['00:30'] });
      await svc.criar(T3, null, { titulo: 'SP 01:30', unidadeId: SP2, tipo: 'agendado', horarios: ['01:30'] });
      await svc.criar(T3, null, { titulo: 'Rede 00:30', tipo: 'agendado', horarios: ['00:30'] });
      await (svc as any).umaVolta();
      const deT3 = emitidos.filter((e) => e.tenantId === T3).map((e) => [e.unidadeId ?? null, e.titulo]);
      expect(deT3).toEqual(expect.arrayContaining([[MAO, 'Manaus 00:30'], [SP2, 'SP 01:30'], [MAO, 'Rede 00:30']]));
      expect(deT3).toHaveLength(3); // a rede às 00:30 só em Manaus (em São Paulo eram 01:30)
    } finally {
      delete (svc as any).agora;
      await q(`delete from kds_alerta_config where tenant_id = $1`, [T3]);
      await q(`delete from unidade where tenant_id = $1`, [T3]);
      await q(`delete from empresa where id = $1`, [T3]);
    }
  });

  // KDS-R1-27: o "já toquei neste minuto" morava só na memória — o agendador reiniciado no mesmo minuto (deploy, reinício
  // do servidor da loja) mandava o aviso de novo. O aviso do minuto tem id pela chave (regra, loja, dia, minuto, lado) e
  // a repetição não vai às telas (V42).
  it('KDS-R1-27: reiniciar o agendador no mesmo minuto não repete o aviso nas telas', async () => {
    const mostrados: any[] = [];
    const alertas = new AlertaKdsService(db, { emit: (n: string, d: any) => n === 'kds.alerta.mostrar' && mostrados.push(d) } as any);
    const pendentes: Promise<any>[] = [];
    const ligado = { emit: (n: string, d: any) => (n === 'kds.alerta.sistema' && pendentes.push(alertas.aoAvisoDoSistema(d)), true) } as any;
    const auditoria = { registrar: async () => undefined } as any;
    const antes = new KdsAlertaService(db, ligado, auditoria);
    const depois = new KdsAlertaService(db, ligado, auditoria);
    const c = await antes.criar(T, null, { titulo: 'Abrir o salão', unidadeId: A, tipo: 'agendado', horarios: ['11:00'] });
    try {
      (antes as any).tickAgendado(c, '11:00', 2, '2026-11-10');
      await Promise.all(pendentes);
      (depois as any).tickAgendado(c, '11:00', 2, '2026-11-10'); // reiniciou no mesmo minuto
      await Promise.all(pendentes);
      expect(mostrados.filter((m) => m.titulo === 'Abrir o salão')).toHaveLength(1);
      (depois as any).tickAgendado({ ...c, horarios: ['11:01'] }, '11:01', 2, '2026-11-10'); // o minuto seguinte toca
      await Promise.all(pendentes);
      expect(mostrados.filter((m) => m.titulo === 'Abrir o salão')).toHaveLength(2);
    } finally {
      await q(`update kds_alerta_config set ativo = false where id = $1`, [c.id]);
    }
  });

  it('o agendado de uma loja vai para a sala dela; o da empresa, para a empresa', async () => {
    const daLoja = await svc.criar(T, null, { titulo: 'Fechar caixa', unidadeId: A, tipo: 'agendado', horarios: ['10:00'], diasSemana: [1] });
    const daEmpresa = await svc.criar(T, null, { titulo: 'Lavar as mãos', tipo: 'agendado', horarios: ['10:00'], diasSemana: [1] });
    (svc as any).tickAgendado(daLoja, '10:00', 1, '2026-11-09');
    (svc as any).tickAgendado(daEmpresa, '10:00', 1, '2026-11-09');
    expect(doTeste().map((e) => [e.unidadeId ?? null, e.titulo])).toEqual([[A, 'Fechar caixa'], [null, 'Lavar as mãos']]);
    await q(`update kds_alerta_config set ativo = false where tenant_id = $1`, [T]);
  });

  it('a loja do alerta é conferida na empresa; editar valida como criar; liga/desliga explícito', async () => {
    await expect(svc.criar(T, null, { titulo: 'x', unidadeId: LOJA_OUTRA, tipo: 'agendado', horarios: ['10:00'] })).rejects.toThrow(/não encontrada/);
    await expect(svc.criar(T, null, { titulo: 'x', unidadeId: 'nao-e-uuid', tipo: 'agendado', horarios: ['10:00'] })).rejects.toThrow(/da lista/);
    await expect(svc.criar(T, null, { titulo: 'x', tipo: 'condicional', condicao: { fonte: 'pedidos_total', limiar: '' } })).rejects.toThrow(/limite/);
    await expect(svc.criar(T, null, { titulo: 'x', tipo: 'agendado', horarios: ['10:00'], ativo: 'talvez' })).rejects.toThrow(/true ou false/);
    const a = await svc.criar(T, null, { titulo: 'Agendado', tipo: 'agendado', horarios: ['10:00'] });
    // Virar condicional sem condição era aceito e disparava sempre ("≥ 0").
    await expect(svc.atualizar(T, a.id, { tipo: 'condicional' })).rejects.toThrow(/condição/);
    await expect(svc.atualizar(T, a.id, { unidadeId: LOJA_OUTRA })).rejects.toThrow(/não encontrada/);
    expect((await svc.atualizar(T, a.id, { ativo: 'false' })).ativo).toBe(false); // texto "false" desliga (não liga)
    expect((await svc.atualizar(T, a.id, { ativo: true })).ativo).toBe(true);
  });

  // Onda 2 da auditoria do KDS (mig 409): o alerta vai para os KDS escolhidos (A9) e pode ficar até o "Ciente" (A7).
  it('os KDS de cada alerta (da loja dele) e o "até o Ciente" vão no aviso; o teste dispara este alerta com eles', async () => {
    const [FRITA, CHAPA, DE_B, DA_REDE, DE_OUTRA] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const kds = (id: string, tenant: string, loja: string | null, nome: string) =>
      q(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo) values ($1,$2,$3,$4,$5,'kds')`, [id, tenant, loja, nome, 'tok-' + id]);
    await kds(FRITA, T, A, 'Fritadeira');
    await kds(CHAPA, T, A, 'Chapa');
    await kds(DE_B, T, B, 'Chapa da B');
    await kds(DA_REDE, T, null, 'KDS da rede');
    await kds(DE_OUTRA, OUTRA, null, 'KDS de outra empresa');
    try {
      const oleo = await svc.criar(T, null, {
        titulo: 'Trocar o óleo',
        unidadeId: A,
        tipo: 'agendado',
        horarios: ['20:15'],
        kdsIds: [FRITA, DA_REDE],
        ateCiente: true,
      });
      expect(oleo).toMatchObject({ kdsIds: [FRITA, DA_REDE], ateCiente: true });
      (svc as any).tickAgendado(oleo, '20:15', 1, '2026-11-09');
      expect(doTeste()).toEqual([expect.objectContaining({ unidadeId: A, titulo: 'Trocar o óleo', kds: [FRITA, DA_REDE], fica: true, tipo: 'loja' })]);
      // Sem lista = todos os KDS da loja (kds nulo), e sai pelo tempo (fica falso) — o que valia antes.
      emitidos.length = 0;
      const todos = await svc.criar(T, null, { titulo: 'Lavar as mãos', unidadeId: A, tipo: 'agendado', horarios: ['20:15'] });
      expect(todos).toMatchObject({ kdsIds: null, ateCiente: false });
      (svc as any).tickAgendado(todos, '20:15', 1, '2026-11-09');
      expect(doTeste()[0]).toMatchObject({ kds: null, fica: false });

      // Recusas: lista vazia, KDS de outra loja, de outra empresa, id inválido, "até o Ciente" que não é booleano.
      const base = { titulo: 'x', unidadeId: A, tipo: 'agendado', horarios: ['10:00'] };
      await expect(svc.criar(T, null, { ...base, kdsIds: [] })).rejects.toThrow(/ao menos um KDS/);
      await expect(svc.criar(T, null, { ...base, kdsIds: [DE_B] })).rejects.toThrow(/não é da loja/);
      await expect(svc.criar(T, null, { ...base, kdsIds: [DE_OUTRA] })).rejects.toThrow(/não é da loja/);
      await expect(svc.criar(T, null, { ...base, kdsIds: ['nao-e-uuid'] })).rejects.toThrow(/da lista/);
      await expect(svc.criar(T, null, { ...base, ateCiente: 'sim' })).rejects.toThrow(/true ou false/);
      // Trocar a loja confere de novo os KDS marcados (a Fritadeira é da loja A, não da B).
      await expect(svc.atualizar(T, oleo.id, { unidadeId: B })).rejects.toThrow(/não é da loja/);
      expect((await svc.atualizar(T, oleo.id, { unidadeId: B, kdsIds: [DE_B] })).kdsIds).toEqual([DE_B]);
      expect((await svc.atualizar(T, oleo.id, { kdsIds: null })).kdsIds).toBeNull(); // voltar para "todos"
      expect((await svc.atualizar(T, oleo.id, { ateCiente: false })).ateCiente).toBe(false);

      // "Testar" dispara ESTE alerta, com a loja e os KDS dele, e diz em quais aparece.
      await svc.atualizar(T, oleo.id, { kdsIds: [DE_B], ateCiente: true });
      emitidos.length = 0;
      expect(await svc.testar(T, oleo.id)).toEqual({ ok: true, kds: [DE_B] });
      expect(doTeste()).toEqual([expect.objectContaining({ unidadeId: B, titulo: 'Trocar o óleo', kds: [DE_B], fica: true })]);
      await expect(svc.testar(OUTRA, oleo.id)).rejects.toThrow(/não encontrado/); // de outra empresa
      await expect(svc.testar(T, 'nao-e-uuid')).rejects.toThrow(/não encontrado/);
    } finally {
      await q(`update kds_alerta_config set ativo = false where tenant_id = $1`, [T]);
      await q(`delete from kds_alerta_config where tenant_id = $1`, [T]);
      await q(`delete from equipamento where tenant_id = any($1::uuid[])`, [[T, OUTRA]]);
    }
  });
});
