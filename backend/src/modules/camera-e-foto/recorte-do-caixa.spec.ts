import { relogioDaLoja } from '../cozinha/cozinha-contas';
import { AVISO_A_EQUIPE } from './ligar-o-caixa.service';
import { CONTRATO, marcaDe, naResposta, oBalcaoDesenhado } from './o-farol.teste-spec';
import {
  aImagem, apagaEm, avisoFalaDaCamera, BYTES_DA_IMAGEM, BYTES_DO_CORPO, casoAberto, ehMotivo, LADO_MAIOR, MOTIVOS_DO_RECORTE, noDia, noGravador, nomeDaCameraDoFarol, O_QUE_FALTA_PARA_O_RECORTE,
  oRecorteQueVeio, oRelogio, relogioDoFarol, venceu,
} from './recorte-do-caixa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS CONTAS DO RECORTE (fase OL3), sem banco e sem rede: o prazo, o relógio do gravador, onde procurar o trecho, e a resposta do Farol conferida campo a
// campo contra o contrato que os dois lados guardam.

const SP = relogioDaLoja('America/Sao_Paulo');
const em = (iso: string): number => Date.parse(iso);

describe('o prazo do recorte (OL-7)', () => {
  it('o do caso explicado sai nos dias do ajuste, contados do turno; no dia, já não está', () => {
    expect([15, 30, 60].map((d) => apagaEm('2027-07-10', false, d))).toEqual(['2027-07-25', '2027-08-09', '2027-09-08']);
    expect(['2027-08-08', '2027-08-09', '2027-08-10'].map((hoje) => venceu('2027-07-10', false, 30, hoje))).toEqual([false, true, true]);
  });
  it('o do caso aberto fica até fechar, e no máximo 90 dias, com qualquer ajuste', () => {
    expect([15, 30, 60].map((d) => apagaEm('2027-07-10', true, d))).toEqual(['2027-10-08', '2027-10-08', '2027-10-08']);
    expect(['2027-10-07', '2027-10-08'].map((hoje) => venceu('2027-07-10', true, 15, hoje))).toEqual([false, true]);
    expect((['olhar', 'acompanha', 'explicado'] as any[]).map(casoAberto)).toEqual([true, true, false]);
  });
  it('a data leva o ano só quando é outro', () => {
    expect([noDia('2027-08-09', '2027-07-12'), noDia('2028-01-05', '2027-12-20')]).toEqual(['09/08', '05/01/2028']);
  });
});

describe('o relógio do gravador', () => {
  it('ninguém mediu não é certo: é "não sei"', () => {
    expect(oRelogio(null)).toEqual({ situacao: 'nao_sei', minutos: 0, adiantado: false, diz: 'Ninguém mediu ainda' });
    expect(relogioDoFarol(null)).toEqual({ relogioS: null, relogioEm: null });
    // Uma medida torta também não vira zero.
    for (const torta of [{}, { adiantado_s: null }, { adiantado_s: '0' }, { adiantado_s: NaN }, { adiantado_s: 86_401 }, 0, 'certo', []]) expect(relogioDoFarol(torta).relogioS).toBeNull();
  });
  it('até um minuto é certo; dali para a frente, quantos minutos e para que lado', () => {
    expect([0, 59, -59].map((s) => oRelogio(s).diz)).toEqual(['Certo', 'Certo', 'Certo']);
    expect([60, 420, -240, 7200, 3_900 + 3600].map((s) => oRelogio(s).diz)).toEqual(['1 minuto adiantado', '7 minutos adiantado', '4 minutos atrasado', '2 horas adiantado', '2 horas e 5 minutos adiantado']);
  });
});

