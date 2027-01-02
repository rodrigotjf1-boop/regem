import type { ProntoPeloMister } from '../../common/pelo-mister';
import { relogioDaLoja } from '../cozinha/cozinha-contas';
import { aCameraNaTela, pedidoDaCamera, type CameraDoFarol } from './cameras-do-farol';
import type { AsCamerasNaTela } from './cameras-do-farol.service';
import { aCamera, aCameraDita, asCamerasNaConversa, avisoDaCamera, avisoDasCameras, JA_VI, oQueMudou, PEDIDO_ABERTO, prontoDaCamera, type CameraDitada } from './cameras-na-conversa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS CÂMERAS NA CONVERSA E NO AVISO (OL4), sem banco: o que se diz de cada uma, o que não se sabe, e o pedido de manutenção.

const SP = relogioDaLoja('America/Sao_Paulo');
const HOJE = '2027-07-12';
const AGORA = Date.parse('2027-07-12T13:00:00Z');
const naLoja = (dia: string, hora: string): number => Date.parse(`${dia}T${hora}:00-03:00`);
const PAROU = naLoja('2027-07-10', '01:00');
const camera = (id: string, nome: string, canal: number, o: Partial<CameraDoFarol> = {}): CameraDoFarol => ({
  id, nome, canal, setor: null, caixas: [], confere: [], imagem: 'com', vistaEm: naLoja(HOJE, '09:00'), semImagemDesde: null, paradaEm: null, quedas: [], relogioS: 0, relogioEm: null, ...o,
});
const SEM = { imagem: 'sem', semImagemDesde: PAROU, paradaEm: PAROU, quedas: [PAROU, naLoja('2027-07-08', '01:00'), naLoja('2027-07-07', '02:00')] } as const;
const COZINHA = camera('c-cozinha', 'Cozinha', 4, { ...SEM, quedas: [...SEM.quedas] });
const TODAS = [COZINHA, camera('c-salao', 'Salão', 1), camera('c-balcao', 'Balcão', 2, { relogioS: 420 }), camera('c-estoque', 'Estoque', 6, { imagem: 'nao_sei', vistaEm: null })];
const tela = (cameras: readonly CameraDoFarol[] = TODAS, o: Partial<AsCamerasNaTela> = {}, pedidas: readonly string[] = []): AsCamerasNaTela => ({
  loja: { id: 'loja-1', nome: 'Loja Centro' }, farol: 'pronto', lidoEm: 'hoje, às 10:00', deAntes: false, programa: { ligado: true, visto: 'hoje, às 10:00' }, guardaDias: 15,
  cameras: cameras.map((c) => {
    const na = aCameraNaTela(c, { daLoja: { tem: true, cameras: [], placas: [] } as any, relogio: SP, hoje: HOJE, agora: AGORA, presidente: false });
    return { ...na, manutencao: na.parada ? { id: `p-${c.id}`, ...pedidoDaCamera(c, na), pedida: pedidas.includes(c.id) } : null };
  }),
  ...o,
});
const dita = (telas: AsCamerasNaTela[], o: { qual?: string; podePedir?: boolean } = {}): any => asCamerasNaConversa(telas, { qual: o.qual ?? '', podePedir: o.podePedir ?? true, variasLojas: telas.length > 1 });
const PARA_O_GERENTE = /caixa|cancelamento|rosto|vídeo/i;

