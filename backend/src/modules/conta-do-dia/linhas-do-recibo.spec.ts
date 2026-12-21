import { parcelasDoDia } from '../../common/conta-do-turno';
import { fgts } from '../../common/inss-do-mes';
import { linhasDoRecibo, nomeDoRecibo, type ContaDoRecibo } from './linhas-do-recibo';
import { gerarReciboPdf } from './recibo-pdf';

// O RECIBO (contratação, frente 3, fase 8; protótipo, aba "Conta do dia", C:212–249): as linhas do recibo de 19/01 e do de 16/01,
// literais; a prévia de antes do pagamento; a multa; e o PDF com as mesmas linhas (a fonte do PDF não tem o "−" nem o "✓").

const SP = 'America/Sao_Paulo';
const em = (local: string) => new Date(`${local}:00-03:00`);
function conta(minDia: number, minNoite: number, o: Partial<ContaDoRecibo> = {}): ContaDoRecibo {
  const p = parcelasDoDia({ horaDiaCentavos: 5000, horaNoiteCentavos: 6000, minDia, minNoite });
  return {
    tipo: 'turno', loja: 'Burger da Praça · Centro', cnpj: null, nome: 'Ana Lima', sexo: 'F', cpfMascarado: '***.527.093-**', funcao: 'Atendente de salão',
    data: '2027-01-19', inicio: '10:00', fim: '19:00', pausaInicio: '14:00', pausaFim: '15:00',
    numeros: { minDia, minNoite, minExtraDia: 0, minExtraNoite: 0, horaDiaCentavos: 5000, horaNoiteCentavos: 6000, periculosidadePct: 0, ...p, fgts: fgts(p.bruto) },
    multaCentavos: null, inssCentavos: 4181, liquidoCentavos: 51560, fuso: SP, vale: null, ...o,
  };
}
const RODAPE = 'O recibo discrimina cada parcela (CLT, art. 452-A §7º). No mês, a Ana recebe o comprovante do INSS e do FGTS recolhidos (§8º).';

