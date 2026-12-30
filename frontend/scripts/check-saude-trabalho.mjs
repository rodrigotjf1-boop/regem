// Confere a saúde e segurança do trabalho (`src/lib/saude-trabalho.ts`, `api-saude-trabalho.ts` e as telas de `src/components/saude-trabalho/`;
// protótipo `regem-saude-e-seguranca`, mig 632): as listas, os rótulos e os limites da tela contra os da porta (V74), a conta do "O próximo
// fica para" contra a do servidor, cada resposta gravada do serviço contra o tipo que a tela lê (ERR-1919), cada chamada do cliente contra a
// rota e o DTO dela (V100, V158), o nome de cada ação na Auditoria, os códigos de recusa que a tela trata, os caminhos de menu dos textos
// (V65) e os itens do menu pela chave do servidor. As respostas e as chamadas da parte "Loja" e dos acidentes ficam com o
// `check-saude-loja.mjs`. Que nenhum texto fale da saúde de alguém, quem confere é a `so-datas.spec.ts`, dos dois lados.
// Uso: npm run check:saude-trabalho
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const front = join(aqui, '..', 'src');
const modulos = join(aqui, '..', '..', 'backend', 'src', 'modules');
const porta = join(modulos, 'saude-trabalho');
const tmp = mkdtempSync(join(tmpdir(), 'check-saude-trabalho-'));

