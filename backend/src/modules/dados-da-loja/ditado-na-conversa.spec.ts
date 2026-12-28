import {
  ASSUNTOS_DOS_DADOS, CasoConferido, DaEquipe, NO_CASO, O_QUE_HOUVE_DITO, PedidoConferido, TEXTOS_DO_DITADO as T, casoDitado, foiContado, horaDita, lerPerguntaDosDados, mesmoNome, nomeDito,
  pedidoDitado,
} from './ditado-na-conversa';
import { O_QUE_HOUVE } from './vazamento.regras';

// O QUE CHEGA DA CONVERSA COM O MISTER (CD4): o que a IA repassa só vale quando a pessoa disse, e a recusa diz o que perguntar. O "hoje" e a hora da loja
// vão a tudo: nenhum teste daqui depende do dia em que roda (ERR-2070).

const HOJE = '2027-05-19';
const AGORA = { hoje: HOJE, hora: '09:20' };

describe('a pergunta', () => {
  const VAZIA = { assunto: null, numero: null, nome: '', lugar: '', oQueHouve: null };

  it('sem nada, ou com o que não existe, é um pouco de cada', () => {
    expect(lerPerguntaDosDados({})).toEqual(VAZIA);
    // A IA manda todos os campos: o vazio é "não disse" (V134).
    expect(lerPerguntaDosDados({ assuntoDosDados: '', qualPedidoOuCaso: '', lugarDaCamera: ' ', oQueHouve: '', loja: '' })).toEqual(VAZIA);
    expect(lerPerguntaDosDados({ assuntoDosDados: 'tudo', oQueHouve: 'fogo', qualPedidoOuCaso: null, lugarDaCamera: { a: 1 } })).toEqual(VAZIA);
  });

  it.each(ASSUNTOS_DOS_DADOS.map((a) => [a]))('o assunto: %s', (a) => {
    expect(lerPerguntaDosDados({ assuntoDosDados: a.toUpperCase() })).toEqual({ ...VAZIA, assunto: a });
  });

  it('sem o assunto, o campo que veio diz qual é', () => {
    expect(lerPerguntaDosDados({ oQueHouve: 'celular' })).toEqual({ ...VAZIA, assunto: 'vazou', oQueHouve: 'celular' });
    expect(lerPerguntaDosDados({ lugarDaCamera: 'vestiário' })).toEqual({ ...VAZIA, assunto: 'cameras', lugar: 'vestiário' });
    expect(lerPerguntaDosDados({ qualPedidoOuCaso: 'Caio' })).toEqual({ ...VAZIA, assunto: 'pedidos', nome: 'Caio' });
  });

  it.each([['51', 51], ['nº 51', 51], ['o pedido 51, da cliente', 51], [51, 51]])('o número: %p', (dito, numero) => {
    expect(lerPerguntaDosDados({ assuntoDosDados: 'vazou', qualPedidoOuCaso: dito })).toEqual({ ...VAZIA, assunto: 'vazou', numero });
  });
});

describe('o que a pessoa disse', () => {
  it('o nome vale quando toda palavra dele foi dita aqui', () => {
    const falas = ['a julia CAMPOS veio no balcão e quer apagar os dados'];
    expect(nomeDito('Júlia Campos', falas)).toBe(true);
    expect(nomeDito('Júlia', falas)).toBe(true);
    // A IA não completa o sobrenome sozinha.
    expect(nomeDito('Júlia Campos Teles', falas)).toBe(false);
    expect(nomeDito('Júlia Campos', [])).toBe(false);
    expect(nomeDito('', falas)).toBe(false);
  });
  it('"de" e "da" não contam; num nome curto, todas contam', () => {
    expect(nomeDito('Maria de Souza', ['foi a maria souza'])).toBe(true);
    expect(nomeDito('Jô', ['a Jô pediu'])).toBe(true);
    expect(nomeDito('Jô', ['alguém pediu'])).toBe(false);
  });
  it('o que houve: a metade das palavras', () => {
    const falas = ['mandei a lista de clientes para o grupo errado do whatsapp'];
    expect(foiContado('Uma lista de clientes foi para um grupo errado', falas)).toBe(true);
    expect(foiContado('Vazaram os cartões de todos os clientes na internet', falas)).toBe(false);
    expect(foiContado('...', falas)).toBe(false);
  });
  it('"Caio" acha "Caio Brandão", e não acha "Caique"', () => {
    expect(mesmoNome('caio', 'Caio Brandão')).toBe(true);
    expect(mesmoNome('Caio Brandao', 'Caio Brandão')).toBe(true);
    expect(mesmoNome('caio', 'Caique Brandão')).toBe(false);
    expect(mesmoNome('caio', null)).toBe(false);
    expect(mesmoNome('', 'Caio Brandão')).toBe(false);
  });
  it.each([
    ['22:05', '22:05'], ['22h05', '22:05'], ['22h', '22:00'], ['9', '09:00'], ['9 horas', '09:00'], ['0h30', '00:30'], ['', null], [undefined, null],
    ['24:00', 'invalida'], ['22:75', 'invalida'], ['de noite', 'invalida'], ['22:5', 'invalida'],
  ])('a hora: %p vira %p', (dita, certa) => {
    expect(horaDita(dita)).toBe(certa);
  });
});

