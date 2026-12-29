import { casoCom, comOEstadoEm, passo, PEDIDO, relogio } from './caso.teste-spec';
import { type PassoLido, TIPOS_DO_PASSO, type TipoDoPasso } from './casos.leitura';
import { antesEDepois } from './temperatura-da-queda';
import { quantoDito, somarPerdas } from './comida-perdida';
import { FORMA_DO_PASSO, formaErrada, type PassoNoCorpo, porQueNaoCabe, SO_QUEM_MUDA, tituloDoPasso } from './passos.regras';

const HOJE = '2027-01-29';
const VIERAM = passo('vistoria', '2027-01-28', { como: 'com_papel' });
/** Um corpo com tudo o que o passo pede. */
const inteiro = (tipo: TipoDoPasso, dia = HOJE): PassoNoCorpo => {
  const f = FORMA_DO_PASSO[tipo];
  return { tipo, dia, ...Object.fromEntries(f.pede.map((c) => [c, c === 'como' ? f.como![0] : 'algo'])) };
};
const cabe = (p: Partial<PassoNoCorpo> & { tipo: TipoDoPasso }, passos: PassoLido[], hoje = HOJE) => porQueNaoCabe({ dia: hoje, ...p }, comOEstadoEm(hoje, casoCom(passos)).estado, hoje)?.code ?? null;

describe('a forma de cada passo', () => {
  it('com o que ele pede, entra; sem um campo pedido, ou com um que ele não leva, é recusado com o motivo', () => {
    for (const tipo of TIPOS_DO_PASSO) {
      const corpo = inteiro(tipo);
      expect([tipo, formaErrada(corpo)]).toEqual([tipo, null]);
      for (const campo of FORMA_DO_PASSO[tipo].pede) expect([tipo, campo, formaErrada({ ...corpo, [campo]: undefined })?.code]).toEqual([tipo, campo, 'PASSO_INVALIDO']);
      const demais = (['hora', 'numero', 'valorCentavos', 'nota', 'fotoRef'] as const).find((c) => !FORMA_DO_PASSO[tipo].aceita.includes(c))!;
      expect([tipo, formaErrada({ ...corpo, [demais]: 'x' })?.texto]).toEqual([tipo, `${demais}: este passo não leva este campo.`]);
      expect(tituloDoPasso({ tipo, como: corpo.como === undefined ? null : String(corpo.como) }).length).toBeGreaterThan(3);
    }
  });

  it('a opção de fora é recusada, e a resposta, o pagamento e o fim são de quem responde pela loja', () => {
    expect(formaErrada({ tipo: 'resposta', dia: HOJE, como: 'talvez' })?.texto).toBe('como: sim, nao.');
    expect(SO_QUEM_MUDA).toEqual(['resposta', 'pago', 'fim']);
  });
});

