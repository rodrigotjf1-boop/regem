// Confere a MANUTENÇÃO QUE É SÓ DA NUVEM nas telas (`src/lib/manutencao-nuvem.ts`, `src/lib/api-manutencao-nuvem.ts`; protótipo
// `regem-manutencao-preventiva`, fases M2 e M3): as formas que a tela lê são as que o servidor devolve; cada chamada existe na porta e leva só o
// que o DTO lê (V100, V158); os corpos que saem de cada formulário; os códigos de recusa que as telas tratam; os caminhos de menu dos textos
// (V65); e as respostas gravadas pela spec do servidor, que o roteiro de tela usa (ERR-1919).
// Uso: npm run check:manutencao-nuvem
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const front = join(aqui, '..', 'src');
const back = join(aqui, '..', '..', 'backend', 'src');
const porta = join(back, 'modules', 'manutencao-nuvem');
const DTOS = [
  join(porta, 'dto', 'manutencao-nuvem.dto.ts'),
  join(back, 'modules', 'manutencao', 'dto', 'manutencao.dto.ts'),
  join(back, 'modules', 'cozinha', 'dto', 'cozinha.dto.ts'),
  join(back, 'modules', 'compras-prontas', 'dto', 'envio.dto.ts'),
];
const tmp = mkdtempSync(join(tmpdir(), 'check-manutencao-nuvem-'));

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
const rotasDe = (arquivo) => {
  const texto = ler(arquivo);
  const [, base] = /@Controller\('([^']+)'\)/.exec(texto);
  return [...texto.matchAll(/@(Get|Post|Put|Patch|Delete)\((?:'([^']*)')?\)/g)].map(([, m, c]) => `${m.toUpperCase()} /${base}${c ? `/${c}` : ''}`);
};
const ordenada = (l) => [...l].sort();

try {
  preparar(front, join(front, 'lib', 'manutencao-nuvem.ts'));
  const m = await carregar('lib/manutencao-nuvem.mjs');

  // ───────────────────────────── as formas: o que a tela lê é o que o servidor devolve ─────────────────────────────
  /** Compila um texto como se ele morasse na pasta do servidor e devolve os erros dele. O pacote de fora fica sem tipo. */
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
    const DO_FRONT = { '@tela': 'manutencao-nuvem.ts', '@agenda': 'manutencao.ts', '@envio': 'envio-ao-fornecedor.ts' };
    host.resolveModuleNames = (nomes, de) =>
      nomes.map((n) => {
        const arquivo = DO_FRONT[n] ? join(front, 'lib', DO_FRONT[n]) : n.startsWith('.') ? `${join(dirname(de), n)}.ts` : null;
        return arquivo && existsSync(arquivo) ? { resolvedFileName: arquivo.replace(/\\/g, '/'), extension: ts.Extension.Ts, isExternalLibraryImport: false } : undefined;
      });
    const programa = ts.createProgram([NOME], opcoes, host);
    const fonte = programa.getSourceFile(NOME);
    return [...programa.getSyntacticDiagnostics(fonte), ...programa.getSemanticDiagnostics(fonte)].map((d) => ({
      linha: fonte.getLineAndCharacterOfPosition(d.start ?? 0).line,
      texto: ts.flattenDiagnosticMessageText(d.messageText, ' '),
    }));
  }
  const DA_TELA = "import type * as T from '@tela'; import type * as Envio from '@envio';";
  const cabecalho = [
    DA_TELA,
    "import type * as Consertos from './consertos/consertos.tela'; import type * as Conta from './consertos/conta-da-troca'; import type * as Orcamentos from './orcamentos/orcamentos.tela'; import type * as Luz from './luz/luz.tela'; import type * as Caso from './luz/caso.tela';",
    "import type * as Passos from './luz/casos.leitura'; import type * as Prazos from './luz/prazos-da-distribuidora'; import type * as Prontos from './luz/textos-prontos'; import type { PedeNaTela } from './pede/pede.regras';",
    "import type { OrcamentosService as DosOrcamentos } from './orcamentos/orcamentos.service'; import type { OrcamentosEnvioService as DoEnvio } from './orcamentos/orcamentos-envio.service'; import type { AjustesDaNuvemService as Ajustes } from './ajustes/ajustes-da-nuvem.service';",
    'type Qualquer<A> = 0 extends 1 & A ? true : false; type Dado<F> = F extends (...a: never[]) => Promise<infer R> ? R : never;',
    'type Igual<A, B> = Qualquer<A> extends true ? "solto" : Qualquer<B> extends true ? "solto" : [A] extends [B] ? ([B] extends [A] ? true : "falta campo na tela, ou sobra no servidor") : "falta campo no servidor, ou sobra na tela";',
  ];
  const formas = [
    ['PedeNaTela', 'PedeNaTela', 'T.PedeNaTela'],
    ...['AparelhoNaNuvem', 'TelaDosConsertos', 'ConsertoNaTela', 'TelaDoConserto'].map((n) => [n, `Consertos.${n}`, `T.${n}`]),
    ['SituacaoNaNuvem', 'Conta.SituacaoNaNuvem', 'T.SituacaoNaNuvem'],
    ...['SituacaoDaEmpresa', 'EmpresaNaTela', 'TelaDoOrcamento'].map((n) => [n, `Orcamentos.${n}`, `T.${n}`]),
    ['OrcamentoDoServico', "Dado<DosOrcamentos['doServico']>", 'T.OrcamentoDoServico'],
    ['TelaDoOrcamentoNovo', "Dado<DosOrcamentos['novo']>", 'T.TelaDoOrcamentoNovo'],
    ['EmpresasAchadas', "Dado<DosOrcamentos['empresas']>", 'T.EmpresasAchadas'],
    ['PreviaDoOrcamento', "Dado<DoEnvio['previa']>", 'T.PreviaDoOrcamento'],
    ['Mandado', "Dado<DoEnvio['mandar']>", 'Envio.Mandado'],
    ...['CasoNaLista', 'TelaDaLuz', 'TelaDoCasoNovo'].map((n) => [n, `Luz.${n}`, `T.${n}`]),
    ['PerguntaDaQueda', 'Luz.PerguntaNaTela', 'T.PerguntaDaQueda'],
    ...['Faz', 'OQueFazer', 'PrazoNaTela', 'TelaDoCaso'].map((n) => [n, `Caso.${n}`, `T.${n}`]),
    ['TipoDoPasso', 'Passos.TipoDoPasso', 'T.TipoDoPasso'],
    ['MomentoDoCaso', 'Prazos.MomentoDoCaso', 'T.MomentoDoCaso'],
    ['QualTexto', 'Prontos.QualTexto', 'T.QualTexto'],
    ['AjustesDaNuvemNaTela', "Dado<Ajustes['ler']>", 'T.AjustesDaNuvemNaTela'],
  ];
  const deForma = errosDeTipo([...cabecalho, ...formas.map(([, a, b], i) => `export const forma${i}: Igual<${a}, ${b}> = true;`)].join('\n'));
  // Na diferença, o compilador diz qual campo: a mesma atribuição, para os dois lados.
  const quais = deForma.map((e) => formas[e.linha - cabecalho.length]).filter(Boolean);
  const porque = quais.length ? errosDeTipo([...cabecalho, ...quais.map(([, a, b], i) => `export const vai${i}: ${b} = null! as ${a}; export const volta${i}: ${a} = null! as ${b};`)].join('\n')) : [];
  assert.deepEqual([...deForma, ...porque].map((e) => `${(deForma.includes(e) ? formas : quais)[e.linha - cabecalho.length]?.[0] ?? 'cabeçalho'}: ${e.texto}`), [], 'as formas da tela e as do servidor');
  // A conferência reprova mesmo: um campo que não existe aparece.
  assert.equal(errosDeTipo([...cabecalho, 'export const x: Igual<Luz.TelaDaLuz, T.TelaDaLuz & { inventado: 1 }> = true;'].join('\n')).length, 1);

  // ───────────────────────────── os passos do caso: o que cada quadro pergunta é o que a porta aceita ─────────────────────────────
  const passos = ler(join(porta, 'luz', 'passos.regras.ts'));
  const doServidor = {};
  for (const [, tipo, aceita, pede, , como] of passos.matchAll(/^ {2}(\w+): \{ aceita: \[([^\]]*)\], pede: \[([^\]]*)\](, como: \[([^\]]*)\])? \},$/gm)) {
    const lista = (t) => [...(t ?? '').matchAll(/'(\w+)'/g)].map((x) => x[1]);
    doServidor[tipo] = { aceita: lista(aceita), pede: lista(pede), como: lista(como) };
  }
  assert.equal(Object.keys(doServidor).length, 13, 'li a forma dos treze passos');
  for (const [tipo, q] of Object.entries(m.QUADRO_DO_PASSO)) {
    const s = doServidor[tipo];
    const pergunta = [...(q.hora ? ['hora'] : []), ...(q.numero ? ['numero'] : []), ...(q.opcoes ? ['como'] : []), ...(q.valorEm ? ['valorCentavos'] : []), ...(q.nota ? ['nota'] : []), ...(q.foto ? ['fotoRef'] : [])];
    assert.deepEqual(ordenada(pergunta), ordenada(s.aceita), `${tipo}: o quadro pergunta o que a porta aceita`);
    const pede = [...(q.numero?.pede ? ['numero'] : []), ...(q.opcoes ? ['como'] : []), ...(q.nota?.pede ? ['nota'] : []), ...(q.foto?.pede ? ['fotoRef'] : [])];
    assert.deepEqual(ordenada(pede), ordenada(s.pede), `${tipo}: o que não pode faltar`);
    const opcoes = (q.opcoes?.lista ?? []).map((o) => o.id).filter((id) => id !== 'ninguem_veio');
    assert.deepEqual(ordenada(opcoes), ordenada(s.como), `${tipo}: as opções`);
  }

  // ───────────────────────────── cada chamada do cliente, contra a rota e o DTO dela ─────────────────────────────
  writeFileSync(
    join(tmp, 'lib', 'api.mjs'),
    `export class ApiError extends Error { constructor(e) { super(e.message); Object.assign(this, e); } }
export const MSG_MUITAS_CHAMADAS = 'muitas'; export const apiBase = () => 'https://api.exemplo.invalid/api/v1'; export const clearToken = () => {};
export const getJwt = () => null; export const getToken = () => 'cookie'; export const getUnidadeAtual = () => 'loja-do-seletor'; export const getUnidadeFixa = () => null;`,
  );
  // O `api.ts` de verdade não entra: a tela inteira viria junto.
  preparar(front, join(front, 'lib', 'api-manutencao-nuvem.ts'), new Set([join(front, 'lib', 'api.ts')]));
  preparar(front, join(front, 'lib', 'envio-ao-fornecedor.ts'));
  globalThis.window = { location: { pathname: '/manutencao', search: '', href: 'https://app.exemplo.invalid/manutencao' }, addEventListener() {}, removeEventListener() {} };
  const { apiManutencaoNuvem: api, NA_LOJA } = await carregar('lib/api-manutencao-nuvem.mjs');
  assert.equal(NA_LOJA, false);
  const { corpoDoEnvio } = await carregar('lib/envio-ao-fornecedor.mjs');
  const chamadas = [];
  globalThis.fetch = async (url, o = {}) => {
    const u = new URL(url);
    chamadas.push({ metodo: o.method ?? 'GET', caminho: u.pathname.replace('/api/v1', ''), consulta: [...u.searchParams.keys()], corpo: o.body ? JSON.parse(o.body) : undefined, cabecalhos: o.headers ?? {} });
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({}) };
  };
  const rotas = rotasDe(join(porta, 'manutencao-nuvem.controller.ts'));
  assert.equal(new Set(rotas).size, rotas.length, 'nenhuma rota repetida');

  const V = '1-1';
  const HOJE = '2027-01-28';
  const conserto = { dia: HOJE, peca: '', reais: '', pedidoId: '' };
  const empresa = (id, mais = {}) => ({ id, fornecedorId: null, nome: ` Empresa ${id} `, contato: null, nota: '', marcada: true, ...mais });
  const orcamento = { oQue: '  Limpeza do   duto ', ate: '', empresas: [empresa('e1'), empresa('e2', { fornecedorId: 'f2' }), empresa('e3', { marcada: false })] };
  const resposta = { reais: '980.00', vemEm: '2027-02-09', inclui: ' Duto e filtro ', naoFaz: false };
  const doServico = { que: 'servico', id: 's1' };
  const doAparelho = { que: 'aparelho', id: 'a1' };
  const caso = { quedaId: '', caiuDia: '2027-01-26', caiuHora: '21:32', voltouDia: '', voltouHora: '', oQueHouve: ' não liga ', guardaComida: true, instalacao: '' };
  const dados = { oQueHouve: 'não liga', guardaComida: true, instalacao: null, caiuDia: '2027-01-26', caiuHora: '21:32', voltouDia: '2027-01-26', voltouHora: '21:51', mudaCaiu: true };
  const passo = m.passoEmBranco(HOJE);
  const p = { id: 'p1', versao: 3 };
  const previa = { mensagens: [{ rascunhoId: 'r1', versao: 1, canal: 'whatsapp', para: '5511999990000', texto: 'Olá.' }] };
  const envio = { itens: [{ id: 'r1' }], digitou: 'enviar 9', escritos: {}, tentativa: 't1' };
  const ajustes = { versao: '0', limitePct: 50, quemManda: 'gerente', quantasEmpresas: 3, perguntaQueda: false, foraMinutos: 5 };
  const outros = { versao: '0', limitePct: 60, quemManda: 'presidente', quantasEmpresas: 1, perguntaQueda: true, foraMinutos: 15 };
  const B = '/manutencao-nuvem';
  /** [a chamada, a rota, o DTO, quais campos opcionais vão] */
  const CASOS = [
    [() => api.pede(), `GET ${B}/pede`, null, []],
    [() => api.consertos(), `GET ${B}/consertos`, null, []],
    [() => api.conserto('a1'), `GET ${B}/consertos/:id`, null, []],
    [() => api.anotarConserto('a1', m.corpoDoConserto({ id: 'c1', versao: V, noLugarDe: null }, conserto)), `POST ${B}/consertos/:id/conserto`, 'ConsertoDto', []],
    [() => api.anotarConserto('a1', m.corpoDoConserto({ id: 'c1', versao: V, noLugarDe: 'c0' }, { ...conserto, peca: ' Ventilador ', reais: '620.00', pedidoId: 'pm1' })), `POST ${B}/consertos/:id/conserto`, 'ConsertoDto', ['peca', 'valorCentavos', 'pedidoId', 'noLugarDe']],
    [() => api.precoDeUmNovo('a1', m.corpoDoPrecoDeUmNovo('c1', V, HOJE, '5200.00')), `POST ${B}/consertos/:id/preco-de-um-novo`, 'PrecoDeUmNovoDto', []],
    [() => api.decidir('a1', { id: 'd1', versao: V, decisao: 'consertar', pct: 53 }), `POST ${B}/consertos/:id/decisao`, 'DecisaoDto', []],
    [() => api.desfazerAnotacao('a1', { id: 'x1', versao: V, anotacaoId: 'c1' }), `POST ${B}/consertos/:id/desfazer`, 'DesfazerAnotacaoDto', []],
    [() => api.orcamentoNovo(doServico), `GET ${B}/orcamentos/novo`, 'DeQueOrcamentoDto', ['servicoId']],
    [() => api.orcamentoNovo(doAparelho), `GET ${B}/orcamentos/novo`, 'DeQueOrcamentoDto', ['aparelhoId']],
    [() => api.empresas(), `GET ${B}/orcamentos/empresas`, 'ProcurarEmpresaDto', []],
    [() => api.empresas('duto'), `GET ${B}/orcamentos/empresas`, 'ProcurarEmpresaDto', ['busca']],
    [() => api.pin(), `GET ${B}/orcamentos/pin`, null, []],
    [() => api.orcamentoDoServico('s1'), `GET ${B}/orcamentos/do-servico/:id`, null, []],
    [() => api.orcamento('o1'), `GET ${B}/orcamentos/:id`, null, []],
    [() => api.pedirOrcamento(m.corpoDoOrcamento('o1', doServico, orcamento)), `POST ${B}/orcamentos`, 'OrcamentoNovoDto', ['servicoId']],
    [() => api.pedirOrcamento(m.corpoDoQueJaTem('o1', doAparelho, orcamento, empresa('e1'), resposta)), `POST ${B}/orcamentos`, 'OrcamentoNovoDto', ['aparelhoId']],
    [() => api.previa('o1', ['e1']), `POST ${B}/orcamentos/:id/previa`, 'PreviaDoOrcamentoDto', []],
    [() => api.mandar('o1', corpoDoEnvio(previa, { ...envio, pin: '' })), `POST ${B}/orcamentos/:id/mandar`, 'MandarDto', []],
    [() => api.mandar('o1', corpoDoEnvio(previa, { ...envio, pin: '482913' })), `POST ${B}/orcamentos/:id/mandar`, 'MandarDto', ['pin']],
    [() => api.resolverEnvio('o1', { envioId: 'v1', recebeu: true }), `POST ${B}/orcamentos/:id/resolver`, 'ResolverEnvioDto', []],
    [() => api.anotarResposta('o1', m.corpoDaResposta(2, 'e1', resposta)), `POST ${B}/orcamentos/:id/resposta`, 'RespostaDaEmpresaDto', []],
    [() => api.escolher('o1', { versao: 2, empresaId: null }), `POST ${B}/orcamentos/:id/escolher`, 'EscolherDto', []],
    [() => api.encerrar('o1', { versao: 2 }), `POST ${B}/orcamentos/:id/encerrar`, 'ComVersao', []],
    [() => api.luz(), `GET ${B}/luz`, null, []],
    [() => api.casoNovo('a1'), `GET ${B}/luz/novo`, 'CasoDeQuemDto', []],
    [() => api.responderDaQueda('q1', { versao: 1, resposta: 'nada_parou' }), `POST ${B}/luz/quedas/:id/resposta`, 'QuedaRespondidaDto', []],
    [() => api.abrirCaso(m.corpoDoCaso('k1', 'a1', { ...caso, quedaId: 'q1', instalacao: ' 123 456 ' })), `POST ${B}/luz/casos`, 'CasoNovoDto', ['quedaId', 'instalacao']],
    [() => api.abrirCaso(m.corpoDoCaso('k1', 'a1', { ...caso, voltouDia: '2027-01-26', voltouHora: '21:51' })), `POST ${B}/luz/casos`, 'CasoNovoDto', ['caiuDia', 'caiuHora', 'voltouDia', 'voltouHora']],
    [() => api.caso('k1'), `GET ${B}/luz/casos/:id`, null, []],
    [() => api.mudarCaso('k1', m.corpoDosDados(3, dados, { ...m.dosDados(dados), oQueHouve: 'visor apagado', guardaComida: false, instalacao: '99', caiuHora: '21:30', voltouHora: '21:52' })), `PUT ${B}/luz/casos/:id`, 'CasoMudadoDto', ['oQueHouve', 'guardaComida', 'instalacao', 'caiuDia', 'caiuHora', 'voltouDia', 'voltouHora']],
    [() => api.mudarCaso('k1', { versao: 3, comida: ['d1'] }), `PUT ${B}/luz/casos/:id`, 'CasoMudadoDto', ['comida']],
    [() => api.passo('k1', m.corpoDoPasso(p, 'pedido', { ...passo, hora: '09:50', numero: ' 2027.1 ' }, true)), `POST ${B}/luz/casos/:id/passo`, 'PassoDto', ['hora', 'numero']],
    [() => api.passo('k1', m.corpoDoPasso(p, 'pago', { ...passo, como: 'pagaram', reais: '4380.00' }, true)), `POST ${B}/luz/casos/:id/passo`, 'PassoDto', ['como', 'valorCentavos']],
    [() => api.passo('k1', m.corpoDoPasso(p, 'resposta', { ...passo, como: 'nao', nota: 'Sem registro.', fotoRef: 'https://exemplo.invalid/r.jpg' }, true)), `POST ${B}/luz/casos/:id/passo`, 'PassoDto', ['como', 'nota', 'fotoRef']],
    [() => api.passo('k1', m.corpoDoConsertoAntes('p1', 3, HOJE)), `POST ${B}/luz/casos/:id/passo`, 'PassoDto', []],
    [() => api.desfazerPasso('k1', { id: 'x1', versao: 4, passoId: 'p1' }), `POST ${B}/luz/casos/:id/desfazer`, 'DesfazerPassoDto', []],
    [() => api.ajustes(), `GET ${B}/ajustes`, 'LojaDto', []],
    [() => api.ajustes('l1'), `GET ${B}/ajustes`, 'LojaDto', ['lojaId']],
    [() => api.mudarAjustes(m.corpoDosAjustesDaNuvem('l1', ajustes, outros)), `PUT ${B}/ajustes`, 'AjustesDaNuvemDto', ['lojaId', 'limitePct', 'quemManda', 'quantasEmpresas', 'perguntaQueda', 'foraMinutos']],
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
    const mandados = metodo === 'GET' ? consulta : Object.keys(corpo ?? {});
    const campos = classe ? camposDoDto(classe) : {};
    assert.deepEqual(ordenada(mandados), ordenada([...Object.keys(campos).filter((k) => campos[k]), ...opcionais]), `${rota}: os campos que vão e os de ${classe}`);
    for (const k of opcionais) assert.equal(campos[k], false, `${classe}.${k} é opcional`);
  }
  assert.deepEqual(ordenada(new Set(CASOS.map(([, rota]) => rota))), ordenada(rotas), 'as rotas da porta e as desta tabela');
  assert.deepEqual(Object.keys(api).filter((nome) => !CASOS.some(([chamar]) => String(chamar).includes(`api.${nome}(`))), [], 'as chamadas do cliente que ninguém conferiu');
  // Todo campo de cada DTO tem quem o mande.
  for (const classe of new Set(CASOS.map(([, , c]) => c).filter(Boolean)))
    for (const k of Object.keys(camposDoDto(classe)).filter((k) => !camposDoDto(classe)[k])) assert.ok(CASOS.some(([, , c, o]) => c === classe && o.includes(k)), `ninguém manda ${classe}.${k}`);
  // As empresas do pedido vão com os campos da linha delas, e mais nenhum.
  const daLinha = camposDoDto('EmpresaDoOrcamento');
  for (const corpo of [m.corpoDoOrcamento('o1', doServico, orcamento), m.corpoDoQueJaTem('o1', doAparelho, orcamento, empresa('e1'), resposta)]) for (const e of corpo.empresas) for (const k of Object.keys(e)) assert.ok(k in daLinha, `empresas.${k}`);

  // ───────────────────────────── o que sai de cada formulário ─────────────────────────────
  assert.match(ler(DTOS[0]), /VALOR_MAXIMO = 100_000_000;/);
  assert.equal(m.CENTAVOS_ATE, 100_000_000, 'o valor que cabe');
  assert.deepEqual(['', '0.00', '19.99', '1000000.00'].map(m.centavosDe), [null, 0, 1999, 100_000_000], 'em branco é "não sei", e zero é "não cobraram"');
  for (const c of [null, 0, 1999]) assert.equal(m.centavosDe(m.reaisNoCampo(c)), c, `${c} vai ao campo e volta igual`);
  assert.deepEqual(m.corpoDoConserto({ id: 'c1', versao: V, noLugarDe: null }, conserto), { id: 'c1', versao: V, dia: HOJE }, 'sem a peça e sem o preço, só o dia');
  assert.equal(m.corpoDoConserto({ id: 'c1', versao: V, noLugarDe: null }, { ...conserto, reais: '0.00' }).valorCentavos, 0, 'não cobraram');
  assert.equal(m.faltaNoConserto(conserto), null);
  assert.match(m.faltaNoConserto({ ...conserto, reais: '1000000.01' }), /um milhão/);
  assert.match(m.faltaNoPrecoDeUmNovo('0.00'), /quanto custa/);

  assert.deepEqual(m.corpoDoOrcamento('o1', doServico, orcamento), { id: 'o1', servicoId: 's1', oQue: 'Limpeza do duto', ate: null, empresas: [{ id: 'e1', nome: 'Empresa e1' }, { id: 'e2', fornecedorId: 'f2' }] }, 'a desmarcada não vai');
  assert.equal(m.faltaNoOrcamento(orcamento, 3), null);
  assert.match(m.faltaNoOrcamento({ ...orcamento, empresas: [] }, 3), /para quem/);
  assert.match(m.faltaNoOrcamento(orcamento, 1), /até uma empresa\. Desmarque uma\./);
  assert.equal(m.chaveDaEmpresa('  Exaustão   LIMPA '), 'exaustao limpa');
  const doCampo = (e) => m.daEmpresa({ precoCentavos: null, vemEm: null, inclui: null, naoFaz: false, sugestao: null, ...e });
  assert.deepEqual(doCampo({ sugestao: { precoCentavos: 98000, vemEm: '2027-02-09', texto: '' } }), { reais: '980.00', vemEm: '2027-02-09', inclui: '', naoFaz: false }, 'o que ela escreveu entra para conferir');
  assert.deepEqual(doCampo({ precoCentavos: 115000, sugestao: { precoCentavos: 98000, vemEm: '2027-02-09', texto: '' } }), { reais: '1150.00', vemEm: '', inclui: '', naoFaz: false }, 'o que a pessoa anotou não é trocado');
  assert.deepEqual(m.corpoDaResposta(2, 'e1', { ...resposta, naoFaz: true }), { versao: 2, empresaId: 'e1', precoCentavos: null, vemEm: null, inclui: null, naoFaz: true }, 'quem não faz não tem preço nem dia');
  assert.match(m.faltaNaResposta({ ...resposta, reais: '' }), /preço/);

  // A queda que o servidor mostrou vai pelo id; a do vigia, e a que a pessoa lembrou, pela hora.
  const queda = (id, dia) => ({ id, texto: '', caiuDia: dia, caiuHora: '21:32', voltouDia: dia, voltouHora: '21:51' });
  const novo = { quedas: [queda(null, '2027-01-27'), queda('q1', '2027-01-26')], guardaComida: true, instalacao: '77' };
  assert.deepEqual([m.camposDoCasoNovo(novo, null).caiuDia, m.camposDoCasoNovo(novo, null).quedaId], ['2027-01-27', ''], 'a mais nova vem escolhida');
  assert.deepEqual([m.camposDoCasoNovo(novo, 'q1').caiuDia, m.camposDoCasoNovo(novo, 'q1').quedaId, m.camposDoCasoNovo(novo, 'q1').instalacao], ['2027-01-26', 'q1', '77'], 'a que a pessoa respondeu');
  assert.deepEqual(m.camposDoCasoNovo({ ...novo, quedas: [] }, null).caiuDia, '');
  assert.equal('caiuDia' in m.corpoDoCaso('k1', 'a1', { ...caso, quedaId: 'q1' }), false, 'com o id da queda, a hora não vai');
  assert.equal(m.faltaNoCaso(caso), null, 'a hora da volta pode faltar');
  assert.match(m.faltaNoCaso({ ...caso, caiuHora: '' }), /a luz caiu/);
  assert.match(m.faltaNoCaso({ ...caso, voltouDia: '2027-01-26' }), /os dois em branco/);
  assert.match(m.faltaNoCaso({ ...caso, voltouDia: '2027-01-26', voltouHora: '20:00' }), /antes de cair/);
  assert.match(m.faltaNoCaso({ ...caso, oQueHouve: ' ' }), /o que aconteceu/i);
  assert.equal(m.corpoDosDados(3, dados, m.dosDados(dados)), null, 'nada mudou, nada vai');
  assert.deepEqual(m.corpoDosDados(3, { ...dados, instalacao: '99' }, { ...m.dosDados(dados), instalacao: ' ' }), { versao: 3, instalacao: null }, 'tirar o número é nulo, e vai');
  assert.equal(m.corpoDosDados(3, { ...dados, mudaCaiu: false }, { ...m.dosDados(dados), caiuHora: '20:00' }), null, 'a hora que veio do servidor não muda');
  assert.match(m.faltaNosDados(dados, { ...m.dosDados(dados), voltouDia: '', voltouHora: '' }), /voltou/);

  assert.deepEqual(m.corpoDoPasso(p, 'vistoria', { ...passo, como: 'ninguem_veio', fotoRef: 'https://exemplo.invalid/x.jpg' }, true), { id: 'p1', versao: 3, dia: HOJE, tipo: 'ninguem_veio' }, '"ninguém veio" é outro passo');
  assert.equal('valorCentavos' in m.corpoDoPasso(p, 'pago', { ...passo, como: 'pagaram', reais: '4380.00' }, false), false, 'quem não vê valores não manda');
  assert.equal('valorCentavos' in m.corpoDoPasso(p, 'pago', { ...passo, como: 'trocaram', reais: '4380.00' }, true), false, 'a troca não tem valor');
  assert.match(m.faltaNoPasso('foto', { ...passo, como: 'visor' }), /foto/);
  assert.match(m.faltaNoPasso('protocolo', passo), /número/);
  assert.equal(m.faltaNoPasso('pedido', passo), null, 'o número pode vir depois');

  // "O que pede você": a luz, a agenda e o resto, nesta ordem.
  const item = (chave, antes) => ({ chave, que: 'caso', titulo: chave, loja: null, texto: '', abre: { que: 'caso', id: chave }, antes });
  assert.deepEqual(m.juntarOQuePede([{ chave: 'agenda', titulo: '', loja: null, texto: '', abre: { que: 'servico', id: 's' } }], [item('conta', false), item('luz', true)]).map((x) => x.chave), ['luz', 'agenda', 'conta']);

  // Os ajustes vão e voltam dos controles sem mudar, e só o que mudou vai.
  assert.deepEqual(ordenada(m.CAMPOS_DA_NUVEM), ordenada(Object.keys(ajustes).filter((k) => k !== 'versao')), 'todo ajuste tem o seu controle');
  for (const a of [ajustes, outros]) assert.deepEqual(m.dosCamposDaNuvem(a.versao, m.nosCamposDaNuvem(a)), a);
  assert.equal(m.corpoDosAjustesDaNuvem('l1', ajustes, m.dosCamposDaNuvem('0', m.nosCamposDaNuvem(ajustes))), null, 'nada mudou, nada vai');
  assert.deepEqual(m.soOsCampos({ a: 1, b: 2 }, ['b', 'c']), { b: 2 });

  // ───────────────────────────── os arquivos das telas ─────────────────────────────
  const pasta = join(front, 'components', 'manutencao-nuvem');
  const daPasta = existsSync(pasta) ? readdirSync(pasta).map((a) => join(pasta, a)) : [];
  const telas = [join(front, 'lib', 'manutencao-nuvem.ts'), join(front, 'lib', 'api-manutencao-nuvem.ts'), ...daPasta];
  const semComentario = (texto) => texto.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const todos = (raiz) => readdirSync(raiz, { withFileTypes: true }).flatMap((a) => (a.isDirectory() ? todos(join(raiz, a.name)) : a.name.endsWith('.ts') && !a.name.includes('spec') ? [join(raiz, a.name)] : []));
  const doModulo = todos(porta).map(ler).map(semComentario).join('\n');
  const servidor = [doModulo, ...['manutencao', 'compras-prontas'].flatMap((x) => todos(join(back, 'modules', x))).map(ler).map(semComentario)].join('\n');
  const codigos = new Set(telas.flatMap((t) => [...semComentario(ler(t)).matchAll(/'([A-Z]{2,}(?:_[A-Z]+)+)'/g)].map((x) => x[1])).filter((c) => c !== 'NA_LOJA'));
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
    'Estoque › Desperdício': () => menu.includes("label: 'Estoque'") && /label: 'Desperdício'/.test(ler(join(front, 'components', 'estoque', 'abas-estoque.tsx'))),
    'Cadastros › Fornecedores': () => menu.includes("label: 'Cadastros'") && /titulo: 'Fornecedores'/.test(ler(join(front, 'components', 'cadastros', 'build-secoes.ts'))),
  };
  const citados = new Set();
  for (const texto of [...telas.map((t) => semComentario(ler(t))), doModulo]) for (const [x] of texto.matchAll(/(Configurações|Tarefas|Estoque|Cadastros|Financeiro|Checklist & registros) › [A-ZÀ-Ú][^."'`<>,;:()&{}|]*/g)) citados.add(x.trim());
  for (const x of citados) {
    const conhecido = Object.keys(ONDE).find((k) => x === k || x.startsWith(`${k} `));
    assert.ok(conhecido, `"${x}" não está nos caminhos que esta conferência conhece`);
    assert.ok(ONDE[conhecido](), `"${conhecido}" existe no menu com esse nome`);
  }

  // ───────────────────────────── as respostas gravadas pela spec do servidor ─────────────────────────────
  // O roteiro de tela usa o que o serviço devolveu de verdade. Aqui, cada resposta cabe na forma que a tela lê, sem faltar nem sobrar campo.
  const gravadas = JSON.parse(ler(join(aqui, '..', 'roteiros', 'manutencao-nuvem-respostas.json')));
  const FORMA_DE = [
    [/^pede/, 'T.PedeNaTela'],
    [/^consertos/, 'T.TelaDosConsertos'],
    [/^conserto(?!s)/, 'T.TelaDoConserto'],
    [/^orcamento novo/, 'T.TelaDoOrcamentoNovo'],
    [/^orcamento do servico/, 'T.OrcamentoDoServico'],
    [/^orcamento ·/, 'T.TelaDoOrcamento'],
    [/^empresas/, 'T.EmpresasAchadas'],
    [/^previa/, 'T.PreviaDoOrcamento'],
    [/^mandado/, 'Envio.Mandado'],
    [/^luz/, 'T.TelaDaLuz'],
    [/^caso novo/, 'T.TelaDoCasoNovo'],
    [/^caso ·/, 'T.TelaDoCaso'],
    [/^ajustes/, 'T.AjustesDaNuvemNaTela'],
    [/^gravado/, '{ id: string; repetido: boolean; texto: string }'],
    [/^pin/, '{ tipo: string; frase?: string | null; [outro: string]: unknown }'],
    [/^recusa/, '{ status: number; code: string; message: string; details?: unknown }'],
  ];
  const nomes = Object.keys(gravadas).filter((n) => !n.startsWith('da agenda · '));
  const linhas = nomes.map((nome, i) => {
    const forma = FORMA_DE.find(([r]) => r.test(nome))?.[1];
    assert.ok(forma, `a forma da resposta "${nome}"`);
    return `export const resposta${i}: ${forma} = ${JSON.stringify(gravadas[nome])};`;
  });
  const deResposta = errosDeTipo([DA_TELA, ...linhas].join('\n'));
  assert.deepEqual(deResposta.map((e) => `${nomes[e.linha - 1]}: ${e.texto}`), [], 'as respostas do servidor e as formas da tela');
  for (const [r, forma] of FORMA_DE) assert.ok(nomes.some((n) => r.test(n)), `falta gravar uma resposta de ${forma}`);

  console.log(`check:manutencao-nuvem ok (${formas.length} formas, ${CASOS.length} chamadas contra ${rotas.length} rotas, ${nomes.length} respostas, ${codigos.size} recusas, ${citados.size} caminhos de menu)`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
