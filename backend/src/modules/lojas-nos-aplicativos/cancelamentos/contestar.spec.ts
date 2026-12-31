import { REGRA_DA_CONTESTACAO } from '../../../common/contestar-no-aplicativo';
import { emOrdem, motivoDe, motivoEscrito, oQueALojaDisse, pedeAlguem, prazoDe, provaDe, situacaoDe, somaDe, textoPara, type Fatos, type Marca, type MotivoDito } from './contestar';

// Os dez cancelamentos do protótipo, no relógio dele: 11/01/2027, 11:10. O `agora` é passado a tudo: a prova vale em qualquer dia do ano.
const AGORA = new Date('2027-01-11T11:10:00-03:00');
const em = (dia: string, hora: string) => new Date(`2027-01-${dia}T${hora}:00-03:00`).toISOString();

const MARCA: Marca = { versao: 1, motivoDito: null, largadoEm: null, contestadoEm: null, protocolo: null, resposta: null, respostaMotivo: null, respondidoEm: null, voltouEm: null, centavos: null };
const dito = (motivoDito: MotivoDito): Marca => ({ ...MARCA, motivoDito });

const pedido = (numero: string, dia: string, entrou: string, cancelou: string, centavos: number, mais: Partial<Fatos> = {}): Fatos => ({
  pedidoId: `pedido-${numero}`, numero, canal: 'ifood', lojaId: 'norte', loja: 'Loja Norte', fuso: 'America/Sao_Paulo', centavos, entrouEm: em(dia, entrou), aceitoEm: em(dia, entrou), prontoEm: null, saiuEm: null,
  levou: null, entregueEm: null, comCodigo: false, canceladoEm: em(dia, cancelou), quemCancelou: 'aplicativo', aLojaDisse: null, disputa: null, chegandoEm: null, chat: null, gemeo: null, atendeu: null, marca: null, ...mais,
});

const recusou = (dia: string, pediu: string, disseNao: string): Fatos['disputa'] => ({ pediuEm: em(dia, pediu), fim: 'recusou', recusouEm: em(dia, disseNao) });
const CASOS: Record<string, Fatos> = {
  4755: pedido('4755', '05', '18:32', '19:20', 11890, { prontoEm: em('05', '18:58'), saiuEm: em('05', '19:06'), levou: 'loja', disputa: recusou('05', '19:12', '19:16') }),
  2207: pedido('2207', '09', '12:20', '13:10', 5800, { canal: '99food', prontoEm: em('09', '12:41'), saiuEm: em('09', '12:47'), levou: 'loja', entregueEm: em('09', '12:58'), comCodigo: true }),
  4790: pedido('4790', '07', '12:10', '12:55', 6480, {
    prontoEm: em('07', '12:29'), saiuEm: em('07', '12:29'), levou: 'loja', quemCancelou: 'loja', aLojaDisse: 'cliente', chegandoEm: em('07', '12:38'), chat: { quantas: 3, de: em('07', '12:39'), ate: em('07', '12:50') },
  }),
  4821: pedido('4821', '08', '19:58', '20:42', 8640, { prontoEm: em('08', '20:31'), atendeu: { quantos: 14, de: em('08', '20:00'), ate: em('08', '21:00') }, marca: dito('logistica') }),
  4833: pedido('4833', '09', '20:52', '21:05', 4730, {
    prontoEm: em('09', '21:01'), quemCancelou: 'loja', aLojaDisse: 'dobro', gemeo: { numero: '4832', entrouEm: em('09', '20:51'), prontoEm: em('09', '21:02'), entregueEm: em('09', '21:20') },
  }),
  4801: pedido('4801', '08', '11:40', '12:20', 7190, { quemCancelou: 'loja', aLojaDisse: 'cliente', marca: { ...MARCA, contestadoEm: '2027-01-09', centavos: 7190 } }),
  4702: pedido('4702', '02', '19:30', '20:15', 9420, { disputa: recusou('02', '20:05', '20:09'), marca: { ...MARCA, contestadoEm: '2027-01-04', resposta: 'aceitou', respondidoEm: em('06', '10:00'), voltouEm: '2027-01-08', centavos: 9420 } }),
  4840: pedido('4840', '10', '19:30', '20:10', 3990, { marca: dito('automatico') }),
  4812: pedido('4812', '08', '12:50', '13:30', 5200, { disputa: { pediuEm: em('08', '13:20'), fim: 'aceitou', recusouEm: null } }),
  4770: pedido('4770', '06', '18:54', '19:02', 7150, { aceitoEm: null }),
};
const todos = Object.values(CASOS);
const na = (f: Fatos, m: Partial<Marca>): Fatos => ({ ...f, marca: { ...(f.marca ?? MARCA), ...m } });

