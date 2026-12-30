import type { EventoLido, TipoDoEvento } from './dados.comum';
import * as f from './dados.frases';
import { FECHOS, FOLGA_PADRAO, proximosDias } from './dados.regras';
import { CONTAGEM_VAZIA, Contagem, ContagemDaEquipe } from './o-que-tem';
import { Desfecho, PedidoComConta, PedidoLido, comConta } from './pedido-lido';
import { noDesenho } from './prototipo.teste-spec';

// OS TEXTOS DO PEDIDO DE DADOS (CD1). As frases da gaveta são as do protótipo (`mockups/regem-dados-da-loja.html`): a faixa do alto sai do
// próprio script dele, sem copiar. O que o desenho não mostra (o prazo que acabou, a gravação que o gravador apagou, a virada do ano) está aqui.

const PRESIDENTE = '00000000-0000-4000-8000-0000000000a1';
const MARINA = '00000000-0000-4000-8000-0000000000a2';
const AGORA = new Date('2027-05-19T12:20:00Z');
const SEM_FERIADO = new Map<string | null, readonly string[]>();

const base: PedidoLido = {
  id: 'p', tenantId: 't', numero: 51, versao: 1, lojaId: 'centro', loja: 'Loja Centro', fuso: 'America/Sao_Paulo', quem: 'cliente', quer: 'apagar', porOnde: 'whatsapp',
  nome: 'Bruna Teles', clienteId: 'c', candidatoId: null, colaboradorId: null, pediuDia: '2027-05-12', pediuHora: '19:40',
  gravadoDia: null, gravadoDe: null, gravadoAte: null, gravadoOnde: null, guardaDias: null,
  prova: null, provaDia: null, provaPor: null, provaPorNome: null, recusouDia: null,
  separadoDia: null, separadoOnde: null, separadoPor: null, separadoPorNome: null, lembrarEm: null,
  desfecho: null, feitoDia: null, resultado: {}, entregaPapel: null, entregaRecebeu: null, criadoPor: null, criadoPorNome: null,
};
const pedido = (p: Partial<PedidoLido>, agora = AGORA): PedidoComConta => comConta({ ...base, ...p }, FOLGA_PADRAO, SEM_FERIADO, agora);

const caio = (p: Partial<PedidoLido> = {}, agora = AGORA) =>
  pedido({ nome: 'Caio Moura', numero: 48, quem: 'equipe', quer: 'copia', porOnde: 'loja', clienteId: null, colaboradorId: 'k', pediuDia: '2027-05-06', pediuHora: '16:10', criadoPor: MARINA, criadoPorNome: 'Marina Alves', ...p }, agora);
const bruna = (p: Partial<PedidoLido> = {}, agora = AGORA) => pedido({ prova: 'codigo', provaDia: '2027-05-18', ...p }, agora);
const talita = (p: Partial<PedidoLido> = {}) =>
  pedido({ nome: 'Talita Souza', numero: 53, quem: 'candidato', clienteId: null, candidatoId: 'd', loja: 'Loja Norte', pediuDia: '2027-05-17', pediuHora: '10:15', prova: 'codigo', provaDia: '2027-05-17', ...p });
const fabiana = (p: Partial<PedidoLido> = {}, agora = AGORA) =>
  pedido({
    nome: 'Fabiana Luz', numero: 52, quer: 'gravacao', porOnde: 'loja', clienteId: null, pediuDia: '2027-05-16', pediuHora: '12:30', criadoPor: MARINA, criadoPorNome: 'Marina Alves',
    gravadoDia: '2027-05-15', gravadoDe: '20:00', gravadoAte: '21:00', gravadoOnde: 'salão', guardaDias: 30, ...p,
  }, agora);
const renato = () => pedido({ nome: 'Renato Dias', numero: 12, quer: 'copia', pediuDia: '2027-04-13', prova: 'codigo', provaDia: '2027-04-13', desfecho: 'copia_link', feitoDia: '2027-04-22' });

/** A faixa do alto da gaveta, como o script do protótipo a monta. */
const faixaDoDesenho = (id: string): string[] => noDesenho(`topoPed(pedido('${id}'))`);

