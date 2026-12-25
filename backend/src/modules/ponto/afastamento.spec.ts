import {
  abonosDoPeriodo,
  avisoDeAnotado,
  CODIGOS_DO_AFASTAMENTO,
  contaDoAfastamento,
  diaDaVolta,
  fraseDoPonto,
  FRASES_DO_AFASTAMENTO,
  justificativaDoAfastamento,
  lerPedido,
  lerPeriodoDaLista,
  recusaPorCruzar,
  recusarFotoDoAtestado,
  seCruzam,
  somaDos60,
  ultimoDia,
  type DiaDoPonto,
} from './afastamento';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ANOTAR UM AFASTAMENTO (LD-9) — as regras e as frases, sem banco. O "hoje" e os números são os do protótipo
// (`mockups/regem-leitor-de-documentos.html`, aba "Exame e atestado"): 3 dias a partir de 23/12/2026, com 6, 0 ou 11 dias antes.
const HOJE = '2026-12-23';
const PESSOA = '11111111-2222-4333-8444-555555555555';
const p = (primeiroDia: string, dias: number) => ({ primeiroDia, dias });
const pedido = (mais: any = {}) => ({ colaboradorId: PESSOA, primeiroDia: '2026-12-23', dias: 3, ...mais });
/** A recusa: o código e a frase. */
const recusa = (f: () => unknown): { status: number; code: string; message: string; details?: any } => {
  try {
    f();
  } catch (e: any) {
    const r = e.getResponse();
    return { status: e.getStatus(), code: r.code, message: r.message, ...(r.details ? { details: r.details } : {}) };
  }
  throw new Error('esperava a recusa');
};

describe('o pedido: quem, o primeiro dia e quantos dias', () => {
  it('o certo passa, e a prévia aceita a quantidade em texto (veio na URL)', () => {
    expect(lerPedido(pedido(), HOJE)).toEqual({ colaboradorId: PESSOA, primeiroDia: '2026-12-23', dias: 3 });
    expect(lerPedido(pedido({ dias: '3' }), HOJE, true).dias).toBe(3);
    expect(recusa(() => lerPedido(pedido({ dias: '3' }), HOJE)).message).toBe(FRASES_DO_AFASTAMENTO.dias);
  });

  it.each(['motivo', 'justificativa', 'atestadoRef', 'cid', 'medico', 'tenantId'])('"%s" não entra: 400 com o nome do campo, antes de qualquer leitura', (campo) => {
    const r = recusa(() => lerPedido(pedido({ [campo]: 'x' }), HOJE));
    expect(r).toMatchObject({ status: 400, code: CODIGOS_DO_AFASTAMENTO.invalido });
    expect(r.message).toContain(`"${campo}"`);
  });

  it.each([0, -1, 181, 2.5, NaN, null, undefined, '', 'três', true])('quantos dias = %p: recusa', (dias) => {
    expect(recusa(() => lerPedido(pedido({ dias }), HOJE)).message).toBe('Digite de 1 a 180 dias.');
    expect(recusa(() => lerPedido(pedido({ dias }), HOJE, true)).message).toBe('Digite de 1 a 180 dias.');
  });

  it('o dia tem de existir e ficar a até um ano de hoje', () => {
    for (const primeiroDia of ['2027-02-30', '23/12/2026', '2026-12-23T00:00:00Z', '', null, undefined, 20261223]) {
      expect(recusa(() => lerPedido(pedido({ primeiroDia }), HOJE)).message).toBe('Escolha o primeiro dia.');
    }
    expect(lerPedido(pedido({ primeiroDia: '2025-12-22' }), HOJE).primeiroDia).toBe('2025-12-22');
    expect(recusa(() => lerPedido(pedido({ primeiroDia: '2025-12-21' }), HOJE)).message).toBe(FRASES_DO_AFASTAMENTO.longe);
    expect(recusa(() => lerPedido(pedido({ primeiroDia: '2062-12-23' }), HOJE)).message).toBe(FRASES_DO_AFASTAMENTO.longe);
  });

  it('sem a pessoa, com id que não é id ou com lista no lugar do objeto: recusa', () => {
    expect(recusa(() => lerPedido(pedido({ colaboradorId: '6' }), HOJE)).message).toBe('Escolha quem.');
    expect(recusa(() => lerPedido(pedido({ colaboradorId: [PESSOA] }), HOJE)).message).toBe('Escolha quem.');
    for (const corpo of [null, undefined, [], 'texto', 3]) expect(recusa(() => lerPedido(corpo, HOJE)).status).toBe(400);
  });

  it('a lista: sem período, o que terminou nos últimos 60 dias em diante', () => {
    expect(lerPeriodoDaLista({}, HOJE)).toEqual({ de: '2026-10-24', ate: null, colaboradorId: null });
    expect(lerPeriodoDaLista({ de: '2026-01-01', ate: '2026-12-31', colaboradorId: PESSOA }, HOJE)).toEqual({ de: '2026-01-01', ate: '2026-12-31', colaboradorId: PESSOA });
    expect(recusa(() => lerPeriodoDaLista({ de: '2026-12-31', ate: '2026-12-01' }, HOJE)).message).toBe('O período termina antes de começar.');
    expect(recusa(() => lerPeriodoDaLista({ de: '2026-13-01' }, HOJE)).status).toBe(400);
    expect(recusa(() => lerPeriodoDaLista({ pagina: '2' }, HOJE)).message).toContain('"pagina"');
  });
});

