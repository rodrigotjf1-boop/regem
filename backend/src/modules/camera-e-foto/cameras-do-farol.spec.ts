import { relogioDaLoja } from '../cozinha/cozinha-contas';
import {
  aCameraNaTela, asCamerasQueVieram, cameraDoCaixa, lugarDaCamera, pedidoDaCamera, placaDaCamera, quedasDaSemana, sempreNaMesmaHora, situacaoDaCamera, type CameraDoFarol,
} from './cameras-do-farol';
import { CONTRATO } from './o-farol.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS CÂMERAS PELO QUE O FAROL VIU (fase OL3), sem banco e sem rede: o que se aceita da resposta, a situação de cada uma e as frases da tela.

const SP = relogioDaLoja('America/Sao_Paulo');
const HOJE = '2027-07-12';
const AGORA = Date.parse('2027-07-12T13:00:00Z');
const naLoja = (dia: string, hora: string): number => Date.parse(`${dia}T${hora}:00-03:00`);
const DA_LOJA: any = { tem: true, cameras: [], placas: [] };
const camera = (o: Partial<CameraDoFarol> = {}): CameraDoFarol => ({
  id: 'c1', nome: 'Salão', canal: 1, setor: null, caixas: [], confere: [], imagem: 'com', vistaEm: naLoja(HOJE, '09:59'), semImagemDesde: null, quedas: [], relogioS: 0, relogioEm: null, ...o,
});
const tela = (c: CameraDoFarol, o: Record<string, unknown> = {}) => aCameraNaTela(c, { daLoja: DA_LOJA, relogio: SP, hoje: HOJE, agora: AGORA, presidente: true, ...o });

describe('a resposta do Farol', () => {
  const R = CONTRATO.porta.respostas.cameras;
  it('o exemplo do contrato, inteiro', () => {
    const l = asCamerasQueVieram(R)!;
    expect(l.programa).toEqual({ ligado: true, vistoEm: Date.parse('2026-12-27T11:59:52.000Z'), mandaRecorte: true });
    expect(l.cameras).toHaveLength(2);
    expect(l.cameras[0]).toEqual({
      id: R.cameras[0].id, nome: 'Balcão', canal: 2, setor: 'Atendimento', caixas: ['Caixa 1'], confere: ['Fila no balcão'], imagem: 'com', vistaEm: Date.parse('2026-12-27T11:00:00.000Z'), semImagemDesde: null,
      quedas: [], relogioS: 420, relogioEm: Date.parse('2026-12-27T12:00:08.000Z'),
    });
    expect(l.cameras[1]).toMatchObject({ imagem: 'sem', relogioS: null, quedas: R.cameras[1].quedas.map((q: string) => Date.parse(q)) });
  });
  it('o que não tem a forma combinada não é lido: a leitura de antes continua', () => {
    for (const torta of [null, [], 'câmeras', {}, { programa: {}, cameras: [] }, { programa: { ligado: 'sim' }, cameras: [] }, { programa: { ligado: true }, cameras: {} }]) expect(asCamerasQueVieram(torta)).toBeNull();
  });
  it('a câmera em lugar íntimo não entra nem na lista, pelo nome dela ou pelo do setor', () => {
    const l = asCamerasQueVieram({ ...R, cameras: [{ ...R.cameras[0], nome: 'Banheiro' }, { ...R.cameras[0], setor: 'Vestiário' }, { ...R.cameras[1] }] })!;
    expect(l.cameras.map((c) => c.nome)).toEqual(['Cozinha']);
  });
  it('um campo estranho numa câmera não derruba as outras', () => {
    const l = asCamerasQueVieram({ ...R, cameras: [null, 7, { id: '' }, { id: 'x', nome: 5, canal: 'dois', caixas: 'Caixa 1', confere: [1, 'Fila'], imagem: 'talvez', quedas: ['ontem'], relogio: 'certo' }] })!;
    expect(l.cameras).toEqual([{ id: 'x', nome: null, canal: null, setor: null, caixas: [], confere: ['Fila'], imagem: 'nao_sei', vistaEm: null, semImagemDesde: null, quedas: [], relogioS: null, relogioEm: null }]);
  });
  it('a câmera de um caixa, pelo nome que a loja marcou, com ou sem acento', () => {
    const C = [camera({ id: 'a', caixas: ['Caixa 1'] }), camera({ id: 'b', caixas: ['CAIXA DO  BALCAO'] })];
    expect([cameraDoCaixa(C, 'Caixa 1')?.id, cameraDoCaixa(C, 'Caixa do Balcão')?.id, cameraDoCaixa(C, 'Caixa 10')]).toEqual(['a', 'b', null]);
  });
});

