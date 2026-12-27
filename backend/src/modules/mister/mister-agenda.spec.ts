import { fraseDoLancamento } from '../agenda-obrigacoes/agenda-na-conversa';
import { guiaNaTela } from '../agenda-obrigacoes/agenda-na-tela';
import { pixDeCobranca } from '../agenda-obrigacoes/agenda-pg.teste-spec';
import { paginasDemais, SEM_LEITURA } from '../agenda-obrigacoes/leitura-da-guia';
import { da, guia, montar } from '../agenda-obrigacoes/montagem.teste-spec';
import type { PerguntaPronta } from '../agenda-obrigacoes/pergunta-ao-contador.service';
import { contaDeConsumo } from '../contas-a-pagar/contas-pg.teste-spec';
import {
  daMarca, ehDaAgenda, lerToque, notaDaGuia, pareceGuia, respostaDaGuia, respostaDoDecimo, resumoDeLancarAGuia, textoDoCaixa, TEXTOS_DA_AGENDA_NA_CONVERSA as T, TEXTOS_DA_PERGUNTA as P, VISTO_DA_GUIA,
  type CaixaNaConversa, type DecimoNaConversa,
} from './mister-agenda';
import { BOTOES_DA_AGENDA as B, daEmpresa, marcaDaEmpresa } from './mister-avisos-agenda';

// A agenda de impostos na conversa, sem banco: o que o botão carrega, o que é uma guia e as frases. "Hoje" é 16/12/2026, uma quarta, com o
// DAS de novembro para segunda (21/12) e o FGTS para sexta (18/12).

type Montagem = NonNullable<Parameters<typeof montar>[1]>;
const HOJE = '2026-12-16';
const GUIA_ID = '9f1c2d3e-0000-4000-8000-000000000001';
/** A resposta à guia que chegou naquela obrigação. */
function resposta(o: Parameters<typeof montar>[0], g: ReturnType<typeof guia>, q: { comBotoes?: boolean; podePerguntar?: boolean; hoje?: string; l?: Montagem['l'] } = {}) {
  const obrigacao = montar(o, { hoje: q.hoje ?? HOJE, guias: [g], ...(q.l ? { l: q.l } : {}) });
  return respostaDaGuia(obrigacao, guiaNaTela(obrigacao.guias[0], null), { comBotoes: q.comBotoes ?? true, podePerguntar: q.podePerguntar ?? true });
}
const DAS = da('das', '2026-11');
const FGTS = da('fgts', '2026-11');
const doFgts = (pix: boolean) => guia({ linhaDigitavel: undefined, vencimento: '2026-12-18', valorCentavos: 493_280, ...(pix ? { pixCopiaECola: pixDeCobranca('pix.exemplo.gov.br/v2/abc', 493_280) } : {}) }, { id: GUIA_ID });

