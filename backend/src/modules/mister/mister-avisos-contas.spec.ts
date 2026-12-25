import { boletoDeTeste } from '../contas-a-pagar/contas-pg.teste-spec';
import type { ContaComCorte, ContaEsperada, ContaSegurada, ContaVencendo } from '../contas-a-pagar/contas-para-avisar.service';
import {
  aContaDe, botoesDoAvisoDasContas, chaveDaEsperada, comOValor, contaPodeIrA, DIAS_PARA_CONTESTAR, ehAvisoDasContas, oQueMudou, perguntaDeNovo, prazoDoGolpe, situacaoDaContaQueNaoChegou,
  situacaoDaContaSegurada, situacaoDaContaVencendo, situacaoDoCorte, situacaoDoExtrato, situacaoDoFornecedorQueMudou, situacaoDoGolpe, situacaoDoPedidoDeMudanca, TIPOS_DAS_CONTAS, type GolpeAberto,
} from './mister-avisos-contas';
import { textoDoAviso, tiposNaTela, TIPOS_DE_AVISO, type Situacao } from './mister-avisos.regras';
import { AVISOS_OBRIGATORIOS } from './mister-travas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS DAS CONTAS A PAGAR (fase C3) — as regras puras. O que se prova: o valor nunca vai no título nem a quem não o vê; aluguel e
// seguro ficam com o presidente; o aviso de corte sai na hora e de novo no último dia seguro; a conta que não chegou e o golpe voltam no
// ritmo combinado e param sozinhos; e a mensagem com botões cabe no WhatsApp. Tudo inventado.

const EMPRESA = '33333333-3333-4333-8333-333333333333';
const LOJA = '44444444-4444-4444-8444-444444444444';
const CONTA = '11111111-1111-4111-8111-111111111111';
const TITULO = '55555555-5555-4555-8555-555555555555';
const MENSAL = '66666666-6666-4666-8666-666666666666';
const LINHA = '77777777-7777-4777-8777-777777777777';
const VERSAO = '1766700000000000.1766700000000000';
const daLoja = { tenantId: EMPRESA, lojaId: LOJA, loja: 'Loja Norte', fuso: null };
/** Ao meio-dia da loja (São Paulo). */
const em = (dia: string) => new Date(`${dia}T15:00:00Z`);
const tudoDe = (s: Situacao | null) => textoDoAviso(s as any);
const titulos = (b: { titulo: string }[]) => b.map((x) => x.titulo);

