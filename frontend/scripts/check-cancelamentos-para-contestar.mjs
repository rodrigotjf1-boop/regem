// Confere "CANCELAMENTOS PARA CONTESTAR" dos dois lados (`mockups/regem-lojas-nos-aplicativos.html`, AP-8 a AP-11; mig 661).
//
// 1. A TELA E A PORTA (`src/lib/cancelamentos-para-contestar.ts` e `src/lib/api-cancelamentos.ts` × `backend/…/lojas-nos-aplicativos/cancelamentos`):
//    os campos de cada resposta e quais podem vir vazios (V74, ERR-1919), o corpo exato de cada envio (V100, V158), as rotas, os códigos de recusa e
//    os botões que o servidor manda.
// 2. As contas pequenas da tela: a lista, o dia que serve, e "não consegui ler", que nunca vira "nenhum" (V37).
// Uso: npm run check:cancelamentos-para-contestar
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { camposDe, contador, dtosDe, emJs, fonteDe, listaDe, rotasDe, textos, tiposDe, valorDe } from './tipos-dos-dois-lados.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));
const lib = join(aqui, '..', 'src', 'lib');
const telas = join(aqui, '..', 'src', 'components', 'atendimento', 'cancelamentos');
const servidor = join(aqui, '..', '..', 'backend', 'src');
const porta = join(servidor, 'modules', 'lojas-nos-aplicativos', 'cancelamentos');
const dto = join(porta, 'cancelamentos.dto.ts');
const tmp = mkdtempSync(join(tmpdir(), 'check-cancelamentos-'));
const ler = (arquivo) => readFileSync(arquivo, 'utf8').replace(/\r\n/g, '\n');
const { caso, quantos } = contador();
const temServidor = existsSync(servidor) || !!process.env.CI;
const dosDoisLados = (nome, conferir) => (temServidor ? caso(nome, conferir) : console.log(`  · sem o servidor nesta pasta, não conferi: ${nome}`));

const linha = (o = {}) => ({ id: 'a', numero: '4755', canal: 'ifood', app: 'iFood', loja: 'Centro', motivo: 'O entregador não apareceu', situacao: 'da', ...o });

