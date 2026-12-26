import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { hojeISO } from '../../common/data';
import { FiscalService } from '../fiscal/fiscal.service';
import { AVISO_DA_RETIRADA_SEM_PDV, ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { DeliveryService } from '../delivery/delivery.service';
import { VendasService } from './vendas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ONDE CADA DOCUMENTO SAI (central de impressão, fase 2; mig 327) — contra o Postgres real, como o
// servidor da loja (é ele quem tem a fila das impressoras dela).
//
// Teste do dono na loja (17/10/2026): sem impressora escolhida, a via ia para TODAS as de cupom.
// Decisões do mesmo dia: "1A 2A 3A" e "mais de um local para sair". O cenário é o da loja: 4
// impressoras de cupom (a USB do delivery ligada à estação, a antiga sem estação, a do servidor e a
// de etiquetas) e 2 PDVs.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('regras-impressao.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

descrever('onde cada documento sai (regras por documento)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
  const beneficio = () => new Proxy({}, { get: () => async () => undefined }) as any;
  const delivery = new DeliveryService(db, vendas, producao, beneficio(), beneficio(), eventos, { flashPedidos: () => undefined } as any);
  const empresas: string[] = [];
  const pedidosDaEntrega: string[] = [];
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
      if (pedidosDaEntrega.length)
        await pool.query('delete from impressao_edge_feito where comanda_id = any($1::uuid[])', [pedidosDaEntrega]).catch(() => undefined);
      for (const t of [
        'impressao_job', 'pedido_externo_pagamento', 'pedido_externo', 'producao_pedido', 'lancamento_caixa', 'caixa_sessao', 'comanda_item',
        'comanda', 'produto', 'mesa', 'delivery_config', 'equipamento', 'colaborador', 'funcao', 'unidade',
      ])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    }
    await pool.end();
  });

  async function loja() {
    const t = await um(`insert into empresa (nome) values ('teste regras de impressão') returning id`);
    empresas.push(t);
    const u = await um(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [t]);
    const equip = (tipo: string, nome: string, extra = '', v: any[] = []) =>
      um(
        `insert into equipamento (tenant_id, unidade_id, tipo, nome, token${extra ? ', ' + extra : ''}) values ($1, $2, $3, $4, $5${v.map((_, i) => `, $${i + 6}`).join('')}) returning id`,
        [t, u, tipo, nome, `tok-${randomUUID()}`, ...v],
      );
    const estacao = await equip('estacao_impressao', 'estacao delivery');
    const imp = {
      usbDelivery: await equip('impressora', 'Caixa delivery', 'conexao, dispositivo, faz_cupom, estacao_id', ['local', 'MP-4200 TH', true, estacao]),
      antiga: await equip('impressora', 'Caixa deliv', 'conexao, dispositivo, faz_cupom', ['local', 'EPSON TM', true]),
      servidor: await equip('impressora', 'Caixa Regem', 'conexao, dispositivo, faz_cupom', ['local', 'Bematech', true]),
      etiquetas: await equip('impressora', 'Etiquetas', 'conexao, dispositivo, faz_cupom', ['local', 'Elgin L42', true]),
    };
    const pdv1 = await equip('pdv', 'PDV1', 'impressora_padrao_id', [imp.servidor]);
    const pdvDelivery = await equip('pdv', 'Pdv delivery', 'impressora_padrao_id', [imp.usbDelivery]);
    const comanda = await um(`insert into comanda (tenant_id, unidade_id, status, total, forma) values ($1, $2, 'fechada', 30, 'pix') returning id`, [t, u]);
    await q(`insert into comanda_item (tenant_id, comanda_id, descricao, quantidade, preco_unitario) values ($1, $2, 'X-burger', 1, 30)`, [t, comanda]);
    return { t, u, imp, pdv1, pdvDelivery, comanda };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;
  const regras = (l: Loja, r: any) => delivery.setConfig(l.t, null, { impressaoRegras: r });
  // A ordem pelo nome no JS, com a regra fixa do português (achado do vigia de 10/12/2026, V168): o `order by e.nome` seguia a
  // ordenação do banco — "Caixa delivery" antes de "Caixa Regem" no en_US do CI, depois no C da loja (maiúscula primeiro).
  const porNome = (a: string, b: string) => a.localeCompare(b, 'pt-BR');
  const saiu = async (comanda: string) =>
    (await q(`select e.nome, j.vias from impressao_job j join equipamento e on e.id = j.equipamento_id where j.comanda_id = $1`, [comanda]))
      .map((j: any) => (j.vias ? `${j.nome} ×${j.vias}` : j.nome))
      .sort(porNome);
  const limpar = (l: Loja) => q(`delete from impressao_job where tenant_id = $1`, [l.t]);
  // Só a via do cliente (a materialização no servidor também refaz a produção da venda).
  const saiuNoCaixa = async (comanda: string) =>
    (await q(`select e.nome, j.vias from impressao_job j join equipamento e on e.id = j.equipamento_id where j.comanda_id = $1 and j.via = 'cliente'`, [comanda]))
      .map((j: any) => (j.vias ? `${j.nome} ×${j.vias}` : j.nome))
      .sort(porNome);
  // O papel do caixa (fechamento, sangria, suprimento, cancelamento, acerto): sem venda ligada.
  const papelDoCaixa = async (l: Loja) =>
    (await q(`select e.nome, j.vias from impressao_job j join equipamento e on e.id = j.equipamento_id where j.tenant_id = $1 and j.via = 'caixa'`, [l.t]))
      .map((j: any) => (j.vias ? `${j.nome} ×${j.vias}` : j.nome))
      .sort(porNome);

  it('sem regra, a via do delivery sai em todas as de cupom, como hoje (decisão 1A)', async () => {
    const l = await loja();
    await vendas.materializarCupomCaixa(l.t, l.comanda, null, 'delivery');
    expect(await saiu(l.comanda)).toEqual(['Caixa Regem', 'Caixa deliv', 'Caixa delivery', 'Etiquetas'].sort(porNome));
  });

  it('com a regra, a via do delivery sai SÓ nas escolhidas — mais de um lugar, com as vias de cada um', async () => {
    const l = await loja();
    await regras(l, { delivery: { impressoras: [{ id: l.imp.usbDelivery, vias: 2 }, { id: l.imp.servidor, vias: 1 }] } });
    const r: any = await vendas.materializarCupomCaixa(l.t, l.comanda, null, 'delivery');
    expect(r.enfileirados).toBe(2);
    expect(await saiu(l.comanda)).toEqual(['Caixa delivery ×2', 'Caixa Regem ×1']);
  });

  it('pedido do iFood aceito (canal externo) usa a regra; o do totem fica como sempre', async () => {
    const l = await loja();
    await regras(l, { delivery: { impressoras: [{ id: l.imp.usbDelivery, vias: 1 }] } });
    await (delivery as any).imprimirCupomCaixaExterno(l.t, { id: randomUUID(), canal: 'ifood', tipo: 'retirada', unidadeId: l.u, comandaId: l.comanda });
    expect(await saiu(l.comanda)).toEqual(['Caixa delivery ×1']);
    await limpar(l);
    await (delivery as any).imprimirCupomCaixaExterno(l.t, { id: randomUUID(), canal: 'totem', tipo: 'retirada', unidadeId: l.u, comandaId: l.comanda });
    expect((await saiu(l.comanda)).length).toBe(4); // sem regra para o totem: todas as de cupom
  });

  it('balcão: a impressora do PDV que vendeu, e também a lista (vias somadas na mesma impressora)', async () => {
    const l = await loja();
    await regras(l, { balcao: { pdv: true, pdvVias: 1, impressoras: [{ id: l.imp.usbDelivery, vias: 1 }] } });
    await producao.enfileirarViaCliente(l.t, l.u, l.comanda, 'venda', l.pdv1, null, 'cliente', null, { documento: 'balcao' });
    expect(await saiu(l.comanda)).toEqual(['Caixa delivery ×1', 'Caixa Regem ×1']);
    await limpar(l);
    await producao.enfileirarViaCliente(l.t, l.u, l.comanda, 'venda', l.pdvDelivery, null, 'cliente', null, { documento: 'balcao' });
    expect(await saiu(l.comanda)).toEqual(['Caixa delivery ×2']); // o PDV do delivery já é a USB
  });

  // ERR-2024 (26/12/2026): o cupom que o cliente leva dizia o nome completo de quem atendeu. Nome fictício.
  it('o cupom do cliente leva o login de quem atendeu, nunca o nome completo', async () => {
    const l = await loja();
    const funcao = await um(`insert into funcao (tenant_id, nome, categoria) values ($1,'Caixa','execucao') returning id`, [l.t]);
    const quem = await um(`insert into colaborador (tenant_id, nome, usuario, funcao_id) values ($1,'Ana Fictícia da Silva',$2,$3) returning id`, [
      l.t,
      `ana${l.t.slice(0, 8)}`,
      funcao,
    ]);
    await q(`update comanda set aberta_por_id = $2 where id = $1`, [l.comanda, quem]);
    const papel = async () => {
      await limpar(l);
      await vendas.materializarImpressaoLocal(l.t, l.comanda);
      return String((await q(`select conteudo from impressao_job where comanda_id = $1 and via = 'cliente' limit 1`, [l.comanda]))[0].conteudo);
    };
    const comLogin = await papel();
    expect(comLogin).toMatch(new RegExp(`(Operador|Atendente): ana${l.t.slice(0, 8)}`));
    expect(comLogin).not.toMatch(/Fictícia|Silva/);
    await q(`update colaborador set usuario = null where id = $1`, [quem]);
    const semLogin = await papel();
    expect(semLogin).toMatch(/(Operador|Atendente): Ana$/m);
    expect(semLogin).not.toMatch(/Fictícia|Silva/);
  });

  it('mesa: a "impressora do PDV" é a do caixa que fechou a conta (terminalDoPdv)', async () => {
    const l = await loja();
    await regras(l, { balcao: { pdv: true } });
    await producao.enfileirarViaCliente(l.t, l.u, l.comanda, 'conta', null, null, 'cliente', null, { documento: 'balcao', terminalDoPdv: l.pdv1 });
    expect(await saiu(l.comanda)).toEqual(['Caixa Regem ×1']);
  });

  it('comanda do entregador: nas mesmas do delivery (2A) ou na sua lista', async () => {
    const l = await loja();
    await regras(l, { delivery: { impressoras: [{ id: l.imp.usbDelivery, vias: 1 }] } });
    await producao.enfileirarViaCliente(l.t, l.u, l.comanda, 'entregador', null, null, 'cliente', null, { documento: 'entregador' });
    expect(await saiu(l.comanda)).toEqual(['Caixa delivery ×1']);
    await limpar(l);
    await regras(l, { entregador: { mesmasDoDelivery: false, impressoras: [{ id: l.imp.servidor, vias: 2 }] } });
    await producao.enfileirarViaCliente(l.t, l.u, l.comanda, 'entregador', null, null, 'cliente', null, { documento: 'entregador' });
    expect(await saiu(l.comanda)).toEqual(['Caixa Regem ×2']);
  });

  it('impressora que saiu de uso depois de escolhida fica de fora; se não sobra nenhuma, o caminho de sempre', async () => {
    const l = await loja();
    await regras(l, { delivery: { impressoras: [{ id: l.imp.usbDelivery, vias: 1 }, { id: l.imp.servidor, vias: 1 }] } });
    await q(`update equipamento set ativo = false where id = $1`, [l.imp.servidor]);
    await vendas.materializarCupomCaixa(l.t, l.comanda, null, 'delivery');
    expect(await saiu(l.comanda)).toEqual(['Caixa delivery ×1']);
    await limpar(l);
    await q(`update equipamento set ativo = false where id = $1`, [l.imp.usbDelivery]);
    await vendas.materializarCupomCaixa(l.t, l.comanda, null, 'delivery');
    expect(await saiu(l.comanda)).toEqual(['Caixa deliv', 'Etiquetas']); // as de cupom que sobraram
  });

  // IMP-R5-01 (auditoria da Impressão, rodada 5): a regra do documento que aponta a etiquetadora ZPL (a "Etiquetas" virou Zebra)
  // não manda o cupom ESC/POS para ela — sai só nas outras escolhidas; sem nenhuma que sirva, o caminho de sempre.
  it('IMP-R5-01: a etiquetadora ZPL escolhida na regra do documento fica de fora da via do cupom', async () => {
    const l = await loja();
    await q(`update equipamento set linguagem_etiqueta = 'zpl', faz_etiqueta = true where id = $1`, [l.imp.etiquetas]);
    await regras(l, { delivery: { impressoras: [{ id: l.imp.etiquetas, vias: 1 }, { id: l.imp.servidor, vias: 2 }] } });
    await vendas.materializarCupomCaixa(l.t, l.comanda, null, 'delivery');
    expect(await saiu(l.comanda)).toEqual(['Caixa Regem ×2']); // antes: a Etiquetas (ZPL) também
    await limpar(l);
    await regras(l, { delivery: { impressoras: [{ id: l.imp.etiquetas, vias: 1 }] } });
    await vendas.materializarCupomCaixa(l.t, l.comanda, null, 'delivery');
    expect((await saiu(l.comanda)).some((s: string) => s.startsWith('Etiquetas'))).toBe(false); // as de cupom, sem a Zebra
  });

  // IMP-R1-13 (auditoria da Impressão, 28/11/2026): o pedido do canal com "Queijo extra" SEM vínculo de código PDV — o adicional
  // não vira escolha gravada na venda, e a via do caixa (remontada da venda) o perdia; a comanda do entregador (do texto do pedido)
  // o mostrava. Provado pelo conteúdo do trabalho gravado (V67).
  it('IMP-R1-13: a via do caixa do pedido de canal traz o adicional sem vínculo; o que já é escolha gravada não repete', async () => {
    const l = await loja();
    await q(`update comanda_item set descricao = 'Hamburguer' where comanda_id = $1`, [l.comanda]);
    const [{ id: itemId }] = await q(`select id from comanda_item where comanda_id = $1`, [l.comanda]);
    await q(
      `insert into comanda_item_complemento (tenant_id, comanda_item_id, tipo, nome, preco_delta, quantidade) values ($1, $2, 'adicionar', 'Bacon', 0, 1)`,
      [l.t, itemId],
    );
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, tipo, itens, total, status, comanda_id)
       values ($1, $2, 'ifood', $3, 'retirada', $4::jsonb, 30, 'confirmado', $5)`,
      [l.t, l.u, `ext-${randomUUID()}`, JSON.stringify([{ descricao: 'Hamburguer', quantidade: 1, precoUnitario: 30, complementos: 'Bacon · Queijo extra' }]), l.comanda],
    );
    try {
      await vendas.materializarCupomCaixa(l.t, l.comanda, null, 'delivery');
      const [{ conteudo }] = await q(`select conteudo from impressao_job where comanda_id = $1 order by criado_em limit 1`, [l.comanda]);
      expect(conteudo.toUpperCase()).toContain('QUEIJO EXTRA');
      expect(conteudo.toUpperCase().split('BACON').length - 1).toBe(1); // o Bacon gravado não sai duas vezes
    } finally {
      await q(`delete from pedido_externo where tenant_id = $1`, [l.t]);
    }
  });

  // O PAPEL QUE NÃO É A NOTA (Ato Conjunto RFB/CGIBS nº 12/2026, art. 20): a via do cliente do balcão e a do delivery dizem
  // "NÃO É DOCUMENTO FISCAL" em maiúsculas e em negrito — também na loja que gravou o perfil com o aviso escondido, sem
  // negrito e junto do campo de cima. Provado pelo conteúdo do trabalho gravado (V67), em cada impressora.
  it('a via do cliente e a do delivery gravam "NÃO É DOCUMENTO FISCAL" em negrito, mesmo com o aviso escondido no perfil da loja', async () => {
    const l = await loja();
    const EM_NEGRITO = /^@[CR]?B[SD0-9]* NÃO É DOCUMENTO FISCAL$/;
    const avisosGravados = async () => {
      const jobs = await q(`select conteudo from impressao_job where comanda_id = $1`, [l.comanda]);
      expect(jobs.length).toBeGreaterThan(0);
      return jobs.map((j: any) => String(j.conteudo).split('\n').filter((s: string) => /documento fiscal|valor fiscal/i.test(s)));
    };
    // A via do cliente do balcão, com o perfil padrão.
    await vendas.materializarCupomCaixa(l.t, l.comanda, null, 'balcao');
    for (const linhas of await avisosGravados()) {
      expect(linhas).toHaveLength(1);
      expect(linhas[0]).toMatch(EM_NEGRITO);
    }
    await limpar(l);
    // O perfil gravado pela loja: o aviso escondido, sem negrito e junto do total.
    await q(`insert into delivery_config (tenant_id, cupom_perfis) values ($1, $2::jsonb)`, [
      l.t,
      JSON.stringify({
        caixa: {
          campos: [
            { key: 'totalGeral', visivel: true, negrito: false, alinhamento: 'esquerda' },
            { key: 'avisoFiscal', visivel: false, negrito: false, alinhamento: 'esquerda', agrupado: true },
          ],
        },
      }),
    ]);
    await vendas.materializarCupomCaixa(l.t, l.comanda, null, 'balcao');
    for (const linhas of await avisosGravados()) {
      expect(linhas).toHaveLength(1);
      expect(linhas[0]).toMatch(EM_NEGRITO);
    }
    await limpar(l);
    // A via do delivery (o pedido do canal da venda): o perfil "Cliente — delivery", padrão.
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, tipo, itens, total, status, comanda_id)
       values ($1, $2, 'ifood', $3, 'retirada', $4::jsonb, 30, 'confirmado', $5)`,
      [l.t, l.u, `ext-${randomUUID()}`, JSON.stringify([{ descricao: 'X-burger', quantidade: 1, precoUnitario: 30 }]), l.comanda],
    );
    try {
      await vendas.materializarCupomCaixa(l.t, l.comanda, null, 'delivery');
      for (const linhas of await avisosGravados()) expect(linhas).toEqual(['@CB NÃO É DOCUMENTO FISCAL']);
    } finally {
      await q(`delete from pedido_externo where tenant_id = $1`, [l.t]);
    }
  });

  // IMP-R2-05 (rodada 2, 29/11/2026): dois itens de MESMO nome (1x com Queijo A, 2x com Molho B). A edição da observação do
  // primeiro invertia a leitura sem ordem, e a via do caixa remontada dava o "Queijo A" ao 2x e o "Molho B" ao 1x.
  it('IMP-R2-05: dois itens de mesmo nome não trocam de adicional quando a observação de um muda', async () => {
    const l = await loja();
    await q(`delete from comanda_item where comanda_id = $1`, [l.comanda]);
    await q(`insert into comanda_item (tenant_id, comanda_id, descricao, quantidade, preco_unitario, observacao) values ($1, $2, 'Sanduiche', 1, 10, 'Embalar A')`, [l.t, l.comanda]);
    await q(`insert into comanda_item (tenant_id, comanda_id, descricao, quantidade, preco_unitario, observacao) values ($1, $2, 'Sanduiche', 2, 10, 'Embalar B')`, [l.t, l.comanda]);
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, tipo, itens, total, status, comanda_id)
       values ($1, $2, 'ifood', $3, 'retirada', $4::jsonb, 30, 'confirmado', $5)`,
      [
        l.t,
        l.u,
        `ext-${randomUUID()}`,
        JSON.stringify([
          { descricao: 'Sanduiche', quantidade: 1, precoUnitario: 10, complementos: 'Queijo A', observacao: 'Embalar A' },
          { descricao: 'Sanduiche', quantidade: 2, precoUnitario: 10, complementos: 'Molho B', observacao: 'Embalar B' },
        ]),
        l.comanda,
      ],
    );
    try {
      // O operador muda só a observação do primeiro item: a linha nova vai para o fim da tabela.
      await q(`update comanda_item set observacao = 'Embalar A separado' where comanda_id = $1 and quantidade = 1`, [l.comanda]);
      await vendas.materializarCupomCaixa(l.t, l.comanda, null, 'delivery');
      const [{ conteudo }] = await q(`select conteudo from impressao_job where comanda_id = $1 order by criado_em limit 1`, [l.comanda]);
      const t = String(conteudo).toUpperCase();
      const pos = (s: string) => t.indexOf(s);
      expect(pos('QUEIJO A')).toBeGreaterThan(-1);
      expect(pos('MOLHO B')).toBeGreaterThan(-1);
      // Cada adicional fica no bloco do SEU item: Queijo A junto do "Embalar A", Molho B junto do "Embalar B".
      const blocoDoA = [pos('QUEIJO A'), pos('EMBALAR A')];
      const blocoDoB = [pos('MOLHO B'), pos('EMBALAR B')];
      expect(Math.max(...blocoDoA) < Math.min(...blocoDoB) || Math.max(...blocoDoB) < Math.min(...blocoDoA)).toBe(true);
    } finally {
      await q(`delete from pedido_externo where tenant_id = $1`, [l.t]);
    }
  });

  // IMP-R2-05 (conferência da rodada 2, 30/11/2026): dois "1x Sanduiche" SEM observação, gravados juntos (um insert — o
  // `created_at` empata e a ordem é a do id), canal com "Queijo A" e "Molho B". A observação editada no item lido primeiro
  // trocava os adicionais na via remontada. Agora a 2ª via traz o mesmo par da 1ª ou manda conferir — nunca o trocado.
  it('IMP-R2-05: dois itens iguais gravados juntos não trocam de adicional quando a observação de um muda', async () => {
    const l = await loja();
    await q(`delete from comanda_item where comanda_id = $1`, [l.comanda]);
    await q(
      `insert into comanda_item (tenant_id, comanda_id, descricao, quantidade, preco_unitario)
       values ($1, $2, 'Sanduiche', 1, 10), ($1, $2, 'Sanduiche', 1, 10)`,
      [l.t, l.comanda],
    );
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, tipo, itens, total, status, comanda_id)
       values ($1, $2, 'ifood', $3, 'retirada', $4::jsonb, 20, 'confirmado', $5)`,
      [
        l.t,
        l.u,
        `ext-${randomUUID()}`,
        JSON.stringify([
          { descricao: 'Sanduiche', quantidade: 1, precoUnitario: 10, complementos: 'Queijo A' },
          { descricao: 'Sanduiche', quantidade: 1, precoUnitario: 10, complementos: 'Molho B' },
        ]),
        l.comanda,
      ],
    );
    // Os adicionais da via, na ordem dos itens: 'QUEIJO A', 'MOLHO B' ou 'CONFERIR'.
    const adicionais = (conteudo: string) =>
      String(conteudo)
        .toUpperCase()
        .split('\n')
        .filter((x) => /QUEIJO A|MOLHO B|CONFERIR/.test(x))
        .map((x) => (x.includes('CONFERIR') ? 'CONFERIR' : x.includes('QUEIJO A') ? 'QUEIJO A' : 'MOLHO B'));
    try {
      await regras(l, { delivery: { impressoras: [{ id: l.imp.servidor, vias: 1 }] } });
      await vendas.materializarCupomCaixa(l.t, l.comanda, null, 'delivery');
      const [{ conteudo: primeira }] = await q(`select conteudo from impressao_job where comanda_id = $1 order by criado_em, id limit 1`, [l.comanda]);
      const antes = adicionais(primeira);
      expect(antes.sort()).toEqual(['MOLHO B', 'QUEIJO A']);
      const ordem = adicionais(primeira);
      // A observação muda no item que a venda lê PRIMEIRO (o que tomava a 1ª linha do canal).
      await q(
        `update comanda_item set observacao = 'sem cebola'
          where id = (select id from comanda_item where comanda_id = $1 order by created_at, id limit 1)`,
        [l.comanda],
      );
      await limpar(l);
      await vendas.materializarCupomCaixa(l.t, l.comanda, null, 'delivery');
      const [{ conteudo: segunda }] = await q(`select conteudo from impressao_job where comanda_id = $1 order by criado_em, id limit 1`, [l.comanda]);
      const depois = adicionais(segunda);
      expect(depois).toHaveLength(2);
      depois.forEach((a, i) => expect([ordem[i], 'CONFERIR']).toContain(a)); // o mesmo da 1ª via, ou conferir — nunca o do outro
    } finally {
      await q(`delete from pedido_externo where tenant_id = $1`, [l.t]);
    }
  });

  // IMP-R3-06 (rodada 3, 30/11/2026): dois salvamentos de documentos DIFERENTES ao mesmo tempo — o 1º lia a linha, o 2º gravava o
  // balcão e confirmava, o 1º gravava o delivery por cima: só restava o delivery. Também quando a linha ainda não existia.
  it('IMP-R3-06: duas gravações de documentos diferentes ao mesmo tempo ficam as duas (com e sem a linha já criada)', async () => {
    const l = await loja();
    const regrasGravadas = async () =>
      (await q(`select impressao_regras as r from delivery_config where tenant_id = $1 and unidade_id is null`, [l.t]))[0]?.r ?? null;
    // O 1º salvamento LÊ a linha; antes de ele gravar, o 2º grava e confirma (a leitura do 1º fica velha).
    const cruzar = async (primeiro: any, segundo: any) => {
      const real = (delivery as any).configRaw.bind(delivery);
      let vez = 0;
      (delivery as any).configRaw = async (...a: any[]) => {
        const lida = await real(...a);
        if (vez++ === 0) {
          (delivery as any).configRaw = real;
          await delivery.setConfig(l.t, null, { impressaoRegras: segundo });
        }
        return lida;
      };
      try {
        await delivery.setConfig(l.t, null, { impressaoRegras: primeiro });
      } finally {
        (delivery as any).configRaw = real;
      }
    };
    // A linha ainda não existe: as duas criações juntas.
    await cruzar({ delivery: { impressoras: [{ id: l.imp.usbDelivery, vias: 1 }] } }, { balcao: { pdv: true, pdvVias: 1, impressoras: [] } });
    let r = await regrasGravadas();
    expect(Object.keys(r).sort()).toEqual(['balcao', 'delivery']);
    // A linha já existe: o 1º muda a retirada, o 2º tira o balcão (null) — os dois valem, e o delivery fica.
    await cruzar({ retirada: { mesmasDoDelivery: false, impressoras: [{ id: l.imp.servidor, vias: 2 }] } }, { balcao: null });
    r = await regrasGravadas();
    expect(Object.keys(r).sort()).toEqual(['delivery', 'retirada']);
    expect(r.retirada.impressoras).toEqual([{ id: l.imp.servidor, vias: 2 }]);
  });

  // IMP-R1-31 (rodada 3): a via ALTERADA do caixa e a do entregador eram gravadas em chamadas separadas — com erro na 2ª gravação,
  // o banco ficava só com a do caixa (o entregador seguia com o endereço antigo).
  it('IMP-R1-31: as vias alteradas do caixa e do entregador entram juntas — a falha da 2ª gravação não deixa só uma', async () => {
    const l = await loja();
    await q(
      `insert into impressao_job (tenant_id, unidade_id, equipamento_id, comanda_id, via, conteudo, status, criado_em)
       values ($1,$2,$3,$5,'cliente','via','impresso', now() - interval '1 minute'), ($1,$2,$4,$5,'cliente','via','impresso', now() - interval '1 minute')`,
      [l.t, l.u, l.imp.servidor, l.imp.antiga, l.comanda],
    );
    const ped = { id: randomUUID(), comandaId: l.comanda, unidadeId: l.u, canal: 'cardapio', tipo: 'entrega', numero: 31 };
    const mudanca = { itens: [], endereco: { de: 'Rua A, 1', para: 'Rua B, 2', referencia: null }, taxa: null, troco: null };
    const real = db.insert.bind(db);
    let gravacoes = 0;
    db.insert = (t: any) => {
      if (t === schema.impressaoJob && ++gravacoes === 2) throw new Error('a 2ª gravação falhou');
      return real(t);
    };
    let saiu: any[] = [];
    try {
      saiu = await (delivery as any).imprimirViasDaAlteracao(l.t, ped, mudanca, new Set(), new Date(), false);
    } finally {
      db.insert = real;
    }
    const novas = await q(
      `select equipamento_id, criado_em from impressao_job where comanda_id = $1 and conteudo like '%ALTERADO%' order by equipamento_id`,
      [l.comanda],
    );
    expect(novas.map((x: any) => x.equipamento_id).sort()).toEqual([l.imp.antiga, l.imp.servidor].sort()); // as duas (antes: só a 1ª)
    expect(gravacoes).toBe(1); // uma gravação só
    expect(saiu.map((x: any) => x.impressora).sort()).toEqual([l.imp.antiga, l.imp.servidor].sort());
  });

  // IMP-R1-10 (rodada 3): duas lojas herdando a regra da REDE; salvar a via do delivery para a loja A gravava na linha da rede —
  // a loja B passava a receber a rota nova. Com a linha própria de A, só A muda.
  it('IMP-R1-10: salvar a regra de UMA loja que herda da rede cria a linha dela — a outra loja e a rede ficam como estavam', async () => {
    const l = await loja();
    const lojaB = await um(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [l.t]);
    await delivery.setConfig(l.t, null, { impressaoRegras: { delivery: { impressoras: [{ id: l.imp.servidor, vias: 1 }] } }, autoAceitar: true });
    const { regrasDaLoja } = await import('../../common/regras-impressao');
    await delivery.setConfig(l.t, l.u, { impressaoRegras: { delivery: { impressoras: [{ id: l.imp.usbDelivery, vias: 2 }] } } });
    expect((await regrasDaLoja(db, l.t, l.u)).delivery?.impressoras).toEqual([{ id: l.imp.usbDelivery, vias: 2 }]);
    expect((await regrasDaLoja(db, l.t, lojaB)).delivery?.impressoras).toEqual([{ id: l.imp.servidor, vias: 1 }]); // antes: a de A
    expect((await regrasDaLoja(db, l.t, null)).delivery?.impressoras).toEqual([{ id: l.imp.servidor, vias: 1 }]);
    // A linha de A nasceu com a herdada por base: o que não veio (aceitar automático) continua como A via.
    expect((await delivery.getConfig(l.t, l.u) as any).autoAceitar).toBe(true);
    // Com a linha própria, salvar de novo para A muda só A.
    await delivery.setConfig(l.t, l.u, { impressaoRegras: { delivery: { impressoras: [{ id: l.imp.antiga, vias: 1 }] } } });
    expect((await regrasDaLoja(db, l.t, l.u)).delivery?.impressoras).toEqual([{ id: l.imp.antiga, vias: 1 }]);
    expect((await regrasDaLoja(db, l.t, lojaB)).delivery?.impressoras).toEqual([{ id: l.imp.servidor, vias: 1 }]);
    const linhas = await q(`select unidade_id from delivery_config where tenant_id = $1 order by unidade_id nulls first`, [l.t]);
    expect(linhas.map((x: any) => x.unidade_id)).toEqual([null, l.u]);
  });

  // IMP-R2-05 (rodada 3, 30/11/2026 — o cenário do auditor): dois "1x Sanduiche" de MESMA observação gravados juntos (um insert:
  // `created_at` igual até o µs), o 1º de R$ 20 com Queijo A e o 2º de R$ 29 com Molho B, com os ids em ordem CONTRÁRIA. A via do
  // caixa e a reimpressão trocavam os adicionais (o grupo os via como iguais e seguia a ordem do id).
  it('IMP-R2-05: o de R$ 20 sai com o Queijo A e o de R$ 29 com o Molho B, na 1ª via e na reimpressão (ids ao contrário)', async () => {
    const l = await loja();
    await q(`delete from comanda_item where comanda_id = $1`, [l.comanda]);
    const doDe20 = `ffffffff${randomUUID().slice(8)}`; // o id MAIOR: lido depois do de R$ 29
    const doDe29 = `00000000${randomUUID().slice(8)}`;
    await q(
      `insert into comanda_item (id, tenant_id, comanda_id, descricao, quantidade, preco_unitario, observacao)
       values ($3, $1, $2, 'Sanduiche', 1, 20, 'sem sal'), ($4, $1, $2, 'Sanduiche', 1, 29, 'sem sal')`,
      [l.t, l.comanda, doDe20, doDe29],
    );
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, tipo, itens, total, status, comanda_id)
       values ($1, $2, 'ifood', $3, 'retirada', $4::jsonb, 49, 'confirmado', $5)`,
      [
        l.t, l.u, `ext-${randomUUID()}`,
        JSON.stringify([
          { descricao: 'Sanduiche', quantidade: 1, precoUnitario: 20, observacao: 'sem sal', complementos: 'Queijo A' },
          { descricao: 'Sanduiche', quantidade: 1, precoUnitario: 29, observacao: 'sem sal', complementos: 'Molho B' },
        ]),
        l.comanda,
      ],
    );
    // O par (adicional, preço do item) de cada adicional da via — na via do delivery o adicional sai embaixo do nome e o preço da
    // linha depois dele: o adicional fica com o PRÓXIMO preço.
    const pares = (conteudo: string) => {
      const pendentes: string[] = [];
      const r: string[] = [];
      for (const linha of String(conteudo).toUpperCase().split('\n')) {
        if (linha.includes('QUEIJO A')) pendentes.push('QUEIJO A');
        if (linha.includes('MOLHO B')) pendentes.push('MOLHO B');
        const p = /\b(20|29)[,.]00\b/.exec(linha);
        if (p) for (const a of pendentes.splice(0)) r.push(`${a}@${p[1]}`);
      }
      return [...r, ...pendentes.map((a) => `${a}@?`)].sort();
    };
    try {
      await vendas.materializarCupomCaixa(l.t, l.comanda, null, 'delivery');
      const [{ conteudo: primeira }] = await q(`select conteudo from impressao_job where comanda_id = $1 order by criado_em, id limit 1`, [l.comanda]);
      expect(pares(primeira)).toEqual(['MOLHO B@29', 'QUEIJO A@20']);
      await limpar(l);
      await vendas.reimprimirViasExterno(l.t, randomUUID(), l.comanda, null, null, l.pdvDelivery);
      const [{ conteudo: segunda }] = await q(`select conteudo from impressao_job where comanda_id = $1 order by criado_em desc limit 1`, [l.comanda]);
      expect(pares(segunda)).toEqual(['MOLHO B@29', 'QUEIJO A@20']);
    } finally {
      await q(`delete from pedido_externo where tenant_id = $1`, [l.t]);
    }
  });

  // IMP-R2-06 / IMP-R1-13 (rodada 3): o combo do iFood com dois "Bacon" (um com código PDV, gravado como escolha; o outro sem) —
  // a via da cozinha do aceite imprimia duas linhas; a via refeita da venda (e a 1ª e a 2ª via do caixa), uma só.
  it('IMP-R2-06: o combo com dois "Bacon" (um sem código) sai com os dois na via do caixa, na reimpressão e na produção refeita', async () => {
    const l = await loja();
    await q(`update comanda_item set descricao = 'Combo Bacon' where comanda_id = $1`, [l.comanda]);
    const [{ id: itemId }] = await q(`select id from comanda_item where comanda_id = $1`, [l.comanda]);
    await q(
      `insert into comanda_item_complemento (tenant_id, comanda_item_id, tipo, nome, preco_delta, quantidade) values ($1, $2, 'adicionar', 'Bacon', 0, 1)`,
      [l.t, itemId],
    );
    await q(`insert into producao_pedido (tenant_id, unidade_id, comanda_id, origem, plataforma) values ($1, $2, $3, 'balcao', 'iFood')`, [l.t, l.u, l.comanda]);
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, tipo, itens, total, status, comanda_id)
       values ($1, $2, 'ifood', $3, 'retirada', $4::jsonb, 30, 'confirmado', $5)`,
      [l.t, l.u, `ext-${randomUUID()}`, JSON.stringify([{ descricao: 'Combo Bacon', quantidade: 1, precoUnitario: 30, complementos: 'Bacon · Bacon' }]), l.comanda],
    );
    // Quantos Bacon a via mostra: as linhas ("+ Bacon" duas vezes) ou o agrupado ("+ 2x Bacon") — o mesmo papel.
    const bacons = (s: string) =>
      String(s)
        .toUpperCase()
        .split('\n')
        .filter((x) => /\bBACON\b/.test(x) && !/COMBO BACON/.test(x))
        .reduce((n, x) => n + Number(/(\d+)\s*X\s+BACON/.exec(x)?.[1] ?? 1), 0);
    try {
      await vendas.materializarCupomCaixa(l.t, l.comanda, null, 'delivery');
      const [{ conteudo: primeira }] = await q(`select conteudo from impressao_job where comanda_id = $1 order by criado_em limit 1`, [l.comanda]);
      expect(bacons(primeira)).toBe(2);
      await limpar(l);
      await vendas.reimprimirViasExterno(l.t, randomUUID(), l.comanda, null, null, l.pdvDelivery);
      const [{ conteudo: segunda }] = await q(`select conteudo from impressao_job where comanda_id = $1 order by criado_em desc limit 1`, [l.comanda]);
      expect(bacons(segunda)).toBe(2);
      const c: any = await (producao as any).contextoDaComanda(l.t, l.comanda);
      expect(String(c.daProducao[0].complementosTexto ?? '').split(/Bacon/).length - 1).toBe(2);
    } finally {
      await q(`delete from pedido_externo where tenant_id = $1`, [l.t]);
      await q(`delete from producao_pedido where comanda_id = $1`, [l.comanda]);
    }
  });

  // IMP-R1-13 (parcial na rodada 2): a REIMPRESSÃO da via do caixa montava os itens sem o adicional do canal sem vínculo — a
  // 2ª via saía sem o "Queijo extra" da 1ª.
  it('IMP-R1-13: a reimpressão da via do caixa traz o mesmo adicional do canal sem vínculo da 1ª via', async () => {
    const l = await loja();
    await q(`update comanda_item set descricao = 'Hamburguer' where comanda_id = $1`, [l.comanda]);
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, tipo, itens, total, status, comanda_id)
       values ($1, $2, 'ifood', $3, 'retirada', $4::jsonb, 30, 'confirmado', $5)`,
      [l.t, l.u, `ext-${randomUUID()}`, JSON.stringify([{ descricao: 'Hamburguer', quantidade: 1, precoUnitario: 30, complementos: 'Queijo extra' }]), l.comanda],
    );
    try {
      await vendas.reimprimirViasExterno(l.t, randomUUID(), l.comanda, null, null, l.pdvDelivery);
      const [{ conteudo }] = await q(`select conteudo from impressao_job where comanda_id = $1 order by criado_em desc limit 1`, [l.comanda]);
      expect(String(conteudo).toUpperCase()).toContain('QUEIJO EXTRA');
    } finally {
      await q(`delete from pedido_externo where tenant_id = $1`, [l.t]);
    }
  });

  // IMP-R2-06 (rodada 2): a via de produção REFEITA no servidor da loja a partir da venda (o pedido aceito fora, a alteração)
  // perdia o adicional do canal sem vínculo e a ENCOMENDA saía como RETIRADA — a via do aceite levava os dois.
  it('IMP-R2-06: a via de produção refeita da venda leva o adicional do canal e o tipo ENCOMENDA', async () => {
    const l = await loja();
    await q(`update comanda_item set descricao = 'Sanduiche teste', observacao = 'bem passado' where comanda_id = $1`, [l.comanda]);
    await q(`insert into producao_pedido (tenant_id, unidade_id, comanda_id, origem, plataforma) values ($1, $2, $3, 'balcao', 'iFood')`, [l.t, l.u, l.comanda]);
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, tipo, retirada_tipo, itens, total, status, comanda_id)
       values ($1, $2, 'ifood', $3, 'retirada', 'encomenda', $4::jsonb, 30, 'confirmado', $5)`,
      [l.t, l.u, `ext-${randomUUID()}`, JSON.stringify([{ descricao: 'Sanduiche teste', quantidade: 1, precoUnitario: 30, complementos: 'Queijo extra' }]), l.comanda],
    );
    try {
      const c: any = await (producao as any).contextoDaComanda(l.t, l.comanda);
      expect(c.ctx.tipoPedido).toBe('ENCOMENDA');
      expect(String(c.daProducao[0].complementosTexto ?? '')).toContain('Queijo extra');
    } finally {
      await q(`delete from pedido_externo where tenant_id = $1`, [l.t]);
      await q(`delete from producao_pedido where tenant_id = $1`, [l.t]);
    }
  });

  it('a reimpressão não usa a regra: sai num lugar só (ERR-247)', async () => {
    const l = await loja();
    await regras(l, { delivery: { impressoras: [{ id: l.imp.usbDelivery, vias: 1 }, { id: l.imp.servidor, vias: 1 }] } });
    const r: any = await vendas.reimprimirViasExterno(l.t, randomUUID(), l.comanda, null, null, l.pdvDelivery);
    expect(r.impressoras).toEqual(['Caixa delivery']);
  });

  it('salvar: confere as impressoras; ausente mantém; null volta a "sem regra"; a da loja vence a da rede', async () => {
    const l = await loja();
    const outra = await loja();
    await expect(regras(l, { delivery: { impressoras: [{ id: outra.imp.servidor }] } })).rejects.toThrow('Impressora não encontrada');
    await expect(regras(l, { delivery: { impressoras: [{ id: l.pdv1 }] } })).rejects.toThrow('Impressora não encontrada');
    await expect(regras(l, { delivery: { impressoras: [{ id: 'xyz' }] } })).rejects.toThrow('Impressora inválida');
    await q(`update equipamento set ativo = false where id = $1`, [l.imp.antiga]);
    await expect(regras(l, { delivery: { impressoras: [{ id: l.imp.antiga }] } })).rejects.toThrow('A impressora "Caixa deliv" está fora de uso');
    await expect(delivery.setConfig(l.t, null, { impressaoRegras: [] })).rejects.toThrow('Regras de impressão inválidas');

    await regras(l, { delivery: { impressoras: [{ id: l.imp.usbDelivery, vias: 7 }] }, balcao: { pdv: true } });
    await delivery.setConfig(l.t, null, { finalizadoHoras: 6 }); // sem o campo: mantém
    let cfg: any = await delivery.getConfig(l.t, null);
    expect(cfg.impressaoRegras.delivery.impressoras).toEqual([{ id: l.imp.usbDelivery, vias: 5 }]);
    expect(cfg.impressaoRegras.balcao).toEqual({ pdv: true, pdvVias: 1, impressoras: [] });
    await regras(l, { delivery: null }); // volta a "sem regra"; o balcão continua
    cfg = await delivery.getConfig(l.t, null);
    expect(cfg.impressaoRegras.delivery).toBeUndefined();
    expect(cfg.impressaoRegras.balcao).toBeTruthy();

    // A da loja vence a da rede.
    await regras(l, { delivery: { impressoras: [{ id: l.imp.servidor }] } }); // rede
    await delivery.setConfig(l.t, l.u, { impressaoRegras: { delivery: { impressoras: [{ id: l.imp.usbDelivery }] } } }); // loja
    await vendas.materializarCupomCaixa(l.t, l.comanda, null, 'delivery');
    expect(await saiu(l.comanda)).toEqual(['Caixa delivery ×1']);
  });

  // Pedido do dono (22/12/2026): o PDV 2 passou a vender pela nuvem e a via saía em TODAS as de cupom (nas estações de
  // impressão), não na impressora do PDV 2 (a USB do servidor). A venda desce com o terminal (`origem_equipamento_id`) e o
  // servidor da loja refaz a via com ele, como na venda feita nele mesmo.
  it('venda feita na nuvem e refeita no servidor da loja: a via sai na impressora do PDV que vendeu', async () => {
    const l = await loja();
    await q(`update comanda set origem_equipamento_id = $2 where id = $1`, [l.comanda, l.pdv1]);
    const r: any = await vendas.materializarImpressaoLocal(l.t, l.comanda);
    expect(r.enfileirados).toBeGreaterThanOrEqual(1);
    expect(await saiuNoCaixa(l.comanda)).toEqual(['Caixa Regem']); // antes: as 4 de cupom
    // Com a regra do balcão: "a impressora do PDV que vendeu" é a do PDV1, mais a lista.
    await limpar(l);
    await regras(l, { balcao: { pdv: true, pdvVias: 1, impressoras: [{ id: l.imp.usbDelivery, vias: 1 }] } });
    await vendas.materializarImpressaoLocal(l.t, l.comanda);
    expect(await saiuNoCaixa(l.comanda)).toEqual(['Caixa delivery ×1', 'Caixa Regem ×1']);
    // Venda antiga, sem o terminal gravado: como antes — a regra sem o PDV; sem regra, as de cupom.
    await limpar(l);
    await q(`update comanda set origem_equipamento_id = null where id = $1`, [l.comanda]);
    await vendas.materializarImpressaoLocal(l.t, l.comanda);
    expect(await saiuNoCaixa(l.comanda)).toEqual(['Caixa delivery ×1']);
    await limpar(l);
    await regras(l, { balcao: null });
    await vendas.materializarImpressaoLocal(l.t, l.comanda);
    expect((await saiuNoCaixa(l.comanda)).length).toBe(4);
  });

  it('conta de mesa refeita no servidor da loja: como o fechamento da mesa — "a impressora do PDV" é a do caixa do ponto de salão', async () => {
    const l = await loja();
    const salao = await um(
      `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, pdv_main_id) values ($1, $2, 'salao', 'Salão', $3, $4) returning id`,
      [l.t, l.u, `tok-${randomUUID()}`, l.pdv1],
    );
    const mesa = await um(`insert into mesa (tenant_id, unidade_id, numero) values ($1, $2, '7') returning id`, [l.t, l.u]);
    await q(`update comanda set mesa_id = $2, origem_equipamento_id = $3 where id = $1`, [l.comanda, mesa, salao]);
    await vendas.materializarImpressaoLocal(l.t, l.comanda);
    expect((await saiuNoCaixa(l.comanda)).length).toBe(4); // sem regra: as de cupom, como o fechamento da mesa no servidor
    await limpar(l);
    await regras(l, { balcao: { pdv: true } });
    await vendas.materializarImpressaoLocal(l.t, l.comanda);
    expect(await saiuNoCaixa(l.comanda)).toEqual(['Caixa Regem ×1']); // o PDV1, caixa principal do ponto de salão
  });

  // Pedido do dono (22/12/2026): "via que cancela no pdv delivery e de fechamento no pdv delivery saia no pdv atendimento 1".
  it('papel do caixa do delivery: com o "Caixa do delivery" escolhido, só nele (vence o perfil e o PC); sem escolha, como sempre', async () => {
    const l = await loja();
    const fechamento = (opcoes: any = { documento: 'caixa_delivery' }) =>
      producao.imprimirCupomCaixa(l.t, l.u, l.pdvDelivery, 'fechamento', { operador: 'Operador de teste' }, null, opcoes) as Promise<any>;
    // Sem escolha: a impressora do PC que pediu (o perfil do fechamento sem impressoras), como sempre.
    expect((await fechamento()).enfileirados).toBe(1);
    expect(await papelDoCaixa(l)).toEqual(['Caixa delivery']);
    await limpar(l);
    // Escolhida a do PDV de atendimento (com 2 vias): só nela, mesmo pedido do PC do delivery e com o perfil marcado.
    await regras(l, { caixa_delivery: { impressoras: [{ id: l.imp.servidor, vias: 2 }] } });
    await delivery.setConfig(l.t, null, { cupomPerfis: { fechamento: { impressoras: [l.imp.antiga] } } });
    expect((await fechamento()).enfileirados).toBe(1);
    expect(await papelDoCaixa(l)).toEqual(['Caixa Regem ×2']);
    await limpar(l);
    await producao.imprimirTextoNoCaixa(l.t, l.u, l.pdvDelivery, ['ACERTO DE TESTE'], { documento: 'caixa_delivery' });
    expect(await papelDoCaixa(l)).toEqual(['Caixa Regem ×2']);
    // O caixa do balcão (sem o documento) não usa a regra do delivery: o perfil marcado, como sempre.
    await limpar(l);
    await fechamento({});
    expect(await papelDoCaixa(l)).toEqual(['Caixa deliv']);
    // A escolhida saiu de uso: o caminho de sempre (o perfil).
    await limpar(l);
    await q(`update equipamento set ativo = false where id = $1`, [l.imp.servidor]);
    await fechamento();
    expect(await papelDoCaixa(l)).toEqual(['Caixa deliv']);
  });

  // Revisão de 22/12/2026 (achado 1): a tela de UMA loja (o gerente; o presidente com a loja escolhida) gravava o "Caixa do
  // delivery" na linha dela, e o fechamento, a sangria e o suprimento do caixa do delivery (sem loja) liam a da rede — o papel
  // continuava saindo no lugar de antes, com a tela mostrando a escolha como salva.
  it('achado 1: o "Caixa do delivery" salvo pela tela de uma loja vale para a empresa inteira — sem loja e em qualquer loja', async () => {
    const l = await loja();
    const lojaB = await um(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [l.t]);
    const linhas = async () =>
      (await q(`select unidade_id, impressao_regras as r from delivery_config where tenant_id = $1 order by unidade_id nulls first`, [l.t]))
        .map((x: any) => [x.unidade_id, Object.keys(x.r ?? {}).sort()]);
    const caixaNaTela = async (u: string | null) => ((await delivery.getConfig(l.t, u)) as any).impressaoRegras?.caixa_delivery?.impressoras;
    const fechamento = (u: string | null) =>
      producao.imprimirCupomCaixa(l.t, u, l.pdvDelivery, 'fechamento', { operador: 'Operador de teste' }, null, { documento: 'caixa_delivery' });

    await delivery.setConfig(l.t, l.u, { impressaoRegras: { caixa_delivery: { impressoras: [{ id: l.imp.servidor, vias: 2 }] } } });
    // Só ele na gravação: vai à linha da rede, e a linha da loja nem nasce (V59, ERR-450).
    expect(await linhas()).toEqual([[null, ['caixa_delivery']]]);
    for (const u of [l.u, lojaB, null]) expect(await caixaNaTela(u)).toEqual([{ id: l.imp.servidor, vias: 2 }]);
    // O fechamento do caixa do delivery (sem loja — antes: no PC que pediu) e o de cada loja saem na escolhida.
    for (const u of [null, l.u, lojaB]) {
      await fechamento(u);
      expect(await papelDoCaixa(l)).toEqual(['Caixa Regem ×2']);
      await limpar(l);
    }

    // Junto com outro documento: o outro na linha da loja (que nasce agora), o caixa do delivery na rede.
    await delivery.setConfig(l.t, l.u, {
      impressaoRegras: { balcao: { pdv: true }, caixa_delivery: { impressoras: [{ id: l.imp.antiga, vias: 1 }] } },
    });
    expect(await linhas()).toEqual([[null, ['caixa_delivery']], [l.u, ['balcao']]]);
    for (const u of [l.u, lojaB, null]) expect(await caixaNaTela(u)).toEqual([{ id: l.imp.antiga, vias: 1 }]);

    // A cópia que a versão anterior deixou na linha da loja não vale: a tela e o papel seguem a da rede; o próximo salvamento
    // da loja a tira.
    await q(
      `update delivery_config set impressao_regras = impressao_regras || jsonb_build_object('caixa_delivery',
         jsonb_build_object('impressoras', jsonb_build_array(jsonb_build_object('id', $2::text, 'vias', 1))))
        where tenant_id = $1 and unidade_id = $3`,
      [l.t, l.imp.usbDelivery, l.u],
    );
    expect(await caixaNaTela(l.u)).toEqual([{ id: l.imp.antiga, vias: 1 }]);
    await fechamento(l.u);
    expect(await papelDoCaixa(l)).toEqual(['Caixa deliv ×1']);
    await limpar(l);
    await delivery.setConfig(l.t, l.u, { impressaoRegras: { balcao: { pdv: false } } });
    expect(await linhas()).toEqual([[null, ['caixa_delivery']], [l.u, ['balcao']]]);

    // Tirar pela tela da loja tira da empresa: o fechamento volta ao caminho de sempre (o PC que pediu).
    await delivery.setConfig(l.t, l.u, { impressaoRegras: { caixa_delivery: null } });
    expect(await linhas()).toEqual([[null, []], [l.u, ['balcao']]]);
    expect(await caixaNaTela(lojaB)).toBeUndefined();
    await fechamento(null);
    expect(await papelDoCaixa(l)).toEqual(['Caixa delivery']);
  });

  // Revisão de 22/12/2026 (achado 5): a mesa ABERTA no ponto de salão (do PDV1) e PAGA no PDV do delivery saía na impressora do
  // PDV1 — o terminal gravado na venda é o de quem abriu; o caixa que RECEBEU está no lançamento da venda.
  it('achado 5: a conta de mesa paga noutro PDV sai na impressora do PDV que recebeu; sem lançamento, como antes', async () => {
    const l = await loja();
    const salao = await um(
      `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, pdv_main_id) values ($1, $2, 'salao', 'Salão', $3, $4) returning id`,
      [l.t, l.u, `tok-${randomUUID()}`, l.pdv1],
    );
    const mesa = await um(`insert into mesa (tenant_id, unidade_id, numero) values ($1, $2, '8') returning id`, [l.t, l.u]);
    await q(`update comanda set mesa_id = $2, origem_equipamento_id = $3 where id = $1`, [l.comanda, mesa, salao]);
    await regras(l, { balcao: { pdv: true } });
    const sessao = (terminal: string | null) =>
      um(`insert into caixa_sessao (tenant_id, unidade_id, terminal_id, status) values ($1, $2, $3, 'fechada') returning id`, [l.t, l.u, terminal]);
    const doDelivery = await sessao(l.pdvDelivery);
    const pago = await um(
      `insert into lancamento_caixa (tenant_id, unidade_id, tipo, valor, forma, sessao_id, comanda_id) values ($1, $2, 'entrada', 30, 'pix', $3, $4) returning id`,
      [l.t, l.u, doDelivery, l.comanda],
    );
    await vendas.materializarImpressaoLocal(l.t, l.comanda);
    expect(await saiuNoCaixa(l.comanda)).toEqual(['Caixa delivery ×1']); // antes: 'Caixa Regem ×1' (o PDV1 do salão)
    // O lançamento estornado não vale como "quem recebeu": sem outro, o caixa de quem abriu, como antes. O estorno é como o Regem
    // grava (`estornarEntradasDaVenda`): uma linha NOVA de saída que aponta o original em `estorno_de` — o original continua com
    // `estorno_de` vazio, então "sem estorno" é "nenhuma linha aponta para ele".
    await limpar(l);
    await q(
      `insert into lancamento_caixa (tenant_id, unidade_id, tipo, valor, forma, sessao_id, comanda_id, categoria, estorno_de)
       values ($1, $2, 'saida', 30, 'pix', $3, $4, 'estorno', $5)`,
      [l.t, l.u, doDelivery, l.comanda, pago],
    );
    await vendas.materializarImpressaoLocal(l.t, l.comanda);
    expect(await saiuNoCaixa(l.comanda)).toEqual(['Caixa Regem ×1']);
    // Sem lançamento nenhum (a mesa fechada no salão, o acerto do sub-PDV): o caixa de quem abriu, como antes.
    await limpar(l);
    await q(`delete from lancamento_caixa where comanda_id = $1`, [l.comanda]);
    await vendas.materializarImpressaoLocal(l.t, l.comanda);
    expect(await saiuNoCaixa(l.comanda)).toEqual(['Caixa Regem ×1']);
  });

  // A VIA DA RETIRADA NA ENTREGA (pedido do dono, 24/12/2026: "a via só sai depois que o atendente de qualquer PDV clica em
  // entregue ou recebe o pagamento … não deve sair uma via no servidor caixa"). Com "Quando sai: na entrega", a chegada — o
  // aceite e o "aceito fora" — não imprime a via do caixa da retirada; o "Entregar" e o "Cobrar e entregar" imprimem SÓ na
  // impressora de cupom do PDV que entregou, nunca a lista da regra nem as de cupom da loja. Provado pelo trabalho gravado (V67).
  describe('a via da retirada na entrega (24/12/2026)', () => {
    // O serviço sem os avisos aos canais (nada sai para fora no teste); o resto é o de verdade.
    const entregas = new DeliveryService(db, vendas, producao, beneficio(), beneficio(), eventos, { flashPedidos: () => undefined } as any) as any;
    for (const m of ['dispararWebhook', 'statusBackCw', 'statusBackCwEmOrdem', 'statusBackIfood', 'statusBackFood99', 'statusBackAnotaAi'])
      entregas[m] = async () => undefined;
    // A lista da retirada na "Caixa deliv" (a antiga): a via que sai no PDV prova que a lista ficou de fora.
    const naEntrega = (l: Loja, ligado = true) =>
      regras(l, { retirada: { mesmasDoDelivery: false, impressoras: [{ id: l.imp.antiga, vias: 1 }], ...(ligado ? { naEntrega: true } : {}) } });
    // Uma retirada do Anota AI com a venda dela; o lanche não vai para a cozinha (o "aceito fora" não espera o cartão).
    async function retirada(l: Loja, pago: boolean) {
      const produto = await um(`insert into produto (tenant_id, codigo, nome, preco_venda, vai_para_producao) values ($1, $2, 'X-burger', '30', false) returning id`, [
        l.t,
        `XB-${randomUUID().slice(0, 8)}`,
      ]);
      const comanda = await um(`insert into comanda (tenant_id, unidade_id, status, total, forma) values ($1, $2, 'fechada', 30, $3) returning id`, [
        l.t,
        l.u,
        pago ? 'pix' : 'a_receber',
      ]);
      await q(`insert into comanda_item (tenant_id, comanda_id, produto_id, descricao, quantidade, preco_unitario) values ($1, $2, $3, 'X-burger', 1, 30)`, [
        l.t,
        comanda,
        produto,
      ]);
      if (!pago)
        await q(
          `insert into lancamento_caixa (tenant_id, unidade_id, tipo, valor, categoria, forma, comanda_id, data) values ($1, $2, 'entrada', 30, 'venda', 'a_receber', $3, $4)`,
          [l.t, l.u, comanda, hojeISO()],
        );
      const pedido = await um(
        `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, tipo, itens, total, status, comanda_id, pago)
         values ($1, $2, 'anotaai', $3, 'retirada', $4::jsonb, 30, 'pronto', $5, $6) returning id`,
        [l.t, l.u, `ext-${randomUUID()}`, JSON.stringify([{ descricao: 'X-burger', quantidade: 1, precoUnitario: 30 }]), comanda, pago],
      );
      pedidosDaEntrega.push(pedido);
      return { comanda, pedido, ped: { id: pedido, canal: 'anotaai', tipo: 'retirada', unidadeId: l.u, comandaId: comanda } };
    }
    const viaDoCaixa = async (comanda: string) =>
      (await q(`select e.nome, j.conteudo from impressao_job j join equipamento e on e.id = j.equipamento_id where j.comanda_id = $1 and j.via = 'cliente'`, [comanda])).map(
        (j: any) => ({ nome: j.nome as string, linhas: String(j.conteudo).split('\n') }),
      );
    const marcado = async (pedido: string) => (await q(`select 1 as um from impressao_edge_feito where comanda_id = $1`, [pedido])).length === 1;

    it('na chegada não sai: o aceite e o "aceito fora" deixam a via para o PDV (e marcam o pedido); sem "na entrega", como antes', async () => {
      const l = await loja();
      await naEntrega(l);
      const r = await retirada(l, true);
      await (delivery as any).imprimirCupomCaixaExterno(l.t, r.ped);
      expect(await saiuNoCaixa(r.comanda)).toEqual([]); // antes: a da lista, no servidor, longe de quem entrega
      const fora: any = await delivery.imprimirPedidoAceitoFora(l.t, r.ped);
      expect(fora.enfileirados).toBe(0);
      expect(await saiuNoCaixa(r.comanda)).toEqual([]);
      expect(await marcado(r.pedido)).toBe(true); // sem a marca, o servidor da loja tentava de novo a cada ciclo
      // A regra sem "na entrega": a via sai na chegada, na lista da retirada, como sempre.
      await naEntrega(l, false);
      const s = await retirada(l, true);
      await (delivery as any).imprimirCupomCaixaExterno(l.t, s.ped);
      expect(await saiuNoCaixa(s.comanda)).toEqual(['Caixa deliv ×1']);
      const f = await retirada(l, true);
      expect(((await delivery.imprimirPedidoAceitoFora(l.t, f.ped)) as any).enfileirados).toBe(1);
      expect(await saiuNoCaixa(f.comanda)).toEqual(['Caixa deliv ×1']);
      expect(await marcado(f.pedido)).toBe(true);
    });

    it('"Entregar" (já pago): só na impressora do PDV que entregou, sem "PAGO NO CAIXA" — nem a lista da regra, nem as de cupom', async () => {
      const l = await loja();
      await naEntrega(l);
      const r = await retirada(l, true);
      const feito: any = await entregas.entregarBalcao(l.t, null, r.pedido, l.pdvDelivery);
      expect(feito.status).toBe('concluido');
      expect(feito.via).toEqual({ enfileirados: 1, aviso: null });
      const vias = await viaDoCaixa(r.comanda);
      expect(vias.map((v) => v.nome)).toEqual(['Caixa delivery']); // a do PDV que entregou
      expect(vias[0].linhas).toContain('@CB RETIRADA'); // a via do pedido (o modelo do delivery), não a do balcão
      expect(vias[0].linhas.join('\n')).not.toContain('PAGO NO CAIXA');
    });

    it('"Cobrar e entregar": a via sai no PDV que cobrou, com "PAGO NO CAIXA", a forma e a hora no alto', async () => {
      const l = await loja();
      await naEntrega(l);
      const r = await retirada(l, false);
      await q(`insert into caixa_sessao (tenant_id, unidade_id, terminal_id, status, origem) values ($1, $2, $3, 'aberta', 'pdv')`, [l.t, l.u, l.pdv1]);
      const feito: any = await entregas.entregarBalcao(l.t, null, r.pedido, l.pdv1, { forma: 'dinheiro' });
      expect(feito.status).toBe('concluido');
      expect(feito.via).toEqual({ enfileirados: 1, aviso: null });
      const vias = await viaDoCaixa(r.comanda);
      expect(vias.map((v) => v.nome)).toEqual(['Caixa Regem']); // a impressora do PDV1
      expect(vias[0].linhas.slice(0, 2)).toEqual(['@CBD PAGO NO CAIXA', expect.stringMatching(/^@CB Dinheiro - \d{2}:\d{2}$/)]);
    });

    it('sem PDV com impressora de cupom nada sai, com o motivo; a do PDV sem endereço não cai em outra; a reimpressão segue a dela', async () => {
      const l = await loja();
      await naEntrega(l);
      const r = await retirada(l, true);
      const sem: any = await producao.enfileirarViaCliente(l.t, l.u, r.comanda, 'via', null, null, 'cliente', null, { documento: 'retirada' });
      expect(sem).toEqual({ enfileirados: 0, aviso: AVISO_DA_RETIRADA_SEM_PDV, impressoras: [] });
      const semIp = await um(
        `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, conexao, faz_cupom) values ($1, $2, 'impressora', 'Sem endereço', $3, 'rede', true) returning id`,
        [l.t, l.u, `tok-${randomUUID()}`],
      );
      const pdvSemIp = await um(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token, impressora_padrao_id) values ($1, $2, 'pdv', 'PDV sem IP', $3, $4) returning id`, [
        l.t,
        l.u,
        `tok-${randomUUID()}`,
        semIp,
      ]);
      const semEndereco: any = await producao.enfileirarViaCliente(l.t, l.u, r.comanda, 'via', pdvSemIp, null, 'cliente', null, { documento: 'retirada' });
      expect(semEndereco.enfileirados).toBe(0);
      expect(semEndereco.aviso).toMatch(/^A impressora deste PDV \(Sem endereço\) está sem o endereço/);
      expect(await saiu(r.comanda)).toEqual([]); // nem a lista da regra, nem a 1ª impressora disponível
      // O "Entregar" num PC que não é PDV conclui e diz por que a via não saiu.
      const feito: any = await entregas.entregarBalcao(l.t, null, r.pedido, null);
      expect(feito.status).toBe('concluido');
      expect(feito.via).toEqual({ enfileirados: 0, aviso: AVISO_DA_RETIRADA_SEM_PDV });
      expect(await saiu(r.comanda)).toEqual([]);
      // A reimpressão não segue esta regra: sai num lugar só, como sempre (ERR-247).
      const re: any = await producao.enfileirarViaCliente(l.t, l.u, r.comanda, 'via', null, null, 'cliente', null, { documento: 'retirada', reimpressao: true });
      expect(re.enfileirados).toBe(1);
    });
  });
});
