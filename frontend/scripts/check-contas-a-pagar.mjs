// Confere Financeiro › Contas a pagar com a conferência de quem recebe (`src/lib/contas-a-pagar.ts` e `src/lib/api-contas-a-pagar.ts`,
// protótipo `regem-contas-a-pagar`, CB-1 a CB-15): as listas da tela contra as da porta (as situações, as ações, os motivos, os canais,
// os tipos do Pix — V74), cada chamada do cliente contra a rota e o DTO dela (o caminho existe, e o corpo leva todos os campos
// obrigatórios e nenhum a mais — V100, V158), as regras puras (os botões da gaveta, os números do boleto, o que falta em cada
// formulário), os códigos de recusa que a tela trata, os caminhos de menu dos textos (V65), e o que não pode existir: botão que paga e
// PIN em campo de senha (V54).
// Uso: npm run check:contas-a-pagar
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const front = join(aqui, '..', 'src');
const back = join(aqui, '..', '..', 'backend', 'src');
const porta = join(back, 'modules', 'contas-a-pagar');
const tmp = mkdtempSync(join(tmpdir(), 'check-contas-a-pagar-'));

const ler = (arquivo) => readFileSync(arquivo, 'utf8');
const fonteDe = (arquivo) => ts.createSourceFile(arquivo, ler(arquivo), ts.ScriptTarget.ES2022, true);

