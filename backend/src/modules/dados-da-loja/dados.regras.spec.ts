import { dataNoFusoDaLoja } from '../../common/data';
import {
  acoesDoPedido,
  compararPedidos,
  confirmouEscrevendo,
  contarSituacoes,
  diaDoPrazo,
  diaSeguro,
  diasParados,
  fechosDoPedido,
  folgaValida,
  levouDias,
  parteDaLoja,
  PedidoContado,
  PedidoParaAConta,
  PedidoParaAsAcoes,
  precisaConferir,
  proximosDias,
  situacaoDoPedido,
  ultimoDia,
  utilAntes,
} from './dados.regras';
import { noDesenho } from './prototipo.teste-spec';

// AS CONTAS DOS PEDIDOS (CD1) — a prova é o PRÓPRIO script do protótipo (`mockups/regem-dados-da-loja.html`): a spec roda o trecho
// dele que faz as contas, sem copiar número nenhum, e as contas do servidor têm de dar as mesmas datas, as mesmas situações, a
// mesma ordem, as mesmas contagens e os mesmos "próximos dias".

interface DoDesenho {
  hoje: string;
  lei: number;
  folga: number;
  pedidos: { id: string; em: string; hora: string; quem: string; que: string; gravado?: string; feito?: string; prova: string }[];
  datas: [string, string, string, string, number][];
  ordem: string[];
  eventos: [string, string, string][];
  levou: Record<string, string>;
}

/** Os pedidos do protótipo, com as contas que o script dele faz. */
const doPrototipo = (): DoDesenho =>
  noDesenho<DoDesenho>(
    `{
       hoje: HOJE, lei: LEI, folga: FOLGA,
       pedidos: PED.map(function (p) { return { id: p.id, em: p.em, hora: p.hora, quem: p.quem, que: p.que, gravado: p.gravado, feito: p.feito, prova: p.prova[1] }; }),
       datas: PED.map(function (p) { return [p.id, ultimo(p), seguro(p), sit(p), diaN(p)]; }),
       ordem: PED.slice().sort(ordem).map(function (p) { return p.id; }),
       eventos: eventos().filter(function (e) { return e[4] !== 'vazou'; }).map(function (e) { return [e[0], e[4], e[3]]; }),
       levou: PED.filter(function (p) { return p.feito; }).reduce(function (o, p) { o[p.id] = levou(p); return o; }, {})
     }`,
  );

const D = doPrototipo();
const QUER: Record<string, PedidoParaAConta['quer']> = {
  'Cópia dos dados': 'copia',
  'Apagar os dados': 'apagar',
  'Apagar a ficha da vaga': 'apagar',
  'Gravação do salão': 'gravacao',
  'Não receber promoção': 'promocao',
};

/** O pedido do desenho, no formato do servidor. */
function paraConta(p: DoDesenho['pedidos'][number]): PedidoParaAConta {
  return { quer: QUER[p.que], dia: p.em, gravadoDia: p.gravado ?? null, guardaDias: 30, feitoDia: p.feito ?? null, conferido: p.prova === 'Conferido', separado: false };
}
function contado(p: DoDesenho['pedidos'][number]): PedidoContado {
  const c = paraConta(p);
  const seguro = diaSeguro(c, D.folga);
  return { id: p.id, situacao: situacaoDoPedido(c, seguro, D.hoje), ultimo: ultimoDia(c), seguro, feitoDia: c.feitoDia ?? null };
}

