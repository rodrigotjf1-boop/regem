// Roteiro dos prazos das pessoas e do sindicato (mig 625; protótipo `mockups/regem-prazos-das-pessoas.html`), contra o app buildado, com o
// servidor simulado de `prazos-pessoas-simulada.mjs`: cada resposta é a que a porta devolveu num banco de teste (ERR-1919), e o filtro que a
// simulação refaz é conferido contra o que o serviço gravou.
// - Pessoas › Prazos e sindicato: o que pede a pessoa, as situações contadas, a busca (uma leitura, não uma por letra), o tipo e a loja, tudo
//   no servidor; o endereço que abre um prazo; carregando, erro, a releitura que falha, nada pedindo, nenhum prazo, ninguém na equipe;
// - a gaveta de CADA prazo, com os botões que o servidor deixa, e cada botão no seu diálogo, com o corpo exato: o dia, o PIN (errado, bloqueado
//   e ainda não criado), o recado, o comprovante, o papel para imprimir, desfazer; o que mudou no meio e a resposta que se perdeu;
// - as férias (o dia que serve, o que não serve, em dobro), a licença do pai, os dados que faltam e a planilha, "Antes de desligar", os ajustes;
// - o sindicato: guardar à mão e pelo papel, conferir campo a campo, confirmar, mudar, apagar, o piso de cada função, o recado;
// - o gerente: só as datas da loja dele, sem um valor em reais e sem um pedido que seja do presidente; o menu com e sem a frente ligada;
// - as duas datas do Espelho de ponto, em Pessoas › Gerenciamento de ponto, que cabem inteiras e quebram a linha no estreito;
// - o layout nas 16 larguras: nada rola para o lado, nenhum texto vaza nem fica esmagado, com CADA gaveta e CADA diálogo aberto (V45), e trocar
//   de largura não fecha o diálogo (ERR-347); em volta da largura em que a tabela vira cartões, 1 px por vez, nenhuma barra (ERR-2031).
// `ROTEIRO_SO=aRescisao,asFerias`: só esses blocos (para acertar uma tela).
import { isDeepStrictEqual } from 'node:util';
import { comALojaEscolhida, umaLinha } from './comum.mjs';
import { alerta, ate, avisou, chega, conferencias, focoEm, semAvisos, sumiu } from './medidas.mjs';
import {
  AGORA, CENTRO, COMPROVANTE, DAVI_COM_DATA, GERENTE, HOJE, NORTE, PAPEL_LIDO, PAPEL_SEM_LER, PESSOA, PIN, PIN_BLOQUEADO, PRAZO, PRESIDENTE, R, SUPERVISAO, doGerente, filtrar, ligarServidor, servidor,
} from './prazos-pessoas-simulada.mjs';

const TELA = '/prazos-pessoas';
const TITULO = '#prazos-titulo';
const SINDICATO = '#sindicato-titulo';
const FOTOS = [375, 1280];

const limpo = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
const escapado = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s');
/** O nome inteiro da peça: o espaço duro que vem depois do "R$" vale como espaço. */
const inteiro = (t) => new RegExp(`^${escapado(t)}$`);
const comeca = (t) => new RegExp(`^${escapado(t)}`);
const painel = (page, nome) => page.getByRole('dialog', { name: inteiro(nome) });
const quadro = (page, nome) => page.getByRole('region', { name: inteiro(nome) });
const botao = (onde, nome) => onde.getByRole('button', { name: inteiro(nome) });
const elo = (onde, nome) => onde.getByRole('link', { name: comeca(nome) });
const marca = (onde, nome) => onde.getByRole('checkbox', { name: comeca(nome) });
const campo = (onde, nome) => onde.getByLabel(nome, { exact: true });
const grupo = (page, nome) => page.getByRole('group', { name: inteiro(nome) });
const ficha = (page, nome) => page.locator('main [role="group"][aria-label="Situação"]').getByRole('button', { name: new RegExp(`^${nome} \\d+$`) });
const aparece = (loc, prazo = 8000) => loc.first().waitFor({ state: 'visible', timeout: prazo }).then(() => true, () => false);
const texto = (x) => umaLinha(JSON.stringify(x), 300);
/** "2026-12-31" escrito como a tela escreve. */
const dia = (iso) => iso.split('-').reverse().join('/');

/** As leituras da lista (sem a gaveta, os dados e o resto). */
const leituras = (S) => S.pedidos.filter((p) => /^GET \/prazos-pessoas(\?|$)/.test(p));
const envios = (S, rota) => S.envios.filter((e) => e.rota === rota);
const ultimo = (S, rota) => envios(S, rota).at(-1)?.corpo;
const semPedido = (corpo) => {
  if (!corpo) return corpo;
  const { pedido, ...resto } = corpo;
  return resto;
};
/** O último envio da rota levou este corpo (sem a chave do toque). Espera por ele. */
const levou = (S, rota, corpo) => ate(() => isDeepStrictEqual(semPedido(ultimo(S, rota)), corpo));
const CHAVE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const doPrazo = (apelido, acao = '') => `${TELA}/prazos/${PRAZO(apelido).id}${acao && `/${acao}`}`;

const SITUACAO = { passou: 'Passou do dia seguro', chegando: 'Chegando', falta: 'Falta o dado', emdia: 'Em dia' };
const toqueDa = (l) => `${l.tipo === 'falta' ? 'Completar' : 'Abrir'}: ${l.quem}, ${l.titulo}`;
const linhaDa = (page, l) => page.locator('main').locator('tr, li').filter({ has: page.getByRole('button', { name: inteiro(toqueDa(l)) }) }).last();
const resumo = (page) => page.locator(`${TITULO} + p`);
/** "7 de 15 prazos", como o servidor filtraria. */
function contados(consulta = {}) {
  const f = filtrar(R.lista.linhas, consulta);
  const n = f.linhas.length === f.contagem.todos ? f.contagem.todos : `${f.linhas.length} de ${f.contagem.todos}`;
  return `${n} ${f.contagem.todos === 1 ? 'prazo' : 'prazos'}`;
}

const aGaveta = async (page, titulo) => {
  const g = painel(page, titulo);
  await g.locator('#prazo-corpo').waitFor();
  return g;
};
/** Abre a gaveta de um prazo pela lista. */
async function abrirPrazo(page, apelido, p = PRAZO(apelido)) {
  await botao(page.locator('main'), toqueDa(p)).first().click();
  return aGaveta(page, p.titulo);
}
/** O diálogo aberto por um botão; `espera`: o campo que chega depois de ler o servidor (o PIN). */
async function dialogo(page, onde, toque, titulo, espera) {
  await botao(onde, toque).first().click();
  const d = painel(page, titulo);
  await aparece(d);
  if (espera) await aparece(d.locator(espera));
  return d;
}
/** Abre "Antes de desligar", "Dados das pessoas" ou outra tela de dentro, pelo botão do alto da lista. */
async function telaDeDentro(page, nome, caminho = `Prazos › ${nome}`) {
  await botao(page.locator('main'), nome).click();
  await aparece(page.getByRole('heading', { name: inteiro(caminho) }));
}

// ── a simulação filtra como o serviço ────────────────────────────────────────────────────
async function aSimulacao({ ok }) {
  const { contagem, linhas } = R.lista;
  ok(isDeepStrictEqual(filtrar(linhas, {}), { contagem, linhas }), 'simulação: sem filtro, a lista é a gravada');
  for (const [consulta, r] of Object.entries(R['filtros da lista']))
    ok(isDeepStrictEqual(filtrar(linhas, Object.fromEntries(new URLSearchParams(consulta))), { contagem: r.contagem, linhas: r.linhas }), `simulação: "${consulta}" filtra e conta como o serviço`);
}

// ── a lista ──────────────────────────────────────────────────────────────────────────────
async function aLista({ abrir, fim, ok }) {
  for (const w of [1280, 375]) {
    const a = await abrir(w);
    const { page, S } = a;
    const r = `${w}px lista`;
    const main = page.locator('main');
    ok((await chega(resumo(page), ['15 prazos'])).ok, `${r}: o título conta os 15 prazos`);
    ok(leituras(S).join('|') === `GET ${TELA}`, `${r}: a 1ª leitura é uma só, sem consulta — ${leituras(S).join(' | ')}`);
    ok(S.pedidos.filter((p) => p === `GET ${TELA}/disponivel`).length === 1, `${r}: pergunta uma vez só se a tela existe aqui`);

    const pedem = main.locator('div:has(> b)').filter({ hasText: '4 prazos pedem você até 30/12' }).last();
    const itens = (await pedem.locator('li button').allTextContents()).map(limpo);
    ok(isDeepStrictEqual(itens, R.lista.pedem.itens.map((i) => `${i.quem}: ${i.frase}`)), `${r}: "4 prazos pedem você até 30/12", na ordem e com a frase do servidor — ${itens.join(' | ')}`);
    ok((await chega(main, ['Faltam dados de 2 pessoas', 'Sem eles, o Regem não conta os prazos delas.'])).ok, `${r}: diz de quantas pessoas faltam os dados`);

    const nomes = await main.getByRole('button', { name: /^(Abrir|Completar): / }).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
    ok(isDeepStrictEqual(nomes, R.lista.linhas.map(toqueDa)), `${r}: as 15 linhas, na ordem do servidor — ${nomes.join(' | ')}`);
    const faltou = [];
    for (const l of R.lista.linhas) {
      const vazio = l.situacao === 'falta' ? 'Falta o dado' : 'Não tem';
      const doDia = (d) => (d ? [dia(d.dia), d.quando] : [vazio]);
      const t = await chega(linhaDa(page, l), [l.quem, l.meta, l.titulo, l.sub, l.marca, SITUACAO[l.situacao], ...doDia(l.seguro), ...doDia(l.data)].filter(Boolean), 2000);
      if (!t.ok) faltou.push(`${l.quem}: ${t.faltam.join(', ')}`);
    }
    ok(!faltou.length, `${r}: cada linha diz quem, o quê, a situação e as duas datas, como vieram — ${faltou.join(' | ')}`);

    const fichas = (await main.locator('[role="group"][aria-label="Situação"] button').allTextContents()).map(limpo);
    ok(fichas.join('|') === 'Todos 15|Passou do dia seguro 1|Chegando 7|Falta o dado 2|Em dia 5', `${r}: as situações contadas, na ordem do protótipo — ${fichas.join('|')}`);
    const tipos = (await page.locator('#prazos-tipo option').allTextContents()).map(limpo);
    ok(tipos[0] === 'Todos os tipos' && tipos.length === 7, `${r}: os seis tipos de prazo no filtro — ${tipos.join('|')}`);

    // a situação, o tipo, a loja e a busca vão ao servidor
    await ficha(page, 'Chegando').click();
    ok(await ate(() => leituras(S).at(-1) === `GET ${TELA}?situacao=chegando`), `${r}: a situação vai ao servidor — ${leituras(S).at(-1)}`);
    ok((await chega(resumo(page), [contados({ situacao: 'chegando' })])).ok, `${r}: "${contados({ situacao: 'chegando' })}" — ${limpo(await resumo(page).textContent())}`);
    ok((await ficha(page, 'Chegando').getAttribute('aria-pressed')) === 'true', `${r}: a situação escolhida fica marcada`);
    ok((await chega(main, ['4 prazos pedem você até 30/12'])).ok, `${r}: o que pede a pessoa não muda com o filtro`);
    await page.locator('#prazos-tipo').selectOption('ferias');
    ok(await ate(() => leituras(S).at(-1) === `GET ${TELA}?situacao=chegando&tipo=ferias`), `${r}: o tipo, também — ${leituras(S).at(-1)}`);
    ok((await chega(resumo(page), [contados({ situacao: 'chegando', tipo: 'ferias' })])).ok, `${r}: e a contagem acompanha o tipo — ${limpo(await resumo(page).textContent())}`);
    const antes = leituras(S).length;
    await page.locator('#prazos-busca').pressSequentially('norte', { delay: 40 });
    ok(await ate(() => leituras(S).at(-1) === `GET ${TELA}?situacao=chegando&tipo=ferias&busca=norte`), `${r}: a busca vai ao servidor — ${leituras(S).at(-1)}`);
    ok(leituras(S).length - antes < 'norte'.length, `${r}: não lê uma vez por letra — ${leituras(S).length - antes}`);
    ok((await chega(main, ['Nada com esse filtro', 'Mude a busca, o tipo ou a situação.'])).ok, `${r}: sem resultado, diz o que mudar`);
    await botao(main, 'Limpar filtros').click();
    ok(await ate(() => leituras(S).at(-1) === `GET ${TELA}`), `${r}: "Limpar filtros" lê tudo de novo — ${leituras(S).at(-1)}`);
    ok(await ate(async () => (await page.locator('#prazos-busca').inputValue()) === '' && (await page.locator('#prazos-tipo').inputValue()) === ''), `${r}: e os campos ficam vazios`);
    await page.locator('#prazos-loja').selectOption(NORTE);
    ok(await ate(() => leituras(S).at(-1) === `GET ${TELA}?loja=${NORTE}`), `${r}: a loja vai ao servidor — ${leituras(S).at(-1)}`);
    ok((await chega(resumo(page), [contados({ loja: NORTE })])).ok, `${r}: com os prazos dela e os das duas lojas — ${limpo(await resumo(page).textContent())}`);

    // um toque no que pede a pessoa abre a gaveta, e o cursor volta ao fechar
    const igor = PRAZO('rescisao_igor');
    await pedem.getByRole('button', { name: comeca('Igor Martins:') }).click();
    const g = await aGaveta(page, igor.titulo);
    ok(await g.isVisible(), `${r}: o que pede a pessoa abre a gaveta do prazo`);
    await page.keyboard.press('Escape');
    ok(await sumiu(g), `${r}: o Esc fecha a gaveta`);
    await fim(r, a);
  }

  // o endereço de um aviso abre o prazo, e fechar limpa o endereço
  const igor = PRAZO('rescisao_igor');
  const a = await abrir(1280, { caminho: `${TELA}?prazo=${igor.id}` });
  const g = await aGaveta(a.page, igor.titulo);
  await g.getByRole('button', { name: 'Fechar', exact: true }).first().click();
  ok((await sumiu(g)) && new URL(a.page.url()).search === '', `o endereço de um aviso abre o prazo, e fechar limpa o endereço — ${a.page.url()}`);
  await fim('endereço', a);
  const b = await abrir(1280, { caminho: `${TELA}?prazo=exper_${NORTE}` });
  const fora = painel(b.page, 'Prazo');
  ok((await chega(fora, ['Este prazo não está mais na lista.'])).ok && !(await fora.getByRole('button', { name: 'Tentar de novo' }).count()), 'o endereço de um prazo que já saiu diz isso, sem prometer nova tentativa');
  await fim('prazo que saiu', b);
}

