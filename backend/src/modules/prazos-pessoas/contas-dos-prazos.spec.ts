import { contaDaSaida, type QuemSai, type RegrasDaLoja } from './conta-da-saida';
import {
  abaixoDoPiso, afastamentosDeHoje, anosDeCasa, avos, decidirAExperienciaAte, licencaDoPai, margemDaDataBase, mesesCompletos, prazoDaRescisao, proximaDataBase,
  proximoPagamento, somarMeses,
} from './contas-dos-prazos';
import { anteciparAoBanco, quintoDiaUtil, semBanco } from './dia-de-banco';
import { CENTRO, CONVENCAO, EQUIPE, FERIADOS, FERIADOS_DA_CIDADE, HOJE, impedimentos, pessoa, RIO } from './equipe-do-prototipo.teste-spec';
import {
  cedoParaComecar, datasDasFerias, diasEmDobro, diasQueServem, folgasPelaEscala, periodoDeFerias, periodosJaTirados, porqueAParteNaoCabe, porqueNao, proximoDiaQueServe,
  ultimosDias, valorDasFerias,
} from './ferias';
import { feriasEmAberto, prazoDoPapel } from './ferias-em-aberto';
import { diasDaLicencaDoPai, diasDeAviso, diasPelasFaltas, FONTES, REGRAS } from './regras-dos-prazos';

// A PROVA DAS CONTAS é o script do protótipo (`mockups/regem-prazos-das-pessoas.html`): as mesmas pessoas, no mesmo dia, dão as mesmas datas e
// os mesmos centavos. Os números desta spec saíram dele, rodado à parte. Depois vêm os casos que o exemplo não tem.

const DE_FERIAS = ['bruno', 'carla', 'davi', 'elisa', 'fabio', 'otavio'] as const;
const ferias = (id: string) => {
  const p = pessoa(id);
  return feriasEmAberto({ admissao: p.admissao!, ultimasFerias: p.ultimasFerias, naEscala: [] }, HOJE);
};

