import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
import { DeliveryService } from './delivery.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// COMPROVANTE DO CANCELAMENTO e QUEM LIBERA (pedidos do dono, 22–23/10/2026), no servidor da loja, contra o Postgres:
//  • cancelar pedido de canal (painel do Delivery) imprime o comprovante — pedido, horário, motivo, quem cancelou, quem
//    liberou e perda × reaproveitados — na impressora do PC que cancelou; as impressoras do perfil mandam se marcadas;
//  • a senha da SUPERVISÃO libera (além de presidente e gerente); a da execução e a errada, não;
//  • reabrir pedido registra na auditoria quem liberou;
//  • cancelar venda do balcão imprime o mesmo comprovante, com quem liberou (o gestor, ou o caixa com cancelamento livre).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('comprovante-cancelamento.spec: sem TEST_PG_URL — PULADO');

const SENHA = { gerente: 'Senha-Gerente-1', supervisao: 'Senha-Supervisao-1', execucao: 'Senha-Atendente-1' };

descrever('comprovante do cancelamento e quem libera (Postgres real)', () => {
  jest.setTimeout(120_000);
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const auditado: any[] = [];
  const auditoria = { registrar: async (e: any) => void auditado.push(e) } as any;
  const eventos = { emit: () => true } as any;
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
  const beneficio = new Proxy({}, { get: () => async () => undefined }) as any;
  const delivery = new DeliveryService(
    db, vendas, producao, beneficio, beneficio, eventos, { flashPedidos: () => undefined } as any,
    undefined, undefined, undefined, undefined, undefined, auditoria,
  );
  const env0 = { EDGE_MODE: process.env.EDGE_MODE, CLOUD_API: process.env.CLOUD_API, SYNC_TOKEN: process.env.SYNC_TOKEN };
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const um = async (s: string, p: any[] = []) => (await q(s, p))[0].id as string;
  const semNbsp = (s: string) => String(s).replace(/ /g, ' ');
  let display = 700;

  beforeAll(() => {
    process.env.EDGE_MODE = 'true'; // o servidor da loja aceita, cancela e imprime
    delete process.env.CLOUD_API;
    delete process.env.SYNC_TOKEN;
  });
  afterAll(async () => {
    for (const [k, v] of Object.entries(env0)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (empresas.length) {
      for (const t of [
        'pedido_envio', 'pedido_notificacao', 'impressao_job', 'producao_pedido_item', 'producao_pedido', 'pedido_externo',
        'lancamento_caixa', 'caixa_sessao', 'movimento_estoque', 'comanda_item', 'comanda', 'senha_contador', 'entitlement',
        'delivery_config', 'produto', 'colaborador', 'funcao', 'equipamento', 'unidade',
      ])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  }, 120_000);
  beforeEach(() => {
    auditado.length = 0;
  });

  // A loja: duas impressoras de cupom, o PC do delivery (terminal) ligado à primeira, e quem pode (ou não) liberar.
  async function loja(cupomPerfis: any = {}) {
    const t = await um(`insert into empresa (nome) values ('teste comprovante de cancelamento') returning id`);
    empresas.push(t);
    const u = await um(`insert into unidade (tenant_id, nome) values ($1,'Loja') returning id`, [t]);
    const impressora = (nome: string) =>
      um(
        `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo, conexao, host, porta, faz_cupom)
         values ($1,$2,'impressora',$3,$4,true,'rede','10.0.0.20',9100,true) returning id`,
        [t, u, nome, 'tok-' + randomUUID()],
      );
    const caixaDelivery = await impressora('Caixa delivery');
    const caixaBalcao = await impressora('Caixa balcão');
    const pdv = await um(
      `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo, impressora_padrao_id)
       values ($1,$2,'pdv','Pdv delivery',$3,true,$4) returning id`,
      [t, u, 'tok-' + randomUUID(), caixaDelivery],
    );
    await q(`insert into produto (tenant_id, codigo, nome, preco_venda, vai_para_producao) values ($1,'XT1','Lanche de teste','20.00',false)`, [t]);
    const pessoa = async (nome: string, categoria: string, senha: string) => {
      const f = await um(`insert into funcao (tenant_id, nome, categoria) values ($1,$2,$3) returning id`, [t, nome, categoria]);
      return um(`insert into colaborador (tenant_id, nome, funcao_id, senha_hash) values ($1,$2,$3,$4) returning id`, [t, nome, f, await bcrypt.hash(senha, 4)]);
    };
    const gerente = await pessoa('Gerente Teste', 'gerente', SENHA.gerente);
    const supervisora = await pessoa('Supervisora Teste', 'supervisao', SENHA.supervisao);
    const atendente = await pessoa('Atendente Teste', 'execucao', SENHA.execucao);
    await q(`insert into delivery_config (tenant_id, cupom_perfis) values ($1,$2::jsonb)`, [
      t,
      JSON.stringify(typeof cupomPerfis === 'function' ? cupomPerfis({ caixaDelivery, caixaBalcao }) : cupomPerfis),
    ]);
    return { t, u, caixaDelivery, caixaBalcao, pdv, gerente, supervisora, atendente };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;

  async function aceito(l: Loja, tipo: 'entrega' | 'retirada' = 'entrega', canal = 'ifood', codigo?: string) {
    display++;
    const [p] = await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, display_id, numero, cliente_nome, tipo, itens, total,
         forma_pagamento, status, pago)
       values ($1,$2,$6,$3,$4,42,'Cliente de teste',$5,
         '[{"codigo":"XT1","descricao":"Lanche de teste","quantidade":1,"precoUnitario":20}]'::jsonb,'20.00','online','novo',true)
       returning id`,
      [l.t, l.u, randomUUID(), codigo ?? String(display), tipo, canal],
    );
    await delivery.aceitar(l.t, l.atendente, p.id);
    return p.id as string;
  }
  const comprovantes = async (l: Loja) =>
    (await q(`select equipamento_id as eq, conteudo from impressao_job where tenant_id = $1 and via = 'caixa' order by criado_em, id`, [l.t])).map(
      (j: any) => ({ eq: j.eq as string, linhas: semNbsp(j.conteudo).split('\n') }),
    );

  it('cancelar pedido de canal: o comprovante sai no PC que cancelou, com tudo o que o dono pediu', async () => {
    const l = await loja();
    const id = await aceito(l);
    const r: any = await delivery.cancelar(l.t, l.atendente, 'execucao', id, 'Cliente desistiu', SENHA.supervisao, false, l.pdv);
    expect(r.status).toBe('cancelado');
    // `equipamentos` (IMP-R1-31, rodada 3): a via devolve também o id das impressoras onde saiu — a via do pedido alterado usa
    // para mandar ao caixa e ao entregador na MESMA gravação.
    expect(r.comprovante).toEqual({ enfileirados: 1, aviso: null, impressoras: ['Caixa delivery'], equipamentos: [l.caixaDelivery] });
    const [c] = await comprovantes(l);
    expect(c.eq).toBe(l.caixaDelivery);
    expect(c.linhas).toEqual(
      expect.arrayContaining([
        '@CBD CANCELAMENTO',
        `@CB iFood ${display}`, // o número no canal sem "#"; o "#" é do número do painel (dono, 28/10/2026)
        '@B Motivo: Cliente desistiu',
        'Atendente: Atendente Teste',
        '@B Autorizado por: Supervisora Teste', // a supervisão também libera (dono, 23/10/2026)
        '@B Insumos: PERDA (saem do estoque)',
      ]),
    );
    // A senha do delivery É o número do pedido (dono, 24/12/2026: "nao tem logica ter dois numeros"): o 42 sai uma vez, na senha
    // em destaque — o "PEDIDO #42" menor, que repetia o mesmo número, não sai.
    // (A linha da data e da hora fica de fora: "16:42:05" também tem um 42.)
    expect(c.linhas.filter((s) => /\b42\b/.test(s) && !/\d{2}:\d{2}/.test(s))).toEqual(['@CB 42 - DELIVERY']);
    expect(c.linhas.some((s) => /^\d{2}\/\d{2}\/\d{4}, \d{2}:\d{2}:\d{2}$/.test(s))).toBe(true);
    expect((await q(`select motivo_cancelamento from pedido_externo where id = $1`, [id]))[0].motivo_cancelamento).toBe(
      'Cliente desistiu (autorizado por Supervisora Teste)',
    );
  });

  // 25/12/2026 (pedido do dono de 24/12: "nao tem logica ter dois numeros"): o código do pedido do cardápio É o número do pedido. O
  // cartão da cozinha guarda só o código que é de OUTRO sistema, e o comprovante diz "Regem", com o 42 uma vez só.
  it('pedido do cardápio: um número só no cartão da cozinha, na via de produção e no comprovante; o de antes e o de fora, com o código', async () => {
    const doCanal = async (canal: string, codigo: string) => {
      const l = await loja();
      await q(`update produto set vai_para_producao = true where tenant_id = $1`, [l.t]);
      await q(`update equipamento set faz_producao = true, padrao = true where id = $1`, [l.caixaBalcao]); // a da cozinha
      const id = await aceito(l, 'entrega', canal, codigo);
      const [cartao] = await q(`select plataforma, senha_plataforma as codigo, senha from producao_pedido where tenant_id = $1`, [l.t]);
      const [via] = await q(`select conteudo from impressao_job where tenant_id = $1 and via = 'producao' order by criado_em limit 1`, [l.t]);
      await delivery.cancelar(l.t, l.atendente, 'execucao', id, 'x', SENHA.gerente, true, l.pdv);
      const [c] = await comprovantes(l);
      const doCanalNoPapel = (linhas: string[]) => linhas.map((s) => s.replace(/^@\S+ /, '')).filter((s) => /^(Regem|iFood)/.test(s));
      return { cartao, via: doCanalNoPapel(semNbsp(via.conteudo).split('\n')), comprovante: doCanalNoPapel(c.linhas), linhas: c.linhas };
    };
    const novo = await doCanal('cardapio', '42');
    expect(novo.cartao).toEqual({ plataforma: 'Cardápio', codigo: null, senha: 42 });
    expect({ via: novo.via, comprovante: novo.comprovante }).toEqual({ via: ['Regem'], comprovante: ['Regem'] });
    expect(novo.linhas.filter((s) => /\b42\b/.test(s) && !/\d{2}:\d{2}/.test(s))).toEqual(['@CB 42 - DELIVERY']);
    // O pedido de antes: o cliente recebeu o 252, e é por ele que se acha.
    const antigo = await doCanal('cardapio', '252');
    expect({ codigo: antigo.cartao.codigo, via: antigo.via, comprovante: antigo.comprovante }).toEqual({ codigo: '252', via: ['Regem 252'], comprovante: ['Regem 252'] });
    const deFora = await doCanal('ifood', '6214');
    expect({ codigo: deFora.cartao.codigo, via: deFora.via, comprovante: deFora.comprovante }).toEqual({ codigo: '6214', via: ['iFood 6214'], comprovante: ['iFood 6214'] });
  });

  it('quem libera: presidente, gerente e supervisão com acesso; a execução e a senha errada, não', async () => {
    const l = await loja();
    const id = await aceito(l);
    for (const senha of ['errada', SENHA.execucao])
      await expect(delivery.cancelar(l.t, l.atendente, 'execucao', id, 'x', senha, true, l.pdv)).rejects.toThrow(/Senha de gestor inválida/);
    // A supervisora que saiu não libera mais.
    await q(`update colaborador set deleted_at = now() where id = $1`, [l.supervisora]);
    await expect(delivery.cancelar(l.t, l.atendente, 'execucao', id, 'x', SENHA.supervisao, true, l.pdv)).rejects.toThrow(/Senha de gestor inválida/);
    expect(await comprovantes(l)).toEqual([]); // nada cancelado, nada impresso
    const r: any = await delivery.cancelar(l.t, l.atendente, 'execucao', id, 'Engano', SENHA.gerente, true, l.pdv);
    expect(r.comprovante.enfileirados).toBe(1);
    expect((await comprovantes(l))[0].linhas).toEqual(
      expect.arrayContaining(['@B Autorizado por: Gerente Teste', '@B Insumos: REAPROVEITADOS (voltam ao estoque)']),
    );
  });

  it('as impressoras marcadas no perfil "Caixa — cancelamento" mandam; sem PC, as de cupom', async () => {
    const l = await loja(({ caixaBalcao }: any) => ({ cancelamento: { impressoras: [caixaBalcao] } }));
    await delivery.cancelar(l.t, l.atendente, 'execucao', await aceito(l), 'x', SENHA.gerente, true, l.pdv);
    expect((await comprovantes(l)).map((c) => c.eq)).toEqual([l.caixaBalcao]);

    const l2 = await loja();
    const r: any = await delivery.cancelar(l2.t, l2.atendente, 'execucao', await aceito(l2), 'x', SENHA.gerente, true, null);
    expect(r.comprovante.enfileirados).toBe(2); // sem o PC e sem impressora no perfil: as de cupom, como a sangria
  });

  // Pedido do dono (22/12/2026): "via que cancela no pdv delivery ... saia no pdv atendimento 1" — o documento "Caixa do
  // delivery" de Onde cada documento sai. Escolhido, vence o PC que cancelou e o perfil; o cancelamento do balcão não muda.
  // Desde 02/01/2027 isso vale só para a loja que NÃO escolheu onde sai a via do delivery (o caso logo abaixo).
  it('só com o "Caixa do delivery" escolhido, o comprovante sai nele, com as vias dele; o do balcão segue o perfil', async () => {
    const l = await loja(({ caixaDelivery }: any) => ({ cancelamento: { impressoras: [caixaDelivery] } }));
    await q(`update delivery_config set impressao_regras = $2::jsonb where tenant_id = $1`, [
      l.t,
      JSON.stringify({ caixa_delivery: { impressoras: [{ id: l.caixaBalcao, vias: 2 }] } }),
    ]);
    const r: any = await delivery.cancelar(l.t, l.atendente, 'execucao', await aceito(l), 'x', SENHA.gerente, true, l.pdv);
    expect(r.comprovante).toEqual(expect.objectContaining({ enfileirados: 1, impressoras: ['Caixa balcão'] }));
    expect(await q(`select equipamento_id as eq, vias from impressao_job where tenant_id = $1 and via = 'caixa'`, [l.t])).toEqual([
      { eq: l.caixaBalcao, vias: 2 },
    ]);

    // A venda do balcão cancelada no PDV não é do caixa do delivery: o perfil do cancelamento, como sempre.
    await q(`delete from impressao_job where tenant_id = $1`, [l.t]);
    await q(`insert into caixa_sessao (tenant_id, unidade_id, terminal_id, origem, status, valor_abertura, aberta_por_id) values ($1,$2,$3,'pdv','aberta',0,$4)`, [
      l.t, l.u, l.pdv, l.gerente,
    ]);
    const c = await um(`insert into comanda (tenant_id, unidade_id, status, senha, senha_prefixo, total, forma) values ($1,$2,'fechada',8,'B',30,'dinheiro') returning id`, [l.t, l.u]);
    await q(`insert into lancamento_caixa (tenant_id, unidade_id, comanda_id, tipo, valor, data, categoria, forma) values ($1,$2,$3,'entrada',30,current_date,'venda','dinheiro')`, [l.t, l.u, c]);
    await vendas.cancelar(l.t, l.gerente, 'gerente', c, { motivo: 'Lançado errado' }, l.pdv);
    expect((await comprovantes(l)).map((x) => x.eq)).toEqual([l.caixaDelivery]);
  });

  // Revisão de 22/12/2026 (achado 2): o cancelamento da RETIRADA (o pedido que o cliente busca no balcão — a tela PDV · Balcão ›
  // Retirada cancela pela mesma rota) saía no "Caixa do delivery"; é do caixa do balcão. Só o pedido de ENTREGA é do delivery.
  it('achado 2: o cancelamento da retirada não usa o "Caixa do delivery" — sai no PC que cancelou; o da entrega, na escolhida', async () => {
    const l = await loja();
    await q(`update delivery_config set impressao_regras = $2::jsonb where tenant_id = $1`, [
      l.t,
      JSON.stringify({ caixa_delivery: { impressoras: [{ id: l.caixaBalcao, vias: 2 }] } }),
    ]);
    const vias = () => q(`select equipamento_id as eq, vias from impressao_job where tenant_id = $1 and via = 'caixa'`, [l.t]);
    await delivery.cancelar(l.t, l.atendente, 'execucao', await aceito(l, 'retirada'), 'x', SENHA.gerente, true, l.pdv);
    expect(await vias()).toEqual([{ eq: l.caixaDelivery, vias: null }]); // antes: o caixa do delivery (a escolhida, 2 vias)
    await q(`delete from impressao_job where tenant_id = $1`, [l.t]);
    await delivery.cancelar(l.t, l.atendente, 'execucao', await aceito(l), 'x', SENHA.gerente, true, l.pdv);
    expect(await vias()).toEqual([{ eq: l.caixaBalcao, vias: 2 }]);
  });

  const regras = (l: Loja, r: object) => q(`update delivery_config set impressao_regras = $2::jsonb where tenant_id = $1`, [l.t, JSON.stringify(r)]);
  const limpar = (l: Loja) => q(`delete from impressao_job where tenant_id = $1`, [l.t]);
  const ondeSaiu = (l: Loja) => q(`select equipamento_id as eq, vias from impressao_job where tenant_id = $1 and via = 'caixa' order by criado_em, id`, [l.t]);

  // Pedido do dono (02/01/2027): "muitos cancelamentos no delivery nao saiu comprovante na impressora". O papel ia para a lista do
  // "Caixa do delivery", que a loja pôs no balcão por causa do fechamento, e quem cancelava no delivery não o via.
  it('02/01/2027: o comprovante da entrega sai onde sai a via do delivery, uma via; com a lista dele, nela', async () => {
    const l = await loja();
    const delivery2vias = { impressoras: [{ id: l.caixaDelivery, vias: 2 }] };
    const caixa = { impressoras: [{ id: l.caixaBalcao, vias: 1 }] };
    await regras(l, { delivery: delivery2vias, caixa_delivery: caixa });
    await delivery.cancelar(l.t, l.atendente, 'execucao', await aceito(l), 'x', SENHA.gerente, true, l.pdv);
    expect(await ondeSaiu(l)).toEqual([{ eq: l.caixaDelivery, vias: 1 }]);

    await limpar(l);
    await regras(l, { delivery: delivery2vias, caixa_delivery: caixa, cancelamento_delivery: { mesmasDoDelivery: false, impressoras: [{ id: l.caixaBalcao, vias: 2 }] } });
    await delivery.cancelar(l.t, l.atendente, 'execucao', await aceito(l), 'x', SENHA.gerente, true, l.pdv);
    expect(await ondeSaiu(l)).toEqual([{ eq: l.caixaBalcao, vias: 2 }]);
  });

  // O cancelamento sem o painel: quem cancelou não estava na loja, e antes nenhum papel saía.
  it('02/01/2027: cancelado pelo canal ou pelo cliente também imprime, uma vez só; o que nunca virou venda, não', async () => {
    const l = await loja();
    await regras(l, { delivery: { impressoras: [{ id: l.caixaDelivery, vias: 1 }] } });
    const externo = async (id: string) => (await q(`select external_id as e from pedido_externo where id = $1`, [id]))[0].e as string;

    // O canal cancelou (e repetiu o aviso).
    const doCanal = await aceito(l);
    await limpar(l); // as vias do aceite
    expect(await delivery.refletirStatusExterno(l.t, 'ifood', await externo(doCanal), 'cancelado')).toBe('aplicado');
    expect(await delivery.refletirStatusExterno(l.t, 'ifood', await externo(doCanal), 'cancelado')).toBe('ignorado');
    const papeis = await comprovantes(l);
    expect(papeis.map((p) => p.eq)).toEqual([l.caixaDelivery]);
    expect(papeis[0].linhas).toEqual(expect.arrayContaining(['@CBD CANCELAMENTO', `@CB iFood ${display}`, '@B Motivo: Cancelado pelo iFood']));
    expect(papeis[0].linhas.join('\n')).not.toMatch(/Autorizado por|Atendente|Insumos/); // ninguém da loja cancelou

    // O cliente cancelou pelo WhatsApp (a retirada também: não há PC que pediu).
    await limpar(l);
    const doCliente = await aceito(l, 'retirada', 'cardapio');
    await limpar(l);
    expect((await delivery.cancelarSistema(l.t, doCliente, 'Cancelado pelo cliente no WhatsApp')).ok).toBe(true);
    expect((await delivery.cancelarSistema(l.t, doCliente, 'Cancelado pelo cliente no WhatsApp')).ok).toBe(false);
    const doWhats = await comprovantes(l);
    expect(doWhats.map((p) => p.eq)).toEqual([l.caixaDelivery]);
    expect(doWhats[0].linhas).toEqual(expect.arrayContaining(['@B Motivo: Cancelado pelo cliente no WhatsApp']));

    // O servidor da loja desfez a venda do pedido que desceu cancelado.
    await limpar(l);
    const queDesceu = await aceito(l);
    await limpar(l);
    await q(`update pedido_externo set status = 'cancelado', cancelado_em = now(), motivo_cancelamento = 'Cancelado pelo ifood' where id = $1`, [queDesceu]);
    const [ped] = await q(`select id, comanda_id as "comandaId", canal, motivo_cancelamento as "motivoCancelamento" from pedido_externo where id = $1`, [queDesceu]);
    expect(await delivery.desfazerCanceladoQueDesceu(l.t, ped)).toBe('desfeita');
    expect(await delivery.desfazerCanceladoQueDesceu(l.t, ped)).toBe('sem_venda');
    expect((await comprovantes(l)).map((p) => p.linhas.find((s) => s.startsWith('@B Motivo')))).toEqual(['@B Motivo: Cancelado pelo iFood']);

    // O Pix que venceu: o pedido nunca foi aceito, e nada tinha saído dele.
    await limpar(l);
    const [novo] = await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, status, tipo, itens, total) values ($1,$2,'cardapio',$3,'novo','entrega','[]'::jsonb,20) returning id`,
      [l.t, l.u, randomUUID()],
    );
    expect((await delivery.cancelarSistema(l.t, novo.id, 'O Pix não foi pago no prazo')).ok).toBe(true);
    expect(await comprovantes(l)).toEqual([]);
  });

  it('reabrir pedido: quem liberou fica na auditoria', async () => {
    const l = await loja();
    const id = await aceito(l);
    await q(`update pedido_externo set status = 'concluido', concluido_em = now() where id = $1`, [id]);
    await delivery.voltarPedido(l.t, l.atendente, id, SENHA.supervisao, 'execucao');
    expect(auditado.filter((a) => a.acao === 'reabriu_pedido')).toEqual([
      expect.objectContaining({
        atorId: l.atendente,
        atorPerfil: 'execucao',
        entidadeId: id,
        detalhe: expect.objectContaining({ de: 'concluido', para: 'despachado', autorizadoPor: 'Supervisora Teste', autorizadoPorId: l.supervisora }),
      }),
    ]);
  });

  it('cancelar venda do balcão: o mesmo comprovante, com quem liberou', async () => {
    const l = await loja();
    await q(`insert into caixa_sessao (tenant_id, unidade_id, terminal_id, origem, status, valor_abertura, aberta_por_id) values ($1,$2,$3,'pdv','aberta',0,$4)`, [
      l.t, l.u, l.pdv, l.gerente,
    ]);
    const venda = async () => {
      const c = await um(`insert into comanda (tenant_id, unidade_id, status, senha, senha_prefixo, total, forma) values ($1,$2,'fechada',7,'B',30,'dinheiro') returning id`, [l.t, l.u]);
      await q(`insert into lancamento_caixa (tenant_id, unidade_id, comanda_id, tipo, valor, data, categoria, forma) values ($1,$2,$3,'entrada',30,current_date,'venda','dinheiro')`, [l.t, l.u, c]);
      return c;
    };
    const r: any = await vendas.cancelar(l.t, l.gerente, 'gerente', await venda(), { motivo: 'Lançado errado' }, l.pdv);
    expect(r.comprovante.enfileirados).toBe(1);
    const [c] = await comprovantes(l);
    expect(c.eq).toBe(l.caixaDelivery);
    expect(c.linhas).toEqual(expect.arrayContaining(['@CBD CANCELAMENTO', '@CB SENHA 7 - BALCÃO', '@B Motivo: Lançado errado', 'Atendente: Gerente Teste', '@B Autorizado por: Gerente Teste']));
    expect(c.linhas.join('\n')).not.toContain('Insumos'); // a venda não tinha baixado nada

    // Caixa com o cancelamento livre (o presidente liberou): quem cancelou é a atendente, sem gestor.
    await q(`insert into entitlement (tenant_id, modulo, ativo) values ($1,'pdv_cancelamento_livre',true)`, [l.t]);
    await q(`delete from impressao_job where tenant_id = $1`, [l.t]);
    await vendas.cancelar(l.t, l.atendente, 'execucao', await venda(), { motivo: 'Desistiu' }, l.pdv);
    expect((await comprovantes(l))[0].linhas).toEqual(
      expect.arrayContaining(['Atendente: Atendente Teste', '@B Autorizado por: cancelamento liberado para o caixa']),
    );
  });

  // Pedido do dono (28/10/2026): cancelar pelo PDV ("Cupons") a venda de um pedido de delivery deixava o pedido ativo no
  // painel e no canal, sem devolver cashback nem pontos. O cancelamento dele é no painel do delivery.
  it('venda de pedido de delivery em andamento: o PDV recusa e aponta o painel; concluído e totem seguem por aqui', async () => {
    const l = await loja();
    await q(`insert into caixa_sessao (tenant_id, unidade_id, terminal_id, origem, status, valor_abertura, aberta_por_id) values ($1,$2,$3,'pdv','aberta',0,$4)`, [
      l.t, l.u, l.pdv, l.gerente,
    ]);
    const id = await aceito(l);
    const [{ comanda_id: venda }] = await q(`select comanda_id from pedido_externo where id = $1`, [id]);
    expect((await q(`select status from comanda where id = $1`, [venda]))[0].status).toBe('fechada');

    // A tela do cupom já sabe: mostra o caminho do painel no lugar do "Cancelar venda".
    expect((await vendas.getCupom(l.t, venda)).pedidoDelivery).toEqual({ id, rotulo: `#${display} (iFood)`, canal: 'ifood', status: 'confirmado', tipo: 'entrega' });
    // A busca do balcão não traz a venda da entrega: aponta Delivery › Cupons (02/01/2027).
    const [{ senha }] = await q(`select senha from comanda where id = $1`, [venda]);
    await expect(vendas.buscarCupomPorSenha(l.t, l.u, senha)).rejects.toThrow('Delivery › Cupons');

    // E o servidor recusa — mesmo com o gestor —, sem mexer em nada.
    const lancamentos = async () => (await q(`select count(*)::int n from lancamento_caixa where comanda_id = $1`, [venda]))[0].n;
    const antes = await lancamentos();
    await expect(vendas.cancelar(l.t, l.gerente, 'gerente', venda, { motivo: 'x' }, l.pdv)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PEDIDO_DE_DELIVERY', pedidoId: id, message: expect.stringContaining('Delivery › Painel') }),
    });
    expect((await q(`select status from comanda where id = $1`, [venda]))[0].status).toBe('fechada');
    expect((await q(`select status from pedido_externo where id = $1`, [id]))[0].status).toBe('confirmado');
    expect(await lancamentos()).toBe(antes);
    expect(await comprovantes(l)).toEqual([]);

    // Pedido concluído: o painel não cancela; a venda dele segue cancelável aqui (devolução depois da entrega).
    await q(`update pedido_externo set status = 'concluido', concluido_em = now() where id = $1`, [id]);
    expect((await vendas.getCupom(l.t, venda)).pedidoDelivery).toBeNull();
    // O papel dela leva o canal e sai onde sai o cancelamento do delivery, e não no PC que pediu (02/01/2027).
    await limpar(l);
    await regras(l, { delivery: { impressoras: [{ id: l.caixaBalcao, vias: 1 }] } });
    expect((await vendas.cancelar(l.t, l.gerente, 'gerente', venda, { motivo: 'Devolução' }, l.pdv)).ok).toBe(true);
    const [daVenda] = await comprovantes(l);
    expect(daVenda.eq).toBe(l.caixaBalcao);
    expect(daVenda.linhas).toEqual(expect.arrayContaining([`@CB iFood ${display}`, '@B Motivo: Devolução']));

    // Pedido do TOTEM em andamento: cancela por aqui (é aqui que sai o aviso de estorno ao GoGeM).
    const doTotem = await um(`insert into comanda (tenant_id, unidade_id, status, senha, senha_prefixo, total, forma) values ($1,$2,'fechada',8,'T',15,'pix') returning id`, [l.t, l.u]);
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, status, tipo, itens, total, comanda_id)
       values ($1,$2,'totem',$3,'pronto','retirada','[]'::jsonb,15,$4)`,
      [l.t, l.u, randomUUID(), doTotem],
    );
    expect((await vendas.getCupom(l.t, doTotem)).pedidoDelivery).toBeNull();
    expect((await vendas.cancelar(l.t, l.gerente, 'gerente', doTotem, { motivo: 'Desistiu' }, l.pdv)).ok).toBe(true);
  });
});
