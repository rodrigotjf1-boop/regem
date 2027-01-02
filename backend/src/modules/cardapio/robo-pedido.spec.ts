import {
  EstadoDaConducao,
  PremioNaConducao,
  acharBairro,
  acharForma,
  bairroForaDaLista,
  querDuasFormas,
  formaDitaNaPorta,
  soOPix,
  acharProduto,
  acharVariacao,
  adicionaisDoItem,
  alterarEscolhas,
  comoDizerOMinimo,
  conducaoDoPedido,
  ehLanche,
  escolhasQueFaltam,
  faltaDaLinha,
  formasDoRobo,
  formasDePagarPorTipo,
  formasSoPeloLink,
  itemQueCompletaOMinimo,
  montarEscolhas,
  nomeDoCliente,
  opcoesDePagamento,
  pedeExtras,
  precisaDeTroco,
  precisaDoMeio,
  premiosParaPerguntar,
  quantidadeDoPedido,
  quantidadeNoNome,
  referenciaDoPedido,
  semTrocoNoTexto,
  sugestoesDeTroco,
  temAdicionalOpcional,
  temOpcao,
  textoDoEndereco,
  valorDoTroco,
  ditoNaFerramenta,
  primeiroDito,
} from './robo-pedido';
import { comoFalarDoUltimo, estavel, formasDaChave, pareceHorarioDoPedido, pixDoPedidoValeAte, respostaNegativa } from './robo-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS REGRAS DO PEDIDO PELO WHATSAPP (Fase 5, F3): achar pelo nome, as escolhas como a tela do produto, a área, o
// pagamento e o troco, e o que falta — sem banco (o fluxo com o banco está em robo-pedido-pg.spec.ts).
const refri = {
  id: 'g-refri',
  nome: 'Escolha o refri',
  min: 1,
  max: 1,
  obrigatorio: true,
  regra: 'uma',
  opcoes: [
    { id: 'o-coca', nome: 'Coca-Cola', precoDelta: 0 },
    { id: 'o-guarana', nome: 'Guaraná', precoDelta: 0 },
    { id: 'o-coca-zero', nome: 'Coca-Cola Zero', precoDelta: 1 },
  ],
};
const adicionais = {
  id: 'g-adic',
  nome: 'Adicionais',
  min: 0,
  max: 3,
  obrigatorio: false,
  regra: 'varias_com_repeticao',
  opcoes: [
    { id: 'o-bacon', nome: 'Bacon extra', precoDelta: 4 },
    { id: 'o-queijo', nome: 'Queijo cheddar', precoDelta: 3 },
  ],
};
const talheres = { id: 'g-talher', nome: 'Talheres?', min: 0, max: 1, regra: 'uma', opcoes: [{ id: 'o-talher', nome: 'Sim', padraoMarcada: true }] };
const MENU: any = {
  loja: { pagamentos: ['pix', 'cartao', 'entrega'], areaModo: 'bairro' },
  bairros: [
    { id: 'b-centro', nome: 'Centro', taxa: 5 },
    { id: 'b-sc', nome: 'São Cristóvão', taxa: 7 },
    { id: 'b-ch', nome: 'Centro Histórico', taxa: 6 },
  ],
  produtos: [
    { id: '11111111-1111-4111-8111-111111111111', nome: 'X-Bacon', precoVenda: 25.9, grupos: [adicionais, talheres], variacoes: [] },
    { id: 'p-trio', nome: 'Trio X-Bacon', precoVenda: 34.9, grupos: [refri], variacoes: [] },
    { id: 'p-xsalada', nome: 'X-Salada', precoVenda: 22, grupos: [adicionais], variacoes: [] },
    { id: 'p-suco', nome: 'Suco natural', precoVenda: 9, grupos: [], variacoes: [{ id: 'v-300', nome: '300 ml', precoVenda: 9 }, { id: 'v-500', nome: '500 ml', precoVenda: 12 }] },
    { id: 'p-pudim', nome: 'Pudim', precoVenda: 8, esgotado: true, grupos: [], variacoes: [] },
  ],
};
const xbacon = MENU.produtos[0];
const trio = MENU.produtos[1];
const suco = MENU.produtos[3];

describe('achar o produto pelo nome', () => {
  it('"x-bacon", "xbacon" e "X bacon" são o X-Bacon — e não o Trio', () => {
    for (const t of ['x-bacon', 'xbacon', 'X bacon', 'X-BACON'])
      expect(acharProduto(MENU, t)).toEqual({ ok: true, produto: xbacon });
    expect(acharProduto(MENU, 'trio xbacon')).toEqual({ ok: true, produto: trio });
  });
  it('pelo id que veio da busca', () => {
    expect(acharProduto(MENU, xbacon.id)).toEqual({ ok: true, produto: xbacon });
  });
  it('vários com as palavras: pergunta qual (com o preço); esgotado: avisa; nada: nenhum', () => {
    const r: any = acharProduto(MENU, 'x');
    expect(r.ok).toBe(false);
    expect(r.motivo).toBe('varios');
    expect(r.opcoes.map((o: any) => o.nome)).toEqual(expect.arrayContaining(['X-Bacon', 'Trio X-Bacon', 'X-Salada']));
    expect(r.opcoes[0].preco).toMatch(/^R\$/);
    expect(acharProduto(MENU, 'pudim')).toMatchObject({ ok: false, motivo: 'esgotado' });
    expect(acharProduto(MENU, 'pizza')).toEqual({ ok: false, motivo: 'nenhum' });
    expect(acharProduto(MENU, '')).toEqual({ ok: false, motivo: 'nenhum' });
  });
  // 3º teste do dono (31/10, ERR-336): "trio 08" por áudio virou o lanche Número 08 — o TRIO 08 está em duas categorias
  // e voltava "mais de um produto com esse nome" com duas opções iguais.
  it('o MESMO produto em duas categorias é um só (fica a cópia com etapas); número com e sem zero, e falado', () => {
    const etapa = { id: 'g-bat', nome: 'Tamanho da batata', min: 1, max: 1, obrigatorio: true, regra: 'uma', opcoes: [{ id: 'o-p', nome: 'Pequena', precoDelta: 0 }] };
    const LOJA: any = {
      produtos: [
        { id: 't08-mais', nome: 'TRIO 08', precoVenda: 32.5, grupos: [], variacoes: [] },
        { id: 't08', nome: 'TRIO 08', precoVenda: 32.5, grupos: [etapa], variacoes: [] },
        { id: 'n08', nome: 'Numero 08', precoVenda: 21.5, grupos: [], variacoes: [] },
        { id: 't01', nome: 'TRIO 01', precoVenda: 28, grupos: [], variacoes: [] },
        { id: 't10', nome: 'TRIO 10', precoVenda: 20, grupos: [], variacoes: [] },
        { id: 'xa', nome: 'X Especial', precoVenda: 30, grupos: [], variacoes: [] },
        { id: 'xb', nome: 'X Especial', precoVenda: 35, grupos: [], variacoes: [] },
      ],
    };
    for (const t of ['trio 08', 'TRIO 8', 'trio oito', 'trio zero oito']) expect(acharProduto(LOJA, t)).toMatchObject({ ok: true, produto: { id: 't08' } });
    expect(acharProduto(LOJA, 'numero 8')).toMatchObject({ ok: true, produto: { id: 'n08' } });
    expect(acharProduto(LOJA, 'trio 1')).toMatchObject({ ok: true, produto: { id: 't01' } });
    // Nome igual e preço diferente: são dois produtos — volta a pergunta, com o id de cada um para o robô usar.
    const r: any = acharProduto(LOJA, 'x especial');
    expect(r).toMatchObject({ ok: false, motivo: 'varios' });
    expect(r.opcoes.map((o: any) => o.id).sort()).toEqual(['xa', 'xb']);
  });
});

