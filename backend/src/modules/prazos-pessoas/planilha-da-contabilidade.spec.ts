import { escreverXlsx } from '../../common/escrever-planilha';
import { PLANILHA_MAX_LINHAS } from '../estoque/produtos-planilha';
import { casar, diaDaCelula, lerPlanilha, PlanilhaRecusada, salarioDaCelula, type LinhaDaPlanilha } from './planilha-da-contabilidade';

// A planilha da contabilidade, sem banco: o que se lê de cada coluna, o que fica sem ler e com quem cada linha casa.

const HOJE = '2026-12-28';
const csv = (...linhas: string[]): Buffer => Buffer.from(linhas.join('\r\n'), 'utf8');
const ler = (arquivo: Buffer, nome = 'relacao.csv') => lerPlanilha(arquivo, nome, HOJE);
/** CPFs de exemplo, com os dígitos certos e de ninguém. */
const CPF = { bruno: '52998224725', carla: '11144477735', diego: '01234567890' };

describe('o que cada coluna diz', () => {
  it('lê o CSV como o contador exporta: título antes, separador, moeda, data e contrato por extenso', () => {
    const p = ler(
      csv(
        'Relação de empregados;;;;;', ';;;;;', 'Nome do funcionário;CPF;Data de admissão;Tipo de contrato;Salário base;Últimas férias',
        'Bruno Nunes;529.982.247-25;04/03/2024;CLT;R$ 2.200,00;10/03/2025', 'Diego Freitas;012.345.678-90;01/09/25;Prazo indeterminado;1950;', ';;;;4.150,00;',
      ),
    );
    expect(p.colunas).toEqual({ nome: 'Nome do funcionário', cpf: 'CPF', admissao: 'Data de admissão', contrato: 'Tipo de contrato', salario: 'Salário base', ferias: 'Últimas férias' });
    // A linha do total, sem nome, não é ninguém.
    expect(p.linhas).toEqual([
      { linha: 4, nome: 'Bruno Nunes', cpf: CPF.bruno, admissao: '2024-03-04', contrato: 'clt', salario: 220000, ferias: '2025-03-10', naoLidos: [] },
      { linha: 5, nome: 'Diego Freitas', cpf: CPF.diego, admissao: '2025-09-01', contrato: 'clt', salario: 195000, ferias: null, naoLidos: [] },
    ]);
  });

  it('lê o Excel: a data é um número, e o CPF perdeu o zero da frente', () => {
    const p = ler(
      escreverXlsx([['Relação de empregados'], ['Nome', 'CPF', 'Admissão', 'Salário'], ['Diego Freitas', 1234567890, 45901, 1950.5], ['Carla Meirelles', CPF.carla, 46266, 2100]]),
      'relacao.xlsx',
    );
    expect(p.linhas.map(({ linha, cpf, admissao, salario }) => ({ linha, cpf, admissao, salario }))).toEqual([
      { linha: 3, cpf: CPF.diego, admissao: '2025-09-01', salario: 195050 },
      { linha: 4, cpf: CPF.carla, admissao: '2026-09-01', salario: 210000 },
    ]);
  });

  it('a coluna trocada não vira valor: o texto volta como veio, e o resto da linha vale', () => {
    const [l] = ler(csv('Nome;Admissão;Salário', 'Bruno Nunes;2.200,00;04/03/2024')).linhas;
    expect(l).toMatchObject({ admissao: null, salario: null });
    expect(l.naoLidos).toEqual([
      { campo: 'admissao', coluna: 'Admissão', texto: '2.200,00' },
      { campo: 'salario', coluna: 'Salário', texto: '04/03/2024' },
    ]);
    // No Excel, a data e o salário são os dois números: cada um só passa na faixa dele.
    const [x] = ler(escreverXlsx([['Nome', 'Admissão', 'Salário'], ['Bruno Nunes', 2200, 45355]]), 'r.xlsx').linhas;
    expect(x).toMatchObject({ admissao: null, salario: null });
    expect(x.naoLidos.map((n) => n.campo)).toEqual(['admissao', 'salario']);
  });

  it('a fórmula é só um texto: nada é calculado', () => {
    for (const arquivo of [csv('Nome;Admissão;Salário', 'Bruno Nunes;=HOJE();=2000+200'), escreverXlsx([['Nome', 'Admissão', 'Salário'], ['Bruno Nunes', '=HOJE()', '=2000+200']])]) {
      const [l] = ler(arquivo, '').linhas;
      expect(l).toMatchObject({ admissao: null, salario: null });
      expect(l.naoLidos.map((n) => n.texto)).toEqual(['=HOJE()', '=2000+200']);
    }
  });

  it('o CPF que não confere não casa ninguém, e o número dele não volta para a tela', () => {
    const [l] = ler(csv('Nome;CPF', 'Bruno Nunes;529.982.247-26')).linhas;
    expect(l).toMatchObject({ cpf: null, naoLidos: [{ campo: 'cpf', coluna: 'CPF', texto: '' }] });
  });

  it.each([
    ['31/02/2024', false, null], ['04/03/2027', false, null], ['1/3/24', false, '2024-03-01'], ['01/03/98', false, '1998-03-01'], ['2024-03-04', false, '2024-03-04'],
    ['2024-03-04 00:00:00', false, '2024-03-04'], ['04.03.2024', false, '2024-03-04'], ['45355', true, '2024-03-04'], ['45355', false, null], ['2200', true, null], ['', true, null],
  ] as const)('o dia de "%s" (número: %s) é %s', (texto, numerica, dia) => expect(diaDaCelula(texto, numerica, HOJE)).toBe(dia));

  it.each([
    ['R$ 2.200,00', false, 220000], ['2200.5', true, 220050], ['1.950', false, 195000], ['9,50', false, null], ['9,50 por hora', false, null], ['04/03/2024', false, null],
    ['2200 a 2500', false, null], ['-2200', true, null], ['99999999', true, null],
  ] as const)('o salário de "%s" (número: %s) é %s', (texto, numerica, centavos) => expect(salarioDaCelula(texto, numerica)).toBe(centavos));

  it('o contrato que ela não reconhece fica para a pessoa dizer', () => {
    const p = ler(csv('Nome;Contrato', 'A;Contrato de experiência', 'B;Intermitente', 'C;Estagiário', 'D;CLT mensalista'));
    expect(p.linhas.map((l) => l.contrato)).toEqual(['experiencia', 'intermitente', null, 'clt']);
    expect(p.linhas[2].naoLidos).toEqual([{ campo: 'contrato', coluna: 'Contrato', texto: 'Estagiário' }]);
  });

  it('o arquivo que não serve diz o que fazer', () => {
    const frase = (arquivo: Buffer, nome = 'r.csv'): string => {
      try {
        ler(arquivo, nome);
      } catch (e) {
        expect(e).toBeInstanceOf(PlanilhaRecusada);
        return (e as Error).message;
      }
      return 'passou';
    };
    expect(frase(Buffer.from('%PDF-1.7'), 'relacao.pdf')).toMatch(/^Envie em Excel/);
    expect(frase(Buffer.from('PK não é planilha'), 'r.xlsx')).toMatch(/^Não consegui abrir/);
    expect(frase(csv('Produto;Preço', 'Pão;1,00'))).toMatch(/^Não achei os títulos/);
    expect(frase(Buffer.alloc(0))).toMatch(/^Não achei os títulos/);
    expect(frase(csv('Nome;CPF', ';'))).toMatch(/nenhuma linha com nome/);
    expect(frase(csv('Nome;CPF', ...Array.from({ length: PLANILHA_MAX_LINHAS + 1 }, (_, i) => `Pessoa ${i};`)))).toMatch(/mais de 2000 linhas/);
  });
});

