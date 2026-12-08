import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { RelatoriosController } from './relatorios.controller';
import { RelatoriosService } from './relatorios.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// CONFERÊNCIA DE VALORES SEM "VER VALORES EM R$" (REL-R1-04, auditoria de Relatórios R1, 07/12/2026): a rota só exigia a
// permissão de relatórios e o serviço devolvia os montantes a todos — o gerente sem "Ver valores em R$" recebia venda bruta,
// descontos, taxas, faturamento e o que o cliente pagou (e a tela os mostrava e exportava). Agora o servidor anula todo campo
// em R$ para esse perfil, como nas outras abas (`verFin` + `oc()`), e entrega só as quantidades.

/** As únicas chaves com NÚMERO que quem não vê valores pode receber: contagens e o percentual da cobertura. */
const QUANTIDADES = new Set(['pedidos', 'ocorrencias', 'detalhados', 'pct']);

/** Toda folha numérica da resposta, com o caminho — para provar que nenhum valor em R$ escapou, em qualquer chave. */
function numeros(v: any, caminho = '', saida: { caminho: string; chave: string; valor: number }[] = []) {
  if (typeof v === 'number') saida.push({ caminho, chave: caminho.split('.').pop()!.replace(/\[\d+\]$/, ''), valor: v });
  else if (Array.isArray(v)) v.forEach((x, i) => numeros(x, `${caminho}[${i}]`, saida));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) numeros(x, caminho ? `${caminho}.${k}` : k, saida);
  return saida;
}

describe('GET /relatorios/conferencia-valores — a permissão de ver valores vai ao serviço', () => {
  const servico = { conferenciaValores: jest.fn(async () => ({})) };
  const rota = new RelatoriosController(servico as any);
  beforeEach(() => jest.clearAllMocks());

  it('quem não tem "Ver valores em R$" pede sem valores; quem tem, com valores — sempre com a loja em uso', async () => {
    await rota.conferenciaValores({ tenantId: 't1', permissoes: {} } as any, 'loja-1', '2026-09-15', '2026-09-15');
    expect(servico.conferenciaValores).toHaveBeenLastCalledWith('t1', '2026-09-15', '2026-09-15', false, 'loja-1');
    await rota.conferenciaValores({ tenantId: 't1', permissoes: { ver_financeiro: true } } as any, null);
    expect(servico.conferenciaValores).toHaveBeenLastCalledWith('t1', undefined, undefined, true, null);
  });
});

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('relatorios-conferencia-valores.spec: sem TEST_PG_URL — PULADA');
jest.setTimeout(90_000);

// Dia FIXO, no relógio de Brasília: o período vai só com a data (o dia inteiro, qualquer que seja o fim do período).
const DIA = '2026-09-15';
const br = (relogio: string) => `${DIA} ${relogio}-03`;

