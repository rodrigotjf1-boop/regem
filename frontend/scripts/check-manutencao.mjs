// Confere a MANUTENÇÃO PREVENTIVA nas telas (`src/lib/manutencao.ts`, `src/lib/api-manutencao.ts`; protótipo `regem-manutencao-preventiva`,
// fase M1): as formas que a tela lê são as que o servidor devolve; cada chamada existe na porta e leva só o que o DTO lê (V100, V158); os
// números e as datas que saem de cada formulário; os códigos de recusa que as telas tratam; os caminhos de menu dos textos (V65); e as
// respostas gravadas pela spec do servidor, que o roteiro de tela usa (ERR-1919).
// Uso: npm run check:manutencao
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const front = join(aqui, '..', 'src');
const back = join(aqui, '..', '..', 'backend', 'src');
const porta = join(back, 'modules', 'manutencao');
const DTOS = [join(porta, 'dto', 'manutencao.dto.ts'), join(back, 'modules', 'cozinha', 'dto', 'cozinha.dto.ts')];
const tmp = mkdtempSync(join(tmpdir(), 'check-manutencao-'));

const ler = (arquivo) => readFileSync(arquivo, 'utf8');
/** Compila um módulo e os que ele importa por caminho relativo, com as pastas iguais às do projeto (`raiz`). */
function preparar(raiz, arquivo, feitos = new Set()) {
  if (feitos.has(arquivo)) return;
  feitos.add(arquivo);
  const js = ts.transpileModule(ler(arquivo), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const destino = join(tmp, relative(raiz, arquivo)).replace(/\.ts$/, '.mjs');
  mkdirSync(dirname(destino), { recursive: true });
  writeFileSync(
    destino,
    js.replace(/(from\s+')(\.[^']+)(')/g, (_t, antes, modulo, depois) => {
      preparar(raiz, `${join(dirname(arquivo), modulo)}.ts`, feitos);
      return `${antes}${modulo}.mjs${depois}`;
    }),
  );
}
const carregar = (destino) => import(pathToFileURL(join(tmp, destino)).href);

