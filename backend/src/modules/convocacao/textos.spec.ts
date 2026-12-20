import {
  antecedenciaDoTurno,
  corpoDoAviso,
  CORPO_DO_MODELO_TURNO_DISPONIVEL,
  CUSTO_DO_AVISO,
  detalheDeQuemRecebe,
  diaComAno,
  faixaDaOferta,
  fraseDaResposta,
  horaNoFusoDaLoja,
  horarioComIntervalo,
  motivoDoAviso,
  ninguemRecebe,
  NOTA_DE_QUEM_RECEBE,
  payloadsDoAviso,
  previaDaMensagem,
  rodapeDaOferta,
  textoDoPrazo,
  variaveisDoAviso,
  // fase 7
  antecedenciaNaGaveta,
  avisoDepoisDeDesmarcar,
  avisoDoCanalDaConvocacao,
  avisoDoDesmarcar,
  avisoDoFimDoPrazo,
  botaoDeConvocar,
  CORPO_DO_MODELO_CONVOCACAO,
  CORPO_DO_MODELO_CONVOCACAO_AVISO,
  corpoDaConvocacao,
  detalheDaLinha,
  detalheNaPagina,
  diaDoHistorico,
  estadoDepoisDeConvocar,
  EVENTO_LIDA,
  EVENTO_SEM_RESPOSTA,
  eventoAceita,
  eventoAceitaJaNaEscala,
  eventoDesmarcada,
  eventoEntregue,
  eventoMandada,
  eventoMotivo,
  eventoNaoAceita,
  FRASE_CONVOCACAO_DESMARCADA,
  FRASE_PRAZO_TERMINOU,
  fraseDaRespostaDaConvocacao,
  LINHA_DO_PRAZO,
  linhaDaRepeticao,
  linhaDoDesmarcar,
  listaDeDias,
  motivoDaConvocacao,
  motivoNaoDestrava,
  MOTIVOS_DO_DESMARCAR,
  naoPodeSerConvocado,
  NOTA_DA_MENSAGEM_DA_CONVOCACAO,
  O_REGEM_RECUSA_A_ANTECEDENCIA,
  payloadsDaConvocacao,
  perguntaDoMotivo,
  prazoPorExtenso,
  quemDissePodeNaGaveta,
  recusaPelaAntecedencia,
  resumoDepoisDeConvocar,
  ROTULOS_DAS_SITUACOES,
  rotuloDaLinha,
  situacaoNaPagina,
  textoDoAvisoDaConvocacao,
  textoDoDesmarcar,
  tudoCertoParaConvocar,
  VAZIO_DAS_CONVOCACOES,
  valorDaNoite,
  variaveisDaConvocacao,
  variaveisDoAvisoDaConvocacao,
  type TextoDaConvocacao,
} from './textos';
import { lerToqueDaConvocacao, lerToqueDaOferta, pareceToqueDaOferta, pareceToqueDoTrabalhador } from './resposta-pelo-whatsapp';

// OS TEXTOS DO TURNO OFERECIDO (contratação, frente 3, fase 6): cada frase que o protótipo mostra, LITERAL
// (`mockups/regem-contratacao-intermitente.html`, aba "Convocação", A:37 e A:63–106), e as contas da antecedência pelo dia da
// loja. Funções puras — sem banco.

const TURNO = { loja: 'Burger da Praça · Centro', data: '2027-01-23', inicio: '19:00', fim: '03:00', funcao: 'Atendente de salão' };

