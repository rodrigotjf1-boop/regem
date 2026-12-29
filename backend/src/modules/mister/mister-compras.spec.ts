import { perfilPadrao } from '../../auth/permissoes';
import { respostasGuardadas } from '../../common/respostas-do-roteiro.teste-spec';
import type { MensagemNaTela, PreviaDoEnvio } from '../compras-prontas/envio/envio.telas';
import {
  apresentacaoDeMandar, botaoDePedir, desfechoDeMandar, ehDasCompras, esperaAFrase, lerEnviar, linhasDoPedido, mensagemMostrada, mostreiOMesmo, nomeDoPedidoDeMandar, oAvisoMostrou, oQueMostrei,
  oUltimoPedido, pedeEsteEnviar, podeMandarAoFornecedor, podeVerAsCompras, porQueNaoVai, porQueOPinNaConversa, quantoFoiDito, resumoDeMandar, TEXTOS_DAS_COMPRAS,
} from './mister-compras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A MENSAGEM AO FORNECEDOR NA CONVERSA DO MISTER (fase F5) — só texto e regra (protótipo `mockups/regem-compras-e-fornecedores.html`, "No
// celular"). O que se prova: só a frase digitada, sozinha, vale; a pessoa vê a mensagem que vai sair, e o que ela viu é o que se compara; a
// frase de um aviso que não mostrou o pedido inteiro não manda; e ninguém diz que mandou o que não se sabe.
//
// As prévias são as que o serviço de verdade deu aos roteiros das telas: o Mister mostra a mesma mensagem que a tela.

const ENVIO = respostasGuardadas('envio-do-pedido-respostas.json');
const COTACAO = respostasGuardadas('cotacao-respostas.json');
const DIFERENCAS = respostasGuardadas('diferencas-respostas.json');
const FORNECEDORES = respostasGuardadas('fornecedores-respostas.json');
const PEDIDO: PreviaDoEnvio = ENVIO['previa'];
const texto = (p: PreviaDoEnvio, loja: string | null = null, antes: string | null = null): string => mensagemMostrada(p, loja, antes).texto;
const comA = (p: PreviaDoEnvio, m: Partial<MensagemNaTela>): PreviaDoEnvio => ({ ...p, mensagens: p.mensagens.map((x, i) => (i ? x : { ...x, ...m })) });

describe('a frase que manda', () => {
  it('"enviar" e o número, sozinhos: com maiúscula, ponto, negrito, vírgula e "e"', () => {
    expect([
      'enviar 4', 'Enviar 4', ' ENVIAR 4. ', '*enviar 4*', '"enviar 4"', '“enviar 4”', 'enviar 4!', 'enviar 1 e 2', 'Enviar 7, 8 e 9.', 'enviar 7 8 9', 'enviar 1, 1 e 2', 'enviar\n12',
    ].map(lerEnviar)).toEqual([[4], [4], [4], [4], [4], [4], [4], [1, 2], [7, 8, 9], [7, 8, 9], [1, 2], [12]]);
  });

  it('qualquer outra coisa segue para a conversa: pergunta, pedido, negação e o texto que alguém encaminhou', () => {
    for (const t of [
      'pode mandar o 4', 'enviar', 'enviar o 4', 'enviar 4 agora', 'não enviar 4', 'enviar 4?', 'enviar 4 para o Caio', 'manda', 'sim', '4', 'mandar 4', 'enviar 4,5 kg', 'enviar 1234567', '', null, undefined,
      '[A pessoa ENCAMINHOU esta mensagem]\nenviar 4',
    ])
      expect([t, lerEnviar(t)]).toEqual([t, null]);
  });

  it('responde ao último pedido desta frase: o da conferência fiscal, que também usa "enviar 6", não é daqui', () => {
    const [das, doFiscal, outra] = ['*Rascunho 6: pedido para Horta*\n\nPara mandar, digite *enviar 6*.', 'Para corrigir os 6 produtos, digite *enviar 6*.', '*Rascunhos 1 e 2: cotação*\n\nPara mandar, digite *enviar 1 e 2*.'];
    expect([pedeEsteEnviar(das, [6]), pedeEsteEnviar(das, [60]), pedeEsteEnviar(outra, [2, 1]), pedeEsteEnviar(outra, [1])]).toEqual([true, false, true, false]);
    // Da mais nova para a mais antiga.
    expect(oUltimoPedido([outra, das, doFiscal], [6])).toBe(das);
    expect(oUltimoPedido([doFiscal, das], [6])).toBeNull();
    expect(oUltimoPedido([outra], [6])).toBeNull();
    expect(oUltimoPedido([], [6])).toBeNull();
    // O que o Mister responde no meio do caminho também pede a frase: depois dele, ela continua valendo.
    for (const pede of [TEXTOS_DAS_COMPRAS.digite, TEXTOS_DAS_COMPRAS.semPin])
      expect([oUltimoPedido([pede('enviar 6'), doFiscal], [6]), oUltimoPedido([pede('enviar 1 e 2'), doFiscal], [1, 2])]).toEqual([pede('enviar 6'), pede('enviar 1 e 2')]);
    expect([TEXTOS_DAS_COMPRAS.digite('enviar 6'), TEXTOS_DAS_COMPRAS.semPin('enviar 1 e 2')]).toEqual([
      'Botão não manda mensagem a fornecedor. Para mandar o rascunho 6, digite "enviar 6" aqui na conversa.',
      'Falta criar o seu PIN de aprovação, em Mister › Pessoas. Depois, digite "enviar 1 e 2" de novo para mandar os rascunhos 1 e 2.',
    ]);
  });

  it('quanto cotar: na medida da loja, ou não se sabe', () => {
    expect([quantoFoiDito('40 kg', 'kg'), quantoFoiDito('40', 'kg'), quantoFoiDito('2,5', 'kg'), quantoFoiDito('muito', 'kg'), quantoFoiDito('40 caixas', 'kg')]).toEqual([40, 40, 2.5, null, null]);
  });
});

