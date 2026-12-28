import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import type { AuthUser } from '../../../auth/auth-user';
import { respostasDoRoteiro } from '../../../common/respostas-do-roteiro.teste-spec';
import { semSorteio } from '../../../common/sem-sorteio.teste-spec';
import { fotoDeTeste } from '../../estoque/destilado.teste-spec';
import { MovimentacoesService } from '../../estoque/movimentacoes.service';
import { abrirABancada, CIDADE, deram, inserir, recusa, semearALojaDoPrototipo, type Bancada, type LojaDoPrototipo } from '../compras-prontas.semente.teste-spec';
import { HOJE } from '../compras-prontas.teste-spec';
import { comoATelaManda, FotosDeMentira, montarOsServicos, RedeDeMentira, type Servicos } from '../envio/envio.bancada.teste-spec';
import { IMPEDE, oQueImpede } from '../envio/envio.textos';
import { CORPO_DO_MODELO_DA_COBRANCA, MODELO_DA_COBRANCA, MODELO_DO_PEDIDO } from '../envio/modelo-do-pedido';
import { em, naDoca, type Doca } from './entregas.bancada.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE CHEGOU DIFERENTE (F4, mig 635) contra Postgres de verdade, com a rede de mentira: nenhuma mensagem sai daqui. O que se prova: a
// diferença nasce sozinha do recebimento e acompanha a correção; a mesma entrega não vira duas; a cobrança só sai com o "enviar" e o PIN do
// presidente, com a foto junto; a resposta dele é dado, e uma pessoa diz o que ela vale; o que ele já leu não muda por baixo; e quem não vê
// valores não recebe nenhum. O abatimento na conta está em `credito-na-conta-pg.spec.ts`. Tudo inventado.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('diferencas-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

/** A foto que o PDF abre de verdade. */
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const PIN = '482913';
const TERCA = `${HOJE}T07:00`;

