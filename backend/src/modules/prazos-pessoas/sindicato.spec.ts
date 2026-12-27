import { itensDaConvencao, soOQueAGerenciaVe, valoresDaConvencao, type ItemDigitado } from './convencao';
import type { ConvencaoLida } from './convencao.leitura';
import { EQUIPE, HOJE, ITENS_DO_RIO, RIO } from './equipe-do-prototipo.teste-spec';
import type { PessoaDosPrazos } from './linhas-dos-prazos';
import type { PisoAnotado } from './prazos-pessoas.leitura';
import { datasNaFicha, deQuaisLojas, faixasDaConvencao, fichaDaConvencao, gruposDoFormulario, oQueMaisElaManda, salariosContraOPiso, type PisoNaTela } from './sindicato';

// A parte "Sindicato" contra o protótipo: as faixas, a ficha, as datas e o salário de cada função contra o piso. Sem banco.

const EU = { id: 'paula', ehPresidente: true };
const DUAS = { lojas: ['Loja Centro', 'Loja Norte'], lojasDaEmpresa: 2 };
const CONFERIDA = { em: '2026-12-22T17:00:00.000Z', por: 'paula', nome: 'Paula Presidente' };

const convencao = (digitados: readonly ItemDigitado[] = ITENS_DO_RIO, extra: Partial<ConvencaoLida> = {}): ConvencaoLida => {
  const itens = itensDaConvencao([], digitados);
  return {
    id: 'rio', nome: 'Convenção do Rio', papel: null, itens, digitados: [...digitados], resumo: 'r', conferida: CONFERIDA, mudouDepois: false, confirmada: null, guardadaEm: '2026-12-22',
    lojas: ['centro', 'norte'], valores: valoresDaConvencao(itens), versao: 'v', ...extra,
  };
};
const item = (chave: string, partes: ItemDigitado['partes'], clausula: string | null = null): ItemDigitado => ({ chave, partes, clausula, pagina: null });

describe('as faixas da convenção', () => {
  const faixas = (c: ConvencaoLida, onde = DUAS, eu = EU, hoje = HOJE) => faixasDaConvencao(c, onde, eu, hoje).map((f) => [f.tom, f.titulo, f.texto]);

  it('conferida, como no protótipo: quem conferiu, e que a contabilidade ainda não confirmou', () => {
    expect(faixas(convencao())).toEqual([['ok', 'Conferida por você em 22/12', 'A contabilidade ainda não confirmou que é a das duas lojas.']]);
    expect(faixas(convencao(ITENS_DO_RIO, { confirmada: { ...CONFERIDA, em: '2026-12-23T17:00:00.000Z' } }), DUAS, { id: 'gil', ehPresidente: false })).toEqual([
      ['ok', 'Conferida por Paula Presidente em 22/12', 'A contabilidade confirmou que é a das duas lojas, em 23/12.'],
    ]);
  });

  it('sem a conferência, ou com uma cláusula mudada depois, diz o que ficou fora das contas', () => {
    expect(faixas(convencao(ITENS_DO_RIO, { conferida: null }))).toEqual([
      ['ouro', 'Falta conferir campo a campo', 'Até você conferir, nada dela vale para as contas nem para os avisos.'],
    ]);
    expect(faixas(convencao(ITENS_DO_RIO, { conferida: null, mudouDepois: true }), DUAS, { id: 'gil', ehPresidente: false })).toEqual([
      ['warn', 'Mudou depois da conferência', 'O presidente precisa conferir de novo. Até lá, a data-base, a multa e a homologação ficam fora das contas.'],
    ]);
  });

  it('a vencida avisa primeiro, e a que nenhuma loja segue diz isso', () => {
    expect(faixas(convencao(), { lojas: [], lojasDaEmpresa: 2 }, EU, '2028-03-01').map(([tom, titulo]) => [tom, titulo])).toEqual([
      ['crit', 'Vencida em 29/02/2028'], ['ok', 'Conferida por você em 22/12/2026'], ['ouro', 'Nenhuma loja segue esta convenção'],
    ]);
    expect(faixas(convencao()).map(([, t]) => t)).not.toContain('Vencida em 29/02/2028');
  });

  it('o cadastro no sindicato avisa um mês antes e um mês depois, só da convenção conferida', () => {
    const c = convencao([...ITENS_DO_RIO, item('cadastro', { ate: '2026-12-31', resumo: 'depois, 2% a mais e o piso cheio' })]);
    expect(faixas(c)[0]).toEqual(['crit', 'O cadastro no sindicato vence em 31/12/2026, em 3 dias', 'Depois, 2% a mais e o piso cheio']);
    expect(faixas(c, DUAS, EU, '2027-01-05')[0]).toEqual(['warn', 'O cadastro no sindicato venceu em 31/12/2026, há 5 dias', 'Confira com a contabilidade se ele foi feito.']);
    for (const dia of ['2026-11-30', '2027-01-31']) expect(faixas(c, DUAS, EU, dia)).toHaveLength(1);
    expect(faixas({ ...c, conferida: null })).toHaveLength(1);
  });

  it('chegou outro papel no lugar: só o presidente fica sabendo, porque só ele abre o papel', () => {
    const papel = { id: 'p1', nome: 'Convenção 2026/2028', temArquivo: true, pdf: true, lido: true, maisNovo: { id: 'p2', nome: 'Convenção 2028/2030' } };
    expect(faixas(convencao(ITENS_DO_RIO, { papel })).map(([, t]) => t)).toEqual(['Conferida por você em 22/12', 'Chegou outro papel no lugar']);
    expect(faixas(convencao(ITENS_DO_RIO, { papel }), DUAS, { id: 'gil', ehPresidente: false })).toHaveLength(1);
  });

  it('as lojas, nas palavras de cada caso', () => {
    expect([DUAS, { lojas: ['Loja Centro'], lojasDaEmpresa: 1 }, { lojas: ['A', 'B', 'C'], lojasDaEmpresa: 3 }, { lojas: ['Loja Centro'], lojasDaEmpresa: 2 }].map(deQuaisLojas)).toEqual([
      'das duas lojas', 'da loja', 'de todas as lojas', 'de Loja Centro',
    ]);
  });
});