describe('o botão da agenda', () => {
  it('cada um volta como saiu: a ação, o que ele leva e de qual empresa é', () => {
    const tenant = '0A1B2C3D-0000-4000-8000-000000000000';
    const lidos = daEmpresa(tenant, [
      B.pergunta('das.2026-11.empresa'), B.podeMandar('das.2026-11.empresa', 'abc123'), B.verAsPerguntas('janela_ibs_cbs.2027.empresa'), B.euCuido('das.2026-11.empresa'),
      B.comigo('das.2026-11.empresa'), B.lancar(GUIA_ID, '7'), B.agoraNao(GUIA_ID), B.ver('das.2026-11.empresa'), B.verOCaixa(), B.verODecimo(), B.lembraEm('2027-01-04'), B.lembraODecimo(), B.deixa(),
    ]).map((b) => lerToque(b.id));
    expect(lidos.map((t) => [t?.acao, ...(t?.partes ?? [])])).toEqual([
      ['pergunta', 'das.2026-11.empresa'], ['manda', 'das.2026-11.empresa', 'abc123'], ['perguntas', 'janela_ibs_cbs.2027.empresa'], ['cuido', 'das.2026-11.empresa'], ['cuido', 'das.2026-11.empresa', 'comigo'],
      ['lancar', GUIA_ID, '7'], ['agoranao', GUIA_ID], ['ver', 'das.2026-11.empresa'], ['caixa'], ['decimo'], ['lembra', '2027-01-04'], ['decimotodomes'], ['deixa'],
    ]);
    expect(new Set(lidos.map((t) => t?.marca))).toEqual(new Set(['0a1b2c3d']));
    expect(lerToque('agd:ver:das.2026-11.empresa')).toEqual({ acao: 'ver', partes: ['das.2026-11.empresa'], marca: null });
    for (const outro of ['', 'agd', 'agd:', 'cap:ver:1', 'agd:VER:1', 'x agd:ver:1']) expect(lerToque(outro)).toBeNull();
  });

  it('com o telefone em duas empresas, vale a do botão; sem a marca, só quando é uma', () => {
    const [a, b] = [{ tenantId: '0a1b2c3d-0000-4000-8000-000000000000' }, { tenantId: 'ffffffff-0000-4000-8000-000000000000' }];
    expect(daMarca(marcaDaEmpresa(b.tenantId), [a, b])).toBe(b);
    expect(daMarca(null, [a])).toBe(a);
    expect([daMarca(null, [a, b]), daMarca('12345678', [a, b]), daMarca(null, [])]).toEqual([null, null, null]);
  });

  it('só "lançar a guia" é da agenda entre os pedidos de PIN', () => {
    expect([ehDaAgenda('lancar_guia'), ehDaAgenda('lancar_conta'), ehDaAgenda(null)]).toEqual([true, false, false]);
  });
});

describe('a foto que os documentos leram como conta', () => {
  const l = (o: Partial<Parameters<typeof pareceGuia>[0]>) => pareceGuia({ linhaDigitavel: null, beneficiario: null, comprovante: false, ...o } as Parameters<typeof pareceGuia>[0]);

  it('é uma guia pelo código de arrecadação do governo e da prefeitura, e nunca pelo da luz, da água ou do boleto', () => {
    const codigo = (segmento: number) => contaDeConsumo({ segmento, empresa: '0328', centavos: 10_000 }).linhaDigitavel;
    expect([1, 5].map((s) => l({ linhaDigitavel: codigo(s) }))).toEqual([true, true]);
    // 2 = água, 3 = luz e gás, 4 = telefone. O nome não vence o código.
    expect([2, 3, 4].map((s) => l({ linhaDigitavel: codigo(s), beneficiario: 'Prefeitura de São Paulo' }))).toEqual([false, false, false]);
    expect(l({ linhaDigitavel: '34191790010104351004791020150008291070026000', beneficiario: 'Receita Federal do Brasil' })).toBe(false);
  });

  it('sem o código, pelo nome de quem recebe; na dúvida e no comprovante, não é', () => {
    for (const nome of ['Receita Federal do Brasil', 'SIMPLES NACIONAL', 'Caixa Econômica Federal', 'FGTS Digital', 'Prefeitura Municipal de Campinas', 'Secretaria Municipal da Fazenda']) expect([nome, l({ beneficiario: nome })]).toEqual([nome, true]);
    for (const nome of ['Distribuidora Boa Mesa Ltda', 'Secretaria Eletrônica Ltda', 'FGTSoft Sistemas', '', null]) expect([nome, l({ beneficiario: nome })]).toEqual([nome, false]);
    expect(l({ beneficiario: 'Receita Federal do Brasil', comprovante: true } as never)).toBe(false);
  });
});

