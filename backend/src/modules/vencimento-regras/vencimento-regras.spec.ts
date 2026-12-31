import { somarDias } from '../../common/data';
import {
  CODIGO_DA_UF,
  NOME_DA_UF,
  type Prazo,
  type Regra,
  diasEntre,
  entraNaConta,
  lugarDaLoja,
  lugarNaTela,
  municipioValido,
  normalizarCidade,
  prazoNaTela,
  proximaData,
  regraDoLugar,
  regraParaALoja,
  situacaoDaRegra,
  somarMeses,
  ultimoDiaUtil,
  valeAte,
} from './vencimento-regras';
import { contatosPorCidade, oQueFaltaNoContato, TELEFONE_DA_VIGILANCIA } from './contatos-por-cidade';
import { limiteDoVale } from './regra-do-vale';
import { TIPOS_COM_REGRA, enderecoDaNorma, fraseDoHistorico, temRegra } from './vencimento-regras.service';
import { ehReservada } from '../vencimentos/vencimentos.regras';

// Vencimentos, fase V3 — as regras puras das "Regras por cidade": a mais específica vence, os 180 + 30 dias da conferência, a
// cidade da loja, o prazo escrito e a próxima data. As contas de data não dependem de fuso nem do relógio.

const HOJE = '2026-12-21';
const SEM: Omit<Prazo, 'prazoTipo'> = { prazoMeses: null, prazoDia: null, prazoMes: null, prazoTexto: null };
const regra = (p: Partial<Regra>): Regra => ({
  id: 'r',
  tipo: 'licenca_sanitaria',
  abrangencia: 'brasil',
  uf: null,
  codigoMunicipio: null,
  municipio: null,
  prazoTipo: 'meses',
  ...SEM,
  prazoMeses: 12,
  folgaDias: 60,
  norma: 'Norma de teste',
  normaUrl: null,
  observacao: null,
  conferidaEm: HOJE,
  ativa: true,
  ...p,
});
const BRASIL = regra({ id: 'brasil' });
const ESTADO = regra({ id: 'estado', abrangencia: 'estado', uf: 'RJ' });
const CIDADE = regra({ id: 'cidade', abrangencia: 'cidade', uf: 'RJ', codigoMunicipio: 3304557, municipio: 'Rio de Janeiro' });
const RIO = { uf: 'RJ', codigoMunicipio: 3304557, municipio: 'Rio de Janeiro' };
const NITEROI = { uf: 'RJ', codigoMunicipio: 3303302, municipio: 'Niterói' };

describe('regras por cidade — a conferência', () => {
  it('conferida até 180 dias, "conferir de novo" depois, e na conta das lojas só até 210', () => {
    const haDias = (n: number) => somarDias(HOJE, -n);
    expect([0, 180].map((n) => situacaoDaRegra(haDias(n), HOJE))).toEqual(['conferida', 'conferida']);
    expect([181, 210, 211, 900].map((n) => situacaoDaRegra(haDias(n), HOJE))).toEqual(Array(4).fill('conferir_de_novo'));
    expect([0, 180, 181, 210].every((n) => entraNaConta(haDias(n), HOJE))).toBe(true);
    expect([211, 900].some((n) => entraNaConta(haDias(n), HOJE))).toBe(false);
    expect(situacaoDaRegra(null, HOJE)).toBe('a_confirmar');
    expect(entraNaConta(null, HOJE)).toBe(false);
    // "Vale até" é o último dia em que ela ainda entra na conta.
    const conferida = '2026-05-20';
    expect(entraNaConta(conferida, valeAte(conferida))).toBe(true);
    expect(entraNaConta(conferida, somarDias(valeAte(conferida), 1))).toBe(false);
    expect(diasEntre('2026-02-28', '2026-03-01')).toBe(1);
  });
});