describe('os dez cancelamentos do protótipo', () => {
  it.each([
    ['4755', 'recusou', 'da', 'A loja recusou o acordo'],
    ['2207', 'naorecebeu', 'da', 'O cliente disse que não recebeu'],
    ['4790', 'cliente', 'da', 'O cliente não foi achado'],
    ['4821', 'logistica', 'da', 'O entregador do iFood disse que a loja estava fechada'],
    ['4833', 'dobro', 'da', 'O mesmo pedido entrou duas vezes'],
    ['4801', 'cliente', 'analise', 'O cliente não foi achado'],
    ['4702', 'recusou', 'voltou', 'A loja recusou o acordo'],
    ['4840', 'automatico', 'nao', 'O iFood já devolveu'],
    ['4812', 'aceitou', 'nao', 'A loja aceitou o acordo'],
    ['4770', 'atraso', 'nao', 'A loja não confirmou a tempo'],
  ])('o %s: %s, %s', (n, motivo, situacao, nome) => {
    expect(motivoDe(CASOS[n])).toBe(motivo);
    expect(situacaoDe(CASOS[n], AGORA)).toBe(situacao);
    expect(motivoEscrito(CASOS[n], motivoDe(CASOS[n]))[0]).toBe(nome);
  });

  it('a ordem: o que vence antes vem antes, no mesmo dia o de maior valor, e o que não dá fica por último', () => {
    expect(emOrdem(todos, AGORA).map((f) => f.numero)).toEqual(['4755', '2207', '4790', '4821', '4833', '4801', '4702', '4770', '4812', '4840']);
    expect(emOrdem([...todos].reverse(), AGORA).map((f) => f.numero)).toEqual(emOrdem(todos, AGORA).map((f) => f.numero));
  });

  it('o que pede alguém: cinco pedidos, R$ 375,40', () => {
    const abertos = todos.filter((f) => pedeAlguem(f, AGORA));
    expect(abertos.map((f) => f.numero).sort()).toEqual(['2207', '4755', '4790', '4821', '4833']);
    expect(abertos.reduce((s, f) => s + f.centavos, 0)).toBe(11890 + 5800 + 6480 + 8640 + 4730);
  });

  it('a prova é cada passo com a hora, na ordem em que aconteceu', () => {
    expect(provaDe(CASOS[4755])).toEqual([['18:32', 'O pedido entrou'], ['18:58', 'Ficou pronto'], ['19:06', 'Saiu com o entregador da loja'], ['19:12', 'O cliente pediu para cancelar'], ['19:16', 'A loja recusou o acordo'], ['19:20', 'O iFood cancelou']]);
    expect(provaDe(CASOS[2207])).toEqual([['12:20', 'O pedido entrou'], ['12:41', 'Ficou pronto'], ['12:47', 'Saiu com o entregador da loja'], ['12:58', 'Entregue. O cliente deu o código'], ['13:10', 'A 99 cancelou']]);
    expect(provaDe(CASOS[4790])).toEqual([
      ['12:10', 'O pedido entrou'], ['12:29', 'Ficou pronto e saiu'], ['12:38', 'Avisamos no chat do iFood que o entregador estava chegando'], ['12:39', 'Primeira mensagem no chat do iFood'], ['12:50', 'Terceira mensagem, sem resposta'],
      ['12:55', 'A loja cancelou: o cliente não atende'],
    ]);
    expect(provaDe(CASOS[4821])).toEqual([['19:58', 'O pedido entrou'], ['20:31', 'Ficou pronto'], ['20:42', 'O iFood cancelou: loja fechada'], ['20:00 a 21:00', 'A loja atendeu 14 pedidos']]);
    expect(provaDe(CASOS[4833])).toEqual([['20:51', 'O pedido 4832 entrou'], ['20:52', 'O 4833 entrou: mesmos itens, mesmo cliente'], ['21:02', 'Os dois ficaram prontos'], ['21:05', 'A loja cancelou o segundo'], ['21:20', 'O 4832 foi entregue']]);
  });

  it('o texto conta o que aconteceu, e o valor só sai para o presidente', () => {
    expect(textoPara(CASOS[4755], true)).toBe(
      'Pedido 4755, de 05/01/2027.\n\nO pedido ficou pronto às 18:58 e saiu para a entrega às 19:06. O cliente pediu o cancelamento às 19:12, com o pedido já na rua. Por isso a loja recusou o acordo.\n\nPedimos o reembolso de R$ 118,90.',
    );
    expect(textoPara(CASOS[4755], false)).toMatch(/Pedimos o reembolso do pedido\.$/);
    for (const f of todos) expect(textoPara(f, false)).not.toMatch(/R\$|\d,\d\d/);
    const miolo = (n: number) => textoPara(CASOS[n], true).split('\n\n')[1];
    expect(miolo(2207)).toBe('O pedido foi entregue às 12:58, com o código que o cliente informou ao entregador. O cancelamento veio às 13:10, depois da entrega.');
    expect(miolo(4790)).toBe(
      'O pedido saiu para a entrega às 12:29. Às 12:38, avisamos pelo chat do iFood que o entregador estava chegando. Mandamos três mensagens pelo chat do iFood, entre 12:39 e 12:50, sem resposta. O pedido foi cancelado às 12:55.',
    );
    expect(miolo(4821)).toBe('O pedido ficou pronto às 20:31, e a loja estava aberta: entre 20:00 e 21:00 ela atendeu 14 pedidos. O cancelamento diz que a loja estava fechada.');
    expect(miolo(4833)).toBe('O pedido 4833 entrou às 20:52, um minuto depois do 4832, com os mesmos itens e o mesmo cliente. Os dois já estavam prontos quando vimos que era repetido. O 4832 foi entregue às 21:20.');
  });
});

