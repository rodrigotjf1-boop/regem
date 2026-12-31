import { somarDias } from '../perfil-cliente/calendario-regra';
import { ABERTAS, EM_TESTE, HOJE, itensDoDesenho, lojaDoDesenho, NUMEROS_DO_DESENHO } from './desenho-do-preparo.teste-spec';
import {
  arredondar, contextoDe, dataDoDia, diaDaProva, efeitoDaChuva, erroDoDia, MENOR_PARTE, oQueJaSei, parecidos, parteDoDia, pioresDias, precisou, prever, quantoFalta, refazer,
  resumir, SEM_PROVA, semanaPassada, situacaoDaConta, type DiaDoItem, type LojaDoPreparo, type Prova, type SerieDoItem,
} from './dias-parecidos';
import { comecarAs, pacotesParaTirar, quantoFazer, situacaoDoPreparo } from './quanto-fazer';

const LOJA: LojaDoPreparo = { pedidos: new Map(), primeiroDia: null, fechados: new Set(), datas: new Map(), chuva: new Set(), marcas: [], comChuvaEDatas: true };
const dia = (saiu: number, acabouAs: string | null = null, parte: number | null = null): DiaDoItem => ({ saiu, acabouAs, parte });
/** Uma série em que o mesmo dia da semana de `hoje` saiu com estes valores, da semana passada para trás. */
function serieDe(hoje: string, valores: (number | DiaDoItem)[], desde?: string): SerieDoItem {
  const dias = new Map(valores.map((v, i) => [somarDias(hoje, -7 * (i + 1)), typeof v === 'number' ? dia(v) : v] as const));
  return { id: 'x', unidade: 'un', desde: desde ?? somarDias(hoje, -7 * valores.length), dias };
}
const GANHOU: Prova = { n: 20, conta: 0.1, semana: 0.2, porDia: 1 };

