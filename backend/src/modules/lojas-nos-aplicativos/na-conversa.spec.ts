import type { Aplicativo, Assunto, Guardado, Visto } from './achado';
import type { BebidaNaTela, QuadroDaBebida } from './bebida/bebida.service';
import type { Fatos } from './cancelamentos/contestar';
import { gavetaDe, linhaDe, quadroDos } from './cancelamentos/linha-do-cancelamento';
import type { Contexto } from './linha-do-achado';
import {
  acharLinha, acharPedido, arrumarNaConversa, bebidaNaConversa, cancelamentoNaConversa, cancelamentosNaConversa, O_QUE_ANOTAR, O_QUE_ARRUMAR, prontoDaLinha, prontoParaAcertar, prontoParaAnotar, prontoParaArrumar,
  qualAplicativo, type OQueArrumar, type Pronto, type SemPronto,
} from './na-conversa';
import { montarQuadro, type Quadro } from './quadro';

// AS LOJAS NOS APLICATIVOS NA CONVERSA (AP5), sobre a mesma resposta que a tela recebe, no dia do desenho aprovado: segunda, 11/01/2027, 11:10.

const HOJE = '2027-01-11';
const AGORA = new Date(`${HOJE}T11:10:00-03:00`);
const iso = (hhmm: string, dia = HOJE): string => new Date(`${dia}T${hhmm}:00-03:00`).toISOString();
const real = (v: unknown): string => JSON.stringify(v).replace(/\u00a0/g, ' ');
const [CENTRO, NORTE] = ['centro', 'norte'];
let n = 0;
const achado = (lojaId: string, assunto: Assunto, apps: Aplicativo[], alvo: string, visto: Visto, g: Partial<Guardado> = {}): Guardado[] =>
  apps.map((aplicativo) => ({
    id: `a${++n}`, lojaId, aplicativo, assunto, alvo, produtoId: ['loja', 'semana'].includes(alvo) || /^\d/.test(alvo) ? null : alvo, situacao: 'aberto', visto,
    leituraEm: iso('11:08'), abertoEm: iso('11:05'), quietoAte: null, quietoEm: null, mudeiEm: null, ...g,
  }));
const ACHADOS: Guardado[] = [
  ...achado(CENTRO, 'preco', ['99food'], 'salada', { nome: 'Salada com frango', noRegem: 3000, noApp: 2800 }, { situacao: 'proposito', quietoEm: iso('15:00', '2026-12-14') }),
  ...achado(CENTRO, 'feriado', ['ifood'], '2027-01-25', { nome: 'Aniversário da cidade', dia: '2027-01-25', ate: null, fechaTudo: false, abre: '11:00', fecha: '16:00', fechaDeSempre: '23:00', pausoSozinho: true }),
  ...achado(CENTRO, 'foto', ['ifood', '99food'], 'pernil', { nome: 'Sanduíche de pernil' }),
  ...achado(CENTRO, 'preco', ['99food'], 'parmeg', { nome: 'Filé à parmegiana', noRegem: 4690, noApp: 4490, chave: 'k1' }),
  ...achado(CENTRO, 'voltou', ['ifood', '99food'], 'suco', { nome: 'Suco de laranja', porque: 'estoque', desde: iso('10:05') }),
  ...achado(CENTRO, 'sem_estoque', ['99food', 'ifood'], 'pudim', { nome: 'Pudim da casa', porque: 'estoque', desde: iso('10:20') }),
  ...achado(NORTE, 'sem_estoque', ['ifood'], 'pudimdeleite', { nome: 'Pudim de leite', porque: 'estoque', desde: iso('10:20') }),
  ...achado(NORTE, 'tv', ['regemboard'], 'batata', { nome: 'Batata frita grande', porque: 'canal', desde: iso('10:40'), leuEm: iso('10:30') }),
  ...achado(NORTE, 'loja_fechada', ['ifood'], 'loja', { dia: HOJE, deviaAbrir: '11:00', la: 'fechada', vendeNoTurno: 64000 }),
];
const quadro = (presidente = true, mais: { temFoto?: boolean; indo?: boolean; pedido?: Contexto['pedido'] } = {}): Quadro =>
  montarQuadro({
    lojas: [
      { id: CENTRO, nome: 'Loja Centro', naHora: true, ligados: ['ifood', '99food', 'regemboard'], lugares: [{ lugar: 'ifood', situacao: 'aberto' }, { lugar: '99food', situacao: 'aberto' }] },
      { id: NORTE, nome: 'Loja Norte', naHora: true, ligados: ['ifood', 'regemboard'], lugares: [{ lugar: 'ifood', situacao: 'fechado' }] },
    ],
    achados: ACHADOS, leituras: [{ lojaId: CENTRO, lugar: 'ifood', oQue: 'cardapio', lidoEm: iso('11:08'), falhou: false }], semLeitura: [], pausa: null,
    contexto: {
      agora: AGORA, presidente, colaboradorId: null, vendas: () => null, andamento: () => (mais.indo ? ({ como: 'indo', frase: 'Pedi agora. Esperando a resposta.', em: iso('11:09') } as never) : null),
      quemDisse: () => null, temFoto: () => mais.temFoto ?? true, proximaAbertura: () => null, pedido: mais.pedido,
    },
  });

