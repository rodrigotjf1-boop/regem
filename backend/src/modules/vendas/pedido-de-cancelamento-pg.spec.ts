import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { REQUIRE_PERM } from '../../auth/require-perm.decorator';
import * as schema from '../../db/schema';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasController } from './vendas.controller';
import { VendasService } from './vendas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO DE CANCELAMENTO DA VENDA (mig 626; pedido do dono, 26/12/2026: "a tela de cupons tem que ficar disponível para execução,
// se não ela não consegue pedir um cancelamento para alguém depois autorizar"). Contra o Postgres (TEST_PG_URL), com os serviços de
// verdade: a venda sai pelo balcão, a operadora pede, e o gestor autoriza (o cancelamento de sempre) ou recusa. Cada teste cria a
// sua empresa.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('pedido-de-cancelamento-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

describe('quem chega às rotas do cancelamento', () => {
  const areas = (metodo: string): string[] => {
    const perm = Reflect.getMetadata(REQUIRE_PERM, (VendasController.prototype as any)[metodo]);
    return perm?.umaDe ?? [perm?.modulo];
  };
  it('pedir, desistir e cancelar: basta Balcão, Mesas, Cupons ou Delivery (este, só a entrega: `cupons-do-balcao-pg.spec`); a lista dos pedidos é da tela Cupons', () => {
    for (const m of ['pedirCancelamento', 'tirarPedidoDeCancelamento', 'cancelar', 'partesDaPerda'])
      expect([...areas(m)].sort()).toEqual(['cupons', 'delivery', 'mesas', 'pdv']);
    expect([...areas('buscarCupom')].sort()).toEqual(['cupons', 'mesas', 'pdv']);
    expect(areas('pedidosDeCancelamento')).toEqual(['cupons']);
  });
});

