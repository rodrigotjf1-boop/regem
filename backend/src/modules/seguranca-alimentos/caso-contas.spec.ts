import { type Medida, relogioDaLoja, type VersaoDaRotina } from '../cozinha/cozinha-contas';
import {
  ehSurto,
  emComum,
  type EntregaDoIngrediente,
  faixaDoCaso,
  type FatosDoCaso,
  fraseDaVigilancia,
  medidasDoTurno,
  mesmaPessoa,
  oQueFazer,
  oQueJuntei,
  outrosComOMesmo,
  type PedidoDoCaso,
  quemJaChama,
  type Relato,
  type SituacaoDoCaso,
  type Surto,
  surtoDe,
  textoDaResposta,
  voltaAFalar,
} from './caso-contas';

// O CASO "PASSEI MAL" pelo desenho: uma pessoa e duas pessoas, no HOJE dele (19/01/2027), e os casos de borda. Pedido, telefone e gente
// daqui não existem.

const HOJE = '2027-01-19';
const ONTEM = '2027-01-18';
const BURGER = 'p-burger';
const pedido = (id: string, dia: string, itens: PedidoDoCaso['itens'], hora = '20:14'): PedidoDoCaso => ({ id, numero: id, canal: 'cardapio', dia, hora, itens });
const relogio = relogioDaLoja('America/Sao_Paulo');
const relato = (chamadoId: string, o: Partial<Relato> = {}): Relato => {
  const [dia, hora] = [o.dia ?? HOJE, o.hora ?? '10:12'];
  return { chamadoId, telefone: null, em: relogio.instante(dia, hora), pedido: null, ...o, dia, hora };
};
const X_BACON = { nome: 'X-bacon especial', quantidade: 1, produtos: ['p-xbacon', BURGER] };
const BATATA = { nome: 'Batata com queijo', quantidade: 1, produtos: ['p-batata'] };
const PEDIDO = pedido('4821', ONTEM, [X_BACON, BATATA]);
const PRIMEIRO = relato('c1', { telefone: '11 90000-0037', pedido: PEDIDO });
const SEGUNDO = relato('c2', { telefone: '11 90000-0082', hora: '10:31', pedido: pedido('4830', ONTEM, [{ nome: 'X-salada', quantidade: 2, produtos: ['p-xsalada', BURGER] }]) });
const UMA = surtoDe(PRIMEIRO, [PRIMEIRO], false);
const DUAS = surtoDe(PRIMEIRO, [PRIMEIRO, SEGUNDO], false);

