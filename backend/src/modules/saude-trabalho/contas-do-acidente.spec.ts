import type { MarcacaoDaJornada, TurnoPrevisto } from '../ponto/jornadas';
import {
  deOndeSairamAsHoras, faixaDoCaso, horasEscritas, horasTrabalhadas, linhasDosPrazos, momentoDoCaso, perguntasQueFaltam, prazosDoAcidente, recadoAoSindicato, recadoDaCopia, recadoDoPapel,
  seloDoPrazo, situacaoDoCaso, textoParaOContador, type Caso,
} from './contas-do-acidente';
import { HOJE_DO_DESENHO } from './equipe-do-desenho.teste-spec';
import { CASO_DO_DESENHO, NUMERO_DO_DESENHO } from './loja-do-desenho.teste-spec';
import { ACIDENTE, FONTE_DO_NUMERO_DO_ACIDENTE, PARTES_DO_CORPO, REGRAS } from './regras-da-saude';
import { falaDeSaude } from './so-datas';

const HOJE = HOJE_DO_DESENHO;
const caso = (muda: Partial<Caso> = {}): Caso => ({ ...CASO_DO_DESENHO, ...muda });
const hora = (instante: number): string => new Date(instante).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
const quando = (instante: number): string => `às ${hora(instante)}`;
const em = (dia: string, h: string): number => Date.parse(`${dia}T${h}:00-03:00`);
let n = 0;
const batida = (dia: string, h: string, tipo: string, resto: Partial<MarcacaoDaJornada> = {}): MarcacaoDaJornada => ({ id: `m${++n}`, tipo, marcadoEm: new Date(em(dia, h)), dataLocal: dia, ...resto });

