import { BadRequestException } from '@nestjs/common';
import {
  BOTAO_EXPLICACAO,
  DadosDoRetorno,
  entraNaNoite,
  lerDecisao,
  linkDoRetorno,
  mesmaDecisao,
  quemDecidiuNoTexto,
  situacaoDepoisDaDecisao,
  telefoneMascarado,
  textoDoRetorno,
  travadoPelaIdade,
} from './decisao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// As regras puras da decisão sobre o candidato (frente 1 da contratação, mig 580): o corpo que a tela manda (V158), a noite
// da CI-17, a situação depois da decisão e o texto do retorno ao candidato.

const VAGA = '6f1c2b0e-1d2a-4c3b-9a8d-7e6f5a4b3c2d';
const recusa = (fn: () => unknown): { code: string; campo: string | null; message: string } => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(BadRequestException);
    const r: any = (e as BadRequestException).getResponse();
    return { code: r.code, campo: r.campo, message: r.message };
  }
  throw new Error('esperava recusa');
};

describe('decisão · o corpo que a tela manda (V158)', () => {
  it('as quatro decisões, cada uma com o que ela pede', () => {
    expect(lerDecisao({ decisao: 'intermitente', pin: '1234' })).toEqual({ decisao: 'intermitente', motivo: null, vagaId: null, pin: '1234' });
    expect(lerDecisao({ decisao: 'clt_12x36', vagaId: VAGA, pin: '1234' })).toEqual({ decisao: 'clt_12x36', motivo: null, vagaId: VAGA, pin: '1234' });
    expect(lerDecisao({ decisao: 'clt_5x2', vagaId: VAGA, pin: '1234' }).vagaId).toBe(VAGA);
    expect(lerDecisao({ decisao: 'nao_seguir', motivo: 'vaga_preenchida', pin: '1234' })).toEqual({ decisao: 'nao_seguir', motivo: 'vaga_preenchida', vagaId: null, pin: '1234' });
  });

  it('o motivo só no "Não seguir" e da lista fechada; a vaga só na CLT; o PIN sempre', () => {
    expect(recusa(() => lerDecisao({ decisao: 'nao_seguir', pin: '1' })).campo).toBe('motivo');
    expect(recusa(() => lerDecisao({ decisao: 'nao_seguir', motivo: 'idade', pin: '1' })).message).toBe('Escolha o motivo da lista.');
    expect(recusa(() => lerDecisao({ decisao: 'intermitente', motivo: 'horario', pin: '1' })).campo).toBe('motivo');
    expect(recusa(() => lerDecisao({ decisao: 'clt_12x36', pin: '1' })).campo).toBe('vagaId');
    expect(recusa(() => lerDecisao({ decisao: 'clt_12x36', vagaId: 'x', pin: '1' })).campo).toBe('vagaId');
    expect(recusa(() => lerDecisao({ decisao: 'intermitente', vagaId: VAGA, pin: '1' })).campo).toBe('vagaId');
    expect(recusa(() => lerDecisao({ decisao: 'intermitente' }))).toMatchObject({ campo: 'pin', message: 'Confirme com o seu PIN.' });
    expect(recusa(() => lerDecisao({ decisao: 'intermitente', pin: '1'.repeat(13) })).campo).toBe('pin');
  });

  it('o que a tela não manda recusa com o nome, e a decisão fora da lista também', () => {
    expect(recusa(() => lerDecisao({ decisao: 'intermitente', pin: '1', situacao: 'aprovado' }))).toMatchObject({
      code: 'DECISAO_INVALIDA',
      campo: 'situacao',
      message: 'Campo que a decisão não aceita: situacao.',
    });
    expect(recusa(() => lerDecisao({ decisao: 'aprovado', pin: '1' })).campo).toBe('decisao');
    expect(recusa(() => lerDecisao(null)).message).toBe('Decisão: formato inválido.');
    expect(recusa(() => lerDecisao([])).message).toBe('Decisão: formato inválido.');
  });
});

