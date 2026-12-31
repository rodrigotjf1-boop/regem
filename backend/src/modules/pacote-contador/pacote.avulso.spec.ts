import { conteudoLimpo, cuidaDoPapel, linhasDoPapel, oQueFaltaDoAdvogado, PAPEIS, papelFechado, papelNaPagina, semQuemRecebaOPapel, type ParaOPapelAberto } from './pacote.avulso';
import { emailDoLembrete, emailDoPapel, emailDoPapelCancelado, whatsappDoCodigoDoPapel } from './pacote.recados';

// O papel que vai ao escritório fora do mês, sem banco: quem recebe, o que vai escrito, o que a página mostra em cada estado e o que o e-mail nunca diz.

const HOJE = '2027-02-23';
const em = (dia: string, hora: string): Date => new Date(`${dia}T${hora}:00-03:00`);

describe('quem recebe o papel', () => {
  it('quem cuida daquele lado ou de tudo; o papel que este código não conhece não vai a ninguém', () => {
    expect((['folha', 'tudo', 'fiscal'] as const).map((cuida) => cuidaDoPapel(cuida, 'acidente'))).toEqual([true, true, false]);
    for (const que of ['', 'exame', 'toString', 'constructor']) expect([que, cuidaDoPapel('tudo', que)]).toEqual([que, false]);
    expect(PAPEIS).toEqual({ acidente: { lado: 'folha' }, fiscalizacao_trabalho: { lado: 'folha' }, fiscalizacao: { lado: 'fiscal' }, contrato: { lado: 'fiscal' } });
    expect((['folha', 'tudo', 'fiscal'] as const).map((cuida) => [cuidaDoPapel(cuida, 'fiscalizacao_trabalho'), cuidaDoPapel(cuida, 'fiscalizacao')])).toEqual([[true, false], [true, true], [false, true]]);
  });

  it('o advogado precisa do e-mail, por onde o link vai, e do WhatsApp, por onde vai o código', () => {
    const a = { email: 'reis@exemplo.test', whatsapp: '5511900000000' };
    expect([a, { ...a, whatsapp: null }, { ...a, email: null }, { email: null, whatsapp: null }, null].map(oQueFaltaDoAdvogado)).toEqual([
      null,
      'Falta o WhatsApp do advogado. O link vai por e-mail, e o código que o abre, pelo WhatsApp.',
      'Falta o e-mail do advogado. O link vai por e-mail, e o código que o abre, pelo WhatsApp.',
      'Falta o e-mail e o WhatsApp do advogado. O link vai por e-mail, e o código que o abre, pelo WhatsApp.',
      'Falta o contato do advogado.',
    ]);
  });

  it('sem ninguém, a frase diz o que falta', () => {
    expect(semQuemRecebaOPapel('acidente', 0, [])).toBe('Falta escolher quem recebe no escritório do contador.');
    expect(semQuemRecebaOPapel('acidente', 2, [])).toBe('Ninguém da lista cuida da folha no escritório do contador.');
    expect(semQuemRecebaOPapel('acidente', 2, ['Paulo Siqueira'])).toBe('Paulo ainda não confirmou o contato. O papel vai quando os dois códigos forem digitados.');
    expect(semQuemRecebaOPapel('acidente', 3, ['Paulo Siqueira', 'Rita Moraes'])).toBe('Paulo e Rita ainda não confirmaram o contato. O papel vai quando os dois códigos forem digitados.');
  });
});

describe('o que vai escrito', () => {
  it('fica nas linhas de quem escreveu, sem o que não se vê, sem buraco no meio e dentro do tamanho', () => {
    expect(linhasDoPapel('  Quem:  Sofia \r\n\n\n\nOnde:\tna cozinha\u200b\n ')).toBe('Quem: Sofia\n\nOnde: na cozinha');
    expect(linhasDoPapel('a'.repeat(9000))).toHaveLength(6000);
    expect([linhasDoPapel(null), linhasDoPapel(' \n \n')]).toEqual(['', '']);
    expect(conteudoLimpo({ titulo: ` Um\npapel ${'x'.repeat(200)}`, texto: 'Oi' })).toEqual({ titulo: `Um papel ${'x'.repeat(111)}`, texto: 'Oi' });
  });
});

