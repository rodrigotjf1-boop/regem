import {
  conferirTextoDaCotacao, conferirTextoDoPedido, contatoMudou, digitouEnviar, noTeto, porOndeVai, PRAZO_DO_ENVIO_MS, quemManda, responderAte, situacaoDoEnvio,
  type NoTeto, type ParaDecidir, type SituacaoGravada, type Via,
} from './envio';
import {
  assuntoDaCotacao, fraseDeEnviar, oQueCota, paraOnde, paraQuem, porQueNaoManda, porQueOPin, quemPede, semDinheiro, semEnderecos, tetoPorExtenso, textoDaCotacao, textoDoPedido,
} from './envio.textos';

// MANDAR AO FORNECEDOR: as regras e as frases, sem banco e sem rede. Loja, fornecedor, pessoa e endereço são inventados.

const PEDIDO = {
  numero: 4, de: 'Burger da Praça, loja Centro', fornecedor: 'Bebidas Litoral', contato: 'Caio', entregaEm: '2027-01-13', entregaAs: '09:00',
  linhas: [
    { nome: 'Refrigerante em lata', marca: null, quanto: '25 fardos de 12 latas' },
    { nome: 'Cerveja long neck', marca: 'Azul', quanto: '7 caixas de 24 garrafas' },
  ],
};
const TEXTO = textoDoPedido(PEDIDO);

describe('o que a pessoa digita', () => {
  it('"enviar" e o número: folga na escrita, nenhuma no número', () => {
    for (const certo of ['enviar 4', 'ENVIAR 4', '  Enviar   4 ', 'enviar\t4']) expect([certo, digitouEnviar(certo, [4])]).toEqual([certo, true]);
    for (const errado of ['', '4', 'enviar', 'enviar 5', 'enviar 44', 'enviar 4 5', 'enviar 4 4', 'mandar 4', 'envia 4', 'enviar quatro', 'não enviar 4', 'enviar -4', 'enviar 4 agora'])
      expect([errado, digitouEnviar(errado, [4])]).toEqual([errado, false]);
  });

  it('a cotação leva os números de todas, em qualquer ordem, e nenhum a mais', () => {
    expect(fraseDeEnviar([7])).toBe('enviar 7');
    expect(fraseDeEnviar([7, 8, 9])).toBe('enviar 7, 8 e 9');
    for (const certo of ['enviar 7, 8 e 9', 'enviar 9 8 7', 'Enviar 7 e 8 e 9']) expect([certo, digitouEnviar(certo, [7, 8, 9])]).toEqual([certo, true]);
    for (const errado of ['enviar 7 e 8', 'enviar 7, 8, 9 e 10', 'enviar 7 7 8']) expect([errado, digitouEnviar(errado, [7, 8, 9])]).toEqual([errado, false]);
    expect(digitouEnviar('enviar', [])).toBe(false);
  });
});

