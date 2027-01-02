import { separarOpcoesSoltas } from '../whatsapp/formato-da-resposta';
import { DIAS_DA_LEI } from './dados.regras';
import {
  type RespostaDoPedido, SEM_NOME, anotado, foraDaqui, jaAnotado, lerPedidoDito, nomeDeQuemPede, oferecerOCardapio, perguntarOQue, perguntarSePode, sairDasOfertas, semAnotar,
} from './pela-conversa';

// O que a ferramenta `pedido_dos_dados` do atendente entende e devolve (fase CD4). A regra que não pode falhar: nenhuma resposta diz o que a loja tem da
// pessoa, nem se ela tem cadastro; e só `anotado: true` deixa a IA dizer que anotou.

const TODAS: [string, RespostaDoPedido][] = [
  ['perguntar o que ela quer', perguntarOQue()],
  ['oferecer o cardápio', oferecerOCardapio()],
  ['apagar pela loja', perguntarSePode('apagar', 'cliente')],
  ['a cópia', perguntarSePode('copia', 'cliente')],
  ['corrigir', perguntarSePode('corrigir', 'cliente')],
  ['apagar, de quem mandou ficha', perguntarSePode('apagar', 'candidato')],
  ['anotado', anotado('apagar')],
  ['já anotado', jaAnotado('apagar')],
  ['anotada a cópia', anotado('copia')],
  ['já anotada a cópia', jaAnotado('copia')],
  ['sair das ofertas', sairDasOfertas()],
  ['fora daqui', foraDaqui()],
  ['sem anotar', semAnotar('falha')],
];

describe('o que o cliente pediu, como a IA repassou', () => {
  it.each([
    ['apagar', 'apagar'],
    ['Apagar', 'apagar'],
    ['excluir conta', 'apagar'],
    ['deletar', 'apagar'],
    ['copia', 'copia'],
    ['cópia dos dados', 'copia'],
    ['tirar cópia', 'copia'],
    ['ver', 'copia'],
    ['saber o que tem', 'copia'],
    ['corrigir', 'corrigir'],
    ['atualizar', 'corrigir'],
    ['ofertas', 'ofertas'],
    ['promoção', 'ofertas'],
    ['não receber mais', 'ofertas'],
    ['', null],
    ['versão', null],
    ['outra coisa', null],
    [undefined, null],
  ])('quer %p → %p', (quer, esperado) => expect(lerPedidoDito({ quer }).quer).toBe(esperado));

  it('só o true de verdade diz que a loja faz: o vazio é "não disse"', () => {
    expect(lerPedidoDito({ quer: 'apagar', aLojaFaz: true }).aLojaFaz).toBe(true);
    for (const v of [false, '', 'true', 1, null, undefined]) expect(lerPedidoDito({ quer: 'apagar', aLojaFaz: v }).aLojaFaz).toBe(false);
  });

  it('quem não é candidato nem da equipe é cliente', () => {
    expect(['candidato', 'candidata', 'vaga', 'equipe', 'funcionário', 'ex-funcionário', 'cliente', '', 'dono', undefined].map((quem) => lerPedidoDito({ quem }).quem))
      .toEqual(['candidato', 'candidato', 'candidato', 'equipe', 'equipe', 'equipe', 'cliente', 'cliente', 'cliente', 'cliente']);
  });

  it('o nome: o dito, senão o do perfil, senão um nome neutro; nunca só um desenho, e sem marca escondida', () => {
    expect(nomeDeQuemPede('Bruna Teles', 'bru ✨')).toBe('Bruna Teles');
    expect(nomeDeQuemPede('', 'Bruna T.')).toBe('Bruna T.');
    expect(nomeDeQuemPede('', '✨🌸')).toBe(SEM_NOME);
    expect(nomeDeQuemPede('', '')).toBe(SEM_NOME);
    expect(nomeDeQuemPede('B', undefined)).toBe(SEM_NOME);
    expect(lerPedidoDito({ nome: 'Bruna\nTeles\u200b' }).nome).toBe('Bruna Teles');
    expect(nomeDeQuemPede('', 'x'.repeat(300))).toHaveLength(120);
  });
});

