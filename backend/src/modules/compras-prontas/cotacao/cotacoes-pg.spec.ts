import { randomUUID } from 'node:crypto';
import { BadRequestException, Logger } from '@nestjs/common';
import type { AuthUser } from '../../../auth/auth-user';
import { respostasDoRoteiro } from '../../../common/respostas-do-roteiro.teste-spec';
import { semSorteio } from '../../../common/sem-sorteio.teste-spec';
import { FalhaDaIa } from '../../ia/ia-empresa.service';
import {
  abrirABancada, apagarOsJogos, CIDADE, deram, depois, inserir, recusa, semearALojaDoPrototipo, semearOsJogos, type Bancada, type LojaDoPrototipo,
} from '../compras-prontas.semente.teste-spec';
import { AGORA, type ChaveFornecedor } from '../compras-prontas.teste-spec';
import { comoATelaManda, montarOsServicos, RedeDeMentira, type Servicos } from '../envio/envio.bancada.teste-spec';
import type { CotacaoNaTela } from './cotacao.telas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A COTAÇÃO (F3, mig 623) contra Postgres de verdade, com a rede e a IA de mentira: nada sai daqui. O que se prova: o texto fica pronto e não
// sai sozinho; cada um recebe o mesmo, uma vez só, e nenhum pedido nasce disso; o que o fornecedor escreve não muda nada até uma pessoa anotar
// o preço; "Pedir com…" deixa um pedido pronto, sem prometer o mesmo produto duas vezes; e quem não vê valores não entra. Tudo inventado.
const doRoteiro = respostasDoRoteiro('cotacao-respostas.json');
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('cotacoes-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

const PIN = '482913';
const FRASE = 'girassol na varanda';
const CIDADE_DAQUI = CIDADE + 3;
const DIA = 24 * 60;

/** O que cada um respondeu, no protótipo. */
const RESPOSTAS = {
  mesa: { precoCentavos: 3990, unidade: 'kg', traz: null, freteCentavos: 0, chegaEm: '2027-01-14', pagaDias: 28, texto: 'Mantenho o preço da última nota. Entrego quinta.' },
  irmaos: { precoCentavos: 3680, unidade: 'kg', traz: null, freteCentavos: 3500, chegaEm: '2027-01-15', pagaDias: 14, texto: 'Fechando hoje no Pix desta chave nova, tiro 5%.' },
  queijos: { precoCentavos: 3750, unidade: 'kg', traz: null, freteCentavos: 0, chegaEm: '2027-01-20', pagaDias: 21, texto: 'Na sua região, só entrego às quartas, com pedido até segunda.' },
} as const;
type Cotado = keyof typeof RESPOSTAS;
const OS_TRES: Cotado[] = ['mesa', 'irmaos', 'queijos'];

descrever('a cotação (Postgres)', () => {
  const [T, V] = [randomUUID(), randomUUID()];
  const ia = { pedir: jest.fn() };
  let bancada: Bancada;
  let p: LojaDoPrototipo;
  let rede: RedeDeMentira;
  let s: Servicos;
  let [renata, bruna, paula, lia, vera] = [] as unknown as AuthUser[];

  const q = (texto: string, valores: unknown[] = []) => bancada.q(texto, valores);

  beforeAll(async () => {
    bancada = await abrirABancada('cotacoes-pg', { envio: true });
    process.env.RESEND_API_KEY = 're_de_mentira';
    rede = new RedeDeMentira();
    s = montarOsServicos(bancada.db, rede, ia);
    await q(`insert into empresa (id, nome) values ($1, 'Burger da Praça'), ($2, 'Vizinha de Teste')`, [T, V]);
    p = await semearALojaDoPrototipo(q, T, CIDADE_DAQUI);
    await semearOsJogos(q, CIDADE_DAQUI);
    renata = await bancada.pessoa(T, 'Renata', 'presidente', null);
    bruna = await bancada.pessoa(T, 'Bruna', 'gerente', p.centro);
    paula = await bancada.pessoa(T, 'Paula', 'gerente', p.centro, true);
    lia = await bancada.pessoa(T, 'Lia', 'gerente', p.norte, true);
    await inserir(q, 'unidade', { tenant_id: V, nome: 'Única' });
    vera = await bancada.pessoa(V, 'Vera', 'presidente', null);
    for (const u of [renata, paula]) await q(`update colaborador set email = $2 where id = $1`, [u.colaboradorId, `${u.nome!.toLowerCase()}@loja.test`]);
    await bancada.comPin(renata, PIN, FRASE);
    await bancada.comPin(paula, PIN, FRASE);
  });
  afterAll(async () => {
    if (!bancada) return;
    await apagarOsJogos(q, CIDADE_DAQUI).catch(() => undefined);
    await bancada.fechar([T, V]);
  });

  // ─── Os passos de cada teste ─────────────────────────────────────────────

  let marca = 0;
  let desfazer: (() => Promise<unknown>)[] = [];
  let registros: string[] = [];
  /** O pedido pronto da Boa Mesa, o nº 6, com 10 caixas de muçarela; e o da Bebidas Litoral, o nº 4. */
  let [litoral, mesa] = ['', ''];

  beforeEach(async () => {
    process.env.COMPRAS_PRONTAS = '1';
    ia.pedir.mockReset();
    rede.saidas = [];
    rede.noEmail = async () => rede.aceito();
    jest.spyOn(global, 'fetch').mockImplementation(rede.fetch as any);
    registros = [];
    for (const nivel of ['log', 'warn', 'error'] as const)
      jest.spyOn(Logger.prototype, nivel).mockImplementation((m: unknown) => void registros.push(String(m)));
    for (const t of ['compra_envio', 'compra_rascunho', 'compra_cotacao', 'compra_rascunho_loja', 'compra_item', 'compra_lista', 'compra_pin', 'compra_ajuste'])
      await q(`delete from ${t} where tenant_id = $1`, [T]);
    await q('insert into compra_ajuste (tenant_id, ultimo_numero, teto_dia_centavos) values ($1, 3, 250000)', [T]);
    const prontos = (await s.pedidos.listar(renata, p.centro, AGORA)).pedidos;
    [litoral, , mesa] = prontos.map((x) => x.id);
    expect(prontos.map((x) => x.numero)).toEqual([4, 5, 6]);
    marca = Number((await q('select coalesce(max(seq), 0) as seq from audit_log where tenant_id = $1', [T]))[0].seq);
  });
  afterEach(async () => {
    for (const volta of desfazer.reverse()) await volta();
    desfazer = [];
    jest.restoreAllMocks();
  });

  const de = (chaves: readonly ChaveFornecedor[]) => chaves.map((c) => p.fornecedor[c]);
  /** O "Escrever o texto" da muçarela aos três do protótipo. */
  const corpoDaCotacao = (mais: Record<string, unknown> = {}) => ({
    itemId: p.item.mucarela, quantidade: 40, unidade: 'kg', fornecedores: de(OS_TRES), chave: randomUUID(), ...mais,
  });
  const cotar = (mais: Record<string, unknown> = {}, quem = renata, minuto = 0) => s.cotacoes.criar(quem, p.centro, corpoDaCotacao(mais), depois(minuto));
  const ver = (id: string, minuto = 0, quem = renata) => s.cotacoes.ver(quem, p.centro, id, depois(minuto));
  const textoDe = (c: CotacaoNaTela, chave: ChaveFornecedor) => c.fornecedores.find((f) => f.fornecedor.id === p.fornecedor[chave])!;
  const anotar = (c: CotacaoNaTela, chave: Cotado, mais: Record<string, unknown> = {}, minuto = 30, quem = renata) => {
    const { rascunhoId, versao } = textoDe(c, chave);
    return s.cotacoes.anotar(quem, p.centro, c.id, rascunhoId, { versao, ...RESPOSTAS[chave], ...mais }, depois(minuto));
  };
  /** A comparação do protótipo: os três com preço. */
  const comOsTres = async (c?: CotacaoNaTela) => {
    let agora = c ?? (await cotar());
    for (const chave of OS_TRES) agora = await anotar(agora, chave);
    return agora;
  };
  const pedir = (c: CotacaoNaTela, chave: ChaveFornecedor, minuto = 40, quem = renata, versao = c.versao) =>
    s.cotacoes.pedir(quem, p.centro, c.id, { versao, rascunhoId: textoDe(c, chave).rascunhoId }, depois(minuto));

  const previa = (ids: readonly string[], minuto = 1, quem = renata) => s.envios.previa(quem, p.centro, { itens: ids.map((id) => ({ id })) }, depois(minuto));
  const mandar = (corpo: unknown, minuto = 1, quem = renata) => s.envios.mandar(quem, p.centro, corpo, depois(minuto));
  const mandarTudo = async (c: CotacaoNaTela, minuto = 1) => mandar(comoATelaManda(await previa(c.porMandar!.ids, minuto), { pin: PIN }), minuto);

  const verPedido = (id: string, minuto = 41, quem = renata) => s.pedidos.ver(quem, p.centro, id, depois(minuto));
  const prontos = async (minuto = 41) => (await s.pedidos.listar(renata, p.centro, depois(minuto))).pedidos.map((x) => [x.numero, x.fornecedor.nome, x.totalCentavos]);
  const nasceram = async () => Number((await q('select count(*) as n from compra_lista where tenant_id = $1', [T]))[0].n);
  const noBanco = async () => q('select situacao, versao from compra_cotacao where tenant_id = $1 order by criada_em, id', [T]);
  const trilha = () => q(`select acao, detalhe, entidade_id, unidade_id from audit_log where tenant_id = $1 and seq > $2 order by seq`, [T, marca]);
  /** O que se fez na cotação; a mensagem que saiu tem o passo dela. */
  const naCotacao = async () => (await trilha()).filter((x) => /cotacao/.test(x.acao) && x.acao !== 'mandou_cotacao');
  const passos = async () => (await naCotacao()).map((x) => x.acao);
  const mudarColuna = async (tabela: string, id: string, coluna: string, valor: unknown) => {
    const chave = tabela === 'compra_ajuste' ? 'tenant_id' : 'id';
    const [{ antes }] = await q(`select ${coluna} as antes from ${tabela} where ${chave} = $1`, [id]);
    desfazer.push(() => q(`update ${tabela} set ${coluna} = $2 where ${chave} = $1`, [id, antes]));
    await q(`update ${tabela} set ${coluna} = $2 where ${chave} = $1`, [id, valor]);
  };

  // ─── Escrever ────────────────────────────────────────────────────────────

  it('o diálogo já traz quanto falta, em que medida e a quem perguntar', async () => {
    const preparar = (chave: string) => s.cotacoes.preparar(renata, p.centro, p.item[chave], AGORA);
    const daMucarela = await preparar('mucarela');
    expect(daMucarela).toEqual({
      produto: { id: p.item.mucarela, nome: 'Muçarela' }, aberta: null, quantidade: 40, porque: 'É o que está no pedido pronto nº 6.', unidade: 'kg', embalagem: 'kg',
      inteira: false, acaba: 'quinta, 14/01', ate: 3,
      fornecedores: [{ id: p.fornecedor.mesa, nome: 'Distribuidora Boa Mesa', relacao: 'O de sempre', marcado: true }],
      outros: expect.any(Array),
    });
    expect(daMucarela.outros.map((f) => f.nome)).toEqual([
      'Adega Porto Novo', 'Bebidas Litoral', 'Embalagens Rio Claro', 'Frigorífico Serra Azul', 'Hortifrúti Vale Verde', 'Laticínios Dois Irmãos', 'Queijos da Serra',
    ]);
    // O que se compra em caixa se pergunta em caixa, e só inteira.
    expect(await preparar('cerveja')).toMatchObject({ quantidade: 7, unidade: 'caixa', embalagem: 'caixa de 24 garrafas', inteira: true });
    // Fora do pedido pronto, vale uma semana de uso. Quem está ligado ao produto no cadastro vem primeiro.
    expect(await preparar('frango')).toMatchObject({
      quantidade: 42, porque: 'É o que a loja usa em uma semana.', unidade: 'kg',
      fornecedores: [{ nome: 'Frigorífico Serra Azul', relacao: 'O de sempre', marcado: true }, { nome: 'Queijos da Serra', relacao: 'Nunca vendeu para você', marcado: true }],
    });
    await recusa(s.cotacoes.preparar(vera, null, p.item.mucarela, AGORA), 'INSUMO_NAO_ENCONTRADO');
    await recusa(s.cotacoes.preparar(renata, p.centro, 'nada', AGORA), 'INSUMO_NAO_ENCONTRADO');
    expect(await noBanco()).toEqual([]);
  });

  it('"Escrever o texto": um para cada um, numerado, e nada sai; o toque repetido devolve a mesma', async () => {
    const corpo = corpoDaCotacao();
    const c = await s.cotacoes.criar(renata, p.centro, corpo, AGORA);
    expect(c).toMatchObject({
      versao: 1, situacao: 'aberta', fechada: null, titulo: 'Muçarela, 40 kg', acaba: 'quinta, 14/01', vale: '27/01', criada: { quando: 'hoje, às 07:00', quem: 'Renata' },
      porMandar: { ids: c.fornecedores.map((f) => f.rascunhoId), frase: 'enviar 7, 8 e 9' }, olhar: [], dentro: 'kg',
      faixa: { tom: 'falta', titulo: 'Falta mandar', texto: 'O texto está pronto. Para mandar, digite "enviar 7, 8 e 9".' },
    });
    expect(c.medidas.map((m) => m.unidade)).toEqual(['kg', 'caixa']);
    expect(c.fornecedores.map((f) => [f.numero, f.fornecedor.nome, f.relacao, f.novo, f.situacao, f.envio, f.preco])).toEqual([
      [7, 'Distribuidora Boa Mesa', 'O de sempre', false, 'por_mandar', null, null],
      [8, 'Laticínios Dois Irmãos', 'Nunca vendeu para você', true, 'por_mandar', null, null],
      [9, 'Queijos da Serra', 'Nunca vendeu para você', true, 'por_mandar', null, null],
    ]);
    expect(rede.saidas).toEqual([]);
    // Os textos não são pedidos: a lista de prontos é a de antes.
    expect((await prontos(1)).map(([n]) => n)).toEqual([4, 5, 6]);

    // A rede repetiu, no mesmo instante e depois.
    expect((await s.cotacoes.criar(renata, p.centro, corpo, depois(1))).id).toBe(c.id);
    expect(await passos()).toEqual(['abriu_cotacao']);
    await recusa(s.cotacoes.criar(renata, p.centro, { ...corpo, quantidade: 41 }, depois(1)), 'CHAVE_DE_OUTRA');
    await recusa(s.cotacoes.criar(renata, p.centro, { ...corpo, fornecedores: de(['mesa']) }, depois(1)), 'CHAVE_DE_OUTRA');
    // Outro toque: já há uma deste produto, e a tela a abre.
    await recusa(cotar(), 'COTACAO_ABERTA', { cotacaoId: c.id });
    expect((await s.cotacoes.preparar(renata, p.centro, p.item.mucarela, depois(1))).aberta).toBe(c.id);
    expect(await s.cotacoes.listar(renata, p.centro, depois(1))).toEqual({
      cotacoes: [{ id: c.id, titulo: 'Muçarela, 40 kg', loja: { id: p.centro, nome: 'Centro' }, quando: 'hoje, às 07:00', andamento: '0 de 3 com preço' }],
    });
  });

  it('dois aparelhos ao mesmo tempo: uma cotação só', async () => {
    const r = await bancada.comAVezPresa(p.centro, 2, () => [cotar(), cotar({}, paula)]);
    expect(deram(r).sort()).toEqual(['COTACAO_ABERTA', 'fez']);
    await q('delete from compra_rascunho where tenant_id = $1 and cotacao_id is not null', [T]);
    await q('delete from compra_cotacao where tenant_id = $1', [T]);
    const corpo = corpoDaCotacao();
    const doMesmoToque = await bancada.comAVezPresa(p.centro, 2, () => [1, 2].map(() => s.cotacoes.criar(renata, p.centro, corpo, AGORA)));
    expect(deram(doMesmoToque)).toEqual(['fez', 'fez']);
    expect(await noBanco()).toHaveLength(1);
  });

  it('o que mudou no cadastro, ou não cabe, é dito antes; e nada é gravado', async () => {
    await recusa(cotar({ unidade: 'caixa' }), 'MEDIDA_MUDOU');
    await recusa(cotar({ itemId: p.item.cerveja, unidade: 'caixa', quantidade: 2.5 }), 'QUANTIDADE_INTEIRA');
    await mudarColuna('compra_ajuste', T, 'cotar_com', 2);
    await recusa(cotar(), 'FORNECEDORES_DEMAIS');
    await recusa(cotar({ fornecedores: [p.fornecedor.mesa, randomUUID()] }), 'FORNECEDOR_FORA');
    await mudarColuna('fornecedor', p.fornecedor.queijos, 'deleted_at', AGORA);
    await recusa(cotar({ fornecedores: de(['mesa', 'queijos']) }), 'FORNECEDOR_FORA');
    for (const errado of [{ quantidade: 0 }, { quantidade: '40' }, { fornecedores: [] }, { fornecedores: de(['mesa', 'mesa']) }, { chave: 'x' }, { precoCentavos: 1 }])
      await expect(cotar(errado)).rejects.toBeInstanceOf(BadRequestException);
    expect(await noBanco()).toEqual([]);
    expect((await q('select ultimo_numero from compra_ajuste where tenant_id = $1', [T]))[0].ultimo_numero).toBe(6);
  });

  // ─── Mandar ──────────────────────────────────────────────────────────────

  it('o mesmo texto a cada um, uma vez só, com o "enviar" e os números; e nenhum pedido nasce', async () => {
    const c = await cotar();
    const d = await previa(c.porMandar!.ids);
    expect(d).toMatchObject({
      tipo: 'cotacao', frase: 'enviar 7, 8 e 9', acao: 'mandar', porque: null, valorCentavos: null, teto: null, pin: true,
      avisosDoPin: ['Laticínios Dois Irmãos e Queijos da Serra ainda não entregaram nada a você. Confira o contato antes de mandar.'],
    });
    const texto = 'Olá. Aqui é Burger da Praça, loja Centro. Preciso de 40 kg de Muçarela.\nQual o preço por kg, o frete, o dia de entrega e o prazo de pagamento?';
    expect(d.mensagens.map((m) => [m.numero, m.quem, m.assunto, m.texto])).toEqual([
      [7, 'Sônia, por e-mail', 'Pedido de preço: Burger da Praça, loja Centro', texto],
      [8, 'Rute, por e-mail', 'Pedido de preço: Burger da Praça, loja Centro', texto],
      [9, 'Élcio, por e-mail', 'Pedido de preço: Burger da Praça, loja Centro', texto],
    ]);

    const corpo = comoATelaManda(d, { pin: PIN });
    await recusa(mandar({ ...corpo, enviar: 'enviar 7' }), 'FRASE_ERRADA');
    await recusa(mandar(comoATelaManda(d)), 'FALTA_PIN');
    // A quantidade tem de continuar no texto: sem ela, cada um cotaria uma coisa.
    await recusa(mandar(comoATelaManda(d, { pin: PIN, texto: (m) => m.texto.replace('40 kg de Muçarela', 'queijo') })), 'TEXTO_MUDOU');
    // Um pedido não vai de carona numa cotação.
    await recusa(previa([c.porMandar!.ids[0], litoral]), 'UM_DE_CADA_VEZ');
    expect(rede.saidas).toEqual([]);

    const foi = await mandar(corpo);
    expect(foi).toMatchObject({ repetido: false, avisos: [], envios: [7, 8, 9].map((numero) => ({ numero, situacao: 'mandado', listaId: null })) });
    expect(rede.saidas.map((x) => [x.para, x.responderPara])).toEqual(OS_TRES.map((x) => [`${x}@exemplo.test`, 'renata@loja.test']));
    // O mesmo a todos: nem um sabe do outro. Embaixo, o e-mail diz para onde vai a resposta.
    expect(new Set(rede.saidas.map((x) => x.texto)).size).toBe(1);
    expect(rede.saidas[0].texto.startsWith(texto)).toBe(true);
    expect(await nasceram()).toBe(0);
    expect((await s.pedidos.listar(renata, p.centro, depois(2))).enviados).toEqual([]);

    const esperando = await ver(c.id, 2);
    expect(esperando).toMatchObject({
      porMandar: null,
      faixa: { tom: 'falta', titulo: 'Faltam 3 respostas', texto: 'Distribuidora Boa Mesa, Laticínios Dois Irmãos e Queijos da Serra ainda não responderam.' },
    });
    expect(esperando.fornecedores.map((f) => [f.situacao, f.envio?.selo])).toEqual(Array(3).fill(['esperando', 'Esperando a resposta']));

    // O mesmo toque de novo, e outro toque.
    expect(await mandar(corpo, 3)).toMatchObject({ repetido: true });
    await recusa(mandar({ ...corpo, tentativa: randomUUID() }, 3), 'JA_MANDADO');
    expect(rede.saidas).toHaveLength(3);
  });

  it('dois aparelhos mandam a mesma cotação: cada fornecedor recebe uma vez', async () => {
    const c = await cotar();
    const [a, b] = [comoATelaManda(await previa(c.porMandar!.ids), { pin: PIN }), comoATelaManda(await previa(c.porMandar!.ids, 1, paula), { pin: PIN })];
    const r = await bancada.comAVezPresa(p.centro, 2, () => [mandar(a), mandar(b, 1, paula)]);
    expect(deram(r).sort()).toEqual(['JA_MANDADO', 'fez']);
    expect(rede.saidas).toHaveLength(3);
  });

  it('a que não saiu volta a esperar o "enviar"; a que não se sabe se foi espera a pessoa conferir', async () => {
    const c = await cotar();
    rede.noEmail = async (x) => (x.para === 'queijos@exemplo.test' ? rede.recusado(422) : rede.aceito());
    expect((await mandarTudo(c)).envios.map((e) => e.situacao)).toEqual(['mandado', 'mandado', 'nao_saiu']);
    const depoisDaRecusa = await ver(c.id, 2);
    expect(depoisDaRecusa.porMandar).toEqual({ ids: [textoDe(c, 'queijos').rascunhoId], frase: 'enviar 9' });
    expect(depoisDaRecusa.fornecedores.map((f) => f.situacao)).toEqual(['esperando', 'esperando', 'por_mandar']);

    rede.noEmail = async () => rede.recusado(502);
    const [duvida] = (await mandarTudo(depoisDaRecusa, 3)).envios;
    expect(duvida).toMatchObject({ situacao: 'nao_sei', podeResolver: true });
    // Sem saber se foi, nada é mandado de novo sozinho, e o "enviar" não aparece.
    expect((await ver(c.id, 4)).porMandar).toBeNull();
    await recusa(previa([textoDe(c, 'queijos').rascunhoId], 4), 'JA_MANDADO');
    await s.envios.resolver(renata, p.centro, duvida.id, { recebeu: false }, depois(5));
    expect((await ver(c.id, 6)).porMandar?.frase).toBe('enviar 9');
    expect(rede.saidas).toHaveLength(4);
  });

  // ─── Comparar ────────────────────────────────────────────────────────────

  it('os três preços lado a lado: quem chega a tempo, quem é o mais barato, e o que olhar antes', async () => {
    const c = await cotar();
    await mandarTudo(c);
    const falta = await anotar(await anotar(await ver(c.id, 2), 'mesa'), 'irmaos');
    expect(falta.faixa).toEqual({ tom: 'falta', titulo: 'Falta 1 resposta', texto: 'Queijos da Serra ainda não respondeu à mensagem de terça, 12/01.' });

    const comparada = await anotar(falta, 'queijos');
    expect(comparada.faixa).toEqual({
      tom: 'info', titulo: 'Para chegar a tempo, o de sempre',
      texto: 'Só Distribuidora Boa Mesa entrega a tempo: Muçarela acaba em quinta, 14/01. Se der para esperar, Queijos da Serra sai R$ 96,00 mais barato.',
    });
    expect(comparada.fornecedores.map(({ preco: x }) => [x!.precoCentavos, x!.totalCentavos, x!.frete, x!.chega, x!.atraso, x!.aTempo, x!.paga, x!.maisBarato, x!.quem])).toEqual([
      [3990, 159_600, 'Sem frete', 'quinta, 14/01', 'No dia em que acaba', true, 'Em 28 dias', false, 'Renata'],
      [3680, 150_700, 'Frete de R$ 35,00', 'sexta, 15/01', '1 dia depois de acabar', false, 'Em 14 dias', false, 'Renata'],
      [3750, 150_000, 'Sem frete', 'quarta, 20/01', '6 dias depois de acabar', false, 'Em 21 dias', true, 'Renata'],
    ]);
    expect(comparada.olhar).toEqual([
      {
        nome: 'Queijos da Serra',
        texto: 'é o mais barato: R$ 96,00 a menos que Distribuidora Boa Mesa. Só chega em quarta, 20/01, 6 dias depois de acabar. Pede o dinheiro 7 dias antes que Distribuidora Boa Mesa. Nunca vendeu para você.',
      },
      {
        nome: 'Laticínios Dois Irmãos',
        texto: 'custa R$ 7,00 a mais que Queijos da Serra. Só chega em sexta, 15/01, 1 dia depois de acabar. Pede o dinheiro 14 dias antes que Distribuidora Boa Mesa. Nunca vendeu para você.',
      },
      { nome: 'Distribuidora Boa Mesa', texto: 'custa R$ 96,00 a mais que Queijos da Serra. Chega a tempo.' },
    ]);
    // O que ele escreveu aparece como veio, com o aviso ao lado, e a mensagem mandada deixa de esperar.
    const irmaos = textoDe(comparada, 'irmaos');
    expect(irmaos.escreveu).toEqual([
      { quando: 'hoje, às 07:30', texto: RESPOSTAS.irmaos.texto, quem: 'Renata', alertas: ['Ele fala de como pagar. Não vale por mensagem: o pagamento segue o cadastro do fornecedor.'] },
    ]);
    expect(irmaos.envio?.selo).toBe('Respondeu');
    // Nada disso mudou o cadastro, o pedido pronto ou o fornecedor do produto.
    expect(await prontos()).toContainEqual([6, 'Distribuidora Boa Mesa', 292_550]);
    expect((await q('select fornecedor_id from item_estoque where id = $1', [p.item.mucarela]))[0].fornecedor_id).toBe(p.fornecedor.mesa);
    expect(await nasceram()).toBe(0);
  });

  it('a resposta que veio por fora do Regem também se anota, sem mandar nada', async () => {
    const c = await comOsTres();
    expect(rede.saidas).toEqual([]);
    expect(c.porMandar).toBeNull();
    expect(textoDe(c, 'queijos')).toMatchObject({ situacao: 'com_preco', envio: null, escreveu: [{ quando: 'hoje, às 07:30', texto: RESPOSTAS.queijos.texto, quem: 'Renata', alertas: [] }] });
    expect((await s.cotacoes.listar(renata, p.centro, depois(31))).cotacoes[0].andamento).toBe('3 de 3 com preço');
  });

  it('anotar duas vezes não muda nada; e quem olhava o preço antigo vê o novo antes de gravar por cima', async () => {
    const c = await cotar();
    const anotada = await anotar(c, 'mesa');
    const repetida = await anotar(c, 'mesa', {}, 31);
    expect(repetida.versao).toBe(anotada.versao);
    expect(await passos()).toEqual(['abriu_cotacao', 'anotou_preco_da_cotacao']);

    // A outra pessoa ainda tem a tela de antes.
    const conflito = await anotar(c, 'mesa', { precoCentavos: 3890 }, 32, paula).catch((e) => e.getResponse());
    expect(conflito).toMatchObject({ code: 'COTACAO_MUDOU', details: { cotacao: { id: c.id, versao: anotada.versao } } });
    expect(textoDe(conflito.details.cotacao, 'mesa').preco).toMatchObject({ precoCentavos: 3990, quem: 'Renata' });
    // Com a de agora, muda; e o que ele tinha escrito continua.
    const mudou = await anotar(anotada, 'mesa', { precoCentavos: 3890, texto: undefined }, 33, paula);
    expect(textoDe(mudou, 'mesa')).toMatchObject({ preco: { precoCentavos: 3890, quem: 'Paula' }, escreveu: [{ texto: RESPOSTAS.mesa.texto, quem: 'Renata' }] });
  });

  it('o preço de uma embalagem: a do cadastro vale como está lá, e a outra diz o que traz', async () => {
    const c = await cotar();
    const emCaixa = await anotar(c, 'mesa', { precoCentavos: 15_960, unidade: 'caixa' });
    expect(textoDe(emCaixa, 'mesa').preco).toMatchObject({ unidade: 'caixa', fator: 4, totalCentavos: 159_600, vem: null });
    await recusa(anotar(c, 'irmaos', { unidade: 'caixa', traz: 6 }), 'MEDIDA_DO_CADASTRO');
    await recusa(anotar(c, 'irmaos', { unidade: 'peça' }), 'FALTA_O_QUE_TRAZ');
    // 40 kg em peças de 3,5 kg são 12 peças: vêm 42 kg.
    const emPeca = await anotar(emCaixa, 'irmaos', { unidade: 'peça', traz: 3.5, precoCentavos: 12_000 });
    expect(textoDe(emPeca, 'irmaos').preco).toMatchObject({ unidade: 'peça', fator: 3.5, totalCentavos: 12 * 12_000 + 3500, vem: '42 kg' });

    for (const chegaEm of ['2027-01-11', '2027-02-30', '2028-02-01']) await recusa(anotar(c, 'queijos', { chegaEm }), 'DIA_INVALIDO');
    for (const errado of [{ precoCentavos: 0 }, { precoCentavos: 37.5 }, { freteCentavos: -1 }, { pagaDias: 181 }, { chegaEm: undefined }, { fornecedor: 'x' }])
      await expect(anotar(c, 'queijos', errado)).rejects.toBeInstanceOf(BadRequestException);
    await recusa(s.cotacoes.anotar(renata, p.centro, c.id, mesa, { versao: 1, ...RESPOSTAS.mesa }, depois(30)), 'FORNECEDOR_FORA_DA_COTACAO');
  });

  it('a IA só ajuda a preencher: lê o que foi colado, ou o que ele respondeu, e nada é gravado', async () => {
    const daIa = { preco: { trecho: 'R$ 36,80 o quilo', valor: '36,80', medida: 'quilo' }, frete: { trecho: 'frete de 35', valor: '35' }, entrega: { trecho: 'entrego sexta' }, prazo: { trecho: '14 dias', dias: '14' } };
    ia.pedir.mockResolvedValue({ texto: JSON.stringify(daIa), recusou: false, parou: 'end_turn' });
    const c = await cotar();
    const { rascunhoId } = textoDe(c, 'irmaos');
    const ler = (corpo: unknown, minuto = 20) => s.cotacoes.ler(renata, p.centro, c.id, rascunhoId, corpo, depois(minuto));
    await recusa(ler({}), 'NADA_PARA_LER');
    await recusa(ler({ texto: '   ' }), 'NADA_PARA_LER');
    expect(ia.pedir).not.toHaveBeenCalled();

    const resposta = 'Faço R$ 36,80 o quilo, frete de 35, entrego sexta e pago em 14 dias';
    const esperada = { precoCentavos: 3680, unidade: 'kg', freteCentavos: 3500, chegaEm: '2027-01-15', pagaDias: 14 };
    expect((await ler({ texto: resposta })).lida).toMatchObject(esperada);
    // O pedido à IA não diz quem é a loja nem quem é o fornecedor.
    const [empresa, pedido] = ia.pedir.mock.calls[0];
    expect([empresa, pedido.unidadeId, pedido.recurso]).toEqual([T, p.centro, 'cotacao_resposta']);
    expect(JSON.stringify(pedido)).not.toMatch(/Praça|Centro|Irmãos|Rute|exemplo\.test|90000/);

    // Mandada e respondida, vale o que ele respondeu.
    await mandarTudo(c, 21);
    const [e] = await q('select id from compra_envio where rascunho_id = $1', [rascunhoId]);
    await s.envios.responder(renata, p.centro, e.id, { texto: resposta }, depois(22));
    expect((await ler({}, 23)).lida).toMatchObject(esperada);
    const agora = await ver(c.id, 24);
    expect(textoDe(agora, 'irmaos')).toMatchObject({ situacao: 'sem_preco', preco: null, escreveu: [{ texto: resposta }] });

    ia.pedir.mockRejectedValue(new FalhaDaIa('sem_chave', null));
    expect(await ler({}, 25)).toEqual({ lida: null, motivo: 'A empresa está sem a IA ligada. Preencha os campos com o que ele escreveu.' });
  });

  // ─── Pedir com… ──────────────────────────────────────────────────────────

  it('com quem ainda não tem pedido pronto: nasce outro, e o produto sai do pedido em que estava', async () => {
    const c = await comOsTres();
    const r = await pedir(c, 'queijos');
    expect(r).toMatchObject({
      pedido: { numero: 10 }, frase: 'enviar 10', avisos: ['Muçarela saiu do pedido nº 6.'],
      cotacao: { situacao: 'virou_pedido', fechada: 'Já virou pedido: quem escolheu foi Renata. Ele está em Estoque › Pedidos.', porMandar: null, faixa: null },
    });
    expect(rede.saidas).toEqual([]);
    expect(await nasceram()).toBe(0);
    // A muçarela era R$ 1.596,00 dos R$ 2.925,50 do nº 6.
    expect((await prontos()).sort()).toEqual([
      [10, 'Queijos da Serra', 150_000], [4, 'Bebidas Litoral', 183_540], [5, 'Hortifrúti Vale Verde', 40_200], [6, 'Distribuidora Boa Mesa', 132_950],
    ]);
    const novo = await verPedido(r.pedido.id);
    expect(novo).toMatchObject({ daCotacao: true, mexido: true, entrega: { dia: '2027-01-20' }, limite: { dia: '2027-01-19', hora: '18:00' }, totalCentavos: 150_000 });
    expect(novo.itens).toMatchObject([{ nome: 'Muçarela', quantidade: '40 kg', precoCentavos: 3750, totalCentavos: 150_000, freteCentavos: null }]);
    expect(novo.itens[0].avisos[0]).toBe('O preço é o da cotação de 12/01.');
    await recusa(s.pedidos.voltar(renata, p.centro, novo.id, { versao: novo.versao }, depois(42)), 'PEDIDO_DA_COTACAO');

    // A conta de amanhã não devolve a muçarela ao nº 6, nem muda o preço combinado.
    await s.conta.tentar(T, { id: p.centro, nome: 'Centro', fuso: null, sozinha: false }, depois(DIA));
    expect((await verPedido(mesa, DIA + 1)).itens.find((i) => i.nome === 'Muçarela')).toBeUndefined();
    expect((await verPedido(novo.id, DIA + 1)).itens[0]).toMatchObject({ precoCentavos: 3750, quantidade: '40 kg' });
    // O fornecedor de sempre continua o mesmo, e a resposta de antes não abre outra cotação.
    expect((await q('select fornecedor_id from item_estoque where id = $1', [p.item.mucarela]))[0].fornecedor_id).toBe(p.fornecedor.mesa);
    expect(await s.cotacoes.listar(renata, p.centro, depois(42))).toEqual({ cotacoes: [] });
  });

  it('o pedido que nasceu dela só sai com o "enviar" dele, e conta no teto com o frete', async () => {
    const c = await comOsTres();
    const { pedido } = await pedir(c, 'irmaos');
    const novo = await verPedido(pedido.id);
    expect(novo).toMatchObject({ totalCentavos: 150_700, itens: [{ totalCentavos: 147_200, freteCentavos: 3500 }] });
    expect(novo.itens[0].avisos[0]).toBe('O preço é o da cotação de 12/01, e o frete de R$ 35,00 entra no total.');
    const d = await previa([pedido.id], 42);
    expect(d).toMatchObject({ tipo: 'pedido', frase: 'enviar 10', valorCentavos: 150_700, pin: true, teto: { titulo: 'Cabe' } });
    expect(d.mensagens[0].texto).toContain('• Muçarela: 40 kg');
    expect((await mandar(comoATelaManda(d, { pin: PIN }), 42)).envios).toMatchObject([{ numero: 10, situacao: 'mandado' }]);
    expect(await nasceram()).toBe(1);
  });

  it('com o de sempre: entra no pedido que ele já tem, com o preço que ele disse', async () => {
    const c = await comOsTres();
    const r = await pedir(c, 'mesa');
    expect(r).toMatchObject({ pedido: { id: mesa, numero: 6 }, frase: 'enviar 6', avisos: [] });
    const nele = await verPedido(mesa);
    expect(nele).toMatchObject({ totalCentavos: 292_550, daCotacao: true, mexido: true });
    expect(nele.itens.find((i) => i.nome === 'Muçarela')).toMatchObject({ quantidade: '40 kg', precoCentavos: 3990, totalCentavos: 159_600 });
    expect(nele.itens.filter((i) => i.embalagens > 0)).toHaveLength(4);
  });

  it('o dia que ele disse não é o do pedido que ele já tem: a tela avisa', async () => {
    const c = await anotar(await cotar(), 'mesa', { chegaEm: '2027-01-21' });
    expect((await pedir(c, 'mesa')).avisos).toEqual(['Distribuidora Boa Mesa já tinha um pedido pronto, para quinta, 14/01: Muçarela entrou nele. Combine o dia com ele.']);
  });

  it('o que falta para pedir, e o que mudou desde a cotação', async () => {
    const c = await cotar();
    await recusa(pedir(c, 'mesa'), 'FALTA_O_PRECO');
    const semDia = await anotar(c, 'mesa', { chegaEm: null });
    await recusa(pedir(semDia, 'mesa'), 'FALTA_O_DIA');
    const comDia = await anotar(semDia, 'mesa');
    await recusa(pedir(comDia, 'mesa', 3 * DIA), 'DIA_PASSOU');
    await recusa(pedir(semDia, 'mesa'), 'COTACAO_MUDOU');
    await mudarColuna('compra_ajuste', T, 'deixar_pronto', false);
    await recusa(pedir(comDia, 'mesa'), 'PEDIDO_PRONTO_DESLIGADO');
    await desfazer.pop()!();
    await mudarColuna('item_estoque', p.item.mucarela, 'unidade_medida', 'peça');
    await recusa(pedir(comDia, 'mesa'), 'UNIDADE_MUDOU');
    await desfazer.pop()!();
    await mudarColuna('fornecedor', p.fornecedor.mesa, 'deleted_at', AGORA);
    await recusa(pedir(comDia, 'mesa'), 'FORNECEDOR_FORA');
    await desfazer.pop()!();
    expect((await noBanco()).map((x) => x.situacao)).toEqual(['aberta']);
    expect(await prontos()).toContainEqual([6, 'Distribuidora Boa Mesa', 292_550]);
  });

  it('o pedido que está saindo, ou não se sabe se foi, segura a troca', async () => {
    const c = await comOsTres();
    rede.noEmail = async () => rede.recusado(502);
    expect((await mandar(comoATelaManda(await previa([mesa], 32), { pin: PIN }), 32)).envios[0].situacao).toBe('nao_sei');
    for (const chave of OS_TRES) await recusa(pedir(c, chave), 'RASCUNHO_PRESO');
    expect((await noBanco())[0].situacao).toBe('aberta');
  });

  it('dois toques deixam um pedido só; dois fornecedores ao mesmo tempo, também', async () => {
    const c = await comOsTres();
    const r = await bancada.comAVezPresa(p.centro, 2, () => [pedir(c, 'queijos'), pedir(c, 'queijos')]);
    expect(deram(r)).toEqual(['fez', 'fez']);
    const [a, b] = r.map((x) => (x as PromiseFulfilledResult<any>).value);
    expect(a.pedido).toEqual(b.pedido);
    expect((await passos()).filter((x) => x === 'pediu_com_a_cotacao')).toHaveLength(1);
    expect((await prontos()).map(([n]) => n).sort()).toEqual([10, 4, 5, 6]);

    const outra = await comOsTres(await cotar({}, renata, 50));
    const dois = await bancada.comAVezPresa(p.centro, 2, () => [pedir(outra, 'irmaos', 60), pedir(outra, 'mesa', 60, paula)]);
    expect(deram(dois).sort()).toEqual(['COTACAO_FECHADA', 'fez']);
    // A muçarela está num pedido só.
    const [{ n }] = await q(
      `select count(*)::int as n from compra_rascunho_item i join compra_rascunho r on r.id = i.rascunho_id where r.tenant_id = $1 and r.situacao = 'aberto' and i.item_id = $2 and i.embalagens > 0`,
      [T, p.item.mucarela],
    );
    expect(n).toBe(1);
  });

  // ─── Encerrar e vencer ───────────────────────────────────────────────────

  it('encerrada, ninguém mais anota, manda ou pede; e outra pode nascer', async () => {
    const c = await cotar();
    const anotada = await anotar(c, 'mesa');
    await recusa(s.cotacoes.encerrar(renata, p.centro, c.id, { versao: c.versao }, depois(31)), 'COTACAO_MUDOU');
    const fechada = await s.cotacoes.encerrar(renata, p.centro, c.id, { versao: anotada.versao }, depois(31));
    expect(fechada).toMatchObject({ situacao: 'encerrada', fechada: 'Renata encerrou esta cotação.', porMandar: null, faixa: null, acaba: null });
    // O toque que se perdeu e veio de novo.
    expect(await s.cotacoes.encerrar(renata, p.centro, c.id, { versao: anotada.versao }, depois(32))).toMatchObject({ situacao: 'encerrada', versao: fechada.versao });
    expect((await passos()).filter((x) => x === 'encerrou_cotacao')).toHaveLength(1);

    const conflito = await anotar(anotada, 'irmaos').catch((e) => e.getResponse());
    expect(conflito).toMatchObject({ code: 'COTACAO_FECHADA', message: 'Renata encerrou esta cotação.', details: { cotacao: { situacao: 'encerrada' } } });
    await recusa(pedir(anotada, 'mesa'), 'COTACAO_FECHADA');
    await recusa(previa(c.porMandar!.ids, 33), 'COTACAO_FECHADA');
    expect((await cotar({}, renata, 34)).porMandar?.frase).toBe('enviar 10, 11 e 12');
  });

  it('encerrar com a mensagem no caminho: o que saiu fica anotado, e não sai de novo', async () => {
    const c = await cotar({ fornecedores: de(['mesa']) });
    const caiu = jest.spyOn(s.desfecho, 'aoMandar').mockResolvedValue([]);
    const [e] = (await mandarTudo(c)).envios;
    expect(e.situacao).toBe('mandando');
    caiu.mockRestore();
    await s.cotacoes.encerrar(renata, p.centro, c.id, { versao: (await ver(c.id)).versao }, depois(1));
    await s.desfecho.aoMandar(T, { id: p.centro, nome: 'Centro', fuso: null, sozinha: false }, e.id, { situacao: 'mandado', provedorId: null }, depois(1));
    expect(textoDe(await ver(c.id, 2), 'mesa').envio?.situacao).toBe('mandado');
    expect((await q('select situacao from compra_rascunho where id = $1', [textoDe(c, 'mesa').rascunhoId]))[0].situacao).toBe('enviado');
    expect(rede.saidas).toHaveLength(1);
  });

  it('depois de 15 dias ela venceu, e a rotina a fecha uma vez', async () => {
    const c = await comOsTres();
    expect(await ver(c.id, 15 * DIA)).toMatchObject({ situacao: 'aberta', vale: '27/01' });
    const passou = 16 * DIA;
    expect(await s.cotacoes.listar(renata, p.centro, depois(passou))).toEqual({ cotacoes: [] });
    expect(await ver(c.id, passou)).toMatchObject({ situacao: 'venceu', fechada: 'A cotação venceu: o preço de duas semanas atrás não vale mais. Peça outra.' });
    await recusa(pedir(c, 'queijos', passou), 'COTACAO_FECHADA');
    expect(await s.rotina.vencer(depois(15 * DIA), T)).toEqual({ feitos: 0, falharam: 0 });
    expect(await s.rotina.vencer(depois(passou), T)).toEqual({ feitos: 1, falharam: 0 });
    expect(await s.rotina.vencer(depois(passou), T)).toEqual({ feitos: 0, falharam: 0 });
    expect((await noBanco()).map((x) => x.situacao)).toEqual(['venceu']);

    // Antes de a rotina passar, a nova já pode nascer: a vencida se fecha junto.
    const outra = await cotar({}, renata, passou);
    expect((await cotar({}, renata, 2 * passou)).id).not.toBe(outra.id);
    expect((await noBanco()).map((x) => x.situacao)).toEqual(['venceu', 'venceu', 'aberta']);
  });

  // ─── Quem entra ──────────────────────────────────────────────────────────

  it('sem "Ver valores em R$" não há cotação; a de outra loja ou empresa não existe; desligada, nada responde', async () => {
    const c = await cotar();
    const portas = (quem: AuthUser, loja: string | null) => [
      () => s.cotacoes.preparar(quem, loja, p.item.mucarela, AGORA),
      () => s.cotacoes.criar(quem, loja, corpoDaCotacao(), AGORA),
      () => s.cotacoes.ver(quem, loja, c.id, AGORA),
      () => s.cotacoes.ler(quem, loja, c.id, textoDe(c, 'mesa').rascunhoId, { texto: 'x' }, AGORA),
      () => s.cotacoes.anotar(quem, loja, c.id, textoDe(c, 'mesa').rascunhoId, { versao: 1, ...RESPOSTAS.mesa }, AGORA),
      () => s.cotacoes.pedir(quem, loja, c.id, { versao: 1, rascunhoId: textoDe(c, 'mesa').rascunhoId }, AGORA),
      () => s.cotacoes.encerrar(quem, loja, c.id, { versao: 1 }, AGORA),
    ];
    for (const porta of [...portas(bruna, p.centro), () => s.cotacoes.listar(bruna, p.centro, AGORA), () => previa(c.porMandar!.ids, 0, bruna)]) await recusa(porta(), 'SEM_VALORES');
    for (const [quem, loja] of [[lia, p.norte], [vera, null]] as const) {
      expect(await s.cotacoes.listar(quem, loja, AGORA)).toEqual({ cotacoes: [] });
      for (const porta of portas(quem, loja).slice(2)) await recusa(porta(), 'COTACAO_NAO_ENCONTRADA');
    }
    // A gerente que vê valores faz tudo, na loja dela.
    expect((await s.cotacoes.ver(paula, p.centro, c.id, AGORA)).id).toBe(c.id);
    process.env.COMPRAS_PRONTAS = '';
    for (const porta of [...portas(renata, p.centro), () => s.cotacoes.listar(renata, p.centro, AGORA)]) await recusa(porta(), 'COMPRAS_DESLIGADAS');
    process.env.COMPRAS_PRONTAS = '1';
    expect((await noBanco())[0]).toMatchObject({ situacao: 'aberta', versao: 1 });
  });

  it('a trilha diz quem fez e com quem; nem ela nem o log têm preço, endereço ou o que ele escreveu', async () => {
    const c = await cotar();
    await mandarTudo(c);
    await pedir(await comOsTres(await ver(c.id, 2)), 'queijos');
    await s.cotacoes.encerrar(renata, p.centro, (await cotar({ itemId: p.item.cheddar }, renata, 50)).id, { versao: 1 }, depois(51));
    const linhas = await trilha();
    expect(linhas.filter((x) => x.acao === 'mandou_cotacao').map((x) => x.detalhe.numero)).toEqual([7, 8, 9]);
    expect((await naCotacao()).map((x) => [x.acao, x.detalhe, x.unidade_id])).toEqual([
      ['abriu_cotacao', { produto: 'Muçarela', fornecedores: ['Distribuidora Boa Mesa', 'Laticínios Dois Irmãos', 'Queijos da Serra'] }, p.centro],
      ...['Distribuidora Boa Mesa', 'Laticínios Dois Irmãos', 'Queijos da Serra'].map((fornecedor) => ['anotou_preco_da_cotacao', { produto: 'Muçarela', fornecedor }, p.centro]),
      ['pediu_com_a_cotacao', { produto: 'Muçarela', fornecedor: 'Queijos da Serra', pedido: 10 }, p.centro],
      ['abriu_cotacao', { produto: 'Cheddar fatiado', fornecedores: ['Distribuidora Boa Mesa', 'Laticínios Dois Irmãos', 'Queijos da Serra'] }, p.centro],
      ['encerrou_cotacao', { produto: 'Cheddar fatiado' }, p.centro],
    ]);
    expect(semSorteio([linhas, registros])).not.toMatch(/R\$|3990|3680|3750|1500\.?00|exemplo\.test|loja\.test|90000|Pix|quartas|Olá/);
  });

  // ─── O roteiro de tela ───────────────────────────────────────────────────

  it('as respostas de verdade que o roteiro de tela usa no lugar do servidor', async () => {
    const recusado = (feito: Promise<unknown>) =>
      feito.then(() => Promise.reject(new Error('não recusou')), (e: any) => ({ status: e.getStatus(), ...e.getResponse() }));
    doRoteiro('lista · vazia', await s.cotacoes.listar(renata, p.centro, AGORA));
    doRoteiro('preparar', await s.cotacoes.preparar(renata, p.centro, p.item.mucarela, AGORA));
    doRoteiro('preparar · em caixa', await s.cotacoes.preparar(renata, p.centro, p.item.cerveja, AGORA));
    const c = await cotar();
    doRoteiro('criada', c);
    doRoteiro('preparar · já há uma aberta', await s.cotacoes.preparar(renata, p.centro, p.item.mucarela, AGORA));
    doRoteiro('recusa · já há uma aberta', await recusado(cotar()));

    // O diálogo "Mandar", com os três e com um que ficou sem e-mail.
    const d = await previa(c.porMandar!.ids);
    doRoteiro('previa', d);
    await mudarColuna('fornecedor', p.fornecedor.irmaos, 'email', null);
    doRoteiro('previa · um sem canal', await previa(c.porMandar!.ids));
    doRoteiro('previa · os outros dois', await previa(['mesa', 'queijos'].map((x) => textoDe(c, x as Cotado).rascunhoId)));
    await desfazer.pop()!();
    doRoteiro('mandadas', await mandar(comoATelaManda(d, { pin: PIN })));
    doRoteiro('esperando', await ver(c.id, 2));

    // As respostas, uma a uma. A da Boa Mesa chegou, e ninguém anotou o preço ainda.
    const [e] = await q('select id from compra_envio where rascunho_id = $1', [textoDe(c, 'mesa').rascunhoId]);
    await s.envios.responder(renata, p.centro, e.id, { texto: 'R$ 39,90 o quilo, sem frete. Entrego quinta, 28 dias.' }, depois(20));
    const respondeu = await ver(c.id, 21);
    doRoteiro('respondeu, sem o preço', respondeu);
    const daIa = { preco: { trecho: 'R$ 39,90 o quilo', valor: '39,90', medida: 'quilo' }, frete: { trecho: 'sem frete', valor: '' }, entrega: { trecho: 'Entrego quinta' }, prazo: { trecho: '28 dias', dias: '28' } };
    ia.pedir.mockResolvedValueOnce({ texto: JSON.stringify(daIa), recusou: false, parou: 'end_turn' }).mockRejectedValueOnce(new FalhaDaIa('sem_chave', null));
    const ler = () => s.cotacoes.ler(renata, p.centro, c.id, textoDe(c, 'mesa').rascunhoId, {}, depois(22));
    doRoteiro('lida', await ler());
    doRoteiro('lida · sem IA', await ler());
    const comUm = await anotar(respondeu, 'mesa', { texto: undefined });
    doRoteiro('anotada', comUm);
    const faltaUma = await anotar(comUm, 'irmaos');
    doRoteiro('falta uma', faltaUma);
    const comparada = await anotar(faltaUma, 'queijos');
    doRoteiro('comparação', comparada);
    doRoteiro('recusa · mudou', await recusado(pedir(faltaUma, 'mesa')));
    doRoteiro('lista', await s.cotacoes.listar(renata, p.centro, depois(35)));

    const pediu = await pedir(comparada, 'irmaos');
    doRoteiro('pediu', pediu);
    doRoteiro('virou pedido', await ver(c.id, 41));
    doRoteiro('pedido · da cotação', await verPedido(pediu.pedido.id));
    doRoteiro('pedidos · depois de pedir', await s.pedidos.listar(renata, p.centro, depois(41)));
    const outra = await cotar({ itemId: p.item.cheddar }, renata, 50);
    doRoteiro('encerrada', await s.cotacoes.encerrar(renata, p.centro, outra.id, { versao: outra.versao }, depois(51)));
  });
});
