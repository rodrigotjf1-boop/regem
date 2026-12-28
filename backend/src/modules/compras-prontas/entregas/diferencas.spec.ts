import type { Embalagem } from '../quanto-pedir';
import { porQueNaoAbate, porQueNaoVolta } from '../../contas-a-pagar/abatimento-da-conta.service';
import { AGORA, insumo } from '../compras-prontas.teste-spec';
import { asOutrasDaEntrega, cabeNaOutra, comOQueElaDisse, jaDisse, sobreOQue } from './conferencia';
import { parteQueChegou } from './diferenca';
import { oQueMudouDepois, respostaDita, type Medida } from './diferenca.textos';
import type { DiferencaLida, OutroRascunho } from './diferencas.banco';
import { mesmaEntrega, planejarCobrancas, planejarDiferencas, refazerAConta, type Guardada, type LinhaRecebida } from './diferencas.plano';
import {
  acoesDaDiferenca, asOutrasDaMensagem, comASituacao, contaNaTela, naGaveta, naLista, oQuePergunta, perguntasDaDiferenca, propostaDaValidade, vazioPorExtenso,
  type ParaAGaveta, type Vista,
} from './diferencas.telas';
import type { EntregaLida } from './entregas.leitura';
import { conferirTextoDaCobranca, daCobranca, mensagemDaCobranca, mensagemDoRecado } from './mensagens-da-entrega';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE NASCE, MUDA E SOME, e o que cada pessoa pode fazer com a diferença. Só as regras: o banco está em `diferencas-pg.spec.ts`.

const [TOMATE, HORTI] = ['item-tomate', 'fornecedor-horti'];
const LOJA = { id: 'loja-centro', nome: 'Centro', fuso: 'America/Sao_Paulo', sozinha: false };
const medida = (chave: string): Medida => {
  const i = insumo(chave);
  return { unidade: i.un, embalagem: { unidade: i.emb, fator: i.por, origem: 'cadastro' } };
};
const SOLTO = (unidade: string): Medida => ({ unidade, embalagem: { unidade, fator: 1, origem: 'sem' } as Embalagem });

/** Tomate: pediram 10 caixas de 6 kg, a nota cobrou 10 e chegaram 8, a R$ 48,00 a caixa. */
const linha = (o: Partial<LinhaRecebida> = {}): LinhaRecebida => ({
  linhaId: 'l1', origem: 'compra', documentoId: 'pedido-1', itemId: TOMATE, fornecedorId: HORTI, dia: '2027-01-11', conferidaEm: '2027-01-11T12:41:00.000Z',
  notaRef: '4.812', motivo: 'parcial', pedido: 60, nota: 60, notaDe: 'sefaz', chegou: 48, custo: 8, validade: null, fotoRef: null, ...o,
});
/** A mesma linha, já guardada pela volta de antes. */
function guardada(l: LinhaRecebida, o: Partial<Guardada> = {}): Guardada {
  const [nova] = planejarDiferencas([l], []).nascem;
  return {
    ...nova, id: `d-${l.linhaId}`, precoDito: false, fornecedorDito: false, fotoDita: false, mudou: null, presa: false, soOQueChegou: false, ...o,
  };
}
const nada = { nascem: [], mudam: [], somem: [], avisam: [] };

