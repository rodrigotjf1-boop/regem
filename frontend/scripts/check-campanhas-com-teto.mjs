// Confere as abas "Propostas" e "Resultados" de Delivery › Marketing (`src/lib/campanhas-com-teto.ts`, `api-campanhas-com-teto.ts` e as telas de
// `src/components/marketing/teto/`; protótipo `regem-campanhas-e-vagas`, mig 650): as listas da tela contra as da porta (V74), cada resposta gravada
// do serviço contra o tipo que a tela lê (ERR-1919), cada chamada contra a rota e o DTO dela (V100, V158), as frases com os números do servidor, os
// caminhos de menu (V65), e o que não pode existir: dinheiro na resposta do gerente, promessa de mexer no anúncio, e a aba com a peça desligada.
// Uso: npm run check:campanhas-com-teto
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  arquivosDe, comparador, compararComOsTipos, conferirAsChamadas, conferirAsRecusas, conferirOsCaminhos, conferirOsTextos, dtosDe, front, ler, listaDe, modulos, ordenada, osModulos,
  respostasGravadas, rotasDe, semNbsp, uniaoDe,
} from './porta-da-tela.mjs';

const porta = join(modulos, 'campanhas-com-teto');
const { abrir, fim } = osModulos('campanhas-com-teto', 'api-campanhas-com-teto', 'api-lucro', 'conciliacao', 'gorjeta', 'totais-do-relatorio');

