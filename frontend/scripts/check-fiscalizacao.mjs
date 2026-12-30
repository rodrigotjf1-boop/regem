// Confere Vencimentos › Fiscalização (`src/lib/fiscalizacao.ts`, `api-fiscalizacao.ts` e as telas de `src/components/vencimentos/fiscalizacao/`; protótipo
// `regem-quando-o-fiscal-chega`, mig 633): as listas, os rótulos e os limites da tela contra os da porta (V74); o formulário, que manda só o que a pessoa mudou; cada
// resposta gravada do serviço contra o tipo que a tela lê (ERR-1919); que nada do papel do fiscal vai à gerência (QF-11); cada chamada do cliente contra a rota e o DTO
// dela (V100, V158); o que fazer e o que não fazer com o fiscal ao lado, contra o que o protótipo escreve; o nome de cada ação na Auditoria; os códigos de recusa que a
// tela trata; os caminhos de menu dos textos e as telas que os botões abrem (V65). E a pasta de cada papel (fase QF3, mig 644), pelo mesmo caminho.
// Uso: npm run check:fiscalizacao
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const front = join(aqui, '..', 'src');
const modulos = join(aqui, '..', '..', 'backend', 'src', 'modules');
const porta = join(modulos, 'fiscalizacao');
const dto = join(porta, 'dto', 'fiscalizacao.dto.ts');
const dtoDaPasta = join(porta, 'dto', 'pasta.dto.ts');
const regras = join(porta, 'fiscalizacao.regras.ts');
const prototipo = join(aqui, '..', '..', 'mockups', 'regem-quando-o-fiscal-chega.html');
const tmp = mkdtempSync(join(tmpdir(), 'check-fiscalizacao-'));