describe('a faixa do alto da gaveta', () => {
  it.each([['caio', caio()], ['bruna', bruna()], ['talita', talita()]] as [string, PedidoComConta][])('%s: a mesma do protótipo', (id, p) => {
    const t = f.topoDoPedido(p);
    expect([t.tom, t.titulo, t.texto]).toEqual(faixaDoDesenho(id));
  });

  it('a gravação: quem separa é a loja, e a data é a do gravador', () => {
    const t = f.topoDoPedido(fabiana());
    expect(t).toEqual({ tom: 'info', titulo: 'Esperando a loja separar o trecho', texto: 'O gravador apaga em segunda, 14/06.' });
    expect(t.texto).toBe(faixaDoDesenho('fabi')[2]);
    expect(f.topoDoPedido(fabiana({ separadoDia: '2027-05-18', separadoOnde: 'pendrive' }))).toEqual({
      tom: 'info', titulo: 'A gravação está separada', texto: 'Ela só sai para a polícia ou a Justiça, com o pedido na mão.',
    });
  });

  it('feito: em quantos dias e como acabou; só diz que os dados saíram quando saíram', () => {
    expect(f.topoDoPedido(renato())).toEqual({ tom: 'ok', titulo: 'Feito em 9 dias', texto: 'A cópia foi entregue, num link com código. A prova ficou guardada.' });
    expect(f.topoDoPedido(bruna({ desfecho: 'apagado', feitoDia: '2027-05-12', nome: null }))).toEqual({
      tom: 'ok', titulo: 'Feito na hora', texto: 'Os dados saíram. A prova ficou guardada, sem os dados da pessoa.',
    });
    expect(f.topoDoPedido(bruna({ desfecho: 'dados_apagados', feitoDia: '2027-05-19', nome: null })).texto).toContain('a pessoa excluiu a conta no cardápio, ou outro pedido dela foi atendido');
  });

  it('o prazo da lei acabou, e o gravador que já apagou', () => {
    const depois = new Date('2027-05-24T12:00:00Z');
    expect(f.topoDoPedido(caio({}, depois))).toEqual({ tom: 'crit', titulo: 'O prazo da lei acabou', texto: 'Foi em sexta, 21/05, há 3 dias. Falta conferir quem é.' });
    const junho = new Date('2027-06-20T12:00:00Z');
    expect(f.topoDoPedido(fabiana({}, junho))).toEqual({ tom: 'crit', titulo: 'O gravador já apagou', texto: 'Foi em segunda, 14/06, e ninguém separou o trecho.' });
    // Separada antes, não há susto: ela está guardada.
    expect(f.topoDoPedido(fabiana({ separadoDia: '2027-05-18', separadoOnde: 'computador' }, junho))).toEqual({
      tom: 'info', titulo: 'A gravação está separada', texto: 'Ela só sai para a polícia ou a Justiça, com o pedido na mão. No gravador, ela já foi apagada, em segunda, 14/06.',
    });
  });

  it('pronto para o presidente, conforme o que a pessoa quer', () => {
    const t = (p: PedidoComConta) => f.topoDoPedido(p).titulo;
    const novo = { pediuDia: '2027-05-17' };
    expect(t(bruna({ ...novo, quer: 'copia' }))).toBe('Pronto para você entregar a cópia');
    expect(t(bruna({ ...novo, quer: 'corrigir' }))).toBe('Pronto para você corrigir');
    // Sem cadastro, ou quem trabalhou na loja e quer apagar: nada sai, e a pessoa é respondida.
    expect(t(bruna({ ...novo, clienteId: null }))).toBe('Pronto para você responder');
    expect(t(caio({ ...novo, quer: 'apagar', prova: 'documento', provaDia: '2027-05-18' }))).toBe('Pronto para você responder');
    expect(t(bruna({ ...novo, prova: null, provaDia: null }))).toBe('Falta conferir quem é');
  });
});

describe('"O que pede você" e a faixa do dia seguro', () => {
  it('as linhas do protótipo', () => {
    expect(f.oQuePede(caio())).toBe('Falta conferir quem é. Até sexta, 21/05');
    expect(f.oQuePede(bruna())).toBe('Pronto para apagar, até sexta, 21/05');
    expect(f.passouDoDia(caio())).toBe('Caio Moura: falta conferir quem é. O último dia é sexta, 21/05.');
  });

  it('passou e já foi conferido: diz o que falta de verdade', () => {
    const p = caio({ prova: 'documento', provaDia: '2027-05-19' });
    expect(p.situacao).toBe('passou');
    expect(f.passouDoDia(p)).toBe('Caio Moura: falta entregar a cópia. O último dia é sexta, 21/05.');
    expect(f.oQuePede(p)).toBe('Falta entregar a cópia. Até sexta, 21/05');
  });

  it('a gravação separada espera a polícia ou a Justiça; a que o gravador apagou diz quando', () => {
    for (const quando of [AGORA, new Date('2027-06-20T12:00:00Z')]) {
      const p = fabiana({ separadoDia: '2027-05-18', separadoOnde: 'pendrive' }, quando);
      expect([p.situacao, f.oQuePede(p), f.notaDaSituacao(p)]).toEqual(['pronto', 'A gravação está separada. Só sai para a polícia ou a Justiça', 'Já está separada']);
      expect(f.faixaDosQuePassaram([p])).toBeNull();
      expect(proximosDias([p], p.hoje)).toEqual([]);
      expect(f.oPrazo(p, 5).at(-1)).toEqual({ rotulo: 'Separada em', valor: 'terça, 18/05' });
    }
    expect(f.oQuePede(fabiana({}, new Date('2027-06-20T12:00:00Z')))).toBe('Falta separar a gravação. O gravador já apagou em segunda, 14/06');
    expect(f.oQuePede(caio({}, new Date('2027-05-24T12:00:00Z')))).toBe('Falta conferir quem é. O último dia foi sexta, 21/05');
  });
});

