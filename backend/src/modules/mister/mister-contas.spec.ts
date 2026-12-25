import { cnpjDeTeste } from '../contas-a-pagar/contas-pg.teste-spec';
import type { ContaDoPagamento } from '../contas-a-pagar/comprovante-da-conta';
import { FERRAMENTAS, FERRAMENTAS_QUE_NAO_SAO_CONSULTA, ferramentasDaConversa } from './mister-agente.regras';
import { BOTOES, PREFIXO_DAS_CONTAS } from './mister-avisos-contas';
import {
  apresentacaoDasContas, CABE_COM_BOTOES, DEFINICOES_DAS_CONTAS, ehDasContas, FEITO_NAS_CONTAS, FERRAMENTAS_DAS_CONTAS, MOTIVO_DE_LIBERAR, nomeDoPedido, podeNasContas, PROCEDIMENTO_DE_LANCAR,
  PROCEDIMENTO_DE_LIBERAR, PROCEDIMENTO_DA_BAIXA, respostaDoComprovante, respostaDoGolpe, resumoDaBaixa, resumoDeLancar, resumoDeLiberar, SIGA_NAS_CONTAS, textoDaCobranca, textoDaMudanca,
  textoDoLinkDasContas, textosDaOrigem, TEXTOS_DAS_CONTAS_NA_CONVERSA, TEXTOS_DO_GOLPE, type ComprovanteGuardado,
} from './mister-contas';
import { gerarProvasDoPix, nomeDasProvas, recebedorNoPdf, type ProvasDoPix } from './provas-do-pix';
import { temEncaminhada } from './mister-midia.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS CONTAS A PAGAR NA CONVERSA (fase C3) — só texto e regra (protótipo `mockups/regem-contas-a-pagar.html`, "No celular"). O que se prova:
// nada daqui oferece pagar nem contestar; sem o CNPJ para comparar, ninguém diz que o dinheiro foi para o lugar certo; a mensagem com
// botões cabe no WhatsApp; e sem botões a frase não promete o que só o toque faz. Tudo inventado.

const CONTA = '11111111-1111-4111-8111-111111111111';
const COMPROVANTE = '22222222-2222-4222-8222-222222222222';
const VERSAO = '1766700000000000.1766700000000000';
const HOJE = '2026-12-22';
const CNPJ = cnpjDeTeste(711);
const OUTRO = cnpjDeTeste(712);

const achada = (o: Partial<ContaDoPagamento['conta']> = {}, devia: ContaDoPagamento['devia'] = { cnpj: CNPJ, nome: 'Boa Vista' }): ContaDoPagamento => ({
  conta: { id: CONTA, versao: VERSAO, quem: 'Boa Vista Distribuidora', base: 'aberta', vencimento: '2026-12-21', ...o } as any,
  devia,
});
const comprovante = (o: Partial<ComprovanteGuardado> = {}): ComprovanteGuardado => ({
  id: COMPROVANTE, pix: true, data: '2026-12-21', valorCentavos: 125_000, recebedorNome: 'Boa Vista', recebedorDocumento: CNPJ, ...o,
});
const titulos = (r: { botoes?: { titulo: string }[] }) => (r.botoes ?? []).map((b) => b.titulo);