describe('a ficha da convenção', () => {
  it('a do protótipo, com a cláusula de cada item', () => {
    const papel = { id: 'p1', nome: 'x', temArquivo: true, pdf: true, lido: false, maisNovo: null };
    expect(fichaDaConvencao(convencao(ITENS_DO_RIO, { papel }), DUAS).map((i) => [i.nome, i.valor, i.nota ?? i.onde])).toEqual([
      ['Convenção', 'Convenção do Rio', 'PDF guardado em Vencimentos'],
      ['Lojas', 'As duas lojas', null],
      ['Vale', '01/03/2026 a 29/02/2028', 'Cláusula 1ª, página 1'],
      ['Data-base', '1º de março', 'Cláusula 1ª, página 1'],
      ['Último reajuste', '4,5%, em 01/03/2026', 'Cláusula 4ª, página 2'],
      ['Multa por descumprir', 'R$ 450,00 por trabalhador', 'Cláusula 42ª, página 14'],
    ]);
    expect(oQueMaisElaManda(convencao().itens).map((i) => i.nome)).toEqual(['Atestado que vale', 'Gorjeta', 'Rescisão', 'Quebra de material', 'Contribuição']);
  });

  it('o que falta é dito, sem inventar; e a gerência não recebe reajuste, multa nem piso', () => {
    const vazia = convencao([]);
    expect(fichaDaConvencao(vazia, DUAS).map((i) => [i.nome, i.valor, i.nota])).toEqual([
      ['Convenção', 'Convenção do Rio', 'Preenchida à mão'], ['Lojas', 'As duas lojas', null], ['Vale', 'Falta preencher', null], ['Data-base', 'Falta preencher', null],
    ]);
    expect(datasNaFicha(vazia.itens, HOJE)).toEqual([]);
    const itens = soOQueAGerenciaVe(convencao().itens);
    const dela = JSON.stringify([fichaDaConvencao({ ...convencao(), itens, valores: valoresDaConvencao(itens) }, DUAS), oQueMaisElaManda(itens)]);
    expect(dela).toContain('Gorjeta');
    expect(dela).not.toMatch(/R\$|reajuste|Multa|piso/i);
  });

  it('as quatro datas do protótipo, e o tom de cada uma conforme o dia', () => {
    const datas = (hoje: string, c = convencao()) => datasNaFicha(c.itens, hoje).map((d) => [d.nome, d.dia, d.quando, d.tom]);
    expect(datas(HOJE)).toEqual([
      ['Procurar os valores novos', '2027-01-30', 'em 33 dias', null], ['Data-base', '2027-03-01', 'em 2 meses', null],
      ['Procurar a convenção nova', '2027-12-31', 'em 12 meses', null], ['Fim da convenção', '2028-02-29', 'em 14 meses', null],
    ]);
    expect(datas('2027-01-10')[0]).toEqual(['Procurar os valores novos', '2027-01-30', 'em 20 dias', 'warn']);
    expect(datas('2028-03-10')).toEqual([['Procurar a convenção nova', '2027-12-31', 'há 70 dias', 'neu'], ['Fim da convenção', '2028-02-29', 'há 10 dias', 'crit']]);
  });
});