describe('a lista, a faixa da tela e "Os próximos dias"', () => {
  const todos = () => [caio(), bruna(), talita(), fabiana(), renato()];

  it('embaixo da situação: a mesma nota do protótipo; o que acabou diz há quanto tempo', () => {
    const doDesenho = noDesenho<string[]>("['caio', 'bruna', 'talita', 'fabi', 'renato'].map(function (id) { return subSit(pedido(id)); })");
    expect(todos().map(f.notaDaSituacao)).toEqual(doDesenho);
    expect(doDesenho).toEqual(['O último é em 2 dias', 'Dia seguro: em 2 dias', 'Dia seguro: em 7 dias', 'Dia seguro: em 23 dias', 'Em 9 dias']);
    expect(f.notaDaSituacao(caio({}, new Date('2027-05-24T12:00:00Z')))).toBe('O último foi há 3 dias');
    expect(f.notaDaSituacao(bruna({ desfecho: 'apagado', feitoDia: '2027-05-12' }))).toBe('Na hora');
  });

  it('a faixa: quantos passaram do dia seguro e o que falta em cada um, até três pelo nome', () => {
    expect(f.faixaDosQuePassaram([bruna(), talita(), fabiana(), renato()])).toBeNull();
    expect(f.faixaDosQuePassaram(todos())).toEqual({
      tom: 'warn', titulo: '1 pedido passou do dia seguro', texto: 'Caio Moura: falta conferir quem é. O último dia é sexta, 21/05.',
    });
    const muitos = f.faixaDosQuePassaram([caio(), caio({ nome: 'Beto Reis' }), caio({ nome: null, numero: 60 }), caio({ nome: 'Dora Lima' }), caio({ nome: 'Edu Paz' })])!;
    expect(muitos.titulo).toBe('5 pedidos passaram do dia seguro');
    expect(muitos.texto).toContain('Quem trabalhou na loja nº 60: falta conferir quem é.');
    expect(muitos.texto).not.toContain('Dora');
    expect(muitos.texto.endsWith(' E mais 2.')).toBe(true);
  });

  it('os próximos dias: a data, de quem é, e a cor conforme o que falta; o da gravação é o gravador', () => {
    const abertos = todos().filter((p) => p.situacao !== 'feito').map((p) => ({ ...p, id: String(p.numero) }));
    const linhas = proximosDias(abertos, '2027-05-19').map((e) => f.nosProximosDias(e, abertos.find((p) => p.id === e.id)!));
    expect(linhas.map((l) => [l.dia, l.texto, l.qual, l.tom])).toEqual([
      ['sexta, 21/05', 'Caio Moura, Loja Centro', 'Último dia', 'crit'], ['sexta, 21/05', 'Bruna Teles, Loja Centro', 'Dia seguro', 'neu'],
      ['quarta, 26/05', 'Talita Souza, Loja Norte', 'Dia seguro', 'neu'], ['quinta, 27/05', 'Bruna Teles, Loja Centro', 'Último dia', 'neu'],
      ['terça, 01/06', 'Talita Souza, Loja Norte', 'Último dia', 'neu'],
    ]);
    const apaga = f.nosProximosDias({ id: '52', dia: '2027-06-14', qual: 'ultimo', faltam: 1 }, fabiana({ lojaId: null, loja: null }));
    expect(apaga).toMatchObject({ qual: 'O gravador apaga', texto: 'Fabiana Luz', tom: 'crit' });
    expect(f.nosProximosDias({ id: '51', dia: '2027-05-20', qual: 'seguro', faltam: 1 }, bruna()).tom).toBe('warn');
  });

  it('todo jeito de fechar tem o nome dele no diálogo', () => {
    expect(Object.keys(f.NOME_DO_FECHO).sort()).toEqual([...FECHOS].sort());
    expect(new Set(Object.values(f.NOME_DO_FECHO)).size).toBe(FECHOS.length);
  });

  it('o trecho da gravação, nos diálogos: a câmera, o dia e a hora que se sabem', () => {
    expect(f.trechoDaGravacao(fabiana())).toBe('Câmera: salão. Sábado, 15/05, das 20h às 21h.');
    expect(f.trechoDaGravacao(fabiana({ gravadoOnde: null, gravadoAte: null }))).toBe('Sábado, 15/05, às 20h.');
    expect(f.trechoDaGravacao(fabiana({ gravadoOnde: null, gravadoDe: null, gravadoAte: null }))).toBe('Sábado, 15/05.');
    expect(f.trechoDaGravacao(bruna())).toBe('');
  });
});

describe('"O pedido", "Quem é" e "O prazo"', () => {
  const valor = (l: f.LinhaDeDados[], r: string) => l.find((x) => x.rotulo === r)?.valor;

  it('o pedido: quem anotou aparece, e "você" quando foi quem está olhando', () => {
    const l = f.oPedido(caio(), PRESIDENTE);
    expect([valor(l, 'Quem'), valor(l, 'Quer'), valor(l, 'Pediu em'), valor(l, 'Por onde'), valor(l, 'Número')]).toEqual([
      'Quem trabalhou na loja, Loja Centro', 'Cópia dos dados', 'quinta, 06/05, às 16:10', 'Na loja, com Marina', '48',
    ]);
    expect(valor(f.oPedido(caio(), MARINA), 'Por onde')).toBe('Na loja, com você');
    expect(valor(f.oPedido(bruna(), PRESIDENTE), 'Por onde')).toBe('WhatsApp da loja');
    expect(valor(f.oPedido(talita(), PRESIDENTE), 'Quer')).toBe('Apagar a ficha da vaga');
    expect(valor(f.oPedido(fabiana(), PRESIDENTE), 'Quer')).toBe('Gravação da câmera: salão');
  });

  it('quem é: o que já se sabe, ou o que falta (CD-4)', () => {
    expect(f.quemE(bruna(), PRESIDENTE, true)).toEqual({ estado: 'conferido', texto: 'O código no telefone do cadastro bateu em terça, 18/05.' });
    expect(f.quemE(talita(), PRESIDENTE, true).texto).toBe('O código no telefone da ficha bateu em segunda, 17/05.');
    const visto = caio({ prova: 'documento', provaDia: '2027-05-18', provaPor: MARINA, provaPorNome: 'Marina Alves' });
    expect(f.quemE(visto, PRESIDENTE, false).texto).toBe('Marina viu o documento, na loja, em terça, 18/05. Sem foto.');
    expect(f.quemE(visto, MARINA, false).texto).toBe('Você viu o documento, na loja, em terça, 18/05. Sem foto.');
    expect(f.quemE(caio(), PRESIDENTE, true)).toEqual({ estado: 'falta', texto: 'Mande um código ao telefone do cadastro, ou veja o documento, na loja, sem tirar foto.' });
    expect(f.quemE(caio(), PRESIDENTE, false).texto).toBe('Veja o documento, na loja, sem tirar foto.');
    expect(f.quemE(caio({ recusouDia: '2027-05-18' }), PRESIDENTE, true).texto).toBe(
      'Em terça, 18/05, o documento não bateu, ou a pessoa não quis mostrar. Nada sai até alguém conferir.',
    );
    expect(f.quemE(fabiana(), PRESIDENTE, false)).toEqual({ estado: 'nao_precisa', texto: 'A gravação não vai para quem pediu. Vai para a polícia ou a Justiça.' });
    // Fechado sem ninguém conferir: não há mais o que mandar fazer.
    expect(f.quemE(caio({ desfecho: 'desistiu', feitoDia: '2027-05-19' }), PRESIDENTE, true)).toEqual({ estado: 'nao_precisa', texto: 'Por este pedido, ninguém conferiu quem é.' });
  });

  it('o prazo: os 15 dias com o dia seguro puxado, o do gravador, e nenhum depois de feito', () => {
    expect(f.oPrazo(bruna(), FOLGA_PADRAO)).toEqual([
      { rotulo: 'A lei dá', valor: '15 dias' },
      { rotulo: 'Último dia', valor: 'quinta, 27/05' },
      { rotulo: 'Dia seguro', valor: 'sexta, 21/05', nota: '5 dias antes, sem cair em dia parado' },
    ]);
    expect(f.oPrazo(talita({ pediuDia: '2027-05-18' }), FOLGA_PADRAO)[2]).toEqual({ rotulo: 'Dia seguro', valor: 'sexta, 28/05', nota: '5 dias antes' });
    expect(f.oPrazo(fabiana(), FOLGA_PADRAO).map((x) => [x.rotulo, x.valor])).toEqual([
      ['Gravado em', 'sábado, 15/05'], ['O gravador guarda', '30 dias'], ['Apaga em', 'segunda, 14/06'], ['Dia seguro', 'sexta, 11/06'],
    ]);
    expect(f.oPrazo(renato(), FOLGA_PADRAO)).toEqual([]);
  });
});

