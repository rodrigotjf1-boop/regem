// Confere as COMPRAS PRONTAS do lado da tela (`src/lib/compras-prontas.ts`, `envio-ao-fornecedor.ts`, `cotacoes.ts` e
// `api-compras-prontas.ts`; protótipo `regem-compras-e-fornecedores`, CF-1 a CF-15) contra o servidor (`backend/src/modules/compras-prontas`):
// os campos de cada resposta e quais podem vir vazios (V74, ERR-1919), o corpo exato de cada envio (V100, V158), as listas dos ajustes e das
// situações, os códigos de recusa que a tela trata, quem vê e quem manda. E as regras puras: a faixa de cima de Estoque › Pedidos, a
// quantidade que a pessoa escreve, a marca que vai, o "enviar" com o número, o que fazer com cada recusa do envio, a cotação e o preço
// anotado, os ajustes e a entrega.
// Uso: npm run check:compras-prontas
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
/** As palavras de um tipo feito de textos, com as dos tipos que ele junta, em ordem. */
const palavras = (tipos, t) =>
  (ts.isUnionTypeNode(t) ? [...t.types] : [t])
    .flatMap((x) => (ts.isTypeReferenceNode(x) && tipos.has(x.typeName.getText()) ? palavras(tipos, tipos.get(x.typeName.getText())) : textos(x)))
    .sort();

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

