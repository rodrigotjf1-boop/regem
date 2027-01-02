import { fechouHaPouco, terminaDepoisDoFechamento } from './horario-da-data';
import { entradasDaSacola, prazoDepoisDaPausa, terminaDepoisDaPausa } from './pausa-do-canal';
import { carimbarLinhas, quandoEntraram, semCarimbo, type Linha } from '../modules/cardapio/robo-pedido';
import { estavel, textoDoFechamento } from '../modules/cardapio/robo-pedido.service';

// D3 da noite de 22/12/2026 (a recomendada do levantamento): o cliente que já tinha itens no pedido quando a loja fechou
// termina até 10 minutos depois; quem começa depois do fechamento não entra. A loja do teste fecha à meia-noite e meia
// (a abertura vira o dia), como a loja-piloto.
const SEMANA = [0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, abre: '18:00', fecha: '00:30', ativo: true }));
// "Agora" em São Paulo (UTC−3).
const em = (dia: string, hhmm: string, s = '00') => new Date(`${dia}T${hhmm}:${s}-03:00`);

// O dono, 02/01/2027: "os clientes que já tinham iniciado seus pedidos, tudo bem terminarem" — e depois disso, ninguém passa.
describe('o pedido que começou antes da PAUSA (o mesmo prazo de 10 minutos)', () => {
  const pausa = { pausadoEm: em('2027-01-01', '22:49', '14').toISOString() };
  const fim = em('2027-01-01', '22:59', '14');

  it('o prazo conta do instante da pausa; passou, ou sem a hora dela, não há prazo', () => {
    expect(prazoDepoisDaPausa(pausa, em('2027-01-01', '22:50'))).toEqual({ pausouEm: new Date(pausa.pausadoEm), ate: fim });
    expect(prazoDepoisDaPausa(pausa, em('2027-01-01', '22:59', '13'))).not.toBeNull();
    expect(prazoDepoisDaPausa(pausa, fim)).toBeNull();
    for (const semHora of [null, undefined, { pausadoEm: null }, { pausadoEm: 'x' }]) expect(prazoDepoisDaPausa(semHora as any, em('2027-01-01', '22:50'))).toBeNull();
  });

  it('termina quem pôs algum item na hora antes da pausa; quem começou depois dela, ou largou a sacola à tarde, não', () => {
    const agora = em('2027-01-01', '22:55');
    expect(terminaDepoisDaPausa(pausa, [em('2027-01-01', '22:40')], agora)).toEqual({ pausouEm: new Date(pausa.pausadoEm), ate: fim });
    expect(terminaDepoisDaPausa(pausa, [em('2027-01-01', '22:40').toISOString(), em('2027-01-01', '22:54').toISOString()], agora)).not.toBeNull();
    expect(terminaDepoisDaPausa(pausa, [em('2027-01-01', '22:50')], agora)).toBeNull();
    expect(terminaDepoisDaPausa(pausa, [em('2027-01-01', '19:00')], agora)).toBeNull();
    expect(terminaDepoisDaPausa(pausa, [], agora)).toBeNull();
    expect(terminaDepoisDaPausa(pausa, [em('2027-01-01', '22:40')], em('2027-01-01', '23:05'))).toBeNull(); // passou dos 10 minutos
    expect(terminaDepoisDaPausa(null, [em('2027-01-01', '22:40')], agora)).toBeNull();
  });

  it('a sacola do site diz há quantos segundos cada item entrou; o que não é número de segundos fica de fora', () => {
    const agora = em('2027-01-01', '22:55');
    expect(entradasDaSacola([900, 0, 12.4], agora)).toEqual([em('2027-01-01', '22:40'), agora, em('2027-01-01', '22:54', '48')]);
    expect(entradasDaSacola([-5, Infinity, NaN, '900', null, 90_000], agora)).toEqual([]);
    for (const torto of [undefined, null, 900, '900', { 0: 900 }]) expect(entradasDaSacola(torto, agora)).toEqual([]);
    expect(entradasDaSacola(Array(5000).fill(1), agora)).toHaveLength(100);
  });

  it('o que o atendente diz: a hora da pausa e o último minuto', () => {
    expect(textoDoFechamento({ fechouEm: new Date(pausa.pausadoEm), ate: fim, pausa: true })).toBe(
      'A loja pausou os pedidos às 22:49, mas este pedido começou antes: dá para terminar até 22:58. Diga isso ao cliente numa frase e siga sem demora para fechar o pedido.',
    );
  });
});

