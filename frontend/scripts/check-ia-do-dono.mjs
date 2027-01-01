// Confere "A sua IA" (`src/lib/ia-do-dono.ts`, `api-ia-do-dono.ts`, as telas de `src/components/ia-do-dono/` e a página `/autorizar-ia`; protótipo
// `regem-ia-do-dono`, fase VI3, mig 655): as listas e as frases da tela contra as da porta (V74), cada resposta gravada do serviço contra o tipo que a
// tela lê (ERR-1919), cada chamada contra a rota e os campos que o serviço aceita (V158), os caminhos de menu (V65), e o que não pode existir:
// segredo no arquivo das respostas, a parte nova com a porta fechada, e a volta do login para um endereço de fora.
// Uso: npm run check:ia-do-dono
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  arquivosDe, comparador, compararComOsTipos, conferirAsChamadas, conferirAsRecusas, conferirOsCaminhos, conferirOsTextos, front, ler, listaDe, modulos, moduloDoServidor, ordenada, osModulos,
  respostasGravadas, rotasDe, temNoMenu, uniaoDe,
} from './porta-da-tela.mjs';

const porta = join(modulos, 'ia-do-dono');
const naPorta = (nome) => join(porta, nome);
const { abrir, fim } = osModulos('ia-do-dono', 'dia-especial', 'api-ia-do-dono', 'api-lucro', 'gorjeta', 'totais-do-relatorio', 'volta-autorizacao');
const doServidor = moduloDoServidor();

