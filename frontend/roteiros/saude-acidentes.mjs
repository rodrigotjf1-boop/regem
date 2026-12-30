// Roteiro dos ACIDENTES de trabalho (mig 642; protótipo `mockups/regem-saude-e-seguranca.html`, "Alguém se machucou"), contra o app buildado,
// com o servidor simulado de `saude-loja-simulada.mjs`: cada resposta é a que a porta devolveu num banco de teste (ERR-1919), e cada gravação só
// é aceita com o corpo que a porta recebeu.
// - Pessoas › Saúde e segurança › Acidentes: a lista com o que falta comunicar, as situações, a busca e a loja; o endereço de um caso;
// - carregando, erro, releitura que falha, sem nenhum, só com o presidente, o caso que não é de quem abriu e a peça desligada;
// - abrir a ficha (o 192 primeiro), as três perguntas, o que não cabe na ficha, a foto do lugar, os dias que estão no ponto e o equipamento;
// - mandar ao contador com o PIN, por um link: duas pessoas no escritório, quem mudou no meio, a resposta que se perdeu, sem quem receba;
// - o número que fecha o caso, as cópias, por que aconteceu, a ação que vai à loja, o número errado e o caso aberto por engano;
// - o layout: nas 16 larguras, a lista, o caso e o diálogo mais cheio; em quatro, CADA momento e CADA diálogo, com nomes compridos (V45).
// `ROTEIRO_SO=oCaso,oContador`: só esses blocos (para acertar uma tela).
import { isDeepStrictEqual } from 'node:util';
import { ate, avisou, chega, focoEm, semAvisos, sumiu } from './medidas.mjs';
import {
  abertura, aparece, aViradaDaLista, botao, botoesDaLinha, campo, CHAVE, chegaram, DA_REDE, dia, dialogo, elo, emCadaLargura, emOutraAba, envios, escolha, ficha, FOTO, guardarOCopiado,
  inteiro, levou, limpo, medidor, oCopiado, osNomes, painel, quadro, rodarBlocos, semEspera, situacoesNaTela, TELA, texto, trocarDeLargura, ultimo,
} from './saude-comum.mjs';
import { CASO, filtrarCasos, NO_CASO, PIN, R, servidor, TODOS_OS_CASOS } from './saude-loja-simulada.mjs';
import { CENTRO, GERENTE, HOJE, NORTE } from './saude-trabalho-simulada.mjs';

const PARTE = `${TELA}?parte=acidentes`;
const TITULO = '#saude-acidentes-titulo';
const CORPO = '#saude-caso-corpo';
const LISTA = `GET ${TELA}/acidentes`;
const NAO_LEU = 'Não consegui carregar os acidentes agora. Nada mudou.';
const NAO_ABRIU = 'Não consegui abrir este caso agora. Nada mudou.';
const NAO_CABE = 'Tire "atestado" e "culpa" daqui.';
/** Um caso que não é de ninguém. */
const DE_NINGUEM = '00000000-0000-4000-8000-0000000000ff';

const casoDe = (nome) => R[nome].caso ?? R[nome];
const doEndereco = (id) => `${PARTE}&caso=${id}`;
/** Abre a página já num caso, no passo gravado. */
const noPasso = (abrir, w, nome, { id = CASO.bia, token, ...campos } = {}) =>
  abrir(w, { S: servidor({ casos: { [id]: nome }, ...campos }), ...(token && { token }), caminho: doEndereco(id), espera: `${CORPO}[data-caso="${id}"]` });
/** As leituras da lista, e as de um caso. */
const leituras = (S) => S.pedidos.filter((p) => /^GET \/saude-trabalho\/acidentes(\?|$)/.test(p));
const doCaso = (S, id = CASO.bia) => S.pedidos.filter((p) => p === `${LISTA}/${id}`);
const noCaso = (acao, id = CASO.bia) => `POST ${TELA}/acidentes/${id}/${acao}`;
const oEndereco = (page) => new URL(page.url()).search;
const fechar = async (page, d) => {
  await page.keyboard.press('Escape');
  return sumiu(d);
};
/** Gravou: o aviso do servidor aparece, e o diálogo fecha. */
async function gravou(ok, page, feito, d, r) {
  ok((await avisou(page, feito)) && (!d || (await sumiu(d))), `${r}: "${feito}"${d ? ', e o diálogo fecha' : ''}`);
  await semAvisos(page);
}

// ── a lista, como o servidor mandou ──────────────────────────────────────────────────────
const SITUACAO = { comunicar: 'Falta comunicar', com_contador: 'Com o contador', comunicado: 'Comunicado', desfeito: 'Aberto por engano' };
/** As situações contadas: a que não tem ninguém some, menos a escolhida. */
const contagemDe = ({ contagem: c }, escolhida) => [`Todos ${c.todos}`, ...Object.entries(SITUACAO).flatMap(([s, n]) => (c[s] || s === escolhida ? [`${n} ${c[s] ?? 0}`] : []))].join('|');
const quantos = ({ contagem: { todos }, linhas: { length: n } }) => `${n === todos ? n : `${n} de ${todos}`} ${todos === 1 ? 'caso' : 'casos'}`;
const resumo = (page) => page.locator(`${TITULO} + p`);
const naLista = (page) => osNomes(page.locator('main').getByRole('button', { name: /^Abrir: / }));
const linhaDa = (page, nome) => page.locator('main').locator('tr, li').filter({ has: page.getByRole('button', { name: inteiro(`Abrir: ${nome}`) }) }).last();
async function aListaInteira(ok, page, d, r, escolhida) {
  const nomes = d.linhas.map((l) => `Abrir: ${l.nome}`);
  const certa = await ate(async () => limpo(await resumo(page).textContent()) === quantos(d) && isDeepStrictEqual(await naLista(page), nomes));
  const faltou = [];
  for (const l of d.linhas) {
    const v = await chega(linhaDa(page, l.nome), [l.nome, l.sub, l.quando, l.selo.texto, l.frase], 2000);
    if (!v.ok) faltou.push(`${l.nome}: ${v.faltam.join(', ')}`);
  }
  ok(certa && !faltou.length, `${r}: "${quantos(d)}", na ordem e com as frases do servidor — ${limpo(await resumo(page).textContent())}; ${(await naLista(page)).join(' | ')}; faltou ${faltou.join(' / ')}`);
  const situacoes = await situacoesNaTela(page);
  ok(situacoes === contagemDe(d, escolhida), `${r}: as situações contadas — ${situacoes}`);
}

// ── o caso, como o servidor mandou ───────────────────────────────────────────────────────
const daLinha = (l) => [l.titulo, l.texto, l.selo?.texto].filter(Boolean);
const NAO_FICA = ['O papel do médico. Ele vai da pessoa direto para o contador.', 'O diagnóstico, o remédio e o código da doença.', 'De quem foi a culpa.'];
/** O que há para tocar no caso, na ordem da tela. O link da lei abre em outra aba e fica de fora. */
const paraTocar = (c) => [
  ...[...c.fazer, ...c.prazos.linhas, ...c.papeis, ...c.acoes.linhas].flatMap(botoesDaLinha), ...(c.acoes.linhas.length ? ['Ver as ações da loja'] : []),
  ...c.ficha.fotos.flatMap((_, i) => [`Ver a foto ${i + 1}`, ...(c.podeGravar ? [`Apagar a foto ${i + 1}`] : [])]), ...c.ficha.botoes.map((b) => b.rotulo),
];
async function oCasoInteiro(ok, page, c, r) {
  const falta = [];
  const tem = async (onde, trechos, de) => {
    const t = await chega(onde, trechos.filter(Boolean), 4000);
    if (!t.ok) falta.push(`${de}: ${t.faltam.join(' | ')}`);
  };
  const corpo = page.locator(CORPO);
  const nele = await aparece(page.locator(`${CORPO}[data-caso="${c.id}"][data-momento="${c.momento}"]`));
  await tem(page.locator('main'), [`Acidentes › ${c.nome}`, c.sub], 'topo');
  await tem(corpo, [c.faixa.titulo, c.faixa.texto], 'faixa');
  const quadros = {
    'O que fazer agora': c.fazer.flatMap(daLinha),
    'Os prazos': [...c.prazos.linhas.flatMap(daLinha), c.prazos.dica, ...c.prazos.fontes.map((f) => f.nome)],
    'Mandado ao contador': c.papeis.flatMap(daLinha),
    'O que muda na loja': c.acoes.linhas.length ? [c.acoes.conta, ...c.acoes.linhas.flatMap(daLinha)] : [],
    'A ficha': [...c.ficha.dados.flatMap((d) => [d.rotulo, d.valor, d.sub]), ...c.ficha.fotos.flatMap((f, i) => [`Foto ${i + 1}`, f.sub])],
    'O que não fica aqui': NAO_FICA,
  };
  // O quadro sem nada dentro não aparece.
  const devem = Object.keys(quadros).filter((q) => quadros[q].length);
  for (const q of devem) await tem(quadro(page, q), quadros[q], q);
  const naTela = await corpo.getByRole('region').evaluateAll((els) => els.map((e) => e.querySelector('h3').textContent.trim()));
  ok(nele && !falta.length && isDeepStrictEqual(naTela, devem), `${r}: o caso com as frases do servidor — ${naTela.join(' | ')}; faltou ${falta.join(' / ')}`);
  const toques = await osNomes(corpo.locator('button, a[href]:not([target])'));
  ok(isDeepStrictEqual(toques, paraTocar(c)), `${r}: e os botões dele — ${toques.join(' | ')}`);
}
/** Os rótulos dos campos de um diálogo, na ordem da tela. */
const osCampos = (d) => d.locator('label').evaluateAll((els) => els.map((e) => e.textContent.trim()));

