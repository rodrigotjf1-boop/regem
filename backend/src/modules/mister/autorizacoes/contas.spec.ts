import { somarDias } from '../../../common/data';
import { misterAutorizacoesLigado } from '../../../common/mister-autorizacoes';
import { ACOES } from '../mister-acoes';
import { PROCEDIMENTOS } from '../mister-procedimentos';
import { CATALOGO, DIAS, emReais, LojaDita, ParaAssinar, TIPOS, Tipo, ehTipo, frase, lojasDitas, marcaDaFrase, naLoja, ondeVale } from './catalogo';
import {
  Fim, SITUACOES_DO_USO, Situacao, UsoParaContar, aindaVale, ateQuando, ateQuandoComoAntes, caiPelosUsos, diasEntre, esperaResposta, estaViva, falhasSeguidas, limiteDito, lojasSemEla,
  naoEraQueContam, noDiaDe, noMes, porqueNaoPelaFrase, previaDoBoleto, previaDoLimite, provaSemErro, quantasDito, quantasViriam, quantosUsou, seguidas, situacaoDe, teima,
} from './contas';

// As contas e as frases contra o desenho aprovado (`mockups/regem-mister-autorizacoes.html`): os mesmos dados, as mesmas respostas. No
// desenho, "hoje" é segunda, 17/05/2027.

const HOJE = '2027-05-17';
const CENTRO: LojaDita = { id: 'c', nome: 'Loja Centro' };
const NORTE: LojaDita = { id: 'n', nome: 'Loja Norte' };
const DUAS = [CENTRO, NORTE];
const SEM_VALOR = TIPOS.filter((t) => !CATALOGO[t].valores);

type Uso = UsoParaContar & { loja: string; oQue: string };
const u = (dia: string, loja: string, oQue: string, certo = true, naoEra = false): Uso => ({ dia, loja, oQue, situacao: certo ? 'feito' : 'falhou', naoEra });

interface DoDesenho {
  id: string;
  tipo: Tipo;
  lojas: LojaDita[];
  de: string;
  limite: number;
  usos: Uso[];
  parou?: string;
}
const DESENHO: DoDesenho[] = [
  { id: 'religar', tipo: 'religar', lojas: DUAS, de: '2027-03-22', limite: 5, usos: [
    u('2027-05-17', 'n', 'Queijo coalho empanado'), u('2027-05-16', 'c', 'Milkshake de morango'), u('2027-05-14', 'c', 'Onion rings'), u('2027-05-13', 'n', 'Refrigerante em lata'),
    u('2027-05-11', 'c', 'Batata grande'), u('2027-05-08', 'n', 'Milkshake de chocolate'), u('2027-05-06', 'c', 'Suco de laranja', true, true), u('2027-05-04', 'n', 'Queijo coalho empanado')] },
  { id: 'impressao', tipo: 'impressao', lojas: [CENTRO], de: '2027-02-22', limite: 2, usos: [
    u('2027-05-16', 'c', 'Impressora da cozinha'), u('2027-05-12', 'c', 'Impressora do balcão'), u('2027-05-09', 'c', 'Impressora da cozinha'), u('2027-05-02', 'c', 'Impressora da cozinha')] },
  { id: 'plano', tipo: 'plano', lojas: DUAS, de: '2027-04-26', limite: 1, usos: [] },
  { id: 'nota', tipo: 'nota', lojas: [NORTE], de: '2027-04-05', limite: 10, usos: [
    u('2027-05-15', 'n', 'Pedido 64', false), u('2027-05-15', 'n', 'Pedido 64', false), u('2027-05-14', 'n', 'Pedido 51'), u('2027-05-12', 'n', 'Pedido 33'), u('2027-05-07', 'n', 'Pedido 72')] },
  { id: 'teste', tipo: 'teste', lojas: [NORTE], de: '2027-04-12', limite: 3, parou: '2027-05-10', usos: [u('2027-05-08', 'n', 'Impressora do balcão'), u('2027-05-05', 'n', 'Impressora da cozinha')] },
  { id: 'impnorte', tipo: 'impressao', lojas: [NORTE], de: '2027-01-18', limite: 2, usos: [] },
];
const acha = (id: string) => DESENHO.find((a) => a.id === id)!;
const fimDe = (a: DoDesenho): Fim | null => (a.parou ? 'parou' : caiPelosUsos(a.usos, HOJE));
const ate = (a: DoDesenho) => somarDias(a.de, 90);
const sit = (a: DoDesenho): Situacao => situacaoDe({ ate: ate(a), fim: fimDe(a) }, HOJE);