describe('o salário contra o piso', () => {
  type Quem = { p: PessoaDosPrazos; loja: (typeof EQUIPE)[number]['loja']; funcaoId: string | null };
  const daEquipe = (muda: (x: Quem) => Quem = (x) => x): Quem[] => EQUIPE.map((x) => muda({ p: x.p, loja: x.loja, funcaoId: x.p.funcao }));
  const PISOS: PisoAnotado[] = ['Garçonete', 'Garçom'].map((funcao) => ({ funcao, loja: null, centavos: RIO.piso, desde: RIO.inicio }));
  const tabela = (pessoas = daEquipe(), o: { pedem?: string[]; c?: ConvencaoLida; pisos?: PisoAnotado[] } = {}) =>
    salariosContraOPiso(o.c ?? convencao(), pessoas, new Set(o.pedem ?? ['elisa']), o.pisos ?? PISOS, HOJE);
  const curta = (t: PisoNaTela[]) => t.map((l) => [l.funcao, l.piso, l.nota, l.quem, l.situacao.texto, l.detalhe]);

  it('como no protótipo: quem está abaixo primeiro, a diferença por mês, e o que falta ler', () => {
    const t = tabela();
    expect(curta(t)).toEqual([
      ['Garçonete', 'R$ 1.907,62', 'Ou R$ 1.733,45, no piso especial', 'Elisa', '1 abaixo', 'Elisa: R$ 57,62'],
      ['Atendente', null, 'Falta ler na cláusula 3ª', 'Ana, Gustavo e Helena', 'Sem o piso para comparar', null],
      ['Auxiliar de cozinha', null, 'Falta ler na cláusula 3ª', 'Davi e João', 'Sem o piso para comparar', null],
      ['Caixa', null, 'Falta ler na cláusula 3ª', 'Carla', 'Sem o piso para comparar', null],
      ['Cozinheiro', null, 'Falta ler na cláusula 3ª', 'Bruno', 'Sem o piso para comparar', null],
      ['Garçom', 'R$ 1.907,62', 'Ou R$ 1.733,45, no piso especial', 'Fábio e Otávio', 'Acima do piso', null],
    ]);
    expect(t.find((l) => l.funcao === 'Auxiliar de cozinha')!.notas).toEqual(['Falta o salário de João']);
    // Quem saiu não entra, e nenhuma proposta nasce do que já está anotado.
    expect(JSON.stringify(t)).not.toContain('Igor');
    expect(t.every((l) => l.proposta === null)).toBe(true);
  });

  it('o piso da convenção é uma proposta: aparece onde falta, com a cláusula, desde quando e em quais lojas', () => {
    const [semPiso] = tabela(daEquipe((x) => ({ ...x, p: { ...x.p, piso: null } })), { pisos: [], pedem: [] }).filter((l) => l.funcao === 'Garçom');
    expect([semPiso.nota, semPiso.situacao.texto]).toEqual([null, 'Sem o piso para comparar']);
    expect(semPiso.proposta).toEqual({
      funcaoId: 'Garçom', frase: 'A convenção diz R$ 1.907,62, na cláusula 3ª.',
      opcoes: [
        { valorMes: 1907.62, texto: 'R$ 1.907,62', nota: 'Piso do garçom' },
        { valorMes: 1733.45, texto: 'R$ 1.733,45', nota: 'Piso especial, só para a loja que pode usar' },
      ],
      vigenciaInicio: '2026-03-01', fonte: 'Convenção do Rio, cláusula 3ª', lojas: [{ id: 'centro', nome: 'Loja Centro' }, { id: 'norte', nome: 'Loja Norte' }],
    });
  });

  it('a proposta some quando o piso anotado já é um dos dela ou é maior, e quando ninguém conferiu', () => {
    const com = (centavos: number) => tabela(daEquipe((x) => ({ ...x, p: { ...x.p, piso: x.p.piso && { ...x.p.piso, centavos } } })), { pisos: [], pedem: [] }).find((l) => l.funcao === 'Garçom')!;
    expect(com(180000).proposta?.frase).toBe('A convenção diz R$ 1.907,62, na cláusula 3ª. Aqui está R$ 1.800,00.');
    expect([com(RIO.especial).proposta, com(RIO.especial).nota]).toEqual([null, 'É o piso especial']);
    expect(com(200000).proposta).toBeNull();
    const semConferir = tabela(daEquipe((x) => ({ ...x, p: { ...x.p, piso: null } })), { pisos: [], c: convencao(ITENS_DO_RIO, { conferida: null }) });
    expect(semConferir.every((l) => l.proposta === null)).toBe(true);
    expect(semConferir.find((l) => l.funcao === 'Garçom')!.nota).toBe('Falta ler na cláusula 3ª');
  });

  it('o piso que ainda vai começar aparece com o dia, e a loja que já o tem sai da proposta', () => {
    const vem: PisoAnotado = { funcao: 'Garçom', loja: 'norte', centavos: RIO.piso, desde: '2027-03-01' };
    const l = tabela(daEquipe((x) => ({ ...x, p: { ...x.p, piso: null } })), { pisos: [vem], pedem: [] }).find((x) => x.funcao === 'Garçom')!;
    expect(l.notas).toEqual(['A partir de 01/03/2027: R$ 1.907,62']);
    expect(l.proposta?.lojas).toEqual([{ id: 'centro', nome: 'Loja Centro' }]);
  });

  it('o geral vale para a função que a convenção não cita; a que ela cita fica com o dela', () => {
    const c = convencao([...ITENS_DO_RIO, item('piso_geral', { funcao: 'geral', valor: 1750, especial: null }, '3ª e 5ª')]);
    const t = tabela(daEquipe((x) => ({ ...x, p: { ...x.p, piso: null } })), { pisos: [], c, pedem: [] });
    const diz = (funcao: string) => t.find((l) => l.funcao === funcao)!.proposta!.frase;
    expect(diz('Atendente')).toBe('A convenção diz R$ 1.750,00, nas cláusulas 3ª e 5ª.');
    expect(diz('Garçonete')).toBe('A convenção diz R$ 1.907,62, na cláusula 3ª.');
    // O nome que a loja deu à função é lido pelo começo: o ajudante do garçom não é garçom.
    const nomes = ['Operador(a) de caixa', 'Motoboy', 'Ajudante de Garçom'].map((funcao) =>
      tabela(daEquipe((x) => ({ ...x, funcaoId: funcao, p: { ...x.p, funcao, piso: null } })), { pisos: [], pedem: [], c: convencao([item('piso_caixa', { funcao: 'caixa', valor: 1800, especial: null }), item('piso_entregador', { funcao: 'entregador', valor: 1900, especial: null }), item('piso_garcom', { funcao: 'garcom', valor: 2000, especial: null })]) })[0].proposta?.frase ?? null,
    );
    expect(nomes).toEqual(['A convenção diz R$ 1.800,00.', 'A convenção diz R$ 1.900,00.', null]);
  });

  it('o que a contabilidade disse que está certo, o intermitente, a função que falta, as homônimas e o piso diferente por loja', () => {
    const t = tabela(
      daEquipe((x) => {
        if (x.p.id === 'ana') return { ...x, p: { ...x.p, contrato: 'intermitente' } };
        if (x.p.id === 'helena') return { ...x, funcaoId: null, p: { ...x.p, funcao: '' } };
        if (x.p.id === 'gustavo') return { ...x, p: { ...x.p, nome: 'Helena Alves', salario: RIO.piso, piso: { centavos: RIO.piso, desde: RIO.inicio } } };
        if (x.p.id === 'fabio') return { ...x, p: { ...x.p, piso: { centavos: RIO.especial, desde: RIO.inicio } } };
        return x;
      }),
      { pedem: [] },
    );
    const de = (funcao: string) => t.filter((l) => l.funcao === funcao).map((l) => [l.lojas, l.quem, l.situacao.texto, l.nota, l.notas]);
    expect(de('Garçonete')).toEqual([[null, 'Elisa', 'Conferido', 'Ou R$ 1.733,45, no piso especial', ['A contabilidade disse que o salário de Elisa está certo']]]);
    expect(de('Atendente')).toEqual([[null, 'Helena Alves', 'No piso ou acima', null, []]]);
    expect(de('Sem função no cadastro')).toEqual([[null, 'Helena Castro', 'Sem o piso para comparar', 'Diga a função em Cadastros › Colaboradores', []]]);
    expect(de('Garçom')).toEqual([
      ['Loja Norte', 'Fábio', 'Acima do piso', 'É o piso especial', []], ['Loja Centro', 'Otávio', 'Acima do piso', 'Ou R$ 1.733,45, no piso especial', []],
    ]);
  });
});

it('o formulário traz todos os campos da convenção, em três grupos, cada um uma vez', () => {
  const grupos = gruposDoFormulario();
  expect(grupos.map((g) => [g.titulo, g.campos.map((c) => c.rotulo)])).toEqual([
    ['A convenção', ['Vigência e data-base', 'Último reajuste', 'Multa por descumprir']],
    ['Os pisos', ['Pisos']],
    ['O que mais ela manda', expect.arrayContaining(['Gorjeta', 'Atestado que vale', 'Homologação da saída no sindicato', 'Cadastro no sindicato', 'Quebra de material', 'Contribuição', 'Seguro de vida'])],
  ]);
  const chaves = grupos.flatMap((g) => g.campos.map((c) => c.chave));
  expect(new Set(chaves).size).toBe(chaves.length);
});
