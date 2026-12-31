// Confere os contratos da loja (`src/lib/contratos-da-loja.ts`, `api-contratos-da-loja.ts` e `src/components/vencimentos/contratos/`; protótipo
// `regem-caixa-e-contratos`, mig 660): cada resposta gravada do serviço de verdade contra o tipo que a tela lê (ERR-1919), as listas e os limites da
// tela contra os da porta (V74), cada chamada do cliente contra a rota e o DTO dela (V100, V158), os corpos que a tela monta contra os que o serviço
// aceitou, as contas da tela contra as do servidor, os códigos de recusa que ela trata, o nome de cada ação na Auditoria e os caminhos de menu dos
// textos (V65). E que nenhum botão da tela contrata, assina, renova ou paga.
// Uso: npm run check:contratos-da-loja
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { comparador, contador, emJs, fonteDe, ler as arvore, listaDe, palavras, semNbsp, tiposDe } from './tipos-dos-dois-lados.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));
const front = join(aqui, '..', 'src');
const modulos = join(aqui, '..', '..', 'backend', 'src', 'modules');
const porta = join(modulos, 'contratos-da-loja');
const lib = join(front, 'lib', 'contratos-da-loja.ts');
const dto = join(porta, 'dto', 'contratos-da-loja.dto.ts');
const tmp = mkdtempSync(join(tmpdir(), 'check-contratos-da-loja-'));

const ler = (arquivo) => readFileSync(arquivo, 'utf8');
const ordenada = (l) => [...l].sort();
const compilar = (arquivo) => emJs(ler(arquivo)).replace(/from '(?:\.\.?\/)+(?:[\w-]+\/)*([\w-]+)'/g, "from './$1.mjs'");
const abrir = (nome) => import(pathToFileURL(join(tmp, `${nome}.mjs`)).href);
const { caso, quantos } = contador();

/** Os campos de cada DTO, com os do que ele estende: `{ campo: obrigatório? }`. */
function campos(classe) {
  const c = arvore(dto).statements.find((n) => ts.isClassDeclaration(n) && n.name?.text === classe);
  assert.ok(c, `${classe} não está na porta`);
  const mae = c.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0].expression.getText();
  return { ...(mae ? campos(mae) : {}), ...Object.fromEntries(c.members.filter(ts.isPropertyDeclaration).map((m) => [m.name.getText(), !m.questionToken])) };
}

