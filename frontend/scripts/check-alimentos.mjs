// Confere OS AVISOS AO CLIENTE, O RÓTULO DO INSUMO, O PACOTE DA ENTREGA E O PRAZO DA ETIQUETA nas telas (`src/lib/avisos-ao-cliente.ts`,
// `rotulo-do-insumo.ts`, `pacote-da-entrega.ts`, `prazo-da-etiqueta.ts` e `api-alimentos.ts`; protótipo `regem-seguranca-dos-alimentos`,
// fase S2). O que mais importa: QUEM NINGUÉM MARCOU NUNCA VIRA "NÃO CONTÉM" NEM "SEM ÁLCOOL", em nenhuma frase que a tela monta com nenhuma
// das respostas gravadas do servidor. E ainda: a troca de marca que a gaveta do insumo aponta é a que o servidor carimba (V74); as formas
// que as telas leem são as que ele devolve (ERR-1919); cada chamada existe na porta e leva só o que o DTO lê (V100, V158); o que cada
// "Guardar" manda; a foto do rótulo, que só propõe; as duas frases do pacote; e os caminhos de menu dos textos (V65).
// Uso: npm run check:alimentos
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const front = join(aqui, '..', 'src');
const back = join(aqui, '..', '..', 'backend', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-alimentos-'));

const ler = (arquivo) => readFileSync(arquivo, 'utf8');
const doServidor = (caminho) => join(back, ...`${caminho}.ts`.split('/'));
const daTela = (caminho) => join(front, ...caminho.split('/'));
const compilar = (arquivo) => ts.transpileModule(ler(arquivo), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
/** Compila um módulo para a pasta temporária; os imports relativos passam a apontar os `.mjs` de lá. */
function preparar(arquivo, destino) {
  const js = compilar(arquivo).replace(/(from\s+')(\.[^']+)(')/g, '$1$2.mjs$3');
  mkdirSync(dirname(join(tmp, destino)), { recursive: true });
  writeFileSync(join(tmp, destino), js);
}
const carregar = (destino) => import(pathToFileURL(join(tmp, destino)).href);

/** Os campos de um DTO: `{ campo: obrigatório? }`. */
function camposDoDto(arquivo, classe) {
  let campos = null;
  ts.createSourceFile(arquivo, ler(arquivo), ts.ScriptTarget.ES2022, true).forEachChild((n) => {
    if (!ts.isClassDeclaration(n) || n.name?.text !== classe) return;
    campos = Object.fromEntries(n.members.filter(ts.isPropertyDeclaration).map((m) => [m.name.getText(), !m.questionToken]));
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

try {
  for (const a of ['common/alergenos', 'common/rotulo-do-insumo', 'common/avisos-do-prato', 'common/texto-na-via', 'modules/cozinha/regras-da-cozinha', 'modules/etiqueta-validade/prazo-da-etiqueta', 'modules/delivery/bloco-do-pacote'])
    preparar(doServidor(a), `${a}.mjs`);
  for (const m of ['alergenos', 'avisos-ao-cliente', 'hoje-na-loja', 'produto-compra', 'rotulo-do-insumo', 'pacote-da-entrega', 'prazo-da-etiqueta', 'api-alimentos']) preparar(daTela(`lib/${m}.ts`), `lib/${m}.mjs`);
  // As chamadas passam por `api.ts`: aqui, uma de mentira anota o que sai e responde o que o servidor respondeu de verdade.
  writeFileSync(
    join(tmp, 'lib/api.mjs'),
    `export class ApiError extends Error { constructor(e) { super(e.message); Object.assign(this, e); } }
const chamar = (metodo) => async (caminho, corpo) => globalThis.responder(metodo, caminho, corpo);
export const api = { get: chamar('GET'), post: chamar('POST'), patch: chamar('PATCH'), put: chamar('PUT'), fotoDoRotulo: (foto) => globalThis.responder('POST', '/rotulos/foto', foto) };`,
  );
  const [alerg, A, R, P, Z] = await Promise.all(['alergenos', 'avisos-ao-cliente', 'rotulo-do-insumo', 'pacote-da-entrega', 'prazo-da-etiqueta'].map((m) => carregar(`lib/${m}.mjs`)));
  const [noServidor, rotulo, aviso, prazo, pacote] = await Promise.all(
    ['common/alergenos', 'common/rotulo-do-insumo', 'common/avisos-do-prato', 'modules/etiqueta-validade/prazo-da-etiqueta', 'modules/delivery/bloco-do-pacote'].map((m) => carregar(`${m}.mjs`)),
  );
  let comparadas = 0;
  const igual = (a, b, o) => {
    comparadas++;
    if (JSON.stringify(a) !== JSON.stringify(b)) assert.deepEqual(a, b, o);
  };

  // ───────────────────────────── as contas que a tela repete dão o mesmo que as do servidor ─────────────────────────────
  igual(alerg.ALERGENOS, [...noServidor.ALERGENOS], 'os alérgenos, na mesma ordem');
  for (const a of noServidor.ALERGENOS) igual(alerg.rotuloDoAlergeno(a), noServidor.rotuloDoAlergeno(a), `o rótulo de ${a}`);
  for (const f of A.FILTRO_ALERGENO) assert.ok(f === 'Castanhas' || alerg.ALERGENOS.includes(f), `o filtro ${f} é um alérgeno da lista`);
  for (const castanha of alerg.GRUPOS_DE_ALERGENOS.find(([g]) => g === 'Castanhas')[1]) assert.equal(A.temAlergeno({ contem: [], podeConter: [castanha] }, 'Castanhas'), true, castanha);
  for (let n = 0; n <= 400; n++) igual(Z.emDias(n), prazo.emDias(n), `${n} em dias`);

  // A marca ou o fornecedor que entrou depois da conferência: a gaveta do insumo aponta o que o servidor vai carimbar.
  const nada = { conferido: false, contem: [], podeConter: [], gluten: null, lactose: null };
  const conferida = { ...nada, conferido: true, contem: ['Trigo'], gluten: 'sim' };
  const MARCAS = [[], ['Forno Norte'], ['FORNO  NORTE '], ['forno-nórte', 'Pão Bom'], ['Pão Bom']];
  const FORNECEDORES = [[], ['f1'], ['f2'], ['f1', 'f2']];
  const daFrase = (t) => (t === null ? null : /^A marca /.test(t) ? 'marca' : /^Entrou fornecedor novo/.test(t) ? 'fornecedor' : `frase sem motivo: ${t}`);
  for (const marcacao of [null, nada, { ...nada, contem: ['Leite'] }, conferida])
    for (const alcool of [null, 'sim', 'nao'])
      for (const marcas of MARCAS)
        for (const agoraMarcas of MARCAS)
          for (const fornecedores of FORNECEDORES)
            for (const agoraFornecedores of FORNECEDORES) {
              const insumo = { id: 'i1', alergenos: marcacao, alcool, marcas, fornecedorId: fornecedores[0] ?? null, fornecedorIds: fornecedores.slice(1), trocaDoRotulo: null };
              const resposta = { marcacao, alcool };
              const gravado = rotulo.retratoAoGravar({
                antes: { retrato: null, ...resposta, marcas, fornecedores },
                depois: { ...resposta, marcas: agoraMarcas, fornecedores: agoraFornecedores },
                conferiu: false,
                em: '2027-01-19T13:40:00.000Z',
                por: null,
                porNome: null,
              });
              igual(daFrase(R.trocaNoCadastro(insumo, { marcas: agoraMarcas, fornecedorIds: agoraFornecedores })), gravado?.mudou?.oQue ?? null, JSON.stringify({ insumo, agoraMarcas, agoraFornecedores }));
            }
  // A troca que o servidor já carimbou vale antes de qualquer comparação, e o produto novo não pergunta nada.
  const doRotulo = { marcas: ['Forno Norte'], fornecedorIds: [] };
  assert.equal(R.trocaNoCadastro({ id: 'i1', alergenos: conferida, marcas: ['Forno Norte'], trocaDoRotulo: { oQue: 'marca', em: '2027-01-08T15:00:00.000Z' } }, doRotulo), 'Entrou marca nova em 08/01/2027, depois da conferência do rótulo.');
  assert.equal(R.trocaNoCadastro({ id: 'i1', alergenos: conferida, trocaDoRotulo: { oQue: 'fornecedor', em: null } }, doRotulo), 'Entrou fornecedor novo, depois da conferência do rótulo.');
  assert.deepEqual([R.trocaNoCadastro({ alergenos: conferida }, doRotulo), R.trocaNoCadastro(null, doRotulo)], [null, null]);
  assert.deepEqual([undefined, null, '', 'talvez', true, 'sim', 'nao'].map((alcool) => R.alcoolGravado({ alcool })), [null, null, null, null, null, 'sim', 'nao'], 'só "sim" e "não" são resposta');

  // Com qual prazo a etiqueta da gaveta sai: em "Usado", o que vencer primeiro.
  const linhaDe = (uso, dias) => ({ fonte: 'produto', id: 'p1', uso, dias });
  const osDois = [linhaDe('fechado', 5), linhaDe('aberto', 2)];
  const naGaveta = (tipoUso, desde, l = osDois, fonte = 'produto:p1') => Z.prazoDaGaveta(l, fonte, tipoUso, desde)?.dias ?? null;
  assert.deepEqual([naGaveta('novo', 0), naGaveta('novo', 9), naGaveta('usado', 0), naGaveta('usado', 2), naGaveta('usado', 3), naGaveta('usado', 9)], [5, 5, 2, 2, 5, 5]);
  assert.deepEqual([naGaveta('usado', 0, [linhaDe('aberto', 2)]), naGaveta('novo', 0, [linhaDe('aberto', 2)]), naGaveta('usado', 0, [linhaDe('fechado', 5)])], [2, null, 5]);
  assert.deepEqual([naGaveta('novo', 0, osDois, 'lote:p1'), naGaveta('novo', 0, osDois, 'ficha:p1'), naGaveta('usado', 0, [], '')], [null, null, null], 'a data do lote é a do fabricante');
  assert.deepEqual(
    [['2027-01-30', '2027-02-02'], ['2027-02-02', '2027-02-02'], ['2027-02-03', '2027-02-02'], ['', '2027-02-02'], [undefined, '2027-02-02'], ['30/01/2027', '2027-02-02']].map(([de, ate]) => Z.diasDesdeAFabricacao(de, ate)),
    [3, 0, 0, 0, 0, 0],
  );

  // ───────────────────────────── as respostas gravadas pela spec do servidor ─────────────────────────────
  const arquivo = join(aqui, '..', 'roteiros', 'avisos-respostas.json');
  assert.ok(existsSync(arquivo), 'as respostas gravadas pela spec dos avisos');
  const gravadas = JSON.parse(ler(arquivo));
  const nomes = Object.keys(gravadas);
  const de = (nome) => {
    assert.ok(nome in gravadas, `a resposta "${nome}" está gravada`);
    return gravadas[nome];
  };
  const doTipo = (r) => nomes.filter((n) => r.test(n));

  /** O que o servidor manda na conferência e estas telas não leem (é de quem já usava a rota): fora da comparação das formas, e só isto. */
  const A_TELA_NAO_LE = new Set(['naoInformados', 'faltaConferir', 'precoVenda', 'fraseDeCautela']);
  const semOQueATelaNaoLe = (v) =>
    Array.isArray(v) ? v.map(semOQueATelaNaoLe) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => !A_TELA_NAO_LE.has(k)).map(([k, x]) => [k, semOQueATelaNaoLe(x)])) : v;
  /** Do insumo do estoque, só o que a gaveta lê do rótulo. */
  const DO_INSUMO = ['id', 'alergenos', 'alcool', 'marcas', 'fornecedorId', 'fornecedorIds', 'rotuloConferido', 'trocaDoRotulo', 'pareceAlcool'];
  const soORotulo = (itens) =>
    itens.map((i) => {
      for (const k of DO_INSUMO) assert.ok(k in i, `o insumo "${i.nome}" traz ${k}`);
      return Object.fromEntries(DO_INSUMO.map((k) => [k, i[k]]));
    });
  const FORMA_DE = [
    [/^(avisos|prato) · /, 'A.AvisosDoCardapio', semOQueATelaNaoLe],
    [/^foto · /, 'A.FotoDoRotulo'],
    [/^pacote · /, 'P.PacoteDaEntrega'],
    [/^teste · /, 'P.TesteDoPacote'],
    [/^prazos · /, 'Z.PrazosDaEtiqueta'],
    [/^estoque · itens$/, 'R.InsumoComRotulo[]', soORotulo],
    [/^rótulo · guardado$/, '{ id: string; nome: string }'],
    [/^recusa · /, '{ status: number; code?: string; message: string; details?: unknown; error?: string; statusCode?: number }'],
  ];
  // As outras são de telas que já existiam (o cardápio digital, Cadastros › Cardápio, a gaveta de gerar): cada uma tem a sua conferência.
  const DE_OUTRAS_TELAS = /^(cardápio|produtos|produto|estoque · salvo|etiquetas)/;
  const MODULOS = Object.fromEntries(['alergenos', 'avisos-ao-cliente', 'rotulo-do-insumo', 'pacote-da-entrega', 'prazo-da-etiqueta', 'hoje-na-loja', 'produto-compra'].map((m) => [`./${m}`, daTela(`lib/${m}.ts`)]));
  MODULOS['@servidor'] = doServidor('modules/etiqueta-validade/prazo-da-etiqueta');
  MODULOS['../cozinha/regras-da-cozinha'] = doServidor('modules/cozinha/regras-da-cozinha');
  /** Compila um texto contra estes módulos e devolve os erros dele, uma linha cada. */
  function errosDeTipo(texto) {
    const NOME = daTela('lib/__conferencia__.ts').replace(/\\/g, '/');
    const opcoes = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, skipLibCheck: true, types: [], lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'] };
    const host = ts.createCompilerHost(opcoes);
    const { getSourceFile, fileExists } = host;
    host.fileExists = (f) => f === NOME || fileExists(f);
    host.getSourceFile = (f, versao) => (f === NOME ? ts.createSourceFile(f, texto, versao, true) : getSourceFile.call(host, f, versao));
    host.resolveModuleNames = (pedidos) => pedidos.map((n) => (MODULOS[n] ? { resolvedFileName: MODULOS[n], extension: ts.Extension.Ts, isExternalLibraryImport: false } : undefined));
    const programa = ts.createProgram([NOME], opcoes, host);
    const fonte = programa.getSourceFile(NOME);
    return [...programa.getSyntacticDiagnostics(fonte), ...programa.getSemanticDiagnostics(fonte)].map((d) => ({
      linha: fonte.getLineAndCharacterOfPosition(d.start ?? 0).line,
      texto: ts.flattenDiagnosticMessageText(d.messageText, ' '),
    }));
  }
  const CABECALHO = ["import type * as A from './avisos-ao-cliente'; import type * as R from './rotulo-do-insumo'; import type * as P from './pacote-da-entrega'; import type * as Z from './prazo-da-etiqueta'; import type * as S from '@servidor';"];
  const conferidas = nomes.filter((n) => !DE_OUTRAS_TELAS.test(n));
  const linhas = conferidas.map((nome) => {
    const achada = FORMA_DE.find(([r]) => r.test(nome));
    assert.ok(achada, `a forma da resposta "${nome}"`);
    const [, forma, podar = (v) => v] = achada;
    return `export const _${conferidas.indexOf(nome)}: ${forma} = ${JSON.stringify(podar(gravadas[nome]))};`;
  });
  assert.deepEqual(errosDeTipo([...CABECALHO, ...linhas].join('\n')).map((e) => `${conferidas[e.linha - 1] ?? 'cabeçalho'}: ${e.texto}`), [], 'as respostas do servidor e as formas da tela');
  for (const [r, forma] of FORMA_DE) assert.ok(nomes.some((n) => r.test(n)), `falta gravar uma resposta de ${forma}`);
  // O prazo é o mesmo tipo nas duas pontas; o servidor só não manda à lista quem não tem prazo.
  const DO_PRAZO = `type Linha = Omit<S.LinhaDoPrazo, 'dias' | 'situacao'> & { dias: number; situacao: Exclude<S.SituacaoDoPrazo, 'sem_prazo'> }; type Tela = Omit<Z.PrazoDaEtiqueta, 'fonte' | 'id' | 'nome'>;
export const ida: Tela = {} as Linha; export const campos: [keyof Linha, keyof Tela] extends [keyof Tela, keyof Linha] ? true : 'campo só de um lado' = true;`;
  assert.deepEqual(errosDeTipo([...CABECALHO, DO_PRAZO].join('\n')).map((e) => e.texto), [], 'a linha do prazo, na tela e no servidor');
  // A conferência reprova mesmo: um campo a mais e um valor fora da lista aparecem.
  const umTeste = de('teste · na via');
  assert.equal(errosDeTipo([...CABECALHO, `export const x: P.TesteDoPacote = ${JSON.stringify({ ...umTeste, inventado: 1 })};`, 'export const y: A.MarcaEscrita = "sem álcool";'].join('\n')).length, 2);

  // ───────────────────────────── a ausência nunca se presume ─────────────────────────────
  const conferencias = doTipo(/^(avisos|prato) · /).map((n) => [n, A.conferirAvisos(gravadas[n])]);
  const pratos = conferencias.flatMap(([n, d]) => d.produtos.map((p) => [`${n} › ${p.nome}`, p]));
  assert.ok(['sem', 'conferir', 'ok'].every((s) => pratos.some(([, p]) => p.aviso === s)), 'as três situações estão gravadas');
  assert.ok(['sim', 'nao', 'nao_informado'].every((s) => pratos.some(([, p]) => p.alcool.resposta === s)), 'as três respostas do álcool estão gravadas');
  let frases = 0;
  for (const [onde, p] of pratos) {
    const alvos = A.alvosDoRotulo(p);
    const topo = A.topoDoPrato(p);
    const ditas = [
      p.texto, p.aConferir, p.falta, p.seloContradiz, topo.titulo, topo.texto, A.oQueAvisa(p), A.deOndeVemOAlcool(p), A.deOndeVemOCru(p),
      ...A.marcasDoPrato(p).map((m) => m.texto),
      ...alvos.flatMap((a) => [A.linhaDoInsumo(a), A.conferenciaDoInsumo(a), A.porQueConferir(a)]),
      ...p.folhas.filter((f) => !f.itemId).map((f) => A.linhaSemEstoque(p, f)),
    ].filter(Boolean);
    frases += ditas.length;
    for (const f of ditas) assert.doesNotMatch(f, /sem álcool|livre de|é seguro|pode (comer|consumir)/i, `${onde}: ${f}`);

    // O prato: quem falta informar diz "não informado"; "nenhum alérgeno" só com tudo respondido.
    if (p.aviso === 'sem') for (const f of [p.texto, A.oQueAvisa(p), topo.texto]) assert.match(f, /não informado/i, `${onde}: ${f}`);
    if (p.situacao !== 'informado') for (const f of [p.texto, A.oQueAvisa(p)]) assert.doesNotMatch(f, /nenhum alérgeno/i, `${onde}: ${f}`);
    // O álcool do prato: só se afirma o que alguém marcou.
    const { resposta } = p.alcool;
    assert.equal(/contém álcool/i.test(p.texto), resposta === 'sim', `${onde}: ${p.texto}`);
    assert.equal(A.marcasDoPrato(p).some((m) => m.texto === 'Álcool'), resposta === 'sim', onde);
    assert.equal(A.RESPOSTA_ESCRITA[resposta], { sim: 'Sim', nao: 'Não', nao_informado: 'Não informado' }[resposta]);
    if (resposta === 'nao_informado') assert.match(A.deOndeVemOAlcool(p), /ninguém respondeu|falta responder/i, onde);
    else assert.doesNotMatch(A.deOndeVemOAlcool(p), /ninguém respondeu|falta responder/i, onde);
    // Quem tem nome de bebida vira pergunta, e nunca resposta.
    if (p.alcool.parece.length) assert.deepEqual([resposta, p.aviso === 'ok'], ['nao_informado', false], `${onde}: a sugestão não marca nada`);
    // O insumo.
    for (const a of alvos) {
      const linha = A.linhaDoInsumo(a);
      assert.equal(/não contém álcool/i.test(linha), a.respondeDoAlcool && a.alcool === 'nao', `${onde}: ${linha}`);
      assert.equal(/álcool: não informado/i.test(linha), a.respondeDoAlcool && a.alcool === 'nao_informado', `${onde}: ${linha}`);
      if (a.marcacao && !a.marcacao.conferido) assert.match(linha, /Alérgenos: não informado/, `${onde}: ${linha}`);
      if (a.troca) assert.match(linha + A.conferenciaDoInsumo(a), /rótulo antigo|não informado/, `${onde}: ${linha}`);
    }
    // O asterisco vai no nome, e só no prato cru.
    assert.equal(A.nomeNaTela(p), p.cru.resposta === 'sim' ? `${p.nome} *` : p.nome);
    assert.equal(p.asterisco === null, p.cru.resposta !== 'sim', `${onde}: a frase do asterisco acompanha a marca`);
  }
  // Quem segura o prato fora do "Completo" vem primeiro, com o que falta nele.
  for (const [onde, p] of pratos) {
    const alvos = A.alvosDoRotulo(p);
    const seguram = alvos.map(A.seguraOPrato);
    assert.equal(seguram.indexOf(false) === -1 ? 0 : seguram.slice(seguram.indexOf(false)).filter(Boolean).length, 0, `${onde}: quem segura o prato vem antes`);
    if (p.aviso === 'ok') assert.equal(seguram.some(Boolean), false, `${onde}: completo, e ninguém segura`);
  }
  // O cliente lê o mesmo texto no cardápio digital: a página só escreve o que vem do servidor.
  const menu = de('cardápio · Loja Norte');
  const doMenu = (menu.produtos ?? menu.categorias?.flatMap((c) => c.produtos ?? []) ?? []).filter((p) => p.avisos);
  assert.ok(doMenu.length >= 9, `os pratos do cardápio digital trazem os avisos (${doMenu.length})`);
  const naConferencia = new Map(A.conferirAvisos(de('avisos · Loja Norte')).produtos.map((p) => [p.nome, p]));
  for (const p of doMenu) {
    const c = naConferencia.get(p.nome);
    assert.ok(c, `${p.nome}: o nome vai sem o asterisco`);
    assert.deepEqual([p.avisos.texto, p.avisos.aConferir, p.avisos.cru], [c.texto, c.aConferir, c.cru.resposta === 'sim'], p.nome);
  }
  // E a loja que nunca marcou nada não recebe nada disso.
  assert.doesNotMatch(JSON.stringify(de('cardápio · nada marcado')), /aConferir|não informado|asterisco":"/i, 'quem não marcou nada não vê diferença');

  // ───────────────────────────── leitura que falhou não vira "nada a avisar" ─────────────────────────────
  const [umPrato] = A.conferirAvisos(de('avisos · Loja Centro')).produtos;
  const comOPrato = (p) => ({ ...de('avisos · Loja Centro'), produtos: [{ ...umPrato, ...p }] });
  const TORTAS = [
    [A.conferirAvisos, null, [], {}, '', { produtos: null }, { produtos: [] }, { produtos: [], asterisco: {} }, comOPrato({ alcool: undefined }), comOPrato({ alcool: { ...umPrato.alcool, resposta: null } }), comOPrato({ cru: undefined }), comOPrato({ aviso: 'novo' }), comOPrato({ folhas: null }), comOPrato({ texto: undefined })],
    [A.conferirLeituraDoRotulo, null, {}, { lido: null }, { lido: {}, texto: 'x' }, { lido: { contem: [], podeConter: [] }, texto: 'x' }, { texto: 'x' }],
    [P.conferirPacote, null, {}, [], { regra: {}, lojas: [] }, { ...de('pacote · Loja Centro'), lojas: null }, { ...de('pacote · Loja Centro'), exemplo: null }, { ...de('pacote · Loja Centro'), regra: null }],
    [P.conferirTeste, null, {}, [], { impressoras: null }],
    [Z.conferirPrazos, null, {}, [], { prazos: [] }, { ...de('prazos · Loja Norte'), opcoesDeTipo: null }, { ...de('prazos · Loja Norte'), faixa: null }],
  ];
  for (const [conferir, ...corpos] of TORTAS) for (const corpo of corpos) assert.throws(() => conferir(corpo), undefined, `${conferir.name}: ${JSON.stringify(corpo)?.slice(0, 80)}`);

  // ───────────────────────────── a lista: a busca, os filtros e a ordem ─────────────────────────────
  const centro = A.conferirAvisos(de('avisos · Loja Centro')).produtos;
  const achados = (texto) => centro.filter((p) => A.casaComABusca(p, texto)).map((p) => p.nome).sort();
  assert.equal(achados('').length, centro.length);
  assert.deepEqual(achados('  hamburguer  AO'), ['Hambúrguer ao ponto'], 'sem acento, sem contar espaço');
  assert.deepEqual(achados('cru'), ['Hambúrguer ao ponto']);
  assert.ok(achados('alcool').includes('Costelinha ao bourbon') && achados('álcool').every((n) => centro.find((p) => p.nome === n).alcool.resposta === 'sim'));
  assert.deepEqual(centro.filter((p) => A.temAlergeno(p, 'Leite')).every((p) => [...p.contem, ...p.podeConter].includes('Leite')), true);
  assert.deepEqual([A.ate3(['a']), A.ate3(['a', 'b']), A.ate3(['a', 'b', 'c']), A.ate3(['a', 'b', 'c', 'd', 'e'])], ['a', 'a e b', 'a, b e c', 'a, b, c e mais 2']);

  // ───────────────────────────── a foto do rótulo só propõe ─────────────────────────────
  const lida = A.conferirLeituraDoRotulo(de('foto · lida')).lido;
  assert.deepEqual([lida.contem, lida.podeConter, lida.gluten, lida.lactose, lida.alcool], [['Trigo', 'Ovos'], ['Soja'], 'sim', null, null]);
  assert.deepEqual([A.conferirLeituraDoRotulo(de('foto · sem aviso')).lido, A.conferirLeituraDoRotulo(de('foto · não deu')).lido], [null, null]);
  assert.equal(A.conferirLeituraDoRotulo({ lido: { ...lida, alcool: 'nao', contem: ['Trigo', 'Inventado'] }, texto: 'x' }).lido.alcool, null, 'a foto nunca diz "não" do álcool');
  assert.deepEqual(A.conferirLeituraDoRotulo({ lido: { ...lida, contem: ['Trigo', 'Inventado'] }, texto: 'x' }).lido.contem, ['Trigo'], 'só o que está na lista entra');
  const antesDaFoto = { ...nada, conferido: true, contem: ['Leite'], podeConter: ['Ovos'], gluten: 'nao', lactose: 'sim' };
  const depoisDaFoto = A.comALeitura(antesDaFoto, lida);
  assert.deepEqual(depoisDaFoto, { conferido: false, contem: ['Leite', 'Trigo', 'Ovos'], podeConter: ['Soja'], gluten: 'sim', lactose: 'sim' }, 'soma, não apaga, e "contém" vence');
  assert.equal(A.comALeitura(depoisDaFoto, lida), depoisDaFoto, 'a mesma foto outra vez não muda nada');
  assert.equal(A.comALeitura({ ...depoisDaFoto, conferido: true }, lida).conferido, true, 'nem tira a conferência');

  // ───────────────────────────── o que cada "Guardar" manda ─────────────────────────────
  const CONFERIR_ROTULO = Object.keys(camposDoDto(doServidor('modules/estoque/dto/conferir-rotulo.dto'), 'ConferirRotuloDto'));
  const marcas = ['Forno Norte'];
  const alvo = (mais) => ({ itemId: 'i1', nome: 'Pão', marcacao: nada, conferidoPor: null, conferidoEm: null, troca: null, alcool: 'nao_informado', respondeDoAlcool: true, parece: false, marcas, falta: 'rotulo', ...mais });
  const doDialogo = (a, muda = {}) => A.corpoDoRotulo(a, { ...A.formularioDoRotulo(a), ...muda }).corpo;
  const trocado = alvo({ marcacao: conferida, troca: { oQue: 'marca', dia: '2027-01-08' }, falta: 'troca' });
  const soOAlcool = alvo({ marcacao: conferida, falta: 'alcool' });
  assert.deepEqual([A.formularioDoRotulo(alvo()).marcacao.conferido, A.formularioDoRotulo(trocado).marcacao.conferido, A.formularioDoRotulo(soOAlcool).marcacao], [false, false, null], 'o "conferi" é sempre de quem está olhando agora');
  assert.equal(doDialogo(alvo()), null, 'abrir e guardar não confere nada');
  assert.deepEqual(doDialogo(alvo(), { marcacao: conferida }), { alergenos: conferida, alcool: null, marcas }, 'o álcool em branco vai em branco, com as marcas que a tela tinha');
  assert.deepEqual(doDialogo(alvo(), { marcacao: { ...conferida, conferido: false }, alcool: 'nao' }), { alcool: 'nao', marcas }, 'sem o "conferi", os alérgenos não vão');
  assert.equal(doDialogo(trocado, { alcool: 'nao' }), null, 'o rótulo trocou: só o álcool não basta');
  assert.deepEqual(doDialogo(trocado, { marcacao: conferida, alcool: 'nao' }), { alergenos: conferida, alcool: 'nao', marcas });
  assert.deepEqual([doDialogo(soOAlcool), doDialogo(soOAlcool, { alcool: 'sim' })], [null, { alcool: 'sim', marcas }]);
  assert.equal(doDialogo({ ...soOAlcool, alcool: 'sim' }, { alcool: 'sim' }), null, 'a mesma resposta não vai de novo');
  for (const corpo of [doDialogo(alvo(), { marcacao: conferida }), doDialogo(soOAlcool, { alcool: 'sim' })]) for (const k of Object.keys(corpo)) assert.ok(CONFERIR_ROTULO.includes(k), `${k} está no DTO do rótulo`);
  // A diferença entre a foto e a tela é o que a pessoa olha de novo.
  assert.deepEqual(A.diferencasDaFoto({ marcacao: { ...nada, contem: ['Trigo', 'Leite'], gluten: 'nao' }, alcool: null }, [{ ...lida, alcool: 'sim' }]), [
    'Marcado aqui, e não achei na foto: leite.',
    'Está na foto, e não está marcado aqui: ovos e soja.',
    'A foto diz que contém glúten, e aqui está que não contém.',
    'A foto diz que contém álcool, e aqui não está marcado.',
  ]);
  assert.deepEqual([A.diferencasDaFoto({ marcacao: nada, alcool: null }, []), A.diferencasDaFoto({ marcacao: null, alcool: null }, [lida])], [[], []]);

  // As marcas do próprio prato: só o que mudou, e nunca o que já vem dos insumos.
  const PRODUTO = camposDoDto(doServidor('modules/produto/dto/create-produto.dto'), 'CreateProdutoDto');
  const comFicha = centro.find((p) => p.nome === 'X-salada');
  const porSi = centro.find((p) => p.nome === 'Molho picante');
  const doPrato = (p, muda) => A.corpoDoPrato(p, { ...A.formularioDoPrato(p), ...muda });
  assert.equal(doPrato(comFicha, {}), null, 'nada mudou, nada vai');
  assert.deepEqual([doPrato(comFicha, { cru: 'sim' }), doPrato(comFicha, { cru: 'nao' }), doPrato(comFicha, { alcool: 'sim' })], [{ cru: true }, { cru: false }, { alcool: 'sim' }]);
  const jaVem = A.contemPelosInsumos(comFicha);
  assert.ok(jaVem.length, 'o X-salada já contém algo pelos insumos');
  assert.equal(doPrato(comFicha, { ajuste: { ...nada, contem: jaVem } }), null, 'o que vem dos insumos não se grava outra vez');
  assert.deepEqual(doPrato(porSi, { ajuste: conferida, alcool: 'nao' }), { alergenosAjuste: conferida, alcool: 'nao' });
  const cru = centro.find((p) => p.cru.proprio === 'sim');
  assert.deepEqual(doPrato(cru, { cru: null }), { cru: null }, 'apagar a resposta volta para "não informado", e não para "não"');
  for (const k of ['alergenosAjuste', 'alcool', 'cru']) assert.equal(PRODUTO[k], false, `${k} é opcional no DTO do produto`);

  // O cadastro do insumo: a gaveta aberta desde cedo não apaga o que outra pessoa respondeu.
  const INSUMO = camposDoDto(doServidor('modules/estoque/dto/create-item.dto'), 'CreateItemDto');
  const noEstoque = { id: 'i1', alergenos: conferida, alcool: 'nao', marcas: ['Forno Norte'], fornecedorId: null, fornecedorIds: [] };
  const comoEstava = { alergenos: conferida, alcool: 'nao', destilado: null, conferiu: false };
  const doCadastro = (muda, troca = null, i = noEstoque) => R.corpoDoCadastro(i, { ...comoEstava, ...muda }, troca);
  assert.deepEqual(doCadastro({}), {}, 'salvar o preço não manda o rótulo');
  assert.deepEqual([doCadastro({ alcool: null }), doCadastro({ alcool: 'sim' })], [{ alcool: null }, { alcool: 'sim' }]);
  assert.deepEqual(doCadastro({}, 'A marca X entrou'), {}, 'com a troca e sem o "conferi", nada muda');
  assert.deepEqual(doCadastro({ conferiu: true }, 'A marca X entrou'), { alergenos: conferida, alcool: 'nao', rotuloConferido: true });
  assert.deepEqual(doCadastro({ conferiu: true }), {}, 'sem troca, não há o que conferir');
  assert.deepEqual(doCadastro({ alergenos: { ...conferida, contem: ['Trigo', 'Leite'] } }, 'A marca X entrou'), { alergenos: { ...conferida, contem: ['Trigo', 'Leite'] }, alcool: 'nao' });
  assert.deepEqual([doCadastro({}, null, null), doCadastro({ alergenos: nada, alcool: null }, null, null)], [{ alergenos: conferida, alcool: 'nao' }, { alergenos: null, alcool: null }], 'o produto novo manda como está');
  for (const k of ['alergenos', 'alcool', 'destilado', 'rotuloConferido']) assert.equal(INSUMO[k], false, `${k} é opcional no DTO do insumo`);
  // A marca do destilado (mig 635) só existe na bebida com álcool, e só vai quando a resposta mudou. Sem o álcool, quem a tira é o servidor.
  const gin = { ...noEstoque, alcool: 'sim', destilado: 'sim' };
  const naBebida = (muda, i = gin) => R.corpoDoCadastro(i, { ...comoEstava, alcool: 'sim', destilado: 'sim', ...muda }, null);
  assert.deepEqual([naBebida({}), naBebida({ destilado: 'nao' }), naBebida({ destilado: null }), naBebida({ alcool: 'nao' })], [{}, { destilado: 'nao' }, { destilado: null }, { alcool: 'nao' }]);
  assert.deepEqual([naBebida({}, { ...gin, destilado: null }), naBebida({}, noEstoque)], [{ destilado: 'sim' }, { alcool: 'sim', destilado: 'sim' }]);
  assert.deepEqual([naBebida({}, null), naBebida({ destilado: null }, null)].map((c) => [c.alcool, 'destilado' in c && c.destilado]), [['sim', 'sim'], ['sim', false]], 'no produto novo, a pergunta sem resposta não vai');
  assert.deepEqual([gin, { ...gin, alcool: 'nao' }, { ...gin, destilado: 'talvez' }, {}, null].map(R.destiladoGravado), ['sim', null, null, null, null]);
  // "Duplicar" é outra marca: nenhum "não" e nenhuma conferência passam para a cópia.
  assert.deepEqual(R.rotuloDaCopia({ ...noEstoque, alergenos: { ...conferida, lactose: 'nao' } }), { alergenos: { ...conferida, conferido: false }, alcool: null, destilado: null, rotuloConferido: null, trocaDoRotulo: null });
  assert.deepEqual([gin, { ...gin, destilado: 'nao' }].map((i) => R.rotuloDaCopia(i).destilado), ['sim', null], 'a cópia do destilado marcado também só entra com a nota');
  assert.deepEqual([R.rotuloDaCopia({ alergenos: { ...nada, conferido: true } }).alergenos, R.rotuloDaCopia({ alcool: 'sim' }).alcool], [null, 'sim']);

  // ───────────────────────────── cada chamada, contra a rota e o DTO dela ─────────────────────────────
  const chamadas = [];
  let resposta = {};
  globalThis.responder = async (metodo, caminho, corpo) => {
    chamadas.push({ metodo, caminho, corpo });
    return structuredClone(resposta);
  };
  const { apiAlimentos } = await carregar('lib/api-alimentos.mjs');
  const rotas = ['produto/produto', 'estoque/estoque', 'delivery/pacote-da-entrega', 'etiqueta-validade/etiqueta-validade', 'rotulo/rotulo'].flatMap((c) => rotasDe(doServidor(`modules/${c}.controller`)));
  const PRAZO = camposDoDto(doServidor('modules/etiqueta-validade/dto/prazo-da-etiqueta.dto'), 'PrazoDaEtiquetaDto');
  const LOJA = camposDoDto(doServidor('modules/cozinha/dto/cozinha.dto'), 'LojaDto');
  const ROTULO = camposDoDto(doServidor('modules/estoque/dto/conferir-rotulo.dto'), 'ConferirRotuloDto');
  const prazos = de('prazos · Loja Norte');
  /** [a chamada, a rota, o que o servidor responde, o corpo que tem de sair, os campos da porta] */
  const CASOS = [
    [() => apiAlimentos.avisos(), 'GET /produtos/alergenos', de('avisos · Loja Norte')],
    [() => apiAlimentos.avisosDoPrato('p1'), 'GET /produtos/:id/alergenos', de('prato · X-salada')],
    [() => apiAlimentos.conferirInsumo('i1', doDialogo(alvo(), { marcacao: conferida, alcool: 'nao' })), 'POST /estoque/itens/:id/rotulo', de('rótulo · guardado'), { alergenos: conferida, alcool: 'nao', marcas }, ROTULO],
    [() => apiAlimentos.mudarPrato('p1', doPrato(porSi, { ajuste: conferida, alcool: 'nao', cru: 'nao' })), 'PATCH /produtos/:id', {}, { alergenosAjuste: conferida, alcool: 'nao', cru: false }, PRODUTO],
    [() => apiAlimentos.pacote(), 'GET /pacote-da-entrega', de('pacote · Loja Norte' in gravadas ? 'pacote · Loja Norte' : 'pacote · Loja Centro')],
    [() => apiAlimentos.testarPacote('l1'), 'POST /pacote-da-entrega/teste', umTeste, { lojaId: 'l1' }, LOJA],
    [() => apiAlimentos.prazos(), 'GET /etiquetas-validade/prazos', prazos],
    [() => apiAlimentos.mudarPrazo('produto', 'p1', { uso: 'fechado', de: 5, para: 3 }), 'PUT /etiquetas-validade/prazos/:fonte/:id', prazos, { uso: 'fechado', de: 5, para: 3 }, PRAZO],
    [() => apiAlimentos.mudarPrazo('ficha', 'f1', { uso: 'aberto', de: 10, fabricante: true }), 'PUT /etiquetas-validade/prazos/:fonte/:id', prazos, { uso: 'aberto', de: 10, fabricante: true }, PRAZO],
    [() => apiAlimentos.mudarPrazo('ficha', 'f1', { tipo: null }), 'PUT /etiquetas-validade/prazos/:fonte/:id', prazos, { tipo: null }, PRAZO],
  ];
  for (const [chamar, rota, responde, corpo, campos] of CASOS) {
    chamadas.length = 0;
    resposta = responde;
    await chamar();
    assert.equal(chamadas.length, 1, `${rota}: uma chamada`);
    const [c] = chamadas;
    assert.ok(rotas.includes(rota), `${rota} existe na porta`);
    assert.equal(c.metodo, rota.split(' ')[0], `${rota}: o método`);
    assert.match(c.caminho, new RegExp(`^${rota.replace(/^\w+ /, '').replace(/:\w+/g, '[^/?]+')}$`), `${rota}: o caminho`);
    assert.deepEqual(c.corpo, corpo, `${rota}: o corpo`);
    for (const k of Object.keys(corpo ?? {})) assert.ok(k in campos, `${rota}: a porta lê ${k}`);
  }
  // A foto sai pelo caminho de enviar arquivo, para a rota dela.
  chamadas.length = 0;
  resposta = de('foto · lida');
  await apiAlimentos.lerRotulo('a foto');
  assert.deepEqual(chamadas, [{ metodo: 'POST', caminho: '/rotulos/foto', corpo: 'a foto' }]);
  assert.ok(rotas.includes('POST /rotulos/foto'));
  assert.match(ler(daTela('lib/api.ts')), /fotoDoRotulo: \(file: File\) => uploadFile\('\/rotulos\/foto', file\)/, 'a foto vai como arquivo');
  // A falha sem motivo escrito não leva o texto do servidor à tela; a recusa com motivo leva.
  const { ApiError } = await carregar('lib/api.mjs');
  const falhando = async (e) => {
    globalThis.responder = async () => Promise.reject(new ApiError(e));
    return apiAlimentos.avisos().then(() => assert.fail('devia ter falhado'), (x) => x.message);
  };
  assert.deepEqual([await falhando({ status: 500, message: 'select * from produto' }), await falhando({ status: 403, message: 'Sem permissão.' }), await falhando({ status: 503, code: 'MANUTENCAO', message: 'Volto já.' })], ['', 'Sem permissão.', 'Volto já.']);

  // ───────────────────────────── o pacote da entrega ─────────────────────────────
  const { impressoras } = de('teste · na etiqueta');
  const loja = { id: 'l1', nome: 'Loja', ligada: true, impressora: null, foraDeUso: false };
  assert.deepEqual([{ ...loja, ligada: false }, loja, { ...loja, impressora: 'Balcão' }, { ...loja, impressora: 'Balcão', foraDeUso: true }].map(P.comoEsta), [
    'Desligada.',
    'Ligada. Sai na via do pacote.',
    'Ligada. Sai numa etiqueta, em Balcão.',
    'Ligada. A impressora escolhida saiu de uso, e a frase sai na via do pacote.',
  ]);
  assert.deepEqual([P.testeMandado({ impressoras, aviso: null }), P.testeMandado({ impressoras: [], aviso: null })], [`Teste mandado para ${impressoras.join(' e ')}.`, 'Teste mandado.']);
  // As duas frases, no exemplo do servidor e na prévia do modelo da via, são as mesmas do papel.
  const asDuas = [pacote.FRASE_DO_CONSUMO, pacote.FRASE_DO_LACRE];
  for (const n of doTipo(/^pacote · /)) assert.deepEqual(P.conferirPacote(gravadas[n]).exemplo.linhas.slice(-2), asDuas, n);
  const daPrevia = /pacote: \[([^\]]+)\]/.exec(ler(daTela('components/impressao/perfis-cupom.tsx')))?.[1];
  assert.ok(daPrevia, 'a prévia do modelo da via mostra o pacote');
  assert.deepEqual([...daPrevia.matchAll(/'([^']+)'/g)].map((m) => m[1]).slice(-2), asDuas, 'a prévia e o papel dizem o mesmo');

  // ───────────────────────────── os arquivos das telas ─────────────────────────────
  const telas = [
    ...['avisos-ao-cliente.ts', 'rotulo-do-insumo.ts', 'pacote-da-entrega.ts', 'prazo-da-etiqueta.ts', 'api-alimentos.ts', 'cardapio-para-assistentes.ts', 'produto-compra.ts'].map((a) => `lib/${a}`),
    ...['avisos-ao-cliente', 'avisos-do-produto-card', 'cartao-do-pacote', 'conferir-rotulo', 'fotos-do-rotulo', 'gaveta-do-prato', 'pecas-dos-avisos', 'cardapio-de-papel'].map((a) => `components/produtos/${a}.tsx`),
    ...['marcar-alergenos', 'pergunta-do-alcool'].map((a) => `components/alergenos/${a}.tsx`),
    ...['prazo-da-etiqueta', 'etiquetas-secao'].map((a) => `components/estoque/${a}.tsx`),
    'components/delivery/frase-de-cautela.tsx',
    'components/loja/cardapio/alergenos-do-produto.tsx',
  ];
  const semComentario = (texto) => texto.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  for (const t of telas) {
    const texto = semComentario(ler(daTela(t)));
    assert.doesNotMatch(texto, /sem álcool|livre de alérgeno|é seguro/i, `${t}: a ausência nunca se presume`);
    assert.doesNotMatch(texto, /localStorage|sessionStorage/, `${t}: nada do cardápio fica no navegador`);
    assert.doesNotMatch(texto, /toISOString\(\)\.slice|toLocale(Date|Time)String\(/, `${t}: o dia e a hora são os da loja`);
    assert.doesNotMatch(texto, /window\.(prompt|confirm|alert)/, `${t}: sem caixa do navegador`);
  }
  // V65: cada caminho de menu escrito nos textos existe com esse nome.
  const doShell = ler(daTela('components/app-shell/shell.tsx'));
  const noMenu = (...rotulos) => rotulos.every((r) => doShell.includes(`label: '${r}'`));
  const abasDoEstoque = ler(daTela('components/estoque/abas-estoque.tsx'));
  const noEstoqueHa = (aba) => () => noMenu('Estoque') && abasDoEstoque.includes(`label: '${aba}'`);
  const emCadastros = () => noMenu('Cadastros') && /onNavigate\('\/produtos'\)[\s\S]{0,900}Cardápio/.test(ler(daTela('components/cadastros/cadastros-hub.tsx')));
  const ONDE = {
    'Cadastros › Cardápio › Avisos ao cliente': () => emCadastros() && ler(daTela('app/produtos/page.tsx')).includes("['avisos', 'Avisos ao cliente']"),
    'Cadastros › Cardápio': emCadastros,
    'Estoque › Produtos': noEstoqueHa('Produtos'),
    'Estoque › Etiquetas': noEstoqueHa('Etiquetas'),
    'Estoque › Fichas técnicas': noEstoqueHa('Fichas técnicas'),
    'Configurações › Cozinha e alimentos': () => noMenu('Configurações', 'Cozinha e alimentos'),
    'Configurações › Equipamentos': () => noMenu('Configurações', 'Equipamentos'),
  };
  // As frases do servidor que as telas mostram também valem.
  const comFrase = ['modules/estoque/avisos-do-insumo', 'modules/produto/avisos-do-produto', 'modules/delivery/pacote-da-entrega.service', 'modules/etiqueta-validade/prazos-da-etiqueta.service', 'modules/rotulo/rotulo.service', 'common/avisos-do-prato'].map((a) => ler(doServidor(a)));
  const citados = new Set();
  for (const texto of [...telas.map((t) => ler(daTela(t))), ...comFrase]) for (const [achado] of semComentario(texto).matchAll(/(Configurações|Estoque|Cadastros) › [A-ZÀ-Ú][^."'`<>,;:()&{}|]*/g)) citados.add(achado.trim());
  assert.ok(citados.size >= 4, 'achei os caminhos citados');
  for (const x of citados) {
    const conhecido = Object.keys(ONDE).find((k) => x === k || x.startsWith(`${k} `));
    assert.ok(conhecido, `"${x}" não está nos caminhos que esta conferência conhece`);
    assert.ok(ONDE[conhecido](), `"${conhecido}" existe no menu com esse nome`);
  }
  // A frase do asterisco é a mesma em toda loja; a fonte acompanha onde a regra do estado pede.
  for (const [n, d] of conferencias) assert.equal(d.asterisco.texto, aviso.ASTERISCO, n);
  assert.match(de('avisos · Loja Norte').asterisco.fonte, /^Portaria CVS 3\/2026, de São Paulo, art\. 65/);

  console.log(`check:alimentos ok (${comparadas} contas iguais, ${frases} frases em ${pratos.length} pratos, ${conferidas.length} respostas nas formas da tela, ${CASOS.length + 1} chamadas contra ${rotas.length} rotas, ${citados.size} caminhos de menu)`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
