// Confere a parte "Salão" (`src/lib/regras-do-salao.ts`, `api-regras-do-salao.ts`, as telas de `src/components/salao/`) e o aviso na hora de lançar
// (`src/lib/aviso-da-conta.ts`; protótipo `regem-salao-e-treino`, migs 649 e 658): as listas da tela contra as da porta (V74), cada resposta gravada
// do serviço contra o tipo que a tela lê (ERR-1919), cada chamada contra a rota e o DTO dela (V100, V158), o que se digita, só o que mudou indo à
// porta (V16), as faixas do alto, os caminhos de menu dos textos (V65), e o que não pode existir: valor em reais na resposta do gerente, promessa
// de mexer na conta ou na Escala, e o aviso que muda a tela de lançar com a peça desligada.
// Uso: npm run check:salao
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  arquivosDe, comparador, compararComOsTipos, conferirAsChamadas, conferirAsRecusas, conferirOsCaminhos, conferirOsTextos, dtosDe, front, ler, listaDe, modulos, ordenada, osModulos,
  respostasGravadas, rotasDe, semNbsp, temNoMenu, uniaoDe,
} from './porta-da-tela.mjs';

const porta = join(modulos, 'regras-do-salao');
const doAviso = join(modulos, 'aviso-da-conta');
const comum = join(modulos, '..', 'common', 'aviso-da-conta.ts');
const { abrir, fim } = osModulos('regras-do-salao', 'api-regras-do-salao', 'aviso-da-conta', 'conciliacao', 'api-cozinha', 'contagem-leitura', 'fila-do-aparelho', 'cozinha', 'leitura-com-aba-visivel');

