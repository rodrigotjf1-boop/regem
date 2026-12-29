import type { CampoLido } from '../vencimentos/leitor/ficha';
import { contaDaSaida } from './conta-da-saida';
import {
  catalogoDaConvencao, clausulasLimpas, comoAFrase, datasDaConvencao, itensDaConvencao, lerItensDigitados, pisoEspecialDe, resumoDaConvencao, soOQueAGerenciaVe, valoresDaConvencao,
  type ItemDigitado,
} from './convencao';
import { FERIADOS_DA_CIDADE, HOJE, ITENS_DO_RIO, RIO } from './equipe-do-prototipo.teste-spec';

// A convenção do sindicato: o que o papel diz mais o que a pessoa digitou, e o que isso vale para as contas. Sem banco.

const itens = (v: unknown): ItemDigitado[] => {
  const lido = lerItensDigitados(v, HOJE);
  if ('erro' in lido) throw new Error(lido.erro);
  return lido.itens;
};
const erroDe = (v: unknown): string => {
  const lido = lerItensDigitados(v, HOJE);
  if ('itens' in lido) throw new Error('passou');
  return lido.erro;
};
const doPapel = (chave: string, partes: CampoLido['partes'], extra: Partial<CampoLido> = {}): CampoLido => ({
  chave, rotulo: 'do papel', partes, texto: 'do papel', pagina: 4, clausula: '3ª', onde: 'Cláusula 3ª, página 4', trecho: 'o trecho', duasVezes: false, origem: 'papel', noArquivo: true, ...extra,
});

