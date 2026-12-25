// O QUE A TELA RECEBE, com a loja do protótipo: a lista e as contagens, "O que pede você", o produto aberto, a mensagem e a planilha.
import { comAsPropostas, type FiltroDeSituacao } from './fiscal-conferencia.regras';
import { conferirProduto, type EventoLido, type ProdutoConferido } from './fiscal-conferencia.leitura';
import { planilhaDoContador } from './fiscal-conferencia.planilha';
import {
  acharProdutos, aPerguntar, comoChamar, confirmadosParaCorrigir, envioDaBebida, envioDaConta, envioDaLista, envioDoLembrete, filtrarLista,
  LETRAS_AO_CONTADOR, linhaDaLista, listasEsperando, mensagemAoContador, mudancasDoProduto, podeSerPedido, produtoAberto, resumoDaConferencia,
  type EventoGravado, type Filtros,
} from './fiscal-conferencia.telas';
import { codigoEscrito, diaComSemana, emReais, ncmComPontos, noDia, nomes, plural } from './fiscal-conferencia.textos';
import {
  caso, CASOS, conferido, CONTADOR, daLojaDoPrototipo, evento, FOI_EM, HOJE, POR_QUE_FICA, propostas, RESPONDEU_EM, RIO, uuid, vendasDoPrototipo,
} from './fiscal-conferencia.teste-spec';
import { lerXlsx } from '../cliente/ler-xlsx';

const chaveDe = new Map(CASOS.map((c) => [c.id, c.chave]));
const chaves = (l: { id: string }[]) => l.map((p) => chaveDe.get(p.id));
const lista = (f: Partial<Filtros> = {}, vendas: Map<string, number> | null = vendasDoPrototipo()) =>
  filtrarLista(daLojaDoPrototipo(), { situacao: 'todos', campo: null, busca: '', ...f }, vendas);
const linhasDe = (l: ReturnType<typeof lista>) => chaves(l.itens.map((x) => x.p));
const totais = (l: { chave: string; total: number }[]) => Object.fromEntries(l.map((x) => [x.chave, x.total]));

const PRESIDENTE: Parameters<typeof produtoAberto>[2] = { id: 'eu', presidente: true, lojas: 2 };
const GERENTE = { id: 'eu', presidente: false, lojas: 1 };
const aberto = (p: ProdutoConferido, historico: EventoGravado[] = [], quem = PRESIDENTE) => produtoAberto(p, historico, quem, [RIO], HOJE);
const gravado = (e: EventoLido, mais: Partial<EventoGravado> = {}): EventoGravado => ({ ...e, quemId: 'eu', quemNome: 'Ana Dona', quantos: null, por: null, ...mais });
/** O produto de um caso, sem nenhuma decisão, com o registro dado. */
const com = (chave: string, e?: Partial<EventoLido> & Pick<EventoLido, 'acao'>): ProdutoConferido => {
  const p = conferido({ ...caso(chave), decisao: null });
  return e ? conferirProduto(p, evento(p, e), [RIO], HOJE) : p;
};