describe('as contas do desenho aprovado', () => {
  const itens = itensDoDesenho();

  it.each(NUMEROS_DO_DESENHO)('%s dá os números do protótipo', (id, situacao, fazer, previsto, comeca, n, conta, semana, quatro) => {
    const x = itens.find((i) => i.id === id)!;
    const p = prever(x.serie, x.contexto, HOJE);
    const prova = resumir(refazer(x.serie, x.contexto, HOJE));
    const f = p && quantoFazer(p.valor, x.item.folga, { tem: x.tem, saiuHoje: 0, aCaminho: 0 }, x.item.passo);
    const daConta = situacaoDaConta(prova, EM_TESTE.includes(id) ? SEM_PROVA : GANHOU);
    expect(p?.valor ?? null).toEqual(previsto === null ? null : expect.closeTo(previsto, 9));
    expect(f?.quantidade ?? null).toBe(fazer);
    expect(f && comecarAs(x.item.pronto, { base: x.item.base, cada: x.item.cada, ordens: 9 }, f.quantidade)).toBe(comeca);
    expect(situacaoDoPreparo({ temOrdem: ABERTAS.includes(id), fazer: f, conta: daConta, receita: true })).toBe(situacao);
    expect([prova.n, prova.conta, prova.semana]).toEqual([n, expect.closeTo(conta, 9), expect.closeTo(semana, 9)]);
    expect(resumir(refazer(x.serie, x.contexto, HOJE, 4)).conta).toBeCloseTo(quatro, 9);
  });

  it('mede a chuva de cada loja, e diz em que dias mais errou', () => {
    expect(efeitoDaChuva(contextoDe(lojaDoDesenho('c')), HOJE)).toEqual({ vezes: 11, variacao: expect.closeTo(-0.10400525895666057, 9) });
    expect(efeitoDaChuva(contextoDe(lojaDoDesenho('n')), HOJE)).toEqual({ vezes: 11, variacao: expect.closeTo(0.07665762878974602, 9) });
    const piores = pioresDias(itens.map((x) => refazer(x.serie, x.contexto, HOJE)));
    expect(piores.map((p) => [p.dia, p.erro])).toEqual([
      ['2027-05-09', expect.closeTo(0.25911665633786984, 9)],
      ['2027-04-21', expect.closeTo(0.19940929756564466, 9)],
      ['2027-05-27', expect.closeTo(0.18552849521582362, 9)],
    ]);
  });

  it('diz quantos pacotes tirar do freezer para amanhã', () => {
    const amanha = somarDias(HOJE, 1);
    const tirar = (id: string, porUnidade: number, tem: number, pacote: number) => {
      const x = itens.find((i) => i.id === id)!;
      const previsto = prever(x.serie, x.contexto, amanha)!.valor;
      return pacotesParaTirar({ usos: [{ porUnidade, previsto, folga: (previsto * x.item.folga) / 100 }], tem, pacote });
    };
    expect([tirar('burger-c', 0.15, 3, 2), tirar('burger-n', 0.15, 2, 2)]).toEqual([11, 7]);
    expect([tirar('burger-c', 1, 24, 12), tirar('burger-n', 1, 12, 12)]).toEqual([12, 8]);
  });

  it('amanhã tem uma data que a loja viveu poucas vezes: só entra na conta se a pessoa mandar', () => {
    const amanha = somarDias(HOJE, 1);
    const x = itens.find((i) => i.id === 'burger-c')!;
    // No ano passado a loja vendeu a mais no mesmo dia; é uma vez só.
    const [ano, antes] = ['2026-06-12', new Map(x.contexto.loja.pedidos)];
    antes.set(ano, 200);
    for (let k = 1; k <= 8; k++) antes.set(somarDias(ano, -7 * k), 100);
    const loja = { ...x.contexto.loja, pedidos: antes, primeiroDia: '2026-01-01', datas: new Map([...x.contexto.loja.datas, [ano, [{ nome: 'Dia dos Namorados', familia: 'Dia dos Namorados' }]]]) };
    expect(dataDoDia(contextoDe(loja), amanha)).toEqual({ nome: 'Dia dos Namorados', vezes: 1, variacao: 1, vale: false, podeContar: true });
    const sem = prever(x.serie, contextoDe(loja), amanha)!;
    expect(sem.data).toBeNull();
    const mandou = contextoDe({ ...loja, marcas: [{ tipo: 'contar', dia: amanha, itemId: null, motivo: '', sabidoEm: HOJE }] });
    const com = prever(x.serie, mandou, amanha)!;
    expect(com.data).toMatchObject({ nome: 'Dia dos Namorados', vezes: 1, variacao: 1 });
    expect(com.valor).toBeCloseTo(sem.valor * 2, 9);
  });
});

