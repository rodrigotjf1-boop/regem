import type { EnvioLido } from '../../compras-prontas/envio/envio.banco';
import { MES_DO_DESENHO, LOTES_DO_DESENHO, REGRA_DO_DESENHO } from '../desenho-das-taxas.teste-spec';
import { valesDoMes } from '../vale-da-lei';
import { acharNoCadastro, conferirAPergunta, mesmosNumerosDaPergunta, numerosDaPergunta, perguntaAOperadora } from './pergunta-a-operadora';
import type { PerguntaLida } from './perguntas.leitura';
import { envioDaPergunta, foiPorFora, perguntaNaTela, situacaoDaPergunta } from './tela-das-taxas';

/* eslint-disable @typescript-eslint/no-explicit-any */

const HOJE = '2027-01-05';
const AGORA = new Date(`${HOJE}T15:00:00Z`);
const [sol, verde] = valesDoMes(LOTES_DO_DESENHO, MES_DO_DESENHO, REGRA_DO_DESENHO, HOJE);
const numeros = (v = sol) => numerosDaPergunta(v, MES_DO_DESENHO, REGRA_DO_DESENHO, 'Decreto 12.712/2025, de 11/11/2025');
const plano = (t: string) => t.replace(/\u00a0/g, ' ');

describe('a mensagem à operadora do vale', () => {
  it('traz os números do relatório dela, o limite com a norma, e pergunta', () => {
    const m = perguntaAOperadora(numeros(), 'Rede de Teste, Loja Centro', null);
    expect(plano(m.texto).split('\n\n')).toEqual([
      'Olá. Quem escreve é Rede de Teste, Loja Centro.',
      'Em dezembro de 2026, vendemos R$ 8.420,00 no vale, em 96 vendas. No relatório de vocês, a taxa foi de 5,1%. Veio também: anuidade, R$ 29,90. O limite que lemos no Decreto 12.712/2025 é uma taxa de até 3,6%, sem outra cobrança.',
      'Pelas nossas contas, a diferença é de R$ 156,20. Podem nos explicar por que a cobrança foi essa e como a diferença volta?',
      'Se precisarem, mandamos a lista das vendas, com o dia, o valor e a taxa de cada uma.',
      'Obrigado.',
    ]);
    expect(conferirAPergunta(m, m.texto)).toBeNull();
  });

  it('a que só atrasou fala do prazo; a que cobrou só outra coisa não diz que a taxa passou', () => {
    expect(plano(perguntaAOperadora(numeros(verde), 'Loja', null).texto)).toContain('O repasse mais demorado levou 22 dias: da venda de 12/12/2026 ao pagamento em 03/01/2027. O prazo que lemos no Decreto 12.712/2025 é de até 15 dias corridos.');
    const soAnuidade = perguntaAOperadora({ ...numeros(), naTaxaCentavos: 0, taxaCentesimos: 360, aMaisCentavos: 2_990 }, 'Loja', null).texto;
    expect(soAnuidade).not.toContain('a taxa foi de');
    expect(plano(soAnuidade)).toContain('a diferença é de R$ 29,90');
  });

  it('a pessoa muda o texto, menos os números, e a palavra que acusa não sai', () => {
    const m = perguntaAOperadora(numeros(), 'Loja', null);
    // O navegador e o teclado trocam o espaço que não quebra por um comum: não é outro número.
    expect(conferirAPergunta(m, `Bom dia!\n${plano(m.texto)}\nAbraço`)).toBeNull();
    expect(conferirAPergunta(m, m.texto.replace('5,1%', '9%'))).toBe('Deixe "5,1%" no texto: é o número que a operadora vai conferir.');
    for (const [frase, palavra] of [['Vocês cometeram uma infração.', 'infração'], ['ISSO É ILEGAL', 'ILEGAL'], ['cobrança indevida', 'indevida'], ['vocês descumpriram o decreto', 'descumpriram']])
      expect(conferirAPergunta(m, `${m.texto}\n${frase}`)).toContain(`"${palavra}"`);
  });

  it('o banco devolve as chaves noutra ordem, e isso não é mudança; um centavo é', () => {
    const n = numeros();
    const invertido = Object.fromEntries(Object.entries(n).reverse());
    expect(mesmosNumerosDaPergunta(invertido, n)).toBe(true);
    expect(mesmosNumerosDaPergunta({ ...n, aMaisCentavos: n.aMaisCentavos + 1 }, n)).toBe(false);
    expect(mesmosNumerosDaPergunta({}, n)).toBe(false);
  });

  it('o fornecedor é o do mesmo nome ou o único parecido; na dúvida, a pessoa resolve no cadastro', () => {
    const f = (...nomes: string[]) => nomes.map((nome, i) => ({ id: String(i), nome }));
    expect(acharNoCadastro('VALE  SOL', f('Vale Sol Benefícios', 'Vale Sol'))?.id).toBe('1');
    expect(acharNoCadastro('Vale Sol', f('Vale Sol Benefícios', 'Vale Lua'))?.id).toBe('0');
    expect(acharNoCadastro('Vale Sol', f('Vale Sol Benefícios', 'Grupo Vale Sol'))).toBeNull();
    expect(acharNoCadastro('Vale Sol', f('Vale', 'Valesol', 'Sol'))?.nome ?? null).toBe('Vale');
    expect(acharNoCadastro('Vale Sol', f('Sol', 'Solar'))).toBeNull();
    expect(acharNoCadastro('', f('Vale Sol'))).toBeNull();
  });
});

