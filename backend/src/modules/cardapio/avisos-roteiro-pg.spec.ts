// O QUE O SERVIDOR RESPONDE NOS AVISOS AO CLIENTE, NO RÓTULO DO INSUMO, NO PACOTE DA ENTREGA E NO PRAZO DA ETIQUETA, para os roteiros de
// tela (`frontend/roteiros/avisos-ao-cliente.mjs` e `rotulo-e-etiqueta.mjs`): as duas lojas do protótipo
// (`mockups/regem-seguranca-dos-alimentos.html`), e cada chamada guardada em `avisos-respostas.json`. Em toda rodada esta spec confere que os
// campos guardados continuam os de agora (V47, ERR-1919), e o `npm run check:alimentos` compara o arquivo com as formas da tela. Para gravar
// de novo: GRAVAR_RESPOSTAS=1 com TEST_PG_URL.
import { randomUUID } from 'node:crypto';
import { doPrototipoDaSeguranca } from '../../common/prototipo-da-seguranca.teste-spec';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { lerPelaPorta } from '../cozinha/dto/cozinha.dto';
import { DeliveryService } from '../delivery/delivery.service';
import { PacoteDaEntregaController } from '../delivery/pacote-da-entrega.controller';
import { PacoteDaEntregaService } from '../delivery/pacote-da-entrega.service';
import { DesperdicioService } from '../desperdicio/desperdicio.service';
import { PrazoDaEtiquetaDto } from '../etiqueta-validade/dto/prazo-da-etiqueta.dto';
import { EtiquetaValidadeService } from '../etiqueta-validade/etiqueta-validade.service';
import { PrazosDaEtiquetaService } from '../etiqueta-validade/prazos-da-etiqueta.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { RotuloService } from '../rotulo/rotulo.service';
import { VendasService } from '../vendas/vendas.service';
import { abrirOCardapio, conferido, recusa } from './avisos-do-cardapio.teste-spec';
import { menuParaOPublico } from './menu-publico';

