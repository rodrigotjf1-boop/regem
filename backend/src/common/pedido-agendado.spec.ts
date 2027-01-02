import {
  ajustesDoAgendado,
  conferirHorario,
  comODiaDoAgendado,
  escolherPeloAtendimento,
  horaPorExtenso,
  horarioDoTexto,
  leiturasDoHorario,
  lojaAtendeNoHorario,
  rotuloDaJanela,
  diasPermitidos,
  emSaoPaulo,
  inicioDoPreparo,
  instanteDeSaoPaulo,
  janelasDoDia,
  janelasMaisPerto,
  preparoDoTipo,
  quandoDaCozinha,
  quandoDoAgendado,
  situacaoDoAgendadoParaOAtendente,
  trechosContinuos,
  trechosDoDia,
} from './pedido-agendado';

// O PEDIDO AGENDADO (mig 455, D4 — protótipo `regem-atendente-alergenos-agendado.html`, parte 2, G1–G10).

// Quarta, 18/11/2026. São Paulo = UTC−3.
const sp = (diaHora: string) => instanteDeSaoPaulo(diaHora)!;
const HORARIOS = [
  // quarta 18:00–23:00; quinta 19:00–02:00 (vira a meia-noite)
  { dia: 3, ativo: true, abre: '18:00', fecha: '23:00' },
  { dia: 4, ativo: true, abre: '19:00', fecha: '02:00' },
];
const LIGADO = { ativo: true, antecedenciaMin: 45, dias: 1, limite: 4 };

describe('pedido agendado: hora de São Paulo', () => {
  it('o texto sem fuso vira o instante de São Paulo (a nuvem roda em UTC) e volta igual', () => {
    expect(sp('2026-11-18T19:30').toISOString()).toBe('2026-11-18T22:30:00.000Z');
    expect(emSaoPaulo(new Date('2026-11-19T02:15:00Z'))).toEqual({ dia: '2026-11-18', hora: '23:15', diaHora: '2026-11-18T23:15', semana: 3 });
    expect(instanteDeSaoPaulo('2026-02-30T19:00')).toBeNull(); // data que não existe
    expect(instanteDeSaoPaulo('2026-11-18 19:30')).toBeNull();
    expect(instanteDeSaoPaulo(null)).toBeNull();
  });

  it('os dias permitidos contam pelo dia de São Paulo (às 22:30 de SP já é outro dia em UTC)', () => {
    expect(diasPermitidos(new Date('2026-11-19T01:30:00Z'), 1)).toEqual(['2026-11-18', '2026-11-19']);
    expect(diasPermitidos(new Date('2026-11-19T01:30:00Z'), 0)).toEqual(['2026-11-18']);
  });

  it('os ajustes: os de fábrica (G10) e o que está fora da lista volta ao padrão', () => {
    expect(ajustesDoAgendado({})).toEqual({ ativo: false, antecedenciaMin: 45, dias: 1, limite: null });
    expect(ajustesDoAgendado({ agendadoAtivo: true, agendadoAntecedenciaMin: 50, agendadoDias: 9, agendadoLimiteJanela: 5 })).toEqual({
      ativo: true,
      antecedenciaMin: 45,
      dias: 1,
      limite: 4,
    });
    expect(ajustesDoAgendado({ agendadoAtivo: true, agendadoAntecedenciaMin: 90, agendadoDias: 7, agendadoLimiteJanela: 8 }).limite).toBe(8);
  });
});

