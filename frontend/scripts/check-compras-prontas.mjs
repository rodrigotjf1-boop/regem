// Confere as COMPRAS PRONTAS do lado da tela (`src/lib/compras-prontas.ts` e `src/lib/api-compras-prontas.ts`; protótipo
// `regem-compras-e-fornecedores`, CF-1 a CF-15) contra o servidor (`backend/src/modules/compras-prontas`): os campos de cada resposta e
// quais podem vir vazios (V74, ERR-1919), o corpo exato de cada envio (V100, V158), as listas dos ajustes e das situações, quem vê. E as
// regras puras: a faixa de cima de Estoque › Pedidos, a quantidade que a pessoa escreve, a marca que vai, os ajustes e a entrega.
// Uso: npm run check:compras-prontas
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const lib = join(aqui, '..', 'src', 'lib');
const porta = join(aqui, '..', '..', 'backend', 'src', 'modules', 'compras-prontas');
const tmp = mkdtempSync(join(tmpdir(), 'check-compras-prontas-'));

const ler = (arquivo) => ts.createSourceFile(arquivo, readFileSync(arquivo, 'utf8'), ts.ScriptTarget.ES2022, true);
/** Os `type` de vários arquivos, pelo nome. */
const tiposDe = (...arquivos) => new Map(arquivos.flatMap((a) => ler(a).statements.filter(ts.isTypeAliasDeclaration).map((t) => [t.name.text, t.type])));
const nulo = (t) => ts.isLiteralTypeNode(t) && t.literal.kind === ts.SyntaxKind.NullKeyword;
const textos = (t) => (ts.isUnionTypeNode(t) ? [...t.types] : [t]).filter((x) => ts.isLiteralTypeNode(x) && ts.isStringLiteral(x.literal)).map((x) => x.literal.text);