describe('as datas e a soma dos 60 dias', () => {
  it('os casos do protótipo: 6, 0 e 11 dias antes', () => {
    const tres = p('2026-12-23', 3);
    expect(contaDoAfastamento(tres, [p('2026-11-30', 6)])).toEqual({
      ultimoDia: '2026-12-25',
      volta: '2026-12-26',
      soma60: 9,
      passaDe15: false,
      titulo: '3 dias de afastamento',
      texto: 'Fica fora de 23/12/2026 a 25/12/2026. Volta 26/12/2026. Com este, são 9 dias nos últimos 60.',
    });
    expect(contaDoAfastamento(tres, []).texto).toContain('são 3 dias nos últimos 60.');
    expect(contaDoAfastamento(tres, [p('2026-11-20', 11)])).toMatchObject({ soma60: 14, passaDe15: false });
  });

  it('11 antes + 5 = 16: passa de 15, e a frase manda avisar a contabilidade antes do 16º', () => {
    const r = contaDoAfastamento(p('2026-12-23', 5), [p('2026-11-20', 11)]);
    expect(r).toMatchObject({ soma60: 16, passaDe15: true, titulo: 'Passa de 15 dias em 60' });
    expect(r.texto).toBe(
      'Fica fora de 23/12/2026 a 27/12/2026. Volta 28/12/2026. Com este, são 16 dias nos últimos 60. Se for pelo mesmo motivo, do 16º dia em diante é com a Previdência: avise a contabilidade antes disso.',
    );
    // na conta exata, 15 ainda é da empresa
    expect(contaDoAfastamento(p('2026-12-23', 4), [p('2026-11-20', 11)])).toMatchObject({ soma60: 15, passaDe15: false });
  });

  it('30 dias ou mais: a volta pede o exame de retorno; 29, não', () => {
    expect(contaDoAfastamento(p('2026-12-23', 30), []).texto).toMatch(/Na volta, precisa do exame de retorno\.$/);
    expect(contaDoAfastamento(p('2026-12-23', 29), []).texto).not.toContain('exame de retorno');
  });

  it('1 dia: "fica fora em", sem "de … a …"', () => {
    expect(contaDoAfastamento(p('2026-12-23', 1), []).texto).toBe('Fica fora em 23/12/2026. Volta 24/12/2026. Com este, é 1 dia nos últimos 60.');
  });

  it('virada de ano, fim de mês e ano bissexto', () => {
    expect(ultimoDia(p('2026-12-31', 2))).toBe('2027-01-01');
    expect(diaDaVolta(p('2026-12-31', 1))).toBe('2027-01-01');
    expect(ultimoDia(p('2028-02-28', 2))).toBe('2028-02-29');
    expect(diaDaVolta(p('2028-02-28', 2))).toBe('2028-03-01');
    expect(ultimoDia(p('2027-02-28', 2))).toBe('2027-03-01');
    expect(ultimoDia(p('2026-12-23', 180))).toBe('2027-06-20');
  });

  it('a janela: entra o que ainda tinha algum dia nos 60 antes; o que terminou no 61º fica de fora', () => {
    // 60 dias antes de 23/12/2026 = 24/10/2026
    expect(somaDos60(p('2026-12-23', 3), [p('2026-10-24', 1)])).toEqual({ dias: 4, antigos: false });
    expect(somaDos60(p('2026-12-23', 3), [p('2026-10-23', 1)])).toEqual({ dias: 3, antigos: false });
    // começou antes da janela e terminou dentro: entra inteiro, e a frase não diz "nos últimos 60"
    const longo = p('2026-10-15', 20);
    expect(somaDos60(p('2026-12-23', 3), [longo])).toEqual({ dias: 23, antigos: true });
    expect(contaDoAfastamento(p('2026-12-23', 3), [longo]).texto).toContain('Com este, são 23 dias, contando os afastamentos dos últimos 60.');
    // o que vem DEPOIS deste não entra na soma dele
    expect(somaDos60(p('2026-12-23', 3), [p('2027-01-10', 5)]).dias).toBe(3);
  });

  it('anotado fora de ordem: o que já estava anotado depois deste passa dos 15 por causa dele', () => {
    const r = contaDoAfastamento(p('2026-12-23', 5), [p('2027-01-10', 12)]);
    expect(r).toMatchObject({ soma60: 5, passaDe15: true, titulo: 'Passa de 15 dias em 60' });
    expect(r.texto).toContain('O de 10/01/2027, já anotado, passa de 15 dias com este. Se for pelo mesmo motivo');
    // o que já passava sozinho não é por causa deste: não repete o aviso
    expect(contaDoAfastamento(p('2026-12-23', 5), [p('2027-01-10', 20)]).passaDe15).toBe(false);
  });

  it('dois períodos se cruzam quando dividem um dia; encostados, não', () => {
    expect(seCruzam(p('2026-12-23', 3), p('2026-12-25', 1))).toBe(true);
    expect(seCruzam(p('2026-12-23', 3), p('2026-12-26', 1))).toBe(false);
    expect(seCruzam(p('2026-12-23', 3), p('2026-12-20', 3))).toBe(false);
    expect(seCruzam(p('2026-12-23', 3), p('2026-12-01', 60))).toBe(true);
  });
});

