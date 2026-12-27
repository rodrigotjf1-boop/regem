import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import * as edgeAtivo from '../../common/edge-ativo';
import * as edgeComando from '../../common/edge-comando';
import { linhasDoPapel, noPapel } from '../../common/papel-da-impressora.teste-spec';
import { pedidoExterno } from '../../db/schema';
import { abrirOCardapio, conferido, recusa } from '../cardapio/avisos-do-cardapio.teste-spec';
import { CozinhaAjustesService } from '../cozinha/cozinha-ajustes.service';
import { AjustesDto, lerPelaPorta } from '../cozinha/dto/cozinha.dto';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
import { ADICIONAIS_PODEM_MUDAR, FRASE_DO_CONSUMO, FRASE_DO_LACRE } from './bloco-do-pacote';
import { CUPOM_PERFIS_PADRAO } from './cupom-perfis';
import { DeliveryService } from './delivery.service';
import { PacoteDaEntregaController } from './pacote-da-entrega.controller';
import { PacoteDaEntregaService } from './pacote-da-entrega.service';
import { blocoDaVia } from './pacote-da-via';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PACOTE DA ENTREGA NO PAPEL (mig 628), contra o Postgres real: o que sai é lido do trabalho gravado na fila de impressão, nos quatro
// caminhos que imprimem a via do delivery (o aceite, a reimpressão, o "PEDIDO ALTERADO" e a comanda do entregador), na nuvem e no servidor
// da loja, em 58 e em 80 mm. Desligado — e é assim que toda loja nasce —, a via é a de sempre.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('pacote-da-via-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

const FRASES = [FRASE_DO_CONSUMO, FRASE_DO_LACRE];

