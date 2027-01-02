import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { abrirABancada, AGORA, anotar, as, lote, produzido, recusado, saldo, servicosDo, URL_PG, type Bancada, type Casa } from '../lixo/lixo.semente.teste-spec';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { HOJE } from '../quanto-preparar/desenho-do-preparo.teste-spec';
import { HORA_SEM_HISTORICO } from './palpite-do-fim-do-dia';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "O QUE SOBROU HOJE?" E A DOAÇÃO, num Postgres de verdade: o palpite, a baixa pela porta do Desperdício, os dois toques, a virada das 6h, o vencido
// que não se doa, e o que aparece (ou não) na nuvem e no computador do Regem na loja.
(URL_PG ? describe : describe.skip)('a sobra do dia e a doação', () => {
  jest.setTimeout(120_000);
  let b: Bancada;
  let s: ReturnType<typeof servicosDo>;
  const NOITE = as(HOJE, '22:30');

  beforeAll(async () => {
    b = await abrirABancada('sobra_do_dia');
    s = servicosDo(b);
  });
  afterEach(() => {
    process.env.QUANTO_PREPARAR = '1';
    delete process.env.EDGE_MODE;
  });
  afterAll(() => b?.fechar());

  async function empresa() {
    const casa = await b.novaEmpresa(['Loja Um', 'Loja Dois']);
    const [um, dois] = casa.lojas;
    const molho = (await casa.preparado('Molho da casa', { unidade: 'kg', custo: 10 })).item;
    const brownie = (await casa.preparado('Brownie', { custo: 4 })).item;
    return { casa, t: casa.t, um, dois, molho, brownie, dono: await casa.pessoa('Dono', 'presidente'), gerente: await casa.pessoa('Gerente da Um', 'gerente', { unidade: um }) };
  }
  const daUm = async (u: AuthUser, loja: string, agora = NOITE) => (await s.sobra.tela(u, loja, agora)).lojas[0];
  const respostas = (t: string) => b.q("select item_id as item, fim, quantidade::float8 as quanto, palpite::float8 as palpite, to_char(dia, 'YYYY-MM-DD') as dia, desperdicio_id as perda from lixo_resposta where tenant_id = $1 order by created_at", [t]);
  const perdas = (t: string) =>
    b.q("select id, item_id as item, quantidade::float8 as quanto, motivo, origem, to_char(data, 'YYYY-MM-DD') as dia, unidade_id as loja, unidade_medida as unidade from desperdicio where tenant_id = $1 and deleted_at is null order by created_at, id", [t]);

  it('o palpite é o que ficou pronto menos o que saiu, o que já foi anotado e o que foi doado', async () => {
    const { casa, t, um, dois, molho, brownie, dono, gerente } = await empresa();
    await produzido(b, casa, um, molho, HOJE, 6);
    await produzido(b, casa, um, brownie, HOJE, 20);
    await produzido(b, casa, dois, molho, HOJE, 9);
    await casa.saiu(um, molho, { [HOJE]: 3.2 }, { hora: '20:00' });
    await casa.saiu(um, brownie, { [HOJE]: 25 }, { hora: '20:00' });
    // 0,8 kg já foi anotado à mão mais cedo: não entra de novo no palpite.
    await s.desperdicio.create(t, { descricao: 'Molho', itemId: molho, quantidade: 0.8, motivo: 'Queda', data: HOJE } as any, um);
    await b.q("update movimento_estoque set created_at = $2 where tenant_id = $1 and motivo = 'desperdicio'", [t, as(HOJE, '19:00').toISOString()]);
    const l = await daUm(gerente, um);
    expect(l).toMatchObject({ loja: um, dia: HOJE, desde: HORA_SEM_HISTORICO, agora: true, respondida: false, nada: false });
    expect(l.itens).toEqual([
      // Saiu mais do que se fez hoje: veio do que já havia. O palpite nunca é negativo.
      { item: brownie, nome: 'Brownie', unidade: 'un', preparado: 20, palpite: 0, resposta: null },
      { item: molho, nome: 'Molho da casa', unidade: 'kg', preparado: 6, palpite: 2, resposta: null },
    ]);
    // O presidente, olhando todas, vê cada loja à parte.
    expect((await s.sobra.tela(dono, null, NOITE)).lojas.map((x) => x.loja).sort()).toEqual([um, dois].sort());
  });

  it('"foi para o lixo" baixa o estoque pela porta do Desperdício, no motivo "Outro" com a origem; dois toques, uma baixa só', async () => {
    const { casa, t, um, molho, gerente } = await empresa();
    await produzido(b, casa, um, molho, HOJE, 6);
    const corpo = { loja: um, dia: HOJE, item: molho, fim: 'lixo', quanto: 1.5 };
    const antes = await saldo(b, t, molho);
    const r = await Promise.all([s.sobra.responder(gerente, um, corpo, NOITE), s.sobra.responder(gerente, um, corpo, NOITE)]);
    expect(r.map((x) => x.repetida).sort()).toEqual([false, true]);
    expect(await perdas(t)).toEqual([expect.objectContaining({ item: molho, quanto: 1.5, motivo: 'Outro', origem: 'sobra_do_dia', dia: HOJE, loja: um, unidade: 'kg' })]);
    expect(await saldo(b, t, molho)).toBeCloseTo(antes - 1.5, 6);
    const [dita] = await respostas(t);
    expect(dita).toMatchObject({ item: molho, fim: 'lixo', quanto: 1.5, palpite: 6, dia: HOJE, perda: (await perdas(t))[0].id });
    // A mesma lista de Estoque › Desperdício mostra a linha, e diz de onde veio.
    const [daLista] = await s.desperdicio.findAll(gerente, um);
    expect(daLista).toMatchObject({ itemId: molho, motivo: 'Outro', origem: 'sobra_do_dia' });
    // O que já virou baixa não volta pela pergunta: quem quer anotar mais usa o registro de sempre.
    for (const outro of [{ ...corpo, quanto: 2 }, { loja: um, dia: HOJE, item: molho, fim: 'nada' }, { ...corpo, fim: 'guardado' }])
      expect(await recusado(s.sobra.responder(gerente, um, outro, NOITE))).toMatchObject({ status: 409, code: 'JA_ANOTADO', details: { fim: 'lixo', quanto: 1.5 } });
    expect(await perdas(t)).toHaveLength(1);
    expect((await daUm(gerente, um)).itens[0]).toMatchObject({ resposta: { fim: 'lixo', quanto: 1.5 } });
  });

  it('"guardei" e "não sobrou" só ficam anotados, e mudam de resposta; "não sobrou nada" também é um registro', async () => {
    const { casa, t, um, molho, brownie, gerente } = await empresa();
    await produzido(b, casa, um, molho, HOJE, 6);
    await produzido(b, casa, um, brownie, HOJE, 20);
    await s.sobra.responder(gerente, um, { loja: um, dia: HOJE, item: molho, fim: 'guardado', quanto: 2 }, NOITE);
    expect(await s.sobra.responder(gerente, um, { loja: um, dia: HOJE, item: molho, fim: 'guardado', quanto: 2 }, NOITE)).toEqual({ fim: 'guardado', quanto: 2, repetida: true });
    expect(await s.sobra.responder(gerente, um, { loja: um, dia: HOJE, item: molho, fim: 'nada' }, NOITE)).toEqual({ fim: 'nada', quanto: null, repetida: false });
    expect([await perdas(t), (await respostas(t)).map((r) => [r.item, r.fim, r.quanto])]).toEqual([[], [[molho, 'nada', null]]]);
    expect((await daUm(gerente, um)).respondida).toBe(false);
    await Promise.all([s.sobra.nadaSobrou(gerente, um, { loja: um, dia: HOJE }, NOITE), s.sobra.nadaSobrou(gerente, um, { loja: um, dia: HOJE }, NOITE)]);
    expect((await respostas(t)).map((r) => [r.item, r.fim])).toEqual([[molho, 'nada'], [null, 'nada']]);
    expect(await daUm(gerente, um)).toMatchObject({ respondida: true, nada: true });
    expect(await saldo(b, t, molho)).toBe(6);
  });

  it('a madrugada ainda é a noite de ontem, até as 6h; a tela de ontem, depois disso, é recusada', async () => {
    const { casa, t, um, molho, gerente } = await empresa();
    const amanha = somarDias(HOJE, 1);
    await produzido(b, casa, um, molho, HOJE, 6);
    // Uma fornada às 02h, com o dia do banco já virado, é da mesma noite.
    await produzido(b, casa, um, molho, amanha, 1, '02:00');
    const madrugada = await daUm(gerente, um, as(amanha, '05:59'));
    expect([madrugada.dia, madrugada.agora, madrugada.itens[0].preparado]).toEqual([HOJE, true, 7]);
    await s.sobra.responder(gerente, um, { loja: um, dia: HOJE, item: molho, fim: 'lixo', quanto: 1 }, as(amanha, '01:30'));
    expect((await perdas(t))[0].dia).toBe(HOJE);
    const manha = as(amanha, '06:00');
    expect((await daUm(gerente, um, manha)).dia).toBe(amanha);
    expect(await recusado(s.sobra.nadaSobrou(gerente, um, { loja: um, dia: HOJE }, manha))).toMatchObject({ status: 409, code: 'O_DIA_VIROU', details: { dia: amanha } });
  });

  it('a hora de perguntar sai das últimas noites da loja', async () => {
    const { casa, um, molho, gerente } = await empresa();
    await produzido(b, casa, um, molho, HOJE, 6);
    // As vendas do teste são ao meio-dia: uma hora antes seria cedo demais, e vale o mais cedo que a tela pergunta.
    await casa.pedidos(um, Object.fromEntries(Array.from({ length: 10 }, (_, k) => [somarDias(HOJE, -(k + 1)), 3])));
    expect(await daUm(gerente, um, as(HOJE, '13:59'))).toMatchObject({ desde: '14:00', agora: false });
    expect(await daUm(gerente, um, as(HOJE, '14:00'))).toMatchObject({ agora: true });
  });

  it('recusa o que não é da pessoa, e o campo que não conhece, sem gravar', async () => {
    const { casa, t, um, dois, molho, gerente } = await empresa();
    await produzido(b, casa, dois, molho, HOJE, 6);
    const corpo = { loja: um, dia: HOJE, item: molho, fim: 'lixo', quanto: 1 };
    for (const [c, code] of [
      [{ ...corpo, loja: dois }, 'LOJA_NAO_ENCONTRADA'], [{ ...corpo, item: randomUUID() }, 'ITEM_NAO_ENCONTRADO'], [{ ...corpo, quem: 'Fulana' }, 'CORPO_INVALIDO'], [{ ...corpo, quanto: 0 }, 'CORPO_INVALIDO'],
      [{ ...corpo, quanto: -1 }, 'CORPO_INVALIDO'], [{ ...corpo, fim: 'nada' }, 'CORPO_INVALIDO'], [{ ...corpo, fim: 'guardado', foto: 'x' }, 'CORPO_INVALIDO'],
    ] as const)
      expect(await recusado(s.sobra.responder(gerente, um, c, NOITE))).toMatchObject({ code });
    expect([await perdas(t), await respostas(t)]).toEqual([[], []]);
  });

  describe('a doação', () => {
    const doar = (loja: string, item: string, o: Record<string, unknown> = {}) => ({ chave: randomUUID(), loja, item, quanto: 2, quemLevou: 'Banco de alimentos', naValidade: true, naTemperatura: true, ...o });
    const doacoes = (t: string) => b.q("select item_nome, lote_id as lote, quantidade::float8 as quanto, quem_levou, to_char(dia, 'YYYY-MM-DD') as dia, custo_unitario::float8 as custo from doacao_alimento where tenant_id = $1 order by created_at", [t]);

    async function comLotes() {
      const e = await empresa();
      const frango = await e.casa.insumo('Filé de frango', 20);
      const [bom, vencido] = [await lote(b, e.casa, e.um, frango, 5, somarDias(HOJE, 1), { codigo: 'L-118' }), await lote(b, e.casa, e.um, frango, 3, somarDias(HOJE, -1))];
      return { ...e, frango, bom, vencido };
    }

    it('baixa o estoque e o lote por um movimento dela, fora da conta do desperdício, com quem levou', async () => {
      const { casa, t, um, frango, bom, dono, gerente } = await comLotes();
      expect(await s.doacao.lotes(gerente, um, { loja: um, item: frango }, AGORA)).toMatchObject({ lotes: [{ lote: bom, codigo: 'L-118', validade: somarDias(HOJE, 1), resta: 5 }], vencido: 3 });
      const corpo = doar(um, frango, { lote: bom });
      s.baixas.length = 0;
      const r = await Promise.all([s.doacao.registrar(gerente, um, corpo, AGORA), s.doacao.registrar(gerente, um, corpo, AGORA)]);
      expect([r[0].id === r[1].id, r.map((x) => x.repetida).sort()]).toEqual([true, [false, true]]);
      expect(await doacoes(t)).toEqual([{ item_nome: 'Filé de frango', lote: bom, quanto: 2, quem_levou: 'Banco de alimentos', dia: HOJE, custo: 20 }]);
      expect(await b.q('select motivo, ref_tipo, tipo, quantidade::float8 as quanto from movimento_estoque where tenant_id = $1 and ref_tipo = $2', [t, 'doacao'])).toEqual([{ motivo: 'doacao', ref_tipo: 'doacao', tipo: 'saida', quanto: 2 }]);
      expect([await saldo(b, t, frango), await perdas(t), s.baixas]).toEqual([6, [], [{ tenantId: t }]]);
      expect((await s.doacao.lotes(gerente, um, { loja: um, item: frango }, AGORA)).lotes[0].resta).toBe(3);
      const [trilha] = await b.trilha(t, 'doou_alimento');
      // Quem levou fica só na doação: a trilha não guarda o nome de ninguém de fora.
      expect([trilha.actor_id, JSON.stringify(trilha.detalhe).includes('Banco')]).toEqual([gerente.colaboradorId, false]);
      const comValores = await casa.pessoa('Gerente que vê os valores', 'gerente', { unidade: um, valores: true });
      for (const quem of [dono, comValores]) expect((await s.doacao.listar(quem, um, AGORA)).doacoes).toEqual([expect.objectContaining({ nome: 'Filé de frango', quanto: 2, quemLevou: 'Banco de alimentos', centavos: 4000, loja: um, lojaNome: 'Loja Um' })]);
      // Sem "Ver valores em R$", a resposta nem traz os reais.
      expect((await s.doacao.listar(gerente, um, AGORA)).doacoes[0].centavos).toBeNull();
      // A mesma gaveta com outros dados não é a mesma doação.
      expect(await recusado(s.doacao.registrar(gerente, um, { ...corpo, quanto: 1 }, AGORA))).toMatchObject({ status: 409, code: 'JA_REGISTRADA' });
    });

    it('o vencido não se doa, nem quando a pessoa marca que está dentro da validade', async () => {
      const { t, um, frango, bom, vencido, gerente } = await comLotes();
      expect(await recusado(s.doacao.registrar(gerente, um, doar(um, frango, { lote: vencido }), AGORA))).toMatchObject({ status: 400, code: 'VENCIDO' });
      expect(await recusado(s.doacao.registrar(gerente, um, doar(um, frango), AGORA))).toMatchObject({ code: 'ESCOLHA_O_LOTE' });
      expect(await recusado(s.doacao.registrar(gerente, um, doar(um, frango, { lote: bom, quanto: 5.5 }), AGORA))).toMatchObject({ status: 409, code: 'PASSA_DO_LOTE', details: { resta: 5 } });
      for (const falta of ['naValidade', 'naTemperatura']) expect(await recusado(s.doacao.registrar(gerente, um, doar(um, frango, { lote: bom, [falta]: false }), AGORA))).toMatchObject({ code: 'CORPO_INVALIDO' });
      // À meia-noite do dia seguinte ao da validade, o bom também venceu: o dia é o do calendário, mesmo com a loja ainda aberta.
      const virou = as(somarDias(HOJE, 2), '00:30');
      expect(await recusado(s.doacao.registrar(gerente, um, doar(um, frango, { lote: bom }), virou))).toMatchObject({ code: 'VENCIDO' });
      expect(await recusado(s.doacao.registrar(gerente, um, doar(um, frango, { quanto: 1 }), virou))).toMatchObject({ code: 'VENCIDO' });
      expect(await doacoes(t)).toEqual([]);
      // No próprio dia da validade, ainda serve.
      expect((await s.doacao.registrar(gerente, um, doar(um, frango, { lote: bom }), as(somarDias(HOJE, 1), '23:00'))).repetida).toBe(false);
    });

    it('duas doações do mesmo lote ao mesmo tempo não passam do que ele tem', async () => {
      const { t, um, frango, bom, gerente } = await comLotes();
      const feitas = await Promise.allSettled([1, 2].map(() => s.doacao.registrar(gerente, um, doar(um, frango, { lote: bom, quanto: 3 }), AGORA)));
      expect(feitas.map((f) => f.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect((await doacoes(t)).map((d) => d.quanto)).toEqual([3]);
    });

    it('o que foi doado hoje sai do palpite do fim do dia', async () => {
      const { casa, t, um, molho, gerente } = await empresa();
      await produzido(b, casa, um, molho, HOJE, 6);
      await s.doacao.registrar(gerente, um, doar(um, molho, { quanto: 4 }), AGORA);
      await b.q('update doacao_alimento set created_at = $2 where tenant_id = $1', [t, as(HOJE, '21:00').toISOString()]);
      await b.q("update movimento_estoque set created_at = $2 where tenant_id = $1 and ref_tipo = 'doacao'", [t, as(HOJE, '21:00').toISOString()]);
      expect((await daUm(gerente, um)).itens[0]).toMatchObject({ preparado: 6, palpite: 2 });
    });
  });

  describe('onde aparece', () => {
    const ajustar = (casa: Casa, o: Record<string, unknown>) => b.q(
      `insert into lixo_ajuste (id, tenant_id, perguntar, dias_antes, doar, na_loja) values ($1::uuid, $1::uuid, $2, 2, $3, $4)
       on conflict (id) do update set perguntar = excluded.perguntar, doar = excluded.doar, na_loja = excluded.na_loja`,
      [casa.t, o.perguntar ?? true, o.doar ?? true, o.naLoja ?? false],
    );
    const nada = { existe: false, perguntar: false, doar: false, lojas: [] };

    it('na nuvem sem a chave, e na loja sem o ajuste, nada existe e nada se grava', async () => {
      const { casa, t, um, molho, gerente } = await empresa();
      await produzido(b, casa, um, molho, HOJE, 6);
      const fechado = async () => {
        expect(await s.sobra.tela(gerente, um, NOITE)).toEqual(nada);
        expect(await s.doacao.listar(gerente, um, NOITE)).toMatchObject({ existe: false, doacoes: [] });
        for (const p of [
          () => s.sobra.responder(gerente, um, { loja: um, dia: HOJE, item: molho, fim: 'lixo', quanto: 1 }, NOITE), () => s.sobra.nadaSobrou(gerente, um, { loja: um, dia: HOJE }, NOITE),
          () => s.doacao.registrar(gerente, um, { chave: randomUUID(), loja: um, item: molho, quanto: 1, quemLevou: 'Entidade', naValidade: true, naTemperatura: true }, NOITE),
          () => s.doacao.lotes(gerente, um, { loja: um, item: molho }, NOITE),
        ])
          expect(await recusado(p())).toMatchObject({ status: 404, code: 'NAO_EXISTE' });
      };
      delete process.env.QUANTO_PREPARAR;
      // O ajuste da loja não abre nada na nuvem.
      await ajustar(casa, { naLoja: true });
      await fechado();
      // No computador do Regem na loja, a chave da nuvem não vale: só o ajuste que desceu.
      process.env.QUANTO_PREPARAR = '1';
      process.env.EDGE_MODE = 'true';
      await ajustar(casa, { naLoja: false });
      await fechado();
      expect([await perdas(t), await respostas(t)]).toEqual([[], []]);
    });

    it('na loja com o ajuste ligado, a pergunta e a doação funcionam sem a chave da nuvem', async () => {
      const { casa, t, um, molho, gerente } = await empresa();
      await produzido(b, casa, um, molho, HOJE, 6);
      await ajustar(casa, { naLoja: true });
      delete process.env.QUANTO_PREPARAR;
      process.env.EDGE_MODE = 'true';
      expect(await s.sobra.tela(gerente, um, NOITE)).toMatchObject({ existe: true, perguntar: true, doar: true, lojas: [{ loja: um, itens: [{ item: molho, palpite: 6 }] }] });
      await s.sobra.responder(gerente, um, { loja: um, dia: HOJE, item: molho, fim: 'lixo', quanto: 1 }, NOITE);
      await s.doacao.registrar(gerente, um, { chave: randomUUID(), loja: um, item: molho, quanto: 1, quemLevou: 'Entidade', naValidade: true, naTemperatura: true }, NOITE);
      expect([(await perdas(t)).length, await saldo(b, t, molho)]).toEqual([1, 4]);
    });

    it('cada ajuste desliga só a parte dele', async () => {
      const { casa, um, molho, gerente } = await empresa();
      await produzido(b, casa, um, molho, HOJE, 6);
      await ajustar(casa, { perguntar: false });
      expect(await s.sobra.tela(gerente, um, NOITE)).toEqual({ existe: true, perguntar: false, doar: true, lojas: [] });
      await ajustar(casa, { doar: false });
      expect(await s.sobra.tela(gerente, um, NOITE)).toMatchObject({ perguntar: true, doar: false, lojas: [{ loja: um }] });
      // Com a doação desligada, a lista das que já foram continua: é o registro da loja.
      expect(await s.doacao.listar(gerente, um, NOITE)).toMatchObject({ existe: true });
    });
  });

  it('as anotações que já existiam continuam como eram: sem origem, no motivo que a pessoa escolheu', async () => {
    const { casa, t, um, molho } = await empresa();
    await anotar(b, casa, um, HOJE, { item: molho, quanto: 1, motivo: 'Outro' });
    await s.desperdicio.create(t, { descricao: 'Molho', itemId: molho, quantidade: 1, motivo: 'Outro', data: HOJE } as any, um);
    expect((await perdas(t)).map((p) => [p.motivo, p.origem])).toEqual([['Outro', null], ['Outro', null]]);
  });
});