describe('a lista', () => {
  it('o que trava a nota primeiro e, em cada situação, o que mais vende', () => {
    expect(linhasDe(lista())).toEqual([
      'puro', 'smash', 'cafe', 'molho',
      'suco', 'caipi', 'energ', 'vinho',
      'lata', 'long', 'dois', 'agua', 'brownie', 'picole',
      'xburger', 'xsalada', 'batata',
      'combo',
      'chope', 'pudim',
    ]);
  });

  it('sem a venda, a ordem é a do nome', () => {
    expect(linhasDe(lista({}, null)).slice(0, 8)).toEqual(['cafe', 'puro', 'molho', 'smash', 'caipi', 'energ', 'suco', 'vinho']);
  });

  it('cada filtro mostra tantos quantos a contagem dele diz', () => {
    const l = lista();
    expect(totais(l.situacoes)).toEqual({ todos: 20, trava: 4, combina: 4, confirmou: 6, contador: 3, naplica: 1, corrigido: 2 });
    expect(totais(l.campos)).toEqual({ ncm: 2, cfop: 6, csosn: 2, cClassTrib: 11 });
    for (const s of l.situacoes) expect(lista({ situacao: s.chave }).itens).toHaveLength(s.total);
    for (const c of l.campos) expect(lista({ campo: c.chave }).itens).toHaveLength(c.total);
  });

  it('a busca acha pelo nome sem acento, pela categoria, pelo código PDV e pelo código fiscal, com e sem os pontos', () => {
    const busca = (texto: string) => new Set(linhasDe(lista({ busca: texto })));
    expect(busca('agua')).toEqual(new Set(['agua']));
    expect(busca('CERVEJA')).toEqual(new Set(['puro', 'long']));
    expect(busca('sobremesas')).toEqual(new Set(['picole', 'brownie', 'pudim']));
    expect(busca('VINHO')).toEqual(new Set(['vinho']));
    expect(busca('2203')).toEqual(new Set(['puro', 'long', 'chope']));
    expect(busca('2203.00')).toEqual(new Set(['puro', 'long', 'chope']));
    expect(busca('nada disto')).toEqual(new Set());
  });

  it('a contagem das situações segue a busca e o código; a dos códigos, a busca e a situação', () => {
    const l = lista({ busca: 'bebidas', campo: 'cClassTrib', situacao: 'combina' });
    expect(linhasDe(l)).toEqual(['suco', 'caipi', 'energ', 'vinho']);
    expect(totais(l.situacoes)).toMatchObject({ todos: 8, combina: 4, confirmou: 4, trava: 0 });
    expect(totais(l.campos)).toEqual({ ncm: 0, cfop: 0, csosn: 1, cClassTrib: 4 });
  });

  it('a linha traz o de → para pronto; quem não vê valores não recebe o campo da venda', () => {
    const [p] = lista({ busca: 'energetico' }).itens;
    const linha = linhaDaLista(p.p, p.mudancas, vendasDoPrototipo());
    expect(linha).toMatchObject({
      nome: 'Energético 250 ml', categoria: 'Bebidas', situacao: 'combina', rotulo: 'Não combina', trava: false, vendeuNoMes: 121000,
      mudancas: [
        { curto: 'CSOSN', de: '102', deTexto: '102', para: '500', paraTexto: '500' },
        { curto: 'IBS/CBS', de: '200047', deTexto: '200047 (feito na casa)', para: '000001', paraTexto: '000001 (tributação integral)' },
      ],
    });
    expect(linhaDaLista(p.p, p.mudancas, null)).not.toHaveProperty('vendeuNoMes');
  });

  it('o de → para é o do contador quando ele deu outro código, e o da correção no corrigido', () => {
    const textos = (p: ProdutoConferido) => mudancasDoProduto(p).map((m) => `${m.curto} ${m.deTexto} → ${m.paraTexto}`);
    expect(textos(com('smash'))).toEqual(['NCM em branco → escolher']);
    expect(textos(conferido(caso('chope')))).toEqual(['CFOP 5102 → 5405']);
    const suco = com('suco');
    const outro = { ...suco.codigos, cfop: '5102', cClassTrib: '200047' };
    expect(textos(com('suco', { acao: 'respondeu', resposta: 'outro', confirmado: outro }))).toEqual([
      'CFOP 5101 → 5102', 'IBS/CBS 000001 (tributação integral) → 200047 (feito na casa)',
    ]);
  });

  it('"Corrigir os que o contador confirmou" leva os que travam e já foram confirmados, e não os fora de venda', () => {
    const produtos = daLojaDoPrototipo();
    expect(new Set(chaves(confirmadosParaCorrigir(produtos)))).toEqual(new Set(['long', 'lata', 'dois', 'agua', 'picole', 'brownie']));
    const puro = com('puro');
    const confirmado = com('puro', { acao: 'respondeu', resposta: 'certo', confirmado: comAsPropostas(puro.codigos, puro.achados) });
    const foraDeVenda = { ...conferido(caso('long')), aVenda: false };
    expect(chaves(confirmadosParaCorrigir([confirmado, foraDeVenda]))).toEqual(['puro']);
  });
});