describe('o que volta para a IA', () => {
  it.each(TODAS)('%s: nada sobre o cadastro nem sobre o que a loja tem, e nenhum pedido de documento, foto ou código', (_nome, r) => {
    const dito = r.paraOCliente ?? '';
    expect(dito).not.toMatch(/cadastr|achamos|achei|encontr|document|foto|CPF|senha/i);
    expect(dito).not.toMatch(/apaguei|apagamos|foram apagad/i);
    expect(r.orientacao.length).toBeGreaterThan(20);
  });

  it('só está anotado quando gravou: agora ou antes', () => {
    expect(TODAS.filter(([, r]) => r.anotado).map(([n]) => n)).toEqual(['anotado', 'já anotado', 'anotada a cópia', 'já anotada a cópia']);
    expect(TODAS.filter(([, r]) => !r.ok).map(([n]) => n)).toEqual(['fora daqui', 'sem anotar']);
    for (const [, r] of TODAS.filter(([, x]) => !x.anotado)) expect(`${r.paraOCliente ?? ''}`).not.toMatch(/\banotei\b|está anotado/i);
  });

  it('o prazo dito é o da lei', () => {
    expect(DIAS_DA_LEI).toBe(15);
    for (const r of [oferecerOCardapio(), perguntarSePode('copia', 'cliente'), anotado('apagar'), anotado('copia'), jaAnotado('copia')]) expect(r.paraOCliente).toContain('em até 15 dias');
  });

  // E9 da avaliação de 02/01/2027 (ERR-2200): "pode confirmar que vou receber a cópia?" ouviu "não consigo confirmar", quatro vezes.
  it('a cópia é entregue, e a IA sabe dizer que sim em toda volta; quem quer apagar não ouve de cópia', () => {
    for (const r of [perguntarSePode('copia', 'cliente'), anotado('copia')]) expect(r.paraOCliente).toContain('entrega a cópia do que tiver no seu nome, ou diz que não tem nada');
    for (const r of [perguntarSePode('copia', 'cliente'), anotado('copia'), jaAnotado('copia')]) {
      expect(r.orientacao).toContain('responda que sim');
      expect(r.orientacao).toContain('impressa na loja ou por um link que abre com um código');
      expect(r.orientacao).toContain('Nunca diga que não consegue confirmar');
    }
    for (const r of [perguntarSePode('apagar', 'cliente'), perguntarSePode('corrigir', 'cliente'), anotado('apagar'), jaAnotado('corrigir')]) expect(JSON.stringify(r)).not.toContain('cópia');
  });

  // A mesma E9, na rodada seguinte: "vocês vão conferir como que é eu?" ouviu "não tenho os detalhes", e a equipe foi chamada à toa.
  it('como a loja confere quem é vai em todo pedido que ela anota (CD-4): o código no telefone do cadastro, ou o documento visto na loja', () => {
    const comALoja = (['apagar', 'copia', 'corrigir'] as const).flatMap((q) => [perguntarSePode(q, 'cliente'), anotado(q), jaAnotado(q)]);
    for (const r of comALoja) {
      expect(r.orientacao).toContain('um código para o telefone do cadastro, ou pede para ver um documento com foto na loja, sem tirar foto dele');
      expect(r.orientacao).toContain('Pela conversa ninguém pede documento, foto nem senha');
    }
    for (const r of [oferecerOCardapio(), sairDasOfertas(), foraDaqui(), semAnotar('falha')]) expect(r.orientacao).not.toContain('telefone do cadastro');
  });

  it('a oferta do cardápio leva o caminho inteiro, o que fica guardado e a escolha; o link vai no fim, sem opções', () => {
    const r = oferecerOCardapio();
    expect(r).toMatchObject({ ok: true, anotado: false, oferece: 'cardapio' });
    for (const parte of ['Sua conta', 'Perfil', 'Excluir conta', 'Chega um código neste número', 'A nota fiscal fica guardada', 'prefere que a loja faça?']) expect(r.paraOCliente).toContain(parte);
    expect(r.orientacao).toContain('o endereço que veio em link');
    expect(r.orientacao).toContain('Não ponha OPCOES');
    expect(r.orientacao).toContain('aLojaFaz = true');
  });

  it('as opções das perguntas cabem nos botões do WhatsApp (20 letras), e quem vai escrever não recebe opção', () => {
    const opcoes = (r: RespostaDoPedido) => separarOpcoesSoltas(`${r.paraOCliente}\n${/OPCOES: [^.]+/.exec(r.orientacao)?.[0] ?? ''}`).opcoes;
    expect(opcoes(perguntarOQue()).map((o) => o.titulo)).toEqual(['Apagar os dados', 'Uma cópia', 'Corrigir']);
    expect(opcoes(perguntarSePode('copia', 'cliente')).map((o) => o.titulo)).toEqual(['Pode anotar', 'Agora não']);
    for (const r of [perguntarOQue(), perguntarSePode('copia', 'cliente'), perguntarSePode('apagar', 'cliente')])
      for (const o of opcoes(r)) expect(o.titulo.length).toBeLessThanOrEqual(20);
    expect(perguntarSePode('corrigir', 'cliente').orientacao).toContain('sem OPCOES');
  });

  it('a nota fiscal só entra na conversa de quem compra: para candidato e equipe quem diz o que fica é a loja', () => {
    expect(perguntarSePode('apagar', 'cliente').paraOCliente).toContain('nota fiscal');
    for (const quem of ['candidato', 'equipe'] as const) expect(perguntarSePode('apagar', quem).paraOCliente).not.toContain('nota fiscal');
  });

  it('não quer mais receber: é o SAIR, e nada vira pedido', () => {
    const r = sairDasOfertas();
    expect(r.paraOCliente).toContain('responda só SAIR');
    expect(r.orientacao).toContain('não diga que já saiu');
  });

  it('sem anotar, a orientação é a equipe, e nunca dizer que chamou sem dar certo', () => {
    for (const r of [foraDaqui(), semAnotar('falha'), semAnotar('indisponivel'), semAnotar('muitas_vezes')]) {
      expect(r.paraOCliente).toBeUndefined();
      expect(r.orientacao).toContain('chamar_atendente');
      expect(r.orientacao).toContain('só diga que chamou se der certo');
    }
  });
});