describe('o texto que vai', () => {
  it('diz quem pede, o número, a entrega e cada produto com a quantidade, sem nenhum valor', () => {
    expect(TEXTO).toBe(
      [
        'Pedido de compra nº 4: Burger da Praça, loja Centro',
        'Fornecedor: Bebidas Litoral (a/c Caio)',
        'Entrega: quarta, 13/01, às 09:00',
        '',
        '• Refrigerante em lata: 25 fardos de 12 latas',
        '• Cerveja long neck (Azul): 7 caixas de 24 garrafas',
        '',
        'Pode confirmar por aqui?',
      ].join('\n'),
    );
    expect(textoDoPedido({ ...PEDIDO, contato: ' ', entregaAs: null })).toContain('Fornecedor: Bebidas Litoral\nEntrega: quarta, 13/01\n');
  });

  it('a loja que já traz o nome da empresa vai sozinha', () => {
    expect([
      quemPede('Burger da Praça', 'Centro'), quemPede('Burger da Praça', 'Burger da Praça Centro'), quemPede('Burger da Praça', 'Filial 2'), quemPede('Burger da Praça', ''), quemPede('', 'Centro'),
    ]).toEqual(['Burger da Praça, loja Centro', 'Burger da Praça Centro', 'Burger da Praça, Filial 2', 'Burger da Praça', 'Centro']);
  });

  it('a pessoa escreve o que quiser em volta; o título, os produtos e as quantidades só mudam no pedido', () => {
    const vai = (escrito: string) => conferirTextoDoPedido(TEXTO, escrito);
    const certo = { faltam: [], sobram: [] };
    expect(vai(TEXTO)).toEqual(certo);
    expect(vai(`Bom dia, Caio!\n\n${TEXTO}\nSe puder, chegue antes das 9h.`)).toEqual(certo);
    // O celular troca o sinal da lista, a quebra de linha e os espaços.
    expect(vai(TEXTO.replace(/•/g, '-').replace(/\n/g, '\r\n').replace('25 fardos', '25  fardos'))).toEqual(certo);
    expect(vai(TEXTO.replace('25 fardos', '30 fardos'))).toEqual({
      faltam: ['Refrigerante em lata: 25 fardos de 12 latas'], sobram: ['Refrigerante em lata: 30 fardos de 12 latas'],
    });
    expect(vai(TEXTO.replace('nº 4', 'nº 5'))).toEqual({ faltam: ['Pedido de compra nº 4: Burger da Praça, loja Centro'], sobram: [] });
    expect(vai(TEXTO.replace(/• Cerveja.*\n/, ''))).toEqual({ faltam: ['Cerveja long neck (Azul): 7 caixas de 24 garrafas'], sobram: [] });
    expect(vai(`${TEXTO}\n• Guaraná: 2 fardos`)).toEqual({ faltam: [], sobram: ['Guaraná: 2 fardos'] });
    expect(vai(`${TEXTO}\n• Refrigerante em lata: 25 fardos de 12 latas`)).toEqual({ faltam: [], sobram: ['Refrigerante em lata: 25 fardos de 12 latas'] });
  });

  it('a cotação pede o preço da mesma quantidade a todos, sem dizer o que a loja paga nem que há outros', () => {
    const c = { de: PEDIDO.de, quanto: '40 kg', produto: 'Muçarela', medida: 'kg' };
    expect(assuntoDaCotacao(c.de)).toBe('Pedido de preço: Burger da Praça, loja Centro');
    expect(textoDaCotacao(c)).toBe(
      'Olá. Aqui é Burger da Praça, loja Centro. Preciso de 40 kg de Muçarela.\nQual o preço por kg, o frete, o dia de entrega e o prazo de pagamento?',
    );
    expect(conferirTextoDaCotacao(oQueCota(c), `Oi, Élcio. ${textoDaCotacao(c)}`)).toBe(true);
    expect(conferirTextoDaCotacao(oQueCota(c), textoDaCotacao(c).replace('40 kg', '20 kg'))).toBe(false);
  });
});