describe('com quem cada linha casa', () => {
  const EQUIPE = [
    { id: 'bruno', nome: 'Bruno Nunes', cpf: CPF.bruno }, { id: 'carla', nome: 'Carla Meirelles', cpf: null }, { id: 'ana1', nome: 'Ana Prado', cpf: null },
    { id: 'ana2', nome: 'ANA  PRADO', cpf: null }, { id: 'elisa', nome: 'Elisa Conceição', cpf: null },
  ];
  const linha = (nome: string, cpf: string | null = null): LinhaDaPlanilha => ({ linha: 2, nome, cpf, admissao: null, contrato: null, salario: null, ferias: null, naoLidos: [] });
  const quem = (...linhas: LinhaDaPlanilha[]) => casar(linhas, EQUIPE).map((c) => c.pessoa ?? c.motivo);

  it('pelo CPF, mesmo com o nome mudado; sem ele, pelo nome igual, com ou sem acento', () => {
    expect(casar([linha('Bruno N. Araújo', CPF.bruno), linha('elisa conceicao')], EQUIPE).map((c) => [c.pessoa, c.por])).toEqual([['bruno', 'cpf'], ['elisa', 'nome']]);
    // O cadastro não tem o CPF dela: o nome igual basta.
    expect(quem(linha('Carla Meirelles', CPF.carla))).toEqual(['carla']);
  });

  it('na dúvida, ninguém', () => {
    expect(quem(linha('Ana Prado'))).toEqual(['dois_iguais']);
    expect(quem(linha('Bruno Nunes', CPF.carla))).toEqual(['outro_cpf']);
    expect(quem(linha('Fulano de Teste'))).toEqual(['ninguem']);
  });

  it('o CPF repetido e a pessoa em duas linhas: nenhuma das duas vale', () => {
    expect(quem(linha('Bruno Nunes', CPF.bruno), linha('Elisa Conceição'), linha('Outro nome', CPF.bruno))).toEqual(['repetida', 'elisa', 'repetida']);
    expect(quem(linha('Bruno Nunes', CPF.bruno), linha('Bruno Nunes'))).toEqual(['repetida', 'repetida']);
    // O mesmo CPF em duas linhas, uma delas de quem o cadastro não tem o CPF.
    expect(quem(linha('Carla Meirelles', CPF.carla), linha('Elisa Conceição', CPF.carla))).toEqual(['repetida', 'repetida']);
  });
});