describe('pedido agendado: as janelas do dia (G2, G3, G7, G9)', () => {
  it('o trecho que vira a meia-noite: a quinta vai até 02:00 de sexta, e a madrugada de sexta é da quinta', () => {
    const quinta = trechosDoDia(HORARIOS, '2026-11-19');
    expect(quinta.map((t) => [t.inicio.toISOString(), t.fim.toISOString()])).toEqual([['2026-11-19T22:00:00.000Z', '2026-11-20T05:00:00.000Z']]);
    const sexta = trechosDoDia(HORARIOS, '2026-11-20');
    expect(sexta.map((t) => [emSaoPaulo(t.inicio).hora, emSaoPaulo(t.fim).hora])).toEqual([['00:00', '02:00']]);
    expect(trechosDoDia([], '2026-11-20')).toHaveLength(1); // sem horário = o dia inteiro
  });

  it('loja fechada (16:10): a primeira janela é a abertura mais o tempo de preparo; a última termina até o fechamento', () => {
    const j = janelasDoDia({ horarios: HORARIOS, dia: '2026-11-18', agora: sp('2026-11-18T16:10'), antecedenciaMin: 45, preparoMin: 40, limite: 4 });
    expect(j[0]).toMatchObject({ valor: '2026-11-18T18:45', hora: '18:45', rotulo: '18:45 às 19:00', esgotada: false });
    expect(j[j.length - 1].hora).toBe('22:45');
    expect(j).toHaveLength(17);
  });

  it('loja aberta (20:10): a antecedência manda (20:55 → a janela das 21:00)', () => {
    const j = janelasDoDia({ horarios: HORARIOS, dia: '2026-11-18', agora: sp('2026-11-18T20:10'), antecedenciaMin: 45, preparoMin: 40, limite: 4 });
    expect(j[0].hora).toBe('21:00');
  });

  it('o preparo maior que a antecedência manda (a cozinha não começa no passado)', () => {
    const j = janelasDoDia({ horarios: HORARIOS, dia: '2026-11-18', agora: sp('2026-11-18T20:10'), antecedenciaMin: 30, preparoMin: 60, limite: null });
    expect(j[0].hora).toBe('21:15');
  });

  it('a janela cheia vem esgotada; sem limite nunca esgota', () => {
    const ocupacao = new Map([['2026-11-18T19:30', 4], ['2026-11-18T19:45', 3]]);
    const j = janelasDoDia({ horarios: HORARIOS, dia: '2026-11-18', agora: sp('2026-11-18T16:10'), antecedenciaMin: 45, preparoMin: 40, limite: 4, ocupacao });
    expect(j.find((x) => x.hora === '19:30')).toMatchObject({ esgotada: true, ocupados: 4 });
    expect(j.find((x) => x.hora === '19:45')).toMatchObject({ esgotada: false, ocupados: 3 });
    const semLimite = janelasDoDia({ horarios: HORARIOS, dia: '2026-11-18', agora: sp('2026-11-18T16:10'), antecedenciaMin: 45, preparoMin: 40, limite: null, ocupacao });
    expect(semLimite.find((x) => x.hora === '19:30')?.esgotada).toBe(false);
  });

  it('G7: quem já tinha marcado muda o horário para depois da pausa (o preparo não começa antes do fim dela)', () => {
    const j = janelasDoDia({ horarios: HORARIOS, dia: '2026-11-18', agora: sp('2026-11-18T16:10'), antecedenciaMin: 45, preparoMin: 40, limite: 4, pausaAte: sp('2026-11-18T20:30'), jaMarcado: true });
    expect(j[0].hora).toBe('21:15');
  });

  it('ERR-2192: com a loja pausada, o pedido novo não se agenda para o atendimento da pausa — só para o seguinte', () => {
    const base = { horarios: HORARIOS, antecedenciaMin: 45, preparoMin: 40, limite: 4 };
    // A noite de 01/01: aberta, pausada por 30 minutos. Nada mais para hoje; amanhã segue.
    const naPausa = { ...base, agora: sp('2026-11-18T20:10'), pausaAte: sp('2026-11-18T20:40') };
    expect(janelasDoDia({ ...naPausa, dia: '2026-11-18' })).toEqual([]);
    expect(janelasDoDia({ ...base, agora: sp('2026-11-18T20:10'), dia: '2026-11-18' }).length).toBeGreaterThan(0);
    expect(janelasDoDia({ ...naPausa, dia: '2026-11-19' })).toEqual(janelasDoDia({ ...base, agora: sp('2026-11-18T20:10'), dia: '2026-11-19' }));
    // A pausa que entra pelo começo do atendimento também vale; a que termina antes dele não tira nada.
    expect(janelasDoDia({ ...base, agora: sp('2026-11-18T16:10'), dia: '2026-11-18', pausaAte: sp('2026-11-18T20:30') })).toEqual([]);
    expect(janelasDoDia({ ...base, agora: sp('2026-11-18T09:00'), dia: '2026-11-18', pausaAte: sp('2026-11-18T09:30') })).toEqual(janelasDoDia({ ...base, agora: sp('2026-11-18T09:00'), dia: '2026-11-18' }));
    // A loja que não fecha (sem horário cadastrado): hoje não, amanhã a partir de 12 h depois da volta.
    const semHorario = { ...base, horarios: [], agora: sp('2026-11-18T20:10'), pausaAte: sp('2026-11-18T20:40') };
    expect(janelasDoDia({ ...semHorario, dia: '2026-11-18' })).toEqual([]);
    expect(janelasDoDia({ ...semHorario, dia: '2026-11-19' })[0].hora).toBe('09:30');
    // No servidor: a recusa diz o porquê, e o que já estava marcado muda.
    const conf = { ajustes: LIGADO, horarios: HORARIOS, agora: naPausa.agora, preparoMin: 40, pausaAte: naPausa.pausaAte };
    expect(conferirHorario({ ...conf, valor: '2026-11-18T21:30' })).toMatchObject({ ok: false, motivo: 'fora', mensagem: expect.stringContaining('Os pedidos estão pausados agora') });
    expect(conferirHorario({ ...conf, valor: '2026-11-18T21:30', jaMarcado: true })).toMatchObject({ ok: true });
  });

  it('dia sem horário de funcionamento não tem janela', () => {
    expect(janelasDoDia({ horarios: HORARIOS, dia: '2026-11-17', agora: sp('2026-11-16T12:00'), antecedenciaMin: 45, preparoMin: 40, limite: 4 })).toEqual([]);
  });

  it('as livres mais perto da pedida (o que o atendente oferece quando encheu)', () => {
    const ocupacao = new Map([['2026-11-18T19:15', 4]]);
    const j = janelasDoDia({ horarios: HORARIOS, dia: '2026-11-18', agora: sp('2026-11-18T16:10'), antecedenciaMin: 45, preparoMin: 40, limite: 4, ocupacao });
    expect(janelasMaisPerto(j, '2026-11-18T19:15').map((x) => x.hora)).toEqual(['19:00', '19:30']);
  });
});

