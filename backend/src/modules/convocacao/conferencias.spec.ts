import { dataNoFusoDaLoja } from '../../common/data';
import { ITENS_DA_PASTA, pastaDoMotofrete, type DocumentoDaPasta } from '../../common/motofrete';
import {
  conferenciaDoMotofrete,
  conferirConvocacao,
  detalheDoDescanso,
  ultimoDiaParaConvocar,
  type EntradaDasConferencias,
} from './conferencias';
import { FRASE_PRAZO_NO_DIA_DO_TURNO, O_REGEM_RECUSA_A_ANTECEDENCIA } from './textos';

// AS CONFERÊNCIAS DA CONVOCAÇÃO (frente 3 da contratação, fase 7; protótipo `regem-contratacao-intermitente.html`, aba
// "Convocação", seção 3): a ordem da gaveta (A:129–141), cada ✓ com o texto do protótipo e cada trava com a frase LITERAL da
// tabela "Quando cada conferência trava" (A:163–171), que vira a mensagem do 400. Os 3 dias contam pelo dia da LOJA: às 23h59
// de São Paulo, o UTC já virou o dia. Função pura — sem banco.

const PISO = { centavos: 190_680, fonte: 'a convenção coletiva dos garçons e atendentes de mesa, piso normal' };

/** A Ana, no sáb., 23/01/2027, das 19h às 3h com o intervalo das 21h às 22h, convocada na qua., 20/01 (o último dia). */
function entrada(mudar: Partial<EntradaDasConferencias> = {}): EntradaDasConferencias {
  return {
    hoje: '2027-01-20',
    prazoDaResposta: '2027-01-21',
    turno: { data: '2027-01-23', inicio: '19:00', fim: '03:00', pausaInicio: '21:00', pausaFim: '22:00', setor: 'Salão' },
    pessoa: { nome: 'Ana Lima', sexo: 'F' },
    admissao: { contratoFeito: true, esocialAceito: true, asoApto: true, horaDiaCentavos: 5000, horaNoiteCentavos: null },
    menor18: false,
    ferias: false,
    piso: PISO,
    escala: { bloqueios: [], turnos: [] },
    repeticao: { n: 2, datas: ['2027-01-16'], noite: true },
    relogio: null,
    ...mudar,
  };
}

const IGOR = { nome: 'Igor Campos', sexo: 'M' };

