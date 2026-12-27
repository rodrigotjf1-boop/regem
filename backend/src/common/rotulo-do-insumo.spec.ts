import type { MarcacaoDeAlergenos } from './alergenos';
import { marcacaoComRotuloTrocado, oQueTrocou, type RetratoDoRotulo, retratoAoGravar, retratoGravado, textoDaTroca, trocaDoInsumo } from './rotulo-do-insumo';

// O RETRATO DO RÓTULO CONFERIDO (mig 628): quando ele nasce, quando se renova e quando a troca de marca ou de fornecedor pede outro.

const m = (contem: string[] = [], extra: Partial<MarcacaoDeAlergenos> = {}): MarcacaoDeAlergenos => ({ conferido: true, contem, podeConter: [], gluten: null, lactose: null, ...extra });
const EM = '2027-01-08T15:00:00.000Z';
const quem = { em: EM, por: 'p1', porNome: 'Marina' };
const retrato = (extra: Partial<RetratoDoRotulo> = {}): RetratoDoRotulo => ({ marcas: ['Panco'], fornecedores: ['f1'], em: '2026-12-01T12:00:00.000Z', por: 'p0', porNome: 'Rafael', mudou: null, ...extra });
const gravar = (o: {
  antes?: Partial<Parameters<typeof retratoAoGravar>[0]['antes']>;
  depois?: Partial<Parameters<typeof retratoAoGravar>[0]['depois']>;
  conferiu?: boolean;
  vistas?: string[];
}) =>
  retratoAoGravar({
    antes: { marcacao: m(['Trigo']), alcool: null, retrato: retrato(), marcas: ['Panco'], fornecedores: ['f1'], ...o.antes },
    depois: { marcacao: m(['Trigo']), alcool: null, marcas: ['Panco'], fornecedores: ['f1'], ...o.depois },
    conferiu: o.conferiu ?? false,
    vistas: o.vistas,
    ...quem,
  });

describe('quando o retrato nasce e se renova', () => {
  it('a primeira conferência guarda as marcas, os fornecedores, quando e quem', () => {
    const novo = { marcas: ['Panco'], fornecedores: ['f1'], em: EM, por: 'p1', porNome: 'Marina', mudou: null };
    expect(gravar({ antes: { marcacao: null, retrato: null } })).toEqual(novo);
    expect(gravar({ antes: { marcacao: m(['Trigo'], { conferido: false }), retrato: null } })).toEqual(novo);
  });

  it('salvar o insumo sem mexer na marcação NÃO renova (a tela manda a marcação inteira em todo salvar)', () => {
    expect(gravar({})).toBeUndefined();
    expect(gravar({ antes: { retrato: retrato({ mudou: { oQue: 'marca', em: EM } }) }, depois: { marcas: ['Panco', 'Wickbold'] } })).toBeUndefined();
  });

  it('mudar o conteúdo da marcação já conferida renova; dizer "conferi com o rótulo novo" também', () => {
    expect(gravar({ depois: { marcacao: m(['Trigo', 'Leite']) } })).toMatchObject({ em: EM, porNome: 'Marina', mudou: null });
    expect(gravar({ antes: { retrato: retrato({ mudou: { oQue: 'marca', em: EM } }) }, depois: { marcas: ['Wickbold'] }, conferiu: true })).toEqual({
      marcas: ['Wickbold'],
      fornecedores: ['f1'],
      em: EM,
      por: 'p1',
      porNome: 'Marina',
      mudou: null,
    });
  });

  it('a conferência é das marcas que a tela mostrava: a que entrou no meio fica de fora, e continua pedindo outra', () => {
    const duas = { marcas: ['Panco', 'Wickbold'] };
    const conferido = gravar({ antes: duas, depois: duas, conferiu: true, vistas: [' PANCO', 'A que saiu'] })!;
    expect(conferido).toEqual(retrato({ ...quem, marcas: ['Panco'] }));
    expect(trocaDoInsumo({ marcacao: m(['Trigo']), alcool: null, rotulo: conferido, marcas: duas.marcas, fornecedorId: 'f1' })).toEqual({ oQue: 'marca', em: null });
    expect(gravar({ antes: duas, depois: duas, conferiu: true, vistas: duas.marcas })!.marcas).toEqual(duas.marcas);
    expect(gravar({ antes: duas, depois: duas, conferiu: true })!.marcas).toEqual(duas.marcas);
    // Sem conferência nova, o que a tela mostrava não mexe no retrato que existe.
    expect(gravar({ vistas: [] })).toBeUndefined();
  });

  it('desmarcar o "conferi" apaga o retrato; quem nunca conferiu segue sem nada', () => {
    expect(gravar({ depois: { marcacao: m(['Trigo'], { conferido: false }) } })).toBeNull();
    expect(gravar({ depois: { marcacao: null } })).toBeNull();
    expect(gravar({ antes: { marcacao: null, retrato: null }, depois: { marcacao: null, marcas: ['Outra'] } })).toBeUndefined();
  });
});