describe('regras por cidade — qual vale', () => {
  const todas = [BRASIL, ESTADO, CIDADE];
  it('a mais específica vence: cidade, estado, Brasil', () => {
    expect(regraDoLugar(todas, 'licenca_sanitaria', RIO, HOJE).regra?.id).toBe('cidade');
    expect(regraDoLugar(todas, 'licenca_sanitaria', NITEROI, HOJE).regra?.id).toBe('estado');
    expect(regraDoLugar(todas, 'licenca_sanitaria', { uf: 'SP', codigoMunicipio: 3550308, municipio: 'São Paulo' }, HOJE).regra?.id).toBe('brasil');
    // A ordem em que o banco devolve não muda nada.
    expect(regraDoLugar([...todas].reverse(), 'licenca_sanitaria', RIO, HOJE).regra?.id).toBe('cidade');
    expect(regraDoLugar(todas, 'avcb', RIO, HOJE)).toEqual({ regra: null, motivo: 'sem_regra' });
  });

  it('a da cidade sem conferência valendo não é trocada pela do estado: a loja usa só a data do papel', () => {
    const aConfirmar = { ...CIDADE, conferidaEm: null };
    const velha = { ...CIDADE, conferidaEm: somarDias(HOJE, -211) };
    const tolerada = { ...CIDADE, conferidaEm: somarDias(HOJE, -210) };
    expect(regraDoLugar([BRASIL, ESTADO, aConfirmar], 'licenca_sanitaria', RIO, HOJE)).toEqual({ regra: null, motivo: 'sem_conferencia' });
    expect(regraDoLugar([BRASIL, ESTADO, velha], 'licenca_sanitaria', RIO, HOJE)).toEqual({ regra: null, motivo: 'sem_conferencia' });
    expect(regraDoLugar([BRASIL, ESTADO, tolerada], 'licenca_sanitaria', RIO, HOJE).regra?.id).toBe('cidade');
    // A desligada não existe para a loja: aí sim vale a do estado.
    expect(regraDoLugar([BRASIL, ESTADO, { ...CIDADE, ativa: false }], 'licenca_sanitaria', RIO, HOJE).regra?.id).toBe('estado');
  });

  it('sem cidade, sem regra; a cidade só pelo nome não recebe regra quando há regra de cidade no estado', () => {
    expect(regraDoLugar(todas, 'licenca_sanitaria', null, HOJE)).toEqual({ regra: null, motivo: 'sem_cidade' });
    const semCodigo = { uf: 'RJ', codigoMunicipio: null, municipio: 'Rio de Janero' };
    expect(regraDoLugar(todas, 'licenca_sanitaria', semCodigo, HOJE)).toEqual({ regra: null, motivo: 'cidade_sem_codigo' });
    // O papel que no estado não tem regra de cidade não tem dúvida: vale a do estado.
    expect(regraDoLugar([BRASIL, ESTADO], 'licenca_sanitaria', semCodigo, HOJE).regra?.id).toBe('estado');
  });
});

describe('regras por cidade — a cidade da loja', () => {
  const cidades = [
    { uf: 'RJ', codigoMunicipio: 3304557, municipio: 'Rio de Janeiro' },
    { uf: 'SP', codigoMunicipio: 3550308, municipio: 'São Paulo' },
  ];
  it('o código do IBGE manda, e o estado sai dele', () => {
    expect(lugarDaLoja([{ uf: null, codigoMunicipio: 3304557, municipio: null }], cidades)).toEqual(RIO);
    expect(lugarDaLoja([{ uf: 'RJ', codigoMunicipio: '3303302', municipio: 'Niterói' }], cidades)).toEqual(NITEROI);
  });
  it('o código que não é do estado escrito ao lado não serve: vale o cadastro seguinte', () => {
    const errado = { uf: 'SP', codigoMunicipio: 3304557, municipio: 'Rio de Janeiro' };
    expect(lugarDaLoja([errado], cidades)).toBeNull();
    expect(lugarDaLoja([errado, { uf: 'sp', municipio: 'SAO PAULO' }], cidades)).toEqual({ uf: 'SP', codigoMunicipio: 3550308, municipio: 'São Paulo' });
  });
  it('sem o código, casa pelo nome dentro do mesmo estado, sem acento e sem maiúscula', () => {
    expect(lugarDaLoja([{ uf: 'rj', municipio: ' RIO  DE JANEIRO ' }], cidades)).toEqual(RIO);
    expect(lugarDaLoja([{ uf: 'RJ', municipio: 'Rio de Janeiro - RJ' }], cidades)).toEqual(RIO);
    // O mesmo nome noutro estado não é a mesma cidade.
    expect(lugarDaLoja([{ uf: 'MG', municipio: 'Rio de Janeiro' }], cidades)).toEqual({ uf: 'MG', codigoMunicipio: null, municipio: 'Rio de Janeiro' });
    expect(normalizarCidade("Santa Bárbara d'Oeste")).toBe('santa barbara d oeste');
  });
  it('sem estado, ou sem nada, não há lugar', () => {
    expect(lugarDaLoja([{ uf: '', municipio: 'Rio de Janeiro' }, { uf: 'XX', municipio: 'Rio de Janeiro' }, null, undefined], cidades)).toBeNull();
    expect(lugarDaLoja([], cidades)).toBeNull();
    expect(municipioValido('0')).toBeNull();
    expect(municipioValido(9999999)).toBeNull();
    expect(municipioValido('2012345')).toBeNull(); // 20 não é estado nenhum
  });
  it('os 27 estados têm código e nome', () => {
    expect(Object.keys(CODIGO_DA_UF)).toHaveLength(27);
    expect(Object.keys(NOME_DA_UF).sort()).toEqual(Object.keys(CODIGO_DA_UF).sort());
    expect(new Set(Object.values(CODIGO_DA_UF)).size).toBe(27);
  });
  it('o lugar como a tela escreve', () => {
    expect([BRASIL, ESTADO, CIDADE].map(lugarNaTela)).toEqual(['Brasil', 'RJ (estado)', 'Rio de Janeiro, RJ']);
  });
});