describe('a mensagem que a pessoa vê', () => {
  it('o pedido: para quem vai, o texto inteiro, o valor, o teto do dia e o que digitar', () => {
    expect(texto(PEDIDO)).toBe(
      [
        '*Rascunho 4: pedido para Bebidas Litoral*', 'Vai para Caio, por e-mail, em litoral@exemplo.test.',
        'Pedido de compra nº 4: Burger da Praça, loja Centro\nFornecedor: Bebidas Litoral (a/c Caio)\nEntrega: quarta, 13/01, às 09:00',
        '• Cerveja long neck: 7 caixas de 24 garrafas\n• Refrigerante em lata: 25 fardos de 12 latas', 'Pode confirmar por aqui?',
        'Dá R$ 1.835,40, pelos preços da última nota.\nTeto do dia: cabe. R$ 1.835,40 de R$ 2.500,00, com o que já saiu hoje.', 'Para mandar, digite *enviar 4*.',
      ].join('\n\n'),
    );
    // A cópia que a conversa guarda diz que ainda não foi.
    expect(mensagemMostrada(PEDIDO, null).memoria).toBe(
      'Mostrei a mensagem de pedido do rascunho 4 (Bebidas Litoral: Caio, por e-mail). Ainda não foi. Para mandar, a pessoa digita "enviar 4".',
    );
  });

  it('com mais de uma loja, diz qual é; mostrada de novo, diz por quê', () => {
    expect(texto(PEDIDO, 'Loja Centro', 'Mudou desde que eu mostrei. Confira como está agora:').split('\n').slice(0, 4)).toEqual([
      'Mudou desde que eu mostrei. Confira como está agora:', '', '*Rascunho 4: pedido para Bebidas Litoral*', 'Loja Centro',
    ]);
  });

  it('o que pede o PIN está dito antes: o teto, o fornecedor novo, e a cobrança sempre', () => {
    const comTeto = ENVIO['previa · com o PIN'] as PreviaDoEnvio;
    expect(texto(comTeto)).toContain('Teto do dia: passa em R$ 425,50. Por isso peço o PIN também.');
    expect(texto(comTeto)).not.toContain('Depois de digitar');
    expect(porQueOPinNaConversa(comTeto)).toBe('Teto do dia: passa em R$ 425,50. Por isso peço o PIN também.');
    expect(porQueOPinNaConversa(PEDIDO)).toBeNull();
    const cotacao = COTACAO['previa'] as PreviaDoEnvio;
    expect(texto(cotacao)).toMatch(/ainda não entregaram nada a você\. Confira o contato antes de mandar\.\nDepois de digitar, peço o seu PIN de aprovação\.\n\nPara mandar, digite \*enviar 7, 8 e 9\*\.$/);
  });

  it('a cotação: cada um com o seu número e o seu contato, e o mesmo texto uma vez só', () => {
    const t = texto(COTACAO['previa']);
    expect(t.split('\n').slice(0, 9)).toEqual([
      '*Rascunhos 7, 8 e 9: cotação*', '',
      '7. Distribuidora Boa Mesa: Sônia, por e-mail, em mesa@exemplo.test.', '8. Laticínios Dois Irmãos: Rute, por e-mail, em irmaos@exemplo.test.',
      '9. Queijos da Serra: Élcio, por e-mail, em queijos@exemplo.test.', '', 'O mesmo texto para todos:', 'Olá. Aqui é Burger da Praça, loja Centro. Preciso de 40 kg de Muçarela.',
      'Qual o preço por kg, o frete, o dia de entrega e o prazo de pagamento?',
    ]);
    expect(t.match(/Preciso de 40 kg/g)).toHaveLength(1);
  });

  it('a cobrança: o crédito pedido e a prova que vai junto', () => {
    expect(texto(DIFERENCAS['previa · cobrança'])).toBe(
      [
        '*Rascunho 9: cobrança para Hortifrúti Vale Verde*', 'Vai para Marcos, por e-mail, em horti@exemplo.test.',
        'Olá, Marcos. Aqui é Burger da Praça, loja Centro.\nNa entrega de 11/01/2027, a nota 4.812 cobrou 10 caixas de Tomate, e chegaram 8. Segue a foto da conferência.\nPode dar o crédito de R$ 96,00?',
        'Crédito pedido: R$ 96,00.\nVai junto: a foto e o número da nota.\nToda cobrança pede o seu PIN de aprovação.', 'Para mandar, digite *enviar 9*.',
      ].join('\n\n'),
    );
  });

  it('o recado diz o que pede, sem preço nenhum', () => {
    expect(texto(FORNECEDORES['previa · hora'])).toContain('Dá para vir às 07:00?\n\nPara mandar, digite *enviar 6*.');
    for (const nome of ['previa · hora', 'previa · licença']) expect(texto(FORNECEDORES[nome])).not.toContain('R$');
  });

  it('o texto comprido mostra o começo e diz onde está o resto: a mensagem cabe no WhatsApp', () => {
    const linhas = Array.from({ length: 200 }, (_, i) => `• Produto de nome comprido número ${i + 1}: 12 caixas de 24 unidades`);
    const longo = texto(comA(PEDIDO, { texto: ['Pedido de compra nº 4', '', ...linhas].join('\n') }));
    expect(longo.length).toBeLessThan(4096);
    expect(longo).toMatch(/\n\(mais \d+ linhas; o texto inteiro está em Estoque › Pedidos\)\n\n/);
    expect(longo).toMatch(/Para mandar, digite \*enviar 4\*\.$/);
  });

  it('o texto em PDF e a lei do plástico aparecem antes de mandar', () => {
    expect(texto(ENVIO['previa · em PDF pelo WhatsApp'])).toContain('O texto vai num PDF, junto da mensagem.');
    const comLei = { ...PEDIDO, plastico: { titulo: 'Este pedido tem plástico de uso único', partes: [{ itens: 'Canudo de plástico', regra: 'é proibido na cidade da loja.', norma: 'Lei de exemplo', url: '' }] } };
    expect(texto(comLei as PreviaDoEnvio)).toContain('Este pedido tem plástico de uso único. Canudo de plástico é proibido na cidade da loja.');
  });
});