describe('a conta perto de vencer', () => {
  const conta = (o: Partial<ContaVencendo> = {}): ContaVencendo => ({
    ...daLoja, id: CONTA, tituloId: TITULO, quem: 'Hortifruti da Serra', centavos: 138_900, vencimento: '2026-12-22', linhaDigitavel: null, pix: null, documentoId: null, soPresidente: false, ...o,
  });

  it('lembra de 3 dias antes a 30 dias depois, e o texto diz o dia', () => {
    const no = (dia: string) => situacaoDaContaVencendo(conta(), em(dia));
    expect(no('2026-12-18')).toBeNull();
    expect(no('2026-12-19')).toMatchObject({ titulo: 'Conta vence em 3 dias (22/12) · Hortifruti da Serra · R$ 1.389,00', dados: { marco: 'antes', dias: 3 } });
    expect(no('2026-12-21')).toMatchObject({ titulo: expect.stringContaining('vence amanhã (22/12)'), dados: { marco: 'vespera' } });
    expect(no('2026-12-22')).toMatchObject({ titulo: expect.stringContaining('vence hoje (22/12)'), dados: { marco: 'dia' } });
    expect(no('2026-12-23')).toMatchObject({ titulo: expect.stringContaining('venceu em 22/12 e não foi marcada como paga'), dados: { marco: 'vencido', dias: -1 } });
    expect(no('2027-01-21')).not.toBeNull();
    expect(no('2027-01-22')).toBeNull();
    // Antes das 9h da loja ainda vale o dia de ontem: ninguém recebe aviso de prazo de madrugada.
    expect(situacaoDaContaVencendo(conta(), new Date('2026-12-22T11:30:00Z'))).toMatchObject({ dados: { marco: 'vespera' } });
  });

  it('a mesma chave do boleto de sempre, para o aviso que já está aberto continuar o mesmo', () => {
    expect(situacaoDaContaVencendo(conta(), em('2026-12-22'))).toMatchObject({ tipo: 'boleto_vencendo', chave: `boleto:${TITULO}`, unidadeId: LOJA });
  });

  it('com o código, vai o código; sem ele, diz onde achar; nunca "pague por aqui"', () => {
    const b = boletoDeTeste({ centavos: 138_900, vencimento: '2026-12-22' });
    expect(situacaoDaContaVencendo(conta({ linhaDigitavel: b.linhaDigitavel }), em('2026-12-22'))!.detalhe).toContain(`Linha digitável: ${b.linhaDigitavel}`);
    const sem = situacaoDaContaVencendo(conta(), em('2026-12-22'))!.detalhe!;
    expect(sem).toContain('Não tenho o código para pagar');
    expect(sem).toContain('Depois de pagar no banco, toque em "Já paguei"');
  });

  it('o presidente toca "Já paguei"; o PDF só quando há documento; o gerente só recebe o aviso', () => {
    const a = (o: Partial<ContaVencendo> = {}) => situacaoDaContaVencendo(conta(o), em('2026-12-22'))! as any;
    expect(titulos(botoesDoAvisoDasContas(a(), 'presidente'))).toEqual(['Já paguei', 'Ver a conta']);
    expect(titulos(botoesDoAvisoDasContas(a({ documentoId: MENSAL }), 'presidente'))).toEqual(['Já paguei', 'Ver o PDF']);
    expect(botoesDoAvisoDasContas(a(), 'gerente')).toEqual([]);
    expect(contaPodeIrA(a(), 'gerente')).toBe(true);
    expect(contaPodeIrA(a({ soPresidente: true }), 'gerente')).toBe(false);
    expect(contaPodeIrA(a({ soPresidente: true }), 'presidente')).toBe(true);
  });
});

describe('a conta segurada', () => {
  const conta = (o: Partial<ContaSegurada> = {}): ContaSegurada => ({
    ...daLoja, id: CONTA, versao: VERSAO, quem: 'Boa Vista', centavos: 125_000, vencimento: '2026-12-28', motivos: ['Quem recebe é outro CNPJ', 'O banco nunca foi usado'],
    fornecedor: 'Boa Vista', telefone: '(21) 0000-0000', mandou: { nome: null, perfil: null }, pediu: null, ...o,
  });

  it('diz o que é diferente e manda ligar no número do cadastro; só o presidente recebe, com os três botões', () => {
    const s = situacaoDaContaSegurada(conta());
    expect(s).toMatchObject({ tipo: 'conta_segurada', chave: `conta:${CONTA}`, titulo: 'Conta segurada: Boa Vista · Loja Norte', dados: { marco: 'segurada', versao: VERSAO, soPresidente: true } });
    expect(s.detalhe).toBe(
      'R$ 1.250,00 · vence em 28/12\n\nSegurei e não lancei:\n• Quem recebe é outro CNPJ\n• O banco nunca foi usado\n\nAntes de pagar, ligue para Boa Vista no (21) 0000-0000, o número do seu cadastro, nunca no número da cobrança.',
    );
    expect(titulos(botoesDoAvisoDasContas(s as any, 'presidente'))).toEqual(['Liguei: é dele', 'Não é dele', 'Ver a conta']);
    expect(botoesDoAvisoDasContas(s as any, 'gerente')).toEqual([]);
    expect(contaPodeIrA(s as any, 'gerente')).toBe(false);
  });

  it('mais de três motivos: os três primeiros e quantos sobram', () => {
    const s = situacaoDaContaSegurada(conta({ motivos: ['a', 'b', 'c', 'd', 'e'] }));
    expect(s.detalhe).toContain('• a\n• b\n• c\n• E mais 2: veja na conta.');
  });

  it('a de um órgão não tem fornecedor: confirma pelo caminho oficial, e o botão muda', () => {
    const s = situacaoDaContaSegurada(conta({ quem: 'Vigilância Sanitária', fornecedor: null, telefone: null, centavos: null, vencimento: null, loja: null }));
    expect(s.titulo).toBe('Conta segurada: Vigilância Sanitária');
    expect(s.detalhe).toMatch(/^Segurei e não lancei:/);
    expect(s.detalhe).toContain('confirme pelo caminho oficial de quem cobra');
    expect(titulos(botoesDoAvisoDasContas(s as any, 'presidente'))).toEqual(['Conferi: é real', 'Não é de verdade', 'Ver a conta']);
  });

  it('o gerente pediu para olhar: sai de novo, com o nome dele', () => {
    const s = situacaoDaContaSegurada(conta({ pediu: { nome: 'Gerson', em: '2026-12-22T12:00:00Z' } }));
    expect(s.detalhe).toMatch(/^Gerson pediu para você olhar\./);
    expect(s.dados!.marco).toBe('pediu:2026-12-22T12:00:00Z');
  });
});

