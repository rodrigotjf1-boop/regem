import { randomUUID } from 'node:crypto';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FinanceiroService } from './financeiro.service';
import { FluxoQueryDto } from './dto/fluxo-query.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO FINANCEIRO, RODADA 3 — achados de passagem da FIN3-B (29/11/2026):
// achado 2: passar a conta para "Não repete" deixava em aberto a próxima da série que já existia (de um pagamento estornado);
// achado 4: GET /financeiro/fluxo?dias= não tinha teto.

const pipe = new ValidationPipe({ whitelist: true, transform: true });
const pelaApi = (corpo: any) => pipe.transform(corpo, { type: 'query', metatype: FluxoQueryDto, data: '' });

describe('teto do horizonte do fluxo pela API (achado 4)', () => {
  it('até 366 dias passa (como número); 367, zero, fração ou texto: 400 com o motivo', async () => {
    expect(await pelaApi({ dias: '30' })).toMatchObject({ dias: 30 });
    expect(await pelaApi({ dias: '366' })).toMatchObject({ dias: 366 });
    expect(await pelaApi({})).toEqual({});
    for (const dias of ['367', '100000', '0', '1.5', 'abc']) {
      const e = await pelaApi({ dias }).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(BadRequestException);
      expect(JSON.stringify((e as BadRequestException).getResponse())).toContain('vai de 1 a 366 dias');
    }
  });
});

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('fin-r3-achados-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('achados de passagem da FIN3-B — "Não repete" e o teto do fluxo (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditadas: any[] = [];
  const financeiro = new FinanceiroService(db, { registrar: async (e: any) => void auditadas.push(e) } as any, {} as any);
  const empresas: string[] = [];
  let ator: string;
  const novaEmpresa = async () => {
    const id = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste fin r3 achados')`, [id]);
    empresas.push(id);
    return id;
  };
  const conta = (o: Record<string, unknown> = {}) =>
    ({ tipo: 'pagar', descricao: 'Aluguel achados', valor: 100, vencimento: '2027-01-10', recorrencia: 'mensal', ...o }) as any;
  const situacoes = (T: string) =>
    q(`select vencimento::text as v, status from titulo_financeiro where tenant_id = $1 order by vencimento, status`, [T]);
  // A conta paga e estornada: ela volta a ficar em aberto e a próxima da série (já criada no pagamento) fica em aberto junto.
  const comProximaEmAberto = async (T: string) => {
    const { id } = (await financeiro.criar(T, ator, 'presidente', conta())) as any;
    await financeiro.pagar(T, ator, 'presidente', id, {} as any);
    await financeiro.estornar(T, ator, 'presidente', id);
    const [{ id: prox }] = await q(`select id::text as id from titulo_financeiro where tenant_id = $1 and id <> $2`, [T, id]);
    return { id, prox };
  };

  beforeAll(async () => {
    const T = await novaEmpresa();
    const [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Presidente', 'presidente') returning id`, [T]);
    [{ id: ator }] = await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1, 'Ana', $2) returning id`, [T, funcao]);
  });
  afterAll(async () => {
    for (const t of ['lancamento_caixa', 'titulo_financeiro', 'colaborador', 'funcao'])
      await q(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await q(`delete from empresa where id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await pool.end();
  });

  it('achado 2: "Não repete" cancela junto a próxima livre (em aberto, sem baixa, na data da série), com auditoria', async () => {
    const T = await novaEmpresa();
    const { id, prox } = await comProximaEmAberto(T);
    auditadas.length = 0;
    const r: any = await financeiro.atualizar(T, ator, 'presidente', id, conta({ recorrencia: 'nenhuma' }));
    expect(r.proximaCancelada).toEqual({ id: prox, vencimento: '2027-02-10' });
    expect(await situacoes(T)).toEqual([
      { v: '2027-01-10', status: 'aberto' },
      { v: '2027-02-10', status: 'cancelado' },
    ]);
    expect(auditadas.find((a) => a.acao === 'cancelou_titulo')).toMatchObject({ entidadeId: prox, detalhe: { motivo: 'recorrencia_desligada', contaAnterior: id } });
    // A projeção não conta mais a próxima (nem a série).
    expect(((await financeiro.fluxoCaixa(T, 366)) as any).totalAPagar).toBe(100);
  });

  it('achado 2: a próxima que já tem baixa fica como está, e a resposta diz qual e por quê', async () => {
    const T = await novaEmpresa();
    const { id, prox } = await comProximaEmAberto(T);
    await financeiro.pagar(T, ator, 'presidente', prox, { valor: 40, forma: 'pix' } as any);
    const r: any = await financeiro.atualizar(T, ator, 'presidente', id, conta({ recorrencia: 'nenhuma' }));
    expect(r.proximaCancelada).toBeUndefined();
    expect(r.proximaMantida).toMatchObject({ id: prox, vencimento: '2027-02-10', motivo: 'com_baixa' });
    expect(r.proximaMantida.aviso).toContain('já tem baixa');
    expect(await situacoes(T)).toEqual([
      { v: '2027-01-10', status: 'aberto' },
      { v: '2027-02-10', status: 'aberto' },
    ]);
    // A próxima datada à mão também fica (a pessoa mexeu nela).
    const T2 = await novaEmpresa();
    const b = await comProximaEmAberto(T2);
    await financeiro.atualizar(T2, ator, 'presidente', b.prox, conta({ vencimento: '2027-02-05' }));
    const r2: any = await financeiro.atualizar(T2, ator, 'presidente', b.id, conta({ recorrencia: 'nenhuma' }));
    expect(r2.proximaMantida).toMatchObject({ id: b.prox, motivo: 'outra_data' });
    expect((await situacoes(T2)).map((x: any) => x.status)).toEqual(['aberto', 'aberto']);
  });

  it('achado 4: o serviço recusa o horizonte acima de 366 dias (e fora do inteiro positivo)', async () => {
    const T = await novaEmpresa();
    await expect(financeiro.fluxoCaixa(T, 366)).resolves.toMatchObject({ horizonteDias: 366 });
    for (const dias of [367, 100000, 0, -5, 1.5, Number.NaN]) await expect(financeiro.fluxoCaixa(T, dias)).rejects.toBeInstanceOf(BadRequestException);
  });
});
