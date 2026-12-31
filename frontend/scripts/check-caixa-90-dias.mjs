// Confere o caixa dos próximos dias e o custo do dinheiro (`src/lib/caixa-90-dias.ts`, `api-caixa-90-dias.ts` e `src/components/financeiro/caixa/`;
// protótipo `regem-caixa-e-contratos`, mig 648): cada resposta gravada do serviço de verdade contra o tipo que a tela lê (ERR-1919), as listas e os
// limites da tela contra os da porta (V74), cada chamada do cliente contra a rota e o DTO dela (V100, V158), os corpos que a tela monta contra os
// que o serviço aceitou, os códigos de recusa que ela trata, o nome de cada ação na Auditoria e os caminhos de menu dos textos (V65). E que
// nenhuma chamada nem botão da tela paga, antecipa, contrata ou transfere.
// Uso: npm run check:caixa-90-dias
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { comparador, contador, emJs, fonteDe, funcaoDe, ler as arvore, listaDe, palavras, semNbsp, tiposDe } from './tipos-dos-dois-lados.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));
const front = join(aqui, '..', 'src');
const modulos = join(aqui, '..', '..', 'backend', 'src', 'modules');
const porta = join(modulos, 'caixa-90-dias');
const lib = join(front, 'lib', 'caixa-90-dias.ts');
const dto = join(porta, 'dto', 'caixa-90-dias.dto.ts');
const tmp = mkdtempSync(join(tmpdir(), 'check-caixa-90-dias-'));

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
  // O `api.ts` de verdade lê o navegador inteiro: aqui basta o que o cliente do caixa usa dele.
  writeFileSync(
    join(tmp, 'api.mjs'),
    `export class ApiError extends Error { constructor(e) { super(e.message); Object.assign(this, e); } }
export const MSG_MUITAS_CHAMADAS = 'muitas'; export const apiBase = () => ''; export const clearToken = () => {}; export const getJwt = () => null;
export const getUnidadeAtual = () => 'loja-do-topo';`,
  );
  for (const nome of ['dia-especial', 'gorjeta', 'caixa-90-dias', 'api-caixa-90-dias', 'auditoria-caixa']) writeFileSync(join(tmp, `${nome}.mjs`), compilar(join(front, 'lib', `${nome}.ts`)));
  const c = await abrir('caixa-90-dias');
  const { apiCaixa } = await abrir('api-caixa-90-dias');
  const { ACOES_DO_CAIXA } = await abrir('auditoria-caixa');
  const { ApiError } = await abrir('api');
  const R = JSON.parse(ler(join(aqui, '..', 'roteiros', 'caixa-dos-dias-respostas.json')));
  const comparar = comparador(lib);
  const daTela = tiposDe(lib);
  const pasta = join(front, 'components', 'financeiro', 'caixa');
  const telas = [lib, join(front, 'lib', 'api-caixa-90-dias.ts'), ...readdirSync(pasta).map((a) => join(pasta, a))];
  const servidor = fonteDe(porta);

  await caso('as listas e os limites da tela são os da porta', () => {
    const regras = join(porta, 'caixa.regras.ts');
    const uniao = (nome) => palavras(daTela, daTela.get(nome));
    assert.deepEqual(uniao('ChaveDaSaida'), ordenada(listaDe(join(porta, 'e-se.ts'), 'CHAVES_DO_ESE')), 'as saídas');
    assert.deepEqual(uniao('OQueERetirada'), ordenada(listaDe(join(porta, 'listas-da-conversa.ts'), 'O_QUE_E_A_RETIRADA')), 'o que é a retirada');
    const situacoes = palavras(tiposDe(regras), tiposDe(regras).get('SituacaoDaSemana'));
    assert.deepEqual([uniao('SituacaoDaSemana'), ordenada(Object.keys(c.SITUACAO_DA_SEMANA))], [situacoes, situacoes], 'as situações da semana');
    assert.deepEqual(ordenada([...c.AJUSTES_DO_CAIXA, 'versao']), ordenada(Object.keys(campos('AjustesDoCaixaDto'))), 'os ajustes da porta');
    assert.equal(c.MAIOR_MINIMO, Number(/MAIOR_MINIMO = ([\d_]+)/.exec(ler(regras))[1].replace(/_/g, '')), 'o maior mínimo');
    const maximo = (campo) => Number(new RegExp(`MaxLength\\((\\d+), \\{ message: '${campo}:`).exec(ler(dto))[1]);
    assert.deepEqual([c.LETRAS_DE_QUEM, c.LETRAS_DO_SOCIO], [maximo('deQuem'), maximo('quem')], 'as letras de cada nome');
    for (const lembrete of listaDe(dto, 'LEMBRETES')) assert.ok(R.dinheiro.noNome.some((x) => x.qual === lembrete), `o lembrete ${lembrete} está na tela`);
  });

  await caso('cada resposta gravada do serviço cabe inteira no tipo que a tela lê', () => {
    const DO_TIPO = [[/^caixa( ·|$)/, 'RespostaDoCaixa'], [/^apoio( ·|$)/, 'ApoioDoCaixa'], [/^dinheiro( ·|$)/, 'CustoDoDinheiro'], [/^ajustes( · salvos)?$/, 'AjustesDoCaixa'], [/^previsao( ·|$)/, 'ProvaDoCaixa']];
    const comparadas = Object.keys(R).filter((nome) => {
      const [, tipo] = DO_TIPO.find(([qual]) => qual.test(nome)) ?? [];
      if (tipo) assert.deepEqual(comparar(R[nome], tipo, nome).slice(0, 5), [], `${nome}: a resposta do servidor e o tipo ${tipo}`);
      return !!tipo;
    });
    assert.ok(comparadas.length >= 21, `achei as respostas (${comparadas.length})`);
    // O comparador reprova o que falta, o que sobra e o que veio de outro jeito.
    const { faltam: _f, ...semFaltam } = R.caixa;
    assert.match(comparar(semFaltam, 'Caixa90Dias', 'x')[0], /x\.faltam: a tela lê, e o servidor não manda/);
    assert.match(comparar({ ...R.caixa, novo: 1 }, 'Caixa90Dias', 'x')[0], /x\.novo: o servidor manda/);
    assert.match(comparar({ ...R.caixa, hoje: null }, 'Caixa90Dias', 'x')[0], /x\.hoje: um texto/);
    assert.deepEqual([c.caixaLigado(R.caixa), c.caixaLigado(R['caixa · desligado']), c.caixaLigado({}), c.caixaLigado(null), c.caixaLigado([])], [true, false, false, false, false]);
  });

  await caso('as contas da tela', () => {
    const { semanas } = R.caixa.conta;
    assert.deepEqual([c.prazosDaTela(90), c.prazosDaTela(60), c.prazosDaTela(30)], [[90, 30], [60, 30], [30]]);
    assert.equal(c.semanasAte(semanas, R.hoje, 90).length, semanas.length, 'os 90 dias são a lista inteira');
    const em30 = c.semanasAte(semanas, R.hoje, 30);
    assert.ok(em30.length < semanas.length && em30.at(-1).id <= '2027-02-28' && semanas[em30.length].id > '2027-02-28', 'as que começam em 30 dias');
    // O servidor faz sempre a conta dos 90 dias: com o ajuste em 30, quem corta a lista é a tela.
    const curto = R['caixa · em 30 dias'];
    assert.deepEqual([curto.ajuste.dias, curto.conta.semanas.length, c.semanasAte(curto.conta.semanas, R.hoje, 30).length], [30, semanas.length, em30.length]);
    assert.match(c.textoDaSemana(semanas.find((s) => s.situacao === 'falta')), /Carnaval/);
    const falta = (...oQue) => c.tituloDoQueFalta(oQue.map((o) => ({ oQue: o, texto: '' })));
    assert.deepEqual([falta('folha', 'saldo'), falta('venda', 'folha'), falta('venda')], ['Falta o saldo de hoje', 'Falta a folha', 'Falta a venda']);
    assert.equal(c.linkDoRecado('5511900000000', ' Oi & "tudo bem"? '), 'https://wa.me/5511900000000?text=Oi%20%26%20%22tudo%20bem%22%3F');
    assert.deepEqual([500_000, 1_000_000, 2_000_000].map((v) => semNbsp(c.emMil(v))), ['R$ 5 mil', 'R$ 10 mil', 'R$ 20 mil']);
    const juros = ['1,85', '1.85', '0', '2,3 %', '100', '', '  '].map(c.lerJuroDoMes);
    assert.deepEqual(juros, [1850, 1850, 0, 2300, 100_000, null, null]);
    for (const errado of ['101', 'dois', '1,2,3', '-1', '1,2345']) assert.ok(Number.isNaN(c.lerJuroDoMes(errado)), `${errado} não é um juro`);
  });

  await caso('os corpos que a tela monta são os que o serviço aceitou', () => {
    const de = (nome) => R[nome].corpo;
    const coop = { deQuem: ' Cooperativa Exemplo ', valor: '30000.00', juro: '1,85', vezes: '12', seguro: '780.00', tarifa: '450.00', imposto: '0.00' };
    assert.deepEqual(c.errosDaProposta(coop), {});
    assert.deepEqual(c.corpoDaProposta(de('proposta · pôr').id, coop), de('proposta · pôr'));
    // O imposto que não veio na proposta vai em branco, e não zero: a comparação diz que falta.
    const banco = { deQuem: 'Banco Exemplo', valor: '30000.00', juro: '2,3', vezes: '12', seguro: '0.00', tarifa: '0.00', imposto: '' };
    assert.deepEqual(c.corpoDaProposta(de('proposta · pôr a outra').id, banco), de('proposta · pôr a outra'));
    assert.deepEqual(ordenada(Object.keys(c.errosDaProposta(c.PROPOSTA_VAZIA))), ['deQuem', 'juro', 'valor', 'vezes']);
    assert.deepEqual(['0', '121', '1,5', 'x'].map((vezes) => Object.keys(c.errosDaProposta({ ...coop, vezes }))), Array(4).fill(['vezes']));

    const { socios } = R.apoio;
    const renato = c.corpoDaRetirada({ quem: c.OUTRO_SOCIO, nome: ' Renato ', oQueE: 'adiantamento', versao: 0 });
    assert.deepEqual(renato, de('retirada · dizer'));
    const [presidente] = socios.pessoas;
    assert.deepEqual(c.corpoDaRetirada({ quem: presidente.id, nome: 'não vai', oQueE: 'pro_labore', versao: 0 }), de('retirada · dizer a do presidente'));
    const r = { quemId: null, quem: null };
    assert.deepEqual(
      [c.quemEscolhido({ ...r, quemId: presidente.id }, socios.pessoas), c.quemEscolhido({ ...r, quem: 'Renato' }, socios.pessoas), c.quemEscolhido(r, [presidente]), c.quemEscolhido(r, [presidente, { id: 'outra' }])],
      [presidente.id, c.OUTRO_SOCIO, presidente.id, ''],
      'com um presidente só, ele já vem marcado',
    );

    const salvos = c.valoresDosAjustes(R.ajustes);
    const valores = { ...salvos, dias: '30', minimoCentavos: '5000.00', costume: false };
    const mudaram = Object.keys(valores).filter((k) => valores[k] !== salvos[k]);
    assert.deepEqual(c.corpoDosAjustes(R.ajustes.versao, valores, mudaram), de('ajustes · salvar'), 'só o que mudou, com a versão que a pessoa viu');
    assert.deepEqual(c.corpoDosAjustes(3, salvos, []), { versao: 3 });
    assert.equal(c.valoresDosAjustes(R['ajustes · salvos']).minimoCentavos, '5000.00');
  });

  await caso('cada chamada do cliente existe na porta e leva só o que o DTO lê, com tudo o que ele exige', async () => {
    const chamadas = [];
    globalThis.fetch = async (url, o = {}) => {
      chamadas.push({ metodo: o.method ?? 'GET', url: String(url), corpo: o.body ? JSON.parse(o.body) : undefined, loja: o.headers?.['X-Unidade-Id'], sessao: o.credentials });
      return { ok: true, status: 200, headers: new Headers(), json: async () => ({}) };
    };
    const controlador = ler(join(porta, 'caixa-90-dias.controller.ts'));
    const rotas = [...controlador.matchAll(/@(Get|Post|Put|Patch|Delete)\((?:'([^']*)')?\)/g)].map(([, m, r]) => `${m.toUpperCase()} /caixa-90-dias${r ? `/${r}` : ''}`);
    const { mudanca } = R.caixa.conta.opcoes.find((o) => o.mudanca);
    /** [a chamada, a rota, o DTO, quais campos opcionais vão] */
    const CASOS = [
      [() => apiCaixa.ler(), 'GET /caixa-90-dias'],
      [() => apiCaixa.ler('compra-1'), 'GET /caixa-90-dias', 'VerCaixaDto', ['se']],
      [() => apiCaixa.apoio(), 'GET /caixa-90-dias/apoio'],
      [() => apiCaixa.credito(), 'GET /caixa-90-dias/credito'],
      [() => apiCaixa.previsao(), 'GET /caixa-90-dias/previsao'],
      [() => apiCaixa.ajustes(), 'GET /caixa-90-dias/ajustes'],
      [() => apiCaixa.mudarAjustes(c.corpoDosAjustes(1, c.valoresDosAjustes(R.ajustes), c.AJUSTES_DO_CAIXA)), 'PUT /caixa-90-dias/ajustes', 'AjustesDoCaixaDto', [...c.AJUSTES_DO_CAIXA]],
      [() => apiCaixa.dizerSaldo({ id: 'u1', centavos: -100 }), 'POST /caixa-90-dias/saldo', 'SaldoDto'],
      [() => apiCaixa.mudarData({ id: 'u1', opcao: 'compra-1', chave: mudanca.chave, para: mudanca.para, centavos: mudanca.centavos }), 'POST /caixa-90-dias/mudancas', 'MudancaDto'],
      [() => apiCaixa.desfazerData('m1'), 'POST /caixa-90-dias/mudancas/:id/desfazer'],
      [() => apiCaixa.porProposta(R['proposta · pôr'].corpo), 'POST /caixa-90-dias/propostas', 'PropostaDto'],
      [() => apiCaixa.tirarProposta('p1'), 'POST /caixa-90-dias/propostas/:id/tirar'],
      [() => apiCaixa.dizerRetirada('r1', R['retirada · dizer'].corpo), 'POST /caixa-90-dias/retiradas/:id', 'RetiradaDto', ['quem']],
      [() => apiCaixa.dizerRetirada('r1', R['retirada · dizer a do presidente'].corpo), 'POST /caixa-90-dias/retiradas/:id', 'RetiradaDto', ['quemId']],
      [() => apiCaixa.lembrete('protege'), 'POST /caixa-90-dias/lembretes', 'LembreteDto'],
    ];
    for (const [chamar, rota, classe, opcionais = []] of CASOS) {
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
      assert.deepEqual(ordenada(mandados), ordenada([...Object.keys(daPorta).filter((k) => daPorta[k]), ...opcionais]), `${rota}: os campos que vão e os da porta`);
      for (const k of opcionais) assert.equal(daPorta[k], false, `${rota}: ${k} é opcional`);
    }
    assert.deepEqual(ordenada([...new Set(CASOS.map(([, rota]) => rota))]), ordenada(rotas), 'as rotas da porta e as desta tabela');
    const conferidas = CASOS.map(([chamar]) => String(chamar)).join('\n');
    assert.deepEqual(Object.keys(apiCaixa).filter((f) => !conferidas.includes(`apiCaixa.${f}(`)), [], 'as chamadas que ninguém conferiu');

    // Nada do que sai daqui paga, antecipa, contrata ou transfere: nem o caminho, nem o nome da função.
    const COMPROMETE = /pagar|pagamento|antecip|contrat|transfer|emprest|garantia|\bpix\b/i;
    for (const nome of [...rotas, ...Object.keys(apiCaixa)]) assert.doesNotMatch(nome, COMPROMETE, `${nome}: só lê, anota ou refaz a previsão`);
    // O texto de dentro do botão (também o que muda com o estado), o do diálogo e o das ações da lista.
    const botoes = telas.flatMap((t) => [
      ...[...ler(t).matchAll(/([^<>{}=]+)<\/Button>|botao="([^"]+)"|acoes=\{\(\w+\) => \[\{ rotulo: '([^']+)'/g)].map((m) => (m[1] ?? m[2] ?? m[3]).trim()),
      ...[...ler(t).matchAll(/\{[^{}<>]*\? '([^']+)' : '([^']+)'\}\s*<\/Button>/g)].flatMap((m) => [m[1], m[2]]),
    ]).filter(Boolean);
    assert.ok(botoes.length >= 30 && ['Mudar a data', 'Pôr outra proposta', 'Já liguei', 'Tirar'].every((b) => botoes.includes(b)), `achei os botões (${botoes.join(', ')})`);
    for (const b of botoes) assert.doesNotMatch(b, COMPROMETE, `o botão "${b}" não compromete dinheiro`);
  });

  await caso('a falha de dentro não leva o texto dela, e a recusa leva a do servidor', async () => {
    const com = async (status, corpo) => {
      globalThis.fetch = async () => ({ ok: false, status, headers: new Headers(), json: async () => corpo });
      return apiCaixa.ler().then(() => assert.fail('devia recusar'), (e) => e);
    };
    const deDentro = await com(500, { statusCode: 500, code: 'INTERNAL_ERROR', message: 'Ocorreu um erro interno.' });
    assert.ok(deDentro instanceof ApiError);
    assert.equal(deDentro.message, '', 'quem diz o que não deu é o quadro');
    const { status, ...corpo } = R['recusa · só o presidente'];
    const doGerente = await com(status, corpo);
    assert.deepEqual([doGerente.code, doGerente.message, doGerente.status], ['SO_PRESIDENTE', corpo.message, 403]);
  });

  await caso('os códigos que a tela trata são os que o servidor manda, e nenhum fica de fora', () => {
    const PROPRIOS = new Set(['INTERNAL_ERROR', 'AUTH_UNAUTHENTICATED', 'MUITAS_CHAMADAS', 'NETWORK']);
    const tratados = new Set(telas.flatMap((t) => [...ler(t).matchAll(/'([A-Z]{2,}(?:_[A-Z]+)+)'/g)].map((m) => m[1])).filter((x) => !PROPRIOS.has(x)));
    const doServidor = servidor + ler(join(modulos, 'contas-a-pagar', 'contas.comum.ts'));
    for (const code of tratados) assert.ok(new RegExp(`'${code}'`).test(doServidor), `o servidor manda ${code}`);
    // Os que ela não trata pelo nome ficam no diálogo, com a frase do servidor: o corpo errado e a proposta a mais.
    const mandados = new Set([...servidor.matchAll(/, '([A-Z]+(?:_[A-Z]+)+)'\)/g)].map((m) => m[1]));
    assert.deepEqual(ordenada([...mandados].filter((x) => !tratados.has(x))), ['CORPO_INVALIDO', 'PROPOSTAS_DEMAIS'], 'os que ficam no diálogo');
    for (const nome of Object.keys(R).filter((k) => k.startsWith('recusa · '))) {
      const { status, message, code } = R[nome].resposta ?? R[nome];
      assert.ok(status >= 400 && message && code, `${nome}: diz por quê`);
    }
  });

  await caso('cada ação que o servidor grava tem nome na Auditoria, só para o presidente', () => {
    const gravacao = ler(join(porta, 'caixa-gravacao.service.ts'));
    const [, comeco] = /SO_O_PRESIDENTE_LE = '(\w+)'/.exec(ler(join(modulos, 'auditoria', 'auditoria.service.ts')));
    assert.match(gravacao, /acao: `\$\{SO_O_PRESIDENTE_LE\}caixa_\$\{acao\}`/, 'o começo que só o presidente lê');
    const acoes = [...gravacao.matchAll(/this\.auditar\(quem, ([^;]+?)\)\);/g)].flatMap((m) => [...m[1].split(/, \{/)[0].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]).filter((x) => x !== 'registrato'));
    const porParametro = [...gravacao.matchAll(/acao: '([a-z_]+)'/g)].map((m) => m[1]);
    assert.deepEqual(ordenada(Object.keys(ACOES_DO_CAIXA)), ordenada(new Set([...acoes, ...porParametro].map((a) => `${comeco}caixa_${a}`))), 'as ações e os nomes');
    assert.match(ler(join(front, 'app', 'auditoria', 'page.tsx')), /\.\.\.ACOES_DO_CAIXA/);
    for (const texto of Object.values(ACOES_DO_CAIXA)) assert.doesNotMatch(texto, /R\$/, 'sem valor em reais');
  });

  await caso('os caminhos que os textos dizem existem no menu', () => {
    const menu = ler(join(front, 'components', 'app-shell', 'shell.tsx'));
    const pagina = (...partes) => ler(join(front, ...partes));
    const ONDE = {
      'Mister › Avisos e relatórios': () => /label: 'Mister'/.test(menu) && pagina('app', 'mister', 'page.tsx').includes('Avisos e relatórios'),
      'Vencimentos › Caixas do governo': () => /label: 'Vencimentos'/.test(menu) && pagina('components', 'vencimentos', 'vencimentos-em-partes.tsx').includes("label: 'Caixas do governo'"),
      'Vencimentos › Contratos': () => /label: 'Vencimentos'/.test(menu) && pagina('components', 'vencimentos', 'vencimentos-em-partes.tsx').includes("label: 'Contratos'"),
      'Financeiro › Contas a pagar': () => /href: '\/financeiro', label: 'Contas a pagar'/.test(menu),
      'Cadastros › Fornecedores': () => pagina('components', 'cadastros', 'build-secoes.ts').includes("titulo: 'Fornecedores'"),
      'Formas de pagamento › Taxas do mês': () => /label: 'Formas de pagamento'/.test(menu) && pagina('components', 'conciliacao', 'abas-das-formas.tsx').includes("label: 'Taxas do mês'"),
    };
    const semComentario = (texto) => texto.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const citados = new Set([...telas.map(ler), servidor].flatMap((t) => [...semComentario(t).matchAll(/(?:Financeiro|Mister|Vencimentos|Cadastros|Formas de pagamento) › [A-ZÀ-Ú][^.:,"'`<{\n]*/g)].map((m) => m[0].trim())));
    assert.ok(citados.size >= 4, `achei os caminhos (${[...citados].join('; ')})`);
    for (const x of citados) {
      const conhecido = Object.keys(ONDE).find((k) => x === k || x.startsWith(`${k} `));
      assert.ok(conhecido, `"${x}" não está nos caminhos que esta conferência conhece`);
      assert.ok(ONDE[conhecido](), `"${conhecido}" existe no menu com esse nome`);
    }
    // Os botões que levam a outra tela: cada endereço que o servidor manda tem página.
    const rotas = new Set([...servidor.matchAll(/rota: '\/([^'?]+)/g)].map((m) => m[1]));
    assert.ok(rotas.size >= 3);
    for (const rota of rotas) assert.ok(pagina('app', ...rota.split('/'), 'page.tsx'), `${rota} tem página`);
  });

  await caso('os textos e os campos da tela', () => {
    for (const t of telas) {
      const texto = ler(t).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
      assert.doesNotMatch(texto, /toISOString\(\)|new Date\(\)|Date\.now\(\)/, `${t}: o "hoje" é o do servidor`);
      assert.doesNotMatch(texto, /type=["{']+password|window\.(prompt|confirm|alert)/, `${t}: sem janela do navegador nem campo de senha`);
      assert.doesNotMatch(texto, /—/, `${t}: sem travessão no texto`);
    }
    // O valor em reais nunca parte entre o sinal e o número (ERR-2029).
    assert.match(funcaoDe(join(pasta, 'pecas.tsx'), 'Reais'), /whitespace-nowrap/);
  });

  console.log(`check:caixa-90-dias ok (${quantos()} casos, ${Object.keys(R).length} respostas do servidor)`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
