import { MOTIVO_FORA_DE_VENDA } from '../../common/fora-de-venda';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { HOJE } from './desenho-do-preparo.teste-spec';
import { PreparoRotina } from './preparo.rotina';
import { abrirABancada, AGORA, as, inserir, inserirVarias, servicosDo, URL_PG, type Bancada, type Casa } from './preparo.semente.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A VOLTA DE 10 EM 10 MINUTOS: guarda a previsão do dia sem ninguém abrir a tela, uma vez só, na hora de cada empresa; e anota o que acabou antes
// de fechar, para o dia fraco por falta não ensinar a loja a fazer menos.
(URL_PG ? describe : describe.skip)('a rotina do quanto preparar', () => {
  jest.setTimeout(180_000);
  let b: Bancada;
  let s: ReturnType<typeof servicosDo>;
  const todoDia = (q: number, n = 70): Record<string, number> => Object.fromEntries(Array.from({ length: n }, (_, k) => [somarDias(HOJE, -(k + 1)), q]));

  beforeAll(async () => {
    b = await abrirABancada('preparo_rotina');
    s = servicosDo(b);
  });
  afterAll(() => b?.fechar());
  // Uma loja que quebra só vai para o log: aqui, a que ninguém mandou quebrar reprova.
  let erros: jest.SpyInstance;
  beforeEach(() => (erros = jest.spyOn((s.rotina as any).log, 'error').mockImplementation(() => undefined)));
  afterEach(() => {
    const vistos = erros.mock.calls.map(String);
    erros.mockRestore();
    expect(vistos).toEqual([]);
  });

  async function empresa(lojas = ['Loja Um', 'Loja Dois']) {
    const casa = await b.novaEmpresa(lojas);
    const [um] = casa.lojas;
    await casa.pedidos(um, todoDia(5));
    const burger = await casa.preparado('Hambúrguer');
    await casa.saiu(um, burger.item, todoDia(100));
    const volta = (hora: string, dia = HOJE) => s.rotina.volta(as(dia, hora), casa.t);
    return { casa, t: casa.t, um, burger, volta };
  }
  const previsoes = (t: string) => b.q(`select unidade_id as loja, to_char(dia, 'YYYY-MM-DD') as dia, previsto::float8 as previsto from preparo_previsao where tenant_id = $1 order by dia, unidade_id`, [t]);
  const acabou = (t: string) => b.q(`select item_id as item, to_char(dia, 'YYYY-MM-DD') as dia, hora, origem from preparo_dia where tenant_id = $1 and tipo = 'acabou' order by dia, hora`, [t]);

  describe('a previsão do dia', () => {
    it('sai na hora em que a lista fica pronta, uma vez só, e no dia seguinte de novo', async () => {
      const { t, um, volta } = await empresa();
      expect(await volta('13:50')).toEqual({ lojas: 2, previu: 0, acabou: 0 });
      expect(await previsoes(t)).toEqual([]);
      expect((await volta('14:00')).previu).toBe(1);
      expect(await previsoes(t)).toEqual([{ loja: um, dia: HOJE, previsto: 100 }]);
      expect((await volta('14:10')).previu).toBe(0);
      const amanha = somarDias(HOJE, 1);
      // À 1h da manhã o dia ainda é o de ontem.
      expect((await volta('01:00', amanha)).previu).toBe(0);
      expect((await volta('14:00', amanha)).previu).toBe(1);
      expect((await previsoes(t)).map((p) => p.dia)).toEqual([HOJE, amanha]);
    });

    it('segue a hora que o presidente escolheu, e a volta que perdeu a hora grava na seguinte', async () => {
      const { casa, t, volta } = await empresa();
      await s.ajustes.salvar(await casa.pessoa('Dono', 'presidente'), { prontaAs: '16:00' });
      expect((await volta('15:50')).previu).toBe(0);
      expect((await volta('21:30')).previu).toBe(1);
      expect(await previsoes(t)).toHaveLength(1);
    });

    it('sem conta para guardar, olha uma vez no dia: a loja que não abre e a de item novo não refazem a conta a cada volta', async () => {
      const { casa, t, um, volta } = await empresa(['A única']);
      const vezes = jest.spyOn(s.contas, 'preverODia');
      try {
        await inserir(b.q, 'horario_especial', { tenant_id: t, unidade_id: um, data: HOJE, nome: 'Obra', funcionamento: 'fechada' });
        for (const hora of ['14:00', '14:10', '14:20']) expect((await volta(hora)).previu).toBe(0);
        expect(vezes).toHaveBeenCalledTimes(1);
        expect(await previsoes(t)).toEqual([]);
        // A que não prepara nada nem entra na volta.
        const semNada = await b.novaEmpresa(['Só revende']);
        await semNada.insumo('Refrigerante', 3);
        expect((await s.rotina.volta(AGORA, semNada.t)).lojas).toBe(0);
        expect(casa.lojas).toHaveLength(1);
      } finally {
        vezes.mockRestore();
        await b.q('delete from horario_especial where tenant_id = $1', [t]);
      }
    });

    it('a loja que falha não para a volta das outras, e a próxima tenta de novo', async () => {
      const { casa, t, volta } = await empresa();
      const [, dois] = casa.lojas;
      await casa.pedidos(dois, todoDia(5));
      const molho = await casa.preparado('Molho', { unidade: 'kg' });
      await casa.saiu(dois, molho.item, todoDia(10));
      const deVerdade = s.contas.preverODia.bind(s.contas);
      const quebra = jest.spyOn(s.contas, 'preverODia').mockImplementation((tenant, loja, agora) => (loja.id === dois ? Promise.reject(new Error('caiu')) : deVerdade(tenant, loja, agora)));
      try {
        expect((await volta('14:00')).previu).toBe(1);
        expect(erros).toHaveBeenCalledTimes(1);
        erros.mockClear();
      } finally {
        quebra.mockRestore();
      }
      expect((await volta('14:10')).previu).toBe(1);
      expect(new Set((await previsoes(t)).map((p) => p.loja))).toEqual(new Set(casa.lojas));
    });

    it('a previsão de mais de 400 dias sai; as outras ficam', async () => {
      const { t, um, burger, volta } = await empresa();
      const velha = (dias: number) => ({ tenant_id: t, unidade_id: um, item_id: burger.item, dia: somarDias(HOJE, -dias), versao: 1, unidade: 'un', dias: 8, media: 1, previsto: 1, folga: 5 });
      await inserirVarias(b.q, 'preparo_previsao', [390, 460].map(velha));
      expect(await previsoes(t)).toHaveLength(2);
      await volta('14:00');
      expect((await previsoes(t)).map((p) => p.dia)).toEqual([somarDias(HOJE, -390), HOJE]);
    });
  });

  describe('o que acabou antes de fechar', () => {
    /** O produto que leva o item, pausado pelo estoque nesta hora. */
    async function pausadoPeloEstoque(casa: Casa, loja: string, produto: string, hora: string, o: { motivo?: string; dia?: string; pausado?: boolean } = {}) {
      await b.q('delete from produto_pausa_estoque where tenant_id = $1 and produto_id = $2 and unidade_id = $3', [casa.t, produto, loja]);
      return inserir(b.q, 'produto_pausa_estoque', {
        tenant_id: casa.t, produto_id: produto, unidade_id: loja, pausado: o.pausado ?? true, motivo: o.motivo ?? 'Estoque do insumo esgotado', updated_at: as(o.dia ?? HOJE, hora).toISOString(),
      });
    }
    async function comPrato() {
      const e = await empresa();
      const { casa, um, burger } = e;
      const pao = await casa.insumo('Pão', 1);
      const ficha = await casa.ficha('Lanche', [{ nome: 'hambúrguer', item: burger.item, quantidade: 1 }, { nome: 'pão', item: pao, quantidade: 1 }]);
      const lanche = await casa.prato({ nome: 'Lanche', ficha, venda: 30 });
      await casa.conta(um, burger.item, 60);
      return { ...e, lanche, pao };
    }
    const vendeHoje = (casa: Casa, loja: string, item: string, q: number, hora: string) => casa.saiu(loja, item, { [HOJE]: q }, { hora });

    it('o item zerado, com o produto dele pausado pelo estoque: anota a hora, uma vez, e o dia passa a contar o que faltou', async () => {
      const { casa, t, um, burger, lanche, volta } = await comPrato();
      await vendeHoje(casa, um, burger.item, 60, '21:35');
      await pausadoPeloEstoque(casa, um, lanche, '21:36');
      expect((await volta('21:40')).acabou).toBe(1);
      expect(await acabou(t)).toEqual([{ item: burger.item, dia: HOJE, hora: '21:36', origem: 'estoque' }]);
      expect((await volta('21:50')).acabou).toBe(0);
      const amanha = await s.contas.daLoja(t, { id: um, nome: '', fuso: null, sozinha: false }, as(somarDias(HOJE, 7), '14:00'));
      expect(amanha.itens[0].parecidos.find((p) => p.dia === HOJE)).toMatchObject({ saiu: 60, acabouAs: '21:36' });
    });

    it('não anota: outro insumo é que acabou, o item que nunca teve entrada, o tirado de venda por segurança e a pausa de ontem', async () => {
      const { casa, t, um, burger, lanche, volta } = await comPrato();
      await vendeHoje(casa, um, burger.item, 20, '20:00');
      await pausadoPeloEstoque(casa, um, lanche, '21:00');
      expect((await volta('21:10')).acabou).toBe(0);
      await vendeHoje(casa, um, burger.item, 40, '21:15');
      await pausadoPeloEstoque(casa, um, lanche, '21:20', { motivo: MOTIVO_FORA_DE_VENDA });
      expect((await volta('21:25')).acabou).toBe(0);
      await pausadoPeloEstoque(casa, um, lanche, '23:00', { dia: somarDias(HOJE, -1) });
      expect((await volta('21:30')).acabou).toBe(0);
      const semEntrada = await casa.preparado('Molho', { unidade: 'kg' });
      const ficha = await casa.ficha('Pote', [{ nome: 'molho', item: semEntrada.item, quantidade: 1 }]);
      const pote = await casa.prato({ nome: 'Pote', ficha, venda: 5 });
      await vendeHoje(casa, um, semEntrada.item, 3, '20:00');
      await pausadoPeloEstoque(casa, um, pote, '20:10');
      expect((await volta('21:40')).acabou).toBe(0);
      expect(await acabou(t)).toEqual([]);
    });

    it('voltou a ter: só deixa de estar anotado se vendeu depois; o que se fez com a loja fechando é para amanhã', async () => {
      const { casa, t, um, burger, lanche, volta } = await comPrato();
      await vendeHoje(casa, um, burger.item, 60, '20:00');
      await pausadoPeloEstoque(casa, um, lanche, '20:01');
      await volta('20:10');
      // A cozinha fez mais, e o estoque religou o produto.
      await inserir(b.q, 'movimento_estoque', { tenant_id: t, unidade_id: um, item_id: burger.item, tipo: 'entrada', quantidade: 30, motivo: 'producao', ref_tipo: 'producao', data: HOJE });
      await pausadoPeloEstoque(casa, um, lanche, '20:40', { pausado: false });
      await volta('20:50');
      expect(await acabou(t)).toHaveLength(1);
      await vendeHoje(casa, um, burger.item, 5, '21:30');
      await volta('21:40');
      expect(await acabou(t)).toEqual([]);
    });

    it('o que a pessoa contou vence: a rotina não troca a hora dela, nem a tira', async () => {
      const { casa, t, um, burger, lanche, volta } = await comPrato();
      const gerente = await casa.pessoa('Gerente', 'gerente', { unidade: um });
      await s.dito.anotar(gerente, um, { loja: um, dia: HOJE, tipo: 'acabou', item: burger.item, hora: '20:30' }, as(HOJE, '21:00'));
      await vendeHoje(casa, um, burger.item, 60, '21:35');
      await pausadoPeloEstoque(casa, um, lanche, '21:36');
      expect((await volta('21:40')).acabou).toBe(0);
      await pausadoPeloEstoque(casa, um, lanche, '21:50', { pausado: false });
      await vendeHoje(casa, um, burger.item, 5, '22:30');
      await volta('22:40');
      expect(await acabou(t)).toEqual([{ item: burger.item, dia: HOJE, hora: '20:30', origem: 'pessoa' }]);
    });

    it('a pausa à mão do próprio produto vale na empresa de uma loja; com duas, não se sabe em qual acabou', async () => {
      for (const [lojas, vale] of [[['A única'], true], [['Loja Um', 'Loja Dois'], false]] as const) {
        const { casa, t, um, volta } = await empresa([...lojas]);
        const torta = await casa.preparado('Torta');
        await casa.saiu(um, torta.item, todoDia(8));
        const [fatia, lanche] = [await casa.prato({ nome: 'Torta', ficha: torta.ficha, venda: 12 }), await casa.prato({ nome: 'Lanche', ficha: await casa.ficha('Lanche', [{ nome: 'pão', custo: 1 }]), venda: 30 })];
        const naTrilha = (acao: string, produto: string, hora: string, canal = 'regem') =>
          b.q(`insert into audit_log (id, tenant_id, tipo, acao, entidade_tipo, entidade_id, detalhe, created_at) values (gen_random_uuid(), $1, 'cadastro', $2, 'produto', $3, $4, $5)`, [
            t, acao, produto, JSON.stringify({ canal }), as(HOJE, hora).toISOString(),
          ]);
        await naTrilha('pausou_produto_no_canal', fatia, '20:15', 'ifood');
        await naTrilha('pausou_produto_no_canal', lanche, '20:15');
        expect((await volta('20:20')).acabou).toBe(0);
        await naTrilha('pausou_produto_no_canal', fatia, '20:30');
        expect((await volta('20:40')).acabou).toBe(vale ? 1 : 0);
        expect(await acabou(t)).toEqual(vale ? [{ item: torta.item, dia: HOJE, hora: '20:30', origem: 'pausa' }] : []);
        // Religado para amanhã, a noite continua tendo acabado cedo.
        await naTrilha('reativou_produto_no_canal', fatia, '23:50');
        await volta('23:59');
        expect(await acabou(t)).toHaveLength(vale ? 1 : 0);
      }
    });
  });

  it('desligada, não lê o banco; e a tabela que ainda não existe não vira erro', async () => {
    const contas = { preverODia: jest.fn() } as any;
    const execute = jest.fn().mockRejectedValue(Object.assign(new Error('relation "preparo_ajuste" does not exist'), { code: '42P01' }));
    const rotina = new PreparoRotina({ execute } as any, contas);
    const log = jest.spyOn((rotina as any).log, 'error').mockImplementation(() => undefined);
    await rotina.rodar();
    expect([execute.mock.calls.length, log.mock.calls.length]).toEqual([1, 0]);
    delete process.env.QUANTO_PREPARAR;
    try {
      await rotina.rodar();
      expect(execute).toHaveBeenCalledTimes(1);
    } finally {
      process.env.QUANTO_PREPARAR = '1';
      log.mockRestore();
    }
  });
});