describe('a parte da gerência (CD-13)', () => {
  it('ver o documento e separar o trecho, com o nome de quem ela precisa atender', () => {
    expect(f.parteDaGerencia(caio())).toEqual({ tipo: 'documento', titulo: 'Ver o documento: Caio Moura', texto: 'Na loja, sem tirar foto. Até sexta, 21/05' });
    expect(f.parteDaGerencia(fabiana())).toEqual({ tipo: 'gravacao', titulo: 'Separar a gravação de sábado, 15/05', texto: 'Salão, das 20h às 21h. Até sexta, 11/06' });
    expect(f.parteDaGerencia(bruna())).toBeNull();
    expect(f.parteDaGerencia(caio({}, new Date('2027-05-24T12:00:00Z')))?.texto).toBe('Na loja, sem tirar foto. O último dia foi sexta, 21/05');
  });

  it('na lista dela, o pedido que é do presidente não leva nome nem o que a pessoa quer', () => {
    const g = f.pedidoParaAGerencia(bruna());
    expect(g).toEqual({ nome: null, titulo: 'Um cliente, pelo WhatsApp', texto: 'Pediu em 12/05', com: 'presidente' });
    expect(JSON.stringify(g)).not.toMatch(/Bruna|Apagar/);
    expect(f.pedidoParaAGerencia(caio())).toEqual({ nome: 'Caio Moura', titulo: 'Caio Moura', texto: 'Cópia dos dados. Pediu em 06/05', com: 'voce' });
    expect(JSON.stringify(f.pedidoParaAGerencia(renato()))).not.toMatch(/Renato|Cópia/);
    expect(f.pedidoParaAGerencia(renato()).com).toBe('feito');
  });
});