describe('pedido agendado: a conferência do servidor', () => {
  const base = { horarios: HORARIOS, agora: sp('2026-11-18T16:10'), preparoMin: 40 };
  it('desligado, formato, dia fora, janela fora e esgotada são recusados com a mensagem e as sugestões', () => {
    expect(conferirHorario({ ...base, ajustes: { ...LIGADO, ativo: false }, valor: '2026-11-18T19:30' })).toMatchObject({ ok: false, motivo: 'desligado' });
    expect(conferirHorario({ ...base, ajustes: LIGADO, valor: '19:30' })).toMatchObject({ ok: false, motivo: 'formato' });
    expect(conferirHorario({ ...base, ajustes: LIGADO, valor: '2026-11-21T19:30' })).toMatchObject({ ok: false, motivo: 'dia', mensagem: 'O pedido agendado vale até amanhã.' });
    const fora = conferirHorario({ ...base, ajustes: LIGADO, valor: '2026-11-18T19:40' });
    expect(fora).toMatchObject({ ok: false, motivo: 'fora' });
    const cheia = conferirHorario({ ...base, ajustes: LIGADO, valor: '2026-11-18T19:15', ocupacao: new Map([['2026-11-18T19:15', 4]]) });
    expect(cheia).toMatchObject({ ok: false, motivo: 'esgotada', mensagem: 'O horário das 19:15 já encheu. Escolha outro.' });
    expect((cheia as any).sugestoes.map((x: any) => x.hora)).toEqual(['19:00', '19:30']);
  });

  it('a janela livre passa, com o instante certo', () => {
    const ok = conferirHorario({ ...base, ajustes: LIGADO, valor: '2026-11-18T19:30' });
    expect(ok).toMatchObject({ ok: true });
    expect((ok as any).instante.toISOString()).toBe('2026-11-18T22:30:00.000Z');
  });
});

describe('pedido agendado: preparo e o texto ao cliente', () => {
  it('G3: o preparo começa o tempo de entrega (ou de retirada) antes; sem tempo, 40 e 20', () => {
    expect(preparoDoTipo({ tempoEntregaMin: 35, tempoRetiradaMin: 15 }, 'entrega')).toBe(35);
    expect(preparoDoTipo({ tempoEntregaMin: 35, tempoRetiradaMin: 15 }, 'retirada')).toBe(15);
    expect(preparoDoTipo({}, 'entrega')).toBe(40);
    expect(preparoDoTipo({}, 'local')).toBe(20);
    expect(emSaoPaulo(inicioDoPreparo(sp('2026-11-18T19:30'), 40)).hora).toBe('18:50');
  });

  it('"hoje, 19:30", "amanhã (quinta), 20:00" e "sáb 21/11, 19:00", com o fim da janela', () => {
    const agora = sp('2026-11-18T16:10'); // quarta
    expect(quandoDoAgendado(sp('2026-11-18T19:30'), agora)).toEqual({ texto: 'hoje, 19:30', hora: '19:30', ate: '19:45' });
    // O "amanhã" leva o dia da semana (o dono, 03/12/2026 — B11 da 11ª rodada: "amanhã" sozinho confundia quem disse "sexta").
    expect(quandoDoAgendado(sp('2026-11-19T20:00'), agora).texto).toBe('amanhã (quinta), 20:00');
    expect(quandoDoAgendado(sp('2026-11-21T19:00'), agora).texto).toBe('sáb 21/11, 19:00');
    // Sábado → domingo, com o acento e sem "-feira".
    expect(quandoDoAgendado(sp('2026-11-22T12:00'), sp('2026-11-21T09:00')).texto).toBe('amanhã (domingo), 12:00');
    expect(quandoDoAgendado(sp('2026-11-21T12:00'), sp('2026-11-20T09:00')).texto).toBe('amanhã (sábado), 12:00');
  });

  it('a hora da cozinha logo depois do horário do pedido: sem repetir o dia da semana', () => {
    const agora = sp('2026-11-18T16:10');
    expect(quandoDaCozinha(sp('2026-11-18T18:50'), agora)).toBe('hoje às 18:50');
    expect(quandoDaCozinha(sp('2026-11-19T11:20'), agora)).toBe('amanhã às 11:20');
    expect(quandoDaCozinha(sp('2026-11-21T18:30'), agora)).toBe('sáb 21/11 às 18:30');
  });

  it('o texto do agendado lido de volta (a IA repete o que o Regem disse): "amanhã" vence o dia da semana', () => {
    const agora = sp('2026-11-18T16:10');
    expect(horarioDoTexto(quandoDoAgendado(sp('2026-11-19T20:00'), agora).texto, agora)).toEqual({ valor: '2026-11-19T20:00' });
    expect(horarioDoTexto('amanhã (quinta), 20:00', agora)).toEqual({ valor: '2026-11-19T20:00' });
  });
});