describe('o que nasce, muda e some', () => {
  it('nasce do recebimento, com a conta feita; o que chegou certo não vira nada', () => {
    const { nascem, ...resto } = planejarDiferencas([linha(), linha({ linhaId: 'l2', motivo: 'ok' }), linha({ linhaId: 'l3', motivo: 'excedente', chegou: 66 })], []);
    expect(nascem).toHaveLength(1);
    expect(nascem[0]).toMatchObject({ linhaId: 'l1', quantidade: 12, valorCentavos: 9600, falta: null, nota: 60, notaDe: 'sefaz' });
    expect(resto).toEqual({ mudam: [], somem: [], avisam: [] });
    // De novo, com ela guardada: nada muda.
    expect(planejarDiferencas([linha()], [guardada(linha())])).toEqual(nada);
  });
  it('a nota que cobrou só o que chegou nem nasce, e a entrada que nunca houve também não', () => {
    expect(planejarDiferencas([linha({ nota: 48 }), linha({ linhaId: 'l2', chegou: null })], [])).toEqual(nada);
  });
  it('sem saber da nota ou de quem veio, nasce perguntando', () => {
    const [semNota] = planejarDiferencas([linha({ nota: null, notaDe: null })], []).nascem;
    expect(semNota).toMatchObject({ falta: 'nota', quantidade: null, valorCentavos: null });
    const [semFornecedor] = planejarDiferencas([linha({ fornecedorId: null })], []).nascem;
    expect(semFornecedor).toMatchObject({ falta: 'fornecedor', quantidade: 12, valorCentavos: 9600 });
  });
  it('o recebimento corrigido muda a que ninguém cobrou, e o desfeito a tira', () => {
    const g = guardada(linha());
    const { mudam } = planejarDiferencas([linha({ chegou: 54 })], [g]);
    expect(mudam).toEqual([expect.objectContaining({ id: g.id, chegou: 54, quantidade: 6, valorCentavos: 4800 })]);
    expect(planejarDiferencas([linha({ chegou: null })], [g])).toEqual({ ...nada, somem: [g.id] });
    expect(planejarDiferencas([], [g])).toEqual({ ...nada, somem: [g.id] });
    // Corrigida para o que a nota cobrou: fecha sozinha, e reabre se o recebimento mudar de novo.
    const fechou = planejarDiferencas([linha({ chegou: 60 })], [g]).mudam[0];
    expect(fechou).toMatchObject({ quantidade: 0, falta: null });
    expect(planejarDiferencas([linha()], [{ ...g, ...fechou, soOQueChegou: true }]).mudam[0]).toMatchObject({ quantidade: 12 });
  });
  it('a já cobrada não muda por baixo da mensagem: a tela conta o que mudou, uma vez, e desdiz se voltar', () => {
    const presa = guardada(linha(), { presa: true });
    expect(planejarDiferencas([linha({ chegou: 54, custo: 9 })], [presa])).toEqual({ ...nada, avisam: [{ id: presa.id, mudou: { chegou: 54, custo: 9 } }] });
    const avisada = { ...presa, mudou: { chegou: 54, custo: 9 } };
    expect(planejarDiferencas([linha({ chegou: 54, custo: 9 })], [avisada])).toEqual(nada);
    expect(planejarDiferencas([linha()], [avisada])).toEqual({ ...nada, avisam: [{ id: presa.id, mudou: null }] });
    expect(planejarDiferencas([], [presa])).toEqual({ ...nada, avisam: [{ id: presa.id, mudou: { desfeita: true } }] });
    // O preço que a versão de agora não sabe dizer não é mudança.
    expect(planejarDiferencas([linha({ custo: null })], [presa])).toEqual(nada);
  });

  describe('uma diferença por entrega: a mesma, pelo pedido e pela nota avulsa', () => {
    const pelaNota = (o: Partial<LinhaRecebida> = {}) =>
      linha({ linhaId: 'r1', origem: 'recebimento', documentoId: 'nota-1', pedido: null, notaDe: 'recebimento', conferidaEm: '2027-01-11T13:00:00.000Z', ...o });
    it('vira uma só, e a de antes ganha o que a outra sabe', () => {
      const { nascem } = planejarDiferencas([pelaNota(), linha({ nota: null, notaDe: null, custo: null })], []);
      expect(nascem).toHaveLength(1);
      expect(nascem[0]).toMatchObject({ linhaId: 'l1', pedido: 60, nota: 60, notaDe: 'recebimento', custo: 8, quantidade: 12, valorCentavos: 9600 });
    });
    it('a segunda não cria outra, nem com a primeira já cobrada; a que alguém mexeu é a que fica', () => {
      const cobrada = guardada(linha(), { presa: true });
      expect(planejarDiferencas([linha(), pelaNota()], [cobrada])).toEqual(nada);
      const daNota = guardada(pelaNota(), { presa: true });
      expect(planejarDiferencas([linha(), pelaNota()], [daNota])).toEqual(nada);
      // A outra já estava guardada sem ninguém mexer: sai.
      const solta = guardada(linha());
      expect(planejarDiferencas([linha(), pelaNota()], [solta, daNota])).toEqual({ ...nada, somem: [solta.id] });
    });
    it('o número da nota decide; sem ele, o dia', () => {
      expect(mesmaEntrega(linha({ notaRef: '004812' }), pelaNota({ dia: '2027-01-12' }))).toBe(true);
      expect(mesmaEntrega(linha({ notaRef: '9' }), pelaNota())).toBe(false);
      expect(mesmaEntrega(linha({ notaRef: null }), pelaNota())).toBe(true);
      expect(mesmaEntrega(linha({ notaRef: null }), pelaNota({ dia: '2027-01-12' }))).toBe(false);
      expect(mesmaEntrega(linha(), pelaNota({ fornecedorId: 'outro' }))).toBe(false);
      expect(mesmaEntrega(linha(), pelaNota({ fornecedorId: null }))).toBe(true);
      expect(mesmaEntrega(linha(), pelaNota({ itemId: 'alface' }))).toBe(false);
      // Dois pedidos entregues na mesma nota são duas entregas de verdade.
      expect(mesmaEntrega(linha(), linha({ linhaId: 'l9', documentoId: 'pedido-2' }))).toBe(false);
    });
  });

  describe('o que uma pessoa disse vale por cima do que o recebimento não sabe', () => {
    const semNota = linha({ nota: null, notaDe: null });
    it('a nota dita fica, e a corrigida para mais do que ela cobrou volta a perguntar', () => {
      const g = guardada(semNota, { nota: 60, notaDe: 'pessoa', quantidade: 12, valorCentavos: 9600, falta: null });
      expect(planejarDiferencas([semNota], [g])).toEqual(nada);
      expect(planejarDiferencas([{ ...semNota, chegou: 54 }], [g]).mudam[0]).toMatchObject({ nota: 60, notaDe: 'pessoa', quantidade: 6 });
      expect(planejarDiferencas([{ ...semNota, chegou: 66 }], [g]).mudam[0]).toMatchObject({ nota: null, notaDe: null, falta: 'nota' });
      // A nota da SEFAZ que chega depois não passa por cima do que a pessoa olhou.
      expect(planejarDiferencas([linha({ nota: 48 })], [g])).toEqual(nada);
    });
    it('nada chegou e a nota não cobrou nada: zero é resposta', () => {
      const naoVeio = linha({ motivo: 'nao_veio', chegou: 0, nota: null, notaDe: null });
      const g = guardada(naoVeio, { nota: 0, notaDe: 'pessoa', quantidade: 0, valorCentavos: 0, falta: null, soOQueChegou: true });
      expect(planejarDiferencas([naoVeio], [g])).toEqual(nada);
    });
    it('o preço e o fornecedor completados valem até o recebimento dizer; a foto trocada, sempre', () => {
      const cru = linha({ custo: null, fornecedorId: null, fotoRef: 'velha' });
      const g = guardada(cru, {
        custo: 7, precoDito: true, fornecedorId: 'dito', fornecedorDito: true, fotoRef: 'nova', fotoDita: true, quantidade: 12, valorCentavos: 8400, falta: null,
      });
      expect(planejarDiferencas([cru], [g])).toEqual(nada);
      expect(planejarDiferencas([{ ...cru, custo: 8, fornecedorId: HORTI }], [g]).mudam[0]).toMatchObject({
        custo: 8, precoDito: false, fornecedorId: HORTI, fornecedorDito: false, fotoRef: 'nova', fotoDita: true, valorCentavos: 9600,
      });
    });
    it('quantas não servem se pergunta de novo quando chegou menos do que ela disse', () => {
      const estragado = linha({ motivo: 'danificado', nota: 60, chegou: 60 });
      const g = guardada(estragado, { naoServe: 12, quantidade: 12, valorCentavos: 9600, falta: null });
      expect(planejarDiferencas([estragado], [g])).toEqual(nada);
      expect(planejarDiferencas([{ ...estragado, chegou: 6, nota: 6 }], [g]).mudam[0]).toMatchObject({ naoServe: null, falta: 'quantas' });
    });
  });
});