describe('a versão e as escolhas (como a tela do produto do cardápio)', () => {
  it('versão: pelo nome; sem escolher, falta (com as opções e o preço); nome errado, nenhuma', () => {
    expect(acharVariacao(suco, '500ml')).toMatchObject({ ok: true, variacao: { id: 'v-500' } });
    expect(acharVariacao(suco, '')).toMatchObject({ ok: false, motivo: 'falta', opcoes: [{ nome: '300 ml' }, { nome: '500 ml' }] });
    expect(acharVariacao(suco, '1 litro')).toMatchObject({ ok: false, motivo: 'nenhuma' });
    expect(acharVariacao(xbacon, 'qualquer')).toEqual({ ok: true, variacao: null });
  });
  it('adicional pelo nome; a etapa sem escolha fica com a marcada do cadastro ("Talheres? Sim")', () => {
    const r = montarEscolhas(xbacon, ['bacon']);
    expect(r).toMatchObject({ naoAchei: [], passouDoLimite: [], faltaEscolher: [] });
    expect(r.complementos).toEqual(['o-bacon', 'o-talher']);
  });
  it('"2x bacon" só onde a etapa aceita repetir; acima do máximo, recusa', () => {
    expect(montarEscolhas(xbacon, ['bacon', 'bacon']).complementos).toEqual(['o-bacon', 'o-bacon', 'o-talher']);
    expect(montarEscolhas(xbacon, ['bacon', 'bacon', 'queijo', 'bacon']).passouDoLimite).toEqual([{ grupo: 'Adicionais', maximo: 3 }]);
    expect(montarEscolhas(trio, ['coca', 'guaraná']).passouDoLimite).toEqual([{ grupo: 'Escolha o refri', maximo: 1 }]);
  });
  it('etapa obrigatória sem escolha: falta (com as opções); o que não existe volta em "não achei"', () => {
    const r = montarEscolhas(trio, []);
    expect(r.faltaEscolher).toEqual([{ grupo: 'Escolha o refri', minimo: 1, maximo: 1, opcoes: ['Coca-Cola', 'Guaraná', 'Coca-Cola Zero (+R$ 1,00)'] }]);
    expect(montarEscolhas(trio, ['coca zero']).complementos).toEqual(['o-coca-zero']);
    expect(montarEscolhas(trio, ['fanta']).naoAchei).toEqual(['fanta']);
  });
  it('C7: a etapa obrigatória com UMA opção só entra sozinha e é avisada; com duas, continua faltando; a versão única também', () => {
    const ponto = { id: 'g-ponto', nome: 'Ponto da carne', min: 1, max: 1, obrigatorio: true, regra: 'uma', opcoes: [{ id: 'o-ponto', nome: 'Ao ponto', precoDelta: 0 }] };
    const molhos = { id: 'g-molho', nome: 'Molhos', min: 2, max: 2, obrigatorio: true, regra: 'varias_com_repeticao', opcoes: [{ id: 'o-maio', nome: 'Maionese', precoDelta: 0 }] };
    const semRepetir = { ...molhos, id: 'g-molho2', regra: 'varias' };
    const burger: any = { id: 'p-b', nome: 'Burger', grupos: [ponto, adicionais] };
    const r = montarEscolhas(burger, ['bacon']);
    expect(r).toMatchObject({ faltaEscolher: [], complementos: ['o-ponto', 'o-bacon'], entrouSozinha: ['Ao ponto (a única opção de Ponto da carne)'] });
    // O que o cliente já escolheu não muda nem é avisado.
    expect(montarEscolhas(burger, ['ao ponto']).entrouSozinha).toEqual([]);
    // Duas iguais numa etapa que repete: completa; na que não repete, uma opção não completa duas — continua faltando.
    expect(montarEscolhas({ id: 'p-m', nome: 'M', grupos: [molhos] }, []).complementos).toEqual(['o-maio', 'o-maio']);
    expect(montarEscolhas({ id: 'p-m2', nome: 'M2', grupos: [semRepetir] }, []).faltaEscolher).toHaveLength(1);
    // Com mais de uma opção (o refri do trio), nada entra sozinho.
    expect(montarEscolhas(trio, [])).toMatchObject({ entrouSozinha: [], faltaEscolher: [{ grupo: 'Escolha o refri' }] });
    // Mudar um item que não tinha a etapa (nasceu depois no cadastro): ela entra sozinha também.
    const alt = alterarEscolhas(burger, ['o-bacon'], [], []);
    expect(alt).toMatchObject({ faltaEscolher: [], entrouSozinha: ['Ao ponto (a única opção de Ponto da carne)'] });
    expect(alt.complementos).toEqual(['o-ponto', 'o-bacon']);
    // A versão única: entra sem o cliente dizer; com duas, falta.
    const umaVersao = { id: 'p-v', nome: 'Suco', variacoes: [{ id: 'v-u', nome: 'Único', precoVenda: 8 }] };
    expect(acharVariacao(umaVersao, '')).toEqual({ ok: true, variacao: umaVersao.variacoes[0] });
    expect(acharVariacao(suco, '')).toMatchObject({ ok: false, motivo: 'falta' });
  });
  it('mudar um item: na etapa de uma escolha só, TROCA; "tirar" sai uma vez; o resto fica', () => {
    expect(alterarEscolhas(trio, ['o-guarana'], ['coca'], []).complementos).toEqual(['o-coca']);
    const r = alterarEscolhas(xbacon, ['o-bacon', 'o-bacon', 'o-talher'], [], ['bacon']);
    expect(r.complementos).toEqual(['o-bacon', 'o-talher']);
    expect(alterarEscolhas(xbacon, ['o-bacon', 'o-talher'], ['queijo'], []).complementos).toEqual(['o-bacon', 'o-queijo', 'o-talher']);
    expect(alterarEscolhas(xbacon, ['o-talher'], [], ['cebola']).naoAchei).toEqual(['cebola']);
  });
  it('o que falta numa linha guardada: a versão e a etapa obrigatória', () => {
    expect(faltaDaLinha(suco, { variacaoId: null, complementos: [] })).toEqual(['a versão (300 ml, 500 ml)']);
    expect(faltaDaLinha(trio, { variacaoId: null, complementos: [] })[0]).toMatch(/^Escolha o refri/);
    expect(faltaDaLinha(trio, { variacaoId: null, complementos: ['o-coca'] })).toEqual([]);
  });
  it('quantidade: inteiro de 1 a 50 (vazio ou 0, como a ferramenta manda quando não muda, = 1)', () => {
    expect(quantidadeDoPedido(undefined)).toBe(1);
    expect(quantidadeDoPedido(0)).toBe(1);
    expect(quantidadeDoPedido('2')).toBe(2);
    for (const v of [-1, 1.5, 51, 'dois']) expect(quantidadeDoPedido(v)).toBeNull();
  });
  it('adicionais em texto separado por vírgula (como a ferramenta do n8n manda)', () => {
    expect(montarEscolhas(xbacon, 'bacon, queijo').complementos).toEqual(['o-bacon', 'o-queijo', 'o-talher']);
    expect(alterarEscolhas(trio, ['o-coca'], 'guaraná', '').complementos).toEqual(['o-guarana']);
  });
  it('F5: a opção copiada com o detalhe ("Bacon extra — +R$ 4,00") — a vírgula do preço não parte o nome', () => {
    expect(montarEscolhas(xbacon, 'Bacon extra — +R$ 4,00, Queijo cheddar — +R$ 3,00').complementos).toEqual(['o-bacon', 'o-queijo', 'o-talher']);
    expect(alterarEscolhas(trio, [], 'Coca-Cola Zero — +R$ 1,00', '').complementos).toEqual(['o-coca-zero']);
  });
});

describe('F5: o que perguntar no item (escolhas, adicionais e observação)', () => {
  it('as etapas obrigatórias que faltam, com TODAS as opções e o preço no detalhe', () => {
    expect(escolhasQueFaltam(trio, { variacaoId: null, complementos: [] })).toEqual([
      { grupo: 'Escolha o refri', versao: false, nomes: ['Coca-Cola', 'Guaraná', 'Coca-Cola Zero'], opcoes: ['Coca-Cola', 'Guaraná', 'Coca-Cola Zero — +R$ 1,00'] },
    ]);
    expect(escolhasQueFaltam(suco, { variacaoId: null, complementos: [] })[0]).toMatchObject({ grupo: 'a versão', versao: true, opcoes: ['300 ml — R$ 9,00', '500 ml — R$ 12,00'] });
    expect(escolhasQueFaltam(trio, { variacaoId: null, complementos: ['o-guarana'] })).toEqual([]);
  });
  it('os adicionais do item (só os opcionais de acrescentar, com o preço; o que já tem sai — o que repete fica com a quantidade)', () => {
    expect(adicionaisDoItem(xbacon)).toEqual(['Bacon extra — +R$ 4,00', 'Queijo cheddar — +R$ 3,00', 'Sim — sem custo']);
    // Caminho A (31/10): o bacon repete — fica na lista com quantos já tem, para tocar de novo.
    expect(adicionaisDoItem(xbacon, ['o-bacon'])).toEqual(['Bacon extra (1) — +R$ 4,00', 'Queijo cheddar — +R$ 3,00', 'Sim — sem custo']);
    // A etapa cheia (no máximo 3): os escolhidos saem; o que não repete ("Sim") sai assim que escolhido.
    expect(adicionaisDoItem(xbacon, ['o-bacon', 'o-bacon', 'o-queijo', 'o-talher'])).toEqual([]);
    expect(adicionaisDoItem(trio)).toEqual([]); // a escolha do refri é obrigatória: não é adicional
  });
  it('lanche pelo nome ou pela categoria pede os extras (mesmo sem adicional); bebida, não', () => {
    expect(ehLanche({ nome: 'X bacon' })).toBe(true);
    expect(ehLanche({ nome: 'TRIO 07' })).toBe(true);
    expect(ehLanche({ nome: 'Número 08' }, 'Hambúrgueres')).toBe(true);
    expect(ehLanche({ nome: 'Coca lata' }, 'Bebidas')).toBe(false);
    expect(pedeExtras(trio)).toBe(true); // trio: a observação
    expect(pedeExtras(suco)).toBe(false);
  });
  it('o cliente já pediu com adicional: os extras não se perguntam (a escolha obrigatória não conta)', () => {
    expect(temAdicionalOpcional(xbacon, 'bacon')).toBe(true);
    expect(temAdicionalOpcional(xbacon, '2 bacon')).toBe(true);
    expect(temAdicionalOpcional(trio, 'coca')).toBe(false);
  });
});