describe('o teto do dia', () => {
  const caso = (teto: number, ja: number, valor: number, semPreco = 0) => noTeto(teto, ja, valor, semPreco);
  it('soma o que já saiu hoje; sem teto, nada cabe sozinho; produto sem preço também não', () => {
    expect([caso(0, 0, 100), caso(250_000, 0, 183_540), caso(250_000, 66_460, 183_540), caso(250_000, 66_461, 183_540), caso(250_000, 0, 1000, 1), caso(250_000, 249_999, 1000, 1)]).toEqual([
      { situacao: 'sem_teto', somaCentavos: 100, passaCentavos: 0 },
      { situacao: 'cabe', somaCentavos: 183_540, passaCentavos: 0 },
      { situacao: 'cabe', somaCentavos: 250_000, passaCentavos: 0 },
      { situacao: 'passa', somaCentavos: 250_001, passaCentavos: 1 },
      { situacao: 'sem_preco', somaCentavos: 1000, passaCentavos: 0 },
      { situacao: 'passa', somaCentavos: 250_999, passaCentavos: 999 },
    ]);
  });

  it('as duas linhas do diálogo; quem não vê valores não lê nenhum número', () => {
    const dito = (t: NoTeto, ver: boolean, manda = true) => tetoPorExtenso(t, 250_000, ['Limão', 'Cebola'], ver, manda);
    const [semTeto, cabe, passa, semPreco] = [caso(0, 0, 100), caso(250_000, 50_000, 40_200), caso(250_000, 100_000, 183_540), caso(250_000, 0, 1000, 2)];
    expect(dito(semTeto, true)).toEqual({ titulo: 'Você ainda não fixou', texto: 'Por isso peço o PIN também.' });
    expect(dito(semTeto, false, false)).toEqual({ titulo: 'A loja ainda não tem', texto: 'Quem manda é o presidente.' });
    expect(dito(cabe, true)).toEqual({ titulo: 'Cabe', texto: 'R$ 902,00 de R$ 2.500,00, com o que já saiu hoje.' });
    expect(dito(passa, true)).toEqual({ titulo: 'Passa em R$ 335,40', texto: 'Por isso peço o PIN também.' });
    expect(dito(semPreco, true)).toEqual({ titulo: 'Não dá para saber', texto: 'Sem preço de nota: Limão e Cebola. Por isso peço o PIN também.' });
    for (const t of [semTeto, cabe, passa, semPreco]) expect(JSON.stringify(dito(t, false, false))).not.toMatch(/\d/);
  });
});

