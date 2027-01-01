// Confere o cartão "Assistentes de IA" (`src/lib/assistentes-de-ia.ts`, `api-assistentes.ts`, `chegada-do-assistente.ts` e as telas de
// `src/components/integracoes/`; protótipo `regem-ia-do-dono`, mig 655): as listas da tela contra as da porta (V74), o que o servidor diz que a página
// entrega contra o que a página entrega de verdade, cada resposta gravada contra o tipo que a tela lê (ERR-1919), cada chamada contra a rota e os
// campos que o serviço aceita (V158), a tela em que cada item se preenche (V65) e o contador, que manda só o nome do assistente.
// Uso: npm run check:assistentes
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  comparador, compararComOsTipos, conferirAsChamadas, conferirAsRecusas, conferirOsCaminhos, conferirOsTextos, front, ler, listaDe, modulos, moduloDoServidor, ordenada, osModulos, respostasGravadas,
  rotasDe, uniaoDe,
} from './porta-da-tela.mjs';

const porta = join(modulos, 'assistentes-de-ia');
const naPorta = (nome) => join(porta, nome);
const { abrir, fim } = osModulos('assistentes-de-ia', 'api-assistentes', 'api-lucro', 'gorjeta', 'totais-do-relatorio', 'chegada-do-assistente', 'cardapio-para-assistentes');
const doServidor = moduloDoServidor();

