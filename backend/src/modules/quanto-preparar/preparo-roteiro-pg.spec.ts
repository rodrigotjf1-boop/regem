// O QUE O SERVIDOR RESPONDE EM TAREFAS › PEDIDOS DE PRODUÇÃO › "PREPARO DE HOJE", "PREVISTO E REAL" E "AJUSTES", para o roteiro de tela
// (`frontend/roteiros/quanto-preparar.mjs`): as duas lojas do desenho (`mockups/regem-quanto-preparar.html`), a que acabou de começar, a que não
// abre hoje, a que não prepara nada e uma com nomes compridos e números grandes. Cada chamada fica em `quanto-preparar-respostas.json`; em
// toda rodada esta spec confere que os campos guardados continuam os de agora (V47, ERR-1919). Para gravar de novo: GRAVAR_RESPOSTAS=1 com
// TEST_PG_URL. A recusa e a falha de dentro passam pelo filtro de verdade.
//
// O dia do desenho é 11/06/2027, às 14h. A hora em que uma ordem foi aberta é a do banco, no dia de verdade: o roteiro a lê daqui (ERR-2058).
import { Logger } from '@nestjs/common';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { HOJE, NUMEROS_DO_DESENHO } from './desenho-do-preparo.teste-spec';
import { VERSAO_DA_CONTA } from './dias-parecidos';
import {
  abrirABancada, AGORA, inserir, inserirVarias, noDesenho, pelaPorta, recusaPelaPorta as recusa, semearODesenho, servicosDo, URL_PG, type Bancada, type Casa,
} from './preparo.semente.teste-spec';
import type { LinhaDaTela } from './preparo.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

if (!URL_PG) console.warn('preparo-roteiro-pg.spec: sem TEST_PG_URL — PULADO');