describe('turno oferecido · os textos do protótipo', () => {
  it('a gaveta: o dia, o horário com o intervalo, o prazo, quem recebe, a nota, o custo e o rodapé (A:63–90)', () => {
    expect(diaComAno('2027-01-30')).toBe('sáb., 30/01/2027');
    expect(horarioComIntervalo({ inicio: '19:00', fim: '03:00', pausaInicio: '21:00', pausaFim: '22:00' })).toBe(
      '19h às 3h, com 1 h de intervalo (21h às 22h)',
    );
    expect(horarioComIntervalo({ inicio: '19:00', fim: '03:00' })).toBe('19h às 3h');
    expect(textoDoPrazo('2027-01-30')).toEqual({
      texto:
        'Ofereça com pelo menos 5 dias corridos: até 2 dias para a base dizer se pode e os 3 dias corridos da convocação. ' +
        'Para sáb., 30/01: oferecer até seg., 25/01 e convocar até qua., 27/01.',
      oferecerAte: '2027-01-25',
      convocarAte: '2027-01-27',
    });
    expect(detalheDeQuemRecebe('Atendente de salão', true)).toBe('intermitente · atendente de salão · o WhatsApp da admissão');
    expect(NOTA_DE_QUEM_RECEBE).toBe(
      'Só quem já é intermitente da loja, com a função no contrato. Não recebe quem não pode pegar o turno: quem está no mês ' +
        'de férias, ou o menor de 18 num turno que passa das 22h.',
    );
    expect(previaDaMensagem({ ...TURNO, data: '2027-01-30' })).toBe(
      '📅 Turno disponível · Burger da Praça · Centro\nsáb., 30/01, 19h às 3h · atendente de salão\n' +
        'Você pode? Isso ainda não é a convocação.',
    );
    expect(CUSTO_DO_AVISO).toBe(
      'Vai pelo número principal da loja, como modelo de mensagem da Meta (a dona do WhatsApp). cerca de R$ 0,04 por aviso se ' +
        'a Meta aceitar como mensagem de serviço; como marketing, cerca de R$ 0,32. A categoria e o valor ficam a confirmar.',
    );
    expect(rodapeDaOferta(1)).toBe('O aviso sai para 1 pessoa.');
    expect(rodapeDaOferta(3)).toBe('O aviso sai para 3 pessoas.');
  });

  it('a antecedência pelo dia da loja: 5 ou mais = ✓; 3 ou 4 = oferece; menos de 3 = recusa com a frase', () => {
    expect(antecedenciaDoTurno('2027-01-20', '2027-01-30')).toEqual({ dias: 10, ok: true, texto: '10 dias corridos', frase: null });
    expect(antecedenciaDoTurno('2027-01-25', '2027-01-30')).toMatchObject({ dias: 5, ok: true });
    expect(antecedenciaDoTurno('2027-01-26', '2027-01-30')).toMatchObject({ dias: 4, ok: 'aviso', frase: null });
    expect(antecedenciaDoTurno('2027-01-27', '2027-01-30')).toMatchObject({ dias: 3, ok: 'aviso', frase: null });
    expect(antecedenciaDoTurno('2027-01-28', '2027-01-30')).toEqual({
      dias: 2,
      ok: false,
      texto: '2 dias corridos',
      frase: 'Faltam 2 dias corridos. A convocação precisa de pelo menos 3.',
    });
    expect(antecedenciaDoTurno('2027-01-29', '2027-01-30').frase).toBe('Falta 1 dia corrido. A convocação precisa de pelo menos 3.');
    expect(antecedenciaDoTurno('2027-01-30', '2027-01-30').frase).toBe('O turno é hoje. A convocação precisa de pelo menos 3 dias corridos.');
    expect(antecedenciaDoTurno('2027-01-31', '2027-01-30').frase).toBe('Este turno já passou.');
    // a virada do ano e o fevereiro curto contam dia a dia
    expect(antecedenciaDoTurno('2026-12-30', '2027-01-02').dias).toBe(3);
    expect(antecedenciaDoTurno('2027-02-26', '2027-03-01').dias).toBe(3);
  });

  it('o modelo da Meta: o corpo do protótipo (A:96–99), sem variável no começo nem no fim, nem duas coladas, e as 4 variáveis', () => {
    expect(corpoDoAviso(TURNO)).toBe(
      '📅 Turno disponível\nBurger da Praça · Centro\nQuando: sáb., 23/01, 19h às 3h · atendente de salão\nVocê pode? Isso ' +
        'ainda não é a convocação: se a loja precisar, ela convoca com 3 dias de antecedência, e você responde de novo.',
    );
    expect(CORPO_DO_MODELO_TURNO_DISPONIVEL).not.toMatch(/^\{\{|\}\}$/);
    // Colada também é só espaço ou quebra de linha entre duas (a regra do `validarCorpoTemplate`, que trava o envio à Meta).
    expect(CORPO_DO_MODELO_TURNO_DISPONIVEL).not.toMatch(/\{\{\s*\d+\s*\}\}\s*\{\{\s*\d+\s*\}\}/);
    expect(CORPO_DO_MODELO_TURNO_DISPONIVEL.match(/\{\{\d\}\}/g)).toEqual(['{{1}}', '{{2}}', '{{3}}', '{{4}}']);
    // a Meta recusa variável com quebra de linha, tabulação ou mais de 4 espaços: tudo vira um espaço
    expect(variaveisDoAviso({ ...TURNO, loja: 'Loja\n\tdo    Centro', funcao: '' })).toEqual([
      'Loja do Centro',
      'sáb., 23/01',
      '19h às 3h',
      'colaborador',
    ]);
  });

  it('a resposta da pessoa: as frases do "Posso" e do "Não posso" (A:101, A:106)', () => {
    expect(fraseDaResposta('posso', TURNO)).toBe(
      'Anotado: você pode no sáb., 23/01, das 19h às 3h. Se a loja convocar, chega outra mensagem, com o "Aceito" e o ' +
        '"Não aceito".',
    );
    expect(fraseDaResposta('nao_posso', TURNO)).toBe('Tudo bem, anotado. Isso não muda nada no seu contrato.');
  });

  it('a faixa da Escala depois de oferecer (A:37), com a hora no fuso da loja', () => {
    const as1020 = new Date('2027-01-18T13:20:00Z'); // 10h20 em São Paulo
    expect(horaNoFusoDaLoja(as1020, 'America/Sao_Paulo')).toBe('10h20');
    expect(horaNoFusoDaLoja(new Date('2027-01-18T13:00:00Z'), null)).toBe('10h');
    expect(horaNoFusoDaLoja(as1020, 'America/Manaus')).toBe('9h20');
    expect(horaNoFusoDaLoja(as1020, 'Fuso/Que_Nao_Existe')).toBe('10h20');
    expect(faixaDaOferta(['Ana Lima'], '10h20', 0)).toBe(
      'O aviso saiu para 1 pessoa (Ana Lima) às 10h20. As respostas aparecem aqui no turno e em Pessoas › Contratação › ' +
        'Convocações.',
    );
    // fora do protótipo: o que não saiu pelo WhatsApp da loja
    expect(faixaDaOferta(['Ana Lima', 'Rui Costa'], '10h20', 1)).toBe(
      'O aviso saiu para 2 pessoas (Ana Lima, Rui Costa) às 10h20. As respostas aparecem aqui no turno e em Pessoas › ' +
        'Contratação › Convocações. 1 aviso não saiu pelo WhatsApp da loja: mande pelo seu WhatsApp.',
    );
    expect(faixaDaOferta([], '10h20', 2)).toBe('2 avisos não saíram pelo WhatsApp da loja: mande pelo seu WhatsApp.');
  });

  it('fora do protótipo: ninguém para avisar e o motivo de cada aviso que não saiu', () => {
    expect(ninguemRecebe('Atendente de salão')).toBe(
      'Ninguém recebe o aviso: a loja não tem intermitente com a função atendente de salão no contrato que possa pegar este turno.',
    );
    expect(motivoDoAviso('enviado', 'Ana Lima')).toBeNull();
    expect(motivoDoAviso('reservado', 'Ana Lima')).toBeNull();
    expect(motivoDoAviso('sem_telefone', 'Ana Lima')).toBe('A ficha não tem um celular que sirva: o aviso não saiu.');
    expect(motivoDoAviso('equipe_na_conversa', 'Ana Lima')).toBe(
      'A equipe está na conversa com Ana: o aviso não saiu pelo WhatsApp da loja. Mande pelo seu WhatsApp.',
    );
    expect(motivoDoAviso('sem_modelo', 'Ana Lima', 'qr')).toContain('conexão por QR Code');
    expect(motivoDoAviso('sem_modelo', 'Ana Lima', 'sem_whatsapp')).toBe('A loja não tem o WhatsApp ligado ao Regem: mande pelo seu WhatsApp.');
    expect(motivoDoAviso('sem_modelo', 'Ana Lima', 'modelo_pendente')).toBe(
      'O modelo do aviso ainda espera a aprovação da Meta, e Ana não falou com a loja nas últimas 24 horas. Mande pelo seu WhatsApp.',
    );
    expect(motivoDoAviso('falhou', 'Ana Lima')).toBe('O WhatsApp da loja não respondeu: o aviso não saiu. Mande pelo seu WhatsApp.');
  });

  it('o toque dos botões: o payload volta inteiro e só ele é lido (outro botão, texto ou id fora do formato: nulo)', () => {
    const id = '0b6f7a52-3c1d-4e8f-9a2b-5c6d7e8f9a0b';
    const { posso, naoPosso } = payloadsDoAviso(id);
    expect(posso).toBe(`of:${id}:p`);
    expect(naoPosso).toBe(`of:${id}:n`);
    expect(lerToqueDaOferta(posso)).toEqual({ avisoId: id, resposta: 'posso' });
    expect(lerToqueDaOferta(naoPosso)).toEqual({ avisoId: id, resposta: 'nao_posso' });
    expect(lerToqueDaOferta(` ${posso.toUpperCase()} `)).toEqual({ avisoId: id, resposta: 'posso' });
    for (const outro of ['Posso', 'of:123:p', `of:${id}:x`, `cv:${id}:p`, `of:${id}:p:extra`, '', null, undefined, 42])
      expect(lerToqueDaOferta(outro)).toBeNull();
    expect(pareceToqueDaOferta(posso)).toBe(true);
    expect(pareceToqueDaOferta('Posso')).toBe(false);
    expect(pareceToqueDaOferta(null)).toBe(false);
  });
});

