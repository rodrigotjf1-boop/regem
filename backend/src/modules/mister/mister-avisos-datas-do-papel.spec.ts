import { datasDoPapel } from '../vencimentos/leitor/contas';
import { campoPronto } from '../vencimentos/leitor/ficha';
import { botoesDoVencimento } from './mister-acoes-vencimentos';
import { TIPOS_DE_VENCIMENTO, semRespostaDasDatas, situacaoDoVencimento, situacoesDasDatas, vencimentoPodeIrA, type PapelComDatas } from './mister-avisos-vencimentos';

// OS AVISOS DO PAPEL COM VÁRIAS DATAS (leitor de documentos, LD1): qual data avisa em cada dia, com que lembrete, e quando o
// aviso fecha. As datas saem das MESMAS contas da leitura (`datasDoPapel`), com os papéis do protótipo.

const MEIO_DIA = 'T15:00:00Z'; // meio-dia em São Paulo
const em = (dia: string): Date => new Date(`${dia}${MEIO_DIA}`);
const campo = (tipo: string, chave: string, partes: Record<string, string | number | boolean | null>) =>
  campoPronto(tipo, chave, partes, { pagina: 1, clausula: null, trecho: 'x', duasVezes: true, origem: 'papel', noArquivo: null })!;

const AUTO = [campo('auto_infracao', 'ciencia', { dia: '2026-12-21' }), campo('auto_infracao', 'prazo', { quantos: 15, unidade: 'dias', ate: null }), campo('auto_infracao', 'desc', { porcento: 20, quantos: 20, unidade: 'dias', ate: null, desiste: true })];
const ALUGUEL = [campo('aluguel', 'prazo', { meses: 60, inicio: '2023-07-01', fim: '2028-06-30' })];
const SEGURO = [campo('seguro', 'vig', { inicio: '2026-02-15', fim: '2027-02-15' }), campo('seguro', 'par', { quantas: 12, valor: 214, ultima: '2027-01-15' })];
const LUZ = [campo('conta_luz', 'venc', { dia: '2027-01-05' })];
const CONVENCAO = [campo('convencao', 'vig', { inicio: '2026-03-01', fim: '2028-02-29', dataBaseDia: 1, dataBaseMes: 3 })];

const papel = (tipo: string, categoria: string, campos: readonly any[], x: Partial<PapelComDatas> = {}): PapelComDatas => ({
  tenantId: 'e',
  unidadeId: 'u',
  papelId: 'p',
  tipo,
  nome: 'O papel',
  categoria,
  quemAbre: 'gestao',
  loja: 'Loja Centro',
  fuso: 'America/Sao_Paulo',
  datas: datasDoPapel({ tipo, campos, hoje: '2026-12-23' }),
  avisoAluguelMeses: 18,
  avisoSeguroDias: 60,
  ...x,
});
/** O que está aberto em cada dia: chave curta, marco e título, sem o nome do papel e da loja. */
const nos = (p: PapelComDatas, dias: readonly string[]) =>
  dias.map((d) => [d, situacoesDasDatas(p, em(d)).map((s) => `${s.chave.replace('papel:p:', '')} ${s.dados!.marco}: ${s.titulo.replace('O papel · Loja Centro: ', '')}`)]);

