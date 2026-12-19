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
} from './textos';
import { lerToqueDaOferta, pareceToqueDaOferta } from './resposta-pelo-whatsapp';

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
