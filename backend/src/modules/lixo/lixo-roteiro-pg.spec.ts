// O QUE O SERVIDOR RESPONDE EM ESTOQUE › DESPERDÍCIO ("O que vai para o lixo", "O que sobrou hoje?" e "Doações") E NO GRUPO "O LIXO" DOS AJUSTES, para
// o roteiro de tela (`frontend/roteiros/o-lixo.mjs`): as duas lojas do desenho (`mockups/regem-quanto-preparar.html`, aba "O lixo"), a que ninguém
// anotou nada, e uma com nomes compridos e números grandes. Cada chamada fica em `o-lixo-respostas.json`; em toda rodada esta spec confere que os
// campos guardados continuam os de agora (V47, ERR-1919). Para gravar de novo: GRAVAR_RESPOSTAS=1 com TEST_PG_URL. A recusa e a falha de dentro
// passam pelo filtro de verdade. O dia do desenho é 11/06/2027.
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { HOJE } from './desenho-do-lixo.teste-spec';
import { abrirABancada, AGORA, anotar, as, inserir, lote, pelaPorta, produzido, recusaPelaPorta as recusa, semearOLixo, servicosDo, URL_PG, type Bancada } from './lixo.semente.teste-spec';

if (!URL_PG) console.warn('lixo-roteiro-pg.spec: sem TEST_PG_URL — PULADO');