describe('o caso do desenho', () => {
  const DIA = CASO_DO_DESENHO.dia;
  const prazos = prazosDoAcidente(DIA, { primeiroDia: '2027-02-23', dias: 5 }, []);

  it('os prazos: o dia útil seguinte, a volta, o 16º dia e os 30', () => {
    expect(prazos).toEqual({ comunicar: '2027-02-23', fora: '2027-02-23', volta: '2027-02-28', aPrevidencia: '2027-03-10', oExameDaVolta: '2027-03-24' });
    // Sem o afastamento anotado, o primeiro dia fora é o seguinte, e a volta ninguém sabe.
    expect(prazosDoAcidente(DIA, null, [])).toEqual({ ...prazos, volta: null });
  });

  const DO_TURNO = [batida(DIA, '16:02', 'entrada'), batida(DIA, '18:30', 'intervalo_inicio'), batida(DIA, '19:30', 'intervalo_fim')];
  it('4h38 trabalhadas quando aconteceu, com a conta à vista', () => {
    const h = horasTrabalhadas([...DO_TURNO, batida(DIA, '23:55', 'saida')], [], em(DIA, '21:40'));
    expect(h).toEqual({ sabe: true, minutos: 278, entrouEm: em(DIA, '16:02'), pausaMin: 60, saiuEm: null });
    expect(horasEscritas(278)).toBe('4h38');
    expect(deOndeSairamAsHoras(h, hora)).toBe('Pelo ponto: entrou às 16:02, com 1 hora de intervalo');
  });

  it('o texto do contador é o do protótipo', () => {
    const horas = horasTrabalhadas(DO_TURNO, [], em(DIA, '21:40'));
    expect(textoParaOContador(caso(), { nome: 'Bia', funcao: 'Auxiliar de cozinha', loja: 'Loja Centro' }, prazos.comunicar, horas, HOJE)).toBe(
      [
        'Acidente de trabalho para comunicar até terça, 23/02.', '', 'Pessoa: Bia, auxiliar de cozinha, Loja Centro', 'Quando: segunda, 22/02, às 21:40', 'Já tinha trabalhado: 4h38',
        'Onde: cozinha, na fritadeira nova', 'O que fazia: tirava o cesto do óleo', 'Parte do corpo: mão direita', 'Quem viu: Téo', 'Foi atendida: sim, na UPA, às 22:25', '',
        'O papel do médico vai da pessoa direto para você.', 'Por favor, mande o número da comunicação quando sair.',
      ].join('\n'),
    );
  });

  it('os quatro momentos, com a faixa e o selo de cada um', () => {
    const p = { ...prazos };
    const naHora = caso({ hora: null, onde: null, fazia: null, viu: null });
    const mandado = caso({ mandadoEm: new Date(em(HOJE, '10:20')) });
    const fechado = caso({ ...mandado, numero: NUMERO_DO_DESENHO, numeroEm: '2027-02-23' });
    expect([naHora, caso(), mandado, fechado].map(momentoDoCaso)).toEqual(['ficha', 'comunicar', 'com_contador', 'comunicado']);
    expect([naHora, caso(), mandado, fechado].map(situacaoDoCaso)).toEqual(['comunicar', 'comunicar', 'com_contador', 'comunicado']);
    expect(faixaDoCaso(naHora, { ...p, volta: null }, DIA, quando)).toEqual({
      tom: 'crit', titulo: 'A pessoa precisa de ajuda agora? Ligue 192', texto: 'A ficha pode esperar. O prazo para comunicar vai até terça, 23/02.',
    });
    expect(faixaDoCaso(caso(), p, HOJE, quando)).toEqual({ tom: 'warn', titulo: 'Comunicar até hoje, terça, 23/02', texto: 'Mesmo que a pessoa não fique fora. Está tudo escrito para o contador.' });
    expect(faixaDoCaso(mandado, p, HOJE, quando)).toEqual({ tom: 'ok', titulo: 'Mandado ao contador às 10:20', texto: 'Só acaba quando o número da comunicação voltar.' });
    expect(faixaDoCaso(fechado, p, '2027-03-04', quando)).toEqual({ tom: 'ok', titulo: 'Comunicado em terça, 23/02', texto: 'Número 2027.0223.0091. A pessoa voltou no domingo, 28/02.' });
    expect([seloDoPrazo(naHora, p.comunicar, DIA), seloDoPrazo(caso(), p.comunicar, HOJE), seloDoPrazo(mandado, p.comunicar, HOJE), seloDoPrazo(fechado, p.comunicar, HOJE)].map((s) => s.texto)).toEqual([
      'É amanhã', 'É hoje', 'Com o contador', 'Comunicado',
    ]);
  });

  it('"Os prazos", antes e depois da volta', () => {
    const linhas = (c: Caso, dias: number | null, hoje: string) => linhasDosPrazos(c, dias === null ? { ...prazos, volta: null } : prazos, dias, hoje).map((x) => [x.nome, x.texto, x.selo?.texto ?? '']);
    expect(linhas(caso(), 5, HOJE)).toEqual([
      ['Comunicar', 'Até terça, 23/02. É o dia útil seguinte', 'É hoje'],
      ['A loja paga os dias parados', 'Até 15 dias. O 16º seria quarta, 10/03', 'São 5 dias'],
      ['Exame da volta', 'Só se ficar 30 dias ou mais fora. Seria na quarta, 24/03', ''],
      ['Um ano de emprego garantido', 'Só se a pessoa receber da Previdência pelo acidente. Conta do fim do auxílio', ''],
    ]);
    const fechado = caso({ numero: NUMERO_DO_DESENHO, numeroEm: '2027-02-23' });
    expect(linhas(fechado, 5, '2027-03-04').map((x) => x[2])).toEqual(['Comunicado', 'Foram 5 dias', 'Não precisou', 'Não foi o caso']);
    expect(linhas(caso(), null, HOJE).map((x) => x[2])).toEqual(['É hoje', 'Não sei ainda', '', '']);
    expect(linhasDosPrazos(caso(), prazosDoAcidente(DIA, { primeiroDia: '2027-02-23', dias: 40 }, []), 40, HOJE).map((x) => x.selo?.texto)).toEqual(['É hoje', 'São 40 dias', 'Precisa', 'Pode ser o caso']);
  });
});

