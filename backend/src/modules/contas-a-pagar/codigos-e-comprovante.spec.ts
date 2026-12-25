import { codigosDoTexto, diaNoTexto, valorNoTexto } from './codigos-do-texto';
import { ehDeQuemFalou, paraQuemFoi } from './comprovante-da-conta';
import type { ContaAgora } from './conta-agora';
import { dizAConferir, dizOCorte, dizSegurada } from './contas-na-conversa';
import { boletoDeTeste, cnpjDeTeste, contaDeConsumo, pixDeTeste } from './contas-pg.teste-spec';

// A COBRANÇA QUE CHEGA ESCRITA e O COMPROVANTE (fase C3) — só regra, sem banco. O que se prova: o código sai do texto como ele veio, e um
// número trocado não passa; o valor e o dia que a IA disse só valem se estão escritos; e só o CNPJ responde para quem o dinheiro foi.
// Tudo inventado.

const BOLETO = boletoDeTeste({ banco: '001', centavos: 118_437, vencimento: '2026-12-28' });
const LUZ = contaDeConsumo({ empresa: '4321', centavos: 48_000 });
const PIX = pixDeTeste('cobranca@golpe.test', 'FULANO DE TAL', 125_000);
const CNPJ = cnpjDeTeste(701);
const comPontos = (c: string) => `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}`;
/** A linha digitável como os aplicativos a escrevem. */
const comEspacos = (l: string) => `${l.slice(0, 5)}.${l.slice(5, 10)} ${l.slice(10, 15)}.${l.slice(15, 21)} ${l.slice(21, 26)}.${l.slice(26, 32)} ${l.slice(32, 33)} ${l.slice(33)}`;

describe('os códigos de uma cobrança escrita', () => {
  it('a linha digitável sai do texto com ou sem pontuação, no meio da frase e com outro número antes', () => {
    for (const texto of [
      `Segue o boleto: ${BOLETO.linhaDigitavel}. Vence dia 28.`,
      `Boa tarde! ${comEspacos(BOLETO.linhaDigitavel)}\nQualquer dúvida, chame.`,
      `Pedido 4512 / ${BOLETO.linhaDigitavel}`,
      BOLETO.codigoDeBarras,
    ])
      expect(codigosDoTexto(texto).boleto).toMatchObject({ codigoDeBarras: BOLETO.codigoDeBarras, valorCentavos: 118_437, vencimento: '2026-12-28' });
    expect(codigosDoTexto(`Conta de luz ${LUZ.linhaDigitavel}`).boleto).toMatchObject({ codigoDeBarras: LUZ.codigoDeBarras });
  });

  it('um dígito trocado não é um código, e números soltos não viram um', () => {
    const l = BOLETO.linhaDigitavel;
    const trocado = `${l.slice(0, 12)}${(Number(l[12]) + 1) % 10}${l.slice(13)}`;
    expect(codigosDoTexto(`Pague: ${trocado}`)).toEqual({ boleto: null, pix: null, cnpj: null });
    expect(codigosDoTexto(`Os pedidos ${'1234567890 '.repeat(12)}`).boleto).toBeNull();
  });

  it('o Pix copia e cola sai inteiro, com o que vem depois dele de fora; com um caractere trocado, não vale', () => {
    const lido = codigosDoTexto(`Pague hoje pelo Pix abaixo:\n${PIX}\nObrigado`);
    expect(lido.pix).toMatchObject({ copiaECola: PIX, valorCentavos: 125_000, nome: 'FULANO DE TAL', chave: 'cobranca@golpe.test' });
    // Os números de dentro do Pix não viram um boleto.
    expect(lido.boleto).toBeNull();
    expect(codigosDoTexto(PIX.replace('FULANO', 'BELTRA')).pix).toBeNull();
  });

  it('o CNPJ só quando é um: com dois, não dá para saber qual recebe', () => {
    expect(codigosDoTexto(`Beneficiário: Boa Vista, CNPJ ${comPontos(CNPJ)}`).cnpj).toBe(CNPJ);
    expect(codigosDoTexto(`CNPJ ${CNPJ}`).cnpj).toBe(CNPJ);
    expect(codigosDoTexto(`Pagador ${comPontos(CNPJ)}, beneficiário ${comPontos(cnpjDeTeste(702))}`).cnpj).toBeNull();
    expect(codigosDoTexto('CNPJ 11.111.111/1111-11').cnpj).toBeNull();
  });

  it('o valor que a IA leu só vale se está escrito', () => {
    const texto = 'VIGILÂNCIA SANITÁRIA: taxa vencida. Pague hoje R$ 1.250,00 pelo Pix abaixo.';
    expect(valorNoTexto('R$ 1.250,00', texto)).toBe(125_000);
    expect(valorNoTexto('1250', texto)).toBe(125_000);
    for (const dito of ['12,50', '1.251,00', '', null, undefined, 'mil duzentos e cinquenta']) expect(valorNoTexto(dito, texto)).toBeNull();
  });

  it('o dia também: em número ou por extenso, e nunca o que o texto não traz', () => {
    for (const texto of ['Vence em 28/12/2026', 'vence dia 28/12.', 'Vencimento: 28 de dezembro', 'até 28-dez']) expect(diaNoTexto('2026-12-28', texto)).toBe('2026-12-28');
    expect(diaNoTexto('2027-01-05', 'vence 5/1')).toBe('2027-01-05');
    for (const [dito, texto] of [['2026-12-28', 'pague hoje'], ['2026-12-28', 'pedido 128/12'], ['2026-02-30', '30/02'], ['', '28/12'], [null, '28/12']] as const) expect(diaNoTexto(dito, texto)).toBeNull();
  });
});