// ── a simulação filtra como o serviço ────────────────────────────────────────────────────
async function aSimulacao({ ok }) {
  for (const [consulta, r] of Object.entries(R.acidentes))
    ok(isDeepStrictEqual(filtrarCasos(TODOS_OS_CASOS, Object.fromEntries(new URLSearchParams(consulta))), r), `simulação: "${consulta}" filtra e conta como o serviço`);
  ok(isDeepStrictEqual(filtrarCasos(R['acidentes · gerente']), R['acidentes · gerente']), 'simulação: sem filtro, a lista do gerente é a gravada');
}

async function osAcidentes({ abrir, fim, ok }) {
  const todos = R.acidentes[''];
  for (const w of [1280, 375]) {
    const a = await abrir(w);
    const { page, S } = a;
    const r = `${w}px acidentes`;
    const main = page.locator('main');
    await aListaInteira(ok, page, todos, r);
    ok(leituras(S).join('|') === LISTA && !S.pedidos.some((p) => /^GET \/saude-trabalho(\/loja)?(\?|$)/.test(p)), `${r}: lê a lista uma vez, sem consulta, e nem a equipe nem a loja — ${S.pedidos.join(' | ')}`);
    ok((await botao(main, 'Acidentes').getAttribute('aria-pressed')) === 'true', `${r}: na barra das partes, "Acidentes" fica marcada`);

    // a situação, a busca e a loja vão ao servidor
    for (const s of ['comunicar', 'desfeito']) {
      await ficha(page, SITUACAO[s]).click();
      await aListaInteira(ok, page, R.acidentes[`situacao=${s}`], `${r}, ${SITUACAO[s]}`, s);
      ok(leituras(S).at(-1) === `${LISTA}?situacao=${s}` && (await ficha(page, SITUACAO[s]).getAttribute('aria-pressed')) === 'true', `${r}: "${SITUACAO[s]}" vai ao servidor, e fica marcada — ${leituras(S).at(-1)}`);
    }
    await ficha(page, 'Todos').click();
    await aListaInteira(ok, page, todos, `${r}, de volta`);
    const antes = leituras(S).length;
    const busca = page.locator('#acidentes-busca');
    await busca.pressSequentially('cozinh', { delay: 40 });
    await aListaInteira(ok, page, R.acidentes['busca=cozinh'], `${r}, pela função`);
    ok(leituras(S).at(-1) === `${LISTA}?busca=cozinh` && leituras(S).length - antes < 'cozinh'.length, `${r}: a busca vai ao servidor, e não uma vez por letra — ${leituras(S).slice(antes).join(' | ')}`);
    await busca.fill('ninguém assim');
    ok((await chega(main, ['Nenhum acidente com esse filtro', 'Mude a busca, a loja ou a situação.'])).ok && !(await naLista(page)).length, `${r}: sem resultado, diz o que mudar`);
    await botao(main, 'Limpar filtros').click();
    await aListaInteira(ok, page, todos, `${r}, sem os filtros`);
    ok((await busca.inputValue()) === '', `${r}: "Limpar filtros" também esvazia a busca`);
    await page.locator('#acidentes-loja').selectOption(NORTE);
    await aListaInteira(ok, page, R.acidentes[`loja=${NORTE}`], `${r}, da Loja Norte`);
    await page.locator('#acidentes-loja').selectOption(CENTRO);
    await ate(() => leituras(S).at(-1) === `${LISTA}?loja=${CENTRO}`);
    await ficha(page, 'Comunicado').click();
    await aListaInteira(ok, page, R.acidentes[`situacao=comunicado&loja=${CENTRO}`], `${r}, os comunicados do Centro`, 'comunicado');
    ok(leituras(S).at(-1) === `${LISTA}?situacao=comunicado&loja=${CENTRO}`, `${r}: os dois filtros vão juntos — ${leituras(S).at(-1)}`);

    // abrir e voltar: o endereço acompanha, e a lista é lida de novo com o filtro de antes
    await botao(main, 'Abrir: Bia').click();
    await oCasoInteiro(ok, page, casoDe('caso · depois da ação'), `${r}, o caso da Bia`);
    ok(oEndereco(page) === `?parte=acidentes&caso=${CASO.bia}`, `${r}: o endereço é o do caso — ${oEndereco(page)}`);
    const lidas = leituras(S).length;
    await botao(main, 'Voltar aos acidentes').click();
    await aListaInteira(ok, page, R.acidentes[`situacao=comunicado&loja=${CENTRO}`], `${r}, na volta`, 'comunicado');
    ok(leituras(S).length === lidas + 1 && oEndereco(page) === '?parte=acidentes' && (await focoEm(page, TITULO.slice(1))), `${r}: na volta a lista é lida de novo, e o cursor vai ao título — ${oEndereco(page)}`);
    ok(!S.envios.length, `${r}: olhar não grava nada`);
    await fim(r, a);
  }

  // o endereço de um aviso abre direto no caso, sem ler a lista; e o de ninguém diz isso
  const a = await noPasso(abrir, 1280, 'feito · com a luva');
  await oCasoInteiro(ok, a.page, casoDe('feito · com a luva'), 'o endereço do caso');
  ok(doCaso(a.S).length === 1 && !leituras(a.S).length, `o endereço do caso: lê só ele — ${a.S.pedidos.join(' | ')}`);
  await fim('o endereço do caso', a);
  const b = await abrir(1280, { caminho: doEndereco(DE_NINGUEM), espera: 'main' });
  const main = b.page.locator('main');
  ok((await chega(main.getByRole('alert'), [R['recusa · caso que não existe'].corpo.message])).ok && !(await botao(main, 'Tentar de novo').count()), 'o endereço de um caso que não é de quem abriu diz isso, sem prometer nova tentativa');
  await botao(main, 'Voltar aos acidentes').click();
  await aListaInteira(ok, b.page, todos, 'e a volta mostra a lista');
  await fim('o endereço de ninguém', b);
}