/** Os campos de um DTO, com os das classes de que ele herda: `{ campo: obrigatório? }`. */
function camposDoDto(classe) {
  for (const arquivo of DTOS) {
    let campos = null;
    ts.createSourceFile(arquivo, ler(arquivo), ts.ScriptTarget.ES2022, true).forEachChild((n) => {
      if (!ts.isClassDeclaration(n) || n.name?.text !== classe) return;
      const mae = n.heritageClauses?.[0]?.types[0]?.expression.getText();
      campos = mae ? camposDoDto(mae) : {};
      for (const m of n.members) if (ts.isPropertyDeclaration(m)) campos[m.name.getText()] = !m.questionToken;
    });
    if (campos) return campos;
  }
  return assert.fail(`${classe} não está nos DTOs`);
}
const rotasDe = (arquivo) =>
  ler(arquivo)
    .split(/@Controller\('/)
    .slice(1)
    .flatMap((p) => [...p.matchAll(/@(Get|Post|Put|Patch|Delete)\((?:'([^']*)')?\)/g)].map(([, m, c]) => `${m.toUpperCase()} /${p.slice(0, p.indexOf("'"))}${c ? `/${c}` : ''}`));
const ordenada = (l) => [...l].sort();

try {
  // ───────────────────────────── os limites e os números escritos ─────────────────────────────
  // As contas usam a regra do calendário, que recusa com o erro do Nest; para ler os limites, basta que ele exista.
  const nest = join(tmp, 'node_modules', '@nestjs', 'common');
  mkdirSync(nest, { recursive: true });
  writeFileSync(join(nest, 'package.json'), '{ "main": "index.js" }');
  writeFileSync(join(nest, 'index.js'), 'exports.BadRequestException = class extends Error {};');
  preparar(back, join(porta, 'manutencao-contas.ts'));
  preparar(back, join(porta, 'etiqueta-lida.ts'));
  preparar(front, join(front, 'lib', 'manutencao.ts'));
  const contas = await carregar('modules/manutencao/manutencao-contas.mjs');
  const etiqueta = await carregar('modules/manutencao/etiqueta-lida.mjs');
  const m = await carregar('lib/manutencao.mjs');
  assert.deepEqual(m.PRAZO_ATE, contas.PRAZO_MAXIMO, 'até onde vai o prazo');
  assert.deepEqual([m.BTU_MINIMO, m.BTU_MAXIMO], [etiqueta.BTU_MINIMO, etiqueta.BTU_MAXIMO], 'a potência que cabe');
  assert.match(ler(DTOS[0]), new RegExp(`@Max\\(${m.GARANTIA_ATE}, \\{ message: 'garantiaMeses`), 'até onde vai a garantia');
  assert.match(ler(DTOS[0]), /@Max\(100_000_000, \{ message: 'valorCentavos/);
  assert.equal(m.VALOR_ATE * 100, 100_000_000, 'o valor que cabe');

  const lidos = (f, casos) => casos.forEach(([escrito, vale]) => assert.equal(f(escrito), vale, `"${escrito}"`));
  lidos((t) => m.lerLitros(t), [['', undefined], ['50', 50], ['7,5', 7.5], [' 7.25 ', 7.25], ['0', null], ['-1', null], ['1.200', null], ['100000', 100_000], ['100001', null], ['vinte', null]]);
  assert.equal(m.lerLitros('0', true), 0, 'nada guardado é um número');
  lidos((t) => m.lerInteiro(t, m.BTU_MINIMO, m.BTU_MAXIMO), [['12.000', 12_000], ['12000', 12_000], ['999', null], ['12,000', null], ['12.00', null], ['600.000', 600_000], ['600001', null], ['', undefined]]);
  for (const n of [null, 0, 7.5, 7.25, 12_000]) assert.equal(m.lerLitros(m.noCampo(n), true) ?? null, n, `${n} vai ao campo e volta igual`);
  assert.deepEqual(['Caixa de gordura', 'BK 2', 'Ar do salão', ''].map(m.emFrase), ['caixa de gordura', 'BK 2', 'ar do salão', '']);

  // ───────────────────────────── as formas: o que a tela lê é o que o servidor devolve ─────────────────────────────
  /** Compila um texto como se ele morasse na pasta da manutenção do servidor e devolve os erros dele. O pacote de fora fica sem tipo. */
  function errosDeTipo(texto) {
    const NOME = join(porta, '__conferencia__.ts').replace(/\\/g, '/');
    const opcoes = {
      strict: true,
      noEmit: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      experimentalDecorators: true,
      skipLibCheck: true,
      types: [],
      lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
    };
    const host = ts.createCompilerHost(opcoes);
    const { getSourceFile, fileExists } = host;
    host.fileExists = (f) => f === NOME || fileExists(f);
    host.getSourceFile = (f, versao) => (f === NOME ? ts.createSourceFile(f, texto, versao, true) : getSourceFile.call(host, f, versao));
    host.resolveModuleNames = (nomes, de) =>
      nomes.map((n) => {
        const arquivo = n === '@tela' ? join(front, 'lib', 'manutencao.ts') : n.startsWith('.') ? `${join(dirname(de), n)}.ts` : null;
        return arquivo && existsSync(arquivo) ? { resolvedFileName: arquivo.replace(/\\/g, '/'), extension: ts.Extension.Ts, isExternalLibraryImport: false } : undefined;
      });
    const programa = ts.createProgram([NOME], opcoes, host);
    const fonte = programa.getSourceFile(NOME);
    return [...programa.getSyntacticDiagnostics(fonte), ...programa.getSemanticDiagnostics(fonte)].map((d) => ({
      linha: fonte.getLineAndCharacterOfPosition(d.start ?? 0).line,
      texto: ts.flattenDiagnosticMessageText(d.messageText, ' '),
    }));
  }
  const cabecalho = [
    "import type * as Tela from './manutencao-tela'; import type * as Contas from './manutencao-contas'; import type * as Prazos from './prazos-sugeridos'; import type * as Dados from './manutencao-dados'; import type * as T from '@tela';",
    "import type { Gravado } from './manutencao.comum'; import type { ManutencaoAjustesService as Ajustes } from './manutencao-ajustes.service'; import type { ManutencaoEtiquetaService as Etiqueta } from './manutencao-etiqueta.service';",
    'type Qualquer<A> = 0 extends 1 & A ? true : false; type Dado<F> = F extends (...a: never[]) => Promise<infer R> ? R : never;',
    'type Igual<A, B> = Qualquer<A> extends true ? "solto" : Qualquer<B> extends true ? "solto" : [A] extends [B] ? ([B] extends [A] ? true : "falta campo na tela, ou sobra no servidor") : "falta campo no servidor, ou sobra na tela";',
  ];
  const formas = [
    ...['LinhaDaFicha', 'AparelhoNaLista', 'ServicoNaLista', 'ItemQuePede', 'TelaDaAgenda', 'TelaDoTurno', 'TelaDoServico', 'TelaDasOpcoes', 'TelaDosAparelhos', 'TelaDoAparelho'].map((n) => [n, `Tela.${n}`, `T.${n}`]),
    ...['SituacaoDoServico', 'SituacaoDoAparelho', 'OrigemDoPrazo', 'UnidadeDoPrazo'].map((n) => [n, `Contas.${n}`, `T.${n}`]),
    ['TipoDeAparelho', 'Prazos.TipoDeAparelho', 'T.TipoDeAparelho'],
    ['PrazoCurto', 'Dados.PrazoCurto', 'T.PrazoCurto'],
    ['Gravado', 'Gravado', 'T.Gravado'],
    ['AjustesNaTela', "Dado<Ajustes['ler']>", 'T.AjustesNaTela'],
    ['as tarefas achadas', "Dado<Ajustes['procurar']>", '{ itens: T.TarefaAchada[]; temMais: boolean }'],
    ['LeituraDaEtiqueta', "Dado<Etiqueta['ler']>", 'T.LeituraDaEtiqueta'],
  ];
  const deForma = errosDeTipo([...cabecalho, ...formas.map(([, a, b], i) => `export const forma${i}: Igual<${a}, ${b}> = true;`)].join('\n'));
  assert.deepEqual(deForma.map((e) => `${formas[e.linha - cabecalho.length]?.[0] ?? 'cabeçalho'}: ${e.texto}`), [], 'as formas da tela e as do servidor');
  // A conferência reprova mesmo: um campo que não existe aparece.
  assert.equal(errosDeTipo([...cabecalho, 'export const x: Igual<Tela.TelaDaAgenda, T.TelaDaAgenda & { inventado: 1 }> = true;'].join('\n')).length, 1);

  // ───────────────────────────── cada chamada do cliente, contra a rota e o DTO dela ─────────────────────────────
  writeFileSync(
    join(tmp, 'lib', 'api.mjs'),
    `export class ApiError extends Error { constructor(e) { super(e.message); Object.assign(this, e); } }
export const MSG_MUITAS_CHAMADAS = 'muitas'; export const apiBase = () => 'https://api.exemplo.invalid/api/v1'; export const clearToken = () => {};
export const getJwt = () => null; export const getToken = () => 'cookie'; export const getUnidadeAtual = () => 'loja-do-seletor'; export const getUnidadeFixa = () => null;`,
  );
  // O `api.ts` de verdade não entra: a tela inteira viria junto.
  preparar(front, join(front, 'lib', 'api-manutencao.ts'), new Set([join(front, 'lib', 'api.ts')]));
  globalThis.window = { location: { pathname: '/manutencao', search: '', href: 'https://app.exemplo.invalid/manutencao' }, addEventListener() {}, removeEventListener() {} };
  const { apiManutencao: api } = await carregar('lib/api-manutencao.mjs');
  const { abrirConserto } = await carregar('lib/api-cozinha.mjs');
  const chamadas = [];
  globalThis.fetch = async (url, o = {}) => {
    const u = new URL(url);
    chamadas.push({
      metodo: o.method ?? 'GET',
      caminho: u.pathname.replace('/api/v1', ''),
      consulta: [...u.searchParams.keys()],
      corpo: o.body instanceof FormData ? [...o.body.keys()] : o.body ? JSON.parse(o.body) : undefined,
      cabecalhos: o.headers ?? {},
    });
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({}) };
  };
  // A que o servidor da loja chama na nuvem não é da tela.
  const rotas = rotasDe(join(porta, 'manutencao.controller.ts')).filter((r) => r !== 'POST /manutencao/aparelhos/etiqueta/da-loja');
  assert.equal(new Set(rotas).size, rotas.length, 'nenhuma rota repetida');

  const V = '1-1';
  const regra = { origem: 'cidade', prazoN: 12, prazoUnidade: 'mes', nome: 'Regra da cidade', texto: '', url: null, nota: null };
  const referencia = { ...regra, origem: 'referencia', prazoN: 6, nome: 'Referência' };
  const duto = { chave: 'duto', que: 'Limpeza do duto', nome: 'Coifa e duto', escreve: false, empresa: true, folga: 20, quandoEncher: false, dica: null, prazos: [regra, referencia], semRegra: null };
  const oleo = { ...duto, chave: 'oleo', nome: 'Óleo usado', folga: 7, quandoEncher: true, prazos: [] };
  const outro = { ...duto, chave: 'outro', nome: '', escreve: true, empresa: false, prazos: [] };
  const gravado = { lojaId: 'l1', chave: 'duto', aparelhoId: null, nome: 'Coifa e duto', que: 'Limpeza do duto', origem: 'cidade', prazoN: 12, prazoUnidade: 'mes', empresa: true, empresaNome: null, folga: 20, ultimaEm: '2027-01-10', quandoEncher: false, cabe: null, tem: null, porDia: null, papelId: null, papeis: [] };
  const recipiente = { ...gravado, chave: 'oleo', nome: 'Óleo usado', origem: null, prazoN: null, prazoUnidade: null, folga: 7, quandoEncher: true, cabe: 50, tem: 12.5, porDia: null };
  const doToldo = { ...gravado, chave: 'outro', nome: 'Toldo', que: 'Lavagem', origem: 'loja', prazoN: 2, empresa: false, folga: null };
  const doDuto = m.doServico(gravado, duto);
  const novoDuto = { ...m.comOServico(m.SERVICO_EM_BRANCO, duto), prazo: 'cidade' };
  const ficha = { nome: 'Geladeira 2', tipo: 'frio', marcaModelo: 'Marca X 500', serie: 'A123', compradoEm: '2026-05-10', garantiaMeses: 12, btu: null, etiquetaRef: null, tipoFixo: null, entraNasMedidas: null, tipos: [] };
  const doFrio = m.daFicha(ficha);
  const doAr = { ...m.FICHA_EM_BRANCO, nome: ' Ar do salão ', tipo: 'ar', marcaModelo: 'Marca Y', serie: 'S1', compradoEm: '2026-01-05', garantiaMeses: '24', btu: '30.000', etiquetaRef: 'https://exemplo.invalid/e.jpg' };
  const ajustes = { versao: '0', lembrar: false, folgaEquipe: 3, prazoCurto: 'propor', gerenteVeValor: false, tarefas: [] };
  const outros = { versao: '0', lembrar: true, folgaEquipe: 7, prazoCurto: 'avisar', gerenteVeValor: true, tarefas: ['Limpar o filtro'] };
  const feito = { id: 'r1', versao: V, dia: '2027-01-19', quemFez: '', reais: '', fotoRef: null, nota: '' };
  const foto = () => new File(['x'], 'foto.jpg', { type: 'image/jpeg' });
  /** [a chamada, a rota, o DTO, quais campos opcionais vão] */
  const CASOS = [
    [() => api.agenda(), 'GET /manutencao/agenda', null, []],
    [() => api.turno(), 'GET /manutencao/agenda/turno', null, []],
    [() => api.opcoes(), 'GET /manutencao/agenda/opcoes', 'LojaDto', []],
    [() => api.opcoes('l1'), 'GET /manutencao/agenda/opcoes', 'LojaDto', ['lojaId']],
    [() => api.servico('s1'), 'GET /manutencao/agenda/:id', null, []],
    [() => api.incluirServico(m.corpoDoServicoNovo('s1', 'l1', novoDuto, duto, 90)), 'POST /manutencao/agenda', 'ServicoNovoDto', ['lojaId', 'nome', 'origem', 'prazoN', 'prazoUnidade', 'folga']],
    [() => api.incluirServico(m.corpoDoServicoNovo('s1', 'l1', { ...novoDuto, aparelhoId: 'a1', prazo: 'nao_sei', empresa: false }, duto, 90)), 'POST /manutencao/agenda', 'ServicoNovoDto', ['lojaId', 'aparelhoId']],
    [
      () => api.incluirServico(m.corpoDoServicoNovo('s1', 'l1', { ...m.comOServico(m.SERVICO_EM_BRANCO, oleo), empresaNome: 'Coleta', cabe: '50', tem: '0', porDia: '3,5', ultimaEm: '2027-01-02' }, oleo, 90)),
      'POST /manutencao/agenda',
      'ServicoNovoDto',
      ['lojaId', 'nome', 'empresaNome', 'folga', 'ultimaEm', 'cabe', 'tem', 'porDia'],
    ],
    [() => api.incluirServico(m.corpoDoServicoNovo('s1', 'l1', { ...m.comOServico(m.SERVICO_EM_BRANCO, outro), nome: 'Toldo', que: 'Lavagem', prazo: 'loja', prazoN: '2' }, outro, 90)), 'POST /manutencao/agenda', 'ServicoNovoDto', ['lojaId', 'nome', 'que', 'origem', 'prazoN', 'prazoUnidade']],
    [() => api.mudarServico('s1', m.corpoDoServicoMudado(V, gravado, { ...doDuto, prazo: 'loja', prazoN: '9', folga: '30', empresaNome: 'Dutos', ultimaEm: '', papelId: 'p1', nome: 'Coifa' }, duto, 90)), 'PUT /manutencao/agenda/:id', 'ServicoMudadoDto', ['nome', 'origem', 'prazoN', 'prazoUnidade', 'folga', 'empresaNome', 'ultimaEm', 'papelId']],
    [() => api.mudarServico('s1', m.corpoDoServicoMudado(V, gravado, { ...doDuto, prazo: 'nao_sei', empresa: false }, duto, 90)), 'PUT /manutencao/agenda/:id', 'ServicoMudadoDto', ['origem', 'empresa']],
    [() => api.mudarServico('s1', m.corpoDoServicoMudado(V, recipiente, { ...m.doServico(recipiente, oleo), cabe: '100', tem: '', porDia: '4' }, oleo, 90)), 'PUT /manutencao/agenda/:id', 'ServicoMudadoDto', ['cabe', 'tem', 'porDia']],
    [() => api.mudarServico('s1', m.corpoDoServicoMudado(V, doToldo, { ...m.doServico(doToldo, outro), que: 'Lavagem e costura' }, outro, 90)), 'PUT /manutencao/agenda/:id', 'ServicoMudadoDto', ['que']],
    [() => api.mudarServico('s1', m.corpoDaProposta(V, { prazoN: 60, prazoUnidade: 'dia' })), 'PUT /manutencao/agenda/:id', 'ServicoMudadoDto', ['origem', 'prazoN', 'prazoUnidade']],
    [() => api.mudarServico('s1', { versao: V, emUso: false }), 'PUT /manutencao/agenda/:id', 'ServicoMudadoDto', ['emUso']],
    [() => api.mudarServico('s1', { versao: V, tem: 10 }), 'PUT /manutencao/agenda/:id', 'ServicoMudadoDto', ['tem']],
    [() => api.feito('s1', m.corpoDoFeito(feito)), 'POST /manutencao/agenda/:id/feito', 'FeitoDto', []],
    [() => api.feito('s1', m.corpoDoFeito({ ...feito, quemFez: ' Dutos ', reais: '450.00', fotoRef: 'https://exemplo.invalid/f.jpg', nota: 'Trocou a tela' })), 'POST /manutencao/agenda/:id/feito', 'FeitoDto', ['quemFez', 'valorCentavos', 'fotoRef', 'nota']],
    [() => api.falha('s1', { id: 'r1', versao: V, dia: '2027-01-19' }), 'POST /manutencao/agenda/:id/falha', 'FalhaDto', []],
    [() => api.falha('s1', { id: 'r1', versao: V, dia: '2027-01-19', nota: 'Entupiu' }), 'POST /manutencao/agenda/:id/falha', 'FalhaDto', ['nota']],
    [() => api.desfazer('s1', { id: 'r2', versao: V, registroId: 'r1', motivo: 'Dia errado' }), 'POST /manutencao/agenda/:id/desfazer', 'DesfazerDto', []],
    [() => api.aparelhos(), 'GET /manutencao/aparelhos', null, []],
    [() => api.aparelho('a1'), 'GET /manutencao/aparelhos/:id', null, []],
    [() => api.incluirAparelho(m.corpoDoAparelhoNovo('a1', 'l1', { ...m.FICHA_EM_BRANCO, nome: 'Freezer', tipo: 'gelo' }, false)), 'POST /manutencao/aparelhos', 'AparelhoNovoDto', ['lojaId']],
    [() => api.incluirAparelho(m.corpoDoAparelhoNovo('a1', 'l1', doAr, true)), 'POST /manutencao/aparelhos', 'AparelhoNovoDto', ['lojaId', 'marcaModelo', 'serie', 'compradoEm', 'garantiaMeses', 'btu', 'etiquetaRef']],
    [() => api.mudarAparelho('a1', m.corpoDoAparelhoMudado(V, ficha, { ...doAr, garantiaMeses: '' }, true)), 'PUT /manutencao/aparelhos/:id', 'AparelhoMudadoDto', ['nome', 'tipo', 'marcaModelo', 'serie', 'compradoEm', 'garantiaMeses', 'btu', 'etiquetaRef']],
    [() => api.mudarAparelho('a1', { versao: V, emUso: false }), 'PUT /manutencao/aparelhos/:id', 'AparelhoMudadoDto', ['emUso']],
    [() => api.parada('a1', { id: 'p1', versao: V, tipo: 'parou', dia: '2027-01-19' }), 'POST /manutencao/aparelhos/:id/parada', 'ParadaDto', []],
    [() => api.parada('a1', { id: 'p1', versao: V, tipo: 'voltou', dia: '2027-01-19', nota: 'Trocou o motor' }), 'POST /manutencao/aparelhos/:id/parada', 'ParadaDto', ['nota']],
    [() => api.mudarDeLoja('a1', { id: 'a2', versao: V, lojaId: 'l2' }), 'POST /manutencao/aparelhos/:id/loja', 'MudarDeLojaDto', []],
    [() => api.mudarDeLoja('a1', { id: 'a2', versao: V, lojaId: 'l2', nome: 'Freezer da Norte' }), 'POST /manutencao/aparelhos/:id/loja', 'MudarDeLojaDto', ['nome']],
    [() => api.lerEtiqueta(foto()), 'POST /manutencao/aparelhos/etiqueta', 'foto', []],
    [() => api.ajustes(), 'GET /manutencao/ajustes', 'LojaDto', []],
    [() => api.ajustes('l1'), 'GET /manutencao/ajustes', 'LojaDto', ['lojaId']],
    [() => api.procurar({}), 'GET /manutencao/ajustes/procurar', 'ProcurarTarefaDto', []],
    [() => api.procurar({ lojaId: 'l1', busca: 'filtro' }), 'GET /manutencao/ajustes/procurar', 'ProcurarTarefaDto', ['lojaId', 'busca']],
    [() => api.mudarAjustes(m.corpoDosAjustes('l1', ajustes, { ...ajustes, lembrar: true })), 'PUT /manutencao/ajustes', 'AjustesDaManutencaoDto', ['lojaId', 'lembrar']],
    [() => api.mudarAjustes(m.corpoDosAjustes('l1', ajustes, outros)), 'PUT /manutencao/ajustes', 'AjustesDaManutencaoDto', ['lojaId', 'lembrar', 'folgaEquipe', 'prazoCurto', 'gerenteVeValor', 'tarefas']],
  ];
  const caminhoDe = (rota) => new RegExp(`^${rota.replace(/^\w+ /, '').replace(/:\w+/g, '[^/?]+')}$`);
  for (const [chamar, rota, classe, opcionais] of CASOS) {
    chamadas.length = 0;
    await chamar();
    assert.equal(chamadas.length, 1, `${rota}: uma chamada`);
    const [{ metodo, caminho, consulta, corpo, cabecalhos }] = chamadas;
    assert.ok(rotas.includes(rota), `${rota} existe na porta`);
    assert.equal(metodo, rota.split(' ')[0], `${rota}: o método`);
    assert.match(caminho, caminhoDe(rota), `${rota}: o caminho`);
    assert.ok('X-Unidade-Id' in cabecalhos, `${rota}: a loja do seletor`);
    if (classe === 'foto') {
      assert.deepEqual([corpo, consulta], [['file'], []], 'a foto vai sozinha');
      continue;
    }
    const mandados = metodo === 'GET' ? consulta : Object.keys(corpo ?? {});
    const campos = classe ? camposDoDto(classe) : {};
    assert.deepEqual(ordenada(mandados), ordenada([...Object.keys(campos).filter((k) => campos[k]), ...opcionais]), `${rota}: os campos que vão e os de ${classe}`);
    for (const k of opcionais) assert.equal(campos[k], false, `${classe}.${k} é opcional`);
  }
  assert.deepEqual(ordenada(new Set(CASOS.map(([, rota]) => rota))), ordenada(rotas), 'as rotas da porta e as desta tabela');
  assert.deepEqual(Object.keys(api).filter((nome) => nome !== 'subirFoto' && !CASOS.some(([chamar]) => String(chamar).includes(`api.${nome}(`))), [], 'as chamadas do cliente que ninguém conferiu');
  assert.deepEqual(ordenada(Object.keys(camposDoDto('AjustesDaManutencaoDto'))), ordenada(['lojaId', ...Object.keys(ajustes)]), 'os ajustes da tela e os do DTO');
  // Todo campo de cada DTO tem quem o mande.
  for (const classe of new Set(CASOS.map(([, , c]) => c).filter((c) => c && c !== 'foto')))
    for (const k of Object.keys(camposDoDto(classe)).filter((k) => !camposDoDto(classe)[k])) assert.ok(CASOS.some(([, , c, o]) => c === classe && o.includes(k)), `ninguém manda ${classe}.${k}`);

  // A foto do "já foi feito" vai pelo envio de mídia de sempre; o conserto, pela porta dos pedidos, na loja do aparelho.
  chamadas.length = 0;
  await api.subirFoto(foto());
  await abrirConserto('l1', { id: 'p1', titulo: 'Geladeira 2: não gela', descricao: '', equipamentoRef: 'Geladeira 2', aparelhoId: 'a1', prioridade: 'alta' });
  assert.deepEqual(chamadas.map((c) => `${c.metodo} ${c.caminho}`), ['POST /midia/upload', 'POST /manutencao']);
  assert.ok(rotasDe(join(back, 'modules', 'midia', 'midia.controller.ts')).includes('POST /midia/upload'));
  assert.equal(chamadas[1].cabecalhos['X-Unidade-Id'], 'l1');
  for (const k of Object.keys(chamadas[1].corpo)) assert.ok(ler(join(back, 'modules', 'pedido-manutencao', 'pedido-manutencao.service.ts')).includes(`dto.${k}`), `o pedido lê ${k}`);

  // ───────────────────────────── o que sai de cada formulário ─────────────────────────────
  assert.deepEqual(m.corpoDoFeito({ ...feito, reais: '19.99' }).valorCentavos, 1999, 'centavos inteiros');
  assert.deepEqual(m.corpoDoFeito({ ...feito, reais: '1000000.00' }).valorCentavos, 100_000_000);
  assert.deepEqual([m.notaCurta(' a '), m.notaCurta(''), m.notaCurta('ok')], [true, false, false]);
  // Abrir e guardar sem mexer não manda nada, com qualquer origem do prazo; a regra que mudou de número continua sendo a gravada.
  for (const e of [gravado, recipiente, { ...gravado, origem: 'loja', prazoN: 45, prazoUnidade: 'dia' }, { ...gravado, origem: null, prazoN: null, prazoUnidade: null }, { ...gravado, prazoN: 3 }, { ...gravado, empresa: false, folga: null }]) {
    const s = e.quandoEncher ? oleo : duto;
    assert.equal(m.corpoDoServicoMudado(V, e, m.doServico(e, s), s, 90), null, `${e.origem} ${e.prazoN}`);
  }
  assert.equal(m.doServico({ ...gravado, prazoN: 3 }, duto).prazo, 'como_esta');
  assert.deepEqual(m.corpoDoServicoMudado(V, gravado, { ...doDuto, prazo: 'nao_sei' }, duto, 90), { versao: V, origem: null }, 'tirar o prazo é nulo, e vai');
  assert.deepEqual(m.corpoDoServicoMudado(V, { ...gravado, empresaNome: 'Dutos' }, { ...m.doServico({ ...gravado, empresaNome: 'Dutos' }, duto), empresa: false }, duto, 90), { versao: V, empresa: false }, 'o nome da empresa sai com ela, sem o campo');
  assert.deepEqual(m.corpoDoServicoMudado(V, { ...gravado, empresa: false, folga: null }, { ...doDuto, empresa: true }, duto, 90), { versao: V, empresa: true, folga: 20 });
  // Trocar de serviço não leva o prazo nem os litros do anterior.
  const trocado = m.comOServico({ ...m.doServico(recipiente, oleo), aparelhoId: 'a1' }, duto);
  assert.deepEqual([trocado.prazo, trocado.cabe, trocado.nome, trocado.aparelhoId, trocado.ultimaEm], ['', '', '', 'a1', '2027-01-10']);
  // O que falta, dito antes de mandar.
  const falta = (c, s, deAparelho = false) => m.faltaNoServico(c, s, { deAparelho, folgaMaxima: 90 });
  assert.equal(falta(novoDuto, duto), null);
  assert.match(falta(novoDuto, null), /serviço/);
  assert.match(falta({ ...novoDuto, nome: 'a' }, duto), /cuidado/);
  assert.equal(falta({ ...novoDuto, nome: '' }, duto, true), null, 'o nome é o do aparelho');
  assert.match(falta({ ...novoDuto, prazo: '' }, duto), /quanto tempo/, 'nenhum prazo vem escolhido');
  assert.match(falta({ ...novoDuto, prazo: 'loja', prazoN: '1096', prazoUnidade: 'dia' }, duto), /1\.095 dias/);
  assert.equal(falta({ ...novoDuto, prazo: 'loja', prazoN: '1095', prazoUnidade: 'dia' }, duto), null);
  assert.match(falta({ ...novoDuto, folga: '91' }, duto), /de 1 a 90/);
  assert.match(falta({ ...m.doServico(recipiente, oleo), tem: '60' }, oleo), /mais do que cabe/);
  assert.match(falta({ ...m.doServico(recipiente, oleo), cabe: '1.200' }, oleo), /só com o número/);
  assert.match(falta({ ...m.SERVICO_EM_BRANCO, nome: 'Toldo', prazo: 'nao_sei' }, outro), /qual é o serviço/);

  // A ficha: nada mudou, nada vai; a foto lida não troca o que a pessoa escreveu; e a potência é só do ar.
  assert.equal(m.corpoDoAparelhoMudado(V, ficha, doFrio, false), null);
  assert.deepEqual(m.corpoDoAparelhoMudado(V, ficha, { ...doFrio, serie: ' ', garantiaMeses: '0' }, false), { versao: V, serie: null, garantiaMeses: 0 }, 'sem garantia é zero, e não em branco');
  assert.deepEqual(m.corpoDoAparelhoMudado(V, { ...ficha, tipo: 'ar', btu: 30_000 }, doFrio, false), { versao: V, tipo: 'frio' }, 'a potência sai com o tipo');
  const lida = { etiquetaRef: 'https://exemplo.invalid/e.jpg', marcaModelo: 'Marca Z', serie: 'Z9', btu: 9_000, motivo: 'lida', texto: '' };
  assert.deepEqual(m.comALeitura({ ...m.FICHA_EM_BRANCO, serie: 'A123' }, lida), { ...m.FICHA_EM_BRANCO, serie: 'A123', marcaModelo: 'Marca Z', btu: '9000', etiquetaRef: lida.etiquetaRef });
  assert.deepEqual(m.comALeitura(m.FICHA_EM_BRANCO, { ...lida, marcaModelo: null, serie: null, btu: null }), { ...m.FICHA_EM_BRANCO, etiquetaRef: lida.etiquetaRef });
  assert.equal(m.faltaNaFicha(doAr, true), null);
  assert.match(m.faltaNaFicha({ ...doAr, nome: 'a' }, true), /nome/);
  assert.match(m.faltaNaFicha({ ...doAr, tipo: '' }, true), /tipo/);
  assert.match(m.faltaNaFicha({ ...doAr, garantiaMeses: '121' }, true), /120 meses/);
  assert.match(m.faltaNaFicha({ ...doAr, btu: '12' }, true), /BTU/);
  assert.equal(m.faltaNaFicha({ ...doAr, btu: '12' }, false), null, 'a potência escondida não trava');

  // Os ajustes vão e voltam dos controles sem mudar, e só o que mudou vai.
  assert.deepEqual(ordenada(Object.keys(m.nosCampos(ajustes))), ordenada(Object.keys(ajustes).filter((k) => k !== 'versao')), 'todo ajuste tem o seu controle');
  for (const a of [ajustes, outros]) assert.deepEqual(m.dosCampos(a.versao, m.nosCampos(a)), a);
  assert.equal(m.corpoDosAjustes('l1', ajustes, m.dosCampos('0', m.nosCampos(ajustes))), null, 'nada mudou, nada vai');

  // ───────────────────────────── os arquivos das telas ─────────────────────────────
  const daPasta = (...p) => readdirSync(join(front, ...p)).map((a) => join(front, ...p, a));
  const telas = [
    join(front, 'lib', 'manutencao.ts'),
    join(front, 'lib', 'api-manutencao.ts'),
    ...daPasta('components', 'manutencao'),
    join(front, 'components', 'tarefa', 'manutencao-do-turno.tsx'),
    join(front, 'app', 'config', 'manutencao', 'page.tsx'),
  ];
  const semComentario = (texto) => texto.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const servidor = [...readdirSync(porta).filter((a) => a.endsWith('.ts') && !a.includes('spec')).map((a) => ler(join(porta, a))), ler(join(back, 'modules', 'cozinha', 'cozinha.comum.ts'))].map(semComentario).join('\n');
  const codigos = new Set(telas.flatMap((t) => [...semComentario(ler(t)).matchAll(/'([A-Z]{2,}(?:_[A-Z]+)+)'/g)].map((x) => x[1])));
  assert.ok(codigos.size >= 10, 'achei os códigos que as telas tratam');
  for (const code of codigos) assert.ok(servidor.includes(`'${code}'`), `o servidor manda ${code}`);
  for (const t of telas) {
    const texto = semComentario(ler(t));
    const nome = relative(front, t);
    assert.doesNotMatch(texto, /localStorage|sessionStorage/, `${nome}: nada guardado no aparelho`);
    assert.doesNotMatch(texto, /new Date\(|toISOString|toLocale(Date|Time)?String\(/, `${nome}: o dia é o da loja, e vem do servidor`);
    assert.doesNotMatch(texto, /type=["{']+password|window\.(prompt|confirm|alert)/, `${nome}: sem campo de senha nem caixa do navegador`);
  }
  // V65: cada caminho de menu escrito nos textos existe com esse nome.
  const menu = ler(join(front, 'components', 'app-shell', 'shell.tsx'));
  const noMenu = (grupo, item) => () => new RegExp(`label: '${grupo}'[^\\n]*\\n\\s*children: \\[[\\s\\S]*?label: '${item}'`).test(menu);
  const ONDE = {
    'Tarefas › Manutenção': noMenu('Tarefas', 'Manutenção'),
    'Configurações › Manutenção': noMenu('Configurações', 'Manutenção'),
    'Configurações › Cozinha e alimentos': noMenu('Configurações', 'Cozinha e alimentos'),
    'Configurações › Loja': noMenu('Configurações', 'Loja'),
    'Financeiro › Configuração': noMenu('Financeiro', 'Configuração'),
  };
  const citados = new Set();
  for (const texto of [...telas.map((t) => semComentario(ler(t))), servidor]) for (const [x] of texto.matchAll(/(Configurações|Tarefas|Estoque|Cadastros|Financeiro|Checklist & registros) › [A-ZÀ-Ú][^."'`<>,;:()&{}|]*/g)) citados.add(x.trim());
  assert.ok(citados.size >= 2, 'achei os caminhos citados');
  for (const x of citados) {
    const conhecido = Object.keys(ONDE).find((k) => x === k || x.startsWith(`${k} `));
    assert.ok(conhecido, `"${x}" não está nos caminhos que esta conferência conhece`);
    assert.ok(ONDE[conhecido](), `"${conhecido}" existe no menu com esse nome`);
  }

  // ───────────────────────────── as respostas gravadas pela spec do servidor ─────────────────────────────
  // O roteiro de tela usa o que o serviço devolveu de verdade. Aqui, cada resposta cabe na forma que a tela lê, sem faltar nem sobrar campo.
  const gravadas = JSON.parse(ler(join(aqui, '..', 'roteiros', 'manutencao-respostas.json')));
  const FORMA_DE = [
    [/^agenda/, 'T.TelaDaAgenda'],
    [/^turno/, 'T.TelaDoTurno'],
    [/^opcoes/, 'T.TelaDasOpcoes'],
    [/^servico/, 'T.TelaDoServico'],
    [/^aparelhos/, 'T.TelaDosAparelhos'],
    [/^aparelho(?!s)/, 'T.TelaDoAparelho'],
    [/^ajustes/, 'T.AjustesNaTela'],
    [/^procurar/, '{ itens: T.TarefaAchada[]; temMais: boolean }'],
    [/^etiqueta/, 'T.LeituraDaEtiqueta'],
    [/^gravado/, 'T.Gravado'],
    // Os pedidos são os de sempre (`pedido-manutencao`); aqui interessa que o aparelho venha com eles.
    [/^pedidos/, '{ id: string; titulo: string; descricao: string | null; aparelhoId: string | null; prioridade: string; status: string; createdAt: string; [outro: string]: unknown }[]'],
    [/^pedido(?!s)/, '{ id: string; aparelhoId: string | null; [outro: string]: unknown }'],
    [/^recusa/, '{ status: number; code: string; message: string }'],
  ];
  const nomes = Object.keys(gravadas);
  const linhas = nomes.map((nome, i) => {
    const forma = FORMA_DE.find(([r]) => r.test(nome))?.[1];
    assert.ok(forma, `a forma da resposta "${nome}"`);
    return `export const resposta${i}: ${forma} = ${JSON.stringify(gravadas[nome])};`;
  });
  const deResposta = errosDeTipo([cabecalho[0], ...linhas].join('\n'));
  assert.deepEqual(deResposta.map((e) => `${nomes[e.linha - 1]}: ${e.texto}`), [], 'as respostas do servidor e as formas da tela');
  for (const [r, forma] of FORMA_DE) assert.ok(nomes.some((n) => r.test(n)), `falta gravar uma resposta de ${forma}`);

  console.log(`check:manutencao ok (${formas.length} formas, ${CASOS.length} chamadas contra ${rotas.length} rotas, ${nomes.length} respostas, ${codigos.size} recusas, ${citados.size} caminhos de menu)`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