/** O valor de um `export const NOME = …`. */
function valorDe(arquivo, nome) {
  for (const n of ler(arquivo).statements.filter(ts.isVariableStatement))
    for (const d of n.declarationList.declarations) if (d.name.getText() === nome) return ts.isAsExpression(d.initializer) ? d.initializer.expression : d.initializer;
  throw new Error(`${nome} não está em ${arquivo}`);
}
const listaDe = (arquivo, nome) => valorDe(arquivo, nome).elements.map((e) => (ts.isNumericLiteral(e) ? Number(e.text) : e.text));
const chavesDe = (arquivo, nome) => valorDe(arquivo, nome).properties.map((p) => p.name.getText()).sort();
/** O texto de uma função exportada, para rodar aqui a da porta. */
const funcaoDe = (arquivo, nome) => ler(arquivo).statements.find((n) => ts.isFunctionDeclaration(n) && n.name?.text === nome).getText();
/** Os campos de um DTO, com os do que ele estende. */
const DTOS = ['compras-prontas', 'envio', 'cotacao'].flatMap((a) => [...ler(join(porta, 'dto', `${a}.dto.ts`)).statements].filter(ts.isClassDeclaration));
function camposDoDto(classe) {
  const c = DTOS.find((n) => n.name?.text === classe);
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
/** Todo arquivo de código de uma pasta, juntos: para saber se um texto existe nela. */
const fonteDe = (pasta) =>
  readdirSync(pasta, { withFileTypes: true })
    .map((a) => (a.isDirectory() ? fonteDe(join(pasta, a.name)) : /\.tsx?$/.test(a.name) && !/spec\.ts$/.test(a.name) ? readFileSync(join(pasta, a.name), 'utf8') : ''))
    .join('\n');

try {
  const emJs = (texto) => ts.transpileModule(texto, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
  const montar = (nome, trocar = (t) => t) =>
    writeFileSync(join(tmp, `${nome}.mjs`), trocar(emJs(readFileSync(join(lib, `${nome}.ts`), 'utf8'))).replace(/from '\.\/(compras-prontas|envio-ao-fornecedor|cotacoes)'/g, "from './$1.mjs'"));
  for (const nome of ['compras-prontas', 'envio-ao-fornecedor', 'cotacoes']) montar(nome);
  montar('api-compras-prontas', (t) => t.replace(/from '\.\/api'/, "from './api-de-mentira.mjs'"));
  writeFileSync(join(tmp, 'da-porta.mjs'), emJs(funcaoDe(join(porta, 'envio', 'envio.ts'), 'digitouEnviar')));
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
  const e = await abrir('envio-ao-fornecedor');
  const q = await abrir('cotacoes');
  const { apiCompras, lerComprasDisponiveis } = await abrir('api-compras-prontas');
  const { ApiError, chamadas, responder } = await abrir('api-de-mentira');
  /** O que o servidor devolveu de verdade, gravado pelas specs dele: o que os tipos da tela não dizem sozinhos. */
  const gravadas = JSON.parse(readFileSync(join(aqui, '..', 'roteiros', 'envio-do-pedido-respostas.json'), 'utf8'));
  const cotadas = JSON.parse(readFileSync(join(aqui, '..', 'roteiros', 'cotacao-respostas.json'), 'utf8'));
  const naPorta = (...arquivos) => tiposDe(...arquivos.map((a) => join(porta, a)));
  const ENVIO_NA_PORTA = ['envio/envio.ts', 'envio/envio.textos.ts', 'envio/envio.telas.ts'];

  // ── a tela e a porta falam da mesma coisa ──

  await caso('cada resposta tem os mesmos campos dos dois lados, e os mesmos podem vir nulos', () => {
    const daTela = tiposDe(join(lib, 'envio-ao-fornecedor.ts'), join(lib, 'compras-prontas.ts'));
    const doServidor = naPorta(...ENVIO_NA_PORTA, 'pedidos-prontos.telas.ts', 'pedidos-prontos.service.ts', 'o-que-falta.leitura.ts', 'precos.telas.ts', 'preco-do-insumo.ts', 'preco-do-insumo.textos.ts');
    for (const nome of ['ListaDosProntos', 'PedidoNaGaveta', 'ListaDosPrecos', 'PrecoNaGaveta', 'ProdutoProposto'])
      assert.deepEqual(camposDe(daTela, nome), camposDe(doServidor, nome), nome);
    // A comparação abriu os tipos até o fundo: sem isto, dois nomes iguais passariam sem ninguém olhar dentro.
    const gaveta = camposDe(daTela, 'PedidoNaGaveta');
    for (const f of ['.itens[].marcas[]', '.itens[].freteCentavos?', '.limite.hora?', '.fornecedor.telefone?', '.quemMexeu?.quando', '.envio.ultimo?.respostas[].alertas[]']) assert.ok(gaveta.includes(f), `${f} em ${gaveta}`);
    assert.ok(!gaveta.includes('.produtos[]'));
    assert.ok(camposDe(daTela, 'ListaDosProntos').includes('.enviados[].podeResolver'));
    assert.ok(camposDe(daTela, 'PrecoNaGaveta').includes('.pratos?.linhas[].custo.antes'));
    assert.deepEqual(textos(daTela.get('SituacaoDoPreco')), textos(doServidor.get('Situacao')));
    assert.deepEqual(textos(daTela.get('FonteDoMercado')), listaDe(join(porta, 'conab.ts'), 'FONTES'));
  });

  await caso('o envio, o modelo da Meta e a cotação: os mesmos campos, os mesmos nulos e as mesmas situações', () => {
    const iguais = (tela, servidor, nomes) => {
      for (const nome of nomes) assert.deepEqual(camposDe(tela, nome), camposDe(servidor, nome), nome);
    };
    const daTela = tiposDe(join(lib, 'compras-prontas.ts'), join(lib, 'envio-ao-fornecedor.ts'), join(lib, 'cotacoes.ts'));
    const doEnvio = naPorta(...ENVIO_NA_PORTA, 'envio/envios.service.ts');
    const doModelo = naPorta('envio/modelo.service.ts');
    const daCotacao = naPorta(...ENVIO_NA_PORTA, ...['cotacao.banco.ts', 'cotacao.textos.ts', 'cotacao.telas.ts', 'cotacoes.service.ts', 'leitura-da-proposta.ts'].map((a) => `cotacao/${a}`));
    iguais(daTela, doEnvio, ['EnvioNaTela', 'DoEnvio', 'PreviaDoEnvio', 'Mandado']);
    iguais(daTela, doModelo, ['ModeloNaTela']);
    iguais(daTela, daCotacao, ['ParaCotar', 'CotacaoNaTela', 'CotacaoNaLista', 'PediuCom', 'Leitura']);
    for (const f of ['.fornecedores[].envio?.selo', '.fornecedores[].preco?.aTempo?', '.porMandar?.ids[]', '.faixa?.titulo']) assert.ok(camposDe(daTela, 'CotacaoNaTela').includes(f), f);

    const situacao = (tipos, nome) => palavras(tipos, tipos.get(nome));
    const campoDe = (tipos, nome, campo) => palavras(tipos, tipos.get(nome).members.find((m) => m.name.text === campo).type);
    assert.deepEqual(situacao(daTela, 'SituacaoDoEnvio'), situacao(doEnvio, 'SituacaoDoEnvio'));
    assert.deepEqual(Object.keys(e.TOM_DO_ENVIO).sort(), chavesDe(join(porta, 'envio', 'envio.textos.ts'), 'SELOS'));
    assert.deepEqual(situacao(daTela, 'AcaoDoEnvio'), situacao(doEnvio, 'Acao'));
    assert.deepEqual(situacao(daTela, 'SituacaoDoModelo'), campoDe(doModelo, 'ModeloNaTela', 'situacao'));
    assert.deepEqual(campoDe(daTela, 'MensagemNaTela', 'canal'), situacao(doEnvio, 'Canal'));
    for (const nome of ['SituacaoDaCotacao', 'SituacaoDoFornecedor']) assert.deepEqual(situacao(daTela, nome), situacao(daCotacao, nome), nome);
    for (const nome of ['MandarPor', 'ResponderEm']) assert.deepEqual(situacao(daTela, nome), situacao(doEnvio, nome), nome);
  });

  await caso('o que o servidor devolve sem um tipo com nome: os ajustes, a entrega do fornecedor e o PIN', () => {
    const daTela = tiposDe(join(lib, 'compras-prontas.ts'), join(lib, 'mister-link.ts'));
    const raiz = (nome) => [...new Set(camposDe(daTela, nome).map((x) => x.slice(1).split(/[.?[]/)[0]))].sort();
    const tem = (gravada) => Object.keys(gravada).sort();
    assert.deepEqual([raiz('AjustesLidos'), raiz('AjustesDasCompras')], [tem(gravadas.ajustes), tem(gravadas.ajustes.valores)]);
    assert.deepEqual(raiz('EntregaDoFornecedor'), tem(gravadas['entrega · com aceite']));
    assert.deepEqual(camposDe(daTela, 'EntregaDoFornecedor').filter((x) => x.startsWith('.aceite')), tem(gravadas['entrega · com aceite'].aceite).map((x) => `.aceite?.${x}${x === 'quem' ? '?' : ''}`));
    assert.deepEqual(raiz('PinDaPagina'), tem(gravadas.pin));
  });

  await caso('cada recusa que a tela trata pelo código existe no servidor', () => {
    const telas = ['compras', join('estoque', 'pedidos-prontos'), join('estoque', 'precos')].map((p) => fonteDe(join(aqui, '..', 'src', 'components', p))).join('\n');
    const libs = ['compras-prontas', 'envio-ao-fornecedor', 'cotacoes'].map((n) => readFileSync(join(lib, `${n}.ts`), 'utf8')).join('\n');
    const codigos = [...new Set([...`${telas}\n${libs}`.matchAll(/'([A-Z]+(?:_[A-Z]+)+)'/g)].map((m) => m[1]))];
    const doServidor = fonteDe(porta);
    assert.ok(codigos.includes('JA_MANDADO') && codigos.includes('CHAVE_DE_OUTRA'), `a varredura achou só ${codigos}`);
    for (const codigo of codigos) assert.ok(doServidor.includes(`'${codigo}'`), `${codigo} não existe em ${porta}`);
  });

  await caso('as escolhas dos ajustes, o teto da quantidade e quem vê são os da porta', () => {
    const dto = join(porta, 'dto', 'compras-prontas.dto.ts');
    for (const nome of ['JANELAS', 'PONTOS', 'ALTAS', 'TETOS', 'COTAR_COM']) assert.deepEqual([...c[nome]], listaDe(dto, nome), nome);
    for (const [nome, opcoes] of [['MANDAR_POR', c.OPCOES_DO_CANAL], ['RESPONDER_EM', c.OPCOES_DO_PRAZO]]) assert.deepEqual(opcoes.map((o) => o.v), listaDe(dto, nome), nome);
    // Os tetos do que a pessoa escreve: a tela segura no mesmo número em que a porta recusa.
    const comPontos = (n) => String(n).replace(/(\d)(?=(\d{3})+$)/g, '$1_');
    const diz = (arquivo, trecho) => assert.ok(readFileSync(join(porta, 'dto', arquivo), 'utf8').includes(trecho), `${trecho} não está em ${arquivo}`);
    diz('compras-prontas.dto.ts', `MAX_EMBALAGENS = ${comPontos(c.MAX_EMBALAGENS)};`);
    diz('envio.dto.ts', `MAX_TEXTO = ${comPontos(e.TEXTO_MAXIMO)};`);
    diz('cotacao.dto.ts', `@Max(${q.PRAZO_MAXIMO}, { message: 'pagaDias:`);

    const controlador = readFileSync(join(porta, 'compras-prontas.controller.ts'), 'utf8');
    const papeis = (onde) => [...onde.exec(controlador)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]);
    // O suporte entra como gerente no guarda.
    assert.deepEqual([...c.VEEM_AS_COMPRAS], papeis(/@Roles\(([^)]*)\)\s*\r?\n@RequirePerm\('estoque', 'ver'\)/).concat('suporte'));
    assert.deepEqual(['execucao', null].map(c.veAsCompras), [false, false]);
    for (const rota of ['envios/previa', 'envios', 'envios/:id/resolver'])
      assert.deepEqual([...c.VEEM_AS_COMPRAS, 'execucao'].filter(c.mandaAoFornecedor), papeis(new RegExp(`@Post\\('${rota}'\\)\\s*@HttpCode\\(200\\)\\s*@Roles\\(([^)]*)\\)`)).concat('suporte'), rota);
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
    await leva('AjustesDasComprasDto', { tetoDiaCentavos: 250000, pin: '123456' }, () => apiCompras.salvarAjustes({ tetoDiaCentavos: 250000 }, '123456'));
    const entrega = { versao: 1, dias: [1], entregaAs: '08:00', pedeAte: null };
    // A resposta da porta traz mais do que ela aceita de volta.
    await leva('EntregaDoFornecedorDto', entrega, () => apiCompras.salvarEntrega('x', { ...entrega, quem: 'Bruna', em: '2027-01-12T10:00:00.000Z' }));
    assert.deepEqual(camposDoDto('EntregaDoFornecedorDto'), Object.keys(entrega).sort());
    assert.deepEqual((await chamou(() => apiCompras.refazer())).corpo, {});
    // Os textos no endereço vão codificados, e a busca não passa do teto da porta.
    assert.equal((await chamou(() => apiCompras.procurarNoMercado('x', `a&b ${'z'.repeat(90)}`))).caminho, `/compras-prontas/precos/x/mercado?busca=a%26b+${'z'.repeat(76)}`);
    for (const fazer of [apiCompras.pedidos, apiCompras.precos, apiCompras.ajustes, () => apiCompras.pedido('x'), () => apiCompras.preco('x'), () => apiCompras.entrega('x')]) await chamou(fazer);

    // o envio
    const marcas = [{ itemId: 'i', marca: 'Azul' }];
    await leva('PreviaDto', { itens: [{ id: 'a' }, { id: 'b', marcas }] }, () => apiCompras.previa([{ id: 'a', marcas: [] }, { id: 'b', marcas }]));
    const mensagem = { rascunhoId: 'a', versao: 3, canal: 'email', para: 'caio@exemplo.test', texto: 'Pedido 4' };
    const corpo = e.corpoDoEnvio({ mensagens: [mensagem] }, { itens: [{ id: 'a', marcas }], digitou: ' enviar 4 ', escritos: {}, tentativa: 't', pin: '123456' });
    await leva('MandarDto', { enviar: 'enviar 4', itens: [{ id: 'a', marcas, versao: 3, canal: 'email', para: 'caio@exemplo.test', texto: 'Pedido 4' }], tentativa: 't', pin: '123456' }, () => apiCompras.mandar(corpo));
    assert.deepEqual([camposDoDto('ItemDaPrevia'), camposDoDto('ItemParaMandar')], [['id', 'marcas'], Object.keys(corpo.itens[0]).sort()]);
    await leva('ResolverDto', { recebeu: false }, () => apiCompras.resolver('x', false));
    await leva('RespostaDto', { texto: 'Confirmado' }, () => apiCompras.respondeu('x', 'Confirmado'));
    await leva('RespostaDto', {}, () => apiCompras.respondeu('x', ''));
    await leva('PedirDto', { versao: 3 }, () => apiCompras.pedirAoPresidente('x', 3));
    await leva('AceiteDto', { em: '2026-10-05', telefone: '(21) 90000-0000' }, () => apiCompras.anotarAceite('x', '2026-10-05', '(21) 90000-0000'));
    await leva('AceiteDto', { em: null, telefone: null }, () => apiCompras.anotarAceite('x', null, null));
    assert.deepEqual(camposDoDto('AceiteDto'), ['em', 'telefone']);
    assert.deepEqual((await chamou(apiCompras.mandarOModelo)).corpo, {});

    // a cotação
    const nova = { itemId: 'i', quantidade: 40, unidade: 'kg', fornecedores: ['f'], chave: 'c' };
    await leva('CriarCotacaoDto', nova, () => apiCompras.criarCotacao(nova));
    assert.deepEqual(camposDoDto('CriarCotacaoDto'), Object.keys(nova).sort());
    const { proposta } = q.propostaDosCampos({ preco: '39.90', unidade: 'kg', outra: '', traz: '', frete: '35.00', chegaEm: '2027-01-15', pagaDias: '14' }, 2, 'Sai a 39,90', '2027-01-12');
    await leva('PropostaDto', proposta, () => apiCompras.anotarProposta('x', 'x', proposta));
    assert.deepEqual(camposDoDto('PropostaDto'), Object.keys(proposta).sort());
    await leva('LerRespostaDto', { texto: 'Sai a 39,90' }, () => apiCompras.lerResposta('x', 'x', 'Sai a 39,90'));
    await leva('LerRespostaDto', {}, () => apiCompras.lerResposta('x', 'x', ''));
    await leva('PedirComDto', { versao: 4, rascunhoId: 'a' }, () => apiCompras.pedirCom('x', 4, 'a'));
    await leva('EncerrarDto', { versao: 4 }, () => apiCompras.encerrarCotacao('x', 4));
    for (const fazer of [apiCompras.pin, apiCompras.modelo, apiCompras.cotacoes, () => apiCompras.cotacao('x'), () => apiCompras.prepararCotacao('x')]) await chamou(fazer);

    // Toda rota da porta tem quem a chame, menos a pergunta "está ligado?", que tem o caso dela.
    const cliente = readFileSync(join(lib, 'api-compras-prontas.ts'), 'utf8').replace(/\$\{no\(\w+\)\}/g, 'x');
    for (const rota of rotas) assert.ok(new RegExp(`['\`]${rota.split('/compras-prontas')[1].replace(/\//g, '\\/')}['\`?]`).test(cliente), `${rota} não tem quem a chame`);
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
    totalCentavos: 183540, semPreco: 0, mexido: false, envio: { acao: 'mandar', porque: null, pediu: null, ultimo: null }, ...o,
  });
  const lista = (o = {}) => ({ ligado: true, conta: { em: 'hoje, às 07:00', proxima: 'amanhã, às 07:00', falhou: false }, pedidos: [], falta: null, enviados: [], ...o });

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
    // O gerente que já pediu ao presidente aparece junto do prazo.
    const pediu = (nome) => pedido({ envio: { acao: 'mandar', porque: null, pediu: { nome, quando: 'hoje, às 07:01' }, ultimo: null } });
    assert.deepEqual(['Bruna', null].map((nome) => c.faixaDosProntos(lista({ pedidos: [pediu(nome)] })).linhas[0].texto), [
      'mande até hoje, 15:00. Bruna pediu ao presidente hoje, às 07:01.', 'mande até hoje, 15:00. Alguém da loja pediu ao presidente hoje, às 07:01.',
    ]);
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

  await caso('de onde saiu o total: a última nota ou a cotação, o frete, e o que ficou fora', () => {
    const de = (o) => semNbsp(c.deOndeSaiOTotal({ daCotacao: false, semPreco: 0, itens: [item()], ...o }));
    const cotado = item({ freteCentavos: 3500 });
    assert.equal(de({}), 'Pelos preços da última nota');
    assert.equal(de({ semPreco: 1 }), 'Pelos preços da última nota. Um produto ficou fora: não tem preço de nota');
    assert.equal(de({ semPreco: 2 }), 'Pelos preços da última nota. 2 produtos ficaram fora: não têm preço de nota');
    assert.equal(de({ daCotacao: true, itens: [cotado] }), 'Pelo preço da cotação, com R$ 35,00 de frete');
    assert.equal(de({ daCotacao: true, itens: [item({ freteCentavos: 0 }), item({ itemId: 'i2' })] }), 'Pelos preços da cotação e da última nota');
    // O frete do que saiu do pedido não entra na frase, como não entra na conta.
    assert.equal(de({ daCotacao: true, itens: [item(), item({ itemId: 'i2', embalagens: 0, freteCentavos: 3500 })] }), 'Pelo preço da cotação');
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
    const entrega = { versao: 2, dias: [4] };
    assert.deepEqual([c.entregaDaRecusa({ entrega }), c.entregaDaRecusa({ entrega: {} }), c.entregaDaRecusa(undefined)], [entrega, null, null]);
  });

  // ── mandar ao fornecedor ──

  await caso('o "enviar" com os números: a tela libera o botão com o mesmo que a porta aceita', async () => {
    const { digitouEnviar: naPortaDigitou } = await abrir('da-porta');
    const frase = (numeros) => `enviar ${c.emLista(numeros.map(String))}`;
    assert.deepEqual([frase([4]), frase([7, 8, 9])], ['enviar 4', cotadas.previa.frase]);
    for (const [texto, numeros, vale] of [
      ['enviar 4', [4], true], ['  ENVIAR   4 ', [4], true], ['enviar 7, 8 e 9', [7, 8, 9], true], ['enviar 9 8 7', [7, 8, 9], true], ['Enviar 7,8,9', [7, 8, 9], true],
      ['', [4], false], ['enviar', [4], false], ['4', [4], false], ['envia 4', [4], false], ['enviar 5', [4], false], ['enviar 44', [4], false], ['enviar 4 5', [4], false],
      ['enviar 7 e 8', [7, 8, 9], false], ['enviar 7, 7 e 8', [7, 8, 9], false], ['enviar 4 agora', [4], false], ['sim, enviar 4', [4], false],
    ])
      assert.deepEqual([e.digitouEnviar(texto, frase(numeros)), naPortaDigitou(texto, numeros)], [vale, vale], `"${texto}" para ${numeros}`);
  });

  await caso('o corpo do envio: o que a pessoa viu, e só o que ela escreveu por cima', () => {
    const m = (rascunhoId, o = {}) => ({ rascunhoId, versao: 1, canal: 'whatsapp', para: '5521900000000', texto: 'Olá', ...o });
    const previa = { mensagens: [m('a'), m('b', { versao: 2, canal: 'email', para: 'b@exemplo.test' })] };
    const de = (o) => e.corpoDoEnvio(previa, { itens: [{ id: 'b' }, { id: 'a', marcas: [] }], digitou: 'enviar 1 e 2', escritos: {}, tentativa: 't', pin: '', ...o });
    assert.deepEqual(de({}), {
      enviar: 'enviar 1 e 2', tentativa: 't',
      itens: [{ id: 'a', versao: 1, canal: 'whatsapp', para: '5521900000000', texto: 'Olá' }, { id: 'b', versao: 2, canal: 'email', para: 'b@exemplo.test', texto: 'Olá' }],
    });
    assert.deepEqual(de({ escritos: { b: 'Olá, Bia' } }).itens.map((i) => i.texto), ['Olá', 'Olá, Bia']);
    assert.equal('pin' in de({}), false);
    assert.deepEqual([e.textoIgual(previa.mensagens), e.textoIgual([m('a'), m('b', { texto: 'Oi' })])], [true, false]);
    // A prévia nova guarda o que ela escreveu só onde o texto do Regem continua o mesmo.
    const agora = { mensagens: [m('a'), m('b', { texto: 'Olá de novo' })] };
    assert.deepEqual(e.escritosQueValem({ a: 'meu a', b: 'meu b', c: 'saiu' }, previa, agora), { a: 'meu a' });
    assert.deepEqual(e.escritosQueValem({ a: 'meu a' }, null, agora), {});
  });

  await caso('cada recusa do envio leva a pessoa ao lugar certo', () => {
    const vai = (nome) => {
      const r = gravadas[nome];
      return e.depoisDaRecusa(r.status, r.code);
    };
    assert.deepEqual(['recusa · já mandado', 'recusa · contato mudou', 'recusa · falta o PIN', 'recusa · texto mudou'].map(vai), ['ja_foi', 'reler', 'reler', 'dizer']);
    assert.deepEqual([[409, 'ESCOLHA_A_MARCA'], [403, 'NAO_MANDA'], [404, 'RASCUNHO_NAO_ENCONTRADO'], [400, 'FRASE_ERRADA'], [500, undefined], [0, undefined]].map(([s, x]) => e.depoisDaRecusa(s, x)), [
      'marca', 'reler', 'reler', 'dizer', 'dizer', 'dizer',
    ]);
    const veio = e.enviosDaRecusa(gravadas['recusa · já mandado'].details);
    assert.deepEqual([veio.length, typeof veio[0].selo], [1, 'string']);
    assert.deepEqual([e.enviosDaRecusa({ envio: veio[0] }), e.enviosDaRecusa({ envios: [null, {}] }), e.enviosDaRecusa(undefined)], [[veio[0]], [], []]);
  });

  await caso('o que se diz depois de mandar, e a mensagem que ainda pode ter ido', () => {
    assert.equal(e.recadoDeMandado('pedido', [{ para: 'Caio, por e-mail' }]), 'Mandado: Caio, por e-mail. Acompanhe a resposta em Estoque › Pedidos.');
    assert.equal(e.recadoDeMandado('cotacao', [{ para: 'a' }, { para: 'b' }, { para: 'c' }]), 'Mandadas 3 mensagens. Acompanhe as respostas na cotação.');
    assert.deepEqual(Object.keys(e.TOM_DO_ENVIO).filter((situacao) => e.envioEmAberto({ situacao })), ['mandando', 'nao_sei']);
    assert.deepEqual([e.envioEmAberto(null), e.quemPediu(null)], [false, null]);
    const [um, dois] = [{ id: '1', selo: 'a' }, { id: '2', selo: 'b' }];
    assert.deepEqual(e.comOEnvio([um, dois], { id: '2', selo: 'c' }), [um, { id: '2', selo: 'c' }]);
  });

  // ── a cotação ──

  await caso('abrir a cotação: o de sempre marcado, até três, e o que falta para escrever o texto', () => {
    const p = cotadas.preparar;
    const [sempre, outro] = [p.fornecedores.find((f) => f.marcado).id, p.outros[0].id];
    assert.deepEqual(q.escolhidosDeInicio(p), [sempre]);
    assert.deepEqual(q.escolhidosDeInicio({ ...p, ate: 2, fornecedores: ['a', 'b', 'c'].map((id) => ({ id, marcado: true })) }), ['a', 'b']);
    assert.deepEqual(q.novaCotacao(p, '40', [sempre, outro], 'k'), { nova: { itemId: p.produto.id, quantidade: 40, unidade: p.unidade, fornecedores: [sempre, outro], chave: 'k' } });
    const erros = (quantidade, escolhidos, de = p) => q.novaCotacao(de, quantidade, escolhidos, 'k').erros;
    assert.deepEqual(erros('', []), { quantidade: 'Escreva quanto você precisa.', fornecedores: 'Escolha ao menos um fornecedor.' });
    assert.deepEqual(erros('0', [sempre]), { quantidade: 'Escreva quanto você precisa.' });
    assert.match(erros('2,5', [sempre], { ...p, inteira: true }).quantidade, /número inteiro/);
    assert.match(erros('abc', [sempre]).quantidade, /só o número/);
    assert.deepEqual(erros('40', ['a', 'b', 'c', 'd']), { fornecedores: 'Escolha até 3 fornecedores.' });
  });

  const HOJE = '2027-01-12';
  await caso('o preço anotado: o formulário vai e volta, e diz o que falta em cada campo', () => {
    const comparada = cotadas['comparação'];
    // Corrigir sem mudar nada devolve o mesmo preço.
    for (const f of comparada.fornecedores) {
      const { preco } = f;
      const { proposta } = q.propostaDosCampos(q.camposDoPreco(comparada, preco), f.versao, '', HOJE);
      assert.deepEqual(proposta, {
        versao: f.versao, precoCentavos: preco.precoCentavos, unidade: preco.unidade, traz: null, freteCentavos: preco.freteCentavos, chegaEm: preco.chegaEm, pagaDias: preco.pagaDias,
      });
    }
    const vazio = q.camposDoPreco(comparada, null);
    assert.deepEqual(vazio, { preco: '', unidade: comparada.medidas[0].unidade, outra: '', traz: '', frete: '', chegaEm: '', pagaDias: '' });
    const erros = (o) => q.propostaDosCampos({ ...vazio, preco: '39.90', ...o }, 1, '', HOJE).erros;
    assert.equal(erros({}), undefined);
    assert.deepEqual(Object.keys(erros({ preco: '' })), ['preco']);
    assert.deepEqual(erros({ unidade: q.OUTRA_EMBALAGEM }), { outra: 'Escreva o nome da embalagem.', traz: 'Escreva quanto vem dentro dela.' });
    assert.deepEqual(erros({ chegaEm: '2027-01-11' }), { chegaEm: 'Este dia já passou.' });
    assert.equal(erros({ chegaEm: HOJE }), undefined);
    for (const pagaDias of ['181', '-1', '2,5', 'x']) assert.deepEqual(Object.keys(erros({ pagaDias })), ['pagaDias'], pagaDias);
    // A outra embalagem vai com o nome e o que ela traz, e volta aberta para corrigir.
    const { proposta } = q.propostaDosCampos({ ...vazio, preco: '210.00', unidade: q.OUTRA_EMBALAGEM, outra: ' balde ', traz: '5,5', frete: '0.00', pagaDias: '0' }, 1, ' Balde a 210 ', HOJE);
    assert.deepEqual(proposta, { versao: 1, precoCentavos: 21000, unidade: 'balde', traz: 5.5, freteCentavos: 0, chegaEm: null, pagaDias: 0, texto: 'Balde a 210' });
    const deVolta = q.camposDoPreco(comparada, { ...comparada.fornecedores[0].preco, unidade: 'balde', fator: 5.5 });
    assert.deepEqual([deVolta.unidade, deVolta.outra, deVolta.traz], [q.OUTRA_EMBALAGEM, 'balde', '5,5']);
  });

  await caso('a leitura da resposta preenche o que achou, e não apaga o que a pessoa escreveu', () => {
    const vazio = q.camposDoPreco(cotadas['comparação'], null);
    const nada = { precoCentavos: null, unidade: null, outraMedida: null, freteCentavos: null, chegaEm: null, pagaDias: null };
    const escrito = { ...vazio, preco: '10.00', frete: '5.00', chegaEm: '2027-01-20', pagaDias: '7' };
    assert.deepEqual(q.comALeitura(escrito, nada), escrito);
    assert.deepEqual(q.comALeitura(escrito, { ...nada, precoCentavos: 3990, unidade: 'kg', freteCentavos: 0, chegaEm: '2027-01-15', pagaDias: 0 }), {
      ...escrito, preco: '39.90', unidade: 'kg', frete: '0.00', chegaEm: '2027-01-15', pagaDias: '0',
    });
    assert.deepEqual((({ unidade, outra }) => [unidade, outra])(q.comALeitura(vazio, { ...nada, outraMedida: 'balde' })), [q.OUTRA_EMBALAGEM, 'balde']);
    const { lida } = cotadas.lida;
    assert.deepEqual(q.propostaDosCampos(q.comALeitura(vazio, lida), 1, '', HOJE).erros, undefined);
  });

  await caso('a cotação que a recusa traz, e o que se diz de quem ainda não tem preço', () => {
    const mudou = cotadas['recusa · mudou'];
    assert.equal(q.cotacaoDaRecusa(mudou.details), mudou.details.cotacao);
    assert.deepEqual([undefined, {}, { cotacao: 'x' }, { cotacao: {} }].map(q.cotacaoDaRecusa), [null, null, null, null]);
    assert.equal(q.abertaDaRecusa(cotadas['recusa · já há uma aberta'].details), cotadas.criada.id);
    assert.equal(q.abertaDaRecusa({ cotacaoId: 3 }), null);
    const diz = (situacao, envio = null) => q.semPrecoAinda({ situacao, envio: envio && { situacao: envio } });
    assert.deepEqual([diz('por_mandar'), diz('por_mandar', 'mandando'), diz('por_mandar', 'nao_sei'), diz('por_mandar', 'nao_saiu'), diz('esperando', 'mandado'), diz('sem_preco', 'respondido')], [
      'Falta mandar', 'Mandando', 'Não sei se foi', 'A mensagem não foi', 'Ainda não respondeu', 'Respondeu. Falta anotar o preço.',
    ]);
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
    const a = {
      deixarPronto: true, janelaSemanas: 4, contarEventos: false, avisarAcimaPontos: 5, altasSeguidas: 0,
      tetoDiaCentavos: 250000, gerenteManda: false, mandarPor: 'so_email', responderEm: '1d', cotarCom: 2,
    };
    // O PIN vai junto quando o teto muda, e não é um ajuste.
    assert.deepEqual([...Object.keys(a), 'pin'].sort(), camposDoDto('AjustesDasComprasDto'));
    assert.deepEqual(Object.keys(c.ajustesNaTela(a)).sort(), Object.keys(a).sort());
    assert.deepEqual(c.corpoDosAjustes(c.ajustesNaTela(a), Object.keys(a)), a);
    assert.deepEqual(c.corpoDosAjustes({ ...c.ajustesNaTela(a), altasSeguidas: '3' }, ['altasSeguidas', 'inventado']), { altasSeguidas: 3 });
    assert.deepEqual([c.mudouOTeto({ tetoDiaCentavos: 0 }), c.mudouOTeto({ cotarCom: 2 })], [true, false]);
    const opcoes = {
      janelaSemanas: c.OPCOES_DA_JANELA, avisarAcimaPontos: c.OPCOES_DOS_PONTOS, altasSeguidas: c.OPCOES_DAS_ALTAS, tetoDiaCentavos: c.OPCOES_DO_TETO,
      mandarPor: c.OPCOES_DO_CANAL, responderEm: c.OPCOES_DO_PRAZO, cotarCom: c.OPCOES_DE_COTAR,
    };
    for (const valores of [a, gravadas.ajustes.deFabrica])
      for (const [campo, lista] of Object.entries(opcoes)) assert.ok(lista.some((o) => o.v === c.ajustesNaTela(valores)[campo]), campo);
    assert.deepEqual(c.OPCOES_DAS_ALTAS.map((o) => o.rotulo), ['Não avisar', 'A partir da 3ª seguida', 'A partir da 5ª seguida']);
    assert.deepEqual(c.OPCOES_DO_TETO.map((o) => semNbsp(o.rotulo)), ['Sem teto: sempre com o PIN', 'R$ 1.000', 'R$ 2.500', 'R$ 5.000']);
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