describe('a troca', () => {
  it('marca que entra, e fornecedor que entra, marcam a troca com o dia; tirar não marca', () => {
    expect(gravar({ depois: { marcas: ['Panco', 'Wickbold'] } })).toEqual(retrato({ mudou: { oQue: 'marca', em: EM } }));
    expect(gravar({ depois: { fornecedores: ['f1', 'f2'] } })).toEqual(retrato({ mudou: { oQue: 'fornecedor', em: EM } }));
    expect(gravar({ antes: { retrato: retrato({ marcas: ['Panco', 'Wickbold'] }) }, depois: { marcas: ['Panco'] } })).toBeUndefined();
    expect(gravar({ depois: { marcas: [], fornecedores: [] } })).toBeUndefined();
  });

  it('a mesma marca escrita de outro jeito não é troca', () => {
    expect(oQueTrocou({ marcas: ['Pão & Cia'], fornecedores: ['ABC'] }, { marcas: ['PAO CIA ', ' pão  & cia'], fornecedores: ['abc'] })).toBeNull();
  });

  it('a marca que entrou por engano e saiu volta ao que foi conferido', () => {
    expect(gravar({ antes: { retrato: retrato({ mudou: { oQue: 'marca', em: EM } }), marcas: ['Panco', 'X'] }, depois: { marcas: ['Panco'] } })).toEqual(retrato());
  });

  it('trocou de fornecedor e depois de marca: a de marca vence, com o dia dela', () => {
    expect(gravar({ antes: { retrato: retrato({ mudou: { oQue: 'fornecedor', em: '2027-01-02T00:00:00.000Z' } }) }, depois: { marcas: ['Outra'], fornecedores: ['f2'] } })).toEqual(
      retrato({ mudou: { oQue: 'marca', em: EM } }),
    );
  });

  it('o insumo conferido antes do retrato existir: nada muda até a troca, comparada com o que ele tinha', () => {
    expect(gravar({ antes: { retrato: null } })).toBeUndefined();
    expect(gravar({ antes: { retrato: null }, depois: { marcas: ['Wickbold'] } })).toEqual({
      marcas: ['Panco'],
      fornecedores: ['f1'],
      em: null,
      por: null,
      porNome: null,
      mudou: { oQue: 'marca', em: EM },
    });
  });
});

