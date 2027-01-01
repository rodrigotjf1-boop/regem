// Confere "Preparo de hoje", "Previsto e real" e "Ajustes" de Tarefas › Pedidos de produção (`src/lib/quanto-preparar.ts`, `api-quanto-preparar.ts`
// e as telas de `src/components/preparo/`; protótipo `regem-quanto-preparar`, mig 653): as listas da tela contra as da porta (V74), cada resposta
// gravada do serviço contra o tipo que a tela lê (ERR-1919), cada chamada contra a rota e o DTO dela (V100, V158), as frases com os números do
// servidor, e o que não pode existir: número inventado no item sem conta, ordem oferecida pelo item que perde, dinheiro e nome de quem errou.
// Uso: npm run check:quanto-preparar
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  arquivosDe, comparador, compararComOsTipos, conferirAsChamadas, conferirAsRecusas, conferirOsTextos, dtosDe, front, ler, listaDe, modulos, ordenada, osModulos, respostasGravadas, rotasDe,
  semNbsp, temNoMenu, uniaoDe,
} from './porta-da-tela.mjs';

const porta = join(modulos, 'quanto-preparar');
const { abrir, fim } = osModulos('quanto-preparar', 'api-quanto-preparar', 'api-lucro', 'compras-prontas', 'envio-ao-fornecedor', 'conciliacao', 'gorjeta', 'totais-do-relatorio');