const ler = (arquivo) => readFileSync(arquivo, 'utf8').replace(/\r\n/g, '\n');
const fonteDe = (arquivo) => ts.createSourceFile(arquivo, ler(arquivo), ts.ScriptTarget.ES2022, true);
const emJs = (texto) => ts.transpileModule(texto, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const compilar = (arquivo) => emJs(ler(arquivo)).replace(/from '\.\/([\w-]+)'/g, "from './$1.mjs'");
const abrir = (nome) => import(pathToFileURL(join(tmp, `${nome}.mjs`)).href);
const ordenada = (l) => [...l].sort();
const numero = (texto, qual) => Number((qual.exec(texto) ?? assert.fail(`não achei ${qual}`))[1]);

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
  const programa = ts.createProgram([arquivo], { strict: true, noEmit: true, types: [], target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, skipLibCheck: true });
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
function dtosDe(arquivo, herdados = {}) {
  const dtos = { ...herdados };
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
/** O que o protótipo escreve em "Agora" e em "Não faça", com o fiscal e o momento escolhidos: roda o `renderAqui` dele numa página de mentira. */
function visitaNoDesenho(quem, momento) {
  const script = /<script>([\s\S]*?)<\/script>/.exec(ler(prototipo))[1];
  const trecho = (de, ate) => {
    const [ini, fim] = [script.indexOf(de), script.indexOf(ate)];
    assert.ok(ini >= 0 && fim > ini, 'o script do protótipo mudou de forma: a conferência por ele precisa ser refeita');
    return script.slice(ini, fim);
  };
  const pagina = new Function(
    `${trecho("var HOJE = '", '/* ── a planilha de temperatura')}\n${trecho('var PAPEIS = {', '/* ── os prazos ── */')}
    var pagina = {};
    $ = function (id) { return pagina[id] || (pagina[id] = {}); };
    estado['a-quem'] = '${quem}';
    estado['a-mom'] = '${momento}';
    renderAqui();
    return pagina;`,
  )();
  // Os números de referência do plano ("AE-78") não vão para a tela.
  const limpo = (t) => t.replace(/ ?<span class="ref">[^<]*<\/span>/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  const itens = (id, qual) => [...pagina[id].innerHTML.matchAll(qual)];
  return {
    agora: itens('a-agora', /<li><span class="p-nome">([\s\S]*?)<small>([\s\S]*?)<\/small><\/span><span class="p-lado">([\s\S]*?)<\/span><\/li>/g).map(([, titulo, texto, lado]) => ({
      titulo: limpo(titulo), texto: limpo(texto), botoes: [...lado.matchAll(/<button[^>]*>([^<]+)</g)].map((m) => m[1]),
    })),
    nao: itens('a-nao', /<li>([\s\S]*?)<\/li>/g).map(([, t]) => limpo(t)),
  };
}
/** As rotas do controlador, "MÉTODO /caminho". */
function rotasDe(arquivo) {
  const texto = ler(arquivo);
  const base = /@Controller\('([^']+)'\)/.exec(texto)[1];
  return [...texto.matchAll(/^ {2}@(Get|Post|Put|Patch|Delete)\((?:'([^']*)')?\)/gm)].map(([, m, c]) => `${m.toUpperCase()} /${base}${c ? `/${c}` : ''}`);
}

try {
  const lib = join(front, 'lib', 'fiscalizacao.ts');
  const libDaVisita = join(front, 'lib', 'visita-do-fiscal.ts');
  const libDaPasta = join(front, 'lib', 'pasta-do-fiscal.ts');
  // O `api.ts` de verdade lê o navegador inteiro: aqui basta o que o cliente usa dele.
  writeFileSync(
    join(tmp, 'api.mjs'),
    `export class ApiError extends Error { constructor(e) { super(e.message); Object.assign(this, e); } }
export const MSG_MUITAS_CHAMADAS = 'muitas'; export const apiBase = () => ''; export const clearToken = () => {}; export const getJwt = () => null;
export const getUnidadeAtual = () => 'loja-do-topo';`,
  );
  writeFileSync(join(tmp, 'anexo-do-servidor.mjs'), `export const nomeDoAnexo = () => 'papel.pdf';`);
  for (const nome of ['br', 'dados-da-loja', 'fiscalizacao', 'visita-do-fiscal', 'pasta-do-fiscal', 'api-prazos-pessoas', 'api-fiscalizacao', 'auditoria-fiscalizacao'])
    writeFileSync(join(tmp, `${nome}.mjs`), compilar(join(front, 'lib', `${nome}.ts`)));
  const c = await abrir('fiscalizacao');
  const v = await abrir('visita-do-fiscal');
  const pf = await abrir('pasta-do-fiscal');
  const { apiFiscal } = await abrir('api-fiscalizacao');
  const { ACOES_DA_FISCALIZACAO } = await abrir('auditoria-fiscalizacao');
  const R = JSON.parse(ler(join(aqui, '..', 'roteiros', 'fiscalizacao-respostas.json')));
  const RP = JSON.parse(ler(join(aqui, '..', 'roteiros', 'fiscalizacao-pasta-respostas.json')));
  const daFiscalizacao = dtosDe(dto);
  const daPasta = dtosDe(dtoDaPasta, daFiscalizacao.dtos);
  const [DTOS, CLASSES] = [daPasta.dtos, { ...daFiscalizacao.textos, ...daPasta.textos }];
  const { comparar, opcoes } = tiposDe(lib);
  const tiposDaVisita = tiposDe(libDaVisita);
  const tiposDaPasta = tiposDe(libDaPasta);

  const regrasDaPasta = join(porta, 'pasta.regras.ts');

  // ── V74: as listas, os rótulos e os limites da tela são os da porta ──
  const daPorta = (nome) => declaradasEm(regras, nome);
  for (const [daTela, nomes] of [['ORGAOS', 'NOME_DO_ORGAO'], ['TIPOS_DO_CASO', 'NOME_DO_TIPO'], ['SITUACOES', 'NOME_DA_SITUACAO']]) {
    assert.deepEqual(c[daTela].map((x) => x.v), [...daPorta(daTela)], `${daTela}, na ordem da porta`);
    assert.deepEqual(Object.fromEntries(c[daTela].map((x) => [x.v, x.rotulo])), daPorta(nomes), `${daTela}, com o nome que o servidor escreve`);
  }
  assert.deepEqual(c.RESPONDEM.map((x) => x.v), [...daPorta('RESPONDEM')], 'quem responde');
  assert.deepEqual(c.COMO_VEM_O_PRAZO.map((x) => x.v), [...daPorta('UNIDADES_DO_PRAZO'), 'data', 'sem'], 'como o prazo vem escrito');
  assert.match(ler(dto), /COMO_VEM_O_PRAZO = \[\.\.\.UNIDADES_DO_PRAZO, 'data', 'sem'\]/);
  for (const [tipo, lista] of [
    ['Orgao', daPorta('ORGAOS')], ['TipoDoCaso', daPorta('TIPOS_DO_CASO')], ['Responde', daPorta('RESPONDEM')], ['Situacao', daPorta('SITUACOES')], ['FiltroDaSituacao', [...daPorta('SITUACOES'), 'todos']],
    ['ComoVemOPrazo', [...daPorta('UNIDADES_DO_PRAZO'), 'data', 'sem']], ['EstadoDoPapel', uniaoDe(regras, 'EstadoDoPapel')], ['AcaoDoCaso', uniaoDe(regras, 'AcaoDoCaso')],
    ['ComoEntregou', declaradasEm(dto, 'COMO_ENTREGOU')], ['ComoDecidiu', declaradasEm(dto, 'COMO_DECIDIU')],
  ])
    assert.deepEqual(opcoes(tipo), ordenada(lista), `${tipo}: as opções da porta`);
  assert.deepEqual(c.comoDecidiu('defesa').map((x) => x.v), [...declaradasEm(dto, 'COMO_DECIDIU')], 'a decisão de um auto');
  assert.deepEqual(c.comoDecidiu('resposta').map((x) => x.v), ['aceita', 'mais_papeis'], 'o pedido de informação não traz multa');
  assert.deepEqual([c.PRAZO_MAX, [...c.FOLGAS_DO_ADVOGADO], [...c.FOLGAS_DA_CONTADORA]], [daPorta('PRAZO_MAX'), [...daPorta('FOLGAS_DO_ADVOGADO')], [...daPorta('FOLGAS_DA_CONTADORA')]], 'os limites do prazo e as folgas');
  const letras = (classe, campo) => numero(CLASSES[classe], new RegExp(`Length\\((?:1, )?(\\d+), \\{ message: '${campo}:`));
  assert.deepEqual(
    c.LETRAS,
    {
      busca: letras('ListarPapeisDto', 'busca'), orgaoNome: letras('CorrigirDto', 'orgaoNome'), assunto: letras('CorrigirDto', 'assunto'), numero: letras('CorrigirDto', 'numero'),
      protocolo: letras('ProtocoloDto', 'numero'), ponto: declaradasEm(join(porta, 'na-lista-da-loja.ts'), 'LETRAS_DO_PONTO'), pergunta: letras('PerguntaDto', 'texto'),
      fiscal: letras('FiscalDto', 'nome'), matricula: letras('FiscalDto', 'matricula'),
    },
    'as letras de cada campo',
  );
  assert.equal(c.COISAS_POR_VEZ, declaradasEm(join(porta, 'na-lista-da-loja.ts'), 'MAX_POR_VEZ'));
  const textoDasPecas = ler(join(front, 'components', 'vencimentos', 'fiscalizacao', 'pecas.tsx'));
  assert.equal(/LIMITE_DA_FOTO = ([\d *]+);/.exec(textoDasPecas)[1], /LIMITE_DA_ADMISSAO = ([\d *]+);/.exec(ler(join(modulos, 'admissao', 'arquivo-da-admissao.ts')))[1], 'o tamanho da foto');

  // ── O formulário manda só o que a pessoa mudou, com a versão que ela viu ──
  const abertos = Object.entries(R).filter(([k]) => k.startsWith('aberto · '));
  assert.ok(abertos.length >= 20, 'achei as gavetas');
  for (const [k, g] of abertos) {
    const intacto = c.corpoDoCaso(c.formDoCaso(g.campos), g.campos, g.versao, g.papel);
    assert.deepEqual([intacto, c.mudouAlgo(intacto)], [{ versao: g.versao }, false], `${k}: abrir e guardar não muda nada`);
  }
  const { campos: doVigi } = R['aberto · vigi'];
  const mudando = (campos, novo, papel = 'papel') => c.corpoDoCaso({ ...c.formDoCaso(campos), ...novo }, campos, 7, papel);
  assert.deepEqual(
    [
      { assunto: '  ' }, { numero: ' 9  /2027 ' }, { prazoComo: 'sem', prazoQuantos: '' }, { prazoComo: 'data', prazoQuantos: '', prazoAte: '2027-04-20' }, { prazoComo: '', prazoQuantos: '' }, { prazoQuantos: '12' },
      { multa: '5284.30' }, { orgao: 'outro', orgaoNome: ' Meio  ambiente ' }, { recebidoHora: '' }, { orgao: 'trabalho', caixaDia: '2027-04-01' }, { caixaDia: '2027-04-01' }, { responde: 'loja' },
    ].map((x) => mudando(doVigi, x)),
    [
      { versao: 7, assunto: null }, { versao: 7, numero: '9 /2027' }, { versao: 7, prazoComo: 'sem' }, { versao: 7, prazoComo: 'data', prazoAte: '2027-04-20' }, { versao: 7, prazoComo: null },
      { versao: 7, prazoComo: 'dias', prazoQuantos: 12 }, { versao: 7, multa: 528430 }, { versao: 7, orgao: 'outro', orgaoNome: 'Meio ambiente' }, { versao: 7, recebidoHora: null },
      { versao: 7, orgao: 'trabalho', caixaDia: '2027-04-01' }, { versao: 7 }, { versao: 7, responde: 'loja' },
    ],
    'cada campo que muda',
  );
  assert.deepEqual(mudando(R['aberto · dez'].campos, { tipo: 'informacao' }), { versao: 7, tipo: 'informacao', multa: null }, 'o papel que deixa de ser auto perde a multa');
  assert.deepEqual(mudando(R['aberto · bal'].campos, { orgao: 'procon', assunto: 'Preço na porta', numero: '1', multa: '10' }, 'sem_papel'), { versao: 7, orgao: 'procon', assunto: 'Preço na porta' }, 'a visita sem papel não tem número nem multa');
  // Nenhum corpo do formulário leva um campo que a porta não lê.
  for (const k of Object.keys(mudando(doVigi, { orgao: 'outro', orgaoNome: 'x', tipo: 'informacao', responde: 'loja', assunto: 'x', numero: 'x', recebidoDia: '2027-04-01', recebidoHora: '09:00', prazoComo: 'horas', prazoQuantos: '9' })))
    assert.ok(k in DTOS.CorrigirDto, `${k}: a porta lê`);

  // O que falta, pela regra que o servidor confere de novo.
  const falta = (novo, o = {}) => c.faltaNoCaso({ ...c.formDoCaso(doVigi), ...novo }, { hoje: '2027-04-08', papel: 'papel', conferindo: false, ...o });
  assert.deepEqual(falta({}), {});
  assert.deepEqual(
    [
      [{ orgao: 'outro', orgaoNome: ' ' }], [{ prazoComo: '' }, { conferindo: true }], [{ prazoComo: '' }], [{ prazoQuantos: '' }], [{ prazoQuantos: '0' }], [{ prazoQuantos: '366' }], [{ prazoComo: 'data', prazoAte: '' }],
      [{ prazoComo: 'data', prazoAte: '2027-04-05' }], [{ recebidoDia: '' }], [{ recebidoDia: '2027-04-09' }], [{ recebidoDia: '2020-01-01' }], [{ orgao: 'trabalho', caixaDia: '2027-04-07' }], [{ orgao: 'trabalho', caixaDia: '2027-04-09' }],
      [{ orgao: 'trabalho', recebidoDia: '', recebidoHora: '', caixaDia: '2027-04-01' }], [{ prazoComo: 'sem', prazoQuantos: '', recebidoDia: '', recebidoHora: '' }], [{ prazoComo: '', recebidoDia: '' }, { papel: 'sem_papel', conferindo: true }],
    ].map((x) => Object.keys(falta(...x)).join()),
    ['orgaoNome', 'prazoComo', '', 'prazoQuantos', 'prazoQuantos', 'prazoQuantos', 'prazoAte', 'prazoAte', 'recebidoDia', 'recebidoDia', 'recebidoDia', 'caixaDia', 'caixaDia', '', '', ''],
    'o que falta em cada caso',
  );
  assert.deepEqual([c.faltaNasCoisas(' \n '), c.faltaNasCoisas('a\n\nb'), !!c.faltaNasCoisas('a\n'.repeat(11)), !!c.faltaNasCoisas('a'.repeat(201))], ['Escreva o que é para arrumar, uma coisa por linha.', '', true, true]);
  assert.deepEqual([c.maisDias('2027-02-27', 3), c.maisDias('2028-02-28', 1), c.maisDias('2027-01-01', -1)], ['2027-03-02', '2028-02-29', '2026-12-31']);

  // Os ajustes: a tela tem um controle para cada um, e manda só o que mudou.
  const naTela = c.ajustesNaTela(R.ajustes);
  const chaves = Object.keys(DTOS.SalvarAjustesDto).filter((k) => k !== 'versao');
  assert.deepEqual(ordenada(Object.keys(naTela)), ordenada(chaves), 'cada ajuste da porta tem o controle dele');
  const daTelaDosAjustes = ler(join(front, 'components', 'vencimentos', 'fiscalizacao', 'ajustes-da-fiscalizacao.tsx'));
  for (const k of chaves) assert.match(daTelaDosAjustes, new RegExp(`id: '${k}', rotulo: '[^']+',[\\s\\S]*?tipo: '(chave|selecao)'`), `${k}: o controle na tela`);
  // Os dois avisos ao presidente se ligam no Mister. O roteiro vê cada estado, menos o "sempre": nenhum deles é obrigatório ainda.
  assert.deepEqual(opcoes('ComoEstaOAviso'), ordenada(uniaoDe(join(porta, 'os-avisos.ts'), 'ComoEstaOAviso')), 'como está cada aviso');
  const comoEstao = Object.entries(R).filter(([k]) => /^ajustes( ·|$)/.test(k)).flatMap(([, a]) => Object.values(a.avisos));
  for (const x of opcoes('ComoEstaOAviso')) if (x !== 'sempre') assert.ok(comoEstao.includes(x), `"${x}": nenhuma resposta gravada mostra o aviso assim`);
  assert.deepEqual(c.corpoDosAjustes(naTela, [], 3), { versao: 3 });
  assert.deepEqual(c.corpoDosAjustes({ ...naTela, advogado: '7', gerenteVisitas: false }, chaves, 3), { versao: 3, advogado: 7, contadora: 3, avisarAdvogado: false, gerentePapeis: true, lembrarFotos: true, gerenteVisitas: false });

  // ── Com o fiscal ao lado: o que fazer e o que não fazer são os do protótipo, em cada momento e para cada fiscal ──
  const frases = join(porta, 'visita.frases.ts');
  assert.deepEqual(tiposDaVisita.opcoes('Momento'), ordenada(uniaoDe(frases, 'MomentoDaVisita')), 'os momentos que o servidor conhece');
  assert.deepEqual(tiposDaVisita.opcoes('EstadoDoAviso'), ordenada(uniaoDe(frases, 'EstadoDoAviso')), 'como vai o aviso ao presidente');
  const NO_DESENHO = { chegou: 'chegou', olhando: 'olha', foi: 'foi' };
  assert.deepEqual(
    v.MOMENTOS.map((m) => [NO_DESENHO[m.v], m.rotulo]),
    [...ler(prototipo).matchAll(/data-grupo="a-mom" data-valor="(\w+)"[^>]*>([^<]+)</g)].map((m) => [m[1], m[2]]),
    'os três momentos',
  );
  const doQueFazer = ['o-que-fazer', 'fotos-da-visita'].map((a) => ler(join(front, 'components', 'vencimentos', 'fiscalizacao', `${a}.tsx`))).join('\n');
  const DOS_QUATRO = { vigilancia: 'vigi', procon: 'procon', trabalho: 'trab', bombeiros: 'bomb' };
  for (const [orgao, quem] of Object.entries(DOS_QUATRO))
    for (const { v: momento } of v.MOMENTOS) {
      const d = visitaNoDesenho(quem, NO_DESENHO[momento]);
      const daTela = v.oQueFazer(momento, orgao).map((f) => {
        if (f.id !== 'papeis') return [f.titulo, f.texto];
        const [prontos, total] = d.agora.find((x) => x.titulo === f.titulo).texto.match(/\d+/g).map(Number);
        return [f.titulo, v.quantosProntos({ prontos, total })];
      });
      assert.deepEqual(daTela, d.agora.map((x) => [x.titulo, x.texto]), `${orgao}, "${momento}": o que fazer`);
      assert.deepEqual([...v.NAO_FACA], d.nao, 'o que não fazer');
      for (const botao of d.agora.flatMap((x) => x.botoes)) assert.match(doQueFazer, new RegExp(`'${botao}'|>\\s*${botao}\\s*<`), `${orgao}, "${momento}": o botão "${botao}"`);
    }
  for (const orgao of daPorta('ORGAOS')) {
    // Os outros três órgãos não têm um pedido de sempre, e o presidente pode desligar o lembrete das fotos.
    const ids = (lembrar) => v.oQueFazer('olhando', orgao, lembrar).map((f) => f.id);
    assert.deepEqual([ids(true).length, ids(true)[0], ids(true).at(-1)], [orgao in DOS_QUATRO ? 3 : 2, 'foto', 'pergunta'], `${orgao}: enquanto ele olha`);
    assert.deepEqual(ids(false), ids(true).slice(1), `${orgao}: sem o lembrete das fotos`);
  }
  assert.deepEqual([[0, 5], [1, 5], [2, 5], [1, 1]].map(([prontos, total]) => v.quantosProntos({ prontos, total })), ['Nenhum está pronto por aqui. Mostre os da loja', '1 de 5 está pronto', '2 de 5 estão prontos', '1 de 1 está pronto']);
  // Quem volta a uma visita entra no momento em que ela está.
  const primeira = (nome) => R[`visitas · ${nome}`].visitas[0];
  assert.deepEqual(['avisando', 'não saiu', 'olhando', 'saiu', 'ficou aberta'].map((nome) => v.momentoDe(primeira(nome))), ['chegou', 'chegou', 'olhando', 'foi', 'foi'], 'em que momento a tela abre');
  // Quem é o fiscal: vai só o que a pessoa mudou, e o campo esvaziado vai nulo.
  const { fiscal } = primeira('olhando');
  assert.equal(v.oFiscal(fiscal), `${fiscal.nome}, matrícula ${fiscal.matricula}`);
  assert.deepEqual(
    [[' Ana  Prado ', 'VS-118', null], [fiscal.nome, fiscal.matricula, fiscal], [fiscal.nome, 'VS-119', fiscal], ['', fiscal.matricula, fiscal], ['', '', null]].map((x) => v.oFiscalQueVai(...x)),
    [{ nome: 'Ana Prado', matricula: 'VS-118' }, {}, { matricula: 'VS-119' }, { nome: null }, {}],
    'quem é o fiscal',
  );

  // ── A pasta: os limites, as listas e o que a tela diz antes de mandar ──
  const doEnvio = join(porta, 'pasta-envio.service.ts');
  const itens = join(porta, 'pasta.itens.ts');
  assert.deepEqual(
    [pf.LETRAS_DO_TEXTO, pf.DIAS_DA_PASTA, pf.DIAS_DO_CLIENTE],
    [declaradasEm(join(porta, 'pasta.texto.ts'), 'LETRAS_DO_TEXTO'), declaradasEm(regrasDaPasta, 'DIAS_DA_PASTA'), declaradasEm(doEnvio, 'DIAS_DO_CLIENTE')],
    'as letras do texto e os dias',
  );
  const daLiberacao = CLASSES.LiberarClienteDto;
  assert.deepEqual([pf.LETRAS_DO_MOTIVO.de, pf.LETRAS_DO_MOTIVO.ate], /Length\((\d+), (\d+)/.exec(daLiberacao).slice(1).map(Number), 'as letras do motivo');
  assert.equal(pf.PEDIDOS_POR_VEZ, numero(daLiberacao, /ArrayMaxSize\((\d+)/), 'os pedidos de cada vez');
  assert.deepEqual(pf.CAMPOS_DO_CLIENTE.map((x) => x.v), [...declaradasEm(join(porta, 'pasta.cliente.ts'), 'CAMPOS_DO_CLIENTE')], 'os dados do cliente');
  for (const tipo of ['Gaveta', 'EstadoDoItem', 'Especie']) assert.deepEqual(tiposDaPasta.opcoes(tipo), ordenada(uniaoDe(itens, tipo)), `${tipo}: as opções do servidor`);
  assert.deepEqual(opcoes('ComoEAPasta'), ordenada(uniaoDe(regrasDaPasta, 'ComoEAPasta')), 'o que o papel tem: a pasta ou a resposta da loja');
  const [HOJE, faltam] = ['2027-04-08', (d, max = pf.DIAS_DA_PASTA) => Object.keys(pf.faltaNosDias(d, { hoje: '2027-04-08', max })).join()];
  assert.deepEqual(
    [
      { de: '', ate: '' }, { de: '2027-01-01', ate: '' }, { de: '2027-01-02', ate: '2027-01-01' }, { de: '2027-04-01', ate: '2027-04-09' }, { de: '2026-04-08', ate: '2027-04-08' }, { de: '2026-04-07', ate: '2027-04-08' },
      { de: '2027-04-08', ate: '2027-04-08' },
    ].map((d) => faltam(d)),
    ['de', 'ate', 'de', 'ate', '', 'ate', ''],
    'os dias da pasta',
  );
  assert.deepEqual([{ de: '2027-01-01', ate: '2027-02-01' }, { de: '2027-01-01', ate: '2027-02-02' }].map((d) => faltam(d, pf.DIAS_DO_CLIENTE)), ['', 'ate'], 'os dias do dado de cliente');
  assert.deepEqual(pf.osPedidos(' 123, #124;125  123 '), ['123', '124', '125']);
  const certa = { campos: ['nome'], de: HOJE, ate: HOJE, pedidos: '', motivo: 'Informar quem comprou' };
  assert.deepEqual(
    [{}, { campos: [] }, { pedidos: 'dez mil, á' }, { pedidos: Array.from({ length: 21 }, (_, i) => i).join() }, { motivo: ' oi ' }].map((x) => Object.keys(pf.faltaNaLiberacao({ ...certa, ...x }, HOJE)).join()),
    ['', 'campos', 'pedidos', 'pedidos', 'motivo'],
    'o que falta na liberação',
  );
  // O que se tirou volta com um toque; o dado de cliente, só com outra liberação.
  const daPastaDe = (nome) => RP[`pasta · ${nome}`];
  const tirado = daPastaDe('procon, sem os fornecedores').so.find((i) => i.especie === 'tirado');
  assert.equal(pf.oQueVolta(tirado), 'fornecedores');
  assert.equal(pf.oQueVolta({ chave: 'tirado:clientes', especie: 'tirado' }), null);
  assert.deepEqual(pf.nomesDe([{ nome: 'Notas de compra' }, { nome: 'AVCB' }, { nome: 'O texto' }]), 'notas de compra, AVCB e o texto');
  const comCliente = daPastaDe('procon, com dado de cliente');
  assert.deepEqual(
    [pf.oQueVai(comCliente, false), pf.oQueVai(comCliente, true), pf.oQueVai({ ...comCliente, mudouDepois: comCliente.mudouDepois.filter((m) => m.chave === '#texto') }, true)],
    [`${comCliente.envio.papeis} papéis, num arquivo só`, 'Só o que é novo: 1 papel, num arquivo só', 'Só o texto e a página separada, num arquivo só'],
    'o que vai desta vez',
  );
  // O que falta nunca some: o que está fora da parte do fiscal está à vista, e tirar um papel não o esconde.
  for (const [k, p] of Object.entries(RP).filter(([k]) => k.startsWith('pasta · '))) {
    const foraDaPasta = [...p.tirados.map((i) => `tirado:${i.chave}`)];
    for (const chave of foraDaPasta) assert.ok(p.so.some((i) => i.chave === chave), `${k}: ${chave} continua à vista`);
    assert.ok(p.fora.length >= 1 && p.fora.some((x) => /cliente/.test(x)), `${k}: o que fica de fora`);
  }

  // ── ERR-1919: cada resposta gravada do serviço cabe inteira no tipo que a tela lê, sem faltar nem sobrar campo ──
  /** [os nomes, o tipo, de que arquivo] */
  const DO_TIPO = [
    [/^lista · gerente/, 'ListaDoGerente'],
    [/^lista( ·|$)/, 'ListaDoPresidente'],
    [/^aberto · /, 'CasoAberto'],
    [/^ajustes( ·|$)/, 'AjustesDaFiscalizacao'],
    [/^mandar( · gerente(, já estava)?)?$/, 'Mandado'],
    [/^(protocolo|decisao|desfazer|conferir|corrigir|corrigir a visita|fiscal|saiu|orientou|engano)$/, 'Guardado'],
    [/^visitas · /, 'VisitasNaTela', tiposDaVisita],
    [/^mostrar · /, 'MostrarNaTela', tiposDaVisita],
    [/^pasta · /, 'PastaNaTela', tiposDaPasta],
    [/^gaveta · /, 'GavetaDaPasta', tiposDaPasta],
    [/^envio · /, 'CopiaDoEnvio', tiposDaPasta],
    [/^preparo · /, 'PreparoDaPasta', tiposDaPasta],
    [/^saida( ·|$)/, 'Saiu', tiposDaPasta],
    [/^cliente$/, 'Liberou', tiposDaPasta],
    [/^mudar$/, 'Guardado'],
  ];
  /** O que se confere aqui mesmo, sem um tipo com nome. */
  const SOLTAS = {
    disponivel: { ligada: true, papel: 'presidente' }, 'disponivel · gerente': { ligada: true, papel: 'gerente' }, pontos: { ok: true, novos: 2 }, feito: { ok: true }, descartar: { ok: true },
    'foto da visita': { ok: true }, pergunta: { ok: true },
  };
  // O começo da visita devolve o que todo envio devolve, e se ela já estava aberta.
  for (const [nome, ja] of [['comecar', false], ['comecar · já estava', true]]) {
    const { jaEstava, ...comecou } = R[nome];
    assert.deepEqual([comparar(comecou, 'Guardado', nome), jaEstava], [[], ja], nome);
  }
  const sobraram = [];
  let comparadas = 0;
  const { ids: _ids, lojas: _lojas, ...daPastaGravada } = RP;
  for (const [nome, valor] of [...Object.entries(R), ...Object.entries(daPastaGravada)]) {
    if (nome.startsWith('recusa · ')) {
      assert.ok(valor.status >= 400 && valor.status < 500 && valor.code && valor.message, `${nome}: diz por quê`);
      continue;
    }
    if (nome in SOLTAS) assert.deepEqual(valor, SOLTAS[nome], nome);
    // A caixa do leitor de documentos é de outra tela, e o começo da visita já foi conferido.
    else if (nome !== 'leitor · mandados' && !nome.startsWith('comecar')) {
      const achado = DO_TIPO.find(([qual]) => qual.test(nome));
      if (!achado) {
        sobraram.push(nome);
        continue;
      }
      assert.deepEqual((achado[2]?.comparar ?? comparar)(valor, achado[1], nome).slice(0, 5), [], `${nome}: a resposta do servidor e o tipo ${achado[1]} da tela`);
    } else continue;
    comparadas++;
  }
  assert.deepEqual(sobraram, [], 'as respostas que ninguém comparou com um tipo');
  // Cada situação, cada ação e cada estado que o servidor devolve aparece em alguma resposta: a tela é vista com todos.
  const vistos = (campo) => ordenada(new Set(abertos.flatMap(([, g]) => g[campo])));
  assert.deepEqual([vistos('situacao'), vistos('acoes'), vistos('papel')], [opcoes('Situacao'), opcoes('AcaoDoCaso'), opcoes('EstadoDoPapel')], 'o que as respostas gravadas cobrem');
  const osDaVisita = Object.entries(R).filter(([k]) => k.startsWith('visitas · ')).flatMap(([, x]) => x.visitas);
  const osParaMostrar = Object.entries(R).filter(([k]) => k.startsWith('mostrar · ')).map(([, x]) => x);
  assert.deepEqual(ordenada(new Set(osDaVisita.map((x) => x.aviso))), tiposDaVisita.opcoes('EstadoDoAviso'), 'o aviso em cada estado');
  assert.deepEqual(ordenada(new Set(osParaMostrar.map((x) => x.orgao))), opcoes('Orgao'), 'os papéis de cada fiscal');

  // ── QF-11: a gerência não recebe nada do papel do fiscal, nem o que é da outra loja ──
  const daGerencia = Object.entries(R).filter(([k]) => /gerente/.test(k) || (/^(visitas|mostrar) · /.test(k) && !/presidente/.test(k)));
  assert.ok(daGerencia.length >= 20, 'achei as respostas da gerência');
  const comPapel = abertos.map(([, g]) => g).filter((g) => g.papel !== 'sem_papel');
  const doPapel = new Set(comPapel.flatMap((g) => [g.campos.assunto, g.campos.numero, g.recado?.mensagem, g.recado?.link, ...g.quem.filter((q) => q.responde !== 'loja').map((q) => q.nome), ...g.prazo.map((l) => l.nota)]).filter(Boolean));
  assert.ok(doPapel.size >= 15, 'achei o que está no papel');
  const [centro, norte] = R.lista.lojas.map((l) => l.nome);
  for (const [k, valor] of daGerencia) {
    const texto = JSON.stringify(valor);
    for (const x of doPapel) assert.ok(!texto.includes(JSON.stringify(x).slice(1, -1)), `${k}: a gerência recebeu "${x}"`);
    assert.doesNotMatch(texto, /multa|defesa|protocolo|infração|R\$|advogad|[Dd]ia seguro|[Úú]ltimo dia/, `${k}: nem uma palavra do papel`);
    assert.ok(!texto.includes(/Centro|nada guardado/.test(k) ? norte : centro), `${k}: nada da outra loja`);
  }

  // ── V100 e V158: cada chamada do cliente existe na porta e leva só o que o DTO lê, com tudo o que ele exige ──
  const chamadas = [];
  globalThis.fetch = async (url, o = {}) => {
    const partes = o.body instanceof FormData ? [...o.body] : [];
    const corpo = o.body instanceof FormData ? Object.fromEntries(partes.filter(([, v]) => typeof v === 'string')) : o.body ? JSON.parse(o.body) : undefined;
    chamadas.push({ metodo: o.method ?? 'GET', url: String(url), corpo, arquivos: partes.filter(([, v]) => typeof v !== 'string').map(([k]) => k), loja: o.headers?.['X-Unidade-Id'] ?? null, tipo: o.headers?.['Content-Type'] ?? null });
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({}), blob: async () => new Blob([]) };
  };
  const rotas = rotasDe(join(porta, 'fiscalizacao.controller.ts'));
  assert.ok(rotas.length === 38 && new Set(rotas).size === 38, `as rotas da porta (${rotas.length})`);
  const P = '/fiscalizacao';
  const foto = new File(['x'], 'foto.jpg', { type: 'image/jpeg' });
  const id = 'c1';
  const PASTA = `${P}/casos/:id/pasta`;
  const comPin = { versao: 1, pin: '123456', chave: 'k' };
  /** [a chamada, a rota, o DTO, quais campos opcionais vão, os arquivos que vão] */
  const CASOS = [
    [() => apiFiscal.disponivel(), `GET ${P}/disponivel`],
    [() => apiFiscal.listar(), `GET ${P}/papeis`],
    [() => apiFiscal.listar({ situacao: 'todos', busca: '', lojaId: '' }), `GET ${P}/papeis`],
    [() => apiFiscal.listar({ situacao: 'urgente', busca: 'x'.repeat(200), lojaId: 'l1' }), `GET ${P}/papeis`, 'ListarPapeisDto', ['situacao', 'busca', 'lojaId']],
    [() => apiFiscal.mandar({ recebidoDia: '2027-04-08' }, [foto, foto]), `POST ${P}/papeis`, 'MandarPapelDto', [], ['fotos', 'fotos']],
    [
      () => apiFiscal.mandar({ recebidoDia: '2027-04-08', recebidoHora: '09:50', lojaId: 'l1', visitaId: 'v1', orgao: 'outro', orgaoNome: 'x' }, [foto]), `POST ${P}/papeis`, 'MandarPapelDto',
      ['recebidoHora', 'lojaId', 'visitaId', 'orgao', 'orgaoNome'], ['fotos'],
    ],
    [() => apiFiscal.abrir(id), `GET ${P}/casos/:id`],
    [() => apiFiscal.arquivo(id), `GET ${P}/casos/:id/arquivo`],
    [() => apiFiscal.corrigir(id, { versao: 1, assunto: null }), `PUT ${P}/casos/:id`, 'CorrigirDto', ['assunto']],
    [() => apiFiscal.conferir(id, { versao: 0, prazoComo: 'sem' }), `POST ${P}/casos/:id/conferir`, 'CorrigirDto', ['prazoComo']],
    [() => apiFiscal.descartar(id, 1), `POST ${P}/casos/:id/descartar`, 'VersaoDto'],
    [() => apiFiscal.protocolo(id, { versao: 1, como: 'defesa', numero: 'P-1', dia: '2027-04-08', quem: 'loja' }, foto), `POST ${P}/casos/:id/protocolo`, 'ProtocoloDto', ['como', 'numero', 'quem'], ['arquivo']],
    [() => apiFiscal.protocolo(id, { versao: 1, como: 'defesa', semNumero: true, dia: '2027-04-08', quem: 'loja' }, null), `POST ${P}/casos/:id/protocolo`, 'ProtocoloDto', ['como', 'semNumero', 'quem']],
    [() => apiFiscal.decisao(id, { versao: 1, como: 'aceita', dia: '2027-04-08' }, null), `POST ${P}/casos/:id/decisao`, 'DecisaoDto'],
    [
      () => apiFiscal.decisao(id, { versao: 1, como: 'multa', dia: '2027-04-08', valor: 10, prazoComo: 'dias', prazoQuantos: 20 }, foto), `POST ${P}/casos/:id/decisao`, 'DecisaoDto', ['valor', 'prazoComo', 'prazoQuantos'],
      ['arquivo'],
    ],
    [() => apiFiscal.decisao(id, { versao: 1, como: 'mais_papeis', dia: '2027-04-08', prazoComo: 'data', prazoAte: '2027-04-30' }, null), `POST ${P}/casos/:id/decisao`, 'DecisaoDto', ['prazoComo', 'prazoAte']],
    [() => apiFiscal.desfazer(id, 1), `POST ${P}/casos/:id/desfazer`, 'VersaoDto'],
    [() => apiFiscal.porNaLista(id, { chave: 'k', texto: 'x' }), `POST ${P}/casos/:id/pontos`, 'NovosPontosDto'],
    [() => apiFiscal.porNaLista(id, { chave: 'k', texto: 'x', ate: '2027-04-08' }), `POST ${P}/casos/:id/pontos`, 'NovosPontosDto', ['ate']],
    [() => apiFiscal.feito(id, '2027-04-08', foto), `POST ${P}/pontos/:id/feito`, 'FeitoDto', [], ['arquivo']],
    [() => apiFiscal.feito(id, '2027-04-08', null), `POST ${P}/pontos/:id/feito`, 'FeitoDto'],
    [() => apiFiscal.desfazerFeito(id), `POST ${P}/pontos/:id/desfazer`],
    [() => apiFiscal.tirarDaLista(id), `POST ${P}/pontos/:id/tirar`],
    [() => apiFiscal.foto(id), `GET ${P}/fotos/:id`],
    [() => apiFiscal.visitas(), `GET ${P}/visitas`],
    [() => apiFiscal.mostrar('vigilancia', null), `GET ${P}/mostrar`, 'MostrarDto'],
    [() => apiFiscal.mostrar('vigilancia', 'l1'), `GET ${P}/mostrar`, 'MostrarDto', ['lojaId']],
    [() => apiFiscal.comecar({ chave: 'k', orgao: 'procon' }), `POST ${P}/visitas`, 'ComecarVisitaDto'],
    [() => apiFiscal.comecar({ chave: 'k', orgao: 'procon', lojaId: 'l1' }), `POST ${P}/visitas`, 'ComecarVisitaDto', ['lojaId']],
    [() => apiFiscal.corrigirQuemVeio(id, 1, 'procon'), `PUT ${P}/visitas/:id`, 'CorrigirVisitaDto'],
    [() => apiFiscal.quemEOFiscal(id, { versao: 1, nome: 'x' }), `POST ${P}/visitas/:id/fiscal`, 'FiscalDto', ['nome']],
    [() => apiFiscal.quemEOFiscal(id, { versao: 1, nome: null, matricula: 'x' }), `POST ${P}/visitas/:id/fiscal`, 'FiscalDto', ['nome', 'matricula']],
    [() => apiFiscal.perguntou(id, { chave: 'k', texto: 'x' }), `POST ${P}/visitas/:id/perguntas`, 'PerguntaDto'],
    [() => apiFiscal.fotoDaVisita(id, foto), `POST ${P}/visitas/:id/fotos`, null, [], ['arquivo']],
    [() => apiFiscal.saiu(id, 1, true), `POST ${P}/visitas/:id/saiu`, 'SaiuDto'],
    [() => apiFiscal.soOrientou(id, { versao: 1 }), `POST ${P}/visitas/:id/orientou`, 'OrientouDto'],
    [() => apiFiscal.soOrientou(id, { versao: 1, texto: 'x', ate: '2027-05-08' }), `POST ${P}/visitas/:id/orientou`, 'OrientouDto', ['texto', 'ate']],
    [() => apiFiscal.foiEngano(id, 1), `POST ${P}/visitas/:id/engano`, 'VersaoDto'],
    [() => apiFiscal.ajustes(), `GET ${P}/ajustes`],
    [() => apiFiscal.salvarAjustes(c.corpoDosAjustes(naTela, chaves, 1)), `PUT ${P}/ajustes`, 'SalvarAjustesDto', chaves],
    [() => apiFiscal.pasta(id), `GET ${PASTA}`],
    ...[{ tirar: 'curso' }, { por: 'curso' }, { perguntar: 'n1' }, { naoPerguntar: 'n1' }, { de: '2027-01-01', ate: '2027-01-31' }, { de: null, ate: null }, { texto: 'x', textoDe: 'r' }, { texto: null }].map((m) => [
      () => apiFiscal.mudarPasta(id, 1, m), `PUT ${PASTA}`, 'MudarPastaDto', Object.keys(m),
    ]),
    [() => apiFiscal.baixarPasta(id), `GET ${PASTA}/arquivo`],
    [() => apiFiscal.gavetaDaPasta(id, 'notas'), `GET ${PASTA}/papeis/:chave`],
    [() => apiFiscal.papelDaPasta(id, 'arrumado:n1'), `GET ${PASTA}/papeis/:chave/arquivo`],
    [() => apiFiscal.papelDaPasta(id, 'notas', 'n1'), `GET ${PASTA}/papeis/:chave/arquivo`, 'peca'],
    [() => apiFiscal.oQueSaiu(id, 'e1'), `GET ${PASTA}/envios/:envio`],
    [() => apiFiscal.baixarACopia(id, 'e1'), `GET ${PASTA}/envios/:envio/arquivo`],
    [() => apiFiscal.prepararPasta(id, 'pasta'), `POST ${PASTA}/preparo`, 'PreparoDto'],
    [() => apiFiscal.mandarPasta(id, { ...comPin, visto: 'v', pessoas: ['p'], escrito: 'enviar 1' }), `POST ${PASTA}/saida`, 'SaidaDto'],
    [() => apiFiscal.mandarPasta(id, { ...comPin, visto: 'v', pessoas: ['p'], escrito: 'enviar 1', tudo: true }), `POST ${PASTA}/saida`, 'SaidaDto', ['tudo']],
    [() => apiFiscal.liberarCliente(id, { ...comPin, campos: ['nome'], de: '2027-01-01', ate: '2027-01-01', pedidos: ['1'], motivo: 'x' }), `POST ${PASTA}/cliente`, 'LiberarClienteDto', ['pedidos']],
  ];
  for (const [chamar, rota, classe, opcionais = [], arquivos = []] of CASOS) {
    chamadas.length = 0;
    await chamar();
    assert.equal(chamadas.length, 1, `${rota}: uma chamada`);
    const [m] = chamadas;
    assert.ok(rotas.includes(rota), `${rota} existe na porta`);
    assert.deepEqual([m.metodo, m.loja, m.arquivos], [rota.split(' ')[0], 'loja-do-topo', arquivos], `${rota}: o método, a loja em uso e os arquivos`);
    const [semConsulta, consulta] = m.url.split('?');
    assert.match(semConsulta, new RegExp(`^${rota.replace(/^\w+ /, '').replace(/:\w+/g, '[^/?]+')}$`), `${rota}: o caminho`);
    if (!classe) {
      assert.ok(!consulta && Object.keys(m.corpo ?? {}).length === 0, `${rota}: não leva nada`);
      continue;
    }
    const q = consulta ? Object.fromEntries(new URLSearchParams(consulta)) : m.corpo;
    // Um arquivo só da linha: a consulta de um campo, lida na própria rota.
    if (classe === 'peca') {
      assert.deepEqual(q, { peca: 'n1' }, `${rota}: a peça`);
      assert.match(ler(join(porta, 'fiscalizacao.controller.ts')), /@Query\('peca'\)/);
      continue;
    }
    assert.deepEqual(ordenada(Object.keys(q)), ordenada([...Object.keys(DTOS[classe]).filter((k) => DTOS[classe][k]), ...opcionais]), `${rota}: os campos que vão e os da porta`);
    for (const k of opcionais) assert.equal(DTOS[classe][k], false, `${rota}: ${k} é opcional`);
    if (q.busca) assert.equal(q.busca.length, c.LETRAS.busca, 'a busca comprida é cortada no que a porta aceita');
  }
  assert.deepEqual(ordenada(new Set(CASOS.map(([, rota]) => rota))), ordenada(rotas), 'as rotas da porta e as desta tabela');
  const conferidas = CASOS.map(([chamar]) => String(chamar)).join('\n');
  assert.deepEqual(Object.keys(apiFiscal).filter((f) => !conferidas.includes(`apiFiscal.${f}(`)), [], 'as chamadas do cliente que ninguém conferiu');

  // ── A Auditoria: cada ação que o servidor grava tem nome na tela, e nenhuma sobra ──
  const doModulo = readdirSync(porta).filter((a) => a.endsWith('.ts') && !a.includes('spec')).map((a) => join(porta, a));
  // O PIN e o caminho por onde a pasta sai são de outras peças: as recusas deles também chegam a esta tela.
  const deFora = ['pacote-contador/pacote.avulso.ts', 'pacote-contador/pacote-avulso.service.ts', 'pacote-contador/pacote.comum.ts'].map((a) => join(modulos, a));
  const servidor = [...doModulo, dto, dtoDaPasta, ...deFora].map(ler).join('\n');
  const daGestao = new Set([...servidor.matchAll(/\.trilha\(tx, u, '(\w+)',[^\n]*'gerencia'\)/g)].map((m) => m[1]));
  assert.ok(daGestao.size === 4, `o que a gerência lê (${[...daGestao].join(', ')})`);
  assert.match(ler(join(modulos, 'mister', 'mister-aprovacao.service.ts')), /ACAO_PIN_ERRADO_NA_FISCALIZACAO = 'so_presidente_fiscalizacao_pin_errado'/);
  const dosEventos = [...uniaoDe(join(porta, 'fiscalizacao.comum.ts'), 'TipoDoEvento'), 'ajustes', ...uniaoDe(join(porta, 'vez-do-caso.service.ts'), 'AcaoDaPasta'), 'pin_errado'];
  // Só o que a loja arruma é da gerência; a foto da visita é do presidente, e a de como ficou, da loja.
  const soDoPresidente = dosEventos.filter((e) => !daGestao.has(e) || e === 'foto');
  const DOS_VENCIMENTOS = ['vencimentos.service.ts', 'leitor/leitor-acoes.service.ts', 'leitor/caixa.service.ts', 'leitor/leitor.service.ts'].flatMap((a) =>
    [...ler(join(modulos, 'vencimentos', a)).matchAll(/'(vencimento\.[a-z.]+)'/g)].map((m) => m[1]),
  ).filter((a) => a !== 'vencimento.leitura.ajustes');
  assert.deepEqual(
    ordenada(Object.keys(ACOES_DA_FISCALIZACAO)),
    ordenada([...soDoPresidente.map((e) => `so_presidente_fiscalizacao_${e}`), ...[...daGestao].map((e) => `fiscalizacao_${e}`), ...new Set(DOS_VENCIMENTOS)].map((a) => a.replace(/^vencimento\./, 'so_presidente_vencimento.'))),
    'as ações e os nomes',
  );
  assert.match(ler(join(front, 'app', 'auditoria', 'page.tsx')), /\.\.\.ACOES_DA_FISCALIZACAO/);

  // ── Os arquivos das telas ──
  const pasta = join(front, 'components', 'vencimentos', 'fiscalizacao');
  const telas = [lib, libDaVisita, libDaPasta, join(front, 'lib', 'api-fiscalizacao.ts'), join(front, 'components', 'vencimentos', 'vencimentos-em-partes.tsx'), ...readdirSync(pasta).map((a) => join(pasta, a))];
  // Cada recusa que a tela trata pelo código é uma que o servidor manda.
  const daTela = new Set(['INTERNAL_ERROR', 'NETWORK', 'AUTH_UNAUTHENTICATED', 'MUITAS_CHAMADAS', 'NAO_MANDOU']);
  const codigos = new Set([...c.PEDE_RELER, ...telas.flatMap((t) => [...ler(t).matchAll(/code === '([A-Z_]+)'/g)].map((m) => m[1]))].filter((x) => !daTela.has(x)));
  assert.ok(codigos.size >= 12, 'achei os códigos que a tela trata');
  for (const code of codigos) assert.ok(servidor.includes(`'${code}'`), `o servidor manda ${code}`);
  const semComentario = (texto) => texto.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((l) => l.replace(/(^|\s)\/\/.*$/, '')).join('\n');
  for (const t of telas) {
    const texto = semComentario(ler(t));
    const nome = t.slice(front.length + 1);
    // V46: o "hoje" e a hora da loja vêm do servidor.
    assert.doesNotMatch(texto, /toISOString\(\)|new Date\(|Date\.now\(\)|hojeNaLoja/, `${nome}: o dia da loja`);
    assert.doesNotMatch(texto, /—/, `${nome}: sem travessão no texto`);
    assert.doesNotMatch(texto, /type=["{']+password|window\.(prompt|confirm|alert)/, `${nome}: sem janela do navegador`);
    // O papel, o nome do fiscal e o que ele perguntou não ficam guardados no aparelho.
    assert.doesNotMatch(texto, /localStorage|sessionStorage|indexedDB/, `${nome}: nada guardado no aparelho`);
  }
  // O Regem não recomenda pagar, não assina e não entrega: nenhum botão promete isso.
  const rotulos = telas.flatMap((t) => [...semComentario(ler(t)).matchAll(/(?:botao|rotulo): ?=?"?'?([^'"\n]+)|botao="([^"]+)"/g)].map((m) => m[1] ?? m[2]));
  assert.ok(rotulos.length >= 20, 'achei os botões');
  for (const r of rotulos) assert.doesNotMatch(r, /^(Pagar|Assinar|Entregar|Enviar)\b/, `"${r}": o Regem não faz isso`);

  // ── V65: cada caminho de menu escrito nos textos existe com esse nome ──
  const menu = ler(join(front, 'components', 'app-shell', 'shell.tsx'));
  const partes = ler(join(front, 'components', 'vencimentos', 'vencimentos-em-partes.tsx'));
  const doFinanceiro = ler(join(front, 'app', 'financeiro', 'page.tsx'));
  const temAba = partes.includes("{ key: 'fiscalizacao', label: 'Fiscalização' }") && menu.includes("label: 'Vencimentos'");
  const temAjustes = /onClick=\{aoAjustar\}>\s*Ajustes\s*</.test(ler(join(pasta, 'fiscalizacao.tsx')));
  const ONDE = {
    'Vencimentos › Fiscalização': () => temAba,
    'Fiscalização › Ajustes': () => temAba && temAjustes,
    'Vencimentos › Fiscalização › Ajustes': () => temAba && temAjustes,
    // Quem recebe a pasta se escreve nas telas que já existem: o advogado e a contabilidade.
    'Vencimentos › Caixas do governo › Ajustes': () => menu.includes("label: 'Vencimentos'") && partes.includes("label: 'Caixas do governo'") && partes.includes('aosDoGoverno'),
    'Financeiro › Pacote do contador › Ajustes': () => doFinanceiro.includes("'Pacote do contador'") && doFinanceiro.includes("has('pacote')"),
    'Cadastros › Fornecedores': () => menu.includes("label: 'Cadastros'") && ler(join(front, 'components', 'cadastros', 'build-secoes.ts')).includes("titulo: 'Fornecedores'"),
    'Mister › Avisos e relatórios': () => menu.includes("label: 'Mister'") && ler(join(front, 'app', 'mister', 'page.tsx')).includes("'Avisos e relatórios'"),
    'Mister › Pessoas': () => menu.includes("label: 'Mister'") && ler(join(front, 'app', 'mister', 'page.tsx')).includes("pessoas: 'Pessoas'"),
    'Visão C&O › Módulos do produto': () => menu.includes("label: 'Visão C&O'") && ler(join(front, 'app', 'diretoria', 'page.tsx')).includes('>Módulos do produto<'),
  };
  const citados = new Set();
  for (const texto of [...telas, ...doModulo].map((t) => semComentario(ler(t))))
    for (const [achado] of texto.matchAll(/(Vencimentos|Fiscalização|Mister|Visão C&O|Configurações|Cadastros|Pessoas|Financeiro|Estoque|Checklist & registros) › [A-ZÀ-Ú][^."'`<>,;:()&{}\n]*/g)) citados.add(achado.trim());
  assert.ok(citados.size >= 2, 'achei os caminhos citados');
  for (const x of citados) {
    const conhecido = Object.keys(ONDE).filter((k) => x === k || x.startsWith(`${k} `)).sort((a, b) => b.length - a.length)[0];
    assert.ok(conhecido, `"${x}" não está nos caminhos que esta conferência conhece`);
    assert.ok(ONDE[conhecido](), `"${conhecido}" existe na tela com esse nome`);
  }
  // Cada tela que um botão da visita abre existe, e conhece a aba que o endereço pede.
  const queAbrem = new Set([...osParaMostrar.flatMap((x) => x.papeis.flatMap((p) => p.portas.filter((q) => q.tipo === 'tela').map((q) => q.caminho))), ...[...doQueFazer.matchAll(/href="(\/[^"]+)"/g)].map((m) => m[1])]);
  assert.ok(queAbrem.size >= 3, 'achei as telas que a visita abre');
  for (const endereco of queAbrem) {
    const [caminho, consulta] = endereco.split('?');
    const pagina = ler(join(front, 'app', caminho.slice(1), 'page.tsx'));
    const aba = new URLSearchParams(consulta).get('aba');
    if (aba) assert.ok(pagina.includes("get('aba')") && pagina.includes(`'${aba}'`), `${endereco}: a página conhece essa aba`);
  }

  console.log(`check:fiscalizacao ok (${CASOS.length} chamadas contra ${rotas.length} rotas, ${comparadas} respostas do servidor, ${daGerencia.length} da gerência sem nada do papel, ${codigos.size} recusas, ${Object.keys(ACOES_DA_FISCALIZACAO).length} ações na Auditoria, ${citados.size} caminhos de menu)`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