describe('de que produto a pessoa fala', () => {
  const achar = (termo: string, produtos = daLojaDoPrototipo()) => chaves(acharProdutos(produtos, termo));

  it('o nome inteiro ou o código vem sozinho; senão, todas as palavras, sem ordem, acento nem caixa', () => {
    expect(achar('  BROWNIE ')).toEqual(['brownie']);
    expect(achar('energ')).toEqual(['energ']); // o código PDV
    expect(achar('limao caipirinha')).toEqual(['caipi']);
    expect(achar('refrigerante')).toEqual(['dois', 'lata']);
    // "Cerveja" também é o nome inteiro de outro produto: vale ele.
    const cerveja = { ...conferido(caso('puro')), id: caso('combo').id, nome: 'Cerveja' };
    expect(achar('cerveja')).toEqual(['puro', 'long']);
    expect(achar('cerveja', [...daLojaDoPrototipo().filter((p) => p.id !== cerveja.id), cerveja])).toEqual(['combo']);
    for (const termo of ['', '   ', 'lasanha', 'cerveja de limão']) expect([termo, achar(termo)]).toEqual([termo, []]);
  });

  it('o que está à venda vem antes, e depois o que faz a nota ser recusada', () => {
    const fora = daLojaDoPrototipo().map((p) => (p.id === caso('puro').id ? { ...p, aVenda: false } : p));
    expect(achar('cerveja', fora)).toEqual(['long', 'puro']);
  });
});

describe('"O que pede você"', () => {
  it('o que faz a nota ser recusada primeiro, com os números da lista', () => {
    expect(resumoDaConferencia(daLojaDoPrototipo(), { presidente: true }, HOJE)).toEqual({
      titulo: 'O que pede você',
      texto: 'Primeiro, o que faz a nota ser recusada.',
      itens: [
        {
          tipo: 'trava', total: 4, situacao: 'trava', botao: 'Ver os 4', titulo: '4 produtos travam a nota',
          texto: 'Smash duplo da casa, Molho especial 50 ml, Cerveja puro malte 600 ml e Café expresso.',
        },
        {
          tipo: 'confirmou', total: 6, situacao: 'confirmou', botao: 'Ver os 6', titulo: 'O contador confirmou 6',
          texto: 'Terça, 22/12. Prontos para corrigir de uma vez.',
        },
        {
          tipo: 'combina', total: 4, situacao: 'combina', botao: 'Ver os 4', titulo: '4 produtos não combinam',
          texto: 'Caipirinha de limão, Energético 250 ml, Vinho tinto, taça e Suco de laranja 400 ml. Ainda não foram ao contador.',
        },
        { tipo: 'contador', total: 3, situacao: 'contador', botao: 'Ver os 3', titulo: '3 esperam o contador', texto: 'Na lista de sexta, 18/12.' },
      ],
    });
  });

  it('um só de cada, e nada', () => {
    const um = [com('smash'), com('vinho'), conferido(caso('xburger')), conferido(caso('long'))];
    const { itens } = resumoDaConferencia(um, { presidente: true }, HOJE);
    expect(itens.map((i) => `${i.titulo} | ${i.texto} | ${i.botao}`)).toEqual([
      '1 produto trava a nota | Smash duplo da casa. | Ver o produto',
      'O contador confirmou 1 | Terça, 22/12. Pronto para corrigir. | Ver o produto',
      '1 produto não combina | Vinho tinto, taça. Ainda não foi ao contador. | Ver o produto',
      '1 espera o contador | Na lista de sexta, 18/12. | Ver o produto',
    ]);
    expect(resumoDaConferencia([], { presidente: true }, HOJE)).toEqual({ titulo: 'O que pede você', texto: 'Nada pede você agora.', itens: [] });
  });

  it('ao gerente, os mesmos números, e quem corrige', () => {
    const gerente = resumoDaConferencia(daLojaDoPrototipo(), { presidente: false }, HOJE);
    expect([gerente.titulo, gerente.texto]).toEqual(['O que está em aberto', 'Quem corrige é o presidente.']);
    expect(gerente.itens).toEqual(resumoDaConferencia(daLojaDoPrototipo(), { presidente: true }, HOJE).itens);
  });
});