describe('o que há para arrumar', () => {
  it('cada coisa com o lugar, o erro, o que pesa em número e o jeito de arrumar', () => {
    const { ok, dados } = arrumarNaConversa(quadro());
    const l = dados.diferente as Record<string, unknown>[];
    expect([ok, dados.quantos, l.length, dados.onde]).toEqual([true, 8, 8, 'Delivery › Gestão do catálogo › Arrumar nos aplicativos']);
    expect(l.find((x) => x.item === 'A loja está fechada')).toMatchObject({ loja: 'Loja Norte', onde: 'iFood', quantoPesa: { valor: 640, moeda: 'BRL' }, comoSeArruma: 'com um toque: aplicativo_arrumar' });
    expect(l.find((x) => x.item === 'Filé à parmegiana')).toMatchObject({ precoNoCadastro: 46.9, precoNoAplicativo: 44.9, moeda: 'BRL', comoSeArruma: 'só o presidente, com o PIN: aplicativo_acertar' });
    const feriado = l.find((x) => String(x.item).startsWith('Aniversário'))!;
    expect(feriado.comoSeArruma).toBe('só no Portal do iFood, e quem entra é a pessoa');
    expect((feriado.passoAPasso as string[]).length).toBeGreaterThan(1);
    expect(dados).toMatchObject({ dePropositoQuantos: 1, deProposito: [{ item: 'Salada com frango' }] });
  });

  it('o gerente não recebe valor nenhum, nem o preço', () => {
    const l = real(arrumarNaConversa(quadro(false)));
    expect(l).not.toMatch(/R\$|"valor"|precoNo|46\.9|44\.9|BRL/);
    expect(l).toContain('Pudim da casa');
  });
});

