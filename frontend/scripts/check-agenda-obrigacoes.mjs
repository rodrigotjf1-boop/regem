// Confere Financeiro › Impostos e obrigações (`src/lib/agenda-obrigacoes.ts` e `src/lib/api-agenda-obrigacoes.ts`, protótipo
// `regem-agenda-obrigacoes`, AO-1 a AO-16): as listas da tela contra as da porta (as situações, as ações, os chips, os tons, o contato —
// V74); cada chamada do cliente contra a rota e o DTO dela (o caminho existe, e o corpo leva todos os campos obrigatórios e nenhum a mais
// — V100, V158); os corpos que a tela monta contra os que o serviço aceitou na spec com Postgres
// (`roteiros/agenda-obrigacoes-respostas.json`); as regras puras; os códigos de recusa que a tela trata; os caminhos de menu dos textos
// (V65); e o que não pode existir: botão que paga ou transmite e PIN em campo de senha (V54).
// Uso: npm run check:agenda-obrigacoes
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const front = join(aqui, '..', 'src');
const back = join(aqui, '..', '..', 'backend', 'src');
const porta = join(back, 'modules', 'agenda-obrigacoes');
const tmp = mkdtempSync(join(tmpdir(), 'check-agenda-obrigacoes-'));

const ler = (arquivo) => readFileSync(arquivo, 'utf8');
const fonteDe = (arquivo) => ts.createSourceFile(arquivo, ler(arquivo), ts.ScriptTarget.ES2022, true);
const ordenada = (l) => [...l].sort();

