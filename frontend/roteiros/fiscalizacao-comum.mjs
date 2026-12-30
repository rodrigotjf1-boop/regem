// O que os roteiros da Fiscalização têm em comum (`fiscalizacao.mjs`, os papéis; `fiscalizacao-visita.mjs`, "O fiscal está aqui"; `fiscalizacao-pasta.mjs`, a pasta): quem entra, o que cada resposta do
// servidor põe na tela, o que nunca é da gerência, e abrir, conferir e fechar uma tela com o servidor simulado de `fiscalizacao-simulada.mjs`.
//
// O relógio do aparelho fica em OUTRO dia de propósito: o dia e a hora da tela são os da loja, que o servidor diz.
import { comALojaEscolhida, tokenFalso, umaLinha } from './comum.mjs';
import { ate, botao, chega, conferencias, espacos, igual, painel, relogioEm, semAcento } from './medidas.mjs';
import { atender, CENTRO, G, NORTE, R, servidor } from './fiscalizacao-simulada.mjs';

const AGORA = Date.parse('2027-02-27T23:50:00-03:00');
export const HOJE = R.lista.hoje;
/** A largura das partes que conferem o que vai em cada envio. */
export const W = 1280;
const LARGURAS_DA_FOTO = [320, 375, 1440];
const alturaDe = (w) => (w < 700 ? 820 : 900);
export const CAMINHO = '/vencimentos?parte=fiscalizacao';
export const PARTES = '[aria-label="Partes de Vencimentos"]';
export const SEM_RESPOSTA = 'Não tive resposta do Regem. Confira a internet e toque de novo: o que já foi feito não se repete.';
export const FALTA = 'Confira os campos marcados.';
export const DE_ANTES = 'Não consegui atualizar agora. O que está na tela é da leitura anterior.';

const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Sérgio Lima' });
/** O gerente da Loja Norte. */
const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Paulo Reis', uni: NORTE.id });

// ── o que cada resposta põe na tela ──────────────────────────────────────────────────────────
export const naLista = (l) =>
  [
    ...(l.abertas ?? []).flatMap((x) => [x.titulo, x.texto]), l.faixa.titulo, l.faixa.texto, 'O que pede você', ...l.pede.flatMap((x) => [x.titulo, x.texto]), 'Os próximos dias',
    ...l.proximos.flatMap((x) => [x.quando, x.texto, x.qual]), 'Papéis do fiscal',
    ...l.itens.flatMap((x) => [x.orgao, `${x.que} · ${x.loja}`, x.assunto, x.chegou ?? 'Falta dizer', x.ultimo, x.seguro ?? 'Não tem', x.nome, x.nota]),
  ].filter(Boolean);
/** Tudo o que o servidor mandou do papel: a gaveta tem de mostrar cada pedaço. */
export const doPapel = (g) =>
  [
    g.sub, g.topo.titulo, g.topo.texto, g.diz.titulo, ...[...g.diz.linhas, ...g.prazo].flatMap((x) => [x.rotulo, x.valor, x.nota]), g.lei?.frase, g.lei?.lei, g.caixa,
    ...(g.antesDePagar ? ['Antes de pagar', ...g.antesDePagar.itens.flatMap((x) => [x.titulo, x.detalhe, x.rotulo, x.fonte?.lei]), g.antesDePagar.dica] : []),
    ...g.pontos.flatMap((x) => [x.texto, x.detalhe, x.rotulo]), ...g.fotos.map((x) => x.nome), ...g.historia.flatMap((x) => [x.quando, x.texto]),
  ].filter(Boolean);
export const daGerencia = (l) =>
  [
    ...(l.abertas ?? []).flatMap((x) => [x.titulo, x.texto]), l.faixa.titulo, l.faixa.texto, 'A sua parte', ...l.pontos.flatMap((x) => [x.texto, x.detalhe, x.rotulo]),
    ...(l.visitas ? ['As visitas da loja', ...l.visitas.flatMap((x) => [x.orgao, x.quando, x.soOrientou ? 'Só orientou' : 'Com o presidente'])] : []),
  ].filter(Boolean);

