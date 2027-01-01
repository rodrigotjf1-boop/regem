// Os ajudantes das conferências que comparam a tela com a porta da API (`check-prazos-pessoas.mjs`, `check-gorjeta.mjs`): ler do código do
// servidor as listas, os DTOs e as rotas, comparar uma resposta gravada com o tipo que a tela lê (ERR-1919) e conferir cada chamada do cliente
// contra a rota e o DTO dela (V100, V158). Não é uma conferência: quem roda é cada `check-*.mjs`.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
export const front = join(aqui, '..', 'src');
export const modulos = join(aqui, '..', '..', 'backend', 'src', 'modules');

/** O arquivo com as quebras de linha do repositório: a cópia do Windows troca cada uma por duas letras. */
export const ler = (arquivo) => readFileSync(arquivo, 'utf8').replace(/\r\n/g, '\n');
const fonteDe = (arquivo) => ts.createSourceFile(arquivo, ler(arquivo), ts.ScriptTarget.ES2022, true);
/** As respostas de verdade que um roteiro usa (`backend/src/common/respostas-do-roteiro.teste-spec.ts`). */
export const respostasGravadas = (arquivo) => JSON.parse(ler(join(aqui, '..', 'roteiros', arquivo)));
export const ordenada = (l) => [...l].sort();
export const semNbsp = (s) => String(s).replace(/\u00a0|\u202f/g, ' ');
// `\r?\n`: na cópia do Windows o fim de linha é CRLF, e com o `\r` no fim o comentário não saía do texto.
export const semComentario = (texto) => texto.replace(/\/\*[\s\S]*?\*\//g, '').split(/\r?\n/).map((l) => l.replace(/(^|\s)\/\/.*$/, '')).join('\n');
/** Os arquivos `.ts` de uma pasta do servidor, sem as specs. */
export const arquivosDe = (pasta) => readdirSync(pasta).filter((a) => a.endsWith('.ts') && !a.includes('spec')).map((a) => join(pasta, a));

/** Os textos (ou os números, como texto) de um `const NOME = [...]` no topo do arquivo. */
export function listaDe(arquivo, nome) {
  let achada = null;
  fonteDe(arquivo).forEachChild((n) => {
    if (!ts.isVariableStatement(n)) return;
    for (const d of n.declarationList.declarations) if (d.name.getText() === nome && d.initializer) achada = ts.isAsExpression(d.initializer) ? d.initializer.expression : d.initializer;
  });
  assert.ok(achada, `${nome} não está em ${arquivo}`);
  return achada.elements.map((e) => e.text);
}
/** Os textos de um `type NOME = 'a' | 'b'`. */
export function uniaoDe(arquivo, nome) {
  let lista = null;
  fonteDe(arquivo).forEachChild((n) => {
    if (ts.isTypeAliasDeclaration(n) && n.name.text === nome) lista = n.type.types.map((t) => t.literal.text);
  });
  assert.ok(lista, `${nome} não está em ${arquivo}`);
  return lista;
}
/** Uma função do servidor que não depende de mais nada, tirada do arquivo dela. */
export function funcaoDe(arquivo, nome) {
  let texto = null;
  fonteDe(arquivo).forEachChild((n) => {
    if (ts.isFunctionDeclaration(n) && n.name?.text === nome) texto = n.getText().replace(/^export /, '');
  });
  assert.ok(texto, `${nome} não está em ${arquivo}`);
  return new Function(`${ts.transpileModule(texto, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText}; return ${nome};`)();
}
/** Compara um valor com um tipo do arquivo, por dentro: o que falta, o que sobra e o que é de outro tipo. */
export function comparador(arquivo) {
  const programa = ts.createProgram([arquivo], { strict: true, noEmit: true, types: [], target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, skipLibCheck: true });
  const tc = programa.getTypeChecker();
  const nomes = tc.getExportsOfModule(tc.getSymbolAtLocation(programa.getSourceFile(arquivo)));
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
    // `[string, string]`: o mesmo número de itens, cada um do tipo do lugar dele.
    if (tc.isTupleType(tipo)) {
      const itens = tc.getTypeArguments(tipo);
      return Array.isArray(valor) && valor.length === itens.length ? valor.flatMap((v, i) => diferencas(v, itens[i], `${onde}[${i}]`)) : errado(`${itens.length} itens`);
    }
    if (!(tipo.flags & (F.Object | F.Intersection))) return valor === undefined ? [] : errado(tc.typeToString(tipo));
    if (typeof valor !== 'object' || valor === null || Array.isArray(valor)) return errado('um objeto');
    // `Record<string, …>`: qualquer nome serve, e cada valor é do tipo dele.
    const deTudo = tc.getIndexTypeOfType(tipo, ts.IndexKind.String);
    if (deTudo) return Object.entries(valor).flatMap(([k, v]) => diferencas(v, deTudo, `${onde}.${k}`));
    const campos = tc.getPropertiesOfType(tipo);
    return [
      ...campos.flatMap((p) => {
        if (p.name in valor) return diferencas(valor[p.name], tc.getTypeOfSymbol(p), `${onde}.${p.name}`);
        return p.flags & ts.SymbolFlags.Optional ? [] : [`${onde}.${p.name}: a tela lê, e o servidor não manda`];
      }),
      ...Object.keys(valor).filter((k) => !campos.some((p) => p.name === k)).map((k) => `${onde}.${k}: o servidor manda, e o tipo da tela não tem`),
    ];
  };
  return (valor, nome, onde) => {
    const simbolo = nomes.find((s) => s.name === nome);
    assert.ok(simbolo, `${nome} não está em ${arquivo}`);
    return diferencas(valor, tc.getDeclaredTypeOfSymbol(simbolo), onde);
  };
}
/** Os campos de cada DTO do arquivo, com os da classe de que ele herda: `{ classe: { campo: obrigatório? } }`. */
export function dtosDe(arquivo) {
  const dtos = {};
  fonteDe(arquivo).forEachChild((n) => {
    if (!ts.isClassDeclaration(n)) return;
    const mae = n.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]?.expression.getText();
    const campos = { ...(mae ? dtos[mae] : {}) };
    for (const m of n.members) if (ts.isPropertyDeclaration(m)) campos[m.name.getText()] = !m.questionToken;
    dtos[n.name.text] = campos;
  });
  return dtos;
}
/** As rotas de cada controlador do arquivo, "MÉTODO /caminho". */
export function rotasDe(arquivo) {
  const [, ...partes] = ler(arquivo).split(/@Controller\(/);
  assert.ok(partes.length, `os controladores de ${arquivo}`);
  return partes.flatMap((parte) => {
    const base = /^'([^']+)'\)/.exec(parte)?.[1];
    assert.ok(base, `o prefixo de um controlador de ${arquivo}`);
    return [...parte.matchAll(/@(Get|Post|Put|Patch|Delete)\((?:'([^']*)')?\)/g)].map(([, m, c]) => `${m.toUpperCase()} /${base}${c ? `/${c}` : ''}`);
  });
}

/** Os módulos de `src/lib` compilados para rodar aqui, cada um pelo nome. `fim()` apaga a pasta em que ficam. */
export function osModulos(...nomes) {
  const tmp = mkdtempSync(join(tmpdir(), 'porta-da-tela-'));
  // O `api.ts` de verdade lê o navegador inteiro: aqui basta o que o cliente usa dele.
  writeFileSync(
    join(tmp, 'api.mjs'),
    `export class ApiError extends Error { constructor(e) { super(e.message); Object.assign(this, e); } }
export const MSG_MUITAS_CHAMADAS = 'muitas'; export const apiBase = () => ''; export const clearToken = () => {}; export const getJwt = () => null;
export const getUnidadeAtual = () => 'loja-do-topo'; export const getToken = () => null; export const getUnidadeFixa = () => null; export const getDistToken = () => 'o-do-console';
const pedir = (method) => (url, corpo) => fetch(url, { method, headers: { 'X-Unidade-Id': getUnidadeAtual() }, body: corpo && JSON.stringify(corpo) }).then((r) => r.json());
export const api = { get: pedir('GET'), post: pedir('POST'), put: pedir('PUT'), del: pedir('DELETE'), patch: pedir('PATCH') };`,
  );
  writeFileSync(join(tmp, 'anexo-do-servidor.mjs'), `export const nomeDoAnexo = () => '';`);
  const { ESNext } = ts.ModuleKind;
  for (const nome of nomes) {
    const { outputText } = ts.transpileModule(ler(join(front, 'lib', `${nome}.ts`)), { compilerOptions: { module: ESNext, target: ts.ScriptTarget.ES2020 } });
    writeFileSync(join(tmp, `${nome}.mjs`), outputText.replace(/from '\.\/([\w-]+)'/g, "from './$1.mjs'"));
  }
  return {
    abrir: (nome) => import(pathToFileURL(join(tmp, `${nome}.mjs`)).href),
    fim: () => rmSync(tmp, { recursive: true, force: true }),
  };
}

/** Arquivos do servidor feitos só de contas, compilados para rodar aqui. `noLugar`: o texto que fica no lugar de cada import que roda. */
export function moduloDoServidor() {
  const tmp = mkdtempSync(join(tmpdir(), 'porta-da-tela-servidor-'));
  let n = 0;
  return {
    abrir: (arquivo, noLugar = {}) => {
      let { outputText } = ts.transpileModule(ler(arquivo), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } });
      for (const [caminho, texto] of Object.entries(noLugar)) {
        const nome = `peca-${++n}.mjs`;
        writeFileSync(join(tmp, nome), texto);
        outputText = outputText.replace(`from '${caminho}'`, `from './${nome}'`);
      }
      const soltos = [...outputText.matchAll(/from ['"](\.\.?\/(?!peca-)[^'"]+)['"]/g)].map(([, x]) => x);
      assert.deepEqual(soltos, [], `${arquivo}: imports sem o que pôr no lugar`);
      const saida = join(tmp, `modulo-${++n}.mjs`);
      writeFileSync(saida, outputText);
      return import(pathToFileURL(saida).href);
    },
    fim: () => rmSync(tmp, { recursive: true, force: true }),
  };
}

