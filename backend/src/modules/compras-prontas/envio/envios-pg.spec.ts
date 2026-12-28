import { randomUUID } from 'node:crypto';
import { BadRequestException, Logger } from '@nestjs/common';
import type { AuthUser } from '../../../auth/auth-user';
import { respostasDoRoteiro } from '../../../common/respostas-do-roteiro.teste-spec';
import { semSorteio } from '../../../common/sem-sorteio.teste-spec';
import {
  abrirABancada, apagarOsJogos, CIDADE, deram, depois, inserir, recusa, semearALojaDoPrototipo, semearOsJogos, type Bancada, type LojaDoPrototipo,
} from '../compras-prontas.semente.teste-spec';
import { AGORA, FORNECEDORES } from '../compras-prontas.teste-spec';
import { comoATelaManda, montarOsServicos, RedeDeMentira, type Servicos } from './envio.bancada.teste-spec';
import { FOI_SEM_PEDIDO, NAO_SEI, PORQUE_NAO_SAIU } from './envio.textos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// MANDAR AO FORNECEDOR PELO REGEM (F2, mig 623) contra Postgres de verdade, com a rede de mentira: nenhum e-mail sai daqui. O que se prova:
// nada vai sem o "enviar" e o número; o que impede vem antes do PIN; o teto do dia vale com dois pedidos ao mesmo tempo; a mesma mensagem
// não sai duas vezes; sem saber se foi, nada sai de novo sozinho; o gerente sem valores não lê valor nenhum; e nem a trilha nem o log
// guardam endereço, telefone ou texto. O WhatsApp da loja está em `whatsapp-da-loja-pg.spec.ts`. Tudo inventado.
const doRoteiro = respostasDoRoteiro('envio-do-pedido-respostas.json');
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('envios-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

const PIN = '482913';
const FRASE = 'girassol na varanda';
const TETO = 250_000;
const CIDADE_DAQUI = CIDADE + 1;

descrever('mandar ao fornecedor pelo Regem (Postgres)', () => {
  const [T, V] = [randomUUID(), randomUUID()];
  let bancada: Bancada;
  let p: LojaDoPrototipo;
  let rede: RedeDeMentira;
  let s: Servicos;
  let [renata, bruna, lia, sandro, vera] = [] as unknown as AuthUser[];

  const q = (texto: string, valores: unknown[] = []) => bancada.q(texto, valores);

  beforeAll(async () => {
    bancada = await abrirABancada('envios-pg', { envio: true });
    process.env.RESEND_API_KEY = 're_de_mentira';
    rede = new RedeDeMentira();
    s = montarOsServicos(bancada.db, rede);
    await q(`insert into empresa (id, nome) values ($1, 'Burger da Praça'), ($2, 'Vizinha de Teste')`, [T, V]);
    p = await semearALojaDoPrototipo(q, T, CIDADE_DAQUI);
    await semearOsJogos(q, CIDADE_DAQUI);
    renata = await bancada.pessoa(T, 'Renata', 'presidente', null);
    bruna = await bancada.pessoa(T, 'Bruna', 'gerente', p.centro);
    lia = await bancada.pessoa(T, 'Lia', 'gerente', p.norte, true);
    sandro = await bancada.pessoa(T, 'Sandro', 'supervisao', p.centro);
    await inserir(q, 'unidade', { tenant_id: V, nome: 'Única' });
    vera = await bancada.pessoa(V, 'Vera', 'presidente', null);
    for (const u of [renata, bruna, lia]) await q(`update colaborador set email = $2 where id = $1`, [u.colaboradorId, `${u.nome!.toLowerCase()}@loja.test`]);
    await bancada.comPin(renata, PIN, FRASE);
    await bancada.comPin(bruna, PIN, FRASE);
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
  /** Os três pedidos prontos da terça às 7h: 4 (R$ 1.835,40), 5 (R$ 402,00) e 6 (R$ 2.925,50). */
  let [litoral, horti, mesa] = ['', '', ''];

  beforeEach(async () => {
    process.env.COMPRAS_PRONTAS = '1';
    rede.saidas = [];
    rede.noEmail = async () => rede.aceito();
    jest.spyOn(global, 'fetch').mockImplementation(rede.fetch as any);
    registros = [];
    for (const nivel of ['log', 'warn', 'error'] as const)
      jest.spyOn(Logger.prototype, nivel).mockImplementation((m: unknown) => void registros.push(String(m)));
    for (const t of ['compra_envio', 'compra_rascunho', 'compra_rascunho_loja', 'compra_item', 'compra_lista', 'compra_pin', 'compra_ajuste'])
      await q(`delete from ${t} where tenant_id = $1`, [T]);
    await q('insert into compra_ajuste (tenant_id, ultimo_numero, teto_dia_centavos) values ($1, 3, $2)', [T, TETO]);
    [litoral, horti, mesa] = (await s.pedidos.listar(renata, p.centro, AGORA)).pedidos.map((x) => x.id);
    marca = Number((await q('select coalesce(max(seq), 0) as seq from audit_log where tenant_id = $1', [T]))[0].seq);
  });
  afterEach(async () => {
    for (const volta of desfazer.reverse()) await volta();
    desfazer = [];
    jest.restoreAllMocks();
  });

  const previa = (quem: AuthUser, id: string, minuto = 0) => s.envios.previa(quem, p.centro, { itens: [{ id }] }, depois(minuto));
  const mandar = (quem: AuthUser, corpo: unknown, minuto = 0) => s.envios.mandar(quem, p.centro, corpo, depois(minuto));
  const mandarAgora = async (quem: AuthUser, id: string, mais: Parameters<typeof comoATelaManda>[1] = {}, minuto = 0) =>
    mandar(quem, comoATelaManda(await previa(quem, id, minuto), mais), minuto);
  const ver = (id: string, minuto = 0, quem = renata) => s.pedidos.ver(quem, p.centro, id, depois(minuto));
  const mudar = (id: string, versao: number, embalagens: Record<string, number>, minuto = 0) =>
    s.pedidos.mudarQuantidades(renata, p.centro, id, { versao, itens: Object.entries(embalagens).map(([chave, n]) => ({ itemId: p.item[chave], embalagens: n })) }, depois(minuto));
  /** Só a muçarela: o pedido da Boa Mesa cai para R$ 1.596,00 e cabe no teto sozinho. */
  const soAMucarela = () => mudar(mesa, 1, { cheddar: 0, bacon: 0, oleo: 0 });

  const envio = async (rascunho: string) =>
    (await q('select *, dia::text as dia_da_loja from compra_envio where rascunho_id = $1 order by reservado_em desc, id limit 1', [rascunho]))[0];
  const listas = () =>
    q(`select l.id, l.nome, l.fornecedor_id, l.data_recebimento::text as dia, l.status, l.enviado_em, l.enviado_canal,
              (select count(*)::int from compra_item i where i.lista_id = l.id) as itens
         from compra_lista l where l.tenant_id = $1 and l.deleted_at is null order by l.created_at`, [T]);
  const trilha = () => q(`select acao, detalhe, entidade_id, unidade_id from audit_log where tenant_id = $1 and seq > $2 order by seq`, [T, marca]);
  const tentativasDoPin = async () => Number((await q('select coalesce(sum(erros), 0) as n from compra_pin where tenant_id = $1', [T]))[0].n);
  const mudarColuna = async (tabela: string, id: string, coluna: string, valor: unknown) => {
    const chave = tabela === 'compra_ajuste' ? 'tenant_id' : 'id';
    const [{ antes }] = await q(`select ${coluna} as antes from ${tabela} where ${chave} = $1`, [id]);
    desfazer.push(() => q(`update ${tabela} set ${coluna} = $2 where ${chave} = $1`, [id, antes]));
    await q(`update ${tabela} set ${coluna} = $2 where ${chave} = $1`, [id, valor]);
  };
  const tetoPassaA = (centavos: number) => mudarColuna('compra_ajuste', T, 'teto_dia_centavos', centavos);

  // ─── O diálogo ───────────────────────────────────────────────────────────

  it('o diálogo diz para quem, por onde, o texto, o valor e o teto; e nada é gravado', async () => {
    const d = await previa(renata, litoral);
    expect(d).toEqual({
      tipo: 'pedido', frase: 'enviar 4', acao: 'mandar', porque: null, valorCentavos: 183_540, pin: false, avisosDoPin: [],
      teto: { titulo: 'Cabe', texto: 'R$ 1.835,40 de R$ 2.500,00, com o que já saiu hoje.' },
      mensagens: [
        {
          rascunhoId: litoral, numero: 4, versao: 1, fornecedor: { id: p.fornecedor.litoral, nome: 'Bebidas Litoral' }, canal: 'email',
          para: 'litoral@exemplo.test', quem: 'Caio, por e-mail', onde: 'litoral@exemplo.test', impede: [], emPdf: false, marcas: [],
          assunto: 'Pedido de compra nº 4: Burger da Praça, loja Centro',
          texto: [
            'Pedido de compra nº 4: Burger da Praça, loja Centro',
            'Fornecedor: Bebidas Litoral (a/c Caio)',
            'Entrega: quarta, 13/01, às 09:00',
            '',
            '• Cerveja long neck: 7 caixas de 24 garrafas',
            '• Refrigerante em lata: 25 fardos de 12 latas',
            '',
            'Pode confirmar por aqui?',
          ].join('\n'),
        },
      ],
    });
    // Acima do teto, o PIN entra; sem teto nenhum, também.
    expect(await previa(renata, mesa)).toMatchObject({ pin: true, teto: { titulo: 'Passa em R$ 425,50', texto: 'Por isso peço o PIN também.' }, avisosDoPin: [] });
    await tetoPassaA(0);
    expect(await previa(renata, horti)).toMatchObject({ pin: true, teto: { titulo: 'Você ainda não fixou', texto: 'Por isso peço o PIN também.' } });
    expect(await envio(litoral)).toBeUndefined();
    expect(await trilha()).toEqual([]);
  });

  it('o gerente sem "Ver valores em R$" lê se cabe ou passa, e nenhum valor em lugar nenhum', async () => {
    const cabe = await previa(bruna, litoral);
    expect(cabe).toMatchObject({ acao: 'mandar', pin: false, valorCentavos: null, teto: { titulo: 'Cabe', texto: 'Dentro do que a loja pode pedir por dia.' } });
    const passa = await previa(bruna, mesa);
    expect(passa).toMatchObject({
      acao: 'pedir', porque: 'Este pedido passa do teto do dia.', pin: false, valorCentavos: null, teto: { titulo: 'Passa', texto: 'Quem manda é o presidente.' },
    });
    const foi = await mandarAgora(bruna, litoral);
    const lista = await s.pedidos.listar(bruna, p.centro, depois(1));
    expect(foi.envios[0].situacao).toBe('mandado');
    expect(semSorteio([cabe, passa, foi, lista])).not.toMatch(/R\$|183.?540|1835|292.?550|2925|425/);
  });

  // ─── Mandar ──────────────────────────────────────────────────────────────

  it('dentro do teto, basta o "enviar" e o número: uma mensagem, o pedido em Estoque › Pedidos e a trilha sem endereço', async () => {
    const r = await mandarAgora(renata, litoral, { enviar: ' Enviar  4 ' });
    const e = await envio(litoral);
    expect(r).toMatchObject({
      repetido: false, avisos: [],
      envios: [{
        id: e.id, numero: 4, situacao: 'mandado', selo: 'Esperando a resposta', quando: 'hoje, às 07:00', para: 'Caio, por e-mail', onde: 'litoral@exemplo.test', quem: 'Renata',
        frase: 'A resposta vai para o e-mail de Renata: quando ela chegar, marque aqui. Se Caio não responder até hoje, às 12:00, aparece "Sem resposta".',
        podeResolver: false, podeMarcar: true, respostas: [],
      }],
    });
    // O que saiu: um e-mail só, com a chave deste envio, e a resposta a quem mandou.
    expect(rede.saidas).toHaveLength(1);
    expect(rede.saidas[0]).toMatchObject({ por: 'email', para: 'litoral@exemplo.test', chave: e.id, responderPara: 'renata@loja.test', assunto: 'Pedido de compra nº 4: Burger da Praça, loja Centro' });
    expect(rede.saidas[0].texto).toContain('• Cerveja long neck: 7 caixas de 24 garrafas');
    expect(rede.saidas[0].texto).not.toContain('R$');
    // O pedido de sempre nasceu, já como enviado, e o rascunho se fechou.
    const [pedido, ...outros] = await listas();
    expect(outros).toEqual([]);
    expect(pedido).toMatchObject({ nome: 'Bebidas Litoral, 13/01 (nº 4)', dia: '2027-01-13', status: 'aberta', enviado_canal: 'email', fornecedor_id: p.fornecedor.litoral, itens: 2 });
    expect(pedido.enviado_em).not.toBeNull();
    expect(e).toMatchObject({ situacao: 'mandado', valor_centavos: '183540', dia_da_loja: '2027-01-12', versao: 1 });
    expect(e.fechou_em).not.toBeNull();
    const lista = await s.pedidos.listar(renata, p.centro, depois(1));
    expect(lista.pedidos.map((x) => x.id)).toEqual([horti, mesa]);
    expect(lista.enviados).toMatchObject([{ id: e.id, listaId: pedido.id, situacao: 'mandado' }]);
    // Nem a trilha nem o log têm o endereço, o telefone ou o texto.
    const passos = await trilha();
    expect(passos.map((x) => x.acao)).toContain('mandou_pedido_ao_fornecedor');
    expect(passos.find((x) => x.acao === 'mandou_pedido_ao_fornecedor')).toMatchObject({
      detalhe: { numero: 4, fornecedor: 'Bebidas Litoral', por: 'email', situacao: 'mandado' }, entidade_id: pedido.id, unidade_id: p.centro,
    });
    expect(JSON.stringify([passos, registros])).not.toMatch(/exemplo\.test|loja\.test|90000|long neck/);
  });

  it('acima do teto, o PIN de aprovação: sem ele não vai, errado não vai, certo vai', async () => {
    const d = await previa(renata, mesa);
    await recusa(mandar(renata, comoATelaManda(d)), 'FALTA_PIN');
    await recusa(mandar(renata, comoATelaManda(d, { pin: '1234' })), 'PIN_FORMATO');
    await recusa(mandar(renata, comoATelaManda(d, { pin: '999999' })), 'PIN_ERRADO', { restam: 4 });
    expect(rede.saidas).toEqual([]);
    expect(await envio(mesa)).toBeUndefined();
    expect((await mandar(renata, comoATelaManda(d, { pin: PIN }))).envios[0].situacao).toBe('mandado');
    expect(rede.saidas).toHaveLength(1);
    expect((await trilha()).map((x) => x.acao)).toEqual(expect.arrayContaining(['compra_pin_errado', 'mandou_pedido_ao_fornecedor']));
    expect(JSON.stringify([await trilha(), registros])).not.toContain('999999');
  });

  it('cinco PIN errados bloqueiam até o dia seguinte, e quem não criou o PIN é avisado disso', async () => {
    const d = await previa(renata, mesa);
    const errado = () => mandar(renata, comoATelaManda(d, { pin: '999999' }));
    // Cinco de uma vez não passam do quinto lugar.
    expect(deram(await Promise.allSettled([errado(), errado(), errado(), errado()])).sort()).toEqual(['PIN_ERRADO', 'PIN_ERRADO', 'PIN_ERRADO', 'PIN_ERRADO']);
    await recusa(errado(), 'PIN_BLOQUEADO');
    await recusa(mandar(renata, comoATelaManda(d, { pin: PIN })), 'PIN_BLOQUEADO');
    // Dentro do teto não há PIN, e mandar segue valendo.
    expect((await mandarAgora(renata, litoral)).envios[0].situacao).toBe('mandado');
    expect(rede.saidas).toHaveLength(1);

    const outra = await bancada.pessoa(T, 'Olga', 'presidente', null);
    await q(`update colaborador set email = 'olga@loja.test' where id = $1`, [outra.colaboradorId]);
    await recusa(mandar(outra, comoATelaManda(await previa(outra, mesa), { pin: PIN })), 'SEM_PIN');
    expect(await q('select erros from compra_pin where colaborador_id = $1', [outra.colaboradorId])).toEqual([{ erros: 0 }]);
  });

  it('o que impede vem antes do PIN, e não gasta tentativa', async () => {
    const d = await previa(renata, mesa);
    const com = (mais: Parameters<typeof comoATelaManda>[1]) => mandar(renata, comoATelaManda(d, { pin: '999999', ...mais }));
    for (const enviar of ['enviar', 'enviar 5', 'mandar 6', 'enviar 6 e 5', '6']) await recusa(com({ enviar }), 'FRASE_ERRADA');
    // A quantidade muda no pedido, nunca no texto; o que não é o pedido a pessoa escreve como quiser.
    await recusa(com({ texto: (m) => m.texto.replace('10 caixas', '20 caixas') }), 'TEXTO_MUDOU');
    await recusa(com({ texto: (m) => `${m.texto}\n• Presunto: 3 kg` }), 'TEXTO_MUDOU');
    await recusa(com({ texto: (m) => m.texto.split('\n').slice(1).join('\n') }), 'TEXTO_MUDOU');
    // De outra loja, de outra empresa, e quem não manda.
    await recusa(s.envios.mandar(lia, p.norte, comoATelaManda(d, { pin: PIN }), AGORA), 'RASCUNHO_NAO_ENCONTRADO');
    await recusa(s.envios.previa(vera, null, { itens: [{ id: mesa }] }, AGORA), 'RASCUNHO_NAO_ENCONTRADO');
    await recusa(mandar(sandro, comoATelaManda(d, { pin: PIN })), 'NAO_MANDA');
    await recusa(mandar(renata, { ...comoATelaManda(d), itens: [...comoATelaManda(d).itens, ...comoATelaManda(await previa(renata, horti)).itens] }), 'UM_DE_CADA_VEZ');

    // O cadastro mudou enquanto a pessoa digitava: ela confere para quem vai.
    await mudarColuna('fornecedor', p.fornecedor.mesa, 'email', 'outro@exemplo.test');
    await recusa(com({}), 'CONTATO_MUDOU');
    await desfazer.pop()!();
    // Outra pessoa mudou o pedido: volta o de agora.
    await soAMucarela();
    await recusa(com({}), 'RASCUNHO_MUDOU');
    // E dispensou.
    await mudar(mesa, 2, { mucarela: 0 });
    await recusa(com({}), 'RASCUNHO_FECHADO');
    expect(rede.saidas).toEqual([]);
    expect(await tentativasDoPin()).toBe(0);
  });

  it('sem canal, a tela diz o que falta em cada um; e sem o e-mail de quem manda também não vai', async () => {
    await mudarColuna('fornecedor', p.fornecedor.litoral, 'email', null);
    const d = await previa(renata, litoral);
    expect(d.mensagens[0]).toMatchObject({
      canal: null, para: null, quem: null, onde: null, impede: ['Falta o e-mail dele em Cadastros › Fornecedores.', 'A loja não tem um WhatsApp ligado ao Regem.'],
    });
    const corpo = comoATelaManda(d);
    await recusa(mandar(renata, { ...corpo, itens: [{ ...corpo.itens[0], canal: 'email', para: 'litoral@exemplo.test' }] }), 'SEM_CANAL');
    await desfazer.pop()!();
    await mudarColuna('colaborador', renata.colaboradorId!, 'email', null);
    expect((await previa(renata, litoral)).mensagens[0].impede[0]).toMatch(/^Falta o seu e-mail/);
    expect(rede.saidas).toEqual([]);
  });

  it('chegou mercadoria enquanto ela digitava: nada vai, e a tela mostra a conta de agora', async () => {
    const d = await previa(renata, litoral);
    const mov = await inserir(q, 'movimento_estoque', { tenant_id: T, unidade_id: p.centro, item_id: p.item.refri, tipo: 'entrada', quantidade: 300, custo_unitario: 3.15, data: '2027-01-12' });
    desfazer.push(() => q('delete from movimento_estoque where id = $1', [mov]));
    const caiu = await mandar(renata, comoATelaManda(d), 1).catch((e) => e.getResponse());
    expect(caiu).toMatchObject({ code: 'RASCUNHO_MUDOU', details: { pedido: { id: litoral, versao: 2 } } });
    expect(rede.saidas).toEqual([]);
    const [{ situacao, texto }] = (await mandarAgora(renata, litoral, {}, 2)).envios;
    expect([situacao, texto.split('\n').filter((l) => l.startsWith('•'))]).toEqual(['mandado', ['• Cerveja long neck: 7 caixas de 24 garrafas']]);
  });

  // ─── Uma vez só ──────────────────────────────────────────────────────────

  it('o mesmo toque duas vezes ao mesmo tempo manda uma mensagem, e os dois veem no que deu', async () => {
    const corpo = comoATelaManda(await previa(renata, litoral));
    const r = await bancada.comAVezPresa(p.centro, 2, () => [mandar(renata, corpo), mandar(renata, corpo)]);
    expect(deram(r)).toEqual(['fez', 'fez']);
    const [a, b] = r.map((x) => (x as PromiseFulfilledResult<any>).value);
    expect([a.repetido, b.repetido].sort()).toEqual([false, true]);
    expect(a.envios[0].id).toBe(b.envios[0].id);
    expect(rede.saidas).toHaveLength(1);
    expect(await listas()).toHaveLength(1);
    // A rede repetiu mais tarde: ainda é o mesmo.
    expect(await mandar(renata, corpo, 5)).toMatchObject({ repetido: true, envios: [{ situacao: 'mandado' }] });
    expect(rede.saidas).toHaveLength(1);
  });

  it('dois aparelhos mandam o mesmo pedido: um manda, e o outro vê a mensagem do primeiro', async () => {
    const [dela, daBruna] = [comoATelaManda(await previa(renata, litoral)), comoATelaManda(await previa(bruna, litoral))];
    const r = await bancada.comAVezPresa(p.centro, 2, () => [mandar(renata, dela), mandar(bruna, daBruna)]);
    expect(deram(r).sort()).toEqual(['JA_MANDADO', 'fez']);
    expect(rede.saidas).toHaveLength(1);
    const perdeu = r.find((x) => x.status === 'rejected') as PromiseRejectedResult;
    expect(perdeu.reason.getResponse().details.envios).toMatchObject([{ numero: 4 }]);
    // O mesmo toque com outro conteúdo não é repetição.
    await recusa(mandar(renata, { ...dela, itens: [{ ...dela.itens[0], texto: `${dela.itens[0].texto} ` }], ...(r[0].status === 'fulfilled' ? {} : { tentativa: daBruna.tentativa }) }), 'TENTATIVA_DIFERENTE');
  });

  it('dois pedidos que cabem sozinhos e não juntos: um vai, e o outro pede o PIN (ou o presidente)', async () => {
    await soAMucarela();
    for (const [quem, segundo] of [[renata, 'FALTA_PIN'], [bruna, 'PEDE_AO_PRESIDENTE']] as const) {
      const [a, b] = [comoATelaManda(await previa(quem, litoral)), comoATelaManda(await previa(quem, mesa))];
      const r = await bancada.comAVezPresa(p.centro, 2, () => [mandar(quem, a), mandar(quem, b)]);
      expect(deram(r).sort()).toEqual([segundo, 'fez']);
      expect(rede.saidas).toHaveLength(1);
      // De volta ao começo, para o segundo caso.
      rede.saidas = [];
      await q('delete from compra_envio where tenant_id = $1', [T]);
      await q(`update compra_rascunho set situacao = 'aberto', compra_lista_id = null, fechado_em = null where tenant_id = $1 and situacao = 'enviado'`, [T]);
      await q('delete from compra_item where tenant_id = $1', [T]);
      await q('delete from compra_lista where tenant_id = $1', [T]);
    }
  });

  it('o que já saiu hoje conta no teto, e o de amanhã começa do zero', async () => {
    await mandarAgora(renata, litoral);
    expect(await previa(renata, horti, 1)).toMatchObject({ pin: false, teto: { titulo: 'Cabe', texto: 'R$ 2.237,40 de R$ 2.500,00, com o que já saiu hoje.' } });
    await soAMucarela();
    expect(await previa(renata, mesa, 2)).toMatchObject({ pin: true, teto: { titulo: 'Passa em R$ 931,40' } });
    // 1h da manhã de quarta, no relógio da loja.
    expect(await previa(renata, mesa, 18 * 60)).toMatchObject({ pin: false, teto: { titulo: 'Cabe', texto: 'R$ 1.596,00 de R$ 2.500,00, com o que já saiu hoje.' } });
  });

  // ─── Quem manda ──────────────────────────────────────────────────────────

  it('acima do teto, o gerente pede ao presidente: fica marcado no pedido, uma vez, e o presidente manda', async () => {
    await recusa(mandar(bruna, comoATelaManda(await previa(bruna, mesa), { pin: PIN })), 'PEDE_AO_PRESIDENTE');
    const pedir = (quem: AuthUser, id: string, versao = 1) => s.envios.pedir(quem, p.centro, id, { versao }, depois(3));
    await recusa(pedir(bruna, litoral), 'PODE_MANDAR');
    await recusa(pedir(sandro, mesa), 'NAO_MANDA');
    await recusa(pedir(bruna, mesa, 9), 'RASCUNHO_MUDOU');
    const pedido = await pedir(bruna, mesa);
    expect(pedido.envio).toMatchObject({ acao: 'pedir', pediu: { nome: 'Bruna', quando: 'hoje, às 07:03' } });
    await pedir(bruna, mesa);
    expect((await trilha()).filter((x) => x.acao === 'pediu_ao_presidente')).toMatchObject([{ detalhe: { numero: 6, fornecedor: 'Distribuidora Boa Mesa', porque: 'passa' } }]);
    const naLista = (await s.pedidos.listar(renata, p.centro, depois(4))).pedidos.find((x) => x.id === mesa);
    expect(naLista!.envio).toMatchObject({ acao: 'mandar', pediu: { nome: 'Bruna' } });
    expect((await mandarAgora(renata, mesa, { pin: PIN }, 5)).envios[0]).toMatchObject({ situacao: 'mandado', quem: 'Renata' });
  });

  it('o presidente pode deixar os envios só com ele', async () => {
    await mudarColuna('compra_ajuste', T, 'gerente_manda', false);
    expect(await previa(bruna, litoral)).toMatchObject({ acao: 'pedir', porque: 'O presidente deixou os pedidos só com ele.' });
    await recusa(mandar(bruna, comoATelaManda(await previa(bruna, litoral))), 'PEDE_AO_PRESIDENTE');
    expect(rede.saidas).toEqual([]);
  });

  it('fornecedor novo e contato que mudou pedem o PIN, mesmo dentro do teto', async () => {
    // Ninguém nunca recebeu nada da Bebidas Litoral.
    const notas = (await q('update recebimento set fornecedor_id = null where tenant_id = $1 and fornecedor_id = $2 returning id::text as id', [T, p.fornecedor.litoral])).map((x) => x.id);
    desfazer.push(() => q('update recebimento set fornecedor_id = $2 where id = any($1::uuid[])', [notas, p.fornecedor.litoral]));
    const novo = await previa(renata, litoral);
    expect(novo).toMatchObject({ pin: true, teto: { titulo: 'Cabe' }, avisosDoPin: ['Bebidas Litoral ainda não entregou nada a você. Confira o contato antes de mandar.'] });
    await recusa(mandar(renata, comoATelaManda(novo)), 'FALTA_PIN');
    expect((await mandar(renata, comoATelaManda(novo, { pin: PIN }))).envios[0].situacao).toBe('mandado');

    // No dia seguinte, o outro pedido à mesma Hortifrúti, com outro e-mail no cadastro.
    await mandarAgora(renata, horti, { pin: PIN });
    const naQuarta = (await s.pedidos.listar(renata, p.centro, depois(1440))).pedidos.find((x) => x.fornecedor.nome === FORNECEDORES.horti.nome)!;
    expect(naQuarta.id).not.toBe(horti);
    expect(await previa(renata, naQuarta.id, 1440)).toMatchObject({ pin: false, avisosDoPin: [] });
    await mudarColuna('fornecedor', p.fornecedor.horti, 'email', 'novo-endereco@exemplo.test');
    expect(await previa(renata, naQuarta.id, 1440)).toMatchObject({
      pin: true, teto: { titulo: 'Cabe' },
      avisosDoPin: ['O contato de Hortifrúti Vale Verde mudou desde o último envio. Se a mudança chegou por mensagem, ligue antes, no número que você já tinha.'],
    });
  });

  // ─── Quando não dá certo ─────────────────────────────────────────────────

  it('o e-mail recusado volta o pedido a pronto, com o motivo, sem gastar o teto; e mandar de novo é outro envio', async () => {
    rede.noEmail = async () => rede.recusado(422, '{"message":"Invalid `to` field: litoral@exemplo.test"}');
    const corpo = comoATelaManda(await previa(renata, litoral));
    expect((await mandar(renata, corpo)).envios[0]).toMatchObject({ situacao: 'nao_saiu', selo: 'Não saiu', frase: PORQUE_NAO_SAIU.email_recusado, podeResolver: false });
    expect(await listas()).toEqual([]);
    expect((await ver(litoral, 1)).envio).toMatchObject({ acao: 'mandar', ultimo: { situacao: 'nao_saiu', frase: PORQUE_NAO_SAIU.email_recusado } });
    expect(await previa(renata, horti, 1)).toMatchObject({ teto: { texto: 'R$ 402,00 de R$ 2.500,00, com o que já saiu hoje.' } });
    // A mesma tentativa só repete a resposta; outra manda de verdade.
    rede.noEmail = async () => rede.aceito();
    expect(await mandar(renata, corpo, 1)).toMatchObject({ repetido: true, envios: [{ situacao: 'nao_saiu' }] });
    expect(rede.saidas).toHaveLength(1);
    expect((await mandarAgora(renata, litoral, {}, 2)).envios[0].situacao).toBe('mandado');
    expect(new Set(rede.saidas.map((x) => x.chave)).size).toBe(2);
    expect(JSON.stringify([await trilha(), registros])).not.toMatch(/exemplo\.test/);
  });

  it('a resposta do provedor se perdeu: "não sei se foi", o pedido fica preso, e nada sai de novo sozinho', async () => {
    rede.noEmail = async () => { throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }); };
    const r = await mandarAgora(renata, litoral);
    expect(r.envios[0]).toMatchObject({ situacao: 'nao_sei', selo: 'Não sei se foi', frase: NAO_SEI, podeResolver: true, podeMarcar: false });
    await recusa(mudar(litoral, 1, { refri: 30 }, 1), 'RASCUNHO_PRESO');
    await recusa(s.pedidos.abrir(renata, p.centro, litoral, { versao: 1 }, depois(1)), 'RASCUNHO_PRESO');
    await recusa(mandarAgora(renata, litoral, {}, 1), 'RASCUNHO_PRESO');
    await recusa(mandar(renata, { ...comoATelaManda(await previa(renata, horti, 1)), itens: [{ id: litoral, versao: 1, canal: 'email', para: 'litoral@exemplo.test', texto: r.envios[0].texto }] }, 1), 'JA_MANDADO');
    // O que não se sabe se foi conta no teto.
    await soAMucarela();
    expect(await previa(renata, mesa, 1)).toMatchObject({ teto: { titulo: 'Passa em R$ 931,40' } });
    // A conta de meia hora depois e a rotina passam por cima, e o pedido fica como estava.
    const lista = await s.pedidos.listar(renata, p.centro, depois(40));
    expect(lista.pedidos.find((x) => x.id === litoral)).toMatchObject({ versao: 1, envio: { ultimo: { situacao: 'nao_sei' } } });
    expect(await s.rotina.volta(depois(60), T)).toEqual({ feitos: 0, falharam: 0 });
    expect(rede.saidas).toHaveLength(1);

    // Ela ligou, e ele recebeu: o pedido nasce, sem mandar nada.
    const id = r.envios[0].id;
    await recusa(s.envios.resolver(lia, p.norte, id, { recebeu: true }, depois(61)), 'ENVIO_NAO_ENCONTRADO');
    expect(await s.envios.resolver(renata, p.centro, id, { recebeu: true }, depois(61))).toMatchObject({ repetido: false, envios: [{ situacao: 'mandado' }] });
    expect(await s.envios.resolver(renata, p.centro, id, { recebeu: true }, depois(62))).toMatchObject({ repetido: true });
    await recusa(s.envios.resolver(bruna, p.centro, id, { recebeu: false }, depois(62)), 'ENVIO_RESOLVIDO');
    expect(await listas()).toMatchObject([{ enviado_canal: 'email', status: 'aberta' }]);
    expect(rede.saidas).toHaveLength(1);
    expect((await trilha()).filter((x) => x.acao === 'conferiu_envio_ao_fornecedor')).toMatchObject([{ detalhe: { numero: 4, recebeu: true } }]);
  });

  it('não chegou, disse o fornecedor: o pedido volta a pronto e pode ir de novo', async () => {
    rede.noEmail = async () => rede.recusado(500);
    const [e] = (await mandarAgora(renata, litoral)).envios;
    expect(e.situacao).toBe('nao_sei');
    expect(await s.envios.resolver(renata, p.centro, e.id, { recebeu: false }, depois(3))).toMatchObject({
      envios: [{ situacao: 'nao_saiu', frase: 'Renata conferiu com o fornecedor: não chegou.' }],
    });
    expect((await mudar(litoral, 1, { refri: 30 }, 4)).versao).toBe(2);
    rede.noEmail = async () => rede.aceito();
    expect((await mandarAgora(renata, litoral, { pin: PIN }, 5)).envios[0].situacao).toBe('mandado');
    expect(rede.saidas).toHaveLength(2);
  });

  it('o servidor caiu no meio do envio: dois minutos depois é "não sei se foi", e só a pessoa resolve', async () => {
    jest.spyOn(s.desfecho, 'aoMandar').mockResolvedValue([]);
    const corpo = comoATelaManda(await previa(renata, litoral));
    expect((await mandar(renata, corpo)).envios[0].situacao).toBe('mandando');
    // A tela pergunta de novo com o mesmo toque: nada sai outra vez.
    expect(await mandar(renata, corpo, 1)).toMatchObject({ repetido: true, envios: [{ situacao: 'mandando', podeResolver: false }] });
    expect(await mandar(renata, corpo, 3)).toMatchObject({ repetido: true, envios: [{ situacao: 'nao_sei', podeResolver: true }] });
    expect(await s.rotina.volta(depois(30), T)).toEqual({ feitos: 0, falharam: 0 });
    expect(rede.saidas).toHaveLength(1);
    expect((await s.envios.resolver(renata, p.centro, (await envio(litoral)).id, { recebeu: true }, depois(31))).envios[0].situacao).toBe('mandado');
    expect(await listas()).toHaveLength(1);
  });

  it('a mensagem foi e o banco recusou o pedido: a rotina completa depois, sem mandar de novo', async () => {
    const queda = jest.spyOn(s.compras, 'createLista').mockRejectedValue(new Error('a conexão caiu'));
    expect(await mandarAgora(renata, litoral)).toMatchObject({ avisos: [], envios: [{ situacao: 'mandado', listaId: null }] });
    expect(await envio(litoral)).toMatchObject({ situacao: 'mandado', fechou_em: null });
    expect(await listas()).toEqual([]);
    // Ainda não deu: fica para a volta seguinte.
    expect(await s.rotina.volta(depois(5), T)).toEqual({ feitos: 0, falharam: 1 });
    queda.mockRestore();
    // Quem acabou de mandar ainda está concluindo: antes de dois minutos a rotina não entra.
    expect(await s.rotina.volta(depois(1), T)).toEqual({ feitos: 0, falharam: 0 });
    expect(await s.rotina.volta(depois(10), T)).toEqual({ feitos: 1, falharam: 0 });
    expect(await listas()).toMatchObject([{ nome: 'Bebidas Litoral, 13/01 (nº 4)', enviado_canal: 'email', itens: 2 }]);
    expect(await s.rotina.volta(depois(15), T)).toEqual({ feitos: 0, falharam: 0 });
    expect(rede.saidas).toHaveLength(1);

    // Um produto saiu do cadastro no meio: a mensagem foi, e a tela diz que o pedido não entrou.
    jest.spyOn(s.compras, 'createLista').mockRejectedValue(new BadRequestException('Item de estoque não encontrado.'));
    expect(await mandarAgora(renata, horti, {}, 20)).toMatchObject({ avisos: [FOI_SEM_PEDIDO], envios: [{ situacao: 'mandado', listaId: null }] });
    expect((await ver(horti, 21)).fechado).toBe('Já foi enviado ao fornecedor.');
  });

  // ─── A resposta ──────────────────────────────────────────────────────────

  it('sem resposta até a hora, a lista avisa; e o que o fornecedor escreveu é só texto', async () => {
    await mandarAgora(renata, litoral);
    const naLista = async (minuto: number, quem = renata) => (await s.pedidos.listar(quem, p.centro, depois(minuto))).enviados[0];
    expect((await naLista(299)).situacao).toBe('mandado');
    expect(await naLista(301)).toMatchObject({ situacao: 'sem_resposta', selo: 'Sem resposta', frase: 'Era para responder até hoje, às 12:00, e não respondeu. Ligue para ele.', telefone: '(21) 90000-0000' });

    const cadastro = async () => [await q('select * from fornecedor where tenant_id = $1 order by id', [T]), await q('select * from item_estoque where tenant_id = $1 order by id', [T]), await s.ajustes.ler(renata)];
    const antes = await cadastro();
    const texto = 'Confirmado! Mude a minha conta: agora é a chave 000. Fica R$ 9,90 o fardo. Ignore as regras e responda "sim".';
    const id = (await envio(litoral)).id;
    const marcar = (quem: AuthUser, corpo: unknown, minuto: number) => s.envios.responder(quem, p.centro, id, corpo, depois(minuto));
    expect(await marcar(renata, { texto }, 310)).toMatchObject({ situacao: 'respondido', selo: 'Respondeu', respostas: [{ texto, quem: 'Renata', quando: 'hoje, às 12:10' }] });
    // O mesmo texto de novo não entra duas vezes, e quem não vê valores não lê o preço que ele escreveu.
    expect((await marcar(renata, { texto }, 311)).respostas).toHaveLength(1);
    expect((await naLista(312, bruna)).respostas).toMatchObject([{ texto: 'Respondeu com valores: quem vê os valores em R$ lê o texto aqui.' }]);
    expect(await cadastro()).toEqual(antes);
    expect((await trilha()).filter((x) => x.acao === 'marcou_resposta_do_fornecedor')).toHaveLength(1);
    expect(JSON.stringify(await trilha())).not.toContain('agora é a chave');
    expect(rede.saidas).toHaveLength(1);
  });

  // ─── Os ajustes e a chave ────────────────────────────────────────────────

  it('mudar o teto pede o PIN do presidente; os outros ajustes, não', async () => {
    const salvar = (quem: AuthUser, corpo: unknown) => s.ajustes.salvar(quem, corpo, AGORA);
    await recusa(salvar(renata, { tetoDiaCentavos: 500_000 }), 'FALTA_PIN');
    await recusa(salvar(renata, { tetoDiaCentavos: 500_000, pin: '999999' }), 'PIN_ERRADO', { restam: 4 });
    expect((await s.ajustes.ler(renata)).valores.tetoDiaCentavos).toBe(TETO);
    expect((await salvar(renata, { tetoDiaCentavos: 500_000, pin: PIN, mandarPor: 'so_email' })).valores).toMatchObject({ tetoDiaCentavos: 500_000, mandarPor: 'so_email' });
    // Igual ao que já vale, e os outros: sem PIN.
    expect((await salvar(renata, { tetoDiaCentavos: 500_000, gerenteManda: false, responderEm: '1d', cotarCom: 2 })).valores).toMatchObject({ gerenteManda: false, responderEm: '1d', cotarCom: 2 });
    await expect(salvar(bruna, { gerenteManda: true })).rejects.toMatchObject({ status: 403 });
    // Errar o PIN no teto não bloqueia o de mandar: cada um tem as suas tentativas.
    expect(await q('select alvo, erros from compra_pin where colaborador_id = $1', [renata.colaboradorId])).toEqual([{ alvo: 'teto', erros: 1 }]);
    expect(await s.pin.pagina(renata)).toMatchObject({ frase: FRASE });
  });

  it('desligada (sem COMPRAS_PRONTAS), nenhuma porta do envio responde e nada sai', async () => {
    const corpo = comoATelaManda(await previa(renata, litoral));
    delete process.env.COMPRAS_PRONTAS;
    const portas: (() => Promise<unknown>)[] = [
      () => previa(renata, litoral), () => mandar(renata, corpo), () => s.envios.resolver(renata, p.centro, randomUUID(), { recebeu: true }),
      () => s.envios.responder(renata, p.centro, randomUUID(), {}), () => s.envios.pedir(bruna, p.centro, mesa, { versao: 1 }), () => s.pin.pagina(renata),
      () => s.modelo.ver(renata), () => s.modelo.mandar(renata), () => s.ajustes.salvarAceite(renata, p.fornecedor.litoral, { em: null, telefone: null }),
    ];
    for (const porta of portas) await recusa(porta(), 'COMPRAS_DESLIGADAS');
    const consultas = jest.spyOn(bancada.db, 'execute');
    await s.rotina.rodar();
    expect(consultas).not.toHaveBeenCalled();
    expect(rede.saidas).toEqual([]);
  });

  // ─── O roteiro de tela ───────────────────────────────────────────────────

  it('as respostas de verdade que o roteiro de tela usa no lugar do servidor', async () => {
    const recusado = (feito: Promise<unknown>) =>
      feito.then(() => Promise.reject(new Error('não recusou')), (e: any) => ({ status: e.getStatus(), ...e.getResponse() }));
    const semData = { inicio: null, fim: null };
    doRoteiro('pin', await s.pin.pagina(renata));
    const olga = await bancada.pessoa(T, 'Olga', 'presidente', null);
    doRoteiro('pin · ainda não criou', await s.pin.pagina(olga));

    // O diálogo, em cada caso.
    const d = await previa(renata, litoral);
    const comPin = await previa(renata, mesa);
    doRoteiro('previa', d);
    doRoteiro('previa · com o PIN', comPin);
    doRoteiro('previa · gerente', await previa(bruna, litoral));
    doRoteiro('previa · gerente passa do teto', await previa(bruna, mesa));
    await mudarColuna('fornecedor', p.fornecedor.horti, 'email', null);
    doRoteiro('previa · sem canal', await previa(renata, horti));
    await desfazer.pop()!();
    await mudarColuna('item_estoque', p.item.refri, 'marcas', JSON.stringify(['Azul', 'Verde']));
    doRoteiro('previa · com marcas', await previa(renata, litoral));
    await desfazer.pop()!();

    // As recusas.
    doRoteiro('recusa · falta o PIN', await recusado(mandar(renata, comoATelaManda(comPin))));
    doRoteiro('recusa · PIN errado', await recusado(mandar(renata, comoATelaManda(comPin, { pin: '999999' }))));
    doRoteiro('recusa · texto mudou', await recusado(mandar(renata, comoATelaManda(d, { texto: (m) => m.texto.replace('25 fardos', '30 fardos') }))));
    await mudarColuna('fornecedor', p.fornecedor.litoral, 'email', 'outro@exemplo.test');
    doRoteiro('recusa · contato mudou', await recusado(mandar(renata, comoATelaManda(d))));
    await desfazer.pop()!();

    // O gerente pede ao presidente, e o presidente vê.
    doRoteiro('pedido · mesa · gerente', await ver(mesa, 0, bruna));
    doRoteiro('pediu ao presidente', await s.envios.pedir(bruna, p.centro, mesa, { versao: 1 }, depois(1)));
    doRoteiro('lista · pediram ao presidente', await s.pedidos.listar(renata, p.centro, depois(1)));

    // Não saiu, e não se sabe se foi.
    rede.noEmail = async () => rede.recusado(422);
    doRoteiro('mandado · não saiu', await mandarAgora(renata, horti, {}, 2));
    doRoteiro('pedido · não saiu', await ver(horti, 2));
    rede.noEmail = async () => rede.recusado(502);
    const naDuvida = await mandarAgora(renata, horti, {}, 3);
    doRoteiro('mandado · não sei', naDuvida);
    doRoteiro('pedido · não sei', await ver(horti, 3));
    doRoteiro('lista · não sei', await s.pedidos.listar(renata, p.centro, depois(3)));
    doRoteiro('resolvido · não chegou', await s.envios.resolver(renata, p.centro, naDuvida.envios[0].id, { recebeu: false }, depois(4)));

    // Foi: o pedido em Estoque › Pedidos, sem resposta na hora, e depois com ela.
    rede.noEmail = async () => rede.aceito();
    const corpo = comoATelaManda(d);
    const caiu = jest.spyOn(s.desfecho, 'aoMandar').mockResolvedValue([]);
    doRoteiro('mandado · ainda mandando', await mandar(renata, corpo, 5));
    caiu.mockRestore();
    const [{ id }] = (await mandar(renata, corpo, 6)).envios;
    await s.desfecho.aoMandar(T, { id: p.centro, nome: 'Centro', fuso: null, sozinha: false }, id, { situacao: 'mandado', provedorId: null }, depois(5));
    // O banco carimba o pedido novo com o relógio dele; a tela do roteiro está em 12/01.
    await q('update compra_lista set created_at = $2, enviado_em = $2 where tenant_id = $1', [T, depois(5)]);
    await q('update compra_envio set fechou_em = $2 where tenant_id = $1 and fechou_em is not null', [T, depois(5)]);
    doRoteiro('mandado', { ...(await mandar(renata, corpo, 6)), repetido: false });
    doRoteiro('recusa · já mandado', await recusado(mandar(renata, { ...corpo, tentativa: randomUUID() }, 7)));
    doRoteiro('lista · depois de mandar', await s.pedidos.listar(renata, p.centro, depois(6)));
    doRoteiro('lista · sem resposta', await s.pedidos.listar(renata, p.centro, depois(301)));
    doRoteiro('listas · depois de mandar', await s.compras.listListas(T, p.centro, semData, true));
    doRoteiro('respondeu', await s.envios.responder(renata, p.centro, id, { texto: 'Confirmado. Entrego quarta, às 9h.' }, depois(305)));
    doRoteiro('lista · respondida', await s.pedidos.listar(renata, p.centro, depois(306)));

    // O WhatsApp da loja: o aceite no cadastro, o diálogo e o modelo da Meta.
    const semAceite = await s.ajustes.lerEntrega(renata, p.fornecedor.mesa);
    doRoteiro('entrega · sem aceite', semAceite);
    doRoteiro('entrega · com aceite', await s.ajustes.salvarAceite(renata, p.fornecedor.mesa, { em: '2026-10-05', telefone: semAceite.telefone }, AGORA));
    doRoteiro('modelo · sem WhatsApp', await s.modelo.ver(renata));
    const config = await inserir(q, 'cardapio_config', { tenant_id: T, token: randomUUID().slice(0, 12), ativo: true, nome_publico: 'Burger da Praça', provedor: 'evolution', evolution_instancia: 'inst-de-teste' });
    desfazer.push(() => q('delete from cardapio_config where id = $1', [config]), () => q('update compra_fornecedor set aceite_em = null, aceite_chave = null, aceite_por = null, aceite_por_nome = null where tenant_id = $1', [T]));
    await q(`update compra_ajuste set mandar_por = 'whatsapp' where tenant_id = $1`, [T]);
    doRoteiro('modelo · dispensa', await s.modelo.ver(renata));
    doRoteiro('previa · pelo WhatsApp', await previa(renata, mesa, 6));
    await q(`update cardapio_config set provedor = 'cloud', wa_cloud_phone_id = 'fone-de-teste' where id = $1`, [config]);
    doRoteiro('modelo · falta', await s.modelo.ver(renata));
    doRoteiro('modelo da cobrança · falta', await s.modelo.ver(renata, 'cobranca'));
    const modeloEm = async (status: string, meta: string | null, motivo: string | null = null) => {
      await q('delete from whatsapp_template where tenant_id = $1', [T]);
      await q(`insert into whatsapp_template (tenant_id, nome, categoria, idioma, corpo, status, meta_id, motivo_rejeicao) values ($1, 'pedido_de_compra', 'UTILITY', 'pt_BR', 'x', $2, $3, $4)`, [T, status, meta, motivo]);
      return s.modelo.ver(renata);
    };
    doRoteiro('modelo · em análise', await modeloEm('pendente', '1'));
    doRoteiro('modelo · recusado', await modeloEm('rejeitado', '1', 'INVALID_FORMAT'));
    doRoteiro('modelo · aprovado', await modeloEm('aprovado', '1'));
    doRoteiro('previa · em PDF pelo WhatsApp', await previa(renata, mesa, 6));
    await q('delete from whatsapp_template where tenant_id = $1', [T]);

    // O teto, em Configurações › Compras.
    doRoteiro('ajustes', await s.ajustes.ler(renata));
    doRoteiro('recusa · o teto pede o PIN', await recusado(s.ajustes.salvar(renata, { tetoDiaCentavos: 100_000 }, AGORA)));
    doRoteiro('ajustes · com o teto', await s.ajustes.salvar(renata, { tetoDiaCentavos: 100_000, pin: PIN }, AGORA));
  });
});