describe('regras por cidade — o prazo', () => {
  const p = (x: Partial<Prazo> & { prazoTipo: Prazo['prazoTipo'] }): Prazo => ({ ...SEM, ...x });
  it('o prazo como a tela escreve', () => {
    expect([1, 6, 12, 18, 24, 60].map((n) => prazoNaTela(p({ prazoTipo: 'meses', prazoMeses: n })))).toEqual(['1 mês', '6 meses', '12 meses', '18 meses', '2 anos', '5 anos']);
    expect(prazoNaTela(p({ prazoTipo: 'dia_fixo', prazoDia: 10, prazoMes: 7 }))).toBe('10 de julho');
    expect(prazoNaTela(p({ prazoTipo: 'dia_fixo', prazoDia: 1, prazoMes: 3 }))).toBe('1º de março');
    expect(prazoNaTela(p({ prazoTipo: 'ultimo_dia_util', prazoMes: 4 }))).toBe('Último dia útil de abril');
    expect(prazoNaTela(p({ prazoTipo: 'sem_validade' }))).toBe('Sem validade');
    expect(prazoNaTela(p({ prazoTipo: 'texto', prazoTexto: 'Sempre em dia' }))).toBe('Sempre em dia');
  });

  it('somar meses fica no último dia do mês, nunca no mês seguinte', () => {
    expect(somarMeses('2026-08-31', 6)).toBe('2027-02-28');
    expect(somarMeses('2027-08-31', 6)).toBe('2028-02-29');
    expect(somarMeses('2026-12-21', 6)).toBe('2027-06-21');
    expect(somarMeses('2026-12-21', 60)).toBe('2031-12-21');
    expect(somarMeses('2026-01-15', 11)).toBe('2026-12-15');
  });

  it('o último dia útil não é sábado, domingo nem feriado nacional', () => {
    expect(ultimoDiaUtil(2027, 4)).toBe('2027-04-30'); // sexta
    expect(ultimoDiaUtil(2028, 4)).toBe('2028-04-28'); // 30/04/2028 é domingo
    expect(ultimoDiaUtil(2027, 10)).toBe('2027-10-29'); // 31 é domingo, 30 é sábado
    expect(ultimoDiaUtil(2029, 3)).toBe('2029-03-29'); // 31 é sábado, 30 é a Sexta-feira da Paixão
  });

  it('a próxima data: em meses conta de hoje; no calendário, a primeira depois de hoje e do vencimento de agora', () => {
    expect(proximaData(p({ prazoTipo: 'meses', prazoMeses: 6 }), HOJE, '2026-12-25')).toBe('2027-06-21');
    const abril = p({ prazoTipo: 'ultimo_dia_util', prazoMes: 4 });
    expect(proximaData(abril, HOJE)).toBe('2027-04-30');
    expect(proximaData(abril, HOJE, '2026-04-30')).toBe('2027-04-30'); // já venceu: o próximo abril
    expect(proximaData(abril, HOJE, '2027-04-30')).toBe('2028-04-28'); // renova antes: o abril seguinte
    const julho = p({ prazoTipo: 'dia_fixo', prazoDia: 10, prazoMes: 7 });
    expect(proximaData(julho, HOJE)).toBe('2027-07-10');
    expect(proximaData(julho, '2027-07-10')).toBe('2028-07-10'); // no próprio dia, o próximo é o do ano que vem
    expect(proximaData(p({ prazoTipo: 'sem_validade' }), HOJE, '2027-04-30')).toBeNull();
    expect(proximaData(p({ prazoTipo: 'texto', prazoTexto: 'Sempre em dia' }), HOJE)).toBeNull();
  });

  it('o que a loja recebe: o prazo escrito, a norma, a conferência e a próxima data', () => {
    const r = regra({ ...CIDADE, prazoTipo: 'ultimo_dia_util', prazoMeses: null, prazoMes: 4, normaUrl: 'https://exemplo.gov.br/norma' });
    expect(regraParaALoja(r, HOJE, '2027-04-30')).toEqual({
      onde: 'Rio de Janeiro, RJ',
      prazoTipo: 'ultimo_dia_util',
      prazo: 'Último dia útil de abril',
      folga: 60,
      norma: 'Norma de teste',
      normaUrl: 'https://exemplo.gov.br/norma',
      observacao: null,
      conferidaEm: HOJE,
      proxima: '2028-04-28',
    });
  });
});

