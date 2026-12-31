import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { pelaRota } from '../../common/pela-rota.teste-spec';
import { ModuloService } from '../modulo/modulo.service';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { HOJE } from './desenho-do-preparo.teste-spec';
import { VERSAO_DA_CONTA } from './dias-parecidos';
import { abrirABancada, AGORA, inserir, inserirVarias, recusado, servicosDo, URL_PG, type Bancada, type Casa } from './preparo.semente.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ABRIR AS ORDENS PELA LISTA: quem abre é uma pessoa, só o que a lista oferece sai com um toque, dois toques (ou duas pessoas) dão uma ordem só,
// e a lista velha volta com a de agora sem abrir nada.
(URL_PG ? describe : describe.skip)('abrir as ordens do preparo de hoje', () => {
  jest.setTimeout(180_000);
  let b: Bancada;
  let s: ReturnType<typeof servicosDo>;

  beforeAll(async () => {
    b = await abrirABancada('preparo_ordens');
    s = servicosDo(b);
  });
  afterAll(() => b?.fechar());

  /**
   * Um item em que a conta ganha de repetir a semana passada: a semana boa e a fraca se alternam, e a média fica no meio. Já provou ao vivo, a
   * não ser que `provado` diga que não. Hoje deve sair o `nivel`, com 10% de folga.
   */
  async function item(casa: Casa, loja: string, nome: string, { nivel = 100, rende = 5, unidade = 'un', provado = true, cresce = false, rendeEm = unidade } = {}) {
    const i = await casa.preparado(nome, { unidade, rende, rendeEm });
    const dias = Array.from({ length: 70 }, (_, k) => k + 1);
    const semana = (k: number) => Math.floor((k - 1) / 7);
    await casa.saiu(loja, i.item, Object.fromEntries(dias.map((k) => [somarDias(HOJE, -k), cresce ? nivel * 0.9 ** semana(k) : nivel * (semana(k) % 2 ? 1.1 : 0.9)])));
    if (provado)
      await inserirVarias(b.q, 'preparo_previsao', dias.slice(0, 20).map((k) => ({
        tenant_id: casa.t, unidade_id: loja, item_id: i.item, dia: somarDias(HOJE, -k), versao: VERSAO_DA_CONTA, unidade, dias: 8, media: nivel, previsto: nivel, folga: 10,
      })));
    return i;
  }
  const pronto = (casa: Casa, loja: string, itemId: string, ate: string) => inserirVarias(b.q, 'preparo_item', [{ tenant_id: casa.t, unidade_id: loja, item_id: itemId, pronto_ate: ate }]);
  async function empresa() {
    const casa = await b.novaEmpresa(['Loja Um', 'Loja Dois']);
    const [um, dois] = casa.lojas;
    for (const l of casa.lojas) await casa.pedidos(l, Object.fromEntries(Array.from({ length: 70 }, (_, k) => [somarDias(HOJE, -(k + 1)), 5])));
    const dono = await casa.pessoa('Dono', 'presidente');
    const gerente = await casa.pessoa('Gerente da Um', 'gerente', { unidade: um });
    const daUm = await item(casa, um, 'Hambúrguer');
    const daDois = await item(casa, dois, 'Molho', { unidade: 'kg', nivel: 10, rende: 0.5 });
    return { casa, t: casa.t, um, dois, dono, gerente, daUm, daDois };
  }
  const ordens = (t: string) =>
    b.q(
      `select unidade_id as loja, ficha_id as ficha, item_saida_id as item, quantidade_planejada::float8 as quantidade, unidade, to_char(data_producao, 'YYYY-MM-DD') as dia, status, origem, obs,
              to_char(hora_inicio, 'HH24:MI') as comeca, to_char(hora_fim, 'HH24:MI') as pronto, criado_por_id as quem
         from ordem_producao where tenant_id = $1 and deleted_at is null and data_producao = $2 order by created_at, id`,
      [t, HOJE],
    );
  const linha = async (u: AuthUser, loja: string, itemId: string) => (await s.tela.lista(u, loja, AGORA)).itens.find((l) => l.item === itemId)!;

  it('abre a que a lista oferece, pela porta de sempre, com a hora de começar e a trilha', async () => {
    const { casa, t, um, dono, daUm } = await empresa();
    // Três ordens de 100 em 60 minutos medem o tempo.
    for (let k = 0; k < 3; k++) await casa.feita(um, daUm.ficha, 100, 60, { dia: somarDias(HOJE, -3 - k) });
    await pronto(casa, um, daUm.item, '17:30');
    const l = await linha(dono, um, daUm.item);
    expect(l).toMatchObject({ situacao: 'abrir', conta: 'oferece', deveSair: 100, fazer: 110, comecarAs: '16:30' });
    const r = await s.abre.abrir(dono, um, { itens: [{ loja: um, item: daUm.item, fazer: 110, quantidade: 120 }] }, AGORA);
    expect(r).toEqual({ abertas: [{ loja: um, item: daUm.item, nome: 'Hambúrguer', quantidade: 120, unidade: 'unidade' }], jaEstavam: [], naoAbriu: [] });
    expect(await ordens(t)).toEqual([{
      loja: um, ficha: daUm.ficha, item: daUm.item, quantidade: 120, unidade: 'unidade', dia: HOJE, status: 'liberada', origem: 'preparo', obs: null, comeca: '16:30', pronto: '17:30', quem: dono.colaboradorId,
    }]);
    // A linha do tempo da loja mostra a tarefa, como em toda ordem.
    expect(await b.q('select 1 from tarefa_instancia where tenant_id = $1 and unidade_id = $2 and data = $3', [t, um, HOJE])).toHaveLength(1);
    expect(await linha(dono, um, daUm.item)).toMatchObject({ situacao: 'aberta', ordem: { quantidade: 120, comeca: '16:30', pronto: '17:30', quantas: 1 } });
    const [trilha] = await b.trilha(t, 'abriu_as_ordens_do_preparo');
    expect([trilha.actor_id, trilha.detalhe.ordens]).toEqual([dono.colaboradorId, [{ item: daUm.item, nome: 'Hambúrguer', quantidade: 120, unidade: 'unidade', daConta: 110 }]]);
  });

  it('em todas as lojas, cada ordem nasce na loja da linha dela', async () => {
    const { t, um, dois, dono, daUm, daDois } = await empresa();
    const lista = await s.tela.lista(dono, null, AGORA);
    const itens = lista.itens.filter((l) => l.situacao === 'abrir').map((l) => ({ loja: l.loja, item: l.item, fazer: l.fazer!, quantidade: l.fazer! }));
    expect(itens).toHaveLength(2);
    expect((await s.abre.abrir(dono, null, { itens }, AGORA)).abertas).toHaveLength(2);
    expect((await ordens(t)).map((o) => [o.loja, o.item, o.quantidade]).sort()).toEqual([[um, daUm.item, 110], [dois, daDois.item, 11]].sort());
  });

  it('o item em que repetir a semana passada erra menos, e o que ainda está em teste, só mostram: o servidor recusa e nada se abre', async () => {
    const { casa, t, um, dono, daUm } = await empresa();
    const perde = await item(casa, um, 'Brownie', { cresce: true });
    const emTeste = await item(casa, um, 'Cebola', { provado: false });
    expect([await linha(dono, um, perde.item), await linha(dono, um, emTeste.item)]).toMatchObject([{ situacao: 'mostra', conta: 'mostra' }, { situacao: 'mostra', conta: 'vivo' }]);
    for (const { item: id } of [perde, emTeste]) {
      const { fazer } = await linha(dono, um, id);
      const itens = [{ loja: um, item: daUm.item, fazer: 110, quantidade: 110 }, { loja: um, item: id, fazer: fazer!, quantidade: fazer! }];
      expect(await recusado(s.abre.abrir(dono, um, { itens }, AGORA))).toMatchObject({ status: 409, code: 'SO_MOSTRA', details: { loja: um, item: id } });
    }
    expect(await ordens(t)).toEqual([]);
    // A pessoa decide: a ordem dela abre, com a quantidade dela e o porquê.
    const r = await s.abre.abrirUma(dono, um, { loja: um, item: perde.item, quantidade: 40, motivo: 'Outro motivo', soHoje: false }, AGORA);
    expect(r).toEqual({ aberta: { loja: um, item: perde.item, nome: 'Brownie', quantidade: 40, unidade: 'unidade' }, anotado: null });
    expect(await ordens(t)).toMatchObject([{ item: perde.item, quantidade: 40, obs: 'Outro motivo', origem: 'preparo' }]);
  });

  it('a lista velha volta com a de agora, e nenhuma ordem se abre', async () => {
    const { t, um, dono, daUm } = await empresa();
    const outro = { loja: um, item: daUm.item, fazer: 110, quantidade: 110 };
    await s.dito.oQueTem(dono, um, { loja: um, item: daUm.item, quanto: 30 }, AGORA);
    const velha = await recusado(s.abre.abrir(dono, um, { itens: [outro] }, AGORA));
    expect(velha).toMatchObject({ status: 409, code: 'LISTA_MUDOU' });
    expect(velha.details.lista.itens.find((l: any) => l.item === daUm.item)).toMatchObject({ situacao: 'abrir', fazer: 80, tem: 30, temDeQuem: 'pessoa' });
    expect(await ordens(t)).toEqual([]);
    // O item que não é desta lista também: ela mudou, ou nunca foi esta.
    expect(await recusado(s.abre.abrir(dono, um, { itens: [{ ...outro, fazer: 80 }, { ...outro, item: randomUUID() }] }, AGORA))).toMatchObject({ code: 'LISTA_MUDOU' });
    expect(await ordens(t)).toEqual([]);
  });

  it('dois toques e duas pessoas ao mesmo tempo dão uma ordem só; o toque de novo encontra a primeira', async () => {
    const { t, um, dono, gerente, daUm } = await empresa();
    const pedido = (quantidade = 110) => ({ itens: [{ loja: um, item: daUm.item, fazer: 110, quantidade }] });
    await linha(dono, um, daUm.item);
    // As três chegam à gravação juntas: a primeira espera pela ficha, as outras duas por ela, e a chave da ordem deixa uma só.
    const r = await b.comTudoNaFila(
      (c) => c.query('select 1 from ficha_tecnica where id = $1 for update', [daUm.ficha]),
      3,
      () => [s.abre.abrir(dono, um, pedido(), AGORA), s.abre.abrir(dono, um, pedido(), AGORA), s.abre.abrir(gerente, um, pedido(100), AGORA)],
    );
    expect(r.map((x) => x.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);
    const [ordem, ...outras] = await ordens(t);
    expect(outras).toEqual([]);
    const dadas = r.map((x: any) => x.value);
    // Quem não abriu recebe a que existe, com a quantidade que ela tem.
    for (const d of dadas) expect([...d.abertas, ...d.jaEstavam]).toEqual([expect.objectContaining({ item: daUm.item, quantidade: ordem.quantidade })]);
    expect(dadas.map((d) => d.abertas.length)).toEqual(ordem.quem === dono.colaboradorId ? [1, 1, 0] : [0, 0, 1]);
    // Mais tarde, com a lista que ainda mostrava "falta abrir".
    expect(await s.abre.abrir(gerente, um, pedido(), AGORA)).toEqual({ abertas: [], jaEstavam: [{ loja: um, item: daUm.item, nome: 'Hambúrguer', quantidade: ordem.quantidade, unidade: 'unidade' }], naoAbriu: [] });
    expect(await ordens(t)).toHaveLength(1);
  });

  it('a ordem cancelada deixa abrir outra; a aberta, não', async () => {
    const { t, um, dono, gerente, daUm } = await empresa();
    const pedido = { itens: [{ loja: um, item: daUm.item, fazer: 110, quantidade: 110 }] };
    const aMao = { loja: um, item: daUm.item, quantidade: 70, motivo: 'Grupo ou excursão', soHoje: false };
    await s.abre.abrir(dono, um, pedido, AGORA);
    const ja = await recusado(s.abre.abrirUma(gerente, um, aMao, AGORA));
    expect(ja).toMatchObject({ status: 409, code: 'JA_ABERTA' });
    expect(ja.details.lista.itens.find((l: any) => l.item === daUm.item).situacao).toBe('aberta');
    const [{ id }] = await b.q('select id from ordem_producao where tenant_id = $1', [t]);
    await s.ordens.cancelar(t, dono.colaboradorId, id, 'engano', um);
    expect(await linha(dono, um, daUm.item)).toMatchObject({ situacao: 'abrir', fazer: 110 });
    await s.abre.abrir(gerente, um, pedido, AGORA);
    expect((await ordens(t)).map((o) => [o.status, o.quantidade])).toEqual([['cancelada', 110], ['liberada', 110]]);
  });

  it('com a quantidade da pessoa: só hoje tira o dia da conta, e o mesmo toque de novo não abre a segunda', async () => {
    const { t, um, dono, daUm } = await empresa();
    const corpo = { loja: um, item: daUm.item, quantidade: 160.4, motivo: 'Festa ou show perto', soHoje: true };
    const r = await s.abre.abrirUma(dono, um, corpo, AGORA);
    expect(r).toEqual({ aberta: { loja: um, item: daUm.item, nome: 'Hambúrguer', quantidade: 160, unidade: 'unidade' }, anotado: true });
    expect(await s.abre.abrirUma(dono, um, corpo, AGORA)).toEqual(r);
    expect(await ordens(t)).toHaveLength(1);
    expect(await b.q(`select item_id as item, to_char(dia, 'YYYY-MM-DD') as dia, tipo, motivo, origem from preparo_dia where tenant_id = $1`, [t])).toEqual([
      { item: daUm.item, dia: HOJE, tipo: 'fora', motivo: 'Festa ou show perto', origem: 'pessoa' },
    ]);
    const [trilha] = await b.trilha(t, 'abriu_uma_ordem_do_preparo');
    expect(trilha).toMatchObject({ entidade_id: daUm.item, detalhe: { quantidade: 160, daConta: 110, motivo: 'Festa ou show perto', soHoje: true } });
  });

  it('recusa antes da primeira ordem: quantidade que não cabe, item fora da lista e receita que rende noutra unidade', async () => {
    const { casa, t, um, dono, daUm } = await empresa();
    const naoRende = await item(casa, um, 'Feijão', { unidade: 'kg', rende: 20, rendeEm: 'porção' });
    const um110 = { loja: um, item: daUm.item, fazer: 110 };
    expect(await recusado(s.abre.abrir(dono, um, { itens: [{ ...um110, quantidade: 0.2 }] }, AGORA))).toMatchObject({ status: 400, code: 'QUANTIDADE_INVALIDA' });
    expect(await linha(dono, um, naoRende.item)).toMatchObject({ situacao: 'mostra', fazer: null, passo: null });
    const uma = (o: object) => s.abre.abrirUma(dono, um, { loja: um, item: daUm.item, quantidade: 10, motivo: 'Outro motivo', soHoje: false, ...o }, AGORA);
    expect(await recusado(uma({ item: naoRende.item }))).toMatchObject({ status: 400, code: 'RECEITA_NOUTRA_UNIDADE' });
    expect(await recusado(uma({ item: randomUUID() }))).toMatchObject({ status: 404, code: 'ITEM_FORA_DA_LISTA' });
    // O corpo é conferido campo a campo: o que não é da rota, a chave repetida e o motivo de fora da lista.
    for (const errado of [{ motivo: 'Porque sim' }, { motivo: '' }, { quantidade: '10' }, { quantidade: -1 }, { soHoje: 'sim' }, { preco: 3 }, { item: 'x' }]) expect(await recusado(uma(errado))).toMatchObject({ status: 400 });
    for (const itens of [[], [{ ...um110, quantidade: 1 }, { ...um110, quantidade: 2 }], [{ ...um110 }], [{ ...um110, quantidade: 1, loja: 'x' }]]) expect(await recusado(s.abre.abrir(dono, um, { itens }, AGORA))).toMatchObject({ status: 400 });
    expect(await ordens(t)).toEqual([]);
  });

  it('o gerente não abre na outra loja, e a outra empresa não abre nesta', async () => {
    const [a, outra] = [await empresa(), await empresa()];
    const daDois = { itens: [{ loja: a.dois, item: a.daDois.item, fazer: 11, quantidade: 11 }] };
    const uma = { loja: a.dois, item: a.daDois.item, quantidade: 5, motivo: 'Outro motivo', soHoje: true };
    // Pela porta, com a loja que a API põe no pedido: a do gerente é sempre a dele, também quando ele manda a outra no cabeçalho.
    const quem = [[{ ...a.gerente, unidadeId: a.um }, a.dois], [{ ...a.gerente, unidadeId: undefined }, a.dois], [outra.dono, a.dois], [outra.dono, 'todas'], [{ ...outra.gerente, unidadeId: outra.um }, a.dois]] as const;
    for (const [user, loja] of quem) {
      const pedido = (body: unknown) => ({ user, headers: { 'x-unidade-id': loja }, body });
      const recusas = [await recusado(pelaRota(s.porta, 'abrir', pedido(daDois))), await recusado(pelaRota(s.porta, 'abrirUma', pedido(uma))), await recusado(pelaRota(s.porta, 'oQueTem', pedido({ loja: a.dois, item: a.daDois.item, quanto: 1 })))];
      for (const r of recusas) expect(['LOJA_NAO_ENCONTRADA', 'SEM_LOJA']).toContain(r.code);
    }
    expect([await ordens(a.t), await ordens(outra.t), await b.q('select 1 from preparo_dia where tenant_id = any($1::uuid[])', [[a.t, outra.t]])]).toEqual([[], [], []]);
  });

  it('a ordem que não abre volta com o motivo, e não impede as outras', async () => {
    const { casa, t, um, dono, daUm } = await empresa();
    const outro = await item(casa, um, 'Batata');
    // Entre a conferência e a gravação, a ficha de um deles sumiu.
    const criar = s.ordens.criar.bind(s.ordens);
    const espiao = jest.spyOn(s.ordens, 'criar').mockImplementation(async (tenant, ator, dto, loja) => {
      if (dto.fichaId === outro.ficha) await b.q('update ficha_tecnica set rendimento_unidade = $2 where id = $1', [outro.ficha, 'porção']);
      return criar(tenant, ator, dto, loja);
    });
    try {
      const itens = [daUm, outro].map((i) => ({ loja: um, item: i.item, fazer: 110, quantidade: 110 }));
      const r = await s.abre.abrir(dono, um, { itens }, AGORA);
      expect([r.abertas.map((o) => o.item), r.naoAbriu]).toEqual([[daUm.item], [{ loja: um, item: outro.item, nome: 'Batata', motivo: expect.stringMatching(/\S/) }]]);
      expect(await ordens(t)).toHaveLength(1);
    } finally {
      espiao.mockRestore();
    }
  });

  it('sem a chave, o menu não ganha nada, nada se abre por aqui, e Pedidos de produção responde como sempre', async () => {
    const { t, um, dono, gerente, daUm } = await empresa();
    const cozinha = { ...gerente, categoria: 'execucao' as const };
    await s.abre.abrir(dono, um, { itens: [{ loja: um, item: daUm.item, fazer: 110, quantidade: 110 }] }, AGORA);
    const modulos = new ModuloService(b.db, b.auditoria);
    const menu = async (u: any) => (await modulos.meus(u)).quanto_preparar;
    const comPermissao = { ...cozinha, permissoes: { producao_kds: true } };
    expect([await menu(dono), await menu(comPermissao), await menu(cozinha)]).toEqual([true, true, undefined]);
    const quadro = () => s.ordens.listar(t, { situacao: 'abertas' }, um);
    const ligada = await quadro();
    delete process.env.QUANTO_PREPARAR;
    try {
      expect(Object.keys(await modulos.meus(dono))).not.toContain('quanto_preparar');
      expect(await recusado(s.abre.abrir(dono, um, { itens: [{ loja: um, item: daUm.item, fazer: 110, quantidade: 110 }] }, AGORA))).toMatchObject({ status: 404, code: 'NAO_EXISTE' });
      // A ordem que se abriu pela lista segue no quadro, como qualquer outra.
      expect(await quadro()).toEqual(ligada);
      expect(ligada).toMatchObject([{ fichaNome: 'Hambúrguer', status: 'liberada', quantidadePlanejada: expect.stringMatching(/^110/) }]);
    } finally {
      process.env.QUANTO_PREPARAR = '1';
    }
  });

  it('a ficha de um setor desta loja leva o setor; o de outra loja, não', async () => {
    const { casa, t, um, dois, dono, daUm, daDois } = await empresa();
    const setorDaUm = await inserir(b.q, 'setor', { tenant_id: t, unidade_id: um, nome: 'Cozinha' });
    await b.q('update ficha_tecnica set setor_id = $2 where id = any($1::uuid[])', [[daUm.ficha, daDois.ficha], setorDaUm]);
    await s.abre.abrir(dono, null, { itens: [{ loja: um, item: daUm.item, fazer: 110, quantidade: 110 }, { loja: dois, item: daDois.item, fazer: 11, quantidade: 11 }] }, AGORA);
    const setores = await b.q('select unidade_id as loja, setor_id as setor from ordem_producao where tenant_id = $1', [t]);
    expect(Object.fromEntries(setores.map((o) => [o.loja, o.setor]))).toEqual({ [um]: setorDaUm, [dois]: null });
    await b.q('delete from tarefa_instancia where tenant_id = $1', [casa.t]);
    await b.q('delete from ordem_producao where tenant_id = $1', [casa.t]);
    await b.q('update ficha_tecnica set setor_id = null where tenant_id = $1', [casa.t]);
    await b.q('delete from setor where tenant_id = $1', [casa.t]);
  });
});