describe('a resposta à guia', () => {
  it('a que bate: a data e o valor da conferência, o dia que muda e "Lanço nas contas a pagar?"', () => {
    const r = resposta(DAS, guia({}, { id: GUIA_ID }));
    expect(r.texto.split('\n\n')[0]).toBe('Li a guia: DAS de novembro, R$ 12.000,00. Vence segunda, 21/12. O dia 20 cai no domingo, e a data vai para o dia útil seguinte.');
    expect(r.texto).toMatch(/\n\nBate com a agenda\. .*\n\nLanço nas contas a pagar\?$/);
    expect(r.botoes).toEqual([{ id: `agd:lancar:${GUIA_ID}:1`, titulo: 'Lançar' }, { id: `agd:agoranao:${GUIA_ID}`, titulo: 'Agora não' }]);
  });

  it('o FGTS antecipa e só se paga por Pix: diz se o copia e cola ficou guardado', () => {
    const [com, sem] = [resposta(FGTS, doFgts(true)).texto, resposta(FGTS, doFgts(false)).texto].map((t) => t.split('\n\n')[0]);
    expect(com).toBe('Li a guia: FGTS de novembro, R$ 4.932,80. Vence sexta, 18/12. O dia 20 cai no domingo, e a data vem antes. Ela só se paga por Pix, e o copia e cola está guardado.');
    expect(sem).toMatch(/Ela só se paga por Pix\. O copia e cola não ficou guardado: use o que está na guia\.$/);
    expect(resposta(DAS, guia({ linhaDigitavel: undefined, valorCentavos: 1_200_000 })).texto).toContain('O código de barras não ficou guardado: ele está na guia.');
  });

  it('a de outro mês ou de outra empresa nunca oferece lançar: diz por quê, sem dizer que é a guia da obrigação', () => {
    for (const [d, porque] of [[{ mes: '2026-10' }, /outubro/], [{ documento: '98.765.432/0001-10' }, /CNPJ|empresa/]] as const) {
      const r = resposta(DAS, guia(d));
      expect(r.texto).toMatch(/^Li a guia que você mandou, de R\$ 12\.000,00\. /);
      expect(r.texto).toMatch(porque);
      expect(r.texto).not.toMatch(/Li a guia: DAS|Lanço/);
      expect(r.botoes?.map((b) => b.titulo)).toEqual(['Pergunta ao contador', 'Ver na agenda']);
      expect(resposta(DAS, guia(d), { podePerguntar: false }).botoes?.map((b) => b.titulo)).toEqual(['Ver na agenda']);
    }
  });

  it('a que pede confirmação do contador também não se lança pela conversa', () => {
    const r = resposta(DAS, guia({ vencimento: '2026-12-28' }));
    expect(r.texto).toMatch(/^Li a guia que você mandou, de /);
    expect(r.botoes?.map((b) => b.titulo)).toEqual(['Pergunta ao contador', 'Ver na agenda']);
  });

  it('a que já está em Contas a pagar, a segurada lá e a paga: diz onde está, sem oferecer nada de novo', () => {
    const ja = resposta(DAS, guia({}, { agora: 'lancada' }));
    expect(ja).toEqual({ texto: 'Li a guia: DAS de novembro, R$ 12.000,00. Ela já está em Financeiro › Contas a pagar. Nada foi lançado de novo.', botoes: [B.ver('das.2026-11.empresa')] });
    expect(resposta(DAS, guia({}, { agora: 'segurada_nas_contas' })).texto).toMatch(/Ela está segurada em Financeiro › Contas a pagar, e é lá que você libera ou descarta\.$/);
    expect(resposta(DAS, guia({}, { agora: 'paga', pagaEm: '2026-12-16' })).texto).toContain('e consta como paga');
  });

  it('sem os botões (a conexão por QR Code), diz onde se lança', () => {
    const r = resposta(DAS, guia(), { comBotoes: false });
    expect(r.botoes).toBeUndefined();
    expect(r.texto).toMatch(/\n\nPara lançar, abra Financeiro › Impostos e obrigações\. Lá ele pede o seu PIN de aprovação\.$/);
    expect(resposta(DAS, guia({ mes: '2026-10' }), { comBotoes: false }).botoes).toBeUndefined();
  });

  it('a página do PIN: o valor só para quem o vê, e por qual loja a guia da empresa toda entra', () => {
    const o = montar(DAS, { hoje: HOJE, guias: [guia()] });
    expect(resumoDeLancarAGuia(o, { centavos: 1_486_235, vencimento: '2026-12-21', loja: 'Centro' })).toBe(
      'Lançar a guia em Contas a pagar: DAS de novembro.\n• R$ 14.862,35\n• Vence segunda, 21/12\n• É da empresa toda, e entra pela matriz: Loja Centro',
    );
    expect(resumoDeLancarAGuia(o, { centavos: null, vencimento: '2026-12-21', loja: null })).toBe('Lançar a guia em Contas a pagar: DAS de novembro.\n• Vence segunda, 21/12');
  });

  it('depois do PIN: onde a conta está, o vencimento e que lançar não paga', () => {
    const o = montar(FGTS, { hoje: HOJE, guias: [doFgts(true)] });
    expect(fraseDoLancamento(o, { vencimento: '2026-12-18', temPix: true, jaEstava: false })).toBe(
      'A guia está em Contas a pagar: FGTS de novembro, com o vencimento sexta, 18/12. Lançar não paga: quem paga é você, no banco. O Pix copia e cola está na guia, em Financeiro › Impostos e obrigações.',
    );
    expect(fraseDoLancamento(montar(DAS, { hoje: HOJE }), { vencimento: '2026-12-21', temPix: true, jaEstava: true })).toBe(
      'A guia já estava em Contas a pagar, e agora está ligada à agenda: DAS de novembro, com o vencimento segunda, 21/12. Lançar não paga: quem paga é você, no banco.',
    );
  });
});