describe('o pedido ditado', () => {
  const FALAS = ['a cliente Júlia Campos veio aqui no balcão', 'quer que a gente apague os dados dela, o telefone é (11) 98888-1234', 'e o Caio Brandão, que saiu, quer o vídeo de sábado das 20h às 21h no salão'];
  const DA_JULIA = { quem: 'cliente', quer: 'apagar', nome: 'Júlia Campos', porOnde: 'loja' };
  const ditar = (d: Record<string, unknown> = {}, falas: readonly string[] = FALAS) => pedidoDitado({ ...DA_JULIA, ...d }, falas, HOJE);
  const erro = (d: Record<string, unknown>, falas?: readonly string[]): string | null => {
    const r = ditar(d, falas);
    return 'erro' in r ? r.erro : null;
  };

  it('o do balcão, hoje', () => {
    expect(ditar()).toEqual({ pedido: { ...DA_JULIA, dia: HOJE } });
    expect(ditar({ telefone: '(11) 98888-1234', dia: '2027-05-18' })).toEqual({ pedido: { ...DA_JULIA, dia: '2027-05-18', telefone: '11988881234' } });
  });

  it.each([
    ['quem', { quem: '' }, T.quem], ['quem não existe', { quem: 'vizinho' }, T.quem], ['o que quer', { quer: '' }, T.quer],
    // "Não quero promoção" é o SAIR, que para na hora: nunca vira pedido por aqui.
    ['promoção', { quer: 'promocao' }, T.quer], ['o nome', { nome: '' }, T.nome], ['um nome sem letra', { nome: '12' }, T.nome], ['por onde', { porOnde: '' }, T.porOnde],
    ['um dia que não existe', { dia: '2027-02-30' }, T.dia], ['um dia por extenso', { dia: 'ontem' }, T.dia],
  ])('falta %s: a recusa diz o que perguntar', (_, d, certo) => {
    expect(erro(d)).toBe(certo);
  });

  it('o nome e o telefone são os que a pessoa disse, e não os que a IA achou', () => {
    expect(erro({ nome: 'Júlia Campos Teles' })).toBe(T.nomeDeFora);
    expect(erro({}, ['apaga os dados da moça que veio hoje'])).toBe(T.nomeDeFora);
    expect(erro({ telefone: '11 97777-0000' })).toBe(T.telefoneDeFora);
    expect(erro({ telefone: '98888-1234' })).toBe(T.telefone);
  });

  describe('a gravação', () => {
    const DO_CAIO = { quem: 'equipe', quer: 'gravacao', nome: 'Caio Brandão', porOnde: 'telefone', gravadoNoDia: '2027-05-15', das: '20h', ate: '21:00', camera: 'salão' };
    const semA = (campo: string): Record<string, unknown> => ({ ...DO_CAIO, [campo]: '' });
    it('leva o dia, as horas e a câmera', () => {
      expect(pedidoDitado(DO_CAIO, FALAS, HOJE)).toEqual({
        pedido: { quem: 'equipe', quer: 'gravacao', nome: 'Caio Brandão', porOnde: 'telefone', dia: HOJE, gravadoDia: '2027-05-15', gravadoDe: '20:00', gravadoAte: '21:00', gravadoOnde: 'salão' },
      });
      const { pedido } = pedidoDitado({ ...semA('das'), ate: '', camera: '' }, FALAS, HOJE) as { pedido: PedidoConferido };
      expect(Object.keys(pedido).sort()).toEqual(['dia', 'gravadoDia', 'nome', 'porOnde', 'quem', 'quer']);
    });
    it('sem o dia não dá para separar', () => {
      expect(pedidoDitado(semA('gravadoNoDia'), FALAS, HOJE)).toEqual({ erro: T.diaDaGravacao });
      expect(pedidoDitado({ ...DO_CAIO, gravadoNoDia: '2027-05-32' }, FALAS, HOJE)).toEqual({ erro: T.dia });
      expect(pedidoDitado({ ...DO_CAIO, das: 'à noite' }, FALAS, HOJE)).toEqual({ erro: T.hora });
    });
    it('num pedido que não é de gravação, o que veio dela não entra', () => {
      expect(ditar({ gravadoNoDia: '2027-05-15', das: '20h', camera: 'salão' })).toEqual({ pedido: { ...DA_JULIA, dia: HOJE } });
    });
  });

  it.each([[null], [undefined], ['apaga tudo'], [[DA_JULIA]], [42]])('o que não é um pedido (%p) volta com a primeira pergunta', (v) => {
    expect(pedidoDitado(v, FALAS, HOJE)).toEqual({ erro: T.quem });
  });
});