describe('o produto aberto', () => {
  it.each<[string, string, string[]]>([
    ['puro', 'A nota com este produto não sai', ['corrigir', 'mandar']],
    ['vinho', 'A nota sai, mas declara errado', ['corrigir', 'mandar', 'nao_se_aplica']],
    ['long', 'O contador confirmou na terça, 22/12', ['corrigir', 'responder', 'nao_se_aplica']],
    ['xburger', 'Com o contador desde sexta, 18/12', ['corrigir', 'responder', 'nao_se_aplica']],
    ['combo', 'Fica como está', ['voltar']],
    ['chope', 'Corrigido em 17/12', []],
  ])('%s: o topo e as ações que valem agora', (chave, titulo, acoes) => {
    const a = aberto(conferido(caso(chave)));
    expect([a.topo.titulo, a.acoes.map((x) => x.chave)]).toEqual([titulo, acoes]);
    expect(!!a.correcao).toBe(acoes.includes('corrigir'));
    // Só o presidente age (FR-3, FR-12).
    expect(aberto(conferido(caso(chave)), [], GERENTE)).toMatchObject({ acoes: [], correcao: null });
  });

  it('o gerente só pede o que ainda não foi a ninguém, e só quando o recado chega ao presidente', () => {
    const acoes = (chave: string, quem: typeof PRESIDENTE) => aberto(conferido(caso(chave)), [], quem).acoes.map((x) => x.chave);
    for (const c of ['puro', 'smash', 'vinho']) {
      expect([c, acoes(c, { ...GERENTE, podePedir: true })]).toEqual([c, ['pedir']]);
      expect([c, acoes(c, { ...GERENTE, podePedir: false })]).toEqual([c, []]);
      expect(acoes(c, { ...PRESIDENTE, podePedir: true })).not.toContain('pedir');
    }
    for (const c of ['long', 'xburger', 'combo', 'chope']) expect([c, acoes(c, { ...GERENTE, podePedir: true })]).toEqual([c, []]);
    expect(podeSerPedido({ situacao: 'trava', aVenda: false })).toBe(false);
  });

  it('hoje × proposto nos quatro códigos, por quê, a norma e o que muda', () => {
    const a = aberto(conferido(caso('puro')));
    expect(a.cabecalhos).toEqual({ antes: 'Hoje', depois: 'Proposto' });
    expect(a.codigos.map((c) => [c.campo, c.antesTexto, c.depoisTexto, c.muda, c.naNota])).toEqual([
      ['ncm', '2203.00.00', 'fica igual', false, null],
      ['cfop', '5102', '5405', true, null],
      ['csosn', '500', 'fica igual', false, null],
      ['cClassTrib', 'Automático', 'fica igual', false, '000001'],
    ]);
    expect(a.porque).toEqual([
      expect.objectContaining({ regra: 'st-cfop', campo: 'cfop', titulo: 'ICMS já pago, com o CFOP errado', norma: 'O CSOSN 500 pede o CFOP 5405', estados: ['RJ'] }),
    ]);
    expect(a.porque[0].fontes.map((f) => f.id)).toEqual(['MOC', 'RJ']);
    expect(a.oQueMuda).toEqual(['A nota com este produto volta a sair.']);
    expect(a.valePara).toBe('Vale para as próximas notas, nas duas lojas. A nota já emitida não muda.');
    expect(a.normasLidasTexto).toBe('Normas lidas em 19/12/2026.');
    expect(a.correcao).toEqual({ de: { ncm: '22030000', cfop: '5102', csosn: '500', cClassTrib: null }, para: { cfop: '5405' }, escolher: [] });
  });

  it('sem o NCM, alguém escolhe: a tela sabe qual código falta', () => {
    const a = aberto(conferido(caso('smash')));
    expect(a.codigos[0]).toMatchObject({ antesTexto: 'Em branco', depois: null, depoisTexto: 'escolher', muda: true, escolher: true, naNota: null });
    expect(a.correcao).toMatchObject({ para: {}, escolher: ['ncm'] });
  });

  it('do corrigido, o que havia antes e o que não conferia', () => {
    const a = aberto(conferido(caso('pudim')));
    expect(a.cabecalhos).toEqual({ antes: 'Antes', depois: 'Depois' });
    expect(a.codigos[3]).toMatchObject({ antesTexto: '000001 (tributação integral)', depoisTexto: '200047 (feito na casa)', muda: true });
    expect(a.porque.map((x) => x.regra)).toEqual(['casa']);
    // A frase do IBS e da CBS, uma vez só, com o aviso de que o valor não muda no Simples (FR-6).
    expect(a.oQueMuda).toEqual([expect.stringMatching(/^No Simples, não muda o valor/)]);
  });

  it('o contador deu outro código: a correção já vai com o dele', () => {
    const vinho = com('vinho');
    const p = com('vinho', { acao: 'respondeu', resposta: 'outro', confirmado: { ...vinho.codigos, ncm: '22042911', cClassTrib: '000001' }, respondidoEm: RESPONDEU_EM });
    const a = aberto(p);
    expect(a.topo.titulo).toBe('O contador deu o código na terça, 22/12');
    expect(a.correcao).toMatchObject({ para: { ncm: '22042911', cClassTrib: '000001' }, escolher: [] });
  });

  it('o contador responde sobre o que não confere, mesmo quando a tabela já mostra o código que ele deu', () => {
    const oQueNaoConfere = (a: ReturnType<typeof aberto>) => a.proposta.map((m) => [m.campo, m.de, m.para]);
    const vinho = com('vinho');
    expect(oQueNaoConfere(aberto(vinho))).toEqual(vinho.achados.map((x) => [x.campo, x.de, x.para]));
    const respondido = com('vinho', { acao: 'respondeu', resposta: 'outro', confirmado: { ...vinho.codigos, ncm: '22042911', cClassTrib: '000001' }, respondidoEm: RESPONDEU_EM });
    expect(aberto(respondido).codigos.filter((c) => c.muda).map((c) => c.campo)).toEqual(['ncm', 'cClassTrib']);
    expect(oQueNaoConfere(aberto(respondido))).toEqual(oQueNaoConfere(aberto(vinho)));
    // Sem o NCM, a proposta diz o campo e que alguém escolhe; do corrigido, não há mais nada a perguntar.
    expect(oQueNaoConfere(aberto(conferido(caso('smash'))))).toEqual([['ncm', null, null]]);
    expect(oQueNaoConfere(aberto(conferido(caso('chope'))))).toEqual([]);
  });

  it('o que trava e está com o contador diz as duas coisas', () => {
    expect(aberto(com('puro', { acao: 'enviado', dia: FOI_EM })).topo.texto).toMatch(/Está com o contador desde sexta, 18\/12\.$/);
    const confirmado = com('puro', { acao: 'respondeu', resposta: 'certo', confirmado: com('puro').codigos, respondidoEm: RESPONDEU_EM });
    expect(aberto(confirmado).topo.texto).toMatch(/O contador confirmou na terça, 22\/12: falta só corrigir\.$/);
  });

  it('por que fica como está, também na linha da lista', () => {
    const combo = conferido(caso('combo'));
    expect(aberto(combo).topo.texto).toBe(POR_QUE_FICA);
    expect(linhaDaLista(combo, [], null).motivo).toBe(POR_QUE_FICA);
    const fica = com('vinho', { acao: 'respondeu', resposta: 'fica' });
    expect([fica.situacao, aberto(fica).topo.texto]).toEqual(['naplica', 'O contador pediu para deixar como está.']);
  });

  describe('o que aconteceu', () => {
    const passos = (p: ProdutoConferido, ...h: EventoGravado[]) => aberto(p, h).aconteceu.map((x) => (x.texto ? `${x.titulo} | ${x.texto}` : x.titulo));

    it('do mais antigo ao mais novo, com quem fez e por onde', () => {
      const p = conferido(caso('long'));
      const foi = gravado(evento(p, { acao: 'enviado', dia: FOI_EM }), { quantos: 9, por: 'whatsapp' });
      const respondeu = gravado(
        evento(p, { acao: 'respondeu', resposta: 'certo', contador: CONTADOR, respondidoEm: '2026-12-21', motivo: 'Confere com a nota do fabricante' }),
        { quemId: 'outra' },
      );
      expect(passos(p, foi, respondeu)).toEqual([
        'Foi ao contador na lista de 9 produtos | Sexta, 18/12, por você, pelo WhatsApp.',
        'O contador confirmou | Segunda, 21/12, por Rita Contadora. Quem marcou: Ana Dona. Confere com a nota do fabricante.',
      ]);
    });

    it('a correção leva o de → para; a pessoa que saiu não some do texto', () => {
      const p = conferido(caso('chope'));
      const { aconteceu } = aberto(p, [gravado(evento(p, { acao: 'corrigido', dia: '2026-12-17', de: { cfop: '5102' }, para: { cfop: '5405' } }), { quemId: null, quemNome: null })]);
      expect(aconteceu).toEqual([
        {
          em: '2026-12-17', titulo: 'Corrigido com o PIN', texto: 'Quinta, 17/12, por outra pessoa.',
          mudancas: [{ campo: 'cfop', curto: 'CFOP', de: '5102', deTexto: '5102', para: '5405', paraTexto: '5405' }],
        },
      ]);
    });

    it('sem registro, o achado é de hoje; com o produto mudado depois, a tela diz por que ele voltou', () => {
      const vinho = com('vinho');
      expect(passos(vinho)).toEqual(['Achado na conferência de hoje']);
      const antiga = gravado(evento(vinho, { acao: 'nao_se_aplica', versao: 'a'.repeat(24), motivo: 'Fica assim.' }));
      expect(passos(vinho, antiga)).toEqual([
        'Marcado como "não se aplica" | Terça, 22/12, por você. Fica assim.',
        'O produto ou a proposta mudou depois | O que está acima não vale mais. Confira de novo.',
      ]);
      expect(passos(vinho, antiga, gravado(evento(vinho, { acao: 'voltou', versao: 'b'.repeat(24) })))).toHaveLength(2);
      expect(passos({ ...vinho, achados: [], situacao: 'certo' })).toEqual([]);
    });
  });
});

