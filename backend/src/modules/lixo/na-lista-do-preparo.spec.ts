import { somarDias } from '../perfil-cliente/calendario-regra';
import { diaFraco } from './lixo-na-tela';
import { usoPrevisto } from './lixo-vencendo.service';
import type { LotePrimeiro, MudancaLida } from './lixo.leitura';
import { mudancaDita, oQueAcho, repeteDito, semRegistroDito, topoDito, venceDito } from './lixo-textos';
import { doLixoNaLista, frear } from './na-lista-do-preparo';

// O QUE O LIXO MUDA NA LISTA DO PREPARO, o uso previsto de quem vai vencer e as frases: só conta e texto.
const TERCA = '2027-06-15';
const mudanca = (o: Partial<MudancaLida> = {}): MudancaLida => ({
  id: 'm', loja: 'l', item: 'molho', tipo: 'teste', situacao: 'teste', menos: 1.5, fazia: 12, diaSemana: 2, desde: TERCA, ate: '2027-06-29', versao: 1, nome: 'Molho', unidade: 'kg', texto: null, ...o,
});
const primeiro = (o: Partial<LotePrimeiro> = {}): LotePrimeiro => ({ lote: 'x', loja: 'l', item: 'frango', naoPreparar: true, codigo: 'F-20', validade: '2027-06-16', resta: 2, ...o });
const itens = [{ id: 'molho', validadeDias: 3 }, { id: 'frango', validadeDias: 2 }, { id: 'arroz', validadeDias: null }, { id: 'salada', validadeDias: 0 }];
const na = (o: { mudancas?: MudancaLida[]; primeiros?: LotePrimeiro[]; guardados?: [string, number][] }, dia = TERCA) =>
  doLixoNaLista({ mudancas: o.mudancas ?? [], primeiros: o.primeiros ?? [], guardados: new Map(o.guardados ?? []) }, itens, dia);

describe('o que o lixo muda na lista do preparo', () => {
  it('o teto vale no dia da mudança, desce para a receita inteira e desconta o que já foi feito', () => {
    const d = na({ mudancas: [mudanca()] });
    expect(frear(15, 1, 0, 'molho', d)).toEqual({ quantidade: 10, freio: { tipo: 'teste', teto: 10.5, menos: 1.5, ficou: false } });
    expect(frear(15, 0.5, 6, 'molho', d).quantidade).toBe(4.5);
    expect(frear(3, 0.5, 11, 'molho', d).quantidade).toBe(0);
    // A conta que já pede menos do que o teto vence, e ninguém é avisado de um freio que não houve.
    expect(frear(8, 0.5, 0, 'molho', d)).toEqual({ quantidade: 8, freio: null });
    expect(frear(15, 0.5, 0, 'molho', na({ mudancas: [mudanca()] }, somarDias(TERCA, 1)))).toEqual({ quantidade: 15, freio: null });
    expect(frear(15, 0.5, 0, 'arroz', d)).toEqual({ quantidade: 15, freio: null });
  });

  it('a mudança diz quanto fazer a menos, e nunca que o item sai: sem nada feito, fica ao menos uma receita', () => {
    const d = na({ mudancas: [mudanca({ menos: 11.9 })] });
    expect([frear(15, 1, 0, 'molho', d).quantidade, frear(15, 1, 1, 'molho', d).quantidade]).toEqual([1, 0]);
  });

  it('o lote marcado segura o item inteiro; só "usar primeiro", sem a marca, não segura nada', () => {
    expect(frear(7, 0.5, 0, 'frango', na({ primeiros: [primeiro()] }))).toEqual({ quantidade: 0, freio: { tipo: 'lote', codigo: 'F-20', validade: '2027-06-16', resta: 2 } });
    expect(frear(7, 0.5, 0, 'frango', na({ primeiros: [primeiro({ naoPreparar: false })] }))).toEqual({ quantidade: 7, freio: null });
    // Nada a fazer de qualquer jeito: o lote não é o motivo.
    expect(frear(0, 0.5, 0, 'frango', na({ primeiros: [primeiro()] })).freio).toBeNull();
  });

  it('o guardado de ontem conta enquanto a etiqueta vale: o que só dura o dia não passa para hoje', () => {
    expect([...na({ guardados: [['molho', 2], ['arroz', 1], ['salada', 3], ['outro', 9]] }).guardados]).toEqual([['molho', 2], ['arroz', 1]]);
  });
});