describe('férias: as datas do protótipo', () => {
  it.each([
    ['bruno', '2025-03-04', '2026-03-03', '2027-03-03', '2027-02-02', '2027-01-29', '2026-12-30'],
    ['carla', '2025-08-01', '2026-07-31', '2027-07-31', '2027-07-02', '2027-07-01', '2027-06-01'],
    ['davi', '2025-02-10', '2026-02-09', '2027-02-09', '2027-01-11', '2027-01-07', '2026-12-08'],
    ['elisa', '2025-05-12', '2026-05-11', '2027-05-11', '2027-04-12', '2027-04-10', '2027-03-11'],
    ['fabio', '2025-09-15', '2026-09-14', '2027-09-14', '2027-08-16', '2027-08-13', '2027-07-14'],
    ['otavio', '2025-10-06', '2026-10-05', '2027-10-05', '2027-09-06', '2027-09-02', '2027-08-03'],
  ])('%s: o período, o limite, o último dia para começar e o do papel', (id, inicio, fim, limite, cabe, comecar, papel) => {
    const f = ferias(id);
    expect([f.inicio, f.fim, f.limite, f.completo, f.semData]).toEqual([inicio, fim, limite, true, 30]);
    expect(prazoDoPapel(f, impedimentos(id)).ultimos).toEqual({ cabe, comecar, papel });
  });

  it.each([
    ['bruno', '2027-01-27', ['2027-01-27', '2027-01-28', '2027-01-29']],
    ['carla', '2027-01-27', ['2027-01-27', '2027-01-28', '2027-02-02', '2027-02-03', '2027-02-04', '2027-02-10']],
    ['davi', '2027-01-27', []],
    ['elisa', '2027-01-28', ['2027-01-28', '2027-01-29', '2027-01-30', '2027-02-04', '2027-02-05', '2027-02-06']],
    ['fabio', '2027-01-27', ['2027-01-27', '2027-01-28', '2027-01-29', '2027-02-03', '2027-02-04', '2027-02-05']],
    ['otavio', '2027-01-27', ['2027-01-27', '2027-01-28', '2027-02-02', '2027-02-03', '2027-02-04', '2027-02-10']],
  ])('%s: o primeiro dia possível e os dias que servem', (id, primeiro, dias) => {
    const i = impedimentos(id);
    expect(cedoParaComecar(HOJE)).toBe('2027-01-27');
    expect(proximoDiaQueServe(cedoParaComecar(HOJE), i)).toBe(primeiro);
    expect(diasQueServem(HOJE, prazoDoPapel(ferias(id), i).ultimos!.comecar, i)).toEqual(dias);
  });

  it.each([
    ['bruno', '2027-01-18', 'é folga de Bruno'], ['bruno', '2027-01-19', 'é folga de Bruno'], ['bruno', '2027-01-27', ''], ['bruno', '2027-02-05', ''],
    ['bruno', '2027-02-07', 'há folga de Bruno no dia seguinte'], ['bruno', '2027-04-19', 'é folga de Bruno'],
    ['bruno', '2027-04-30', 'há o feriado de Dia do Trabalho no dia seguinte'],
    ['carla', '2027-01-18', 'é folga de Carla'], ['carla', '2027-01-19', 'há o feriado de São Sebastião no dia seguinte'], ['carla', '2027-01-27', ''],
    ['carla', '2027-02-05', 'há folga de Carla dois dias depois'], ['carla', '2027-02-07', 'é folga de Carla'], ['carla', '2027-04-19', 'é folga de Carla'],
    ['carla', '2027-04-30', 'há o feriado de Dia do Trabalho no dia seguinte'],
    ['elisa', '2027-01-18', 'há folga de Elisa no dia seguinte'], ['elisa', '2027-01-19', 'é folga de Elisa'], ['elisa', '2027-01-27', 'é folga de Elisa'],
    ['elisa', '2027-02-05', ''], ['elisa', '2027-02-07', 'há o feriado de terça de Carnaval dois dias depois'],
    ['elisa', '2027-04-19', 'há folga de Elisa no dia seguinte'], ['elisa', '2027-04-30', 'há o feriado de Dia do Trabalho no dia seguinte'],
  ])('%s em %s: %s', (id, dia, porque) => expect(porqueNao(dia, impedimentos(id))).toBe(porque));

  // [quem, começa em, dias em dobro tirando 30, tirando 14, quanto custam os dias em dobro]
  it.each([
    ['bruno', '2027-01-27', 0, 0, 0], ['bruno', '2027-02-04', 2, 0, 19111], ['bruno', '2027-07-01', 30, 14, 286667], ['bruno', '2028-03-01', 30, 14, 286667],
    ['carla', '2027-01-27', 0, 0, 0], ['carla', '2027-07-01', 0, 0, 0], ['carla', '2027-08-02', 30, 14, 273333],
    ['davi', '2027-01-27', 16, 0, 129422], ['davi', '2027-02-04', 24, 8, 194133], ['davi', '2027-07-01', 30, 14, 242667],
    ['elisa', '2027-02-04', 0, 0, 0], ['elisa', '2027-07-01', 30, 14, 246667],
    ['fabio', '2027-08-02', 0, 0, 0], ['fabio', '2027-12-01', 30, 14, 260000],
    ['otavio', '2027-08-02', 0, 0, 0], ['otavio', '2027-12-01', 30, 14, 260000],
  ])('%s começando em %s: só os dias depois do limite são em dobro', (id, dia, trinta, quatorze, custo) => {
    const { limite } = ferias(id);
    expect([diasEmDobro(limite, dia, 30), diasEmDobro(limite, dia, 14)]).toEqual([trinta, quatorze]);
    expect(valorDasFerias(pessoa(id).salario!, diasEmDobro(limite, dia, 30))).toBe(custo);
  });

  it('o valor de 30 e de 14 dias, com o terço, em centavos', () => {
    expect(DE_FERIAS.map((id) => [valorDasFerias(pessoa(id).salario!, 30), valorDasFerias(pessoa(id).salario!, 14)])).toEqual([
      [286667, 133778], [273333, 127556], [242667, 113244], [246667, 115111], [260000, 121333], [260000, 121333],
    ]);
  });

  it('o papel sai 30 dias antes e o pagamento, 2 dias antes, em dia de banco', () => {
    // 09/02 é a terça de Carnaval, e 08/02 não tem banco; 06 e 07 são fim de semana.
    expect(datasDasFerias('2027-02-10', 30, FERIADOS_DA_CIDADE)).toEqual({
      papel: '2027-01-11', pagar: '2027-02-05', comeca: '2027-02-10', termina: '2027-03-11', volta: '2027-03-12',
    });
  });
});

