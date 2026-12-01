import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { textoDasEscolhas } from '../../common/adicionais';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from './vendas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// IMP-R2-06 + IMP-R1-13 (auditoria da Impressão, rodada 4, 30/11/2026) — contra o Postgres real: as opções distintas "Sem cebola"
// (sem código PDV) e "Cebola" (com código, gravada como escolha da venda). No aceite saíam "SEM CEBOLA" e "+ CEBOLA"; na via do
// caixa, na reimpressão e na produção refeita da venda virava "+ 2X CEBOLA" (o "sem" saía antes de comparar e o "Sem cebola" do
// canal consumia a "Cebola" gravada). A mesma combinação nas duas ordens. Provado pelo conteúdo do trabalho gravado (V67).

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('adicionais-sentido-r4.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

descrever('o sentido de cada escolha na via remontada da venda (IMP-R2-06 + IMP-R1-13, rodada 4)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const um = async (s: string, p: any[] = []) => (await q(s, p))[0].id as string;
  const edgeAntes = process.env.EDGE_MODE;
  beforeAll(() => {
    process.env.EDGE_MODE = 'true';
  });
  afterAll(async () => {
    if (edgeAntes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edgeAntes;
    if (empresas.length) {
      for (const t of ['impressao_job', 'pedido_externo', 'producao_pedido', 'comanda_item_complemento', 'comanda_item', 'comanda', 'equipamento', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    }
    await pool.end();
  });

  async function venda(textoDoCanal: string) {
    const t = await um(`insert into empresa (nome) values ('teste sentido das escolhas r4') returning id`);
    empresas.push(t);
    const u = await um(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [t]);
    const imp = await um(
      `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, conexao, dispositivo, faz_cupom)
       values ($1, $2, 'impressora', 'Caixa', $3, 'local', 'Bematech', true) returning id`,
      [t, u, `tok-${randomUUID()}`],
    );
    const pdv = await um(
      `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, impressora_padrao_id) values ($1, $2, 'pdv', 'PDV', $3, $4) returning id`,
      [t, u, `tok-${randomUUID()}`, imp],
    );
    const comanda = await um(`insert into comanda (tenant_id, unidade_id, status, total, forma) values ($1, $2, 'fechada', 30, 'pix') returning id`, [t, u]);
    const item = await um(
      `insert into comanda_item (tenant_id, comanda_id, descricao, quantidade, preco_unitario) values ($1, $2, 'X-Burger', 1, 30) returning id`,
      [t, comanda],
    );
    // A "Cebola" tem código PDV: virou escolha gravada da venda. O "Sem cebola" não tem: só está no texto do canal.
    await q(
      `insert into comanda_item_complemento (tenant_id, comanda_item_id, tipo, nome, preco_delta, quantidade) values ($1, $2, 'adicionar', 'Cebola', 0, 1)`,
      [t, item],
    );
    await q(`insert into producao_pedido (tenant_id, unidade_id, comanda_id, origem, plataforma) values ($1, $2, $3, 'balcao', 'iFood')`, [t, u, comanda]);
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, tipo, itens, total, status, comanda_id)
       values ($1, $2, 'ifood', $3, 'retirada', $4::jsonb, 30, 'confirmado', $5)`,
      [t, u, `ext-${randomUUID()}`, JSON.stringify([{ descricao: 'X-Burger', quantidade: 1, precoUnitario: 30, complementos: textoDoCanal }]), comanda],
    );
    return { t, u, pdv, comanda };
  }

  // As linhas da via com "cebola": o que cada uma diz, sem o resto da linha.
  const cebolas = (conteudo: string) =>
    String(conteudo)
      .toUpperCase()
      .split('\n')
      .filter((x) => /CEBOLA/.test(x))
      .map((x) => (/\d+\s*X\s+CEBOLA/.test(x) ? 'NX CEBOLA' : /SEM\s+CEBOLA/.test(x) ? 'SEM CEBOLA' : '+ CEBOLA'))
      .sort();

  for (const textoDoCanal of ['Sem cebola · Cebola', 'Cebola · Sem cebola']) {
    it(`"${textoDoCanal}": a via do caixa, a reimpressão e a produção refeita saem com SEM CEBOLA e + CEBOLA (nunca 2x)`, async () => {
      const v = await venda(textoDoCanal);
      await vendas.materializarCupomCaixa(v.t, v.comanda, null, 'delivery');
      const [{ conteudo: primeira }] = await q(`select conteudo from impressao_job where comanda_id = $1 order by criado_em, id limit 1`, [v.comanda]);
      expect(cebolas(primeira)).toEqual(['+ CEBOLA', 'SEM CEBOLA']);
      await q(`delete from impressao_job where comanda_id = $1`, [v.comanda]);
      await vendas.reimprimirViasExterno(v.t, randomUUID(), v.comanda, null, null, v.pdv);
      const [{ conteudo: segunda }] = await q(`select conteudo from impressao_job where comanda_id = $1 order by criado_em desc limit 1`, [v.comanda]);
      expect(cebolas(segunda)).toEqual(['+ CEBOLA', 'SEM CEBOLA']);
      const c: any = await (producao as any).contextoDaComanda(v.t, v.comanda);
      const it0 = c.daProducao[0];
      expect(textoDasEscolhas(it0.escolhas)).toBe('+ Cebola · sem cebola'); // antes: "+ 2x Cebola"
      expect(String(it0.complementosTexto).toLowerCase().split('cebola').length - 1).toBe(2);
      expect(String(it0.complementosTexto)).not.toMatch(/2x/i);
    });
  }
});