// Caminho A dos adicionais (aprovado pelo dono em 31/10/2026): os botões do WhatsApp são de escolha única — o que repete
// fica na lista com a quantidade, a quantidade dita abre em tantas vezes, e o que a loja não deixa repetir é avisado (antes
// era ignorado calado: o robô dizia "2 ovos" e o pedido ia com 1).
describe('caminho A: adicionais repetidos', () => {
  const molhos = {
    id: 'g-molho',
    nome: 'Molhos',
    min: 0,
    max: 3,
    obrigatorio: false,
    regra: 'varias',
    opcoes: [
      { id: 'o-maio', nome: 'Maionese verde', precoDelta: 1 },
      { id: 'o-ketchup', nome: 'Ketchup', precoDelta: 0 },
    ],
  };
  const fatias = { id: 'g-fatia', nome: 'Extras', min: 0, max: 2, regra: 'varias', opcoes: [{ id: 'o-2fatias', nome: '2 fatias de queijo', precoDelta: 5 }] };
  const burguer: any = { id: 'p-burguer', nome: 'Burguer da casa', precoVenda: 30, grupos: [adicionais, molhos, fatias], variacoes: [] };

  it('a quantidade no nome: "2 ovos", "2x ovo", "2xovo", "dois ovos", "ovo x2", "ovo 2x" (de 1 a 10)', () => {
    for (const t of ['2 ovos', '2x ovos', '2xovos', 'dois ovos', 'duas ovos', 'ovos x2', 'ovos 2x'])
      expect(quantidadeNoNome(t)).toEqual({ quantidade: 2, nome: 'ovos' });
    expect(quantidadeNoNome('ovo')).toBeNull();
    expect(quantidadeNoNome('20 ovos')).toBeNull();
  });

  it('a quantidade dita abre em tantas vezes onde a etapa repete; o nome da opção com número fica inteiro', () => {
    for (const t of ['2 bacon', 'dois bacon', 'bacon x2', '2x bacon extra'])
      expect(montarEscolhas(xbacon, [t]).complementos).toEqual(['o-bacon', 'o-bacon', 'o-talher']);
    expect(montarEscolhas(xbacon, ['4 bacon']).passouDoLimite).toEqual([{ grupo: 'Adicionais', maximo: 3 }]);
    expect(montarEscolhas(burguer, ['2 fatias de queijo']).complementos).toEqual(['o-2fatias']);
    expect(temOpcao(xbacon, '2 bacon')).toBe(true);
  });

  it('o que a etapa NÃO deixa repetir entra uma vez e volta em naoRepete (o robô avisa)', () => {
    const r = montarEscolhas(burguer, ['2 maionese verde', 'ketchup']);
    expect(r.complementos).toEqual(['o-maio', 'o-ketchup']);
    expect(r.naoRepete).toEqual(['Maionese verde']);
    expect(montarEscolhas(burguer, ['maionese verde']).naoRepete).toEqual([]);
    expect(alterarEscolhas(burguer, ['o-maio'], ['maionese verde'], []).naoRepete).toEqual(['Maionese verde']);
    expect(alterarEscolhas(xbacon, ['o-bacon'], ['bacon'], []).naoRepete).toEqual([]);
  });

  it('tocar de novo o adicional da lista ("Bacon extra (1) — +R$ 4,00") põe mais um; "tirar 2" tira dois', () => {
    expect(alterarEscolhas(xbacon, ['o-bacon', 'o-talher'], ['Bacon extra (1) — +R$ 4,00'], []).complementos).toEqual(['o-bacon', 'o-bacon', 'o-talher']);
    expect(alterarEscolhas(xbacon, ['o-bacon', 'o-bacon', 'o-queijo'], [], ['2 bacon']).complementos).toEqual(['o-queijo']);
  });

  it('a pergunta dos extras explica a quantidade entre parênteses e o "2 ovos" no como responder', () => {
    const base: EstadoDaConducao = {
      linhas: [{ linha: 1, produto: 'X-Bacon', faltaEscolher: [], extrasPendentes: true, adicionais: adicionaisDoItem(xbacon, ['o-bacon']) }],
      itensFechados: false,
      sugestao: null,
      tipo: 'retirada',
      tiposAbertos: ['retirada'],
      entrega: null,
      enderecoForaDaArea: false,
      ultimoEndereco: null,
      enderecosSalvos: 0,
      subtotal: 29.9,
      pedidoMinimo: null,
      nome: 'Ana',
      pagamento: null,
      pagamentoServe: false,
      opcoesDePagamento: [],
      total: 29.9,
    };
    const [extras] = conducaoDoPedido(base);
    expect(extras.campo).toBe('extras 1');
    expect(extras.opcoes?.[0]).toBe('Bacon extra (1) — +R$ 4,00');
    expect(extras.pergunta).toContain('O número entre parênteses é quantos ele já pôs: tocar de novo põe mais um.');
    expect(extras.comoResponder).toContain('com a quantidade, ex.: "2 ovos"');
    const sem = conducaoDoPedido({ ...base, linhas: [{ ...base.linhas[0], adicionais: adicionaisDoItem(xbacon) }] })[0];
    expect(sem.pergunta).not.toContain('entre parênteses');
  });
});

describe('a entrega', () => {
  it('bairro igual (sem acento, sem espaço); parecidos; fora da lista', () => {
    expect(acharBairro(MENU, 'centro')).toEqual({ ok: true, bairro: { id: 'b-centro', nome: 'Centro' } });
    expect(acharBairro(MENU, 'sao cristovao')).toEqual({ ok: true, bairro: { id: 'b-sc', nome: 'São Cristóvão' } });
    expect(acharBairro(MENU, 'SaoCristovao')).toEqual({ ok: true, bairro: { id: 'b-sc', nome: 'São Cristóvão' } });
    expect(acharBairro(MENU, 'Histórico')).toEqual({ ok: false, parecidos: ['Centro Histórico'] });
    // A noite de 27/12/2026: o nome de uma ladeira não é "fora da área" — a recusa leva a lista e a pergunta antes do não.
    const fora: any = bairroForaDaLista('Ladeira do Sol', [{ nome: 'Centro' }, { nome: 'Jardim América (Parcial Consultar area)' }, { nome: 'Centro' }, { nome: '' }]);
    expect(fora).toMatchObject({ nomeDito: 'Ladeira do Sol', bairrosAtendidos: ['Centro', 'Jardim América'] });
    expect(fora.antesDeRecusar).toContain('pergunte primeiro, uma vez, em que bairro fica');
    expect(bairroForaDaLista('', [{ nome: 'Centro' }])).toEqual({});
    expect(bairroForaDaLista('Ladeira do Sol', [])).toEqual({}); // sem a lista, a recusa de sempre
    expect(acharBairro(MENU, 'Barra da Tijuca')).toEqual({ ok: false, parecidos: [] });
  });
  it('referência: "não tem" fica marcado como perguntado; o texto do endereço', () => {
    expect(referenciaDoPedido('não tem')).toBe('sem referência');
    expect(referenciaDoPedido('Sem referência')).toBe('sem referência');
    expect(referenciaDoPedido('casa 2, portão azul')).toBe('casa 2, portão azul');
    expect(referenciaDoPedido('')).toBeNull();
    const e: any = { tipo: 'entrega', rua: 'Rua A', numero: '10', bairro: 'Centro', referencia: 'portão azul' };
    expect(textoDoEndereco(e)).toBe('Rua A, 10 · Centro · ref: portão azul');
    expect(textoDoEndereco({ ...e, referencia: 'sem referência' })).toBe('Rua A, 10 · Centro');
  });
  // A noite simulada do atendente (29/11/2026): as ferramentas mandam todos os campos, com "" no que não muda.
  it('o "" da ferramenta é "não disse": o primeiro campo preenchido vale', () => {
    expect(ditoNaFerramenta('')).toBe('');
    expect(ditoNaFerramenta('  ')).toBe('');
    expect(ditoNaFerramenta(undefined)).toBe('');
    expect(ditoNaFerramenta(null)).toBe('');
    expect(ditoNaFerramenta(' Rua A ')).toBe('Rua A');
    expect(ditoNaFerramenta(10)).toBe('10');
    expect(primeiroDito('', 'PROMO10')).toBe('PROMO10');
    expect(primeiroDito(undefined, ' hoje 19:30 ')).toBe('hoje 19:30');
    expect(primeiroDito('PROMO10', 'outro')).toBe('PROMO10');
    expect(primeiroDito('', '  ', undefined)).toBe('');
  });
});