try {
  // O `api.ts` de verdade lê o navegador inteiro: aqui basta o que o cliente dos contratos usa dele.
  writeFileSync(
    join(tmp, 'api.mjs'),
    `export class ApiError extends Error { constructor(e) { super(e.message); Object.assign(this, e); } }
export const MSG_MUITAS_CHAMADAS = 'muitas'; export const apiBase = () => ''; export const clearToken = () => {}; export const getJwt = () => null;
export const getUnidadeAtual = () => 'loja-do-topo';`,
  );
  for (const nome of ['anexo-do-servidor', 'gorjeta', 'contratos-da-loja', 'api-contratos-da-loja', 'auditoria-contratos']) writeFileSync(join(tmp, `${nome}.mjs`), compilar(join(front, 'lib', `${nome}.ts`)));
  const c = await abrir('contratos-da-loja');
  const { apiContratos } = await abrir('api-contratos-da-loja');
  const { ACOES_DOS_CONTRATOS } = await abrir('auditoria-contratos');
  const { ApiError } = await abrir('api');
  const R = JSON.parse(ler(join(aqui, '..', 'roteiros', 'contratos-da-loja-respostas.json')));
  const comparar = comparador(lib);
  const daTela = tiposDe(lib);
  const uniao = (nome) => palavras(daTela, daTela.get(nome));
  const pasta = join(front, 'components', 'vencimentos', 'contratos');
  const telas = [lib, join(front, 'lib', 'api-contratos-da-loja.ts'), ...readdirSync(pasta).map((a) => join(pasta, a))];
  const servidor = fonteDe(porta);
  const da = (arquivo, nome) => ordenada(listaDe(join(porta, arquivo), nome));

  await caso('as listas e os limites da tela são os da porta', () => {
    const tipos = da('contratos.regras.ts', 'TIPOS_DE_CONTRATO');
    assert.deepEqual([uniao('TipoDeContrato'), ordenada(c.TIPOS_DE_CONTRATO.map((x) => x.v))], [tipos, tipos], 'os tipos de contrato');
    const ramos = da('contratos.regras.ts', 'RAMOS_DO_SERVICO');
    assert.deepEqual([uniao('RamoDoServico'), ordenada(c.RAMOS_DO_SERVICO.map((x) => x.v))], [ramos, ramos], 'os serviços');
    const garantias = da('data-que-vale.ts', 'GARANTIAS');
    assert.deepEqual([uniao('Garantia'), ordenada(c.GARANTIAS.map((x) => x.v))], [garantias, garantias], 'as garantias');
    assert.deepEqual([...c.PRIMEIROS_AVISOS], listaDe(join(porta, 'contratos.regras.ts'), 'PRIMEIRO_AVISO'), 'o primeiro aviso');
    assert.deepEqual(uniao('Resposta'), da('recados.textos.ts', 'RESPOSTAS'), 'as respostas da proposta');
    assert.deepEqual(uniao('PecaDaPasta'), da('pasta.itens.ts', 'PECAS_DA_PASTA'), 'o que vai na pasta');
    assert.deepEqual(uniao('TomDoContrato'), ordenada(Object.keys(c.TOM_DO_SELO)), 'os tons do selo');
    assert.deepEqual(uniao('TomDoContrato'), ordenada(Object.keys(c.TOM_DA_FAIXA)), 'os tons da faixa');
    assert.deepEqual(uniao('SituacaoDoContrato'), ordenada(R.lista.situacoes.map((s) => s.valor)), 'as situações');
    assert.deepEqual(uniao('AcaoDoContrato'), da('contratos.gavetas.ts', 'ACOES'), 'os botões da gaveta');
    assert.deepEqual(ordenada([...c.RECADOS_DO_CONTRATO, 'compra']), da('recados.textos.ts', 'RECADOS'), 'os recados');

    const letras = Object.fromEntries([...ler(dto).matchAll(/@Length\(1, (\d+), letras\('(\w+)'/g)].map((m) => [m[2], Number(m[1])]));
    for (const [campo, n] of Object.entries(c.LETRAS)) assert.equal(n, letras[campo === 'lugar' ? 'ondeFica' : campo], `as letras de ${campo}`);
    assert.equal(c.MAIOR_VALOR_CENTAVOS, Number(/MAIOR_VALOR = ([\d_]+)/.exec(ler(dto))[1].replace(/_/g, '')), 'o maior valor');
    assert.deepEqual([c.O_MENOR_DIA, c.O_MAIOR_DIA], /v >= '([\d-]+)' && v <= '([\d-]+)'/.exec(ler(dto)).slice(1), 'o menor e o maior dia');
  });

  /** O que a porta respondeu, com o corpo mandado ou sem ele. */
  const respondeu = (nome) => (R[nome] && typeof R[nome] === 'object' && 'resposta' in R[nome] ? R[nome].resposta : R[nome]);

  await caso('cada resposta gravada do serviço cabe inteira no tipo que a tela lê', () => {
    const DO_TIPO = [
      [/^lista( ·|$)/, 'ContratosNaTela'], [/^contrato · /, 'DetalheDoContrato'], [/^opcoes$/, 'OpcoesDosContratos'], [/^recado · (mandar|não sei se foi|chegou)$/, 'RecadoFoi'],
      [/^recado · (?!responderam)/, 'RecadoNaTela'], [/^pasta · mandar$/, 'PastaMandada'], [/^pasta( · sem o envio)?$/, 'PastaNaTela'],
      [/^(guardar · o aluguel|mudar|data · .*|lembrete|certificado|queda.*|papel · .*|encerrar|voltar|boleto · conferir|exclusividade · conta)$/, 'GravadoNoContrato'],
    ];
    const comparadas = Object.keys(R).filter((nome) => {
      const [, tipo] = DO_TIPO.find(([qual]) => qual.test(nome)) ?? [];
      if (tipo) assert.deepEqual(comparar(respondeu(nome), tipo, nome).slice(0, 6), [], `${nome}: a resposta do servidor e o tipo ${tipo}`);
      return !!tipo;
    });
    assert.ok(comparadas.length >= 50, `achei as respostas (${comparadas.length})`);
    for (const x of R.encerrados) assert.deepEqual(comparar(x, 'ContratoNaLista', 'encerrados'), []);
    assert.deepEqual(comparar(R.ajustes, 'AjustesDosContratos', 'ajustes'), []);
    // O comparador reprova o que falta, o que sobra e o que veio de outro jeito.
    const { faixa: _f, ...semFaixa } = R.lista;
    assert.match(comparar(semFaixa, 'ListaDosContratos', 'x')[0], /x\.faixa: a tela lê, e o servidor não manda/);
    assert.match(comparar({ ...R.lista, novo: 1 }, 'ListaDosContratos', 'x')[0], /x\.novo: o servidor manda/);
    assert.deepEqual([c.contratosLigados(R.lista), c.contratosLigados(R['lista · desligada']), c.contratosLigados({}), c.contratosLigados(null), c.contratosLigados([])], [true, false, false, false, false]);
  });

  await caso('o gerente não recebe o que é do presidente', () => {
    const { contratos, tipos, encerrados: _e } = R['lista · gerente'];
    assert.deepEqual(ordenada(new Set(contratos.map((x) => x.tipo))), ['emprestado', 'servico']);
    assert.ok(tipos.every((t) => ['emprestado', 'servico'].includes(t.valor)));
    assert.ok(contratos.length && contratos.every((x) => x.porMes === 'Só o presidente vê'), 'sem valor');
    const g = R['contrato · internet, do gerente'];
    assert.equal(g.preencher, null);
    assert.doesNotMatch(JSON.stringify([R['lista · gerente'], g]), /R\$/, 'nem no texto');
    assert.ok(g.gaveta.acoes.every((a) => ['queda', 'quedas'].includes(a.acao)), g.gaveta.acoes.map((a) => a.acao).join(', '));
  });

  await caso('os números que a pessoa digita', () => {
    assert.deepEqual(['6,26', '6.26', '6,26 %', '3', '-1,5', '0', '100', ''].map(c.centesimosDe), [626, 626, 626, 300, -150, 0, 10_000, null]);
    for (const errado of ['seis', '6,261', '1.234,5', '6,', '--1']) assert.equal(c.centesimosDe(errado), null, `${errado} não é uma porcentagem`);
    assert.deepEqual(['12.34', '0', '', 'x', '-5'].map(c.centavosDe), [1234, null, null, null, null]);
    assert.deepEqual([c.noCampo(1_100_000), c.noCampo(null), c.porcentoNoCampo(300), c.porcentoNoCampo(626), c.porcentoNoCampo(null)], ['11000.00', '', '3', '6,26', '']);
    assert.deepEqual([semNbsp(c.emReais(1_168_860)), semNbsp(c.emReais(-71_140)), c.emPorcento(626)], ['R$ 11.688,60', '-R$ 711,40', '6,26%']);
    assert.deepEqual([c.mesEscrito('2027-01'), c.diaBr('2027-01-29'), c.maisDias('2026-12-31', 1), c.maisDias('2027-03-01', -1)], ['janeiro de 2027', '29/01/2027', '2027-01-01', '2027-02-28']);
  });

  const FORM = { ...c.FORM_VAZIO };
  const de = (nome) => R[nome].corpo;

  await caso('os corpos que a tela monta são os que o serviço aceitou', () => {
    const { id, lojaId, fornecedorId } = de('guardar · o aluguel');
    const doAluguel = c.camposDo('aluguel', null);
    const form = {
      ...FORM, nome: ' Aluguel da Loja Norte ', comQuem: 'Imobiliária Vila Nova', fornecedorId, valor: '11000.00', diaDoMes: '5', comecaEm: '2021-11-01', acabaEm: '2026-10-31', indice: 'IGP-M',
      mesDoReajuste: '1', garantias: ['fianca'], naMatricula: '',
    };
    const aceito = de('guardar · o aluguel');
    const comOAceito = { ...form, mesDoReajuste: String(aceito.mesDoReajuste ?? ''), garantias: aceito.garantias ?? [], semGarantia: !!aceito.garantias && !aceito.garantias.length, naMatricula: aceito.naMatricula === undefined ? '' : aceito.naMatricula ? 'sim' : 'nao' };
    assert.deepEqual(c.faltaNoForm(comOAceito, doAluguel), {});
    assert.deepEqual(c.corpoDeGuardar({ id, tipo: 'aluguel', ramo: null, lojaId }, comOAceito, doAluguel), aceito);
    // O ramo só vai com o serviço, e o que ficou em branco não vai.
    assert.deepEqual(c.corpoDeGuardar({ id, tipo: 'servico', ramo: 'internet', lojaId: null }, { ...FORM, nome: 'Internet' }, c.camposDo('servico', 'internet')), { id, tipo: 'servico', ramo: 'internet', lojaId: null, nome: 'Internet' });
    assert.deepEqual(c.corpoDeGuardar({ id, tipo: 'marca', ramo: 'internet', lojaId: null }, { ...FORM, nome: 'Marca' }, c.camposDo('marca', null)), { id, tipo: 'marca', lojaId: null, nome: 'Marca' });
    // Nenhuma garantia, dito pela pessoa, é diferente de não ter dito.
    assert.deepEqual(c.corpoDeGuardar({ id, tipo: 'aluguel', ramo: null, lojaId }, { ...FORM, nome: 'A', semGarantia: true }, doAluguel).garantias, []);

    // "Mudar os dados": o que não mudou não vai, o esvaziado vai nulo, e o fim nunca vai.
    const antes = c.formDe(R['contrato · freezer'].preencher);
    const doFreezer = c.camposDo('emprestado', null);
    assert.deepEqual(c.corpoDeMudar(1, antes, antes, doFreezer), { versao: 1 });
    const comValor = c.corpoDeMudar(1, antes, { ...antes, onde: '  ', acabaEm: '2030-01-01' }, doFreezer);
    assert.deepEqual(comValor, { versao: 1, onde: null });
    assert.equal(de('mudar').onde, null, 'a porta aceita o campo esvaziado');

    const boleto = de('boleto · conferir');
    const doBoleto = { mes: boleto.mes, base: '11000.00', veio: '12400.00', indice: ' IGP-M ', porcento: '6,26', indiceMes: boleto.indiceMes, fonte: ' Site da FGV ' };
    assert.deepEqual(c.faltaNoBoleto(doBoleto, R.hoje), {});
    assert.deepEqual(c.corpoDoBoleto(boleto.id, boleto.versao, doBoleto), boleto, 'a conta da tela é a do servidor, até o centavo');
    // Um centavo a mais, e o servidor recusou.
    assert.equal(de('recusa · a conta mudou').certoCentavos, boleto.certoCentavos + 1);
    assert.deepEqual(ordenada(Object.keys(c.faltaNoBoleto({ mes: '', base: '', veio: '', indice: '', porcento: '', indiceMes: '', fonte: '' }, R.hoje))), ['base', 'fonte', 'indice', 'indiceMes', 'mes', 'porcento', 'veio']);
    assert.ok(c.faltaNoBoleto({ ...doBoleto, indiceMes: '2027-01' }, R.hoje).indiceMes, 'o índice do próprio mês não serve');
    assert.ok(c.faltaNoBoleto({ ...doBoleto, mes: '2027-06' }, R.hoje).mes, 'um boleto daqui a cinco meses ainda não veio');

    const conta = de('exclusividade · conta');
    const daConta = { ondeFica: conta.ondeFica, vendeFica: '62000.00', ondeSai: conta.ondeSai, vendeSai: '11400.00', sobra: '22', menos: '3' };
    assert.deepEqual(c.faltaNaConta(daConta), {});
    const { versao: _v, ondeFica: _a, ondeSai: _b, ...numeros } = conta;
    assert.deepEqual(c.numerosDaConta(daConta), numeros);
    const { diferencaCentavos } = c.contaDaExclusividade({ ...numeros });
    const naGaveta = JSON.stringify(R['contrato · proposta com a conta'].gaveta);
    assert.ok(semNbsp(naGaveta).includes(semNbsp(c.emReais(Math.abs(diferencaCentavos))).replace(/,00$/, '')), `a diferença de ${semNbsp(c.emReais(diferencaCentavos))} é a que o servidor diz`);

    const q = de('queda');
    assert.deepEqual(c.faltaNaQueda(q, R.hoje), {});
    assert.deepEqual([c.faltaNaQueda({ ...q, dia: '2027-01-30' }, R.hoje).dia, c.faltaNaQueda({ ...q, ate: q.das }, R.hoje).ate], ['Esse dia ainda não chegou.', 'As duas horas são iguais.']);

    const salvos = c.ajustesNaTela(R.ajustes);
    assert.deepEqual(c.corpoDosAjustes({ ...salvos, primeiroAviso: '60' }, ['primeiroAviso'], R.ajustes.versao), de('ajustes · salvar'), 'só o que mudou, com a versão que a pessoa viu');
    assert.deepEqual(c.corpoDosAjustes(salvos, [], 3), { versao: 3 });
  });

  await caso('a lista filtrada e a pasta', () => {
    const { contratos } = R.lista;
    const filtrar = (busca, tipo = '') => c.comOsFiltros(contratos, { busca, tipo }).map((x) => x.nome);
    assert.deepEqual(filtrar(''), contratos.map((x) => x.nome));
    assert.deepEqual(filtrar(' IMOBILIARIA '), ['Aluguel da Loja Norte'], 'sem acento e sem maiúscula');
    assert.deepEqual(filtrar('', 'marca'), contratos.filter((x) => x.tipo === 'marca').map((x) => x.nome));

    const p = R.pasta;
    const marcados = c.marcadosDeInicio(p);
    assert.deepEqual(marcados, p.itens.filter((i) => i.porque === null).map((i) => i.chave));
    assert.ok(marcados.length && marcados.length < p.itens.length, 'o que não dá para mandar vem sem marca');
    const [comTudo, semNada] = [c.escritoDaPasta(p, marcados), c.escritoDaPasta(p, [])];
    assert.ok(comTudo.length > semNada.length && semNada.length > 0, 'o texto muda com o que está marcado');
    assert.ok(R['pasta · sem o envio'].naoManda && !p.naoManda, 'sem o envio ligado, a tela diz por quê');
  });

  await caso('cada chamada do cliente existe na porta e leva só o que o DTO lê, com tudo o que ele exige', async () => {
    const chamadas = [];
    globalThis.fetch = async (url, o = {}) => {
      const corpo = o.body instanceof FormData ? Object.fromEntries(o.body.entries()) : o.body ? JSON.parse(o.body) : undefined;
      chamadas.push({ metodo: o.method ?? 'GET', url: String(url), corpo, loja: o.headers?.['X-Unidade-Id'], sessao: o.credentials });
      return { ok: true, status: 200, headers: new Headers(), json: async () => ({}), blob: async () => new Blob() };
    };
    const controlador = ler(join(porta, 'contratos-da-loja.controller.ts'));
    const BASE = '/contratos-da-loja';
    const rotas = [...controlador.matchAll(/@(Get|Post|Put|Patch|Delete)\((?:'([^']*)')?\)/g)].map(([, m, r]) => `${m.toUpperCase()} ${BASE}${r ? `/${r}` : ''}`);
    const alvo = de('recado · mandar');
    const COMPRAS = ['enviar', 'itens', 'pin', 'tentativa'];
    /** [a chamada, a rota, o DTO, quais campos opcionais vão] */
    const CASOS = [
      [() => apiContratos.listar(), `GET ${BASE}`],
      [() => apiContratos.encerrados(), `GET ${BASE}/encerrados`],
      [() => apiContratos.opcoes(), `GET ${BASE}/opcoes`],
      [() => apiContratos.pin(), `GET ${BASE}/pin`],
      [() => apiContratos.abrir('c1'), `GET ${BASE}/:id`],
      [() => apiContratos.vendasPorAplicativo('c1'), `GET ${BASE}/:id/vendas-por-aplicativo`],
      [() => apiContratos.resposta('c1', 'nao_aceito'), `GET ${BASE}/:id/resposta`, 'RespostaDto'],
      [() => apiContratos.guardar(c.corpoDeGuardar({ id: 'c1', tipo: 'marca', ramo: null, lojaId: null }, { ...FORM, nome: 'Marca' }, c.camposDo('marca', null))), `POST ${BASE}`, 'GuardarDto'],
      [() => apiContratos.mudar('c1', { versao: 1, nome: 'Outro' }), `PUT ${BASE}/:id`, 'MudarDto', ['nome']],
      [() => apiContratos.papel('c1', new File(['x'], 'contrato.pdf'), 'loja-2'), `POST ${BASE}/:id/papel`, 'PapelDto', ['lojaId'], ['arquivo']],
      [() => apiContratos.conferir('c1', 1, '2027-01-29'), `POST ${BASE}/:id/conferir`, 'ConferirDto'],
      [() => apiContratos.data('c1', 1, { qual: 'fim', dia: '2027-01-29' }), `POST ${BASE}/:id/data`, 'DataDto', ['dia']],
      [() => apiContratos.data('c1', 1, { qual: 'mes_reajuste', mes: 3 }), `POST ${BASE}/:id/data`, 'DataDto', ['mes']],
      [() => apiContratos.lembrete('c1', 1, null), `POST ${BASE}/:id/lembrete`, 'LembreteDto'],
      [() => apiContratos.certificado('c1', 1, '2027-08-31'), `POST ${BASE}/:id/certificado`, 'CertificadoDto'],
      [() => apiContratos.reajuste('c1', de('boleto · conferir')), `POST ${BASE}/:id/reajuste`, 'ReajusteDto'],
      [() => apiContratos.desfazerReajuste('c1', 'r1', 1), `POST ${BASE}/:id/reajuste/:reajusteId/desfazer`, 'ComVersao'],
      [() => apiContratos.conta('c1', 1, de('exclusividade · conta')), `POST ${BASE}/:id/exclusividade`, 'ExclusividadeDto'],
      [() => apiContratos.queda('c1', de('queda')), `POST ${BASE}/:id/quedas`, 'QuedaDto'],
      [() => apiContratos.tirarQueda('c1', 'q1'), `POST ${BASE}/:id/quedas/:quedaId/tirar`],
      [() => apiContratos.encerrar('c1', 1), `POST ${BASE}/:id/encerrar`, 'ComVersao'],
      [() => apiContratos.voltar('c1', 1), `POST ${BASE}/:id/voltar`, 'ComVersao'],
      [() => apiContratos.recado('c1', 'boleto'), `POST ${BASE}/:id/recado/:qual`],
      [() => apiContratos.recadoDaCompra('compra-1'), `POST ${BASE}/recados/compra`, 'QualDaCompraDto'],
      [() => apiContratos.mandarRecado(alvo), `POST ${BASE}/recados/mandar`, null, COMPRAS],
      [() => apiContratos.resolverRecado('e1', true), `POST ${BASE}/recados/:envioId/resolver`, null, ['recebeu']],
      [() => apiContratos.responderam('e1', 'Vamos corrigir.'), `POST ${BASE}/recados/:envioId/resposta`, null, ['texto']],
      [() => apiContratos.responderam('e1', ''), `POST ${BASE}/recados/:envioId/resposta`],
      [() => apiContratos.pasta('c1'), `GET ${BASE}/:id/pasta`],
      [() => apiContratos.baixarPasta('c1', ['papel']), `POST ${BASE}/:id/pasta/arquivo`, 'ArquivoDaPastaDto'],
      [() => apiContratos.mandarPasta('c1', de('pasta · mandar')), `POST ${BASE}/:id/pasta/mandar`, 'MandarPastaDto'],
      [() => apiContratos.lembrarPasta('c1', 'p1'), `POST ${BASE}/:id/pasta/:pastaId/lembrar`],
      [() => apiContratos.pararPasta('c1', 'p1'), `POST ${BASE}/:id/pasta/:pastaId/parar`],
      [() => apiContratos.ajustes(), `GET ${BASE}/ajustes`],
      [() => apiContratos.salvarAjustes(c.corpoDosAjustes(c.ajustesNaTela(R.ajustes), ['primeiroAviso', 'conferirReajuste'], 1)), `PUT ${BASE}/ajustes`, 'AjustesDto', ['primeiroAviso', 'conferirReajuste']],
    ];
    for (const [chamar, rota, classe, opcionais = [], doFormulario = []] of CASOS) {
      chamadas.length = 0;
      await chamar();
      assert.equal(chamadas.length, 1, `${rota}: uma chamada`);
      const [{ metodo, url, corpo, loja, sessao }] = chamadas;
      assert.ok(rotas.includes(rota), `${rota} existe na porta`);
      assert.deepEqual([metodo, loja, sessao], [rota.split(' ')[0], 'loja-do-topo', 'include'], `${rota}: o método, a loja e a sessão`);
      const [caminho, consulta] = url.split('?');
      assert.match(caminho, new RegExp(`^${rota.replace(/^\w+ /, '').replace(/:\w+/g, '[^/?]+')}$`), `${rota}: o caminho`);
      const mandados = consulta ? [...new URLSearchParams(consulta).keys()] : Object.keys(corpo ?? {});
      const daPorta = classe ? campos(classe) : {};
      assert.deepEqual(ordenada(mandados), ordenada([...Object.keys(daPorta).filter((k) => daPorta[k]), ...opcionais, ...doFormulario]), `${rota}: os campos que vão e os da porta`);
      if (classe) for (const k of opcionais) assert.equal(daPorta[k], false, `${rota}: ${k} é opcional`);
    }
    // O corpo do envio é o das compras: os mesmos campos que o serviço aceitou.
    assert.deepEqual([ordenada(Object.keys(alvo)), ordenada(Object.keys(alvo.itens[0]))], [COMPRAS, ['canal', 'id', 'para', 'texto', 'versao']]);
    assert.deepEqual(ordenada(new Set(CASOS.map(([, rota]) => rota))), ordenada(rotas), 'as rotas da porta e as desta tabela');
    const conferidas = CASOS.map(([chamar]) => String(chamar)).join('\n');
    assert.deepEqual(Object.keys(apiContratos).filter((f) => !conferidas.includes(`apiContratos.${f}(`)), [], 'as chamadas que ninguém conferiu');
  });

  await caso('o valor não se parte na tela, e o que volta ao servidor fica como a pessoa escreveu', async () => {
    const veio = { nome: 'Multa de R$ 500', preencher: { nome: 'Multa de R$ 500' }, escrito: [{ texto: 'Pago: R$ 11.000,00' }], texto: 'O boleto veio com R$ 11.688,60.' };
    globalThis.fetch = async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => JSON.parse(JSON.stringify(veio)) });
    const colado = (t) => t.replace('R$ ', 'R$\u00a0');
    const aberto = await apiContratos.abrir('c1');
    assert.deepEqual([aberto.nome, aberto.preencher.nome], [colado(veio.nome), veio.preencher.nome]);
    assert.equal((await apiContratos.pasta('c1')).escrito[0].texto, colado(veio.escrito[0].texto));
    assert.equal((await apiContratos.recado('c1', 'boleto')).texto, veio.texto, 'o texto do recado volta ao servidor');
  });

  await caso('nada do que sai daqui contrata, assina, renova ou paga', () => {
    const COMPROMETE = /\b(contratar|assinar|renovar|aceitar|pagar|antecipar|transferir|pix)\b/i;
    for (const nome of Object.keys(apiContratos)) assert.doesNotMatch(nome, /assin|renov|pagar|contratar|aceit|transf/i, `${nome}: só lê, anota ou manda o recado`);
    const botoes = telas.flatMap((t) => [
      ...[...ler(t).matchAll(/([^<>{}=]+)<\/Button>|botao="([^"]+)"/g)].map((m) => (m[1] ?? m[2]).trim()),
      ...[...ler(t).matchAll(/\{[^{}<>]*\? '([^']+)' : '([^']+)'\}\s*<\/Button>/g)].flatMap((m) => [m[1], m[2]]),
    ]).filter(Boolean);
    assert.ok(botoes.length >= 15 && botoes.includes('Mandar'), `achei os botões (${botoes.join(' | ')})`);
    const doServidor = Object.keys(R).filter((k) => k.startsWith('contrato · ')).flatMap((k) => R[k].gaveta.acoes.map((a) => a.nome));
    assert.ok(new Set(doServidor).size >= 12);
    for (const b of [...botoes, ...doServidor]) assert.doesNotMatch(b, COMPROMETE, `o botão "${b}" não compromete a loja`);
  });

  await caso('a falha de dentro não leva o texto dela, e a recusa leva a do servidor', async () => {
    const com = async (status, corpo) => {
      globalThis.fetch = async () => ({ ok: false, status, headers: new Headers(), json: async () => corpo });
      return apiContratos.listar().then(() => assert.fail('devia recusar'), (e) => e);
    };
    const deDentro = await com(500, { statusCode: 500, code: 'INTERNAL_ERROR', message: 'Ocorreu um erro interno.' });
    assert.ok(deDentro instanceof ApiError);
    assert.equal(deDentro.message, '', 'quem diz o que não deu é a tela');
    const { status, ...corpo } = respondeu('recusa · o contrato mudou');
    const mudou = await com(status, corpo);
    assert.deepEqual([mudou.code, mudou.message, mudou.status, mudou.details], ['CONTRATO_MUDOU', corpo.message, 409, corpo.details]);
  });

  await caso('os códigos que a tela trata são os que o servidor manda', () => {
    const PROPRIOS = new Set(['INTERNAL_ERROR', 'AUTH_UNAUTHENTICATED', 'MUITAS_CHAMADAS', 'NETWORK']);
    const tratados = new Set(telas.flatMap((t) => [...ler(t).matchAll(/'([A-Z]{2,}(?:_[A-Z]+)+)'/g)].map((m) => m[1])).filter((x) => !PROPRIOS.has(x)));
    assert.ok(tratados.size >= 15);
    const doServidor = servidor + fonteDe(join(modulos, 'compras-prontas')) + fonteDe(join(modulos, 'pacote-contador'));
    for (const code of tratados) assert.ok(new RegExp(`'${code}'`).test(doServidor), `o servidor manda ${code}`);
    // O contrato, a data ou a pasta que mudou no meio: a tela lê de novo em vez de insistir com a versão velha.
    const mudaram = [...servidor.matchAll(/'([A-Z]+(?:_[A-Z]+)*_MUDOU)'/g)].map((m) => m[1]);
    const FICAM = new Set(['CONTA_MUDOU', 'CONTATO_MUDOU']);
    for (const code of new Set(mudaram)) if (!FICAM.has(code)) assert.ok(c.PEDE_RELER.has(code), `${code} pede para ler de novo`);
    for (const nome of Object.keys(R).filter((k) => k.startsWith('recusa · '))) {
      const { status, message, code } = respondeu(nome);
      assert.ok(status >= 400 && message && code, `${nome}: diz por quê`);
    }
  });

  await caso('cada ação que o servidor grava tem nome na Auditoria', () => {
    const [, comeco] = /SO_O_PRESIDENTE_LE = '(\w+)'/.exec(ler(join(modulos, 'auditoria', 'auditoria.service.ts')));
    const comum = tiposDe(join(porta, 'contratos.comum.ts'), join(porta, 'contratos-gravacao.service.ts'));
    const doContrato = [...palavras(comum, comum.get('AcaoDoContrato')), ...palavras(comum, comum.get('AcaoDoRecado'))];
    assert.ok(doContrato.length >= 20, `achei as ações (${doContrato.join(', ')})`);
    const doRecadoDaCompra = [...ler(join(porta, 'contratos-recados.service.ts')).matchAll(/this\.auditar\(u, \w+, '(\w+)'/g)].map((m) => m[1]);
    assert.match(servidor, /`\$\{SO_O_PRESIDENTE_LE\}caixa_\$\{acao\}`/);
    const esperadas = [
      ...doContrato.flatMap((a) => [`contrato_${a}`, `${comeco}contrato_${a}`]), `${comeco}contrato_ajustes`, `${comeco}contrato_pin_errado`, ...doRecadoDaCompra.map((a) => `${comeco}caixa_${a}`),
    ];
    assert.deepEqual(ordenada(Object.keys(ACOES_DOS_CONTRATOS)), ordenada(new Set(esperadas)), 'as ações e os nomes');
    assert.match(ler(join(modulos, 'mister', 'mister-aprovacao.service.ts')), new RegExp(`'${comeco}contrato_pin_errado'`));
    assert.match(ler(join(front, 'app', 'auditoria', 'page.tsx')), /\.\.\.ACOES_DOS_CONTRATOS/);
    for (const texto of Object.values(ACOES_DOS_CONTRATOS)) assert.doesNotMatch(texto, /R\$/, 'sem valor em reais');
  });

  await caso('os caminhos que os textos dizem existem no menu', () => {
    const menu = ler(join(front, 'components', 'app-shell', 'shell.tsx'));
    const pagina = (...partes) => ler(join(front, ...partes));
    const partes = pagina('components', 'vencimentos', 'vencimentos-em-partes.tsx');
    const ONDE = {
      'Vencimentos › Contratos': () => /label: 'Vencimentos'/.test(menu) && partes.includes("label: 'Contratos'"),
      'Vencimentos › Caixas do governo': () => /label: 'Vencimentos'/.test(menu) && partes.includes("label: 'Caixas do governo'"),
      'Vencimentos › Papéis e prazos': () => /label: 'Vencimentos'/.test(menu) && partes.includes("label: 'Papéis e prazos'"),
      'Financeiro › Contas a pagar': () => /href: '\/financeiro', label: 'Contas a pagar'/.test(menu),
      'Cadastros › Fornecedores': () => pagina('components', 'cadastros', 'build-secoes.ts').includes("titulo: 'Fornecedores'"),
    };
    const semComentario = (texto) => texto.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
    const citados = new Set([...telas.map(ler), servidor].flatMap((t) => [...semComentario(t).matchAll(/(?:Financeiro|Mister|Vencimentos|Cadastros|Pessoas) › [A-ZÀ-Ú][^.:,"'`<{\n]*/g)].map((m) => m[0].trim())));
    assert.ok(citados.size >= 2, `achei os caminhos (${[...citados].join('; ')})`);
    for (const x of citados) {
      const conhecido = Object.keys(ONDE).find((k) => x === k || x.startsWith(`${k} `));
      assert.ok(conhecido, `"${x}" não está nos caminhos que esta conferência conhece`);
      assert.ok(ONDE[conhecido](), `"${conhecido}" existe no menu com esse nome`);
    }
    const { onde } = R['pasta · sem o envio'].naoManda;
    if (onde) assert.ok(pagina('app', ...onde.rota.slice(1).split(/[/?]/)[0].split('/'), 'page.tsx'), `${onde.rota} tem página`);
  });

  await caso('os textos e os campos da tela', () => {
    for (const t of telas) {
      const texto = ler(t).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
      assert.doesNotMatch(texto, /new Date\(\)|Date\.now\(\)/, `${t}: o "hoje" é o do servidor`);
      assert.doesNotMatch(texto, /type=["{']+password|window\.(prompt|confirm|alert)/, `${t}: sem janela do navegador nem campo de senha`);
      assert.doesNotMatch(texto, /—/, `${t}: sem travessão no texto`);
    }
    // Nenhum texto que o servidor manda à tela tem data crua do banco, nome de tabela nem travessão.
    const naTela = [];
    const andar = (v, chave) => {
      if (typeof v === 'string') { if (!/^(id|hoje|dia|mes|para|visto|desde|lojaId|contratoId|papelId|fornecedorId|chave|rascunhoId|tentativa|comecaEm|acabaEm|outroDia|conferidoEm|indiceMes|lembrarEm|em|rota|lembroEm)$/i.test(chave)) naTela.push([chave, v]); }
      else if (Array.isArray(v)) v.forEach((x) => andar(x, chave));
      else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => andar(x, k));
    };
    for (const nome of Object.keys(R)) if (nome !== 'hoje') andar(respondeu(nome), nome);
    assert.ok(naTela.length > 500);
    for (const [chave, v] of naTela) {
      assert.doesNotMatch(v, /—|undefined|\bnull\b|NaN|contrato_loja/, `${chave}: ${v}`);
      assert.doesNotMatch(v, /\b\d{4}-\d{2}-\d{2}\b/, `${chave}: a data sai escrita (${v})`);
      assert.doesNotMatch(v, /\b[Ee]m (Loja|Todas as lojas)\b/, `${chave}: "na Loja" (${v})`);
    }
  });

  console.log(`check:contratos-da-loja ok (${quantos()} casos, ${Object.keys(R).length} respostas do servidor)`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