describe('as contas, iguais às do desenho', () => {
  it('a data em que cada uma acaba e a situação dela', () => {
    expect(DESENHO.map((a) => [a.id, ate(a), sit(a)])).toEqual([
      ['religar', '2027-06-20', 'valendo'], ['impressao', '2027-05-23', 'acaba'], ['plano', '2027-07-25', 'valendo'], ['nota', '2027-07-04', 'sozinha'],
      ['teste', '2027-07-11', 'parada'], ['impnorte', '2027-04-18', 'venceu'],
    ]);
    expect(DESENHO.filter((a) => estaViva(sit(a))).map((a) => a.id)).toEqual(['religar', 'impressao', 'plano']);
  });

  it('quanto cada uma usou: "N de M hoje", "este mês" e "em maio"', () => {
    expect(DESENHO.map((a) => [a.id, quantasDito(a.tipo, a.limite, a.usos, sit(a), HOJE)])).toEqual([
      ['religar', '1 de 5 hoje'], ['impressao', '0 de 2 hoje'], ['plano', '0 de 1 este mês'], ['nota', '5 vezes em maio'], ['teste', '2 vezes em maio'], ['impnorte', 'Nenhuma em maio'],
    ]);
    expect(DESENHO.map((a) => [noDiaDe(a.usos, HOJE), noMes(a.usos, HOJE)])).toEqual([[1, 8], [0, 4], [0, 0], [0, 5], [0, 2], [0, 0]]);
    expect(DESENHO.map((a) => limiteDito(a.tipo, a.limite))).toEqual(['Até 5 por dia', 'Até 2 por dia', 'Até 1 por mês', 'Até 10 por dia', 'Até 3 por dia', 'Até 2 por dia']);
  });

  it('quando acaba, quando parou, e a impressora que teima', () => {
    const diz = (id: string, fimEm: string | null = null) => ateQuando({ ate: ate(acha(id)), fim: fimDe(acha(id)), fimEm }, sit(acha(id)), HOJE);
    expect(diz('religar')).toEqual({ titulo: 'Acaba em 34 dias', dia: 'no domingo, 20/06' });
    expect(diz('impressao')).toEqual({ titulo: 'Acaba em 6 dias', dia: 'no domingo, 23/05' });
    expect(diz('nota', '2027-05-15')).toEqual({ titulo: 'Parou', dia: 'no sábado, 15/05' });
    expect(diz('teste', '2027-05-10')).toEqual({ titulo: 'Parou', dia: 'na segunda, 10/05' });
    expect(diz('impnorte')).toEqual({ titulo: 'Acabou', dia: 'no domingo, 18/04' });
    expect(teima('impressao', acha('impressao').usos, HOJE)).toEqual({ oQue: 'Impressora da cozinha', vezes: 3 });
    expect(teima('religar', acha('impressao').usos, HOJE)).toBeNull();
    expect(naoEraQueContam(acha('religar').usos, HOJE)).toHaveLength(1);
  });

  it('quantas ainda viriam para a pessoa, com o que aconteceu nos últimos 30 dias', () => {
    const HIST: Partial<Record<Tipo, number[]>> = { religar: [1, 1, 1, 2, 1, 1, 1, 1, 3, 1, 1], impressao: [1, 2, 1, 3], teste: [1, 1, 1, 1, 1], nota: [1, 2, 1] };
    const comO = (t: Tipo, limite: number) => previaDoLimite(t, HIST[t] ?? [], limite);
    expect(SEM_VALOR.map((t) => [t, comO(t, t === 'impressao' ? 2 : CATALOGO[t].deInicio.limite).viriam])).toEqual([['religar', 0], ['plano', 0], ['impressao', 1], ['teste', 0], ['nota', 0]]);
    expect(quantasViriam(HIST.religar!, 1)).toBe(3);
    expect(comO('religar', 5).texto).toBe('Nos últimos 30 dias, isso aconteceu 14 vezes. No dia mais cheio, 3. Com esse limite, nenhuma viria para você.');
    expect(comO('impressao', 2).texto).toBe('Nos últimos 30 dias, isso aconteceu 7 vezes. No dia mais cheio, 3. Com esse limite, 1 ainda viria para você.');
    expect(comO('impressao', 1).texto).toContain('Com esse limite, 3 ainda viriam para você.');
    expect(comO('plano', 1).texto).toBe('Acontece uma vez por mês. Antes de pedir, aparece em "O que pede você".');
    expect(previaDoLimite('teste', [], 3).texto).toBe('Nos últimos 30 dias, isso não aconteceu nenhuma vez.');
  });

  it('o boleto: o que passa do valor e o que passa da quantidade viriam para a pessoa', () => {
    const VALS = [128_490, 43_820, 62_000, 264_000];
    expect([previaDoBoleto(VALS, 10, 200_000), previaDoBoleto(VALS, 10, 100_000), previaDoBoleto(VALS, 2, 500_000)].map((p) => p.viriam)).toEqual([1, 2, 2]);
    expect(previaDoBoleto(VALS, 10, 200_000).texto).toBe('Nos últimos 30 dias, você mandou 4 boletos. Com esse limite, 1 ainda viria para você.');
    expect(previaDoBoleto(VALS, 10, 500_000).texto).toBe('Nos últimos 30 dias, você mandou 4 boletos. Com esse limite, nenhum viria para você.');
    expect(previaDoBoleto([], 10, 200_000).viriam).toBe(0);
  });

  it('o que ainda dá para dar, a oferta depois de seis iguais, e os 60 dias sem erro', () => {
    const vivas = DESENHO.filter((a) => estaViva(sit(a))).map((a) => ({ tipo: a.tipo, lojas: a.lojas.map((l) => l.id) }));
    expect(TIPOS.map((t) => [t, lojasSemEla(t, ['c', 'n'], vivas)])).toEqual([['religar', []], ['plano', []], ['impressao', ['n']], ['teste', ['c', 'n']], ['nota', ['c', 'n']], ['boleto', ['c', 'n']], ['de_fora', ['c', 'n']]]);
    expect(seguidas([1, 1, 1, 1, 1, 1, 0, 1].map((x) => ({ sim: !!x })))).toBe(6);
    expect(seguidas([])).toBe(0);
    expect(provaSemErro('2027-05-15', '2027-01-18', HOJE, 60)).toEqual({ dias: 2, quando: '2027-07-14' });
    expect(provaSemErro(null, null, HOJE, 60)).toBeNull();
  });
});