describe('a mudança de como o fornecedor recebe', () => {
  it('o pedido que chegou por mensagem: o presidente fica sabendo, e nada mudou', () => {
    const s = situacaoDoPedidoDeMudanca({ tenantId: EMPRESA, id: 'p1', fornecedor: 'Boa Vista', quem: 'Gerson' });
    expect(s.detalhe).toContain('Gerson me contou que chegou um pedido para mudar a conta deste fornecedor. Não mudei nada e não guardei o número que veio.');
    expect(s.detalhe).toContain('quem muda é você, em Cadastros › Fornecedores.');
    expect(contaPodeIrA(s as any, 'gerente')).toBe(false);
  });

  it('a que foi feita na tela vai a todos, e diz o que mudou sem dizer a conta', () => {
    const s = situacaoDoFornecedorQueMudou({ tenantId: EMPRESA, id: 'm1', fornecedorId: MENSAL, fornecedor: 'Boa Vista', campos: ['cnpj', 'banco', 'agencia', 'pix_chave'], quem: 'Paulo', em: '2026-12-22T17:05:00Z' });
    expect(s.titulo).toBe('Mudou como o fornecedor Boa Vista recebe');
    expect(s.detalhe).toContain('Mudou o CNPJ, a conta do banco e a chave Pix. Quem mudou: Paulo, em 22/12 às 14:05, com o PIN de aprovação.');
    expect(contaPodeIrA(s as any, 'gerente')).toBe(true);
    expect(botoesDoAvisoDasContas(s as any, 'presidente')).toEqual([]);
    for (const [campos, frase] of [[['cnpj'], 'o CNPJ'], [['conta'], 'a conta do banco'], [['pixChave'], 'a chave Pix'], [['banco', 'pix_chave'], 'a conta do banco e a chave Pix'], [['outro'], 'como ele recebe']] as const) {
      expect(oQueMudou(campos)).toBe(frase);
    }
  });
});