describe('os dias parecidos', () => {
  const hoje = '2027-03-19';

  it('com menos de 3 não inventa número, e diz quantos faltam e desde quando dá', () => {
    const serie = serieDe(hoje, [40, 44]);
    expect(prever(serie, contextoDe(LOJA), hoje)).toBeNull();
    expect(quantoFalta(serie, LOJA, hoje)).toEqual({ vistos: 2, faltam: 1, valeEm: '2027-03-26' });
    expect(situacaoDaConta(resumir(refazer(serie, contextoDe(LOJA), hoje)), SEM_PROVA)).toBe('cedo');
    // A data que já se sabe que vem não conta como mais um dia visto.
    const comData = { ...LOJA, datas: new Map([[hoje, [{ nome: 'Festa', familia: 'f' }]]]) };
    expect(quantoFalta(serie, comData, hoje).valeEm).toBe('2027-04-02');
  });

  it('o dia fechado não é zero: sai da conta, e a semana passada é a última em que a loja abriu', () => {
    const serie = serieDe(hoje, [0, 40, 50, 60]);
    const fechada = { ...LOJA, fechados: new Set([somarDias(hoje, -7)]) };
    expect(prever(serie, contextoDe(LOJA), hoje)!.valor).toBe(37.5);
    expect(prever(serie, contextoDe(fechada), hoje)!.valor).toBe(50);
    expect(semanaPassada(serie, fechada, hoje)).toEqual({ dia: somarDias(hoje, -14), saiu: 40 });
    expect(parecidos(serie, fechada, hoje)[0].fora).toEqual({ tipo: 'fechada', nome: 'A loja não abriu' });
    expect(diaDaProva(serie, contextoDe(fechada), somarDias(hoje, -7))).toBeNull();
  });

  it('o dia em que acabou cedo não ensina a fazer menos: completa pela hora ou, sem medida, fica de fora', () => {
    const inteiros = prever(serieDe(hoje, [100, 100, 100, 100]), contextoDe(LOJA), hoje)!.valor;
    const comMedida = serieDe(hoje, [dia(80, '21:30', 0.8), 100, 100, 100]);
    expect(precisou(comMedida, somarDias(hoje, -7))).toBe(100);
    expect(prever(comMedida, contextoDe(LOJA), hoje)!.valor).toBe(inteiros);
    const semMedida = serieDe(hoje, [dia(80, '21:30'), 100, 100, 100]);
    expect(prever(semMedida, contextoDe(LOJA), hoje)).toMatchObject({ n: 3, valor: inteiros });
    expect(parecidos(semMedida, LOJA, hoje)[0].fora?.tipo).toBe('acabou');
    // Quem repete a semana passada repete o que saiu, e não o que faltou.
    expect(semanaPassada(comMedida, LOJA, hoje)?.saiu).toBe(80);
  });

  it('o dia que acabou logo depois de abrir não vira uma venda enorme: um dia de 5% no meio de 8 comuns não muda a previsão', () => {
    const hoje = '2027-06-11';
    const comuns = [40, 42, 38, 41, 39, 40, 43, 37];
    const montar = (terceiro: DiaDoItem | null): SerieDoItem => ({
      id: 'x', unidade: 'un', desde: '2027-01-04',
      // Nove sextas: a do meio é a que acabou cedo, e a janela é de 9 semanas para as 8 comuns continuarem lá.
      dias: new Map([...comuns.slice(0, 4), null, ...comuns.slice(4)].flatMap((v, i): [string, DiaDoItem][] => {
        const d = v === null ? terceiro : dia(v);
        return d ? [[somarDias(hoje, -7 * (i + 1)), d]] : [];
      })),
    });
    const prevista = (d: DiaDoItem) => prever(montar(d), contextoDe(LOJA), hoje, 9)!;
    // Saíram 3 até as 18:20, quando costuma ter saído 5% do dia: completar daria 60.
    const cedo = prevista(dia(3, '18:20', 0.05));
    expect(cedo).toMatchObject({ n: 8, valor: 40 });
    const [quinto] = parecidos(montar(dia(3, '18:20', 0.05)), LOJA, hoje, 9).filter((p) => p.acabouAs);
    expect(quinto).toMatchObject({ precisou: null, fora: { tipo: 'acabou', nome: 'Acabou cedo, e não sei quanto faltou' } });
    // E o próprio dia não mede a conta: não entra na prova.
    expect(diaDaProva(montar(dia(3, '18:20', 0.05)), contextoDe(LOJA), quinto.dia, 40)).toBeNull();
    // Na metade do dia já dá para completar, e um triz antes dela ainda não.
    expect(prevista(dia(20, '20:00', MENOR_PARTE))).toMatchObject({ n: 9, valor: 40 });
    expect(prevista(dia(20, '19:59', MENOR_PARTE - 0.001)).n).toBe(8);
  });

  it('o "acabou cedo" que só se soube depois não muda a conta dos dias de antes', () => {
    const hoje = '2027-06-11';
    const acabou = somarDias(hoje, -14);
    const serie = (sabidoEm?: string): SerieDoItem => ({
      id: 'x', unidade: 'un', desde: '2027-01-04',
      dias: new Map(Array.from({ length: 12 }, (_, i) => i + 1).map((k): [string, DiaDoItem] => [somarDias(hoje, -7 * k), k === 2 ? { ...dia(20, '20:00', 0.5), sabidoEm } : dia(40)])),
    });
    const c = contextoDe(LOJA);
    // Na sexta seguinte ninguém tinha contado: valeu o que saiu. Uma semana depois já se sabia, e o dia vale 40.
    expect(prever(serie(somarDias(acabou, 8)), c, somarDias(acabou, 7))?.valor).toBe(37.5);
    expect(prever(serie(somarDias(acabou, 8)), c, hoje)?.valor).toBe(40);
    expect(prever(serie(), c, somarDias(acabou, 7))?.valor).toBe(40);
    // O que a loja precisou naquele dia, para medir o erro, é o que se sabe hoje.
    expect(precisou(serie(somarDias(acabou, 8)), acabou)).toBe(40);
  });

  it('não olha o futuro: mudar a venda do dia, ou de depois, não muda a previsão dele', () => {
    const x = itensDoDesenho().find((i) => i.id === 'burger-c')!;
    const alvo = '2027-05-20';
    const antes = prever(x.serie, contextoDe(x.contexto.loja), alvo);
    const mudada = { ...x.serie, dias: new Map(x.serie.dias) };
    const pedidos = new Map(x.contexto.loja.pedidos);
    for (let d = alvo; d < HOJE; d = somarDias(d, 1)) {
      mudada.dias.set(d, dia(9999));
      pedidos.set(d, 9999);
    }
    const loja: LojaDoPreparo = {
      ...x.contexto.loja,
      pedidos,
      // O que alguém só contou depois também não vale para trás.
      marcas: [{ tipo: 'fora', dia: '2027-05-13', itemId: null, motivo: 'Festa', sabidoEm: alvo }],
      chuva: new Set([...x.contexto.loja.chuva, '2027-06-01', '2027-06-05', '2027-06-06']),
    };
    expect(antes).not.toBeNull();
    expect(prever(mudada, contextoDe(loja), alvo)).toEqual(antes);
    // No dia seguinte ao aviso, o dia tirado já fica de fora.
    expect(parecidos(mudada, loja, '2027-05-27').find((p) => p.dia === '2027-05-13')?.fora).toEqual({ tipo: 'tirado', nome: 'Festa' });
  });

  it('o dia tirado só de um item continua valendo para os outros', () => {
    const marcas = [{ tipo: 'fora' as const, dia: somarDias(hoje, -7), itemId: 'x', motivo: 'Grupo ou excursão', sabidoEm: somarDias(hoje, -7) }];
    const serie = serieDe(hoje, [90, 50, 50, 50]);
    expect(prever(serie, contextoDe({ ...LOJA, marcas }), hoje)!.valor).toBe(50);
    expect(prever({ ...serie, id: 'y' }, contextoDe({ ...LOJA, marcas }), hoje)!.valor).toBe(60);
  });

  it('a chuva só entra depois de 3 vezes; desligada, o dia de chuva vale como um dia comum', () => {
    const pedidos = new Map<string, number>();
    for (let i = 1; i <= 150; i++) pedidos.set(somarDias(hoje, -i), 100);
    const chuvas = [somarDias(hoje, -8), somarDias(hoje, -16), somarDias(hoje, -24)];
    for (const d of chuvas) pedidos.set(d, 80);
    const serie = serieDe(hoje, [50, 50, 50, 50, 50]);
    const com = (vezes: number, comChuvaEDatas = true): LojaDoPreparo => ({ ...LOJA, pedidos, primeiroDia: somarDias(hoje, -150), chuva: new Set([hoje, ...chuvas.slice(0, vezes)]), comChuvaEDatas });
    expect(prever(serie, contextoDe(com(2)), hoje)).toMatchObject({ valor: 50, chuva: null });
    expect(prever(serie, contextoDe(com(3)), hoje)).toMatchObject({ valor: expect.closeTo(40, 9), chuva: { vezes: 3, soma: expect.closeTo(-10, 9) } });
    expect(prever(serie, contextoDe(com(3, false)), hoje)).toMatchObject({ valor: 50, chuva: null });
    const choveuNaSemanaPassada = { ...com(3), chuva: new Set([somarDias(hoje, -7)]) };
    expect(parecidos(serie, choveuNaSemanaPassada, hoje)[0].fora?.tipo).toBe('chuva');
    expect(parecidos(serie, { ...choveuNaSemanaPassada, comChuvaEDatas: false }, hoje)[0].fora).toBeNull();
  });
});

