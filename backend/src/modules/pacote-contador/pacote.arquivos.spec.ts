import { fotosDoPdf, jpegDe, paginasDoPdf } from '../../common/abrir-pdf.teste-spec';
import { folhasDaPlanilha } from '../../common/abrir-zip.teste-spec';
import { lerOfx } from '../banco-repasses/ofx';
import type { Detalhes, MesLido } from './pacote-fontes.service';
import { ehPessoal, ehRefeito, gerarArquivo, MIME } from './pacote.arquivos';
import { comporParte, type Fatos } from './pacote.composicao';
import { comValor } from './pacote.contagem';
import { cuponsEmPdf, fotoAbre, type CupomNoPdf } from './pacote.cupons-pdf';
import { CENTRO, DEZEMBRO, doPresidente, FATOS, HOJE, NORTE } from './pacote.exemplo.teste-spec';
import type { TipoDeArquivo } from './pacote.fatos';
import { extratoEmOfx } from './pacote.ofx';
import { PARTES, type ParteId } from './pacote.partes';

// O que está escrito em cada arquivo do pacote, coluna por coluna, sobre os mesmos fatos da tela.

const EM = new Date('2026-12-12T23:01:00Z'); // 20:01 na loja
const DETALHES: Detalhes = {
  vendas: {
    vendas: [
      { loja: CENTRO, dia: '2026-12-10', canal: 'balcao', valor: { centavos: 4_800, quantos: 1 }, taxaDeServico: 436 },
      { loja: NORTE, dia: '2026-12-31', canal: '99food', valor: { centavos: 3_300, quantos: 2 }, taxaDeServico: 0 },
    ],
    formas: [{ loja: CENTRO, dia: '2026-12-10', forma: 'dinheiro', nome: 'Dinheiro', centavos: 4_800 }],
    cancelamentos: [{ loja: CENTRO, dia: '2026-12-15', canal: 'balcao', valor: { centavos: 2_500, quantos: 1 } }],
    descontos: [],
  },
  notas: {
    relacao: [
      { loja: CENTRO, serie: 1, numero: 101, em: EM, canal: 'Balcão e salão', centavos: 4_800, situacao: 'Autorizada', chave: '35261212345678000195650010000001011000001010' },
      { loja: CENTRO, serie: 1, numero: 102, em: EM, canal: 'iFood', centavos: 10_000, situacao: 'Recusada pela SEFAZ', chave: null },
    ],
    semNota: [
      { loja: CENTRO, em: EM, canal: 'iFood', centavos: 10_000, motivo: 'A SEFAZ não respondeu em 12/12', fazer: 'A contabilidade diz como acertar.', nota: { serie: 1, numero: 102, codigo: '217' } },
      { loja: NORTE, em: EM, canal: 'Balcão e salão', centavos: 1_200, motivo: 'Produto sem o código fiscal', fazer: 'Preencha o código do produto.', nota: null },
    ],
    inutilizados: [{ loja: CENTRO, serie: 1, de: 106, ate: 107, em: EM, protocolo: null }],
    oficiais: { notas: [], eventos: [], inutilizacoes: [] },
  },
  compra: null,
  contas: [{
    id: 'c1', banco: '1', final: '1010',
    movimentos: [
      { id: '0b0d3b2e-0000-4000-8000-000000000001', contaId: 'c1', dia: '2026-12-10', centavos: 7_100, descricao: 'PIX RECEBIDO' },
      { id: '0b0d3b2e-0000-4000-8000-000000000002', contaId: 'c1', dia: '2026-12-31', centavos: -31_045, descricao: 'PAGTO "ÁGUA & GÁS" <LUZ> ₢ 3/3' },
      { id: '0b0d3b2e-0000-4000-8000-000000000003', contaId: 'c1', dia: '2026-12-31', centavos: -5, descricao: '' },
    ],
  }],
  espelhos: [],
  empresa: 'Burger da Praça',
  cadastro: new Map([
    ['helena-castro', { cpf: '52998224725', matricula: '17', salarioDoMes: 190_000, horaDeDia: null, horaDaNoite: null }],
    ['paula', { cpf: '11144477735', matricula: null, salarioDoMes: 210_000, horaDeDia: null, horaDaNoite: null }],
    ['fabio', { cpf: null, matricula: '9', salarioDoMes: 250_000, horaDeDia: null, horaDaNoite: null }],
  ]),
};
const lido = (fatos: Partial<Fatos> = FATOS, detalhes: Partial<Detalhes> = {}): MesLido => ({
  recorte: { tenantId: '00000000-0000-4000-8000-000000000000', mes: DEZEMBRO, hoje: HOJE, loja: null, lojas: [CENTRO, NORTE] }, lidoEm: EM, fatos, detalhes: { ...DETALHES, ...detalhes },
});
const compor = <P extends ParteId>(id: P, fatos: Partial<Fatos> = FATOS) => comporParte(id, fatos[id] as Fatos[P], doPresidente);

