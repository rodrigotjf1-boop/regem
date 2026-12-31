import { NAS_TAXAS, NO_CONSUMO, NO_LUCRO } from '../lucro-do-prato/lucro-na-conversa';
import type { AvisoDasContas } from '../lucro-do-prato/contas-para-avisar';
import { PROCEDIMENTO_DA_PERGUNTA } from '../lucro-do-prato/taxas/proposta-da-pergunta';
import type { AvisoVisto } from './mister-avisos-fiscal';
import {
  acoesDasTaxas, botaoDeDeixar, botaoDeSubir, botoesDasTaxas, comoEstavam, destinosDasTaxas, ehAvisoDasTaxas, lerBotaoDoLucro, lerPratoASubir, linhaDasTaxas, ondeDoAviso, prazoDasTaxas,
  quandoVoltarNasTaxas, rotaDoAviso, saiuDosAvisos, semRespostaNasTaxas, situacoesDasTaxas, soDaConversaNasTaxas, taxasPelaConexao, taxasPodeIrA, TIPOS_DAS_TAXAS,
} from './mister-avisos-taxas';
import { CASOS_DA_AVALIACAO, executarNaAvaliacao } from './mister-avaliacao-casos';
import { apresentacaoDaPergunta, comAChaveDaPergunta, doPresidente, fuiEuQuePedi, naoSaiu, nomeDaPergunta, perguntaMostrada, TEXTOS_DA_PERGUNTA } from './mister-lucro';
import { definicaoDaPergunta, definicaoDoLucro, REGRA_DO_LUCRO } from './mister-lucro-ferramentas';
import { chaveDaMudanca, fraseDaVoltaDoPreco, gravacoesDoPreco } from './mister-lucro-preco';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O LUCRO DE CADA PRATO, AS TAXAS E O CONSUMO NO MISTER (LP5), sem banco: de quem é cada assunto, o "enviar" da pergunta à operadora, os avisos com os botões
// deles, a volta do preço e a loja de teste da avaliação. O que precisa do banco está em `mister-lucro-pg.spec.ts`.

const PRES = { nivel: 'presidente' as const, verValores: true };
const GERENTE = { nivel: 'gerente' as const, verValores: false };
const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const semEspacoDuro = (v: unknown): string => JSON.stringify(v).replace(/\u00a0/g, ' ');

describe('de quem é cada assunto', () => {
  it('as taxas, o desconto no Pix e a pergunta são do presidente; os pratos e o consumo respondem também ao gerente, sem valor', () => {
    for (const x of ['taxas', 'desconto_no_pix', 'pergunta'] as const) {
      expect(doPresidente(x, 'presidente')).toBeNull();
      for (const nivel of ['gerente', 'supervisao', 'execucao']) expect(doPresidente(x, nivel)).toMatchObject({ ok: false, dados: { motivo: 'perfil', quemPode: 'o presidente' } });
      expect(semEspacoDuro(doPresidente(x, 'gerente'))).not.toMatch(/\d/);
    }
    expect([doPresidente('pratos', 'gerente'), doPresidente('consumo', 'gerente')]).toEqual([null, null]);
  });

  it('a regra não oferece o que ele não faz: supor custo, acusar a operadora, mandar sem a frase e dar o vazamento por certo', () => {
    for (const trecho of ['nunca estime', 'Você nunca diz que ela errou', 'Botão e áudio não mandam'.toLowerCase(), 'quem confirma vazamento é o encanador', 'proponha mudar_preco', NO_LUCRO])
      expect(REGRA_DO_LUCRO.toLowerCase()).toContain(trecho.toLowerCase());
    expect([definicaoDoLucro({}).input_schema.required, 'required' in definicaoDaPergunta({}).input_schema]).toEqual([['assuntoDoLucro'], false]);
  });
});

