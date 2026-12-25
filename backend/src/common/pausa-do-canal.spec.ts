import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EstadoNaPlataforma } from '../modules/integracoes/food99/situacao-99';
import { idPausaDoCanal } from './id-deterministico';
import {
  ateDoCardapio,
  ateEstendido,
  avisoDaLinha,
  lerAjusteDaPausa,
  lerMensagemDaPausa,
  MENSAGEM_DA_PAUSA_PADRAO,
  montarMensagemDaPausa,
  pedeOAudio,
  primeiroNome,
  fraseDoMotivo,
  instanteNoFuso,
  lerMotivo,
  MOTIVOS_DA_PAUSA,
  pausaDaLinha,
  pausaVigenteDoCanal,
  rotuloDoMotivo,
  textoDaRecusa,
  voltaDaPausa,
  ateDa99,
  ateEstendidoDa99,
  descricaoNoIfood,
  ehPausaDoRegemNoIfood,
  externoDaLinha,
  pauseTimeDa99,
  ehFimDoDiaDa99,
  ehPausaDoFimDoDiaDa99,
  fechaDaAberturaDeAgora,
  fimDoDiaDa99,
  PAUSE_TIME_FIM_DO_DIA,
  recusaDa99,
  modalidadeDaLinha99,
  modalidadeDoTempo99,
  canalSeguePausado,
  causaDoProblema,
  LOJA_ABERTA_DE_NOVO_NA_99,
  PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD,
  PAUSA_COM_A_LOJA_FECHADA_NA_99,
  PAUSA_ESPERA_A_99_ABRIR,
  PAUSA_SAIU_DA_99,
  PAUSA_SAIU_DO_IFOOD,
  pausaReabertaPelaEquipe,
  pausaRecusadaComALojaFechada,
  problemaDaPausaNoCanal,
  equipeReabriuNoDia,
  reaberturaDaLinha,
  TEXTOS_DA_LOJA_REABERTA,
  textoDa99SemConfirmarMasFechada,
  textoDaPausaComOutraHora,
  textoDaPausaDeForaQueCobre,
  textoSemConfirmacao,
  VINCULO_DA_99_MUDOU_NA_PAUSA,
} from './pausa-do-canal';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A pausa dos pedidos por canal (mig 392): as regras puras que o painel, o cardápio, o pedido e o atendente leem.
// Horários de teste no fuso da loja (America/Sao_Paulo, UTC−3): 21:10 de 10/11/2026 = 00:10Z de 11/11.
const AS_21_10 = new Date('2026-11-11T00:10:00Z');

describe('pausa por canal — motivos', () => {
  it('os motivos prontos casam com os códigos oficiais da 99 (a tabela do protótipo)', () => {
    expect(Object.fromEntries(Object.entries(MOTIVOS_DA_PAUSA).map(([m, v]) => [m, v.codigo99]))).toEqual({
      pedidos: 1005, entregador: 1002, ingrediente: 1003, cozinha: 1001, energia: 1001, fechando: 1004, outro: 1006,
    });
  });

  it('o motivo pronto passa; "outro" exige o texto de até 80 letras; desconhecido é recusado', () => {
    expect(lerMotivo('pedidos', 'ignorado')).toEqual({ ok: true, motivo: 'pedidos', motivoTexto: null });
    expect(lerMotivo('outro', '  estamos   trocando o gás ')).toEqual({ ok: true, motivo: 'outro', motivoTexto: 'estamos trocando o gás' });
    expect(lerMotivo('outro', '   ')).toEqual({ ok: false, erro: 'Escreva o motivo da pausa.' });
    expect(lerMotivo('outro', 'x'.repeat(81))).toEqual({ ok: false, erro: 'O motivo tem até 80 letras.' });
    expect(lerMotivo('outro', 'x'.repeat(80))).toMatchObject({ ok: true });
    expect(lerMotivo('feriado', null)).toEqual({ ok: false, erro: 'Escolha o motivo da pausa.' });
    expect(lerMotivo(undefined, null)).toMatchObject({ ok: false });
  });

  it('a frase do cliente: a pronta com o destaque, ou o texto escrito (com maiúscula e sem asterisco solto)', () => {
    expect(fraseDoMotivo('pedidos')).toBe('Estamos com *muitos pedidos agora*');
    expect(fraseDoMotivo('ingrediente')).toBe('*Acabou um ingrediente* e estamos repondo');
    expect(fraseDoMotivo('outro', 'estamos trocando o *gás*')).toBe('*Estamos trocando o gás*');
    expect(rotuloDoMotivo('outro', 'estamos trocando o gás')).toBe('Estamos trocando o gás');
    expect(rotuloDoMotivo('energia')).toBe('Sem energia ou internet');
  });
});

describe('pausa por canal — tempo do cardápio digital', () => {
  it('15, 30 e 60 min contam do agora; outro número é recusado', () => {
    expect(ateDoCardapio({ minutos: 30 }, AS_21_10)).toEqual({ ok: true, ate: new Date('2026-11-11T00:40:00Z') });
    expect(ateDoCardapio({ minutos: '15' }, AS_21_10)).toEqual({ ok: true, ate: new Date('2026-11-11T00:25:00Z') });
    expect(ateDoCardapio({ minutos: 45 }, AS_21_10)).toMatchObject({ ok: false });
    expect(ateDoCardapio({ minutos: 720 }, AS_21_10)).toMatchObject({ ok: false });
  });

  it('"até HH:MM" é a hora do relógio da LOJA, não a do servidor', () => {
    expect(instanteNoFuso('2026-11-10', '22:30')).toEqual(new Date('2026-11-11T01:30:00Z'));
    expect(ateDoCardapio({ ate: '22:30' }, AS_21_10)).toEqual({ ok: true, ate: new Date('2026-11-11T01:30:00Z') });
  });

  it('depois da meia-noite é amanhã; mais de 12 horas, ou a hora de agora, é recusado', () => {
    const as23_50 = new Date('2026-11-11T02:50:00Z');
    expect(ateDoCardapio({ ate: '00:30' }, as23_50)).toEqual({ ok: true, ate: new Date('2026-11-11T03:30:00Z') });
    expect(ateDoCardapio({ ate: '21:00' }, AS_21_10)).toEqual({ ok: false, erro: 'Escolha um horário nas próximas 12 horas.' });
    expect(ateDoCardapio({ ate: '21:10' }, AS_21_10)).toMatchObject({ ok: false });
    expect(ateDoCardapio({ ate: '25:00' }, AS_21_10)).toEqual({ ok: false, erro: 'Escolha por quanto tempo pausar.' });
    expect(ateDoCardapio({}, AS_21_10)).toMatchObject({ ok: false });
    expect(ateDoCardapio(null, AS_21_10)).toMatchObject({ ok: false });
  });

  it('a volta diz "amanhã" quando passa da meia-noite da loja', () => {
    expect(voltaDaPausa(new Date('2026-11-11T00:40:00Z'), AS_21_10)).toEqual({ hora: '21:40', amanha: false, texto: 'às 21:40' });
    expect(voltaDaPausa(new Date('2026-11-11T03:30:00Z'), AS_21_10)).toEqual({ hora: '00:30', amanha: true, texto: 'amanhã às 00:30' });
  });
});

describe('pausa por canal — a linha e a leitura', () => {
  const linha = { canal: 'cardapio', unidade_id: null, ate: '2026-11-11T00:40:00Z', motivo: 'pedidos', motivo_texto: null,
    pausado_em: '2026-11-11T00:10:00Z', pausado_por_nome: 'Rodrigo' };

  it('vale só com o fim no futuro', () => {
    expect(pausaDaLinha(linha, AS_21_10)).toMatchObject({
      canal: 'cardapio', rotulo: 'Muitos pedidos agora', frase: 'Estamos com *muitos pedidos agora*',
      volta: { hora: '21:40' }, pausadoPorNome: 'Rodrigo', ate: '2026-11-11T00:40:00.000Z',
    });
    expect(pausaDaLinha(linha, new Date('2026-11-11T00:40:00Z'))).toBeNull();
    expect(pausaDaLinha({ ...linha, ate: null }, AS_21_10)).toBeNull();
    expect(pausaDaLinha(undefined, AS_21_10)).toBeNull();
  });

  it('a recusa do pedido diz o motivo e a volta, sem o destaque do WhatsApp', () => {
    const p = pausaDaLinha(linha, AS_21_10)!;
    expect(textoDaRecusa(p)).toBe('Pedidos pausados agora: estamos com muitos pedidos agora. Voltamos às 21:40.');
  });

  it('banco sem a 392 (servidor da loja ainda sem a atualização): sem pausa; outro erro sobe', async () => {
    const semTabela = { execute: async () => { throw Object.assign(new Error('relation "pausa_canal" does not exist'), { code: '42P01' }); } };
    await expect(pausaVigenteDoCanal(semTabela, 't', null, 'cardapio')).resolves.toBeNull();
    const caiu = { execute: async () => { throw Object.assign(new Error('caiu'), { code: '57P01' }); } };
    await expect(pausaVigenteDoCanal(caiu, 't', null, 'cardapio')).rejects.toThrow('caiu');
  });

  it('o id da pausa é a conta do md5 da chave (a mesma dos dois lados do sync)', () => {
    const t = '11111111-1111-1111-1111-111111111111';
    const hex = createHash('md5').update(`pausa_canal${t}cardapio`).digest('hex');
    expect(idPausaDoCanal(t, null, 'cardapio')).toBe(`${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`);
    expect(idPausaDoCanal(t, null, 'cardapio')).not.toBe(idPausaDoCanal(t, null, 'ifood'));
    expect(idPausaDoCanal(t, '22222222-2222-2222-2222-222222222222', 'cardapio')).not.toBe(idPausaDoCanal(t, null, 'cardapio'));
  });
});