describe('o caixa e o 13º na conversa', () => {
  const comum = { hoje: '2027-01-02', ate: '2027-01-31', faltam: [], dica: '' };
  const dia = (d: string, quando: string, saldoCentavos: number, ...saem: [string, number][]) =>
    ({ dia: d, quando, saldoCentavos, saiCentavos: saem.reduce((s, [, c]) => s + c, 0), saem: saem.map(([nome, centavos]) => ({ nome, centavos, detalhe: null })) });
  const caixa = (conta: object | null, mais: object = {}): CaixaNaConversa => ({ ...comum, ...mais, conta }) as unknown as CaixaNaConversa;
  const conta = {
    faixa: { tom: 'critico', titulo: 'Janeiro: quinta, 07/01, faltam R$ 1.200,00 para os salários', texto: 'O saldo volta a ficar positivo sexta, 08/01. O que pagar primeiro é com você.' },
    saldo: { centavos: 3_000_000, texto: 'Saldo do extrato importado até 31/12', contas: [] },
    dias: [dia('2027-01-02', 'Hoje, 02/01', 3_000_000), dia('2027-01-05', 'terça, 05/01', 1_000_000, ['Aluguel', 1_500_000], ['Bebidas', 500_000]), dia('2027-01-07', 'quinta, 07/01', -120_000, ['Salários de dezembro', 1_120_000])],
    menor: { dia: '2027-01-07', centavos: -120_000 }, falta: { dia: '2027-01-07', centavos: 120_000, folha: true }, naoCobre: true, semValor: [], avisos: [],
  };

  it('mostra o dia, quanto falta e o que sai; diz os caminhos e nunca escolhe', () => {
    expect(textoDoCaixa(caixa(conta))).toBe(
      [
        'Janeiro: quinta, 07/01, faltam R$ 1.200,00 para os salários. O saldo volta a ficar positivo sexta, 08/01. O que pagar primeiro é com você.',
        'Saldo do extrato importado até 31/12: R$ 30.000,00.\n• terça, 05/01: saem R$ 20.000,00, em 2 contas. Ficam R$ 10.000,00.\n• quinta, 07/01: sai R$ 11.200,00 (Salários de dezembro). Faltam R$ 1.200,00.',
        'Os números mostram três caminhos: separar a diferença agora, deixar para depois do dia 7 uma conta que vence antes, ou adiantar um recebível do cartão, que tem custo. A escolha é sua: eu não mexo em nada.',
      ].join('\n\n'),
    );
    // Quando falta hoje, "vence antes" não existe mais.
    expect(textoDoCaixa(caixa({ ...conta, falta: { ...conta.falta, dia: comum.hoje } }))).toMatch(/O que dá para fazer hoje: .* A escolha é sua: eu não mexo em nada\.$/);
    expect(textoDoCaixa(caixa({ ...conta, falta: null }))).not.toMatch(/caminhos|A escolha é sua/);
  });

  it('muitos dias com contas não viram uma mensagem sem fim; o que ainda não tem valor é dito', () => {
    const dias = Array.from({ length: 12 }, (_, i) => dia(`2027-01-${String(i + 3).padStart(2, '0')}`, `dia ${i + 3}`, 100_000, ['Conta', 1_000]));
    const texto = textoDoCaixa(caixa({ ...conta, falta: null, dias, semValor: [{ obrigacaoId: 'das.2026-12.empresa', nome: 'DAS de dezembro', vence: '2027-01-20' }] }));
    expect(texto.match(/^• /gm)).toHaveLength(8);
    expect(texto).toContain('E mais 4 dias com contas, em Financeiro › Impostos e obrigações.');
    expect(texto).toContain('Fora desta conta, porque ainda não tem valor: DAS de dezembro.');
  });

  it('sem os dados, diz o que falta, até cinco linhas', () => {
    const faltam = (n: number) => Array.from({ length: n }, (_, i) => ({ oQue: 'folha', texto: `Falta o valor ${i + 1}.` }));
    expect(textoDoCaixa(caixa(null, { faltam: faltam(2) }))).toBe('Ainda não dá para fazer a conta do caixa:\n• Falta o valor 1.\n• Falta o valor 2.');
    const muitas = textoDoCaixa(caixa(null, { faltam: faltam(7) }));
    expect(muitas.match(/^• /gm)).toHaveLength(5);
    expect(muitas).toMatch(/\nE mais 2, em Financeiro › Impostos e obrigações\.$/);
    expect(respostaDoDecimo({ hoje: comum.hoje, ano: 2027, conta: null, faltam: faltam(6), folhas: [] } as unknown as DecimoNaConversa, false)).toEqual({ texto: expect.stringMatching(/^Ainda não dá para fazer a conta do 13º:\n(• .*\n){5}E mais uma, em Financeiro/) });
  });

  it('o 13º: quanto guardar por mês, e o lembrete só é oferecido quando está desligado', () => {
    const d = {
      hoje: comum.hoje, ano: 2027, folhas: [], faltam: [],
      conta: { frase: 'Separando R$ 2.700,00 por mês, de janeiro a novembro, o dinheiro está lá em 30/11/2027, quando vence a 1ª parcela.', totalCentavos: 2_970_000, linhas: [{ titulo: 'O FGTS do 13º', centavos: 220_000, detalhe: '8% da folha.' }, { titulo: 'Total', centavos: 2_970_000, detalhe: null }] },
    } as unknown as DecimoNaConversa;
    const [com, sem] = [respostaDoDecimo(d, true), respostaDoDecimo(d, false)];
    expect(sem).toEqual({
      texto:
        'O 13º de 2027 deve dar perto de R$ 29.700,00, com o FGTS. Separando R$ 2.700,00 por mês, de janeiro a novembro, o dinheiro está lá em 30/11/2027, quando vence a 1ª parcela.\n\n• O FGTS do 13º: R$ 2.200,00. 8% da folha.\n• Total: R$ 29.700,00\n\nQuer que eu lembre todo dia 5?',
      botoes: [B.lembraODecimo(), B.deixa()],
    });
    expect(com.botoes).toBeUndefined();
    expect(com.texto).toMatch(/O lembrete do 13º está ligado: todo dia 5, enquanto for preciso separar\. Para mudar, é em Financeiro › Impostos e obrigações › Ajustes\.$/);
  });
});

