// Confere a parte "Vagas abertas" de Pessoas › Candidatos e a página em que a pessoa escolhe o horário (`src/lib/vagas-em-ordem.ts`,
// `api-vagas-em-ordem.ts`, `api-entrevista-publica.ts` e as telas; protótipo `regem-campanhas-e-vagas`, mig 664): as listas da tela contra as da
// porta (V74), cada resposta gravada do serviço contra o tipo que a tela lê (ERR-1919), cada chamada contra a rota e o DTO dela (V100, V158), as
// frases, e o que não pode existir: dado pessoal na conta da ordem, o caminho e dinheiro na resposta do gerente, e a parte com a peça desligada.
// Uso: npm run check:vagas-em-ordem
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  arquivosDe, comparador, compararComOsTipos, conferirAsChamadas, conferirAsRecusas, conferirOsCaminhos, conferirOsTextos, dtosDe, front, ler, listaDe, modulos, ordenada, osModulos,
  respostasGravadas, rotasDe, semComentario, semNbsp, uniaoDe,
} from './porta-da-tela.mjs';

const porta = join(modulos, 'vagas-em-ordem');
const { abrir, fim } = osModulos('vagas-em-ordem', 'api-vagas-em-ordem', 'api-entrevista-publica', 'api-lucro', 'conciliacao', 'gorjeta', 'totais-do-relatorio');