describe('pedido agendado pelo atendente (D4c): o horário que o cliente disse', () => {
  const agora = sp('2026-11-18T16:10'); // quarta

  it('lê "19:30", "19h30", "19h", "20 horas", "hoje", "amanhã", "depois de amanhã" e "dd/mm"', () => {
    expect(horarioDoTexto('19:30', agora)).toEqual({ valor: '2026-11-18T19:30' });
    expect(horarioDoTexto('às 19h30', agora)).toEqual({ valor: '2026-11-18T19:30' });
    expect(horarioDoTexto('19h', agora)).toEqual({ valor: '2026-11-18T19:00' });
    expect(horarioDoTexto('lá pelas 20 horas', agora)).toEqual({ valor: '2026-11-18T20:00' });
    expect(horarioDoTexto('Hoje 19:30', agora)).toEqual({ valor: '2026-11-18T19:30' });
    expect(horarioDoTexto('Amanhã às 20h', agora)).toEqual({ valor: '2026-11-19T20:00' });
    expect(horarioDoTexto('depois de amanhã 19:00', agora)).toEqual({ valor: '2026-11-20T19:00' });
    expect(horarioDoTexto('22/11 12:00', agora)).toEqual({ valor: '2026-11-22T12:00' });
    // dd/mm que já passou é do ano que vem.
    expect(horarioDoTexto('05/01 12:00', agora)).toEqual({ valor: '2027-01-05T12:00' });
  });

  it('lê o DIA DA SEMANA: o próximo a partir de hoje (B11 da avaliação: "quinta 10:00" virava hoje 10:00 e depois 22:00)', () => {
    // Hoje é quarta, 18/11.
    expect(horarioDoTexto('quinta 10:00', agora)).toEqual({ valor: '2026-11-19T10:00' });
    expect(horarioDoTexto('Quinta-feira às 10h30', agora)).toEqual({ valor: '2026-11-19T10:30' });
    expect(horarioDoTexto('sábado 19:30', agora)).toEqual({ valor: '2026-11-21T19:30' });
    expect(horarioDoTexto('na segunda feira 12:00', agora)).toEqual({ valor: '2026-11-23T12:00' });
    expect(horarioDoTexto('terça às oito da noite', agora)).toEqual({ valor: '2026-11-24T20:00' });
    expect(horarioDoTexto('domingo onze e meia', agora)).toEqual({ valor: '2026-11-22T11:30' });
    // O dia de hoje vale hoje; "que vem" no mesmo dia, a semana seguinte.
    expect(horarioDoTexto('quarta 20:00', agora)).toEqual({ valor: '2026-11-18T20:00' });
    expect(horarioDoTexto('quarta que vem 20:00', agora)).toEqual({ valor: '2026-11-25T20:00' });
    // O dia escrito e o "amanhã" vencem o dia da semana.
    expect(horarioDoTexto('amanhã, quinta, 10:00', agora)).toEqual({ valor: '2026-11-19T10:00' });
    expect(horarioDoTexto('sexta 27/11 12:00', agora)).toEqual({ valor: '2026-11-27T12:00' });
    // As leituras pelo atendimento seguem o dia lido ("quinta às 8" → 08:00 e 20:00 de quinta).
    expect(leiturasDoHorario('quinta às 8', agora)).toEqual({ leituras: ['2026-11-19T08:00', '2026-11-19T20:00'], preferePrimeira: false });
  });

  it('"o quanto antes" tira o agendamento; sem hora (ou hora impossível) não se entende', () => {
    for (const t of ['o quanto antes', 'Sem agendar', 'desmarcar']) expect(horarioDoTexto(t, agora)).toEqual({ tirar: true });
    for (const t of ['no almoço', 'à noite', '', '25:00', '19:75']) expect(horarioDoTexto(t, agora)).toBeNull();
  });

  it('as opções "Hoje 19:30", "Amanhã 12:00" e "22/11 12:00" voltam ao mesmo horário quando o cliente toca', () => {
    for (const valor of ['2026-11-18T19:30', '2026-11-19T12:00', '2026-11-22T12:00']) {
      const rotulo = rotuloDaJanela(valor, agora);
      expect(horarioDoTexto(rotulo, agora)).toEqual({ valor });
    }
    expect(rotuloDaJanela('2026-11-18T19:30', agora)).toBe('Hoje 19:30');
    expect(rotuloDaJanela('2026-11-19T12:00', agora)).toBe('Amanhã 12:00');
    expect(rotuloDaJanela('2026-11-22T12:00', agora)).toBe('22/11 12:00');
  });

  it('lê também "8 da noite", "às 8", "8 e meia" e "meio-dia" (antes "8 da noite" não se entendia)', () => {
    expect(horarioDoTexto('8 da noite', agora)).toEqual({ valor: '2026-11-18T20:00' });
    expect(horarioDoTexto('hoje à noite às 8', agora)).toEqual({ valor: '2026-11-18T20:00' });
    expect(horarioDoTexto('amanhã 3 da tarde', agora)).toEqual({ valor: '2026-11-19T15:00' });
    expect(horarioDoTexto('às 8', agora)).toEqual({ valor: '2026-11-18T08:00' }); // a hora COMO FOI DITA
    expect(horarioDoTexto('8 e meia', agora)).toEqual({ valor: '2026-11-18T08:30' });
    expect(horarioDoTexto('8h e meia', agora)).toEqual({ valor: '2026-11-18T08:30' });
    expect(horarioDoTexto('às 8:15', agora)).toEqual({ valor: '2026-11-18T08:15' });
    expect(horarioDoTexto('meio-dia', agora)).toEqual({ valor: '2026-11-18T12:00' });
    expect(horarioDoTexto('amanhã meio dia e meia', agora)).toEqual({ valor: '2026-11-19T12:30' });
  });
});