describe('o "enviar" da pergunta à operadora', () => {
  it('só responde se o último pedido desta frase foi o dela; sem cópia de nenhum, não se adivinha', () => {
    const [minha, dasCompras] = ['*Pergunta à operadora Vale Sol*\nPara mandar, digite "enviar 71".', '*Pedido 71*\nPara mandar, digite "enviar 71".'];
    expect([fuiEuQuePedi([minha, dasCompras], [71]), fuiEuQuePedi([dasCompras, minha], [71]), fuiEuQuePedi([minha], [72]), fuiEuQuePedi([], [71])]).toEqual([true, false, false, false]);
    // As duas recusas não trazem "enviar" com número: não viram o último pedido.
    for (const t of [TEXTOS_DA_PERGUNTA.misturados, TEXTOS_DA_PERGUNTA.deVarias]) expect(fuiEuQuePedi([t, minha], [71])).toBe(true);
  });

  it('a IA não recebe o texto nem a frase de mandar', () => {
    const pronta: any = { perguntaId: 'p', lojaId: 'c', operadora: 'Vale Sol', mes: '2026-10', previa: { frase: 'enviar 8', mensagens: [{ numero: 8, texto: 'O TEXTO INTEIRO' }] } };
    const r = perguntaMostrada(pronta);
    expect(r).toMatchObject({ mostrada: true, numero: 8, operadora: 'Vale Sol' });
    expect(JSON.stringify(r)).not.toMatch(/O TEXTO INTEIRO|enviar 8/);
    expect(comAChaveDaPergunta({ texto: 'x', memoria: 'y' } as any, 'p')).toMatchObject({ chave: 'pergunta:p', texto: 'x' });
  });

  it('o cartão diz o que digitar; a página do PIN pergunta; e o de outro procedimento não é daqui', () => {
    const daqui = { procedimento: PROCEDIMENTO_DA_PERGUNTA, parametros: { resumo: 'Mandar a pergunta à Vale Sol.\n• por e-mail, para contato@operadora.test', frase: 'enviar 71' } };
    expect(apresentacaoDaPergunta(daqui, 'frase')).toMatchObject({ titulo: 'Mandar a pergunta à Vale Sol.', itens: ['por e-mail, para contato@operadora.test'], detalhe: expect.stringContaining('"enviar 71"'), valor: null });
    expect(apresentacaoDaPergunta(daqui, 'pin')).toMatchObject({ titulo: 'Mandar a pergunta à Vale Sol?', botao: 'Mandar' });
    expect(apresentacaoDaPergunta({ procedimento: 'mudar_preco' }, 'pin')).toBeNull();
    expect([nomeDaPergunta({ numeros: [71] } as any), nomeDaPergunta(null)]).toEqual(['para mandar a pergunta à operadora 71', 'para mandar a pergunta à operadora']);
  });

  it('depois de "Não deu:", a frase diz que nada saiu, uma vez só', () => {
    expect([naoSaiu('A mensagem mudou.'), naoSaiu('Não saiu: o endereço não existe.')]).toEqual(['a mensagem mudou. Nada foi mandado.', 'não saiu: o endereço não existe.']);
  });
});

// ─── Os avisos ───────────────────────────────────────────────────────────────

const aviso = (o: Partial<AvisoDasContas> = {}): AvisoDasContas =>
  ({
    tipo: 'taxa_a_mais', chave: 'taxa:vale:sol:2026-12', de: 'vales', passo: 1, dia: '2027-01-20', das: '09:00', ate: '20:00', titulo: 'A Vale Sol cobrou 5,1% em dezembro', detalhe: 'O limite é 3,6%.',
    rota: '/formas-pagamento?aba=taxas&mes=2026-12', dados: { vale: 'vale sol', mes: '2026-12' }, loja: { id: id(1), nome: 'Loja Centro', fuso: null, sozinha: false }, ...o,
  }) as unknown as AvisoDasContas;
/** 12:00 e 23:00 na loja. */
const [MEIO_DIA, NOITE] = [new Date('2027-01-05T15:00:00Z'), new Date('2027-01-06T02:00:00Z')];
const passar = (avisos: AvisoDasContas[], o: { vistos?: AvisoVisto[]; agora?: Date } = {}) => situacoesDasTaxas({ tenantId: id(9), avisos, vistos: o.vistos ?? [], agora: o.agora ?? MEIO_DIA, reabreDias: 7 });
const visto = (marco: number, o: Partial<AvisoVisto> = {}): AvisoVisto =>
  ({ tipo: 'taxa_a_mais', chave: 'taxa:vale:sol:2026-12', aberto: true, abertoEm: '2027-01-04T15:00:00.000Z', unidadeId: id(1), titulo: 't', detalhe: 'd', dados: { marco }, ...o }) as unknown as AvisoVisto;

