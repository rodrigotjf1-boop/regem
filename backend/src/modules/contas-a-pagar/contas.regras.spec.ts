import {
  acharNoExtrato,
  casaComABusca,
  CATEGORIA_NO_TITULO,
  categoriaDe,
  CATEGORIAS,
  chipsDaConta,
  contaQueNaoChegou,
  contarContas,
  diaAprendido,
  diaNoMes,
  ehCategoria,
  filtrarContas,
  fraseDoPrimeiro,
  GRUPOS_DA_CATEGORIA,
  identidadeDaCobranca,
  oQuePagaPrimeiro,
  ordenarContas,
  quandoVence,
  situacaoDaConta,
  soDoPresidente,
  tipoPeloSegmento,
  todoMesDaConta,
  type ContaDaLista,
} from './contas.regras';

const HOJE = '2026-12-22';
let n = 0;
const conta = (o: Partial<ContaDaLista> = {}): ContaDaLista => ({
  id: `c${String(++n).padStart(3, '0')}`, situacao: 'lancada', quem: 'Distribuidora Boa Vista', descricao: 'Bebidas da semana', lojaId: 'centro', loja: 'Loja Centro', valorCentavos: 100_00, vencimento: '2027-01-10',
  pagaEm: null, categoria: 'fornecedor', origem: 'foto', avisoDeCorte: false, corteAPartirDe: null, corta: false, fornecedorNovo: false, achadaNoExtrato: false, semComprovante: false, suspeitas: [], cnpjs: ['12345678000195'], ...o,
});

describe('a situação da conta', () => {
  it('a aberta muda com o vencimento: vencida, vence logo (até 7 dias) e lançada', () => {
    expect(situacaoDaConta('aberta', '2026-12-21', HOJE)).toBe('vencida');
    expect(situacaoDaConta('aberta', '2026-12-22', HOJE)).toBe('vencelogo');
    expect(situacaoDaConta('aberta', '2026-12-29', HOJE)).toBe('vencelogo');
    expect(situacaoDaConta('aberta', '2026-12-30', HOJE)).toBe('lancada');
    expect(situacaoDaConta('aberta', null, HOJE)).toBe('lancada');
  });

  it('a segurada, a que falta conferir, a que espera a prova e a paga não mudam com o vencimento', () => {
    expect(situacaoDaConta('segurada', '2026-01-01', HOJE)).toBe('segurada');
    expect(situacaoDaConta('conferir', '2026-01-01', HOJE)).toBe('conferir');
    expect(situacaoDaConta('esperando', '2026-12-01', HOJE)).toBe('comprovante');
    expect(situacaoDaConta('paga', '2026-12-01', HOJE)).toBe('paga');
  });

  it('o quando, por extenso', () => {
    expect(quandoVence(HOJE, HOJE)).toBe('hoje');
    expect(quandoVence('2026-12-23', HOJE)).toBe('em 1 dia');
    expect(quandoVence('2026-12-07', HOJE)).toBe('há 15 dias');
  });
});

describe('a categoria escrita à mão entra no grupo dela', () => {
  it.each([
    ['fornecedor', 'fornecedor'], ['Energia elétrica', 'luz'], ['LUZ', 'luz'], ['Água e esgoto', 'agua'], ['Gás de cozinha', 'gas'], ['internet', 'internet'], ['Aluguel', 'aluguel'], ['condomínio', 'aluguel'],
    ['Seguro da loja', 'seguro'], ['IPTU 2027', 'taxa'], ['impostos', 'taxa'], ['marketing', 'outra'], ['', 'outra'], [null, 'outra'], ['gasolina', 'outra'], ['segurança', 'outra'],
    ['imposto da empresa', 'imposto'], ['Imposto da Empresa', 'imposto'], ['imposto da empresa de fora', 'taxa'],
  ])('%s → %s', (texto, cat) => expect(categoriaDe(texto as any)).toBe(cat));

  it('aluguel e seguro são só do presidente', () => {
    expect(['aluguel', 'seguro', 'luz', 'fornecedor'].map((c) => soDoPresidente(c as any))).toEqual([true, true, false, false]);
  });

  it('o imposto da empresa é só do presidente, ninguém o escolhe na tela, e o que se grava na conta volta a ser ele', () => {
    expect(soDoPresidente('imposto')).toBe(true);
    expect(soDoPresidente('taxa')).toBe(false);
    expect([ehCategoria('imposto'), ehCategoria('taxa'), (CATEGORIAS as readonly string[]).includes('imposto')]).toEqual([false, true, false]);
    expect(categoriaDe(CATEGORIA_NO_TITULO.imposto)).toBe('imposto');
    expect(GRUPOS_DA_CATEGORIA.taxa).toEqual(['taxa', 'imposto']);
  });
});

