// AS REGRAS da conferência fiscal, sem banco: a loja do protótipo, cada regra que ela não mostra, a situação do produto e o que vale para
// qualquer combinação de códigos.
import { codigosDoCadastro } from '../../common/codigos-fiscais';
import { ehDia } from '../../common/regras-escala';
import {
  avaliar, comAsPropostas, contextoDaLoja, contextosDasLojas, entraNoFiltro, FILTROS_DE_SITUACAO, FONTES, fraseDoImposto, podeIrAoContador, REGRAS,
  REGRAS_LIDAS_EM, regraNoEstado, SEM_CONFIGURACAO, situacaoDoProduto, SITUACOES, versaoDoProduto,
  type Contexto, type EventoDoProduto, type ProdutoFiscal,
} from './fiscal-conferencia.regras';
import {
  cadastroDoCaso, caso, CASOS, combinacoes, conferido, daLojaDoPrototipo, HOJE, propostas, QUANTAS_COMBINACOES, RIO, RIO_EM_MARCO, SAO_PAULO,
} from './fiscal-conferencia.teste-spec';

// A grade inteira de códigos leva segundos num PC ocupado: mais folga que os 5 s de fábrica.
jest.setTimeout(60_000);

/** Um prato da casa com tudo certo; cada teste muda só o que interessa. */
const produto = (p: Partial<ProdutoFiscal>): ProdutoFiscal => ({
  nome: 'Produto de teste', ncm: '2106.90.90', cfop: '5101', csosn: '102', cClassTrib: null, fichaId: 'ficha', itemId: null, ...p,
});
const REVENDA = { fichaId: null, itemId: 'item' };
const SEM_LIGACAO = { fichaId: null, itemId: null };
const achadosDe = (p: Partial<ProdutoFiscal>, ...contextos: Contexto[]) => propostas(avaliar(produto(p), contextos.length ? contextos : [RIO]).achados);

describe('a loja do protótipo', () => {
  it.each(CASOS)('$nome: $situacao', (c) => {
    const p = conferido(c);
    expect({ achados: propostas(p.achados), situacao: p.situacao, trava: p.trava }).toEqual({
      achados: c.achados, situacao: c.situacao, trava: c.situacao === 'trava',
    });
  });

  it('a contagem de cada situação é a da tela desenhada', () => {
    const produtos = daLojaDoPrototipo();
    expect(Object.fromEntries(FILTROS_DE_SITUACAO.map((f) => [f, produtos.filter((p) => entraNoFiltro(p, f)).length]))).toEqual({
      todos: 20, trava: 4, combina: 4, confirmou: 6, contador: 3, naplica: 1, corrigido: 2,
    });
  });
});

describe('cada regra que a loja do protótipo não mostra', () => {
  it.each<[string, Partial<ProdutoFiscal>, string[]]>([
    ['o prato com tudo certo', {}, []],
    ['o NCM incompleto', { ncm: '2106.90' }, ['ncm-curto 210690→?']],
    ['o CSOSN fora da lista do Rio', { csosn: '103' }, ['lista-uf 103→102']],
    ['o CFOP fora da lista do Rio, num prato', { cfop: '5910' }, ['lista-uf 5910→5101']],
    ['o CFOP fora da lista do Rio, numa revenda', { ...REVENDA, cfop: '5910' }, ['lista-uf 5910→5102']],
    ['o CFOP fora da lista do Rio, sem dar para dizer de onde o produto vem', { ...SEM_LIGACAO, cfop: '5910' }, ['lista-uf 5910→?']],
    ['o prato com o ICMS já pago', { cfop: '5405', csosn: '500' }, ['casa-st 5405→5101', 'casa-st 500→102']],
    ['a revenda como prato da casa', { ...REVENDA, ncm: '1905.90.90', cfop: '5101' }, ['revenda-cfop 5101→5102']],
    ['a comida sem ficha com a tributação integral', { ...SEM_LIGACAO, cClassTrib: '000001' }, ['comida 000001→200047']],
    ['a classificação que a nota não leva', { cClassTrib: '200043' }, ['cc-fora 200043→200047']],
    ['a revenda com o ICMS já pago e um CSOSN que não existe na nota', { ...REVENDA, ncm: '2202.10.00', cfop: '5405', csosn: '900' }, ['lista-nacional 900→500']],
    // Água, refrigerante e energético a casa compra pronto: a ficha técnica costuma ser só a baixa do estoque. A escolha da loja fica.
    ['o refrigerante com ficha técnica', { ncm: '2202.10.00', cfop: '5102', cClassTrib: '000001' }, []],
    ['a cerveja com ficha técnica como comida da casa', { ncm: '2203.00.00', cfop: '5405', csosn: '500', cClassTrib: '200047' }, ['alcool 200047→000001']],
    // O item do estoque que a loja produz conta como ficha técnica. Em branco, a emissão mandaria "revenda".
    ['o item do estoque feito na loja', { ...REVENDA, itemFeitoNaLoja: true, cfop: '5102' }, ['casa-cfop 5102→5101', 'casa —→200047']],
  ])('%s', (_nome, p, esperado) => expect(achadosDe(p)).toEqual(esperado));

  it('a classificação que a nota não leva só trava quando o grupo já é obrigatório', () => {
    const fora = produto({ cClassTrib: '200043' });
    expect(avaliar(fora, [RIO])).toMatchObject({ trava: false, achados: [{ regra: 'cc-fora', trava: false }] });
    expect(avaliar(fora, [RIO_EM_MARCO])).toMatchObject({ trava: true, achados: [{ regra: 'cc-fora', trava: true }] });
  });

  it('fora do Simples não há CSOSN; na nota do MEI não há classificação', () => {
    expect(achadosDe({ csosn: '900', cfop: '5933' }, { ...RIO, crt: 3 })).toEqual([]);
    expect(achadosDe({ cClassTrib: '000001' }, { ...RIO, crt: 3 })).toEqual(['casa 000001→200047']);
    expect(achadosDe({ cClassTrib: '000001' }, { ...RIO, crt: 4 })).toEqual([]);
  });
});

