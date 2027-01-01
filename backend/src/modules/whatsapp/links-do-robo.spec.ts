import { hostDe, linkDoCardapioDaLoja, separarLinkDoCardapio, soLinksDaLoja } from './links-do-robo';

// Teste dos modelos de 29/10/2026: o Gemini mandou o cliente para anota.ai, Goomer e Zaply (o endereço da loja nesses
// sistemas, tirado da memória dele). Toda resposta do robô sai só com o link do cardápio da loja (ou o site dela).
const LOJA = 'https://app.dmsregem.com/c/525ad7a2c822';

describe('só o link da loja na resposta do robô', () => {
  const antes = process.env.CARDAPIO_PUBLIC_URL;
  afterEach(() => {
    if (antes === undefined) delete process.env.CARDAPIO_PUBLIC_URL;
    else process.env.CARDAPIO_PUBLIC_URL = antes;
  });

  it('o link do cardápio sai da mesma base do cardápio online', () => {
    process.env.CARDAPIO_PUBLIC_URL = 'https://app.dmsregem.com/';
    expect(linkDoCardapioDaLoja('abc')).toBe('https://app.dmsregem.com/c/abc');
    expect(hostDe('https://www.App.DmsRegem.com/c/x')).toBe('app.dmsregem.com');
    expect(hostDe('misterburguer.com.br')).toBe('misterburguer.com.br');
    expect(hostDe('')).toBeNull();
  });

  it('link de outro sistema vira o link do cardápio (as 4 respostas do teste)', () => {
    const casos = [
      'Você pode consultar o valor exato para Copacabana e ver nosso cardápio no link https://misterburguer.goomer.app.',
      'Acesse https://cardapio.zaply.com.br/misterburguersteakhouse para montar o seu pedido.',
      'As opções de pagamento você confere no cardápio online. https://sistema.anota.ai/cardapio/misterburguersteakhouse',
      'Confira as bebidas no cardápio online: https://anota.ai/misterburguersteakhouse OPCOES: Ver bebidas',
    ];
    for (const c of casos) {
      const r = soLinksDaLoja(c, LOJA);
      expect(r.trocados).toBe(1);
      expect(r.texto).toContain(LOJA);
      expect(r.texto).not.toMatch(/goomer|zaply|anota\.ai/);
    }
    expect(soLinksDaLoja(casos[0], LOJA).texto).toBe(`Você pode consultar o valor exato para Copacabana e ver nosso cardápio no link ${LOJA}.`);
  });

  it('o link certo, o personalizado e o site da loja passam sem mexer', () => {
    const t = `Monte seu pedido em ${LOJA}?cl=abc123 ou veja ${LOJA}. Nosso site: https://misterburguer.com.br/promo`;
    expect(soLinksDaLoja(t, LOJA, ['misterburguer.com.br'])).toEqual({ texto: t, trocados: 0 });
    expect(soLinksDaLoja('Siga a gente: https://instagram.com/mister', LOJA, ['instagram.com']).trocados).toBe(0);
    expect(soLinksDaLoja('sem link nenhum', LOJA)).toEqual({ texto: 'sem link nenhum', trocados: 0 });
  });

  it('com o link certo já na mensagem, o de fora sai sem repetir; dois de fora viram um só', () => {
    expect(soLinksDaLoja(`Cardápio: ${LOJA} ou https://anota.ai/mister .`, LOJA).texto).toBe(`Cardápio: ${LOJA} ou.`);
    const r = soLinksDaLoja('Veja https://anota.ai/x e https://goomer.app/y', LOJA);
    expect(r).toEqual({ texto: `Veja ${LOJA} e`, trocados: 2 });
    expect(soLinksDaLoja('Veja www.goomer.app/mister', LOJA).texto).toBe(`Veja ${LOJA}`);
  });
});

// ERR-2086 (29/12/2026): a loja ensinou uma resposta com o link do cardápio antigo ("use os pontos de lá") e a trava o trocava pelo
// link do nosso cardápio — o cliente iria usar aqui os pontos que só valem lá.
describe('o link que a própria loja ensinou', () => {
  const ANTIGO = 'https://pedido.outrocardapio.ai/loja/burger-da-praca';

  it('sai como está (com ou sem a barra do fim, o "www." e a pontuação)', () => {
    for (const t of [`Para usar os pontos de lá: ${ANTIGO}`, `É por aqui: ${ANTIGO}/. Valem até 15/01.`, 'Peça em www.pedido.outrocardapio.ai/loja/burger-da-praca'])
      expect(soLinksDaLoja(t, LOJA, [], [ANTIGO])).toEqual({ texto: t, trocados: 0 });
  });

  it('só aquele endereço: outra página do mesmo site e o resto continuam trocados; sem nada ensinado, como antes', () => {
    expect(soLinksDaLoja('Veja https://pedido.outrocardapio.ai/loja/outra-loja', LOJA, [], [ANTIGO]).texto).toBe(`Veja ${LOJA}`);
    expect(soLinksDaLoja(`Veja ${ANTIGO}?cupom=GANHEI`, LOJA, [], [ANTIGO]).trocados).toBe(1);
    expect(soLinksDaLoja(`Lá: ${ANTIGO} e aqui: https://goomer.app/x`, LOJA, [], [ANTIGO])).toEqual({ texto: `Lá: ${ANTIGO} e aqui: ${LOJA}`, trocados: 1 });
    expect(soLinksDaLoja(`Veja ${ANTIGO}`, LOJA).texto).toBe(`Veja ${LOJA}`);
  });
});