/** Os tipos `[os nomes, o tipo, como abrir]` contra as respostas gravadas. Devolve quantas comparou e as que ninguém disse de que tipo são. */
export function compararComOsTipos(respostas, tipos, comparar) {
  let comparadas = 0;
  const conferir = (nome, valor, tipo, com = comparar) => {
    assert.deepEqual(com(valor, tipo, nome).slice(0, 5), [], `${nome}: a resposta do servidor e o tipo ${tipo} da tela`);
    comparadas++;
  };
  const sobraram = [];
  for (const [nome, valor] of Object.entries(respostas)) {
    if (nome.startsWith('recusa · ')) continue;
    const achado = tipos.find(([qual]) => qual.test(nome));
    if (!achado) {
      sobraram.push(nome);
      continue;
    }
    for (const [dentro, x] of (achado[2] ?? ((y) => [['', y]]))(valor)) conferir(`${nome} ${dentro}`.trim(), x, achado[1]);
  }
  return { conferir, sobraram, quantas: () => comparadas };
}

/** Cada caso `[a chamada, a rota, o DTO, os campos opcionais que vão]` contra a porta: o caminho, a loja e só os campos que o DTO lê. */
export async function conferirAsChamadas({ casos, rotas, dtos, cliente, nomeDoCliente, param = /:(id|pessoa)/g, extras = {}, deOutraPorta = {} }) {
  const chamadas = [];
  globalThis.fetch = async (url, o = {}) => {
    const corpo = o.body instanceof FormData ? Object.fromEntries(o.body) : o.body ? JSON.parse(o.body) : undefined;
    chamadas.push({ metodo: o.method ?? 'GET', url: String(url), corpo, loja: o.headers['X-Unidade-Id'] ?? null });
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({}), blob: async () => new Blob([]) };
  };
  assert.equal(new Set(rotas).size, rotas.length, 'nenhuma rota repetida');
  for (const [chamar, rota, classe, opcionais] of casos) {
    chamadas.length = 0;
    await chamar();
    assert.equal(chamadas.length, 1, `${rota}: uma chamada`);
    const [{ metodo, url, corpo, loja }] = chamadas;
    assert.ok(rota in deOutraPorta || rotas.includes(rota), `${rota} existe na porta`);
    assert.equal(metodo, rota.split(' ')[0], `${rota}: o método`);
    assert.equal(loja, deOutraPorta[rota] ?? 'loja-do-topo', `${rota}: a loja`);
    const [semConsulta, consulta] = url.split('?');
    assert.match(semConsulta, new RegExp(`^${rota.replace(/^\w+ /, '').replace(param, '[^/?]+')}$`), `${rota}: o caminho`);
    if (!classe) {
      assert.ok(!consulta && Object.keys(corpo ?? {}).length === 0, `${rota}: não leva nada`);
      continue;
    }
    const campos = typeof classe === 'string' ? { ...dtos[classe], ...(extras[classe] ?? {}) } : classe;
    const mandados = consulta ? [...new URLSearchParams(consulta).keys()] : Object.keys(corpo ?? {});
    const obrigatorios = Object.keys(campos).filter((k) => campos[k]);
    assert.deepEqual(ordenada(mandados), ordenada([...obrigatorios, ...opcionais]), `${rota}: os campos que vão e os da porta`);
    for (const k of opcionais) assert.equal(campos[k], false, `${rota}: ${k} é opcional`);
  }
  assert.deepEqual(ordenada(new Set(casos.map(([, rota]) => rota).filter((r) => !(r in deOutraPorta)))), ordenada(rotas), 'as rotas da porta e as desta tabela');
  const naoConferidas = Object.keys(cliente).filter((nome) => !casos.some(([chamar]) => String(chamar).includes(`${nomeDoCliente}.${nome}(`)));
  assert.deepEqual(naoConferidas, [], 'as chamadas do cliente que ninguém conferiu');
}