describe('férias: os casos que o exemplo não tem', () => {
  it('quem entrou em 29/02 conta da admissão: o ano comum fecha em 27/02 e o bissexto, em 28/02', () => {
    expect([0, 1, 2, 3].map((n) => periodoDeFerias('2024-02-29', n))).toEqual([
      { inicio: '2024-02-29', fim: '2025-02-27', limite: '2026-02-27' },
      { inicio: '2025-02-28', fim: '2026-02-27', limite: '2027-02-27' },
      { inicio: '2026-02-28', fim: '2027-02-27', limite: '2028-02-28' },
      { inicio: '2027-02-28', fim: '2028-02-28', limite: '2029-02-27' },
    ]);
    expect([anosDeCasa('2024-02-29', '2025-02-27'), anosDeCasa('2024-02-29', '2025-02-28'), anosDeCasa('2024-02-29', '2028-02-28'), anosDeCasa('2024-02-29', '2028-02-29')]).toEqual([0, 1, 3, 4]);
  });

  it('a soma de meses cai no último dia do mês curto', () => {
    expect([['2027-01-29', 1], ['2024-02-29', 12], ['2024-02-29', 24], ['2024-02-29', 48], ['2026-08-31', 6], ['2026-12-31', 2]].map(([d, n]) => somarMeses(d as string, n as number))).toEqual([
      '2027-02-28', '2025-02-28', '2026-02-28', '2028-02-29', '2027-02-28', '2027-02-28',
    ]);
  });

  it('a folga que anda: na 5x1, a conta é a da escala; na 12x36, só o próprio dia de folga conta', () => {
    const cinco = folgasPelaEscala({ jornadaTipo: '5x1', folgasSemana: [], dataInicio: '2026-01-01' })!;
    // 01 a 05/01 trabalha, 06 folga, e assim por diante; antes do começo da regra, o ciclo é o mesmo.
    expect(['2026-01-05', '2026-01-06', '2026-01-07', '2026-01-12', '2025-12-31'].map((d) => cinco.ehFolga(d))).toEqual([false, true, false, true, true]);
    expect(porqueNao('2026-01-04', { folgas: cinco, feriados: new Map(), nome: 'Rosa' })).toBe('há folga de Rosa dois dias depois');
    const plantao = folgasPelaEscala({ jornadaTipo: '12x36', folgasSemana: [], dataInicio: '2026-01-01' })!;
    expect(porqueNao('2026-01-02', { folgas: plantao, feriados: new Map(), nome: 'Rosa' })).toBe('é folga de Rosa');
    expect(porqueNao('2026-01-03', { folgas: plantao, feriados: new Map(), nome: 'Rosa' })).toBe('');
  });

  it('sem a folga na escala, a data não é inventada: só o melhor caso', () => {
    expect(folgasPelaEscala(null)).toBeNull();
    expect(folgasPelaEscala({ jornadaTipo: '6x1', folgasSemana: [], dataInicio: '2026-01-01' })).toBeNull();
    const semFolga = prazoDoPapel(ferias('bruno'), { folgas: null, feriados: FERIADOS, nome: 'Bruno' });
    expect(semFolga).toEqual({ ultimos: null, papelNoMaximo: '2027-01-03' });
  });

  it('as férias que já têm data saem da conta, e as marcadas direto na Escala também', () => {
    const p = pessoa('bruno');
    const combinada = { id: 'a', comeca: '2027-01-27', termina: '2027-02-09', combinada: { id: 'x', periodo: 1 } };
    const parte = feriasEmAberto({ admissao: p.admissao!, ultimasFerias: p.ultimasFerias, naEscala: [combinada] }, HOJE);
    expect([parte.numero, parte.semData, parte.partes.length]).toEqual([1, 16, 1]);
    // Uma semana marcada direto na Escala, depois de completar os 12 meses, é deste mesmo período. Com os 30, o período fecha.
    const solta = { id: 'b', comeca: '2027-02-15', termina: '2027-03-02', combinada: null };
    const cheio = feriasEmAberto({ admissao: p.admissao!, ultimasFerias: p.ultimasFerias, naEscala: [combinada, solta] }, HOJE);
    expect([cheio.numero, cheio.inicio, cheio.completo, cheio.semData]).toEqual([2, '2026-03-04', false, 30]);
    // A de antes das últimas férias informadas já foi contada.
    const antiga = { id: 'c', comeca: '2025-06-04', termina: '2025-07-03', combinada: null };
    expect(feriasEmAberto({ admissao: p.admissao!, ultimasFerias: p.ultimasFerias, naEscala: [antiga] }, HOJE).semData).toBe(30);
  });

  it('as últimas férias dizem quantos períodos já fecharam', () => {
    expect([null, '2025-01-10', '2025-06-04', '2026-04-01'].map((d) => periodosJaTirados('2024-03-04', d))).toEqual([0, 0, 1, 2]);
  });

  it('as partes: até 3, uma de 14 ou mais, nenhuma menor que 5, e o que sobra tem de fechar os 30', () => {
    expect(porqueAParteNaoCabe([], 30)).toBeNull();
    expect(porqueAParteNaoCabe([], 14)).toBeNull();
    expect(porqueAParteNaoCabe([14], 16)).toBeNull();
    expect(porqueAParteNaoCabe([10], 20)).toBeNull();
    expect(porqueAParteNaoCabe([14, 8], 8)).toBeNull();
    expect(porqueAParteNaoCabe([], 4)).toBe('menor');
    expect(porqueAParteNaoCabe([], 27)).toBe('sobra');
    expect(porqueAParteNaoCabe([14], 17)).toBe('passa');
    expect(porqueAParteNaoCabe([10, 10], 5)).toBe('partes');
    expect(porqueAParteNaoCabe([10], 10)).toBe('sobra');
    expect(porqueAParteNaoCabe([], 30.5)).toBe('quantidade');
  });

  it('as faltas sem justificativa diminuem os dias: é o que a contabilidade confere', () => {
    expect([0, 5, 6, 14, 15, 23, 24, 32, 33].map(diasPelasFaltas)).toEqual([30, 30, 24, 24, 18, 18, 12, 12, 0]);
  });
});