describe('pausa por canal — F2: o aviso antes de reabrir e o estender (mig 393)', () => {
  it('o aviso gravado vale se estiver na lista; senão (outra versão, nulo) vale o padrão 5 min, bipe', () => {
    expect(avisoDaLinha({ pausa_aviso_min: '3', pausa_som: 'campainha' })).toEqual({ minutos: 3, som: 'campainha' });
    expect(avisoDaLinha({ pausaAvisoMin: 0, pausaSom: 'bipe' })).toEqual({ minutos: 0, som: 'bipe' });
    expect(avisoDaLinha({ pausa_aviso_min: '7', pausa_som: 'sirene' })).toEqual({ minutos: 5, som: 'bipe' });
    expect(avisoDaLinha(null)).toEqual({ minutos: 5, som: 'bipe' });
  });

  it('o ajuste da tela: só o que veio; fora da lista é recusado', () => {
    expect(lerAjusteDaPausa({ minutos: '10' })).toEqual({ ok: true, parcial: { minutos: 10 } });
    expect(lerAjusteDaPausa({ minutos: 0, som: 'campainha' })).toEqual({ ok: true, parcial: { minutos: 0, som: 'campainha' } });
    expect(lerAjusteDaPausa({})).toEqual({ ok: true, parcial: {} });
    expect(lerAjusteDaPausa({ minutos: 2 })).toMatchObject({ ok: false });
    expect(lerAjusteDaPausa({ minutos: null })).toMatchObject({ ok: false });
    expect(lerAjusteDaPausa({ minutos: '' })).toMatchObject({ ok: false });
    expect(lerAjusteDaPausa({ som: 'sirene' })).toEqual({ ok: false, erro: 'Som do aviso: escolha bipe ou campainha.' });
  });

  it('estender soma ao fim que vale (10 ou 30 min), até 12 h; já reaberto é recusado', () => {
    const fim = new Date('2026-11-11T00:40:00Z');
    expect(ateEstendido(fim, 10, AS_21_10)).toEqual({ ok: true, ate: new Date('2026-11-11T00:50:00Z') });
    expect(ateEstendido(fim, '30', AS_21_10)).toEqual({ ok: true, ate: new Date('2026-11-11T01:10:00Z') });
    expect(ateEstendido(fim, 15, AS_21_10)).toEqual({ ok: false, erro: 'Estenda por 10 ou 30 minutos.' });
    expect(ateEstendido(null, 10, AS_21_10)).toEqual({ ok: false, erro: 'Este canal já reabriu.' });
    expect(ateEstendido(new Date('2026-11-11T00:00:00Z'), 10, AS_21_10)).toEqual({ ok: false, erro: 'Este canal já reabriu.' });
    expect(ateEstendido(new Date('2026-11-11T11:55:00Z'), 30, AS_21_10)).toEqual({ ok: false, erro: 'A pausa vai até 12 horas à frente.' });
  });
});

describe('pausa por canal — F3: a mensagem pronta ao cliente (mig 394)', () => {
  // Os MESMOS casos que a tela confere (`frontend/scripts/check-pausa.mjs`): a prévia do painel tem de dar o texto que sai.
  const CASOS = JSON.parse(readFileSync(join(__dirname, '../../../frontend/scripts/casos-mensagem-da-pausa.json'), 'utf8'));

  it('o texto padrão dos casos é o do servidor', () => {
    expect(CASOS.padrao).toBe(MENSAGEM_DA_PAUSA_PADRAO);
  });

  it.each(CASOS.casos.map((c: any) => [c.nome, c]))('%s', (_n, c: any) => {
    expect(montarMensagemDaPausa(c.modelo, c.dados, { semDestaque: c.semDestaque })).toBe(c.esperado);
  });

  it('o primeiro nome', () => {
    expect(primeiroNome('ANA PAULA')).toBe('Ana');
    expect(primeiroNome("  d'ávila ")).toBe("D'ávila");
    expect(primeiroNome('5521999990000')).toBe('');
    expect(primeiroNome('@rodrigo')).toBe('');
    expect(primeiroNome(null)).toBe('');
  });

  it('a mensagem que a tela manda: vazia ou a padrão = nula; até 700 letras; o que não é texto é recusado', () => {
    expect(lerMensagemDaPausa(null)).toEqual({ ok: true, mensagem: null });
    expect(lerMensagemDaPausa('   ')).toEqual({ ok: true, mensagem: null });
    expect(lerMensagemDaPausa(MENSAGEM_DA_PAUSA_PADRAO.replace(/\n/g, '\r\n'))).toEqual({ ok: true, mensagem: null });
    expect(lerMensagemDaPausa(' Voltamos {volta}! ')).toEqual({ ok: true, mensagem: 'Voltamos {volta}!' });
    expect(lerMensagemDaPausa('x'.repeat(701))).toEqual({ ok: false, erro: 'A mensagem da pausa tem até 700 letras.' });
    expect(lerMensagemDaPausa(42)).toMatchObject({ ok: false });
  });
});

describe('pausa por canal — F4: quem insiste ou não entendeu recebe áudio (mig 396)', () => {
  it.each([
    // os dois casos do protótipo
    ['Mas não dá pra fazer agora? Pago no Pix', true],
    ['Ah ok, às 21:40 eu peço então', false],
    // insiste em pedir
    ['quero 2 x-bacon pra entrega', true],
    ['aceita pix?', true],
    ['ok mas preciso agora', true],
    ['por favor, faz só um', true],
    // não entendeu
    ['não entendi', true],
    ['como assim?', true],
    ['???', true],
    // só concorda, ou pergunta outra coisa: texto
    ['ok obrigado', false],
    ['valeu!', false],
    // concorda MESMO com palavra de pedido (a regra da concordância é que segura estes)
    ['ok, depois eu faço o pedido', false],
    ['beleza, quero às 21:40 então', false],
    ['beleza, te espero', false],
    ['qual o horário de amanhã?', false],
    ['', false],
  ])('"%s" → %s', (texto, esperado) => {
    expect(pedeOAudio(texto)).toBe(esperado);
  });
});

// ───────────────────────── F5: o iFood e a 99 pela API de cada um ─────────────────────────