describe('Quantas pessoas', () => {
  test('uma pessoa não é surto; duas que comeram a mesma coisa são', () => {
    expect([UMA.pessoas, ehSurto(UMA)]).toEqual([1, false]);
    expect([DUAS.pessoas, DUAS.itens, ehSurto(DUAS)]).toEqual([2, ['X-bacon especial'], true]);
  });

  test('a mesma pessoa escrevendo de novo, por outro canal ou pelo mesmo pedido, continua sendo uma', () => {
    const deNovo = relato('c3', { telefone: '+55 (11) 90000-0037', pedido: pedido('4830', ONTEM, [X_BACON]) });
    const mesmoPedido = relato('c4', { pedido: PEDIDO });
    expect([mesmaPessoa(PRIMEIRO, deNovo), mesmaPessoa(PRIMEIRO, mesmoPedido), mesmaPessoa(PRIMEIRO, SEGUNDO)]).toEqual([true, true, false]);
    expect(surtoDe(PRIMEIRO, [PRIMEIRO, deNovo, mesmoPedido], false).pessoas).toBe(1);
    // A outra pessoa que escreveu duas vezes conta uma.
    expect(surtoDe(PRIMEIRO, [SEGUNDO, { ...SEGUNDO, chamadoId: 'c5' }], false).pessoas).toBe(2);
  });

  test('o número que é de muitos não junta ninguém: dois clientes do aplicativo são duas pessoas', () => {
    const central = '0800 000 0000';
    const [um, outro] = [relato('a1', { telefone: central, pedido: PEDIDO }), relato('a2', { telefone: central, pedido: pedido('4831', ONTEM, [X_BACON]) })];
    expect(mesmaPessoa(um, outro)).toBe(false);
    expect(surtoDe(um, [um, outro], false)).toMatchObject({ pessoas: 2, itens: ['X-bacon especial'] });
    expect(mesmaPessoa(relato('b1', { telefone: null }), relato('b2', { telefone: null }))).toBe(false);
  });

  test('quem mais levou: cada venda uma vez, e o combo pelas partes dele', () => {
    const outras = [[X_BACON, X_BACON], [{ nome: 'Trio da casa', quantidade: 1, produtos: ['p-trio', 'p-batata', 'p-xbacon'] }], [{ nome: 'batata COM queijo', quantidade: 1, produtos: [] }], [{ nome: 'Suco', quantidade: 1, produtos: ['p-suco'] }], []];
    expect(outrosComOMesmo([X_BACON, BATATA, X_BACON], outras)).toEqual({ itens: [{ nome: 'X-bacon especial', pedidos: 2 }, { nome: 'Batata com queijo', pedidos: 2 }], total: 3 });
    expect(outrosComOMesmo([], outras)).toEqual({ itens: [], total: 0 });
  });

  test('sem item em comum, ou com mais de três dias entre os pedidos, não junta', () => {
    const outro = (dia: string, itens = [X_BACON]) => surtoDe(PRIMEIRO, [relato('x', { telefone: '11 90000-0001', pedido: pedido('9', dia, itens) })], false).pessoas;
    expect([outro('2027-01-15'), outro('2027-01-21'), outro('2027-01-14'), outro('2027-01-22')]).toEqual([2, 2, 1, 1]);
    expect(outro(ONTEM, [{ nome: 'Suco', quantidade: 1, produtos: ['p-suco'] }])).toBe(1);
  });

  test('o item do canal que não casou com o cadastro se compara pelo nome', () => {
    const doCanal = pedido('7', ONTEM, [{ nome: 'X-BACON  Especial', quantidade: 1, produtos: [] }]);
    expect(emComum(PEDIDO, doCanal)).toEqual(['X-bacon especial']);
    expect(emComum(doCanal, pedido('8', ONTEM, [BATATA]))).toEqual([]);
  });

  test('sem o pedido, o Regem diz que não sabe em vez de juntar', () => {
    const semPedido = relato('c6', { telefone: '11 90000-0002' });
    const s = surtoDe(PRIMEIRO, [semPedido, relato('velho', { telefone: '11 90000-0003', dia: '2027-01-10' })], false);
    expect([s.pessoas, s.semSaber.map((r) => r.chamadoId)]).toEqual([1, ['c6']]);
    expect(faixaDoCaso({ surto: s, roboSaiu: '10:12', chamados: null, uf: 'SP', hoje: HOJE }).texto).toContain('Outra pessoa também escreveu que passou mal, e eu não sei se comeram a mesma coisa');
    expect(surtoDe(semPedido, [PRIMEIRO], false)).toMatchObject({ pessoas: 1, itens: [] });
  });

  test('quem leu a conversa diz que são duas ("eu e a minha filha")', () => {
    expect(surtoDe(PRIMEIRO, [], true).pessoas).toBe(2);
    expect(surtoDe(PRIMEIRO, [SEGUNDO], true).pessoas).toBe(2);
    expect(ehSurto(surtoDe(relato('c7'), [], true))).toBe(true);
  });
});

