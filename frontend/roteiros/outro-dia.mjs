// ROTEIRO — nenhuma tela se refaz à toa ao abrir (ERR-1990). Quase toda tela do Regem sai PRONTA da montagem do app, e a data escrita
// no primeiro desenho fica com o dia da MONTAGEM. Aberta noutro dia, o React vê a diferença, joga fora o que veio pronto e desenha a
// página inteira outra vez: ela pisca e demora mais, todo dia, em todo aparelho. A página de link com código (o cardápio, o
// acompanhamento) sai do servidor a cada pedido, no relógio DELE, que na nuvem está em UTC: depois das 21h o dia já é o seguinte. Aqui
// cada página abre num dia, num mês e numa hora que não são os de quem a montou — sem ninguém logado e depois com o presidente logado —
// e nenhuma pode se refazer. O jeito certo: o que muda com o dia ou com o aparelho entra DEPOIS de montar (`useState('')` +
// `useEffect`), como em Tarefas e no Painel.
//  • a lista de páginas vem da própria montagem (`.next/app-path-routes-manifest.json`): a tela nova entra sozinha;
//  • a prova de que a conferência enxerga: uma página com o título trocado no que veio pronto TEM de acusar.
// A API não importa aqui (ninguém responde por ela): o que se mede acontece antes de qualquer leitura.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { comALojaEscolhida, responder, tokenFalso, umaLinha } from './comum.mjs';
import { dormir } from './medidas.mjs';

const MONTAGEM = join(dirname(fileURLToPath(import.meta.url)), '..', '.next', 'app-path-routes-manifest.json');
const DIA_MS = 86_400_000;
/** Quantas páginas abertas ao mesmo tempo: a varredura inteira em cerca de um minuto, sem afogar o PC. */
const JUNTAS = 4;

/** O que o React diz quando joga fora o que veio pronto (o app montado manda só o número da mensagem). */
const SE_REFEZ = /Minified React error #(418|422|423|425)\b|Hydration failed|error while hydrating/i;

/** As que ainda se refazem, com o motivo. Corrigida a tela, a linha sai daqui: o roteiro acusa a que ficou à toa. */
const AINDA_SE_REFAZEM = {
  '/escala': 'a semana é escrita no primeiro desenho; entra na próxima mudança da tela da Escala',
};

/** Todas as páginas do app montado: a de link com um código que não existe, e sem os arquivos (ícone, robots) nem a de "não encontrada". */
const todasAsPaginas = () =>
  Object.entries(JSON.parse(readFileSync(MONTAGEM, 'utf8')))
    .filter(([arquivo, rota]) => arquivo.endsWith('/page') && !rota.startsWith('/_'))
    .map(([, rota]) => rota.replace(/\[[^\]]+\]/g, 'zz'))
    .sort();

/** O relógio do aparelho em outro instante, andando: `new Date()`, `Date.now()` e `Date()`. */
const comORelogioEm = (ctx, instante) =>
  ctx.addInitScript((quando) => {
    const Real = Date;
    const salto = quando - Real.now();
    window.Date = new Proxy(Real, {
      construct: (alvo, a, novo) => Reflect.construct(alvo, a.length ? a : [Real.now() + salto], novo),
      apply: () => new Real(Real.now() + salto).toString(),
      get: (alvo, nome) => (nome === 'now' ? () => Real.now() + salto : Reflect.get(alvo, nome)),
    });
  }, instante);

/** Daqui a tantos dias, a uma hora do dia de São Paulo (UTC−3 o ano inteiro). */
const daquiA = (dias, hora, minuto) => {
  const d = new Date(Date.now() + dias * DIA_MS);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hora + 3, minuto);
};

/** O React assumiu a página: a `body` ganha a marca dele no fim do primeiro desenho, também quando ele refaz tudo. */
const assumiu = () => Object.keys(document.body ?? {}).some((k) => k.startsWith('__reactFiber$'));
/** Duas folgas seguidas da página: nada mais na fila do React. */
const folga = () => new Promise((ok) => requestIdleCallback(() => requestIdleCallback(() => ok(true), { timeout: 4000 }), { timeout: 4000 }));