describe('decisão · a noite e a trava da CI-17', () => {
  it('o turno que toca 22h–5h entra na noite (inclusive o que passa da meia-noite); horário ilegível não presume', () => {
    expect(entraNaNoite('18:00', '23:00')).toBe(true);
    expect(entraNaNoite('19:00', '07:00')).toBe(true); // 12x36 noturna
    expect(entraNaNoite('04:00', '10:00')).toBe(true);
    expect(entraNaNoite('07:00', '19:00')).toBe(false); // 12x36 diurna
    expect(entraNaNoite('11:00', '15:00')).toBe(false);
    expect(entraNaNoite('05:00', '22:00')).toBe(false); // encosta nas duas pontas sem entrar
    expect(entraNaNoite('17:00:00', '22:30:00')).toBe(true); // a coluna time do Postgres
    expect(entraNaNoite(null, '23:00')).toBe(false);
    expect(entraNaNoite('xx', '23:00')).toBe(false);
  });

  it('os 3 casos do protótipo: menor de 18 com a noite (o turno, a página de 18 anos ou a vaga da noite) trava; de dia, não', () => {
    const menor = { maiorDe18: false, idadeMinima: 16, vagaNaNoite: false };
    expect(travadoPelaIdade({ ...menor, turno: 'noite' })).toBe(true);
    expect(travadoPelaIdade({ ...menor, turno: 'tanto' })).toBe(true);
    expect(travadoPelaIdade({ ...menor, turno: 'dia', idadeMinima: 18 })).toBe(true);
    expect(travadoPelaIdade({ ...menor, turno: 'dia', vagaNaNoite: true })).toBe(true);
    expect(travadoPelaIdade({ ...menor, turno: 'dia' })).toBe(false);
    // 18 ou mais, ou sem a resposta (a ficha antiga): nunca trava
    expect(travadoPelaIdade({ maiorDe18: true, turno: 'noite', idadeMinima: 18, vagaNaNoite: true })).toBe(false);
    expect(travadoPelaIdade({ maiorDe18: null, turno: 'noite', idadeMinima: 18, vagaNaNoite: true })).toBe(false);
  });
});

describe('decisão · a situação e o duplo toque', () => {
  it('seguir = Aprovado; não seguir = Banco de talentos só com o aceite vivo, senão Não seguiu', () => {
    expect(situacaoDepoisDaDecisao('intermitente', { aceitoEm: null, canceladoEm: null })).toBe('aprovado');
    expect(situacaoDepoisDaDecisao('clt_5x2', { aceitoEm: new Date(), canceladoEm: null })).toBe('aprovado');
    expect(situacaoDepoisDaDecisao('nao_seguir', { aceitoEm: new Date(), canceladoEm: null })).toBe('banco');
    expect(situacaoDepoisDaDecisao('nao_seguir', { aceitoEm: new Date(), canceladoEm: new Date() })).toBe('reprovado');
    expect(situacaoDepoisDaDecisao('nao_seguir', { aceitoEm: null, canceladoEm: null })).toBe('reprovado');
  });

  it('a mesma decisão compara a decisão, o motivo e a vaga', () => {
    const pedida = lerDecisao({ decisao: 'nao_seguir', motivo: 'horario', pin: '1' });
    expect(mesmaDecisao({ decisao: 'nao_seguir', motivo: 'horario', vagaId: null }, pedida)).toBe(true);
    expect(mesmaDecisao({ decisao: 'nao_seguir', motivo: 'vaga_preenchida', vagaId: null }, pedida)).toBe(false);
    expect(mesmaDecisao({ decisao: 'intermitente', motivo: null, vagaId: null }, pedida)).toBe(false);
  });
});