const ler = (arquivo) => readFileSync(arquivo, 'utf8');
const fonteDe = (arquivo) => ts.createSourceFile(arquivo, ler(arquivo), ts.ScriptTarget.ES2022, true);
const emJs = (texto) => ts.transpileModule(texto, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const compilar = (arquivo) => emJs(ler(arquivo)).replace(/from '(?:\.\.?\/)+(?:[\w-]+\/)*([\w-]+)'/g, "from './$1.mjs'");
const abrir = (nome) => import(pathToFileURL(join(tmp, `${nome}.mjs`)).href);
const ordenada = (l) => [...l].sort();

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
  return { comparar: (valor, nome, onde) => diferencas(valor, doNome(nome), onde), opcoes: (nome) => ordenada(doNome(nome).types.map((t) => t.value)) };
}
/** Os campos de cada DTO do arquivo, com os da classe de que ele herda: `{ classe: { campo: obrigatório? } }`, e o texto de cada classe. */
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
/** As rotas de um arquivo de controladores, "MÉTODO /caminho": cada uma com o prefixo da classe dela. */
function rotasDe(arquivo) {
  return ler(arquivo).split(/(?=@Controller\()/).slice(1).flatMap((classe) => {
    const base = /^@Controller\('([^']+)'\)/.exec(classe)[1];
    return [...classe.matchAll(/@(Get|Post|Put|Patch|Delete)\((?:'([^']*)')?\)/g)].map(([, m, c]) => `${m.toUpperCase()} /${base}${c ? `/${c}` : ''}`);
  });
}

try {
  const lib = join(front, 'lib', 'saude-trabalho.ts');
  // O `api.ts` de verdade lê o navegador inteiro: aqui basta o que os clientes usam dele.
  writeFileSync(
    join(tmp, 'api.mjs'),
    `export class ApiError extends Error { constructor(e) { super(e.message); Object.assign(this, e); } }
export const MSG_MUITAS_CHAMADAS = 'muitas'; export const apiBase = () => ''; export const clearToken = () => {}; export const getJwt = () => null;
export const getUnidadeAtual = () => 'loja-do-topo';`,
  );
  writeFileSync(join(tmp, 'anexo-do-servidor.mjs'), `export const nomeDoAnexo = () => '';`);
  const doPonto = ['DIAS_DA_EMPRESA', 'DIAS_DO_RETORNO'].map((nome) => `export const ${nome} = ${declaradasEm(join(modulos, 'ponto', 'afastamento.ts'), nome)};`);
  writeFileSync(join(tmp, 'afastamento.mjs'), doPonto.join('\n'));
  writeFileSync(join(tmp, 'regras-da-saude.mjs'), compilar(join(porta, 'regras-da-saude.ts')));
  for (const nome of ['saude-trabalho', 'api-saude-trabalho', 'api-trabalhador', 'auditoria-saude']) writeFileSync(join(tmp, `${nome}.mjs`), compilar(join(front, 'lib', `${nome}.ts`)));
  const c = await abrir('saude-trabalho');
  const regras = await abrir('regras-da-saude');
  const { ACOES_DA_SAUDE } = await abrir('auditoria-saude');
  const { apiSaude, apiMinhaSaude } = await abrir('api-saude-trabalho');
  const { lerSaudeDoTrabalhador, confirmarSaudeDoTrabalhador } = await abrir('api-trabalhador');
  const R = JSON.parse(ler(join(aqui, '..', 'roteiros', 'saude-trabalho-respostas.json')));
  const dto = join(porta, 'dto', 'saude-trabalho.dto.ts');
  const doDto = ler(dto);
  const { dtos: DTOS, textos: CLASSES } = dtosDe(dto);
  const { comparar, opcoes } = tiposDe(lib);

  // ── V74: as listas, os rótulos e os limites da tela são os da porta ──
  assert.deepEqual(c.SITUACOES.map((s) => s.situacao), [...declaradasEm(join(porta, 'contas-da-saude.ts'), 'SITUACOES')], 'as situações, na ordem da porta');
  for (const [tipo, daPorta] of [
    ['Situacao', declaradasEm(join(porta, 'contas-da-saude.ts'), 'SITUACOES')], ['Grupo', regras.GRUPOS], ['Maquina', regras.MAQUINAS], ['Treino', regras.TREINOS], ['TipoDeExame', regras.TIPOS_DE_EXAME],
    ['MotivoDaTroca', Object.keys(regras.MOTIVOS_DA_TROCA)], ['QueSeAnota', declaradasEm(dto, 'O_QUE_SE_DESFAZ')], ['OrigemDoPrazo', uniaoDe(join(porta, 'regras-da-saude.ts'), 'OrigemDoPrazo')],
    ['ComoConfirma', uniaoDe(join(porta, 'regras-da-saude.ts'), 'ComoConfirma')], ['Fazer', uniaoDe(join(porta, 'pessoa-na-tela.ts'), 'Fazer')],
  ])
    assert.deepEqual(opcoes(tipo), ordenada(daPorta), `${tipo}: as opções da porta`);
  assert.deepEqual(c.MAQUINAS.map((m) => [m.maquina, m.nome]), regras.MAQUINAS.map((m) => [m, regras.PALAVRAS_DO_TREINO[m].nome]), 'as máquinas, com o nome que o servidor escreve');
  assert.deepEqual(c.ORIGENS.map((o) => [o.v, o.rotulo.toLowerCase()]), Object.entries(regras.DE_ONDE_VEIO).map(([v, texto]) => [v, texto.toLowerCase()]), 'de onde veio o prazo, como o servidor escreve');
  assert.deepEqual(c.ONDE_FICA, declaradasEm(join(porta, 'frases-da-saude.ts'), 'ONDE_FICA'), 'onde cada tela fica');

  const numero = (texto, qual) => Number((qual.exec(texto) ?? assert.fail(`não achei ${qual}`))[1]);
  const maisDe = (classe) => numero(CLASSES[classe], /MaxLength\((\d+)/);
  const contato = (nome) => numero(CLASSES.ClinicaDto, new RegExp(`${nome} da clínica, ou nulo[\\s\\S]*?MaxLength\\((\\d+)`));
  assert.deepEqual(
    c.LIMITES,
    {
      pecasDoGrupo: numero(CLASSES.GrupoDto, /v\.length <= (\d+) && v\.every/), pessoasNaMensagem: numero(doDto, /PESSOAS_NA_MENSAGEM = (\d+)/), datasPorVez: numero(doDto, /PESSOAS_POR_VEZ = (\d+)/),
      funcoesPorVez: numero(CLASSES.FuncoesDto, /ArrayMaxSize\((\d+)/), unidades: numero(CLASSES.EntregaDto, /@Max\((\d+)/), prazoMenor: regras.MESES_DO_EXAME.menor, prazoMaior: regras.MESES_DO_EXAME.maior,
      busca: maisDe('FiltroDaEquipeDto'), nomeDaClinica: numero(CLASSES.ClinicaDto, /v\.length <= (\d+)/), telefoneDaClinica: contato('o WhatsApp'), emailDaClinica: contato('o e-mail'),
      canalMenor: numero(CLASSES.AjustesDto, /v\.length >= (\d+) && v\.length <= 200/), canalMaior: numero(CLASSES.AjustesDto, /v\.length >= 4 && v\.length <= (\d+)/),
    },
    'os limites da porta',
  );
  // A expressão da porta aceita qualquer tamanho, e o tamanho vem ao lado; a da tela junta os dois.
  for (const [nome, daPorta] of [['QUEM_ENSINOU', 'DE_NOME'], ['NOME_DA_PECA', 'DE_PECA']]) {
    const [, menor, maior] = new RegExp(`${daPorta}, (\\d+), (\\d+)\\)`).exec(doDto);
    assert.equal(c[nome].source, declaradasEm(dto, daPorta).source.replace(/\*\$$/, `{${menor - 1},${maior - 1}}$`), `${nome}: a letra e o tamanho da porta`);
    assert.equal(c[nome].flags, 'u', nome);
  }

  const daTelaDosAjustes = ler(join(front, 'components', 'saude-trabalho', 'ajustes-da-saude.tsx'));
  const DE_CADA_AJUSTE = {
    avisar: Object.keys(regras.AVISOS), exames: uniaoDe(join(porta, 'regras-da-saude.ts'), 'PrazoDosExames'), maquinas: Object.keys(regras.MESES_DAS_MAQUINAS), confirma: opcoes('ComoConfirma'),
    guardarAnos: regras.ANOS_GUARDADOS.map(String),
  };
  for (const [campo, daPorta] of Object.entries(DE_CADA_AJUSTE)) {
    const daTela = [...new RegExp(`id: '${campo}'[\\s\\S]*?opcoes: \\[([^\\]]*)\\]`).exec(daTelaDosAjustes)[1].matchAll(/v: '([^']+)'/g)].map((m) => m[1]);
    assert.deepEqual(ordenada(daTela), ordenada(daPorta), `${campo}: as opções da porta`);
  }
  // "45, 15 e 3 dias": o rótulo diz os dias que a regra tem.
  for (const [v, dias] of Object.entries(regras.AVISOS)) assert.ok(daTelaDosAjustes.includes(`v: '${v}', rotulo: '${dias.length > 1 ? `${dias.slice(0, -1).join(', ')} e ${dias.at(-1)}` : dias[0]} dias'`), `${v}: o rótulo do aviso`);
  // Os de ligar e desligar, com a chave de cada um, e o canal, que é um texto.
  const chaves = Object.entries(regras.AJUSTES_DE_FABRICA).filter(([, v]) => typeof v === 'boolean');
  for (const [campo] of chaves) assert.match(daTelaDosAjustes, new RegExp(`id: '${campo}'[^}]*tipo: 'chave'`), `${campo}: a chave na tela`);
  assert.match(daTelaDosAjustes, /id: 'canalDenuncia'[^}]*tipo: 'texto', maximo: LIMITES\.canalMaior/, 'o campo do canal');
  assert.deepEqual(ordenada(Object.keys(R.ajustes.valores)), ordenada([...Object.keys(DE_CADA_AJUSTE), ...chaves.map(([k]) => k), 'canalDenuncia']), 'cada ajuste do servidor tem o controle dele');
  assert.equal(R.ajustes.valores.lembrar, false, 'o lembrete nasce desligado');
  // O aviso do prazo de comunicar um acidente é o do Mister: a tela só diz como ele está e onde muda.
  assert.deepEqual(R.ajustes.prazoDoAcidente, { texto: 'Ligado', onde: { texto: 'Mister › Avisos e relatórios', rota: '/mister?parte=avisos' } });

  // ── O "O próximo fica para" é a conta do servidor ──
  const doServidor = declaradasEm(join(modulos, 'vencimento-regras', 'vencimento-regras.ts'), 'fimDoMes', 'iso', 'somarMeses');
  for (const dia of ['2027-02-23', '2026-08-31', '2028-02-29', '2027-01-31', '2026-12-01', '2027-12-31'])
    for (let n = 0; n <= 24; n++) assert.equal(c.somarMeses(dia, n), doServidor(dia, n), `${dia} e ${n} meses`);
  assert.equal(c.somarMeses('2028-02-29', 12), '2029-02-28');
  assert.deepEqual([[], ['Avental'], ['Luva térmica', 'Avental', 'Bota']].map(c.juntar), ['', 'Avental', 'Luva térmica, avental e bota']);

  // ── ERR-1919: cada resposta gravada do serviço cabe inteira no tipo que a tela lê, sem faltar nem sobrar campo ──
  const cada = (x) => Object.entries(x);
  const sem = (...campos) => (x) => {
    for (const k of campos) assert.ok(k in x, `falta ${k}`);
    return [['', Object.fromEntries(Object.entries(x).filter(([k]) => !campos.includes(k)))]];
  };
  const dentroDe = (campo) => (x) => [['', x[campo]]];
  /** [os nomes, o tipo, o que comparar em cada um: pares de nome e valor] */
  const DO_TIPO = [
    [/^lista( ·|$)/, 'ListaDaEquipe'],
    [/^filtros da lista$/, 'ListaDaEquipe', cada],
    [/^gavetas( ·|$)/, 'GavetaDaPessoa', cada],
    [/^gaveta · /, 'GavetaDaPessoa'],
    [/^datas$|^datas · (gerente|primeira vez)$/, 'DatasNaTela'],
    [/^datas · (gravadas|completas|primeira vez, gravadas)$/, 'DatasGravadas'],
    [/^marcar$/, 'PedidoNaTela', cada],
    [/^marcar · /, 'PedidoNaTela'],
    [/^marcado( ·|$)/, 'PedidoMandado'],
    [/^funcoes$/, 'FuncoesNaTela'],
    [/^funcoes · gravadas$/, 'FuncoesNaTela', sem('feito', 'gravadas', 'repetido')],
    [/^grupo · mudado$/, 'GrupoParaMudar', dentroDe('grupo')],
    [/^ajustes$/, 'AjustesNaTela'],
    [/^ajustes · salvos$/, 'AjustesNaTela', dentroDe('ajustes')],
    [/^clínica · guardada$/, 'ClinicaDaLoja', dentroDe('clinica')],
    [/^(feito|desfeito) · /, 'Anotado'],
    [/^mandado · /, 'Mandado'],
    [/^(minha|página)$/, 'ParaEla'],
    [/^minha · |^página · /, 'Confirmou'],
  ];
  let comparadas = 0;
  const conferir = (nome, valor, tipo) => {
    assert.deepEqual(comparar(valor, tipo, nome).slice(0, 5), [], `${nome}: a resposta do servidor e o tipo ${tipo} da tela`);
    comparadas++;
  };
  /** O 409 traz o estado de agora, no mesmo formato da leitura. */
  const NO_DETALHE = {
    'pessoa mudou': ['gaveta', 'GavetaDaPessoa'], 'datas mudaram': ['datas', 'DatasNaTela'], 'pedido mudou': ['pedido', 'PedidoNaTela'], 'grupo mudou': ['grupo', 'GrupoParaMudar'],
    'ajustes mudaram': ['ajustes', 'AjustesNaTela'], 'clínica mudou': ['clinica', 'ClinicaDaLoja'],
  };
  const sobraram = [];
  for (const [nome, valor] of Object.entries(R)) {
    if (nome.startsWith('recusa · ')) {
      const [campo, tipo] = NO_DETALHE[nome.slice('recusa · '.length)] ?? [];
      assert.ok(valor.status >= 400 && valor.corpo.message, `${nome}: diz por quê`);
      assert.deepEqual(Object.keys(valor.corpo.details ?? {}), campo ? [campo] : [], `${nome}: o que vem junto`);
      if (campo) conferir(nome, valor.corpo.details[campo], tipo);
      continue;
    }
    const achado = DO_TIPO.find(([qual]) => qual.test(nome));
    if (!achado) sobraram.push(nome);
    else for (const [dentro, x] of (achado[2] ?? ((y) => [['', y]]))(valor)) conferir(`${nome} ${dentro}`.trim(), x, achado[1]);
  }
  assert.deepEqual(sobraram, ['disponível'], 'as respostas que ninguém comparou com um tipo');
  assert.deepEqual(R['disponível'], { disponivel: true });

  // ── V130: o gerente só recebe quem é da loja dele ──
  const daOutra = R.lista.linhas.filter((l) => l.loja !== R.lista.lojas[0].nome).map((l) => l.nome);
  const doGerente = Object.keys(R).filter((k) => /gerente$/.test(k) && k !== 'marcar · sem clínica, do gerente');
  assert.ok(doGerente.length === 3 && daOutra.length >= 5, 'achei as respostas do gerente');
  for (const k of doGerente) for (const nome of [R.lista.lojas[1].nome, ...daOutra]) assert.doesNotMatch(JSON.stringify(R[k]), new RegExp(`(?<!\\p{L})${nome}(?!\\p{L})`, 'u'), `${k}: nada de ${nome}`);

  // ── V100 e V158: cada chamada do cliente existe na porta e leva só o que o DTO lê, com tudo o que ele exige ──
  const chamadas = [];
  globalThis.fetch = async (url, o = {}) => {
    const corpo = o.body instanceof FormData ? Object.fromEntries(o.body) : o.body ? JSON.parse(o.body) : undefined;
    chamadas.push({ metodo: o.method ?? 'GET', url: String(url), corpo, loja: o.headers?.['X-Unidade-Id'] ?? null, credenciais: o.credentials });
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({}), blob: async () => new Blob([]) };
  };
  const rotas = [...rotasDe(join(porta, 'saude-trabalho.controller.ts')), ...rotasDe(join(porta, 'minha-saude.controller.ts'))];
  assert.equal(new Set(rotas).size, rotas.length, 'nenhuma rota repetida');
  const P = '/saude-trabalho';
  const DO_LINK = '/publico/trabalhador/:codigo/saude';
  const toque = { versao: '0123456789abcdef01234567', pedido: 'u-1' };
  const foto = new File(['%PDF-1.7'], 'lista.pdf');
  /** [a chamada, a rota, o DTO, quais campos opcionais vão] */
  const CASOS = [
    [() => apiSaude.disponivel(), `GET ${P}/disponivel`],
    [() => apiSaude.listar(), `GET ${P}`],
    [() => apiSaude.listar({ situacao: 'vence', loja: 'l1', busca: 'ana' }), `GET ${P}`, 'FiltroDaEquipeDto', ['situacao', 'loja', 'busca']],
    [() => apiSaude.ver('p1'), `GET ${P}/pessoas/:id`],
    [() => apiSaude.exame('p1', { ...toque, dia: '2027-02-23', tipo: 'rotina', pode: true }), `POST ${P}/pessoas/:id/exame`, 'ExameDto'],
    [() => apiSaude.mudanca('p1', { ...toque, dia: '2027-03-01', funcao: 'f1' }), `POST ${P}/pessoas/:id/mudanca`, 'MudancaDto'],
    [() => apiSaude.treino('p1', { ...toque, treino: 'moedor', dia: '2027-02-23', ensinou: 'Rafael' }), `POST ${P}/pessoas/:id/treino`, 'TreinoDto'],
    [() => apiSaude.entrega('p1', { ...toque, peca: 'Avental', dia: '2027-02-23', quantidade: 1 }), `POST ${P}/pessoas/:id/entrega`, 'EntregaDto'],
    [() => apiSaude.entrega('p1', { ...toque, peca: 'Luva de aço', dia: '2027-02-23', quantidade: 1, ca: '12345', trocaMotivo: 'furou' }), `POST ${P}/pessoas/:id/entrega`, 'EntregaDto', ['ca', 'trocaMotivo']],
    [() => apiSaude.trocar('p1', { versao: toque.versao, entrega: 'e1', motivo: null }), `POST ${P}/pessoas/:id/trocar`, 'TrocarDto'],
    [() => apiSaude.desfazer('p1', { que: 'exame', anotacao: 'a1' }), `POST ${P}/pessoas/:id/desfazer`, 'DesfazerDto'],
    [() => apiSaude.extintor('p1', { pedido: 'u-1' }), `POST ${P}/pessoas/:id/extintor`, 'SoOToqueDto'],
    [() => apiSaude.pedir('p1'), `POST ${P}/pessoas/:id/pedir`],
    [() => apiSaude.guardarPapel('p1', 'treino/t1', foto), `POST ${P}/pessoas/:id/papel/:que/:linha`, { arquivo: true }],
    [() => apiSaude.papel('p1', 'x1'), `GET ${P}/pessoas/:id/papel/:papel`],
    [() => apiSaude.marcar(['p1', 'p2']), `GET ${P}/marcar`, 'MarcarDto'],
    [() => apiSaude.marcar(['p1'], '2027-03-03'), `GET ${P}/marcar`, 'MarcarDto', ['dia']],
    [() => apiSaude.mandar({ ...toque, pessoas: ['p1'], dia: '2027-03-03', confirmacao: 'enviar 1' }), `POST ${P}/marcar`, 'MandarDto'],
    [() => apiSaude.datas(), `GET ${P}/datas`],
    [() => apiSaude.gravarDatas({ pessoas: [{ id: 'p1', dia: '2026-08-19' }], pedido: 'u-1' }), `POST ${P}/datas`, 'DatasDto'],
    [() => apiSaude.funcoes(), `GET ${P}/funcoes`],
    [() => apiSaude.dizerOGrupo({ funcoes: [{ id: 'f1', grupo: 'salao' }] }), `POST ${P}/funcoes`, 'FuncoesDto'],
    [() => apiSaude.mudarGrupo('salao', { meses: 18, origem: 'programa', maquinas: [], equipamento: ['Touca'], versao: toque.versao }), `POST ${P}/grupos/:grupo`, 'GrupoDto'],
    [() => apiSaude.ajustes(), `GET ${P}/ajustes`],
    [() => apiSaude.gravarAjustes({ versao: toque.versao, ...R.ajustes.valores }), `POST ${P}/ajustes`, 'AjustesDto', Object.keys(R.ajustes.valores)],
    [() => apiSaude.guardarClinica('l1', { nome: 'Clínica', telefone: null, email: 'agenda@clinica.exemplo', versao: toque.versao }), `POST ${P}/clinicas/:loja`, 'ClinicaDto'],
    [() => apiMinhaSaude.ler(), 'GET /minha-saude'],
    [() => apiMinhaSaude.confirmar('treino', 't1'), 'POST /minha-saude/:que/:id/confirmar'],
    [() => lerSaudeDoTrabalhador('Codigo1'), `GET ${DO_LINK}`],
    [() => confirmarSaudeDoTrabalhador('Codigo1', 'entrega', 'e1'), `POST ${DO_LINK}/:que/:id/confirmar`],
  ];
  for (const [chamar, rota, classe, opcionais = []] of CASOS) {
    chamadas.length = 0;
    await chamar();
    assert.equal(chamadas.length, 1, `${rota}: uma chamada`);
    const [{ metodo, url, corpo, loja, credenciais }] = chamadas;
    assert.ok(rotas.includes(rota), `${rota} existe na porta`);
    assert.equal(metodo, rota.split(' ')[0], `${rota}: o método`);
    // Quem entrou leva a loja em uso; a página do link não leva sessão nem loja.
    const publica = rota.includes(DO_LINK);
    assert.deepEqual([loja, credenciais], publica ? [null, 'omit'] : ['loja-do-topo', 'include'], `${rota}: a loja e a sessão`);
    const [semConsulta, consulta] = url.split('?');
    assert.match(semConsulta, new RegExp(`^${rota.replace(/^\w+ /, '').replace(/:\w+/g, '[^/?]+')}$`), `${rota}: o caminho`);
    if (!classe) {
      assert.ok(!consulta && Object.keys(corpo ?? {}).length === 0, `${rota}: não leva nada`);
      continue;
    }
    const campos = typeof classe === 'string' ? DTOS[classe] : classe;
    const mandados = consulta ? [...new URLSearchParams(consulta).keys()] : Object.keys(corpo);
    assert.deepEqual(ordenada(mandados), ordenada([...Object.keys(campos).filter((k) => campos[k]), ...opcionais]), `${rota}: os campos que vão e os da porta`);
    for (const k of opcionais) assert.equal(campos[k], false, `${rota}: ${k} é opcional`);
    // Cada linha das listas também é lida campo a campo.
    if (classe === 'DatasDto') assert.deepEqual(ordenada(Object.keys(corpo.pessoas[0])), ordenada(Object.keys(DTOS.DataDeUmaPessoaDto)), 'a data de uma pessoa');
    if (classe === 'FuncoesDto') assert.deepEqual(ordenada(Object.keys(corpo.funcoes[0])), ordenada(Object.keys(DTOS.GrupoDeUmaFuncaoDto)), 'o grupo de uma função');
  }
  assert.deepEqual(ordenada(new Set(CASOS.map(([, rota]) => rota))), ordenada(rotas), 'as rotas da porta e as desta tabela');
  const conferidas = CASOS.map(([chamar]) => String(chamar)).join('\n');
  for (const [nome, cliente] of Object.entries({ apiSaude, apiMinhaSaude }))
    assert.deepEqual(Object.keys(cliente).filter((f) => !conferidas.includes(`${nome}.${f}(`)), [], `${nome}: as chamadas que ninguém conferiu`);
  // Nenhuma porta tem campo para escrever sobre a saúde de alguém: o único motivo é o da troca de uma peça.
  const motivos = Object.entries(DTOS).flatMap(([classe, campos]) => Object.keys(campos).filter((k) => /motivo|obs|texto|resultado|descri/i.test(k)).map((k) => `${classe}.${k}`));
  assert.deepEqual(ordenada(motivos), ['EntregaDto.trocaMotivo', 'TrocarDto.motivo'], 'os motivos que a porta lê');

  // ── A Auditoria: cada ação que o servidor grava tem nome na tela, e nenhuma sobra ──
  const doModulo = readdirSync(porta, { recursive: true }).filter((a) => a.endsWith('.ts') && !a.includes('spec')).map((a) => join(porta, a));
  const servidor = doModulo.map(ler).join('\n');
  // As do acidente só o presidente lê, e o começo do nome é que diz isso. O PIN errado é gravado pelo nome que o Mister também conta.
  const doPin = /ACAO_PIN_ERRADO_NA_SAUDE = '(\w+)'/.exec(ler(join(modulos, 'mister', 'mister-aprovacao.service.ts')))[1];
  const gravadas = new Set([
    ...[...servidor.matchAll(/anotar\(\s*this\.auditoria, tx, u, '([a-z_]+)'([^;]*);/g)].map((m) => `${m[2].includes('soPresidente: true') ? 'so_presidente_' : ''}saude_trabalho_${m[1]}`),
    ...[...servidor.matchAll(/'(saude_trabalho_[a-z_]+)'/g)].map((m) => m[1]),
    ...(servidor.includes('acao: ACAO_PIN_ERRADO_NA_SAUDE') ? [doPin] : []),
  ]);
  assert.deepEqual(ordenada([...gravadas].filter((x) => x.includes('acidente') !== x.startsWith('so_presidente_'))), [], 'a trilha dos acidentes, e só ela, é do presidente');
  assert.deepEqual(ordenada(Object.keys(ACOES_DA_SAUDE)), ordenada(gravadas), 'as ações e os nomes');
  assert.match(ler(join(front, 'app', 'auditoria', 'page.tsx')), /\.\.\.ACOES_DA_SAUDE/);

  // ── Os arquivos das telas ──
  const pasta = join(front, 'components', 'saude-trabalho');
  const telas = [
    lib, ...['api-saude-trabalho', 'saude-loja', 'api-saude-loja', 'saude-acidentes', 'api-saude-acidentes'].map((nome) => join(front, 'lib', `${nome}.ts`)),
    join(front, 'app', 'saude-trabalho', 'page.tsx'), join(front, 'app', 'config', 'saude', 'page.tsx'), join(front, 'components', 'tarefa', 'saude-para-confirmar.tsx'),
    ...readdirSync(pasta, { recursive: true }).filter((a) => /\.tsx?$/.test(a)).map((a) => join(pasta, a)),
  ];
  assert.ok(telas.length >= 40, `achei as telas, com as das pastas de dentro (${telas.length})`);
  // Cada recusa que a tela trata pelo código é uma que o servidor manda.
  const daTela = new Set(['INTERNAL_ERROR', 'AUTH_UNAUTHENTICATED', 'MUITAS_CHAMADAS', 'CORPO_INVALIDO']);
  const codigos = new Set(telas.flatMap((t) => [...ler(t).matchAll(/'([A-Z]{2,}(?:_[A-Z]+)+)'/g)].map((m) => m[1])).filter((x) => !daTela.has(x)));
  assert.ok(codigos.size >= 6, `achei os códigos que a tela trata (${[...codigos].join(', ')})`);
  // O papel que vai ao contador sai pelo serviço do pacote, com as recusas dele.
  const comOPacote = servidor + ler(join(modulos, 'pacote-contador', 'pacote-avulso.service.ts'));
  for (const code of codigos) assert.ok(new RegExp(`['"]${code}['"]`).test(comOPacote), `o servidor manda ${code}`);
  const semComentario = (texto) => texto.replace(/\/\*[\s\S]*?\*\//g, '').split(/\r?\n/).map((l) => l.replace(/(^|\s)\/\/.*$/, '')).join('\n');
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
  for (const { rota, texto } of Object.values(c.ONDE_FICA)) {
    const item = new RegExp(`\\{ href: '${rota}', label: '([^']+)'[^}]*\\}`).exec(menu);
    assert.ok(item && texto.endsWith(` › ${item[1]}`) && item[0].includes("soLigado: 'saude_seguranca'"), `${texto}: o item do menu, que espera a chave do servidor`);
    assert.equal(/soPres(idente)?: true/.test(item[0]), rota === c.ONDE_FICA.ajustes.rota, `${texto}: só os ajustes são só do presidente`);
  }
  assert.match(ler(join(modulos, 'modulo', 'modulo.service.ts')), /out\.saude_seguranca = true/, 'o servidor manda a chave');
  // V65: cada caminho de menu escrito nos textos, da tela e do servidor, existe com esse nome.
  const temNoMenu = (nome) => menu.includes(`label: '${nome}'`);
  const temEmCadastros = (titulo) => menu.includes("'Cadastros'") && ler(join(front, 'components', 'cadastros', 'build-secoes.ts')).includes(`titulo: '${titulo}'`);
  const ONDE = {
    'Cadastros › Colaboradores': () => temEmCadastros('Colaboradores'),
    'Cadastros › Funções': () => temEmCadastros('Funções'),
    'Pessoas › Saúde e segurança': () => temNoMenu('Saúde e segurança'),
    'Configurações › Saúde e segurança': () => temNoMenu('Saúde e segurança'),
    'Pessoas › Prazos e sindicato': () => temNoMenu('Prazos e sindicato'),
    'Pessoas › Gerenciamento de ponto': () => temNoMenu('Gerenciamento de ponto'),
    'Pessoas › Contratação': () => temNoMenu('Contratação'),
    'Pessoas › Contratação › Ajustes': () => temNoMenu('Contratação') && ler(join(front, 'app', 'contratacao', 'page.tsx')).includes("label: 'Ajustes'"),
    // Onde se escreve o texto que a loja segurou, e onde está o dia da compra de cada aparelho.
    'Delivery › Marketing': () => menu.includes("href: '/marketing', label: 'Marketing'"),
    'Delivery › Configurações': () => menu.includes("href: '/delivery/configuracoes', label: 'Configurações'"),
    'Manutenção › Aparelhos': () => menu.includes("href: '/manutencao', label: 'Manutenção'") && ler(join(front, 'app', 'manutencao', 'page.tsx')).includes("key: 'aparelhos', label: 'Aparelhos'"),
    // Onde cada um liga o próprio WhatsApp, que é por onde o aviso sai.
    'Mister › Pessoas': () =>
      temNoMenu('Mister') && ler(join(front, 'app', 'mister', 'page.tsx')).includes("pessoas: 'Pessoas'") && ler(join(front, 'components', 'mister', 'pessoas.tsx')).includes('Ligar o meu WhatsApp'),
  };
  const citados = new Set();
  for (const texto of [...telas, ...doModulo].map((t) => semComentario(ler(t))))
    for (const [achado] of texto.matchAll(/(Financeiro|Cadastros|Mister|Pessoas|Delivery|Configurações|Escalas|Manutenção) › [A-ZÀ-Ú][^."'`<>,;:()&{}\n]*/g)) citados.add(achado.trim());
  assert.ok(citados.size >= 10, 'achei os caminhos citados');
  for (const x of citados) {
    const conhecido = Object.keys(ONDE).filter((k) => x === k || x.startsWith(`${k} `)).sort((a, b) => b.length - a.length)[0];
    assert.ok(conhecido, `"${x}" não está nos caminhos que esta conferência conhece`);
    assert.ok(ONDE[conhecido](), `"${conhecido}" existe no menu com esse nome`);
  }

  console.log(`check:saude-trabalho ok (${CASOS.length} chamadas contra ${rotas.length} rotas, ${comparadas} respostas do servidor, ${codigos.size} recusas, ${gravadas.size} ações na Auditoria, ${citados.size} caminhos de menu)`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