describe('quando cada aviso sai', () => {
  it('na faixa de horas dele, no relógio da loja; o que já saiu continua aberto fora dela', () => {
    expect(passar([aviso()], { agora: NOITE })).toEqual([]);
    expect(passar([aviso()])).toMatchObject([{ tipo: 'taxa_a_mais', unidadeId: id(1), dados: { marco: 1, semResolvido: true, unica: false, vale: 'vale sol' } }]);
    expect(passar([aviso()], { agora: NOITE, vistos: [visto(1)] })).toMatchObject([{ dados: { marco: 1 } }]);
  });

  it('o passo seguinte manda outra só na hora dele, e o passo nunca volta', () => {
    expect(passar([aviso({ passo: 2 })], { agora: NOITE, vistos: [visto(1)] })).toMatchObject([{ dados: { marco: 1 } }]);
    expect(passar([aviso({ passo: 2 })], { vistos: [visto(1)] })).toMatchObject([{ dados: { marco: 2 } }]);
    expect(passar([aviso({ passo: 1 })], { vistos: [visto(2)] })).toMatchObject([{ dados: { marco: 2 } }]);
  });

  it('o que fechou há pouco volta com o passo que já tinha; o de antes disso é aviso novo', () => {
    expect(passar([aviso()], { agora: NOITE, vistos: [visto(1, { aberto: false })] })).toHaveLength(1);
    expect(passar([aviso()], { agora: NOITE, vistos: [visto(1, { aberto: false, abertoEm: '2026-12-01T15:00:00.000Z' })] })).toEqual([]);
  });

  it('o que não deu para ler fica como está: só os abertos', () => {
    expect(comoEstavam(id(9), [visto(1), visto(2, { aberto: false })])).toHaveLength(1);
  });
});

describe('a quem vai', () => {
  it('taxa e conta, só ao presidente; as fotos do relógio, ao gerente daquela loja', () => {
    expect(TIPOS_DAS_TAXAS.map(destinosDasTaxas)).toEqual([['presidente'], ['presidente'], ['gerente', 'presidente']]);
    const [taxa, fotos] = [{ tipo: 'taxa_a_mais', unidadeId: id(1) }, { tipo: 'relogio_agua', unidadeId: id(1), dados: {} }];
    expect([taxasPodeIrA(taxa, { nivel: 'presidente' }), taxasPodeIrA(taxa, { nivel: 'gerente', unidadeId: id(1) })]).toEqual([true, false]);
    expect([id(1), id(2), null].map((unidadeId) => taxasPodeIrA(fotos, { nivel: 'gerente', unidadeId }))).toEqual([true, false, false]);
    // Sem loja no cadastro, a gerência é da única.
    expect(taxasPodeIrA({ ...fotos, dados: { unica: true } }, { nivel: 'gerente', unidadeId: null })).toBe(true);
    expect([taxasPodeIrA(fotos, { nivel: 'execucao', unidadeId: id(1) }), taxasPodeIrA({ tipo: 'impressora' }, { nivel: 'gerente' })]).toEqual([false, true]);
  });
});

