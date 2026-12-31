// Confere as fases S3 e S4 da segurança dos alimentos (`src/lib/seguranca-alimentos.ts`, `api-seguranca-alimentos.ts`, `fora-de-venda.ts` e as
// telas de `src/components/seguranca-alimentos/` e `src/components/atendimento/passou-mal/`; protótipo `regem-seguranca-dos-alimentos`, mig
// 637): as listas, os nomes e os tetos da tela contra os da porta (V74), o endereço do curso conferido igual dos dois lados, cada resposta
// gravada do serviço contra o tipo que a tela lê (ERR-1919), cada chamada do cliente contra a rota e o DTO dela (V100, V158), o nome de cada
// ação na Auditoria, os códigos de recusa que a tela trata e os caminhos de menu dos textos (V65). O que ninguém pode escrever (medida que
// ninguém fez, "pode usar", de quem foi a culpa) quem confere é a `textos-proibidos.spec.ts`, dos dois lados.
// Uso: npm run check:equipe-da-cozinha
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const front = join(aqui, '..', 'src');
const servidorSrc = join(aqui, '..', '..', 'backend', 'src');
const modulos = join(servidorSrc, 'modules');
const porta = join(modulos, 'seguranca-alimentos');
const tmp = mkdtempSync(join(tmpdir(), 'check-equipe-da-cozinha-'));