/** O valor de um `export const NOME = …` no topo do arquivo, sem o `as const`. */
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
  const i = constante(arquivo, nome);
  assert.ok(ts.isArrayLiteralExpression(i), `${nome} é uma lista`);
  return i.elements.map((e) => {
    if (ts.isStringLiteral(e)) return e.text;
    const p = ts.isObjectLiteralExpression(e) && e.properties.find((x) => x.name?.getText() === campo);
    assert.ok(p && ts.isStringLiteral(p.initializer), `${nome}: "${campo}" em texto`);
    return p.initializer.text;
  });
}
/** As chaves de um objeto. */
function chavesDe(arquivo, nome) {
  const i = constante(arquivo, nome);
  assert.ok(ts.isObjectLiteralExpression(i), `${nome} é um objeto`);
  return i.properties.map((p) => p.name.getText().replace(/^'|'$/g, ''));
}
const literais = (tipo) => (ts.isUnionTypeNode(tipo) ? tipo.types : [tipo]).map((t) => (ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal) ? t.literal.text : null));
/** Os textos de um `export type NOME = 'a' | 'b'`. */
function uniaoDe(arquivo, nome) {
  let lista = null;
  fonteDe(arquivo).forEachChild((n) => {
    if (ts.isTypeAliasDeclaration(n) && n.name.text === nome) lista = literais(n.type);
  });
  assert.ok(lista && !lista.includes(null), `${nome} em ${arquivo}: só textos`);
  return lista;
}
/** Os textos do tipo de um campo de uma interface. */
function uniaoDoCampo(arquivo, nome, campo) {
  let lista = null;
  fonteDe(arquivo).forEachChild((n) => {
    if (ts.isInterfaceDeclaration(n) && n.name.text === nome) lista = literais(n.members.find((m) => m.name?.getText() === campo).type);
  });
  assert.ok(lista && !lista.includes(null), `${nome}.${campo} em ${arquivo}: só textos`);
  return lista;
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
  const lib = join(front, 'lib', 'contas-a-pagar.ts');
  writeFileSync(join(tmp, 'contas-a-pagar.mjs'), compilar(lib));
  const c = await import(pathToFileURL(join(tmp, 'contas-a-pagar.mjs')).href);
  const regras = join(porta, 'contas.regras.ts');
  const quemRecebe = join(porta, 'quem-recebe.ts');
  const dto = join(porta, 'dto', 'contas-a-pagar.dto.ts');

  // ── V74: as listas da tela são as da porta ──
  assert.deepEqual([...c.SITUACOES], listaDe(regras, 'FILTROS', 'situacao').filter((s) => s !== 'todas'), 'as situações, na ordem dos filtros da porta');
  assert.deepEqual(Object.keys(c.TOM_DA_SITUACAO), [...c.SITUACOES], 'cada situação tem o tom dela');
  assert.deepEqual(ordenada(uniaoDe(lib, 'AcaoDaConta')), ordenada(new Set([...listaDe(regras, 'ACOES'), 'avisar_presidente'])), 'as ações da gaveta e as da porta');
  assert.deepEqual(c.GRUPOS_DA_CATEGORIA.map((g) => g.v), chavesDe(regras, 'GRUPOS_DA_CATEGORIA'), 'os grupos da categoria');
  assert.deepEqual(ordenada(Object.keys(c.TOM_DO_CHIP)), ordenada(uniaoDoCampo(regras, 'Chip', 'tipo')), 'cada chip da porta tem a cor dele');
  assert.deepEqual(ordenada(Object.keys(c.TOM_DA_FAIXA)), ordenada(uniaoDe(join(porta, 'contas-na-tela.ts'), 'Tom')), 'cada faixa da porta tem a cor dela');
  assert.deepEqual(c.MOTIVOS_DO_DESCARTE.map((m) => m.v), listaDe(dto, 'MOTIVOS_DO_DESCARTE'), 'os motivos do descarte');
  assert.deepEqual(c.RECORRENCIAS.map((r) => r.v), listaDe(dto, 'RECORRENCIAS'), 'de quanto em quanto tempo ela repete');
  assert.deepEqual(c.CANAIS.map((x) => x.v), listaDe(quemRecebe, 'CANAIS_DA_COBRANCA'), 'por onde cada um cobra');
  assert.deepEqual(c.TIPOS_DO_PIX.map((x) => x.v), listaDe(quemRecebe, 'TIPOS_DO_PIX_NO_CADASTRO'), 'os tipos da chave Pix');
  assert.ok(ler(dto).includes(`@Length(${c.MOTIVO_MINIMO}, ${c.MOTIVO_MAXIMO}, { message: 'motivo:`), 'o tamanho do motivo é o da porta');
  // Cada resultado da comparação ganha uma cor: vermelho só no que segura.
  const cores = Object.fromEntries(uniaoDe(quemRecebe, 'Confere').map((confere) => [confere, c.tomDaLinha({ confere, grave: false })]));
  assert.deepEqual(cores, { confere: 'ok', outro: 'aviso', diferente: 'neutro', ja_usado: 'ok', nunca_usado: 'neutro', novo: 'info', sem_comparacao: 'neutro', acima: 'neutro' });
  assert.equal(c.tomDaLinha({ confere: 'outro', grave: true }), 'critico');

  // ── V100 e V158: cada chamada do cliente existe na porta e leva só o que o DTO lê, com tudo o que ele exige ──
  writeFileSync(
    join(tmp, 'api.mjs'),
    `export class ApiError extends Error { constructor(e) { super(e.message); Object.assign(this, e); } }
export const MSG_MUITAS_CHAMADAS = 'muitas'; export const apiBase = () => ''; export const clearToken = () => {}; export const getJwt = () => null; export const getUnidadeAtual = () => null;`,
  );
  writeFileSync(join(tmp, 'cliente.mjs'), compilar(join(front, 'lib', 'api-contas-a-pagar.ts'), (js) => js.replace(/from '\.\/api'/, "from './api.mjs'")));
  const { apiContas } = await import(pathToFileURL(join(tmp, 'cliente.mjs')).href);
  const chamadas = [];
  globalThis.fetch = async (url, o = {}) => {
    chamadas.push({ metodo: o.method ?? 'GET', url: String(url), corpo: o.body ? JSON.parse(o.body) : undefined });
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const rotas = [...rotasDe(join(porta, 'contas-a-pagar.controller.ts')), ...rotasDe(join(porta, 'fornecedor-recebe.controller.ts'))];
  assert.equal(new Set(rotas).size, rotas.length, 'nenhuma rota repetida');

  const cheio = { ...c.LANCAR_EM_BRANCO, descricao: ' Conserto da coifa ', valor: '184.37', categoria: 'outra' };
  const preenchido = { ...cheio, vencimento: '2026-12-28', recorrencia: 'mensal', fornecedorId: 'f1', lojaId: 'l1', foto: 'https://exemplo.invalid/a.jpg', linha: '0'.repeat(47) };
  const quem = { ...c.QUEM_COBRA_EM_BRANCO, nome: ' Associação ', canal: 'boleto_papel' };
  const quemCheio = { nome: 'Associação', banco: '237', canal: 'boleto_email', nunca: 'por Pix', comoSabe: 'combinado' };
  const doServidor = { cnpj: '12.345.678/0001-95', banco: '001', agencia: '1234', conta: 'final 8', pixTipo: 'cnpj', pix: '12.***.***/0001-95', marca: 'Liguei' };
  const recebe = { ...c.recebeDoServidor(doServidor), falouCom: ' Marta ', liguei: true };
  const v = '1.1';
  const pin = '730951';
  /** [a chamada, a rota, o DTO, quais campos opcionais vão] */
  const CASOS = [
    [() => apiContas.listar(), 'GET /contas-a-pagar', null, []],
    [() => apiContas.listar({ situacao: 'segurada', busca: 'x', categoria: 'consumo', unidadeId: 'l1', pagina: 2 }), 'GET /contas-a-pagar', 'ListarContasDto', ['situacao', 'busca', 'categoria', 'unidadeId', 'pagina']],
    [() => apiContas.primeiro(), 'GET /contas-a-pagar/primeiro', null, []],
    [() => apiContas.naoChegaram(), 'GET /contas-a-pagar/nao-chegaram', null, []],
    [() => apiContas.pin(), 'GET /contas-a-pagar/pin', null, []],
    [() => apiContas.ver('c1'), 'GET /contas-a-pagar/:id', null, []],
    [() => apiContas.lancarAMao(c.corpoDoLancar(cheio, 'chave-01', pin)), 'POST /contas-a-pagar/lancar-a-mao', 'LancarAMaoDto', []],
    [() => apiContas.lancarAMao(c.corpoDoLancar(preenchido, 'chave-01', pin)), 'POST /contas-a-pagar/lancar-a-mao', 'LancarAMaoDto', ['vencimento', 'recorrencia', 'fornecedorId', 'lojaId', 'fotoRef', 'linhaDigitavel']],
    [() => apiContas.lancar('c1', { categoria: 'luz', cadastrarFornecedor: false, versao: v, pin }), 'POST /contas-a-pagar/:id/lancar', 'LancarContaDto', []],
    [() => apiContas.lancar('c1', { categoria: 'luz', cadastrarFornecedor: true, versao: v, pin }), 'POST /contas-a-pagar/:id/lancar', 'LancarContaDto', ['cadastrarFornecedor']],
    [() => apiContas.liberar('c1', { motivo: 'falei com o vendedor', versao: v, pin }), 'POST /contas-a-pagar/:id/liberar', 'LiberarContaDto', []],
    [() => apiContas.descartar('c1', { motivo: 'golpe', versao: v }), 'POST /contas-a-pagar/:id/descartar', 'DescartarContaDto', []],
    [() => apiContas.desfazerLancamento('c1', v), 'POST /contas-a-pagar/:id/desfazer-lancamento', 'VersaoDto', []],
    [() => apiContas.jaPaguei('c1', v), 'POST /contas-a-pagar/:id/ja-paguei', 'VersaoDto', []],
    [() => apiContas.desfazerJaPaguei('c1', v), 'POST /contas-a-pagar/:id/desfazer-ja-paguei', 'VersaoDto', []],
    [() => apiContas.baixaPeloExtrato('c1', { linhaId: 'x1', versao: v }), 'POST /contas-a-pagar/:id/baixa-pelo-extrato', 'BaixaPeloExtratoDto', []],
    [() => apiContas.baixaComPin('c1', { chave: 'chave-02', pagoEm: '2026-12-22', comprovante: '', versao: v, pin }), 'POST /contas-a-pagar/:id/baixa-com-pin', 'BaixaComPinDto', []],
    [() => apiContas.baixaComPin('c1', { chave: 'chave-02', pagoEm: '2026-12-22', comprovante: 'https://exemplo.invalid/b.jpg', versao: v, pin }), 'POST /contas-a-pagar/:id/baixa-com-pin', 'BaixaComPinDto', ['comprovanteRef']],
    [() => apiContas.desfazerBaixa('c1', v), 'POST /contas-a-pagar/:id/desfazer-baixa', 'VersaoDto', []],
    [() => apiContas.avisarPresidente('c1', v), 'POST /contas-a-pagar/:id/avisar-presidente', 'VersaoDto', []],
    [() => apiContas.abrirFoto('c1', 'comprovante'), 'POST /contas-a-pagar/:id/abrir-foto', 'AbrirFotoDto', ['qual']],
    [() => apiContas.quemCobra(), 'GET /contas-a-pagar/quem-cobra', null, []],
    [() => apiContas.incluirQuemCobra(c.corpoDeQuemCobra(quem, pin)), 'POST /contas-a-pagar/quem-cobra', 'QuemCobraDto', []],
    [() => apiContas.incluirQuemCobra(c.corpoDeQuemCobra(quemCheio, pin)), 'POST /contas-a-pagar/quem-cobra', 'QuemCobraDto', ['banco', 'nunca', 'comoSabe']],
    [() => apiContas.mudarQuemCobra('q1', c.corpoDeQuemCobra(quem, pin, v)), 'PUT /contas-a-pagar/quem-cobra/:id', 'MudarQuemCobraDto', []],
    [() => apiContas.deTodoMes(), 'GET /contas-a-pagar/de-todo-mes', null, []],
    [() => apiContas.incluirDeTodoMes(c.corpoDeTodoMes({ nome: ' Seguro ', lojaId: '', dia: '', corta: false })), 'POST /contas-a-pagar/de-todo-mes', 'ContaDeTodoMesDto', []],
    [() => apiContas.incluirDeTodoMes(c.corpoDeTodoMes({ nome: 'Seguro', lojaId: 'l1', dia: '10', corta: true })), 'POST /contas-a-pagar/de-todo-mes', 'ContaDeTodoMesDto', ['lojaId', 'dia']],
    [() => apiContas.naoVemMais('m1'), 'POST /contas-a-pagar/de-todo-mes/:id/nao-vem-mais', null, []],
    [() => apiContas.pinDoFornecedor(), 'GET /fornecedores/recebe/pin', null, []],
    [() => apiContas.comoRecebe('f1'), 'GET /fornecedores/:id/recebe', null, []],
    [() => apiContas.mudarComoRecebe('f1', c.corpoDoRecebe(recebe, v, pin)), 'PUT /fornecedores/:id/recebe', 'ComoRecebeDto', []],
    [() => apiContas.mudarComoRecebe('f1', c.corpoDoRecebe({ ...recebe, conta: ' 12345-6 ', pixTipo: 'email', pix: ' a@exemplo.invalid ' }, v, pin)), 'PUT /fornecedores/:id/recebe', 'ComoRecebeDto', ['conta', 'pix']],
    [() => apiContas.mudarContato('f1', { telefone: '(11) 90000-0000', email: '', versao: v, pin }), 'PUT /fornecedores/:id/contato', 'ContatoDoFornecedorDto', []],
    [() => apiContas.avisarQuePediram('f1'), 'POST /fornecedores/:id/avisar-presidente', null, []],
  ];
  const caminho = (rota) => new RegExp(`^${rota.replace(/^\w+ /, '').replace(/:id/g, '[^/?]+')}$`);
  for (const [chamar, rota, classe, opcionais] of CASOS) {
    chamadas.length = 0;
    await chamar();
    assert.equal(chamadas.length, 1, `${rota}: uma chamada`);
    const [{ metodo, url, corpo }] = chamadas;
    assert.ok(rotas.includes(rota), `${rota} existe na porta`);
    assert.equal(metodo, rota.split(' ')[0], `${rota}: o método`);
    const [semConsulta, consulta] = url.split('?');
    assert.match(semConsulta, caminho(rota), `${rota}: o caminho`);
    if (!classe) {
      assert.ok(!consulta && Object.keys(corpo ?? {}).length === 0, `${rota}: não leva nada`);
      continue;
    }
    const campos = camposDoDto(dto, classe);
    const mandados = consulta ? [...new URLSearchParams(consulta).keys()] : Object.keys(corpo);
    const obrigatorios = Object.keys(campos).filter((k) => campos[k]);
    assert.deepEqual(ordenada(mandados), ordenada([...obrigatorios, ...opcionais]), `${rota}: os campos que vão e os de ${classe}`);
    for (const k of opcionais) assert.equal(campos[k], false, `${classe}.${k} é opcional`);
  }
  // Toda rota da porta tem quem a chame (rota sem uso não fica), e nenhuma chamada do cliente ficou de fora desta tabela.
  assert.deepEqual(ordenada(new Set(CASOS.map(([, rota]) => rota))), ordenada(rotas), 'as rotas da porta e as desta tabela');
  assert.deepEqual(
    Object.keys(apiContas).filter((nome) => !CASOS.some(([chamar]) => String(chamar).includes(`apiContas.${nome}(`))),
    [],
    'as chamadas do cliente que ninguém conferiu',
  );

  // ── Os valores de cada corpo ──
  assert.deepEqual(c.corpoDoLancar(cheio, 'chave-01', pin), { chave: 'chave-01', descricao: 'Conserto da coifa', valor: 184.37, categoria: 'outra', pin });
  assert.equal(c.corpoDoLancar({ ...cheio, valor: '0.1' }, 'k', pin).valor, 0.1, 'os centavos sem sobra de conta');
  assert.equal(c.corpoDoLancar({ ...cheio, linha: '00190.00009 01234.567891' }, 'k', pin).linhaDigitavel, '001900000901234567891', 'os números sem os pontos');
  assert.equal(c.corpoDoLancar({ ...cheio, recorrencia: 'nenhuma' }, 'k', pin).recorrencia, undefined, '"não repete" não vai');
  assert.deepEqual(c.corpoDeTodoMes({ nome: ' Água ', lojaId: 'l1', dia: '7', corta: true }), { nome: 'Água', corta: true, lojaId: 'l1', dia: 7 });
  assert.equal(c.corpoDoRecebe({ ...recebe, pix: 'sobra' }, v, pin).pix, undefined, 'a chave do tipo CNPJ é o próprio CNPJ: não vai texto');
  assert.equal(c.corpoDoRecebe(recebe, v, pin).conta, undefined, 'a conta em branco continua a de antes: não vai');
  assert.equal(c.corpoDoRecebe(recebe, v, pin).falouCom, 'Marta');
  assert.equal(c.corpoDeQuemCobra(quemCheio, pin, v).versao, v);
  assert.equal(c.recebeDoServidor(doServidor).conta, '', 'a máscara da conta nunca vira valor do campo');

  // ── Os números do boleto ──
  assert.equal(c.limparLinha(' 0019 0.0000-9 abc'), '0019 0.0000-9 ');
  assert.equal(c.limparLinha('9'.repeat(200)).length, 80);
  assert.equal(c.problemaDaLinha(''), null);
  for (const n of [44, 47, 48]) assert.equal(c.problemaDaLinha('1'.repeat(n)), null, `${n} números servem`);
  assert.match(c.problemaDaLinha('1'.repeat(46)), /São 47 números no boleto e 48 na conta de luz, água ou gás\. Você digitou 46\./);
  assert.match(c.problemaDaLinha('1'.repeat(49)), /Sobraram números/);

  // ── O que falta em cada formulário ──
  assert.equal(c.faltaParaLancar(cheio, 'mao', false), null);
  assert.equal(c.faltaParaLancar(cheio, 'mao', true), 'Escolha a loja.');
  assert.equal(c.faltaParaLancar(cheio, 'boleto', false), 'Digite os números do boleto ou da conta.', 'pelos números é que se confere quem recebe');
  assert.equal(c.faltaParaLancar({ ...cheio, valor: '0' }, 'mao', false), 'Diga o valor.');
  assert.equal(c.faltaParaLancar({ ...cheio, valor: '' }, 'mao', false), 'Diga o valor.');
  assert.equal(c.faltaParaLancar({ ...cheio, categoria: '' }, 'mao', false), 'Escolha a categoria.');
  assert.equal(c.faltaParaLancar({ ...cheio, descricao: 'a' }, 'mao', false), 'Escreva o que é a conta.');
  assert.match(c.dicaDoVencimento({ vencimento: '', linha: '' }), /não tem quando avisar/);
  assert.match(c.dicaDoVencimento({ vencimento: '', linha: '1' }), /nos números do boleto/);
  assert.equal(c.dicaDoVencimento({ vencimento: '2026-12-28', linha: '' }), '');
  assert.equal(c.faltaEmQuemCobra(quemCheio), null);
  assert.match(c.faltaEmQuemCobra({ ...quemCheio, banco: '000' }), /3 primeiros números/);
  assert.match(c.faltaEmQuemCobra({ ...quemCheio, nome: 'ab' }), /3 letras/);
  assert.equal(c.faltaEmTodoMes({ nome: 'Luz', lojaId: '', dia: '', corta: true }, false), null);
  assert.equal(c.faltaEmTodoMes({ nome: 'Luz', lojaId: '', dia: '', corta: true }, true), 'Escolha a loja.');
  assert.equal(c.faltaEmTodoMes({ nome: 'Luz', lojaId: '', dia: '32', corta: true }, false), 'O dia vai de 1 a 31.');
  // "Como ele recebe": o banco novo pede a conta nova, e a chave, o tipo dela.
  const falta = (campos) => c.faltaNoRecebe({ ...recebe, ...campos }, doServidor);
  assert.equal(falta({}), null);
  assert.match(falta({ banco: '237' }), /digite a conta nova/);
  assert.equal(falta({ banco: '237', conta: '12345-6' }), null);
  assert.match(falta({ agencia: '9999' }), /digite a conta nova/);
  assert.equal(falta({ banco: '', agencia: '' }), null, 'sem banco nem conta: não recebe por conta');
  assert.match(falta({ banco: '' }), /Falta o banco/);
  assert.match(falta({ cnpj: '' }), /preencha o CNPJ/);
  assert.match(falta({ pixTipo: 'email' }), /Digite a chave Pix/);
  assert.equal(falta({ pixTipo: 'nao_tem' }), null);
  assert.match(falta({ liguei: false }), /ligou antes/);
  assert.match(falta({ falouCom: ' x ' }), /Com quem você falou|com quem você falou/);

  // ── Os botões da gaveta: só o que o servidor devolveu, e o principal por último ──
  const base = { situacao: 'segurada', ehDeOrgao: false, liberar: { telefone: '(11) 90000-0000', marca: '', temCadastro: true, semValor: false }, lancar: null, acoes: ['descartar', 'liberar'] };
  const nomes = (campos, presidente = true) => c.botoesDaConta({ ...base, ...campos }, presidente).map((b) => b.rotulo);
  assert.deepEqual(nomes({}), ['Descartar', 'Ligar: (11) 90000-0000', 'Liberar e lançar']);
  assert.deepEqual(nomes({ ehDeOrgao: true, liberar: { ...base.liberar, telefone: null } }), ['Liberar e lançar', 'Descartar: é golpe'], 'a cobrança falsa de órgão: descartar é o principal');
  assert.deepEqual(nomes({ situacao: 'conferir', liberar: null, lancar: { cadastra: false, semValor: false }, acoes: ['lancar'] }, false), ['Lançar com o PIN']);
  assert.deepEqual(nomes({ situacao: 'conferir', liberar: null, lancar: { cadastra: true, semValor: false }, acoes: ['descartar', 'lancar'] }), ['Descartar', 'Cadastrar e lançar']);
  assert.deepEqual(nomes({ situacao: 'lancada', liberar: null, acoes: ['desfazer_lancamento', 'ja_paguei', 'baixa_com_pin'] }), ['Desfazer o lançamento', 'Já paguei', 'Dar baixa']);
  assert.deepEqual(nomes({ situacao: 'comprovante', liberar: null, acoes: ['desfazer_ja_paguei', 'baixa_com_pin', 'baixa_pelo_extrato'] }), ['Desfazer o "já paguei"', 'Dar baixa com o PIN', 'Dar baixa pelo extrato']);
  assert.deepEqual(nomes({ situacao: 'paga', liberar: null, acoes: ['desfazer_baixa'] }), ['Desfazer a baixa']);
  assert.deepEqual(nomes({ liberar: null, acoes: ['avisar_presidente'] }, false), ['Avisar o presidente'], 'a segurada, para o gerente');
  assert.deepEqual(nomes({ liberar: null, acoes: [] }, false), [], 'sem ação devolvida, sem botão');
  assert.equal(c.paraDiscar('(11) 90000-0000'), 'tel:+5511900000000');
  assert.equal(c.paraDiscar('0800 000 0000'), 'tel:08000000000', 'o 0800 sem o código do país');

  // ── As frases ──
  assert.equal(semNbsp(c.emReais(118437)), 'R$ 1.184,37');
  assert.equal(c.fraseDoExtrato(null), '');
  assert.match(c.fraseDoExtrato({ ate: null, semExtrato: [] }), /Não há extrato importado/);
  assert.equal(c.fraseDoExtrato({ ate: '2026-12-22', semExtrato: ['Loja Norte'] }), 'Extrato em Banco e repasses até 22/12. Sem extrato: Loja Norte.');
  assert.equal(c.depoisDeLancar({ situacao: 'segurada' }).tom, 'aviso');
  assert.equal(c.depoisDeLancar({ situacao: 'lancada' }).tom, 'ok');
  assert.match(c.depoisDeLancar({ situacao: 'lancada', juntou: true }).texto, /ficou uma só/);
  assert.match(c.depoisDeMudarORecebe({ voltaram: 0 }), /Nenhuma conta aberta/);
  assert.match(c.depoisDeMudarORecebe({ voltaram: 1 }), /^1 conta aberta .* voltou/);
  assert.match(c.depoisDeMudarORecebe({ voltaram: 3 }), /^3 contas abertas .* voltaram/);
  assert.doesNotMatch(c.depoisDeMudarORecebe({ voltaram: 0, repetido: true }), /Nenhuma/, 'na repetição não se sabe quantas voltaram');
  // O gerente não recebe aluguel e seguro: o filtro nem oferece.
  assert.ok(!c.gruposDaCategoria([{ id: 'luz', nome: 'Luz' }]).some((g) => g.v === 'aluguel_e_seguro'));
  assert.ok(c.gruposDaCategoria([{ id: 'aluguel', nome: 'Aluguel' }]).some((g) => g.v === 'aluguel_e_seguro'));
  // Só o "sim" do servidor abre a tela nova.
  for (const r of [null, [], {}, { ligada: false }, { ligada: true }, { ligada: 'true', itens: [] }]) assert.equal(c.estaLigada(r), false, JSON.stringify(r));
  assert.equal(c.estaLigada({ ligada: true, itens: [] }), true);

  // ── Os arquivos das telas ──
  const pastas = [join(front, 'components', 'financeiro', 'contas')];
  const telas = [
    lib,
    ...pastas.flatMap((p) => readdirSync(p).map((a) => join(p, a))),
    ...['como-ele-recebe.tsx', 'como-ele-recebe-dialogos.tsx', 'porta-do-fornecedor.ts'].map((a) => join(front, 'components', 'cadastros', a)),
  ];
  const servidor = [
    ...readdirSync(porta).filter((a) => a.endsWith('.ts') && !a.includes('spec')).map((a) => ler(join(porta, a))),
    ler(join(back, 'common', 'contas-conferidas.ts')),
    ler(join(back, 'modules', 'mister', 'mister-aprovacao.service.ts')),
  ].join('\n');
  // Cada recusa que a tela trata pelo código é uma que o servidor manda.
  const codigos = new Set([...c.PEDE_RELER, ...c.JA_EXISTE, ...telas.flatMap((t) => [...ler(t).matchAll(/'([A-Z]{2,}(?:_[A-Z]+)+)'/g)].map((m) => m[1]))]);
  for (const daTela of ['INTERNAL_ERROR', 'NETWORK']) codigos.delete(daTela);
  assert.ok(codigos.size >= 12, 'achei os códigos que a tela trata');
  for (const code of codigos) assert.ok(new RegExp(`['"]${code}['"]|\\b${code}\\b\\s*[:=]`).test(servidor), `o servidor manda ${code}`);
  for (const t of telas) {
    const texto = ler(t);
    const nome = t.slice(front.length + 1);
    // CB-5: nenhum botão paga, transfere nem manda Pix.
    assert.doesNotMatch(texto, /(>|'|"|`)\s*(Pagar|Pague|Transferir|Mandar o Pix|Enviar o Pix)( agora| com o PIN)?\s*(<|'|"|`)/, `${nome}: nenhum botão que paga`);
    // V54: o PIN nunca vai em campo de senha nem em `prompt` (o PC da loja é de todos).
    assert.doesNotMatch(texto, /type=["{']+password|window\.prompt/, `${nome}: o PIN fora de campo de senha`);
    // V46: o "hoje" sai do `hojeNaLoja()`.
    assert.doesNotMatch(texto, /toISOString\(\)\.slice/, `${nome}: o dia da loja`);
  }
  // V65: cada caminho de menu escrito nos textos existe com esse nome.
  const menu = ler(join(front, 'components', 'app-shell', 'shell.tsx'));
  const ONDE = {
    Financeiro: () => menu.includes("'Financeiro'"),
    'Financeiro › Contas a pagar': () => menu.includes("label: 'Contas a pagar'"),
    'Financeiro › Contas a pagar › Ajustes': () => ler(join(pastas[0], 'secao-das-contas.tsx')).includes('setAjustes(true)'),
    'Cadastros › Fornecedores': () => menu.includes("label: 'Cadastros'") && /titulo: 'Fornecedores'/.test(ler(join(front, 'components', 'cadastros', 'build-secoes.ts'))),
    'Mister › Avisos e relatórios': () => menu.includes("label: 'Mister'") && ler(join(front, 'app', 'mister', 'page.tsx')).includes("avisos: 'Avisos e relatórios'"),
  };
  const citados = new Set();
  for (const texto of [...telas.map(ler), servidor])
    for (const linha of texto.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)))
      for (const [achado] of linha.matchAll(/(Financeiro|Cadastros|Mister) › [A-ZÀ-Ú][^."'`<>,;:()&{}]*/g)) citados.add(achado.trim());
  assert.ok(citados.size >= 3, 'achei os caminhos citados');
  for (const x of citados) {
    const conhecido = Object.keys(ONDE).filter((k) => x === k || x.startsWith(`${k} `)).sort((a, b) => b.length - a.length)[0];
    assert.ok(conhecido, `"${x}" não está nos caminhos que esta conferência conhece`);
    assert.ok(ONDE[conhecido](), `"${conhecido}" existe no menu com esse nome`);
  }
  // `Banco e repasses` é citado sozinho (o extrato), com o nome do menu.
  assert.ok(menu.includes("label: 'Banco e repasses'"));

  console.log(`check:contas-a-pagar ok (${CASOS.length} chamadas contra ${rotas.length} rotas, ${codigos.size} recusas, ${citados.size} caminhos de menu)`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