describe('qual item a pessoa quis dizer', () => {
  const acha = (item: string, oQue: OQueArrumar | 'acertar' = 'arrumar', aplicativo: string | null = null, q = quadro()): string => {
    const r = acharLinha(q.linhas, { oQue, item, aplicativo });
    return 'erro' in r ? r.erro : `${r.assunto} ${r.nome}`;
  };

  it('pelo nome, inteiro ou em parte, sem acento, e a loja pelo nome dela', () => {
    expect([acha('Pudim da casa'), acha('pudim de leite'), acha('o suco'), acha('file a parmegiana', 'acertar'), acha('o preço do filé', 'acertar'), acha('Horário da semana', 'ja_mudei'), acha('aniversário', 'ja_mudei')]).toEqual([
      'sem_estoque Pudim da casa', 'sem_estoque Pudim de leite', 'voltou Suco de laranja', 'preco Filé à parmegiana', 'preco Filé à parmegiana',
      'Não há nada assim entre o que está diferente nos aplicativos agora. Consulte aplicativos_da_loja, com assunto arrumar, e diga o que está lá.', 'feriado Aniversário da cidade, 25/01',
    ]);
    // "A Loja Norte" é a loja fechada, e não a batata nem o pudim dela.
    expect([acha('Loja Norte'), acha('a loja fechada'), acha('a loja', 'hoje_nao_abre'), acha('Norte', 'arrumar', 'iFood')]).toEqual(Array(4).fill('loja_fechada A loja está fechada'));
  });

  it('com mais de um, quem escolhe é a pessoa; vazio também', () => {
    expect(acha('pudim')).toBe('Há mais de um: Pudim da casa no iFood e na 99, Loja Centro; Pudim de leite no iFood, Loja Norte. Pergunte qual, e mande o item e o aplicativo.');
    expect(acha('')).toMatch(/^Há mais de um: /);
    expect(acha('pudim', 'arrumar', '99')).toBe('sem_estoque Pudim da casa');
  });

  it('o que não se faz assim volta com o caminho certo', () => {
    expect(acha('Filé à parmegiana')).toContain('preço e foto são do presidente, com o PIN. Proponha aplicativo_acertar');
    expect(acha('Aniversário da cidade')).toMatch(/só muda no Portal do iFood, e quem entra é a pessoa\. Mostre o passo a passo: .+ Quando ela disser que mudou, proponha ja_mudei\./);
    expect(acha('Pudim da casa', 'deixar_pausado')).toContain('pergunte quantos tem, e proponha movimentar_estoque com o saldo contado');
    expect(acha('Salada com frango', 'acertar')).toContain('já foi dito que é de propósito');
    // "A loja", sem outro nome, depois de "hoje não abre": o caminho, e não um "não há nada".
    const calada = quadro().linhas.filter((l) => l.assunto === 'loja_fechada').map((l) => ({ ...l, nivel: 'quieto' as const }));
    if (!calada.length) throw new Error('a cena não tem a loja fechada');
    expect((acharLinha(calada, { oQue: 'ate_eu_dizer', item: 'a loja', aplicativo: null }) as { erro: string }).erro).toContain('voltar_a_avisar');
    expect([acha('Salada com frango', 'voltar_a_avisar'), acha('Pizza portuguesa', 'voltar_a_avisar')]).toEqual([
      'preco Salada com frango', 'Não há nada assim entre o que é de propósito. Consulte aplicativos_da_loja, com assunto arrumar, e diga o que está lá.',
    ]);
    expect(acha('Pudim da casa', 'arrumar', 'Rappi')).toBe('Este aplicativo o Regem não confere. São o iFood, a 99, o totem e a TV.');
  });

  it('o aplicativo como a pessoa escreve', () => {
    expect(['iFood', 'no ifood', '99', 'a 99Food', 'totem', 'na TV', '', null, 'Keeta'].map(qualAplicativo)).toEqual(['ifood', 'ifood', '99food', '99food', 'gogem', 'regemboard', null, null, undefined]);
  });
});