// ── os estados ───────────────────────────────────────────────────────────────────────────
async function osEstados({ abrir, fim, ok }) {
  const doMain = (page, trechos) => chega(page.locator('main'), trechos);

  // carregando, e a leitura que falha
  let a = await abrir(1280, { S: servidor({ atrasos: { [`GET ${TELA}`]: 1500 }, falhas: [{ rota: `GET ${TELA}`, status: 500 }] }), espera: 'main' });
  ok((await doMain(a.page, ['Carregando os prazos…'])).ok, 'estados: "Carregando os prazos…" enquanto a lista não vem');
  ok((await doMain(a.page, ['Não consegui ler os prazos. Nada mudou.'])).ok, 'estados: a lista que não veio diz isso');
  await botao(a.page.locator('main'), 'Tentar de novo').click();
  ok((await chega(resumo(a.page), ['15 prazos'])).ok, 'estados: "Tentar de novo" traz a lista');
  // o filtro que falha não deixa a lista de outro filtro no lugar
  a.S.falhas.push({ rota: `GET ${TELA}`, status: 503 });
  await ficha(a.page, 'Em dia').click();
  ok((await doMain(a.page, ['Não consegui ler os prazos. Nada mudou.'])).ok && !(await botao(a.page.locator('main'), toqueDa(R.lista.linhas[0])).count()), 'estados: com outro filtro que falhou, a lista de antes não fica como se fosse a dele');
  ok(await a.page.locator('#prazos-busca').isVisible(), 'estados: e os filtros continuam na tela');
  await botao(a.page.locator('main'), 'Tentar de novo').click();
  ok((await chega(resumo(a.page), [contados({ situacao: 'emdia' })])).ok, 'estados: a nova tentativa lê com o filtro escolhido');
  // a mesma lista que falha ao reler guarda a de antes, e diz
  a.S.falhas.push({ rota: `GET ${TELA}`, status: 503 });
  await botao(grupo(a.page, 'Partes de Prazos e sindicato'), 'Sindicato').click();
  await aparece(a.page.locator(SINDICATO));
  await botao(grupo(a.page, 'Partes de Prazos e sindicato'), 'Prazos').click();
  ok((await doMain(a.page, ['A lista é a da leitura de antes.'])).ok && (await a.page.locator('main').getByRole('button', { name: /^Abrir: / }).count()) === 5, 'estados: a releitura que falhou guarda a lista de antes, com o aviso');
  ok((await ficha(a.page, 'Em dia').getAttribute('aria-pressed')) === 'true', 'estados: a parte Prazos espera com o filtro da pessoa enquanto ela olha o sindicato');
  await botao(a.page.locator('main'), 'Tentar de novo').click();
  ok(await sumiu(a.page.getByText('A lista é a da leitura de antes.')), 'estados: e o aviso sai quando a leitura volta');
  // a gaveta que não abriu
  a.S.falhas.push({ rota: `GET ${doPrazo('ferias_elisa')}`, status: 500 });
  await botao(a.page.locator('main'), toqueDa(PRAZO('ferias_elisa'))).click();
  const g = painel(a.page, 'Prazo');
  ok((await chega(g, ['Não consegui abrir este prazo agora.'])).ok, 'estados: a gaveta que não abriu diz isso');
  await botao(g, 'Tentar de novo').click();
  ok(await (await aGaveta(a.page, PRAZO('ferias_elisa').titulo)).isVisible(), 'estados: e a nova tentativa abre');
  await fim('estados', a);

  for (const [nome, campos, trechos] of [
    ['nada pedindo', { lista: 'lista · nada pedindo' }, ['Nenhum prazo pede você agora', R['lista · nada pedindo'].proximo, '1 prazo']],
    ['nenhum prazo', { lista: 'lista · nenhum prazo' }, ['Nenhum prazo para contar agora', 'Quando uma data entrar na conta, ela aparece aqui.']],
    ['ninguém na equipe', { lista: 'lista · ninguém' }, ['Ninguém da equipe por aqui', 'Cadastros › Colaboradores']],
    ['desligada', { ligada: false }, ['Esta tela não está aberta para você', 'Os prazos das pessoas ainda não estão disponíveis na sua empresa.']],
  ]) {
    a = await abrir(1280, { S: servidor(campos), espera: 'main' });
    const t = await doMain(a.page, trechos);
    ok(t.ok, `estados: ${nome} — faltou ${t.faltam.join(' | ')}`);
    if (campos.ligada === false) ok(a.S.pedidos.filter((p) => p.includes(TELA)).join('|') === `GET ${TELA}/disponivel`, `estados: desligada, não pede mais nada — ${a.S.pedidos.filter((p) => p.includes(TELA)).join(' | ')}`);
    await fim(nome, a);
  }

  a = await abrir(1280, { S: servidor({ falhas: [{ rota: `GET ${TELA}/disponivel`, status: 503 }] }), espera: 'main' });
  ok((await doMain(a.page, ['Não consegui abrir esta tela agora.'])).ok, 'estados: sem saber se a tela existe, diz que não abriu (e não que ela não existe)');
  await botao(a.page.locator('main'), 'Tentar de novo').click();
  ok((await chega(resumo(a.page), ['15 prazos'])).ok, 'estados: e a nova tentativa abre a lista');
  await fim('a porta que falhou', a);

  a = await abrir(1280, { S: servidor({ nivel: 'supervisao' }), token: SUPERVISAO, espera: 'main' });
  ok((await doMain(a.page, ['Só o presidente e o gerente veem os prazos'])).ok && !a.S.pedidos.some((p) => p.includes(TELA)), `estados: a supervisão não vê nem pede nada — ${a.S.pedidos.filter((p) => p.includes(TELA)).join(' | ')}`);
  await fim('supervisão', a);
}

// ── cada gaveta ──────────────────────────────────────────────────────────────────────────
/** Os textos de uma parte da gaveta, como o servidor mandou. */
const doServidor = (p) => [
  p.titulo,
  ...p.datas.flatMap((d) => [d.nome, dia(d.dia), d.nota, d.quando]),
  ...p.pares.flatMap((x) => [x.nome, x.valor, x.nota]),
  ...p.passos.flatMap((x) => [x.nome, x.nota]),
  ...p.periodos.map((x) => `de ${dia(x.de)} a ${dia(x.ate)}`),
  ...p.textos.flatMap((x) => [x.nome, x.texto]),
];
const botoesDo = async (g, p) => {
  const nomes = (await g.locator('button, a').evaluateAll((els) => els.filter((e) => e.getClientRects().length).map((e) => e.getAttribute('aria-label') ?? e.textContent ?? ''))).map(limpo);
  const dele = p.acoes.map((x) => x.rotulo);
  return nomes.filter((n) => dele.includes(n));
};
async function asGavetas({ abrir, fim, ok }) {
  const a = await abrir(1280);
  for (const [apelido, p] of Object.entries(R.gavetas)) {
    const g = await abrirPrazo(a.page, apelido);
    const t = await chega(g, [p.quem, p.meta, SITUACAO[p.situacao], p.marca, p.topo.titulo, p.topo.texto, ...p.partes.flatMap(doServidor), ...p.fontes.map((f) => f.nome)].filter(Boolean));
    ok(t.ok, `gaveta ${apelido}: tudo o que o servidor mandou — faltou ${t.faltam.join(' | ')}`);
    const nomes = await botoesDo(g, p);
    ok(isDeepStrictEqual(nomes, p.acoes.map((x) => x.rotulo)), `gaveta ${apelido}: os botões que o servidor deixa, na ordem dele — ${nomes.join(' | ')}`);
    await a.page.keyboard.press('Escape');
    await sumiu(g);
  }
  ok(!a.S.envios.length, `gavetas: abrir e fechar não grava nada — ${a.S.envios.map((e) => e.rota).join(' | ')}`);
  await fim('gavetas', a);
}