describe('o "não contém álcool" também é do rótulo', () => {
  const nada = { marcacao: null, retrato: null } as const;
  const soOAlcool = { marcacao: null, alcool: 'nao' } as const;

  it('respondido sozinho, sem os alérgenos, guarda o retrato; e a troca de marca o põe em dúvida', () => {
    const novo = { marcas: ['Panco'], fornecedores: ['f1'], em: EM, por: 'p1', porNome: 'Marina', mudou: null };
    expect(gravar({ antes: nada, depois: soOAlcool })).toEqual(novo);
    expect(gravar({ antes: { ...soOAlcool, retrato: retrato() }, depois: { ...soOAlcool, marcas: ['Outra'] } })).toEqual(retrato({ mudou: { oQue: 'marca', em: EM } }));
    expect(trocaDoInsumo({ ...soOAlcool, rotulo: retrato(), marcas: ['Outra'], fornecedorId: 'f1' })).toEqual({ oQue: 'marca', em: null });
  });

  it('o "contém álcool" não pede retrato: ele continua valendo com qualquer rótulo', () => {
    expect(gravar({ antes: nada, depois: { marcacao: null, alcool: 'sim' } })).toBeUndefined();
    expect(gravar({ antes: { ...soOAlcool, retrato: retrato() }, depois: { marcacao: null, alcool: 'sim' } })).toBeNull();
    expect(trocaDoInsumo({ marcacao: null, alcool: 'sim', rotulo: retrato(), marcas: ['Outra'], fornecedorId: 'f1' })).toBeNull();
  });

  it('responder só do álcool não renova a conferência dos alérgenos com o rótulo trocado; conferir os alérgenos renova', () => {
    const trocado = retrato({ mudou: { oQue: 'marca', em: EM } });
    expect(gravar({ antes: { retrato: trocado, marcas: ['Outra'] }, depois: { alcool: 'nao', marcas: ['Outra'] } })).toBeUndefined();
    expect(gravar({ antes: { ...soOAlcool, retrato: trocado }, depois: { alcool: 'nao' } })).toMatchObject({ em: EM, mudou: null });
  });

  it('tirar a conferência dos alérgenos e manter o "não contém álcool" mantém o retrato', () => {
    expect(gravar({ antes: { alcool: 'nao' }, depois: soOAlcool })).toBeUndefined();
  });
});

describe('a leitura', () => {
  const insumo = (o: Partial<Parameters<typeof trocaDoInsumo>[0]> = {}) => trocaDoInsumo({ marcacao: m(['Trigo']), alcool: null, rotulo: retrato(), marcas: ['Panco'], fornecedorId: 'f1', ...o });

  it('vale a troca carimbada; sem ela, a comparação pega a troca que veio por outro caminho', () => {
    expect(insumo()).toBeNull();
    expect(insumo({ rotulo: retrato({ mudou: { oQue: 'marca', em: EM } }) })).toEqual({ oQue: 'marca', em: EM });
    expect(insumo({ marcas: ['Panco', 'Wickbold'] })).toEqual({ oQue: 'marca', em: null });
    expect(insumo({ fornecedorId: 'f9' })).toEqual({ oQue: 'fornecedor', em: null });
    expect(insumo({ fornecedorId: null })).toBeNull();
  });

  it('sem conferência ou sem retrato não há o que comparar', () => {
    expect(insumo({ marcacao: null, marcas: ['Outra'] })).toBeNull();
    expect(insumo({ marcacao: m([], { conferido: false }), marcas: ['Outra'] })).toBeNull();
    expect(insumo({ rotulo: null, marcas: ['Outra'] })).toBeNull();
    expect(insumo({ rotulo: { qualquer: 1 }, marcas: ['Outra'] })).toBeNull();
  });

  it('o retrato fora da forma conta como nenhum, e os campos estranhos caem', () => {
    expect([retratoGravado('x'), retratoGravado([]), retratoGravado({ marcas: 'a', fornecedores: [] })]).toEqual([null, null, null]);
    expect(retratoGravado({ marcas: ['A', 3, ''], fornecedores: [null, 'f'], em: 'ontem', por: 7, porNome: ' Ana ', mudou: { oQue: 'preco', em: EM } })).toEqual({
      marcas: ['A'],
      fornecedores: ['f'],
      em: null,
      por: null,
      porNome: 'Ana',
      mudou: null,
    });
  });

  it('com a troca, só o "não" cai; e a frase', () => {
    expect(marcacaoComRotuloTrocado(m(['Trigo'], { gluten: 'sim', lactose: 'nao', podeConter: ['Soja'] }))).toEqual(m(['Trigo'], { conferido: false, gluten: 'sim', lactose: null, podeConter: ['Soja'] }));
    const dia = (iso: string) => iso.slice(0, 10);
    expect(textoDaTroca('Pão brioche', { oQue: 'marca', em: EM }, dia)).toBe('Pão brioche trocou de marca em 08/01');
    expect(textoDaTroca('Cheddar', { oQue: 'fornecedor', em: null }, dia)).toBe('Cheddar trocou de fornecedor');
  });
});