describe('a frase que se assina', () => {
  const daOferta = (o: Partial<ParaAssinar> = {}): ParaAssinar => ({ tipo: 'teste', lojas: [CENTRO], limite: 3, dias: 90, de: HOJE, ate: somarDias(HOJE, 90), ...o });

  it('é a do desenho, letra por letra', () => {
    expect(frase(daOferta())).toBe(
      'Sempre que uma impressora que estava fora voltar a responder, o Mister pode mandar uma via de teste para ela. Até 3 por dia. Vale até 15/08/2027, na Loja Centro.',
    );
    expect(frase(daOferta({ tipo: 'religar', lojas: DUAS, limite: 5, ate: '2027-06-20' }))).toBe(
      'Sempre que um produto parado por falta voltar a ter estoque, o Mister pode religar esse produto nos aplicativos em que ele estava à venda. Até 5 por dia. Vale até 20/06/2027, nas duas lojas.',
    );
    expect(frase(daOferta({ tipo: 'plano', lojas: DUAS, limite: 1 }))).toContain('Até 1 por mês. Vale até 15/08/2027, nas duas lojas.');
    expect(frase(daOferta({ tipo: 'boleto', lojas: DUAS, limite: 10, valor: 200_000 }))).toBe(
      'Sempre que você mandar a foto de um boleto com o código certo, de um fornecedor do cadastro, o Mister pode anotar esse boleto nas contas a pagar. Até 10 por mês, de até R$\u00a02.000,00 cada. Vale até 15/08/2027, nas duas lojas.',
    );
  });

  it('diz as lojas pelo nome, e as da empresa pela conta', () => {
    expect([naLoja('Loja Norte'), naLoja('Praça da Matriz')]).toEqual(['na Loja Norte', 'em Praça da Matriz']);
    const n = (k: number) => Array.from({ length: k }, (_, i) => ({ id: String(i), nome: `Loja ${i}` }));
    expect([ondeVale(n(2)), ondeVale(n(3)), ondeVale(n(7))]).toEqual(['nas duas lojas', 'nas três lojas', 'nas 7 lojas']);
    expect([lojasDitas([NORTE]), lojasDitas(DUAS), lojasDitas(n(5))]).toEqual(['Loja Norte', 'As duas lojas', 'As 5 lojas']);
  });

  it('a impressão muda com qualquer parte da frase, com a loja de mesmo nome e com a empresa', () => {
    const base = marcaDaFrase('e1', daOferta());
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(marcaDaFrase('e1', daOferta())).toBe(base);
    const outras = [
      marcaDaFrase('e2', daOferta()), marcaDaFrase('e1', daOferta({ limite: 5 })), marcaDaFrase('e1', daOferta({ dias: 60, ate: somarDias(HOJE, 60) })),
      marcaDaFrase('e1', daOferta({ de: somarDias(HOJE, 1), ate: somarDias(HOJE, 91) })), marcaDaFrase('e1', daOferta({ lojas: [{ id: 'outra', nome: CENTRO.nome }] })),
      marcaDaFrase('e1', daOferta({ lojas: [{ ...CENTRO, nome: 'Loja do Centro' }] })), marcaDaFrase('e1', daOferta({ lojas: DUAS })), marcaDaFrase('e1', daOferta({ tipo: 'nota' })),
    ];
    expect(new Set([base, ...outras]).size).toBe(outras.length + 1);
    expect(marcaDaFrase('e1', daOferta({ lojas: [NORTE, CENTRO] }))).toBe(marcaDaFrase('e1', daOferta({ lojas: DUAS })));
    // O valor também é parte do que se assina, e a frase sem valor continua com a impressão de antes.
    const boleto = (valor: number) => marcaDaFrase('e1', daOferta({ tipo: 'boleto', limite: 10, valor }));
    expect(boleto(200_000)).not.toBe(boleto(500_000));
    expect(marcaDaFrase('e1', daOferta({ valor: null }))).toBe(base);
  });
});

