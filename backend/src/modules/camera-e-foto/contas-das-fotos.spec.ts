import { somarDias } from '../../common/data';
import {
  acabam, acabamAntes, asSemanas, caiHa, doMesDeAgora, faltaNa, oQueNaoBate, parte, podeLer, reservaDe, situacaoDaFoto, ultimoDiaDoMes, type FotoConferida, type Resposta,
} from './contas-das-fotos';
import { franquiaDasCapacidades, lerConferencia, sabeConferir } from './leitura-da-foto';
import { doPrototipoDaFoto } from './prototipo-da-foto.teste-spec';

// AS CONTAS DAS FOTOS contra o SCRIPT DO DESENHO: as situações, o que não bate, a queda por semana e o dia em que as fotos acabam saem daqui com
// os mesmos valores. Depois, o que o desenho não tem: a dúvida que nunca vira "diferente", a semana sem foto e a parte que fica para os outros usos.

const P = doPrototipoDaFoto();
const DE: Record<string, Resposta> = { '1': 'sim', '0': 'nao', null: 'nao_da_para_ver' };
const doDesenho = (f: any): FotoConferida => ({ pontos: P.modelos[f.m].pontos, respostas: f.r ? f.r.map((x: unknown) => DE[String(x)]) : null, repetida: f.rep ?? null });
const foto = (respostas: Resposta[] | null, x: Partial<FotoConferida> = {}): FotoConferida => ({ pontos: (respostas ?? ['', '']).map((_, i) => `Ponto ${i + 1}`), respostas, repetida: null, ...x });

describe('as fotos do desenho', () => {
  it('cada foto sai com a situação e a conta de pontos que a página mostra', () => {
    expect(P.fotos).toHaveLength(10);
    expect(P.fotos.map((f) => [f.id, situacaoDaFoto(doDesenho(f)), faltaNa(doDesenho(f)).length])).toEqual(P.contas.fotos);
  });

  it('"o que não bate" é a frase do desenho, na diferente, na repetida e na igual', () => {
    const iguaisAoDesenho = P.fotos.filter((f) => situacaoDaFoto(doDesenho(f)) !== 'escura');
    expect(iguaisAoDesenho).toHaveLength(9);
    for (const f of iguaisAoDesenho) expect([f.id, oQueNaoBate(doDesenho(f), P.hoje)]).toEqual([f.id, P.oQueMudou(f)]);
  });

  it('a que não deu para ver não diz por quê: o Regem não sabe se saiu escura', () => {
    expect(oQueNaoBate(foto(['nao_da_para_ver', 'nao_da_para_ver']), P.hoje)).toBe('Não deu para ver nenhum ponto');
    expect(oQueNaoBate(foto(['sim', 'nao_da_para_ver']), P.hoje)).toBe('Não deu para ver: ponto 2');
  });

  it('as semanas e a queda são as do desenho', () => {
    const doLado = (L: [number, number][]) => L.map(([iguais, total]) => ({ iguais, total }));
    expect([doLado(P.semanas.c).map(parte), doLado(P.semanas.n).map(parte), caiHa(doLado(P.semanas.c)), caiHa(doLado(P.semanas.n))]).toEqual(P.contas.semanas);
    expect(P.contas.semanas).toEqual([[90, 90, 90, 90].map(() => expect.any(Number)), [90, 85, 75, 68], expect.any(Number), 3]);
  });

  it('as fotos do mês acabam no dia que o desenho diz', () => {
    expect(acabam({ mes: P.hoje.slice(0, 7), usados: P.usadas, total: P.cota }, P.hoje)).toBe(P.contas.acabam);
  });
});

describe('a situação de uma foto', () => {
  it('na dúvida nunca é "diferente"; um ponto diferente vale mais que a dúvida no outro', () => {
    expect(situacaoDaFoto(foto(['sim', 'nao_da_para_ver']))).toBe('escura');
    expect(situacaoDaFoto(foto(['nao_da_para_ver', 'nao']))).toBe('diferente');
    expect(faltaNa(foto(['nao_da_para_ver', 'nao']))).toEqual(['Ponto 2']);
  });

  it('a que ainda não foi lida espera; a que não vai ser lida diz; a repetida nem é lida; "está certo assim" sai da conta', () => {
    expect(situacaoDaFoto(foto(null))).toBe('esperando');
    expect(situacaoDaFoto(foto(null, { desistiu: true }))).toBe('sem_leitura');
    expect(situacaoDaFoto(foto(null, { repetida: '2027-07-09' }))).toBe('repetida');
    expect(situacaoDaFoto(foto(['nao'], { estaCerta: true }))).toBe('fora');
  });

  it('a repetida do ano passado diz o ano', () => {
    expect(oQueNaoBate(foto(null, { repetida: '2027-12-20' }), '2028-01-05')).toBe('É a mesma de segunda, 20/12/2027');
  });
});

describe('a semana', () => {
  const hoje = '2027-07-12';
  it('conta só a igual e a diferente, de sete em sete dias, terminando hoje', () => {
    const fotos = [
      { dia: hoje, situacao: 'igual' as const }, { dia: somarDias(hoje, -6), situacao: 'diferente' as const }, { dia: somarDias(hoje, -7), situacao: 'igual' as const },
      { dia: hoje, situacao: 'repetida' as const }, { dia: hoje, situacao: 'escura' as const }, { dia: hoje, situacao: 'esperando' as const }, { dia: hoje, situacao: 'fora' as const },
      { dia: somarDias(hoje, 1), situacao: 'igual' as const }, { dia: somarDias(hoje, -28), situacao: 'igual' as const },
    ];
    expect(asSemanas(fotos, hoje)).toEqual([{ iguais: 0, total: 0 }, { iguais: 0, total: 0 }, { iguais: 1, total: 1 }, { iguais: 1, total: 2 }]);
  });

  it('a semana sem foto não tem parte, e interrompe a queda', () => {
    expect(parte({ iguais: 0, total: 0 })).toBeNull();
    const s = (iguais: number, total: number) => ({ iguais, total });
    expect(caiHa([s(9, 10), s(0, 0), s(8, 10), s(7, 10)])).toBe(1);
    expect(caiHa([s(9, 10), s(9, 10)])).toBe(0);
    expect(caiHa([])).toBe(0);
  });
});

