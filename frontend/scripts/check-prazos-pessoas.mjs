// Confere os prazos das pessoas e o sindicato (`src/lib/prazos-pessoas.ts`, `api-prazos-pessoas.ts`, `convencao-no-formulario.ts` e as telas de
// `src/components/prazos-pessoas/`; protótipo `regem-prazos-das-pessoas`, mig 625): as listas e os rótulos da tela contra os da porta (V74),
// cada resposta gravada do serviço contra o tipo que a tela lê (ERR-1919), cada chamada do cliente contra a rota e o DTO dela (V100, V158), o
// que sai de cada formulário, o nome de cada ação na Auditoria, os códigos de recusa que a tela trata, os caminhos de menu dos textos (V65),
// o item do menu pela chave do servidor, e o que não pode existir: valor em reais na resposta do gerente, campo para o motivo de alguém e PIN
// em campo de senha (V54).
// Uso: npm run check:prazos-pessoas
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const front = join(aqui, '..', 'src');
const modulos = join(aqui, '..', '..', 'backend', 'src', 'modules');
const porta = join(modulos, 'prazos-pessoas');
const tmp = mkdtempSync(join(tmpdir(), 'check-prazos-pessoas-'));

const ler = (arquivo) => readFileSync(arquivo, 'utf8');
const fonteDe = (arquivo) => ts.createSourceFile(arquivo, ler(arquivo), ts.ScriptTarget.ES2022, true);