describe('o que a mensagem mostra antes do sim', () => {
  const da = (nome: string, q = quadro()) => q.linhas.find((l) => l.nome === nome)!;
  const pronto = (r: Pronto | SemPronto): string[] => ('erro' in r ? [r.erro] : [r.titulo, ...r.linhas]);

  it('cada pedido de um toque', () => {
    const caso = (nome: string, oQue: OQueArrumar) => pronto(prontoParaArrumar(da(nome), oQue));
    expect(caso('A loja está fechada', 'arrumar')).toEqual(['Abrir a Loja Norte no iFood', 'Devia ter aberto às 11:00.']);
    expect(caso('A loja está fechada', 'hoje_nao_abre')).toEqual(['Não perguntar mais hoje por que a Loja Norte está fechada no iFood', 'Quando ela abrir de novo, eu volto a conferir.']);
    expect(caso('A loja está fechada', 'ate_eu_dizer')).toEqual(['Guardar que por enquanto a Loja Norte não usa o iFood', 'Volto a olhar quando ela abrir lá, ou quando você disser.']);
    expect(caso('Pudim da casa', 'arrumar')).toEqual(['Pausar Pudim da casa no iFood e na 99', 'Na Loja Centro.', 'Acabou às 10:20 e continua à venda.']);
    expect(caso('Suco de laranja', 'arrumar')[0]).toBe('Religar Suco de laranja no iFood e na 99');
    expect(caso('Suco de laranja', 'deixar_pausado')).toEqual(['Deixar Suco de laranja pausado hoje no iFood e na 99', 'Na Loja Centro.', 'Voltou ao estoque às 10:05 e segue pausado.', 'Amanhã, se continuar assim, eu pergunto de novo.']);
    expect(caso('Batata frita grande', 'arrumar')[0]).toBe('Tirar Batata frita grande da TV');
    expect(caso('Filé à parmegiana', 'de_proposito_30_dias')).toEqual(['Guardar que é de propósito: Filé à parmegiana na 99', 'Na Loja Centro.', 'O preço está diferente do cadastro.', 'Vale por 30 dias, e depois eu pergunto de novo.']);
    expect(caso('Aniversário da cidade, 25/01', 'ja_mudei')[0]).toBe('Anotar que você já mudou no Portal do iFood: Aniversário da cidade, 25/01');
  });

  it('guarda os achados que a mensagem mostrou, e a loja deles', () => {
    const l = da('Pudim da casa');
    expect(prontoParaArrumar(l, 'arrumar')).toMatchObject({ ditado: { faz: 'arrumar', oQue: 'arrumar', ids: l.ids, lojaId: CENTRO }, lojaId: CENTRO, alvo: `arrumar:${l.id}` });
    expect(l.ids.length).toBe(2);
  });

  it('o que já foi pedido não se pede outra vez', () => {
    expect(pronto(prontoParaArrumar(da('Pudim da casa', quadro(true, { indo: true })), 'arrumar'))[0]).toContain('já foi pedido.');
    expect(pronto(prontoParaAcertar(da('Filé à parmegiana', quadro(true, { indo: true }))))[0]).toContain('já foi pedido.');
  });

  it('o preço mostra o de hoje e o que vai ficar; a foto, só a que já está no Regem', () => {
    const filé = da('Filé à parmegiana');
    expect(pronto(prontoParaAcertar(filé)).map((t) => t.replace(/\u00a0/g, ' '))).toEqual(['Acertar o preço de Filé à parmegiana na 99', 'Na Loja Centro.', 'Hoje o cliente vê R$ 44,90.', 'Vai ver R$ 46,90, o preço do cadastro.']);
    expect(prontoParaAcertar(filé)).toMatchObject({ ditado: { faz: 'preco', id: filé.id, de: 4490, para: 4690, lojaId: CENTRO } });
    expect(pronto(prontoParaAcertar(da('Sanduíche de pernil')))).toEqual(['Pôr a foto de Sanduíche de pernil no iFood e na 99', 'Na Loja Centro.', 'Vai a foto que já está no Regem.']);
    expect(prontoParaAcertar(da('Sanduíche de pernil', quadro(true, { temFoto: false })))).toMatchObject({ erro: expect.stringContaining('tirada de verdade'), rota: '/catalogo?aba=aplicativos' });
    // Ao gerente o preço não chega, e sem ele não há o que propor.
    expect(prontoParaAcertar(da('Filé à parmegiana', quadro(false)))).toEqual({ erro: 'O preço no aplicativo é com o presidente.' });
  });

  it('o que é do presidente: pedir a ele pela tela, só quando ele recebe', () => {
    const erro = (pedido?: Contexto['pedido']) => (prontoDaLinha(da('Filé à parmegiana', quadro(false, { pedido })), 'de_proposito', false) as SemPronto).erro;
    const daConta = 'Filé à parmegiana: preço, foto e horário são com o presidente. ';
    expect([erro(), erro({ pode: () => true, de: () => null }), erro({ pode: () => true, de: () => ({ id: 'g1', nome: 'Gil', em: iso('10:20') }) })]).toEqual([
      `${daConta}Fale com ele.`, `${daConta}Dá para pedir a ele pela tela, em Delivery › Gestão do catálogo › Arrumar nos aplicativos.`, `${daConta}O pedido já está com ele.`,
    ]);
  });

  it('todo pedido de um toque cabe em algum assunto', () => {
    const feitos = O_QUE_ARRUMAR.filter((oQue) => quadro().linhas.some((l) => !('erro' in acharLinha([l], { oQue, item: l.nome, aplicativo: null }))));
    expect(feitos).toEqual([...O_QUE_ARRUMAR]);
  });
});