describe('ao contador', () => {
  it.each([
    ['Rita Moraes, Contábil Horizonte', 'Rita'], ['Dra. Rita Moraes', 'Rita'], ['Rita  Moraes - Contabilidade', 'Rita'],
    ['Contábil Horizonte', 'Contábil Horizonte'], ['Moraes & Filhos Ltda', 'Moraes & Filhos Ltda'], ['  ', null], [null, null],
  ])('%s: chama de %s', (nome, chamado) => expect(comoChamar(nome)).toBe(chamado));

  it('a mensagem diz de que empresa é e quais produtos', () => {
    const para = { empresa: 'Burger da Praça', contador: { nome: 'Rita Moraes, Contábil Horizonte' } };
    expect(mensagemAoContador(para, ['Vinho tinto, taça', 'Suco de laranja 400 ml'])).toBe(
      'Olá, Rita. Segue a lista de códigos fiscais da empresa Burger da Praça para conferir: Vinho tinto, taça e Suco de laranja 400 ml. ' +
        'Em cada um, o código de hoje, o proposto e a regra. Pode responder na própria planilha: certo, ou qual é o código.',
    );
    expect(mensagemAoContador({ ...para, contador: null }, ['Vinho tinto, taça'])).toMatch(/^Olá\. Segue um produto da empresa Burger da Praça/);
    expect(mensagemAoContador(para, Array.from({ length: 30 }, (_, i) => `Produto ${i + 1}`))).toMatch(/Produto 9 e mais 21\. Em cada um/);
  });

  const PARA = { empresa: 'Burger da Praça', contador: { nome: 'Rita Moraes, Contábil Horizonte' } };

  it('o lembrete diz de quando é a lista e só o que falta responder', () => {
    expect(envioDoLembrete(PARA, { dia: FOI_EM, faltam: ['X-burger da casa', 'Batata frita média'] }, HOJE)).toEqual({
      texto:
        'Olá, Rita. Passando para lembrar da lista de códigos fiscais da empresa Burger da Praça, que foi na sexta, 18/12. ' +
        'Falta a resposta de 2 produtos: X-burger da casa e Batata frita média. Pode responder na própria planilha: certo, ou qual é o código.',
      vaiJunto: 'a mesma planilha da lista',
    });
    expect(envioDoLembrete(PARA, { dia: FOI_EM, faltam: ['Combo'] }, HOJE).texto).toContain('Falta a resposta de 1 produto: Combo.');
  });

  it('com nomes compridos, a mensagem diz menos nomes e cabe inteira na pergunta; a planilha leva todos', () => {
    const compridos = Array.from({ length: 40 }, (_, i) => `Combo família ${i + 1} com refrigerante, batata grande e sobremesa`);
    for (const m of [envioDaLista(PARA, compridos), envioDoLembrete(PARA, { dia: FOI_EM, faltam: compridos }, HOJE)]) {
      expect(m.texto.length).toBeLessThanOrEqual(LETRAS_AO_CONTADOR);
      expect(m.texto).toMatch(/ e mais 3\d\. .*Pode responder na própria planilha: certo, ou qual é o código\.$/);
    }
    expect(envioDaLista(PARA, compridos).vaiJunto).toBe('a planilha com 40 produtos: o código de hoje, o proposto e a regra, sem os valores de venda');
    expect(envioDaLista(PARA, ['Combo']).vaiJunto).toMatch(/^a planilha com 1 produto:/);
  });

  it('a pergunta da bebida e a conta vão com o texto da tela', () => {
    const bebida = envioDaBebida(PARA, { pergunta: 'Como fica a bebida em janeiro?', periodo: { texto: 'de 01 a 21/12' } });
    expect(bebida).toEqual({ texto: 'Olá, Rita. Aqui é da empresa Burger da Praça. Como fica a bebida em janeiro?', vaiJunto: 'a planilha com a venda de cada bebida, de 01 a 21/12' });
    expect(envioDaConta({ mensagem: 'A mensagem da tela.' }).texto).toBe('A mensagem da tela.');
  });

  it('a lista leva o que ninguém perguntou ainda; escolhido, também o que já está com ele', () => {
    const produtos = daLojaDoPrototipo();
    expect(chaves(aPerguntar(produtos, false)).sort()).toEqual(['cafe', 'caipi', 'energ', 'molho', 'puro', 'smash', 'suco', 'vinho']);
    const escolhido = (chave: string) => chaves(aPerguntar([conferido(caso(chave))], true));
    expect([escolhido('xburger'), escolhido('puro')]).toEqual([['xburger'], ['puro']]);
    for (const c of ['long', 'combo', 'chope']) expect([c, escolhido(c)]).toEqual([c, []]);
    expect(aPerguntar(produtos.map((p) => ({ ...p, aVenda: false })), false)).toEqual([]);
  });

  it('as listas que esperam, da mais antiga à mais nova, cada uma com o que ainda falta nela', () => {
    const enviado = (chave: string, lista: number, dia: string) => com(chave, { acao: 'enviado', loteId: uuid(lista), dia });
    const esperam = listasEsperando([
      enviado('xburger', 2, '2026-12-18'), enviado('vinho', 1, '2026-12-14'), enviado('xsalada', 2, '2026-12-18'),
      { ...enviado('caipi', 1, '2026-12-14'), aVenda: false }, conferido(caso('long')), enviado('batata', 0, '2026-12-01'),
    ].map((p) => (p.id === caso('batata').id ? { ...p, ultimo: { ...p.ultimo!, loteId: null } } : p)));
    expect(esperam.map((l) => [l.id, l.dia, chaves(l.faltam)])).toEqual([
      [uuid(1), '2026-12-14', ['vinho']],
      [uuid(2), '2026-12-18', ['xburger', 'xsalada']],
    ]);
  });

  it('a planilha: uma linha por código, na ordem do nome, com a coluna da resposta em branco e sem a venda', () => {
    const daLista = ['smash', 'energ', 'cafe'].map((c) => conferido(caso(c))).map((p) => ({ ...p, proposta: p.achados }));
    const { arquivo, bytes } = planilhaDoContador(daLista, HOJE);
    const [cabecalho, ...linhas] = lerXlsx(bytes);
    expect(arquivo).toBe('conferencia-fiscal-2026-12-22.xlsx');
    expect(cabecalho).toEqual([
      'Produto', 'Código PDV', 'Categoria', 'O que conferir', 'Hoje', 'Proposto', 'Resposta do contador (certo, ou qual é o código)', 'Por quê',
      'Norma', 'NCM no cadastro', 'CFOP no cadastro', 'CSOSN no cadastro', 'IBS/CBS no cadastro',
    ]);
    expect(linhas.map((l) => l.slice(0, 7))).toEqual([
      ['Café expresso', 'CAFE', 'Bebidas', 'CSOSN', '101', '102', ''],
      ['Energético 250 ml', 'ENERG', 'Bebidas', 'CSOSN', '102', '500', ''],
      ['Energético 250 ml', 'ENERG', 'Bebidas', 'Classificação do IBS e da CBS', '200047 (feito na casa)', '000001 (tributação integral)', ''],
      ['Smash duplo da casa', 'SMASH', 'Lanches', 'NCM', 'em branco', 'escolher', ''],
    ]);
    expect(linhas[0][7]).toMatch(/^CSOSN que a nota ao consumidor não aceita\. /);
    expect(linhas[0][8]).toMatch(/Manual de Orientação do Contribuinte/);
    expect(linhas[0].slice(9)).toEqual(['2101.12.00', '5101', '101', 'automático']);
  });
});