describe('os dias da escala que saem abonados', () => {
  const dia = (data: string, mais: Partial<DiaDoPonto> = {}): DiaDoPonto => ({ data, esperadoMin: 480, trabalhadoMin: 0, abonoMin: 0, marcacoes: [], ...mais });

  it('só os escalados: a folga não ganha abono, e fora do período nada muda', () => {
    const r = abonosDoPeriodo(p('2026-12-23', 3), [
      dia('2026-12-22'),
      dia('2026-12-24'),
      dia('2026-12-23'),
      dia('2026-12-25', { esperadoMin: 0 }),
      dia('2026-12-26'),
    ]);
    expect(r).toEqual({
      escalados: ['2026-12-23', '2026-12-24'],
      abonar: [
        { data: '2026-12-23', minutos: null },
        { data: '2026-12-24', minutos: null },
      ],
      jaAbonados: [],
      comMarcacao: [],
    });
    expect(fraseDoPonto(r)).toBe('O ponto abona 2 dias escalados: 23/12 e 24/12.');
  });

  it('o que já está abonado fica como está', () => {
    const r = abonosDoPeriodo(p('2026-12-23', 2), [dia('2026-12-23', { abonoMin: 480 }), dia('2026-12-24')]);
    expect(r.abonar).toEqual([{ data: '2026-12-24', minutos: null }]);
    expect(r.jaAbonados).toEqual(['2026-12-23']);
    expect(fraseDoPonto(r)).toBe('O ponto abona 1 dia escalado: 24/12. 1 dia já estava abonado: 23/12.');
  });

  it('a pessoa trabalhou parte do dia: abona só o que faltou e manda conferir', () => {
    const r = abonosDoPeriodo(p('2026-12-23', 1), [dia('2026-12-23', { trabalhadoMin: 180, marcacoes: [{}, {}] })]);
    expect(r.abonar).toEqual([{ data: '2026-12-23', minutos: 300 }]);
    expect(r.comMarcacao).toEqual(['2026-12-23']);
    expect(fraseDoPonto(r)).toBe('O ponto abona 1 dia escalado: 23/12. Tem marcação em 23/12: abona só o que faltou. Confira o ponto.');
  });

  it('jornada inteira cumprida: nada a abonar; marcação desconsiderada não conta como presença', () => {
    const inteiro = abonosDoPeriodo(p('2026-12-23', 1), [dia('2026-12-23', { trabalhadoMin: 500, marcacoes: [{}, {}] })]);
    expect(inteiro).toMatchObject({ abonar: [], comMarcacao: ['2026-12-23'] });
    const engano = abonosDoPeriodo(p('2026-12-23', 1), [dia('2026-12-23', { marcacoes: [{ desconsiderada: true }] })]);
    expect(engano).toMatchObject({ abonar: [{ data: '2026-12-23', minutos: null }], comMarcacao: [] });
  });

  it('nenhum dia na escala: a tela diz que o ponto não muda; na Secullum, que lá também se lança', () => {
    const r = abonosDoPeriodo(p('2026-12-23', 3), [dia('2026-12-23', { esperadoMin: 0 })]);
    expect(fraseDoPonto(r)).toBe('Nenhum desses dias está na escala: o ponto não muda.');
    expect(fraseDoPonto(r, true)).toBe('Nenhum desses dias está na escala: o ponto não muda. O ponto desta loja é na Secullum: o abono se lança lá também.');
  });

  it('muitos dias: a frase conta, sem listar um por um', () => {
    const dias = Array.from({ length: 6 }, (_, i) => dia(`2026-12-${23 + i}`));
    expect(fraseDoPonto(abonosDoPeriodo(p('2026-12-23', 6), dias))).toBe('O ponto abona 6 dias escalados.');
  });
});