describe('onde está o trecho inteiro', () => {
  const pedido = { relogio: SP, camera: 'câmera 2 (Balcão)', hoje: '2027-07-12' };
  it('com o gravador 7 minutos adiantado, a hora dita é a que aparece NELE', () => {
    // O cancelamento foi às 23:11 no caixa.
    expect(noGravador(em('2027-07-11T02:11:00Z'), { ...pedido, relogioS: 420, guardaDias: 30 })).toEqual({
      camera: 'câmera 2 (Balcão)', quando: 'Sábado, 10/07', das: '23:17', ate: '23:19', ficaAte: '09/08', jaSaiu: false,
    });
    expect(noGravador(em('2027-07-11T02:11:00Z'), { ...pedido, relogioS: null, guardaDias: 30 })).toMatchObject({ das: '23:10', ate: '23:12' });
  });
  it('o desvio que passa da meia-noite muda o dia que aparece no gravador', () => {
    expect(noGravador(em('2027-07-11T02:57:00Z'), { ...pedido, relogioS: 420, guardaDias: null })).toMatchObject({ quando: 'Domingo, 11/07', das: '00:03', ate: '00:05' });
    expect(noGravador(em('2027-07-11T03:02:00Z'), { ...pedido, relogioS: -420, guardaDias: null })).toMatchObject({ quando: 'Sábado, 10/07', das: '23:54', ate: '23:56' });
  });
  it('"fica lá até" só quando a loja disse por quantos dias o gravador guarda', () => {
    expect(noGravador(em('2027-07-11T02:11:00Z'), { ...pedido, relogioS: 0, guardaDias: null })).toMatchObject({ ficaAte: null, jaSaiu: false });
    expect(noGravador(em('2027-07-11T02:11:00Z'), { ...pedido, relogioS: 0, guardaDias: 1 })).toMatchObject({ ficaAte: '11/07', jaSaiu: true });
  });
  it('o nome da câmera: o número e o nome que ela tem no Farol', () => {
    expect([nomeDaCameraDoFarol('Balcão', 2), nomeDaCameraDoFarol(null, 2), nomeDaCameraDoFarol('Balcão', null), nomeDaCameraDoFarol(null, null)]).toEqual(['câmera 2 (Balcão)', 'câmera 2', 'câmera Balcão', null]);
  });
});

