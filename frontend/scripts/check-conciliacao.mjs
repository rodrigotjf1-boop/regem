// Confere a conciliação de vendas, taxas e banco (`src/lib/conciliacao.ts` e `src/lib/api-conciliacao.ts`, protótipo
// `regem-conciliacao`, CN-1 a CN-18): as listas e os rótulos da tela contra os da porta (V74), os campos que cada resposta traz contra os
// que a tela lê (ERR-1919), cada chamada do cliente contra a rota e o DTO dela (V100, V158), as regras puras (a conta da gaveta, os
// botões, as células, os formulários, os endereços), os códigos de recusa que a tela trata, os caminhos de menu dos textos (V65), da tela
// e do Mister, o endereço que o link do aviso dele abre, e o que não pode existir: botão que paga, transfere ou antecipa, e PIN em campo de
// senha (V54).
// Uso: npm run check:conciliacao
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const front = join(aqui, '..', 'src');
const back = join(aqui, '..', '..', 'backend', 'src');
const modulos = join(back, 'modules');
const porta = join(modulos, 'conciliacao');
const tmp = mkdtempSync(join(tmpdir(), 'check-conciliacao-'));

const ler = (arquivo) => readFileSync(arquivo, 'utf8');
const fonteDe = (arquivo) => ts.createSourceFile(arquivo, ler(arquivo), ts.ScriptTarget.ES2022, true);