describe('a lista', () => {
  it('ordena pela situação e, dentro dela, pelo vencimento; sem vencimento fica no fim', () => {
    const L = ordenarContas([
      conta({ id: 'paga', situacao: 'paga', vencimento: '2026-12-01' }), conta({ id: 'lanc-sem', vencimento: null }), conta({ id: 'lanc', vencimento: '2027-01-10' }),
      conta({ id: 'compr', situacao: 'comprovante' }), conta({ id: 'logo', situacao: 'vencelogo' }), conta({ id: 'venc-2', situacao: 'vencida', vencimento: '2026-12-20' }),
      conta({ id: 'venc-1', situacao: 'vencida', vencimento: '2026-12-01' }), conta({ id: 'conf', situacao: 'conferir' }), conta({ id: 'seg', situacao: 'segurada' }),
    ]);
    expect(L.map((c) => c.id)).toEqual(['seg', 'conf', 'venc-1', 'venc-2', 'logo', 'compr', 'lanc', 'lanc-sem', 'paga']);
  });

  it('as contagens seguem a busca e a categoria, nunca o filtro de situação', () => {
    const L = [conta({ situacao: 'segurada' }), conta({ situacao: 'vencida', categoria: 'luz', quem: 'Energia Alfa' }), conta({ situacao: 'paga' })];
    expect(contarContas(L)).toEqual({ todas: 3, segurada: 1, conferir: 0, vencida: 1, vencelogo: 0, comprovante: 0, lancada: 0, paga: 1 });
    const doGrupo = filtrarContas(L, { categoria: 'consumo' }, true);
    expect(contarContas(doGrupo)).toMatchObject({ todas: 1, vencida: 1 });
    expect(filtrarContas(L, { situacao: 'paga' }, true)).toHaveLength(1);
    expect(filtrarContas(L, { situacao: 'todas' }, true)).toHaveLength(3);
  });

  it('a busca acha pelo nome sem acento, pela loja, pelo CNPJ com ou sem ponto e pelo valor', () => {
    const c = conta({ quem: 'Frigorífico Boa Carne', valorCentavos: 4_812_40 });
    for (const b of ['frigorifico', 'BOA CARNE', 'bebidas', 'loja centro', '12.345.678', '12345678000195', '4812,40', 'R$ 4.812,40', '']) expect([b, casaComABusca(c, b, true)]).toEqual([b, true]);
    for (const b of ['hortifruti', '99.999', '7777']) expect([b, casaComABusca(c, b, true)]).toEqual([b, false]);
  });

  it('quem não vê valores não descobre o valor pela busca', () => {
    const c = conta({ valorCentavos: 4_812_40 });
    expect(casaComABusca(c, '4812', false)).toBe(false);
    expect(casaComABusca(c, '4.812,40', false)).toBe(false);
  });

  it('as marcas: o aviso de corte vence o "corta a loja", e nada disso aparece na paga', () => {
    const nomes = (o: Partial<ContaDaLista>) => chipsDaConta(conta(o)).map((x) => x.nome);
    expect(nomes({ situacao: 'vencida', corta: true, avisoDeCorte: true })).toEqual(['Aviso de corte']);
    expect(nomes({ situacao: 'vencida', corta: true })).toEqual(['Corta a loja']);
    expect(nomes({ situacao: 'segurada', corta: true })).toEqual([]);
    expect(nomes({ situacao: 'paga', corta: true, avisoDeCorte: true })).toEqual([]);
    expect(nomes({ situacao: 'conferir', fornecedorNovo: true })).toEqual(['Fornecedor novo']);
    expect(nomes({ situacao: 'comprovante', achadaNoExtrato: true })).toEqual(['Achado no extrato']);
    expect(nomes({ situacao: 'vencida', achadaNoExtrato: true })).toEqual([]);
    expect(nomes({ situacao: 'paga', semComprovante: true })).toEqual(['Sem o comprovante']);
  });
});