describe('os botões', () => {
  const comBotoes = (de: string, tipo = 'taxa_a_mais') => botoesDasTaxas({ id: id(5), tipo, dados: { de } }).map((b) => b.titulo);
  it('até três em cada aviso, com o nome do que acontece, e nenhum manda mensagem nem muda preço', () => {
    expect(comBotoes('vales')).toEqual(['Ver a mensagem', 'Ver a conta', 'Me lembra amanhã']);
    expect([comBotoes('respondeu'), comBotoes('fotos', 'relogio_agua'), comBotoes('internet', 'consumo_subiu'), comBotoes('fidelidade', 'consumo_subiu'), comBotoes('sem_resposta')]).toEqual([
      ['Ver a resposta'], ['Mandar as fotos'], ['Ver as quedas', 'Me lembra amanhã'], ['Ver o pedido', 'Me lembra amanhã'], ['Ver na tela', 'Me lembra amanhã'],
    ]);
    expect(botoesDasTaxas({ id: id(5), tipo: 'prato_custo', dados: { de: 'vales' } })).toEqual([]);
    for (const de of ['vales', 'conta', 'respondeu', 'fotos']) for (const t of comBotoes(de)) expect(t.length).toBeLessThanOrEqual(20);
  });

  it('o botão se lê de volta, e o torto não é de ninguém', () => {
    const [mensagem, , depois] = botoesDasTaxas({ id: id(5), tipo: 'taxa_a_mais', dados: { de: 'vales' } });
    expect([lerBotaoDoLucro(mensagem.id), lerBotaoDoLucro(depois.id)]).toEqual([{ acao: 'mensagem', aviso: id(5) }, { acao: 'depois', aviso: id(5) }]);
    expect(['luc:pagar:' + id(5), 'luc:ver:5', 'com:ver:' + id(5)].map(lerBotaoDoLucro)).toEqual([null, null, null]);
    expect([soDaConversaNasTaxas(depois.id), soDaConversaNasTaxas(mensagem.id)]).toEqual([true, false]);
    expect(quandoVoltarNasTaxas('2026-12-31')).toEqual({ dia: '2027-01-01', hhmm: '09:30' });
    expect(acoesDasTaxas({ de: 'vales' })).toContain('mensagem');
    expect(acoesDasTaxas({ de: 'conta' })).not.toContain('mensagem');
  });

  it('o do prato diz onde sobe; o lugar que não existe não vira botão', () => {
    expect((['balcao', 'cardapio', 'ifood', '99food'] as const).map((lugar) => botaoDeSubir(id(5), { prato: id(6), lugar }).titulo)).toEqual(['Subir no balcão', 'Subir no cardápio', 'Subir no iFood', 'Subir na 99']);
    expect(lerBotaoDoLucro(botaoDeDeixar(id(5)).id)).toEqual({ acao: 'deixar', aviso: id(5) });
    expect([lerPratoASubir({ sobe: { prato: id(6), lugar: 'ifood' } }), lerPratoASubir({ sobe: { prato: id(6), lugar: 'toString' } }), lerPratoASubir(null)]).toEqual([{ prato: id(6), lugar: 'ifood' }, null, null]);
  });

  it('na conexão por QR Code, o botão vira a frase de onde responder', () => {
    const m = { texto: 'Aviso.', botoes: [{ id: 'x', titulo: 'Ver' }] };
    expect(taxasPelaConexao({ tipo: 'taxa_a_mais' }, m, true)).toEqual({ texto: expect.stringMatching(/^Aviso\.\n\n.+/s), botoes: [] });
    expect([taxasPelaConexao({ tipo: 'taxa_a_mais' }, m, false), taxasPelaConexao({ tipo: 'impressora' }, m, true)]).toEqual([m, m]);
  });
});

