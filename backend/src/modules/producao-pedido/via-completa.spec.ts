import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { and, eq } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { FiscalService } from '../fiscal/fiscal.service';
import { VendasService } from '../vendas/vendas.service';
import { DeliveryService } from '../delivery/delivery.service';
import { ProducaoPedidoService, TITULO_OUTROS_ITENS } from './producao-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS VIAS DO PEDIDO (pedido do dono, 22–23/10/2026), no servidor da loja e contra o Postgres real:
//  • a via do caixa do pedido de canal é a VIA DO DELIVERY — nome, endereço, nº do pedido, total com a taxa e o
//    desconto, troco — e não a do balcão ("Venda balcao", total só dos itens);
//  • a VIA DE PRODUÇÃO COMPLETA (o pedido inteiro numa via, com a identificação e sem valores) sai nas impressoras
//    marcadas no modelo de produção;
//  • a impressora que recebe a completa não recebe a direcionada; sem impressora marcada, nada muda;
//  • a mesma via na venda que desce da nuvem (materializarProducaoLocal) e na reimpressão.
// E o pedido do dono de 24/12/2026: "via de produção nao pode ser impresso em via de caixa, impressora que imprime via de caixa nao
// recebe via de produção" — a impressora do caixa (sem "Faz produção") marcada no modelo não recebe a via de produção quando a loja
// tem uma de produção (a loja sem nenhuma continua imprimindo nela) —, e "como pedidos nao tem numeros iguais nao tem logica ter dois
// numeros": a senha do delivery é o número do pedido e cada via o mostra UMA vez.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('via-completa.spec: sem TEST_PG_URL — PULADO');