describe('o boleto por foto com a frase assinada', () => {
  const a = { limite: 10, valorCentavos: 200_000 };
  const b = { centavos: 128_490, encaminhada: false, deQuemAssinou: true };

  it('entra dentro do valor e da quantidade, na foto de quem assinou; fora disso, ele pergunta e sabe por quê', () => {
    expect(porqueNaoPelaFrase(a, b, 9, false)).toBeNull();
    expect(porqueNaoPelaFrase(a, { ...b, centavos: 200_000 }, 0, false)).toBeNull();
    expect(porqueNaoPelaFrase(a, { ...b, centavos: 200_001 }, 0, false)).toBe('acima_do_valor');
    expect(porqueNaoPelaFrase(a, b, 10, false)).toBe('acima_do_limite');
    expect(porqueNaoPelaFrase(a, { ...b, encaminhada: true }, 0, false)).toBe('encaminhada');
    expect(porqueNaoPelaFrase(a, { ...b, deQuemAssinou: false }, 0, false)).toBe('outra_assinou');
    expect(porqueNaoPelaFrase(a, b, 0, true)).toBe('autorizacao_parada');
    // Sem valor lido, ou sem o valor da frase, não há o que comparar: ele pergunta.
    expect(porqueNaoPelaFrase(a, { ...b, centavos: 0 }, 0, false)).not.toBeNull();
    expect(porqueNaoPelaFrase({ ...a, valorCentavos: null }, b, 0, false)).not.toBeNull();
  });

  it('quem já usava continua por 30 dias, contados do dia em que a frase apareceu', () => {
    expect(ateQuandoComoAntes('2027-05-17')).toBe('2027-06-16');
    expect(emReais(200_000)).toBe('R$\u00a02.000,00');
  });
});