// ── a rescisão ───────────────────────────────────────────────────────────────────────────
async function aRescisao({ abrir, fim, ok }) {
  const a = await abrir(1280);
  const { ctx, page, S } = a;
  const igor = PRAZO('rescisao_igor');
  const anotar = `POST ${doPrazo('rescisao_igor', 'anotar')}`;
  let g = await abrirPrazo(page, 'rescisao_igor');

  // anotar um passo, com o dia
  let d = await dialogo(page, g, 'Exame feito', 'O exame de saída de Igor foi feito?');
  ok((await d.locator('#prazo-dia').inputValue()) === HOJE, 'rescisão: o dia do exame já vem com hoje');
  ok((await chega(d, ['De 23/10/2026 a 28/12/2026.'])).ok, 'rescisão: e diz de quando a quando vale');
  await d.locator('#prazo-dia').fill('2026-10-01');
  ok(await botao(d, 'Anotar').isDisabled(), 'rescisão: um dia fora do que vale não é mandado');
  await d.locator('#prazo-dia').fill(HOJE);
  await botao(d, 'Anotar').click();
  ok(await levou(S, anotar, { versao: igor.versao, acao: 'exame_feito', dia: HOJE }), `rescisão: anota com a versão que a pessoa viu — ${texto(ultimo(S, anotar))}`);
  ok(CHAVE.test(ultimo(S, anotar)?.pedido ?? ''), 'rescisão: e com a chave do toque');
  ok(await avisou(page, 'Anotado.'), 'rescisão: "Anotado."');
  ok((await sumiu(d)) && !(await botao(g, 'Exame feito').count()), 'rescisão: o botão do que já foi feito sai da gaveta');
  ok(await ate(() => leituras(S).length === 2), `rescisão: a lista é lida de novo — ${leituras(S).length}`);

  // desfazer pelo histórico
  const passo = R['feito · exame_feito'].evento;
  d = await dialogo(page, g, 'Desfazer: O exame de saída foi feito, no dia 28/12/2026', 'Desfazer esta anotação?');
  ok((await chega(d, ['O exame de saída foi feito, no dia 28/12/2026', 'O prazo volta a contar como antes. As duas linhas ficam no histórico.'])).ok, 'rescisão: desfazer diz o que sai');
  await botao(d, 'Desfazer').click();
  ok(await levou(S, `POST ${TELA}/eventos/${passo.id}/desfazer`, {}), 'rescisão: desfaz só aquela anotação');
  ok((await avisou(page, 'Desfeito. O prazo voltou a contar como antes.')) && (await aparece(botao(g, 'Exame feito'))), 'rescisão: e o botão volta');
  await semAvisos(page);

  // outra pessoa anotou no meio
  d = await dialogo(page, g, 'Exame feito', 'O exame de saída de Igor foi feito?');
  S.gavetas[igor.id] = structuredClone(R['feito · exame_feito'].gaveta);
  await botao(d, 'Anotar').click();
  ok(await avisou(page, 'Este prazo mudou depois que você abriu. Nada foi gravado: confira de novo.'), 'rescisão: o que mudou no meio é recusado, com o motivo');
  ok((await sumiu(d)) && (await sumiu(botao(g, 'Exame feito'))) && (await g.isVisible()), 'rescisão: e a gaveta mostra como está agora');
  S.gavetas[igor.id] = structuredClone(igor);
  await page.keyboard.press('Escape');
  await sumiu(g);
  await semAvisos(page);

  // o recado, que mudou no meio
  g = await abrirPrazo(page, 'rescisao_igor');
  const recado = R.recados['rescisao rescisao_igor'];
  d = await dialogo(page, g, 'Cobrar a contabilidade', recado.titulo, '#recado-pin');
  const t = await chega(d, [`Para: ${recado.para}`, recado.porQuePin, 'Você pode mudar o texto. Não escreva motivo de saúde nem de afastamento.']);
  ok(t.ok && (await d.locator('#recado-texto').inputValue()) === recado.texto, `recado: a mensagem do servidor, com quem recebe e por que pede o PIN — faltou ${t.faltam.join(' | ')}`);
  ok(await ate(async () => (await page.evaluate(() => document.activeElement?.textContent ?? '')).startsWith('Para:')), 'recado: o cursor começa em quem recebe, e o PIN que chega depois não o puxa (ERR-2028)');
  ok(await botao(d, 'Mandar').isDisabled(), 'recado: sem o PIN, não manda');
  S.recadoMudou = true;
  await d.locator('#recado-pin').fill(PIN);
  await botao(d, 'Mandar').click();
  ok((await chega(d, ['O recado mudou depois que você abriu. Nada foi mandado: confira de novo.'])).ok && (await d.isVisible()), 'recado: a mensagem que mudou no meio volta para a pessoa conferir');
  ok((await d.locator('#recado-pin').inputValue()) === '', 'recado: o PIN se apaga depois de cada envio');
  const meu = `${recado.texto} Obrigada.`;
  await d.locator('#recado-texto').fill(meu);
  await d.locator('#recado-pin').fill(PIN);
  await botao(d, 'Mandar').click();
  ok(await levou(S, `POST ${TELA}/recado`, { assunto: 'rescisao', de: igor.id, texto: meu, versao: recado.versao, pin: PIN }), `recado: vai o texto que a pessoa deixou — ${texto(ultimo(S, `POST ${TELA}/recado`))}`);
  let mandado = painel(page, 'Recado anotado');
  const conversa = elo(mandado, 'Abrir a conversa no WhatsApp');
  ok((await aparece(conversa)) && (await conversa.getAttribute('href')) === R['recado mandado'].whatsapp && (await conversa.getAttribute('target')) === '_blank', 'recado: a conversa abre pelo toque da pessoa, em outra aba');
  await botao(mandado, 'Fechar').last().click();
  ok((await sumiu(mandado)) && (await chega(g, ['Cobrou a conta da rescisão da contabilidade'])).ok, 'recado: fica no histórico do prazo');

  // o pagamento, com o comprovante e a resposta que se perdeu
  const pagar = `POST ${doPrazo('rescisao_igor', 'pagamento')}`;
  d = await dialogo(page, g, 'Já paguei', 'Já pagou a rescisão de Igor?');
  ok(await botao(d, 'Guardar').isDisabled(), 'pagamento: sem o comprovante, não guarda');
  await d.locator('#prazo-comprovante').setInputFiles({ name: 'recibo.txt', mimeType: 'text/plain', buffer: Buffer.from('oi') });
  ok((await chega(d, ['Este arquivo não é uma foto nem um PDF. Mande JPG, PNG, WebP ou PDF.'])).ok && (await botao(d, 'Guardar').isDisabled()), 'pagamento: o arquivo que não serve é recusado antes de mandar');
  await d.locator('#prazo-comprovante').setInputFiles({ name: COMPROVANTE, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n') });
  ok((await chega(d, [`Escolhido: ${COMPROVANTE}`])).ok, 'pagamento: o nome do arquivo escolhido');
  S.falhas.push({ rota: pagar, semRede: true, aplica: true });
  await botao(d, 'Guardar').click();
  ok((await chega(d, ['A resposta não chegou. Toque de novo: se já tinha gravado, não grava duas vezes.'])).ok, 'pagamento: a resposta que se perdeu não vira "não gravou"');
  await botao(d, 'Guardar').click();
  ok(await avisou(page, 'Pagamento guardado, com o comprovante.'), 'pagamento: a nova tentativa fecha');
  const pagos = envios(S, pagar).map((e) => e.corpo);
  ok(pagos.length === 2 && CHAVE.test(pagos[0].pedido) && pagos[0].pedido === pagos[1].pedido, `pagamento: as duas tentativas levam a mesma chave — ${pagos.map((x) => x.pedido).join(' × ')}`);
  ok(isDeepStrictEqual(semPedido(pagos[1]), { dia: HOJE, versao: R['recado mandado'].gaveta.versao }), `pagamento: com o dia e a versão — ${texto(pagos[1])}`);
  ok(S.arquivo?.campo === 'arquivo' && S.arquivo.nome === COMPROVANTE && S.arquivo.tipo === 'application/pdf', `pagamento: e o arquivo com o nome dele — ${texto(S.arquivo)}`);
  g = await aGaveta(page, R['feito · paguei'].gaveta.titulo);
  ok(await aparece(botao(g, 'Abrir o comprovante')), 'pagamento: o comprovante fica na gaveta');
  await semAvisos(page);
  const aba = ctx.waitForEvent('page', { timeout: 8000 }).catch(() => null);
  await botao(g, 'Abrir o comprovante').click();
  ok(!!(await aba) && (await ate(() => S.pedidos.includes(`GET ${doPrazo('rescisao_igor', 'comprovante')}`))), 'pagamento: e abre em outra aba');
  ok(!S.pedidos.some((p) => p.includes(TELA) && p.includes(encodeURIComponent(COMPROVANTE))), 'pagamento: o nome do arquivo não vai no endereço');
  await fim('rescisão', a);

  // sem contador, e sem o WhatsApp dele: a mensagem aparece e não sai
  for (const [contador, titulo] of [['sem contador', 'Falta o contador'], ['sem WhatsApp', 'Falta o WhatsApp de Rita Moraes, Contábil Horizonte']]) {
    const b = await abrir(1280, { S: servidor({ contador }) });
    const gb = await abrirPrazo(b.page, 'rescisao_igor');
    const db = await dialogo(b.page, gb, 'Cobrar a contabilidade', recado.titulo);
    const tb = await chega(db, [titulo, 'A mensagem', R[`recado · ${contador}`].texto]);
    ok(tb.ok && !(await db.locator('#recado-pin').count()) && !(await botao(db, 'Mandar').count()), `recado, ${contador}: a mensagem pronta e o que falta, sem botão de mandar — faltou ${tb.faltam.join(' | ')}`);
    ok((await elo(db, 'Pessoas › Gerenciamento de ponto › Desligamento de colaborador').getAttribute('href')) === '/pessoas', `recado, ${contador}: com o caminho do cadastro`);
    await fim(contador, b);
  }
  const c = await abrir(1280, { S: servidor({ falhas: [{ rota: `GET ${TELA}/recado`, status: 500 }] }) });
  const dc = await dialogo(c.page, await abrirPrazo(c.page, 'rescisao_igor'), 'Cobrar a contabilidade', 'Recado à contabilidade');
  ok((await chega(dc, ['Não consegui preparar o recado agora. Nada foi mandado.'])).ok, 'recado: o que não deu para preparar diz isso');
  await botao(dc, 'Tentar de novo').click();
  ok(await aparece(painel(c.page, recado.titulo).locator('#recado-pin')), 'recado: e a nova tentativa abre');
  await fim('recado que falhou', c);
}

// ── a experiência, o PIN e o papel ───────────────────────────────────────────────────────
/** O papel para imprimir abre em outra aba, com as duas vias. */
async function oPapel(a, g, toque, nome) {
  const { ctx } = a;
  const aba = ctx.waitForEvent('page', { timeout: 8000 }).catch(() => null);
  await botao(g, toque).click();
  const folha = await aba;
  const p = R[`papel · ${nome}`];
  const t = folha ? await chega(folha.locator('body'), [p.titulo, 'Via 1 de 2', 'Via 2 de 2', ...p.linhas.flatMap((l) => [l.nome, l.valor]), ...p.texto, ...p.assinaturas, p.aoPe]) : { ok: false, faltam: ['a aba não abriu'] };
  const imprimiu = folha && (await ate(() => folha.evaluate(() => window.__imprimiu === true).catch(() => false)));
  await folha?.close();
  return { ok: t.ok && imprimiu, faltam: [...t.faltam, ...(imprimiu ? [] : ['não chamou a impressão'])] };
}
async function aExperiencia({ abrir, fim, ok }) {
  const a = await abrir(1280);
  const { page, S } = a;
  const ana = PRAZO('exper_ana');
  const decidir = `POST ${doPrazo('exper_ana', 'decidir')}`;

  // lembrar depois
  let g = await abrirPrazo(page, 'exper_ana');
  let d = await dialogo(page, g, 'Lembrar depois', 'Lembrar depois');
  await d.locator('#prazo-dia').fill('2026-12-31');
  await botao(d, 'Lembrar nesse dia').click();
  ok(await levou(S, `POST ${doPrazo('exper_ana', 'adiar')}`, { versao: ana.versao, ate: '2026-12-31' }), `lembrar depois: o dia escolhido — ${texto(ultimo(S, `POST ${doPrazo('exper_ana', 'adiar')}`))}`);
  ok((await avisou(page, 'Até 31/12, este prazo não pede você.')) && (await chega(g, ['Lembrar em 31/12'])).ok, 'lembrar depois: a gaveta mostra até quando');
  ok((await chega(page.locator('main'), ['3 prazos pedem você até 30/12'])).ok, 'lembrar depois: e ele sai do que pede a pessoa');
  await semAvisos(page);

  // renovar pede o PIN: errado, e certo
  d = await dialogo(page, g, 'Renovar', 'Renovar a experiência de Ana?', '#prazo-pin');
  const frase = ana.acoes.find((x) => x.chave === 'renovar').dialogo;
  const t = await chega(d, [...frase.pares.flatMap((p) => [p.nome, p.valor]), ...frase.textos, R.pin.frase]);
  ok(t.ok, `renovar: o que acontece, como o servidor escreveu, e a frase secreta da pessoa — faltou ${t.faltam.join(' | ')}`);
  ok(await ate(() => page.evaluate(() => document.activeElement?.hasAttribute('data-foco-inicial') ?? false)), 'renovar: o cursor começa no texto, não no PIN que chega depois (ERR-2028)');
  await d.locator('#prazo-pin').fill('111111');
  await botao(d, 'Renovar').click();
  ok((await chega(d, ['PIN incorreto. Restam 4 tentativas.'])).ok && (await d.isVisible()), 'renovar: o PIN errado fica no diálogo, com quantas restam');
  await d.locator('#prazo-pin').fill(PIN);
  await botao(d, 'Renovar').click();
  ok(await levou(S, decidir, { versao: R['feito · adiar'].gaveta.versao, decisao: 'renovar', pin: PIN }), `renovar: a decisão e o PIN — ${texto(ultimo(S, decidir))}`);
  ok(await avisou(page, 'Renovação anotada.'), 'renovar: "Renovação anotada."');
  g = await aGaveta(page, R['feito · renovar'].gaveta.titulo);
  await semAvisos(page);
  let papel = await oPapel(a, g, 'Imprimir a renovação', 'renovação');
  ok(papel.ok, `renovar: o papel em duas vias — faltou ${papel.faltam.join(' | ')}`);
  await page.keyboard.press('Escape');
  await sumiu(g);

  // encerrar, com o PIN bloqueado antes
  const encerrar = `POST ${doPrazo('exper_gustavo', 'decidir')}`;
  g = await abrirPrazo(page, 'exper_gustavo');
  S.falhas.push({ rota: encerrar, status: 403, corpo: PIN_BLOQUEADO });
  d = await dialogo(page, g, 'Encerrar no dia', 'Encerrar no dia 11/01/2027?', '#prazo-pin');
  await d.locator('#prazo-pin').fill(PIN);
  await botao(d, 'Encerrar no dia').click();
  ok((await chega(d, [PIN_BLOQUEADO.message])).ok, 'encerrar: o PIN bloqueado diz quando volta');
  await d.locator('#prazo-pin').fill(PIN).catch(() => {});
  ok(await botao(d, 'Encerrar no dia').isDisabled(), 'encerrar: e o botão fica desligado');
  await botao(d, 'Voltar').click();
  await sumiu(d);
  d = await dialogo(page, g, 'Encerrar no dia', 'Encerrar no dia 11/01/2027?', '#prazo-pin');
  await d.locator('#prazo-pin').fill(PIN);
  await botao(d, 'Encerrar no dia').click();
  ok(await levou(S, encerrar, { versao: PRAZO('exper_gustavo').versao, decisao: 'encerrar', pin: PIN }), `encerrar: a decisão e o PIN — ${texto(ultimo(S, encerrar))}`);
  ok(await avisou(page, 'Encerramento anotado. O papel está pronto para imprimir.'), 'encerrar: diz que o papel está pronto');
  g = await aGaveta(page, R['feito · encerrar'].gaveta.titulo);
  await semAvisos(page);
  papel = await oPapel(a, g, 'Imprimir o papel', 'encerramento');
  ok(papel.ok, `encerrar: o papel em duas vias — faltou ${papel.faltam.join(' | ')}`);
  ok((await elo(g, 'Registrar o desligamento').getAttribute('href')) === '/pessoas', 'encerrar: o desligamento continua em Gerenciamento de ponto');
  await fim('experiência', a);

  // quem ainda não criou o PIN
  const b = await abrir(1280, { S: servidor({ pin: 'criar' }) });
  const gb = await abrirPrazo(b.page, 'exper_ana');
  const db = await dialogo(b.page, gb, 'Renovar', 'Renovar a experiência de Ana?', '[data-crie-o-pin]');
  ok((await chega(db, ['Renovar pede o seu PIN de aprovação, e você ainda não criou.'])).ok, 'sem PIN: diz que falta criar');
  await botao(db, 'Criar o PIN de aprovação').click();
  const criar = painel(b.page, 'Criar o PIN de aprovação');
  await criar.locator('#pa-senha').fill('senha-de-exemplo');
  await criar.locator('#pa-pin').fill(PIN);
  await criar.locator('#pa-de-novo').fill(PIN);
  await criar.locator('#pa-frase').fill('Lua cheia no quintal');
  await botao(criar, 'Salvar o PIN').click();
  ok(await aparece(painel(b.page, 'Renovar a experiência de Ana?').locator('#prazo-pin')), 'sem PIN: depois de criar, volta à mesma pergunta, com o campo do PIN');
  ok(!b.S.envios.some((e) => e.rota.includes('/decidir')), 'sem PIN: nada foi decidido no caminho');
  await fim('sem PIN', b);
}

// ── o que fecha um prazo ─────────────────────────────────────────────────────────────────
async function oQueFecha({ abrir, fim, ok }) {
  const a = await abrir(1280);
  const { page, S } = a;
  const main = page.locator('main');

  // "Já avisei": o prazo sai da lista
  let g = await abrirPrazo(page, 'afasta_fabio');
  let d = await dialogo(page, g, 'Já avisei', 'Já avisou a contabilidade sobre Fábio?');
  await botao(d, 'Já avisei').click();
  ok(await levou(S, `POST ${doPrazo('afasta_fabio', 'anotar')}`, { versao: PRAZO('afasta_fabio').versao, acao: 'ja_avisei' }), 'já avisei: sem dia, só a ação');
  ok((await avisou(page, 'Anotado. O prazo saiu da lista.')) && (await sumiu(g)), 'já avisei: a gaveta fecha e diz que saiu da lista');
  ok((await chega(resumo(page), ['14 prazos'])).ok, 'já avisei: a lista tem um a menos');
  await semAvisos(page);

  // "A contabilidade disse que está certo", e desfazer pelo aviso
  g = await abrirPrazo(page, 'piso_elisa');
  d = await dialogo(page, g, 'A contabilidade disse que está certo', 'O salário de Elisa está certo?');
  await botao(d, 'Está certo').click();
  const comDesfazer = page.locator('[aria-live="polite"]').filter({ hasText: 'Anotado. O prazo saiu da lista.' });
  ok((await aparece(comDesfazer)) && (await sumiu(g)), 'salário certo: o prazo sai da lista');
  await botao(comDesfazer, 'Desfazer').click();
  ok(await levou(S, `POST ${TELA}/eventos/${R['feito · salario_certo'].evento.id}/desfazer`, {}), 'salário certo: o aviso desfaz a mesma anotação');
  ok((await avisou(page, 'Desfeito. O prazo voltou a contar como antes.')) && (await aparece(botao(main, toqueDa(PRAZO('piso_elisa'))))), 'salário certo: e o prazo volta à lista');
  await semAvisos(page);

  // "Nasceu": as datas são refeitas, e a linha é outra
  g = await abrirPrazo(page, 'pai_otavio');
  ok((await elo(g, 'Cobrir na escala').getAttribute('href')) === '/escala', 'licença: "Cobrir na escala" leva à Escala');
  d = await dialogo(page, g, 'Nasceu: anotar o dia', 'Nasceu?');
  ok((await d.locator('#prazo-dia').inputValue()) === '' && (await botao(d, 'Anotar').isDisabled()), 'nasceu: o dia começa vazio, e sem ele não anota');
  await d.locator('#prazo-dia').fill(HOJE);
  await botao(d, 'Anotar').click();
  ok(await levou(S, `POST ${doPrazo('pai_otavio', 'nasceu')}`, { versao: PRAZO('pai_otavio').versao, dia: HOJE }), 'nasceu: só o dia');
  ok(await avisou(page, 'Dia anotado. As datas foram refeitas.'), 'nasceu: "Dia anotado. As datas foram refeitas."');
  g = await aGaveta(page, R['feito · nasceu'].gaveta.titulo);
  ok((await chega(g, [R['feito · nasceu'].gaveta.topo.titulo])).ok && !(await botao(g, 'Nasceu: anotar o dia').count()), 'nasceu: a gaveta mostra as datas novas');
  await fim('o que fecha', a);
}

// ── as férias ────────────────────────────────────────────────────────────────────────────
async function asFerias({ abrir, fim, ok }) {
  const a = await abrir(1280);
  const { page, S } = a;
  const main = page.locator('main');
  const lidas = () => S.pedidos.filter((p) => new RegExp(`^GET ${TELA}/ferias/[^/]+(\\?|$)`).test(p));
  const doBruno = `${TELA}/ferias/${PESSOA.bruno}`;
  await botao(await abrirPrazo(page, 'ferias_bruno'), 'Escolher a data').click();
  ok((await aparece(page.getByRole('heading', { name: inteiro('Prazos › Férias') }))) && (await ate(async () => limpo(await page.evaluate(() => document.activeElement?.textContent)) === 'Prazos › Férias')), 'férias: a tela abre com o cursor no caminho dela');
  const f = R['férias'].bruno;
  let t = await chega(main, ['Do período de 04/03/2025 a 03/03/2026. As férias têm de terminar até 03/03/2027.', f.sobreDividir, f.sobreOsDias, ...f.servem.map((s) => s.nome), 'Escolha o dia', ...f.fontes.map((x) => x.nome)]);
  ok(t.ok, `férias: o período, o limite e os dias que servem, como vieram — faltou ${t.faltam.join(' | ')}`);
  t = await chega(quadro(page, 'Os meses que cabem, pelo movimento'), ['janeiro', '80', R['férias · meses'].sobre]);
  ok(t.ok, `férias: os meses pelo movimento — faltou ${t.faltam.join(' | ')}`);
  ok(lidas().join('|') === `GET ${doBruno}`, `férias: uma leitura só ao abrir — ${lidas().join(' | ')}`);

  // o dia fora dos limites não é lido; o sábado é, e diz por que não pode
  await page.locator('#ferias-dia').fill('2027-01-10');
  await page.waitForTimeout(700);
  ok(lidas().length === 1 && (await page.locator('#ferias-dia').getAttribute('aria-invalid')) === 'true', `férias: o dia fora dos limites não é lido — ${lidas().join(' | ')}`);
  await page.locator('#ferias-dia').fill('2027-01-30');
  t = await chega(quadro(page, 'Como fica'), [R['férias']['bruno 2027-01-30'].resultado.titulo, R['férias']['bruno 2027-01-30'].resultado.texto]);
  ok(t.ok && lidas().at(-1) === `GET ${doBruno}?comeca=2027-01-30`, `férias: o sábado diz por que não pode e qual é o próximo — faltou ${t.faltam.join(' | ')}`);
  ok(!(await botao(main, 'Combinei com Bruno').count()), 'férias: e não dá para combinar um dia que não serve');

  // um toque no dia que serve, e em duas partes
  await botao(grupo(page, 'Dias em que as férias podem começar'), 'quarta, 27/01').click();
  const boa = R['férias']['bruno 2027-01-27'];
  t = await chega(quadro(page, 'Como fica'), [boa.resultado.titulo, boa.resultado.texto, ...boa.datas.flatMap((d) => [d.nome, dia(d.dia), d.nota].filter(Boolean))]);
  ok(t.ok, `férias: o dia que serve, com quando o papel e o pagamento saem — faltou ${t.faltam.join(' | ')}`);
  ok((await botao(grupo(page, 'Dias em que as férias podem começar'), 'quarta, 27/01').getAttribute('aria-pressed')) === 'true', 'férias: o dia escolhido fica marcado');
  await page.locator('#ferias-como').selectOption('14');
  ok((await ate(() => lidas().at(-1) === `GET ${doBruno}?comeca=2027-01-27&dias=14`)) && (await chega(main, R['férias']['bruno 2027-01-27 14'].servem.map((s) => s.nome))).ok, `férias: em duas partes, o servidor refaz os dias — ${lidas().at(-1)}`);
  await page.locator('#ferias-como').selectOption('30');
  await ate(() => lidas().at(-1) === `GET ${doBruno}?comeca=2027-01-27&dias=30`);
  await ate(async () => (await botao(main, 'Combinei com Bruno').count()) && (await botao(main, 'Combinei com Bruno').isEnabled()));

  // combinar
  let d = await dialogo(page, main, 'Combinei com Bruno', 'Já combinou com Bruno?');
  t = await chega(d, [...boa.dialogo.pares.flatMap((p) => [p.nome, p.valor]), ...boa.dialogo.textos]);
  ok(t.ok, `férias: o diálogo repete as datas e o que sai da Escala — faltou ${t.faltam.join(' | ')}`);
  await botao(d, 'Combinei com Bruno').click();
  ok(await levou(S, `POST ${doBruno}/combinar`, { comeca: '2027-01-27', dias: 30, versao: boa.versao }), `férias: o dia, quantos e a versão — ${texto(ultimo(S, `POST ${doBruno}/combinar`))}`);
  const feito = R['férias · combinadas'];
  ok(await avisou(page, feito.frase), `férias: "${feito.frase}"`);
  let g = await aGaveta(page, feito.gaveta.titulo);
  ok(await aparece(page.locator(TITULO)), 'férias: volta à lista, com a gaveta do papel aberta');
  await semAvisos(page);
  const papel = await oPapel(a, g, 'Imprimir o papel', 'férias');
  ok(papel.ok, `férias: o aviso em duas vias — faltou ${papel.faltam.join(' | ')}`);

  // desfazer
  const desfazer = `POST ${TELA}/prazos/${feito.linha}/desfazer-ferias`;
  d = await dialogo(page, g, 'Desfazer', 'Desfazer as férias de Bruno?');
  await botao(d, 'Desfazer').click();
  ok(await levou(S, desfazer, { versao: feito.gaveta.versao }), `férias: desfazer leva só a versão — ${texto(ultimo(S, desfazer))}`);
  ok((await avisou(page, 'Férias desfeitas. Elas saíram da Escala.')) && (await sumiu(g)), 'férias: desfeitas, saem da Escala');
  ok(await aparece(botao(main, toqueDa(PRAZO('ferias_bruno')))), 'férias: e o prazo volta a pedir a data');
  await semAvisos(page);

  // em dobro, e sem os meses de movimento
  await botao(await abrirPrazo(page, 'ferias_davi'), 'Escolher a data').click();
  t = await chega(main, [R['férias'].davi.sobreOsDias, R['férias · meses sem dado'].semDado]);
  ok(t.ok, `férias em dobro: nenhum dia cabe no limite, e sem o movimento diz por quê — faltou ${t.faltam.join(' | ')}`);
  await page.locator('#ferias-dia').fill('2027-01-27');
  const dobro = R['férias']['davi 2027-01-27'];
  t = await chega(quadro(page, 'Como fica'), [dobro.resultado.titulo, dobro.resultado.texto]);
  ok(t.ok && (await aparece(botao(main, dobro.dialogo.confirmar))), `férias em dobro: quantos dias passam e quanto custa, e a pessoa decide — faltou ${t.faltam.join(' | ')}`);
  await botao(main, 'Voltar aos prazos').click();
  ok(await focoEm(page, TITULO.slice(1)), 'férias: "Voltar aos prazos" volta com o cursor no título da lista');
  await fim('férias', a);

  // as férias mudaram no meio
  const b = await abrir(1280);
  await botao(await abrirPrazo(b.page, 'ferias_bruno'), 'Escolher a data').click();
  await botao(grupo(b.page, 'Dias em que as férias podem começar'), 'quarta, 27/01').click();
  await ate(async () => (await botao(b.page.locator('main'), 'Combinei com Bruno').count()) && (await botao(b.page.locator('main'), 'Combinei com Bruno').isEnabled()));
  const db = await dialogo(b.page, b.page.locator('main'), 'Combinei com Bruno', 'Já combinou com Bruno?');
  delete b.S.gavetas[PRAZO('ferias_bruno').id];
  await botao(db, 'Combinei com Bruno').click();
  const mudou = R['recusa · férias mudaram'].corpo;
  ok((await avisou(b.page, mudou.message)) && (await sumiu(db)), 'férias: o que mudou no meio é recusado, com o motivo');
  const agora = mudou.details.ferias;
  t = await chega(b.page.locator('main'), [agora.pessoa.meta, ...[agora.semEscolha?.titulo, agora.resultado?.titulo].filter(Boolean)]);
  ok(t.ok, `férias: e a tela mostra como está agora — faltou ${t.faltam.join(' | ')}`);
  await fim('férias que mudaram', b);

  // a leitura que falha guarda a tela
  const c = await abrir(1280);
  await botao(await abrirPrazo(c.page, 'ferias_bruno'), 'Escolher a data').click();
  await aparece(grupo(c.page, 'Dias em que as férias podem começar'));
  c.S.falhas.push({ rota: `GET ${doBruno}`, status: 503 });
  await botao(grupo(c.page, 'Dias em que as férias podem começar'), 'quarta, 27/01').click();
  ok((await chega(c.page.locator('main'), ['Não consegui ler as férias agora. A tela é a da leitura de antes.'])).ok, 'férias: a leitura que falhou guarda a tela, com o aviso');
  await botao(c.page.locator('main'), 'Tentar de novo').click();
  ok((await chega(quadro(c.page, 'Como fica'), [boa.resultado.titulo])).ok, 'férias: e a nova tentativa lê o dia escolhido');
  await fim('férias que falharam', c);
}

// ── a licença do pai ─────────────────────────────────────────────────────────────────────
async function aLicenca({ abrir, fim, ok }) {
  const a = await abrir(1280);
  const { page, S } = a;
  const main = page.locator('main');
  const rota = `POST ${TELA}/licenca-pai/${PESSOA.davi}`;
  const davi = R['licenças'].pessoas.find((p) => p.id === PESSOA.davi);
  let g = await dialogo(page, main, 'Anotar a licença do pai', 'Anotar a licença do pai', '#pai-quem');
  const t = await chega(g, R['licenças'].textos);
  ok(t.ok && !(await g.locator('textarea, input:not([type="date"])').count()), `licença: só a data, sem lugar para escrever sobre a criança — faltou ${t.faltam.join(' | ')}`);
  await g.locator('#pai-quem').selectOption(PESSOA.davi);
  ok(await botao(g, 'Gravar a data').isDisabled(), 'licença: sem o dia, não grava');
  await g.locator('#pai-dia').fill('2027-02-15');
  await botao(g, 'Gravar a data').click();
  ok(await levou(S, rota, { dia: '2027-02-15', versao: davi.versao }), `licença: a data e a versão — ${texto(ultimo(S, rota))}`);
  ok(await avisou(page, 'Data anotada. O prazo de Davi Rocha entrou na lista.'), 'licença: diz que o prazo entrou na lista');
  const anotada = R['licença anotada'].gaveta;
  g = await aGaveta(page, anotada.titulo);
  ok((await chega(g, [anotada.quem, anotada.topo.titulo])).ok, 'licença: e abre a gaveta dele');
  await page.keyboard.press('Escape');
  await sumiu(g);
  await semAvisos(page);
  g = await dialogo(page, main, 'Anotar a licença do pai', 'Anotar a licença do pai', '#pai-quem');
  await g.locator('#pai-quem').selectOption(PESSOA.davi);
  ok((await chega(g, ['Já está anotado', DAVI_COM_DATA.texto])).ok && (await g.locator('#pai-dia').inputValue()) === DAVI_COM_DATA.dia, 'licença: quem já tem data mostra qual');
  await botao(g, 'Tirar a data').click();
  ok(await levou(S, rota, { dia: null, versao: DAVI_COM_DATA.versao }), `licença: tirar manda a data vazia — ${texto(ultimo(S, rota))}`);
  ok((await avisou(page, 'Data tirada. O prazo de Davi Rocha saiu da lista.')) && (await sumiu(g)), 'licença: e o prazo sai da lista');
  await semAvisos(page);

  // outra pessoa anotou no meio
  g = await dialogo(page, main, 'Anotar a licença do pai', 'Anotar a licença do pai', '#pai-quem');
  await g.locator('#pai-quem').selectOption(PESSOA.davi);
  await g.locator('#pai-dia').fill('2027-03-01');
  S.licencas.pessoas = S.licencas.pessoas.map((p) => (p.id === PESSOA.davi ? DAVI_COM_DATA : p));
  await botao(g, 'Gravar a data').click();
  ok((await chega(g, [R['recusa · licença mudou'].corpo.message, 'Já está anotado'])).ok && (await g.locator('#pai-dia').inputValue()) === DAVI_COM_DATA.dia, 'licença: o que mudou no meio é recusado, e a gaveta mostra a data de agora');
  await fim('licença', a);
}

// ── os dados que faltam ──────────────────────────────────────────────────────────────────
const dado = (onde, id, qual) => onde.locator(`#dados-${id}-${qual}`);
async function osDados({ abrir, fim, ok }) {
  const rota = `POST ${TELA}/dados`;

  // a primeira vez: a tela é o formulário
  const primeira = R['dados · primeira vez'].pessoas;
  const [ana, bruno] = ['Ana', 'Bruno'].map((n) => primeira.find((p) => p.nome.startsWith(n)));
  let a = await abrir(1280, { S: servidor({ lista: 'lista · primeira vez', dados: 'dados · primeira vez' }), espera: 'main' });
  let main = a.page.locator('main');
  let t = await chega(main, ['Faltam três dados de cada pessoa', 'O dia em que entrou, o contrato e o salário.', 'Quem entrou pela Contratação já está pronto.', 'Dá para gravar pela metade e voltar depois. O salário só você vê.', ...primeira.map((p) => p.nome)]);
  ok(t.ok && !(await a.page.locator(TITULO).count()), `primeira vez: a tela de Prazos é o formulário dos dados — faltou ${t.faltam.join(' | ')}`);
  ok(await botao(main, 'Gravar os que preenchi').isDisabled(), 'primeira vez: sem nada preenchido, não grava');
  await dado(main, ana.id, 'admissao').fill('2026-03-02');
  await dado(main, ana.id, 'contrato').selectOption('clt');
  await dado(main, ana.id, 'salario').fill('190000');
  await dado(main, bruno.id, 'admissao').fill('2026-06-01');
  await dado(main, bruno.id, 'contrato').selectOption('clt');
  ok((await dado(main, ana.id, 'salario').inputValue()) === '1.900,00' && (await chega(main, ['2 pessoas preenchidas, ainda sem gravar.'])).ok, 'primeira vez: conta quem está preenchido');
  await botao(main, 'Gravar os que preenchi').click();
  ok(
    await levou(a.S, rota, { pessoas: [{ id: ana.id, versao: ana.versao, admissao: '2026-03-02', contrato: 'clt', salarioCentavos: 190000 }, { id: bruno.id, versao: bruno.versao, admissao: '2026-06-01', contrato: 'clt' }] }),
    `primeira vez: só quem foi preenchido, e só o que foi dito — ${texto(ultimo(a.S, rota))}`,
  );
  ok(await avisou(a.page, 'Gravado. Os prazos de quem está completo já aparecem.'), 'primeira vez: diz que os de quem está completo já aparecem');
  ok((await focoEm(a.page, TITULO.slice(1))) && (await chega(main, ['Faltam dados de 3 pessoas', 'Falta o salário'])).ok, 'primeira vez: a lista toma o lugar, com quem ainda falta');
  await fim('primeira vez', a);

  // "Dados das pessoas": sair sem gravar, o que mudou no meio e a planilha
  a = await abrir(1280);
  main = a.page.locator('main');
  const helena = R.dados.pessoas.find((p) => p.id === PESSOA.helena);
  const joao = R.dados.pessoas.find((p) => p.id === PESSOA.joao);
  await botao(main, 'Completar os dados').click();
  await aparece(a.page.getByRole('heading', { name: inteiro('Prazos › Dados das pessoas') }));
  t = await chega(main, [helena.nome, `Falta ${helena.faltaTexto}`, joao.nome, `Falta ${joao.faltaTexto}`]);
  ok(t.ok && !(await main.getByText('Ana Souza').count()), `dados: abre em quem ainda falta — faltou ${t.faltam.join(' | ')}`);
  await ficha(a.page, 'Todos').click();
  ok((await chega(main, ['Ana Souza', 'Pronto'])).ok, 'dados: "Todos" mostra também quem está pronto');
  await a.page.locator('#dados-busca').fill('caixa');
  ok((await chega(main, ['Carla Dias'])).ok && (await sumiu(main.getByText('Ana Souza'))), 'dados: a busca acha pela função');
  await a.page.locator('#dados-busca').fill('zzz');
  ok((await chega(main, ['Ninguém com esse filtro.'])).ok, 'dados: sem ninguém, diz isso');
  await a.page.locator('#dados-busca').fill('');
  await dado(main, PESSOA.helena, 'admissao').fill('2026-02-05');
  await botao(main, 'Voltar aos prazos').click();
  let d = alerta(a.page, 'Sair sem gravar?');
  ok((await chega(d, ['1 pessoa está preenchida e ainda sem gravar. Se sair agora, isso se perde.'])).ok, 'dados: sair com algo preenchido pergunta antes');
  await botao(d, 'Continuar preenchendo').click();
  ok((await sumiu(d)) && (await dado(main, PESSOA.helena, 'admissao').inputValue()) === '2026-02-05', 'dados: e continuar guarda o que foi digitado');
  // alguém mudou no meio: nada é gravado
  const mudada = R['recusa · dados mudaram'].corpo;
  a.S.falhas.push({ rota, status: 409, corpo: { statusCode: 409, ...mudada } });
  await botao(main, 'Gravar os que preenchi').click();
  ok((await chega(main, [mudada.message])).ok, 'dados: o que mudou no meio é recusado, com o motivo');
  await botao(main, 'Voltar aos prazos').click();
  ok(await focoEm(a.page, TITULO.slice(1)), 'dados: quem mudou perdeu o rascunho, então sair não pergunta mais nada');

  // a planilha: a prévia, e só o que é novo já marcado
  await telaDeDentro(a.page, 'Dados das pessoas');
  let g = await dialogo(a.page, main, 'Trazer a planilha da contabilidade', 'Trazer a planilha da contabilidade', '#planilha-arquivo');
  await g.locator('#planilha-arquivo').setInputFiles({ name: 'equipe.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF') });
  ok((await chega(g, ['Mande a planilha em Excel (.xlsx) ou CSV.'])).ok && !envios(a.S, `${rota}/planilha/previa`).length, 'planilha: o arquivo que não serve nem é mandado');
  a.S.planilhaErrada = true;
  await g.locator('#planilha-arquivo').setInputFiles({ name: 'equipe.csv', mimeType: 'text/csv', buffer: Buffer.from('a;b\n1;2\n') });
  ok((await chega(g, [R['recusa · planilha'].corpo.message])).ok, 'planilha: a que não tem os títulos diz o que falta');
  a.S.planilhaErrada = false;
  await botao(g, 'Tentar de novo').click();
  t = await chega(g.locator('[data-previa]'), [
    '5 linhas lidas', '4 pessoas achadas', '1 linha sem pessoa', '1 diferente do que já está', 'Entrou em: 07/04/2025', 'Hoje está R$ 2.050,00', '1 pessoa já está igual à planilha.',
    'Não entendi a coluna "Admissão": está escrito "ano passado".', 'Fulano de Teste', 'Ninguém com esse nome na equipe de hoje', 'Ana Souza: nada falta.',
  ]);
  ok(t.ok && a.S.arquivo?.nome === 'equipe.csv', `planilha: a prévia inteira, sem gravar nada — faltou ${t.faltam.join(' | ')}`);
  ok((await g.locator('#planilha-2-admissao').isChecked()) && (await g.locator('#planilha-2-salario').isChecked()) && !(await g.locator('#planilha-4-salario').isChecked()), 'planilha: o novo já vem marcado, e o diferente só se a pessoa marcar');
  await botao(g, 'Gravar 1 pessoa').click();
  const doJoao = R.planilha.casaram.find((l) => l.pessoa.id === PESSOA.joao);
  ok(
    await levou(a.S, rota, { origem: 'planilha', pessoas: [{ id: PESSOA.joao, versao: doJoao.versao, admissao: '2025-04-07', contrato: 'clt', salarioCentavos: 182000 }] }),
    `planilha: grava só o que está marcado — ${texto(ultimo(a.S, rota))}`,
  );
  ok((await avisou(a.page, 'Gravado. Os prazos de quem está completo já aparecem.')) && (await sumiu(g)), 'planilha: gravada, a gaveta fecha');
  await semAvisos(a.page);
  await botao(main, 'Voltar aos prazos').click();
  await aparece(a.page.locator(TITULO));

  // completar na gaveta do próprio prazo
  g = await abrirPrazo(a.page, 'falta_helena');
  const naGaveta = (qual) => g.locator(`#prazo-dados-${qual}`);
  await aparece(naGaveta('admissao'));
  await botao(g, 'Gravar').click();
  ok((await chega(g, ['Preencha pelo menos um dado para gravar.'])).ok, 'completar: sem nada, diz o que falta');
  await naGaveta('admissao').fill('2026-02-05');
  await botao(g, 'Gravar').click();
  ok(await levou(a.S, rota, { pessoas: [{ id: PESSOA.helena, versao: helena.versao, admissao: '2026-02-05' }] }), `completar: só o que a pessoa disse — ${texto(ultimo(a.S, rota))}`);
  ok((await avisou(a.page, 'Gravado. Os prazos de Helena Castro já aparecem.')) && (await sumiu(g)), 'completar: a gaveta fecha');
  ok((await sumiu(main.getByText('Faltam dados de'))) && !(await ficha(a.page, 'Falta o dado').count()), 'completar: ninguém mais falta');
  await fim('dados', a);

  // o gerente completa sem ver o salário
  a = await abrir(1280, { S: doGerente({ lista: 'lista · primeira vez do gerente', dados: 'dados · primeira vez do gerente' }), token: GERENTE, espera: 'main' });
  main = a.page.locator('main');
  t = await chega(main, ['Faltam dois dados de cada pessoa', 'O dia em que entrou e o contrato. O salário é com o presidente.', 'Dá para gravar pela metade e voltar depois.']);
  const carla = R['dados · primeira vez do gerente'].pessoas.find((p) => p.nome.startsWith('Carla'));
  ok(t.ok && !(await main.locator('[id$="-salario"]').count()) && !(await botao(main, 'Trazer a planilha da contabilidade').count()), `dados do gerente: sem o salário e sem a planilha — faltou ${t.faltam.join(' | ')}`);
  await dado(main, carla.id, 'admissao').fill('2026-03-02');
  await dado(main, carla.id, 'contrato').selectOption('clt');
  await botao(main, 'Gravar os que preenchi').click();
  ok(await levou(a.S, rota, { pessoas: [{ id: carla.id, versao: carla.versao, admissao: '2026-03-02', contrato: 'clt' }] }), `dados do gerente: o que ele pode dizer — ${texto(ultimo(a.S, rota))}`);
  ok(await avisou(a.page, 'Gravado. Os prazos de todos já aparecem.'), 'dados do gerente: "Gravado. Os prazos de todos já aparecem."');
  await fim('dados do gerente', a);
}

// ── antes de desligar ────────────────────────────────────────────────────────────────────
async function antesDeDesligar({ abrir, fim, ok }) {
  const a = await abrir(1280);
  const { page, S } = a;
  const main = page.locator('main');
  const contas = () => S.pedidos.filter((p) => p.startsWith(`GET ${TELA}/antes-de-desligar/`) && p.includes('?dia='));
  const conta = page.locator('[data-conta]');
  await telaDeDentro(page, 'Antes de desligar');
  let t = await chega(main, ['Quem decide é você.', 'O Regem não compara pessoas e não sugere quem sai.', 'Para desligar, o caminho continua o de hoje: Pessoas › Gerenciamento de ponto › Registrar desligamento.']);
  ok(t.ok && (await page.locator('#saida-quem').inputValue()) === '', `antes de desligar: ninguém escolhido, e quem decide é a pessoa — faltou ${t.faltam.join(' | ')}`);
  ok((await main.locator('li').count()) === 0 && !(await conta.count()), 'antes de desligar: nenhuma lista de pessoas');

  await page.locator('#saida-quem').selectOption(PESSOA.carla);
  await aparece(page.locator('#saida-dia'));
  ok(!contas().length && (await botao(main, 'Ver a conta').isDisabled()), 'antes de desligar: escolher a pessoa não faz conta nenhuma');
  await page.locator('#saida-dia').fill('2026-12-30');
  ok(!contas().length && (await chega(main, ['A consulta fica anotada na Auditoria, só para o presidente.'])).ok, 'antes de desligar: digitar o dia, também não');
  await botao(main, 'Ver a conta').click();
  const c = R['saída']['carla 2026-12-30'].conta;
  t = await chega(conta, [c.resumo, ...c.pesa.flatMap((x) => [x.titulo, x.texto]), ...c.itens.flatMap((i) => [i.nome, i.nota, i.valor]), c.total, 'Fora desta conta', ...c.foraDaConta, c.rodape]);
  ok(t.ok, `antes de desligar: o que pesa e quanto custa, como vieram — faltou ${t.faltam.join(' | ')}`);
  ok(contas().join('|') === `GET ${TELA}/antes-de-desligar/${PESSOA.carla}?dia=2026-12-30`, `antes de desligar: uma consulta por toque — ${contas().join(' | ')}`);
  ok(await botao(main, 'Ver a conta').isDisabled(), 'antes de desligar: a conta que já está na tela não é pedida de novo');
  await page.locator('#saida-dia').fill('2027-01-15');
  ok((await chega(main, ['Esta conta é a do dia 30/12/2026. Para o dia que está no campo, toque em "Ver a conta".'])).ok && contas().length === 1, 'antes de desligar: mudou o dia, a tela diz de que dia é a conta');

  // a proteção: só a data
  const proteger = `POST ${TELA}/protecao/${PESSOA.carla}`;
  let d = await dialogo(page, main, 'Anotar uma proteção', 'Anotar uma proteção', '#protecao-dia');
  ok((await chega(d, R['saída'].carla.protecao.dialogo.textos)).ok && !(await d.locator('textarea, input:not([type="date"])').count()), 'proteção: só a data, sem lugar para o motivo');
  await d.locator('#protecao-dia').fill('2027-06-17');
  await botao(d, 'Anotar').click();
  ok(await levou(S, proteger, { ate: '2027-06-17', versao: R['saída'].carla.protecao.versao }), `proteção: a data e a versão — ${texto(ultimo(S, proteger))}`);
  ok((await avisou(page, 'Proteção anotada até 17/06/2027.')) && (await sumiu(conta)) && (await chega(main, ['Tem proteção até 17/06/2027'])).ok, 'proteção: a conta de antes sai da tela, e a data aparece');
  await semAvisos(page);
  await page.locator('#saida-dia').fill('2026-12-30');
  await botao(main, 'Ver a conta').click();
  ok((await chega(conta, ['Tem proteção até quinta, 17/06/2027'])).ok, 'proteção: a conta nova diz que há proteção');
  d = await dialogo(page, main, 'Mudar a proteção', 'Anotar uma proteção', '#protecao-dia');
  await botao(d, 'Tirar a data').click();
  ok((await levou(S, proteger, { ate: null, versao: R['proteção anotada'].protecao.versao })) && (await avisou(page, 'A data da proteção saiu.')), `proteção: tirar manda a data vazia — ${texto(ultimo(S, proteger))}`);
  await semAvisos(page);

  // pedir a conta certa
  await page.locator('#saida-quem').selectOption(PESSOA.bruno);
  await aparece(page.locator('#saida-dia'));
  await page.locator('#saida-dia').fill('2026-12-30');
  await botao(main, 'Ver a conta').click();
  const r = R.recados['custo bruno 2026-12-30'];
  d = await dialogo(page, main, 'Pedir a conta certa à contabilidade', r.titulo, '#recado-pin');
  ok((await d.locator('#recado-texto').inputValue()) === r.texto, 'conta certa: o pedido pronto, com a pessoa e o dia');
  await page.keyboard.press('Escape');
  await sumiu(d);

  // sem os dados, não há conta
  await page.locator('#saida-quem').selectOption(PESSOA.joao);
  await aparece(page.locator('#saida-dia'));
  await page.locator('#saida-dia').fill('2026-12-30');
  await botao(main, 'Ver a conta').click();
  const sem = R['saída']['joao 2026-12-30'].semConta;
  ok((await chega(main, [sem.titulo, sem.texto])).ok, 'sem os dados: diz o que falta, em vez de uma conta');
  await botao(main, 'Completar os dados').click();
  ok(await (await aGaveta(page, PRAZO('falta_joao').titulo)).isVisible(), 'sem os dados: "Completar os dados" abre a gaveta da pessoa');
  await fim('antes de desligar', a);
}

// ── os ajustes ───────────────────────────────────────────────────────────────────────────
const AJUSTE = (id) => `#prazos-ajustes-${id}`;
async function osAjustes({ abrir, fim, ok }) {
  const a = await abrir(1280);
  const { page, S } = a;
  const main = page.locator('main');
  const chaveDo = (nome) => main.getByRole('switch', { name: inteiro(nome) });
  await page.locator('#prazos-abrir-ajustes').click();
  ok((await focoEm(page, 'prazos-ajustes-titulo')) && page.url().endsWith('?parte=ajustes'), 'ajustes: abrem com o cursor no título, e o endereço guarda a parte');
  let t = await chega(main, ['Os avisos', 'Férias', 'Quem vê o quê', 'A contabilidade', 'Rita Moraes, Contábil Horizonte', 'Nunca é perguntado nem guardado', 'Sempre com o PIN', 'Sempre na lista']);
  ok(t.ok, `ajustes: os quatro grupos, com o que não se desliga — faltou ${t.faltam.join(' | ')}`);
  await page.locator(AJUSTE('primeiroAvisoDeFerias')).selectOption('120');
  await chaveDo('Lembrar do reajuste').click();
  ok((await chega(main, ['2 alterações ainda não salvas'])).ok && !S.envios.length, 'ajustes: conta o que mudou, sem gravar');
  await botao(main, 'Voltar aos prazos').click();
  let d = alerta(page, 'Sair sem salvar?');
  ok((await chega(d, ['2 ajustes ainda não foram salvos. Se sair agora, a mudança se perde.'])).ok, 'ajustes: sair com pendência pergunta antes');
  await botao(d, 'Continuar editando').click();
  await sumiu(d);
  await botao(main, 'Salvar alterações').click();
  ok(await levou(S, `POST ${TELA}/ajustes`, { versao: R.ajustes.versao, primeiroAvisoDeFerias: 120, lembrarDoReajuste: false }), `ajustes: vai só o que mudou — ${texto(ultimo(S, `POST ${TELA}/ajustes`))}`);
  ok((await avisou(page, 'Ajustes salvos.')) && (await sumiu(main.getByText('alterações ainda não salvas'))), 'ajustes: "Ajustes salvos."');
  await semAvisos(page);
  // outra pessoa mudou no meio
  S.ajustes.versao = 'outra-versao-qualquer-00';
  await page.locator(AJUSTE('feriasJuntas')).selectOption('2');
  await botao(main, 'Salvar alterações').click();
  ok((await chega(main, [R['recusa · ajustes mudaram'].corpo.message])).ok && (await page.locator(AJUSTE('feriasJuntas')).inputValue()) === '2', 'ajustes: o que mudou no meio é recusado, e a escolha da pessoa fica para salvar de novo');
  await botao(main, 'Voltar aos prazos').click();
  d = alerta(page, 'Sair sem salvar?');
  const antes = leituras(S).length;
  await botao(d, 'Sair sem salvar').click();
  ok((await focoEm(page, 'prazos-abrir-ajustes')) && new URL(page.url()).search === '', 'ajustes: volta com o cursor no botão que abriu');
  ok(await ate(() => leituras(S).length > antes), 'ajustes: e a lista é lida de novo, porque o ajuste muda os prazos');
  await fim('ajustes', a);

  const b = await abrir(1280, { S: servidor({ contador: 'sem contador', falhas: [{ rota: `GET ${TELA}/ajustes`, status: 500 }] }), caminho: `${TELA}?parte=ajustes`, espera: 'main' });
  ok((await chega(b.page.locator('main'), ['Não consegui ler os ajustes agora.'])).ok, 'ajustes: os que não vieram dizem isso');
  await botao(b.page.locator('main'), 'Tentar de novo').click();
  ok((await chega(b.page.locator('main'), ['Ninguém no cadastro ainda'])).ok, 'ajustes: sem contador no cadastro, diz que falta');
  await fim('ajustes sem contador', b);

  const c = await abrir(1280, { S: doGerente(), token: GERENTE, caminho: `${TELA}?parte=ajustes`, espera: 'main' });
  ok((await chega(c.page.locator('main'), ['Estes ajustes são do presidente'])).ok && !c.S.doPresidente.length, 'ajustes: o gerente não os abre nem os pede');
  await fim('ajustes do gerente', c);
}

// ── o sindicato ──────────────────────────────────────────────────────────────────────────
const NITEROI = R['convenção · guardada'].id;
const convencaoDe = (nome) => R[`convenção · ${nome}`].sindicato.convencoes.find((c) => c.id === R[`convenção · ${nome}`].id);
const oItem = (onde, chave) => onde.locator(`#item-${chave}`);
async function escreverNiteroi(page, g) {
  await campo(g, 'Nome da convenção').fill('Convenção de Niterói');
  await marca(g, 'Loja Norte').check();
  const vig = oItem(g, 'vig');
  await campo(vig, 'Começo').fill('2026-05-01');
  await campo(vig, 'Fim').fill('2027-04-30');
  await campo(vig, 'Data-base, dia').fill('1');
  await campo(vig, 'Data-base, mês').fill('5');
  await campo(vig, 'Cláusula').fill('1ª');
  await campo(vig, 'Página').fill('1');
  await campo(g, 'Pôr outro item da convenção').selectOption('multa');
  await botao(g, 'Pôr o campo').click();
  const multa = oItem(g, 'multa');
  await aparece(multa);
  await campo(multa, 'Valor').fill('500,00');
  await campo(multa, 'Por').selectOption('trabalhador');
  await campo(multa, 'Cláusula').fill('40ª');
}
const DE_NITEROI = {
  nome: 'Convenção de Niterói', papelId: null, lojas: [NORTE],
  itens: [
    { chave: 'vig', partes: { inicio: '2026-05-01', fim: '2027-04-30', dataBaseDia: '1', dataBaseMes: '5' }, clausula: '1ª', pagina: '1' },
    { chave: 'multa', partes: { valor: '500,00', por: 'trabalhador' }, clausula: '40ª', pagina: null },
  ],
};
/** Marca "Está certo" em cada item e confirma. */
async function conferirTudo(g, ok, r) {
  const marcas = g.getByRole('checkbox', { name: /^Está certo/ });
  const total = await marcas.count();
  ok((await chega(g, [`Faltam ${total} de ${total}`])).ok && (await botao(g, 'Conferi tudo').isDisabled()), `${r}: conta o que falta marcar, e sem tudo marcado não confere`);
  for (let i = 0; i < total; i++) await marcas.nth(i).check();
  ok((await chega(g, ['Tudo marcado'])).ok, `${r}: "Tudo marcado"`);
  await botao(g, 'Conferi tudo').click();
}

async function oSindicato({ abrir, fim, ok }) {
  const a = await abrir(1280, { caminho: `${TELA}?parte=sindicato`, espera: SINDICATO });
  const { page, S } = a;
  const main = page.locator('main');
  const rio = R.sindicato.convencoes[0];
  let t = await chega(main, [
    rio.nome, rio.lojas.texto, ...rio.faixas.flatMap((f) => [f.titulo, f.texto]), ...rio.ficha.flatMap((i) => [i.nome, i.valor, i.onde]), ...rio.mais.flatMap((i) => [i.nome, i.valor, i.onde]), ...rio.datas.flatMap((d) => [d.nome, dia(d.dia), d.quando]),
    ...rio.pisos.flatMap((p) => [p.funcao, p.lojas, p.piso ?? 'Sem o piso', p.quem, p.situacao.texto]), 'O Regem não muda salário.',
  ].filter(Boolean));
  ok(t.ok, `sindicato: a ficha, as datas, o que mais ela manda e o salário contra o piso — faltou ${t.faltam.join(' | ')}`);
  ok(!S.pedidos.some((p) => /^GET \/prazos-pessoas(\?|$)/.test(p)), 'sindicato: pelo endereço dele, a lista dos prazos nem é lida');

  // guardar à mão: sem o leitor e sem papel, abre direto no formulário
  const guardar = `POST ${TELA}/sindicato`;
  let g = await dialogo(page, main, 'Guardar outra convenção', 'Guardar a convenção');
  await botao(g, 'Guardar').click();
  ok((await chega(g, ['Dê um nome à convenção. Exemplo: Convenção do Rio.'])).ok, 'guardar: sem o nome, pede o nome');
  await campo(g, 'Nome da convenção').fill('Convenção de Niterói');
  await botao(g, 'Guardar').click();
  ok((await chega(g, ['Marque ao menos uma loja que segue esta convenção.'])).ok && !S.envios.length, 'guardar: sem a loja, pede a loja');
  ok((await chega(g, ['Hoje segue Convenção do Rio. Marcada aqui, passa para esta.'])).ok, 'guardar: diz qual convenção a loja segue hoje');
  await escreverNiteroi(page, g);
  await page.keyboard.press('Escape');
  let d = alerta(page, 'Sair sem guardar?');
  ok((await aparece(d)) && (await g.isVisible()), 'guardar: sair com algo escrito pergunta antes');
  await botao(d, 'Continuar preenchendo').click();
  await sumiu(d);
  S.itemErrado = true;
  await botao(g, 'Guardar').click();
  ok((await chega(oItem(g, 'multa'), ['Multa por descumprir: confira "Valor".'])).ok, 'guardar: o item recusado diz qual e o que conferir, no lugar dele');
  ok(await ate(() => page.evaluate(() => !!document.activeElement?.closest('#item-multa'))), 'guardar: e o cursor vai para ele');
  await botao(g, 'Guardar').click();
  ok(await levou(S, guardar, DE_NITEROI), `guardar: o nome, a loja e os itens como a pessoa escreveu — ${umaLinha(JSON.stringify(ultimo(S, guardar)), 600)}`);
  ok((await avisou(page, 'Convenção guardada. Falta conferir campo a campo.')) && (await focoEm(page, `convencao-conferir-${NITEROI}`)), 'guardar: e o cursor vai para "Conferir campo a campo"');
  ok((await chega(main, ['Até você conferir, nada dela vale para as contas nem para os avisos.'])).ok, 'guardar: sem conferir, nada vale');
  await semAvisos(page);

  // conferir, confirmar
  g = await dialogo(page, main, 'Conferir campo a campo', 'Conferir campo a campo');
  t = await chega(g, convencaoDe('guardada').paraConferir.flatMap((i) => [i.nome, i.valor, i.onde ?? 'Sem a cláusula anotada']));
  ok(t.ok, `conferir: cada item com o valor e a cláusula — faltou ${t.faltam.join(' | ')}`);
  await conferirTudo(g, ok, 'conferir');
  ok(await levou(S, `${guardar}/${NITEROI}/conferir`, { versao: convencaoDe('guardada').versao, conferidos: ['vig', 'multa'] }), `conferir: o que foi marcado — ${texto(ultimo(S, `${guardar}/${NITEROI}/conferir`))}`);
  ok((await avisou(page, 'Convenção conferida.')) && (await focoEm(page, `convencao-${NITEROI}`)), 'conferir: "Convenção conferida.", com o cursor nela');
  await semAvisos(page);
  const dela = main.locator(`section[aria-labelledby="convencao-${NITEROI}"]`);
  d = await dialogo(page, dela, 'A contabilidade confirmou', 'A contabilidade confirmou?');
  await botao(d, 'Sim, confirmou').click();
  ok((await levou(S, `${guardar}/${NITEROI}/confirmada`, { versao: convencaoDe('conferida').versao })) && (await avisou(page, 'Confirmação anotada.')), 'confirmar: anota que a contabilidade disse');
  ok(!(await botao(dela, 'Confirmar com a contabilidade').count()), 'confirmar: e não oferece perguntar de novo');
  await semAvisos(page);

  // mudar: a conferência cai
  g = await dialogo(page, main, 'Mudar: Convenção de Niterói', 'Mudar a convenção');
  await campo(g, 'Nome da convenção').fill('Convenção de Niterói e região');
  await campo(oItem(g, 'multa'), 'Valor').fill('550,00');
  await botao(g, 'Guardar').click();
  const [vig, multa] = DE_NITEROI.itens;
  ok(
    await levou(S, `${guardar}/${NITEROI}`, { ...DE_NITEROI, nome: 'Convenção de Niterói e região', itens: [vig, { ...multa, partes: { ...multa.partes, valor: '550,00' } }], versao: convencaoDe('confirmada').versao }),
    `mudar: a convenção inteira, com a versão — ${umaLinha(JSON.stringify(ultimo(S, `${guardar}/${NITEROI}`)), 600)}`,
  );
  ok((await avisou(page, 'Convenção mudada.')) && (await chega(main, ['Mudou depois da conferência'])).ok, 'mudar: e a conferência recomeça');
  await semAvisos(page);

  // apagar
  d = await dialogo(page, main, 'Apagar: Convenção de Niterói e região', 'Apagar esta convenção daqui?');
  ok((await chega(d, ['O papel continua em Vencimentos, e o piso anotado continua em Contratação.'])).ok, 'apagar: diz o que sai e o que fica');
  await botao(d, 'Apagar').click();
  ok((await levou(S, `${guardar}/${NITEROI}/apagar`, { versao: convencaoDe('mudada').versao })) && (await avisou(page, 'Convenção apagada daqui.')), 'apagar: só com a confirmação');
  ok((await focoEm(page, SINDICATO.slice(1))) && (await chega(main, ['Sem convenção guardada: Loja Norte'])).ok, 'apagar: e a loja que ficou sem convenção aparece');
  await fim('sindicato', a);

  // a convenção que outra pessoa mudou
  const b = await abrir(1280, { caminho: `${TELA}?parte=sindicato`, espera: SINDICATO });
  g = await dialogo(b.page, b.page.locator('main'), 'Mudar: Convenção do Rio', 'Mudar a convenção');
  await campo(g, 'Nome da convenção').fill('Convenção da cidade');
  b.S.sindicato.convencoes[0] = { ...b.S.sindicato.convencoes[0], versao: 'outra', nome: 'Convenção do Rio e região' };
  await botao(g, 'Guardar').click();
  ok((await chega(g, [R['recusa · convenção mudou'].corpo.message])).ok, 'mudou no meio: a convenção é recusada, com o motivo');
  await botao(g, 'Abrir como está agora').click();
  ok(await ate(async () => (await campo(painel(b.page, 'Mudar a convenção'), 'Nome da convenção').inputValue()) === 'Convenção do Rio e região'), 'mudou no meio: e o formulário abre com o que está guardado');
  await fim('a convenção que mudou', b);
}

async function oPapelEOPiso({ abrir, fim, ok }) {
  // pelo papel que o leitor já leu, em Vencimentos
  const guardar = `POST ${TELA}/sindicato`;
  let a = await abrir(1280, { S: servidor({ sindicato: 'sindicato · com papéis' }), caminho: `${TELA}?parte=sindicato`, espera: SINDICATO });
  let { page, S } = a;
  let main = page.locator('main');
  let d = await dialogo(page, main, 'Guardar outra convenção', 'Guardar a convenção');
  let t = await chega(d, [`Usar "${PAPEL_LIDO.nome}"`, 'Já está em Vencimentos, com 3 itens lidos.', `Usar "${PAPEL_SEM_LER.nome}"`, 'Já está em Vencimentos, ainda sem ser lido.', 'Preencher à mão']);
  ok(t.ok && !(await d.getByRole('button', { name: comeca('Ler o PDF agora') }).count()), `do papel: pergunta por onde ela entra, sem o leitor que está desligado — faltou ${t.faltam.join(' | ')}`);
  await d.getByRole('button', { name: comeca(`Usar "${PAPEL_LIDO.nome}"`) }).click();
  let g = painel(page, 'Guardar a convenção');
  await aparece(campo(g, 'Nome da convenção'));
  t = await chega(g, [...PAPEL_LIDO.itens.flatMap((i) => [i.nome, i.valor, i.onde]), 'O que veio do papel se corrige nele, em Vencimentos.']);
  ok(t.ok && (await campo(g, 'Nome da convenção').inputValue()) === PAPEL_LIDO.nome, `do papel: o que o leitor tirou já vem pronto — faltou ${t.faltam.join(' | ')}`);
  await marca(g, 'Loja Norte').check();
  await campo(g, 'Pôr outro item da convenção').selectOption('multa');
  await botao(g, 'Pôr o campo').click();
  const multa = oItem(g, 'multa');
  await campo(multa, 'Valor').fill('450,00');
  await campo(multa, 'Por').selectOption('trabalhador');
  await campo(multa, 'Cláusula').fill('40ª');
  await botao(g, 'Guardar').click();
  ok(
    await levou(S, guardar, { nome: PAPEL_LIDO.nome, papelId: PAPEL_LIDO.id, lojas: [NORTE], itens: [{ chave: 'multa', partes: { valor: '450,00', por: 'trabalhador' }, clausula: '40ª', pagina: null }] }),
    `do papel: vai o papel e só o que foi escrito à mão — ${umaLinha(JSON.stringify(ultimo(S, guardar)), 600)}`,
  );
  await avisou(page, 'Convenção guardada. Falta conferir campo a campo.');
  await semAvisos(page);
  g = await dialogo(page, main, 'Conferir campo a campo', 'Conferir campo a campo');
  const lidos = convencaoDe('do papel').paraConferir.filter((i) => i.origem === 'papel');
  t = await chega(g, [...lidos.map((i) => i.trecho), 'Do papel', 'Preenchido à mão', 'O que veio do papel se corrige nele, em Vencimentos.']);
  ok(t.ok, `do papel: cada item com o trecho do papel — faltou ${t.faltam.join(' | ')}`);
  const aba = a.ctx.waitForEvent('page', { timeout: 8000 }).catch(() => null);
  await botao(g, `Ver no papel: ${lidos[0].nome}`).click();
  ok(!!(await aba) && (await ate(() => S.pedidos.some((p) => p.startsWith(`GET /vencimentos/${PAPEL_LIDO.id}/arquivo`)))), 'do papel: "Ver no papel" abre o arquivo guardado');
  await fim('do papel', a);

  // o piso de cada função, uma loja por vez, pela Contratação
  a = await abrir(1280, { S: servidor({ sindicato: 'sindicato · piso a anotar' }), caminho: `${TELA}?parte=sindicato`, espera: SINDICATO });
  ({ page, S } = a);
  main = page.locator('main');
  const pisos = 'POST /contratacao/pisos';
  const garcom = R['sindicato · piso a anotar'].convencoes[0].pisos.find((p) => p.funcao === 'Garçom');
  d = await dialogo(page, main, `Anotar o piso: ${garcom.funcao}`, `Anotar o piso: ${garcom.funcao}`);
  t = await chega(d, [garcom.proposta.frase, ...garcom.proposta.opcoes.flatMap((o) => [o.texto, o.nota]), 'Se a loja pode usar o piso especial, quem diz é a contabilidade.', 'Nenhum salário muda.']);
  ok(t.ok, `piso: o que a convenção diz, e quem escolhe — faltou ${t.faltam.join(' | ')}`);
  await botao(d, 'Anotar o piso').click();
  ok((await chega(d, ['Escolha qual é o piso.'])).ok && !S.envios.length, 'piso: com dois valores, a pessoa escolhe');
  await d.getByRole('radio').first().check();
  S.falhas.push({ rota: pisos, status: 500 });
  await botao(d, 'Anotar o piso').click();
  ok((await chega(d, ['Não gravou em todas', 'Loja Centro: Não deu para gravar agora.', 'Loja Norte: anotado'])).ok, 'piso: diz em qual loja não gravou');
  await botao(d, 'Tentar de novo').click();
  ok((await avisou(page, 'Piso anotado.')) && (await sumiu(d)), 'piso: a nova tentativa fecha');
  const corpo = { funcaoId: garcom.proposta.funcaoId, valorMes: '1907.62', vigenciaInicio: garcom.proposta.vigenciaInicio, fonte: garcom.proposta.fonte };
  ok(
    isDeepStrictEqual(envios(S, pisos).map((e) => [e.loja, e.corpo]), [[CENTRO, corpo], [NORTE, corpo], [CENTRO, corpo]]),
    `piso: uma gravação por loja, e a segunda tentativa só na que faltou — ${umaLinha(JSON.stringify(envios(S, pisos)), 600)}`,
  );
  await fim('piso', a);

  // sem convenção nenhuma: guardar ou perguntar
  a = await abrir(1280, { S: servidor({ sindicato: 'sindicato · vazio' }), caminho: `${TELA}?parte=sindicato`, espera: SINDICATO });
  ({ page, S } = a);
  main = page.locator('main');
  ok((await chega(main, ['Nenhuma convenção guardada', 'O site do governo barra leitura automática, por isso ele entra pela sua mão.'])).ok, 'vazio: diz de onde baixar a convenção');
  const r = R.recados.convencao;
  d = await dialogo(page, main, 'Perguntar à contabilidade qual é', r.titulo, '#recado-pin');
  await d.locator('#recado-pin').fill(PIN);
  await botao(d, 'Mandar').click();
  ok(await levou(S, `POST ${TELA}/recado`, { assunto: 'convencao', texto: r.texto, versao: r.versao, pin: PIN }), `vazio: a pergunta não leva nome de ninguém — ${texto(ultimo(S, `POST ${TELA}/recado`))}`);
  ok(await aparece(painel(page, 'Recado anotado')), 'vazio: "Recado anotado"');
  await fim('vazio', a);

  // o leitor de documentos ligado, e o que caiu depois
  a = await abrir(1280, { S: servidor({ leitor: true }), caminho: `${TELA}?parte=sindicato`, espera: SINDICATO });
  d = await dialogo(a.page, a.page.locator('main'), 'Guardar outra convenção', 'Guardar a convenção');
  await d.getByRole('button', { name: comeca('Ler o PDF agora') }).click();
  ok((await sumiu(d)) && (await aparece(a.page.getByRole('dialog'))), 'leitor: "Ler o PDF agora" abre o leitor de documentos');
  await a.page.keyboard.press('Escape');
  ok((await aparece(painel(a.page, 'Guardar a convenção'))) && !a.S.envios.length, 'leitor: fechar sem guardar volta à pergunta');
  a.S.leitorCaiu = true;
  await painel(a.page, 'Guardar a convenção').getByRole('button', { name: comeca('Ler o PDF agora') }).click();
  ok((await chega(painel(a.page, 'Guardar a convenção'), ['O leitor de documentos está desligado agora. Preencha à mão, ou guarde o PDF em Vencimentos.'])).ok, 'leitor: o que caiu no meio diz o que fazer');
  await fim('leitor', a);

  // a convenção que não veio
  a = await abrir(1280, { S: servidor({ falhas: [{ rota: `GET ${TELA}/sindicato`, status: 500 }] }), caminho: `${TELA}?parte=sindicato`, espera: 'main' });
  ok((await chega(a.page.locator('main'), ['Não consegui ler a convenção agora.'])).ok, 'sindicato: a que não veio diz isso');
  await botao(a.page.locator('main'), 'Tentar de novo').click();
  ok(await aparece(a.page.locator(SINDICATO)), 'sindicato: e a nova tentativa abre');
  await fim('sindicato que falhou', a);
}

// ── o gerente ────────────────────────────────────────────────────────────────────────────
async function oGerente({ abrir, fim, ok }) {
  const a = await abrir(1280, { S: doGerente(), token: GERENTE });
  const { page, S } = a;
  const main = page.locator('main');
  const semReais = async (onde) => {
    const achado = (await page.evaluate(() => document.body.innerText)).match(/.{0,30}R\$.{0,30}/);
    ok(!achado, `gerente, ${onde}: nenhum valor em reais${achado ? ` — "${umaLinha(achado[0])}"` : ''}`);
  };
  const lista = R['lista · gerente'];
  ok((await chega(resumo(page), [`${lista.linhas.length} prazos`])).ok, 'gerente: só os prazos da loja dele');
  const nomes = await main.getByRole('button', { name: /^(Abrir|Completar): / }).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  ok(isDeepStrictEqual(nomes, lista.linhas.map(toqueDa)) && !nomes.some((n) => /piso|Fábio|Davi|Gustavo/.test(n)), `gerente: sem o piso e sem a outra loja — ${nomes.join(' | ')}`);
  ok((await chega(main, ['Salário, piso e custo de desligar são só do presidente. Aqui aparecem as datas da sua loja.'])).ok, 'gerente: a tela diz o que ele não vê');
  ok(!(await botao(main, 'Antes de desligar').count()) && !(await page.locator('#prazos-abrir-ajustes').count()) && !(await page.locator('#prazos-loja').count()), 'gerente: sem "Antes de desligar", sem ajustes e sem o filtro de loja');
  await semReais('lista');
  for (const [apelido, p] of Object.entries(R['gavetas · gerente'])) {
    const g = await abrirPrazo(page, apelido, p);
    const botoes = await botoesDo(g, p);
    ok(isDeepStrictEqual(botoes, p.acoes.map((x) => x.rotulo)), `gerente, gaveta ${apelido}: só os botões dele — ${botoes.join(' | ')}`);
    await semReais(`gaveta ${apelido}`);
    await page.keyboard.press('Escape');
    await sumiu(g);
  }
  // as férias, sem quanto custa
  await botao(await abrirPrazo(page, 'ferias_bruno', R['gavetas · gerente'].ferias_bruno), 'Escolher a data').click();
  await botao(grupo(page, 'Dias em que as férias podem começar'), 'quarta, 27/01').click();
  const boa = R['férias · gerente']['bruno 2027-01-27'];
  ok((await chega(quadro(page, 'Como fica'), [boa.resultado.titulo, ...boa.datas.map((d) => d.nome)])).ok, 'gerente, férias: as datas, para combinar');
  await semReais('férias');
  await botao(main, 'Voltar aos prazos').click();
  await telaDeDentro(page, 'Dados das pessoas');
  await ficha(page, 'Todos').click();
  await chega(main, ['Ana Souza']);
  ok(!(await main.locator('[id$="-salario"]').count()), 'gerente, dados: o campo do salário nem existe');
  await semReais('dados');
  await botao(main, 'Voltar aos prazos').click();
  await dialogo(page, main, 'Anotar a licença do pai', 'Anotar a licença do pai', '#pai-quem');
  const opcoes = (await page.locator('#pai-quem option').allTextContents()).map(limpo);
  ok(opcoes.length > 1 && !opcoes.some((o) => /Loja Norte/.test(o)), `gerente, licença: só quem é da loja dele — ${opcoes.join(' | ')}`);
  await page.keyboard.press('Escape');
  // o sindicato: o que ela manda na rotina, sem valor
  await botao(grupo(page, 'Partes de Prazos e sindicato'), 'Sindicato').click();
  await aparece(page.locator(SINDICATO));
  const c = R['sindicato · gerente'].convencoes[0];
  const t = await chega(main, [c.nome, ...c.ficha.map((i) => i.valor), ...c.mais.map((i) => i.valor)]);
  ok(t.ok && !(await main.getByText('Salário contra o piso').count()) && !(await main.getByRole('button', { name: /^(Mudar|Apagar|Guardar|Confirmar|Conferir)/ }).count()), `gerente, sindicato: lê o que ela manda e não mexe — faltou ${t.faltam.join(' | ')}`);
  await semReais('sindicato');
  ok(!S.doPresidente.length && !S.envios.length, `gerente: nenhum pedido do que é do presidente — ${[...S.doPresidente, ...S.envios.map((e) => e.rota)].join(' | ')}`);
  await fim('gerente', a);

  const b = await abrir(1280, { S: doGerente({ sindicato: 'sindicato · vazio do gerente' }), token: GERENTE, caminho: `${TELA}?parte=sindicato`, espera: SINDICATO });
  ok((await chega(b.page.locator('main'), ['Nenhuma convenção guardada', 'Quem guarda a convenção é o presidente.'])).ok && !(await botao(b.page.locator('main'), 'Guardar a convenção').count()), 'gerente, sindicato vazio: diz com quem é');
  await fim('gerente, sindicato vazio', b);
  const c2 = await abrir(1280, { S: doGerente({ ligada: false }), token: GERENTE, espera: 'main' });
  ok((await chega(c2.page.locator('main'), ['Esta tela não está aberta para você', 'Fale com o presidente da empresa se você precisa ver os prazos da sua loja.'])).ok, 'gerente sem a tela: diz com quem falar');
  await fim('gerente sem a tela', c2);
}

// ── o menu, com e sem a frente ligada (ERR-213) ──────────────────────────────────────────
async function oMenu({ abrir, fim, ok }) {
  for (const [nome, S, token, deveVer] of [
    ['presidente, ligada', servidor(), PRESIDENTE, true],
    ['presidente, desligada', servidor({ ligada: false }), PRESIDENTE, false],
    ['gerente, ligada', doGerente(), GERENTE, true],
    ['gerente, com a tela fechada para ele', doGerente({ noMenu: false }), GERENTE, false],
    ['supervisão', servidor({ nivel: 'supervisao' }), SUPERVISAO, false],
  ]) {
    const a = await abrir(1280, { S, token, caminho: '/pessoas', espera: 'main' });
    const { page } = a;
    await ate(() => S.pedidos.some((p) => p.startsWith('GET /modulos/meus')));
    const doGrupo = page.locator('aside button').filter({ hasText: 'Pessoas' }).first();
    if ((await doGrupo.count()) && (await doGrupo.getAttribute('aria-expanded')) === 'false') await doGrupo.click();
    await aparece(page.locator('aside a[href="/pessoas"] >> visible=true'));
    const item = page.locator('aside a[href="/prazos-pessoas"] >> visible=true');
    if (deveVer) await aparece(item);
    else await page.waitForTimeout(500);
    const n = await item.count();
    ok(deveVer ? n === 1 : n === 0, `menu, ${nome}: ${deveVer ? 'mostra' : 'não mostra'} "Prazos e sindicato" (${n})`);
    ok(!S.pedidos.some((p) => p.includes(TELA)), `menu, ${nome}: a tela de Pessoas não pede nada dos prazos — ${S.pedidos.filter((p) => p.includes(TELA)).join(' | ')}`);
    await fim(`menu, ${nome}`, a);
  }
}

// ── as duas datas do Espelho de ponto, na tela de Pessoas ────────────────────────────────
async function oEspelho({ abrir, fim, ok, larguras }) {
  const { conferir } = conferencias(ok);
  for (const w of larguras) {
    const a = await abrir(w, { caminho: '/pessoas', espera: '#ini' });
    const [de, ateDia] = [a.page.locator('#ini'), a.page.locator('#fim')];
    ok(await ate(async () => (await de.inputValue()) && (await ateDia.inputValue())), `${w}px Espelho de ponto: as duas datas vêm preenchidas`);
    await conferir(a.page, `${w}px Espelho de ponto`, ateDia, 'main');
    const [x, y] = [await de.boundingBox(), await ateDia.boundingBox()];
    if (w === 320) ok(y.y >= x.y + x.height, `${w}px Espelho de ponto: sem lugar para as duas, a segunda desce (${Math.round(x.y)} e ${Math.round(y.y)})`);
    await fim(`${w}px Espelho de ponto`, a);
  }
}

// ── o layout, nas 16 larguras ────────────────────────────────────────────────────────────
async function oLayout({ abrir, fim, ok, foto, larguras }) {
  const { conferir, esc } = conferencias(ok);
  const guardar = async (page, w, nome) => nome && FOTOS.includes(w) && page.screenshot({ path: foto(`${nome}-${w}.png`) }).catch(() => {});
  /** Mede a tela, com a peça que prova que ela é a que se quer. */
  const aTela = async (page, w, nome, peca, comFoto = true) => {
    await conferir(page, `${w}px ${nome}`, peca, 'main');
    if (comFoto) await guardar(page, w, nome.replace(/[^\p{L}\d]+/gu, '-'));
  };
  /** Abre o diálogo por um botão, mede e fecha com Esc: a peça de baixo continua. */
  const medirDialogo = async (page, w, onde, deBaixo, toque, titulo, espera, { arrumar, nome } = {}) => {
    const d = await dialogo(page, onde, toque, titulo, espera);
    await arrumar?.(d);
    await conferir(page, `${w}px "${titulo}"`, d);
    await guardar(page, w, nome);
    await esc(page, d, deBaixo, `${w}px "${titulo}"`);
  };

  const naLargura = async (w) => {
    const inteira = [320, 375, 768, 1280].includes(w);

    // a lista, e as gavetas (todas em quatro larguras; nas outras, as mais cheias)
    let a = await abrir(w);
    let { page } = a;
    let main = page.locator('main');
    await chega(resumo(page), ['15 prazos']);
    await aTela(page, w, 'lista', page.locator(TITULO));
    for (const apelido of inteira ? Object.keys(R.gavetas) : ['rescisao_igor', 'exper_gustavo', 'falta_joao', 'base_rio']) {
      const g = await abrirPrazo(page, apelido);
      if (apelido.startsWith('falta_')) await aparece(g.locator('#prazo-dados'));
      await conferir(page, `${w}px gaveta ${apelido}`, g);
      if (apelido === 'rescisao_igor') {
        await guardar(page, w, 'gaveta-rescisao');
        const comArquivo = (d) => d.locator('#prazo-comprovante').setInputFiles({ name: 'comprovante-do-pagamento-da-rescisao-de-dezembro.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n') });
        await medirDialogo(page, w, g, g, 'Já paguei', 'Já pagou a rescisão de Igor?', undefined, { arrumar: comArquivo });
        await medirDialogo(page, w, g, g, 'Cobrar a contabilidade', 'Cobrar a contabilidade?', '#recado-pin', { nome: 'recado' });
      }
      if (apelido === 'exper_gustavo') await medirDialogo(page, w, g, g, 'Encerrar no dia', 'Encerrar no dia 11/01/2027?', '#prazo-pin', { nome: 'dialogo-com-pin' });
      await page.keyboard.press('Escape');
      await sumiu(g);
    }
    await medirDialogo(page, w, main, page.locator(TITULO), 'Anotar a licença do pai', 'Anotar a licença do pai', '#pai-quem', {
      arrumar: async (g) => {
        await g.locator('#pai-quem').selectOption(PESSOA.otavio);
        await chega(g, ['Já está anotado']);
      },
    });

    // as férias
    await botao(await abrirPrazo(page, 'ferias_bruno'), 'Escolher a data').click();
    await botao(grupo(page, 'Dias em que as férias podem começar'), 'quarta, 27/01').click();
    await ate(async () => (await botao(main, 'Combinei com Bruno').count()) && (await botao(main, 'Combinei com Bruno').isEnabled()));
    await aTela(page, w, 'férias', quadro(page, 'Como fica'));
    await medirDialogo(page, w, main, quadro(page, 'Como fica'), 'Combinei com Bruno', 'Já combinou com Bruno?');
    await botao(main, 'Voltar aos prazos').click();

    // os dados e a planilha
    await telaDeDentro(page, 'Dados das pessoas');
    await ficha(page, 'Todos').click();
    await chega(main, ['Ana Souza']);
    await dado(main, PESSOA.helena, 'admissao').fill('2026-02-05');
    await aTela(page, w, 'dados', botao(main, 'Gravar os que preenchi'));
    await medirDialogo(page, w, main, botao(main, 'Gravar os que preenchi'), 'Trazer a planilha da contabilidade', 'Trazer a planilha da contabilidade', '#planilha-arquivo', {
      arrumar: async (g) => {
        await g.locator('#planilha-arquivo').setInputFiles({ name: 'equipe-de-dezembro-da-contabilidade.csv', mimeType: 'text/csv', buffer: Buffer.from('a;b\n') });
        await aparece(g.locator('[data-previa]'));
      },
      nome: 'planilha',
    });
    await botao(main, 'Voltar aos prazos').click();
    let d = alerta(page, 'Sair sem gravar?');
    await conferir(page, `${w}px "Sair sem gravar?"`, d);
    await botao(d, 'Sair sem gravar').click();

    // antes de desligar, com a conta e a proteção
    await telaDeDentro(page, 'Antes de desligar');
    await page.locator('#saida-quem').selectOption(PESSOA.carla);
    await aparece(page.locator('#saida-dia'));
    await page.locator('#saida-dia').fill('2026-12-30');
    await botao(main, 'Ver a conta').click();
    await aparece(page.locator('[data-conta]'));
    await aTela(page, w, 'antes-de-desligar', page.locator('[data-conta]'));
    await medirDialogo(page, w, main, page.locator('[data-conta]'), 'Anotar uma proteção', 'Anotar uma proteção', '#protecao-dia', { arrumar: (x) => x.locator('#protecao-dia').fill('2027-06-17') });
    await botao(main, 'Voltar aos prazos').click();
    await aparece(page.locator(TITULO));

    // os ajustes, com a barra
    await page.locator('#prazos-abrir-ajustes').click();
    await page.locator(AJUSTE('primeiroAvisoDeFerias')).selectOption('120');
    await chega(main, ['1 alteração ainda não salva']);
    await aTela(page, w, 'ajustes', page.locator('#prazos-ajustes-titulo'));
    await botao(main, 'Voltar aos prazos').click();
    d = alerta(page, 'Sair sem salvar?');
    await conferir(page, `${w}px "Sair sem salvar?"`, d);
    await botao(d, 'Sair sem salvar').click();
    ok(!a.S.envios.filter((e) => !e.rota.endsWith('/planilha/previa')).length, `${w}px: abrir e fechar as peças não grava nada — ${a.S.envios.map((e) => e.rota).join(' | ')}`);

    // o sindicato: a ficha, o formulário, a conferência
    await botao(grupo(page, 'Partes de Prazos e sindicato'), 'Sindicato').click();
    await aparece(page.locator(SINDICATO));
    await aTela(page, w, 'sindicato', page.locator(SINDICATO));
    const g = await dialogo(page, main, 'Guardar outra convenção', 'Guardar a convenção');
    await escreverNiteroi(page, g);
    await conferir(page, `${w}px "Guardar a convenção"`, g);
    await guardar(page, w, 'formulario-da-convencao');
    await page.keyboard.press('Escape');
    d = alerta(page, 'Sair sem guardar?');
    await conferir(page, `${w}px "Sair sem guardar?"`, d);
    await botao(d, 'Continuar preenchendo').click();
    await sumiu(d);
    await botao(g, 'Guardar').click();
    await avisou(page, 'Convenção guardada. Falta conferir campo a campo.');
    await semAvisos(page);
    await medirDialogo(page, w, main, page.locator(SINDICATO), 'Conferir campo a campo', 'Conferir campo a campo');
    await medirDialogo(page, w, main, page.locator(SINDICATO), 'Apagar: Convenção de Niterói', 'Apagar esta convenção daqui?');
    await medirDialogo(page, w, main, page.locator(SINDICATO), 'A contabilidade confirmou', 'A contabilidade confirmou?');
    await fim(`${w}px`, a);

    // por onde a convenção entra, o papel lido e o piso
    a = await abrir(w, { S: servidor({ sindicato: 'sindicato · com papéis', leitor: true }), caminho: `${TELA}?parte=sindicato`, espera: SINDICATO });
    ({ page } = a);
    main = page.locator('main');
    await medirDialogo(page, w, main, page.locator(SINDICATO), 'Guardar outra convenção', 'Guardar a convenção');
    d = await dialogo(page, main, 'Guardar outra convenção', 'Guardar a convenção');
    await d.getByRole('button', { name: comeca(`Usar "${PAPEL_LIDO.nome}"`) }).click();
    const doPapel = painel(page, 'Guardar a convenção');
    await aparece(campo(doPapel, 'Nome da convenção'));
    await conferir(page, `${w}px "Guardar a convenção", do papel`, doPapel);
    await fim(`${w}px do papel`, a);
    a = await abrir(w, { S: servidor({ sindicato: 'sindicato · piso a anotar' }), caminho: `${TELA}?parte=sindicato`, espera: SINDICATO });
    await aTela(a.page, w, 'sindicato, piso a anotar', a.page.locator(SINDICATO), false);
    await medirDialogo(a.page, w, a.page.locator('main'), a.page.locator(SINDICATO), 'Anotar o piso: Garçom', 'Anotar o piso: Garçom');
    await fim(`${w}px piso`, a);

    // o gerente
    a = await abrir(w, { S: doGerente(), token: GERENTE });
    await chega(resumo(a.page), ['9 prazos']);
    await aTela(a.page, w, 'gerente', a.page.locator(TITULO));
    await fim(`${w}px gerente`, a);

    // os estados
    for (const [nome, campos, caminho, trecho] of [
      ['primeira vez', { lista: 'lista · primeira vez', dados: 'dados · primeira vez' }, TELA, 'Faltam três dados de cada pessoa'],
      ['nada pedindo', { lista: 'lista · nada pedindo' }, TELA, 'Nenhum prazo pede você agora'],
      ['com erro', { falhas: [{ rota: `GET ${TELA}`, status: 500, sempre: true }] }, TELA, 'Não consegui ler os prazos. Nada mudou.'],
      ['sem convenção', { sindicato: 'sindicato · vazio' }, `${TELA}?parte=sindicato`, 'Nenhuma convenção guardada'],
      ['desligada', { ligada: false }, TELA, 'Esta tela não está aberta para você'],
    ]) {
      if (!inteira && nome !== 'primeira vez') continue;
      const v = await abrir(w, { S: servidor(campos), caminho, espera: 'main' });
      await aTela(v.page, w, nome, v.page.getByText(trecho).first(), nome === 'primeira vez');
      await fim(`${w}px ${nome}`, v);
    }
  };
  for (const w of larguras) await naLargura(w).catch((e) => ok(false, `${w}px: a largura parou — ${umaLinha(e?.message ?? e, 420)}`));

  // trocar de largura com o diálogo aberto não o fecha (ERR-347)
  const a = await abrir(1440);
  const { page } = a;
  const g = await abrirPrazo(page, 'rescisao_igor');
  const d = await dialogo(page, g, 'Cobrar a contabilidade', 'Cobrar a contabilidade?', '#recado-pin');
  await d.locator('#recado-texto').fill('Consegue mandar hoje?');
  for (const w of [375, 1440, 320]) {
    await page.setViewportSize({ width: w, height: 900 });
    await ate(() => page.evaluate((x) => window.innerWidth === x, w));
    await page.waitForTimeout(400);
    ok((await d.isVisible()) && (await d.locator('#recado-texto').inputValue()) === 'Consegue mandar hoje?', `de 1440 para ${w}px: o diálogo continua aberto, com o que foi digitado`);
  }
  await fim('trocar de largura', a);
}