describe('o comprovante que a pessoa mandou', () => {
  it('foi para o CNPJ do cadastro: oferece a baixa com o PIN, com ele como prova', () => {
    const r = respostaDoComprovante([achada()], comprovante(), HOJE);
    expect(r.texto).toBe('Comprovante de R$ 1.250,00, de 21/12: é o valor da conta de Boa Vista Distribuidora. Quem recebeu é Boa Vista: o CNPJ confere.\n\nDou a baixa com o seu PIN?');
    expect(r.botoes).toEqual([BOTOES.baixaComPin(CONTA, COMPROVANTE), BOTOES.verAConta(CONTA)]);
    // Pela conexão por QR Code não há botão: aponta a tela.
    const semBotoes = respostaDoComprovante([achada()], comprovante(), HOJE, false);
    expect(semBotoes).toEqual({ texto: expect.stringMatching(/Dê a baixa em Financeiro › Contas a pagar, com o seu PIN\.$/) });
  });

  it('sem o CNPJ, ninguém diz que confere: nem com o nome igual', () => {
    const r = respostaDoComprovante([achada()], comprovante({ recebedorDocumento: null }), HOJE);
    expect(r.texto).toContain('Quem recebeu, pelo comprovante, foi "Boa Vista". Não tenho um CNPJ para comparar: confira se foi mesmo para Boa Vista.');
    expect(respostaDoComprovante([achada({}, { cnpj: null, nome: 'Boa Vista' })], comprovante(), HOJE).texto).toContain('Não tenho um CNPJ para comparar');
  });

  it('foi para outro CNPJ: pode ser golpe, com o prazo do banco, e nada é dado como pago', () => {
    const r = respostaDoComprovante([achada()], comprovante({ recebedorNome: 'Fulano', recebedorDocumento: OUTRO }), HOJE);
    expect(r.texto).toBe(
      '⚠️ É o valor da conta de Boa Vista, mas o Pix de 21/12 foi para outro CNPJ. Se era para pagar essa conta, pode ser golpe.\n\n' +
        '1. Peça a devolução no aplicativo do seu banco, hoje. O prazo é até 11/03/2027, 80 dias depois do Pix, e quanto antes, maior a chance.\n' +
        '2. Eu junto as provas num PDF: a cobrança, o comprovante e o que ficou anotado aqui.\n\n' +
        'Quem pede a devolução é você, no banco. Eu não contesto pela loja. Não dei baixa: a conta continua por pagar.',
    );
    expect(titulos(r)).toEqual(['Juntar as provas', 'Já pedi a devolução']);
  });

  it('a segurada, a que falta lançar e a já paga: cada uma diz o que falta, e nenhuma vira baixa', () => {
    const da = (base: string) => respostaDoComprovante([achada({ base } as any)], comprovante(), HOJE);
    expect(da('segurada').texto).toContain('está segurada por suspeita');
    expect(titulos(da('segurada'))).toEqual(['Ver a conta']);
    expect(da('conferir').texto).toContain('Lance antes, com o seu PIN.');
    expect(titulos(da('conferir'))).toEqual(['Lançar', 'Ver a conta']);
    expect(da('paga')).toEqual({ texto: 'A conta de Boa Vista Distribuidora, de R$ 1.250,00, já está paga. Não mudei nada.' });
    // Paga para o CNPJ errado: o alarme vale mais do que "já está paga".
    expect(respostaDoComprovante([achada({ base: 'paga' } as any)], comprovante({ recebedorDocumento: OUTRO }), HOJE).texto).toContain('No Regem esta conta está como paga: se o dinheiro não chegou, desfaça a baixa');
  });

  it('a conta de todo mês tem sempre o mesmo valor: vale a que falta pagar; duas por pagar, quem escolhe é a pessoa', () => {
    const paga = achada({ id: 'x', base: 'paga' } as any);
    expect(respostaDoComprovante([paga, achada()], comprovante(), HOJE).texto).toContain('Dou a baixa com o seu PIN?');
    const duas = respostaDoComprovante([achada(), achada({ vencimento: null })], comprovante(), HOJE);
    expect(duas.botoes).toBeUndefined();
    expect(duas.texto).toBe('Achei 2 contas de R$ 1.250,00 por pagar:\n• Boa Vista Distribuidora, vence em 21/12\n• Boa Vista Distribuidora, sem vencimento\n\nAbra a que você pagou em Financeiro › Contas a pagar e dê a baixa por lá, com o seu PIN.');
    // A que o CNPJ confirma vence a que só tem o mesmo valor.
    expect(respostaDoComprovante([achada({ id: 'y', quem: 'Outra' } as any, { cnpj: OUTRO, nome: 'Outra' }), achada()], comprovante(), HOJE).texto).toContain('Quem recebeu é Boa Vista: o CNPJ confere.');
  });

  it('sem o valor, ou sem nenhuma conta dele, pede o que falta', () => {
    expect(respostaDoComprovante([], comprovante({ valorCentavos: null }), HOJE).texto).toBe(TEXTOS_DAS_CONTAS_NA_CONVERSA.semValorNoComprovante);
    expect(respostaDoComprovante([], comprovante(), HOJE).texto).toContain('Não achei nenhuma conta de R$ 1.250,00 por aqui.');
  });
});

