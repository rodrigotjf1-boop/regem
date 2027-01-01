// Confere Mister › Autorizações (`src/lib/autorizacoes.ts`, `api-autorizacoes.ts` e as telas de `src/components/mister/autorizacoes/`; protótipo
// `regem-mister-autorizacoes`, mig 651): as listas da tela contra as da porta (V74), cada resposta gravada do serviço contra o tipo que a tela lê
// (ERR-1919), cada chamada contra a rota e os campos que o serviço aceita (V100, V158), os caminhos de menu (V65), e o que não pode existir: valor em
// reais na resposta do gerente, zero no lugar do que ninguém conta, e a parte nova com a peça desligada.
// Uso: npm run check:autorizacoes
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  arquivosDe, comparador, compararComOsTipos, conferirAsChamadas, conferirAsRecusas, conferirOsCaminhos, conferirOsTextos, front, ler, listaDe, modulos, ordenada, osModulos, respostasGravadas,
  rotasDe, uniaoDe,
} from './porta-da-tela.mjs';

const porta = join(modulos, 'mister', 'autorizacoes');
const { abrir, fim } = osModulos('autorizacoes', 'api-autorizacoes', 'api-lucro', 'gorjeta', 'totais-do-relatorio');

try {
  const lib = join(front, 'lib', 'autorizacoes.ts');
  const cliente = join(front, 'lib', 'api-autorizacoes.ts');
  const c = await abrir('autorizacoes');
  const { apiAutorizacoes: api } = await abrir('api-autorizacoes');
  const R = respostasGravadas('mister-autorizacoes-respostas.json');
  const naPorta = (nome) => join(porta, nome);
  const pasta = join(front, 'components', 'mister', 'autorizacoes');
  const daTela = (nome) => ler(join(pasta, nome));

  // ── V74: as listas da tela são as da porta ──
  assert.deepEqual(ordenada(uniaoDe(lib, 'TipoDeAutorizacao')), ordenada(listaDe(naPorta('catalogo.ts'), 'TIPOS')), 'o que se autoriza');
  assert.deepEqual(ordenada(uniaoDe(lib, 'SituacaoDaAutorizacao')), ordenada(uniaoDe(naPorta('contas.ts'), 'Situacao')), 'as situações');
  assert.deepEqual(ordenada(c.SITUACOES_DA_LISTA.map((s) => s.situacao)), ordenada(uniaoDe(lib, 'SituacaoDaAutorizacao')), 'a tela filtra por todas as situações');
  assert.deepEqual(ordenada(c.SITUACOES_DO_SOZINHO.map((s) => s.tipo)), ordenada(uniaoDe(naPorta('sozinho.ts'), 'TipoDoSozinho')), 'e por todos os tipos do que já sai');
  assert.deepEqual(ordenada(uniaoDe(cliente, 'PorqueNaoEra')), ordenada(listaDe(naPorta('contas.ts'), 'PORQUES')), 'os motivos de "não era para fazer"');
  assert.deepEqual([...c.DIAS_QUE_VALE].map(String), listaDe(naPorta('catalogo.ts'), 'DIAS'), 'por quantos dias vale');
  // Cada ajuste da tela oferece os valores que a porta aceita, e nenhum outro.
  const aceitos = Object.fromEntries([.../const VALORES[^=]*= \{([\s\S]*?)\n\};/.exec(ler(naPorta('ajustes.ts')))[1].matchAll(/(\w+): (?:\[([^\]]*)\]|DIAS)/g)].map(([, k, v]) => [k, v === undefined ? c.DIAS_QUE_VALE.map(String) : v.split(', ').map((x) => x.replace(/'/g, ''))]));
  const ajustes = daTela('ajustes-das-autorizacoes.tsx').replaceAll('\r\n', '\n');
  const oferecidos = (id) => {
    const linha = ajustes.slice(ajustes.indexOf(`id: '${id}'`), ajustes.indexOf('},\n', ajustes.indexOf(`id: '${id}'`)));
    if (/opcoes: OFERECER_VEZES/.test(linha)) return c.OFERECER_VEZES.map(String);
    if (/opcoes: DIAS_QUE_VALE/.test(linha)) return c.DIAS_QUE_VALE.map(String);
    return [...linha.matchAll(/\{ v: '([^']+)'/g)].map(([, v]) => v);
  };
  assert.equal(Object.keys(aceitos).length, 7, 'os sete ajustes da porta');
  for (const [id, valores] of Object.entries(aceitos)) {
    assert.ok(ajustes.includes(`id: '${id}'`), `a tela tem o ajuste ${id}`);
    if (valores.includes('true')) continue;
    assert.deepEqual(ordenada(oferecidos(id)), ordenada(valores), `as opções de ${id}`);
  }

  // ── ERR-1919: cada resposta gravada do serviço cabe inteira no tipo que a tela lê, sem faltar nem sobrar campo ──
  const { conferir, sobraram, quantas } = compararComOsTipos(
    R,
    [
      [/^tela · /, 'TelaDasAutorizacoes'], [/^dar · /, 'TelaDeDar'], [/^gaveta · /, 'AutorizacaoAberta'], [/^frase · /, 'FraseParaAssinar'], [/^sozinho · /, 'TelaDoSozinho'],
      // Estas têm a conferência delas logo abaixo.
      [/^(feito|ajustes) · /, null, () => []],
    ],
    comparador(lib),
  );
  assert.deepEqual(sobraram, [], 'as respostas que ninguém comparou com um tipo');
  for (const nome of ['presidente', 'gerente', 'salvos']) {
    const { deFabrica, ...resto } = R[`ajustes · ${nome}`];
    conferir(`ajustes · ${nome}`, resto, 'AjustesLidos');
    conferir(`ajustes · ${nome}, de fábrica`, deFabrica, 'AjustesDasAutorizacoes');
  }
  const campos = (nome) => ordenada(Object.keys(R[`feito · ${nome}`]));
  for (const [nome, l] of [
    ['assinou', ['id', 'ate', 'texto']], ['mudou o limite', ['id', 'ate', 'texto']], ['renovou', ['id', 'ate', 'texto']], ['parou uma', ['parou', 'texto']], ['parou todas', ['parou', 'texto']],
    ['não era para fazer', ['parou', 'pausou', 'naoPausou', 'texto']], ['não desta vez', ['texto']], ['agora não', ['texto']], ['agora não, ao gerente', ['texto']], ['o gerente pediu', ['texto']],
  ])
    assert.deepEqual(campos(nome), ordenada(l), `feito: ${nome}`);
  for (const [nome, status, code] of [['PIN errado', 403, 'PIN_ERRADO'], ['a frase mudou', 409, 'FRASE_MUDOU'], ['já é outra', 409, 'MUDOU']])
    assert.deepEqual([R[`recusa · ${nome}`].status, R[`recusa · ${nome}`].corpo.code], [status, code], `recusa: ${nome}`);
  // A recusa traz a frase nova inteira: a tela a troca sem pedir outra leitura, e a impressão nova é a que o PIN assina.
  const nova = c.fraseQueMudou(R['recusa · a frase mudou'].corpo.details);
  assert.equal(nova?.marca, R['frase · nova, nas duas'].marca, 'a frase que mudou');
  for (const torta of [null, undefined, {}, { frase: 'x' }, { ...nova, marca: '' }]) assert.equal(c.fraseQueMudou(torta), null, 'fora do formato, a recusa como veio');

  // ── O gerente: a loja dele, sem valor em reais, e nenhuma decisão do presidente ──
  const doGerente = Object.keys(R).filter((nome) => /gerente/.test(nome) && !/^(feito|frase)/.test(nome));
  assert.ok(doGerente.length >= 7, `achei as respostas do gerente (${doGerente.length})`);
  for (const nome of doGerente) assert.doesNotMatch(JSON.stringify(R[nome]), /R\$|"centavos":\d/, `${nome}: sem valor em reais`);
  assert.ok(R['sozinho · presidente'].linhas.some((x) => x.centavos > 0), 'e o presidente vê quanto voltou aos clientes');
  for (const nome of doGerente.filter((x) => x.startsWith('gaveta'))) {
    const { renovar, mudar, voltar, desta } = R[nome].pode;
    assert.deepEqual([renovar, mudar, voltar, desta], [false, false, false, false], `${nome}: quem assina é o presidente`);
  }
  assert.ok(!R['tela · gerente'].pede.some((x) => ['oferta', 'proxima'].includes(x.qual)), 'a oferta e a próxima vez são do presidente');

  // ── O que já sai sozinho: sem registro, o motivo no lugar do número, nunca zero ──
  const linhas = Object.keys(R).filter((x) => x.startsWith('sozinho')).flatMap((x) => R[x].linhas);
  for (const x of linhas) assert.equal(x.conta === 'contado', x.mes !== null && x.hoje !== null, `${x.id}: contado tem número, e o resto não`);
  assert.deepEqual(['nao', 'erro', 'contado'].map((conta) => c.quantoSaiu({ conta }, conta === 'contado' ? 0 : null)), ['Ainda não conto', 'Não consegui contar agora', 'Nenhuma'], 'o que a célula diz');
  assert.equal(c.quantoSaiuHoje({ conta: 'contado', hoje: 3, de: 3 }), '3 de 3', 'com o limite da mesma conta');
  assert.equal(c.quantoSaiuHoje({ conta: 'contado', hoje: 3, de: null }), '3', 'sem ele, só o número');
  assert.deepEqual(
    [{ cheio: { titulo: '', texto: '' }, ligado: false, tipo: 'dinheiro' }, { cheio: null, ligado: false, tipo: 'dinheiro' }, { cheio: null, ligado: true, tipo: 'cliente' }].map((x) => c.seloDoSozinho(x).dito),
    ['No limite', 'Desligado agora', 'Fala com o cliente'], 'o selo de cada linha',
  );

  // ── O que cada formulário manda ──
  const teste = R['dar · presidente'].opcoes.find((o) => o.tipo === 'teste');
  const { todasAsLojas } = R['dar · presidente'];
  assert.deepEqual(c.ondeDaParaDar(teste, todasAsLojas).map((o) => o.lojas.length), [1, 1, 2], 'onde não vale em nenhuma: cada loja, ou todas');
  assert.deepEqual(c.ondeDaParaDar({ ...teste, todas: false, lojas: teste.lojas.slice(0, 1) }, todasAsLojas).map((o) => o.lojas.length), [1], 'onde já vale numa: só a que falta');
  // A frase do boleto de quem já o usava não tem loja: assina-se em todas, com o valor de cada um. A que já vale não se assina de novo.
  const espera = R['tela · o boleto espera'].pede.find((x) => x.tipo === 'boleto');
  const paraDar = R['dar · o boleto espera'];
  const boleto = paraDar.opcoes.find((o) => o.tipo === 'boleto');
  assert.equal(espera.loja, null, 'a frase do boleto é da empresa inteira');
  const doBoletoInteiro = { acao: 'nova', tipo: 'boleto', lojas: paraDar.todasAsLojas.ids, limite: 10, valor: 200_000, dias: 90 };
  assert.deepEqual(c.escolhaDaOferta(espera, boleto, paraDar.todasAsLojas), doBoletoInteiro, 'o que se assina do boleto');
  assert.deepEqual(c.escolhaDaOferta({ tipo: 'teste', loja: teste.lojas[0] }, teste, todasAsLojas), { acao: 'nova', tipo: 'teste', lojas: [teste.lojas[0].id], ...teste.deInicio }, 'e de uma oferta, só na loja dela');
  for (const [o, item] of [[undefined, espera], [{ ...boleto, situacao: 'ja_vale' }, espera], [{ ...teste, lojas: [] }, { tipo: 'teste', loja: teste.lojas[0] }]]) assert.equal(c.escolhaDaOferta(item, o, todasAsLojas), null, 'não dá mais para dar esta');
  assert.equal(R['frase · boleto'].valor, 200_000, 'a frase responde com o valor pedido');
  assert.ok(boleto.valores.includes(boleto.deInicio.valor), 'o valor de início é um dos que a tela oferece');
  for (const o of R['dar · presidente'].opcoes) assert.equal(o.valores.length > 0, 'valor' in o.deInicio, `${o.nome}: quem tem valor começa com um`);
  assert.deepEqual([c.limiteNaFrase('Até 10 por mês', 'De até R$ 500,00 cada'), c.limiteNaFrase('Até 3 por dia', null)], ['Até 10 por mês, de até R$ 500,00 cada', 'Até 3 por dia'], 'o limite no meio da frase');
  assert.deepEqual(c.corpoDosAjustes({ oferecerVezes: '10', contar: 'hora', gerentePara: false, diasNova: '60' }, ['oferecerVezes', 'contar', 'gerentePara']), { oferecerVezes: 10, contar: 'hora', gerentePara: false }, 'só o que mudou');
  assert.deepEqual(c.corpoDosAjustes(c.ajustesNaTela(R['ajustes · presidente'].valores), Object.keys(aceitos)), R['ajustes · presidente'].valores, 'a ida e a volta dos ajustes');
  assert.deepEqual([c.tituloDeAssinar('mudar', 1), c.tituloDeAssinar('mudar', 4), c.tituloDeAssinar('nova', 1)], ['Mudar por quantos dias vale', 'Mudar o limite', 'Assinar a autorização'], 'o título da gaveta');

  // ── V100 e V158: cada chamada do cliente existe na porta e leva só o que o serviço lê, com tudo o que ele exige ──
  const servico = ler(naPorta('autorizacoes.service.ts'));
  const lidos = (metodo) => {
    const corpo = servico.slice(servico.search(new RegExp(`\\n {2}async ${metodo}\\(`)));
    return [...(/lerCorpo\(dto, \[([^\]]*)\]\)/.exec(corpo)?.[1] ?? '').matchAll(/'(\w+)'/g)].map(([, k]) => k);
  };
  const B = '/mister/autorizacoes';
  const daEscolha = {
    nova: { acao: 'nova', tipo: 'teste', lojas: ['l1', 'l2'], limite: 3, dias: 90 }, doBoleto: { acao: 'nova', tipo: 'boleto', lojas: ['l1', 'l2'], limite: 10, valor: 200_000, dias: 90 },
    mudar: { acao: 'mudar', autorizacaoId: 'a1', versao: 1, limite: 2, dias: 30 }, mudarOValor: { acao: 'mudar', autorizacaoId: 'a1', versao: 1, limite: 10, valor: 50_000, dias: 30 },
    renovar: { acao: 'renovar', autorizacaoId: 'a1', versao: 1 }, voltar: { acao: 'voltar', autorizacaoId: 'a1', versao: 1 },
  };
  const todos = (nomes) => Object.fromEntries(nomes.map((k) => [k, true]));
  const assinatura = { id: 'u', marca: 'm', pin: '1' };
  const casos = [
    [() => api.tela(), `GET ${B}`, null, []],
    [() => api.dar(), `GET ${B}/dar`, null, []],
    [() => api.sozinho(), `GET ${B}/sozinho`, null, []],
    [() => api.ajustes(), `GET ${B}/ajustes`, null, []],
    [() => api.uma('a1'), `GET ${B}/:id`, null, []],
    ...Object.values(daEscolha).flatMap((e) => [
      [() => api.frase(e), `GET ${B}/frase`, todos(Object.keys(e)), []],
      [() => api.assinar(e, assinatura), `POST ${B}`, todos([...Object.keys(e), ...Object.keys(assinatura)]), []],
    ]),
    [() => api.salvarAjustes({ contar: 'hora' }), `PATCH ${B}/ajustes`, Object.fromEntries(Object.keys(aceitos).map((k) => [k, false])), ['contar']],
    [() => api.parar('a1', ''), `POST ${B}/:id/parar`, null, []],
    [() => api.parar('a1', ' a bobina acabou '), `POST ${B}/:id/parar`, { motivo: false }, ['motivo']],
    [() => api.pararTodas(''), `POST ${B}/parar-todas`, null, []],
    [() => api.pararTodas('obra'), `POST ${B}/parar-todas`, { motivo: false }, ['motivo']],
    [() => api.naoDestaVez('a1'), `POST ${B}/:id/nao-desta-vez`, null, []],
    [() => api.naoEra('u1', 'outro'), `POST ${B}/usos/:id/nao-era`, { porque: true, pausar: false }, []],
    [() => api.naoEra('u1', 'nao_queria', true), `POST ${B}/usos/:id/nao-era`, { porque: true, pausar: false }, ['pausar']],
    [() => api.pedir({ tipo: 'teste', loja: 'l1', porque: '' }), `POST ${B}/pedir`, { tipo: true, loja: true, porque: false }, []],
    [() => api.pedir({ tipo: 'teste', loja: 'l1', porque: 'x' }), `POST ${B}/pedir`, { tipo: true, loja: true, porque: false }, ['porque']],
    [() => api.agoraNao({ de: 'mister', tipo: 'teste', loja: 'l1', quando: 'nunca' }), `POST ${B}/agora-nao`, { de: true, tipo: true, loja: false, quando: true }, ['loja']],
    // A frase do boleto é da empresa inteira: sem loja, o campo nem vai.
    [() => api.agoraNao({ de: 'mister', tipo: 'boleto', quando: 'depois' }), `POST ${B}/agora-nao`, { de: true, tipo: true, loja: false, quando: true }, []],
  ];
  const rotas = rotasDe(naPorta('autorizacoes.controller.ts'));
  await conferirAsChamadas({ casos, rotas, dtos: {}, cliente: api, nomeDoCliente: 'api' });
  // O serviço recusa o campo a mais: o que ele lê é a mesma lista do que a tela manda.
  assert.deepEqual(ordenada(lidos('assinar')), ordenada(new Set([...Object.values(daEscolha).flatMap(Object.keys), ...Object.keys(assinatura)])), 'os campos da assinatura');
  for (const [metodo, l] of [['parar', ['motivo']], ['pararTodas', ['motivo']], ['naoEra', ['porque', 'pausar']], ['naoDestaVez', []], ['pedir', ['tipo', 'loja', 'porque']], ['agoraNao', ['de', 'tipo', 'loja', 'quando']]])
    assert.deepEqual(ordenada(lidos(metodo)), ordenada(l), `os campos de ${metodo}`);

  // ── Os arquivos das telas ──
  const telas = [lib, cliente, ...readdirSync(pasta).map((x) => join(pasta, x))];
  const doModulo = arquivosDe(porta);
  const recusas = conferirAsRecusas(telas, doModulo.map(ler).join('\n'));
  for (const code of c.PEDE_RELER) assert.ok(new RegExp(`'${code}'`).test(doModulo.map(ler).join('\n')), `o servidor manda ${code}`);
  assert.ok(recusas >= 5, `achei os códigos que a tela trata (${recusas})`);
  conferirOsTextos(telas, (texto, nome) => {
    // Nenhuma tela daqui faz a ação: quem faz é o Mister, pela porta de sempre.
    assert.doesNotMatch(texto, /\/mister\/propostas|\/tarefas|\/pausar/, `${nome}: a tela não faz a ação`);
  });
  const caminhos = conferirOsCaminhos([...telas, ...doModulo]);
  assert.ok(caminhos >= 5, `achei os caminhos citados (${caminhos})`);
  // Cada endereço que o servidor manda abrir é uma página que existe.
  const enderecos = new Set([...JSON.stringify(R).matchAll(/"(?:rota|abrir)":"(\/[^"?]*)/g)].map(([, x]) => x));
  assert.ok(enderecos.size >= 3, `achei os endereços (${enderecos.size})`);
  for (const x of enderecos) assert.ok(existsSync(join(front, 'app', ...x.split('/').filter(Boolean), 'page.tsx')), `a página ${x}`);

  // ── A parte nova só com a peça ligada, e o limite de cancelamentos só quando o servidor o conhece ──
  const pagina = ler(join(front, 'app', 'mister', 'page.tsx'));
  assert.ok(pagina.includes("partesDe(cat).filter((p) => p !== 'autorizacoes' || comAutorizacoes)"), 'sem a chave, a faixa é a de sempre');
  assert.ok(pagina.includes('{comAutorizacoes && <AjustesDasAutorizacoes />}'), 'e os avisos também');
  assert.match(ler(join(modulos, 'modulo', 'modulo.service.ts')), /misterAutorizacoesLigado\(\)\) out\.mister_autorizacoes = true/, 'a chave é a que o servidor manda');
  assert.match(pagina, /m\?\.mister_autorizacoes === true/, 'e a que a tela lê');
  const doAtendimento = ler(join(front, 'components', 'atendimento', 'ajustes-do-atendimento.tsx'));
  assert.match(doAtendimento, /Sem limite, como hoje/, 'o limite de cancelamentos nasce como hoje');

  console.log(`check:autorizacoes ok (${casos.length} chamadas contra ${rotas.length} rotas, ${quantas()} respostas do servidor, ${recusas} recusas, ${caminhos} caminhos de menu)`);
} finally {
  fim();
}