try {
  const lib = join(front, 'lib', 'regras-do-salao.ts');
  const s = await abrir('regras-do-salao');
  const { apiSalao } = await abrir('api-regras-do-salao');
  const a = await abrir('aviso-da-conta');
  const R = respostasGravadas('regras-do-salao-respostas.json');
  const contas = join(porta, 'contas-do-salao.ts');
  const dto = join(porta, 'dto', 'salao.dto.ts');
  const DTOS = dtosDe(dto);

  // ── V74: as listas da tela são as da porta ──
  const nomesDaLista = (nome) => {
    const [, dentro] = new RegExp(`${nome} = \\[([\\s\\S]*?)\\n\\]`).exec(ler(contas)) ?? [];
    return [...(dentro ?? '').matchAll(/id: '(\w+)', nome: '([^']+)'/g)].map(([, id, nome2]) => ({ id, nome: nome2 }));
  };
  assert.deepEqual(s.O_QUE_FAZ, nomesDaLista('O_QUE_A_LOJA_FAZ'), 'o que a loja faz, com as mesmas palavras');
  assert.deepEqual(ordenada(uniaoDe(lib, 'Faz')), ordenada(s.O_QUE_FAZ.map((x) => x.id)), 'o tipo do que a loja faz');
  for (const tipo of ['SituacaoDaPlaca', 'SituacaoDoCurso', 'SituacaoDaCobranca']) assert.deepEqual(ordenada(uniaoDe(lib, tipo)), ordenada(uniaoDe(contas, tipo)), tipo);
  assert.deepEqual(ordenada(s.SITUACOES_DA_PLACA), ordenada(uniaoDe(contas, 'SituacaoDaPlaca')), 'a tela filtra por todas as situações da placa');
  assert.deepEqual(ordenada(s.SITUACOES_DA_COBRANCA), ordenada(uniaoDe(contas, 'SituacaoDaCobranca')), 'e por todas as da cobrança');
  assert.deepEqual(ordenada(uniaoDe(lib, 'TipoDeCobranca')), ordenada(listaDe(contas, 'TIPOS_DE_COBRANCA')), 'os tipos de cobrança');
  assert.deepEqual(s.O_QUE_O_ITEM_E.map((x) => x.v), listaDe(contas, 'MARCAS_DO_ITEM'), 'o que um item pode ser');
  assert.deepEqual([...a.COBRANCAS_COM_AVISO], listaDe(comum, 'COBRANCAS_COM_AVISO'), 'as cobranças de que a tela de lançar avisa');
  /** As opções de cada ajuste, na tela e no DTO. */
  const dosAjustes = ler(join(front, 'components', 'salao', 'ajustes-do-salao.tsx'));
  const opcoesDaTela = (campo) => {
    const [, dentro] = new RegExp(`id: '${campo}'[\\s\\S]*?opcoes: \\[([^\\]]*)\\]`).exec(dosAjustes) ?? [];
    return [...(dentro ?? '').matchAll(/v: '([^']+)'/g)].map((m) => m[1]).concat(/v: '/.test(dentro ?? '') ? [] : [...(dentro ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]));
  };
  for (const campo of ['fotoMeses', 'listaDaNoite', 'baixarSom', 'recolherVaranda']) {
    const [, naPorta] = new RegExp(`@IsIn\\(\\[([^\\]]+)\\][^\\n]*\\) ${campo}\\?`).exec(ler(dto)) ?? [];
    assert.deepEqual(opcoesDaTela(campo), (naPorta ?? '').split(',').map((x) => x.trim().replace(/'/g, '')), `as opções de ${campo}`);
  }

  // ── ERR-1919: cada resposta gravada do serviço cabe inteira no tipo que a tela lê, sem faltar nem sobrar campo ──
  const { conferir, sobraram, quantas } = compararComOsTipos(
    R,
    [
      [/^(aba|respostas) · /, 'AbaDoSalao'],
      [/^(placa|foto) · /, 'GavetaDaPlaca'],
      [/^noite · (desmarcada|não teve show)$/, null, () => []],
      [/^noite · /, 'GavetaDaNoite'],
      [/^pessoa · /, 'PessoaDoSalao'],
      [/^cobranças · /, 'AbaDasCobrancas'],
      [/^ajustes · /, 'AjustesDoSalao'],
      // Estas têm a conferência delas mais abaixo.
      [/^(falha|aviso) · /, null, () => []],
    ],
    comparador(lib),
  );
  assert.deepEqual(sobraram, [], 'as respostas que ninguém comparou com um tipo');
  for (const nome of ['noite · desmarcada', 'noite · não teve show']) assert.deepEqual(R[nome], { feito: true }, nome);
  // O 409 dos ajustes traz os de agora, no mesmo formato da leitura.
  assert.deepEqual([R['recusa · os ajustes mudaram'].status, R['recusa · os ajustes mudaram'].corpo.code, Object.keys(R['recusa · os ajustes mudaram'].corpo.details)], [409, 'MUDOU', ['ajustes']], 'o que vem com a recusa');
  conferir('recusa · os ajustes mudaram', R['recusa · os ajustes mudaram'].corpo.details.ajustes, 'AjustesDoSalao');
  for (const [nome, status, code] of [
    ['as respostas mudaram', 409, 'MUDOU_NO_MEIO'], ['a foto mudou', 409, 'MUDOU_NO_MEIO'], ['a noite mudou', 409, 'MUDOU_NO_MEIO'], ['a cobrança mudou', 409, 'MUDOU_NO_MEIO'], ['os itens mudaram', 409, 'MUDOU_NO_MEIO'],
    ['já tem show nesse dia', 409, 'NOITE_REPETIDA'], ['o show fora do horário', 400, 'HORAS_NAO_BATEM'], ['a noite não está mais marcada', 404, 'NOITE_NAO_ENCONTRADA'],
  ])
    assert.deepEqual([R[`recusa · ${nome}`].status, R[`recusa · ${nome}`].corpo.code], [status, code], `recusa: ${nome}`);

  // ── O gerente não recebe valor nenhum das cobranças, nem pode mudar os ajustes ──
  const doGerente = R['cobranças · gerente'];
  assert.ok(doGerente.cobrancas.length >= 5 && !doGerente.presidente, 'achei as cobranças do gerente');
  for (const c of doGerente.cobrancas) assert.deepEqual([c.aMais, c.precos, c.lojaId], [null, null, doGerente.lojas[0].id], `${c.nome}: sem valor, e só da loja dele`);
  assert.deepEqual([doGerente.lojas.length, doGerente.lojas[0].resumo.aMais], [1, null], 'nem a soma');
  assert.doesNotMatch(semNbsp(s.faixaDasCobrancas(doGerente).titulo + s.faixaDasCobrancas(doGerente).texto), /R\$/, 'a faixa do gerente sem reais');
  assert.equal(R['ajustes · gerente'].podeMudar, false, 'os ajustes do gerente são só leitura');

  // ── As faixas do alto ──
  const faixa = (nome) => s.faixaDoSalao(R[nome]);
  assert.deepEqual(faixa('aba · show amanhã'), { tom: 'critico', titulo: 'Amanhã tem show na Loja Centro, e faltam três coisas', texto: s.faixaDoSalao(R['aba · show amanhã']).texto }, 'o show que está chegando vem primeiro');
  assert.match(faixa('aba · show amanhã').texto, /^Placa do couvert na entrada; .*quem conta as pessoas na porta\.$/, 'com o que falta, em uma frase');
  assert.match(faixa('aba · show amanhã, gerente').titulo, /^Amanhã tem show, e faltam três coisas$/, 'com uma loja só, sem o nome dela');
  assert.match(faixa('aba · sem show').titulo, /^Faltam \d+ avisos, em 2 lojas$/, 'sem show chegando, o que falta e onde');
  assert.deepEqual(faixa('aba · tudo no lugar'), { tom: 'ok', titulo: 'Tudo no lugar', texto: 'Cada placa tem a foto em dia.' }, 'tudo em dia');
  assert.equal(faixa('aba · primeira vez'), null, 'antes de contar, nada se afirma');
  const naTela = (l) => R['aba · sem show'].placas.filter((p) => l.includes(p.situacao)).length;
  assert.equal(s.placasQuePedem(R['aba · sem show']).length, Math.min(s.PEDIDOS_NO_QUADRO, naTela(['falta', 'trocar', 'foto'])), 'o quadro tem as primeiras que pedem algo');
  assert.ok(!s.placasQuePedem(R['aba · sem show']).some((p) => p.situacao === 'conferindo'), 'e nunca a que a DMS está conferindo');
  const presidente = s.faixaDasCobrancas(R['cobranças · presidente']);
  const soma = R['cobranças · presidente'].lojas.reduce((t, l) => t + l.resumo.aMais, 0);
  assert.equal(semNbsp(presidente.titulo), semNbsp(`${s.emReais(soma)} cobrados sem a regra deixar`), 'as duas lojas somadas');
  for (const l of R['cobranças · presidente'].lojas) assert.ok(presidente.texto.includes(`${l.nome}: ${s.emReais(l.resumo.aMais)}`), `com a parte da ${l.nome}`);
  assert.equal(s.faixaDasCobrancas(R['cobranças · nada ainda']), null, 'sem cobrança, sem faixa');
  assert.equal(s.itensParaDizer(R['cobranças · nada ainda'].lojas[0]).filter((x) => x.parece).length, 3, 'os três nomes que lembram uma cobrança');

  // ── O que se digita e o que vai à porta ──
  for (const [escrito, lido] of [['', null], ['  ', null], ['120', 120], [' 80 ', 80], ['50000', 50_000], ['50001', undefined], ['0', undefined], ['-3', undefined], ['12,5', undefined], ['1.200', undefined], ['cem', undefined], ['1e3', undefined]])
    assert.equal(s.lotacaoEscrita(escrito), lido, `lotação "${escrito}"`);
  const daLoja = R['respostas · a Loja Centro contou'].lojas.find((l) => l.contou);
  assert.deepEqual(s.corpoDasRespostas(s.formularioDasRespostas(daLoja)), { ...daLoja.respostas, lotacao: daLoja.lotacao, reformaEm: daLoja.reformaEm }, 'abertas e gravadas sem mudar, vão as mesmas');
  assert.deepEqual(s.corpoDasRespostas(s.formularioDasRespostas({ respostas: null, lotacao: null, reformaEm: null })), { bebida: false, musica: false, varanda: false, quilo: false, ingresso: false, lotacao: null, reformaEm: null }, 'a primeira vez começa sem nada marcado');
  const deAmanha = R['noite · amanhã'];
  const f = s.formularioDaNoite(deAmanha);
  assert.deepEqual([s.noitePronta(f), s.horasDaNoite(f)], [true, { tocaDe: '20:00', tocaAte: '23:00', abre: '18:00', fecha: '01:00', couvert: 1200 }], 'a noite aberta e gravada sem mudar');
  for (const [mudou, pronta] of [[{}, true], [{ dia: '' }, false], [{ tocaAte: '' }, false], [{ couvert: '' }, false], [{ couvert: '0.00' }, false], [{ couvert: '10000.00' }, true], [{ couvert: '10000.01' }, false], [{ comCouvert: false, couvert: '' }, true]])
    assert.equal(s.noitePronta({ ...f, ...mudou }), pronta, `a noite ${JSON.stringify(mudou)}`);
  assert.equal(s.horasDaNoite({ ...f, comCouvert: false }).couvert, null, 'sem couvert, nenhum valor vai');
  const itens = [{ id: 'x', tipo: '' }, { id: 'y', tipo: 'couvert' }, { id: 'z', tipo: 'nada' }];
  assert.deepEqual(s.itensMudados(itens, { x: 'multa', y: 'couvert', z: '' }), [{ id: 'x', tipo: 'multa' }, { id: 'z', tipo: null }], 'só o que mudou, e a marca tirada vai nula');
  assert.deepEqual(s.itensMudados(itens, {}), [], 'sem mexer, nada vai');
  const ajustes = R['ajustes · centro'];
  const valores = s.ajustesNaTela(ajustes);
  assert.deepEqual(s.corpoDosAjustes({ ...valores, fotoMeses: '6' }, ['fotoMeses']), { fotoMeses: 6 }, 'os meses vão como número');
  assert.deepEqual(s.corpoDosAjustes(valores, Object.keys(valores)), Object.fromEntries(Object.keys(valores).map((k) => [k, ajustes[k]])), 'cada ajuste volta igual ao que veio');

  // ── O aviso na hora de lançar ──
  const { couvert, minima, multa, costela } = R['aviso · os itens'];
  const ligado = a.lerAviso(R['aviso · ligado']);
  assert.deepEqual([couvert, minima, multa, costela].map((id) => a.avisoDoProduto(ligado, id)), ['couvert', 'minima', 'multa', null], 'só os itens que a loja marcou');
  assert.deepEqual([couvert, multa].map((id) => a.avisoDoProduto(a.lerAviso(R['aviso · com show hoje']), id)), [null, 'multa'], 'na noite com show, o couvert passa');
  for (const v of [R['aviso · desligado'], null, undefined, [], {}, 'ok', { ligado: true }, { ligado: 'true', regras: R['aviso · ligado'].regras, noite: '2027-01-19' }, { ...R['aviso · ligado'], regras: {} }])
    assert.equal(a.lerAviso(v), null, `desligado ou fora do formato, a tela não muda: ${JSON.stringify(v)?.slice(0, 40)}`);
  assert.equal(a.avisoDoProduto(null, couvert), null, 'e nenhum item avisa');
  // A regra que venceu só para o couvert: o item dele deixa de avisar, e os outros seguem.
  const { couvert: _semEla, ...outras } = R['aviso · ligado'].regras;
  assert.deepEqual([couvert, multa].map((id) => a.avisoDoProduto(a.lerAviso({ ...R['aviso · ligado'], regras: outras }), id)), [null, 'multa'], 'sem a regra, o item não avisa');
  assert.equal(a.avisosParaMandar([null, undefined]), undefined, 'sem aviso, o corpo da venda fica o de sempre');
  assert.deepEqual(a.avisosParaMandar([{ cobranca: 'balcao', motivo: 'O cliente quis pagar' }, null, { cobranca: 'balcao', motivo: 'Foi atendido na mesa' }]), [{ cobranca: 'balcao', motivo: 'Foi atendido na mesa' }], 'um motivo por cobrança');
  assert.ok(ler(join(porta, 'cobrancas-pg.teste-spec.ts')).includes(`'${a.TEM_SHOW}'`), 'o motivo "Tem show hoje" é o que a prova do servidor usa');

  assert.deepEqual(rotasDe(join(doAviso, 'aviso-da-conta.controller.ts')), ['GET /aviso-da-conta'], 'e só tem a leitura');
  assert.match(ler(join(front, 'lib', 'api.ts')), /avisoDaConta: \(\) => req\('\/aviso-da-conta'\)/, 'a chamada dela');

  // ── V100 e V158: cada chamada do cliente existe na porta e leva só o que o DTO lê, com tudo o que ele exige ──
  const rotas = rotasDe(join(porta, 'salao.controller.ts'));
  const P = '/regras-do-salao';
  const [loja, id, versao] = ['l1', 'u-1', 1];
  const respostas = s.corpoDasRespostas(s.formularioDasRespostas(daLoja));
  const horas = s.horasDaNoite(f);
  const casos = [
    [() => apiSalao.aba(), `GET ${P}`, null, []],
    [() => apiSalao.responder({ lojaId: loja, versao, ...respostas }), `POST ${P}/respostas`, 'RespostasDaLojaDto', []],
    [() => apiSalao.placa('codigo', loja), `GET ${P}/placas/:placa`, 'DaLojaDto', []],
    [() => apiSalao.arte('codigo', loja), `GET ${P}/placas/:placa/arte.pdf`, 'DaLojaDto', []],
    [() => apiSalao.porFoto('codigo', { lojaId: loja, id, fotoRef: 'https://x/y.jpg' }), `POST ${P}/placas/:placa/foto`, 'FotoDaPlacaDto', []],
    [() => apiSalao.fotoVelha('f1', { lojaId: loja, motivo: 'Rasgou' }), `POST ${P}/fotos/:id/velha`, 'FotoVelhaDto', []],
    [() => apiSalao.tirarFoto('f1', { lojaId: loja }), `POST ${P}/fotos/:id/tirar`, 'DaLojaDto', []],
    [() => apiSalao.marcarNoite({ lojaId: loja, id, dia: '2027-01-20', ...horas }), `POST ${P}/noites`, 'NoiteNovaDto', []],
    [() => apiSalao.noite('n1', loja), `GET ${P}/noites/:id`, 'DaLojaDto', []],
    [() => apiSalao.mudarNoite('n1', { lojaId: loja, versao, ...horas }), `POST ${P}/noites/:id`, 'NoiteMudadaDto', []],
    [() => apiSalao.naPorta('n1', { lojaId: loja, versao, pessoaId: null }), `POST ${P}/noites/:id/na-porta`, 'NaPortaDto', []],
    [() => apiSalao.desmarcar('n1', { lojaId: loja, versao, naoTeve: false }), `POST ${P}/noites/:id/desmarcar`, 'DesmarcarDto', []],
    [() => apiSalao.pessoa('p1', loja), `GET ${P}/pessoas/:id`, 'DaLojaDto', []],
    [() => apiSalao.anotarCurso('p1', { lojaId: loja, id, dia: '2027-01-18' }), `POST ${P}/pessoas/:id/curso`, 'CursoDto', []],
    [() => apiSalao.desfazerCurso('c1', { lojaId: loja }), `POST ${P}/cursos/:id/desfazer`, 'DaLojaDto', []],
    [() => apiSalao.cobrancas(), `GET ${P}/cobrancas`, null, []],
    [() => apiSalao.decidir({ lojaId: loja, id, tipo: 'multa', chave: 'x', ate: null, situacao: 'resolvida' }), `POST ${P}/cobrancas`, 'DecisaoDto', []],
    [() => apiSalao.decidir({ lojaId: loja, id, tipo: 'multa', chave: 'x', ate: null, situacao: 'naoera', motivo: 'Era outra coisa' }), `POST ${P}/cobrancas`, 'DecisaoDto', ['motivo']],
    [() => apiSalao.desfazerDecisao('d1', { lojaId: loja }), `POST ${P}/cobrancas/:id/desfazer`, 'DaLojaDto', []],
    [() => apiSalao.dizerItens({ lojaId: loja, versao, itens: [{ id: 'i1', tipo: 'couvert' }] }), `POST ${P}/itens`, 'ItensDto', []],
    [() => apiSalao.ajustes(), `GET ${P}/ajustes`, null, []],
    [() => apiSalao.ajustes(loja), `GET ${P}/ajustes`, 'LerDaLojaDto', ['lojaId']],
    [() => apiSalao.mudarAjustes({ lojaId: loja, versao, ...s.corpoDosAjustes(valores, Object.keys(valores)) }), `POST ${P}/ajustes`, 'AjustesDoSalaoDto', Object.keys(valores)],
  ];
  await conferirAsChamadas({ casos, rotas, dtos: DTOS, cliente: apiSalao, nomeDoCliente: 'apiSalao', param: /:(id|placa)/g });

  // ── Os arquivos das telas ──
  const pasta = join(front, 'components', 'salao');
  const doAvisoNaTela = [join(front, 'lib', 'aviso-da-conta.ts'), join(front, 'components', 'pdv', 'aviso-da-conta.tsx')];
  const telas = [lib, join(front, 'lib', 'api-regras-do-salao.ts'), ...doAvisoNaTela, ...readdirSync(pasta).map((x) => join(pasta, x))];
  const doModulo = [...arquivosDe(porta), dto];
  const recusas = conferirAsRecusas(telas, doModulo.map(ler).join('\n'));
  assert.ok(recusas >= 1, 'achei os códigos que a tela trata');
  conferirOsTextos(telas, (texto, nome) => {
    // Devolver dinheiro é na tela da conta, e a Escala é de quem monta: nenhuma destas telas promete fazer por elas.
    assert.doesNotMatch(texto, /(eu|vou|já) (devolv|tir(o|ei) da conta|troqu)/i, `${nome}: nada é mexido na conta nem na Escala`);
    // O que só vem nas próximas fases não é prometido aqui.
    assert.doesNotMatch(texto, /Perguntar à (?!equipe)|Mandar a lista|Mandar o resumo|aula de 2 minutos/i, `${nome}: nada do que ainda não existe`);
  });
  for (const t of doAvisoNaTela) assert.doesNotMatch(ler(t), /toast|handleApiError/, `${t.slice(front.length + 1)}: a leitura que falha não aparece para quem vende`);
  for (const tela of ['comandas', 'mesas', 'garcom', 'pdv']) assert.match(ler(join(front, 'app', tela, 'page.tsx')), /useAvisoDaConta\(\)/, `${tela}: avisa na hora de lançar`);
  const registros = ler(join(front, 'app', 'docs', 'page.tsx'));
  assert.match(registros, /SecaoDoSalao/, 'a parte "Salão" está em Checklist & registros');
  assert.match(registros, /CHAVE_DO_SALAO/, 'e só aparece com a chave do recurso');
  assert.equal(s.CHAVE_DO_SALAO, 'regras_do_salao', 'a chave da tela');
  assert.match(ler(join(modulos, 'modulo', 'modulo.service.ts')), /regras_do_salao/, 'é a que o servidor manda');
  const caminhos = conferirOsCaminhos([...telas, ...doModulo]);
  assert.ok(caminhos >= 1, `achei os caminhos citados (${caminhos})`);
  assert.ok(ler(join(pasta, 'gaveta-da-cobranca.tsx')).includes('PDV · Balcão › Cupons') && temNoMenu('PDV · Balcão', 'Cupons', 'Checklist & registros'), 'onde a conta se acha');

  console.log(`check:salao ok (${casos.length} chamadas contra ${rotas.length} rotas, ${quantas()} respostas do servidor, ${recusas} recusas, ${caminhos} caminhos de menu)`);
} finally {
  fim();
}