descrever('o pedido de cancelamento da venda (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const auditado: any[] = [];
  const auditoria = { registrar: async (r: any) => void auditado.push(r) } as any;
  const eventos = { emit: () => true } as any;
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
  (vendas as any).imprimirViaCliente = async () => undefined;
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const um = async (s: string, p: any[] = []) => (await q(s, p))[0].id as string;
  const edgeAntes = process.env.EDGE_MODE;

  beforeAll(async () => {
    process.env.EDGE_MODE = 'true'; // o servidor da loja: é nele que o caixa e o gerente trabalham
    // O banco do CI é o de uma loja: faltam as tabelas só-nuvem que o card da cozinha consulta ao nascer (ERR-128).
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(
          `create table if not exists ${t} (id uuid primary key default gen_random_uuid(),
             tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`,
        )
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
  });
  beforeEach(() => {
    auditado.length = 0;
  });
  afterAll(async () => {
    if (edgeAntes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edgeAntes;
    if (empresas.length) {
      for (const t of ['impressao_job', 'producao_pedido', 'lancamento_caixa', 'movimento_estoque', 'pedido_externo', 'comanda', 'caixa_sessao',
        'produto', 'equipamento', 'colaborador', 'funcao', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    }
    await pool.end();
  }, 120_000);

  async function loja() {
    const t = await um(`insert into empresa (nome) values ('teste pedido de cancelamento') returning id`);
    empresas.push(t);
    const u = await um(`insert into unidade (tenant_id, nome) values ($1,'Loja de teste') returning id`, [t]);
    const outra = await um(`insert into unidade (tenant_id, nome) values ($1,'Outra loja') returning id`, [t]);
    const imp = await um(
      `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo, conexao, host, porta, faz_cupom)
       values ($1,$2,'impressora','Caixa balcão',$3,true,'rede','10.0.0.30',9100,true) returning id`,
      [t, u, 'tok-' + randomUUID()],
    );
    const pdv = await um(
      `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo, impressora_padrao_id) values ($1,$2,'pdv','PDV 1',$3,true,$4) returning id`,
      [t, u, 'tok-' + randomUUID(), imp],
    );
    const pessoa = async (nome: string, categoria: string) => {
      const f = await um(`insert into funcao (tenant_id, nome, categoria) values ($1,$2,$3) returning id`, [t, `Função ${nome}`, categoria]);
      const id = await um(`insert into colaborador (tenant_id, nome, funcao_id, senha_hash) values ($1,$2,$3,$4) returning id`, [
        t, nome, f, await bcrypt.hash(`${nome.toLowerCase()}-123`, 4),
      ]);
      return { tenantId: t, colaboradorId: id, categoria };
    };
    const ana = await pessoa('Ana', 'execucao');
    const bia = await pessoa('Bia', 'execucao');
    const sara = await pessoa('Sara', 'supervisao');
    const gil = await pessoa('Gil', 'gerente');
    await q(`insert into caixa_sessao (tenant_id, unidade_id, terminal_id, status, origem, aberta_por_id, valor_abertura) values ($1,$2,$3,'aberta','pdv',$4,'0')`, [
      t, u, pdv, ana.colaboradorId,
    ]);
    const produto = await um(`insert into produto (tenant_id, nome, preco_venda, vai_para_producao) values ($1,'Lanche de teste','25.00',false) returning id`, [t]);
    const vender = async () =>
      ((await vendas.vendaBalcao(t, ana.colaboradorId, 'execucao', {
        itens: [{ produtoId: produto, quantidade: 1 }], forma: 'dinheiro', unidadeId: u, terminalId: pdv,
      } as any, pdv)) as any).comandaId as string;
    return { t, u, outra, pdv, ana, bia, sara, gil, vender };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;
  const venda = async (id: string) =>
    (await q(
      `select status, motivo_cancelamento as motivo, cancelamento_pedido_em as em, cancelamento_pedido_por_id as por,
              cancelamento_pedido_motivo as pedido from comanda where id = $1`,
      [id],
    ))[0];
  const estornos = async (l: Loja) => Number((await q(`select count(*)::int as n from lancamento_caixa where tenant_id = $1 and categoria = 'estorno'`, [l.t]))[0].n);
  const comprovante = async (l: Loja) =>
    (await q(`select conteudo from impressao_job where tenant_id = $1 order by criado_em desc, id limit 1`, [l.t]))[0]?.conteudo as string | undefined;
  const cancelar = (l: Loja, quem: Loja['ana'], id: string, extra: any = {}) =>
    vendas.cancelar(l.t, quem.colaboradorId, quem.categoria, id, { reaproveitado: true, ...extra }, l.pdv) as Promise<any>;

  it('a operadora pede com o motivo; a venda continua valendo e o pedido aparece para quem autoriza, com o nome dela', async () => {
    const l = await loja();
    const id = await l.vender();
    await expect(cancelar(l, l.ana, id)).rejects.toThrow('Cancelamento requer autorização de um gerente.');
    for (const motivo of [undefined, '', '  ', 'x', 123, { a: 1 }])
      await expect(vendas.pedirCancelamento(l.ana, l.u, id, motivo)).rejects.toThrow('Escreva o motivo do cancelamento');
    await expect(vendas.pedirCancelamento(l.ana, l.u, id, 'a'.repeat(301))).rejects.toThrow('O motivo vai até 300 letras.');

    expect(await vendas.pedirCancelamento(l.ana, l.u, id, '  cliente   desistiu ')).toMatchObject({ ok: true, jaPedido: false, motivo: 'cliente desistiu' });
    expect(await venda(id)).toMatchObject({ status: 'fechada', por: l.ana.colaboradorId, pedido: 'cliente desistiu' });
    expect(await estornos(l)).toBe(0);
    const [p, ...mais] = await vendas.pedidosDeCancelamento(l.t, l.u);
    expect(mais).toHaveLength(0);
    expect(p).toMatchObject({ id, motivo: 'cliente desistiu', porNome: 'Ana', porId: l.ana.colaboradorId, origem: 'balcao' });
    expect(Number(p.total)).toBe(25);
    expect(await vendas.getCupom(l.t, id)).toMatchObject({ cancelamentoPedidoMotivo: 'cliente desistiu', cancelamentoPedidoPorNome: 'Ana' });
    expect(((await vendas.listarCupons(l.t)) as any[]).find((c) => c.id === id).cancelamentoPedidoEm).toBeTruthy();
    expect(auditado.filter((a) => a.acao === 'pediu_cancelamento_venda')).toHaveLength(1);
  });

  it('o segundo toque e outra atendente não trocam o pedido em aberto', async () => {
    const l = await loja();
    const id = await l.vender();
    await vendas.pedirCancelamento(l.ana, l.u, id, 'cliente desistiu');
    expect(await vendas.pedirCancelamento(l.bia, l.u, id, 'outro motivo')).toMatchObject({ jaPedido: true, motivo: 'cliente desistiu' });
    expect(await venda(id)).toMatchObject({ por: l.ana.colaboradorId, pedido: 'cliente desistiu' });
    expect(auditado.filter((a) => a.acao === 'pediu_cancelamento_venda')).toHaveLength(1);
  });

  it('o gerente autoriza: a venda é cancelada pelo caminho de sempre, com o motivo de quem pediu e os dois nomes no comprovante', async () => {
    const l = await loja();
    const id = await l.vender();
    await vendas.pedirCancelamento(l.ana, l.u, id, 'cliente desistiu');
    await cancelar(l, l.gil, id);
    expect(await venda(id)).toMatchObject({ status: 'cancelada', motivo: 'cliente desistiu', por: l.ana.colaboradorId });
    expect(await estornos(l)).toBe(1);
    expect(await vendas.pedidosDeCancelamento(l.t, l.u)).toHaveLength(0);
    const papel = await comprovante(l);
    expect(papel).toMatch(/Ana/);
    expect(papel).toMatch(/Gil/);
    expect(auditado.find((a) => a.detalhe?.pedidoPor)?.detalhe).toMatchObject({ motivo: 'cliente desistiu', pedidoPor: l.ana.colaboradorId });
    await expect(vendas.pedirCancelamento(l.ana, l.u, id, 'de novo')).rejects.toThrow('Já cancelado.');
    await expect(vendas.tirarPedidoDeCancelamento(l.gil, l.u, id)).rejects.toThrow('Esta venda já foi cancelada.');
  });

  it('quem recusa é quem libera; quem pediu desiste; outra atendente não mexe — e a venda continua valendo', async () => {
    const l = await loja();
    const id = await l.vender();
    await vendas.pedirCancelamento(l.ana, l.u, id, 'cliente desistiu');
    await expect(vendas.tirarPedidoDeCancelamento(l.bia, l.u, id)).rejects.toThrow('Só quem pediu desiste do pedido');
    expect(await vendas.tirarPedidoDeCancelamento(l.ana, l.u, id)).toEqual({ ok: true, desistiu: true });
    expect(await venda(id)).toMatchObject({ status: 'fechada', em: null, por: null, pedido: null });
    await expect(vendas.tirarPedidoDeCancelamento(l.ana, l.u, id)).rejects.toThrow('já foi respondido');

    for (const quem of [l.gil, l.sara]) {
      await vendas.pedirCancelamento(l.ana, l.u, id, 'pediu errado');
      expect(await vendas.tirarPedidoDeCancelamento(quem, l.u, id)).toEqual({ ok: true, desistiu: false });
    }
    expect(auditado.map((a) => a.acao).filter((a) => a.includes('cancelamento'))).toEqual([
      'pediu_cancelamento_venda', 'desistiu_do_cancelamento_venda', 'pediu_cancelamento_venda', 'recusou_cancelamento_venda',
      'pediu_cancelamento_venda', 'recusou_cancelamento_venda',
    ]);
    expect(await estornos(l)).toBe(0);
  });

  it('com quem libera ao lado: a senha dele cancela na hora; a senha errada e a de outra atendente não', async () => {
    const l = await loja();
    const id = await l.vender();
    for (const senhaAutorizacao of ['errada', 'ana-123', 'bia-123'])
      await expect(cancelar(l, l.ana, id, { senhaAutorizacao })).rejects.toThrow(/Senha de gestor inválida/);
    for (const senhaAutorizacao of ['', null, 123])
      await expect(cancelar(l, l.ana, id, { senhaAutorizacao })).rejects.toThrow('Cancelamento requer autorização de um gerente.');
    expect(await venda(id)).toMatchObject({ status: 'fechada' });

    await cancelar(l, l.ana, id, { senhaAutorizacao: 'sara-123', motivo: 'errou o lanche' });
    expect(await venda(id)).toMatchObject({ status: 'cancelada', motivo: 'errou o lanche' });
    expect(auditado.find((a) => a.detalhe?.autorizadoPor)?.detalhe.autorizadoPor).toBe(l.sara.colaboradorId);
    const papel = await comprovante(l);
    expect(papel).toMatch(/Ana/);
    expect(papel).toMatch(/Sara/);
  });

  it('pela nuvem, o gerente que não abriu o turno não autoriza (a regra do turno); o pedido continua esperando', async () => {
    const l = await loja();
    const id = await l.vender();
    await vendas.pedirCancelamento(l.ana, l.u, id, 'cliente desistiu');
    process.env.EDGE_MODE = 'false';
    try {
      await expect(cancelar(l, l.gil, id)).rejects.toThrow('Faça pelo servidor local da loja');
    } finally {
      process.env.EDGE_MODE = 'true';
    }
    expect(await venda(id)).toMatchObject({ status: 'fechada', pedido: 'cliente desistiu' });
    expect(await vendas.pedidosDeCancelamento(l.t, l.u)).toHaveLength(1);
  });

  it('a outra loja e a outra empresa não veem nem mexem no pedido', async () => {
    const l = await loja();
    const o = await loja();
    const id = await l.vender();
    await expect(vendas.pedirCancelamento(l.ana, l.outra, id, 'cliente desistiu')).rejects.toThrow('Cupom não encontrado');
    await expect(vendas.pedirCancelamento(o.ana, null, id, 'cliente desistiu')).rejects.toThrow('Cupom não encontrado');
    await expect(vendas.pedirCancelamento(l.ana, l.u, 'nada', 'cliente desistiu')).rejects.toThrow('Cupom não encontrado');
    await vendas.pedirCancelamento(l.ana, l.u, id, 'cliente desistiu');
    expect(await vendas.pedidosDeCancelamento(l.t, l.outra)).toHaveLength(0);
    expect(await vendas.pedidosDeCancelamento(l.t, null)).toHaveLength(1); // "Todas as lojas"
    expect(await vendas.pedidosDeCancelamento(o.t, null)).toHaveLength(0);
    await expect(vendas.tirarPedidoDeCancelamento(o.gil, null, id)).rejects.toThrow('Cupom não encontrado');
    await expect(vendas.tirarPedidoDeCancelamento(l.gil, l.outra, id)).rejects.toThrow('Cupom não encontrado');
  });

  it('o pedido e a recusa ao mesmo tempo que o cancelamento: a venda cancelada nunca volta a ter pedido em aberto', async () => {
    const l = await loja();
    const id = await l.vender();
    await vendas.pedirCancelamento(l.ana, l.u, id, 'cliente desistiu');
    const r = await Promise.allSettled([cancelar(l, l.gil, id), vendas.tirarPedidoDeCancelamento(l.sara, l.u, id)]);
    expect(r[0].status).toBe('fulfilled');
    expect(await venda(id)).toMatchObject({ status: 'cancelada' });
    expect(await estornos(l)).toBe(1);
    expect(await vendas.pedidosDeCancelamento(l.t, l.u)).toHaveLength(0);
  });
});