const ler = (arquivo) => readFileSync(arquivo, 'utf8');
const fonteDe = (arquivo) => ts.createSourceFile(arquivo, ler(arquivo), ts.ScriptTarget.ES2022, true);
const emJs = (texto) => ts.transpileModule(texto, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const compilar = (arquivo) => emJs(ler(arquivo)).replace(/from '(?:\.\.?\/)+(?:[\w-]+\/)*([\w-]+)'/g, "from './$1.mjs'");
const abrir = (nome) => import(pathToFileURL(join(tmp, `${nome}.mjs`)).href);
const ordenada = (l) => [...l].sort();
const semComentario = (texto) => texto.replace(/\/\*[\s\S]*?\*\//g, '').split(/\r?\n/).map((l) => l.replace(/(^|\s)\/\/.*$/, '')).join('\n');

/** Os textos de um `type NOME = 'a' | 'b'`. */
function uniaoDe(arquivo, nome) {
  let lista = null;
  fonteDe(arquivo).forEachChild((n) => {
    if (ts.isTypeAliasDeclaration(n) && n.name.text === nome) lista = n.type.types.map((t) => t.literal.text);
  });
  assert.ok(lista, `${nome} não está em ${arquivo}`);
  return lista;
}
/** Algumas declarações do topo de um arquivo do servidor, que juntas não dependem de mais nada. Devolve a última. */
function declaradasEm(arquivo, ...nomes) {
  const texto = nomes.map((nome) => {
    let achada = null;
    fonteDe(arquivo).forEachChild((n) => {
      const tem = ts.isFunctionDeclaration(n) ? n.name?.text === nome : ts.isVariableStatement(n) && n.declarationList.declarations.some((d) => d.name.getText() === nome);
      if (tem) achada = n.getText().replace(/^export /, '');
    });
    assert.ok(achada, `${nome} não está em ${arquivo}`);
    return achada;
  });
  return new Function(`${emJs(texto.join('\n'))}; return ${nomes.at(-1)};`)();
}
/** Compara um valor com um tipo do arquivo, por dentro (o que falta, o que sobra e o que é de outro tipo), e lê os textos de uma união. */
function tiposDe(arquivo) {
  const programa = ts.createProgram([arquivo], { strict: true, noEmit: true, types: [], target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, skipLibCheck: true });
  const tc = programa.getTypeChecker();
  const nomes = tc.getExportsOfModule(tc.getSymbolAtLocation(programa.getSourceFile(arquivo)));
  const doNome = (nome) => {
    const simbolo = nomes.find((s) => s.name === nome);
    assert.ok(simbolo, `${nome} não está em ${arquivo}`);
    return tc.getDeclaredTypeOfSymbol(simbolo);
  };
  const F = ts.TypeFlags;
  const diferencas = (valor, tipo, onde) => {
    const errado = (o) => [`${onde}: ${o}, e veio ${JSON.stringify(valor)?.slice(0, 60)}`];
    if (tipo.isUnion()) {
      // O nulo não disputa com o objeto: senão, a diferença que apareceria é "nulo, e veio um objeto".
      const cabem = tipo.types.filter((t) => valor === null || !(t.flags & F.Null));
      return cabem.map((t) => diferencas(valor, t, onde)).sort((a, b) => a.length - b.length)[0];
    }
    if (tipo.flags & F.Null) return valor === null ? [] : errado('nulo');
    if (tipo.flags & (F.StringLiteral | F.NumberLiteral)) return valor === tipo.value ? [] : errado(JSON.stringify(tipo.value));
    if (tipo.flags & F.BooleanLiteral) return valor === (tipo.intrinsicName === 'true') ? [] : errado(tipo.intrinsicName);
    if (tipo.flags & F.String) return typeof valor === 'string' ? [] : errado('um texto');
    if (tipo.flags & F.Number) return typeof valor === 'number' ? [] : errado('um número');
    if (tc.isArrayType(tipo)) return Array.isArray(valor) ? valor.flatMap((v, i) => diferencas(v, tc.getTypeArguments(tipo)[0], `${onde}[${i}]`)) : errado('uma lista');
    if (!(tipo.flags & (F.Object | F.Intersection))) return valor === undefined ? [] : errado(tc.typeToString(tipo));
    if (typeof valor !== 'object' || valor === null || Array.isArray(valor)) return errado('um objeto');
    const campos = tc.getPropertiesOfType(tipo);
    return [
      ...campos.flatMap((p) => {
        if (p.name in valor) return diferencas(valor[p.name], tc.getTypeOfSymbol(p), `${onde}.${p.name}`);
        return p.flags & ts.SymbolFlags.Optional ? [] : [`${onde}.${p.name}: a tela lê, e o servidor não manda`];
      }),
      ...Object.keys(valor).filter((k) => !campos.some((p) => p.name === k)).map((k) => `${onde}.${k}: o servidor manda, e o tipo da tela não tem`),
    ];
  };
  return {
    comparar: (valor, nome, onde) => diferencas(valor, doNome(nome), onde),
    opcoes: (nome) => ordenada(doNome(nome).types.map((t) => String(t.value))),
  };
}
/** Os campos de cada DTO, com os da classe de que ele herda: `{ classe: { campo: obrigatório? } }`. */
function dtosDe(arquivo, dtos = {}) {
  fonteDe(arquivo).forEachChild((n) => {
    if (!ts.isClassDeclaration(n)) return;
    const mae = n.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]?.expression.getText();
    assert.ok(!mae || dtos[mae], `${n.name.text}: a classe ${mae} veio antes`);
    const campos = { ...(mae ? dtos[mae] : {}) };
    for (const m of n.members) if (ts.isPropertyDeclaration(m)) campos[m.name.getText()] = !m.questionToken;
    dtos[n.name.text] = campos;
  });
  return dtos;
}
/** As rotas de um arquivo de controladores, "MÉTODO /caminho": cada uma com o prefixo da classe dela. */
function rotasDe(arquivo) {
  return ler(arquivo).split(/(?=@Controller\()/).slice(1).flatMap((classe) => {
    const base = /^@Controller\('([^']+)'\)/.exec(classe)[1];
    return [...classe.matchAll(/@(Get|Post|Put|Patch|Delete)\((?:'([^']*)')?\)/g)].map(([, m, c]) => `${m.toUpperCase()} /${base}${c ? `/${c}` : ''}`);
  });
}

try {
  const lib = join(front, 'lib', 'seguranca-alimentos.ts');
  // O `api.ts` de verdade lê o navegador inteiro: aqui basta o que os clientes usam dele. O resto do cliente da cozinha não é desta peça.
  writeFileSync(
    join(tmp, 'api.mjs'),
    `export class ApiError extends Error { constructor(e) { super(e.message); Object.assign(this, e); } }
export const MSG_MUITAS_CHAMADAS = 'muitas'; export const apiBase = () => ''; export const clearToken = () => {}; export const getJwt = () => null;
export const getToken = () => null; export const getUnidadeAtual = () => 'loja-do-topo'; export const getUnidadeFixa = () => null;`,
  );
  writeFileSync(join(tmp, 'anexo-do-servidor.mjs'), `export const nomeDoAnexo = () => '';`);
  writeFileSync(join(tmp, 'contagem-leitura.mjs'), 'export const relogioDaContagem = () => null;');
  writeFileSync(join(tmp, 'fila-do-aparelho.mjs'), 'export const armazemDoNavegador = () => null; export const criarFila = () => ({});');
  writeFileSync(join(tmp, 'leitura-com-aba-visivel.mjs'), 'export const lerComAbaVisivel = () => () => {};');
  for (const nome of ['seguranca-alimentos', 'api-seguranca-alimentos', 'api-cozinha', 'auditoria-alimentos', 'fora-de-venda']) writeFileSync(join(tmp, `${nome}.mjs`), compilar(join(front, 'lib', `${nome}.ts`)));
  const c = await abrir('seguranca-alimentos');
  const { ACOES_DOS_ALIMENTOS } = await abrir('auditoria-alimentos');
  const { apiEquipe, apiRecolhidos, apiForaDeVenda, apiPassouMal } = await abrir('api-seguranca-alimentos');
  const { ONDE_VOLTA_A_VENDER } = await abrir('fora-de-venda');
  const R = JSON.parse(ler(join(aqui, '..', 'roteiros', 'alimentos-respostas.json')));
  const DTOS = {};
  for (const nome of ['equipe', 'recolhidos', 'fora-de-venda', 'caso']) dtosDe(join(porta, 'dto', `${nome}.dto.ts`), DTOS);
  const { comparar, opcoes } = tiposDe(lib);

  // ── V74: as listas, os nomes e os tetos da tela são os da porta ──
  const noArquivo = (nome) => join(porta, `${nome}.ts`);
  const QUEM_CHAMA = declaradasEm(join(servidorSrc, 'common', 'passou-mal.ts'), 'QUEM_CHAMA');
  const PASSOS_MARCADOS = declaradasEm(noArquivo('caso-contas'), 'PASSOS_MARCADOS');
  for (const [tipo, daPorta] of [
    ['SituacaoDaPessoa', declaradasEm(noArquivo('equipe-contas'), 'SITUACOES')],
    ['ChaveDoQueFalta', declaradasEm(noArquivo('equipe-contas'), 'CHAVES_DO_QUE_FALTA')],
    ['Peca', declaradasEm(noArquivo('procedimentos'), 'PROCEDIMENTOS', 'PECAS')],
    ['SituacaoDaPeca', uniaoDe(noArquivo('procedimentos'), 'SituacaoDaPeca')],
    ['MesesDoTreino', declaradasEm(noArquivo('equipe-contas'), 'MESES_DO_TREINO').map(String)],
    ['QuemChama', QUEM_CHAMA],
    ['SituacaoDoRecolhido', declaradasEm(noArquivo('recolhidos-contas'), 'SITUACOES_DO_RECOLHIDO')],
    ['RespostaDoLote', declaradasEm(noArquivo('recolhidos-contas'), 'RESPOSTAS_DO_LOTE')],
    ['OrigemDaRetirada', declaradasEm(noArquivo('fora-de-venda.service'), 'ORIGENS_DA_RETIRADA')],
    ['SituacaoDoCanal', uniaoDe(noArquivo('canais-do-prato'), 'SituacaoDoCanal')],
    ['PassoDoCaso', declaradasEm(noArquivo('caso-contas'), 'PASSOS_DO_CASO')],
    ['MarcaDoCaso', [...PASSOS_MARCADOS, 'mais_de_uma']],
  ])
    assert.deepEqual(opcoes(tipo), ordenada(daPorta), `${tipo}: as opções da porta`);
  assert.match(ler(join(porta, 'dto', 'caso.dto.ts')), /MARCAS_DO_CASO = \[\.\.\.PASSOS_MARCADOS, 'mais_de_uma'\]/, 'as marcas que a porta aceita');
  const nomes = (lista) => Object.fromEntries(lista.map((x) => [x.id, x.nome]));
  assert.deepEqual(nomes(c.SITUACOES_DA_PESSOA), { ...declaradasEm(noArquivo('equipe-contas'), 'NOME_DA_SITUACAO') }, 'as situações da pessoa');
  assert.deepEqual(nomes(c.SITUACOES_DO_RECOLHIDO), { ...declaradasEm(noArquivo('recolhidos-contas'), 'NOME_DO_RECOLHIDO') }, 'as situações do recolhido');
  assert.deepEqual({ ...c.TETO_DO_TEXTO }, { ...declaradasEm(noArquivo('procedimentos'), 'TETO') }, 'os tetos do texto');
  assert.deepEqual(
    [c.TETO_DO_LOTE, c.ETIQUETAS_DO_RECOLHIDO, c.COPIAS_DO_CASO],
    [declaradasEm(noArquivo('lote-da-foto'), 'LOTE_MAXIMO'), declaradasEm(noArquivo('recolhidos-contas'), 'ETIQUETAS_NO_MAXIMO'), declaradasEm(join(porta, 'dto', 'caso.dto.ts'), 'COPIAS_NO_MAXIMO')],
    'os tetos do lote e das etiquetas',
  );
  assert.equal(ONDE_VOLTA_A_VENDER, declaradasEm(join(servidorSrc, 'common', 'fora-de-venda.ts'), 'ONDE_VOLTA_A_VENDER'), 'onde se volta a vender');
  assert.equal(c.SINAL_DO_PAINEL, declaradasEm(join(servidorSrc, 'common', 'passou-mal.ts'), 'SINAL_DO_PAINEL'), 'o sinal que abre o painel');
  assert.match(ler(noArquivo('alimentos.comum')), new RegExp(`'${c.DESLIGADA}'`), 'o código da peça desligada');

  const daTelaDosAjustes = ler(join(front, 'components', 'seguranca-alimentos', 'nos-ajustes.tsx'));
  const opcoesDe = (id) => Object.fromEntries([...new RegExp(`id: '${id}'[\\s\\S]*?opcoes: \\[([\\s\\S]*?)\\],`).exec(daTelaDosAjustes)[1].matchAll(/v: '([^']*)', rotulo: '([^']+)'/g)].map(([, v, rotulo]) => [v, rotulo]));
  assert.deepEqual(opcoesDe('quemChama'), { ...declaradasEm(noArquivo('caso-contas'), 'NOME_DE_QUEM_CHAMA') }, 'quem é chamado, com o nome que o servidor escreve');
  assert.deepEqual(Object.keys(opcoesDe('repetir')), declaradasEm(noArquivo('equipe-contas'), 'MESES_DO_TREINO').map(String), 'de quanto em quanto tempo se refaz o curso');
  assert.ok(daTelaDosAjustes.includes(`Se ninguém pegar em ${declaradasEm(join(servidorSrc, 'common', 'passou-mal.ts'), 'MINUTOS_ATE_O_SEGUINTE')} minutos`), 'os minutos até o seguinte');

  // ── O endereço do curso: a tela segura o que a porta recusaria, e só isso ──
  const daPorta = declaradasEm(noArquivo('equipe.service'), 'enderecoDoCurso').toString();
  const aceita = new Function('recusar', `${daPorta}; return enderecoDoCurso;`)(() => {
    throw new Error('recusado');
  });
  const naPorta = (v) => {
    try {
      return !!aceita(v);
    } catch {
      return false;
    }
  };
  const ENDERECOS = [
    'https://curso.exemplo.org.br/boas-praticas', ' http://curso.exemplo.org.br ', 'curso.exemplo.org.br', 'ftp://curso.exemplo.org.br', 'https://ana:123@curso.exemplo.org.br', 'https://ana@curso.exemplo.org.br',
    'https://localhost/curso', 'javascript:alert(1)', '', 'https://', `https://curso.exemplo.org.br/${'a'.repeat(300)}`, `https://curso.exemplo.org.br/${'a'.repeat(300 - 'https://curso.exemplo.org.br/'.length)}`,
  ];
  for (const v of ENDERECOS) assert.equal(c.enderecoCabe(v), naPorta(v), `o endereço ${v.slice(0, 60)}`);
  assert.deepEqual([c.enderecoCabe(ENDERECOS[0]), c.enderecoCabe(ENDERECOS[2]), c.enderecoCabe(ENDERECOS.at(-1))], [true, false, true]);

  // ── O texto do procedimento: uma linha por item, dentro dos tetos da porta ──
  assert.deepEqual(c.emItens(' Varrer \n\n  Lavar\r\n '), ['Varrer', 'Lavar']);
  const parte = (itens) => [{ titulo: 'Como se faz', itens }];
  assert.equal(c.naoCabe(parte(['a'])), '');
  assert.match(c.naoCabe(parte([])), /em branco/);
  assert.match(c.naoCabe(parte(Array(31).fill('a'))), /30 linhas/);
  assert.match(c.naoCabe(parte(['a'.repeat(501)])), /500 letras/);
  assert.equal(c.naoCabe(parte(Array(30).fill('a'.repeat(500)))), '');

  // ── ERR-1919: cada resposta gravada do serviço cabe inteira no tipo que a tela lê, sem faltar nem sobrar campo ──
  const cada = (x) => Object.entries(x);
  const nada = () => [];
  /** O que o servidor manda além do objeto que a tela guarda: conferido aqui, um por um. */
  const com = (extras, campo) => (x) => {
    assert.deepEqual(ordenada(Object.keys(x)), ordenada([...Object.keys(extras), ...(campo ? [campo] : [])]), 'os campos da gravação');
    for (const [k, tipo] of Object.entries(extras)) assert.equal(typeof x[k], tipo, k);
    return campo ? [['', x[campo]]] : [];
  };
  const GRAVACAO = { feito: 'string', repetido: 'boolean' };
  const semAGravacao = (x) => {
    const { feito, repetido, ...resto } = x;
    assert.deepEqual([typeof feito, typeof repetido], ['string', 'boolean']);
    return [['', resto]];
  };
  /** [os nomes, o tipo, o que comparar em cada um: pares de nome e valor] */
  const DO_TIPO = [
    [/^aba · |^primeira vez( ·|$)/, 'AbaDaEquipe'],
    [/^abas$/, 'AbaDaEquipe', cada],
    [/^gavetas$/, 'GavetaDaPessoa', cada],
    [/^gaveta · /, 'GavetaDaPessoa'],
    [/^certificado · /, 'CertificadoLido'],
    [/^(feito|desfeito) · curso$|^feito · (fora da comida|voltou)$/, 'AnotadoNaPessoa'],
    [/^feito · curso mandado$/, null, com(GRAVACAO)],
    [/^procedimentos · /, 'GavetaDoProcedimento', cada],
    [/^feito · (respondeu uma|respondeu tudo|texto mudado|texto pronto|assinou|mandou para quem falta)$/, 'ProcedimentoGravado'],
    [/^para mim( ·|$)/, 'ParaMim'],
    [/^feito · li$/, 'ParaMim', semAGravacao],
    [/^feito · (pia|outra pia|nome da pia|foto da pia|pia tirada)$/, 'PiasNaTela', com(GRAVACAO, 'pias')],
    [/^funcoes$/, 'FuncaoNaTela', (x) => cada(x.funcoes)],
    [/^feito · funções$/, 'FuncaoNaTela', (x) => cada(com(GRAVACAO, 'funcoes')(x)[0][1])],
    [/^ajustes$/, 'AjustesDosAlimentos', cada],
    [/^ajustes · gerente$/, 'AjustesDosAlimentos'],
    [/^feito · ajustes$/, 'AjustesDosAlimentos', com(GRAVACAO, 'ajustes')],
    [/^recolhidos$/, 'RecolhidosNaTela', cada],
    [/^recolhidos · /, 'RecolhidosNaTela'],
    [/^feito · (lendo|espere)$/, 'RecolhidosNaTela', com({ feito: 'string' }, 'lista')],
    [/^gavetas dos recolhidos$/, 'GavetaDoRecolhido', cada],
    [/^gaveta do recolhido · /, 'GavetaDoRecolhido'],
    [/^lote · /, 'LoteLido'],
    [/^feito · (outro lote|não dá para ler|é o recolhido)$/, 'GavetaDoRecolhido', com(GRAVACAO, 'gaveta')],
    [/^feito · etiquetas( do caso)?$/, null, com({ feito: 'string', etiquetas: 'number' })],
    [/^retrato( ·|$)/, 'RetratoDoPrato'],
    [/^feito · tirou (de venda|pelo caso)$/, 'Retirada'],
    [/^fora de venda( ·|$)/, 'ItemForaDeVenda', (x) => (assert.deepEqual([Object.keys(x), typeof x.podeVoltar], [['itens', 'podeVoltar'], 'boolean']), cada(x.itens))],
    [/^feito · volt(ou a vender|ou numa loja)$/, null, com({ repetido: 'boolean', frase: 'string' })],
    [/^caso( ·|$)/, 'CasoPassouMal'],
    [/^(feito|desfeito) · (já falei|já separei|já avisei|mais de uma pessoa)$/, 'CasoPassouMal', com(GRAVACAO, 'caso')],
    // O tipo é o do link do Mister (`PinDaPagina`), que esta peça só repassa.
    [/^pin( ·|$)/, null, (x) => (assert.ok(['aprovacao', 'criar'].includes(x.tipo) && (x.frase === null || typeof x.frase === 'string'), 'o PIN'), nada())],
  ];
  let comparadas = 0;
  const conferir = (nome, valor, tipo) => {
    assert.deepEqual(comparar(valor, tipo, nome).slice(0, 5), [], `${nome}: a resposta do servidor e o tipo ${tipo} da tela`);
    comparadas++;
  };
  /** O 409 traz o estado de agora, no mesmo formato da leitura. */
  const NO_DETALHE = {
    'pessoa mudou': ['gaveta', 'GavetaDaPessoa'], 'procedimento mudou': ['gaveta', 'GavetaDoProcedimento'], 'pia mudou': ['pias', 'PiasNaTela'], 'ajustes mudaram': ['ajustes', 'AjustesDosAlimentos'],
    'lote mudou': ['gaveta', 'GavetaDoRecolhido'], 'PIN errado': ['restam'], 'PIN errado ao voltar': ['restam'],
  };
  const sobraram = [];
  for (const [nome, valor] of Object.entries(R)) {
    if (nome.startsWith('recusa · ')) {
      const [campo, tipo] = NO_DETALHE[nome.slice('recusa · '.length)] ?? [];
      assert.ok(valor.status >= 400 && valor.corpo.message && valor.corpo.code, `${nome}: diz por quê, com o código`);
      assert.deepEqual(Object.keys(valor.corpo.details ?? {}), campo ? [campo] : [], `${nome}: o que vem junto`);
      if (tipo) conferir(nome, valor.corpo.details[campo], tipo);
      continue;
    }
    const achado = DO_TIPO.find(([qual]) => qual.test(nome));
    if (!achado) sobraram.push(nome);
    else for (const [dentro, x] of (achado[2] ?? ((y) => [['', y]]))(valor)) conferir(`${nome} ${dentro}`.trim(), x, achado[1]);
  }
  assert.deepEqual(sobraram, [], 'as respostas que ninguém comparou com um tipo');

  // ── V130: o gerente só recebe o que é da loja dele ──
  const [centro, norte] = R.abas.centro.lojas;
  const soDoNorte = R.abas.norte.pessoas.map((p) => p.nome).filter((n) => !R.abas.centro.pessoas.some((p) => p.nome === n));
  const doGerente = Object.keys(R).filter((k) => /(gerente|gerente, de quem é do nível dele)$/.test(k) && k !== 'fora de venda · gerente' && k !== 'primeira vez · gerente');
  assert.ok(doGerente.length === 4 && soDoNorte.length >= 5, `achei as respostas do gerente (${doGerente.join(', ')})`);
  for (const k of doGerente) for (const nome of [norte.nome, ...soDoNorte]) assert.doesNotMatch(JSON.stringify(R[k]), new RegExp(`(?<!\\p{L})${nome}(?!\\p{L})`, 'u'), `${k}: nada de ${nome}`);
  assert.ok(R['fora de venda · gerente'].itens.every((i) => i.lojas.every((l) => l.nome === centro.nome)), 'o gerente vê o prato fora de venda na loja dele');

  // ── V100 e V158: cada chamada do cliente existe na porta e leva só o que o DTO lê, com tudo o que ele exige ──
  const chamadas = [];
  globalThis.fetch = async (url, o = {}) => {
    const corpo = o.body instanceof FormData ? Object.fromEntries(o.body) : o.body ? JSON.parse(o.body) : undefined;
    chamadas.push({ metodo: o.method ?? 'GET', url: String(url), corpo, loja: o.headers?.['X-Unidade-Id'] ?? null, credenciais: o.credentials });
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({}), blob: async () => new Blob([]) };
  };
  const rotas = ['equipe', 'para-mim', 'recolhidos', 'fora-de-venda', 'caso'].flatMap((nome) => rotasDe(join(porta, `${nome}.controller.ts`)));
  assert.equal(new Set(rotas).size, rotas.length, 'nenhuma rota repetida');
  const P = '/seguranca-alimentos';
  const loja = { lojaId: 'l1' };
  const versao = '0123456789abcdef01234567';
  const toque = { versao, pedido: 'u-1' };
  const foto = new File(['%PDF-1.7'], 'certificado.pdf');
  const DA_LOJA = 'LerDaLojaDto';
  /** [a chamada, a rota, o DTO, quais campos opcionais vão] */
  const CASOS = [
    [() => apiEquipe.aba(), `GET ${P}/equipe`],
    [() => apiEquipe.aba('l1'), `GET ${P}/equipe`, DA_LOJA, ['lojaId']],
    [() => apiEquipe.pessoa('p1', 'l1'), `GET ${P}/pessoas/:id`, DA_LOJA, ['lojaId']],
    [() => apiEquipe.anotarCurso('p1', { ...loja, ...toque, dia: '2027-01-12', horas: 8, certificado: 'sim' }), `POST ${P}/pessoas/:id/curso`, 'CursoDto'],
    [() => apiEquipe.anotarCurso('p1', { ...loja, ...toque, dia: '2027-01-12', horas: 8, certificado: 'sim', escola: 'Escola' }), `POST ${P}/pessoas/:id/curso`, 'CursoDto', ['escola']],
    [() => apiEquipe.lerCertificado('l1', foto), `POST ${P}/cursos/ler`, { lojaId: true, file: true }],
    [() => apiEquipe.desfazerCurso('c1', { ...loja, versao }), `POST ${P}/cursos/:id/desfazer`, 'ComVersaoDto'],
    [() => apiEquipe.mandarCurso({ ...loja, pedido: 'u-1', pessoas: ['p1'], onde: ENDERECOS[0], prazo: '2027-01-29' }), `POST ${P}/cursos/mandar`, 'MandarCursoDto'],
    [() => apiEquipe.tirarDaComida('p1', { ...loja, pedido: 'u-1' }), `POST ${P}/pessoas/:id/fora-da-comida`, 'ComPedidoDto'],
    [() => apiEquipe.voltou('p1', { ...loja, fora: 'f1' }), `POST ${P}/pessoas/:id/voltou`, 'VoltouDto'],
    [() => apiEquipe.procedimento('limpeza', 'l1'), `GET ${P}/procedimentos/:peca`, DA_LOJA, ['lojaId']],
    [() => apiEquipe.responder('limpeza', { ...loja, versao, respostas: { produto: 'água sanitária' } }), `POST ${P}/procedimentos/:peca/respostas`, 'RespostasDto'],
    [() => apiEquipe.mudarTexto('limpeza', { ...loja, versao, texto: null }), `POST ${P}/procedimentos/:peca/texto`, 'TextoDto'],
    [() => apiEquipe.assinar('limpeza', { ...loja, ...toque, pin: '482913' }), `POST ${P}/procedimentos/:peca/assinar`, 'AssinarDto'],
    [() => apiEquipe.mandarProcedimento('limpeza', { ...loja, pedido: 'u-1' }), `POST ${P}/procedimentos/:peca/mandar`, 'ComPedidoDto'],
    [() => apiEquipe.pin(), `GET ${P}/fora-de-venda/aprovacao`],
    [() => apiEquipe.incluirPia({ ...loja, nome: 'Cozinha' }), `POST ${P}/pias`, 'PiaNovaDto'],
    [() => apiEquipe.mudarPia('x1', { ...loja, versao, nome: 'Vestiário' }), `POST ${P}/pias/:id`, 'PiaMudadaDto'],
    [() => apiEquipe.fotoDaPia('x1', { ...loja, versao, fotoRef: 'https://fotos.exemplo/f.jpg' }), `POST ${P}/pias/:id/foto`, 'FotoDaPiaDto'],
    [() => apiEquipe.tirarPia('x1', { ...loja, versao }), `POST ${P}/pias/:id/tirar`, 'ComVersaoDto'],
    [() => apiEquipe.cartaz('l1'), `GET ${P}/cartaz.pdf`, DA_LOJA, ['lojaId']],
    [() => apiEquipe.pasta('l1'), `GET ${P}/pasta.pdf`, DA_LOJA, ['lojaId']],
    [() => apiEquipe.funcoes(), `GET ${P}/funcoes`],
    [() => apiEquipe.responderFuncoes({ funcoes: [{ id: 'f1', mexe: 'sim' }] }), `POST ${P}/funcoes`, 'FuncoesDto'],
    [() => apiEquipe.ajustes(), `GET ${P}/ajustes`],
    [() => apiEquipe.ajustes('l1'), `GET ${P}/ajustes`, DA_LOJA, ['lojaId']],
    [() => apiEquipe.mudarAjustes({ ...loja, versao, repetir: 24 }), `POST ${P}/ajustes`, 'AjustesDaLojaDto', ['repetir']],
    [
      () => apiEquipe.mudarAjustes({ ...loja, versao, responsavelId: null, repetir: 6, cursoOnde: null, lerAnvisa: false, quemChama: 'os_dois' }), `POST ${P}/ajustes`, 'AjustesDaLojaDto',
      ['responsavelId', 'repetir', 'cursoOnde', 'lerAnvisa', 'quemChama'],
    ],
    [() => apiEquipe.paraMim(), `GET ${P}/para-mim`],
    [() => apiEquipe.li({ documento: 'd1', versao: 1 }), `POST ${P}/para-mim/li`, 'LiDto'],
    [() => apiRecolhidos.lista(), `GET ${P}/recolhidos`],
    [() => apiRecolhidos.lista('l1'), `GET ${P}/recolhidos`, DA_LOJA, ['lojaId']],
    [() => apiRecolhidos.lerAgora(), `POST ${P}/recolhidos/ler-agora`],
    [() => apiRecolhidos.lerAgora('l1'), `POST ${P}/recolhidos/ler-agora`, DA_LOJA, ['lojaId']],
    [() => apiRecolhidos.abrir('r1'), `GET ${P}/recolhidos/:id`],
    [() => apiRecolhidos.conferir('r1', { resposta: 'ilegivel', ...toque }), `POST ${P}/recolhidos/:id/lote`, 'LoteDto'],
    [() => apiRecolhidos.conferir('r1', { resposta: 'outro', ...toque, lote: 'CF-2211', fotoRef: 'https://fotos.exemplo/f.jpg' }), `POST ${P}/recolhidos/:id/lote`, 'LoteDto', ['lote', 'fotoRef']],
    [() => apiRecolhidos.lerLote('r1', foto), `POST ${P}/recolhidos/:id/lote/ler`, { file: true }],
    [() => apiRecolhidos.etiquetas('r1', 3), `POST ${P}/recolhidos/:id/etiquetas`, 'EtiquetasDto', ['quantas']],
    [() => apiForaDeVenda.lista(), `GET ${P}/fora-de-venda`],
    [() => apiForaDeVenda.retrato('p1', { origem: 'recolhido', origemId: 'r1' }), `GET ${P}/fora-de-venda/:produtoId`, 'DeOndeDto', ['origemId']],
    [() => apiForaDeVenda.retrato('p1', { origem: 'a_mao', todas: 'sim' }), `GET ${P}/fora-de-venda/:produtoId`, 'DeOndeDto', ['todas']],
    [() => apiForaDeVenda.tirar({ origem: 'caso', origemId: 'c1', produtoId: 'p1', pedido: 'u-1' }), `POST ${P}/fora-de-venda`, 'TirarDto', ['origemId']],
    [() => apiForaDeVenda.tirar({ origem: 'a_mao', lojaId: 'l1', produtoId: 'p1', pedido: 'u-1' }), `POST ${P}/fora-de-venda`, 'TirarDto', ['lojaId']],
    [() => apiForaDeVenda.voltar('p1', { lojaIds: ['l1'], visto: versao, pin: '482913' }), `POST ${P}/fora-de-venda/:produtoId/voltar`, 'VoltarDto'],
    [() => apiPassouMal.abrir('c1'), `GET ${P}/casos/:id`],
    [() => apiPassouMal.pdf('c1'), `GET ${P}/casos/:id/pdf`],
    [() => apiPassouMal.marcar('c1', { passo: 'separar', pedido: 'u-1' }), `POST ${P}/casos/:id/passos`, 'PassoDto'],
    [() => apiPassouMal.desfazer('c1', 'm1'), `POST ${P}/casos/:id/passos/:marca/desfazer`],
    [() => apiPassouMal.etiquetas('c1', 2), `POST ${P}/casos/:id/etiquetas`, 'CopiasDto', ['copias']],
  ];
  for (const [chamar, rota, classe, opcionais = []] of CASOS) {
    chamadas.length = 0;
    await chamar();
    assert.equal(chamadas.length, 1, `${rota}: uma chamada`);
    const [{ metodo, url, corpo, loja: emUso, credenciais }] = chamadas;
    assert.ok(rotas.includes(rota), `${rota} existe na porta`);
    assert.equal(metodo, rota.split(' ')[0], `${rota}: o método`);
    assert.deepEqual([emUso, credenciais], ['loja-do-topo', 'include'], `${rota}: a loja e a sessão`);
    const [semConsulta, consulta] = url.split('?');
    assert.match(semConsulta, new RegExp(`^${rota.replace(/^\w+ /, '').replace(/\./g, '\\.').replace(/:\w+/g, '[^/?]+')}$`), `${rota}: o caminho`);
    if (!classe) {
      assert.ok(!consulta && Object.keys(corpo ?? {}).length === 0, `${rota}: não leva nada`);
      continue;
    }
    const campos = typeof classe === 'string' ? DTOS[classe] : classe;
    assert.ok(campos, `${classe}: a classe da porta`);
    const mandados = consulta ? [...new URLSearchParams(consulta).keys()] : Object.keys(corpo);
    assert.deepEqual(ordenada(mandados), ordenada([...Object.keys(campos).filter((k) => campos[k]), ...opcionais]), `${rota}: os campos que vão e os da porta`);
    for (const k of opcionais) assert.equal(campos[k], false, `${rota}: ${k} é opcional`);
    if (classe === 'FuncoesDto') assert.deepEqual(ordenada(Object.keys(corpo.funcoes[0])), ordenada(Object.keys(DTOS.FuncaoRespondidaDto)), 'a resposta de uma função');
  }
  assert.deepEqual(ordenada(new Set(CASOS.map(([, rota]) => rota))), ordenada(rotas), 'as rotas da porta e as desta tabela');
  const conferidas = CASOS.map(([chamar]) => String(chamar)).join('\n');
  for (const [nome, cliente] of Object.entries({ apiEquipe, apiRecolhidos, apiForaDeVenda, apiPassouMal }))
    assert.deepEqual(Object.keys(cliente).filter((f) => !conferidas.includes(`${nome}.${f}(`)), [], `${nome}: as chamadas que ninguém conferiu`);
  // Tirar alguém da comida não tem lugar para escrever o porquê, nem o caso do cliente: nenhuma porta tem esse campo.
  const deTexto = Object.entries(DTOS).flatMap(([classe, campos]) => Object.keys(campos).filter((k) => /motivo|obs|texto|porque|resultado|descri|sentiu/i.test(k)).map((k) => `${classe}.${k}`));
  assert.deepEqual(deTexto, ['TextoDto.texto'], 'os textos que a porta lê: só o do procedimento');

  // ── A Auditoria: cada ação que o servidor grava tem nome na tela, e nenhuma sobra ──
  const doModulo = [porta, join(porta, 'dto')].flatMap((pasta) => readdirSync(pasta).filter((a) => a.endsWith('.ts') && !a.includes('spec')).map((a) => join(pasta, a)));
  const servidor = doModulo.map(ler).join('\n');
  const gravadas = new Set([
    ...[...servidor.matchAll(/anotar\(\s*this\.auditoria, tx, u, '([a-z_]+)'/g)].map((m) => `alimentos_${m[1]}`),
    // `procedimento_${acao}`: a gravação das respostas e a do texto passam pelo mesmo lugar.
    ...[...ler(noArquivo('procedimentos.service')).matchAll(/acao: '([a-z_]+)', feito|texto: [^\n]*acao: '([a-z_]+)'/g)].map((m) => `alimentos_procedimento_${m[1] ?? m[2]}`),
    ...[...servidor.matchAll(/acao: '(alimentos_[a-z_]+)'/g)].map((m) => m[1]),
    declaradasEm(join(modulos, 'mister', 'mister-aprovacao.service.ts'), 'ACAO_PIN_ERRADO_NOS_ALIMENTOS'),
  ]);
  assert.deepEqual(ordenada(Object.keys(ACOES_DOS_ALIMENTOS)), ordenada(gravadas), 'as ações e os nomes');
  assert.match(ler(join(front, 'app', 'auditoria', 'page.tsx')), /\.\.\.ACOES_DOS_ALIMENTOS/);

  // ── Os arquivos das telas ──
  const daPasta = (...caminho) => readdirSync(join(front, ...caminho)).map((a) => join(front, ...caminho, a));
  const telas = [
    lib, join(front, 'lib', 'api-seguranca-alimentos.ts'), join(front, 'lib', 'fora-de-venda.ts'), join(front, 'lib', 'auditoria-alimentos.ts'),
    ...daPasta('components', 'seguranca-alimentos'), ...daPasta('components', 'atendimento', 'passou-mal'),
  ];
  // Cada recusa que a tela trata pelo código é uma que o servidor manda. A data do exame é gravada pela porta da Saúde e segurança.
  const daSaude = readdirSync(join(modulos, 'saude-trabalho')).filter((a) => a.endsWith('.ts') && !a.includes('spec')).map((a) => ler(join(modulos, 'saude-trabalho', a))).join('\n');
  const codigos = new Set(telas.flatMap((t) => [...ler(t).matchAll(/'([A-Z]{2,}(?:_[A-Z]+)*)'/g)].map((m) => m[1])).filter((x) => x.length > 4 && x !== 'POST'));
  assert.ok(codigos.size >= 6, `achei os códigos que a tela trata (${[...codigos].join(', ')})`);
  // A falha de dentro sai com um código comum, em todas as rotas.
  const comuns = ler(join(servidorSrc, 'common', 'errors', 'error-codes.ts'));
  for (const code of codigos) assert.ok(new RegExp(`['"]${code}['"]`).test(servidor + daSaude + comuns), `o servidor manda ${code}`);
  for (const t of telas) {
    const texto = semComentario(ler(t));
    const nome = t.slice(front.length + 1);
    // V46: o "hoje" e os dias que cada campo aceita vêm do servidor.
    assert.doesNotMatch(texto, /toISOString\(\)|new Date\(\)|Date\.now\(\)/, `${nome}: o dia da loja`);
    assert.doesNotMatch(texto, /—/, `${nome}: sem travessão no texto`);
    assert.doesNotMatch(texto, /type=["{']+password|window\.(prompt|confirm|alert)/, `${nome}: sem janela do navegador`);
  }

  // ── O menu ──
  const menu = ler(join(front, 'components', 'app-shell', 'shell.tsx'));
  assert.match(ler(join(modulos, 'modulo', 'modulo.service.ts')), /out\.seguranca_alimentos = true/, 'o servidor manda a chave');
  const paginaDasPartes = ler(join(front, 'app', 'docs', 'page.tsx'));
  assert.match(paginaDasPartes, /key: 'equipe'[^}]*chaves: \['seguranca_alimentos'\]/, 'a aba espera a chave do servidor');
  assert.match(paginaDasPartes, /LIGADAS\.filter\(\(p\) => p\.chaves\.some\(ligada\)\)/, 'e só aparece com a chave ligada');
  // V65: cada caminho de menu escrito nos textos, da tela e do servidor, existe com esse nome.
  const noMenu = (nome) => menu.includes(`label: '${nome}'`);
  const emCadastros = (titulo) => menu.includes("'Cadastros'") && ler(join(front, 'components', 'cadastros', 'build-secoes.ts')).includes(`titulo: '${titulo}'`);
  const noEstoque = (aba) => noMenu('Estoque') && ler(join(front, 'components', 'estoque', 'abas-estoque.tsx')).includes(`label: '${aba}'`);
  const cardapio = () => noMenu('Cadastros') && /onNavigate\('\/produtos'\)[\s\S]{0,900}Cardápio/.test(ler(join(front, 'components', 'cadastros', 'cadastros-hub.tsx')));
  const noCardapio = (aba) => cardapio() && ler(join(front, 'app', 'produtos', 'page.tsx')).includes(`'${aba}']`);
  const ONDE = {
    'Cadastros › Cardápio': cardapio,
    'Cadastros › Cardápio › Avisos ao cliente': () => noCardapio('Avisos ao cliente'),
    'Cadastros › Funções': () => emCadastros('Funções'),
    'Checklist & registros › Equipe e procedimentos': () => noMenu('Checklist & registros') && ler(join(front, 'app', 'docs', 'page.tsx')).includes('Equipe e procedimentos'),
    'Configurações › Cozinha e alimentos': () => noMenu('Configurações') && noMenu('Cozinha e alimentos'),
    'Configurações › Impressoras e cupons': () => noMenu('Configurações') && noMenu('Impressoras e cupons'),
    'Delivery › Configurações › Atendimento': () =>
      noMenu('Delivery') && ler(join(front, 'components', 'delivery', 'config-panel.tsx')).includes("label: 'Atendimento'") &&
      ler(join(front, 'components', 'atendimento', 'ajustes-do-atendimento.tsx')).includes("'Gerente no WhatsApp'"),
    'Estoque › Etiquetas': () => noEstoque('Etiquetas'),
    'Estoque › Produtos': () => noEstoque('Produtos'),
    'Estoque › Validades': () => noEstoque('Validades'),
    // Onde cada um cria o PIN de aprovação.
    'Mister › Pessoas': () => noMenu('Mister') && ler(join(front, 'app', 'mister', 'page.tsx')).includes("pessoas: 'Pessoas'"),
    'Pessoas › Saúde e segurança': () => noMenu('Saúde e segurança'),
  };
  const citados = new Set();
  for (const texto of [...telas, ...doModulo].map((t) => semComentario(ler(t))))
    for (const [achado] of texto.matchAll(/(Atendimento|Cadastros|Checklist & registros|Configurações|Delivery|Escalas|Estoque|Financeiro|Mister|Pessoas) › [A-ZÀ-Ú][^."'`<>,;:()&{}|\n]*/g)) citados.add(achado.trim());
  assert.ok(citados.size >= 6, 'achei os caminhos citados');
  for (const x of citados) {
    const conhecido = Object.keys(ONDE).filter((k) => x === k || x.startsWith(`${k} `)).sort((a, b) => b.length - a.length)[0];
    assert.ok(conhecido, `"${x}" não está nos caminhos que esta conferência conhece`);
    assert.ok(ONDE[conhecido](), `"${conhecido}" existe no menu com esse nome`);
  }

  console.log(`check:equipe-da-cozinha ok (${CASOS.length} chamadas contra ${rotas.length} rotas, ${comparadas} respostas do servidor, ${codigos.size} recusas, ${gravadas.size} ações na Auditoria, ${citados.size} caminhos de menu)`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