describe('os pedidos do protótipo dão as mesmas contas no servidor', () => {
  const nossos = D.pedidos.map(contado);

  it('o desenho é o de 19/05/2027, com os 6 pedidos, e todos os que a pessoa quer são conhecidos', () => {
    expect(D.hoje).toBe('2027-05-19');
    expect([D.lei, D.folga]).toEqual([15, 5]);
    expect(D.pedidos).toHaveLength(6);
    expect(D.pedidos.map((p) => QUER[p.que])).toEqual(['copia', 'apagar', 'apagar', 'gravacao', 'copia', 'promocao']);
  });

  it('o último dia, o dia seguro e a situação de cada um', () => {
    expect(nossos.map((p) => [p.id, p.ultimo, p.seguro, p.situacao])).toEqual(D.datas.map((d) => d.slice(0, 4)));
    // Escritas uma vez à mão, para a prova não depender só do script.
    expect(nossos.map((p) => [p.id, p.ultimo, p.seguro, p.situacao])).toEqual([
      ['caio', '2027-05-21', '2027-05-14', 'passou'],
      ['bruna', '2027-05-27', '2027-05-21', 'pronto'],
      ['talita', '2027-06-01', '2027-05-26', 'pronto'],
      ['fabi', '2027-06-14', '2027-06-11', 'loja'],
      ['renato', '2027-04-28', '2027-04-23', 'feito'],
      ['joao', '2027-06-02', '2027-05-28', 'feito'],
    ]);
  });

  it('o dia do prazo ("hoje é o dia 13 de 15") e quanto levou', () => {
    expect(D.pedidos.map((p) => diaDoPrazo(p.em, D.hoje))).toEqual(D.datas.map((d) => d[4]));
    const texto = (n: number | null) => (n === null ? null : n === 0 ? 'Na hora' : `Em ${n} ${n === 1 ? 'dia' : 'dias'}`);
    for (const p of D.pedidos.filter((x) => x.feito)) expect([p.id, texto(levouDias(paraConta(p)))]).toEqual([p.id, D.levou[p.id]]);
    expect(levouDias({ dia: '2027-05-01', feitoDia: null })).toBeNull();
  });

  it('a ordem da lista e as contagens', () => {
    expect([...nossos].sort(compararPedidos).map((p) => p.id)).toEqual(D.ordem);
    // Embaralhada, a ordem sai igual.
    expect([...nossos].reverse().sort(compararPedidos).map((p) => p.id)).toEqual(D.ordem);
    expect(contarSituacoes(nossos)).toEqual({ todos: 6, passou: 1, pronto: 2, loja: 1, feito: 2 });
  });

  it('os próximos dias, na mesma ordem (sem o caso do celular, que é de outra fase)', () => {
    expect(proximosDias(nossos, D.hoje).map((e) => [e.dia, e.id, e.qual])).toEqual(D.eventos);
    expect(proximosDias(nossos, D.hoje).map((e) => e.faltam)).toEqual([2, 2, 7, 8, 13]);
  });
});

describe('o dia seguro', () => {
  const pedido = (dia: string): PedidoParaAConta => ({ quer: 'apagar', dia, conferido: true });

  it('que cai no domingo volta para a sexta', () => {
    // Pedido em 10/06/2027: o último dia é 25/06, e 5 dias antes é 20/06, um domingo.
    expect(ultimoDia(pedido('2027-06-10'))).toBe('2027-06-25');
    expect(diaSeguro(pedido('2027-06-10'), 5)).toBe('2027-06-18');
    expect(diaSeguro(pedido('2027-06-09'), 5)).toBe('2027-06-18'); // cai no sábado
  });

  it('que cai no feriado volta para o último dia com gente, mesmo se antes dele houver fim de semana', () => {
    // 07/09/2027 é terça (feriado); o pedido de 28/08 cai nela e volta para a segunda, 06/09.
    expect(diaSeguro(pedido('2027-08-28'), 5)).toBe('2027-09-06');
    // 12/10/2026 é segunda (feriado): volta para a sexta, 09/10.
    expect(diaSeguro(pedido('2026-10-02'), 5)).toBe('2026-10-09');
  });

  it('o Carnaval e Corpus Christi não são feriado, mas ninguém está no escritório', () => {
    // 09/02/2027 é a terça do Carnaval: volta para a sexta, 05/02.
    expect(diaSeguro(pedido('2027-01-30'), 5)).toBe('2027-02-05');
    // 27/05/2027 é Corpus Christi (quinta): volta para a quarta.
    expect(diaSeguro(pedido('2027-05-17'), 5)).toBe('2027-05-26');
    // A Quarta-feira de Cinzas conta: a tarde é de trabalho.
    expect(diasParados('2027-02-01', '2027-02-28').has('2027-02-10')).toBe(false);
  });

  it('o feriado que a loja marcou também empurra', () => {
    expect(diaSeguro(pedido('2027-06-07'), 5, ['2027-06-17'])).toBe('2027-06-16');
    expect(diaSeguro(pedido('2027-06-07'), 5)).toBe('2027-06-17');
  });

  it('a folga é a que a loja escolheu entre 3, 5 e 7; outra coisa vale a de fábrica', () => {
    expect([3, 5, 7].map((f) => diaSeguro(pedido('2027-06-07'), f))).toEqual(['2027-06-18', '2027-06-17', '2027-06-15']);
    expect([4, 0, -5, NaN, null, '7', 'x'].map(folgaValida)).toEqual([5, 5, 5, 5, 5, 7, 5]);
  });

  it('nunca gira para sempre', () => {
    const tudo = new Set(Array.from({ length: 120 }, (_, i) => new Date(Date.UTC(2027, 4, 1) - i * 864e5).toISOString().slice(0, 10)));
    expect(utilAntes('2027-05-01', tudo) < '2027-05-01').toBe(true);
  });
});