/** O valor de um `const NOME = …` no topo do arquivo, sem o `as const`. */
function constante(arquivo, nome) {
  let achado = null;
  fonteDe(arquivo).forEachChild((n) => {
    if (!ts.isVariableStatement(n)) return;
    for (const d of n.declarationList.declarations) if (d.name.getText() === nome && d.initializer) achado = ts.isAsExpression(d.initializer) ? d.initializer.expression : d.initializer;
  });
  assert.ok(achado, `${nome} não está em ${arquivo}`);
  return achado;
}
/** As strings de uma lista; nas listas de objetos, a propriedade `campo`. */
function listaDe(arquivo, nome, campo = 'v') {
  return constante(arquivo, nome).elements.map((e) => (ts.isStringLiteral(e) ? e.text : e.properties.find((x) => x.name?.getText() === campo).initializer.text));
}
/** Um objeto de textos. */
const objetoDe = (arquivo, nome) => Object.fromEntries(constante(arquivo, nome).properties.map((p) => [p.name.getText().replace(/^'|'$/g, ''), p.initializer.text]));
const literais = (tipo) => (ts.isUnionTypeNode(tipo) ? tipo.types : [tipo]).map((t) => (ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal) ? t.literal.text : null));
/** Os textos de um `type NOME = 'a' | 'b'`. */
function uniaoDe(arquivo, nome) {
  let lista = null;
  fonteDe(arquivo).forEachChild((n) => {
    if (ts.isTypeAliasDeclaration(n) && n.name.text === nome) lista = literais(n.type);
  });
  assert.ok(lista && !lista.includes(null), `${nome} em ${arquivo}: só textos`);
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
  const programa = ts.createProgram([arquivo], { strict: true, noEmit: true, types: [], target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext });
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
/** Os campos de um DTO, com os da classe de que ele herda no mesmo arquivo: `{ campo: obrigatório? }`. */
function camposDoDto(arquivo, classe) {
  let campos = null;
  fonteDe(arquivo).forEachChild((n) => {
    if (!ts.isClassDeclaration(n) || n.name?.text !== classe) return;
    const mae = n.heritageClauses?.[0]?.types[0]?.expression.getText();
    campos = mae ? camposDoDto(arquivo, mae) : {};
    for (const m of n.members) if (ts.isPropertyDeclaration(m)) campos[m.name.getText()] = !m.questionToken;
  });
  assert.ok(campos, `${classe} não está em ${arquivo}`);
  return campos;
}
/** As rotas de um controlador, "MÉTODO /caminho". */
function rotasDe(arquivo) {
  const texto = ler(arquivo);
  const base = /@Controller\('([^']+)'\)/.exec(texto)?.[1];
  assert.ok(base, `o prefixo de ${arquivo}`);
  return [...texto.matchAll(/@(Get|Post|Put|Patch|Delete)\((?:'([^']*)')?\)/g)].map(([, m, c]) => `${m.toUpperCase()} /${base}${c ? `/${c}` : ''}`);
}
const compilar = (arquivo, trocar = (x) => x) =>
  trocar(ts.transpileModule(ler(arquivo), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText);
const semNbsp = (s) => String(s).replace(/\u00a0|\u202f/g, ' ');
const ordenada = (l) => [...l].sort();

try {
  const lib = join(front, 'lib', 'conciliacao.ts');
  writeFileSync(join(tmp, 'conciliacao.mjs'), compilar(lib));
  const c = await import(pathToFileURL(join(tmp, 'conciliacao.mjs')).href);
  const R = JSON.parse(ler(join(aqui, '..', 'roteiros', 'conciliacao-respostas.json')));
  const regras = join(porta, 'conciliacao.regras.ts');
  const textos = join(porta, 'conciliacao.textos.ts');
  const dto = join(porta, 'dto', 'conciliacao.dto.ts');

  // ── V74: as listas e os rótulos da tela são os da porta ──
  assert.deepEqual([...c.SITUACOES], listaDe(regras, 'SITUACOES'), 'as situações, na ordem da porta');
  assert.deepEqual([...c.CANAIS], listaDe(regras, 'CANAIS'), 'os canais, na ordem da porta');
  assert.deepEqual([...c.PARTES_DO_MES], listaDe(regras, 'PARTES_DO_MES'), 'as partes da diferença');
  assert.deepEqual([...c.SITUACOES_DA_TAXA], listaDe(regras, 'SITUACOES_DA_TAXA'), 'as situações da taxa');
  assert.deepEqual([...c.FORMAS_COMBINADAS], listaDe(regras, 'FORMAS_COMBINADAS'), 'as formas com combinado aqui');
  assert.deepEqual(c.ROTULO_DO_CANAL, objetoDe(textos, 'ROTULO_DO_CANAL'), 'os nomes dos canais');
  assert.deepEqual(Object.fromEntries(c.LEGENDA.map((x) => [x.situacao, x.nome])), objetoDe(textos, 'ROTULO_DA_SITUACAO'), 'a legenda explica cada situação com o nome dela');
  assert.deepEqual(Object.fromEntries(c.LEGENDA_DAS_TAXAS.map((x) => [x.situacao, x.nome])), objetoDe(textos, 'ROTULO_DA_TAXA'), 'a legenda das taxas também');
  assert.deepEqual(Object.keys(c.TOM_DA_SITUACAO), [...c.SITUACOES], 'cada situação tem o tom dela');
  assert.deepEqual(Object.keys(c.TOM_DA_TAXA), [...c.SITUACOES_DA_TAXA]);
  assert.deepEqual(ordenada(uniaoDe(lib, 'TipoDaMarca')), ordenada(uniaoDe(regras, 'TipoDaMarca')), 'as marcas da pessoa');
  assert.deepEqual(ordenada(Object.keys(c.TOM_DA_FAIXA)), ordenada(uniaoDe(lib, 'TomDoServidor')));
  // O que é o dinheiro sem venda: os tipos de Banco e repasses, só os que cabem numa entrada.
  const doBanco = join(modulos, 'banco-repasses', 'banco-repasses.regras.ts');
  const tiposDoBanco = [...ler(doBanco).matchAll(/chave: '([a-z_]+)'/g)].map((m) => m[1]);
  for (const o of c.O_QUE_E) assert.ok(tiposDoBanco.includes(o.v), `"${o.v}" é um tipo do extrato`);
  // Os limites dos formulários são os da porta.
  const doDto = ler(dto);
  assert.ok(doDto.includes(`@Length(${c.MOTIVO_MINIMO}, ${c.MOTIVO_MAXIMO}, { message: 'motivo:`), 'o tamanho do motivo');
  assert.ok(doDto.includes(`prazoDias: de 0 a ${c.PRAZO_MAXIMO} dias`), 'o prazo máximo');
  assert.match(ler(join(modulos, 'contratacao', 'arquivo-do-acordo.ts')), /LIMITE_DO_ACORDO = 5 \* 1024 \* 1024/);
  assert.equal(c.CONTRATO_MAXIMO, 5 * 1024 * 1024, 'o tamanho do contrato');
  const opcoes = (campo) => new RegExp(`@IsIn\\(\\[([^\\]]*)\\][^\n]*\\) ${campo}\\?`).exec(doDto)[1].split(',').map((x) => x.trim().replace(/^'|'$/g, '').replace(/^null$/, 'nao'));
  for (const [campo, lista] of Object.entries(c.OPCOES_DOS_AJUSTES)) assert.deepEqual(lista.map((o) => o.v), opcoes(campo), `${campo}: as opções da porta`);

  // ── ERR-1919: cada resposta gravada do serviço cabe inteira no tipo que a tela lê, sem faltar nem sobrar campo ──
  const doTipo = (inicio) => Object.keys(R).filter((k) => k === inicio || k.startsWith(`${inicio} · `));
  const comparar = comparador(lib);
  const semFeito = ({ feito, ...resto }) => (assert.equal(typeof feito, 'string'), resto);
  const TIPOS = [
    ['mês', 'MesDaConciliacao'],
    ['recebível', 'RecebivelAberto'],
    ['meses', 'MesNaLista', (x) => x.meses],
    ['pix', 'PixAchado', (x) => x.pedidos],
    ['taxas', 'TaxasDoMes'],
    ['ajustes', 'AjustesLidos'],
    ['salvar ajustes', 'AjustesLidos', semFeito],
    ...['aceitar', 'reconhecer', 'casar', 'desfazer', 'anotar', 'marcar golpe', 'desmarcar golpe', 'fechar', 'reabrir'].map((k) => [k, 'Feito']),
  ];
  const conferidas = new Set();
  for (const [inicio, tipo, dentro = (x) => x] of TIPOS) {
    const nomes = doTipo(inicio);
    assert.ok(nomes.length, `há resposta gravada de "${inicio}"`);
    for (const k of nomes) {
      conferidas.add(k);
      for (const v of [dentro(R[k])].flat()) assert.deepEqual(comparar(v, tipo, k).slice(0, 5), [], `${k}: a resposta do servidor e o tipo ${tipo} da tela`);
    }
  }
  assert.deepEqual(Object.keys(R).filter((k) => !conferidas.has(k) && !k.startsWith('recusa · ')), ['hoje', 'salvar taxa'], 'as respostas que ninguém comparou');
  assert.deepEqual(Object.keys(R['taxas · gerente sem valores'].itens[0]).filter((k) => /combinad|cobrad|centavos|faixa|versao/i.test(k)), [], 'sem a permissão, nem taxa nem reais');

  // ── V100 e V158: cada chamada do cliente existe na porta e leva só o que o DTO lê, com tudo o que ele exige ──
  writeFileSync(
    join(tmp, 'api.mjs'),
    `export class ApiError extends Error { constructor(e) { super(e.message); Object.assign(this, e); } }
export const MSG_MUITAS_CHAMADAS = 'muitas'; export const apiBase = () => ''; export const clearToken = () => {}; export const getJwt = () => null;
export const getUnidadeAtual = () => 'loja-do-topo'; export let categoria = 'presidente'; export const mudar = (c) => { categoria = c; }; export const getCategoria = () => categoria;`,
  );
  writeFileSync(join(tmp, 'anexo.mjs'), `export const nomeDoAnexo = () => '';`);
  writeFileSync(
    join(tmp, 'cliente.mjs'),
    compilar(join(front, 'lib', 'api-conciliacao.ts'), (js) => js.replace(/from '\.\/api'/, "from './api.mjs'").replace(/from '\.\/anexo-do-servidor'/, "from './anexo.mjs'")),
  );
  const { apiConciliacao, lerConciliacaoDisponivel } = await import(pathToFileURL(join(tmp, 'cliente.mjs')).href);
  const { mudar } = await import(pathToFileURL(join(tmp, 'api.mjs')).href);
  const chamadas = [];
  globalThis.fetch = async (url, o = {}) => {
    const corpo = o.body instanceof FormData ? Object.fromEntries(o.body) : o.body ? JSON.parse(o.body) : undefined;
    chamadas.push({ metodo: o.method ?? 'GET', url: String(url), corpo, loja: o.headers['X-Unidade-Id'] ?? null });
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({}), blob: async () => new Blob([]) };
  };
  const rotas = rotasDe(join(porta, 'conciliacao.controller.ts'));
  assert.equal(new Set(rotas).size, rotas.length, 'nenhuma rota repetida');
  const A_DO_BANCO = 'PATCH /banco-repasses/lancamentos/:id';
  assert.ok(rotasDe(join(modulos, 'banco-repasses', 'banco-repasses.controller.ts')).includes(A_DO_BANCO), 'a marca do extrato é a de Banco e repasses');

  const pin = '730951';
  const visto = { mes: '2026-12', chave: 'maq:l1:2026-12:credito', versao: '0123456789abcdef', nome: 'a mais, que não vai' };
  const filtro = { mes: '2026-12', situacao: 'acima', canal: 'maq', loja: 'l1', busca: 'norte', pagina: 2 };
  const doCombinado = { quemCobra: ' Maquininha A ', taxa: '2,49', dias: '1', desde: '2026-12-01' };
  const aTaxa = c.corpoDoCombinado({ unidadeId: 'l1', forma: 'credito', versao: visto.versao }, doCombinado, pin);
  const naTela = c.ajustesNaTela(R.ajustes.ajustes);
  const chavesDosAjustes = Object.keys(naTela);
  /** [a chamada, a rota, o DTO, quais campos opcionais vão] */
  const CASOS = [
    [() => lerConciliacaoDisponivel(), 'GET /conciliacao/disponivel', null, []],
    [() => apiConciliacao.mes(c.SEM_FILTRO), 'GET /conciliacao', null, []],
    [() => apiConciliacao.mes(filtro), 'GET /conciliacao', 'ListarConciliacaoDto', ['mes', 'situacao', 'canal', 'loja', 'busca', 'pagina']],
    [() => apiConciliacao.recebivel('2026-12', visto.chave), 'GET /conciliacao/recebivel', 'AbrirRecebivelDto', []],
    [() => apiConciliacao.meses(), 'GET /conciliacao/meses', null, []],
    [() => apiConciliacao.pix('1187'), 'GET /conciliacao/pix', 'BuscarPixDto', []],
    [() => apiConciliacao.pin(), 'GET /conciliacao/pin', null, []],
    [() => apiConciliacao.taxas({}), 'GET /conciliacao/taxas', null, []],
    [() => apiConciliacao.taxas({ mes: '2026-12', loja: 'l1' }), 'GET /conciliacao/taxas', 'TaxasDoMesDto', ['mes', 'loja']],
    [() => apiConciliacao.contrato('t1'), 'GET /conciliacao/taxas/:id/contrato', null, []],
    [() => apiConciliacao.ajustes(), 'GET /conciliacao/ajustes', null, []],
    [() => apiConciliacao.aceitar(visto, 'conferi no portal', pin), 'POST /conciliacao/aceitar', 'AceitarDto', []],
    [() => apiConciliacao.reconhecer(visto, pin), 'POST /conciliacao/reconhecer', 'ReconhecerDto', []],
    [() => apiConciliacao.casar(visto, { lancamentoId: 'x1', motivo: '', pin }), 'POST /conciliacao/casar', 'CasarDto', []],
    [() => apiConciliacao.casar(visto, { lancamentoId: 'x1', motivo: 'tarifa', pin }), 'POST /conciliacao/casar', 'CasarDto', ['motivo']],
    [() => apiConciliacao.desfazer(visto, { tipo: 'ajuste', id: 'j1', motivo: 'voltou', pin }), 'POST /conciliacao/desfazer', 'DesfazerDto', []],
    [() => apiConciliacao.anotar(visto, 'perguntei'), 'POST /conciliacao/anotar', 'AnotarDto', []],
    [() => apiConciliacao.anotar(visto, 'perguntei', true), 'POST /conciliacao/anotar', 'AnotarDto', ['tirar']],
    [() => apiConciliacao.marcarGolpe('p1', { lancamentoId: 'x1' }), 'POST /conciliacao/golpe', 'MarcarGolpeDto', ['lancamentoId']],
    [() => apiConciliacao.marcarGolpe('p1', { devolvidoEm: '2026-12-19' }), 'POST /conciliacao/golpe', 'MarcarGolpeDto', ['devolvidoEm']],
    [() => apiConciliacao.desmarcarGolpe(visto), 'POST /conciliacao/golpe/desfazer', 'DesmarcarGolpeDto', []],
    [() => apiConciliacao.classificar('x1', 'pix_cliente', true), A_DO_BANCO, 'ClassificarLancamentoDto', ['tipo', 'lembrar']],
    [() => apiConciliacao.fechar('2026-11', visto.versao, pin), 'POST /conciliacao/meses/:mes/fechar', 'FecharMesDto', []],
    [() => apiConciliacao.reabrir('2026-11', 'o iFood devolveu', pin), 'POST /conciliacao/meses/:mes/reabrir', 'ReabrirMesDto', []],
    [() => apiConciliacao.salvarTaxa(aTaxa, null), 'POST /conciliacao/taxas', 'SalvarTaxaDto', []],
    [() => apiConciliacao.salvarTaxa(aTaxa, new File(['%PDF-1.7'], 'contrato.pdf')), 'POST /conciliacao/taxas', 'SalvarTaxaDto', ['file']],
    [() => apiConciliacao.salvarAjustes(c.corpoDosAjustes(naTela, ['diasDeEspera'], null)), 'PUT /conciliacao/ajustes', 'SalvarAjustesDto', ['diasDeEspera']],
    [() => apiConciliacao.salvarAjustes(c.corpoDosAjustes(naTela, chavesDosAjustes, { resumoPara: 'a@exemplo.example', pin })), 'PUT /conciliacao/ajustes', 'SalvarAjustesDto', [...chavesDosAjustes, 'resumoPara', 'pin']],
    [() => apiConciliacao.salvarAjustes(c.corpoDosAjustes(naTela, [], { resumoPara: 'b@exemplo.example', pin })), 'PUT /conciliacao/ajustes', 'SalvarAjustesDto', ['resumoContadora', 'resumoPara', 'pin']],
  ];
  const doBancoDto = join(modulos, 'banco-repasses', 'dto', 'classificar-lancamento.dto.ts');
  const caminho = (rota) => new RegExp(`^${rota.replace(/^\w+ /, '').replace(/:(id|mes)/g, '[^/?]+')}/?$`);
  for (const [chamar, rota, classe, opcionais] of CASOS) {
    chamadas.length = 0;
    await chamar();
    assert.equal(chamadas.length, 1, `${rota}: uma chamada`);
    const [{ metodo, url, corpo, loja }] = chamadas;
    assert.ok(rota === A_DO_BANCO || rotas.includes(rota), `${rota} existe na porta`);
    assert.equal(metodo, rota.split(' ')[0], `${rota}: o método`);
    // O mês é da empresa: para o presidente, a loja do alto do app não vai em nenhuma chamada daqui (CN-2).
    assert.equal(loja, null, `${rota}: sem a loja do alto`);
    const [semConsulta, consulta] = url.split('?');
    assert.match(semConsulta, caminho(rota), `${rota}: o caminho`);
    if (!classe) {
      assert.ok(!consulta && Object.keys(corpo ?? {}).length === 0, `${rota}: não leva nada`);
      continue;
    }
    const campos = { ...camposDoDto(rota === A_DO_BANCO ? doBancoDto : dto, classe), ...(classe === 'SalvarTaxaDto' ? { file: false } : {}) };
    const mandados = consulta ? [...new URLSearchParams(consulta).keys()] : Object.keys(corpo);
    const obrigatorios = Object.keys(campos).filter((k) => campos[k]);
    assert.deepEqual(ordenada(mandados), ordenada([...obrigatorios, ...opcionais]), `${rota}: os campos que vão e os de ${classe}`);
    for (const k of opcionais) assert.equal(campos[k], false, `${classe}.${k} é opcional`);
  }
  assert.deepEqual(ordenada(new Set(CASOS.map(([, rota]) => rota).filter((r) => r !== A_DO_BANCO))), ordenada(rotas), 'as rotas da porta e as desta tabela');
  assert.deepEqual(Object.keys(apiConciliacao).filter((nome) => !CASOS.some(([chamar]) => String(chamar).includes(`apiConciliacao.${nome}(`))), [], 'as chamadas do cliente que ninguém conferiu');
  // O gerente é da loja dele: para ele, a loja do alto vai.
  mudar('gerente');
  chamadas.length = 0;
  await apiConciliacao.taxas({});
  assert.equal(chamadas[0].loja, 'loja-do-topo', 'o gerente leva a loja em uso');

  // ── Os valores dos corpos ──
  assert.deepEqual(aTaxa, { unidadeId: 'l1', forma: 'credito', quemCobra: 'Maquininha A', taxaCentesimos: '249', prazoDias: '1', valeDesde: '2026-12-01', versao: visto.versao, pin });
  assert.deepEqual(c.corpoDosAjustes({ ...naTela, lembrarFecharDia: 'nao', avisarTaxa: false, diasDeEspera: '7' }, ['lembrarFecharDia', 'avisarTaxa', 'diasDeEspera'], null), { lembrarFecharDia: null, avisarTaxa: false, diasDeEspera: 7 }, 'só o que mudou, no tipo da porta');
  assert.deepEqual(c.corpoDosAjustes(naTela, [], { resumoPara: 'b@exemplo.example', pin }), { resumoContadora: true, resumoPara: 'b@exemplo.example', pin }, 'confirmar o endereço novo vai junto do ligado');
  assert.deepEqual(chavesDosAjustes, Object.keys(R.ajustes.ajustes), 'cada ajuste do servidor tem o controle dele');
  assert.equal(c.enderecoMudou(R['ajustes · o endereço mudou']), true);
  assert.equal(c.enderecoMudou(R['salvar ajustes · com o PIN']), false);
  assert.equal(c.enderecoMudou(R.ajustes), false, 'desligado, não há o que confirmar');

  // ── Os números que a pessoa digita ──
  for (const [texto, valor] of [['2,49', 249], ['2.49', 249], [' 2,49% ', 249], ['3', 300], ['0', 0], ['100', 10_000], ['0,5', 50], ['', null], ['-1', null], ['2,499', null], ['100,01', null], ['abc', null], ['1e2', null]])
    assert.equal(c.lerTaxa(texto), valor, `"${texto}"`);
  for (const x of [0, 5, 50, 249, 1000, 10_000]) assert.equal(c.lerTaxa(c.taxaNoCampo(x)), x, `${x}: a taxa volta igual do campo`);
  assert.equal(c.faltaNoCombinado(doCombinado), null);
  assert.equal(c.faltaNoCombinado({ ...doCombinado, quemCobra: ' ' }), 'Diga quem cobra.');
  assert.match(c.faltaNoCombinado({ ...doCombinado, taxa: '101' }), /de 0 a 100/);
  for (const dias of ['', '61', '-1', '1.5']) assert.match(c.faltaNoCombinado({ ...doCombinado, dias }), /de 0 a 60/, `prazo "${dias}"`);
  assert.match(c.faltaNoCombinado({ ...doCombinado, desde: '' }), /desde quando/);
  assert.match(c.oQueADataMuda('2026-12-01', '2026-12-23'), /são conferidos de novo/);
  assert.match(c.oQueADataMuda('2027-01-10', '2026-12-23'), /^Começa em 10\/01\/2027\. Até lá/);

  // ── O dinheiro e as datas ──
  assert.equal(semNbsp(c.emReais(-377_823)), '−R$ 3.778,23');
  assert.equal(semNbsp(c.emReais(5)), 'R$ 0,05');
  assert.equal(semNbsp(c.emReais(100_000_000)), 'R$ 1.000.000,00');
  assert.equal(c.emPorcento(249), '2,49%');
  assert.equal(c.diaComSemana('2026-12-22', '2026-12-23'), 'terça, 22/12');
  assert.equal(c.diaComSemana('2025-12-22', '2026-12-23'), 'segunda, 22/12/2025', 'o dia de outro ano diz o ano');
  assert.equal(c.nomeDoMes('2025-11', '2026-12-23'), 'novembro de 2025');
  assert.equal(c.ultimoDia('2028-02'), '2028-02-29');
  assert.equal(c.mesAnterior('2027-01'), '2026-12');
  assert.deepEqual(c.mesesDasTaxas('2027-02-03', null), ['2027-02', '2027-01', '2026-12', '2026-11', '2026-10', '2026-09']);
  assert.deepEqual(c.mesesDasTaxas('2026-12-23', '2025-03').pop(), '2025-03', 'o mês do endereço também se escolhe');
  assert.equal(c.fraseDoQueFalta([{ loja: 'Loja Centro', de: '2026-12-23', ate: '2026-12-31' }], '2026-12-23'), 'Falta o extrato de 23 a 31/12: Loja Centro.');
  assert.equal(c.fraseDoQueFalta([{ loja: 'Loja Centro', de: '2026-12-31', ate: '2026-12-31' }], '2026-12-23'), 'Falta o extrato de 31/12: Loja Centro.');
  assert.equal(c.fraseDoQueFalta([], '2026-12-23'), 'O extrato cobre o mês inteiro.');

  // ── As respostas de verdade passam pelas regras: nada sai "undefined", "null" ou "NaN", e a conta da gaveta fecha ──
  const quando = () => 'hoje, 08:15';
  const limpo = (x, onde) => {
    const texto = JSON.stringify(x);
    assert.doesNotMatch(texto, /undefined|NaN|\bnull\b(?! *[,}\]])|\[object/, `${onde}: ${texto}`);
    return x;
  };
  const meses = doTipo('mês');
  const recebiveis = doTipo('recebível');
  const taxas = doTipo('taxas');
  assert.ok(meses.length >= 9 && recebiveis.length >= 20 && taxas.length >= 5, 'achei as respostas gravadas');
  for (const k of meses) {
    const m = R[k];
    limpo([c.fraseDaLeitura(m.leitura, m.lojas, m.hoje, quando), c.tituloDoMes(m), c.fraseDaConta(m)], k);
    assert.equal(m.conta.deviaCentavos + m.conta.diferencaCentavos, m.conta.caiuCentavos, `${k}: devia + diferença = caiu`);
    assert.equal(m.conta.partes.reduce((t, p) => t + p.centavos, 0) + m.conta.diferencaCentavos, 0, `${k}: as partes somam a diferença`);
    for (const b of c.barrasDoCanal(m.canais)) assert.ok(b.devia >= 0 && b.devia <= 100 && b.caiu >= 0 && b.caiu <= 100, `${k}: a barra cabe`);
    for (const l of m.lista.itens) {
      const ate = c.extratoDaLoja(m.leitura.contas, l.unidadeId);
      for (const celula of [c.celulaDevia(l, m.hoje), c.celulaCaiu(l, ate, m.hoje), c.celulaDiferenca(l)]) {
        limpo(celula.valor, `${k}, ${l.nome}`);
        if (celula.apoio !== null) limpo(celula.apoio, `${k}, ${l.nome}`);
      }
      assert.doesNotMatch(c.nomeDaLinha(l), /, ,|^,|,$/, 'o nome da linha não tem parte vazia');
    }
  }
  const botoesDe = {};
  for (const k of recebiveis) {
    const r = R[k];
    const botoes = c.botoesDoRecebivel(r);
    botoesDe[k.replace('recebível · ', '')] = botoes.map((b) => b.rotulo);
    const principais = botoes.filter((b) => b.principal);
    assert.ok(principais.length <= 1, `${k}: um botão principal só`);
    if (principais.length) assert.equal(botoes[botoes.length - 1].principal, true, `${k}: o principal por último`);
    const conta = c.contaDoRecebivel(r);
    for (const p of conta) limpo([p.rotulo, p.apoio ?? '', p.valor], k);
    const linha = (rotulo) => conta.filter((p) => p.rotulo === rotulo).map((p) => p.valor);
    if (r.linha.deviaCentavos !== null) {
      const [devia] = linha('Devia cair');
      assert.equal(devia, r.linha.deviaCentavos, `${k}: o que devia cair`);
      const antes = conta.slice(0, conta.findIndex((p) => p.rotulo === 'Devia cair'));
      if (antes.length) assert.equal(antes.reduce((t, p) => t + p.valor, 0), devia, `${k}: a venda menos os descontos é o que devia cair`);
      const caiu = [...linha('Caiu'), ...linha('Saiu')].filter((v) => typeof v === 'number').reduce((t, v) => t + v, 0);
      assert.equal(caiu, r.linha.caiuCentavos, `${k}: o que caiu`);
      if (r.linha.situacao !== 'caminho') assert.equal(devia + linha('Diferença')[0], caiu, `${k}: devia + diferença = caiu`);
    }
    for (const x of c.paraTirar(r)) limpo(x.texto, k);
  }
  for (const k of taxas) {
    const t = R[k];
    limpo([c.fraseDaLeituraDasTaxas(t, quando), c.mesDasTaxas(t), c.resumoDasTaxas(t)], k);
    if (!t.veValores) {
      assert.doesNotMatch(JSON.stringify([c.resumoDasTaxas(t), t.itens]), /R\$|%/, `${k}: sem a permissão, nem reais nem taxa`);
      continue;
    }
    for (const i of t.itens) for (const celula of [c.celulaCombinado(i), c.celulaCobrado(i)]) limpo(celula.valor, `${k}, ${i.nome}`);
  }

  // ── Os botões da gaveta: só o que o servidor devolveu ──
  assert.deepEqual(botoesDe.retido, ['Reconheço', 'Não reconheço']);
  // A 99 também retém: o texto e o primeiro passo dizem o nome dela, e não o do iFood.
  const doRetido = (canal) => [c.nomeDoTexto({ situacao: 'retido', canal }), c.passosDeQuemNaoReconhece(canal)[0].passo];
  assert.deepEqual(doRetido('ifood'), ['O texto para o iFood', 'Ligue para o iFood pelo telefone do Portal do Parceiro']);
  assert.deepEqual(doRetido('99'), ['O texto para a 99', 'Fale com a 99 pelo canal oficial']);
  assert.equal(c.nomeDoTexto({ situacao: 'naocaiu', canal: '99' }), 'Perguntar à 99');
  assert.deepEqual(botoesDe.golpe.map(semNbsp), ['Aceitar a perda', 'Contestar a devolução']);
  assert.deepEqual(botoesDe['não caiu'], ['Aceitar que não vem', 'Perguntar à 99']);
  assert.deepEqual(botoesDe['acima'].map(semNbsp), ['Ver a taxa', 'Aceitar R$ 9,00', 'Texto para a maquininha']);
  assert.deepEqual(botoesDe.prazo, ['Ver a taxa', 'Ciente do prazo', 'Perguntar à operadora']);
  assert.deepEqual(botoesDe['sem venda'], ['Isso é o quê?']);
  for (const k of ['falta o relatório', 'a caminho', 'bateu', 'dinheiro']) assert.deepEqual(botoesDe[k], [], `${k}: nada a fazer`);
  // "Ver a taxa" acha a linha da forma do recebível, também quando a chave não é a mesma.
  for (const k of ['acima', 'prazo']) assert.ok(c.taxaDoRecebivel(R.taxas.itens, R[`recebível · ${k}`].linha.chave), `${k}: a taxa dele está na lista`);

  // ── A busca e a situação das taxas ──
  const itens = R.taxas.itens;
  assert.equal(c.filtrarTaxas(itens, { busca: '', situacao: 'todas' }).vistos.length, itens.length);
  assert.ok(c.filtrarTaxas(itens, { busca: 'REFEICAO', situacao: 'todas' }).vistos.every((t) => /refeição/i.test(t.nome)), 'sem acento e sem maiúscula');
  assert.equal(c.filtrarTaxas(itens, { busca: '', situacao: 'acima' }).vistos.length, 1);

  // ── Os endereços vão e voltam; o que não serve é ignorado ──
  const chave = R['recebível · golpe'].linha.chave;
  const volta = (endereco) => endereco.split('?')[1] ?? '';
  assert.deepEqual(c.lerEnderecoDoBanco(volta(c.enderecoDoBanco('conciliacao', { mes: '2026-12', recebivel: chave }))), { aba: 'conciliacao', mes: '2026-12', recebivel: chave });
  assert.equal(c.enderecoDoBanco(), '/financeiro/banco');
  assert.deepEqual(c.lerEnderecoDoBanco(volta(c.enderecoDoBanco('extrato'))), { aba: 'extrato', mes: null, recebivel: null });
  assert.deepEqual(c.lerEnderecoDoBanco('aba=<b>&mes=2026-13&recebivel=a b'), { aba: 'conciliacao', mes: null, recebivel: null });
  assert.deepEqual(c.lerEnderecoDasFormas(volta(c.enderecoDasFormas('taxas', { mes: '2026-11', recebivel: chave }))), { aba: 'taxas', mes: '2026-11', recebivel: chave });
  assert.equal(c.enderecoDasFormas('formas'), '/formas-pagamento');

  // ── Os arquivos das telas ──
  const pasta = join(front, 'components', 'conciliacao');
  const cartaoDoContador = join(front, 'components', 'pessoas', 'desligamento-card.tsx');
  const telas = [lib, join(front, 'lib', 'api-conciliacao.ts'), ...readdirSync(pasta).map((a) => join(pasta, a))];
  const servidor = [
    ...readdirSync(porta).filter((a) => a.endsWith('.ts') && !a.includes('spec')).map((a) => ler(join(porta, a))),
    ler(join(modulos, 'mister', 'mister-aprovacao.service.ts')),
  ].join('\n');
  // Cada recusa que a tela trata pelo código é uma que o servidor manda.
  const daTela = new Set(['INTERNAL_ERROR', 'NETWORK', 'AUTH_UNAUTHENTICATED', 'MUITAS_CHAMADAS']);
  const codigos = new Set([...c.PEDE_RELER, ...telas.flatMap((t) => [...ler(t).matchAll(/'([A-Z]{2,}(?:_[A-Z]+)+)'/g)].map((m) => m[1]))].filter((x) => !daTela.has(x)));
  assert.ok(codigos.size >= 18, 'achei os códigos que a tela trata');
  for (const code of codigos) assert.ok(new RegExp(`['"]${code}['"]`).test(servidor), `o servidor manda ${code}`);
  for (const t of [...telas, cartaoDoContador]) {
    const texto = ler(t);
    const nome = t.slice(front.length + 1);
    // Nenhum botão paga, transfere, antecipa nem contesta pela pessoa (CN-14).
    assert.doesNotMatch(texto, /(>|'|"|`)\s*(Pagar|Pague|Transferir|Antecipar|Mandar o Pix|Enviar o Pix|Enviar a contestação)( agora| com o PIN)?\s*(<|'|"|`)/, `${nome}: nenhum botão que move dinheiro`);
    // V54: o PIN nunca vai em campo de senha nem em `prompt` (o PC da loja é de todos).
    assert.doesNotMatch(texto, /type=["{']+password|window\.prompt/, `${nome}: o PIN fora de campo de senha`);
    // V46: o "hoje" sai do `hojeNaLoja()`.
    assert.doesNotMatch(texto, /toISOString\(\)\.slice\(0, 10\)/, `${nome}: o dia da loja`);
    // O travessão fica fora dos textos; sozinho, ele é o "não se sabe" de uma célula.
    if (t !== cartaoDoContador)
      for (const [i, linha] of texto.split('\n').entries()) if (!/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(linha)) assert.doesNotMatch(linha.replace(/'—'/g, '').replace(/\/\*\*?.*?\*\//g, ''), /—/, `${nome}:${i + 1}: sem travessão no texto`);
  }
  // ── O Mister (CN5): os botões que ele cita são os da gaveta, e o link dele abre no recebível ──
  const pastaDoMister = join(modulos, 'mister');
  const doMister = readdirSync(pastaDoMister).filter((a) => a.includes('recebiveis') && a.endsWith('.ts') && !a.includes('spec')).map((a) => ler(join(pastaDoMister, a)));
  assert.ok(doMister.length >= 7, 'achei os arquivos da conciliação no Mister');
  for (const botao of ['Reconheço', 'Não reconheço', 'Ciente do prazo']) {
    assert.ok(doMister.some((t) => t.includes(`"${botao}"`)), `o Mister cita "${botao}"`);
    assert.ok(ler(lib).includes(`'${botao}'`), `a gaveta tem o botão "${botao}"`);
  }
  const rotaDoAviso = funcaoDe(join(pastaDoMister, 'mister-avisos-recebiveis.ts'), 'rotaDaConciliacao');
  const ondeAbre = (d) => {
    const [caminho, busca] = rotaDoAviso(d).split('?');
    assert.equal(caminho, c.enderecoDoBanco('extrato').split('?')[0], 'o link abre em Banco e repasses');
    return c.lerEnderecoDoBanco(busca);
  };
  for (const k of recebiveis) assert.deepEqual(ondeAbre({ assunto: 'taxa', mes: '2026-12', recebivel: R[k].linha.chave }), { aba: 'conciliacao', mes: '2026-12', recebivel: R[k].linha.chave }, k);
  assert.deepEqual(ondeAbre({ assunto: 'bateu', mes: '2026-11' }), { aba: 'conciliacao', mes: '2026-11', recebivel: null });
  assert.deepEqual(ondeAbre({ assunto: 'extrato' }), { aba: 'extrato', mes: null, recebivel: null });

  // V65: cada caminho de menu escrito nos textos existe com esse nome.
  const menu = ler(join(front, 'components', 'app-shell', 'shell.tsx'));
  const temNoMenu = (...nomes) => nomes.every((n) => menu.includes(`label: '${n}'`));
  const ONDE = {
    'Financeiro › Formas de pagamento': () => temNoMenu('Formas de pagamento') && menu.includes("'Financeiro'"),
    'Financeiro › Formas de pagamento › Taxas do mês': () => temNoMenu('Formas de pagamento') && ler(join(pasta, 'abas-das-formas.tsx')).includes("label: 'Taxas do mês'"),
    'Financeiro › Banco e repasses': () => temNoMenu('Banco e repasses'),
    'Financeiro › Banco e repasses › Conciliação': () => temNoMenu('Banco e repasses') && c.ROTULO_DA_ABA.conciliacao === 'Conciliação',
    'Financeiro › Banco e repasses › Ajustes': () => temNoMenu('Banco e repasses') && c.ROTULO_DA_ABA.ajustes === 'Ajustes',
    'Financeiro › Banco e repasses › Extrato': () => temNoMenu('Banco e repasses') && c.ROTULO_DA_ABA.extrato === 'Extrato',
    // É ali que o PIN de aprovação se cria.
    'Mister › Pessoas': () => temNoMenu('Mister') && ler(join(front, 'app', 'mister', 'page.tsx')).includes("pessoas: 'Pessoas'") && ler(join(front, 'components', 'mister', 'pessoas.tsx')).includes('<CartaoDoPinDeAprovacao'),
    'Delivery › Gestão do catálogo › Taxas e margem': () => temNoMenu('Gestão do catálogo') && ler(join(front, 'app', 'catalogo', 'page.tsx')).includes('Taxas e margem'),
    'Pessoas › Gerenciamento de ponto › Desligamento de colaborador': () => temNoMenu('Gerenciamento de ponto') && ler(cartaoDoContador).includes('Desligamento de colaborador'),
  };
  const citados = new Set();
  for (const texto of [...[...telas, cartaoDoContador].map(ler), servidor, ...doMister])
    for (const linha of texto.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)))
      for (const [achado] of linha.matchAll(/(Financeiro|Cadastros|Mister|Pessoas|Delivery|Configurações) › [A-ZÀ-Ú][^."'`<>,;:()&{}]*/g)) citados.add(achado.trim());
  assert.ok(citados.size >= 4, 'achei os caminhos citados');
  for (const x of citados) {
    const conhecido = Object.keys(ONDE).filter((k) => x === k || x.startsWith(`${k} `)).sort((a, b) => b.length - a.length)[0];
    assert.ok(conhecido, `"${x}" não está nos caminhos que esta conferência conhece`);
    assert.ok(ONDE[conhecido](), `"${conhecido}" existe no menu com esse nome`);
  }

  console.log(`check:conciliacao ok (${CASOS.length} chamadas contra ${rotas.length} rotas, ${meses.length + recebiveis.length + taxas.length} respostas do servidor, ${codigos.size} recusas, ${citados.size} caminhos de menu)`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
