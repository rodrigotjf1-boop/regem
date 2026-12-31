// Confere a parte "Treinos" (`src/lib/treino-equipe.ts`, `api-treino-equipe.ts`, as telas de `src/components/treinos/` e a aula de quem trabalha em
// `src/components/tarefa/aula-para-fazer.tsx`; protótipo `regem-salao-e-treino`, mig 663): as listas da tela contra as da porta (V74), cada
// resposta gravada do serviço contra o tipo que a tela lê (ERR-1919), cada chamada contra a rota e o DTO dela (V100, V158), o que se digita, só
// o que mudou indo à porta (V16) e os caminhos de menu dos textos (V65). E o que não pode existir em lugar nenhum: quem errou a pergunta, a
// resposta certa chegando antes da hora e o motivo de alguém não estar na escala.
// Uso: npm run check:treinos
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  arquivosDe, comparador, compararComOsTipos, conferirAsChamadas, conferirAsRecusas, conferirOsCaminhos, conferirOsTextos, dtosDe, front, ler, listaDe, modulos, ordenada, osModulos,
  respostasGravadas, rotasDe, uniaoDe,
} from './porta-da-tela.mjs';

const porta = join(modulos, 'treino-equipe');
const { abrir, fim } = osModulos(
  'treino-equipe', 'api-treino-equipe', 'regras-do-salao', 'curso-e-recados', 'hoje-na-loja', 'conciliacao', 'api-cozinha', 'contagem-leitura', 'fila-do-aparelho', 'cozinha', 'leitura-com-aba-visivel',
);