describe('o dia do pedido e a gravação', () => {
  it('o pedido feito às 23h conta do dia da loja, não do dia seguinte de Londres', () => {
    const vinteETres = new Date('2027-05-13T02:00:00Z'); // 23h de 12/05 em São Paulo
    expect(dataNoFusoDaLoja(vinteETres, 'America/Sao_Paulo')).toBe('2027-05-12');
    expect(ultimoDia({ quer: 'apagar', dia: dataNoFusoDaLoja(vinteETres, 'America/Sao_Paulo') })).toBe('2027-05-27');
    // Em Manaus ainda são 22h do mesmo dia; em Rio Branco, 21h.
    expect(dataNoFusoDaLoja(vinteETres, 'America/Rio_Branco')).toBe('2027-05-12');
  });

  it('a gravação de hoje vale até o dia em que o gravador apaga, menos 1', () => {
    const g: PedidoParaAConta = { quer: 'gravacao', dia: '2027-05-19', gravadoDia: '2027-05-19', guardaDias: 30 };
    expect(ultimoDia(g)).toBe('2027-06-18');
    expect(diaSeguro(g, 7)).toBe('2027-06-17'); // a folga dos 15 dias não vale para a gravação
    expect(situacaoDoPedido(g, diaSeguro(g, 5), '2027-05-19')).toBe('loja');
    expect(situacaoDoPedido({ ...g, separado: true }, diaSeguro(g, 5), '2027-05-19')).toBe('pronto');
    // O prazo é separar antes de o gravador apagar: com o trecho guardado, o pedido espera a polícia ou a Justiça sem data.
    expect(situacaoDoPedido(g, diaSeguro(g, 5), '2027-06-18')).toBe('passou');
    expect(situacaoDoPedido({ ...g, separado: true }, diaSeguro(g, 5), '2027-06-18')).toBe('pronto');
  });

  it('o gravador que guarda pouco aperta a data; sem saber, vale o de fábrica', () => {
    const g = (guardaDias: number | null): PedidoParaAConta => ({ quer: 'gravacao', dia: '2027-05-19', gravadoDia: '2027-05-15', guardaDias });
    expect(ultimoDia(g(7))).toBe('2027-05-22');
    expect(diaSeguro(g(7), 5)).toBe('2027-05-21');
    expect(ultimoDia(g(null))).toBe('2027-06-14');
    // Já apagou por cima: passou do dia seguro, e o último dia já foi.
    expect(situacaoDoPedido(g(2), diaSeguro(g(2), 5), '2027-05-19')).toBe('passou');
  });
});