// ── os estados ─────────────────────────────────────────────────────────────────────────
async function osEstados({ abrir, fim, ok }) {
  const todos = R.acidentes[''];
  const noMain = (page, trechos) => chega(page.locator('main'), trechos);
  const a = await abrir(1280, { S: servidor({ atrasos: { [LISTA]: 1500 }, falhas: [{ rota: LISTA, status: 500 }] }), espera: 'main' });
  const { page, S } = a;
  const main = page.locator('main');
  ok((await noMain(page, ['Carregando os acidentes…'])).ok, 'estados: "Carregando os acidentes…" enquanto a lista não vem');
  ok((await noMain(page, [NAO_LEU])).ok && limpo(await resumo(page).textContent()) === '—', 'estados: a lista que não veio diz isso, e não conta zero');
  await botao(main, 'Tentar de novo').click();
  await aListaInteira(ok, page, todos, 'estados, a nova tentativa');
  // outro filtro que falhou: a lista de antes não fica como se fosse a dele, e o filtro continua na tela
  S.falhas.push({ rota: LISTA, status: 503 });
  await page.locator('#acidentes-loja').selectOption(NORTE);
  ok((await noMain(page, [NAO_LEU])).ok && !(await naLista(page)).length && (await page.locator('#acidentes-loja').inputValue()) === NORTE, 'estados: com outro filtro que falhou, a lista de antes não fica como se fosse a dele');
  await botao(main, 'Tentar de novo').click();
  await aListaInteira(ok, page, R.acidentes[`loja=${NORTE}`], 'estados, a loja escolhida');
  await page.locator('#acidentes-loja').selectOption('');
  await aListaInteira(ok, page, todos, 'estados, todas as lojas');

  // a volta de um caso com a releitura que falhou: fica a lista de antes, com o aviso
  await botao(main, 'Abrir: Nilo').click();
  await oCasoInteiro(ok, page, casoDe('caso · prazo passado'), 'estados, o prazo que passou');
  S.falhas.push({ rota: LISTA, status: 503 });
  await botao(main, 'Voltar aos acidentes').click();
  ok((await noMain(page, ['A lista é a da leitura de antes.'])).ok && (await naLista(page)).length === todos.linhas.length, 'estados: a releitura que falhou guarda a lista de antes, com o aviso');
  await botao(main, 'Tentar de novo').click();
  ok(await sumiu(page.getByText('A lista é a da leitura de antes.')), 'estados: e o aviso sai quando ela volta');
  await fim('estados', a);

  // o caso que não veio
  const rota = `${LISTA}/${CASO.bia}`;
  const b = await abrir(1280, { S: servidor({ atrasos: { [rota]: 1500 }, falhas: [{ rota, status: 500 }] }), caminho: doEndereco(CASO.bia), espera: 'main' });
  ok((await noMain(b.page, ['Carregando o caso…'])).ok, 'estados: "Carregando o caso…" enquanto ele não vem');
  ok((await noMain(b.page, [NAO_ABRIU])).ok, 'estados: o caso que não veio diz isso');
  await botao(b.page.locator('main'), 'Tentar de novo').click();
  await oCasoInteiro(ok, b.page, casoDe('caso · depois da ação'), 'estados, o caso na nova tentativa');
  await fim('estados, o caso', b);

  // nenhum acidente
  const c = await abrir(1280, { S: servidor({ casos: {}, acidentes: 'acidentes · nenhum' }) });
  ok((await noMain(c.page, ['Nenhum acidente anotado', 'Ela fica pronta para o contador comunicar dentro do prazo.'])).ok, 'estados, nenhum: diz o que fazer se alguém se machucar');
  ok(!(await c.page.locator('#acidentes-busca').count()) && (await botao(c.page.locator('main'), 'Alguém se machucou').isVisible()), 'estados, nenhum: sem filtro para nada, e com o botão de abrir a ficha');
  await fim('estados, nenhum', c);

  const e = await abrir(1280, { S: servidor({ ligada: false }), espera: 'main' });
  ok((await noMain(e.page, ['Esta tela não está aberta para você'])).ok && !leituras(e.S).length, 'estados, desligada: os acidentes nem são pedidos');
  await fim('estados, desligada', e);
}

async function oGerente({ abrir, fim, ok }) {
  const dele = R['acidentes · gerente'];
  const a = await abrir(1280, { S: servidor({ nivel: 'gerente' }), token: GERENTE });
  const { page, S } = a;
  const main = page.locator('main');
  await aListaInteira(ok, page, dele, 'gerente');
  ok(!(await page.locator('#acidentes-loja').count()) && !(await main.getByText('Aberto por engano').count()), 'gerente: sem escolher a loja, e sem saber que houve um aberto por engano');
  await botao(main, 'Abrir: Bia').click();
  await oCasoInteiro(ok, page, casoDe('caso · gerente'), 'gerente, o caso');
  await botao(main, 'Voltar aos acidentes').click();
  // só a equipe da loja dele
  const d = await dialogo(page, main, 'Alguém se machucou');
  const quantosDele = R['quem · gerente'].pessoas.length + 1;
  ok((await ate(async () => (await campo(d, 'Quem se machucou').locator('option').count()) === quantosDele)) && !(await campo(d, 'Em que loja foi').count()), 'gerente: abre a ficha só de quem é da loja dele');
  ok(!S.doPresidente.length && !S.envios.length, `gerente: nenhum pedido do que é do presidente — ${[...S.doPresidente, ...S.envios.map((x) => x.rota)].join(' | ')}`);
  await fim('gerente', a);

  // com o ajuste desligado, nem a lista, nem o nome, nem o botão
  const recusa = R['recusa · acidentes fechados'].corpo.message;
  const b = await abrir(1280, { S: servidor({ nivel: 'gerente', fechados: true }), token: GERENTE, espera: 'main' });
  ok((await chega(b.page.locator('main'), ['Os acidentes ficam com o presidente', recusa])).ok, 'gerente, fechado: diz com quem falar, com a frase do servidor');
  ok(!(await b.page.locator(TITULO).count()) && !(await botao(b.page.locator('main'), 'Alguém se machucou').count()), 'gerente, fechado: sem lista, sem contagem e sem abrir a ficha');
  await fim('gerente, fechado', b);
  const c = await abrir(1280, { S: servidor({ nivel: 'gerente', fechados: true }), token: GERENTE, caminho: doEndereco(CASO.bia), espera: 'main' });
  const t = await chega(c.page.locator('main').getByRole('alert'), [recusa]);
  ok(t.ok && !(await c.page.locator('main').getByText('Bia').count()) && !(await botao(c.page.locator('main'), 'Tentar de novo').count()), 'gerente, fechado: o endereço de um caso diz o mesmo, sem o nome');
  await fim('gerente, fechado, o endereço', c);
}

// ── alguém se machucou ─────────────────────────────────────────────────────────────────�
async function abrirOCaso({ abrir, fim, ok }) {
  const rota = `POST ${TELA}/acidentes`;
  const a = await abrir(1280, { S: servidor({ casos: {}, acidentes: 'acidentes · nenhum' }) });
  const { page, S } = a;
  const main = page.locator('main');
  let d = await dialogo(page, main, 'Alguém se machucou');
  ok((await chega(d, ['A pessoa precisa de ajuda agora? Ligue 192', 'Eu não dou orientação médica.', R.quem.dica, 'A loja comunica mesmo que a pessoa não fique fora.'])).ok, 'abrir: primeiro a pessoa, com o 192 no alto');
  ok(await ate(() => page.evaluate(() => !!document.activeElement?.matches('[data-foco-inicial]') && /Ligue 192/.test(document.activeElement.textContent))), 'abrir: o cursor começa no aviso, e não na ficha');
  const [daLoja, quem, oDia] = [campo(d, 'Em que loja foi'), campo(d, 'Quem se machucou'), campo(d, 'O dia')];
  ok(isDeepStrictEqual(await quem.locator('option').allTextContents(), ['Escolha a pessoa', ...R.quem.pessoas.map((p) => `${p.nome}, ${p.sub}`)]), 'abrir: a equipe da loja primeiro, com a função e a loja de cada um');
  ok((await oDia.inputValue()) === R.quem.hoje && (await campo(d, 'A que horas foi (opcional)').inputValue()) === '' && (await semEspera(botao(d, 'Abrir a ficha'))), 'abrir: o dia nasce no hoje da loja, e sem a pessoa não dá para abrir');

  // a outra loja: a pessoa escolhida sai, e nada vai com a loja de antes enquanto a nova não chega
  await quem.selectOption(NO_CASO.Ana);
  S.atrasos[`${LISTA}/quem`] = 1200;
  await daLoja.selectOption(NORTE);
  await quem.selectOption(NO_CASO.Ana);
  ok(await semEspera(botao(d, 'Abrir a ficha')), 'abrir: enquanto a equipe da outra loja não chega, não dá para abrir');
  ok(await ate(async () => (await quem.locator('option').nth(1).textContent()).startsWith('Bruna')), 'abrir: a outra loja traz a equipe dela primeiro');
  ok(S.pedidos.includes(`${LISTA}/quem?loja=${NORTE}`), 'abrir: a loja escolhida vai ao servidor');
  await daLoja.selectOption(CENTRO);
  ok((await ate(async () => (await quem.locator('option').nth(1).textContent()).startsWith('Ana'))) && (await quem.inputValue()) === '', 'abrir: trocar de loja limpa a pessoa');

  await quem.selectOption(NO_CASO.Bia);
  await oDia.fill('2027-02-24');
  ok((await chega(d, [`De ${dia(R.quem.de)} a ${dia(R.quem.hoje)}.`])).ok && (await semEspera(botao(d, 'Abrir a ficha'))), 'abrir: um dia que ainda não chegou não serve');
  await oDia.fill('2027-02-22');
  // a resposta se perde: a nova tentativa leva a mesma chave, e não abre dois casos
  S.falhas.push({ rota, semRede: true, aplica: true });
  await botao(d, 'Abrir a ficha').click();
  ok((await chega(d.getByRole('alert'), [DA_REDE])).ok, 'abrir: a resposta que se perdeu diz isso');
  const chave = ultimo(S, rota)?.pedido;
  await botao(d, 'Abrir a ficha').click();
  ok(await levou(S, rota, { loja: CENTRO, pessoa: NO_CASO.Bia, dia: '2027-02-22' }), `abrir: vai só a loja, a pessoa e o dia — ${texto(ultimo(S, rota))}`);
  ok((await chegaram(S, rota, 2)) && CHAVE.test(chave) && ultimo(S, rota).pedido === chave, 'abrir: a nova tentativa leva a mesma chave');
  await gravou(ok, page, R['feito · abrir'].feito, d, 'abrir');
  await oCasoInteiro(ok, page, casoDe('feito · abrir'), 'abrir, o caso');
  ok(oEndereco(page) === `?parte=acidentes&caso=${CASO.bia}`, `abrir: a tela vai direto para o caso — ${oEndereco(page)}`);

  // a mesma pessoa no mesmo dia: em vez de um caso repetido, a ficha que já existe
  await botao(main, 'Voltar aos acidentes').click();
  d = await dialogo(page, main, 'Alguém se machucou');
  await campo(d, 'Quem se machucou').selectOption(NO_CASO.Bia);
  await campo(d, 'O dia').fill('2027-02-22');
  await botao(d, 'Abrir a ficha').click();
  ok((await chega(d.getByRole('alert'), [R['recusa · já aberto'].corpo.message])).ok, 'já aberto: diz que há um caso dela nesse dia');
  await botao(d, 'Abrir a ficha que já existe').click();
  ok((await sumiu(d)) && (await aparece(page.locator(`${CORPO}[data-caso="${CASO.bia}"]`))), 'já aberto: e leva à ficha que já existe');
  await fim('abrir', a);

  // a equipe que não veio, e a leitura que falhou ao trocar de loja
  const b = await abrir(1280, { S: servidor({ casos: {}, acidentes: 'acidentes · nenhum', falhas: [{ rota: `${LISTA}/quem`, status: 500 }] }) });
  d = await dialogo(b.page, b.page.locator('main'), 'Alguém se machucou');
  ok((await chega(d, ['Não consegui ler a equipe agora.', 'Ligue 192'])).ok && !(await campo(d, 'Quem se machucou').count()), 'abrir: a equipe que não veio diz isso, e o 192 continua lá');
  await botao(d, 'Tentar de novo').click();
  await campo(d, 'Quem se machucou').selectOption(NO_CASO.Bia);
  b.S.falhas.push({ rota: `${LISTA}/quem`, status: 503 });
  await campo(d, 'Em que loja foi').selectOption(NORTE);
  await chega(d, ['Não consegui ler a equipe agora.']);
  await campo(d, 'Quem se machucou').selectOption(NO_CASO.Bia);
  ok((await semEspera(botao(d, 'Abrir a ficha'))) && !b.S.envios.length, 'abrir: com a equipe da outra loja sem ler, a ficha não abre com a de antes');
  await fim('abrir, sem a equipe', b);
}

