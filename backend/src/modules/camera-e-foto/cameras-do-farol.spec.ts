import { relogioDaLoja } from '../cozinha/cozinha-contas';
import {
  aCameraNaTela, asCamerasQueVieram, cameraDoCaixa, comecoDaParada, comOComecoDaParada, comOComecoSemGravar, lugarDaCamera, pedidoDaCamera, placaDaCamera, quedasDaSemana, sempreNaMesmaHora, situacaoDaCamera, type CameraDoFarol,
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
      // De 26/12, 15:10, a 27/12, 06:00: o que vale é a distância.
      gravacao: { ms: (14 * 60 + 50) * 60_000 + 12_000, medidaEm: Date.parse('2026-12-27T09:00:12.000Z') },
    });
    expect(l.cameras[1]).toMatchObject({ imagem: 'sem', relogioS: null, gravacao: null, quedas: R.cameras[1].quedas.map((q: string) => Date.parse(q)) });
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
    expect(l.cameras).toEqual([{ id: 'x', nome: null, canal: null, setor: null, caixas: [], confere: ['Fila'], imagem: 'nao_sei', vistaEm: null, semImagemDesde: null, quedas: [], relogioS: null, relogioEm: null, gravacao: null }]);
  });
  it('até onde vai a gravação: a distância, "nenhuma" e o que não vale como medida', () => {
    const [mais_antiga, medida_em] = ['2027-07-11T20:00:00Z', '2027-07-12T12:00:00Z'];
    const le = (gravacao: unknown) => asCamerasQueVieram({ ...R, cameras: [{ ...R.cameras[0], gravacao }] })!.cameras[0].gravacao;
    expect(le({ mais_antiga, medida_em })).toEqual({ ms: 16 * 3_600_000, medidaEm: Date.parse(medida_em) });
    expect(le({ mais_antiga: null, medida_em })).toEqual({ ms: null, medidaEm: Date.parse(medida_em) });
    for (const torta of [undefined, null, [], 'sim', 15, {}, { mais_antiga }, { medida_em }, { mais_antiga: null, medida_em: null }, { mais_antiga: 'ontem', medida_em }, { mais_antiga: 1_783_800_000, medida_em }, { mais_antiga: medida_em, medida_em: mais_antiga }])
      expect(le(torta)).toBeNull();
    // O Farol de antes, que não manda o campo.
    const { gravacao: _, ...semOCampo } = R.cameras[0];
    expect(asCamerasQueVieram({ ...R, cameras: [semOCampo] })!.cameras[0].gravacao).toBeNull();
  });
  it('a câmera de um caixa, pelo nome que a loja marcou, com ou sem acento', () => {
    const C = [camera({ id: 'a', caixas: ['Caixa 1'] }), camera({ id: 'b', caixas: ['CAIXA DO  BALCAO'] })];
    expect([cameraDoCaixa(C, 'Caixa 1')?.id, cameraDoCaixa(C, 'Caixa do Balcão')?.id, cameraDoCaixa(C, 'Caixa 10')]).toEqual(['a', 'b', null]);
  });
});