describe('o que a loja tem', () => {
  const c = (p: Partial<Contagem>): Contagem => ({ ...CONTAGEM_VAZIA, ...p });
  const curto = (l: f.Item[]) => l.map((x) => [x.titulo, x.detalhe, x.tom, x.destino]);

  it('apagar: a lista da Bruna, como no protótipo', () => {
    const l = c({ cadastros: 1, enderecos: 2, conversas: 1, pedidos: 12, notas: 2, cashback: 840 });
    expect(curto(f.oQueSai(l, false))).toEqual([
      ['Cadastro', 'Nome, telefone e 2 endereços', 'crit', 'Apaga'],
      ['Conversas', 'No WhatsApp da loja', 'crit', 'Apaga'],
      ['12 pedidos', 'Ficam sem nome, telefone e endereço', 'warn', 'Sem o nome'],
      ['Cashback', 'A pessoa perde R$ 8,40', 'warn', 'Some junto'],
      ['2 notas fiscais', 'A lei manda guardar por 5 anos', 'neu', 'Fica'],
    ]);
    expect(f.oQueSai(l, false, true).map((x) => x.destino)).toEqual(['Saiu', 'Saiu', 'Ficou sem o nome', 'Saiu junto', 'Ficou']);
  });

  it('apagar: a ficha da vaga da Talita vem primeiro', () => {
    expect(curto(f.oQueSai(c({ fichas: 1, entrevistas: 1, talentos: 1 }), true))).toEqual([
      ['Ficha da vaga', 'Nome, telefone e respostas', 'crit', 'Apaga'],
      ['Conversa da entrevista', 'No WhatsApp da loja', 'crit', 'Apaga'],
      ['Banco de talentos', 'Tinha aceitado receber aviso de vaga', 'crit', 'Sai'],
    ]);
    expect(f.oQueSai(c({ cadastros: 1, fichas: 1 }), true).map((x) => x.titulo)).toEqual(['Ficha da vaga', 'Cadastro']);
    expect(f.oQueSai(c({ cadastros: 1, fichas: 1 }), false).map((x) => x.titulo)).toEqual(['Cadastro', 'Ficha da vaga']);
  });

  it('o singular, o plural e os cadastros repetidos do mesmo telefone', () => {
    const t = curto(f.oQueSai(c({ cadastros: 2, enderecos: 1, pedidos: 1, notas: 1, pontos: 1, premios: 2, avaliacoes: 1, casos: 2, semPromocao: 1 }), false));
    expect(t.map((x) => `${x[0]}: ${x[1]}`)).toEqual([
      '2 cadastros com o mesmo telefone: Nome, telefone e 1 endereço',
      '1 pedido: Fica sem nome, telefone e endereço',
      'Pontos e prêmios: 1 ponto e 2 prêmios',
      '1 avaliação: A nota fica, sem o comentário',
      '2 casos no Atendimento: Sem o nome e sem a conversa',
      '1 nota fiscal: A lei manda guardar por 5 anos',
      'Lista de quem não recebe promoção: É ela que garante que nenhuma promoção chega',
    ]);
    // A lista de quem não recebe promoção nunca sai ao apagar.
    expect(t[6].slice(2)).toEqual(['neu', 'Fica']);
  });

  it('a retirada não buscada: quem apaga vê que o bloqueio acaba junto; na cópia, vai o que a loja decidiu', () => {
    const um = c({ cadastros: 1, naoBuscadas: 1, decisaoRetirada: 1 });
    expect(curto(f.oQueSai(um, false)).slice(1)).toEqual([
      ['1 retirada não buscada', 'A conta volta a zero, e o bloqueio por ela acaba', 'crit', 'Apaga'],
      ['Decisão sobre a retirada', 'O que a loja decidiu deixa de valer', 'crit', 'Apaga'],
    ]);
    expect(curto(f.oQueSai(c({ naoBuscadas: 3, decisaoRetirada: 2 }), false, true))).toEqual([
      ['3 retiradas não buscadas', 'A conta voltou a zero', 'crit', 'Saiu'], ['2 decisões sobre a retirada', 'O que a loja decidiu deixou de valer', 'crit', 'Saiu'],
    ]);
    expect(curto(f.oQueVai(um, false)).slice(1)).toEqual([
      ['1 retirada não buscada', '', 'ok', 'Vai'], ['Decisão sobre a retirada', 'O que a loja decidiu, quando e por quê', 'ok', 'Vai'],
    ]);
  });

  it('a cópia: as mesmas contagens, e a do Renato depois de entregue', () => {
    expect(curto(f.oQueVai(c({ cadastros: 1, enderecos: 1, pedidos: 7, notas: 1 }), false, true))).toEqual([
      ['Cadastro', '1 endereço', 'ok', 'Foi'], ['7 pedidos', '', 'ok', 'Foi'], ['1 nota fiscal', '', 'ok', 'Foi'],
    ]);
    expect(f.oQueVai(c({ cadastros: 1, cashback: 1250, pontos: 30, premios: 1 }), false)[1]).toEqual({
      titulo: 'Benefícios', detalhe: 'R$ 12,50 de cashback, 30 pontos e 1 prêmio', tom: 'ok', destino: 'Vai',
    });
  });

  it('quem trabalhou na loja: a cópia do Caio, e por que nada sai a pedido', () => {
    const k: ContagemDaEquipe = { contratos: 1, marcacoes: 400, pontoDe: '2026-08', pontoAte: '2027-04', recibos: 9, fotos: 20, escalas: 60 };
    expect(curto(f.daEquipe(k, 'copia', 'Rita'))).toEqual([
      ['Cadastro e contrato', '', 'ok', 'Vai'],
      ['Ponto', 'De agosto de 2026 a abril de 2027', 'ok', 'Vai'],
      ['Recibos de pagamento', '9 meses', 'ok', 'Vai'],
      ['Fotos do ponto', 'Só as dos últimos 90 dias. As outras já saíram', 'ok', 'Vai'],
      ['Exames', 'O Regem não guarda. Estão com Rita', 'info', 'Com a contabilidade'],
      ['Nome de colega', 'Aparece na escala. Sai coberto', 'neu', 'Fica de fora'],
    ]);
    const fica = f.daEquipe(k, 'outro', null);
    expect(fica.filter((x) => x.titulo !== 'Exames').every((x) => x.destino === 'Fica')).toBe(true);
    expect(fica[0].detalhe).toBe('A lei manda guardar por 5 anos, e por mais 2 depois da saída');
    expect(fica.find((x) => x.titulo === 'Exames')?.detalhe).toBe('O Regem não guarda. Estão com a contabilidade');
    const novo: ContagemDaEquipe = { contratos: 0, marcacoes: 3, pontoDe: '2027-05', pontoAte: '2027-05', recibos: 0, fotos: 0, escalas: 0 };
    expect(curto(f.daEquipe(novo, 'copia', null)).map((x) => `${x[0]}: ${x[1]}`)).toEqual(['Cadastro: ', 'Ponto: Só maio', 'Exames: O Regem não guarda. Estão com a contabilidade']);
  });

  it('as férias, a rescisão e o que a cópia pedida pela gerência não leva', () => {
    const k: ContagemDaEquipe = { contratos: 1, marcacoes: 0, pontoDe: null, pontoAte: null, recibos: 0, fotos: 0, escalas: 0, ferias: 2, comprovantes: 1, semValores: true };
    expect(curto(f.daEquipe(k, 'copia', 'Rita'))).toEqual([
      ['Cadastro e contrato', 'Sem o texto do contrato, que traz o salário', 'ok', 'Vai'],
      ['Férias e licença', '', 'ok', 'Vai'],
      ['Exames', 'O Regem não guarda. Estão com Rita', 'info', 'Com a contabilidade'],
      ['Salário e proteção', 'Quem anotou o pedido foi a gerência. Se a pessoa quiser, é você quem entrega', 'info', 'Fica de fora'],
      ['Comprovante da rescisão', 'A cópia diz que ele existe. A pessoa vê na loja', 'info', 'Na loja'],
    ]);
    // Anotado pelo presidente, ou pela própria pessoa, vai tudo; e no pedido de apagar nada disto muda: o que a lei manda guardar fica.
    const titulos = (c: ContagemDaEquipe, quer: 'copia' | 'outro') => f.daEquipe(c, quer, null).map((x) => x.titulo);
    expect(titulos({ ...k, semValores: false, comprovantes: 0 }, 'copia')).toEqual(['Cadastro e contrato', 'Férias e licença', 'Exames']);
    expect(titulos(k, 'outro')).toEqual(['Cadastro e contrato', 'Férias e licença', 'Exames']);
  });

  it('com a saúde e segurança em uso, o dia dos exames, os treinos e o equipamento vão na cópia; o papel do exame segue com a contabilidade', () => {
    const k: ContagemDaEquipe = { contratos: 0, marcacoes: 0, pontoDe: null, pontoAte: null, recibos: 0, fotos: 0, escalas: 0, exames: 2, treinos: 1, entregas: 3 };
    expect(curto(f.daEquipe(k, 'copia', 'Rita'))).toEqual([
      ['Cadastro', '', 'ok', 'Vai'], ['Treinos e equipamento de proteção', '', 'ok', 'Vai'], ['Exames', 'O dia e o tipo. O papel de cada um está com Rita', 'ok', 'Vai'],
    ]);
    const prova = 'A loja prova com isso que cumpriu a norma. Sai sozinho, anos depois da saída';
    expect(curto(f.daEquipe({ ...k, treinos: undefined }, 'outro', null)).slice(1)).toEqual([['Treinos e equipamento de proteção', prova, 'neu', 'Fica'], ['Exames', prova, 'neu', 'Fica']]);
    // A gerência já vê o dia do exame e os treinos em Pessoas › Saúde e segurança: na cópia que ela pediu, eles vão.
    expect(f.daEquipe({ ...k, semValores: true }, 'copia', 'Rita').map((x) => [x.titulo, x.destino])).toEqual([
      ['Cadastro', 'Vai'], ['Treinos e equipamento de proteção', 'Vai'], ['Exames', 'Vai'], ['Salário e proteção', 'Fica de fora'],
    ]);
  });

  it('a nomeação vai com os treinos; o acidente, na cópia do presidente, e na da gerência ele fica de fora sem dizer se houve', () => {
    const k: ContagemDaEquipe = { contratos: 0, marcacoes: 0, pontoDe: null, pontoAte: null, recibos: 0, fotos: 0, escalas: 0, exames: 1, nomeacoes: 1, acidentes: 2 };
    expect(curto(f.daEquipe(k, 'copia', 'Rita')).slice(1, 3)).toEqual([
      ['Treinos e equipamento de proteção', '', 'ok', 'Vai'], ['Acidentes de trabalho', 'O que a loja anotou. O papel do médico não está no Regem', 'ok', 'Vai'],
    ]);
    expect(f.daEquipe(k, 'outro', null).find((x) => x.titulo === 'Acidentes de trabalho')).toMatchObject({ destino: 'Fica' });
    const daGerencia = f.daEquipe({ ...k, acidentes: undefined, semValores: true, semAcidentes: true }, 'copia', 'Rita');
    expect(daGerencia.map((x) => x.titulo)).toEqual(['Cadastro', 'Treinos e equipamento de proteção', 'Exames', 'Salário, proteção e acidente de trabalho']);
    expect(daGerencia[3]).toMatchObject({ destino: 'Fica de fora', detalhe: 'Quem anotou o pedido foi a gerência. Se a pessoa quiser, é você quem entrega' });
  });

  it('a gravação: o trecho, e onde ele está', () => {
    expect(curto(f.daGravacao(fabiana()))).toEqual([
      ['Câmera: salão', 'Sábado, 15/05, das 20h às 21h', 'warn', 'Falta separar'], ['Cadastro', 'Nenhum ligado a este pedido', 'neu', 'Nada'],
    ]);
    const destino = (p: Partial<PedidoLido>, agora?: Date) => f.daGravacao(fabiana(p, agora))[0].destino;
    expect(destino({ separadoDia: '2027-05-18', separadoOnde: 'pendrive' })).toBe('Separada');
    expect(destino({ separadoDia: '2027-05-18', separadoOnde: 'pendrive', desfecho: 'gravacao_policia', feitoDia: '2027-05-19' })).toBe('Entregue');
    expect(destino({}, new Date('2027-06-20T12:00:00Z'))).toBe('O gravador apagou');
    expect(f.daGravacao(fabiana({ desfecho: 'desistiu', feitoDia: '2027-05-19' }))[0]).toMatchObject({ tom: 'neu', destino: 'Não foi separada' });
    expect(f.daGravacao(fabiana({ gravadoOnde: null, gravadoDe: null, gravadoAte: null }))[0]).toMatchObject({ titulo: 'Câmera', detalhe: 'Sábado, 15/05' });
  });

  it('corrigir: onde cada coisa se corrige', () => {
    expect(curto(f.ondeCorrige(c({ cadastros: 1, enderecos: 2, fichas: 1 }), false)).map((x) => [x[0], x[3]])).toEqual([
      ['Nome', 'Aqui'], ['2 endereços', 'No cardápio'], ['Ficha da vaga', 'Na página de vagas'],
    ]);
    expect(f.ondeCorrige(null, true)[0].destino).toBe('Em Cadastros › Colaboradores');
    expect(f.ondeCorrige(c({}), false)).toEqual([]);
  });

  it('o pedido em andamento segura tudo, e a frase diz qual', () => {
    expect(f.seguraPeloPedido([])).toBeNull();
    expect(f.seguraPeloPedido([84])).toBe('O pedido nº 84 está em andamento. Os dados só saem depois da entrega.');
    expect(f.seguraPeloPedido([null])).toBe('Um pedido está em andamento. Os dados só saem depois da entrega.');
    expect(f.seguraPeloPedido([84, 85])).toBe('2 pedidos estão em andamento. Os dados só saem depois da entrega.');
  });
});