describe('as linhas do recibo', () => {
  it('o recibo de 19/01 (o dia de 8 h), pago e confirmado, linha a linha', () => {
    // O vale de R$ 10,00 creditado: os 6% das horas (R$ 24,00) passam dele, e ele sai inteiro (mig 600).
    const comVale = conta(480, 0, { vale: { valeCentavos: 1000, percentual: 6, descontoCentavos: 1000 }, liquidoCentavos: 50560 });
    expect(linhasDoRecibo(comVale, { pagoEm: em('2027-01-20T10:30'), chavePixMascarada: 'ana***@***.com' }, em('2027-01-20T10:52'))).toEqual({
      titulo: 'Recibo da conta do dia',
      previa: null,
      campos: [
        { rotulo: 'Empregador', valor: 'Burger da Praça · Centro' },
        { rotulo: 'Empregada', valor: 'Ana Lima · CPF ***.527.093-**' },
        { rotulo: 'Função', valor: 'Atendente de salão · contrato intermitente' },
        { rotulo: 'Turno', valor: 'ter., 19/01/2027, 10h às 19h, intervalo das 14h às 15h' },
      ],
      parcelas: [
        ['Horas (8 h × R$ 50,00)', '400,00'],
        ['Adicional noturno', '—'],
        ['DSR', '66,67'],
        ['Férias', '38,89'],
        ['1/3 de férias', '12,96'],
        ['13º', '38,89'],
        ['Bruto', '557,41'],
        ['INSS', '−41,81'],
        ['Vale-transporte (6% das horas, até o vale de R$ 10,00)', '−10,00'],
        ['Líquido, no Pix', '505,60'],
      ],
      fgts: 'FGTS de R$ 44,59 (8% do bruto), pago pela loja na guia do mês: só informação.',
      pago: 'Pago por Pix em qua., 20/01/2027, às 10h30, à chave ana***@***.com.',
      confirmado: '✓ Confirmado pela Ana em 20/01, 10h52',
      rodape: RODAPE,
    });
  });

  it('o recibo de 16/01 (a noite das 19h às 3h)', () => {
    const c = conta(120, 300, { data: '2027-01-16', inicio: '19:00', fim: '03:00', pausaInicio: '21:00', pausaFim: '22:00', inssCentavos: 4628, liquidoCentavos: 57085 });
    const r = linhasDoRecibo(c, { pagoEm: em('2027-01-17T10:05'), chavePixMascarada: 'ana***@***.com' }, null);
    expect(r.campos[3].valor).toBe('sáb., 16/01/2027, 19h às 3h, intervalo das 21h às 22h');
    expect(r.parcelas).toEqual([
      ['Horas (7 h 42 min 51 s pagos × R$ 50,00)', '385,71'],
      ['Adicional noturno (20%)', '57,14'],
      ['DSR', '73,81'],
      ['Férias', '43,06'],
      ['1/3 de férias', '14,35'],
      ['13º', '43,06'],
      ['Bruto', '617,13'],
      ['INSS', '−46,28'],
      ['Vale-transporte', '—'],
      ['Líquido, no Pix', '570,85'],
    ]);
    expect(r.fgts).toBe('FGTS de R$ 49,37 (8% do bruto), pago pela loja na guia do mês: só informação.');
    expect(r.pago).toBe('Pago por Pix em dom., 17/01/2027, às 10h05, à chave ana***@***.com.');
    expect(r.confirmado).toBeNull();
  });

  it('a prévia de antes do pagamento, o CNPJ, o empregado, a hora extra e o INSS zerado (sem "−0,00")', () => {
    const r = linhasDoRecibo(conta(480, 0, { cnpj: '11222333000181', nome: 'Igor Campos', sexo: 'M', inssCentavos: 0, liquidoCentavos: 55741 }), null, null);
    expect(r.previa).toBe('Prévia: o recibo sai quando o pagamento for lançado.');
    expect(r.campos[0].valor).toBe('Burger da Praça · Centro · CNPJ 11.222.333/0001-81');
    expect(r.campos[1].rotulo).toBe('Empregado');
    expect(r.parcelas.find(([x]) => x === 'INSS')).toEqual(['INSS', '0,00']);
    expect([r.pago, r.confirmado]).toEqual([null, null]);
    const p = parcelasDoDia({ horaDiaCentavos: 5000, minDia: 510, minNoite: 0, minExtraDia: 30 });
    const comExtra = conta(510, 0);
    comExtra.numeros = { ...comExtra.numeros!, ...p, minExtraDia: 30 };
    expect(linhasDoRecibo(comExtra, null, null).parcelas[2]).toEqual(['Hora extra (50%)', '12,50']);
  });

  it('a multa do turno desmarcado: só ela e o líquido, sem INSS nem FGTS', () => {
    const r = linhasDoRecibo(conta(0, 0, { tipo: 'multa', numeros: null, multaCentavos: 30857, inssCentavos: 0, liquidoCentavos: 30857 }), null, null);
    expect(r.titulo).toBe('Recibo da multa do turno desmarcado');
    expect(r.parcelas).toEqual([['Multa de 50% (CLT, art. 452-A §4º)', '308,57'], ['Líquido, no Pix', '308,57']]);
    expect(r.fgts).toBeNull();
    expect(nomeDoRecibo('2027-01-19')).toBe('recibo-19-01-2027.pdf');
  });

  it('o PDF: uma página, começa por %PDF-, com as linhas dentro', async () => {
    const r = linhasDoRecibo(conta(480, 0), { pagoEm: em('2027-01-20T10:30'), chavePixMascarada: 'ana***@***.com' }, null);
    const pdf = await gerarReciboPdf(r);
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1500);
    expect(pdf.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(1);
  });
});

// O entregador de moto (frente 5): o recibo discrimina os 30% (CLT, art. 452-A §6º, V, e §7º).
describe('o recibo com a periculosidade', () => {
  it('a linha própria, logo depois das horas, e o adicional noturno continua "20%"', () => {
    const c = conta(240, 60);
    const p = parcelasDoDia({ horaDiaCentavos: 5000, horaNoiteCentavos: 6000, minDia: 240, minNoite: 60, periculosidadePct: 30 });
    c.numeros = { ...c.numeros!, ...p, periculosidadePct: 30 };
    const l = linhasDoRecibo(c, null, null).parcelas;
    expect(l.map(([r]) => r).slice(1, 4)).toEqual(['Periculosidade (30%)', 'Adicional noturno (20%)', 'DSR']);
    expect(l.slice(1, 3).map(([, v]) => v)).toEqual(['77,14', '14,86']);
    expect(l.find(([r]) => r === 'Bruto')).toEqual(['Bruto', '486,52']);
    // sem ela, a linha não existe
    expect(linhasDoRecibo(conta(240, 60), null, null).parcelas.some(([r]) => /Periculosidade/.test(r))).toBe(false);
  });
});