describe('experiência, rescisão, afastamento, licença e data-base', () => {
  it('a experiência se decide três dias antes do fim', () => {
    expect([pessoa('ana').experiencia!.fim1, pessoa('gustavo').experiencia!.fim2].map((f) => [f, decidirAExperienciaAte(f)])).toEqual([
      ['2026-12-31', '2026-12-28'], ['2027-01-11', '2027-01-08'],
    ]);
  });

  it('a rescisão cujo 10º dia é feriado sem banco: o dia seguro é o último com banco', () => {
    expect(prazoDaRescisao('2026-12-22', FERIADOS_DA_CIDADE)).toEqual({ prazo: '2027-01-01', seguro: '2026-12-30' });
    // 31/12 não tem banco, 02 e 03/01 são fim de semana.
    expect(prazoDaRescisao('2026-12-25', FERIADOS_DA_CIDADE)).toEqual({ prazo: '2027-01-04', seguro: '2026-12-30' });
    // O feriado que é só da cidade também conta: 20/01.
    expect(prazoDaRescisao('2027-01-12', FERIADOS_DA_CIDADE).seguro).toBe('2027-01-19');
    expect(prazoDaRescisao('2027-01-12').seguro).toBe('2027-01-20');
  });

  it('o dia sem banco', () => {
    expect(['2026-12-31', '2027-02-08', '2027-02-09', '2027-05-27', '2027-01-04'].map(semBanco)).toEqual([true, true, true, true, false]);
    expect(anteciparAoBanco('2027-02-10')).toBe('2027-02-05');
  });

  it('os afastamentos somam em 60 dias, pela mesma conta de quem anota um', () => {
    const s = afastamentosDeHoje(pessoa('fabio').afastamentos, HOJE)!;
    expect([s.dias, s.ate, s.quais.length]).toEqual([13, '2027-01-08', 2]);
    expect(afastamentosDeHoje([], HOJE)).toBeNull();
    // Passados os 60 dias do fim do mais antigo, ele sai da soma.
    expect(afastamentosDeHoje(pessoa('fabio').afastamentos, '2027-01-17')!.dias).toBe(4);
    expect(afastamentosDeHoje(pessoa('fabio').afastamentos, '2027-03-01')).toBeNull();
    // O que está marcado para depois de hoje ainda não entra.
    expect(afastamentosDeHoje([{ primeiroDia: '2027-01-10', dias: 5 }], HOJE)).toBeNull();
  });

  it('a licença do pai: 10 dias em 2027, com a proteção até 1 mês depois', () => {
    expect(licencaDoPai('2027-01-20')).toEqual({ dias: 10, inicio: '2027-01-20', fim: '2027-01-29', protegeAte: '2027-02-28', cobrirAte: '2027-01-05' });
    expect(['2026-12-31', '2027-01-01', '2027-12-31', '2028-01-01'].map(diasDaLicencaDoPai)).toEqual([5, 10, 10, 15]);
  });

  it('a data-base, a margem de 30 dias e o próximo pagamento de salário', () => {
    expect(proximaDataBase(RIO.dataBase, HOJE)).toBe('2027-03-01');
    expect(proximaDataBase(RIO.dataBase, '2027-03-01')).toBe('2028-03-01');
    expect(proximaDataBase({ dia: 29, mes: 2 }, HOJE)).toBe('2027-02-28');
    expect(margemDaDataBase('2027-03-01')).toBe('2027-01-30');
    expect(proximoPagamento(HOJE, FERIADOS_DA_CIDADE)).toEqual({ dia: '2027-01-07', doMes: '2026-12-31', seguro: '2027-01-04' });
    expect(proximoPagamento('2027-01-08', FERIADOS_DA_CIDADE).dia).toBe(quintoDiaUtil(2027, 2, FERIADOS_DA_CIDADE));
  });

  it('a diferença até o piso: 57,62 por mês, 10 meses', () => {
    const e = pessoa('elisa');
    expect(abaixoDoPiso({ salario: e.salario!, piso: RIO.piso, pisoDesde: RIO.inicio, admissao: e.admissao, ate: '2026-12-31' })).toEqual({
      porMes: 5762, desde: '2026-03-01', meses: 10, total: 57620,
    });
    expect(abaixoDoPiso({ salario: 195000, piso: RIO.piso, pisoDesde: RIO.inicio, admissao: null, ate: '2026-12-31' })).toBeNull();
    // Quem entrou depois do piso deve só desde que entrou.
    expect(abaixoDoPiso({ salario: 185000, piso: RIO.piso, pisoDesde: RIO.inicio, admissao: '2026-10-01', ate: '2026-12-31' })!.meses).toBe(3);
  });

  it('meses inteiros e doze avos', () => {
    expect([mesesCompletos('2026-03-01', '2026-12-31'), mesesCompletos('2026-03-01', '2026-03-30'), mesesCompletos('2027-01-01', '2026-01-01')]).toEqual([10, 0, 0]);
    expect([avos('2026-01-01', '2026-01-14'), avos('2026-01-01', '2026-01-15'), avos('2026-01-01', '2026-12-31')]).toEqual([0, 1, 12]);
  });
});