try {
  const lib = join(front, 'lib', 'campanhas-com-teto.ts');
  const cliente = join(front, 'lib', 'api-campanhas-com-teto.ts');
  const c = await abrir('campanhas-com-teto');
  const { apiCampanhasComTeto: api } = await abrir('api-campanhas-com-teto');
  const R = respostasGravadas('campanhas-com-teto-respostas.json');
  const servico = (nome) => join(porta, nome);
  const dto = servico(join('dto', 'campanhas.dto.ts'));
  const DTOS = dtosDe(dto);

  // ── V74: as listas da tela são as da porta ──
  for (const [daTela, daPorta, arquivo] of [
    ['SituacaoDaCampanha', 'Situacao', 'propostas.leitura.ts'], ['MotivoDaProposta', 'Motivo', 'proposta.montagem.ts'], ['RegraDaLei', 'RegraDaLei', 'o-que-a-lei-nao-deixa.ts'],
    ['Veredito', 'Veredito', 'campanhas.contas.ts'], ['MotivoDoNao', 'MotivoDoNao', 'decidir.service.ts'],
  ])
    assert.deepEqual(ordenada(uniaoDe(lib, daTela)), ordenada(uniaoDe(servico(arquivo), daPorta)), daTela);
  assert.deepEqual(ordenada(c.SITUACOES.map((s) => s.sit)), ordenada(uniaoDe(lib, 'SituacaoDaCampanha')), 'a tela filtra por todas as situações');
  assert.deepEqual(ordenada(c.MOTIVOS_DO_NAO.map((m) => m.motivo)), ordenada(uniaoDe(lib, 'MotivoDoNao')), 'e oferece todos os motivos');
  assert.deepEqual(ordenada(Object.keys(c.VEREDITO)), ordenada(uniaoDe(lib, 'Veredito')), 'cada veredito tem o nome dele');
  assert.deepEqual([...c.DIAS_COMUNS].map(String), listaDe(servico('campanhas.contas.ts'), 'DIAS_COMUNS'), 'os dias que se comparam');
  const semPropor = Object.fromEntries([...(/DIAS_SEM_PROPOR[^=]*= \{([^}]+)\}/.exec(ler(servico('decidir.service.ts'))) ?? [])[1].matchAll(/(\w+): (\d+)/g)].map(([, m, n]) => [m, Number(n)]));
  for (const { motivo, depois } of c.MOTIVOS_DO_NAO) assert.ok(motivo === 'hora' ? /semana que vem/.test(depois) : depois.includes(`por ${semPropor[motivo]} dias`), `o que acontece depois de ${motivo}`);
  assert.equal(c.LETRAS_NO_MAXIMO, Number(/LETRAS_DA_MENSAGEM = (\d+)/.exec(ler(servico('proposta.montagem.ts')))[1]), 'o tamanho da mensagem');
  const daPorta = ler(dto).replace(/_/g, '');
  assert.deepEqual([c.TETO_MINIMO, c.TETO_MAXIMO], /IsInt\(OTETO\) @Min\((\d+), OTETO\) @Max\((\d+), OTETO\)/.exec(daPorta).slice(1).map(Number), 'o menor e o maior teto');
  assert.ok(ler(dto).includes(`@MinLength(${c.LETRAS_NO_MINIMO}, O_TEXTO)`), 'e o mínimo de letras');
  const dosAjustes = ler(join(front, 'components', 'marketing', 'teto', 'ajustes-das-campanhas.tsx'));
  for (const campo of ['porSemana', 'pctSemReceber']) {
    const naPorta = new RegExp(`@IsIn\\(\\[([^\\]]+)\\][^\\n]*\\) ${campo}\\?`).exec(ler(dto))[1];
    assert.ok(dosAjustes.includes(`opcoes: [${naPorta}]`), `as opções de ${campo}`);
  }
  // O preço publicado é o do servidor: a tela só o repete.
  assert.ok(ler(join(modulos, 'whatsapp', 'whatsapp-gasto.ts')).includes(`marketing: ${c.PRECO_DA_MENSAGEM.replace(',', '.')},`), 'o preço da mensagem de oferta');

  // ── ERR-1919: cada resposta gravada do serviço cabe inteira no tipo que a tela lê, sem faltar nem sobrar campo ──
  const doCliente = comparador(cliente);
  const { conferir, sobraram, quantas } = compararComOsTipos(
    R,
    [
      [/^tela · /, 'TelaDasPropostas'],
      [/^campanha · /, 'CampanhaAberta'],
      [/^resultados · /, 'TelaDosResultados'],
      // Estas têm a conferência delas mais abaixo.
      [/^(PIN|conferir|feito|falha) · /, null, () => []],
    ],
    comparador(lib),
  );
  assert.deepEqual(sobraram, [], 'as respostas que ninguém comparou com um tipo');
  for (const nome of ['a lei deixa', 'a lei segura', 'peça cuidado']) conferir(`conferir · ${nome}`, R[`conferir · ${nome}`], 'OQueALeiDiz', doCliente);
  for (const nome of ['o texto', 'usou', 'o preço novo']) conferir(`feito · ${nome}`, R[`feito · ${nome}`], 'TextoGuardado', doCliente);
  const campos = (nome) => ordenada(Object.keys(R[`feito · ${nome}`]));
  for (const [nome, l] of [
    ['mandada', ['marcada', 'id', 'quantos', 'saiEm', 'versao']], ['desistiu', ['desmarcada']], ['agora não', ['guardado', 'volta']], ['o gerente pediu esta', ['pedida', 'por']],
    ['o gerente pediu uma', ['id', 'numero']], ['os ajustes', ['versao', 'porSemana', 'pctSemReceber']], ['o teto', ['teto', 'versao']], ['pediu o modelo', ['whatsapp']],
  ])
    assert.deepEqual(campos(nome), ordenada(l), `feito: ${nome}`);
  for (const [nome, status, code] of [
    ['a lei segurou na aba Campanhas', 409, 'CAMPANHA_SEGURADA'], ['a lei não deixa', 409, 'CAMPANHA_SEGURADA'], ['PIN errado', 403, 'PIN_ERRADO'], ['a campanha mudou', 409, 'PROPOSTA_MUDOU'],
    ['os ajustes mudaram', 409, 'AJUSTES_MUDARAM'], ['o preço mudou', 409, 'PRECO_MUDOU'], ['o prato saiu do cardápio', 409, 'PRATO_FORA'],
  ])
    assert.deepEqual([R[`recusa · ${nome}`].status, R[`recusa · ${nome}`].corpo.code], [status, code], `recusa: ${nome}`);
  // A recusa da lei traz o texto que dá para mandar e a norma; a da aba Campanhas, também a segurada que ficou guardada.
  assert.deepEqual(ordenada(Object.keys(R['recusa · a lei não deixa'].corpo.details)), ['como', 'lei', 'motivo', 'trecho', 'troca'], 'o que vem com a recusa da lei');
  assert.ok(R['recusa · a lei segurou na aba Campanhas'].corpo.details.id, 'e o id dela, para a tela abrir');

  // ── O gerente não recebe dinheiro: nem o teto, nem o custo, nem a receita ──
  const DINHEIRO = /^(custo|teto|sobrou|conta|anuncio|media|vizinhos|porDia|centavos|gasto|verba|preco|deixa)$/;
  const comDinheiro = (v, onde = '') => (v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [...(DINHEIRO.test(k) ? [`${onde}.${k}`] : []), ...comDinheiro(x, `${onde}.${k}`)]) : []);
  const doGerente = Object.keys(R).filter((nome) => /gerente$/.test(nome) && !nome.startsWith('feito'));
  assert.ok(doGerente.length >= 10, `achei as respostas do gerente (${doGerente.length})`);
  for (const nome of doGerente) assert.deepEqual(comDinheiro(R[nome]), [], `${nome}: sem dinheiro`);
  assert.ok(comDinheiro(R['tela · presidente']).length > 10, 'e as do presidente têm');

  // ── As frases, com os números do servidor ──
  const p = R['tela · presidente'];
  const g = R['tela · gerente'];
  const fala = (x) => semNbsp(x);
  const [terca, batata, maes] = ['terca', 'batata', 'maes'].map((n) => R[`campanha · ${n}`]);
  assert.deepEqual(c.naOrdem(p.campanhas).map((x) => x.sit), ['pedir', 'pedir', 'pedir', 'segurada', 'segurada', 'segurada', 'marcada', 'mandada'], 'o que pede alguém vem primeiro');
  assert.deepEqual(c.oQuePede(p).map((x) => x.nome).slice(0, 3), ['A terça fraca', 'Batata: vai sobrar', 'Dia das Mães'], 'e pela data');
  assert.deepEqual([c.celulaQuando(terca, p.hoje), c.celulaCusto(terca, true)].map((x) => (typeof x === 'string' ? fala(x) : x)), [{ linha: 'Amanhã, terça, 13/04', apoio: 'Às 17:30' }, 'R$ 64,34'], 'a linha da terça');
  assert.equal(c.celulaCusto(g.campanhas[0], false), 'Só o presidente vê', 'o custo, para o gerente');
  assert.equal(c.celulaCusto(R['campanha · sorteio'], true), 'Nada', 'a segurada não gasta');
  assert.equal(fala(c.comAsPropostas(p)), 'Com as 2 propostas de abril, sobram R$ 23,46.', 'só as que saem no mês');
  assert.equal(c.quadroDoPorque(terca, p.hoje).frase, 'Há 6 semanas, a terça da Loja Centro vende 35% menos que a segunda, a quarta e a quinta.', 'o motivo em números');
  assert.deepEqual(c.quadroDoPorque(batata, p.hoje).pares.map((x) => fala(x.valor)), ['62 kg', '6 kg', 'Domingo, 18/04', '20 kg'], 'a sobra do estoque');
  assert.match(c.porQueAgora(maes, p.hoje), /^Dia das Mães é domingo, 09\/05\. Faltam 27 dias\. Nas últimas 2 vezes, a loja vendeu 40% a mais\.$/, 'a data');
  assert.equal(c.quadroDoPorque(R['campanha · terca, gerente'], p.hoje).frase, c.quadroDoPorque(terca, p.hoje).frase, 'o gerente lê o mesmo motivo');
  assert.equal(c.quadroDoPorque(R['campanha · terca, gerente'], p.hoje).fraco.porDia, undefined, 'sem as médias');
  for (const x of [terca, batata, maes]) {
    const { combinam, sairam, semIdade, oferta, naoCabem, controle, recebem } = x.quem;
    assert.equal(combinam - sairam - semIdade - oferta - naoCabem - controle, recebem, `${x.nome}: a conta de quem recebe fecha`);
    assert.equal(c.linhasDeQuemRecebe(x).at(-1).valor, `${recebem} pessoas`, 'e a última linha é a de quem recebe');
  }
  assert.deepEqual([c.comQuantosSePaga(terca.conta), c.comQuantosSePaga({ sePagaCom: null, mensagens: 10 }), c.comQuantosSePaga({ sePagaCom: null, mensagens: 0 })], ['6 pedidos a mais', 'Ainda não sei', 'A mensagem não é cobrada'], 'com quantos se paga');
  assert.equal(terca.conta.cabe, p.teto.cabe, 'o que ainda cabe é o mesmo no quadro e na gaveta');
  assert.equal(p.teto.partes.reduce((t, x) => t + x.centavos, 0), p.teto.saiu + p.teto.marcado, 'as partes somam o que o teto diz');

  // ── O preço que mudou: a mesma frase na lista, no quadro e na gaveta, e a que não saiu pede uma resposta ──
  const comPreco = (nome) => R[`tela · ${nome}`].campanhas[0];
  const passou = (de, para) => `Praça Duplo passou de R$ ${de} para R$ ${para}`;
  for (const [nome, sit, recado, noQuadro] of [
    ['o preço mudou', 'pedir', passou('29,90', '31,90'), passou('29,90', '31,90')], ['marcada com o preço velho', 'marcada', passou('31,90', '33,90'), null],
    ['não saiu', 'nao_saiu', passou('31,90', '33,90'), `Não saiu: ${passou('31,90', '33,90')}`], ['parou no meio', 'mandada', `Parou no meio: ${passou('33,90', '34,50')}`, null],
    ['de novo na espera', 'pedir', 'null', '22 pessoas, R$ 7,08'],
  ]) {
    const x = comPreco(nome);
    assert.deepEqual([x.sit, fala(c.recadoDoPreco(x))], [sit, recado], nome);
    assert.deepEqual(c.oQuePede(R[`tela · ${nome}`]).map((y) => fala(c.fraseDoPedido(y, true))), noQuadro ? [noQuadro] : [], `${nome}: o que pede uma resposta`);
  }
  assert.equal(c.oQueMudou(R['campanha · o prato saiu do cardápio'].mudou), 'Praça Duplo não está à venda no cardápio digital agora', 'o prato que saiu');
  assert.deepEqual([c.celulaQuantos(comPreco('não saiu')), c.celulaCusto(comPreco('não saiu'), true)], ['Ninguém recebeu', 'Nada'], 'a que não saiu não gastou');
  assert.equal(c.estadoDasPropostas(R['tela · não saiu']).tipo, 'normal', 'com ela na tela, há o que decidir');

  // ── O que a aba diz no alto ──
  for (const [nome, tipo] of [
    ['presidente', 'normal'], ['sem teto', 'sem_teto'], ['sem teto, gerente', 'sem_teto'], ['primeira vez', 'primeira'], ['nada a propor', 'nada'], ['não deu para montar', 'falhou'], ['o teto chegou', 'chegou'],
    ['o teto chegou, gerente', 'chegou'],
  ])
    assert.equal(c.estadoDasPropostas(R[`tela · ${nome}`]).tipo, tipo, nome);
  assert.deepEqual(c.estadoDasPropostas(R['tela · o teto chegou']), { tipo: 'chegou', mes: 'abril', volta: '01/05' }, 'quando volta');
  for (const [nome, botao] of [['sem o número', null], ['sem o modelo', 'Pedir a aprovação'], ['o modelo em análise', 'Ver se já respondeu']]) assert.equal(c.oQueFaltaParaSair(R[`tela · ${nome}`].whatsapp).botao, botao, nome);
  assert.equal(c.oQueFaltaParaSair(p.whatsapp), null, 'com tudo ligado, nada falta');

  // ── O que se digita ──
  for (const [opcao, outro, vale] of [['30000', '', 30_000], ['sem', '', null], ['', '', undefined], ['outro', '', undefined], ['outro', '9.99', undefined], ['outro', '10.00', 1000], ['outro', '100000.00', 10_000_000], ['outro', '100000.01', undefined], ['outro', '350.50', 35_050]])
    assert.equal(c.tetoEscolhido(opcao, outro), vale, `o teto "${opcao}" "${outro}"`);
  assert.equal(c.oQueMudaComOTeto(p, 60_000), null, 'o teto maior não aperta nada');
  assert.match(fala(c.oQueMudaComOTeto(p, 10_000)), /^Já saíram R\$ 122,13 este mês\. Com este teto, nada mais sai até 01\/05\.$/, 'o que já passou');
  assert.match(fala(c.oQueMudaComOTeto(p, 15_000)), /sai só até o teto\.$/, 'o que está marcado');
  assert.match(c.oQueMudaComOTeto(p, null), /sem limite/, 'sem teto');
  for (const [texto, vale] of [['curto', false], ['dez letras', true], ['x'.repeat(300), true], ['x'.repeat(301), false], [`  ${'x'.repeat(300)}  `, true]]) assert.equal(c.cabeNaMensagem(texto), vale, `${texto.length} letras`);
  assert.deepEqual(c.comOTrecho('Sexta tem chope em dobro', 'chope'), { antes: 'Sexta tem ', trecho: 'chope', depois: ' em dobro' }, 'o trecho marcado');
  assert.deepEqual(c.comOTrecho('Sexta tem chope', 'cerveja'), { antes: 'Sexta tem chope', trecho: '', depois: '' }, 'sem achar, o texto inteiro');
  for (const nome of ['sorteio', 'pressa', 'chope']) assert.ok(c.comOTrecho(R[`campanha · ${nome}`].mensagem, R[`campanha · ${nome}`].lei.trecho).trecho, `${nome}: o trecho está na mensagem`);

  // ── Os resultados ──
  const r = R['resultados · presidente'];
  assert.match(c.fraseDasJuntas(r.juntas), /^São 113 pessoas sem a mensagem, somando as 4 campanhas\. Já dá para decidir\.$/, 'com gente bastante');
  assert.match(c.fraseDasJuntas(R['resultados · gerente'].juntas), /é só uma pista\.$/, 'com pouca gente, é só uma pista');
  const { deixa, lojas } = r.anuncio;
  const [insta, google] = lojas[0].anuncios;
  assert.deepEqual([insta, google].map((a) => c.estadoDoAnuncio(a, deixa.centavos)), ['caro', 'bem'], 'o que custa mais do que traz');
  assert.equal(fala(c.custoDoPedidoEscrito(insta, deixa)), 'Cada pedido custou R$ 15,00. Um pedido de Praça Duplo deixa R$ 11,51.', 'com os dois números');
  assert.deepEqual([insta, google].map((a) => fala(c.fimDaVerba(a, r.hoje))), ['A verba acaba no sábado, 24/04, antes do fim.', 'Vão sobrar R$ 60,00 no fim.'], 'o fim da verba');
  for (const a of R['resultados · o resumo velho'].anuncio.lojas[0].anuncios) assert.equal(c.fimDaVerba(a, r.hoje), null, 'com o resumo velho, não se diz o fim');

  // ── V100 e V158: cada chamada do cliente existe na porta e leva só o que o DTO lê, com tudo o que ele exige ──
  const rotas = rotasDe(servico('campanhas-com-teto.controller.ts'));
  const P = '/campanhas-com-teto';
  const casos = [
    [() => api.tela(), `GET ${P}`, null, []],
    [() => api.uma('c1'), `GET ${P}/:id`, null, []],
    [() => api.resultados(), `GET ${P}/resultados`, null, []],
    [() => api.pin(), `GET ${P}/aprovacao`, null, []],
    [() => api.mudarOTeto({ versao: 1, centavos: null, pin: '1' }), `POST ${P}/teto`, 'TetoDto', []],
    [() => api.salvarAjustes(1, {}), `POST ${P}/ajustes`, 'AjustesDto', []],
    [() => api.salvarAjustes(1, { porSemana: 2, pctSemReceber: 20 }), `POST ${P}/ajustes`, 'AjustesDto', ['porSemana', 'pctSemReceber']],
    [() => api.pedirOModelo(), `POST ${P}/modelo`, null, []],
    [() => api.montar(), `POST ${P}/montar`, null, []],
    [() => api.conferir('x'), `POST ${P}/conferir`, 'ConferirDto', []],
    [() => api.pedirNova({ pedido: 'u', texto: 'x' }), `POST ${P}/pedir`, 'PedirDto', []],
    [() => api.pedirNova({ pedido: 'u', texto: 'x', lojaId: 'l1' }), `POST ${P}/pedir`, 'PedirDto', ['lojaId']],
    [() => api.mandar('c1', { pedido: 'u', versao: 1, quantos: 3, frase: 'enviar 1', pin: '1' }), `POST ${P}/:id/mandar`, 'MandarDto', []],
    [() => api.desistir('c1', 1), `POST ${P}/:id/desistir`, 'VersaoDto', []],
    [() => api.mudarOTexto('c1', 1, 'x'), `POST ${P}/:id/texto`, 'TextoDto', []],
    [() => api.agoraNao('c1', 1, 'hora'), `POST ${P}/:id/agora-nao`, 'AgoraNaoDto', []],
    [() => api.usar('c1', 1), `POST ${P}/:id/usar`, 'VersaoDto', []],
    [() => api.usarOPreco('c1', 1, 3190), `POST ${P}/:id/preco`, 'PrecoDto', []],
    [() => api.pedirEsta('c1'), `POST ${P}/:id/pedir`, null, []],
  ];
  await conferirAsChamadas({ casos, rotas, dtos: DTOS, cliente: api, nomeDoCliente: 'api' });

  // ── Os arquivos das telas ──
  const pasta = join(front, 'components', 'marketing', 'teto');
  const telas = [lib, cliente, ...readdirSync(pasta).map((x) => join(pasta, x))];
  const doModulo = [...arquivosDe(porta), dto];
  // O toque repetido responde pela mesma peça das respostas às avaliações.
  const recusas = conferirAsRecusas(telas, [...doModulo, join(modulos, 'avaliacoes-resposta', 'avaliacoes.comum.ts')].map(ler).join('\n'));
  assert.ok(recusas >= 5, `achei os códigos que a tela trata (${recusas})`);
  conferirOsTextos(telas, (texto, nome) => {
    // O anúncio é só lido: nada aqui promete pausar, criar ou mudar a verba dele.
    assert.doesNotMatch(texto, /(Pausar|Trocar|Baixar|Mudar) (o|a) (anúncio|verba)( agora)?<|(vou|já) (pausei|pausar) o anúncio/i, `${nome}: nada mexe no anúncio`);
    // O sorteio e a pressa só aparecem como o que foi segurado.
    assert.doesNotMatch(texto, /[Cc]oncorra a/, `${nome}: nenhum texto pronto com sorteio`);
  });
  const pagina = ler(join(front, 'app', 'marketing', 'page.tsx'));
  assert.ok(pagina.includes("const abas = tetoOk ? (['propostas', ...abasDeSempre, 'resultados'] as const) : abasDeSempre;"), 'sem a chave, as abas são as de sempre');
  assert.match(pagina, /CHAVE_DO_TETO/, 'a do recurso');
  assert.equal(c.CHAVE_DO_TETO, 'campanhas_com_teto', 'a chave da tela');
  assert.match(ler(join(modulos, 'modulo', 'modulo.service.ts')), /campanhas_com_teto/, 'é a que o servidor manda');
  const caminhos = conferirOsCaminhos([...telas, ...doModulo]);
  assert.ok(caminhos >= 3, `achei os caminhos citados (${caminhos})`);

  console.log(`check:campanhas-com-teto ok (${casos.length} chamadas contra ${rotas.length} rotas, ${quantas()} respostas do servidor, ${recusas} recusas, ${caminhos} caminhos de menu)`);
} finally {
  fim();
}