describe('a 99: os tempos que ela aceita (doc 1949)', () => {
  // 21:10 no Rio = 00:10 UTC do dia seguinte.
  const agora = new Date('2026-11-11T00:10:00Z');
  it('10, 20 ou 30 min a partir de agora; "até o fim do dia" = 23:59 no relógio da loja; o resto, recusado', () => {
    expect(ateDa99({ minutos: 10 }, agora)).toEqual({ ok: true, ate: new Date('2026-11-11T00:20:00Z') });
    expect(ateDa99({ minutos: '30' }, agora)).toEqual({ ok: true, ate: new Date('2026-11-11T00:40:00Z') });
    expect(ateDa99({ fimDoDia: true }, agora)).toEqual({ ok: true, ate: new Date('2026-11-11T02:59:00Z') });
    for (const t of [{ minutos: 15 }, { minutos: 60 }, {}, null, { fimDoDia: 'sim' }])
      expect(ateDa99(t as any, agora)).toEqual({ ok: false, erro: 'A 99 aceita 10, 20 ou 30 min ou "Até o fim do dia".' });
    // 23:59 já passou de quase tudo: o fim do dia não vale mais
    expect(ateDa99({ fimDoDia: true }, new Date('2026-11-11T02:58:30Z'))).toEqual({ ok: false, erro: 'Já é o fim do dia: escolha 10, 20 ou 30 min para a 99.' });
  });

  describe('ERR-1849: o fim do dia da 99 é a hora em que a loja FECHA pelo horário da semana', () => {
    // A loja-piloto: todo dia 19:00–00:30. Horas em São Paulo (UTC−3). 20/12/2026 é domingo.
    const piloto = [0, 1, 2, 3, 4, 5, 6].map((d) => ({ dia: d, abre: '19:00', fecha: '00:30', ativo: true }));
    const sp = (iso: string) => new Date(`${iso}-03:00`);

    it('o caso de 19/12: pausada às 19:33 "até o fim do dia" vai até as 00:30 do dia seguinte, não 23:59', () => {
      expect(ateDa99({ fimDoDia: true }, sp('2026-12-19T19:33:00'), piloto)).toEqual({ ok: true, ate: sp('2026-12-20T00:30:00') });
      // sem o horário (o caminho antigo) seria 23:59 — o Regem reabriu a 99 às 23:59 e entrou o pedido das 00:03
      expect(ateDa99({ fimDoDia: true }, sp('2026-12-19T19:33:00'))).toEqual({ ok: true, ate: sp('2026-12-19T23:59:00') });
    });

    it('depois da meia-noite, na abertura de ontem que virou: até as 00:30 de hoje; às 00:29:30 já é o fim', () => {
      expect(ateDa99({ fimDoDia: true }, sp('2026-12-20T00:10:00'), piloto)).toEqual({ ok: true, ate: sp('2026-12-20T00:30:00') });
      expect(ateDa99({ fimDoDia: true }, sp('2026-12-20T00:29:30'), piloto)).toEqual({
        ok: false,
        erro: 'Já é o fim do dia: escolha 10, 20 ou 30 min para a 99.',
      });
      // às 23:59 a loja ainda está aberta: antes, "Já é o fim do dia"; agora, até as 00:30
      expect(ateDa99({ fimDoDia: true }, sp('2026-12-19T23:59:30'), piloto)).toEqual({ ok: true, ate: sp('2026-12-20T00:30:00') });
    });

    it('antes de abrir (fechada agora): o fim da abertura que começa hoje', () => {
      expect(fimDoDiaDa99(sp('2026-12-24T18:00:00'), piloto)).toEqual(sp('2026-12-25T00:30:00'));
      expect(fechaDaAberturaDeAgora(sp('2026-12-24T18:00:00'), piloto)).toBeNull();
      // almoço e jantar: às 16:00 (entre os dois), o fim do jantar; no almoço, o fim do almoço
      const dois = [{ dia: 4, abre: '11:00', fecha: '15:00' }, { dia: 4, abre: '18:00', fecha: '23:00' }];
      expect(fimDoDiaDa99(sp('2026-12-24T16:00:00'), dois)).toEqual(sp('2026-12-24T23:00:00'));
      expect(fimDoDiaDa99(sp('2026-12-24T12:00:00'), dois)).toEqual(sp('2026-12-24T15:00:00'));
    });

    it('sem horário da semana, dia sem abertura ou depois da última: 23:59, como antes', () => {
      expect(fimDoDiaDa99(sp('2026-12-24T20:00:00'), [])).toEqual(sp('2026-12-24T23:59:00'));
      expect(fimDoDiaDa99(sp('2026-12-24T20:00:00'), null)).toEqual(sp('2026-12-24T23:59:00'));
      const soSexta = [{ dia: 5, abre: '18:00', fecha: '23:00' }];
      expect(fimDoDiaDa99(sp('2026-12-24T20:00:00'), soSexta)).toEqual(sp('2026-12-24T23:59:00')); // quinta: sem abertura
      expect(fimDoDiaDa99(sp('2026-12-25T23:30:00'), soSexta)).toEqual(sp('2026-12-25T23:59:00')); // já fechou
    });

    it('a pausa vigente diz que é "até o fim do dia" pela modalidade gravada — o fim não é mais 23:59', () => {
      const ate = sp('2026-12-20T00:30:00');
      const linha = { canal: 'food99', ate, modalidade: 'fim_do_dia', modalidade_ate: ate, motivo: 'energia' };
      expect(ehPausaDoFimDoDiaDa99(linha)).toBe(true);
      expect(pausaDaLinha(linha, sp('2026-12-19T20:00:00'))?.fimDoDia).toBe(true);
      expect(ehPausaDoFimDoDiaDa99({ ...linha, modalidade: 'duracao' })).toBe(false);
      // a linha antiga, sem a modalidade: o fim de 23:59:00 em ponto
      expect(ehPausaDoFimDoDiaDa99({ ate: sp('2026-12-19T23:59:00') })).toBe(true);
      expect(ehPausaDoFimDoDiaDa99({ ate })).toBe(false);
      // o cardápio e o iFood não ganham a marca
      expect(pausaDaLinha({ ...linha, canal: 'ifood' }, sp('2026-12-19T20:00:00'))).not.toHaveProperty('fimDoDia');
    });
  });

  it('o pause_time do que falta: o tempo mais perto de 10/20/30; mais de 35 min só pode ser o fim do dia', () => {
    const daqui = (min: number) => new Date(agora.getTime() + min * 60_000);
    expect([10, 9.7, 15, 16, 20, 25, 26, 30, 35, 36, 170].map((m) => pauseTimeDa99(daqui(m), agora))).toEqual([1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4]);
  });

  it('INT-R1-22: "até o fim do dia" segue sendo o fim do dia perto da meia-noite — o tipo vem do fim gravado, não do que falta', () => {
    // A loja escolheu "até o fim do dia" às 21:00 (Rio): o fim gravado é 23:59:00 em ponto.
    const fim = ateDa99({ fimDoDia: true }, new Date('2026-11-11T00:00:00Z'));
    if (!fim.ok) throw new Error('o fim do dia devia valer às 21h');
    // A rotina manda (ou manda de novo) mais tarde: às 21:00, 23:29 e 23:50 — antes ia 4, 3 e 1.
    expect(['2026-11-11T00:00:00Z', '2026-11-11T02:29:00Z', '2026-11-11T02:50:00Z'].map((h) => pauseTimeDa99(fim.ate, new Date(h)))).toEqual([
      PAUSE_TIME_FIM_DO_DIA,
      PAUSE_TIME_FIM_DO_DIA,
      PAUSE_TIME_FIM_DO_DIA,
    ]);
    // "+10 min" às 23:50 não leva a pausa a 00:10 do dia seguinte.
    expect(ateEstendidoDa99(fim.ate, 10, new Date('2026-11-11T02:50:00Z'))).toEqual({ ok: false, erro: 'A 99 já está pausada até o fim do dia.' });
    // Controle: a pausa curta de 20 min (termina com os segundos do clique) continua 2, e estende.
    const vinte = ateDa99({ minutos: 20 }, new Date('2026-11-11T02:20:17Z'));
    if (!vinte.ok) throw new Error('20 min devia valer');
    expect(pauseTimeDa99(vinte.ate, new Date('2026-11-11T02:20:17Z'))).toBe(2);
    expect(ateEstendidoDa99(vinte.ate, 10, new Date('2026-11-11T02:30:17Z')).ok).toBe(true);
    // A regra que reconhece: o fim gravado de 23:59:00 em ponto.
    expect([ehFimDoDiaDa99(fim.ate), ehFimDoDiaDa99(vinte.ate)]).toEqual([true, false]);
  });

  it('INT-R1-22 (rodada 3): a MODALIDADE escolhida vale, não o fim — 10 min às 23:49:00 em ponto é pausa curta e estende', () => {
    // 23:49:00 em ponto no Rio = 02:49:00Z. Antes: o fim de 23:59:00 em ponto era lido como "até o fim do dia" — ia o
    // código 4 e o "+10 min" era recusado; às 23:49:01 dava o código 1.
    const clique = new Date('2026-11-11T02:49:00.000Z');
    const dez = ateDa99({ minutos: 10 }, clique);
    if (!dez.ok) throw new Error('10 min devia valer');
    expect(dez.ate.toISOString()).toBe('2026-11-11T02:59:00.000Z'); // o mesmo fim do "até o fim do dia"
    const linhaDez = { ate: dez.ate, modalidade: modalidadeDoTempo99({ minutos: 10 }), modalidade_ate: dez.ate };
    expect(modalidadeDaLinha99(linhaDez)).toBe('duracao');
    expect(pauseTimeDa99(dez.ate, clique, modalidadeDaLinha99(linhaDez))).toBe(1);
    const mais10 = ateEstendidoDa99(dez.ate, 10, new Date('2026-11-11T02:50:00.000Z'), modalidadeDaLinha99(linhaDez));
    expect(mais10).toEqual({ ok: true, ate: new Date('2026-11-11T03:10:00.000Z') }); // 9 + 10 = 19 → 20 min a partir de agora
    // Os cliques em segundos exatos que terminam às 23:59:00: 20 min às 23:39:00 (código 2) e 30 min às 23:29:00 (3).
    for (const [min, hora, codigo] of [[20, '02:39:00', 2], [30, '02:29:00', 3]] as const) {
      const c = new Date(`2026-11-11T${hora}.000Z`);
      const t = ateDa99({ minutos: min }, c);
      if (!t.ok) throw new Error(`${min} min devia valer`);
      expect(t.ate.toISOString()).toBe('2026-11-11T02:59:00.000Z');
      expect(pauseTimeDa99(t.ate, c, modalidadeDaLinha99({ ate: t.ate, modalidade: 'duracao', modalidade_ate: t.ate }))).toBe(codigo);
    }
    // Controle: o mesmo clique às 23:49:01 dá 1 (com e sem a modalidade).
    const umSegundo = ateDa99({ minutos: 10 }, new Date('2026-11-11T02:49:01.000Z'));
    if (!umSegundo.ok) throw new Error('10 min devia valer');
    expect(pauseTimeDa99(umSegundo.ate, new Date('2026-11-11T02:49:01.000Z'), 'duracao')).toBe(1);
    expect(pauseTimeDa99(umSegundo.ate, new Date('2026-11-11T02:49:01.000Z'))).toBe(1);
    // "Até o fim do dia" escolhido às 23:49:00 em ponto: código 4 e não estende.
    const fim = ateDa99({ fimDoDia: true }, clique);
    if (!fim.ok) throw new Error('o fim do dia devia valer às 23:49');
    const linhaFim = { ate: fim.ate, modalidade: modalidadeDoTempo99({ fimDoDia: true }), modalidade_ate: fim.ate };
    expect(modalidadeDaLinha99(linhaFim)).toBe('fim_do_dia');
    expect(pauseTimeDa99(fim.ate, clique, 'fim_do_dia')).toBe(PAUSE_TIME_FIM_DO_DIA);
    expect(ateEstendidoDa99(fim.ate, 10, clique, 'fim_do_dia')).toEqual({ ok: false, erro: 'A 99 já está pausada até o fim do dia.' });
    // A pausa curta com a modalidade gravada nunca vira o código 4, nem com mais de 35 min (o máximo dela é 30).
    expect(pauseTimeDa99(new Date(clique.getTime() + 40 * 60_000), clique, 'duracao')).toBe(3);
  });

  it('INT-R1-22 (rodada 3): o registro antigo (sem a modalidade) e a modalidade de OUTRO fim seguem a regra de antes', () => {
    const clique = new Date('2026-11-11T02:49:00.000Z');
    const fimDoDia = new Date('2026-11-11T02:59:00.000Z');
    // Linha de antes da 540: sem a modalidade → o fim de 23:59:00 em ponto é o fim do dia (a regra do #1460).
    expect(modalidadeDaLinha99({ ate: fimDoDia })).toBeNull();
    expect(pauseTimeDa99(fimDoDia, clique, modalidadeDaLinha99({ ate: fimDoDia }))).toBe(PAUSE_TIME_FIM_DO_DIA);
    // A linha mudada por um servidor de loja ainda sem a 540 (pelo sync): o `ate` novo, a modalidade de antes. Ela não vale:
    // a pausa curta de 10 min não vira "até o fim do dia" por causa da modalidade velha.
    const curta = new Date('2026-11-11T02:20:17.000Z');
    const velha = { ate: curta, modalidade: 'fim_do_dia', modalidade_ate: fimDoDia };
    expect(modalidadeDaLinha99(velha)).toBeNull();
    expect(pauseTimeDa99(curta, new Date('2026-11-11T02:10:17.000Z'), modalidadeDaLinha99(velha))).toBe(1);
    // Valor desconhecido (versão mais nova) ou sem o fim: não vale.
    expect(modalidadeDaLinha99({ ate: curta, modalidade: 'outra', modalidade_ate: curta })).toBeNull();
    expect(modalidadeDaLinha99({ ate: null, modalidade: 'duracao', modalidade_ate: curta })).toBeNull();
    // Os nomes do Drizzle também (`modalidadeAte`).
    expect(modalidadeDaLinha99({ ate: curta, modalidade: 'duracao', modalidadeAte: curta.toISOString() })).toBe('duracao');
  });

  it('estender: o tempo da 99 mais perto do fim pedido, a partir de agora; o fim do dia e o máximo de 30 min não estendem', () => {
    const daqui = (min: number) => new Date(agora.getTime() + min * 60_000);
    expect(ateEstendidoDa99(daqui(3), 10, agora)).toEqual({ ok: true, ate: daqui(10) }); // 13 → 10
    expect(ateEstendidoDa99(daqui(8), 10, agora)).toEqual({ ok: true, ate: daqui(20) }); // 18 → 20
    expect(ateEstendidoDa99(daqui(3), 30, agora)).toEqual({ ok: true, ate: daqui(30) }); // 33 → 30
    expect(ateEstendidoDa99(daqui(30), 10, agora)).toEqual({ ok: false, erro: 'A 99 pausa no máximo 30 min por vez: estenda quando faltar menos tempo.' });
    expect(ateEstendidoDa99(daqui(120), 10, agora)).toEqual({ ok: false, erro: 'A 99 já está pausada até o fim do dia.' });
    expect(ateEstendidoDa99(daqui(-1), 10, agora)).toEqual({ ok: false, erro: 'Este canal já reabriu.' });
    expect(ateEstendidoDa99(daqui(5), 20, agora)).toEqual({ ok: false, erro: 'Escolha +10 min ou +30 min.' });
  });

  it('a recusa da 99 em português: o que repete (rede, sistema, limite, token) e o que não (loja fechada no app, sem integração)', () => {
    for (const e of [-1, 10001, 10005, 10100, 10102, 11044]) expect(recusaDa99(e).repetir).toBe(true);
    expect(recusaDa99(56101)).toEqual({
      repetir: false,
      erro: 'a loja já está FECHADA no app da 99, e não entram pedidos por lá. Para voltar a vender, abra a loja no app da 99: o Regem não reabre.',
    });
    expect(recusaDa99(-2).erro).toBe('A 99 não está conectada a esta empresa (Delivery › Integrações).');
    // 58001 (doc 1949, "Illegal business hours"): fora do horário de funcionamento na 99. ERR-1849: ao PAUSAR, a rotina
    // tenta de novo — a pausa entra quando a 99 abrir (a do dia especial sai 1 hora antes da abertura).
    expect(recusaDa99(58001, 'Illegal business hours')).toEqual({
      repetir: true,
      erro: 'A 99 está fora do horário de funcionamento agora (código 58001): o Regem pausa a 99 assim que ela abrir.',
    });
    // código fora da lista tratada: o código e a mensagem da 99
    expect(recusaDa99(11037, 'Service not yet available in this area')).toEqual({
      repetir: false,
      erro: 'A 99 recusou (código 11037): Service not yet available in this area.',
    });
  });

  it('ERR-1939: a falha que se repete diz o código que a 99 deu; sem resposta nenhuma (−1), não há código', () => {
    expect(recusaDa99(-1)).toEqual({ repetir: true, erro: 'A 99 não respondeu agora — o Regem tenta de novo.' });
    for (const codigo of [10001, 10005, 10100, 10102, 11044])
      expect(recusaDa99(codigo, 'system error')).toEqual({ repetir: true, erro: `A 99 não confirmou agora (código ${codigo}) — o Regem tenta de novo.` });
  });
});