describe('a página', () => {
  const fechado = (x: Partial<Parameters<typeof papelFechado>[0]> = {}) =>
    papelFechado({ empresa: 'Burger da Praça', nome: 'Paulo Siqueira', final: '42', valeAte: '2027-03-02', hoje: HOJE, parado: null, venceu: false, aberturas: 0, semMaisCodigos: false, maisNovo: null, pediuOutro: false, ...x });
  const PECA = 'Peça outro à loja: ela manda com um toque.';

  it('antes do código, diz para quem é e até quando vale, e mais nada', () => {
    expect(fechado()).toEqual({
      estado: 'codigo', empresa: 'Burger da Praça', topo: 'Um papel para Paulo Siqueira · vale até terça, 02/03', titulo: 'Digite o código',
      texto: 'Ele vai para o seu WhatsApp, de final 42, e vale por 10 minutos.', final: '42', outro: { pode: false, feito: false },
    });
  });

  it('o que não abre mais diz por quê, como no pacote do mês', () => {
    const maisNovo = { em: em(HOJE, '10:20'), vale: true };
    expect([{ venceu: true }, { parado: 'erros' as const }, { aberturas: 10 }, { semMaisCodigos: true }, { parado: 'outro' as const, maisNovo }].map((x) => fechado(x)).map((l) => [l.estado, l.texto, l.outro.pode])).toEqual([
      ['venceu', `Ele valia até terça, 02/03. ${PECA}`, true], ['parou', `O código foi errado 5 vezes, e a loja vê isso no Regem. ${PECA}`, true], ['esgotou', `Ele não abre mais. ${PECA}`, true], ['esgotou', PECA, true],
      ['trocado', 'O mais novo foi para o seu e-mail em terça, 23/02, às 10:20.', false],
    ]);
  });

  it('o que a loja cancelou não pede outro, mesmo com um link mais novo ou com o pedido já feito', () => {
    expect(fechado({ parado: 'desfeito', maisNovo: { em: em(HOJE, '10:20'), vale: false }, pediuOutro: true })).toEqual({
      estado: 'desfeito', empresa: 'Burger da Praça', topo: 'Um papel para Paulo Siqueira', titulo: 'A loja cancelou este papel',
      texto: 'Ele não vale mais. Se você já tinha feito alguma coisa com ele, fale com a loja pelo telefone que você já tem.', final: null, outro: { pode: false, feito: false },
    });
  });

  it('aberta, mostra o texto, quem mandou e o prazo; depois do toque, a confirmação', () => {
    const d: ParaOPapelAberto = {
      empresa: 'Burger da Praça', nome: 'Paulo Siqueira', valeAte: '2027-03-02', ate: HOJE, hoje: HOJE, titulo: 'Um título', texto: 'Uma linha\nOutra', mandadoPor: 'Marina Alves', mandadoEm: em(HOJE, '09:12'), recebidoEm: null, arquivo: null,
    };
    expect(papelNaPagina(d)).toEqual({
      empresa: 'Burger da Praça', topo: 'Um papel para Paulo Siqueira · vale até terça, 02/03', valeAte: '2027-03-02', titulo: 'Um título', texto: 'Uma linha\nOutra', arquivo: null,
      mandado: 'Mandado por Marina Alves em terça, 23/02, às 09:12.', faixas: [{ tom: 'aviso', titulo: 'Precisa ser resolvido hoje', texto: null }], recibo: { rotulo: 'Recebi', confirmouEm: null },
    });
    const depois = papelNaPagina({ ...d, mandadoPor: null, ate: '2027-02-22', recebidoEm: em(HOJE, '09:40') });
    expect([depois.mandado, depois.faixas, depois.recibo]).toEqual([
      'Mandado em terça, 23/02, às 09:12.',
      [{ tom: 'aviso', titulo: 'O prazo era segunda, 22/02', texto: null }, { tom: 'ok', titulo: 'Você confirmou o recebimento', texto: 'Em terça, 23/02, às 09:40. A loja já sabe.' }],
      { rotulo: null, confirmouEm: em(HOJE, '09:40').toISOString() },
    ]);
    expect([papelNaPagina({ ...d, ate: '2027-02-24' }).faixas[0].titulo, papelNaPagina({ ...d, ate: null }).faixas]).toEqual(['Precisa ser resolvido até quarta, 24/02', []]);
  });
});