describe('as cobranças prontas', () => {
  const d = (id: string, o: Partial<{ situacao: any; valorCentavos: number | null; fornecedorId: string | null; versao: number }> = {}) => ({
    id, situacao: 'cobrar' as const, valorCentavos: 9600, fornecedorId: HORTI, versao: 1, ...o,
  });
  it('uma por fornecedor, com todas as dele e a soma; sem fornecedor não há a quem cobrar', () => {
    const { gravar, fechar } = planejarCobrancas([d('b'), d('a', { valorCentavos: 500 }), d('c', { fornecedorId: 'mesa' }), d('x', { fornecedorId: null })], [], 2000);
    expect(gravar).toEqual([
      { fornecedorId: HORTI, id: null, diferencas: ['b', 'a'], leva: 'a:1 b:1', valorCentavos: 10100 },
      { fornecedorId: 'mesa', id: null, diferencas: ['c'], leva: 'c:1', valorCentavos: 9600 },
    ]);
    expect(fechar).toEqual([]);
  });
  it('a que já leva isto não muda; uma diferença a mais, ou mudada, muda a mensagem', () => {
    const aberta = { id: 'r1', fornecedorId: HORTI, leva: 'a:1', dePe: false };
    expect(planejarCobrancas([d('a')], [aberta], 2000)).toEqual({ gravar: [], fechar: [] });
    expect(planejarCobrancas([d('a', { versao: 2 })], [aberta], 2000).gravar).toEqual([expect.objectContaining({ id: 'r1', leva: 'a:2' })]);
    expect(planejarCobrancas([d('a'), d('b', { situacao: 'nao_veio' })], [aberta], 2000).gravar).toEqual([expect.objectContaining({ id: 'r1', leva: 'a:1 b:1' })]);
  });
  it('a que ficou sem nada se fecha; a que está saindo não muda', () => {
    const aberta = { id: 'r1', fornecedorId: HORTI, leva: 'a:1', dePe: false };
    expect(planejarCobrancas([d('a', { situacao: 'cobrada' })], [aberta], 2000)).toEqual({ gravar: [], fechar: ['r1'] });
    expect(planejarCobrancas([d('a', { valorCentavos: 1999 })], [aberta], 2000)).toEqual({ gravar: [], fechar: ['r1'] });
    expect(planejarCobrancas([d('a', { versao: 5 }), d('b')], [{ ...aberta, dePe: true }], 2000)).toEqual({ gravar: [], fechar: [] });
    expect(planejarCobrancas([], [{ ...aberta, dePe: true }], 2000)).toEqual({ gravar: [], fechar: [] });
  });
});

// ─── A diferença lida ────────────────────────────────────────────────────────

const lida = (o: Partial<DiferencaLida> = {}): DiferencaLida => {
  const { presa: _presa, soOQueChegou: _fechou, ...g } = guardada(linha());
  return {
    ...g, id: 'd1', lojaId: LOJA.id, versao: 3, produto: 'Tomate', medida: medida('tomate'), fornecedor: { nome: 'Hortifrúti Vale Verde', contato: 'Marcos', telefone: null },
    conferidaEm: '2027-01-11T12:41:00.000Z', conferiu: 'Ana', rascunho: { id: 'r1', numero: 3, versao: 1 }, envio: null, falouEm: null, resposta: null, abate: null,
    acertada: null, ...o,
  };
};
const comConta = (o: Partial<DiferencaLida>): DiferencaLida => {
  const d = lida(o);
  return { ...d, ...refazerAConta(d) };
};
const vista = (o: Partial<DiferencaLida> = {}, entregas: EntregaLida[] = []): Vista => comASituacao(lida(o), LOJA.fuso, entregas);
const enviada = (em: string, respostas: { em: string; texto: string }[] = [], situacao: any = 'mandado'): DiferencaLida['envio'] => ({
  id: 'e1', situacao, terminouEm: em, respostas: respostas.map((r) => ({ id: null, quem: null, ...r })),
});
const entrega = (dia: string, o: Partial<EntregaLida> = {}): EntregaLida => ({
  fornecedorId: HORTI, lojaId: LOJA.id, origem: 'compra', documentoId: `p-${dia}`, em: `${dia}T12:00:00.000Z`, lancada: { dia, hora: '09:00' }, dia: null, ...o,
});

const PRESIDENTE = { categoria: 'presidente', permissoes: {} } as any;
const GERENTE = { categoria: 'gerente', permissoes: { estoque: { ver: true, criar: true }, ver_financeiro: true } } as any;
const SEM_VALORES = { categoria: 'gerente', permissoes: { estoque: { ver: true, criar: true } } } as any;
const SO_OLHA = { categoria: 'supervisao', permissoes: { estoque: { ver: true } } } as any;