describe('decisão · o retorno ao candidato', () => {
  const base: DadosDoRetorno = {
    decisao: 'intermitente',
    motivo: null,
    nome: 'Carla Souza Teste',
    loja: 'Burger da Praça',
    funcao: 'Atendimento (salão)',
    turno: 'dia',
    quem: { nome: 'Paula Teste', nivel: 'gerente' },
    noBanco: false,
    travado: false,
    vagaDaNoite: false,
  };

  it('quem decidiu: uma pessoa, com o cargo — sem o artigo (a ficha não sabe o gênero)', () => {
    expect(quemDecidiuNoTexto({ nome: 'Paula Teste', nivel: 'gerente' })).toBe('Paula, gerente da loja');
    expect(quemDecidiuNoTexto({ nome: 'Rui Teste', nivel: 'presidente' })).toBe('Rui, da direção da loja');
    expect(quemDecidiuNoTexto({ nome: null, nivel: 'gerente' })).toBe('a gerência da loja');
  });

  it('seguir: a boa notícia, onde, a função e o próximo passo — sem pedir documento', () => {
    expect(textoDoRetorno(base)).toBe(
      'Oi, Carla! Boa notícia: Paula, gerente da loja, quer seguir com você no trabalho intermitente, para Atendimento (salão).\n\n' +
        'O próximo passo é a admissão: a loja vai chamar você por aqui para combinar. Não mande documentos por aqui.',
    );
    expect(textoDoRetorno({ ...base, decisao: 'clt_12x36' })).toContain('na vaga CLT 12x36, com carteira assinada e salário fixo no mês');
  });

  it('não seguir: o motivo, quem decidiu e o banco de talentos quando ela está nele', () => {
    expect(textoDoRetorno({ ...base, decisao: 'nao_seguir', motivo: 'vaga_preenchida', noBanco: true })).toBe(
      'Oi, Carla. Obrigado pelo interesse na Burger da Praça. A loja não vai seguir com a sua candidatura para Atendimento (salão), de dia.\n\n' +
        'Motivo: a vaga foi preenchida. Quem decidiu foi uma pessoa: Paula, gerente da loja. Você está no banco de talentos: se abrir outra vaga, a loja te avisa.',
    );
    const menor = textoDoRetorno({ ...base, decisao: 'nao_seguir', motivo: 'impedimento_legal', turno: 'noite', travado: true, noBanco: true });
    expect(menor).toContain('Motivo: impedimento legal. A vaga passa das 22h e é só para quem tem 18 anos ou mais.');
    expect(menor).toContain('se abrir vaga de dia, a loja te avisa.');
    expect(textoDoRetorno({ ...base, decisao: 'nao_seguir', motivo: 'horario' })).not.toContain('banco de talentos');
  });

  it('o link wa.me com o 55 e o texto; o "Não seguir" leva a linha do pedido de explicação (sem o botão)', () => {
    const l = linkDoRetorno('21999990000', 'Oi', 'nao_seguir')!;
    expect(l.startsWith('https://wa.me/5521999990000?text=')).toBe(true);
    expect(decodeURIComponent(l.split('text=')[1])).toBe('Oi\n\nSe quiser saber mais sobre a decisão, é só pedir explicação por aqui.');
    expect(decodeURIComponent(linkDoRetorno('5521999990000', 'Oi', 'intermitente')!.split('text=')[1])).toBe('Oi');
    expect(linkDoRetorno('123', 'Oi', 'intermitente')).toBeNull();
    expect(BOTAO_EXPLICACAO).toEqual({ id: 'pre:explicar', titulo: 'Pedir explicação' });
  });

  it('o contato mascarado da ficha sem nome: "(21) 9****-5678"', () => {
    expect(telefoneMascarado('21912345678')).toBe('(21) 9****-5678');
    expect(telefoneMascarado('5521912345678')).toBe('(21) 9****-5678');
    expect(telefoneMascarado('2133330000')).toBe('(21) ****-0000');
    expect(telefoneMascarado('')).toBe('');
  });
});
