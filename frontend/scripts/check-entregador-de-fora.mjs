// Confere o entregador de fora (`src/lib/entregador-de-fora.ts`, `api-entregador-de-fora.ts` e as telas de `src/components/entregador-de-fora/`;
// protótipo `regem-entregador-de-fora`, mig 656): as listas da tela contra as da porta (V74), cada resposta gravada do serviço contra o tipo que a
// tela lê (ERR-1919), cada chamada contra a rota e o DTO dela (V100, V158), as frases com os números do servidor, e o que não pode existir: dado do
// cliente numa resposta, valor para quem não vê valores, botão de chamar fora do que o servidor ofereceu, e parte nova à vista sem a chave.
// Uso: npm run check:entregador-de-fora
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  arquivosDe, comparador, compararComOsTipos, conferirAsChamadas, conferirAsRecusas, conferirOsTextos, dtosDe, front, ler, listaDe, modulos, ordenada, osModulos, respostasGravadas, rotasDe,
  semNbsp, temNoMenu, uniaoDe,
} from './porta-da-tela.mjs';

const porta = join(modulos, 'entregador-de-fora');
const { abrir, fim } = osModulos('entregador-de-fora', 'api-entregador-de-fora', 'api-lucro', 'conciliacao', 'gorjeta', 'totais-do-relatorio', 'rastreio-do-cliente');