describe('a convenção digitada', () => {
  it('a do protótipo entra inteira, e a ficha sai com as palavras e as cláusulas dele', () => {
    expect(itens(ITENS_DO_RIO)).toEqual(ITENS_DO_RIO);
    expect(itensDaConvencao([], ITENS_DO_RIO).map((i) => [i.rotulo, i.texto, i.onde])).toEqual([
      ['Vigência e data-base', '01/03/2026 a 29/02/2028; data-base em 1º de março', 'Cláusula 1ª, página 1'],
      ['Piso do garçom', 'R$ 1.907,62; ou R$ 1.733,45, para quem pode usar o piso especial', 'Cláusula 3ª, página 2'],
      ['Atestado que vale', 'Do SUS, de conveniados dele e do sindicato', 'Cláusula 28ª, página 9'],
      ['Gorjeta', 'A loja no Simples pode ficar com até 20%, para os encargos', 'Cláusulas 6ª e 9ª, página 3'],
      ['Multa por descumprir', 'R$ 450,00 por trabalhador', 'Cláusula 42ª, página 14'],
      ['Último reajuste', '4,5%, em 01/03/2026', 'Cláusula 4ª, página 2'],
      ['Rescisão', 'Quem tem mais de 1 ano homologa no sindicato', 'Cláusula 19ª, página 7'],
      ['Quebra de material', 'Só com culpa comprovada e previsão no contrato', 'Cláusula 21ª, página 7'],
      ['Contribuição', 'R$ 28,00 por mês da pessoa, com direito de se opor em 30 dias', 'Cláusulas 30ª, 33ª e 37ª, página 10'],
    ]);
  });

  it('o que veio da tela é lido como a pessoa escreve: vírgula nos valores, vazio é vazio, e nenhum dado de pessoa fica', () => {
    expect(
      itens([
        { chave: 'homologacao', partes: { anos: '0' } },
        { chave: 'reajuste', partes: { porcento: '4,5', desde: '2026-03-01' }, clausula: 'cláusula 4', pagina: '2' },
        { chave: 'piso_garcom', partes: { funcao: 'garcom', valor: '1.907,62', especial: '' }, clausula: '  ' },
        { chave: 'uniforme', partes: { resumo: '  ajuda para   lavar, fale com fulana@exemplo.com ' } },
      ]),
    ).toEqual([
      { chave: 'piso_garcom', partes: { funcao: 'garcom', valor: 1907.62, especial: null }, clausula: null, pagina: null },
      { chave: 'reajuste', partes: { porcento: 4.5, desde: '2026-03-01' }, clausula: '4', pagina: 2 },
      { chave: 'homologacao', partes: { anos: 0 }, clausula: null, pagina: null },
      { chave: 'uniforme', partes: { resumo: 'ajuda para lavar, fale com [contato]' }, clausula: null, pagina: null },
    ]);
  });

  it('o que não cabe volta dizendo qual campo é', () => {
    const vig = (partes: object) => [{ chave: 'vig', partes: { inicio: '2026-03-01', fim: '2028-02-29', dataBaseDia: 1, dataBaseMes: 3, ...partes } }];
    expect(erroDe(vig({ fim: '2025-01-01' }))).toBe('Vigência e data-base: o fim é antes do começo.');
    expect(erroDe(vig({ dataBaseMes: null }))).toBe('Vigência e data-base: diga o dia e o mês da data-base.');
    expect(erroDe(vig({ dataBaseDia: 31, dataBaseMes: 4 }))).toBe('Vigência e data-base: a data-base não existe no calendário.');
    expect(erroDe(vig({ fim: '2028-02-30' }))).toMatch(/^Vigência e data-base: confira "Fim"/);
    expect(erroDe([{ chave: 'reajuste', partes: { porcento: '4,5', desde: '2026-02-30' } }])).toBe('Último reajuste: confira "Desde".');
    expect(erroDe([{ chave: 'homologacao', partes: { anos: '11' } }])).toMatch(/^Homologação da saída no sindicato: confira /);
    expect(erroDe([{ chave: 'homologacao', partes: { anos: 1, motivo: 'x' } }])).toBe('Homologação da saída no sindicato: há um dado que este campo não tem.');
    expect(erroDe([{ chave: 'refeicao', partes: { resumo: '' } }])).toBe('Refeição: falta preencher.');
    expect(erroDe([{ chave: 'refeicao', partes: { resumo: 'na loja' }, clausula: 'a terceira' }])).toBe(
      'Refeição: confira o número da cláusula. Exemplo: 3ª, ou 30ª, 33ª e 37ª.',
    );
    expect(erroDe([{ chave: 'refeicao', partes: { resumo: 'na loja' }, pagina: 0 }])).toBe('Refeição: confira a página.');
    expect(erroDe([ITENS_DO_RIO[1], ITENS_DO_RIO[1]])).toBe('Piso do garçom: este item está duas vezes.');
    // O que nenhum formulário manda.
    for (const v of [null, 'x', [null], [{ chave: 'inventado', partes: {} }], [{ chave: 'refeicao', partes: { resumo: 'x' }, motivo: 'y' }], Array(61).fill(ITENS_DO_RIO[0])])
      expect(erroDe(v)).toBe('Confira os itens da convenção.');
  });

  it('o número da cláusula: uma ou várias, com ou sem a palavra', () => {
    expect(['3ª', 'Cláusula 7.2', '30ª, 33ª e 37ª', 'cláusulas 6 e 9', '1ª e 1ª', '', null].map(clausulasLimpas)).toEqual(['3ª', '7.2', '30ª, 33ª e 37ª', '6 e 9', '1ª', null, null]);
    expect(['sem número', '1, 2, 3, 4, 5, 6', 12, 'x'.repeat(200)].map(clausulasLimpas)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('todo campo do formulário tem nome, tipo e um item que se grava', () => {
    const catalogo = catalogoDaConvencao();
    expect(catalogo.map((c) => c.chave)).toEqual([
      'vig', 'pisos', 'escala', 'atest', 'gorj', 'multa', 'reajuste', 'homologacao', 'cadastro', 'gorjeta_loja', 'quebra_material', 'contribuicao', 'seguro_vida', 'refeicao',
      'uniforme', 'quebra_caixa',
    ]);
    expect(catalogo.every((c) => c.rotulo && c.partes.length && c.partes.every((p) => p.nome && p.tipo))).toBe(true);
  });
});

describe('o papel e o digitado, juntos', () => {
  it('a cláusula do papel vence a digitada, e o digitado completa o que o leitor não tirou', () => {
    const juntos = itensDaConvencao([doPapel('piso_garcom', { funcao: 'garcom', valor: 2000, especial: null })], ITENS_DO_RIO);
    expect(juntos.filter((i) => i.chave === 'piso_garcom')).toEqual([expect.objectContaining({ origem: 'papel', texto: 'do papel', trecho: 'o trecho' })]);
    expect(juntos).toHaveLength(ITENS_DO_RIO.length);
    expect(juntos.filter((i) => i.origem === 'digitado')).toHaveLength(ITENS_DO_RIO.length - 1);
  });

  it('a assinatura muda quando muda uma cláusula, e não muda com a ordem, o texto da tela ou o número da página', () => {
    const resumo = resumoDaConvencao(itensDaConvencao([], ITENS_DO_RIO));
    expect(resumoDaConvencao(itensDaConvencao([], [...ITENS_DO_RIO].reverse()))).toBe(resumo);
    expect(resumoDaConvencao(itensDaConvencao([], ITENS_DO_RIO).map((i) => ({ ...i, texto: 'outro', rotulo: 'outro', pagina: 99 })))).toBe(resumo);
    const comOutroPiso = ITENS_DO_RIO.map((i) => (i.chave === 'piso_garcom' ? { ...i, partes: { ...i.partes, valor: 1907.63 } } : i));
    expect(resumoDaConvencao(itensDaConvencao([], comOutroPiso))).not.toBe(resumo);
    expect(resumoDaConvencao(itensDaConvencao([], ITENS_DO_RIO.slice(1)))).not.toBe(resumo);
  });
});

describe('o que a convenção vale para as contas', () => {
  const doRio = itensDaConvencao([], ITENS_DO_RIO);

  it('os valores em centavos, a data-base e a homologação', () => {
    expect(valoresDaConvencao(doRio)).toEqual({
      inicio: RIO.inicio, fim: RIO.fim, dataBase: RIO.dataBase, multa: RIO.multa, homologaDepoisDe: 1, gorjetaNaLoja: null,
      pisos: [{ chave: 'piso_garcom', funcao: 'garcom', nome: 'Piso do garçom', centavos: RIO.piso, especial: RIO.especial, onde: 'Cláusula 3ª, página 2' }],
    });
    expect(valoresDaConvencao([])).toEqual({ inicio: null, fim: null, dataBase: null, multa: null, homologaDepoisDe: null, gorjetaNaLoja: null, pisos: [] });
    // A multa por cláusula não é "por pessoa": a frase não pode dizer que é.
    const porClausula = ITENS_DO_RIO.map((i) => (i.chave === 'multa' ? { ...i, partes: { valor: 450, por: 'clausula' } } : i));
    expect(valoresDaConvencao(itensDaConvencao([], porClausula)).multa).toBeNull();
  });

  it('quanto da gorjeta fica na loja é um número marcado na ficha: o resumo em palavras não vira conta', () => {
    const comClausula = itensDaConvencao([], itens([...ITENS_DO_RIO, { chave: 'gorjeta_loja', partes: { porcento: '20' }, clausula: '9ª' }]));
    expect(comClausula.find((i) => i.chave === 'gorjeta_loja')).toMatchObject({ rotulo: 'Parte da gorjeta na loja', texto: 'Até 20%, para os encargos', onde: 'Cláusula 9ª' });
    expect([valoresDaConvencao(comClausula).gorjetaNaLoja, valoresDaConvencao(doRio).gorjetaNaLoja]).toEqual([20, null]);
    // O "gorj" do Rio diz "até 20%" em palavras, e continua sendo só um texto.
    expect(doRio.find((i) => i.chave === 'gorj')!.texto).toContain('até 20%');
    // A gerência lê a cláusula, e a mudança dela pede conferir de novo.
    expect(soOQueAGerenciaVe(comClausula).map((i) => i.chave)).toContain('gorjeta_loja');
    expect(resumoDaConvencao(comClausula)).not.toBe(resumoDaConvencao(doRio));
    for (const porcento of [0, 34, '12,5', 'vinte', null, ''])
      expect(erroDe([{ chave: 'gorjeta_loja', partes: { porcento } }])).toMatch(/^Parte da gorjeta que a loja pode guardar: (?:confira "Até quanto, em %"|falta preencher)\.$/);
  });

  it('o piso especial é achado pelo valor do piso; com dois diferentes, ninguém escolhe pela loja', () => {
    const v = valoresDaConvencao(doRio);
    expect([pisoEspecialDe(v, RIO.piso), pisoEspecialDe(v, 200000), pisoEspecialDe(v, null)]).toEqual([RIO.especial, null, null]);
    const [garcom] = v.pisos;
    expect(pisoEspecialDe({ pisos: [garcom, { ...garcom, especial: 170000 }] }, RIO.piso)).toBeNull();
    expect(pisoEspecialDe({ pisos: [garcom, { ...garcom, especial: null }] }, RIO.piso)).toBe(RIO.especial);
  });

  it('as datas que ela traz são as do protótipo, com o cadastro no sindicato quando ela pede um', () => {
    expect(datasDaConvencao(doRio, HOJE)).toEqual([
      { chave: 'procurar_valores', nome: 'Procurar os valores novos', dia: '2027-01-30', nota: 'Começam os 30 dias em que demitir custa mais' },
      { chave: 'data_base', nome: 'Data-base', dia: '2027-03-01', nota: 'Salário e piso mudam' },
      { chave: 'procurar_nova', nome: 'Procurar a convenção nova', dia: '2027-12-31', nota: '60 dias antes do fim' },
      { chave: 'fim', nome: 'Fim da convenção', dia: '2028-02-29', nota: 'Vencida, não continua valendo sozinha' },
    ]);
    const comCadastro = itensDaConvencao([], itens([...ITENS_DO_RIO, { chave: 'cadastro', partes: { ate: '2027-01-15', resumo: 'depois, 2% a mais e o piso cheio' } }]));
    expect(datasDaConvencao(comCadastro, HOJE)[0]).toEqual({ chave: 'cadastro', nome: 'Cadastro no sindicato', dia: '2027-01-15', nota: 'Depois, 2% a mais e o piso cheio' });
    expect(datasDaConvencao([], HOJE)).toEqual([]);
  });

  it('a gerência lê o que ela manda na rotina, e nada de piso, reajuste, multa ou valor escrito', () => {
    const lidos = soOQueAGerenciaVe(doRio);
    expect(lidos.map((i) => i.chave)).toEqual(['vig', 'atest', 'gorj', 'homologacao', 'quebra_material']);
    const comValor = itensDaConvencao([], [{ chave: 'refeicao', partes: { resumo: 'tíquete de 18,50 por dia' }, clausula: null, pagina: null }]);
    expect(soOQueAGerenciaVe(comValor)).toEqual([]);
    const [trecho] = soOQueAGerenciaVe([{ ...lidos[1], trecho: 'multa de R$ 450,00 se recusar' }]);
    expect(trecho.trecho).toBeNull();
    expect(valoresDaConvencao(lidos)).toMatchObject({ multa: null, pisos: [], dataBase: RIO.dataBase, homologaDepoisDe: 1 });
  });

  it('dentro da frase, a convenção do Rio é "A convenção do Rio", e o nome de arquivo vai entre aspas', () => {
    expect(['Convenção do Rio', 'a convenção do Rio', 'convencao de São Paulo', 'Bares e restaurantes, 2026/2028'].map(comoAFrase)).toEqual([
      'A convenção do Rio', 'A convenção do Rio', 'A convenção de São Paulo', 'A convenção "Bares e restaurantes, 2026/2028"',
    ]);
  });

  it('a que manda homologar toda saída diz isso, sem falar em anos de casa', () => {
    const quem = { nome: 'Bruno Nunes', admissao: '2024-03-04', salario: 215000, tiradas: 1, diasJaTirados: 0, experienciaAte: null, licencaEm: null, protegidaAte: null, diasAfastada: 0 };
    const peso = (homologaDepoisDe: number | null) =>
      contaDaSaida('2026-12-31', HOJE, quem, { dataBase: null, homologaDepoisDe, convencao: 'A convenção do Rio', feriadosDaCidade: FERIADOS_DA_CIDADE }).pesa.find((p) => p.chave === 'homologacao')?.texto;
    expect(peso(1)).toBe('2 anos de casa. A convenção do Rio pede para quem tem mais de 1 ano.');
    expect(peso(0)).toBe('2 anos de casa. A convenção do Rio pede em toda saída.');
    expect(peso(null)).toBeUndefined();
  });
});
