// Confere as MEDIDAS DA COZINHA nas telas (`src/lib/cozinha.ts`, `src/lib/fila-do-aparelho.ts`, `src/lib/api-cozinha.ts`; protótipo
// `regem-seguranca-dos-alimentos`, fase S1): as contas do grau que a tela repete dão o mesmo que as do servidor (V74); as formas que ela lê
// são as que ele devolve; cada chamada existe na porta e leva só o que o DTO lê (V100, V158), nas três portas da medida; a fila do aparelho
// sem rede não perde, não repete e não some calada com medida nenhuma; as horas e os ajustes que saem de cada formulário; os códigos de
// recusa que as telas tratam; os caminhos de menu dos textos (V65); e o que não pode existir: medida guardada em `localStorage`.
// Uso: npm run check:cozinha
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const front = join(aqui, '..', 'src');
const back = join(aqui, '..', '..', 'backend', 'src');
const porta = join(back, 'modules', 'cozinha');
const tmp = mkdtempSync(join(tmpdir(), 'check-cozinha-'));

const ler = (arquivo) => readFileSync(arquivo, 'utf8');
const compilar = (arquivo) => ts.transpileModule(ler(arquivo), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
/** Compila um módulo para a pasta temporária; os imports relativos passam a apontar os `.mjs` de lá. */
function preparar(arquivo, destino) {
  const js = compilar(arquivo).replace(/(from\s+')(\.[^']+)(')/g, '$1$2.mjs$3');
  mkdirSync(dirname(join(tmp, destino)), { recursive: true });
  writeFileSync(join(tmp, destino), js);
}
const carregar = (destino) => import(pathToFileURL(join(tmp, destino.split('?')[0])).href + (destino.includes('?') ? `?${destino.split('?')[1]}` : ''));

/** Os campos de um DTO, com os da classe de que ele herda no mesmo arquivo: `{ campo: obrigatório? }`. */
function camposDoDto(arquivo, classe) {
  let campos = null;
  ts.createSourceFile(arquivo, ler(arquivo), ts.ScriptTarget.ES2022, true).forEachChild((n) => {
    if (!ts.isClassDeclaration(n) || n.name?.text !== classe) return;
    const mae = n.heritageClauses?.[0]?.types[0]?.expression.getText();
    campos = mae ? camposDoDto(arquivo, mae) : {};
    for (const m of n.members) if (ts.isPropertyDeclaration(m)) campos[m.name.getText()] = !m.questionToken;
  });
  assert.ok(campos, `${classe} não está em ${arquivo}`);
  return campos;
}
/** As rotas de um arquivo, "MÉTODO /caminho": cada controlador com o prefixo dele. */
function rotasDe(arquivo) {
  const pedacos = ler(arquivo).split(/@Controller\('/).slice(1);
  assert.ok(pedacos.length, `os controladores de ${arquivo}`);
  return pedacos.flatMap((p) => {
    const base = p.slice(0, p.indexOf("'"));
    return [...p.matchAll(/@(Get|Post|Put|Patch|Delete)\((?:'([^']*)')?\)/g)].map(([, m, c]) => `${m.toUpperCase()} /${base}${c ? `/${c}` : ''}`);
  });
}
const ordenada = (l) => [...l].sort();
const espera = async (f, o) => {
  try {
    await f();
  } catch (e) {
    return e;
  }
  assert.fail(`devia ter falhado: ${o}`);
};
/** Um IndexedDB de mentira, com o que a fila usa dele: `tabela` é o que está no disco. */
function armazemDeMentira() {
  const tabela = new Map();
  const depois = (f) => setTimeout(f, 0);
  const transacao = () => {
    const tx = {};
    const pedido = (fazer) => {
      const r = {};
      depois(() => {
        r.result = fazer();
        tx.oncomplete();
      });
      return r;
    };
    tx.objectStore = () => ({
      getAll: () => pedido(() => structuredClone([...tabela.values()])),
      put: (m) => pedido(() => void tabela.set(m.id, structuredClone(m))),
      delete: (id) => pedido(() => void tabela.delete(id)),
    });
    return tx;
  };
  const abrir = () => {
    const r = { result: { transaction: transacao, createObjectStore() {}, close() {} } };
    depois(() => {
      r.onupgradeneeded();
      r.onsuccess();
    });
    return r;
  };
  return { tabela, indexedDB: { open: abrir } };
}

try {
  // ───────────────────────────── as contas do grau: a tela e o servidor dão o mesmo ─────────────────────────────
  preparar(join(back, 'common', 'data.ts'), 'common/data.mjs');
  preparar(join(back, 'common', 'relogio-no-fuso.ts'), 'common/relogio-no-fuso.mjs');
  preparar(join(porta, 'regras-da-cozinha.ts'), 'modules/cozinha/regras-da-cozinha.mjs');
  preparar(join(porta, 'cozinha-contas.ts'), 'modules/cozinha/cozinha-contas.mjs');
  const S = await carregar('modules/cozinha/cozinha-contas.mjs');
  preparar(join(front, 'lib', 'cozinha.ts'), 'lib/cozinha.mjs');
  const c = await carregar('lib/cozinha.mjs');

  assert.deepEqual([c.GRAU_MINIMO, c.GRAU_MAXIMO], [S.GRAU_MINIMO, S.GRAU_MAXIMO], 'até onde o visor vai');
  let comparadas = 0;
  const igual = (daTela, doServidor, o) => {
    comparadas++;
    // Só monta a frase quando reprova: são milhares de valores.
    if (JSON.stringify(daTela) !== JSON.stringify(doServidor)) assert.deepEqual(daTela, doServidor, o);
  };
  const LIMITES = [5, 4, 2, 0, -18, -18.5, -12, 60, 65, 10].flatMap((valor) => [
    { valor, exclui: false },
    { valor, exclui: true },
  ]);
  for (let d = -650; d <= 3050; d++) {
    const v = d / 10;
    igual(c.grau(v), S.grau(v), `o grau de ${v}`);
    igual(c.lerGrau(v), S.lerGrau(v), `ler o número ${v}`);
    igual(c.lerGrau(c.noCampo(v)), S.lerGrau(String(v)), `o que a tela escreve no campo volta igual: ${v}`);
    if (Math.abs(v) > 90) continue;
    for (const tipo of S.TIPOS_DE_EQUIPAMENTO) for (const limite of LIMITES) igual(c.foraDaFaixa(tipo, limite, v), S.foraDaFaixa(tipo, limite, v), `${tipo}, ${v}, ${JSON.stringify(limite)}`);
  }
  const ESCRITOS = ['', ' ', '3,8', '3.8', ' 3,8 ', '3,8°C', '3,8 ºC', '3,8 c', '-18', '−18,5', '–18', '—18', '- 18', '+4', '4,', ',5', '3,85', '18', '180', '1800', '0', '-0', '29,9', '30', '30,1', '300', '300,1', '-60', '-60,1', 'quatro', '4 5', '4C', '--4', null, undefined, 3.8, -18, 3.85, NaN, Infinity];
  for (const escrito of ESCRITOS) {
    igual(c.lerGrau(escrito), S.lerGrau(escrito), `ler "${escrito}"`);
    for (const tipo of [null, ...S.TIPOS_DE_EQUIPAMENTO])
      for (const confirmado of [false, true]) igual(c.conferirGrau(tipo, escrito, confirmado), S.conferirGrau(tipo, escrito, confirmado), `conferir "${escrito}" no ${tipo}, ${confirmado}`);
  }
  const HORAS = ['10:00', '17:00', '04:59', '05:00', '00:30', '23:59'];
  assert.deepEqual(c.naOrdemDoTurno([...HORAS, '10:00']), S.naOrdemDoTurno(HORAS), 'as horas na ordem do turno, sem repetir');

  // O que cabe no campo do visor, e o botão do sinal.
  for (const [escrito, cabe] of [['18.5', '18,5'], ['-18,55', '-18,5'], ['1-8', '18'], ['−4', '-4'], ['12345', '123'], ['3,,8', '3,8'], ['a3b', '3'], ['-', '-'], ['', '']]) assert.equal(c.limparGrau(escrito), cabe, `no campo, "${escrito}"`);
  assert.deepEqual([c.trocarOSinal('18,5'), c.trocarOSinal('-18,5'), c.trocarOSinal('')], ['-18,5', '18,5', '-']);
  assert.match(c.aoDigitar({ tipo: 'frio', limite: { valor: 5, exclui: true } }, 5, '11:10').texto, /peço outra medida às 11:10/, 'o próprio número está fora na nacional');
  assert.equal(c.aoDigitar({ tipo: 'frio', limite: { valor: 5, exclui: false } }, 5, '11:10').titulo, 'Na faixa');

  // ───────────────────────────── as formas: o que a tela lê é o que o servidor devolve ─────────────────────────────
  const MODULOS = {
    './cozinha-tela': join(porta, 'cozinha-tela.ts'),
    './cozinha-contas': join(porta, 'cozinha-contas.ts'),
    './cozinha-textos': join(porta, 'cozinha-textos.ts'),
    './regras-da-cozinha': join(porta, 'regras-da-cozinha.ts'),
    '../../common/data': join(back, 'common', 'data.ts'),
    '../../common/relogio-no-fuso': join(back, 'common', 'relogio-no-fuso.ts'),
    '@tela': join(front, 'lib', 'cozinha.ts'),
  };
  /** Compila um texto contra estes módulos e devolve os erros dele, uma linha cada. */
  function errosDeTipo(texto) {
    const NOME = join(porta, '__conferencia__.ts').replace(/\\/g, '/');
    const opcoes = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, skipLibCheck: true, types: [], lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'] };
    const host = ts.createCompilerHost(opcoes);
    const { getSourceFile, fileExists } = host;
    host.fileExists = (f) => f === NOME || fileExists(f);
    host.getSourceFile = (f, versao) => (f === NOME ? ts.createSourceFile(f, texto, versao, true) : getSourceFile.call(host, f, versao));
    host.resolveModuleNames = (nomes) => nomes.map((n) => (MODULOS[n] ? { resolvedFileName: MODULOS[n], extension: ts.Extension.Ts, isExternalLibraryImport: false } : undefined));
    const programa = ts.createProgram([NOME], opcoes, host);
    const fonte = programa.getSourceFile(NOME);
    return [...programa.getSyntacticDiagnostics(fonte), ...programa.getSemanticDiagnostics(fonte)].map((d) => ({
      linha: fonte.getLineAndCharacterOfPosition(d.start ?? 0).line,
      texto: ts.flattenDiagnosticMessageText(d.messageText, ' '),
    }));
  }
  const DA_TELA = ['FaixaDaTela', 'EquipamentoNaTela', 'LinhaDeHoje', 'GavetaDoEquipamento', 'EsfriamentoNaTela', 'OleoNaTela', 'AmostraNaTela', 'ResumoDaPlanilha', 'PlanilhaNaTela', 'Tom'];
  const DAS_CONTAS = ['Limite', 'TipoDeEquipamento', 'SituacaoDoEquipamento', 'SituacaoDoEsfriamento', 'RecusaDoGrau'];
  const formas = [
    ...DA_TELA.map((n) => [n, `Tela.${n}`, `T.${n}`]),
    ...DAS_CONTAS.map((n) => [n, `Contas.${n}`, `T.${n}`]),
    ['LinhaDoRegistro', 'Tela.RegistroNaPlanilha', 'T.LinhaDoRegistro'],
    ['TextoComFonte', 'Textos.TextoComFonte', 'T.TextoComFonte'],
    ['DestinoDaComida', 'Textos.DestinoDaComida', 'T.DestinoDaComida'],
    ['TipoDoOleo', 'Textos.TipoDoOleo', 'T.TipoDoOleo'],
  ];
  const cabecalho = [
    "import type * as Tela from './cozinha-tela'; import type * as Contas from './cozinha-contas'; import type * as Textos from './cozinha-textos'; import type * as T from '@tela';",
    'type Ehqualquer<A> = 0 extends 1 & A ? true : false;',
    'type Igual<A, B> = Ehqualquer<A> extends true ? "solto" : Ehqualquer<B> extends true ? "solto" : [A] extends [B] ? ([B] extends [A] ? true : "falta campo na tela, ou sobra no servidor") : "falta campo no servidor, ou sobra na tela";',
  ];
  const deForma = errosDeTipo([...cabecalho, ...formas.map(([n, a, b]) => `export const ${n}: Igual<${a}, ${b}> = true;`)].join('\n'));
  assert.deepEqual(deForma.map((e) => `${formas[e.linha - cabecalho.length]?.[0] ?? 'cabeçalho'}: ${e.texto}`), [], 'as formas da tela e as do servidor');
  // A conferência reprova mesmo: um campo que não existe aparece.
  assert.equal(errosDeTipo([...cabecalho, 'export const x: Igual<Tela.OleoNaTela, T.OleoNaTela & { inventado: 1 }> = true;'].join('\n')).length, 1);

  // ───────────────────────────── cada chamada do cliente, contra a rota e o DTO dela ─────────────────────────────
  writeFileSync(
    join(tmp, 'lib/api.mjs'),
    `export class ApiError extends Error { constructor(e) { super(e.message); Object.assign(this, e); } }
export const MSG_MUITAS_CHAMADAS = 'muitas'; export const apiBase = () => 'https://api.exemplo.invalid/api/v1'; export const clearToken = () => { globalThis.saiu = (globalThis.saiu ?? 0) + 1; };
export const getJwt = () => globalThis.jwt ?? null; export const getToken = () => (globalThis.semPessoa ? null : (globalThis.jwt ?? 'cookie')); export const getUnidadeAtual = () => 'loja-do-seletor';
export const getUnidadeFixa = () => globalThis.lojaFixa ?? null;`,
  );
  for (const m of ['anexo-do-servidor', 'contagem-leitura', 'leitura-com-aba-visivel', 'fila-do-aparelho', 'api-cozinha']) preparar(join(front, 'lib', `${m}.ts`), `lib/${m}.mjs`);
  globalThis.window = { location: { pathname: '/kds', search: '?token=codigo-do-kds', href: 'https://app.exemplo.invalid/kds?token=codigo-do-kds' }, addEventListener() {}, removeEventListener() {} };
  const F = await carregar('lib/fila-do-aparelho.mjs');
  const cliente = await carregar('lib/api-cozinha.mjs');
  const api = cliente.apiCozinha;

  const dto = join(porta, 'dto', 'cozinha.dto.ts');
  const chamadas = [];
  let responder = () => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({}), blob: async () => new Blob(['%PDF']) });
  globalThis.fetch = async (url, o = {}) => {
    const u = new URL(url);
    chamadas.push({
      metodo: o.method ?? 'GET',
      caminho: u.pathname.replace('/api/v1', ''),
      consulta: [...u.searchParams.keys()],
      corpo: o.body instanceof FormData ? [...o.body.keys()] : o.body ? JSON.parse(o.body) : undefined,
      cabecalhos: o.headers ?? {},
      credenciais: o.credentials,
    });
    return responder();
  };
  // A que a loja chama na nuvem não é da tela.
  const rotas = [...rotasDe(join(porta, 'cozinha.controller.ts')), ...rotasDe(join(porta, 'cozinha-kds.controller.ts'))].filter((r) => r !== 'POST /cozinha/visor/da-loja');
  assert.equal(new Set(rotas).size, rotas.length, 'nenhuma rota repetida');

  const medida = { id: 'm1', alvo: 'aparelho', alvoId: 'e1', valor: '8,4', lido: null, fotoRef: null, confirmado: false };
  const guardada = { ...medida, porta: 'tela', loja: { id: 'l1', nome: 'Loja Centro', fuso: 'America/Sao_Paulo' }, quem: { id: 'p1', nome: 'Rafael' }, nome: 'Geladeira dos molhos', em: 1_800_000_000_000, acerto: null, recusa: null };
  const comFoto = { ...guardada, lido: 4.6, fotoRef: 'https://exemplo.invalid/visor.jpg', confirmado: true };
  const ajustes = { versao: '7', ligada: false, horasFrio: ['10:00'], expostoMinutos: 120, deNovoMinutos: 30, frioMax: null, guardarDias: 180, oleoProdutos: [], oleoInsumoId: null, amostra: false, avisarEtiqueta: true, frasePacote: false, pacoteImpressoraId: null };
  const outros = { versao: '7', ligada: true, horasFrio: ['10:00', '17:00'], expostoMinutos: 60, deNovoMinutos: 15, frioMax: 4, guardarDias: 365, oleoProdutos: ['p1'], oleoInsumoId: 'i1', amostra: true, avisarEtiqueta: false, frasePacote: true, pacoteImpressoraId: 'e1' };
  const noCadastro = { id: 'e1', nome: 'Freezer', tipo: 'gelo', nomeDoTipo: 'Freezer', emUso: true, versao: '3-abcdef01', horas: ['10:00'], temDeFicar: '', horasProprias: null, limite: null, servicoDe: null, servicoAte: null };
  const novo = { ...c.CADASTRO_EM_BRANCO, nome: ' Freezer ', tipo: 'gelo' };
  const balcao = { nome: 'Balcão quente', tipo: 'quente', proprias: true, horas: ['15:00', '11:30'], servicoDe: '11:30', servicoAte: '15:00', limite: '65' };
  /** [a chamada, a rota, o DTO, quais campos opcionais vão] */
  const CASOS = [
    [() => api.aba(), 'GET /cozinha/medidas', 'LojaDto', []],
    [() => api.aba('l1'), 'GET /cozinha/medidas', 'LojaDto', ['lojaId']],
    [() => api.turno(), 'GET /cozinha/medidas/turno', null, []],
    [() => api.lojas('tela'), 'GET /cozinha/medidas/lojas', null, []],
    [() => api.lojas('kds'), 'GET /kds/medidas/lojas', null, []],
    [() => api.lojas('aparelho'), 'GET /producao/aparelho/medidas/lojas', null, []],
    [() => api.equipamento('e1'), 'GET /cozinha/medidas/equipamentos/:id', null, []],
    [() => api.planilha({ lojaId: 'l1' }), 'GET /cozinha/medidas/planilha', 'PlanilhaDto', ['lojaId']],
    [() => api.planilha({ lojaId: 'l1', mes: '2027-01' }), 'GET /cozinha/medidas/planilha', 'PlanilhaDto', ['lojaId', 'mes']],
    [() => api.planilhaEmPdf({ lojaId: 'l1', mes: '2027-01' }), 'GET /cozinha/medidas/planilha.pdf', 'PlanilhaDto', ['lojaId', 'mes']],
    // A medida, na hora e a que esperou a rede, em cada porta.
    [() => api.anotar('tela', F.corpoNaHora(guardada), 'l1'), 'POST /cozinha/medidas', 'AnotarMedidaDto', ['equipamentoId']],
    [() => api.anotar('tela', F.corpoNaHora(comFoto), 'l1'), 'POST /cozinha/medidas', 'AnotarMedidaDto', ['equipamentoId', 'lido', 'fotoRef', 'confirmado']],
    [() => api.anotar('tela', F.corpoNaHora({ ...guardada, alvo: 'esfriamento' }), 'l1'), 'POST /cozinha/medidas', 'AnotarMedidaDto', ['esfriamentoId']],
    [() => api.anotar('tela', F.corpoDaFila(guardada, null), 'l1'), 'POST /cozinha/medidas', 'AnotarMedidaDto', ['equipamentoId', 'quemId', 'medidoEm', 'margemMs']],
    [() => api.anotar('kds', F.corpoNaHora({ ...guardada, porta: 'kds' }), 'l1'), 'POST /kds/medidas', 'AnotarMedidaDto', ['equipamentoId', 'quemId']],
    [() => api.anotar('kds', F.corpoDaFila({ ...guardada, porta: 'kds' }, null), 'l1'), 'POST /kds/medidas', 'AnotarMedidaDto', ['equipamentoId', 'quemId', 'medidoEm', 'margemMs']],
    [() => api.anotar('aparelho', F.corpoNaHora({ ...guardada, porta: 'aparelho' }), 'l1'), 'POST /producao/aparelho/medidas', 'AnotarMedidaDto', ['equipamentoId', 'quemId']],
    [() => api.corrigir('m1', { id: 'm2', valor: '3,8', motivo: 'li errado' }), 'POST /cozinha/medidas/:id/corrigir', 'CorrigirMedidaDto', []],
    [() => api.corrigir('m1', { id: 'm2', valor: '18', motivo: 'li errado', confirmado: true }), 'POST /cozinha/medidas/:id/corrigir', 'CorrigirMedidaDto', ['confirmado']],
    [() => api.decidir('tela', c.corpoDaDecisao({ id: 'd1', medidaId: 'm1', destino: 'separei', nota: '  ' })), 'POST /cozinha/medidas/decisao', 'DecisaoDto', ['medidaId', 'destino']],
    [() => api.decidir('tela', c.corpoDaDecisao({ id: 'd1', esfriamentoId: 'x1', nota: ' Fechei a porta ' })), 'POST /cozinha/medidas/decisao', 'DecisaoDto', ['esfriamentoId', 'nota']],
    [() => api.decidir('kds', c.corpoDaDecisao({ id: 'd1', medidaId: 'm1', destino: 'segue', quemId: 'p1' })), 'POST /kds/medidas/decisao', 'DecisaoDto', ['medidaId', 'destino', 'quemId']],
    [() => api.decidir('aparelho', c.corpoDaDecisao({ id: 'd1', medidaId: 'm1', destino: 'segue', quemId: 'p1' })), 'POST /producao/aparelho/medidas/decisao', 'DecisaoDto', ['medidaId', 'destino', 'quemId']],
    [() => api.lerFoto(new File(['x'], 'visor.jpg', { type: 'image/jpeg' })), 'POST /cozinha/visor', 'foto', []],
    [() => api.esfriar({ id: 'x1', lojaId: 'l1', nome: 'Molho da casa' }), 'POST /cozinha/esfriamentos', 'EsfriamentoDto', ['lojaId']],
    [() => api.esfriar({ id: 'x1', lojaId: 'l1', nome: 'Molho da casa', saiuHora: '09:20' }), 'POST /cozinha/esfriamentos', 'EsfriamentoDto', ['lojaId', 'saiuHora']],
    [() => api.tirarDaLista('x1'), 'POST /cozinha/esfriamentos/:id/cancelar', null, []],
    [() => api.oleo({ id: 'o1', lojaId: 'l1', tipo: 'filtrou' }), 'POST /cozinha/oleo', 'OleoDto', ['lojaId']],
    [() => api.oleo({ id: 'o1', lojaId: 'l1', tipo: 'trocou', quantidade: 7.2, unidade: 'litro' }), 'POST /cozinha/oleo', 'OleoDto', ['lojaId', 'quantidade', 'unidade']],
    [() => api.amostras({ id: 'a1', lojaId: 'l1', pratos: ['Arroz'] }), 'POST /cozinha/amostras', 'AmostraDto', ['lojaId']],
    [() => api.amostras({ id: 'a1', lojaId: 'l1', pratos: ['Arroz'], gramas: 120 }), 'POST /cozinha/amostras', 'AmostraDto', ['lojaId', 'gramas']],
    [() => api.descartarAmostras('a1'), 'POST /cozinha/amostras/:id/descartar', null, []],
    [() => api.etiquetas('a1'), 'POST /cozinha/amostras/:id/etiquetas', null, []],
    [() => api.painel('kds', 'aparelho', 'e1'), 'GET /kds/medidas/:alvo/:id', null, []],
    [() => api.painel('aparelho', 'esfriamento', 'x1'), 'GET /producao/aparelho/medidas/:alvo/:id', null, []],
    [() => api.ajustes(), 'GET /cozinha/ajustes', 'LojaDto', []],
    [() => api.ajustes('l1'), 'GET /cozinha/ajustes', 'LojaDto', ['lojaId']],
    [() => api.mudarAjustes(c.corpoDosAjustes('l1', ajustes, { ...ajustes, ligada: true })), 'PUT /cozinha/ajustes', 'AjustesDto', ['lojaId', 'ligada']],
    [() => api.mudarAjustes(c.corpoDosAjustes('l1', ajustes, outros)), 'PUT /cozinha/ajustes', 'AjustesDto', ['lojaId', ...Object.keys(ajustes).filter((k) => k !== 'versao')]],
    [() => api.procurar({ que: 'produto' }), 'GET /cozinha/ajustes/procurar', 'ProcurarDto', []],
    [() => api.procurar({ que: 'insumo', busca: 'óleo', lojaId: 'l1' }), 'GET /cozinha/ajustes/procurar', 'ProcurarDto', ['busca', 'lojaId']],
    [() => api.incluirEquipamento(c.corpoDoEquipamentoNovo('e1', 'l1', novo)), 'POST /cozinha/equipamentos', 'EquipamentoNovoDto', ['lojaId']],
    [() => api.incluirEquipamento(c.corpoDoEquipamentoNovo('e1', 'l1', balcao)), 'POST /cozinha/equipamentos', 'EquipamentoNovoDto', ['lojaId', 'horas', 'limite', 'servicoDe', 'servicoAte']],
    [() => api.mudarEquipamento('e1', c.corpoDoEquipamentoMudado(noCadastro, { ...c.doCadastro(noCadastro), nome: 'Freezer da batata' })), 'PUT /cozinha/equipamentos/:id', 'EquipamentoMudadoDto', ['nome']],
    [() => api.mudarEquipamento('e1', c.corpoDoEquipamentoMudado(noCadastro, balcao)), 'PUT /cozinha/equipamentos/:id', 'EquipamentoMudadoDto', ['nome', 'tipo', 'horas', 'limite', 'servicoDe', 'servicoAte']],
    [() => api.mudarEquipamento('e1', { versao: noCadastro.versao, emUso: false }), 'PUT /cozinha/equipamentos/:id', 'EquipamentoMudadoDto', ['emUso']],
  ];
  const caminhoDe = (rota) => new RegExp(`^${rota.replace(/^\w+ /, '').replace('.', '\\.').replace(/:\w+/g, '[^/?]+')}$`);
  for (const [chamar, rota, classe, opcionais] of CASOS) {
    chamadas.length = 0;
    await chamar();
    assert.equal(chamadas.length, 1, `${rota}: uma chamada`);
    const [{ metodo, caminho, consulta, corpo, cabecalhos, credenciais }] = chamadas;
    assert.ok(rotas.includes(rota), `${rota} existe na porta`);
    assert.equal(metodo, rota.split(' ')[0], `${rota}: o método`);
    assert.match(caminho, caminhoDe(rota), `${rota}: o caminho`);
    // O KDS que entra só com o código não leva a pessoa, nem o cookie dela.
    const soComOCodigo = rota.includes('/producao/aparelho');
    assert.equal(cabecalhos['X-Device-Token'], soComOCodigo ? 'codigo-do-kds' : undefined, `${rota}: o código do aparelho`);
    assert.equal(credenciais, soComOCodigo ? 'omit' : 'include', `${rota}: o cookie`);
    assert.equal('X-Unidade-Id' in cabecalhos, !soComOCodigo, `${rota}: a loja`);
    if (classe === 'foto') {
      assert.deepEqual([corpo, consulta], [['file'], []], 'a foto vai sozinha');
      assert.ok(!('Content-Type' in cabecalhos), 'quem escreve o tipo do formulário é o navegador');
      continue;
    }
    if (!classe) {
      assert.ok(!consulta.length && Object.keys(corpo ?? {}).length === 0, `${rota}: não leva nada`);
      continue;
    }
    const campos = camposDoDto(dto, classe);
    const mandados = metodo === 'GET' ? consulta : Object.keys(corpo);
    assert.deepEqual(ordenada(mandados), ordenada([...Object.keys(campos).filter((k) => campos[k]), ...opcionais]), `${rota}: os campos que vão e os de ${classe}`);
    for (const k of opcionais) assert.equal(campos[k], false, `${classe}.${k} é opcional`);
  }
  // Toda rota tem quem a chame, e nenhuma chamada do cliente ficou de fora desta tabela.
  assert.deepEqual(ordenada(new Set(CASOS.map(([, rota]) => rota))), ordenada(rotas), 'as rotas da porta e as desta tabela');
  assert.deepEqual(Object.keys(api).filter((nome) => !CASOS.some(([chamar]) => String(chamar).includes(`api.${nome}(`))), [], 'as chamadas do cliente que ninguém conferiu');
  // Todo ajuste da porta tem quem o mude.
  assert.deepEqual(ordenada(Object.keys(camposDoDto(dto, 'AjustesDto'))), ordenada(['lojaId', ...Object.keys(ajustes)]), 'os ajustes da tela e os do DTO');

  // O pedido de conserto vai pela porta da manutenção, na loja do equipamento, só com o que o serviço dela lê.
  chamadas.length = 0;
  await cliente.abrirConserto('l1', { titulo: 'Freezer: fora da faixa', descricao: 'Saiu da faixa 3 vezes neste mês.', equipamentoRef: 'Freezer' });
  assert.deepEqual([chamadas[0].metodo, chamadas[0].caminho, chamadas[0].cabecalhos['X-Unidade-Id'], Object.keys(chamadas[0].corpo)], ['POST', '/manutencao', 'l1', ['titulo', 'descricao', 'equipamentoRef']]);
  const manutencao = join(back, 'modules', 'pedido-manutencao');
  assert.match(ler(join(manutencao, 'pedido-manutencao.controller.ts')), /@Controller\('manutencao'\)[\s\S]*@Post\(\)\s*criar\(/);
  for (const k of ['titulo', 'descricao', 'equipamentoRef']) assert.ok(ler(join(manutencao, 'pedido-manutencao.service.ts')).includes(`dto.${k}`), `a manutenção lê ${k}`);

  // A loja da medida que esperou é a dela, e não a do seletor.
  chamadas.length = 0;
  await api.anotar('tela', F.corpoDaFila(guardada, null), 'l1');
  await api.aba();
  assert.deepEqual(chamadas.map((x) => x.cabecalhos['X-Unidade-Id']), ['l1', 'loja-do-seletor']);
  // No servidor da loja, a sessão é o Bearer, e o CORS não aceita cookie.
  process.env.NEXT_PUBLIC_EDGE = '1';
  globalThis.jwt = 'bearer-da-pessoa';
  const naLoja = await carregar('lib/api-cozinha.mjs?loja');
  chamadas.length = 0;
  await naLoja.apiCozinha.turno();
  assert.deepEqual([chamadas[0].credenciais, chamadas[0].cabecalhos.Authorization], ['same-origin', 'Bearer bearer-da-pessoa']);
  delete process.env.NEXT_PUBLIC_EDGE;
  delete globalThis.jwt;

  // O que cada falha vira. A do KDS sem pessoa não manda ninguém para a tela de entrar.
  const respostaRuim = (status, corpo) => () => ({ ok: false, status, headers: new Headers(), json: async () => corpo });
  responder = respostaRuim(409, { message: 'Já tem outro número.', code: 'JA_ANOTADA', details: { valor: 1 } });
  assert.deepEqual((({ status, code, message, details }) => ({ status, code, message, details }))(await espera(() => api.turno(), '409')), { status: 409, code: 'JA_ANOTADA', message: 'Já tem outro número.', details: { valor: 1 } });
  responder = respostaRuim(500, { message: 'Internal server error' });
  assert.equal((await espera(() => api.turno(), '500')).message, '', 'a falha crua do servidor não vai à tela');
  responder = respostaRuim(401, {});
  assert.equal((await espera(() => api.painel('aparelho', 'aparelho', 'e1'), '401 do aparelho')).status, 401);
  assert.equal(globalThis.saiu ?? 0, 0, 'o aparelho não perde a sessão de ninguém');
  assert.equal((await espera(() => api.turno(), '401')).code, 'AUTH_UNAUTHENTICATED');
  assert.deepEqual([globalThis.saiu, globalThis.window.location.href], [1, '/entrar?expirada=1']);
  globalThis.window.location.href = 'https://app.exemplo.invalid/kds?token=codigo-do-kds';
  responder = () => {
    throw new TypeError('fetch failed');
  };
  assert.match((await espera(() => api.oleo({ id: 'o', lojaId: 'l', tipo: 'nada' }), 'sem rede')).message, /nada entra duas vezes/);
  assert.equal((await espera(() => api.turno(), 'sem rede')).status, 0);
  // O relógio do servidor, pela resposta que traz a hora dele.
  const agoraDela = Date.now() + 90_000;
  responder = () => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ agora: agoraDela }) });
  await api.turno();
  assert.ok(Math.abs(cliente.acertoDoRelogio().desvio - 90_000) < 2_000, 'o aparelho 90 s atrás do servidor');
  assert.ok(Math.abs(cliente.agoraDoServidor() - agoraDela) < 2_000);
  // A foto guardada no servidor da loja abre de outro aparelho pelo endereço da API; a de fora fica como está.
  assert.equal(cliente.fotoNaTela('https://localhost:3400/api/v1/publico/midia/t/a.jpg'), 'https://api.exemplo.invalid/api/v1/publico/midia/t/a.jpg');
  for (const deFora of ['https://exemplo.invalid/publico/midia/a.jpg', 'https://localhost/outra/a.jpg', 'nada']) assert.equal(cliente.fotoNaTela(deFora), deFora);

  // ───────────────────────────── a fila do aparelho sem rede ─────────────────────────────
  /** Um servidor e um disco de mentira: `rede` diz se o pedido chega e se a resposta volta. */
  function bancada({ disco = true, acerto = { desvio: 5_000, incerteza: 300 } } = {}) {
    const b = { rede: 'ok', recusar: null, podeMandar: () => true, relogio: 1_800_000_000_000, disco, acerto, gravadas: new Map(), pedidos: [], noDisco: new Map(), andando: 0, juntas: 0 };
    b.fila = F.criarFila({
      armazem: {
        todas: async () => {
          if (!b.disco) throw new Error('sem disco');
          return structuredClone([...b.noDisco.values()]);
        },
        guardar: async (m) => {
          if (!b.disco) throw new Error('sem disco');
          b.noDisco.set(m.id, structuredClone(m));
        },
        tirar: async (id) => {
          if (!b.disco) throw new Error('sem disco');
          b.noDisco.delete(id);
        },
      },
      enviar: async (m, corpo) => {
        b.juntas = Math.max(b.juntas, ++b.andando);
        await new Promise((ok) => setTimeout(ok, 1));
        b.andando--;
        b.pedidos.push(structuredClone(corpo));
        if (b.rede === 'fora') throw Object.assign(new Error('sem rede'), { status: 0 });
        const recusa = b.recusar?.(m, corpo);
        if (recusa) throw Object.assign(new Error(recusa.message), recusa);
        const repetida = b.gravadas.has(corpo.id);
        if (!repetida) b.gravadas.set(corpo.id, structuredClone(corpo));
        if (b.rede === 'resposta perdida') throw Object.assign(new Error('prazo'), { status: 0 });
        return { id: corpo.id, repetida, texto: 'Anotado.', fora: false, grau: '3,8 °C' };
      },
      podeMandar: (p) => b.podeMandar(p),
      acerto: () => b.acerto,
      agora: () => b.relogio,
    });
    const { em, acerto: _a, recusa: _r, ...base } = guardada;
    b.anotar = (id, mais = {}) => b.fila.anotar({ ...base, id, ...mais });
    b.ids = () => b.fila.estado().itens.map((m) => m.id);
    return b;
  }

  // Com rede: vai na hora, com o relógio do servidor, e o disco volta a ficar vazio.
  let b = bancada();
  assert.deepEqual(await b.anotar('a'), { guardada: false, resposta: { id: 'a', repetida: false, texto: 'Anotado.', fora: false, grau: '3,8 °C' } });
  assert.deepEqual([b.noDisco.size, b.ids(), Object.keys(b.pedidos[0])], [0, [], ['id', 'equipamentoId', 'valor']], 'quem mediu e a hora são da sessão e do servidor');

  // Sem rede: fica guardada, e sobe com a hora em que foi feita e com quem mediu, uma vez só.
  b = bancada();
  b.rede = 'fora';
  assert.deepEqual(await b.anotar('a'), { guardada: true });
  assert.deepEqual([b.ids(), b.noDisco.size], [['a'], 1]);
  b.relogio += 3 * 3_600_000;
  b.acerto = { desvio: 60_000, incerteza: 9_000 };
  await b.fila.subir();
  assert.deepEqual(b.ids(), ['a'], 'continua sem rede: continua guardada');
  b.rede = 'ok';
  let mudou = 0;
  const parar = b.fila.ouvir(() => mudou++);
  await Promise.all([b.fila.subir(), b.fila.subir(), b.fila.subir()]);
  const { quemId, medidoEm, margemMs } = b.gravadas.get('a');
  assert.deepEqual({ quemId, medidoEm, margemMs }, { quemId: 'p1', medidoEm: new Date(1_800_000_005_000).toISOString(), margemMs: 2_300 }, 'a hora da medida, acertada pelo relógio daquela hora');
  assert.deepEqual([b.ids(), b.noDisco.size, b.gravadas.size, b.fila.estado().subiram], [[], 0, 1, 1]);
  assert.ok(mudou > 0, 'a tela fica sabendo');
  assert.equal(b.pedidos.length, 3, 'as três voltas juntas mandaram uma vez só');
  parar();
  const { em: _em, ...estadoParado } = b.fila.estado();
  assert.equal(b.fila.estado(), b.fila.estado(), 'sem mudança, o estado é o mesmo objeto');
  assert.ok(estadoParado);

  // A resposta que se perdeu: o servidor já tinha gravado, e a volta seguinte não grava outra.
  b = bancada();
  b.rede = 'resposta perdida';
  assert.deepEqual(await b.anotar('a'), { guardada: true });
  b.rede = 'ok';
  await b.fila.subir();
  assert.deepEqual([b.gravadas.size, b.ids()], [1, []]);

  // O servidor disse não: quem mediu fica sabendo na hora, e nada fica guardado.
  b = bancada();
  b.recusar = () => ({ status: 409, code: 'GRAU_SEM_SINAL', message: 'Faltou o sinal de menos?' });
  assert.equal((await espera(() => b.anotar('a'), 'a recusa')).code, 'GRAU_SEM_SINAL');
  assert.deepEqual([b.ids(), b.noDisco.size], [[], 0]);

  // O aparelho não guarda: com rede, anota; sem rede, diz que nada foi anotado.
  b = bancada({ disco: false });
  assert.equal((await b.anotar('a')).guardada, false);
  b.rede = 'fora';
  assert.equal((await espera(() => b.anotar('b'), 'sem rede e sem disco')).status, 0);
  assert.deepEqual(b.ids(), []);

  // Várias: na ordem em que foram feitas, uma por vez; a recusada fica à vista com o motivo e não segura as outras.
  b = bancada();
  b.rede = 'fora';
  for (const id of ['c', 'a', 'b']) {
    await b.anotar(id);
    b.relogio += 60_000;
  }
  assert.deepEqual(b.ids(), ['c', 'a', 'b']);
  b.rede = 'ok';
  b.pedidos.length = 0;
  b.juntas = 0;
  b.recusar = (m) => (m.id === 'a' ? { status: 409, code: 'FORA_DE_USO', message: 'Este equipamento está fora de uso.' } : null);
  await b.fila.subir();
  assert.deepEqual([b.pedidos.map((p) => p.id), b.juntas], [['c', 'a', 'b'], 1]);
  assert.deepEqual([b.ids(), b.fila.estado().itens[0].recusa], [['a'], { status: 409, code: 'FORA_DE_USO', message: 'Este equipamento está fora de uso.' }]);
  // Sozinha ela não tenta outra vez: espera a pessoa.
  b.pedidos.length = 0;
  await b.fila.subir();
  assert.equal(b.pedidos.length, 0);
  b.recusar = null;
  await b.fila.tentarDeNovo('a');
  assert.deepEqual([b.ids(), [...b.gravadas.keys()].sort()], [[], ['a', 'b', 'c']]);

  // A recusada também sai pela mão de quem a vê.
  b.rede = 'fora';
  await b.anotar('d');
  b.rede = 'ok';
  b.recusar = () => ({ status: 404, code: 'EQUIPAMENTO_NAO_ENCONTRADO', message: 'Este equipamento não está nesta loja.' });
  await b.fila.subir();
  assert.equal(b.fila.estado().itens[0].recusa.status, 404);
  await b.fila.tirarDaqui('d');
  assert.deepEqual([b.ids(), b.noDisco.size], [[], 0]);

  // Uma medida que derruba o servidor toda vez não segura as de trás (V84), e continua esperando, sem virar recusa.
  b = bancada();
  b.rede = 'fora';
  for (const id of ['a', 'b']) {
    await b.anotar(id);
    b.relogio += 60_000;
  }
  b.rede = 'ok';
  b.pedidos.length = 0;
  b.recusar = (m) => (m.id === 'a' ? { status: 500, message: 'Internal server error' } : null);
  await b.fila.subir();
  assert.deepEqual([b.pedidos.map((p) => p.id), [...b.gravadas.keys()], b.ids(), b.fila.estado().itens[0].recusa], [['a', 'b'], ['b'], ['a'], null], 'a primeira dá 500, e a segunda sobe');
  // Sem conexão, no prazo, com a sessão vencida ou com o servidor sem atender, a volta para na primeira: ninguém martela a rede caída.
  for (const status of [0, 401, 408, 429, 502, 503, 504]) {
    b = bancada();
    b.rede = 'fora';
    await b.anotar('a');
    await b.anotar('b');
    b.rede = 'ok';
    b.pedidos.length = 0;
    b.recusar = () => ({ status, message: 'agora não' });
    await b.fila.subir();
    assert.deepEqual([b.pedidos.length, b.ids().length], [1, 2], `${status}: a volta para na primeira`);
  }

  // Cada um vê as suas: a medida da Loja Norte não aparece, não sobe e não sai do disco para quem só vê a Loja Centro.
  b = bancada();
  b.rede = 'fora';
  await b.anotar('daqui');
  await b.anotar('do-norte', { loja: { id: 'l2', nome: 'Loja Norte', fuso: 'America/Sao_Paulo' } });
  b.fila.esquecer();
  assert.deepEqual([b.ids(), b.noDisco.size], [[], 2], 'quem mediu saiu: nada aparece até se saber quem entrou');
  assert.equal(await b.fila.temDeOutraLoja(), true);
  b.rede = 'ok';
  b.pedidos.length = 0;
  await b.fila.subir();
  assert.equal(b.pedidos.length, 0, 'sem saber a loja, nada vai');
  await b.fila.conhecer(['l1']);
  assert.deepEqual(b.ids(), ['daqui']);
  await b.fila.tirarDaqui('do-norte');
  await b.fila.tentarDeNovo('do-norte');
  await b.fila.subir();
  assert.deepEqual([[...b.gravadas.keys()], b.ids(), [...b.noDisco.keys()]], [['daqui'], [], ['do-norte']]);
  assert.equal(await b.fila.temDeOutraLoja(), true);
  // Entrou alguém da Norte: ela aparece e sobe, com quem mediu.
  b.fila.esquecer();
  await b.fila.conhecer(['l2']);
  assert.deepEqual(b.ids(), ['do-norte']);
  await b.fila.subir();
  assert.deepEqual([[...b.gravadas.keys()], b.gravadas.get('do-norte').quemId, b.noDisco.size, await b.fila.temDeOutraLoja()], [['daqui', 'do-norte'], 'p1', 0, false]);
  // A pessoa saiu no meio da volta: a que estava indo termina, e a seguinte fica.
  b = bancada();
  b.rede = 'fora';
  await b.anotar('a');
  await b.anotar('b');
  b.rede = 'ok';
  b.recusar = () => void b.fila.esquecer();
  await b.fila.subir();
  assert.deepEqual([[...b.gravadas.keys()], [...b.noDisco.keys()]], [['a'], ['b']]);

  // Sessão vencida, chamadas demais e servidor com falha não são recusa: a medida espera.
  for (const status of [401, 408, 429, 500, 503]) {
    b = bancada();
    b.recusar = () => ({ status, message: 'agora não' });
    assert.deepEqual(await b.anotar('a'), { guardada: true }, `${status} guarda`);
    await b.fila.subir();
    assert.deepEqual([b.ids(), b.fila.estado().itens[0].recusa], [['a'], null], `${status} não vira recusa`);
  }
  // A do KDS só sobe por lá: sem o código do aparelho, ela espera, e as da tela sobem.
  b = bancada();
  b.rede = 'fora';
  await b.anotar('a', { porta: 'aparelho' });
  await b.anotar('b');
  b.rede = 'ok';
  b.podeMandar = (p) => p !== 'aparelho';
  await b.fila.subir();
  assert.deepEqual(b.ids(), ['a']);
  // Outra anotação que chegou ao servidor leva junto as que esperavam.
  b.podeMandar = () => true;
  await b.anotar('c');
  for (let i = 0; i < 50 && b.ids().length; i++) await new Promise((ok) => setTimeout(ok, 2));
  assert.deepEqual([b.ids(), [...b.gravadas.keys()].sort()], [[], ['a', 'b', 'c']]);
  // Outra aba deste aparelho mandou a que esta ainda mostra: a leitura do disco acerta a lista.
  b.rede = 'fora';
  await b.anotar('d');
  b.noDisco.clear();
  await b.fila.reler();
  assert.deepEqual(b.ids(), []);
  // A tela liga a fila: a loja fixa da pessoa vale sem perguntar nada; só com medida de outra loja no disco o servidor diz quais ela vê.
  const armazem = armazemDeMentira();
  globalThis.indexedDB = armazem.indexedDB;
  globalThis.document = { visibilityState: 'visible', hidden: false, addEventListener() {}, removeEventListener() {} };
  globalThis.window.location = { pathname: '/meu-dia', search: '', href: 'https://app.exemplo.invalid/meu-dia' };
  let lojasDela = ['l1'];
  responder = () => ({ ok: true, status: 200, headers: new Headers(), json: async () => (chamadas.at(-1).metodo === 'GET' ? { agora: Date.now(), lojas: lojasDela } : { id: 'x', repetida: false, texto: '', fora: false, grau: '' }) });
  const guardarNoDisco = (...ms) => ms.forEach(([id, loja]) => armazem.tabela.set(id, { ...guardada, id, loja: { ...guardada.loja, id: loja } }));
  /** Liga a fila como uma tela, espera ela sossegar e devolve o que foi ao servidor. */
  const naTela = async () => {
    chamadas.length = 0;
    const sair = cliente.ligarAFila();
    let antes = -1;
    for (let i = 0; i < 40 && (antes !== chamadas.length || i < 5); i++) {
      antes = chamadas.length;
      await new Promise((ok) => setTimeout(ok, 5));
    }
    const vistas = cliente.filaDaCozinha.estado().itens.map((m) => m.id);
    sair();
    return [chamadas.map((x) => `${x.metodo} ${x.caminho}${x.metodo === 'POST' ? ` ${x.cabecalhos['X-Unidade-Id'] ?? 'pelo código'}` : ''}`), vistas, [...armazem.tabela.keys()]];
  };
  globalThis.lojaFixa = 'l1';
  assert.deepEqual(await naTela(), [[], [], []], 'nada guardado: nenhuma chamada');
  guardarNoDisco(['a', 'l1']);
  assert.deepEqual(await naTela(), [['POST /cozinha/medidas l1'], [], []], 'só da loja dela: vai sem perguntar');
  guardarNoDisco(['a', 'l1'], ['b', 'l2']);
  assert.deepEqual(await naTela(), [['GET /cozinha/medidas/lojas', 'POST /cozinha/medidas l1'], [], ['b']], 'a da outra loja fica no disco, sem aparecer');
  // Entrou o presidente, que não tem loja fixa: o servidor diz quais ele vê.
  globalThis.lojaFixa = null;
  lojasDela = ['l1', 'l2'];
  assert.deepEqual(await naTela(), [['GET /cozinha/medidas/lojas', 'POST /cozinha/medidas l2'], [], []]);
  // O KDS que entra só com o código pergunta pela porta dele, e manda por ela.
  globalThis.semPessoa = true;
  globalThis.window.location = { pathname: '/kds', search: '?token=codigo-do-kds', href: 'https://app.exemplo.invalid/kds?token=codigo-do-kds' };
  armazem.tabela.set('k', { ...guardada, id: 'k', porta: 'aparelho' });
  assert.deepEqual(await naTela(), [['GET /producao/aparelho/medidas/lojas', 'POST /producao/aparelho/medidas pelo código'], [], []]);
  // O KDS sem ninguém e sem código, com medida no disco, não pergunta nada: a recusa do servidor levaria a tela ao login.
  globalThis.window.location = { pathname: '/kds', search: '', href: 'https://app.exemplo.invalid/kds' };
  guardarNoDisco(['a', 'l1']);
  assert.deepEqual(await naTela(), [[], [], ['a']]);
  armazem.tabela.clear();
  delete globalThis.semPessoa;

  // Sem nenhum acerto do relógio, a margem é a maior que a porta aceita; o acerto que chegou depois serve.
  const teto = Number(/@Max\(([\d_]+), \{ message: 'margemMs/.exec(ler(dto))[1].replace(/_/g, ''));
  assert.deepEqual(F.horaDaMedida({ em: 0, acerto: null }, null), { medidoEm: '1970-01-01T00:00:00.000Z', margemMs: teto });
  assert.deepEqual(F.horaDaMedida({ em: 0, acerto: null }, { desvio: 1000, incerteza: 10 }), { medidoEm: '1970-01-01T00:00:01.000Z', margemMs: 2010 });
  assert.equal(F.horaDaMedida({ em: 0, acerto: { desvio: 0, incerteza: 9e9 } }, null).margemMs, teto, 'a margem nunca passa do que a porta aceita');

  // ───────────────────────────── o que sai de cada formulário ─────────────────────────────
  assert.deepEqual(c.corpoDaDecisao({ id: 'd', medidaId: 'm', destino: 'segue', nota: ' ok ' }), { id: 'd', medidaId: 'm', destino: 'segue', nota: 'ok' });
  assert.equal(c.corpoDosAjustes('l1', ajustes, { ...ajustes }), null, 'nada mudou, nada vai');
  // A leitura da API anterior aos ajustes do pacote: a tela não os mostra, e salvar outro ajuste não os desliga.
  const { avisarEtiqueta, frasePacote, pacoteImpressoraId, ...daApiAnterior } = ajustes;
  assert.deepEqual([avisarEtiqueta, frasePacote, pacoteImpressoraId], [true, false, null], 'o aviso da etiqueta nasce ligado, e a frase do pacote, desligada');
  const daTela = c.dosCampos('7', { ...c.nosCampos(daApiAnterior), guardarDias: '365' });
  assert.deepEqual(c.corpoDosAjustes('l1', daApiAnterior, daTela), { versao: '7', lojaId: 'l1', guardarDias: 365 });
  // Os controles da tela guardam texto: a ida e a volta não mudam ajuste nenhum, e só o que a pessoa mexeu vai.
  assert.deepEqual(ordenada(Object.keys(c.nosCampos(ajustes))), ordenada(Object.keys(ajustes).filter((k) => k !== 'versao')), 'todo ajuste tem o seu controle');
  for (const a of [ajustes, outros]) assert.deepEqual(c.dosCampos(a.versao, c.nosCampos(a)), { ...a, horasFrio: c.naOrdemDoTurno(a.horasFrio) });
  assert.equal(c.corpoDosAjustes('l1', ajustes, c.dosCampos('7', c.nosCampos(ajustes))), null);
  assert.equal(c.corpoDosAjustes('l1', ajustes, c.dosCampos('7', { ...c.nosCampos(ajustes), horasFrio: '["10:00"]' })), null, 'as mesmas horas não são mudança');
  const deAntes = c.nosCampos(ajustes);
  const juntos = c.juntarCampos({ ...deAntes, guardarDias: '365' }, deAntes, c.nosCampos({ ...ajustes, ligada: true, guardarDias: 1825 }));
  assert.equal(juntos.guardarDias, '365', 'o que a pessoa mexeu fica');
  assert.equal(juntos.ligada, true, 'o que ela não mexeu é o de agora');
  // O que a pessoa mexe enquanto salva não some com a resposta: fica na tela, como alteração, e é só isso que vai no salvar seguinte.
  const enviados = { ...deAntes, guardarDias: '365', horasFrio: '["11:00"]' };
  const respondido = { ...c.dosCampos('8', enviados), deNovoMinutos: 60 };
  const naVolta = c.juntarCampos({ ...enviados, horasFrio: '["12:00"]', ligada: true }, enviados, c.nosCampos(respondido));
  assert.deepEqual(c.corpoDosAjustes('l1', respondido, c.dosCampos('8', naVolta)), { versao: '8', lojaId: 'l1', ligada: true, horasFrio: ['12:00'] });
  assert.deepEqual([naVolta.guardarDias, naVolta.deNovoMinutos], ['365', '60'], 'o que foi salvo, e o que mudou no servidor');
  // Escolher de novo o mesmo óleo não apaga o nome dele.
  const [soja, algodao] = [{ id: 'i1', nome: 'Óleo de soja' }, { id: 'i2', nome: 'Óleo de algodão' }];
  assert.equal(c.nomeDoEscolhido('i1', [], [soja], 'saiu'), 'Óleo de soja');
  assert.equal(c.nomeDoEscolhido('i1', [{ id: 'i1', nome: '' }], [soja], 'saiu'), 'Óleo de soja', 'o que veio sem nome não vale');
  assert.equal(c.nomeDoEscolhido('i2', [soja, algodao], [soja], 'saiu'), 'Óleo de algodão');
  assert.equal(c.nomeDoEscolhido('i3', [soja, algodao], [soja], 'saiu'), 'saiu');
  assert.equal(c.horasDitas(['10:00', '15:00', '20:00']), '10:00, 15:00 e 20:00');
  assert.equal(c.horasDitas(['10:00']), '10:00');
  assert.deepEqual(c.corpoDosAjustes('l1', { ...ajustes, frioMax: 4 }, ajustes), { versao: '7', lojaId: 'l1', frioMax: null }, 'voltar ao da regra é nulo, e vai');
  assert.equal(c.corpoDoEquipamentoMudado(noCadastro, c.doCadastro(noCadastro)), null);
  assert.deepEqual(c.corpoDoEquipamentoMudado({ ...noCadastro, limite: -20 }, { ...c.doCadastro(noCadastro), limite: '' }), { versao: noCadastro.versao, limite: null });
  assert.equal(c.doCadastro({ ...noCadastro, limite: -18.5 }).limite, '-18,5');
  assert.deepEqual(c.corpoDoEquipamentoMudado(noCadastro, { ...c.doCadastro(noCadastro), tipo: 'frio' }), { versao: noCadastro.versao, tipo: 'frio', horas: null, limite: null, servicoDe: null, servicoAte: null }, 'trocar o tipo recomeça as escolhas próprias');
  assert.deepEqual(c.corpoDoEquipamentoNovo('e', 'l', { ...balcao, tipo: 'frio' }), { id: 'e', lojaId: 'l', nome: 'Balcão quente', tipo: 'frio', horas: ['11:30', '15:00'], limite: 65 }, 'a geladeira não tem serviço');
  // As horas: as mesmas conferências do serviço, antes de mandar.
  assert.equal(c.problemaDasHoras(['10:00', '17:00'], 2), null);
  assert.match(c.problemaDasHoras(['10:00'], 2), /pelo menos 2 medidas/);
  assert.match(c.problemaDasHoras(['10:00', '10:30'], null), /10:00 e 10:30/);
  assert.match(c.problemaDasHoras(['23:30', '00:10'], null), /23:30 e 00:10/, 'de um lado e do outro da meia-noite');
  assert.match(c.problemaDasHoras(['10:00', ''], null), /em branco/);
  assert.match(c.problemaDasHoras([], null), /pelo menos uma hora/);
  assert.match(c.problemaDasHoras(['10:00', '10:00'], null), /repetida/);
  assert.ok(ler(join(porta, 'cozinha-ajustes.service.ts')).includes('perto demais'), 'a mesma conferência no serviço');
  // O equipamento.
  assert.equal(c.faltaNoEquipamento(novo, 2), null, 'as horas da loja valem sem escrever nenhuma');
  assert.match(c.faltaNoEquipamento({ ...novo, nome: 'a' }, null), /nome/);
  assert.match(c.faltaNoEquipamento({ ...novo, tipo: '' }, null), /tipo/);
  assert.match(c.faltaNoEquipamento({ ...novo, proprias: true, horas: ['10:00'] }, 2), /pelo menos 2 medidas/);
  assert.match(c.faltaNoEquipamento({ ...novo, tipo: 'quente' }, null), /começo e o fim/);
  assert.match(c.faltaNoEquipamento({ ...novo, tipo: 'quente', servicoDe: '11:30' }, null), /começo e o fim/);
  assert.equal(c.faltaNoEquipamento(balcao, 2), null, 'o mínimo por dia é da geladeira e do freezer');
  assert.match(c.faltaNoEquipamento({ ...novo, limite: 'frio' }, null), /só com o número/);
  // Os pratos e o óleo.
  assert.deepEqual(c.lerPratos(' Arroz\nFeijão, arroz ;\n\nStrogonoff  de frango'), ['Arroz', 'Feijão', 'Strogonoff de frango']);
  assert.match(c.problemaDosPratos([]), /pelo menos um prato/);
  assert.match(c.problemaDosPratos(['a']), /nome inteiro/);
  assert.match(c.problemaDosPratos(['x'.repeat(61)]), /60 letras/);
  assert.match(c.problemaDosPratos(Array.from({ length: 61 }, (_, i) => `Prato ${i}`)), /até 60/);
  assert.equal(c.problemaDosPratos(['Arroz']), null);
  assert.deepEqual(['', '7,2', '7.25', '0', '-1', 'dois', '1,2345'].map(c.lerQuantidade), [undefined, 7.2, 7.25, null, null, null, null]);

  // ───────────────────────────── o pedido da medida no KDS ─────────────────────────────
  // O que a tela lê do aviso é o que o servidor escreve nele: o `ref` e o nome que vem depois do que ele pede.
  for (const a of ['common/id-deterministico', 'common/avisos-do-kds', 'modules/kds/alerta-kds', 'modules/etiqueta-validade/etiqueta-conteudo', 'modules/cozinha/cozinha-textos', 'modules/cozinha/cozinha-tela', 'modules/cozinha/cozinha-pedidos'])
    preparar(join(back, ...`${a}.ts`.split('/')), `${a}.mjs`);
  preparar(join(front, 'lib', 'kds-medidas.ts'), 'lib/kds-medidas.mjs');
  const P = await carregar('modules/cozinha/cozinha-pedidos.mjs');
  const X = await carregar('modules/cozinha/cozinha-textos.mjs');
  const M = await carregar('lib/kds-medidas.mjs');
  const UM = '0b5f1c2e-1111-4222-8333-444455556666';
  const HORA = 1_800_000_000_000;
  const refDe = (espera, alvo = 'aparelho', desde = HORA) => `${espera}:${alvo}:${UM}:${desde}`;
  const REFS = [refDe('medir'), refDe('fora'), refDe('medir', 'esfriamento'), refDe('passou', 'esfriamento')];
  for (const ref of [...REFS, refDe('olhar'), refDe('medir', 'fogao'), `medir:aparelho:x:${HORA}`, `medir:aparelho:${UM}`, '', null]) assert.deepEqual(M.lerRefDoAviso(ref), P.lerRefDoAviso(ref), `o ref "${ref}"`);
  assert.deepEqual(REFS.map((ref) => M.botaoDoAviso(M.lerRefDoAviso(ref))), ['Anotar', 'Abrir', 'Anotar', 'Abrir']);
  for (const titulo of [X.tituloDoPedido, X.tituloDeNovo, X.tituloDeFora, X.tituloDoQuePassou]) assert.equal(M.nomeDoAviso(titulo('Molho: da casa')), 'Molho: da casa');
  assert.equal(M.nomeDoAviso('Freezer da batata'), 'Freezer da batata');
  const deste = { alvo: 'aparelho', id: UM };
  assert.deepEqual([...REFS, undefined].map((ref) => M.pedeEstaMedida(ref, deste)), [true, false, false, false, false]);

  // A medida guardada nesta tela esconde o pedido que ela responde, e só ele; a recusada o devolve.
  const daqui = { ...guardada, alvoId: UM, em: HORA, acerto: { desvio: 0, incerteza: 0 } };
  const responde = (mais, ref = REFS[0]) => M.respondidoAqui(M.lerRefDoAviso(ref), [{ ...daqui, ...mais }], null);
  assert.equal(responde({}), true);
  assert.deepEqual([responde({ em: HORA - 2_000 }), responde({ em: HORA - 2_001 })], [true, false], 'a folga do relógio conta a favor de quem mediu, e a medida de antes não responde');
  assert.equal(responde({ recusa: { status: 409, code: null, message: 'Não deu.' } }), false);
  assert.deepEqual([responde({ alvoId: 'outro' }), responde({ alvo: 'esfriamento' }), responde({}, REFS[1])], [false, false, false], 'a comida espera a resposta dela, que não fica guardada');

  // Por que o quadro não mede: mudou alguma coisa depois do aviso. A comida que já passou do tempo ainda se mede.
  const noQuadro = (mais) => M.porQueNaoMede({ ligada: true, alvo: 'aparelho', emUso: true, ...mais });
  const esfriando = (situacao) => ({ alvo: 'esfriamento', esfriamento: { situacao, resta: 'Chegou a tempo' } });
  assert.deepEqual([noQuadro({}), noQuadro(esfriando('esfriando')), noQuadro(esfriando('passou'))], [null, null, null]);
  assert.match(noQuadro({ ligada: false }), /desligadas nesta loja/);
  assert.match(noQuadro({ emUso: false }), /saiu de uso/);
  assert.equal(noQuadro(esfriando('chegou')), 'Chegou a tempo.');

  // Quem mediu: ninguém vem escolhido, além de quem acabou de dizer quem é nesta tela.
  const gente = (n, noTurno) => Array.from({ length: n }, (_, i) => ({ id: `${noTurno ? 't' : 'p'}${i}`, nome: `Pessoa ${i}`, noTurno }));
  const equipe = [...gente(2, true), ...gente(2, false)];
  const daVez = (ultima, agora) => M.pessoaDaVez(equipe, ultima, agora);
  assert.deepEqual([daVez(null, 0), daVez({ id: 'p1', em: 0 }, M.LEMBRA_QUEM_MS - 1), daVez({ id: 'p1', em: 0 }, M.LEMBRA_QUEM_MS), daVez({ id: 'saiu', em: 0 }, 1)], [null, 'p1', null, null]);
  const mostradas = (e, eu) => Object.values(M.quemMostrar(e, eu)).map((l) => l.map((p) => p.id).join(' '));
  assert.deepEqual(mostradas(equipe, null), ['t0 t1', 'p0 p1'], 'em botões, quem está no turno');
  assert.deepEqual(mostradas(equipe, 'p1'), ['t0 t1 p1', 'p0'], 'e quem entrou nesta tela');
  assert.deepEqual(mostradas(gente(3, false), null), ['p0 p1 p2', ''], 'ninguém na escala: a equipe toda, se couber');
  assert.deepEqual(mostradas(gente(9, false), 'p8'), ['p8', 'p0 p1 p2 p3 p4 p5 p6 p7']);
  assert.deepEqual(mostradas(gente(9, true), null), ['t0 t1 t2 t3 t4 t5 t6 t7', 't8']);

  // As teclas da tela.
  const digitado = (...teclas) => teclas.reduce(M.apertar, '');
  assert.deepEqual([digitado('3', ',', '8'), digitado(',', '5'), digitado('sinal', '1', '8'), digitado('1', '8', 'sinal'), digitado('1', 'sinal', 'sinal'), digitado('sinal', ',', '5')], ['3,8', '0,5', '-18', '-18', '1', '-0,5']);
  assert.equal(new Set(M.TECLAS.map((t) => t.dito ?? t.rotulo)).size, 12, 'cada tecla tem o seu nome');

  // ───────────────────────────── os arquivos das telas ─────────────────────────────
  const daPasta = (...p) => readdirSync(join(front, ...p)).map((a) => join(front, ...p, a));
  const telas = [
    ...['cozinha.ts', 'fila-do-aparelho.ts', 'api-cozinha.ts', 'kds-medidas.ts'].map((a) => join(front, 'lib', a)),
    ...daPasta('components', 'cozinha'),
    join(front, 'components', 'tarefa', 'medidas-do-turno.tsx'),
    ...['pedido-de-medida.tsx', 'medidas-guardadas.tsx', 'use-medidas-do-kds.ts'].map((a) => join(front, 'components', 'kds', a)),
    join(front, 'app', 'config', 'cozinha', 'page.tsx'),
  ];
  const servidor = [
    ...readdirSync(porta).filter((a) => a.endsWith('.ts') && !a.includes('spec')).map((a) => ler(join(porta, a))),
    ler(dto),
    ler(join(back, 'modules', 'kds', 'alerta-kds.service.ts')),
    // A tela dos ajustes grava também os da peça "Segurança dos alimentos", na mesma barra.
    ler(join(back, 'modules', 'seguranca-alimentos', 'ajustes.service.ts')),
    // A falha de dentro sai com um código comum, em todas as rotas.
    ler(join(back, 'common', 'errors', 'error-codes.ts')),
  ].join('\n');
  const semComentario = (texto) => texto.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const codigos = new Set(telas.flatMap((t) => [...semComentario(ler(t)).matchAll(/'([A-Z]{2,}(?:_[A-Z]+)+)'/g)].map((m) => m[1])));
  for (const daBiblioteca of ['AUTH_UNAUTHENTICATED', 'MUITAS_CHAMADAS']) codigos.delete(daBiblioteca);
  assert.ok(codigos.size >= 4, 'achei os códigos que as telas tratam');
  for (const code of codigos) assert.ok(new RegExp(`'${code}'`).test(servidor), `o servidor manda ${code}`);
  for (const t of telas) {
    const texto = semComentario(ler(t));
    const nome = t.slice(front.length + 1);
    assert.doesNotMatch(texto, /localStorage|sessionStorage/, `${nome}: a medida fica no IndexedDB`);
    assert.doesNotMatch(texto, /toISOString\(\)\.slice|toLocale(Date|Time)?String\(/, `${nome}: o dia e a hora são os da loja`);
    assert.doesNotMatch(texto, /type=["{']+password|window\.(prompt|confirm|alert)/, `${nome}: sem campo de senha nem caixa do navegador`);
  }
  // V65: cada caminho de menu escrito nos textos existe com esse nome.
  const menu = ler(join(front, 'components', 'app-shell', 'shell.tsx'));
  const ONDE = {
    'Configurações › Cozinha e alimentos': () => /label: 'Configurações'/.test(menu) && menu.includes("label: 'Cozinha e alimentos'"),
    'Checklist & registros › Cozinha': () => menu.includes("label: 'Checklist & registros'") && /label: 'Cozinha'/.test(ler(join(front, 'app', 'docs', 'page.tsx'))),
    'Configurações › Impressoras e cupons': () => /label: 'Configurações'/.test(menu) && menu.includes("label: 'Impressoras e cupons'"),
    'Tarefas › Manutenção': () => /label: 'Tarefas'[^\n]*\n\s*children: \[[\s\S]*?label: 'Manutenção'/.test(menu),
    'Configurações › Equipamentos': () => /label: 'Configurações'/.test(menu) && menu.includes("label: 'Equipamentos'"),
  };
  const citados = new Set();
  for (const texto of [...telas.map(ler), servidor]) for (const [achado] of semComentario(texto).matchAll(/(Configurações|Checklist & registros|Tarefas|Estoque|Cadastros) › [A-ZÀ-Ú][^."'`<>,;:()&{}|]*/g)) citados.add(achado.trim());
  assert.ok(citados.size >= 1, 'achei os caminhos citados');
  for (const x of citados) {
    const conhecido = Object.keys(ONDE).find((k) => x === k || x.startsWith(`${k} `));
    assert.ok(conhecido, `"${x}" não está nos caminhos que esta conferência conhece`);
    assert.ok(ONDE[conhecido](), `"${conhecido}" existe no menu com esse nome`);
  }

  // ───────────────────────────── as respostas gravadas pela spec do servidor ─────────────────────────────
  // O roteiro de tela usa o que o serviço devolveu de verdade (ERR-1919). Aqui, cada resposta cabe, sem faltar nem sobrar campo, na forma
  // que a tela lê: um objeto escrito por extenso reprova até o campo a mais.
  const respostas = join(aqui, '..', 'roteiros', 'cozinha-respostas.json');
  assert.ok(existsSync(respostas), 'as respostas gravadas pela spec da cozinha');
  const gravadas = JSON.parse(ler(respostas));
  const DO_KDS = '{ id: string; titulo: string; detalhe: string | null; prioridade: string; duracaoSeg: number; som: boolean; tipo: string; kds: string[] | null; fica: boolean; em: string; origem: string | null; ref: string | null }';
  const FORMA_DE = [
    [/^aba/, 'T.AbaDaCozinha'],
    [/^turno/, 'T.TurnoDaCozinha'],
    [/^equipamento/, 'T.EquipamentoAberto'],
    [/^planilha/, 'T.PlanilhaAberta'],
    [/^painel/, 'T.PainelDaMedida'],
    [/^ajustes/, 'T.AjustesNaTela'],
    [/^procurar/, '{ itens: T.Achado[]; temMais: boolean }'],
    [/^(anotada|corrigida)/, 'T.MedidaAnotada'],
    [/^(decidida|esfriou|amostra)/, 'T.Anotado'],
    [/^oleo/, 'T.OleoAnotado'],
    [/^foto/, 'T.LeituraDaFoto'],
    [/^(descartada|tirada)/, '{ id: string; texto: string }'],
    [/^etiquetas/, '{ id: string; etiquetas: number; texto: string }'],
    [/^recusa/, '{ status: number; code: string; message: string; details?: { confirmavel: boolean } }'],
    [/^lojas/, '{ agora: number; lojas: string[] }'],
    [/^avisos/, `${DO_KDS}[]`],
    [/^historico/, `{ horas: number; situacao: string; contagem: Record<'todos' | 'urg' | 'sem' | 'nao', number>; proximo: string | null; avisos: (${DO_KDS} & { ciente: { em: string; por: string | null; kdsId: string | null } | null })[] }`],
  ];
  const nomes = Object.keys(gravadas);
  const linhas = nomes.map((nome) => {
    const forma = FORMA_DE.find(([r]) => r.test(nome))?.[1];
    assert.ok(forma, `a forma da resposta "${nome}"`);
    return `export const _${nome.replace(/\W/g, '_')}: ${forma} = ${JSON.stringify(gravadas[nome])};`;
  });
  const deResposta = errosDeTipo([cabecalho[0], ...linhas].join('\n'));
  assert.deepEqual(deResposta.map((e) => `${nomes[e.linha - 1]}: ${e.texto}`), [], 'as respostas do servidor e as formas da tela');
  for (const [r, forma] of FORMA_DE) assert.ok(nomes.some((n) => r.test(n)), `falta gravar uma resposta de ${forma}`);

  console.log(`check:cozinha ok (${comparadas} contas iguais, ${formas.length} formas, ${CASOS.length} chamadas contra ${rotas.length} rotas, ${nomes.length} respostas, ${codigos.size} recusas, ${citados.size} caminhos de menu)`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