(URL_PG ? describe : describe.skip)('as respostas que o roteiro do quanto preparar usa (Postgres)', () => {
  jest.setTimeout(240_000);
  let b: Bancada;
  let s: ReturnType<typeof servicosDo>;
  const guardar = URL_PG ? respostasDoRoteiro('quanto-preparar-respostas.json') : () => undefined;
  const [ONTEM, AMANHA] = [somarDias(HOJE, -1), somarDias(HOJE, 1)];
  const nosUltimos = (n: number, q: (k: number) => number): Record<string, number> => Object.fromEntries(Array.from({ length: n }, (_, k) => [somarDias(HOJE, -(k + 1)), q(k + 1)]));
  /** O que falha por dentro vai ao log do servidor, e aqui ele não diz nada de novo. */
  const semLog = async <T>(fazer: () => Promise<T> | T): Promise<T> => {
    const aoLog = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      return await fazer();
    } finally {
      aoLog.mockRestore();
    }
  };
  const doToque = (itens: readonly LinhaDaTela[]) => ({ itens: itens.filter((l) => l.situacao === 'abrir').map((l) => ({ loja: l.loja, item: l.item, fazer: l.fazer!, quantidade: l.fazer! })) });

  beforeAll(async () => {
    b = await abrirABancada('preparo_roteiro');
    s = servicosDo(b);
  });
  afterAll(() => b?.fechar());

  it('as duas lojas do desenho: a lista, as gavetas, as ordens, o que a pessoa diz, o previsto e real e os ajustes', async () => {
    const d = await semearODesenho(b, 3399972);
    const { presidente: u, gerente, lojas: { c, n }, de } = d;
    const cozinha = await d.casa.pessoa('Cozinha da Norte', 'execucao', { unidade: n });
    const ler = () => s.tela.lista(u, null, AGORA);
    const daGaveta = (id: string) => {
      const [chave, lj] = id.split('-');
      return s.tela.item(u, null, { loja: lj === 'c' ? c : n, item: de[chave].item }, AGORA);
    };

    // ── a chave ──
    guardar('ligado', s.tela.disponivel());
    delete process.env.QUANTO_PREPARAR;
    guardar('desligado', s.tela.disponivel());
    process.env.QUANTO_PREPARAR = '1';

    // ── o que se lê ──
    const lista = await ler();
    guardar('lista · presidente', lista);
    const doId = (id: string, l = lista) => l.itens.find((x) => noDesenho(d, x) === id)!;
    expect(NUMEROS_DO_DESENHO.map(([id, situacao]) => [id, doId(id).situacao === situacao])).toEqual(NUMEROS_DO_DESENHO.map(([id]) => [id, true]));
    guardar('lista · gerente', await s.tela.lista(gerente, n, AGORA));
    guardar('lista · cozinha', await s.tela.lista(cozinha, n, AGORA));
    for (const [id] of NUMEROS_DO_DESENHO) guardar(`item · ${id}`, await daGaveta(id));
    guardar('previsto · presidente', await s.tela.acertos(u, null, AGORA));
    guardar('previsto · gerente', await s.tela.acertos(gerente, n, AGORA));
    guardar('ajustes · presidente', await s.ajustes.ler(u, null));
    guardar('ajustes · gerente', await s.ajustes.ler(gerente, n));
    guardar('recusa · os ajustes, para a cozinha', await recusa(s.ajustes.ler(cozinha, n)));
    await semLog(() => guardar('falha · de dentro', pelaPorta(new Error('caiu no meio'))));

    // ── "O que já tem": a conta se refaz, e a lista que estava aberta ficou velha ──
    const cebola = { loja: c, item: de.cebola.item };
    guardar('tem · a cebola', await s.dito.oQueTem(u, null, { ...cebola, quanto: 2 }, AGORA));
    guardar('item · cebola-c, contada', await daGaveta('cebola-c'));
    const contada = await ler();
    guardar('lista · a cebola contada', contada);
    expect(doId('cebola-c', contada).fazer).toBeLessThan(doId('cebola-c').fazer!);
    guardar('recusa · a lista mudou', await recusa(s.abre.abrir(u, null, doToque(lista.itens), AGORA)));
    guardar('tem · a cebola esquecida', await s.dito.oQueTem(u, null, { ...cebola, quanto: null }, AGORA));

    // ── até que horas, e a folga de um item ──
    const burger = { loja: c, item: de.burger.item };
    guardar('item mudado', await s.dito.mudarItem(u, null, { ...burger, prontoAte: '18:00' }));
    guardar('item · burger-c, às 18h', await daGaveta('burger-c'));
    await s.dito.mudarItem(u, null, { ...burger, prontoAte: '17:30', folga: 20 });
    guardar('item · burger-c, folga de 20', await daGaveta('burger-c'));
    await s.dito.mudarItem(u, null, { ...burger, folga: null });

    // ── "O que houve ontem?", a data que se manda contar e o que não se pode ──
    const { id: doShow } = await s.dito.anotar(u, null, { loja: c, dia: ONTEM, tipo: 'fora', motivo: 'Festa ou show perto' }, AGORA);
    guardar('dia · anotado', { id: doShow });
    guardar('previsto · com o motivo', await s.tela.acertos(u, null, AGORA));
    guardar('dia · desfeito', await s.dito.desfazer(u, null, doShow));
    const { id: osNamorados } = await s.dito.anotar(u, null, { loja: c, dia: AMANHA, tipo: 'contar' }, AGORA);
    guardar('dia · contar a data', { id: osNamorados });
    const comAData = await ler();
    guardar('lista · com a data de amanhã', comAData);
    expect(comAData.lojas.find((l) => l.id === c)!.dataDeAmanha!.mandou).toBe(osNamorados);
    await s.dito.desfazer(u, null, osNamorados);
    guardar('recusa · a data sem conta', await recusa(s.dito.anotar(u, null, { loja: c, dia: HOJE, tipo: 'contar' }, AGORA)));

    // ── os ajustes: a folga de todos, sem chuva nem data, e o pacote do freezer ──
    guardar('ajustes · salvos', await s.ajustes.salvar(u, { folga: 15, prontaAs: '11:00' }));
    guardar('item · burger-c, folga em tudo', await daGaveta('burger-c'));
    await s.ajustes.salvar(u, { folga: null, prontaAs: '14:00', chuvaEDatas: false, freezer: false });
    guardar('lista · sem chuva, datas e freezer', await ler());
    await s.ajustes.salvar(u, { chuvaEDatas: true, freezer: true });
    await s.dito.mudarItem(u, null, { loja: c, item: d.congelado['Carne moída'], pacote: null });
    guardar('ajustes · sem o pacote da carne', await s.ajustes.ler(u, null));
    await s.dito.mudarItem(u, null, { loja: c, item: d.congelado['Carne moída'], pacote: 2 });

    // ── uma ordem com a quantidade que a pessoa decidiu ──
    const doBrownie = { loja: n, item: de.brownie.item, quantidade: 16, motivo: 'Grupo ou excursão', soHoje: true };
    guardar('recusa · só mostra', await recusa(s.abre.abrir(u, null, { itens: [{ loja: n, item: de.brownie.item, fazer: 20, quantidade: 20 }] }, AGORA)));
    guardar('ordem · o brownie', await s.abre.abrirUma(u, null, doBrownie, AGORA));
    const comOBrownie = await ler();
    guardar('lista · com o brownie', comOBrownie);
    guardar('recusa · já aberta', await recusa(s.abre.abrirUma(gerente, n, doBrownie, AGORA)));

    // ── as da lista: uma que não abriu, ela sozinha depois, e o toque de novo ──
    const toque = doToque(comOBrownie.itens);
    expect(toque.itens).toHaveLength(7);
    const criar = s.ordens.criar.bind(s.ordens);
    const quebra = jest.spyOn(s.ordens, 'criar').mockImplementation((...a: any) => (a[2].fichaId === de.cebola.ficha ? Promise.reject(new Error('caiu no meio')) : (criar as any)(...a)));
    guardar('ordens · uma não abriu', await semLog(() => s.abre.abrir(u, null, toque, AGORA)));
    quebra.mockRestore();
    const faltaUma = await ler();
    guardar('lista · falta a cebola', faltaUma);
    expect(doToque(faltaUma.itens).itens).toEqual([expect.objectContaining(cebola)]);
    guardar('ordens · a que faltava', await s.abre.abrir(u, null, doToque(faltaUma.itens), AGORA));
    guardar('ordens · já estavam', await s.abre.abrir(u, null, toque, AGORA));
    guardar('lista · tudo aberto', await ler());
    guardar('item · burger-c, aberta', await daGaveta('burger-c'));

    // ── todas de uma vez ──
    await b.q('delete from ordem_producao where tenant_id = $1 and criado_por_id is not null', [d.t]);
    await b.q('delete from preparo_dia where tenant_id = $1 and dia = $2', [d.t, HOJE]);
    guardar('ordens · abertas', await s.abre.abrir(u, null, doToque((await ler()).itens), AGORA));
    guardar('lista · com as ordens', await ler());

    // ── uma loja que não respondeu não esconde a outra ──
    const deAgora = s.contas.deAgora.bind(s.contas);
    const semANorte = jest.spyOn(s.contas, 'deAgora').mockImplementation((t, loja, agora) => (loja.id === n ? Promise.reject(new Error('caiu no meio')) : deAgora(t, loja, agora)));
    guardar('lista · uma loja sem resposta', await semLog(ler));
    guardar('previsto · uma loja sem resposta', await semLog(() => s.tela.acertos(u, null, AGORA)));
    semANorte.mockRestore();
  });

  it('a loja que não prepara nada, a que acabou de começar e a que não abre hoje', async () => {
    const vazia = await b.novaEmpresa(['Loja Centro']);
    const dona = await vazia.pessoa('Dona', 'presidente');
    guardar('lista · nenhum item', await s.tela.lista(dona, null, AGORA));
    guardar('previsto · nenhum item', await s.tela.acertos(dona, null, AGORA));
    guardar('ajustes · nenhum item', await s.ajustes.ler(dona, null));

    const nova = await b.novaEmpresa(['Loja Sul']);
    const [sul] = nova.lojas;
    const quem = await nova.pessoa('Dona', 'presidente');
    await nova.pedidos(sul, nosUltimos(11, (k) => 60 + (k % 5)));
    const burger = await nova.preparado('Hambúrguer de 150 g', { rende: 5 });
    const batata = await nova.preparado('Batata cortada', { unidade: 'kg' });
    // A loja abriu há 11 dias, e só viu uma sexta.
    await nova.saiu(sul, burger.item, nosUltimos(11, (k) => 60 + k));
    await nova.saiu(sul, batata.item, nosUltimos(3, (k) => 9 + k / 10));
    const daNova = await s.tela.lista(quem, null, AGORA);
    guardar('lista · loja nova', daNova);
    expect([daNova.lojas[0].nova, daNova.itens.map((l) => l.situacao)]).toEqual([true, ['cedo', 'cedo']]);
    guardar('item · loja nova', await s.tela.item(quem, null, { loja: sul, item: burger.item }, AGORA));
    guardar('previsto · loja nova', await s.tela.acertos(quem, null, AGORA));

    await inserir(b.q, 'horario_especial', { tenant_id: nova.t, unidade_id: sul, data: HOJE, nome: 'Obra', funcionamento: 'fechada' });
    await b.q('delete from preparo_loja where tenant_id = $1', [nova.t]);
    const fechada = await s.tela.lista(quem, null, AGORA);
    guardar('lista · fechada hoje', fechada);
    expect([fechada.lojas[0].fechada, fechada.itens]).toEqual(['avisou', []]);
  });

  it('nomes compridos, dezenas de milhares e uma data hoje e outra amanhã: o que mais aperta a tela', async () => {
    const casa = await b.novaEmpresa(['Loja Centro', 'Loja da Avenida das Palmeiras, esquina com a praça da estação']);
    const [centro, palmeiras] = casa.lojas;
    const u = await casa.pessoa('Dona', 'presidente');
    const FESTIVAL = 'Festival de inverno na praça central, com show de encerramento';
    const sextasDe2026 = Object.fromEntries(Array.from({ length: 9 }, (_, k) => [somarDias('2026-06-12', -7 * k), 100]));
    const quintasDe2026 = Object.fromEntries(Array.from({ length: 9 }, (_, k) => [somarDias('2026-06-11', -7 * k), 100]));
    for (const loja of casa.lojas) await casa.pedidos(loja, { ...nosUltimos(70, () => 40), ...quintasDe2026, ...sextasDe2026, '2026-06-11': 163, '2026-06-12': 131 });
    await inserirVarias(b.q, 'evento_loja', [{ tenant_id: casa.t, unidade_id: null, nome: FESTIVAL, tipo: 'outro', dia: '2026-06-11', repete: 'ano' }]);

    const carne = await casa.insumo('Costela bovina desossada e congelada, em peças inteiras de fornecedor certificado', 1);
    await b.q("update item_estoque set unidade_medida = 'kg' where id = $1", [carne]);
    const itens = await Promise.all([
      grande(casa, 'Hambúrguer artesanal de costela com bacon defumado na casa, de 180 g', { nivel: 86_420, unidade: 'un', rende: 10, leva: { [carne]: 0.18 } }, '17:30'),
      grande(casa, 'Molho especial da casa com páprica defumada, alho assado e mostarda', { nivel: 12_345.6, unidade: 'kg', rende: 0.5 }, null),
      grande(casa, 'Feijão-tropeiro para o prato executivo do almoço de domingo', { nivel: 4_321, unidade: 'kg', rende: 20, rendeEm: 'porção' }, '11:00'),
    ]);
    await inserirVarias(b.q, 'preparo_item', casa.lojas.map((loja) => ({ tenant_id: casa.t, unidade_id: loja, item_id: carne, pacote: 12.5 })));
    const lista = await s.tela.lista(u, null, AGORA);
    guardar('lista · grande', lista);
    expect(lista.itens.map((l) => l.situacao).sort()).toEqual(['abrir', 'abrir', 'abrir', 'abrir', 'mostra', 'mostra']);
    expect(lista.lojas.map((l) => [l.dataDeHoje?.nome, l.dataDeHoje?.podeContar, l.dataDeAmanha?.nome])).toEqual(Array(2).fill([FESTIVAL, true, 'Dia dos Namorados']));
    guardar('item · grande, o hambúrguer', await s.tela.item(u, null, { loja: palmeiras, item: itens[0].item }, AGORA));
    guardar('item · grande, o molho', await s.tela.item(u, null, { loja: centro, item: itens[1].item }, AGORA));
    guardar('item · grande, o feijão', await s.tela.item(u, null, { loja: palmeiras, item: itens[2].item }, AGORA));
    guardar('previsto · grande', await s.tela.acertos(u, null, AGORA));
    guardar('ajustes · grande', await s.ajustes.ler(u, null));

    /** Um item em que a conta ganha de repetir a semana passada nas duas lojas: a semana boa e a fraca se alternam. Já provou ao vivo. */
    async function grande(da: Casa, nome: string, { nivel, ...o }: { nivel: number; unidade: string; rende: number; rendeEm?: string; leva?: Record<string, number> }, ate: string | null) {
      const i = await da.preparado(nome, o);
      const prato = await da.ficha(`Prato com ${nome}`, [{ nome, item: i.item, quantidade: 0.18 }]);
      await da.prato({ nome: `Prato com ${nome}`, ficha: prato, venda: 60 });
      for (const loja of da.lojas) {
        await da.saiu(loja, i.item, nosUltimos(70, (k) => nivel * (Math.floor((k - 1) / 7) % 2 ? 1.1 : 0.9)));
        for (const [k, vezes] of [1, 2, 3].entries()) await da.feita(loja, i.ficha, nivel * vezes, 40 * vezes, { unidade: o.unidade, dia: somarDias(HOJE, -4 - k) });
        await inserirVarias(b.q, 'preparo_item', [{ tenant_id: da.t, unidade_id: loja, item_id: i.item, pronto_ate: ate }]);
        await inserirVarias(b.q, 'preparo_previsao', Array.from({ length: 20 }, (_, k) => ({
          tenant_id: da.t, unidade_id: loja, item_id: i.item, dia: somarDias(HOJE, -(k + 1)), versao: VERSAO_DA_CONTA, unidade: o.unidade, dias: 8, media: nivel, previsto: nivel, folga: 10,
        })));
      }
      return i;
    }
  });
});
