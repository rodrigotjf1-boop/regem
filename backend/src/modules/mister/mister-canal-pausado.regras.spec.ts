import {
  LOJA_ABERTA_DE_NOVO_NA_99,
  PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD,
  PAUSA_COM_A_LOJA_FECHADA_NA_99,
  PAUSA_SAIU_DA_99,
  PAUSA_SAIU_DO_IFOOD,
  textoDa99SemConfirmarMasFechada,
  textoDaPausaComOutraHora,
  textoDaPausaDeForaQueCobre,
  textoSemConfirmacao,
  VINCULO_DA_99_MUDOU_NA_PAUSA,
} from '../../common/pausa-do-canal';
import type { Reabertura } from '../../common/reabertura-do-canal';
import {
  alvosDosPedidos,
  avisosDoCanalPausado,
  empresasNoDiaFechado,
  type DiaEspecialDoAviso,
  type LidoDoCanalPausado,
  type PausaDoAviso,
  type PedidoDoAviso,
  type SemanaDoAviso,
} from './mister-canal-pausado.regras';

// O CANAL PAUSADO QUE CONTINUA RECEBENDO PEDIDOS (ERR-1939, 24/12/2026): as regras e os textos dos dois avisos, sem banco. Horas de
// São Paulo; 24/12/2026 é quinta. A loja da noite abre todo dia das 18:00 às 00:30. Lojas, pedidos e números são inventados.

/** O instante de uma data ("12-24") e hora em São Paulo. */
const em = (dia: string, hora: string): Date => new Date(`2026-${dia}T${hora.length === 5 ? `${hora}:00` : hora}-03:00`);
const AGORA = em('12-24', '20:55');
const todoDia = (...faixas: [string, string][]) => [0, 1, 2, 3, 4, 5, 6].flatMap((dia) => faixas.map(([abre, fecha]) => ({ dia, abre, fecha, ativo: true })));
const NOITE = todoDia(['18:00', '00:30']);

const semana = (p: Partial<SemanaDoAviso> = {}): SemanaDoAviso => ({ tenantId: 'A', unidadeId: 'centro', horarios: NOITE, horariosRetirada: null, horarioUnico: true, ...p });
const pausa = (p: Partial<PausaDoAviso> = {}): PausaDoAviso => {
  const pausadoEm = p.pausadoEm ?? em('12-24', '18:00');
  return {
    id: 'p1',
    tenantId: 'A',
    unidadeId: 'centro',
    loja: 'Centro',
    canal: 'ifood',
    ate: em('12-25', '00:30'),
    pausadoEm,
    externoSituacao: 'aplicada',
    externoErro: null,
    atualizadoEm: pausadoEm,
    ...p,
  };
};
const dia = (p: Partial<DiaEspecialDoAviso> = {}): DiaEspecialDoAviso => ({
  id: 'd1',
  tenantId: 'A',
  unidadeId: 'centro',
  data: '2026-12-24',
  dataFim: null,
  nome: 'Véspera de Natal',
  funcionamento: 'fechada',
  abre: null,
  fecha: null,
  conjunto: 'todos',
  pausarCanais: true,
  marcadoEm: em('12-20', '10:00'),
  ...p,
});
const NATAL = dia({ id: 'd2', data: '2026-12-25', nome: 'Natal' });
const pedido = (numero: number, nasceuEm: Date | null, p: Partial<PedidoDoAviso> = {}): PedidoDoAviso => ({
  tenantId: 'A',
  unidadeId: 'centro',
  loja: 'Centro',
  canal: 'ifood',
  numero,
  displayId: `48${numero}`,
  status: 'confirmado',
  tipo: 'entrega',
  pago: true,
  recusado: false,
  cancelamentoPendente: false,
  cancelamentoNaoAceito: false,
  nasceuEm,
  agendado: false,
  agendadoPara: null,
  ...p,
});
const daAnotaAi = (numero: number, nasceuEm: Date | null, p: Partial<PedidoDoAviso> = {}) => pedido(numero, nasceuEm, { canal: 'anotaai', pago: false, ...p });
const agendado = (numero: number, para: Date | null, p: Partial<PedidoDoAviso> = {}) => pedido(numero, em('12-24', '14:00'), { agendado: true, agendadoPara: para, ...p });
const recusado = { status: 'cancelado', recusado: true } as const;
const reabriu = (canal: string, quando: Date, p: Partial<Reabertura> = {}): Reabertura => ({ tenantId: 'A', unidadeId: 'centro', canal, em: quando, ...p });

const avisos = (l: Partial<LidoDoCanalPausado>, agora = AGORA) =>
  avisosDoCanalPausado({ pausas: [], dias: [], semanas: [semana()], pedidos: [], reaberturas: [], ...l }, agora);
const chaves = (l: Partial<LidoDoCanalPausado>, agora = AGORA) => avisos(l, agora).map((s) => s.chave);
const DA_PAUSA = `pausa:ifood:p1:${em('12-24', '18:00').getTime()}`;
const COM_OUTRA_HORA = textoDaPausaComOutraHora({ inicio: em('12-24', '21:00'), fim: em('12-25', '03:30'), ate: em('12-25', '00:30') });