describe('"O que paga primeiro"', () => {
  const L = [
    conta({ id: 'fornecedor', situacao: 'vencelogo', vencimento: '2026-12-23', valorCentavos: 100_00 }),
    conta({ id: 'luz', situacao: 'vencida', vencimento: '2026-12-07', corta: true, avisoDeCorte: true, corteAPartirDe: '2027-01-04', valorCentavos: 1_184_37 }),
    conta({ id: 'agua', situacao: 'vencelogo', vencimento: '2026-12-26', corta: true, valorCentavos: 386_90 }),
    conta({ id: 'gas', situacao: 'conferir', vencimento: '2026-12-28', corta: true, valorCentavos: 412_80 }),
    conta({ id: 'conferir', situacao: 'conferir', vencimento: '2026-12-28', valorCentavos: 251_11 }),
    conta({ id: 'longe', situacao: 'conferir', vencimento: '2027-01-04' }),
    conta({ id: 'segurada', situacao: 'segurada', vencimento: '2026-12-22' }),
    conta({ id: 'esperando', situacao: 'comprovante', vencimento: '2026-12-21' }),
    conta({ id: 'sem-data', situacao: 'conferir', vencimento: null }),
  ];

  it('o aviso de corte, depois o que corta a loja, depois a data — e a segurada nunca entra', () => {
    const p = oQuePagaPrimeiro(L, HOJE);
    expect(p.contas.map((c) => c.id)).toEqual(['luz', 'agua', 'gas', 'fornecedor', 'conferir']);
    expect(p.contas.map((c) => c.porque)).toEqual([
      'Aviso de corte: corte possível a partir de 04/01/2027', 'Corta a loja · vence em 4 dias', 'Corta a loja · vence em 6 dias', 'Vence em 1 dia', 'A conferir · vence em 6 dias',
    ]);
    expect(p.somaCentavos).toBe(100_00 + 1_184_37 + 386_90 + 412_80 + 251_11);
  });

  it('a frase do alto, com e sem os valores', () => {
    const p = oQuePagaPrimeiro(L, HOJE);
    expect(fraseDoPrimeiro(p, true)).toBe('Até 29/12/2026, 5 contas somam R$ 2.335,18. Se não der para todas, primeiro o que corta a loja.');
    expect(fraseDoPrimeiro(p, false)).toBe('Até 29/12/2026, 5 contas pedem pagamento. Se não der para todas, primeiro o que corta a loja.');
    expect(fraseDoPrimeiro(oQuePagaPrimeiro([], HOJE), true)).toBe('Nada vence nos próximos 7 dias.');
    expect(fraseDoPrimeiro(oQuePagaPrimeiro([L[0]], HOJE), true)).toContain('1 conta soma R$ 100,00.');
  });
});

describe('as contas de todo mês (CB-8)', () => {
  const chegadas = ['2026-11-12', '2026-10-10', '2026-09-08'];

  it('aprende o dia: o mais tarde das últimas chegadas, uma por mês, com pelo menos dois meses', () => {
    expect(diaAprendido(chegadas)).toBe(12);
    expect(diaAprendido(['2026-11-12'])).toBeNull();
    expect(diaAprendido(['2026-11-12', '2026-11-20'])).toBeNull();
    // Só as 6 mais novas: o dia 30 de um ano atrás não atrasa o aviso.
    expect(diaAprendido(['2026-11-05', '2026-10-05', '2026-09-05', '2026-08-05', '2026-07-05', '2026-06-05', '2025-12-30'])).toBe(5);
  });

  const falta = (o: Partial<Parameters<typeof contaQueNaoChegou>[0]> = {}) => contaQueNaoChegou({ dia: null, desde: '2026-01-01', chegadas, hoje: HOJE, ...o });

  it('o exemplo do protótipo: costuma chegar até o dia 12, já são 10 dias', () => {
    expect(falta()).toEqual({ ate: 12, esperada: '2026-12-12', dias: 10 });
  });

  it('só aparece 3 dias depois do dia de sempre, e some quando ela chega', () => {
    expect(falta({ hoje: '2026-12-14' })).toBeNull();
    expect(falta({ hoje: '2026-12-15' })).toMatchObject({ dias: 3 });
    expect(falta({ chegadas: ['2026-12-20', ...chegadas] })).toBeNull();
    // Chegou adiantada: vale para este mês.
    expect(falta({ chegadas: ['2026-12-02', ...chegadas] })).toBeNull();
  });

  it('a que chega no fim do mês atrasa no mês seguinte, e o mês curto fica no último dia', () => {
    const fim = ['2026-11-30', '2026-10-30'];
    expect(falta({ chegadas: fim, hoje: '2027-01-01' })).toBeNull();
    expect(falta({ chegadas: fim, hoje: '2027-01-02' })).toEqual({ ate: 30, esperada: '2026-12-30', dias: 3 });
    expect(diaNoMes('2027-02', 31)).toBe('2027-02-28');
    expect(diaNoMes('2028-02', 31)).toBe('2028-02-29');
  });

  it('o dia dito pela pessoa vale sem nenhuma chegada, mas nunca cobra o mês de antes de ela incluir', () => {
    expect(falta({ dia: 10, chegadas: [] })).toMatchObject({ ate: 10, dias: 12 });
    expect(falta({ dia: 10, chegadas: [], desde: '2026-12-15' })).toBeNull();
    expect(falta({ chegadas: [] })).toBeNull();
  });

  it('que conta de todo mês é esta conta: pelo elo, pelo nome escrito ou pela categoria, sempre da mesma loja', () => {
    const contas = [
      { id: 'luz', unidadeId: 'centro', tipo: 'luz' as const, nome: 'Luz' }, { id: 'luz-n', unidadeId: 'norte', tipo: 'luz' as const, nome: 'Luz' },
      { id: 'seg', unidadeId: 'centro', tipo: 'outra' as const, nome: 'Seguro da loja' },
    ];
    const acha = (o: any) => todoMesDaConta({ lojaId: 'centro', categoria: 'outra', textos: [], ...o }, contas)?.id ?? null;
    expect(acha({ categoria: 'luz' })).toBe('luz');
    expect(acha({ categoria: 'luz', lojaId: 'norte' })).toBe('luz-n');
    expect(acha({ categoria: 'seguro', textos: ['SEGURO DA LOJA, parcela 7 de 10'] })).toBe('seg');
    expect(acha({ categoria: 'gas' })).toBeNull();
    expect(acha({ todoMesId: 'luz-n' })).toBe('luz-n');
  });

  it('o segmento do código diz qual é; energia e gás pedem o nome', () => {
    expect(tipoPeloSegmento(2, [])).toBe('agua');
    expect(tipoPeloSegmento(4, [])).toBe('internet');
    expect(tipoPeloSegmento(3, ['Energia Alfa'])).toBe('luz');
    expect(tipoPeloSegmento(3, ['Gás Natural Beta'])).toBe('gas');
    expect(tipoPeloSegmento(3, ['Alfa'])).toBeNull();
    expect(tipoPeloSegmento(1, ['Energia'])).toBeNull();
  });
});