describe('o que fica escrito', () => {
  it('a justificativa do ajuste traz só o período', () => {
    expect(justificativaDoAfastamento(p('2026-12-23', 3))).toBe('Afastamento de 3 dias (23/12/2026 a 25/12/2026)');
    expect(justificativaDoAfastamento(p('2026-12-23', 1))).toBe('Afastamento de 1 dia (23/12/2026)');
  });

  it('o aviso depois de anotar é o do protótipo; o repetido diz que nada mudou', () => {
    expect(avisoDeAnotado(p('2026-12-23', 3), 2, false)).toBe('Anotado: 3 dias, a partir de 23/12/2026. O ponto abona os dias escalados.');
    expect(avisoDeAnotado(p('2026-12-23', 3), 0, false)).toBe('Anotado: 3 dias, a partir de 23/12/2026. O ponto não mudou.');
    expect(avisoDeAnotado(p('2026-12-23', 3), 0, true)).toBe('Esse afastamento já estava anotado: 3 dias, a partir de 23/12/2026. Nada mudou.');
    expect(avisoDeAnotado(p('2026-12-23', 3), 1, true)).toBe('Esse afastamento já estava anotado: 3 dias, a partir de 23/12/2026. O ponto abonou mais 1 dia escalado.');
  });

  it('em cima de outro já anotado: 409 com o que está lá e por onde continuar', () => {
    const r = recusaPorCruzar('Diego Ramos', p('2026-12-20', 5));
    expect(r.getStatus()).toBe(409);
    expect(r.getResponse()).toEqual({
      message: 'Diego Ramos já tem um afastamento anotado de 20/12/2026 a 24/12/2026. Se o papel novo continua esse, anote a partir de 25/12/2026.',
      code: 'AFASTAMENTO_SOBREPOSTO',
      details: { primeiroDia: '2026-12-20', ultimoDia: '2026-12-24', dias: 5 },
    });
  });

  it('a foto do atestado não entra mais no ajuste do ponto: 400 com a frase, até vazia', () => {
    for (const atestadoRef of ['https://exemplo.invalid/foto.jpg', '', null, undefined]) {
      expect(recusa(() => recusarFotoDoAtestado({ tipo: 'atestado', atestadoRef }))).toEqual({
        status: 400,
        code: 'PONTO_SEM_FOTO_DO_ATESTADO',
        message: 'O ponto não guarda mais a foto do atestado. Anote só o primeiro dia e quantos dias.',
      });
    }
    for (const corpo of [{ tipo: 'atestado' }, {}, null, undefined, 'x']) expect(() => recusarFotoDoAtestado(corpo)).not.toThrow();
  });
});