// A CONVOCAÇÃO (fase 7): cada frase do protótipo, LITERAL (aba "Convocação", seções 3 a 6 — A:111–159, A:143–148, A:180–195,
// A:200–259, A:270–277), com o instante convertido no fuso da loja (São Paulo, UTC−3). O que não está no protótipo é conferido
// também, marcado no nome do teste.
const SP = 'America/Sao_Paulo';
/** O instante de "qua., 20/01/2027, 10h40" em São Paulo (13h40 no horário universal). */
const em = (iso: string) => new Date(iso);

describe('convocação · os textos do protótipo (fase 7)', () => {
  const CONV: TextoDaConvocacao = {
    loja: 'Burger da Praça · Centro',
    data: '2027-01-23',
    inicio: '19:00',
    fim: '03:00',
    pausaInicio: '21:00',
    pausaFim: '22:00',
    funcao: 'Atendente de salão',
    horaDiaCentavos: 5000,
    horaNoiteCentavos: null,
    diaUtil: '2027-01-21',
  };

  it('a mensagem da convocação (A:143–147), as 7 variáveis do modelo e a hora da noite; o modelo segue as regras da Meta', () => {
    expect(corpoDaConvocacao(CONV)).toBe(
      '📋 Convocação · Burger da Praça · Centro\n' +
        'Turno: sáb., 23/01/2027, das 19h às 3h, com 1 h de intervalo (21h às 22h).\n' +
        'Função: atendente de salão.\n' +
        'Hora: R$ 50,00; das 22h às 5h, a hora tem 52 min 30 s e vale 20% a mais.\n' +
        'Responda até o fim de qui., 21/01 (1 dia útil). Sem resposta, vale como recusa. Recusar não muda nada no seu contrato.',
    );
    expect(variaveisDaConvocacao(CONV)).toEqual([
      'Burger da Praça · Centro',
      'sáb., 23/01/2027',
      '19h às 3h, com 1 h de intervalo (21h às 22h)',
      'atendente de salão',
      '50,00',
      '20% a mais',
      'qui., 21/01',
    ]);
    // O turno sem intervalo; a hora da noite do contrato igual aos 20% (ou abaixo) e acima deles (fora do protótipo).
    expect(corpoDaConvocacao({ ...CONV, pausaInicio: null, pausaFim: null })).toContain('Turno: sáb., 23/01/2027, das 19h às 3h.\n');
    expect(valorDaNoite(5000, null)).toBe('20% a mais');
    expect(valorDaNoite(5000, 6000)).toBe('20% a mais');
    expect(valorDaNoite(3000, 3600)).toBe('20% a mais');
    expect(valorDaNoite(5000, 5500)).toBe('20% a mais');
    expect(valorDaNoite(5000, 7000)).toBe('R$ 70,00');
    expect(corpoDaConvocacao({ ...CONV, horaNoiteCentavos: 7000 })).toContain('a hora tem 52 min 30 s e vale R$ 70,00.\n');
    // A loja com quebra de linha não quebra a variável (a Meta recusa).
    expect(variaveisDaConvocacao({ ...CONV, loja: 'Burger\nda Praça' })[0]).toBe('Burger da Praça');
    // O modelo: 7 variáveis em ordem, sem começar nem terminar com variável e sem duas coladas.
    const vars = CORPO_DO_MODELO_CONVOCACAO.match(/\{\{\d+\}\}/g);
    expect(vars).toEqual(['{{1}}', '{{2}}', '{{3}}', '{{4}}', '{{5}}', '{{6}}', '{{7}}']);
    for (const corpo of [CORPO_DO_MODELO_CONVOCACAO, CORPO_DO_MODELO_CONVOCACAO_AVISO]) {
      expect(corpo).not.toMatch(/^\s*\{\{/);
      expect(corpo).not.toMatch(/\}\}\s*$/);
      expect(corpo).not.toMatch(/\}\}\s*\{\{/);
    }
    expect(NOTA_DA_MENSAGEM_DA_CONVOCACAO).toBe(
      'O WhatsApp é o meio de convocar e de responder que o contrato diz (Portaria 671, art. 35). Custa como o aviso do turno.',
    );
    expect(prazoPorExtenso('2027-01-21')).toBe('até o fim de qui., 21/01 (1 dia útil)');
  });

  it('os botões "Aceito" e "Não aceito": o toque `cv:<id>:a|n` volta inteiro e só ele é lido', () => {
    const id = '0b6f7a52-3c1d-4e8f-9a2b-5c6d7e8f9a0b';
    const { aceito, naoAceito } = payloadsDaConvocacao(id);
    expect(aceito).toBe(`cv:${id}:a`);
    expect(naoAceito).toBe(`cv:${id}:n`);
    expect(lerToqueDaConvocacao(aceito)).toEqual({ convocacaoId: id, resposta: 'aceito' });
    expect(lerToqueDaConvocacao(naoAceito)).toEqual({ convocacaoId: id, resposta: 'nao_aceito' });
    expect(lerToqueDaConvocacao(` CV:${id.toUpperCase()}:A `)).toEqual({ convocacaoId: id, resposta: 'aceito' });
    for (const outro of ['Aceito', 'cv:123:a', `cv:${id}:p`, `of:${id}:a`, `cv:${id}:a:extra`, '', null, undefined, 42])
      expect(lerToqueDaConvocacao(outro)).toBeNull();
    // A oferta não lê o toque da convocação, e vice-versa.
    expect(lerToqueDaOferta(aceito)).toBeNull();
    expect(pareceToqueDoTrabalhador(aceito)).toBe(true);
    expect(pareceToqueDoTrabalhador(`of:${id}:p`)).toBe(true);
    expect(pareceToqueDoTrabalhador('Aceito')).toBe(false);
    expect(pareceToqueDoTrabalhador(null)).toBe(false);
    expect(pareceToqueDaOferta(aceito)).toBe(false);
  });

  it('a resposta da pessoa (A:182, A:184), o fim do prazo (A:186) e a página (A:270–277)', () => {
    const turno = { data: '2027-01-23', inicio: '19:00', fim: '03:00' };
    expect(fraseDaRespostaDaConvocacao('aceito', { ...turno, vtQuer: true })).toBe(
      'Aceito registrado: sáb., 23/01, das 19h às 3h. O vale-transporte do dia cai no seu cartão de transporte antes do turno.',
    );
    expect(fraseDaRespostaDaConvocacao('aceito', { ...turno, vtQuer: false })).toBe('Aceito registrado: sáb., 23/01, das 19h às 3h.');
    expect(fraseDaRespostaDaConvocacao('nao_aceito', turno)).toBe('Tudo bem, anotado. Isso não muda nada no seu contrato.');
    expect(avisoDoFimDoPrazo('2027-01-23')).toBe(
      'O prazo da convocação de sáb., 23/01 terminou sem resposta e vale como recusa. Isso não muda nada no seu contrato.',
    );
    expect(FRASE_PRAZO_TERMINOU).toBe('O prazo terminou sem resposta: vale como recusa.');
    // A página (A:271–277).
    expect(detalheNaPagina({ pausaInicio: '21:00', pausaFim: '22:00', horaDiaCentavos: 5000 })).toBe('Intervalo das 21h às 22h · hora de R$ 50,00');
    expect(detalheNaPagina({ pausaInicio: null, pausaFim: null, horaDiaCentavos: 5000 })).toBe('Hora de R$ 50,00');
    expect(situacaoNaPagina('esperando', null, '2027-01-21', SP)).toBe('Responda até o fim de qui., 21/01. Sem resposta, vale como recusa.');
    expect(situacaoNaPagina('aceita', em('2027-01-20T14:03:00Z'), '2027-01-21', SP)).toBe('Você aceitou em 20/01, 11h03');
    expect(situacaoNaPagina('nao_aceita', em('2027-01-20T14:03:00Z'), '2027-01-21', SP)).toBe('Você não aceitou. Isso não muda nada no seu contrato.');
    expect(situacaoNaPagina('sem_resposta', null, '2027-01-21', SP)).toBe('O prazo terminou sem resposta: vale como recusa.');
    expect(situacaoNaPagina('desmarcada', null, null, SP)).toBe(FRASE_CONVOCACAO_DESMARCADA);
    expect(FRASE_CONVOCACAO_DESMARCADA).toBe('A loja desmarcou este turno. Isso não muda nada no seu contrato.');
    // O aviso ao fim do prazo: o mesmo corpo do modelo `convocacao_aviso`, com o link (dentro das 24 h).
    const aviso = avisoDoFimDoPrazo('2027-01-23');
    expect(textoDoAvisoDaConvocacao('Burger da Praça · Centro', aviso, 'https://app.teste/t/abc')).toBe(
      `📋 Burger da Praça · Centro avisa:\n${aviso}\nSeus turnos estão no link abaixo.\nhttps://app.teste/t/abc`,
    );
    expect(variaveisDoAvisoDaConvocacao('Burger da Praça · Centro', 'linha 1\nlinha 2')).toEqual(['Burger da Praça · Centro', 'linha 1 linha 2']);
  });

  it('o histórico (A:189–195), literal; o desmarcar, o motivo e o turno que não estava mais em aberto (fora do protótipo)', () => {
    expect(eventoMandada('Paula Nunes', 'gerente')).toBe('Convocação mandada por Paula Nunes (gerente), com a jornada');
    expect(eventoEntregue('Ana Lima', 'F')).toBe('Entregue no WhatsApp da Ana');
    expect(EVENTO_LIDA).toBe('Lida');
    expect(`${diaDoHistorico('2027-01-21')} ${LINHA_DO_PRAZO}`).toBe('21/01 Prazo da resposta: até o fim do dia (1 dia útil)');
    expect(eventoAceita('whatsapp', 'Ana Lima', 'F', true)).toBe('Aceito, pelo botão. O turno entra na Escala com a Ana.');
    expect(eventoNaoAceita('whatsapp')).toBe('Não aceito, pelo botão. O turno volta a ficar em aberto.');
    expect(EVENTO_SEM_RESPOSTA).toBe('Sem resposta em 1 dia útil: vale como recusa (CLT, art. 452-A §2º)');
    // Fora do protótipo: a página, o turno tomado, o sexo não informado, o desmarcar e o motivo.
    expect(eventoAceita('pagina', 'Igor Campos', 'M', true)).toBe('Aceito, pela página. O turno entra na Escala com o Igor.');
    expect(eventoAceita('pagina', 'Igor Campos', 'M', false)).toBe('Aceito, pela página. O turno não estava mais em aberto na Escala.');
    expect(eventoNaoAceita('pagina')).toBe('Não aceito, pela página. O turno volta a ficar em aberto.');
    expect(eventoNaoAceita('pagina', true)).toBe('Não aceito, pela página. O turno volta a ficar em aberto.');
    expect(eventoNaoAceita('pagina', false)).toBe('Não aceito, pela página. O turno não estava mais em aberto na Escala.');
    expect(eventoNaoAceita('whatsapp', false)).toBe('Não aceito, pelo botão. O turno não estava mais em aberto na Escala.');
    // A pessoa que a Escala já pôs no mesmo turno por outra vaga (depois da convocação): a vaga desta segue em aberto.
    expect(eventoAceitaJaNaEscala('pagina', 'Igor Campos', 'M')).toBe(
      'Aceito, pela página. O Igor já estava na Escala neste turno por outra vaga: esta segue em aberto.',
    );
    expect(eventoAceitaJaNaEscala('whatsapp', 'Ana Lima', 'F')).toBe(
      'Aceito, pelo botão. A Ana já estava na Escala neste turno por outra vaga: esta segue em aberto.',
    );
    expect(eventoEntregue('Igor Campos', 'M')).toBe('Entregue no WhatsApp do Igor');
    expect(eventoEntregue('Igor Campos', null)).toBe('Entregue no WhatsApp de Igor');
    expect(eventoMandada('', 'presidente')).toBe('Convocação mandada por alguém da loja (presidente), com a jornada');
    expect(
      eventoDesmarcada({ nome: 'Paula Nunes', perfil: 'gerente', motivo: 'movimento_menor', texto: null, multaCentavos: 30857, pessoa: 'Ana Lima', sexo: 'F' }),
    ).toBe('Desmarcada por Paula Nunes (gerente): movimento menor que o previsto. Sem justo motivo: multa de 50%, R$ 308,57, à Ana.');
    expect(
      eventoDesmarcada({ nome: 'Paula Nunes', perfil: 'gerente', motivo: 'loja_fecha', texto: null, multaCentavos: null, pessoa: 'Igor', sexo: 'M' }),
    ).toBe('Desmarcada por Paula Nunes (gerente): a loja vai fechar no dia (falta de luz, obra, enchente). Com justo motivo, sem multa.');
    expect(
      eventoDesmarcada({ nome: 'Rafael', perfil: 'presidente', motivo: 'outro', texto: 'Chuva forte.', multaCentavos: 1000, pessoa: 'Igor', sexo: 'M' }),
    ).toBe('Desmarcada por Rafael (presidente): Chuva forte. Sem justo motivo: multa de 50%, R$ 10,00, ao Igor.');
    expect(eventoMotivo('Paula Nunes', 'gerente', ' Cobre as férias do Caio ')).toBe('Motivo da repetição, por Paula Nunes (gerente): Cobre as férias do Caio');
  });

  it('a gaveta "Convocar" (A:111–159): a antecedência, quem disse que pode, os botões, as frases e o depois de mandar', () => {
    expect(antecedenciaNaGaveta('2027-01-20', '2027-01-23')).toBe('3 dias corridos · hoje é o último dia para convocar');
    expect(quemDissePodeNaGaveta('Ana Lima', em('2027-01-18T22:12:00Z'), SP)).toBe('Ana Lima, em seg., 18/01, 19h12');
    expect(quemDissePodeNaGaveta('Igor Campos', em('2027-01-18T23:31:00Z'), SP)).toBe('Igor Campos, em seg., 18/01, 20h31');
    expect(recusaPelaAntecedencia('2027-01-20', '2027-01-22')).toBe(
      'Faltam 2 dias corridos para sex., 22/01. A convocação precisa de pelo menos 3 dias corridos (CLT, art. 452-A §1º): o último ' +
        'dia para convocar este turno foi ter., 19/01. Sem convocação, o turno fica em aberto na Escala.',
    );
    expect(botaoDeConvocar('Ana Lima', 'F')).toBe('Convocar a Ana');
    expect(botaoDeConvocar('Igor Campos', 'M')).toBe('Convocar o Igor');
    expect(tudoCertoParaConvocar('Ana Lima', 'F')).toBe('Tudo certo para convocar a Ana.');
    expect(naoPodeSerConvocado('Igor Campos', 'M', 'menos de 11 h de descanso')).toBe(
      'O Igor não pode ser convocado para este turno: menos de 11 h de descanso.',
    );
    expect(perguntaDoMotivo('Igor Campos', 'M', '2027-01-23')).toBe('Por que o Igor de novo no sábado? (fica gravado)');
    expect(motivoNaoDestrava('Igor Campos', 'M', 'interjornada')).toBe(
      'O motivo não destrava o descanso: com menos de 11 h, o Igor não pode ser convocado para este turno.',
    );
    expect(O_REGEM_RECUSA_A_ANTECEDENCIA).toBe('O Regem recusa: menos de 3 dias corridos.');
    expect(estadoDepoisDeConvocar(true, '10h40')).toBe('Mandada às 10h40.');
    expect(resumoDepoisDeConvocar('Ana Lima', 'F', '10h40', '2027-01-21')).toBe(
      'A Ana recebeu às 10h40. Ela responde até o fim de qui., 21/01 (1 dia útil); sem resposta, vale como recusa. O Regem guarda ' +
        'o envio, a leitura e a resposta.',
    );
    // Fora do protótipo: os outros dias, o sexo não informado e a mensagem que não saiu pelo WhatsApp da loja.
    expect(antecedenciaNaGaveta('2027-01-18', '2027-01-23')).toBe('5 dias corridos · dá para convocar até qua., 20/01');
    expect(antecedenciaNaGaveta('2027-01-20', '2027-01-22')).toBe('2 dias corridos · menos que os 3 da convocação');
    expect(antecedenciaNaGaveta('2027-01-21', '2027-01-22')).toBe('1 dia corrido · menos que os 3 da convocação');
    expect(botaoDeConvocar('Igor Campos', null)).toBe('Convocar Igor');
    expect(naoPodeSerConvocado('Igor Campos', null, 'menos de 11 h de descanso')).toBe(
      'Não dá para convocar Igor para este turno: menos de 11 h de descanso.',
    );
    expect(resumoDepoisDeConvocar('Igor Campos', 'M', '9h15', '2027-01-21')).toMatch(/^O Igor recebeu às 9h15\. Ele responde até/);
    expect(estadoDepoisDeConvocar(false, '10h40')).toBe('Gravada às 10h40: mande pelo seu WhatsApp.');
  });

  it('a lista (A:200–218): as situações, o vazio, o rótulo e a linha de cada convocação, no fuso da loja', () => {
    expect(ROTULOS_DAS_SITUACOES).toEqual({
      esperando: 'Esperando resposta',
      aceita: 'Aceitas',
      nao_aceita: 'Não aceitas',
      sem_resposta: 'Sem resposta',
      desmarcada: 'Desmarcadas',
      trabalhada: 'Trabalhadas',
    });
    // o turno trabalhado (A:227–230, fase 8): a conta está em Contas do dia
    expect(rotuloDaLinha('trabalhada', new Date('2027-01-14T14:00:00Z'), SP)).toBe('Trabalhada');
    expect(
      detalheDaLinha({
        funcao: 'Atendente de salão',
        sexo: 'F',
        situacao: 'trabalhada',
        convocadaEm: new Date('2027-01-14T13:40:00Z'),
        respondidaEm: new Date('2027-01-14T14:00:00Z'),
        desmarcadaEm: null,
        diaUtil: '2027-01-15',
        fuso: SP,
      }),
    ).toBe('Atendente de salão · convocada qui., 14/01 · trabalhou; a conta está em Contas do dia');
    expect(VAZIO_DAS_CONVOCACOES).toEqual({
      titulo: 'Nenhuma convocação neste período',
      texto: 'Convoque pela Escala: no turno oferecido, toque em "Convocar".',
    });
    expect(rotuloDaLinha('esperando', null, SP)).toBe('Esperando resposta');
    expect(rotuloDaLinha('aceita', em('2027-01-20T14:03:00Z'), SP)).toBe('Aceita em 20/01, 11h03');
    expect(rotuloDaLinha('nao_aceita', em('2027-01-20T14:03:00Z'), SP)).toBe('Não aceita');
    expect(rotuloDaLinha('sem_resposta', null, SP)).toBe('Sem resposta: vale como recusa');
    expect(
      detalheDaLinha({
        funcao: 'Atendente de salão',
        sexo: 'F',
        situacao: 'esperando',
        convocadaEm: em('2027-01-20T13:40:00Z'),
        respondidaEm: null,
        desmarcadaEm: null,
        diaUtil: '2027-01-21',
        fuso: SP,
      }),
    ).toBe('Atendente de salão · convocada qua., 20/01, 10h40 · responder até o fim de qui., 21/01');
    expect(
      detalheDaLinha({
        funcao: 'Auxiliar de cozinha',
        sexo: 'M',
        situacao: 'aceita',
        convocadaEm: em('2027-01-19T12:15:00Z'),
        respondidaEm: em('2027-01-19T12:40:00Z'),
        desmarcadaEm: null,
        diaUtil: '2027-01-20',
        fuso: SP,
      }),
    ).toBe('Auxiliar de cozinha · convocado ter., 19/01, 9h15 · aceitou ter., 19/01, 9h40');
    // A meia-noite pelo fuso da loja, nunca pelo horário universal: 01h30 de 21/01 no UTC ainda é 20/01 em São Paulo.
    expect(rotuloDaLinha('aceita', em('2027-01-21T01:30:00Z'), SP)).toBe('Aceita em 20/01, 22h30');
    // Fora do protótipo: o "não aceitou", o prazo que terminou, o desmarcar e o sexo não informado.
    const base = { funcao: 'Atendente de salão', sexo: 'F', convocadaEm: em('2027-01-20T13:40:00Z'), desmarcadaEm: null, diaUtil: '2027-01-21', fuso: SP };
    expect(detalheDaLinha({ ...base, situacao: 'nao_aceita', respondidaEm: em('2027-01-20T14:03:00Z') })).toBe(
      'Atendente de salão · convocada qua., 20/01, 10h40 · não aceitou qua., 20/01, 11h03',
    );
    expect(detalheDaLinha({ ...base, situacao: 'sem_resposta', respondidaEm: null })).toBe(
      'Atendente de salão · convocada qua., 20/01, 10h40 · o prazo terminou qui., 21/01',
    );
    expect(detalheDaLinha({ ...base, sexo: null, situacao: 'desmarcada', respondidaEm: null, desmarcadaEm: em('2027-01-21T12:00:00Z') })).toBe(
      'Atendente de salão · convocação em qua., 20/01, 10h40 · desmarcada qui., 21/01, 9h',
    );
  });

  it('o desmarcar (A:232–253): o texto, os motivos, o fim do diálogo e o aviso à pessoa', () => {
    // A:233 — o protótipo tem um espaço antes do ponto ("3h .") que é só do desenho da página.
    expect(textoDoDesmarcar('Ana Lima', 'F', '2027-01-23', '19:00', '03:00')).toBe(
      'A Ana Lima aceitou o turno de sáb., 23/01/2027, das 19h às 3h. Desmarcar avisa a Ana no WhatsApp e não volta atrás.',
    );
    expect(MOTIVOS_DO_DESMARCAR).toEqual({
      loja_fecha: 'A loja vai fechar no dia (falta de luz, obra, enchente)',
      evento_cancelado: 'O evento do dia foi cancelado',
      movimento_menor: 'Movimento menor que o previsto',
      outro: 'Outro (escrever)',
    });
    expect(avisoDepoisDeDesmarcar('Ana Lima', 'F', true)).toBe('A Ana recebeu o aviso no WhatsApp');
    expect(avisoDepoisDeDesmarcar('Ana Lima', 'F', false)).toBe('O aviso não saiu pelo WhatsApp da loja: mande pelo seu WhatsApp.');
    // O aviso à pessoa [confirmar o texto com o dono]: com a multa e com o justo motivo; e a linha da variável do modelo.
    const p = { loja: 'Burger da Praça · Centro', data: '2027-01-23', inicio: '19:00', fim: '03:00', motivo: 'movimento_menor', texto: null };
    expect(avisoDoDesmarcar({ ...p, multaCentavos: 30857 })).toBe(
      'Turno desmarcado · Burger da Praça · Centro\nsáb., 23/01, das 19h às 3h. Motivo: movimento menor que o previsto. A loja paga a ' +
        'multa de 50%: R$ 308,57, em até 30 dias.',
    );
    expect(linhaDoDesmarcar({ ...p, multaCentavos: null })).toBe('Turno desmarcado: sáb., 23/01, das 19h às 3h. Motivo: movimento menor que o previsto.');
    expect(linhaDoDesmarcar({ ...p, motivo: 'outro', texto: 'Chuva forte.', multaCentavos: null })).toBe(
      'Turno desmarcado: sáb., 23/01, das 19h às 3h. Motivo: Chuva forte.',
    );
  });

  it('"Pede revisão" (A:256): a linha da mesma pessoa nos mesmos dias; os dias com o mês só quando muda', () => {
    expect(linhaDaRepeticao({ nome: 'Igor Campos', funcao: 'Auxiliar de cozinha', datas: ['2027-01-16', '2027-01-02', '2027-01-09'], noite: true })).toEqual({
      titulo: 'Igor Campos · auxiliar de cozinha',
      detalhe: '3 sábados seguidos à noite: 02, 09 e 16/01 · o motivo de cada um fica gravado',
    });
    expect(linhaDaRepeticao({ nome: 'Ana Lima', funcao: 'Atendente de salão', datas: ['2027-01-04', '2027-01-11', '2027-01-18'], noite: false }).detalhe).toBe(
      '3 segundas seguidas: 04, 11 e 18/01 · o motivo de cada um fica gravado',
    );
    expect(listaDeDias(['2027-01-09', '2026-12-26', '2027-01-02'])).toBe('26/12, 02 e 09/01');
    expect(listaDeDias(['2027-01-02'])).toBe('02/01');
  });

  it('por que a convocação não saiu pelo WhatsApp da loja (fora do protótipo: a tela mostra por pessoa, com o wa.me) e o aviso da gaveta', () => {
    expect(motivoDaConvocacao('enviado', 'Ana Lima')).toBeNull();
    expect(motivoDaConvocacao('reservado', 'Ana Lima')).toBeNull();
    expect(motivoDaConvocacao('sem_telefone', 'Ana Lima')).toBe('A ficha não tem um celular que sirva: a convocação não saiu.');
    expect(motivoDaConvocacao('equipe_na_conversa', 'Ana Lima')).toBe(
      'A equipe está na conversa com Ana: a convocação não saiu pelo WhatsApp da loja. Mande pelo seu WhatsApp.',
    );
    expect(motivoDaConvocacao('sem_modelo', 'Ana Lima', 'qr')).toBe(
      'A loja usa a conexão por QR Code: a convocação não sai sozinha por ela (arrisca o número da loja). Mande pelo seu WhatsApp.',
    );
    expect(motivoDaConvocacao('sem_modelo', 'Ana Lima', 'sem_whatsapp')).toBe('A loja não tem o WhatsApp ligado ao Regem: mande pelo seu WhatsApp.');
    const pendente =
      'O modelo da convocação ainda espera a aprovação da Meta, e Ana não falou com a loja nas últimas 24 horas. Mande pelo seu WhatsApp.';
    expect(motivoDaConvocacao('sem_modelo', 'Ana Lima', 'modelo_pendente')).toBe(pendente);
    expect(motivoDaConvocacao('fora_da_janela', 'Ana Lima', 'modelo_pendente')).toBe(pendente);
    expect(motivoDaConvocacao('fora_da_janela', 'Ana Lima')).toBe(
      'Ana não falou com a loja nas últimas 24 horas: a convocação não saiu pelo WhatsApp da loja. Mande pelo seu WhatsApp.',
    );
    expect(motivoDaConvocacao('falhou', 'Ana Lima')).toBe('O WhatsApp da loja não respondeu: a convocação não saiu. Mande pelo seu WhatsApp.');
    expect(avisoDoCanalDaConvocacao({ tipo: 'cloud', modelo: 'aprovado' })).toBeNull();
    expect(avisoDoCanalDaConvocacao({ tipo: 'cloud', modelo: 'pendente' })).toBe(
      'O modelo da convocação ainda espera a aprovação da Meta: agora ela só sai se a pessoa falou com a loja nas últimas 24 horas. ' +
        'Se não, o Regem monta a mensagem para você mandar pelo seu WhatsApp.',
    );
    expect(avisoDoCanalDaConvocacao({ tipo: 'cloud', modelo: null })).toContain('ainda espera a aprovação da Meta');
    expect(avisoDoCanalDaConvocacao({ tipo: 'qr', modelo: null })).toBe(
      'A loja usa a conexão por QR Code: a convocação não sai sozinha por ela (arrisca o número da loja). Depois de convocar, mande ' +
        'pelo seu WhatsApp: o Regem monta a mensagem.',
    );
    expect(avisoDoCanalDaConvocacao({ tipo: 'sem_whatsapp', modelo: null })).toBe(
      'A loja não tem o WhatsApp ligado ao Regem. Depois de convocar, mande pelo seu WhatsApp: o Regem monta a mensagem.',
    );
  });
});