describe('as palavras', () => {
  it('o dia, com o ano só quando é outro', () => {
    expect([diaComSemana('2026-12-22', HOJE), diaComSemana('2027-01-04', HOJE)]).toEqual(['terça, 22/12', 'segunda, 04/01/2027']);
    expect([noDia('2026-12-19', HOJE), noDia('2026-12-20', HOJE), noDia('2026-12-21', HOJE)]).toEqual(['no sábado, 19/12', 'no domingo, 20/12', 'na segunda, 21/12']);
  });

  it('a lista de nomes, o plural, o valor e os códigos', () => {
    expect([nomes([]), nomes(['A']), nomes(['A', 'B']), nomes(['A', 'B', 'C', 'D']), nomes(['A', 'B', 'C', 'D', 'E'])]).toEqual(['', 'A', 'A e B', 'A, B, C e D', 'A, B, C e mais 2']);
    expect([plural(1, 'dia', 'dias'), plural(0, 'dia', 'dias')]).toEqual(['1 dia', '0 dias']);
    expect(emReais(1718000).replace(/\s/g, ' ')).toBe('R$ 17.180,00');
    expect([ncmComPontos('21069090'), ncmComPontos('2203')]).toEqual(['2106.90.90', '2203']);
    expect([codigoEscrito('cClassTrib', null), codigoEscrito('csosn', null), codigoEscrito('cClassTrib', '200043')]).toEqual(['automático', 'em branco', '200043']);
  });
});

it('a tabela de apoio cobre cada situação da tela', () => {
  const vistas = new Set<FiltroDeSituacao | 'certo'>(daLojaDoPrototipo().map((p) => p.situacao));
  expect([...vistas].sort()).toEqual(['combina', 'confirmou', 'contador', 'corrigido', 'naplica', 'trava']);
  expect(propostas(com('energ').achados)).toEqual(caso('energ').achados);
});