describe('o pagamento no extrato (CB-5)', () => {
  const c = (id: string, o: any = {}) => ({ id, lojaId: 'centro', centavos: 2_140_00, de: '2026-12-12', ate: '2026-12-31', perto: '2026-12-21', nomes: ['Distribuidora Boa Vista'], ...o });
  const l = (id: string, o: any = {}) => ({ id, lojaId: 'centro', centavos: 2_140_00, data: '2026-12-21', descricao: 'PAGTO BOLETO · DIST BOA VISTA', ...o });
  const pares = (contas: any[], linhas: any[]) => [...acharNoExtrato(contas, linhas)].map(([k, v]) => [k, v.id]).sort();

  it('casa pela loja, pelo valor exato e pelo dia', () => {
    expect(pares([c('a')], [l('x')])).toEqual([['a', 'x']]);
    expect(pares([c('a')], [l('x', { centavos: 2_140_01 })])).toEqual([]);
    expect(pares([c('a')], [l('x', { lojaId: 'norte' })])).toEqual([]);
    expect(pares([c('a')], [l('x', { data: '2026-12-11' }), l('y', { data: '2027-01-01' })])).toEqual([]);
  });

  it('com duas linhas do mesmo valor, a do nome de quem recebe vence a do dia mais perto', () => {
    expect(pares([c('a')], [l('perto', { descricao: 'PAGTO BOLETO' }), l('nome', { data: '2026-12-15' })])).toEqual([['a', 'nome']]);
    expect(pares([c('a')], [l('longe', { descricao: 'PAGTO', data: '2026-12-15' }), l('perto', { descricao: 'PAGTO', data: '2026-12-22' })])).toEqual([['a', 'perto']]);
  });

  it('cada linha fecha uma conta só', () => {
    expect(pares([c('a'), c('b')], [l('x')])).toEqual([['a', 'x']]);
    expect(pares([c('a'), c('b')], [l('x'), l('y', { data: '2026-12-22' })])).toEqual([['a', 'x'], ['b', 'y']]);
  });
});

describe('a mesma cobrança por dois caminhos', () => {
  const cod = '2'.repeat(44);
  it('o código de barras manda; sem ele, o Pix de cobrança; a chave impressa na parede não identifica nada', () => {
    expect(identidadeDaCobranca({ codigoDeBarras: cod, pix: { url: 'pix.example/1' } })).toBe(`cod:${cod}`);
    const a = identidadeDaCobranca({ pix: { url: 'PIX.example/qr/1' } });
    expect(a).toMatch(/^pix:[0-9a-f]{64}$/);
    expect(identidadeDaCobranca({ pix: { url: 'pix.example/qr/1' } })).toBe(a);
    expect(identidadeDaCobranca({ pix: { chave: 'a@b.example', txid: 'T1', valorCentavos: 100 } })).not.toBe(identidadeDaCobranca({ pix: { chave: 'a@b.example', txid: 'T1', valorCentavos: 200 } }));
    expect(identidadeDaCobranca({ pix: { chave: 'a@b.example' } })).toBeNull();
    expect(identidadeDaCobranca({})).toBeNull();
  });

  it('a chave Pix não aparece na identidade', () => {
    expect(identidadeDaCobranca({ pix: { chave: 'financeiro@loja.example', txid: 'T1' } })).not.toContain('financeiro');
  });
});
