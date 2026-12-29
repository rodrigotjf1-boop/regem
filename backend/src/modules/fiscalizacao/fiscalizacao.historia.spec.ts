import type { CasoDoBanco, PontoLido } from './casos.leitura';
import type { EventoLido, TipoDoEvento } from './fiscalizacao.comum';
import { contarAHistoria } from './fiscalizacao.historia';
import { doDesenho } from './prototipo.teste-spec';

// "O QUE ACONTECEU" (QF1): a frase de cada passo. O papel e o "agora" são os do desenho: quinta, 08/04/2027, às 10:20.

const FUSO = 'America/Sao_Paulo';
const EU = 'eu';
const NOMES = { advogado: 'Dr. Reis', contadora: null };
const em = (dia: string, hora: string): Date => new Date(`${dia}T${hora}:00-03:00`);

const caso = (id: string, mudar: Partial<CasoDoBanco> = {}): CasoDoBanco => ({
  ...doDesenho(id), temLinha: true, prazoDito: false, recebidoNoPapel: null, passos: 0, encerrado: false, encerradoEm: null, veioDaCaixa: false, venceEm: null, folgaDias: null,
  temArquivo: true, entrouEm: em('2027-04-01', '09:15'), entrouPorId: EU, entrouPor: 'Sérgio Prado', ...mudar,
});
const evento = (tipo: TipoDoEvento, mudar: Partial<EventoLido> = {}): EventoLido => ({ tipo, dia: null, texto: null, porId: 'marina', porNome: 'Marina Dias', detalhe: {}, em: em('2027-04-07', '15:00'), ponto: null, ...mudar });
const ponto = (mudar: Partial<PontoLido> = {}): PontoLido => ({
  id: 'p1', casoId: 'c1', lojaId: 'centro', texto: 'Trocar a borracha da geladeira', ate: '2027-04-09', feitoDia: null, feitoEm: null, feitoPorId: null, feitoPor: null, pelaTarefa: false,
  tarefaId: 't1', com: 'Marina', fotos: [], comFoto: false, ...mudar,
});
const historia = (c: CasoDoBanco, eventos: EventoLido[], pontos: PontoLido[] = []) => contarAHistoria(c, { eventos, pontos, nomes: NOMES, eu: EU, fuso: FUSO });
/** A última frase, com um evento só. */
const frase = (tipo: TipoDoEvento, mudar: Partial<EventoLido> = {}, c = caso('vigi')): string => historia(c, [evento(tipo, mudar)]).pop()!.texto;