describe('o aviso de corte', () => {
  const corte = (o: Partial<ContaComCorte> = {}): ContaComCorte => ({
    ...daLoja, id: CONTA, categoria: 'luz', quem: 'Companhia de luz', centavos: 118_437, vencimento: '2026-12-07', avisoEm: '2026-12-17', aPartirDe: '2027-01-04', ultimoDia: '2026-12-30', naLista: true, ...o,
  });

  it('na hora em que chega: o primeiro dia possível e o último dia seguro; o valor só para quem o vê', () => {
    const s = situacaoDoCorte(corte(), em('2026-12-22'));
    expect(s).toMatchObject({ tipo: 'conta_aviso_de_corte', chave: `corte:${CONTA}`, titulo: 'Aviso de corte da luz · Loja Norte', dados: { marco: 'chegou' } });
    expect(s.detalhe).toBe('Companhia de luz · venceu em 07/12.\n\nO corte pode começar em 04/01. Último dia seguro para pagar: 30/12.');
    expect(tudoDe(s)).not.toContain('R$');
    expect(comOValor(tudoDe(s), s as any, true)).toContain('Companhia de luz · R$ 1.184,37 · venceu em 07/12.');
    expect(comOValor(tudoDe(s), s as any, false)).toBe(tudoDe(s));
  });

  it('volta a sair no último dia seguro, e depois dele diz que passou', () => {
    expect(situacaoDoCorte(corte(), em('2026-12-29')).dados!.marco).toBe('chegou');
    expect(situacaoDoCorte(corte(), em('2026-12-30'))).toMatchObject({ titulo: 'Aviso de corte da luz · Loja Norte: hoje é o último dia seguro para pagar', dados: { marco: 'ultimo_dia' } });
    const depois = situacaoDoCorte(corte(), em('2027-01-02'));
    expect(depois.titulo).toBe('Aviso de corte da luz · Loja Norte');
    expect(depois.detalhe).toContain('O último dia seguro para pagar era 30/12.');
  });

  it('sem o dia no papel, não inventa; e a conta que ainda não foi lançada pede a conferência antes', () => {
    const s = situacaoDoCorte(corte({ categoria: 'agua', aPartirDe: null, ultimoDia: null, naLista: false, vencimento: null, centavos: null }), em('2026-12-22'));
    expect(s.titulo).toBe('Aviso de corte da água · Loja Norte');
    expect(s.detalhe).toBe('Companhia de luz.\n\nO papel não diz o dia do corte. Confirme com a empresa e pague quanto antes.\n\nEsta conta ainda não foi lançada. Confira quem recebe em Financeiro › Contas a pagar antes de pagar.');
    expect(titulos(botoesDoAvisoDasContas(s as any, 'presidente'))).toEqual(['Ver a conta']);
  });

  it('o presidente e o gerente recebem; "Já paguei" é só do presidente', () => {
    const s = situacaoDoCorte(corte(), em('2026-12-22')) as any;
    expect(contaPodeIrA(s, 'gerente')).toBe(true);
    expect(titulos(botoesDoAvisoDasContas(s, 'presidente'))).toEqual(['Já paguei', 'Ver a conta']);
    expect(titulos(botoesDoAvisoDasContas(s, 'gerente'))).toEqual(['Ver a conta']);
  });
});

describe('a conta de todo mês que não chegou', () => {
  const conta = (o: Partial<ContaEsperada> = {}): ContaEsperada => ({ ...daLoja, loja: 'Loja Centro', id: MENSAL, nome: 'Luz', empresa: null, ate: 12, esperada: '2026-12-12', dias: 10, soPresidente: false, ...o }) as ContaEsperada;

  it('pergunta 3 dias depois do dia dela, e de novo a cada 6 dias', () => {
    const marco = (dia: string) => situacaoDaContaQueNaoChegou(conta(), em(dia))?.dados?.marco ?? null;
    expect([marco('2026-12-14'), marco('2026-12-15'), marco('2026-12-20'), marco('2026-12-21'), marco('2026-12-27')]).toEqual([null, 'volta:0', 'volta:0', 'volta:1', 'volta:2']);
    expect(perguntaDeNovo('2026-12-12', '2026-12-22')).toBe('2026-12-27');
    expect(perguntaDeNovo('2026-12-12', '2026-12-15')).toBe('2026-12-21');
    expect(perguntaDeNovo('2026-12-12', '2026-12-10')).toBe('2026-12-21');
  });

  it('o texto do protótipo, com o dia em que volta a perguntar, e as três respostas', () => {
    const s = situacaoDaContaQueNaoChegou(conta(), em('2026-12-22'))!;
    expect(s).toMatchObject({ tipo: 'conta_nao_chegou', chave: chaveDaEsperada({ id: MENSAL, esperada: '2026-12-12' }), titulo: 'A conta de luz da loja Centro ainda não chegou' });
    expect(s.detalhe).toBe('Ela costuma chegar até o dia 12. Hoje é 22/12, e ela não apareceu. Consegue ver no site da empresa, ou me mandar a foto quando ela chegar?\n\nSe ela não aparecer, pergunto de novo no domingo, 27/12.');
    expect(titulos(botoesDoAvisoDasContas(s as any, 'gerente'))).toEqual(['Mando a foto', 'Débito automático', 'Não vem mais']);
    expect([aContaDe('Gás'), aContaDe('Contador'), aContaDe('Internet da loja')]).toEqual(['A conta de gás', 'A conta "Contador"', 'A conta de internet']);
    // O aluguel que não chegou é assunto do presidente.
    expect(contaPodeIrA(situacaoDaContaQueNaoChegou(conta({ nome: 'Aluguel', soPresidente: true }), em('2026-12-22')) as any, 'gerente')).toBe(false);
  });
});