describe('em que pé está a pergunta', () => {
  const p = (mais: Partial<PerguntaLida> = {}): PerguntaLida => ({
    id: 'p', unidadeId: 'u', mes: MES_DO_DESENHO, operadora: 'Vale Sol', rascunhoId: null, versao: 1, numeros: {}, esperaEm: null, mandadaEm: null, mandadaPor: null, responderAte: null, desfecho: null,
    desfechoPor: null, ...mais,
  }) as any;
  const envio = (situacao: string, mais: Record<string, unknown> = {}): EnvioLido => ({ situacao, reservadoEm: '2027-01-05T14:59:00Z', ...mais }) as any;
  const deu = (x: PerguntaLida | null, e: EnvioLido | null = null, norma: 'hoje' | 'outro_dia' = 'hoje', hoje = HOJE) => situacaoDaPergunta(x, e, norma, hoje, AGORA);
  const mandada = { mandadaEm: '2027-01-05T14:59:00Z', responderAte: '2027-01-12' };

  it('sem ninguém ter aberto, ou com a norma lida, dá para perguntar; esperando, só enquanto ninguém leu', () => {
    expect([deu(null), deu(p()), deu(p({ esperaEm: 'x' } as any), null, 'outro_dia'), deu(p({ esperaEm: 'x' } as any))]).toEqual(['aberta', 'aberta', 'esperando', 'aberta']);
  });

  it('quem diz é o envio: a reserva que caiu no meio não vira "mandada", e a que não chegou volta a poder sair', () => {
    expect(deu(p(mandada), envio('mandado'))).toBe('mandada');
    expect(deu(p(mandada), envio('mandando'))).toBe('saindo');
    expect(deu(p(mandada), envio('nao_sei'))).toBe('nao_sei');
    expect(deu(p(mandada), envio('nao_saiu'))).toBe('nao_saiu');
    expect(deu(p(mandada), envio('mandado'), 'hoje', '2027-01-13')).toBe('sem_resposta');
  });

  it('a mensagem que foi não diz o prazo das compras nem "Sem resposta": o prazo é o da pergunta, e quem recebe é ela', () => {
    const lido = (situacao: string, mais: Record<string, unknown> = {}): EnvioLido =>
      envio(situacao, {
        id: 'e', rascunhoId: 'r', numero: 1, listaId: null, canal: 'email', para: 'vale@exemplo.test', contato: null, texto: 'Olá.', motivo: null, respostas: [], quem: { id: 'q', nome: 'Paulo' },
        fornecedor: { nome: 'Vale Sol', telefone: null }, responderAte: '2027-01-05T19:00:00Z', ...mais,
      });
    const vista = (e: EnvioLido, agora = AGORA) => envioDaPergunta(e, { fuso: 'America/Sao_Paulo' }, agora);
    // As compras esperam horas. Quatro horas depois, a pergunta à operadora ainda está no prazo.
    for (const agora of [AGORA, new Date('2027-01-06T15:00:00Z')])
      expect(vista(lido('mandado'), agora)).toMatchObject({ situacao: 'mandado', selo: 'Mandada', frase: 'A resposta vai para o e-mail de Paulo. Quando ela chegar, diga aqui se resolveu.', podeMarcar: false });
    expect(vista(lido('nao_saiu', { motivo: 'Paulo conferiu com o fornecedor: não chegou.' }))).toMatchObject({ selo: 'Não saiu', frase: 'Paulo conferiu com a operadora: não chegou.' });
    expect(vista(lido('nao_sei')).frase).toBe('Não sei se a mensagem foi: a resposta do envio se perdeu no caminho. Confira com a operadora antes de mandar de novo.');
    // Já disseram no que deu: não há mais resposta a esperar.
    const foi = vista(lido('mandado'));
    expect(perguntaNaTela(p(mandada), 'mandada', foi, false).envio).toBe(foi);
    expect(perguntaNaTela(p({ ...mandada, desfecho: 'resolveu' } as any), 'resolveu', foi, false).envio).toEqual({ ...foi, frase: null });
  });

  it('a que foi por fora vale pela data dela, mesmo depois de um envio que não saiu; e o desfecho vence tudo', () => {
    const depois = p({ ...mandada, mandadaEm: '2027-01-05T15:30:00Z' } as any);
    expect([foiPorFora(depois, envio('nao_saiu')), foiPorFora(p(mandada as any), envio('nao_saiu')), foiPorFora(p(mandada as any), null), foiPorFora(p(), null)]).toEqual([true, false, true, false]);
    expect(deu(depois, envio('nao_saiu'))).toBe('mandada');
    expect(deu(p({ ...mandada, desfecho: 'resolveu' } as any), envio('nao_sei'))).toBe('resolveu');
    expect(perguntaNaTela(p({ ...mandada, mandadaPor: 'Paulo' } as any), 'mandada', null, true)).toMatchObject({ frase: 'Mandada por Paulo. Espere a resposta até 12/01/2027.', responderAte: '2027-01-12', vista: false });
  });
});