describe('o prazo de comunicar', () => {
  const ate = (dia: string, cidade: string[] = []) => prazosDoAcidente(dia, null, cidade).comunicar;

  it('o domingo e o feriado não contam, nacional ou da cidade', () => {
    expect(ate('2027-02-22')).toBe('2027-02-23');
    // Sábado: o domingo não conta.
    expect(ate('2027-02-27')).toBe('2027-03-01');
    // Véspera de feriado nacional (21/04, uma quarta) e da cidade.
    expect(ate('2027-04-20')).toBe('2027-04-22');
    expect(ate('2027-02-22', ['2027-02-23'])).toBe('2027-02-24');
    // Véspera do Ano-Novo, que cai numa sexta: o ano muda no meio da conta.
    expect(ate('2026-12-31')).toBe('2027-01-02');
  });
  it('na sexta, o sábado conta: é a data mais apertada, e chegar antes nunca é atraso', () => {
    expect(ate('2027-02-26')).toBe('2027-02-27');
  });
  it('depois da meia-noite, o dia é o do calendário, e não o do turno', () => {
    expect(ate('2027-02-23')).toBe('2027-02-24');
  });
});

describe('quanto tempo já tinha trabalhado', () => {
  const D = '2027-02-22';
  const turnoDaNoite: TurnoPrevisto[] = [{ data: D, inicioEm: new Date(em(D, '19:00')), fimEm: new Date(em('2027-02-23', '03:00')) }];

  it('o turno que passa da meia-noite conta inteiro', () => {
    const batidas = [batida(D, '19:05', 'entrada'), batida(D, '22:00', 'intervalo_inicio'), batida(D, '23:00', 'intervalo_fim')];
    const h = horasTrabalhadas(batidas, turnoDaNoite, em('2027-02-23', '01:30'));
    expect(h).toMatchObject({ sabe: true, minutos: 175 + 150, pausaMin: 60 });
    // Sem a escala, a conta é a mesma.
    expect(horasTrabalhadas(batidas, [], em('2027-02-23', '01:30'))).toEqual(h);
  });
  it('quem trabalhou em duas lojas no mesmo turno tem as duas contadas', () => {
    const batidas = [batida(D, '11:00', 'entrada'), batida(D, '15:00', 'saida'), batida(D, '16:00', 'entrada')];
    const h = horasTrabalhadas(batidas, [], em(D, '18:00'));
    expect(h).toMatchObject({ sabe: true, minutos: 6 * 60, pausaMin: 60 });
    expect(deOndeSairamAsHoras(h, hora)).toBe('Pelo ponto: entrou às 11:00, com 1 hora de intervalo');
  });
  it('no intervalo, conta até a hora em que parou; e quem acabou de sair tem o turno inteiro', () => {
    const batidas = [batida(D, '16:00', 'entrada'), batida(D, '18:00', 'intervalo_inicio')];
    expect(horasTrabalhadas(batidas, [], em(D, '18:20'))).toMatchObject({ sabe: true, minutos: 120, pausaMin: 20 });
    const saiu = horasTrabalhadas([batida(D, '16:00', 'entrada'), batida(D, '22:10', 'saida')], [], em(D, '22:30'));
    expect(saiu).toMatchObject({ sabe: true, minutos: 370, pausaMin: 0, saiuEm: em(D, '22:10') });
    expect(deOndeSairamAsHoras(saiu, hora)).toBe('Pelo ponto: entrou às 16:00, sem intervalo, e já tinha saído, às 22:10');
  });
  it('sem batida, com a saída esquecida ou com uma faltando, diz que não sabe, e nunca zero', () => {
    const acidente = em(D, '21:40');
    expect(horasTrabalhadas([], [], acidente)).toEqual({ sabe: false, porque: 'sem_batida' });
    expect(horasTrabalhadas([batida(D, '22:00', 'entrada')], [], acidente)).toEqual({ sabe: false, porque: 'sem_batida' });
    // Saiu ontem e não bateu hoje.
    expect(horasTrabalhadas([batida('2027-02-21', '16:00', 'entrada'), batida('2027-02-21', '23:00', 'saida')], [], acidente)).toEqual({ sabe: false, porque: 'sem_batida' });
    // Entrou ontem e esqueceu a saída.
    expect(horasTrabalhadas([batida('2027-02-21', '16:00', 'entrada')], [], acidente)).toEqual({ sabe: false, porque: 'sem_saida' });
    expect(horasTrabalhadas([batida(D, '16:00', 'entrada'), batida(D, '18:00', 'entrada')], [], acidente)).toEqual({ sabe: false, porque: 'incompleta' });
    expect(horasTrabalhadas([batida(D, '18:00', 'intervalo_fim')], [], acidente)).toEqual({ sabe: false, porque: 'incompleta' });
    expect(deOndeSairamAsHoras({ sabe: false, porque: 'sem_batida' }, hora)).toBe('O ponto não tem batida dessa pessoa nesse turno');
  });
  it('a batida desconsiderada não conta', () => {
    const batidas = [batida(D, '15:00', 'entrada', { desconsiderada: true }), batida(D, '16:00', 'entrada')];
    expect(horasTrabalhadas(batidas, [], em(D, '17:00'))).toMatchObject({ sabe: true, minutos: 60 });
  });
});