describe('a situação de cada uma', () => {
  it('a entrega que conta é a de depois do dia em que ele escreveu, da mesma loja e do mesmo fornecedor', () => {
    const prometeu = { envio: enviada('2027-01-07T12:00:00.000Z'), resposta: { diz: 'proxima' as const, texto: 'Abato na próxima.', dia: '2027-01-08', lidaEm: '2027-01-11T12:00:00.000Z', quem: 'Paulo' } };
    expect(vista(prometeu).situacao).toBe('cobrada');
    expect(vista(prometeu, [entrega('2027-01-08'), entrega('2027-01-09', { lojaId: 'outra' }), entrega('2027-01-09', { fornecedorId: 'mesa' })]).situacao).toBe('cobrada');
    // Ela só leu a mensagem no dia 11, e a promessa é do dia 8: a entrega do dia 9 já devia ter vindo com o crédito.
    expect(vista(prometeu, [entrega('2027-01-09'), entrega('2027-01-11')])).toMatchObject({ situacao: 'nao_veio', entregouDepois: '2027-01-09' });
    // Na nota avulsa vale o dia que a pessoa disse, e não o do lançamento.
    expect(vista(prometeu, [entrega('2027-01-10', { origem: 'recebimento', dia: '2027-01-08' })]).situacao).toBe('cobrada');
  });
  it('a mensagem dele que ninguém leu ainda', () => {
    const envio = enviada('2027-01-08T12:00:00.000Z', [{ em: '2027-01-09T10:00:00.000Z', texto: 'Oi' }, { em: '2027-01-11T10:00:00.000Z', texto: 'Pode descontar' }]);
    expect(vista({ envio }).escreveuEm).toBe('2027-01-11T10:00:00.000Z');
    const resposta = { diz: 'desconto' as const, texto: 'Pode descontar', dia: '2027-01-11', lidaEm: '2027-01-11T11:00:00.000Z', quem: 'Paulo' };
    expect(vista({ envio, resposta })).toMatchObject({ situacao: 'abater', escreveuEm: null });
    expect(naLista(vista({ envio }), LOJA, AGORA, 2000, true).sub).toBe('Ele respondeu: leia e diga o que vale');
  });
});

describe('o que cada pessoa pode fazer', () => {
  const cobrada = { rascunho: null, envio: enviada('2027-01-08T12:00:00.000Z') };
  const desconto = { diz: 'desconto' as const, texto: 'Pode descontar', dia: '2027-01-11', lidaEm: '2027-01-11T11:00:00.000Z', quem: 'Paulo' };
  it('o presidente, em cada situação', () => {
    const de = (o: Partial<DiferencaLida>, e: EntregaLida[] = []) => acoesDaDiferenca(vista(o, e), PRESIDENTE);
    expect(de({})).toEqual(['foto', 'mandar', 'falar', 'acertar']);
    expect(de({ nota: null, notaDe: null, falta: 'nota', quantidade: null, valorCentavos: null, rascunho: null })).toEqual(['conferir', 'foto', 'falar', 'acertar']);
    expect(de(cobrada)).toEqual(['foto', 'falar', 'ler_a_resposta', 'acertar']);
    expect(de({ rascunho: null, falouEm: '2027-01-11T12:00:00.000Z' })).toEqual(['foto', 'ler_a_resposta', 'acertar']);
    expect(de({ falouEm: '2027-01-09T12:00:00.000Z' }, [entrega('2027-01-11')])).toEqual(['foto', 'mandar', 'falar', 'ler_a_resposta', 'acertar']);
    expect(de({ ...cobrada, resposta: desconto })).toEqual(['foto', 'ler_a_resposta', 'abater', 'acertar']);
    // Sem dizer de quem veio não há conta dele para abater.
    expect(de({ rascunho: null, falouEm: '2027-01-09T12:00:00.000Z', resposta: desconto, fornecedorId: null, fornecedor: null, falta: 'fornecedor' })).toEqual([
      'conferir', 'foto', 'ler_a_resposta', 'acertar',
    ]);
    const em = '2027-01-12T12:00:00.000Z';
    expect(de({ acertada: { em, como: 'abatida', texto: null, quem: 'Paulo' }, abate: { contaId: 'c1', centavos: 9600 } })).toEqual(['desfazer']);
    expect(de({ acertada: { em, como: 'pessoa', texto: 'Trocaram.', quem: 'Paulo' } })).toEqual(['reabrir']);
    expect(de({ acertada: { em, como: 'so_o_que_chegou', texto: null, quem: null }, nota: 48, notaDe: 'pessoa' })).toEqual(['conferir']);
  });
  it('com a mensagem saindo, ou sem saber se foi, ninguém mexe', () => {
    for (const situacao of ['mandando', 'nao_sei']) expect(acoesDaDiferenca(vista({ envio: { ...enviada(''), situacao, terminouEm: null } as any }), PRESIDENTE)).toEqual([]);
    expect(acoesDaDiferenca(vista({ envio: { ...enviada(''), situacao: 'nao_saiu', terminouEm: null } as any }), PRESIDENTE)).toContain('mandar');
  });
  it('quem recebe confere e põe a foto; o resto é do presidente', () => {
    const falta = { nota: null, notaDe: null, falta: 'nota' as const, quantidade: null, valorCentavos: null, rascunho: null };
    for (const u of [GERENTE, SEM_VALORES]) expect(acoesDaDiferenca(vista(falta), u)).toEqual(['conferir', 'foto']);
    expect(acoesDaDiferenca(vista(), GERENTE)).toEqual(['foto', 'ler_a_mensagem']);
    expect(acoesDaDiferenca(vista(), SEM_VALORES)).toEqual(['foto']);
    expect(acoesDaDiferenca(vista(), SO_OLHA)).toEqual([]);
    expect(acoesDaDiferenca(vista({ ...cobrada, resposta: desconto }), GERENTE)).toEqual(['foto']);
  });
});