describe('o catálogo é fechado', () => {
  it('tem os cinco tipos da primeira leva, o boleto por foto e o entregador de fora, e nada além deles', () => {
    expect(Object.keys(CATALOGO)).toEqual([...TIPOS]);
    expect([...TIPOS]).toEqual(['religar', 'plano', 'impressao', 'teste', 'nota', 'boleto', 'de_fora']);
    for (const fora of ['entregador', 'pagar', 'cancelar', 'constructor', '__proto__', '', null, undefined, 1]) expect(ehTipo(fora)).toBe(false);
  });

  it('nenhuma porta publica ou leva dado de alguém, e a única que gasta, e por isso pede o PIN na conversa, espera o portão', () => {
    expect(TIPOS.map((t) => [t, CATALOGO[t].porta])).toEqual([
      ['religar', 'aplicativo_arrumar'], ['plano', 'pedido_de_plano'], ['impressao', 'reiniciar_impressao'], ['teste', 'imprimir_teste'], ['nota', 'consultar_nota'], ['boleto', 'anotar_boleto'], ['de_fora', 'fora_chamar'],
    ]);
    const portas = new Set<string>(TIPOS.map((t) => CATALOGO[t].porta));
    // As ações da conversa: tirando a de arrumar nos aplicativos (que aqui só religa) e a de chamar o de fora, nenhuma tem autorização.
    const doPin = Object.entries(ACOES).filter(([, a]) => a.nivel === 'pin').map(([k]) => k);
    expect(doPin.length).toBeGreaterThan(20);
    expect(doPin.filter((k) => portas.has(k))).toEqual(['fora_chamar']);
    expect(TIPOS.filter((t) => CATALOGO[t].soDepoisDaProva)).toEqual(['de_fora']);
    expect(Object.keys(ACOES).filter((k) => portas.has(k))).toEqual(['fora_chamar', 'aplicativo_arrumar']);
    expect(ACOES.aplicativo_arrumar.nivel).toBe('botao');
    for (const p of ['reiniciar_impressao', 'imprimir_teste', 'consultar_nota'] as const) expect(PROCEDIMENTOS[p].nivel).toBe('botao');
    // E o que as frases dizem: nenhuma promete o que não se autoriza.
    const proibido = /\bpag(?:ar|a|ue)\b|transferir|estorn|devolver|publicar|postar|apagar|excluir|senha|mensagem|e-mail|telefone|\bcpf\b|cliente|admitir|demitir|assinar/i;
    for (const t of SEM_VALOR) expect(`${CATALOGO[t].quando} ${CATALOGO[t].faz}`).not.toMatch(proibido);
    // O boleto anota "nas contas a pagar", e diz que pagar continua com a pessoa. Só ele e o de fora têm valor.
    expect(TIPOS.filter((t) => CATALOGO[t].valores)).toEqual(['boleto', 'de_fora']);
    expect(`${CATALOGO.boleto.quando} ${CATALOGO.boleto.faz}`.replace('nas contas a pagar', '')).not.toMatch(proibido);
    expect(CATALOGO.boleto.fica).toBe('Pagar continua com você.');
  });

  it('os limites e os dias são os do desenho, e o começo cabe neles', () => {
    expect(TIPOS.map((t) => [t, ...CATALOGO[t].limites])).toEqual([['religar', 3, 5, 10], ['plano', 1], ['impressao', 1, 2, 3, 5], ['teste', 1, 3, 5], ['nota', 5, 10, 20], ['boleto', 5, 10, 20], ['de_fora', 40, 60, 100]]);
    expect(CATALOGO.boleto.valores).toEqual([50_000, 100_000, 200_000, 500_000]);
    expect(CATALOGO.boleto.valores).toContain(CATALOGO.boleto.deInicio.valor);
    expect([...DIAS]).toEqual([30, 60, 90]);
    for (const t of TIPOS) {
      expect(CATALOGO[t].limites).toContain(CATALOGO[t].deInicio.limite);
      expect(DIAS).toContain(CATALOGO[t].deInicio.dias);
      expect(CATALOGO[t].versao).toBeGreaterThan(0);
    }
  });
});