describe('regras por cidade — o que o console aceita', () => {
  it('só papel que norma pública rege tem regra (nunca contrato, seguro, sócio, auto de infração ou saúde)', () => {
    expect(TIPOS_COM_REGRA.map((t) => t.tipo)).toEqual(expect.arrayContaining(['alvara', 'avcb', 'licenca_sanitaria', 'caixa_dagua', 'pragas', 'extintores', 'taxa_prefeitura']));
    expect(TIPOS_COM_REGRA.some((t) => ehReservada(t.categoria))).toBe(false);
    for (const fora of ['seguro', 'aluguel', 'auto_infracao', 'socio', 'saude', 'outro', '', null, undefined]) expect(temRegra(fora)).toBe(false);
  });

  it('o telefone da Vigilância: só com a peça ligada, nunca como papel de loja, e com um número de verdade', () => {
    const antes = process.env.SEGURANCA_DOS_ALIMENTOS;
    try {
      delete process.env.SEGURANCA_DOS_ALIMENTOS;
      expect(contatosPorCidade()).toEqual([]);
      process.env.SEGURANCA_DOS_ALIMENTOS = '1';
      expect(contatosPorCidade().map((c) => [c.tipo, c.nome])).toEqual([['telefone_da_vigilancia', 'Telefone da Vigilância Sanitária']]);
    } finally {
      if (antes === undefined) delete process.env.SEGURANCA_DOS_ALIMENTOS;
      else process.env.SEGURANCA_DOS_ALIMENTOS = antes;
    }
    expect(temRegra(TELEFONE_DA_VIGILANCIA)).toBe(false);
    const falta = (prazoTexto: string | null, folga: number | null = null, prazoTipo: 'texto' | 'meses' = 'texto') => oQueFaltaNoContato({ prazoTipo, prazoTexto }, folga);
    expect([falta('156'), falta('(00) 0000-0000, das 8:00 às 17:00')]).toEqual([null, null]);
    expect([falta('ligue na prefeitura'), falta('1 5'), falta(null), falta(null, null, 'meses')]).toEqual(Array(4).fill('Escreva o telefone, com o DDD quando houver.'));
    expect(falta('156', 10)).toBe('O telefone não tem folga.');
  });

  it('o endereço da norma: só https, com domínio, sem usuário e senha', () => {
    expect(enderecoDaNorma(' https://www.exemplo.gov.br/a/b?c=1 ')).toBe('https://www.exemplo.gov.br/a/b?c=1');
    expect(enderecoDaNorma('')).toBeNull();
    expect(enderecoDaNorma(null)).toBeNull();
    for (const ruim of ['http://exemplo.gov.br', 'exemplo.gov.br/norma', 'javascript:alert(1)', 'https://', 'https://localhost/x', 'https://127.0.0.1/x', 'https://a:b@exemplo.gov.br/', 'ftp://exemplo.gov.br'])
      expect(() => enderecoDaNorma(ruim)).toThrow();
  });

  it('o limite do vale sai da frase, e só da frase de forma fixa', () => {
    expect(limiteDoVale('Taxa de até 3,6% e repasse em até 15 dias corridos')).toEqual({ tetoCentesimos: 360, prazoDias: 15 });
    expect(limiteDoVale('Taxa de até 3% e repasse em até 9 dias corridos')).toEqual({ tetoCentesimos: 300, prazoDias: 9 });
    expect(limiteDoVale('Taxa de até  2,75% e repasse em até 10 dias corridos')).toEqual({ tetoCentesimos: 275, prazoDias: 10 });
    for (const ruim of ['Taxa de até 0% e repasse em até 15 dias corridos', 'Taxa de até 3,6% e repasse em até 15 dias', '3,6% em 15 dias', '', null]) expect(limiteDoVale(ruim)).toBeNull();
  });

  it('o histórico diz o que mudou, com o antes e o depois', () => {
    expect(fraseDoHistorico('regra_vencimento_criou', {})).toBe('Criou a regra.');
    expect(fraseDoHistorico('regra_vencimento_conferiu', {})).toBe('Conferiu a norma.');
    expect(fraseDoHistorico('regra_vencimento_editou', { de: { prazo: '6 meses', folga: 15 }, para: { prazo: '12 meses', folga: null }, conferenciaTirada: HOJE })).toBe(
      'Mudou o prazo de 6 meses para 12 meses; mudou a folga de 15 dias para a do papel. A conferência antiga deixou de valer.',
    );
    expect(fraseDoHistorico('regra_vencimento_editou', { de: { ligada: true }, para: { ligada: false } })).toBe('Desligou a regra.');
    expect(fraseDoHistorico('regra_vencimento_editou', null)).toBe('Mudou a regra.');
  });
});