try {
  const lib = join(front, 'lib', 'treino-equipe.ts');
  const t = await abrir('treino-equipe');
  const { apiTreino } = await abrir('api-treino-equipe');
  const R = respostasGravadas('treino-equipe-respostas.json');
  const contas = join(porta, 'contas-do-treino.ts');
  const dto = join(porta, 'dto', 'treino.dto.ts');

  // ── V74: as listas da tela são as da porta ──
  assert.deepEqual(ordenada(uniaoDe(lib, 'SituacaoDaAula')), ordenada(uniaoDe(contas, 'SituacaoDaAula')), 'as situações da aula');
  assert.deepEqual(ordenada(t.SITUACOES_DA_AULA), ordenada(uniaoDe(contas, 'SituacaoDaAula')), 'a tela filtra por todas');
  assert.deepEqual(ordenada(uniaoDe(lib, 'OrigemDaAula')), ordenada(listaDe(join(porta, 'procedimentos-da-casa.ts'), 'ORIGENS')), 'de onde uma aula sai');
  assert.deepEqual(ordenada(Object.keys(t.ONDE_SE_ESCREVE)), ordenada(uniaoDe(lib, 'OrigemDaAula')), 'e onde a casa escreve cada um');
  const [, limites] = /LIMITES = \{([^}]+)\}/.exec(ler(join(porta, 'so-do-procedimento.ts'))) ?? [];
  assert.deepEqual({ ...t.LIMITES_DA_AULA }, Object.fromEntries([...(limites ?? '').matchAll(/(\w+): (\d+)/g)].map(([, k, v]) => [k, Number(v)])), 'os limites do texto são os do servidor');
  const dosAjustes = ler(join(front, 'components', 'salao', 'ajustes-do-salao.tsx'));
  for (const campo of ['porSemana', 'porErro']) {
    const [, naTela] = new RegExp(`id: '${campo}'[^\\n]*?opcoes: \\[([^\\]]*)\\]`).exec(dosAjustes) ?? [];
    const [, naPorta] = new RegExp(`@IsIn\\(\\[([^\\]]+)\\][^\\n]*\\) ${campo}\\?`).exec(ler(dto)) ?? [];
    const lista = (x) => (x ?? '').split(',').map((y) => y.trim().replace(/'/g, ''));
    assert.deepEqual(lista(naTela), lista(naPorta), `as opções de ${campo}`);
  }

  // ── ERR-1919: cada resposta gravada do serviço cabe inteira no tipo que a tela lê ──
  const { conferir, sobraram, quantas } = compararComOsTipos(
    R,
    [
      [/^aba · /, 'AbaDosTreinos'], [/^aula · tirada$/, null, () => []], [/^aula · /, 'AulaNaGaveta'], [/^procedimentos · /, 'ProcedimentosDaLoja'], [/^ajustes · /, 'AjustesDoTreino'],
      [/^para mim · /, 'AulasParaMim'], [/^resposta · /, 'AulaRespondida'],
    ],
    comparador(lib),
  );
  assert.deepEqual(sobraram, [], 'as respostas que ninguém comparou com um tipo');
  assert.deepEqual(R['aula · tirada'], { tirada: true }, 'a aula tirada');
  conferir('recusa · os ajustes mudaram', R['recusa · os ajustes mudaram'].corpo.details.ajustes, 'AjustesDoTreino');
  for (const [nome, status, code] of [
    ['já tem aula', 409, 'JA_TEM_AULA'], ['a IA não escreveu', 502, 'IA_FORA'], ['a empresa sem IA', 503, 'IA_SEM_ACESSO'], ['a aula mudou no meio', 409, 'MUDOU_NO_MEIO'],
    ['fora do procedimento', 409, 'FORA_DO_PROCEDIMENTO'], ['fora do turno', 409, 'FORA_DO_TURNO'], ['os ajustes mudaram', 409, 'MUDOU'],
  ])
    assert.deepEqual([R[`recusa · ${nome}`].status, R[`recusa · ${nome}`].corpo.code], [status, code], `recusa: ${nome}`);

  // ── O que não pode existir: quem errou, a certa antes da hora e o motivo de alguém não estar ──
  const tudo = JSON.stringify(R);
  assert.doesNotMatch(tudo, /errou|tentativa|quemErrou|"acertou"/i, 'nenhuma resposta do servidor diz quem errou');
  assert.doesNotMatch(tudo, /f[ée]rias|folga|afasta|atestado/i, 'nem por que alguém não está na escala');
  for (const [nome, r] of Object.entries(R).filter(([n]) => /^para mim · /.test(n)))
    for (const a of r.aulas) assert.deepEqual(ordenada(Object.keys(a)), ['id', 'loja', 'nome', 'opcoes', 'passos', 'pergunta'], `${nome}: as três respostas, sem dizer qual é a certa`);
  assert.equal(R['ajustes · gerente'].podeMudar, false, 'os ajustes do gerente são só leitura');
  assert.deepEqual([R['aba · gerente'].lojas.length, R['aba · do Norte'].aulas.length], [1, 0], 'cada gerente, a loja dele');

  // ── As palavras ──
  const [cheia, lojas] = [R['aba · presidente'], R['aba · presidente'].lojas];
  assert.deepEqual(t.aulasQuePedem(cheia).map((a) => a.situacao), ['pedir', 'refazer'], 'o quadro só tem o que espera a pessoa');
  assert.equal(t.maximoPorSemana(lojas), 'São no máximo 2 aulas por pessoa, na semana.', 'o combinado da loja');
  assert.equal(t.maximoPorSemana([{ ...lojas[0], porSemana: 1 }]), 'É no máximo 1 aula por pessoa, na semana.', 'uma só');
  assert.equal(t.maximoPorSemana([{ ...lojas[0], porSemana: 1 }, { ...lojas[1], porSemana: 3 }]), 'No máximo, por pessoa, na semana: Loja Centro, 1 aula; Loja Norte, 3 aulas.', 'cada loja com o seu');
  const topo = (nome) => t.topoDaAula(R[`aula · ${nome}`]);
  assert.deepEqual([topo('pedir').titulo, topo('refazer').titulo, topo('noar').titulo, topo('feita').titulo, topo('saiu do ar').titulo], ['Por que agora', 'O procedimento mudou', 'Faltam Beto e Nina', 'Todos fizeram', 'O procedimento saiu do ar'], 'o alto da gaveta');
  assert.equal(t.quantosFizeram(R['aula · noar']), '1 de 3', 'quantos fizeram');

  // ── O que se digita e o que vai à porta ──
  const texto = R['aula · escrita'].texto;
  const f = t.formularioDaAula(texto);
  assert.deepEqual([t.faltaNaAula(f), t.corpoDaAula(f)], [null, texto], 'aberto e guardado sem mudar, vai o mesmo texto');
  assert.deepEqual(t.passosEscritos(' Um \r\n\r\n  Dois\n'), ['Um', 'Dois'], 'um passo por linha');
  for (const [mudou, falta] of [
    [{ nome: 'ab' }, /nome/], [{ passos: ' \n ' }, /um passo/], [{ passos: Array(6).fill('Passo').join('\n') }, /no máximo 5/], [{ passos: `Um\n${'a'.repeat(161)}` }, /passo 2 passou de 160/], [{ pergunta: 'Oi?' }, /pergunta/],
    [{ errada2: ' ' }, /duas erradas/], [{ errada1: ` ${texto.certa.toUpperCase()} ` }, /diferentes/],
  ])
    assert.match(t.faltaNaAula({ ...f, ...mudou }) ?? 'nada', falta, JSON.stringify(mudou).slice(0, 60));
  assert.equal(t.corpoDaAula({ ...f, passos: 'Só um', passoCerto: 2 }).passoCerto, 0, 'o passo da resposta nunca aponta para um que saiu');
  const valores = t.ajustesDoTreinoNaTela(R['ajustes · centro']);
  assert.deepEqual([t.corpoDoTreino({ ...valores, porSemana: '3', fotoMeses: '6' }, ['porSemana', 'fotoMeses']), t.corpoDoTreino(valores, [])], [{ porSemana: 3 }, {}], 'só o que mudou, e só o desta porta');

  // ── V100 e V158: cada chamada do cliente existe na porta e leva só o que o DTO lê ──
  const rotas = [...rotasDe(join(porta, 'treino.controller.ts')), ...rotasDe(join(porta, 'para-mim.controller.ts'))];
  const P = '/treino-equipe';
  const [loja, versao] = [{ lojaId: 'l1' }, 1];
  const mandar = { ...loja, versao, marca: 'a'.repeat(40), pessoas: ['p1'], novos: true };
  const casos = [
    [() => apiTreino.aba(), `GET ${P}`, null, []],
    [() => apiTreino.procedimentos('l1'), `GET ${P}/procedimentos`, 'DaLojaDto', []],
    [() => apiTreino.aula('a1', 'l1'), `GET ${P}/aulas/:id`, 'DaLojaDto', []],
    [() => apiTreino.nova({ ...loja, id: 'u-1', origem: 'guia', procedimentoId: 'g1' }), `POST ${P}/aulas`, 'AulaNovaDto', []],
    [() => apiTreino.mudarTexto('a1', { ...loja, versao, ...t.corpoDaAula(f) }), `POST ${P}/aulas/:id/texto`, 'TextoDaAulaDto', ['passoCerto']],
    [() => apiTreino.escrever('a1', { ...loja, versao }), `POST ${P}/aulas/:id/escrever`, 'EscreverDto', []],
    [() => apiTreino.mandar('a1', mandar), `POST ${P}/aulas/:id/mandar`, 'MandarDto', []],
    [() => apiTreino.mandar('a1', { ...mandar, mesmoAssim: true }), `POST ${P}/aulas/:id/mandar`, 'MandarDto', ['mesmoAssim']],
    [() => apiTreino.lembrar('a1', loja), `POST ${P}/aulas/:id/lembrar`, 'DaLojaDto', []],
    [() => apiTreino.tirar('a1', { ...loja, versao }), `POST ${P}/aulas/:id/tirar`, 'TirarDto', []],
    [() => apiTreino.ajustes('l1'), `GET ${P}/ajustes`, 'LerDaLojaDto', ['lojaId']],
    [() => apiTreino.mudarAjustes({ ...loja, versao, porSemana: 3, porErro: 8 }), `POST ${P}/ajustes`, 'AjustesDoTreinoDto', ['porSemana', 'porErro']],
    [() => apiTreino.paraMim(), `GET ${P}/para-mim`, null, []],
    [() => apiTreino.responder({ aulaId: 'a1', resposta: 'Sim' }), `POST ${P}/para-mim/responder`, 'ResponderDto', []],
  ];
  const { DaLojaDto, LerDaLojaDto } = dtosDe(join(modulos, 'regras-do-salao', 'dto', 'salao.dto.ts'));
  // Os DTOs dos treinos herdam o da loja, que mora no arquivo do Salão; só a resposta da própria pessoa não diz a loja.
  const dtos = { DaLojaDto, LerDaLojaDto, ...Object.fromEntries(Object.entries(dtosDe(dto)).map(([nome, campos]) => [nome, nome === 'ResponderDto' ? campos : { ...DaLojaDto, ...campos }])) };
  await conferirAsChamadas({ casos, rotas, dtos, cliente: apiTreino, nomeDoCliente: 'apiTreino', param: /:id/g });

  // ── Os arquivos das telas ──
  const pasta = join(front, 'components', 'treinos');
  const doCelular = join(front, 'components', 'tarefa', 'aula-para-fazer.tsx');
  const telas = [lib, join(front, 'lib', 'api-treino-equipe.ts'), doCelular, ...readdirSync(pasta).map((x) => join(pasta, x))];
  const doModulo = [...arquivosDe(porta), dto];
  const recusas = conferirAsRecusas(telas, [...doModulo, ...arquivosDe(join(modulos, 'regras-do-salao'))].map(ler).join('\n'));
  assert.ok(recusas >= 1, 'achei os códigos que a tela trata');
  conferirOsTextos(telas, (dela, nome) => {
    assert.doesNotMatch(dela, /localStorage|sessionStorage/, `${nome}: a resposta de ninguém fica guardada no aparelho`);
    assert.doesNotMatch(dela, /pelo WhatsApp|no WhatsApp/i, `${nome}: a aula chega em Tarefas e no Mural`);
  });
  for (const tela of ['meu-dia', 'mural']) assert.match(ler(join(front, 'app', tela, 'page.tsx')), /<AulaParaFazer \/>/, `a aula chega em ${tela}`);
  const registros = ler(join(front, 'app', 'docs', 'page.tsx'));
  assert.match(registros, /SecaoDosTreinos/, 'a parte "Treinos" está em Checklist & registros');
  assert.equal(t.CHAVE_DO_TREINO, 'treino_equipe', 'a chave da tela');
  assert.match(ler(join(modulos, 'modulo', 'modulo.service.ts')), /treino_equipe/, 'é a que o servidor manda');
  conferirOsCaminhos([...telas, ...doModulo]);

  console.log(`check:treinos ok (${casos.length} chamadas contra ${rotas.length} rotas, ${quantas()} respostas do servidor, ${recusas} recusas)`);
} finally {
  fim();
}
