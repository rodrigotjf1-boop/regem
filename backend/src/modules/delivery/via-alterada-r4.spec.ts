import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
import { DeliveryService } from './delivery.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A via "PEDIDO ALTERADO" (mig 362) — auditoria da Impressão, rodada 4 (30/11/2026), contra o Postgres real (V67: provado pelo
// trabalho gravado). O CI divide o banco: tudo filtrado pelas empresas deste arquivo.
//  • IMP-R4-05: a regra pede 2 vias no caixa do delivery; ao alterar só o endereço, a via alterada saía com 1 (a da impressora).
//  • IMP-R1-30: a impressora cujo cupom original o operador DESCARTOU na fila antiga recebia a via alterada.
//  • IMP-R1-31: item da cozinha E endereço — a cozinha era gravada antes; a recusa da via do caixa deixava a produção alterada e
//    nenhuma via do cliente.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('via-alterada-r4.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

descrever('via do pedido alterado — destino e quantidade (IMP-R4-05, IMP-R1-30, IMP-R1-31)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
  const beneficio = () => new Proxy({}, { get: () => async () => undefined }) as any;
  const delivery = new DeliveryService(db, vendas, producao, beneficio(), beneficio(), eventos, { flashPedidos: () => undefined } as any);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const um = async (s: string, p: any[] = []) => (await q(s, p))[0].id as string;
  const edgeAntes = process.env.EDGE_MODE;
  beforeAll(() => {
    process.env.EDGE_MODE = 'true'; // o servidor da loja: é ele quem tem a fila das impressoras dela
  });
  afterAll(async () => {
    if (edgeAntes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edgeAntes;
    if (empresas.length) {
      for (const t of ['impressao_job', 'comanda_item', 'comanda', 'delivery_config', 'equipamento', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    }
    await pool.end();
  });

  async function loja() {
    const t = await um(`insert into empresa (nome) values ('teste via alterada r4') returning id`);
    empresas.push(t);
    const u = await um(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [t]);
    // As impressoras saem com 1 via por padrão (vias = 1): a regra do documento é quem pede mais.
    const impressora = (nome: string, cupom = true) =>
      um(
        `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, conexao, dispositivo, faz_cupom, faz_producao, vias)
         values ($1, $2, 'impressora', $3, $4, 'local', $3, $5, $6, 1) returning id`,
        [t, u, nome, `tok-${randomUUID()}`, cupom, !cupom],
      );
    const caixa = await impressora('Caixa delivery');
    const balcao = await impressora('Caixa balcao');
    const cozinha = await impressora('Cozinha', false);
    const comanda = await um(`insert into comanda (tenant_id, unidade_id, status, total, forma) values ($1, $2, 'fechada', 30, 'pix') returning id`, [t, u]);
    await q(`insert into comanda_item (tenant_id, comanda_id, descricao, quantidade, preco_unitario) values ($1, $2, 'X-burger', 1, 30)`, [t, comanda]);
    const ped = { id: randomUUID(), comandaId: comanda, unidadeId: u, canal: 'cardapio', tipo: 'entrega', numero: 77 };
    return { t, u, caixa, balcao, cozinha, comanda, ped };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;
  const jobAntigo = (l: Loja, equipamento: string, via: string, status: string, vias: number | null = null) =>
    q(
      `insert into impressao_job (tenant_id, unidade_id, equipamento_id, comanda_id, via, conteudo, status, vias, criado_em)
       values ($1, $2, $3, $4, $5, 'via original', $6, $7, now() - interval '2 minutes')`,
      [l.t, l.u, equipamento, l.comanda, via, status, vias],
    );
  const soEndereco = { itens: [], endereco: { de: 'Rua A, 1', para: 'Rua B, 2', referencia: null }, taxa: null, troco: null };
  const alterar = (l: Loja, m: any = soEndereco, mudouCozinha = false) =>
    (delivery as any).imprimirViasDaAlteracao(l.t, l.ped, m, new Set(), new Date(), mudouCozinha);
  const alteradas = (l: Loja) =>
    q(
      `select e.nome, j.via, j.vias from impressao_job j join equipamento e on e.id = j.equipamento_id
        where j.comanda_id = $1 and j.conteudo like '%ALTERADO%' order by e.nome, j.via`,
      [l.comanda],
    );

  it('IMP-R4-05: a regra pede 2 no caixa do delivery (a impressora sai com 1) — a via alterada sai com 2', async () => {
    const l = await loja();
    await delivery.setConfig(l.t, null, { impressaoRegras: { delivery: { impressoras: [{ id: l.caixa, vias: 2 }] } } });
    await jobAntigo(l, l.caixa, 'cliente', 'impresso'); // a original sem a quantidade gravada: só a regra dá as 2
    await alterar(l);
    expect(await alteradas(l)).toEqual([{ nome: 'Caixa delivery', via: 'cliente', vias: 2 }]); // antes: vias null (1 da impressora)
  });

  it('IMP-R4-05: a impressora que já tinha a via e saiu da regra recebe a quantidade que a via original levou', async () => {
    const l = await loja();
    await delivery.setConfig(l.t, null, { impressaoRegras: { delivery: { impressoras: [{ id: l.caixa, vias: 2 }] } } });
    await jobAntigo(l, l.caixa, 'cliente', 'impresso', 2);
    await jobAntigo(l, l.balcao, 'cliente', 'impresso', 3); // a regra de antes pedia 3 nela
    await alterar(l);
    expect(await alteradas(l)).toEqual([
      { nome: 'Caixa balcao', via: 'cliente', vias: 3 },
      { nome: 'Caixa delivery', via: 'cliente', vias: 2 },
    ]);
  });

  it('IMP-R1-30: o cupom descartado pelo operador na fila antiga não leva a via alterada; o que ainda vai sair, leva', async () => {
    const l = await loja();
    await jobAntigo(l, l.caixa, 'cliente', 'impresso');
    await jobAntigo(l, l.balcao, 'cliente', 'descartado');
    const saiu = await alterar(l);
    expect((await alteradas(l)).map((x: any) => x.nome)).toEqual(['Caixa delivery']); // antes: as duas
    expect(saiu.map((x: any) => x.impressora)).toEqual([l.caixa]);
    // A via ainda pendente (o operador não decidiu) continua sendo destino.
    const outra = await loja();
    await jobAntigo(outra, outra.caixa, 'cliente', 'impresso');
    await jobAntigo(outra, outra.balcao, 'cliente', 'pendente');
    await alterar(outra);
    expect((await alteradas(outra)).map((x: any) => x.nome)).toEqual(['Caixa balcao', 'Caixa delivery']);
  });

  it('IMP-R1-31: cozinha e endereço — a recusa da via do caixa não deixa a produção alterada sozinha; sem recusa, saem as duas', async () => {
    const mudanca = {
      itens: [{ acao: 'por', descricao: 'Batata', quantidade: 1, valor: 10 }],
      endereco: { de: 'Rua A, 1', para: 'Rua B, 2', referencia: null },
      taxa: null,
      troco: null,
    };
    const real = { viasDaAlteracao: (producao as any).viasDaAlteracao, insert: db.insert };
    const l = await loja();
    await jobAntigo(l, l.caixa, 'cliente', 'impresso');
    await jobAntigo(l, l.cozinha, 'producao', 'impresso');
    (producao as any).viasDaAlteracao = async () => [{ equipamentoId: l.cozinha, conteudo: '@CB PEDIDO ALTERADO\nBatata', temNovo: true }];
    // A gravação que leva a via do CLIENTE é recusada (como uma recusa do banco na via do caixa/entregador).
    db.insert = (t: any) => {
      const b = real.insert.call(db, t);
      if (t !== schema.impressaoJob) return b;
      const values = b.values.bind(b);
      b.values = (linhas: any) => {
        if ((Array.isArray(linhas) ? linhas : [linhas]).some((x: any) => x.via === 'cliente')) throw new Error('a via do caixa foi recusada');
        return values(linhas);
      };
      return b;
    };
    try {
      await expect(alterar(l, mudanca, true)).rejects.toThrow('recusada');
      expect(await alteradas(l)).toEqual([]); // antes: a cozinha com o pedido alterado e o caixa com o antigo
      db.insert = real.insert;
      const saiu = await alterar(l, mudanca, true);
      expect((await alteradas(l)).map((x: any) => `${x.nome}/${x.via}`)).toEqual(['Caixa delivery/cliente', 'Cozinha/producao']);
      expect(saiu.map((x: any) => x.via).sort()).toEqual(['cliente', 'producao']);
    } finally {
      db.insert = real.insert;
      (producao as any).viasDaAlteracao = real.viasDaAlteracao;
    }
  });

  it('IMP-R1-31: sem via do caixa a gravar (nenhuma impressora de cupom em uso), a cozinha alterada sai sozinha, como sempre', async () => {
    const l = await loja();
    await jobAntigo(l, l.cozinha, 'producao', 'impresso');
    await q(`update equipamento set ativo = false where tenant_id = $1 and id <> $2`, [l.t, l.cozinha]);
    await q(`update equipamento set conexao = 'local', dispositivo = null where id = $1`, [l.cozinha]); // nem a cozinha serve de cupom
    const real = (producao as any).viasDaAlteracao;
    (producao as any).viasDaAlteracao = async () => [{ equipamentoId: l.cozinha, conteudo: '@CB PEDIDO ALTERADO\nBatata', temNovo: true }];
    try {
      const saiu = await alterar(l, { itens: [{ acao: 'por', descricao: 'Batata', quantidade: 1, valor: 10 }], endereco: null, taxa: null, troco: null }, true);
      expect((await alteradas(l)).map((x: any) => `${x.nome}/${x.via}`)).toEqual(['Cozinha/producao']);
      expect(saiu).toEqual([{ impressora: l.cozinha, via: 'producao' }]);
    } finally {
      (producao as any).viasDaAlteracao = real;
    }
  });
});