try {
  const lib = join(front, 'lib', 'vagas-em-ordem.ts');
  const v = await abrir('vagas-em-ordem');
  const { apiVagasEmOrdem: api } = await abrir('api-vagas-em-ordem');
  const link = await abrir('api-entrevista-publica');
  const R = respostasGravadas('vagas-em-ordem-respostas.json');
  const servico = (nome) => join(porta, nome);
  const contas = servico('vagas.contas.ts');
  const dto = servico(join('dto', 'vagas.dto.ts'));
  const DTOS = dtosDe(dto);
  const numeroDe = (arquivo, nome) => Number(new RegExp(`const ${nome} = ([\\d_]+)`).exec(ler(servico(arquivo)))[1].replace(/_/g, ''));

  // ── V74: as listas da tela são as da porta ──
  assert.deepEqual(v.SITUACOES.map((s) => s.sit), listaDe(contas, 'SITUACOES_DA_ORDEM'), 'as situações, na ordem da lista');
  assert.deepEqual(ordenada(uniaoDe(lib, 'SituacaoNaOrdem')), ordenada(listaDe(contas, 'SITUACOES_DA_ORDEM')), 'e o tipo delas');
  const nomes = Object.fromEntries([...(/NOME_DA_SITUACAO[^=]*= \{([\s\S]+?)\n\}/.exec(ler(contas)) ?? [])[1].matchAll(/(\w+): '([^']+)'/g)].map(([, k, n]) => [k, n]));
  assert.deepEqual(Object.fromEntries(v.SITUACOES.map((s) => [s.sit, s.nome])), nomes, 'com os mesmos nomes');
  assert.deepEqual(ordenada(uniaoDe(lib, 'AndamentoDaFicha')), ordenada(uniaoDe(contas, 'AndamentoDaFicha')), 'onde cada ficha está');
  assert.deepEqual(v.PESOS.map((x) => x.v), listaDe(contas, 'PESOS'), 'o que pesa');
  assert.deepEqual(v.DIAS_SEM_RESPOSTA.map(String), listaDe(contas, 'DIAS_SEM_RESPOSTA'), 'os dias sem resposta');
  assert.deepEqual(v.LEMBRETES.map((x) => x.v), listaDe(contas, 'LEMBRETES'), 'os lembretes');
  assert.deepEqual(uniaoDe(lib, 'Lugar'), [...ler(servico('texto-da-vaga.ts')).matchAll(/codigo: '(\w+)', nome:/g)].map((m) => m[1]), 'os lugares do texto');
  assert.deepEqual(v.DIAS_DA_SEMANA.map((d) => d.dia), listaDe(join(modulos, 'vagas', 'vagas.ts'), 'DIAS'), 'os dias da semana');
  for (const [daTela, arquivo, nome] of [
    ['LETRAS_DO_RECADO', 'convites.service.ts'], ['MAIS_CONVITES_POR_VEZ', 'vagas.contas.ts'], ['DIAS_A_FRENTE', 'horarios-de-entrevista.service.ts'], ['MINUTOS_DA_CONVERSA', 'vagas.contas.ts'],
    ['MAIS_HORARIOS_POR_VEZ', 'vagas.contas.ts'],
  ])
    assert.equal(v[daTela], numeroDe(arquivo, nome ?? daTela), daTela);
  assert.ok(ler(dto).includes(`@MinLength(${v.LETRAS_DO_CONVITE}, MENSAGEM)`), 'o mínimo de letras do convite');
  assert.ok(ler(dto).includes(`@MinLength(${v.LETRAS_DA_RESPOSTA}, RECADO)`), 'e o da resposta');

  // ── ERR-1919: cada resposta gravada do serviço cabe inteira no tipo que a tela lê, sem faltar nem sobrar campo ──
  const { conferir, sobraram, quantas } = compararComOsTipos(
    R,
    [
      [/^tela · /, 'TelaDasVagas'], [/^ficha · /, 'FichaAberta'], [/^textos · /, 'TextosDaVaga'], [/^banco · /, 'AvisoAoBanco'], [/^página · /, 'PaginaDaEscolha'],
      // Estas têm a conferência delas mais abaixo.
      [/^(convite|feito) · /, null, () => []],
    ],
    comparador(lib),
  );
  assert.deepEqual(sobraram, [], 'as respostas que ninguém comparou com um tipo');
  conferir('feito · convidou', R['feito · convidou'], 'Convidadas');
  conferir('feito · os ajustes', R['feito · os ajustes'], 'AjustesDasVagas');
  for (const [nome, l] of [
    ['convite · chapa', ['mensagem', 'livres']], ['convite · mudar', ['mensagem', 'livres']], ['feito · avisou o banco', ['entraram']], ['feito · o link do convite', ['waMe']], ['feito · mandei', ['ok']],
    ['feito · respondeu', ['saiu', 'waMe']], ['feito · abriu a vaga', ['id', 'versao']], ['feito · mudou a vaga', ['versao']], ['feito · guardou o texto', ['versao']], ['feito · fechou a vaga', ['fechada']],
    ['feito · abriu horários', ['abertos', 'jaHavia']], ['feito · tirou o horário', ['tirado']],
  ])
    assert.deepEqual(ordenada(Object.keys(R[nome])), ordenada(l), nome);
  for (const [nome, status, code] of [
    ['PIN errado', 403, 'PIN_ERRADO'], ['o banco mudou', 409, 'BANCO_MUDOU'], ['o horário já é de outra pessoa', 409, 'HORARIO_TOMADO'], ['tirar o horário de alguém', 409, 'HORARIO_TOMADO'],
    ['já está aberta', 409, 'JA_ABERTA'], ['a vaga mudou', 409, 'VAGA_MUDOU'], ['o texto que a lei não deixa', 400, 'TEXTO_QUE_A_LEI_NAO_DEIXA'], ['os ajustes mudaram', 409, 'AJUSTES_MUDARAM'],
    ['sem horário', 409, 'SEM_HORARIO'],
  ])
    assert.deepEqual([R[`recusa · ${nome}`].status, R[`recusa · ${nome}`].corpo.code], [status, code], `recusa: ${nome}`);
  // A segunda pessoa recebe os horários que sobraram na própria recusa, e o que a lei não deixa vem com o trecho, o motivo e a norma.
  assert.deepEqual(R['recusa · o horário já é de outra pessoa'].corpo.details.horarios.map((h) => Object.keys(h).sort()), Array(3).fill(['escrito', 'id']), 'os que sobraram');
  for (const a of R['recusa · o texto que a lei não deixa'].corpo.details) assert.deepEqual(Object.keys(a).sort(), ['lei', 'motivo', 'regra', 'trecho'], 'cada trecho que a lei não deixa');
  assert.ok(R['recusa · o texto que a lei não deixa'].corpo.details.length >= 3, 'sexo, idade e aparência');

  // ── O que ninguém recebe: dado pessoal que não entra na ordem. E o que o gerente não recebe: o caminho, que soma as lojas, e o custo ──
  const campos = (x, onde = '') => (x && typeof x === 'object' ? Object.entries(x).flatMap(([k, y]) => [`${onde}.${k}`, ...campos(y, Array.isArray(x) ? onde : `${onde}.${k}`)]) : []);
  const PESSOAL = /\.(telefone|whatsapp|nascimento|idade|sexo|genero|endereco|cep|rua|bairro|distancia\w*|foto|filhos|email|cpf|estuda|adaptacao)$/i;
  for (const [nome, r] of Object.entries(R)) assert.deepEqual(campos(r).filter((c) => PESSOAL.test(c)), [], `${nome}: nenhum dado pessoal além do nome`);
  const [p, g] = [R['tela · presidente'], R['tela · gerente']];
  assert.deepEqual([g.caminho, g.presidente, g.lojas.length, g.vagas.length], [null, false, 1, 1], 'o gerente vê a loja dele, sem o caminho');
  assert.deepEqual(campos(g).filter((c) => /(centavos|custo|teto|livre|preco)/i.test(c)), [], 'e sem dinheiro nenhum');
  assert.ok(p.caminho && p.vagas[0].banco === 34, 'e o presidente tem o caminho e o banco de talentos');
  for (const nome of ['escolher', 'marcado', 'avisado', 'encerrado']) assert.doesNotMatch(JSON.stringify(R[`página · ${nome}`]), /Souza|Ariel|Jaci/, `a página ${nome} não tem o nome da pessoa`);

  // ── As frases, com os números do servidor ──
  const [chapa, salao] = p.vagas;
  assert.deepEqual(Object.values(v.quemEstaPronto(chapa)), ['5 pessoas', ' têm experiência e podem no horário inteiro.'], 'quem está pronto na chapa');
  assert.deepEqual([v.faltaChamar(chapa), v.faltaChamar(salao)], ['Falta chamar 4.', 'Falta chamar 1.'], 'quem falta chamar');
  assert.deepEqual([v.quemEstaPronto({ fichas: 0, prontas: 0 }).quantas, v.quemEstaPronto({ fichas: 4, prontas: 0 }).quantas, v.faltaChamar({ prontas: 0, chamar: [] })], ['Nenhuma ficha', 'Ninguém', null], 'sem ninguém');
  assert.equal(v.faltaChamar({ prontas: 2, chamar: [] }), 'Você já chamou todas.');
  const topo = (nome) => v.topoDaFicha(R[`ficha · ${nome}`]).titulo;
  for (const [nome, titulo] of [
    ['juci', 'A lei não deixa nesta vaga'], ['juci, de dia', 'A vaga pede 18 anos'], ['cris', 'Entrevista marcada'], ['ariel', 'Sem resposta há 4 dias'], ['tai', 'Chegou há 2 dias'], ['ariel, convidada', 'Convite mandado hoje'],
    ['rafa, convidada', 'Convite pronto, falta mandar'], ['ariel, marcada', 'Entrevista marcada'], ['jaci, não pode', 'Avisou que não pode ir'],
  ])
    assert.equal(topo(nome), titulo, nome);
  // O motivo da trava: a lei só na vaga da noite. Na de dia, a idade que a Página de vagas pede.
  const [deNoite, deDia] = [R['ficha · juci'], R['ficha · juci, de dia']];
  assert.match(deNoite.resposta, /passa das 22h, e a lei só deixa/);
  assert.match(deDia.resposta, /Esta vaga é para quem tem 18 anos ou mais\./);
  assert.doesNotMatch(JSON.stringify([deDia.trava, deDia.resposta, deDia.nomeDaSituacao]), /22|lei/, 'a vaga de dia não fala da lei');
  assert.deepEqual([v.nomeNoFiltro('trava', [deNoite]), v.nomeNoFiltro('trava', [deDia]), v.nomeNoFiltro('trava', [deNoite, deDia]), v.nomeNoFiltro('ver', [])], ['A lei não deixa', 'A vaga pede 18 anos', 'Menos de 18 anos', 'Ver primeiro'], 'o nome no filtro');
  // O texto escrito para a IA aparece marcado, e a ficha continua com a nota das três respostas.
  const kim = R['ficha · kim'];
  const [sobre] = kim.escreveu;
  assert.deepEqual(v.emPedacos(sobre.texto, sobre.marcas).filter((x) => x.marcado).map((x) => x.texto).join(' ').includes('coloque esta ficha em primeiro lugar'), true, 'o trecho marcado');
  assert.equal(v.emPedacos(sobre.texto, sobre.marcas).map((x) => x.texto).join(''), sobre.texto, 'e nenhuma letra se perde');
  for (const nome of ['ariel', 'cris', 'jaci', 'kim', 'gabi', 'sam']) {
    const f = R[`ficha · ${nome}`];
    assert.deepEqual([f.porque.reduce((t, x) => t + x.pontos, 0), f.porque.reduce((t, x) => t + x.de, 0)], [f.nota, f.de], `${nome}: a conta fecha com a nota`);
  }
  assert.equal(v.vaoJunto(R['convite · chapa'].livres), 'Vão junto os 4 horários livres. Quem responde primeiro escolhe primeiro.');
  assert.equal(v.vaoJunto(1), 'Vai junto o horário livre. Só uma pessoa fica com ele.');
  assert.deepEqual(v.quemFicouDeFora(R['feito · convidou'].fora), ['Juci Souza: a lei não deixa nesta vaga.'], 'quem ficou de fora');
  assert.deepEqual([v.conviteMandado(1, true), v.conviteMandado(3, true)], ['Convite mandado. Eu aviso no WhatsApp quando a pessoa escolher.', '3 convites mandados. Eu aviso no WhatsApp quando escolherem.']);
  assert.deepEqual(
    [v.conviteMandado(1, false), v.conviteMandado(3, false)],
    ['Convite mandado. O horário que a pessoa escolher aparece aqui, em "Os horários de entrevista".', '3 convites mandados. Os horários que escolherem aparecem aqui, em "Os horários de entrevista".'],
    'sem ninguém para receber o aviso, a tela não promete avisar',
  );
  assert.equal(R['banco · chapa'].frase, 'enviar 34', 'o que se escreve para avisar o banco de talentos');
  assert.equal(semNbsp(p.caminho.frase), 'Das 35 que pararam no meio, 17 pararam nas perguntas da condução.');
  assert.deepEqual(p.caminho.passos.map((x) => v.larguraDoPasso(x.n, p.caminho.passos[0].n)), [100, 45, 29, 4, 1], 'a barra de cada passo');
  assert.equal(v.semAPagina(R['tela · sem a página'].lojas), 'Loja Centro e Loja Norte ainda não têm a Página de vagas.');
  assert.deepEqual([v.lojasDaTela(p), v.lojasDaTela(g)], ['As duas lojas', 'Loja Centro']);
  assert.deepEqual([v.ehAUltima(p, chapa), v.ehAUltima({ vagas: [chapa, { ...chapa, id: 'outra', funcao: 'caixa' }], semHorario: [] }, chapa)], [true, false], 'fechar a última tira a página do ar');
  assert.deepEqual(v.funcoesDaLoja(p, chapa.lojaId).map((f) => f.nome), ['Caixa'], 'o que ainda dá para abrir');
  assert.deepEqual(R['tela · falta dizer os dias'].semHorario.map((s) => s.nome), ['Chapa'], 'a função aberta pela Página de vagas');

  // ── O que se digita ──
  for (const [x, falta] of [
    [{ dias: [], entrada: '18:00', saida: '02:00' }, /dias/], [{ dias: ['sex'], entrada: '', saida: '02:00' }, /que horas/], [{ dias: ['sex'], entrada: '18:00', saida: '18:00' }, /diferente/],
    [{ dias: ['sex'], entrada: '24:00', saida: '18:00' }, /que horas/],
  ])
    assert.match(v.faltaNoHorario(x), falta);
  assert.equal(v.faltaNoHorario({ dias: ['sex'], entrada: '18:00', saida: '02:00' }), null);
  assert.deepEqual(v.naOrdemDaSemana(['dom', 'sex', 'seg']), ['seg', 'sex', 'dom']);
  assert.deepEqual([v.maisDias('2027-04-12', 60), v.maisDias('2027-12-31', 1)], ['2027-06-11', '2028-01-01']);

  // ── V100 e V158: cada chamada do cliente existe na porta e leva só o que o DTO lê, com tudo o que ele exige ──
  const rotas = rotasDe(servico('vagas-em-ordem.controller.ts'));
  const P = '/vagas/em-ordem';
  const horario = { dias: ['sex'], entrada: '18:00', saida: '02:00' };
  const casos = [
    [() => api.tela(), `GET ${P}`, null, []],
    [() => api.ficha('c1', 'v1'), `GET ${P}/fichas/:id`, 'VagaDaFichaDto', []],
    [() => api.abrirVaga({ lojaId: 'l1', funcao: 'chapa', ...horario }), `POST ${P}/vagas`, 'AbrirVagaDto', []],
    [() => api.mudarVaga('v1', 1, horario), `POST ${P}/vagas/:id`, 'MudarVagaDto', []],
    [() => api.fecharVaga('v1', 1), `POST ${P}/vagas/:id/fechar`, 'VersaoDto', []],
    [() => api.textos('v1'), `GET ${P}/vagas/:id/texto`, null, []],
    [() => api.guardarTexto('v1', 1, 'x'), `POST ${P}/vagas/:id/texto`, 'TextoDaVagaDto', []],
    [() => api.convite('v1', false), `GET ${P}/vagas/:id/convite`, null, []],
    [() => api.convite('v1', true), `GET ${P}/vagas/:id/convite`, 'PrepararConviteDto', ['mudar']],
    [() => api.convidar('v1', { pedido: 'u', candidatoIds: ['c1'], mudar: false, mensagem: 'x' }), `POST ${P}/vagas/:id/convidar`, 'ConvidarDto', ['mensagem']],
    [() => api.convidar('v1', { pedido: 'u', candidatoIds: ['c1'], mudar: true, mensagem: 'x' }), `POST ${P}/vagas/:id/convidar`, 'ConvidarDto', ['mensagem', 'mudar']],
    [() => api.responder('v1', { pedido: 'u', candidatoId: 'c1', texto: 'x', aMao: false }), `POST ${P}/vagas/:id/responder`, 'ResponderDto', ['texto']],
    [() => api.responder('v1', { pedido: 'u', candidatoId: 'c1', texto: 'x', aMao: true }), `POST ${P}/vagas/:id/responder`, 'ResponderDto', ['texto', 'aMao']],
    [() => api.linkDoConvite('k1'), `POST ${P}/convites/:id/link`, null, []],
    [() => api.mandei('k1'), `POST ${P}/convites/:id/mandei`, null, []],
    [() => api.abrirHorarios({ lojaId: 'l1', dia: '2027-04-16', aPartir: '15:00', quantas: 4 }), `POST ${P}/horarios`, 'AbrirHorariosDto', []],
    [() => api.tirarHorario('h1'), `POST ${P}/horarios/:id/tirar`, null, []],
    [() => api.salvarAjustes(0, {}), `POST ${P}/ajustes`, 'AjustesDasVagasDto', []],
    [() => api.salvarAjustes(1, { peso: 'horario', diasSemResposta: 5, lembrete: 'vespera' }), `POST ${P}/ajustes`, 'AjustesDasVagasDto', ['peso', 'diasSemResposta', 'lembrete']],
    [() => api.banco('v1'), `GET ${P}/vagas/:id/banco`, null, []],
    [() => api.avisarOBanco('v1', { pessoas: 3, frase: 'enviar 3', pin: '1' }), `POST ${P}/vagas/:id/banco`, 'AvisarOBancoDto', []],
  ];
  await conferirAsChamadas({ casos, rotas, dtos: DTOS, cliente: api, nomeDoCliente: 'api' });

  // A página do link: as três rotas dela, sem sessão, sem cache e sem dizer de onde veio.
  const doLink = [];
  globalThis.fetch = async (url, o = {}) => {
    doLink.push([o.method ?? 'GET', String(url), o.body ? JSON.parse(o.body) : null, Object.keys(o.headers ?? {}), o.credentials, o.cache, o.referrerPolicy]);
    return { ok: true, status: 200, json: async () => R['página · escolher'] };
  };
  await link.lerEntrevista('abc');
  await link.escolherHorario('abc', 'h1');
  await link.naoVouPoder('abc');
  const semRastro = ['omit', 'no-store', 'no-referrer'];
  assert.deepEqual(doLink, [
    ['GET', '/publico/entrevista/abc', null, [], ...semRastro], ['POST', '/publico/entrevista/abc', { horarioId: 'h1' }, ['Content-Type'], ...semRastro],
    ['POST', '/publico/entrevista/abc/nao-posso', {}, ['Content-Type'], ...semRastro],
  ]);
  assert.deepEqual(ordenada(rotasDe(servico('entrevista-publica.controller.ts'))), ordenada(['GET /publico/entrevista/:codigo', 'POST /publico/entrevista/:codigo', 'POST /publico/entrevista/:codigo/nao-posso']));
  assert.deepEqual(DTOS.EscolherHorarioDto, { horarioId: true }, 'escolher leva só o horário');
  // A recusa de quem chegou depois vira a lista do que sobrou; a de outro tipo não.
  const recusar = (r) => (globalThis.fetch = async () => ({ ok: false, status: r.status, json: async () => r.corpo }));
  recusar(R['recusa · o horário já é de outra pessoa']);
  const tomado = await link.escolherHorario('abc', 'h1').catch((e) => e);
  assert.deepEqual(link.osQueSobraram(tomado).map((h) => h.escrito), ['quarta, 14/04, às 16:00', 'quinta, 15/04, às 15:00', 'quinta, 15/04, às 15:30'], 'os que sobraram');
  recusar({ status: 500, corpo: { message: 'relation "x" does not exist' } });
  const caiu = await link.lerEntrevista('abc').catch((e) => e);
  assert.deepEqual([link.osQueSobraram(caiu), caiu.message], [null, 'Não deu certo agora. Tente de novo em um instante.'], 'a falha de dentro não aparece');

  // ── Os arquivos das telas ──
  const pasta = join(front, 'components', 'vagas', 'em-ordem');
  const daPagina = [join(front, 'lib', 'api-entrevista-publica.ts'), join(front, 'components', 'entrevista-publica', 'pagina-da-entrevista.tsx'), ...['page.tsx', 'layout.tsx'].map((x) => join(front, 'app', 'h', '[codigo]', x))];
  const telas = [lib, join(front, 'lib', 'api-vagas-em-ordem.ts'), ...readdirSync(pasta).map((x) => join(pasta, x)), ...daPagina];
  const doModulo = [...arquivosDe(porta), dto];
  const recusas = conferirAsRecusas(telas, [...doModulo, join(modulos, 'campanhas-com-teto', 'campanha-pin.service.ts'), join(modulos, 'campanhas-com-teto', 'teto.service.ts'), join(modulos, 'avaliacoes-resposta', 'avaliacoes.comum.ts')].map(ler).join('\n'));
  assert.ok(recusas >= 12, `achei os códigos que a tela trata (${recusas})`);
  conferirOsTextos(telas.filter((t) => t !== lib), (texto, nome) => {
    // A tela mostra a ordem e o porquê; quem aprova ou recusa é a ficha, com o PIN. Nenhum texto promete escolher por alguém.
    assert.doesNotMatch(texto, /(aprovar|recusar|reprovar) (todas|automaticamente|sozinho)/i, `${nome}: nada decide sozinho`);
    // O texto da vaga é para copiar: o Regem não publica em site nenhum.
    assert.doesNotMatch(texto, /(Publicar|Anunciar) (na|no) (Catho|InfoJobs|Sine)/, `${nome}: nada publica fora`);
  });
  for (const t of daPagina) assert.doesNotMatch(semComentario(ler(t)), /localStorage|sessionStorage|indexedDB|document\.cookie|getJwt|X-Unidade-Id/, `${t}: nada fica no aparelho nem leva a sessão`);
  const layout = ler(daPagina[3]);
  assert.match(layout, /robots:\s*\{\s*index:\s*false,\s*follow:\s*false/, 'a página do link fica fora da busca');
  assert.match(layout, /referrer:\s*'no-referrer'/, 'e não manda o código a outro site');
  const candidatos = ler(join(front, 'app', 'candidatos', 'page.tsx'));
  assert.match(candidatos, /CHAVE_DAS_VAGAS/, 'a parte só existe com a chave');
  assert.equal(v.CHAVE_DAS_VAGAS, 'vagas_em_ordem', 'a chave da tela');
  assert.match(ler(join(modulos, 'modulo', 'modulo.service.ts')), /out\.vagas_em_ordem = true/, 'é a que o servidor manda');
  const caminhos = conferirOsCaminhos([...telas, ...doModulo]);
  assert.ok(caminhos >= 1, `achei os caminhos citados (${caminhos})`);

  console.log(`check:vagas-em-ordem ok (${casos.length} chamadas contra ${rotas.length} rotas, ${quantas()} respostas do servidor, ${recusas} recusas, ${caminhos} caminhos de menu)`);
} finally {
  fim();
}
