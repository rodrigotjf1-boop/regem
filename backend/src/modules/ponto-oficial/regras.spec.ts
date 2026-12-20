import {
  batidasDoCartao,
  competenciaDe,
  ehDia,
  fimDoMes,
  grupoDaColuna,
  horasDoDia,
  isoNoFuso,
  minutosDe,
  previaDoDia,
  situacaoDasHoras,
  somarPorGrupo,
  outraColuna,
  somarOutraColuna,
  FRASE_O_PONTO_PAROU_SEM_CULPAR_A_SENHA,
} from './regras';
import { PONTO_SEM_RELOGIO } from '../../common/ponto-oficial-leitura';
import { diaDoRegem, diasNoMes, lojasComOMesInteiroNaSecullum } from '../../common/ponto-na-secullum';

// AS REGRAS PURAS DO PONTO OFICIAL (fase P1, mig 588): o cartão tratado da Secullum → as batidas com o instante no fuso da loja,
// a situação do cartão, as horas pelo cálculo e a prévia do dia com a tolerância da CLT (PS-8). Sem banco e sem rede.

const SP = 'America/Sao_Paulo';
const cel = (campo: string, hora: string) => ({ campo, hora });

describe('ponto oficial · regras puras', () => {
  it('minutosDe lê "HH:mm", o negativo e as horas acima de 24; o resto é nulo', () => {
    expect(minutosDe('08:48')).toBe(528);
    expect(minutosDe('-01:30')).toBe(-90);
    expect(minutosDe('100:05')).toBe(6005);
    expect(minutosDe('08:60')).toBeNull();
    expect(minutosDe('Falta')).toBeNull();
    expect(minutosDe(null)).toBeNull();
  });

  it('isoNoFuso escreve a parede da loja com o deslocamento', () => {
    expect(isoNoFuso(new Date('2026-12-19T11:00:00Z'), SP)).toBe('2026-12-19T08:00:00-03:00');
    expect(isoNoFuso(new Date('2026-12-19T11:00:00Z'), 'UTC')).toBe('2026-12-19T11:00:00+00:00');
  });

  it('o cartão vira a sequência entrada → saída do intervalo → volta → saída, no fuso da loja', () => {
    const b = batidasDoCartao([cel('Saida2', '17:01'), cel('Entrada1', '08:02'), cel('Entrada2', '13:00'), cel('Saida1', '12:00')], '2026-12-19', SP);
    expect(b).toEqual([
      { tipo: 'entrada', instante: '2026-12-19T08:02:00-03:00' },
      { tipo: 'saida_intervalo', instante: '2026-12-19T12:00:00-03:00' },
      { tipo: 'volta', instante: '2026-12-19T13:00:00-03:00' },
      { tipo: 'saida', instante: '2026-12-19T17:01:00-03:00' },
    ]);
  });

  it('a saída depois da meia-noite fica no dia seguinte (o cartão é do dia do turno)', () => {
    const b = batidasDoCartao([cel('Entrada1', '18:00'), cel('Saida1', '02:00')], '2026-12-19', SP);
    expect(b.map((x) => x.instante)).toEqual(['2026-12-19T18:00:00-03:00', '2026-12-20T02:00:00-03:00']);
    expect(b.map((x) => x.tipo)).toEqual(['entrada', 'saida']);
  });

  it('a situação do cartão: lido, incompleto (a última é uma entrada) e sem batida', () => {
    expect(situacaoDasHoras([cel('Entrada1', '08:00'), cel('Saida1', '17:00')])).toBe('lido');
    expect(situacaoDasHoras([cel('Entrada1', '08:00')])).toBe('incompleto');
    expect(situacaoDasHoras([cel('Entrada1', '08:00'), cel('Saida1', '12:00'), cel('Entrada2', '13:00')])).toBe('incompleto');
    expect(situacaoDasHoras([])).toBe('sem_batida');
  });

  it('as colunas do cálculo caem nos três grupos pelo nome; a que não é hora fica de fora', () => {
    expect(grupoDaColuna('Normais')).toBe('normais');
    expect(grupoDaColuna('Not.')).toBe('noturnas');
    expect(grupoDaColuna('Noturnas')).toBe('noturnas');
    expect(grupoDaColuna('Ex50%')).toBe('extras');
    expect(grupoDaColuna('Ex100%')).toBe('extras');
    expect(grupoDaColuna('Faltas')).toBeNull();
    expect(grupoDaColuna('Atrasos')).toBeNull();
    expect(grupoDaColuna('')).toBeNull();
  });

  it('as horas do dia e do mês pelo cálculo, em minutos inteiros; o dia fora do cálculo é nulo', () => {
    const colunas = ['Normais', 'Faltas', 'Not.', 'Ex50%', 'Ex100%'];
    const linhas = [
      { data: '2026-12-18', valores: ['08:00', '', '01:00', '00:30', '00:15'] },
      { data: '2026-12-19', valores: ['07:20', '00:40', '00:00', '', '00:00'] },
    ];
    expect(horasDoDia(colunas, linhas, '2026-12-18')).toEqual({ normais: 480, noturnas: 60, extras: 45 });
    expect(horasDoDia(colunas, linhas, '2026-12-19')).toEqual({ normais: 440, noturnas: 0, extras: 0 });
    expect(horasDoDia(colunas, linhas, '2026-12-20')).toBeNull();
    expect(somarPorGrupo(colunas, ['160:00', '02:00', '10:30', '05:00', '01:00'])).toEqual({ normais: 9600, noturnas: 630, extras: 360 });
  });

  it('a competência, o fim do mês (bissexto) e o dia que existe', () => {
    expect(competenciaDe('2026-12-19')).toBe('2026-12-01');
    expect(fimDoMes('2028-02-01')).toBe('2028-02-29');
    expect(fimDoMes('2026-02-01')).toBe('2026-02-28');
    expect(ehDia('2026-12-19')).toBe(true);
    expect(ehDia('2026-02-30')).toBe(false);
    expect(ehDia('19/12/2026')).toBe(false);
  });

  describe('a prévia do dia com a tolerância da CLT (PS-8: 5 min por marcação, 10 no dia)', () => {
    const escala = { inicio: '08:00', fim: '17:00' };
    it('dentro da tolerância não conta nada', () => {
      expect(previaDoDia(['08:05', '17:04'], escala)).toEqual({ atrasoMin: 0, saidaAntesMin: 0, extraMin: 0 });
    });
    it('passou de 5 numa marcação: conta inteira (Súmula 366)', () => {
      expect(previaDoDia(['08:06', '17:00'], escala)).toEqual({ atrasoMin: 6, saidaAntesMin: 0, extraMin: 0 });
    });
    it('as duas no limite (5 e 5, somando 10): não conta; a saída 6 antes conta inteira', () => {
      expect(previaDoDia(['08:05', '16:55'], escala)).toEqual({ atrasoMin: 0, saidaAntesMin: 0, extraMin: 0 });
      expect(previaDoDia(['08:00', '16:54'], escala)).toEqual({ atrasoMin: 0, saidaAntesMin: 6, extraMin: 0 });
    });
    it('a saída depois do fim vira extra na prévia; a entrada antes não', () => {
      expect(previaDoDia(['07:30', '17:30'], escala)).toEqual({ atrasoMin: 0, saidaAntesMin: 0, extraMin: 30 });
    });
    it('o turno que vira a noite', () => {
      expect(previaDoDia(['22:10', '02:00'], { inicio: '22:00', fim: '02:00' })).toEqual({ atrasoMin: 10, saidaAntesMin: 0, extraMin: 0 });
    });
    it('sem escala ou sem batida: nulo', () => {
      expect(previaDoDia([], escala)).toBeNull();
      expect(previaDoDia(['08:00'], null)).toBeNull();
    });
  });

  it('sem o módulo do ponto oficial, o contrato responde "sem relógio": ninguém lido e todo dia do ponto do Regem', async () => {
    await expect(PONTO_SEM_RELOGIO.tipoDoRelogioDaLoja('t', 'u')).resolves.toBeNull();
    await expect(PONTO_SEM_RELOGIO.funcionarioNaSecullum('t', 'u', '12345678909')).resolves.toEqual({ existe: false, lidoEm: null });
    await expect(PONTO_SEM_RELOGIO.cartaoDoDia('t', 'c', '2026-03-16')).resolves.toEqual({
      situacao: 'nao_lido',
      lidoEm: null,
      batidas: [],
      horas: null,
    });
    await expect(PONTO_SEM_RELOGIO.fonteDoDia('t', 'u', '2026-03-16')).resolves.toBe('regem');
  });

  it('as outras colunas do cálculo (lacunas): "Trab.", "Atras.", "Faltas" pelo nome que a loja deu; a que não existe é nula, nunca zero', () => {
    expect(outraColuna('Trab.')).toBe('trabalhadas');
    expect(outraColuna('Horas Trabalhadas')).toBe('trabalhadas');
    expect(outraColuna('Atras.')).toBe('atrasos');
    expect(outraColuna('Faltas')).toBe('faltas');
    expect(outraColuna('Normais')).toBeNull();
    const colunas = ['Normais', 'Trab.', 'Atras.'];
    expect(somarOutraColuna(colunas, ['08:00', '08:30', '00:15'], 'trabalhadas')).toBe(510);
    expect(somarOutraColuna(colunas, ['08:00', '', '00:15'], 'trabalhadas')).toBe(0); // a coluna existe, o dia sem valor
    expect(somarOutraColuna(colunas, ['08:00', '08:30', '00:15'], 'faltas')).toBeNull();
    expect(FRASE_O_PONTO_PAROU_SEM_CULPAR_A_SENHA).not.toMatch(/senha da Secullum mudou/);
  });

  it('o mês da troca (item 4 das lacunas): os dias da Secullum por loja — o mês inteiro, o dia do Regem e a pessoa sem loja', () => {
    expect(diasNoMes('2026-02-01')).toBe(28);
    expect(diasNoMes('2026-03-01')).toBe(31);
    const marco = Array.from({ length: 31 }, (_, i) => `2026-03-${String(i + 1).padStart(2, '0')}`);
    const dias = new Map<string, Set<string>>([
      ['inteira', new Set(marco)],
      ['troca', new Set(marco.slice(14))],
    ]);
    expect(lojasComOMesInteiroNaSecullum(dias, '2026-03-01')).toEqual(['inteira']);
    expect(diaDoRegem(dias, 'TROCA', '2026-03-14')).toBe(true);
    expect(diaDoRegem(dias, 'troca', '2026-03-15')).toBe(false);
    expect(diaDoRegem(dias, 'fixa', '2026-03-20')).toBe(true);
    expect(diaDoRegem(dias, null, '2026-03-20')).toBe(true);
  });
});
