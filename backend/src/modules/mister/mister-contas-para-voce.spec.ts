import { avisoJaNoPedido, cartaoDaConta, contasNoPedido, lerContasNaEspera, semOutroCartao, type ContaNaEspera } from './mister-contas-para-voce';
import { PROCEDIMENTO_DA_BAIXA, PROCEDIMENTO_DE_LANCAR, PROCEDIMENTO_DE_LIBERAR } from './mister-contas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS CONTAS EM "PARA VOCÊ" (fase C3) — o cartão e a regra "uma conta, um cartão", sem banco. A consulta (quem vê o quê) é provada com o
// Postgres, em `contas-a-pagar/contas-na-conversa-pg.spec.ts`. Tudo inventado.

const LOJA = '44444444-4444-4444-8444-444444444444';
const CONTA = '11111111-1111-4111-8111-111111111111';
const OUTRA = '22222222-2222-4222-8222-222222222222';
const TITULO = '55555555-5555-4555-8555-555555555555';
const VERSAO = '1766700000000000.0';
/** Ao meio-dia da loja (São Paulo). */
const HOJE = new Date('2026-12-22T15:00:00Z');
const PRESIDENTE = { nivel: 'presidente', verValores: true } as const;
const GERENTE = { nivel: 'gerente', verValores: false } as const;

const conta = (o: Partial<ContaNaEspera> = {}): ContaNaEspera => ({
  id: CONTA, versao: VERSAO, situacao: 'conferir', tituloId: null, lojaId: LOJA, fuso: null, quem: 'Hortifruti da Serra', categoria: 'fornecedor', centavos: 138_900, vencimento: '2026-12-28',
  porque: 'pede_pin', motivos: [], fornecedor: 'Hortifruti da Serra', telefone: '(21) 0000-0000', desde: '2026-12-22T12:00:00Z', ...o,
});
const segurada = (o: Partial<ContaNaEspera> = {}): ContaNaEspera =>
  conta({
    situacao: 'segurada', porque: null,
    motivos: [
      { tipo: 'cnpj_diferente', recebe: '12.345.678/0001-95', recebeNome: null, pessoaFisica: false, de: 'Hortifruti da Serra', semPin: false },
      { tipo: 'valor_acima', de: 'Hortifruti da Serra', valorCentavos: 138_900, mediaCentavos: 40_000, contas: 6 },
    ],
    ...o,
  });
const titulos = (c: { botoes: { titulo: string }[] }) => c.botoes.map((b) => b.titulo);

describe('o cartão de uma conta', () => {
  it('a segurada: o porquê, por onde confirmar e os botões da conversa, que valem só para ela', () => {
    const c = cartaoDaConta(segurada(), PRESIDENTE as any, HOJE);
    expect(c).toMatchObject({
      id: `conta:${CONTA}`, fonte: 'conta', situacao: 'espera', area: 'Financeiro', tipo: 'conta_segurada', titulo: 'Conta segurada: Hortifruti da Serra', unidadeId: LOJA, obrigatorio: false, ate: '2026-12-28',
      semResposta: 'a conta continua segurada, fora das contas a pagar', podeAgoraNao: false, podeCalar: false, podeCiente: false,
    });
    expect(c.porque).toContain('R$ 1.389,00 · vence em 28/12');
    expect(c.porque).toContain('• Quem recebe é outro CNPJ: 12.345.678/0001-95');
    expect(c.porque).toContain('ligue para Hortifruti da Serra no (21) 0000-0000, o número do seu cadastro');
    expect(c.porque).toMatch(/Liberar pede o seu PIN, e vale só para esta conta\.$/);
    expect(titulos(c)).toEqual(['Liguei: é dele', 'Não é dele', 'Ver a conta']);
    // O toque leva a conta e a versão que o cartão mostrou, e nenhum botão faz na hora o que pede o PIN sem dizer.
    expect(c.botoes[0]).toEqual({ id: `cta:liguei:${CONTA}:${VERSAO}`, titulo: 'Liguei: é dele', nivel: 'toque' });
  });

  it('a que falta conferir: o porquê sem repetir o PIN, e "Lançar" abre o pedido dele', () => {
    const c = cartaoDaConta(conta(), PRESIDENTE as any, HOJE);
    expect(c).toMatchObject({ tipo: 'conta_conferir', titulo: 'Conta para conferir: Hortifruti da Serra', semResposta: 'a conta continua fora das contas a pagar' });
    expect(c.porque).toBe('R$ 1.389,00 · vence em 28/12\n\nQuem recebe confere com o cadastro.\n\nLançar pede o seu PIN de aprovação.');
    expect(titulos(c)).toEqual(['Lançar', 'Ver a conta']);
    // A que veio do computador da loja já está nas contas: não se diz que está fora.
    expect(cartaoDaConta(conta({ tituloId: TITULO, porque: 'sem_pin' }), PRESIDENTE as any, HOJE).semResposta).toBe('a conta continua a conferir');
  });

  it('quem não vê valores não lê o valor em lugar nenhum', () => {
    const c = cartaoDaConta(conta(), GERENTE as any, HOJE);
    expect(JSON.stringify(c)).not.toContain('R$');
    expect(c.porque).toMatch(/^vence em 28\/12\n/);
    expect(titulos(c)).toEqual(['Lançar', 'Ver a conta']);
    // Nem o motivo da segurada, que compara com a média.
    expect(cartaoDaConta(segurada(), { nivel: 'presidente', verValores: false } as any, HOJE).porque).not.toContain('R$');
  });

  it('sem o valor lido, diz isso e não oferece lançar nem liberar', () => {
    for (const centavos of [null, 0]) {
      const c = cartaoDaConta(conta({ centavos, vencimento: null }), PRESIDENTE as any, HOJE);
      expect(titulos(c)).toEqual(['Ver a conta']);
      expect(c.porque).toMatch(/Não li o valor desta conta: ele está no papel\.$/);
      expect(c.porque).not.toMatch(/PIN|R\$/);
      expect(c.ate).toBeNull();
      const s = cartaoDaConta(segurada({ centavos }), PRESIDENTE as any, HOJE);
      expect(titulos(s)).toEqual(['Não é dele', 'Ver a conta']);
      expect(s.porque).not.toContain('Liberar pede');
    }
    // O gerente ouve o mesmo, e não que a conta é dele para lançar.
    expect(titulos(cartaoDaConta(conta({ centavos: null }), GERENTE as any, HOJE))).toEqual(['Ver a conta']);
  });

  it('o dia é o da loja: a que venceu ontem lá diz "venceu"', () => {
    // 01h30 de 29/12 em UTC ainda é 28/12 em São Paulo.
    expect(cartaoDaConta(conta(), PRESIDENTE as any, new Date('2026-12-29T01:30:00Z')).porque).toContain('vence em 28/12');
    expect(cartaoDaConta(conta(), PRESIDENTE as any, new Date('2026-12-29T03:30:00Z')).porque).toContain('venceu em 28/12');
  });
});