try {
  const vizinhos = /from '\.\/(cancelamentos-para-contestar|lojas-nos-aplicativos|api-lucro|lucro-do-prato|conciliacao|gorjeta)'/g;
  const gravar = (nome, texto) => writeFileSync(join(tmp, `${nome}.mjs`), emJs(texto).replace(vizinhos, "from './$1.mjs'").replace(/from '\.\/api'/g, "from './api-de-mentira.mjs'"));
  const abrir = (nome) => import(pathToFileURL(join(tmp, `${nome}.mjs`)).href);
  writeFileSync(
    join(tmp, 'api-de-mentira.mjs'),
    `export class ApiError extends Error { constructor(o) { super(o.message); Object.assign(this, o); } }
export const chamadas = [];
export const responder = { com: () => ({}) };
const chamar = (metodo) => (caminho, corpo) => { chamadas.push({ metodo, caminho, corpo }); return Promise.resolve().then(() => responder.com(caminho)); };
export const api = { get: chamar('GET'), post: chamar('POST') };`,
  );
  for (const nome of ['conciliacao', 'gorjeta', 'lucro-do-prato', 'api-lucro', 'lojas-nos-aplicativos', 'cancelamentos-para-contestar', 'api-cancelamentos']) gravar(nome, ler(join(lib, `${nome}.ts`)));
  const l = await abrir('cancelamentos-para-contestar');
  const { apiCancelamentos, lerCancelamentosDisponivel } = await abrir('api-cancelamentos');
  const { ApiError, chamadas, responder } = await abrir('api-de-mentira');
  const tela = tiposDe(join(lib, 'cancelamentos-para-contestar.ts'));

  await dosDoisLados('cada resposta tem os mesmos campos, e os mesmos podem vir nulos', () => {
    const naPorta = tiposDe(join(porta, 'contestar.ts'), join(porta, 'linha-do-cancelamento.ts'), join(porta, 'cancelamentos.service.ts'));
    for (const nome of ['QuadroDosCancelamentos', 'GavetaDoCancelamento', 'Feito']) assert.deepEqual(camposDe(tela, nome), camposDe(naPorta, nome), nome);
    // A comparação abriu os tipos até o fundo.
    const doQuadro = camposDe(tela, 'QuadroDosCancelamentos');
    for (const f of ['.linhas[].prazo.nota?', '.linhas[].valor?', '.linhas[].chip.tom', '.faixa?.titulo', '.pedem[].valor?']) assert.ok(doQuadro.includes(f), `${f} em ${doQuadro}`);
    assert.deepEqual(textos(tela.get('AcaoDaGaveta')), textos(naPorta.get('AcaoDaGaveta')));
    assert.deepEqual(textos(tela.get('Situacao')), textos(naPorta.get('Situacao')));
    assert.deepEqual(l.SITUACOES.map((s) => s.situacao).sort(), textos(tela.get('Situacao')).sort());
    assert.deepEqual(textos(tela.get('MotivoDito')), listaDe(join(porta, 'contestar.ts'), 'MOTIVOS_DITOS'));
    const pergunta = /disponivel\(.*\): Promise<([^>]+)>/.exec(ler(join(porta, 'cancelamentos.service.ts')))[1];
    assert.equal(tela.get('Disponivel').getText().replace(/;/g, ''), pergunta.replace(/;/g, ''));
  });

  await dosDoisLados('cada recusa tratada pelo código existe na porta, cada botão tem quem o atenda, e o que se escreve cabe nela', () => {
    const [naPorta, naTela] = [`${fonteDe(porta)}\n${ler(join(porta, '..', 'comum.ts'))}`, fonteDe(telas)];
    for (const codigo of l.PEDE_RELER) assert.ok(naPorta.includes(`'${codigo}'`), `${codigo} não existe em ${porta}`);
    for (const acao of textos(tela.get('AcaoDaGaveta')).filter((a) => a !== 'desfazer')) assert.ok(naTela.includes(`'${acao}'`), `ninguém atende o botão ${acao}`);
    for (const nome of ['PROTOCOLO_MAX', 'RESPOSTA_MOTIVO_MAX']) assert.equal(valorDe(join(telas, 'dialogos.tsx'), nome).getText(), valorDe(dto, nome).getText(), nome);
  });

  await dosDoisLados('cada envio leva só os campos que a porta lê, no endereço dela', async () => {
    const camposDoDto = dtosDe(dto);
    const base = '/lojas-nos-aplicativos/cancelamentos';
    const rotas = [...rotasDe(join(porta, 'cancelamentos.controller.ts'), base), `GET ${base}`];
    const chamadasDaPorta = new Set();
    const leva = async (classe, esperado, fazer) => {
      chamadas.length = 0;
      await fazer();
      const [{ metodo, caminho, corpo }] = chamadas;
      const rota = `${metodo} ${caminho}`;
      assert.ok(rotas.includes(rota), `${rota} não é uma rota da porta`);
      chamadasDaPorta.add(rota);
      assert.deepEqual(corpo, esperado);
      if (classe) for (const campo of Object.keys(corpo)) assert.ok(camposDoDto(classe).includes(campo), `${campo} não está em ${classe}`);
    };
    const dia = '2027-01-11';
    await leva('ContesteiDto', { dia, versao: 0 }, () => apiCancelamentos.contestei('x', { dia, protocolo: '  ', versao: 0 }));
    await leva('ContesteiDto', { dia, protocolo: 'A1', versao: 2 }, () => apiCancelamentos.contestei('x', { dia, protocolo: ' A1 ', versao: 2 }));
    // O motivo escrito antes de a pessoa mudar para "Aceitou" não vai junto.
    await leva('RespondeuDto', { resposta: 'aceitou', versao: 1 }, () => apiCancelamentos.respondeu('x', { resposta: 'aceitou', motivo: 'sobrou', versao: 1 }));
    await leva('RespondeuDto', { resposta: 'nao_aceitou', motivo: 'Sem prova', versao: 1 }, () => apiCancelamentos.respondeu('x', { resposta: 'nao_aceitou', motivo: 'Sem prova ', versao: 1 }));
    await leva('VoltouDto', { dia, versao: 3 }, () => apiCancelamentos.voltou('x', { dia, versao: 3 }));
    await leva('SoAVersaoDto', { versao: 0 }, () => apiCancelamentos.largar('x', 0));
    await leva('MotivoDto', { motivo: 'cinza', versao: 0 }, () => apiCancelamentos.motivo('x', 'cinza', 0));
    await leva('SoAVersaoDto', { versao: 4 }, () => apiCancelamentos.desfazer('x', 4));
    for (const fazer of [apiCancelamentos.quadro, () => apiCancelamentos.abrir('x'), lerCancelamentosDisponivel]) await leva(null, undefined, fazer);
    assert.deepEqual(rotas.filter((r) => !chamadasDaPorta.has(r)), [], 'rota da porta que ninguém chama');
  });

  await caso('"está ligado?" é uma pergunta por vez; a porta que não existe é "desligada", e a falha da leitura sobe', async () => {
    chamadas.length = 0;
    responder.com = () => ({ ligado: true, acordo: true, pedem: 3 });
    assert.deepEqual(await Promise.all([lerCancelamentosDisponivel(), lerCancelamentosDisponivel()]), [{ ligado: true, acordo: true, pedem: 3 }, { ligado: true, acordo: true, pedem: 3 }]);
    assert.equal(chamadas.length, 1);
    responder.com = () => null;
    assert.deepEqual(await lerCancelamentosDisponivel(), { ligado: false, acordo: false, pedem: 0 });
    for (const status of [403, 404]) {
      responder.com = () => Promise.reject(new ApiError({ status, message: 'não' }));
      assert.deepEqual(await lerCancelamentosDisponivel(), { ligado: false, acordo: false, pedem: 0 });
    }
    for (const status of [0, 429, 500, 503]) {
      responder.com = () => Promise.reject(new ApiError({ status, message: 'fora' }));
      await assert.rejects(lerCancelamentosDisponivel());
    }
  });

  await caso('a lista: a busca sem acento, o aplicativo, e a situação sem linha que some', () => {
    const linhas = [linha(), linha({ id: 'b', numero: '8812', canal: '99food', app: '99', situacao: 'analise' }), linha({ id: 'c', numero: '4711', motivo: 'O cliente não recebeu', loja: 'Norte', situacao: 'nao' })];
    const achou = (f) => l.filtrar(linhas, { canal: '', busca: '', ...f }).map((x) => x.id);
    assert.deepEqual([achou({}), achou({ busca: ' NAO RECEBEU ' }), achou({ busca: '88' }), achou({ canal: 'ifood' }), achou({ busca: 'norte' }), achou({ busca: 'nada' })], [['a', 'b', 'c'], ['c'], ['b'], ['a', 'c'], ['c'], []]);
    assert.deepEqual(l.situacoesComLinha(linhas, null).map((s) => s.rotulo), ['Dá para contestar', 'Em análise', 'Não dá']);
    assert.deepEqual(l.situacoesComLinha([], 'voltou').map((s) => s.situacao), ['voltou']);
  });

  await caso('o dia que serve: do cancelamento até hoje, inteiro', () => {
    assert.deepEqual(['2027-01-05', '2027-01-11', '2027-01-04', '2027-01-12', '', '2027-1-5'].map((d) => l.diaServe(d, '2027-01-05', '2027-01-11')), [true, true, false, false, false, false]);
  });

  console.log(`check:cancelamentos-para-contestar: ${quantos()} casos certos.`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