describe('o pagamento', () => {
  it('as formas do robô: o Pix na hora (a loja cobra Pix) e as de pagar na entrega; o cartão online fica no link', () => {
    expect(formasDoRobo(MENU, 'entrega')).toEqual([
      { forma: 'pix', nome: 'Pix', pedeTroco: false },
      { forma: 'entrega', nome: 'Pagar na entrega (dinheiro ou maquininha)', pedeTroco: true },
    ]);
    expect(formasDoRobo(MENU, 'retirada')[1].nome).toBe('Pagar na retirada (dinheiro ou maquininha)');
    expect(formasSoPeloLink(MENU)).toEqual(['Cartão online pelo link']);
    // A loja sem gateway: o menu nem traz a chave `pix` (ERR-581) — o robô não oferece.
    expect(formasDoRobo({ loja: { pagamentos: ['entrega'] } }, 'entrega').map((f) => f.forma)).toEqual(['entrega']);
  });
  it('"dinheiro" e "cartão" caem no pagar na entrega com o MEIO; o nome inteiro da forma não diz qual; "pix" é o Pix na hora (26/11)', () => {
    expect(acharForma(MENU, 'entrega', 'dinheiro')).toEqual({ ok: true, forma: 'entrega', porCartao: false, meio: 'dinheiro' });
    expect(acharForma(MENU, 'entrega', 'cartão de crédito')).toEqual({ ok: true, forma: 'entrega', porCartao: true, meio: 'cartao' });
    expect(acharForma(MENU, 'entrega', 'maquininha')).toEqual({ ok: true, forma: 'entrega', porCartao: true, meio: 'cartao' });
    expect(acharForma(MENU, 'entrega', 'Pagar na entrega (dinheiro ou maquininha)')).toEqual({ ok: true, forma: 'entrega', porCartao: false, meio: null });
    // O pedido do dono: "quero pagar no Pix" pela conversa (escrito ou por áudio) — antes voltava "só pelo link".
    expect(acharForma(MENU, 'entrega', 'pix')).toEqual({ ok: true, forma: 'pix', porCartao: false, meio: null });
    expect(acharForma(MENU, 'entrega', 'quero pagar no pix')).toMatchObject({ ok: true, forma: 'pix' });
    expect(acharForma(MENU, 'entrega', 'Pix — pague agora, pelo código que mandamos')).toMatchObject({ ok: true, forma: 'pix' });
    // Sem o Pix no menu (loja sem gateway), "pix" não serve: o robô oferece as da lista.
    expect(acharForma({ loja: { pagamentos: ['entrega'] } }, 'entrega', 'pix')).toMatchObject({ ok: false, motivo: 'nenhuma', opcoes: ['Dinheiro', 'Cartão na entrega'] });
    expect(acharForma(MENU, 'entrega', 'cheque')).toMatchObject({ ok: false, motivo: 'nenhuma' });
  });
  it('F5: os botões tocados ("Dinheiro", "Cartão na entrega — débito…", "Vale-refeição") e os nomes curtos', () => {
    const m: any = { loja: { pagamentos: ['pix', 'cartao', 'entrega', 'vr'] } };
    expect(opcoesDePagamento(m, 'entrega').map((o) => o.titulo)).toEqual(['Pix', 'Dinheiro', 'Cartão na entrega', 'Vale-refeição']);
    expect(opcoesDePagamento(m, 'retirada').map((o) => o.titulo)).toEqual(['Pix', 'Dinheiro', 'Cartão na retirada', 'Vale-refeição']);
    expect(opcoesDePagamento(m, 'entrega')[0]).toEqual({ titulo: 'Pix', detalhe: 'pague agora, pelo código que mandamos', forma: 'pix', meio: null });
    expect(opcoesDePagamento(m, 'entrega').every((o) => o.titulo.length <= 20)).toBe(true); // cabe no botão da Meta
    expect(acharForma(m, 'entrega', 'Cartão na entrega — débito ou crédito na maquininha')).toEqual({ ok: true, forma: 'entrega', porCartao: true, meio: 'cartao' });
    expect(acharForma(m, 'entrega', 'Vale-refeição')).toEqual({ ok: true, forma: 'vr', porCartao: false, meio: 'cartao' });
    expect(acharForma(m, 'entrega', 'Dinheiro')).toMatchObject({ forma: 'entrega', meio: 'dinheiro' });
  });
  it('B2 da 3ª rodada (02/12): as formas de pagar de cada tipo para o atendente, como saem no fechamento, com o detalhe', () => {
    // O consultar_loja trazia só os códigos ("entrega", "vr") e o atendente dizia "não consigo confirmar o cartão na retirada".
    const m: any = { loja: { pagamentos: ['entrega', 'vr'] } };
    expect(formasDePagarPorTipo(m)).toEqual({
      entrega: ['Dinheiro — pago na entrega', 'Cartão na entrega — débito ou crédito na maquininha', 'Vale-refeição — na maquininha'],
      retirada: ['Dinheiro — pago na retirada', 'Cartão na retirada — débito ou crédito na maquininha', 'Vale-refeição — na maquininha'],
    });
    // O cartão online fica de fora (só pelo link) e sem forma nenhuma a lista vem vazia.
    expect(formasDePagarPorTipo({ loja: { pagamentos: [] } })).toEqual({ entrega: [], retirada: [] });
  });
  it('formas com nome da loja: pelo nome; "cartão" entre débito e crédito pergunta qual', () => {
    const m: any = { loja: { pagamentos: ['Dinheiro', 'Cartão de débito', 'Cartão de crédito', 'Pix'] } };
    expect(acharForma(m, 'entrega', 'pix')).toEqual({ ok: true, forma: 'Pix', porCartao: false, meio: null });
    expect(acharForma(m, 'entrega', 'débito')).toEqual({ ok: true, forma: 'Cartão de débito', porCartao: false, meio: null });
    // só as que servem, e com o motivo próprio: "não está no cardápio" era falso (ERR-2049)
    expect(acharForma(m, 'entrega', 'cartão')).toEqual({ ok: false, motivo: 'qual', opcoes: ['Cartão de débito', 'Cartão de crédito'] });
    expect(acharForma(m, 'entrega', 'dinheiro')).toMatchObject({ forma: 'Dinheiro', meio: 'dinheiro' });
    expect(formasDoRobo(m, 'entrega').find((f) => f.forma === 'Dinheiro')?.pedeTroco).toBe(true);
    expect(formasDoRobo(m, 'entrega').find((f) => f.forma === 'Pix')?.pedeTroco).toBe(false);
  });
  // A noite de 26/12/2026 (ERR-2049): "cartão 20 + dinheiro 25" na loja com crédito e débito voltava "essa forma de pagamento não
  // está no cardápio", e o atendente disse à cliente que a loja não divide o pagamento.
  it('duas formas com "cartão" na loja que tem crédito e débito: pergunta qual e diz que dividir dá; com o nome certo, divide', () => {
    const m: any = { loja: { pagamentos: ['Dinheiro', 'Voucher', 'Cartão de crédito', 'Cartão de débito'] } };
    const r: any = formaDitaNaPorta(m, 'entrega', 'cartão 20 + dinheiro 25');
    expect(r).toMatchObject({ ok: false, motivo: 'qual', opcoes: ['Cartão de crédito', 'Cartão de débito'] });
    expect(r.mensagem).toContain('pergunte ao cliente se é Cartão de crédito ou Cartão de débito');
    expect(r.mensagem).toContain('Pagar em duas formas dá');
    expect(r.mensagem).not.toContain('não está no cardápio');
    // uma forma só: a mesma pergunta, sem falar de dividir
    expect((formaDitaNaPorta(m, 'entrega', 'cartão') as any).mensagem).not.toContain('duas formas');
    expect(formaDitaNaPorta(m, 'entrega', 'cartão de crédito 20 + dinheiro 25')).toMatchObject({
      ok: true,
      partes: [
        { forma: 'Cartão de crédito', meio: 'cartao', valor: 20 },
        { forma: 'Dinheiro', meio: 'dinheiro', valor: 25 },
      ],
    });
    // o que não existe continua "não está no cardápio"
    expect(formaDitaNaPorta(m, 'entrega', 'cheque')).toMatchObject({ ok: false, motivo: 'nenhuma' });
  });
  it('soOPix: o cliente quer o código do Pix; com valor ou com outra forma, é outra coisa', () => {
    for (const t of ['pix', 'Pix de novo', 'manda o código do pix', '2ª via do pix', 'PIX COPIA E COLA']) expect([t, soOPix(t)]).toEqual([t, true]);
    for (const t of ['pix 20 + dinheiro', 'pix 25', 'pix e cartão', 'cartão', 'dinheiro troco 50', '', null]) expect([t, soOPix(t)]).toEqual([t, false]);
  });
  it('pixDoPedidoValeAte: 10 minutos do pedido, na hora de São Paulo; faltando menos de 1 minuto (ou sem a data), não vale', () => {
    const feito = new Date('2026-12-27T01:21:00Z'); // 22h21
    expect(pixDoPedidoValeAte(feito, new Date('2026-12-27T01:24:00Z'))).toBe('22h31');
    expect(pixDoPedidoValeAte(feito.toISOString(), new Date('2026-12-27T01:30:00Z'))).toBe('22h31');
    expect(pixDoPedidoValeAte(feito, new Date('2026-12-27T01:30:01Z'))).toBeNull();
    expect(pixDoPedidoValeAte(null)).toBeNull();
  });
  // C14 (FP-1, FP-7): a forma de pagar na porta dita para o pedido JÁ FEITO, no formato das instruções.
  it('C14: a forma na porta dita — uma forma, com troco, sem troco, duas formas com o resto; o Pix e o "pagar na entrega" sem meio não', () => {
    const m: any = { loja: { pagamentos: ['pix', 'cartao', 'entrega', 'vr'] } };
    expect(formaDitaNaPorta(m, 'entrega', 'cartão')).toEqual({ ok: true, partes: [{ forma: 'entrega', meio: 'cartao', valor: null }] });
    expect(formaDitaNaPorta(m, 'entrega', 'dinheiro troco 100')).toEqual({ ok: true, partes: [{ forma: 'entrega', meio: 'dinheiro', valor: null }], troco: 100 });
    expect(formaDitaNaPorta(m, 'entrega', 'dinheiro troco para R$ 50,00')).toMatchObject({ troco: 50 });
    expect(formaDitaNaPorta(m, 'entrega', 'dinheiro sem troco')).toEqual({ ok: true, partes: [{ forma: 'entrega', meio: 'dinheiro', valor: null }], troco: null });
    expect(formaDitaNaPorta(m, 'entrega', 'vale-refeição')).toEqual({ ok: true, partes: [{ forma: 'vr', meio: 'cartao', valor: null }] });
    expect(formaDitaNaPorta(m, 'entrega', 'cartão 30 + dinheiro troco 50')).toEqual({
      ok: true,
      partes: [
        { forma: 'entrega', meio: 'cartao', valor: 30 },
        { forma: 'entrega', meio: 'dinheiro', valor: null },
      ],
      troco: 50,
    });
    expect(formaDitaNaPorta(m, 'entrega', 'R$ 25,50 no cartão + o resto em dinheiro')).toMatchObject({ ok: true, partes: [{ meio: 'cartao', valor: 25.5 }, { meio: 'dinheiro', valor: null }] });
    expect(formaDitaNaPorta(m, 'entrega', 'pix')).toMatchObject({ ok: false, motivo: 'pix' });
    expect(formaDitaNaPorta(m, 'entrega', 'pagar na entrega')).toMatchObject({ ok: false, motivo: 'meio' });
    expect(formaDitaNaPorta(m, 'entrega', 'cartão + dinheiro')).toMatchObject({ ok: false, motivo: 'valor' });
    expect(formaDitaNaPorta(m, 'entrega', 'cartão 10 + dinheiro 10 + vr 10')).toMatchObject({ ok: false, motivo: 'duas' });
    expect(formaDitaNaPorta(m, 'entrega', 'cheque')).toMatchObject({ ok: false, motivo: 'nenhuma' });
    expect(formaDitaNaPorta(m, 'entrega', '')).toMatchObject({ ok: false, motivo: 'nenhuma' });
    // as opções oferecidas não têm o Pix (não é da porta)
    expect((formaDitaNaPorta(m, 'entrega', 'cheque') as any).opcoes).toEqual(['Dinheiro', 'Cartão na entrega', 'Vale-refeição']);
    // a forma da loja com nome de cartão vai na maquininha; o troco que não se lê fica como "não disse"
    const loja: any = { loja: { pagamentos: ['Dinheiro', 'Cartão de débito', 'Pix'] } };
    expect(formaDitaNaPorta(loja, 'entrega', 'débito')).toEqual({ ok: true, partes: [{ forma: 'Cartão de débito', meio: 'cartao', valor: null }] });
    expect(formaDitaNaPorta(m, 'entrega', 'dinheiro troco xx')).not.toHaveProperty('troco');
  });

  it('C14 P1b: com o Pix agora liberado, "pix" e "pix 20 + dinheiro" viram a parte do Pix; a loja sem Pix e dois Pix, não', () => {
    const m: any = { loja: { pagamentos: ['pix', 'entrega'] } };
    expect(formaDitaNaPorta(m, 'entrega', 'pix', { comPix: true })).toEqual({ ok: true, partes: [{ forma: 'pix', meio: null, valor: null }] });
    expect(formaDitaNaPorta(m, 'entrega', 'pix 20 + dinheiro troco 50', { comPix: true })).toEqual({
      ok: true,
      partes: [
        { forma: 'pix', meio: null, valor: 20 },
        { forma: 'entrega', meio: 'dinheiro', valor: null },
      ],
      troco: 50,
    });
    expect(formaDitaNaPorta(m, 'entrega', 'pix', { comPix: false })).toMatchObject({ ok: false, motivo: 'pix' });
    expect(formaDitaNaPorta({ loja: { pagamentos: ['entrega'] } }, 'entrega', 'pix', { comPix: true })).toMatchObject({
      ok: false,
      motivo: 'pix',
      mensagem: 'A loja não está recebendo Pix agora. Ofereça as formas da lista.',
    });
    expect(formaDitaNaPorta(m, 'entrega', 'pix 10 + pix', { comPix: true })).toMatchObject({ ok: false, motivo: 'duas' });
  });

  it('F5: troco só no dinheiro; "não preciso" em texto; "pagar na entrega" sem meio pergunta dinheiro ou cartão', () => {
    expect(precisaDeTroco({ forma: 'entrega', meio: 'dinheiro', trocoPara: null, semTroco: false })).toBe(true);
    expect(precisaDeTroco({ forma: 'entrega', meio: 'cartao', trocoPara: null, semTroco: false })).toBe(false);
    expect(precisaDeTroco({ forma: 'entrega', meio: 'dinheiro', trocoPara: 100, semTroco: false })).toBe(false);
    expect(precisaDeTroco({ forma: 'Dinheiro', meio: null, trocoPara: null, semTroco: false })).toBe(true);
    expect(precisaDoMeio({ forma: 'entrega', meio: null, trocoPara: null, semTroco: false })).toBe(true);
    expect(precisaDoMeio({ forma: 'entrega', trocoPara: 50, semTroco: false })).toBe(false); // carrinho de antes do F5
    for (const t of ['não preciso', 'Não preciso de troco', 'sem troco', 'tenho trocado', 'nao']) expect(semTrocoNoTexto(t)).toBe(true);
    for (const t of ['100', 'R$ 50', '', 'troco pra 50']) expect(semTrocoNoTexto(t)).toBe(false);
    expect(sugestoesDeTroco(36)).toEqual(['R$ 50', 'R$ 100']);
    expect(sugestoesDeTroco(101)).toEqual(['R$ 150', 'R$ 200']);
    expect(sugestoesDeTroco(600)).toEqual([]);
  });
  it('D4c (G5): o pedido agendado com o Pix online na loja oferece só o Pix — "dinheiro" não serve; sem a marca, como sempre', () => {
    const m: any = { loja: { pagamentos: ['pix', 'cartao', 'entrega', 'vr'] } };
    expect(formasDoRobo(m, 'entrega', true)).toEqual([{ forma: 'pix', nome: 'Pix', pedeTroco: false }]);
    expect(opcoesDePagamento(m, 'entrega', true)).toEqual([{ titulo: 'Pix', detalhe: 'pague agora, pelo código que mandamos', forma: 'pix', meio: null }]);
    expect(acharForma(m, 'entrega', 'Pix — pague agora, pelo código que mandamos', true)).toEqual({ ok: true, forma: 'pix', porCartao: false, meio: null });
    expect(acharForma(m, 'entrega', 'pix', true)).toMatchObject({ ok: true, forma: 'pix' });
    expect(acharForma(m, 'entrega', 'dinheiro', true)).toMatchObject({ ok: false, motivo: 'nenhuma', opcoes: ['Pix'] });
    // Sem o agendado, o Pix é uma das formas (26/11) — e o dinheiro também serve.
    expect(acharForma(m, 'entrega', 'pix')).toMatchObject({ ok: true, forma: 'pix' });
    expect(acharForma(m, 'entrega', 'dinheiro')).toMatchObject({ ok: true, forma: 'entrega', meio: 'dinheiro' });
  });
  it('o valor do troco: "100", "R$ 100,00", "1.000"', () => {
    expect(valorDoTroco('100')).toBe(100);
    expect(valorDoTroco('R$ 100,00')).toBe(100);
    expect(valorDoTroco('1.000')).toBe(1000);
    expect(valorDoTroco('1.000,50')).toBe(1000.5);
    expect(valorDoTroco(50)).toBe(50);
    for (const v of ['', 'cem', '-5', 0]) expect(valorDoTroco(v)).toBeNull();
  });
});