// ── a virada da tabela para os cartões, 1 px por vez (ERR-2031) ──────────────────────────
/** Dois quadros depois: a lista está em tabela? E que caixas rolam para o lado, nem que seja 1 px? */
const formaDaLista = (page) =>
  page.evaluate(
    () =>
      new Promise((pronto) => {
        const ver = () =>
          pronto({
            tabela: !!document.querySelector('main table'),
            rolam: [...document.querySelectorAll('main *')]
              .filter((el) => el.scrollWidth > el.clientWidth && ['auto', 'scroll'].includes(getComputedStyle(el).overflowX))
              .map((el) => `${el.tagName.toLowerCase()} ${el.scrollWidth}>${el.clientWidth}`),
          });
        requestAnimationFrame(() => requestAnimationFrame(ver));
      }),
  );
async function aVirada({ abrir, fim, ok }) {
  for (const [nome, caminho, espera] of [['prazos', TELA, TITULO], ['sindicato', `${TELA}?parte=sindicato`, SINDICATO]]) {
    const a = await abrir(1720, { caminho, espera });
    const { page } = a;
    await aparece(page.locator('main table'));
    const rolaram = [];
    const em = async (w) => {
      await page.setViewportSize({ width: w, height: 900 });
      let f = await formaDaLista(page);
      // A barra do instante antes da medida não conta: ela tem de sumir.
      for (let i = 0; i < 20 && f.rolam.length; i++) {
        await page.waitForTimeout(25);
        f = await formaDaLista(page);
      }
      if (f.rolam.length) rolaram.push(`${w}: ${f.rolam[0]}`);
      return f.tabela;
    };
    const viradas = [];
    let antes = await em(1720);
    for (let w = 1712; w >= 320; w -= 8) {
      const agora = await em(w);
      if (agora !== antes) viradas.push(w);
      antes = agora;
    }
    for (const v of viradas) for (let w = v + 10; w >= v - 2; w--) await em(w);
    ok(viradas.length > 0, `virada, ${nome}: a tabela vira cartões (em ${viradas.join(', ') || 'nenhuma largura'})`);
    ok(!rolaram.length, `virada, ${nome}: em volta da mudança, 1 px por vez, nenhuma barra ${rolaram.slice(0, 5).join(' | ')}`);
    await fim(`virada, ${nome}`, a);
  }
}