describe('os cancelamentos', () => {
  const em = (dia: string, hora: string): string => iso(hora, `2027-01-${dia}`);
  const pedido = (numero: string, dia: string, entrou: string, cancelou: string, centavos: number, mais: Partial<Fatos> = {}): Fatos => ({
    pedidoId: `pedido-${numero}`, numero, canal: 'ifood', lojaId: CENTRO, loja: 'Loja Centro', fuso: 'America/Sao_Paulo', centavos, entrouEm: em(dia, entrou), aceitoEm: em(dia, entrou), prontoEm: null, saiuEm: null,
    levou: null, entregueEm: null, comCodigo: false, canceladoEm: em(dia, cancelou), quemCancelou: 'aplicativo', aLojaDisse: null, disputa: null, chegandoEm: null, chat: null, gemeo: null, atendeu: null, marca: null, ...mais,
  });
  const marca = (m: Partial<NonNullable<Fatos['marca']>>): NonNullable<Fatos['marca']> => ({
    versao: 3, motivoDito: null, largadoEm: null, contestadoEm: null, protocolo: null, resposta: null, respostaMotivo: null, respondidoEm: null, voltouEm: null, centavos: null, ...m,
  });
  const RECUSOU = pedido('4755', '05', '18:32', '19:20', 11890, {
    prontoEm: em('05', '18:58'), saiuEm: em('05', '19:06'), levou: 'loja', disputa: { pediuEm: em('05', '19:12'), fim: 'recusou', recusouEm: em('05', '19:16') },
  });
  const NAO_RECEBEU = pedido('2207', '09', '12:20', '13:10', 5800, { canal: '99food', prontoEm: em('09', '12:41'), saiuEm: em('09', '12:47'), levou: 'loja', entregueEm: em('09', '12:58'), comCodigo: true });
  const EM_ANALISE = pedido('4801', '08', '11:40', '12:20', 7190, { quemCancelou: 'loja', aLojaDisse: 'cliente', marca: marca({ contestadoEm: '2027-01-09', centavos: 7190 }) });
  const ACEITO = pedido('4702', '02', '19:30', '20:15', 9420, { disputa: RECUSOU.disputa, marca: marca({ contestadoEm: '2027-01-04', resposta: 'aceitou', respondidoEm: em('06', '10:00'), centavos: 9420 }) });
  const fatos = [RECUSOU, NAO_RECEBEU, EM_ANALISE, ACEITO];
  const lista = (presidente = true) => quadroDos(fatos, [], '2026-10-13', AGORA, presidente, true);
  const gaveta = (f: Fatos, presidente = true) => gavetaDe(f, AGORA, presidente);
  const anota = (f: Fatos, p: Partial<Parameters<typeof prontoParaAnotar>[1]>): string[] => {
    const r = prontoParaAnotar(gaveta(f), { oQue: 'contestei', dia: null, protocolo: null, motivo: null, ...p }, { id: CENTRO });
    return 'erro' in r ? [r.erro] : [r.titulo, ...r.linhas];
  };

  it('o que espera e o resto, com o valor em número e quem contesta de verdade', () => {
    const { dados } = cancelamentosNaConversa(lista());
    expect((dados.pedidosQueEsperam as { pedido: string }[]).map((p) => p.pedido)).toEqual(expect.arrayContaining(['4755', '2207']));
    expect(real(dados)).toContain('"pedido":"4755","aplicativo":"iFood"');
    expect(real(dados)).toContain('"valor":118.9,"moeda":"BRL"');
    expect(dados.quemContesta).toBe('A pessoa, no Portal do iFood ou no aplicativo da 99. O Regem só guarda a prova, conta o prazo e escreve o texto.');
    expect(real(cancelamentosNaConversa(lista(false)))).not.toMatch(/R\$|"valor"|118/);
  });

  it('um pedido: a prova com a hora e o texto pronto, sem nada do cliente', () => {
    const { dados } = cancelamentoNaConversa(gaveta(RECUSOU));
    expect(dados).toMatchObject({ pedido: '4755', onde: 'Atendimento › Mais › Cancelamentos para contestar' });
    expect(String(dados.textoProntoParaCopiar)).toContain('4755');
    expect((dados.prova as unknown[]).length).toBeGreaterThan(2);
    expect(real(dados)).not.toMatch(/telefone|endereço do cliente|undefined|null/i);
  });

  it('acha pelo número, e pergunta quando há dois iguais', () => {
    const linhas = lista().linhas;
    const acha = (numero: string, aplicativo: string | null = null, l = linhas) => {
      const r = acharPedido(l, { numero, aplicativo });
      return 'erro' in r ? r.erro : r.id;
    };
    expect([acha('o 4755'), acha('#2207', '99'), acha('nº 4755', 'iFood')]).toEqual(['pedido-4755', 'pedido-2207', 'pedido-4755']);
    expect([acha(''), acha('9999'), acha('4755', '99')]).toEqual([
      'Falta o número do pedido. Pergunte, ou consulte aplicativos_da_loja, com assunto cancelamentos.',
      'Não achei o pedido 9999 entre os cancelados dos últimos 90 dias que esta pessoa vê. Confirme o número.',
      'Não achei o pedido 4755 entre os cancelados dos últimos 90 dias que esta pessoa vê. Confirme o número.',
    ]);
    const gemeo = linhaDe({ ...NAO_RECEBEU, pedidoId: 'outro', numero: '4755' }, AGORA, true);
    expect(acha('4755', null, [...linhas, gemeo])).toMatch(/^Há mais de um pedido 4755: iFood, cancelado em .+; 99, cancelado em .+\. Pergunte de qual aplicativo é\.$/);
  });

  it('"contestei" anota o que a pessoa fez, no dia que ela disse, dentro do prazo', () => {
    const [titulo, prazo] = anota(RECUSOU, {});
    expect(titulo).toBe('Anotar que você contestou o pedido 4755 hoje');
    expect(prazo).toContain('14/01');
    expect(anota(RECUSOU, { dia: '2027-01-10', protocolo: 'A-77' })).toEqual(['Anotar que você contestou o pedido 4755 em 10/01', 'Protocolo: A-77.']);
    expect(anota(RECUSOU, { dia: '2027-01-12' })).toEqual(['O dia tem de ser hoje ou antes. Confirme com a pessoa.']);
    expect(anota(RECUSOU, { dia: '2027-02-30' })).toEqual(['O dia vai como AAAA-MM-DD. Confirme com a pessoa.']);
    expect(anota(RECUSOU, { dia: '2027-01-02' })[0]).toMatch(/^Este pedido se contesta de 05\/01 a /);
  });

  it('a resposta, o dinheiro e o desfazer só onde cabem', () => {
    expect(anota(EM_ANALISE, { oQue: 'aceitou' })[0]).toBe('Anotar que o iFood aceitou a contestação do pedido 4801');
    expect(anota(EM_ANALISE, { oQue: 'nao_aceitou', motivo: 'fora do prazo.' })).toEqual(['Anotar que o iFood não aceitou a contestação do pedido 4801', 'Motivo: fora do prazo.']);
    expect(anota(ACEITO, { oQue: 'voltou', dia: '2027-01-10' })).toEqual(['Anotar que o dinheiro do pedido 4702 voltou em 10/01', 'O Regem não vê o repasse: vale o que você conferiu.']);
    expect(anota(RECUSOU, { oQue: 'deixar_para_la' })[0]).toBe('Deixar para lá o pedido 4755');
    expect(anota(RECUSOU, { oQue: 'aceitou' })[0]).toMatch(/^Pedido 4755: .+ Por isso não dá para anotar assim\.$/);
    expect(anota(EM_ANALISE, { oQue: 'contestei' })[0]).toMatch(/^Pedido 4801: /);
    expect(prontoParaAnotar(gaveta(EM_ANALISE), { oQue: 'aceitou', dia: null, protocolo: null, motivo: null }, { id: CENTRO })).toMatchObject({ ditado: { faz: 'anotar', oQue: 'aceitou', id: 'pedido-4801', versao: 3, dia: HOJE }, lojaId: CENTRO });
    // Todo pedido que a IA pode mandar tem um caso em que serve.
    expect(O_QUE_ANOTAR.filter((oQue) => [...fatos, { ...RECUSOU, marca: marca({ largadoEm: em('10', '10:00') }) }].some((f) => !anota(f, { oQue })[0].includes('não dá para anotar')))).toEqual([...O_QUE_ANOTAR]);
  });
});