// ── o que nunca é da gerência ────────────────────────────────────────────────────────────────
/** As palavras do papel, e cada valor que só a resposta do presidente tem. */
const COM_PAPEL = ['procon', 'vigi', 'trab', 'bomb', 'dez'].map(G);
export const SO_DO_PRESIDENTE = [
  ...['auto de infração', 'pedido de informação', 'último dia', 'dia seguro', 'prazo escrito', 'prazo correndo', 'esperando a decisão', 'a loja soube em', 'urgente', 'protocolo'],
  ...['advogado', 'contabilidade', 'dr. reis', 'r$', '2026/88120', CENTRO.nome, R.lista.faixa.titulo, R.lista.faixa.texto],
  ...COM_PAPEL.flatMap((g) => [g.campos.numero, g.campos.assunto, g.topo.titulo, g.topo.texto]),
]
  .filter(Boolean)
  .map(semAcento);
/** Estas, soltas numa frase, já dizem algo do papel. O nome de quem cuida da contabilidade é palavra inteira: "escrita" também termina assim. */
const PALAVRAS = /\b(autos?|valor(es)?|prazos?|defesas?|multas?|rita)\b/g;
/** As duas frases da gerência que falam de prazo: o nome da outra parte da tela e o lembrete a quem está na loja, que não diz qual é. */
const PODE = ['papeis e prazos', 'se deixou papel, o prazo ja esta correndo.'];
/** O que a pessoa lê, e o que o leitor de tela diz dos botões e dos campos. */
const tudoNaTela = async (page) =>
  espacos(
    semAcento(
      await page.evaluate(() =>
        [...document.querySelectorAll('main, [role="dialog"], [role="alertdialog"], [aria-live]')]
          .flatMap((raiz) => [
            raiz.innerText,
            ...[...raiz.querySelectorAll('[aria-label], [placeholder], [title], [alt]')].flatMap((el) => ['aria-label', 'placeholder', 'title', 'alt'].map((a) => el.getAttribute(a) ?? '')),
          ])
          .join('\n'),
      ),
    ),
  );
/** O que há do papel na tela. `pode`: as frases desta tela que usam uma palavra dessas sem falar dele. */
export async function doPapelNaTela(page, pode = []) {
  const t = [...PODE, ...pode.map(semAcento)].reduce((s, frase) => s.replaceAll(frase, ' '), await tudoNaTela(page));
  return [...SO_DO_PRESIDENTE.filter((x) => t.includes(x)), ...new Set(t.match(PALAVRAS) ?? [])];
}