describe('o pagamento no extrato e o golpe', () => {
  it('achou no extrato: um toque dá a baixa, só do presidente', () => {
    const s = situacaoDoExtrato({ ...daLoja, id: CONTA, quem: 'Hortifruti da Serra', centavos: 138_900, linha: { id: LINHA, data: '2026-12-22', descricao: 'PAG BOLETO' } });
    expect(s.detalhe).toBe('PAG BOLETO, R$ 1.389,00, em 22/12. O valor bate com a conta. Dou a baixa?');
    expect(s.chave).toBe(`extrato:${CONTA}:${LINHA}`);
    expect(titulos(botoesDoAvisoDasContas(s as any, 'presidente'))).toEqual(['Dar a baixa', 'Não é este']);
    expect(botoesDoAvisoDasContas(s as any, 'gerente')).toEqual([]);
    expect(contaPodeIrA(s as any, 'gerente')).toBe(false);
  });

  it('o golpe volta de 5 em 5 dias, muda a pergunta depois do pedido e some quando o prazo acaba', () => {
    const g = (o: Partial<GolpeAberto> = {}): GolpeAberto => ({ tenantId: EMPRESA, unidadeId: LOJA, contaId: CONTA, quem: 'Boa Vista', pixEm: '2026-12-21', passo: 'contou', passoEm: '2026-12-22', comprovanteId: null, ...o });
    expect(DIAS_PARA_CONTESTAR).toBe(80);
    expect(prazoDoGolpe('2026-12-21')).toBe('2027-03-11');
    const no = (dia: string, o: Partial<GolpeAberto> = {}) => situacaoDoGolpe(g(o), em(dia));
    expect(no('2026-12-22')).toMatchObject({ titulo: 'Você já pediu a devolução do Pix de Boa Vista?', dados: { marco: 'contou:0', soPresidente: true } });
    expect(no('2026-12-22')!.detalhe).toContain('Quem pede a devolução é você, no aplicativo do seu banco, até 11/03/2027.');
    expect([no('2026-12-26')!.dados!.marco, no('2026-12-27')!.dados!.marco, no('2027-01-01')!.dados!.marco]).toEqual(['contou:0', 'contou:1', 'contou:2']);
    expect(titulos(botoesDoAvisoDasContas(no('2026-12-27') as any, 'presidente'))).toEqual(['Juntar as provas', 'Já pedi a devolução']);
    const pediu = no('2026-12-29', { passo: 'pediu', passoEm: '2026-12-24' })!;
    expect(pediu).toMatchObject({ titulo: 'O banco já respondeu sobre o Pix de Boa Vista?', dados: { marco: 'pediu:1' } });
    expect(titulos(botoesDoAvisoDasContas(pediu as any, 'presidente'))).toEqual(['Devolveram', 'Não devolveram']);
    expect(no('2027-03-11')).not.toBeNull();
    expect(no('2027-03-12')).toBeNull();
  });
});