/** Os campos de um tipo, abertos até as folhas: ".entrega.dia", ".limite.hora?" (pode vir nulo), ".itens[].nome". */
function campos(tipo, tipos, onde = '') {
  if (ts.isParenthesizedTypeNode(tipo) || ts.isTypeOperatorNode(tipo)) return campos(tipo.type, tipos, onde);
  if (ts.isArrayTypeNode(tipo)) return campos(tipo.elementType, tipos, `${onde}[]`);
  if (ts.isTypeLiteralNode(tipo)) return tipo.members.flatMap((m) => campos(m.type, tipos, `${onde}.${m.name.text}`));
  if (ts.isIntersectionTypeNode(tipo)) return tipo.types.flatMap((t) => campos(t, tipos, onde));
  if (ts.isUnionTypeNode(tipo)) {
    const cheios = tipo.types.filter((t) => !nulo(t));
    const lugar = cheios.length < tipo.types.length ? `${onde}?` : onde;
    return cheios.length === 1 ? campos(cheios[0], tipos, lugar) : [lugar];
  }
  if (ts.isTypeReferenceNode(tipo)) {
    const nome = tipo.typeName.getText();
    const [de, quais] = tipo.typeArguments ?? [];
    if (nome === 'Pick') return textos(quais).map((c) => `${onde}.${c}`);
    if (nome === 'Omit') return campos(de, tipos, onde).filter((c) => !textos(quais).includes(c.slice(onde.length + 1).split(/[.?[]/)[0]));
    // A lista de situações e o que vem de outro arquivo contam como folha.
    if (tipos.has(nome) && !textos(tipos.get(nome)).length) return campos(tipos.get(nome), tipos, onde);
  }
  return [onde];
}
const camposDe = (tipos, nome) => {
  assert.ok(tipos.has(nome), `o tipo ${nome} não foi achado`);
  return campos(tipos.get(nome), tipos).sort();
};

/** Os valores de um `export const NOME = [...]`. */
function listaDe(arquivo, nome) {
  for (const n of ler(arquivo).statements.filter(ts.isVariableStatement))
    for (const d of n.declarationList.declarations) {
      if (d.name.getText() !== nome) continue;
      const i = ts.isAsExpression(d.initializer) ? d.initializer.expression : d.initializer;
      return i.elements.map((e) => (ts.isNumericLiteral(e) ? Number(e.text) : e.text));
    }
  throw new Error(`${nome} não está em ${arquivo}`);
}
/** Os campos de um DTO, com os do que ele estende. */
function camposDoDto(classe) {
  const c = ler(join(porta, 'dto', 'compras-prontas.dto.ts')).statements.find((n) => ts.isClassDeclaration(n) && n.name?.text === classe);
  assert.ok(c, `${classe} não está nos DTOs`);
  const mae = c.heritageClauses?.[0]?.types[0].expression.getText();
  return [...(mae ? camposDoDto(mae) : []), ...c.members.filter(ts.isPropertyDeclaration).map((m) => m.name.getText())].sort();
}

let casos = 0;
const caso = async (nome, conferir) => {
  try {
    await conferir();
  } catch (e) {
    e.message = `${nome}: ${e.message}`;
    throw e;
  }
  casos++;
};
const semNbsp = (s) => String(s).replace(/\u00a0|\u202f/g, ' ');

try {
  const montar = (nome, trocar = (t) => t) =>
    writeFileSync(join(tmp, `${nome}.mjs`), trocar(ts.transpileModule(readFileSync(join(lib, `${nome}.ts`), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText));
  montar('compras-prontas');
  montar('api-compras-prontas', (t) => t.replace(/from '\.\/api'/, "from './api-de-mentira.mjs'"));
  writeFileSync(
    join(tmp, 'api-de-mentira.mjs'),
    `export class ApiError extends Error { constructor(o) { super(o.message); Object.assign(this, o); } }
export const chamadas = [];
export const responder = { com: () => ({}) };
const chamar = (metodo) => (caminho, corpo) => { chamadas.push({ metodo, caminho, corpo }); return Promise.resolve().then(() => responder.com(caminho)); };
export const api = { get: chamar('GET'), post: chamar('POST') };`,
  );
  const abrir = (nome) => import(pathToFileURL(join(tmp, `${nome}.mjs`)).href);
  const c = await abrir('compras-prontas');
  const { apiCompras, lerComprasDisponiveis } = await abrir('api-compras-prontas');
  const { ApiError, chamadas, responder } = await abrir('api-de-mentira');

  // ── a tela e a porta falam da mesma coisa ──

  await caso('cada resposta tem os mesmos campos dos dois lados, e os mesmos podem vir nulos', () => {
    const daTela = tiposDe(join(lib, 'compras-prontas.ts'));
    const doServidor = tiposDe(...['pedidos-prontos.telas.ts', 'pedidos-prontos.service.ts', 'o-que-falta.leitura.ts', 'precos.telas.ts', 'preco-do-insumo.ts', 'preco-do-insumo.textos.ts'].map((a) => join(porta, a)));
    for (const nome of ['ListaDosProntos', 'PedidoNaGaveta', 'ListaDosPrecos', 'PrecoNaGaveta', 'ProdutoProposto'])
      assert.deepEqual(camposDe(daTela, nome), camposDe(doServidor, nome), nome);
    // A comparação abriu os tipos até o fundo: sem isto, dois nomes iguais passariam sem ninguém olhar dentro.
    const gaveta = camposDe(daTela, 'PedidoNaGaveta');
    for (const f of ['.itens[].marcas[]', '.limite.hora?', '.fornecedor.telefone?', '.quemMexeu?.quando']) assert.ok(gaveta.includes(f), `${f} em ${gaveta}`);
    assert.ok(!gaveta.includes('.produtos[]'));
    assert.ok(camposDe(daTela, 'PrecoNaGaveta').includes('.pratos?.linhas[].custo.antes'));
    assert.deepEqual(textos(daTela.get('SituacaoDoPreco')), textos(doServidor.get('Situacao')));
    assert.deepEqual(textos(daTela.get('FonteDoMercado')), listaDe(join(porta, 'conab.ts'), 'FONTES'));
  });

  await caso('as escolhas dos ajustes, o teto da quantidade e quem vê são os da porta', () => {
    const dto = join(porta, 'dto', 'compras-prontas.dto.ts');
    for (const nome of ['JANELAS', 'PONTOS', 'ALTAS']) assert.deepEqual([...c[nome]], listaDe(dto, nome), nome);
    assert.match(readFileSync(dto, 'utf8'), new RegExp(`MAX_EMBALAGENS = ${String(c.MAX_EMBALAGENS).replace(/(\d)(?=(\d{3})+$)/g, '$1_')};`));
    const papeis = /@Roles\(([^)]*)\)\s*\r?\n@RequirePerm\('estoque', 'ver'\)/.exec(readFileSync(join(porta, 'compras-prontas.controller.ts'), 'utf8'))?.[1];
    // O suporte entra como gerente no guarda.
    assert.deepEqual([...c.VEEM_AS_COMPRAS], [...papeis.matchAll(/'(\w+)'/g)].map((m) => m[1]).concat('suporte'));
    assert.deepEqual(['execucao', null].map(c.veAsCompras), [false, false]);
  });

  await caso('cada envio leva só os campos que a porta lê, no endereço dela', async () => {
    const doControlador = readFileSync(join(porta, 'compras-prontas.controller.ts'), 'utf8');
    const rotas = [...doControlador.matchAll(/@(Get|Post)\('([^']+)'\)/g)].map((m) => `${m[1].toUpperCase()} /compras-prontas/${m[2].replace(/:\w+/g, 'x')}`);
    const chamou = async (fazer) => {
      chamadas.length = 0;
      await fazer();
      const [{ metodo, caminho, corpo }] = chamadas;
      assert.ok(rotas.includes(`${metodo} ${caminho.split('?')[0]}`), `${metodo} ${caminho} não é uma rota da porta`);
      return { caminho, corpo };
    };
    const leva = async (dto, corpoEsperado, fazer) => {
      const { corpo } = await chamou(fazer);
      assert.deepEqual(corpo, corpoEsperado);
      const daPorta = camposDoDto(dto);
      for (const campo of Object.keys(corpo)) assert.ok(daPorta.includes(campo), `${campo} não está em ${dto}`);
    };
    const itens = [{ itemId: 'i', embalagens: 2 }];
    await leva('QuantidadesDto', { versao: 3, itens }, () => apiCompras.mudarQuantidades('x', 3, itens));
    assert.deepEqual([camposDoDto('QuantidadesDto'), camposDoDto('QuantoDoItem')], [['itens', 'versao'], ['embalagens', 'itemId']]);
    await leva('VoltarDto', { versao: 3 }, () => apiCompras.voltar('x', 3));
    await leva('AbrirDto', { versao: 3 }, () => apiCompras.abrir('x', 3, []));
    await leva('AbrirDto', { versao: 3, marcas: [{ itemId: 'i', marca: 'Azul' }] }, () => apiCompras.abrir('x', 3, [{ itemId: 'i', marca: 'Azul' }]));
    assert.deepEqual(camposDoDto('MarcaDoItem'), ['itemId', 'marca']);
    await leva('LigarAoMercadoDto', { fonte: 'ceasa', chave: 'tomate' }, () => apiCompras.ligarAoMercado('x', { fonte: 'ceasa', chave: 'tomate' }));
    await leva('LigarAoMercadoDto', { fonte: null }, () => apiCompras.ligarAoMercado('x', { fonte: null }));
    await leva('DePropositoDto', { vale: true }, () => apiCompras.deProposito('x', true));
    await leva('AjustesDasComprasDto', { janelaSemanas: 8 }, () => apiCompras.salvarAjustes({ janelaSemanas: 8 }));
    const entrega = { versao: 1, dias: [1], entregaAs: '08:00', pedeAte: null };
    // A resposta da porta traz mais do que ela aceita de volta.
    await leva('EntregaDoFornecedorDto', entrega, () => apiCompras.salvarEntrega('x', { ...entrega, quem: 'Bruna', em: '2027-01-12T10:00:00.000Z' }));
    assert.deepEqual(camposDoDto('EntregaDoFornecedorDto'), Object.keys(entrega).sort());
    assert.deepEqual((await chamou(() => apiCompras.refazer())).corpo, {});
    // Os textos no endereço vão codificados, e a busca não passa do teto da porta.
    assert.equal((await chamou(() => apiCompras.procurarNoMercado('x', `a&b ${'z'.repeat(90)}`))).caminho, `/compras-prontas/precos/x/mercado?busca=a%26b+${'z'.repeat(76)}`);
    for (const fazer of [apiCompras.pedidos, apiCompras.precos, apiCompras.ajustes, () => apiCompras.pedido('x'), () => apiCompras.preco('x'), () => apiCompras.entrega('x')]) await chamou(fazer);
  });

  await caso('a pergunta "está ligado?" é uma por página; a falha não fica guardada, e o erro sem frase não mostra a do servidor', async () => {
    chamadas.length = 0;
    responder.com = () => Promise.reject(new ApiError({ status: 503, message: 'fora' }));
    assert.deepEqual(await Promise.all([lerComprasDisponiveis(), lerComprasDisponiveis()]), [false, false]);
    assert.equal(chamadas.length, 1);
    responder.com = () => ({ ligado: true });
    assert.deepEqual([await lerComprasDisponiveis(), await lerComprasDisponiveis(), chamadas.length], [true, true, 2]);
    const falha = async (e) => {
      responder.com = () => Promise.reject(new ApiError(e));
      return apiCompras.pedidos().then(() => 'passou', (r) => r.message);
    };
    assert.equal(await falha({ status: 500, message: 'Internal server error' }), '');
    assert.equal(await falha({ status: 409, message: 'O pedido pronto está desligado.', code: 'PEDIDO_PRONTO_DESLIGADO' }), 'O pedido pronto está desligado.');
    responder.com = () => ({});
  });

  // ── a faixa de cima de Estoque › Pedidos ──

  const pedido = (o = {}) => ({
    id: 'p1', numero: 4, versao: 1, loja: { id: 'centro', nome: 'Centro' }, fornecedor: { id: 'f1', nome: 'Bebidas Litoral' }, produtos: ['Refrigerante em lata'],
    entrega: { dia: '2027-01-13', hora: '09:00' }, limite: { dia: '2027-01-12', hora: '15:00', passou: false, texto: 'Mande até hoje, 15:00' },
    totalCentavos: 183540, semPreco: 0, mexido: false, ...o,
  });
  const lista = (o = {}) => ({ ligado: true, conta: { em: 'hoje, às 07:00', proxima: 'amanhã, às 07:00', falhou: false }, pedidos: [], falta: null, ...o });

  await caso('a faixa: os prontos, com o total e o prazo de cada um', () => {
    const outro = pedido({ id: 'p2', totalCentavos: 40200, semPreco: 2, limite: { dia: '2027-01-12', hora: '16:00', passou: true, texto: 'Era para mandar até hoje, 16:00' } });
    const f = c.faixaDosProntos(lista({ pedidos: [pedido(), outro] }));
    assert.equal(f.tipo, 'prontos');
    assert.equal(semNbsp(f.titulo), '2 pedidos prontos · R$ 2.237,40, fora 2 produtos sem preço de nota');
    assert.deepEqual(f.linhas.map((l) => [l.nome, l.texto, l.passou]), [
      ['Bebidas Litoral', 'mande até hoje, 15:00.', false], ['Bebidas Litoral', 'era para mandar até hoje, 16:00.', true],
    ]);
    // Sem ver valores, só a contagem; em duas lojas, o nome da loja vai junto.
    const semValores = c.faixaDosProntos(lista({ pedidos: [pedido({ totalCentavos: null }), pedido({ id: 'p2', totalCentavos: null, loja: { id: 'norte', nome: 'Norte' } })] }));
    assert.equal(semValores.titulo, '2 pedidos prontos');
    assert.deepEqual(semValores.linhas.map((l) => l.nome), ['Bebidas Litoral, Centro', 'Bebidas Litoral, Norte']);
    assert.equal(semNbsp(c.faixaDosProntos(lista({ pedidos: [pedido({ semPreco: 1 })] })).titulo), '1 pedido pronto · R$ 1.835,40, fora 1 produto sem preço de nota');
  });

  await caso('a faixa: o que falta para começar, nada a pedir, e o silêncio antes da primeira conta', () => {
    const falta = (o = {}) => ({ fornecedores: { quantos: 3, nomes: ['A', 'B', 'C'] }, comeco: { semMinimo: 1, semFicha: 2 }, ...o });
    const f = c.faixaDosProntos(lista({ falta: falta() }));
    assert.deepEqual([f.tipo, f.titulo, f.linhas.map((l) => [l.chave, l.titulo])], [
      'comeco', 'Faltam três coisas para ele montar o pedido',
      [['fornecedor', 'O dia de entrega de 3 fornecedores'], ['minimo', 'O mínimo de 1 insumo'], ['ficha', 'A ficha técnica de 2 produtos']],
    ]);
    const so = c.faixaDosProntos(lista({ falta: falta({ fornecedores: { quantos: 0, nomes: [] }, comeco: { semMinimo: 0, semFicha: 0 } }) }));
    assert.deepEqual([so.titulo, so.texto.slice(0, 9), so.linhas.map((l) => l.titulo)], [
      'Falta uma coisa para ele montar o pedido', 'Sem ela, ', ['O fornecedor de cada insumo, com o dia de entrega'],
    ]);
    const nada = c.faixaDosProntos(lista({ falta: falta({ comeco: null }) }));
    assert.deepEqual([nada.titulo, nada.texto], ['Nada a pedir hoje', 'Nenhum pedido precisa sair nos próximos dois dias. Refaço a conta amanhã, às 07:00.']);
    assert.equal(c.faixaDosProntos(lista({ conta: { em: null, proxima: null, falhou: false } })), null);
    assert.equal(c.faixaDosProntos(lista({ ligado: false, conta: null })), null);
  });

  await caso('quem ainda não tem dia de entrega: uma linha, sem alarme', () => {
    const f = (quantos, nomes, comeco = null) => c.semDiaDeEntrega({ fornecedores: { quantos, nomes }, comeco });
    assert.equal(f(1, ['Adega']), 'Sem dia de entrega no cadastro: Adega. Os pedidos dele seguem como hoje.');
    assert.equal(f(5, ['A', 'B', 'C']), 'Sem dia de entrega no cadastro: A, B, C e mais 2. Os pedidos deles seguem como hoje.');
    assert.deepEqual([f(0, []), f(1, ['A'], { semMinimo: 0, semFicha: 0 }), c.semDiaDeEntrega(null)], [null, null, null]);
  });

  await caso('os produtos na linha da lista', () => {
    assert.deepEqual([[], ['a'], ['a', 'b', 'c'], ['a', 'b', 'c', 'd', 'e']].map(c.produtosNaLinha), ['', 'a', 'a, b e c', 'a, b, c e mais 2']);
  });

  // ── a gaveta do pedido ──

  const item = (o = {}) => ({ itemId: 'i1', nome: 'Refrigerante', embalagens: 25, daConta: 25, inteira: true, embalagem: 'fardo de 12 latas', tem: '96 latas', dura: 'Dura 2 dias', quemMudou: null, marca: null, marcas: [], ...o });

  await caso('a quantidade escrita: o milhar, a vírgula, o vazio e o que não é número', () => {
    for (const [texto, inteira, valor] of [['25', true, 25], ['1.200', true, 1200], ['1,5', false, 1.5], ['1.5', false, 1.5], ['1.200,5', false, 1200.5], [' 3 ', true, 3], ['0', true, 0], ['2,0', true, 2], ['100000', true, 100000]])
      assert.deepEqual(c.lerQuantidade(texto, inteira), { valor }, texto);
    for (const [texto, inteira, erro] of [
      ['', true, /Para não pedir, use 0/], ['abc', true, /só o número/], ['-1', true, /só o número/], ['1,2,3', false, /só o número/], ['1e3', true, /só o número/],
      ['2,5', true, /número inteiro/], ['0,1234', false, /três casas/], ['100001', true, /Até 100\.000/],
    ])
      assert.match(c.lerQuantidade(texto, inteira).erro, erro, texto);
    // O campo abre com o que a leitura entende de volta.
    for (const n of [25, 0.5, 1200, 12.375]) assert.deepEqual(c.lerQuantidade(c.noCampo(n), false), { valor: n });
  });

  await caso('só o que mudou vai à porta; tudo em zero é não pedir desta vez', () => {
    const itens = [item(), item({ itemId: 'i2', embalagens: 7 }), item({ itemId: 'i3', embalagens: 0 })];
    assert.deepEqual(c.mudancasDoPedido(itens, {}), { itens: [], erros: {}, ficaVazio: false });
    assert.deepEqual(c.mudancasDoPedido(itens, { i1: '30', i2: '7' }), { itens: [{ itemId: 'i1', embalagens: 30 }], erros: {}, ficaVazio: false });
    assert.deepEqual(c.mudancasDoPedido(itens, { i1: '0', i2: '0' }).ficaVazio, true);
    // O campo por ler não é zero: a tela não diz "não pedir" enquanto ele estiver errado.
    const comErro = c.mudancasDoPedido(itens, { i1: '', i2: '0' });
    assert.deepEqual([Object.keys(comErro.erros), comErro.itens, comErro.ficaVazio], [['i1'], [{ itemId: 'i2', embalagens: 0 }], false]);
  });

  await caso('a marca que vai: a escolhida, ou a da última compra se o cadastro ainda a tem', () => {
    const duas = item({ marcas: ['Azul', 'Verde'], marca: 'Azul' });
    assert.deepEqual([c.marcaQueVai(duas, {}), c.marcaQueVai(duas, { i1: 'Verde' }), c.marcaQueVai({ ...duas, marca: 'Roxa' }, {})], ['Azul', 'Verde', '']);
    const itens = [duas, item({ itemId: 'i2', marcas: ['A', 'B'] }), item({ itemId: 'i3', marcas: ['A', 'B'], embalagens: 0 }), item({ itemId: 'i4' })];
    assert.deepEqual(c.faltamMarcas(itens, {}).map((i) => i.itemId), ['i2']);
    assert.deepEqual(c.faltamMarcas(itens, { i2: 'B' }), []);
  });

  await caso('por que um produto ficou de fora', () => {
    assert.equal(c.porQueFicouDeFora(item({ embalagens: 0, daConta: 0, tem: '140 garrafas', dura: 'Dura 11 dias' })), 'Tem 140 garrafas. Dura 11 dias.');
    assert.equal(c.porQueFicouDeFora(item({ embalagens: 0, quemMudou: 'Bruna' })), 'Bruna tirou do pedido. A conta pede 25 (fardo de 12 latas).');
    assert.equal(c.porQueFicouDeFora(item({ embalagens: 0, daConta: 2.5, embalagem: 'kg' })), 'Tirado do pedido. A conta pede 2,5 (kg).');
  });

  await caso('o botão diz por onde a mensagem abre', () => {
    const r = (telefone, email) => c.rotuloDeAbrir({ telefone, email });
    assert.deepEqual([r('(21) 90000-0000', 'a@exemplo.test'), r(null, 'a@exemplo.test'), r(null, null)], ['Abrir no meu WhatsApp', 'Abrir no meu e-mail', 'Fazer o pedido']);
  });

  await caso('o que a recusa traz junto', () => {
    const p = { itens: [] };
    assert.equal(c.pedidoDaRecusa({ pedido: p }), p);
    for (const outro of [undefined, null, {}, { pedido: 'x' }, { pedido: {} }]) assert.equal(c.pedidoDaRecusa(outro), null);
    const semMarca = c.semMarcaDaRecusa({ itens: [{ itemId: 'a', nome: 'Gin', marcas: ['Azul', 'Verde'] }, { itemId: 'b', marcas: [] }, {}] });
    assert.deepEqual([semMarca, c.semMarcaDaRecusa(undefined)], [[{ itemId: 'a', marcas: ['Azul', 'Verde'] }], []]);
    // O campo da marca sai com as de agora, e só o produto da recusa muda.
    assert.deepEqual(
      c.comAsMarcasDeAgora({ versao: 3, itens: [{ itemId: 'a', marcas: [] }, { itemId: 'c', marcas: ['Rosa'] }] }, semMarca),
      { versao: 3, itens: [{ itemId: 'a', marcas: ['Azul', 'Verde'] }, { itemId: 'c', marcas: ['Rosa'] }] },
    );
  });

  // ── Estoque › Preços ──

  await caso('as situações do preço, na ordem da tela, e a faixa', () => {
    const daTela = textos(tiposDe(join(lib, 'compras-prontas.ts')).get('SituacaoDoPreco'));
    assert.deepEqual(c.SITUACOES_DO_PRECO.map((s) => s.id), daTela);
    assert.deepEqual([c.situacaoDoPreco('barato').rotulo, c.situacaoDoPreco('nova').id], ['Barato demais', 'sem_novidade']);
    const preco = (itemId, aviso) => ({ itemId, nome: itemId, aviso });
    assert.deepEqual(c.faixaDosPrecos([preco('a', 'subiu.'), preco('b', null)]), { titulo: '1 preço pede um olhar', linhas: [{ itemId: 'a', nome: 'a', texto: 'subiu.' }] });
    assert.equal(c.faixaDosPrecos([preco('a', 'x'), preco('b', 'y')]).titulo, '2 preços pedem um olhar');
    assert.equal(c.faixaDosPrecos([preco('b', null)]), null);
  });

  // ── Configurações › Compras e "Quando entrega" ──

  await caso('os ajustes: na tela e de volta, só o que mudou', () => {
    const a = { deixarPronto: true, janelaSemanas: 4, contarEventos: false, avisarAcimaPontos: 5, altasSeguidas: 0 };
    assert.deepEqual(Object.keys(a).sort(), camposDoDto('AjustesDasComprasDto'));
    assert.deepEqual(c.corpoDosAjustes(c.ajustesNaTela(a), Object.keys(a)), a);
    assert.deepEqual(c.corpoDosAjustes({ ...c.ajustesNaTela(a), altasSeguidas: '3' }, ['altasSeguidas', 'inventado']), { altasSeguidas: 3 });
    const opcoes = { janelaSemanas: c.OPCOES_DA_JANELA, avisarAcimaPontos: c.OPCOES_DOS_PONTOS, altasSeguidas: c.OPCOES_DAS_ALTAS };
    for (const [campo, lista] of Object.entries(opcoes)) assert.ok(lista.some((o) => o.v === c.ajustesNaTela(a)[campo]), campo);
    assert.deepEqual(c.OPCOES_DAS_ALTAS.map((o) => o.rotulo), ['Não avisar', 'A partir da 3ª seguida', 'A partir da 5ª seguida']);
  });

  await caso('"Quando entrega": a semana de segunda a domingo, com o número da porta', () => {
    assert.deepEqual(c.DIAS_DA_SEMANA.map((d) => [d.dia, d.nome]), [[1, 'segunda'], [2, 'terça'], [3, 'quarta'], [4, 'quinta'], [5, 'sexta'], [6, 'sábado'], [0, 'domingo']]);
    const e = (dias, entregaAs = null, pedeAte = null) => ({ dias, entregaAs, pedeAte });
    assert.equal(c.entregaPorExtenso(e([5, 1, 3], '08:00', '16:00')), 'Segunda, quarta e sexta, às 08:00. O pedido vai até a véspera, às 16:00.');
    assert.equal(c.entregaPorExtenso(e([0])), 'Domingo. O pedido vai até a véspera.');
    assert.match(c.entregaPorExtenso(e([])), /^Sem dia de entrega/);
    assert.deepEqual([c.mesmaEntrega(e([1, 3], '08:00'), e([3, 1], '08:00', '')), c.mesmaEntrega(e([1]), e([2])), c.mesmaEntrega(e([1], '08:00'), e([1], '09:00'))], [true, false, false]);
  });

  await caso('o caminho que as frases dizem existe no menu', () => {
    const menu = readFileSync(join(aqui, '..', 'src', 'components', 'app-shell', 'shell.tsx'), 'utf8');
    const item = (href) => new RegExp(`\\{ href: '${href}', label: '([^']+)'([^}]*)\\}`).exec(menu) ?? [];
    assert.deepEqual(['/operacao', '/cadastros', '/loja', '/compras-config'].map((h) => item(h)[1]), ['Estoque', 'Cadastros', 'Loja', 'Compras']);
    // O item nasce escondido: só o presidente, só na nuvem e só com a parte ligada.
    assert.match(item('/compras-config')[2], /soPres: true.*soNuvem: true.*soLigado: 'compras_prontas'/);
    assert.match(readFileSync(join(aqui, '..', '..', 'backend', 'src', 'modules', 'modulo', 'modulo.service.ts'), 'utf8'), /out\.compras_prontas = comprasProntasLigada\(\)/);
  });

  console.log(`check:compras-prontas — ${casos} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