describe('o golpe na cobrança', () => {
  const golpe = (o: Partial<Parameters<typeof respostaDoGolpe>[0]> = {}) =>
    respostaDoGolpe({ conta: { id: CONTA, quem: 'Boa Vista', base: 'aberta' }, devia: { cnpj: CNPJ, nome: 'Boa Vista' }, comprovante: comprovante({ recebedorDocumento: OUTRO }), hoje: HOJE, disseQueNaoRecebeu: true, comBotoes: true, ...o });

  it('a pessoa contou que o fornecedor não recebeu (protótipo): para quem foi, os dois passos e quem pede', () => {
    const { texto } = golpe();
    expect(texto).toMatch(/^Pelo comprovante que você mandou, o Pix de 21\/12 foi para outro CNPJ\. O que tenho no cadastro é o de Boa Vista\. Pode ser golpe\./);
    expect(texto).toContain('Quem pede a devolução é você, no banco. Eu não contesto pela loja.');
    expect(golpe({ comprovante: comprovante({ recebedorDocumento: '***.456.789-**' }) }).texto).toContain('foi para uma pessoa, e não para uma empresa');
  });

  it('o prazo: sem a data no comprovante, a regra; passado o dia, não se promete nada', () => {
    expect(golpe({ comprovante: comprovante({ data: null, recebedorDocumento: OUTRO }) }).texto).toContain('O prazo é de 80 dias contados do Pix');
    expect(golpe({ hoje: '2027-03-11' }).texto).toContain('O prazo é até 11/03/2027');
    expect(golpe({ hoje: '2027-03-12' }).texto).toContain('O prazo de 80 dias acabou em 11/03/2027: pergunte ao banco o que ainda dá para fazer.');
  });

  it('só o Pix tem a devolução do Banco Central: no boleto e na transferência, é falar com o banco', () => {
    const r = golpe({ comprovante: comprovante({ pix: false, recebedorDocumento: OUTRO }) });
    expect(r.texto).not.toMatch(/80 dias|devolução/);
    expect(r.texto).toContain('Fale com o seu banco hoje e ligue para Boa Vista no número do seu cadastro.');
    expect(titulos(r)).toEqual(['Ver a conta']);
  });

  it('sem botões, quem junta as provas é a pessoa: o PDF só sai pelo toque', () => {
    const r = golpe({ comBotoes: false });
    expect(r.botoes).toBeUndefined();
    expect(r.texto).toContain('2. Junte as provas: a cobrança, o comprovante e a conversa com Boa Vista.');
    expect(r.texto).not.toContain('Eu junto');
  });
});

describe('a página do PIN', () => {
  const c = { quem: 'Ecad', vencimento: '2026-12-28', loja: 'Centro' };
  const lancar = resumoDeLancar(c, { centavos: 25_111, categoria: 'taxa', foraDoCadastro: true });

  it('mostra o mesmo que a mensagem disse, com o valor em destaque, e diz que nada é pago', () => {
    expect(textoDoLinkDasContas(lancar, '14:30')).toMatch(/^Vou fazer:\nLançar a conta de Ecad\.\n• R\$ 251,11\n• Vence segunda, 28\/12\n• Loja Centro\n[\s\S]+\n\nConfirme no Regem com o seu PIN de aprovação\. O pedido vale até 14:30\.$/);
    const pagina = apresentacaoDasContas(PROCEDIMENTO_DE_LANCAR, { resumo: lancar, valorCentavos: 25_111 });
    expect(pagina).toMatchObject({ titulo: 'Lançar a conta de Ecad?', valor: 251.11, botao: 'Lançar', detalhe: expect.stringContaining('Nada é pago.') });
    expect(pagina.itens).toEqual(expect.arrayContaining(['Vence segunda, 28/12', 'Loja Centro', 'Quem recebe não está nos seus fornecedores']));
    expect(pagina.itens).not.toContain('R$ 251,11');
    for (const p of [PROCEDIMENTO_DE_LIBERAR, PROCEDIMENTO_DA_BAIXA]) expect(apresentacaoDasContas(p, {}).detalhe).toMatch(/Nada é pago/);
    expect(nomeDoPedido({ resumo: lancar })).toBe('lançar a conta de Ecad');
    expect(nomeDoPedido(null)).toBe('uma conta a pagar');
  });

  it('quem não vê valores não recebe o valor em lugar nenhum', () => {
    const semValor = resumoDeLancar(c, { centavos: null, categoria: 'luz', foraDoCadastro: false });
    expect(semValor).not.toContain('R$');
    expect(apresentacaoDasContas(PROCEDIMENTO_DE_LANCAR, { resumo: semValor, valorCentavos: null })).toMatchObject({ valor: null });
  });

  it('liberar mostra por que estava segurada e o que fica anotado; o "sim" vale só para esta conta', () => {
    const t = resumoDeLiberar(c, { centavos: 25_111, motivos: ['Quem recebe é outro CNPJ', 'O banco nunca foi usado'], motivo: MOTIVO_DE_LIBERAR.fornecedor });
    expect(t).toContain('• Estava segurada por: Quem recebe é outro CNPJ; O banco nunca foi usado');
    expect(t).toContain(`• O que fica anotado: ${MOTIVO_DE_LIBERAR.fornecedor}`);
    expect(MOTIVO_DE_LIBERAR.fornecedor.length).toBeGreaterThanOrEqual(10);
    expect(apresentacaoDasContas(PROCEDIMENTO_DE_LIBERAR, { resumo: t }).detalhe).toContain('vale só para esta conta');
    expect(resumoDaBaixa(c, { centavos: 25_111, pagoEm: '2026-12-22', comComprovante: true })).toBe('Dar baixa na conta de Ecad.\n• R$ 251,11\n• Paga em terça, 22/12\n• Loja Centro\n• Com a foto do comprovante');
  });

  it('o "feito" diz como a conta ficou, e o Ecad ganha o lembrete do protótipo', () => {
    expect(FEITO_NAS_CONTAS.lancou('Ecad', false, 'Nunca recebe em dinheiro.')).toBe('A conta de Ecad está nas contas a pagar. Lembre: Ecad nunca recebe em dinheiro.');
    expect(FEITO_NAS_CONTAS.lancou('Boa Vista', true, null)).toBe('A conta de Boa Vista ficou na que o recebimento já tinha criado.');
    expect(FEITO_NAS_CONTAS.liberou('Boa Vista', true)).toContain('O cadastro dele continua como estava');
    expect(FEITO_NAS_CONTAS.continuaSegurada(['Quem recebe é outro CNPJ'])).toBe('a conta deixou de conferir e ficou segurada: Quem recebe é outro CNPJ. Nada foi lançado.');
    // A que a pessoa ditou também pode não passar na conferência: diz onde ela ficou e quem libera.
    expect(FEITO_NAS_CONTAS.ficouSegurada(['O valor é o dobro da média'])).toBe('a conta ficou segurada por suspeita: O valor é o dobro da média. Nada foi lançado: ela está em Financeiro › Contas a pagar, e quem libera é o presidente.');
    expect(FEITO_NAS_CONTAS.ficouSegurada([])).toMatch(/^a conta ficou segurada por suspeita\. Nada foi lançado/);
  });
});