/** Os textos (ou os números, como texto) de um `const NOME = [...]` no topo do arquivo. */
function listaDe(arquivo, nome) {
  let achada = null;
  fonteDe(arquivo).forEachChild((n) => {
    if (!ts.isVariableStatement(n)) return;
    for (const d of n.declarationList.declarations) if (d.name.getText() === nome && d.initializer) achada = ts.isAsExpression(d.initializer) ? d.initializer.expression : d.initializer;
  });
  assert.ok(achada, `${nome} não está em ${arquivo}`);
  return achada.elements.map((e) => e.text);
}
/** Os textos de um `type NOME = 'a' | 'b'`. */
function uniaoDe(arquivo, nome) {
  let lista = null;
  fonteDe(arquivo).forEachChild((n) => {
    if (ts.isTypeAliasDeclaration(n) && n.name.text === nome) lista = n.type.types.map((t) => t.literal.text);
  });
  assert.ok(lista, `${nome} não está em ${arquivo}`);
  return lista;
}
/** Uma função do servidor que não depende de mais nada, tirada do arquivo dela. */
function funcaoDe(arquivo, nome) {
  let texto = null;
  fonteDe(arquivo).forEachChild((n) => {
    if (ts.isFunctionDeclaration(n) && n.name?.text === nome) texto = n.getText().replace(/^export /, '');
  });
  assert.ok(texto, `${nome} não está em ${arquivo}`);
  return new Function(`${ts.transpileModule(texto, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText}; return ${nome};`)();
}
/** Compara um valor com um tipo do arquivo, por dentro: o que falta, o que sobra e o que é de outro tipo. */
function comparador(arquivo) {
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
function dtosDe(arquivo) {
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
/** As rotas de um controlador, "MÉTODO /caminho". */
function rotasDe(arquivo) {
  const texto = ler(arquivo);
  const base = /@Controller\('([^']+)'\)/.exec(texto)?.[1];
  assert.ok(base, `o prefixo de ${arquivo}`);
  return [...texto.matchAll(/@(Get|Post|Put|Patch|Delete)\((?:'([^']*)')?\)/g)].map(([, m, c]) => `${m.toUpperCase()} /${base}${c ? `/${c}` : ''}`);
}
const compilar = (arquivo) =>
  ts.transpileModule(ler(arquivo), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText.replace(/from '\.\/([\w-]+)'/g, "from './$1.mjs'");
const abrir = (nome) => import(pathToFileURL(join(tmp, `${nome}.mjs`)).href);
const ordenada = (l) => [...l].sort();
const semNbsp = (s) => String(s).replace(/\u00a0|\u202f/g, ' ');

try {
  const lib = join(front, 'lib', 'prazos-pessoas.ts');
  // O `api.ts` de verdade lê o navegador inteiro: aqui basta o que o cliente usa dele.
  writeFileSync(
    join(tmp, 'api.mjs'),
    `export class ApiError extends Error { constructor(e) { super(e.message); Object.assign(this, e); } }
export const MSG_MUITAS_CHAMADAS = 'muitas'; export const apiBase = () => ''; export const clearToken = () => {}; export const getJwt = () => null;
export const getUnidadeAtual = () => 'loja-do-topo';`,
  );
  writeFileSync(join(tmp, 'anexo-do-servidor.mjs'), `export const nomeDoAnexo = () => '';`);
  for (const nome of ['prazos-pessoas', 'api-prazos-pessoas', 'auditoria-prazos', 'convencao-no-formulario', 'ficha-do-papel']) writeFileSync(join(tmp, `${nome}.mjs`), compilar(join(front, 'lib', `${nome}.ts`)));
  const c = await abrir('prazos-pessoas');
  const v = await abrir('convencao-no-formulario');
  const { ACOES_DOS_PRAZOS } = await abrir('auditoria-prazos');
  const { apiPrazos } = await abrir('api-prazos-pessoas');
  const R = JSON.parse(ler(join(aqui, '..', 'roteiros', 'prazos-pessoas-respostas.json')));
  const linhas = join(porta, 'linhas-dos-prazos.ts');
  const dto = join(porta, 'dto', 'prazos-pessoas.dto.ts');
  const DTOS = dtosDe(dto);

  // ── V74: as listas e os rótulos da tela são os da porta ──
  assert.deepEqual(c.SITUACOES.map((s) => s.situacao), listaDe(linhas, 'SITUACOES'), 'as situações, na ordem da porta');
  assert.deepEqual(ordenada(c.TIPOS.map((t) => t.v)), ordenada(listaDe(linhas, 'GRUPOS_DE_PRAZO')), 'os tipos do filtro');
  assert.deepEqual(ordenada(uniaoDe(lib, 'TipoDePrazo')), ordenada(listaDe(linhas, 'TIPOS_DE_PRAZO')), 'os tipos de prazo');
  assert.deepEqual(ordenada(uniaoDe(lib, 'AssuntoDoRecado')), ordenada(listaDe(join(porta, 'recados.ts'), 'ASSUNTOS_DO_RECADO')), 'os assuntos do recado');
  assert.deepEqual(c.CONTRATOS.map((x) => x.v), listaDe(dto, 'CONTRATOS'), 'os contratos');
  assert.deepEqual(ordenada(c.ANOTAVEIS), ordenada(listaDe(dto, 'ANOTAVEIS')), 'o que se anota sem o PIN');
  assert.deepEqual(ordenada(c.DECISOES), ordenada(listaDe(dto, 'DECISOES')), 'o que se decide com o PIN');
  assert.deepEqual(ordenada(Object.keys(c.NOME_DO_CAMPO)), ordenada(uniaoDe(lib, 'CampoDito')), 'cada campo tem nome');
  const daTelaDosAjustes = ler(join(front, 'components', 'prazos-pessoas', 'ajustes-dos-prazos.tsx'));
  for (const [campo, lista] of [['avisoDaExperiencia', 'AVISO_DA_EXPERIENCIA'], ['primeiroAvisoDeFerias', 'PRIMEIRO_AVISO_DE_FERIAS'], ['afastamentoCom', 'AFASTAMENTO_COM'], ['feriasJuntas', 'FERIAS_JUNTAS']]) {
    const opcoes = [...new RegExp(`id: '${campo}'[\\s\\S]*?opcoes: \\[([^\\]]*)\\]`).exec(daTelaDosAjustes)[1].matchAll(/v: '(\d+)'/g)].map((m) => m[1]);
    assert.deepEqual(ordenada(opcoes), ordenada(listaDe(join(porta, 'ajustes.ts'), lista)), `${campo}: as opções da porta`);
  }
  for (const campo of Object.keys(R.ajustes.valores)) assert.ok(daTelaDosAjustes.includes(`id: '${campo}'`), `${campo}: o ajuste do servidor tem o controle dele`);

  // ── ERR-1919: cada resposta gravada do serviço cabe inteira no tipo que a tela lê, sem faltar nem sobrar campo ──
  const comparar = comparador(lib);
  const compararPin = comparador(join(front, 'lib', 'mister-link.ts'));
  const cada = (x) => Object.entries(x);
  const semOsGravados = ({ gravados, ...resto }) => (assert.ok(gravados === undefined || typeof gravados === 'number'), resto);
  /** [os nomes, o tipo, o que comparar em cada um: pares de nome e valor] */
  const DO_TIPO = [
    [/^lista( ·|$)/, 'ListaDosPrazos'],
    [/^filtros da lista$/, 'ListaDosPrazos', cada],
    [/^gavetas( ·|$)/, 'GavetaDoPrazo', cada],
    [/^dados( ·|$)/, 'DadosDeTodos', (x) => [['', semOsGravados(x)]]],
    [/^licenças( ·|$)/, 'LicencasNaTela'],
    [/^sindicato( ·|$)/, 'SindicatoNaTela'],
    [/^convenção · /, 'ConvencaoGravada'],
    [/^férias$|^férias · gerente$/, 'FeriasNaTela', cada],
    [/^férias · meses/, 'MesesDeMovimento'],
    [/^férias · combinadas$/, 'FeriasCombinadas'],
    [/^saída · pessoas$/, 'CartaoDaPessoa', (x) => cada(x.pessoas)],
    [/^saída$/, 'SaidaNaTela', cada],
    [/^saída · carla protegida$/, 'SaidaNaTela'],
    [/^recados$/, 'RecadoNaTela', cada],
    [/^recado · /, 'RecadoNaTela'],
    [/^recado mandado( ·|$)/, 'RecadoMandado'],
    [/^ajustes$|^ajustes · sem contador$/, 'AjustesNaTela'],
    [/^ajustes · salvos$/, 'AjustesNaTela', (x) => [['', x.ajustes]]],
    [/^planilha$/, 'PreviaDaPlanilha'],
    [/^feito · /, 'Feito'],
    [/^desfeito · /, 'GavetaDoPrazo', (x) => [['', x.gaveta]]],
    [/^papel · /, 'Papel'],
    [/^licença (anotada|tirada)$/, 'LicencaAnotada'],
    [/^proteção (anotada|tirada)$/, 'ProtecaoAnotada'],
  ];
  let comparadas = 0;
  const conferir = (nome, valor, tipo, com = comparar) => {
    assert.deepEqual(com(valor, tipo, nome).slice(0, 5), [], `${nome}: a resposta do servidor e o tipo ${tipo} da tela`);
    comparadas++;
  };
  const sobraram = [];
  for (const [nome, valor] of Object.entries(R)) {
    if (nome.startsWith('recusa · ')) continue;
    const achado = DO_TIPO.find(([qual]) => qual.test(nome));
    if (!achado) {
      sobraram.push(nome);
      continue;
    }
    for (const [dentro, x] of (achado[2] ?? ((y) => [['', y]]))(valor)) conferir(`${nome} ${dentro}`.trim(), x, achado[1]);
  }
  for (const nome of ['pin', 'pin · criar']) conferir(nome, R[nome], 'PinDaPagina', compararPin);
  assert.deepEqual(sobraram, ['pin · criar', 'pin', 'disponível'], 'as respostas que ninguém comparou com um tipo');
  assert.deepEqual(R['disponível'], { disponivel: true });
  /** O 409 traz o estado de agora, no mesmo formato da leitura. */
  const NO_DETALHE = [
    ['recusa · prazo mudou', 'gaveta', 'GavetaDoPrazo'],
    ['recusa · férias mudaram', 'ferias', 'FeriasNaTela'],
    ['recusa · licença mudou', 'pessoa', 'PessoaDaLicenca'],
    ['recusa · proteção mudou', 'protecao', 'ProtecaoNaTela'],
    ['recusa · recado mudou', 'recado', 'RecadoNaTela'],
    ['recusa · ajustes mudaram', 'ajustes', 'AjustesNaTela'],
    ['recusa · convenção mudou', 'sindicato', 'SindicatoNaTela'],
  ];
  for (const [nome, campo, tipo] of NO_DETALHE) {
    assert.deepEqual([R[nome].status, Object.keys(R[nome].corpo.details)], [409, [campo]], `${nome}: o que vem junto`);
    conferir(nome, R[nome].corpo.details[campo], tipo);
  }
  assert.equal(R['recusa · dados mudaram'].status, 409);
  R['recusa · dados mudaram'].corpo.details.pessoas.forEach((p, n) => conferir(`recusa · dados mudaram ${n}`, p, 'PessoaNaTela'));

  // ── O gerente não recebe salário, piso nem custo: nem o valor, nem a falta dele ──
  const doGerente = Object.keys(R).filter((k) => /gerente$/.test(k));
  assert.ok(doGerente.length >= 9, 'achei as respostas do gerente');
  for (const k of doGerente) {
    assert.doesNotMatch(semNbsp(JSON.stringify(R[k])), /R\$|\d,\d\d\b/, `${k}: nenhum valor em reais`);
    if ('comValores' in R[k]) assert.equal(R[k].comValores, false, k);
    for (const p of R[k].pessoas ?? []) if ('salario' in p) assert.deepEqual([p.salario, p.falta.includes('salario')], [null, false], `${k}: ${p.nome} sem salário`);
    for (const l of R[k].linhas ?? []) assert.notEqual(l.tipo, 'piso', `${k}: sem o prazo do piso`);
    if (k.startsWith('sindicato')) assert.deepEqual([R[k].formulario, ...R[k].convencoes.map((x) => x.pisos)], [null, ...R[k].convencoes.map(() => null)], `${k}: sem formulário e sem os pisos`);
  }

  // ── V100 e V158: cada chamada do cliente existe na porta e leva só o que o DTO lê, com tudo o que ele exige ──
  const chamadas = [];
  globalThis.fetch = async (url, o = {}) => {
    const corpo = o.body instanceof FormData ? Object.fromEntries(o.body) : o.body ? JSON.parse(o.body) : undefined;
    chamadas.push({ metodo: o.method ?? 'GET', url: String(url), corpo, loja: o.headers['X-Unidade-Id'] ?? null });
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({}), blob: async () => new Blob([]) };
  };
  const rotas = rotasDe(join(porta, 'prazos-pessoas.controller.ts'));
  assert.equal(new Set(rotas).size, rotas.length, 'nenhuma rota repetida');
  const DO_PISO = 'POST /contratacao/pisos';
  const daContratacao = join(modulos, 'contratacao', 'contratacao.controller.ts');
  assert.ok(rotasDe(daContratacao).includes(DO_PISO), 'o piso é o da Contratação: nada de um segundo cadastro');
  const P = '/prazos-pessoas';
  const toque = { versao: '0123456789abcdef01234567', pedido: 'u-1' };
  const pin = '730951';
  const pdf = new File(['%PDF-1.7'], 'comprovante.pdf');
  const convencao = { nome: 'Convenção', papelId: null, lojas: ['l1'], itens: [], pedido: 'u-1' };
  /** [a chamada, a rota, o DTO, quais campos opcionais vão] */
  const CASOS = [
    [() => apiPrazos.disponivel(), `GET ${P}/disponivel`, null, []],
    [() => apiPrazos.pin(), `GET ${P}/pin`, null, []],
    [() => apiPrazos.listar(), `GET ${P}`, null, []],
    [() => apiPrazos.listar({ situacao: 'passou', tipo: 'ferias', loja: 'l1', busca: 'ana' }), `GET ${P}`, 'FiltroDosPrazosDto', ['situacao', 'tipo', 'loja', 'busca']],
    [() => apiPrazos.ver('ferias_1'), `GET ${P}/prazos/:id`, null, []],
    [() => apiPrazos.papel('exper_1'), `GET ${P}/prazos/:id/papel`, null, []],
    [() => apiPrazos.comprovante('rescisao_1'), `GET ${P}/prazos/:id/comprovante`, null, []],
    [() => apiPrazos.anotar('afasta_1', { ...toque, acao: 'ja_avisei' }), `POST ${P}/prazos/:id/anotar`, 'AnotarDto', []],
    [() => apiPrazos.anotar('rescisao_1', { ...toque, acao: 'exame_feito', dia: '2026-12-28' }), `POST ${P}/prazos/:id/anotar`, 'AnotarDto', ['dia']],
    [() => apiPrazos.adiar('exper_1', { ...toque, ate: '2027-01-02' }), `POST ${P}/prazos/:id/adiar`, 'AdiarDto', []],
    [() => apiPrazos.decidir('exper_1', { ...toque, decisao: 'renovar', pin }), `POST ${P}/prazos/:id/decidir`, 'DecidirDto', []],
    [() => apiPrazos.decidir('exper_1', { ...toque, decisao: 'renovou_a_tempo', dia: '2026-12-20', pin }), `POST ${P}/prazos/:id/decidir`, 'DecidirDto', ['dia']],
    [() => apiPrazos.pagamento('rescisao_1', { ...toque, dia: '2026-12-28', arquivo: pdf }), `POST ${P}/prazos/:id/pagamento`, 'PagamentoDto', ['arquivo']],
    [() => apiPrazos.nasceu('pai_1', { ...toque, dia: '2026-12-28' }), `POST ${P}/prazos/:id/nasceu`, 'NasceuDto', []],
    [() => apiPrazos.desfazerFerias('papel_1', toque), `POST ${P}/prazos/:id/desfazer-ferias`, 'DesfazerFeriasDto', []],
    [() => apiPrazos.desfazer('e1'), `POST ${P}/eventos/:id/desfazer`, null, []],
    [() => apiPrazos.dados(), `GET ${P}/dados`, null, []],
    [() => apiPrazos.gravarDados({ pessoas: [] }), `POST ${P}/dados`, 'GravarDadosDto', []],
    [() => apiPrazos.gravarDados({ origem: 'planilha', pessoas: [] }), `POST ${P}/dados`, 'GravarDadosDto', ['origem']],
    [() => apiPrazos.previa(pdf), `POST ${P}/dados/planilha/previa`, { arquivo: false }, ['arquivo']],
    [() => apiPrazos.ferias('p1'), `GET ${P}/ferias/:pessoa`, null, []],
    [() => apiPrazos.ferias('p1', { comeca: '2027-01-27', dias: 14 }), `GET ${P}/ferias/:pessoa`, 'EscolhaDasFeriasDto', ['comeca', 'dias']],
    [() => apiPrazos.meses('p1'), `GET ${P}/ferias/:pessoa/meses`, null, []],
    [() => apiPrazos.combinar('p1', { ...toque, comeca: '2027-01-27', dias: 30 }), `POST ${P}/ferias/:pessoa/combinar`, 'CombinarFeriasDto', []],
    [() => apiPrazos.pessoasDaSaida(), `GET ${P}/antes-de-desligar/pessoas`, null, []],
    [() => apiPrazos.saida('p1'), `GET ${P}/antes-de-desligar/:pessoa`, null, []],
    [() => apiPrazos.saida('p1', '2026-12-30'), `GET ${P}/antes-de-desligar/:pessoa`, 'SaidaDto', ['dia']],
    [() => apiPrazos.proteger('p1', { ...toque, ate: null }), `POST ${P}/protecao/:pessoa`, 'ProtecaoDto', []],
    [() => apiPrazos.licencas(), `GET ${P}/licenca-pai`, null, []],
    [() => apiPrazos.anotarLicenca('p1', { ...toque, dia: '2027-02-15' }), `POST ${P}/licenca-pai/:pessoa`, 'LicencaDoPaiDto', []],
    [() => apiPrazos.recado({ assunto: 'convencao' }), `GET ${P}/recado`, 'RecadoDto', []],
    [() => apiPrazos.recado({ assunto: 'custo', de: 'p1', dia: '2026-12-30' }), `GET ${P}/recado`, 'RecadoDto', ['de', 'dia']],
    [() => apiPrazos.mandarRecado({ assunto: 'rescisao', de: 'rescisao_1', ...toque, texto: 'Olá', pin }), `POST ${P}/recado`, 'MandarRecadoDto', ['de']],
    [() => apiPrazos.ajustes(), `GET ${P}/ajustes`, null, []],
    [() => apiPrazos.gravarAjustes({ versao: toque.versao, ...R.ajustes.valores }), `POST ${P}/ajustes`, 'SalvarAjustesDto', Object.keys(R.ajustes.valores)],
    [() => apiPrazos.sindicato(), `GET ${P}/sindicato`, null, []],
    [() => apiPrazos.guardarConvencao(convencao), `POST ${P}/sindicato`, 'GuardarConvencaoDto', []],
    [() => apiPrazos.mudarConvencao('c1', { ...convencao, versao: toque.versao }), `POST ${P}/sindicato/:id`, 'MudarConvencaoDto', []],
    [() => apiPrazos.conferirConvencao('c1', { ...toque, conferidos: ['vig'] }), `POST ${P}/sindicato/:id/conferir`, 'ConferirConvencaoDto', []],
    [() => apiPrazos.confirmadaConvencao('c1', toque), `POST ${P}/sindicato/:id/confirmada`, 'PassoDaConvencaoDto', []],
    [() => apiPrazos.apagarConvencao('c1', toque), `POST ${P}/sindicato/:id/apagar`, 'PassoDaConvencaoDto', []],
    [
      () => apiPrazos.guardarPiso('loja-do-piso', { funcaoId: 'f1', valorMes: '1907.62', vigenciaInicio: '2026-03-01', fonte: 'Convenção' }), DO_PISO,
      Object.fromEntries(listaDe(join(modulos, 'contratacao', 'contratacao.service.ts'), 'CAMPOS_DO_PISO').map((k) => [k, true])), [],
    ],
  ];
  for (const [chamar, rota, classe, opcionais] of CASOS) {
    chamadas.length = 0;
    await chamar();
    assert.equal(chamadas.length, 1, `${rota}: uma chamada`);
    const [{ metodo, url, corpo, loja }] = chamadas;
    assert.ok(rota === DO_PISO || rotas.includes(rota), `${rota} existe na porta`);
    assert.equal(metodo, rota.split(' ')[0], `${rota}: o método`);
    // O piso vai na loja escolhida no diálogo; o resto, na loja em uso.
    assert.equal(loja, rota === DO_PISO ? 'loja-do-piso' : 'loja-do-topo', `${rota}: a loja`);
    const [semConsulta, consulta] = url.split('?');
    assert.match(semConsulta, new RegExp(`^${rota.replace(/^\w+ /, '').replace(/:(id|pessoa)/g, '[^/?]+')}$`), `${rota}: o caminho`);
    if (!classe) {
      assert.ok(!consulta && Object.keys(corpo ?? {}).length === 0, `${rota}: não leva nada`);
      continue;
    }
    const campos = typeof classe === 'string' ? { ...DTOS[classe], ...(classe === 'PagamentoDto' ? { arquivo: false } : {}) } : classe;
    const mandados = consulta ? [...new URLSearchParams(consulta).keys()] : Object.keys(corpo);
    const obrigatorios = Object.keys(campos).filter((k) => campos[k]);
    assert.deepEqual(ordenada(mandados), ordenada([...obrigatorios, ...opcionais]), `${rota}: os campos que vão e os da porta`);
    for (const k of opcionais) assert.equal(campos[k], false, `${rota}: ${k} é opcional`);
  }
  assert.deepEqual(ordenada(new Set(CASOS.map(([, rota]) => rota).filter((r) => r !== DO_PISO))), ordenada(rotas), 'as rotas da porta e as desta tabela');
  assert.deepEqual(Object.keys(apiPrazos).filter((nome) => !CASOS.some(([chamar]) => String(chamar).includes(`apiPrazos.${nome}(`))), [], 'as chamadas do cliente que ninguém conferiu');
  // Nenhuma porta tem campo para o motivo de alguém.
  for (const [classe, campos] of Object.entries(DTOS)) for (const k of Object.keys(campos)) assert.doesNotMatch(k, /motivo|doenca|gravid|gestante|deficien|cid\b/i, `${classe}.${k}`);

  // ── Os dados de cada pessoa: só vai o que ficou diferente do que está guardado ──
  const pessoas = R.dados.pessoas;
  // Da primeira vez: sem dado nenhum.
  const falta = R['dados · primeira vez'].pessoas[0];
  const pronta = pessoas.find((p) => !p.falta.length && p.salario.valor && p.admissao.valor);
  const cartao = (p) => ({ id: p.id, versao: p.versao });
  assert.ok(falta.admissao.valor === null && falta.contrato.valor === null && pronta, 'achei quem falta e quem está pronto');
  for (const nada of [undefined, {}, { admissao: '' }, { contrato: '', ferias: '' }]) assert.equal(c.corpoDaPessoa(falta, nada), null, 'nada mudou, nada vai');
  assert.deepEqual(c.corpoDaPessoa(falta, { admissao: '2026-02-05', contrato: 'clt', salario: '1820.10' }), { ...cartao(falta), admissao: '2026-02-05', contrato: 'clt', salarioCentavos: 182010 });
  assert.equal(c.corpoDaPessoa(pronta, { admissao: pronta.admissao.valor, contrato: pronta.contrato.valor, salario: c.campoDosCentavos(pronta.salario.valor) }), null, 'o mesmo valor digitado de novo não vai');
  assert.deepEqual(c.corpoDaPessoa(pronta, { salario: '', admissao: '' }), { ...cartao(pronta), admissao: null, salarioCentavos: null }, 'o campo esvaziado tira o que havia');
  assert.equal(c.corpoDaPessoa(R['dados · gerente'].pessoas[0], { salario: '1907.62' }), null, 'do gerente, o salário nunca vai');
  for (const x of [0, 7, 435, 190_762, 182_010, 10_000_000]) assert.equal(c.centavosDoCampo(c.campoDosCentavos(x)), x, `${x} volta igual do campo`);
  assert.equal(c.centavosDoCampo(''), null);
  assert.equal(c.diaBr('2026-12-30'), '30/12/2026');
  assert.equal(c.diaCurto('2026-12-30'), '30/12');
  assert.equal(c.diaBr('sem dia'), 'sem dia');

  // ── A planilha: só o que é novo ou diferente, e só o que a pessoa marcou ──
  const { casaram } = R.planilha;
  const todos = new Set(Object.keys(c.NOME_DO_CAMPO));
  const daLinha = (nome) => casaram.find((l) => l.nome === nome);
  const joao = daLinha('João Teles');
  assert.deepEqual(c.corpoDaLinha(joao, todos), { id: joao.pessoa.id, versao: joao.versao, admissao: '2025-04-07', contrato: 'clt', salarioCentavos: 182_000 });
  assert.deepEqual(c.corpoDaLinha(joao, new Set(['contrato'])), { id: joao.pessoa.id, versao: joao.versao, contrato: 'clt' });
  assert.equal(c.corpoDaLinha(joao, new Set()), null, 'sem marca, nada vai');
  const situacoes = new Set(casaram.flatMap((l) => l.campos.map((x) => x.situacao)));
  assert.ok(situacoes.has('novo') && situacoes.has('igual') && situacoes.has('diferente'), `a planilha gravada traz os três casos (${[...situacoes]})`);
  for (const l of casaram) {
    const corpo = c.corpoDaLinha(l, todos) ?? {};
    const vai = l.campos.filter(c.daParaTrazer).length;
    assert.equal(Object.keys(corpo).length, vai ? vai + 2 : 0, `${l.nome}: o que já está igual não vai`);
    for (const x of l.campos) for (const lado of [x.de, x.para]) assert.doesNotMatch(c.valorDoCampo(x.campo, lado), /undefined|NaN|null|\d{4}-\d{2}/, `${l.nome}: o valor escrito`);
  }
  const doServidor = [...ler(dto).matchAll(/CAMPOS_DOS_DADOS = \[([^\]]*)\]/g)][0][1].split(',').map((x) => x.trim().replace(/'/g, ''));
  assert.deepEqual(ordenada(Object.keys(c.corpoDaPessoa(falta, { admissao: '2026-02-05', contrato: 'clt', salario: '1.00', ferias: '2026-03-01', nuncaTirou: !falta.ferias.nuncaTirou }))), ordenada(['id', 'versao', ...doServidor]), 'os campos da porta');

  // ── A convenção à mão, ida e volta ──
  const comFormulario = Object.values(R).flatMap((r) => [r?.sindicato, r]).filter((s) => s?.formulario);
  assert.ok(comFormulario.length >= 6, 'achei o formulário da convenção');
  const catalogo = R.sindicato.formulario.grupos.flatMap((g) => g.campos);
  const numeroDoPapel = funcaoDe(join(modulos, 'vencimentos', 'leitor', 'ficha.ts'), 'numeroDoPapel');
  let deVolta = 0;
  for (const s of comFormulario)
    for (const conv of s.convencoes) {
      if (!conv.digitados.length) continue;
      const itens = v.itensAoAbrir(conv.digitados, catalogo, !!conv.papel);
      const corpo = v.itensDoCorpo(itens);
      assert.deepEqual(corpo.map((i) => [i.chave, i.clausula, i.pagina]), conv.digitados.map((d) => [d.chave, d.clausula, d.pagina ? String(d.pagina) : null]), `${conv.nome}: aberta e gravada sem mudar, vai a mesma`);
      for (const [n, item] of itens.entries())
        for (const parte of item.campo.partes) {
          const [guardado, texto] = [conv.digitados[n].partes[parte.chave], corpo[n].partes[parte.chave]];
          if (guardado === undefined || !(parte.chave in corpo[n].partes)) continue;
          if (typeof guardado === 'number') assert.equal(numeroDoPapel(texto), guardado, `${conv.nome}, ${item.rotulo}: "${texto}" é lido como o que estava guardado`);
          else if (typeof guardado === 'string') assert.equal(texto, guardado, `${conv.nome}, ${item.rotulo}`);
          deVolta++;
        }
    }
  assert.ok(deVolta >= 12, 'conferi as caixas da convenção');
  const emBranco = v.itensAoAbrir([], catalogo, false);
  assert.ok(emBranco.some((i) => i.chave === 'vig') && emBranco.every((i) => i.rotulo && i.campo), 'sem papel, o formulário abre com o que decide os prazos');
  assert.deepEqual(v.itensAoAbrir([], catalogo, true), [], 'com o papel, o que ele já diz não se digita de novo');
  assert.deepEqual(v.itensDoCorpo(emBranco), [], 'o item em branco não vai');
  assert.deepEqual(v.itensDoCorpo([{ ...emBranco[0], pagina: ' dez ' }]).map((i) => i.pagina), ['dez'], 'a página errada vai como foi escrita, para o servidor recusar');
  const papel = R['sindicato · com papéis'].formulario.papeis.find((p) => p.itens.length);
  const daParaPor = v.outrosItens([{ chave: 'multa' }], papel, catalogo).map((i) => i.chave);
  for (const chave of ['multa', ...papel.itens.map((i) => i.chave)]) assert.ok(!daParaPor.includes(chave), `${chave}: já está, não se oferece de novo`);
  assert.equal(v.itemNovo('piso_garcom', catalogo)?.rotulo, papel.itens.find((i) => i.chave === 'piso_garcom').nome, 'o item que se repete leva o nome dele');
  assert.equal(v.itemNovo('nao_existe', catalogo), null);

  // ── A Auditoria: cada ação que o servidor grava tem nome na tela, e nenhuma sobra ──
  const servicos = readdirSync(porta).filter((a) => a.endsWith('.service.ts')).map((a) => ler(join(porta, a))).join('\n');
  const gravadas = new Set([
    ...[...servicos.matchAll(/anotar\(\s*(?:\/\/[^\n]*\n\s*)?this\.auditoria, tx, u, '([a-z_]+)'/g)].map((m) => m[1]),
    ...c.ANOTAVEIS, ...c.DECISOES, 'adiar', 'paguei', 'nasceu', 'desfazer_ferias', 'pin_errado',
    ...['guardou', 'mudou', 'conferiu', 'confirmou', 'apagou'].map((x) => (assert.ok(servicos.includes(`'${x}'`), `o sindicato grava "${x}"`), `convencao_${x}`)),
  ]);
  assert.deepEqual(ordenada(Object.keys(ACOES_DOS_PRAZOS)), ordenada([...gravadas].flatMap((a) => [`prazos_pessoas_${a}`, `so_presidente_prazos_pessoas_${a}`])), 'as ações e os nomes');
  assert.match(ler(join(modulos, 'mister', 'mister-aprovacao.service.ts')), /ACAO_PIN_ERRADO_NOS_PRAZOS = 'prazos_pessoas_pin_errado'/);
  assert.match(ler(join(front, 'app', 'auditoria', 'page.tsx')), /\.\.\.ACOES_DOS_PRAZOS/);

  // ── Os arquivos das telas ──
  const pasta = join(front, 'components', 'prazos-pessoas');
  const telas = [lib, join(front, 'lib', 'api-prazos-pessoas.ts'), join(front, 'lib', 'convencao-no-formulario.ts'), join(front, 'app', 'prazos-pessoas', 'page.tsx'), ...readdirSync(pasta).map((a) => join(pasta, a))];
  const doModulo = readdirSync(porta).filter((a) => a.endsWith('.ts') && !a.includes('spec')).map((a) => join(porta, a));
  const servidor = [...doModulo, dto, daContratacao].map(ler).join('\n');
  // Cada recusa que a tela trata pelo código é uma que o servidor manda.
  const daTela = new Set(['AUTH_UNAUTHENTICATED', 'MUITAS_CHAMADAS']);
  const codigos = new Set(telas.flatMap((t) => [...ler(t).matchAll(/'([A-Z]{2,}(?:_[A-Z]+)+)'/g)].map((m) => m[1])).filter((x) => !daTela.has(x)));
  assert.ok(codigos.size >= 9, 'achei os códigos que a tela trata');
  for (const code of codigos) assert.ok(new RegExp(`['"]${code}['"]`).test(servidor), `o servidor manda ${code}`);
  // `\r?\n`: na cópia do Windows o fim de linha é CRLF, e com o `\r` no fim o comentário não saía do texto.
  const semComentario = (texto) => texto.replace(/\/\*[\s\S]*?\*\//g, '').split(/\r?\n/).map((l) => l.replace(/(^|\s)\/\/.*$/, '')).join('\n');
  for (const t of telas) {
    const texto = semComentario(ler(t));
    const nome = t.slice(front.length + 1);
    // V54: o PIN nunca vai em campo de senha nem em `prompt` (o PC da loja é de todos).
    assert.doesNotMatch(texto, /type=["{']+password|window\.prompt/, `${nome}: o PIN fora de campo de senha`);
    // V46: o "hoje" sai do servidor ou do `hojeNaLoja()`.
    assert.doesNotMatch(texto, /toISOString\(\)\.slice\(0, 10\)|new Date\(\)/, `${nome}: o dia da loja`);
    assert.doesNotMatch(texto, /—/, `${nome}: sem travessão no texto`);
    // Quem decide sobre pessoa é o presidente: a tela não diz quem sai, e de saúde só avisa para não escrever.
    assert.doesNotMatch(texto, /quem deve sair|quem demitir|sugest(ão|ões) de (corte|saída)/i, `${nome}: nenhuma sugestão de saída`);
    if (!/ajustes-dos-prazos/.test(nome)) assert.doesNotMatch(texto, /gr[aá]vid|gestante|doen[çc]a|defici[êe]ncia/i, `${nome}: não se pergunta de saúde`);
  }

  // ── O menu ──
  const menu = ler(join(front, 'components', 'app-shell', 'shell.tsx'));
  assert.match(menu, /href: '\/prazos-pessoas', label: 'Prazos e sindicato'[^}]*soLigado: 'prazos_pessoas'/, 'o item do menu espera a chave do servidor');
  assert.match(ler(join(modulos, 'modulo', 'modulo.service.ts')), /out\.prazos_pessoas = true/, 'o servidor manda a chave');
  // V65: cada caminho de menu escrito nos textos, da tela e do servidor, existe com esse nome.
  const temNoMenu = (...nomes) => nomes.every((n) => menu.includes(`label: '${n}'`));
  const desligamento = ler(join(front, 'components', 'pessoas', 'desligamento-card.tsx'));
  const ONDE = {
    'Cadastros › Colaboradores': () => menu.includes("'Cadastros'") && ler(join(front, 'components', 'cadastros', 'build-secoes.ts')).includes("titulo: 'Colaboradores'"),
    'Pessoas › Prazos e sindicato': () => temNoMenu('Prazos e sindicato'),
    'Pessoas › Contratação': () => temNoMenu('Contratação'),
    'Pessoas › Contratação › Ajustes': () => temNoMenu('Contratação') && ler(join(front, 'app', 'contratacao', 'page.tsx')).includes("label: 'Ajustes'"),
    'Pessoas › Gerenciamento de ponto': () => temNoMenu('Gerenciamento de ponto'),
    'Pessoas › Gerenciamento de ponto › Desligamento de colaborador': () => temNoMenu('Gerenciamento de ponto') && desligamento.includes('Desligamento de colaborador'),
    'Pessoas › Gerenciamento de ponto › Registrar desligamento': () => temNoMenu('Gerenciamento de ponto') && desligamento.includes("'Registrar desligamento'"),
    'Financeiro › Impostos e obrigações': () => temNoMenu('Impostos e obrigações'),
    'Mister › Pessoas': () => temNoMenu('Mister'),
  };
  const citados = new Set();
  for (const texto of [...telas, ...doModulo].map((t) => semComentario(ler(t))))
    for (const [achado] of texto.matchAll(/(Financeiro|Cadastros|Mister|Pessoas|Delivery|Configurações|Escalas) › [A-ZÀ-Ú][^."'`<>,;:()&{}\n]*/g)) citados.add(achado.trim());
  assert.ok(citados.size >= 4, 'achei os caminhos citados');
  for (const x of citados) {
    const conhecido = Object.keys(ONDE).filter((k) => x === k || x.startsWith(`${k} `)).sort((a, b) => b.length - a.length)[0];
    assert.ok(conhecido, `"${x}" não está nos caminhos que esta conferência conhece`);
    assert.ok(ONDE[conhecido](), `"${conhecido}" existe no menu com esse nome`);
  }

  console.log(`check:prazos-pessoas ok (${CASOS.length} chamadas contra ${rotas.length} rotas, ${comparadas} respostas do servidor, ${codigos.size} recusas, ${gravadas.size} ações na Auditoria, ${citados.size} caminhos de menu)`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
