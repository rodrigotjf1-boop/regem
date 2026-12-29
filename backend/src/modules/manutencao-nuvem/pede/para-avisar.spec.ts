import type { EnvioLido } from '../../compras-prontas/envio/envio.banco';
import type { AjustesDaManutencao } from '../../manutencao/manutencao-dados';
import { naConta } from '../consertos/aparelhos-na-conta';
import type { AnotacaoLida } from '../consertos/consertos.leitura';
import { aparelhoDoDesenho, casoCom, comOEstadoEm, DO_DESENHO, lojaEm, MOMENTOS, O_NUMERO, passo, PEDIDO, PROTOCOLO, relogio } from '../luz/caso.teste-spec';
import type { LojaNaNuvem } from '../manutencao-nuvem.comum';
import type { EmpresaLida, OrcamentoLido } from '../orcamentos/orcamentos.leitura';
import type { OrcamentoDePe } from '../orcamentos/orcamentos-de-pe';
import { type ParaAvisar, paraAvisar } from './para-avisar';
import type { ParaPedir } from './pede.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

const HOJE = '2027-01-28';
const loja = lojaEm(HOJE);
const norte = lojaEm(HOJE, { id: 'norte', nome: 'Loja Norte' });
const NADA: ParaPedir = { lojas: [loja], perguntas: [], casos: [], orcamentos: [], envios: new Map(), aparelhos: [] };
const lido = (t: string | null | undefined) => t?.replace(/\u00a0/g, ' ');
const um = (p: Partial<ParaPedir>): ParaAvisar => {
  const saiu = paraAvisar({ ...NADA, ...p });
  expect(saiu).toHaveLength(1);
  return saiu[0];
};
/** Nada do que fica gravado para todos traz valor nem porcentagem, e nenhum texto manda trocar nem promete o que não é da loja. */
const semValorESemOrdem = (a: ParaAvisar) => {
  expect(`${a.titulo} ${a.texto}`).not.toMatch(/R\$|%/);
  expect(`${a.titulo} ${a.texto} ${a.comValor ?? ''}`).not.toMatch(/\btroque\b|vale a pena|compensa|têm? de pagar|vão pagar|você tem direito|abri o protocolo/i);
  expect(a.titulo).not.toMatch(/[.?!]$/);
  expect(a.texto).toMatch(/[.?]$/);
};

describe('a pergunta da queda', () => {
  const queda = { ...casoCom().queda, id: 'q', resposta: null };

  it('diz o que se viu, pergunta, e conta por que é pergunta; sai já, e uma vez por queda', () => {
    const a = um({ perguntas: [{ queda, loja }] });
    expect(a).toMatchObject({ que: 'queda', id: 'q', episodio: 'queda:q', lojaId: 'centro', desde: null, ate: null, momento: null, comValor: null, anotou: null });
    expect(a.titulo).toBe('O servidor da loja ficou sem sinal: terça, 26/01, das 21:32 às 21:51');
    expect(a.texto).toBe('Foi queda de luz? Algum aparelho não ligou de novo?\n\nA internet que cai também tira o servidor do ar. Por isso eu pergunto.');
    semValorESemOrdem(a);
  });

  it('diz se a loja está aberta agora: é o que deixa a pergunta sair a qualquer hora', () => {
    const p = { ...NADA, lojas: [loja, norte], perguntas: [{ queda, loja }] };
    expect([paraAvisar(p), paraAvisar(p, new Set(['norte'])), paraAvisar(p, new Set(['centro']))].map(([a]) => a.lojaAberta)).toEqual([false, false, true]);
  });

  it('com mais de uma loja, o nome vem na frente', () => {
    expect(um({ lojas: [loja, norte], perguntas: [{ queda, loja }] }).titulo).toBe('Loja Centro · o servidor da loja ficou sem sinal: terça, 26/01, das 21:32 às 21:51');
  });
});

