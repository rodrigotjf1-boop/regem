import { AGORA } from '../compras-prontas.teste-spec';
import type { RascunhoLido } from '../rascunhos.banco';
import { noTeto, PRAZO_DO_ENVIO_MS, quemManda, type Decisao } from './envio';
import type { EnvioLido, QuemRecebe } from './envio.banco';
import { doEnvio, envioNaTela, jaResolvidoPorFora, previaNaTela } from './envio.telas';
import { NAO_CHEGOU, NAO_SEI, PORQUE_NAO_SAIU } from './envio.textos';
import type { Mensagem } from './mensagens';
import type { OQueSai, Sai } from './o-que-sai.leitura';

// O QUE A PESSOA VÊ ANTES E DEPOIS DE MANDAR, sem banco. Loja, fornecedor, pessoa e endereço são inventados.

const LOJA = { fuso: null };
const depois = (minutos: number, de = AGORA) => new Date(de.getTime() + minutos * 60_000);

/** O pedido nº 4, mandado às 7h por e-mail, esperando a resposta até as 12h. */
const envio = (o: Partial<EnvioLido> = {}): EnvioLido => ({
  id: 'e1', rascunhoId: 'r1', lojaId: 'l1', tipo: 'pedido', numero: 4, porFechar: false, listaId: 'p1', mandadoPorFora: false, cotacaoId: null,
  fornecedor: { id: 'f1', nome: 'Bebidas Litoral', telefone: '(21) 90000-0000' }, tentativa: 't1', versao: 1, canal: 'email', para: 'caio@exemplo.test', contato: 'Caio',
  assunto: 'Pedido de compra nº 4', texto: 'o texto', valorCentavos: 183_540, situacao: 'mandado', motivo: null, reservadoEm: AGORA.toISOString(), terminouEm: AGORA.toISOString(),
  responderAte: '2027-01-12T15:00:00.000Z', respondidoEm: null, respostas: [], quem: { id: 'c1', nome: 'Renata' }, ...o,
});

describe('depois de mandar', () => {
  const na = (o: Partial<EnvioLido> = {}, agora = depois(1), ver = true) => envioNaTela(envio(o), LOJA, agora, ver);

  it('mandado por e-mail: para quem foi, onde a resposta chega e até quando esperar', () => {
    expect(na()).toEqual({
      id: 'e1', rascunhoId: 'r1', numero: 4, listaId: 'p1', situacao: 'mandado', selo: 'Esperando a resposta', quando: 'hoje, às 07:00', para: 'Caio, por e-mail', onde: 'caio@exemplo.test',
      quem: 'Renata',
      frase: 'A resposta vai para o e-mail de Renata: quando ela chegar, marque aqui. Se Caio não responder até hoje, às 12:00, aparece "Sem resposta".',
      texto: 'o texto', respostas: [], telefone: '(21) 90000-0000', podeResolver: false, podeMarcar: true,
    });
    // Pelo WhatsApp da loja a resposta aparece sozinha, e do número só se vê o final.
    expect(na({ canal: 'whatsapp', para: '5521900000031', contato: null })).toMatchObject({
      para: 'Bebidas Litoral, por WhatsApp', onde: 'Final 31.', frase: 'Se Bebidas Litoral não responder até hoje, às 12:00, aparece "Sem resposta".',
    });
  });

  it('cada situação diz o que fazer, e só abre o botão que serve a ela', () => {
    const resumo = (o: Partial<EnvioLido>, agora?: Date) => {
      const t = na(o, agora);
      return [t.selo, t.frase, t.podeResolver, t.podeMarcar];
    };
    expect(resumo({}, depois(301))).toEqual(['Sem resposta', 'Era para responder até hoje, às 12:00, e não respondeu. Ligue para ele.', false, true]);
    expect(resumo({ situacao: 'mandando' })).toEqual(['Mandando', null, false, false]);
    expect(resumo({ situacao: 'mandando' }, new Date(AGORA.getTime() + PRAZO_DO_ENVIO_MS + 1))).toEqual(['Não sei se foi', NAO_SEI, true, false]);
    expect(resumo({ situacao: 'nao_sei' })).toEqual(['Não sei se foi', NAO_SEI, true, false]);
    expect(resumo({ situacao: 'nao_saiu', motivo: PORQUE_NAO_SAIU.email_recusado })).toEqual(['Não saiu', PORQUE_NAO_SAIU.email_recusado, false, false]);
    expect(resumo({ situacao: 'nao_entregue' })).toEqual(['Não chegou a ele', NAO_CHEGOU, false, false]);
    expect(resumo({ respondidoEm: AGORA.toISOString() })).toEqual(['Respondeu', null, false, false]);
  });

  it('o que ele escreveu aparece como veio; com valores, só para quem vê valores', () => {
    const respostas = [
      { id: 'w1', em: depois(20).toISOString(), texto: 'Confirmado. Fechei em R$ 1.835,40.', quem: null },
      { id: null, em: depois(30).toISOString(), texto: 'Chega às 9h', quem: 'Bruna' },
    ];
    const com = { respondidoEm: depois(20).toISOString(), respostas };
    expect(na(com).respostas).toEqual([
      { quando: 'hoje, às 07:20', texto: 'Confirmado. Fechei em R$ 1.835,40.', quem: null, alertas: [] },
      { quando: 'hoje, às 07:30', texto: 'Chega às 9h', quem: 'Bruna', alertas: [] },
    ]);
    // O que costuma vir antes de um golpe ganha o aviso ao lado, e não muda nada.
    const pix = na({ ...com, respostas: [{ id: 'w2', em: depois(20).toISOString(), texto: 'Pague no Pix desta chave nova', quem: null }] });
    expect(pix.respostas[0].alertas).toEqual(['Ele fala de como pagar. Não vale por mensagem: o pagamento segue o cadastro do fornecedor.']);
    const semValores = JSON.stringify(na(com, depois(40), false));
    expect(semValores).toContain('Chega às 9h');
    expect(semValores).not.toMatch(/R\$ ?\d|1\.835/);
  });

  it('a que não chegou some da frente quando alguém já marcou o pedido como enviado de outro jeito', () => {
    expect(jaResolvidoPorFora(envio({ situacao: 'nao_entregue', mandadoPorFora: true }))).toBe(true);
    expect(jaResolvidoPorFora(envio({ situacao: 'nao_entregue' }))).toBe(false);
    expect(jaResolvidoPorFora(envio({ mandadoPorFora: true }))).toBe(false);
  });
});