describe('a frase de cada passo', () => {
  const FRASES: Record<TipoDoEvento, Array<[Partial<EventoLido>, string]>> = {
    visita_comecou: [[{}, 'Marina avisou que o fiscal chegou']],
    visita_mudou: [[{ detalhe: { orgao: 'procon' } }, 'Marina corrigiu o órgão: Procon'], [{ detalhe: { saiu: false } }, 'Marina corrigiu: o fiscal ainda estava na loja']],
    fiscal_anotado: [[{}, 'Marina anotou quem é o fiscal']],
    foto: [[{}, 'Marina tirou 1 foto'], [{ ponto: 'Fechar o ralo da cozinha' }, 'Marina pôs a foto de como ficou: Fechar o ralo da cozinha']],
    pergunta: [[{ texto: 'De quando é a limpeza da caixa-d\'água?' }, 'O fiscal perguntou: "De quando é a limpeza da caixa-d\'água?"']],
    saiu: [[{}, 'O fiscal foi embora']],
    papel_mandado: [[{}, 'Marina mandou o papel']],
    orientou: [[{}, 'O fiscal só orientou, sem deixar papel']],
    engano: [[{}, 'Marina disse que foi engano']],
    conferiu: [[{ porId: EU }, 'Você conferiu o papel e guardou com as datas']],
    mudou: [
      [{ porId: EU, detalhe: { campos: ['prazo'] } }, 'Você mudou o prazo'],
      [{ porId: EU, detalhe: { campos: ['orgao', 'tipo', 'prazo'] } }, 'Você mudou o órgão, o tipo e o prazo'],
      [{ porId: EU, detalhe: { campos: ['prazo'], onde: 'vencimentos' } }, 'Você mudou o prazo, pela tela de Vencimentos'],
    ],
    ponto_novo: [[{ porId: EU, detalhe: { quantos: 1 } }, 'Você pôs 1 coisa na lista da loja'], [{ porId: EU, detalhe: { quantos: 3 } }, 'Você pôs 3 coisas na lista da loja']],
    ponto_feito: [[{ ponto: 'Trocar a borracha', detalhe: { comFoto: true } }, 'Marina arrumou: Trocar a borracha, com foto'], [{ ponto: 'Trocar a borracha' }, 'Marina arrumou: Trocar a borracha']],
    ponto_desfeito: [[{ ponto: 'Trocar a borracha' }, 'Marina voltou para a lista: Trocar a borracha']],
    ponto_tirado: [[{ porId: EU, ponto: 'Trocar a borracha' }, 'Você tirou da lista: Trocar a borracha']],
    entregou: [
      [{ detalhe: { como: 'defesa', quem: 'advogado', protocolo: '88/2027' } }, 'Dr. Reis entregou a defesa, com o protocolo 88/2027'],
      [{ detalhe: { como: 'defesa', quem: 'contadora', protocolo: null } }, 'A contabilidade entregou a defesa, sem número de protocolo'],
      [{ detalhe: { como: 'defesa', protocolo: '88/2027', onde: 'vencimentos' } }, 'A defesa foi entregue, com o protocolo 88/2027, pela tela de Vencimentos'],
      [{ detalhe: { como: 'multa' } }, 'A multa foi paga'],
    ],
    decidiu: [
      [{ detalhe: { como: 'aceita' } }, 'A defesa foi aceita'],
      [{ detalhe: { como: 'multa', valor: 120000 } }, 'A multa ficou, de R$ 1.200,00'],
      [{ detalhe: { como: 'multa', valor: null, recurso: true } }, 'A multa ficou, e abriu o prazo do recurso'],
      [{ detalhe: { como: 'mais_papeis' } }, 'O órgão pediu mais papéis, e abriu um prazo novo'],
    ],
    desfez: [[{ porId: EU, detalhe: { passo: 'decisao' } }, 'Você desfez a decisão'], [{ porId: EU, detalhe: { passo: 'protocolo', onde: 'vencimentos' } }, 'Você desfez a entrega, pela tela de Vencimentos']],
  };

  it.each(Object.entries(FRASES).flatMap(([tipo, l]) => l.map(([mudar, texto]) => [tipo, texto, mudar] as const)))('%s: %s', (tipo, texto, mudar) => {
    expect(frase(tipo as TipoDoEvento, mudar)).toBe(texto);
  });

  it('num pedido de informação não há defesa: sai "a resposta"', () => {
    const c = caso('procon');
    expect(frase('entregou', { detalhe: { como: 'defesa', quem: 'advogado', protocolo: '9' } }, c)).toBe('Dr. Reis entregou a resposta, com o protocolo 9');
    expect(frase('decidiu', { detalhe: { como: 'aceita' } }, c)).toBe('A resposta foi aceita');
  });

  it('quem não tem nome no cadastro sai pelo que é, e quem lê aparece como "Você"', () => {
    expect(historia(caso('vigi'), [evento('entregou', { detalhe: { como: 'defesa', quem: 'loja', protocolo: '1' } })]).pop()!.texto).toBe('A loja entregou a defesa, com o protocolo 1');
    expect(frase('fiscal_anotado', { porId: null, porNome: null })).toBe('Alguém da equipe anotou quem é o fiscal');
    expect(frase('fiscal_anotado', { porId: EU })).toBe('Você anotou quem é o fiscal');
  });
});

describe('a ordem e as datas', () => {
  it('começa por como o papel entrou, e cada linha diz o dia e a hora da loja', () => {
    expect(historia(caso('vigi'), [evento('mudou', { porId: EU, detalhe: { campos: ['prazo'] } })])).toEqual([
      { quando: '01/04, 09:15', texto: 'Você guardou o papel em Vencimentos' },
      { quando: '07/04, 15:00', texto: 'Você mudou o prazo' },
    ]);
    // Pela caixa do presidente: foi alguém da loja quem mandou.
    expect(historia(caso('vigi', { veioDaCaixa: true, entrouPorId: 'marina', entrouPor: 'Marina Dias' }), [])).toEqual([{ quando: '01/04, 09:15', texto: 'Marina mandou o papel ao presidente' }]);
    // O fuso é o da loja, não o da máquina.
    expect(contarAHistoria(caso('vigi'), { eventos: [], pontos: [], nomes: NOMES, eu: EU, fuso: 'America/Manaus' })[0].quando).toBe('01/04, 08:15');
  });

  it('o papel que entrou por aqui não diz isso duas vezes', () => {
    const l = historia(caso('vigi', { veioDaCaixa: true }), [evento('papel_mandado', { em: em('2027-04-01', '09:15') }), evento('conferiu', { porId: EU })]);
    expect(l.map((x) => x.texto)).toEqual(['Marina mandou o papel', 'Você conferiu o papel e guardou com as datas']);
  });

  it('o dia que a pessoa disse manda; quando é outro, conta também em que dia anotaram', () => {
    expect(historia(caso('vigi'), [evento('entregou', { dia: '2027-04-06', detalhe: { como: 'defesa', quem: 'advogado', protocolo: '88/2027' } })]).pop()).toEqual({
      quando: '06/04', texto: 'Dr. Reis entregou a defesa, com o protocolo 88/2027. Anotado em 07/04',
    });
    // No mesmo dia, vale a hora em que foi anotado.
    expect(historia(caso('vigi'), [evento('entregou', { dia: '2027-04-07', detalhe: { como: 'multa' } })]).pop()).toEqual({ quando: '07/04, 15:00', texto: 'A multa foi paga' });
    // Outro ano aparece escrito.
    expect(historia(caso('vigi'), [evento('decidiu', { dia: '2026-12-21', detalhe: { como: 'aceita' } })]).pop()!.quando).toBe('21/12/2026');
  });

  it('as fotos seguidas da mesma pessoa são uma linha só, com a hora da primeira', () => {
    const foto = (hora: string, porId = 'marina', porNome = 'Marina Dias') => evento('foto', { em: em('2027-04-07', hora), porId, porNome });
    const l = historia(caso('dez', { papel: 'sem_papel' }), [
      evento('visita_comecou', { em: em('2027-04-07', '15:00') }), foto('15:06'), foto('15:08'), foto('15:09', 'caio', 'Caio Melo'), foto('15:10'),
      evento('pergunta', { em: em('2027-04-07', '15:12'), texto: 'Quem limpa a coifa?' }), foto('15:20'),
    ]);
    expect(l).toEqual([
      { quando: '07/04, 15:00', texto: 'Marina avisou que o fiscal chegou' },
      { quando: '07/04, 15:06', texto: 'Marina tirou 2 fotos' },
      { quando: '07/04, 15:09', texto: 'Caio tirou 1 foto' },
      { quando: '07/04, 15:10', texto: 'Marina tirou 1 foto' },
      { quando: '07/04, 15:12', texto: 'O fiscal perguntou: "Quem limpa a coifa?"' },
      { quando: '07/04, 15:20', texto: 'Marina tirou 1 foto' },
    ]);
  });
});