/** As folhas de uma planilha da parte, como quem abre no Excel as vê. */
async function folhas(id: ParteId, tipo: TipoDeArquivo, fatos: Partial<Fatos> = FATOS, detalhes: Partial<Detalhes> = {}): Promise<Record<string, string[][]>> {
  const composta = compor(id, fatos);
  const arquivo = composta.arquivos.find((a) => a.tipo === tipo);
  if (!arquivo) throw new Error(`${id} não prometeu ${tipo}`);
  return folhasDaPlanilha(await gerarArquivo(arquivo, lido(fatos, detalhes), composta));
}
const ligar = <P extends ParteId>(id: P, fatos: object): Partial<Fatos> => ({ ...FATOS, [id]: { ligada: true, fatos: { ...(FATOS[id] as { fatos: object }).fatos, ...fatos } } });

describe('as planilhas do fiscal', () => {
  it('as vendas: por loja, por canal e por forma, com o total da tela', async () => {
    const f = await folhas('vendas', 'vendas');
    expect(Object.keys(f)).toEqual(['Por loja', 'Por canal', 'Por forma de pagamento', 'Por dia', 'Por dia e forma', 'Cancelamentos']);
    expect(f['Por loja']).toEqual([
      ['Loja', 'Vendas', 'Valor da venda', 'Canceladas', 'Valor cancelado', 'Descontos', 'Taxa de serviço'],
      ['Loja Centro', '4745', '194467.10', '25', '1200.00', '4000.00', '6000.00'], ['Loja Norte', '3671', '149214.60', '16', '732.40', '2418.90', '3318.20'],
      ['Total', '8416', '343681.70', '41', '1932.40', '6418.90', '9318.20'],
    ]);
    expect(f['Por canal'][1]).toEqual(['Loja Centro', 'Balcão e salão', '2912', '98412.30', '2903', '98021.00', '9', '391.30', '98412.30']);
    expect(f['Por forma de pagamento'][1]).toEqual(['Loja Centro', 'Dinheiro', '14184.60']);
    expect(f['Por dia'].slice(1)).toEqual([['Loja Centro', '10/12/2026', 'Balcão e salão', '1', '48.00', '4.36'], ['Loja Norte', '31/12/2026', '99', '2', '33.00', '0.00']]);
    expect(f['Cancelamentos'][1]).toEqual(['Loja Centro', '15/12/2026', 'Balcão e salão', '1', '25.00']);
  });

  it('sem a emissão ligada, a coluna da nota fica em branco: não é zero nota', async () => {
    const f = await folhas('vendas', 'vendas', { ...FATOS, emitidas: { ligada: false, porque: 'A emissão de notas não está ligada', onde: null } });
    expect(f['Por canal'][1]).toEqual(['Loja Centro', 'Balcão e salão', '2912', '98412.30', '', '', '', '', '98412.30']);
  });

  it('a relação das notas, com as vendas sem nota e os números inutilizados à parte', async () => {
    const f = await folhas('emitidas', 'relacao');
    expect(f['Notas'].slice(1)).toEqual([
      ['Loja Centro', '1', '101', '12/12/2026 20:01', 'Balcão e salão', '48.00', 'Autorizada', '35261212345678000195650010000001011000001010'],
      ['Loja Centro', '1', '102', '12/12/2026 20:01', 'iFood', '100.00', 'Recusada pela SEFAZ'],
    ]);
    expect(f['Vendas sem nota'].slice(1)).toEqual([
      ['Loja Centro', '12/12/2026 20:01', 'iFood', '100.00', 'A SEFAZ não respondeu em 12/12', 'A contabilidade diz como acertar.', '1', '102', '217'],
      ['Loja Norte', '12/12/2026 20:01', 'Balcão e salão', '12.00', 'Produto sem o código fiscal', 'Preencha o código do produto.'],
    ]);
    expect(f['Números inutilizados'].slice(1)).toEqual([['Loja Centro', '1', '106', '107', '12/12/2026 20:01']]);
  });

  it('a bebida: o nome que parece fórmula é texto', async () => {
    const itens = [{ produtoId: 'x', nome: '=HYPERLINK("http://exemplo.invalid";"Cola")', ncm: '22021000', lojaId: 'centro', loja: 'Loja Centro', centavos: 1_600, quantidade: 2 }];
    const f = await folhas('bebida', 'bebida', ligar('bebida', { itens }));
    expect(f['Bebida de revenda']).toEqual([['Loja', 'Produto', 'NCM', 'Quantidade', 'Valor'], ['Loja Centro', '=HYPERLINK("http://exemplo.invalid";"Cola")', '2202.10.00', '2', '16.00']]);
  });

  it('a contagem: uma folha por loja, e o que deu menos que zero sem valor', async () => {
    const [bom, ruim] = [
      comValor({ itemId: 'a', nome: 'Farinha', unidade: 'kg', contado: 8, dia: '2027-01-02', quantidade: 10, entrou: 0, saiu: 2, deHoje: false, custo: 4.3333333 }),
      comValor({ itemId: 'b', nome: 'Queijo', unidade: 'kg', contado: 1, dia: '2027-01-02', quantidade: -2, entrou: 3, saiu: 0, deHoje: true, custo: 30 }),
    ];
    const f = await folhas('estoque', 'contagem', ligar('estoque', { porLoja: [{ loja: CENTRO, itens: [bom, ruim], semContar: 1 }, { loja: NORTE, itens: [], semContar: 3 }] }));
    expect(Object.keys(f)).toEqual(['Loja Centro', 'Para conferir']);
    expect(f['Loja Centro']).toEqual([
      ['Item', 'Unidade', 'Contado em', 'Contado', 'Entrou depois', 'Saiu depois', 'Havia em 31/12/2026', 'Custo médio', 'Custo de', 'Valor'],
      ['Farinha', 'kg', '02/01/2027', '8', '0', '2', '10', '4.333333', '31/12/2026', '43.33'],
      ['Queijo', 'kg', '02/01/2027', '1', '3', '0', '-2', '30', 'agora'],
    ]);
    expect(f['Para conferir'].filter((l) => l[0] === 'Falta').map((l) => l[1])).toEqual(compor('estoque', ligar('estoque', { porLoja: [{ loja: CENTRO, itens: [bom, ruim], semContar: 1 }, { loja: NORTE, itens: [], semContar: 3 }] })).faltas.map((x) => x.texto));
  });

  it('o que faltava cair, e à parte o que não dá para saber', async () => {
    const f = await folhas('areceber', 'areceber', ligar('areceber', { fora: [{ motivo: 'prazo', nome: 'Vale', falta: ['o prazo combinado'], loja: NORTE, centavos: 4_000 }] }));
    expect(f['A receber'][1]).toEqual(['Loja Norte', 'iFood', '13602.40', 'O repasse da última semana']);
    expect(f['Fora da conta'][1].slice(0, 3)).toEqual(['Loja Norte', 'Vale', '40.00']);
    expect(f['Fora da conta'][1][4]).toBe('O prazo combinado');
  });

  it('nenhuma planilha do fiscal leva nome, CPF, matrícula ou salário de alguém', async () => {
    const todas = JSON.stringify([
      await folhas('vendas', 'vendas'), await folhas('emitidas', 'relacao'), await folhas('bebida', 'bebida'), await folhas('estoque', 'contagem'), await folhas('areceber', 'areceber'),
    ]);
    for (const dado of ['Helena', 'Paula', 'Fábio', '529.982', '52998224725', '1900.00', '2100.00']) expect(todas).not.toContain(dado);
  });
});