describe('pedido agendado: "8 horas" pelo horário de atendimento da loja (regra do dono, 28/11/2026)', () => {
  // Quarta 18/11, 16:10. A loja dos HORARIOS atende das 18:00 às 23:00 na quarta.
  const agora = sp('2026-11-18T16:10');
  const conferir = (horarios: any, valor: string, ocupacao?: Map<string, number>) =>
    conferirHorario({ ajustes: LIGADO, valor, horarios, agora, preparoMin: 40, ocupacao });
  const escolher = (texto: string, horarios: any = HORARIOS, ocupacao?: Map<string, number>) => {
    const l = leiturasDoHorario(texto, agora);
    if (!l || 'tirar' in l) throw new Error(`não leu: ${texto}`);
    return escolherPeloAtendimento({
      leituras: l.leituras,
      preferePrimeira: l.preferePrimeira,
      serve: (v) => conferir(horarios, v, ocupacao).ok,
      atende: (v) => lojaAtendeNoHorario(horarios, v),
      agora,
    });
  };

  it('as leituras: hora de 1 a 11 sem "da manhã"/"da noite" tem duas; com o período, 0h ou 12h+, uma', () => {
    expect(leiturasDoHorario('8 horas', agora)).toEqual({ leituras: ['2026-11-18T08:00', '2026-11-18T20:00'], preferePrimeira: false });
    expect(leiturasDoHorario('hoje às 8', agora)).toEqual({ leituras: ['2026-11-18T08:00', '2026-11-18T20:00'], preferePrimeira: false });
    expect(leiturasDoHorario('amanhã 7h30', agora)).toEqual({ leituras: ['2026-11-19T07:30', '2026-11-19T19:30'], preferePrimeira: false });
    // "08:00" com o zero: as duas leituras, mas a escrita vale primeiro (é como as opções "Hoje 08:00" voltam).
    expect(leiturasDoHorario('Hoje 08:00', agora)).toEqual({ leituras: ['2026-11-18T08:00', '2026-11-18T20:00'], preferePrimeira: true });
    expect(leiturasDoHorario('8 da manhã', agora)).toEqual({ leituras: ['2026-11-18T08:00'], preferePrimeira: true });
    expect(leiturasDoHorario('8 da noite', agora)).toEqual({ leituras: ['2026-11-18T20:00'], preferePrimeira: true });
    expect(leiturasDoHorario('20 horas', agora)).toEqual({ leituras: ['2026-11-18T20:00'], preferePrimeira: true });
    expect(leiturasDoHorario('meio-dia', agora)).toEqual({ leituras: ['2026-11-18T12:00'], preferePrimeira: true });
    expect(leiturasDoHorario('o quanto antes', agora)).toEqual({ tirar: true });
    expect(leiturasDoHorario('à noite', agora)).toBeNull();
  });

  it('a loja que só atende à noite: "8 horas" é 20:00 (o caso do dono), "8 e meia" é 20:30, sem perguntar', () => {
    expect(escolher('agendar para as 8 horas')).toEqual({ valor: '2026-11-18T20:00', deOutroJeito: true });
    expect(escolher('hoje 8 e meia')).toEqual({ valor: '2026-11-18T20:30', deOutroJeito: true });
    // A opção que o próprio atendente ofereceu ("Hoje 08:00" não sai numa loja da noite; mas o "08:00" que a IA escreveu
    // por conta própria também vira 20:00 — a loja não atende às 8 da manhã).
    expect(escolher('Hoje 08:00')).toEqual({ valor: '2026-11-18T20:00', deOutroJeito: true });
    // "20 horas" e "8 da noite" já são 20:00.
    expect(escolher('20 horas')).toEqual({ valor: '2026-11-18T20:00', deOutroJeito: false });
    expect(escolher('8 da noite')).toEqual({ valor: '2026-11-18T20:00', deOutroJeito: false });
  });

  it('o cliente disse "8 da manhã" numa loja da noite: fica 08:00 (é dela a recusa, com os horários livres mais perto)', () => {
    const e = escolher('8 da manhã');
    expect(e).toEqual({ valor: '2026-11-18T08:00', deOutroJeito: false });
    expect(conferir(HORARIOS, '2026-11-18T08:00').ok).toBe(false);
  });

  it('a loja que atende de manhã e à noite: "8 horas" com as duas livres pergunta; "08:00" com o zero fica 08:00', () => {
    const diaTodo = [{ dia: 4, ativo: true, abre: '07:00', fecha: '23:00' }]; // quinta 19/11
    expect(escolher('amanhã 8 horas', diaTodo)).toEqual({ duvida: ['2026-11-19T08:00', '2026-11-19T20:00'] });
    expect(escolher('Amanhã 08:00', diaTodo)).toEqual({ valor: '2026-11-19T08:00', deOutroJeito: false });
    expect(escolher('amanhã 8 da noite', diaTodo)).toEqual({ valor: '2026-11-19T20:00', deOutroJeito: false });
  });

  it('as duas no atendimento e só uma com vaga: PERGUNTA — nunca troca calado para 12 h depois (B11 da 2ª rodada, 02/12)', () => {
    // Quinta 19/11 a loja abre às 10:00; com 40 min de preparo, as 10:00 não têm vaga (a cozinha começaria antes de abrir).
    const quinta = [{ dia: 4, ativo: true, abre: '10:00', fecha: '23:59' }];
    expect(conferir(quinta, '2026-11-19T10:00').ok).toBe(false);
    expect(conferir(quinta, '2026-11-19T22:00').ok).toBe(true);
    // Antes: ficava 22:00 ("o sistema não aceitou as 10:00, agendou para as 22:00"). Agora: "10 da manhã ou 22:00?".
    expect(escolher('quinta 10:00', quinta)).toEqual({ duvida: ['2026-11-19T10:00', '2026-11-19T22:00'] });
    // Respondida a dúvida, a manhã fica 10:00 — é dela a recusa, com os horários livres mais perto da manhã.
    expect(escolher('Amanhã 10:00 da manhã', quinta)).toEqual({ valor: '2026-11-19T10:00', deOutroJeito: false });
    const c = conferir(quinta, '2026-11-19T10:00');
    expect(c.ok === false && c.sugestoes.map((j) => j.valor)[0]).toBe('2026-11-19T10:45');
  });

  // ERR-1249 (a 8ª rodada, 03/12/2026 — B11): o rótulo "Amanhã 10:45" que o Regem ofereceu voltava como "10:45 ou 22:45?".
  it('o rótulo da manhã leva "da manhã" e volta com UMA leitura — o horário que o Regem ofereceu nunca vira a dúvida', () => {
    const quinta = [{ dia: 4, ativo: true, abre: '10:00', fecha: '23:59' }];
    for (const [valor, rotulo] of [
      ['2026-11-19T10:45', 'Amanhã 10:45 da manhã'],
      ['2026-11-18T08:00', 'Hoje 08:00 da manhã'],
      ['2026-11-22T11:30', '22/11 11:30 da manhã'],
      ['2026-11-19T12:00', 'Amanhã 12:00'],
      ['2026-11-19T22:45', 'Amanhã 22:45'],
      ['2026-11-19T00:30', 'Amanhã 00:30'],
    ] as const) {
      expect(rotuloDaJanela(valor, agora)).toBe(rotulo);
      expect(leiturasDoHorario(rotulo, agora)).toMatchObject({ leituras: [valor] });
      expect(horarioDoTexto(rotulo, agora)).toEqual({ valor });
    }
    expect(escolher(rotuloDaJanela('2026-11-19T10:45', agora), quinta)).toEqual({ valor: '2026-11-19T10:45', deOutroJeito: false });
    // Sem o período, a hora dita pelo cliente continua perguntando (a regra da 2ª rodada).
    expect(escolher('amanhã 10:45', quinta)).toEqual({ duvida: ['2026-11-19T10:45', '2026-11-19T22:45'] });
  });

  it('as 8 da manhã de HOJE já passaram (16:10): "8 horas" é 20:00, sem perguntar', () => {
    const diaTodo = [{ dia: 3, ativo: true, abre: '07:00', fecha: '23:00' }]; // quarta 18/11
    expect(escolher('8 horas', diaTodo)).toEqual({ valor: '2026-11-18T20:00', deOutroJeito: true });
  });

  it('a janela das 20:00 encheu: fica 20:00 (é dela a recusa "já encheu", com as livres mais perto), nunca 08:00', () => {
    const cheia = new Map([['2026-11-18T20:00', 4]]);
    expect(escolher('8 horas', HORARIOS, cheia)).toEqual({ valor: '2026-11-18T20:00', deOutroJeito: true });
    const c = conferir(HORARIOS, '2026-11-18T20:00', cheia);
    expect(c.ok === false && c.motivo).toBe('esgotada');
  });

  it('lojaAtendeNoHorario: dentro e fora do atendimento; sem horário cadastrado, o dia inteiro', () => {
    expect(lojaAtendeNoHorario(HORARIOS, '2026-11-18T20:00')).toBe(true);
    expect(lojaAtendeNoHorario(HORARIOS, '2026-11-18T08:00')).toBe(false);
    expect(lojaAtendeNoHorario(HORARIOS, '2026-11-18T23:00')).toBe(false); // fecha às 23:00
    expect(lojaAtendeNoHorario(HORARIOS, '2026-11-20T01:00')).toBe(true); // quinta vira a meia-noite até 02:00
    expect(lojaAtendeNoHorario([], '2026-11-18T08:00')).toBe(true);
    expect(lojaAtendeNoHorario(HORARIOS, 'lixo')).toBe(false);
  });
});

