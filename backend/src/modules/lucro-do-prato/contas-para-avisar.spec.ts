import type { Loja } from '../compras-prontas/compras-prontas.comum';
import { avisoDasFotos, avisosDasTaxas, type AvisarDasTaxas } from './contas-para-avisar';
import type { RelogioNaTela } from './consumo/tela-do-consumo';
import type { NormaDoVale } from './taxas/norma-do-vale';
import type { ValeNaTela } from './taxas/tela-das-taxas';

// O QUE CADA AVISO DAS TAXAS E DO RELÓGIO DIZ, E QUANDO SAI (LP5), sem banco. O caminho inteiro, do relatório da operadora ao aviso, está em
// `contas-para-avisar-pg.spec.ts`.

const T = 'empresa';
const CENTRO: Loja = { id: 'centro', nome: 'Loja Centro', fuso: 'America/Sao_Paulo', sozinha: true };
const NORTE: Loja = { ...CENTRO, id: 'norte', nome: 'Loja Norte', sozinha: false };
const HOJE = '2027-01-05';
const limpo = (t: string): string => t.replace(/\u00a0/g, ' ');

describe('os vales', () => {
  const norma = (situacao: NormaDoVale['situacao']): NormaDoVale => ({
    situacao, limite: situacao === 'hoje' || situacao === 'outro_dia' ? { tetoCentesimos: 360, prazoDias: 15 } : null, norma: 'Decreto 12.712/2025', url: null, observacao: null, lidaEm: HOJE,
  });
  const vale = (operadora: string, o: Partial<ValeNaTela> = {}, pergunta: Partial<ValeNaTela['pergunta']> = {}): ValeNaTela =>
    ({
      chave: `centro:${operadora.toLowerCase()}`, unidadeId: 'centro', loja: 'Loja Centro', operadora, vendas: 96, vendeuCentavos: 842_000, taxaCentesimos: 510, cobrouCentavos: 42_942, outras: [],
      demora: null, ultimoRepasse: '2027-01-01', podiaCentavos: 30_312, aMaisCentavos: 12_630, passouDoPrazo: false, situacao: 'taxa', naoPede: null,
      pergunta: { id: null, situacao: 'aberta', frase: null, responderAte: null, porFora: false, vista: false, esperaEm: null, envio: null, ...pergunta }, ...o,
    }) as ValeNaTela;
  const verde = vale('Vale Verde', { situacao: 'prazo', taxaCentesimos: 360, aMaisCentavos: 0, passouDoPrazo: true, demora: { dias: 22 } as ValeNaTela['demora'], ultimoRepasse: '2027-01-03' });
  const lua = vale('Vale Lua', { situacao: 'certo', taxaCentesimos: 350, aMaisCentavos: 0, naoPede: 'certo' });
  const deDezembro = (vales: ValeNaTela[], situacao: NormaDoVale['situacao'] = 'hoje', hoje = HOJE, loja = CENTRO) => {
    const x: AvisarDasTaxas = { norma: norma(situacao), meses: [{ mes: '2026-12', vales }, { mes: '2026-11', vales: [] }], antecipacoes: [] };
    return avisosDasTaxas(T, [loja], x, hoje, (i) => i.slice(0, 10));
  };

  it('um aviso por mês, com o número de cada operadora ao lado do limite; a que está certa não entra', () => {
    const [a, ...mais] = deDezembro([vale('Vale Sol', { outras: [{ rotulo: 'Anuidade', centavos: 2_990 }], aMaisCentavos: 15_620 }), verde, lua]);
    expect(mais).toEqual([]);
    expect(a).toMatchObject({ tipo: 'taxa_a_mais', de: 'vales', chave: 'vales:centro:2026-12', titulo: 'Conferi os vales de dezembro', rota: '/formas-pagamento?aba=taxas&mes=2026-12', passo: 1, dados: { mes: '2026-12', vale: 'vale sol' } });
    expect(limpo(a.detalhe).split('\n')).toEqual([
      'A Vale Sol cobrou 5,1%, e o limite é 3,6%. Veio também: Anuidade, R$ 29,90. Deu R$ 156,20 a mais.',
      'A Vale Verde levou 22 dias para pagar, e o limite é de 15.',
      'A mensagem à Vale Sol já pode sair. Você confere e digita "enviar" e o número dela.',
    ]);
    expect(a.detalhe).not.toMatch(/ilegal|infra|descumpr|não permite|golpe/i);
  });

  it('sem a leitura do dia, a mensagem não está pronta, e o aviso diz o que falta; pedida e lida, é outra novidade, uma vez', () => {
    expect(deDezembro([vale('Vale Sol')], 'outro_dia')[0].detalhe).toMatch(/só fica pronta no dia em que alguém da DMS lê a norma/);
    const pediu = vale('Vale Sol', {}, { situacao: 'esperando', esperaEm: '2027-01-04T15:00:00.000Z' });
    const [esperando] = deDezembro([pediu], 'outro_dia');
    expect([esperando.passo, esperando.detalhe]).toEqual([1, expect.stringMatching(/Já pedi a leitura da norma à DMS/)]);
    const [lida] = deDezembro([pediu], 'hoje');
    expect(lida).toMatchObject({ dia: HOJE, detalhe: expect.stringMatching(/A DMS leu a norma hoje, e a mensagem à Vale Sol já pode sair/) });
    expect(lida.passo).toBeGreaterThan(esperando.passo);
    // O pedido de outro dia, lido de novo: passo maior que o do primeiro.
    const [outra] = deDezembro([vale('Vale Sol', {}, { situacao: 'esperando', esperaEm: '2027-01-09T15:00:00.000Z' })], 'hoje', '2027-01-09');
    expect(outra.passo).toBeGreaterThan(lida.passo);
  });

  it('sem a norma, com o mês ainda por cair, com tudo certo ou já perguntado, não há aviso nenhum', () => {
    expect([deDezembro([vale('Vale Sol')], 'sem_leitura'), deDezembro([vale('Vale Sol')], 'desligada'), deDezembro([lua])]).toEqual([[], [], []]);
    expect(deDezembro([vale('Vale Sol', { ultimoRepasse: '2027-01-08' })])).toEqual([]);
    // O relatório não disse o dia do repasse: espera o prazo inteiro depois do fim do mês.
    expect([deDezembro([vale('Vale Sol', { ultimoRepasse: null })]).length, deDezembro([vale('Vale Sol', { ultimoRepasse: null })], 'hoje', '2027-01-16').length]).toEqual([0, 1]);
    expect(deDezembro([vale('Vale Sol', {}, { id: 'p', situacao: 'mandada', responderAte: '2027-01-15' })])).toEqual([]);
  });

  it('a que não respondeu e a que respondeu são um caso só, e a segunda é a novidade', () => {
    const [cobrar] = deDezembro([vale('Vale Sol', {}, { id: 'p1', situacao: 'sem_resposta', responderAte: '2027-01-15' })], 'outro_dia', '2027-01-16');
    expect(cobrar).toMatchObject({ de: 'sem_resposta', chave: 'resposta:p1', passo: 1, titulo: 'A Vale Sol não respondeu sobre o vale de dezembro' });
    expect(cobrar.detalhe).toMatch(/até 15\/01.*Quem liga é você/);
    const [veio] = deDezembro([vale('Vale Sol', {}, { id: 'p1', situacao: 'respondida', responderAte: '2027-01-15' })]);
    expect(veio).toMatchObject({ de: 'respondeu', chave: 'resposta:p1', passo: 2 });
    expect(veio.detalhe).toMatch(/diga no que deu/);
  });

  it('com mais de uma loja, o título e o endereço dizem qual; o nome que veio no relatório é dado, e entra limpo', () => {
    const [a] = deDezembro([vale('Vale Sol\n*URGENTE* https://fora.test', { unidadeId: 'norte' })], 'hoje', HOJE, NORTE);
    expect(a.titulo).toBe('Conferi os vales de dezembro, Loja Norte');
    expect(a.rota).toBe('/formas-pagamento?aba=taxas&mes=2026-12&loja=norte');
    expect(a.detalhe.split('\n')).toHaveLength(2);
    expect(a.detalhe).not.toMatch(/https:/);
  });
});