describe('para quem o dinheiro foi', () => {
  const devia = { cnpj: CNPJ, nome: 'Boa Vista' };

  it('só o CNPJ responde, e outra filial é a mesma empresa', () => {
    expect(paraQuemFoi(comPontos(CNPJ), devia)).toBe('certo');
    expect(paraQuemFoi(cnpjDeTeste(701, '0002'), devia)).toBe('certo');
    expect(paraQuemFoi(cnpjDeTeste(702), devia)).toBe('outro');
    // O CPF, inteiro ou escondido, é de uma pessoa: não é o da empresa.
    expect(paraQuemFoi('***.456.789-**', devia)).toBe('outro');
  });

  it('sem o que comparar, não se diz nada: nem com o nome igual', () => {
    expect(paraQuemFoi(null, devia)).toBe('nao_sei');
    expect(paraQuemFoi('', devia)).toBe('nao_sei');
    expect(paraQuemFoi(comPontos(CNPJ), { cnpj: null, nome: 'Boa Vista' })).toBe('nao_sei');
  });

  it('de quem a pessoa fala: as palavras que pesam, todas no nome', () => {
    const nomes = ['Boa Vista Distribuidora Ltda', null];
    for (const dito of ['Boa Vista', 'o boleto da Boa Vista', 'boa vista distribuidora', 'BOA VISTA']) expect(ehDeQuemFalou(dito, nomes)).toBe(true);
    for (const dito of ['', 'o boleto', 'Boa Carne', 'Vista Alegre', 'fornecedor']) expect(ehDeQuemFalou(dito, nomes)).toBe(false);
    expect(ehDeQuemFalou('luz', ['Energia do Sul', 'Conta de luz'])).toBe(true);
  });
});

describe('o que o Mister diz, com os botões e para o gerente', () => {
  const papel = { tipo: 'boleto' as const, beneficiario: 'Boa Carne', valorCentavos: 118_437, vencimento: '2026-12-28' };
  const conta = (o: Partial<ContaAgora>) => ({ fornecedor: 'Boa Carne', motivos: [], porque: null, base: 'aberta', categoria: 'luz', corte: null, ...o }) as ContaAgora;

  it('a segurada: o telefone do cadastro só ao presidente; o gerente ouve para não pagar', () => {
    const c = conta({ motivos: [{ tipo: 'cnpj_diferente', recebe: cnpjDeTeste(702), recebeNome: null, pessoaFisica: false, de: 'Boa Carne', semPin: false }] });
    const o = { jaEstava: false, telefone: '(11) 3000-0000' };
    const botoes = dizSegurada(c, papel, { ...o, para: 'botoes' });
    expect(botoes).toContain('ligue para Boa Carne no (11) 3000-0000, o número do seu cadastro, nunca no da cobrança.\nLiberar pede o seu PIN, e vale só para esta conta.');
    expect(dizSegurada(c, papel, o)).toContain('Liberar ou descartar é em Financeiro › Contas a pagar.');
    const gerente = dizSegurada(c, papel, { ...o, para: 'gerente', veValores: false });
    expect(gerente).toContain('Não pague e não responda a quem cobrou. Só o presidente libera, com o PIN dele.');
    expect(gerente).not.toContain('3000-0000');
  });

  it('a que falta conferir: com o botão, pergunta; sem ele, aponta a tela', () => {
    const c = conta({ porque: 'fornecedor_novo' });
    expect(dizAConferir(c, papel, true)).toMatch(/Lanço nas contas a pagar\? Lançar pede o seu PIN de aprovação\.$/);
    expect(dizAConferir(c, papel)).toMatch(/Não lancei: ela está em Financeiro › Contas a pagar, em "A conferir"\. Lançar é lá, com o seu PIN de aprovação\.$/);
  });

  it('o aviso de corte: a data que a lei permite, a que o papel traz, a que ninguém sabe e a conta já paga', () => {
    const corte = { avisoEm: '2026-12-17', aPartirDe: '2027-01-04', ultimoDia: '2026-12-30' };
    expect(dizOCorte(conta({}))).toBeNull();
    // Protótipo: aviso de 17/12, primeira data segunda, 04/01, último dia seguro 30/12.
    expect(dizOCorte(conta({ corte } as any))).toBe(
      '⚠️ É um aviso de corte da luz, de 17/12 (quinta). A distribuidora precisa avisar com pelo menos 15 dias, e o corte não pode começar em feriado, na véspera de um, nem na sexta, no sábado ou no domingo. A primeira data possível é 04/01 (segunda). Último dia seguro para pagar: 30/12 (quarta).',
    );
    expect(dizOCorte(conta({ corte: { ...corte, aPartirDe: '2027-01-11', ultimoDia: '2027-01-07' } } as any))).toContain('O papel diz que o corte pode acontecer a partir de 11/01 (segunda).');
    expect(dizOCorte(conta({ categoria: 'agua', corte: { avisoEm: null, aPartirDe: null, ultimoDia: null } } as any))).toBe('⚠️ É um aviso de corte da água. O papel não diz o dia do corte. Confirme com a empresa e pague quanto antes.');
    expect(dizOCorte(conta({ base: 'paga', corte } as any))).toContain('Esta conta está paga no Regem: mostre o comprovante à empresa');
  });
});