try {
  const lib = join(front, 'lib', 'entregador-de-fora.ts');
  const q = await abrir('entregador-de-fora');
  const { apiDeFora, lerDeForaDisponivel } = await abrir('api-entregador-de-fora');
  const { mapaDoServico, textoDoDeFora } = await abrir('rastreio-do-cliente');
  const R = respostasGravadas('entregador-de-fora-respostas.json');
  const servico = (nome) => join(porta, nome);
  const dto = servico(join('dto', 'entregador-de-fora.dto.ts'));

  // ── V74: as listas e os números da tela são os da porta ──
  for (const nome of ['PORQUES', 'DIAS_DAS_CORRIDAS', 'SEMANAS_DA_CONTA', 'ESPERAS', 'TETOS_DO_PEDIDO', 'TETOS_DO_DIA']) assert.deepEqual(q[nome].map(String), listaDe(dto, nome), nome);
  assert.deepEqual(q.SITUACOES_DA_CORRIDA, listaDe(servico('corrida.ts'), 'SITUACOES_DA_CORRIDA'), 'as situações da corrida');
  assert.deepEqual(ordenada(q.SITUACOES_DO_PEDIDO), ordenada([...uniaoDe(servico('contas.ts'), 'Situacao'), 'chamada']), 'as situações do pedido');
  assert.deepEqual(ordenada(Object.keys(q.DO_PEDIDO)), ordenada(q.SITUACOES_DO_PEDIDO), 'cada situação do pedido tem o nome dela');
  assert.deepEqual(ordenada(Object.keys(q.DA_CORRIDA)), ordenada(q.SITUACOES_DA_CORRIDA), 'e cada uma da corrida também');
  assert.equal(String(q.SEMANAS_QUE_BASTAM), /export const SEMANAS_QUE_BASTAM = (\d+);/.exec(ler(servico('contas.ts')))?.[1], 'com quantas semanas se compara');
  assert.deepEqual(R['ajustes · presidente'].deFabrica, { esperaMin: 0, oferecerPix: true, tetoPedido: 1500, tetoDia: 6000 }, 'os tetos de fábrica (EF-3)');
  for (const [lista, campo] of [[q.ESPERAS, 'esperaMin'], [q.TETOS_DO_PEDIDO, 'tetoPedido'], [q.TETOS_DO_DIA, 'tetoDia']]) assert.ok(lista.includes(R['ajustes · presidente'].deFabrica[campo]), `o de fábrica está na lista: ${campo}`);

  assert.deepEqual(['MOTORCYCLE', 'OUTRO_QUALQUER', null].map((veiculo) => q.quemTraz({ entregador: 'Jorge', veiculo })), ['Jorge, moto', 'Jorge', 'Jorge'], 'o veículo com o nome que a loja usa, nunca o código do serviço');

  // ── ERR-1919: cada resposta gravada do serviço cabe inteira no tipo que a tela lê, sem faltar nem sobrar campo ──
  const comparar = comparador(lib);
  const { conferir, sobraram, quantas } = compararComOsTipos(
    R,
    [
      [/^lista · /, 'QuemLeva'],
      [/^precos · /, 'QuemLeva', (v) => [['a lista', v.lista]]],
      [/^chamar · /, 'Chamada'],
      [/^esperar · /, 'Espera'],
      [/^pix · /, 'OfertaDoPix'],
      [/^corridas · /, 'AsCorridas'],
      [/^motivos · /, 'Motivos'],
      [/^(cancelar|conferir) · /, 'Corrida', (v) => [['a corrida', v.corrida]]],
      [/^quanto · /, 'QuantoCusta'],
      [/^ajustes · salvos$/, 'ValoresDosAjustes', (v) => [['os valores', v.valores]]],
      [/^ajustes · /, 'AjustesLidos'],
      [/^servico · /, 'ServicoNosAjustes', (v) => [['o serviço', v.servico]]],
      // Estas têm a conferência delas mais abaixo.
      [/^(ligado( · gerente)?|desligado|frase|(pedir|recado|cep|falha|pagina) · .*)$/, null, () => []],
    ],
    comparar,
  );
  assert.deepEqual(sobraram, [], 'as respostas que ninguém comparou com um tipo');
  conferir('pagina · com o de fora', R['pagina · com o de fora'], 'DeForaNoRastreio', comparador(join(front, 'lib', 'rastreio-do-cliente.ts')));
  assert.deepEqual([R.ligado, R['ligado · gerente'], R.desligado], [{ ligado: true, podeChamar: true }, { ligado: true, podeChamar: false }, { ligado: false, podeChamar: false }], 'a chave, e quem chama (EF-1)');
  for (const nome of ['pedir · feito', 'recado · fechado', 'cep · guardado']) assert.deepEqual(R[nome], { ok: true, jaFoi: false }, nome);
  assert.deepEqual(Object.keys(R.frase), ['tipo', 'frase'], 'a frase do PIN');
  for (const nome of ['precos · todos', 'precos · de um só']) assert.equal(typeof R[nome].perguntou, 'number', nome);
  for (const [nome, status, code] of [
    ['PIN errado', 403, 'PIN_ERRADO'], ['já chamaram', 409, 'JA_TEM_CORRIDA'], ['já saiu', 409, 'PEDIDO_SAIU'], ['o preço mudou', 409, 'PRECO_MUDOU'], ['o teto do dia', 409, 'TETO_DO_DIA'],
    ['já está com o pedido', 409, 'JA_ESTA_COM_O_PEDIDO'], ['nada a conferir', 409, 'NADA_A_CONFERIR'],
  ])
    assert.deepEqual([R[`recusa · ${nome}`].status, R[`recusa · ${nome}`].corpo.code], [status, code], `recusa: ${nome}`);
  // O preço novo vem na recusa, e é a única que não fecha o diálogo nem relê: a pessoa aprova de novo ali.
  assert.deepEqual(q.precoDaRecusa(R['recusa · o preço mudou'].corpo.details), R['recusa · o preço mudou'].corpo.details, 'o preço novo');
  for (const x of [undefined, null, {}, { precoId: 'x', centavos: 10.5, chega: 'y' }, { centavos: 10, chega: 'y' }]) assert.equal(q.precoDaRecusa(x), null, 'sem o preço inteiro, não há o que aprovar');
  for (const c of ['PRECO_MUDOU', 'PIN_ERRADO', 'TETO_DO_DIA', 'ACIMA_DO_TETO', 'MOTIVO_INVALIDO']) assert.ok(!q.PEDE_RELER.has(c), `${c} se resolve no próprio diálogo`);
  for (const c of ['JA_TEM_CORRIDA', 'PEDIDO_SAIU', 'JA_ESTA_COM_O_PEDIDO', 'NADA_A_CONFERIR']) assert.ok(q.PEDE_RELER.has(c), `${c} diz que a tela está velha`);

  // ── O que nenhuma resposta traz: quem é o cliente (EF-8); e o que só vai a quem vê valores ──
  const folhas = (v, onde = '') => (v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => folhas(x, Array.isArray(v) ? onde : `${onde}.${k}`)) : [[onde, v]]);
  for (const [onde] of folhas(R)) assert.doesNotMatch(onde, /(?<!no)cliente|telefone|celular|cpf|e-?mail|endereco|\.cep$|latitude|longitude|merchant|externo|token|\.pin$/i, `nenhuma resposta traz ${onde}`);
  // O que se recebe na porta fica: é o total do pedido, que o Painel já mostra a quem despacha.
  for (const nome of Object.keys(R).filter((n) => n.endsWith(' · sem valores')))
    for (const [onde, v] of folhas(R[nome])) assert.ok(!/centavos|taxa|gasto|resta|teto/i.test(onde) || onde.endsWith('.receber.centavos') || v === null, `${nome}: ${onde} vem vazio, e veio ${v}`);
  for (const nome of ['lista · gerente', 'quanto · gerente', 'ajustes · gerente']) assert.deepEqual(R[nome].lojas.map((l) => l.nome), ['Loja Norte'], `${nome}: só a loja dele`);

  // ── A noite do desenho: o que pede uma pessoa, e quem leva cada pedido ──
  const fala = (x) => JSON.parse(semNbsp(JSON.stringify(x)));
  const pede = (nome) => fala(q.oQuePedeVoce(R[nome]).map((x) => [x.titulo, x.texto, x.acoes]));
  const dePedido = (nome, numero) => R[nome].pedidos.find((p) => p.numero === String(numero));
  const topo = (nome, numero) => fala(Object.values(q.topoDoPedido(dePedido(nome, numero), R[nome])));
  const podem = (nome, numero) => fala(q.quemPodeLevar(dePedido(nome, numero), R[nome]).map((x) => [x.nome, x.texto, x.centavos, x.selo?.nome ?? null]));
  const p = 'lista · presidente';
  assert.deepEqual(pede(p), [
    ['O pedido 318, Loja Centro', 'Pronto há 7 minutos. iFood leva por R$ 11,00 e entrega às 20:29.', ['chamar']],
    ['O pedido 209, Loja Norte', 'Pronto há 1 minuto. iFood leva por R$ 8,90 e entrega às 20:28.', ['chamar']],
    ['O pedido 321, Loja Centro', 'Pronto há 4 minutos. iFood leva por R$ 11,50 e entrega às 20:31.', ['chamar']],
    ['O pedido 322, Loja Centro', 'Vai a 8,4 km. O mais barato sai por R$ 18,90, acima do teto. Rita entrega 2 minutos depois do prometido.', ['esperar']],
  ], 'o que pede o presidente');
  assert.deepEqual(pede('lista · gerente'), [['O pedido 209', 'Pronto há 1 minuto. iFood leva por R$ 8,90 e entrega às 20:28.', ['pedir']]], 'o gerente pede, não chama');
  assert.deepEqual(pede('lista · sem valores').map(([, t]) => t), [
    'Pronto há 7 minutos. iFood leva e entrega às 20:29.', 'Pronto há 4 minutos. iFood leva e entrega às 20:31.', 'Vai a 8,4 km. O mais barato passa do teto. Rita entrega 2 minutos depois do prometido.',
  ], 'sem os valores, a frase fica inteira');
  assert.deepEqual(pede('lista · o gerente já pediu'), [], 'já está com o presidente');
  assert.deepEqual(pede('lista · com o pedido do gerente')[1], ['O pedido 209, Loja Norte', 'Marcos pediu às 20:14. iFood leva por R$ 8,90 e entrega às 20:28.', ['chamar', 'agora_nao']], 'e o presidente vê quem pediu');
  assert.deepEqual(pede('lista · o iFood não aceitou')[0][1], 'O iFood não aceitou a última corrida. Pronto há 23 minutos. iFood leva por R$ 11,80 e entrega às 20:45.', 'a recusa do iFood');
  assert.deepEqual(pede('lista · sem resposta'), [['O pedido 501, Loja Centro', 'Não sei se o iFood recebeu a corrida: a resposta se perdeu. Não chamo outra sozinho.', ['abrir']]], 'a resposta que se perdeu nunca oferece chamar');
  assert.deepEqual(pede('lista · o que falta').map(([t, x]) => [t.slice(9, 12), x]), [
    ['612', 'Pronto há 7 minutos. Para um de fora levar, falta o CEP.'], ['615', 'Pronto há 7 minutos. É longe demais para o iFood: ele leva até 10 km.'],
    ['614', 'Vai a 9 km. O mais barato sai por R$ 19,90, acima do teto.'], ['613', 'Vai a 2,3 km. O de fora entrega 5 minutos depois do prometido.'],
  ], 'o que falta, e o que ninguém leva');
  for (const nome of ['lista · vazia', 'lista · nenhum serviço', 'lista · ainda espera']) assert.deepEqual(pede(nome), [], nome);

  assert.deepEqual(R[p].pedidos.map((x) => fala([x.numero, q.DO_PEDIDO[x.situacao].nome, q.ondeVai(x, R[p].lojas), q.haQuantoPronto(x, R[p].agora), q.quemLeva(x, R[p])])), [
    ['318', 'Chamar de fora', 'Jardim Velho, 2,1 km, Loja Centro', 'Pronto há 7 minutos', 'iFood, entrega às 20:29'],
    ['209', 'Chamar de fora', 'Vila Nova, 1,2 km, Loja Norte', 'Pronto há 1 minuto', 'iFood, entrega às 20:28'],
    ['321', 'Chamar de fora', 'Jardim Velho, 2,6 km, Loja Centro', 'Pronto há 4 minutos', 'iFood, entrega às 20:31'],
    ['322', 'Passa do teto', 'Morro Alto, 8,4 km, Loja Centro', 'Pronto há 2 minutos', 'Esperar Rita'],
    ['207', 'Os da casa', 'Porto, 3,2 km, Loja Norte', 'Pronto há 8 minutos', 'Léo, às 20:19'],
    ['316', 'Os da casa', 'Centro, 1,8 km, Loja Centro', 'Pronto há 9 minutos', 'Carlos, às 20:28'],
  ], 'a lista do desenho');
  for (const [nome, numero, titulo, texto] of [
    [p, 318, 'Ninguém da casa chega a tempo', 'Pronto há 7 minutos, prometido às 20:45.'],
    [p, 322, 'Passa do teto', 'O mais barato é R$ 18,90, e o teto é R$ 15,00.'],
    [p, 207, 'Os da casa dão conta', 'Léo entrega às 20:31, e o prometido é 20:38.'],
    ['lista · sem valores', 322, 'Passa do teto', 'O de fora custa mais que o teto por pedido.'],
    ['lista · esperando a Rita', 322, 'Esperando Rita', 'Helena resolveu às 20:14. A entrega é às 21:07.'],
    ['lista · chamado', 318, 'Procurando entregador', 'O iFood prevê a entrega às 20:29.'],
    ['lista · sem resposta', 501, 'Não sei se foi', 'A resposta do iFood se perdeu. Não chamo outra sozinho.'],
    ['lista · o que falta', 601, 'Não sei quem chega a tempo', 'Não sei a que horas Ana volta. Se quiser, eu peço o preço de um de fora.'],
    ['lista · o que falta', 602, 'Não achei o endereço no mapa', 'Sem ele, não sei quem chega a tempo.'],
    ['lista · o que falta', 611, 'Só vai com os da casa', 'Não sei a que horas os da casa voltam.'],
    ['lista · o que falta', 613, 'Ninguém chega a tempo', 'O de fora entrega às 20:30, 5 minutos depois do prometido.'],
    ['lista · ainda espera', 621, 'Ainda dá para esperar', 'Se ninguém da casa puder até as 20:18, proponho um de fora.'],
    ['lista · nenhum serviço', 701, 'Ninguém da casa chega a tempo', 'Pronto há 7 minutos, prometido às 20:45. Nenhum serviço de entrega está ligado nesta loja.'],
  ])
    assert.deepEqual(topo(nome, numero).slice(1), [titulo, texto], `o topo do ${numero} (${nome})`);
  const semHora = { ...dePedido(p, 318), situacao: 'nao_sei', falta: 'hora', prometidoEm: null, daCasa: null, ofertas: [] };
  assert.match(q.topoDoPedido(semHora, R[p]).texto, /Delivery › Configurações\.$/, 'sem a hora, a tela diz onde se informa');
  const semPonto = { ...R[p], lojas: R[p].lojas.map((l) => ({ ...l, temPonto: false })) };
  assert.match(q.topoDoPedido({ ...semHora, falta: 'distancia' }, semPonto).texto, /Marque em Configurações › Loja\.$/, 'e o ponto da loja também');
  assert.deepEqual(podem(p, 318), [['Rita, da casa', 'Sai às 20:41. Chega às 20:50, 5 minutos depois do prometido.', null, null], ['iFood', 'Chega às 20:29, a tempo.', 1100, 'Melhor']], 'quem pode levar o 318');
  assert.deepEqual(podem(p, 322).map((x) => x[3]), ['Melhor', 'Acima do teto'], 'e o 322');
  assert.deepEqual(podem('lista · sem os preços', 318).map((x) => x[3]), [null], 'sem preço nenhum, ninguém é o melhor');
  assert.equal(q.oQueNaoSei(R['lista · o que falta']), 'Não sei se alguém da casa leva os pedidos 601 e 602 a tempo. Abra na lista para ver o que falta.', 'o que ele não sabe, ele diz');
  assert.equal(q.oQueNaoSei(R[p]), null, 'e cala quando sabe');

  // Só se oferece chamar o que o servidor ofereceu: a tempo, dentro do teto, e nunca o que se recebe na porta.
  for (const nome of Object.keys(R).filter((n) => n.startsWith('lista · ')))
    for (const x of R[nome].pedidos) {
      const o = q.ofertaParaChamar(x);
      assert.ok(!o || (o.ok && o.cabe && !x.receber && !x.corrida), `${nome}, pedido ${x.numero}: a oferta`);
      assert.ok(x.situacao !== 'casa' || !o, `${nome}, pedido ${x.numero}: se os da casa levam, não há proposta (EF-4)`);
    }
  const comPreco = R['precos · de um só'].lista.pedidos.find((x) => x.numero === '601');
  assert.deepEqual([comPreco.situacao, q.ofertaParaChamar(comPreco)?.centavos], ['nao_sei', 1000], 'quando ele não sabe, a pessoa que pediu o preço pode chamar');
  assert.ok(!q.oQuePedeVoce(R['precos · de um só'].lista).some((x) => x.pedido.numero === '601'), 'mas ele não propõe');

  // ── A faixa do Painel ──
  assert.deepEqual(['presidente', 'gerente', 'o gerente já pediu', 'com o pedido do gerente', 'sem resposta', 'vazia', 'nenhum serviço', 'ainda espera'].map((n) => q.fraseDoPainel(R[`lista · ${n}`])), [
    'Ninguém da casa chega a tempo em 4 pedidos prontos.', 'Ninguém da casa chega a tempo em 1 pedido pronto.', null, 'Pediram um de fora para o pedido 209. Ninguém da casa chega a tempo em 3 pedidos prontos.',
    'Não sei se o iFood recebeu a corrida: o pedido 501.', null, null, null,
  ], 'a faixa do Painel');
  // Ela conta o pedido ainda sem preço: o Painel não pergunta nada ao serviço.
  assert.equal(q.fraseDoPainel(R['lista · sem os preços']), q.fraseDoPainel(R[p]), 'com ou sem os preços, a mesma frase');

  // ── Os da casa e o gasto ──
  const fuso = R[p].lojas[0].fuso;
  assert.deepEqual(R[p].casa.map((e) => [e.nome, q.ondeEsta(e, fuso).texto]), [['Bruno', 'Faltou'], ['Carlos', 'Volta às 20:28'], ['Rita', 'Volta às 20:41'], ['Léo', 'Volta às 20:19'], ['Sara', 'Faltou']], 'os da casa');
  assert.deepEqual([q.parteDoDia(0, 6000), q.parteDoDia(4230, 6000), q.parteDoDia(9000, 6000), q.parteDoDia(10, 0)], [0, 71, 100, 0], 'a barra do dia');
  assert.deepEqual([q.diferenca(1100, 800), q.diferenca(700, 800), q.diferenca(800, 800)], [{ rotulo: 'A loja põe', centavos: 300 }, { rotulo: 'Sobra', centavos: 100 }, { rotulo: 'Sobra', centavos: 0 }], 'quem paga a diferença (EF-7)');
  assert.deepEqual(['dinheiro', 'pix', 'Cartão de crédito', 'debito', 'vale_refeicao', 'VR', null, 'outra coisa'].map(q.comoPaga), [' em dinheiro', ' no Pix', ' no cartão', ' no cartão', ' no vale', ' no vale', '', ''], 'como o cliente paga');
  assert.deepEqual([0, 1, 59, 60, 61, 93, 120].map(q.minutos), ['0 minutos', '1 minuto', '59 minutos', '1 hora', '1 hora e 1 minuto', '1 hora e 33 minutos', '2 horas'], 'os minutos por extenso');

  // ── As corridas: uma de cada situação ──
  const c = R['corridas · presidente'];
  const umaDe = (s) => c.corridas.find((x) => x.situacao === s);
  assert.deepEqual(q.SITUACOES_DA_CORRIDA.map((s) => fala([s, q.comoFoiAEntrega(umaDe(s)), q.topoDaCorrida(umaDe(s)).titulo, q.topoDaCorrida(umaDe(s)).texto, q.quantoFoi(umaDe(s)).texto])), [
    ['a_conferir', 'Sem resposta', 'Não sei se foi', 'A resposta do iFood se perdeu. Não chamo outra sozinho.', 'R$ 11,00'],
    ['procurando', 'Prevista às 20:27', 'Procurando entregador', 'O iFood prevê a entrega às 20:27.', 'R$ 11,00'],
    ['vindo', 'Prevista às 20:21', 'Vindo para a loja', 'O iFood prevê a entrega às 20:21.', 'R$ 11,00'],
    ['rua', 'Saiu às 20:01', 'Com o pedido', 'O cliente acompanha pela página do pedido.', 'R$ 11,00'],
    ['voltou', 'Voltou às 19:50', 'O pedido voltou', 'O entregador não conseguiu entregar.', 'R$ 11,00'],
    ['ninguem', 'Até as 20:36', 'Ninguém aceitou', 'O pedido voltou para os da casa. Nada foi cobrado.', 'Nada'],
    ['entregue', 'Às 20:56, 11 minutos depois', 'Entregue com atraso', '11 minutos depois do prometido.', 'R$ 12,40'],
    ['cancelada', 'Cancelada às 20:45', 'Cancelada', 'O cliente cancelou.', 'R$ 11,00'],
    ['recusada', 'Não saiu', 'O iFood não aceitou', 'O iFood está com muitos pedidos agora. Tente daqui a pouco. Nada foi cobrado.', 'Nada'],
  ], 'cada situação');
  assert.equal(q.quantoFoi(umaDe('cancelada')).apoio, 'A conferir no Portal', 'a cancelada depois do aceite não se dá por paga nem por grátis');
  assert.ok(R['corridas · sem valores'].corridas.every((x) => q.quantoFoi(x) === null), 'sem os valores, não há coluna de preço');
  assert.deepEqual(q.deAgora(c).map((x) => [x.pedidos[0].numero, q.fraseDeAgora(x)]), [
    ['314', 'iFood. Procurando um entregador. Prometido às 20:50.'], ['315', 'A resposta se perdeu. Confira no Portal do Parceiro se a corrida está lá.'],
    ['312', 'Paulo, do iFood. Vindo buscar. Deixe o pedido no balcão.'], ['310', 'Jorge, do iFood. Com o pedido desde 20:01. Prometido às 20:30.'], ['301', 'O pedido voltou às 19:50.'],
  ], 'o quadro "Agora"');
  const atrasada = umaDe('entregue');
  assert.deepEqual(q.oCaminho(atrasada).map((x) => `${x.hora} ${x.texto} (${x.tom})`), [
    '20:10 Helena aprovou com o PIN, e o Regem chamou. Marcos tinha pedido (feito)', '20:13 Jorge aceitou (feito)', '20:25 Chegou à loja (feito)', '20:30 Pegou o pedido na loja (feito)', '20:56 Entregue (ruim)',
  ], 'o caminho');
  assert.deepEqual(q.quandoFoi(atrasada, c.agora), { dia: 'Quinta, 16/09', hora: 'às 20:10' }, 'o dia da corrida');
  assert.equal(q.reclamacao(atrasada), 'Pedido 283, em 16/09/2027. O entregador chegou à loja às 20:25, saiu às 20:30 e entregou às 20:56. O prometido era 20:45.', 'a reclamação, sem nada do cliente');
  assert.deepEqual(c.corridas.filter(q.podeReclamar).map((x) => x.pedidos[0].numero), ['283'], 'só se reclama do atraso');
  assert.equal(new Set(c.corridas.map((x) => x.id)).size, c.corridas.length, 'uma linha por corrida');
  const cancelando = R['cancelar · pedido'].corrida;
  assert.deepEqual([cancelando.cancelando, q.situacaoNaTela(cancelando).nome, q.topoDaCorrida(cancelando).texto], [true, 'Cancelando', 'Quem confirma é o iFood. Espere a resposta dele.'], 'cancelar é um pedido: quem confirma é o iFood');
  assert.deepEqual(R['corridas · sem fim'].corridas.map((x) => x.conferir), ['acabou', 'acabou', 'acabou', 'acabou'], 'a corrida sem fim se confere no Portal');
  assert.deepEqual([R['conferir · está lá'].corrida.situacao, R['conferir · entregue'].corrida.situacao], ['procurando', 'entregue'], 'e o que a pessoa viu vale');

  // ── Quanto custa ──
  const quatro = R['quanto · 4 semanas'];
  assert.deepEqual(quatro.lojas.map((l) => fala([q.valeMaisUm(l).titulo, q.valeMaisUm(l).texto, q.quantoPos(l), q.deOndeVeio(l)])), [
    ['Loja Centro: ainda não.', 'Na sexta, o dia de mais corridas, são 5,5 por noite. Um a mais da casa só sai mais barato a partir de 13.', '36 corridas, R$ 390,40. A taxa do cliente cobriu R$ 288,00.', 'O da casa sai da regra de pagamento: ainda não há acerto fechado.'],
    ['Loja Norte: ainda não.', 'Na sexta, o dia de mais corridas, são 0,8 por noite. Um a mais da casa só sai mais barato a partir de 19.', '6 corridas, R$ 55,20. A taxa do cliente cobriu R$ 42,00.', 'O da casa sai da regra de pagamento: ainda não há acerto fechado.'],
  ], 'vale ter mais um?');
  assert.deepEqual(q.porDia(quatro.lojas).map((d) => `${q.nomeDoDia(d.dia)} ${d.corridas}`), ['Sexta 25', 'Sábado 13', 'Quarta 2', 'Terça 1', 'Quinta 1'], 'em que dia');
  const [centro] = quatro.lojas;
  const comUm = (x, daCasa = {}) => ({ ...centro, umAMais: { ...centro.umAMais, ...x }, daCasa: { ...centro.daCasa, ...daCasa } });
  assert.deepEqual(
    [comUm({ vale: true, aPartirDe: 5 }), comUm({ motivo: 'sem_diaria', aPartirDe: null }), comUm({ motivo: 'nunca', aPartirDe: null })].map((l) => q.valeMaisUm(l)).map((v) => [v.titulo, v.texto.replace(/^.*por noite\. /, '')]),
    [
      ['Loja Centro: vale.', 'Um a mais da casa só sai mais barato a partir de 5.'], ['Loja Centro: não dá para dizer.', 'Sem uma diária em Delivery › Entregadores, não há com o que comparar.'],
      ['Loja Centro: ainda não.', 'A corrida de fora sai por menos que o valor de uma entrega do da casa.'],
    ],
    'os outros três desfechos',
  );
  assert.deepEqual([comUm({}, { entregas: 10, pagas: 10 }), comUm({}, { entregas: 10, pagas: 4 }), comUm({}, { entregas: 0, pagas: 0 })].map(q.deOndeVeio), ['As da casa já foram pagas no acerto.', '4 da casa já pagas no acerto, e 6 pela regra de pagamento.', 'Nenhuma entrega da casa no período.'], 'de onde veio o do da casa');
  assert.deepEqual(R['quanto · nenhuma'].lojas.map((l) => [q.valeMaisUm(l), q.poucaHistoria(l)]), [[null, 'Nenhuma corrida ainda.'], [null, 'Nenhuma corrida ainda.']], 'sem corrida, não se compara');
  assert.deepEqual(R['quanto · sem valores'], { valores: false, semanas: 4, desde: null, lojas: [] }, 'sem os valores, nada se mostra');

  // ── Os ajustes: só o que mudou, e o que cada loja lê do serviço ──
  const naTela = q.ajustesNaTela(R['ajustes · presidente'].valores);
  assert.deepEqual(naTela, { esperaMin: '0', tetoPedido: '1500', tetoDia: '6000', oferecerPix: true }, 'os de fábrica na tela');
  assert.deepEqual(q.corpoDosAjustes({ ...naTela, tetoDia: '10000', esperaMin: '5' }, ['tetoDia', 'esperaMin']), { tetoDia: 10000, esperaMin: 5 }, 'dois mudaram');
  assert.deepEqual([q.corpoDosAjustes({ ...naTela, oferecerPix: false }, ['oferecerPix']), q.corpoDosAjustes(naTela, [])], [{ oferecerPix: false }, {}], 'desligar o Pix, e nada mudou');
  assert.deepEqual([R['ajustes · presidente'].podeMudar, R['ajustes · gerente'].podeMudar], [true, false], 'quem muda');
  assert.deepEqual(['sem contrato', 'sem resposta', 'ligado', 'a outra loja', 'desligado'].map((n) => Object.values(q.situacaoDoServico(R[`servico · ${n}`].servico))), [
    ['O Sob Demanda não está ligado para esta loja no Portal do Parceiro.', 'aviso', 'contratar'], ['O iFood não respondeu. Tente de novo daqui a pouco.', 'aviso', 'conferir'], ['Ligado', 'ok', null],
    ['Esta loja ainda não está ligada ao iFood no Regem.', 'aviso', 'contratar'], ['Não ligado', 'neutro', 'contratar'],
  ], 'o serviço em cada loja');

  // ── A página do pedido, que o cliente abre ──
  const hora = (iso) => q.horaDe(iso, fuso);
  const daPagina = R['pagina · com o de fora'];
  assert.equal(textoDoDeFora(daPagina, hora), 'Quem traz é Jorge, entregador parceiro do iFood. Deve chegar por volta das 20:05. Na porta, ele pede os 4 últimos números do seu telefone.', 'quem traz');
  assert.equal(textoDoDeFora({ servico: 'iFood', nome: null, chegaEm: null, url: null }, hora), 'Quem traz é um entregador parceiro do iFood. Na porta, ele pede os 4 últimos números do seu telefone.', 'sem o nome e sem a hora');
  assert.equal(mapaDoServico(daPagina), daPagina.url, 'o mapa do serviço');
  for (const url of [null, '', 'http://x.test/a', 'javascript:alert(1)', 'https://x.test/a b']) assert.equal(mapaDoServico({ ...daPagina, url }), null, `"${url}" não vira link`);

  // ── V100 e V158: cada chamada, com a rota e só os campos do DTO dela ──
  const BASE = '/entregador-de-fora';
  await conferirAsChamadas({
    casos: [
      [() => lerDeForaDisponivel(), `GET ${BASE}/disponivel`, null, []],
      [() => apiDeFora.lista(), `GET ${BASE}`, null, []],
      [() => apiDeFora.precos(), `POST ${BASE}/precos`, 'PrecosDto', []],
      [() => apiDeFora.precos('p1'), `POST ${BASE}/precos`, 'PrecosDto', ['pedidoId']],
      [() => apiDeFora.chamar({ chave: 'c1', pedidoId: 'p1', precoId: 'x1', centavos: 1100, pin: '1234', nome: 'x' }), `POST ${BASE}/chamar`, 'ChamarDto', ['pin']],
      [() => apiDeFora.pedir('p1', 'x1'), `POST ${BASE}/pedir`, 'PedirDto', []],
      [() => apiDeFora.fecharRecado('p1'), `POST ${BASE}/recado/fechar`, 'PedidoDto', []],
      [() => apiDeFora.esperar('p1', 'e1', true), `POST ${BASE}/esperar`, 'EsperarDto', []],
      [() => apiDeFora.oferecerPix('p1'), `POST ${BASE}/pix`, 'PedidoDto', []],
      [() => apiDeFora.completarCep('p1', '01000000'), `POST ${BASE}/cep`, 'CepDto', []],
      [() => apiDeFora.frase(), `GET ${BASE}/frase`, null, []],
      [() => apiDeFora.corridas(30), `GET ${BASE}/corridas`, 'CorridasDto', ['dias']],
      [() => apiDeFora.motivos('c1'), `GET ${BASE}/corridas/:id/motivos`, null, []],
      [() => apiDeFora.cancelar('c1', 501, 'Outro motivo'), `POST ${BASE}/corridas/:id/cancelar`, 'CancelarDto', []],
      [() => apiDeFora.conferir('c1', 'sim'), `POST ${BASE}/corridas/:id/conferir`, 'ConferirDto', []],
      [() => apiDeFora.quantoCusta(4), `GET ${BASE}/quanto-custa`, 'QuantoCustaDto', ['semanas']],
      [() => apiDeFora.ajustes(), `GET ${BASE}/ajustes`, null, []],
      [() => apiDeFora.salvarAjustes({ tetoDia: 10000 }), `PUT ${BASE}/ajustes`, 'AjustesDto', ['tetoDia']],
      [() => apiDeFora.salvarAjustes({ esperaMin: 5, oferecerPix: false, tetoPedido: 2000 }), `PUT ${BASE}/ajustes`, 'AjustesDto', ['esperaMin', 'oferecerPix', 'tetoPedido']],
      [() => apiDeFora.conferirServico('l1'), `POST ${BASE}/servicos/ifood/conferir`, 'LojaDto', []],
      [() => apiDeFora.desligarServico('l1'), `POST ${BASE}/servicos/ifood/desligar`, 'LojaDto', []],
    ],
    rotas: rotasDe(servico('entregador-de-fora.controller.ts')),
    dtos: dtosDe(dto),
    cliente: apiDeFora,
    nomeDoCliente: 'apiDeFora',
  });

  // ── As recusas, os textos e os nomes que a tela cita (V65) ──
  const pasta = join(front, 'components', 'entregador-de-fora');
  const telas = [...readdirSync(pasta).map((a) => join(pasta, a)), lib, join(front, 'lib', 'api-entregador-de-fora.ts'), join(front, 'app', 'delivery', 'quem-leva', 'page.tsx')];
  const doServidor = [...arquivosDe(porta), dto].map(ler).join('\n');
  conferirAsRecusas(telas, doServidor);
  for (const code of q.PEDE_RELER) assert.ok(doServidor.includes(`'${code}'`), `o servidor manda ${code}`);
  conferirOsTextos(telas);
  assert.ok(temNoMenu('Painel', 'Entregadores', 'Configurações', 'Relatórios de entrega', 'Loja'), 'as telas que os textos citam');
  // O pedido que foi com o de fora saiu sem ninguém marcado: no Painel, o botão que aparece é este.
  assert.ok(ler(join(front, 'components', 'delivery', 'trocar-entregador.tsx')).includes("p.entregadorId ? 'Trocar entregador' : 'Informar quem levou'"), 'o botão do Painel');
  assert.ok(ler(join(pasta, 'gaveta-da-corrida.tsx')).includes('toque em "Informar quem levou"'), 'o que "Mandar de novo" cita');
  // Cada endereço leva à parte certa, e cada parte nova só aparece com a chave: sem ela, as telas de sempre.
  const daTela = (...partes) => ler(join(front, ...partes));
  const [entregadores, relatorios, config, dialogo] = [
    daTela('app', 'delivery', 'entregadores', 'page.tsx'), daTela('app', 'delivery', 'relatorios', 'page.tsx'), daTela('components', 'delivery', 'config-panel.tsx'), daTela('components', 'delivery', 'quem-leva-dialogo.tsx'),
  ];
  assert.deepEqual(q.ONDE, { quemLeva: '/delivery/quem-leva', corridas: '/delivery/entregadores?parte=defora', custo: '/delivery/relatorios?parte=defora', ajustes: '/delivery/configuracoes?aba=defora' }, 'os endereços');
  for (const [nome, texto, chave] of [['Entregadores', entregadores, 'parte'], ['Relatórios de entrega', relatorios, 'parte'], ['Configurações', config, 'aba']])
    assert.match(texto, new RegExp(`if \\(deFora && new URLSearchParams\\(window\\.location\\.search\\)\\.get\\('${chave}'\\) === (?:'defora'|DE_FORA\\.k)\\)`), `${nome}: o endereço só com a chave`);
  assert.match(entregadores, /\{deFora && \(\s*<div[^>]*>\s*<Partes partes=\{\[\{ key: 'casa', label: 'Entregadores' \}, \{ key: 'defora', label: 'De fora' \}\]\}/, 'Entregadores: as partes só com a chave');
  assert.match(relatorios, /partes=\{deFora \? COM_O_DE_FORA : PARTES\}/, 'Relatórios: a parte só com a chave');
  assert.match(config, /const menu = deFora \? COM_O_DE_FORA : MENU;/, 'Configurações: o item só com a chave');
  assert.match(dialogo, /\{deFora && !saiuComOMei && \(/, 'o "Quem leva?" do despacho: o convite só com a chave');
  assert.match(daTela('components', 'entregador-de-fora', 'faixa-do-painel.tsx'), /return ligado \? <Faixa \/> : null;/, 'a faixa do Painel só com a chave');
  for (const [nome, texto] of [['Entregadores', entregadores], ['Relatórios', relatorios], ['Configurações', config], ['o despacho', dialogo]]) assert.ok(texto.includes('const deFora = useDeForaLigado() === true;'), `${nome}: enquanto não se sabe, a tela de sempre`);

  console.log(`check:entregador-de-fora OK (${quantas()} respostas comparadas com os tipos da tela)`);
} finally {
  fim();
}
