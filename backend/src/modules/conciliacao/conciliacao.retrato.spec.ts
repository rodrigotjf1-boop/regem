import { AJUSTES_DE_FABRICA } from './conciliacao.fontes';
import { avaliar, type AjusteDePe, type Linha, type MarcaDaPessoa, type Recebivel, type Trecho } from './conciliacao.regras';
import { aceitosEm, mesesOlhados, montarRetrato, oQueAvisar, type Lido } from './conciliacao.retrato';
import { CASOS, CENTRO, CONTEXTO, NORTE } from './conciliacao.teste-spec';

// O que uma empresa leva aos avisos do Mister, sem o banco: os 16 recebíveis do protótipo, na quarta, 23/12/2026.

const SUL = 'aaaaaaaa-0000-4000-8000-000000000003';
const linha = (id: string, x: Partial<Recebivel> = {}, ajustes: AjusteDePe[] = []): Linha => avaliar({ ...CASOS.find((c) => c.id === id)!.r, ...x }, ajustes, CONTEXTO);
const marca = (tipo: MarcaDaPessoa['tipo']): MarcaDaPessoa => ({ tipo, em: '2026-12-22', por: null });
const ate = (dia: string): Trecho[] => [{ de: '2026-11-01', ate: dia }];

const lido = (x: Partial<Lido> = {}): Lido => ({
  tenantId: 't',
  hoje: '2026-12-23',
  ajustes: AJUSTES_DE_FABRICA,
  lojas: [
    { id: CENTRO, nome: 'Loja Centro', ativa: true },
    { id: NORTE, nome: 'Loja Norte', ativa: true },
    { id: SUL, nome: 'Loja Sul', ativa: false },
  ],
  trechos: new Map([[CENTRO, ate('2026-12-22')], [NORTE, ate('2026-12-15')], [SUL, ate('2026-12-22')]]),
  contas: [
    { unidadeId: CENTRO, loja: 'Loja Centro', final: '4821', ate: '2026-12-22', importadoEm: null },
    { unidadeId: CENTRO, loja: 'Loja Centro', final: '9930', ate: null, importadoEm: null },
    { unidadeId: NORTE, loja: 'Loja Norte', final: '7730', ate: '2026-12-15', importadoEm: null },
  ],
  abertos: [],
  ...x,
});

it('olha o mês de hoje e os três de antes, também na virada do ano', () => {
  expect(mesesOlhados('2026-12-23')).toEqual(['2026-09', '2026-10', '2026-11', '2026-12']);
  expect(mesesOlhados('2027-01-02')).toEqual(['2026-10', '2026-11', '2026-12', '2027-01']);
});

describe('o que vira aviso', () => {
  it('dos 16 do protótipo, só o retido, o que não caiu, o devolvido por golpe e a taxa acima, com o valor de cada um', () => {
    expect(Object.fromEntries(CASOS.map((c) => [c.id, oQueAvisar(linha(c.id))]).filter(([, a]) => a))).toEqual({
      if09ln: { assunto: 'retido', centavos: 235_696 },
      n99ln09: { assunto: 'nao_caiu', centavos: 120_689 },
      maqcr: { assunto: 'taxa', centavos: 5_520 },
      med1187: { assunto: 'golpe', centavos: 8_650 },
    });
  });

  it.each<[string, MarcaDaPessoa['tipo']]>([
    ['if09ln', 'nao_reconheco'],
    ['n99ln09', 'perguntei'],
    ['maqcr', 'perguntei'],
    ['med1187', 'contestei'],
  ])('%s: com a resposta da pessoa (%s), não avisa de novo', (id, tipo) => {
    expect(oQueAvisar(linha(id, { marcas: [marca(tipo)] }))).toBeNull();
    // Outra anotação não responde a esta pergunta.
    expect(oQueAvisar(linha(id, { marcas: [marca('ciente_prazo')] }))).not.toBeNull();
  });

  it('o que não caiu e a pessoa aceitou também para de avisar', () => {
    const aceito: AjusteDePe = { id: 'aj', tipo: 'nao_caiu', centavos: 120_689, motivo: 'Perdido', dia: '2026-12-20', por: null };
    expect(oQueAvisar(linha('n99ln09', {}, [aceito]))).toBeNull();
    expect(aceitosEm([linha('n99ln09', {}, [aceito]), linha('maqcr')])).toBe(1);
  });
});

describe('o retrato da empresa', () => {
  it('cada recebível uma vez só, com as contas em que se procurou e até onde vai o extrato da loja dele', () => {
    const abertos = [{ mes: '2026-11', linhas: [linha('n99ln09')] }, { mes: '2026-12', linhas: [linha('n99ln09'), linha('maqcr'), linha('n99a')] }];
    const r = montarRetrato(lido({ abertos }));
    expect(r.recebiveis.map((x) => [x.assunto, x.mes, x.linha.recebivel.chave, x.contas, x.extratoAte])).toEqual([
      ['nao_caiu', '2026-11', 'n99ln09', ['7730'], '2026-12-15'],
      ['taxa', '2026-12', 'maqcr', ['4821'], '2026-12-22'],
    ]);
  });

  it('o mês que dá para fechar: acabou, o extrato cobre e há o que fechar; o que ainda pede a pessoa sai contado', () => {
    const novembro = (linhas: Linha[], trechos = lido().trechos) => montarRetrato(lido({ trechos, abertos: [{ mes: '2026-11', linhas }] })).meses;
    const aceito: AjusteDePe = { id: 'aj', tipo: 'taxa', centavos: 5_520, motivo: 'Combinei de novo', dia: '2026-12-20', por: null };
    expect(novembro([linha('n99a'), linha('maqcr', {}, [aceito])])).toEqual([{ mes: '2026-11', pedem: 0, recebiveis: 2, deviaCentavos: 1_956_830, caiuCentavos: 1_951_310, aceitos: 1, semDado: 0 }]);
    expect(novembro([linha('n99a'), linha('maqcr')])).toMatchObject([{ pedem: 1, aceitos: 0 }]);
    // O que não deu para conferir não some: sai contado à parte.
    expect(novembro([linha('n99a'), linha('maqln'), linha('anota')])).toMatchObject([{ pedem: 0, recebiveis: 1, semDado: 2 }]);
    // Sem o extrato até o fim do mês, sem nada na conta, ou com o mês ainda correndo, não é hora de falar em fechar.
    expect(novembro([linha('n99a')], new Map([[CENTRO, ate('2026-11-20')]]))).toEqual([]);
    expect(novembro([linha('maqln')])).toEqual([]);
    expect(montarRetrato(lido({ abertos: [{ mes: '2026-12', linhas: [linha('n99a')] }] })).meses).toEqual([]);
  });

  it('o extrato das lojas ativas que já importaram algum, e quantas lojas fecham juntas', () => {
    const r = montarRetrato(lido({ trechos: new Map([[CENTRO, ate('2026-12-22')], [SUL, ate('2026-12-22')]]) }));
    expect([r.extratos, r.lojas]).toEqual([[{ unidadeId: CENTRO, loja: 'Loja Centro', ate: '2026-12-22' }], 2]);
  });
});