describe('o que se pergunta, e o que se responde', () => {
  const semNota = { nota: null, notaDe: null, falta: 'nota' as const, quantidade: null, valorCentavos: null, rascunho: null };
  it('só o que o recebimento não diz; o que a pessoa já disse pode mudar até a mensagem ir', () => {
    expect(oQuePergunta(vista())).toEqual([]);
    expect(oQuePergunta(vista(semNota))).toEqual([{ falta: 'nota', situacao: 'falta' }]);
    expect(oQuePergunta(vista({ notaDe: 'pessoa', precoDito: true, fornecedorDito: true }))).toEqual([
      { falta: 'nota', situacao: 'respondida' }, { falta: 'preco', situacao: 'respondida' }, { falta: 'fornecedor', situacao: 'respondida' },
    ]);
    // Parte faltou, e parte pode não servir.
    expect(oQuePergunta(vista({ motivo: 'danificado' }))).toEqual([{ falta: 'quantas', situacao: 'opcional' }]);
    expect(oQuePergunta(vista({ notaDe: 'pessoa', envio: enviada('2027-01-08T12:00:00.000Z') }))).toEqual([]);
  });
  it('a pergunta como a tela a mostra', () => {
    const [p] = perguntasDaDiferenca(vista(semNota), true, 2, null);
    expect(p).toMatchObject({
      falta: 'nota', situacao: 'falta', titulo: 'Quanto a nota cobrou?', outras: 2, dita: null, responde: true,
      respostas: [{ vale: 'pedido', nome: 'Tudo o que pedi: 10 caixas' }, { vale: 'chegou', nome: 'Só o que chegou: 8 caixas' }],
    });
    // Sem pedido, só a segunda; nada chegou, "não cobrou nada".
    expect(perguntasDaDiferenca(vista({ ...semNota, pedido: null }), true, 0, null)[0].respostas).toHaveLength(1);
    expect(perguntasDaDiferenca(vista({ ...semNota, motivo: 'nao_veio', chegou: 0 }), true, 0, null)[0].respostas[1].nome).toBe('Não cobrou nada disto');
    // O preço é só de quem vê valores.
    const semPreco = { custo: null, falta: 'preco' as const, valorCentavos: null };
    expect(perguntasDaDiferenca(vista(semPreco), false, 0, null)[0]).toMatchObject({ responde: false, texto: 'O recebimento foi lançado sem o valor. Quem vê os valores em R$ responde aqui.' });
    expect(perguntasDaDiferenca(vista({ precoDito: true }), false, 0, null)[0].dita).toBe('O preço já foi dito');
  });
  it('uma resposta por vez', () => {
    expect(sobreOQue({ notaIgual: 'pedido' })).toBe('nota');
    for (const d of [{}, { notaIgual: 'pedido' as const, naoServe: { n: 1, em: 'unidade' as const } }]) expect(() => sobreOQue(d)).toThrow('Responda uma pergunta por vez.');
  });
  it('cada resposta refaz a conta', () => {
    const v = vista(semNota);
    expect(comOQueElaDisse(v, { notaIgual: 'pedido' })).toMatchObject({ id: 'd1', nota: 60, notaDe: 'pessoa', quantidade: 12, valorCentavos: 9600, falta: null });
    expect(comOQueElaDisse(v, { notaIgual: 'chegou' })).toMatchObject({ nota: 48, quantidade: 0, valorCentavos: 0, falta: null });
    expect(comOQueElaDisse(v, { nota: { n: 9, em: 'embalagem' } })).toMatchObject({ nota: 54, quantidade: 6, valorCentavos: 4800 });
    const estragado = vista({ motivo: 'danificado', nota: 60, chegou: 60, falta: 'quantas', quantidade: null, valorCentavos: null });
    expect(comOQueElaDisse(estragado, { naoServe: { n: 2, em: 'embalagem' } })).toMatchObject({ naoServe: 12, quantidade: 12, valorCentavos: 9600 });
    expect(comOQueElaDisse(estragado, { naoServe: { n: 0, em: 'unidade' } })).toMatchObject({ naoServe: 0, quantidade: 0, falta: null });
    const semPreco = vista({ custo: null, falta: 'preco', valorCentavos: null });
    expect(comOQueElaDisse(semPreco, { preco: { centavos: 4800, em: 'embalagem' } })).toMatchObject({ custo: 8, precoDito: true, valorCentavos: 9600, falta: null });
    const semFornecedor = vista({ fornecedorId: null, fornecedor: null, falta: 'fornecedor' });
    expect(comOQueElaDisse(semFornecedor, { fornecedorId: 'mesa' })).toMatchObject({ fornecedorId: 'mesa', fornecedorDito: true, falta: null });
  });
  it('o que não pode ser', () => {
    const v = vista(semNota);
    const recusa = (fn: () => unknown): string => {
      try {
        fn();
      } catch (e: any) {
        return e.response.code;
      }
      return 'passou';
    };
    expect(recusa(() => comOQueElaDisse(vista(), { notaIgual: 'pedido' }))).toBe('JA_SE_SABE');
    expect(recusa(() => comOQueElaDisse(v, { naoServe: { n: 1, em: 'unidade' } }))).toBe('JA_SE_SABE');
    expect(recusa(() => comOQueElaDisse(vista({ ...semNota, medida: SOLTO('kg') }), { nota: { n: 1, em: 'embalagem' } }))).toBe('EMBALAGEM_MUDOU');
    expect(recusa(() => comOQueElaDisse(vista({ ...semNota, pedido: null }), { notaIgual: 'pedido' }))).toBe('SEM_PEDIDO');
    expect(recusa(() => comOQueElaDisse(v, { nota: { n: 7, em: 'embalagem' } }))).toBe('NOTA_MENOR');
    expect(recusa(() => comOQueElaDisse(vista({ motivo: 'danificado', falta: 'quantas' }), { naoServe: { n: 9, em: 'embalagem' } }))).toBe('MAIS_DO_QUE_CHEGOU');
    // "Não cobrou nada" com mercadoria recebida não existe; sem nada recebido, sim.
    expect(recusa(() => comOQueElaDisse(v, { nota: { n: 0, em: 'unidade' } }))).toBe('NOTA_MENOR');
    expect(comOQueElaDisse(vista({ ...semNota, motivo: 'nao_veio', chegou: 0 }), { notaIgual: 'chegou' })).toMatchObject({ nota: 0, quantidade: 0, falta: null });
  });
  it('o mesmo toque de novo se reconhece pelo que está anotado', () => {
    const dito = lida(comOQueElaDisse(vista(semNota), { notaIgual: 'pedido' }) as any);
    expect(jaDisse(dito, { notaIgual: 'pedido' })).toBe(true);
    expect(jaDisse(dito, { nota: { n: 10, em: 'embalagem' } })).toBe(true);
    expect(jaDisse(dito, { notaIgual: 'chegou' })).toBe(false);
  });
  it('vale para as outras desta entrega: só as que esperam a mesma resposta, e onde ela cabe', () => {
    const v = vista(semNota);
    const outras = [
      vista({ ...semNota, id: 'd2' }), vista({ ...semNota, id: 'd3', documentoId: 'outro' }), vista({ id: 'd4' }), vista({ ...semNota, id: 'd5', fornecedorId: 'mesa' }),
      vista({ ...semNota, id: 'd6', pedido: null }),
    ];
    expect(asOutrasDaEntrega(v, [v, ...outras]).map((o) => o.id)).toEqual(['d2', 'd6']);
    expect(asOutrasDaEntrega(v, outras).filter((o) => cabeNaOutra(o, 'pedido')).map((o) => o.id)).toEqual(['d2']);
    expect(cabeNaOutra(outras[4], 'chegou')).toBe(true);
  });
  it('a proposta da validade curta: a caixa aberta conta inteira, o quilo se parte', () => {
    const cheddar = comConta({ motivo: 'validade_curta', medida: medida('cheddar'), dia: '2027-01-07', validade: '2027-01-15', pedido: 20, nota: 20, chegou: 20, naoServe: null, custo: 37 });
    expect(cheddar.falta).toBe('quantas');
    expect(propostaDaValidade(cheddar, 2.1)).toEqual({ n: 1, em: 'embalagem', frase: 'A loja usa 16,8 dos 20 kg até 15/01. Sobra 1 caixa.' });
    expect(propostaDaValidade({ ...cheddar, medida: SOLTO('kg') }, 2.1)).toEqual({ n: 3.2, em: 'unidade', frase: 'A loja usa 16,8 dos 20 kg até 15/01. Sobram 3,2 kg.' });
    expect(propostaDaValidade({ ...cheddar, medida: SOLTO('lata') }, 2.1)).toMatchObject({ n: 4, em: 'unidade' });
    // Chegou fora da caixa fechada: a conta se diz na unidade, e nunca passa do que chegou.
    expect(propostaDaValidade({ ...cheddar, chegou: 18, nota: 18 }, 0)).toMatchObject({ n: 18, em: 'unidade' });
    expect(propostaDaValidade(cheddar, null)).toBeNull();
    expect(propostaDaValidade({ ...cheddar, motivo: 'danificado' }, 2.1)).toBeNull();
  });
  it('o que ela disse, dito de volta, e o que mudou depois da cobrança', () => {
    const d = { ...lida(), fornecedor: 'Boa Mesa' };
    expect(respostaDita('nota', d, true)).toBe('A nota cobrou 10 caixas');
    expect(respostaDita('nota', { ...d, nota: 0 }, true)).toBe('A nota não cobrou nada disto');
    expect(respostaDita('quantas', { ...d, naoServe: 6 }, true)).toBe('Não serve 1 caixa');
    expect(respostaDita('quantas', { ...d, naoServe: 0 }, true)).toBe('Tudo serve');
    expect(respostaDita('preco', d, true)).toBe('R$ 48,00 por caixa');
    expect(respostaDita('preco', d, false)).toBe('O preço já foi dito');
    expect(respostaDita('fornecedor', d, true)).toBe('Veio de Boa Mesa');
    expect(oQueMudouDepois({ chegou: 54 }, lida(), true)).toBe('Este recebimento foi corrigido depois: chegaram 9 caixas, e não 8. A diferença continua com os números de antes.');
    expect(oQueMudouDepois({ chegou: 0, custo: 9 }, lida(), true)).toBe(
      'Este recebimento foi corrigido depois: não chegou nada, e não 8 caixas; o preço passou a R$ 54,00 por caixa. A diferença continua com os números de antes.',
    );
    expect(oQueMudouDepois({ custo: 9 }, lida(), false)).not.toMatch(/R\$|\d/);
    expect(oQueMudouDepois({ desfeita: true }, lida(), true)).toContain('foi desfeito depois, em Movimentações');
  });
});