describe('F5: a condução — o que falta, na ordem em que o robô pergunta', () => {
  const linha = (o: Partial<EstadoDaConducao['linhas'][number]> = {}) => ({
    linha: 1,
    produto: 'X-Bacon',
    faltaEscolher: [],
    extrasPendentes: false,
    adicionais: ['Bacon extra — +R$ 4,00'],
    ...o,
  });
  const base: EstadoDaConducao = {
    linhas: [linha()],
    itensFechados: true,
    sugestao: null,
    tipo: 'entrega',
    tiposAbertos: ['entrega', 'retirada'],
    entrega: { tipo: 'entrega', rua: 'Rua A', numero: '10', bairro: 'Centro', bairroId: 'b', referencia: 'portão', lat: null, lng: null, enderecoId: null },
    enderecoForaDaArea: false,
    ultimoEndereco: null,
    enderecosSalvos: 0,
    subtotal: 40,
    pedidoMinimo: 20,
    nome: 'Ana',
    pagamento: { forma: 'entrega', meio: 'dinheiro', trocoPara: 100, semTroco: false },
    pagamentoServe: true,
    opcoesDePagamento: ['Dinheiro — pago na entrega', 'Cartão na entrega — débito ou crédito na maquininha'],
    total: 45,
  };
  const campos = (e: Partial<EstadoDaConducao>) => conducaoDoPedido({ ...base, ...e }).map((f) => f.campo);

  it('completo: nada falta', () => {
    expect(conducaoDoPedido(base)).toEqual([]);
  });

  // A 25ª rodada da avaliação (05/12/2026). B11 (ERR-1458): o atendente chamou a cliente pelo nome do WhatsApp e na vez do nome
  // perguntou "preciso do seu nome para o pedido" — a pergunta daqui não trazia a confirmação da instrução. F3: "só o X-Bacon mesmo" e
  // o Trio oferecido na vez seguinte.
  it('25ª rodada: o nome já usado vira "O pedido sai no nome de…?"; o "só isso" já dito fecha sem a oferta', () => {
    const nome = conducaoDoPedido({ ...base, nome: null }).find((f) => f.campo === 'nome')!;
    expect(nome.pergunta).toContain('O pedido sai no nome de');
    expect(nome.pergunta).toContain('Sim | Outro nome');
    expect(nome.pergunta).toContain('Sem nome conhecido, pergunte');
    const maisAlgo = conducaoDoPedido({ ...base, itensFechados: false, trocaPorTrio: { linha: 1, opcao: 'Trocar pelo Trio X-Bacon — +R$ 9,00' } })[0];
    expect(maisAlgo.campo).toBe('mais_algo');
    expect(maisAlgo.pergunta).toContain('ofereça trocar o lanche pelo trio, uma vez só');
    expect(maisAlgo.pergunta).toContain('Se ele já disse que quer só isso');
    expect(maisAlgo.pergunta).toContain('acao = fechar');
  });
  it('a ordem do dono: escolha obrigatória → extras do item → mais alguma coisa → entrega → referência → mínimo → nome → pagamento → troco', () => {
    const tudo = campos({
      linhas: [linha({ faltaEscolher: [{ grupo: 'Escolha o refri', opcoes: ['Coca-Cola', 'Guaraná'] }], extrasPendentes: true }), linha({ linha: 2, extrasPendentes: true })],
      itensFechados: false,
      entrega: { ...(base.entrega as any), referencia: null },
      subtotal: 15,
      nome: null,
      pagamento: { forma: 'entrega', meio: 'dinheiro', trocoPara: null, semTroco: false },
    });
    // Linha 1: a escolha primeiro (os extras dela só depois); linha 2: os extras. "Mais alguma coisa" só com os itens prontos.
    expect(tudo).toEqual(['linha 1', 'extras 2', 'referencia', 'minimo', 'nome', 'troco']);
    expect(campos({ linhas: [] })[0]).toBe('itens');
    expect(campos({ itensFechados: false })).toEqual(['mais_algo']);
    expect(campos({ itensFechados: false, entrega: null, tipo: null })).toEqual(['mais_algo', 'tipo']);
    expect(campos({ pagamento: null })).toEqual(['pagamento']);
    expect(campos({ pagamento: { forma: 'entrega', meio: null, trocoPara: null, semTroco: false } })).toEqual(['meio']);
    expect(campos({ pagamento: { forma: 'entrega', meio: 'dinheiro', trocoPara: null, semTroco: true } })).toEqual([]);
    expect(campos({ pagamento: { forma: 'entrega', meio: 'cartao', trocoPara: null, semTroco: false } })).toEqual([]);
  });
  it('a escolha leva TODAS as opções e diz como responder; os extras oferecem adicionais, observação e "não"', () => {
    const [esc] = conducaoDoPedido({ ...base, linhas: [linha({ faltaEscolher: [{ grupo: 'Escolha a Bebida', opcoes: ['Coca', 'Fanta', 'Guaraná', 'Sprite', 'Coca Zero', 'Fanta Uva', 'Guaraviton'] }] })] });
    expect(esc.opcoes).toHaveLength(7);
    expect(esc.comoResponder).toContain('acao = escolher, linha = 1');
    const [ext] = conducaoDoPedido({ ...base, linhas: [linha({ extrasPendentes: true })] });
    expect(ext.opcoes).toEqual(['Bacon extra — +R$ 4,00', 'Pôr observação', 'Não, obrigado']);
    expect(ext.comoResponder).toContain('acao = concluir, linha = 1');
  });
  it('"mais alguma coisa?" com a sugestão (uma vez) e o "Não, só isso"', () => {
    const [m] = conducaoDoPedido({ ...base, itensFechados: false, sugestao: { papel: 'bebida', opcoes: ['Coca lata — R$ 6,00'] } });
    expect(m).toMatchObject({ campo: 'mais_algo', opcoes: ['Coca lata — R$ 6,00', 'Não, só isso'] });
    expect(m.pergunta).toContain('uma bebida');
    expect(m.comoResponder).toContain('acao = fechar');
  });
  it('B10 da 15ª rodada (.f72): com o mínimo da entrega em aberto, o "mais alguma coisa?" oferece o item que COMPLETA, não a sugestão que não cobre', () => {
    const minimo = {
      itensFechados: false,
      subtotal: 6,
      sugestao: { papel: 'porcao' as const, opcoes: ['Batata — R$ 9,90'] },
      completaOMinimo: 'X-Salada — R$ 22,90 (o pedido fica R$ 28,90)',
      completaOMinimoOpcao: 'X-Salada — R$ 22,90',
    };
    // O tipo ainda não dito, com a entrega aberta (o caso do B10: "quero só uma coca lata pra entregar").
    const [m] = conducaoDoPedido({ ...base, ...minimo, tipo: null, entrega: null });
    expect(m).toMatchObject({ campo: 'mais_algo', opcoes: ['X-Salada — R$ 22,90', 'Não, só isso'] });
    expect(m.pergunta).toContain('faltam R$ 14,00 do pedido mínimo');
    expect(m.pergunta).toContain('X-Salada — R$ 22,90 (o pedido fica R$ 28,90)');
    expect(m.pergunta).toContain('a retirada não tem mínimo');
    expect(m.opcoes).not.toContain('Batata — R$ 9,90');
    // Já com a entrega: o mesmo.
    expect(conducaoDoPedido({ ...base, ...minimo })[0].opcoes).toEqual(['X-Salada — R$ 22,90', 'Não, só isso']);
    // Na retirada (sem mínimo), ou com o mínimo coberto, ou sem item que complete: a sugestão de sempre.
    expect(conducaoDoPedido({ ...base, ...minimo, tipo: 'retirada', entrega: { tipo: 'retirada' } as any })[0].opcoes).toEqual(['Batata — R$ 9,90', 'Não, só isso']);
    expect(conducaoDoPedido({ ...base, ...minimo, subtotal: 25 })[0].opcoes).toEqual(['Batata — R$ 9,90', 'Não, só isso']);
    expect(conducaoDoPedido({ ...base, ...minimo, completaOMinimo: null, completaOMinimoOpcao: null })[0].opcoes).toEqual(['Batata — R$ 9,90', 'Não, só isso']);
    // A troca pelo trio continua na frente.
    const comTrio = conducaoDoPedido({ ...base, ...minimo, trocaPorTrio: { linha: 1, opcao: 'Trocar pelo TRIO 08 — +R$ 11,00' } })[0];
    expect(comTrio.opcoes).toEqual(['Trocar pelo TRIO 08 — +R$ 11,00', 'X-Salada — R$ 22,90', 'Não, só isso']);
  });
  it('a entrega numa pergunta: o ÚLTIMO endereço, outro ou retirada (decisão do dono); sem endereço salvo, entrega ou retirada', () => {
    const sem = { tipo: null, entrega: null } as const;
    const [e] = conducaoDoPedido({ ...base, ...sem, ultimoEndereco: { n: 2, texto: 'Av. N. Sra. da Penha, 400 · Penha' }, enderecosSalvos: 3 });
    expect(e).toMatchObject({ campo: 'endereco', opcoes: ['Sim, nesse', 'Outro endereço', 'Retirar na loja'] });
    expect(e.pergunta).toContain('Av. N. Sra. da Penha, 400');
    expect(e.comoResponder).toContain('endereco = 2');
    expect(e.comoResponder).toContain('Cadastrar novo endereço');
    // Com um endereço só, "Outro endereço" já pede o novo.
    expect(conducaoDoPedido({ ...base, ...sem, ultimoEndereco: { n: 1, texto: 'Rua B, 20' }, enderecosSalvos: 1 })[0].comoResponder).toContain('peça o endereço novo');
    // A loja que só entrega não oferece a retirada; o cliente que já disse "entrega" também não.
    expect(conducaoDoPedido({ ...base, ...sem, tiposAbertos: ['entrega'], ultimoEndereco: { n: 1, texto: 'Rua B' }, enderecosSalvos: 1 })[0].opcoes).toEqual(['Sim, nesse', 'Outro endereço']);
    expect(conducaoDoPedido({ ...base, entrega: null, ultimoEndereco: { n: 1, texto: 'Rua B' }, enderecosSalvos: 1 })[0].opcoes).toEqual(['Sim, nesse', 'Outro endereço']);
    expect(conducaoDoPedido({ ...base, ...sem })[0]).toMatchObject({ campo: 'tipo', opcoes: ['Entrega', 'Retirar na loja'] });
    expect(conducaoDoPedido({ ...base, ...sem, tiposAbertos: ['retirada'] })[0]).toMatchObject({ campo: 'tipo', opcoes: ['Retirar na loja'] });
    expect(conducaoDoPedido({ ...base, ...sem, tiposAbertos: [] })[0].pergunta).toBe('A loja não está recebendo pedidos agora.');
  });
  it('fora da área; o complemento é pedido com a referência; a retirada não pede endereço nem mínimo; o mínimo diz quanto falta', () => {
    expect(campos({ enderecoForaDaArea: true })[0]).toBe('endereco');
    expect(conducaoDoPedido({ ...base, entrega: { ...(base.entrega as any), referencia: null } })[0].pergunta).toMatch(/complemento \(apto, bloco, casa, fundos\)/);
    expect(campos({ tipo: 'retirada', entrega: { tipo: 'retirada' }, subtotal: 5 })).toEqual([]);
    expect(conducaoDoPedido({ ...base, subtotal: 15 })[0].pergunta).toBe('O pedido mínimo para entrega é R$ 20,00 em itens (faltam R$ 5,00).');
    // B10 da 14ª rodada (.f70): o item que completa o valor vai junto, achado pelo Regem.
    // B10 da 23ª rodada (.f80): uma vez só — a quem já recusou, a retirada (quando a loja tem) ou deixar para depois.
    expect(conducaoDoPedido({ ...base, subtotal: 15, completaOMinimo: 'Batata P — R$ 9,00 (o pedido fica R$ 24,00)' })[0].pergunta).toBe(
      'O pedido mínimo para entrega é R$ 20,00 em itens (faltam R$ 5,00). Sugira este item, que completa o valor, uma vez só: Batata P — R$ 9,00 (o pedido fica R$ 24,00). ' +
        'Se ele já recusou este item na conversa, não ofereça de novo: diga só que sem o mínimo a entrega não sai e ofereça a retirada na loja, que não tem mínimo, ou deixar para depois.',
    );
    const soEntrega = conducaoDoPedido({ ...base, tiposAbertos: ['entrega'], subtotal: 15, completaOMinimo: 'Batata P — R$ 9,00 (o pedido fica R$ 24,00)' })[0].pergunta;
    expect(soEntrega).toContain('não ofereça de novo: diga só que sem o mínimo a entrega não sai e ofereça deixar para depois.');
    expect(soEntrega).not.toContain('retirada');
    // B10 das rodadas de 02/01/2027 (ERR-2209): "a Coca fica guardada aqui na conversa" e, no toque em "Deixar para depois", "cancelei o pedido".
    const minimo = conducaoDoPedido({ ...base, subtotal: 15 })[0].comoResponder;
    expect(minimo).toContain('"Deixar para depois" encerra este pedido, e nada fica reservado: quando ele aceitar, cancelar_pedido');
    // O mesmo no bloco que a IA lê em toda mensagem: o que ele recusou não volta.
    expect(comoDizerOMinimo(true)).toContain('cada saída se oferece uma vez só (o item de completa e a retirada na loja), e o que ele recusou não volta');
    expect(comoDizerOMinimo(false)).not.toContain('retirada');
    for (const r of [true, false]) expect(comoDizerOMinimo(r)).toContain('OPCOES: Pôr mais um item | Deixar para depois. "Deixar para depois" encerra este pedido');
  });
  it('B10 da 14ª rodada (.f70): o item que completa o mínimo — porção ou sobremesa primeiro, o mais barato que cobre, sem o esgotado', () => {
    const p = (nome: string, preco: number, papel: 'bebida' | 'sobremesa' | 'porcao' | null, extra: object = {}) => ({ nome, precoVenda: preco, papel, ...extra });
    const cardapio = [
      p('Coca lata', 6, 'bebida'),
      p('Água', 4, 'bebida'),
      p('Batata P', 9, 'porcao'),
      p('Batata G', 16, 'porcao'),
      p('Brownie', 12, 'sobremesa'),
      p('X-Burguer', 22, null),
    ];
    // Faltam R$ 8,50: a Batata P (R$ 9,00) é a porção mais barata que cobre — a Coca (R$ 6,00) não cobre.
    expect(itemQueCompletaOMinimo(cardapio, 850)).toEqual({ nome: 'Batata P', preco: 9 });
    // Esgotada, vai o próximo que cobre (o Brownie de R$ 12,00, antes da Batata G de R$ 16,00).
    expect(itemQueCompletaOMinimo(cardapio.map((x) => (x.nome === 'Batata P' ? { ...x, esgotado: true } : x)), 850)).toEqual({ nome: 'Brownie', preco: 12 });
    // Nenhuma porção ou sobremesa cobre: o mais barato de qualquer tipo que cobre.
    expect(itemQueCompletaOMinimo(cardapio, 2000)).toEqual({ nome: 'X-Burguer', preco: 22 });
    // Empate no preço: o destaque primeiro.
    expect(itemQueCompletaOMinimo([p('Onion', 10, 'porcao'), p('Mandioca', 10, 'porcao', { destaque: true })], 500)).toEqual({ nome: 'Mandioca', preco: 10 });
    // Nada cobre, nada falta ou preço em texto: nada / o número.
    expect(itemQueCompletaOMinimo(cardapio, 5000)).toBeNull();
    expect(itemQueCompletaOMinimo(cardapio, 0)).toBeNull();
    expect(itemQueCompletaOMinimo([p('Batata P', '9.00' as any, 'porcao')], 850)).toEqual({ nome: 'Batata P', preco: 9 });
  });
  it('D4c (G4): a loja fechada que aceita agendamento pergunta o horário com os livres — também na loja de um tipo só', () => {
    const horarios = ['Hoje 19:00', 'Hoje 19:15', 'Amanhã 12:00'];
    const [h] = conducaoDoPedido({ ...base, tipo: null, entrega: null, tiposAbertos: [], horariosParaAgendar: horarios });
    expect(h).toMatchObject({ campo: 'horario', opcoes: horarios });
    expect(h.comoResponder).toContain('acao = agendar');
    // A loja que só entrega já vem com o tipo: sem tipo aberto, o horário vem antes do endereço.
    expect(conducaoDoPedido({ ...base, tipo: 'entrega', entrega: null, tiposAbertos: [], horariosParaAgendar: horarios })[0].campo).toBe('horario');
    // No máximo 9 opções (cabem na lista do WhatsApp).
    const muitos = Array.from({ length: 14 }, (_, i) => `Hoje 1${i % 10}:00`);
    expect(conducaoDoPedido({ ...base, tipo: null, entrega: null, tiposAbertos: [], horariosParaAgendar: muitos })[0].opcoes).toHaveLength(9);
    // Sem horário livre (ou sem o agendado), a loja fechada diz que não recebe agora; aberta, nada muda.
    expect(conducaoDoPedido({ ...base, tipo: null, entrega: null, tiposAbertos: [], horariosParaAgendar: [] })[0].pergunta).toBe('A loja não está recebendo pedidos agora.');
    expect(conducaoDoPedido({ ...base, horariosParaAgendar: horarios })).toEqual([]);
  });
  it('dinheiro ou cartão; o troco com as notas que cobrem o total e o "não preciso"', () => {
    const [meio] = conducaoDoPedido({ ...base, pagamento: { forma: 'entrega', meio: null, trocoPara: null, semTroco: false } });
    expect(meio.opcoes).toEqual(['Dinheiro', 'Cartão na entrega']);
    const [troco] = conducaoDoPedido({ ...base, total: 36, pagamento: { forma: 'entrega', meio: 'dinheiro', trocoPara: null, semTroco: false } });
    expect(troco).toMatchObject({ campo: 'troco', opcoes: ['R$ 50', 'R$ 100', 'Não preciso de troco'] });
    expect(troco.pergunta).toContain('R$ 36,00');
  });

  // O PRÊMIO DA FIDELIDADE COMO O PLANO DÁ (25/12/2026, ERR-1977). O plano da loja-piloto dá 100% num dos trios marcados; a pergunta
  // dizia "100% OFF em produtos selecionados", e o cliente não sabia que ganhava um trio, nem entre quais.
  const trios = { recompensaTipo: 'percentual_produtos', recompensaValor: 100, recompensaProdutos: ['t1', 't2', 't3'] };
  const noMenu = [
    { id: 't1', nome: 'TRIO 01' },
    { id: 't2', nome: 'TRIO 02' },
    { id: 't3', nome: 'TRIO 10', esgotado: true },
    { id: 'x', nome: 'X-Bacon' },
  ];
  const umTrio = { nome: '1 trio à sua escolha, por nossa conta', escolhaEntre: ['TRIO 01', 'TRIO 02', 'TRIO 10'], conta: trios };
  const item = (produtoId: string, precoUnitario: number, precoSemExtras = precoUnitario) => ({ produtoId, precoUnitario, precoSemExtras, quantidade: 1 });
  const perguntaDoPremio = (premios: PremioNaConducao[]) =>
    conducaoDoPedido({ ...base, beneficios: { premios, cashbackParaUsar: 0, totalComCashback: 0 } })[0];

  it('ERR-1977: a pergunta do prêmio diz o que ele dá e o que sai de graça NESTE pedido', () => {
    const premios = premiosParaPerguntar([umTrio], [item('x', 30), item('t2', 41, 35)], 71, noMenu);
    expect(premios).toEqual([{ nome: umTrio.nome, neste: 'o TRIO 02 sai por conta da loja (−R$ 35,00)', escolhaEntre: ['TRIO 01', 'TRIO 02'] }]);
    expect(perguntaDoPremio(premios)).toMatchObject({
      campo: 'premio',
      pergunta:
        'O cliente tem um prêmio da fidelidade para usar: 1 trio à sua escolha, por nossa conta (neste pedido, o TRIO 02 sai por conta da loja (−R$ 35,00)). ' +
        'Diga o que o prêmio dá, com essas palavras, e pergunte se quer usar neste pedido.',
      opcoes: ['Usar o prêmio — 1 trio à sua escolha, por nossa conta', 'Deixar para depois'],
    });
  });

  it('ERR-1977: sem trio no pedido, a pergunta diz entre quais ele escolhe (só os que não esgotaram); com todos esgotados, não pergunta', () => {
    const premios = premiosParaPerguntar([umTrio], [item('x', 30)], 30, noMenu);
    expect(premios).toEqual([{ nome: umTrio.nome, neste: null, escolhaEntre: ['TRIO 01', 'TRIO 02'] }]);
    expect(perguntaDoPremio(premios).pergunta).toContain('(nenhum deles está no pedido ainda: se quiser usar, ele escolhe um — TRIO 01, TRIO 02)');
    const esgotados = noMenu.map((p) => ({ ...p, esgotado: true }));
    expect(premiosParaPerguntar([umTrio], [item('x', 30)], 30, esgotados)).toEqual([]);
    // A loja com muitos trios: três e quantos sobram, não a lista inteira numa frase.
    const muitos = ['TRIO 01', 'TRIO 02', 'TRIO 03', 'TRIO 04', 'TRIO 05', 'TRIO 06'];
    expect(perguntaDoPremio([{ nome: umTrio.nome, neste: null, escolhaEntre: muitos }]).pergunta).toContain('ele escolhe um — TRIO 01, TRIO 02, TRIO 03 e mais 3)');
  });

  it('ERR-1977: o prêmio em dinheiro diz quanto sai e não fala de produto', () => {
    const cinco = { nome: 'R$ 5,00 de desconto', escolhaEntre: [], conta: { recompensaTipo: 'valor_fixo', recompensaValor: 5 } };
    const premios = premiosParaPerguntar([cinco], [item('x', 30)], 30, noMenu);
    expect(premios).toEqual([{ nome: 'R$ 5,00 de desconto', neste: 'são R$ 5,00 de desconto', escolhaEntre: [] }]);
    expect(perguntaDoPremio(premios).pergunta).toContain('R$ 5,00 de desconto (neste pedido, são R$ 5,00 de desconto)');
  });

  it('ERR-1977: ele quis usar e o trio não está no pedido — o Regem pergunta qual, na hora certa', () => {
    const premioSemProduto = { recompensa: umTrio.nome, opcoes: ['TRIO 01', 'TRIO 02'] };
    const [qual] = conducaoDoPedido({ ...base, premioSemProduto });
    expect(qual).toMatchObject({ campo: 'premio_produto', opcoes: ['TRIO 01', 'TRIO 02', 'Deixar para depois'] });
    expect(qual.pergunta).toContain('O escolhido sai por conta da loja; adicional pago nele continua cobrado.');
    expect(qual.comoResponder).toContain('acao = adicionar, produto = o nome e quantidade = 1');
    expect(qual.comoResponder).toContain('acao = guardar_premio');
    // "Quero usar o meu prêmio" sem nada no pedido: é a primeira pergunta. Com um item no meio, o item termina antes; e o prêmio vem
    // antes do "mais alguma coisa?".
    expect(campos({ linhas: [], premioSemProduto }).slice(0, 2)).toEqual(['premio_produto', 'itens']);
    expect(campos({ linhas: [linha({ extrasPendentes: true })], premioSemProduto })).toEqual(['extras 1', 'premio_produto']);
    expect(campos({ itensFechados: false, premioSemProduto })).toEqual(['premio_produto', 'mais_algo']);
  });

  it('ERR-1977: um produto só não vira pergunta (entra direto); nenhum à venda, o prêmio continua guardado', () => {
    const [um] = conducaoDoPedido({ ...base, premioSemProduto: { recompensa: '1 TRIO 01, por nossa conta', opcoes: ['TRIO 01'] } });
    expect(um.opcoes).toBeUndefined();
    expect(um.comoResponder).toContain('acao = adicionar, produto = TRIO 01 e quantidade = 1');
    expect(um.comoResponder).toContain('acao = guardar_premio');
    const [nenhum] = conducaoDoPedido({ ...base, premioSemProduto: { recompensa: umTrio.nome, opcoes: [] } });
    expect(nenhum.opcoes).toBeUndefined();
    expect(nenhum.pergunta).toContain('nenhum dos produtos dele está à venda agora');
    expect(nenhum.comoResponder).toContain('acao = guardar_premio');
  });

  it('ERR-1978: o desconto cobriu o pedido inteiro — nem forma de pagamento nem troco; o resto se pergunta igual', () => {
    expect(campos({ nadaAPagar: true, pagamento: null })).toEqual([]);
    expect(campos({ nadaAPagar: true, pagamento: { forma: 'entrega', meio: 'dinheiro', trocoPara: null, semTroco: false } })).toEqual([]);
    expect(campos({ nadaAPagar: true, pagamento: null, nome: null })).toEqual(['nome']);
  });
});