try {
  const lib = join(front, 'lib', 'assistentes-de-ia.ts');
  const cliente = join(front, 'lib', 'api-assistentes.ts');
  const chegada = join(front, 'lib', 'chegada-do-assistente.ts');
  const telas = ['assistentes-de-ia.tsx', 'assistentes-gaveta.tsx'].map((x) => join(front, 'components', 'integracoes', x));
  const c = await abrir('assistentes-de-ia');
  const { apiAssistentes: api } = await abrir('api-assistentes');
  const { assistenteDaChegada, ASSISTENTES } = await abrir('chegada-do-assistente');
  const { dadosSchemaOrg, lidoPelosAssistentes } = await abrir('cardapio-para-assistentes');

  // ── V74: as listas da tela são as da porta ──
  assert.deepEqual([...ASSISTENTES], listaDe(naPorta('chegada.regras.ts'), 'ASSISTENTES'), 'os assistentes que se contam');
  assert.deepEqual(ordenada(uniaoDe(lib, 'ItemDaVitrine')), ordenada(listaDe(naPorta('assistentes-de-ia.service.ts'), 'ITENS')), 'os itens do cartão');
  assert.deepEqual(ordenada(c.SITUACOES.map((s) => s.id)), ordenada(uniaoDe(naPorta('vitrine.contas.ts'), 'SituacaoDoFato')), 'as situações');

  // ── De onde a pessoa veio ──
  for (const [busca, veioDe, certo] of [
    ['?utm_source=chatgpt.com', '', 'chatgpt'], ['?utm_source=Muse', '', 'muse'], ['', 'https://claude.ai/chat/x', 'claude'], ['', 'https://www.perplexity.ai/', 'perplexity'],
    ['?utm_source=instagram', 'https://chatgpt.com/', null], ['', 'https://naochatgpt.com/', null], ['', 'https://chatgpt.com.exemplo.com/', null], ['', 'https://www.google.com/', null], ['', '', null],
  ])
    assert.equal(assistenteDaChegada(busca, veioDe), certo, `${busca || veioDe || 'sem origem'}`);
  // O contador manda só o nome do assistente, sem o endereço de onde a pessoa veio, e a porta só lê esse campo.
  const contador = ler(join(front, 'components', 'loja', 'contar-chegada.tsx'));
  assert.match(contador, /body: new URLSearchParams\(\{ assistente \}\)/, 'só o nome do assistente');
  assert.match(contador, /referrerPolicy: 'no-referrer'/, 'sem o endereço da página');
  assert.match(contador, /credentials: 'omit'/, 'sem nada da pessoa');
  assert.match(ler(naPorta('assistentes-de-ia.controller.ts')), /this\.servico\.chegou\(token, dto\?\.assistente\)/, 'e a porta só lê esse campo');
  for (const pagina of [['app', 'c', '[token]', 'layout.tsx'], ['app', 'l', '[codigo]', 'page.tsx']]) assert.match(ler(join(front, ...pagina)), /<ContarChegada token=/, `${pagina.join('/')} conta a chegada`);

  // ── O que o cartão diz que a página entrega é o que ela entrega: os dois lados com a mesma loja ──
  const { fatosDaLoja } = await doServidor.abrir(naPorta('fatos-da-vitrine.ts'), { '../../common/horario-da-data': 'export const diaCurto = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;' });
  const loja = { unidadeId: 'u1', nome: 'Loja Centro', cardapioId: 'k1' };
  const semana = [0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, abre: '18:00', fecha: '23:30', ativo: true }));
  const cheio = {
    loja: { nome: 'Burger da Praça', whatsapp: '+55 (19) 99999-0000', endereco: { rua: 'Rua das Palmeiras', numero: '120', bairro: 'Centro', cidade: 'Cidade Exemplo', estado: 'SP' } },
    horarios: semana, diasEspeciais: { proximos: [{ data: '2026-12-25', nome: 'Natal', funcionamento: 'fechada', conjunto: 'todos' }] },
    categorias: [{ id: 'c1', nome: 'Lanches' }],
    produtos: [{ id: 'p1', nome: 'X-bacon', descricao: 'Pão, carne e bacon', precoVenda: 30, categoriaId: 'c1', alergenos: { gluten: 'nao', lactose: 'sim' } }, { id: 'p2', nome: 'Suco', precoVenda: 9, categoriaId: 'c1', alergenos: null }],
  };
  const lados = (menu) => {
    const fatos = Object.fromEntries(fatosDaLoja(loja, menu, []).fatos.map((f) => [f.item, f]));
    return { fatos, pagina: dadosSchemaOrg(menu, 'abcd1234') ?? {} };
  };
  const { fatos, pagina } = lados(cheio);
  assert.deepEqual([fatos.telefone.regem, pagina.telephone], ['(19) 99999-0000', '+5519999990000'], 'o telefone');
  assert.deepEqual([fatos.endereco.regem, pagina.address.streetAddress], ['Rua das Palmeiras, 120, Centro, Cidade Exemplo', 'Rua das Palmeiras, 120 – Centro'], 'o endereço');
  assert.deepEqual([fatos.horario.regem, pagina.openingHoursSpecification[0].opens], ['Das 18:00 às 23:30', '18:00'], 'o horário');
  assert.deepEqual([fatos.descricao.tem, fatos.descricao.de, fatos.alergenos.tem], [1, 2, 1], 'os pratos');
  // Torto em cada campo: o que a página não entrega, o cartão diz que falta. Nunca o contrário.
  for (const [oQue, item, campo, muda] of [
    ['telefone curto demais', 'telefone', 'telephone', { loja: { ...cheio.loja, whatsapp: '12345' } }],
    ['sem telefone', 'telefone', 'telephone', { loja: { ...cheio.loja, whatsapp: null, contatoLoja: '' } }],
    ['sem horário', 'horario', 'openingHoursSpecification', { horarios: [], diasEspeciais: null }],
    ['horário que não existe', 'horario', 'openingHoursSpecification', { horarios: [{ dia: 1, abre: '25:00', fecha: '26:00', ativo: true }], diasEspeciais: null }],
    ['todo dia desligado', 'horario', 'openingHoursSpecification', { horarios: semana.map((h) => ({ ...h, ativo: false })), diasEspeciais: null }],
  ]) {
    const torto = lados({ ...cheio, ...muda });
    assert.equal(torto.fatos[item].regem, null, `${oQue}: o cartão diz que falta`);
    assert.ok(!torto.pagina[campo] || torto.pagina[campo].length === 0, `${oQue}: a página não entrega`);
  }
  assert.deepEqual([lidoPelosAssistentes({}), lidoPelosAssistentes({ foraDosAssistentes: true })], [true, false], 'a chave da loja');
  assert.match(ler(join(front, 'app', 'c', '[token]', 'layout.tsx')), /lidoPelosAssistentes/, 'e a página obedece');

  // ── ERR-1919: cada resposta gravada cabe inteira no tipo que a tela lê ──
  const R = Object.fromEntries(Object.entries(respostasGravadas('ia-do-dono-respostas.json')).filter(([nome]) => /^(cartão|leem|pedido) · /.test(nome)));
  const { sobraram, quantas } = compararComOsTipos(R, [[/^cartão · /, 'CartaoDosAssistentes'], [/^(leem|pedido) · /, null, () => []]], comparador(lib));
  assert.deepEqual(sobraram, [], 'as respostas que ninguém comparou com um tipo');
  assert.ok(quantas() >= 5, `achei as respostas do cartão (${quantas()})`);
  assert.deepEqual([R['leem · tirou'].leem, R['pedido · repetido'].repetido, R['pedido · resolvido'].situacao], [false, true, 'feito'], 'o que cada decisão responde');
  const [doPresidente, doGerente] = [R['cartão · presidente'], R['cartão · gerente']];
  assert.equal(doGerente.cardapios.length, 1, 'o gerente só vê a loja dele');
  assert.deepEqual([doPresidente.pedidos.length, doGerente.pedidos.length], [1, 0], 'e o pedido chega a quem responde');
  assert.equal(doPresidente.chegou.total, doPresidente.chegou.por.reduce((s, x) => s + x.quantos, 0), 'a soma de quem chegou');

  // ── As frases ──
  assert.equal(c.visitas(1), '1 visita');
  assert.equal(c.quandoOlhar({ dia: '2027-08-31', porFeriado: true }), 'Vale olhar de novo em 31/08, uma semana antes do feriado.');
  assert.equal(c.oQueFalta({ situacao: 'preencher', tem: 36, de: 48 }), '12 de 48 sem informação. O assistente diz que a loja não informou.');
  assert.deepEqual(['cartão · presidente', 'cartão · uma loja fora'].map((x) => c.seloDoCartao(R[x]).texto), ['1 pedido', '1 pedido'], 'o pedido do gerente vem primeiro no selo');
  assert.equal(c.seloDoCartao({ ...doPresidente, cardapios: doPresidente.cardapios.map((k) => ({ ...k, ativo: false })) }).texto, 'sem cardápio no ar');

  // ── V65: cada item abre a tela em que ele se preenche, e ela existe ──
  const lugares = [['horario', 'horarios'], ['feriado', 'horarios'], ['telefone', 'loja'], ['endereco', 'loja'], ['descricao', 'cardapio'], ['alergenos', 'cardapio']].map(([item, muda]) => c.ondeSePreenche({ item, muda }));
  for (const { rota } of lugares) assert.ok(existsSync(join(front, 'app', ...rota.split('?')[0].split('/').filter(Boolean), 'page.tsx')), `a página ${rota}`);
  // E a tela de destino lê o que o endereço manda.
  const produtos = ler(join(front, 'app', 'produtos', 'page.tsx'));
  assert.match(produtos, /get\('falta'\) === 'descricao'/, 'o cardápio abre no que está sem descrição');
  assert.match(ler(join(front, 'components', 'produtos', 'avisos-ao-cliente.tsx')), /URLSearchParams\(window\.location\.search\)\.get\('situacao'\)/, 'e os avisos, no que está sem resposta');

  // ── V158: cada chamada existe na porta e leva só o que o serviço lê ──
  const servico = ler(naPorta('assistentes-de-ia.service.ts'));
  const lidos = (metodo) => [...(/lerCorpo\(dto, \[([^\]]*)\]\)/.exec(servico.slice(servico.search(new RegExp(`\\n {2}async ${metodo}\\(`))))?.[1] ?? '').matchAll(/'(\w+)'/g)].map(([, k]) => k);
  const B = '/assistentes-de-ia';
  const casos = [
    [() => api.cartao().catch(() => null), `GET ${B}`, null, []],
    [() => api.mudar('k1', false), `PATCH ${B}/cardapios/:id`, { leem: true }, []],
    [() => api.pedir('horario'), `POST ${B}/pedidos`, { item: true }, []],
    [() => api.responder('p1', 'feito'), `PATCH ${B}/pedidos/:id`, { situacao: true }, []],
  ];
  const rotas = rotasDe(naPorta('assistentes-de-ia.controller.ts')).filter((r) => !r.includes('/publico/'));
  await conferirAsChamadas({ casos, rotas, dtos: {}, cliente: api, nomeDoCliente: 'api' });
  for (const [metodo, l] of [['mudar', ['leem']], ['pedir', ['item']], ['responder', ['situacao']]]) assert.deepEqual(lidos(metodo), l, `os campos de ${metodo}`);

  const todas = [lib, cliente, chegada, ...telas];
  const doModulo = ['assistentes-de-ia.service.ts', 'fatos-da-vitrine.ts', 'vitrine.contas.ts', 'chegada.regras.ts'].map(naPorta);
  const recusas = conferirAsRecusas(todas, doModulo.map(ler).join('\n'));
  conferirOsTextos(todas);
  const caminhos = conferirOsCaminhos([...todas, ...doModulo]);
  assert.ok(caminhos >= 4, `achei os caminhos citados (${caminhos})`);

  console.log(`check:assistentes ok (${casos.length} chamadas contra ${rotas.length} rotas, ${quantas()} respostas do servidor, ${recusas} recusas, ${caminhos} caminhos de menu)`);
} finally {
  fim();
  doServidor.fim();
}