describe('o prazo de cada aplicativo', () => {
  it('no iFood, 7 dias; na 99, 72 horas; um minuto depois já não dá', () => {
    expect(prazoDe(CASOS[4755]).toISOString()).toBe(em('12', '19:20'));
    expect(prazoDe(CASOS[2207]).toISOString()).toBe(em('12', '13:10'));
    for (const n of [4755, 2207]) {
      const fim = prazoDe(CASOS[n]).getTime();
      expect(situacaoDe(CASOS[n], new Date(fim))).toBe('da');
      expect(situacaoDe(CASOS[n], new Date(fim + 60_000))).toBe('nao');
    }
  });

  it('o prazo não corre para quem já contestou', () => {
    expect(situacaoDe(CASOS[4801], new Date('2027-03-01T12:00:00-03:00'))).toBe('analise');
  });

  it('cada regra tem a fonte e o dia em que foi lida', () => {
    for (const r of Object.values(REGRA_DA_CONTESTACAO)) {
      expect(r.fonte).toMatch(/^https:\/\//);
      expect(r.lidaEm).toMatch(/^\d{4}-\d\d-\d\d$/);
    }
  });
});

describe('o motivo sai do que está gravado', () => {
  const semNada = pedido('5000', '10', '19:00', '19:30', 4000);

  it('sem disputa e sem entrega, o Regem não inventa: a pessoa olha no aplicativo e conta', () => {
    expect(motivoDe(semNada)).toBe('naosei');
    expect(situacaoDe(semNada, AGORA)).toBe('ver');
    expect(pedeAlguem(semNada, AGORA)).toBe(false);
    expect(motivoEscrito(semNada, 'naosei')).toEqual(['O iFood não disse o motivo', 'O aviso do iFood não conta por que o pedido foi cancelado. Olhe lá e me diga.']);
    expect(textoPara(semNada, false).split('\n\n')[1]).toBe('O pedido entrou às 19:00. O cancelamento veio às 19:30.');
  });

  it.each<[MotivoDito, string]>([['logistica', 'da'], ['naorecebeu', 'da'], ['cliente', 'da'], ['automatico', 'nao'], ['cinza', 'nao']])('ela leu "%s": %s', (m, situacao) => {
    const f = na(semNada, { motivoDito: m });
    expect(motivoDe(f)).toBe(m);
    expect(situacaoDe(f, AGORA)).toBe(situacao);
  });

  it('o acordo aceito, o acordo sem resposta e o pedido que a loja não confirmou vencem o que a pessoa disse', () => {
    expect(motivoDe(na(CASOS[4812], { motivoDito: 'logistica' }))).toBe('aceitou');
    expect(motivoDe(na(CASOS[4770], { motivoDito: 'logistica' }))).toBe('atraso');
    const calou = na({ ...semNada, disputa: { pediuEm: em('10', '19:20'), fim: 'sem_resposta', recusouEm: null } }, { motivoDito: 'naorecebeu' });
    expect([motivoDe(calou), situacaoDe(calou, AGORA)]).toEqual(['semresposta', 'nao']);
  });

  it('o pedido que andou foi confirmado, mesmo sem a hora do aceite', () => {
    expect(motivoDe({ ...CASOS[4770], prontoEm: em('06', '19:00') })).toBe('naosei');
  });

  it('a contraproposta que o cliente não quis não é acordo aceito nem recusado', () => {
    expect(motivoDe({ ...semNada, disputa: { pediuEm: em('10', '19:20'), fim: 'outro', recusouEm: null } })).toBe('naosei');
  });

  it('o que ela deixou para lá sai do que pede alguém e continua na lista', () => {
    const f = na(CASOS[4755], { largadoEm: AGORA.toISOString() });
    expect([situacaoDe(f, AGORA), pedeAlguem(f, AGORA)]).toEqual(['da', false]);
  });

  it('o aplicativo não aceitou: não dá mais, e a conta dos 90 dias guarda', () => {
    expect(situacaoDe(na(CASOS[4801], { resposta: 'nao_aceitou' }), AGORA)).toBe('nao');
    expect(situacaoDe(na(CASOS[4801], { resposta: 'aceitou' }), AGORA)).toBe('analise');
  });
});

describe('a prova não diz o que o Regem não gravou', () => {
  it('sem o código, a entrega é só a hora', () => {
    const f = { ...CASOS[2207], comCodigo: false };
    expect(provaDe(f)[3]).toEqual(['12:58', 'Entregue']);
    expect(textoPara(f, false)).not.toMatch(/código/);
    expect(motivoEscrito(f, 'naorecebeu')[1]).toBe('O Regem gravou a hora da entrega.');
    expect(motivoEscrito(CASOS[2207], 'naorecebeu')[1]).toBe('O cliente deu o código da entrega ao entregador.');
  });

  it('sem mensagem no chat, o texto não fala de mensagem; com uma só, diz uma', () => {
    const f = { ...CASOS[4790], chat: null, chegandoEm: null };
    expect(textoPara(f, false).split('\n\n')[1]).toBe('O pedido saiu para a entrega às 12:29. O pedido foi cancelado às 12:55.');
    const uma = { ...f, chat: { quantas: 1, de: em('07', '12:39'), ate: em('07', '12:39') } };
    expect(textoPara(uma, false)).toMatch(/Mandamos uma mensagem pelo chat do iFood, às 12:39, sem resposta\./);
    expect(provaDe(uma).map((p) => p[1])).toContain('Mensagem no chat do iFood, sem resposta');
  });

  it('sem outro pedido naquela hora, o texto não diz que a loja estava aberta', () => {
    const f = { ...CASOS[4821], atendeu: { quantos: 0, de: em('08', '20:00'), ate: em('08', '21:00') } };
    expect(textoPara(f, false).split('\n\n')[1]).toBe('O pedido ficou pronto às 20:31. O cancelamento diz que a loja estava fechada.');
    expect(provaDe(f).some((p) => /atendeu/.test(p[1]))).toBe(false);
  });

  it('o pedido entregue antes do pedido de cancelamento sai assim, e não "na rua"', () => {
    const f = { ...CASOS[4755], entregueEm: em('05', '19:10') };
    expect(textoPara(f, false)).toMatch(/O pedido foi entregue às 19:10\. O cliente pediu o cancelamento às 19:12, com o pedido já entregue\. Por isso a loja recusou o acordo\./);
  });

  it('o cancelamento pedido antes de ficar pronto não diz "por isso"', () => {
    const f = { ...CASOS[4755], prontoEm: null, saiuEm: null, levou: null };
    expect(textoPara(f, false).split('\n\n')[1]).toBe('O cliente pediu o cancelamento às 19:12. A loja recusou o acordo.');
  });

  it('a loja cancelou o primeiro dos dois: a prova e o texto dizem isso', () => {
    const f = { ...CASOS[4833], gemeo: { numero: '4834', entrouEm: em('09', '20:54'), prontoEm: null, entregueEm: em('09', '21:20') } };
    expect(provaDe(f)).toEqual([
      ['20:52', 'O pedido 4833 entrou'], ['20:54', 'O 4834 entrou: mesmos itens, mesmo cliente'], ['21:01', 'Ficou pronto'], ['21:05', 'A loja cancelou o primeiro'], ['21:20', 'O 4834 foi entregue'],
    ]);
    expect(textoPara(f, false).split('\n\n')[1]).toBe('O pedido 4833 entrou às 20:52, dois minutos antes do 4834, com os mesmos itens e o mesmo cliente. O 4834 foi entregue às 21:20.');
  });

  it('a hora é a do relógio da loja', () => {
    const f = { ...CASOS[4755], fuso: 'America/Manaus' };
    expect(provaDe(f)[0]).toEqual(['17:32', 'O pedido entrou']);
    expect(provaDe({ ...f, fuso: 'Lugar/Nenhum' })[0]).toEqual(['18:32', 'O pedido entrou']);
  });
});

describe('a soma dos 90 dias', () => {
  const m = (contestadoEm: string, mais: Partial<Marca> = {}): Marca => ({ ...MARCA, contestadoEm, centavos: 1000, ...mais });
  it('conta o que foi contestado desde o dia, e soma só o dinheiro que voltou', () => {
    expect(
      somaDe([
        m('2026-10-13'), m('2026-10-12'), m('2027-01-09'), m('2026-12-01', { resposta: 'nao_aceitou' }), m('2026-12-02', { resposta: 'aceitou' }),
        m('2027-01-04', { resposta: 'aceitou', voltouEm: '2027-01-08', centavos: 9420 }), m('2027-01-05', { voltouEm: '2027-01-08', centavos: 580 }), MARCA,
      ], '2026-10-13'),
    ).toEqual({ contestou: 6, aceitou: 3, naoAceitou: 1, analise: 2, voltouCentavos: 10_000 });
  });
});

describe('o que a loja escreveu ao cancelar', () => {
  it.each([
    'Cliente não atende', 'cliente nao atendeu o telefone', 'O cliente não respondeu (autorizado por Fulano de Tal)', 'Endereço não encontrado', 'endereço informado não existe', 'Não encontramos o cliente', 'não localizamos o endereço',
    'Ninguém atendeu no endereço', 'motoboy no local e ninguém aparece', 'sem resposta do cliente', 'cliente não foi localizado',
  ])('"%s" é o cliente que não foi achado', (t) => expect(oQueALojaDisse(t)).toBe('cliente'));

  it.each(['Pedido duplicado', 'pedido em duplicidade', 'O pedido veio repetido', 'cliente fez o mesmo pedido de novo', 'entrou duas vezes', 'Pedido veio em dobro (autorizado por Fulano de Tal)'])('"%s" é o pedido repetido', (t) => expect(oQueALojaDisse(t)).toBe('dobro'));

  it.each([
    '', null, 'autorizado por Fulano de Tal', 'Cliente desistiu', 'cliente não quis esperar', 'cliente não quer mais', 'faltou o refrigerante', 'motoboy não atende', 'o entregador não respondeu', 'a loja não atende esse bairro',
    'não atendemos essa região', 'não temos entregador', 'cliente pediu para trocar o endereço', 'loja fechada', 'endereço fora da área', 'cliente disse que a loja não atende', 'item em falta, e o cliente não aceitou a troca',
    'cliente reclamou duas vezes da demora', 'cancelado pela Ninguém Lanches',
  ])('"%s" não é nenhum dos dois', (t) => expect(oQueALojaDisse(t)).toBeNull());
});