describe('A faixa do alto', () => {
  const faixa = (surto: Surto, uf: string | null = 'SP', chamados: { nomes: string[]; hora: string } | null = { nomes: ['Marina'], hora: '10:12' }, hoje = HOJE) =>
    faixaDoCaso({ surto, roboSaiu: '10:12', chamados, uf, hoje });

  test('uma pessoa: quem foi chamado, e quando', () => {
    expect(faixa(UMA)).toEqual({ tom: 'crit', titulo: 'Um cliente escreveu que passou mal', texto: 'O robô saiu da conversa às 10:12. O aviso foi para Marina na mesma hora.' });
    expect(faixa(UMA, 'SP', { nomes: ['Marina', 'Caio'], hora: '10:17' }).texto).toBe('O robô saiu da conversa às 10:12. O aviso foi para Marina e Caio às 10:17.');
    expect(faixa(UMA, 'SP', null).texto).toBe('O robô saiu da conversa às 10:12. O aviso ainda não foi para ninguém: veja quem é chamado, nos ajustes.');
  });

  test('duas: surto, e a obrigação só onde a regra diz', () => {
    expect(faixa(DUAS)).toEqual({
      tom: 'crit',
      titulo: 'Duas pessoas: trate como surto',
      texto: 'Pare o prato, separe o que sobrou e avise a Vigilância agora. Em São Paulo, avisar passa a ser obrigação da loja em 01/02.',
    });
    expect(fraseDaVigilancia('SP', '2027-02-01')).toBe('Em São Paulo, avisar é obrigação da loja.');
    expect([fraseDaVigilancia('RJ', HOJE), fraseDaVigilancia(null, HOJE)]).toEqual(['', '']);
    expect(faixa(DUAS, 'RJ').texto).toBe('Pare o prato, separe o que sobrou e avise a Vigilância agora.');
    expect([faixa({ ...DUAS, pessoas: 3 }).titulo, faixa({ ...DUAS, pessoas: 14 }).titulo]).toEqual(['Três pessoas: trate como surto', '14 pessoas: trate como surto']);
  });
});

describe('O que fazer agora', () => {
  const situacao = (o: Partial<SituacaoDoCaso> = {}): SituacaoDoCaso => ({
    aberto: true, surto: UMA, feitos: {}, temPedido: true, foraDeVenda: [], separar: [{ nome: 'Blend de carne', recebido: '2027-01-15' }, { nome: 'Molho', recebido: null }],
    vigilancia: { cidade: 'Campinas', telefone: '0000' }, ...o,
  });

  test('uma pessoa: falar com o cliente vem primeiro, e a Vigilância é decisão da pessoa', () => {
    const r = oQueFazer(situacao());
    expect(r.map((p) => [p.passo, p.feito, p.primeiro])).toEqual([['responder', null, true], ['tirar', null, false], ['separar', null, false], ['guardar', 'Feito', false], ['vigilancia', null, false]]);
    expect(r.map((p) => p.texto)).toEqual([
      'O texto está pronto. Ele não diz que foi nem que não foi a comida.',
      'Sai de todos os canais que o Regem controla, com um toque. Voltar pede o PIN.',
      'Blend de carne de 15/01 e Molho. Etiqueta "NÃO USAR".',
      'Já guardei. Nada deste caso é apagado enquanto ele estiver aberto.',
      'Com uma pessoa só, a decisão é sua. O telefone é o da cidade.',
    ]);
  });

  test('duas: a Vigilância vai para o alto, na ordem do desenho', () => {
    const r = oQueFazer(situacao({ surto: DUAS }));
    expect(r.map((p) => p.passo)).toEqual(['vigilancia', 'tirar', 'separar', 'responder', 'guardar']);
    expect(r[0]).toMatchObject({ texto: 'Ligue agora. Eu não falo por você.', primeiro: true });
  });

  test('sem o telefone da cidade, diz que não tem; nunca inventa', () => {
    const sem = (cidade: string | null, surto: Surto) => oQueFazer(situacao({ surto, vigilancia: { cidade, telefone: null } })).find((p) => p.passo === 'vigilancia')?.texto;
    expect(sem('Campinas', UMA)).toBe('Com uma pessoa só, a decisão é sua. Eu ainda não tenho o telefone da Vigilância da sua cidade (Campinas): procure no site da prefeitura.');
    expect(sem(null, DUAS)).toBe('Avise agora. Eu não falo por você. Eu ainda não tenho o telefone da Vigilância da sua cidade: procure no site da prefeitura.');
  });

  test('o que já foi feito aparece com quem e quando, e o primeiro anda', () => {
    const r = oQueFazer(situacao({ feitos: { responder: 'Marina, às 10:45' }, foraDeVenda: ['X-bacon especial'] }));
    expect(r.map((p) => [p.passo, p.feito, p.primeiro])).toEqual([
      ['responder', 'Marina, às 10:45', false], ['tirar', 'Feito', false], ['separar', null, true], ['guardar', 'Feito', false], ['vigilancia', null, false],
    ]);
    expect(r[1].texto).toBe('X-bacon especial: fora de venda. Voltar pede o PIN.');
    // Com uma pessoa só, a Vigilância nunca vira "o primeiro": a decisão é dela.
    expect(oQueFazer(situacao({ feitos: { responder: 'a', separar: 'b' }, foraDeVenda: ['x'] })).some((p) => p.primeiro)).toBe(false);
  });

  test('sem o pedido, e com o caso fechado', () => {
    const r = oQueFazer(situacao({ temPedido: false, separar: [], aberto: false }));
    expect(r.find((p) => p.passo === 'tirar')?.texto).toBe('Eu não sei o que o cliente comeu. Quando ele disser, escolha o prato.');
    expect(r.find((p) => p.passo === 'separar')?.texto).toBe('O que sobrou dos ingredientes deste prato. Etiqueta "NÃO USAR".');
    expect(r.find((p) => p.passo === 'guardar')?.texto).toBe('O caso foi fechado. Os registros seguem o tempo de guarda da loja.');
  });
});