/** Os textos de uma lista (`export const NOME = ['a', …]`); nas listas de objetos, a propriedade `campo`. */
function listaDe(arquivo, nome, campo) {
  let achado = null;
  fonteDe(arquivo).forEachChild((n) => {
    if (!ts.isVariableStatement(n)) return;
    for (const d of n.declarationList.declarations)
      if (d.name.getText() === nome && d.initializer) achado = ts.isAsExpression(d.initializer) ? d.initializer.expression : d.initializer;
  });
  assert.ok(achado && ts.isArrayLiteralExpression(achado), `${nome} é uma lista em ${arquivo}`);
  return achado.elements.map((e) => (campo ? e.properties.find((p) => p.name?.getText() === campo).initializer : e).text);
}
/** As chaves de um objeto do topo do arquivo, mesmo com `as const satisfies …`. */
function chavesDe(arquivo, nome) {
  let achado = null;
  const semTipo = (e) => (ts.isAsExpression(e) || ts.isSatisfiesExpression(e) ? semTipo(e.expression) : e);
  fonteDe(arquivo).forEachChild((n) => {
    if (ts.isVariableStatement(n)) for (const d of n.declarationList.declarations) if (d.name.getText() === nome) achado = semTipo(d.initializer);
  });
  assert.ok(achado && ts.isObjectLiteralExpression(achado), `${nome} é um objeto em ${arquivo}`);
  return achado.properties.map((p) => p.name.getText().replace(/^'|'$/g, ''));
}
/** Os textos de um `type NOME = 'a' | 'b'`, ou os do campo `campo` de um tipo ou de uma interface. */
function uniaoDe(arquivo, nome, campo) {
  let tipo = null;
  fonteDe(arquivo).forEachChild((n) => {
    const doTipo = ts.isTypeAliasDeclaration(n) && n.name.text === nome;
    if (doTipo && !campo) tipo = n.type;
    const membros = doTipo && ts.isTypeLiteralNode(n.type) ? n.type.members : ts.isInterfaceDeclaration(n) && n.name.text === nome ? n.members : null;
    if (campo && membros) tipo = membros.find((m) => m.name?.getText() === campo).type;
  });
  assert.ok(tipo, `${nome}${campo ? `.${campo}` : ''} em ${arquivo}`);
  const textos = (ts.isUnionTypeNode(tipo) ? [...tipo.types] : [tipo]).map((t) => (ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal) ? t.literal.text : null));
  assert.ok(!textos.includes(null), `${nome}${campo ? `.${campo}` : ''} em ${arquivo}: só textos`);
  return textos;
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
/** Compila o arquivo do front para a pasta temporária, com os vizinhos já compilados. */
function compilar(nome, vizinhos = []) {
  let js = ts.transpileModule(ler(join(front, 'lib', `${nome}.ts`)), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
  for (const v of vizinhos) js = js.replaceAll(`from './${v}'`, `from './${v}.mjs'`);
  writeFileSync(join(tmp, `${nome}.mjs`), js);
  return import(pathToFileURL(join(tmp, `${nome}.mjs`)).href);
}
const semNbsp = (s) => String(s).replace(/\u00a0|\u202f/g, ' ');

try {
  const lib = join(front, 'lib', 'agenda-obrigacoes.ts');
  await compilar('contas-a-pagar');
  await compilar('hoje-na-loja');
  const a = await compilar('agenda-obrigacoes', ['contas-a-pagar', 'hoje-na-loja']);
  const dto = join(porta, 'dto', 'agenda-obrigacoes.dto.ts');
  const [regras, naTela, textos, daGuia, guias, leitura] = ['agenda.regras.ts', 'agenda-na-tela.ts', 'agenda.textos.ts', 'guia.regras.ts', 'guias-da-agenda.ts', 'leitura-da-guia.ts'].map((x) => join(porta, x));

  // ── V74: as listas da tela são as da porta ──
  assert.deepEqual([...a.SITUACOES], listaDe(regras, 'SITUACOES'), 'as situações, na ordem da porta');
  assert.deepEqual(listaDe(regras, 'FILTROS', 'situacao'), ['todas', ...a.SITUACOES.filter((s) => s !== 'fechada')], 'os filtros: a janela que fechou não tem o dela');
  assert.deepEqual(Object.keys(a.TOM_DA_SITUACAO), [...a.SITUACOES], 'cada situação tem o tom dela');
  assert.deepEqual(ordenada(Object.keys(a.TOM_DO_CHIP)), ordenada(uniaoDe(regras, 'Chip', 'tipo')), 'cada chip da porta tem a cor dele');
  assert.deepEqual(ordenada(uniaoDe(lib, 'AcaoDaObrigacao')), ordenada(uniaoDe(regras, 'Acao')), 'as ações da gaveta e as da porta');
  assert.deepEqual(ordenada(uniaoDe(lib, 'AcaoDaGuia')), ordenada(uniaoDe(naTela, 'AcaoDaGuia')), 'as ações da guia e as da porta');
  assert.deepEqual(ordenada(Object.keys(a.TOM_DA_FAIXA)), ordenada(uniaoDe(textos, 'Faixa', 'tom')), 'cada faixa da porta tem a cor dela');
  assert.deepEqual(ordenada(Object.keys(a.TOM_DO_CONFERE)), ordenada(uniaoDe(daGuia, 'LinhaDaComparacao', 'confere')), 'cada resposta da conferência tem a cor dela');
  assert.deepEqual(ordenada(uniaoDe(lib, 'GuiaNaTela', 'confere')), ordenada(uniaoDe(daGuia, 'ResultadoDaGuia', 'situacao')), 'o resultado da conferência');
  assert.deepEqual(ordenada([...uniaoDe(lib, 'GuiaNaTela', 'situacao'), 'descartada']), ordenada(uniaoDe(guias, 'EstadoDaGuia')), 'onde a guia está: a descartada não vem para a tela');
  assert.deepEqual(ordenada(uniaoDe(lib, 'GuiaLida', 'especie')), ordenada([...listaDe(leitura, 'ESPECIES'), 'sem_leitura']), 'o que o arquivo pode ser');
  assert.deepEqual(ordenada(uniaoDe(lib, 'SemValor')), ordenada(uniaoDe(naTela, 'SemValor')), 'por que não há valor');
  assert.deepEqual(ordenada(uniaoDe(lib, 'Falta', 'oQue')), ordenada(uniaoDe(naTela, 'Falta', 'oQue')), 'o que falta para a agenda saber');
  assert.deepEqual(ordenada(uniaoDe(lib, 'QuemFaz')), ordenada(uniaoDe(join(porta, 'obrigacoes.ts'), 'QuemFazAObrigacao')), 'quem faz');
  assert.deepEqual(ordenada(uniaoDe(lib, 'EstadoDoContato')), ordenada(uniaoDe(join(porta, 'contador-e-mes.ts'), 'EstadoDoContato')), 'como está o contato do contador');
  assert.deepEqual(a.RESPOSTAS_DO_CONTADOR.map((r) => r.v), listaDe(dto, 'RESPOSTAS_DO_CONTADOR'), 'o que o contador pode responder');
  assert.ok(ler(dto).includes(`@Length(1, ${a.LETRAS_DA_PERGUNTA}, { message: 'texto:`), 'o tamanho da pergunta é o da porta');
  assert.ok(ler(dto).includes(`@MaxLength(${a.LETRAS_DO_RECIBO}, { message: 'recibo:`), 'o tamanho do recibo é o da porta');
  // O arquivo grande para aqui, antes de subir, e o limite é o da porta.
  const oitoMega = /= 8 \* 1024 \* 1024;/;
  assert.match(ler(join(front, 'components', 'financeiro', 'agenda', 'arquivo.tsx')), new RegExp(`LIMITE ${oitoMega.source}`));
  assert.match(ler(join(back, 'modules', 'midia', 'midia.service.ts')), new RegExp(`MAX_BYTES ${oitoMega.source}`), 'o limite do arquivo na porta');

  // ── V100 e V158: cada chamada do cliente existe na porta e leva só o que o DTO lê, com tudo o que ele exige ──
  writeFileSync(
    join(tmp, 'api.mjs'),
    `export class ApiError extends Error { constructor(e) { super(e.message); Object.assign(this, e); } }
export const MSG_MUITAS_CHAMADAS = 'muitas'; export const apiBase = () => ''; export const clearToken = () => {}; export const getJwt = () => null; export const getUnidadeAtual = () => null;`,
  );
  const { apiAgenda } = await compilar('api-agenda-obrigacoes', ['api']);
  const chamadas = [];
  globalThis.fetch = async (url, o = {}) => {
    const corpo = o.body instanceof FormData ? Object.fromEntries(o.body) : o.body ? JSON.parse(o.body) : undefined;
    chamadas.push({ metodo: o.method ?? 'GET', url: String(url), corpo, tipo: o.headers?.['Content-Type'] });
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const rotas = rotasDe(join(porta, 'agenda-obrigacoes.controller.ts'));
  assert.equal(new Set(rotas).size, rotas.length, 'nenhuma rota repetida');

  const R = JSON.parse(ler(join(aqui, '..', 'roteiros', 'agenda-obrigacoes-respostas.json')));
  const aceito = (nome) => R[nome].corpo;
  const v = '1798226440910346';
  const pin = aceito('guia · lançar').pin;
  const pdf = new File([new Uint8Array(4)], 'guia de novembro.pdf', { type: 'application/pdf' });
  const DAS = 'das.2026-11.empresa';
  const ajustes = R['ajustes · começo'];
  const contato = { ...a.formularioDoContador(ajustes.contador), quem: 'Rita', email: 'fiscal@escritorio.exemplo' };
  /** [a chamada, a rota, o DTO, quais campos opcionais vão] */
  const CASOS = [
    [() => apiAgenda.listar(), 'GET /agenda-obrigacoes', null, []],
    [() => apiAgenda.listar({ ...a.SEM_FILTRO }), 'GET /agenda-obrigacoes', null, []],
    [() => apiAgenda.listar({ busca: 'das', periodo: '2026-12', quem: 'loja', loja: 'empresa', situacao: 'prevista', pagina: 2 }), 'GET /agenda-obrigacoes', 'ListarAgendaDto', ['busca', 'periodo', 'quem', 'loja', 'situacao', 'pagina']],
    [() => apiAgenda.ver(DAS), 'GET /agenda-obrigacoes/:id', null, []],
    [() => apiAgenda.conta('janela_ibs_cbs.2027.empresa'), 'GET /agenda-obrigacoes/:id/conta', null, []],
    [() => apiAgenda.pin(), 'GET /agenda-obrigacoes/pin', null, []],
    [() => apiAgenda.decimoTerceiro(), 'GET /agenda-obrigacoes/decimo-terceiro', null, []],
    [() => apiAgenda.caixa(), 'GET /agenda-obrigacoes/caixa', null, []],
    [() => apiAgenda.informarFolha('salario.2026-12.x', a.corpoDaFolha({ bruta: '37500', liquida: '30000' }, { brutaCentavos: null, liquidaCentavos: null }, v)), 'PUT /agenda-obrigacoes/:id/folha', 'FolhaDto', ['brutaCentavos', 'liquidaCentavos']],
    [() => apiAgenda.darBaixa(DAS, a.corpoDaBaixa({ pagoEm: '2026-12-07', valor: '', comprovanteRef: null }, v, pin)), 'POST /agenda-obrigacoes/:id/baixa', 'BaixaDto', []],
    [() => apiAgenda.darBaixa(DAS, a.corpoDaBaixa({ pagoEm: '2026-12-07', valor: '10.5', comprovanteRef: 'https://exemplo.invalid/a.pdf' }, v, pin)), 'POST /agenda-obrigacoes/:id/baixa', 'BaixaDto', ['valorCentavos', 'comprovanteRef']],
    [() => apiAgenda.desfazerBaixa(DAS, v), 'POST /agenda-obrigacoes/:id/desfazer-baixa', 'VersaoDto', []],
    [() => apiAgenda.juntarRecibo(DAS, a.corpoDoRecibo({ entregueEm: '2026-12-15', recibo: ' 1.2 ', reciboRef: null }, v)), 'POST /agenda-obrigacoes/:id/recibo', 'ReciboDto', ['recibo']],
    [() => apiAgenda.juntarRecibo(DAS, a.corpoDoRecibo({ entregueEm: '2026-12-15', recibo: ' ', reciboRef: 'https://exemplo.invalid/a.pdf' }, v)), 'POST /agenda-obrigacoes/:id/recibo', 'ReciboDto', ['reciboRef']],
    [() => apiAgenda.desfazerRecibo(DAS, v), 'POST /agenda-obrigacoes/:id/desfazer-recibo', 'VersaoDto', []],
    [() => apiAgenda.perguntar(DAS, 'Pode me mandar a guia?'), 'POST /agenda-obrigacoes/:id/perguntar', 'PerguntarDto', []],
    [() => apiAgenda.mandarPergunta(DAS, 'Pode me mandar a guia?', '0123456789ab'), 'POST /agenda-obrigacoes/:id/mandar-pergunta', 'MandarPerguntaDto', []],
    [() => apiAgenda.avisarPresidente(DAS), 'POST /agenda-obrigacoes/:id/avisar-presidente', null, []],
    [() => apiAgenda.lerGuia(pdf, ''), 'POST /agenda-obrigacoes/guias/ler', 'LerGuiaDto', ['arquivo']],
    [() => apiAgenda.lerGuia(pdf, DAS), 'POST /agenda-obrigacoes/guias/ler', 'LerGuiaDto', ['arquivo', 'obrigacaoId']],
    [() => apiAgenda.guardarArquivo(pdf), 'POST /agenda-obrigacoes/arquivos', 'so_o_arquivo', ['arquivo']],
    [() => apiAgenda.registrarGuia(a.corpoDaGuia({ ...a.GUIA_EM_BRANCO, obrigacaoId: DAS }, null)), 'POST /agenda-obrigacoes/guias', 'GuiaDto', []],
    [() => apiAgenda.lancarGuia('g1', { contadorConfirmou: false, versao: v, pin }), 'POST /agenda-obrigacoes/guias/:guiaId/lancar', 'LancarGuiaDto', []],
    [() => apiAgenda.lancarGuia('g1', { contadorConfirmou: true, versao: v, pin }), 'POST /agenda-obrigacoes/guias/:guiaId/lancar', 'LancarGuiaDto', ['contadorConfirmou']],
    [() => apiAgenda.descartarGuia('g1', v), 'POST /agenda-obrigacoes/guias/:guiaId/descartar', 'VersaoDto', []],
    [() => apiAgenda.ajustes(), 'GET /agenda-obrigacoes/ajustes', null, []],
    [() => apiAgenda.mudarAjustes(a.corpoDosAjustes(ajustes, { ...a.valoresDosAjustes(ajustes), misterPergunta: true }, ['misterPergunta'])), 'PUT /agenda-obrigacoes/ajustes', 'AjustesDto', ['misterPergunta']],
    [() => apiAgenda.mudarContador(a.corpoDoContador(contato, `${v}.${v}`, null)), 'PUT /agenda-obrigacoes/contador', 'ContadorDto', ['quem', 'email']],
    [() => apiAgenda.mudarContador(a.corpoDoContador(contato, `${v}.${v}`, pin)), 'PUT /agenda-obrigacoes/contador', 'ContadorDto', ['quem', 'email', 'pin']],
    [() => apiAgenda.responder(aceito('pergunta · consignado')), 'PUT /agenda-obrigacoes/perguntas', 'RespostaDto', []],
    [() => apiAgenda.mes('2026-12'), 'GET /agenda-obrigacoes/mes/:mes', null, []],
    [() => apiAgenda.mandeiOMes('2026-12'), 'POST /agenda-obrigacoes/mes/:mes/mandei', null, []],
    [() => apiAgenda.conferirOMes('2026-12', aceito('mês · conferir').itens, v), 'POST /agenda-obrigacoes/mes/:mes/conferir', 'ConferirMesDto', []],
  ];
  const caminho = (rota) => new RegExp(`^${rota.replace(/^\w+ /, '').replace(/:\w+/g, '[^/?]+')}$`);
  for (const [chamar, rota, classe, opcionais] of CASOS) {
    chamadas.length = 0;
    await chamar();
    assert.equal(chamadas.length, 1, `${rota}: uma chamada`);
    const [{ metodo, url, corpo, tipo }] = chamadas;
    assert.ok(rotas.includes(rota), `${rota} existe na porta`);
    assert.equal(metodo, rota.split(' ')[0], `${rota}: o método`);
    const [semConsulta, consulta] = url.split('?');
    assert.match(semConsulta, caminho(rota), `${rota}: o caminho`);
    if (!classe) {
      assert.ok(!consulta && Object.keys(corpo ?? {}).length === 0, `${rota}: não leva nada`);
      continue;
    }
    const comArquivo = opcionais.includes('arquivo');
    if (comArquivo) assert.equal(tipo, undefined, `${rota}: quem escreve o tipo do envio com arquivo é o navegador`);
    const campos = classe === 'so_o_arquivo' ? {} : camposDoDto(dto, classe);
    const mandados = consulta ? [...new URLSearchParams(consulta).keys()] : Object.keys(corpo);
    const obrigatorios = Object.keys(campos).filter((k) => campos[k]);
    assert.deepEqual(ordenada(mandados), ordenada([...obrigatorios, ...opcionais]), `${rota}: os campos que vão e os de ${classe}`);
    for (const k of opcionais.filter((x) => x !== 'arquivo')) assert.equal(campos[k], false, `${classe}.${k} é opcional`);
  }
  // Toda rota da porta tem quem a chame (rota sem uso não fica), e nenhuma chamada do cliente ficou de fora desta tabela.
  assert.deepEqual(ordenada(new Set(CASOS.map(([, rota]) => rota))), ordenada(rotas), 'as rotas da porta e as desta tabela');
  assert.deepEqual(Object.keys(apiAgenda).filter((nome) => !CASOS.some(([chamar]) => String(chamar).includes(`apiAgenda.${nome}(`))), [], 'as chamadas do cliente que ninguém conferiu');
  assert.deepEqual(ordenada(Object.keys(camposDoDto(dto, 'AvisosDto'))), ordenada(chavesDe(join(porta, 'ajustes-da-agenda.ts'), 'AVISOS')), 'os avisos que a porta aceita');

  // ── Os corpos que a tela monta são os que o serviço aceitou ──
  const ref = R.arquivo.ref;
  for (const [lida, mandada, escolhida] of [
    ['ler · DAS', 'guia · bate', ''], ['ler · FGTS', 'guia · FGTS', ''], ['ler · DARF sem o CNPJ', 'guia · segurada', 'inss_ir.2026-11.empresa'], ['ler · DAS de outubro', 'guia · outro mês', 'inss_ir.2026-11.empresa'],
  ]) {
    const f = a.formularioDaLeitura(R[lida], { ...a.GUIA_EM_BRANCO, obrigacaoId: escolhida });
    assert.equal(a.faltaNaGuia(f), null, `${lida}: nada falta`);
    assert.deepEqual(a.corpoDaGuia(f, ref), aceito(mandada), `${lida} → ${mandada}`);
  }
  const folha = aceito('folha · informar');
  assert.deepEqual(a.corpoDaFolha({ bruta: '37500.00', liquida: '30000.00' }, R['salário · sem a folha'].folha, folha.versao), folha);
  const baixa = aceito('baixa · dar');
  assert.deepEqual(a.corpoDaBaixa({ pagoEm: '2026-12-07', valor: '29000.00', comprovanteRef: null }, baixa.versao, baixa.pin), baixa);
  const recibo = aceito('recibo · juntar');
  assert.deepEqual(a.corpoDoRecibo({ entregueEm: '2026-12-15', recibo: '1.2.202611.0000001', reciboRef: null }, recibo.versao), recibo);
  const confirmar = aceito('contador · confirmar');
  assert.deepEqual(a.corpoDoContador(a.formularioDoContador(ajustes.contador), ajustes.contador.versao, confirmar.pin), confirmar);
  const daRita = R['contador · com a Rita'].resposta.ajustes;
  assert.deepEqual(
    a.corpoDosAjustes(daRita, { ...a.valoresDosAjustes(daRita), diaDaGuia: '10', 'aviso-das': '15-18', 'aviso-caixa': false }, ['diaDaGuia', 'aviso-das', 'aviso-caixa']),
    aceito('ajustes · salvar'),
  );
  const mudado = R['ajustes · contato mudou'].contador;
  const volta = { ...a.formularioDoContador(mudado), whatsapp: mudado.antes.numero, email: mudado.antes.email ?? '' };
  assert.deepEqual(a.corpoDoContador(volta, mudado.versao, null), aceito('contador · voltar ao de antes'), 'voltar ao contato de antes vai sem o PIN');
  const doMes = aceito('mês · conferir');
  const respostas = a.respostasDoServidor(R['mês'].itens);
  for (const i of doMes.itens) respostas[i.id] = { disse: i.disse, data: i.data ?? '' };
  assert.deepEqual(ordenada(a.respostasNovas(R['mês'].itens, respostas).map((i) => JSON.stringify(i))), ordenada(doMes.itens.map((i) => JSON.stringify(i))), 'só as respostas marcadas');

  // ── O valor numa linha ──
  const escrito = (o) => semNbsp(a.valorEscrito({ valorCentavos: null, estimado: false, ...o }));
  assert.equal(escrito({ valorCentavos: 1486235 }), 'R$ 14.862,35');
  assert.equal(escrito({ valorCentavos: 1486235, estimado: true }), '≈ R$ 14.862,35', 'o estimado leva o sinal');
  assert.equal(escrito({ semValor: 'declaracao' }), 'sem valor');
  assert.equal(escrito({ semValor: 'oculto' }), 'oculto');
  assert.equal(escrito({ semValor: 'falta' }), 'falta o valor', 'o que falta é dito');
  // Só a resposta inteira do servidor abre a aba.
  for (const r of [null, [], {}, { ligada: false }, { ligada: true }, { ligada: 'true', itens: [] }]) assert.equal(a.agendaLigada(r), false, JSON.stringify(r));
  assert.equal(a.agendaLigada(R['lista']), true);
  assert.equal(a.agendaLigada(R['lista · desligada']), false);
  assert.equal(a.filtrou(a.SEM_FILTRO), false);
  assert.ok(['busca', 'periodo', 'quem', 'loja'].every((k) => a.filtrou({ ...a.SEM_FILTRO, [k]: 'x' })) && a.filtrou({ ...a.SEM_FILTRO, situacao: 'paga' }));

  // ── Os botões da gaveta: só os que o servidor devolveu, um em destaque ──
  const botoes = (o) => a.botoesDaObrigacao({ situacao: 'prevista', quemFaz: 'loja', folha: null, valorCentavos: null, ...o }).map((b) => `${b.rotulo}${b.tom === 'normal' ? '' : ` (${b.tom})`}`);
  const semFolha = { liquidaCentavos: null, brutaCentavos: null, soOTotal: false };
  assert.deepEqual(botoes({ acoes: [] }), [], 'sem ação devolvida, sem botão');
  assert.deepEqual(botoes({ acoes: ['perguntar', 'enviar_guia'] }), ['Enviar a guia (principal)', 'Perguntar ao contador']);
  assert.deepEqual(botoes({ acoes: ['informar_folha', 'dar_baixa'], folha: semFolha }), ['Informar o total da folha (principal)', 'Dar baixa'], 'sem o total, a folha vem primeiro');
  assert.deepEqual(botoes({ acoes: ['informar_folha', 'dar_baixa'], folha: { ...semFolha, liquidaCentavos: 1 } }), ['Dar baixa (principal)', 'Mudar o total da folha']);
  assert.deepEqual(botoes({ acoes: ['informar_folha', 'dar_baixa'], folha: semFolha, situacao: 'atrasada' }), ['Já foi paga: dar baixa (principal)', 'Informar o total da folha']);
  assert.deepEqual(botoes({ acoes: ['desfazer_baixa'], situacao: 'paga' }), ['Desfazer a baixa (perigo)']);
  assert.deepEqual(botoes({ acoes: ['perguntar'], quemFaz: 'janela' }), ['As perguntas para o contador (principal)']);
  // Todas as gavetas gravadas: cada ação da porta vira um botão, e o gerente só pede que o presidente olhe.
  for (const [nome, o] of Object.entries(R).filter(([, x]) => x && Array.isArray(x.acoes) && x.faixa)) assert.equal(a.botoesDaObrigacao(o).length, o.acoes.length, `${nome}: um botão por ação`);
  for (const nome of ['salário · gerente', 'taxa · gerente']) assert.deepEqual(botoes(R[nome]), ['Avisar o presidente (principal)'], `${nome}: ele olha e avisa; quem mexe é o presidente`);

  // ── A guia ──
  assert.equal(a.tomDaGuia({ situacao: 'chegou', confere: 'confere' }), 'ok');
  assert.equal(a.tomDaGuia({ situacao: 'chegou', confere: 'segurada' }), 'aviso');
  assert.equal(a.tomDaGuia({ situacao: 'chegou', confere: 'nunca' }), 'critico');
  assert.equal(a.tomDaGuia({ situacao: 'segurada_nas_contas', confere: 'confere' }), 'critico');
  assert.equal(a.tomDaGuia({ situacao: 'lancada', confere: 'segurada' }), 'info', 'depois de lançada, vale onde ela está');
  assert.equal(a.soPorPix('fgts.2026-11.empresa'), true, 'o FGTS só se paga por Pix (AO-13)');
  assert.equal(a.soPorPix(DAS), false);
  assert.match(a.comoPagarAGuia({ temCodigo: true, temPix: false }, true), /^Só por Pix\. O copia e cola não veio/, 'no FGTS, o código de barras não serve');
  assert.match(a.comoPagarAGuia({ temCodigo: true, temPix: true }, false), /código de barras ou pelo Pix/);
  assert.match(a.comoPagarAGuia({ temCodigo: false, temPix: false }, false), /não veio/);
  const f = { ...a.GUIA_EM_BRANCO, obrigacaoId: DAS, valor: '10' };
  assert.equal(a.faltaNaGuia({ ...f, obrigacaoId: '' }), 'Diga de qual obrigação é a guia.');
  assert.match(a.faltaNaGuia({ ...f, documento: '12.345' }), /CNPJ está incompleto/);
  assert.match(a.faltaNaGuia({ ...f, valor: '' }), /Diga o valor da guia, ou copie/);
  assert.equal(a.faltaNaGuia({ ...f, valor: '', pix: 'x'.repeat(40) }), null, 'com o Pix, o valor vem dele');
  assert.match(a.faltaNaGuia({ ...f, pix: 'curto' }), /curto demais/);
  assert.match(a.faltaNaGuia({ ...f, linha: '1'.repeat(46) }), /Você digitou 46/);
  assert.equal(a.limparPix('00020101\r\n021226\tNOME DE TESTE'), '00020101021226NOME DE TESTE', 'o espaço do nome fica');
  assert.deepEqual(a.corpoDaGuia({ ...f, quemRecebe: '  ' }, null), { obrigacaoId: DAS, valorCentavos: 1000 }, 'só o que foi preenchido');
  assert.equal(a.reaisParaCentavos('0.29'), 29);
  assert.equal(a.reaisParaCentavos('1.15'), 115, 'os centavos sem sobra de conta');
  assert.equal(a.reaisParaCentavos('abc'), 0);
  const antes = { ...a.GUIA_EM_BRANCO, obrigacaoId: 'fgts.2026-11.empresa', valor: '50.00', documento: 'digitado' };
  const relida = a.formularioDaLeitura({ campos: { mes: '2026-11', documento: null, quemRecebe: null, vencimento: null, valorCentavos: null, linhaDigitavel: null, pixCopiaECola: null }, obrigacao: { id: DAS } }, antes);
  assert.deepEqual([relida.obrigacaoId, relida.valor, relida.documento, relida.mes], ['fgts.2026-11.empresa', '50.00', 'digitado', '2026-11'], 'a leitura não apaga o que a pessoa já escolheu ou digitou');
  const meses = a.mesesDaGuia('2026-12-23');
  assert.deepEqual(meses.slice(0, 3).map((m) => m.v), ['2027-01', '2026-12', '2026-11'], 'do mês que vem para trás');
  assert.deepEqual(meses.slice(-3).map((m) => m.rotulo), ['2027 (o ano todo)', '2026 (o ano todo)', '2025 (o ano todo)'], 'e o ano, que é como vêm a taxa e a guia do 13º');
  assert.equal(meses.length, 19);
  assert.equal(a.mesesDaGuia('2026-12-23', '2024-03')[0].rotulo, 'Março de 2024', 'o mês antigo que foi lido entra na lista');
  assert.match(a.frasesDeLancar(null).at(-1), /Lançar não paga/);

  // ── A folha, o contato e as respostas ──
  assert.match(a.faltaNaFolha({ bruta: '', liquida: '' }, false), /o bruto, o que cai na conta das pessoas ou os dois/);
  assert.equal(a.faltaNaFolha({ bruta: '', liquida: '' }, true), 'Diga o total que a loja paga.');
  assert.match(a.faltaNaFolha({ bruta: '10', liquida: '20' }, false), /não pode passar do total bruto/);
  assert.equal(a.faltaNaFolha({ bruta: '20', liquida: '' }, false), null);
  const gravada = { brutaCentavos: 2000, liquidaCentavos: 1000 };
  assert.deepEqual(a.corpoDaFolha({ bruta: '20.00', liquida: '' }, gravada, v), { versao: v, liquidaCentavos: null }, 'o campo esvaziado tira; o que não mudou não vai (V16)');
  const pede = (estado, campos, antesDele = null) => a.contadorPedePin({ ...ajustes.contador, contato: estado, antes: antesDele }, { ...a.formularioDoContador(ajustes.contador), ...campos });
  assert.equal(pede('nao_confirmado', {}), true, 'a primeira confirmação pede o PIN');
  assert.equal(pede('confirmado', { quem: 'Outra pessoa', nome: 'Outro escritório' }), false, 'trocar quem atende não pede');
  assert.equal(pede('confirmado', { whatsapp: '11 90000 0000' }), false, 'o mesmo número escrito de outro jeito');
  assert.equal(pede('confirmado', { whatsapp: '(11) 90000-0001' }), true);
  assert.equal(pede('confirmado', { email: 'outro@escritorio.exemplo' }), true);
  assert.equal(pede('mudou', { whatsapp: '(11) 90000-0002' }, { numero: '(11) 90000-0002', email: null }), false, 'voltar ao que já estava confirmado não pede');
  assert.equal(pede('mudou', {}, { numero: '(11) 90000-0002', email: null }), true, 'aceitar o novo pede');
  assert.deepEqual(a.errosDoContador({ nome: ' ', quem: '', whatsapp: '900', email: 'sem-arroba' }), { nome: 'Diga o nome do escritório.', whatsapp: 'Diga o WhatsApp do contador com o DDD.', email: 'O e-mail do contador está incompleto.' });
  assert.deepEqual(a.errosDoContador(contato), {});
  assert.equal(a.corpoDosAjustes(ajustes, a.valoresDosAjustes(ajustes), ['nome', 'whatsapp']), null, 'só o contato mudou: a porta dos ajustes não é chamada');
  assert.deepEqual(a.corpoDosAjustes(ajustes, { ...a.valoresDosAjustes(ajustes), 'aviso-fgtsInss': '3' }, ['aviso-fgtsInss']), { versao: ajustes.versao, avisos: { fgtsInss: 3 } }, 'a escolha volta a ser o número da porta');
  assert.equal(a.faltaNasRespostas([{ disse: 'outra_data', data: '' }]), 'Diga a data que o contador passou.');
  assert.equal(a.faltaNasRespostas([{ disse: 'confere' }, { disse: 'nao_tem' }]), null);
  assert.equal(a.avisoDoContato('confirmado'), null);
  assert.equal(a.avisoDoContato('mudou').tom, 'critico');
  assert.match(a.avisoDoContato('nao_confirmado').titulo, /Confira o número antes de mandar/);

  // ── Os arquivos das telas ──
  const pasta = join(front, 'components', 'financeiro', 'agenda');
  const telas = [lib, join(front, 'lib', 'api-agenda-obrigacoes.ts'), ...readdirSync(pasta).map((x) => join(pasta, x))];
  const servidor = [
    ...readdirSync(porta).filter((x) => x.endsWith('.ts') && !x.includes('spec')).map((x) => ler(join(porta, x))),
    ...['common/agenda-obrigacoes.ts', 'modules/contas-a-pagar/contas.comum.ts', 'modules/mister/mister-aprovacao.service.ts', 'modules/pacote-contador/pacote-guias.service.ts'].map((x) => ler(join(back, x))),
  ].join('\n');
  // Cada recusa que a tela trata pelo código é uma que o servidor manda.
  const codigos = new Set([...a.PEDE_RELER, ...telas.flatMap((t) => [...ler(t).matchAll(/'([A-Z]{2,}(?:_[A-Z]+)+)'/g)].map((m) => m[1]))]);
  for (const daTela of ['INTERNAL_ERROR', 'AUTH_UNAUTHENTICATED', 'MUITAS_CHAMADAS']) codigos.delete(daTela);
  assert.ok(codigos.size >= 12, 'achei os códigos que a tela trata');
  for (const code of codigos) assert.ok(new RegExp(`['"]${code}['"]|\\b${code}\\b\\s*[:=]`).test(servidor), `o servidor manda ${code}`);
  for (const t of telas) {
    const texto = ler(t);
    const nome = t.slice(front.length + 1);
    // Nenhum botão paga, transfere, manda Pix nem transmite declaração.
    assert.doesNotMatch(texto, /(>|'|"|`)\s*(Pagar|Pague|Transferir|Transmitir|Entregar a declaração|Mandar o Pix|Enviar o Pix)( agora| com o PIN)?\s*(<|'|"|`)/, `${nome}: nenhum botão que paga ou transmite`);
    // V54: o PIN nunca vai em campo de senha nem em `prompt` (o PC da loja é de todos).
    assert.doesNotMatch(texto, /type=["{']+password|window\.prompt/, `${nome}: o PIN fora de campo de senha`);
    // V46: o "hoje" sai do servidor, no dia da loja.
    assert.doesNotMatch(texto, /toISOString\(\)\.slice|new Date\(\)/, `${nome}: o dia da loja`);
    // Nada de traço para dizer "vazio" nem de travessão no que a pessoa lê.
    const lido = texto.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(l)).join('\n');
    assert.doesNotMatch(lido, /—/, `${nome}: sem travessão no texto da tela`);
  }
  // V65: cada caminho de menu escrito nos textos existe com esse nome.
  const menu = ler(join(front, 'components', 'app-shell', 'shell.tsx'));
  const ONDE = {
    'Financeiro › Impostos e obrigações': () => menu.includes("href: '/financeiro', label: 'Contas a pagar'") && ler(join(front, 'app', 'financeiro', 'page.tsx')).includes("label: 'Impostos e obrigações'"),
    'Financeiro › Impostos e obrigações › Ajustes': () => />\s*Ajustes\s*</.test(ler(join(pasta, 'secao-da-agenda.tsx'))),
    'Financeiro › Contas a pagar': () => menu.includes("href: '/financeiro', label: 'Contas a pagar'"),
    'Financeiro › Configuração': () => menu.includes("href: '/fiscal-config', label: 'Configuração'"),
    'Financeiro › Banco e repasses': () => menu.includes("label: 'Banco e repasses'"),
    'Financeiro › Notas fiscais › Por dentro × por fora': () => menu.includes("label: 'Notas fiscais'") && ler(join(front, 'lib', 'conferencia-fiscal.ts')).includes("conta: 'Por dentro × por fora'"),
    'Cadastros › Colaboradores': () => menu.includes("label: 'Cadastros'") && /titulo: 'Colaboradores'/.test(ler(join(front, 'components', 'cadastros', 'build-secoes.ts'))),
    'Mister › Avisos e relatórios': () => menu.includes("label: 'Mister'") && ler(join(front, 'app', 'mister', 'page.tsx')).includes("avisos: 'Avisos e relatórios'"),
  };
  const citados = new Set();
  for (const texto of [...telas.map(ler), servidor])
    for (const linha of texto.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)))
      for (const [achado] of linha.matchAll(/(Financeiro|Cadastros|Pessoas|Mister) › [A-ZÀ-Ú][^."'`<>,;:()&{}$]*/g)) citados.add(achado.trim());
  assert.ok(citados.size >= 5, 'achei os caminhos citados');
  for (const x of citados) {
    const conhecido = Object.keys(ONDE).filter((k) => x === k || x.startsWith(`${k} `)).sort((m, n) => n.length - m.length)[0];
    assert.ok(conhecido, `"${x}" não está nos caminhos que esta conferência conhece`);
    assert.ok(ONDE[conhecido](), `"${conhecido}" existe no menu com esse nome`);
  }

  console.log(`check:agenda-obrigacoes ok (${CASOS.length} chamadas contra ${rotas.length} rotas, ${codigos.size} recusas, ${citados.size} caminhos de menu)`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
