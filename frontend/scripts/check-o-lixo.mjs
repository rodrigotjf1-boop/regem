// Confere "O que vai para o lixo", "O que sobrou hoje?" e "Doações" de Estoque › Desperdício, e o grupo "O lixo" dos ajustes (`src/lib/o-lixo.ts`,
// `api-o-lixo.ts` e as telas de `src/components/lixo/`; protótipo `regem-quanto-preparar`, aba "O lixo", mig 673): as listas da tela contra as da
// porta (V74), cada resposta gravada do serviço contra o tipo que a tela lê (ERR-1919), cada chamada contra a rota e o DTO dela (V100, V158), as
// frases com os números do servidor, e o que não pode existir: nome de quem anotou, reais para quem não vê valores e sobra inventada sem o ritmo.
// Uso: npm run check:o-lixo
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  arquivosDe, comparador, compararComOsTipos, conferirAsChamadas, conferirAsRecusas, conferirOsTextos, dtosDe, front, ler, listaDe, modulos, ordenada, osModulos, respostasGravadas, rotasDe, semNbsp, temNoMenu, uniaoDe,
} from './porta-da-tela.mjs';

const [doLixo, daSobra] = [join(modulos, 'lixo'), join(modulos, 'sobra-do-dia')];
const { abrir, fim } = osModulos('o-lixo', 'api-o-lixo', 'quanto-preparar', 'api-lucro', 'compras-prontas', 'envio-ao-fornecedor', 'conciliacao', 'gorjeta', 'totais-do-relatorio');

