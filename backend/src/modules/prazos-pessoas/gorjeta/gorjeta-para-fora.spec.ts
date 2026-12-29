import { abrirZip, folhasDaPlanilha } from '../../../common/abrir-zip.teste-spec';
import { idsDeFora, lerFuncoesDitas } from '../dto/gorjeta.dto';
import { mensagemDaPlanilha } from './gorjeta-envio.service';
import { textoDaPergunta } from './gorjeta-recado.service';
import { funcoesMudadas } from './gorjeta.gravacao';
import type { FuncaoDaLoja } from './gorjeta.leitura';
import type { NaDivisao, RegraDaLoja } from './mes-da-gorjeta';
import { planilhaDaGorjeta, type ParaAPlanilha } from './planilha-da-gorjeta';

// O QUE SAI DA LOJA E O QUE ENTRA DA TELA, sem banco: a planilha, as mensagens à contabilidade e a leitura do que a tela manda.

const HORAS: RegraDaLoja = { forma: 'horas', origem: 'convencao', retem: 0 };
const IGUAL: RegraDaLoja = { forma: 'igual', origem: 'acordo', retem: 20 };
const [A, B] = ['aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000002'];
const pessoa = (id: string, nome: string, x: Partial<NaDivisao> = {}): NaDivisao => ({ id, nome, funcao: 'Atendente', pontos: 8, minutos: 5_045, nota: null, pendente: false, centavos: 40_000, ...x });
const planilha = (x: Partial<ParaAPlanilha> = {}): ReturnType<typeof planilhaDaGorjeta> => planilhaDaGorjeta({
  loja: { id: 'centro', nome: 'Loja Centro' }, mes: '2026-11', regra: HORAS, entrou: [{ forma: 'pix', nome: 'Pix', centavos: 80_001 }], total: 80_001, fica: 0, dividido: 80_001,
  dentro: [pessoa(A, 'Ana Souza', { centavos: 40_001 }), pessoa(B, 'Bruno Nunes')], cadastro: new Map(), fechado: { dia: '2026-12-01', por: 'Paula Presidente' }, ...x,
});

describe('a planilha da gorjeta', () => {
  it('por horas × pontos leva as duas colunas; por igual, não: elas não entraram na conta', () => {
    const porHoras = folhasDaPlanilha(planilha().bytes).Gorjeta;
    expect(porHoras).toEqual([
      ['Pessoa', 'CPF', 'Matrícula', 'Função', 'Horas', 'Pontos', 'Valor'],
      ['Ana Souza', '', '', 'Atendente', '84:05', '8', '400.01'], ['Bruno Nunes', '', '', 'Atendente', '84:05', '8', '400.00'],
    ]);
    const semHoras = { pontos: null, minutos: null, centavos: 32_000 };
    const { bytes } = planilha({ regra: IGUAL, fica: 16_000, dividido: 64_001, dentro: [pessoa(A, 'Ana Souza', { ...semHoras, centavos: 32_001 }), pessoa(B, 'Bruno Nunes', semHoras)] });
    const folhas = folhasDaPlanilha(bytes);
    expect(folhas.Gorjeta).toEqual([['Pessoa', 'CPF', 'Matrícula', 'Função', 'Valor'], ['Ana Souza', '', '', 'Atendente', '320.01'], ['Bruno Nunes', '', '', 'Atendente', '320.00']]);
    expect(folhas['A conta do mês']).toEqual(expect.arrayContaining([['Como foi dividida', 'Por igual, de um acordo da loja'], ['Total', '800.01'], ['Fica na loja', '160.00'], ['Para a equipe', '640.01']]));
  });

  it('o nome do arquivo diz o mês, o ano e a loja; a prévia diz que é prévia, no nome e dentro', () => {
    expect(planilha().arquivo).toBe('gorjeta-novembro-2026-centro.xlsx');
    const previa = planilha({ fechado: null });
    expect([previa.arquivo, folhasDaPlanilha(previa.bytes)['A conta do mês'][3]]).toEqual(['previa-da-gorjeta-novembro-2026-centro.xlsx', ['Situação', 'Prévia: o mês ainda não foi fechado, e pode mudar']]);
  });

  it('um nome que parece fórmula fica dentro da célula', () => {
    const { bytes } = planilha({ dentro: [pessoa(A, '=1+1')] });
    expect(folhasDaPlanilha(bytes).Gorjeta[1][0]).toMatch(/=1\+1$/);
    expect(Object.values(abrirZip(bytes)).join('')).not.toContain('<f>');
  });
});