describe('como estão as câmeras', () => {
  it('as que pedem alguma coisa, e quantas estão bem; a que o Farol não viu não está bem', () => {
    const d = dita([tela()]);
    expect(d.cameras.map((c: any) => [c.qual, c.situacao])).toEqual([
      ['Cozinha', 'sem imagem desde sábado, 10/07, por volta das 01:00'], ['Balcão', 'com imagem: a última foi hoje, às 09:00'], ['Estoque', 'não sei se está com imagem: o Farol não a viu nas últimas horas'],
    ]);
    expect(d.cameras[0]).toMatchObject({ vezes: 'É a 3ª vez em 7 dias, sempre perto dessa hora.', manutencao: 'ainda não foi pedida, e dá para pedir agora' });
    expect(d.cameras[1].relogio).toContain('7 minutos adiantado');
    expect([d.asOutras, d.aviso, d.onde]).toEqual(['1 câmera está com imagem, sem nada a acertar', undefined, 'Configurações › Dados e câmeras › Câmeras']);
    expect(JSON.stringify(d)).not.toMatch(PARA_O_GERENTE);
  });
  it('uma pelo nome, pelo número, ou a que não existe', () => {
    expect(dita([tela()], { qual: 'a câmera da cozinha' }).cameras.map((c: any) => c.qual)).toEqual(['Cozinha']);
    expect(dita([tela()], { qual: 'câmera 1' }).cameras).toMatchObject([{ qual: 'Salão', situacao: 'com imagem: a última foi hoje, às 09:00' }]);
    expect(dita([tela()], { qual: 'varanda' })).toEqual({ erro: 'Nenhuma câmera com este nome. As que existem: Cozinha, Salão, Balcão e Estoque.' });
  });
  it('quem não abre a manutenção fica sabendo quem pede; a que já foi pedida não se oferece', () => {
    expect(dita([tela()], { podePedir: false }).cameras[0].manutencao).toBe('ainda não foi pedida: quem pede é o presidente, ou um gerente com Manutenção no perfil');
    expect(dita([tela(TODAS, {}, ['c-cozinha'])]).cameras[0].manutencao).toBe('já foi pedida: acompanhe em Tarefas › Manutenção, em Pedidos');
  });
  it.each([
    [{ farol: 'sem_ligacao', lidoEm: null, programa: null }, [], 'O Farol não está ligado nesta loja'],
    [{ farol: 'velho', lidoEm: null, programa: null }, [], 'ainda não conta como estão as câmeras'],
    [{ farol: 'fora', lidoEm: null, programa: null }, [], 'ainda não sei como as câmeras estão'],
    [{ farol: 'fora', deAntes: true }, TODAS, 'o que segue é a leitura de hoje, às 10:00'],
    [{ programa: { ligado: false, visto: 'domingo, 11/07, às 23:40' } }, TODAS, 'o último sinal foi domingo, 11/07, às 23:40'],
    [{}, [], 'O Farol não contou nenhuma câmera desta loja.'],
  ] as const)('sem leitura, ou com a de antes, a conversa diz isso e nunca que está tudo bem (%#)', (o, cameras, diz) => {
    const d = dita([tela(cameras, o as never)]);
    expect(d.aviso).toContain(diz);
    if (!cameras.length) expect([d.cameras, d.asOutras]).toEqual([undefined, undefined]);
    if ((o as any).deAntes) expect(d.asOutras).toBe('1 câmera estava com imagem, sem nada a acertar');
  });
  it('com mais de uma loja, cada uma na sua', () => {
    const outra = tela([camera('c-x', 'Cozinha', 1)], { loja: { id: 'loja-2', nome: 'Loja Praia' } });
    expect(dita([tela(), outra]).lojas.map((l: any) => [l.loja, l.cameras?.length, l.asOutras])).toEqual([['Loja Centro', 3, '1 câmera está com imagem, sem nada a acertar'], ['Loja Praia', undefined, '1 câmera está com imagem, sem nada a acertar']]);
    expect(dita([tela(), outra], { qual: 'salão' })).toMatchObject({ loja: 'Loja Centro', cameras: [{ qual: 'Salão' }] });
  });
});

