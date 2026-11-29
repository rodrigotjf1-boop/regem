import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FinanceiroService } from './financeiro.service';
import { hojeISO, somarDias } from '../../common/data';
import { uuidDeChave } from '../../common/id-deterministico';
import { ocorrenciasDaSerie, proximaData } from '../../common/regras-negocio';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO FINANCEIRO, RODADA 3 (29/11/2026) — contas a pagar/receber, recorrência e DRE, contra Postgres (TEST_PG_URL):
// FIN-R3-06 o cadastro reenviado depois de a resposta se perder duplicava a conta; FIN-R3-07 mudar o vencimento depois de um
// estorno bifurcava a série recorrente; FIN-R3-10 a venda entre as leituras da DRE deixava "Receitas" negativas; FIN-R3-13 a
// 301ª conta em aberto não aparecia; FIN-R2-05 (parcial) a mesma chave de baixa com outro valor/forma respondia "repetido";
// FIN-R2-22 (parcial) a conta recorrente antiga não chegava ao horizonte da projeção; e o dia original da série mensal
// (decisão do dono: 31/01 → 28/02 → 31/03).

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('fin-r3-contas-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

describe('dia da série e ocorrências sem andar desde o começo (funções puras)', () => {
  it('mensal no dia original: 31/01 → 28/02 → 31/03 → 30/04; sem o dia, o da própria base (como antes)', () => {
    expect(proximaData('2027-01-31', 'mensal', 31)).toBe('2027-02-28');
    expect(proximaData('2027-02-28', 'mensal', 31)).toBe('2027-03-31');
    expect(proximaData('2027-03-31', 'mensal', 31)).toBe('2027-04-30');
    expect(proximaData('2028-01-30', 'mensal', 30)).toBe('2028-02-29');
    expect(proximaData('2027-02-28', 'mensal')).toBe('2027-03-28');
    expect(proximaData('2027-12-31', 'mensal', 31)).toBe('2028-01-31');
  });
  it('as ocorrências da janela saem da conta: a semanal de 2018 ainda chega em 2026; a mensal de 31 fica no 31', () => {
    // 01/01/2018 foi segunda-feira: as segundas de dezembro de 2026.
    expect(ocorrenciasDaSerie('2018-01-01', 'semanal', null, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28',
    ]);
    expect(ocorrenciasDaSerie('2020-01-31', 'mensal', 31, '2027-01-15', '2027-05-01')).toEqual([
      '2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30',
    ]);
    expect(ocorrenciasDaSerie('2026-12-10', 'quinzenal', null, '2026-12-01', '2027-01-10')).toEqual(['2026-12-25', '2027-01-09']);
    expect(ocorrenciasDaSerie('2026-12-10', 'nenhuma', null, '2026-12-01', '2027-01-10')).toEqual([]);
  });
});

descrever('auditoria do Financeiro, rodada 3 — contas, recorrência e DRE (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 8 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditoria = { registrar: async () => undefined } as any;
  const financeiro = new FinanceiroService(db, auditoria, {} as any);
  const empresas: string[] = [];
  let ator: string;
  const novaEmpresa = async () => {
    const id = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste fin r3 contas')`, [id]);
    empresas.push(id);
    return id;
  };
  const conta = (o: Record<string, unknown> = {}) =>
    ({ tipo: 'pagar', descricao: 'Aluguel R3', valor: 100, vencimento: '2027-01-10', recorrencia: 'mensal', ...o }) as any;
  const abertas = (T: string) =>
    q(`select vencimento::text as v, origem from titulo_financeiro where tenant_id = $1 and status = 'aberto' order by vencimento`, [T]);
  const codigo = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'sem erro';
    } catch (e: any) {
      return e instanceof ConflictException ? (e.getResponse() as any)?.code ?? 'conflito' : String(e?.message ?? e);
    }
  };

  beforeAll(async () => {
    const T = await novaEmpresa();
    const [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Presidente', 'presidente') returning id`, [T]);
    [{ id: ator }] = await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1, 'Ana', $2) returning id`, [T, funcao]);
  });
  afterAll(async () => {
    for (const t of ['lancamento_caixa', 'titulo_financeiro', 'comanda', 'colaborador', 'funcao'])
      await q(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await q(`delete from empresa where id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await pool.end();
  });

  it('FIN-R3-06: o cadastro reenviado com a mesma chave devolve a conta já criada; com outro valor, diz o que ficou gravado', async () => {
    const T = await novaEmpresa();
    const chave = randomUUID();
    const a: any = await financeiro.criar(T, ator, 'presidente', conta({ recorrencia: 'nenhuma', chave }));
    const b: any = await financeiro.criar(T, ator, 'presidente', conta({ recorrencia: 'nenhuma', chave }));
    expect(b.id).toBe(a.id);
    expect(b.repetido).toBe(true);
    expect(await codigo(financeiro.criar(T, ator, 'presidente', conta({ recorrencia: 'nenhuma', chave, valor: 150 })))).toBe('CONTA_JA_CADASTRADA');
    expect(await q(`select count(*)::int as n from titulo_financeiro where tenant_id = $1`, [T])).toEqual([{ n: 1 }]);
    // Sem chave (quem lança por fora da tela, como antes) e com outra chave: contas novas.
    await financeiro.criar(T, ator, 'presidente', conta({ recorrencia: 'nenhuma' }));
    await financeiro.criar(T, ator, 'presidente', conta({ recorrencia: 'nenhuma', chave: randomUUID() }));
    expect(await q(`select count(*)::int as n from titulo_financeiro where tenant_id = $1`, [T])).toEqual([{ n: 3 }]);
  });

  it('FIN-R2-05: a mesma chave de baixa com OUTRO valor ou OUTRA forma não vira "repetido" — diz o que ficou gravado', async () => {
    const T = await novaEmpresa();
    const { id } = (await financeiro.criar(T, ator, 'presidente', conta({ recorrencia: 'nenhuma' }))) as any;
    const chave = randomUUID();
    await financeiro.pagar(T, ator, 'presidente', id, { valor: 40, forma: 'pix', chave } as any);
    expect(await codigo(financeiro.pagar(T, ator, 'presidente', id, { valor: 50, forma: 'pix', chave } as any))).toBe('BAIXA_JA_REGISTRADA');
    expect(await codigo(financeiro.pagar(T, ator, 'presidente', id, { valor: 40, forma: 'dinheiro', chave } as any))).toBe('BAIXA_JA_REGISTRADA');
    expect(await codigo(financeiro.pagar(T, ator, 'presidente', id, { valor: 40, chave } as any))).toBe('BAIXA_JA_REGISTRADA');
    const igual: any = await financeiro.pagar(T, ator, 'presidente', id, { valor: 40, forma: 'pix', chave } as any);
    expect(igual).toMatchObject({ repetido: true, saldoRestante: 60 });
    expect(await q(`select valor::numeric::float8 as v, forma from lancamento_caixa where titulo_id = $1`, [id])).toEqual([{ v: 40, forma: 'pix' }]);
  });

  it('FIN-R3-07: pagar, estornar, mudar o vencimento e pagar de novo deixa UMA próxima, na data nova', async () => {
    const T = await novaEmpresa();
    const { id } = (await financeiro.criar(T, ator, 'presidente', conta())) as any;
    await financeiro.pagar(T, ator, 'presidente', id, {} as any);
    await financeiro.estornar(T, ator, 'presidente', id);
    await financeiro.atualizar(T, ator, 'presidente', id, conta({ vencimento: '2027-01-15' }));
    // A próxima que já existia foi reagendada junto (estava na data da série e sem baixa).
    expect(await abertas(T)).toEqual([
      { v: '2027-01-15', origem: 'manual' },
      { v: '2027-02-15', origem: 'recorrencia' },
    ]);
    const r: any = await financeiro.pagar(T, ator, 'presidente', id, {} as any);
    expect(r.proximoVencimento).toBe('2027-02-15');
    expect(await abertas(T)).toEqual([{ v: '2027-02-15', origem: 'recorrencia' }]);
  });

  it('FIN-R3-07: a próxima criada ANTES da correção (id pela data) também é achada e reagendada — nada de segunda série', async () => {
    const T = await novaEmpresa();
    const { id } = (await financeiro.criar(T, ator, 'presidente', conta())) as any;
    // Como o código antigo criava: id do título + data, origem 'manual', sem elo.
    await q(
      `insert into titulo_financeiro (id, tenant_id, tipo, descricao, valor, vencimento, recorrencia, origem)
       values ($1, $2, 'pagar', 'Aluguel R3', 100, '2027-02-10', 'mensal', 'manual')`,
      [uuidDeChave('titulo-recorrente', id, '2027-02-10'), T],
    );
    await financeiro.atualizar(T, ator, 'presidente', id, conta({ vencimento: '2027-01-20' }));
    await financeiro.pagar(T, ator, 'presidente', id, {} as any);
    expect(await abertas(T)).toEqual([{ v: '2027-02-20', origem: 'recorrencia' }]);
    // A próxima que alguém já tinha datado à mão não é levada pelo reagendamento.
    const T2 = await novaEmpresa();
    const { id: id2 } = (await financeiro.criar(T2, ator, 'presidente', conta())) as any;
    await financeiro.pagar(T2, ator, 'presidente', id2, {} as any);
    await financeiro.estornar(T2, ator, 'presidente', id2);
    const [{ id: prox }] = await q(`select id::text as id from titulo_financeiro where tenant_id = $1 and id <> $2`, [T2, id2]);
    await financeiro.atualizar(T2, ator, 'presidente', prox, conta({ vencimento: '2027-02-05' }));
    await financeiro.atualizar(T2, ator, 'presidente', id2, conta({ vencimento: '2027-01-12' }));
    expect(await abertas(T2)).toEqual([
      { v: '2027-01-12', origem: 'manual' },
      { v: '2027-02-05', origem: 'manual' },
    ]);
  });

  it('dia original: a mensal de 31/01 segue 28/02 → 31/03 → 30/04 → 31/05, pelo serviço', async () => {
    const T = await novaEmpresa();
    let { id } = (await financeiro.criar(T, ator, 'presidente', conta({ vencimento: '2027-01-31' }))) as any;
    const datas: string[] = [];
    for (let i = 0; i < 4; i++) {
      const r: any = await financeiro.pagar(T, ator, 'presidente', id, {} as any);
      datas.push(r.proximoVencimento);
      [{ id }] = await q(`select id::text as id from titulo_financeiro where tenant_id = $1 and status = 'aberto'`, [T]);
    }
    expect(datas).toEqual(['2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']);
    // A pessoa que muda a data passa a ser o dia da série: 30/06 (último dia de junho) → 30/07, não 31/07.
    await financeiro.atualizar(T, ator, 'presidente', id, conta({ vencimento: '2027-06-30' }));
    expect(((await financeiro.pagar(T, ator, 'presidente', id, {} as any)) as any).proximoVencimento).toBe('2027-07-30');
  });

  it('FIN-R2-22: a semanal em aberto de 8 anos atrás ainda projeta as ocorrências da janela (o teto de 400 voltas parava antes)', async () => {
    const T = await novaEmpresa();
    const hoje = hojeISO();
    await financeiro.criar(T, ator, 'presidente', conta({ recorrencia: 'semanal', vencimento: somarDias(hoje, -429 * 7) }));
    const f: any = await financeiro.fluxoCaixa(T, 30);
    // A conta vencida conta em "hoje"; as ocorrências caem em hoje, +7, +14, +21 e +28.
    expect(f.totalAPagar).toBe(600);
    expect(f.projecao.map((p: any) => p.data)).toEqual([0, 7, 14, 21, 28].map((d) => somarDias(hoje, d)));
  });

  it('FIN-R3-10: a venda com gorjeta que entra entre as leituras da DRE não deixa as receitas negativas', async () => {
    const T = await novaEmpresa();
    const hoje = hojeISO();
    let vendeu = false;
    const aposPrimeiraLeitura = async () => {
      if (vendeu) return;
      vendeu = true;
      const [{ id: c }] = await q(
        `insert into comanda (tenant_id, status, total, taxa_servico_pct, forma) values ($1, 'fechada', 110, 10, 'dinheiro') returning id::text as id`,
        [T],
      );
      await q(`insert into lancamento_caixa (tenant_id, comanda_id, tipo, valor, data, categoria, forma) values ($1, $2, 'entrada', 110, $3, 'venda', 'dinheiro')`, [T, c, hoje]);
    };
    const envolver = (alvo: any): any =>
      new Proxy(alvo, {
        get(o: any, p: string | symbol) {
          if (p === 'execute')
            return async (...a: any[]) => {
              const r = await o.execute(...a);
              await aposPrimeiraLeitura();
              return r;
            };
          if (p === 'transaction') return (fn: any, cfg?: any) => o.transaction((tx: any) => fn(envolver(tx)), cfg);
          const v = o[p];
          return typeof v === 'function' ? v.bind(o) : v;
        },
      });
    const comVendaNoMeio = new FinanceiroService(envolver(db), auditoria, {} as any);
    const d: any = await comVendaNoMeio.dreCaixa(T, hoje, hoje);
    expect(vendeu).toBe(true);
    expect(d).toMatchObject({ receitas: 0, gorjeta: 0, resultado: 0 });
    // A leitura seguinte vê a venda inteira: R$ 100 de receita e R$ 10 de gorjeta.
    expect(await financeiro.dreCaixa(T, hoje, hoje)).toMatchObject({ receitas: 100, gorjeta: 10 });
  });

  it('FIN-R3-13: 305 contas em aberto aparecem todas, em páginas de 100, sem repetir nem pular (empate desfeito pelo id)', async () => {
    const T = await novaEmpresa();
    // Na MESMA instrução: o mesmo vencimento e a mesma hora de criação para todas — só o id desempata.
    await q(
      `insert into titulo_financeiro (tenant_id, tipo, descricao, valor, vencimento, recorrencia)
       select $1, 'pagar', 'Conta ' || g, 10, '2027-03-01', 'nenhuma' from generate_series(1, 305) g`,
      [T],
    );
    const vistos: string[] = [];
    let apos: string | null = null;
    for (let i = 0; i < 10; i++) {
      const pagina: any[] = await (financeiro as any).listar(T, 'pagar', 'aberto', null, { limite: 100, apos });
      vistos.push(...pagina.map((x) => x.id));
      if (pagina.length < 100) break;
      apos = pagina[pagina.length - 1].posicao;
    }
    expect(vistos.length).toBe(305);
    expect(new Set(vistos).size).toBe(305);
    // Sem página, as 300 de antes (quem chama sem paginar).
    expect((await financeiro.listar(T, 'pagar', 'aberto')).length).toBe(300);
  });
});