// ── a ficha, da primeira pergunta à última ───────────────────────────────────────────────
const NAO_ESCREVA = 'Não escreva o que o médico disse, nem de quem foi a culpa.';
async function oCaso({ abrir, fim, ok }) {
  const a = await noPasso(abrir, 1280, 'feito · abrir');
  const { page, S } = a;
  const main = page.locator('main');
  const daFicha = noCaso('ficha');
  const versao = (nome) => casoDe(nome).versao;
  await oCasoInteiro(ok, page, casoDe('feito · abrir'), 'caso aberto');
  ok((await elo(page.locator(CORPO), 'Anotar no ponto').getAttribute('href')) === '/pessoas', 'caso aberto: os dias parados se anotam no ponto, por um link');

  // as três perguntas, e o que não cabe
  let d = await dialogo(page, main, 'Responder: Responder três perguntas', 'Responder três perguntas');
  ok(isDeepStrictEqual(await osCampos(d), ['A que horas foi', 'O que a pessoa fazia', 'Onde foi', 'Quem viu']) && (await chega(d, [NAO_ESCREVA])).ok, `perguntas: só o que falta, e o aviso do que não se escreve — ${(await osCampos(d)).join(' | ')}`);
  ok(await ate(() => campo(d, 'A que horas foi').evaluate((e) => e === document.activeElement)), 'perguntas: o cursor começa na hora');
  await campo(d, 'O que a pessoa fazia').fill('Está de atestado, e a culpa foi dela');
  await botao(d, 'Guardar').click();
  ok((await chega(d, [NAO_CABE, R['recusa · não cabe na ficha'].corpo.message])).ok && (await campo(d, 'O que a pessoa fazia').getAttribute('aria-invalid')) === 'true', 'perguntas: o que não cabe não entra, e a tela mostra as palavras embaixo do campo');
  ok((await campo(d, 'O que a pessoa fazia').inputValue()) === 'Está de atestado, e a culpa foi dela' && !(await page.locator('[aria-live="polite"][aria-atomic="false"]').getByText('atestado').count()), 'perguntas: o texto fica para a pessoa corrigir, e as palavras só ali');
  await campo(d, 'O que a pessoa fazia').fill('Tirava o cesto  do óleo ');
  ok(await sumiu(d.getByText(NAO_CABE)), 'perguntas: mudou o texto, o aviso sai');
  await campo(d, 'Quem viu').fill('T');
  ok((await chega(d, ['Escreva um pouco mais.'])).ok && (await semEspera(botao(d, 'Guardar'))), 'perguntas: uma letra só não é um nome');
  await campo(d, 'Quem viu').fill('Téo');
  await campo(d, 'A que horas foi').fill('21:40');
  await campo(d, 'Onde foi').fill('Cozinha, na fritadeira nova');
  await botao(d, 'Guardar').click();
  ok(await levou(S, daFicha, { hora: '21:40', onde: 'Cozinha, na fritadeira nova', fazia: 'Tirava o cesto do óleo', viu: 'Téo', versao: versao('feito · abrir') }), `perguntas: vão as respostas limpas — ${texto(ultimo(S, daFicha))}`);
  await gravou(ok, page, R['feito · perguntas, sem quem receba'].feito, d, 'perguntas');
  await oCasoInteiro(ok, page, casoDe('feito · perguntas'), 'perguntas, o caso');

  // a foto do lugar: guarda, abre em outra aba e apaga
  d = await dialogo(page, main, 'Mandar: Uma foto do lugar', 'Uma foto do lugar');
  ok((await chega(d, ['Sem a pessoa na foto. Ela fica só nesta ficha, e não vai ao contador.'])).ok && (await semEspera(botao(d, 'Guardar'))), 'foto: sem a pessoa, e só na ficha');
  await campo(d, 'A foto').setInputFiles({ ...FOTO, name: 'papel.pdf', mimeType: 'application/pdf' });
  ok((await chega(d, ['Este arquivo não é uma foto. Mande JPG, PNG ou WebP.'])).ok && (await semEspera(botao(d, 'Guardar'))), 'foto: um papel não serve');
  await campo(d, 'A foto').setInputFiles({ ...FOTO, name: 'fritadeira.jpg' });
  await botao(d, 'Guardar').click();
  ok((await levou(S, noCaso('foto'), {})) && S.arquivo?.nome === 'fritadeira.jpg', `foto: vai só a foto — ${texto(S.arquivo)}`);
  await gravou(ok, page, R['feito · foto do lugar'].feito, d, 'foto');
  await oCasoInteiro(ok, page, casoDe('feito · foto do lugar'), 'foto, o caso');
  const [foto] = casoDe('feito · foto do lugar').ficha.fotos;
  const url = await emOutraAba(page, () => botao(main, 'Ver a foto 1').click());
  ok(url && S.pedidos.includes(`${LISTA}/${CASO.bia}/fotos/${foto.id}`), `foto: abre em outra aba — ${url}`);
  d = await dialogo(page, main, 'Apagar a foto 1', 'Apagar esta foto?');
  ok((await chega(d, [foto.sub, 'Ela sai de vez, e não dá para trazer de volta.'])).ok, 'apagar a foto: diz qual e que não volta');
  await botao(d, 'Apagar').click();
  ok(await levou(S, noCaso(`fotos/${foto.id}/tirar`), {}), 'apagar a foto: vai a que estava na tela');
  await gravou(ok, page, R['feito · foto apagada'].feito, d, 'apagar a foto');
  await oCasoInteiro(ok, page, casoDe('feito · foto apagada'), 'apagar a foto, o caso');

  // a parte do corpo e se foi atendida: onde e quando só aparecem com o "Foi"
  d = await dialogo(page, main, 'Responder: Completar a ficha', 'Completar a ficha');
  ok(!(await campo(d, 'Onde foi atendida (opcional)').count()) && !(await d.getByRole('radio', { checked: true }).count()), 'completar: nenhuma resposta vem marcada');
  await campo(d, 'Parte do corpo').selectOption({ label: 'Mão direita' });
  await escolha(d, 'Foi').check();
  await campo(d, 'Onde foi atendida (opcional)').fill('na UPA');
  await campo(d, 'A que horas foi atendida (opcional)').fill('22:25');
  await botao(d, 'Guardar').click();
  ok(
    await levou(S, daFicha, { parte: 'mao_direita', atendida: true, atendidaOnde: 'na UPA', atendidaHora: '22:25', versao: versao('feito · foto apagada') }),
    `completar: vai a parte da lista, e só o lugar e a hora em que foi atendida — ${texto(ultimo(S, daFicha))}`,
  );
  await gravou(ok, page, R['feito · completar'].feito, d, 'completar');
  await oCasoInteiro(ok, page, casoDe('feito · completar'), 'completar, o caso');

  // os dias parados são os do ponto: aqui só se diz quais
  const [fora] = casoDe('feito · completar').dialogos.afastamento;
  d = await dialogo(page, main, 'Dizer quais: A loja paga os dias parados', 'Os dias parados');
  ok(!(await d.locator('input[type="date"]').count()) && (await elo(d, 'Pessoas › Gerenciamento de ponto').getAttribute('href')) === '/pessoas' && (await d.getByRole('radio', { name: /^Nenhum destes/ }).count()) === 1, 'dias parados: não se escreve data aqui, e o link leva ao ponto');
  await escolha(d, fora.texto).check();
  await botao(d, 'Guardar').click();
  ok(await levou(S, noCaso('afastamento'), { afastamento: fora.id, versao: versao('feito · completar') }), 'dias parados: vai qual deles é o deste acidente');
  await gravou(ok, page, R['feito · dias parados'].feito, d, 'dias parados');
  await oCasoInteiro(ok, page, casoDe('feito · dias parados'), 'dias parados, o caso');

  // o equipamento que a função pede
  const { equipamento } = casoDe('feito · dias parados').dialogos;
  d = await dialogo(page, main, `Responder: ${equipamento.titulo}`, equipamento.titulo);
  ok((await chega(d, [...equipamento.opcoes.flatMap((o) => [o.titulo, o.sub]), equipamento.dica])).ok && (await semEspera(botao(d, 'Guardar'))), 'equipamento: as respostas do servidor, e nenhuma vem marcada');
  await d.getByRole('radio', { name: new RegExp(`^${equipamento.opcoes[0].titulo}`) }).check();
  await botao(d, 'Guardar').click();
  ok(await levou(S, daFicha, { equipamento: 'estava', versao: versao('feito · dias parados') }), `equipamento: vai só a resposta — ${texto(ultimo(S, daFicha))}`);
  await gravou(ok, page, R['feito · com a luva'].feito, d, 'equipamento');
  await oCasoInteiro(ok, page, casoDe('feito · com a luva'), 'equipamento, o caso');

  // o recado à pessoa: o papel do médico vai direto ao contador
  const { papel } = casoDe('feito · com a luva').dialogos.recados;
  await guardarOCopiado(page);
  d = await dialogo(page, main, 'Ver o recado: O papel do médico', papel.titulo);
  await botao(d, 'Copiar').click();
  ok((await avisou(page, 'Texto copiado.')) && (await oCopiado(page)) === papel.texto, 'recado: pronto para copiar, com o papel do médico indo direto ao contador');
  await semAvisos(page);
  await fechar(page, d);

  // "Mudar a ficha" abre tudo, com o que já foi dito
  d = await dialogo(page, main, 'Mudar a ficha', 'A ficha');
  const [dita, valores] = [casoDe('feito · com a luva').respostas, {}];
  for (const rotulo of ['O dia', 'A que horas foi', 'O que a pessoa fazia', 'Onde foi', 'Quem viu', 'Parte do corpo', 'Onde foi atendida (opcional)', 'A que horas foi atendida (opcional)']) valores[rotulo] = await campo(d, rotulo).inputValue();
  ok(isDeepStrictEqual(Object.values(valores), [dita.dia, dita.hora, dita.fazia, dita.onde, dita.viu, dita.parte, dita.atendidaOnde, dita.atendidaHora]) && (await semEspera(botao(d, 'Guardar'))), `mudar a ficha: vem com o que já foi dito, e sem mudança não há o que guardar — ${texto(valores)}`);
  await fechar(page, d);
  await fim('caso', a);

  // outra pessoa mudou a ficha no meio: nada grava, e a tela mostra a de agora
  const b = await noPasso(abrir, 1280, 'feito · completar');
  d = await dialogo(b.page, b.page.locator('main'), `Responder: ${equipamento.titulo}`, equipamento.titulo);
  await d.getByRole('radio', { name: new RegExp(`^${equipamento.opcoes.find((o) => o.valor === 'sem').titulo}`) }).check();
  b.S.casos[CASO.bia] = structuredClone(casoDe('feito · com a luva'));
  await botao(d, 'Guardar').click();
  ok((await avisou(b.page, R['recusa · caso mudou'].corpo.message)) && (await sumiu(d)), 'mudou no meio: não grava, e o diálogo fecha');
  await semAvisos(b.page);
  await oCasoInteiro(ok, b.page, casoDe('feito · com a luva'), 'mudou no meio, o caso de agora');
  await fim('mudou no meio', b);
}