describe('a gaveta', () => {
  const para = (o: Partial<ParaAGaveta> = {}): ParaAGaveta => ({
    loja: LOJA, agora: AGORA, minimo: 2000, outrasDaEntrega: 0, outrasNaMensagem: 0, outrasDaResposta: 0, proposta: null, envio: null, contas: null, ...o,
  });
  it('a do desenho', () => {
    const g = naGaveta(vista(), PRESIDENTE, para());
    expect(g).toMatchObject({
      id: 'd1', versao: 3, titulo: 'Vieram 2 caixas a menos', produto: 'Tomate, caixa de 6 kg', fornecedor: 'Hortifrúti Vale Verde', selo: 'A cobrar', sub: 'Rascunho 3 pronto',
      valorCentavos: 9600, quantidade: '2 caixas', colunas: { pedido: '10 caixas', nota: '10 caixas', chegou: '8 caixas' }, conferiu: 'Ana, ontem, às 09:41', nota: '4.812',
      rascunho: { id: 'r1', numero: 3, outras: 0 }, perguntas: [], mudou: null,
    });
    expect(g.topo).toEqual({ tom: 'warn', titulo: 'Crédito a pedir: R$ 96,00', texto: 'A mensagem está no rascunho 3.' });
  });
  it('quem não vê valores não recebe nenhum número em reais, em lugar nenhum da resposta', () => {
    const respostas = [{ em: '2027-01-11T10:00:00.000Z', texto: 'Desconto R$ 96,00 no boleto' }];
    const v = vista({
      rascunho: null, envio: enviada('2027-01-08T12:00:00.000Z', respostas), mudou: { custo: 9 }, precoDito: true,
      resposta: { diz: 'desconto', texto: 'Desconto R$ 96,00 no boleto', dia: '2027-01-11', lidaEm: '2027-01-11T11:00:00.000Z', quem: 'Paulo' },
    });
    const sem = JSON.stringify([naGaveta(v, SEM_VALORES, para()), naGaveta(vista(), SEM_VALORES, para()), naGaveta(vista({ custo: null, falta: 'preco' }), SEM_VALORES, para())]);
    expect(sem).not.toMatch(/R\$ ?\d|96,00|9600|48,00|54,00/);
    // E quem vê, vê.
    expect(JSON.stringify(naGaveta(v, PRESIDENTE, para()))).toContain('R$ 96,00');
  });
  it('a acertada diz como terminou, e a lista vazia, como foram as últimas', () => {
    const em = '2027-01-12T12:00:00.000Z';
    const fim = (acertada: DiferencaLida['acertada'], o: Partial<DiferencaLida> = {}) => naGaveta(vista({ acertada, rascunho: null, ...o }), PRESIDENTE, para()).topo.texto;
    expect(fim({ em, como: 'abatida', texto: null, quem: 'Paulo' }, { abate: { contaId: 'c', centavos: 9600 } })).toBe('Abatida na conta em 12/01.');
    expect(fim({ em, como: 'pessoa', texto: 'Trocaram em 05/01.', quem: 'Paulo' })).toBe('Trocaram em 05/01.');
    expect(fim({ em, como: 'pessoa', texto: null, quem: 'Paulo' })).toBe('Anotada por Paulo em 12/01.');
    expect(fim({ em, como: 'so_o_que_chegou', texto: null, quem: null }, { nota: 48, quantidade: 0 })).toBe('A nota cobrou só o que chegou.');
    expect(vazioPorExtenso(6, 0)).toBe('As últimas 6 entregas bateram com o pedido e com a nota.');
    expect(vazioPorExtenso(1, 0)).toBe('A última entrega bateu com o pedido e com a nota.');
    expect(vazioPorExtenso(6, 1)).toBe('O que veio diferente nas últimas entregas já foi acertado.');
    expect(vazioPorExtenso(0, 0)).toBe('Nenhuma entrega recebida nos últimos 45 dias.');
  });
  it('as outras da mesma mensagem que ainda esperam a resposta', () => {
    const envio = enviada('2027-01-08T12:00:00.000Z');
    const resposta = { diz: 'desconto' as const, texto: 'ok', dia: '2027-01-09', lidaEm: '2027-01-09T12:00:00.000Z', quem: null };
    const v = vista({ envio });
    const outras = [vista({ id: 'd2', envio }), vista({ id: 'd3', envio, resposta }), vista({ id: 'd4' }), vista({ id: 'd5', envio: { ...envio, id: 'outro' } as any })];
    expect(asOutrasDaMensagem(v, [v, ...outras]).map((o) => o.id)).toEqual(['d2']);
    expect(asOutrasDaMensagem(vista(), outras)).toEqual([]);
  });
});