describe('o iFood: a descrição da pausa e a situação no canal', () => {
  it('a descrição leva a frase sem o destaque e "(pelo Regem)", até 200 letras — e é por ela que o Regem reconhece a dele', () => {
    expect(descricaoNoIfood('pedidos')).toBe('Estamos com muitos pedidos agora (pelo Regem)');
    const longa = descricaoNoIfood('outro', 'x'.repeat(80));
    expect(longa.length).toBeLessThanOrEqual(200);
    expect(longa.endsWith('(pelo Regem)')).toBe(true);
    expect(ehPausaDoRegemNoIfood('Estamos com muitos pedidos agora (pelo Regem) ')).toBe(true);
    expect(ehPausaDoRegemNoIfood('Pausa feita no Gestor')).toBe(false);
    expect(ehPausaDoRegemNoIfood(null)).toBe(false);
  });

  it('a situação: nula = pedindo (com o erro da tentativa que repete), aplicada, erro com a frase', () => {
    expect(externoDaLinha({ externo_situacao: null, externo_erro: null })).toEqual({ situacao: 'pausando', erro: null });
    expect(externoDaLinha({ externo_situacao: null, externo_erro: 'A 99 não respondeu agora — o Regem tenta de novo.' }).erro).toMatch(/tenta de novo/);
    expect(externoDaLinha({ externo_situacao: 'aplicada', externo_erro: 'velho' })).toEqual({ situacao: 'aplicada', erro: null });
    expect(externoDaLinha({ externo_situacao: 'erro', externo_erro: 'sem permissão' })).toEqual({ situacao: 'erro', erro: 'sem permissão' });
    expect(externoDaLinha({ externo_situacao: 'erro', externo_erro: null })).toEqual({ situacao: 'erro', erro: 'O canal não aceitou a pausa.' });
    // só o iFood e a 99 levam a situação no canal
    const linha = { ate: new Date(Date.now() + 600_000), motivo: 'pedidos', externo_situacao: 'aplicada' };
    expect(pausaDaLinha({ ...linha, canal: 'ifood' })?.externo).toEqual({ situacao: 'aplicada', erro: null });
    expect(pausaDaLinha({ ...linha, canal: 'cardapio' })).not.toHaveProperty('externo');
  });
});

// ───────────────────────── ERR-1939: a conferência da pausa no canal ─────────────────────────