describe('as conferências da convocação · a gaveta (A:129–141)', () => {
  it('tudo certo: as linhas na ordem da gaveta, cada ✓ com o texto do protótipo, e o botão', () => {
    const r = conferirConvocacao(entrada());
    expect(r.linhas.map((l) => l.codigo)).toEqual(['antecedencia', 'contrato', 'esocial', 'aso', 'ferias', 'idade', 'piso', 'escala', 'repeticao']);
    expect(r.linhas.map((l) => [l.ok, l.titulo, l.detalhe, l.frase])).toEqual([
      [true, 'Antecedência: 3 dias corridos', 'Hoje, qua., 20/01, é o último dia para o sáb., 23/01.', null],
      [
        true,
        'Contrato intermitente assinado',
        'A hora é de R$ 50,00; das 22h às 5h, a hora tem 52 min 30 s e vale 20% a mais. Com o valor da hora de dia e de noite.',
        null,
      ],
      [true, 'Registro no eSocial com o recibo', 'A admissão foi aceita pelo eSocial, o sistema do governo que recebe admissões e folhas.', null],
      [true, 'ASO "apto" registrado', 'O ASO é o atestado de saúde ocupacional, o resultado do exame admissional.', null],
      [
        true,
        'Fora do mês de férias',
        'A cada 12 meses de contrato, um mês sem convocação (CLT, art. 452-A §9º). O Regem confere pelas férias marcadas na Escala.',
        null,
      ],
      [true, '18 anos ou mais', 'Menor de 18 não pega turno que passa das 22h, e este vai até as 3h.', null],
      [
        true,
        'A hora acima do piso (÷210)',
        'R$ 50,00 contra R$ 9,08, o maior piso da função na data (a convenção coletiva dos garçons e atendentes de mesa, piso ' +
          'normal, pelo divisor 210). O mínimo-hora é R$ 8,30.',
        null,
      ],
      [true, 'Regras da Escala', '11 h de descanso entre os dias, intervalo antes de 6 h seguidas e nenhum turno ao mesmo tempo.', null],
      [
        true,
        'Sem repetição',
        'Seria o 2º sábado seguido. O alerta da mesma pessoa nos mesmos dias vem a partir da 3ª semana seguida (proposta).',
        null,
      ],
    ]);
    expect(r).toMatchObject({
      pode: true,
      pedeMotivo: false,
      mensagem: 'Tudo certo para convocar a Ana.',
      recusa: null,
      perguntaDoMotivo: null,
      notaDoMotivo: null,
      botao: 'Convocar a Ana',
      fraseQueTrava: null,
    });
    // Sem piso cadastrado: o mínimo-hora (fora do protótipo).
    expect(conferirConvocacao(entrada({ piso: null })).linhas.find((l) => l.codigo === 'piso')?.detalhe).toBe(
      'R$ 50,00 contra R$ 8,30, o mínimo-hora na data (pelo divisor 210). A função não tem piso cadastrado.',
    );
    // A hora da noite do contrato acima dos 20% aparece com o valor dela (fora do protótipo).
    expect(
      conferirConvocacao(entrada({ admissao: { contratoFeito: true, esocialAceito: true, asoApto: true, horaDiaCentavos: 5000, horaNoiteCentavos: 7000 } }))
        .linhas[1].detalhe,
    ).toBe('A hora é de R$ 50,00; das 22h às 5h, a hora tem 52 min 30 s e vale R$ 70,00. Com o valor da hora de dia e de noite.');
  });

  it('cada trava com a frase LITERAL da tabela (A:163–171), que vira a mensagem do 400', () => {
    // Antecedência: sex., 22/01 convocada na qua., 20/01 — 2 dias corridos.
    const ant = conferirConvocacao(entrada({ turno: { ...entrada().turno, data: '2027-01-22' } }));
    expect(ant.linhas[0]).toEqual({
      codigo: 'antecedencia',
      ok: false,
      titulo: 'Antecedência: 2 dias corridos',
      detalhe: 'A convocação precisa de pelo menos 3.',
      frase: 'Faltam 2 dias corridos. A convocação precisa de pelo menos 3.',
    });
    expect(ant).toMatchObject({
      pode: false,
      mensagem: 'O Regem recusa: menos de 3 dias corridos.',
      fraseQueTrava: 'Faltam 2 dias corridos. A convocação precisa de pelo menos 3.',
      recusa:
        'Faltam 2 dias corridos para sex., 22/01. A convocação precisa de pelo menos 3 dias corridos (CLT, art. 452-A §1º): o ' +
        'último dia para convocar este turno foi ter., 19/01. Sem convocação, o turno fica em aberto na Escala.',
    });
    expect(O_REGEM_RECUSA_A_ANTECEDENCIA).toBe('O Regem recusa: menos de 3 dias corridos.');

    const frases: Array<[Partial<EntradaDasConferencias>, string, string]> = [
      [
        { admissao: { ...entrada().admissao, contratoFeito: false } },
        'contrato',
        'Sem contrato intermitente assinado. Mande o contrato pela admissão.',
      ],
      [
        { admissao: { ...entrada().admissao, esocialAceito: false } },
        'esocial',
        'Falta o recibo do registro no eSocial. A primeira convocação espera por ele.',
      ],
      [{ admissao: { ...entrada().admissao, asoApto: false } }, 'aso', "Sem o ASO 'apto' registrado, o primeiro turno não sai."],
      [{ ferias: true }, 'ferias', 'Está no mês de férias do contrato: sem convocação nesse mês.'],
      [{ menor18: true }, 'idade', 'Menor de 18 não trabalha depois das 22h, e este turno vai até as 3h.'],
      [
        { admissao: { ...entrada().admissao, horaDiaCentavos: 907 } },
        'piso',
        'A hora do contrato ficou abaixo do maior piso da função na data (÷210). A hora precisa subir antes de convocar.',
      ],
      [{ escala: { bloqueios: [{ regra: 'interjornada', nivel: 'bloqueio', msg: 'x' }], turnos: [] } }, 'escala', 'Menos de 11 h de descanso entre os dias'],
      [{ escala: { bloqueios: [{ regra: 'intrajornada', nivel: 'bloqueio', msg: 'x' }], turnos: [] } }, 'escala', 'Mais de 6 h sem intervalo'],
      [{ escala: { bloqueios: [{ regra: 'sobreposicao', nivel: 'bloqueio', msg: 'x' }], turnos: [] } }, 'escala', 'Dois turnos ao mesmo tempo'],
    ];
    for (const [mudar, codigo, frase] of frases) {
      const r = conferirConvocacao(entrada(mudar));
      const linha = r.linhas.find((l) => l.codigo === codigo)!;
      expect([codigo, linha.ok, linha.frase]).toEqual([codigo, false, frase]);
      expect(r.pode).toBe(false);
      expect(r.fraseQueTrava).toBe(frase);
      expect(r.recusa).toBeNull();
      // Só a linha que trava muda; as outras continuam ✓.
      expect(r.linhas.filter((l) => l.ok === false).map((l) => l.codigo)).toEqual([codigo]);
      if (codigo !== 'escala') expect(r.mensagem).toBe(frase);
    }
    // O ✕ da idade e do piso com o título da gaveta.
    expect(conferirConvocacao(entrada({ menor18: true })).linhas[5].titulo).toBe('Menor de 18 anos');
    expect(conferirConvocacao(entrada({ admissao: { ...entrada().admissao, horaDiaCentavos: 907 } })).linhas[6].titulo).toBe('A hora abaixo do piso (÷210)');
    // Sem piso, ou com o piso do ano anterior abaixo do mínimo, quem trava é o salário mínimo da data (÷210).
    for (const piso of [null, { centavos: 100_000, fonte: null }]) {
      const l = conferirConvocacao(entrada({ piso, admissao: { ...entrada().admissao, horaDiaCentavos: 500 } })).linhas[6];
      expect(l.titulo).toBe('A hora abaixo do salário mínimo (÷210)');
      expect(l.frase).toMatch(/^A hora do contrato ficou abaixo do salário mínimo por hora na data \(÷210\), R\$ \d,\d\d\. A hora precisa subir antes de convocar\.$/);
    }
    // Na hora do piso, igual passa (R$ 9,08).
    expect(conferirConvocacao(entrada({ admissao: { ...entrada().admissao, horaDiaCentavos: 908 } })).pode).toBe(true);
    // O menor de 18 num turno de dia passa; um que começa de madrugada trava com a frase do começo (fora do protótipo).
    const dia = { ...entrada().turno, inicio: '10:00', fim: '19:00', pausaInicio: '14:00', pausaFim: '15:00' };
    expect(conferirConvocacao(entrada({ menor18: true, turno: dia })).linhas[5]).toMatchObject({ ok: true, titulo: 'Menor de 18, turno de dia' });
    expect(conferirConvocacao(entrada({ menor18: true, turno: { ...dia, inicio: '04:00', fim: '12:00' } })).fraseQueTrava).toBe(
      'Menor de 18 não trabalha entre as 22h e as 5h, e este turno começa às 4h.',
    );
  });

  it('as regras da Escala: o descanso com o turno vizinho (A:139) e a mensagem do Igor (A:153)', () => {
    const vizinho = { fonte: 'convocacao' as const, data: '2027-01-24', turno: { horaInicio: '11:00', horaFim: '19:00' } };
    const r = conferirConvocacao(
      entrada({
        pessoa: IGOR,
        escala: { bloqueios: [{ regra: 'interjornada', nivel: 'bloqueio', msg: 'Interjornada de 8h' }], turnos: [vizinho] },
      }),
    );
    expect(r.linhas[7]).toEqual({
      codigo: 'escala',
      ok: false,
      titulo: 'Regras da Escala: menos de 11 h de descanso',
      detalhe: 'Este turno acaba às 3h de dom., 24/01, e o Igor já está convocado para as 11h do mesmo dia: 8 h de descanso. A Escala pede 11 h.',
      frase: 'Menos de 11 h de descanso entre os dias',
    });
    expect(r).toMatchObject({
      pode: false,
      mensagem: 'O Igor não pode ser convocado para este turno: menos de 11 h de descanso.',
      botao: 'Convocar o Igor',
      fraseQueTrava: 'Menos de 11 h de descanso entre os dias',
    });
    // O vizinho da Escala e o de antes deste turno (fora do protótipo).
    const turno = { data: '2027-01-23', inicio: '19:00', fim: '03:00' };
    expect(detalheDoDescanso(turno, [{ ...vizinho, fonte: 'escala' }], IGOR)).toBe(
      'Este turno acaba às 3h de dom., 24/01, e o Igor já está na Escala às 11h do mesmo dia: 8 h de descanso. A Escala pede 11 h.',
    );
    expect(
      detalheDoDescanso(turno, [{ fonte: 'escala', data: '2027-01-23', turno: { horaInicio: '06:00', horaFim: '14:00' } }], { nome: 'Ana Lima', sexo: 'F' }),
    ).toBe('A Ana sai às 14h de sáb., 23/01 (o turno da Escala), e este turno começa às 19h do mesmo dia: 5 h de descanso. A Escala pede 11 h.');
    // Sem o sexo no cadastro, o Regem não põe o artigo.
    expect(detalheDoDescanso(turno, [vizinho], { nome: 'Igor Campos', sexo: null })).toBe(
      'Este turno acaba às 3h de dom., 24/01, e Igor já tem convocação para as 11h do mesmo dia: 8 h de descanso. A Escala pede 11 h.',
    );
    // Sem vizinho perto: a mensagem da Escala.
    expect(detalheDoDescanso(turno, [], IGOR)).toBeNull();
    const semVizinho = conferirConvocacao(entrada({ escala: { bloqueios: [{ regra: 'interjornada', nivel: 'bloqueio', msg: 'Interjornada de 8h' }], turnos: [] } }));
    expect(semVizinho.linhas[7].detalhe).toBe('Interjornada de 8h');
    // As outras regras com a mensagem delas.
    expect(conferirConvocacao(entrada({ pessoa: IGOR, escala: { bloqueios: [{ regra: 'sobreposicao', nivel: 'bloqueio', msg: 'x' }], turnos: [] } })).mensagem).toBe(
      'O Igor não pode ser convocado para este turno: dois turnos ao mesmo tempo.',
    );
    // Um aviso da Escala (não bloqueio) que não é destas três não trava.
    expect(conferirConvocacao(entrada({ escala: { bloqueios: [{ regra: 'dsr', nivel: 'bloqueio', msg: 'x' }], turnos: [] } })).pode).toBe(true);
  });

  it('a repetição: da 3ª semana em diante não trava, pede o motivo (A:141, A:150) — e o motivo não destrava a Escala (A:151)', () => {
    const rep = { n: 4, datas: ['2027-01-02', '2027-01-09', '2027-01-16'], noite: true };
    const r = conferirConvocacao(entrada({ pessoa: IGOR, turno: { ...entrada().turno, setor: 'Cozinha' }, repeticao: rep }));
    expect(r.linhas[8]).toEqual({
      codigo: 'repeticao',
      ok: 'aviso',
      titulo: 'A mesma pessoa nos mesmos dias',
      detalhe:
        'Seria o 4º sábado seguido à noite na cozinha (02, 09 e 16/01). Escala fixa com o rótulo de intermitente já anulou ' +
        'contrato na Justiça do Trabalho (TRT15, o Tribunal Regional do Trabalho da 15ª Região, em 2025). Para convocar, registre ' +
        'o motivo, ou ofereça a vaga CLT.',
      frase: 'Não trava: pede o motivo e oferece a vaga CLT.',
    });
    expect(r).toMatchObject({
      pode: true,
      pedeMotivo: true,
      mensagem: 'Para convocar, registre o motivo, ou ofereça a vaga CLT.',
      perguntaDoMotivo: 'Por que o Igor de novo no sábado? (fica gravado)',
      notaDoMotivo: null,
      fraseQueTrava: null,
    });
    // Com a Escala travando junto: a nota do motivo (A:151) e o 400 pela Escala.
    const junto = conferirConvocacao(
      entrada({
        pessoa: IGOR,
        repeticao: rep,
        escala: { bloqueios: [{ regra: 'interjornada', nivel: 'bloqueio', msg: 'x' }], turnos: [] },
      }),
    );
    expect(junto).toMatchObject({
      pode: false,
      pedeMotivo: true,
      notaDoMotivo: 'O motivo não destrava o descanso: com menos de 11 h, o Igor não pode ser convocado para este turno.',
      mensagem: 'O Igor não pode ser convocado para este turno: menos de 11 h de descanso.',
    });
    // A 3ª semana já pede o motivo; a 1ª não fala da semana passada (fora do protótipo).
    expect(conferirConvocacao(entrada({ repeticao: { n: 3, datas: ['2027-01-09', '2027-01-16'], noite: true } })).pedeMotivo).toBe(true);
    expect(conferirConvocacao(entrada({ repeticao: { n: 1, datas: [], noite: true } })).linhas[8].detalhe).toBe(
      'Não pegou o sábado da semana passada. O alerta da mesma pessoa nos mesmos dias vem a partir da 3ª semana seguida (proposta).',
    );
  });

  it('o prazo da resposta que cairia no dia do turno trava como a antecedência (feriados seguidos da loja)', () => {
    const r = conferirConvocacao(entrada({ prazoDaResposta: '2027-01-23' }));
    expect(r.linhas[0]).toEqual({
      codigo: 'antecedencia',
      ok: false,
      titulo: 'Antecedência: 3 dias corridos',
      detalhe: FRASE_PRAZO_NO_DIA_DO_TURNO,
      frase: FRASE_PRAZO_NO_DIA_DO_TURNO,
    });
    expect(r).toMatchObject({ pode: false, mensagem: FRASE_PRAZO_NO_DIA_DO_TURNO, recusa: null, fraseQueTrava: FRASE_PRAZO_NO_DIA_DO_TURNO });
    // A véspera do turno ainda serve; o prazo não conferido (null) não trava.
    expect(conferirConvocacao(entrada({ prazoDaResposta: '2027-01-22' })).pode).toBe(true);
    expect(conferirConvocacao(entrada({ prazoDaResposta: null })).pode).toBe(true);
  });

  it('os 3 dias pelo dia da LOJA: às 23h59 de qua., 20/01 em São Paulo, o UTC já está na quinta', () => {
    const as2359 = new Date('2027-01-21T02:59:00Z');
    const hojeNaLoja = dataNoFusoDaLoja(as2359, 'America/Sao_Paulo');
    expect(hojeNaLoja).toBe('2027-01-20');
    expect(as2359.toISOString().slice(0, 10)).toBe('2027-01-21');
    // Pelo dia da loja, ainda é o último dia: convoca.
    expect(conferirConvocacao(entrada({ hoje: hojeNaLoja })).pode).toBe(true);
    // Pelo UTC seriam só 2 dias — a recusa errada que o Regem não dá.
    expect(conferirConvocacao(entrada({ hoje: as2359.toISOString().slice(0, 10) })).mensagem).toBe('O Regem recusa: menos de 3 dias corridos.');
    // A loja de Manaus (uma hora atrás) às 23h59 dela também é quarta.
    expect(dataNoFusoDaLoja(new Date('2027-01-21T03:59:00Z'), 'America/Manaus')).toBe('2027-01-20');
    expect(ultimoDiaParaConvocar('2027-01-23')).toBe('2027-01-20');
    expect(ultimoDiaParaConvocar('2027-03-02')).toBe('2027-02-27');
  });

  it('o relógio de ponto (com o ponto oficial ligado): ✓, ✕ com a frase, e o "!" quando não deu para conferir', () => {
    const rel = (relogio: EntradaDasConferencias['relogio']) => conferirConvocacao(entrada({ relogio }));
    expect(rel({ tipo: 'rep_c_671', existe: true, lidoEm: new Date(), semCpf: false }).linhas[9]).toEqual({
      codigo: 'relogio',
      ok: true,
      titulo: 'Cadastro no relógio de ponto',
      detalhe: 'A Ana já está no relógio de ponto da loja.',
      frase: null,
    });
    const falta = rel({ tipo: 'rep_c_671', existe: false, lidoEm: new Date(), semCpf: false });
    expect(falta.linhas[9]).toMatchObject({
      ok: false,
      titulo: 'Sem cadastro no relógio de ponto',
      frase: 'Falta cadastrar a Ana no relógio de ponto da loja: sem isso, o ponto do turno não fecha.',
    });
    expect(falta).toMatchObject({ pode: false, mensagem: 'Falta cadastrar a Ana no relógio de ponto da loja: sem isso, o ponto do turno não fecha.' });
    // A leitura que não aconteceu (V37): avisa, não trava — nunca "sem relógio".
    expect(rel({ tipo: null, existe: false, lidoEm: null, semCpf: false }).linhas[9]).toMatchObject({
      ok: 'aviso',
      detalhe: 'Não deu para conferir o relógio de ponto agora. Confira se a Ana está no relógio antes do turno.',
    });
    expect(rel({ tipo: null, existe: false, lidoEm: null, semCpf: false }).pode).toBe(true);
    expect(rel({ tipo: 'rep_p', existe: false, lidoEm: null, semCpf: true }).linhas[9]).toMatchObject({
      ok: 'aviso',
      detalhe: 'A ficha não tem o CPF: o Regem não conferiu se a Ana está no relógio de ponto da loja.',
    });
    // A loja sem relógio: nenhuma linha.
    expect(rel(null).linhas.map((l) => l.codigo)).not.toContain('relogio');
  });
});

