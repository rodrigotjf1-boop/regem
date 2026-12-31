import { NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '../db/schema';
import { FinanceiroController } from '../modules/financeiro/financeiro.controller';
import { FinanceiroService } from '../modules/financeiro/financeiro.service';
import { RelatoriosService } from '../modules/relatorios/relatorios.service';
import { repetirNaCorridaDeCatalogo } from './corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS SANGRIAS E OS SUPRIMENTOS DE UM TURNO, com o motivo e quem deu a permissão (pedido do dono, 31/12/2026), contra Postgres (TEST_PG_URL).

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('movimentos-do-turno-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('as sangrias e os suprimentos de um turno (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 4 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await repetirNaCorridaDeCatalogo(() => pool.query(s, p))).rows;
  // A auditoria grava de verdade: é dela que sai quem autorizou.
  const auditoria = {
    registrar: async (r: any) => {
      await q(`insert into audit_log (tenant_id, unidade_id, actor_id, acao, entidade_tipo, entidade_id, detalhe) values ($1, $2, $3, $4, $5, $6, $7)`, [
        r.tenantId, r.unidadeId ?? null, r.actorId ?? null, r.acao, r.entidadeTipo, r.entidadeId, JSON.stringify(r.detalhe),
      ]);
    },
  };
  const financeiro = new FinanceiroService(db, auditoria as any, {} as any);
  const relatorios = new RelatoriosService(db, {} as any);
  const T = randomUUID();
  const OUTRA = randomUUID();
  let loja: string;
  let filial: string;
  let bia: string;
  let turno: string; // um por teste: a auditoria só recebe linhas, nunca se apaga
  let daFilial: string;

  const lancar = async (sessao: string, quando: string, categoria: 'sangria' | 'suprimento', valor: number, descricao: string | null) =>
    (await q(
      `insert into lancamento_caixa (tenant_id, unidade_id, sessao_id, tipo, categoria, valor, descricao, forma, data, created_at, criado_por_id)
       values ($1, $2, $3, $4, $5, $6, $7, 'dinheiro', $8::timestamptz::date, $8, $9) returning id`,
      [T, loja, sessao, categoria === 'sangria' ? 'saida' : 'entrada', categoria, valor, descricao, quando, bia],
    ))[0].id as string;
  const trilha = async (sessao: string, quando: string, acao: string, detalhe: Record<string, unknown>, de = T, quem: string | null = bia) =>
    q(
      `insert into audit_log (tenant_id, unidade_id, actor_id, acao, entidade_tipo, entidade_id, detalhe, created_at) values ($1, null, $2, $3, 'caixa_sessao', $4, $5, $6)`,
      [de, quem, acao, sessao, JSON.stringify(detalhe), quando],
    );

  const fechado = async (onde: string) =>
    (await q(
      `insert into caixa_sessao (tenant_id, unidade_id, origem, status, turno_numero, valor_abertura, aberta_em, fechada_em)
       values ($1, $2, 'pdv', 'fechada', 1, 100, '2026-12-30T19:00:00-03:00', '2026-12-31T02:00:00-03:00') returning id`,
      [T, onde],
    ))[0].id as string;

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'teste movimentos do turno'), ($2, 'teste outra empresa')`, [T, OUTRA]);
    const nova = async (nome: string) => (await q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id`, [T, nome]))[0].id as string;
    loja = await nova('Loja Centro');
    filial = await nova('Loja Praia');
    bia = (await q(`insert into colaborador (tenant_id, nome, status) values ($1, 'Bia de Teste', 'ativo') returning id`, [T]))[0].id;
    daFilial = await fechado(filial);
  });
  afterAll(async () => {
    for (const t of ['lancamento_caixa', 'caixa_sessao', 'colaborador', 'unidade'])
      await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [[T, OUTRA]]).catch(() => undefined);
    await pool.query(`delete from empresa where id = any($1::uuid[])`, [[T, OUTRA]]).catch(() => undefined);
    await pool.end();
  });
  beforeEach(async () => {
    turno = await fechado(loja);
  });

  const ler = async () => (await financeiro.movimentosDoTurno(T, turno, null)).movimentos;
  const resumo = (l: any[]) => l.map((m) => [m.categoria, m.valor, m.descricao, m.permissao, m.autorizadoPor]);

  it('cada um com o valor, o motivo, quem fez e quem deu a permissão, na ordem da noite', async () => {
    await lancar(turno, '2026-12-30T23:40:00-03:00', 'suprimento', 100, 'troco');
    await trilha(turno, '2026-12-30T23:40:00.200-03:00', 'suprimento', { valor: 100, motivo: 'troco', autorizadoPor: 'Caio Gerente' });
    await lancar(turno, '2026-12-30T21:10:00-03:00', 'sangria', 80, 'diária do entregador');
    await trilha(turno, '2026-12-30T21:10:00.100-03:00', 'sangria', { valor: 80, motivo: 'diária do entregador' });
    await lancar(turno, '2026-12-30T22:00:00-03:00', 'sangria', 12.5, null); // a auditoria desta ainda não subiu da loja
    const lista = await ler();
    expect(resumo(lista)).toEqual([
      ['sangria', 80, 'diária do entregador', 'sem_senha', null],
      ['sangria', 12.5, null, 'sem_registro', null],
      ['suprimento', 100, 'troco', 'senha', 'Caio Gerente'],
    ]);
    expect(lista.map((m) => m.quem)).toEqual(['Bia de Teste', 'Bia de Teste', 'Bia de Teste']);
    expect(lista[0].em).toBe('2026-12-31T00:10:00.000Z');
  });

  it('duas sangrias iguais no mesmo minuto: cada uma com quem liberou a dela', async () => {
    await lancar(turno, '2026-12-30T21:10:00-03:00', 'sangria', 50, 'gás');
    await trilha(turno, '2026-12-30T21:10:00.200-03:00', 'sangria', { valor: 50, motivo: 'gás', autorizadoPor: 'Caio Gerente' });
    await lancar(turno, '2026-12-30T21:10:40-03:00', 'sangria', 50, 'gás');
    await trilha(turno, '2026-12-30T21:10:40.200-03:00', 'sangria', { valor: 50, motivo: 'gás', autorizadoPor: 'Dora Presidente' });
    expect((await ler()).map((m) => m.autorizadoPor)).toEqual(['Caio Gerente', 'Dora Presidente']);
  });

  it('a auditoria que diz o lançamento vale mais do que a mais próxima na hora', async () => {
    const a = await lancar(turno, '2026-12-30T21:10:00-03:00', 'sangria', 50, 'gás');
    const b = await lancar(turno, '2026-12-30T21:10:10-03:00', 'sangria', 50, 'gás');
    await trilha(turno, '2026-12-30T21:10:00.100-03:00', 'sangria', { lancamentoId: b, valor: 50, motivo: 'gás', autorizadoPor: 'Dora Presidente' });
    await trilha(turno, '2026-12-30T21:10:10.100-03:00', 'sangria', { lancamentoId: a, valor: 50, motivo: 'gás', autorizadoPor: 'Caio Gerente' });
    expect((await ler()).map((m) => m.autorizadoPor)).toEqual(['Caio Gerente', 'Dora Presidente']);
  });

  it('a auditoria de outro turno, de outra pessoa ou de outra empresa não autoriza este movimento', async () => {
    await lancar(turno, '2026-12-30T21:10:00-03:00', 'sangria', 50, 'gás');
    const igual = { valor: 50, motivo: 'gás', autorizadoPor: 'Caio Gerente' };
    await trilha(daFilial, '2026-12-30T21:10:00-03:00', 'sangria', igual);
    await trilha(turno, '2026-12-30T21:10:00-03:00', 'sangria', igual, T, null);
    await trilha(turno, '2026-12-30T21:10:00-03:00', 'suprimento', igual);
    expect(resumo(await ler())).toEqual([['sangria', 50, 'gás', 'sem_registro', null]]);
  });

  it('a sangria lançada de verdade grava o id do lançamento na auditoria, e a leitura a encontra', async () => {
    const aberta = (await q(
      `insert into caixa_sessao (tenant_id, unidade_id, origem, status, turno_numero, valor_abertura, aberta_em, aberta_por_id)
       values ($1, $2, 'pdv', 'aberta', 2, 300, now() - interval '1 hour', $3) returning id`,
      [T, loja, bia],
    ))[0].id as string;
    await financeiro.movimentarCaixa(T, bia, 'presidente', { tipo: 'sangria', valor: 30, descricao: 'feira', origem: 'pdv', sessaoId: aberta });
    const [linha] = await q(`select detalhe from audit_log where tenant_id = $1 and entidade_id = $2`, [T, aberta]);
    const { movimentos } = await financeiro.movimentosDoTurno(T, aberta, loja);
    expect(movimentos).toHaveLength(1);
    expect(linha.detalhe.lancamentoId).toBe(movimentos[0].id);
    expect(resumo(movimentos)).toEqual([['sangria', 30, 'feira', 'sem_senha', null]]);
  });

  it('o turno de outra loja ou de outra empresa não existe para quem pede', async () => {
    await expect(financeiro.movimentosDoTurno(T, daFilial, loja)).rejects.toThrow(NotFoundException);
    await expect(financeiro.movimentosDoTurno(OUTRA, turno, null)).rejects.toThrow(NotFoundException);
    await expect(financeiro.movimentosDoTurno(T, 'nao-e-um-id', null)).rejects.toThrow(NotFoundException);
    expect((await financeiro.movimentosDoTurno(T, daFilial, filial)).movimentos).toEqual([]);
  });

  it('a aba Turnos dos Relatórios de vendas traz o mesmo; sem "Ver valores em R$", o valor não sai', async () => {
    await lancar(turno, '2026-12-30T21:10:00-03:00', 'sangria', 50, 'gás');
    await trilha(turno, '2026-12-30T21:10:00.100-03:00', 'sangria', { valor: 50, motivo: 'gás', autorizadoPor: 'Caio Gerente' });
    const com: any = await relatorios.turnoDetalhe(T, turno, true, null);
    expect(com.movimentos).toEqual(await ler());
    const sem: any = await relatorios.turnoDetalhe(T, turno, false, null);
    expect(sem.movimentos[0]).toMatchObject({ valor: null, descricao: 'gás', quem: 'Bia de Teste', autorizadoPor: 'Caio Gerente' });
  });

  it('só o presidente e o gerente, com a permissão "Turnos"', () => {
    const rota = FinanceiroController.prototype.movimentosDoTurno;
    expect(Reflect.getMetadata('roles', rota)).toEqual(['presidente', 'gerente']);
  });
});
