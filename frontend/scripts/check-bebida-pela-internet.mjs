// Confere "BEBIDA ALCOÓLICA PELA INTERNET" dos dois lados (`mockups/regem-lojas-nos-aplicativos.html`, AP-12 e AP-13; migs 661 e 666).
//
// 1. A TELA E A PORTA (`src/lib/bebida-pela-internet.ts` e `src/lib/api-bebida.ts` × `backend/…/lojas-nos-aplicativos/bebida`): os campos da resposta
//    e quais podem vir vazios (V74, ERR-1919), o corpo exato de cada envio (V100, V158), as rotas, as listas e os códigos de recusa.
// 2. As frases antes e depois da data, em cada escolha: nenhuma promete o que o cardápio digital não faz, e o dia só vem do servidor.
// 3. O cardápio público e a página dos assistentes leem os campos que o menu manda.
// Uso: npm run check:bebida-pela-internet
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { camposDe, contador, dtosDe, emJs, fonteDe, listaDe, rotasDe, textos, tiposDe } from './tipos-dos-dois-lados.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const lib = join(src, 'lib');
const servidor = join(aqui, '..', '..', 'backend', 'src');
const porta = join(servidor, 'modules', 'lojas-nos-aplicativos', 'bebida');
const regra = join(servidor, 'common', 'bebida-pela-internet.ts');
const dto = join(porta, 'bebida.dto.ts');
const tmp = mkdtempSync(join(tmpdir(), 'check-bebida-'));
const ler = (arquivo) => readFileSync(arquivo, 'utf8').replace(/\r\n/g, '\n');
const { caso, quantos } = contador();
const temServidor = existsSync(servidor) || !!process.env.CI;
const dosDoisLados = (nome, conferir) => (temServidor ? caso(nome, conferir) : console.log(`  · sem o servidor nesta pasta, não conferi: ${nome}`));

const bebida = (o = {}) => ({ id: 'a', nome: 'Cerveja long neck', grupo: 'Cervejas', situacao: 'net', onde: ['loja', 'cardapio', 'ifood', '99food'], noDigital: true, vendeu: 118, resposta: 'tem', leva: [], podeMarcar: true, ...o });
const quadro = (o = {}) => ({
  ultimoDia: '2027-03-17', aPartirDe: '2027-03-18', faltam: 66, valendo: false, escolha: null, como: 'vende', bebidas: [bebida()], presidente: true, loja: null, versao: 0,
  podeEscolher: ['tirar', 'retirada', 'seguir'], cliente: 'x', via: { pedeDocumento: true, texto: 'y' }, opcoesSoltas: { total: 0, primeiras: [] }, ...o,
});
const escolheu = (qual) => ({ qual, em: '2026-12-30T15:00:00.000Z', quem: 'Quem escolheu', versao: 1 });