describe('a cobrança e os recados', () => {
  const rascunho = (o: Partial<OutroRascunho> = {}): OutroRascunho => ({
    id: 'r1', tipo: 'cobranca', recado: null, lojaId: LOJA.id, numero: 3, versao: 1, situacao: 'aberto', fornecedor: { id: HORTI, nome: 'Hortifrúti Vale Verde', contato: 'Marcos' }, dados: {}, ...o,
  });
  it('a mensagem leva o fato, o crédito e a foto', () => {
    const m = mensagemDaCobranca(rascunho(), [daCobranca(vista({ fotoRef: 'https://x/foto.jpg' }))], 'Burger da Praça, loja Centro');
    expect(m).toMatchObject({
      tipo: 'cobranca', numero: 3, assunto: 'Diferença na entrega: Burger da Praça, loja Centro', valorCentavos: null,
      credito: { valorCentavos: 9600, vaiJunto: 'A foto e o número da nota' }, fotos: [{ ref: 'https://x/foto.jpg', titulo: 'Tomate' }],
    });
    expect(m.texto).toContain('Pode dar o crédito de R$ 96,00?');
    expect(() => mensagemDaCobranca(rascunho(), [], 'x')).toThrow('Esta mensagem não está mais aberta.');
    expect(() => mensagemDaCobranca(rascunho({ situacao: 'descartado' }), [daCobranca(vista())], 'x')).toThrow('Esta mensagem não está mais aberta.');
  });
  it('a promessa só entra quando a entrega veio sem o crédito', () => {
    const resposta = { diz: 'proxima' as const, texto: 'Abato na próxima.', dia: '2027-01-08', lidaEm: '2027-01-08T13:00:00.000Z', quem: null };
    const v = (e: EntregaLida[]) => daCobranca(vista({ envio: enviada('2027-01-08T12:00:00.000Z'), resposta }, e));
    expect(v([])).toMatchObject({ prometeu: null, entregouDepois: null });
    expect(v([entrega('2027-01-11')])).toMatchObject({ prometeu: 'Abato na próxima.', entregouDepois: '2027-01-11' });
  });
  it('a pessoa muda o texto, menos os valores', () => {
    const certo = 'Crédito de R$ 96,00.\nSão R$ 171,60 no total.';
    expect(conferirTextoDaCobranca(certo, 'Oi! O crédito é de R$ 96 e o total, R$171,60. Obrigado!')).toBeNull();
    expect(conferirTextoDaCobranca(certo, 'Crédito de R$ 96,00.')).toBe('Deixe R$ 171,60 no texto: o valor sai da conferência, e muda na diferença, não aqui.');
    expect(conferirTextoDaCobranca(certo, 'Crédito de R$ 196,00. São R$ 171,60 no total.')).toContain('Deixe R$ 96,00');
    expect(conferirTextoDaCobranca(certo, `${certo} E mais R$ 10,00.`)).toBe('Os valores do texto não são os da conferência. Deixe só os que já estavam nele.');
    // O milhar com ponto é o mesmo valor.
    expect(conferirTextoDaCobranca('R$ 1.348,00', 'R$ 1348')).toBeNull();
  });
  it('os três recados, cada um com o texto dele', () => {
    const de = 'Burger da Praça, loja Centro';
    const recado = (r: OutroRascunho['recado'], dados: Record<string, unknown> = {}) => mensagemDoRecado(rascunho({ tipo: 'licenca', recado: r, dados }), de);
    expect(recado('licenca', { venceEm: '2027-01-18' }).texto).toContain('vale até 18/01/2027');
    expect(recado('hora', { combinado: { dias: [1, 3, 5], as: '08:00', pedir: null, antes: 0 }, pede: '07:00' }).texto).toContain('Dá para vir às 07:00?');
    const contato = recado('contato');
    expect(contato.texto).toContain('Hortifrúti Vale Verde');
    expect(contato.texto).not.toContain('Marcos');
    for (const m of [recado('licenca'), contato]) expect(m).toMatchObject({ tipo: 'licenca', valorCentavos: null });
    expect(recado('licenca').conferir('qualquer coisa')).toBeNull();
  });
});

