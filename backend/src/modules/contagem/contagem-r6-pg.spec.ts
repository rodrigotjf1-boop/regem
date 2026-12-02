import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ContagemService } from './contagem.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE, RODADA 6 (01/12/2026) — a contagem, contra Postgres (TEST_PG_URL), com os números do auditor:
//  EST-R6-01: saldo 10; a lista A lê 9 às 10h; a lista B lê 8 às 10h10 e lança −2; B segue ABERTA (falta outro produto); A salva a
//             leitura antiga depois → a proteção da leitura mais nova olhava só as contagens CONCLUÍDAS, a base de A era 8 e A lançava
//             +1 (o saldo voltava a 9) com o aviso "Estoque ajustado pela contagem.".

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('contagem-r6-pg.spec: sem TEST_PG_URL — PULADA');
jest.setTimeout(120_000);

const minutosAtras = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

descrever('contagem, rodada 6: a leitura mais nova de uma contagem ABERTA também vale (Postgres real)', () => {
  const empresas: string[] = [];
  let pool: Pool;
  let db: any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
  const eventos = { emit: jest.fn() };
  const contagem = () => new (ContagemService as any)(db, eventos, auditoria) as ContagemService;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
  });
  afterAll(async () => {
    for (const id of empresas) {
      for (const tabela of ['movimento_lote', 'movimento_estoque', 'contagem_item', 'contagem_execucao', 'contagem_lista_item', 'contagem_lista', 'item_estoque', 'colaborador', 'unidade'])
        await q(`delete from ${tabela} where tenant_id = $1`, [id]).catch(() => {});
      await q(`delete from empresa where id = $1`, [id]).catch(() => {});
    }
    await pool.end();
  });

  async function empresa() {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, `Contagem R6 teste ${t.slice(0, 6)}`]);
    empresas.push(t);
    const quem = (await q(`insert into colaborador (tenant_id, nome) values ($1, 'Bia de teste') returning id`, [t]))[0].id as string;
    return { t, quem, s: contagem() };
  }
  const loja = async (t: string, nome: string) =>
    (await q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id`, [t, nome]))[0].id as string;
  const produto = async (t: string, nome: string) =>
    (await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, $2, 'unidade') returning id`, [t, nome]))[0].id as string;
  const entrada = (t: string, itemId: string, qtd: number, unidadeId: string | null = null) =>
    q(`insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, created_at) values ($1, $2, $3, 'entrada', $4, 'teste', $5::timestamptz)`, [t, unidadeId, itemId, qtd, minutosAtras(120)]);
  const saldo = async (itemId: string, unidadeId: string | null = null) =>
    Number((await q(`select coalesce(sum(case tipo when 'entrada' then quantidade when 'saida' then -quantidade else quantidade end), 0)::float8 as s from movimento_estoque where item_id = $1 and ($2::uuid is null or unidade_id = $2::uuid)`, [itemId, unidadeId]))[0].s);
  const ajustesDaContagem = async (itemId: string) =>
    (await q(`select count(*)::int as n from movimento_estoque where item_id = $1 and motivo = 'contagem'`, [itemId]))[0].n as number;
  /** Abre a contagem da lista e a "recua" `minutos`: as leituras do teste caem dentro de [abertura, agora]. */
  async function abrir(s: ContagemService, t: string, listaId: string, quem: string, minutos: number, unidadeId: string | null = null) {
    const exec: any = await s.iniciarExecucao(t, listaId, quem, unidadeId);
    await q(`update contagem_execucao set created_at = $2::timestamptz where id = $1`, [exec.id, minutosAtras(minutos)]);
    return exec.id as string;
  }
  /** O último aviso de gestão que a contagem mandou às telas. */
  const ultimoAviso = () => [...eventos.emit.mock.calls].reverse().find((c) => c[0] === 'kds.alerta.sistema')?.[1];

  /**
   * O cenário do auditor: saldo 10; A abre há 60 min e B (queijo + arroz) há 50 min; B lê o queijo há 20 min (10h10) e salva só ele,
   * ficando ABERTA por faltar o arroz. Devolve os ids para cada caso completar com a leitura atrasada de A (há 30 min = 10h).
   */
  async function bAbertaLeu8(o: { bAjusta?: boolean; bConclui?: boolean; lojaDeB?: 'mesma' | 'outra' } = {}) {
    const { t, quem, s } = await empresa();
    const loja1 = await loja(t, 'Loja 1');
    const loja2 = o.lojaDeB === 'outra' ? await loja(t, 'Loja 2') : loja1;
    const queijo = await produto(t, 'Queijo R6-01');
    const arroz = await produto(t, 'Arroz R6-01');
    for (const l of new Set([loja1, loja2])) for (const i of [queijo, arroz]) await entrada(t, i, 10, l);
    const la: any = await s.createLista(t, { nome: 'Lista A', recorrencia: 'avulsa', itemIds: [queijo] } as any, loja1);
    const lb: any = await s.createLista(t, { nome: 'Lista B', recorrencia: 'avulsa', itemIds: [queijo, arroz] } as any, loja2);
    const ea = await abrir(s, t, la.id, quem, 60, loja1);
    const eb = await abrir(s, t, lb.id, quem, 50, loja2);
    const itensDeB = [{ itemId: queijo, contado: 8, contadoEm: minutosAtras(20) }];
    if (o.bConclui) itensDeB.push({ itemId: arroz, contado: 10, contadoEm: minutosAtras(19) });
    const rb: any = await s.salvarContagem(t, eb, quem, { aplicarAjuste: o.bAjusta !== false, itens: itensDeB } as any);
    expect(rb).toMatchObject({ concluida: !!o.bConclui, faltam: o.bConclui ? 0 : 1 });
    return { t, quem, s, loja1, loja2, queijo, arroz, ea, eb };
  }

  it('EST-R6-01: B ABERTA lê 8 às 10h10 e lança −2; A lê 9 às 10h e salva depois → fica 8 e A pede recontagem (antes: +1, saldo 9)', async () => {
    const c = await bAbertaLeu8();
    expect(await saldo(c.queijo)).toBe(8);
    const corpoA = { aplicarAjuste: true, itens: [{ itemId: c.queijo, contado: 9, contadoEm: minutosAtras(30) }] } as any;
    const ra: any = await c.s.salvarContagem(c.t, c.ea, c.quem, corpoA);
    expect(ra).toMatchObject({ ajustados: 0, recontar: [{ itemId: c.queijo, motivo: 'leitura_mais_nova' }] });
    expect(await saldo(c.queijo)).toBe(8); // antes: 9
    expect(await ajustesDaContagem(c.queijo)).toBe(1); // só o −2 de B
    expect(ultimoAviso().detalhe).not.toMatch(/Estoque ajustado pela contagem/); // antes: "Estoque ajustado pela contagem."
    expect(ultimoAviso().detalhe).toMatch(/pedem nova contagem/);
    // A leitura antiga fica no histórico, com o motivo gravado na linha.
    expect(await q(`select contado::float8 as c, recontar_motivo as m from contagem_item where execucao_id = $1`, [c.ea])).toEqual([{ c: 9, m: 'leitura_mais_nova' }]);

    // O REENVIO de A (a resposta se perdeu): o mesmo produto e o mesmo motivo, sem ajustar.
    const ra2: any = await c.s.salvarContagem(c.t, c.ea, c.quem, corpoA);
    expect(ra2).toMatchObject({ repetida: true, ajustados: 0, recontar: [{ itemId: c.queijo, motivo: 'leitura_mais_nova' }] });
    // B termina o arroz depois: o queijo segue 8.
    const rb2: any = await c.s.salvarContagem(c.t, c.eb, c.quem, { aplicarAjuste: true, itens: [{ itemId: c.arroz, contado: 10, contadoEm: minutosAtras(1) }] } as any);
    expect(rb2).toMatchObject({ concluida: true, ajustados: 0 });
    expect([await saldo(c.queijo), await saldo(c.arroz)]).toEqual([8, 10]);
  });

  it('EST-R6-01: B CONCLUÍDA (o controle do auditor) — o mesmo resultado: fica 8 e A pede recontagem', async () => {
    const c = await bAbertaLeu8({ bConclui: true });
    const ra: any = await c.s.salvarContagem(c.t, c.ea, c.quem, { aplicarAjuste: true, itens: [{ itemId: c.queijo, contado: 9, contadoEm: minutosAtras(30) }] } as any);
    expect(ra).toMatchObject({ ajustados: 0, recontar: [{ itemId: c.queijo, motivo: 'leitura_mais_nova' }] });
    expect(await saldo(c.queijo)).toBe(8);
  });

  it('EST-R6-01: B ABERTA como CONFERÊNCIA SEM AJUSTE (lê 8, saldo segue 10) — a leitura de A, mais antiga e diferente, não ajusta: pede recontagem', async () => {
    const c = await bAbertaLeu8({ bAjusta: false });
    expect(await saldo(c.queijo)).toBe(10);
    const ra: any = await c.s.salvarContagem(c.t, c.ea, c.quem, { aplicarAjuste: true, itens: [{ itemId: c.queijo, contado: 9, contadoEm: minutosAtras(30) }] } as any);
    expect(ra).toMatchObject({ ajustados: 0, recontar: [{ itemId: c.queijo, motivo: 'leitura_mais_nova' }] });
    expect(await saldo(c.queijo)).toBe(10); // antes: 9 (a mais antiga ajustava contra a conferência mais nova)
  });

  it('EST-R6-01: a MESMA quantidade (A também lê 8 às 10h) — nada a ajustar nem a reconferir, fica 8', async () => {
    const c = await bAbertaLeu8();
    const ra: any = await c.s.salvarContagem(c.t, c.ea, c.quem, { aplicarAjuste: true, itens: [{ itemId: c.queijo, contado: 8, contadoEm: minutosAtras(30) }] } as any);
    expect(ra).toMatchObject({ ajustados: 0, recontar: [] });
    expect(await saldo(c.queijo)).toBe(8);
  });

  it('EST-R6-01: o cliente SEM a hora (app antigo) — a leitura de A não desfaz a parcial de B: fica 8 e pede recontagem', async () => {
    const c = await bAbertaLeu8();
    const ra: any = await c.s.salvarContagem(c.t, c.ea, c.quem, { aplicarAjuste: true, itens: [{ itemId: c.queijo, contado: 9 }] } as any);
    expect(ra).toMatchObject({ ajustados: 0, recontar: [{ itemId: c.queijo, motivo: 'leitura_mais_nova' }] });
    expect(await saldo(c.queijo)).toBe(8); // antes: 9
  });

  it('EST-R6-01: FILIAL distinta — a parcial aberta da loja 2 não trava a loja 1 (9 na loja 1, 8 na loja 2); outra empresa fica de fora', async () => {
    const c = await bAbertaLeu8({ lojaDeB: 'outra' });
    // Outra empresa com a mesma situação (uma parcial aberta mais nova) não entra na consulta.
    await bAbertaLeu8();
    const ra: any = await c.s.salvarContagem(c.t, c.ea, c.quem, { aplicarAjuste: true, itens: [{ itemId: c.queijo, contado: 9, contadoEm: minutosAtras(30) }] } as any);
    expect(ra).toMatchObject({ ajustados: 1, recontar: [] });
    expect([await saldo(c.queijo, c.loja1), await saldo(c.queijo, c.loja2)]).toEqual([9, 8]);
  });

  it('EST-R6-01 (controle): a leitura de A MAIS NOVA que a parcial aberta de B (7 às 10h20) continua ajustando — a ordem de salvar não decide', async () => {
    const c = await bAbertaLeu8();
    const ra: any = await c.s.salvarContagem(c.t, c.ea, c.quem, { aplicarAjuste: true, itens: [{ itemId: c.queijo, contado: 7, contadoEm: minutosAtras(10) }] } as any);
    expect(ra).toMatchObject({ ajustados: 1, recontar: [] });
    expect(await saldo(c.queijo)).toBe(7);
  });
});