/* eslint-disable @typescript-eslint/no-explicit-any */

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('avisos-roteiro-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const TIPO: Record<string, string> = { pronto: 'pronta', maionese: 'maionese', moida: 'moida', verdura: 'verdura', doce: 'doce' };

descrever('as respostas que os roteiros dos avisos ao cliente usam (Postgres)', () => {
  let c: ReturnType<typeof abrirOCardapio>;
  const guardar = URL_PG ? respostasDoRoteiro('avisos-respostas.json') : () => undefined;
  const eventos = { emit: () => true } as any;

  beforeAll(() => {
    delete process.env.EDGE_MODE; // como a nuvem
    c = abrirOCardapio(URL_PG!);
  });
  afterAll(() => c?.fechar());

  it('Cadastros › Cardápio e Estoque › Produtos: os avisos de cada prato, o rótulo, a foto e as recusas', async () => {
    c.agora('2027-01-19 10:40');
    const nova = await c.empresa([{ nome: 'Loja Centro', uf: 'RJ' }]);
    guardar('avisos · nenhum produto', await c.produtos.alergenosDoCardapio(nova.t, null));
    await nova.prato('X-salada', { ficha: await nova.ficha('X-salada', [await nova.insumo('Pão')]) });
    await nova.prato('Cerveja lata', { ncm: '22030000', preco: 9 });
    guardar('avisos · nada marcado', await c.produtos.alergenosDoCardapio(nova.t, null));
    guardar('cardápio · nada marcado', menuParaOPublico(await c.cardapio.menu(await nova.publicar())));

    // ── as duas lojas do protótipo ──
    const r = await c.redeDoPrototipo();
    const ler = (loja: string | null, prato?: string) => c.produtos.alergenosDoCardapio(r.t, loja, prato);
    guardar('avisos · Loja Centro', await ler(r.centro));
    guardar('avisos · Loja Norte', await ler(r.norte));
    guardar('avisos · todas as lojas', await ler(null));
    guardar('prato · X-salada', await ler(r.centro, r.pratos.xsalada));
    guardar('cardápio · Loja Norte', menuParaOPublico(await c.cardapio.menu(await r.publicar())));
    guardar('produtos · lista', await c.produtos.listar(r.t, false, r.centro));
    guardar('produtos · categorias', await c.produtos.listarCategorias(r.t));
    guardar('produto · X-salada', await c.produtos.getOne(r.t, r.pratos.xsalada));
    const vinho = await r.insumo('Vinho tinto para cozinhar');
    // O único só desta loja: os outros são de todas, e de dentro de uma loja a marca deles não muda.
    await r.insumo('Pão de leite da casa', { unidadeId: r.centro, alergenos: conferido(['Trigo', 'Ovos', 'Leite']), marcas: ['Casa do Pão'] });
    guardar('estoque · itens', await c.estoque.listItens(r.t, false, r.centro));
    guardar('estoque · salvo', await r.mudarInsumo(vinho, { alcool: 'sim' }));
    const comMarcaNova = { marcas: ['Casa do Pão', 'Forno Novo'], estoqueMinimo: 0, alcool: 'nao' } as any;
    const deTodas = await recusa(c.estoque.updateItem(r.t, r.insumos.brioche, comMarcaNova, r.centro, r.marina as any));
    expect(deTodas.code).toBe('CADASTRO_DE_TODAS_AS_LOJAS');
    guardar('recusa · o cadastro é de todas as lojas', deTodas);

    // ── a foto do rótulo: o que ela lê, a que não mostra o aviso e a que não foi lida ──
    const foto = { buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]), mimetype: 'image/jpeg', originalname: 'rotulo.jpg', size: 6 } as any;
    const fotografar = (texto: string | null) =>
      new RotuloService({
        ligacaoParaFoto: async () => (texto === null ? null : { id: 'ligação de teste' }),
        analisar: async (...a: any[]) => a[4]({ resultados: [{ transcricao: texto, secoes: [] }] }),
      } as any).ler(r.t, r.centro, foto);
    guardar('foto · lida', await fotografar('Ingredientes: farinha de trigo, gergelim, ovo em pó. ALÉRGICOS: CONTÉM TRIGO E OVOS. PODE CONTER SOJA. CONTÉM GLÚTEN'));
    guardar('foto · sem aviso', await fotografar('Pão com gergelim 500 g'));
    guardar('foto · não deu', await fotografar(null));

    // ── o que se guarda ──
    const alcoolDoPrato = await recusa(r.mudarPrato(r.pratos.xsalada, { alcool: 'nao' }));
    expect(alcoolDoPrato.code).toBe('ALCOOL_PELOS_INSUMOS');
    guardar('recusa · o álcool é dos insumos', alcoolDoPrato);
    guardar('recusa · o insumo saiu', await recusa(c.estoque.conferirRotulo(r.t, randomUUID(), { alcool: 'nao' }, r.centro, r.marina as any)));
    guardar('rótulo · guardado', await c.estoque.conferirRotulo(r.t, r.insumos.paoGergelim, { alergenos: conferido(['Trigo', 'Leite', 'Ovos']), alcool: 'nao' }, r.centro, r.marina as any));
    guardar('avisos · o pão conferido', await ler(r.centro));
    guardar('prato · o pão conferido', await ler(r.centro, r.pratos.xsalada));
    guardar('produto · guardado', await r.mudarPrato(r.pratos.picante, { alergenosAjuste: conferido(['Soja']), alcool: 'nao' }));
    guardar('avisos · o molho marcado', await ler(r.centro));

    // ── os casos compridos, para as larguras: a ficha de nove insumos, o combo, a revenda, o selo que contradiz e duas categorias ──
    const linguica = await r.insumo('Linguiça de pernil temperada com pimenta-biquinho', { alergenos: conferido([], { podeConter: ['Soja', 'Leite'] }) });
    const farofa = await r.insumo('Farofa de banana com castanha-de-caju', { alergenos: conferido(['Castanha-de-caju', 'Trigo'], { podeConter: ['Amendoim'] }) });
    const chimichurri = await r.insumo('Chimichurri');
    const churrasco = await r.prato('Churrasco completo da casa para duas pessoas', {
      ficha: await r.ficha('Churrasco completo', [linguica, farofa, chimichurri, vinho, r.insumos.costela, r.insumos.cheddar, r.insumos.brioche, r.insumos.soja, r.insumos.batata]),
      cru: true,
      preco: 119,
    });
    await r.prato('Combo da casa', { leva: [r.pratos.xbacon, r.pratos.suco, churrasco], preco: 149 });
    await r.prato('Taça de sangria', { item: await r.insumo('Sangria pronta', { alcool: 'sim' }) });
    const rum = await r.insumo('Rum envelhecido', { alergenos: conferido() });
    await r.prato('Affogato com rum', { ficha: await r.ficha('Affogato com rum', [r.insumos.doceDeLeite, rum]) });
    const iogurte = await r.prato('Iogurte da casa', { ficha: await r.ficha('Iogurte da casa', [r.insumos.doceDeLeite]) });
    await c.q(`update produto set selos = '["S/ lactose"]'::jsonb where id = $1`, [iogurte]);
    const bebidas = await c.id(`insert into categoria_produto (tenant_id, nome) values ($1, 'Bebidas') returning id`, [r.t]);
    await c.q(`update produto set categoria_id = $2 where tenant_id = $1 and nome in ('Suco de laranja', 'Taça de sangria', 'Milk-shake de doce de leite')`, [r.t, bebidas]);
    const cheio = await ler(r.norte);
    const de = (nome: string) => cheio.produtos.find((p) => p.nome === nome) as any;
    expect(de('Churrasco completo da casa para duas pessoas').folhas).toHaveLength(9);
    expect([de('Affogato com rum').aviso, de('Affogato com rum').alcool.parece]).toEqual(['conferir', ['Rum envelhecido']]);
    expect(de('Iogurte da casa').seloContradiz).toContain('S/ lactose');
    guardar('avisos · o cardápio cheio', cheio);
  });

  it('o pacote da entrega: a regra de cada estado, como está em cada loja e o papel de teste', async () => {
    const r = await c.redeDoPrototipo();
    const producao = new ProducaoPedidoService(c.db, c.auditoria, eventos);
    const vendas = new VendasService(c.db, c.auditoria, eventos, producao, new FiscalService(c.db, c.auditoria), {} as any);
    const beneficio = () => new Proxy({}, { get: () => async () => undefined }) as any;
    const delivery = new DeliveryService(c.db, vendas, producao, beneficio(), beneficio(), eventos, { flashPedidos: () => undefined } as any);
    const tela = new PacoteDaEntregaController(new PacoteDaEntregaService(c.db, producao, delivery));
    const presidente = (await r.pessoa('Helena Prado', 'presidente', null)) as any;
    const impressora = (loja: string, nome: string, etiqueta: boolean) =>
      c.id(
        `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, conexao, dispositivo, faz_cupom, faz_etiqueta, linguagem_etiqueta)
         values ($1, $2, 'impressora', $3, $4, 'local', $3, $5, $6, $7) returning id`,
        [r.t, loja, nome, randomUUID(), !etiqueta, etiqueta, etiqueta ? 'zpl' : 'escpos'],
      );
    const ligar = (loja: string, etiquetadora: string | null) =>
      c.q(
        `insert into cozinha_config (id, tenant_id, unidade_id, frase_pacote, pacote_impressora_id) values (gen_random_uuid(), $1, $2, true, $3)
         on conflict (tenant_id, unidade_id) do update set frase_pacote = true, pacote_impressora_id = excluded.pacote_impressora_id`,
        [r.t, loja, etiquetadora],
      );

    guardar('pacote · Loja Centro', await tela.ler(r.marina as any, r.centro));
    guardar('pacote · da supervisão', await tela.ler((await r.pessoa('Rafael Souza', 'supervisao', r.centro)) as any, r.centro));
    const semImpressora = await recusa(tela.imprimirTeste(r.marina as any, r.centro, {}));
    expect(semImpressora.code).toBe('SEM_IMPRESSORA');
    guardar('recusa · sem impressora', semImpressora);
    await impressora(r.centro, 'Caixa delivery', false);
    await ligar(r.centro, null);
    const etiquetadora = await impressora(r.norte, 'Etiqueta do balcão', true);
    await ligar(r.norte, etiquetadora);
    guardar('pacote · as duas ligadas', await tela.ler(presidente, null));
    guardar('teste · na via', await tela.imprimirTeste(presidente, null, { lojaId: r.centro }));
    guardar('teste · na etiqueta', await tela.imprimirTeste(presidente, null, { lojaId: r.norte }));
    await c.q(`update equipamento set ativo = false where id = $1`, [etiquetadora]);
    guardar('pacote · a impressora saiu de uso', await tela.ler(presidente, r.norte));
  });

  it('Estoque › Etiquetas: os prazos ao lado do máximo do estado, cada mudança e a gaveta de gerar', async () => {
    const prazos = new PrazosDaEtiquetaService(c.db, c.auditoria);
    const etiquetas = new EtiquetaValidadeService(c.db, c.auditoria, eventos, new DesperdicioService(c.db));
    c.agora('2027-01-19 10:40');
    const e = await c.empresa([
      { nome: 'Loja Centro', uf: 'RJ' },
      { nome: 'Loja Norte', uf: 'SP' },
    ]);
    const [centro, norte] = e.lojas;
    guardar('prazos · nenhum', await prazos.ler(e.t, norte));

    // As sete etiquetas do protótipo, com os dois prazos do comprado pronto, a ficha técnica e o que ninguém disse que comida é.
    const produto = (nome: string, fechado: number | null, aberto: number | null, tipo: string | null, item: string | null = null) =>
      c.id(
        `insert into produto (tenant_id, nome, controla_validade, validade_fechado_dias, validade_aberto_dias, etiqueta, item_id)
         values ($1, $2, true, $3, $4, $5::jsonb, $6) returning id`,
        [e.t, nome, fechado, aberto, tipo && JSON.stringify({ tipo }), item],
      );
    const ids = new Map<string, string>();
    for (const [nome, dias, tipo] of doPrototipoDaSeguranca().etiquetas) ids.set(nome, await produto(nome, dias, null, TIPO[tipo]));
    guardar('prazos · antes da regra', await prazos.ler(e.t, norte));
    c.agora('2027-02-02 10:00');
    guardar('prazos · Loja Centro', await prazos.ler(e.t, centro));
    await produto('Ketchup', 180, 10, null, await e.insumo('Ketchup 5 kg'));
    await produto('Maionese de alho com ervas finas da casa', 3, 3, null);
    const doce = await e.ficha('Doce de leite da casa', []);
    await c.q(`update ficha_tecnica set validade_dias = 6, validade_aberto_dias = 2 where id = $1`, [doce]);
    const antes = await prazos.ler(e.t, norte);
    guardar('prazos · Loja Norte', antes);

    // ── a gaveta de gerar: as fontes (com o dia da loja), a lista e o modelo ──
    const mudar = (fonte: 'produto' | 'ficha', id: string, corpo: Record<string, unknown>) => prazos.mudar(e.marina as any, norte, fonte, id, lerPelaPorta(PrazoDaEtiquetaDto, corpo));
    const arroz = ids.get('Arroz cozido')!;
    guardar('etiquetas · geradas', await etiquetas.criar(e.t, e.marina.colaboradorId, { produtoId: arroz, tipoUso: 'novo', quantidade: 1, fabricacao: '2027-02-02' }, norte));
    guardar('etiquetas · fontes', { ...(await etiquetas.fontes(e.t, norte)), hoje: '2027-02-02' });
    guardar('etiquetas · lista', await etiquetas.listar(e.t, norte, true, { limite: 200 }, new Date('2027-02-02T13:00:00Z')));
    guardar('etiquetas · modelo', await etiquetas.getTemplate(e.t));

    // ── uma mudança por vez ──
    guardar('prazos · o arroz com 3 dias', await mudar('produto', arroz, { uso: 'fechado', de: 5, para: 3 }));
    const mudou = await recusa(mudar('produto', arroz, { uso: 'fechado', de: 5, para: 3 }));
    expect(mudou.status).toBe(409);
    guardar('recusa · o prazo mudou', mudou);
    guardar('prazos · o doce é doce', await mudar('ficha', doce, { tipo: 'doce' }));
    const ketchup = antes.prazos.find((p) => p.nome === 'Ketchup' && p.uso === 'aberto')!;
    guardar('prazos · o ketchup é do fabricante', await mudar('produto', ketchup.id, { uso: 'aberto', de: 10, fabricante: true }));
  });
});