// ── mandar ao contador ─────────────────────────────────────────────────────────────────�
const doPin = (d) => campo(d, 'Digite o seu PIN de aprovação');
const O_QUE_FOI = R.chamadas['feito · mandado'].corpo.texto;
async function oContador({ abrir, fim, ok }) {
  const rota = noCaso('mandar');
  const duas = casoDe('caso · duas pessoas recebem');
  const { mandar } = duas.dialogos;
  let a = await noPasso(abrir, 1280, 'caso · duas pessoas recebem', { pendente: true });
  let { page, S } = a;
  let main = page.locator('main');
  let d = await dialogo(page, main, 'Ver e mandar: Mandar ao contador', 'Mandar ao contador');
  const oTexto = campo(d, 'O que vai');
  ok((await oTexto.inputValue()) === mandar.texto && (await chega(d, ['Cada pessoa recebe um link com código. Quem envia a comunicação ao governo é o contador.', R.pin.frase])).ok, 'mandar: o texto pronto, quem comunica é o contador, e a frase secreta antes do PIN');
  ok(await ate(() => page.evaluate(() => !!document.activeElement?.matches('p[data-foco-inicial]'))), 'mandar: o cursor começa no alto, e não no PIN');
  const marcas = mandar.pessoas.map((p) => d.getByRole('checkbox', { name: inteiro(p.nome) }));
  for (const m of marcas) await m.uncheck();
  await doPin(d).fill(PIN);
  ok(await semEspera(botao(d, 'Mandar')), 'mandar: sem ninguém marcado, não vai');
  for (const m of marcas) await m.check();
  await oTexto.fill(O_QUE_FOI);
  // quem recebe no escritório mudou enquanto a tela estava aberta
  await botao(d, 'Mandar').click();
  ok(await levou(S, rota, { texto: O_QUE_FOI, pessoas: mandar.pessoas.map((p) => p.id), versao: duas.versao, pin: PIN }), 'mandar: vai o texto como a pessoa deixou, e quem está marcado');
  const [celia] = R['recusa · quem recebe mudou'].corpo.details.pessoas;
  ok((await chega(d, [R['recusa · quem recebe mudou'].corpo.message, `Vai para ${celia.nome}, por um link com código.`])).ok && (await oTexto.inputValue()) === O_QUE_FOI, 'quem recebe mudou: a tela diz para quem vai agora, e o texto continua');
  ok((await doPin(d).inputValue()) === '', 'mandar: o PIN se apaga a cada envio');
  await doPin(d).fill('111222');
  await botao(d, 'Mandar').click();
  ok((await chega(d.getByRole('alert'), [R['recusa · PIN errado no caso'].corpo.message])).ok && (await ate(() => doPin(d).evaluate((e) => e === document.activeElement))), 'mandar: o PIN errado diz quantas tentativas restam, com o cursor no campo');
  // a resposta se perde: a mesma chave, e o contador recebe uma vez só
  S.falhas.push({ rota, semRede: true, aplica: true });
  await doPin(d).fill(PIN);
  await botao(d, 'Mandar').click();
  ok((await chega(d.getByRole('alert'), [DA_REDE])).ok, 'mandar: a resposta que se perdeu diz isso');
  const { pedido } = ultimo(S, rota);
  await doPin(d).fill(PIN);
  await page.keyboard.press('Enter');
  ok(await levou(S, rota, { texto: O_QUE_FOI, pessoas: [celia.id], versao: duas.versao, pin: PIN }), 'mandar: o Enter no PIN também manda');
  ok((await chegaram(S, rota, 4)) && CHAVE.test(pedido) && ultimo(S, rota).pedido === pedido, 'mandar: a nova tentativa leva a mesma chave');
  const lidas = doCaso(S).length;
  await gravou(ok, page, R['feito · mandado'].feito, d, 'mandar');
  await oCasoInteiro(ok, page, casoDe('feito · mandado'), 'mandar, o caso');
  ok(await ate(() => doCaso(S).length > lidas, 9000), 'mandar: enquanto a mensagem sai, a tela lê o caso de novo sozinha');

  // a cópia do que foi
  const [mandado] = casoDe('feito · mandado').papeis;
  d = await dialogo(page, main, `Ver a cópia: ${mandado.titulo}`, 'O que foi ao contador');
  ok((await chega(d, [R['papel do caso'].titulo, ...O_QUE_FOI.split('\n').filter(Boolean)])).ok, 'cópia: o que ele recebeu, letra por letra');
  await botao(d, 'Voltar').click();
  ok(await sumiu(d), 'cópia: "Voltar" fecha');
  await fim('mandar', a);

  // ninguém no escritório recebe: o motivo, onde se resolve e o texto para mandar por fora
  a = await noPasso(abrir, 1280, 'feito · abrir', { comContador: false });
  ({ page, S } = a);
  main = page.locator('main');
  await guardarOCopiado(page);
  const { impede, texto: escrito } = casoDe('feito · abrir').dialogos.mandar;
  d = await dialogo(page, main, 'Ver o texto: Mandar ao contador assim mesmo', 'Mandar ao contador');
  ok((await chega(d, ['Por aqui não sai agora', impede.frase, 'Copie e mande ao contador hoje, do seu jeito.'])).ok && (await elo(d, impede.onde.texto).getAttribute('href')) === impede.onde.rota, 'sem quem receba: diz o motivo e onde se resolve');
  ok(!(await doPin(d).count()) && !(await botao(d, 'Mandar').count()), 'sem quem receba: não pede o PIN nem promete mandar');
  await campo(d, 'O que vai').fill(`${escrito}\nObrigada.`);
  await botao(d, 'Copiar').click();
  ok((await avisou(page, 'Texto copiado.')) && (await oCopiado(page)) === `${escrito}\nObrigada.` && !S.envios.length, 'sem quem receba: copia o que está escrito, e nada vai ao servidor');
  await semAvisos(page);
  await botao(d, 'Já tenho o número').click();
  ok(await aparece(painel(page, 'O número da comunicação')), 'sem quem receba: "Já tenho o número" abre o campo dele');
  await fim('sem quem receba', a);

  // quem ainda não tem o PIN de aprovação
  a = await noPasso(abrir, 1280, 'feito · com a luva', { pin: 'pin · criar' });
  d = await dialogo(a.page, a.page.locator('main'), 'Ver e mandar: Mandar ao contador', 'Mandar ao contador');
  ok((await chega(d.locator('[data-crie-o-pin]'), ['Mandar ao contador pede o seu PIN de aprovação, e você ainda não criou.'])).ok && !(await botao(d, 'Mandar').count()), 'sem o PIN: a tela diz que falta criar, e não oferece mandar');
  await campo(d, 'O que vai').fill('O texto que eu já mudei');
  await botao(d, 'Criar o PIN de aprovação').click();
  const criar = painel(a.page, 'Criar o PIN de aprovação');
  ok(await aparece(criar), 'sem o PIN: cria ali mesmo');
  await a.page.keyboard.press('Escape');
  await sumiu(criar);
  ok((await campo(d, 'O que vai').inputValue()) === 'O texto que eu já mudei', 'sem o PIN: e a volta guarda o texto que a pessoa mudou');
  await fim('sem o PIN', a);
}