describe('no pedido pronto', () => {
  const r = (pediu: RascunhoLido['pediu'] = null) => ({ pediu });
  const cabe = noTeto(250_000, 0, 1000, 0);
  const decide = (categoria: string, teto = cabe): Decisao => quemManda({ categoria, gerenteManda: true, teto, novo: false, mudou: false });

  it('o botão de cada um, quem já pediu ao presidente e a mensagem que não fechou o pedido', () => {
    expect(doEnvio(r(), decide('presidente'), null, LOJA, AGORA, true)).toEqual({ acao: 'mandar', porque: null, pediu: null, ultimo: null });
    expect(doEnvio(r({ em: AGORA.toISOString(), nome: 'Bruna' }), decide('gerente', noTeto(500, 0, 1000, 0)), null, LOJA, depois(90), false)).toEqual({
      acao: 'pedir', porque: 'Este pedido passa do teto do dia.', pediu: { nome: 'Bruna', quando: 'hoje, às 07:00' }, ultimo: null,
    });
    expect(doEnvio(r(), decide('supervisao'), null, LOJA, AGORA, true)).toMatchObject({ acao: 'nao', porque: 'Quem manda é o presidente ou o gerente da loja.' });
    expect(doEnvio(r(), decide('presidente'), envio({ situacao: 'nao_sei', porFechar: true, listaId: null }), LOJA, AGORA, true).ultimo).toMatchObject({ situacao: 'nao_sei', podeResolver: true });
  });
});