describe('pedido agendado: a hora por extenso (teste do dono, 29/11/2026 — "retirar às onze e meia")', () => {
  // Quarta 18/11, 21:11 — a loja do dono: das 19:00 à 00:30.
  const agora = sp('2026-11-18T21:11');
  const NOITE = [
    { dia: 3, ativo: true, abre: '19:00', fecha: '00:30' },
    { dia: 4, ativo: true, abre: '19:00', fecha: '00:30' },
  ];
  const escolher = (texto: string) => {
    const l = leiturasDoHorario(texto, agora);
    if (!l || 'tirar' in l) throw new Error(`não leu: ${texto}`);
    return escolherPeloAtendimento({
      leituras: l.leituras,
      preferePrimeira: l.preferePrimeira,
      serve: (v) => conferirHorario({ ajustes: LIGADO, valor: v, horarios: NOITE, agora, preparoMin: 20 }).ok,
      atende: (v) => lojaAtendeNoHorario(NOITE, v),
      agora,
    });
  };

  it('as palavras viram números antes da leitura de sempre', () => {
    expect(horaPorExtenso('onze e meia')).toBe('11:30');
    expect(horaPorExtenso('para retirar as onze e meia')).toBe('para retirar as 11:30');
    expect(horaPorExtenso('amanha as oito')).toBe('amanha as 8');
    expect(horaPorExtenso('oito horas')).toBe('8 horas');
    expect(horaPorExtenso('oito da noite')).toBe('8 da noite');
    expect(horaPorExtenso('quinze para as oito')).toBe('7:45');
    expect(horaPorExtenso('quinze pras oito')).toBe('7:45');
    expect(horaPorExtenso('vinte e uma e quinze')).toBe('21:15');
    expect(horaPorExtenso('vinte e duas horas')).toBe('22 horas');
    expect(horaPorExtenso('onze e vinte e cinco')).toBe('11:25');
    expect(horaPorExtenso('amanha onze')).toBe('amanha 11h');
    // O que já vem em número não muda.
    expect(horaPorExtenso('hoje 19:30')).toBe('hoje 19:30');
    expect(horaPorExtenso('8 e meia')).toBe('8:30');
  });

  it('as leituras: a hora por extenso sem período tem as duas, como "8 horas"', () => {
    expect(leiturasDoHorario('onze e meia', agora)).toEqual({ leituras: ['2026-11-18T11:30', '2026-11-18T23:30'], preferePrimeira: false });
    expect(leiturasDoHorario('para retirar às onze e meia', agora)).toEqual({
      leituras: ['2026-11-18T11:30', '2026-11-18T23:30'],
      preferePrimeira: false,
    });
    expect(leiturasDoHorario('amanhã às oito', agora)).toEqual({ leituras: ['2026-11-19T08:00', '2026-11-19T20:00'], preferePrimeira: false });
    expect(leiturasDoHorario('quinze para as oito da noite', agora)).toEqual({ leituras: ['2026-11-18T19:45'], preferePrimeira: true });
    expect(leiturasDoHorario('Onze e meia da noite', agora)).toEqual({ leituras: ['2026-11-18T23:30'], preferePrimeira: true });
  });

  it('a madrugada dita à noite é a que vem: meia-noite, meia-noite e meia, 1 da madrugada', () => {
    expect(leiturasDoHorario('meia-noite', agora)).toEqual({ leituras: ['2026-11-19T00:00'], preferePrimeira: true });
    expect(leiturasDoHorario('meia noite e meia', agora)).toEqual({ leituras: ['2026-11-19T00:30'], preferePrimeira: true });
    expect(leiturasDoHorario('1 da madrugada', agora)).toEqual({ leituras: ['2026-11-19T01:00'], preferePrimeira: true });
    // Sem o período, a madrugada não muda de dia (às 10:00, "às 2" pode ser 14:00 de hoje).
    expect(leiturasDoHorario('às 2', agora)).toEqual({
      leituras: ['2026-11-18T02:00', '2026-11-18T14:00'],
      preferePrimeira: false,
      queVem: '2026-11-19T02:00', // a da noite que vem, para quando nenhuma de hoje serve
    });
    // Com o dia dito, ou com a madrugada ainda por vir, não há "que vem".
    expect(leiturasDoHorario('amanhã às 2', agora)).not.toHaveProperty('queVem');
    expect(leiturasDoHorario('às 2', sp('2026-11-18T01:00'))).not.toHaveProperty('queVem');
    expect(leiturasDoHorario('às 8', agora)).not.toHaveProperty('queVem');
    // "00h30" é uma hora só: dita à noite, é a da virada.
    expect(leiturasDoHorario('00h30', agora)).toEqual({ leituras: ['2026-11-19T00:30'], preferePrimeira: true });
    // Meio-dia segue de hoje.
    expect(leiturasDoHorario('meio-dia e meia', agora)).toEqual({ leituras: ['2026-11-18T12:30'], preferePrimeira: true });
  });

  // C11 da rodada das 22h35 de 31/12/2026: "02h15" às 22:40 era lido como a madrugada que já tinha passado, e o Regem oferecia 23:30.
  it('a hora da madrugada sem o dia, dita à noite, é a da noite que vem; a loja que atende de tarde segue com a tarde', () => {
    const ate3 = [3, 4].map((dia) => ({ dia, ativo: true, abre: '19:00', fecha: '03:00' }));
    const em = (texto: string, quando: Date, horarios: any) => {
      const l = leiturasDoHorario(texto, quando);
      if (!l || 'tirar' in l) throw new Error(`não leu: ${texto}`);
      return escolherPeloAtendimento({
        ...l,
        serve: (v) => conferirHorario({ ajustes: LIGADO, valor: v, horarios, agora: quando, preparoMin: 20 }).ok,
        atende: (v) => lojaAtendeNoHorario(horarios, v),
        agora: quando,
      });
    };
    for (const t of ['02h15', 'às 2:15', 'Sim, mudar para 02h15']) expect([t, em(t, agora, ate3)]).toEqual([t, { valor: '2026-11-19T02:15', deOutroJeito: false }]);
    // Ao meio-dia, na loja que abre às 10:00, "às 2" é 14:00 de hoje, como antes.
    const diaTodo = [3, 4].map((dia) => ({ dia, ativo: true, abre: '10:00', fecha: '03:00' }));
    expect(em('às 2', sp('2026-11-18T12:00'), diaTodo)).toEqual({ valor: '2026-11-18T14:00', deOutroJeito: true });
    // A loja que fecha à meia-noite e meia não atende às 02:15 em dia nenhum: a madrugada que vem não entra.
    expect(em('02h15', agora, NOITE)).not.toEqual({ valor: '2026-11-19T02:15', deOutroJeito: false });
  });

  it('mudar a hora do pedido já agendado, sem dizer o dia: vale o dia do pedido, não hoje', () => {
    const com = (texto: string, pedido: string, quando = agora) => horarioDoTexto(comODiaDoAgendado(texto, sp(pedido), quando), quando);
    // O caso da rodada, na virada do ano: o pedido das 01:45 de amanhã mudado para "02h15".
    expect(com('Sim, mudar para 02h15', '2027-01-01T01:45', sp('2026-12-31T22:40'))).toEqual({ valor: '2027-01-01T02:15' });
    // O pedido de amanhã às 20:00 mudado para "20h30" não pode vir para hoje.
    expect(com('20h30', '2026-11-19T20:00')).toEqual({ valor: '2026-11-19T20:30' });
    expect(leiturasDoHorario(comODiaDoAgendado('às 8 e meia', sp('2026-11-19T20:00'), agora), agora)).toMatchObject({
      leituras: ['2026-11-19T08:30', '2026-11-19T20:30'],
    });
    // O das 23:45 mudado para "00h15" é a madrugada seguinte; o da 01:45 mudado para "23h30", a noite de antes.
    expect(com('00h15', '2026-11-18T23:45')).toEqual({ valor: '2026-11-19T00:15' });
    expect(com('23h30', '2026-11-19T01:45')).toEqual({ valor: '2026-11-18T23:30' });
    // Com o dia dito, ou sem hora, o texto fica como veio.
    for (const t of ['hoje 20h30', 'amanhã 20h30', 'sexta 20h30', '20/11 20h30', 'essa noite às 20h30', 'no almoço', 'sem agendar', '', null])
      expect([t, comODiaDoAgendado(t, sp('2026-11-21T20:00'), agora)]).toEqual([t, String(t ?? '')]);
  });

  it('o caso do dono: "onze e meia" às 21:11 numa loja da noite é 23:30 de hoje, sem perguntar', () => {
    expect(escolher('para retirar às onze e meia')).toEqual({ valor: '2026-11-18T23:30', deOutroJeito: true });
    expect(escolher('11h30')).toEqual({ valor: '2026-11-18T23:30', deOutroJeito: true });
    expect(escolher('amanhã às oito')).toEqual({ valor: '2026-11-19T20:00', deOutroJeito: true });
  });
});