try {
  const lib = join(front, 'lib', 'o-lixo.ts');
  const q = await abrir('o-lixo');
  const { apiLixo, apiSobra } = await abrir('api-o-lixo');
  const R = respostasGravadas('o-lixo-respostas.json');

  // ── V74: as listas da tela são as da porta ──
  assert.deepEqual(q.ESCOLHAS_DE_DIAS.map(String), listaDe(join(doLixo, 'o-que-vence.ts'), 'ESCOLHAS_DE_DIAS'), 'com quantos dias antes');
  assert.deepEqual(ordenada(q.SITUACOES_DO_LIXO), ordenada(uniaoDe(join(doLixo, 'o-que-se-repete.ts'), 'SituacaoDoLixo')), 'as situações da lista');
  assert.deepEqual(ordenada(q.FINS_DA_SOBRA), ordenada(uniaoDe(join(daSobra, 'sobra.leitura.ts'), 'FimDaSobra')), 'o que se faz com a sobra');
  for (const [nome, de, chaves] of [['cada situação', q.DA_SITUACAO_DO_LIXO, q.SITUACOES_DO_LIXO], ['cada resposta', q.DA_RESPOSTA, q.FINS_DA_SOBRA], ['o que se diz depois', q.depoisDeResponder, q.FINS_DA_SOBRA]])
    assert.deepEqual(ordenada(Object.keys(de)), ordenada(chaves), `${nome} tem o nome dela`);

  // ── ERR-1919: cada resposta gravada do serviço cabe inteira no tipo que a tela lê, sem faltar nem sobrar campo ──
  const comparar = comparador(lib);
  const { conferir, sobraram, quantas } = compararComOsTipos(
    R,
    [
      [/^mes · /, 'LixoNaTela'],
      [/^item · /, 'ItemDoLixo'],
      [/^vence · /, 'OQueVence'],
      [/^pratos · /, 'PratosDoItem'],
      [/^sobra · /, 'TelaDaSobra'],
      [/^doacoes · /, 'AsDoacoes'],
      [/^lotes · /, 'LotesParaDoar'],
      [/^ajustes · salvos$/, 'AjustesDoLixo', (v) => [['os valores', v.valores]]],
      [/^ajustes · /, 'AjustesDoLixoLidos'],
      [/^respondeu · /, 'RespostaDaSobra', ({ repetida, ...v }) => (assert.equal(repetida, false), [['', v]])],
      // Estas têm a conferência delas logo abaixo.
      [/^((teste|decidiu|motivo|primeiro|nada|doou|falha) · .*)$/, null, () => []],
    ],
    comparar,
  );
  assert.deepEqual(sobraram, [], 'as respostas que ninguém comparou com um tipo');
  for (const [nome, campos] of [
    ['teste · gravado', ['datas', 'id', 'menos', 'repetida']], ['decidiu · ficou', ['fim', 'repetida']], ['decidiu · voltou', ['fim', 'repetida']], ['motivo · anotado', ['ate']],
    ['primeiro · avisou', ['avisou', 'repetida', 'vale']], ['primeiro · sem o recado', ['avisou', 'repetida', 'vale']], ['nada · anotado', ['feito']], ['doou · feita', ['id', 'repetida']],
  ])
    assert.deepEqual(ordenada(Object.keys(R[nome])), campos, nome);
  assert.deepEqual([R['primeiro · avisou'].avisou, R['primeiro · sem o recado'].avisou], [true, false], 'o recado que chegou à cozinha e o que não chegou');
  for (const [nome, status, code] of [
    ['a cozinha', 403, 'SO_A_GESTAO'], ['a conta mudou', 409, 'A_CONTA_MUDOU'], ['já decidida', 409, 'JA_DECIDIDA'], ['já anotado', 409, 'JA_ANOTADO'], ['o dia virou', 409, 'O_DIA_VIROU'],
    ['passa do lote', 409, 'PASSA_DO_LOTE'], ['o lote acabou', 409, 'LOTE_ACABOU'],
  ])
    assert.deepEqual([R[`recusa · ${nome}`].status, R[`recusa · ${nome}`].corpo.code], [status, code], `recusa: ${nome}`);

  // ── QP-10: nenhuma resposta diz quem anotou, também para o presidente. Só a doação diz quem LEVOU, que é a entidade ──
  const campos = (v) => (v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [...(Array.isArray(v) ? [] : [k]), ...campos(x)]) : []);
  for (const k of new Set(campos(Object.values(R)))) if (k !== 'quemLevou') assert.doesNotMatch(k, /quem|pessoa|colaborador|registrado|responsavel|autor|anotou|usuario/i, `nenhuma resposta traz "${k}"`);
  assert.doesNotMatch(JSON.stringify(R), /zuleide/i, 'nem o nome que alguém escreveu na anotação');
  // ── Os reais só para quem vê os valores ──
  const reais = (v, onde = '') => (v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => (/centavos/i.test(k) && x !== null ? [`${onde}.${k}`] : reais(x, `${onde}.${k}`))) : []);
  for (const nome of ['mes · gerente', 'item · molho-n, para o gerente', 'vence · gerente', 'doacoes · gerente']) assert.deepEqual([R[nome].valores, reais(R[nome])], [false, []], `${nome}: sem nenhum valor em reais`);
  assert.ok(reais(R['mes · presidente']).length > 10, 'e para o presidente eles vêm');

  // ── O mês, com os números do servidor ──
  const fala = (x) => (x === null ? null : typeof x === 'string' ? semNbsp(x) : JSON.parse(semNbsp(JSON.stringify(x))));
  const [p, g, nada, grande] = ['presidente', 'gerente', 'ninguém anotou', 'grande'].map((n) => R[`mes · ${n}`]);
  assert.deepEqual([q.tituloDoMes(p), fala(q.totalDoMes(p)), q.antesDoMes(p)], ['Em junho, até ontem', 'R$ 477,15', 'Em maio ninguém anotou nada nesse período. Não dá para comparar.'], 'o mês do presidente');
  assert.equal(q.totalDoMes(g), '5 anotações', 'sem os valores, o número grande é quantas vezes');
  assert.equal(p.total.motivos.reduce((s, m) => s + m.centavos, 0), p.total.centavos, 'os motivos fecham no total');
  assert.equal(p.linhas.reduce((s, l) => s + l.centavos, 0), p.total.centavos, 'e as linhas também');
  const doMes = (mudou) => fala(q.antesDoMes({ ...p, ...mudou }));
  assert.equal(doMes({ antes: { vezes: 9, centavos: 30150 } }), 'No mesmo período de maio foram R$ 301,50.', 'com maio anotado, compara o mesmo pedaço do mês');
  assert.deepEqual([1, 4].map((vezes) => doMes({ antes: { vezes, centavos: null } })), ['No mesmo período de maio foi 1 anotação.', 'No mesmo período de maio foram 4 anotações.'], 'sem os valores');
  const fechado = { periodo: { de: '2027-05-01', ate: '2027-05-31', fechado: true, antes: { de: '2027-04-01', ate: '2027-04-30' } } };
  assert.deepEqual([q.tituloDoMes({ ...p, ...fechado }), doMes({ ...fechado, antes: { vezes: 2, centavos: 1000 } })], ['Em maio', 'Em abril foram R$ 10,00.'], 'no dia 1º, o mês que fechou');
  assert.deepEqual(fala(q.barrasDosMotivos(p)).map((b) => [b.nome, b.apoio, b.texto]), [['Sobra do dia', '8 vezes', 'R$ 248,34'], ['Validade', '6 vezes', 'R$ 170,05'], ['Preparo', '2 vezes', 'R$ 41,00'], ['Queda', '1 vez', 'R$ 17,76']], 'por motivo');
  assert.deepEqual(q.barrasDosMotivos(g).map((b) => [b.nome, b.apoio, b.texto, b.valor]), [['Sobra do dia', null, '4 vezes', 4], ['Validade', null, '1 vez', 1]], 'e sem os valores');
  assert.deepEqual([0, 1, 3].map(q.semValorDito), [null, '1 anotação ficou sem valor: falta o custo do produto, ou a quantidade.', '3 anotações ficaram sem valor: falta o custo do produto, ou a quantidade.'], 'o que ficou sem valor');
  // "Ninguém anotou" nunca vira "não teve lixo".
  for (const r of [p, g, nada]) for (const s of r.semRegistro) assert.match(s.dito, /sem nenhuma anotação\. Isso não quer dizer que não teve lixo\.$/, 'o dia em branco é dito');
  assert.match(nada.semRegistro[0].dito, /^10 dias/, 'com uma loja só, a frase não diz qual');

  // ── As linhas ──
  const linha = (nome, loja, r = p) => r.linhas.find((l) => l.nome.startsWith(nome) && (loja === undefined || l.loja === loja));
  assert.equal(new Set([...p.linhas, ...grande.linhas].map(q.chaveDaLinha)).size, p.linhas.length + grande.linhas.length, 'uma chave por linha (V102)');
  assert.deepEqual(q.paraOlhar(p).map((l) => [l.nome, l.repete]), [['Alface americana', '5 vezes em 30 dias. Validade.'], ['Molho da casa', 'Toda terça, 3 seguidas. Sobra do dia.']], 'o que se repete');
  assert.deepEqual(q.paraOlhar(R['mes · com o motivo da alface']).map((l) => l.nome), ['Molho da casa'], 'o que alguém já explicou fica calado');
  assert.ok(q.paraOlhar(grande).every(q.abre) && grande.linhas.some((l) => !q.abre(l)), 'a anotação sem a loja ou sem o produto só entra na soma');
  assert.deepEqual([q.quantoFoi(linha('Alface')), q.quantasVezes(linha('Alface'))].map(fala), ['8,1 kg', '3 vezes'], 'quanto e quantas vezes');
  assert.deepEqual([q.quantoFoi({ vezes: 0, quanto: 0, unidade: 'kg' }), q.quantasVezes({ vezes: 0 }), q.quantoFoi({ vezes: 2, quanto: null, unidade: 'kg' })], ['Nada', 'Neste mês ainda não', 'Em mais de uma unidade'], 'os cantos');
  assert.deepEqual([q.nomeComALoja('Alface', null, p.lojas), q.nomeComALoja('Alface', null, g.lojas), q.nomeComALoja('Alface', p.lojas[0].id, p.lojas), q.nomeComALoja('Alface', g.lojas[0].id, g.lojas)], ['Alface, sem loja', 'Alface', 'Alface, Loja Centro', 'Alface'], 'a loja no nome, só com mais de uma');

  // ── A mudança, antes e depois ──
  const m = p.emTeste[0];
  assert.equal(q.desdeQuandoMudou(m, p.hoje), 'Desde 17/05, 4 unidades a menos nas segundas.', 'desde quando');
  assert.equal(fala(q.desdeQuandoMudou(R['item · molho-n, em teste'].mudanca, p.hoje)), 'A partir de 15/06, 1,5 kg a menos nas terças.', 'a que ainda vai começar');
  assert.deepEqual([0, 6].map((diaSemana) => q.desdeQuandoMudou({ ...m, diaSemana }, p.hoje)), ['Desde 17/05, 4 unidades a menos nos domingos.', 'Desde 17/05, 4 unidades a menos nos sábados.'], 'o sábado e o domingo');
  assert.deepEqual(q.oQueDeu(R['item · molho-n, em teste'].mudanca), ['A primeira data ainda não passou. Depois dela, mostro quanto foi para o lixo.'], 'sem nenhuma data, não há o que dizer');
  assert.deepEqual(q.oQueDeu(m), ['Pelo que foi anotado, foi para o lixo a mesma quantidade.', 'Não vi faltar nenhuma vez.', 'Em 3 dessas datas ninguém anotou nada, e não sei se sobrou.'], 'o dia em branco aparece na conta');
  assert.equal(q.oQueDeu({ ...m, semRegistro: m.datas })[0], 'Ainda não dá para dizer se foi menos para o lixo.', 'com todas em branco, não há comparação');
  assert.match(fala(q.oQueDeu({ ...m, centavos: 1200, semRegistro: 1 })[0]), /^Pelo que foi anotado, são R\$ 12,00 a menos/, 'com uma em branco, a conta diz de onde vem');
  const deu = (mudou) => q.oQueDeu({ ...m, semRegistro: 0, ...mudou }).map(fala);
  assert.deepEqual(deu({ somaAntes: 9, somaDepois: 2, centavos: 2730, faltou: 1 }), ['São R$ 27,30 a menos no lixo em 4 semanas.', 'Faltou antes de fechar 1 vez.'], 'o que deixou de ir');
  assert.deepEqual(deu({ somaAntes: 2, somaDepois: 9, centavos: null }), ['São 7 unidades a mais no lixo em 4 semanas.', 'Não vi faltar nenhuma vez.'], 'e o que foi a mais, sem os valores');
  assert.deepEqual(q.barrasDaMudanca(m).map((b) => [b.nome, b.apoio, b.texto]), [['Antes', '4 semanas, no lixo', 'Nada'], ['Depois', '4 semanas, no lixo, 3 sem anotação', 'Não sei']], 'as duas barras');
  const semanas = q.barrasPorSemana(m, p.hoje);
  assert.equal(new Set(semanas.map((b) => b.chave)).size, 8, 'uma barra por semana, antes e depois');
  assert.deepEqual(semanas.slice(3, 5).map((b) => [b.nome, b.apoio, b.texto]), [['Antes, 10/05', null, 'Nada'], ['Depois, 17/05', 'Ninguém anotou nada nesse dia', 'Não sei']], 'a data sem anotação não vira "Nada"');

  // ── A proposta é do servidor, e o teste leva só ela ──
  const molho = R['item · molho-n'];
  assert.deepEqual([molho.proposta.menos, molho.proposta.datas.length, fala(molho.proposta.dita)], [1.5, 3, 'Fazer 1,5 kg a menos nas próximas 3 terças: 15/06, 22/06 e 29/06.'], 'a mudança do molho');
  assert.ok(R['item · alface-c'].podeMudarPedido && R['item · alface-c'].proposta === null, 'o que vence porque chega demais não pede para fazer menos');

  // ── O que vence ──
  const v = R['vence · presidente'];
  const lote = (nome, r = v) => r.lotes.find((l) => l.nome.startsWith(nome));
  assert.equal(fala(q.comoEstaOLote(lote('Filé'))), 'Vence amanhã. Tem 12 kg, e devem sobrar 4 kg.', 'o lote do frango');
  assert.equal(fala(q.comoEstaOLote(lote('Batata'))), 'Vence amanhã. Tem 6 kg. Ainda não sei em que ritmo sai.', 'sem o ritmo, a tela não chuta');
  assert.equal(fala(q.comoEstaOLote({ faltam: 0, resta: 3, sobra: 1, unidade: 'un' })), 'Vence hoje. Tem 3 unidades, e deve sobrar 1 unidade.', 'no singular');
  assert.ok(v.lotes.every((l) => l.faltam >= 0 && l.faltam <= v.dias), 'nenhum lote vencido na lista, nem depois do prazo');
  assert.deepEqual([1, 2, 3].map(q.nadaVencendo), ['Nenhum lote que vence até amanhã deve sobrar.', 'Nenhum lote que vence nos próximos 2 dias deve sobrar.', 'Nenhum lote que vence nos próximos 3 dias deve sobrar.'], 'nada vencendo');
  assert.deepEqual(R['pratos · frango'].pratos.map((x) => [x.nome, q.quantosPratos(lote('Filé'), x.quanto)]), [['Balde de frango da festa', 0], ['Frango crocante', 28], ['Salada com frango', 33]], 'quantos pratos dá para fazer');
  assert.deepEqual([q.quantosPratos({ sobra: 0.3, resta: 9 }, 0.1), q.quantosPratos({ sobra: null, resta: 6 }, 1.5), q.quantosPratos({ sobra: 4, resta: 9 }, 0)], [3, 4, 0], 'a divisão com casas, sem a sobra e sem a quantidade (V157)');
  assert.deepEqual([...R['lotes · frango'].lotes, ...R['lotes · queijo'].lotes].map((l) => fala(q.loteDito(l, 'kg', p.hoje))), ['Lote F-20, até 12/06. Restam 12 kg.', 'Lote sem código, até 13/06. Restam 3,2 kg.'], 'os lotes que se podem doar');
  assert.match(q.loteDito({ lote: 'x', codigo: 'A', validade: null, resta: 1 }, 'kg', p.hoje), /sem data: confira na etiqueta/, 'o lote sem data');
  assert.equal(R['lotes · frango'].vencido, 1.5, 'e o que venceu é dito, sem aparecer na lista');
  assert.equal(R['doacoes · presidente'].doacoes.find((d) => d.nome.startsWith('Cebola')).centavos, null, 'a doação sem o custo no cadastro não sai por R$ 0,00');

  // ── A pergunta do fim do dia ──
  const loja = (nome, n) => R[`sobra · ${nome}`].lojas[n];
  assert.deepEqual(
    [loja('de manhã', 0), loja('na hora', 0), loja('a batata guardada', 0), loja('a Centro respondida', 0), loja('nada na Norte', 1), R['sobra · nada preparado'].lojas[0]].map(q.comoEstaAPergunta),
    ['Pergunto a partir das 14:00, perto de fechar.', '3 itens faltam.', '2 itens faltam.', 'Hoje já foi respondido.', 'Hoje já foi respondido: não sobrou nada.', 'A loja não preparou nada hoje pelas ordens.'],
    'como está a pergunta',
  );
  assert.equal(q.qualDia(loja('na hora', 0)), 'Sexta, 11/06', 'o dia da pergunta');
  assert.deepEqual(loja('o hambúrguer no lixo', 0).itens.map((i) => i.resposta && fala(q.respostaDita(i.resposta, i.unidade))), ['Guardado: 3 kg', null, 'Foi para o lixo: 10 unidades'], 'o que foi respondido');
  assert.equal(q.respostaDita({ fim: 'nada', quanto: null }, 'kg'), 'Não sobrou', 'e o que não sobrou');
  assert.equal(loja('o hambúrguer no lixo', 0).itens[2].palpite, 0, 'o que já foi anotado não entra de novo no palpite');

  // ── Os ajustes: só o que mudou ──
  const naTela = q.ajustesDoLixoNaTela(R['ajustes · presidente'].valores);
  assert.deepEqual(naTela, { lixoPerguntar: true, lixoDiasAntes: '2', lixoDoar: true, lixoNaLoja: false }, 'os de fábrica na tela: na loja, desligado');
  assert.deepEqual(ordenada(Object.keys(naTela)), ordenada(Object.keys(q.CAMPOS_DO_LIXO)), 'cada ajuste com o nome dele');
  assert.deepEqual(q.corpoDosAjustesDoLixo({ ...naTela, lixoDiasAntes: '3', lixoNaLoja: true }, ['lixoDiasAntes', 'lixoNaLoja', 'folga']), { diasAntes: 3, naLoja: true }, 'dois mudaram, e o do preparo não vai junto');
  assert.deepEqual(q.corpoDosAjustesDoLixo({ ...naTela, lixoPerguntar: false, lixoDoar: false }, ['lixoPerguntar', 'lixoDoar']), { perguntar: false, doar: false }, 'desligar vai como falso (V15)');
  assert.deepEqual(q.corpoDosAjustesDoLixo(naTela, []), {}, 'nada mudou');
  assert.deepEqual([R['ajustes · presidente'].podeMudar, R['ajustes · gerente'].podeMudar], [true, false], 'quem muda');

  // ── V100 e V158: cada chamada, com a rota e só os campos do DTO dela ──
  await conferirAsChamadas({
    casos: [
      [() => apiLixo.tela(), 'GET /lixo', null, []],
      [() => apiLixo.item('l1', 'i1'), 'GET /lixo/item', 'DoItemDto', []],
      [() => apiLixo.vencendo(), 'GET /lixo/vencendo', null, []],
      [() => apiLixo.pratos('l1', 'i1'), 'GET /lixo/pratos', 'DoItemDto', []],
      [() => apiLixo.testar('l1', 'i1', 1.5), 'POST /lixo/mudancas', 'TestarDto', []],
      [() => apiLixo.decidir('m1', 'ficou', 1), 'POST /lixo/mudancas/:id', 'DecidirDto', []],
      [() => apiLixo.seiOMotivo('l1', 'i1', 'a geladeira'), 'POST /lixo/motivo', 'SeiOMotivoDto', []],
      [() => apiLixo.usarPrimeiro('l1', 'lote', true, true), 'POST /lixo/usar-primeiro', 'UsarPrimeiroDto', []],
      [() => apiLixo.ajustes(), 'GET /lixo/ajustes', null, []],
      [() => apiLixo.salvarAjustes({ diasAntes: 3, naLoja: true }), 'PUT /lixo/ajustes', 'AjustesDoLixoDto', ['diasAntes', 'naLoja']],
    ],
    rotas: rotasDe(join(doLixo, 'lixo.controller.ts')),
    dtos: dtosDe(join(doLixo, 'dto', 'lixo.dto.ts')),
    cliente: apiLixo,
    nomeDoCliente: 'apiLixo',
  });
  const doacao = { chave: 'c1', loja: 'l1', item: 'i1', quanto: 2, quemLevou: 'Banco de alimentos', naValidade: true, naTemperatura: true, nome: 'x' };
  await conferirAsChamadas({
    casos: [
      [() => apiSobra.tela(), 'GET /sobra-do-dia', null, []],
      [() => apiSobra.responder({ loja: 'l1', dia: '2027-06-11', item: 'i1', fim: 'lixo', quanto: 2, foto: 'f1', nome: 'x' }), 'POST /sobra-do-dia', 'SobrouDto', ['quanto', 'foto']],
      [() => apiSobra.responder({ loja: 'l1', dia: '2027-06-11', item: 'i1', fim: 'nada' }), 'POST /sobra-do-dia', 'SobrouDto', []],
      [() => apiSobra.nada('l1', '2027-06-11'), 'POST /sobra-do-dia/nada', 'NadaSobrouDto', []],
      [() => apiSobra.doacoes(), 'GET /doacoes', null, []],
      [() => apiSobra.lotes('l1', 'i1'), 'GET /doacoes/lotes', 'LotesParaDoarDto', []],
      [() => apiSobra.doar({ ...doacao, lote: 't1' }), 'POST /doacoes', 'DoacaoDto', ['lote']],
      [() => apiSobra.doar(doacao), 'POST /doacoes', 'DoacaoDto', []],
    ],
    // O controlador não tem prefixo: as rotas saem com o caminho inteiro.
    rotas: [...ler(join(daSobra, 'sobra-do-dia.controller.ts')).matchAll(/@(Get|Post|Put|Delete)\('([^']+)'\)/g)].map(([, metodo, c]) => `${metodo.toUpperCase()} /${c}`),
    dtos: dtosDe(join(daSobra, 'dto', 'sobra.dto.ts')),
    cliente: apiSobra,
    nomeDoCliente: 'apiSobra',
  });

  // ── As recusas, os textos e os nomes que a tela cita (V65) ──
  const pasta = join(front, 'components', 'lixo');
  const telas = [...readdirSync(pasta).map((a) => join(pasta, a)), lib, join(front, 'lib', 'api-o-lixo.ts')];
  const doServidor = [...arquivosDe(doLixo), ...arquivosDe(daSobra)].map(ler).join('\n');
  conferirAsRecusas(telas, doServidor);
  // A peça comum não alcança os códigos de uma letra antes do primeiro "_", nem os sem nenhum: aqui, a lista inteira.
  for (const code of q.PEDE_RELER_O_LIXO) assert.ok(doServidor.includes(`'${code}'`), `o servidor manda ${code}`);
  conferirOsTextos(telas, (texto, nome) => {
    assert.doesNotMatch(texto, /\bCMV\b|ticket médio|[Ss]ervidor da loja/, `${nome}: na língua de quem tem loja`);
  });
  const abas = ler(join(front, 'components', 'estoque', 'abas-estoque.tsx'));
  for (const [key, label] of [['validades', 'Validades'], ['desperdicio', 'Desperdício']]) assert.ok(temNoMenu('Estoque') && abas.includes(`{ key: '${key}', label: '${label}' }`), `Estoque › ${label} existe com esse nome`);
  // Sem as marcas de `/modulos/meus`, a aba é a de sempre: nada da peça é desenhado antes da resposta.
  const aba = ler(join(pasta, 'desperdicio-com-o-lixo.tsx'));
  assert.match(aba, /if \(!tem\.sobra\) return <DesperdicioSecao itens=\{itens\} aoMudarEstoque=\{aoMudarEstoque\} \/>;/, 'sem a marca, a aba de sempre');
  assert.match(aba, /lixo: !NO_SERVIDOR_DA_LOJA && /, 'e a análise, só na nuvem');

  console.log(`check:o-lixo OK (${quantas()} respostas comparadas com os tipos da tela)`);
} finally {
  fim();
}