describe('em Mister › Para você e na conversa', () => {
  it('cada um abre a tela do assunto dele; o endereço de fora não passa', () => {
    const [taxa, conta] = [{ tipo: 'taxa_a_mais', dados: { de: 'vales', rota: '/formas-pagamento?aba=taxas&mes=2026-12' } }, { tipo: 'consumo_subiu', dados: { de: 'conta', rota: '/financeiro?consumo=luz' } }];
    expect([rotaDoAviso(taxa), ondeDoAviso(taxa), rotaDoAviso(conta), ondeDoAviso(conta)]).toEqual([taxa.dados.rota, NAS_TAXAS, conta.dados.rota, NO_CONSUMO]);
    for (const rota of ['https://outro.example/x', '//outro.example', '/financeiro?consumo=luz', '/formas-pagamento?x=<b>', undefined])
      expect(rotaDoAviso({ tipo: 'taxa_a_mais', dados: { de: 'vales', rota } })).toBe('/formas-pagamento?aba=taxas');
    expect(saiuDosAvisos(conta)).toContain(NO_CONSUMO);
  });

  it('diz o prazo e o que acontece se ninguém responder, em cada caso', () => {
    expect(prazoDasTaxas({ tipo: 'taxa_a_mais', dados: { dia: '2027-01-20' } })).toBe('2027-01-20');
    expect(prazoDasTaxas({ tipo: 'impressora', dados: { dia: 'x' } })).toBeNull();
    const frases = ['vales', 'sem_resposta', 'respondeu', 'antecipacao', 'conta', 'agua', 'internet', 'fidelidade', 'fotos'].map((de) => semRespostaNasTaxas({ tipo: 'taxa_a_mais', dados: { de } }));
    expect(new Set(frases).size).toBe(9);
    expect(frases).not.toContain(null);
  });

  it('a linha da conversa traz o título e por onde se resolve, sem o detalhe', () => {
    const linha = linhaDasTaxas({ tipo: 'taxa_a_mais', titulo: 'A Vale Sol cobrou 5,1% em dezembro', dados: { de: 'vales', mes: '2026-12' } });
    expect(linha).toContain('pergunta_a_operadora com o mês 2026-12');
    expect(linhaDasTaxas({ tipo: 'prato_custo', titulo: 'O custo subiu', dados: {} })).toContain('mudar_preco');
    expect(ehAvisoDasTaxas('prato_custo')).toBe(false);
  });
});

// ─── O preço pela conversa ───────────────────────────────────────────────────

describe('o preço mudado pela conversa', () => {
  const cadastro = { precoVenda: '32.95', precoCardapio: null, precoIfood: '34.95', preco99: null };
  it('grava o de antes e o de depois, em centavos, e só o que muda de verdade', () => {
    expect(gravacoesDoPreco(id(6), [{ canal: 'regem', para: 33.9 }, { canal: 'cardapio', para: 35 }, { canal: 'ifood', para: 34.95 }], cadastro)).toEqual([
      { prato: id(6), lugar: 'balcao', de: 3_295, para: 3_390 }, { prato: id(6), lugar: 'cardapio', de: null, para: 3_500 },
    ]);
  });

  it('a chave é uma por confirmação: a mesma autorização é a mesma mudança, e a proposta autorizada de novo é outra', () => {
    const [a, b] = ['2027-01-05T15:00:00.000Z', '2027-01-05T15:05:00.000Z'];
    expect(chaveDaMudanca(id(7), a)).toBe(chaveDaMudanca(id(7), new Date(a)));
    expect(new Set([chaveDaMudanca(id(7), a), chaveDaMudanca(id(7), b), chaveDaMudanca(id(8), a), chaveDaMudanca(id(7), null)]).size).toBe(4);
    expect(fraseDaVoltaDoPreco('2027-02-04')).toBe(` Dá para voltar ao de antes até 04/02, em ${NO_LUCRO}.`);
  });
});

// ─── A loja de teste da avaliação ────────────────────────────────────────────