// ─── Antes de desligar ───────────────────────────────────────────────────────

const RIO_DA_LOJA: RegrasDaLoja = { dataBase: RIO.dataBase, homologaDepoisDe: 1, convencao: `A ${CONVENCAO.nome.toLowerCase()}`, feriadosDaCidade: FERIADOS_DA_CIDADE };
function quem(id: string): QuemSai {
  const p = pessoa(id);
  const e = p.experiencia;
  return {
    nome: p.nome.split(' ')[0], admissao: p.admissao!, salario: p.salario, tiradas: periodosJaTirados(p.admissao!, p.ultimasFerias), diasJaTirados: 0,
    experienciaAte: e ? (e.renovada ? e.fim2 : e.fim1) : null, licencaEm: p.licenca?.dia ?? null, protegidaAte: null,
    diasAfastada: afastamentosDeHoje(p.afastamentos, HOJE)?.dias ?? 0,
  };
}
const sair = (id: string, dia: string, muda: Partial<QuemSai> = {}, loja: Partial<RegrasDaLoja> = {}) =>
  contaDaSaida(dia, HOJE, { ...quem(id), ...muda }, { ...RIO_DA_LOJA, ...loja });

describe('antes de desligar: os centavos do protótipo', () => {
  // [quem, dia, aviso, fim, itens na ordem, total, a partir de quando não custa o salário a mais]
  it.each<[string, string, number, string, number[], number, string | null]>([
    // Diferença do desenho: encerrar a experiência antes do fim paga também os 40% do FGTS (Decreto 99.684/1990, art. 14).
    ['ana', '2026-12-28', 0, '2026-12-28', [8950, 6205], 15155, null],
    ['bruno', '2026-12-28', 36, '2027-02-02', [200667, 258000, 17917, 286667, 262778, 260867, 215000], 1501896, '2027-01-24'],
    ['carla', '2026-12-28', 36, '2027-02-02', [191333, 246000, 17083, 273333, 136667, 213200, 205000], 1282616, '2027-01-24'],
    ['davi', '2026-12-28', 33, '2027-01-30', [169867, 200200, 15167, 242667, 242667, 151424, 182000], 1203992, '2027-01-27'],
    ['elisa', '2026-12-28', 33, '2027-01-30', [172667, 203500, 15417, 246667, 185000, 134680, 185000], 1142931, '2027-01-27'],
    ['fabio', '2026-12-28', 33, '2027-01-30', [182000, 214500, 16250, 260000, 108333, 114920, 195000], 1091003, '2027-01-27'],
    ['gustavo', '2026-12-28', 0, '2026-12-28', [41767, 18616], 60383, null],
    ['otavio', '2026-12-28', 33, '2027-01-30', [182000, 214500, 16250, 260000, 86667, 108160, 195000], 1062577, '2027-01-27'],
    ['ana', '2026-12-31', 0, '2026-12-31', [], 0, null],
    ['bruno', '2026-12-31', 36, '2027-02-05', [215000, 258000, 17917, 286667, 262778, 260867, 215000], 1516229, '2027-01-24'],
    ['bruno', '2027-01-20', 36, '2027-02-25', [143333, 258000, 35833, 286667, 286667, 268320, 215000], 1493820, '2027-01-24'],
    ['bruno', '2027-01-29', 36, '2027-03-06', [207833, 258000, 35833, 286667, 286667, 268320], 1343320, null],
    ['carla', '2027-01-05', 36, '2027-02-10', [34167, 246000, 17083, 273333, 136667, 213200, 205000], 1125450, '2027-01-24'],
    ['carla', '2027-01-29', 36, '2027-03-06', [198167, 246000, 34167, 273333, 159444, 220307], 1131418, null],
    ['carla', '2027-02-10', 36, '2027-03-18', [68333, 246000, 51250, 273333, 182222, 227413], 1048551, null],
    ['carla', '2027-03-15', 36, '2027-04-20', [102500, 246000, 68333, 273333, 205000, 234520], 1129686, null],
    ['davi', '2027-01-05', 33, '2027-02-07', [30333, 200200, 15167, 242667, 242667, 151424, 182000], 1064458, '2027-01-27'],
    ['davi', '2027-01-20', 33, '2027-02-22', [121333, 200200, 30333, 242667, 242667, 151424, 182000], 1170624, '2027-01-27'],
    ['elisa', '2027-01-20', 33, '2027-02-22', [123333, 203500, 30833, 246667, 185000, 134680, 185000], 1109013, '2027-01-27'],
    ['elisa', '2027-01-29', 33, '2027-03-03', [178833, 203500, 30833, 246667, 205556, 141093], 1006482, null],
    ['elisa', '2027-03-15', 33, '2027-04-17', [92500, 203500, 61667, 246667, 226111, 147507], 977952, null],
    ['fabio', '2027-02-10', 33, '2027-03-15', [65000, 214500, 48750, 260000, 130000, 121680], 839930, null],
    ['fabio', '2027-08-02', 33, '2027-09-04', [13000, 214500, 130000, 260000, 260000, 162240], 1039740, null],
    ['gustavo', '2026-12-31', 0, '2026-12-31', [32817, 18616], 51433, null],
    ['gustavo', '2027-01-05', 0, '2027-01-05', [17900, 18616], 36516, null],
    ['otavio', '2027-01-20', 33, '2027-02-22', [130000, 214500, 32500, 260000, 108333, 114920, 195000], 1055253, '2027-01-27'],
    ['otavio', '2027-08-02', 33, '2027-09-04', [13000, 214500, 130000, 260000, 238333, 155480], 1011313, null],
  ])('%s em %s', (id, dia, aviso, fim, itens, total, depois) => {
    const c = sair(id, dia);
    expect([c.aviso, c.fim, c.itens.map((i) => i.valor), c.total, c.depois]).toEqual([aviso, fim, itens, total, depois]);
  });

  it('o que pesa sai com as palavras do desenho, e sem o motivo de nada', () => {
    const c = sair('otavio', HOJE);
    expect(c.pesa.map((x) => x.chave)).toEqual(['data_base', 'licenca', 'homologacao']);
    expect(c.pesa[0].texto).toBe(
      'Com 33 dias de aviso, o contrato vai até sábado, 30/01/2027. De 30/01/2027 a 28/02/2027, custa um salário a mais. Demitindo a partir de quarta, 27/01/2027, não custa, e a conta sai com o salário já reajustado.',
    );
    expect(c.pesa[1]).toMatchObject({ titulo: 'O aviso entra na proteção' });
    expect(sair('otavio', '2027-01-20').pesa.find((x) => x.chave === 'licenca')!.titulo).toBe('Não pode ser demitido até domingo, 28/02/2027');
    expect(sair('fabio', HOJE).pesa.map((x) => x.titulo)).toContain('Teve 13 dias de afastamento em 60');
    expect(c.resumo).toBe('Aviso de 33 dias. Trabalhado ou pago, o contrato termina em sábado, 30/01/2027.');
    expect(c.pagar).toEqual({ prazo: '2027-01-07', seguro: '2027-01-05' });
  });
});