try {
  const lib = join(front, 'lib', 'quanto-preparar.ts');
  const q = await abrir('quanto-preparar');
  const { apiPreparo, lerPreparoDisponivel } = await abrir('api-quanto-preparar');
  const R = respostasGravadas('quanto-preparar-respostas.json');
  const servico = (nome) => join(porta, nome);
  const dto = servico(join('dto', 'preparo.dto.ts'));

  // ── V74: as listas e os números da tela são os da porta ──
  for (const [daTela, daPorta, arquivo] of [
    ['MOTIVOS_DA_QUANTIDADE', 'MOTIVOS_DA_QUANTIDADE', servico('preparo.nomes.ts')], ['MOTIVOS_DO_DIA', 'MOTIVOS_DO_DIA', servico('preparo.nomes.ts')],
    ['PRESIDENTE_RECEBE', 'PRESIDENTE_RECEBE', servico('preparo.nomes.ts')],
    ['HORAS_DA_LISTA', 'HORAS_DA_LISTA', servico('preparo.banco.ts')],
    ['FOLGAS_EM_TUDO', 'FOLGAS_EM_TUDO', servico('preparo.banco.ts')],
  ])
    assert.deepEqual(q[daTela].map(String), listaDe(arquivo, daPorta), daTela);
  assert.deepEqual(ordenada(q.SITUACOES_DO_PREPARO), ordenada(uniaoDe(servico('quanto-fazer.ts'), 'SituacaoDoPreparo')), 'as situações da lista');
  assert.deepEqual(ordenada(q.SITUACOES_DA_CONTA), ordenada(uniaoDe(servico('dias-parecidos.ts'), 'SituacaoDaConta')), 'as situações da conta');
  assert.deepEqual(ordenada(Object.keys(q.DA_SITUACAO)), ordenada(q.SITUACOES_DO_PREPARO), 'cada situação tem o nome dela');
  assert.deepEqual(ordenada(Object.keys(q.DA_CONTA)), ordenada(q.SITUACOES_DA_CONTA), 'e a da conta também');
  const numero = (arquivo, nome) => Number(new RegExp(`export const ${nome}(?:: number)? = ([\\d.]+);`).exec(ler(servico(arquivo)))?.[1]);
  for (const [daTela, arquivo, daPorta] of [
    ['MINIMO', 'dias-parecidos.ts', 'MINIMO_DE_VEZES'], ['DIAS_DA_PROVA', 'dias-parecidos.ts', 'DIAS_DA_PROVA'], ['MINIMO_DA_PROVA', 'dias-parecidos.ts', 'MINIMO_DA_PROVA'],
    ['DIAS_AO_VIVO', 'dias-parecidos.ts', 'DIAS_AO_VIVO'], ['FOLGA_MAXIMA', 'quanto-fazer.ts', 'FOLGA_MAXIMA'], ['MINIMO_DE_ORDENS', 'quanto-fazer.ts', 'MINIMO_DE_ORDENS'],
  ])
    assert.equal(q[daTela], numero(arquivo, daPorta), daTela);
  // As 8 semanas e os 3 dias parecidos vêm da referência de "mexe na sua loja?".
  const referencia = /REFERENCIA[^=]*= \{([^}]+)\}/.exec(ler(join(modulos, 'perfil-cliente', 'efeito-do-evento.ts')))?.[1] ?? '';
  assert.deepEqual([q.SEMANAS, q.MINIMO].map(String), ['semanas', 'minimoDeDias'].map((k) => new RegExp(`${k}: (\\d+)`).exec(referencia)?.[1]), 'as semanas e o mínimo de dias');

  // ── ERR-1919: cada resposta gravada do serviço cabe inteira no tipo que a tela lê, sem faltar nem sobrar campo ──
  const { conferir, sobraram, quantas } = compararComOsTipos(
    R,
    [
      [/^lista · /, 'ListaDoPreparo'],
      [/^item · /, 'ItemDoPreparo'],
      [/^previsto · /, 'PrevistoEReal'],
      [/^ajustes · salvos$/, 'ValoresDosAjustes', (v) => [['os valores', v.valores]]],
      [/^ajustes · /, 'AjustesLidos'],
      [/^ordens · /, 'AsOrdens'],
      [/^ordem · /, 'UmaOrdem'],
      // Estas têm a conferência delas mais abaixo.
      [/^(ligado|desligado|item mudado|(tem|dia|falha) · .*)$/, null, () => []],
    ],
    comparador(lib),
  );
  assert.deepEqual(sobraram, [], 'as respostas que ninguém comparou com um tipo');
  for (const nome of ['a lista mudou', 'já aberta']) conferir(`recusa · ${nome}`, R[`recusa · ${nome}`].corpo.details.lista, 'ListaDoPreparo');
  assert.deepEqual([R.ligado, R.desligado, R['item mudado']], [{ ligado: true }, { ligado: false }, { ok: true }], 'a chave e a mudança do item');
  for (const [nome, l] of [['tem · a cebola', ['quanto']], ['tem · a cebola esquecida', ['quanto']], ['dia · anotado', ['id']], ['dia · contar a data', ['id']], ['dia · desfeito', ['ok']]])
    assert.deepEqual(Object.keys(R[nome]), l, nome);
  for (const [nome, status, code] of [
    ['a lista mudou', 409, 'LISTA_MUDOU'], ['só mostra', 409, 'SO_MOSTRA'], ['já aberta', 409, 'JA_ABERTA'], ['a data sem conta', 409, 'DATA_SEM_CONTA'], ['os ajustes, para a cozinha', 403, 'SO_A_GESTAO'],
  ])
    assert.deepEqual([R[`recusa · ${nome}`].status, R[`recusa · ${nome}`].corpo.code], [status, code], `recusa: ${nome}`);
  for (const [nome, de] of [['a lista mudou', 'presidente'], ['já aberta', 'gerente']]) assert.equal(q.listaDaRecusa(R[`recusa · ${nome}`].corpo.details).itens.length, R[`lista · ${de}`].itens.length, `${nome}: a lista de agora vem junto, só das lojas da pessoa`);
  for (const x of [undefined, null, {}, { lista: null }, { lista: { itens: [] } }]) assert.equal(q.listaDaRecusa(x), null, 'sem a lista, a tela relê');

  // ── O que nenhuma resposta traz: dinheiro (QP-13) e quem errou ──
  const campos = (v) => (v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [...(Array.isArray(v) ? [] : [k]), ...campos(x)]) : []);
  const todos = new Set(campos(R));
  for (const k of todos) assert.doesNotMatch(k, /^(valor|preco|custo|centavos|reais|total|quem|pessoa|colaborador|responsavel|autor)$/i, `nenhuma resposta traz "${k}"`);

  // ── A lista, com os números do servidor ──
  const fala = (x) => (typeof x === 'string' ? semNbsp(x) : JSON.parse(semNbsp(JSON.stringify(x))));
  const p = R['lista · presidente'];
  const doItem = (lista, nome) => lista.itens.find((i) => q.comALoja(i.nome, i.loja, lista.lojas) === nome);
  assert.deepEqual(q.faixaDasOrdens(q.paraAbrir(p), p.lojas), { titulo: '7 ordens para abrir', texto: 'A primeira começa às 16:15: Hambúrguer de 150 g, Loja Centro.', botao: 'Abrir as 7' }, 'a faixa');
  assert.equal(q.faixaDasOrdens(q.paraAbrir(R['lista · gerente']), R['lista · gerente'].lojas).texto, 'A primeira começa às 16:15: Molho da casa.', 'com uma loja só, a frase não diz qual');
  assert.deepEqual(q.faixaDasOrdens(q.paraAbrir(R['lista · falta a cebola']), p.lojas), { titulo: '1 ordem para abrir', texto: 'Começa às 16:25: Cebola caramelizada, Loja Centro.', botao: 'Abrir a ordem' }, 'uma só');
  assert.equal(q.faixaDasOrdens(q.paraAbrir(R['lista · tudo aberto']), p.lojas), null, 'com tudo aberto, a faixa sai');
  const semHora = q.paraAbrir(p).map((l) => ({ ...l, comecarAs: null, prontoAte: null }));
  assert.match(q.faixaDasOrdens(semHora, p.lojas).texto, /^Diga em "Ver a conta" até que horas/, 'sem a hora, a tela diz o que falta');
  assert.deepEqual(q.oQuePesa(p.lojas).map((x) => [x.titulo, fala(x.texto), x.naConta, !!x.contar]), [
    ['É sexta', 'Olho as últimas 8. Sem feriado, festa nem chuva, valem 5.', true, false],
    ['Previsão de chuva', 'Loja Centro: vende 10% a menos nesses dias. Medi 11 vezes. Loja Norte: vende 8% a mais nesses dias. Medi 11 vezes.', true, false],
    ['Amanhã, Dia dos Namorados', 'Loja Centro: só vi 1, e preciso de 3. Naquele dia, a loja vendeu 31% a mais.', false, true],
    ['Amanhã, Dia dos Namorados', 'Loja Norte: só vi 1, e preciso de 3. Naquele dia, a loja vendeu 12% a mais.', false, true],
  ], 'o que pesa hoje');
  assert.equal(new Set(q.oQuePesa(p.lojas).map((x) => x.chave)).size, 4, 'uma chave por linha (V102)');
  assert.equal(q.oQuePesa(R['lista · com a data de amanhã'].lojas).find((x) => x.contar?.mandou)?.naConta, true, 'a data que a pessoa mandou contar');
  // Com o ajuste desligado, o dia de chuva conta: a frase não diz que ficou de fora, e nada se oferece.
  const desligado = q.oQuePesa(R['lista · sem chuva, datas e freezer'].lojas);
  assert.deepEqual(desligado.map((x) => [x.titulo, x.contar]), [['É sexta', null], ['A chuva e as datas', null]], 'com o ajuste desligado');
  assert.match(desligado[0].texto, /Sem feriado nem festa, valem 6\.$/, 'e a semana sem falar em chuva');

  const linha = (nome, lista = p) => {
    const l = doItem(lista, nome);
    return [q.DA_SITUACAO[l.situacao].nome, q.oQueFazer(l), q.quandoComecar(l), q.oQueDeveSair(l, lista.lojas[0].hoje)].map(fala);
  };
  assert.deepEqual(linha('Hambúrguer de 150 g, Loja Centro'), ['Falta abrir', { texto: '115 unidades', forte: true, apoio: null }, { texto: '16:15', apoio: 'Pronto às 17:30' }, { texto: '120 unidades', apoio: 'Já tem 12 unidades' }], 'o hambúrguer');
  assert.deepEqual(linha('Brownie, Loja Norte')[0], 'Só mostra', 'o que erra mais não oferece');
  // Pouco histórico: nenhum número inventado, e o que saiu na semana passada no lugar.
  assert.deepEqual(linha('Costela desfiada, Loja Centro'), ['Ainda não dá', { texto: 'Não sei', forte: false, apoio: null }, { texto: '', apoio: null }, { texto: '', apoio: 'Na sexta, 04/06, saíram 7,3 kg' }], 'a costela');
  assert.deepEqual(linha('Filé de frango marinado, Loja Centro').slice(0, 2), ['Já tem pronto', { texto: 'Nada', forte: false, apoio: null }], 'o que está pronto dá');
  assert.deepEqual(linha('Molho da casa, Loja Centro').slice(0, 3), ['Ordem aberta', { texto: '10 kg', forte: true, apoio: null }, { texto: '16:10', apoio: 'Pronto às 17:00' }], 'a ordem já aberta mostra a quantidade dela');
  for (const nome of Object.keys(R).filter((n) => n.startsWith('lista · ')))
    for (const i of R[nome].itens) {
      assert.ok(i.situacao !== 'abrir' || (i.conta === 'oferece' && i.fazer > 0 && i.passo), `${nome}, ${i.nome}: só se oferece o item que ganhou`);
      assert.ok(i.situacao !== 'cedo' || (i.fazer === null && i.deveSair === null), `${nome}, ${i.nome}: "ainda não dá" não traz número`);
    }

  // ── A loja que começou agora e a que não abre ──
  const nova = R['lista · loja nova'].lojas[0];
  assert.equal(q.aindaNaoDaHoje(nova), 'Comecei a contar nesta loja em 31/05, e preciso de 3 sextas sem feriado, festa nem chuva. Só vi 1.', 'a loja nova');
  assert.match(q.aindaNaoDaHoje({ ...nova, chuvaEDatas: false }), /3 sextas sem feriado nem festa\./, 'e com o ajuste desligado');
  assert.equal(nova.sei.length, 7, 'os sete dias da semana');
  assert.equal(q.porqueFechada(R['lista · fechada hoje'].lojas[0]), 'Os horários dizem que a loja não abre hoje.', 'a loja fechada');
  assert.deepEqual(q.oQuePesa([nova, R['lista · fechada hoje'].lojas[0]]), [], 'as duas não têm o que pesar');

  // ── A conta de um item: as linhas fecham no "Fazer", e a frase do alto diz por que oferece ou não ──
  const it = (nome) => R[`item · ${nome}`];
  assert.deepEqual(q.linhasDaConta(it('burger-c')).map((x) => [x.nome, fala(x.valor)]), [
    ['A média das sextas', '134 unidades'], ['Previsão de chuva', '−14 unidades'], ['Folga de 5%', '+6 unidades'], ['Já tem pronto', '−12 unidades'], ['Fazer', '115 unidades'],
  ], 'a conta do hambúrguer');
  for (const nome of Object.keys(R).filter((n) => n.startsWith('item · '))) {
    const r = R[nome];
    const { conta: c, linha: l } = r;
    if (!c || l.fazer === null || l.fazer === 0 || !l.passo) continue;
    const soma = c.media + (c.chuva?.soma ?? 0) + (c.data?.soma ?? 0) + (c.folga?.soma ?? 0) - (c.tem ?? 0) - c.saiuHoje - c.aCaminho;
    // Sobe para o passo da receita: nunca abaixo do que falta, e nunca um passo inteiro acima.
    assert.ok(l.fazer >= soma - l.passo * 0.5 && l.fazer <= soma + l.passo * 1.5, `${nome}: a conta fecha (${soma} → ${l.fazer})`);
  }
  for (const [nome, titulo, texto] of [
    ['burger-c', 'Fazer 115 unidades', /^Começa às 16:15, para ficar pronto às 17:30\.$/], ['brownie-n', 'Só mostro', /^Neste item, repetir a semana passada erra menos do que esta conta\. Decida você\.$/],
    ['cebola-n', 'Só mostro', /^Este item está em teste até 17\/06\./], ['costela-c', 'Ainda não dá', /Preciso de 3 sextas sem feriado, festa nem chuva, e só vi 1\.$/],
    ['frango-c', 'Não precisa fazer', /^O que está pronto dá para hoje\.$/], ['molho-c', 'Ordem aberta', /^Foi aberta às \d\d:\d\d\. São 10 kg/], ['grande, o feijão', 'Só mostro', /^A receita rende em porções, e o estoque deste item é em kg\./],
    ['grande, o molho', 'Fazer 13.580,5 kg', /^Diga abaixo até que horas/],
  ]) {
    const topo = fala(q.topoDaConta(it(nome)));
    assert.equal(topo.titulo, titulo, `${nome}: o título`);
    assert.match(topo.texto, texto, `${nome}: o texto`);
  }
  const dias = q.osDiasDaConta(it('burger-c'));
  assert.equal(fala(dias.barras.map((b) => b.texto).join(', ')), '149 unidades, 126 unidades, 123 unidades, 145 unidades, 129 unidades', 'os dias que contaram');
  assert.deepEqual(dias.completei, ['Em 14/05, até as 21:40 costuma sair 88% do dia. Completei o resto.'], 'o dia em que acabou cedo');
  assert.equal(dias.fora, 'De fora: 28/05 (Emenda do feriado), 30/04 (Tinha previsão de chuva) e 23/04 (São Jorge).', 'e os que ficaram de fora, com o motivo');
  assert.equal(q.quantoDemora(it('burger-c')), '1 hora e 12 minutos para esta quantidade. Medi em 3 ordens.', 'quanto demora');
  assert.match(q.quantoDemora(it('loja nova')), /^Ainda não medi\. Preciso de 3 ordens/, 'sem medir, não inventa');
  assert.equal(q.quantoErra(it('burger-c').prova), 'Nos últimos 60 dias, 10%. Repetir a semana passada erra 14%.', 'os dois erros');
  assert.deepEqual(['oferece', 'mostra', 'vivo', 'cedo'].map((s) => [it('burger-c'), it('brownie-n'), it('cebola-n'), it('costela-c')].find((r) => r.linha.conta === s) && s), ['oferece', 'mostra', 'vivo', 'cedo'], 'um item de cada');
  assert.deepEqual([it('burger-c'), it('brownie-n'), it('cebola-n'), it('costela-c')].map((r) => q.topoDoAcerto(r).titulo), ['Oferece a ordem', 'Só mostra', 'Em teste', 'Ainda não dá'], 'e a frase de cada um');
  assert.match(fala(q.porQueErra(it('brownie-n'))).join(' '), /^Este item vem crescendo: perto de 12\/04 saíam 12 unidades por dia, e agora saem 15 unidades\..*4 semanas, ela erraria 12%\. Melhora, e ainda perde\.$/, 'por que erra no brownie');

  // ── O previsto e o real ──
  assert.deepEqual(['presidente', 'gerente', 'nenhum item'].map((n) => q.comoFoiOntem(R[`previsto · ${n}`].ontem)), [
    'Errei até 10% em 5 de 12 itens. Fugiram da conta:', 'Errei até 10% em 5 de 6 itens. Fugiram da conta:', 'Ontem não deu para comparar: a loja não abriu, ou nenhum item tinha conta.',
  ], 'ontem');
  const [fugiu] = R['previsto · presidente'].ontem.fugiram;
  assert.deepEqual([fugiu.nome, q.quantoFugiu(fugiu), fala(q.previEPrecisou(fugiu, fugiu.unidade))], ['Batata cortada', '+14%', 'Previ 15,8 kg, e a loja precisou de 18,3 kg. Acabou às 22:20.'], 'o que fugiu');
  assert.deepEqual([[{ parte: null, lado: null, previsto: 0, precisou: 0 }], [{ parte: null, lado: null, previsto: 3, precisou: 0 }], [{ parte: 0.001, lado: 1, previsto: 3, precisou: 3 }], [{ parte: 0.18, lado: -1, previsto: 3, precisou: 2 }]].map(([d]) => q.quantoFugiu(d)), ['Certo', 'Nada saiu', '0%', '−18%'], 'os cantos');

  // ── O que se diz depois de abrir ──
  for (const [nome, abriu, ja] of [['uma não abriu', '6 ordens abertas.', null], ['a que faltava', 'Ordem aberta.', null], ['abertas', '7 ordens abertas.', null], ['já estavam', null, /^Já estavam abertas: Hambúrguer de 150 g, Loja Centro \(115 unidades\), .* e Batata cortada, Loja Norte \(25 kg\)\.$/]]) {
    const r = fala(q.comoFicaram(R[`ordens · ${nome}`], R['lista · presidente'].lojas));
    assert.equal(r.abriu, abriu, nome);
    if (ja) assert.match(r.jaEstavam, ja, nome);
    else assert.equal(r.jaEstavam, null, nome);
  }

  // ── A quantidade que se escreve e a que se lê ──
  for (const [texto, unidade, zero, vale] of [
    ['115', 'un', false, 115], ['5,5', 'kg', false, 5.5], ['0', 'kg', true, 0], ['0', 'kg', false, null], ['', 'kg', true, null], ['1,5', 'unidade', false, null], ['abc', 'kg', false, null], ['-3', 'kg', false, null],
  ])
    assert.equal(q.quantidadeEscrita(texto, unidade, zero).valor ?? null, vale, `"${texto}" em ${unidade}`);
  assert.deepEqual([q.quantidade(1, 'un'), q.quantidade(20, 'UN.'), q.quantidade(5.6, 'KG'), q.quantidade(2, 'garrafa'), q.quantoVai(0.15, 'kg'), q.quantoVai(1.5, 'L')].map(fala), ['1 unidade', '20 unidades', '5,6 kg', '2 garrafas', '150 g', '1,5 L'], 'a unidade por extenso');
  for (const v of [0, 1, 95070, 13580.5, 0.864]) assert.equal(q.quantidadeEscrita(q.noCampo(v), 'kg', true).valor, v, `ida e volta de ${v}`);

  // ── Os ajustes: só o que mudou ──
  const lidos = R['ajustes · presidente'].valores;
  const naTela = q.ajustesNaTela(lidos);
  assert.deepEqual(naTela, { prontaAs: '14:00', chuvaEDatas: true, folga: 'item', freezer: true, gerenteRecebe: true, presidenteRecebe: 'semana' }, 'os de fábrica na tela');
  assert.deepEqual(q.corpoDosAjustes({ ...naTela, gerenteRecebe: false, presidenteRecebe: 'lista' }, ['gerenteRecebe', 'presidenteRecebe']), { gerenteRecebe: false, presidenteRecebe: 'lista' }, 'quem recebe');
  assert.deepEqual(Object.keys(q.O_QUE_RECEBE), [...q.PRESIDENTE_RECEBE], 'cada escolha do presidente tem o nome dela');
  assert.deepEqual(q.corpoDosAjustes({ ...naTela, folga: '15', prontaAs: '11:00' }, ['folga', 'prontaAs']), { prontaAs: '11:00', folga: 15 }, 'dois mudaram');
  assert.deepEqual(q.corpoDosAjustes({ ...naTela, chuvaEDatas: false }, ['chuvaEDatas', 'folga']), { chuvaEDatas: false, folga: null }, 'desligar, e voltar à de cada item');
  assert.deepEqual(q.corpoDosAjustes(naTela, []), {}, 'nada mudou');
  assert.deepEqual([R['ajustes · presidente'].podeMudar, R['ajustes · gerente'].podeMudar], [true, false], 'quem muda');

  // ── V100 e V158: cada chamada, com a rota e só os campos do DTO dela ──
  const par = { loja: 'l1', item: 'i1' };
  await conferirAsChamadas({
    casos: [
      [() => lerPreparoDisponivel(), 'GET /quanto-preparar/disponivel', null, []],
      [() => apiPreparo.lista(), 'GET /quanto-preparar', null, []],
      [() => apiPreparo.item('l1', 'i1'), 'GET /quanto-preparar/item', 'LinhaDto', []],
      [() => apiPreparo.previstoEReal(), 'GET /quanto-preparar/previsto-e-real', null, []],
      [() => apiPreparo.abrir([{ ...par, fazer: 5, quantidade: 6, nome: 'x' }]), 'POST /quanto-preparar/ordens', 'AbrirOrdensDto', []],
      [() => apiPreparo.abrirUma({ ...par, quantidade: 6, motivo: 'Outro motivo', soHoje: false, nome: 'x' }), 'POST /quanto-preparar/ordem', 'AbrirUmaDto', []],
      [() => apiPreparo.tem('l1', 'i1', null), 'POST /quanto-preparar/tem', 'OQueTemDto', []],
      [() => apiPreparo.mudarItem({ ...par, prontoAte: '17:30' }), 'PUT /quanto-preparar/item', 'MudarItemDto', ['prontoAte']],
      [() => apiPreparo.mudarItem({ ...par, folga: null }), 'PUT /quanto-preparar/item', 'MudarItemDto', ['folga']],
      [() => apiPreparo.mudarItem({ ...par, pacote: 2 }), 'PUT /quanto-preparar/item', 'MudarItemDto', ['pacote']],
      [() => apiPreparo.anotarDia({ loja: 'l1', dia: '2027-06-10', tipo: 'fora', motivo: 'Promoção' }), 'POST /quanto-preparar/dias', 'DiaDaLojaDto', ['motivo']],
      [() => apiPreparo.anotarDia({ loja: 'l1', dia: '2027-06-10', tipo: 'acabou', item: 'i1', hora: '21:40' }), 'POST /quanto-preparar/dias', 'DiaDaLojaDto', ['item', 'hora']],
      [() => apiPreparo.anotarDia({ loja: 'l1', dia: '2027-06-12', tipo: 'contar' }), 'POST /quanto-preparar/dias', 'DiaDaLojaDto', []],
      [() => apiPreparo.desfazerDia('d1'), 'DELETE /quanto-preparar/dias/:id', null, []],
      [() => apiPreparo.ajustes(), 'GET /quanto-preparar/ajustes', null, []],
      [() => apiPreparo.salvarAjustes({ prontaAs: '11:00', folga: null }), 'PUT /quanto-preparar/ajustes', 'AjustesDoPreparoDto', ['prontaAs', 'folga']],
    ],
    rotas: rotasDe(servico('preparo.controller.ts')),
    dtos: dtosDe(dto),
    cliente: apiPreparo,
    nomeDoCliente: 'apiPreparo',
  });
  // Cada ordem da lista leva os quatro campos da porta, e nenhum a mais.
  let ordens;
  globalThis.fetch = async (_url, o) => {
    ordens = JSON.parse(o.body).itens;
    return { json: async () => ({}) };
  };
  await apiPreparo.abrir(q.paraAbrir(p).map((l) => ({ ...l, quantidade: l.fazer })));
  assert.deepEqual([ordens.length, ordenada(Object.keys(ordens[0]))], [7, ['fazer', 'item', 'loja', 'quantidade']], 'as ordens que vão');

  // ── As recusas, os textos e os nomes que a tela cita (V65) ──
  const pasta = join(front, 'components', 'preparo');
  const telas = [...readdirSync(pasta).map((a) => join(pasta, a)), lib, join(front, 'lib', 'api-quanto-preparar.ts')];
  const doServidor = arquivosDe(porta).map(ler).join('\n');
  assert.ok(conferirAsRecusas(telas, doServidor) >= q.PEDE_RELER.size, 'os códigos que a tela trata');
  conferirOsTextos(telas, (texto, nome) => {
    assert.doesNotMatch(texto, /R\$/, `${nome}: nenhum valor em reais nesta fase`);
  });
  const pagina = ler(join(front, 'app', 'ordens-producao', 'page.tsx'));
  assert.ok(temNoMenu('Estoque') && ler(join(front, 'components', 'estoque', 'produto-form.tsx')).includes('>Feito na loja'), 'o campo que o quadro vazio cita');
  assert.ok(pagina.includes('Nova ordem</Button>') && pagina.includes("label: 'Ordens'"), 'e o botão que a gaveta cita');
  // Sem a chave, nada das partes novas aparece: cada uma está atrás de `comPreparo`.
  for (const nome of ['PreparoDeHoje', 'OPrevistoEOReal', 'AjustesDoPreparo']) assert.match(pagina, new RegExp(`\\{comPreparo && parte === '\\w+' && <${nome} `), `${nome} só com a chave`);
  for (const nome of ['preparo', 'previsto', 'ajustes']) assert.match(pagina, new RegExp(`\\(comPreparo[^?\\n]*\\? \\[\\{ key: '${nome}'`), `a parte ${nome} só com a chave`);

  console.log(`check:quanto-preparar OK (${quantas()} respostas comparadas com os tipos da tela)`);
} finally {
  fim();
}