describe('ERR-1939: a conferência da pausa no iFood e na 99', () => {
  // A noite de 24/12/2026 na loja-piloto (19:00–00:30, fechada pelo dia especial): a pausa pedida às 18:00 ficou no iFood das
  // 21:00 às 03:30. Horas em São Paulo.
  const sp = (iso: string) => new Date(`${iso}-03:00`);
  const PAUSADO = sp('2026-12-24T18:00:00');
  const AS_20 = sp('2026-12-24T20:00:00');
  const ATE = sp('2026-12-25T00:30:00');

  // Os textos por extenso, como ficam na linha: é por eles que a tela, o aviso e a rotina se entendem.
  const OUTRA_HORA =
    'A pausa ficou no iFood com outro horário (das 21:00 às 03:30; o certo é até 00:30): a loja pode estar recebendo pedidos lá. Feche a loja no Gestor de Pedidos do iFood.';
  const ABERTA_LA = 'O iFood aceitou a pausa, mas a loja continua ABERTA lá: feche a loja no Gestor de Pedidos do iFood.';
  const SAIU_DE_LA = 'A pausa do Regem não está mais no iFood: alguém reabriu a loja no Gestor de Pedidos.';
  const SAIU_DA_99 = 'A pausa do Regem não está mais na 99: a loja voltou a abrir lá.';
  const ABERTA_DE_NOVO_NA_99 = 'a loja foi aberta de novo no app da 99 depois desta pausa. Para parar os pedidos de lá, pause de novo.';
  const SEM_CONFIRMAR_99 =
    'A 99 não confirmou a pausa há mais de 10 minutos (código 10102): a loja pode estar recebendo pedidos lá. Feche a loja no app da 99 (para voltar a vender, abra a loja por lá: o Regem não reabre).';
  const SEM_CONFIRMAR_99_ABERTA =
    'A 99 não confirmou a pausa há mais de 10 minutos (código 10102) e mostra a loja ABERTA: feche a loja no app da 99 (para voltar a vender, abra a loja por lá: o Regem não reabre).';
  const SEM_CONFIRMAR_IFOOD =
    'O iFood não confirmou a pausa há mais de 10 minutos: a loja pode estar recebendo pedidos lá. Feche a loja no Gestor de Pedidos do iFood.';
  const SEM_CONFIRMAR_IFOOD_ABERTO =
    'O iFood não confirmou a pausa há mais de 10 minutos e mostra a loja ABERTA: feche a loja no Gestor de Pedidos do iFood.';
  const PARADA_NA_99 =
    'A 99 não confirmou a pausa (código 10102), mas mostra a loja fechada: não entram pedidos por lá agora. O Regem tenta de novo.';
  const PARADA_NO_IFOOD = 'O iFood não confirmou a pausa, mas mostra a loja fechada: não entram pedidos por lá agora. O Regem tenta de novo.';
  const FALHA_DE_AGORA = 'A 99 não confirmou agora (código 10102) — o Regem tenta de novo.';
  const SEM_RESPOSTA = 'A 99 não respondeu agora — o Regem tenta de novo.';
  const AINDA_NAO_ABRIU = 'A 99 está fora do horário de funcionamento agora (código 58001): o Regem pausa a 99 assim que ela abrir.';
  const FECHADA_NO_APP =
    'a loja já está FECHADA no app da 99, e não entram pedidos por lá. Para voltar a vender, abra a loja no app da 99: o Regem não reabre.';
  const DE_FORA_COBRE = 'o iFood já está pausado até 23:10 por uma pausa feita fora do Regem; para reabrir antes, use o Gestor de Pedidos do iFood.';
  /** Os que dizem que a loja pode estar recebendo pedidos, por situação da linha. */
  const PROBLEMAS_DA_APLICADA = [OUTRA_HORA, ABERTA_LA];
  const PROBLEMAS_SEM_SITUACAO = [SEM_CONFIRMAR_99, SEM_CONFIRMAR_99_ABERTA, SEM_CONFIRMAR_IFOOD, SEM_CONFIRMAR_IFOOD_ABERTO];
  /** Os que não pedem nada de ninguém numa linha que ainda vai ao canal. */
  const SEM_PROBLEMA = [null, '', FALHA_DE_AGORA, SEM_RESPOSTA, AINDA_NAO_ABRIU, PARADA_NA_99, PARADA_NO_IFOOD];

  describe('os textos', () => {
    it('a pausa com outro horário: o que ficou lá e o certo, na hora da loja', () => {
      expect(textoDaPausaComOutraHora({ inicio: sp('2026-12-24T21:00:01'), fim: sp('2026-12-25T03:30:00'), ate: ATE })).toBe(OUTRA_HORA);
    });

    it('a ponta que não deu para ler fica fora do texto: nunca uma hora inventada', () => {
      const texto = (o: string) =>
        `A pausa ficou no iFood com outro horário (${o}): a loja pode estar recebendo pedidos lá. Feche a loja no Gestor de Pedidos do iFood.`;
      const inicio = sp('2026-12-24T21:00:01');
      const fim = sp('2026-12-25T03:30:00');
      expect(textoDaPausaComOutraHora({ inicio, fim: null, ate: ATE })).toBe(texto('a partir das 21:00; o certo é até 00:30'));
      expect(textoDaPausaComOutraHora({ inicio: null, fim, ate: ATE })).toBe(texto('até 03:30; o certo é até 00:30'));
      expect(textoDaPausaComOutraHora({ inicio: null, fim: null, ate: ATE })).toBe(texto('o certo é até 00:30'));
      expect(textoDaPausaComOutraHora({ inicio: new Date('não sei'), fim, ate: ATE })).toBe(texto('até 03:30; o certo é até 00:30'));
    });

    it('os textos fixos: a loja que segue aberta no iFood, e a que reabriu no iFood ou na 99', () => {
      expect(PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD).toBe(ABERTA_LA);
      expect([PAUSA_SAIU_DO_IFOOD, PAUSA_SAIU_DA_99, LOJA_ABERTA_DE_NOVO_NA_99]).toEqual([SAIU_DE_LA, SAIU_DA_99, ABERTA_DE_NOVO_NA_99]);
      // a lista de quem filtra em SQL é a mesma da regra: um texto novo entra nas duas
      expect(TEXTOS_DA_LOJA_REABERTA).toEqual([SAIU_DE_LA, SAIU_DA_99, ABERTA_DE_NOVO_NA_99]);
      for (const texto of TEXTOS_DA_LOJA_REABERTA) expect(causaDoProblema(texto)).toBe('saiu_do_canal');
    });

    it('sem confirmação há mais de 10 minutos: o código que o canal deu, o que ele mostra da loja e onde fechar', () => {
      expect(textoSemConfirmacao('food99', { codigo: 10102 })).toBe(SEM_CONFIRMAR_99);
      expect(textoSemConfirmacao('food99', { codigo: 10102, aberta: null })).toBe(SEM_CONFIRMAR_99);
      expect(textoSemConfirmacao('food99', { codigo: 10102, aberta: true })).toBe(SEM_CONFIRMAR_99_ABERTA);
      expect(textoSemConfirmacao('ifood', {})).toBe(SEM_CONFIRMAR_IFOOD);
      expect(textoSemConfirmacao('ifood', { codigo: null, aberta: true })).toBe(SEM_CONFIRMAR_IFOOD_ABERTO);
    });

    it('só o código que o canal deu entra: nulo, 0 (deu certo) e os negativos do Regem (−1 = sem resposta) ficam fora', () => {
      const semCodigo =
        'A 99 não confirmou a pausa há mais de 10 minutos: a loja pode estar recebendo pedidos lá. Feche a loja no app da 99 (para voltar a vender, abra a loja por lá: o Regem não reabre).';
      for (const codigo of [undefined, null, 0, -1, -2, NaN, 1.5]) expect(textoSemConfirmacao('food99', { codigo })).toBe(semCodigo);
    });

    it('sem confirmação, mas com a loja parada lá: diz que não entram pedidos, com o que a 99 mostra', () => {
      expect(textoDa99SemConfirmarMasFechada(10102, 'fechada')).toBe(PARADA_NA_99);
      // Todos os estados que a 99 dá, um a um (V20): um estado novo em `situacao-99.ts` sem a palavra aqui não compila.
      const PALAVRA: Record<EstadoNaPlataforma, string | null> = {
        aberta: null,
        pausada: 'pausada',
        fechada: 'fechada',
        desconectada: 'desconectada',
        fora_do_horario: 'fora do horário',
        bloqueada: 'bloqueada',
        sem_entregador: 'sem entregador',
      };
      for (const [estado, palavra] of Object.entries(PALAVRA))
        expect({ estado, texto: textoDa99SemConfirmarMasFechada(null, estado) }).toEqual({
          estado,
          texto: palavra
            ? `A 99 não confirmou a pausa, mas mostra a loja ${palavra}: não entram pedidos por lá agora. O Regem tenta de novo.`
            : 'A 99 não confirmou a pausa há mais de 10 minutos e mostra a loja ABERTA: feche a loja no app da 99 (para voltar a vender, abra a loja por lá: o Regem não reabre).',
        });
      expect(textoSemConfirmacao('food99', { codigo: 10102, aberta: false })).toBe(PARADA_NA_99);
      expect(textoSemConfirmacao('ifood', { aberta: false })).toBe(PARADA_NO_IFOOD);
    });

    it('a 99 mostra a loja aberta, ou um estado que o Regem não conhece: nunca "não entram pedidos"', () => {
      expect(textoDa99SemConfirmarMasFechada(10102, 'aberta')).toBe(SEM_CONFIRMAR_99_ABERTA);
      for (const estado of ['', 'estado_novo', 'Fechada', 'toString']) expect(textoDa99SemConfirmarMasFechada(10102, estado)).toBe(SEM_CONFIRMAR_99);
    });

    it('a pausa de fora que cobre a nossa: até quando, com o dia quando não é hoje', () => {
      expect(textoDaPausaDeForaQueCobre(sp('2026-12-24T23:10:00'), AS_20)).toBe(DE_FORA_COBRE);
      const ate = (fim: string, agora: string) => /^o iFood já está pausado até (.+) por uma pausa feita fora do Regem; /.exec(textoDaPausaDeForaQueCobre(sp(fim), sp(agora)))?.[1];
      expect(ate('2026-12-25T00:30:00', '2026-12-24T20:00:00')).toBe('amanhã às 00:30');
      expect(ate('2026-12-25T00:30:00', '2026-12-25T00:10:00')).toBe('00:30');
      expect(ate('2026-12-27T10:00:00', '2026-12-24T20:00:00')).toBe('27/12 às 10:00');
      expect(ate('2027-01-01T10:00:00', '2026-12-31T20:00:00')).toBe('amanhã às 10:00');
      expect(ate('2027-01-02T10:00:00', '2026-12-31T20:00:00')).toBe('02/01 às 10:00');
    });
  });

  it('a causa se reconhece pelo começo do texto; a falha de agora, a recusa e a loja parada lá não são da conferência', () => {
    expect([OUTRA_HORA, ABERTA_LA, SAIU_DE_LA].map(causaDoProblema)).toEqual(['outra_hora', 'aberta_no_canal', 'saiu_do_canal']);
    expect(causaDoProblema(textoDaPausaComOutraHora({ inicio: null, fim: null, ate: ATE }))).toBe('outra_hora');
    for (const texto of PROBLEMAS_SEM_SITUACAO) expect({ texto, causa: causaDoProblema(texto) }).toEqual({ texto, causa: 'sem_confirmacao' });
    for (const texto of [...SEM_PROBLEMA, FECHADA_NO_APP, DE_FORA_COBRE, VINCULO_DA_99_MUDOU_NA_PAUSA])
      expect({ texto, causa: causaDoProblema(texto) }).toEqual({ texto, causa: null });
    // só do começo do texto, e só de texto
    expect(causaDoProblema(`Aviso: ${ABERTA_LA}`)).toBeNull();
    for (const x of [undefined, 0, 42, {}, [OUTRA_HORA], new Date()]) expect(causaDoProblema(x)).toBeNull();
    // os textos que a regra compara são os mesmos que a rotina escreve
    expect([PAUSA_ESPERA_A_99_ABRIR, PAUSA_COM_A_LOJA_FECHADA_NA_99, recusaDa99(10102).erro, recusaDa99(-1).erro]).toEqual([
      AINDA_NAO_ABRIU, FECHADA_NO_APP, FALHA_DE_AGORA, SEM_RESPOSTA,
    ]);
  });

  describe('o problema que vira aviso à equipe', () => {
    const linha = (p: Record<string, unknown>) => ({ canal: 'ifood', ate: ATE, pausado_em: PAUSADO, externo_situacao: 'aplicada', externo_erro: null, ...p });
    const problema = (p: Record<string, unknown>, agora = AS_20) => problemaDaPausaNoCanal(linha(p), agora);

    it('a pausada no canal com outro horário, ou com a loja aberta lá: é problema, com o texto da linha', () => {
      expect(problema({ externo_erro: OUTRA_HORA })).toEqual({ causa: 'outra_hora', texto: OUTRA_HORA });
      expect(problema({ externo_erro: ABERTA_LA })).toEqual({ causa: 'aberta_no_canal', texto: ABERTA_LA });
    });

    it('a pausada certa, e a da loja que reabriu no aplicativo: nada a avisar', () => {
      expect(problema({})).toBeNull();
      expect(problema({ externo_erro: SAIU_DE_LA })).toBeNull();
      expect(problema({ canal: 'food99', externo_erro: SAIU_DA_99 })).toBeNull();
      expect(problema({ canal: 'food99', externo_situacao: 'erro', externo_erro: ABERTA_DE_NOVO_NA_99 })).toBeNull();
      expect(problema({ externo_erro: 'um texto de outra versão' })).toBeNull();
    });

    it('sem confirmação há mais de 10 minutos: problema, no iFood e na 99', () => {
      for (const texto of PROBLEMAS_SEM_SITUACAO)
        for (const canal of ['ifood', 'food99'])
          expect(problema({ canal, externo_situacao: null, externo_erro: texto })).toEqual({ causa: 'sem_confirmacao', texto });
    });

    it('ainda pedindo a pausa — a falha de agora, a 99 que não abriu, a loja parada lá, ou sem texto: nada', () => {
      for (const externo_erro of SEM_PROBLEMA)
        expect({ externo_erro, problema: problema({ canal: 'food99', externo_situacao: null, externo_erro }) }).toEqual({ externo_erro, problema: null });
    });

    it('a recusa: só a partir de 2 minutos da pausa — quem acabou de pausar está vendo o erro na tela', () => {
      const recusa = { externo_situacao: 'erro', externo_erro: 'O iFood recusou.' };
      expect(problema(recusa, sp('2026-12-24T18:00:00'))).toBeNull();
      expect(problema(recusa, sp('2026-12-24T18:01:59.999'))).toBeNull();
      expect(problema(recusa, sp('2026-12-24T18:02:00'))).toEqual({ causa: 'recusada', texto: 'O iFood recusou.' });
      expect(problema(recusa)).toEqual({ causa: 'recusada', texto: 'O iFood recusou.' });
      expect(problema({ externo_situacao: 'erro', externo_erro: null })).toEqual({ causa: 'recusada', texto: 'O canal não aceitou a pausa.' });
      expect(problema({ canal: 'food99', externo_situacao: 'erro', externo_erro: VINCULO_DA_99_MUDOU_NA_PAUSA })).toEqual({
        causa: 'recusada',
        texto: VINCULO_DA_99_MUDOU_NA_PAUSA,
      });
    });

    it('a recusa sem a hora da pausa, ou com ela adiante do relógio daqui (o servidor da loja): já conta, não espera para sempre', () => {
      const recusa = { externo_situacao: 'erro', externo_erro: 'O iFood recusou.' };
      for (const pausado_em of [null, undefined, 'quebrada', sp('2026-12-24T20:05:00')])
        expect(problema({ ...recusa, pausado_em })).toEqual({ causa: 'recusada', texto: 'O iFood recusou.' });
    });

    it('a recusa com a loja já fechada lá — no app da 99, ou por uma pausa de fora que cobre a nossa: nada', () => {
      expect(problema({ canal: 'food99', externo_situacao: 'erro', externo_erro: FECHADA_NO_APP })).toBeNull();
      expect(problema({ externo_situacao: 'erro', externo_erro: DE_FORA_COBRE })).toBeNull();
      expect(problema({ externo_situacao: 'erro', externo_erro: textoDaPausaDeForaQueCobre(sp('2026-12-27T10:00:00'), AS_20) })).toBeNull();
      // a de fora que acaba ANTES da nossa (o texto de sempre) não fecha a loja até o fim: conta
      const deForaCurta =
        'O iFood já tem uma pausa feita fora do Regem até 20:30 e não aceita outra por cima. No Gestor de Pedidos do iFood, deixe uma pausa que cubra o tempo todo ou feche a loja.';
      expect(problema({ externo_situacao: 'erro', externo_erro: deForaCurta })).toEqual({ causa: 'recusada', texto: deForaCurta });
    });

    it('só o iFood e a 99, e só com a pausa valendo no Regem', () => {
      expect(problema({ canal: 'cardapio', externo_erro: OUTRA_HORA })).toBeNull();
      expect(problema({ canal: '99food', externo_erro: OUTRA_HORA })).toBeNull(); // o nome do canal do PEDIDO, não o da pausa
      expect(problema({ externo_erro: OUTRA_HORA }, sp('2026-12-25T00:29:59'))).toEqual({ causa: 'outra_hora', texto: OUTRA_HORA });
      expect(problema({ externo_erro: OUTRA_HORA }, ATE)).toBeNull();
      expect(problema({ ate: null, externo_erro: OUTRA_HORA })).toBeNull();
      expect([problemaDaPausaNoCanal(null, AS_20), problemaDaPausaNoCanal(undefined, AS_20)]).toEqual([null, null]);
    });

    it('o texto de uma situação não vale na outra', () => {
      for (const externo_erro of PROBLEMAS_SEM_SITUACAO) expect(problema({ externo_erro })).toBeNull(); // aplicada
      for (const externo_erro of PROBLEMAS_DA_APLICADA) expect(problema({ externo_situacao: null, externo_erro })).toBeNull();
      expect(problema({ externo_situacao: 'reaberta', externo_erro: OUTRA_HORA })).toBeNull();
    });

    it('a linha com os nomes do Drizzle e as datas em texto', () => {
      const drizzle = { canal: 'ifood', ate: ATE.toISOString(), pausadoEm: '2026-12-24T21:00:00.000Z' };
      expect(problemaDaPausaNoCanal({ ...drizzle, externoSituacao: 'aplicada', externoErro: OUTRA_HORA }, AS_20)).toEqual({ causa: 'outra_hora', texto: OUTRA_HORA });
      const recusada = { ...drizzle, externoSituacao: 'erro', externoErro: 'O iFood recusou.' };
      expect(problemaDaPausaNoCanal(recusada, sp('2026-12-24T18:01:00'))).toBeNull();
      expect(problemaDaPausaNoCanal(recusada, sp('2026-12-24T18:02:00'))).toEqual({ causa: 'recusada', texto: 'O iFood recusou.' });
    });
  });

  it('a loja que reabriu no aplicativo antes do fim: no iFood, na 99, ou na 99 que tinha recusado a pausa por estar fechada; qualquer outra, não', () => {
    for (const texto of [SAIU_DE_LA, SAIU_DA_99, ABERTA_DE_NOVO_NA_99]) {
      expect(pausaReabertaPelaEquipe({ externo_situacao: 'aplicada', externo_erro: texto })).toBe(true);
      expect(pausaReabertaPelaEquipe({ externoSituacao: 'erro', externoErro: texto })).toBe(true);
      expect(pausaReabertaPelaEquipe({ externo_situacao: null, externo_erro: texto })).toBe(false); // vai ao canal de novo
      expect(pausaReabertaPelaEquipe({ externo_situacao: 'reaberta', externo_erro: texto })).toBe(false); // a pausa já acabou
    }
    for (const externo_erro of [null, OUTRA_HORA, ABERTA_LA]) expect(pausaReabertaPelaEquipe({ externo_situacao: 'aplicada', externo_erro })).toBe(false);
    for (const externo_erro of [null, 'O iFood recusou.', FECHADA_NO_APP, DE_FORA_COBRE])
      expect(pausaReabertaPelaEquipe({ externo_situacao: 'erro', externo_erro })).toBe(false);
    expect([pausaReabertaPelaEquipe(null), pausaReabertaPelaEquipe(undefined), pausaReabertaPelaEquipe({})]).toEqual([false, false, false]);
  });

  it('a pausa recusada com a loja já fechada lá: no app da 99, ou por uma pausa de fora que cobre a nossa — e só na recusa', () => {
    for (const texto of [FECHADA_NO_APP, DE_FORA_COBRE]) {
      expect(pausaRecusadaComALojaFechada({ externo_situacao: 'erro', externo_erro: texto })).toBe(true);
      expect(pausaRecusadaComALojaFechada({ externoSituacao: 'erro', externoErro: texto })).toBe(true);
      for (const externo_situacao of ['aplicada', 'reaberta', null]) expect(pausaRecusadaComALojaFechada({ externo_situacao, externo_erro: texto })).toBe(false);
    }
    for (const externo_erro of [null, 'O iFood recusou.', ABERTA_DE_NOVO_NA_99, VINCULO_DA_99_MUDOU_NA_PAUSA])
      expect(pausaRecusadaComALojaFechada({ externo_situacao: 'erro', externo_erro })).toBe(false);
    expect([pausaRecusadaComALojaFechada(null), pausaRecusadaComALojaFechada(undefined)]).toEqual([false, false]);
  });

  it('quem conta os canais parados (o KDS, o Mister, o vigia): a pausa que vale aqui, menos a da loja que reabriu no aplicativo', () => {
    const segue = (canal: string, externo_situacao: string | null, externo_erro: string | null, agora = AS_20) =>
      canalSeguePausado(pausaDaLinha({ canal, ate: ATE, externo_situacao, externo_erro }, agora));
    expect([segue('ifood', 'aplicada', SAIU_DE_LA), segue('food99', 'aplicada', SAIU_DA_99), segue('food99', 'erro', ABERTA_DE_NOVO_NA_99)]).toEqual([false, false, false]);
    // A que não pegou no aplicativo continua contando: quem mostra diz o que houve.
    const outras: [string | null, string | null][] = [
      ['aplicada', null], ['aplicada', OUTRA_HORA], ['aplicada', ABERTA_LA], [null, null], [null, SEM_CONFIRMAR_99],
      ['erro', null], ['erro', 'O iFood recusou.'], ['erro', FECHADA_NO_APP], ['erro', DE_FORA_COBRE],
    ];
    for (const canal of ['ifood', 'food99'])
      for (const [situacao, erro] of outras) expect({ canal, situacao, erro, segue: segue(canal, situacao, erro) }).toEqual({ canal, situacao, erro, segue: true });
    expect(segue('cardapio', null, null)).toBe(true);
    expect([canalSeguePausado(null), canalSeguePausado(undefined), segue('ifood', 'aplicada', null, ATE)]).toEqual([false, false, false]);
  });

  describe('a equipe reabriu o canal naquele dia fechado (`equipeReabriuNoDia`)', () => {
    // A loja da noite (19:00–00:30, vira a meia-noite), fechada em 24/12 e em 31/12.
    const NOITE = [0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, abre: '19:00', fecha: '00:30', ativo: true }));
    const FECHADOS = ['2026-12-24', '2026-12-31'].map((data) => ({ data, dataFim: null, nome: 'Fechada', funcionamento: 'fechada' as const, abre: null, fecha: null, conjunto: 'todos' as const, pausarCanais: true }));
    const linha = (p: Record<string, unknown> = {}) => ({ ate: ATE, pausadoEm: PAUSADO, externoSituacao: 'aplicada', externoErro: null, ...p }) as Parameters<typeof equipeReabriuNoDia>[0];
    const reabriu = (p: Record<string, unknown>, momento = AS_20) => equipeReabriuNoDia(linha(p), '2026-12-24', momento, NOITE, FECHADOS);

    it('tirou à mão a pausa feita no dia: o `ate` some e o `pausado_em` fica', () => {
      expect(reabriu({ ate: null })).toBe(true);
      expect(reabriu({ ate: null, pausadoEm: sp('2026-12-24T10:00:00') })).toBe(true);
      expect(reabriu({ ate: null, pausadoEm: sp('2026-12-25T00:10:00') })).toBe(true); // a madrugada é do dia fechado
      // Pausa de outro dia, ou nenhuma: não é a loja reaberta neste.
      expect(reabriu({ ate: null, pausadoEm: sp('2026-12-23T22:00:00') })).toBe(false);
      expect(reabriu({ ate: null, pausadoEm: sp('2026-12-24T00:10:00') })).toBe(false); // ainda é a noite do 23
      expect(reabriu({ ate: null, pausadoEm: sp('2026-12-31T20:00:00') })).toBe(false); // outro dia fechado
      expect(reabriu({ ate: null, pausadoEm: null })).toBe(false);
    });

    it('a pausa que só terminou guarda o `ate` no passado: não é reabertura', () => {
      expect(reabriu({ ate: sp('2026-12-24T19:30:00') })).toBe(false);
      expect(reabriu({})).toBe(false); // e a que ainda vale, menos ainda
      for (const externoErro of [OUTRA_HORA, ABERTA_LA]) expect(reabriu({ externoErro })).toBe(false);
    });

    it('reabriu a loja no aplicativo: a pausa feita no dia, ou a de antes que ainda cobriria o pedido', () => {
      expect(reabriu({ externoErro: SAIU_DE_LA })).toBe(true);
      expect(reabriu({ externoErro: SAIU_DA_99 })).toBe(true);
      expect(reabriu({ externoSituacao: 'erro', externoErro: ABERTA_DE_NOVO_NA_99 })).toBe(true);
      expect(reabriu({ externoSituacao: 'erro', externoErro: FECHADA_NO_APP })).toBe(false); // continua fechada lá
      expect(reabriu({ externoErro: SAIU_DE_LA, ate: sp('2026-12-24T19:30:00') })).toBe(true); // feita no dia: vale o dia todo
      const daVespera = { externoErro: SAIU_DE_LA, pausadoEm: sp('2026-12-23T22:00:00') };
      expect(reabriu({ ...daVespera, ate: sp('2026-12-24T21:00:00') })).toBe(true);
      expect(reabriu({ ...daVespera, ate: sp('2026-12-24T19:30:00') })).toBe(false); // acabaria antes deste pedido
    });
  });

  describe('a situação da pausa na tela (`externoDaLinha`)', () => {
    it('a pausada no canal diz o texto da conferência, e marca o problema', () => {
      for (const erro of PROBLEMAS_DA_APLICADA)
        expect(externoDaLinha({ externo_situacao: 'aplicada', externo_erro: erro })).toEqual({ situacao: 'aplicada', erro, problema: true });
    });

    it('a loja que reabriu no aplicativo leva a marca dela, sem ser problema; a pausa certa segue como sempre foi', () => {
      for (const erro of [SAIU_DE_LA, SAIU_DA_99])
        expect(externoDaLinha({ externo_situacao: 'aplicada', externo_erro: erro })).toStrictEqual({ situacao: 'aplicada', erro, reaberto: true });
      expect(externoDaLinha({ externo_situacao: 'erro', externo_erro: ABERTA_DE_NOVO_NA_99 })).toStrictEqual({ situacao: 'erro', erro: ABERTA_DE_NOVO_NA_99, reaberto: true });
      for (const externo_erro of [null, undefined, ''])
        expect(externoDaLinha({ externo_situacao: 'aplicada', externo_erro })).toStrictEqual({ situacao: 'aplicada', erro: null });
    });

    it('a que o canal não confirma há mais de 10 minutos segue "pausando", com o texto e a marca', () => {
      for (const erro of PROBLEMAS_SEM_SITUACAO)
        expect(externoDaLinha({ externo_situacao: null, externo_erro: erro })).toEqual({ situacao: 'pausando', erro, problema: true });
    });

    it('a falha de agora, a 99 que não abriu e a loja parada lá: o texto, sem a marca', () => {
      for (const erro of SEM_PROBLEMA) expect(externoDaLinha({ externo_situacao: null, externo_erro: erro })).toStrictEqual({ situacao: 'pausando', erro });
    });

    it('a recusa continua como era: "erro" já é problema, sem outra marca — só a da loja que já está fechada lá diz que ela está parada', () => {
      for (const erro of ['O iFood recusou.', OUTRA_HORA]) expect(externoDaLinha({ externo_situacao: 'erro', externo_erro: erro })).toStrictEqual({ situacao: 'erro', erro });
      for (const erro of [FECHADA_NO_APP, DE_FORA_COBRE])
        expect(externoDaLinha({ externo_situacao: 'erro', externo_erro: erro })).toStrictEqual({ situacao: 'erro', erro, parado: true });
    });

    it('nunca duas marcas juntas, e a marca que não vale não vem como `false`', () => {
      const textos = [...PROBLEMAS_DA_APLICADA, ...PROBLEMAS_SEM_SITUACAO, ...SEM_PROBLEMA, ...TEXTOS_DA_LOJA_REABERTA, FECHADA_NO_APP, DE_FORA_COBRE, 'O iFood recusou.'];
      for (const externo_situacao of ['aplicada', 'erro', null, 'reaberta'])
        for (const externo_erro of textos) {
          const { situacao, erro, ...marcas } = externoDaLinha({ externo_situacao, externo_erro });
          expect({ situacao, erro, marcas: Object.values(marcas) }).toEqual({ situacao, erro, marcas: Object.keys(marcas).length ? [true] : [] });
        }
    });

    it('vai junto na pausa que a API devolve, com os nomes do Drizzle também', () => {
      const linha = { canal: 'ifood', ate: ATE, motivo: 'outro', externoSituacao: 'aplicada', externoErro: OUTRA_HORA };
      expect(pausaDaLinha(linha, AS_20)?.externo).toEqual({ situacao: 'aplicada', erro: OUTRA_HORA, problema: true });
    });

    it('a marca da tela e o aviso à equipe concordam em toda linha que não é recusa (V74)', () => {
      const textos = [...PROBLEMAS_DA_APLICADA, ...PROBLEMAS_SEM_SITUACAO, ...SEM_PROBLEMA, ...TEXTOS_DA_LOJA_REABERTA, FECHADA_NO_APP, DE_FORA_COBRE];
      for (const canal of ['ifood', 'food99'])
        for (const externo_situacao of ['aplicada', null])
          for (const externo_erro of textos) {
            const linha = { canal, ate: ATE, pausado_em: PAUSADO, externo_situacao, externo_erro };
            const [marca, aviso] = [externoDaLinha(linha).problema === true, problemaDaPausaNoCanal(linha, AS_20) !== null];
            expect({ externo_situacao, externo_erro, marca }).toEqual({ externo_situacao, externo_erro, marca: aviso });
          }
    });
  });

  describe('a reabertura na tela (`reaberturaDaLinha`)', () => {
    // A pausa acabou às 00:30 e o canal ainda tem a do Regem; o relógio está às 00:31.
    const AS_00_31 = sp('2026-12-25T00:31:00');
    const acabou = { canal: 'ifood', ate: ATE, externo_id: 'pausa-1' };
    const reabertura = (p: Record<string, unknown>) => reaberturaDaLinha({ ...acabou, ...p }, AS_00_31);

    it('com a situação ainda "aplicada", o texto da conferência não aparece: ele mandaria FECHAR a loja que está reabrindo', () => {
      for (const externo_erro of [OUTRA_HORA, ABERTA_LA, SAIU_DE_LA, SAIU_DA_99])
        expect(reabertura({ externo_situacao: 'aplicada', externo_erro })).toEqual({ situacao: 'reabrindo', erro: null });
      expect(reabertura({ externoSituacao: 'aplicada', externoErro: OUTRA_HORA })).toEqual({ situacao: 'reabrindo', erro: null });
      expect(reabertura({ externo_situacao: 'aplicada', externo_erro: null })).toEqual({ situacao: 'reabrindo', erro: null });
    });

    it('nem com a situação nula, quando a pausa acabou sem o canal confirmar: o texto também é da pausa', () => {
      const tentativa = 'tentativa:1798146001000:1798169400000:-';
      for (const externo_erro of [...PROBLEMAS_SEM_SITUACAO, PARADA_NA_99, PARADA_NO_IFOOD]) {
        expect(reabertura({ externo_situacao: null, externo_erro })).toEqual({ situacao: 'reabrindo', erro: null });
        expect(reabertura({ externo_situacao: null, externo_erro, externo_id: tentativa })).toEqual({ situacao: 'conferindo', erro: null });
      }
    });

    it('o erro que É da reabertura continua aparecendo', () => {
      expect(reabertura({ canal: 'food99', externo_situacao: null, externo_erro: FALHA_DE_AGORA })).toEqual({ situacao: 'reabrindo', erro: FALHA_DE_AGORA });
      const conferindo = 'não deu para conferir na 99 agora se a pausa do Regem ficou lá — o Regem tenta de novo.';
      expect(reabertura({ canal: 'food99', externo_situacao: null, externo_erro: conferindo, externo_id: 'tentativa:1798146001000:-:4' })).toEqual({
        situacao: 'conferindo',
        erro: conferindo,
      });
      const recusou = 'A loja está FECHADA no app da 99: abra a loja lá.';
      expect(reabertura({ canal: 'food99', externo_situacao: 'erro', externo_erro: recusou })).toEqual({ situacao: 'erro', erro: recusou });
      expect(reabertura({ externo_situacao: 'erro', externo_erro: null })).toEqual({ situacao: 'erro', erro: 'O canal não reabriu.' });
    });

    it('sem o que mostrar: a pausa ainda valendo, o cardápio, o canal que nunca pausou, e a confirmação depois de 10 minutos', () => {
      expect(reabertura({ ate: sp('2026-12-25T00:32:00'), externo_situacao: 'aplicada' })).toBeNull();
      expect(reabertura({ canal: 'cardapio', externo_situacao: 'aplicada' })).toBeNull();
      expect(reabertura({ externo_id: null, externo_situacao: 'erro', externo_erro: 'O iFood recusou.' })).toBeNull();
      expect(reabertura({ externo_situacao: 'reaberta', updated_at: sp('2026-12-25T00:21:00') })).toEqual({ situacao: 'reaberta', erro: null });
      expect(reabertura({ externo_situacao: 'reaberta', updated_at: sp('2026-12-25T00:20:59') })).toBeNull();
    });
  });

  // A nuvem e o CI rodam em UTC; o servidor da loja, em São Paulo. `process.env.TZ` trocado dentro do jest não muda o `Date`: a
  // conta roda num processo de verdade, um por fuso, e a `hora` prova que ele estava mesmo naquele fuso.
  it.each([
    ['UTC', 12],
    ['America/Sao_Paulo', 9],
  ])('as horas dos textos são as da loja, seja qual for o fuso do processo: %s', (fuso, hora) => {
    const conta = `
      const p = require('./src/common/pausa-do-canal');
      const ate = new Date('2026-12-25T03:30:00Z');
      const agora = new Date('2026-12-24T23:00:00Z');
      const externo_erro = p.textoDaPausaComOutraHora({ inicio: new Date('2026-12-25T00:00:01Z'), fim: new Date('2026-12-25T06:30:00Z'), ate });
      return {
        hora: new Date('2026-12-24T12:00:00Z').getHours(),
        problema: p.problemaDaPausaNoCanal({ canal: 'ifood', ate, externo_situacao: 'aplicada', externo_erro }, agora),
        deFora: [new Date('2026-12-25T02:10:00Z'), ate].map((fim) => p.textoDaPausaDeForaQueCobre(fim, agora)),
      };`;
    const saida = execFileSync(process.execPath, ['-r', 'ts-node/register/transpile-only', '-p', `JSON.stringify((() => {${conta}})())`], {
      cwd: join(__dirname, '../..'),
      env: { ...process.env, TZ: fuso },
      encoding: 'utf8',
    });
    expect(JSON.parse(saida)).toEqual({
      hora,
      problema: { causa: 'outra_hora', texto: OUTRA_HORA },
      deFora: [DE_FORA_COBRE, DE_FORA_COBRE.replace('até 23:10', 'até amanhã às 00:30')],
    });
  });
});