/** Cada código de recusa que os arquivos da tela citam é um que o servidor manda. Devolve quantos achou. */
export function conferirAsRecusas(telas, servidor) {
  const daTela = new Set(['INTERNAL_ERROR', 'AUTH_UNAUTHENTICATED', 'MUITAS_CHAMADAS']);
  const codigos = new Set(telas.flatMap((t) => [...ler(t).matchAll(/'([A-Z]{2,}(?:_[A-Z]+)+)'/g)].map((m) => m[1])).filter((x) => !daTela.has(x)));
  for (const code of codigos) assert.ok(new RegExp(`['"]${code}['"]`).test(servidor), `o servidor manda ${code}`);
  return codigos.size;
}

/** O que nenhuma tela com PIN e com dia pode ter: campo de senha, o "hoje" do aparelho e o travessão no lugar do texto. */
export function conferirOsTextos(telas, maisUma = () => {}) {
  for (const t of telas) {
    const texto = semComentario(ler(t));
    const nome = t.slice(front.length + 1);
    // V54: o PIN nunca vai em campo de senha nem em `prompt` (o PC da loja é de todos).
    assert.doesNotMatch(texto, /type=["{']+password|window\.prompt/, `${nome}: o PIN fora de campo de senha`);
    // V46: o "hoje" sai do servidor ou do `hojeNaLoja()`.
    assert.doesNotMatch(texto, /toISOString\(\)\.slice\(0, 10\)|new Date\(\)/, `${nome}: o dia da loja`);
    assert.doesNotMatch(texto, /—/, `${nome}: sem travessão no texto`);
    maisUma(texto, nome);
  }
}

const doFront = (...partes) => ler(join(front, ...partes));
const menu = () => doFront('components', 'app-shell', 'shell.tsx');
export const temNoMenu = (...nomes) => nomes.every((n) => menu().includes(`label: '${n}'`));
const desligamento = () => doFront('components', 'pessoas', 'desligamento-card.tsx');
/** Cada caminho de menu que os textos dos prazos e da gorjeta citam, e a prova de que ele existe com esse nome (V65). */
const ONDE = {
  'Cadastros › Cardápio': () => temNoMenu('Cadastros') && />Cardápio<\/h3>/.test(doFront('components', 'cadastros', 'cadastros-hub.tsx')),
  'Cadastros › Cardápio › Avisos ao cliente': () => temNoMenu('Cadastros') && doFront('app', 'produtos', 'page.tsx').includes("['avisos', 'Avisos ao cliente']"),
  'Cadastros › Colaboradores': () => menu().includes("'Cadastros'") && doFront('components', 'cadastros', 'build-secoes.ts').includes("titulo: 'Colaboradores'"),
  'Pessoas › Prazos e sindicato': () => temNoMenu('Prazos e sindicato'),
  'Pessoas › Prazos e sindicato › Gorjeta': () => temNoMenu('Prazos e sindicato') && /\{ key: 'gorjeta', label: 'Gorjeta' \}/.test(doFront('app', 'prazos-pessoas', 'page.tsx')),
  'Pessoas › Prazos e sindicato › Sindicato': () => temNoMenu('Prazos e sindicato') && /\{ key: 'sindicato', label: 'Sindicato' \}/.test(doFront('app', 'prazos-pessoas', 'page.tsx')),
  'Pessoas › Candidatos': () => temNoMenu('Candidatos'),
  'Pessoas › Candidatos › Vagas abertas': () => temNoMenu('Candidatos') && doFront('app', 'candidatos', 'page.tsx').includes("label: 'Vagas abertas'"),
  'Pessoas › Contratação': () => temNoMenu('Contratação'),
  'Pessoas › Contratação › Ajustes': () => temNoMenu('Contratação') && doFront('app', 'contratacao', 'page.tsx').includes("label: 'Ajustes'"),
  'Pessoas › Gerenciamento de ponto': () => temNoMenu('Gerenciamento de ponto'),
  'Pessoas › Gerenciamento de ponto › Desligamento de colaborador': () => temNoMenu('Gerenciamento de ponto') && desligamento().includes('Desligamento de colaborador'),
  'Pessoas › Gerenciamento de ponto › Registrar desligamento': () => temNoMenu('Gerenciamento de ponto') && desligamento().includes("'Registrar desligamento'"),
  'Configurações › Dados e câmeras': () => temNoMenu('Dados e câmeras'),
  'Financeiro › Impostos e obrigações': () => temNoMenu('Impostos e obrigações'),
  'Delivery › WhatsApp': () => temNoMenu('WhatsApp'),
  'Delivery › Painel': () => menu().includes("{ href: '/delivery', label: 'Painel'"),
  'Delivery › Entregadores': () => temNoMenu('Entregadores'),
  'Delivery › Entregadores › De fora': () => temNoMenu('Entregadores') && doFront('app', 'delivery', 'entregadores', 'page.tsx').includes("{ key: 'defora', label: 'De fora' }"),
  'Delivery › Relatórios de entrega › De fora': () => temNoMenu('Relatórios de entrega') && doFront('app', 'delivery', 'relatorios', 'page.tsx').includes("{ key: 'defora', label: 'De fora' }"),
  'Delivery › Configurações › Entregador de fora': () => temNoMenu('Configurações') && doFront('components', 'delivery', 'config-panel.tsx').includes("{ k: 'defora', label: 'Entregador de fora' }"),
  'Delivery › Configurações › Integrações': () => menu().includes("{ href: '/delivery/configuracoes', label: 'Configurações'") && doFront('components', 'delivery', 'config-panel.tsx').includes("{ k: 'integracoes', label: 'Integrações' }"),
  'Delivery › Marketing': () => temNoMenu('Marketing'),
  'Delivery › Marketing › Propostas': () => temNoMenu('Marketing') && doFront('app', 'marketing', 'page.tsx').includes("k === 'propostas' ? 'Propostas'"),
  'Delivery › Marketing › Clube': () => temNoMenu('Marketing') && /k === 'clube' \? 'Clube'/.test(doFront('app', 'marketing', 'page.tsx')),
  'Delivery › Marketing › Automáticas': () => temNoMenu('Marketing') && doFront('app', 'marketing', 'page.tsx').includes('Automáticas <span'),
  'Delivery › Gestão do catálogo': () => temNoMenu('Gestão do catálogo'),
  'Delivery › Configurações › Atendimento': () => temNoMenu('Configurações') && doFront('components', 'delivery', 'config-panel.tsx').includes("{ k: 'atendimento', label: 'Atendimento' }"),
  'Delivery › Avaliações': () => temNoMenu('Avaliações'),
  'Delivery › Clientes': () => temNoMenu('Clientes'),
  'Delivery › Configurações › Cardápio': () => temNoMenu('Configurações') && doFront('components', 'delivery', 'config-panel.tsx').includes("{ k: 'cardapio', label: 'Cardápio' }"),
  'Delivery › Configurações › Horários': () => temNoMenu('Configurações') && doFront('components', 'delivery', 'config-panel.tsx').includes("{ k: 'horarios', label: 'Horários' }"),
  'Delivery › Configurações › Integrações': () => temNoMenu('Configurações') && doFront('components', 'delivery', 'config-panel.tsx').includes("{ k: 'integracoes', label: 'Integrações' }"),
  'Delivery › Configurações › Robô de atendimento': () => temNoMenu('Configurações') && doFront('components', 'delivery', 'config-panel.tsx').includes("{ k: 'robo', label: 'Robô de atendimento' }"),
  'Configurações › Aplicativos conectados': () => temNoMenu('Aplicativos conectados'),
  'Configurações › Loja': () => temNoMenu('Loja'),
  'Financeiro › Pacote do contador': () => temNoMenu('Pacote do contador'),
  'Mister › Pessoas': () => temNoMenu('Mister'),
  'Mister › Para você': () => temNoMenu('Mister') && doFront('app', 'mister', 'page.tsx').includes("'para-voce': 'Para você'"),
  'Mister › Autorizações': () => temNoMenu('Mister') && doFront('app', 'mister', 'page.tsx').includes("autorizacoes: 'Autorizações'"),
  'Mister › Avisos e relatórios': () => temNoMenu('Mister') && doFront('app', 'mister', 'page.tsx').includes("avisos: 'Avisos e relatórios'"),
};
/** V65: cada caminho de menu escrito nestes arquivos, da tela e do servidor, existe com esse nome. Devolve quantos achou. */
export function conferirOsCaminhos(arquivos) {
  const citados = new Set();
  for (const texto of arquivos.map((t) => semComentario(ler(t))))
    for (const [achado] of texto.matchAll(/(Financeiro|Cadastros|Mister|Pessoas|Delivery|Configurações|Escalas) › [A-ZÀ-Ú][^."'`<>,;:()&{}\n]*/g)) citados.add(achado.trim());
  for (const x of citados) {
    const conhecido = Object.keys(ONDE).filter((k) => x === k || x.startsWith(`${k} `)).sort((a, b) => b.length - a.length)[0];
    assert.ok(conhecido, `"${x}" não está nos caminhos que esta conferência conhece`);
    assert.ok(ONDE[conhecido](), `"${conhecido}" existe no menu com esse nome`);
  }
  return citados.size;
}
