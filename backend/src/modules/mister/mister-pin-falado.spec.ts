import { pinFaladoLigado, pinNoTexto, TEXTOS_DO_PIN_FALADO } from './mister-pin-falado';
import { MisterPinFaladoService } from './mister-pin-falado.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Versão 10, C5: falar o PIN — o PIN tirado da transcrição (puro). O caminho inteiro, com o Postgres, está em
// `mister-pg.teste-spec.ts`.

describe('C5 · o PIN falado', () => {
  it('nasce desligado (MISTER_PIN_FALADO=1 liga)', () => {
    const antes = process.env.MISTER_PIN_FALADO;
    try {
      delete process.env.MISTER_PIN_FALADO;
      expect(pinFaladoLigado()).toBe(false);
      process.env.MISTER_PIN_FALADO = '1';
      expect(pinFaladoLigado()).toBe(true);
    } finally {
      if (antes === undefined) delete process.env.MISTER_PIN_FALADO;
      else process.env.MISTER_PIN_FALADO = antes;
    }
  });

  it('os números por extenso, os dígitos e os dois juntos, na ordem; o "meia" é o 6; acento e pontuação não atrapalham', () => {
    expect(pinNoTexto('dois cinco oito zero')).toBe('2580');
    expect(pinNoTexto('Dois, cinco, oito, zero.')).toBe('2580');
    expect(pinNoTexto('2 5 8 0')).toBe('2580');
    expect(pinNoTexto('2580')).toBe('2580');
    expect(pinNoTexto('três meia um nove')).toBe('3619');
    expect(pinNoTexto('o meu PIN é um dois três quatro')).toBe('1234');
    expect(pinNoTexto('uma duas três quatro cinco seis')).toBe('123456');
    expect(pinNoTexto('25 oito 0')).toBe('2580');
  });

  it('o PIN de aprovação (D-AG-63) tem até 8 números: a voz também o entende', () => {
    expect(pinNoTexto('sete três nove um meia quatro')).toBe('739164');
    expect(pinNoTexto('oito quatro zero dois meia um sete três')).toBe('84026173');
  });

  it('fora de 4 a 8 dígitos, nada (o Mister diz que não entendeu — não conta como PIN errado)', () => {
    expect(pinNoTexto('bom dia')).toBeNull();
    expect(pinNoTexto('um dois três')).toBeNull();
    expect(pinNoTexto('um dois três quatro cinco seis sete oito nove')).toBeNull();
    expect(pinNoTexto('')).toBeNull();
    expect(pinNoTexto(null)).toBeNull();
  });

  // RC5: o que fica público com o nome da loja se lê inteiro na página, antes do PIN.
  it('a resposta pública não se autoriza por áudio: ele nem é transcrito; a outra ação de PIN segue como sempre', async () => {
    const antes = process.env.MISTER_PIN_FALADO;
    process.env.MISTER_PIN_FALADO = '1';
    try {
      const ouvir = async (soNaPagina: boolean) => {
        const ditos: string[] = [];
        const transcrever = jest.fn(async () => 'um dois três quatro');
        const autorizar = jest.fn(async () => ({ r: 'feito' }));
        const propostas = { pinFaladoDe: async () => true, pinsEsperando: async () => [{ id: 'p', linkHash: 'h', ...(soNaPagina ? { soNaPagina: true } : {}) }], autorizarPelaVoz: autorizar };
        const s = new MisterPinFaladoService({} as any, propostas as any, { enviar: async (_t: string, m: { texto: string }) => ditos.push(m.texto) } as any, { transcreverParaOPin: transcrever } as any);
        const r = await s.ouvirOPin({ tenantId: 't', colaboradorId: 'c', telefone: '550000' } as any, { tipo: 'audio', voz: true } as any, null);
        return { r, ditos, transcreveu: transcrever.mock.calls.length, autorizou: autorizar.mock.calls.length };
      };
      expect(await ouvir(true)).toEqual({ r: 'tratado', ditos: [TEXTOS_DO_PIN_FALADO.soNaPagina, TEXTOS_DO_PIN_FALADO.apagueOAudio], transcreveu: 0, autorizou: 0 });
      expect(await ouvir(false)).toMatchObject({ r: 'tratado', transcreveu: 1, autorizou: 1 });
    } finally {
      if (antes === undefined) delete process.env.MISTER_PIN_FALADO;
      else process.env.MISTER_PIN_FALADO = antes;
    }
  });
});
