// Confere o pacote do contador (`src/lib/pacote-contador.ts`, os dois clientes dele, Financeiro › Pacote do contador e a página do escritório em
// `/k/<endereço>`; protótipo `regem-pacote-do-contador`, PC-1 a PC-13, mig 631): as listas, os rótulos, os limites e as conferências da tela
// contra os da porta (V74); cada resposta gravada do servidor contra o tipo que a tela lê (ERR-1919), e a do gerente sem nada que não seja da
// loja dele (V130); cada chamada dos clientes contra a rota e o DTO dela (V100, V158), com a sessão da página só no cabeçalho; o nome de cada
// ação na Auditoria; os códigos de recusa que a tela trata; os caminhos de menu (V65); e o que a página do escritório não pode ter.
// Uso: npm run check:pacote-contador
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
const porta = join(modulos, 'pacote-contador');
const tmp = mkdtempSync(join(tmpdir(), 'check-pacote-contador-'));

const ler = (arquivo) => readFileSync(arquivo, 'utf8');
const fonteDe = (arquivo) => ts.createSourceFile(arquivo, ler(arquivo), ts.ScriptTarget.ES2022, true);
const emJs = (texto) => ts.transpileModule(texto, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const ordenada = (l) => [...l].sort();
const semComentario = (texto) => texto.replace(/\/\*[\s\S]*?\*\//g, '').split(/\r?\n/).map((l) => l.replace(/(^|\s)\/\/.*$/, '')).join('\n');

/** Compila um arquivo de `src/lib` para a pasta temporária. Os vizinhos dele já têm de estar lá. */
const compilar = (nome) => writeFileSync(join(tmp, `${nome}.mjs`), emJs(ler(join(front, 'lib', `${nome}.ts`))).replace(/from '\.\/([\w-]+)'/g, "from './$1.mjs'"));
const abrir = (nome) => import(pathToFileURL(join(tmp, `${nome}.mjs`)).href);

/** Declarações do topo de arquivos do servidor, que juntas só dependem umas das outras e do que vier em `escopo`. Devolve todas, pelo nome. */
function doServidor(escopo, ...deCada) {
  const nomes = deCada.flatMap(([, ...quais]) => quais);
  const texto = deCada.flatMap(([arquivo, ...quais]) => {
    const achadas = new Map();
    fonteDe(arquivo).forEachChild((n) => {
      const nome = ts.isFunctionDeclaration(n) ? n.name?.text : ts.isVariableStatement(n) ? n.declarationList.declarations[0].name.getText() : null;
      if (quais.includes(nome)) achadas.set(nome, n.getText().replace(/^export /, ''));
    });
    assert.deepEqual(ordenada(achadas.keys()), ordenada(quais), `as declarações em ${arquivo}`);
    return [...achadas.values()];
  });
  return new Function(...Object.keys(escopo), `${emJs(texto.join('\n'))}; return { ${nomes.join(', ')} };`)(...Object.values(escopo));
}

/** Compara um valor com um tipo do arquivo, por dentro (o que falta, o que sobra e o que é de outro tipo), e lê os textos de uma união. */
function tiposDe(arquivo) {
  const programa = ts.createProgram([arquivo], {
    strict: true, noEmit: true, types: [], target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, skipLibCheck: true,
  });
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
  return { comparar: (valor, nome, onde) => diferencas(valor, doNome(nome), onde), opcoes: (nome) => ordenada(doNome(nome).types.map((t) => t.value)) };
}

/** Os campos de cada DTO do arquivo, com os da classe de que ele herda (`{ classe: { campo: obrigatório? } }`), e o texto de cada classe. */
function dtosDe(arquivo) {
  const dtos = {};
  const textos = {};
  fonteDe(arquivo).forEachChild((n) => {
    if (!ts.isClassDeclaration(n)) return;
    const mae = n.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]?.expression.getText();
    const campos = { ...(mae ? dtos[mae] : {}) };
    for (const m of n.members) if (ts.isPropertyDeclaration(m)) campos[m.name.getText()] = !m.questionToken;
    dtos[n.name.text] = campos;
    textos[n.name.text] = n.getText();
  });
  return { dtos, textos };
}
/** As rotas de um controlador, "MÉTODO /caminho". */
function rotasDe(arquivo) {
  const texto = ler(arquivo);
  const base = /@Controller\('([^']+)'\)/.exec(texto)[1];
  return [...texto.matchAll(/@(Get|Post|Put|Patch|Delete)\((?:'([^']*)')?\)/g)].map(([, m, c]) => `${m.toUpperCase()} /${base}${c ? `/${c}` : ''}`);
}

try {
  const lib = join(front, 'lib', 'pacote-contador.ts');
  // O `api.ts` de verdade lê o navegador inteiro: aqui basta o que os clientes usam dele.
  writeFileSync(
    join(tmp, 'api.mjs'),
    `export class ApiError extends Error { constructor(e) { super(e.message); Object.assign(this, e); } }
export const MSG_MUITAS_CHAMADAS = 'muitas'; export const apiBase = () => ''; export const clearToken = () => {}; export const getJwt = () => null;
export const getUnidadeAtual = () => 'loja-do-topo';`,
  );
  writeFileSync(join(tmp, 'anexo-do-servidor.mjs'), 'export const nomeDoAnexo = () => null;');
  for (const nome of ['hoje-na-loja', 'pacote-contador', 'api-pacote-contador', 'api-pacote-publico', 'auditoria-pacote']) compilar(nome);
  const c = await abrir('pacote-contador');
  const { apiPacote } = await abrir('api-pacote-contador');
  const { apiPagina } = await abrir('api-pacote-publico');
  const { ACOES_DO_PACOTE } = await abrir('auditoria-pacote');
  const R = JSON.parse(ler(join(aqui, '..', 'roteiros', 'pacote-contador-respostas.json')));
  const DO_AVULSO = JSON.parse(ler(join(aqui, '..', 'roteiros', 'papel-avulso-respostas.json')));
  const dto = join(porta, 'dto', 'pacote.dto.ts');
  const { dtos: DTOS, textos: CLASSES } = dtosDe(dto);
  const { comparar, opcoes } = tiposDe(lib);

  // ── V74: as listas, os rótulos e os limites da tela são os da porta ──
  const s = doServidor(
    {},
    [join(porta, 'pacote.partes.ts'), 'PARTES', 'CUIDA', 'REGIMES', 'O_QUE_CUIDA', 'SITUACOES', 'ROTULO', 'PARTE'],
    [join(porta, 'pacote.prazos.ts'), 'DIAS_DE_MONTAR', 'VALIDADES', 'COBRANCAS'],
    [join(porta, 'pacote.meses.ts'), 'FILTROS_DOS_MESES'],
    [join(porta, 'pacote.pessoas.ts'), 'PESSOAS_NO_MAXIMO'],
    [join(porta, 'pacote.volta.ts'), 'TIPOS_DA_VOLTA', 'nomeParaBaixar', 'ARQUIVOS_POR_VEZ', 'MEGAS_POR_ARQUIVO'],
  );
  for (const [tipo, daPorta] of [['ParteId', s.PARTES], ['Cuida', s.CUIDA], ['Situacao', s.SITUACOES], ['Lado', new Set(Object.values(s.PARTE).map((p) => p.lado))], ['FiltroDosMeses', s.FILTROS_DOS_MESES], ['TipoDaVolta', s.TIPOS_DA_VOLTA]])
    assert.deepEqual(opcoes(tipo), ordenada(daPorta), `${tipo}: as opções da porta`);
  assert.deepEqual(c.SITUACOES.map((x) => [x.situacao, x.rotulo]), s.SITUACOES.map((x) => [x, s.ROTULO[x].filtro]), 'as situações, na ordem e com o rótulo da porta');
  assert.deepEqual(c.MESES.map((x) => x.filtro), [...s.FILTROS_DOS_MESES], 'os filtros dos meses, na ordem da porta');
  assert.deepEqual(c.DO_QUE_CUIDA, s.O_QUE_CUIDA, 'do que cada pessoa cuida, nas palavras do servidor');
  assert.deepEqual(c.CUIDAS.map((x) => x.v), [...s.CUIDA], 'as opções de "Cuida de"');
  assert.deepEqual(c.DIAS_DE_MONTAR.map((x) => Number(x.v)), [...s.DIAS_DE_MONTAR], 'os dias de montar');
  assert.deepEqual(c.COBRANCAS.map((x) => x.v), [...s.COBRANCAS], 'as cobranças');
  assert.deepEqual(c.REGIMES.map((x) => x.v), [...s.REGIMES], 'os regimes');
  assert.deepEqual(c.VALIDADES.map((x) => [Number(x.v), x.rotulo]), s.VALIDADES.map((x) => [x, `${x} dias`]), 'as validades');
  assert.equal(c.PESSOAS_NO_MAXIMO, s.PESSOAS_NO_MAXIMO, 'quantas pessoas cabem');
  // Tudo o que o escritório manda fica em PDF, e é com este nome que se baixa.
  for (const n of ['das.pdf', 'DAS.PDF', 'foto.jpg', 'foto.JPEG', 'foto.png', 'sem nome', 'das.pdf.png', 'nota.xml']) assert.equal(c.nomeDoPdf(n), s.nomeParaBaixar(n), `"${n}": o nome de quem baixa`);

  const numero = (texto, qual) => Number((qual.exec(texto) ?? assert.fail(`não achei ${qual}`))[1]);
  const maisDe = (classe, campo) => numero(CLASSES[classe], new RegExp(`MaxLength\\((\\d+)[^\\n]*\\n\\s*${campo}[?!]:`));
  const dasPessoas = ler(join(porta, 'pacote.pessoas.ts'));
  assert.deepEqual(
    c.LIMITES,
    {
      nome: numero(dasPessoas, /daPessoa\(v, (\d+)\)/), email: numero(dasPessoas, /email\.length > (\d+)/), whatsapp: maisDe('DaPessoaDto', 'whatsapp'), busca: maisDe('ConsultaDoMesDto', 'busca'),
      cobranca: maisDe('CobrarDto', 'texto'), resposta: maisDe('ResponderDto', 'texto'), pergunta: maisDe('PerguntarDto', 'texto'), motivo: maisDe('DevolverDto', 'motivo'),
    },
    'os limites da porta',
  );

  // ── As conferências e as palavras que os dois lados repetem dizem o mesmo ──
  const recusa = (msg) => new Error(msg);
  const doContato = doServidor(
    { recusa, daPessoa: (v, max) => String(v).replace(/\s+/g, ' ').trim().slice(0, max) },
    [join(modulos, 'compras', 'pedido-texto.ts'), 'telefoneParaWhatsapp', 'emailParaEnvio'],
    [join(porta, 'pacote.pessoas.ts'), 'lerNome', 'lerEmail', 'lerWhatsapp', 'oQueMuda', 'mudaOContato', 'pedePin'],
  );
  const aceita = (conferir, v) => {
    try {
      conferir(v);
      return null;
    } catch (e) {
      return e.message;
    }
  };
  const EXEMPLOS = {
    nome: ['', ' ', 'R', ' R ', 'Rita', 'Rita Moraes'],
    email: ['', 'rita', 'rita@', 'rita@casa', 'a@b.c', 'ab@c.d', ' rita@contabilhorizonte.exemplo ', 'rita@contabil horizonte.exemplo', 'a@b.exemplo,c@d.exemplo', `${'r'.repeat(150)}@casa.exemplo`, `${'r'.repeat(140)}@casa.exemplo`],
    whatsapp: ['', '5555-0142', '21 5555-0142', '(21) 95555-0142', '021 5555-0142', '55 21 5555-0142', '5521955550142', '+351 912 345 678', '+1 212 555 0142', '+123', '+12345678', '99 21 5555-0142', '215555014', '1234567890123456'],
  };
  for (const [campo, conferir] of [['nome', doContato.lerNome], ['email', doContato.lerEmail], ['whatsapp', doContato.lerWhatsapp]])
    for (const v of EXEMPLOS[campo]) assert.equal(c.problemaDoCampo(campo, v), aceita(conferir, v), `${campo} "${v}": a mesma resposta da porta`);

  const envio = doServidor({ recusa, conflito: recusa, quantos: String }, [join(porta, 'pacote.envio.ts'), 'conferirOEnviar']);
  for (const escrito of ['', 'enviar', 'enviar 10', ' ENVIAR  10 ', 'Enviar 9', 'enviar 010', 'enviar 10 partes', '10', 'enviar10'])
    assert.equal(c.confereOEnviar(escrito, 'enviar 10'), aceita((v) => envio.conferirOEnviar(v, 10), escrito) === null, `"${escrito}": o "enviar" e o número da porta`);

  const palavras = doServidor(
    {},
    [join(back, 'common', 'horario-da-data.ts'), 'diaDaSemanaDe', 'diaCurto'],
    [join(back, 'common', 'data.ts'), 'FUSO_OPERACAO', 'FUSO', 'dataNoFuso', 'horaNoFuso'],
    [join(modulos, 'governo', 'governo.textos.ts'), 'DIAS', 'diaBr', 'diaEscrito'],
    [join(modulos, 'fiscal-conferencia', 'fiscal-conferencia.textos.ts'), 'nomes'],
    [join(porta, 'pacote.textos.ts'), 'milhar', 'quantos', 'quandoFoi', 'soONome', 'comoChamarCada'],
  );
  for (const dia of ['2027-01-04', '2026-12-31', '2028-02-29', '2027-03-07'])
    for (const hoje of ['2027-01-04', '2026-12-27']) assert.equal(c.diaEscrito(dia, hoje), palavras.diaEscrito(dia, hoje), `${dia}, visto em ${hoje}`);
  // Perto da meia-noite, o dia é o da loja, e não o de Greenwich.
  for (const em of ['2027-01-04T12:00:03.450Z', '2027-01-04T02:59:59.000Z', '2027-01-04T03:00:00.000Z', '2026-12-31T23:30:00.000Z']) assert.equal(c.quandoFoi(em, '2027-01-04'), palavras.quandoFoi(new Date(em), '2027-01-04'), em);
  for (const n of [0, 1, 2, 1234]) assert.equal(c.quantos(n, 'parte', 'partes'), palavras.quantos(n, 'parte', 'partes'), String(n));
  for (const l of [[], ['Rita'], ['Rita', 'Paulo'], ['Rita', 'Paulo', 'Ivo'], ['Rita', 'Paulo', 'Ivo', 'Ana']]) assert.equal(c.emLista(l), palavras.nomes(l), l.join('+'));
  const xaras = [{ id: '1', nome: 'Rita Moraes' }, { id: '2', nome: 'Ríta Prado' }, { id: '3', nome: ' Paulo Siqueira ' }];
  for (const l of [xaras, xaras.slice(1), [xaras[0], { ...xaras[0] }]]) for (const { id } of l) assert.equal(c.comoChamarCada(l)(id), palavras.comoChamarCada(l)(id), `como chamar ${id}`);

  // ── ERR-1919: cada resposta gravada do servidor cabe inteira no tipo que a tela lê, sem faltar nem sobrar campo ──
  const cada = (x) => Object.entries(x);
  /** [os nomes, o tipo, o que comparar em cada um: pares de nome e valor] */
  const DO_TIPO = [
    [/^mês · primeira vez · gerente$|^gerente · (?!partes)/, 'MesDoGerente'],
    [/^filtros do gerente$/, 'MesDoGerente', cada],
    [/^mês · /, 'MesDoPresidente'],
    [/^filtros do mês$/, 'MesDoPresidente', cada],
    [/^(gerente · )?partes( ·|$| )/, 'ParteNaTela', cada],
    [/^sem nota · /, 'SemNotaNaTela'],
    [/^como vê · /, 'PaginaDoEscritorio', cada],
    [/^meses · antes do primeiro$/, 'MesesNaTela'],
    [/^meses( · mudou depois)?$/, 'MesesNaTela', cada],
    [/^mês por dentro · /, 'MesPorDentro'],
    [/^meses por dentro$/, 'MesPorDentro', cada],
    [/^ajustes( ·|$)/, 'AjustesNaTela'],
    [/^feito · ajustes$/, 'AjustesGravados'],
    [/^feito · (pessoa do cadastro|pessoa nova|nome corrigido|contato trocado|códigos de novo)$/, 'RespostaDaPessoa'],
    [/^feito · (mandado( sem o número| a quem faltava)?|outro link|correção)$/, 'Mandado'],
    [/^feito · pedido à gerência$/, 'Pedida'],
    [/^feito · resposta$/, 'Respondida'],
    [/^feito · cobrança$/, 'Cobrada'],
    [/^página · contato( sem o código)?$/, 'ConferenciaNaPagina'],
    [/^página · (código|trocado|parou|esgotou|venceu(, já pediu)?)$/, 'LinkNaPagina'],
    [/^página · (código a caminho|o código não saiu)$/, 'CodigoNaPagina'],
    [/^página · (aberta( · folha)?|com a correção)$/, 'Aberta'],
    [/^página · (de volta|respondida)$/, 'PaginaAberta'],
    [/^página · (pergunta|recebi( a correção)?)$/, 'Anotado'],
    // As guias que voltam (mig 643): a página, a mesa do presidente e o que ele faz com cada arquivo.
    [/^guias · página d[oa] (fiscal|folha)$/, 'Aberta'],
    [/^guias · página /, 'PaginaAberta'],
    [/^guias · (uma chegou|umas chegaram|contracheques chegaram)$/, 'Entregou'],
    [/^guias · /, 'OQueChegou'],
    [/^guia · /, 'GuiaAberta'],
    [/^feito · guia (conferida|segurada)$/, 'Conferida', (x) => [['', x.resposta]]],
    [/^feito · (guia (devolvida|de volta)|guardada na folha)$/, 'Mexida', (x) => [['', x.resposta]]],
  ];
  /** O que a agenda de impostos responde na mesma história. */
  const DA_AGENDA = [[/^agenda · lista/, 'ListaDaAgenda'], [/^agenda · o DAS /, 'ObrigacaoAberta']];
  const agenda = tiposDe(join(front, 'lib', 'agenda-obrigacoes.ts'));
  /** O 409 traz o estado de agora, no mesmo formato da leitura. */
  const DE_AGORA = { 'o cadastro mudou': 'Sugestao', 'o mês mudou': 'MesDoPresidente', 'a pergunta mudou': 'Pergunta', 'os ajustes mudaram': 'AjustesGravados', 'a pessoa mudou': 'PessoaNaTela' };
  let comparadas = 0;
  const conferir = (nome, valor, tipo) => {
    assert.deepEqual(comparar(valor, tipo, nome).slice(0, 5), [], `${nome}: a resposta do servidor e o tipo ${tipo} da tela`);
    comparadas++;
  };
  const sobraram = {};
  for (const [nome, valor] of Object.entries(R)) {
    const daAgenda = DA_AGENDA.find(([qual]) => qual.test(nome));
    if (daAgenda) {
      assert.deepEqual(agenda.comparar(valor, daAgenda[1], nome).slice(0, 5), [], `${nome}: a resposta do servidor e o tipo ${daAgenda[1]} da tela`);
      comparadas++;
      continue;
    }
    if (nome.startsWith('recusa · ')) {
      const tipo = DE_AGORA[nome.slice('recusa · '.length)];
      assert.ok(valor.status >= 400 && valor.corpo.message && valor.corpo.code, `${nome}: diz por quê`);
      assert.equal('agora' in (valor.corpo.details ?? {}), !!tipo, `${nome}: o que vem junto`);
      if (tipo) conferir(nome, valor.corpo.details.agora, tipo);
      continue;
    }
    const achado = DO_TIPO.find(([qual]) => qual.test(nome));
    if (!achado) sobraram[nome] = Object.keys(valor);
    else for (const [dentro, x] of (achado[2] ?? ((y) => [['', y]]))(valor)) conferir(`${nome} ${dentro}`.trim(), x, achado[1]);
  }
  assert.deepEqual(sobraram, { porta: ['disponivel'], 'feito · contato conferido': ['confirmado', 'frase'], 'feito · pessoa tirada': ['removida'], 'feito · pediu outro link': ['frase'], 'feito · guia lançada': ['corpo', 'resposta'] }, 'as respostas que ninguém comparou com um tipo');
  // O papel avulso (mig 642), pela mesma página: cada estado do link, o papel aberto e o "Recebi".
  const DO_PAPEL = [
    [/^papel · (código|trocado|desfeito|parou|esgotou|venceu(, já pediu)?)$/, 'LinkDoPapel'],
    [/^papel · código a caminho$/, 'CodigoNaPagina'],
    [/^papel · aberta( · com (marcas|arquivo))?$/, 'AbertaComPapel'],
    [/^papel · de volta$/, 'PapelAberto'],
    [/^papel · recebi$/, 'AnotadoNoPapel'],
  ];
  const semTipo = [];
  for (const [nome, valor] of Object.entries(DO_AVULSO)) {
    const achado = DO_PAPEL.find(([qual]) => qual.test(nome));
    if (achado) conferir(nome, valor, achado[1]);
    else semTipo.push(nome);
  }
  assert.deepEqual(semTipo.filter((n) => !n.startsWith('recusa · ')), ['papel · pediu outro link'], 'as respostas do papel que ninguém comparou com um tipo');
  for (const n of semTipo.filter((x) => x.startsWith('recusa · '))) assert.ok(DO_AVULSO[n].status >= 400 && DO_AVULSO[n].corpo.message && DO_AVULSO[n].corpo.code, `${n}: diz por quê`);
  assert.deepEqual(new Set(Object.values(DO_AVULSO).map((v) => v.estado).filter(Boolean)), new Set(['aberta', ...opcoes('EstadoDoPapel')]), 'cada estado do link do papel tem a resposta gravada');
  assert.deepEqual(c.abertaCom(DO_AVULSO['papel · aberta']), DO_AVULSO['papel · de volta'], 'o papel que o código abre é o mesmo da leitura seguinte');
  assert.deepEqual(c.abertaCom(R['página · aberta']), R['página · de volta'], 'a página que o código abre é a mesma da leitura seguinte');
  // Antes do código, nada do assunto: nem o título, nem o prazo, nem o texto.
  for (const [n, v] of Object.entries(DO_AVULSO)) if (v.tipo === 'avulso' && v.estado !== 'aberta') assert.doesNotMatch(JSON.stringify(v), /cidente|Sofia|cozinha|resolvido/, `${n}: o link fechado não diz do que o papel fala`);
  assert.equal(c.pacoteLigado(R.porta), true);
  for (const x of [null, undefined, [], {}, { disponivel: 'true' }, { disponivel: false }]) assert.equal(c.pacoteLigado(x), false, 'fora do formato, a aba não aparece (ERR-2062)');

  // Com uma resposta fora do formato, o que o escritório mandou não aparece, e a tela continua de pé.
  for (const x of [R['guias · nada'], R['guias · chegaram']]) assert.equal(c.ehOQueChegou(x), true);
  for (const x of [null, undefined, [], {}, { guias: [] }, { guias: {}, contracheques: [] }, { ok: true }]) assert.equal(c.ehOQueChegou(x), false, 'fora do formato, nada se desenha (ERR-2062)');
  // O que a pessoa do fiscal vê na página não diz nada da folha, e a frase do que chegou nunca é "lançada" nem "paga".
  for (const n of ['guias · página do fiscal', 'guias · uma chegou', 'guias · umas chegaram', 'guias · página depois de conferir']) assert.doesNotMatch(JSON.stringify(R[n].pagina.deVolta), /contracheque|folha|FGTS/i, `${n}: nada da folha`);
  for (const [n, v] of Object.entries(R)) if (v.pagina?.deVolta) assert.doesNotMatch(JSON.stringify(v.pagina.deVolta), /lançada|paga\b|novembro/, `${n}: chegou, conferida ou devolvida, e só`);
  // Os arquivos juntados na página: o que não cabe fica de fora, com o motivo, e o mesmo não entra duas vezes.
  const umArquivo = (name, size = 10) => ({ name, size, type: '', lastModified: 1 });
  const cabe = { porVez: s.ARQUIVOS_POR_VEZ, megas: s.MEGAS_POR_ARQUIVO };
  const juntos = c.juntarArquivos([umArquivo('a.pdf')], [umArquivo('a.pdf'), umArquivo('b.JPG'), umArquivo('planilha.xlsx'), umArquivo('grande.pdf', s.MEGAS_POR_ARQUIVO * 1024 * 1024 + 1)], cabe);
  assert.deepEqual([juntos.arquivos.map((x) => x.name), juntos.fora.length], [['a.pdf', 'b.JPG'], 2], 'o que entra na lista e o que fica de fora');
  const demais = c.juntarArquivos([], Array.from({ length: s.ARQUIVOS_POR_VEZ + 2 }, (_, i) => umArquivo(`${i}.pdf`)), cabe);
  assert.deepEqual([demais.arquivos.length, demais.fora.length > 0], [s.ARQUIVOS_POR_VEZ, true], 'até cinco por vez');

  // ── V130: o gerente só recebe o que falta da loja dele: sem valor, sem o escritório e sem a outra loja ──
  const doGerente = Object.entries(R).filter(([k]) => /gerente/.test(k) && !/^(feito|mês · pedido)/.test(k));
  assert.equal(doGerente.length, 9, 'achei as respostas do gerente');
  for (const [k, v] of doGerente) {
    const texto = JSON.stringify(v);
    assert.doesNotMatch(texto, /Loja Norte|R\$|Rita|Paulo|Moraes|Siqueira|@|contabilhorizonte|"centavos":-?\d/, `${k}: nada que não seja da loja dele`);
    for (const campo of ['soma', 'envio', 'mandado', 'correcao', 'perguntas', 'avisos', 'pin']) assert.ok(!texto.includes(`"${campo}":`), `${k}: sem ${campo}`);
  }

  // ── V100 e V158: cada chamada existe na porta e leva só o que o DTO lê, com tudo o que ele exige ──
  const chamadas = [];
  globalThis.fetch = async (url, o = {}) => {
    chamadas.push({ url: String(url), metodo: o.method ?? 'GET', corpo: o.body instanceof FormData ? Object.fromEntries([...new Set(o.body.keys())].map((k) => [k, o.body.getAll(k)])) : o.body ? JSON.parse(o.body) : undefined, cabecalhos: o.headers ?? {}, credenciais: o.credentials, cache: o.cache, referencia: o.referrerPolicy });
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({}), blob: async () => new Blob([]) };
  };
  const rotas = [...rotasDe(join(porta, 'pacote.controller.ts')), ...rotasDe(join(porta, 'pacote-publico.controller.ts'))];
  assert.equal(new Set(rotas).size, rotas.length, 'nenhuma rota repetida');
  const P = '/pacote-contador';
  const K = '/publico/pacote/:endereco';
  const SESSAO = 'sessao-de-exemplo';
  const M = '2026-12';
  const { sugestao } = R['mês · primeira vez · do cadastro'].primeiraVez;
  const rita = R.ajustes.pessoas[0];
  const doFormulario = { nome: 'Ana Souza', cuida: 'tudo', email: 'ana@contabilhorizonte.exemplo', whatsapp: '21 5555-0188' };
  const igual = { nome: rita.nome, cuida: rita.cuida, email: rita.email, whatsapp: '' };
  const daTelaDeAjustes = c.valoresDosAjustes(R.ajustes.ajustes);
  /** A guia, como a agenda a pede: os campos dela são conferidos em `check:agenda-obrigacoes`. */
  const umaGuia = { obrigacaoId: 'das.2026-12.empresa', valorCentavos: 100 };
  /** [a chamada, a rota, o DTO, quais campos opcionais vão]. Na página, `sessao` diz se ela vai no cabeçalho. */
  const CASOS = [
    [() => apiPacote.disponivel(), `GET ${P}/disponivel`],
    [() => apiPacote.mes(null), `GET ${P}/mes`, 'ConsultaDoMesDto'],
    [() => apiPacote.mes(null, c.SEM_FILTRO), `GET ${P}/mes`, 'ConsultaDoMesDto'],
    [() => apiPacote.mes(M, { situacao: 'falta', busca: ' notas ', lado: 'fiscal' }), `GET ${P}/mes`, 'ConsultaDoMesDto', ['mes', 'situacao', 'busca', 'lado']],
    [() => apiPacote.parte(M, 'ponto'), `GET ${P}/mes/:mes/partes/:parte`],
    [() => apiPacote.semNota(M), `GET ${P}/mes/:mes/sem-nota`, 'PaginaDto'],
    [() => apiPacote.semNota(M, 2), `GET ${P}/mes/:mes/sem-nota`, 'PaginaDto', ['pagina']],
    [() => apiPacote.comoOContadorVe(M, 'p1'), `GET ${P}/mes/:mes/contador/:pessoaId`],
    [() => apiPacote.baixar(M), `GET ${P}/mes/:mes/baixar`],
    [() => apiPacote.mandar(M, { chave: 'u', versao: 'v', pin: '1', confirmacao: 'enviar 10' }), `POST ${P}/mes/:mes/mandar`, 'MandarDto', ['confirmacao']],
    [() => apiPacote.mandar(M, { chave: 'u', versao: 'v', pin: '1' }), `POST ${P}/mes/:mes/mandar`, 'MandarDto'],
    [() => apiPacote.outroLink(M, { chave: 'u', pessoaId: 'p1', partes: ['ponto'] }), `POST ${P}/mes/:mes/link`, 'OutroLinkDto'],
    [() => apiPacote.outroLink(M, { chave: 'u', pessoaId: 'p1', partes: ['ponto'], pin: '1' }), `POST ${P}/mes/:mes/link`, 'OutroLinkDto', ['pin']],
    [() => apiPacote.cobrar(M, { chave: 'u', pessoaId: 'p1', texto: 'Oi' }), `POST ${P}/mes/:mes/cobrar`, 'CobrarDto'],
    [() => apiPacote.corrigir(M, { chave: 'u', versao: 'v', pin: '1' }), `POST ${P}/mes/:mes/correcao`, 'CorrecaoDto'],
    [() => apiPacote.pedir(M, { chave: 'u' }), `POST ${P}/mes/:mes/pedir`, 'ChaveDto'],
    [() => apiPacote.responder(M, 'q1', { versao: 1, texto: 'Oi' }), `POST ${P}/mes/:mes/perguntas/:id/responder`, 'ResponderDto'],
    [() => apiPacote.meses('todos'), `GET ${P}/meses`, 'ConsultaDosMesesDto'],
    [() => apiPacote.meses('recebido'), `GET ${P}/meses`, 'ConsultaDosMesesDto', ['situacao']],
    [() => apiPacote.porDentro(M), `GET ${P}/meses/:mes`],
    [() => apiPacote.ajustes(), `GET ${P}/ajustes`],
    [() => apiPacote.mudarAjustes(c.corpoDosAjustes(3, daTelaDeAjustes)), `PATCH ${P}/ajustes`, 'AjustesDto', Object.keys(daTelaDeAjustes)],
    [() => apiPacote.mudarAjustes(c.corpoDosAjustes(3, { validade: '15' })), `PATCH ${P}/ajustes`, 'AjustesDto', ['validade']],
    [() => apiPacote.novaPessoa(c.corpoDaPessoaNova(doFormulario, null, 'u', '1')), `POST ${P}/pessoas`, 'PessoaNovaDto', ['nome', 'email', 'whatsapp']],
    // Do contador do cadastro vai só o que falta nele, com a marca que a tela mostrou.
    [() => apiPacote.novaPessoa(c.corpoDaPessoaNova(doFormulario, sugestao, 'u', '1')), `POST ${P}/pessoas`, 'PessoaNovaDto', ['cadastro', ...sugestao.falta]],
    [() => apiPacote.mudarPessoa('p1', c.corpoDaMudanca(rita, { ...igual, nome: 'Rita M.' }, '1')), `PATCH ${P}/pessoas/:id`, 'MudarPessoaDto', ['nome']],
    [() => apiPacote.mudarPessoa('p1', c.corpoDaMudanca(rita, doFormulario, '1')), `PATCH ${P}/pessoas/:id`, 'MudarPessoaDto', ['nome', 'cuida', 'email', 'whatsapp', 'pin']],
    [() => apiPacote.mandarCodigos('p1', 2), `POST ${P}/pessoas/:id/codigos`, 'VersaoDto'],
    [() => apiPacote.tirarPessoa('p1', 2), `POST ${P}/pessoas/:id/remover`, 'VersaoDto'],
    [() => apiPacote.oQueChegou(), `GET ${P}/guias`],
    [() => apiPacote.baixarOQueChegou('v1'), `GET ${P}/guias/:id/arquivo`],
    [() => apiPacote.abrirGuia('v1'), `POST ${P}/guias/:id/abrir`],
    [() => apiPacote.conferirGuia('v1', { versao: 1, guia: umaGuia }), `POST ${P}/guias/:id/conferir`, 'ConferirGuiaDto'],
    [() => apiPacote.devolver('v1', { versao: 1, motivo: 'é de novembro' }), `POST ${P}/guias/:id/devolver`, 'DevolverDto'],
    [() => apiPacote.guardarNaFolha('v1', 1), `POST ${P}/guias/:id/da-folha`, 'VersaoDto'],
    [() => apiPacote.reabrir('v1', 1), `POST ${P}/guias/:id/reabrir`, 'VersaoDto'],
    [() => apiPagina.ver('E', null), `GET ${K}`],
    [() => apiPagina.ver('E', SESSAO), `GET ${K}`, null, [], true],
    [() => apiPagina.pedirCodigo('E'), `POST ${K}/codigo`],
    [() => apiPagina.abrir('E', '123456'), `POST ${K}/abrir`, 'AbrirDto'],
    [() => apiPagina.pedirOutro('E'), `POST ${K}/outro-link`],
    [() => apiPagina.recebi('E', SESSAO), `POST ${K}/recebi`, null, [], true],
    [() => apiPagina.perguntar('E', SESSAO, { chave: 'u', texto: 'Oi' }), `POST ${K}/pergunta`, 'PerguntarDto', [], true],
    [() => apiPagina.baixar('E', SESSAO, 'a1'), `GET ${K}/arquivos/:id`, null, [], true],
    [() => apiPagina.baixarTudo('E', SESSAO), `GET ${K}/tudo`, null, [], true],
    [() => apiPagina.mandarDeVolta('E', SESSAO, 'guia', [new File(['a'], 'das.pdf'), new File(['b'], 'darf.jpg')]), `POST ${K}/guias`, null, [], true, ['tipo', 'arquivos']],
    [() => apiPagina.confirmarContato('E', { codigoEmail: '1', codigoWhatsapp: '2' }), `POST ${K}/contato`, 'ConfirmarContatoDto'],
  ];
  const mandadosEm = {};
  for (const [chamar, rota, classe, opcionais = [], comSessao = false, doEnvio = null] of CASOS) {
    chamadas.length = 0;
    await chamar();
    assert.equal(chamadas.length, 1, `${rota}: uma chamada`);
    const [{ url, metodo, corpo, cabecalhos, credenciais, cache, referencia }] = chamadas;
    assert.ok(rotas.includes(rota), `${rota} existe na porta`);
    assert.equal(metodo, rota.split(' ')[0], `${rota}: o método`);
    const [semConsulta, consulta] = url.split('?');
    assert.match(semConsulta, new RegExp(`^${rota.replace(/^\w+ /, '').replace(/:\w+/g, '[^/?]+')}$`), `${rota}: o caminho`);
    // Quem entrou leva a loja em uso. A página não leva a sessão do Regem nem a loja, e a dela vai só no cabeçalho.
    if (rota.includes(K)) {
      assert.deepEqual([cabecalhos['X-Unidade-Id'], cabecalhos.Authorization, credenciais, cache, referencia], [undefined, undefined, 'omit', 'no-store', 'no-referrer'], `${rota}: o que não vai`);
      assert.equal(cabecalhos['x-pacote-sessao'], comSessao ? SESSAO : undefined, `${rota}: a sessão da página`);
      assert.ok(!url.includes(SESSAO) && !JSON.stringify(corpo ?? {}).includes(SESSAO), `${rota}: a sessão nunca no endereço`);
    } else assert.deepEqual([cabecalhos['X-Unidade-Id'], credenciais], ['loja-do-topo', 'include'], `${rota}: a loja e a sessão`);
    if (doEnvio) {
      // O tipo vai antes dos arquivos, e quem escreve o cabeçalho do envio é o navegador.
      assert.deepEqual([Object.keys(corpo), corpo.arquivos.map((x) => x.name), cabecalhos['Content-Type']], [doEnvio, ['das.pdf', 'darf.jpg'], undefined], `${rota}: o que vai no envio`);
      continue;
    }
    if (!classe) {
      assert.ok(!consulta && corpo === undefined, `${rota}: não leva nada`);
      continue;
    }
    const campos = DTOS[classe] ?? assert.fail(`${classe} não está no DTO`);
    const mandados = metodo === 'GET' ? [...new URLSearchParams(consulta).keys()] : Object.keys(corpo);
    assert.deepEqual(ordenada(mandados), ordenada([...Object.keys(campos).filter((k) => campos[k]), ...opcionais]), `${rota}: os campos que vão e os da porta`);
    for (const k of opcionais) assert.equal(campos[k], false, `${rota}: ${k} é opcional`);
    // Opcional sem valor não vai no pedido: `null` é recusado.
    assert.ok(!Object.values(corpo ?? {}).some((v) => v === null || v === undefined), `${rota}: nenhum campo em branco`);
    mandadosEm[classe] = new Set([...(mandadosEm[classe] ?? []), ...mandados]);
  }
  assert.deepEqual(ordenada(new Set(CASOS.map(([, rota]) => rota))), ordenada(rotas), 'as rotas da porta e as desta tabela');
  const conferidas = CASOS.map(([chamar]) => String(chamar)).join('\n');
  for (const [nome, cliente] of Object.entries({ apiPacote, apiPagina }))
    assert.deepEqual(Object.keys(cliente).filter((f) => !conferidas.includes(`${nome}.${f}(`)), [], `${nome}: as chamadas que ninguém conferiu`);
  assert.deepEqual(Object.entries(mandadosEm).flatMap(([classe, foram]) => Object.keys(DTOS[classe]).filter((k) => !foram.has(k)).map((k) => `${classe}.${k}`)), [], 'o que a porta lê e a tela não manda');
  const osAjustes = ler(join(front, 'components', 'financeiro', 'pacote', 'ajustes-do-pacote.tsx'));
  assert.deepEqual(ordenada([...osAjustes.matchAll(/id: '(\w+)', rotulo|id: '(\w+)',\s+rotulo/g)].map((m) => m[1] ?? m[2]).filter((k) => k !== 'codigo')), ordenada(Object.keys(daTelaDeAjustes)), 'cada ajuste do servidor tem o controle dele');

  // O PIN vai quando a porta pede, e só então.
  for (const muda of [{}, { nome: 'Rita M.' }, { cuida: 'tudo' }, { email: 'outra@contabilhorizonte.exemplo' }, { whatsapp: '21 5555-0199' }, { nome: 'Rita M.', cuida: 'folha' }]) {
    const antes = { ...igual, whatsapp: '552155550142' };
    const mudou = c.oQueMudou(rita, { ...igual, ...muda });
    assert.deepEqual(mudou, muda, 'só o que mudou');
    assert.equal(c.pedeOPin(mudou), doContato.pedePin(doContato.oQueMuda(antes, { ...antes, ...muda })), `${Object.keys(muda).join(' e ') || 'nada'}: o PIN`);
  }

  // ── A Auditoria: cada ação que o servidor grava tem nome na tela, e nenhuma sobra ──
  const asQueGrava = [.../oQue: ((?:'\w+'(?: \| )?)+)/.exec(ler(join(porta, 'pacote.comum.ts')))[1].matchAll(/'(\w+)'/g)].map((m) => `pacote_contador_${m[1]}`);
  const oPinErrado = /ACAO_PIN_ERRADO_NO_PACOTE = '(\w+)'/.exec(ler(join(modulos, 'mister', 'mister-aprovacao.service.ts')))[1];
  assert.deepEqual(ordenada(Object.keys(ACOES_DO_PACOTE)), ordenada([...asQueGrava, oPinErrado]), 'as ações e os nomes');
  const daAuditoria = ler(join(front, 'app', 'auditoria', 'page.tsx'));
  assert.match(daAuditoria, /\.\.\.ACOES_DO_PACOTE/);
  assert.match(daAuditoria, /pacote_contador: 'Pacote do contador'/);

  // ── Os arquivos das telas ──
  const pastaDe = (...p) => readdirSync(join(front, ...p)).map((a) => join(front, ...p, a));
  const daPagina = [join(front, 'lib', 'api-pacote-publico.ts'), ...pastaDe('components', 'pacote-do-escritorio'), ...pastaDe('app', 'k', '[endereco]')];
  const telas = [lib, join(front, 'lib', 'api-pacote-contador.ts'), join(front, 'lib', 'auditoria-pacote.ts'), ...pastaDe('components', 'financeiro', 'pacote'), ...daPagina];
  const doModulo = [...readdirSync(porta), ...readdirSync(join(porta, 'fontes')).map((a) => join('fontes', a))].filter((a) => a.endsWith('.ts') && !a.includes('spec')).map((a) => join(porta, a));
  const servidor = [...doModulo, dto].map(ler).join('\n');
  // Cada recusa que a tela trata pelo código é uma que o servidor manda.
  const doCliente = new Set(['INTERNAL_ERROR', 'AUTH_UNAUTHENTICATED', 'MUITAS_CHAMADAS']);
  const codigos = new Set(telas.flatMap((t) => [...ler(t).matchAll(/'([A-Z]{2,}(?:_[A-Z]+)+)'/g)].map((m) => m[1])).filter((x) => !doCliente.has(x)));
  assert.ok(codigos.size >= 15, `achei os códigos que a tela trata (${[...codigos].join(', ')})`);
  for (const code of codigos) assert.ok(new RegExp(`['"]${code}['"]`).test(servidor), `o servidor manda ${code}`);
  assert.ok(['MUDOU', ...codigos].filter((x) => c.pedeReler(x)).length >= 14, 'as recusas que pedem para ler de novo');
  assert.equal(c.pedeReler('PIN_ERRADO') || c.pedeReler(undefined), false, 'o PIN errado não fecha o diálogo');
  for (const t of telas) {
    const texto = semComentario(ler(t));
    const nome = t.slice(front.length + 1);
    // V46: o "hoje" sai de `hojeNaLoja()`, e os dias vêm do servidor.
    assert.doesNotMatch(texto, /toISOString\(\)|new Date\(\)|Date\.now\(\)/, `${nome}: o dia da loja`);
    assert.doesNotMatch(texto, /—/, `${nome}: sem travessão no texto`);
    assert.doesNotMatch(texto, /type=["{']+password|window\.(prompt|confirm|alert)/, `${nome}: sem janela do navegador`);
  }
  // A página do escritório: a sessão só na memória da aba, sem o menu e sem o cliente de quem entrou no Regem, fora de qualquer busca.
  for (const t of daPagina) {
    const texto = semComentario(ler(t));
    const nome = t.slice(front.length + 1);
    assert.doesNotMatch(texto, /localStorage|sessionStorage|indexedDB|document\.cookie|\bcaches\b/, `${nome}: nada guardado no aparelho`);
    assert.doesNotMatch(texto, /app-shell|api-pacote-contador|getToken|getJwt/, `${nome}: sem o menu nem a sessão do Regem`);
    // O que a loja escreve é texto de outra pessoa: nunca vira página, nem vai ao título da aba nem ao registro do navegador.
    assert.doesNotMatch(texto, /dangerouslySetInnerHTML|innerHTML|document\.title|console\./, `${nome}: o texto da loja só como texto`);
  }
  const oLayout = ler(join(front, 'app', 'k', '[endereco]', 'layout.tsx'));
  assert.match(oLayout, /robots: \{ index: false, follow: false \}/, 'a página fica fora das buscas');
  assert.match(oLayout, /referrer: 'no-referrer'/, 'o endereço não vai a outro site');
  assert.doesNotMatch(semComentario(ler(join(front, 'app', 'robots.ts'))), /\/k\//, 'com `Disallow`, o buscador nem leria o `noindex`');

  // ── V65: cada caminho de menu dos textos, da tela, do servidor e das respostas, existe com esse nome e leva para lá ──
  const menu = ler(join(front, 'components', 'app-shell', 'shell.tsx'));
  const noMenu = (nome, rota) => new RegExp(`href: '${rota ?? '[^\']+'}', label: '${nome}'`).test(menu);
  // O gerente que não vê "Contas a pagar" chega por um item próprio, que só o servidor liga.
  assert.match(menu, /href: '\/financeiro\?pacote=mes', label: 'Pacote do contador',.*soGestao: true, soNuvem: true, soLigado: 'pacote_contador'/);
  assert.match(ler(join(front, '..', '..', 'backend', 'src', 'modules', 'modulo', 'modulo.service.ts')), /pacoteDisponivel\(\)\) out\.pacote_contador = true/);
  const abasDoEstoque = ler(join(front, 'components', 'estoque', 'abas-estoque.tsx'));
  const cadastros = ler(join(front, 'components', 'cadastros', 'build-secoes.ts'));
  /** `rota` nula: o texto só cita o caminho. */
  const existe = (texto, rota) => {
    const [grupo, nome] = texto.split(' › ');
    if (!nome) return noMenu(grupo, rota);
    if (grupo === 'Estoque') return abasDoEstoque.includes(`key: '${rota ? /^\/operacao\?aba=(\w+)$/.exec(rota)?.[1] : /key: '(\w+)'/.exec(abasDoEstoque.split('\n').find((l) => l.includes(`label: '${nome}'`)) ?? '')?.[1]}', label: '${nome}'`);
    if (grupo === 'Cadastros') return (!rota || rota === '/cadastros') && noMenu('Cadastros', '/cadastros') && cadastros.includes(`titulo: '${nome}'`);
    if (texto === 'Financeiro › Pacote do contador' || texto === 'Financeiro › Impostos e obrigações') return noMenu('Contas a pagar', '/financeiro') && ler(join(front, 'app', 'financeiro', 'page.tsx')).includes(`label: '${nome}'`);
    return menu.includes(`label: '${grupo}'`) && noMenu(nome, rota?.replace(/\?.*$/, ''));
  };
  const destinos = new Map();
  const anda = (x) => {
    if (typeof x !== 'object' || x === null) return;
    if (typeof x.rota === 'string' && typeof x.texto === 'string') destinos.set(`${x.texto} ${x.rota}`, x);
    Object.values(x).forEach(anda);
  };
  anda(R);
  assert.ok(destinos.size >= 6, 'achei os destinos que o servidor manda');
  for (const { texto, rota } of destinos.values()) assert.ok(existe(texto, rota), `"${texto}" leva para ${rota}`);
  const citados = new Set();
  for (const texto of [...telas, ...doModulo].map((t) => semComentario(ler(t))).concat(JSON.stringify(R)))
    for (const [achado] of texto.matchAll(/(?:Financeiro|Cadastros|Estoque|Pessoas|Delivery|Mister|PDV · Balcão) › [A-ZÀ-Ú][^."'`<>,;:()&{}\n]*/g)) citados.add(achado.trim());
  assert.ok(citados.size >= 9, `achei os caminhos citados (${[...citados].join('; ')})`);
  // "Abra o pedido em Delivery › Painel e confira": o nome do item é o começo do que vem depois.
  const comecos = (x) => x.split(' ').map((_p, i, palavras) => palavras.slice(0, palavras.length - i).join(' ')).filter((y) => / › \S/.test(y));
  for (const x of citados) assert.ok(comecos(x).some((y) => existe(y, null)), `"${x}" existe no menu com esse nome`);

  console.log(`check:pacote-contador ok (${CASOS.length} chamadas contra ${rotas.length} rotas, ${comparadas} respostas do servidor, ${codigos.size} recusas, ${asQueGrava.length + 1} ações na Auditoria, ${citados.size} caminhos de menu)`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
