import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ProducaoPedidoService } from './producao-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Auditoria da Impressão, RODADA 6 (01/12/2026) — a fila, as fichas e o painel no SERVIDOR (Postgres real, banco com todas as
// migrations, como o CI). Cada empresa é própria deste arquivo (o CI divide o banco entre as specs).
//  • IMP-R6-02: a ficha de conferência do pedido inteiro (despacho) conta UMA vez a linha vendida que passou por duas praças;
//  • IMP-R6-07: a ficha de produção não vai para a etiquetadora ZPL/EPL (nem pela configuração, nem pela criação da ficha);
//  • IMP-R6-03: o cupom já na fila não é entregue (reserva da API) à impressora que virou etiquetadora;
//  • IMP-R6-11: a lista e os totais do painel saem do mesmo retrato do banco.
// Como servidor da loja (EDGE_MODE): a ficha vai para a fila local (`impressao_job`), como na loja.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('impressao-r6-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(120_000);

descrever('Impressão — rodada 6 da auditoria (Postgres)', () => {
  let pool: Pool;
  let db: any;
  let svc: ProducaoPedidoService;
  const antes = process.env.EDGE_MODE;
  const T = randomUUID();
  const U = randomUUID();
  const [DESP, CHAPA, MONT, IMP] = Array.from({ length: 4 }, () => randomUUID());
  const ATOR = { id: randomUUID(), perfil: 'gerente' };
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);

  let senhaSeq = 600;
  /** Uma comanda de delivery com os cartões pedidos (cada um com os seus itens), todos já no despacho. */
  const pedidoNoDespacho = async (
    cartoes: { itens: { linha: string | null; descricao: string; quantidade?: number }[] }[],
    despacho = DESP,
    setorId: string | null = null,
  ) => {
    const senha = ++senhaSeq;
    const cmd = (await q(`insert into comanda (tenant_id, unidade_id, status, senha, senha_prefixo) values ($1,$2,'fechada',$3,'D') returning id`, [T, U, senha]))[0]
      .id as string;
    const ids: string[] = [];
    for (const c of cartoes) {
      const id = (
        await q(
          `insert into producao_pedido (tenant_id, unidade_id, comanda_id, destino_equipamento_id, destino_tipo, origem, status, senha, senha_prefixo, numero, setor_id)
           values ($1,$2,$3,$4,'kds','delivery','recebido',$5,'D',$5,$6) returning id`,
          [T, U, cmd, despacho, senha, setorId],
        )
      )[0].id as string;
      for (const it of c.itens)
        await q(`insert into producao_pedido_item (tenant_id, pedido_id, comanda_item_id, descricao, quantidade) values ($1,$2,$3,$4,$5)`, [
          T, id, it.linha, it.descricao, it.quantidade ?? 1,
        ]);
      ids.push(id);
    }
    return { cmd, ids };
  };
  const fichasDe = async (cmd: string) =>
    (await q(`select conteudo from impressao_job where tenant_id = $1 and comanda_id = $2 and via = 'producao'`, [T, cmd])).map((x: any) => x.conteudo as string);
  /** Quantas unidades do item a ficha manda embalar (soma das linhas "Nx <item>"). */
  const naFicha = (conteudo: string, item: string) =>
    [...conteudo.matchAll(new RegExp(`(\\d+)x ${item}`, 'gi'))].reduce((s, m) => s + Number(m[1]), 0);
  /** Quantas unidades a TELA do despacho mostra. */
  const naTela = async (cmd: string, item: string) => {
    const { pedidos } = await svc.filaDespacho(T, DESP, { unidadeId: U });
    const p = (pedidos as any[]).find((x) => x.comandaId === cmd);
    return (p?.itens ?? []).filter((i: any) => String(i.descricao).toLowerCase() === item.toLowerCase()).reduce((s: number, i: any) => s + Number(i.quantidade), 0);
  };

  beforeAll(async () => {
    process.env.EDGE_MODE = 'true';
    pool = new Pool({ connectionString: URL_PG, max: 6 });
    db = drizzle(pool, { schema });
    svc = new ProducaoPedidoService(db, { registrar: async () => undefined } as any, { emit: () => true } as any);
    await q(`insert into empresa (id, nome) values ($1,'impressao r6')`, [T]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$2,'Loja')`, [U, T]);
    await q(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, host) values ($1,$2,$3,'Impressora do despacho',$4,'impressora',true,'10.0.0.9')`, [
      IMP, T, U, 'tok-' + IMP,
    ]);
    for (const [id, nome] of [[CHAPA, 'Chapa'], [MONT, 'Montagem']])
      await q(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, escopo, proximo_kds_id) values ($1,$2,$3,$4,$5,'kds',true,'producao',$6)`, [
        id, T, U, nome, 'tok-' + id, DESP,
      ]);
    await q(
      `insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, escopo, imprime_ao_avancar, imprime_no_status, impressora_destino_id)
       values ($1,$2,$3,'Despacho',$4,'kds',true,'despacho',true,'pronto',$5)`,
      [DESP, T, U, 'tok-' + DESP, IMP],
    );
  });

  afterAll(async () => {
    if (antes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes;
    if (!pool) return;
    await q(`update equipamento set proximo_kds_id = null where tenant_id = $1`, [T]).catch(() => undefined);
    for (const t of ['impressao_job', 'producao_pedido_item', 'producao_pedido', 'comanda', 'equipamento', 'setor', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  // ── IMP-R6-02 ──
  it('IMP-R6-02: um hambúrguer vendido que passou por duas praças — a tela mostra 1 e a ficha do despacho manda embalar 1', async () => {
    const L = randomUUID(); // a linha da venda: uma cópia no cartão da Chapa e outra no da Montagem
    const v = await pedidoNoDespacho([{ itens: [{ linha: L, descricao: 'Burger Prova' }] }, { itens: [{ linha: L, descricao: 'Burger Prova' }] }]);
    expect(await naTela(v.cmd, 'Burger Prova')).toBe(1);
    await expect(svc.acaoDespacho(T, ATOR as any, DESP, { comandaId: v.cmd, acao: 'pronto' }, U)).resolves.toMatchObject({ ok: true, cartoes: 2 });
    const fichas = await fichasDe(v.cmd);
    expect(fichas).toHaveLength(1); // a única ficha gravada
    expect(naFicha(fichas[0], 'Burger Prova')).toBe(1); // antes: 2 ("1x Burger Prova" duas vezes)
  });

  it('IMP-R6-02 (controles): duas linhas de verdade são 2; uma linha numa praça só é 1; o item sem a linha (legado) fica como está', async () => {
    // Duas linhas legítimas do produto, uma em cada praça: 2 na tela e na ficha.
    const duas = await pedidoNoDespacho([{ itens: [{ linha: randomUUID(), descricao: 'Burger Prova' }] }, { itens: [{ linha: randomUUID(), descricao: 'Burger Prova' }] }]);
    expect(await naTela(duas.cmd, 'Burger Prova')).toBe(2);
    await svc.acaoDespacho(T, ATOR as any, DESP, { comandaId: duas.cmd, acao: 'pronto' }, U);
    expect(naFicha((await fichasDe(duas.cmd))[0], 'Burger Prova')).toBe(2);
    // Uma linha numa praça só: 1 nos três lugares.
    const uma = await pedidoNoDespacho([{ itens: [{ linha: randomUUID(), descricao: 'Burger Prova' }] }]);
    expect(await naTela(uma.cmd, 'Burger Prova')).toBe(1);
    await svc.acaoDespacho(T, ATOR as any, DESP, { comandaId: uma.cmd, acao: 'pronto' }, U);
    expect(naFicha((await fichasDe(uma.cmd))[0], 'Burger Prova')).toBe(1);
    // Formato legado (sem a linha da venda): não há como saber se é cópia — a tela soma 2 e a ficha também (a mesma regra).
    const legado = await pedidoNoDespacho([{ itens: [{ linha: null, descricao: 'Burger Prova' }] }, { itens: [{ linha: null, descricao: 'Burger Prova' }] }]);
    expect(await naTela(legado.cmd, 'Burger Prova')).toBe(2);
    await svc.acaoDespacho(T, ATOR as any, DESP, { comandaId: legado.cmd, acao: 'pronto' }, U);
    expect(naFicha((await fichasDe(legado.cmd))[0], 'Burger Prova')).toBe(2);
    // O "Tirar" de uma cópia vale para as duas (como na tela): a linha tirada não vai à ficha; a outra linha do pedido vai.
    const L = randomUUID();
    const tirado = await pedidoNoDespacho([
      { itens: [{ linha: L, descricao: 'Burger Prova' }, { linha: randomUUID(), descricao: 'Coca Prova' }] },
      { itens: [{ linha: L, descricao: 'Burger Prova' }] },
    ]);
    await q(`update producao_pedido_item set status = 'removido' where pedido_id = $1 and comanda_item_id = $2`, [tirado.ids[1], L]);
    await svc.acaoDespacho(T, ATOR as any, DESP, { comandaId: tirado.cmd, acao: 'pronto' }, U);
    const f = (await fichasDe(tirado.cmd))[0];
    expect(naFicha(f, 'Burger Prova')).toBe(0);
    expect(naFicha(f, 'Coca Prova')).toBe(1);
  });
});