describe('F5: a resposta negativa à pergunta dos extras ("Não, obrigado") — não vira observação nem adicional', () => {
  it('negativas reconhecidas; observação de verdade não', () => {
    for (const t of ['Não, obrigado', 'nao obrigada', 'nada', 'Nenhum', 'sem adicional', 'só isso', 'Tá ótimo!', 'não precisa'])
      expect(respostaNegativa(t)).toBe(true);
    for (const t of ['sem cebola', 'não colocar picles', 'bem passado', 'Bacon', '']) expect(respostaNegativa(t)).toBe(false);
  });
});

describe('B11 da 11ª rodada (ERR-1269): o horário do pedido escrito como observação', () => {
  it('o que começa por "agend…" ou é "para <dia> <hora>" é horário; observação de verdade não', () => {
    for (const t of [
      'agendar: sexta 10:00',
      'Agendado para sexta às 10h',
      'agendamento sexta 10:45',
      'para sexta 10:00',
      'Para amanhã às 19h',
      'para sexta-feira, 10h30',
      'para hoje 20:00',
      'Para amanhã às 19 horas',
      'para sábado 20hs',
    ])
      expect([t, pareceHorarioDoPedido(t)]).toEqual([t, true]);
    for (const t of [
      'sem cebola',
      'bem passado',
      'para viagem',
      'para hoje sem maionese',
      'para hoje 2 hambúrgueres bem passados',
      'cortar ao meio para as 2 crianças',
      'ponto da carne: mal passado',
      '',
      null,
    ])
      expect([t, pareceHorarioDoPedido(t)]).toEqual([t, false]);
  });
});