describe('em que lojas a regra vale', () => {
  it('o IBS e a CBS viram obrigação na nota de verdade do Simples, em 01/03/2027 no fuso do estado', () => {
    const cfg = { uf: ' rj ', crt: 1, ambiente: '1' };
    const [antes, depois] = [new Date('2027-03-01T02:59:00Z'), new Date('2027-03-01T03:30:00Z')];
    expect(contextoDaLoja(cfg, antes)).toEqual({ uf: 'RJ', crt: 1, ibsCbsObrigatorio: false });
    expect(contextoDaLoja(cfg, depois)).toEqual({ uf: 'RJ', crt: 1, ibsCbsObrigatorio: true });
    expect(contextoDaLoja({ ...cfg, uf: 'AM' }, depois).ibsCbsObrigatorio).toBe(false); // em Manaus ainda é 28/02
    expect(contextoDaLoja({ ...cfg, ambiente: '2' }, depois).ibsCbsObrigatorio).toBe(false);
    expect(contextoDaLoja({ ...cfg, crt: 3 }, depois).ibsCbsObrigatorio).toBe(false);
    expect(contextoDaLoja({}, antes)).toEqual(SEM_CONFIGURACAO);
  });

  it('as lojas iguais viram um contexto só, em ordem fixa', () => {
    const agora = new Date('2026-12-22T15:00:00Z');
    const [rio, sp, spNormal] = [{ uf: 'RJ', crt: 1 }, { uf: 'SP', crt: 1 }, { uf: 'SP', crt: 3 }];
    expect(contextosDasLojas([spNormal, sp, rio, { ...rio }], agora).map((c) => `${c.crt}-${c.uf}`)).toEqual(['1-RJ', '1-SP', '3-SP']);
    expect(contextosDasLojas([], agora)).toEqual([SEM_CONFIGURACAO]);
  });

  it('um achado por código, com os estados em que ele vale', () => {
    const { achados } = avaliar(produto({ ncm: null, cfop: '5910' }), [RIO, SAO_PAULO]);
    expect(achados.map((a) => [a.campo, a.regra, a.trava, a.ufs])).toEqual([['ncm', 'ncm', true, ['RJ', 'SP']], ['cfop', 'lista-uf', true, ['RJ']]]);
  });

  it('entre o que não combina num estado e o que trava no outro, vale o que trava', () => {
    const p = produto({ ...REVENDA, ncm: '2202.10.00', cfop: '5405', csosn: '103' });
    expect(avaliar(p, [SAO_PAULO]).achados[0]).toMatchObject({ regra: 'st-csosn', para: '500', trava: false });
    expect(avaliar(p, [SAO_PAULO, RIO]).achados[0]).toMatchObject({ regra: 'lista-uf', para: '500', trava: true, ufs: ['RJ'] });
  });
});