describe('o que foi feito fora daqui não deixa buraco', () => {
  const ENCERRADO = { encerrado: true, encerradoEm: em('2027-04-05', '11:30'), entregueDia: '2027-04-05', protocolo: '88/2027' };

  it('o papel encerrado em Vencimentos, sem passo nenhum aqui, entra pela data dele', () => {
    expect(historia(caso('vigi', ENCERRADO), []).pop()).toEqual({ quando: '05/04, 11:30', texto: 'A defesa foi entregue, com o protocolo 88/2027, pela tela de Vencimentos' });
    expect(historia(caso('vigi', { ...ENCERRADO, multaPaga: true, protocolo: null }), []).pop()!.texto).toBe('A multa foi paga, pela tela de Vencimentos');
    // O dia da entrega é outro: os dois aparecem.
    expect(historia(caso('vigi', { ...ENCERRADO, entregueDia: '2027-04-02' }), []).pop()).toEqual({
      quando: '02/04', texto: 'A defesa foi entregue, com o protocolo 88/2027, pela tela de Vencimentos. Anotado em 05/04',
    });
  });

  it('a entrega que já está na história não aparece de novo; a desfeita e refeita lá, sim', () => {
    const entregou = evento('entregou', { em: em('2027-04-05', '11:30'), detalhe: { como: 'defesa', quem: 'advogado', protocolo: '88/2027' } });
    expect(historia(caso('vigi', ENCERRADO), [entregou]).filter((l) => /entreg/.test(l.texto))).toHaveLength(1);
    const desfez = evento('desfez', { em: em('2027-04-05', '12:00'), porId: EU, detalhe: { passo: 'protocolo' } });
    const l = historia(caso('vigi', { ...ENCERRADO, encerradoEm: em('2027-04-06', '09:00'), entregueDia: '2027-04-06' }), [entregou, desfez]);
    expect(l.map((x) => x.texto).slice(1)).toEqual([
      'Dr. Reis entregou a defesa, com o protocolo 88/2027', 'Você desfez a entrega', 'A defesa foi entregue, com o protocolo 88/2027, pela tela de Vencimentos',
    ]);
    // Só a decisão foi desfeita: a entrega continua valendo, e não se repete.
    expect(historia(caso('vigi', ENCERRADO), [entregou, evento('desfez', { detalhe: { passo: 'decisao' } })]).filter((x) => /entregou|foi entregue/.test(x.texto))).toHaveLength(1);
  });

  it('a tarefa concluída em Tarefas entra no lugar dela', () => {
    const feito = ponto({ feitoDia: '2027-04-06', feitoEm: em('2027-04-06', '18:40'), feitoPorId: 'caio', feitoPor: 'Caio Melo', pelaTarefa: true, comFoto: true });
    expect(historia(caso('vigi'), [evento('mudou', { porId: EU, detalhe: { campos: ['prazo'] } })], [feito]).map((l) => l.texto)).toEqual([
      'Você guardou o papel em Vencimentos', 'Caio arrumou: Trocar a borracha da geladeira, com foto', 'Você mudou o prazo',
    ]);
    // Dado como feito aqui, quem conta é o evento, uma vez.
    expect(historia(caso('vigi'), [evento('ponto_feito', { ponto: feito.texto })], [{ ...feito, pelaTarefa: false }]).filter((l) => /arrumou/.test(l.texto))).toHaveLength(1);
  });

  it('o aviso da caixa do Ministério vem antes de tudo', () => {
    const c = caso('trab');
    expect(c.caixaDia).toBeTruthy();
    expect(historia(c, [])[0]).toEqual({ quando: `${c.caixaDia!.slice(8)}/${c.caixaDia!.slice(5, 7)}`, texto: 'O aviso entrou na caixa do Ministério do Trabalho' });
  });
});