describe('F5: mudança que não muda nada não sobe a versão (o jsonb devolve as chaves em outra ordem)', () => {
  it('JSON estável: mesma coisa, mesma escrita; diferente, diferente', () => {
    expect(estavel({ b: 1, a: [{ y: 2, x: 1 }] })).toBe(estavel({ a: [{ x: 1, y: 2 }], b: 1 }));
    expect(estavel({ a: 1, b: undefined })).toBe(estavel({ a: 1 }));
    expect(estavel({ a: null })).not.toBe(estavel({ a: 1 }));
    expect(estavel([1, 2])).not.toBe(estavel([2, 1]));
  });
});

describe('o último pedido para repetir: sempre com a data (teste do dono, 19/11)', () => {
  it('sem cancelado depois: "o seu último pedido, de 02/09, foi…"', () => {
    const t = comoFalarDoUltimo({ quando: '02/09', itens: ['1x COMBO KIDS'] });
    expect(t).toContain('"O seu último pedido, de 02/09, foi 1x COMBO KIDS. Quer repetir ou fazer outro?"');
    expect(t).not.toContain('chegou a sair');
  });
  it('com os mais novos cancelados: "o último pedido seu que chegou a sair"', () => {
    const t = comoFalarDoUltimo({ quando: '02/09', itens: ['1x COMBO KIDS', '2x Coca lata'], canceladosDepois: 58 });
    expect(t).toContain('"O último pedido seu que chegou a sair, de 02/09, foi 1x COMBO KIDS, 2x Coca lata. Quer repetir ou fazer outro?"');
    expect(t).toContain('os mais novos foram cancelados');
  });
  it('o que o prazo do Pix cancelou há pouco: diz o que houve e oferece refazer igual com outra forma (ERR-2050)', () => {
    const t = comoFalarDoUltimo({ numero: '57', quando: '26/12', itens: ['1x X-Bacon'], venceuNoPix: true });
    expect(t).toContain('O pedido nº 57 (1x X-Bacon) foi cancelado porque o Pix não foi pago no prazo de 10 minutos.');
    expect(t).toContain('acao = repetir');
    expect(t).not.toContain('chegou a sair');
  });
  it('sem a data (pedido sem criado_em): a frase não fica com a vírgula sobrando', () => {
    expect(comoFalarDoUltimo({ quando: '', itens: ['1x X-Bacon'] })).toContain('"O seu último pedido foi 1x X-Bacon.');
  });
});