describe('pedido agendado: o atendimento que atravessa a meia-noite (ERR-552)', () => {
  it('a véspera e o dia se juntam num trecho só quando se encostam ou se cruzam', () => {
    // quinta 19:00 → sexta 02:00: a madrugada de sexta é a continuação da quinta
    const sexta = trechosContinuos(HORARIOS, '2026-11-20');
    expect(sexta.map((t) => [emSaoPaulo(t.inicio).diaHora, emSaoPaulo(t.fim).diaHora])).toEqual([['2026-11-19T19:00', '2026-11-20T02:00']]);
    // sem horário: o dia inteiro encosta no anterior
    const semHorario = trechosContinuos([], '2026-11-21');
    expect(semHorario.map((t) => [emSaoPaulo(t.inicio).diaHora, emSaoPaulo(t.fim).diaHora])).toEqual([['2026-11-20T00:00', '2026-11-22T00:00']]);
  });

  it('a loja das 19:00 às 02:00 oferece as janelas da madrugada desde 00:00 (o preparo começa antes da meia-noite)', () => {
    const j = janelasDoDia({ horarios: HORARIOS, dia: '2026-11-20', agora: sp('2026-11-19T12:00'), antecedenciaMin: 45, preparoMin: 30, limite: null });
    expect(j.slice(0, 2).map((x) => x.valor)).toEqual(['2026-11-20T00:00', '2026-11-20T00:15']);
    expect(j[j.length - 1].valor).toBe('2026-11-20T01:45'); // a última termina às 02:00
  });

  it('sem horário cadastrado, a janela das 00:00 existe (antes, o preparo de 30 min a empurrava para as 00:30)', () => {
    const j = janelasDoDia({ horarios: [], dia: '2026-11-21', agora: sp('2026-11-20T12:00'), antecedenciaMin: 45, preparoMin: 30, limite: null });
    expect(j[0].valor).toBe('2026-11-21T00:00');
    expect(j).toHaveLength(96); // as 96 janelas de 15 min do dia
  });
});