describe('o pedido que começou antes do fechamento (D3)', () => {
  it('fechouHaPouco: o fim do minuto do fechamento, só nos 10 minutos depois dele', () => {
    // 00:30:30 ainda é o minuto do fechamento (a abertura vale até 00:30:59): aberta, nada a tolerar.
    expect(fechouHaPouco(SEMANA, [], em('2026-12-23', '00:30', '30'))).toBeNull();
    const fechou = em('2026-12-23', '00:31');
    expect(fechouHaPouco(SEMANA, [], em('2026-12-23', '00:31'))).toEqual(fechou);
    expect(fechouHaPouco(SEMANA, [], em('2026-12-23', '00:35'))).toEqual(fechou);
    expect(fechouHaPouco(SEMANA, [], em('2026-12-23', '00:40', '59'))).toEqual(fechou);
    expect(fechouHaPouco(SEMANA, [], em('2026-12-23', '00:41'))).toBeNull(); // passou dos 10 minutos
    expect(fechouHaPouco(SEMANA, [], em('2026-12-22', '21:00'))).toBeNull(); // aberta
    expect(fechouHaPouco(SEMANA, [], em('2026-12-22', '17:55'))).toBeNull(); // antes de abrir: não fechou "há pouco"
  });

  it('fechouHaPouco: a que fecha no mesmo dia e a que fecha à meia-noite em ponto', () => {
    const ate23 = [{ dia: 2, abre: '18:00', fecha: '23:00', ativo: true }]; // terça
    expect(fechouHaPouco(ate23, [], em('2026-12-22', '23:05'))).toEqual(em('2026-12-22', '23:01'));
    // sexta 18:00–00:00: a abertura vira o dia; às 00:05 de sábado, fechou às 00:01 de sábado (achada às 23:55 de sexta)
    const ateMeiaNoite = [{ dia: 5, abre: '18:00', fecha: '00:00', ativo: true }];
    expect(fechouHaPouco(ateMeiaNoite, [], em('2026-12-26', '00:05'))).toEqual(em('2026-12-26', '00:01'));
  });

  it('fechouHaPouco: sem horário cadastrado é o dia inteiro — nunca fecha, nada a tolerar', () => {
    expect(fechouHaPouco([], [], em('2026-12-23', '00:35'))).toBeNull();
    expect(fechouHaPouco(null, null, em('2026-12-23', '00:35'))).toBeNull();
  });

  it('terminaDepoisDoFechamento: algum item entrou na hora antes de fechar; depois dele ou o carrinho largado, não', () => {
    const fechou = em('2026-12-23', '00:31');
    expect(terminaDepoisDoFechamento(fechou, [em('2026-12-23', '00:20').toISOString()])).toBe(true);
    expect(terminaDepoisDoFechamento(fechou, [em('2026-12-23', '00:31')])).toBe(true); // no limite
    expect(terminaDepoisDoFechamento(fechou, [em('2026-12-23', '00:33').toISOString()])).toBe(false); // começou depois
    expect(terminaDepoisDoFechamento(fechou, [em('2026-12-22', '22:00').toISOString()])).toBe(false); // largado à noite
    expect(terminaDepoisDoFechamento(fechou, [em('2026-12-22', '23:31').toISOString()])).toBe(true); // a hora antes, no limite
    // um item antigo, um depois e um antes do fechamento: vale o de antes
    expect(
      terminaDepoisDoFechamento(fechou, [em('2026-12-22', '22:00').toISOString(), em('2026-12-23', '00:35').toISOString(), em('2026-12-23', '00:10').toISOString()]),
    ).toBe(true);
    expect(terminaDepoisDoFechamento(fechou, [])).toBe(false);
    expect(terminaDepoisDoFechamento(fechou, ['não é data', null, undefined])).toBe(false);
    expect(terminaDepoisDoFechamento(null, [em('2026-12-23', '00:20')])).toBe(false); // não fechou há pouco
  });

  it('o carimbo das linhas: a que já estava guarda o dela, a nova leva o agora; a conferência do "nada mudou" não o vê', () => {
    const agora = em('2026-12-23', '00:20');
    const linha = (n: number, produtoId: string, extra: Partial<Linha> = {}): Linha => ({
      linha: n, produtoId, variacaoId: null, complementos: [], quantidade: 1, observacao: null, ...extra,
    });
    const antes = [linha(1, 'p-burger', { em: '2026-12-23T03:10:00.000Z' })];
    const novas = carimbarLinhas([{ ...linha(1, 'p-burger'), quantidade: 2 }, linha(2, 'p-coca')], antes, agora);
    expect(novas.map((l) => l.em)).toEqual(['2026-12-23T03:10:00.000Z', agora.toISOString()]);
    // na mesma linha, outro produto: é item novo
    expect(carimbarLinhas([linha(1, 'p-coca')], antes, agora)[0].em).toBe(agora.toISOString());
    expect(quandoEntraram(novas)).toEqual(['2026-12-23T03:10:00.000Z', agora.toISOString()]);
    expect(quandoEntraram(null)).toEqual([]);
    // o mesmo item, com e sem o carimbo: igual para a conferência do "nada mudou"
    expect(estavel(semCarimbo(antes))).toBe(estavel(semCarimbo([linha(1, 'p-burger')])));
    expect(estavel(semCarimbo(antes))).not.toBe(estavel(semCarimbo([linha(1, 'p-burger', { quantidade: 2 })])));
  });

  it('o que o atendente diz: a hora em que fechou e o último minuto para terminar', () => {
    const fechouEm = em('2026-12-23', '00:31');
    const texto = textoDoFechamento({ fechouEm, ate: new Date(fechouEm.getTime() + 10 * 60_000) });
    expect(texto).toBe(
      'A loja fechou às 00:30, mas este pedido começou antes: dá para terminar até 00:40. Diga isso ao cliente numa frase e siga sem demora para fechar o pedido.',
    );
  });
});