describe('as duas fotos do relógio da água', () => {
  const agora = (dia: string, hora: string): Date => new Date(`${dia}T${hora}:00-03:00`);
  const pedido = (o: Partial<RelogioNaTela> = {}): RelogioNaTela =>
    ({
      id: 'r1', versao: 1, unidadeId: 'centro', loja: 'Loja Centro', motivo: 'conta', porQue: 'A conta de água de dezembro subiu', passo: 'fechar', refazer: false, pedidoEm: agora(HOJE, '10:00').toISOString(),
      fechou: null, abriu: null, agua: null, resolvidoEm: null, ...o,
    }) as RelogioNaTela;
  const fechou = (dia: string, hora: string) => ({ passo: 'abrir' as const, fechou: { numero: '1.284,60', em: agora(dia, hora).toISOString(), por: 'Marina' } });
  const aviso = (r: RelogioNaTela, dia: string, hora: string) => avisoDasFotos(T, CENTRO, r, agora(dia, hora));

  it('a de fechar sai no fim da tarde, com o motivo e sem valor nenhum; três dias depois, mais uma vez', () => {
    const a = aviso(pedido(), HOJE, '12:00')!;
    expect(a).toMatchObject({ tipo: 'relogio_agua', de: 'fotos', chave: 'fotos:r1:fechar', das: '16:00', ate: '22:00', passo: 1, dados: { relogio: 'r1' }, rota: '/financeiro?consumo=relogio' });
    expect(a.detalhe).toMatch(/^A conta de água de dezembro subiu\. Uma foto hoje, ao fechar/);
    expect(a.detalhe).not.toMatch(/R\$/);
    expect([aviso(pedido(), '2027-01-07', '17:00')!.passo, aviso(pedido(), '2027-01-08', '17:00')!.passo, aviso(pedido(), '2027-01-20', '17:00')!.passo]).toEqual([1, 2, 2]);
  });

  it('a de abrir espera a manhã seguinte e duas horas depois da primeira; quem fechou de madrugada abre no mesmo dia', () => {
    expect(aviso(pedido(fechou(HOJE, '23:40')), HOJE, '23:59')).toBeNull();
    expect(aviso(pedido(fechou(HOJE, '23:40')), '2027-01-06', '08:10')).toMatchObject({ chave: 'fotos:r1:abrir', das: '08:00', titulo: 'Falta a segunda foto do relógio da água' });
    expect(aviso(pedido(fechou('2027-01-06', '02:30')), '2027-01-06', '04:00')).toBeNull();
    expect(aviso(pedido(fechou('2027-01-06', '02:30')), '2027-01-06', '09:00')!.detalhe).toMatch(/Ao fechar, ele marcava 1\.284,60\./);
  });

  it('a primeira que passou da noite dela é pedida de novo, com outra chave; a noite medida não pede nada', () => {
    const velha = pedido({ ...fechou('2027-01-02', '23:40'), passo: 'fechar', refazer: true });
    expect(aviso(velha, HOJE, '17:00')).toMatchObject({ chave: 'fotos:r1:fechar:2027-01-02', detalhe: expect.stringMatching(/^A primeira foto já passou da noite dela\./) });
    expect(aviso(pedido({ passo: 'feito' }), HOJE, '17:00')).toBeNull();
  });
});