try {
  const lib = join(front, 'lib', 'ia-do-dono.ts');
  const cliente = join(front, 'lib', 'api-ia-do-dono.ts');
  const pasta = join(front, 'components', 'ia-do-dono');
  const c = await abrir('ia-do-dono');
  const { apiIaDoDono: api } = await abrir('api-ia-do-dono');
  // A mesma soma de dias do servidor, sem o relógio dele.
  const DATAS = 'export const somarDias = (dia, n) => { const d = new Date(`${dia}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };';
  const S = await doServidor.abrir(naPorta('ligacao.contas.ts'), { '../../common/data': DATAS });
  const L = await doServidor.abrir(naPorta('consulta.contas.ts'), { '../../common/horario-da-data': 'export const diaCurto = (d) => d; export const diaDaSemanaDe = () => 0;' });
  const servico = ler(naPorta('ligacoes.service.ts'));

  // ── V74: as listas e as frases da tela são as da porta ──
  for (const nome of ['IAS', 'NOME_DA_IA', 'ASSUNTOS', 'PODE', 'ASSUNTOS_DE_INICIO', 'NUNCA', 'VALE_DIAS', 'LIMITES_POR_HORA']) assert.deepEqual(c[nome], S[nome], nome);
  for (const nome of ['NAO', 'FORA', 'NOME_DO_ASSUNTO']) assert.deepEqual(c[nome], L[nome], nome);
  assert.deepEqual(ordenada(c.SITUACOES_DAS_LIGACOES.map((s) => s.id)), ordenada(uniaoDe(naPorta('ligacao.contas.ts'), 'SituacaoDaLigacao')), 'as situações da ligação');
  assert.deepEqual(ordenada(c.SITUACOES_DAS_CONSULTAS.map((s) => s.id)), ordenada(uniaoDe(naPorta('consulta.contas.ts'), 'SituacaoDaConsulta')), 'as situações da consulta');
  assert.deepEqual([...c.CAMPOS_DO_PEDIDO], listaDe(naPorta('autorizacao.service.ts'), 'CAMPOS_DO_PEDIDO'), 'os campos do pedido da IA');
  const gaveta = ler(join(pasta, 'dialogos.tsx'));
  for (const porque of listaDe(naPorta('ligacoes.service.ts'), 'PORQUES')) assert.ok(gaveta.includes(`'${porque}'`), `o motivo "${porque}" está na tela`);
  for (const ate of ['2027-08-17', '2027-08-10', '2028-02-28']) for (const dias of c.VALE_DIAS) assert.equal(c.ateDepoisDeRenovar(ate, dias, '2027-08-16'), S.ateDepoisDeRenovar(ate, dias, '2027-08-16'), `renovar ${ate} por ${dias}`);

  // ── ERR-1919: cada resposta gravada cabe inteira no tipo que a tela lê ──
  const R = Object.fromEntries(Object.entries(respostasGravadas('ia-do-dono-respostas.json')).filter(([nome]) => !/^(cartão|leem|pedido|google|deixar) · /.test(nome)));
  const { sobraram, quantas } = compararComOsTipos(
    R,
    [
      [/^quadro · gerente/, 'QuadroDoGerente'], [/^quadro · /, 'QuadroDoPresidente'], [/^consultas · /, 'ConsultasDaTela'], [/^autorizar · o pedido/, 'AutorizacaoNaTela'], [/^feito · ajustou/, 'AjusteDaIa'],
      // Estas têm a conferência delas logo abaixo.
      [/^(feito|autorizar) · /, null, () => []],
    ],
    comparador(lib),
  );
  assert.deepEqual(sobraram, [], 'as respostas que ninguém comparou com um tipo');
  const campos = (nome) => ordenada(Object.keys(R[nome]));
  for (const [nome, l] of [
    ['feito · ligou', ['id', 'endereco', 'repetida', 'ate']], ['feito · já estava ligada', ['id', 'endereco', 'repetida', 'ate']], ['feito · mudou', ['id', 'assuntos', 'versao']], ['feito · renovou', ['id', 'ate', 'versao']],
    ['feito · religou', ['id', 'versao', 'ligarDeNovo']], ['feito · religou, e autoriza de novo', ['id', 'versao', 'ligarDeNovo']], ['feito · desligou', ['id', 'desligada']], ['feito · pediu', ['pedido', 'repetido']],
    ['feito · agora não', ['id', 'situacao']], ['autorizar · sim', ['irPara']], ['autorizar · não', ['irPara']],
  ])
    assert.deepEqual(campos(nome), ordenada(l), nome);
  assert.deepEqual([R['feito · já estava ligada'].endereco, R['feito · já estava ligada'].repetida], [null, true], 'o endereço vem uma vez só');
  assert.deepEqual([R['feito · religou'].ligarDeNovo, R['feito · religou, e autoriza de novo'].ligarDeNovo], [false, true], 'só a que parou pelo código autoriza de novo');
  for (const [nome, status, code] of [
    ['PIN errado', 403, 'PIN_ERRADO'], ['a tela está velha', 409, 'VERSAO_DE_ANTES'], ['os ajustes mudaram', 409, 'VERSAO_DE_ANTES'], ['o pedido não vale', 400, 'PEDIDO_NAO_VALE'], ['a ligação é de outra pessoa', 403, 'LIGACAO_DE_OUTRA_PESSOA'],
    ['a ligação está parada', 409, 'LIGACAO_PARADA'],
  ])
    assert.deepEqual([R[`recusa · ${nome}`].status, R[`recusa · ${nome}`].corpo.code], [status, code], `recusa: ${nome}`);
  assert.equal(R['recusa · a porta fechada'].status, 404, 'a porta fechada responde "não existe"');
  // O arquivo das respostas é público: nem o endereço de uma ligação, nem um código de entrada.
  assert.doesNotMatch(JSON.stringify(R), /conector\/(?!endereco-de-exemplo)|code=(?!codigo-de-exemplo)|[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/, 'sem segredo no arquivo');

  // ── O que a tela diz de cada situação ──
  const presidente = R['quadro · presidente'];
  assert.deepEqual(ordenada(new Set(presidente.ligacoes.map((l) => l.situacao))), ordenada(c.SITUACOES_DAS_LIGACOES.map((s) => s.id)), 'as cinco situações estão no quadro');
  const parada = presidente.ligacoes.find((l) => l.parou?.por === 'limite');
  const { hoje } = presidente;
  assert.match(c.oQuePede(parada, hoje).texto, /^Parei hoje, às \d{2}:\d{2}: 61 consultas em uma hora\.$/, 'a que parou pelo limite');
  assert.match(c.topoDaLigacao(parada, hoje).texto, /O limite era 60\.$/);
  const peloCodigo = presidente.ligacoes.find((l) => l.parou?.por === 'codigo');
  assert.match(c.oQuePede(peloCodigo, hoje).texto, /um código de entrada foi usado duas vezes\.$/, 'e a que parou pelo código');
  assert.notDeepEqual(c.oQuePodeSer('codigo'), c.oQuePodeSer('limite'), 'cada parada com a sua causa');
  assert.equal(c.oQuePede(presidente.ligacoes.find((l) => l.situacao === 'vencendo'), hoje).acao, 'renovar');
  for (const l of presidente.ligacoes) assert.equal(!!c.oQuePede(l, hoje), ['parada', 'vencendo'].includes(l.situacao), `${l.situacao}: só pede quem precisa da pessoa`);
  assert.equal(c.quando({ dia: '2027-08-15', hora: '03:12' }, '2027-08-16'), 'Domingo, 15/08, às 03:12');
  assert.deepEqual([c.venceEm('2027-08-16', '2027-08-16'), c.venceEm('2027-08-17', '2027-08-16')], ['Vence hoje', 'Vence em 1 dia']);
  assert.equal(c.oQueVe(['estoque', 'vendas', 'contas']), 'Vendas, estoque e contas a pagar');
  const itens = Object.keys(R).filter((x) => x.startsWith('consultas')).flatMap((x) => R[x].itens);
  for (const situacao of c.SITUACOES_DAS_CONSULTAS) assert.ok(itens.some((i) => i.situacao === situacao.id), `há uma consulta "${situacao.aba}"`);
  for (const i of itens) {
    const { titulo, texto } = c.topoDaConsulta(i);
    assert.ok(titulo && texto && !/\{loja\}|undefined|null/.test(titulo + texto), `${i.titulo}: ${titulo}`);
    assert.equal(i.situacao === 'nao', i.motivo !== null, `${i.titulo}: só a recusada tem motivo`);
  }
  // O que ela leu nunca traz o iFood: ele fica de fora, e a tela diz.
  assert.ok(itens.some((i) => i.fora.includes('ifood')), 'a venda do iFood ficou de fora de alguma');
  for (const i of itens) assert.doesNotMatch(JSON.stringify(i.saiu), /ifood/i, `${i.titulo}: o iFood não saiu`);

  // ── A página de autorizar ──
  assert.deepEqual(c.pedidoDoEndereco('?client_id=a&state=b&state=c&outro=d'), { client_id: 'a', state: ['b', 'c'] }, 'o repetido vai como lista, e o que não é do pedido não vai');
  const guardado = new Map();
  globalThis.window = globalThis;
  globalThis.sessionStorage = { getItem: (k) => guardado.get(k) ?? null, setItem: (k, v) => void guardado.set(k, v), removeItem: (k) => void guardado.delete(k) };
  const volta = await abrir('volta-autorizacao');
  const espera = (caminho) => {
    guardado.clear();
    volta.guardarVoltaAutorizacao(caminho);
    return [volta.voltaAutorizacao(), volta.quemEsperaAutorizacao()];
  };
  assert.deepEqual(espera('/autorizar-ia?client_id=x'), ['/autorizar-ia?client_id=x', 'a sua IA'], 'depois de entrar, volta para o pedido da IA');
  assert.deepEqual(espera('/integracoes/autorizar?cliente=liame&x=1'), ['/integracoes/autorizar?cliente=liame&x=1', 'o Liame'], 'e o do Liame segue como antes');
  for (const torto of ['https://exemplo.com/autorizar-ia?x=1', '//exemplo.com/autorizar-ia?x', '/painel', '/autorizar-ia', '/autorizar-iaX?x', `/autorizar-ia?${'x'.repeat(9000)}`]) assert.deepEqual(espera(torto), [null, null], `${torto.slice(0, 40)}: não volta`);
  const pagina = ler(join(front, 'app', 'autorizar-ia', 'page.tsx'));
  assert.match(pagina, /index: false/, 'a página de autorizar fica fora das buscas');
  assert.match(pagina, /no-referrer/, 'e não conta o endereço dela a ninguém');

  // ── V158: cada chamada existe na porta e leva só o que o serviço lê, com tudo o que ele exige ──
  const B = '/ia-do-dono';
  const doPedido = Object.fromEntries(c.CAMPOS_DO_PEDIDO.map((k) => [k, 'x']));
  const todos = (nomes) => Object.fromEntries(nomes.map((k) => [k, true]));
  const casos = [
    [() => api.quadro().catch(() => null), `GET ${B}`, null, []],
    [() => api.pin().catch(() => null), `GET ${B}`, null, []],
    [() => api.consultas({ situacao: '', ligacao: '', busca: ' ', pagina: 1 }).catch(() => null), `GET ${B}/consultas`, { situacao: false, ligacao: false, busca: false, pagina: false }, []],
    [() => api.consultas({ situacao: 'nao', ligacao: 'l1', busca: 'pão', pagina: 2 }).catch(() => null), `GET ${B}/consultas`, { situacao: false, ligacao: false, busca: false, pagina: false }, ['situacao', 'ligacao', 'busca', 'pagina']],
    [() => api.criar({ id: 'u', ia: 'claude', pessoaId: 'p', assuntos: ['vendas'], entendi: true, pin: '1' }), `POST ${B}/ligacoes`, todos(['id', 'ia', 'pessoaId', 'assuntos', 'entendi', 'pin']), []],
    [() => api.mudar('l1', { assuntos: ['vendas'], versao: 1, pin: '1' }), `PATCH ${B}/ligacoes/:id`, todos(['assuntos', 'versao', 'pin']), []],
    [() => api.renovar('l1', { versao: 1, pin: '1' }), `POST ${B}/ligacoes/:id/renovar`, todos(['versao', 'pin']), []],
    [() => api.religar('l1', { porque: null, versao: 1, pin: '1' }), `POST ${B}/ligacoes/:id/religar`, { porque: false, versao: true, pin: true }, []],
    [() => api.religar('l1', { porque: 'pergunta', versao: 1, pin: '1' }), `POST ${B}/ligacoes/:id/religar`, { porque: false, versao: true, pin: true }, ['porque']],
    [() => api.desligar('l1'), `POST ${B}/ligacoes/:id/desligar`, null, []],
    [() => api.ajustar({ valeDias: 90, limiteHora: 60, venda99: false, versao: 0 }), `PATCH ${B}/ajustes`, { ...todos(['valeDias', 'limiteHora', 'venda99', 'versao']), pin: false }, []],
    [() => api.ajustar({ valeDias: 90, limiteHora: 60, venda99: true, versao: 0, pin: '1' }), `PATCH ${B}/ajustes`, { ...todos(['valeDias', 'limiteHora', 'venda99', 'versao']), pin: false }, ['pin']],
    [() => api.pedir('claude'), `POST ${B}/pedidos`, { ia: true }, []],
    [() => api.agoraNao('p1'), `POST ${B}/pedidos/:id/agora-nao`, null, []],
    [() => api.lerPedido(doPedido), `POST ${B}/autorizar/ler`, todos(c.CAMPOS_DO_PEDIDO), []],
    [() => api.responder(doPedido, 'nao'), `POST ${B}/autorizar`, todos([...c.CAMPOS_DO_PEDIDO, 'resposta']), []],
  ];
  const rotas = rotasDe(naPorta('ia-do-dono.controller.ts'));
  await conferirAsChamadas({ casos, rotas, dtos: {}, cliente: api, nomeDoCliente: 'api' });
  const lidos = (metodo) => [...(/lerCorpo\(dto, \[([^\]]*)\]\)/.exec(servico.slice(servico.search(new RegExp(`\\n {2}async ${metodo}\\(`))))?.[1] ?? '').matchAll(/'(\w+)'/g)].map(([, k]) => k);
  for (const [metodo, l] of [['criar', ['id', 'ia', 'pessoaId', 'assuntos', 'entendi', 'pin']], ['mudar', ['assuntos', 'versao', 'pin']], ['renovar', ['versao', 'pin']], ['religar', ['porque', 'versao', 'pin']], ['ajustar', ['valeDias', 'limiteHora', 'venda99', 'versao', 'pin']], ['pedir', ['ia']]])
    assert.deepEqual(ordenada(lidos(metodo)), ordenada(l), `os campos de ${metodo}`);
  assert.match(ler(naPorta('tela.service.ts')), /lerCorpo\(consulta, \['situacao', 'ligacao', 'busca', 'pagina'\]\)/, 'os campos das consultas');

  // ── Os arquivos das telas ──
  const telas = [lib, cliente, join(front, 'app', 'autorizar-ia', 'page.tsx'), ...readdirSync(pasta).map((x) => join(pasta, x))];
  const doModulo = arquivosDe(porta);
  const textoDoServidor = [...doModulo, join(modulos, 'mister', 'mister-aprovacao.service.ts')].map(ler).join('\n');
  const recusas = conferirAsRecusas(telas, textoDoServidor);
  for (const code of c.PEDE_RELER) assert.ok(new RegExp(`'${code}'`).test(textoDoServidor), `o servidor manda ${code}`);
  conferirOsTextos(telas, (texto, nome) => {
    // Aberta por um endereço que outra pessoa pode mandar: nada do que vem de fora vira HTML nem endereço de saída sem o servidor.
    assert.doesNotMatch(texto, /dangerouslySetInnerHTML/, `${nome}: nada de fora vira HTML`);
  });
  const caminhos = conferirOsCaminhos([...telas, ...doModulo]);
  assert.ok(caminhos >= 3, `achei os caminhos citados (${caminhos})`);
  assert.ok(ler(join(pasta, 'o-que-ela-leu.tsx')).includes('Relatórios › Relatórios de vendas') && temNoMenu('Relatórios de vendas'), 'onde está o total completo');

  // ── A porta fechada: o menu do gerente não muda, e a tela do presidente segue a de antes ──
  assert.match(ler(join(modulos, 'modulo', 'modulo.service.ts')), /user\.categoria === 'gerente' && iaDoDonoAberta\(\)\) out\.ia_do_dono = true/, 'a chave é a que o servidor manda');
  assert.match(ler(join(front, 'components', 'app-shell', 'shell.tsx')), /label: 'Aplicativos conectados'[^\n]*soLigado: 'ia_do_dono'/, 'e o menu do gerente a lê');

  console.log(`check:ia-do-dono ok (${casos.length} chamadas contra ${rotas.length} rotas, ${quantas()} respostas do servidor, ${recusas} recusas, ${caminhos} caminhos de menu)`);
} finally {
  fim();
  doServidor.fim();
}