describe('o nome e o telefone', () => {
  it('nome com letra, até 60', () => {
    expect(nomeDoCliente('  Ana   Maria ')).toBe('Ana Maria');
    expect(nomeDoCliente('123')).toBeNull();
  });
  it('as formas do número no cadastro: com/sem 55 e com/sem o nono dígito', () => {
    expect(formasDaChave('21987654321')).toEqual(['21987654321', '5521987654321', '2187654321', '552187654321']);
    expect(formasDaChave('2133334444')).toEqual(['2133334444', '552133334444']); // fixo: sem nono dígito
  });
});

describe('pagar em duas formas na montagem (a noite de 28/12/2026)', () => {
  it('só as duas ditas e ligadas contam; dúvida entre duas, uma forma só e o nome da forma da loja, não', () => {
    for (const t of ['Pix 20 e o resto em dinheiro', 'pix 20 + dinheiro', 'metade no pix metade no cartão', 'cartão 30 e dinheiro', 'parte no débito, parte no dinheiro', 'quero dividir em duas formas', 'vale e cartão'])
      expect([t, querDuasFormas(t)]).toEqual([t, true]);
    for (const t of ['Pix', 'Dinheiro', 'dinheiro ou cartão', 'Pagar na entrega (dinheiro ou maquininha)', 'cartão de crédito', 'crédito e débito', 'vale refeição no cartão', 'Cartão na entrega', 'dinheiro, troco para 100', '', null])
      expect([t, querDuasFormas(t)]).toEqual([t, false]);
  });
});