describe('o caso ditado', () => {
  const EQUIPE: DaEquipe[] = [
    { id: 'nilo', nome: 'Nilo Ramos', voce: true }, { id: 'ana1', nome: 'Ana Prado', voce: false }, { id: 'ana2', nome: 'Ana Prado Lima', voce: false }, { id: 'caio', nome: 'Caio Brandão', voce: false },
  ];
  const FALAS = ['roubaram o celular do caixa ontem às 21h50, quem usava era o Caio Brandão, a gente soube 22h05', 'ou foi a Ana Prado Lima', 'mandei a planilha dos clientes para o fornecedor errado'];
  const DO_CELULAR = { oQueHouve: 'celular', comoSumiu: 'furtado', quemUsava: 'Caio Brandão' };
  const ditar = (d: Record<string, unknown> = {}, falas: readonly string[] = FALAS) => casoDitado({ ...DO_CELULAR, ...d }, falas, AGORA, EQUIPE);
  const caso = (d: Record<string, unknown> = {}, falas?: readonly string[]): CasoConferido => {
    const r = ditar(d, falas);
    if ('erro' in r) throw new Error(r.erro);
    return r.caso;
  };
  const erro = (d: Record<string, unknown>, falas?: readonly string[]): string | null => {
    const r = ditar(d, falas);
    return 'erro' in r ? r.erro : null;
  };

  it('todo jeito de contar cai num dos quatro casos da tela', () => {
    expect(Object.keys(NO_CASO).sort()).toEqual([...O_QUE_HOUVE_DITO].sort());
    expect(new Set(Object.values(NO_CASO).map((x) => x.oQue))).toEqual(new Set(O_QUE_HOUVE));
    for (const { oQue, aparelho } of Object.values(NO_CASO)) expect(oQue === 'aparelho').toBe(aparelho !== null);
  });

  it('sem dizer quando soube, vale agora, e a mensagem mostra', () => {
    expect(caso()).toEqual({
      oQue: 'aparelho', aparelho: 'celular', como: 'furtado', soubeDia: HOJE, soubeHora: '09:20', soubeAgora: true, foiDia: null, foiHora: null,
      usava: { id: 'caio', nome: 'Caio Brandão' }, whatsappNele: null, contou: null,
    });
  });
  it('com os dias e as horas', () => {
    expect(caso({ soubeNoDia: '2027-05-18', soubeAsHoras: '22h05', aconteceuNoDia: '2027-05-18', aconteceuAsHoras: '21:50', whatsappNele: 'não' })).toMatchObject({
      soubeDia: '2027-05-18', soubeHora: '22:05', soubeAgora: false, foiDia: '2027-05-18', foiHora: '21:50', whatsappNele: false,
    });
    // Só a hora, e ela já passou: foi hoje.
    expect(caso({ soubeAsHoras: '08:30', aconteceuAsHoras: '8h' })).toMatchObject({ soubeDia: HOJE, soubeHora: '08:30', foiDia: HOJE, foiHora: '08:00' });
    expect(caso({ whatsappNele: 'sim' }).whatsappNele).toBe(true);
    expect(caso({ whatsappNele: 'talvez' }).whatsappNele).toBeNull();
  });

  it.each([
    ['o que houve', { oQueHouve: '' }, T.oQueHouve], ['como sumiu', { comoSumiu: '' }, T.como], ['quem usava', { quemUsava: '' }, T.quemUsava],
    // Ontem sem a hora: o prazo conta da hora em que a loja soube.
    ['a hora em que soube', { soubeNoDia: '2027-05-18' }, T.horaQueSoube], ['a hora em que aconteceu', { aconteceuNoDia: '2027-05-18' }, T.horaDoQueHouve],
    ['o dia, com uma hora que ainda não chegou', { soubeAsHoras: '22:05' }, T.horaQueNaoChegou], ['o dia do que houve, com uma hora que ainda não chegou', { aconteceuAsHoras: '21:50' }, T.horaQueNaoChegou],
    ['uma hora de verdade', { soubeAsHoras: 'tarde' }, T.hora], ['um dia que existe', { soubeNoDia: '2027-02-30', soubeAsHoras: '10:00' }, T.dia],
  ])('falta %s: a recusa diz o que perguntar', (_, d, certo) => {
    expect(erro(d)).toBe(certo);
  });

  describe('quem usava o Regem no aparelho', () => {
    it('quem fala, ninguém, e quando a pessoa não sabe', () => {
      expect(caso({ quemUsava: 'eu' }).usava).toEqual({ id: 'nilo', nome: 'Nilo Ramos' });
      expect(caso({ quemUsava: 'Eu mesmo' }).usava).toEqual({ id: 'nilo', nome: 'Nilo Ramos' });
      expect(caso({ quemUsava: 'ninguem' }).usava).toBe('ninguem');
      expect(caso({ quemUsava: 'Ninguém' }).usava).toBe('ninguem');
      expect(caso({ quemUsava: 'nao_sei' }).usava).toBe('nao_sei');
      expect(caso({ quemUsava: 'não sei' }).usava).toBe('nao_sei');
    });
    it('o nome é o de alguém da loja, e foi dito aqui', () => {
      expect(caso({ quemUsava: 'Caio' }).usava).toEqual({ id: 'caio', nome: 'Caio Brandão' });
      expect(erro({ quemUsava: 'Bianca' })).toBe(T.naoAcheiQuem);
      expect(erro({}, ['roubaram o celular do caixa'])).toBe(T.nomeDeFora);
      // O nome de quem fala, a IA conhece.
      expect(caso({ quemUsava: 'Nilo Ramos' }, ['roubaram o meu celular']).usava).toEqual({ id: 'nilo', nome: 'Nilo Ramos' });
    });
    it('dois nomes iguais: pergunta o sobrenome; o nome inteiro de uma delas resolve', () => {
      expect(erro({ quemUsava: 'Ana' })).toBe(T.maisDeUma);
      expect(caso({ quemUsava: 'Ana Prado' }).usava).toEqual({ id: 'ana1', nome: 'Ana Prado' });
      expect(caso({ quemUsava: 'Ana Prado Lima' }).usava).toEqual({ id: 'ana2', nome: 'Ana Prado Lima' });
    });
    it('quem fala e não está na lista da loja não vira outra pessoa', () => {
      expect(casoDitado({ ...DO_CELULAR, quemUsava: 'eu' }, FALAS, AGORA, EQUIPE.filter((p) => !p.voce))).toEqual({ erro: T.naoAcheiQuem });
    });
  });

  describe('sem aparelho', () => {
    it('o WhatsApp clonado não pede quem usava nem como sumiu, e não guarda o que o caso não mostra', () => {
      expect(casoDitado({ oQueHouve: 'whatsapp_clonado', comoSumiu: 'furtado', quemUsava: 'Caio', whatsappNele: 'sim', contou: 'clonaram o whatsapp' }, FALAS, AGORA, EQUIPE)).toEqual({
        caso: { oQue: 'whatsapp', aparelho: null, como: null, soubeDia: HOJE, soubeHora: '09:20', soubeAgora: true, foiDia: null, foiHora: null, usava: null, whatsappNele: null, contou: null },
      });
      expect(caso({ contou: 'roubaram o celular do caixa' }).contou).toBeNull();
    });
    it('um dado com a pessoa errada: o que houve é o que a pessoa contou', () => {
      const da = (contou: string) => casoDitado({ oQueHouve: 'pessoa_errada', contou }, FALAS, AGORA, EQUIPE);
      expect(da('A planilha dos clientes foi para o fornecedor errado')).toMatchObject({ caso: { oQue: 'pessoa_errada', contou: 'A planilha dos clientes foi para o fornecedor errado' } });
      expect(da('')).toMatchObject({ caso: { contou: null } });
      expect(da('Os cartões de crédito vazaram na internet inteira')).toEqual({ erro: T.contouDeFora });
    });
    it('"outra coisa" sem contar o quê não abre', () => {
      expect(casoDitado({ oQueHouve: 'outro' }, FALAS, AGORA, EQUIPE)).toEqual({ erro: T.contou });
    });
  });

  it.each([[null], ['roubaram o celular'], [[]], [7]])('o que não é um caso (%p) volta com a primeira pergunta', (v) => {
    expect(casoDitado(v, FALAS, AGORA, EQUIPE)).toEqual({ erro: T.oQueHouve });
  });
});

it('toda recusa diz o que fazer, em português simples, sem travessão', () => {
  for (const t of Object.values(T)) {
    expect(t).toMatch(/Pergunte|Confirme|Use as|deixe vazio/);
    expect(t).not.toMatch(/[—–]/);
  }
});