describe('o que a ficha diz, e o que ela nunca diz', () => {
  it('as três perguntas: falta uma enquanto o lugar e o que fazia não estiverem os dois', () => {
    expect(perguntasQueFaltam(caso())).toEqual([]);
    expect(perguntasQueFaltam(caso({ onde: null }))).toEqual(['fazia']);
    expect(perguntasQueFaltam(caso({ hora: null, viu: null }))).toEqual(['hora', 'viu']);
  });

  it('só diz que foi comunicado com o número', () => {
    const semNumero = caso({ mandadoEm: new Date(em(HOJE, '10:20')) });
    const prazos = prazosDoAcidente(semNumero.dia, null, []);
    for (const hoje of [HOJE, '2027-03-10', '2027-12-01']) {
      const tudo = JSON.stringify([faixaDoCaso(semNumero, prazos, hoje, quando), linhasDosPrazos(semNumero, prazos, null, hoje), seloDoPrazo(semNumero, prazos.comunicar, hoje)]);
      expect(tudo).not.toMatch(/comunicado|foi comunicad/i);
    }
    expect(faixaDoCaso(semNumero, prazos, '2027-02-24', quando)).toMatchObject({ tom: 'warn', texto: expect.stringContaining('ainda não voltou') });
    expect(faixaDoCaso(caso(), prazos, '2027-02-24', quando)).toEqual({
      tom: 'crit', titulo: 'O prazo para comunicar passou na terça, 23/02', texto: 'Comunique mesmo assim, e hoje. Quem envia é o contador.',
    });
  });

  it('o que ninguém respondeu sai como "não sei", nunca em branco nem inventado', () => {
    const vazio = caso({ hora: null, onde: null, fazia: null, viu: null, parte: null, atendida: null, atendidaOnde: null, atendidaHora: null });
    const t = textoParaOContador(vazio, { nome: 'Bia', funcao: null, loja: 'Loja Centro' }, '2027-02-23', { sabe: false, porque: 'sem_batida' }, HOJE);
    expect(t).toContain('Pessoa: Bia, Loja Centro\nQuando: segunda, 22/02, não sei a hora\nJá tinha trabalhado: não sei\nOnde: não sei\nO que fazia: não sei\nParte do corpo: não sei\nQuem viu: não sei\nFoi atendida: não sei');
    expect(textoParaOContador(caso({ atendida: false }), { nome: 'Bia', funcao: null, loja: 'Loja Centro' }, '2027-02-23', { sabe: false, porque: 'sem_batida' }, HOJE)).toContain('Foi atendida: não\n');
  });

  it('nenhuma frase nem parte do corpo fala do que é do médico', () => {
    const textos = [...Object.values(PARTES_DO_CORPO), recadoDoPapel('Bia', '(11) 5555-0100'), recadoDaCopia('Bia', '2027-02-22', HOJE), recadoAoSindicato('Loja Centro', '2027-02-22', NUMERO_DO_DESENHO)];
    for (const t of textos) expect([t, falaDeSaude(t)]).toEqual([t, null]);
    expect(textos.join(' ')).not.toMatch(/culpa/i);
    expect(recadoDoPapel('Bia', null)).toBe('Bia, melhoras. Mande a foto do papel do médico direto para o contador.\n\nNão precisa mandar para a loja.');
  });

  it('os números são os da lei, cada um com a fonte e a regra que a tela mostra', () => {
    expect(ACIDENTE).toEqual({ diasDaLoja: 15, diasDoExameDaVolta: 30, mesesDeEmprego: 12 });
    for (const chave of Object.values(FONTE_DO_NUMERO_DO_ACIDENTE)) expect(REGRAS.some((r) => r.fonte === chave)).toBe(true);
  });
});