describe('As medidas do dia', () => {
  const em = (dia: string, hora: string) => relogio.instante(dia, hora);
  const medida = (id: string, dia: string, hora: string, valor: number, fora = false): Medida => ({
    id, em: em(dia, hora), gravadaEm: em(dia, hora), valor, limite: null, fora, quem: null, corrigeId: null, motivo: null, antes: [],
  });
  const versao: VersaoDaRotina = { id: 'v', desde: em('2027-01-01', '00:00'), horas: ['10:00', '17:00'], limite: null, folgas: [] };
  const doTurno = (pedidoEm: number, agora: number, medidas: Medida[], versoes = [versao]) =>
    medidasDoTurno({ em: pedidoEm, agora, relogio, dias: new Map(), equipamentos: [{ nome: 'Geladeira de carnes', versoes, medidas }] });

  test('o dia inteiro do pedido, com o que ninguém mediu em branco', () => {
    const r = doTurno(em(ONTEM, '20:14'), em(HOJE, '10:40'), [medida('a', ONTEM, '17:05', 3.3), medida('b', HOJE, '10:00', 3), medida('c', '2027-01-17', '17:00', 3)]);
    expect(r).toEqual([{ nome: 'Geladeira de carnes', medidas: [{ hora: '10:00', em: em(ONTEM, '10:00'), valor: null, fora: false }, { hora: '17:05', em: em(ONTEM, '17:05'), valor: 3.3, fora: false }] }]);
  });

  test('o pedido da madrugada é do turno da noite anterior', () => {
    expect(doTurno(em(HOJE, '01:30'), em(HOJE, '10:40'), [medida('a', ONTEM, '17:00', 3.3)])[0].medidas.map((m) => [m.hora, m.valor])).toEqual([['10:00', null], ['17:00', 3.3]]);
  });

  test('a hora que ainda não passou não é um branco', () => {
    expect(doTurno(em(HOJE, '11:00'), em(HOJE, '11:30'), [])[0].medidas.map((m) => m.hora)).toEqual(['10:00']);
    expect(doTurno(em(HOJE, '09:00'), em(HOJE, '09:10'), [])).toEqual([]);
  });
});