describe('a situação de cada câmera, na ordem do que se perde', () => {
  it('sem imagem vence o relógio, que vence a placa; a que ninguém viu ainda não está "funcionando"', () => {
    expect(situacaoDaCamera({ imagem: 'sem', relogioS: 420 }, 'falta', AGORA)).toBe('parada');
    expect(situacaoDaCamera({ imagem: 'com', relogioS: 420 }, 'falta', AGORA)).toBe('relogio');
    expect(situacaoDaCamera({ imagem: 'com', relogioS: 30 }, 'falta', AGORA)).toBe('placa');
    expect(situacaoDaCamera({ imagem: 'nao_sei', relogioS: null }, 'posta', AGORA)).toBe('nao_sei');
    expect(situacaoDaCamera({ imagem: 'com', relogioS: null }, 'nao_pede', AGORA)).toBe('ok');
  });
  it('a que tem imagem e o gravador não grava vem logo depois da parada; sem medida, ou com a velha, não se diz', () => {
    const gravacao = { ms: null, medidaEm: AGORA - 3_600_000 };
    expect(situacaoDaCamera({ imagem: 'sem', relogioS: 0, gravacao }, 'posta', AGORA)).toBe('parada');
    for (const imagem of ['com', 'nao_sei'] as const) expect(situacaoDaCamera({ imagem, relogioS: 420, gravacao }, 'falta', AGORA)).toBe('nao_grava');
    for (const outra of [null, undefined, { ms: 60_000, medidaEm: AGORA }, { ms: null, medidaEm: AGORA - 4 * 86_400_000 }]) expect(situacaoDaCamera({ imagem: 'com', relogioS: 0, gravacao: outra }, 'posta', AGORA)).toBe('ok');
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

describe('o que o gravador guarda de cada uma', () => {
  const HORA = 3_600_000;
  const medida = (ms: number | null, em = naLoja(HOJE, '06:12')) => ({ gravacao: { ms, medidaEm: em } });
  const comDias = (guardaDias: number | null, tem: boolean | null = true) => ({ daLoja: { ...DA_LOJA, tem, guardaDias } });
  it('a medida de hoje, e se é menos do que a loja marcou', () => {
    expect(tela(camera(medida(15.4 * HORA)), comDias(30)).gravacao).toEqual({ guarda: 'perto de 15 horas', em: 'hoje, às 06:12', menos: true });
    expect(tela(camera(medida(29.5 * 24 * HORA)), comDias(30)).gravacao).toEqual({ guarda: 'perto de 29 dias', em: 'hoje, às 06:12', menos: false });
    expect(tela(camera(medida(15.4 * HORA)), comDias(null)).gravacao).toMatchObject({ menos: false });
    expect(tela(camera(medida(15.4 * HORA)), comDias(30, null)).gravacao).toMatchObject({ menos: false });
    expect(tela(camera(medida(null)), comDias(30)).gravacao).toEqual({ guarda: null, em: 'hoje, às 06:12', menos: false });
  });
  it('sem medida, ou com a de mais de três dias, ninguém mediu', () => {
    for (const c of [camera(), camera({ gravacao: null }), camera(medida(15 * HORA, AGORA - 72 * HORA - 1)), camera(medida(null, AGORA - 96 * HORA))]) expect(tela(c, comDias(30)).gravacao).toBeNull();
    expect(tela(camera(medida(15 * HORA, AGORA - 72 * HORA)), comDias(30)).gravacao).toMatchObject({ guarda: 'perto de 15 horas' });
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

// O Farol só olha sete dias para trás. Numa câmera parada há mais tempo, o "desde" dele anda uma hora a cada hora, e sem isto cada leitura seria outra parada.
describe('a mesma parada, de uma leitura para a outra', () => {
  const PAROU = naLoja('2027-07-04', '01:00');
  const parada = (desde: number, vista: number, o: Partial<CameraDoFarol> = {}) => camera({ imagem: 'sem', semImagemDesde: desde, quedas: [desde], vistaEm: vista, ...o });
  const depois = (...leituras: CameraDoFarol[]): CameraDoFarol => leituras.reduce<CameraDoFarol[]>((antes, c) => comOComecoDaParada(antes, [c]), [])[0];

  it('a parada de mais de sete dias guarda o começo verdadeiro, e continua uma só', () => {
    const l = depois(parada(PAROU, naLoja('2027-07-10', '23:00')), parada(naLoja('2027-07-04', '11:00'), naLoja('2027-07-11', '10:00')), parada(naLoja('2027-07-05', '10:00'), naLoja('2027-07-12', '09:00')));
    expect([l.paradaEm, l.semImagemDesde, comecoDaParada(l)]).toEqual([PAROU, PAROU, PAROU]);
    // A queda que o Farol repete na beirada da semana é ela mesma: não conta como mais uma vez.
    expect(tela(l)).toMatchObject({ parada: { desde: 'domingo, 04/07, por volta das 01:00', vezes: 1 }, quedas: [], mesmaHora: false });
  });
  it('a que voltou e parou de novo é outra parada, mesmo sem uma leitura no meio', () => {
    const DE_NOVO = naLoja('2027-07-11', '22:00');
    const visto = camera({ vistaEm: naLoja('2027-07-11', '12:00') });
    expect(depois(parada(PAROU, naLoja('2027-07-10', '23:00')), visto).paradaEm).toBeNull();
    expect(depois(parada(PAROU, naLoja('2027-07-10', '23:00')), visto, parada(DE_NOVO, naLoja(HOJE, '09:00'))).paradaEm).toBe(DE_NOVO);
    expect(depois(parada(PAROU, naLoja('2027-07-10', '23:00')), parada(DE_NOVO, naLoja(HOJE, '09:00'), { quedas: [DE_NOVO, PAROU] }))).toMatchObject({ paradaEm: DE_NOVO, semImagemDesde: DE_NOVO, quedas: [DE_NOVO, PAROU] });
  });
  it('a que o Farol deixou de ver não voltou nem parou: a parada fica à espera, e vale se ela aparecer ainda sem imagem', () => {
    const sumiu = camera({ imagem: 'nao_sei', vistaEm: null });
    const l = depois(parada(PAROU, naLoja('2027-07-10', '23:00')), sumiu);
    expect([l.imagem, l.paradaEm, tela(l).parada]).toEqual(['nao_sei', PAROU, null]);
    expect(depois(parada(PAROU, naLoja('2027-07-10', '23:00')), sumiu, parada(naLoja('2027-07-05', '10:00'), naLoja(HOJE, '09:00'))).paradaEm).toBe(PAROU);
    expect(comecoDaParada(depois(sumiu))).toBeNull();
  });
  it('a leitura guardada antes disto não tem o campo: o começo é o que o Farol dizia', () => {
    const { paradaEm: _fora, ...antiga } = parada(PAROU, naLoja('2027-07-10', '23:00'));
    expect(comecoDaParada(antiga as CameraDoFarol)).toBe(PAROU);
    expect(comOComecoDaParada([antiga as CameraDoFarol], [parada(naLoja('2027-07-05', '10:00'), naLoja(HOJE, '09:00'))])[0].paradaEm).toBe(PAROU);
  });
});

describe('a que não grava, de uma leitura para a outra', () => {
  const medida = (ms: number | null, dia: string) => camera({ gravacao: { ms, medidaEm: naLoja(dia, '06:00') } });
  const depois = (...leituras: CameraDoFarol[]): number | null | undefined => leituras.reduce<CameraDoFarol[]>((antes, c) => comOComecoSemGravar(antes, [c]), [])[0].semGravarEm;
  it('o episódio começa na primeira medida vazia e é um só até o gravador ter gravação dela', () => {
    expect(depois(medida(null, '2027-07-09'), medida(null, '2027-07-10'), medida(null, HOJE))).toBe(naLoja('2027-07-09', '06:00'));
    // Sem medida não se sabe: o de antes fica.
    expect(depois(medida(null, '2027-07-09'), camera({ gravacao: null }), medida(null, HOJE))).toBe(naLoja('2027-07-09', '06:00'));
    expect(depois(medida(null, '2027-07-09'), medida(3_600_000, '2027-07-10'))).toBeNull();
    expect(depois(medida(null, '2027-07-09'), medida(3_600_000, '2027-07-10'), medida(null, HOJE))).toBe(naLoja(HOJE, '06:00'));
    expect(depois(camera())).toBeNull();
  });
});

describe('a câmera na tela', () => {
  it('a que não grava: com imagem, sem parada, e o pedido de manutenção diz o que é', () => {
    const c = camera({ nome: 'Estoque', canal: 6, gravacao: { ms: null, medidaEm: naLoja(HOJE, '06:12') } });
    const na = tela(c);
    expect(na).toMatchObject({ situacao: 'nao_grava', parada: null, vista: 'hoje, às 09:59', gravacao: { guarda: null, em: 'hoje, às 06:12' } });
    expect(pedidoDaCamera(c, na)).toEqual({
      titulo: 'Câmera sem gravar: Estoque', descricao: 'Com imagem, e o gravador não tem nenhuma gravação dela. Medido hoje, às 06:12.', equipamentoRef: 'Câmera 6 (Estoque)', prioridade: 'alta',
    });
  });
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