describe('as planilhas da folha', () => {
  it('horas e faltas: o tempo escrito, e em branco quem não tem batida ou ainda não tem as horas', async () => {
    const dela = (x: object) => ({ id: 'x', nome: 'Alguém', loja: CENTRO, noRegem: true, semBatida: false, semHoras: false, extraMin: 0, noiteMin: 0, faltas: 0, atrasos: 0, incompletos: [], dias: [], ...x });
    const f = await folhas('ponto', 'horas', ligar('ponto', {
      pessoas: [
        dela({ id: 'helena-castro', nome: 'Helena Castro', extraMin: 1_880, noiteMin: 65, faltas: 1, atrasos: 2, incompletos: [{ dia: '2026-12-14', falta: 'saida', detalhe: null }] }),
        dela({ id: 'igor', nome: 'Igor Martins', semBatida: true, faltas: 9, atrasos: 9 }), dela({ id: 'paula', nome: 'Paula Ferraz', semHoras: true, faltas: 1 }),
      ],
    }));
    expect(f['Horas e faltas']).toEqual([
      ['Pessoa', 'CPF', 'Matrícula', 'Loja', 'Horas extras', 'Horas da noite', 'Faltas', 'Atrasos', 'O que falta'],
      ['Helena Castro', '529.982.247-25', '17', 'Loja Centro', '31:20', '1:05', '1', '2', 'Sem a saída em 14/12'],
      ['Igor Martins', '', '', 'Loja Centro', '', '', '', '', expect.stringMatching(/\S/)],
      ['Paula Ferraz', '111.444.777-35', '', 'Loja Centro', '', '', '1', '0', 'As horas ainda não chegaram da Secullum'],
    ]);
  });

  it('as mudanças: o salário só de quem entrou, e nada do motivo de ninguém', async () => {
    const f = await folhas('equipe', 'equipe');
    const [titulos, ...L] = f['Mudanças da equipe'];
    expect(titulos).toEqual(['Pessoa', 'CPF', 'Matrícula', 'Loja', 'O que mudou', 'Dia', 'Detalhe', 'O que falta', 'Salário do mês', 'Hora de dia', 'Hora da noite']);
    expect(L[0]).toEqual(['Paula Ferraz', '111.444.777-35', '', 'Loja Norte', 'Entrou em 07/12/2026', '07/12/2026', 'Atendente, CLT, em experiência', '', '2100.00']);
    expect(L[3]).toEqual(['Fábio Lima', '', '9', 'Loja Norte', 'Afastado por 4 dias', '15/12/2026', 'De 15/12 a 18/12']);
    expect(L[4]).toEqual(['Carla Dias', '', '', 'Loja Centro', 'Afastada desde 29/12', '29/12/2026', '', 'O dia da volta']);
    expect(JSON.stringify(f)).not.toMatch(/atestado|motivo/i); // o aviso da tela sobre o que nunca vai fica na tela
  });

  it('a jornada nova e a gorjeta', async () => {
    const j = await folhas('jornada', 'jornada', ligar('jornada', {
      pessoas: [
        { id: 'helena-castro', nome: 'Helena Castro', loja: CENTRO, funcao: 'Atendente', horasPorSemana: 37.5, horario: '14:00 às 22:00', folgas: 'segunda e terça', falta: null },
        { id: 'igor', nome: 'Igor Martins', loja: NORTE, funcao: null, horasPorSemana: null, horario: null, folgas: null, falta: 'horario' },
      ],
    }));
    expect(j['Jornada nova'].slice(1)).toEqual([
      ['Helena Castro', '529.982.247-25', '17', 'Loja Centro', 'Atendente', '37.5', '14:00 às 22:00', 'Segunda e terça'], ['Igor Martins', '', '', 'Loja Norte', '', '', '', '', 'Sem o horário na Escala'],
    ]);
    const g = await folhas('gorjeta', 'gorjeta', ligar('gorjeta', {
      fechada: true, abertas: [], pessoas: [{ id: 'helena-castro', nome: 'Helena Castro', loja: CENTRO, centavos: 12_345 }],
      porLoja: [{ loja: CENTRO, regra: 'Por igual, do contrato', total: 13_000, fica: 655, dividido: 12_345, pessoas: 1, dia: '2027-01-04', por: 'Paula Presidente' }],
    }));
    expect(g['Gorjeta'].slice(1)).toEqual([['Helena Castro', '529.982.247-25', '17', 'Loja Centro', '123.45']]);
    expect(g['Como foi dividida']).toEqual([
      ['Loja', 'A regra', 'Taxa de serviço', 'Fica na loja', 'Para a equipe', 'Pessoas', 'Fechada em', 'Por'],
      ['Loja Centro', 'Por igual, do contrato', '130.00', '6.55', '123.45', '1', '04/01/2027', 'Paula Presidente'],
    ]);
  });
});