export default async function roteiroDosPrazos({ nav, base, ok, foto, larguras }) {
  /** Abre a página com a API simulada e o relógio parado no dia do exemplo. `S` guarda o que a tela pediu. */
  async function abrir(w, { S = servidor(), token = PRESIDENTE, caminho = TELA, espera = TITULO } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await comALojaEscolhida(ctx, CENTRO);
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), token);
    // O papel chama a impressão sozinho: aqui só se anota que chamou.
    await ctx.addInitScript(() => {
      window.print = () => {
        window.__imprimiu = true;
      };
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(15_000);
    await page.clock.setFixedTime(AGORA);
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await ligarServidor(page, S);
    await page.goto(base + caminho);
    await page.waitForSelector(espera);
    return { ctx, page, S, erros };
  }
  /** Fecha a página: nenhum erro nela, e nenhuma chamada que o servidor de exemplo não tenha gravado. */
  async function fim(r, { ctx, S, erros }) {
    ok(!erros.length, `${r}: sem erro na página${erros.length ? ` — ${umaLinha(erros[0])}` : ''}`);
    ok(!S.desconhecidos.length, `${r}: nenhuma chamada sem resposta gravada${S.desconhecidos.length ? ` — ${S.desconhecidos.join(' | ')}` : ''}`);
    await ctx.close();
  }
  const pecas = { abrir, fim, ok, foto, larguras };
  const so = (process.env.ROTEIRO_SO ?? '').split(',').filter(Boolean);
  // O bloco que para vira falha dele e não esconde os outros.
  for (const bloco of [aSimulacao, aLista, osEstados, asGavetas, aRescisao, aExperiencia, oQueFecha, asFerias, aLicenca, osDados, antesDeDesligar, osAjustes, oSindicato, oPapelEOPiso, oGerente, oMenu, oEspelho, aVirada, oLayout]) {
    if (so.length && !so.includes(bloco.name)) continue;
    await bloco(pecas).catch((e) => ok(false, `${bloco.name}: o bloco parou — ${umaLinha(e?.message ?? e, 420)}`));
  }
}