describe('a prova e a parte do dia', () => {
  it('só oferece o que ganha nos 60 dias refeitos e também ao vivo', () => {
    const perdeu: Prova = { n: 20, conta: 0.2, semana: 0.1, porDia: 1 };
    expect(situacaoDaConta({ ...GANHOU, n: 13 }, GANHOU)).toBe('cedo');
    expect(situacaoDaConta(perdeu, GANHOU)).toBe('mostra');
    expect(situacaoDaConta(GANHOU, { ...GANHOU, n: 13 })).toBe('vivo');
    expect(situacaoDaConta(GANHOU, perdeu)).toBe('mostra');
    expect(situacaoDaConta(GANHOU, GANHOU)).toBe('oferece');
    // Empatar não é ganhar.
    expect(situacaoDaConta({ ...GANHOU, semana: 0.1 }, GANHOU)).toBe('mostra');
  });

  it('a previsão gravada de manhã é a que se compara, e não a refeita', () => {
    const hoje = '2027-03-19';
    const serie = { ...serieDe(hoje, [40, 40, 40, 40]), dias: new Map([...serieDe(hoje, [40, 40, 40, 40]).dias, [hoje, dia(50)]]) };
    expect(diaDaProva(serie, contextoDe(LOJA), hoje, 48)).toEqual({ dia: hoje, previsto: 48, precisou: 50, semanaPassada: 40, acabouAs: null });
    expect(diaDaProva(serie, contextoDe(LOJA), hoje)!.previsto).toBe(40);
  });

  it('sem nada saindo não há prova, e o dia sem saída não tem tamanho de erro', () => {
    expect(resumir([{ dia: 'd', previsto: 0, precisou: 0, semanaPassada: 0, acabouAs: null }])).toEqual(SEM_PROVA);
    expect(erroDoDia({ previsto: 10, precisou: 0 })).toBeNull();
    expect(erroDoDia({ previsto: 10, precisou: 12 })).toEqual({ parte: expect.closeTo(1 / 6, 9), lado: expect.closeTo(0.2, 9) });
  });

  it('a parte do dia até a hora sai de 3 dias parecidos ou mais, e nunca de menos da metade do dia', () => {
    const hoje = '2027-03-19';
    const dias = (ate: number[]) => new Map(ate.map((a, i) => [somarDias(hoje, -7 * (i + 1)), { ate: a, total: 100 }] as const));
    expect(parteDoDia(dias([80, 90, 85]), hoje, LOJA)).toBeCloseTo(0.85, 9);
    expect(parteDoDia(dias([80, 90]), hoje, LOJA)).toBeNull();
    expect(parteDoDia(dias([20, 30, 25]), hoje, LOJA)).toBeNull();
    const fechada = { ...LOJA, fechados: new Set([somarDias(hoje, -7)]) };
    expect(parteDoDia(dias([80, 90, 85]), hoje, fechada)).toBeNull();
  });

  it('arredonda do jeito que se conta', () => {
    expect([arredondar(12.4, 'un'), arredondar(12.44, 'kg'), arredondar(0.3456, 'Litro'), arredondar(812.6, 'g')]).toEqual([12, 12.4, 0.346, 813]);
  });
});