describe('quando a mensagem não pode sair', () => {
  it('diz por quê, e onde se resolve', () => {
    expect(porQueNaoVai(PEDIDO)).toBeNull();
    expect(porQueNaoVai(ENVIO['previa · sem canal'])).toBe(
      'Não dá para mandar a Hortifrúti Vale Verde. Falta o e-mail dele em Cadastros › Fornecedores. A loja não tem um WhatsApp ligado ao Regem.',
    );
    expect(porQueNaoVai(ENVIO['previa · com marcas'])).toBe('Falta escolher a marca de Refrigerante em lata (Azul, Verde). Escolha em Estoque › Pedidos, no pedido pronto.');
    expect(porQueNaoVai(ENVIO['previa · gerente passa do teto'])).toBe('Este pedido passa do teto do dia.');
    expect(porQueNaoVai(DIFERENCAS['previa · cobrança · gerente que vê valores'])).toBe('Quem manda a cobrança é o presidente.');
  });

  it('o botão de pedir ao presidente leva o rascunho e a versão que a pessoa viu', () => {
    expect(botaoDePedir('11111111-1111-4111-8111-111111111111', 3)).toEqual({ id: 'cfo:pedir:11111111-1111-4111-8111-111111111111:3', titulo: 'Pedir ao presidente' });
  });
});