describe('quem manda, e com quê', () => {
  const NO: Record<NoTeto['situacao'], NoTeto> = {
    cabe: noTeto(100, 0, 1, 0), passa: noTeto(100, 0, 101, 0), sem_teto: noTeto(0, 0, 1, 0), sem_preco: noTeto(100, 0, 1, 1),
  };
  const decide = (o: Partial<ParaDecidir>) => quemManda({ categoria: 'presidente', gerenteManda: true, teto: NO.cabe, novo: false, mudou: false, ...o });

  it('o presidente manda sempre: o PIN entra fora do teto, com o fornecedor novo e com o contato que mudou', () => {
    expect(decide({})).toEqual({ quem: 'manda', pin: false, porque: [] });
    for (const fora of ['passa', 'sem_teto', 'sem_preco'] as const) expect(decide({ teto: NO[fora] })).toEqual({ quem: 'manda', pin: true, porque: [fora] });
    expect(decide({ novo: true, mudou: true })).toEqual({ quem: 'manda', pin: true, porque: ['novo', 'mudou'] });
    // Sem valor (a cotação), o teto não entra.
    expect(decide({ teto: null })).toEqual({ quem: 'manda', pin: false, porque: [] });
    expect(decide({ gerenteManda: false })).toMatchObject({ quem: 'manda', pin: false });
  });

  it('o gerente manda só dentro do teto; fora dele, pede; e quem não é um nem outro não manda', () => {
    const gerente = (o: Partial<ParaDecidir>) => decide({ categoria: 'gerente', ...o });
    expect(gerente({})).toEqual({ quem: 'manda', pin: false, porque: [] });
    expect(gerente({ novo: true })).toEqual({ quem: 'manda', pin: true, porque: ['novo'] });
    for (const fora of ['passa', 'sem_teto', 'sem_preco'] as const) expect(gerente({ teto: NO[fora], novo: true })).toEqual({ quem: 'pede', porque: fora });
    expect(gerente({ gerenteManda: false })).toEqual({ quem: 'pede', porque: 'desligado' });
    // Não há a quem pedir uma mensagem que não compra nada.
    expect(gerente({ gerenteManda: false, teto: null })).toEqual({ quem: 'ninguem', porque: 'desligado' });
    for (const categoria of ['supervisao', 'execucao', '']) expect(decide({ categoria })).toEqual({ quem: 'ninguem', porque: 'perfil' });
  });

  it('cada motivo tem a frase dele, e quem manda não lê nenhuma', () => {
    expect(porQueNaoManda(decide({}))).toBeNull();
    expect(porQueNaoManda({ quem: 'pede', porque: 'passa' })).toBe('Este pedido passa do teto do dia.');
    expect(porQueNaoManda({ quem: 'pede', porque: 'sem_teto' })).toBe('A loja ainda não tem teto do dia. Até lá, quem manda é o presidente.');
    expect(porQueNaoManda({ quem: 'ninguem', porque: 'perfil' })).toBe('Quem manda é o presidente ou o gerente da loja.');
    expect(porQueOPin(['passa'], { novos: [], mudaram: [] })).toEqual([]);
    expect(porQueOPin(['novo', 'mudou'], { novos: ['Queijos da Serra', 'Boa Mesa'], mudaram: ['Boa Mesa'] })).toEqual([
      'Queijos da Serra e Boa Mesa ainda não entregaram nada a você. Confira o contato antes de mandar.',
      'O contato de Boa Mesa mudou desde o último envio. Se a mudança chegou por mensagem, ligue antes, no número que você já tinha.',
    ]);
  });

  it('o contato mudou: compara com o do último envio, sem ligar para a escrita', () => {
    const antes = { email: 'Caio@Exemplo.test', telefone: '(21) 90000-0000' };
    expect(contatoMudou('email', 'caio@exemplo.test ', antes)).toBe(false);
    expect(contatoMudou('email', 'caio@outro.test', antes)).toBe(true);
    expect(contatoMudou('whatsapp', '5521900000000', antes)).toBe(false);
    expect(contatoMudou('whatsapp', '5521900000001', antes)).toBe(true);
    // Nunca se mandou nada: não há com o que comparar. Ele não tinha este contato: é novo.
    expect(contatoMudou('email', 'caio@exemplo.test', null)).toBe(false);
    expect(contatoMudou('email', 'caio@exemplo.test', { email: null, telefone: antes.telefone })).toBe(true);
    expect(contatoMudou('whatsapp', '5521900000000', { email: antes.email, telefone: null })).toBe(true);
  });
});

describe('por onde vai', () => {
  const email: Via = { canal: 'email', para: 'caio@exemplo.test' };
  const whatsapp: Via = { canal: 'whatsapp', para: '5521900000000' };
  const semEmail: Via = { canal: 'email', para: null, impede: 'sem_email' };
  const semWhatsapp: Via = { canal: 'whatsapp', para: null, impede: 'sem_aceite' };

  it('o canal do ajuste; se ele não dá, o outro; "só e-mail" nunca vai pelo WhatsApp', () => {
    expect(porOndeVai('email', email, whatsapp).via).toEqual(email);
    expect(porOndeVai('email', semEmail, whatsapp)).toEqual({ via: whatsapp, impede: [] });
    expect(porOndeVai('whatsapp', email, whatsapp).via).toEqual(whatsapp);
    expect(porOndeVai('whatsapp', email, semWhatsapp).via).toEqual(email);
    expect(porOndeVai('so_email', semEmail, whatsapp)).toEqual({ via: null, impede: ['sem_email'] });
    expect(porOndeVai('email', semEmail, semWhatsapp)).toEqual({ via: null, impede: ['sem_email', 'sem_aceite'] });
  });

  it('quem recebe: o contato pelo nome, o e-mail inteiro, e do telefone só o final', () => {
    expect([paraQuem('email', 'Caio', 'Bebidas Litoral'), paraQuem('whatsapp', ' ', 'Bebidas Litoral')]).toEqual(['Caio, por e-mail', 'Bebidas Litoral, por WhatsApp']);
    expect(paraOnde('email', 'caio@exemplo.test', '2026-10-05')).toBe('caio@exemplo.test');
    expect(paraOnde('whatsapp', '5521900000031', '2026-10-05')).toBe('Final 31. Aceitou receber em 05/10/2026');
    expect(paraOnde('whatsapp', '5521900000031', null)).toBe('Final 31.');
  });
});