// ── depois: o número, as cópias e por que aconteceu ──────────────────────────────────────
const NUMERO = R.chamadas['feito · número'].corpo.numero;
async function depois({ abrir, fim, ok }) {
  const a = await noPasso(abrir, 1280, 'feito · mandado', { lojas: { [CENTRO]: 'loja · com as ações do acidente', [NORTE]: 'loja · norte' } });
  const { page, S } = a;
  const main = page.locator('main');
  await guardarOCopiado(page);
  let d = await dialogo(page, main, 'Anotar: Guardar o número da comunicação', 'O número da comunicação');
  const [oNumero, oDia] = [campo(d, 'O número'), campo(d, 'Dia em que saiu')];
  ok((await oNumero.inputValue()) === '' && (await oDia.inputValue()) === HOJE && !(await botao(d, 'Anotei errado, tirar o número').count()), 'número: em branco, com o dia de hoje');
  await oNumero.fill('123');
  ok((await chega(d, ['Confira: são de 4 a 40 letras e números, como o contador mandou.'])).ok && (await semEspera(botao(d, 'Guardar'))), 'número: três algarismos não são o número');
  await oNumero.fill(` ${NUMERO} `);
  await oDia.fill('2027-02-21');
  ok(await semEspera(botao(d, 'Guardar')), 'número: não pode ser de antes do acidente');
  await oDia.fill('2027-02-23');
  await botao(d, 'Guardar').click();
  ok(await levou(S, noCaso('numero'), { numero: NUMERO, dia: '2027-02-23', versao: casoDe('feito · mandado').versao }), `número: vai como o contador mandou — ${texto(ultimo(S, noCaso('numero')))}`);
  await gravou(ok, page, R['feito · número'].feito, d, 'número');
  const comunicado = casoDe('feito · número');
  await oCasoInteiro(ok, page, comunicado, 'número, o caso comunicado');

  // as cópias e o aviso a quem fez o programa: textos prontos, que a pessoa copia e manda
  const { recados } = comunicado.dialogos;
  for (const [toque, qual] of [['Para a pessoa: As cópias', 'copia'], ['Para o sindicato: As cópias', 'sindicato'], ['Ver o texto: Avisar quem fez o programa de riscos', 'programa']]) {
    d = await dialogo(page, main, toque, recados[qual].titulo);
    const pronto = (await campo(d, 'O texto').inputValue()) === recados[qual].texto;
    await botao(d, 'Copiar').click();
    ok(pronto && (await avisou(page, 'Texto copiado.')) && (await oCopiado(page)) === recados[qual].texto, `cópias: "${recados[qual].titulo}" pronto para copiar`);
    await semAvisos(page);
    await fechar(page, d);
  }

  // por que aconteceu: o que falhou, e o que muda com dono e data
  const daCausa = noCaso('causa');
  const acao = (d1, n) => d1.getByRole('group', { name: inteiro(`Ação ${n}`) });
  d = await dialogo(page, main, 'Escrever: Entender por que aconteceu', 'Por que aconteceu?');
  ok((await d.getByRole('group').count()) === 1 && (await semEspera(botao(d, 'Guardar'))) && (await chega(d, ['Sem procurar culpado, e sem o que o médico disse.'])).ok, 'causa: uma ação em branco à espera, e nada para guardar ainda');
  await campo(d, 'O que falhou').fill('O cesto novo é mais pesado, e o gancho fica baixo.');
  ok(!(await semEspera(botao(d, 'Guardar'))), 'causa: a ação em branco não impede de guardar só o que falhou');
  await campo(acao(d, 1), 'O que fazer').fill('Rever o piso');
  ok(await semEspera(botao(d, 'Guardar')), 'causa: a ação começada pede o dono e a data');
  await botao(d, 'Acrescentar outra ação').click();
  ok(await ate(() => campo(acao(d, 2), 'O que fazer').evaluate((e) => e === document.activeElement)), 'causa: a ação nova já vem com o cursor nela');
  await campo(acao(d, 2), 'O que fazer').fill('Subir o gancho da fritadeira');
  await campo(acao(d, 2), 'Quem cuida').selectOption(NO_CASO.Rafael);
  await campo(acao(d, 2), 'Até quando').fill('2027-03-05');
  await botao(d, 'Tirar a ação 1').click();
  ok((await d.getByRole('group').count()) === 1 && (await campo(acao(d, 1), 'O que fazer').inputValue()) === 'Subir o gancho da fritadeira', 'causa: tirar uma ação guarda as outras como estavam');
  // a recusa diz a palavra pela posição da ação no envio, e a tela mostra na linha certa
  const naoCabe = R['recusa · não cabe na ficha'].corpo;
  S.falhas.push({ rota: daCausa, status: 400, corpo: { statusCode: 400, ...naoCabe, details: { palavras: { oQueFalhou: ['culpa'], 'acoes.0.oQue': ['atestado'] } } } });
  await botao(d, 'Guardar').click();
  ok((await chega(acao(d, 1), ['Tire "atestado" daqui.'])).ok && (await chega(d, ['Tire "culpa" daqui.', naoCabe.message])).ok, 'causa: cada palavra que não cabe aparece no campo em que está');
  await botao(d, 'Guardar').click();
  ok(
    await levou(S, daCausa, { ...R.chamadas['feito · causa'].corpo, versao: comunicado.versao }),
    `causa: vai o que falhou e a ação com dono e data — ${texto(ultimo(S, daCausa))}`,
  );
  await gravou(ok, page, R['feito · causa'].feito, d, 'causa');
  await oCasoInteiro(ok, page, casoDe('feito · causa'), 'causa, o caso');

  // mudar o que falhou não repete as ações que já nasceram
  d = await dialogo(page, main, 'Mudar o que falhou', 'Por que aconteceu?');
  ok((await campo(d, 'O que falhou').inputValue()) === R.chamadas['feito · causa'].corpo.oQueFalhou && !(await d.getByRole('group').count()) && (await botao(d, 'Acrescentar uma ação').isVisible()), 'causa, de novo: o texto vem escrito, e a ação que já existe não se repete');
  await fechar(page, d);

  // treinar a cozinha no aparelho novo: vira uma ação da loja
  const treinar = casoDe('feito · causa').fazer.find((l) => l.chave === 'treinar').botoes[0];
  const daLoja = `POST ${TELA}/loja/${CENTRO}/acoes`;
  d = await dialogo(page, main, 'Marcar: Treinar a cozinha no aparelho novo', 'Anotar uma ação');
  ok((await campo(d, 'O que falta fazer').inputValue()) === treinar.alvo && (await chega(d, ['Confira o texto.'])).ok, `treinar: a ação já vem escrita — ${treinar.alvo}`);
  await campo(d, 'Quem cuida').selectOption(NO_CASO.Dora);
  await campo(d, 'Até quando').fill('2027-03-05');
  await botao(d, 'Guardar').click();
  ok(await levou(S, daLoja, { oQue: treinar.alvo, quem: NO_CASO.Dora, ate: '2027-03-05' }), `treinar: entra na lista da loja — ${texto(ultimo(S, daLoja))}`);
  await gravou(ok, page, R['feito · ação do caso'].feito, d, 'treinar');
  await oCasoInteiro(ok, page, casoDe('caso · depois da ação'), 'treinar, o caso relido');

  // o número anotado errado sai, e o caso volta a contar o prazo
  d = await dialogo(page, main, 'Mudar o número', 'O número da comunicação');
  ok((await campo(d, 'O número').inputValue()) === NUMERO && (await semEspera(botao(d, 'Guardar'))), 'número errado: vem o que está guardado');
  await botao(d, 'Anotei errado, tirar o número').click();
  d = painel(page, 'Tirar o número?');
  ok((await chega(d, [NUMERO, 'Sem o número, o caso volta a pedir a comunicação.'])).ok, 'número errado: diz qual sai e o que acontece');
  await botao(d, 'Tirar o número').click();
  ok(await levou(S, noCaso('numero/desfazer'), {}), 'número errado: vai o do caso que estava na tela');
  await gravou(ok, page, R['feito · número tirado'].feito, d, 'número errado');
  await oCasoInteiro(ok, page, casoDe('feito · número tirado'), 'número errado, o caso');

  // as ações da loja, na parte dela
  await botao(main, 'Ver as ações da loja').click();
  ok((await chega(quadro(page, 'As ações do programa de riscos'), ['Subir o gancho da fritadeira', treinar.alvo])).ok && oEndereco(page) === `?parte=loja&loja=${CENTRO}`, `"Ver as ações da loja" abre a loja do acidente — ${oEndereco(page)}`);
  ok(await ate(() => page.evaluate(() => document.activeElement?.textContent.trim() === 'Loja' && document.activeElement.getAttribute('aria-pressed') === 'true')), 'e o cursor vai à parte que abriu');
  await fim('depois', a);

  // o número que já está em outro caso, no caso com o prazo passado
  const b = await noPasso(abrir, 1280, 'caso · prazo passado', { id: CASO.nilo });
  await oCasoInteiro(ok, b.page, casoDe('caso · prazo passado'), 'prazo passado');
  d = await dialogo(b.page, b.page.locator('main'), 'Já tenho o número', 'O número da comunicação');
  await campo(d, 'O número').fill(NUMERO);
  await botao(d, 'Guardar').click();
  ok((await chega(d.getByRole('alert'), [R['recusa · número de outro caso'].corpo.message])).ok && (await campo(d, 'O número').inputValue()) === NUMERO, 'número de outro caso: a tela diz, e o que foi digitado fica para conferir');
  await fim('número de outro caso', b);

  // aberto por engano: o presidente ainda o vê, sem botões; quem não é, volta à lista
  const c = await noPasso(abrir, 1280, 'caso · aberto por engano', { id: CASO.dora });
  d = await dialogo(c.page, c.page.locator('main'), 'Abri errado', 'Tirar este caso da lista?');
  ok((await chega(d, ['Dora', 'Só se a ficha foi aberta por engano.'])).ok && !(await d.getByText('O contador recebe o aviso').count()), 'aberto por engano: pergunta antes, com o nome');
  await botao(d, 'Abri errado').click();
  ok(await levou(c.S, noCaso('desfazer', CASO.dora), {}), 'aberto por engano: vai o caso que estava na tela');
  await gravou(ok, c.page, R['feito · caso tirado'].feito, d, 'aberto por engano');
  await oCasoInteiro(ok, c.page, casoDe('feito · caso tirado'), 'aberto por engano, o que o presidente ainda vê');
  await fim('aberto por engano', c);
  const g = await noPasso(abrir, 1280, 'caso · aberto por engano na loja', { id: CASO.rafael, nivel: 'gerente', token: GERENTE });
  d = await dialogo(g.page, g.page.locator('main'), 'Abri errado', 'Tirar este caso da lista?');
  await botao(d, 'Abri errado').click();
  await gravou(ok, g.page, R['feito · caso tirado pela gerência'].feito, d, 'aberto por engano, o gerente');
  await aListaInteira(ok, g.page, R['acidentes · gerente'], 'aberto por engano, o gerente volta à lista');
  await fim('aberto por engano, o gerente', g);
}