describe('o pedido agendado na consulta do atendente (C11 da avaliação, 02/12/2026)', () => {
  const agora = sp('2026-11-18T14:05'); // quarta
  const cfg = { tempoEntregaMin: 40, tempoRetiradaMin: 20 };
  const base = { status: 'confirmado', statusPagamento: null, tipo: 'retirada', retiradaTipo: 'agendado' };

  it('aceito e longe do preparo: AGENDADO, quando a cozinha começa e que o horário ainda muda — nunca "EM PRODUÇÃO"', () => {
    const t = situacaoDoAgendadoParaOAtendente({ ...base, agendamento: sp('2026-11-18T17:15') }, cfg, agora)!;
    expect(t).toBe(
      'Seu pedido está AGENDADO para hoje, 17:15 e a loja já aceitou. Ainda não está em produção: a cozinha começa hoje às 16:55, e até lá o horário pode mudar.',
    );
    expect(t).not.toContain('EM PRODUÇÃO');
    // A entrega usa o preparo da entrega (40 min); o de amanhã diz "amanhã".
    expect(situacaoDoAgendadoParaOAtendente({ ...base, tipo: 'entrega', agendamento: sp('2026-11-19T12:00') }, cfg, agora)).toContain(
      'a cozinha começa amanhã às 11:20',
    );
    // Recebido e ainda não aceito.
    expect(situacaoDoAgendadoParaOAtendente({ ...base, status: 'novo', agendamento: sp('2026-11-18T17:15') }, cfg, agora)).toBe(
      'Seu pedido está AGENDADO para hoje, 17:15. Ainda não está em produção: a cozinha começa hoje às 16:55, e até lá o horário pode mudar.',
    );
  });

  it('depois que a cozinha começa (a mesma conta do cardápio: horário − preparo do tipo), em produção', () => {
    const ag = sp('2026-11-18T14:20'); // começa 14:00 (retirada, 20 min)
    expect(situacaoDoAgendadoParaOAtendente({ ...base, agendamento: ag }, cfg, agora)).toBe('Seu pedido agendado para hoje, 14:20 está EM PRODUÇÃO. 👨‍🍳');
    expect(inicioDoPreparo(ag, preparoDoTipo(cfg, 'retirada')).getTime()).toBeLessThanOrEqual(agora.getTime());
  });

  it('não é agendado por acontecer (ou espera o Pix): null — vale o texto de sempre', () => {
    const ag = sp('2026-11-18T17:15');
    expect(situacaoDoAgendadoParaOAtendente({ ...base, retiradaTipo: null, agendamento: ag }, cfg, agora)).toBeNull();
    expect(situacaoDoAgendadoParaOAtendente({ ...base, agendamento: null }, cfg, agora)).toBeNull();
    for (const status of ['pronto', 'despachado', 'concluido', 'cancelado'])
      expect(situacaoDoAgendadoParaOAtendente({ ...base, status, agendamento: ag }, cfg, agora)).toBeNull();
    expect(situacaoDoAgendadoParaOAtendente({ ...base, status: 'novo', statusPagamento: 'aguardando', agendamento: ag }, cfg, agora)).toBeNull();
  });
});
