import { TIPOS_DE_PAPEL, TIPOS_DO_LEITOR, ehTipoDoLeitor, tipoDePapel } from '../vencimentos.regras';
import { AJUSTES_PADRAO, FAMILIAS, TIPOS_COM_FICHA, aceitaAditivo, cercaDe, consumoDoTipo, familiaDoTipo, leitorLigado, paginasEscolhidas, precoDaLeitura } from './leitor.regras';

// As regras do leitor inteiro: a variável que o liga, a família de cada papel, o preço mostrado antes e as páginas escolhidas.

describe('desligado de fábrica', () => {
  const antes = process.env.LEITOR_DE_PAPEIS;
  afterAll(() => {
    if (antes === undefined) delete process.env.LEITOR_DE_PAPEIS;
    else process.env.LEITOR_DE_PAPEIS = antes;
  });
  it('só "1" liga, e a mudança vale na chamada seguinte', () => {
    delete process.env.LEITOR_DE_PAPEIS;
    expect(leitorLigado()).toBe(false);
    for (const [valor, ligado] of [['', false], ['0', false], ['true', false], ['sim', false], ['1', true], [' 1 ', true]] as const) {
      process.env.LEITOR_DE_PAPEIS = valor;
      expect([valor, leitorLigado()]).toEqual([valor, ligado]);
    }
  });
});

describe('a família de cada papel', () => {
  it('todo tipo com ficha existe na lista de papéis, e os do leitor não entram na lista de antes', () => {
    for (const t of TIPOS_COM_FICHA) expect([t, !!tipoDePapel(t)]).toEqual([t, true]);
    const deAntes = TIPOS_DE_PAPEL.map((t) => t.tipo);
    for (const t of TIPOS_DO_LEITOR) {
      expect(deAntes).not.toContain(t.tipo);
      expect([t.tipo, ehTipoDoLeitor(t.tipo), !!familiaDoTipo(t.tipo)]).toEqual([t.tipo, true, true]);
    }
    expect(new Set(TIPOS_COM_FICHA.map(familiaDoTipo))).toEqual(new Set(FAMILIAS));
  });

  it('o que não tem ficha, e o que nem é tipo, não tem família', () => {
    for (const t of ['alvara', 'avcb', 'saude', 'socio', 'outro', '', null, undefined, 7, 'constructor', '__proto__']) expect(familiaDoTipo(t)).toBeNull();
    expect([consumoDoTipo('conta_luz'), consumoDoTipo('conta_agua'), consumoDoTipo('conta_gas'), consumoDoTipo('aluguel'), consumoDoTipo('toString')]).toEqual(['luz', 'agua', 'gas', null, null]);
  });

  it('só o contrato do aluguel, o seguro e a convenção mudam por aditivo', () => {
    expect(TIPOS_COM_FICHA.filter(aceitaAditivo)).toEqual(['aluguel', 'seguro', 'convencao']);
    for (const t of ['alvara', 'outro', '', null, undefined, 'toString']) expect(aceitaAditivo(t)).toBe(false);
  });
});

describe('o preço antes (LD-10)', () => {
  it('sobe com as páginas e aparece como estimativa', () => {
    expect([1, 10, 14, 18, 62].map((n) => cercaDe(precoDaLeitura(n)))).toEqual(['cerca de 40 centavos', 'cerca de 90 centavos', 'cerca de R$ 1,10', 'cerca de R$ 1,20', 'cerca de R$ 3,20']);
    const precos = [1, 2, 3, 10, 11, 50, 100].map(precoDaLeitura);
    expect([...precos].sort((a, b) => a - b)).toEqual(precos);
    expect(precoDaLeitura(0)).toBe(precoDaLeitura(1));
    expect(cercaDe(3)).toBe('cerca de 10 centavos');
  });

  it('os ajustes de fábrica são os recomendados do protótipo', () => {
    expect(AJUSTES_PADRAO).toEqual({ lerInteiro: true, precoAcima: 10, avisoAluguelMeses: 18, avisoSeguroDias: 60, consumoAcima: 15, gerenteManda: true });
  });
});

describe('as páginas que a pessoa escolheu', () => {
  it('aceita página, faixa e lista, em ordem e sem repetir', () => {
    expect(paginasEscolhidas('1-3, 7', 62)).toEqual([1, 2, 3, 7]);
    expect(paginasEscolhidas('7; 2 - 4, 3', 62)).toEqual([2, 3, 4, 7]);
    expect(paginasEscolhidas('62', 62)).toEqual([62]);
  });

  it('recusa o que não dá para entender e a página que o arquivo não tem', () => {
    for (const v of ['', ' , ', '0', '3-1', '63', '1-63', '1-', 'todas', '1 2', '1.5', '-3', null, undefined, 5, ['1'], '1'.repeat(401)]) expect([v, paginasEscolhidas(v, 62)]).toEqual([v, null]);
  });
});