describe('o caso da luz, momento a momento', () => {
  const noMomento = (qual: string): ParaAvisar[] => {
    const [, hoje, passos] = MOMENTOS.find(([m]) => m === qual)!;
    return paraAvisar({ ...NADA, casos: [comOEstadoEm(hoje, casoCom(passos))] });
  };

  it('avisa em cinco: falta pedir, a vistoria de hoje, ninguém veio, a resposta e o pagamento que venceram; e quando disseram não', () => {
    const avisa = MOMENTOS.filter(([m]) => noMomento(m).length).map(([m]) => m);
    expect(avisa).toEqual(['pedir', 'vistoria', 'passou', 'sem_resposta', 'negou', 'sem_pagamento']);
    expect(avisa.map((m) => [noMomento(m)[0].episodio, noMomento(m)[0].desde, noMomento(m)[0].ate])).toEqual([
      // O que a loja acabou de anotar sai na manhã seguinte.
      ['caso:caso:pedir', '2027-01-28', null],
      ['caso:caso:vistoria:2027-01-28', null, '2027-01-28'],
      ['caso:caso:passou:2027-01-28', '2027-01-28', null],
      ['caso:caso:sem_resposta:2027-02-12', '2027-01-29', null],
      ['caso:caso:negou:2027-02-12', '2027-02-13', null],
      ['caso:caso:sem_pagamento:2027-03-04', '2027-02-13', null],
    ]);
    for (const m of avisa) semValorESemOrdem(noMomento(m)[0]);
  });

  it('as frases: o último dia, o que a loja já pode fazer, e quem manda', () => {
    const [vistoria] = noMomento('vistoria');
    expect(vistoria.titulo).toBe('Freezer da batata: a vistoria é hoje');
    expect(vistoria.texto).toBe(
      `Hoje é o último dia para a distribuidora olhar o aparelho. O pedido saiu em quarta, 27/01, às 09:50. Protocolo ${PROTOCOLO}.\n\nSe ninguém vier até o fim do dia, amanhã a loja já pode consertar, sem pedir autorização.`,
    );
    expect(noMomento('passou')[0]).toMatchObject({
      titulo: 'Freezer da batata: ninguém veio olhar',
      texto: 'A loja já pode consertar, sem pedir autorização. O pedido continua valendo.\n\nGuarde as fotos, o orçamento e as peças trocadas: eles podem pedir.',
    });
    expect(noMomento('pedir')[0].texto).toBe(
      'Com o pedido de hoje, ela tem até quinta, 28/01 para vir olhar. Não conserte antes.\n\nO texto está pronto. Quem manda é uma pessoa da loja, pelo site ou pelo telefone deles. Eu guardo a cópia.',
    );
    expect(noMomento('sem_resposta')[0].texto).toMatch(/^Era até sexta, 12\/02\. Dá para reclamar na Ouvidoria deles\.\n\nO texto está pronto\./);
  });

  it('o papel que falta entregar vence os outros momentos, menos o "não"; e a foto não adia nada', () => {
    const papel = passo('pediram_papel', '2027-02-01', { nota: 'a nota fiscal' });
    const comPapel = casoCom([PEDIDO, O_NUMERO, passo('vistoria', '2027-01-28', { como: 'com_papel' }), papel]);
    const a = um({ casos: [comOEstadoEm('2027-02-03', comPapel)] });
    expect(a).toMatchObject({ episodio: 'caso:caso:papel:2027-02-01', desde: '2027-02-02', momento: 'papel', titulo: 'Freezer da batata: falta entregar um papel' });
    expect(a.texto).toBe('Desde segunda, 01/02, a conta deles está parada. Passando de 90 dias assim, eles podem dizer não.\n\nQuando entregarem, anote o dia em Tarefas › Manutenção: a conta deles volta a andar.');

    const comFoto = casoCom([PEDIDO, O_NUMERO, passo('foto', '2027-01-29', { como: 'visor', fotoRef: '/m/1.jpg' })]);
    expect(um({ casos: [comOEstadoEm('2027-01-29', comFoto)] }).desde).toBe('2027-01-28');
  });
});