describe('o que a pessoa viu é o que vai', () => {
  it('mudou a versão, o contato, o canal, o texto ou o número de mensagens: não é a mesma', () => {
    const viu = oQueMostrei(COTACAO['previa']);
    expect(viu).toHaveLength(3);
    expect(viu[0]).toEqual({ id: expect.any(String), versao: expect.any(Number), canal: 'email', para: 'mesa@exemplo.test', texto: expect.stringContaining('Preciso de 40 kg') });
    expect(mostreiOMesmo(viu, [...viu].reverse())).toBe(true);
    for (const muda of [{ versao: 99 }, { para: 'outro@exemplo.test' }, { canal: 'whatsapp' as const }, { texto: 'Outro texto' }])
      expect([muda, mostreiOMesmo(viu, viu.map((x, i) => (i ? x : { ...x, ...muda })))]).toEqual([muda, false]);
    expect(mostreiOMesmo(viu, viu.slice(1))).toBe(false);
    // Sem para onde mandar, não há o que autorizar.
    expect(oQueMostrei(ENVIO['previa · sem canal'])).toEqual([]);
  });

  it('o aviso só vale como "vi" com o pedido inteiro, linha por linha', () => {
    const linhas = linhasDoPedido(PEDIDO.mensagens[0].texto);
    expect(linhas).toEqual(['• Cerveja long neck: 7 caixas de 24 garrafas', '• Refrigerante em lata: 25 fardos de 12 latas']);
    const aviso = (l: string[]) => ['O pedido precisa sair hoje. É o rascunho 4:', ...l, 'Para mandar, digite *enviar 4*.'].join('\n');
    expect(oAvisoMostrou(aviso(linhas), PEDIDO)).toBe(true);
    expect(oAvisoMostrou(aviso(linhas.slice(1)), PEDIDO)).toBe(false);
    expect(oAvisoMostrou(aviso([...linhas, '• Água: 2 fardos de 12 garrafas']), PEDIDO)).toBe(false);
    // Alguém mudou a quantidade depois do aviso.
    expect(oAvisoMostrou(aviso([linhas[0], '• Refrigerante em lata: 30 fardos de 12 latas']), PEDIDO)).toBe(false);
    // A cotação e a cobrança sempre se veem antes.
    expect(oAvisoMostrou('Os rascunhos 7, 8 e 9. Para mandar, digite *enviar 7, 8 e 9*.', COTACAO['previa'])).toBe(false);
    expect(oAvisoMostrou('A cobrança é o rascunho 9.', DIFERENCAS['previa · cobrança'])).toBe(false);
  });
});

describe('a página do PIN e a tela "Para você"', () => {
  const par = { numeros: [4], frase: 'enviar 4', resumo: resumoDeMandar(PEDIDO), valorCentavos: PEDIDO.valorCentavos };

  it('repetem o que vai, a quem e as linhas do pedido', () => {
    expect(par.resumo).toBe(
      'Mandar o rascunho 4 ao fornecedor.\n• Bebidas Litoral: Caio, por e-mail, em litoral@exemplo.test\n• Cerveja long neck: 7 caixas de 24 garrafas\n• Refrigerante em lata: 25 fardos de 12 latas',
    );
    expect(apresentacaoDeMandar(par)).toEqual({
      titulo: 'Mandar o rascunho 4 ao fornecedor?',
      itens: ['Bebidas Litoral: Caio, por e-mail, em litoral@exemplo.test', 'Cerveja long neck: 7 caixas de 24 garrafas', 'Refrigerante em lata: 25 fardos de 12 latas'],
      detalhe: 'Vai a mensagem que você viu, para o contato do cadastro. O Regem não paga nem fecha compra.', valor: 1835.4, botao: 'Mandar',
    });
    expect(esperaAFrase(par)).toMatch(/\nPara mandar, digite "enviar 4" na conversa\.$/);
    expect(nomeDoPedidoDeMandar(par)).toBe('para mandar o rascunho 4');
    expect(nomeDoPedidoDeMandar({ numeros: [1, 2] })).toBe('para mandar os rascunhos 1 e 2');
    expect(nomeDoPedidoDeMandar(null)).toBe('para mandar a mensagem ao fornecedor');
  });

  it('a cotação repete o texto uma vez, e o pedido grande diz quantas linhas faltam', () => {
    const [titulo, ...resto] = resumoDeMandar(COTACAO['previa']).split('\n');
    expect(titulo).toBe('Mandar os rascunhos 7, 8 e 9 aos fornecedores.');
    expect(resto.filter((l) => l.includes('Preciso de 40 kg'))).toHaveLength(1);
    const linhas = Array.from({ length: 22 }, (_, i) => `• Produto ${i + 1}: 1 caixa`);
    expect(resumoDeMandar(comA(PEDIDO, { texto: linhas.join('\n') })).split('\n').slice(-2)).toEqual(['• Produto 15: 1 caixa', '• e mais 7']);
  });

  it('quem não vê valores não recebe nenhum: nem no texto, nem na página', () => {
    const gerente = ENVIO['previa · gerente'] as PreviaDoEnvio;
    expect(`${texto(gerente)}${resumoDeMandar(gerente)}`).not.toMatch(/R\$|\d,\d{2}/);
    expect(apresentacaoDeMandar({ resumo: resumoDeMandar(gerente), valorCentavos: gerente.valorCentavos }).valor).toBeNull();
  });
});

