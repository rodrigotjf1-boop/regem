import {
  PREFIXO_DO_PONTO_DO_MES,
  TEXTOS_DO_PONTO_DO_MES,
  botoesDoPontoDoMes,
  competenciaDoAviso,
  contadorDoAviso,
  finalDoWhatsapp,
  lerBotaoDoPontoDoMes,
  linhaDasPendencias,
  naJanelaDoPontoDoMes,
  nomeDoMes,
  nomeDoPdfDoPonto,
  periodoDoMes,
  textoDoPontoDoMes,
  horasEscritas,
  linhaDaLojaDaSecullum,
  temArquivoDoRegem,
  textoDoPontoDoMesComSecullum,
} from './mister-ponto-do-mes';

// M3e parte 2 — o arquivo do ponto do mês pelo Mister. As regras puras: a janela, o texto, os botões e o nome do PDF.

const AVISO = '0f8fad5b-d9cb-469f-a165-70867728950e';
// O relógio da loja é o de Brasília (UTC−3): 06:00 da loja = 09:00 UTC.
const loja = (dataHora: string) => new Date(`${dataHora}-03:00`);

describe('o arquivo do ponto do mês do Mister (M3e parte 2) — as regras', () => {
  it('o mês e o período: o nome do mês, o último dia de cada mês (e o fevereiro bissexto)', () => {
    expect(nomeDoMes('2026-10-01')).toBe('outubro');
    expect(nomeDoMes('2026-03-01')).toBe('março');
    expect(periodoDoMes('2026-10-01')).toBe('1 a 31/10');
    expect(periodoDoMes('2026-11-01')).toBe('1 a 30/11');
    expect(periodoDoMes('2026-02-01')).toBe('1 a 28/02');
    expect(periodoDoMes('2028-02-01')).toBe('1 a 29/02');
  });

  it('a competência é o mês anterior no relógio da loja (janeiro olha dezembro do ano anterior)', () => {
    expect(competenciaDoAviso(loja('2026-11-01T06:00:00'))).toBe('2026-10-01');
    expect(competenciaDoAviso(loja('2027-01-01T06:00:00'))).toBe('2026-12-01');
    // 01:30 UTC do dia 1 ainda é o último dia do mês na loja: a competência é a do mês anterior a ESSE.
    expect(competenciaDoAviso(new Date('2026-11-01T01:30:00Z'))).toBe('2026-09-01');
  });

  it('a janela: do dia 1 às 06:00 da loja até o fim do dia 5', () => {
    expect(naJanelaDoPontoDoMes(loja('2026-11-01T05:59:00'))).toBe(false);
    expect(naJanelaDoPontoDoMes(loja('2026-11-01T06:00:00'))).toBe(true);
    expect(naJanelaDoPontoDoMes(loja('2026-11-03T02:00:00'))).toBe(true);
    expect(naJanelaDoPontoDoMes(loja('2026-11-05T23:59:00'))).toBe(true);
    expect(naJanelaDoPontoDoMes(loja('2026-11-06T00:00:00'))).toBe(false);
    expect(naJanelaDoPontoDoMes(loja('2026-10-31T23:00:00'))).toBe(false);
    // 08:00 UTC do dia 1 = 05:00 da loja: ainda não.
    expect(naJanelaDoPontoDoMes(new Date('2026-11-01T08:00:00Z'))).toBe(false);
  });

  it('as pendências: ninguém, uma pessoa, mais dias e mais pessoas', () => {
    expect(linhaDasPendencias([])).toBe('nenhuma pendência');
    expect(linhaDasPendencias([{ nome: 'Bruno Dias', dias: [] }])).toBe('nenhuma pendência');
    expect(linhaDasPendencias([{ nome: 'Bruno Dias', dias: [{ data: '2026-10-28' }] }])).toBe('1 pendente (Bruno Dias, 28/10)');
    expect(linhaDasPendencias([{ nome: 'Bruno Dias', dias: [{ data: '2026-10-28' }, { data: '2026-10-29' }, { data: '2026-10-30' }] }])).toBe(
      '1 pendente (Bruno Dias, 28/10 e mais 2 dias)',
    );
    const quatro = ['Ana', 'Bia', 'Caio', 'Davi'].map((nome, i) => ({ nome, dias: [{ data: `2026-10-0${i + 1}` }] }));
    expect(linhaDasPendencias(quatro)).toBe('4 pendentes (Ana, 01/10; Bia, 02/10; Caio, 03/10 e mais 1 pessoa)');
  });

  it('o texto do aviso: o mês, a empresa, o período, as pendências e o responsável pelo final do WhatsApp (nunca o número)', () => {
    const base = { tenantId: 't', empresa: 'Mister Burger', competencia: '2026-10-01', totalColaboradores: 14, pendencias: [{ nome: 'Bruno Dias', dias: [{ data: '2026-10-28' }] }] };
    const com = textoDoPontoDoMes({ ...base, contador: { id: 'c', nome: 'Juliana Prado', whatsapp: '+55 (21) 99876-7788' } });
    expect(com.titulo).toBe('Ponto de outubro · Mister Burger (1 a 31/10)');
    expect(com.detalhe).toBe(
      '14 colaboradores · 1 pendente (Bruno Dias, 28/10).\n\nEnvio à contabilidade? Juliana Prado (WhatsApp final 7788).',
    );
    expect(com.detalhe).not.toContain('99876');
    const sem = textoDoPontoDoMes({ ...base, totalColaboradores: 1, contador: null });
    expect(sem.detalhe).toMatch(/^1 colaborador · 1 pendente/);
    expect(sem.detalhe).toContain('cadastre o responsável em Pessoas › Gerenciamento de ponto');
    expect(finalDoWhatsapp('5521998767788')).toBe('7788');
  });

  it('os botões: "Enviar ao contador" só com o responsável; "Ver antes" sempre; o que não é do ponto não se lê', () => {
    // Rodada 7, MIS-I-10 (ERR-661): o "Enviar ao contador" leva o contador que o aviso mostrou (o id e o final).
    const CONTADOR = { id: 'c0c0c0c0-0000-4000-8000-000000000009', final: '7788' };
    expect(botoesDoPontoDoMes(AVISO, CONTADOR)).toEqual([
      { id: `pmes:enviar:${AVISO}:${CONTADOR.id}:7788`, titulo: 'Enviar ao contador' },
      { id: `pmes:ver:${AVISO}`, titulo: 'Ver antes' },
    ]);
    expect(botoesDoPontoDoMes(AVISO, null)).toEqual([{ id: `pmes:ver:${AVISO}`, titulo: 'Ver antes' }]);
    // O título cabe no botão da Meta (até 20 letras).
    for (const b of botoesDoPontoDoMes(AVISO, CONTADOR)) expect(b.titulo.length).toBeLessThanOrEqual(20);
    expect(botoesDoPontoDoMes(AVISO, CONTADOR)[0].id.startsWith(PREFIXO_DO_PONTO_DO_MES)).toBe(true);
    expect(lerBotaoDoPontoDoMes(`pmes:enviar:${AVISO}:${CONTADOR.id}:7788`)).toEqual({ acao: 'enviar', avisoId: AVISO, contadorId: CONTADOR.id, final: '7788' });
    // O botão antigo (sem o contador) ainda se lê — e o toque não manda (o responsável pode ter mudado).
    expect(lerBotaoDoPontoDoMes(`pmes:enviar:${AVISO}`)).toEqual({ acao: 'enviar', avisoId: AVISO, contadorId: null, final: null });
    expect(lerBotaoDoPontoDoMes(`pmes:ver:${AVISO.toUpperCase()}`)).toEqual({ acao: 'ver', avisoId: AVISO, contadorId: null, final: null });
    for (const torto of [`pmes:apagar:${AVISO}`, `pmes:enviar:${AVISO}x`, 'pmes:enviar:1', `rec:pub:${AVISO}`, `pmes:enviar:${AVISO}:${CONTADOR.id}:77`, '', null]) expect(lerBotaoDoPontoDoMes(torto)).toBeNull();
    expect(contadorDoAviso({ contadorId: CONTADOR.id, contadorFinal: '7788' })).toEqual(CONTADOR);
    expect(contadorDoAviso({ contadorId: CONTADOR.id })).toBeNull();
  });

  it('o nome do PDF e as frases', () => {
    expect(nomeDoPdfDoPonto('2026-10-01', 'Mister Burger')).toBe('Espelho de ponto · outubro 2026 · Mister Burger.pdf');
    expect(nomeDoPdfDoPonto('2026-10-01', 'A/B "C" Ltda')).toBe('Espelho de ponto · outubro 2026 · A B C Ltda.pdf');
    expect(TEXTOS_DO_PONTO_DO_MES.enviado('Juliana Prado', '06:04', '2026-10-01')).toBe(
      'Enviado às 06:04 para Juliana Prado. Fica no fechamento de outubro, em Pessoas › Gerenciamento de ponto.',
    );
    // O caminho do menu que as frases mandam seguir (V65): "Pessoas › Gerenciamento de ponto".
    for (const t of [TEXTOS_DO_PONTO_DO_MES.semContador, TEXTOS_DO_PONTO_DO_MES.naoVale, TEXTOS_DO_PONTO_DO_MES.verAntes('2026-10-01')])
      expect(t).toContain('Pessoas › Gerenciamento de ponto');
  });

  // PS-11 (parte 2 do ponto oficial, 19/12/2026): nas lojas da Secullum, o resumo do mês da Secullum no lugar do arquivo do
  // Regem — as horas do cálculo, nada em R$; sem cálculo, "ainda não chegou" (nunca zero); a decisão é por loja.
  it('PS-11: o resumo da Secullum por loja — as horas, o parcial, o que não chegou e a loja sem ninguém ligado', () => {
    expect(horasEscritas(18_600)).toBe('310 h');
    expect(horasEscritas(109_230)).toBe('1.820 h 30 min');
    expect(horasEscritas(450)).toBe('7 h 30 min');
    expect(horasEscritas(45)).toBe('45 min');
    const horas = { normais: 18_600, noturnas: 600, extras: 450 };
    expect(linhaDaLojaDaSecullum({ nome: 'Centro', pessoas: 6, comCalculo: 6, horas }, '2026-01-01')).toBe(
      '• Centro: 6 pessoas · 310 h normais · 7 h 30 min extras · 10 h noturnas.',
    );
    expect(linhaDaLojaDaSecullum({ nome: 'Centro', pessoas: 6, comCalculo: 2, horas }, '2026-01-01')).toBe(
      '• Centro: 2 de 6 pessoas · 310 h normais · 7 h 30 min extras · 10 h noturnas — o cálculo das outras 4 ainda não chegou.',
    );
    expect(linhaDaLojaDaSecullum({ nome: 'Centro', pessoas: 2, comCalculo: 1, horas }, '2026-01-01')).toContain('— o cálculo da outra ainda não chegou.');
    // Sem cálculo nenhum: "ainda não chegou" — nunca "0 h".
    const semCalculo = linhaDaLojaDaSecullum({ nome: 'Centro', pessoas: 6, comCalculo: 0, horas: null }, '2026-01-01');
    expect(semCalculo).toBe('• Centro: o resumo de janeiro ainda não chegou ao Regem.');
    expect(semCalculo).not.toMatch(/\b0 h\b|0 min/);
    expect(linhaDaLojaDaSecullum({ nome: 'Praia', pessoas: 0, comCalculo: 0, horas: null }, '2026-01-01')).toBe(
      '• Praia: ninguém da loja está na Secullum pelo CPF.',
    );
    // A lista de pessoas da Secullum nunca chegou: "não li" nunca vira "ninguém".
    expect(linhaDaLojaDaSecullum({ nome: 'Praia', pessoas: null, comCalculo: 0, horas: null }, '2026-01-01')).toBe(
      '• Praia: o resumo de janeiro ainda não chegou ao Regem.',
    );
  });

  it('PS-11: o aviso da empresa com lojas na Secullum — só da Secullum (sem arquivo do Regem) e as duas (o arquivo do Regem com o contador)', () => {
    const secullum = [{ nome: 'Centro', pessoas: 6, comCalculo: 6, horas: { normais: 18_600, noturnas: 600, extras: 450 } }];
    const so = textoDoPontoDoMesComSecullum({ empresa: 'Burger', competencia: '2026-01-01', regem: null, secullum });
    expect(so).toEqual({
      titulo: 'Ponto de janeiro · Burger (1 a 31/01)',
      detalhe: 'Pela Secullum (o arquivo oficial do ponto destas lojas sai da Secullum):\n• Centro: 6 pessoas · 310 h normais · 7 h 30 min extras · 10 h noturnas.',
    });
    expect(so.detalhe).not.toMatch(/R\$|contabilidade|AFD|AEJ/);
    const regem = {
      tenantId: 't',
      empresa: 'Burger',
      competencia: '2026-01-01',
      totalColaboradores: 3,
      pendencias: [],
      contador: { id: 'c', nome: 'Contabilidade Silva', whatsapp: '+55 11 98888-1234' },
    };
    const as2 = textoDoPontoDoMesComSecullum({ empresa: 'Burger', competencia: '2026-01-01', regem, secullum });
    expect(as2.detalhe).toBe(
      'Lojas do ponto do Regem: 3 colaboradores · nenhuma pendência.\n\n' +
        'Pela Secullum (o arquivo oficial do ponto destas lojas sai da Secullum):\n• Centro: 6 pessoas · 310 h normais · 7 h 30 min extras · 10 h noturnas.\n\n' +
        'O arquivo do Regem vai à contabilidade? Contabilidade Silva (WhatsApp final 1234).',
    );
    expect(as2.detalhe).not.toContain('98888');
    // Os botões e o PDF só com o arquivo do Regem: o aviso só da Secullum não tem; o aviso antigo (sem a marca) tem.
    expect(temArquivoDoRegem({ arquivoDoRegem: false })).toBe(false);
    expect(temArquivoDoRegem({ arquivoDoRegem: true })).toBe(true);
    expect(temArquivoDoRegem({})).toBe(true);
  });
});