describe('os orçamentos', () => {
  const empresa = (nome: string, mais: Partial<EmpresaLida> = {}): EmpresaLida => ({
    id: nome,
    fornecedorId: `f-${nome}`,
    nome,
    rascunhoId: `r-${nome}`,
    precoCentavos: null,
    vemEm: null,
    inclui: null,
    naoFaz: false,
    anotadoEm: mais.precoCentavos !== undefined || mais.naoFaz ? loja.agora - 60_000 : null,
    anotadoPor: null,
    anotadoPorNome: null,
    escolhidaEm: null,
    escolhidaPorNome: null,
    ...mais,
  });
  const orcamento = (empresas: EmpresaLida[], ate: string | null = '2027-02-10', que: 'servico' | 'aparelho' = 'servico', onde: LojaNaNuvem = loja): OrcamentoDePe =>
    ({ o: { id: 'o', ate, empresas }, de: { que, id: 's', nome: 'Coifa e duto', loja: onde }, vale: true }) as unknown as OrcamentoDePe;
  const mandada = (nome: string, mais: Record<string, unknown>): [string, EnvioLido] => [
    `r-${nome}`,
    {
      id: `${nome.toLowerCase().replace(/\W/g, '')}-envio-1`, rascunhoId: `r-${nome}`, numero: 9, versao: 1, lojaId: 'centro', fornecedor: { id: 'f', nome, telefone: null }, situacao: 'mandado', canal: 'whatsapp', para: '', contato: null,
      texto: '', quem: { id: 'ana', nome: 'Ana' }, motivo: null, reservadoEm: new Date(loja.agora - 3_600_000).toISOString(), responderAte: new Date(loja.agora + 3_600_000).toISOString(), respondidoEm: null, respostas: [], ...mais,
    } as unknown as EnvioLido,
  ];
  const respondeu = { respondidoEm: new Date(loja.agora - 60_000).toISOString() };
  const calou = { responderAte: new Date(loja.agora - 60_000).toISOString() };
  const doDesenho = [
    empresa('Exaustec', { precoCentavos: 98_000, vemEm: '2027-02-09', anotadoPor: 'marina', anotadoEm: loja.agora - 120_000 }),
    empresa('Duto Limpo', { precoCentavos: 115_000, vemEm: '2027-02-06', inclui: 'R$ 1.150 com laudo, troque já', anotadoPor: 'ana' }),
    empresa('Coifa & Cia'),
  ];

  it('os que chegaram: o preço e o dia de cada um só para quem vê valores, e quem anotou por último não recebe', () => {
    const a = um({ orcamentos: [orcamento(doDesenho)] });
    expect(a).toMatchObject({ que: 'chegaram', id: 'o', episodio: 'orcamento:o:chegaram:2', titulo: 'Coifa e duto: 2 orçamentos chegaram', ate: '2027-02-10', anotou: 'ana', desde: null });
    expect(a.texto).toBe('Compare e escolha em Tarefas › Manutenção › Agenda.');
    // O que a empresa escreveu não vai na mensagem: é só o que a loja anotou.
    expect(lido(a.comValor)).toBe(
      '• Exaustec: R$ 980,00, pode vir em terça, 09/02\n• Duto Limpo: R$ 1.150,00, pode vir em sábado, 06/02\n\nCoifa & Cia ainda não respondeu. O prazo é quarta, 10/02. Quem escolhe é você.',
    );
    semValorESemOrdem(a);
    expect(lido(um({ orcamentos: [orcamento([empresa('Exaustec', { precoCentavos: 0 })], null, 'aparelho')] }).comValor)).toBe('• Exaustec: não cobra\n\nQuem escolhe é você.');
    expect(um({ orcamentos: [orcamento([doDesenho[0]], null, 'aparelho')] }).texto).toBe('Compare e escolha em Tarefas › Manutenção › Aparelhos.');
  });

  it('cada novidade é outro aviso: mais um preço, outra resposta para ler, outra que calou, outro dia', () => {
    const chave = (empresas: EmpresaLida[], envios: [string, EnvioLido][] = []) => um({ orcamentos: [orcamento(empresas)], envios: new Map(envios) }).episodio;
    expect([chave([doDesenho[0]]), chave(doDesenho)]).toEqual(['orcamento:o:chegaram:1', 'orcamento:o:chegaram:2']);
    const [a, b] = [empresa('Exaustec'), empresa('Duto Limpo')];
    const uma = chave([a, b], [mandada('Exaustec', respondeu)]);
    const duas = chave([a, b], [mandada('Exaustec', respondeu), mandada('Duto Limpo', respondeu)]);
    expect([uma, duas]).toEqual(['orcamento:o:falta_anotar:exaustec', 'orcamento:o:falta_anotar:dutolimp-exaustec']);
    // A mesma mensagem que continua sem resposta é a mesma novidade; a segunda que calou, outra.
    expect(chave([a, b], [mandada('Exaustec', calou)])).toBe('orcamento:o:sem_resposta:exaustec');
    expect(chave([a, b], [mandada('Exaustec', calou), mandada('Duto Limpo', calou)])).toBe('orcamento:o:sem_resposta:dutolimp-exaustec');

    const vem = um({ orcamentos: [orcamento([empresa('Exaustec', { precoCentavos: 98_000, vemEm: '2027-01-29', escolhidaEm: 1 })])] });
    expect(vem).toMatchObject({ que: 'dia_marcado', episodio: 'orcamento:o:dia_marcado:2027-01-29', ate: '2027-01-29', titulo: 'Coifa e duto: Exaustec vem amanhã', texto: 'O dia anotado é sexta, 29/01. Confirme a hora com a empresa.', comValor: null });
    semValorESemOrdem(vem);
  });

  it('a resposta para ler e a que não veio dizem o que fazer', () => {
    const leia = um({ orcamentos: [orcamento([empresa('Exaustec')])], envios: new Map([mandada('Exaustec', respondeu)]) });
    expect([leia.titulo, leia.texto]).toEqual(['Coifa e duto: Exaustec respondeu', 'Leia a resposta e anote o preço e o dia em Tarefas › Manutenção › Agenda.']);
    const calada = um({ orcamentos: [orcamento([empresa('Exaustec')])], envios: new Map([mandada('Exaustec', calou)]) });
    expect([calada.titulo, calada.texto]).toEqual(['Coifa e duto: Exaustec não respondeu', 'Telefone, ou peça a outra empresa.']);
    for (const a of [leia, calada]) semValorESemOrdem(a);
  });

  it('o ajuste da loja diz se o gerente vê quanto custou', () => {
    const queMostra = lojaEm(HOJE, { ajustes: { ...loja.ajustes, gerenteVeValor: true } as AjustesDaManutencao });
    expect(um({ orcamentos: [orcamento(doDesenho)] }).gerenteVe).toBe(false);
    expect(um({ lojas: [queMostra], orcamentos: [orcamento(doDesenho, null, 'servico', queMostra)] }).gerenteVe).toBe(true);
  });
});