describe('ERR-1939: a pausa que não segura o canal', () => {
  it('a noite de 24/12: um aviso só, com os três pedidos, o que ficou no iFood, o que fazer agora e o dia fechado', () => {
    const l = {
      pausas: [pausa({ externoErro: COM_OUTRA_HORA })],
      dias: [dia()],
      pedidos: [pedido(12, em('12-24', '19:51')), pedido(13, em('12-24', '20:00')), pedido(14, em('12-24', '20:51'))],
    };
    expect(avisos(l)).toEqual([
      {
        tenantId: 'A',
        unidadeId: 'centro',
        tipo: 'canal_desconectado',
        chave: DA_PAUSA,
        titulo: 'Centro · pedidos do iFood com ele pausado',
        detalhe:
          'Entraram 3 pedidos do iFood com a pausa valendo (desde as 18:00, até amanhã às 00:30): #12 · iFood 4812, #13 · iFood 4813, #14 · iFood 4814. ' +
          'O primeiro foi às 19:51. A pausa ficou no iFood com outro horário (das 21:00 às 03:30; o certo é até 00:30): a loja pode estar recebendo pedidos lá. ' +
          'Feche a loja no Gestor de Pedidos do iFood. A loja está marcada como fechada hoje (Véspera de Natal). ' +
          '3 seguem em aberto em Delivery › Painel: atenda ou cancele.',
        dados: { canal: 'ifood', causa: 'outra_hora', pedidos: 3, recusados: 0, dia: '2026-12-24', semResolvido: true },
      },
    ]);
  });

  it('sem problema na conferência e sem pedido, nenhum aviso — nem no dia fechado', () => {
    expect(avisos({ pausas: [pausa()] })).toEqual([]);
    expect(avisos({ pausas: [pausa()], dias: [dia()] })).toEqual([]);
    // A 99 que não confirmou, mas mostra a loja fechada, não recebe pedido.
    expect(avisos({ pausas: [pausa({ canal: 'food99', externoSituacao: null, externoErro: textoDa99SemConfirmarMasFechada(10102, 'fechada') })] })).toEqual([]);
    expect(avisos({ pausas: [pausa({ canal: 'food99', externoSituacao: 'erro', externoErro: PAUSA_COM_A_LOJA_FECHADA_NA_99 })] })).toEqual([]);
  });

  it('o problema sem pedido avisa, com o título de cada estado', () => {
    const textoDa99 = textoSemConfirmacao('food99', { codigo: 10102, aberta: null });
    const casos: [Partial<PausaDoAviso>, string, string][] = [
      [{ externoErro: COM_OUTRA_HORA }, 'a pausa do iFood não está valendo', COM_OUTRA_HORA],
      [{ externoErro: PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD }, 'a pausa do iFood não está valendo', PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD],
      [{ canal: 'food99', externoSituacao: null, externoErro: textoDa99 }, 'a 99 não confirmou a pausa', textoDa99],
      [{ externoSituacao: 'erro', externoErro: 'O iFood não aceitou a pausa.' }, 'o iFood não aceitou a pausa', 'O iFood não aceitou a pausa. Feche a loja agora no Gestor de Pedidos do iFood.'],
    ];
    for (const [p, titulo, texto] of casos) {
      const [s, ...mais] = avisos({ pausas: [pausa(p)] });
      const quem = p.canal === 'food99' ? 'A 99 está pausada' : 'O iFood está pausado';
      expect(mais).toEqual([]);
      expect(s.titulo).toBe(`Centro · ${titulo}`);
      expect(s.detalhe).toBe(`${quem} no Regem desde as 18:00, até amanhã às 00:30. ${texto}`);
      expect(s.dados).toMatchObject({ pedidos: 0, semResolvido: true });
    }
  });

  it('o pedido conta 2 minutos depois da pausa, até o fim dela, pela hora em que nasceu no canal', () => {
    const com = (nasceuEm: Date | null, p: Partial<PausaDoAviso> = {}, agora = AGORA) => avisos({ pausas: [pausa(p)], pedidos: [pedido(12, nasceuEm)] }, agora).length;
    expect(com(em('12-24', '17:50'))).toBe(0);
    expect(com(em('12-24', '18:01'))).toBe(0);
    expect(com(em('12-24', '18:02'))).toBe(1);
    expect(com(null)).toBe(0); // o canal não disse a hora: não se inventa
    // O pedido que nasce no último minuto ainda é dela; o de depois do fim, não.
    const curta = { ate: em('12-24', '20:55:30'), externoErro: COM_OUTRA_HORA };
    expect(avisos({ pausas: [pausa(curta)], pedidos: [pedido(12, em('12-24', '20:54')), pedido(13, em('12-24', '20:55:31'))] })[0].dados?.pedidos).toBe(1);
  });

  it('com a pausa certa no aplicativo, o pedido espera a conferência olhar de novo: 7 minutos no iFood, 2 na 99', () => {
    const com = (canal: 'ifood' | 'food99', nasceuEm: Date, l: Partial<LidoDoCanalPausado> = {}, p: Partial<PausaDoAviso> = {}) =>
      avisos({ pausas: [pausa({ canal, ...p })], pedidos: [pedido(12, nasceuEm, { canal: canal === 'ifood' ? 'ifood' : '99food' })], ...l }).length;
    for (const l of [{}, { dias: [dia()] }]) {
      expect([com('ifood', em('12-24', '20:48:01'), l), com('ifood', em('12-24', '20:48'), l)]).toEqual([0, 1]);
      expect([com('food99', em('12-24', '20:53:01'), l), com('food99', em('12-24', '20:53'), l)]).toEqual([0, 1]);
    }
    // Com o problema já achado não há o que esperar.
    expect(com('ifood', em('12-24', '20:55'), {}, { externoErro: COM_OUTRA_HORA })).toBe(1);
    // Enquanto espera, o pedido também não vira o aviso do dia: seria outro aviso, do mesmo pedido.
    expect(avisos({ pausas: [pausa()], dias: [dia()], pedidos: [pedido(12, em('12-24', '20:51'))] })).toEqual([]);
  });

  it('no dia fechado não espera o que não vai ter resposta: antes de a pausa chegar ao aplicativo e no último minuto e meio dela', () => {
    const l = (p: Partial<PausaDoAviso>, dias: DiaEspecialDoAviso[]) => avisos({ pausas: [pausa(p)], dias, pedidos: [pedido(12, em('12-24', '20:51'))] }).length;
    const casos: Partial<PausaDoAviso>[] = [
      { pausadoEm: em('12-24', '20:47'), atualizadoEm: em('12-24', '20:51:30') }, // chegou lá 30 segundos depois do pedido
      { pausadoEm: em('12-24', '20:47'), externoSituacao: null }, // ainda não chegou
      { ate: em('12-24', '20:56:29') },
    ];
    for (const p of casos) expect([l(p, [dia()]), l(p, [])]).toEqual([1, 0]);
    expect(l({ ate: em('12-24', '20:56:31') }, [dia()])).toBe(0);
  });

  it('a pausa estendida sai do iFood e entra de novo: o pedido do vão entre as duas não a desmente', () => {
    // 19:00 às 19:30, estendida às 19:28 para 21:30 (o começo fica): a nova está lá desde as 19:28:50.
    const estendida = pausa({ pausadoEm: em('12-24', '19:00'), ate: em('12-24', '21:30'), atualizadoEm: em('12-24', '19:28:50') });
    const com = (h: string, dias: DiaEspecialDoAviso[] = [], p: Partial<PausaDoAviso> = {}) =>
      avisos({ pausas: [{ ...estendida, ...p }], dias, pedidos: [pedido(12, em('12-24', h))] }).length;
    expect(['19:28:05', '19:30:49', '19:30:50'].map((h) => com(h))).toEqual([0, 0, 1]);
    // No dia fechado, o do vão também é um pedido que entrou com a loja fechada…
    expect(com('19:28:05', [dia()])).toBe(1);
    // … e com a pausa sem valer lá, a linha não diz desde quando está certa: conta desde o começo dela.
    expect(com('19:28:05', [], { externoErro: COM_OUTRA_HORA })).toBe(1);
  });

  it('a loja que já estava fechada no aplicativo quando o Regem pausou: se entra pedido, a equipe a abriu por lá', () => {
    // O texto da linha manda abrir pelo aplicativo para voltar a vender: o aviso não pode mandar fechar quem o seguiu.
    const casos: [Partial<PausaDoAviso>, Partial<PedidoDoAviso>][] = [
      [{ canal: 'food99', externoErro: PAUSA_COM_A_LOJA_FECHADA_NA_99 }, { canal: '99food' }],
      [{ canal: 'ifood', externoErro: textoDaPausaDeForaQueCobre(em('12-25', '03:00'), AGORA) }, {}],
    ];
    for (const [p, q] of casos)
      for (const dias of [[], [dia()]]) expect(avisos({ pausas: [pausa({ externoSituacao: 'erro', ...p })], dias, pedidos: [pedido(12, em('12-24', '19:51'), q)] })).toEqual([]);
  });

  it('o segundo pedido não abre outro aviso: a mesma chave e o mesmo título, com a contagem nova no texto', () => {
    const [um] = avisos({ pausas: [pausa()], pedidos: [pedido(12, em('12-24', '19:51'))] });
    const [dois] = avisos({ pausas: [pausa()], pedidos: [pedido(12, em('12-24', '19:51')), pedido(13, em('12-24', '20:00'))] });
    expect(um.detalhe).toBe(
      'Entrou 1 pedido do iFood com a pausa valendo (desde as 18:00, até amanhã às 00:30): #12 · iFood 4812. Foi às 19:51. Feche a loja agora no Gestor de Pedidos do iFood.',
    );
    expect([dois.chave, dois.titulo]).toEqual([um.chave, um.titulo]);
    expect(dois.detalhe).toContain('Entraram 2 pedidos do iFood');
    expect([um.dados?.pedidos, dois.dados?.pedidos]).toEqual([1, 2]);
    // Outra pausa no mesmo canal (a linha é a mesma, o começo não) é outro aviso.
    expect(chaves({ pausas: [pausa({ pausadoEm: em('12-24', '19:00') })], pedidos: [pedido(12, em('12-24', '19:51'))] })).not.toEqual([um.chave]);
  });

  it('a 99 é "99food" no pedido e "food99" na pausa; o pedido de um canal não conta na pausa do outro', () => {
    const da99 = pausa({ id: 'p9', canal: 'food99' });
    const [s, ...mais] = avisos({ pausas: [pausa(), da99], pedidos: [pedido(30, em('12-24', '19:51'), { canal: '99food', displayId: '5566' })] });
    expect(mais).toEqual([]);
    expect(s.chave).toBe(`pausa:food99:p9:${em('12-24', '18:00').getTime()}`);
    expect(s.titulo).toBe('Centro · pedidos da 99 com ela pausada');
    expect(s.detalhe).toContain('Entrou 1 pedido da 99 com a pausa valendo (desde as 18:00, até amanhã às 00:30): #30 · 99Food 5566. Foi às 19:51.');
    // Fechada pelo app da 99, a loja só abre por lá: o aviso diz, senão ela seguiria fechada no dia seguinte.
    expect(s.detalhe).toContain('Feche a loja agora no app da 99 (para voltar a vender, abra a loja por lá: o Regem não reabre).');
    // A Anota AI não tem pausa: fora do dia fechado, o pedido dela não quer dizer nada.
    expect(avisos({ pausas: [pausa(), da99], pedidos: [daAnotaAi(31, em('12-24', '19:51'))] })).toEqual([]);
  });

  it('a pausa que a equipe desfez (no Gestor ou no Regem) e a que acabou não avisam', () => {
    const pedidos = [pedido(12, em('12-24', '19:51'))];
    expect(avisos({ pausas: [pausa({ externoErro: PAUSA_SAIU_DO_IFOOD })], pedidos })).toEqual([]);
    // A 99 avisa que a loja abriu: com a pausa aceita, e com ela recusada por a loja já estar fechada.
    const da99 = [pedido(30, em('12-24', '19:51'), { canal: '99food' })];
    expect(avisos({ pausas: [pausa({ canal: 'food99', externoErro: PAUSA_SAIU_DA_99 })], pedidos: da99 })).toEqual([]);
    expect(avisos({ pausas: [pausa({ canal: 'food99', externoSituacao: 'erro', externoErro: LOJA_ABERTA_DE_NOVO_NA_99 })], pedidos: da99 })).toEqual([]);
    expect(avisos({ pausas: [pausa({ ate: null })], pedidos })).toEqual([]);
    expect(avisos({ pausas: [pausa({ ate: em('12-24', '20:30') })], pedidos })).toEqual([]);
    expect(avisos({ pausas: [pausa({ ate: em('12-24', '20:30'), externoErro: COM_OUTRA_HORA })], pedidos })).toEqual([]);
  });

  it('o agendado conta só quando a hora marcada cai dentro da pausa', () => {
    const com = (para: Date | null) => avisos({ pausas: [pausa()], pedidos: [agendado(12, para, { nasceuEm: em('12-24', '19:51') })] }).length;
    expect(com(em('12-24', '22:00'))).toBe(1);
    expect(com(em('12-25', '20:00'))).toBe(0); // marcado para depois de a loja reabrir
    expect(com(null)).toBe(0); // o canal diz que é agendado e a hora não deu para ler
  });

  it('a pausa da empresa inteira vale para as lojas dela: o aviso leva a loja dos pedidos, quando é uma só', () => {
    const daEmpresa = pausa({ unidadeId: null, loja: 'Rede' });
    const doBairro = pedido(20, em('12-24', '20:00'), { unidadeId: 'bairro', loja: 'Bairro' });
    const [uma] = avisos({ pausas: [daEmpresa], pedidos: [doBairro] });
    expect([uma.unidadeId, uma.titulo]).toEqual(['bairro', 'Bairro · pedidos do iFood com ele pausado']);
    const [duas] = avisos({ pausas: [daEmpresa], pedidos: [doBairro, pedido(12, em('12-24', '19:51'))] });
    expect([duas.unidadeId, duas.titulo, duas.dados?.pedidos]).toEqual([null, 'Rede · pedidos do iFood com ele pausado', 2]);
    // Com a pausa da loja também: cada pedido conta uma vez, na da loja dele.
    const as2 = avisos({ pausas: [daEmpresa, pausa()].map((x, i) => ({ ...x, id: `p${i}` })), pedidos: [doBairro, pedido(12, em('12-24', '19:51'))] });
    expect(as2.map((s) => [s.chave.split(':')[2], s.unidadeId, s.dados?.pedidos])).toEqual([
      ['p1', 'centro', 1],
      ['p0', 'bairro', 1],
    ]);
  });

  it('outra loja e outra empresa não se misturam', () => {
    const outraLoja = pedido(20, em('12-24', '20:00'), { unidadeId: 'bairro', loja: 'Bairro' });
    const outraEmpresa = pedido(21, em('12-24', '20:00'), { tenantId: 'B' });
    const semLoja = pedido(22, em('12-24', '20:00'), { unidadeId: null, loja: 'Rede' });
    expect(avisos({ pausas: [pausa()], pedidos: [outraLoja, outraEmpresa, semLoja] })).toEqual([]);
    const daB = pausa({ id: 'pB', tenantId: 'B', loja: 'Loja B' });
    const dasDuas = avisos({ pausas: [pausa(), daB], pedidos: [pedido(12, em('12-24', '19:51')), outraEmpresa] });
    expect(dasDuas.map((s) => [s.tenantId, s.titulo, s.dados?.pedidos])).toEqual([
      ['A', 'Centro · pedidos do iFood com ele pausado', 1],
      ['B', 'Loja B · pedidos do iFood com ele pausado', 1],
    ]);
  });

  it('cita até 5 pedidos pelo número e diz quantos mais; o que entrou ontem leva a data', () => {
    const pedidos = [1, 2, 3, 4, 5, 6, 7].map((n) => pedido(10 + n, em('12-23', `22:1${n}`)));
    const [s] = avisos({ pausas: [pausa({ pausadoEm: em('12-23', '21:00') })], pedidos });
    expect(s.detalhe).toContain(
      'Entraram 7 pedidos do iFood com a pausa valendo (desde 23/12 às 21:00, até amanhã às 00:30): ' +
        '#11 · iFood 4811, #12 · iFood 4812, #13 · iFood 4813, #14 · iFood 4814, #15 · iFood 4815 e mais 2. O primeiro foi em 23/12 às 22:11.',
    );
  });

  it('fora do dia fechado a loja está trabalhando: o aviso não manda cancelar o pedido que entrou', () => {
    const [s] = avisos({ pausas: [pausa()], pedidos: [pedido(12, em('12-24', '19:51'))] });
    expect(s.detalhe).not.toMatch(/cancele|em aberto|fechada/);
    expect(s.dados?.dia).toBeNull();
  });
});