describe('quanto deve sair até vencer', () => {
  const conta = { id: 'frango', previsao: { valor: 9 } as any, amanha: { valor: 5 } as any };
  const vivo = { hoje: TERCA, saiuHoje: new Map([['frango', 4]]) };
  const d = { trabalho: TERCA, fechados: new Set<string>(), jaSaiu: 0 };

  it('hoje, só o que falta sair; amanhã, o previsto; depois, o ritmo do item', () => {
    const uso = usoPrevisto(() => 3, { conta, vivo }, d)!;
    expect([0, 1, 2].map((n) => uso(somarDias(TERCA, n)))).toEqual([5, 5, 3]);
    // Sem ritmo, vale o último previsto; sem nada, não se sabe.
    expect(usoPrevisto(null, { conta, vivo }, d)!(somarDias(TERCA, 2))).toBe(5);
    expect(usoPrevisto(null, { conta: { ...conta, previsao: null, amanha: null }, vivo }, d)).toBeNull();
    expect(usoPrevisto(null, null, d)).toBeNull();
  });

  it('o dia em que a loja não abre não usa nada, e o que já saiu a mais não vira uso negativo', () => {
    expect(usoPrevisto(() => 3, { conta, vivo }, { ...d, fechados: new Set([somarDias(TERCA, 1)]) })!(somarDias(TERCA, 1))).toBe(0);
    expect(usoPrevisto(() => 3, null, { ...d, jaSaiu: 8 })!(TERCA)).toBe(0);
  });
});

describe('o que se diz do lixo', () => {
  const dias = (...l: [string, number | null][]) => l.map(([dia, quanto]) => ({ dia, quanto }));
  const tercas = { motivo: 'Sobra do dia', toda: 2, dias: dias(['2027-05-25', 1.9], ['2027-06-01', 2.1], ['2027-06-08', 1.8]) };
  const alface = { motivo: 'Validade', toda: null, dias: dias(['2027-05-26', 2.7], ['2027-06-02', 2.4], ['2027-06-07', 3.1]) };

  it('separa o que os números mostram do que o Regem acha, com o dia da semana certo', () => {
    expect([repeteDito(tercas), repeteDito(alface)]).toEqual(['Toda terça, 3 seguidas. Sobra do dia.', '3 vezes em 30 dias. Validade.']);
    expect([topoDito({ repete: tercas }), topoDito({ repete: alface }), topoDito({ repete: null }), topoDito({ repete: { ...tercas, motivo: 'Validade', toda: 6 } })]).toEqual([
      'Sobra toda terça, há 3 semanas.', '3 vezes em 30 dias, sempre por validade.', 'Não vi repetição. Continuo olhando.', 'Validade: todo sábado, há 3 semanas.',
    ]);
    expect(mudancaDita(4, 'un', 6, ['2027-06-12', '2027-06-19'])).toBe('Fazer 4 un a menos nos próximos 2 sábados: 12/06 e 19/06.');
    expect([venceDito(0), venceDito(1), venceDito(3), semRegistroDito(1, null)]).toEqual(['Vence hoje', 'Vence amanhã', 'Vence em 3 dias', '1 dia sem nenhuma anotação. Isso não quer dizer que não teve lixo.']);
  });

  it('acha só com o que sabe: o que se compra, o que queimou, o que não tem ordem nem quantidade', () => {
    const acho = (o: Partial<Parameters<typeof oQueAcho>[0]>) => oQueAcho({ repete: tercas, unidade: 'kg', preparado: true, fazia: 12, diaFraco: false, ...o });
    expect(acho({ diaFraco: true })).toEqual(['A loja faz 12 kg toda terça, e é um dos dias em que menos sai. Pela conta, na terça, bastavam 10,1 kg.']);
    expect(acho({ fazia: null })[0]).toContain('falta a ordem de produção');
    expect(acho({ preparado: false })[0]).toContain('Vale comprar ou separar menos');
    expect(acho({ repete: alface, preparado: false })[0]).toContain('Duas entregas menores');
    expect(acho({ repete: { ...tercas, motivo: 'Preparo' } })[0]).toContain('o ponto da chapa');
    expect([acho({ repete: null }), acho({ repete: { ...tercas, motivo: 'Queda' } })]).toEqual([[], []]);
  });

  it('o dia fraco sai das últimas semanas, só com dias da semana bastantes', () => {
    const saiu = (semanas: number) => new Map(Array.from({ length: 7 * semanas }, (_, k) => [somarDias('2027-06-14', -k), [30, 12, 9, 14, 18, 25, 28][new Date(`${somarDias('2027-06-14', -k)}T12:00:00Z`).getUTCDay()]] as const));
    expect([1, 2, 5].map((s) => diaFraco(saiu(4), s))).toEqual([true, true, false]);
    expect(diaFraco(saiu(2), 2)).toBe(false);
  });
});