try {
  const vizinhos = /from '\.\/(bebida-pela-internet|lojas-nos-aplicativos|api-lucro|lucro-do-prato|conciliacao|gorjeta)'/g;
  const gravar = (nome, texto) => writeFileSync(join(tmp, `${nome}.mjs`), emJs(texto).replace(vizinhos, "from './$1.mjs'").replace(/from '\.\/api'/g, "from './api-de-mentira.mjs'"));
  const abrir = (nome) => import(pathToFileURL(join(tmp, `${nome}.mjs`)).href);
  writeFileSync(
    join(tmp, 'api-de-mentira.mjs'),
    `export class ApiError extends Error { constructor(o) { super(o.message); Object.assign(this, o); } }
export const chamadas = [];
const chamar = (metodo) => (caminho, corpo) => { chamadas.push({ metodo, caminho, corpo }); return Promise.resolve({}); };
export const api = { get: chamar('GET'), post: chamar('POST') };`,
  );
  for (const nome of ['conciliacao', 'gorjeta', 'lucro-do-prato', 'api-lucro', 'lojas-nos-aplicativos', 'bebida-pela-internet', 'api-bebida']) gravar(nome, ler(join(lib, `${nome}.ts`)));
  const l = await abrir('bebida-pela-internet');
  const { apiBebida } = await abrir('api-bebida');
  const { chamadas } = await abrir('api-de-mentira');
  const tela = tiposDe(join(lib, 'bebida-pela-internet.ts'));

  await dosDoisLados('a resposta tem os mesmos campos, os mesmos podem vir nulos, e as listas são as mesmas', () => {
    const naPorta = tiposDe(join(porta, 'bebida.service.ts'), join(porta, 'fatos-da-bebida.ts'));
    assert.deepEqual(camposDe(tela, 'QuadroDaBebida'), camposDe(naPorta, 'QuadroDaBebida'));
    // A comparação abriu os tipos até o fundo.
    for (const f of ['.bebidas[].grupo?', '.bebidas[].podeMarcar', '.escolha?.quem?', '.opcoesSoltas.primeiras[].produto', '.via.texto']) assert.ok(camposDe(tela, 'QuadroDaBebida').includes(f), f);
    for (const nome of ['SituacaoDaBebida', 'LugarDaVenda']) assert.deepEqual(textos(tela.get(nome)), textos(naPorta.get(nome)), nome);
    assert.deepEqual(textos(tela.get('EscolhaDaBebida')), listaDe(regra, 'ESCOLHAS_DA_BEBIDA'));
    assert.deepEqual(textos(tela.get('RespostaDaBebida')), listaDe(regra, 'RESPOSTAS_DA_BEBIDA'));
    assert.deepEqual(textos(tela.get('ComoVende')), textos(tiposDe(regra).get('BebidaNoCardapio')));
    assert.deepEqual(l.SITUACOES.map((s) => s.id).filter((id) => !['fora', 'retirada'].includes(id)).sort(), textos(tela.get('SituacaoDaBebida')).sort());
    assert.deepEqual(l.RESPOSTAS.map((r) => r.id).sort(), textos(tela.get('RespostaDaBebida')).sort());
    const doServidor = `${fonteDe(porta)}\n${ler(join(servidor, 'modules', 'produto', 'produto.service.ts'))}`;
    for (const codigo of l.PEDE_RELER) assert.ok(doServidor.includes(`'${codigo}'`), `${codigo} não existe na porta`);
  });

  await dosDoisLados('cada envio leva só os campos que a porta lê, no endereço dela', async () => {
    const camposDoDto = dtosDe(dto);
    const base = '/lojas-nos-aplicativos/bebida';
    const rotas = [...rotasDe(join(porta, 'bebida.controller.ts'), base), `GET ${base}`];
    const feitas = new Set();
    const leva = async (classe, esperado, fazer) => {
      chamadas.length = 0;
      await fazer();
      const [{ metodo, caminho, corpo }] = chamadas;
      const rota = `${metodo} ${caminho}`;
      assert.ok(rotas.includes(rota), `${rota} não é uma rota da porta (${rotas})`);
      feitas.add(rota);
      assert.deepEqual(corpo, esperado);
      if (classe) for (const campo of Object.keys(corpo)) assert.ok(camposDoDto(classe).includes(campo), `${campo} não está em ${classe}`);
    };
    await leva('EscolhaDto', { escolha: 'tirar', versao: 0, pin: '123456' }, () => apiBebida.escolher({ escolha: 'tirar', versao: 0, pin: '123456' }));
    await leva('MarcarBebidaDto', { resposta: 'tem' }, () => apiBebida.marcar('x', { resposta: 'tem', visto: null }));
    await leva('MarcarBebidaDto', { resposta: 'comida', visto: 'tem' }, () => apiBebida.marcar('x', { resposta: 'comida', visto: 'tem' }));
    await leva('ViaDto', { ligado: false }, () => apiBebida.via(false));
    await leva(null, undefined, apiBebida.quadro);
    await leva(null, undefined, apiBebida.pin);
    assert.deepEqual(rotas.filter((r) => !feitas.has(r)), [], 'rota da porta que ninguém chama');
  });

  await caso('a data só vem do servidor: outro dia na resposta muda todas as frases', () => {
    assert.ok(!/\b1[78]\/03|2027/.test(emJs(ler(join(lib, 'bebida-pela-internet.ts'))).replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '')), 'há um dia escrito na tela');
    const q = quadro({ ultimoDia: '2030-08-05', aPartirDe: '2030-08-06' });
    const tudo = JSON.stringify([l.faixa(q), l.lugares(q), l.escolhas(q), l.antesDeConfirmar(q, 'tirar'), l.antesDeConfirmar(q, 'seguir')]);
    assert.ok(tudo.includes('05/08') && !/\b1[78]\/03/.test(tudo), tudo);
  });

  await caso('o alto da tela: antes da data, no último dia, depois de cada escolha, e sem escolha nenhuma', () => {
    assert.deepEqual(l.faixa(quadro()), { tom: 'aviso', titulo: 'Faltam 66 dias', texto: 'Até 17/03/2027, a loja confere a idade de verdade ou tira a bebida da internet.' });
    assert.equal(l.faixa(quadro({ faltam: 1 })).titulo, 'Falta 1 dia');
    assert.equal(l.faixa(quadro({ faltam: 0 })).titulo, 'Hoje é o último dia');
    assert.deepEqual([l.faixa(quadro({ escolha: escolheu('tirar') })).tom, l.faixa(quadro({ escolha: escolheu('seguir') })).tom], ['info', 'aviso']);
    const depois = { valendo: true, faltam: -1 };
    assert.match(l.faixa(quadro({ ...depois, como: 'fora', escolha: escolheu('tirar') })).titulo, /saiu do cardápio digital depois de 17\/03/);
    assert.match(l.faixa(quadro({ ...depois, como: 'so_retirada', escolha: escolheu('retirada') })).titulo, /só para retirar/);
    // Ninguém escolheu: nada saiu, e a tela não diz que saiu.
    const semEscolha = l.faixa(quadro(depois));
    assert.equal(semEscolha.tom, 'critico');
    assert.match(semEscolha.texto, /continua à venda no cardápio digital/);
    assert.equal(l.faixa(quadro({ bebidas: [bebida({ situacao: 'loja', noDigital: false })] })), null);
    assert.equal(l.faixa(quadro({ ...depois, bebidas: [bebida({ noDigital: false })] })), null);
  });

  await caso('a contagem, o selo e onde vende', () => {
    const bebidas = [bebida(), bebida({ id: 'b', noDigital: false, onde: ['loja', 'ifood'] }), bebida({ id: 'c', situacao: 'loja', noDigital: false, onde: ['loja'] }), bebida({ id: 'd', situacao: 'falta', resposta: null })];
    assert.equal(l.titulo(quadro({ bebidas })), '2 bebidas à venda pela internet');
    assert.equal(l.titulo(quadro({ bebidas, como: 'fora' })), '1 bebida fora do cardápio digital');
    assert.equal(l.titulo(quadro({ bebidas, como: 'so_retirada' })), '1 bebida só para retirar na loja');
    // Fora do cardápio digital é só quem estava nele: a que só o iFood vende continua à venda.
    assert.deepEqual(bebidas.map((b) => l.selo(b, 'fora').texto), ['Fora do cardápio digital', 'À venda pela internet', 'Só na loja', 'Falta marcar']);
    // O filtro diz o mesmo que o selo: depois da data, a que saiu do cardápio digital não conta como à venda pela internet.
    const contadas = (como) => l.SITUACOES.map((s) => [s.rotulo, bebidas.filter((b) => l.situacaoNaLista(b, como) === s.id).length]).filter(([, n]) => n);
    assert.deepEqual(contadas('vende'), [['Falta marcar', 1], ['À venda pela internet', 2], ['Só na loja', 1]]);
    assert.deepEqual(contadas('fora'), [['Falta marcar', 1], ['À venda pela internet', 1], ['Fora do cardápio digital', 1], ['Só na loja', 1]]);
    assert.deepEqual(contadas('so_retirada'), [['Falta marcar', 1], ['À venda pela internet', 1], ['Só para retirar', 1], ['Só na loja', 1]]);
    assert.equal(l.ondeVende(bebida()), 'Na loja, no cardápio digital, no iFood e na 99');
    assert.equal(l.ondeVende(bebida({ onde: [] })), 'Só dentro de outro produto');
    assert.deepEqual(l.filtrar(bebidas, { busca: ' CERVEJA ', grupo: 'Cervejas' }).length, 4);
    assert.deepEqual(l.filtrar(bebidas, { busca: 'vinho', grupo: '' }), []);
  });

  await caso('a escolha: antes, as três; depois da data, só as que o servidor deixa; e o que cada uma faz', () => {
    assert.deepEqual(l.escolhas(quadro()).map((e) => e.nome), ['Tirar do cardápio digital depois de 17/03', 'Só para retirar na loja, com documento', 'Continuar vendendo e esperar a conferência de idade']);
    assert.deepEqual(l.escolhas(quadro({ valendo: true, podeEscolher: ['tirar'] })).map((e) => e.nome), ['Tirar do cardápio digital agora']);
    const antes = l.antesDeConfirmar(quadro(), 'tirar');
    assert.deepEqual(antes, { frase: 'Depois de 17/03/2027, esta sai do cardápio digital:', quais: ['Cerveja long neck'], depois: 'Dá para mudar de ideia até a véspera.' });
    assert.deepEqual(l.antesDeConfirmar(quadro({ bebidas: [] }), 'tirar').quais, []);
    assert.match(l.antesDeConfirmar(quadro({ bebidas: [] }), 'tirar').frase, /nenhuma bebida marcada/);
    assert.deepEqual(l.antesDeConfirmar(quadro(), 'seguir').quais, []);
    // A lembrança de uma semana antes só se promete quando ela ainda vai chegar.
    assert.deepEqual([66, 7, 0].map((faltam) => l.fraseDeGuardado({ faltam, valendo: false, lembro: true })), ['Guardado. O Mister lembra uma semana antes.', 'Guardado.', 'Guardado.']);
    assert.equal(l.fraseDeGuardado({ faltam: 66, valendo: false, lembro: false }), 'Guardado.');
    assert.equal(l.fraseDeGuardado({ faltam: -2, valendo: true, lembro: false }), 'Guardado. Já está valendo.');
  });

  await dosDoisLados('o cardápio público e a página dos assistentes leem os campos que o menu manda', () => {
    const menu = ler(join(servidor, 'modules', 'cardapio', 'cardapio.service.ts'));
    const vitrine = fonteDe(join(src, 'components', 'loja', 'cardapio'));
    const assistentes = ler(join(lib, 'cardapio-para-assistentes.ts'));
    assert.match(menu, /bebidaAlcoolica: \{ aviso: .+, soRetirada: /);
    assert.match(menu, /bebidaSoNaLoja: BEBIDA_SO_NA_LOJA/);
    for (const [onde, texto] of [['a vitrine', vitrine], ['os assistentes', assistentes]]) for (const campo of ['bebidaAlcoolica', 'bebidaSoNaLoja']) assert.ok(texto.includes(campo), `${onde} não lê ${campo}`);
    assert.ok(vitrine.includes('bebidaAlcoolica?.soRetirada'));
  });

  console.log(`check:bebida-pela-internet: ${quantos()} casos certos.`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