descrever('o que chegou diferente (Postgres)', () => {
  const [T, V] = [randomUUID(), randomUUID()];
  let bancada: Bancada;
  let p: LojaDoPrototipo;
  let rede: RedeDeMentira;
  let fotos: FotosDeMentira;
  let s: Servicos;
  let doca: Doca;
  let caixa = '';
  /** A presidente; o gerente da loja, sem e com valores; a gerente da outra loja; quem recebe; e a presidente da empresa ao lado. */
  let [renata, bruna, gil, lia, ana, vera] = [] as unknown as AuthUser[];

  const q = (texto: string, valores: unknown[] = []) => bancada.q(texto, valores);

  beforeAll(async () => {
    bancada = await abrirABancada('diferencas-pg', { envio: true });
    process.env.RESEND_API_KEY = 're_de_mentira';
    rede = new RedeDeMentira();
    fotos = new FotosDeMentira();
    s = montarOsServicos(bancada.db, rede, undefined, { fotos });
    await q(`insert into empresa (id, nome) values ($1, 'Burger da Praça'), ($2, 'Vizinha de Teste')`, [T, V]);
    p = await semearALojaDoPrototipo(q, T, CIDADE + 4);
    doca = naDoca(q, T, p, () => ana);
    // O pacote de caixas da Rio Claro, que o desenho troca de tamanho.
    caixa = await inserir(q, 'item_estoque', { tenant_id: T, unidade_id: p.centro, nome: 'Caixa de hambúrguer', unidade_medida: 'unidade' });
    await inserir(q, 'item_conversao', { tenant_id: T, item_id: caixa, unidade_de: 'pacote', fator: 100, unidade_para: 'unidade' });
    p.item.caixa = caixa;
    const daDoca = (u: AuthUser): AuthUser => ({ ...u, permissoes: { ...u.permissoes, estoque: { ver: true, criar: true } } }) as any;
    renata = await bancada.pessoa(T, 'Renata', 'presidente', null);
    bruna = daDoca(await bancada.pessoa(T, 'Bruna', 'gerente', p.centro));
    gil = daDoca(await bancada.pessoa(T, 'Gil', 'gerente', p.centro, true));
    lia = daDoca(await bancada.pessoa(T, 'Lia', 'gerente', p.norte, true));
    ana = daDoca(await bancada.pessoa(T, 'Ana', 'supervisao', p.centro));
    await inserir(q, 'unidade', { tenant_id: V, nome: 'Única' });
    vera = await bancada.pessoa(V, 'Vera', 'presidente', null);
    for (const u of [renata, gil]) await q(`update colaborador set email = $2 where id = $1`, [u.colaboradorId, `${u.nome!.toLowerCase()}@loja.test`]);
    for (const u of [renata, gil]) await bancada.comPin(u, PIN, 'girassol na varanda');
  });
  afterAll(() => bancada?.fechar([T, V]));

  let marca = 0;
  let registros: string[] = [];
  beforeEach(async () => {
    process.env.COMPRAS_PRONTAS = '1';
    rede.saidas = [];
    rede.noEmail = async () => rede.aceito();
    jest.spyOn(global, 'fetch').mockImplementation(rede.fetch as any);
    registros = [];
    for (const nivel of ['log', 'warn', 'error'] as const)
      jest.spyOn(Logger.prototype, nivel).mockImplementation((m: unknown) => void registros.push(String(m)));
    for (const t of ['compra_diferenca', 'compra_envio', 'compra_rascunho', 'compra_rascunho_loja', 'compra_item', 'compra_lista', 'compra_pin', 'compra_ajuste'])
      await q(`delete from ${t} where tenant_id = $1`, [T]);
    // Os recebimentos que este teste não fez são as notas do protótipo, sem a hora da conferência: não são entrega de ninguém.
    await q('delete from recebimento_item where recebimento_id in (select id from recebimento where tenant_id = $1 and conferido_em is not null)', [T]);
    await q('delete from recebimento where tenant_id = $1 and conferido_em is not null', [T]);
    await q('insert into compra_ajuste (tenant_id, ultimo_numero) values ($1, 3)', [T]);
    marca = Number((await q('select coalesce(max(seq), 0) as seq from audit_log where tenant_id = $1', [T]))[0].seq);
  });
  afterEach(() => jest.restoreAllMocks());

  // ─── Os passos de cada teste ─────────────────────────────────────────────

  const novaFoto = (o: number | Buffer = 40_000, mime = 'image/jpeg'): string => {
    const ref = fotoDeTeste(T);
    fotos.guardadas.set(ref, { buffer: Buffer.isBuffer(o) ? o : Buffer.alloc(o, 1), mime });
    return ref;
  };
  const listar = (quem = renata, quando = TERCA, unidade: string | null = p.centro) => s.diferencas.listar(quem, unidade, em(quando));
  const ver = (id: string, quando = TERCA, quem = renata) => s.diferencas.ver(quem, p.centro, id, em(quando));
  /** A única diferença deste produto que a lista mostra. */
  const so = async (produto: string, quando = TERCA): Promise<string> => {
    const achadas = (await listar(renata, quando)).itens.filter((i) => i.produto.startsWith(produto));
    expect(achadas).toHaveLength(1);
    return achadas[0].id;
  };
  type Passo = 'conferir' | 'porFoto' | 'falo' | 'responder' | 'acertar' | 'reabrir';
  const fazer = (passo: Passo, id: string, versao: number, corpo: object = {}, quando = TERCA, quem = renata) =>
    s.diferencas[passo](quem, p.centro, id, { versao, ...corpo }, em(quando));
  /** O passo de quem acabou de abrir a gaveta. */
  const passo = async (qual: Passo, id: string, corpo: object = {}, quando = TERCA, quem = renata) => fazer(qual, id, (await ver(id, quando, quem)).versao, corpo, quando, quem);
  const previaDe = async (id: string, quando = TERCA, quem = renata) =>
    s.envios.previa(quem, p.centro, { itens: [{ id: (await ver(id, quando)).rascunho?.id }] }, em(quando));
  const mandar = (corpo: unknown, quando = TERCA, quem = renata) => s.envios.mandar(quem, p.centro, corpo, em(quando));
  const cobrar = async (id: string, quando = TERCA) => (await mandar(comoATelaManda(await previaDe(id, quando), { pin: PIN }), quando)).envios[0];
  const respondeu = (envio: string, texto: string, quando: string) => s.envios.responder(renata, p.centro, envio, { texto }, em(quando));
  const trilha = () => q('select acao, detalhe, tipo, entidade_id from audit_log where tenant_id = $1 and seq > $2 order by seq', [T, marca]);
  const tentativasDoPin = async () => Number((await q('select coalesce(sum(erros), 0) as n from compra_pin where tenant_id = $1', [T]))[0].n);
  const NOTA_COBROU_TUDO = { notaIgual: 'pedido' };

  /** O tomate do desenho: a nota 4.812 cobrou 10 caixas, e chegaram 8. */
  const oTomate = (foto: string | undefined = novaFoto()) =>
    doca.pedido('horti', '2027-01-11T09:41', [{ item: 'tomate', pediu: 60, veio: 48, motivo: 'parcial', foto }, { item: 'cebola', pediu: 20, veio: 20 }], { nota: '4.812' });
  const oTomateConferido = async (foto?: string): Promise<string> => {
    await oTomate(foto);
    const id = await so('Tomate');
    await passo('conferir', id, NOTA_COBROU_TUDO);
    return id;
  };

  // ─── De onde nasce ───────────────────────────────────────────────────────

  it('nasce do recebimento de sempre, com a foto e quem conferiu; acompanha a correção e sai com o que foi desfeito', async () => {
    const senha = 'senha-da-renata';
    await q('update colaborador set senha_hash = $2 where id = $1', [renata.colaboradorId, await bcrypt.hash(senha, 4)]);
    const estoque = new MovimentacoesService(bancada.db, s.auditoria, { emit: () => true } as any);
    const ator = { colaboradorId: renata.colaboradorId, categoria: 'presidente', permissoes: { ver_financeiro: true } } as any;
    const agora = () => new Date();
    const daHora = async () => (await s.diferencas.listar(renata, p.centro, agora())).itens;

    const pedido: any = await s.compras.createLista(T, { nome: 'Verdura', fornecedorId: p.fornecedor.horti, itens: [{ itemId: p.item.tomate, quantidade: 60, custoUnitario: 8 }] } as any, p.centro);
    const { itens: [linha] }: any = await s.compras.getLista(T, pedido.id, p.centro);
    const foto = novaFoto();
    await s.compras.receber(T, pedido.id, ana.colaboradorId, { notaRef: '4.812', itens: [{ compraItemId: linha.id, qtdRecebida: 48, divergencia: 'parcial', fotoRef: foto }] } as any, p.centro);

    const [d, ...outras] = await daHora();
    expect(outras).toEqual([]);
    expect(d).toMatchObject({
      titulo: 'Vieram 2 caixas a menos do que o pedido', produto: 'Tomate, caixa de 6 kg', fornecedor: 'Hortifrúti Vale Verde', situacao: 'cobrar', selo: 'A cobrar',
      sub: 'Falta dizer quanto a nota cobrou', valorCentavos: null, documento: { tipo: 'pedido', id: pedido.id },
    });
    const g = await s.diferencas.ver(renata, p.centro, d.id, agora());
    expect(g).toMatchObject({ foto, nota: '4.812', colunas: { pedido: '10 caixas', nota: 'Falta dizer', chegou: '8 caixas' }, rascunho: null, acoes: ['conferir', 'foto', 'falar', 'acertar'] });
    expect(g.conferiu).toMatch(/^Ana, .*às \d{2}:\d{2}$/);

    // Contou de novo, e eram 9.
    const [{ id: lancado }] = await q(`select id from movimento_estoque where ref_tipo = 'compra_item' and ref_id = $1`, [linha.id]);
    await estoque.corrigir(T, lancado, { quantidade: 54, custoUnitario: 8, motivo: 'contei de novo', linhaVista: lancado, senha, chave: `chave-${randomUUID()}` }, p.centro, ator);
    expect(await daHora()).toEqual([expect.objectContaining({ id: d.id, versao: d.versao + 1, titulo: 'Veio 1 caixa a menos do que o pedido' })]);
    // Desfeito: a diferença que ninguém cobrou sai com ele, e o que já foi recebido de novo nasce de novo.
    await estoque.desfazerRecebimento(T, { tipo: 'pedido', id: pedido.id }, { motivo: 'pedido errado', senha, chave: `chave-${randomUUID()}` }, p.centro, ator);
    expect(await daHora()).toEqual([]);
    await s.compras.receber(T, pedido.id, ana.colaboradorId, { itens: [{ compraItemId: linha.id, qtdRecebida: 30, divergencia: 'parcial' }] } as any, p.centro);
    expect(await daHora()).toEqual([expect.objectContaining({ titulo: 'Vieram 5 caixas a menos do que o pedido' })]);
  });

  it('a mesma entrega, pelo pedido e pela nota avulsa, é uma diferença só; a nota diz o que o pedido não sabe', async () => {
    await oTomate();
    const id = await so('Tomate');
    await doca.nota('horti', '2027-01-11T10:30', [{ item: 'tomate', pediu: 60, veio: 48, motivo: 'parcial' }], { nota: '4812' });
    const { itens } = await listar();
    expect(itens).toEqual([expect.objectContaining({ id, titulo: 'Vieram 2 caixas a menos', valorCentavos: 9_600, sub: 'Rascunho 4 pronto', documento: expect.objectContaining({ tipo: 'pedido' }) })]);
    expect(await ver(id)).toMatchObject({ colunas: { pedido: '10 caixas', nota: '10 caixas', chegou: '8 caixas' }, perguntas: [] });
    // E de novo, depois de cobrada: a segunda não aparece.
    await cobrar(id);
    expect((await listar()).itens.map((i) => i.id)).toEqual([id]);
    expect(await q('select count(*)::int as n from compra_diferenca where tenant_id = $1', [T])).toEqual([{ n: 1 }]);
  });

  it('duas pessoas olhando a lista ao mesmo tempo não criam a mesma diferença duas vezes', async () => {
    await oTomate();
    const r = await bancada.comAVezPresa(p.centro, 3, () => [renata, bruna, gil].map((u) => listar(u)));
    expect(deram(r)).toEqual(['fez', 'fez', 'fez']);
    expect(await q('select count(*)::int as n from compra_diferenca where tenant_id = $1', [T])).toEqual([{ n: 1 }]);
    // A lista de quem só olha não grava nada quando nada mudou.
    const antes = await q('select versao, updated_at from compra_diferenca where tenant_id = $1', [T]);
    await listar();
    expect(await q('select versao, updated_at from compra_diferenca where tenant_id = $1', [T])).toEqual(antes);
  });

  // ─── A tela do desenho ───────────────────────────────────────────────────

  /** As cinco do desenho, cada uma pelo caminho de verdade: recebida, conferida, cobrada e respondida na hora dela. */
  async function asDoDesenho(): Promise<Record<'refri' | 'caixa' | 'cheddar' | 'blend' | 'tomate', string>> {
    // Dois fardos estouraram. Ele prometeu abater na próxima, e a próxima veio sem o crédito.
    await doca.pedido('litoral', '2026-12-23T10:02', [{ item: 'refri', pediu: 240, veio: 240, motivo: 'danificado', foto: novaFoto() }], { nota: '20.377' });
    const refri = await so('Refrigerante', '2026-12-23T10:10');
    await passo('conferir', refri, { naoServe: { n: 2, em: 'embalagem' } }, '2026-12-23T10:11');
    const aLitoral = await cobrar(refri, '2026-12-23T10:15');
    const { respostas: [promessa] } = await respondeu(aLitoral.id, 'Pode deixar, abato na próxima.', '2026-12-23T11:15');
    await passo('responder', refri, { diz: 'proxima', em: (promessa as any).em ?? '2026-12-23T14:15:00.000Z' }, '2026-12-23T11:20');
    await doca.pedido('litoral', '2026-12-30T09:05', [{ item: 'refri', pediu: 120, veio: 120 }]);
    // Veio o tamanho errado, e trocaram no dia seguinte.
    await doca.pedido('claro', '2027-01-04T13:20', [{ item: 'caixa', pediu: 100, veio: 100, custo: 1.32, motivo: 'item_trocado', foto: novaFoto() }], { nota: '2.219' });
    const errada = await so('Caixa', '2027-01-04T13:30');
    await passo('conferir', errada, NOTA_COBROU_TUDO, '2027-01-04T13:31');
    await passo('acertar', errada, { texto: 'Trocaram em 05/01.' }, '2027-01-05T10:00');
    // A validade é curta: a loja não usa tudo até lá.
    await doca.pedido('mesa', '2027-01-07T10:18', [{ item: 'cheddar', pediu: 20, veio: 20, motivo: 'validade_curta', validade: '2027-01-15', foto: novaFoto() }], { nota: '31.550' });
    const cheddar = await so('Cheddar', '2027-01-07T10:30');
    const [{ proposta }] = (await ver(cheddar, '2027-01-07T10:30')).perguntas;
    expect(proposta).toEqual({ n: 1, em: 'embalagem', frase: 'A loja usa 16,8 dos 20 kg até 15/01. Sobra 1 caixa.' });
    await passo('conferir', cheddar, { naoServe: { n: proposta!.n, em: proposta!.em } }, '2027-01-07T10:31');
    await cobrar(cheddar, '2027-01-08T09:30');
    // A balança mostrou menos do que a nota, e ele mandou descontar.
    await doca.pedido('serra', '2027-01-08T07:52', [{ item: 'blend', pediu: 40, veio: 38.2, motivo: 'parcial', foto: novaFoto() }], { nota: '9.106' });
    const blend = await so('Blend', '2027-01-08T08:00');
    await passo('conferir', blend, NOTA_COBROU_TUDO, '2027-01-08T08:01');
    const aSerra = await cobrar(blend, '2027-01-08T08:05');
    await respondeu(aSerra.id, 'Conferi aqui, foi isso mesmo. Pode descontar no boleto.', '2027-01-11T15:22');
    const { respostas: [desconto] } = await ver(blend, '2027-01-11T15:30');
    await passo('responder', blend, { diz: 'desconto', em: desconto.em }, '2027-01-11T15:31');
    return { refri, caixa: errada, cheddar, blend, tomate: await oTomateConferido() };
  }

  it('a lista do desenho: as cinco, na ordem de quem pede alguém, com o valor certo de cada uma', async () => {
    const d = await asDoDesenho();
    const lista = await listar();
    expect(lista.faixa).toEqual({ titulo: '4 diferenças abertas · R$ 380,26', texto: 'É dinheiro que já saiu, ou vai sair, por mercadoria que não veio como devia.' });
    expect(lista.vazio).toBeNull();
    expect(lista.itens.map((i) => [i.id, i.titulo, i.produto, i.fornecedor, i.dia, i.selo, i.sub, i.valorCentavos])).toEqual([
      [d.refri, '2 fardos não servem', 'Refrigerante em lata, fardo de 12 latas', 'Bebidas Litoral', '2026-12-23', 'Prometido e não veio', 'Prometido em 23/12', 7_560],
      [d.tomate, 'Vieram 2 caixas a menos', 'Tomate, caixa de 6 kg', 'Hortifrúti Vale Verde', '2027-01-11', 'A cobrar', 'Rascunho 9 pronto', 9_600],
      [d.blend, 'Pesou menos do que a nota', 'Blend de carne, caixa de 20 kg', 'Frigorífico Serra Azul', '2027-01-08', 'Abater na conta', 'Confirmado em 11/01', 6_066],
      [d.cheddar, 'Validade curta demais', 'Cheddar fatiado, caixa de 4 kg', 'Distribuidora Boa Mesa', '2027-01-07', 'Cobrada', 'Sem resposta há 4 dias', 14_800],
      [d.caixa, 'Veio outro item', 'Caixa de hambúrguer, pacote de 100 unidades', 'Embalagens Rio Claro', '2027-01-04', 'Acertada', 'Trocaram em 05/01', 13_200],
    ]);
    expect(rede.saidas.map((x) => [x.para, x.assunto, x.anexos?.length])).toEqual([
      ['litoral@exemplo.test', 'Diferença na entrega: Burger da Praça, loja Centro', 1],
      ['serra@exemplo.test', 'Diferença na entrega: Burger da Praça, loja Centro', 1],
      ['mesa@exemplo.test', 'Diferença na entrega: Burger da Praça, loja Centro', 1],
    ].sort((a, b) => rede.saidas.findIndex((x) => x.para === a[0]) - rede.saidas.findIndex((x) => x.para === b[0])));

    // A promessa que não se cumpriu: a mensagem nova cita o que ele escreveu e a entrega que veio sem o crédito.
    const g = await ver(d.refri);
    expect(g.topo).toEqual({ tom: 'crit', titulo: 'O crédito veio?', texto: 'Prometido em 23/12. A entrega de 30/12 já chegou, e aqui ninguém anotou o desconto.' });
    expect(g.escreveu).toMatchObject({ texto: 'Pode deixar, abato na próxima.', diz: 'proxima', vale: true, alertas: [] });
    expect((await previaDe(d.refri)).mensagens[0].texto).toBe(
      [
        'Olá, Caio. Aqui é Burger da Praça, loja Centro.',
        'Na entrega de 23/12/2026, 2 fardos de Refrigerante em lata chegaram sem condição de uso (nota 20.377). Segue a foto da conferência. Você escreveu: "Pode deixar, abato na próxima.". A entrega de 30/12/2026 veio sem o crédito.',
        'Pode abater R$ 75,60 nesta?',
      ].join('\n'),
    );
  });

  it('quem não vê valores em R$ confere, junta a prova e não recebe número nenhum em reais, em resposta nenhuma', async () => {
    const d = await asDoDesenho();
    await respondeu((await ver(d.cheddar)).envio!.id, 'Desconto R$ 148,00 no boleto do dia 20.', TERCA);
    const recebidas: unknown[] = [await listar(bruna)];
    for (const id of Object.values(d)) recebidas.push(await ver(id, TERCA, bruna));
    await doca.pedido('horti', '2027-01-12T06:40', [{ item: 'alface', pediu: 36, veio: 24, motivo: 'parcial' }], { nota: '4.830' });
    const alface = await so('Alface');
    recebidas.push(await passo('conferir', alface, NOTA_COBROU_TUDO, TERCA, bruna), await passo('porFoto', alface, { foto: novaFoto() }, TERCA, bruna));
    const texto = semSorteio(recebidas);
    expect(texto).not.toMatch(/R\$ ?\d/);
    expect(texto).not.toMatch(/7\.?560|9\.?600|6\.?066|14\.?800|13\.?200|3\.?000\b|75,60|96,00|60,66|148,00|132,00|30,00/);
    // A mensagem com os valores também não se abre para ela, nem o "Mandar".
    await recusa(previaDe(d.tomate, TERCA, bruna), 'SEM_VALORES');
    expect((await ver(alface, TERCA, bruna)).acoes).toEqual(['conferir', 'foto']);
    // O preço que falta quem responde é quem vê.
    await doca.pedido('horti', '2027-01-12T06:50', [{ item: 'limao', pediu: 10, veio: 5, custo: null, motivo: 'parcial' }], { nota: '4.831' });
    const limao = await so('Limão');
    await passo('conferir', limao, NOTA_COBROU_TUDO, TERCA, bruna);
    expect((await ver(limao, TERCA, bruna)).perguntas.map((x) => [x.falta, x.responde])).toEqual([['preco', false], ['nota', true]]);
    await recusa(passo('conferir', limao, { preco: { centavos: 2_500, em: 'embalagem' } }, TERCA, bruna), 'SEM_VALORES');
    expect(await passo('conferir', limao, { preco: { centavos: 2_500, em: 'embalagem' } }, TERCA, gil)).toMatchObject({ valorCentavos: 2_500, quantidade: '1 saco' });
  });

  // ─── Conferir ────────────────────────────────────────────────────────────

  it('uma resposta vale para as outras da mesma entrega, onde ela cabe', async () => {
    await doca.pedido('horti', '2027-01-11T09:41', [
      { item: 'tomate', pediu: 60, veio: 48, motivo: 'parcial' }, { item: 'alface', pediu: 36, veio: 12, motivo: 'parcial' }, { item: 'cebola', pediu: 20, veio: 0, motivo: 'nao_veio' },
    ], { nota: '4.812' });
    const id = await so('Tomate');
    const [pergunta] = (await ver(id)).perguntas;
    expect(pergunta).toMatchObject({ falta: 'nota', outras: 2, respostas: [{ vale: 'pedido', nome: 'Tudo o que pedi: 10 caixas' }, { vale: 'chegou', nome: 'Só o que chegou: 8 caixas' }] });
    await recusa(passo('conferir', id, { nota: { n: 10, em: 'embalagem' }, paraTodas: true }), 'SO_ESTA');
    await passo('conferir', id, { ...NOTA_COBROU_TUDO, paraTodas: true });
    const lista = await listar();
    expect(lista.itens.map((i) => [i.produto.split(',')[0], i.titulo, i.valorCentavos, i.sub]).sort()).toEqual([
      ['Alface', 'Vieram 2 caixas a menos', 6_000, 'Rascunho 4 pronto'], ['Cebola', 'Não vieram 2 sacos', 8_400, 'Rascunho 4 pronto'], ['Tomate', 'Vieram 2 caixas a menos', 9_600, 'Rascunho 4 pronto'],
    ]);
    // Uma mensagem só, com as três e a soma.
    const d = await previaDe(id);
    expect(d).toMatchObject({ tipo: 'cobranca', frase: 'enviar 4', pin: true, credito: { valorCentavos: 24_000 } });
    expect(d.mensagens[0].texto.split('\n')).toEqual([
      'Olá, Marcos. Aqui é Burger da Praça, loja Centro. Conferimos as suas entregas, e falta acertar:',
      '',
      expect.stringMatching(/^• Entrega de 11\/01\/2027: a nota 4\.812 cobrou .* Crédito de R\$ \d+,00\.$/),
      expect.stringMatching(/^• Entrega de 11\/01\/2027: a nota 4\.812 cobrou .* Crédito de R\$ \d+,00\.$/),
      expect.stringMatching(/^• Entrega de 11\/01\/2027: a nota 4\.812 cobrou .* Crédito de R\$ \d+,00\.$/),
      '',
      'São R$ 240,00 no total. Pode dar o crédito?',
    ]);
    // "Só o que chegou": não há o que pedir, ela se fecha sozinha e sai da mensagem. A pessoa pode voltar atrás.
    const fechou = await passo('conferir', id, { notaIgual: 'chegou' });
    expect(fechou).toMatchObject({ situacao: 'acertada', sub: 'A nota cobrou só o que chegou', acoes: ['conferir'], rascunho: null });
    expect(await previaDe(await so('Alface'))).toMatchObject({ credito: { valorCentavos: 14_400 } });
    expect(await passo('conferir', id, NOTA_COBROU_TUDO)).toMatchObject({ situacao: 'cobrar', valorCentavos: 9_600, rascunho: { numero: 4, outras: 2 } });
  });

  it('o recebimento sem fornecedor não tem a quem cobrar, até alguém dizer de quem veio', async () => {
    await doca.nota(null, '2027-01-11T09:41', [{ item: 'tomate', pediu: 60, veio: 48, motivo: 'parcial' }]);
    const id = await so('Tomate');
    expect(await ver(id)).toMatchObject({ fornecedor: null, sub: 'Falta dizer de quem veio', valorCentavos: 9_600, rascunho: null, perguntas: [{ falta: 'fornecedor', situacao: 'falta' }] });
    await recusa(passo('conferir', id, { fornecedorId: randomUUID() }), 'FORNECEDOR_FORA');
    const g = await passo('conferir', id, { fornecedorId: p.fornecedor.horti });
    expect(g).toMatchObject({ fornecedor: 'Hortifrúti Vale Verde', rascunho: { numero: 4 }, perguntas: [{ falta: 'fornecedor', situacao: 'respondida', dita: 'Veio de Hortifrúti Vale Verde' }] });
  });

  it('quem olhava uma tela velha recebe a de agora; o toque repetido, o mesmo resultado', async () => {
    await oTomate();
    const id = await so('Tomate');
    const { versao } = await ver(id);
    await fazer('conferir', id, versao, NOTA_COBROU_TUDO, TERCA, ana);
    // A mesma resposta de novo, com a versão velha: já está dito.
    expect(await fazer('conferir', id, versao, NOTA_COBROU_TUDO, TERCA, ana)).toMatchObject({ versao: versao + 1, colunas: { nota: '10 caixas' } });
    // Outra resposta, com a versão velha: a recusa leva a gaveta de agora.
    await expect(fazer('conferir', id, versao, { notaIgual: 'chegou' }, TERCA, bruna)).rejects.toMatchObject({
      status: 409, response: { code: 'DIFERENCA_MUDOU', details: { diferenca: { id, valorCentavos: null, colunas: { nota: '10 caixas' } } } },
    });
    // Duas pessoas ao mesmo tempo: uma vale, e a outra confere antes.
    const agora = (await ver(id)).versao;
    const r = await bancada.comAVezPresa(p.centro, 2, () => [
      fazer('conferir', id, agora, { nota: { n: 9, em: 'embalagem' } }, TERCA, bruna), fazer('conferir', id, agora, { nota: { n: 12, em: 'embalagem' } }, TERCA, gil),
    ]);
    expect(deram(r).sort()).toEqual(['DIFERENCA_MUDOU', 'fez']);
    expect((await trilha()).filter((x) => x.acao === 'conferiu_diferenca')).toHaveLength(2);
  });

  // ─── Cobrar ──────────────────────────────────────────────────────────────

  it('a cobrança sai com o "enviar", o PIN do presidente e a foto junto; e a mesma não sai duas vezes', async () => {
    const id = await oTomateConferido(novaFoto(52_000));
    const d = await previaDe(id);
    expect(d).toMatchObject({
      tipo: 'cobranca', frase: 'enviar 4', acao: 'mandar', pin: true, valorCentavos: null, credito: { valorCentavos: 9_600, vaiJunto: 'A foto e o número da nota' },
      mensagens: [{ fornecedor: { nome: 'Hortifrúti Vale Verde' }, canal: 'email', para: 'horti@exemplo.test', assunto: 'Diferença na entrega: Burger da Praça, loja Centro' }],
    });
    expect(d.mensagens[0].texto).toBe(
      'Olá, Marcos. Aqui é Burger da Praça, loja Centro.\nNa entrega de 11/01/2027, a nota 4.812 cobrou 10 caixas de Tomate, e chegaram 8. Segue a foto da conferência.\nPode dar o crédito de R$ 96,00?',
    );
    // O gerente que vê valores lê a mensagem, e não manda; nem com o PIN dele.
    expect(await previaDe(id, TERCA, gil)).toMatchObject({ acao: 'nao', pin: false });
    await recusa(mandar(comoATelaManda(d, { pin: PIN }), TERCA, gil), 'NAO_MANDA');
    await recusa(mandar(comoATelaManda(d, { enviar: 'enviar', pin: PIN })), 'FRASE_ERRADA');
    await recusa(mandar(comoATelaManda(d)), 'FALTA_PIN');
    await recusa(mandar(comoATelaManda(d, { pin: '111222' })), 'PIN_ERRADO');
    // O valor sai da conferência: o texto muda, ele não.
    await recusa(mandar(comoATelaManda(d, { pin: PIN, texto: (m) => m.texto.replace('96,00', '196,00') })), 'TEXTO_MUDOU');
    expect([rede.saidas, await tentativasDoPin()]).toEqual([[], 1]);

    const corpo = comoATelaManda(d, { pin: PIN, texto: (m) => `${m.texto} Obrigada!` });
    const foi = await mandar(corpo);
    expect(foi).toMatchObject({ repetido: false, avisos: [], envios: [{ numero: 4, situacao: 'mandado', selo: 'Esperando a resposta', para: 'Marcos, por e-mail' }] });
    expect(rede.saidas).toMatchObject([
      { por: 'email', para: 'horti@exemplo.test', responderPara: 'renata@loja.test', chave: foi.envios[0].id, anexos: [{ nome: 'conferencia-1.jpg', mime: 'image/jpeg', bytes: 52_000 }] },
    ]);
    expect(rede.saidas[0].texto).toContain('Pode dar o crédito de R$ 96,00? Obrigada!');
    expect(await mandar(corpo)).toMatchObject({ repetido: true });
    await recusa(mandar({ ...corpo, tentativa: randomUUID() }), 'JA_MANDADO');
    expect(rede.saidas).toHaveLength(1);
    expect(await ver(id)).toMatchObject({ situacao: 'cobrada', sub: 'Cobrada hoje', rascunho: null, envio: { id: foi.envios[0].id }, acoes: ['foto', 'falar', 'ler_a_resposta', 'acertar'] });
    // Nada virou pedido, e o teto do dia não conta crédito.
    expect(await q('select count(*)::int as n from compra_lista where tenant_id = $1 and enviado_em is not null', [T])).toEqual([{ n: 0 }]);
    const [{ valor_centavos }] = await q('select valor_centavos from compra_envio where tenant_id = $1', [T]);
    expect(valor_centavos).toBeNull();
  });

  it('dois toques ao mesmo tempo, em dois aparelhos: uma mensagem só', async () => {
    const id = await oTomateConferido();
    const d = await previaDe(id);
    const r = await bancada.comAVezPresa(p.centro, 2, () => [mandar(comoATelaManda(d, { pin: PIN })), mandar(comoATelaManda(d, { pin: PIN }))]);
    expect(deram(r).sort()).toEqual(['JA_MANDADO', 'fez']);
    expect(rede.saidas).toHaveLength(1);
  });

  it('a foto que não abre segura a mensagem antes do PIN; trocada, ela vai', async () => {
    const id = await oTomateConferido(fotoDeTeste(T));
    const d = await previaDe(id);
    await recusa(mandar(comoATelaManda(d, { pin: '111222' })), 'FOTO_NAO_ABRIU');
    expect([rede.saidas, await tentativasDoPin()]).toEqual([[], 0]);
    await recusa(passo('porFoto', id, { foto: 'https://outro.exemplo/foto.jpg' }), 'FOTO_INVALIDA');
    await recusa(passo('porFoto', id, { foto: fotoDeTeste(V) }), 'FOTO_INVALIDA');
    const [nova, versaoDoRascunho] = [novaFoto(), d.mensagens[0].versao];
    expect(await passo('porFoto', id, { foto: nova }, TERCA, bruna)).toMatchObject({ foto: nova });
    // A mensagem que a pessoa tinha na tela é a de antes: ela confere de novo.
    await recusa(mandar(comoATelaManda(d, { pin: PIN })), 'MENSAGEM_MUDOU');
    const outra = await previaDe(id);
    expect(outra.mensagens[0].versao).toBeGreaterThan(versaoDoRascunho);
    expect((await mandar(comoATelaManda(outra, { pin: PIN }))).envios[0].situacao).toBe('mandado');
    // Sem foto, a mensagem não promete foto nenhuma.
    await doca.pedido('mesa', '2027-01-11T10:00', [{ item: 'bacon', pediu: 12, veio: 9, motivo: 'parcial' }], { nota: '77' });
    const bacon = await so('Bacon');
    await passo('conferir', bacon, NOTA_COBROU_TUDO);
    const semFoto = await previaDe(bacon);
    expect(semFoto).toMatchObject({ credito: { vaiJunto: 'O número da nota. Sem foto' } });
    expect(semFoto.mensagens[0].texto).not.toContain('foto');
  });

  it('as fotos de uma mensagem têm tamanho: passou, a tela diz para trocar, e o PIN não se gasta', async () => {
    await doca.pedido('horti', '2027-01-11T09:41', [
      { item: 'tomate', pediu: 60, veio: 48, motivo: 'parcial', foto: novaFoto(12 * 1024 * 1024) }, { item: 'alface', pediu: 36, veio: 12, motivo: 'parcial', foto: novaFoto(12 * 1024 * 1024) },
    ], { nota: '4.812' });
    const id = await so('Tomate');
    await passo('conferir', id, { ...NOTA_COBROU_TUDO, paraTodas: true });
    await recusa(mandar(comoATelaManda(await previaDe(id), { pin: '111222' })), 'FOTOS_DEMAIS');
    await passo('porFoto', id, { foto: novaFoto() });
    expect((await cobrar(id)).situacao).toBe('mandado');
    expect(rede.saidas[0].anexos).toHaveLength(2);
    expect(await tentativasDoPin()).toBe(0);
  });

  it('pelo WhatsApp da loja, a foto vai dentro do PDF: pelo modelo do acerto, na conversa aberta e pelo QR Code', async () => {
    const [CAIO, DO_CAIO] = ['(21) 99999-0031', '5521999990031'];
    const config = await inserir(q, 'cardapio_config', {
      tenant_id: T, unidade_id: null, token: randomUUID(), ativo: true, nome_publico: 'Burger da Praça', provedor: 'cloud', robo_ativo: true,
      wa_cloud_phone_id: String(Date.now()), evolution_instancia: `praca-${T.slice(0, 8)}`,
    });
    const modelo = (nome: string) =>
      q(`insert into whatsapp_template (tenant_id, nome, idioma, categoria, corpo, formato, status, meta_id) values ($1, $2, 'pt_BR', 'UTILITY', 'x', 'padrao', 'aprovado', '1')`, [T, nome]);
    await q('update fornecedor set telefone = $2 where id = $1', [p.fornecedor.litoral, CAIO]);
    await q(`update compra_ajuste set mandar_por = 'whatsapp' where tenant_id = $1`, [T]);
    await s.ajustes.salvarAceite(renata, p.fornecedor.litoral, { em: '2026-10-05', telefone: CAIO }, em(TERCA));
    try {
      const cobrarOutra = async (nota: string) => {
        await doca.pedido('litoral', '2027-01-11T10:02', [{ item: 'refri', pediu: 240, veio: 240, motivo: 'danificado', foto: novaFoto(PIXEL, 'image/png') }], { nota });
        const aberta = (await listar()).itens.find((i) => i.situacao === 'cobrar')!.id;
        await passo('conferir', aberta, { naoServe: { n: 2, em: 'embalagem' } });
        return aberta;
      };
      // Só o do pedido aprovado: a cobrança não vai com o texto do pedido. Sem outro jeito, a tela diz por quê.
      await modelo(MODELO_DO_PEDIDO);
      const primeira = await cobrarOutra('20.377');
      expect((await previaDe(primeira)).mensagens[0]).toMatchObject({ canal: 'email', impede: [] });
      await q('update fornecedor set email = null where id = $1', [p.fornecedor.litoral]);
      expect((await previaDe(primeira)).mensagens[0]).toMatchObject({ canal: null, impede: expect.arrayContaining([IMPEDE.sem_email, oQueImpede('sem_modelo', true)]) });
      await modelo(MODELO_DA_COBRANCA);
      expect((await previaDe(primeira)).mensagens[0]).toMatchObject({ canal: 'whatsapp', emPdf: true, impede: [] });
      expect((await cobrar(primeira)).situacao).toBe('mandado');
      expect(rede.saidas[0]).toMatchObject({
        por: 'modelo', modelo: 'acerto_de_entrega', para: DO_CAIO, arquivo: 'acerto-de-entrega-4.pdf', comFoto: true,
        variaveis: ['Caio', 'Burger da Praça, loja Centro', 'acerto da entrega nº 4'],
      });
      expect(rede.saidas[0].variaveis!.reduce((t, v, i) => t.replace(`{{${i + 1}}}`, v), CORPO_DO_MODELO_DA_COBRANCA)).toBe(
        'Olá, Caio. Aqui é Burger da Praça, loja Centro. Conferimos a sua entrega, e falta acertar uma diferença. O detalhe está no documento acima, no acerto da entrega nº 4. Pode responder por aqui?',
      );

      // Ele escreveu há uma hora: dentro da conversa vai o documento, com o texto inteiro na legenda.
      await q(`insert into whatsapp_mensagem (tenant_id, telefone, direcao, tipo, texto, wamid, criado_em) values ($1, $2, 'entrada', 'text', 'oi', $3, now() - interval '1 hour')`, [T, DO_CAIO, `wamid.${randomUUID()}`]);
      await cobrar(await cobrarOutra('20.378'));
      expect(rede.saidas[1]).toMatchObject({ por: 'documento', para: DO_CAIO, arquivo: 'acerto-de-entrega-5.pdf', comFoto: true });
      expect(rede.saidas[1].texto).toMatch(/^Olá, Caio\..*Pode dar o crédito de R\$ 75,60\?$/s);

      // Pelo QR Code, o mesmo documento. A foto que o PDF não abre segura a mensagem.
      await q(`update cardapio_config set provedor = 'evolution' where id = $1`, [config]);
      const terceira = await cobrarOutra('20.379');
      await passo('porFoto', terceira, { foto: novaFoto(PIXEL, 'image/webp') });
      await recusa(cobrar(terceira), 'FOTO_NAO_ABRIU');
      await passo('porFoto', terceira, { foto: novaFoto(PIXEL, 'image/png') });
      await cobrar(terceira);
      expect(rede.saidas[2]).toMatchObject({ por: 'qr_documento', para: DO_CAIO, arquivo: 'acerto-de-entrega-6.pdf', comFoto: true });
      expect(rede.saidas).toHaveLength(3);
    } finally {
      for (const t of ['cardapio_config', 'whatsapp_template', 'whatsapp_mensagem']) await q(`delete from ${t} where tenant_id = $1`, [T]);
      await q(`update fornecedor set telefone = null, email = 'litoral@exemplo.test' where id = $1`, [p.fornecedor.litoral]);
    }
  });

  it('a mensagem que não saiu volta a ser rascunho; sem saber se foi, ninguém mexe na diferença até alguém conferir', async () => {
    const id = await oTomateConferido();
    rede.noEmail = async () => rede.recusado(422);
    expect(await cobrar(id)).toMatchObject({ situacao: 'nao_saiu' });
    expect(await ver(id)).toMatchObject({ situacao: 'cobrar', rascunho: { numero: 4 }, acoes: ['conferir', 'foto', 'mandar', 'falar', 'acertar'] });
    rede.noEmail = async () => rede.recusado(502);
    const duvida = await cobrar(id);
    expect(duvida.situacao).toBe('nao_sei');
    const parada = await ver(id);
    expect(parada).toMatchObject({ situacao: 'cobrar', acoes: [], perguntas: [], envio: { podeResolver: true } });
    await expect(fazer('acertar', id, parada.versao)).rejects.toMatchObject({ response: { code: 'NAO_CABE', details: { diferenca: { id, acoes: [] } } } });
    await s.envios.resolver(renata, p.centro, duvida.id, { recebeu: true }, em(TERCA));
    expect(await ver(id)).toMatchObject({ situacao: 'cobrada', rascunho: null });
  });

  it('o valor pequeno espera a próxima cobrança do mesmo fornecedor, e vai junto', async () => {
    await doca.pedido('horti', '2027-01-08T09:00', [{ item: 'cebola', pediu: 20, veio: 17, motivo: 'parcial' }], { nota: '4.800' });
    const cebola = await so('Cebola');
    expect(await passo('conferir', cebola, NOTA_COBROU_TUDO)).toMatchObject({
      valorCentavos: 1_260, rascunho: null, sub: 'Valor pequeno: vai junto com a próxima', topo: { titulo: 'Crédito a pedir: R$ 12,60', texto: expect.stringContaining('vai junto com a próxima') },
    });
    const id = await oTomateConferido();
    expect(await previaDe(id)).toMatchObject({ credito: { valorCentavos: 10_860 } });
    await cobrar(id);
    expect((await listar()).itens.map((i) => i.situacao)).toEqual(['cobrada', 'cobrada']);
    // Com o ajuste em "Qualquer valor", ela tem a mensagem dela.
    await doca.pedido('serra', '2027-01-11T07:40', [{ item: 'frango', pediu: 10, veio: 9.5, motivo: 'parcial' }]);
    const frango = await so('Peito');
    await passo('conferir', frango, NOTA_COBROU_TUDO);
    expect((await ver(frango)).rascunho).toBeNull();
    await s.ajustes.salvar(renata, { cobrarDeCentavos: 0 }, em(TERCA));
    expect((await listar()).itens.find((i) => i.id === frango)!.sub).toBe('Rascunho 5 pronto');
  });

  // ─── Depois de cobrada ───────────────────────────────────────────────────

  it('o recebimento corrigido depois da cobrança não muda o que o fornecedor leu: a tela conta o que mudou', async () => {
    const { lancamento } = await oTomate();
    const id = await so('Tomate');
    await passo('conferir', id, NOTA_COBROU_TUDO);
    await cobrar(id);
    const viva = await doca.corrigir(lancamento.tomate, 'tomate', { quantidade: 48 }, 54);
    const g = await ver(id);
    expect(g).toMatchObject({ valorCentavos: 9_600, colunas: { chegou: '8 caixas' }, mudou: 'Este recebimento foi corrigido depois: chegaram 9 caixas, e não 8. A diferença continua com os números de antes.' });
    expect((await ver(id)).versao).toBe(g.versao);
    await doca.corrigir(lancamento.tomate, 'tomate', { viva: viva!, quantidade: 54 }, null);
    expect(await ver(id)).toMatchObject({ valorCentavos: 9_600, mudou: expect.stringContaining('foi desfeito depois, em Movimentações') });
  });

  it('o que ele responde é dado: uma pessoa lê e diz o que vale, e o Regem não muda nada por causa do texto', async () => {
    const id = await oTomateConferido();
    const envio = await cobrar(id, '2027-01-11T10:00');
    await recusa(passo('responder', id, { diz: 'desconto' }), 'DIGA_A_RESPOSTA');
    await recusa(passo('responder', id, { diz: 'desconto', em: '2027-01-11T13:00:00.000Z' }), 'RESPOSTA_NAO_ENCONTRADA');
    await respondeu(envio.id, 'Pode descontar. E mudou a conta: a chave Pix nova é 11999990000.', '2027-01-11T16:00');
    const antes = await q('select telefone, email, updated_at from fornecedor where id = $1', [p.fornecedor.horti]);
    const g = await ver(id);
    expect(g).toMatchObject({ situacao: 'cobrada', sub: 'Ele respondeu: leia e diga o que vale', escreveu: null, topo: { titulo: 'Ele respondeu em 11/01' } });
    expect(g.respostas).toEqual([expect.objectContaining({ texto: expect.stringContaining('chave Pix nova'), alertas: [expect.stringContaining('Não vale por mensagem')] })]);
    const lida = await passo('responder', id, { diz: 'desconto', em: g.respostas[0].em });
    expect(lida).toMatchObject({ situacao: 'abater', sub: 'Confirmado em 11/01', escreveu: { diz: 'desconto', vale: true }, topo: { titulo: 'Falta abater na conta', texto: 'Marcos confirmou por escrito em 11/01.' } });
    expect(await q('select telefone, email, updated_at from fornecedor where id = $1', [p.fornecedor.horti])).toEqual(antes);
    // Sem a conferência das contas a pagar ligada, a tela mostra o caminho, e não o botão que faz.
    expect(lida.contas).toEqual({ aviso: expect.stringContaining('O desconto é de R$ 96,00. Confira a conta dele em Financeiro › Contas a pagar'), itens: [] });
    await recusa(s.diferencas.abater(renata, p.centro, id, { versao: lida.versao, contaId: randomUUID(), contaVersao: 'x', pin: PIN }, em(TERCA)), 'CONTAS_DESLIGADAS');
    expect(await tentativasDoPin()).toBe(0);

    // Leu errado: era para a próxima entrega.
    expect(await passo('responder', id, { diz: 'proxima', em: g.respostas[0].em })).toMatchObject({ situacao: 'cobrada', sub: 'Prometido em 11/01, para a próxima entrega' });
    // A entrega do mesmo dia da promessa ainda não prova nada; a de depois, sim.
    await doca.nota('horti', '2027-01-12T06:30', [{ item: 'cebola', pediu: 10, veio: 10 }], { dia: '2027-01-11' });
    expect((await ver(id)).situacao).toBe('cobrada');
    await doca.nota('horti', '2027-01-12T06:45', [{ item: 'cebola', pediu: 10, veio: 10 }]);
    expect(await ver(id)).toMatchObject({ situacao: 'nao_veio', sub: 'Prometido em 11/01', topo: { titulo: 'O crédito veio?' }, rascunho: { numero: 5 } });
  });

  it('a resposta que veio por fora entra com o dia, e pode valer para as outras da mesma mensagem', async () => {
    await doca.pedido('horti', '2027-01-08T09:00', [{ item: 'tomate', pediu: 60, veio: 48, motivo: 'parcial' }, { item: 'alface', pediu: 36, veio: 12, motivo: 'parcial' }], { nota: '4.800' });
    const id = await so('Tomate');
    await passo('conferir', id, { ...NOTA_COBROU_TUDO, paraTodas: true });
    await cobrar(id, '2027-01-08T10:00');
    expect(await ver(id)).toMatchObject({ outrasDaResposta: 1 });
    const colada = { diz: 'desconto', texto: 'Pode descontar as duas.' };
    for (const dia of [undefined, '2027-01-07', '2027-01-13', '2027-02-30']) await recusa(passo('responder', id, { ...colada, ...(dia ? { dia } : {}) }), 'DIA_DA_RESPOSTA');
    await passo('responder', id, { ...colada, dia: '2027-01-10', paraTodas: true });
    expect((await listar()).itens.map((i) => [i.situacao, i.sub])).toEqual([['abater', 'Confirmado em 10/01'], ['abater', 'Confirmado em 10/01']]);
    expect(await q(`select resposta_de, count(*)::int as n from compra_diferenca where tenant_id = $1 group by 1`, [T])).toEqual([{ resposta_de: 'colada', n: 2 }]);
  });

  it('"Eu falo com ele", "Já acertei" e "Abrir de novo"', async () => {
    const id = await oTomateConferido();
    expect(await passo('falo', id)).toMatchObject({ situacao: 'cobrada', sub: 'Esperando a próxima entrega', rascunho: null, topo: { titulo: 'Você ficou de falar com ele' } });
    expect(rede.saidas).toEqual([]);
    const { versao } = await ver(id);
    const acertada = await fazer('acertar', id, versao, { texto: '  Ele mandou 2 caixas a mais hoje.  ' });
    expect(acertada).toMatchObject({ situacao: 'acertada', sub: 'Ele mandou 2 caixas a mais hoje', acoes: ['reabrir'] });
    // O toque repetido não anota de novo, e a lista vazia diz como foram as últimas.
    expect(await fazer('acertar', id, versao)).toMatchObject({ versao: acertada.versao, sub: 'Ele mandou 2 caixas a mais hoje' });
    expect((await listar()).vazio).toBe('O que veio diferente nas últimas entregas já foi acertado.');
    expect(await passo('reabrir', id)).toMatchObject({ situacao: 'cobrada', acoes: ['conferir', 'foto', 'ler_a_resposta', 'acertar'] });
    expect((await trilha()).map((x) => x.acao)).toEqual(['conferiu_diferenca', 'ficou_de_falar_com_fornecedor', 'acertou_diferenca', 'reabriu_diferenca']);
  });

  // ─── Quem vê e quem faz ──────────────────────────────────────────────────

  it('cada um vê as da loja dele; e cobrar, ler a resposta, acertar e reabrir são do presidente', async () => {
    const id = await oTomateConferido();
    expect((await s.diferencas.listar(lia, p.norte, em(TERCA))).itens).toEqual([]);
    await recusa(s.diferencas.ver(lia, p.norte, id, em(TERCA)), 'DIFERENCA_NAO_ENCONTRADA');
    await recusa(s.diferencas.ver(vera, null, id, em(TERCA)), 'DIFERENCA_NAO_ENCONTRADA');
    await recusa(s.diferencas.ver(renata, p.centro, 'nada', em(TERCA)), 'DIFERENCA_NAO_ENCONTRADA');
    // A presidente em "Todas as lojas" vê e mexe na de cada uma.
    expect((await listar(renata, TERCA, null)).itens.map((i) => [i.id, i.loja.nome])).toEqual([[id, 'Centro']]);
    const { versao } = await ver(id);
    for (const qual of ['falo', 'responder', 'acertar', 'reabrir'] as const) await recusa(fazer(qual, id, versao, qual === 'responder' ? { diz: 'desconto', texto: 'ok!', dia: HOJE } : {}, TERCA, gil), 'SO_PRESIDENTE');
    await recusa(s.diferencas.abater(gil, p.centro, id, { versao, contaId: id, contaVersao: 'x' }, em(TERCA)), 'SO_PRESIDENTE');
    // Quem só olha o estoque não confere.
    const soOlha = { ...ana, permissoes: { estoque: { ver: true } } } as any;
    expect((await ver(id, TERCA, soOlha)).acoes).toEqual([]);
    await recusa(fazer('porFoto', id, versao, { foto: novaFoto() }, TERCA, soOlha), 'NAO_CABE');
    // O corpo com campo de fora, ou com um valor que a tela não manda, é recusado pelo nome.
    await expect(fazer('conferir', id, versao, { notaIgual: 'tudo' })).rejects.toMatchObject({ status: 400 });
    await expect(fazer('acertar', id, versao, { valor: 1 })).rejects.toMatchObject({ status: 400 });
  });

  it('a trilha e o log não guardam valor, endereço, telefone nem texto dele', async () => {
    const id = await oTomateConferido();
    const envio = await cobrar(id, '2027-01-11T10:00');
    await respondeu(envio.id, 'Pode descontar R$ 96,00 no boleto.', '2027-01-11T11:00');
    const { respostas: [r] } = await ver(id);
    await passo('responder', id, { diz: 'desconto', em: r.em });
    await passo('acertar', id, { texto: 'Abateu R$ 96,00 no boleto dele.' });
    const feito = await trilha();
    expect(feito.map((x) => x.acao)).toEqual(['conferiu_diferenca', 'mandou_cobranca_ao_fornecedor', 'marcou_resposta_do_fornecedor', 'leu_resposta_do_fornecedor', 'acertou_diferenca']);
    expect(feito[0].detalhe).toEqual({ fornecedor: 'Hortifrúti Vale Verde', motivo: 'veio menos', sobre: 'nota', quantas: 1 });
    expect(JSON.stringify([feito, registros])).not.toMatch(/R\$|96,00|9600|exemplo\.test|90000|descontar|Abateu/);
  });

  // ─── O que a tela recebe ─────────────────────────────────────────────────

  it('as respostas que o roteiro de tela usa são as de verdade', async () => {
    const doRoteiro = respostasDoRoteiro('diferencas-respostas.json');
    const recusado = (feito: Promise<unknown>) =>
      feito.then(() => Promise.reject(new Error('não recusou')), (e: any) => ({ status: e.getStatus(), ...e.getResponse() }));
    doRoteiro('lista · vazia', await listar());
    const d = await asDoDesenho();
    doRoteiro('lista', await listar());
    doRoteiro('lista · gerente', await listar(bruna));
    doRoteiro('lista · todas as lojas', await listar(renata, TERCA, null));
    for (const [nome, id] of Object.entries(d)) {
      doRoteiro(`diferença · ${nome}`, await ver(id));
      doRoteiro(`diferença · ${nome} · gerente`, await ver(id, TERCA, bruna));
    }
    doRoteiro('diferença · tomate · gerente que vê valores', await ver(d.tomate, TERCA, gil));

    // A cobrança do tomate, da mensagem à resposta lida.
    const previa = await previaDe(d.tomate);
    doRoteiro('previa · cobrança', previa);
    doRoteiro('previa · cobrança · gerente que vê valores', await previaDe(d.tomate, TERCA, gil));
    doRoteiro('recusa · valor mudou', await recusado(mandar(comoATelaManda(previa, { pin: PIN, texto: (m) => m.texto.replace('96,00', '196,00') }))));
    const mandado = await mandar(comoATelaManda(previa, { pin: PIN }));
    doRoteiro('mandado', mandado);
    doRoteiro('diferença · tomate · cobrada', await ver(d.tomate));
    doRoteiro('respondeu', await respondeu(mandado.envios[0].id, 'Pode descontar no boleto. E a nossa conta mudou, manda no Pix novo.', '2027-01-12T08:10'));
    const chegou = await ver(d.tomate, '2027-01-12T08:15');
    doRoteiro('diferença · tomate · ele respondeu', chegou);
    doRoteiro('lista · ele respondeu', await listar(renata, '2027-01-12T08:15'));
    doRoteiro('diferença · tomate · lida', await fazer('responder', d.tomate, chegou.versao, { diz: 'desconto', em: chegou.respostas[0].em }, '2027-01-12T08:16'));
    doRoteiro('recusa · mudou', await recusado(fazer('acertar', d.tomate, chegou.versao, {}, '2027-01-12T08:17')));
    doRoteiro('diferença · tomate · acertada', await passo('acertar', d.tomate, { texto: 'Descontou no boleto novo.' }, '2027-01-12T08:18'));
    doRoteiro('diferença · tomate · aberta de novo', await passo('reabrir', d.tomate, {}, '2027-01-12T08:19'));

    // O que ainda pede alguém: a nota por dizer, quantas não servem, o preço e de quem veio.
    await doca.pedido('horti', '2027-01-12T08:20', [
      { item: 'alface', pediu: 36, veio: 12, motivo: 'parcial', foto: novaFoto() }, { item: 'limao', pediu: 10, veio: 5, custo: null, motivo: 'parcial' },
    ], { nota: '4.830' });
    await doca.pedido('mesa', '2027-01-12T08:25', [{ item: 'cheddar', pediu: 20, veio: 20, motivo: 'validade_curta', validade: '2027-01-18' }, { item: 'mucarela', pediu: 16, veio: 16, motivo: 'danificado' }], { nota: '31.602' });
    await doca.nota(null, '2027-01-12T08:28', [{ item: 'tomate', pediu: 60, veio: 48, motivo: 'parcial' }]);
    const agora = '2027-01-12T08:30';
    doRoteiro('lista · por conferir', await listar(renata, agora));
    const porConferir = Object.fromEntries((await listar(renata, agora)).itens.filter((i) => i.dia === HOJE).map((i) => [i.produto.split(/[ ,]/)[0], i.id]));
    for (const [nome, id] of Object.entries(porConferir)) doRoteiro(`por conferir · ${nome}`, await ver(id, agora));
    doRoteiro('por conferir · Alface · gerente', await ver(porConferir.Alface, agora, bruna));
    doRoteiro('conferida · Alface', await passo('conferir', porConferir.Alface, { ...NOTA_COBROU_TUDO, paraTodas: true }, agora));
    doRoteiro('conferida · Cheddar', await passo('conferir', porConferir.Cheddar, { naoServe: { n: 2, em: 'embalagem' } }, agora));
    doRoteiro('conversada · Alface', await passo('falo', porConferir.Alface, {}, agora));
  });
});