describe('O que o Regem juntou', () => {
  const CARNE: EntregaDoIngrediente = { nome: 'Blend de carne', lote: null, recebido: '2027-01-15', fornecedor: 'Frigorífico Serra Azul' };
  const fatos = (o: Partial<FatosDoCaso> = {}): FatosDoCaso => ({
    pedido: PEDIDO,
    semLoja: false,
    outros: { itens: [{ nome: 'X-bacon especial', pedidos: 14 }, { nome: 'Batata com queijo', pedidos: 1 }], total: 14 },
    juntos: [],
    entregas: [CARNE],
    semEntrega: [],
    semFicha: [],
    medidas: [
      { nome: 'Geladeira de carnes', medidas: [{ hora: '17:00', em: 1, valor: 3.3, fora: false }] },
      { nome: 'Freezer do hambúrguer', medidas: [{ hora: '17:00', em: 1, valor: -19.1, fora: false }] },
      { nome: 'Balcão frio', medidas: [{ hora: '16:00', em: 1, valor: 12, fora: true }, { hora: '18:00', em: 2, valor: null, fora: false }] },
    ],
    naCozinha: ['Ana', 'Téo'],
    amostra: { guarda: false, daquele: [] },
    ...o,
  });
  const linha = (f: FatosDoCaso, chave: string, veQuem = true) => oQueJuntei(f, veQuem).find((x) => x.chave === chave);

  test('o caso do desenho, linha por linha', () => {
    expect(oQueJuntei(fatos(), true).map((x) => [x.rotulo, x.linhas, x.nota, x.sabe])).toEqual([
      ['O pedido', ['4821, de 18/01/2027, às 20:14'], null, true],
      ['O que levou', ['X-bacon especial e Batata com queijo'], null, true],
      ['Quem mais levou', ['14 pedidos com X-bacon especial', '1 pedido com Batata com queijo'], 'Ninguém mais reclamou', true],
      ['De onde veio', ['Blend de carne, recebido em 15/01/2027 · Frigorífico Serra Azul'], 'Pela ordem de validade do estoque.', true],
      ['As temperaturas', ['Geladeira de carnes: 3,3 °C, às 17:00', 'Freezer do hambúrguer: −19,1 °C, às 17:00', 'Balcão frio: 12 °C, às 16:00 (fora da faixa); ninguém mediu às 18:00'], null, true],
      ['Quem estava na cozinha', ['Ana e Téo'], 'Pela escala. Só o presidente e o gerente veem', true],
      ['Amostra do prato', ['Esta loja não guarda'], 'A regra pede de quem serve por quilo ou bufê', true],
    ]);
  });

  test('o pedido que é suposição diz por quê', () => {
    expect(linha(fatos({ pedido: { ...PEDIDO, duvida: 'É o último pedido deste telefone. Confira com o cliente.' } }), 'pedido')?.nota).toBe('É o último pedido deste telefone. Confira com o cliente.');
  });

  test('quem mais reclamou', () => {
    expect(linha(fatos({ juntos: [SEGUNDO] }), 'outros')?.nota).toBe('1 deles reclamou em 19/01, às 10:31');
    expect(linha(fatos({ juntos: [SEGUNDO, SEGUNDO] }), 'outros')?.nota).toBe('2 deles reclamaram');
    expect(linha(fatos({ outros: { itens: [], total: 0 } }), 'outros')?.linhas).toEqual(['Nenhum outro pedido do dia']);
  });

  test('o que ele não sabe sai escrito como não sabido', () => {
    const nada = oQueJuntei(fatos({ pedido: null, entregas: [], medidas: null, naCozinha: [], amostra: { guarda: true, daquele: [] } }), true);
    // Sem o pedido não se sabe de que dia é: nada da cozinha é dito, nem "ninguém mediu".
    expect(nada.map((x) => [x.chave, x.linhas[0], x.sabe])).toEqual([
      ['pedido', 'Não sei qual é', false],
      ['medidas', 'Com o dia do pedido, eu junto as temperaturas e a amostra', false],
    ]);
    const semLoja = oQueJuntei(fatos({ semLoja: true, outros: null, medidas: null, naCozinha: [] }), true);
    expect(semLoja.map((x) => x.chave)).toEqual(['pedido', 'itens', 'ingredientes', 'medidas']);
    expect(semLoja[3]).toMatchObject({ rotulo: 'A cozinha naquele dia', linhas: ['O caso e o pedido não dizem de que loja são'], sabe: false });
    const semDados = oQueJuntei(fatos({ entregas: [], medidas: null, naCozinha: [], amostra: { guarda: true, daquele: [] } }), true);
    expect(semDados.slice(3).map((x) => [x.chave, x.linhas[0], x.sabe])).toEqual([
      ['ingredientes', 'O estoque não sabe de que entrega foi', false],
      ['medidas', 'Esta loja não anota as medidas no Regem', false],
      ['quem', 'A escala não diz', false],
      ['amostra', 'Ninguém guardou amostra naquele dia', false],
    ]);
    expect(linha(fatos({ medidas: [] }), 'medidas')).toMatchObject({ linhas: ['Não havia hora de medir naquele dia, e ninguém mediu'], sabe: false });
    expect(linha(fatos({ medidas: [{ nome: 'Geladeira', medidas: [{ hora: '10:00', em: 1, valor: null, fora: false }] }] }), 'medidas')).toMatchObject({ linhas: ['Geladeira: ninguém mediu às 10:00'], sabe: false });
    expect(linha(fatos({ entregas: [], semEntrega: ['Pão', 'Queijo'], semFicha: ['Batata com queijo'] }), 'ingredientes')).toEqual({
      chave: 'ingredientes', rotulo: 'De onde veio', linhas: ['O estoque não sabe de que entrega foi'], sabe: false,
      nota: 'Não sei de que entrega veio: Pão e Queijo. Sem ficha técnica, não sei o que foi em Batata com queijo.',
    });
    expect(linha(fatos({ entregas: [{ nome: 'Pão', lote: 'L9', recebido: null, fornecedor: null }] }), 'ingredientes')?.linhas).toEqual(['Pão · lote L9']);
  });

  test('quem estava na cozinha: só com a permissão a linha existe', () => {
    expect(linha(fatos(), 'quem', false)).toBeUndefined();
    expect(JSON.stringify(oQueJuntei(fatos(), false))).not.toContain('Téo');
  });

  test('a amostra guardada e a descartada', () => {
    const daquele = [{ hora: '12:10', gramas: 100, pratos: ['Feijão'], guardarAte: '21/01', descartada: null }, { hora: '12:40', gramas: 100, pratos: [], guardarAte: '21/01', descartada: '20/01/2027' }];
    expect(linha(fatos({ amostra: { guarda: true, daquele } }), 'amostra')?.linhas).toEqual(['100 g de Feijão, das 12:10: guardada até 21/01', '100 g, das 12:40: descartada em 20/01/2027']);
  });
});