describe('a versão do que a pessoa viu', () => {
  const versao = (nome: string, mais: Partial<ProdutoFiscal>) => {
    const p = produto({ nome, ...mais });
    return versaoDoProduto(nome, codigosDoCadastro(p), avaliar(p, [RIO]).achados);
  };

  it('arrumar o nome ou a pontuação não derruba a resposta; mudar o produto, o código ou a proposta, sim', () => {
    const v = versao('Pão de queijo (un.)', { cfop: '5102' });
    expect(v).toMatch(/^[0-9a-f]{24}$/);
    expect(versao('PAO DE QUEIJO  un', { cfop: '5.102', ncm: '21069090' })).toBe(v);
    const outras = [
      versao('Pão de batata', { cfop: '5102' }),
      versao('Pão de queijo (un.)', { cfop: '5101' }),
      // Os mesmos códigos, e a proposta mudou: a ficha técnica saiu.
      versao('Pão de queijo (un.)', { cfop: '5102', ...SEM_LIGACAO }),
    ];
    expect(new Set([v, ...outras]).size).toBe(4);
  });
});

describe('a situação do produto', () => {
  const situacao = (chave: string, e: Partial<EventoDoProduto> & Pick<EventoDoProduto, 'acao'>) => {
    const c = caso(chave);
    const cadastro = cadastroDoCaso(c);
    const a = avaliar(cadastro, [RIO]);
    const versao = versaoDoProduto(c.nome, codigosDoCadastro(cadastro), a.achados);
    const { situacao: s, andamento } = situacaoDoProduto({ ...a, versao }, { versao, resposta: null, confirmado: null, dia: HOJE, ...e }, HOJE);
    return `${s}/${andamento}`;
  };
  const codigos = { ncm: '22042100', cfop: '5102', csosn: '102', cClassTrib: '200047' };

  it('a decisão de alguém só vale com a versão de agora', () => {
    expect(situacao('vinho', { acao: 'nao_se_aplica' })).toBe('naplica/nenhum');
    expect(situacao('vinho', { acao: 'nao_se_aplica', versao: 'a'.repeat(24) })).toBe('combina/nenhum');
    expect(situacao('vinho', { acao: 'respondeu', resposta: 'certo', versao: 'a'.repeat(24) })).toBe('combina/nenhum');
    expect(situacao('vinho', { acao: 'voltou' })).toBe('combina/nenhum');
  });

  it('o contador confirmou, deu outro código ou pediu para deixar', () => {
    expect(situacao('vinho', { acao: 'enviado' })).toBe('contador/contador');
    expect(situacao('vinho', { acao: 'respondeu', resposta: 'certo' })).toBe('confirmou/confirmou');
    expect(situacao('vinho', { acao: 'respondeu', resposta: 'outro' })).toBe('confirmou/confirmou');
    expect(situacao('vinho', { acao: 'respondeu', resposta: 'fica' })).toBe('naplica/nenhum');
  });

  it('o que faz a nota ser recusada vem antes de tudo, e guarda onde está com o contador', () => {
    expect(situacao('puro', { acao: 'enviado' })).toBe('trava/contador');
    expect(situacao('puro', { acao: 'respondeu', resposta: 'certo' })).toBe('trava/confirmou');
    expect(situacao('puro', { acao: 'nao_se_aplica' })).toBe('trava/nenhum');
  });

  it('o corrigido fica 30 dias na lista', () => {
    expect(situacao('chope', { acao: 'corrigido', dia: '2026-11-22' })).toBe('corrigido/nenhum');
    expect(situacao('chope', { acao: 'corrigido', dia: '2026-11-21' })).toBe('certo/nenhum');
  });

  it('corrigido, e a regra ainda aponta: vale o contador, se foi ele que deu o código', () => {
    expect(situacao('vinho', { acao: 'corrigido', confirmado: codigos })).toBe('corrigido/nenhum');
    expect(situacao('vinho', { acao: 'corrigido', confirmado: codigos, dia: '2026-11-01' })).toBe('naplica/nenhum');
    expect(situacao('vinho', { acao: 'corrigido' })).toBe('combina/nenhum');
  });

  it('o que trava e já foi confirmado aparece nos dois filtros; o que está certo, em nenhum', () => {
    const filtros = (p: Parameters<typeof entraNoFiltro>[0]) => FILTROS_DE_SITUACAO.filter((f) => entraNoFiltro(p, f));
    expect(filtros({ situacao: 'trava', andamento: 'confirmou' })).toEqual(['todos', 'trava', 'confirmou']);
    expect(filtros({ situacao: 'contador', andamento: 'contador' })).toEqual(['todos', 'contador']);
    expect(filtros({ situacao: 'certo', andamento: 'nenhum' })).toEqual([]);
  });

  it('só vai ao contador o que ninguém perguntou nem deixou como está', () => {
    expect(podeIrAoContador({ situacao: 'trava', andamento: 'nenhum' })).toBe(true);
    expect(podeIrAoContador({ situacao: 'combina', andamento: 'nenhum' })).toBe(true);
    expect(podeIrAoContador({ situacao: 'trava', andamento: 'contador' })).toBe(false);
    expect(podeIrAoContador({ situacao: 'naplica', andamento: 'nenhum' })).toBe(false);
    expect(podeIrAoContador({ situacao: 'corrigido', andamento: 'nenhum' })).toBe(false);
  });
});

