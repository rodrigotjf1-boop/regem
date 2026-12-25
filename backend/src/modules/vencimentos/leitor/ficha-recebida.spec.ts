import { VERSAO_DA_FICHA, perguntaDe, type CampoLido } from './ficha';
import { lerFichaRecebida, type FichaNaTela } from './ficha-recebida';
import { ALUGUEL, AUTO, HOJE_DO_PROTOTIPO as HOJE, SEGURO, fichaDe } from './papeis.teste-spec';
import { selar } from './selo';

// A FICHA QUE VOLTA DA TELA: lida de novo do zero, no formato fechado. O que a leitura deu volta com o selo e continua "lido no
// papel"; o que a pessoa mudou ou digitou vale como preenchido à mão; o que não é da ficha é recusado com o nome.

const ONDE = { tenantId: 'empresa-a', sha256: 'a'.repeat(64), tipo: 'auto_infracao' };
/** A ficha como a leitura a manda à tela: cada campo com o selo deste arquivo. */
const naTela = (campos: CampoLido[], mais: Partial<Record<keyof FichaNaTela, unknown>> = {}, onde = ONDE): Record<string, any> => ({
  versao: VERSAO_DA_FICHA,
  campos: campos.map((c) => ({ ...c, partes: { ...c.partes }, selo: selar(onde, c) })),
  perguntas: [],
  mandaFazer: false,
  paginasLidas: null,
  ...mais,
});
const ler = (cru: unknown, onde: { tenantId: string; sha256: string | null; tipo: string } = ONDE) => lerFichaRecebida(cru, onde, HOJE);
const recusa = (cru: unknown, onde = ONDE): { status?: number; code?: string; message?: string } => {
  try {
    ler(cru, onde);
  } catch (e: any) {
    return { status: e.getStatus?.(), ...(e.getResponse?.() ?? { message: String(e) }) };
  }
  return {};
};
const mudar = (f: Record<string, any>, chave: string, mais: Record<string, unknown>): Record<string, any> => ({ ...f, campos: f.campos.map((c: any) => (c.chave === chave ? { ...c, ...mais } : c)) });