describe('"O que aconteceu"', () => {
  const em = new Date('2027-05-19T12:00:00Z');
  const evento = (tipo: TipoDoEvento, detalhe: EventoLido['detalhe'] = {}, porId: string | null = MARINA): EventoLido => ({ tipo, porId, porNome: porId ? 'Marina Alves' : null, detalhe, em });

  it('quem fez, e a pessoa pela conversa', () => {
    expect(f.fraseDoEvento(evento('pediu'), PRESIDENTE)).toBe('Marina anotou o pedido');
    expect(f.fraseDoEvento(evento('pediu'), MARINA)).toBe('Você anotou o pedido');
    expect(f.fraseDoEvento(evento('pediu', {}, null), PRESIDENTE)).toBe('A pessoa pediu pela conversa');
    expect(f.fraseDoEvento(evento('separou', { onde: 'pendrive' }), PRESIDENTE)).toBe('Marina separou a gravação, num pendrive, no cofre');
    expect(f.fraseDoEvento(evento('fechou', { como: 'gravacao_policia' }), MARINA)).toBe('Você: a gravação foi entregue à polícia');
  });

  it('todo tipo de evento tem a frase dele', () => {
    const tipos: TipoDoEvento[] = [
      'pediu', 'achou_cadastro', 'codigo_mandado', 'codigo_nao_saiu', 'codigo_errado', 'codigo_fechou', 'conferiu', 'nao_conferiu', 'lembrou', 'separou',
      'cashback_avisado', 'copia_pronta', 'copia_aberta', 'copia_venceu', 'fechou', 'respondeu',
    ];
    const frases = tipos.map((t) => f.fraseDoEvento(evento(t), PRESIDENTE));
    expect(frases.every((x) => typeof x === 'string' && x.length > 8)).toBe(true);
    expect(new Set(frases).size).toBe(tipos.length);
  });

  it('o que não saiu não se escreve como se tivesse saído', () => {
    expect(f.fraseDoEvento(evento('respondeu', { foi: true }), PRESIDENTE)).toBe('A resposta foi, pelo WhatsApp da loja');
    expect(f.fraseDoEvento(evento('respondeu', { foi: false }), PRESIDENTE)).toBe('A resposta não saiu pelo WhatsApp da loja');
    expect(f.fraseDoEvento(evento('cashback_avisado', { foi: true }), PRESIDENTE)).toBe('Marina avisou do cashback');
    expect(f.fraseDoEvento(evento('cashback_avisado', { foi: false }), PRESIDENTE)).toBe('O aviso do cashback não saiu pelo WhatsApp da loja');
    expect(f.fraseDoEvento(evento('copia_venceu', {}, null), PRESIDENTE)).toBe('O prazo da cópia venceu, e o arquivo saiu');
    expect(f.fraseDoEvento(evento('copia_venceu', { como: 'erros' }, null), PRESIDENTE)).toBe('5 códigos errados na página da cópia: o link não abre mais, e o arquivo saiu');
  });

  it('todo desfecho tem como dizer que acabou', () => {
    const todos: Desfecho[] = ['apagado', 'dados_apagados', 'copia_impressa', 'copia_link', 'corrigido', 'gravacao_policia', 'gravacao_justica', 'gravacao_apagou', 'respondido', 'desistiu', 'nao_era'];
    expect(new Set(todos.map(f.comoAcabou)).size).toBe(todos.length);
  });
});