(URL_PG ? describe : describe.skip)('as respostas que o roteiro do lixo usa (Postgres)', () => {
  jest.setTimeout(240_000);
  let b: Bancada;
  let s: ReturnType<typeof servicosDo>;
  const guardar = URL_PG ? respostasDoRoteiro('o-lixo-respostas.json') : () => undefined;
  const AMANHA = somarDias(HOJE, 1);
  const [DE_MANHA, NOITE] = [as(HOJE, '10:00'), as(HOJE, '22:30')];
  const nosUltimos = (n: number, q: number): Record<string, number> => Object.fromEntries(Array.from({ length: n }, (_, k) => [somarDias(HOJE, -(k + 1)), q]));
  /** O que falha por dentro vai ao log do servidor, e aqui ele não diz nada de novo. */
  const semLog = async <T>(fazer: () => Promise<T> | T): Promise<T> => {
    const aoLog = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      return await fazer();
    } finally {
      aoLog.mockRestore();
    }
  };
  const doar = (loja: string, item: string, o: Record<string, unknown> = {}) => ({ chave: randomUUID(), loja, item, quanto: 2, quemLevou: 'Banco de alimentos', naValidade: true, naTemperatura: true, ...o });

  beforeAll(async () => {
    b = await abrirABancada('lixo_roteiro');
    s = servicosDo(b);
  });
  afterAll(() => b?.fechar());

  it('as duas lojas do desenho: o mês, as gavetas, a mudança, o que vence, os ajustes, a pergunta do fim do dia e as doações', async () => {
    const d = await semearOLixo(b);
    const { casa, dono, um: c, dois: n, de, mudanca, cozinheiro } = d;
    const gerente = await casa.pessoa('Gerente da Norte', 'gerente', { unidade: n });
    const mes = () => s.lixo.tela(dono, null, AGORA);
    const daGaveta = (loja: string, item: string) => s.lixo.item(dono, null, { loja, item }, AGORA);
    // Toda terça a Norte faz 12 kg de molho, e saem perto de 9; do frango da Centro saem 4 kg por dia.
    for (const k of [3, 10, 17]) await produzido(b, casa, n, de.molho, somarDias(HOJE, -k), 12);
    await casa.saiu(n, de.molho, nosUltimos(56, 9));
    await casa.saiu(c, de.frango, nosUltimos(56, 4));
    const queijo = await casa.insumo('Queijo prato fatiado', 30);
    await b.q("update item_estoque set unidade_medida = 'kg', custo_medio = 30 where id = $1", [queijo]);
    await b.q('update item_estoque set custo_medio = 23.9 where id = $1', [de.frango]);
    await casa.saiu(n, queijo, nosUltimos(56, 0.8));
    for (const [nome, quanto] of [['Frango crocante', 0.14], ['Salada com frango', 0.12], ['Balde de frango da festa', 5.5]] as const)
      await casa.prato({ nome, venda: 30, ficha: await casa.ficha(nome, [{ nome: 'frango', item: de.frango, quantidade: quanto }]) });

    // ── o mês ──
    const lido = await mes();
    guardar('mes · presidente', lido);
    expect([lido.total.centavos, lido.linhas.length, lido.emTeste.length]).toEqual([47715, 11, 1]);
    const doGerente = await s.lixo.tela(gerente, n, AGORA);
    guardar('mes · gerente', doGerente);
    expect([doGerente.valores, doGerente.total.centavos, doGerente.lojas.length]).toEqual([false, null, 1]);
    for (const [nome, loja, item] of [['alface-c', c, de.alface], ['molho-n', n, de.molho], ['brownie-c', c, de.brownie], ['burger-c', c, de.burger], ['pao-n', n, de.pao]] as const) guardar(`item · ${nome}`, await daGaveta(loja, item));
    guardar('item · molho-n, para o gerente', await s.lixo.item(gerente, n, { loja: n, item: de.molho }, AGORA));
    guardar('recusa · a cozinha', await recusa(s.lixo.tela(cozinheiro, c, AGORA)));
    await semLog(() => guardar('falha · de dentro', pelaPorta(new Error('caiu no meio'))));

    // ── a mudança ──
    const { menos } = (await daGaveta(n, de.molho)).proposta!;
    guardar('recusa · a conta mudou', await recusa(s.acoes.testar(dono, null, { loja: n, item: de.molho, menos: menos + 1 }, AGORA)));
    const testado = await s.acoes.testar(dono, null, { loja: n, item: de.molho, menos }, AGORA);
    guardar('teste · gravado', testado);
    guardar('mes · com o molho em teste', await mes());
    guardar('item · molho-n, em teste', await daGaveta(n, de.molho));
    await s.acoes.decidir(dono, null, testado.id, { fim: 'voltou', versao: 1 });
    guardar('decidiu · ficou', await s.acoes.decidir(dono, null, mudanca, { fim: 'ficou', versao: 1 }));
    guardar('mes · o brownie ficou', await mes());
    guardar('item · brownie-c, ficou', await daGaveta(c, de.brownie));
    guardar('recusa · já decidida', await recusa(s.acoes.decidir(dono, null, mudanca, { fim: 'voltou', versao: 1 })));
    guardar('decidiu · voltou', await s.acoes.decidir(dono, null, mudanca, { fim: 'voltou', versao: 2 }));
    guardar('mes · o brownie voltou', await mes());

    // ── "Já sei o motivo" ──
    guardar('motivo · anotado', await s.acoes.seiOMotivo(dono, null, { loja: c, item: de.alface, texto: 'A geladeira da entrada ficou sem gelar' }, AGORA));
    guardar('mes · com o motivo da alface', await mes());
    guardar('item · alface-c, com o motivo', await daGaveta(c, de.alface));

    // ── o que vence antes de ser usado ──
    const frango = await lote(b, casa, c, de.frango, 12, AMANHA, { codigo: 'F-20' });
    const doQueijo = await lote(b, casa, n, queijo, 3.2, somarDias(HOJE, 2));
    await lote(b, casa, n, de.batata, 6, AMANHA, { codigo: 'B-7' });
    await lote(b, casa, c, de.frango, 1.5, somarDias(HOJE, -1), { codigo: 'F-19' });
    const vence = await s.vencendo.tela(dono, null, AGORA);
    guardar('vence · presidente', vence);
    expect(vence.lotes.map((l) => [l.nome, l.faltam, l.sobra === null])).toEqual(expect.arrayContaining([['Filé de frango marinado', 1, false], ['Queijo prato fatiado', 2, false], ['Batata cortada', 1, true]]));
    expect(vence.lotes).toHaveLength(3);
    guardar('vence · gerente', await s.vencendo.tela(gerente, n, AGORA));
    guardar('pratos · frango', await s.vencendo.pratos(dono, null, { loja: c, item: de.frango }));
    guardar('pratos · nenhum', await s.vencendo.pratos(dono, null, { loja: n, item: queijo }));
    const daLoja = s.vencendo.daLoja.bind(s.vencendo);
    const semANorte = jest.spyOn(s.vencendo, 'daLoja').mockImplementation((t, l, dias, agora) => (l.id === n ? Promise.reject(new Error('caiu no meio')) : daLoja(t, l, dias, agora)));
    guardar('vence · uma loja sem resposta', await semLog(() => s.vencendo.tela(dono, null, AGORA)));
    semANorte.mockRestore();
    const doFrango = { loja: c, lote: frango, naoPreparar: true, vale: true };
    guardar('primeiro · avisou', await s.acoes.usarPrimeiro(dono, null, doFrango, AGORA));
    const marcado = await s.vencendo.tela(dono, null, AGORA);
    guardar('vence · a cozinha já sabe', marcado);
    expect(marcado.lotes.find((l) => l.id === frango)).toMatchObject({ primeiro: true, naoPreparar: true });
    guardar('primeiro · voltou', await s.acoes.usarPrimeiro(dono, null, { ...doFrango, naoPreparar: false, vale: false }, AGORA));
    const semRecado = jest.spyOn(s.avisos, 'guardarEMostrar').mockRejectedValue(new Error('caiu no meio'));
    guardar('primeiro · sem o recado', await semLog(() => s.acoes.usarPrimeiro(dono, null, { loja: n, lote: doQueijo, naoPreparar: false, vale: true }, AGORA)));
    semRecado.mockRestore();
    await s.acoes.usarPrimeiro(dono, null, { loja: n, lote: doQueijo, naoPreparar: false, vale: false }, AGORA);

    // ── os ajustes ──
    guardar('ajustes · presidente', await s.ajustes.ler(dono));
    guardar('ajustes · gerente', await s.ajustes.ler(gerente));
    guardar('ajustes · salvos', await s.ajustes.salvar(dono, { diasAntes: 3, naLoja: true }));
    await s.ajustes.salvar(dono, { diasAntes: 2, naLoja: false, doar: false });
    guardar('vence · sem a doação', await s.vencendo.tela(dono, null, AGORA));
    guardar('sobra · sem a doação', await s.sobra.tela(dono, null, DE_MANHA));
    await s.ajustes.salvar(dono, { doar: true });

    // ── "O que sobrou hoje?" ──
    for (const [loja, item, quanto] of [[c, de.burger, 120], [c, de.brownie, 20], [c, de.batata, 24], [n, de.molho, 7], [n, de.cebola, 3]] as const) await produzido(b, casa, loja, item, HOJE, quanto);
    for (const [loja, item, quanto] of [[c, de.burger, 110], [c, de.brownie, 20], [c, de.batata, 20.5], [n, de.molho, 5.2]] as const) await casa.saiu(loja, item, { [HOJE]: quanto }, { hora: '20:00' });
    const pergunta = (agora = NOITE) => s.sobra.tela(dono, null, agora);
    guardar('sobra · de manhã', await pergunta(DE_MANHA));
    const naHora = await pergunta();
    guardar('sobra · na hora', naHora);
    expect(naHora.lojas.map((l) => [l.nome, l.agora, l.itens.map((i) => i.palpite)])).toEqual([['Loja Centro', true, [3.5, 0, 10]], ['Loja Norte', true, [3, 1.8]]]);
    guardar('sobra · a cozinha da Centro', await s.sobra.tela(cozinheiro, c, NOITE));
    const daCentro = (item: string, o: Record<string, unknown>) => s.sobra.responder(dono, null, { loja: c, dia: HOJE, item, ...o }, NOITE);
    guardar('respondeu · guardado', await daCentro(de.batata, { fim: 'guardado', quanto: 3 }));
    guardar('sobra · a batata guardada', await pergunta());
    guardar('respondeu · lixo', await daCentro(de.burger, { fim: 'lixo', quanto: 10 }));
    guardar('sobra · o hambúrguer no lixo', await pergunta());
    guardar('recusa · já anotado', await recusa(daCentro(de.burger, { fim: 'guardado', quanto: 4 })));
    guardar('respondeu · nada', await daCentro(de.brownie, { fim: 'nada' }));
    const respondida = await pergunta();
    guardar('sobra · a Centro respondida', respondida);
    expect(respondida.lojas.map((l) => [l.respondida, l.nada])).toEqual([[true, false], [false, false]]);
    guardar('nada · anotado', await s.sobra.nadaSobrou(dono, null, { loja: n, dia: HOJE }, NOITE));
    guardar('sobra · nada na Norte', await pergunta());
    guardar('recusa · o dia virou', await recusa(s.sobra.nadaSobrou(dono, null, { loja: c, dia: HOJE }, as(AMANHA, '06:10'))));
    guardar('sobra · no dia seguinte', await pergunta(as(AMANHA, '06:10')));

    // ── as doações ──
    guardar('doacoes · nenhuma', await s.doacao.listar(dono, null, AGORA));
    guardar('lotes · frango', await s.doacao.lotes(dono, null, { loja: c, item: de.frango }, AGORA));
    guardar('lotes · queijo', await s.doacao.lotes(dono, null, { loja: n, item: queijo }, AGORA));
    guardar('lotes · sem lote', await s.doacao.lotes(dono, null, { loja: n, item: de.cebola }, AGORA));
    guardar('recusa · passa do lote', await recusa(s.doacao.registrar(dono, null, doar(c, de.frango, { lote: frango, quanto: 13 }), AGORA)));
    guardar('doou · feita', await s.doacao.registrar(dono, null, doar(c, de.frango, { lote: frango, quanto: 3.9 }), AGORA));
    guardar('vence · depois da doação', await s.vencendo.tela(dono, null, AGORA));
    await s.doacao.registrar(dono, null, doar(n, de.cebola, { quanto: 0.8, quemLevou: 'Casa de apoio do bairro' }), AGORA);
    const doadas = await s.doacao.listar(dono, null, AGORA);
    guardar('doacoes · presidente', doadas);
    // O custo zero é cadastro em branco: nunca R$ 0,00.
    expect(doadas.doacoes.map((x) => [x.nome, x.centavos])).toEqual([['Cebola caramelizada', null], ['Filé de frango marinado', 9321]]);
    guardar('doacoes · gerente', await s.doacao.listar(gerente, n, AGORA));
    await b.q('update lote set esgotado = true where id = $1', [frango]);
    guardar('recusa · o lote acabou', await recusa(s.doacao.registrar(dono, null, doar(c, de.frango, { lote: frango }), AGORA)));

    // ── sem a chave, nada existe ──
    delete process.env.QUANTO_PREPARAR;
    guardar('sobra · não existe', await pergunta());
    guardar('doacoes · não existe', await s.doacao.listar(dono, null, AGORA));
    process.env.QUANTO_PREPARAR = '1';
  });

  it('a loja em que ninguém anotou nada, sem o que vencer e sem ordem de produção', async () => {
    const casa = await b.novaEmpresa(['Loja Centro']);
    const dono = await casa.pessoa('Dona', 'presidente');
    await casa.pedidos(casa.lojas[0], nosUltimos(10, 3));
    const r = await s.lixo.tela(dono, null, AGORA);
    guardar('mes · ninguém anotou', r);
    expect([r.total.vezes, r.linhas, r.semRegistro.length]).toEqual([0, [], 1]);
    guardar('vence · nada', await s.vencendo.tela(dono, null, AGORA));
    guardar('sobra · nada preparado', await s.sobra.tela(dono, null, NOITE));
  });

  it('nomes compridos, dezenas de milhares e a anotação sem loja e sem produto: o que mais aperta a tela', async () => {
    const casa = await b.novaEmpresa(['Loja Centro', 'Loja da Avenida das Palmeiras, esquina com a praça da estação']);
    const { t } = casa;
    const [centro, palmeiras] = casa.lojas;
    const dono = await casa.pessoa('Dona', 'presidente');
    const burger = (await casa.preparado('Hambúrguer artesanal de costela com bacon defumado na casa, de 180 g', { rende: 10, custo: 11.4 })).item;
    const molho = (await casa.preparado('Molho especial da casa com páprica defumada, alho assado e mostarda', { unidade: 'kg', rende: 0.5, custo: 48.9 })).item;
    const costela = await casa.insumo('Costela bovina desossada e congelada, em peças inteiras de fornecedor certificado', 1);
    await b.q("update item_estoque set unidade_medida = 'kg', custo_medio = 62.9 where id = $1", [costela]);
    for (const loja of casa.lojas) await casa.pedidos(loja, nosUltimos(60, 40));
    for (const [k, dia] of [3, 10, 17].map((x) => somarDias(HOJE, -x)).entries()) {
      for (const loja of casa.lojas) {
        await anotar(b, casa, loja, dia, { item: molho, quanto: 1234.5 + k, custo: 48.9, unidade: 'kg', motivo: 'Outro', origem: 'sobra_do_dia' });
        await produzido(b, casa, loja, molho, dia, 12_345.5);
      }
      await anotar(b, casa, palmeiras, somarDias(dia, 1 - k), { item: costela, quanto: 987.654, custo: 62.9, unidade: 'kg', motivo: 'Validade' });
    }
    await anotar(b, casa, palmeiras, somarDias(HOJE, -2), { item: burger, quanto: 12_345, custo: 11.4, unidade: 'un', motivo: 'Preparo' });
    await anotar(b, casa, null, somarDias(HOJE, -2), { item: burger, quanto: 86_420, custo: 11.4, unidade: 'un', motivo: 'Armazenagem' });
    await anotar(b, casa, palmeiras, somarDias(HOJE, -1), { quanto: 3, custo: 1.5, descricao: 'caixa de verdura' });
    await anotar(b, casa, palmeiras, somarDias(HOJE, -1), { item: costela, quanto: null, custo: 62.9, motivo: 'Validade' });
    await casa.saiu(palmeiras, molho, nosUltimos(56, 9_800));
    await inserir(b.q, 'lixo_mudanca', { tenant_id: t, unidade_id: palmeiras, item_id: burger, tipo: 'teste', situacao: 'teste', menos: 1_500, fazia: 12_000, dia_semana: 3, desde: somarDias(HOJE, -9), ate: somarDias(HOJE, 5) });
    const r = await s.lixo.tela(dono, null, AGORA);
    guardar('mes · grande', r);
    expect(r.linhas.filter((l) => l.situacao === 'repete').length).toBeGreaterThanOrEqual(3);
    expect(r.linhas.some((l) => l.loja === null) && r.linhas.some((l) => l.item === null)).toBe(true);
    for (const [nome, item] of [['o molho', molho], ['a costela', costela], ['o hambúrguer', burger]] as const) guardar(`item · grande, ${nome}`, await s.lixo.item(dono, null, { loja: palmeiras, item }, AGORA));

    await casa.saiu(palmeiras, costela, nosUltimos(56, 320));
    const daCostela = await lote(b, casa, palmeiras, costela, 12_345.5, AMANHA, { codigo: 'COSTELA-2027-06-LOTE-00123' });
    await lote(b, casa, centro, molho, 950.5, HOJE);
    await casa.prato({ nome: 'Costela na brasa para a família inteira, com farofa, vinagrete e arroz carreteiro', venda: 189, ficha: await casa.ficha('Costela na brasa', [{ nome: 'costela', item: costela, quantidade: 1.25 }]) });
    guardar('vence · grande', await s.vencendo.tela(dono, null, AGORA));
    guardar('pratos · grande', await s.vencendo.pratos(dono, null, { loja: palmeiras, item: costela }));
    guardar('lotes · grande', await s.doacao.lotes(dono, null, { loja: palmeiras, item: costela }, AGORA));
    await produzido(b, casa, palmeiras, burger, HOJE, 86_420);
    await produzido(b, casa, palmeiras, molho, HOJE, 12_345.5);
    await s.sobra.responder(dono, null, { loja: palmeiras, dia: HOJE, item: molho, fim: 'guardado', quanto: 12_345.5 }, NOITE);
    guardar('sobra · grande', await s.sobra.tela(dono, null, NOITE));
    await s.doacao.registrar(dono, null, doar(palmeiras, costela, { lote: daCostela, quanto: 11_705.5, quemLevou: 'Associação beneficente das cozinhas comunitárias da zona norte e do centro' }), AGORA);
    guardar('doacoes · grande', await s.doacao.listar(dono, null, AGORA));
  });
});