// ── do alto da Equipe ao caso ──────────────────────────────────────────────────────────�
async function daEquipe({ abrir, fim, ok }) {
  const a = await abrir(1280, { caminho: TELA, espera: '#saude-titulo' });
  const { page } = a;
  const [primeiro] = R['equipe · com o acidente'].pede;
  ok(primeiro.fazer === 'acidente' && primeiro.caso === CASO.bia, 'equipe: o acidente vem antes de tudo');
  await botao(quadro(page, 'O que pede você'), `Ver: ${primeiro.titulo}`).click();
  ok((await aparece(page.locator(`${CORPO}[data-caso="${CASO.bia}"]`))) && oEndereco(page) === `?parte=acidentes&caso=${CASO.bia}`, `equipe: "${primeiro.titulo}" abre o caso — ${oEndereco(page)}`);
  await botao(page.locator('main'), 'Voltar aos acidentes').click();
  await aListaInteira(ok, page, R.acidentes[''], 'equipe, a volta é para a lista dos acidentes');
  await fim('equipe', a);
}

// ── o layout ─────────────────────────────────────────────────────────────────────────�
const COMPRIDOS = {
  'Loja Centro': 'Loja Centro, Rua Marechal Deodoro', 'Loja Norte': 'Loja Norte, Avenida Juscelino Kubitschek', Bia: 'Maria Aparecida da Conceição Vasconcelos',
  'Célia Contadora': 'Wanderleia Albuquerque de Figueiredo', 'Ivo Auxiliar': 'Francisco Wellington Nepomuceno de Sousa', Nilo: 'Bartolomeu Constantino de Vasconcelos',
  'Auxiliar de cozinha': 'Auxiliar de cozinha e de reposição do estoque', 'Fritadeira nova': 'Fritadeira elétrica de duas cubas com temporizador',
};
const comprido = (t) => Object.entries(COMPRIDOS).reduce((s, [de, para]) => s.replaceAll(de, para), t);
async function oLayout({ abrir, fim, ok, foto, larguras }) {
  const { conferir, guardar, aTela, medirDialogo } = medidor({ ok, foto });

  /** O que muda de arranjo, em todas as larguras: a lista, o caso com mais coisa e o diálogo de mandar. */
  const emTodas = async (w) => {
    const a = await abrir(w);
    await ate(async () => (await naLista(a.page)).length === 4);
    await aTela(a.page, w, 'acidentes', linhaDa(a.page, 'Nilo'), 'saude-acidentes');
    await fim(`${w}px acidentes`, a);
    const b = await noPasso(abrir, w, 'feito · completar');
    const { page } = b;
    await aTela(page, w, 'caso', page.locator(CORPO), 'saude-acidentes-caso');
    await medirDialogo(page, w, page.locator('main'), page.locator(CORPO), 'Ver e mandar: Mandar ao contador', 'Mandar ao contador', { espera: '[data-frase-secreta]', nome: 'saude-acidentes-mandar' });
    ok(!b.S.envios.length, `${w}px: abrir e fechar as peças não grava nada — ${b.S.envios.map((e) => e.rota).join(' | ')}`);
    await fim(`${w}px caso`, b);
  };

  /** Cada momento do caso com os diálogos dele: [o botão, o título do diálogo, e o que arrumar antes de medir]. */
  const daFoto = (d) => campo(d, 'A foto').setInputFiles({ ...FOTO, name: 'foto-do-lugar-da-fritadeira-nova-com-o-gancho-baixo.jpg' });
  const doTitulo = (nome, qual) => casoDe(nome).dialogos.recados[qual].titulo;
  const PASSOS = {
    'feito · abrir': [
      ['Responder: Responder três perguntas', 'Responder três perguntas', { arrumar: (d) => campo(d, 'O que a pessoa fazia').fill('Tirava o cesto do óleo da fritadeira nova para escorrer as batatas do pedido que já estava atrasado') }],
      ['Ver o texto: Mandar ao contador assim mesmo', 'Mandar ao contador'],
      ['Abri errado', 'Tirar este caso da lista?'],
    ],
    'feito · perguntas': [
      ['Responder: Completar a ficha', 'Completar a ficha', { arrumar: (d) => escolha(d, 'Foi').check(), nome: 'saude-acidentes-completar' }],
      ['Mandar: Uma foto do lugar', 'Uma foto do lugar', { arrumar: daFoto }],
      ['Ver o recado: O papel do médico', doTitulo('feito · perguntas', 'papel')],
    ],
    'feito · foto do lugar': [['Apagar a foto 1', 'Apagar esta foto?']],
    'feito · completar': [
      ['Dizer quais: A loja paga os dias parados', 'Os dias parados'],
      ['Responder: Estava com a luva térmica?', 'Estava com a luva térmica?'],
      ['Mudar a ficha', 'A ficha', { nome: 'saude-acidentes-ficha' }],
    ],
    'caso · duas pessoas recebem': [['Ver e mandar: Mandar ao contador', 'Mandar ao contador', { espera: '[data-frase-secreta]' }]],
    'feito · mandado': [
      [`Ver a cópia: ${casoDe('feito · mandado').papeis[0].titulo}`, 'O que foi ao contador', { espera: 'p' }],
      ['Anotar: Guardar o número da comunicação', 'O número da comunicação', { arrumar: (d) => campo(d, 'O número').fill('12') }],
    ],
    'feito · número': [
      ['Escrever: Entender por que aconteceu', 'Por que aconteceu?', { arrumar: (d) => botao(d, 'Acrescentar outra ação').click(), nome: 'saude-acidentes-causa' }],
      ['Marcar: Treinar a cozinha no aparelho novo', 'Anotar uma ação'],
      ['Para a pessoa: As cópias', doTitulo('feito · número', 'copia')],
      ['Para o sindicato: As cópias', doTitulo('feito · número', 'sindicato')],
      ['Ver o texto: Avisar quem fez o programa de riscos', doTitulo('feito · número', 'programa')],
    ],
    'caso · depois da ação': [],
  };
  const cadaPeca = async (w) => {
    const compridos = { trocas: COMPRIDOS };
    const a = await abrir(w, { S: servidor(compridos) });
    await ate(async () => (await naLista(a.page)).length === 4);
    await aTela(a.page, w, 'a lista, nomes compridos', linhaDa(a.page, comprido('Nilo')));
    const abrindo = await dialogo(a.page, a.page.locator('main'), 'Alguém se machucou');
    await campo(abrindo, 'Quem se machucou').selectOption(NO_CASO.Bia);
    await conferir(a.page, `${w}px "Alguém se machucou"`, abrindo);
    await guardar(a.page, w, 'saude-acidentes-abrir');
    await fechar(a.page, abrindo);
    await semResultado(a.page, w);
    await fim(`${w}px a lista, nomes compridos`, a);
    for (const [nome, dialogos] of Object.entries(PASSOS)) {
      const b = await noPasso(abrir, w, nome, compridos);
      const { page } = b;
      await aTela(page, w, nome, page.locator(CORPO));
      for (const [toque, titulo, opcoes] of dialogos) await medirDialogo(page, w, page.locator('main'), page.locator(CORPO), comprido(toque), comprido(titulo), opcoes);
      if (nome === 'feito · completar') await comAPalavra(page, w);
      if (nome === 'feito · número') await tirarONumero(page, w);
      ok(b.S.envios.every((e) => e.rota === noCaso('ficha')), `${w}px ${nome}: abrir e fechar as peças não grava nada — ${b.S.envios.map((e) => e.rota).join(' | ')}`);
      await fim(`${w}px ${nome}`, b);
    }
    for (const [nome, opcoes, peca] of [
      ['o prazo que passou', { S: servidor(compridos), caminho: doEndereco(CASO.nilo), espera: CORPO }, (p) => p.locator(CORPO)],
      ['aberto por engano', { S: servidor({ casos: { [CASO.dora]: 'feito · caso tirado' } }), caminho: doEndereco(CASO.dora), espera: CORPO }, (p) => p.locator(CORPO)],
      ['nenhum', { S: servidor({ casos: {}, acidentes: 'acidentes · nenhum' }) }, (p) => p.getByText('Nenhum acidente anotado')],
      ['só com o presidente', { S: servidor({ nivel: 'gerente', fechados: true }), token: GERENTE, espera: 'main' }, (p) => p.getByText('Os acidentes ficam com o presidente')],
      ['com erro', { S: servidor({ falhas: [{ rota: LISTA, status: 500, sempre: true }] }), espera: 'main' }, (p) => p.getByText(NAO_LEU)],
    ]) {
      const v = await abrir(w, opcoes);
      await aTela(v.page, w, nome, peca(v.page).first());
      await fim(`${w}px ${nome}`, v);
    }
  };
  /** A busca sem resultado, com os filtros à vista. */
  async function semResultado(page, w) {
    await page.locator('#acidentes-busca').fill('ninguém assim');
    const vazio = page.getByText('Nenhum acidente com esse filtro');
    await aparece(vazio);
    await aTela(page, w, 'sem resultado', vazio);
  }
  /** O campo com as palavras que o servidor não deixou entrar. */
  async function comAPalavra(page, w) {
    const d = await dialogo(page, page.locator('main'), 'Mudar a ficha', 'A ficha');
    await campo(d, 'O que a pessoa fazia').fill('Está de atestado, e a culpa foi dela');
    await botao(d, 'Guardar').click();
    await chega(d, [NAO_CABE]);
    await conferir(page, `${w}px "A ficha", com as palavras que não cabem`, d);
    await fechar(page, d);
  }
  /** Tirar o número se pergunta por cima do caso, no lugar do diálogo do número. */
  async function tirarONumero(page, w) {
    const d = await dialogo(page, page.locator('main'), 'Mudar o número', 'O número da comunicação');
    await conferir(page, `${w}px "Mudar o número"`, d);
    await botao(d, 'Anotei errado, tirar o número').click();
    const tira = painel(page, 'Tirar o número?');
    await conferir(page, `${w}px "Tirar o número?"`, tira);
    await fechar(page, tira);
  }
  await emCadaLargura(ok, larguras, emTodas);
  await emCadaLargura(ok, larguras.filter((w) => [320, 375, 768, 1280].includes(w)), cadaPeca, ', cada peça');

  // trocar de largura com o diálogo aberto não o fecha (ERR-347)
  const a = await noPasso(abrir, 1440, 'feito · abrir');
  const d = await dialogo(a.page, a.page.locator('main'), 'Responder: Responder três perguntas', 'Responder três perguntas');
  await campo(d, 'O que a pessoa fazia').fill('Tirava o cesto do óleo');
  await trocarDeLargura(ok, a.page, d, campo(d, 'O que a pessoa fazia'), 'Tirava o cesto do óleo');
  await fim('trocar de largura', a);
}
const aVirada = (pecas) => aViradaDaLista(pecas);

export default async function roteiroDosAcidentes({ nav, base, ok, foto, larguras }) {
  const pecas = { ...abertura({ nav, base, ok }, { servidor, caminho: PARTE, espera: TITULO }), ok, foto, larguras };
  await rodarBlocos([aSimulacao, osAcidentes, osEstados, oGerente, abrirOCaso, oCaso, oContador, depois, daEquipe, aVirada, oLayout], pecas);
}