describe('a loja que acabou de começar', () => {
  it('diz de cada dia da semana quantos já viu e quando passa a valer', () => {
    const loja: LojaDoPreparo = { ...lojaDoDesenho('c'), primeiroDia: '2027-05-24' };
    const sei = Object.fromEntries(oQueJaSei({ ...loja, datas: new Map([...loja.datas].filter(([d]) => d !== '2027-06-10')) }, HOJE).map((s) => [s.diaDaSemana, [s.vistos, s.valeEm]]));
    expect(sei).toEqual({ 0: [2, '2027-06-20'], 1: [3, null], 2: [3, null], 3: [2, '2027-06-23'], 4: [2, '2027-06-24'], 5: [1, '2027-07-02'], 6: [2, '2027-06-26'] });
  });

  it('o dia da semana em que a loja não abre não promete data', () => {
    const hoje = '2027-03-19';
    const segundas = [4, 11, 18, 25, 32].map((n) => somarDias(hoje, -n));
    const s = oQueJaSei({ ...LOJA, primeiroDia: somarDias(hoje, -60), fechados: new Set([...segundas, ...[39, 46, 53, 60].map((n) => somarDias(hoje, -n))]) }, hoje);
    expect(s.find((x) => x.diaDaSemana === 1)).toEqual({ diaDaSemana: 1, vistos: 0, valeEm: null, fechada: true });
  });
});