describe('antes de mandar: o diálogo', () => {
  const mensagem = (o: Partial<Mensagem> = {}): Mensagem => ({
    tipo: 'pedido', rascunhoId: 'r1', numero: 4, versao: 2, fornecedor: { id: 'f1', nome: 'Bebidas Litoral' }, assunto: 'Pedido de compra nº 4', texto: 'o texto', arquivo: 'p.pdf',
    variaveis: [], valorCentavos: 183_540, semPreco: [], marcas: new Map(), semMarca: [], conferir: () => null, ...o,
  });
  const recebe = (o: Partial<QuemRecebe> = {}): QuemRecebe => ({
    id: 'f1', nome: 'Bebidas Litoral', contato: 'Caio', email: 'caio@exemplo.test', telefone: '(21) 90000-0031', aceiteEm: '2026-10-05', aceiteChave: 'x', vendeu: 3, antes: null, ...o,
  });
  const sai = (o: Partial<Sai> = {}): Sai => ({
    mensagem: mensagem(), recebe: recebe(), via: { canal: 'email', para: 'caio@exemplo.test' }, impede: [], naConversa: null, novo: false, mudou: false, ...o,
  });
  const oQueSai = (o: Partial<OQueSai> = {}): OQueSai => ({
    saem: [sai()], canais: { meuEmail: 'renata@exemplo.test', loja: { tipo: 'cloud' } as OQueSai['canais']['loja'] },
    teto: { no: noTeto(250_000, 0, 183_540, 0), centavos: 250_000 }, valorCentavos: 183_540, semPreco: [], decisao: { quem: 'manda', pin: false, porque: [] }, ...o,
  });

  it('para quem vai, o valor, o teto e a frase a digitar; sem ver valores, nenhum número em reais', () => {
    expect(previaNaTela(oQueSai(), true)).toEqual({
      tipo: 'pedido', frase: 'enviar 4', acao: 'mandar', porque: null, valorCentavos: 183_540, teto: { titulo: 'Cabe', texto: 'R$ 1.835,40 de R$ 2.500,00, com o que já saiu hoje.' }, pin: false,
      avisosDoPin: [],
      mensagens: [
        {
          rascunhoId: 'r1', numero: 4, versao: 2, fornecedor: { id: 'f1', nome: 'Bebidas Litoral' }, canal: 'email', para: 'caio@exemplo.test', quem: 'Caio, por e-mail', onde: 'caio@exemplo.test',
          impede: [], emPdf: false, assunto: 'Pedido de compra nº 4', texto: 'o texto', marcas: [],
        },
      ],
    });
    const semValores = JSON.stringify(previaNaTela(oQueSai(), false));
    expect(semValores).toContain('"valorCentavos":null');
    expect(semValores).not.toMatch(/R\$|1\.835|183540/);
  });

  it('o PIN com o porquê; quem só pede não lê o aviso do PIN', () => {
    const fora = { no: noTeto(100_000, 0, 183_540, 0), centavos: 100_000 };
    const novo = [sai({ novo: true, mudou: true })];
    const p = previaNaTela(oQueSai({ saem: novo, teto: fora, decisao: { quem: 'manda', pin: true, porque: ['passa', 'novo', 'mudou'] } }), true);
    expect([p.pin, p.teto?.titulo, p.avisosDoPin.length]).toEqual([true, 'Passa em R$ 835,40', 2]);
    expect(previaNaTela(oQueSai({ saem: novo, teto: fora, decisao: { quem: 'pede', porque: 'passa' } }), false)).toMatchObject({
      acao: 'pedir', porque: 'Este pedido passa do teto do dia.', pin: false, avisosDoPin: [], teto: { titulo: 'Passa', texto: 'Quem manda é o presidente.' },
    });
  });

  it('por nenhum canal: diz o que falta em cada um; com marca por escolher: diz quais', () => {
    const semVia = previaNaTela(oQueSai({ saem: [sai({ via: null, impede: ['Falta o e-mail dele.', 'Falta o telefone dele.'] })] }), true).mensagens[0];
    expect(semVia).toMatchObject({ canal: null, para: null, quem: null, onde: null, impede: ['Falta o e-mail dele.', 'Falta o telefone dele.'], emPdf: false });
    const linha = { itemId: 'i1', nome: 'Refrigerante em lata', marcas: ['Azul', 'Verde'] } as Mensagem['semMarca'][number];
    expect(previaNaTela(oQueSai({ saem: [sai({ mensagem: mensagem({ semMarca: [linha] }) })] }), true).mensagens[0].marcas).toEqual([linha]);
  });

  it('pelo WhatsApp oficial fora da conversa aberta, ou com o texto grande demais, vai em PDF', () => {
    const via = { canal: 'whatsapp', para: '5521900000031' } as const;
    const emPdf = (o: Partial<Sai>, tipo: 'cloud' | 'qr' = 'cloud') =>
      previaNaTela(oQueSai({ saem: [sai({ via, ...o })], canais: { meuEmail: null, loja: { tipo } as OQueSai['canais']['loja'] } }), true).mensagens[0].emPdf;
    expect(emPdf({})).toBe(true);
    expect(emPdf({ naConversa: '5521900000031' })).toBe(false);
    expect(emPdf({}, 'qr')).toBe(false);
    expect(emPdf({ mensagem: mensagem({ texto: 'a'.repeat(4097) }) }, 'qr')).toBe(true);
    expect(previaNaTela(oQueSai({ saem: [sai({ via })] }), true).mensagens[0].onde).toBe('Final 31. Aceitou receber em 05/10/2026');
  });

  it('a cotação: um texto para cada fornecedor, os números juntos e nenhum valor', () => {
    const cota = (n: number) => sai({ mensagem: mensagem({ tipo: 'cotacao', rascunhoId: `r${n}`, numero: n, valorCentavos: null }), novo: n === 8 });
    const p = previaNaTela(oQueSai({ saem: [cota(7), cota(8)], teto: null, valorCentavos: null, decisao: { quem: 'manda', pin: true, porque: ['novo'] } }), true);
    expect(p).toMatchObject({ tipo: 'cotacao', frase: 'enviar 7 e 8', teto: null, valorCentavos: null, pin: true });
    expect(p.mensagens).toHaveLength(2);
    expect(p.avisosDoPin).toEqual(['Bebidas Litoral ainda não entregou nada a você. Confira o contato antes de mandar.']);
  });
});