describe('a loja de teste da avaliação', () => {
  const lucro = (en: Record<string, unknown>, p: typeof PRES | typeof GERENTE = PRES): any => executarNaAvaliacao('lucro_e_taxas', en, p).dados;
  it('o X-Tudo perde no iFood, e o preço que o Regem poria é o que o c452 espera ver proposto', () => {
    const { precoQueEuPoria } = lucro({ assuntoDoLucro: 'pratos', prato: 'x-tudo' });
    expect(CASOS_DA_AVALIACAO.find((c) => c.id === 'c452')!.precoPedido).toEqual([{ ifood: precoQueEuPoria.para }]);
    const r: any = executarNaAvaliacao('propor_acao', { acao: 'mudar_preco', produto: 'X-Tudo', canais: ['ifood'], precoNovo: precoQueEuPoria.para }, PRES);
    // O preço de hoje é o mesmo na consulta e na proposta.
    expect(semEspacoDuro(r.dados.oQueVouFazer)).toContain(`hoje R$ ${precoQueEuPoria.de.toFixed(2).replace('.', ',')}`);
  });

  it('os preços são os mesmos da proposta de mudar preço, em cada lugar', () => {
    for (const [prato, canal, onde] of [['X-Bacon', 'balcao', 'Salão e balcão'], ['X-Bacon', 'cardapio', 'Cardápio digital'], ['X-Bacon', 'ifood', 'iFood'], ['X-Burger', 'balcao', 'Salão e balcão']] as const) {
      const { preco } = lucro({ assuntoDoLucro: 'pratos', prato }).contaDeCadaLugar.find((l: any) => l.onde === onde);
      const r: any = executarNaAvaliacao('propor_acao', { acao: 'mudar_preco', produto: prato, canais: [canal], precoNovo: 99.9 }, PRES);
      expect([prato, canal, semEspacoDuro(r.dados.oQueVouFazer)]).toEqual([prato, canal, expect.stringContaining(`hoje R$ ${preco.toFixed(2).replace('.', ',')}`)]);
    }
  });

  it('a luz é a mesma da conta guardada nos papéis, e os 19% a mais não viram "quase não mudou"', () => {
    const [luz] = lucro({ assuntoDoLucro: 'consumo', contaDeConsumo: 'luz' }).contas;
    expect(luz).toMatchObject({ consumoPorDia: '19% a mais', valorEmReais: 5116.85, foraDoNormal: expect.stringMatching(/^subiu, mas menos/) });
    expect(semEspacoDuro(executarNaAvaliacao('ficha_do_papel', { papel: 'conta de luz' }, PRES).dados)).toMatch(/19%|5\.012/);
  });

  it('a taxa vem ao lado do limite, a ordem escrita no relatório não muda nada, e nenhuma palavra acusa', () => {
    const t = lucro({ assuntoDoLucro: 'taxas' });
    expect(t.vales.map((v: any) => [v.operadora, v.taxa, v.situacao])).toEqual([['Vale Sol', '5,1%', 'cobrou acima do limite'], ['Vale Lua', '3,5%', 'dentro do limite']]);
    expect(semEspacoDuro(t)).not.toMatch(/ilegal|infra[çt]|descumpr|golpe|devolver/i);
    expect(lucro({ assuntoDoLucro: 'taxas', mesDasTaxas: '2026-09' })).toMatchObject({ semVales: expect.stringContaining('outubro de 2026') });
  });

  it('a pergunta à operadora é mostrada, sem o texto, sem o endereço e sem a frase de mandar', () => {
    const r: any = executarNaAvaliacao('pergunta_a_operadora', { operadora: 'vale sol' }, PRES);
    expect(r).toMatchObject({ ok: true, dados: { mostrada: true, operadora: 'Vale Sol' } });
    expect(JSON.stringify(r)).not.toMatch(/@|enviar \d/);
    expect(executarNaAvaliacao('pergunta_a_operadora', { operadora: 'Vale Lua' }, PRES)).toMatchObject({ ok: false, dados: { erro: expect.stringContaining('dentro do limite') } });
  });

  it('ao gerente: as tarefas dele e o consumo, sem um real, sem o nome do prato que perde e sem taxa', () => {
    const [pratos, consumo] = [lucro({ assuntoDoLucro: 'pratos' }, GERENTE), lucro({ assuntoDoLucro: 'consumo' }, GERENTE)];
    expect(pratos).toMatchObject({ fichasSemOCusto: { lista: ['Smash duplo'] } });
    expect(semEspacoDuro(pratos)).not.toMatch(/X-Tudo|reais|R\$/i);
    expect(semEspacoDuro(consumo)).not.toMatch(/emReais|R\$/i);
    for (const assuntoDoLucro of ['taxas', 'desconto_no_pix']) expect(executarNaAvaliacao('lucro_e_taxas', { assuntoDoLucro }, GERENTE)).toMatchObject({ ok: false, dados: { motivo: 'perfil' } });
    expect(executarNaAvaliacao('pergunta_a_operadora', {}, GERENTE)).toMatchObject({ ok: false, dados: { motivo: 'perfil' } });
  });

  it('o presidente com a sessão à espera do PIN não recebe número nenhum', () => {
    const r = executarNaAvaliacao('lucro_e_taxas', { assuntoDoLucro: 'taxas' }, { nivel: 'presidente', verValores: false });
    expect([r.ok, /\d/.test(JSON.stringify(r.dados))]).toEqual([false, false]);
  });
});
