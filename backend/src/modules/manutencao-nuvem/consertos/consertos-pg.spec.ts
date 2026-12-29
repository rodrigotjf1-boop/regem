import { randomUUID } from 'node:crypto';
import { semSorteio } from '../../../common/sem-sorteio.teste-spec';
import { abrirANuvem, aplicarMigrations, MIGRATION_641, type NuvemDeTeste, recusa, semDinheiro, TABELAS_DA_NUVEM } from '../manutencao-nuvem.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

const URL_DO_TESTE = process.env.TEST_PG_URL;
const comBanco = URL_DO_TESTE ? describe : describe.skip;
jest.setTimeout(120_000);

// O QUE CADA APARELHO JÁ CUSTOU, no banco de verdade e pela rota (M2; mig 641): o conserto com a peça e o preço, o preço de um novo, a decisão e
// o desfazer; o pedido que terminou e ninguém anotou; quem vê quanto custou; os ajustes por loja; e o que as tabelas recusam sozinhas.
comBanco('os consertos do aparelho e a conta (Postgres)', () => {
  let n: NuvemDeTeste;
  beforeAll(async () => {
    n = await abrirANuvem(URL_DO_TESTE!);
  });
  beforeEach(() => n.agora('2027-01-28 10:00'));
  afterAll(() => n?.fechar());

  /** A geladeira dos molhos do protótipo: três consertos em 2 anos e o preço de uma nova. */
  async function molhos() {
    const r = await n.rede();
    const g = await n.novoAparelho(r.marina, { nome: 'Geladeira dos molhos', tipo: 'frio', marcaModelo: 'Frigobom GF-400', serie: 'GF-1', compradoEm: '2021-03-15', garantiaMeses: 12 });
    for (const [dia, valorCentavos, peca] of [['2025-08-18', 38_000, 'Carga de gás'], ['2026-03-09', 62_000, 'Ventilador'], ['2026-10-14', 29_000, 'Borracha da porta']] as const)
      await r.ana.nuvem.conserto(g, { dia, valorCentavos, peca });
    return { ...r, g };
  }
  const oAparelho = (tela: any, id: string) => tela.aparelhos.find((a: any) => a.id === id);
  /** O "R$" vem grudado no número (espaço que não quebra): aqui, um espaço comum. */
  const lido = (v: string | null | undefined) => v?.replace(/\u00a0/g, ' ');
  const valorDe = (ficha: any, rotulo: string) => lido(ficha.conta?.linhas.find((l: any) => l.rotulo === rotulo)?.valor);

  it('a história do protótipo: três consertos em 2 anos, a soma, o preço de um novo e a pergunta', async () => {
    const { ana, g } = await molhos();
    const semPreco = await ana.nuvem.ficha(g);
    expect(semPreco).toMatchObject({ situacao: 'bom', conta: { pct: null, faltaPreco: true, pergunta: false } });
    expect(valorDe(semPreco, 'Consertos em 2 anos')).toBe('3 consertos, R$ 1.290,00');
    expect(semPreco.conta.linhas.find((l: any) => l.rotulo === 'Um novo igual')).toMatchObject({ valor: 'Falta', falta: true, nota: 'Quanto custa um novo igual hoje? Eu não estimo.' });
    expect(semPreco.quebrou.map((c: any) => [c.titulo, c.quando, lido(c.valor)])).toEqual([
      ['Borracha da porta', 'Quarta, 14/10/2026', 'R$ 290,00'],
      ['Ventilador', 'Segunda, 09/03/2026', 'R$ 620,00'],
      ['Carga de gás', 'Segunda, 18/08/2025', 'R$ 380,00'],
    ]);

    // 129.000 em 258.000: 50% cravado, e o limite de fábrica é 50.
    await ana.nuvem.precoDeUmNovo(g, { dia: '2027-01-20', valorCentavos: 258_000 });
    const ficha = await ana.nuvem.ficha(g);
    expect(ficha).toMatchObject({ situacao: 'defeito', topo: { titulo: 'Repete defeito', texto: '3 consertos em 2 anos.' }, conta: { pct: 50, faltaPreco: false, pergunta: true, decisao: null } });
    expect(ficha.conta.dica).toBe('Não sei se o próximo conserto vem em um mês ou em dois anos. A decisão é sua.');
    const lista = await ana.nuvem.lista();
    expect(oAparelho(lista, g)).toMatchObject({ situacao: 'defeito', nomeDaSituacao: 'Repete defeito', tom: 'warn', detalhe: 'Muitos consertos' });
    expect(lido(oAparelho(lista, g).consertos)).toBe('R$ 1.290,00');
    expect(lista).toMatchObject({ conta: { aparelhoId: g, nome: 'Geladeira dos molhos', loja: 'Loja Centro' }, outros: 0, semValores: null });

    // Um centavo a mais no preço de um novo, e a conta fica abaixo do limite.
    await ana.nuvem.precoDeUmNovo(g, { dia: '2027-01-20', valorCentavos: 258_001 });
    expect(await ana.nuvem.ficha(g)).toMatchObject({ situacao: 'bom', conta: { pct: 49, pergunta: false } });
  });

  it('quem não vê valores não recebe nenhum número em reais nem a porcentagem, e continua vendo que repete defeito', async () => {
    const r = await molhos();
    await r.ana.nuvem.precoDeUmNovo(r.g, { dia: '2027-01-20', valorCentavos: 200_000 });
    for (const p of [r.marina, r.rafael]) {
      const [lista, ficha] = [await p.nuvem.lista(), await p.nuvem.ficha(r.g)];
      semDinheiro(lista);
      semDinheiro(ficha);
      expect(lista).toMatchObject({ conta: null, outros: 0, semValores: 'Os valores ficam com o presidente. Você vê quantos consertos cada aparelho teve e pode abrir o pedido.' });
      expect(oAparelho(lista, r.g)).toMatchObject({ situacao: 'defeito', consertos: '3 consertos' });
      expect(ficha).toMatchObject({ veValores: false, conta: null, novo: null, pode: { anotar: true, valores: false, decidir: false } });
      expect(ficha.quebrou.map((c: any) => 'valor' in c)).toEqual([false, false, false]);
      for (const pedido of [
        () => p.nuvem.conserto(r.g, { dia: '2027-01-10', valorCentavos: 100 }),
        () => p.nuvem.precoDeUmNovo(r.g, { dia: '2027-01-10', valorCentavos: 100 }),
        () => p.nuvem.decidir(r.g, { decisao: 'trocar', pct: 64 }),
      ])
        expect(await recusa(pedido())).toMatchObject({ status: 403, code: 'SEM_VALORES' });
    }
    // Com o ajuste da loja e a permissão, o gerente vê; só com a permissão, não.
    const naoVe = r.com(await r.pessoa('Só a permissão', 'gerente', r.centro, { ver_financeiro: true }));
    expect((await naoVe.nuvem.ficha(r.g)).veValores).toBe(false);
    const ve = await n.deixarVer(r, r.centro);
    expect(await ve.nuvem.ficha(r.g)).toMatchObject({ veValores: true, conta: { pct: 64 } });
    expect((await r.marina.nuvem.ficha(r.g)).veValores).toBe(false);
  });

  it('o conserto é de quem está na loja: ele diz o dia e a peça, e quem vê valores põe o preço depois', async () => {
    const r = await n.rede();
    const g = await n.novoAparelho(r.marina, { nome: 'Chapa', tipo: 'fogao' });
    const id = randomUUID();
    expect(await r.rafael.nuvem.conserto(g, { id, dia: '2027-01-15', peca: ' Resistência ' })).toEqual({ id, repetido: false, texto: 'Guardado. Entra na conta dos 2 anos deste aparelho.' });
    const doRafael = await r.rafael.nuvem.ficha(g);
    expect(doRafael.quebrou).toEqual([
      { chave: id, anotacaoId: id, pedidoId: null, titulo: 'Resistência', quando: 'Sexta, 15/01', quem: 'Anotado por Rafael S.', dia: '2027-01-15', peca: 'Resistência', pode: { anotar: false, corrigir: true, desfazer: true } },
    ]);
    await r.ana.nuvem.precoDeUmNovo(g, { dia: '2027-01-20', valorCentavos: 100_000 });
    const daAna = await r.ana.nuvem.ficha(g);
    expect(daAna.quebrou[0]).toMatchObject({ valor: null, valorCentavos: null });
    expect(daAna.conta.linhas[0]).toEqual({ rotulo: 'Consertos em 2 anos', valor: '1 conserto', falta: false, nota: 'De um, ninguém disse o preço: a soma é de pelo menos isso' });
    expect(oAparelho(await r.ana.nuvem.lista(), g).consertos).toBe('1 conserto, sem o preço');

    // O preço entra corrigindo a anotação; quem não vê valores corrige a peça depois, e o preço continua o que estava.
    const comPreco = randomUUID();
    await r.ana.nuvem.conserto(g, { id: comPreco, dia: '2027-01-15', peca: 'Resistência', valorCentavos: 45_000, noLugarDe: id });
    expect(valorDe(await r.ana.nuvem.ficha(g), 'Consertos em 2 anos')).toBe('1 conserto, R$ 450,00');
    const outra = await recusa(r.rafael.nuvem.conserto(g, { dia: '2027-01-15', peca: 'Termostato', noLugarDe: comPreco }));
    expect(outra).toMatchObject({ status: 403, code: 'SEM_ACESSO' });
    await r.marina.nuvem.conserto(g, { dia: '2027-01-14', peca: 'Termostato', noLugarDe: comPreco });
    expect((await r.ana.nuvem.ficha(g)).quebrou).toMatchObject([{ peca: 'Termostato', dia: '2027-01-14', valorCentavos: 45_000, quem: 'Anotado por Marina L.' }]);
    // Corrigir de novo a que já saiu, não.
    expect(await recusa(r.ana.nuvem.conserto(g, { dia: '2027-01-14', noLugarDe: comPreco }))).toMatchObject({ status: 409, code: 'JA_DESFEITA' });
    expect(await r.ana.nuvem.ficha(g)).toMatchObject({ quebrou: [{}] });
  });

  it('o pedido de conserto que terminou conta como conserto; anotado, é o mesmo, e não dois', async () => {
    const r = await n.rede();
    const g = await n.novoAparelho(r.marina, { nome: 'Forno', tipo: 'fogao' });
    const outro = await n.novoAparelho(r.marina, { nome: 'Exaustor', tipo: 'outro' });
    const pedido = await n.pedidoDeConserto(r.t, r.centro, g, { titulo: 'Porta não fecha', em: '2027-01-12T23:30:00-03:00' });
    await n.pedidoDeConserto(r.t, r.centro, g, { titulo: 'Cancelado', status: 'cancelado', em: '2027-01-12T12:00:00-03:00' });
    await n.pedidoDeConserto(r.t, r.centro, g, { titulo: 'Em parte', status: 'concluido_parcial', em: '2027-01-12T12:00:00-03:00' });
    const antes = await r.marina.nuvem.ficha(g);
    // O dia é o da loja (23h30), e não o do relógio do servidor.
    expect(antes.quebrou).toEqual([
      { chave: pedido, anotacaoId: null, pedidoId: pedido, titulo: 'Porta não fecha', quando: 'Terça, 12/01', quem: 'Do pedido de conserto. Falta a peça', dia: '2027-01-12', peca: null, pode: { anotar: true, corrigir: false, desfazer: false } },
    ]);
    expect(antes.pedidos).toEqual([{ id: pedido, titulo: 'Porta não fecha', dia: '2027-01-12', quando: 'terça, 12/01' }]);
    expect((await r.ana.nuvem.ficha(g)).quebrou[0].quem).toBe('Do pedido de conserto. Falta a peça e o preço');
    expect(oAparelho(await r.marina.nuvem.lista(), g).consertos).toBe('1 conserto');

    await r.ana.nuvem.conserto(g, { dia: '2027-01-12', peca: 'Dobradiça', valorCentavos: 18_000, pedidoId: pedido });
    const depois = await r.ana.nuvem.ficha(g);
    expect(depois).toMatchObject({ quebrou: [{ peca: 'Dobradiça', pedidoId: pedido }], pedidos: [] });
    expect(depois.quebrou).toHaveLength(1);
    expect(await recusa(r.ana.nuvem.conserto(g, { dia: '2027-01-13', pedidoId: pedido }))).toMatchObject({ status: 409, code: 'PEDIDO_JA_ANOTADO' });
    expect(await recusa(r.ana.nuvem.conserto(outro, { dia: '2027-01-13', pedidoId: pedido }))).toMatchObject({ status: 400, code: 'PEDIDO_DE_OUTRO' });
    // Desfeita a anotação, o pedido volta a contar sozinho, sem o preço.
    await r.ana.nuvem.desfazer(g, { anotacaoId: depois.quebrou[0].anotacaoId });
    expect(await r.ana.nuvem.ficha(g)).toMatchObject({ quebrou: [{ anotacaoId: null, pedidoId: pedido, valorCentavos: null }], pedidos: [{ id: pedido }] });
  });

  it('o conserto de 24 meses e 1 dia atrás fica na história e sai da conta; o de 24 meses cravados entra', async () => {
    const r = await n.rede();
    const g = await n.novoAparelho(r.marina, { nome: 'Freezer', tipo: 'gelo' });
    expect((await r.ana.nuvem.conserto(g, { dia: '2025-01-27', valorCentavos: 90_000 })).texto).toBe('Guardado. É de mais de 2 anos atrás: fica na história e não entra na conta.');
    await r.ana.nuvem.conserto(g, { dia: '2025-01-28', valorCentavos: 10_000 });
    const ficha = await r.ana.nuvem.ficha(g);
    expect(ficha.quebrou).toHaveLength(2);
    expect(valorDe(ficha, 'Consertos em 2 anos')).toBe('1 conserto, R$ 100,00');
    n.agora('2027-01-29 00:10');
    expect((await r.ana.nuvem.ficha(g)).conta).toBeNull();
  });

  it('a decisão é da pessoa: com a conta que ela viu, e a pergunta só volta quando a conta sobe', async () => {
    const { ana, g } = await molhos();
    expect(await recusa(ana.nuvem.decidir(g, { decisao: 'consertar', pct: 50 }))).toMatchObject({ status: 400, code: 'SEM_PRECO_DE_UM_NOVO' });
    await ana.nuvem.precoDeUmNovo(g, { dia: '2027-01-20', valorCentavos: 250_000 });
    expect(await recusa(ana.nuvem.decidir(g, { decisao: 'consertar', pct: 50 }))).toEqual({
      status: 409, code: 'CONTA_MUDOU', message: 'A conta mudou: agora está em 51% do preço de um novo. Confira e decida de novo.',
    });
    expect((await ana.nuvem.decidir(g, { decisao: 'consertar', pct: 51 })).texto).toBe('Anotado. A pergunta só volta se a conta subir mais.');
    const decidiu = await ana.nuvem.ficha(g);
    expect(decidiu).toMatchObject({ situacao: 'defeito', conta: { pergunta: false, decisao: { decisao: 'consertar', texto: 'Ana P. vai consertar. Anotado em quinta, 28/01, com a conta em 51%.' } } });
    expect((await ana.nuvem.lista()).conta).toBeNull();

    n.agora('2027-02-10 09:00');
    await ana.nuvem.conserto(g, { dia: '2027-02-09', valorCentavos: 20_000, peca: 'Termostato' });
    expect(await ana.nuvem.ficha(g)).toMatchObject({ conta: { pct: 59, pergunta: true } });
    expect((await ana.nuvem.decidir(g, { decisao: 'trocar', pct: 59 })).texto).toBe('Anotado. Quando o novo chegar, cadastre e tire este de uso: a agenda dele sai junto.');
    // O preço de um novo baixou, e a conta subiu: quem já vai trocar não é perguntado de novo. Outro conserto, sim.
    await ana.nuvem.precoDeUmNovo(g, { dia: '2027-02-10', valorCentavos: 200_000 });
    expect(await ana.nuvem.ficha(g)).toMatchObject({ conta: { pct: 74, pergunta: false } });
    n.agora('2027-02-20 09:00');
    await ana.nuvem.conserto(g, { dia: '2027-02-19', valorCentavos: 1_000 });
    expect(await ana.nuvem.ficha(g)).toMatchObject({ conta: { pct: 75, pergunta: true } });
    // Desfazer a decisão devolve a anterior.
    const { conta } = await ana.nuvem.ficha(g);
    expect(conta.decisao.decisao).toBe('trocar');
    await ana.nuvem.desfazer(g, { anotacaoId: conta.decisao.id });
    expect((await ana.nuvem.ficha(g)).conta.decisao.decisao).toBe('consertar');
  });

  it('desfazer devolve a conta, e só mexe quem anotou, o gerente da loja ou o presidente', async () => {
    const r = await molhos();
    await r.ana.nuvem.precoDeUmNovo(r.g, { dia: '2027-01-20', valorCentavos: 200_000 });
    const [ultimo] = (await r.ana.nuvem.ficha(r.g)).quebrou;
    expect(await recusa(r.rafael.nuvem.desfazer(r.g, { anotacaoId: ultimo.anotacaoId }))).toMatchObject({ status: 403, code: 'SEM_ACESSO' });
    expect(await r.marina.nuvem.desfazer(r.g, { anotacaoId: ultimo.anotacaoId })).toMatchObject({ repetido: false, texto: 'Desfeito. A conta voltou ao que era antes desta anotação.' });
    const depois = await r.ana.nuvem.ficha(r.g);
    expect(depois).toMatchObject({ conta: { pct: 50 } });
    expect(depois.quebrou).toHaveLength(2);
    expect(await recusa(r.marina.nuvem.desfazer(r.g, { anotacaoId: ultimo.anotacaoId }))).toMatchObject({ status: 409, code: 'JA_DESFEITA' });
    expect(await recusa(r.marina.nuvem.desfazer(r.g, { anotacaoId: randomUUID() }))).toMatchObject({ status: 404, code: 'ANOTACAO_NAO_ENCONTRADA' });
    // O preço de um novo é um valor: quem não vê não o tira.
    const [{ id: preco }] = await n.q(`select id from aparelho_anotacao where aparelho_id = $1 and tipo = 'preco_novo'`, [r.g]);
    expect(await recusa(r.marina.nuvem.desfazer(r.g, { anotacaoId: preco }))).toMatchObject({ status: 403, code: 'SEM_VALORES' });
  });

  it('a mesma anotação duas vezes é uma só; com outros dados, ou de outra pessoa, é recusada', async () => {
    const r = await n.rede();
    const g = await n.novoAparelho(r.marina, { nome: 'Balcão frio', tipo: 'balcao_frio' });
    const versao = (await r.ana.nuvem.ficha(g)).versao;
    const corpo = { id: randomUUID(), versao, dia: '2027-01-20', peca: 'Vidro', valorCentavos: 30_000 };
    expect(await r.ana.nuvem.conserto(g, corpo)).toMatchObject({ repetido: false });
    expect(await r.ana.nuvem.conserto(g, { ...corpo, id: corpo.id.toUpperCase() })).toMatchObject({ id: corpo.id, repetido: true });
    for (const outro of [{ ...corpo, valorCentavos: 30_001 }, { ...corpo, dia: '2027-01-21' }, { ...corpo, peca: 'Porta' }])
      expect(await recusa(r.ana.nuvem.conserto(g, outro))).toMatchObject({ status: 409, code: 'ANOTACAO_JA_GRAVADA' });
    expect(await recusa(r.marina.nuvem.conserto(g, { id: corpo.id, versao, dia: '2027-01-20', peca: 'Vidro' }))).toMatchObject({ status: 409, code: 'ANOTACAO_JA_GRAVADA' });
    // O mesmo id noutro aparelho também não entra.
    const outro = await n.novoAparelho(r.marina, { nome: 'Outro balcão', tipo: 'balcao_frio' });
    expect(await recusa(r.ana.nuvem.conserto(outro, { ...corpo, versao: '0-0' }))).toMatchObject({ status: 409, code: 'ANOTACAO_JA_GRAVADA' });
    expect(await n.linhasDe(r.t)).toMatchObject({ aparelho_anotacao: 1 });

    // Quem ficou com a tela velha na mão ouve que mudou; dois ao mesmo tempo, um entra.
    expect(await recusa(r.ana.nuvem.conserto(g, { versao, dia: '2027-01-22' }))).toMatchObject({ status: 409, code: 'HISTORIA_MUDOU' });
    const agora = (await r.ana.nuvem.ficha(g)).versao;
    const juntos = await Promise.allSettled([1, 2].map((dia) => r.ana.nuvem.conserto(g, { versao: agora, dia: `2027-01-1${dia}` })));
    expect(juntos.map((j) => j.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await n.linhasDe(r.t)).toMatchObject({ aparelho_anotacao: 2 });
  });

  it('o que não serve não entra: dia que não chegou, ano errado, valor quebrado, campo a mais', async () => {
    const r = await n.rede();
    const g = await n.novoAparelho(r.marina, { nome: 'Fritadeira', tipo: 'fritadeira' });
    const codigos = async (corpo: any) => (await recusa(r.ana.nuvem.conserto(g, corpo))).code;
    expect(await codigos({ dia: '2027-01-29' })).toBe('DIA_NO_FUTURO');
    expect(await codigos({ dia: '2027-02-30' })).toBe('DIA_INVALIDO');
    expect(await codigos({ dia: '0027-01-10' })).toBe('DIA_ANTIGO');
    for (const corpo of [{ dia: '2027-01-10', valorCentavos: 10.5 }, { dia: '2027-01-10', valorCentavos: -1 }, { dia: '2027-01-10', peca: '   ' }, { dia: '2027-01-10', preco: 10 }, { dia: '10/01/2027' }])
      expect((await recusa(r.ana.nuvem.conserto(g, corpo))).status).toBe(400);
    expect((await recusa(r.ana.nuvem.precoDeUmNovo(g, { dia: '2027-01-10', valorCentavos: 0 }))).status).toBe(400);
    expect(await n.linhasDe(r.t)).toMatchObject({ aparelho_anotacao: 0 });
    expect(n.trilha.filter((e) => e.tenantId === r.t && e.acao.includes('conserto'))).toEqual([]);
  });

  it('a garantia vem antes da conta, e o aparelho fora de uso não entra na lista nem na pergunta', async () => {
    const { ana, marina, g } = await molhos();
    await ana.nuvem.precoDeUmNovo(g, { dia: '2027-01-20', valorCentavos: 200_000 });
    expect((await ana.nuvem.ficha(g)).garantia).toBeNull();
    await marina.ficha(g, { versao: await n.versaoDoAparelho(marina, g), compradoEm: '2026-06-01', garantiaMeses: 12 });
    expect((await ana.nuvem.ficha(g)).garantia).toEqual({ titulo: 'Está na garantia até 01/06/2027', texto: 'Peça a visita da assistência antes de pagar um conserto.' });
    await marina.ficha(g, { versao: await n.versaoDoAparelho(marina, g), emUso: false });
    const lista = await ana.nuvem.lista();
    expect([oAparelho(lista, g), lista.conta]).toEqual([undefined, null]);
    const ficha = await ana.nuvem.ficha(g);
    expect(ficha).toMatchObject({ conta: null, pode: { pedirOrcamento: false } });
    expect(ficha.quebrou).toHaveLength(3);
    expect(await recusa(ana.nuvem.precoDeUmNovo(g, { dia: '2027-01-20', valorCentavos: 100 }))).toMatchObject({ status: 409, code: 'FORA_DE_USO' });
  });

  it('a outra loja e a outra empresa não veem nem mexem, em rota nenhuma', async () => {
    const r = await molhos();
    const vizinha = await n.rede();
    const [ultimo] = (await r.ana.nuvem.ficha(r.g)).quebrou;
    for (const p of [r.paulo, vizinha.ana, vizinha.marina]) {
      expect(oAparelho(await p.nuvem.lista(), r.g)).toBeUndefined();
      for (const pedido of [
        () => p.nuvem.ficha(r.g),
        () => p.nuvem.conserto(r.g, { versao: '0-0', dia: '2027-01-20' }),
        () => p.nuvem.precoDeUmNovo(r.g, { versao: '0-0', dia: '2027-01-20', valorCentavos: 100 }),
        () => p.nuvem.decidir(r.g, { versao: '0-0', decisao: 'trocar', pct: 1 }),
        () => p.nuvem.desfazer(r.g, { versao: '0-0', anotacaoId: ultimo.anotacaoId }),
      ])
        expect(await recusa(pedido())).toMatchObject({ status: 404, code: 'APARELHO_NAO_ENCONTRADO' });
    }
    // A presidente com a outra loja no seletor do alto também não: a loja em uso manda.
    expect(oAparelho(await r.ana.nuvem.lista(r.norte), r.g)).toBeUndefined();
    expect(await recusa(r.ana.nuvem.ficha(r.g, r.norte))).toMatchObject({ status: 404 });
  });

  it('a trilha diz quem fez e nunca quanto custou', async () => {
    const { t, ana, g } = await molhos();
    await ana.nuvem.precoDeUmNovo(g, { dia: '2027-01-20', valorCentavos: 200_000 });
    await ana.nuvem.decidir(g, { decisao: 'trocar', pct: 64 });
    const todas = n.trilha.filter((e) => e.tenantId === t && e.entidadeId === g && e.atorId === ana.u.colaboradorId);
    expect(todas.map((e) => e.acao)).toEqual([
      'anotou_conserto_do_aparelho', 'anotou_conserto_do_aparelho', 'anotou_conserto_do_aparelho', 'informou_preco_de_um_novo', 'decidiu_trocar_o_aparelho',
    ]);
    expect(todas.every((e) => e.naTransacao)).toBe(true);
    semDinheiro(todas.map((e) => e.detalhe));
    expect(semSorteio(todas.map((e) => e.detalhe))).not.toMatch(/38000|62000|29000|200000|64/);
  });

  // ───────────────────────────────────────────── os ajustes ─────────────────────────────────

  it('os ajustes são por loja e só do presidente; sem ninguém mexer valem os de fábrica, com a pergunta da queda desligada', async () => {
    const r = await n.rede();
    expect(await recusa(r.marina.nuvem.ajustes())).toMatchObject({ status: 403, code: 'SEM_ACESSO' });
    expect(await recusa(r.marina.nuvem.mudarAjustes({ versao: '0', limitePct: 60 }))).toMatchObject({ status: 403 });
    const antes = await r.ana.nuvem.ajustes({ lojaId: r.centro });
    expect(antes).toMatchObject({
      loja: { id: r.centro },
      ajustes: { versao: '0', limitePct: 50, quemManda: 'gerente', quantasEmpresas: 3, perguntaQueda: false, foraMinutos: 5 },
      mudado: null,
      temServidor: false,
      comprasLigada: true,
    });
    expect(antes.lojas).toHaveLength(2);
    // Com duas lojas e nenhuma escolhida, não se adivinha.
    expect(await recusa(r.ana.nuvem.mudarAjustes({ versao: '0', limitePct: 60 }))).toMatchObject({ status: 400, code: 'ESCOLHA_A_LOJA' });
    expect(await recusa(r.ana.nuvem.mudarAjustes({ versao: '0', lojaId: r.centro }))).toMatchObject({ status: 400, code: 'NADA_MUDOU' });
    const depois = await r.ana.nuvem.mudarAjustes({ versao: '0', lojaId: r.centro, limitePct: 60, perguntaQueda: true });
    expect(depois).toMatchObject({ ajustes: { limitePct: 60, perguntaQueda: true, quantasEmpresas: 3, foraMinutos: 5 }, mudado: { por: 'Ana Prado' } });
    expect(await recusa(r.ana.nuvem.mudarAjustes({ versao: '0', lojaId: r.centro, limitePct: 40 }))).toMatchObject({ status: 409, code: 'AJUSTES_MUDARAM' });
    expect((await r.ana.nuvem.ajustes({ lojaId: r.norte })).ajustes).toMatchObject({ versao: '0', limitePct: 50, perguntaQueda: false });
    for (const corpo of [{ limitePct: 55 }, { quantasEmpresas: 4 }, { foraMinutos: 1 }, { perguntaQueda: 'sim' }, { quemManda: 'todos' }, { limitePct: null }])
      expect((await recusa(r.ana.nuvem.mudarAjustes({ versao: depois.ajustes.versao, lojaId: r.centro, ...corpo }))).status).toBe(400);
  });

  it('o limite da loja muda quando a conta aparece', async () => {
    const { ana, g, centro } = await molhos();
    await ana.nuvem.precoDeUmNovo(g, { dia: '2027-01-20', valorCentavos: 250_000 });
    expect((await ana.nuvem.ficha(g)).conta).toMatchObject({ pct: 51, pergunta: true });
    await n.mudarOsDaNuvem(ana, { lojaId: centro, limitePct: 60 });
    expect(await ana.nuvem.ficha(g)).toMatchObject({ situacao: 'bom', conta: { pct: 51, pergunta: false } });
  });

  // ───────────────────────────────────────────── as tabelas ─────────────────────────────────

  it('rodar o arquivo de novo não muda nada nem reclama, e as sete tabelas ficam fechadas para quem não é a API', async () => {
    const { t } = await molhos();
    const antes = await n.linhasDe(t);
    await aplicarMigrations(n.banca.pool, async () => [MIGRATION_641]);
    expect(await n.linhasDe(t)).toEqual(antes);
    const com = await n.q(`select oid::regclass::text as t from pg_class where oid = any($1::regclass[]) and relrowsecurity order by 1`, [[...TABELAS_DA_NUVEM]]);
    expect(com.map((x) => x.t)).toEqual([...TABELAS_DA_NUVEM].sort());
  });

  it('a anotação não muda depois de gravada, e cada tipo só leva o que é dele', async () => {
    const { t, centro, g } = await molhos();
    await expect(n.q(`update aparelho_anotacao set valor_centavos = 1 where aparelho_id = $1`, [g])).rejects.toThrow('o histórico não muda depois de gravado');
    const por = (tipo: string, colunas: Record<string, unknown>) => {
      const nomes = Object.keys(colunas);
      return n.q(
        `insert into aparelho_anotacao (id, tenant_id, unidade_id, aparelho_id, tipo${nomes.map((c) => `, ${c}`).join('')}) values ($1, $2, $3, $4, $5${nomes.map((_, i) => `, $${i + 6}`).join('')})`,
        [randomUUID(), t, centro, g, tipo, ...Object.values(colunas)],
      );
    };
    for (const [tipo, colunas] of [
      ['conserto', {}],
      ['conserto', { dia: '2027-01-01', pct: 10 }],
      ['preco_novo', { dia: '2027-01-01' }],
      ['preco_novo', { dia: '2027-01-01', valor_centavos: 0 }],
      ['decisao', { dia: '2027-01-01', decisao: 'trocar' }],
      ['desfez', { dia: '2027-01-01' }],
    ] as const)
      await expect(por(tipo, colunas)).rejects.toThrow('ck_aparelho_anotacao_forma');
    // A mesma anotação se desfaz uma vez.
    const [{ id }] = await n.q(`select id from aparelho_anotacao where aparelho_id = $1 and tipo = 'conserto' limit 1`, [g]);
    await por('desfez', { desfaz_id: id });
    await expect(por('desfez', { desfaz_id: id })).rejects.toThrow('uq_aparelho_anotacao_desfaz');
  });
});