describe('a resposta', () => {
  const ate = (dia: string, hora: string, em: '2h' | '4h' | '1d', feriados: string[] = []) => {
    const r = responderAte({ dia, hora }, em, new Set(feriados));
    return `${r.dia} ${r.hora}`;
  };

  it('conta só das 8h às 18h de segunda a sexta, fora dos feriados', () => {
    // 12/01/2027 é terça.
    expect(ate('2027-01-12', '10:20', '4h')).toBe('2027-01-12 14:20');
    expect(ate('2027-01-12', '16:30', '4h')).toBe('2027-01-13 10:30');
    expect(ate('2027-01-12', '05:00', '2h')).toBe('2027-01-12 10:00');
    expect(ate('2027-01-12', '23:40', '2h')).toBe('2027-01-13 10:00');
    expect(ate('2027-01-12', '10:20', '1d')).toBe('2027-01-13 10:20');
    // Sexta à tarde e sábado: na segunda.
    expect(ate('2027-01-15', '17:00', '2h')).toBe('2027-01-18 09:00');
    expect(ate('2027-01-16', '09:00', '4h')).toBe('2027-01-18 12:00');
    expect(ate('2027-01-15', '17:00', '2h', ['2027-01-18'])).toBe('2027-01-19 09:00');
  });

  it('uma situação só para a lista, a gaveta e o aviso', () => {
    const agora = new Date('2027-01-12T17:00:00.000Z');
    const situacao = (gravada: SituacaoGravada, o: { reservadoEm?: string; responderAte?: string; respondidoEm?: string } = {}) =>
      situacaoDoEnvio({ situacao: gravada, reservadoEm: o.reservadoEm ?? agora.toISOString(), responderAte: o.responderAte ?? null, respondidoEm: o.respondidoEm ?? null }, agora);
    expect(situacao('mandando')).toBe('mandando');
    // O processo caiu no meio: ninguém sabe se a mensagem foi.
    expect(situacao('mandando', { reservadoEm: new Date(agora.getTime() - PRAZO_DO_ENVIO_MS - 1).toISOString() })).toBe('nao_sei');
    expect(situacao('mandado')).toBe('mandado');
    expect(situacao('mandado', { responderAte: '2027-01-12T17:00:00.000Z' })).toBe('mandado');
    expect(situacao('mandado', { responderAte: '2027-01-12T16:59:59.000Z' })).toBe('sem_resposta');
    expect(situacao('mandado', { responderAte: '2027-01-12T16:59:59.000Z', respondidoEm: '2027-01-12T16:00:00.000Z' })).toBe('respondido');
    for (const g of ['nao_saiu', 'nao_sei', 'nao_entregue'] as const) expect(situacao(g, { respondidoEm: agora.toISOString() })).toBe(g);
  });

  it('o endereço não vai para o log, e o preço que ele escreveu só quem vê valores lê', () => {
    expect(semEnderecos('Falha para caio.vendas@exemplo.test e +55 (21) 90000-0000, código 131026')).toBe('Falha para (e-mail) e (número), código 131026');
    expect(semEnderecos('Ligue (21) 90000-0000 ou 21 90000-0000.')).toBe('Ligue (número) ou (número).');
    for (const comValor of ['fica R$ 40', '37,50 o quilo', 'são 40 reais']) expect([comValor, semDinheiro(comValor)]).toEqual([comValor, expect.stringContaining('quem vê os valores')]);
    expect(semDinheiro('Confirmado, entrego quarta às 9.')).toBe('Confirmado, entrego quarta às 9.');
  });
});
