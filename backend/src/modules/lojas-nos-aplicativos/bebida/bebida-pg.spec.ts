import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../../auth/auth-user';
import { inserir } from '../../compras-prontas/compras-prontas.semente.teste-spec';
import { PIN, PIN_ERRADO, recusado, URL_PG, type Bancada, type Casa } from '../aplicativos.semente.teste-spec';
import { abrirAsBebidas, HOJE, type AsBebidas, type NovaCasa } from './bebida.semente.teste-spec';
import type { BebidaPelaInternetService } from './bebida.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A BEBIDA ALCOÓLICA PELA INTERNET no Postgres de verdade: a lista do protótipo pelo cadastro e pelas vendas, a escolha do presidente com o PIN, o que
// ainda se pode mudar depois da data, a marca de cada produto e o "pedir documento" na via. Tudo com a chave da frente DESLIGADA: a regra vale para
// toda empresa. O relógio é o do teste; o PIN e a versão, os do banco.

const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('bebida-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

descrever('a bebida alcoólica pela internet (Postgres)', () => {
  let bebidas: AsBebidas;
  let b: Bancada;
  let s: BebidaPelaInternetService;
  const agora = (quando: string) => bebidas.agora(quando);
  const novaCasa = (lojas?: string[]) => bebidas.novaCasa(lojas);
  beforeAll(async () => {
    bebidas = await abrirAsBebidas('bebida_internet');
    ({ b, s } = bebidas);
  }, 180_000);
  beforeEach(() => agora(HOJE));
  afterAll(() => bebidas?.fechar());

  const naTela = (q: Awaited<ReturnType<BebidaPelaInternetService['ler']>>) => q.bebidas.map((x) => [x.nome, x.situacao, x.onde.join(' '), x.vendeu]);
  const escolha = async (casa: Casa) => (await b.q('select escolha, versao, quem_nome from bebida_internet where tenant_id = $1', [casa.t]))[0] ?? null;

  describe('o que a tela mostra', () => {
    let casa: Casa;
    let id: NovaCasa['id'];
    let presidente: AuthUser;
    let gerente: AuthUser;
    beforeAll(async () => {
      agora(HOJE);
      ({ casa, id, presidente } = await novaCasa(['Loja Centro', 'Loja Norte']));
      gerente = await casa.pessoa('Gil', 'gerente', { unidade: casa.lojas[1] });
      const [centro, norte] = casa.lojas;
      const dia = (d: string) => new Date(`2027-01-${d}T20:00:00-03:00`);
      await casa.venda(centro, dia('05'), 'cardapio', [{ produto: id.long, quantidade: 6, preco: 12 }, { produto: id.suco, quantidade: 2, preco: 9 }]);
      await casa.venda(norte, dia('06'), 'ifood', [{ produto: id.long, quantidade: 4, preco: 12 }, { produto: id.combo, quantidade: 1, preco: 38 }]);
      await casa.venda(centro, dia('07'), 'whatsapp', [{ produto: id.garrafa, quantidade: 1, preco: 80 }]);
      // O balcão, o totem, o cancelado e o de dois meses atrás não são venda da internet em 30 dias.
      await casa.venda(centro, dia('08'), null, [{ produto: id.long, quantidade: 50, preco: 12 }]);
      await casa.venda(centro, dia('08'), 'totem', [{ produto: id.long, quantidade: 50, preco: 12 }]);
      await casa.venda(centro, dia('08'), 'cardapio', [{ produto: id.long, quantidade: 50, preco: 12 }], 'cancelado');
      await casa.venda(centro, new Date('2026-11-20T20:00:00-03:00'), 'cardapio', [{ produto: id.long, quantidade: 50, preco: 12 }]);
    });

    it('as bebidas com onde vende e quanto saiu pela internet; a comida com álcool e o suco não são assunto daqui', async () => {
      const q = await s.ler(presidente, null);
      expect(naTela(q)).toEqual([
        ['Caipirinha de limão', 'falta', 'loja cardapio ifood 99food', 0],
        ['Cerveja long neck', 'net', 'loja cardapio ifood 99food', 10],
        ['Combo do happy hour', 'net', 'loja cardapio', 1],
        ['Vinho da casa, garrafa', 'net', 'loja cardapio', 1],
        ['Chope 300 ml', 'loja', 'loja', 0],
        ['Cerveja sem álcool', 'sem', 'loja cardapio ifood', 0],
      ]);
      expect(q).toMatchObject({
        presidente: true, loja: null, ultimoDia: '2027-03-17', aPartirDe: '2027-03-18', faltam: 65, valendo: false, escolha: null, versao: 0, como: 'vende', podeEscolher: ['tirar', 'retirada', 'seguir'],
        cliente: 'Só para maiores de 18 anos. Pedimos documento com foto na entrega.',
        via: { pedeDocumento: true, texto: 'PEDIR DOCUMENTO COM FOTO. Se for menor, não entregue a bebida.' }, opcoesSoltas: { total: 0, primeiras: [] },
      });
      // Quem se marca é a cerveja, e não o combo que a leva.
      const doCombo = q.bebidas.find((x) => x.id === id.combo)!;
      expect([doCombo.leva, doCombo.podeMarcar, doCombo.resposta]).toEqual([['Cerveja long neck'], false, null]);
    });

    it('"o Mister lembra" só com quem receba o aviso, e só para o presidente', async () => {
      expect((await s.ler(presidente, null)).lembro).toBe(false);
      b.falsos.presidenteRecebe = true;
      try {
        expect([(await s.ler(presidente, null)).lembro, (await s.ler(gerente, casa.lojas[1])).lembro]).toEqual([true, false]);
        agora('2027-03-18T09:00:00-03:00');
        expect((await s.ler(presidente, null)).lembro).toBe(false);
      } finally {
        b.falsos.presidenteRecebe = false;
        agora(HOJE);
      }
    });

    it('o gerente vê a loja dele, sem nada para escolher; sem loja, a recusa diz o motivo', async () => {
      const q = await s.ler(gerente, casa.lojas[1]);
      expect(q).toMatchObject({ presidente: false, loja: 'Loja Norte', podeEscolher: [] });
      expect(q.bebidas.find((x) => x.id === id.long)!.vendeu).toBe(4);
      expect(await recusado(s.ler(gerente, null))).toMatchObject({ status: 403, code: 'SEM_LOJA' });
      expect(await recusado(s.escolher(gerente, casa.lojas[1], { escolha: 'tirar', versao: 0, pin: PIN }))).toMatchObject({ status: 403, code: 'SO_PRESIDENTE' });
      expect(await recusado(s.via(gerente, casa.lojas[1], { ligado: false }))).toMatchObject({ status: 403, code: 'SO_PRESIDENTE' });
      expect(await recusado(s.paginaDoPin(gerente))).toMatchObject({ status: 403, code: 'SO_PRESIDENTE' });
    });

    it('sem cardápio digital no ar, a bebida não está nele; e o produto de outra loja não aparece', async () => {
      const outra = await novaCasa(['Loja Leste', 'Loja Oeste']);
      await b.q('update cardapio_config set ativo = false where tenant_id = $1', [outra.casa.t]);
      await b.q('update produto set unidade_id = $2 where id = $1', [outra.id.garrafa, outra.casa.lojas[0]]);
      const q = await s.ler(outra.presidente, outra.casa.lojas[1]);
      expect(naTela(q).map(([nome, situacao, onde]) => `${nome}: ${situacao}, ${onde}`)).toEqual([
        'Caipirinha de limão: falta, loja ifood 99food', 'Cerveja long neck: net, loja ifood 99food', 'Chope 300 ml: loja, loja', 'Combo do happy hour: loja, loja', 'Cerveja sem álcool: sem, loja ifood',
      ]);
    });

    it('a opção com nome de bebida que não é produto nenhum aparece à parte; a ligada, a de insumo respondido e o molho, não', async () => {
      const outra = await novaCasa();
      const t = outra.casa.t;
      const grupo = await inserir(b.q, 'complemento_grupo', { tenant_id: t, produto_id: outra.id.combo, nome: 'Escolha a bebida', tipo: 'escolha' });
      const vodca = await inserir(b.q, 'item_estoque', { tenant_id: t, nome: 'Vodca', alcool: 'sim' });
      const opcao = (nome: string, mais: Record<string, unknown> = {}) => inserir(b.q, 'complemento_opcao', { tenant_id: t, grupo_id: grupo, nome, ...mais });
      await opcao('Heineken 330 ml');
      await opcao('Taça de vinho');
      await opcao('Long neck do dia', { codigo_pdv: 'B2' });
      await opcao('Dose de vodca', { item_id: vodca });
      await opcao('Molho de cerveja');
      await opcao('Guaraná');
      expect((await s.ler(outra.presidente, null)).opcoesSoltas).toEqual({
        total: 2, primeiras: [{ nome: 'Heineken 330 ml', produto: 'Combo do happy hour' }, { nome: 'Taça de vinho', produto: 'Combo do happy hour' }],
      });
    });
  });

  describe('a escolha do presidente', () => {
    it('sem o PIN, errado ou com a tela velha, nada é guardado; certo, fica com o nome, a versão e a trilha, e escolher igual não muda nada', async () => {
      const { casa, presidente } = await novaCasa();
      expect(await recusado(s.escolher(presidente, null, { escolha: 'tirar', versao: 0 }))).toMatchObject({ status: 400, code: 'FALTA_PIN' });
      expect(await recusado(s.escolher(presidente, null, { escolha: 'tirar', versao: 0, pin: PIN_ERRADO }))).toMatchObject({ status: 403, code: 'PIN_ERRADO', details: { restam: 4 } });
      expect(await recusado(s.escolher(presidente, null, { escolha: 'tirar', versao: 3, pin: PIN }))).toMatchObject({ status: 409, code: 'MUDOU' });
      expect(await recusado(s.escolher(presidente, null, { escolha: 'apagar', versao: 0, pin: PIN }))).toMatchObject({ status: 400 });
      expect(await recusado(s.escolher(presidente, null, { escolha: 'tirar', versao: 0, pin: PIN, loja: casa.lojas[0] }))).toMatchObject({ status: 400 });
      expect(await escolha(casa)).toBeNull();

      const q = await s.escolher(presidente, null, { escolha: 'tirar', versao: 0, pin: PIN });
      expect(q).toMatchObject({ escolha: { qual: 'tirar', quem: 'Paulo', versao: 1 }, versao: 1, como: 'vende', valendo: false });
      // Antes da data, nada sai do lugar.
      expect(q.bebidas.find((x) => x.nome === 'Cerveja long neck')!.onde).toContain('cardapio');
      await s.escolher(presidente, null, { escolha: 'tirar', versao: 1, pin: PIN });
      expect(await escolha(casa)).toEqual({ escolha: 'tirar', versao: 1, quem_nome: 'Paulo' });
      // Até a véspera, dá para mudar de ideia para qualquer lado.
      agora('2027-03-17T23:59:00-03:00');
      expect(await s.escolher(presidente, null, { escolha: 'seguir', versao: 1, pin: PIN })).toMatchObject({ faltam: 0, valendo: false, escolha: { qual: 'seguir', versao: 2 } });
      expect((await b.trilha(casa.t, 'escolheu_bebida%')).map((x) => x.detalhe)).toEqual([{ de: null, para: 'tirar' }, { de: 'tirar', para: 'seguir' }]);
    });

    it('depois da data só se aperta, e a recusa vem antes do PIN; quem nunca escolheu ainda escolhe', async () => {
      const { casa, presidente } = await novaCasa();
      await s.escolher(presidente, null, { escolha: 'retirada', versao: 0, pin: PIN });
      agora('2027-03-18T00:00:00-03:00');
      const q = await s.ler(presidente, null);
      expect(q).toMatchObject({ valendo: true, faltam: -1, como: 'so_retirada', podeEscolher: ['tirar', 'retirada'] });
      expect(await recusado(s.escolher(presidente, null, { escolha: 'seguir', versao: 1 }))).toMatchObject({ status: 409, code: 'SO_COM_CONFERENCIA' });
      const depois = await s.escolher(presidente, null, { escolha: 'tirar', versao: 1, pin: PIN });
      expect(depois).toMatchObject({ como: 'fora', podeEscolher: ['tirar'], escolha: { qual: 'tirar', versao: 2 } });
      // Saiu do cardápio digital, e só de lá. A que falta marcar continua onde estava.
      expect(naTela(depois).map(([nome, situacao, onde]) => `${nome}: ${situacao}, ${onde}`)).toEqual([
        'Caipirinha de limão: falta, loja cardapio ifood 99food', 'Cerveja long neck: net, loja ifood 99food', 'Combo do happy hour: net, loja', 'Vinho da casa, garrafa: net, loja', 'Chope 300 ml: loja, loja',
        'Cerveja sem álcool: sem, loja cardapio ifood',
      ]);
      expect(await escolha(casa)).toMatchObject({ escolha: 'tirar', versao: 2 });

      const semEscolha = await novaCasa();
      expect(await s.ler(semEscolha.presidente, null)).toMatchObject({ valendo: true, como: 'vende', escolha: null, podeEscolher: ['tirar', 'retirada', 'seguir'] });
    });

    it('com uma loja já na regra, a empresa inteira só aperta: a de Manaus vira uma hora depois', async () => {
      const { casa, presidente } = await novaCasa(['Loja Centro', 'Loja Manaus']);
      await b.q(`update unidade set timezone = 'America/Manaus' where id = $1`, [casa.lojas[1]]);
      await s.escolher(presidente, null, { escolha: 'tirar', versao: 0, pin: PIN });
      agora('2027-03-18T00:30:00-03:00');
      expect(await s.ler(presidente, casa.lojas[1])).toMatchObject({ valendo: true, faltam: -1 });
      expect(await recusado(s.escolher(presidente, casa.lojas[1], { escolha: 'retirada', versao: 1, pin: PIN }))).toMatchObject({ code: 'SO_COM_CONFERENCIA' });
    });

    it('dois presidentes ao mesmo tempo: vale a primeira, e a outra é avisada', async () => {
      const { casa, presidente } = await novaCasa();
      const socio = await casa.pessoa('Sônia', 'presidente', { pin: true });
      const vez = (c: any) => c.query('select pg_advisory_xact_lock(hashtext($1), 0)', [`lojas-nos-aplicativos:${casa.t}`]);
      const r = await b.comTudoNaFila(vez, 2, () => [
        s.escolher(presidente, null, { escolha: 'tirar', versao: 0, pin: PIN }), s.escolher(socio, null, { escolha: 'seguir', versao: 0, pin: PIN }),
      ]);
      expect(r.map((x) => (x.status === 'fulfilled' ? 'guardou' : (x.reason as any).getResponse().code)).sort()).toEqual(['MUDOU', 'guardou']);
      expect((await escolha(casa)).versao).toBe(1);
      expect(await b.trilha(casa.t, 'escolheu_bebida%')).toHaveLength(1);
    });
  });

  describe('a marca de cada produto', () => {
    const marcas = async (produto: string) => (await b.q('select alcool, bebida_alcoolica from produto where id = $1', [produto]))[0];

    it('tem álcool, é comida com álcool e não tem: cada resposta grava o que diz, com a trilha, e o gerente também responde', async () => {
      const { casa, id, presidente } = await novaCasa();
      const gerente = await casa.pessoa('Gil', 'gerente', { unidade: casa.lojas[0] });
      const q = await s.marcar(gerente, casa.lojas[0], id.caip, { resposta: 'tem' });
      expect(q.bebidas.find((x) => x.id === id.caip)).toMatchObject({ situacao: 'net', resposta: 'tem', podeMarcar: true });
      expect(await marcas(id.caip)).toEqual({ alcool: 'sim', bebida_alcoolica: true });

      // A resposta errada tem volta: ela continua na lista.
      await s.marcar(presidente, null, id.caip, { resposta: 'comida', visto: 'tem' });
      expect(await marcas(id.caip)).toEqual({ alcool: 'sim', bebida_alcoolica: false });
      expect((await s.ler(presidente, null)).bebidas.find((x) => x.id === id.caip)).toMatchObject({ situacao: 'comida', resposta: 'comida' });
      await s.marcar(presidente, null, id.caip, { resposta: 'nao', visto: 'comida' });
      expect(await marcas(id.caip)).toEqual({ alcool: 'nao', bebida_alcoolica: false });
      expect((await s.ler(presidente, null)).bebidas.find((x) => x.id === id.caip)).toMatchObject({ situacao: 'sem', resposta: 'nao' });
      expect((await b.trilha(casa.t, 'marcou_bebida%')).map((x) => x.detalhe)).toEqual([
        { nome: 'Caipirinha de limão', de: null, para: 'tem', alcool: { de: null, para: 'sim' } },
        { nome: 'Caipirinha de limão', de: 'tem', para: 'comida' },
        { nome: 'Caipirinha de limão', de: 'comida', para: 'nao', alcool: { de: 'sim', para: 'nao' } },
      ]);
    });

    it('quem já tinha a marca "contém álcool" guarda só a resposta nova; responder igual não grava de novo', async () => {
      const { casa, id, presidente } = await novaCasa();
      await s.marcar(presidente, null, id.long, { resposta: 'tem' });
      await s.marcar(presidente, null, id.long, { resposta: 'tem', visto: 'tem' });
      expect(await marcas(id.long)).toEqual({ alcool: 'sim', bebida_alcoolica: true });
      expect((await b.trilha(casa.t, 'marcou_bebida%')).map((x) => x.detalhe)).toEqual([{ nome: 'Cerveja long neck', de: null, para: 'tem' }]);
    });

    it('o produto que responde pelos insumos: o "não" que o insumo desmente é recusado, e sem ele fica só a resposta da bebida', async () => {
      const { casa, id, presidente } = await novaCasa();
      const insumo = await inserir(b.q, 'item_estoque', { tenant_id: casa.t, nome: 'Cachaça', alcool: 'sim' });
      await b.q('update produto set item_id = $2 where id = $1', [id.caip, insumo]);
      expect(await recusado(s.marcar(presidente, null, id.caip, { resposta: 'nao' }))).toMatchObject({ status: 409, code: 'ALCOOL_PELOS_INSUMOS' });
      expect(await marcas(id.caip)).toEqual({ alcool: null, bebida_alcoolica: null });
      await b.q('update item_estoque set alcool = null where id = $1', [insumo]);
      await s.marcar(presidente, null, id.caip, { resposta: 'nao' });
      expect(await marcas(id.caip)).toEqual({ alcool: null, bebida_alcoolica: false });
    });

    it('a tela velha, o produto de outra loja, de outra empresa ou apagado e o corpo com campo de fora não gravam nada', async () => {
      const { casa, id, presidente } = await novaCasa(['Loja Centro', 'Loja Norte']);
      const vizinha = await novaCasa();
      const gerente = await casa.pessoa('Gil', 'gerente', { unidade: casa.lojas[1] });
      await b.q('update produto set unidade_id = $2 where id = $1', [id.caip, casa.lojas[0]]);
      expect(await recusado(s.marcar(presidente, null, id.caip, { resposta: 'tem', visto: 'nao' }))).toMatchObject({ status: 409, code: 'MUDOU' });
      expect(await recusado(s.marcar(gerente, casa.lojas[1], id.caip, { resposta: 'tem' }))).toMatchObject({ status: 404 });
      expect(await recusado(s.marcar(presidente, null, vizinha.id.caip, { resposta: 'tem' }))).toMatchObject({ status: 404 });
      expect(await recusado(s.marcar(presidente, null, randomUUID(), { resposta: 'tem' }))).toMatchObject({ status: 404 });
      expect(await recusado(s.marcar(presidente, null, id.caip, { resposta: 'tem', alcool: 'nao' }))).toMatchObject({ status: 400 });
      expect(await recusado(s.marcar(presidente, null, id.caip, { resposta: 'talvez' }))).toMatchObject({ status: 400 });
      expect([await marcas(id.caip), await marcas(vizinha.id.caip)]).toEqual([{ alcool: null, bebida_alcoolica: null }, { alcool: null, bebida_alcoolica: null }]);
    });
  });

  describe('o "pedir documento" na via do entregador', () => {
    const linhas = (casa: Casa) => b.q('select unidade_id, cupom_layout as c from delivery_config where tenant_id = $1 order by unidade_id nulls first', [casa.t]);

    it('muda em todas as linhas que existem, sem criar nenhuma e sem tocar no resto do modelo do cupom', async () => {
      const { casa, presidente } = await novaCasa(['Loja Centro', 'Loja Norte']);
      await inserir(b.q, 'delivery_config', { tenant_id: casa.t, unidade_id: null, cupom_layout: { rodape: 'Volte sempre!' } });
      await inserir(b.q, 'delivery_config', { tenant_id: casa.t, unidade_id: casa.lojas[0], cupom_layout: {} });
      expect((await s.via(presidente, null, { ligado: false })).via.pedeDocumento).toBe(false);
      expect(await linhas(casa)).toEqual([{ unidade_id: null, c: { rodape: 'Volte sempre!', pedirDocumento: false } }, { unidade_id: casa.lojas[0], c: { pedirDocumento: false } }]);
      expect((await s.via(presidente, casa.lojas[1], { ligado: true })).via.pedeDocumento).toBe(true);
      expect((await b.trilha(casa.t, 'mudou_documento%')).map((x) => x.detalhe)).toEqual([{ de: true, para: false }, { de: false, para: true }]);
    });

    it('a empresa sem nenhuma linha ganha a da rede; e o corpo que não é sim ou não é recusado', async () => {
      const { casa, presidente } = await novaCasa();
      expect(await recusado(s.via(presidente, null, { ligado: 'não' }))).toMatchObject({ status: 400 });
      expect(await linhas(casa)).toEqual([]);
      await s.via(presidente, null, { ligado: false });
      expect(await linhas(casa)).toMatchObject([{ unidade_id: null, c: { pedirDocumento: false } }]);
    });
  });
});