describe('o crédito na conta', () => {
  it('a parte do crédito que é mercadoria que entrou: só ela estava na conta deste recebimento', () => {
    // Faltaram 2 caixas: a conta já nasceu sem elas.
    expect(parteQueChegou({ nota: 60, chegou: 48, quantidade: 12, custo: 8 })).toBe(0);
    // Vieram as 10, e 2 não servem: a conta tem as 10.
    expect(parteQueChegou({ nota: 60, chegou: 60, quantidade: 12, custo: 8 })).toBe(9600);
    expect(parteQueChegou({ nota: null, chegou: 60, quantidade: 12, custo: 8 })).toBe(9600);
    // Faltaram 2, e das 8 que vieram 1 não serve.
    expect(parteQueChegou({ nota: 60, chegou: 48, quantidade: 18, custo: 8 })).toBe(4800);
  });
  it('em qual conta não se abate, e por quê', () => {
    const conta = { base: 'aberta' as const, recorrencia: 'nenhuma', saldoCentavos: 200500 };
    expect(porQueNaoAbate(conta, 6066)).toBeNull();
    expect(porQueNaoAbate({ ...conta, saldoCentavos: 5000 }, 6066)).toBe('Falta pagar R$ 50,00 nesta conta, menos do que o crédito. Escolha outra.');
    expect(porQueNaoAbate({ ...conta, saldoCentavos: 6066 }, 6066)).toContain('O crédito é igual ao que falta pagar');
    expect(porQueNaoAbate({ ...conta, recorrencia: 'mensal' }, 6066)).toContain('se repete');
    for (const base of ['segurada', 'conferir', 'esperando', 'paga', 'fora'] as const) expect(porQueNaoAbate({ ...conta, base }, 1)).toEqual(expect.any(String));
    expect(porQueNaoVolta({ base: 'aberta' })).toBeNull();
    expect(porQueNaoVolta({ base: 'paga' })).toContain('já foi paga com o desconto');
  });
  it('a conta como a pessoa a escolhe', () => {
    const c = { id: 't1', versao: '0.1', descricao: 'Compra: Frigorífico Serra Azul', quem: 'Frigorífico Serra Azul', vencimento: '2027-01-20', valorCentavos: 200500, saldoCentavos: 200500, desta: false } as any;
    expect(contaNaTela(c, 6066, '2027-01-12', null)).toEqual({
      id: 't1', versao: '0.1', nome: 'Compra: Frigorífico Serra Azul', vence: 'Vence em 20/01', hojeCentavos: 200500, ficaCentavos: 194434, desta: false, porQueNao: null,
    });
    expect(contaNaTela({ ...c, vencimento: '2027-01-10', saldoCentavos: 100000 }, 6066, '2027-01-12', 'x')).toMatchObject({ vence: 'Venceu em 10/01', hojeCentavos: 100000, ficaCentavos: 93934, porQueNao: 'x' });
  });
});