describe('o que sai por e-mail e pelo WhatsApp', () => {
  const d = { nome: 'Paulo Siqueira', empresa: 'Burger da Praça', url: 'https://app/k/abc', final: '42', valeAte: '2027-03-02', ate: HOJE, hoje: HOJE };
  const miolo = (texto: string): string[] => texto.split('\n\n').slice(0, -2);

  it('o e-mail do papel diz de que loja veio, até quando resolver e como abre', () => {
    // O escritório de advocacia não tem primeiro nome: vai como está no cadastro.
    expect(['Dr. Reis', 'Reis Advogados S.A.'].map((nome) => emailDoPapel({ ...d, nome, tratamento: nome, outro: false }).texto.split('. Burger')[0])).toEqual(['Olá, Dr. Reis', 'Olá, Reis Advogados S.A']);
    const e = emailDoPapel({ ...d, outro: false });
    expect([e.assunto, miolo(e.texto)]).toEqual([
      'Burger da Praça mandou um papel com prazo',
      [
        'Olá, Paulo. Burger da Praça mandou um papel para você. Ele precisa ser resolvido hoje.',
        'Ao abrir, a página pede um código, que vai ao seu WhatsApp, de final 42. Ela vale até terça, 02/03 e abre até 10 vezes. Depois de ler, toque em "Recebi".',
      ],
    ]);
    expect(e.html).toContain('href="https://app/k/abc"');
    const outro = emailDoPapel({ ...d, ate: '2027-02-26', outro: true });
    expect(miolo(outro.texto).slice(0, 2)).toEqual(['Olá, Paulo. Burger da Praça mandou um papel para você. Ele precisa ser resolvido até sexta, 26/02.', 'Este link vale no lugar do anterior, que não abre mais.']);
    expect(emailDoPapel({ ...d, ate: null, outro: false })).toMatchObject({ assunto: 'Burger da Praça mandou um papel', texto: expect.stringContaining('mandou um papel para você.\n') });
  });

  it('o lembrete diz desde quando a loja espera, e o do link vencido ensina a pedir outro', () => {
    const lembrete = emailDoLembrete({ ...d, mandadoEm: em(HOJE, '09:12'), vale: true });
    expect([lembrete.assunto, miolo(lembrete.texto)]).toEqual([
      'Burger da Praça espera a sua resposta, e o prazo é hoje',
      ['Olá, Paulo. Burger da Praça ainda espera a sua resposta sobre o papel que mandou em terça, 23/02, às 09:12. Ele precisa ser resolvido hoje.', 'A página vale até terça, 02/03.'],
    ]);
    const vencido = emailDoLembrete({ ...d, ate: '2027-02-22', mandadoEm: em('2027-02-22', '09:12'), vale: false });
    expect([vencido.assunto, miolo(vencido.texto)[0].endsWith('O prazo dele era segunda, 22/02.'), miolo(vencido.texto)[1]]).toEqual([
      'Burger da Praça espera a sua resposta', true, 'O link venceu. Abra a página e toque em "Pedir outro link".',
    ]);
  });

  it('o cancelado não leva link nenhum', () => {
    const e = emailDoPapelCancelado({ ...d, mandadoEm: em(HOJE, '09:12') });
    expect(e.assunto).toBe('Burger da Praça cancelou o papel que mandou');
    expect(e.texto).toContain('cancelou o papel que mandou a você em terça, 23/02, às 09:12. O link dele não abre mais.');
    expect(e.html + e.texto).not.toMatch(/https?:|href/);
  });

  it('a empresa sem nome não deixa a frase torta, e o nome dela não vira link', () => {
    expect(emailDoPapel({ ...d, empresa: '', outro: false })).toMatchObject({ assunto: 'A loja mandou um papel com prazo', texto: expect.stringMatching(/^Olá, Paulo\. A loja mandou/) });
    expect(emailDoPapel({ ...d, empresa: 'Loja https://golpe.exemplo', outro: false }).assunto).not.toContain('golpe');
  });

  it('o código segue pelo WhatsApp, sem dizer do que é o papel', () => {
    expect(whatsappDoCodigoDoPapel({ empresa: 'Burger da Praça', codigo: '481205' })).toBe(
      '481205 é o código para abrir o papel que Burger da Praça mandou. Ele vale por 10 minutos. Se não foi você que pediu, ignore: a página não abre sem ele.',
    );
  });
});