// A PASTA DO MOTOFRETE (frente 5): só no turno do entregador de moto, pela validade NO DIA DO TURNO.
describe('a pasta do motofrete na convocação', () => {
  const itens = (inspecao: string | null): DocumentoDaPasta[] =>
    ITENS_DA_PASTA.map((item) => ({ item, venceEm: item === 'cnh' ? '2030-03-14' : item === 'inspecao' ? inspecao : null }));
  const pasta = (docs: DocumentoDaPasta[], dia: string) => pastaDoMotofrete(docs, dia, 'moto');

  it('em dia no turno: ✓', () => {
    expect(conferenciaDoMotofrete({ pasta: pasta(itens('2027-06-10'), '2027-01-23'), travam: true })).toMatchObject({
      codigo: 'motofrete', ok: true, titulo: 'Pasta do motofrete em dia', frase: null,
    });
  });

  it('a inspeção que vence ANTES do turno já conta: avisa, ou trava com o ajuste', () => {
    const p = pasta(itens('2027-01-22'), '2027-01-23');
    const avisa = conferenciaDoMotofrete({ pasta: p, travam: false });
    expect(avisa).toMatchObject({ ok: 'aviso', titulo: 'Pasta do motofrete vencida', frase: null });
    expect(avisa.detalhe).toBe(
      'No dia do turno estará com a inspeção da moto vencida. Confira a pasta em Delivery › Entregadores. Aceitar moto fora da regra é ' +
        'infração (Lei 12.009, art. 7º).',
    );
    const trava = conferenciaDoMotofrete({ pasta: p, travam: true });
    expect(trava.ok).toBe(false);
    expect(trava.frase).toBe('No dia do turno estará com a inspeção da moto vencida. Confira a pasta em Delivery › Entregadores.');
    // no próprio dia do vencimento ainda vale
    expect(conferenciaDoMotofrete({ pasta: pasta(itens('2027-01-23'), '2027-01-23'), travam: true }).ok).toBe(true);
  });

  it('a pasta vazia diz tudo o que falta, com "e" no fim', () => {
    expect(conferenciaDoMotofrete({ pasta: pasta([], '2027-01-23'), travam: false })).toMatchObject({
      ok: 'aviso',
      titulo: 'Pasta do motofrete incompleta',
      detalhe: expect.stringContaining(
        'Falta conferir a idade (21 anos ou mais), a CNH da moto, o curso especializado, o colete com faixas refletivas, os itens da moto e a ' +
          'inspeção da moto.',
      ),
    });
  });
});

describe('o turno do entregador de moto', () => {
  it('a hora do contrato diz os 30%, e a pasta entra por último na gaveta', () => {
    const pasta = pastaDoMotofrete([], '2027-01-23', null);
    const base = entrada();
    const r = conferirConvocacao({ ...base, admissao: { ...base.admissao, periculosidadePct: 30 }, motofrete: { pasta, travam: false } });
    expect(r.linhas.find((l) => l.codigo === 'contrato')?.detalhe).toMatch(/^A hora é de R\$\s50,00, mais 30% de periculosidade; das 22h às 5h/);
    expect(r.linhas[r.linhas.length - 1]).toMatchObject({ codigo: 'motofrete', ok: 'aviso' });
    expect(r).toMatchObject({ pode: true, pedeMotivo: false, fraseQueTrava: null });
    // com o ajuste ligado, trava com a frase da pasta
    const t = conferirConvocacao({ ...base, motofrete: { pasta, travam: true } });
    expect(t.pode).toBe(false);
    expect(t.fraseQueTrava).toMatch(/^Falta conferir a idade/);
    expect(t.mensagem).toBe(t.fraseQueTrava);
  });
});