/** Abre a página e devolve se o React a assumiu e o que ele disse de ter refeito. */
async function abrir(ctx, base, rota, preparar) {
  const page = await ctx.newPage();
  const ditos = [];
  page.on('pageerror', (e) => ditos.push(String(e?.message ?? e)));
  page.on('console', (m) => m.type() === 'error' && ditos.push(m.text()));
  try {
    if (preparar) await preparar(page);
    await page.goto(base + rota, { waitUntil: 'load', timeout: 60_000 });
    // A tela que manda para a entrada troca de página no meio: a pergunta que se perde aí não é defeito.
    const perguntar = (f) => page.evaluate(f).catch(() => false);
    let pronta = false;
    for (const fim = Date.now() + 30_000; !pronta && Date.now() < fim; ) {
      pronta = await perguntar(assumiu);
      if (!pronta) await dormir(100);
    }
    await perguntar(folga);
    await dormir(200);
    return { pronta, refez: ditos.filter((d) => SE_REFEZ.test(d)) };
  } finally {
    await page.close().catch(() => {});
  }
}

/** Abre todas, algumas por vez, e devolve o resultado de cada uma. */
async function abrirTodas(ctx, base, rotas) {
  const resultado = new Map();
  const fila = [...rotas];
  const uma = async () => {
    for (let rota = fila.shift(); rota; rota = fila.shift()) resultado.set(rota, await abrir(ctx, base, rota));
  };
  await Promise.all(Array.from({ length: JUNTAS }, uma));
  return resultado;
}

const VISITAS = [
  { quem: 'sem ninguém logado, daqui a 3 dias, de manhã', quando: () => daquiA(3, 8, 10), logado: false },
  { quem: 'com o presidente logado, daqui a 40 dias, à noite', quando: () => daquiA(40, 21, 40), logado: true },
];

export default async function outroDia({ nav, base, ok }) {
  const rotas = todasAsPaginas();
  ok(rotas.length > 80 && rotas.includes('/c/zz'), `o app montado tem ${rotas.length} páginas, e todas são abertas`);
  const sumidas = Object.keys(AINDA_SE_REFAZEM).filter((r) => !rotas.includes(r));
  ok(!sumidas.length, `toda página anotada como "ainda se refaz" existe na montagem${sumidas.length ? ` (${sumidas.join(', ')})` : ''}`);

  const novoContexto = async ({ quando, logado }) => {
    // Sem o programa que guarda as telas do quiosque: a página vem sempre da montagem.
    const ctx = await nav.newContext({ viewport: { width: 1280, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', serviceWorkers: 'block' });
    await comORelogioEm(ctx, quando());
    if (logado) {
      await comALojaEscolhida(ctx);
      await ctx.addInitScript((t) => localStorage.setItem('regen_token', t), tokenFalso({ categoria: 'presidente', nome: 'Rita Alves' }));
    }
    await ctx.route('**/socket.io/**', (r) => r.abort());
    await ctx.route('**/api/v1/**', (r) => responder(r, { message: 'ninguém responde aqui' }, logado ? 503 : 401));
    return ctx;
  };

  // Primeiro, a prova de que a conferência enxerga: o mesmo caminho, com o título trocado só no que veio pronto.
  const provado = await novoContexto(VISITAS[0]);
  let trocou = false;
  const comOTituloTrocado = (page) =>
    page.route('**/privacidade', async (rota) => {
      const r = await rota.fetch();
      const html = await r.text();
      const outro = html.replace(/(<h1[^>]*>)[^<]+/, '$1Escrito no dia da montagem');
      trocou = outro !== html;
      const { 'content-length': _tamanho, ...cabecalhos } = r.headers();
      await rota.fulfill({ status: r.status(), headers: cabecalhos, body: outro });
    });
  const prova = await abrir(provado, base, '/privacidade', comOTituloTrocado);
  await provado.close();
  ok(trocou && prova.pronta && prova.refez.length > 0, 'a página com o título de outro dia no que veio pronto é acusada (a conferência enxerga)');

  const aindaSeRefez = new Set();
  for (const visita of VISITAS) {
    const ctx = await novoContexto(visita);
    const abertas = await abrirTodas(ctx, base, rotas);
    await ctx.close();
    for (const [rota, r] of abertas) {
      ok(r.pronta, `${rota} — o React assumiu a página (${visita.quem})`);
      if (!(rota in AINDA_SE_REFAZEM)) ok(!r.refez.length, `${rota} — não se refaz ao abrir (${visita.quem})${r.refez.length ? `: ${umaLinha(r.refez[0], 200)}` : ''}`);
      else if (r.refez.length) aindaSeRefez.add(rota);
    }
  }
  // A anotada vale pela soma das visitas, e não por visita: de segunda a quinta, a semana da Escala é a mesma três dias depois (ERR-2070).
  for (const [rota, porque] of Object.entries(AINDA_SE_REFAZEM))
    ok(aindaSeRefez.has(rota), `${rota} — ainda se refaz ao abrir, como anotado (${porque}); se não se refaz mais, tire da lista`);
}