describe('o auto de infração: a defesa e o desconto', () => {
  // 15 dias corridos depois de 21/12/2026 = 05/01/2027; a folga do auto é de 5 dias: 31/12/2026.
  const p = papel('auto_infracao', 'auto_infracao', AUTO);

  it('avisa 3 dias antes do último dia seguro, nele, no dia do prazo e depois dele; o desconto, 3 dias antes', () => {
    expect(nos(p, ['2026-12-27', '2026-12-28', '2026-12-31', '2027-01-01', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-10', '2027-01-11'])).toEqual([
      ['2026-12-27', []],
      ['2026-12-28', ['2027-01-05 antes: o último dia seguro é 31/12/2026']],
      ['2026-12-31', ['2027-01-05 dia_seguro: hoje é o último dia seguro']],
      ['2027-01-01', ['2027-01-05 dia_seguro: passou do último dia seguro (31/12/2026)']],
      ['2027-01-05', ['2027-01-05 no_dia: o prazo acaba hoje']],
      ['2027-01-06', ['2027-01-05 vencido: o prazo da defesa acabou em 05/01/2027']],
      ['2027-01-07', ['2027-01-05 vencido: o prazo da defesa acabou em 05/01/2027', 'desconto:2027-01-10 antes: o desconto da multa acaba em 10/01/2027']],
      ['2027-01-10', ['2027-01-05 vencido: o prazo da defesa acabou em 05/01/2027', 'desconto:2027-01-10 no_dia: o desconto da multa acaba hoje']],
      ['2027-01-11', ['2027-01-05 vencido: o prazo da defesa acabou em 05/01/2027']],
    ]);
  });

  it('o aviso é só do presidente, não pede "o papel novo" e o do desconto diz o que pagar com ele significa', () => {
    const [defesa, desconto] = situacoesDasDatas(p, em('2027-01-07'));
    expect(defesa.dados).toMatchObject({ soPresidente: true, semBaixa: true, data: 'Último dia da defesa', diaSeguro: '2026-12-31', venceEm: '2027-01-05' });
    expect(vencimentoPodeIrA(defesa, 'gerente')).toBe(false);
    expect(vencimentoPodeIrA(defesa, 'presidente')).toBe(true);
    expect(desconto.detalhe).toBe('Pagar com ele é desistir da defesa.');
    expect(botoesDoVencimento('p', defesa.dados as any).map((b) => b.titulo)).toEqual(['Estou resolvendo', 'Ver o papel']);
    expect(botoesDoVencimento('p', desconto.dados as any).map((b) => b.titulo)).toEqual(['Ver o papel']);
    expect(botoesDoVencimento('p').map((b) => b.titulo)).toEqual(['Estou resolvendo', 'Já renovei', 'Ver o papel']);
  });
});

describe('o aluguel: a janela da renovação', () => {
  // Fim em 30/06/2028: a janela vai de 30/06/2027 a 30/12/2027; o último dia seguro dela é 30/11/2027.
  const p = papel('aluguel', 'contrato_seguro', ALUGUEL);

  it('lembra 18, 13 e 12 meses antes do fim, por poucos dias, e o aviso firme sai no último dia seguro da janela', () => {
    expect(nos(p, ['2026-12-29', '2026-12-30', '2027-01-13', '2027-01-14', '2027-05-30', '2027-06-30', '2027-07-30', '2027-11-29', '2027-11-30', '2027-12-30'])).toEqual([
      ['2026-12-29', []],
      ['2026-12-30', ['renovacao_18:2028-06-30 meses_18: faltam 18 meses para o fim']],
      ['2027-01-13', ['renovacao_18:2028-06-30 meses_18: faltam 18 meses para o fim']],
      ['2027-01-14', []],
      ['2027-05-30', ['renovacao_13:2028-06-30 meses_13: faltam 13 meses para o fim']],
      ['2027-06-30', ['renovacao_12:2028-06-30 meses_12: a janela da renovação abriu']],
      ['2027-07-30', []],
      ['2027-11-29', []],
      ['2027-11-30', ['2027-12-30 dia_seguro: hoje é o último dia seguro']],
      ['2027-12-30', ['2027-12-30 dia_seguro: o prazo acaba hoje']],
    ]);
  });

  it('fechada a janela, quem avisa é o fim do contrato, 90 dias antes', () => {
    expect(nos(p, ['2027-12-31', '2028-03-31', '2028-04-01', '2028-06-30', '2028-07-01'])).toEqual([
      ['2027-12-31', []],
      ['2028-03-31', []],
      ['2028-04-01', ['2028-06-30 dia_seguro: hoje é o último dia seguro']],
      ['2028-06-30', ['2028-06-30 dia_seguro: vence hoje']],
      ['2028-07-01', ['2028-06-30 vencido: venceu em 30/06/2028']],
    ]);
  });

  it('com o ajuste em 13 meses, o lembrete dos 18 não sai', () => {
    const depois = papel('aluguel', 'contrato_seguro', ALUGUEL, { avisoAluguelMeses: 13 });
    expect(nos(depois, ['2026-12-30', '2027-05-30', '2027-06-30']).map((x) => (x[1] as string[]).length)).toEqual([0, 1, 1]);
  });
});

describe('o seguro, a conta e a convenção', () => {
  it('o seguro avisa 60 dias antes do fim, 30 e 15; a última parcela, 3 dias antes', () => {
    const p = papel('seguro', 'contrato_seguro', SEGURO);
    expect(nos(p, ['2026-12-16', '2026-12-17', '2027-01-12', '2027-01-15', '2027-01-16', '2027-01-31', '2027-02-15', '2027-02-16'])).toEqual([
      ['2026-12-16', []],
      ['2026-12-17', ['2027-02-15 antes: o último dia seguro é 16/01/2027']],
      ['2027-01-12', ['2027-02-15 antes: o último dia seguro é 16/01/2027', 'parcela:2027-01-15 antes: a última parcela vence em 15/01/2027']],
      ['2027-01-15', ['2027-02-15 antes: o último dia seguro é 16/01/2027', 'parcela:2027-01-15 no_dia: a última parcela vence hoje']],
      ['2027-01-16', ['2027-02-15 dia_seguro: hoje é o último dia seguro']],
      ['2027-01-31', ['2027-02-15 ultimos_dias: passou do último dia seguro (16/01/2027)']],
      ['2027-02-15', ['2027-02-15 ultimos_dias: vence hoje']],
      ['2027-02-16', ['2027-02-15 vencido: venceu em 15/02/2027']],
    ]);
    const em30 = papel('seguro', 'contrato_seguro', SEGURO, { avisoSeguroDias: 30 });
    expect(nos(em30, ['2026-12-17', '2027-01-16'])).toEqual([
      ['2026-12-17', []],
      ['2027-01-16', ['2027-02-15 dia_seguro: hoje é o último dia seguro']],
    ]);
  });

  it('a conta de luz avisa no último dia seguro e no vencimento; no dia seguinte, some (não se sabe se foi paga)', () => {
    const p = papel('conta_luz', 'outro', LUZ);
    expect(nos(p, ['2027-01-01', '2027-01-02', '2027-01-05', '2027-01-06', '2027-03-01'])).toEqual([
      ['2027-01-01', []],
      ['2027-01-02', ['2027-01-05 dia_seguro: hoje é o último dia seguro']],
      ['2027-01-05', ['2027-01-05 no_dia: vence hoje']],
      ['2027-01-06', []],
      ['2027-03-01', []],
    ]);
    const [aviso] = situacoesDasDatas(p, em('2027-01-02'));
    expect(aviso).toMatchObject({ tipo: 'vencimento_dia_seguro', dados: { semBaixa: true, soPresidente: false } });
  });

  it('a convenção avisa a data-base 30 dias antes, uma vez, e o fim 60 dias antes', () => {
    const p = papel('convencao', 'contrato_seguro', CONVENCAO);
    expect(nos(p, ['2027-01-29', '2027-01-30', '2027-03-01', '2027-03-02', '2027-12-30', '2027-12-31'])).toEqual([
      ['2027-01-29', []],
      ['2027-01-30', ['data_base:2027-03-01 antes: a data-base é em 01/03/2027']],
      ['2027-03-01', ['data_base:2027-03-01 no_dia: a data-base é hoje']],
      ['2027-03-02', []],
      ['2027-12-30', []],
      ['2027-12-31', ['2028-02-29 dia_seguro: hoje é o último dia seguro']],
    ]);
  });
});

describe('o que não muda', () => {
  it('a chave do aviso da data que vale é a de sempre: o papel que ganhou ficha continua no mesmo episódio', () => {
    const p = papel('seguro', 'contrato_seguro', [campo('seguro', 'vig', { inicio: '2026-02-15', fim: '2027-02-15' })]);
    const deSempre = situacaoDoVencimento({ ...p, venceEm: '2027-02-15', folgaDias: 30 }, em('2027-01-16'))!;
    const [agora] = situacoesDasDatas(p, em('2027-01-16'));
    expect(agora.chave).toBe(deSempre.chave);
    expect(agora.tipo).toBe(deSempre.tipo);
    expect(agora.dados!.marco).toBe(deSempre.dados!.marco);
  });

  it('o dia do aviso vira às 9h da loja, no fuso dela', () => {
    const p = papel('conta_luz', 'outro', LUZ);
    expect(situacoesDasDatas(p, new Date('2027-01-02T11:59:00Z'))).toEqual([]); // 8h59 em São Paulo
    expect(situacoesDasDatas(p, new Date('2027-01-02T12:00:00Z'))).toHaveLength(1);
    expect(situacoesDasDatas({ ...p, fuso: 'America/Manaus' }, new Date('2027-01-02T12:00:00Z'))).toEqual([]);
  });

  it('a licença lida continua obrigatória, e os dois tipos de aviso são os de sempre', () => {
    const datas = [{ chave: 'proxima', nome: 'Próxima visita', dia: '2027-03-10', conta: 'x', folgaDias: 15, decide: true }];
    const [s] = situacoesDasDatas(papel('extintores', 'seguranca', [], { datas }), em('2027-02-23'));
    expect(s.tipo).toBe('vencimento_da_lei');
    expect(s.detalhe).toContain('dê baixa com o papel novo em "Já renovei"');
    expect(TIPOS_DE_VENCIMENTO).toEqual(['vencimento_da_lei', 'vencimento_dia_seguro']);
  });

  it('"se ninguém responder" diz o que o Regem faz: a data, e que o lembrete fecha sozinho', () => {
    const p = papel('auto_infracao', 'auto_infracao', AUTO);
    const [defesa, desconto] = situacoesDasDatas(p, em('2027-01-07'));
    expect(semRespostaDasDatas(situacoesDasDatas(p, em('2026-12-31'))[0].dados)).toBe('Último dia da defesa: 05/01/2027. O aviso continua aberto');
    expect(semRespostaDasDatas(defesa.dados)).toBe('Último dia da defesa: 05/01/2027. A data já passou, e o aviso continua aberto até ela mudar ou o papel sair de Vencimentos');
    expect(semRespostaDasDatas(desconto.dados)).toBe('é só um lembrete: ele fecha sozinho');
    // O papel de uma data só continua com a frase de antes.
    expect(semRespostaDasDatas(situacaoDoVencimento({ ...p, venceEm: '2027-01-05', folgaDias: 5 }, em('2027-01-01'))!.dados)).toBeNull();
    for (const x of [null, undefined, {}, { data: 'x' }, { data: 'x', venceEm: 'amanhã' }]) expect(semRespostaDasDatas(x)).toBeNull();
  });
});