describe('O texto da resposta', () => {
  const texto = (o: Partial<Parameters<typeof textoDaResposta>[0]> = {}) => textoDaResposta({ nome: 'Marina Exemplo', categoria: 'gerente', pedidoDia: ONTEM, hoje: HOJE, hora: '10:40', ...o });

  test('o do desenho, sem adivinhar o gênero de quem fala', () => {
    expect(texto()).toBe(
      'Sinto muito que você esteja passando mal. Quem fala é Marina, gerente da loja. Já estou olhando o seu pedido de ontem e como ele foi feito. ' +
        'Volto a falar com você ainda hoje, até as 13:00. Se precisar, procure um serviço de saúde. Você pode me contar o que sentiu e a que horas começou?',
    );
    expect(texto({ categoria: 'presidente' })).toContain('Quem fala é Marina, responsável pela loja.');
    expect(texto({ categoria: 'supervisao' })).toContain('Quem fala é Marina, da equipe da loja.');
    expect([texto({ pedidoDia: HOJE }), texto({ pedidoDia: '2027-01-16' })].map((t) => /seu pedido (.*?) e como/.exec(t)?.[1])).toEqual(['de hoje', 'de 16/01']);
    expect(texto({ pedidoDia: null })).toContain('Quero olhar o seu pedido e como ele foi feito: você me diz o dia, a hora e o que comeu?');
  });

  test('a hora de voltar a falar: duas horas depois, nunca de madrugada', () => {
    expect(['10:40', '11:00', '00:20', '07:00', '08:00', '19:30', '20:00', '20:01', '23:50'].map((h) => Object.values(voltaAFalar(h)).join(' '))).toEqual([
      'ainda hoje 13:00', 'ainda hoje 13:00', 'ainda hoje 10:00', 'ainda hoje 10:00', 'ainda hoje 10:00', 'ainda hoje 22:00', 'ainda hoje 22:00', 'amanhã 10:00', 'amanhã 10:00',
    ]);
  });
});

test('quem é chamado: um, e o seguinte depois de cinco minutos; ou os dois juntos', () => {
  expect([quemJaChama('gerente', 0), quemJaChama('gerente', 4.9), quemJaChama('gerente', 5), quemJaChama('presidente', 0), quemJaChama('presidente', 6), quemJaChama('os_dois', 0)]).toEqual([
    ['gerente'], ['gerente'], ['gerente', 'presidente'], ['presidente'], ['presidente', 'gerente'], ['gerente', 'presidente'],
  ]);
});