describe('o extrato no formato do banco', () => {
  const [conta] = DETALHES.contas;
  const ofx = extratoEmOfx(conta, { de: '2026-12-01', ate: '2026-12-31' }, EM);
  it('o leitor do Regem abre o que ele escreve: dia, valor, descrição e o código que não repete', () => {
    const x = lerOfx(ofx);
    expect(x).toMatchObject({ banco: '1', finalDaConta: '1010', periodoDe: '2026-12-01', periodoAte: '2026-12-31', recusadas: 0 });
    expect(x.linhas.map((l) => [l.data, l.tipo, l.valorCentavos, l.memo, l.fitid])).toEqual([
      ['2026-12-10', 'CREDIT', 7_100, 'PIX RECEBIDO', '0b0d3b2e000040008000000000000001'],
      ['2026-12-31', 'DEBIT', -31_045, 'PAGTO "ÁGUA & GÁS" <LUZ> 3/3', '0b0d3b2e000040008000000000000002'],
      ['2026-12-31', 'DEBIT', -5, 'Sem a descrição', '0b0d3b2e000040008000000000000003'],
    ]);
  });
  it('não diz um saldo que o Regem não sabe, e o mesmo mês dá o mesmo arquivo', () => {
    expect(lerOfx(ofx).saldoCentavos).toBeNull();
    expect(ofx.toString('latin1')).not.toMatch(/BALAMT|LEDGERBAL/);
    expect(extratoEmOfx(conta, { de: '2026-12-01', ate: '2026-12-31' }, EM).equals(ofx)).toBe(true);
  });
  it('o arquivo da parte vai até onde o extrato da conta está inteiro', async () => {
    const composta = compor('extrato');
    const bytes = await gerarArquivo(composta.arquivos.find((a) => a.alvo === 'c1')!, lido(), composta);
    expect(lerOfx(bytes).periodoAte).toBe('2026-12-31');
    const curto = ligar('extrato', { contas: [{ id: 'c1', nome: 'Loja Centro', final: '1010', lojaId: 'centro', ate: '2026-12-29', faltam: ['2026-12-30', '2026-12-31'], movimentos: 1, foraDaLoja: 0 }] });
    expect(lerOfx(await gerarArquivo(compor('extrato', curto).arquivos[0], lido(curto), compor('extrato', curto))).periodoAte).toBe('2026-12-29');
  });
});