export function ajudantes({ nav, base, ok, foto }) {
  const { conferir, esc } = conferencias(ok);
  /** Os trechos na tela, até o prazo. */
  const mostra = async (loc, trechos, rotulo, prazo) => {
    const r = await chega(loc, trechos, prazo);
    ok(r.ok, `${rotulo}${r.ok ? '' : ` (falta: ${umaLinha(r.faltam.join(' | '), 300)})`}`);
  };
  /** O corpo de um envio, campo a campo. */
  const foi = (veio, esperado, rotulo) => ok(igual(veio, esperado), `${rotulo}${igual(veio, esperado) ? '' : ` (foi: ${umaLinha(JSON.stringify(veio), 420)})`}`);
  /** Nenhum destes textos na tela, até o prazo: o que estava lá pode levar um instante para sair. */
  const semNada = async (loc, textos, rotulo) => {
    let achou = textos;
    await ate(async () => {
      const t = espacos(await loc.textContent().catch(() => null));
      achou = textos.filter((x) => t.includes(x));
      return !achou.length;
    }, 4000);
    ok(!achou.length, `${rotulo}${achou.length ? ` (apareceu: ${umaLinha(achou.join(' | '))})` : ''}`);
  };

  async function abrir(w, { S = servidor(), token = S.nivel === 'gerente' ? GERENTE : PRESIDENTE, loja, caminho = CAMINHO, espera = PARTES } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await comALojaEscolhida(ctx, loja ?? (S.nivel === 'gerente' ? NORTE.id : 'todas'));
    await relogioEm(ctx, AGORA);
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), token);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    // Um erro aqui dentro deixaria a tela esperando para sempre: ele aparece no fim da parte.
    await page.route('**/api/v1/**', (route) =>
      atender(route, S).catch((e) => {
        if (!/closed|handled/i.test(String(e?.message))) S.desconhecidos.push(umaLinha(e?.message, 120));
      }),
    );
    await page.goto(base + caminho);
    await page.locator(espera).first().waitFor({ state: 'visible', timeout: 20000 });
    return { ctx, page, erros, S, main: page.locator('main') };
  }
  /** O fim de cada parte: nenhum erro na página e nada pedido fora do que o servidor tem. */
  async function fim({ ctx, page, erros, S }, onde) {
    ok(!erros.length, `${onde}: sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '), 300)})` : ''}`);
    ok(!(await page.getByText('Algo deu errado', { exact: true }).count()), `${onde}: a tela não caiu`);
    ok(!S.desconhecidos.length, `${onde}: nada pedido fora das rotas${S.desconhecidos.length ? ` (${umaLinha(S.desconhecidos.join(', '), 300)})` : ''}`);
    await page.close();
    await ctx.close();
  }
  /** Uma parte: o erro nela aparece como falha, e as outras seguem. */
  async function parte(nome, abre, passos) {
    let t;
    try {
      t = await abre();
      await passos(t);
      await fim(t, nome);
    } catch (e) {
      ok(false, `${nome}: parou no meio (${umaLinha(e?.message, 300)})`);
      await t?.ctx.close().catch(() => {});
    }
  }
  /** Uma largura de cada vez: a que parar no meio não esconde as outras. */
  const emCadaLargura = async (larguras, naLargura) => {
    for (const w of larguras) await naLargura(w).catch((e) => ok(false, `${w}: parou no meio (${umaLinha(e?.message, 300)})`));
  };

  /** Abre uma janela pelo botão da peça. */
  async function janela(page, peca, acao, titulo = acao, qual = painel) {
    await botao(peca, acao).click();
    const d = qual(page, titulo);
    await d.waitFor({ state: 'visible', timeout: 8000 });
    return d;
  }
  const escrever = async (d, id, texto) => {
    await d.locator(`#${id}`).fill('');
    await d.locator(`#${id}`).pressSequentially(texto);
  };
  /** As páginas do papel do fiscal: fotos ou um PDF. */
  const paginas = async (g, arquivos) => {
    await g.getByLabel('Arquivo do papel', { exact: true }).setInputFiles(arquivos);
    await botao(g, arquivos[0].mimeType === 'application/pdf' ? 'Tirar o PDF' : 'Mais uma página').waitFor({ state: 'visible', timeout: 15000 });
  };
  /** O toque que abre um arquivo em outra aba. */
  async function abreAba(page, tocar, rotulo) {
    const [aba] = await Promise.all([page.waitForEvent('popup', { timeout: 8000 }), tocar()]);
    ok(await ate(() => /^blob:/.test(aba.url())), `${rotulo} (${umaLinha(aba.url(), 60)})`);
    await aba.close();
  }
  async function nadaDoPapel(page, onde, pode) {
    const achou = await doPapelNaTela(page, pode);
    ok(!achou.length, `${onde}: nada do papel para a gerência${achou.length ? ` (apareceu: ${umaLinha(achou.join(' | '), 300)})` : ''}`);
  }
  /** As fotos desta largura, para olhar depois. `altura`: a tela cresce, para a página inteira caber. */
  const tirarFotos = (w) => async (page, nome, altura) => {
    if (!LARGURAS_DA_FOTO.includes(w)) return;
    if (altura) await page.setViewportSize({ width: w, height: altura });
    await page.screenshot({ path: foto(`${nome}-${w}.png`) });
    if (altura) await page.setViewportSize({ width: w, height: alturaDe(w) });
  };
  return { conferir, esc, mostra, foi, semNada, abrir, fim, parte, emCadaLargura, janela, escrever, paginas, abreAba, nadaDoPapel, tirarFotos };
}