describe('ERR-1939: o pedido do aplicativo no dia fechado', () => {
  it('a Anota AI, que o Regem não pausa: os pedidos, os recusados, o que já está pago e o que segue em aberto', () => {
    const pedidos = [
      daAnotaAi(21, em('12-24', '19:51'), recusado),
      daAnotaAi(22, em('12-24', '20:10'), { pago: true }),
      daAnotaAi(23, em('12-24', '20:20'), { status: 'novo' }),
    ];
    expect(avisos({ dias: [dia()], pedidos })).toEqual([
      {
        tenantId: 'A',
        unidadeId: 'centro',
        tipo: 'canal_desconectado',
        chave: 'fechada:anotaai:centro:2026-12-24',
        titulo: 'Centro · pedidos da Anota AI com a loja fechada (Véspera de Natal)',
        detalhe:
          'Entraram 3 pedidos da Anota AI com a loja fechada por dia especial (Véspera de Natal): #21 · Anota Aí 4821, #22 · Anota Aí 4822, #23 · Anota Aí 4823. ' +
          'O primeiro foi às 19:51. Feche a loja agora no painel da Anota AI. O Regem já recusou 1 deles sozinho. ' +
          '1 já está pago: a equipe decide se atende ou se cancela e devolve o valor. 1 segue em aberto em Delivery › Painel: atenda ou cancele.',
        dados: { canal: 'anotaai', dia: '2026-12-24', pedidos: 3, recusados: 1, semResolvido: true, marco: 'no_dia' },
      },
    ]);
  });

  it('todos recusados: diz que já recusou, e não manda atender ninguém', () => {
    const [um] = avisos({ dias: [dia()], pedidos: [daAnotaAi(21, em('12-24', '19:51'), recusado)] });
    expect(um.detalhe).toMatch(/O Regem já recusou esse pedido sozinho\.$/);
    const [dois] = avisos({ dias: [dia()], pedidos: [daAnotaAi(21, em('12-24', '19:51'), recusado), daAnotaAi(22, em('12-24', '19:55'), recusado)] });
    expect(dois.detalhe).toMatch(/O Regem já recusou os 2 sozinho\.$/);
    expect(dois.dados).toMatchObject({ pedidos: 2, recusados: 2 });
  });

  it('"já recusou" só o que o aplicativo confirmou: o pendente pede para conferir, e o que ele não aceitou, para cancelar por lá', () => {
    const doIfood = (n: number, p: Partial<PedidoDoAviso> = {}) => pedido(n, em('12-24', '19:51'), { ...recusado, ...p });
    const texto = (pedidos: PedidoDoAviso[]) => avisos({ dias: [dia()], pedidos })[0].detalhe;
    const pendente = { cancelamentoPendente: true };
    const naoAceito = { cancelamentoNaoAceito: true };
    expect(texto([doIfood(12, pendente)])).toMatch(
      /Feche a loja agora no Gestor de Pedidos do iFood\. O Regem pediu o cancelamento de #12 · iFood 4812, e o iFood ainda não confirmou: confira no Gestor de Pedidos do iFood\.$/,
    );
    expect(texto([doIfood(12, naoAceito)])).toMatch(
      /O iFood não aceitou o cancelamento de #12 · iFood 4812: cancele no Gestor de Pedidos do iFood\. O caso está em Atendimento\.$/,
    );
    for (const p of [pendente, naoAceito, { ...pendente, ...naoAceito }]) expect(texto([doIfood(12, p)])).not.toContain('já recusou');
    // O que tem o caso aberto não aparece também como "ainda não confirmou".
    expect(texto([doIfood(12, { ...pendente, ...naoAceito })])).not.toContain('ainda não confirmou');
    // Os três juntos: cada um na sua frase, e a conta do "já recusou" só com o que foi confirmado.
    const [s] = avisos({ dias: [dia()], pedidos: [doIfood(12), doIfood(13, pendente), doIfood(14, naoAceito)] });
    expect(s.detalhe).toContain('O Regem já recusou 1 deles sozinho. O Regem pediu o cancelamento de #13 · iFood 4813, e');
    expect(s.detalhe).toContain('O iFood não aceitou o cancelamento de #14 · iFood 4814:');
    expect(s.dados).toMatchObject({ pedidos: 3, recusados: 3 });
    // Cada aplicativo com o lugar dele; no aviso da pausa, o mesmo texto.
    const da99 = avisos({ pausas: [pausa({ canal: 'food99' })], dias: [dia()], pedidos: [doIfood(30, { canal: '99food', ...naoAceito })] });
    expect(da99[0].detalhe).toContain('A 99 não aceitou o cancelamento de #30 · 99Food 4830: cancele no app da 99. O caso está em Atendimento.');
    expect(texto([doIfood(21, { canal: 'anotaai', ...pendente })])).toContain('e a Anota AI ainda não confirmou: confira no painel da Anota AI.');
  });

  it('o pedido que o Regem recusou com a pausa certa no aplicativo avisa na hora: ele só recusa depois de olhar lá', () => {
    const l = (p: Partial<PedidoDoAviso>) => avisos({ pausas: [pausa()], dias: [dia()], pedidos: [pedido(12, em('12-24', '20:54'), p)] });
    expect(l({})).toEqual([]);
    expect(l(recusado).map((s) => [s.chave, s.dados?.recusados])).toEqual([[DA_PAUSA, 1]]);
  });

  it('o iFood e a 99 sem pausa nenhuma no dia fechado também avisam, cada um no seu aviso', () => {
    const pedidos = [pedido(12, em('12-24', '19:51')), pedido(30, em('12-24', '19:55'), { canal: '99food' }), daAnotaAi(21, em('12-24', '20:00'))];
    expect(avisos({ dias: [dia()], pedidos }).map((s) => [s.chave, s.titulo])).toEqual([
      ['fechada:ifood:centro:2026-12-24', 'Centro · pedidos do iFood com a loja fechada (Véspera de Natal)'],
      ['fechada:99food:centro:2026-12-24', 'Centro · pedidos da 99 com a loja fechada (Véspera de Natal)'],
      ['fechada:anotaai:centro:2026-12-24', 'Centro · pedidos da Anota AI com a loja fechada (Véspera de Natal)'],
    ]);
  });

  it('a madrugada é do dia em que a abertura começou', () => {
    // 00:10 de 24/12, com a véspera aberta até 00:30: a loja está aberta.
    expect(avisos({ dias: [dia()], pedidos: [daAnotaAi(21, em('12-24', '00:10'))] }, em('12-24', '00:12'))).toEqual([]);
    // 00:10 de 26/12, com o Natal fechado: é a madrugada que o dia fechado cortou — e o aviso segue aberto nela.
    const pedidos = [daAnotaAi(21, em('12-26', '00:10'))];
    expect(chaves({ dias: [NATAL], pedidos }, em('12-26', '00:12'))).toEqual(['fechada:anotaai:centro:2026-12-25']);
    // Passada a madrugada, o dia fechado acabou: o aviso fecha.
    expect(avisos({ dias: [NATAL], pedidos }, em('12-26', '00:31'))).toEqual([]);
  });

  it('o agendado decide pela hora marcada: para um dia aberto, nada; para um dia fechado, combinar com o cliente', () => {
    expect(avisos({ dias: [dia()], pedidos: [agendado(15, em('12-26', '20:00'))] })).toEqual([]);
    expect(avisos({ dias: [dia()], pedidos: [agendado(15, null)] })).toEqual([]);
    const [s, ...mais] = avisos({ dias: [NATAL], pedidos: [agendado(15, em('12-25', '20:00'))] });
    expect(mais).toEqual([]);
    expect(s.chave).toBe('fechada:ifood:centro:2026-12-25');
    expect(s.titulo).toBe('Centro · pedidos agendados do iFood para um dia fechado (Natal)');
    expect(s.detalhe).toBe(
      'Entrou 1 pedido agendado do iFood para 25/12, dia em que a loja está fechada (Natal): #15 · iFood 4815. ' +
        'Combine outro horário com o cliente ou cancele o pedido. Feche o dia 25/12 também no Gestor de Pedidos do iFood.',
    );
    // Sem o marco: ele só entra quando chega pedido no próprio dia fechado, e aí o aviso da véspera lembra UMA vez.
    expect(s.dados).toEqual({ canal: 'ifood', dia: '2026-12-25', pedidos: 1, recusados: 0, semResolvido: true });
    const noDia = avisos({ dias: [NATAL], pedidos: [agendado(15, em('12-25', '20:00')), pedido(16, em('12-25', '19:00'))] }, em('12-25', '19:05'));
    expect(noDia.map((x) => [x.chave, x.dados?.marco, x.dados?.pedidos])).toEqual([['fechada:ifood:centro:2026-12-25', 'no_dia', 2]]);
  });

  it('o agendado cancelado não pede para combinar outro horário', () => {
    const [s] = avisos({ dias: [NATAL], pedidos: [agendado(15, em('12-25', '20:00'), recusado)] });
    expect(s.detalhe).not.toContain('Combine');
    expect(s.detalhe).toContain('O Regem já recusou esse pedido sozinho.');
  });

  it('só o dia "Fechada" com os aplicativos pausados avisa', () => {
    const pedidos = [daAnotaAi(21, em('12-24', '19:51'))];
    expect(avisos({ dias: [dia({ pausarCanais: false })], pedidos })).toEqual([]);
    expect(avisos({ dias: [dia({ conjunto: 'retirada' })], pedidos })).toEqual([]);
    expect(avisos({ dias: [dia({ funcionamento: 'horario', abre: '18:00', fecha: '22:00' })], pedidos })).toEqual([]);
    expect(avisos({ dias: [dia({ unidadeId: 'bairro' })], pedidos })).toEqual([]); // o dia é de outra loja
    expect(avisos({ dias: [dia({ unidadeId: null })], pedidos })).toHaveLength(1); // o da empresa inteira vale para ela
    // O "Outro horário" marcado por cima (o alterado por último vem primeiro na lista) abre a loja.
    expect(avisos({ dias: [dia({ id: 'd9', funcionamento: 'horario', abre: '18:00', fecha: '22:00' }), dia()], pedidos })).toEqual([]);
  });

  it('a retirada com o horário dela usa o dela', () => {
    // A entrega fecha às 00:30 e a retirada às 22:00: às 23:30 de 23/12 a madrugada de 24/12 nem existe para ela.
    const daRetirada = NOITE.map((h) => ({ ...h, fecha: '22:00' }));
    const p = [daAnotaAi(21, em('12-24', '00:10'), { tipo: 'retirada' })];
    const com = (s: SemanaDoAviso) => avisos({ dias: [dia()], semanas: [s], pedidos: p }, em('12-24', '00:15')).length;
    expect(com(semana({ horarioUnico: false, horariosRetirada: daRetirada }))).toBe(1);
    expect(com(semana({ horarioUnico: true, horariosRetirada: daRetirada }))).toBe(0); // um horário só: vale o da entrega
  });

  it('a equipe que reabriu o canal naquele dia sabe dos pedidos: nenhum aviso', () => {
    const l = (x: Partial<PausaDoAviso>, p: PedidoDoAviso) => avisos({ dias: [dia()], pausas: [pausa(x)], pedidos: [p] });
    const doIfood = pedido(12, em('12-24', '19:51'));
    expect(l({ ate: null }, doIfood)).toEqual([]); // a pausa tirada à mão
    expect(l({ externoErro: PAUSA_SAIU_DO_IFOOD }, doIfood)).toEqual([]); // reaberta no Gestor de Pedidos
    // Da Anota AI o Regem não vê a pausa: quem reabriu o iFood ou a 99 está na loja.
    expect(l({ ate: null }, daAnotaAi(21, em('12-24', '19:51')))).toEqual([]);
    expect(l({ ate: null, canal: 'food99' }, daAnotaAi(21, em('12-24', '19:51')))).toEqual([]);
    // … mas reabrir a 99 não diz nada do iFood, e a pausa tirada em outro dia, nem a de outra loja, também não.
    expect(l({ ate: null, canal: 'food99' }, doIfood)).toHaveLength(1);
    expect(l({ ate: null, pausadoEm: em('12-23', '21:00') }, doIfood)).toHaveLength(1);
    expect(l({ ate: null, unidadeId: 'bairro' }, doIfood)).toHaveLength(1);
  });

  it('a equipe que reabriu e depois pausou de novo naquela noite: vale a memória, não só a linha de agora', () => {
    // Reabriu às 19:00 e pausou 30 minutos às 20:00: a linha é a da pausa curta, que já acabou, e o pedido entrou às 20:45.
    const curta = pausa({ pausadoEm: em('12-24', '20:00'), ate: em('12-24', '20:30'), externoSituacao: 'reaberta' });
    const com = (reaberturas: Reabertura[], p = pedido(12, em('12-24', '20:45'))) => avisos({ pausas: [curta], dias: [dia()], pedidos: [p], reaberturas }).length;
    expect(com([])).toBe(1);
    expect(com([reabriu('ifood', em('12-24', '19:00'))])).toBe(0);
    expect(com([reabriu('ifood', em('12-24', '19:00'), { unidadeId: null })])).toBe(0); // a da empresa inteira vale para a loja
    // A Anota AI, pela do iFood ou pela da 99; o iFood, só pela dele.
    const daAnota = daAnotaAi(21, em('12-24', '20:45'));
    for (const canal of ['ifood', 'food99']) expect(com([reabriu(canal, em('12-24', '19:00'))], daAnota)).toBe(0);
    expect(com([reabriu('food99', em('12-24', '19:00'))])).toBe(1);
    // De outra loja, de outra empresa ou de outro dia, não.
    expect(com([reabriu('ifood', em('12-24', '19:00'), { unidadeId: 'bairro' }), reabriu('ifood', em('12-24', '19:00'), { tenantId: 'B' })])).toBe(1);
    expect(com([reabriu('ifood', em('12-23', '21:00')), reabriu('ifood', em('12-24', '00:10'))])).toBe(1); // 00:10 de 24/12 ainda é a noite de 23
    // A madrugada depois do dia fechado ainda é ele.
    const [cedo, tarde] = [em('12-25', '00:05'), em('12-25', '00:12')];
    expect(avisos({ dias: [dia()], pedidos: [pedido(12, tarde)], reaberturas: [] }, em('12-25', '00:20'))).toHaveLength(1);
    expect(avisos({ dias: [dia()], pedidos: [pedido(12, tarde)], reaberturas: [reabriu('ifood', cedo)] }, em('12-25', '00:20'))).toEqual([]);
  });

  it('a pausa de novo que não pegou, num dia que a equipe já reabriu: avisa da pausa, sem dizer que a loja está fechada', () => {
    const l = {
      pausas: [pausa({ pausadoEm: em('12-24', '20:00'), ate: em('12-24', '21:00'), externoErro: COM_OUTRA_HORA })],
      dias: [dia()],
      pedidos: [pedido(12, em('12-24', '20:10'))],
    };
    expect(avisos(l)[0]).toMatchObject({ dados: { dia: '2026-12-24' }, detalhe: expect.stringContaining('marcada como fechada') });
    const [s, ...mais] = avisos({ ...l, reaberturas: [reabriu('ifood', em('12-24', '19:00'))] });
    expect(mais).toEqual([]);
    expect([s.dados?.dia, s.dados?.pedidos]).toEqual([null, 1]);
    expect(s.detalhe).not.toMatch(/marcada como fechada|cancele/);
  });

  it('o agendado feito com a pausa valendo é dela: quando ela acaba, não vira outro aviso', () => {
    const feito = (as: string, para: string, p: Partial<PedidoDoAviso> = {}) => pedido(12, em('12-24', as), { agendado: true, agendadoPara: em('12-24', para), ...p });
    const l = (p: Partial<PausaDoAviso>, x: PedidoDoAviso, faixas: [string, string][]) => ({ pausas: [pausa(p)], dias: [dia()], semanas: [semana({ horarios: todoDia(...faixas) })], pedidos: [x] });
    const ACABOU = { externoSituacao: 'reaberta', externoErro: null };
    // A loja até as 00:30: um aviso às 18:38, e às 00:30 nenhum outro (o pedido já cancelado pela equipe).
    const noite = { pausadoEm: em('12-24', '17:00') };
    expect(chaves(l(noite, feito('18:30', '20:00'), [['18:00', '00:30']]), em('12-24', '18:38'))).toEqual([`pausa:ifood:p1:${noite.pausadoEm.getTime()}`]);
    expect(avisos(l({ ...noite, ...ACABOU }, feito('18:30', '20:00', { status: 'cancelado' }), [['18:00', '00:30']]), em('12-25', '00:30'))).toEqual([]);
    // A que fecha às 23:00: nada até a meia-noite — nem o agendado que a equipe reabriu para atender, e já entregou.
    const ate23 = { ...noite, ate: em('12-24', '23:00') };
    const entregue = feito('19:30', '21:00', { status: 'entregue' });
    expect(avisos(l({ ...ate23, externoErro: PAUSA_SAIU_DO_IFOOD }, entregue, [['18:00', '23:00']]), em('12-24', '22:59'))).toEqual([]);
    for (const h of ['23:01', '23:59']) expect(avisos(l({ ...ate23, ...ACABOU }, entregue, [['18:00', '23:00']]), em('12-24', h))).toEqual([]);
    // Almoço e jantar: o das 12:30, que a pausa do almoço contou, não volta às 15:01.
    const almoco = { pausadoEm: em('12-24', '10:00'), ate: em('12-24', '15:00') };
    const DUAS: [string, string][] = [['11:00', '15:00'], ['18:00', '23:00']];
    expect(avisos(l(almoco, feito('11:10', '12:30'), DUAS), em('12-24', '11:18'))).toHaveLength(1);
    expect(avisos(l({ ...almoco, ...ACABOU }, feito('11:10', '12:30'), DUAS), em('12-24', '15:01'))).toEqual([]);
    // O feito antes da pausa, ou no comecinho dela, ninguém contou: segue no aviso do dia.
    for (const as of ['16:00', '17:01']) expect(chaves(l(noite, feito(as, '20:00'), [['18:00', '00:30']]), em('12-24', '18:38'))).toEqual(['fechada:ifood:centro:2026-12-24']);
  });

  it('o pedido de antes de o dia ser marcado como fechado entrou com a loja aberta', () => {
    const marcadoEm = em('12-24', '20:15');
    expect(avisos({ dias: [dia({ marcadoEm })], pedidos: [daAnotaAi(21, em('12-24', '19:51'))] })).toEqual([]);
    expect(avisos({ dias: [dia({ marcadoEm })], pedidos: [daAnotaAi(21, em('12-24', '19:51')), daAnotaAi(22, em('12-24', '20:20'))] })[0].dados?.pedidos).toBe(1);
    // O agendado é do dia pela hora marcada: tem de ser combinado, não importa quando foi feito.
    expect(avisos({ dias: [dia({ marcadoEm })], pedidos: [agendado(15, em('12-24', '21:00'))] })).toHaveLength(1);
  });

  it('com o aviso da pausa, o do dia não se repete: aquele cita o dia e os agendados para ele', () => {
    const l = {
      pausas: [pausa()],
      dias: [dia(), NATAL],
      pedidos: [pedido(12, em('12-24', '19:51')), agendado(15, em('12-24', '21:00')), agendado(16, em('12-25', '20:00')), daAnotaAi(21, em('12-24', '20:00'))],
    };
    const todos = avisos(l);
    expect(todos.map((s) => s.chave)).toEqual([DA_PAUSA, 'fechada:ifood:centro:2026-12-25', 'fechada:anotaai:centro:2026-12-24']);
    expect(todos[0].detalhe).toContain('A loja está marcada como fechada hoje (Véspera de Natal). Há mais 1 agendado para este dia: #15 · iFood 4815. 2 seguem em aberto');
    expect(todos[0].dados).toMatchObject({ pedidos: 1, dia: '2026-12-24' });
  });

  it('o pedido de antes da pausa, e o do primeiro minuto dela, não viram aviso do dia', () => {
    for (const h of ['17:30', '18:01']) expect(avisos({ pausas: [pausa()], dias: [dia()], pedidos: [pedido(12, em('12-24', h))] })).toEqual([]);
  });

  it('a pausa que acabou no meio do dia fechado: o que ela já contou não avisa de novo; o que entrou depois, sim', () => {
    const acabou = pausa({ canal: 'food99', ate: em('12-24', '19:30') });
    const da99 = (n: number, hhmm: string) => pedido(n, em('12-24', hhmm), { canal: '99food' });
    expect(avisos({ pausas: [acabou], dias: [dia()], pedidos: [da99(30, '19:10')] })).toEqual([]);
    const [s, ...mais] = avisos({ pausas: [acabou], dias: [dia()], pedidos: [da99(30, '19:10'), da99(31, '20:00')] });
    expect(mais).toEqual([]);
    expect([s.chave, s.dados?.pedidos]).toEqual(['fechada:99food:centro:2026-12-24', 1]);
  });

  it('o título e a chave não mudam com mais pedidos (a volta não abre outro aviso)', () => {
    const [um] = avisos({ dias: [dia()], pedidos: [daAnotaAi(21, em('12-24', '19:51'))] });
    const [tres] = avisos({ dias: [dia()], pedidos: [21, 22, 23].map((n) => daAnotaAi(n, em('12-24', '19:51'))) });
    expect([tres.chave, tres.titulo]).toEqual([um.chave, um.titulo]);
    expect(um.titulo).not.toMatch(/\d/);
  });

  it('nenhum aviso manda reabrir e fechar a mesma loja: o que a rotina deixa escrito na pausa combina com o que ele pede', () => {
    const deForaCurta =
      'O iFood já tem uma pausa feita fora do Regem até 20:30 e não aceita outra por cima. No Gestor de Pedidos do iFood, deixe uma pausa que cubra o tempo todo ou feche a loja.';
    const naLinha: Partial<PausaDoAviso>[] = [
      { externoErro: null },
      { externoErro: COM_OUTRA_HORA },
      { externoErro: PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD },
      { externoSituacao: 'erro', externoErro: deForaCurta },
      { externoSituacao: 'erro', externoErro: null },
      { canal: 'food99', externoSituacao: 'erro', externoErro: VINCULO_DA_99_MUDOU_NA_PAUSA },
      ...[true, null].flatMap((aberta) => [
        { externoSituacao: null, externoErro: textoSemConfirmacao('ifood', { aberta }) },
        { canal: 'food99' as const, externoSituacao: null, externoErro: textoSemConfirmacao('food99', { codigo: 10102, aberta }) },
      ]),
    ];
    for (const p of naLinha)
      for (const dias of [[], [dia()]]) {
        const [s, ...mais] = avisos({ pausas: [pausa(p)], dias, pedidos: [pedido(12, em('12-24', '19:51'), { canal: p.canal === 'food99' ? '99food' : 'ifood' })] });
        expect(mais).toEqual([]);
        expect(s.detalhe).toMatch(/feche a loja/i);
        expect(s.detalhe).not.toMatch(/reabra/i);
      }
  });

  it('nenhum texto leva nome, telefone ou valor: só o número do pedido', () => {
    const cru = { ...pedido(12, em('12-24', '19:51')), cliente: 'Fulana de Teste', telefone: '21900000000', total: '123.45' } as PedidoDoAviso;
    const [s] = avisos({ pausas: [pausa()], pedidos: [cru] });
    expect(JSON.stringify(s)).not.toMatch(/Fulana|21900000000|123/);
  });
});