// Pedido do dono (30/10/2026): na API oficial, o link do cardápio num botão "Ver cardápio" — o texto sai sem ele. As
// frases são respostas reais do robô no teste.
describe('link do cardápio separado do texto (para o botão)', () => {
  const casos: [string, string][] = [
    [`O X bacon custa R$ 26,00 e o TRIO X-BACON custa R$ 36,00. Você pode montar o seu pedido em ${LOJA}.`, 'O X bacon custa R$ 26,00 e o TRIO X-BACON custa R$ 36,00. Você pode montar o seu pedido pelo botão abaixo.'],
    [`Hoje nós fechamos às 03:00, Rodrigo! Se quiser dar uma olhada no nosso cardápio, acesse ${LOJA}.`, 'Hoje nós fechamos às 03:00, Rodrigo! Se quiser dar uma olhada no nosso cardápio, acesse pelo botão abaixo.'],
    [`Você pode conferir todas as delícias e fazer o seu pedido por aqui: ${LOJA}.`, 'Você pode conferir todas as delícias e fazer o seu pedido pelo botão abaixo.'],
    [`Acesse nosso cardápio online em ${LOJA} para montar e enviar o seu pedido rapidinho.`, 'Acesse nosso cardápio online pelo botão abaixo para montar e enviar o seu pedido rapidinho.'],
    [`Os cupons ativos aparecem no cardápio online! ${LOJA}`, 'Os cupons ativos aparecem no cardápio online!'],
  ];
  it.each(casos)('%s', (texto, corpo) => {
    expect(separarLinkDoCardapio(texto, LOJA)).toEqual({ corpo, url: LOJA });
  });

  it('o personalizado (mesmo site) vai inteiro no botão; sem link da loja, nada a separar', () => {
    expect(separarLinkDoCardapio(`Monte o seu pedido aqui: ${LOJA}?cl=abc123`, LOJA)).toEqual({ corpo: 'Monte o seu pedido pelo botão abaixo.', url: `${LOJA}?cl=abc123` });
    expect(separarLinkDoCardapio('Siga a gente: https://instagram.com/mister', LOJA)).toBeNull();
    expect(separarLinkDoCardapio('Sem link nenhum.', LOJA)).toBeNull();
    expect(separarLinkDoCardapio(`Só o link: ${LOJA}`, LOJA)).toEqual({ corpo: 'Só o link', url: LOJA });
  });

  // 26/12/2026 (ERR-2041), a tela do dono: "Quer pedir pelo cardápio online? É só" e mais nada. As frases são as que o atendente
  // escreveu na loja-piloto de 24 a 26/12; o link ia para o botão e levava junto as palavras que terminavam a frase.
  const daLoja: [string, string][] = [
    [`Quer pedir pelo cardápio online? É só pelo link: ${LOJA}\n\nOu, se preferir, eu monto o pedido.`, 'Quer pedir pelo cardápio online? É só pelo botão abaixo.\n\nOu, se preferir, eu monto o pedido.'],
    [`Quando quiser pedir, o cardápio está no link:\n${LOJA}\nSe preferir, já deixo agendado.`, 'Quando quiser pedir, o cardápio está no botão abaixo.\nSe preferir, já deixo agendado.'],
    [`😊\n\n👇 Acesse aqui: ${LOJA}\n\nO delivery vai até 00:30.`, '😊\n\n👇 Acesse pelo botão abaixo.\n\nO delivery vai até 00:30.'],
    [`Se preferir, o cardápio está aqui: ${LOJA}`, 'Se preferir, o cardápio está no botão abaixo.'],
    [`Pode acompanhar também pelo link: ${LOJA}`, 'Pode acompanhar também pelo botão abaixo.'],
    [`Você pode acompanhar a situação por este link:\n${LOJA}\nSe quiser ver outro pedido, me envie o número.`, 'Você pode acompanhar a situação pelo botão abaixo.\nSe quiser ver outro pedido, me envie o número.'],
    [`Por lá você acompanha o pedido.\n\nLINK: ${LOJA}`, 'Por lá você acompanha o pedido.'],
    [`Use o botão abaixo para abrir.\nLINK: ${LOJA}`, 'Use o botão abaixo para abrir.'],
    [`É só clicar aqui 👇\n${LOJA}`, 'É só clicar no botão abaixo 👇'],
    [`Pelo link 👇\n${LOJA}\nQuer ajuda?`, 'Pelo botão abaixo 👇\nQuer ajuda?'],
    [`Clique no link ${LOJA} e escolha.`, 'Clique no botão abaixo e escolha.'],
    [`Para montar o pedido, acesse o link: ${LOJA}`, 'Para montar o pedido, acesse pelo botão abaixo.'],
    [`Para acompanhar em tempo real, use este link:\n${LOJA}`, 'Para acompanhar em tempo real, use o botão abaixo.'],
    [`Ele já saiu. Quer ver em tempo real? Pelo link: ${LOJA}`, 'Ele já saiu. Quer ver em tempo real? Pelo botão abaixo.'],
    [`Você pode acompanhar pelo link abaixo.\n\n🔗 ${LOJA}`, 'Você pode acompanhar pelo link abaixo.'],
    [`Veja o cardápio (${LOJA}).`, 'Veja o cardápio.'],
    // A rodada das 21h49 de 31/12/2026 (C17 e C18): a frase dizia "este link", e o botão vinha depois de outra frase.
    [`Para acompanhar, é só abrir este link: ${LOJA}`, 'Para acompanhar, é só tocar no botão abaixo.'],
    [`Se quiser acompanhar a situação, é só abrir este link: ${LOJA}\n\nSe a demora passar muito, me chame.`, 'Se quiser acompanhar a situação, é só tocar no botão abaixo.\n\nSe a demora passar muito, me chame.'],
    [`Abra o link abaixo 👇\n${LOJA}`, 'Toque no botão abaixo 👇'],
    [`Se quiser acompanhar, o link é este:\n${LOJA}`, 'Se quiser acompanhar, é só tocar no botão abaixo.'],
    [`Este é o link: ${LOJA}`, 'É só tocar no botão abaixo.'],
    [`O link do cardápio online é este: ${LOJA}`, 'É só tocar no botão abaixo.'],
    // O que já saía certo continua igual.
    [`Aqui está o link do cardápio, já com os seus dados:\n${LOJA}\n\nPor ele você vê as fotos.`, 'Aqui está o link do cardápio, já com os seus dados\n\nPor ele você vê as fotos.'],
    [`Aqui está o cardápio completo 🍔\n${LOJA}`, 'Aqui está o cardápio completo 🍔'],
    [`Quer pedir pelo link?\n${LOJA}`, 'Quer pedir pelo link?'],
    // O "aqui" da linha de cima é a conversa, não o link.
    [`Qualquer dúvida, me chama por aqui\n${LOJA}`, 'Qualquer dúvida, me chama por aqui'],
  ];
  it.each(daLoja)('a frase não fica pela metade: %s', (texto, corpo) => {
    expect(separarLinkDoCardapio(texto, LOJA)).toEqual({ corpo, url: LOJA });
  });

  // ERR-2104 (30/12/2026): o link de acompanhar que o Regem põe no fim vira o botão "Acompanhar pedido", com a frase falando dele.
  it('o link de acompanhar posto pelo Regem: a frase passa a falar do botão', () => {
    const PAGINA = LOJA.replace(/\/c\/.*$/, '/r/tok-142');
    expect(separarLinkDoCardapio(`Está em produção.\n\nAcompanhe por este link:\n${PAGINA}`, LOJA)).toEqual({
      corpo: 'Está em produção.\n\nAcompanhe pelo botão abaixo.',
      url: PAGINA,
    });
    expect(separarLinkDoCardapio(`Está em produção.\n\nPode acompanhar por aqui:\n${PAGINA}`, LOJA)).toEqual({
      corpo: 'Está em produção.\n\nPode acompanhar pelo botão abaixo.',
      url: PAGINA,
    });
  });

  // B9 da 16ª rodada da avaliação (04/12/2026): "Se preferir, pode pedir pelo cardápio," com o botão embaixo — a vírgula que
  // apresentava o link no fim da linha sobrava. Só na linha do link: os dois-pontos de uma lista em outra linha ficam.
  it('a vírgula ou os dois-pontos que apresentavam o link no fim da linha saem; os da lista em outra linha ficam', () => {
    expect(separarLinkDoCardapio(`Se preferir, pode pedir pelo cardápio, ${LOJA}\n\nQuer retirar na loja?`, LOJA)).toEqual({
      corpo: 'Se preferir, pode pedir pelo cardápio\n\nQuer retirar na loja?',
      url: LOJA,
    });
    expect(separarLinkDoCardapio(`Temos estas opções:\n🍔 X-Bacon\nMonte pelo cardápio: ${LOJA}\nQuer ajuda?`, LOJA)).toEqual({
      corpo: 'Temos estas opções:\n🍔 X-Bacon\nMonte pelo cardápio\nQuer ajuda?',
      url: LOJA,
    });
  });
});