describe('uma conta, um cartão', () => {
  const pedido = (procedimento: string, parametros: any) => ({ procedimento, parametros });

  it('o pedido do PIN à espera vale pela conta, venha do botão ou do que a pessoa ditou', () => {
    const noPedido = contasNoPedido([
      pedido(PROCEDIMENTO_DE_LANCAR, { contaId: CONTA, tituloId: null }), pedido(PROCEDIMENTO_DE_LIBERAR, { contaId: OUTRA }), pedido(PROCEDIMENTO_DA_BAIXA, { tituloId: TITULO }),
      pedido('pagar_conta', { tituloId: 'ditada' }), pedido('mudar_preco', { contaId: 'nao-e-conta' }), pedido('pagar_conta', undefined),
    ]);
    expect([...noPedido].sort()).toEqual([CONTA, OUTRA, TITULO, 'ditada'].sort());
    const contas = [conta(), conta({ id: 'livre' }), conta({ id: 'pelo-titulo', tituloId: TITULO })];
    expect(semOutroCartao(contas, noPedido, new Set()).map((c) => c.id)).toEqual(['livre']);
  });

  it('o aviso da segurada aberto é o cartão dela; o de outra conta não a esconde', () => {
    const contas = [segurada(), segurada({ id: OUTRA }), conta({ id: 'a-conferir' })];
    expect(semOutroCartao(contas, new Set(), new Set([CONTA, 'a-conferir'])).map((c) => c.id)).toEqual([OUTRA, 'a-conferir']);
  });

  it('com o pedido de pé, o aviso da mesma conta sai; o obrigatório, nunca', () => {
    const noPedido = new Set([CONTA, TITULO]);
    const aviso = (tipo: string, dados: any) => avisoJaNoPedido({ tipo, dados }, noPedido);
    expect(aviso('conta_segurada', { contaId: CONTA })).toBe(true);
    expect(aviso('boleto_vencendo', { contaId: 'x', tituloId: TITULO })).toBe(true);
    expect(aviso('conta_segurada', { contaId: OUTRA })).toBe(false);
    expect(aviso('conta_aviso_de_corte', { contaId: CONTA })).toBe(false);
    // O boleto de sempre e os avisos que não são de conta ficam como estavam.
    expect(aviso('boleto_vencendo', { tituloId: TITULO })).toBe(false);
    expect(aviso('validade_pendente', { contaId: CONTA })).toBe(false);
  });
});

describe('com a conferência desligada', () => {
  const antes = process.env.CONTAS_CONFERIDAS;
  afterEach(() => { if (antes === undefined) delete process.env.CONTAS_CONFERIDAS; else process.env.CONTAS_CONFERIDAS = antes; });

  it('nem lê o banco: "Para você" fica como hoje; e quem não mexe nas contas também não as recebe', async () => {
    const execute = jest.fn();
    const e = { tenantId: 't', nivel: 'presidente', presa: null, lojas: [{ id: LOJA, nome: 'Centro' }], semLoja: false, permissoes: null, verValores: true } as any;
    delete process.env.CONTAS_CONFERIDAS;
    expect(await lerContasNaEspera({ execute } as any, e)).toEqual([]);
    process.env.CONTAS_CONFERIDAS = '1';
    expect(await lerContasNaEspera({ execute } as any, { ...e, nivel: 'gerente', permissoes: { financeiro: false } })).toEqual([]);
    expect(await lerContasNaEspera({ execute } as any, { ...e, semLoja: true })).toEqual([]);
    expect(execute).not.toHaveBeenCalled();
  });
});