describe('os cupons do atacarejo', () => {
  const cupom = (i: number, x: Partial<CupomNoPdf> = {}): CupomNoPdf => ({
    id: `c${i}`, loja: NORTE, dia: '2026-12-17', diaImpresso: true, quem: 'Atacarejo Sol', cnpj: '11222333000181', centavos: 12_345, foto: 'x.jpg', imagem: jpegDe(900, 1600), semFoto: null, ...x,
  });
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

  it('uma lista com todos e uma folha por foto; o que ficou sem ela é dito', async () => {
    const pdf = await cuponsEmPdf({
      empresa: 'Burger da Praça', mes: DEZEMBRO,
      cupons: [cupom(1), cupom(2, { imagem: PNG, quem: null, cnpj: null, diaImpresso: false, centavos: 700 }), cupom(3, { imagem: null, semFoto: 'A foto não está mais no Regem' })],
    });
    const paginas = paginasDoPdf(pdf);
    expect([paginas.length, fotosDoPdf(pdf)]).toEqual([3, 3]); // a do PNG leva a transparência à parte
    expect(paginas[0]).toContain('Cupons do atacarejo: dezembro de 2026');
    expect(paginas[0].replace(/\s+/g, ' ')).toContain('3 compras lançadas no Regem pela foto do cupom, R$ 253,90.');
    expect(paginas[0]).toContain('Cupom 1. Atacarejo Sol, CNPJ 11.222.333/0001-81');
    expect(paginas[0]).toContain('Cupom 2. Sem o nome de quem vendeu');
    expect(paginas[0].replace(/\s+/g, ' ')).toContain('17/12/2026, o dia da foto: a leitura não pegou o dia do cupom');
    expect(paginas[0]).toContain('A foto não está mais no Regem');
    expect(paginas[1]).toContain('Cupom 1. Atacarejo Sol');
    expect(paginas.map((t, i) => t.includes(`Folha ${i + 1} de 3`))).toEqual([true, true, true]);
  });

  it('muitos cupons viram várias folhas de lista, e nenhum some', async () => {
    const paginas = paginasDoPdf(await cuponsEmPdf({ empresa: 'Burger da Praça', mes: DEZEMBRO, cupons: Array.from({ length: 60 }, (_, i) => cupom(i, { imagem: null, semFoto: 'A foto não abriu' })) }));
    expect(paginas.length).toBeGreaterThan(1);
    expect(paginas.length).toBeLessThan(8);
    const texto = paginas.join('\n');
    for (let i = 1; i <= 60; i++) expect(texto).toContain(`Cupom ${i}. `);
  });

  it('a foto quebrada é descoberta antes: no documento de verdade, ela o deixaria sem fim', () => {
    expect([fotoAbre(jpegDe(900, 1600)), fotoAbre(PNG)]).toEqual([true, true]);
    const enorme = Buffer.from(PNG);
    enorme.writeUInt32BE(60_000, 16);
    enorme.writeUInt32BE(60_000, 20);
    for (const ruim of [Buffer.alloc(0), Buffer.from('isto não é uma foto'), PNG.subarray(0, 20), Buffer.from('ffd8', 'hex'), enorme]) expect(fotoAbre(ruim)).toBe(false);
  });
});

describe('cada arquivo tem um jeito', () => {
  it('os da folha levam dado de pessoa e se apagam; os três do que já mora no Regem se refazem', () => {
    expect(PARTES.filter(ehPessoal)).toEqual(['ponto', 'gorjeta', 'equipe', 'jornada']);
    expect((Object.keys(MIME) as TipoDeArquivo[]).filter(ehRefeito)).toEqual(['xml_emitidas', 'xml_compra', 'cupons']);
  });
  it('pedir um arquivo de uma parte que não foi lida é erro, e não um arquivo vazio', async () => {
    const composta = compor('bebida');
    await expect(gerarArquivo(composta.arquivos[0], lido({}), composta)).rejects.toThrow('que não foi lida');
    await expect(gerarArquivo(compor('emitidas').arquivos.find((a) => a.tipo === 'relacao')!, lido(FATOS, { notas: null }), compor('emitidas'))).rejects.toThrow('não tem de onde sair');
    await expect(gerarArquivo(compor('emitidas').arquivos.find((a) => a.tipo === 'xml_emitidas')!, lido(), compor('emitidas'))).rejects.toThrow('refeito na hora de baixar');
  });
});