// O ENTREGADOR DE MOTO (frente 5): a hora com os 30% na variável do modelo (o corpo aprovado pela Meta não muda) e na página dele.
describe('a hora com a periculosidade', () => {
  const CONV: TextoDaConvocacao = {
    loja: 'Burger da Praça · Centro', data: '2027-01-23', inicio: '18:00', fim: '23:00', pausaInicio: null, pausaFim: null, funcao: 'Entregador',
    horaDiaCentavos: 5000, horaNoiteCentavos: null, diaUtil: '2027-01-21',
  };
  it('na mensagem e na página; sem ela, o texto é o de antes', () => {
    expect(variaveisDaConvocacao({ ...CONV, periculosidadePct: 30 })[4]).toBe('50,00, mais 30% de periculosidade');
    for (const pct of [undefined, null, 0]) expect(variaveisDaConvocacao({ ...CONV, periculosidadePct: pct })).toEqual(variaveisDaConvocacao(CONV));
    const pagina = { pausaInicio: null, pausaFim: null, horaDiaCentavos: 5000 };
    expect(detalheNaPagina({ ...pagina, periculosidadePct: 30 })).toMatch(/^Hora de R\$\s50,00, mais 30% de periculosidade$/);
    expect(detalheNaPagina(pagina)).toMatch(/^Hora de R\$\s50,00$/);
  });
});