describe('a situação e a parte da loja', () => {
  const base: PedidoParaAConta = { quer: 'copia', dia: '2027-05-10' };
  it('sem conferir quem é, espera a loja; conferido, está pronto; feito não volta', () => {
    expect(situacaoDoPedido(base, '2027-05-20', '2027-05-19')).toBe('loja');
    expect(parteDaLoja(base)).toBe('documento');
    expect(situacaoDoPedido({ ...base, conferido: true }, '2027-05-20', '2027-05-19')).toBe('pronto');
    expect(parteDaLoja({ ...base, conferido: true })).toBeNull();
    expect(situacaoDoPedido({ ...base, feitoDia: '2027-05-12' }, '2027-05-20', '2027-05-19')).toBe('feito');
    expect(parteDaLoja({ ...base, feitoDia: '2027-05-12' })).toBeNull();
  });
  it('no próprio dia seguro ainda não passou; no seguinte, passou, mesmo com a parte da loja faltando', () => {
    expect(situacaoDoPedido({ ...base, conferido: true }, '2027-05-19', '2027-05-19')).toBe('pronto');
    expect(situacaoDoPedido({ ...base, conferido: true }, '2027-05-18', '2027-05-19')).toBe('passou');
    expect(situacaoDoPedido(base, '2027-05-18', '2027-05-19')).toBe('passou');
  });
  it('só ver, apagar e corrigir pedem a conferência de quem é', () => {
    expect((['copia', 'apagar', 'corrigir', 'gravacao', 'promocao'] as const).map(precisaConferir)).toEqual([true, true, true, false, false]);
  });
  it('na mesma situação e no mesmo dia, o id decide: a ordem é sempre a mesma', () => {
    const x = (id: string): PedidoContado => ({ id, situacao: 'pronto', ultimo: '2027-06-01', seguro: '2027-05-26', feitoDia: null });
    expect([x('b'), x('c'), x('a')].sort(compararPedidos).map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(compararPedidos(x('a'), x('a'))).toBe(0);
    expect([{ ...x('a'), semPrazo: true }, x('b')].sort(compararPedidos).map((p) => p.id)).toEqual(['b', 'a']);
  });
});

describe('o que cada um pode fazer no pedido', () => {
  const p = (x: Partial<PedidoParaAsAcoes>): PedidoParaAsAcoes => ({ quem: 'cliente', quer: 'apagar', dia: '2027-05-12', ligado: true, temCelular: true, ...x });
  const pres = (x: Partial<PedidoParaAsAcoes>) => acoesDoPedido(p(x), 'presidente').join(' ');
  const ger = (x: Partial<PedidoParaAsAcoes>) => acoesDoPedido(p(x), 'gerente').join(' ');
  const fechos = (x: Partial<PedidoParaAsAcoes>) => fechosDoPedido(p(x)).join(' ');

  it('os botões de cada pedido do protótipo', () => {
    // Caio: trabalhou na loja, quer a cópia, falta conferir, e o telefone mudou.
    expect(pres({ quem: 'equipe', quer: 'copia', temCelular: false })).toBe('lembrar documento cadastro responder fechar');
    // Bruna: cliente conferida, com cashback; Talita: a ficha da vaga, conferida.
    expect(pres({ conferido: true, peloCodigo: true, cashback: 840 })).toBe('apagar cashback fechar');
    expect(pres({ quem: 'candidato', conferido: true, peloCodigo: true })).toBe('apagar fechar');
    // Fabiana: a gravação, antes e depois de separada. Renato: feito.
    expect(pres({ quer: 'gravacao', gravadoDia: '2027-05-15' })).toBe('lembrar separei responder entregar fechar');
    expect(pres({ quer: 'gravacao', gravadoDia: '2027-05-15', separado: true })).toBe('responder entregar fechar');
    expect(pres({ quer: 'copia', conferido: true, feitoDia: '2027-05-13' })).toBe('prova');
  });

  it('sem conferir quem é, nada sai nem se entrega; o cashback e o código só com um celular no cadastro', () => {
    for (const quem of ['cliente', 'candidato', 'equipe', 'outra'] as const)
      for (const quer of ['copia', 'apagar', 'corrigir'] as const)
        for (const ligado of [true, false]) {
          const l = acoesDoPedido(p({ quem, quer, ligado }), 'presidente');
          expect(l.filter((a) => ['apagar', 'cashback', 'copia', 'corrigi', 'entregar'].includes(a))).toEqual([]);
          expect(l).toContain('documento');
        }
    expect(pres({})).toBe('lembrar codigo documento cadastro responder fechar');
    expect(pres({ temCelular: false })).toBe('lembrar documento cadastro responder fechar');
    expect(pres({ conferido: true, peloCodigo: true, cashback: 840, temCelular: false })).toBe('apagar responder fechar');
  });

  it('conferido e sem cadastro ligado, liga-se o cadastro ou responde-se; quem trabalhou na loja não tem o que apagar a pedido', () => {
    expect(pres({ conferido: true, ligado: false, temCelular: false })).toBe('cadastro responder fechar');
    expect(pres({ conferido: true, ligado: false, temCelular: false, quem: 'outra' })).toBe('responder fechar');
    expect(pres({ conferido: true, quem: 'equipe' })).toBe('responder fechar');
    expect(pres({ conferido: true, peloCodigo: true, quem: 'equipe', quer: 'copia' })).toBe('copia fechar');
    expect(pres({ conferido: true, peloCodigo: true, quer: 'corrigir' })).toBe('corrigi responder fechar');
  });

  it('o cadastro errado se troca enquanto não foi o código dele que provou quem é a pessoa', () => {
    // Pelo documento: o cadastro ligado pode ser o de outra pessoa com o telefone digitado errado.
    expect(pres({ conferido: true })).toBe('apagar cadastro fechar');
    // E o aviso do cashback não vai a um telefone que ninguém provou que é dela: o presidente copia o texto.
    expect(pres({ conferido: true, cashback: 840 })).toBe('apagar responder cadastro fechar');
    expect(pres({ conferido: true, quer: 'copia' })).toBe('copia cadastro fechar');
    expect(pres({ conferido: true, quer: 'corrigir' })).toBe('corrigi cadastro responder fechar');
    for (const quer of ['apagar', 'copia', 'corrigir'] as const) expect(pres({ conferido: true, peloCodigo: true, quer })).not.toContain('cadastro');
    expect(ger({})).not.toContain('cadastro');
  });

  it('a gerência só tem a parte dela, e nada depois de feita', () => {
    expect(ger({})).toBe('documento codigo');
    expect(ger({ temCelular: false })).toBe('documento');
    expect(ger({ quer: 'gravacao', gravadoDia: '2027-05-15' })).toBe('separei');
    for (const x of [{ conferido: true }, { feitoDia: '2027-05-13' }, { quer: 'gravacao', gravadoDia: '2027-05-15', separado: true }, { quer: 'promocao' }] as Partial<PedidoParaAsAcoes>[])
      expect(ger(x)).toBe('');
  });

  it('o que tem um botão próprio não se fecha como "respondido"; depois de conferido, não se diz que não era a pessoa', () => {
    expect(fechos({ conferido: true })).toBe('desistiu');
    expect(fechos({ conferido: true, quer: 'copia' })).toBe('desistiu');
    expect(fechos({})).toBe('desistiu nao_era');
    expect(fechos({ ligado: false })).toBe('respondido desistiu nao_era');
    expect(fechos({ conferido: true, ligado: false })).toBe('respondido desistiu');
    expect(fechos({ conferido: true, quem: 'equipe' })).toBe('respondido desistiu');
    expect(fechos({ conferido: true, quer: 'corrigir' })).toBe('corrigido respondido desistiu');
    expect(fechos({ quer: 'gravacao', gravadoDia: '2027-05-15' })).toBe('respondido gravacao_apagou desistiu');
    expect(fechos({ quer: 'gravacao', gravadoDia: '2027-05-15', separado: true })).toBe('respondido desistiu');
    expect(fechos({ feitoDia: '2027-05-13', conferido: true })).toBe('');
    expect(fechos({ quer: 'promocao' })).toBe('');
  });
});

describe('o que se escreve para confirmar', () => {
  it('a palavra e o número do pedido, com folga só no espaço e na maiúscula', () => {
    expect(confirmouEscrevendo('apagar', 51, 'apagar 51')).toBe(true);
    expect(confirmouEscrevendo('apagar', 51, '  Apagar   51 ')).toBe(true);
    for (const x of ['apagar', '51', 'apagar 5', 'apagar 510', 'enviar 51', 'apagar 51.', '', null, 51, { a: 1 }]) expect(confirmouEscrevendo('apagar', 51, x)).toBe(false);
    expect(confirmouEscrevendo('enviar', 52, 'enviar 52')).toBe(true);
  });
});