describe('a resposta pronta', () => {
  const de = 'Paulo, Loja Centro';

  it('a gravação: só à polícia ou à Justiça, guardada ou a guardar; e a que o gravador já apagou', () => {
    const antes = f.respostaPronta(fabiana(), de, false) as string;
    expect(antes).toContain('Oi, Fabiana.');
    expect(antes).toContain('Pedimos à loja para guardar a gravação de sábado, 15/05.');
    expect(antes).toContain('entregamos só à polícia ou à Justiça');
    expect(antes).toContain('(salão, das 20h às 21h)');
    expect(antes.endsWith(de)).toBe(true);
    expect(f.respostaPronta(fabiana({ separadoDia: '2027-05-18', separadoOnde: 'pendrive' }), de, false)).toContain('A gravação de sábado, 15/05 está guardada.');
    expect(f.respostaPronta(fabiana({}, new Date('2027-06-20T12:00:00Z')), de, false)).toContain('guarda as imagens por 30 dias, e as de sábado, 15/05 já saíram');
  });

  it('falta conferir, sem cadastro, quem trabalhou na loja e a correção', () => {
    expect(f.respostaPronta(caio(), de, true)).toContain('Passe na loja com um documento com foto. Ninguém tira foto dele nem anota o número. Se preferir, avise, e mandamos um código');
    expect(f.respostaPronta(caio(), de, false)).not.toContain('código');
    expect(f.respostaPronta(bruna({ clienteId: null }), de, false)).toContain('a loja não tem cadastro seu');
    expect(f.respostaPronta(caio({ quer: 'apagar', prova: 'documento', provaDia: '2027-05-18' }), de, false)).toContain('a lei manda guardar por 5 anos');
    expect(f.respostaPronta(bruna({ quer: 'corrigir' }), de, true)).toContain('Escreva o que está errado e como é o certo.');
    // Apagar e entregar a cópia têm o botão deles; depois de feito não há o que responder.
    expect(f.respostaPronta(bruna(), de, true)).toBeNull();
    expect(f.respostaPronta(renato(), de, true)).toBeNull();
  });

  it('com cashback e sem telefone provado, o presidente copia o aviso e manda', () => {
    const peloDocumento = bruna({ prova: 'documento' });
    expect(f.respostaPronta(peloDocumento, de, true, 840)).toBe(f.avisoDoCashback('Bruna Teles', 840));
    expect(f.respostaPronta(peloDocumento, de, true, 0)).toBeNull();
    // Na correção, o cashback não some: não há o que avisar.
    expect(f.respostaPronta(bruna({ quer: 'corrigir' }), de, true, 840)).toContain('Escreva o que está errado e como é o certo.');
  });

  it('depois do apagar: só o que saiu de verdade, o que ficou com o porquê, e o número da prova', () => {
    expect(f.respostaDepoisDeApagar('Bruna Teles', 51, { ...CONTAGEM_VAZIA, cadastros: 1, enderecos: 2, conversas: 1, pedidos: 12, notas: 2, cashback: 840 }, de)).toBe(
      [
        'Oi, Bruna. Os seus dados saíram do nosso cadastro, e os seus pedidos ficaram sem o seu nome, o seu telefone e o seu endereço.',
        'Ficou só o que a lei manda guardar: as notas fiscais das suas compras, por 5 anos.',
        'O número do seu pedido é 51. Com ele, a loja acha a prova do que foi feito.', de,
      ].join('\n\n'),
    );
    const daTalita = f.respostaDepoisDeApagar('Talita Souza', 53, { ...CONTAGEM_VAZIA, fichas: 1, entrevistas: 1, talentos: 1, decisoes: 1 }, de);
    expect(daTalita).toContain('A decisão sobre a sua vaga fica por 2 anos');
    expect(daTalita).not.toMatch(/nota fiscal|promoção|pedidos ficaram/);
    const minima = f.respostaDepoisDeApagar(null, 7, { ...CONTAGEM_VAZIA, cadastros: 1, notas: 1, semPromocao: 1 }, '');
    expect(minima.startsWith('Oi. Os seus dados saíram do nosso cadastro.\n\n')).toBe(true);
    expect(minima).toContain('a nota fiscal da sua compra, por 5 anos');
    expect(minima).toContain('segue na lista de quem não recebe promoção');
    expect(minima.endsWith('a prova do que foi feito.')).toBe(true);
  });

  it('o "Apagar" diz antes como a pessoa fica sabendo', () => {
    expect(f.comoRecebeAResposta(true)).toBe('A pessoa recebe a resposta no WhatsApp.');
    expect(f.comoRecebeAResposta(false)).toContain('copie a resposta e mande');
  });

  it('o aviso do cashback e a assinatura', () => {
    expect(f.avisoDoCashback('Bruna Teles', 840)).toBe('Oi, Bruna! Os seus dados estão prontos para sair.\n\nVocê tem R$ 8,40 de cashback, e ele some junto. Quer usar antes ou pode apagar assim mesmo?');
    expect(f.avisoDoCashback(null, 840)).toMatch(/^Oi! /);
    expect(f.assinaturaDe('Paulo Reis', 'Loja Centro')).toBe(de);
    expect(f.assinaturaDe(null, null)).toBe('');
  });

  it('a mensagem com o link da cópia avisa que o código vai por outro caminho', () => {
    expect(f.textoDoLink('Renato Dias', 'https://app.exemplo/d/abc', 'quinta, 29/04', de)).toBe(
      `Oi, Renato.\n\nA cópia dos seus dados está neste link:\nhttps://app.exemplo/d/abc\n\nEla abre com um código, que vai por outro caminho, e vale até quinta, 29/04.\n\n${de}`,
    );
    expect(f.textoDoLink(null, 'x', 'y', '')).toMatch(/^Oi\.\n\n[\s\S]*até y\.$/);
  });

  it('as fotos do ponto que não foram na cópia são ditas', () => {
    expect([f.quantasFotos(1, 4), f.quantasFotos(120, 300), f.quantasFotos(0, 4)]).toEqual([
      'Vai 1 foto, de 4. As outras, peça para ver na loja.', 'Vão 120 fotos, de 300. As outras, peça para ver na loja.', 'As fotos não couberam aqui. Peça para ver na loja.',
    ]);
  });
});