descrever('as vias do pedido: via do delivery e via de produção completa (Postgres real)', () => {
  jest.setTimeout(120_000);
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
  const beneficio = new Proxy({}, { get: () => async () => undefined }) as any;
  const delivery = new DeliveryService(db, vendas, producao, beneficio, beneficio, eventos, { flashPedidos: () => undefined } as any);
  const env0 = { EDGE_MODE: process.env.EDGE_MODE, CLOUD_API: process.env.CLOUD_API, SYNC_TOKEN: process.env.SYNC_TOKEN };
  const empresas: string[] = [];
  const pedidos: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const um = async (s: string, p: any[] = []) => (await q(s, p))[0].id as string;
  const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const semNbsp = (s: string) => String(s).replace(/\u00a0/g, ' ');

  beforeAll(() => {
    process.env.EDGE_MODE = 'true'; // o servidor da loja aceita e imprime
    delete process.env.CLOUD_API;
    delete process.env.SYNC_TOKEN;
  });
  afterAll(async () => {
    for (const [k, v] of Object.entries(env0)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (pedidos.length) await pool.query('delete from impressao_edge_feito where comanda_id = any($1::uuid[])', [pedidos]).catch(() => {});
    if (empresas.length) {
      for (const t of [
        'pedido_envio', 'pedido_notificacao', 'impressao_job', 'producao_pedido_item', 'producao_pedido', 'pedido_externo',
        'lancamento_caixa', 'comanda_item_complemento', 'comanda_item', 'comanda', 'senha_contador', 'delivery_config',
        'produto_combo_item', 'produto', 'equipamento', 'setor', 'unidade',
      ])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  }, 120_000);

  // A loja do teste do dono: a "Caixa delivery" (cupom, SEM "Faz produção"), uma impressora de cozinha que atende o setor do
  // lanche e a do despacho (produção, sem setor — a que recebe a via completa).
  async function loja(cupomPerfis: any) {
    const t = await um(`insert into empresa (nome) values ('teste vias do pedido') returning id`);
    empresas.push(t);
    const u = await um(`insert into unidade (tenant_id, nome) values ($1,'Loja') returning id`, [t]);
    const coz = await um(`insert into setor (tenant_id, unidade_id, nome) values ($1,$2,'Chapa') returning id`, [t, u]);
    const impressora = (nome: string, extra: string, v: any[]) =>
      um(
        `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo, conexao, host, porta, ${extra})
         values ($1,$2,'impressora',$3,$4,true,'rede',$5,9100${v.map((_, i) => `,$${i + 6}`).join('')}) returning id`,
        [t, u, nome, 'tok-' + randomUUID(), '10.0.0.' + Math.floor(Math.random() * 200 + 10), ...v],
      );
    const caixa = await impressora('Caixa delivery', 'faz_cupom', [true]);
    const cozinha = await impressora('Cozinha', 'faz_producao, setores_atendidos', [true, JSON.stringify([coz])]);
    const despacho = await impressora('Despacho', 'faz_producao', [true]);
    const produto = (codigo: string, nome: string, vai: boolean, setor: string | null, tipo = 'simples') =>
      um(
        `insert into produto (tenant_id, codigo, nome, preco_venda, vai_para_producao, setor_producao_id, tipo) values ($1,$2,$3,'10',$4,$5,$6) returning id`,
        [t, codigo, nome, vai, setor, tipo],
      );
    const burger = await produto('XB1', 'Burger Fictício', true, coz);
    const refri = await produto('RF1', 'Refri Fictício', false, null);
    const batata = await produto('BT1', 'Batata Fictícia', true, null);
    const combo = await produto('CB1', 'Combo Fictício', true, null, 'combo');
    const molho = await produto('MO1', 'Molho Fictício', false, null);
    await q(`insert into produto_combo_item (tenant_id, combo_produto_id, componente_produto_id, quantidade) values ($1,$2,$3,1),($1,$2,$4,1)`, [t, combo, batata, refri]);
    // Componente retirado do combo (mig 242): não sai na via.
    await q(`insert into produto_combo_item (tenant_id, combo_produto_id, componente_produto_id, quantidade, deleted_at) values ($1,$2,$3,1,now())`, [t, combo, molho]);
    const perfis = typeof cupomPerfis === 'function' ? cupomPerfis({ caixa, cozinha, despacho }) : cupomPerfis;
    await q(`insert into delivery_config (tenant_id, cupom_perfis, cupom_layout) values ($1,$2::jsonb,$3::jsonb)`, [
      t,
      JSON.stringify(perfis),
      JSON.stringify({ cabecalho: 'Loja Fictícia', rodape: 'Obrigado pela preferência' }),
    ]);
    return { t, u, caixa, cozinha, despacho };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;

  // Pedido do cardápio, entrega, dinheiro com troco para R$ 100: itens 2×10 + 10 + 2×5 = 40, taxa 6, desconto 2 → 44.
  // `esperarVia = false`: a via do caixa não vai sair (a retirada "na entrega"); espera só o tempo de a saída de depois do aceite
  // terminar, para conferir que nada saiu.
  async function aceitar(l: Loja, tipo: 'entrega' | 'retirada' = 'entrega', esperarVia = true) {
    const [p] = await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, display_id, numero, cliente_nome, cliente_telefone, tipo,
         endereco, endereco_rua, endereco_numero, endereco_bairro, endereco_referencia, status, itens, total, valor_pago_cliente,
         taxa_entrega, desconto, troco_para, forma_pagamento, pagamentos)
       values ($1,$2,'cardapio',$3,'12',284,'Cliente Fictício','(00) 0000-0000',$4,
         'Rua Fictícia, 10 - Centro','Rua Fictícia','10','Centro','portão azul','novo',
         '[{"codigo":"XB1","descricao":"Burger Fictício","quantidade":2,"precoUnitario":10,"observacao":"bem passado"},
           {"codigo":"RF1","descricao":"Refri Fictício","quantidade":1,"precoUnitario":10},
           {"codigo":"CB1","descricao":"Combo Fictício","quantidade":2,"precoUnitario":5}]'::jsonb,
         44, 44, 6, 2, 100, 'dinheiro', '[{"rotulo":"Dinheiro","valor":44,"prepago":false,"troco":100}]'::jsonb)
       returning id`,
      [l.t, l.u, randomUUID(), tipo],
    );
    pedidos.push(p.id);
    await delivery.aceitar(l.t, null, p.id);
    const comanda = (await q('select comanda_id from pedido_externo where id = $1', [p.id]))[0].comanda_id as string;
    // A via do caixa sai logo depois do aceite (sem segurar a resposta): espera o trabalho aparecer.
    if (esperarVia) for (let i = 0; i < 50 && !(await jobs(comanda, 'cliente')).length; i++) await espera(100);
    else await espera(600);
    return { pedido: p.id as string, comanda };
  }
  const jobs = async (comanda: string, via: string) =>
    (await q(`select equipamento_id as eq, conteudo from impressao_job where comanda_id = $1 and via = $2 order by criado_em, id`, [comanda, via])).map(
      (j: any) => ({ eq: j.eq as string, linhas: semNbsp(j.conteudo).split('\n') }),
    );
  // As linhas com o número do pedido (284): a senha do delivery é ele, e cada via o mostra uma vez só (24/12/2026).
  const comONumero = (linhas: string[]) => linhas.filter((x) => /\b284\b/.test(x));

  it('o teste da loja: a via do delivery com os dados do pedido e a via de produção completa na impressora de produção marcada', async () => {
    const l = await loja(({ despacho }: any) => ({ producao_delivery: { impressoras: [despacho] } }));
    const { comanda } = await aceitar(l);
    // A senha do delivery é o número do pedido (24/12/2026), não um contador à parte.
    expect((await q(`select senha, senha_prefixo from comanda where id = $1`, [comanda]))[0]).toEqual({ senha: 284, senha_prefixo: 'D' });

    const [via] = await jobs(comanda, 'cliente');
    expect(via.eq).toBe(l.caixa);
    const texto = via.linhas.join('\n');
    for (const t of ['@CB Loja Fictícia', '@CB DELIVERY', '@CBD Regem 12', '@BD Cliente Fictício', '@BSD Rua Fictícia, 10', '@BSD Ref: portão azul',
      '@BD TOTAL: R$ 44,00', '@CB COBRAR R$ 44,00', '@B Troco para R$ 100,00', '@B LEVAR TROCO: R$ 56,00', 'Entrega: R$ 6,00', '@C Obrigado pela preferência'])
      expect(via.linhas).toContain(t);
    // Dono, 16/11/2026: a senha no alto, por extenso, e o canal com o nº do pedido nele logo abaixo (só ali). Dono, 24/12/2026: a
    // senha É o número do pedido — o "PEDIDO #284" do modelo não sai de novo (a senha e ele têm o mesmo tamanho: fica o primeiro).
    expect(via.linhas[0]).toBe('@CBD 284 - DELIVERY');
    expect(via.linhas[1]).toBe('@CBD Regem 12');
    expect(comONumero(via.linhas)).toEqual(['@CBD 284 - DELIVERY']);
    expect(via.linhas.filter((x: string) => /Regem 12/.test(x))).toHaveLength(1);
    expect(texto).not.toMatch(/Venda balcao/i);

    const prod = await jobs(comanda, 'producao');
    const completa = prod.find((j) => j.eq === l.despacho)!;
    expect(completa).toBeTruthy();
    const c = completa.linhas.join('\n');
    expect(completa.linhas).toEqual(
      // Os componentes do combo multiplicados pela quantidade do item (2 combos = 2 batatas).
      // 16/11/2026: o padrão da produção dois passos maior (até o Grande) e adicionais e observação em caixa alta.
      expect.arrayContaining(['@CBD DELIVERY', '@CBD PEDIDO #284', '@CD Regem 12', '@CBD Cliente Fictício', '@BD 2x Burger Fictício', '@BD    OBS: BEM PASSADO',
        '@BD 2x Combo Fictício', '@BD    - 2X BATATA FICTÍCIA', '@BD    - 2X REFRI FICTÍCIO', `@S ${TITULO_OUTROS_ITENS}`, '@S 1x Refri Fictício']),
    );
    // O número do PAINEL (284) grande no alto, não o da cozinha (outro contador); a senha pequena, que era o mesmo número, não sai.
    expect(completa.linhas.slice(0, 2)).toEqual(['@CBD PEDIDO #284', '@CD Regem 12']);
    expect(comONumero(completa.linhas)).toEqual(['@CBD PEDIDO #284']);
    expect(c).not.toMatch(/\d+ - DELIVERY/);
    expect(c).not.toMatch(/SENHA/);
    // Só o que importa: sem valores, endereço, pagamento, cabeçalho e rodapé.
    expect(c).not.toMatch(/R\$|Rua Fictícia|Dinheiro|Troco|Loja Fictícia|Obrigado/);
    expect(c).not.toContain('Molho Fictício'); // retirado do combo
    // A cozinha segue com a via direcionada (o lanche do setor dela), como sempre.
    const coz = prod.find((j) => j.eq === l.cozinha)!;
    expect(coz.linhas.join('\n')).toContain('2x Burger Fictício');
    expect(coz.linhas.join('\n')).not.toContain(TITULO_OUTROS_ITENS);
    expect(prod).toHaveLength(2);
    expect(prod.map((j) => j.eq)).not.toContain(l.caixa); // a do caixa nunca recebe a de produção
  });

  it('a impressora do caixa marcada no modelo de produção não recebe a via de produção; a loja sem nenhuma de produção continua nela', async () => {
    // O caso da loja (24/12/2026): a "Caixa delivery" marcada no "Produção — delivery". A via completa não sai nela.
    const l = await loja(({ caixa }: any) => ({ producao_delivery: { impressoras: [caixa] } }));
    const { comanda } = await aceitar(l);
    expect((await jobs(comanda, 'producao')).map((j) => j.eq)).toEqual([l.cozinha]); // só a direcionada da cozinha
    expect((await jobs(comanda, 'cliente')).map((j) => j.eq)).toEqual([l.caixa]); // a via do caixa segue nela

    // A loja que só tem a impressora do caixa (nenhuma de produção): a via de produção sai nela, como sempre — nunca fica sem papel.
    const so = await loja(({ caixa }: any) => ({ producao_delivery: { impressoras: [caixa] } }));
    await q(`update equipamento set faz_producao = false where id = any($1::uuid[])`, [[so.cozinha, so.despacho]]);
    const v = await aceitar(so);
    const prod = await jobs(v.comanda, 'producao');
    expect(prod.map((j) => j.eq)).toEqual([so.caixa]);
    expect(prod[0].linhas).toEqual(expect.arrayContaining(['@CBD PEDIDO #284', '@BD 2x Burger Fictício']));
  });

  it('a impressora da via completa não recebe também a direcionada (o mesmo pedido duas vezes)', async () => {
    const l = await loja(({ cozinha }: any) => ({ producao_delivery: { impressoras: [cozinha] } }));
    const { comanda } = await aceitar(l);
    const prod = await jobs(comanda, 'producao');
    expect(prod.map((j) => j.eq)).toEqual([l.cozinha]);
    expect(prod[0].linhas).toEqual(expect.arrayContaining(['@BD 2x Burger Fictício', '@BD 2x Combo Fictício', '@S 1x Refri Fictício']));
  });

  it('sem impressora marcada no modelo de produção: nada muda — só a via direcionada', async () => {
    const l = await loja({});
    const { comanda } = await aceitar(l);
    const prod = await jobs(comanda, 'producao');
    expect(prod.map((j) => j.eq)).toEqual([l.cozinha]);
    expect(prod[0].linhas.join('\n')).not.toContain('Combo Fictício'); // o combo sem setor não tem impressora
    // A via sem perfil (loja que nunca editou) diz DELIVERY no lugar de "BALCAO" e traz o canal e o nome; o número do painel em
    // destaque e o do canal logo abaixo (dono, 28/10/2026). A senha pequena do fim do cabeçalho era o mesmo número: não sai mais
    // (dono, 24/12/2026).
    expect(prod[0].linhas.slice(0, 6)).toEqual(['*** PRODUCAO ***', '@CBD PEDIDO #284', '@C Regem 12', '@B DELIVERY', '@B Cliente Fictício', '--------------------------------']);
    expect(comONumero(prod[0].linhas)).toEqual(['@CBD PEDIDO #284']);
    expect(prod[0].linhas.join('\n')).not.toMatch(/>>> SENHA|DELIVERY · #|\d+ - DELIVERY/); // nem a senha grande, nem o nº da cozinha
    expect(prod[0].linhas.join('\n')).not.toContain('BALCAO');
    // A impressora marcada que saiu de uso também não conta.
    const l2 = await loja(({ despacho }: any) => ({ producao_delivery: { impressoras: [despacho, randomUUID()] } }));
    await q(`update equipamento set ativo = false where id = $1`, [l2.despacho]);
    const v2 = await aceitar(l2);
    expect((await jobs(v2.comanda, 'producao')).map((j) => j.eq)).toEqual([l2.cozinha]);
  });

  it('a via do delivery sai na impressora marcada no perfil "Cliente — delivery" (sem regra do documento)', async () => {
    const l = await loja(({ cozinha }: any) => ({ entregador: { impressoras: [cozinha] } }));
    const { comanda } = await aceitar(l);
    expect((await jobs(comanda, 'cliente')).map((j) => j.eq)).toEqual([l.cozinha]);
  });

  it('retirada pedida no canal: modelo do delivery, "RETIRADA", sem endereço', async () => {
    const l = await loja(({ despacho }: any) => ({ producao_delivery: { impressoras: [despacho] } }));
    const { comanda } = await aceitar(l, 'retirada');
    const via = (await jobs(comanda, 'cliente'))[0].linhas;
    expect(via).toContain('@CB RETIRADA');
    expect(via.join('\n')).not.toContain('Rua Fictícia');
    const completa = (await jobs(comanda, 'producao')).find((j) => j.eq === l.despacho)!;
    expect(completa.linhas).toContain('@CBD RETIRADA');
  });

  // Pedido do dono (24/12/2026): a retirada "entra no KDS montagem balcão e só vai imprimir depois de pronto e apertado no KDS
  // despacho". Com a via da retirada "na entrega" e um KDS do balcão que imprime ao avançar NUMA impressora, a via COMPLETA de
  // produção não sai na chegada — quem imprime a ficha é o KDS, no pronto (`fichasDaEtapa`). Sem esse KDS, ou com ele sem
  // impressora, sai na chegada, como sempre: o pacote nunca fica sem papel. A direcionada (o lanche da cozinha) não muda. A mesma
  // regra na venda refeita no servidor da loja (ERR-436: quem adia e quem imprime depois decidem pelos mesmos dados).
  it('retirada "na entrega" com o KDS do balcão que imprime: a via completa não sai na chegada; sem o KDS com papel, sai', async () => {
    const l = await loja(({ despacho }: any) => ({ producao_delivery: { impressoras: [despacho] } }));
    const naEntrega = (ligado: boolean) =>
      q(`update delivery_config set impressao_regras = $2::jsonb where tenant_id = $1`, [
        l.t,
        JSON.stringify({ retirada: { mesmasDoDelivery: true, impressoras: [], ...(ligado ? { naEntrega: true } : {}) } }),
      ]);
    await naEntrega(true);
    // O KDS do balcão que imprime no pronto, ainda sem impressora: a via completa sai na chegada (ninguém imprimiria a ficha).
    const kds = await um(
      `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo, imprime_ao_avancar, imprime_no_status) values ($1,$2,'kds','KDS despacho',$3,true,true,'pronto') returning id`,
      [l.t, l.u, 'tok-' + randomUUID()],
    );
    const semPapel = await aceitar(l, 'retirada', false);
    expect((await jobs(semPapel.comanda, 'producao')).map((j) => j.eq).sort()).toEqual([l.despacho, l.cozinha].sort());
    expect(await jobs(semPapel.comanda, 'cliente')).toEqual([]); // a via do caixa espera o PDV que entregar

    // Com a impressora no KDS: só a direcionada; a completa fica para a ficha do KDS no pronto.
    await q(`update equipamento set impressora_destino_id = $2 where id = $1`, [kds, l.cozinha]);
    const comPapel = await aceitar(l, 'retirada', false);
    const prod = await jobs(comPapel.comanda, 'producao');
    expect(prod.map((j) => j.eq)).toEqual([l.cozinha]);
    expect(prod[0].linhas.join('\n')).toContain('2x Burger Fictício');
    expect(prod[0].linhas.join('\n')).not.toContain(TITULO_OUTROS_ITENS); // a direcionada, não a completa
    // A venda refeita no servidor da loja segue a mesma regra.
    await q(`delete from impressao_job where comanda_id = $1`, [comPapel.comanda]);
    expect(await producao.materializarProducaoLocal(l.t, comPapel.comanda)).toBe(1);
    expect((await jobs(comPapel.comanda, 'producao')).map((j) => j.eq)).toEqual([l.cozinha]);

    // Sem "na entrega": a completa volta a sair na chegada; e a entrega nem lê a regra da retirada.
    await naEntrega(false);
    const naChegada = await aceitar(l, 'retirada');
    expect((await jobs(naChegada.comanda, 'producao')).map((j) => j.eq).sort()).toEqual([l.despacho, l.cozinha].sort());
    await naEntrega(true);
    const entrega = await aceitar(l, 'entrega');
    expect((await jobs(entrega.comanda, 'producao')).map((j) => j.eq).sort()).toEqual([l.despacho, l.cozinha].sort());
    expect((await jobs(entrega.comanda, 'cliente')).map((j) => j.eq)).toEqual([l.caixa]);
  });

  // ERR-2021 (pedido do dono, 26/12/2026: "no despacho ao clicar em concluir ou entregue não imprimia a via de produção na cozinha e os
  // colaboradores ficavam perdidos com os sanduíches prontos sem a via"). Com a via adiada até o KDS, o "Pronto" do Painel ou da
  // Retirada e o "Entregar" fechavam o cartão sem ninguém tocar no KDS — e a via nunca saía.
  describe('a via que esperava o KDS, quando o pedido anda por outro caminho (ERR-2021)', () => {
    // A cozinha da loja do dono: a Montagem do balcão (imprime ao avançar, sem impressora escolhida) manda para o Despacho, que imprime
    // no pronto. A via completa da retirada espera por ele.
    async function cozinhaDoBalcao(naEntrega = true) {
      const l = await loja(({ despacho }: any) => ({ producao_delivery: { impressoras: [despacho] } }));
      await q(`update delivery_config set impressao_regras = $2::jsonb where tenant_id = $1`, [
        l.t,
        JSON.stringify({ retirada: { mesmasDoDelivery: true, impressoras: [], ...(naEntrega ? { naEntrega: true } : {}) } }),
      ]);
      const kds = (nome: string, extra: string, v: any[]) =>
        um(
          `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo, imprime_ao_avancar, imprime_no_status, ${extra})
           values ($1,$2,'kds',$3,$4,true,true,'pronto'${v.map((_, i) => `,$${i + 5}`).join('')}) returning id`,
          [l.t, l.u, nome, 'tok-' + randomUUID(), ...v],
        );
      const noDespacho = await kds('KDS despacho', 'escopo, impressora_destino_id', ['despacho', l.despacho]);
      const montagem = await kds('KDS montagem', 'proximo_kds_id', [noDespacho]);
      return { ...l, montagem, noDespacho };
    }
    const doDespacho = async (l: Loja, comanda: string) => (await jobs(comanda, 'producao')).filter((j) => j.eq === l.despacho);
    const cartao = async (comanda: string) =>
      (await q(`select id, status, pronto_em, destino_equipamento_id as destino from producao_pedido where comanda_id = $1 and destino_tipo = 'kds'`, [comanda]))[0];

    it('o "Pronto" do Painel imprime, uma vez, a via que o KDS de despacho ia imprimir', async () => {
      const l = await cozinhaDoBalcao();
      const p = await aceitar(l, 'retirada', false);
      expect(await doDespacho(l, p.comanda)).toEqual([]); // na chegada, ela espera o KDS
      await delivery.avancar(l.t, p.pedido);
      expect((await cartao(p.comanda)).status).toBe('pronto');
      const via = await doDespacho(l, p.comanda);
      expect(via).toHaveLength(1);
      expect(via[0].linhas.join('\n')).toContain('Burger Fictício');
      // Repetir o "Pronto" e entregar depois não imprimem de novo.
      await producao.prontoPeloPedido(l.t, p.comanda);
      await q(`update pedido_externo set pago = true where id = $1`, [p.pedido]);
      await delivery.entregarBalcao(l.t, null, p.pedido, null);
      expect(await producao.viasDoQueSaiuSemPronto([l.t])).toBe(0);
      expect(await doDespacho(l, p.comanda)).toHaveLength(1);
    });

    it('o cartão que já passou da Montagem ao Despacho também: o "Pronto" do Painel imprime a via dele', async () => {
      const l = await cozinhaDoBalcao();
      const p = await aceitar(l, 'retirada', false);
      const c = await cartao(p.comanda);
      await producao.avancar(l.t, null as any, c.id, undefined, l.montagem); // começa na Montagem
      await producao.avancar(l.t, null as any, c.id, undefined, l.montagem); // o "Pronto" dela passa ao Despacho
      expect((await cartao(p.comanda)).destino).toBe(l.noDespacho);
      expect(await doDespacho(l, p.comanda)).toEqual([]);
      await delivery.avancar(l.t, p.pedido);
      expect(await doDespacho(l, p.comanda)).toHaveLength(1);
    });

    it('o "Pronto" tocado no KDS continua imprimindo uma vez só, com o Painel junto', async () => {
      const l = await cozinhaDoBalcao();
      const p = await aceitar(l, 'retirada', false);
      const c = await cartao(p.comanda);
      await producao.avancar(l.t, null as any, c.id, undefined, l.noDespacho);
      await producao.avancar(l.t, null as any, c.id, undefined, l.noDespacho);
      expect((await cartao(p.comanda)).status).toBe('pronto');
      expect(await doDespacho(l, p.comanda)).toHaveLength(1);
      await delivery.avancar(l.t, p.pedido);
      expect(await doDespacho(l, p.comanda)).toHaveLength(1);
    });

    it('"Entregar" no balcão sem ninguém dar o "Pronto": a via sai na entrega, e a volta de um minuto não a repete', async () => {
      const l = await cozinhaDoBalcao();
      const p = await aceitar(l, 'retirada', false);
      await q(`update pedido_externo set pago = true where id = $1`, [p.pedido]);
      await delivery.entregarBalcao(l.t, null, p.pedido, null);
      expect(await cartao(p.comanda)).toMatchObject({ status: 'entregue', pronto_em: null });
      expect(await doDespacho(l, p.comanda)).toHaveLength(1);
      expect(await producao.viasDoQueSaiuSemPronto([l.t])).toBe(0);
      expect(await producao.viaDoQueSaiuSemPronto(l.t, p.comanda)).toBe(0);
      expect(await doDespacho(l, p.comanda)).toHaveLength(1);
    });

    it('o pedido concluído na nuvem (o canal finalizou) fecha o cartão pela sincronização: a volta do servidor da loja imprime a via', async () => {
      const l = await cozinhaDoBalcao();
      const p = await aceitar(l, 'retirada', false);
      await q(`update pedido_externo set status = 'concluido', concluido_em = now() where id = $1`, [p.pedido]);
      expect((await cartao(p.comanda)).status).toBe('entregue'); // o gatilho da mig 330
      expect(await doDespacho(l, p.comanda)).toEqual([]);
      expect(await producao.viasDoQueSaiuSemPronto([l.t])).toBe(1);
      expect(await producao.viasDoQueSaiuSemPronto([l.t])).toBe(0);
      expect(await doDespacho(l, p.comanda)).toHaveLength(1);
      // Fora do servidor da loja (a nuvem), a volta não roda.
      process.env.EDGE_MODE = 'false';
      try {
        expect(await producao.viasDoQueSaiuSemPronto([l.t])).toBe(0);
      } finally {
        process.env.EDGE_MODE = 'true';
      }
    });

    it('a loja em que a via sai na chegada não ganha outra no "Pronto" nem na entrega', async () => {
      const l = await cozinhaDoBalcao(false);
      const p = await aceitar(l, 'retirada');
      expect(await doDespacho(l, p.comanda)).toHaveLength(1);
      await delivery.avancar(l.t, p.pedido);
      const outro = await aceitar(l, 'retirada');
      await q(`update pedido_externo set pago = true where id = $1`, [outro.pedido]);
      await delivery.entregarBalcao(l.t, null, outro.pedido, null);
      expect(await producao.viasDoQueSaiuSemPronto([l.t])).toBe(0);
      expect(await doDespacho(l, p.comanda)).toHaveLength(1);
      expect(await doDespacho(l, outro.comanda)).toHaveLength(1);
    });
  });

  it('a venda que desce da nuvem (servidor da loja) e a reimpressão saem iguais', async () => {
    const l = await loja(({ despacho }: any) => ({ producao_delivery: { impressoras: [despacho] } }));
    const { comanda } = await aceitar(l);
    const antes = await jobs(comanda, 'producao');
    await q(`delete from impressao_job where comanda_id = $1`, [comanda]);
    expect(await producao.materializarProducaoLocal(l.t, comanda)).toBe(2);
    const depois = await jobs(comanda, 'producao');
    // As mesmas linhas (fora a hora da impressão); a ordem dos itens segue a da leitura da venda.
    const linhasDe = (js: any[], id: string) => js.find((j) => j.eq === id).linhas.filter((s: string) => !/\d{2}\/\d{2}\/\d{4}/.test(s)).sort();
    expect(linhasDe(depois, l.despacho)).toEqual(linhasDe(antes, l.despacho));
    expect(linhasDe(depois, l.cozinha)).toEqual(linhasDe(antes, l.cozinha));
    // Impressa depois, pelo servidor da loja: o número do painel vem da venda, não do cartão da cozinha.
    expect(depois.find((j) => j.eq === l.despacho)!.linhas).toContain('@CBD PEDIDO #284');

    const r: any = await vendas.reimprimirViasExterno(l.t, randomUUID(), comanda, null, null, null);
    expect(r.ok).toBe(true);
    const [reimpressa] = await jobs(comanda, 'cliente');
    expect(reimpressa.linhas).toEqual(expect.arrayContaining(['@BD Cliente Fictício', '@B LEVAR TROCO: R$ 56,00', '@CBD 284 - DELIVERY', '@CBD Regem 12']));
    expect(comONumero(reimpressa.linhas)).toEqual(['@CBD 284 - DELIVERY']);
    expect(reimpressa.linhas.join('\n')).not.toMatch(/Venda balcao/i);
  });

  it('balcão: a via completa no modelo do balcão, com o resto da venda em letra pequena', async () => {
    const l = await loja(({ despacho }: any) => ({ producao_balcao: { impressoras: [despacho] } }));
    const cmd = await um(`insert into comanda (tenant_id, unidade_id, status, senha, senha_prefixo, cliente) values ($1,$2,'fechada',7,'B','Ana') returning id`, [l.t, l.u]);
    const [burger] = await db
      .select()
      .from(schema.produto)
      .where(and(eq(schema.produto.tenantId, l.t), eq(schema.produto.codigo, 'XB1')));
    await db.transaction((tx: any) =>
      producao.criarPedidos(
        tx,
        { tenantId: l.t, unidadeId: l.u, comandaId: cmd, origem: 'balcao', senha: 7, senhaPrefixo: 'B', cliente: 'Ana' },
        [{ produto: burger, descricao: 'Burger Fictício', quantidade: 1 }],
        [{ quantidade: 1, descricao: 'Refri Fictício' }],
      ),
    );
    const prodJobs = await jobs(cmd, 'producao');
    const completa = prodJobs.find((j) => j.eq === l.despacho)!;
    expect(completa.linhas).toEqual(expect.arrayContaining(['@CBD SENHA 7 - BALCÃO', '@CBD BALCAO', '@CBD Ana', '@BD 1x Burger Fictício', '@S 1x Refri Fictício']));
    expect(completa.linhas.join('\n')).not.toMatch(/DELIVERY|RETIRADA|R\$/);
    expect(prodJobs.map((j) => j.eq)).not.toContain(l.caixa);
  });
});