describe('pedir a manutenção', () => {
  const pedir = (qualCamera: string, t = tela(), ...mais: AsCamerasNaTela[]) => aCameraDita([t, ...mais], { qualCamera }, mais.length > 0) as any;
  it('a mensagem mostra a câmera, o que houve e onde o pedido fica, e o pedido leva o id da parada', () => {
    const p = pedir('cozinha') as ProntoPeloMister;
    expect(p).toEqual({
      lojaId: 'loja-1', alvo: 'camera:c-cozinha', titulo: 'Pedir a manutenção da câmera',
      linhas: ['Câmera: Cozinha', 'Sem imagem desde sábado, 10/07, por volta das 01:00. Parou 3 vezes em 7 dias.', 'Prioridade: alta', 'O pedido aparece em Tarefas › Manutenção, em Pedidos'],
      ditado: { cameraId: 'c-cozinha', pedidoId: 'p-c-cozinha', camera: 'Cozinha' },
    });
    expect(pedir('')).toEqual(p);
  });
  it('a que está com imagem, a que ninguém viu, a já pedida e a que não existe não viram pedido, e cada recusa diz o motivo', () => {
    expect(pedir('salão').erro).toBe('Salão: ela está com imagem, e a última foi hoje, às 09:00.');
    expect(pedir('estoque').erro).toContain('não sei se ela está sem imagem');
    expect(pedir('cozinha', tela(TODAS, {}, ['c-cozinha'])).erro).toBe('Cozinha: a manutenção já foi pedida. Acompanhe em Tarefas › Manutenção, em Pedidos.');
    expect(pedir('', tela(TODAS, {}, ['c-cozinha'])).erro).toBe('A manutenção já foi pedida: Cozinha. Acompanhe em Tarefas › Manutenção, em Pedidos.');
    expect(pedir('', tela([TODAS[1]])).erro).toBe('Nenhuma câmera está sem imagem nem sem gravar agora, pelo que o Farol viu.');
    expect(pedir('varanda').erro).toContain('Nenhuma câmera com este nome');
    expect(pedir('', tela([], { farol: 'sem_ligacao' }))).toMatchObject({ porque: 'falta_dado', erro: expect.stringContaining('O Farol não está ligado nesta loja') });
  });
  it('com duas paradas, falta saber qual; em duas lojas, o nome leva a loja', () => {
    const FUNDOS = camera('c-fundos', 'Porta dos fundos', 5, { ...SEM, quedas: [...SEM.quedas] });
    expect(pedir('', tela([COZINHA, FUNDOS])).erro).toBe('Falta saber qual: Cozinha e Porta dos fundos. Pergunte.');
    const outra = tela([camera('c-x', 'Cozinha', 1, { ...SEM, quedas: [...SEM.quedas] })], { loja: { id: 'loja-2', nome: 'Loja Praia' } });
    expect(pedir('cozinha', tela(), outra).erro).toBe('Falta saber qual: Cozinha (Loja Centro) e Cozinha (Loja Praia). Pergunte.');
    expect(pedir('', tela([TODAS[1]]), outra)).toMatchObject({ lojaId: 'loja-2', linhas: expect.arrayContaining(['Câmera: Cozinha (Loja Praia)']) });
  });
  it('no toque: a mesma parada segue; a já pedida não se repete; a que voltou, a que parou de novo e a que sumiu não viram pedido', () => {
    const d = pedir('cozinha').ditado as CameraDitada;
    expect(oQueMudou(tela(), d)).toBeNull();
    expect(oQueMudou(tela(TODAS, {}, ['c-cozinha']), d)).toEqual({ feito: true, texto: 'A manutenção desta câmera já estava pedida. Acompanhe em Tarefas › Manutenção, em Pedidos.' });
    expect(oQueMudou(tela([camera('c-cozinha', 'Cozinha', 4)]), d)).toMatchObject({ feito: false, texto: expect.stringMatching(/^ela voltou a ter imagem\. Nada foi pedido\./) });
    expect(oQueMudou(tela(), { ...d, pedidoId: 'outra-parada' })).toMatchObject({ feito: false, texto: expect.stringContaining('parou de novo') });
    expect(oQueMudou(tela([camera('c-cozinha', 'Cozinha', 4, { imagem: 'nao_sei' })]), d)).toMatchObject({ feito: false, texto: expect.stringContaining('não sei como ela está') });
    expect(oQueMudou(tela([TODAS[1]]), d)).toMatchObject({ feito: false, texto: expect.stringContaining('não conta mais esta câmera') });
  });
});

describe('o aviso', () => {
  it('desde quando, e quantas vezes; a primeira vez não conta vezes', () => {
    const t = tela();
    expect(avisoDaCamera(t.cameras[0], 'Loja Centro')).toEqual({ titulo: 'Câmera Cozinha, Loja Centro: sem imagem', detalhe: 'Está sem imagem desde sábado, 10/07, por volta das 01:00. É a 3ª vez em 7 dias, sempre perto dessa hora.' });
    const primeira = tela([camera('c1', 'Câmera 2', 2, { imagem: 'sem', semImagemDesde: PAROU, paradaEm: PAROU, quedas: [PAROU] })]).cameras[0];
    expect(avisoDaCamera(primeira, null)).toEqual({ titulo: 'Câmera 2: sem imagem', detalhe: 'Está sem imagem desde sábado, 10/07, por volta das 01:00.' });
    expect([aCamera('Câmera do salão'), aCamera('Camarim')]).toEqual(['Câmera do salão', 'Câmera Camarim']);
  });
  it('as que pararam juntas: um aviso só, com a causa provável', () => {
    const juntas = tela(['Cozinha', 'Salão', 'Balcão'].map((n, i) => camera(`c${i}`, n, i + 1, { ...SEM, quedas: [PAROU] }))).cameras;
    const a = avisoDasCameras(juntas, null);
    expect(a.titulo).toBe('3 câmeras sem imagem');
    expect(a.detalhe).toBe('Pararam juntas, sábado, 10/07, por volta das 01:00: Cozinha, Salão e Balcão.\n\nQuando param juntas, costuma ser o gravador, a energia ou a rede: veja isso antes de pedir a manutenção de cada uma.');
  });
  it('nenhuma frase do gerente fala do que é do presidente', () => {
    const t = tela();
    for (const x of [...Object.values(avisoDaCamera(t.cameras[0], null)), JA_VI, PEDIDO_ABERTO, JSON.stringify(prontoDaCamera('l', t.cameras[0], 'Cozinha'))]) expect(x).not.toMatch(PARA_O_GERENTE);
  });
});