// Os selos saem do segredo do servidor: vale para a spec inteira.
const segredoDeAntes = process.env.JWT_SECRET;
beforeAll(() => void (process.env.JWT_SECRET = 'segredo-de-teste-bem-comprido'));
afterAll(() => {
  if (segredoDeAntes === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = segredoDeAntes;
});

describe('a ficha que volta da tela', () => {
  it('sem mudança, volta igual ao que a leitura deu — em objeto ou em texto, como o multipart manda', () => {
    const lida = fichaDe(AUTO);
    for (const cru of [naTela(lida), JSON.stringify(naTela(lida))]) {
      const f = ler(cru);
      expect(f).toEqual({ campos: lida, perguntas: [], mandaFazer: false, paginasLidas: null, mudados: [], origem: 'ia' });
    }
    // Os campos voltam na ordem da ficha, mesmo que a tela os mande em outra.
    expect(ler(naTela([...lida].reverse())).campos.map((c) => c.chave)).toEqual(lida.map((c) => c.chave));
  });

  it('o campo que a pessoa mudou vale como preenchido à mão, sem a página nem o trecho; os outros continuam do papel', () => {
    const f = naTela(fichaDe(AUTO));
    const selo = f.campos.find((c: any) => c.chave === 'prazo').selo;
    const lida = ler(mudar(f, 'prazo', { partes: { quantos: 30, unidade: 'dias', ate: '' } }));
    expect(lida.campos.find((c) => c.chave === 'prazo')).toEqual({
      chave: 'prazo',
      rotulo: 'Prazo da defesa',
      partes: { quantos: 30, unidade: 'dias', ate: null },
      texto: '30 dias',
      pagina: null,
      clausula: null,
      onde: null,
      trecho: null,
      duasVezes: false,
      origem: 'pessoa',
      noArquivo: null,
    });
    expect(lida.mudados).toEqual([{ chave: 'prazo', rotulo: 'Prazo da defesa', selo }]);
    expect(lida.origem).toBe('ia');
    expect(lida.campos.filter((c) => c.origem === 'papel')).toHaveLength(6);
  });

  it('o que a tela diz do campo não vale: nem o texto, nem a página, nem "lido duas vezes"', () => {
    const f = naTela(fichaDe(AUTO));
    const pelaTela = ler(mudar(f, 'multa', { texto: 'R$ 1,00', rotulo: 'Nada a pagar', onde: 'Página 99', origem: 'papel' }));
    expect(pelaTela.campos.find((c) => c.chave === 'multa')).toMatchObject({ rotulo: 'Multa', texto: 'R$ 4.200,00', onde: 'Página 2', origem: 'papel' });
    expect(pelaTela.mudados).toEqual([]);
    // A página, o trecho e a segunda leitura entram no selo: mudados, o campo deixa de ser do papel.
    for (const mais of [{ pagina: 1 }, { trecho: 'Valor da multa: R$ 1,00.' }, { duasVezes: true }, { noArquivo: true }, { selo: 'A'.repeat(43) }]) {
      const l = ler(mudar(f, 'multa', mais));
      expect(l.campos.find((c) => c.chave === 'multa')).toMatchObject({ origem: 'pessoa', pagina: null, trecho: null, duasVezes: false, noArquivo: null });
      expect(l.mudados.map((m) => m.chave)).toEqual(['multa']);
    }
  });

  it('o selo de outro arquivo, de outra empresa ou de outro tipo não vale, e sem o arquivo nenhum vale', () => {
    const f = naTela(fichaDe(AUTO));
    for (const onde of [{ ...ONDE, sha256: 'b'.repeat(64) }, { ...ONDE, tenantId: 'empresa-b' }, { ...ONDE, sha256: null }]) {
      const l = ler(f, onde);
      expect(l.campos.every((c) => c.origem === 'pessoa' && c.trecho === null)).toBe(true);
      expect(l.mudados).toHaveLength(7);
    }
    const doContrato = naTela(fichaDe(ALUGUEL), {}, { ...ONDE, tipo: 'aluguel' });
    expect(ler(doContrato, { ...ONDE, tipo: 'aluguel' }).origem).toBe('ia');
    expect(recusa(doContrato)).toMatchObject({ status: 400, code: 'LEITOR_FICHA_INVALIDA' });
  });

  it('preenchida à mão, sem leitura: a origem é a pessoa', () => {
    const f = ler({ versao: 1, campos: [{ chave: 'ciencia', partes: { dia: '2026-12-21' } }, { chave: 'prazo', partes: { quantos: '15', unidade: 'dias' } }] });
    expect(f).toMatchObject({ origem: 'pessoa', mudados: [], perguntas: [], mandaFazer: false, paginasLidas: null });
    expect(f.campos.map((c) => [c.chave, c.texto, c.origem])).toEqual([
      ['ciencia', '21/12/2026', 'pessoa'],
      ['prazo', '15 dias', 'pessoa'],
    ]);
    expect(ler({ versao: 1, campos: [] })).toMatchObject({ campos: [], origem: 'pessoa' });
  });

  it('documento e contato de pessoa digitados não entram na ficha', () => {
    const f = ler({ versao: 1, campos: [{ chave: 'oque', partes: { resumo: 'Sem etiqueta, CPF 123.456.789-09, telefone (21) 99999-0000' } }] });
    expect(f.campos[0].texto).toMatch(/^Sem etiqueta/);
    expect(f.campos[0].texto).not.toMatch(/\d{3}/);
  });
});

describe('o que ficou sem ler', () => {
  it('a pergunta volta com a frase do servidor e some quando a pessoa responde', () => {
    const duas = { ...perguntaDe('auto_infracao', 'ciencia', 'duas_leituras', { pagina: 2 }, [{ dia: '2026-12-21' }, { dia: '2026-12-12' }])!, texto: 'outra frase', rotulo: 'outro nome' };
    const sem = fichaDe(AUTO).filter((c) => c.chave !== 'ciencia');
    const aberta = ler(naTela(sem, { perguntas: [duas] }));
    expect(aberta.perguntas).toEqual([
      {
        chave: 'ciencia',
        rotulo: 'Dia em que a loja soube',
        motivo: 'duas_leituras',
        texto: 'Li duas vezes e não bateu. Confira no papel.',
        pagina: 2,
        clausula: null,
        onde: 'Página 2',
        decide: true,
        leituras: [
          { texto: '21/12/2026', partes: { dia: '2026-12-21' } },
          { texto: '12/12/2026', partes: { dia: '2026-12-12' } },
        ],
      },
    ]);
    const respondida = ler(naTela(sem, { campos: [{ chave: 'ciencia', partes: { dia: '2026-12-21' } }], perguntas: [duas] }));
    expect(respondida.perguntas).toEqual([]);
    expect(respondida.campos.map((c) => c.chave)).toEqual(['ciencia']);
    // Só com a pergunta, a ficha ainda é da leitura.
    expect(ler({ versao: 1, campos: [], perguntas: [duas, duas] })).toMatchObject({ origem: 'ia', perguntas: [{ chave: 'ciencia' }] });
  });

  it('a pergunta fora do formato é recusada', () => {
    const p = perguntaDe('auto_infracao', 'ciencia', 'nao_deu', { pagina: 2 })!;
    const com = (x: unknown) => recusa({ versao: 1, campos: [], perguntas: [x] });
    for (const x of [{ ...p, motivo: 'porque sim' }, { ...p, chave: 'cor' }, { ...p, mais: 1 }, { ...p, leituras: [1] }, { ...p, leituras: [{ partes: { dia: '2026-02-30' } }] }, 'nada', null])
      expect(com(x)).toMatchObject({ status: 400, code: 'LEITOR_FICHA_INVALIDA' });
    const lida = { partes: { dia: '2026-12-21' } };
    expect(com({ ...p, leituras: [lida, lida, lida] }).message).toBe('As duas leituras: até 2.');
  });
});

describe('o que não é da ficha é recusado, com o nome do que conferir', () => {
  const campo = (chave: string, partes: unknown, mais: object = {}) => ({ versao: 1, campos: [{ chave, partes, ...mais }] });

  it('campo a mais, em qualquer nível', () => {
    expect(recusa({ versao: 1, campos: [], lancar: true }).message).toBe('A ficha: a ficha não tem lancar.');
    expect(recusa(campo('multa', { valor: 1 }, { pagar: true })).message).toBe('Campo: a ficha não tem pagar.');
    expect(recusa(campo('multa', { valor: 1, conta: 'x' })).message).toBe('Multa: há um dado que este campo não tem.');
    expect(recusa(campo('cor', { valor: 1 })).message).toBe('Este papel não tem este campo.');
  });

  it('o valor que não cabe no campo', () => {
    for (const [chave, partes, frase] of [
      ['ciencia', { dia: '2027-02-30' }, 'Dia em que a loja soube: confira "Dia em que a loja soube".'],
      ['ciencia', { dia: '' }, 'Dia em que a loja soube: falta preencher.'],
      ['multa', { valor: '-1' }, 'Multa: confira "Valor".'],
      ['multa', { valor: 'mil' }, 'Multa: confira "Valor".'],
      ['multa', 'R$ 1', 'Multa: preencha o campo.'],
    ] as const)
      expect([chave, recusa(campo(chave, partes)).message]).toEqual([chave, frase]);
    for (const partes of [{ quantos: 0, unidade: 'dias' }, { quantos: 1.5, unidade: 'dias' }, { quantos: 15, unidade: 'semanas' }]) expect(recusa(campo('prazo', partes)).status).toBe(400);
  });

  it('o mesmo campo duas vezes, listas grandes demais e formatos trocados', () => {
    const ciencia = { chave: 'ciencia', partes: { dia: '2026-12-21' } };
    expect(recusa({ versao: 1, campos: [ciencia, ciencia] }).message).toBe('Dia em que a loja soube: veio duas vezes.');
    expect(recusa({ versao: 1, campos: Array(61).fill(ciencia) }).message).toBe('Os campos: até 60.');
    for (const cru of [undefined, null, 7, [], '[]', '{', 'nada', { versao: 1 }, { versao: 1, campos: {} }, { versao: 1, campos: [], perguntas: {} }, { versao: 1, campos: [], mandaFazer: 'sim' }])
      expect([cru, recusa(cru)]).toEqual([cru, expect.objectContaining({ status: 400, code: 'LEITOR_FICHA_INVALIDA' })]);
  });

  it('as páginas lidas, em ordem e sem repetir', () => {
    const paginas = (paginasLidas: unknown) => ({ versao: 1, campos: [], paginasLidas });
    expect(ler(paginas([1, 2, 9])).paginasLidas).toEqual([1, 2, 9]);
    expect(ler(paginas(null)).paginasLidas).toBeNull();
    for (const x of [[], [0], [2, 1], [1, 1], ['1'], [1.5], [5_001], 'todas', 3, Array.from({ length: 101 }, (_, i) => i + 1)]) expect([x, recusa(paginas(x)).code]).toEqual([x, 'LEITOR_FICHA_INVALIDA']);
  });

  it('a ficha de uma versão antiga pede para abrir o papel de novo', () => {
    for (const versao of [0, 2, '1', undefined]) expect(recusa({ versao, campos: [] })).toMatchObject({ status: 409, code: 'LEITOR_VERSAO' });
  });

  it('a cobertura que se repete tem a chave da opção dela', () => {
    const doSeguro = { ...ONDE, tipo: 'seguro' };
    const f = ler(naTela(fichaDe(SEGURO), {}, doSeguro), doSeguro);
    expect(f.campos.filter((c) => c.chave.startsWith('cob_')).map((c) => [c.chave, c.origem])).toEqual([
      ['cob_incendio', 'papel'],
      ['cob_danos_eletricos', 'papel'],
      ['cob_roubo', 'papel'],
    ]);
    expect(recusa(campo('cob_incendio', { qual: 'roubo', limite: 10 }), doSeguro).message).toBe('Incêndio: há um dado que este campo não tem.');
  });
});