describe('antes de desligar: os casos que o exemplo não tem', () => {
  it('o aviso de 36 dias que termina perto da data-base custa um salário, e o de um dia depois não', () => {
    // Bruno: 36 dias de aviso. Em 23/01 o contrato vai até 28/02, véspera da data-base; em 24/01, até 01/03.
    expect([sair('bruno', '2027-01-23').fim, sair('bruno', '2027-01-24').fim]).toEqual(['2027-02-28', '2027-03-01']);
    const tem = (dia: string) => sair('bruno', dia).itens.some((i) => i.chave === 'salario_da_data_base');
    expect([tem('2027-01-23'), tem('2027-01-24')]).toEqual([true, false]);
    // Na véspera da margem (contrato até 29/01) também não.
    expect([sair('bruno', '2026-12-24').fim, tem('2026-12-24'), tem('2026-12-25')]).toEqual(['2027-01-29', false, true]);
    // Sem convenção guardada, a conta não inventa a data-base.
    expect(sair('bruno', HOJE, {}, { dataBase: null }).itens.map((i) => i.chave)).not.toContain('salario_da_data_base');
  });

  it('dois períodos vencidos somam, e o período que o aviso alcança também', () => {
    // Em 15/03, o segundo período do Bruno já completou, e o primeiro passou do limite: um em dobro, o outro não.
    const c = sair('bruno', '2027-03-15');
    expect(c.itens.find((i) => i.chave === 'ferias_vencidas')).toMatchObject({ valor: 286667 * 2 + 286667, nota: '2 períodos, com o terço. 1 período em dobro' });
    // Em 10/02, com o aviso, o contrato vai até 18/03: fecha os 12 meses em 03/03 e pega mais 15 dias.
    expect(sair('bruno', '2027-02-10').itens.find((i) => i.chave === 'ferias_atuais')).toMatchObject({
      valor: Math.round((215000 * 13 * 4) / 36), nota: '12/12, e mais 1/12 do período seguinte, com o terço',
    });
  });

  it('os dias de férias já tirados do período não são pagos de novo', () => {
    expect(sair('bruno', HOJE, { diasJaTirados: 14 }).itens.find((i) => i.chave === 'ferias_vencidas')!.valor).toBe(valorDasFerias(215000, 16));
  });

  it('o mês e o ano da admissão contam a partir dela', () => {
    const c = contaDaSaida('2027-01-20', HOJE, { ...quem('bruno'), admissao: '2027-01-11', tiradas: 0 }, { ...RIO_DA_LOJA, dataBase: null });
    expect(c.itens.find((i) => i.chave === 'dias')).toMatchObject({ nota: '10 dias', valor: Math.round((215000 * 10) / 30) });
    // 11/01 a 19/02: 21 dias em janeiro e 19 em fevereiro.
    expect(c.itens.find((i) => i.chave === 'decimo')!.nota).toBe('2/12, contando o aviso');
  });

  it('o que não dá para calcular é dito, e nunca vale zero', () => {
    expect(sair('bruno', HOJE).foraDaConta).toEqual(['O 13º de 2026: some se ainda não foi pago.']);
    expect(sair('bruno', '2027-01-05').foraDaConta).toEqual([]);
    const semFerias = sair('bruno', '2027-01-05', { tiradas: null });
    expect(semFerias.foraDaConta).toEqual(['As férias: falta o dia das últimas férias de Bruno.']);
    expect(semFerias.itens.some((i) => i.chave.startsWith('ferias'))).toBe(false);
    const semSalario = sair('bruno', HOJE, { salario: null });
    expect([semSalario.itens, semSalario.total, semSalario.pesa.length]).toEqual([[], null, 2]);
  });

  it('a experiência que já acabou vira contrato normal, com aviso e os 40%', () => {
    const c = sair('ana', '2027-01-05');
    expect([c.naExperiencia, c.aviso, c.itens.map((i) => i.chave)]).toEqual([false, 30, ['dias', 'aviso', 'decimo', 'ferias_atuais', 'multa_fgts', 'salario_da_data_base']]);
    expect(c.pesa[0]).toMatchObject({ tom: 'info', titulo: 'A experiência acaba em quinta, 31/12' });
  });

  it('na experiência, os 40% do FGTS só entram quando ela acaba antes do dia', () => {
    // Gustavo está em experiência até 11/01: no último dia, nada além do que ele já ganhou.
    const noDia = sair('gustavo', '2027-01-11');
    expect([noDia.naExperiencia, noDia.aviso, noDia.itens, noDia.total]).toEqual([true, 0, [], 0]);
    expect(noDia.rodape).toBe('Só os dias trabalhados, o 13º e as férias do período. A contabilidade calcula.');
    const antes = sair('gustavo', '2027-01-01');
    expect(antes.itens.map((i) => [i.chave, i.valor, i.fonte])).toEqual([
      ['metade_do_prazo', Math.round((179000 * 10) / 60), 'clt'],
      // Três meses de casa, a 8% com o 13º: 40% disso.
      ['multa_fgts', Math.round(179000 * 3 * 0.08 * (13 / 12) * 0.4), 'fgtsAntesDoFim'],
    ]);
    expect(antes.total).toBe(29833 + 18616);
    expect(antes.pesa[0]).toMatchObject({ titulo: 'Está em experiência até segunda, 11/01/2027', texto: expect.stringMatching(/Antes, a loja paga metade dos dias que faltam e os 40% do FGTS\.$/) });
    expect(antes.rodape).toMatch(/^Mais os dias trabalhados/);
    // Sem o salário não há número, e a ressalva continua escrita.
    const semSalario = sair('gustavo', '2027-01-01', { salario: null });
    expect([semSalario.itens, semSalario.total, semSalario.pesa[0].texto]).toEqual([[], null, antes.pesa[0].texto]);
  });

  it('a proteção anotada vale também na experiência, e só até o dia', () => {
    const titulos = (dia: string) => sair('ana', dia, { protegidaAte: '2027-05-10' }).pesa.map((x) => x.titulo);
    expect(titulos(HOJE)).toContain('Tem proteção até segunda, 10/05/2027');
    expect(titulos('2027-05-11')).not.toContain('Tem proteção até segunda, 10/05/2027');
  });

  it('o aviso prévio vai de 30 a 90 dias', () => expect([0, 1, 2, 19, 20, 35].map(diasDeAviso)).toEqual([30, 33, 36, 87, 90, 90]));
});

describe('cada regra tem a fonte e o dia em que foi lida', () => {
  it('nenhuma regra sem fonte, e nenhuma fonte sem data', () => {
    expect(REGRAS.map((r) => r.assunto)).toEqual(['exper', 'ferias', 'rescisao', 'afasta', 'pai', 'base']);
    for (const r of REGRAS) expect(r.fontes.length).toBeGreaterThan(0);
    for (const f of Object.values(FONTES)) {
      expect(f.lidaEm).toMatch(/^2026-12-\d{2}$/);
      expect(f.url).toMatch(/^https:\/\//);
    }
  });
  it('a equipe do protótipo está inteira', () => {
    expect(EQUIPE.map((x) => x.p.id)).toEqual(['ana', 'bruno', 'carla', 'davi', 'elisa', 'fabio', 'gustavo', 'helena', 'igor', 'joao', 'otavio']);
    expect(CENTRO.hoje).toBe(HOJE);
  });
});