describe('no que deu', () => {
  const [mandado, naoSaiu, naoSei, mandando] = ['mandado', 'mandado · não saiu', 'mandado · não sei', 'mandado · ainda mandando'].map((n) => ENVIO[n].envios[0]);
  const o = { avisa: true, ate: 'hoje, às 12:00', porEmail: true };

  it('saiu: para quem, onde a resposta chega, e só promete avisar quando o aviso vai a esta pessoa', () => {
    expect(desfechoDeMandar([mandado], [], o)).toEqual({
      feita: true, texto: 'Mandado para Caio, por e-mail. A resposta vai para o seu e-mail: quando ela chegar, marque no Regem. Se não responderem até hoje, às 12:00, eu aviso.',
    });
    expect(desfechoDeMandar([mandado], [], { avisa: false, ate: 'hoje, às 12:00', porEmail: false }).texto).toBe('Mandado para Caio, por e-mail.');
    // O recado que não espera resposta não promete nada.
    expect(desfechoDeMandar([mandado], [], { avisa: true, ate: null, porEmail: false }).texto).toBe('Mandado para Caio, por e-mail.');
  });

  it('não saiu, ou não se sabe: não é "feito", e diz o que conferir antes de mandar de novo', () => {
    expect(desfechoDeMandar([naoSaiu], [], o)).toEqual({
      feita: false, texto: 'a mensagem não saiu para Marcos, por e-mail: o e-mail dele não foi aceito. Confira o endereço em Cadastros › Fornecedores.',
    });
    for (const e of [naoSei, mandando]) {
      const d = desfechoDeMandar([e], [], o);
      expect(d.feita).toBe(false);
      expect(d.texto).toMatch(/^Para (?:Marcos|Caio), por e-mail: não sei se a mensagem foi/);
      expect(d.texto).not.toMatch(/Mandado|eu aviso/);
    }
  });

  it('um foi e o outro não: cada um no seu lugar, e o aviso do serviço junto', () => {
    const d = desfechoDeMandar([mandado, naoSaiu], ['O pedido foi para Estoque › Pedidos.'], { ...o, avisa: false, porEmail: false });
    expect(d).toEqual({
      feita: true,
      texto: 'Mandado para Caio, por e-mail. Não saiu para Marcos, por e-mail: o e-mail dele não foi aceito. Confira o endereço em Cadastros › Fornecedores. O pedido foi para Estoque › Pedidos.',
    });
  });
});

describe('quem manda e quem lê', () => {
  const de = (nivel: any, permissoes: any = {}, semLoja = false) => ({ semLoja, nivel, permissoes: { ...perfilPadrao(nivel).permissoes, ...permissoes } });

  it('manda o presidente, ou o gerente que cria no Estoque; lê quem tem o Estoque', () => {
    expect([de('presidente'), de('gerente', { estoque: { ver: true, criar: true } })].map(podeMandarAoFornecedor)).toEqual([true, true]);
    expect([de('gerente', { estoque: { ver: true } }), de('supervisao', { estoque: { ver: true, criar: true } }), de('execucao'), de('presidente', {}, true)].map(podeMandarAoFornecedor)).toEqual([false, false, false, false]);
    expect([de('presidente'), de('gerente', { estoque: { ver: true } })].map(podeVerAsCompras)).toEqual([true, true]);
    expect([de('gerente', { estoque: false }), de('presidente', {}, true)].map(podeVerAsCompras)).toEqual([false, false]);
  });

  it('a família é uma só, e o que não é texto não é dela', () => {
    expect(['mandar_ao_fornecedor', 'lancar_conta', '', null, undefined, 4].map(ehDasCompras)).toEqual([true, false, false, false, false, false]);
  });
});
