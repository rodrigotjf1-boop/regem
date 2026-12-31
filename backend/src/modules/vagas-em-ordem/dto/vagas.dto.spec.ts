import {
  AbrirHorariosDto, AbrirVagaDto, AjustesDasVagasDto, AvisarOBancoDto, ConvidarDto, EscolherHorarioDto, idDaRota, lerPelaPorta, MudarVagaDto, PrepararConviteDto, ResponderDto, semCampos,
  TextoDaVagaDto, VagaDaFichaDto, VersaoDto,
} from './vagas.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS PORTAS DAS VAGAS EM ORDEM (V100, V158): o corpo certo passa inteiro; o campo de fora, o que falta e o valor torto voltam 400 com o nome dele.

const ID = '0b9f6a0e-4a55-4a52-9a53-2f1c7a1d0e11';
const OUTRO = '5d2f0c1b-93f5-4c0d-8f1f-6a7b8c9d0e22';
const DE_DIA = { dias: ['seg', 'ter'], entrada: '08:00', saida: '16:20' };

/** Cada porta com um corpo que a tela manda e, por campo, os valores que ela não aceita. */
const PORTAS: Array<[string, new () => any, Record<string, unknown>, Record<string, unknown[]>, string[]?]> = [
  ['a ficha', VagaDaFichaDto, { vaga: ID }, { vaga: ['', 'chapa', undefined] }],
  ['abrir a vaga', AbrirVagaDto, { lojaId: ID, funcao: 'chapa', ...DE_DIA }, {
    lojaId: ['1', undefined], funcao: ['', undefined, 7, 'x'.repeat(61)], dias: [[], ['segunda'], ['seg', 'seg'], 'seg', undefined], entrada: ['8:00', '24:00', undefined], saida: ['16h20', undefined],
  }],
  ['mudar a vaga', MudarVagaDto, { versao: 2, ...DE_DIA }, { versao: [0, '2', 1.5, undefined], dias: [[]], entrada: ['25:10'] }],
  ['fechar a vaga', VersaoDto, { versao: 1 }, { versao: [0, null, undefined] }],
  ['o texto', TextoDaVagaDto, { versao: 1, texto: '' }, { texto: [undefined, 3, 'x'.repeat(1201)], versao: [undefined] }],
  ['preparar o convite', PrepararConviteDto, { mudar: 'sim' }, { mudar: ['nao', 'true', ''] }, ['mudar']],
  ['convidar', ConvidarDto, { pedido: ID, candidatoIds: [ID, OUTRO], mudar: true, mensagem: 'Venha conversar com a gente.' }, {
    pedido: ['x', undefined], candidatoIds: [[], [ID, ID], ['Ariel'], undefined, Array(21).fill(ID)], mudar: ['sim', 1], mensagem: ['curta', 'x'.repeat(601)],
  }, ['mudar', 'mensagem']],
  ['responder', ResponderDto, { pedido: ID, candidatoId: OUTRO, texto: 'Oi!', aMao: false }, { pedido: [undefined], candidatoId: ['Kim', undefined], texto: ['.', 'x'.repeat(601)], aMao: ['true'] }, ['texto', 'aMao']],
  ['abrir horários', AbrirHorariosDto, { lojaId: ID, dia: '2027-04-16', aPartir: '14:00', quantas: 3 }, {
    lojaId: [undefined], dia: ['2027-02-30', '16/04/2027', undefined], aPartir: ['14h', undefined], quantas: [0, 9, '3', undefined],
  }],
  ['os ajustes', AjustesDasVagasDto, { versao: 0, peso: 'horario', diasSemResposta: 5, lembrete: 'vespera' }, {
    versao: [-1, undefined], peso: ['idade', ''], diasSemResposta: [4, '3'], lembrete: ['nunca'],
  }, ['peso', 'diasSemResposta', 'lembrete']],
  ['avisar o banco', AvisarOBancoDto, { pessoas: 34, frase: 'enviar 34', pin: '482615' }, { pessoas: [0, '34', undefined], frase: [undefined, 'x'.repeat(41)], pin: [482615, undefined] }],
  ['escolher o horário', EscolherHorarioDto, { horarioId: ID }, { horarioId: ['14:00', undefined] }],
];

describe('as portas das vagas em ordem', () => {
  const antes = process.env.VAGAS_EM_ORDEM;
  beforeEach(() => void (process.env.VAGAS_EM_ORDEM = '1'));
  afterAll(() => {
    if (antes === undefined) delete process.env.VAGAS_EM_ORDEM;
    else process.env.VAGAS_EM_ORDEM = antes;
  });
  const recusa = (faz: () => unknown): { status: number; texto: string; code?: string } => {
    try {
      faz();
    } catch (e: any) {
      return { status: e.getStatus(), texto: JSON.stringify(e.getResponse()), code: e.getResponse()?.code };
    }
    throw new Error('não recusou');
  };

  it.each(PORTAS)('%s: o corpo certo passa inteiro, e cada campo torto volta com o nome', (_nome, Classe, certo, tortos, opcionais = []) => {
    expect({ ...lerPelaPorta(Classe, certo) }).toEqual(certo);
    expect(recusa(() => lerPelaPorta(Classe, { ...certo, idade: 18 }))).toMatchObject({ status: 400, texto: expect.stringContaining('idade') });
    for (const campo of opcionais) {
      const { [campo]: _fora, ...sem } = certo;
      expect(lerPelaPorta(Classe, sem)).toBeTruthy();
    }
    for (const [campo, valores] of Object.entries(tortos))
      for (const v of valores) expect([v, recusa(() => lerPelaPorta(Classe, { ...certo, [campo]: v }))]).toEqual([v, expect.objectContaining({ status: 400, texto: expect.stringContaining(campo) })]);
    for (const nada of [null, 'texto', []]) if (opcionais.length !== Object.keys(certo).length) expect(recusa(() => lerPelaPorta(Classe, nada)).status).toBe(400);
  });

  it('a rota sem corpo recusa qualquer campo, e o id da rota tem de ser um id', () => {
    expect(() => semCampos(undefined)).not.toThrow();
    expect(recusa(() => semCampos({ loja: ID })).status).toBe(400);
    expect(idDaRota(ID)).toBe(ID);
    expect(recusa(() => idDaRota('chapa')).status).toBeGreaterThanOrEqual(400);
  });

  it('desligada, a resposta é a mesma para o pedido certo e o errado', () => {
    delete process.env.VAGAS_EM_ORDEM;
    const respostas = [() => lerPelaPorta(VersaoDto, { versao: 1 }), () => lerPelaPorta(VersaoDto, { x: 1 }), () => semCampos({}), () => idDaRota('x')].map(recusa);
    for (const r of respostas) expect(r).toEqual({ status: 409, texto: respostas[0].texto, code: 'VAGAS_EM_ORDEM_INDISPONIVEL' });
  });
});
