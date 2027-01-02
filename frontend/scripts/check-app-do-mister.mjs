// Confere o aplicativo do Mister nas telas do Regem (`src/lib/app-do-mister.ts`, Mister › Pessoas e Resumo, Console › App do Mister; protótipo
// `regem-mister-app`, mig 674): cada resposta gravada do serviço contra o tipo que a tela lê (ERR-1919), cada chamada contra a rota dela, as frases com
// o dia da loja, e o que não pode existir: número, chave ou nome de pessoa nas respostas do console, e a coluna à vista sem o aplicativo.
// Uso: npm run check:app-do-mister
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { comparador, compararComOsTipos, conferirOsTextos, front, ler, modulos, ordenada, osModulos, respostasGravadas, rotasDe } from './porta-da-tela.mjs';

const porta = join(modulos, 'mister', 'app');
const { abrir, fim } = osModulos('app-do-mister', 'api-lucro', 'api-ponto-oficial', 'ponto-oficial', 'hoje-na-loja', 'conciliacao', 'gorjeta', 'totais-do-relatorio');

try {
  const lib = join(front, 'lib', 'app-do-mister.ts');
  const a = await abrir('app-do-mister');
  const { ApiError } = await abrir('api');
  const R = respostasGravadas('app-do-mister-respostas.json');

  // ── ERR-1919: cada resposta gravada cabe inteira no tipo que a tela lê ──
  const { sobraram, quantas } = compararComOsTipos(
    R,
    [[/^celulares · /, 'CelularesDaEmpresa'], [/^console · liberou/, 'EmpresaNoConsole', (r) => [['', r.empresa]]], [/^console · /, 'AppNoConsole']],
    comparador(lib),
  );
  assert.deepEqual(sobraram, [], 'as respostas que ninguém comparou com um tipo');
  assert.ok(R['celulares · presidente'].celulares.length >= 2 && R['console · pelo nome'].denuncias.length >= 1, 'as respostas gravadas trazem o que a tela mostra');
  const semIds = (r) => JSON.stringify(r).replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, 'id');
  for (const [nome, r] of Object.entries(R)) assert.doesNotMatch(semIds(r), /telefone|chave|\d{10,}/i, `${nome}: nem número nem chave`);
  for (const nome of ['console · pelo nome', 'console · liberou']) assert.doesNotMatch(JSON.stringify(R[nome]), /Galaxy|colaborador/i, `${nome}: só contagens`);

  // ── cada chamada contra a rota dela ──
  const rotas = [...rotasDe(join(porta, 'app-mister-celulares.controller.ts')), ...rotasDe(join(porta, 'app-mister-console.ts'))];
  const chamadas = [];
  globalThis.fetch = async (url, o = {}) => {
    chamadas.push([`${o.method ?? 'GET'} ${url}`, o.body ? JSON.parse(o.body) : null]);
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({ ativo: true, celulares: [] }) };
  };
  await a.lerCelularesDoMister();
  await a.desligarCelularDoMister('x/y');
  await a.apiAppNoConsole.tela('');
  await a.apiAppNoConsole.tela('João & cia');
  await a.apiAppNoConsole.liberar('e1', true, false);
  assert.deepEqual(chamadas, [
    ['GET /mister/celulares', null], ['POST /mister/celulares/x%2Fy/desligar', {}], ['GET /distribuicao/app-do-mister', null], ['GET /distribuicao/app-do-mister?busca=Jo%C3%A3o%20%26%20cia', null],
    ['POST /distribuicao/app-do-mister/empresas/e1', { liberado: true, visto: false }],
  ]);
  const feitas = new Set(chamadas.map(([c]) => c.split('?')[0].replace(/(celulares|empresas)\/[^/]+/, '$1/:id')));
  assert.deepEqual(ordenada(feitas), ordenada(rotas), 'as rotas da porta e as que a tela chama');

  // ── sem a porta, a tela fica como sempre; a falha de verdade aparece, sem a frase de dentro ──
  const comErro = (status, message) => {
    globalThis.fetch = async () => { throw new ApiError({ status, code: 'INTERNAL_ERROR', message }); };
    return a.lerCelularesDoMister();
  };
  assert.deepEqual(await comErro(404, 'x'), { ativo: false, celulares: [] });
  await assert.rejects(comErro(500, 'relation "x" does not exist'), (e) => e.status === 500 && !e.message);
  for (const r of [{}, null, { ativo: 'sim', celulares: [] }, { ativo: true }]) {
    globalThis.fetch = async () => ({ json: async () => r });
    assert.deepEqual(await a.lerCelularesDoMister(), { ativo: false, celulares: [] });
  }

  // ── as frases ──
  const agora = new Date('2027-01-02T02:30:00Z'); // 23h30 do dia 1º em São Paulo
  assert.deepEqual(['2027-01-02T01:00:00Z', '2027-01-01T03:10:00Z', '2027-01-01T02:59:00Z', '2026-12-12T15:00:00Z'].map((d) => a.quandoFalado(d, agora)), ['hoje às 22:00', 'hoje às 00:10', 'ontem às 23:59', 'em 12/12']);
  assert.deepEqual([a.nomeDoCelular({ nome: 'iPhone 13', sistema: 'ios' }), a.nomeDoCelular({ nome: 'Galaxy A54', sistema: 'android' })], ['iPhone 13', 'Galaxy A54 · Android']);
  assert.deepEqual([a.fraseDoUso(0, 4), a.fraseDoUso(1, 1), a.fraseDoUso(3, 4), a.fraseDoUso(2, 1)], [
    'Ninguém entrou no aplicativo ainda.', '1 de 1 pessoa ligada usa o aplicativo.', '3 de 4 pessoas ligadas usam o aplicativo.', '2 de 2 pessoas ligadas usam o aplicativo.',
  ]);
  const e = { id: 'e', nome: 'E', liberado: true, liberadoEm: '2027-01-02T02:00:00Z', por: 'Ana', pessoas: 1, celulares: 2, naSemana: 1 };
  assert.equal(a.usoDaEmpresa(e), '1 pessoa em 2 celulares; 1 pessoa abriu nos últimos 7 dias.');
  assert.equal(a.usoDaEmpresa({ ...e, pessoas: 3, celulares: 3, naSemana: 0 }), '3 pessoas em 3 celulares; 0 pessoas abriram nos últimos 7 dias.');
  assert.deepEqual([a.desdeQuando(e), a.desdeQuando({ ...e, por: null }), a.desdeQuando({ ...e, liberado: false })], ['Liberada em 01/01/2027, por Ana.', 'Liberada em 01/01/2027.', '']);

  // ── a coluna e o cartão só com o aplicativo; a aba do console é da Diretoria, como a porta ──
  const pessoas = ler(join(front, 'components', 'mister', 'pessoas.tsx'));
  assert.match(pessoas, /const comOAplicativo = celulares\?\.ativo === true;/, 'os celulares só na empresa que tem o aplicativo');
  assert.match(pessoas, /\{comOAplicativo && p\.ligado && <CelularesDaPessoa /, 'embaixo do WhatsApp ligado, sem coluna a mais');
  assert.match(ler(join(front, 'components', 'mister', 'celulares.tsx')), /if \(!celulares\?\.ativo && !erro\) return null;/, 'o cartão do Resumo também');
  assert.match(ler(join(front, 'app', 'distribuicao', 'page.tsx')), /aba === 'appmister' && ehDiretoria && <AppDoMisterNoConsole/, 'a aba é da Diretoria');
  assert.match(ler(join(porta, 'app-mister-console.ts')), /@PerfilDist\('diretoria'\)/, 'e a porta também');
  conferirOsTextos([join(front, 'components', 'mister', 'celulares.tsx'), join(front, 'components', 'distribuicao', 'app-do-mister-no-console.tsx')]);

  console.log(`app-do-mister: OK — ${quantas()} respostas, ${rotas.length} rotas e as frases conferidas`);
} finally {
  fim();
}