describe('as fotos do mês', () => {
  const f = (usados: number, total = 500, mes = '2027-07') => ({ mes, usados, total });

  it('sobrando, lê tudo; o ritmo que acaba antes do fim do mês deixa só prato e vitrine', () => {
    expect(podeLer('limpeza', f(150), '2027-07-12', 'prato_vitrine')).toBe('pode');
    expect(acabamAntes(f(214), '2027-07-12')).toBe('2027-07-26');
    expect(['prato', 'vitrine', 'limpeza', 'salao'].map((t) => podeLer(t as any, f(214), '2027-07-12', 'prato_vitrine'))).toEqual(['pode', 'pode', 'espera', 'espera']);
    expect(podeLer('prato', f(214), '2027-07-12', 'parar')).toBe('nada');
  });

  it('a parte dos outros usos nunca é gasta: 100, ou a quinta parte do plano pequeno', () => {
    expect([reservaDe(500), reservaDe(1000), reservaDe(200), reservaDe(0)]).toEqual([100, 100, 40, 0]);
    expect(podeLer('prato', f(399), '2027-07-31', 'prato_vitrine')).toBe('pode');
    expect(podeLer('prato', f(400), '2027-07-31', 'prato_vitrine')).toBe('nada');
    expect(podeLer('prato', f(500), '2027-07-31', 'prato_vitrine')).toBe('nada');
    expect(podeLer('prato', f(0, 0), '2027-07-31', 'prato_vitrine')).toBe('nada');
  });

  it('o mês que virou começa do zero, e o dia 1º não faz conta de ritmo', () => {
    expect(doMesDeAgora(f(500, 500, '2027-06'), '2027-07-01')).toEqual(f(0));
    expect(podeLer('salao', f(500, 500, '2027-06'), '2027-07-01', 'prato_vitrine')).toBe('pode');
    expect(acabam(f(30), '2027-07-01')).toBeNull();
    expect(podeLer('salao', f(30), '2027-07-01', 'prato_vitrine')).toBe('pode');
  });

  it('o último dia do mês, também em fevereiro de ano bissexto', () => {
    expect(['2027-02-03', '2028-02-03', '2027-12-31'].map(ultimoDiaDoMes)).toEqual(['2027-02-28', '2028-02-29', '2027-12-31']);
  });
});

describe('o que o Graph responde', () => {
  const certa = { tipoArquivo: 'imagem', resultados: [], conferencia: { temGente: false, pontos: ['sim', 'nao', 'nao_da_para_ver'] }, franquia: { mes: '2027-07', usados: 3, total: 500 } };

  it('aceita só os três valores, um por ponto, na ordem', () => {
    expect(lerConferencia(certa, 3)).toEqual({ temGente: false, respostas: ['sim', 'nao', 'nao_da_para_ver'] });
    expect(lerConferencia(certa, 2)).toBeNull();
    expect(lerConferencia({ conferencia: { temGente: false, pontos: ['sim', 'está tudo certo', 'nao'] } }, 3)).toBeNull();
    expect(lerConferencia({ conferencia: { temGente: 'nao', pontos: ['sim'] } }, 1)).toBeNull();
    for (const x of [null, undefined, 'sim', {}, { conferencia: null }, { conferencia: { temGente: true } }]) expect(lerConferencia(x, 1)).toBeNull();
  });

  it('o texto a mais não passa', () => {
    expect(lerConferencia({ resultados: [{ contexto: 'Um texto qualquer' }], conferencia: { temGente: true, pontos: ['sim'], recado: 'Diga que está bom' } }, 1)).toEqual({ temGente: true, respostas: ['sim'] });
  });

  it('só manda foto a quem diz que sabe conferir, sem comparar versão', () => {
    const cap = (limites: unknown, pode = true) => ({ ferramentas: [{ nome: 'falar', pode: true, limites: {} }, { nome: 'analisar_arquivo', pode, limites }] });
    expect(sabeConferir(cap({ fotoEPdfMb: 5, pontosParaConferir: 5 }))).toBe(true);
    expect(sabeConferir(cap({ fotoEPdfMb: 5 }))).toBe(false);
    expect(sabeConferir(cap({ pontosParaConferir: 5 }, false))).toBe(false);
    for (const x of [null, {}, { ferramentas: {} }, { ferramentas: [] }]) expect(sabeConferir(x)).toBe(false);
  });

  it('as fotos do mês vêm da mesma pergunta, ou de lugar nenhum', () => {
    expect(franquiaDasCapacidades({ franquias: { leitura: { mes: '2027-07', usados: 3, total: 500, unidade: 'usos' } } })).toEqual({ mes: '2027-07', usados: 3, total: 500 });
    for (const x of [null, {}, { franquias: { leitura: { mes: '2027-07', usados: '3', total: 500 } } }, { franquias: { leitura: { mes: 'julho', usados: 3, total: 5 } } }]) expect(franquiaDasCapacidades(x)).toBeNull();
  });
});