describe('o que a data, o limite e os usos decidem', () => {
  const uso = (situacao: UsoParaContar['situacao'], d = HOJE, naoEra = false): UsoParaContar => ({ dia: d, situacao, naoEra });

  it('acaba quando o turno do último dia fecha, e o caixa esquecido não estica nada', () => {
    const fim = '2027-05-23';
    expect(aindaVale(fim, fim, null)).toBe(true);
    expect(aindaVale(fim, '2027-05-24', null)).toBe(false);
    expect(aindaVale(fim, '2027-05-24', '2027-05-23')).toBe(true); // a cozinha cheia à meia-noite
    expect(aindaVale(fim, '2027-05-24', '2027-05-24')).toBe(false); // o turno de hoje é outro
    expect(aindaVale(fim, '2027-05-25', '2027-05-23')).toBe(false); // o caixa que ficou aberto
    expect(situacaoDe({ ate: fim, fim: null }, '2027-05-24', '2027-05-23')).toBe('acaba');
    expect(situacaoDe({ ate: fim, fim: null }, '2027-05-24')).toBe('venceu');
  });

  it('a semana antes: no sétimo dia já é "acaba logo"', () => {
    expect(situacaoDe({ ate: '2027-05-24', fim: null }, HOJE)).toBe('acaba');
    expect(situacaoDe({ ate: '2027-05-25', fim: null }, HOJE)).toBe('valendo');
    expect(diasEntre(HOJE, '2027-05-24')).toBe(7);
  });

  it('o que não saiu e o que a pessoa dispensou devolvem o lugar no limite', () => {
    const usos = SITUACOES_DO_USO.map((s) => uso(s));
    expect(quantosUsou(usos, 'dia', HOJE)).toBe(5);
    expect(quantosUsou([uso('feito', '2027-05-01'), uso('feito', '2027-04-30')], 'mes', HOJE)).toBe(1);
    // Baixar o limite depois não apaga o que já saiu hoje.
    expect([5, 2].map((limite) => quantasDito('impressao', limite, [uso('feito'), uso('feito'), uso('feito')], 'valendo', HOJE))).toEqual(['3 de 5 hoje', '3, de até 2 hoje']);
  });

  it('duas falhas seguidas param; o que não teve resposta não soma nem apaga', () => {
    expect(falhasSeguidas([uso('falhou'), uso('sem_resposta'), uso('falhou'), uso('feito'), uso('falhou')])).toBe(2);
    expect(caiPelosUsos([uso('falhou'), uso('nao_saiu'), uso('falhou')], HOJE)).toBe('falhas');
    expect(caiPelosUsos([uso('falhou'), uso('feito'), uso('falhou')], HOJE)).toBeNull();
    expect(caiPelosUsos([uso('sem_resposta'), uso('sem_resposta')], HOJE)).toBeNull();
    expect(esperaResposta([uso('feito'), uso('sem_resposta')])).toBe(true);
    expect(esperaResposta([uso('saindo'), uso('feito')])).toBe(false);
  });

  it('dois "não era para fazer" em 30 dias param; o de 30 dias atrás não conta mais', () => {
    expect(caiPelosUsos([uso('feito', HOJE, true), uso('feito', '2027-04-18', true)], HOJE)).toBe('nao_era');
    expect(caiPelosUsos([uso('feito', HOJE, true), uso('feito', '2027-04-17', true)], HOJE)).toBeNull();
  });
});

describe('a chave', () => {
  const antes = { a: process.env.MISTER_AUTORIZACOES, e: process.env.EDGE_MODE };
  afterEach(() => {
    if (antes.a === undefined) delete process.env.MISTER_AUTORIZACOES;
    else process.env.MISTER_AUTORIZACOES = antes.a;
    if (antes.e === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes.e;
  });
  it('nasce desligada, liga só com "1" e nunca liga no servidor da loja', () => {
    delete process.env.EDGE_MODE;
    delete process.env.MISTER_AUTORIZACOES;
    expect(misterAutorizacoesLigado()).toBe(false);
    process.env.MISTER_AUTORIZACOES = 'true';
    expect(misterAutorizacoesLigado()).toBe(false);
    process.env.MISTER_AUTORIZACOES = '1';
    expect(misterAutorizacoesLigado()).toBe(true);
    process.env.EDGE_MODE = 'true';
    expect(misterAutorizacoesLigado()).toBe(false);
  });
});
