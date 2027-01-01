import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
import { BancoDaFoto, HOJE, onde, recusaDe, SO_O_RELOGIO, URL_PG, AGORA, type LojaDoTeste, type QuemMexe } from './banco-da-foto.teste-spec';
import { naLoja, OCaixa, RELATORIO, type TurnoDoTeste } from './o-caixa.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CAIXA CONFERIDO (fase OL2, mig 654), pelas portas de verdade: qual turno vira caso, o que o próprio caixa explica, o que chega depois, quem vê, e o
// que nunca sai por lugar nenhum — quem estava no turno.
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('caixa-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

/** O sábado do desenho. */
const SABADO = '2027-07-10';

descrever('o caixa conferido (Postgres)', () => {
  const banco = new BancoDaFoto();
  const tela = new OCaixa(banco);
  const { T, T2 } = banco;
  const chave = process.env.CAIXA_CONFERIDO;
  let quem: QuemMexe;
  let sul: LojaDoTeste;
  let caixa2: string;

  beforeAll(async () => {
    await banco.montar();
    sul = await banco.loja(T2, 'Loja Sul');
  });
  afterAll(async () => {
    jest.useRealTimers();
    if (chave === undefined) delete process.env.CAIXA_CONFERIDO;
    else process.env.CAIXA_CONFERIDO = chave;
    await banco.desmontar();
  });
  beforeEach(async () => {
    jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: AGORA });
    process.env.CAIXA_CONFERIDO = '1';
    await banco.limpar();
    tela.limpar();
    quem = await banco.quemMexe();
    tela.noCaixa = quem.cozinheira.colaboradorId;
    caixa2 = await tela.terminal(banco.centro, 'Caixa 2');
  });

  /** O turno de sábado com a história de um cancelamento por sábado: 4 já passam do triplo. */
  const sabado = async (historia: readonly number[] = [1, 1, 1, 1]): Promise<TurnoDoTeste> => {
    const turno = await tela.turno(banco.centro, caixa2, SABADO);
    await tela.historia(turno, historia);
    return turno;
  };
  /** Um caso pronto, com quatro linhas sem explicação. */
  const umCaso = async (n = 4): Promise<any> => {
    await tela.ligada();
    const turno = await sabado();
    await tela.cancelamentos(turno, n);
    await tela.volta();
    const { casos } = await tela.aba(quem.presidente);
    expect(casos).toHaveLength(1);
    return tela.caso(quem.presidente, casos[0].id);
  };
  const explicadas = (c: any): any[] => c.linhas.map((l: any) => l.explica);

  describe('o turno que foge do comum', () => {
    it('quatro cancelamentos onde o comum é um: vira caso, com a hora, o pedido e o valor de cada um', async () => {
      await tela.ligada();
      const turno = await sabado();
      for (const [i, hora] of ['23:04', '23:11', '23:19', '23:46'].entries()) await tela.semMotivo(turno, hora, { itens: [{ nome: `Prato ${i}`, preco: 12.345 }], numero: 212 + i });
      expect(await tela.volta()).toEqual({ novos: 1, falharam: 0 });
      const c = await tela.doTurno(turno);
      expect(c).toMatchObject({ tipo: 'cancela', caixa: 'Caixa 2', dia: SABADO, iguais: [1, 1, 1, 1], total: 4, versao: 1, fechado: false, conversa: null, loja: banco.centro.id });
      expect(c.linhas[0]).toEqual({ id: c.linhas[0].id, oque: 'venda', em: naLoja(SABADO, '23:04'), hora: '23:04', numero: 212, nome: null, centavos: expect.any(Number), explica: null, dita: null });
      // Outra volta não muda nada: o caso é uma fotografia.
      tela.ligar();
      expect(await tela.volta()).toEqual({ novos: 0, falharam: 0 });
      expect(await tela.doTurno(turno)).toEqual(c);
    });

    it('o triplo exato do comum não é caso; um a mais é; três com o ajuste em três também', async () => {
      await tela.ligada();
      const turno = await sabado([2, 2, 1, 1]); // comum 1,5: o triplo é 4,5
      await tela.cancelamentos(turno, 4);
      await tela.volta();
      expect(await tela.gravados()).toEqual([]);
      await tela.semMotivo(turno, '22:30');
      tela.ligar();
      await tela.volta();
      expect((await tela.doTurno(turno)).total).toBe(5);

      await banco.q('delete from caixa_caso where tenant_id = $1', [T]);
      const sexta = await tela.turno(banco.centro, caixa2, '2027-07-09');
      await tela.historia(sexta, [0, 1, 1, 0]);
      await tela.cancelamentos(sexta, 3);
      tela.ligar();
      await tela.volta();
      expect(await tela.doTurno(sexta)).toBeNull();
      await tela.ligada({ a_partir_de: 3 });
      tela.ligar();
      await tela.volta();
      expect((await tela.doTurno(sexta)).total).toBe(3);
    });

    it('com três turnos de história ainda não dá para dizer; a história é do mesmo caixa, no mesmo dia da semana, e os oito últimos', async () => {
      await tela.ligada();
      const turno = await sabado([0, 0, 0]);
      await tela.cancelamentos(turno, 9);
      // O caixa ao lado, o domingo do mesmo caixa e o caixa do delivery não contam para ele.
      const outro = await tela.terminal(banco.centro, 'Caixa 1');
      await tela.turno(banco.centro, outro, '2027-06-12');
      await tela.turno(banco.centro, caixa2, '2027-06-13');
      await tela.turno(banco.centro, caixa2, '2027-06-12', { origem: 'delivery' });
      await tela.volta();
      expect(await tela.gravados()).toEqual([]);
      await tela.turno(banco.centro, caixa2, '2027-06-12');
      tela.ligar();
      await tela.volta();
      expect((await tela.doTurno(turno)).iguais).toEqual([0, 0, 0, 0]);
      for (const dia of ['2027-06-05', '2027-05-29', '2027-05-22', '2027-05-15']) await tela.turno(banco.centro, caixa2, dia);
      await tela.cancelamentos(await tela.turno(banco.centro, caixa2, '2027-05-08'), 3);
      tela.ligar();
      await tela.volta();
      expect((await tela.doTurno(turno)).iguais).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    });

    it('só o turno que fechou depois de ligar, há mais de 15 minutos; o dia é o da abertura, também quando ele vira a madrugada', async () => {
      const turno = await tela.turno(banco.centro, caixa2, SABADO, { fechaEm: naLoja('2027-07-11', '02:10') });
      await tela.historia(turno, [0, 0, 0, 0]);
      const [a] = await tela.cancelamentos(turno, 4);
      await banco.q('update comanda set cancelada_em = $2 where id = $1', [a, naLoja('2027-07-11', '01:30')]);
      await tela.ligada({ caixa_ligado_em: naLoja('2027-07-11', '02:11') });
      await tela.volta();
      expect(await tela.gravados()).toEqual([]);
      await tela.ligada({ caixa_ligado_em: naLoja('2027-07-11', '02:09') });
      tela.em(naLoja('2027-07-11', '02:24'));
      await tela.volta();
      expect(await tela.gravados()).toEqual([]);
      tela.em(naLoja('2027-07-11', '02:26'));
      await tela.volta();
      expect(await tela.doTurno(turno)).toMatchObject({ dia: SABADO, total: 4 });
      expect((await tela.doTurno(turno)).linhas.map((l: any) => l.hora)).toEqual(['20:01', '20:02', '20:03', '01:30']);
    });

    it('desligada, ou sem ninguém ter ligado, a rotina não olha nada', async () => {
      const turno = await sabado();
      await tela.cancelamentos(turno, 6);
      expect(await tela.volta()).toEqual({ novos: 0, falharam: 0 });
      await tela.ligada({ caixa_ligado: false });
      expect(await tela.volta()).toEqual({ novos: 0, falharam: 0 });
      expect(await tela.gravados()).toEqual([]);
    });

    it('o nome do caixa que leva o de alguém da equipe não é dito', async () => {
      await tela.ligada();
      const dela = await tela.terminal(banco.centro, 'Caixa da Célia');
      const turno = await tela.turno(banco.centro, dela, SABADO);
      await tela.historia(turno, [0, 0, 0, 0]);
      await tela.cancelamentos(turno, 4);
      await tela.volta();
      expect((await tela.doTurno(turno)).caixa).toBe('caixa do balcão');
    });
  });

  describe('de qual turno é o cancelamento', () => {
    it('o estorno diz: a venda recebida num caixa e devolvida em outro é de quem devolveu', async () => {
      await tela.ligada({ a_partir_de: 3 });
      const caixa1 = await tela.terminal(banco.centro, 'Caixa 1');
      const [um, dois] = [await tela.turno(banco.centro, caixa1, SABADO), await sabado([0, 0, 0, 0])];
      await tela.historia(um, [0, 0, 0, 0]);
      for (const hora of ['20:00', '20:05', '20:10']) await tela.cancela(await tela.venda(um, hora), dois, hora, { estorno: dois });
      await tela.volta();
      expect(await tela.doTurno(um)).toBeNull();
      expect((await tela.doTurno(dois)).total).toBe(3);
    });

    it('sem dinheiro no caixa, vale o terminal; sem o terminal, e com dois caixas abertos, o cancelamento não entra em nenhum', async () => {
      await tela.ligada({ a_partir_de: 3 });
      const caixa1 = await tela.terminal(banco.centro, 'Caixa 1');
      const [um, dois] = [await tela.turno(banco.centro, caixa1, SABADO), await sabado([0, 0, 0, 0])];
      await tela.historia(um, [0, 0, 0, 0]);
      for (const hora of ['20:00', '20:05', '20:10']) await tela.cancela(await tela.venda(dois, hora, { paga: false }), dois, hora);
      for (const hora of ['21:00', '21:05', '21:10', '21:15']) await tela.cancela(await tela.venda(dois, hora, { paga: false, terminal: null }), dois, hora);
      await tela.volta();
      expect(await tela.doTurno(um)).toBeNull();
      expect((await tela.doTurno(dois)).linhas.map((l: any) => l.hora)).toEqual(['20:00', '20:05', '20:10']);
      // Com um caixa só aberto naquela hora, é dele.
      await banco.q('update caixa_sessao set fechada_em = $2 where id = $1', [um.id, naLoja(SABADO, '20:30')]);
      tela.ligar();
      await tela.volta();
      expect((await tela.doTurno(dois)).total).toBe(7);
    });

    it('a venda da outra loja e a da outra empresa não entram; o turno sem loja, na empresa de duas lojas, fica de fora', async () => {
      await tela.ligada();
      const turno = await sabado();
      await tela.cancelamentos(turno, 3);
      const norte = await tela.turno(banco.norte, null, SABADO);
      await tela.semMotivo(norte, '21:00');
      const semLoja = await tela.turno(banco.centro, null, SABADO, { semLoja: true });
      await tela.cancelamentos(semLoja, 5, 21);
      const alheio = await tela.turno(sul, null, SABADO, {}, T2);
      await tela.cancelamentos(alheio, 9, 20, T2);
      await tela.volta();
      expect(await tela.gravados()).toEqual([]);
      expect(await tela.gravados(T2)).toEqual([]);
    });
  });

  describe('o que o próprio caixa explica', () => {
    it('refeita igual em 3 minutos está explicada; com um item a mais, ou 11 minutos depois, falta olhar; uma refeita explica uma só', async () => {
      await tela.ligada();
      const turno = await sabado();
      const igual = [{ nome: 'Burger da Casa', quantidade: 2 }, 'Batata'];
      await tela.semMotivo(turno, '20:00', { itens: igual, numero: 10 });
      // Os mesmos produtos em outra ordem, e o dobro em duas linhas.
      await tela.venda(turno, '20:03', { itens: ['Batata', 'Burger da Casa', 'Burger da Casa'], numero: 11 });
      await tela.semMotivo(turno, '20:20', { itens: ['Suco'], numero: 12 });
      await tela.venda(turno, '20:22', { itens: ['Suco', 'Batata'], numero: 13 });
      await tela.semMotivo(turno, '20:40', { itens: ['Pudim'], numero: 14 });
      await tela.venda(turno, '20:51', { itens: ['Pudim'], numero: 15 });
      await tela.semMotivo(turno, '21:00', { itens: ['Água'], numero: 16 });
      await tela.semMotivo(turno, '21:01', { itens: ['Água'], numero: 17 });
      await tela.venda(turno, '21:02', { itens: ['Água'], numero: 18 });
      await tela.volta();
      const c = await tela.doTurno(turno);
      expect(explicadas(c)).toEqual([{ por: 'refeito', numero: 11, minutos: 3 }, null, null, { por: 'refeito', numero: 18, minutos: 2 }, null]);
      const naTela = await tela.caso(quem.presidente, c.id);
      expect(naTela).toMatchObject({ situacao: 'olhar', quantos: 5, falta: 3, das: '20:20', ate: '21:01' });
      expect(naTela.doCaixa.map((l: any) => l.porque)).toEqual(['Refeito: o pedido 11 é igual, 3 minutos depois', 'Refeito: o pedido 18 é igual, 2 minutos depois']);
    });

    it('o item que passou para outra comanda, com a mesa dita; o que não passou falta olhar; o registro antigo não tem valor', async () => {
      await tela.ligada();
      const turno = await sabado();
      const mesa = await tela.venda(turno, '19:00', { itens: ['Entrada'], numero: 50, mesa: 'Mesa 7' });
      const de = await tela.venda(turno, '20:00', { itens: ['Burger da Casa', { nome: 'Suco', preco: 16 }, 'Batata', 'Vela da casa'], numero: 51, mesa: 'Aniversário da Célia' });
      await tela.tira(de, 'Suco', turno, '20:10');
      await tela.poe(mesa, { nome: 'Suco', preco: 16 }, turno, '20:14');
      await tela.tira(de, 'Batata', turno, '20:11');
      await tela.poe(mesa, 'Batata', turno, '20:30');
      await tela.tira(de, 'Vela da casa', turno, '20:12', { antigo: true });
      await tela.semMotivo(turno, '20:15', { itens: ['Doce'], numero: null, mesa: 'Aniversário da Célia' });
      await tela.volta();
      const c = await tela.doTurno(turno);
      expect(c.linhas.map((l: any) => [l.oque, l.numero, l.nome, l.centavos, l.explica])).toEqual([
        ['item', 51, 'Suco', 1600, { por: 'outra', mesa: '7', numero: 50 }],
        ['item', 51, 'Batata', 1000, null],
        ['item', 51, 'Vela da casa', null, null],
        ['venda', null, null, 1000, null],
      ]);
      expect(await tela.caso(quem.presidente, c.id)).toMatchObject({ falta: 3, centavos: 2000, semValor: 1, doCaixa: [{ porque: 'Passou para a mesa 7' }] });
    });

    it('o que o balcão grava ao tirar um item, pelo serviço de verdade: o produto, a quantidade e o preço', async () => {
      const turno = await tela.turno(banco.centro, caixa2, HOJE, { ate: null });
      const venda = await tela.venda(turno, '09:50', { itens: [{ nome: 'Burger da Casa', quantidade: 2, preco: 24.45 }, 'Batata'], paga: false });
      const eventos = { emit: () => true } as any;
      const vendas = new VendasService(banco.db, banco.auditoria, eventos, new ProducaoPedidoService(banco.db, banco.auditoria, eventos), new FiscalService(banco.db, banco.auditoria), {} as any);
      const [{ id, produto }] = await banco.q(`select id::text as id, produto_id::text as produto from comanda_item where comanda_id = $1 and descricao = 'Burger da Casa'`, [venda]);
      await vendas.removerItem(T, quem.cozinheira.colaboradorId, 'gerente', id, 'Lançado a mais');
      expect((await banco.trilha('removeu_item_comanda'))[0].detalhe).toEqual({
        descricao: 'Burger da Casa', comandaId: venda, justificativa: 'Lançado a mais', produtoId: produto, variacaoId: null, quantidade: 2, precoUnitario: 24.45,
      });
    });

    it('a reclamação e o pedido de cancelar explicam só quando vieram antes', async () => {
      await tela.ligada();
      const turno = await sabado();
      const vende = (hora: string, numero: number) => tela.venda(turno, hora, { itens: [`Prato ${numero}`], pedido: { canal: 'proprio', numero } });
      const [a, b, c, d] = [await vende('20:00', 61), await vende('20:01', 62), await vende('20:02', 63), await vende('20:03', 64)];
      await tela.chamado(await tela.pedidoDe(a), 'erro', SABADO, '20:20');
      await tela.chamado(await tela.pedidoDe(b), 'cancelamento', SABADO, '20:21');
      await tela.chamado(await tela.pedidoDe(c), 'erro', SABADO, '21:30');
      await tela.chamado(await tela.pedidoDe(d), 'humano', SABADO, '20:22');
      for (const [i, v] of [a, b, c, d].entries()) await tela.cancela(v, turno, `21:0${i}`);
      await tela.volta();
      const caso = await tela.doTurno(turno);
      expect(explicadas(caso)).toEqual([{ por: 'queixa', hora: '20:20' }, { por: 'pediu', hora: '20:21' }, null, null]);
      expect(caso.linhas.map((l: any) => l.numero)).toEqual([61, 62, 63, 64]);
    });

    it('a impressora que parou explica a venda lançada de novo quando ela voltou; a que ninguém lançou de novo falta olhar', async () => {
      await tela.ligada();
      const turno = await sabado();
      await tela.impressoraParou(banco.centro, SABADO, '20:10', '20:41');
      await tela.impressoraParou(banco.norte, SABADO, '21:00', '22:00');
      for (const [i, hora] of ['20:14', '20:19', '20:26'].entries()) await tela.semMotivo(turno, hora, { itens: [`Prato ${i}`], numero: 41 + i });
      for (const i of [0, 1]) await tela.venda(turno, `20:4${3 + i}`, { itens: [`Prato ${i}`], numero: 51 + i });
      await tela.semMotivo(turno, '21:10', { itens: ['Prato 9'], numero: 60 });
      await tela.venda(turno, '21:40', { itens: ['Prato 9'], numero: 61 });
      await tela.volta();
      const c = await tela.doTurno(turno);
      const parada = { por: 'impressora', de: '20:10', ate: '20:41' };
      expect(explicadas(c)).toEqual([parada, parada, null, null]);
      expect((await tela.caso(quem.presidente, c.id)).doCaixa[0].porque).toBe('A impressora parou das 20:10 às 20:41, e foi lançado de novo');
    });

    it('o que o Regem, o cliente ou o aplicativo cancelou sozinho não é do caixa; o cancelado sem autor e sem motivo conhecido falta olhar', async () => {
      await tela.ligada();
      const turno = await sabado();
      const vende = (i: number, canal = 'proprio') => tela.venda(turno, `20:0${i}`, { itens: [`Prato ${i}`], pedido: { canal, numero: 70 + i } });
      const [pix, naoVeio, totem, ninguem, app] = [await vende(0), await vende(1), await vende(2, 'totem'), await vende(3), await vende(4, 'ifood')];
      await tela.cancela(pix, turno, '21:00', { por: null, motivo: 'Pagamento Pix não recebido no prazo' });
      await banco.novo('retirada_nao_buscada', { id: await tela.pedidoDe(naoVeio), tenant_id: T });
      await tela.cancela(naoVeio, turno, '21:01');
      await tela.cancela(totem, turno, '21:02', { por: null, motivo: 'O totem desistiu' });
      await tela.cancela(ninguem, turno, '21:03', { por: null, motivo: 'Outra coisa' });
      await tela.cancela(app, turno, '21:04', { por: null, motivo: 'Cancelado pelo iFood' });
      await tela.volta();
      const sozinho = (motivo: string) => ({ por: 'sistema', motivo });
      expect(explicadas(await tela.doTurno(turno))).toEqual([sozinho('pix'), sozinho('nao_buscou'), sozinho('totem'), null, sozinho('canal')]);
    });
  });

  describe('a sangria sem o tipo', () => {
    it('é caso sozinha, sem história nenhuma; com o tipo, desfeita, ou na loja que não tem tipos, não é', async () => {
      await tela.ligada();
      const turno = await tela.turno(banco.centro, caixa2, SABADO);
      await tela.sangria(turno, '21:52', 300);
      await tela.volta();
      expect(await tela.gravados()).toEqual([]);
      const tipo = await tela.tipoDeSangria();
      const desfeita = await tela.sangria(turno, '22:00', 50);
      await tela.sangria(turno, '22:01', 50, { tipo: 'entrada', categoria: 'sangria', estorno_de: desfeita });
      await tela.sangria(turno, '22:10', 80, { tipo_sangria_id: tipo });
      tela.ligar();
      expect(await tela.volta()).toEqual({ novos: 1, falharam: 0 });
      const c = await tela.doTurno(turno, 'sangria');
      expect(c).toMatchObject({ tipo: 'sangria', total: 1, iguais: [], linhas: [{ oque: 'sangria', hora: '21:52', centavos: 30000, numero: null, nome: null, explica: null }] });
      expect(await tela.caso(quem.presidente, c.id)).toMatchObject({ comum: 'Sempre com o tipo dito', falta: 1, podeSer: [expect.stringMatching(/pagamento de sempre/), expect.any(String)] });
    });

    it('quando a loja diz o tipo depois, o caso some; o que já tinha sido explicado fica', async () => {
      await tela.ligada();
      const tipo = await tela.tipoDeSangria();
      const [a, b] = [await tela.turno(banco.centro, caixa2, SABADO), await tela.turno(banco.centro, caixa2, '2027-07-08')];
      const [sa, sb] = [await tela.sangria(a, '21:00', 100), await tela.sangria(b, '21:00', 100)];
      await tela.sangria(b, '21:30', 40);
      await tela.volta();
      const doB = await tela.caso(quem.presidente, (await tela.doTurno(b, 'sangria')).id);
      await tela.explicar(quem.presidente, doB, [sb]);
      for (const s of [sa, sb]) await banco.novo('sangria_correcao', { id: s, tenant_id: T, tipo_sangria_id: tipo });
      await banco.q(`update lancamento_caixa set tipo_sangria_id = $2 where id in (select id from lancamento_caixa where sessao_id = $1 and valor = 40)`, [b.id, tipo]);
      tela.ligar();
      await tela.volta();
      expect(await tela.doTurno(a, 'sangria')).toBeNull();
      expect((await tela.doTurno(b, 'sangria')).linhas).toHaveLength(2);
    });
  });

  describe('o que chega depois', () => {
    it('a correção refaz o caso aberto e guarda o que você já disse; o fechado não muda nunca', async () => {
      await tela.ligada();
      const turno = await sabado();
      const vendas = await tela.cancelamentos(turno, 5);
      await tela.volta();
      const c = await tela.caso(quem.presidente, (await tela.doTurno(turno)).id);
      const depois = await tela.explicar(quem.presidente, c, [vendas[0]], { motivo: 'devolveu', texto: 'A loja fez outro.' });
      expect(depois).toMatchObject({ versao: 2, falta: 4, voce: [{ id: vendas[0], porque: 'O cliente devolveu. A loja fez outro.' }] });
      // A loja sem internet manda agora a venda refeita e mais um cancelamento.
      await tela.venda(turno, '20:05', { itens: ['Item 3'], numero: 300 });
      await tela.semMotivo(turno, '22:00', { itens: ['Outro prato'], numero: 301 });
      tela.passam(24 * 60);
      await tela.volta();
      const novo = await tela.caso(quem.presidente, c.id);
      expect(novo).toMatchObject({ versao: 3, quantos: 6, falta: 4, voce: [{ id: vendas[0] }], doCaixa: [{ numero: 102, porque: 'Refeito: o pedido 300 é igual, 3 minutos depois' }] });
      await tela.conversa(quem.presidente, novo, 'explicado', { texto: 'Foi a troca do cardápio.' });
      const fechado = await tela.doTurno(turno);
      await tela.semMotivo(turno, '22:30', { itens: ['Mais um'], numero: 302 });
      tela.passam(24 * 60);
      tela.ligar();
      await tela.volta();
      expect(await tela.doTurno(turno)).toEqual(fechado);
    });

    it('o caso que deixou de fugir some, e o ajuste que sobe não apaga o que já nasceu', async () => {
      await tela.ligada();
      const turno = await sabado([1, 1, 1, 0]);
      const vendas = await tela.cancelamentos(turno, 4);
      await tela.volta();
      await tela.ligada({ a_partir_de: 6 });
      tela.ligar();
      await tela.volta();
      expect((await tela.doTurno(turno)).total).toBe(4);
      await banco.q(`update comanda set status = 'fechada', cancelada_em = null where id = any($1::uuid[])`, [vendas.slice(0, 2)]);
      tela.ligar();
      await tela.volta();
      expect(await tela.gravados()).toEqual([]);
    });

    it('o que o caixa explicou inteiro fecha sozinho um dia depois; o "vou acompanhar" fecha no fim dos 30 dias', async () => {
      await tela.ligada();
      const turno = await sabado();
      for (const i of [0, 1, 2, 3]) {
        await tela.semMotivo(turno, `20:0${i}`, { itens: [`Prato ${i}`] });
        await tela.venda(turno, `20:0${i + 4}`, { itens: [`Prato ${i}`] });
      }
      tela.em(naLoja('2027-07-11', '10:00'));
      await tela.volta();
      expect(await tela.doTurno(turno)).toMatchObject({ fechado: false });
      expect((await tela.aba(quem.presidente)).casos[0]).toMatchObject({ situacao: 'explicado', falta: 0 });
      tela.em(naLoja('2027-07-12', '00:10'));
      await tela.volta();
      expect(await tela.doTurno(turno)).toMatchObject({ fechado: true, versao: 2 });
    });
  });

  describe('o que o presidente anota', () => {
    it('"Tem explicação": o mesmo toque vale uma vez; com outro conteúdo é recusado; explicada a última, o caso fecha', async () => {
      const c = await umCaso();
      const [a, b, ...resto] = c.faltam.map((l: any) => l.id);
      const toque = { id: randomUUID() };
      const um = await tela.explicar(quem.presidente, c, [a, b], { ...toque, motivo: 'errado' });
      expect(um).toMatchObject({ versao: 2, falta: 2, situacao: 'olhar', voce: [{ porque: 'Foi lançado errado' }, { porque: 'Foi lançado errado' }] });
      expect(await tela.explicar(quem.presidente, c, [b, a], { ...toque, motivo: 'errado' })).toEqual(um);
      await recusaDe(tela.explicar(quem.presidente, c, [a], { ...toque, motivo: 'errado' }), 'PEDIDO_USADO');
      // A tela velha recebe o caso de agora, e nada é gravado.
      expect((await recusaDe(tela.explicar(quem.presidente, c, resto), 'MUDOU_NO_MEIO')).details.caso).toEqual(um);
      await recusaDe(tela.explicar(quem.presidente, um, [a]), 'LINHA_JA_EXPLICADA');
      await recusaDe(tela.explicar(quem.presidente, um, [randomUUID()]), 'LINHA_JA_EXPLICADA');
      const fim = await tela.explicar(quem.presidente, um, resto, { motivo: 'outro', texto: 'Teste da maquininha nova.' });
      expect(fim).toMatchObject({ situacao: 'explicado', falta: 0, fica: '10/10', podeSer: [], voce: [{}, {}, { porque: 'Teste da maquininha nova.' }, {}] });
      expect((await recusaDe(tela.conversa(quem.presidente, fim, 'explicado'), 'CASO_FECHADO')).details.caso).toEqual(fim);
      const trilha = await banco.trilha('caixa_');
      expect(trilha.map((t) => [t.acao, t.detalhe, t.loja, t.de])).toEqual([
        ['so_presidente_caixa_conferido_explicou', { motivo: 'errado', linhas: 2, comTexto: false }, banco.centro.id, c.id],
        ['so_presidente_caixa_conferido_explicou', { motivo: 'outro', linhas: 2, comTexto: true }, banco.centro.id, c.id],
      ]);
      expect((await tela.aba(quem.presidente)).trinta).toEqual({ turnos: 1, registros: 4, caixa: 0, voce: 4, acompanhando: 0, olhar: 0 });
    });

    it('dois toques ao mesmo tempo: um anota, o outro devolve o mesmo caso', async () => {
      const c = await umCaso();
      const o = { id: randomUUID() };
      const dois = await Promise.all([tela.explicar(quem.presidente, c, [c.faltam[0].id], o), tela.explicar(quem.presidente, c, [c.faltam[0].id], o)]);
      expect(dois[0]).toEqual(dois[1]);
      expect(await banco.trilha('caixa_conferido_explicou')).toHaveLength(1);
    });

    it('"Falei com a equipe": ficou explicado fecha; vou acompanhar vale 30 dias, marca o que voltar e fecha no fim', async () => {
      const c = await umCaso();
      const acompanha = await tela.conversa(quem.presidente, c, 'acompanha', { texto: 'Conversei com o gerente.' });
      expect(acompanha).toMatchObject({ situacao: 'acompanha', falta: 4, fica: null, podeSer: [], conversa: { resultado: 'acompanha', dia: '12/07', ate: '11/08', texto: 'Conversei com o gerente.' } });
      await recusaDe(tela.conversa(quem.presidente, acompanha, 'explicado'), 'NADA_FALTA');
      // O sábado seguinte, no mesmo caixa: o caso novo diz que aconteceu de novo.
      const seguinte = await tela.turno(banco.centro, caixa2, '2027-07-17');
      await tela.cancelamentos(seguinte, 9);
      tela.em(naLoja('2027-07-18', '10:00'));
      expect(await tela.volta()).toEqual({ novos: 1, falharam: 0 });
      const { casos, trinta } = await tela.aba(quem.presidente);
      expect(casos.map((x: any) => [x.situacao, x.dia, x.deNovo])).toEqual([['olhar', '2027-07-17', true], ['acompanha', SABADO, false]]);
      expect(trinta).toEqual({ turnos: 2, registros: 13, caixa: 0, voce: 0, acompanhando: 4, olhar: 9 });
      tela.em(naLoja('2027-08-11', '23:00'));
      await tela.volta();
      expect((await tela.caso(quem.presidente, c.id)).situacao).toBe('acompanha');
      tela.em(naLoja('2027-08-12', '00:10'));
      await tela.volta();
      expect(await tela.caso(quem.presidente, c.id)).toMatchObject({ situacao: 'explicado', fica: '10/11' });
      expect((await banco.trilha('caixa_conferido_conversou')).map((t) => t.detalhe)).toEqual([{ resultado: 'acompanha', comTexto: true }]);
    });

    it('explicar tudo de um caso acompanhado encerra o acompanhamento', async () => {
      const c = await umCaso();
      const acompanha = await tela.conversa(quem.presidente, c, 'acompanha');
      const fim = await tela.explicar(quem.presidente, acompanha, acompanha.faltam.map((l: any) => l.id));
      expect(fim).toMatchObject({ situacao: 'explicado', falta: 0, conversa: { resultado: 'explicado', ate: null } });
      expect((await tela.gravados())[0].fechado).toBe(true);
    });

    it('90 dias depois de fechar, fica só a contagem do mês: sem as linhas, sem o turno, sem o dia e sem a conversa', async () => {
      const c = await umCaso();
      await tela.conversa(quem.presidente, c, 'explicado', { texto: 'Foi engano.' });
      tela.em(naLoja('2027-10-09', '09:00'));
      expect(await tela.casos.virarContagem(T)).toBe(0);
      tela.em(naLoja('2027-10-10', '10:01'));
      expect(await tela.casos.virarContagem(T)).toBe(1);
      const [conta] = await tela.gravados();
      expect(conta).toEqual({ id: conta.id, turno: null, tipo: 'cancela', caixa: '', dia: '2027-07-01', iguais: [], linhas: [], conversa: null, versao: 3, total: 4, fechado: true, loja: banco.centro.id });
      expect(conta.id).not.toBe(c.id);
      await recusaDe(tela.caso(quem.presidente, conta.id), 'CASO_NAO_ENCONTRADO');
      expect(await tela.casos.virarContagem(T)).toBe(0);
      // Nem a volta seguinte cria o caso outra vez.
      tela.ligar();
      expect(await tela.volta()).toEqual({ novos: 0, falharam: 0 });
    });
  });

  describe('quem vê', () => {
    const portas = (u: AuthUser, id: string): [string, () => Promise<unknown>][] => {
      const corpo = { id: randomUUID(), versao: 1 };
      const p = tela.porta;
      return [
        ['aba', async () => p.aba(u, onde(u), {})],
        ['um caso', async () => p.um(u, onde(u), id, {})],
        ['explicar', async () => p.explicar(u, onde(u), id, { ...corpo, linhas: [randomUUID()], motivo: 'errado' })],
        ['conversa', async () => p.conversa(u, onde(u), id, { ...corpo, resultado: 'explicado' })],
        ['ajustes', async () => p.lerAjustes(u, {})],
        ['mudar os ajustes', async () => p.mudarAjustes(u, { versao: 1, ligado: false })],
        ['ciência', async () => p.ciencia(u, { versao: 1, documentoId: randomUUID() })],
        ['impacto', async () => p.impacto(u, RELATORIO as any, {})],
      ];
    };

    it('o gerente, a supervisora e a cozinheira são recusados em toda porta, e nada muda', async () => {
      const c = await umCaso();
      const antes = await tela.gravados();
      for (const u of [quem.gerente, quem.gerenteDoNorte, quem.supervisora, quem.cozinheira])
        for (const [nome, abrir] of portas(u, c.id)) expect([nome, (await abrir().then(() => null, (e) => e))?.getStatus?.()]).toEqual([nome, 403]);
      expect(await tela.gravados()).toEqual(antes);
      expect(tela.midia.guardados).toEqual([]);
      expect(await banco.trilha('caixa_')).toEqual([]);
    });

    it('o que o presidente anotou não aparece na auditoria de mais ninguém, e a dele só tem números', async () => {
      const c = await umCaso();
      await tela.conversa(quem.presidente, c, 'explicado', { texto: 'Foi a troca do cardápio.' });
      const [doGerente, dele] = [await banco.auditoria.listar(T, { ehPresidente: false }), await banco.auditoria.listar(T, { ehPresidente: true })];
      // A trilha não se apaga: a dos outros testes também está aqui, com o mesmo relógio parado.
      const meus = (l: { registros: any[] }) => l.registros.filter((r) => r.acao.endsWith('caixa_conferido_conversou') && r.atorId === quem.presidente.colaboradorId);
      expect(meus(doGerente)).toEqual([]);
      expect(meus(dele)).toMatchObject([{ tipo: 'gestao', acao: 'so_presidente_caixa_conferido_conversou', detalhe: { resultado: 'explicado', comTexto: true } }]);
      expect(JSON.stringify(dele)).not.toContain('cardápio');
      // Nem a lista de tipos, que a tela mostra a todos, diz que esta parte existe.
      expect(JSON.stringify(doGerente)).not.toMatch(/caixa_conferido|caixa_caso|conferência do caixa/i);
    });

    it('sem a chave, nenhuma porta existe, nem com o pedido errado, e a rotina não anda', async () => {
      const c = await umCaso();
      delete process.env.CAIXA_CONFERIDO;
      const p = tela.porta;
      const u = quem.presidente;
      const erradas: [string, () => Promise<unknown>][] = [
        ['aba com campo', async () => p.aba(u, null, { x: 1 })],
        ['caso com id torto', async () => p.um(u, null, 'x', {})],
        ['explicar vazio', async () => p.explicar(u, null, 'x', null)],
        ['conversa vazia', async () => p.conversa(u, null, c.id, {})],
        ['ajustes tortos', async () => p.mudarAjustes(u, { ligado: 'sim' })],
        ['ciência vazia', async () => p.ciencia(u, undefined)],
        ['sem arquivo', async () => p.impacto(u, undefined, { x: 1 })],
      ];
      for (const [nome, abrir] of [...portas(u, c.id), ...erradas]) expect([nome, (await abrir().then(() => null, (e) => e))?.getStatus?.()]).toEqual([nome, 404]);
    });

    it('a outra empresa não acha o caso; o seletor de loja mostra só o que é dela', async () => {
      const c = await umCaso();
      const alheia = await banco.usuario(T2, 'Olga Presidente', 'presidente', null);
      expect((await tela.aba(alheia)).casos).toEqual([]);
      await recusaDe(tela.caso(alheia, c.id), 'CASO_NAO_ENCONTRADO');
      await recusaDe(tela.explicar(alheia, c, [c.faltam[0].id]), 'CASO_NAO_ENCONTRADO');
      expect((await tela.aba(quem.presidente, banco.norte.id)).casos).toEqual([]);
      expect((await tela.aba(quem.presidente, banco.centro.id)).casos).toHaveLength(1);
      await recusaDe(tela.caso(quem.presidente, c.id, banco.norte.id), 'CASO_NAO_ENCONTRADO');
    });

    it('o corpo com campo a mais, ou com o valor errado, é recusado antes de gravar', async () => {
      const c = await umCaso();
      const errado = async (o: object, que: 'explicar' | 'conversa' = 'explicar') => (await (que === 'explicar' ? tela.explicar(quem.presidente, c, [c.faltam[0].id], o) : tela.conversa(quem.presidente, c, 'explicado', o)).then(() => null, (e) => e))?.getStatus?.();
      for (const o of [{ quem: 'x' }, { motivo: 'furto' }, { linhas: [] }, { linhas: ['x'] }, { versao: '1' }, { id: 'x' }, { texto: 5 }, { texto: 'a'.repeat(301) }]) expect([o, await errado(o)]).toEqual([o, 400]);
      expect(await errado({ resultado: 'demitir' }, 'conversa')).toBe(400);
      expect((await tela.gravados())[0].versao).toBe(1);
    });

    it('nenhuma resposta, nem a trilha, nem o que fica gravado diz quem estava no turno, o turno ou o motivo digitado', async () => {
      await tela.ligada();
      const tipo = await tela.tipoDeSangria();
      const turno = await sabado();
      const mesa = await tela.venda(turno, '19:00', { itens: ['Entrada'], numero: 50, mesa: 'Mesa 7' });
      const de = await tela.venda(turno, '20:00', { itens: ['Suco', 'Batata'], numero: 51, mesa: 'Aniversário da Célia' });
      await tela.tira(de, 'Suco', turno, '20:10');
      await tela.poe(mesa, 'Suco', turno, '20:12');
      const comPedido = await tela.venda(turno, '20:30', { itens: ['Prato 1'], pedido: { numero: 90 } });
      await tela.chamado(await tela.pedidoDe(comPedido), 'erro', SABADO, '20:40');
      await tela.cancela(comPedido, turno, '20:45');
      await tela.semMotivo(turno, '21:00', { itens: ['Prato 2'], numero: 52 });
      await tela.semMotivo(turno, '21:05', { itens: ['Prato 3'], numero: 53 });
      await tela.venda(turno, '21:07', { itens: ['Prato 3'], numero: 54 });
      await tela.sangria(turno, '22:00', 100);
      await tela.sangria(turno, '22:05', 100, { tipo_sangria_id: tipo });
      await tela.volta();
      const u = quem.presidente;
      const saiu: unknown[] = [await tela.aba(u), await tela.ajustes(u)];
      for (const { id } of (await tela.aba(u)).casos) {
        const c = await tela.caso(u, id);
        const outro = await tela.explicar(u, c, [c.faltam[0].id]);
        saiu.push(c, outro, (await tela.explicar(u, c, [c.faltam[0].id]).then(() => null, (e) => e))?.getResponse(), outro.falta ? await tela.conversa(u, outro, 'acompanha') : null);
      }
      saiu.push(await tela.aba(u), (await banco.trilha('caixa_')).map(({ ator: _presidente, ...t }) => t), (await tela.gravados()).map(({ turno: _turno, ...c }) => c));
      const tudo = JSON.stringify(saiu);
      expect(tudo.length).toBeGreaterThan(5_000);
      const pessoas = await banco.q('select id::text as id, nome from colaborador where tenant_id = $1', [T]);
      const proibido = [
        ...pessoas.flatMap((p) => [p.id, p.nome, String(p.nome).split(' ')[0]]), 'Celia', turno.id, 'Engano da', 'Diária', 'digitou', 'Aniversário', 'Cliente do teste', 'veio errado', '"sessao', '"turno"', '"por_id',
        '"pessoa', 'pin',
      ];
      expect(proibido.filter((x) => tudo.toLowerCase().includes(x.toLowerCase()))).toEqual([]);
    });
  });

  describe('antes de ligar', () => {
    const publicar = async (o: object = {}): Promise<any> => {
      const a = await tela.ajustes(quem.presidente);
      return tela.porta.ciencia(quem.presidente, { id: randomUUID(), versao: a.versao, texto: a.aviso.texto, ...o });
    };
    const guardar = (arquivo: unknown = RELATORIO): Promise<any> => (async () => tela.porta.impacto(quem.presidente, arquivo as any, {}))();
    const mudar = (o: object, versao: number): Promise<any> => (async () => tela.porta.mudarAjustes(quem.presidente, { versao, ...o }))();

    it('nasce desligada e só liga com a ciência inteira e o relatório guardado; desligar nunca pede nada', async () => {
      let a = await tela.ajustes(quem.presidente);
      expect(a).toMatchObject({ ligado: false, aPartirDe: 4, faltam: 2, documentos: [], documentoId: null, ciencia: { pronta: false, titulo: null, confirmaram: 0, de: 0, lojas: [] }, impacto: { pronto: false, nome: null, url: null } });
      expect((await recusaDe(mudar({ ligado: true }, a.versao), 'FALTA_PARA_LIGAR')).details.ajustes).toMatchObject({ faltam: 2, ligado: false });

      a = await publicar();
      expect(a).toMatchObject({ faltam: 2, documentos: [{ titulo: 'A conferência do caixa' }], ciencia: { pronta: false, titulo: 'A conferência do caixa', confirmaram: 0, de: 4, lojas: [{ nome: 'Loja Centro', confirmaram: 0, de: 3 }, { nome: 'Loja Norte', confirmaram: 0, de: 1 }] } });
      const [g, n, s, c] = tela.aEquipe(quem);
      for (const u of [g, n, s]) await tela.leu(u, a.documentoId);
      a = await guardar();
      expect(a).toMatchObject({ faltam: 1, ciencia: { pronta: false, confirmaram: 3 }, impacto: { pronto: true, nome: 'Relatório de impacto.pdf', em: AGORA.toISOString() } });
      await recusaDe(mudar({ ligado: true }, a.versao), 'FALTA_PARA_LIGAR');
      expect((await tela.aba(quem.presidente)).ligar).toMatchObject({ ligado: false, faltam: 1 });

      await tela.leu(c, a.documentoId);
      a = await mudar({ ligado: true }, a.versao);
      expect(a).toMatchObject({ ligado: true, faltam: 0 });
      // Quem entra depois aparece na conta, sem desligar nada.
      await banco.pessoa(T, 'Nova Pessoa', banco.centro);
      a = await tela.ajustes(quem.presidente);
      expect(a).toMatchObject({ ligado: true, faltam: 1, ciencia: { confirmaram: 4, de: 5 } });
      a = await mudar({ ligado: false }, a.versao);
      expect(a.ligado).toBe(false);
      expect((await banco.trilha('caixa_')).map((t) => t.acao)).toEqual(['ciencia', 'impacto', 'ligou', 'desligou'].map((x) => `so_presidente_caixa_conferido_${x}`));
      expect((await banco.trilha('caixa_')).every((t) => t.perfil === 'presidente')).toBe(true);
    });

    it('o ajuste sem ligar; a tela velha volta com o de agora; repetir o que já está não é mudança', async () => {
      const a = await mudar({ aPartirDe: 5 }, 0);
      expect(a).toMatchObject({ aPartirDe: 5, ligado: false });
      expect((await recusaDe(mudar({ aPartirDe: 3 }, 0), 'MUDOU')).details.ajustes).toMatchObject({ aPartirDe: 5, versao: a.versao });
      expect((await mudar({ aPartirDe: 5 }, 0)).versao).toBe(a.versao);
      for (const o of [{ aPartirDe: 2 }, { aPartirDe: 7 }, { ligado: 'sim' }, { outro: 1 }]) expect((await mudar(o, a.versao).then(() => null, (e) => e)).getStatus()).toBe(400);
    });

    it('o documento que já existe serve se vale em todas as lojas; o publicado duas vezes é um só; e as recusas do texto', async () => {
      const [geral, soDaqui, rascunho] = [await tela.documento('Regras da casa'), await tela.documento('Só do Centro', { unidade_id: banco.centro.id }), await tela.documento('Rascunho', { estado: 'rascunho' })];
      const usar = (documentoId: string, versao: number) => (async () => tela.porta.ciencia(quem.presidente, { documentoId, versao }))();
      let a = await tela.ajustes(quem.presidente);
      expect(a.documentos).toEqual([{ id: geral, titulo: 'Regras da casa' }]);
      for (const id of [soDaqui, rascunho, randomUUID()]) await recusaDe(usar(id, a.versao), 'DOCUMENTO_NAO_VALE');
      a = await usar(geral, a.versao);
      expect(a).toMatchObject({ documentoId: geral, ciencia: { titulo: 'Regras da casa' } });

      const id = randomUUID();
      const b = await publicar({ id });
      expect((await publicar({ id })).versao).toBe(b.versao);
      await recusaDe(publicar({ id, texto: `${b.aviso.texto} E mais uma linha.` }), 'PEDIDO_USADO');
      expect(await banco.q(`select count(*)::int as n from documento_controlado where tenant_id = $1 and titulo = 'A conferência do caixa'`, [T])).toEqual([{ n: 1 }]);
      await recusaDe(publicar({ texto: 'Curto.' }), 'TEXTO_CURTO');
      await recusaDe(publicar({ documentoId: geral }), 'ESCOLHA_UM');
      await recusaDe((async () => tela.porta.ciencia(quem.presidente, { versao: b.versao }))(), 'ESCOLHA_UM');
      // O documento que saiu do ar não vale mais: falta escolher outro.
      await banco.q(`update documento_controlado set deleted_at = now() where id = $1`, [id]);
      expect(await tela.ajustes(quem.presidente)).toMatchObject({ faltam: 2, ciencia: { pronta: false, titulo: null, confirmaram: 0, de: 0 } });
    });

    it('o relatório de impacto: só foto ou PDF; sem rede, nada é gravado', async () => {
      await recusaDe(guardar({ ...RELATORIO, buffer: Buffer.from('um texto qualquer') }), 'ARQUIVO_INVALIDO');
      await recusaDe((async () => tela.porta.impacto(quem.presidente, undefined, {}))(), 'SEM_ARQUIVO');
      tela.midia.cai = true;
      await expect(guardar()).rejects.toThrow('sem rede');
      expect((await tela.ajustes(quem.presidente)).impacto.pronto).toBe(false);
      tela.midia.cai = false;
      await guardar();
      expect(tela.midia.guardados).toMatchObject([{ tenantId: T }]);
    });
  });
});