descrever('Conferência de valores pela rota, com o Postgres', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool) as any;
  const servico = new RelatoriosService(db, { custoEfetivoMapa: async () => ({}) } as any);
  const rota = new RelatoriosController(servico);
  const empresas: string[] = [];
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  let t: string, A: string, B: string;
  const semValores = () => ({ tenantId: t, categoria: 'gerente', permissoes: { relatorios_vendas: true } }) as any;
  const comValores = () => ({ tenantId: t, categoria: 'presidente', permissoes: { relatorios_vendas: true, ver_financeiro: true } }) as any;

  async function pedido(unidade: string, canal: string, campos: Record<string, any>) {
    const c = { status: 'concluido', tipo: 'entrega', total: 0, ...campos };
    const cols = Object.keys(c);
    const vals = Object.values(c).map((v) => (v && typeof v === 'object' ? JSON.stringify(v) : v));
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, criado_em, ${cols.join(', ')})
       values ($1, $2, $3, $4::timestamptz, ${cols.map((_, i) => `$${i + 5}`).join(', ')})`,
      [t, unidade, canal, br('12:00:00'), ...vals],
    );
  }

  beforeAll(async () => {
    [{ id: t }] = await q(`insert into empresa (nome) values ('Conferência de valores — teste') returning id`);
    empresas.push(t);
    A = (await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A de teste') returning id`, [t]))[0].id;
    B = (await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B de teste') returning id`, [t]))[0].id;

    // Loja A — cardápio: R$ 100 de produto, R$ 10 de desconto da loja, R$ 8 de entrega da loja, R$ 5 de serviço e R$ 2 de
    // gorjeta. Faturamento = 100 − 10 + 8 + 5 = 103; o cliente pagou 105.
    await pedido(A, 'cardapio', {
      valor_bruto: 100, total: 105, valor_pago_cliente: 105, taxa_entrega: 8, taxa_entrega_dono: 'loja',
      descontos: [{ valor: 10, quemBanca: 'loja', alvo: 'ITEM' }],
      taxas_extras_detalhe: [{ tipo: 'SERVICO_LOJA', valor: 5, rotulo: 'Taxa de serviço' }, { tipo: 'TIP', valor: 2, rotulo: 'Gorjeta' }],
    });
    // Loja A — iFood: R$ 50 de produto, R$ 4 de desconto bancado pelo iFood, R$ 6 de entrega do iFood, R$ 0,99 da taxa da
    // plataforma. Faturamento = 50; o cliente pagou 52,99.
    await pedido(A, 'ifood', {
      status: 'confirmado', valor_bruto: 50, total: 52.99, valor_pago_cliente: 52.99, desconto_marketplace: 4,
      taxa_entrega: 6, taxa_entrega_dono: 'marketplace',
      descontos: [{ valor: 4, quemBanca: 'marketplace', alvo: 'ITEM' }],
      taxas_extras_detalhe: [{ tipo: 'RESTAURANT_SERVICE_FEE', valor: 0.99, rotulo: 'Taxa de serviço do iFood', dono: 'plataforma' }],
    });
    // Loja A — iFood: R$ 30, sem desconto nem taxa. Faturamento = 30.
    await pedido(A, 'ifood', { valor_bruto: 30, total: 30, valor_pago_cliente: 30 });
    // Loja A — pedido antigo sem o detalhe por origem (entra na cobertura, não nas linhas).
    await pedido(A, 'cardapio', { total: 20 });
    // Loja B — não é da loja A.
    await pedido(B, 'cardapio', { valor_bruto: 999, total: 999, valor_pago_cliente: 999 });
  });

  afterAll(async () => {
    for (const tab of ['pedido_externo', 'unidade']) await pool.query(`delete from ${tab} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
    await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    await pool.end();
  });

  it('sem "Ver valores em R$": só as quantidades — nenhum campo em R$ na resposta, em chave nenhuma', async () => {
    const r: any = await rota.conferenciaValores(semValores(), A, DIA, DIA);
    expect(r.verFinanceiro).toBe(false);
    // Nenhum número fora das contagens (a prova não depende de saber o nome de cada campo de dinheiro).
    expect(numeros(r).filter((x) => !QUANTIDADES.has(x.chave))).toEqual([]);
    // As quantidades seguem — e a ordem é pela quantidade (iFood: 2 pedidos; cardápio: 1), não pelo valor.
    expect(r.porCanal.map((c: any) => [c.canal, c.pedidos])).toEqual([['ifood', 2], ['cardapio', 1]]);
    for (const c of r.porCanal)
      for (const k of ['venda_bruta', 'desconto_loja', 'desconto_loja_frete', 'desconto_marketplace', 'taxa_entrega_loja', 'taxa_entrega_terceiro', 'taxas_servico', 'gorjeta', 'faturamento', 'cliente_pagou'])
        expect([c.canal, k, c[k]]).toEqual([c.canal, k, null]);
    expect(r.total).toEqual({
      pedidos: 3, vendaBruta: null, descontoLoja: null, descontoLojaFrete: null, descontoMarketplace: null, taxaEntregaLoja: null,
      taxaEntregaTerceiro: null, taxasServico: null, gorjeta: null, faturamento: null, clientePagou: null,
    });
    expect(r.cobertura).toEqual({ pedidos: 4, detalhados: 3, pct: 75 }); // os 4 da Loja A; o da B não entra
    expect(r.taxasPorTipo.map((x: any) => [x.tipo, x.ocorrencias, x.valor, x.ehGorjeta, x.ehDaPlataforma]).sort()).toEqual(
      [['RESTAURANT_SERVICE_FEE', 1, null, false, true], ['SERVICO_LOJA', 1, null, false, false], ['TIP', 1, null, true, false]].sort(),
    );
  });

  it('com "Ver valores em R$": os valores pela conta oficial (`common/faturamento.ts`), os mesmos do faturamento do delivery', async () => {
    const r: any = await rota.conferenciaValores(comValores(), A, DIA, DIA);
    expect(r.verFinanceiro).toBe(true);
    expect(r.porCanal.map((c: any) => [c.canal, c.pedidos, c.venda_bruta, c.faturamento])).toEqual([
      ['cardapio', 1, 100, 103],
      ['ifood', 2, 80, 80],
    ]);
    expect(r.total).toEqual({
      pedidos: 3, vendaBruta: 180, descontoLoja: 10, descontoLojaFrete: 0, descontoMarketplace: 4, taxaEntregaLoja: 8,
      taxaEntregaTerceiro: 6, taxasServico: 5, gorjeta: 2, faturamento: 183, clientePagou: 187.99,
    });
    // O faturamento do delivery (a outra rota com a mesma definição) soma também o pedido sem detalhe pelo `total` (R$ 20).
    const fd: any = await servico.faturamentoDelivery(t, DIA, DIA, A);
    expect(fd.total).toBe(183 + 20);
    expect(fd.detalhados).toBe(r.cobertura.detalhados);
    expect(r.taxasPorTipo.find((x: any) => x.tipo === 'RESTAURANT_SERVICE_FEE').valor).toBe(0.99);
  });
});