describe('para qualquer cadastro, em qualquer loja', () => {
  const loja = (uf: string | null, crt: number, ibsCbsObrigatorio = false): Contexto => ({ uf, crt, ibsCbsObrigatorio });
  const LOJAS: Contexto[][] = [
    ...['RJ', 'SP', null].flatMap((uf) => [[loja(uf, 1)], [loja(uf, 1, true)], [loja(uf, 2)], [loja(uf, 3)], [loja(uf, 4)]]),
    [loja('RJ', 1), loja('SP', 1)],
    [loja('RJ', 1, true), loja('SP', 1, true)],
    [loja('RJ', 1), loja('SP', 3)],
    [loja('SP', 1, true), loja('RJ', 4)],
  ];

  it('aplicadas as propostas, nada mais é apontado e a nota sai — menos o que alguém precisa escolher', () => {
    const problemas: string[] = [];
    let vistos = 0;
    for (const p of combinacoes())
      for (const contextos of LOJAS) {
        vistos++;
        const antes = avaliar(p, contextos);
        const depois = avaliar({ ...p, ...comAsPropostas(codigosDoCadastro(p), antes.achados) }, contextos);
        const errado =
          antes.trava !== antes.achados.some((a) => a.trava) ? 'a nota não sai e nenhum achado diz por quê, ou o contrário'
          : antes.achados.some((a) => a.para === a.de && a.para) ? 'propõe o código que já está lá'
          : new Set(antes.achados.map((a) => a.campo)).size !== antes.achados.length ? 'dois achados no mesmo código'
          : depois.achados.some((a) => a.para) ? 'corrigido, ainda propõe outra coisa'
          : depois.trava && antes.achados.every((a) => a.para) ? 'corrigido, a nota continua sem sair'
          : null;
        if (errado) problemas.push(`${errado}: ${JSON.stringify({ p, contextos, antes: propostas(antes.achados), depois: propostas(depois.achados) })}`);
      }
    expect(problemas.slice(0, 5)).toEqual([]);
    expect(vistos).toBe(QUANTAS_COMBINACOES * LOJAS.length);
  });
});

describe('o que cada regra diz', () => {
  it('toda regra tem a frase, a norma e uma fonte com nome', () => {
    for (const r of Object.values(REGRAS)) {
      expect([r.chave, r.titulo.length > 5, r.porque.length > 20, r.norma.length > 10, r.fontes.length > 0]).toEqual([r.chave, true, true, true, true]);
      for (const f of r.fontes) expect(FONTES[f].nome).toBeTruthy();
    }
    expect(ehDia(REGRAS_LIDAS_EM)).toBe(true);
  });

  it('a lista fechada leva o nome do estado; o manual do Rio só é a fonte do Rio', () => {
    expect(regraNoEstado('lista-uf', 'RJ').titulo).toBe('Código que o Rio não aceita');
    expect(regraNoEstado('lista-uf', 'RJ').fontes).toEqual(['RJ', 'MOC']);
    expect(regraNoEstado('lista-uf', 'SP').titulo).toBe('Código que o estado (SP) não aceita');
    expect(regraNoEstado('lista-uf', 'SP').fontes).toEqual(['MOC']);
    expect(regraNoEstado('casa-cfop', 'RJ')).toBe(REGRAS['casa-cfop']);
  });

  it('no Simples, a frase diz que o valor do imposto não muda (FR-6)', () => {
    expect(fraseDoImposto([RIO])).toMatch(/^No Simples, não muda o valor/);
    expect(fraseDoImposto([{ crt: 3 }, RIO])).toMatch(/^No Simples, não muda o valor/);
    expect(fraseDoImposto([{ crt: 3 }])).toMatch(/^Fora do Simples, muda o imposto/);
  });

  it('cada situação da lista tem o nome e a dica', () => {
    for (const f of FILTROS_DE_SITUACAO) expect(SITUACOES[f]).toMatchObject({ rotulo: expect.stringMatching(/\S/), dica: expect.stringMatching(/\S/) });
  });
});