descrever('o pacote da entrega na via do pedido (Postgres)', () => {
  const c = abrirOCardapio(URL_PG!);
  const eventos = { emit: () => true } as any;
  const producao = new ProducaoPedidoService(c.db, c.auditoria, eventos);
  const vendas = new VendasService(c.db, c.auditoria, eventos, producao, new FiscalService(c.db, c.auditoria), {} as any);
  const beneficio = () => new Proxy({}, { get: () => async () => undefined }) as any;
  const delivery = new DeliveryService(c.db, vendas, producao, beneficio(), beneficio(), eventos, { flashPedidos: () => undefined } as any);
  const ajustes = new CozinhaAjustesService(c.db, c.auditoria, eventos);
  const tela = new PacoteDaEntregaController(new PacoteDaEntregaService(c.db, producao, delivery));

  const modoAntes = process.env.EDGE_MODE;
  const naLoja = () => void (process.env.EDGE_MODE = 'true');
  const naNuvem = () => void delete process.env.EDGE_MODE;

  let rede: Awaited<ReturnType<typeof c.redeDoPrototipo>>;
  let caixa: string;
  beforeAll(async () => {
    rede = await c.redeDoPrototipo();
    caixa = await impressora(rede.t, rede.norte, 'Caixa delivery');
  });
  beforeEach(() => {
    naLoja();
    c.agora('2027-01-19 10:40');
  });
  afterAll(async () => {
    if (modoAntes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = modoAntes;
    await c.fechar();
  });

  /** Uma impressora da loja: de cupom ou, com a linguagem dela, a etiquetadora. */
  const impressora = (t: string, loja: string | null, nome: string, linguagem: 'escpos' | 'zpl' | 'epl' = 'escpos', cupom = linguagem === 'escpos') =>
    c.id(
      `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, conexao, dispositivo, faz_cupom, faz_etiqueta, linguagem_etiqueta)
       values ($1, $2, 'impressora', $3, $4, 'local', $3, $5, $6, $7) returning id`,
      [t, loja, nome, `tok-${randomUUID()}`, cupom, !cupom, linguagem],
    );
  /** O ajuste da loja, como ele fica gravado em Configurações › Cozinha e alimentos. */
  const ajustar = (t: string, loja: string, frase: boolean, etiquetadora: string | null = null) =>
    c.q(
      `insert into cozinha_config (id, tenant_id, unidade_id, frase_pacote, pacote_impressora_id) values (gen_random_uuid(), $1, $2, $3, $4)
       on conflict (tenant_id, unidade_id) do update set frase_pacote = excluded.frase_pacote, pacote_impressora_id = excluded.pacote_impressora_id`,
      [t, loja, frase, etiquetadora],
    );

  interface Item {
    produto?: string | null;
    nome: string;
    escolhas?: { tipo: string; nome: string; produto?: string }[];
  }
  /** Um pedido de canal, já com a venda (ou sem ela, `semVenda`), como o aceite o deixa. */
  async function pedido(t: string, loja: string | null, itens: Item[], o: { tipo?: string; canal?: string; displayId?: string; semVenda?: boolean; doCanal?: unknown[] } = {}) {
    const comanda = o.semVenda ? null : await c.id(`insert into comanda (tenant_id, unidade_id, status, total, forma, senha) values ($1, $2, 'fechada', 60, 'pix', 30) returning id`, [t, loja]);
    for (const i of comanda ? itens : []) {
      const item = await c.id(
        `insert into comanda_item (tenant_id, comanda_id, produto_id, descricao, quantidade, preco_unitario) values ($1, $2, $3, $4, 1, 30) returning id`,
        [t, comanda, i.produto ?? null, i.nome],
      );
      for (const e of i.escolhas ?? [])
        await c.q(`insert into comanda_item_complemento (tenant_id, comanda_item_id, tipo, nome, produto_ref_id) values ($1, $2, $3, $4, $5)`, [t, item, e.tipo, e.nome, e.produto ?? null]);
    }
    const id = await c.id(
      `insert into pedido_externo (tenant_id, unidade_id, canal, display_id, numero, tipo, status, total, itens, comanda_id, cliente_nome, endereco, forma_pagamento, pago, criado_em)
       values ($1, $2, $3, $4, 4830, $5, 'em_producao', 60, $6::jsonb, $7, 'Cliente de teste', 'Rua das Flores, 10', 'pix', true, '2027-01-19T13:30:00Z') returning id`,
      [t, loja, o.canal ?? 'cardapio', o.displayId ?? null, o.tipo ?? 'entrega', JSON.stringify(o.doCanal ?? itens.map((i) => ({ produtoId: i.produto ?? null, descricao: i.nome, quantidade: 1, precoUnitario: 30 }))), comanda],
    );
    const [ped] = await c.db.select().from(pedidoExterno).where(eq(pedidoExterno.id, id));
    return { id, comanda, ped, t };
  }
  type Pedido = Awaited<ReturnType<typeof pedido>>;
  const doPrototipo = () => [
    { produto: rede.pratos.xbacon, nome: 'X-bacon especial' },
    { produto: rede.pratos.batata, nome: 'Batata com queijo' },
  ];

  const aceitar = (p: Pedido) => (delivery as any).imprimirCupomCaixaExterno(p.t, p.ped);
  const alterar = (p: Pedido) =>
    (delivery as any).imprimirViasDaAlteracao(
      p.t,
      p.ped,
      { itens: [], endereco: { de: 'Rua das Flores, 10', para: 'Rua do Sol, 20', referencia: null }, taxa: null, troco: null },
      new Set(),
      new Date('2027-01-19T13:40:00Z'),
      false,
    );
  /** Os papéis que entraram na fila desta empresa desde a última leitura, com a impressora de cada um. */
  const papeis = async (t: string): Promise<{ impressora: string; via: string; conteudo: string; comanda: string | null; loja: string | null }[]> => {
    const linhas = await c.q(
      `select e.nome as impressora, j.via, j.conteudo, j.comanda_id::text as comanda, j.unidade_id::text as loja
         from impressao_job j join equipamento e on e.id = j.equipamento_id where j.tenant_id = $1 order by j.criado_em, j.via, j.conteudo`,
      [t],
    );
    await c.q(`delete from impressao_job where tenant_id = $1`, [t]);
    return linhas;
  };
  const umPapel = async (t: string) => {
    const p = await papeis(t);
    expect(p).toHaveLength(1);
    return p[0];
  };
  /** As quatro vias do pedido, na ordem em que uma loja as imprime. */
  const asQuatro = async (p: Pedido): Promise<string[]> => {
    const vias: string[] = [];
    for (const imprimir of [
      () => aceitar(p),
      () => delivery.reimprimir(p.t, rede.marina.colaboradorId, p.id, caixa),
      () => alterar(p),
      () => delivery.imprimirCupomEntregador(p.t, p.ped.unidadeId, p.id),
    ]) {
      await imprimir();
      vias.push((await umPapel(p.t)).conteudo);
    }
    return vias;
  };
  /** As linhas do texto, sem as marcas do alinhamento e do negrito. */
  const linhas = (conteudo: string) => conteudo.split('\n').map((l) => l.replace(/^@[A-Z]+\d? ?/, '').trim());
  /** O bloco, da linha do traço que o abre até a frase do lacre. */
  const bloco = (conteudo: string): string[] => {
    const l = linhas(conteudo);
    const fim = l.indexOf(FRASE_DO_LACRE);
    if (fim < 0) return [];
    let inicio = fim;
    while (inicio >= 0 && !/^-{10,}$/.test(l[inicio])) inicio--;
    return l.slice(inicio + 1, fim + 1);
  };
  const O_BLOCO = ['Contém trigo, ovos, soja e leite', 'Alérgenos a conferir: Batata com queijo', ...FRASES];

  const modelo = (campos: unknown) =>
    c.q(`insert into delivery_config (tenant_id, unidade_id, cupom_perfis) values ($1, null, $2::jsonb)`, [rede.t, JSON.stringify({ entregador: { campos } })]);
  const semModelo = () => c.q(`delete from delivery_config where tenant_id = $1`, [rede.t]);

  describe('ligado e desligado', () => {
    it('toda loja nasce desligada: sem ajuste gravado, ou com ele desligado, a via é a mesma linha por linha', async () => {
      const p = await pedido(rede.t, rede.norte, doPrototipo());
      await aceitar(p);
      const semAjuste = (await umPapel(rede.t)).conteudo;
      await ajustar(rede.t, rede.norte, false);
      await aceitar(p);
      const desligado = (await umPapel(rede.t)).conteudo;
      await ajustar(rede.t, rede.norte, true);
      await aceitar(p);
      const ligado = (await umPapel(rede.t)).conteudo;
      expect(desligado).toBe(semAjuste);
      expect(bloco(desligado)).toEqual([]);
      expect(bloco(ligado)).toEqual(O_BLOCO);
      // Tirando o bloco e o traço que o separa, a via ligada é a de sempre.
      const l = ligado.split('\n');
      const fim = l.findIndex((x) => x.endsWith(FRASE_DO_LACRE));
      expect([...l.slice(0, fim - O_BLOCO.length), ...l.slice(fim + 1)].join('\n')).toBe(desligado);
    });

    it('byte a byte: desligada, a via é a do modelo sem o campo novo, de fábrica e com o modelo da loja, em 58 e em 80 mm', async () => {
      await ajustar(rede.t, rede.norte, false);
      const p = await pedido(rede.t, rede.norte, doPrototipo());
      const deAntes = { ...CUPOM_PERFIS_PADRAO.entregador, campos: CUPOM_PERFIS_PADRAO.entregador.campos.filter((x) => x.key !== 'pacote') };
      expect(deAntes.campos).toHaveLength(CUPOM_PERFIS_PADRAO.entregador.campos.length - 1);
      const noPapelDosDois = (vias: string[]) => noPapel(vias.flatMap((conteudo) => [{ conteudo, largura: 58 as const }, { conteudo, largura: 80 as const }]));
      for (const campos of [null, [{ key: 'itens', negrito: true }, { key: 'nomeLoja' }, { key: 'linha_tracejada' }, { key: 'totalGeral', escala: 2 }, { key: 'avisoFiscal' }]]) {
        await semModelo();
        if (campos) await modelo(campos);
        const agora = await asQuatro(p);
        const comOModeloDeAntes = jest.replaceProperty(CUPOM_PERFIS_PADRAO, 'entregador', deAntes);
        const antes = await asQuatro(p);
        comOModeloDeAntes.restore();
        expect(agora).toEqual(antes);
        expect(noPapelDosDois(agora)).toEqual(noPapelDosDois(antes));
      }
      await semModelo();
    });

    it('o ajuste é de cada loja: ligar numa não liga na outra, e a venda sem loja só usa o da loja única', async () => {
      await ajustar(rede.t, rede.norte, true);
      const caixaDoCentro = await impressora(rede.t, rede.centro, 'Caixa centro');
      const noCentro = await pedido(rede.t, rede.centro, doPrototipo());
      await aceitar(noCentro);
      expect(bloco((await umPapel(rede.t)).conteudo)).toEqual([]);
      await c.q(`delete from equipamento where id = $1`, [caixaDoCentro]);
      // Com duas lojas na empresa, a venda sem loja não diz de qual é.
      expect(await blocoDaVia(c.db, { tenantId: rede.t, unidadeId: null, pedido: noCentro.ped, comandaId: noCentro.comanda })).toEqual({ naVia: [], etiquetas: [] });
      const outra = await c.empresa([{ nome: 'Loja única', uf: 'SP' }]);
      await ajustar(outra.t, outra.lojas[0], true);
      const p = await pedido(outra.t, null, [{ nome: 'Item solto' }]);
      expect((await blocoDaVia(c.db, { tenantId: outra.t, unidadeId: null, pedido: p.ped, comandaId: p.comanda })).naVia).toEqual(['Alérgenos: não informado', ...FRASES]);
      // Outra empresa pedindo com a loja desta não acha ajuste nenhum.
      expect((await blocoDaVia(c.db, { tenantId: outra.t, unidadeId: rede.norte, pedido: p.ped, comandaId: p.comanda })).naVia).toEqual([]);
    });
  });

  describe('os quatro caminhos da via', () => {
    beforeEach(() => ajustar(rede.t, rede.norte, true));

    it('o aceite, a reimpressão, o "PEDIDO ALTERADO" e a comanda do entregador levam o mesmo bloco, antes do aviso fiscal', async () => {
      const [aceite, reimpressa, alterada, doEntregador] = await asQuatro(await pedido(rede.t, rede.norte, doPrototipo()));
      for (const via of [aceite, reimpressa, alterada, doEntregador]) {
        expect(bloco(via)).toEqual(O_BLOCO);
        const l = linhas(via);
        expect(l.findIndex((x) => /fiscal/i.test(x))).toBeGreaterThan(l.indexOf(FRASE_DO_LACRE));
        expect(l.filter((x) => x === FRASE_DO_LACRE)).toHaveLength(1);
      }
      expect(linhas(alterada).slice(0, 2)).toEqual(['PEDIDO', 'ALTERADO']);
      expect(reimpressa).toBe(aceite);
    });

    it('na nuvem sai o mesmo papel; com o servidor da loja ligado, quem imprime é ele, e a nuvem não grava nada', async () => {
      const p = await pedido(rede.t, rede.norte, doPrototipo());
      await aceitar(p);
      const daLoja = (await umPapel(rede.t)).conteudo;
      naNuvem();
      const ativo = jest.spyOn(edgeAtivo, 'edgeAtivo').mockResolvedValue(false);
      try {
        await aceitar(p);
        expect((await umPapel(rede.t)).conteudo).toBe(daLoja);
        ativo.mockResolvedValue(true);
        await aceitar(p);
        expect(await papeis(rede.t)).toEqual([]);
      } finally {
        ativo.mockRestore();
      }
    });

    it('em 58 e em 80 mm, inteiro e sem passar da largura', async () => {
      const p = await pedido(rede.t, rede.norte, doPrototipo());
      await aceitar(p);
      const { conteudo } = await umPapel(rede.t);
      const [p58, p80] = noPapel([{ conteudo, largura: 58 }, { conteudo, largura: 80 }]).map(linhasDoPapel);
      for (const [papel, colunas] of [[p58, 32], [p80, 48]] as const) {
        const de = papel.findIndex((l) => l.includes('trigo, ovos'));
        const ate = papel.findIndex((l) => /fiscal/i.test(l));
        expect(de).toBeGreaterThan(0);
        const trecho = papel.slice(de, ate);
        expect(trecho.every((l) => l.length <= colunas)).toBe(true);
        const inteiro = trecho.map((l) => l.trim()).join(' ');
        for (const t of ['Contem trigo, ovos, soja e leite', 'Alergenos a conferir: Batata com queijo', 'Produto para consumo imediato.', 'Se o lacre estiver rompido, nao consuma.'])
          expect(inteiro).toContain(t);
      }
    });

    it('a retirada, a venda do balcão e o pedido do totem saem como sempre', async () => {
      await aceitar(await pedido(rede.t, rede.norte, doPrototipo(), { tipo: 'retirada' }));
      expect(bloco((await umPapel(rede.t)).conteudo)).toEqual([]);
      await aceitar(await pedido(rede.t, rede.norte, doPrototipo(), { canal: 'totem', tipo: 'retirada' }));
      expect(bloco((await umPapel(rede.t)).conteudo)).toEqual([]);
      const balcao = await pedido(rede.t, rede.norte, doPrototipo());
      await c.q(`delete from pedido_externo where id = $1`, [balcao.id]);
      await vendas.materializarCupomCaixa(rede.t, balcao.comanda!, null, 'balcao');
      expect(bloco((await umPapel(rede.t)).conteudo)).toEqual([]);
      // O pedido que virou retirada depois de aceito perde o bloco na via "AGORA É RETIRADA".
      const p = await pedido(rede.t, rede.norte, doPrototipo());
      await c.q(`update pedido_externo set tipo = 'retirada' where id = $1`, [p.id]);
      await vendas.materializarCupomCaixa(rede.t, p.comanda!, null, 'retirada');
      expect(bloco((await umPapel(rede.t)).conteudo)).toEqual([]);
    });
  });

  describe('o que o pacote contém', () => {
    beforeEach(() => ajustar(rede.t, rede.norte, true));
    const blocoDe = async (itens: Item[]) => {
      const p = await pedido(rede.t, rede.norte, itens);
      return (await blocoDaVia(c.db, { tenantId: rede.t, unidadeId: rede.norte, pedido: p.ped, comandaId: p.comanda })).naVia;
    };

    it('o prato sem informação aparece pelo nome, e o item sem produto também: nunca "não contém"', async () => {
      expect(await blocoDe([...doPrototipo().slice(0, 1), { produto: rede.pratos.picante, nome: 'Molho picante' }, { nome: 'Item do iFood sem ligação' }])).toEqual([
        'Contém trigo, ovos, soja e leite',
        'Alérgenos não informados: Molho picante, Item do iFood sem ligação',
        ...FRASES,
      ]);
    });

    it('o álcool do molho e o prato cru vão no pacote', async () => {
      expect(await blocoDe([{ produto: rede.pratos.costela, nome: 'Costelinha ao bourbon' }, { produto: rede.pratos.aoponto, nome: 'Hambúrguer ao ponto' }])).toEqual([
        'Contém trigo, soja, leite e álcool',
        'Cru ou mal passado: Hambúrguer ao ponto',
        'Alérgenos não informados: Costelinha ao bourbon',
        ...FRASES,
      ]);
    });

    it('o que o cliente escolheu dentro do combo e é um produto da loja conta como prato; o que se tira não conta', async () => {
      const combo = await rede.prato('Combo da casa', { ficha: await rede.ficha('Combo da casa', [rede.insumos.carne]) });
      expect(await blocoDe([{ produto: combo, nome: 'Combo da casa', escolhas: [{ tipo: 'opcao', nome: 'X-salada', produto: rede.pratos.xsalada }] }])).toEqual([
        'Contém trigo, ovos, soja e leite',
        'Alérgenos a conferir: X-salada',
        ADICIONAIS_PODEM_MUDAR,
        ...FRASES,
      ]);
      const comEscolha = (tipo: string, nome: string) => blocoDe([{ produto: rede.pratos.xbacon, nome: 'X-bacon especial', escolhas: [{ tipo, nome }] }]);
      expect(await comEscolha('remover', 'Cebola')).not.toContain(ADICIONAIS_PODEM_MUDAR);
      expect(await comEscolha('opcao', 'Sem cebola')).not.toContain(ADICIONAIS_PODEM_MUDAR);
      expect(await comEscolha('adicionar', 'Bacon extra')).toContain(ADICIONAIS_PODEM_MUDAR);
    });

    it('o pedido ainda sem venda usa os itens dele; o adicional que o canal mandou em texto também avisa', async () => {
      const p = await pedido(rede.t, rede.norte, [], {
        semVenda: true,
        doCanal: [{ produtoId: rede.pratos.xbacon, descricao: 'X-bacon especial', quantidade: 1, precoUnitario: 30, complementos: '2x Bacon extra' }],
      });
      await delivery.imprimirCupomEntregador(rede.t, rede.norte, p.id);
      expect(bloco((await umPapel(rede.t)).conteudo)).toEqual(['Contém trigo, ovos, soja e leite', ADICIONAIS_PODEM_MUDAR, ...FRASES]);
    });

    it('a empresa que nunca marcou nada e ligou a frase diz "não informado", com as duas frases', async () => {
      const e = await c.empresa([{ nome: 'Loja nova', uf: 'SP' }]);
      await impressora(e.t, e.lojas[0], 'Caixa');
      await ajustar(e.t, e.lojas[0], true);
      await aceitar(await pedido(e.t, e.lojas[0], [{ produto: await e.prato('Pastel'), nome: 'Pastel' }]));
      expect(bloco((await umPapel(e.t)).conteudo)).toEqual(['Alérgenos: não informado', ...FRASES]);
    });

    it('é a mesma conta dos avisos do prato: o rótulo conferido hoje muda o próximo pacote', async () => {
      const licor = await rede.insumo('Licor de café', { alcool: 'sim' });
      const pudim = await rede.prato('Pudim de licor', { ficha: await rede.ficha('Pudim de licor', [licor]) });
      expect(await blocoDe([{ produto: pudim, nome: 'Pudim de licor' }])).toEqual(['Contém álcool', 'Alérgenos não informados: Pudim de licor', ...FRASES]);
      await rede.mudarInsumo(licor, { alergenos: conferido(['Leite']) });
      expect(await blocoDe([{ produto: pudim, nome: 'Pudim de licor' }])).toEqual(['Contém leite e álcool', ...FRASES]);
    });
  });

  describe('o modelo da via que a loja gravou', () => {
    beforeEach(() => ajustar(rede.t, rede.norte, true));
    afterEach(semModelo);

    it('o modelo de antes, sem o campo, ganha o bloco no lugar de fábrica só com a frase ligada', async () => {
      await modelo([{ key: 'nomeLoja' }, { key: 'itens' }, { key: 'bandeiras' }, { key: 'avisoFiscal' }, { key: 'qrcode' }]);
      const p = await pedido(rede.t, rede.norte, doPrototipo());
      await aceitar(p);
      expect(bloco((await umPapel(rede.t)).conteudo)).toEqual(O_BLOCO);
      await ajustar(rede.t, rede.norte, false);
      await aceitar(p);
      expect((await umPapel(rede.t)).conteudo).not.toMatch(/consumo imediato|lacre/);
    });

    it('a loja escolhe o lugar e o estilo; esconder no modelo não tira a frase de quem a ligou', async () => {
      await modelo([{ key: 'pacote', visivel: false, alinhamento: 'esquerda', negrito: false }, { key: 'itens' }, { key: 'avisoFiscal' }]);
      await aceitar(await pedido(rede.t, rede.norte, doPrototipo()));
      const { conteudo } = await umPapel(rede.t);
      const l = linhas(conteudo);
      expect(bloco(conteudo)).toEqual(O_BLOCO);
      expect(l.indexOf(FRASE_DO_LACRE)).toBeLessThan(l.findIndex((x) => /X-BACON ESPECIAL/i.test(x)));
      expect(conteudo.split('\n').find((x) => x.endsWith(FRASE_DO_LACRE))).not.toMatch(/^@C/);
    });
  });

  describe('na etiquetadora', () => {
    let etiquetadora: string;
    beforeAll(async () => {
      etiquetadora = await impressora(rede.t, rede.norte, 'Etiquetas do pacote', 'zpl');
      await c.q(`insert into etiqueta_template (tenant_id, nome, tamanho, padrao) values ($1, 'Da loja', '60x40', true)`, [rede.t]);
    });

    it('com uma escolhida, o bloco sai nela, junto com a via, que volta a ser a de sempre', async () => {
      const p = await pedido(rede.t, rede.norte, doPrototipo(), { canal: 'ifood', displayId: '6214' });
      await ajustar(rede.t, rede.norte, false);
      await aceitar(p);
      const deSempre = (await umPapel(rede.t)).conteudo;
      await ajustar(rede.t, rede.norte, true, etiquetadora);
      await aceitar(p);
      const saiu = await papeis(rede.t);
      expect(saiu.map((x) => [x.impressora, x.via]).sort()).toEqual([
        ['Caixa delivery', 'cliente'],
        ['Etiquetas do pacote', 'etiqueta'],
      ]);
      expect(saiu.find((x) => x.via === 'cliente')!.conteudo).toBe(deSempre);
      const etiqueta = saiu.find((x) => x.via === 'etiqueta')!;
      expect(etiqueta).toMatchObject({ comanda: p.comanda, loja: rede.norte });
      const [tamanho, ...resto] = etiqueta.conteudo.split('\n');
      expect(tamanho).toBe('@ETIQUETA:60x40');
      const inteiro = resto.map((x) => x.replace(/^@B/, '')).join(' ');
      for (const t of ['Pedido 4830', 'iFood 6214', 'Contém trigo, ovos, soja e leite', ...FRASES]) expect(inteiro).toContain(t);
    });

    it('a alteração manda a via nova ao caixa e a etiqueta nova à etiquetadora, sem confundir as duas', async () => {
      await ajustar(rede.t, rede.norte, true, etiquetadora);
      const p = await pedido(rede.t, rede.norte, doPrototipo());
      await aceitar(p);
      await c.q(`update impressao_job set status = 'impresso', impresso_em = now(), conteudo = 'a de antes' where tenant_id = $1`, [rede.t]);
      await alterar(p);
      const novas = (await papeis(rede.t)).filter((x) => x.conteudo !== 'a de antes');
      expect(novas.map((x) => [x.impressora, x.via]).sort()).toEqual([
        ['Caixa delivery', 'cliente'],
        ['Etiquetas do pacote', 'etiqueta'],
      ]);
      expect(novas.map((x) => [x.via, x.conteudo.includes('ALTERADO')]).sort()).toEqual([
        ['cliente', true],
        ['etiqueta', false],
      ]);
      await delivery.imprimirCupomEntregador(rede.t, rede.norte, p.id);
      expect((await papeis(rede.t)).map((x) => x.via).sort()).toEqual(['cliente', 'etiqueta']);
    });

    it('a comanda do entregador não repete a etiqueta do aceite; a que falhou, a descartada e a que nunca saiu, ela manda', async () => {
      const daComanda = (p: Pedido) => delivery.imprimirCupomEntregador(p.t, p.ped.unidadeId, p.id);
      /** Quantas vias e quantas etiquetas esta venda tem na fila. */
      const naFila = async (p: Pedido) =>
        (await c.q(`select count(*) filter (where via = 'cliente')::int as vias, count(*) filter (where via = 'etiqueta')::int as etiquetas from impressao_job where comanda_id = $1`, [p.comanda]))[0];
      const situacao = (p: Pedido, status: string) => c.q(`update impressao_job set status = $2 where comanda_id = $1 and via = 'etiqueta'`, [p.comanda, status]);
      await ajustar(rede.t, rede.norte, true, etiquetadora);
      const p = await pedido(rede.t, rede.norte, doPrototipo());
      await aceitar(p);
      await daComanda(p);
      expect(await naFila(p)).toEqual({ vias: 2, etiquetas: 1 });
      await situacao(p, 'impresso');
      await daComanda(p);
      expect(await naFila(p)).toEqual({ vias: 3, etiquetas: 1 });
      await situacao(p, 'erro');
      await daComanda(p);
      expect(await naFila(p)).toEqual({ vias: 4, etiquetas: 2 });
      await situacao(p, 'descartado');
      await daComanda(p);
      expect(await naFila(p)).toEqual({ vias: 5, etiquetas: 3 });
      // Quem pede de novo, ou muda o pedido, recebe sempre a etiqueta nova.
      await delivery.reimprimir(p.t, rede.marina.colaboradorId, p.id, caixa);
      await alterar(p);
      expect((await naFila(p)).etiquetas).toBe(5);

      // Ligado depois do aceite: a venda ainda não tem etiqueta, e a de outra venda não conta por ela.
      await ajustar(rede.t, rede.norte, false);
      const depois = await pedido(rede.t, rede.norte, doPrototipo());
      await aceitar(depois);
      expect(await naFila(depois)).toEqual({ vias: 1, etiquetas: 0 });
      await ajustar(rede.t, rede.norte, true, etiquetadora);
      await daComanda(depois);
      expect(await naFila(depois)).toEqual({ vias: 2, etiquetas: 1 });
      // Sem etiquetadora, o bloco continua nas duas vias.
      await papeis(rede.t);
      await ajustar(rede.t, rede.norte, true);
      await aceitar(p);
      await daComanda(p);
      expect((await papeis(rede.t)).map((x) => [x.via, bloco(x.conteudo)])).toEqual([
        ['cliente', O_BLOCO],
        ['cliente', O_BLOCO],
      ]);
    });

    it('desligada, sem endereço, de outra loja ou excluída, ela não segura a frase: o bloco volta para a via', async () => {
      await ajustar(rede.t, rede.norte, true, etiquetadora);
      const p = await pedido(rede.t, rede.norte, doPrototipo());
      for (const [estraga, conserta] of [
        [`ativo = false`, `ativo = true`],
        [`dispositivo = null`, `dispositivo = 'Etiquetas do pacote'`],
        [`unidade_id = '${rede.centro}'`, `unidade_id = '${rede.norte}'`],
      ]) {
        await c.q(`update equipamento set ${estraga} where id = $1`, [etiquetadora]);
        await aceitar(p);
        const so = await umPapel(rede.t);
        expect([estraga, so.via, bloco(so.conteudo)]).toEqual([estraga, 'cliente', O_BLOCO]);
        await c.q(`update equipamento set ${conserta} where id = $1`, [etiquetadora]);
      }
      await ajustar(rede.t, rede.norte, true, randomUUID());
      await aceitar(p);
      expect(bloco((await umPapel(rede.t)).conteudo)).toEqual(O_BLOCO);
    });
  });

  it('sem o ajuste, a via sai como sempre; sem os avisos, o pacote diz "não informado"; sem a etiqueta, o bloco vai na via', async () => {
    const dialeto = new PgDialect();
    /** O banco que não responde à consulta que tem o trecho. */
    const semResposta = (trecho: string) =>
      new Proxy(c.db, {
        get: (alvo: any, nome) =>
          nome === 'execute' ? (q: any) => (dialeto.sqlToQuery(q.getSQL()).sql.includes(trecho) ? Promise.reject(new Error('sem resposta')) : alvo.execute(q)) : alvo[nome],
      });
    const erros = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const p = await pedido(rede.t, rede.norte, doPrototipo());
    const com = (db: any) => blocoDaVia(db, { tenantId: rede.t, unidadeId: rede.norte, pedido: p.ped, comandaId: p.comanda });
    await ajustar(rede.t, rede.norte, true);
    expect(await com(semResposta('cozinha_config'))).toEqual({ naVia: [], etiquetas: [] });
    expect((await com(semResposta('from comanda_item'))).naVia).toEqual(['Alérgenos: não informado', ...FRASES]);
    await ajustar(rede.t, rede.norte, true, await impressora(rede.t, rede.norte, 'Etiqueta de reserva', 'epl'));
    expect(await com(semResposta('etiqueta_template'))).toEqual({ naVia: O_BLOCO, etiquetas: [] });
    const ditos = erros.mock.calls.map(([m]) => String(m));
    erros.mockRestore();
    expect(ditos).toEqual([
      'o ajuste do pacote não foi lido; a via sai sem o bloco: sem resposta',
      'os avisos do pacote não foram lidos; sai "não informado": sem resposta',
      'a etiqueta do pacote não foi montada; o bloco sai na via: sem resposta',
    ]);
  });

  describe('os ajustes (Configurações › Cozinha e alimentos)', () => {
    const mudar = (u: any, loja: string | null, corpo: unknown) => ajustes.mudar(u, loja, lerPelaPorta(AjustesDto, corpo)) as Promise<any>;
    const ler = (u: any, loja: string | null) => ajustes.ler(u, loja, {}) as Promise<any>;

    it('nascem de fábrica (avisar ligado, frase desligada, na via), gravam só o que mudou e a segunda aba é barrada', async () => {
      const e = await c.empresa([{ nome: 'Loja de São Paulo', uf: 'SP' }, { nome: 'Loja do Rio', uf: 'RJ' }]);
      const [sp, rio] = e.lojas;
      const daSp = await impressora(e.t, sp, 'Etiquetas', 'zpl');
      const cupom = await impressora(e.t, sp, 'Caixa');
      const daRede = await impressora(e.t, null, 'Da rede');
      const doRio = await impressora(e.t, rio, 'Caixa do Rio');
      const desligada = await impressora(e.t, sp, 'Velha');
      await c.q(`update equipamento set ativo = false where id = $1`, [desligada]);
      const dona = await e.pessoa('Presidente', 'presidente', null);

      const antes = await ler(dona, sp);
      expect(antes.ajustes).toMatchObject({ avisarEtiqueta: true, frasePacote: false, pacoteImpressoraId: null });
      expect(antes.opcoes.pacote).toMatchObject({
        obrigatoria: false,
        texto: 'A partir de 01/02, todo pacote leva o lacre e a frase.',
        ajuda: 'Sai na via do pacote. Em São Paulo, é obrigatória a partir de 01/02.',
      });
      // As etiquetadoras primeiro; a de outra loja e a desligada não aparecem.
      expect(antes.opcoes.pacote.impressoras).toEqual([
        { id: daSp, nome: 'Etiquetas', emUso: true },
        { id: cupom, nome: 'Caixa', emUso: true },
        { id: daRede, nome: 'Da rede', emUso: true },
      ]);

      const depois = await mudar(dona, sp, { versao: antes.ajustes.versao, frasePacote: true, pacoteImpressoraId: daSp });
      expect(depois.ajustes).toMatchObject({ avisarEtiqueta: true, frasePacote: true, pacoteImpressoraId: daSp, ligada: false });
      expect((await recusa(mudar(dona, sp, { versao: antes.ajustes.versao, avisarEtiqueta: false }))).code).toBe('AJUSTES_MUDARAM');
      expect((await mudar(dona, sp, { versao: depois.ajustes.versao, avisarEtiqueta: false })).ajustes).toMatchObject({ avisarEtiqueta: false, frasePacote: true, pacoteImpressoraId: daSp });
      // A outra loja segue como estava.
      expect((await ler(dona, rio)).ajustes).toMatchObject({ avisarEtiqueta: true, frasePacote: false, pacoteImpressoraId: null });
      expect((await ler(dona, rio)).opcoes.pacote.texto).toBe('Aqui a regra não pede o lacre. Ele ajuda quando o cliente diz que o pacote chegou aberto.');

      // A impressora de outra loja, a desligada e a que não existe são recusadas, sem gravar nada.
      const agora = await ler(dona, sp);
      for (const qual of [doRio, desligada, randomUUID()])
        expect(await recusa(mudar(dona, sp, { versao: agora.ajustes.versao, pacoteImpressoraId: qual }))).toMatchObject({ status: 400, code: 'IMPRESSORA_INVALIDA' });
      expect((await ler(dona, sp)).ajustes.pacoteImpressoraId).toBe(daSp);
      // A escolhida que saiu de uso continua à vista, marcada; e mudar outro ajuste não exige trocá-la.
      await c.q(`update equipamento set ativo = false where id = $1`, [daSp]);
      const fora = await ler(dona, sp);
      expect(fora.ajustes.pacoteImpressoraId).toBe(daSp);
      expect(fora.opcoes.pacote.impressoras[0]).toEqual({ id: daSp, nome: 'Etiquetas', emUso: false });
      expect((await mudar(dona, sp, { versao: fora.ajustes.versao, avisarEtiqueta: true })).ajustes.pacoteImpressoraId).toBe(daSp);
      // Excluída do cadastro, ela some da tela, e voltar para a via é um toque.
      await c.q(`delete from equipamento where id = $1`, [daSp]);
      const sem = await ler(dona, sp);
      expect(sem.ajustes.pacoteImpressoraId).toBeNull();
      expect((await mudar(dona, sp, { versao: sem.ajustes.versao, pacoteImpressoraId: null })).ajustes.pacoteImpressoraId).toBeNull();
    });

    it('a porta lê campo a campo: texto no lugar do sim ou não, e id que não é id, voltam recusados', async () => {
      for (const corpo of [{ frasePacote: 'true' }, { frasePacote: null }, { avisarEtiqueta: 1 }, { pacoteImpressoraId: 'caixa' }])
        expect(await recusa((async () => lerPelaPorta(AjustesDto, { versao: '0', ...corpo }))())).toMatchObject({ status: 400 });
    });
  });

  describe('o cartão "O pacote da entrega" e o papel de teste', () => {
    let dona: any;
    beforeAll(async () => {
      dona = await rede.pessoa('Presidente', 'presidente', null);
    });
    const testar = async (u: any, loja: string | null, corpo: unknown = {}) => tela.imprimirTeste(u, loja, corpo);

    it('diz a regra do estado, o que cada loja ligou e um exemplo com os pratos dela', async () => {
      const etiquetadora = await impressora(rede.t, rede.norte, 'Etiqueta do cartão', 'zpl');
      await ajustar(rede.t, rede.norte, true, etiquetadora);
      await ajustar(rede.t, rede.centro, false);
      const r = await tela.ler(dona, null);
      expect(r.regra).toMatchObject({ obrigatoria: false, texto: 'A partir de 01/02, todo pacote leva o lacre e a frase.' });
      expect(r.lojas).toEqual([
        { id: rede.centro, nome: 'Loja Centro', ligada: false, impressora: null, foraDeUso: false },
        { id: rede.norte, nome: 'Loja Norte', ligada: true, impressora: 'Etiqueta do cartão', foraDeUso: false },
      ]);
      expect(r.podeMudar).toBe(true);
      expect(r.exemplo.titulo).toBe('Pedido 4830');
      expect(r.exemplo.pratos).toHaveLength(2);
      expect(r.exemplo.linhas.slice(-2)).toEqual(FRASES);
      expect(r.exemplo.linhas[0]).toMatch(/^Contém /);
      // O gerente do Rio vê a loja dele, com a regra de lá.
      const doRio = await tela.ler(rede.marina as any, rede.centro);
      expect(doRio.lojas.map((l) => l.nome)).toEqual(['Loja Centro']);
      expect(doRio.regra).toMatchObject({ obrigatoria: false, texto: 'Aqui a regra não pede o lacre. Ele ajuda quando o cliente diz que o pacote chegou aberto.' });
      // A empresa sem prato nenhum tem o exemplo só com as frases.
      const vazia = await c.empresa([{ nome: 'Loja sem cardápio', uf: null }]);
      const v = await tela.ler(vazia.marina as any, vazia.lojas[0]);
      expect(v.exemplo).toMatchObject({ pratos: [], linhas: FRASES });
      expect(v.regra.texto).toMatch(/^Não sei o estado desta loja/);
      c.agora('2027-02-01 08:00');
      expect((await tela.ler(dona, rede.norte)).regra).toMatchObject({ obrigatoria: true, texto: 'Em São Paulo, todo pacote leva o lacre e a frase.' });
    });

    it('o teste sai onde o bloco vai sair, mesmo com a frase desligada, e diz em que impressora', async () => {
      await ajustar(rede.t, rede.norte, false);
      expect(await testar(dona, rede.norte)).toEqual({ impressoras: ['Caixa delivery'], aviso: null });
      const naVia = await umPapel(rede.t);
      expect(naVia).toMatchObject({ impressora: 'Caixa delivery', via: 'teste', comanda: null });
      expect(linhas(naVia.conteudo).slice(0, 2)).toEqual(['*** TESTE ***', 'Pacote da entrega']);
      expect(linhas(naVia.conteudo).slice(-2)).toEqual(FRASES);
      const etiquetadora = await impressora(rede.t, rede.norte, 'Etiqueta do teste', 'zpl');
      await ajustar(rede.t, rede.norte, true, etiquetadora);
      expect(await testar(dona, null, { lojaId: rede.norte })).toEqual({ impressoras: ['Etiqueta do teste'], aviso: null });
      const naEtiqueta = await papeis(rede.t);
      expect(naEtiqueta.map((x) => [x.impressora, x.via])).toEqual(naEtiqueta.map(() => ['Etiqueta do teste', 'etiqueta']));
      expect(naEtiqueta.map((x) => x.conteudo.replace(/\n@?B?/g, ' ')).join(' ')).toContain(FRASE_DO_LACRE);
    });

    it('pedido na nuvem com o servidor da loja ligado, o teste vai por ele, e a resposta não diz que saiu', async () => {
      naNuvem();
      const comandos: any[] = [];
      const espioes = [
        jest.spyOn(edgeAtivo, 'edgeAtivo').mockResolvedValue(true),
        jest.spyOn(edgeAtivo, 'lojasComEdgeAtivo').mockResolvedValue({ ativo: true, unidades: [rede.norte], semUnidade: false }),
        jest.spyOn(edgeComando, 'servidorDoPapel').mockResolvedValue(randomUUID()),
        jest.spyOn(edgeComando, 'enfileirarComandoEdge').mockImplementation(async (_db, _t, comando, o) => (comandos.push({ comando, ...o }), 1)),
      ];
      try {
        await ajustar(rede.t, rede.norte, true);
        expect((await testar(dona, rede.norte)).aviso).toMatch(/^Enviado ao servidor da loja/);
        const etiquetadora = await impressora(rede.t, rede.norte, 'Etiqueta da nuvem', 'zpl');
        await ajustar(rede.t, rede.norte, true, etiquetadora);
        expect((await testar(dona, rede.norte)).aviso).toBe('Quem imprime é o servidor da loja: confira se o papel saiu.');
        expect(comandos.map((x) => [x.comando, x.dados.via]).slice(0, 2)).toEqual([
          ['imprimir', 'teste'],
          ['imprimir', 'etiqueta'],
        ]);
        expect(comandos[1].dados.equipamentoId).toBe(etiquetadora);
        expect(await papeis(rede.t)).toEqual([]);
      } finally {
        for (const e of espioes) e.mockRestore();
      }
    });

    it('recusa com o motivo: sem loja escolhida, sem impressora, a loja de outra empresa e o corpo com campo a mais', async () => {
      expect(await recusa(testar(dona, null))).toMatchObject({ status: 400, code: 'ESCOLHA_A_LOJA' });
      expect(await recusa(testar(dona, null, { lojaId: rede.norte, frase: 'x' }))).toMatchObject({ status: 400 });
      const e = await c.empresa([{ nome: 'Sem impressora', uf: 'SP' }]);
      expect(await recusa(testar(e.marina, e.lojas[0]))).toMatchObject({ status: 409, code: 'SEM_IMPRESSORA' });
      expect(await recusa(testar(e.marina, e.lojas[0], { lojaId: rede.norte }))).toMatchObject({ status: 404 });
      expect(await papeis(rede.t)).toEqual([]);
    });
  });
});