describe('consertar ou trocar', () => {
  let ordem = 0;
  const anota = (tipo: AnotacaoLida['tipo'], dia: string, mais: Partial<AnotacaoLida> = {}): AnotacaoLida =>
    ({ id: `a${++ordem}`, ordem, aparelhoId: 'molhos', tipo, dia, valorCentavos: null, peca: null, pedidoId: null, decisao: null, pct: null, desfazId: null, por: 'marina', porNome: 'Marina', em: relogio.instante(dia, '10:00'), ...mais }) as AnotacaoLida;
  const consertos = DO_DESENHO.AP.find((a: any) => a.id === 'molhos').cons.map(([dia, valorCentavos, peca]: [string, number, string]) => anota('conserto', dia, { valorCentavos, peca }));
  const novo = anota('preco_novo', '2027-01-20', { valorCentavos: 520_000, por: 'ana' });
  const oDeAgora = { id: 'o', lojaId: 'centro', aparelhoId: 'molhos', servicoId: null, encerradoEm: null, criadoEm: relogio.instante('2027-01-26', '10:00'), empresas: [
    { id: 'e', nome: 'Frio Total', precoCentavos: 148_000, anotadoEm: relogio.instante('2027-01-27', '11:15'), anotadoPor: 'marina', escolhidaEm: null },
  ] } as unknown as OrcamentoLido;
  const conta = (anotacoes: AnotacaoLida[], orcamentos: OrcamentoLido[] = [oDeAgora], onde = loja) => ({
    aparelhos: [naConta({ aparelho: aparelhoDoDesenho('molhos'), loja: onde, anotacoes, terminados: [], orcamentos, fora: 3, casoId: null })],
  });

  it('a conta do desenho: o valor e a porcentagem só no texto de quem vê, e a decisão é da pessoa', () => {
    const a = um(conta([...consertos, novo]));
    expect(a).toMatchObject({ que: 'conta', id: 'molhos', episodio: 'conta:molhos:sem', titulo: 'Geladeira dos molhos: consertar ou trocar', desde: null, ate: null, anotou: 'marina' });
    expect(a.texto).toBe(
      'Os consertos de 2 anos chegaram ao limite que a loja marcou. A conta está na ficha do aparelho, em Tarefas › Manutenção › Aparelhos.\n\nNão sei se o próximo conserto vem em um mês ou em dois anos. A decisão é sua.',
    );
    expect(lido(a.comValor)).toBe(
      'Com o conserto de agora, os consertos de 2 anos somam R$ 2.770,00. É 53% do preço de um novo igual, R$ 5.200,00.\n\nNão sei se o próximo conserto vem em um mês ou em dois anos. A decisão é sua.',
    );
    semValorESemOrdem(a);
  });

  it('quem decidiu não é perguntado de novo; quando a conta passa do que era, é outro aviso', () => {
    const decidiu = anota('decisao', '2027-01-27', { id: 'd1', decisao: 'consertar', pct: 53, em: relogio.instante('2027-01-27', '12:00') });
    expect(paraAvisar({ ...NADA, ...conta([...consertos, novo, decidiu]) })).toEqual([]);
    // O conserto feito encerra o orçamento de agora: a conta passa a ser só a dos consertos.
    const outro = anota('conserto', '2027-01-28', { valorCentavos: 180_000, por: 'ana' });
    expect(um(conta([...consertos, novo, decidiu, outro]))).toMatchObject({ episodio: 'conta:molhos:d1', anotou: 'ana' });
  });

  it('o preço que falta e o preço velho aparecem na frase; abaixo do limite, ou sem o preço de um novo, nada sai', () => {
    const semPreco = anota('conserto', '2026-12-01');
    expect(lido(um(conta([...consertos, semPreco, novo])).comValor)).toMatch(/^Com o conserto de agora, os consertos de 2 anos somam R\$ 2\.770,00 ou mais, porque falta o preço de algum\. É pelo menos 53% do preço de um novo igual, R\$ 5\.200,00\.\n/);
    const velho = anota('preco_novo', '2026-05-20', { valorCentavos: 200_000 });
    expect(lido(um(conta([...consertos, velho], [])).comValor)).toMatch(/^Os consertos de 2 anos somam R\$ 1\.290,00\. É 64% do preço de um novo igual, R\$ 2\.000,00\. Este preço é de 20\/05\/2026\. Ainda é esse\?\n/);
    expect(paraAvisar({ ...NADA, ...conta([...consertos, novo], []) })).toEqual([]);
    expect(paraAvisar({ ...NADA, ...conta(consertos) })).toEqual([]);
  });
});