describe('a bebida', () => {
  const bebida = (nome: string, situacao: BebidaNaTela['situacao']): BebidaNaTela => ({ id: nome, nome, grupo: 'Bebidas', situacao, onde: ['loja', 'cardapio'], noDigital: true, vendeu: 0, resposta: null, leva: [], podeMarcar: true });
  const q = (mais: Partial<QuadroDaBebida> = {}): QuadroDaBebida =>
    ({
      ultimoDia: '2027-03-17', aPartirDe: '2027-03-18', faltam: 65, valendo: false, escolha: null, como: 'vende', bebidas: [bebida('Cerveja pilsen', 'net'), bebida('Batida de coco', 'falta'), bebida('Suco', 'sem')],
      presidente: true, loja: null, versao: 0, podeEscolher: ['tirar', 'retirada', 'seguir'], cliente: 'Venda proibida para menores de 18 anos.', via: { pedeDocumento: true, texto: '' }, opcoesSoltas: { total: 0, primeiras: [] }, ...mais,
    }) as QuadroDaBebida;

  it('quem ninguém respondeu não vira "sem álcool", e a escolha é só na tela', () => {
    const { dados } = bebidaNaConversa(q());
    expect(dados).toMatchObject({
      diasAteOUltimoDia: 65, jaVale: false, escolhaDoPresidente: 'ainda não escolheu: sem escolha, nada sai sozinho', vendidasPelaInternetComAlcool: { quantos: 1, nomes: ['Cerveja pilsen'] },
      faltaDizerSeTemAlcool: { quantos: 1, nomes: ['Batida de coco'] }, oQueNaoMuda: 'o salão, o balcão, a mesa, o totem, o iFood e a 99',
    });
    expect(dados.regra).toBe('Até 17/03/2027 nada muda. A partir de 18/03/2027, vender bebida com álcool pela internet pede conferir a idade de verdade.');
    expect(dados.comoSeMuda).toContain('com o PIN, na tela: Cadastros › Cardápio › Bebida alcoólica');
  });

  it('depois da data, a conta dos dias para em zero', () => {
    expect(bebidaNaConversa(q({ valendo: true, faltam: -3, escolha: { qual: 'tirar' } as never })).dados).toMatchObject({ diasAteOUltimoDia: 0, jaVale: true, escolhaDoPresidente: 'tirar do cardápio digital' });
  });
});
