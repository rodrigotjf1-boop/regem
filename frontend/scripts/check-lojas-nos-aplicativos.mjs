// Confere "ARRUMAR NOS APLICATIVOS" dos dois lados (`mockups/regem-lojas-nos-aplicativos.html`, AP-1 a AP-6, AP-14 e AP-15).
//
// 1. A TELA E A PORTA (`src/lib/lojas-nos-aplicativos.ts` e `src/lib/api-aplicativos.ts` × `backend/src/modules/lojas-nos-aplicativos`): os campos
//    de cada resposta e quais podem vir vazios (V74, ERR-1919), o corpo exato de cada envio (V100, V158), as rotas, os códigos de recusa, os
//    botões que o servidor manda e quem vê.
// 2. As contas pequenas que a tela faz sozinha: a lista, a linha que continua a mesma depois de uma resposta, de quanto em quanto tempo ela
//    pergunta de novo, o passo a passo para copiar e os ajustes.
// Uso: npm run check:lojas-nos-aplicativos
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { camposDe, chavesDe, contador, dtosDe, emJs, fonteDe, listaDe, rotasDe, semNbsp, textos, tiposDe, valorDe } from './tipos-dos-dois-lados.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));
const lib = join(aqui, '..', 'src', 'lib');
const telas = join(aqui, '..', 'src', 'components', 'aplicativos');
const servidor = join(aqui, '..', '..', 'backend', 'src');
const porta = join(servidor, 'modules', 'lojas-nos-aplicativos');
const dto = join(porta, 'dto', 'aplicativos.dto.ts');
const controlador = join(porta, 'lojas-nos-aplicativos.controller.ts');
const tmp = mkdtempSync(join(tmpdir(), 'check-lojas-nos-aplicativos-'));
const ler = (arquivo) => readFileSync(arquivo, 'utf8').replace(/\r\n/g, '\n');
const { caso, quantos } = contador();
// Na imagem só da tela (Docker) os arquivos do servidor não estão aqui. No GitHub o repositório vem inteiro: ali a falta é erro.
const temServidor = existsSync(servidor) || !!process.env.CI;
const dosDoisLados = (nome, conferir) => (temServidor ? caso(nome, conferir) : console.log(`  · sem o servidor nesta pasta, não conferi: ${nome}`));

const linha = (o = {}) => ({
  id: 'a', ids: ['a', 'b'], assunto: 'sem_estoque', nivel: 'toque', lojaId: 'c', loja: 'Centro', produtoId: 'p', nome: 'Pudim de leite', onde: ['ifood', '99food'], ondeTexto: 'iFood e 99',
  errado: 'Acabou às 10:20 e segue à venda', peso: { texto: 'Pode virar cancelamento' }, andamento: null, gaveta: { tom: 'crit', frase: '', partes: [], botoes: [] }, visto: {}, ...o,
});