describe('quando cada passo cabe', () => {
  it('nunca antes da queda, nem num dia que ainda não chegou', () => {
    for (const tipo of TIPOS_DO_PASSO) {
      expect([tipo, cabe({ ...inteiro(tipo), dia: '2027-01-30' }, [PEDIDO])]).toEqual([tipo, 'DIA_NO_FUTURO']);
      expect([tipo, cabe({ ...inteiro(tipo), dia: '2027-01-25' }, [PEDIDO])]).toEqual([tipo, 'ANTES_DA_QUEDA']);
    }
  });

  it('sem o dia do pedido não há prazo a contar: só o pedido, a foto, o conserto antes e o fim', () => {
    const semPedido = Object.fromEntries(TIPOS_DO_PASSO.map((t) => [t, cabe(inteiro(t), [])]));
    expect(Object.entries(semPedido).filter(([, r]) => r === null).map(([t]) => t).sort()).toEqual(['conserto_antes', 'fim', 'foto', 'pedido']);
    expect(new Set(Object.values(semPedido).filter(Boolean))).toEqual(new Set(['FALTA_O_PEDIDO']));
    expect(cabe({ ...inteiro('vistoria'), dia: '2027-01-26' }, [PEDIDO])).toBe('ANTES_DO_PEDIDO');
  });

  it('o que já foi anotado não se anota de novo', () => {
    expect(cabe(inteiro('pedido'), [PEDIDO])).toBe('JA_ANOTADO');
    expect(cabe(inteiro('vistoria'), [PEDIDO, VIERAM])).toBe('JA_ANOTADO');
    expect(cabe(inteiro('ninguem_veio'), [PEDIDO, VIERAM])).toBe('JA_ANOTADO');
    // "Ninguém veio até agora" se pergunta de novo no dia seguinte: no mesmo dia, uma vez só.
    expect([cabe({ tipo: 'ninguem_veio' }, [PEDIDO, passo('ninguem_veio', HOJE)]), cabe({ tipo: 'ninguem_veio' }, [PEDIDO, passo('ninguem_veio', '2027-01-28')])]).toEqual(['JA_ANOTADO', null]);
    expect(cabe(inteiro('conserto_antes', '2027-01-28'), [PEDIDO, passo('conserto_antes', '2027-01-28')], '2027-01-28')).toBe('JA_ANOTADO');
  });

  it('consertar antes só se anota enquanto se espera a vistoria', () => {
    expect(cabe({ tipo: 'conserto_antes' }, [PEDIDO], '2027-01-28')).toBeNull();
    // Passou o prazo sem ninguém vir, ou vieram: a loja já pode, e não há o que anotar.
    expect([cabe({ tipo: 'conserto_antes' }, [PEDIDO]), cabe({ tipo: 'conserto_antes' }, [PEDIDO, VIERAM])]).toEqual(['JA_PODE_CONSERTAR', 'JA_PODE_CONSERTAR']);
  });

  it('o papel: um pedido de cada vez, entregue depois de pedido', () => {
    const pediram = passo('pediram_papel', '2027-01-29', { nota: 'O laudo' });
    expect(cabe(inteiro('entreguei_papel'), [PEDIDO, VIERAM])).toBe('NADA_A_ENTREGAR');
    expect([cabe(inteiro('pediram_papel'), [PEDIDO, VIERAM, pediram]), cabe(inteiro('entreguei_papel'), [PEDIDO, VIERAM, pediram])]).toEqual(['JA_ANOTADO', null]);
    expect(cabe({ tipo: 'entreguei_papel', dia: '2027-01-28' }, [PEDIDO, VIERAM, pediram])).toBe('ANTES_DO_PAPEL');
  });

  it('depois do não pode vir outra resposta; depois do sim, não; e o caso encerrado só recebe foto', () => {
    const disseram = (como: string) => [PEDIDO, VIERAM, passo('resposta', '2027-02-10', { como })];
    expect([cabe({ tipo: 'resposta', como: 'sim' }, disseram('nao'), '2027-02-20'), cabe({ tipo: 'resposta', como: 'sim' }, disseram('sim'), '2027-02-20')]).toEqual([null, 'JA_ANOTADO']);
    expect(cabe({ tipo: 'resposta', como: 'sim', dia: '2027-02-09' }, disseram('nao'), '2027-02-20')).toBe('ANTES_DA_RESPOSTA');
    const acabou = [...disseram('sim'), passo('pago', '2027-02-18', { como: 'pagaram' })];
    expect([cabe(inteiro('ouvidoria', '2027-02-20'), acabou, '2027-02-20'), cabe(inteiro('foto', '2027-02-20'), acabou, '2027-02-20')]).toEqual(['CASO_ENCERRADO', null]);
  });
});

describe('a comida perdida, somada em centavos', () => {
  it('o que não tem o custo é contado à parte, e a quantidade sai como a loja a escreve', () => {
    expect(somarPerdas([{ valorCentavos: 10 }, { valorCentavos: null }, { valorCentavos: 20 }])).toEqual({ quantas: 3, totalCentavos: 30, semValor: 1 });
    expect(somarPerdas([])).toEqual({ quantas: 0, totalCentavos: 0, semValor: 0 });
    expect([
      quantoDito({ quantidade: 24, unidade: 'kg' }),
      quantoDito({ quantidade: 1.5, unidade: 'kg' }),
      quantoDito({ quantidade: 0.125, unidade: 'kg' }),
      quantoDito({ quantidade: 12, unidade: null }),
      quantoDito({ quantidade: null, unidade: 'kg' }),
    ]).toEqual(['24 kg', '1,5 kg', '0,125 kg', '12', null]);
  });
});

describe('a temperatura em volta da queda', () => {
  const caiu = relogio.instante('2027-01-26', '21:32');
  const HORA = 3_600_000;
  const m = (horas: number, valor: number) => ({ valor, em: caiu + horas * HORA });

  it('antes, a última das 48 horas; depois, a que foi mais longe nas 24 seguintes', () => {
    const medidas = [m(-49, -20), m(-30, -19), m(-4.5, -18.4), m(1.6, -6.1), m(5, -12), m(25, 4)];
    expect(antesEDepois(medidas, caiu, 'gelo')).toEqual({ antes: m(-4.5, -18.4), depois: m(1.6, -6.1), quantasDepois: 2 });
    // O que esquenta estraga ao esfriar.
    expect(antesEDepois([m(1, 62), m(2, 48), m(3, 55)], caiu, 'quente').depois).toEqual(m(2, 48));
  });

  it('sem medida, ninguém mediu: nenhum número nasce daqui', () => {
    expect(antesEDepois([m(-49, -20), m(25, 4)], caiu, 'gelo')).toEqual({ antes: null, depois: null, quantasDepois: 0 });
  });
});
