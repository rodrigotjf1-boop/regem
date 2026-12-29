import { randomUUID } from 'node:crypto';
import { abrirANuvem, ms, type NuvemDeTeste, semDinheiro } from '../manutencao-nuvem.teste-spec';
import { empresasParaAvisar, lerParaAvisar } from './para-avisar';

/* eslint-disable @typescript-eslint/no-explicit-any */

const URL_DO_TESTE = process.env.TEST_PG_URL;
const comBanco = URL_DO_TESTE ? describe : describe.skip;
jest.setTimeout(240_000);

// O QUE A PARTE DA NUVEM PEDE, no banco de verdade e pela rota: a mesma manhã, vista pela presidente, pelo gerente que vê valores, pela que não
// vê, por quem é da equipe e pelo gerente da outra loja.
comBanco('o que a parte da nuvem pede a cada um (Postgres)', () => {
  let n: NuvemDeTeste;
  beforeAll(async () => {
    n = await abrirANuvem(URL_DO_TESTE!);
  });
  beforeEach(() => n.agora('2027-01-28 10:00'));
  afterAll(() => n?.fechar());

  /** Na Loja Centro: o duto com dois preços, a geladeira que passou do limite, o forno consertado sem preço e o freezer que queimou com a luz. */
  async function manha() {
    const r = await n.rede();
    await n.mudarOsDaNuvem(r.ana, { lojaId: r.centro, perguntaQueda: true });

    const duto = await n.novoServico(r.marina, { chave: 'duto', empresa: true, empresaNome: 'Duto Limpo', folga: 20, origem: 'referencia', prazoN: 6, prazoUnidade: 'mes' });
    await n.anotar(r.marina, 'feito', duto, { dia: '2026-08-10' });
    const linhas = { limpo: randomUUID(), exaustec: randomUUID() };
    const { id: orcamento } = await r.ana.nuvem.pedirOrcamento({
      servicoId: duto,
      oQue: 'limpeza do duto, com laudo',
      ate: '2027-02-10',
      empresas: [
        { id: linhas.limpo, fornecedorId: await n.fornecedor(r.t, 'Duto Limpo') },
        { id: linhas.exaustec, fornecedorId: await n.fornecedor(r.t, 'Exaustec') },
      ],
    });
    await r.ana.nuvem.responder(orcamento, { empresaId: linhas.limpo, precoCentavos: 115_000, vemEm: '2027-02-06' });
    await r.ana.nuvem.responder(orcamento, { empresaId: linhas.exaustec, precoCentavos: 98_000, vemEm: '2027-02-09' });

    const molhos = await n.novoAparelho(r.marina, { nome: 'Geladeira dos molhos', tipo: 'frio' });
    await r.ana.nuvem.conserto(molhos, { dia: '2026-10-14', valorCentavos: 277_000 });
    await r.ana.nuvem.precoDeUmNovo(molhos, { dia: '2027-01-20', valorCentavos: 520_000 });

    const forno = await n.novoAparelho(r.marina, { nome: 'Forno', tipo: 'fogao' });
    await n.pedidoDeConserto(r.t, r.centro, forno, { em: '2027-01-25T15:00:00-03:00' });
    // Este terminou há mais de 30 dias: ninguém pergunta mais.
    const chapa = await n.novoAparelho(r.marina, { nome: 'Chapa', tipo: 'outro' });
    await n.pedidoDeConserto(r.t, r.centro, chapa, { em: '2026-12-28T15:00:00-03:00' });

    const batata = await n.novoAparelho(r.marina, { nome: 'Freezer da batata', tipo: 'gelo' });
    const queda = await n.quedaDoServidor(r.t, r.centro, ms('2027-01-26 21:32'), ms('2027-01-26 21:51'));
    const caso = (await r.marina.nuvem.abrirCaso({ aparelhoId: batata, quedaId: queda, oQueHouve: 'Não liga mais', guardaComida: true })).id;
    await r.marina.nuvem.passo(caso, { tipo: 'pedido', dia: '2027-01-27', hora: '09:50', numero: '77' });
    const outraQueda = await n.quedaDoServidor(r.t, r.centro, ms('2027-01-28 07:10'), ms('2027-01-28 07:22'));
    return { ...r, orcamento, linhas, molhos, forno, caso, outraQueda };
  }
  const titulos = (tela: any): string[] => tela.itens.map((i: any) => i.titulo);

  it('cada um recebe o que é dele, a luz primeiro, e quem não vê valores não lê nenhum', async () => {
    const r = await manha();
    const daAna = await r.ana.nuvem.pede();
    expect(daAna.mais).toBe(0);
    expect(daAna.itens.map((i: any) => [i.que, i.antes, i.loja, i.abre])).toEqual([
      ['queda', true, 'Loja Centro', { que: 'queda', id: r.outraQueda }],
      ['caso', true, 'Loja Centro', { que: 'caso', id: r.caso }],
      ['chegaram', false, 'Loja Centro', { que: 'orcamento', id: r.orcamento }],
      ['conta', false, 'Loja Centro', { que: 'aparelho', id: r.molhos }],
      ['sem_preco', false, 'Loja Centro', { que: 'aparelho', id: r.forno }],
    ]);
    expect(titulos(daAna)).toEqual([
      'Foi queda de luz? Algum aparelho não ligou de novo?',
      'Freezer da batata: a vistoria é hoje',
      'Coifa e duto: 2 orçamentos chegaram',
      'Geladeira dos molhos: consertar ou trocar?',
      'Forno: quanto custou o conserto?',
    ]);
    expect(daAna.itens[2].texto).toBe('O prazo é quarta, 10/02.');
    expect(daAna.itens[3].texto).toBe('Com os consertos de 2 anos, chega a 53% do preço de um novo.');
    expect(daAna.itens[4].texto).toBe('Terminou em segunda, 25/01. Entra na conta dos 2 anos.');
    // Todo texto termina inteiro, com o ponto.
    for (const i of daAna.itens) expect(i.texto).toMatch(/[.?]$/);

    const ve = await n.deixarVer(r, r.centro);
    expect((await ve.nuvem.pede()).itens.map((i: any) => i.que)).toEqual(['queda', 'caso', 'chegaram', 'conta', 'sem_preco']);

    const daMarina = await r.marina.nuvem.pede();
    expect(daMarina.itens.map((i: any) => i.que)).toEqual(['queda', 'caso', 'chegaram']);
    expect(daMarina.itens[2].texto).toBe('Os preços ficam com o presidente.');
    // Quem é da equipe responde a queda e cuida do prazo; orçamento, para ele, só o dia em que a empresa vem.
    const doRafael = await r.rafael.nuvem.pede();
    expect(doRafael.itens.map((i: any) => i.que)).toEqual(['queda', 'caso']);
    for (const tela of [daMarina, doRafael]) semDinheiro(tela);
    expect(await r.paulo.nuvem.pede()).toEqual({ itens: [], mais: 0 });
    expect(await r.ana.nuvem.pede(r.norte)).toEqual({ itens: [], mais: 0 });
  });

  it('escolhida a empresa, sai da lista até a véspera; no dia, todos da loja sabem que ela vem', async () => {
    const r = await manha();
    await r.ana.nuvem.escolher(r.orcamento, { empresaId: r.linhas.limpo });
    expect((await r.ana.nuvem.pede()).itens.map((i: any) => i.que)).not.toContain('chegaram');
    n.agora('2027-02-05 10:00');
    const naVespera = (await r.rafael.nuvem.pede()).itens.find((i: any) => i.que === 'dia_marcado');
    expect(naVespera).toMatchObject({ titulo: 'Coifa e duto: Duto Limpo vem amanhã', texto: 'O dia anotado é sábado, 06/02. Confirme a hora com a empresa.' });
    n.agora('2027-02-06 09:00');
    expect(titulos(await r.marina.nuvem.pede())).toContain('Coifa e duto: Duto Limpo vem hoje');
    n.agora('2027-02-07 09:00');
    expect((await r.rafael.nuvem.pede()).itens.map((i: any) => i.que)).not.toContain('dia_marcado');
  });

  it('o aviso parte da mesma leitura, e só a empresa com algo daqui é lida', async () => {
    const r = await manha();
    const agora = ms('2027-01-28 10:00');
    const saem = await lerParaAvisar(n.db, r.t, agora);
    expect(saem.map((a) => [a.que, a.id, a.lojaId])).toEqual([
      ['queda', r.outraQueda, r.centro],
      ['caso', r.caso, r.centro],
      ['chegaram', r.orcamento, r.centro],
      ['conta', r.molhos, r.centro],
    ]);
    // A Ana anotou os dois preços e o de um novo: o aviso sabe que ela já viu.
    expect(saem.map((a) => a.anotou)).toEqual([null, null, r.ana.u.colaboradorId, r.ana.u.colaboradorId]);
    expect(saem[1]).toMatchObject({ titulo: 'Loja Centro · Freezer da batata: a vistoria é hoje', momento: 'vistoria', ate: '2027-01-28' });
    semDinheiro(saem.map((a) => ({ titulo: a.titulo, texto: a.texto })));
    expect(saem[3].comValor?.replace(/\u00a0/g, ' ')).toContain('Os consertos de 2 anos somam R$ 2.770,00. É 53% do preço de um novo igual, R$ 5.200,00.');

    // Com a loja aberta, a pergunta da queda sai a qualquer hora: pelo horário dela, ou por um caixa aberto fora dele.
    const aberta = async (quando: string) => (await lerParaAvisar(n.db, r.t, ms(quando))).find((a) => a.que === 'queda')!.lojaAberta;
    expect(saem.map((a) => a.lojaAberta)).toEqual([false, false, false, false]);
    await n.abreDas(r.t, r.centro, '18:00', '23:00');
    expect([await aberta('2027-01-28 10:00'), await aberta('2027-01-28 19:00')]).toEqual([false, true]);
    await n.caixa(r.t, r.centro, ms('2027-01-28 09:00'));
    expect(await aberta('2027-01-28 10:00')).toBe(true);

    // Quem não usa esta parte não entra; e cada coisa sozinha basta para entrar.
    const semNada = await n.rede();
    const [soQueda, soCaso, soOrcamento, soPreco] = [await n.rede(), await n.rede(), await n.rede(), await n.rede()];
    await n.quedaDoServidor(soQueda.t, soQueda.centro, ms('2027-01-28 07:10'), ms('2027-01-28 07:22'));
    const freezer = await n.novoAparelho(soCaso.marina, { nome: 'Freezer', tipo: 'gelo' });
    const caso = (await soCaso.marina.nuvem.abrirCaso({ aparelhoId: freezer, caiuDia: '2027-01-26', caiuHora: '21:32', oQueHouve: 'Não liga mais', guardaComida: true })).id;
    const forno = await n.novoAparelho(soOrcamento.marina, { nome: 'Forno', tipo: 'fogao' });
    const { id: pedido } = await soOrcamento.ana.nuvem.pedirOrcamento({ aparelhoId: forno, oQue: 'conserto do forno', ate: '2027-02-10', empresas: [{ id: randomUUID(), nome: 'Oficina' }] });
    const geladeira = await n.novoAparelho(soPreco.marina, { nome: 'Geladeira', tipo: 'frio' });
    await soPreco.ana.nuvem.precoDeUmNovo(geladeira, { dia: '2027-01-20', valorCentavos: 520_000 });
    const todas = [semNada, soQueda, soCaso, soOrcamento, soPreco].map((x) => x.t);
    const comAlgo = async (quando = agora) => (await empresasParaAvisar(n.db, todas, quando)).sort();
    expect(await comAlgo()).toEqual([soQueda.t, soCaso.t, soOrcamento.t, soPreco.t].sort());

    // A pergunta que passou da hora, o caso que acabou e o orçamento encerrado saem; a empresa apagada, também.
    await soCaso.marina.nuvem.passo(caso, { tipo: 'fim', dia: '2027-01-28', como: 'desisti' });
    await soOrcamento.ana.nuvem.encerrar(pedido);
    expect(await comAlgo(ms('2027-01-31 07:30'))).toEqual([soPreco.t]);
    await n.q(`update empresa set deleted_at = now() where id = $1`, [soPreco.t]);
    expect(await comAlgo()).toEqual([soQueda.t]);
  });
});