describe('quem mexe nas contas pela conversa', () => {
  it('o presidente e o gerente com o financeiro no perfil, sempre com alguma loja', () => {
    const e = (o: any) => podeNasContas({ semLoja: false, nivel: 'gerente', permissoes: { financeiro: true }, ...o });
    expect(e({})).toBe(true);
    expect(e({ nivel: 'presidente', permissoes: null })).toBe(true);
    for (const nao of [{ permissoes: { financeiro: false } }, { permissoes: null }, { semLoja: true }, { nivel: 'presidente', semLoja: true }]) expect([nao, e(nao)]).toEqual([nao, false]);
  });

  it('a conta ditada numa empresa com mais de uma loja: a IA pergunta de qual é, e nunca escolhe', () => {
    expect(TEXTOS_DAS_CONTAS_NA_CONVERSA.qualLoja(['Centro', 'Praia'])).toBe('Cada conta é de uma loja, e a empresa tem mais de uma: pergunte de qual é (Centro, Praia) e chame de novo com a loja.');
  });
});

describe('as ferramentas da IA', () => {
  const antes = process.env.CONTAS_CONFERIDAS;
  const edge = process.env.EDGE_MODE;
  afterEach(() => {
    if (antes === undefined) delete process.env.CONTAS_CONFERIDAS;
    else process.env.CONTAS_CONFERIDAS = antes;
    if (edge === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edge;
  });

  it('só existem com a conferência ligada, na nuvem, e não são consulta', () => {
    const nomes = () => ferramentasDaConversa().map((f) => f.name as string).filter((n) => (FERRAMENTAS_DAS_CONTAS as readonly string[]).includes(n));
    delete process.env.EDGE_MODE;
    delete process.env.CONTAS_CONFERIDAS;
    expect(nomes()).toEqual([]);
    process.env.CONTAS_CONFERIDAS = '1';
    expect(nomes().sort()).toEqual([...FERRAMENTAS_DAS_CONTAS].sort());
    process.env.EDGE_MODE = 'true';
    expect(nomes()).toEqual([]);
    for (const n of FERRAMENTAS_DAS_CONTAS) {
      expect(FERRAMENTAS.filter((f) => f.name === n)).toHaveLength(1);
      expect([...FERRAMENTAS_QUE_NAO_SAO_CONSULTA]).toContain(n);
    }
  });

  it('nenhuma paga nem recebe um número de conta: o que se manda é um nome, um valor e um dia', () => {
    for (const f of DEFINICOES_DAS_CONTAS) {
      const s = f.input_schema as any;
      expect(s.additionalProperties).toBe(false);
      expect(Object.keys(s.properties).join(' ')).not.toMatch(/linha|codigo|pix|chave|banco|agencia|conta_nova|numero/i);
      expect(f.description).not.toMatch(/\b(transfira|paga a conta)\b|(?<!")\bpague\b/i);
    }
    expect(Object.values(SIGA_NAS_CONTAS).join(' ')).toMatch(/não diga para pagar/);
    expect(ehDasContas('pagar_conta')).toBe(false);
  });

  it('o texto da cobrança: a mensagem de agora; sem nenhum sinal nela, a mais nova que trouxe um', () => {
    const agora = 'isso é verdade?';
    const cobranca = 'VIGILÂNCIA SANITÁRIA: taxa vencida. Pague hoje R$ 1.250,00 pelo Pix abaixo.';
    const nunca = () => false;
    expect(textoDaCobranca([agora, 'oi', cobranca, 'pague R$ 1.250,00 ontem'], 'R$ 1.250,00', nunca)).toBe(cobranca);
    expect(textoDaCobranca([`${cobranca} ok?`, cobranca], '1.250,00', nunca)).toBe(`${cobranca} ok?`);
    expect(textoDaCobranca([agora, 'oi'], '1.250,00', nunca)).toBe(agora);
    expect(textoDaCobranca([agora, 'encaminhou isto'], '', (t) => t.includes('encaminhou'))).toBe('encaminhou isto');
    expect(textoDaCobranca([], '1.250,00', temEncaminhada)).toBe('');
    for (const v of [null, undefined, {}, { textos: 'x' }, { textos: [1, null] }]) expect(textosDaOrigem(v)).toEqual([]);
    expect(textosDaOrigem({ textos: ['a', 2, 'b'] })).toEqual(['a', 'b']);
  });
});

describe('o que serve a todas', () => {
  it('os botões cabem no WhatsApp e voltam com o que o toque precisa', () => {
    const b = [
      BOTOES.verAConta(CONTA), BOTOES.jaPaguei(CONTA), BOTOES.baixaComPin(CONTA, COMPROVANTE), BOTOES.baixaComPin(CONTA), BOTOES.desfazerJaPaguei(CONTA), BOTOES.liguei(CONTA, VERSAO, true),
      BOTOES.liguei(CONTA, VERSAO, false), BOTOES.naoEDele(CONTA, VERSAO, true), BOTOES.naoEDele(CONTA, VERSAO, false), BOTOES.lancar(CONTA, VERSAO), BOTOES.agoraNao(CONTA), BOTOES.darABaixa(CONTA, COMPROVANTE),
      BOTOES.naoEEste(CONTA, COMPROVANTE), BOTOES.mandoAFoto(CONTA), BOTOES.debito(CONTA, '2026-12-12'), BOTOES.naoVemMais(CONTA), BOTOES.juntarAsProvas(CONTA, COMPROVANTE), BOTOES.jaPediADevolucao(CONTA, COMPROVANTE),
      BOTOES.devolveram(CONTA), BOTOES.naoDevolveram(CONTA), BOTOES.podeAvisar(CONTA), BOTOES.podeAvisarDoFornecedor(CONTA), BOTOES.deixa(CONTA), BOTOES.oQueDizQuemCobra(CONTA),
    ];
    // Uma ação por botão: a mesma só repete quando muda o rótulo ou o que vai junto.
    expect(b).toHaveLength(Object.keys(BOTOES).length + 3);
    for (const { id, titulo } of b) {
      expect([titulo, titulo.length <= 20]).toEqual([titulo, true]);
      expect(id.length).toBeLessThanOrEqual(200);
      expect(id.startsWith(PREFIXO_DAS_CONTAS)).toBe(true);
      expect(id).toMatch(/^cta:[a-z]+:[0-9a-f-]{36}(:[0-9a-f.:-]+)?$/);
      // Nenhum toque paga, transfere ou libera sozinho.
      expect(titulo).not.toMatch(/^(pagar|transferir|liberar|contestar)/i);
    }
  });

  it('nenhuma frase promete pagar, contestar ou guardar o número novo', () => {
    const doGolpe = Object.values(TEXTOS_DO_GOLPE).map((v) => (typeof v === 'function' ? (v as any)('Boa Vista', 'Boa Vista') : v));
    const tudo = [...Object.values(TEXTOS_DAS_CONTAS_NA_CONVERSA), ...doGolpe].join('\n');
    expect(tudo).not.toMatch(/\bvou (pagar|contestar|pedir a devolução)|\bpaguei por|\beu peço a devolução/i);
    for (const t of [...Object.values(TEXTOS_DAS_CONTAS_NA_CONVERSA), ...doGolpe]) expect(String(t).length).toBeLessThanOrEqual(CABE_COM_BOTOES);
    for (const [presidente, avisa] of [[true, false], [false, true], [false, false]] as const) {
      const t = textoDaMudanca(presidente, avisa);
      expect(t).toMatch(/^Não mudo a conta de fornecedor pela conversa, e não guardo o número que veio aqui\./);
      expect(t.includes('Aviso a ele?')).toBe(avisa);
    }
  });

  it('o caso mais longo ainda cabe com os botões', () => {
    const nome = 'Distribuidora de Alimentos e Bebidas Nossa Senhora da Conceição do Litoral Ltda'.slice(0, 80);
    const r = respostaDoGolpe({ conta: { id: CONTA, quem: nome, base: 'paga' }, devia: { cnpj: CNPJ, nome }, comprovante: comprovante({ recebedorDocumento: OUTRO }), hoje: HOJE, disseQueNaoRecebeu: true, comBotoes: true });
    expect(r.texto.length).toBeLessThanOrEqual(CABE_COM_BOTOES);
    expect(respostaDoComprovante([achada({ quem: nome }, { cnpj: null, nome })], comprovante({ recebedorNome: nome, recebedorDocumento: null }), HOJE).texto.length).toBeLessThanOrEqual(CABE_COM_BOTOES);
  });
});

describe('as provas do Pix num PDF', () => {
  const base: ProvasDoPix = {
    empresa: 'Burger da Praça', em: '2026-12-22T14:10:00Z',
    conta: { quem: 'Boa Vista Carnes', valorCentavos: 125_000, vencimento: '2026-12-21', situacao: 'Por pagar', deOndeVeio: 'Foto mandada pelo Mister' },
    devia: { nome: 'Boa Vista Carnes', cnpj: CNPJ },
    cobranca: [{ oQue: 'CNPJ', chegou: OUTRO, noRegem: CNPJ, resultado: 'Diferente' }],
    comprovante: comprovante({ recebedorDocumento: OUTRO }),
    oQueAconteceu: Array.from({ length: 45 }, (_, i) => ({ quando: `21/12 às 09:${String(i).padStart(2, '0')}`, texto: 'Chegou pela foto.', quem: 'Paulo' })),
    fotos: [],
  };
  const paginas = (pdf: Buffer) => (pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length;

  it('sai inteiro, com cada foto numa página, e também sem o comprovante', async () => {
    const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const semFotos = await gerarProvasDoPix(base);
    expect(semFotos.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(semFotos.toString('latin1')).toContain('%%EOF');
    const comFotos = await gerarProvasDoPix({ ...base, fotos: [{ titulo: 'A cobrança', imagem: PIXEL }, { titulo: 'O comprovante', imagem: PIXEL }] });
    expect(paginas(comFotos)).toBe(paginas(semFotos) + 2);
    const vazio = await gerarProvasDoPix({ ...base, comprovante: null, conta: { ...base.conta, valorCentavos: null, vencimento: null }, devia: { nome: null, cnpj: null }, cobranca: [], oQueAconteceu: [] });
    expect(paginas(vazio)).toBe(1);
  });

  it('o nome do arquivo e quem recebeu: o CPF nunca inteiro', () => {
    expect(nomeDasProvas({ quem: 'Boa Vista Carnes', pixEm: '2026-12-21' })).toBe('provas-do-pix-2026-12-21-boa-vista-carnes.pdf');
    expect(nomeDasProvas({ quem: '???', pixEm: null })).toBe('provas-do-pix.pdf');
    expect(recebedorNoPdf({ recebedorNome: 'Fulano', recebedorDocumento: '***.456.789-**' })).toBe('Fulano · CPF ***.456.789-**');
    expect(recebedorNoPdf({ recebedorNome: null, recebedorDocumento: null })).toBe('o comprovante não diz');
  });
});