describe('datas, horas e meses', () => {
  it('o ano só aparece quando é outro', () => {
    expect(f.diaComSemana('2027-05-19', '2027-05-01')).toBe('quarta, 19/05');
    expect(f.diaComSemana('2026-12-30', '2027-01-05')).toBe('quarta, 30/12/2026');
  });

  it('quando cai', () => {
    const q = (d: string) => f.quandoCai(d, '2027-05-19');
    expect(['2027-05-14', '2027-05-18', '2027-05-19', '2027-05-20', '2027-05-25'].map(q)).toEqual(['há 5 dias', 'há 1 dia', 'hoje', 'amanhã', 'em 6 dias']);
  });

  it('a hora curta e os meses, com a virada do ano', () => {
    expect([f.horaCurta('20:00'), f.horaCurta('08:30')]).toEqual(['20h', '8h30']);
    expect([f.deMesAMes('2027-01', '2027-04'), f.deMesAMes('2027-04', '2027-04')]).toEqual(['janeiro a abril', 'abril']);
  });

  it('o dia e a hora no relógio da loja', () => {
    expect(f.naLoja(new Date('2027-05-19T02:30:00Z'), 'America/Manaus')).toEqual({ dia: '2027-05-18', hora: '22:30' });
    expect(f.naLoja(new Date('2027-05-19T02:30:00Z'), null)).toEqual({ dia: '2027-05-18', hora: '23:30' });
    expect(f.naLoja(new Date('2027-05-19T03:00:00Z'), 'America/Sao_Paulo')).toEqual({ dia: '2027-05-19', hora: '00:00' });
  });

  it('quando foi, no relógio da loja e com o ano só quando é outro', () => {
    expect(f.quandoFoi(new Date('2027-05-18T23:10:00Z'), 'America/Sao_Paulo', '2027-05-19')).toBe('18/05, 20:10');
    expect(f.quandoFoi(new Date('2027-01-01T01:00:00Z'), 'America/Sao_Paulo', '2027-01-05')).toBe('31/12/2026, 22:00');
  });

  it('sem o nome, o pedido se chama pelo número', () => {
    expect(f.tituloDoPedido({ nome: null, quem: 'cliente', numero: 51 })).toBe('Cliente nº 51');
    expect(f.tituloDoPedido({ nome: null, quem: 'candidato', numero: 53 })).toBe('Candidato nº 53');
  });
});