describe('a situação de cada câmera, na ordem do que se perde', () => {
  it('sem imagem vence o relógio, que vence a placa; a que ninguém viu ainda não está "funcionando"', () => {
    expect(situacaoDaCamera({ imagem: 'sem', relogioS: 420 }, 'falta')).toBe('parada');
    expect(situacaoDaCamera({ imagem: 'com', relogioS: 420 }, 'falta')).toBe('relogio');
    expect(situacaoDaCamera({ imagem: 'com', relogioS: 30 }, 'falta')).toBe('placa');
    expect(situacaoDaCamera({ imagem: 'nao_sei', relogioS: null }, 'posta')).toBe('nao_sei');
    expect(situacaoDaCamera({ imagem: 'com', relogioS: null }, 'nao_pede')).toBe('ok');
  });
  it('a placa: a câmera do caixa precisa sempre; nas outras, vale o que a loja contou em Câmeras', () => {
    const placas = (...l: string[]) => ({ ...DA_LOJA, placas: l.map((lugar) => ({ lugar, postaEm: '2027-06-20' })) });
    expect(lugarDaCamera(camera({ nome: 'Câmera do teto', caixas: ['Caixa 1'] }))).toBe('caixa');
    expect(placaDaCamera(camera({ caixas: ['Caixa 1'] }), { ...DA_LOJA, tem: null })).toBe('falta');
    expect(placaDaCamera(camera({ caixas: ['Caixa 1'] }), placas('caixa'))).toBe('posta');
    expect(placaDaCamera(camera({ nome: 'Canal 7' }), DA_LOJA)).toBe('nao_pede');
    // A porta dos fundos com câmera pede a placa; a cozinha, não (é a régua de Dados e câmeras).
    const fundos = { ...DA_LOJA, cameras: [{ id: '1', lugar: 'fundos', nome: null, mostra: null, pegaPorta: false }] };
    expect(placaDaCamera(camera({ nome: 'Porta dos fundos' }), fundos)).toBe('falta');
    expect(placaDaCamera(camera({ nome: 'Cozinha 2' }), fundos)).toBe('nao_pede');
    expect(placaDaCamera(camera({ nome: 'Porta dos fundos' }), { ...fundos, tem: null })).toBe('nao_pede');
  });
});

describe('as vezes em que ela parou', () => {
  const horaDe = (ms: number) => Number(SP.hora(ms).slice(0, 2));
  it('só as dos últimos sete dias contam', () => {
    const Q = ['2027-07-12', '2027-07-06', '2027-07-05', '2027-07-01'].map((d) => naLoja(d, '09:00'));
    expect(quedasDaSemana(Q, AGORA)).toEqual(Q.slice(0, 2));
  });
  it('três ou mais perto da mesma hora: alguma coisa liga nessa hora; a meia-noite não separa', () => {
    const às = (...h: string[]) => h.map((x, i) => naLoja(`2027-07-${String(11 - i).padStart(2, '0')}`, x));
    expect(sempreNaMesmaHora(às('22:00', '22:30', '23:00'), horaDe)).toBe(true);
    expect(sempreNaMesmaHora(às('23:00', '00:00', '23:10'), horaDe)).toBe(true);
    expect(sempreNaMesmaHora(às('22:00', '22:30'), horaDe)).toBe(false);
    expect(sempreNaMesmaHora(às('22:00', '22:30', '09:00'), horaDe)).toBe(false);
  });
});

describe('a câmera na tela', () => {
  it('parada: desde quando, quantas vezes, e o pedido de manutenção pronto', () => {
    const c = camera({ nome: 'Estoque', canal: 6, imagem: 'sem', vistaEm: naLoja('2027-07-10', '00:59'), semImagemDesde: naLoja('2027-07-10', '01:00'), quedas: [naLoja('2027-07-10', '01:00'), naLoja('2027-07-08', '01:00'), naLoja('2027-07-07', '02:00')] });
    const na = tela(c);
    expect(na).toMatchObject({
      nome: 'Estoque', canal: 6, situacao: 'parada', parada: { desde: 'sábado, 10/07, por volta das 01:00', vezes: 3 }, mesmaHora: true,
      quedas: ['sábado, 10/07, por volta das 01:00', 'quinta, 08/07, por volta das 01:00', 'quarta, 07/07, por volta das 02:00'], vista: 'sábado, 10/07, às 00:59',
    });
    expect(pedidoDaCamera(c, na)).toEqual({
      titulo: 'Câmera sem imagem: Estoque', descricao: 'Sem imagem desde sábado, 10/07, por volta das 01:00. Parou 3 vezes em 7 dias.', equipamentoRef: 'Câmera 6 (Estoque)', prioridade: 'alta',
    });
  });
  it('sem nome e sem ninguém ter medido o relógio', () => {
    expect(tela(camera({ nome: null, canal: 3, relogioS: null }))).toMatchObject({ nome: 'Câmera 3', relogio: { situacao: 'nao_sei', diz: 'Ninguém mediu ainda' }, situacao: 'ok', vista: 'hoje, às 09:59', parada: null });
    expect(tela(camera({ nome: null, canal: null })).nome).toBe('Câmera sem nome');
  });
  it('o que é do caixa só existe para o presidente: para os outros, nem o campo', () => {
    const c = camera({ caixas: ['Caixa 1'] });
    expect(tela(c)).toHaveProperty('caixas', ['Caixa 1']);
    expect(Object.keys(tela(c, { presidente: false }))).not.toContain('caixas');
  });
});