describe('o que vale para todos', () => {
  it('cada tipo está na lista dos avisos, só aparece na tela com a conferência ligada, e os dois obrigatórios saem com os avisos em pausa', () => {
    for (const t of TIPOS_DAS_CONTAS) {
      expect(ehAvisoDasContas(t)).toBe(true);
      expect(TIPOS_DE_AVISO.some((x: any) => (x.tipo ?? x) === t)).toBe(true);
      expect(tiposNaTela(false).some((x: any) => (x.tipo ?? x) === t)).toBe(false);
      expect(tiposNaTela(true).some((x: any) => (x.tipo ?? x) === t)).toBe(true);
    }
    expect(ehAvisoDasContas('boleto_vencendo')).toBe(false);
    const obrigatorios = [...(AVISOS_OBRIGATORIOS as Iterable<any>)].map((x) => (typeof x === 'string' ? x : x.tipo));
    expect(TIPOS_DAS_CONTAS.filter((t) => obrigatorios.includes(t)).sort()).toEqual(['conta_aviso_de_corte', 'conta_fornecedor_mudou']);
  });

  it('com botões, a mensagem é cortada em 1.024 letras: a mais comprida de cada tipo cabe inteira', () => {
    const nome = 'Distribuidora de Alimentos e Bebidas Nossa Senhora da Conceição do Litoral Norte Ltda'.slice(0, 80);
    const loja = 'Loja do Shopping da Praia Grande do Litoral';
    const motivo = 'Quem recebe é outro CNPJ, num banco que este fornecedor nunca usou nos 14 boletos já pagos por aqui';
    const b = boletoDeTeste({ centavos: 999_999_999, vencimento: '2026-12-22' });
    const pix = `00020126580014br.gov.bcb.pix0136${'a'.repeat(36)}5204000053039865802BR5925${'N'.repeat(25)}6009SAO PAULO62070503***6304ABCD`;
    const lugar = { ...daLoja, loja };
    const compridos: Situacao[] = [
      situacaoDaContaVencendo({ ...lugar, id: CONTA, tituloId: TITULO, quem: nome, centavos: 999_999_999, vencimento: '2026-12-21', linhaDigitavel: b.linhaDigitavel, pix, documentoId: null, soPresidente: false }, em('2026-12-22'))!,
      situacaoDaContaSegurada({
        ...lugar, id: CONTA, versao: VERSAO, quem: nome, centavos: 999_999_999, vencimento: '2026-12-28', motivos: [motivo, motivo, motivo, motivo], fornecedor: nome, telefone: '(21) 00000-0000',
        mandou: { nome: null, perfil: null }, pediu: { nome: 'Maria Aparecida dos Santos Silva', em: '2026-12-22T12:00:00Z' },
      }),
      situacaoDoCorte({ ...lugar, id: CONTA, categoria: 'internet', quem: nome, centavos: 999_999_999, vencimento: '2026-12-07', avisoEm: '2026-12-17', aPartirDe: '2027-01-04', ultimoDia: '2026-12-20', naLista: false }, em('2026-12-22')),
      situacaoDaContaQueNaoChegou({ ...lugar, id: MENSAL, nome: nome, empresa: null, ate: 31, esperada: '2026-12-12', dias: 10, soPresidente: false } as any, em('2026-12-22'))!,
      situacaoDoExtrato({ ...lugar, id: CONTA, quem: nome, centavos: 999_999_999, linha: { id: LINHA, data: '2026-12-22', descricao: 'x'.repeat(200) } }),
      situacaoDoGolpe({ tenantId: EMPRESA, unidadeId: LOJA, contaId: CONTA, quem: nome, pixEm: '2026-12-21', passo: 'contou', passoEm: '2026-12-22', comprovanteId: null }, em('2026-12-22'))!,
    ];
    for (const s of compridos) {
      const inteiro = comOValor(tudoDe(s), s as any, true);
      expect([s.tipo, inteiro.length <= 1024]).toEqual([s.tipo, true]);
      expect(botoesDoAvisoDasContas(s as any, 'presidente').length).toBeLessThanOrEqual(3);
    }
  });
});