describe('as frases', () => {
  const PRONTA = { para: 'Contábil de Teste', numero: '(11) 90000-0000', contato: 'nao_confirmado', texto: 'Olá! A guia já saiu?', marca: 'abc123', peloRegem: true, link: 'https://wa.me/5511900000000?text=oi', nome: 'DAS de novembro' } as unknown as PerguntaPronta;

  it('a leitura que não deu diz o motivo e o caminho da mão, sem mandar preencher campos que a conversa não tem', () => {
    const frases = [...Object.values(SEM_LEITURA), paginasDemais(11)].map(T.naoLeu);
    for (const f of frases) {
      expect(f).toMatch(/ Também dá para preencher à mão, em Financeiro › Impostos e obrigações, em "Enviar a guia"\.$/);
      expect(f).not.toMatch(/reencha os campos/);
    }
    expect(T.naoLeu(paginasDemais(11))).toMatch(/^Este PDF tem 11 páginas, e uma guia tem uma ou duas\. Mande só a página da guia\. Também/);
  });

  it('a pergunta: antes de ir, mostra para quem vai e o texto; depois, diz que foi e o que fazer com a resposta', () => {
    expect(P.confira(PRONTA)).toBe('Vou mandar para Contábil de Teste, no (11) 90000-0000, pelo WhatsApp da loja:\n\n"Olá! A guia já saiu?"\n\nNinguém confirmou este número ainda. É ele mesmo?');
    const foi = { ...PRONTA, repetida: false, anotada: true } as never;
    expect(P.mandei({ tipo: 'das' }, foi)).toBe('Mandei para Contábil de Teste, pelo WhatsApp da loja:\n\n"Olá! A guia já saiu?"\n\nQuando a guia chegar, mande aqui a foto ou o PDF.');
    // A declaração não tem guia; a repetida não vai de novo; a que não foi anotada diz para não repetir.
    expect(P.mandei({ tipo: 'esocial' }, foi)).not.toContain('Quando a guia chegar');
    expect(P.mandei({ tipo: 'das' }, { ...PRONTA, repetida: true, anotada: true } as never)).toBe('Esta pergunta acabou de sair. Não mandei de novo.');
    expect(P.mandei({ tipo: 'das' }, { ...PRONTA, repetida: false, anotada: false } as never)).toMatch(/Não mande de novo: a mensagem já foi\.$/);
    expect(P.confira({ ...PRONTA, para: null } as never)).toMatch(/^Vou mandar para o contador, no /);
  });

  it('a nota que vai à IA diz que já foi respondido e não copia nada da guia', () => {
    expect(notaDaGuia('DAS de novembro')).toMatch(/^O Regem leu uma guia \(DAS de novembro\) e já respondeu .* Não repita\./);
    expect(VISTO_DA_GUIA).toMatchObject({ financeiro: false });
    expect(VISTO_DA_GUIA.descricao).toContain('nada do texto dela foi copiado');
  });

  it('português simples: sem travessão, e nenhuma promete pagar ou entregar', () => {
    const todas = [...Object.values(T), ...Object.values(P)].flatMap((x): string[] =>
      typeof x === 'string' ? [x] : x === T.cuido ? (['guia', 'recibo', 'comigo'] as const).map(T.cuido) : x === P.mandei ? [P.mandei({ tipo: 'das' }, { ...PRONTA, repetida: false, anotada: true } as never)] : [(x as (p: unknown) => string)(x === T.naoLeu || x === T.ver || x === T.marquei ? 'Um texto.' : PRONTA)],
    );
    expect(todas.length).toBeGreaterThan(30);
    for (const t of [...todas, notaDaGuia('x')]) {
      expect(t).not.toMatch(/—|–|undefined|null|\[object/);
      expect(t).not.toMatch(/\b(paguei|vou pagar|eu pago|transmiti|entreguei ao governo)\b/i);
    }
  });
});