try {
  const gravar = (nome, texto) =>
    writeFileSync(join(tmp, `${nome}.mjs`), emJs(texto).replace(/from '\.\/(lojas-nos-aplicativos|api-lucro|lucro-do-prato|conciliacao|gorjeta)'/g, "from './$1.mjs'").replace(/from '\.\/api'/g, "from './api-de-mentira.mjs'"));
  const abrir = (nome) => import(pathToFileURL(join(tmp, `${nome}.mjs`)).href);
  writeFileSync(
    join(tmp, 'api-de-mentira.mjs'),
    `export class ApiError extends Error { constructor(o) { super(o.message); Object.assign(this, o); } }
export const chamadas = [];
export const responder = { com: () => ({}) };
const chamar = (metodo) => (caminho, corpo) => { chamadas.push({ metodo, caminho, corpo }); return Promise.resolve().then(() => responder.com(caminho)); };
export const api = { get: chamar('GET'), post: chamar('POST'), put: chamar('PUT') };`,
  );
  for (const nome of ['conciliacao', 'gorjeta', 'lucro-do-prato', 'api-lucro', 'lojas-nos-aplicativos', 'api-aplicativos']) gravar(nome, ler(join(lib, `${nome}.ts`)));
  const l = await abrir('lojas-nos-aplicativos');
  const { apiAplicativos } = await abrir('api-aplicativos');
  const { ApiError, chamadas, responder } = await abrir('api-de-mentira');
  const tela = tiposDe(join(lib, 'lojas-nos-aplicativos.ts'));

  // ── 1. a tela e a porta falam da mesma coisa ──

  await dosDoisLados('cada resposta tem os mesmos campos, e os mesmos podem vir nulos', () => {
    const naPorta = tiposDe(...['achado.ts', 'linha-do-achado.ts', 'andamento.ts', 'quadro.ts', 'resposta-das-acoes.service.ts'].map((a) => join(porta, a)));
    for (const nome of ['Quadro', 'Resposta', 'Resultado', 'LinhaDaTela', 'Escolha']) assert.deepEqual(camposDe(tela, nome), camposDe(naPorta, nome), nome);
    // A comparação abriu os tipos até o fundo: sem isto, dois nomes iguais passariam sem ninguém olhar dentro.
    const doQuadro = camposDe(tela, 'Quadro');
    for (const f of ['.linhas[].gaveta.partes[].previa.hoje[].sub?', '.linhas[].andamento?.frase', '.linhas[].visto.noApp', '.pausa?.pausados[].motivo?', '.pausa?.fecha?', '.faixa?.titulo', '.agora[].chip.tom'])
      assert.ok(doQuadro.includes(f), `${f} em ${doQuadro}`);
    for (const nome of ['AcaoDaLinha', 'Aplicativo']) assert.deepEqual(textos(tela.get(nome)), nome === 'Aplicativo' ? listaDe(join(porta, 'achado.ts'), 'APLICATIVOS') : textos(naPorta.get(nome)), nome);
    const semComentario = (tipos, nome) => tipos.get(nome).getText().replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ');
    assert.deepEqual([...semComentario(tela, 'LinhaDaTela').matchAll(/assunto: ([^;]+);/g)][0][1].split(' | ').map((x) => x.replace(/'/g, '')), listaDe(join(porta, 'achado.ts'), 'ASSUNTOS'));
    assert.deepEqual(textos(tela.get('Nivel')), [...textos(naPorta.get('Nivel')), 'quieto']);
    assert.deepEqual(l.NIVEIS.map((n) => n.nivel), textos(tela.get('Nivel')));
    for (const nome of ['Botao', 'Vitrine', 'Parte', 'Andamento', 'Pedido']) assert.equal(semComentario(tela, nome).replace("AcaoDaLinha | 'ver'", 'X'), semComentario(naPorta, nome).replace("LinhaDaTela['gaveta']['botoes'][number]['acao'] | 'ver'", 'X'), nome);
  });

  await dosDoisLados('os nomes dos aplicativos na frase, as escolhas de cada corpo e quem vê são os da porta', async () => {
    const doServidor = (nome) => {
      const js = emJs(`export const x = ${valorDe(join(porta, 'achado.ts'), nome).getText()};`);
      return import(`data:text/javascript,${encodeURIComponent(js)}`).then((m) => m.x);
    };
    const [no, o] = [await doServidor('NO'), await doServidor('O')];
    for (const app of listaDe(join(porta, 'achado.ts'), 'APLICATIVOS')) assert.deepEqual([l.NO[app], l.O[app]], [no[app], o[app]]);
    assert.deepEqual(textos(tela.get('Prazo')), listaDe(dto, 'PRAZOS'));
    assert.deepEqual(textos(tela.get('QuandoNaoAbre')), listaDe(dto, 'QUANDO_NAO_ABRE'));
    assert.ok(tela.get('CorpoDaPausa').getText().includes(listaDe(dto, 'TEMPOS_DA_PAUSA').map((t) => `'${t}'`).join(' | ')));
    assert.deepEqual(l.LIMITES_DO_PRECO.map((x) => Number(x.v)), listaDe(dto, 'LIMITES_DO_PRECO'));
    for (const nome of ['VENDAS_DA_FOTO', 'CONTESTAR_DE', 'CONTESTAR_LEMBRAR']) assert.deepEqual(l[nome].map((x) => Number(x.v)), listaDe(dto, nome), nome);
    const papeis = [.../@Roles\(([^)]*)\)\n@RequirePerm\('loja'\)/.exec(ler(controlador))[1].matchAll(/'(\w+)'/g)].map((m) => m[1]);
    // O suporte entra como gerente no guarda.
    assert.deepEqual([...l.VEEM_OS_APLICATIVOS], [...papeis, 'suporte']);
  });

  await dosDoisLados('cada recusa que a tela trata pelo código existe na porta, e cada botão que o servidor manda tem quem o atenda', () => {
    const [naPorta, naTela] = [fonteDe(porta), fonteDe(telas)];
    const codigos = [...new Set([...`${naTela}\n${ler(join(lib, 'lojas-nos-aplicativos.ts'))}`.matchAll(/'([A-Z]+(?:_[A-Z]+)+|MUDOU)'/g)].map((m) => m[1]))];
    for (const codigo of l.PEDE_RELER) assert.ok(codigos.includes(codigo), codigo);
    for (const codigo of codigos) assert.ok(naPorta.includes(`'${codigo}'`), `${codigo} não existe em ${porta}`);
    for (const acao of textos(tela.get('AcaoDaLinha'))) assert.match(naTela, new RegExp(`'${acao}'|\\b${acao}: `), `ninguém atende o botão ${acao}`);
    assert.deepEqual(textos(tela.get('AcaoDaLinha')).filter(l.ehDeUmToque), ['abrir', 'pausar', 'religar', 'tirar_da_tv']);
    assert.equal(l.ehDeUmToque('ver'), false);
  });

  await dosDoisLados('cada envio leva só os campos que a porta lê, no endereço dela', async () => {
    const camposDoDto = dtosDe(dto);
    const rotas = [...rotasDe(controlador, '/lojas-nos-aplicativos'), 'GET /lojas-nos-aplicativos'];
    const chamadasDaPorta = new Set();
    const chamou = async (fazer) => {
      chamadas.length = 0;
      await fazer();
      const [{ metodo, caminho, corpo }] = chamadas;
      const rota = `${metodo} ${caminho}`;
      assert.ok(rotas.includes(rota), `${rota} não é uma rota da porta`);
      chamadasDaPorta.add(rota);
      return corpo;
    };
    const leva = async (classe, esperado, fazer) => {
      const corpo = await chamou(fazer);
      assert.deepEqual(corpo, esperado);
      for (const campo of Object.keys(corpo)) assert.ok(camposDoDto(classe).includes(campo), `${campo} não está em ${classe}`);
    };
    const [ids, pin] = [['a', 'b'], '123456'];
    await leva('IdsDto', { ids }, () => apiAplicativos.arrumar(ids));
    await leva('IdsDto', { ids }, () => apiAplicativos.acompanhar(ids));
    await leva('IdsDto', { ids }, () => apiAplicativos.voltarAAvisar(ids));
    await leva('IdsDto', { ids }, () => apiAplicativos.pedir(ids));
    // O que sobrar na mão da tela não vai junto: a porta recusa o corpo inteiro por um campo de fora.
    await leva('AcertarDto', { id: 'a', de: 3890, para: 4190, pin }, () => apiAplicativos.acertar({ id: 'a', de: 3890, para: 4190, pin, nome: 'x' }));
    await leva('FotoDto', { ids, temFoto: true, pin }, () => apiAplicativos.foto({ ids, temFoto: true, imagemRef: '', quadrada: undefined, pin }));
    await leva('FotoDto', { ids, temFoto: false, imagemRef: 'r', quadrada: 'data:', pin }, () => apiAplicativos.foto({ ids, temFoto: false, imagemRef: 'r', quadrada: 'data:', pin }));
    await leva('DePropositoDto', { ids, prazo: '30dias' }, () => apiAplicativos.deProposito(ids, '30dias'));
    await leva('HojeNaoAbreDto', { id: 'a', quando: 'hoje' }, () => apiAplicativos.hojeNaoAbre('a', 'hoje'));
    await leva('HojeNaoAbreDto', { id: 'a', quando: 'nunca', pin }, () => apiAplicativos.hojeNaoAbre('a', 'nunca', pin));
    await leva('JaMudeiDto', { id: 'a', em: '2027-01-12' }, () => apiAplicativos.jaMudei('a', '2027-01-12'));
    const pausa = { aplicativos: ['ifood', '99food'], motivo: 'pedidos', tempo: '30min', pin };
    await leva('PausarLojaDto', pausa, () => apiAplicativos.pausarLoja({ ...pausa, motivoTexto: '' }));
    await leva('PausarLojaDto', { ...pausa, motivo: 'outro', motivoTexto: 'Chuva' }, () => apiAplicativos.pausarLoja({ ...pausa, motivo: 'outro', motivoTexto: 'Chuva' }));
    await leva('ReabrirLojaDto', { aplicativo: 'ifood' }, () => apiAplicativos.reabrirLoja('ifood'));
    await leva('AjustesDosAplicativosDto', { limitePreco: 100 }, () => apiAplicativos.salvarAjustes({ limitePreco: 100 }));
    await chamou(apiAplicativos.reler);
    for (const fazer of [apiAplicativos.quadro, apiAplicativos.pin, apiAplicativos.ajustes, (await abrir('api-aplicativos')).lerAplicativosDisponivel]) await chamou(fazer);
    assert.deepEqual(rotas.filter((r) => !chamadasDaPorta.has(r)), [], 'rota da porta que ninguém chama');
    // Os ajustes: um campo da porta para cada um da tela, e o mesmo de fábrica.
    assert.deepEqual(camposDoDto('AjustesDosAplicativosDto'), camposDe(tela, 'AjustesDosAplicativos').map((c) => c.slice(1)));
    assert.deepEqual(chavesDe(join(porta, 'ajustes.service.ts'), 'DE_FABRICA'), camposDoDto('AjustesDosAplicativosDto'));
  });

  await caso('a pergunta "está ligado?" é uma por página; a falha não fica guardada, e a de dentro do servidor não vira frase na tela', async () => {
    // Uma cópia nova do cliente: a do caso de cima já guardou a resposta dela.
    writeFileSync(join(tmp, 'api-aplicativos-2.mjs'), readFileSync(join(tmp, 'api-aplicativos.mjs')));
    const outra = await abrir('api-aplicativos-2');
    chamadas.length = 0;
    responder.com = () => Promise.reject(new ApiError({ status: 503, message: 'fora' }));
    assert.deepEqual(await Promise.all([outra.lerAplicativosDisponivel(), outra.lerAplicativosDisponivel()]), [false, false]);
    assert.equal(chamadas.length, 1);
    responder.com = () => ({ ligado: true });
    assert.deepEqual([await outra.lerAplicativosDisponivel(), await outra.lerAplicativosDisponivel(), chamadas.length], [true, true, 2]);
    const falha = async (e) => {
      responder.com = () => Promise.reject(new ApiError(e));
      return outra.apiAplicativos.quadro().then(() => 'passou', (r) => `${r.status} ${r.message}`);
    };
    assert.equal(await falha({ status: 500, code: 'INTERNAL_ERROR', message: 'Ocorreu um erro interno.' }), '500 ');
    assert.equal(await falha({ status: 409, code: 'APLICATIVOS_DESLIGADO', message: 'Esta parte está desligada.' }), '409 Esta parte está desligada.');
    responder.com = () => ({});
  });

  // ── 2. as contas da tela ──

  await caso('a lista: a busca sem acento, o aplicativo, e a situação sem linha que some', () => {
    const linhas = [linha(), linha({ id: 'c', ids: ['c'], nome: 'Pão de alho', nivel: 'pin', onde: ['99food'], ondeTexto: '99' }), linha({ id: 'd', ids: ['d'], nome: 'A loja está fechada', nivel: 'quieto', loja: 'Norte' })];
    const achou = (f) => l.filtrar(linhas, { aplicativo: '', busca: '', ...f }).map((x) => x.id);
    assert.deepEqual([achou({}), achou({ busca: ' PAO ' }), achou({ busca: 'norte' }), achou({ aplicativo: 'ifood' }), achou({ aplicativo: '99food', busca: 'pudim' }), achou({ busca: 'nada' })], [['a', 'c', 'd'], ['c'], ['d'], ['a', 'd'], ['a'], []]);
    assert.deepEqual(l.situacoesComLinha(linhas, null).map((n) => n.situacao), ['Um toque', 'Com o PIN', 'De propósito']);
    // A escolhida continua ali com a lista vazia: senão a pessoa fica presa nela.
    assert.deepEqual(l.situacoesComLinha([], 'portal').map((n) => n.nivel), ['portal']);
    assert.deepEqual([l.nivelDe('portal').selo, l.junta([]), l.junta(['a']), l.junta(['a', 'b', 'c'])], ['Só no Portal', '', 'a', 'a, b e c']);
  });

  await caso('a linha aberta continua a mesma quando um dos aplicativos responde antes do outro', () => {
    const antes = linha();
    assert.equal(l.acharLinha([linha({ id: 'x', ids: ['x'] }), linha({ id: 'b', ids: ['b'], onde: ['99food'] })], antes.ids).id, 'b');
    assert.equal(l.acharLinha([linha({ id: 'x', ids: ['x'] })], antes.ids), null);
  });

  await caso('depois do pedido, pergunta de 2 em 2 segundos, depois de 5 em 5, e para', () => {
    assert.deepEqual([0, 29_999, 30_000, 149_999, 150_000].map(l.proximaPergunta), [2_000, 2_000, 5_000, 5_000, null]);
    const pausado = (situacao) => ({ linhas: [], pausa: { pausados: [{ situacao }] } });
    assert.deepEqual(
      [{ linhas: [linha({ andamento: { como: 'indo', frase: '' } })], pausa: null }, { linhas: [linha({ andamento: { como: 'nao_deu', frase: '' } })], pausa: null }, pausado('pedida'), pausado('feita')].map(l.temAlgoIndo),
      [true, false, true, false],
    );
  });

  await caso('o passo a passo do Portal vai numerado, com o assunto no alto; o valor e a hora saem no jeito da loja', () => {
    const partes = [{ titulo: 'O que está errado', pares: [['a', 'b']] }, { titulo: 'No Portal do iFood', passos: ['Entre em Horários', 'Mude o domingo'] }];
    assert.equal(l.passosParaCopiar(linha({ nome: 'Horário de domingo', gaveta: { tom: 'warn', frase: '', partes, botoes: [] } })), 'Horário de domingo · Centro\n\nNo Portal do iFood:\n1. Entre em Horários\n2. Mude o domingo');
    assert.deepEqual([4190, 5, 123456].map((c) => semNbsp(l.emReais(c))), ['R$ 41,90', 'R$ 0,05', 'R$ 1.234,56']);
    // A hora é a da loja, seja qual for o relógio do aparelho.
    assert.equal(l.horaDaPausa('2027-01-12T17:30:00.000Z'), '14:30');
  });

  await caso('os ajustes: a escolha é texto na tela, e só o que mudou volta à porta, com o tipo dela', () => {
    const v = { lojaFechada: true, semEstoque: true, voltou: false, limitePreco: 0, horario: true, fotoVende: 30, contestarDe: 3000, contestarLembrar: 1, contestarAcordo: true };
    assert.deepEqual(l.ajustesNaTela(v), { ...v, limitePreco: '0', fotoVende: '30', contestarDe: '3000', contestarLembrar: '1' });
    // O zero é uma escolha ("Qualquer diferença", "Não avisar"), e vai como número.
    assert.deepEqual(l.corpoDosAjustes({ ...l.ajustesNaTela(v), fotoVende: '0', voltou: true }, ['fotoVende', 'voltou', 'limitePreco', 'contestarDe']), { fotoVende: 0, voltou: true, limitePreco: 0, contestarDe: 3000 });
    assert.deepEqual(l.corpoDosAjustes(l.ajustesNaTela(v), []), {});
  });

  console.log(`check:lojas-nos-aplicativos: ${quantos()} casos certos.`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