describe('o contrato com o Farol', () => {
  const caixa = CONTRATO.porta.pedir.corpo.caixa as string;
  const pedido = { caixa, hora: em(CONTRATO.porta.pedir.corpo.hora) };
  const R = CONTRATO.porta.respostas;
  const comTroca = (base: any, troca: Record<string, unknown>) => ({ recorte: { ...base.recorte, ...troca } });
  const comImagem = (troca: Record<string, unknown>) => comTroca(R.pronto, { imagem: { ...R.pronto.recorte.imagem, ...troca } });

  it('os limites e os motivos são os mesmos dos dois lados', () => {
    expect([LADO_MAIOR, BYTES_DA_IMAGEM]).toEqual([CONTRATO.limites.ladoMaior, CONTRATO.limites.bytesDaImagem]);
    // A imagem no maior tamanho, escrita em texto, ainda cabe no que este lado aceita ler.
    expect(Math.ceil(BYTES_DA_IMAGEM / 3) * 4).toBeLessThan(BYTES_DO_CORPO);
    for (const m of Object.keys(CONTRATO.motivos)) expect([m, ehMotivo(m)]).toEqual([m, true]);
    expect(ehMotivo('toString')).toBe(false);
  });
  it('cada exemplo guardado é lido como o que ele é', () => {
    expect(oRecorteQueVeio(R.pedido, pedido)).toEqual({ situacao: 'pedido', farolId: R.pedido.recorte.id, camera: 'Balcão', canal: 2, relogioS: null, relogioEm: null });
    expect(oRecorteQueVeio(R.sem_recorte, pedido)).toEqual({ situacao: 'sem_recorte', motivo: 'falta_a_area', farolId: null, camera: null, canal: null, relogioS: null, relogioEm: null });
    const pronto = oRecorteQueVeio(R.pronto, pedido) as any;
    expect(pronto).toMatchObject({ situacao: 'pronto', farolId: R.pronto.recorte.id, instante: pedido.hora + 1000, relogioS: 420, relogioEm: em('2026-12-27T12:00:08.000Z') });
    expect(pronto.imagem).toMatchObject({ tipo: 'image/jpeg', largura: 640, altura: 360, marca: R.pronto.recorte.imagem.marca });
    expect(pronto.imagem.bytes.toString('base64')).toBe(R.pronto.recorte.imagem.base64);
  });
  it('a resposta de outro pedido não vale: outro caixa, outra hora, sem id, outra situação', () => {
    const tortas: [unknown, string][] = [
      [null, 'sem o recorte'], ['oi', 'sem o recorte'], [{ recorte: [] }, 'sem o recorte'], [comTroca(R.pronto, { id: '../../etc' }), 'id'], [comTroca(R.pedido, { id: null }), 'id'], [comTroca(R.pronto, { caixa: 'Caixa 2' }), 'caixa'],
      [comTroca(R.pronto, { hora: '2026-12-27T00:14:21.000Z' }), 'hora'], [comTroca(R.pronto, { hora: 'ontem' }), 'hora'], [comTroca(R.pronto, { situacao: 'apagado' }), 'situacao'],
      [comTroca(R.pronto, { instante: '2026-12-27T00:20:00.000Z' }), 'instante'], [comTroca(R.pronto, { instante: null }), 'instante'],
    ];
    for (const [corpo, torta] of tortas) expect(oRecorteQueVeio(corpo, pedido)).toEqual({ torta });
  });
  it('um motivo que este Regem não conhece vira "não conseguiu", e não uma tela quebrada', () => {
    expect(oRecorteQueVeio(comTroca(R.sem_recorte, { motivo: 'motivo_do_ano_que_vem' }), pedido)).toMatchObject({ situacao: 'sem_recorte', motivo: 'falhou' });
    expect(oRecorteQueVeio(comTroca(R.sem_recorte, { motivo: '<script>' }), pedido)).toMatchObject({ motivo: 'falhou' });
  });
  it('a câmera de banheiro, vestiário, provador ou dormitório não entra, mesmo que o Farol mande', () => {
    for (const camera of ['Banheiro', 'vestiário feminino', 'PROVADOR 1', 'Dormitório']) expect(oRecorteQueVeio(comTroca(R.pronto, { camera }), pedido)).toMatchObject({ situacao: 'sem_recorte', motivo: 'camera_nao_pode' });
  });
  it('a imagem: o tipo pelos bytes, as medidas pelo arquivo, a marca pela conta e o tamanho antes de abrir', () => {
    const png = oBalcaoDesenhado();
    expect(aImagem(naResposta(png))).toMatchObject({ tipo: 'image/png', largura: 640, altura: 360, marca: marcaDe(png) });
    const html = Buffer.from('<html>o que não é imagem</html>');
    const jpeg = Buffer.from('ffd8ffc00011080168028003012200021101031101ffd9', 'hex'); // 640 × 360, pelo arquivo.
    expect(aImagem(naResposta(jpeg, { tipo: 'image/jpeg' }))).not.toBeNull();
    const recusadas: [string, unknown][] = [
      ['diz que é imagem e é uma página', naResposta(html)], ['o tipo não é o dos bytes', naResposta(png, { tipo: 'image/jpeg' })], ['outro tipo', naResposta(png, { tipo: 'image/svg+xml' })],
      ['as medidas não são as do arquivo', naResposta(jpeg, { tipo: 'image/jpeg', largura: 641 })], ['maior do que o combinado', naResposta(png, { largura: 961 })], ['a marca de outra', naResposta(png, { marca: marcaDe(html) })],
      ['sem marca', naResposta(png, { marca: undefined })], ['texto que não é base64', naResposta(png, { base64: 'não é' })], ['vazia', naResposta(png, { base64: '' })], ['não é objeto', 'imagem'], ['nula', null],
      ['grande demais', naResposta(png, { base64: 'A'.repeat(Math.ceil(BYTES_DA_IMAGEM / 3) * 4 + 4) })],
    ];
    for (const [nome, v] of recusadas) expect([nome, aImagem(v)]).toEqual([nome, null]);
    expect(oRecorteQueVeio(comImagem({ marca: 'x' }), pedido)).toMatchObject({ situacao: 'sem_recorte', motivo: 'imagem_recusada' });
  });
  it('o que já passou, e o gravador não tem mais, não se pede de novo', () => {
    const acabaram = Object.entries(MOTIVOS_DO_RECORTE).filter(([, m]) => !m.deNovo).map(([k]) => k);
    expect(acabaram.sort()).toEqual(['hora_apagada', 'sem_imagem_na_hora']);
  });
  it('as frases que o dono lê: sem travessão, sem código e com ponto no fim', () => {
    for (const f of [...Object.values(MOTIVOS_DO_RECORTE).map((m) => m.frase), ...Object.values(O_QUE_FALTA_PARA_O_RECORTE)]) expect(f).toMatch(/^[A-ZÀ-Ú][^—–_{}]*\.$/u);
  });
});

describe('o aviso à equipe conta da câmera?', () => {
  it('o aviso novo conta; o de antes, que dizia o contrário, não', () => {
    expect(avisoFalaDaCamera(AVISO_A_EQUIPE.texto)).toBe(true);
    expect(avisoFalaDaCamera('O Regem não diz quem estava no turno, não dá nota a ninguém e não usa imagem de câmera nesta conferência.')).toBe(false);
  });
  it('o texto que a loja escreveu', () => {
    for (const t of ['Nesta loja, as câmeras do caixa podem ser conferidas pelo presidente.', 'O recorte do balcão sai sem rosto.', 'O balcão é filmado.']) expect([t, avisoFalaDaCamera(t)]).toEqual([t, true]);
    for (const t of ['Ninguém olha câmera: não usamos imagens das câmeras.', 'Sem câmera nesta conferência.', 'A conferência olha a hora e o valor.', 'Nunca usa foto de câmera.']) expect([t, avisoFalaDaCamera(t)]).toEqual([t, false]);
  });
  it('o documento que é um arquivo não dá para ler daqui: vale a palavra do presidente', () => {
    expect([null, '', '  '].map(avisoFalaDaCamera)).toEqual([true, true, true]);
  });
});