describe('as mensagens à contabilidade', () => {
  const f = { mes: '2026-11', dividido: 842_640, pessoas: 7, regra: HORAS };
  it('a da planilha diz o total e quantas pessoas, sem o nome nem a parte de ninguém', () => {
    expect(mensagemDaPlanilha('Rita Moraes', 'Loja Centro', f)).toBe(
      'Olá, Rita. Segue a gorjeta de novembro de 2026 da Loja Centro, para a folha: R$ 8.426,40 para 7 pessoas. A planilha tem o valor e as horas de cada uma.');
    expect(mensagemDaPlanilha('Rita Moraes', 'Loja Centro', { ...f, pessoas: 1, regra: IGUAL })).toMatch(/para 1 pessoa\. A planilha tem o valor de cada uma\.$/);
  });
  it('as duas perguntas, com e sem o nome da loja e de quem recebe', () => {
    expect(textoDaPergunta({ assunto: 'regra', contador: 'Rita Moraes', loja: 'Loja Centro', f: null })).toBe(
      'Olá, Rita. Qual é a regra de divisão da gorjeta da Loja Centro: a da convenção, um acordo nosso ou o contrato? E fica alguma parte na loja para os encargos?');
    expect(textoDaPergunta({ assunto: 'regra', contador: null, loja: null, f: null })).toMatch(/^Olá\. Qual é a regra de divisão da gorjeta que a loja segue: /);
    expect(textoDaPergunta({ assunto: 'folha', contador: 'Rita Moraes', loja: null, f })).toBe(
      'Olá, Rita. A gorjeta de novembro de 2026 entrou na folha? São R$ 8.426,40 para 7 pessoas, e ela conta para férias, 13º, FGTS e INSS.');
  });
});

describe('o que a tela manda', () => {
  it('quem ficou de fora vem por ids, sem repetir; o que não é id é recusado', () => {
    expect([idsDeFora(undefined), idsDeFora(''), idsDeFora(`${A},${B.toUpperCase()},${A}`)]).toEqual([[], [], [A, B]]);
    expect(() => idsDeFora(`${A},todos`)).toThrow('fora: quem ficou de fora, pelos ids.');
  });

  it('cada função vem com o id, se entra e os pontos, e nada mais', () => {
    expect(lerFuncoesDitas([{ id: A.toUpperCase(), entra: true, pontos: 8 }, { id: B, entra: false, pontos: null }])).toEqual([{ id: A, entra: true, pontos: 8 }, { id: B, entra: false, pontos: null }]);
    const errados: [unknown, string][] = [
      ['x', 'cada uma é um objeto'], [[A], 'cada uma é um objeto'], [{ id: 'x', entra: true, pontos: 1 }, 'cada uma vem pelo id dela'], [{ id: A, entra: 'sim', pontos: 1 }, 'entra: sim ou não'],
      [{ id: A, entra: true }, 'pontos: um número inteiro'], [{ id: A, entra: true, pontos: 0 }, 'de 1 a 100'], [{ id: A, entra: true, pontos: 101 }, 'de 1 a 100'],
      [{ id: A, entra: true, pontos: 1.5 }, 'pontos: um número inteiro'], [{ id: A, entra: true, pontos: '8' }, 'pontos: um número inteiro'],
      [{ id: A, entra: true, pontos: 8, nome: 'Garçom' }, 'campo que não existe aqui: nome'],
    ];
    for (const [f, motivo] of errados) expect(() => lerFuncoesDitas([f])).toThrow(motivo);
    expect(() => lerFuncoesDitas([{ id: A, entra: true, pontos: 8 }, { id: A.toUpperCase(), entra: false, pontos: null }])).toThrow('a mesma função veio duas vezes');
  });

  it('só a função que mudou ganha linha, medida contra o que valia: o dito antes ou o de fábrica', () => {
    const funcao = (id: string, x: Partial<FuncaoDaLoja> = {}): FuncaoDaLoja => ({ id, nome: `Função ${id}`, gerencia: false, dito: null, pessoas: 1, ...x });
    const valem = [funcao('garcom'), funcao('gerente', { gerencia: true }), funcao('chapa', { dito: { entra: true, pontos: 10 } }), funcao('caixa')];
    const mudadas = (ditas: Parameters<typeof funcoesMudadas>[1]): string[] => funcoesMudadas(valem, ditas).map((f) => f.nome);
    // Como nascem: a gerência fora, as outras dentro e sem os pontos.
    expect(mudadas([{ id: 'garcom', entra: true, pontos: null }, { id: 'gerente', entra: false, pontos: null }, { id: 'chapa', entra: true, pontos: 10 }])).toEqual([]);
    expect(mudadas([{ id: 'garcom', entra: true, pontos: 8 }, { id: 'gerente', entra: true, pontos: null }, { id: 'chapa', entra: false, pontos: 10 }])).toEqual(['Função garcom', 'Função gerente', 'Função chapa']);
    // A que não é da loja não entra: quem a recusa é o serviço.
    expect(mudadas([{ id: 'de-outra', entra: true, pontos: 8 }])).toEqual([]);
  });
});