describe('ERR-1939: de quem ler os pedidos', () => {
  it('sem pausa valendo nem dia fechado, de ninguém', () => {
    expect(alvosDosPedidos([], [], AGORA)).toEqual([]);
    expect(alvosDosPedidos([pausa({ ate: null }), pausa({ ate: em('12-24', '20:00') }), pausa({ externoErro: PAUSA_SAIU_DO_IFOOD })], [], AGORA)).toEqual([]);
    // A que o aplicativo recusou por a loja já estar fechada lá: nenhum pedido dela conta.
    expect(alvosDosPedidos([pausa({ canal: 'food99', externoSituacao: 'erro', externoErro: PAUSA_COM_A_LOJA_FECHADA_NA_99 })], [], AGORA)).toEqual([]);
    const dias = [dia({ pausarCanais: false }), dia({ conjunto: 'retirada' }), dia({ funcionamento: 'normal' }), dia({ data: '2026-12-23' })];
    expect(alvosDosPedidos([], dias, AGORA)).toEqual([]);
  });

  it('a pausa: desde o começo dela, só da loja; o dia de hoje: desde as 00:00, com os agendados', () => {
    expect(alvosDosPedidos([pausa()], [], AGORA)).toEqual([{ tenantId: 'A', desde: em('12-24', '18:00'), agendados: false, lojas: ['centro'] }]);
    expect(alvosDosPedidos([], [dia()], AGORA)).toEqual([{ tenantId: 'A', desde: em('12-24', '00:00'), agendados: true, lojas: ['centro'] }]);
    // Juntos, uma leitura só: desde o mais cedo, das lojas dos dois; o da empresa inteira olha todas.
    expect(alvosDosPedidos([pausa({ unidadeId: 'bairro' })], [dia()], AGORA)).toEqual([{ tenantId: 'A', desde: em('12-24', '00:00'), agendados: true, lojas: ['bairro', 'centro'] }]);
    expect(alvosDosPedidos([pausa({ unidadeId: null })], [dia()], AGORA)[0].lojas).toBeNull();
    expect(alvosDosPedidos([pausa()], [dia({ unidadeId: null })], AGORA)[0].lojas).toBeNull();
  });

  it('o dia que ainda vem: só os agendados', () => {
    expect(alvosDosPedidos([], [NATAL], AGORA)).toEqual([{ tenantId: 'A', desde: null, agendados: true, lojas: ['centro'] }]);
  });

  it('o dia de ontem ainda conta na madrugada dele, e o período pelo dia que cobre agora', () => {
    expect(alvosDosPedidos([], [dia()], em('12-25', '00:10'))[0].desde).toEqual(em('12-24', '00:00'));
    expect(alvosDosPedidos([], [dia()], em('12-25', '14:00'))).toEqual([]);
    const ferias = dia({ data: '2026-12-20', dataFim: '2026-12-28', nome: 'Férias' });
    expect(alvosDosPedidos([], [ferias], AGORA)[0].desde).toEqual(em('12-24', '00:00'));
  });

  it('de quem ler as reaberturas: só das empresas com um dia fechado valendo agora', () => {
    const da = (tenantId: string, p: Partial<DiaEspecialDoAviso> = {}) => dia({ tenantId, ...p });
    expect(empresasNoDiaFechado([], AGORA)).toEqual([]);
    expect(empresasNoDiaFechado([da('A'), da('A', { unidadeId: 'bairro' }), da('B')], AGORA)).toEqual(['A', 'B']);
    expect(empresasNoDiaFechado([da('A', { data: '2026-12-25' }), da('B', { pausarCanais: false }), da('C', { conjunto: 'retirada' }), da('D', { funcionamento: 'normal' })], AGORA)).toEqual([]);
    // A madrugada (e a manhã) seguinte ainda olha o dia de ontem.
    expect([em('12-25', '00:10'), em('12-25', '11:59'), em('12-25', '12:00')].map((d) => empresasNoDiaFechado([da('A')], d))).toEqual([['A'], ['A'], []]);
  });

  it('cada empresa com o seu alvo', () => {
    const daB = pausa({ tenantId: 'B', unidadeId: 'b1', pausadoEm: em('12-24', '19:00') });
    expect(alvosDosPedidos([pausa(), daB], [], AGORA).map((a) => [a.tenantId, a.lojas])).toEqual([
      ['A', ['centro']],
      ['B', ['b1']],
    ]);
  });
});
