// Roteiro da saúde e segurança do trabalho (mig 632; protótipo `mockups/regem-saude-e-seguranca.html`), contra o app buildado, com o servidor
// simulado de `saude-trabalho-simulada.mjs`: cada resposta é a que a porta devolveu num banco de teste (ERR-1919), e o filtro que a simulação
// refaz é conferido contra o que o serviço gravou.
// - Pessoas › Saúde e segurança: quem precisa do exame antes, "O que pede você", "O que cada função pede", as situações contadas, a busca (uma
//   leitura, não uma por letra) e a loja, tudo no servidor; o endereço de um aviso; carregando, erro, releitura que falha, primeira vez, ninguém;
// - a gaveta de CADA pessoa, com os textos e os botões que o servidor mandou, e cada botão no seu diálogo, com o corpo exato: o exame (só o dia,
//   qual foi e o que o papel diz), a mudança de função, o treino e a foto da lista, o equipamento e o CA, a troca, a foto do recibo, desfazer;
//   o que mudou no meio e a resposta que se perdeu;
// - a mensagem à clínica: o dia trocado (só vale a última leitura), o "enviar" e o número, o número que mudou, sem clínica, por e-mail;
// - "Preencher as datas" numa tela só, o grupo de cada função, o que um grupo pede, a clínica de cada loja e os ajustes;
// - o que só a própria pessoa confirma, em Tarefas e na página do link; o gerente, com a equipe da loja dele e sem um pedido que seja do
//   presidente; o menu com e sem a peça ligada;
// - o layout: nas 16 larguras, o que muda de arranjo (a lista, a gaveta, os campos em duas colunas); em quatro, CADA gaveta e CADA diálogo
//   aberto, também com nomes compridos (V45); trocar de largura não fecha o diálogo (ERR-347); em volta da largura em que a tabela vira
//   cartões, 1 px por vez, nenhuma barra (ERR-2031).
// `ROTEIRO_SO=oExame,aClinica`: só esses blocos (para acertar uma tela).
import { isDeepStrictEqual } from 'node:util';
import { comALojaEscolhida, umaLinha } from './comum.mjs';
import { alerta, ate, avisou, chega, conferencias, focoEm, semAvisos, sumiu } from './medidas.mjs';
import {
  AGORA, CENTRO, CODIGO, DUPLA, EXECUCAO, GERENTE, HOJE, NORTE, OUTRO_DIA, PESSOA, PRESIDENTE, R, SUPERVISAO, filtrar, ligarServidor, servidor,
} from './saude-trabalho-simulada.mjs';

const TELA = '/saude-trabalho';
const AJUSTES = '/config/saude';
const TITULO = '#saude-titulo';
const FOTOS = [375, 1280];

const limpo = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
const escapado = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s');
const inteiro = (t) => new RegExp(`^${escapado(t)}$`);
const comeca = (t) => new RegExp(`^${escapado(t)}`);
const painel = (page, nome) => page.getByRole('dialog', { name: inteiro(nome) });
const quadro = (page, nome) => page.getByRole('region', { name: inteiro(nome) });
const botao = (onde, nome) => onde.getByRole('button', { name: inteiro(nome) });
const elo = (onde, nome) => onde.getByRole('link', { name: comeca(nome) });
const campo = (onde, nome) => onde.getByLabel(nome, { exact: true });
const escolha = (onde, nome) => onde.getByRole('radio', { name: inteiro(nome) });
const ficha = (page, nome) => page.locator('main [role="group"][aria-label="Situação"]').getByRole('button', { name: new RegExp(`^${nome} \\d+$`) });
const aparece = (loc, prazo = 8000) => loc.first().waitFor({ state: 'visible', timeout: prazo }).then(() => true, () => false);
const texto = (x) => umaLinha(JSON.stringify(x), 300);
const semEspera = (loc) => loc.isDisabled({ timeout: 2000 }).catch(() => false);
/** "2027-02-23" escrito como a tela escreve. */
const dia = (iso) => iso.split('-').reverse().join('/');
const minuscula = (t) => t.charAt(0).toLowerCase() + t.slice(1);

/** As leituras da lista (sem a gaveta, as datas e o resto). */
const leituras = (S) => S.pedidos.filter((p) => /^GET \/saude-trabalho(\?|$)/.test(p));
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
const daPessoa = (apelido, acao = '') => `${TELA}/pessoas/${PESSOA[apelido]}${acao && `/${acao}`}`;
/** O id da anotação que uma gravação devolveu ("exame/<id>"). */
const anotacaoDe = (nome) => R[nome].anotacao.split('/')[1];
const DA_REDE = 'A resposta não chegou. Toque de novo: se já tinha gravado, não grava duas vezes.';

const SITUACAO = { antes: 'Exame antes', vence: 'Vence logo', falta: 'Falta algo', ok: 'Em dia' };
const linhaDa = (page, l) => page.locator('main').locator('tr, li').filter({ has: page.getByRole('button', { name: inteiro(`Abrir: ${l.nome}`) }) }).last();
const resumo = (page) => page.locator(`${TITULO} + p`);
/** "3 de 18 pessoas", como o servidor filtraria. */
const contados = (consulta) => `${filtrar(R.lista.linhas, consulta).linhas.length} de ${R.lista.linhas.length} pessoas`;
/** As situações na tela, com a contagem: a que não tem ninguém some. */
const naTela = async (page) => (await page.locator('main [role="group"][aria-label="Situação"] button').allTextContents()).map(limpo).join('|');
const contagemDe = (nome) => {
  const c = R[nome].contagem;
  return [`Todos ${c.todos}`, ...Object.entries(SITUACAO).flatMap(([s, n]) => (c[s] ? [`${n} ${c[s]}`] : []))].join('|');
};
const contou = (page, nome) => ate(async () => (await naTela(page)) === contagemDe(nome));

const aGaveta = async (page, nome) => {
  const g = painel(page, nome);
  await g.locator('#saude-corpo').waitFor();
  return g;
};
/** Abre a gaveta de uma pessoa pela lista. */
async function abrirPessoa(page, apelido, nome = R.gavetas[apelido].nome) {
  await botao(page.locator('main'), `Abrir: ${nome}`).first().click();
  return aGaveta(page, nome);
}
/** O diálogo aberto por um botão. O título é o do botão, quando não se diz outro. */
async function dialogo(page, onde, toque, titulo = toque) {
  await botao(onde, toque).first().click();
  const d = painel(page, titulo);
  await aparece(d);
  return d;
}
const FOTO = { name: 'lista-assinada.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]) };

// ── a simulação filtra como o serviço ────────────────────────────────────────────────────
async function aSimulacao({ ok }) {
  const { contagem, linhas } = R.lista;
  ok(isDeepStrictEqual(filtrar(linhas), { contagem, linhas }), 'simulação: sem filtro, a lista é a gravada');
  for (const [consulta, r] of Object.entries(R['filtros da lista']))
    ok(isDeepStrictEqual(filtrar(linhas, Object.fromEntries(new URLSearchParams(consulta))), { contagem: r.contagem, linhas: r.linhas }), `simulação: "${consulta}" filtra e conta como o serviço`);
}

// ── a lista ──────────────────────────────────────────────────────────────────────────────
const ROTULO = { ver: 'Ver', saida: 'Ver', marcar: 'Marcar', grupos: 'Dizer o grupo' };
const osNomes = (loc) => loc.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? e.textContent.trim()));
async function aLista({ abrir, fim, ok }) {
  const { faixa, pede, cadaFuncao, linhas } = R.lista;
  for (const w of [1280, 375]) {
    const a = await abrir(w);
    const { page, S } = a;
    const r = `${w}px lista`;
    const main = page.locator('main');
    ok((await chega(resumo(page), [`${linhas.length} pessoas`])).ok, `${r}: o título conta as ${linhas.length} pessoas`);
    ok(leituras(S).join('|') === `GET ${TELA}`, `${r}: a 1ª leitura é uma só, sem consulta — ${leituras(S).join(' | ')}`);
    ok(S.pedidos.filter((p) => p === `GET ${TELA}/disponivel`).length === 1, `${r}: pergunta uma vez só se a tela existe aqui`);
    ok((await chega(main, [faixa.titulo, faixa.texto, 'Aqui ficam só datas. O resultado de um exame e o motivo de um afastamento não têm onde ser guardados.'])).ok, `${r}: quem precisa do exame antes está no alto, e embaixo diz que só há datas`);

    const doPede = quadro(page, 'O que pede você');
    const toques = await osNomes(doPede.getByRole('button'));
    ok(isDeepStrictEqual(toques, pede.map((p) => `${ROTULO[p.fazer]}: ${p.titulo}`)), `${r}: o que pede você, na ordem do servidor — ${toques.join(' | ')}`);
    let t = await chega(doPede, pede.map((p) => p.texto));
    ok(t.ok, `${r}: com a frase de cada um — faltou ${t.faltam.join(' | ')}`);
    t = await chega(quadro(page, 'O que cada função pede'), cadaFuncao.flatMap((g) => [g.nome, g.selo, g.equipamento[0], `Prazo: ${minuscula(g.deOnde)}.`, `Funções: ${g.funcoes.join(', ')}.`]));
    ok(t.ok, `${r}: o que cada função pede, com de onde vem o prazo — faltou ${t.faltam.join(' | ')}`);

    const nomes = await osNomes(main.getByRole('button', { name: /^Abrir: / }));
    ok(isDeepStrictEqual(nomes, linhas.map((l) => `Abrir: ${l.nome}`)), `${r}: as ${linhas.length} linhas, na ordem do servidor — ${nomes.join(' | ')}`);
    const faltou = [];
    for (const l of linhas) {
      const v = await chega(linhaDa(page, l), [l.nome, `${l.funcao} · ${l.loja}`, l.exame.vale, l.exame.ultimo, l.treinos, l.equipamento, l.selo.texto, l.frase].filter(Boolean), 2000);
      if (!v.ok) faltou.push(`${l.nome}: ${v.faltam.join(', ')}`);
    }
    ok(!faltou.length, `${r}: cada linha diz quem, até quando vale o exame, os treinos, o equipamento e a situação, como vieram — ${faltou.join(' | ')}`);
    ok(await contou(page, 'lista'), `${r}: as situações contadas, na ordem do protótipo — ${await naTela(page)}`);

    // a situação, a busca e a loja vão ao servidor
    await ficha(page, 'Vence logo').click();
    ok(await ate(() => leituras(S).at(-1) === `GET ${TELA}?situacao=vence`), `${r}: a situação vai ao servidor — ${leituras(S).at(-1)}`);
    ok((await chega(resumo(page), [contados({ situacao: 'vence' })])).ok && (await ficha(page, 'Vence logo').getAttribute('aria-pressed')) === 'true', `${r}: "${contados({ situacao: 'vence' })}", e a escolhida fica marcada`);
    ok((await doPede.getByRole('button').count()) === pede.length, `${r}: o que pede você não muda com o filtro`);
    const antes = leituras(S).length;
    await page.locator('#saude-busca').pressSequentially('norte', { delay: 40 });
    ok(await ate(() => leituras(S).at(-1) === `GET ${TELA}?situacao=vence&busca=norte`), `${r}: a busca vai ao servidor — ${leituras(S).at(-1)}`);
    ok(leituras(S).length - antes < 'norte'.length, `${r}: não lê uma vez por letra — ${leituras(S).length - antes}`);
    ok((await chega(main, ['Ninguém com esse filtro', 'Mude a busca, a loja ou a situação.'])).ok, `${r}: sem resultado, diz o que mudar`);
    await botao(main, 'Limpar filtros').click();
    ok(await ate(() => leituras(S).at(-1) === `GET ${TELA}`), `${r}: "Limpar filtros" lê tudo de novo — ${leituras(S).at(-1)}`);
    ok(await ate(async () => (await page.locator('#saude-busca').inputValue()) === ''), `${r}: e a busca fica vazia`);
    await page.locator('#saude-loja').selectOption(NORTE);
    ok(await ate(() => leituras(S).at(-1) === `GET ${TELA}?loja=${NORTE}`), `${r}: a loja vai ao servidor — ${leituras(S).at(-1)}`);
    ok((await chega(resumo(page), [contados({ loja: NORTE })])).ok, `${r}: com quem é dela — ${limpo(await resumo(page).textContent())}`);

    // um toque no que pede você abre a gaveta, e o Esc fecha
    await botao(doPede, `Ver: ${pede[0].titulo}`).click();
    const g = await aGaveta(page, 'Caíque');
    ok(await g.isVisible(), `${r}: o que pede você abre a gaveta da pessoa`);
    await page.keyboard.press('Escape');
    ok(await sumiu(g), `${r}: o Esc fecha a gaveta`);
    await fim(r, a);
  }

  // o endereço de um aviso abre a pessoa, e fechar limpa o endereço
  const a = await abrir(1280, { caminho: `${TELA}?pessoa=${PESSOA.dora}` });
  const g = await aGaveta(a.page, 'Dora');
  await g.getByRole('button', { name: 'Fechar', exact: true }).first().click();
  ok((await sumiu(g)) && new URL(a.page.url()).search === '', `o endereço de um aviso abre a pessoa, e fechar limpa o endereço — ${a.page.url()}`);
  await fim('endereço', a);
  const b = await abrir(1280, { caminho: `${TELA}?pessoa=${CENTRO}` });
  const fora = painel(b.page, 'Pessoa');
  ok((await chega(fora, [R['recusa · fora da lista'].corpo.message])).ok && !(await fora.getByRole('button', { name: 'Tentar de novo' }).count()), 'o endereço de quem não está na equipe diz isso, sem prometer nova tentativa');
  await fim('quem não está na equipe', b);
  const c = await abrir(1280, { caminho: `${TELA}?pessoa=qualquer-coisa` });
  ok((await chega(resumo(c.page), ['18 pessoas'])).ok && !(await c.page.getByRole('dialog').count()), 'um endereço que não é de ninguém abre só a lista');
  await fim('endereço de ninguém', c);
}

// ── os estados ───────────────────────────────────────────────────────────────────────────
async function osEstados({ abrir, fim, ok }) {
  const noMain = (page, trechos) => chega(page.locator('main'), trechos);
  const NAO_LEU = 'Não consegui carregar a equipe agora. Nenhuma data foi mudada.';

  // carregando, e a leitura que falha
  const a = await abrir(1280, { S: servidor({ atrasos: { [`GET ${TELA}`]: 1500 }, falhas: [{ rota: `GET ${TELA}`, status: 500 }] }), espera: 'main' });
  const { page, S } = a;
  const main = page.locator('main');
  ok((await noMain(page, ['Carregando a equipe…'])).ok, 'estados: "Carregando a equipe…" enquanto a lista não vem');
  ok((await noMain(page, [NAO_LEU])).ok, 'estados: a lista que não veio diz isso');
  await botao(main, 'Tentar de novo').click();
  ok((await chega(resumo(page), ['18 pessoas'])).ok, 'estados: "Tentar de novo" traz a lista');
  // o filtro que falha não deixa a lista de outro filtro no lugar
  S.falhas.push({ rota: `GET ${TELA}`, status: 503 });
  await ficha(page, 'Falta algo').click();
  ok((await noMain(page, [NAO_LEU])).ok && !(await main.getByRole('button', { name: /^Abrir: / }).count()), 'estados: com outro filtro que falhou, a lista de antes não fica como se fosse a dele');
  ok(await page.locator('#saude-busca').isVisible(), 'estados: e a busca continua na tela');
  await botao(main, 'Tentar de novo').click();
  ok((await chega(resumo(page), [contados({ situacao: 'falta' })])).ok, 'estados: a nova tentativa lê com o filtro escolhido');
  // a mesma lista que falha ao reler guarda a de antes, e diz
  await page.locator('#saude-busca').fill('');
  await ficha(page, 'Todos').click();
  ok((await chega(resumo(page), ['18 pessoas'])).ok, 'estados: de volta a todos');
  let g = await abrirPessoa(page, 'carla');
  const d = await dialogo(page, g, 'Mandar de novo: Extintor e saída', 'O treino do extintor');
  S.falhas.push({ rota: `GET ${TELA}`, status: 503 });
  await botao(d, 'Mandar').click();
  await avisou(page, R['mandado · extintor'].feito);
  await page.keyboard.press('Escape');
  await sumiu(g);
  ok((await noMain(page, ['A lista é a da leitura de antes.'])).ok && (await main.getByRole('button', { name: /^Abrir: / }).count()) === 18, 'estados: a releitura que falhou guarda a lista de antes, com o aviso');
  await botao(main, 'Tentar de novo').click();
  ok(await sumiu(page.getByText('A lista é a da leitura de antes.')), 'estados: e o aviso sai quando a leitura volta');
  // a gaveta que não abriu
  S.falhas.push({ rota: `GET ${daPessoa('dora')}`, status: 500 });
  await botao(main, 'Abrir: Dora').click();
  g = painel(page, 'Pessoa');
  ok((await chega(g, ['Não consegui abrir esta pessoa agora. Nada mudou.'])).ok, 'estados: a gaveta que não abriu diz isso');
  await botao(g, 'Tentar de novo').click();
  ok(await (await aGaveta(page, 'Dora')).isVisible(), 'estados: e a nova tentativa abre');
  await fim('estados', a);

  for (const [nome, campos, token, trechos, lista] of [
    ['ninguém na equipe', { lista: 'lista · ninguém' }, PRESIDENTE, ['Ninguém da equipe por aqui', 'Cadastros › Colaboradores'], true],
    ['primeira vez', { lista: 'lista · primeira vez', datas: 'datas · primeira vez' }, PRESIDENTE, ['Nenhuma data de exame ainda', 'Quem entrou pela Contratação já vem pronto.', '4 pessoas'], true],
    ['desligada', { ligada: false }, PRESIDENTE, ['Esta tela não está aberta para você', 'A saúde e segurança ainda não está disponível na sua empresa.'], false],
    ['supervisão', { nivel: 'supervisao' }, SUPERVISAO, ['Só o presidente e o gerente veem estas datas'], false],
  ]) {
    const v = await abrir(1280, { S: servidor(campos), token, espera: 'main' });
    const t = await noMain(v.page, trechos);
    ok(t.ok && (leituras(v.S).length > 0) === lista, `estados, ${nome}: ${trechos[0]} — faltou ${t.faltam.join(' | ')}; leituras ${leituras(v.S).length}`);
    if (nome === 'primeira vez') ok((await botao(v.page.locator('main'), 'Preencher as datas').count()) === 1, 'estados, primeira vez: um botão só para preencher as datas');
    if (nome === 'supervisão') ok(!v.S.pedidos.some((p) => p.includes(TELA)), 'estados, supervisão: a tela não pede nada ao servidor');
    await fim(`estados, ${nome}`, v);
  }
  const e = await abrir(1280, { S: servidor({ falhas: [{ rota: `GET ${TELA}/disponivel`, status: 500 }] }), espera: 'main' });
  ok((await noMain(e.page, ['Não consegui abrir esta tela agora.'])).ok, 'estados: a pergunta que falhou é falha, e não "desligada"');
  await botao(e.page.locator('main'), 'Tentar de novo').click();
  ok((await chega(resumo(e.page), ['18 pessoas'])).ok, 'estados: e a nova tentativa abre a tela');
  await fim('estados, a pergunta que falhou', e);
}

// ── a gaveta de cada pessoa, com o que o servidor mandou ─────────────────────────────────
const asLinhas = (g) => [...(g.exame.mudanca ? [g.exame.mudanca] : []), ...g.exame.anotados, ...g.treinos, ...g.equipamento];
const textosDa = (g) =>
  [
    [g.funcao, g.loja].filter(Boolean).join(' · '), g.topo.titulo, g.topo.texto, g.soLe, g.esperando?.texto,
    ...g.exame.dados.flatMap((x) => [x.rotulo, x.valor, x.sub]),
    ...asLinhas(g).flatMap((l) => [l.titulo, l.texto, l.selo?.texto]),
    'Só datas. O atestado fica com quem cuida dos exames.',
  ].filter(Boolean);
/** Os botões na ordem da tela: em cada linha, o que ela pede antes dos outros. */
function botoesDa(g) {
  const daLinha = (l) => [...l.botoes.filter((b) => b.destaque), ...l.botoes.filter((b) => !b.destaque)].map((b) => `${b.rotulo}: ${l.titulo}`);
  const outro = g.dialogos?.treino.treinos.some((t) => !g.treinos.some((l) => l.chave === `treino:${t.treino}`));
  return [
    'Fechar', ...(g.esperando?.botao ? [g.esperando.botao.rotulo] : []),
    ...(g.exame.mudanca ? daLinha(g.exame.mudanca) : []), ...g.exame.anotados.flatMap(daLinha), ...g.treinos.flatMap(daLinha),
    ...(outro ? ['Registrar outro treino'] : []), ...g.equipamento.flatMap(daLinha), 'Fechar', ...g.pe.map((b) => b.rotulo),
  ];
}
async function asGavetas({ abrir, fim, ok }) {
  const a = await abrir(1280);
  const { page } = a;
  for (const [apelido, g] of Object.entries(R.gavetas)) {
    const p = await abrirPessoa(page, apelido);
    const t = await chega(p, textosDa(g), 3000);
    const tem = await osNomes(p.getByRole('button'));
    ok(t.ok && isDeepStrictEqual(tem, botoesDa(g)), `gaveta de ${g.nome}: os textos e os botões do servidor — faltou ${t.faltam.join(' | ')}; botões ${isDeepStrictEqual(tem, botoesDa(g)) ? 'certos' : tem.join(' | ')}`);
    await page.keyboard.press('Escape');
    await sumiu(p);
  }
  await fim('gavetas', a);
}

// ── o exame ──────────────────────────────────────────────────────────────────────────────
async function oExame({ abrir, fim, ok }) {
  const a = await abrir(1280);
  const { page, S } = a;
  const rota = `POST ${daPessoa('dora', 'exame')}`;
  const { de, ate: fimDoDia, tipos } = R.gavetas.dora.dialogos.exame;
  const g = await abrirPessoa(page, 'dora');
  let d = await dialogo(page, g, 'Anotar o exame');
  const doDia = campo(d, 'Dia do exame');
  ok((await doDia.inputValue()) === HOJE && (await campo(d, 'Que exame foi').inputValue()) === 'rotina', 'exame: nasce com o dia de hoje e o de rotina');
  ok(isDeepStrictEqual(await campo(d, 'Que exame foi').locator('option').allTextContents(), tipos.map((t) => t.nome)), 'exame: os tipos que servem para ela, como o servidor disse');
  ok((await chega(d, ['Dora, auxiliar de limpeza.', 'O próximo fica para 23/02/2028.', 'Não escreva o motivo nem mande a foto. Não tem onde guardar.'])).ok, 'exame: de quem é, quando é o próximo e o que não se escreve');
  ok(!(await d.locator('input[type="file"], input[type="text"], input:not([type]), textarea').count()), 'exame: não há onde escrever nem mandar a foto');
  ok(!(await d.getByRole('radio', { checked: true }).count()) && (await semEspera(botao(d, 'Guardar'))), 'exame: o que o papel diz nasce sem escolha, e sem ela não dá para guardar');
  await escolha(d, 'Pode trabalhar na função').check();
  await doDia.fill('2027-02-24');
  ok((await chega(d, ['Escolha o dia para ver quando é o próximo.', `De ${dia(de)} a ${dia(fimDoDia)}.`])).ok && (await semEspera(botao(d, 'Guardar'))), 'exame: um dia que ainda não chegou não serve');
  await doDia.fill('2026-12-10');
  ok((await chega(d, ['O próximo fica para 10/12/2027.'])).ok, 'exame: o próximo acompanha o dia escolhido');
  await doDia.fill(HOJE);
  await botao(d, 'Guardar').click();
  ok(await levou(S, rota, { dia: HOJE, tipo: 'rotina', pode: true, versao: R.gavetas.dora.versao }), `exame: vai só o dia, qual foi e o que o papel diz — ${texto(ultimo(S, rota))}`);
  ok(CHAVE.test(ultimo(S, rota)?.pedido), 'exame: com a chave do toque');
  ok((await avisou(page, R['feito · exame'].feito)) && (await sumiu(d)), 'exame: diz que guardou, e o diálogo fecha');
  ok((await chega(g, ['Em dia', 'O próximo exame é na quarta, 23/02/2028.'])).ok, 'exame: a gaveta mostra a data nova');
  ok(await contou(page, 'lista · depois do exame'), `exame: e a lista é lida de novo — ${await naTela(page)}`);
  await semAvisos(page);

  // desfazer: a anotação certa, e tudo volta
  d = await dialogo(page, g, 'Desfazer: Exame de rotina', 'Desfazer esta anotação?');
  ok((await chega(d, ['Dora, auxiliar de limpeza.', 'Ela sai da conta. Quem desfez e quando ficam na Auditoria.'])).ok, 'desfazer: diz de quem é, e que fica na Auditoria');
  await botao(d, 'Desfazer').click();
  ok(await levou(S, `POST ${daPessoa('dora', 'desfazer')}`, { que: 'exame', anotacao: anotacaoDe('feito · exame') }), `desfazer: a anotação que acabou de entrar — ${texto(ultimo(S, `POST ${daPessoa('dora', 'desfazer')}`))}`);
  ok((await avisou(page, 'Desfeito, com quem desfez.')) && (await chega(g, ['O exame vence na quarta, 10/03'])).ok && (await contou(page, 'lista')), 'desfazer: a data de antes volta, na gaveta e na lista');
  await semAvisos(page);

  // alguém mudou no meio
  const mudou = R['recusa · pessoa mudou'].corpo;
  d = await dialogo(page, g, 'Anotar o exame');
  S.gavetas[PESSOA.dora] = structuredClone(mudou.details.gaveta);
  await escolha(d, 'Pode trabalhar na função').check();
  await botao(d, 'Guardar').click();
  ok((await avisou(page, mudou.message)) && (await sumiu(d)) && (await chega(g, [mudou.details.gaveta.topo.texto])).ok, 'exame: o que mudou no meio não é gravado por cima, e a gaveta mostra o de agora');
  await fim('exame', a);

  // a resposta que se perdeu: tocar de novo leva a mesma chave
  const b = await abrir(1280, { S: servidor({ falhas: [{ rota, semRede: true, aplica: true }] }) });
  const g2 = await abrirPessoa(b.page, 'dora');
  d = await dialogo(b.page, g2, 'Anotar o exame');
  await escolha(d, 'Pode trabalhar na função').check();
  await botao(d, 'Guardar').click();
  ok((await chega(d.getByRole('alert'), [DA_REDE])).ok, 'exame: sem resposta, o diálogo fica aberto e diz que pode tocar de novo');
  await botao(d, 'Guardar').click();
  ok(await sumiu(d), 'exame: e o segundo toque resolve');
  const toques = envios(b.S, rota).map((e) => e.corpo);
  ok(toques.length === 2 && isDeepStrictEqual(toques[0], toques[1]), `exame: com a mesma chave e o mesmo corpo — ${texto(toques)}`);
  await fim('exame, resposta perdida', b);

  // o papel diz que não pode
  const c = await abrir(1280);
  const g3 = await abrirPessoa(c.page, 'nilo');
  d = await dialogo(c.page, g3, 'Anotar o exame');
  await escolha(d, 'Não pode trabalhar na função').check();
  await botao(d, 'Guardar').click();
  ok(await levou(c.S, `POST ${daPessoa('nilo', 'exame')}`, { dia: HOJE, tipo: 'rotina', pode: false, versao: R.gavetas.nilo.versao }), 'exame: "não pode" vai como a pessoa marcou');
  const { topo } = R['feito · exame que não pode'].gaveta;
  ok((await chega(g3, [topo.titulo, topo.texto])).ok && (await contou(c.page, 'lista · depois do que não pode')), `exame: a gaveta repete o que o papel diz, e a pessoa sobe para o alto da lista — ${await naTela(c.page)}`);
  await fim('exame que não pode', c);
}

// ── vai mudar de função ──────────────────────────────────────────────────────────────────
async function aMudanca({ abrir, fim, ok }) {
  const a = await abrir(1280);
  const { page, S } = a;
  const rota = `POST ${daPessoa('rafael', 'mudanca')}`;
  const g = await abrirPessoa(page, 'rafael');
  let d = await dialogo(page, g, 'Vai mudar de função');
  const { funcoes } = R.gavetas.rafael.dialogos.mudanca;
  const caixa = funcoes.find((f) => f.nome === 'Caixa').id;
  ok((await campo(d, 'Função nova').inputValue()) === '' && (await campo(d, 'Dia da mudança').inputValue()) === '' && (await semEspera(botao(d, 'Guardar'))), 'mudança: nasce sem função e sem dia');
  ok(!(await campo(d, 'Função nova').locator('option').allTextContents()).includes('Cozinheiro'), 'mudança: a função de hoje não está na lista');
  await campo(d, 'Função nova').selectOption({ label: 'Copeira' });
  ok((await chega(d, ['Falta dizer o grupo de Copeira: sem ele, eu não sei se o risco é outro.'])).ok, 'mudança: a função sem grupo avisa, sem palpite');
  await campo(d, 'Função nova').selectOption(caixa);
  ok((await chega(d, ['Se o risco da função nova for outro, o exame é antes de mudar, e eu ponho no alto da lista.', 'Isto não muda a função no cadastro.'])).ok && (await elo(d, 'Cadastros › Colaboradores').getAttribute('href')) === '/cadastros', 'mudança: diz o que acontece, e onde a função muda de verdade');
  await campo(d, 'Dia da mudança').fill('2027-03-01');
  await botao(d, 'Guardar').click();
  ok(await levou(S, rota, { dia: '2027-03-01', funcao: caixa, versao: R.gavetas.rafael.versao }), `mudança: o dia e a função — ${texto(ultimo(S, rota))}`);
  ok((await chega(g, ['Exame antes de mudar, na segunda, 01/03', 'Vai para caixa'])).ok, 'mudança: a gaveta pede o exame antes');
  await semAvisos(page);
  d = await dialogo(page, g, 'Mudar o dia: Vai para caixa', 'Vai mudar de função');
  ok((await campo(d, 'Função nova').inputValue()) === caixa && (await campo(d, 'Dia da mudança').inputValue()) === '2027-03-01', 'mudança: "Mudar o dia" abre com o que já estava dito');
  await campo(d, 'Dia da mudança').fill('2027-03-08');
  await botao(d, 'Guardar').click();
  ok(await levou(S, rota, { dia: '2027-03-08', funcao: caixa, versao: R['feito · mudança'].gaveta.versao }), 'mudança: o dia novo, com a versão nova');
  ok((await chega(g, ['Exame antes de mudar, na segunda, 08/03'])).ok, 'mudança: e a gaveta acompanha');
  await semAvisos(page);
  d = await dialogo(page, g, 'Não vai mais mudar: Vai para caixa', 'Não vai mais mudar?');
  await botao(d, 'Não vai mais mudar').click();
  ok(await levou(S, `POST ${daPessoa('rafael', 'desfazer')}`, { que: 'mudanca', anotacao: anotacaoDe('feito · outro dia') }), 'mudança: desistir desfaz a última');
  ok((await chega(g, [R.gavetas.rafael.topo.titulo])).ok && !(await g.getByText('Vai para caixa').count()), 'mudança: e a gaveta volta ao que era');
  await fim('mudança', a);
}

// ── os treinos ───────────────────────────────────────────────────────────────────────────
async function osTreinos({ abrir, fim, ok }) {
  const a = await abrir(1280);
  const { page, S, ctx } = a;
  const rota = `POST ${daPessoa('teo', 'treino')}`;
  const doPapel = `POST ${daPessoa('teo', `papel/${R['feito · treino'].anotacao}`)}`;
  let g = await abrirPessoa(page, 'teo');
  let d = await dialogo(page, g, 'Registrar outro treino', 'Registrar o treino');
  ok((await campo(d, 'Que treino').inputValue()) === 'moedor' && (await campo(d, 'Dia do treino').inputValue()) === HOJE, 'treino: começa pelo primeiro que ainda não está na gaveta, com o dia de hoje');
  ok((await chega(d, ['Téo confirma no celular que fez. Eu não assino por ninguém.'])).ok && (await semEspera(botao(d, 'Guardar'))), 'treino: diz quem confirma, e pede quem ensinou');
  await campo(d, 'Quem ensinou').fill('4567');
  ok((await chega(d, ['Só o nome de quem ensinou, com letras.'])).ok && (await semEspera(botao(d, 'Guardar'))), 'treino: um número não é um nome');
  await campo(d, 'Quem ensinou').fill('Rafael');
  const foto = campo(d, 'Foto da lista assinada (opcional)');
  await foto.setInputFiles({ name: 'lista.txt', mimeType: 'text/plain', buffer: Buffer.from('a') });
  ok((await chega(d, ['Este arquivo não é uma foto nem um PDF. Mande JPG, PNG, WebP ou PDF.'])).ok, 'treino: o que não é foto nem PDF é recusado na hora');
  await foto.setInputFiles(FOTO);
  ok((await chega(d, [`Escolhido: ${FOTO.name}`])).ok, 'treino: a foto escolhida fica escrita');
  await botao(d, 'Guardar').click();
  ok(await levou(S, rota, { treino: 'moedor', dia: HOJE, ensinou: 'Rafael', versao: R.gavetas.teo.versao }), `treino: qual, o dia e quem ensinou — ${texto(ultimo(S, rota))}`);
  ok((await ate(() => envios(S, doPapel).length === 1)) && S.arquivo?.campo === 'arquivo' && S.arquivo?.nome === FOTO.name, `treino: e a foto vai em seguida, para a anotação que acabou de entrar — ${texto(S.arquivo)}`);
  ok(await avisou(page, `${R['feito · treino'].feito} ${R['feito · foto da lista'].feito}`), 'treino: um recado só diz as duas coisas');
  ok((await chega(g, ['Falta confirmar: treino do moedor.', '1 coisa espera Téo confirmar no celular.'])).ok, 'treino: e a gaveta diz que falta ele confirmar');
  await semAvisos(page);
  // a foto guardada abre em outra aba
  const [aba] = await Promise.all([ctx.waitForEvent('page'), botao(g, 'Ver a foto da lista: Moedor de carne').click()]);
  ok(await ate(() => aba.url().startsWith('blob:')), `treino: a foto abre em outra aba — ${aba.url().slice(0, 40)}`);
  await aba.close();
  // chamar pelo celular, e desfazer
  await botao(g, 'Mandar para o celular').click();
  ok((await levou(S, `POST ${daPessoa('teo', 'pedir')}`, {})) && (await avisou(page, R['mandado · pedir'].feito)), 'treino: "Mandar para o celular" vai direto, sem corpo, e diz para quem foi');
  await semAvisos(page);
  d = await dialogo(page, g, 'Desfazer: Moedor de carne', 'Desfazer esta anotação?');
  await botao(d, 'Desfazer').click();
  ok(await levou(S, `POST ${daPessoa('teo', 'desfazer')}`, { que: 'treino', anotacao: anotacaoDe('feito · treino') }), 'treino: desfaz a anotação certa');
  ok((await chega(g, ['Em dia'])).ok && !(await g.getByText('Moedor de carne').count()), 'treino: e ele sai da gaveta');
  await fim('treinos', a);

  // a foto que não foi: o treino fica, e a gaveta diz onde mandar de novo
  const b = await abrir(1280, { S: servidor({ falhas: [{ rota: doPapel, semRede: true }] }) });
  g = await abrirPessoa(b.page, 'teo');
  d = await dialogo(b.page, g, 'Registrar outro treino', 'Registrar o treino');
  await campo(d, 'Quem ensinou').fill('Rafael');
  await campo(d, 'Foto da lista assinada (opcional)').setInputFiles(FOTO);
  await botao(d, 'Guardar').click();
  ok((await avisou(b.page, 'A foto não foi guardada:')) && (await avisou(b.page, R['feito · treino'].feito)) && (await sumiu(d)), 'treino: a foto que não foi não perde o treino, e o recado diz isso');
  await semAvisos(b.page);
  d = await dialogo(b.page, g, 'Guardar a foto da lista: Moedor de carne', 'A foto do papel assinado');
  ok((await chega(d, ['Téo, chapeiro. Moedor de carne.', 'Não mande atestado nem papel de exame: não tem onde guardar.'])).ok && (await semEspera(botao(d, 'Guardar'))), 'foto: diz de quem é, e o que não se manda');
  await campo(d, 'Lista assinada').setInputFiles(FOTO);
  await botao(d, 'Guardar').click();
  ok((await ate(() => envios(b.S, doPapel).length === 2)) && (await avisou(b.page, R['feito · foto da lista'].feito)), 'foto: vai para a mesma anotação');
  await fim('treinos, a foto depois', b);

  // o extintor: o texto vai para o celular da pessoa, ou alguém ensinou
  const c = await abrir(1280);
  g = await abrirPessoa(c.page, 'luana');
  d = await dialogo(c.page, g, 'Mandar: Extintor e saída', 'O treino do extintor');
  ok((await chega(d, ['Vai para o celular de Luana:', ...R.gavetas.luana.dialogos.extintor.linhas, 'Só conta depois que a própria pessoa confirma.'])).ok, 'extintor: mostra o texto que vai, e que só ela confirma');
  await botao(d, 'Mandar').click();
  ok((await levou(c.S, `POST ${daPessoa('luana', 'extintor')}`, {})) && CHAVE.test(ultimo(c.S, `POST ${daPessoa('luana', 'extintor')}`)?.pedido), 'extintor: vai só a chave do toque');
  ok(await avisou(c.page, R['mandado · sem telefone'].feito), 'extintor: sem celular no cadastro, diz que não saiu e onde pôr o número');
  await semAvisos(c.page);
  d = await dialogo(c.page, g, 'Alguém ensinou: Extintor e saída', 'Registrar o treino');
  ok((await chega(d, ['Luana, auxiliar de cozinha. Extintor e saída.'])).ok && !(await campo(d, 'Que treino').count()), 'extintor: "Alguém ensinou" já sabe qual é o treino');
  await c.page.keyboard.press('Escape');
  ok((await sumiu(d)) && (await g.isVisible()), 'extintor: o Esc fecha só o diálogo');
  await fim('extintor', c);
}

// ── o equipamento ────────────────────────────────────────────────────────────────────────
async function oEquipamento({ abrir, fim, ok }) {
  const a = await abrir(1280);
  const { page, S } = a;
  const rota = `POST ${daPessoa('bia', 'entrega')}`;
  let g = await abrirPessoa(page, 'bia');
  let d = await dialogo(page, g, 'Entregar equipamento');
  ok(isDeepStrictEqual(await campo(d, 'O que').locator('option').allTextContents(), R.gavetas.bia.dialogos.entrega.pecas.map((p) => p.nome)), 'entrega: as peças do servidor; ninguém digita um nome');
  ok((await chega(d, ['A última foi em 04/11/2026.', 'Quem confirma que recebeu é Bia, no celular. Eu não assino por ninguém.'])).ok && (await campo(d, 'Por que trocou').count()) === 1, 'entrega: a peça que ela já tem diz quando foi a última e pergunta por que trocou');
  await campo(d, 'O que').selectOption('Luva de aço');
  ok(!(await campo(d, 'Por que trocou').count()) && !(await d.getByText('A última foi em').count()), 'entrega: na primeira vez, não pergunta');
  await campo(d, 'CA, o número da etiqueta').pressSequentially('CA 12-345');
  ok((await campo(d, 'CA, o número da etiqueta').inputValue()) === '12345' && (await chega(d, ['Sem o CA, o equipamento não vale como proteção.'])).ok, 'entrega: o CA fica só com os números');
  await campo(d, 'Quantas').fill('0');
  ok((await semEspera(botao(d, 'Entregar'))) && (await chega(d, ['De 1 a 50.'])).ok, 'entrega: de 1 a 50');
  await campo(d, 'Quantas').fill('51');
  ok(await semEspera(botao(d, 'Entregar')), 'entrega: 51 já é demais');
  await campo(d, 'Quantas').fill('1');
  await botao(d, 'Entregar').click();
  ok(await levou(S, rota, { peca: 'Luva de aço', dia: HOJE, quantidade: 1, versao: R.gavetas.bia.versao, ca: '12345' }), `entrega: a peça, o dia, quantas e o CA — ${texto(ultimo(S, rota))}`);
  ok((await avisou(page, R['feito · entrega'].feito)) && (await chega(g, ['CA 12345. Falta Bia confirmar.'])).ok, 'entrega: falta ela confirmar');
  await semAvisos(page);
  // precisa trocar, e não precisa mais
  const daTroca = `POST ${daPessoa('bia', 'trocar')}`;
  const entrega = anotacaoDe('feito · entrega');
  d = await dialogo(page, g, 'Precisa trocar: Luva de aço', 'Precisa trocar');
  ok(await semEspera(botao(d, 'Guardar')), 'troca: pede o motivo');
  await escolha(d, 'Furou').check();
  await botao(d, 'Guardar').click();
  ok(await levou(S, daTroca, { versao: R['feito · entrega'].gaveta.versao, entrega, motivo: 'furou' }), `troca: a entrega e o motivo — ${texto(ultimo(S, daTroca))}`);
  ok((await avisou(page, R['feito · trocar'].feito)) && (await chega(g, ['Furou em 23/02.', 'Entregar a nova'])).ok, 'troca: a gaveta passa a pedir a nova');
  await semAvisos(page);
  await botao(g, 'Não precisa mais: Luva de aço').click();
  ok((await levou(S, daTroca, { versao: R['feito · trocar'].gaveta.versao, entrega, motivo: null })) && (await avisou(page, R['feito · não trocar'].feito)), 'troca: "Não precisa mais" vai direto');
  await semAvisos(page);
  d = await dialogo(page, g, 'Desfazer: Luva de aço', 'Desfazer esta anotação?');
  await botao(d, 'Desfazer').click();
  ok((await levou(S, `POST ${daPessoa('bia', 'desfazer')}`, { que: 'entrega', anotacao: entrega })) && (await sumiu(g.getByText('Luva de aço'))), 'entrega: desfeita, a peça sai da gaveta');
  await page.keyboard.press('Escape');
  await sumiu(g);

  // a nova no lugar da que furou: já sabe o porquê, e não aceita um dia antes da última
  g = await abrirPessoa(page, 'ana');
  d = await dialogo(page, g, 'Entregar a nova', 'Entregar equipamento');
  const motivos = await campo(d, 'Por que trocou').locator('option').allTextContents();
  ok((await campo(d, 'O que').inputValue()) === 'Luva de aço' && (await campo(d, 'Por que trocou').inputValue()) === 'furou' && !motivos.includes('Não foi troca'), `entregar a nova: a peça e o motivo já vêm escolhidos — ${motivos.join(', ')}`);
  ok((await campo(d, 'Quando').getAttribute('min')) === '2026-10-28', 'entregar a nova: do dia da última em diante');
  await campo(d, 'CA, o número da etiqueta').fill('12345');
  await botao(d, 'Entregar').click();
  ok(await levou(S, `POST ${daPessoa('ana', 'entrega')}`, { peca: 'Luva de aço', dia: HOJE, quantidade: 1, versao: R.gavetas.ana.versao, ca: '12345', trocaMotivo: 'furou' }), `entregar a nova: leva o motivo da troca — ${texto(ultimo(S, `POST ${daPessoa('ana', 'entrega')}`))}`);
  ok(await avisou(page, R['feito · entrega nova'].feito), 'entregar a nova: falta ela confirmar');
  await fim('equipamento', a);

  // no ajuste "assina no papel", quem confirma é a foto do recibo
  const b = await abrir(1280, { S: servidor({ gavetas: ['gaveta · no papel'] }) });
  const doRecibo = `POST ${daPessoa('bia', `papel/${R['feito · entrega no papel'].anotacao}`)}`;
  g = await abrirPessoa(b.page, 'bia');
  d = await dialogo(b.page, g, 'Entregar equipamento');
  ok((await chega(d, ['É a foto do recibo assinado que confirma. Sem ela agora, a entrega fica esperando a foto.'])).ok && (await campo(d, 'Foto do recibo assinado').count()) === 1, 'no papel: a entrega pede a foto do recibo');
  await campo(d, 'O que').selectOption('Luva de aço');
  await campo(d, 'CA, o número da etiqueta').fill('12345');
  await botao(d, 'Entregar').click();
  ok(await avisou(b.page, R['feito · entrega no papel'].feito), 'no papel: sem a foto agora, a entrega espera por ela');
  await semAvisos(b.page);
  d = await dialogo(b.page, g, 'Mandar a foto do papel: Luva de aço', 'A foto do papel assinado');
  ok((await chega(d, ['É esta foto que confirma.'])).ok, 'no papel: diz que é a foto que confirma');
  await campo(d, 'Recibo assinado').setInputFiles(FOTO);
  await botao(d, 'Guardar').click();
  ok((await ate(() => envios(b.S, doRecibo).length === 1)) && (await avisou(b.page, R['feito · foto do recibo'].feito)), 'no papel: com a foto, está confirmado');
  ok(await aparece(botao(g, 'Ver a foto do papel: Luva de aço')), 'no papel: e a foto fica na linha');
  await fim('equipamento no papel', b);
}

// ── a mensagem à clínica ─────────────────────────────────────────────────────────────────
const doExameDaDupla = R.lista.pede.find((p) => p.fazer === 'marcar').titulo;
const aFrase = (d) => d.locator('input[id$="-frase"]');
const asLeiturasDoPedido = (S) => S.pedidos.filter((p) => p.startsWith(`GET ${TELA}/marcar`));
async function aClinica({ abrir, fim, ok }) {
  const rota = `POST ${TELA}/marcar`;
  const daDupla = R.marcar[DUPLA];
  const outro = R.marcar[`${DUPLA} ${OUTRO_DIA}`];
  const mensagem = (d) => d.locator('[data-mensagem]').textContent();
  const abrirMarcar = async (page) => {
    await botao(quadro(page, 'O que pede você'), `Marcar: ${doExameDaDupla}`).click();
    const d = painel(page, 'Marcar o exame');
    await aparece(d.locator('[data-mensagem]'));
    return d;
  };

  const a = await abrir(1280);
  const { page, S } = a;
  let d = await abrirMarcar(page);
  ok(asLeiturasDoPedido(S).join('|') === `GET ${TELA}/marcar?pessoas=${DUPLA}`, `clínica: a mensagem vem pronta para as duas, numa leitura só — ${asLeiturasDoPedido(S).join(' | ')}`);
  ok((await mensagem(d)) === daDupla.mensagem && (await chega(d, ['Sai para a Clínica da Praça, pelo seu WhatsApp.', `${daDupla.dica} O CPF a pessoa leva.`, 'Para mandar, escreva: enviar 1'])).ok, 'clínica: para quem sai, a mensagem inteira, o porquê do dia e o que escrever');
  const doDia = campo(d, 'Que dia');
  ok((await doDia.inputValue()) === daDupla.dia && (await doDia.getAttribute('min')) === daDupla.de && (await doDia.getAttribute('max')) === daDupla.ate, 'clínica: o dia mais calmo já escolhido, com os limites do servidor');
  ok(await semEspera(botao(d, 'Mandar')), 'clínica: sem escrever, não manda');
  // o dia trocado muda a mensagem; enquanto lê, não manda; e só vale a última troca (V64)
  await aFrase(d).fill('enviar 1');
  await doDia.fill(OUTRO_DIA);
  ok(await semEspera(botao(d, 'Mandar')), 'clínica: enquanto a mensagem do outro dia não chega, não manda a de antes');
  ok((await ate(async () => (await mensagem(d)) === outro.mensagem)) && asLeiturasDoPedido(S).at(-1) === `GET ${TELA}/marcar?pessoas=${DUPLA}&dia=${OUTRO_DIA}`, 'clínica: o dia trocado muda a mensagem');
  S.atrasos[`GET ${TELA}/marcar`] = 1200;
  await doDia.fill(daDupla.dia);
  const ate2 = asLeiturasDoPedido(S).length;
  await ate(() => asLeiturasDoPedido(S).length > ate2);
  await doDia.fill(OUTRO_DIA);
  await ate(async () => (await mensagem(d)) === outro.mensagem && !(await semEspera(botao(d, 'Mandar'))));
  await page.waitForTimeout(1500);
  ok((await mensagem(d)) === outro.mensagem && (await doDia.inputValue()) === OUTRO_DIA, 'clínica: a leitura atrasada do dia de antes não volta para a tela');
  await doDia.fill('2027-06-01');
  const lidas = asLeiturasDoPedido(S).length;
  ok((await chega(d, [`De ${dia(daDupla.de)} a ${dia(daDupla.ate)}.`])).ok && (await semEspera(botao(d, 'Mandar'))), 'clínica: fora dos dias que servem, não manda');
  await page.waitForTimeout(500);
  ok(asLeiturasDoPedido(S).length === lidas, 'clínica: e nem pergunta ao servidor');
  await doDia.fill(daDupla.dia);
  ok(await ate(async () => (await mensagem(d)) === daDupla.mensagem && !(await semEspera(botao(d, 'Mandar')))), 'clínica: de volta ao primeiro dia');
  // manda: a pessoa ainda tem de abrir a conversa e apertar enviar
  await aFrase(d).fill('enviar 2');
  ok(await semEspera(botao(d, 'Mandar')), 'clínica: o número tem de ser o da mensagem');
  await aFrase(d).fill('Enviar  1');
  await aFrase(d).press('Enter');
  ok(await levou(S, rota, { pessoas: DUPLA.split(','), dia: daDupla.dia, versao: daDupla.versao, confirmacao: 'Enviar  1' }), `clínica: o Enter manda quem, o dia, a versão e a frase — ${texto(ultimo(S, rota))}`);
  ok(CHAVE.test(ultimo(S, rota)?.pedido) && envios(S, rota).length === 1, 'clínica: uma vez só, com a chave do toque');
  let pronta = painel(page, 'Falta apertar enviar');
  ok((await chega(pronta, [R.marcado.feito, 'O texto da mensagem não fica guardado.'])).ok, 'clínica: diz que falta apertar enviar');
  // O pedido não muda a contagem: a lista nova se conhece pelo botão que some.
  ok((await sumiu(botao(quadro(page, 'O que pede você'), `Marcar: ${doExameDaDupla}`))) && (await contou(page, 'lista · depois do pedido')), 'clínica: e o pedido sai do que pede você');
  await botao(pronta, 'Fechar').last().click();
  ok((await chega(pronta, ['A conversa ainda não abriu', 'Sem abrir e apertar enviar, a clínica não recebe nada.'])).ok && (await botao(pronta, 'Fechar assim mesmo').count()) === 1, 'clínica: fechar sem abrir a conversa avisa');
  const conversa = elo(pronta, 'Abrir o WhatsApp');
  ok((await conversa.getAttribute('href')) === R.marcado.abrir && (await conversa.getAttribute('target')) === '_blank', 'clínica: o link é o que o servidor montou, em outra aba');
  await a.ctx.route('https://wa.me/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>conversa</title>' }));
  const [aba] = await Promise.all([a.ctx.waitForEvent('page'), conversa.click()]);
  await aba.close();
  await botao(pronta, 'Fechar').last().click();
  ok(await sumiu(pronta), 'clínica: com a conversa aberta, fecha sem perguntar');
  const g = await abrirPessoa(page, 'dora');
  const pedido = R['gaveta · com o pedido'].exame.dados.find((x) => x.rotulo === 'Pedido à clínica');
  ok((await chega(g, ['Pedido à clínica', pedido.valor, pedido.sub].filter(Boolean))).ok, 'clínica: e o pedido fica na gaveta de cada pessoa');
  await fim('clínica', a);

  // outra mensagem saiu antes: o número muda, e a pessoa escreve de novo
  const c = await abrir(1280, { S: servidor({ outraSaiu: true }) });
  d = await abrirMarcar(c.page);
  await aFrase(d).fill('enviar 1');
  await botao(d, 'Mandar').click();
  ok((await chega(d, [R['recusa · pedido mudou'].corpo.message, 'Para mandar, escreva: enviar 2'])).ok && (await aFrase(d).inputValue()) === '', 'clínica: a mensagem que mudou não sai, e a de agora entra com o número dela');
  await aFrase(d).fill('enviar 2');
  await botao(d, 'Mandar').click();
  pronta = painel(c.page, 'Falta apertar enviar');
  ok((await chega(pronta, [R['marcado · com outro número'].feito])).ok && envios(c.S, rota)[0].corpo.pedido !== envios(c.S, rota)[1].corpo.pedido, 'clínica: escrita de novo, sai, com outra chave');
  await fim('clínica, outra saiu', c);

  // sem clínica; por e-mail; e a leitura que falha
  const e = await abrir(1280);
  let gc = await abrirPessoa(e.page, 'caique');
  d = await dialogo(e.page, gc, 'Marcar o exame');
  const { falta } = R.marcar[PESSOA.caique];
  ok((await chega(d, [falta.texto, 'Só 24/02/2027.'])).ok && (await elo(d, 'Abrir os ajustes').getAttribute('href')) === falta.rota && !(await aFrase(d).count()) && (await semEspera(botao(d, 'Mandar'))), 'clínica: sem ela, diz onde pôr, e não há o que mandar');
  await fim('clínica que falta', e);
  const f = await abrir(1280, { S: servidor({ marcar: { ...R.marcar, [PESSOA.caique]: R['marcar · sem clínica, do gerente'] } }) });
  gc = await abrirPessoa(f.page, 'caique');
  d = await dialogo(f.page, gc, 'Marcar o exame');
  ok((await chega(d, [R['marcar · sem clínica, do gerente'].falta.texto])).ok && !(await d.getByRole('link').count()), 'clínica: a quem não pode pôr, diz quem põe, sem um link que não abre');
  await fim('clínica que falta, do gerente', f);
  const h = await abrir(1280, { S: servidor({ marcar: { ...R.marcar, [PESSOA.caique]: R['marcar · por e-mail'] }, falhas: [{ rota: `GET ${TELA}/marcar`, status: 500 }] }) });
  gc = await abrirPessoa(h.page, 'caique');
  d = await dialogo(h.page, gc, 'Marcar o exame');
  ok((await chega(d, ['Não consegui montar a mensagem agora. Nada foi mandado.'])).ok && (await semEspera(botao(d, 'Mandar'))), 'clínica: a leitura que falha diz isso, e nada sai');
  await botao(d, 'Tentar de novo').click();
  ok((await chega(d, ['Sai para a Clínica do Norte, pelo seu e-mail.'])).ok, 'clínica: a nova tentativa traz a mensagem, agora por e-mail');
  await aFrase(d).fill('enviar 3');
  await botao(d, 'Mandar').click();
  pronta = painel(h.page, 'Falta apertar enviar');
  const doEmail = elo(pronta, 'Abrir o e-mail');
  ok((await chega(pronta, [R['marcado · por e-mail'].feito])).ok && (await doEmail.getAttribute('href')) === R['marcado · por e-mail'].abrir && !(await doEmail.getAttribute('target')), 'clínica: por e-mail, abre o e-mail de quem pede');
  await fim('clínica por e-mail', h);
}

// ── preencher as datas ───────────────────────────────────────────────────────────────────
async function asDatas({ abrir, fim, ok }) {
  const rota = `POST ${TELA}/datas`;
  const [nina, otavio] = R.datas.pessoas;
  // A loja só aparece quando a lista tem gente de mais de uma.
  const doCampo = (g, p, comLoja = true) => campo(g, `${p.nome}, ${minuscula(p.funcao)}${comLoja ? ` · ${p.loja}` : ''}`);
  const abrirDatas = async (page) => {
    await botao(page.locator('main'), 'Preencher as datas').click();
    const g = painel(page, 'Preencher as datas');
    await aparece(g.locator('input[type="date"]'));
    return g;
  };
  const a = await abrir(1280);
  const { page, S } = a;
  let g = await abrirDatas(page);
  ok((await chega(g, ['2 pessoas sem a data.', '16 pessoas já têm a data.', 'Pode salvar pela metade.'])).ok && (await semEspera(botao(g, 'Salvar'))), 'datas: quantas faltam, e nada a salvar ainda');
  await doCampo(g, nina).fill('2016-01-01');
  ok((await chega(g, [`De ${dia(nina.de)} a ${dia(nina.ate)}.`, '1 de 2 com o dia preenchido. Confira o dia de 1 pessoa.'])).ok && (await semEspera(botao(g, 'Salvar'))), 'datas: o dia fora do intervalo diz qual serve, e não salva');
  await doCampo(g, nina).fill('2026-08-19');
  ok((await chega(g, ['1 de 2 com o dia preenchido.'])).ok && !(await g.getByText('Confira o dia de').count()), 'datas: conta as preenchidas');
  await botao(g, 'Fechar').last().click();
  let d = alerta(page, 'Sair sem salvar?');
  ok((await chega(d, ['Ainda não salvei: 1 data preenchida. Se sair agora, isso se perde.'])).ok, 'datas: sair com algo por salvar pergunta antes');
  await botao(d, 'Continuar editando').click();
  await sumiu(d);
  await botao(g, 'Salvar').click();
  ok((await levou(S, rota, { pessoas: [{ id: nina.id, dia: '2026-08-19' }] })) && CHAVE.test(ultimo(S, rota)?.pedido), `datas: vão só as preenchidas, com a chave do toque — ${texto(ultimo(S, rota))}`);
  ok((await avisou(page, R['datas · gravadas'].feito)) && (await sumiu(g)), 'datas: diz quantas faltam, e a gaveta fecha');
  ok(await ate(() => leituras(S).length === 2), 'datas: e a lista é lida de novo');
  await semAvisos(page);
  g = await abrirDatas(page);
  ok((await g.locator('input[type="date"]').count()) === 1 && (await chega(g, ['1 pessoa sem a data.', '17 pessoas já têm a data.'])).ok, 'datas: quem já foi salvo não volta');
  await doCampo(g, otavio, false).fill('2026-10-05');
  await botao(g, 'Salvar').click();
  ok(await avisou(page, R['datas · completas'].feito), 'datas: a última');
  await fim('datas', a);

  // outra pessoa salvou uma delas: a lista de agora entra no lugar, e o resto do que foi digitado fica
  const b = await abrir(1280);
  g = await abrirDatas(b.page);
  await doCampo(g, nina).fill('2026-08-19');
  await doCampo(g, otavio).fill('2026-10-05');
  b.S.datas = structuredClone(R['recusa · datas mudaram'].corpo.details.datas);
  await botao(g, 'Salvar').click();
  ok((await chega(g.getByRole('alert'), [R['recusa · datas mudaram'].corpo.message])).ok, 'datas: a lista que mudou no meio é recusada, com o motivo');
  ok((await ate(async () => (await g.locator('input[type="date"]').count()) === 1)) && (await doCampo(g, otavio, false).inputValue()) === '2026-10-05', 'datas: fica só quem ainda falta, com o dia já digitado');
  await botao(g, 'Salvar').click();
  ok(await levou(b.S, rota, { pessoas: [{ id: otavio.id, dia: '2026-10-05' }] }), 'datas: e salvar de novo manda só essa');
  await fim('datas que mudaram', b);

  // a primeira vez: todos numa tela só
  const c = await abrir(1280, { S: servidor({ lista: 'lista · primeira vez', datas: 'datas · primeira vez', falhas: [{ rota: `GET ${TELA}/datas`, status: 500 }] }) });
  await botao(c.page.locator('main'), 'Preencher as datas').click();
  g = painel(c.page, 'Preencher as datas');
  ok((await chega(g, ['Não consegui ler as pessoas agora. Nada mudou.'])).ok, 'primeira vez: a leitura que falha diz isso');
  await botao(g, 'Tentar de novo').click();
  await aparece(g.locator('input[type="date"]'));
  const todos = R['datas · primeira vez'].pessoas;
  for (const p of todos) await doCampo(g, p).fill('2026-09-01');
  ok((await chega(g, ['4 de 4 com o dia preenchido.'])).ok, 'primeira vez: uma linha por pessoa');
  await botao(g, 'Salvar').click();
  ok(await levou(c.S, rota, { pessoas: todos.map((p) => ({ id: p.id, dia: '2026-09-01' })) }), 'primeira vez: vão as quatro de uma vez');
  ok((await avisou(c.page, R['datas · primeira vez, gravadas'].feito)) && (await sumiu(c.page.getByText('Nenhuma data de exame ainda'))), 'primeira vez: e o convite sai da tela');
  await fim('primeira vez', c);
}

// ── o grupo de cada função, e o que um grupo pede ────────────────────────────────────────
const aFuncao = (g, nome) => g.getByRole('combobox', { name: new RegExp(`^${escapado(nome)}\\s?(\\d+ pessoas?|Ninguém hoje)$`) });
async function osGrupos({ abrir, fim, ok }) {
  const rota = `POST ${TELA}/funcoes`;
  const semGrupo = R.funcoes.funcoes.filter((f) => !f.grupo);
  const a = await abrir(1280);
  const { page, S } = a;
  const main = page.locator('main');
  await botao(main, 'Dizer o grupo: Falta dizer o grupo de 2 funções').click();
  let g = painel(page, 'O grupo de cada função');
  await aparece(aFuncao(g, 'Copeira'));
  ok((await aFuncao(g, 'Copeira').inputValue()) === '' && (await aFuncao(g, 'Auxiliar de limpeza').inputValue()) === 'limpeza' && (await semEspera(botao(g, 'Salvar'))), 'funções: a que ninguém ligou diz que falta, sem palpite');
  ok(!(await aFuncao(g, 'Pizzaiolo').isVisible()), 'funções: as que não têm ninguém ficam recolhidas');
  await g.getByText('Funções sem ninguém hoje (3)').click();
  for (const f of semGrupo) await aFuncao(g, f.nome).selectOption({ label: 'Caixa e salão' });
  await botao(g, 'Salvar').click();
  ok(await levou(S, rota, { funcoes: semGrupo.map((f) => ({ id: f.id, grupo: 'salao' })) }), `funções: vão só as que mudaram — ${texto(ultimo(S, rota))}`);
  ok((await avisou(page, 'Salvo: 5 funções.')) && (await sumiu(g)) && (await sumiu(botao(main, 'Dizer o grupo: Falta dizer o grupo de 2 funções'))), 'funções: e o pedido sai do que pede você');
  await semAvisos(page);
  // o botão do quadro abre a mesma gaveta, e fechar com algo por salvar pergunta
  await botao(main, 'Dizer o grupo de cada função').click();
  g = painel(page, 'O grupo de cada função');
  await aparece(aFuncao(g, 'Garçom'));
  await aFuncao(g, 'Garçom').selectOption({ label: 'Cozinha e chapa' });
  // a que voltou ao grupo de antes não mudou
  await aFuncao(g, 'Auxiliar de limpeza').selectOption({ label: 'Cozinha e chapa' });
  await aFuncao(g, 'Auxiliar de limpeza').selectOption({ label: 'Limpeza' });
  await page.keyboard.press('Escape');
  const d = alerta(page, 'Sair sem salvar?');
  ok((await chega(d, ['Ainda não salvei: 1 função mudada.'])).ok, 'funções: o Esc com algo por salvar pergunta antes');
  await botao(d, 'Sair sem salvar').click();
  ok((await sumiu(g)) && envios(S, rota).length === 1, 'funções: sair sem salvar não grava nada');

  // o que um grupo pede
  const doSalao = `POST ${TELA}/grupos/salao`;
  await botao(main, 'Mudar: Caixa e salão').click();
  g = painel(page, 'Caixa e salão');
  const meses = campo(g, 'De quantos em quantos meses é o exame');
  await aparece(meses);
  ok((await meses.inputValue()) === '24' && (await escolha(g, 'O caminho mais seguro, sem o programa').isChecked()) && (await semEspera(botao(g, 'Salvar'))), 'grupo: abre com o que vale hoje');
  await meses.fill('36');
  ok((await chega(g, ['De 1 a 24 meses. A norma não deixa passar de 2 anos.'])).ok && (await semEspera(botao(g, 'Salvar'))), 'grupo: mais de 24 meses a norma não deixa');
  await meses.fill('18');
  await escolha(g, 'Do programa de riscos').check();
  const nova = campo(g, 'Outra peça');
  await nova.fill('sapato antiderrapante');
  await botao(g, 'Acrescentar').click();
  ok((await chega(g, ['sapato antiderrapante já está na lista.'])).ok, 'grupo: a peça repetida, sem acento nem maiúscula, é recusada');
  await nova.fill('?');
  await botao(g, 'Acrescentar').click();
  ok((await chega(g, ['Só o nome da peça, de 2 a 40 letras.'])).ok, 'grupo: o que não é nome de peça, também');
  await nova.fill('Touca');
  ok((await chega(g, ['Toque em Acrescentar, ou apague o que escreveu.'])).ok && (await semEspera(botao(g, 'Salvar'))), 'grupo: a peça escrita e não acrescentada não se perde calada');
  await nova.press('Enter');
  ok((await aparece(botao(g, 'Tirar: Touca'))) && (await nova.inputValue()) === '', 'grupo: o Enter acrescenta');
  await botao(g, 'Salvar').click();
  const { grupo } = R['grupo · mudado'];
  const doGrupo = { meses: grupo.meses, origem: grupo.origem, maquinas: grupo.maquinas, equipamento: grupo.equipamento };
  const versao = R['funcoes · gravadas'].grupos.find((x) => x.grupo === 'salao').versao;
  ok(await levou(S, doSalao, { ...doGrupo, versao }), `grupo: os meses, de onde vêm, as máquinas e o equipamento — ${texto(ultimo(S, doSalao))}`);
  const doQuadro = R['lista · depois do grupo'].cadaFuncao.find((x) => x.grupo === 'salao');
  ok((await avisou(page, 'Salvo: o que Caixa e salão pede.')) && (await chega(page.locator('li[data-grupo="salao"]'), [doQuadro.selo, `Prazo: ${minuscula(doQuadro.deOnde)}.`, 'touca'])).ok, 'grupo: e o quadro mostra o que mudou');
  await semAvisos(page);
  // sem o programa de riscos, o prazo não passa do mais seguro; e a peça tirada sai da lista
  await botao(main, 'Mudar: Cozinha e chapa').click();
  g = painel(page, 'Cozinha e chapa');
  await aparece(campo(g, 'De quantos em quantos meses é o exame'));
  await campo(g, 'De quantos em quantos meses é o exame').fill('18');
  ok((await chega(g, ['Sem o programa de riscos, no máximo 12. Mais tempo que isso, só se o programa disser.'])).ok && (await semEspera(botao(g, 'Salvar'))), 'grupo: sem o programa, não passa do caminho mais seguro');
  await campo(g, 'De quantos em quantos meses é o exame').fill('12');
  await g.getByRole('checkbox', { name: 'Moedor de carne' }).check();
  await botao(g, 'Tirar: Avental').click();
  ok((await sumiu(botao(g, 'Tirar: Avental'))) && !(await semEspera(botao(g, 'Salvar'))), 'grupo: tirar uma peça e marcar uma máquina são mudanças');
  // outra pessoa mudou este grupo
  S.funcoes.grupos = S.funcoes.grupos.map((x) => (x.grupo === 'cozinha' ? { ...x, versao: 'outra-versao-qualquer-00' } : x));
  await botao(g, 'Salvar').click();
  ok((await chega(g.getByRole('alert'), [R['recusa · grupo mudou'].corpo.message])).ok && (await aparece(botao(g, 'Tirar: Avental'))), 'grupo: o que mudou no meio é recusado, e a tela mostra o de agora');
  await fim('grupos', a);
}

// ── os ajustes, e a clínica de cada loja ─────────────────────────────────────────────────
const AJUSTE = (id) => `#saude-ajustes-${id}`;
async function osAjustes({ abrir, fim, ok }) {
  const abrirAjustes = (campos = {}, espera = '#saude-ajustes-titulo') => abrir(1280, { S: servidor(campos), caminho: AJUSTES, espera });
  const a = await abrirAjustes();
  const { page, S } = a;
  const main = page.locator('main');
  const rota = `POST ${TELA}/ajustes`;
  let t = await chega(main, ['Exames', 'Treinos e máquinas', 'Equipamento de proteção', 'Sempre no alto da lista', 'Não guarda', 'Clínica da Praça', 'Falta dizer qual é a clínica.']);
  ok(t.ok, `ajustes: os três grupos, o que não se desliga e a clínica de cada loja — faltou ${t.faltam.join(' | ')}`);
  const lembrar = main.getByRole('switch', { name: 'Lembrar dos exames, treinos e equipamentos', exact: true });
  ok((await lembrar.getAttribute('aria-checked')) === 'false', 'ajustes: o aviso nasce desligado');
  ok((await elo(main, 'Pessoas › Saúde e segurança').getAttribute('href')) === TELA, 'ajustes: o caminho de volta para a equipe');
  await lembrar.click();
  await page.locator(AJUSTE('confirma')).selectOption('papel');
  ok((await chega(main, ['2 alterações ainda não salvas'])).ok && !S.envios.length, 'ajustes: conta o que mudou, sem gravar');
  // a clínica se salva sozinha, e não leva junto nem perde o que está na barra
  await botao(main, 'Dizer qual é a clínica: Loja Norte').click();
  let g = painel(page, 'A clínica dos exames');
  const daClinica = `POST ${TELA}/clinicas/${NORTE}`;
  ok((await chega(g, ['Loja Norte', 'A mensagem leva só o nome e a função de cada pessoa. O CPF a pessoa leva.'])).ok && (await semEspera(botao(g, 'Salvar'))), 'clínica da loja: de qual loja é, e o que vai na mensagem');
  await campo(g, 'Nome da clínica').fill('C');
  await campo(g, 'WhatsApp da clínica, com o DDD').fill('(21) 90000-0007');
  ok((await chega(g, ['O nome da clínica, com ao menos 2 letras.'])).ok && (await semEspera(botao(g, 'Salvar'))), 'clínica da loja: um nome de uma letra não serve');
  await campo(g, 'Nome da clínica').fill('Clínica do Norte');
  await escolha(g, 'E-mail').check();
  ok(await semEspera(botao(g, 'Salvar')), 'clínica da loja: trocar para o e-mail pede o e-mail');
  await campo(g, 'E-mail da clínica').fill('agenda@clinica.exemplo');
  await botao(g, 'Salvar').click();
  ok(await levou(S, daClinica, { nome: 'Clínica do Norte', telefone: null, email: 'agenda@clinica.exemplo', versao: R.ajustes.clinicas[1].versao }), `clínica da loja: o nome e um contato só — ${texto(ultimo(S, daClinica))}`);
  ok((await avisou(page, 'Clínica salva. Marcar o exame já escreve para ela.')) && (await sumiu(g)) && (await chega(page.locator(`[data-clinica="${NORTE}"]`), ['Clínica do Norte, pelo e-mail agenda@clinica.exemplo'])).ok, 'clínica da loja: a lista mostra a nova');
  ok((await chega(main, ['2 alterações ainda não salvas'])).ok, 'clínica da loja: e o que estava por salvar na barra continua');
  await semAvisos(page);
  await botao(main, 'Salvar alterações').click();
  ok(await levou(S, rota, { versao: R.ajustes.versao, lembrar: true, confirma: 'papel' }), `ajustes: vai só o que mudou — ${texto(ultimo(S, rota))}`);
  ok((await avisou(page, 'Ajustes salvos.')) && (await sumiu(main.getByText('alterações ainda não salvas'))) && (await lembrar.getAttribute('aria-checked')) === 'true', 'ajustes: "Ajustes salvos.", e a escolha fica');
  await semAvisos(page);
  await page.locator(AJUSTE('guardarAnos')).selectOption('20');
  await botao(main, 'Salvar alterações').click();
  ok(await levou(S, rota, { versao: R['ajustes · salvos'].ajustes.versao, guardarAnos: 20 }), `ajustes: por quantos anos guardar vai em número — ${texto(ultimo(S, rota))}`);
  await avisou(page, 'Ajustes salvos.');
  await semAvisos(page);
  // outra pessoa mudou os ajustes no meio
  S.ajustes.versao = 'outra-versao-qualquer-00';
  await page.locator(AJUSTE('avisar')).selectOption('15');
  await botao(main, 'Salvar alterações').click();
  t = await chega(main, [R['recusa · ajustes mudaram'].corpo.message]);
  ok(t.ok && (await page.locator(AJUSTE('avisar')).inputValue()) === '15', 'ajustes: o que mudou no meio é recusado, e a escolha da pessoa fica por salvar');
  // sair pelo link com alteração pendente
  await elo(main, 'Pessoas › Saúde e segurança').click();
  const d = alerta(page, 'Sair sem salvar?');
  ok(await aparece(d), 'ajustes: o link com alteração pendente pergunta antes');
  await fim('ajustes', a);

  // a clínica que outra pessoa mudou
  const b = await abrirAjustes();
  await botao(b.page.locator('main'), 'Mudar a clínica: Loja Centro').click();
  g = painel(b.page, 'A clínica dos exames');
  ok((await campo(g, 'Nome da clínica').inputValue()) === 'Clínica da Praça' && (await escolha(g, 'WhatsApp').isChecked()), 'clínica da loja: abre com a de hoje');
  await campo(g, 'Nome da clínica').fill('Clínica da Esquina');
  b.S.ajustes.clinicas = b.S.ajustes.clinicas.map((c) => (c.loja === CENTRO ? { ...c, versao: 'outra-versao-qualquer-00', clinica: { ...c.clinica, nome: 'Clínica Central' } } : c));
  await botao(g, 'Salvar').click();
  ok((await chega(g.getByRole('alert'), [R['recusa · clínica mudou'].corpo.message])).ok && (await ate(async () => (await campo(g, 'Nome da clínica').inputValue()) === 'Clínica Central')), 'clínica da loja: a que mudou no meio não é gravada por cima, e a tela mostra a de agora');
  await fim('clínica que mudou', b);

  // a leitura que falha, a peça desligada e o gerente
  const c = await abrirAjustes({ falhas: [{ rota: `GET ${TELA}/ajustes`, status: 500 }] }, 'main');
  ok((await chega(c.page.locator('main'), ['Não consegui ler os ajustes agora. Nada mudou.'])).ok, 'ajustes: os que não vieram dizem isso');
  await botao(c.page.locator('main'), 'Tentar de novo').click();
  ok(await aparece(c.page.locator('#saude-ajustes-titulo')), 'ajustes: e a nova tentativa abre');
  await fim('ajustes que falham', c);
  const e = await abrirAjustes({ ligada: false }, 'main');
  ok((await chega(e.page.locator('main'), ['Estes ajustes não estão abertos para você'])).ok && !e.S.pedidos.includes(`GET ${TELA}/ajustes`), 'ajustes: com a peça desligada, nem pede');
  await fim('ajustes desligados', e);
  const f = await abrir(1280, { S: servidor({ nivel: 'gerente' }), token: GERENTE, caminho: AJUSTES, espera: 'main' });
  ok((await chega(f.page.locator('main'), ['Estes ajustes são do presidente'])).ok && !f.S.pedidos.some((p) => p.includes(TELA)), 'ajustes: o gerente não os abre nem os pede');
  await fim('ajustes do gerente', f);
}

// ── quem saiu ────────────────────────────────────────────────────────────────────────────
async function quemSaiu({ abrir, fim, ok }) {
  const a = await abrir(1280, { S: servidor({ lista: 'lista · com quem saiu', gavetas: ['gaveta · de quem saiu'] }) });
  const { page, S } = a;
  const rota = `POST ${daPessoa('fabio', 'exame')}`;
  const { saida } = { saida: R['lista · com quem saiu'].pede.find((p) => p.fazer === 'saida') };
  ok(!(await botao(page.locator('main'), 'Abrir: Fábio').count()), 'quem saiu: não está mais na lista');
  await botao(quadro(page, 'O que pede você'), `Ver: ${saida.titulo}`).click();
  const g = await aGaveta(page, 'Fábio');
  ok((await chega(g, textosDa(R['gaveta · de quem saiu']))).ok && isDeepStrictEqual(await osNomes(g.getByRole('button')), botoesDa(R['gaveta · de quem saiu'])), 'quem saiu: a gaveta pede só o exame de saída');
  const d = await dialogo(page, g, 'Anotar o exame de saída');
  ok(!(await campo(d, 'Que exame foi').count()) && !(await d.getByText('O próximo fica para').count()), 'exame de saída: é o último, sem outro tipo e sem um próximo');
  await escolha(d, 'Pode trabalhar na função').check();
  await botao(d, 'Guardar').click();
  ok(await levou(S, rota, { dia: HOJE, tipo: 'saida', pode: true, versao: R['gaveta · de quem saiu'].versao }), `exame de saída: vai como o de saída — ${texto(ultimo(S, rota))}`);
  ok((await chega(g, [R['feito · exame de saída'].gaveta.topo.titulo])).ok, 'exame de saída: anotado');
  await fim('quem saiu', a);
}

// ── o que só a própria pessoa confirma: em Tarefas e na página do link ───────────────────
const oBloco = (page) => page.locator('[data-para-confirmar]');
const oItem = (page, i) => page.locator(`[data-confirmar="${i.que}/${i.id}"]`);
async function emTarefas({ abrir, fim, ok }) {
  const [extintor, moedor, bota] = R.minha.itens;
  const naPagina = (campos) => abrir(375, { S: servidor({ nivel: 'execucao', ...campos }), token: EXECUCAO, caminho: '/meu-dia', espera: 'main' });
  const rotaDe = (i) => `POST /minha-saude/${i.que}/${i.id}/confirmar`;
  const a = await naPagina({ minha: 'minha' });
  const { page, S } = a;
  const bloco = oBloco(page);
  const t = await chega(bloco, ['Para você confirmar', 'Confirme só o que for verdade.', ...R.minha.itens.flatMap((i) => [i.titulo, i.texto, ...(i.licao ?? []), i.botao])]);
  ok(t.ok, `Tarefas: o que espera a pessoa, com o texto do extintor inteiro — faltou ${t.faltam.join(' | ')}`);
  await botao(bloco, `Li e entendi: ${extintor.titulo}`).click();
  ok((await levou(S, rotaDe(extintor), {})) && (await chega(bloco.getByRole('status'), ['Extintor e saída: confirmado.'])).ok && (await sumiu(oItem(page, extintor))), 'Tarefas: "Li e entendi" confirma, sem corpo nenhum, e o item sai');
  // a loja desfez a anotação enquanto a tela estava aberta
  S.minha = { itens: [bota] };
  await botao(bloco, `Fiz este treino: ${moedor.titulo}`).click();
  ok((await chega(bloco.getByRole('status'), ['Treino do moedor: não espera mais por você.'])).ok && (await sumiu(oItem(page, moedor))), 'Tarefas: o que não espera mais por ela diz isso, e a lista se atualiza');
  S.falhas.push({ rota: rotaDe(bota), status: 500 });
  await botao(bloco, `Recebi: ${bota.titulo}`).click();
  ok((await chega(oItem(page, bota).getByRole('alert'), ['Não consegui confirmar agora. Tente de novo.'])).ok, 'Tarefas: a que não foi diz no próprio item');
  await botao(bloco, `Recebi: ${bota.titulo}`).click();
  ok((await chega(bloco.getByRole('status'), ['Bota antiderrapante: confirmado.'])).ok && (await sumiu(oItem(page, bota))), 'Tarefas: a última confirmada, com o recado ainda na tela');
  await fim('Tarefas', a);

  // sem nada para confirmar, com a leitura que falha e com a resposta de outro formato: a tela de todos segue como antes
  for (const [nome, campos] of [
    ['sem nada', {}],
    ['com a leitura que falha', { falhas: [{ rota: 'GET /minha-saude', status: 500, sempre: true }] }],
    ['com uma lista vazia no lugar', { falhas: [{ rota: 'GET /minha-saude', status: 200, corpo: [], sempre: true }] }],
  ]) {
    const v = await naPagina(campos);
    await ate(() => v.S.pedidos.includes('GET /minha-saude'));
    await v.page.waitForTimeout(400);
    ok(!(await oBloco(v.page).count()) && (await v.page.getByRole('heading', { name: /Tarefas/ }).count()) > 0, `Tarefas, ${nome}: o bloco não aparece, e a tela está inteira`);
    await fim(`Tarefas, ${nome}`, v);
  }
}
async function aPaginaDoLink({ abrir, fim, ok }) {
  const rotaDaSaude = `GET /publico/trabalhador/${CODIGO}/saude`;
  const naPagina = (campos, codigo = CODIGO) => abrir(375, { S: servidor({ nivel: 'link', ...campos }), token: null, caminho: `/t/${codigo}`, espera: '[data-pagina-do-trabalhador]' });
  const [item] = R['página'].itens;
  const a = await naPagina({ pagina: 'página', falhas: [{ rota: rotaDaSaude, status: 500 }] });
  const { page, S } = a;
  const main = page.locator('main');
  ok((await chega(main, ['Olá, Carla', 'Não consegui ver se há um treino ou um equipamento para você confirmar.'])).ok, 'página do link: a leitura que falha diz isso');
  await botao(main, 'Tentar de novo').click();
  const bloco = oBloco(page);
  ok((await chega(bloco, ['Para você confirmar', item.titulo, item.texto, ...item.licao])).ok, 'página do link: o texto do extintor inteiro, para ler ali');
  await botao(bloco, `Li e entendi: ${item.titulo}`).click();
  const rota = `POST /publico/trabalhador/${CODIGO}/saude/${item.que}/${item.id}/confirmar`;
  ok((await levou(S, rota, {})) && S.envios.at(-1)?.loja === '' && (await chega(bloco.getByRole('status'), ['Extintor e saída: confirmado.'])).ok, 'página do link: ela confirma, sem dizer quem é nem de que loja');
  await fim('página do link', a);
  const b = await naPagina({});
  ok((await chega(b.page.locator('main'), ['Nada para responder agora'])).ok && !(await oBloco(b.page).count()), 'página do link: sem nada, diz isso');
  await fim('página do link, sem nada', b);
  const c = await naPagina({}, 'OutroCodigoQueNaoAbreMaisNada00');
  ok((await chega(c.page.locator('main'), ['Este link venceu'])).ok && !(await oBloco(c.page).count()), 'página do link: o link vencido não mostra nada da pessoa');
  await fim('página do link, vencido', c);
}

// ── o gerente ────────────────────────────────────────────────────────────────────────────
const doGerente = (campos = {}) => servidor({ nivel: 'gerente', ...campos });
async function oGerente({ abrir, fim, ok }) {
  const a = await abrir(1280, { S: doGerente(), token: GERENTE });
  const { page, S } = a;
  const main = page.locator('main');
  const lista = R['lista · gerente'];
  ok((await chega(resumo(page), [`${lista.linhas.length} pessoas`])).ok && !(await main.getByText('Loja Norte').count()), 'gerente: só a equipe da loja dele');
  ok(!(await page.locator('#saude-loja').count()) && !(await elo(main, 'Ajustes').count()), 'gerente: sem o filtro de loja e sem os ajustes');
  ok(!(await main.getByRole('button', { name: /^(Mudar|Dizer o grupo)/ }).count()), 'gerente: vê o que cada função pede, e não muda');
  // de quem é do nível dele, só lê
  let g = await abrirPessoa(page, 'marina');
  const daMarina = R['gavetas · gerente'].marina;
  ok((await chega(g, [daMarina.soLe])).ok && isDeepStrictEqual(await osNomes(g.getByRole('button')), botoesDa(daMarina)), 'gerente: de quem é do nível dele, só lê, e a gaveta diz por quê');
  await page.keyboard.press('Escape');
  await sumiu(g);
  g = await abrirPessoa(page, 'dora');
  ok(isDeepStrictEqual(await osNomes(g.getByRole('button')), botoesDa(R['gavetas · gerente'].dora)), 'gerente: da equipe dele, anota tudo');
  await page.keyboard.press('Escape');
  await sumiu(g);
  await botao(main, 'Preencher as datas').click();
  g = painel(page, 'Preencher as datas');
  await aparece(g.locator('input[type="date"]'));
  ok((await g.locator('input[type="date"]').count()) === R['datas · gerente'].pessoas.length, 'gerente: preenche a data de quem é da loja dele');
  ok(!S.doPresidente.length && !S.envios.length, `gerente: nenhum pedido do que é do presidente — ${[...S.doPresidente, ...S.envios.map((e) => e.rota)].join(' | ')}`);
  await fim('gerente', a);
  const b = await abrir(1280, { S: doGerente({ ligada: false }), token: GERENTE, espera: 'main' });
  ok((await chega(b.page.locator('main'), ['Esta tela não está aberta para você', 'Fale com o presidente da empresa se você precisa ver as datas da sua loja.'])).ok, 'gerente sem a tela: diz com quem falar');
  await fim('gerente sem a tela', b);
}

// ── o menu, com e sem a peça ligada (ERR-213) ────────────────────────────────────────────
async function oMenu({ abrir, fim, ok }) {
  const abrirGrupo = async (page, nome) => {
    const b = page.locator('aside button').filter({ hasText: inteiro(nome) }).first();
    if ((await b.count()) && (await b.getAttribute('aria-expanded')) === 'false') await b.click();
  };
  for (const [nome, S, token, equipe, ajustes] of [
    ['presidente, ligada', servidor(), PRESIDENTE, 1, 1],
    ['presidente, desligada', servidor({ ligada: false }), PRESIDENTE, 0, 0],
    ['gerente, ligada', doGerente(), GERENTE, 1, 0],
    ['gerente, com a tela fechada para ele', doGerente({ noMenu: false }), GERENTE, 0, 0],
    ['supervisão', servidor({ nivel: 'supervisao' }), SUPERVISAO, 0, 0],
  ]) {
    const a = await abrir(1280, { S, token, caminho: '/pessoas', espera: 'main' });
    const { page } = a;
    await ate(() => S.pedidos.some((p) => p.startsWith('GET /modulos/meus')));
    await abrirGrupo(page, 'Pessoas');
    await aparece(page.locator('aside a[href="/pessoas"] >> visible=true'));
    const item = page.locator('aside a[href="/saude-trabalho"] >> visible=true');
    if (equipe) await aparece(item);
    else await page.waitForTimeout(500);
    const n = await item.count();
    ok(n === equipe, `menu, ${nome}: ${equipe ? 'mostra' : 'não mostra'} Pessoas › Saúde e segurança (${n})`);
    await abrirGrupo(page, 'Configurações');
    const doAjuste = page.locator('aside a[href="/config/saude"] >> visible=true');
    if (ajustes) await aparece(doAjuste);
    else await page.waitForTimeout(300);
    ok((await doAjuste.count()) === ajustes, `menu, ${nome}: ${ajustes ? 'mostra' : 'não mostra'} Configurações › Saúde e segurança (${await doAjuste.count()})`);
    ok(!S.pedidos.some((p) => p.includes(TELA)), `menu, ${nome}: a tela de Pessoas não pede nada da peça — ${S.pedidos.filter((p) => p.includes(TELA)).join(' | ')}`);
    await fim(`menu, ${nome}`, a);
  }
}

// ── o layout ─────────────────────────────────────────────────────────────────────────────
const COMPRIDOS = {
  Luana: 'Maria Aparecida da Conceição Vasconcelos', Ana: 'Wanderleia Albuquerque de Figueiredo', 'Auxiliar de cozinha': 'Auxiliar de cozinha e de reposição do estoque',
  'Loja Centro': 'Loja Centro, Rua Marechal Deodoro', 'Clínica da Praça': 'Clínica de Medicina do Trabalho Nossa Senhora da Conceição da Praça',
};
async function oLayout({ abrir, fim, ok, foto, larguras }) {
  const { conferir, esc } = conferencias(ok);
  const guardar = async (page, w, nome) => nome && FOTOS.includes(w) && page.screenshot({ path: foto(`${nome}-${w}.png`) }).catch(() => {});
  /** Mede a tela, com a peça que prova que ela é a que se quer. */
  const aTela = async (page, w, nome, peca, daFoto) => {
    await conferir(page, `${w}px ${nome}`, peca, 'main');
    await guardar(page, w, daFoto);
  };
  /** Abre o diálogo por um botão, mede e fecha com Esc: a peça de baixo continua. */
  const medirDialogo = async (page, w, onde, deBaixo, toque, titulo, { arrumar, nome, espera } = {}) => {
    const d = await dialogo(page, onde, toque, titulo);
    if (espera) await aparece(d.locator(espera));
    await arrumar?.(d);
    await conferir(page, `${w}px "${titulo ?? toque}"`, d);
    await guardar(page, w, nome);
    await esc(page, d, deBaixo, `${w}px "${titulo ?? toque}"`);
  };
  const comFoto = (rotulo) => (d) => campo(d, rotulo).setInputFiles({ ...FOTO, name: 'foto-da-lista-assinada-do-treino-do-moedor-de-carne.jpg' });

  /** O que muda de arranjo, em todas as larguras: a lista, a gaveta cheia e os campos em duas colunas. */
  const emTodas = async (w) => {
    const a = await abrir(w);
    const { page } = a;
    const main = page.locator('main');
    await chega(resumo(page), ['18 pessoas']);
    await aTela(page, w, 'lista', page.locator(TITULO), 'saude-lista');
    const g = await abrirPessoa(page, 'ana');
    await conferir(page, `${w}px gaveta de Ana`, g);
    await guardar(page, w, 'saude-gaveta');
    await medirDialogo(page, w, g, g, 'Entregar a nova', 'Entregar equipamento');
    await page.keyboard.press('Escape');
    await sumiu(g);
    await medirDialogo(page, w, main, page.locator(TITULO), 'Preencher as datas', undefined, { espera: 'input[type="date"]', nome: 'saude-datas' });
    await medirDialogo(page, w, main, page.locator(TITULO), 'Dizer o grupo de cada função', 'O grupo de cada função', { espera: 'summary', arrumar: (d) => d.locator('summary').click() });
    ok(!a.S.envios.length, `${w}px: abrir e fechar as peças não grava nada — ${a.S.envios.map((e) => e.rota).join(' | ')}`);
    await fim(`${w}px`, a);
    const b = await abrir(w, { caminho: AJUSTES, espera: '#saude-ajustes-titulo' });
    await b.page.locator(AJUSTE('avisar')).selectOption('15');
    await chega(b.page.locator('main'), ['1 alteração ainda não salva']);
    await aTela(b.page, w, 'ajustes', b.page.locator('#saude-ajustes-titulo'), 'saude-ajustes');
    await fim(`${w}px ajustes`, b);
  };

  /** Cada gaveta e cada diálogo aberto, com nomes compridos. */
  const cadaPeca = async (w) => {
    const compridos = servidor({ trocas: COMPRIDOS });
    let a = await abrir(w, { S: compridos });
    let { page } = a;
    let main = page.locator('main');
    await chega(resumo(page), ['18 pessoas']);
    await aTela(page, w, 'lista, nomes compridos', page.locator(TITULO));
    for (const apelido of Object.keys(R.gavetas)) {
      const g = await abrirPessoa(page, apelido, COMPRIDOS[R.gavetas[apelido].nome]);
      await conferir(page, `${w}px gaveta ${apelido}, nomes compridos`, g);
      if (apelido === 'luana') {
        await medirDialogo(page, w, g, g, 'Mandar: Extintor e saída', 'O treino do extintor');
        await medirDialogo(page, w, g, g, 'Alguém ensinou: Extintor e saída', 'Registrar o treino', { arrumar: comFoto('Foto da lista assinada (opcional)') });
        await medirDialogo(page, w, g, g, 'Precisa trocar: Bota antiderrapante', 'Precisa trocar');
      }
      if (apelido === 'rafael') {
        await medirDialogo(page, w, g, g, 'Vai mudar de função', undefined, { arrumar: (d) => campo(d, 'Função nova').selectOption({ label: 'Copeira' }) });
        await medirDialogo(page, w, g, g, 'Guardar a foto da lista: Moedor de carne', 'A foto do papel assinado', { arrumar: comFoto('Lista assinada') });
      }
      if (apelido === 'dora') {
        await medirDialogo(page, w, g, g, 'Anotar o exame', undefined, { arrumar: (d) => escolha(d, 'Pode trabalhar na função').check() });
        await medirDialogo(page, w, g, g, 'Desfazer: Exame de rotina', 'Desfazer esta anotação?');
      }
      if (apelido === 'caique') await medirDialogo(page, w, g, g, 'Marcar o exame', undefined, { espera: '[data-mensagem]' });
      await page.keyboard.press('Escape');
      await sumiu(g);
    }
    // o que um grupo pede, com o erro do prazo e da peça, e a pergunta de quem sai sem salvar
    let d = await dialogo(page, main, 'Mudar: Caixa e salão', 'Caixa e salão');
    await campo(d, 'De quantos em quantos meses é o exame').fill('36');
    await campo(d, 'Outra peça').fill('?');
    await botao(d, 'Acrescentar').click();
    await conferir(page, `${w}px "Caixa e salão"`, d);
    await page.keyboard.press('Escape');
    await conferir(page, `${w}px "Sair sem salvar?"`, alerta(page, 'Sair sem salvar?'));
    await botao(alerta(page, 'Sair sem salvar?'), 'Sair sem salvar').click();
    ok(await sumiu(d), `${w}px "Sair sem salvar?": sai sem gravar`);
    // a mensagem à clínica, e o que falta depois dela
    await botao(main, `Marcar: ${doExameDaDupla}`).click();
    d = painel(page, 'Marcar o exame');
    await aparece(d.locator('[data-mensagem]'));
    await conferir(page, `${w}px "Marcar o exame"`, d);
    await guardar(page, w, 'saude-clinica');
    await aFrase(d).fill('enviar 1');
    await botao(d, 'Mandar').click();
    const pronta = painel(page, 'Falta apertar enviar');
    await botao(pronta, 'Fechar').last().click();
    await chega(pronta, ['A conversa ainda não abriu']);
    await conferir(page, `${w}px "Falta apertar enviar"`, pronta);
    await fim(`${w}px nomes compridos`, a);

    // a clínica de cada loja
    a = await abrir(w, { S: servidor({ trocas: COMPRIDOS }), caminho: AJUSTES, espera: '#saude-ajustes-titulo' });
    ({ page } = a);
    main = page.locator('main');
    await botao(main, 'Dizer qual é a clínica: Loja Norte').click();
    d = painel(page, 'A clínica dos exames');
    await campo(d, 'Nome da clínica').fill('Clínica do Norte');
    await conferir(page, `${w}px "A clínica dos exames"`, d);
    await fim(`${w}px clínica`, a);

    // a mudança anotada, quem saiu, Tarefas, a página do link, o gerente e os estados
    for (const [nome, opcoes, peca, daFoto] of [
      ['Tarefas', { S: servidor({ nivel: 'execucao', minha: 'minha' }), token: EXECUCAO, caminho: '/meu-dia', espera: '[data-para-confirmar]' }, (p) => oBloco(p)],
      ['página do link', { S: servidor({ nivel: 'link', pagina: 'página' }), token: null, caminho: `/t/${CODIGO}`, espera: '[data-para-confirmar]' }, (p) => oBloco(p), 'saude-pagina-do-link'],
      ['gerente', { S: doGerente(), token: GERENTE }, (p) => p.locator(TITULO)],
      ['com quem saiu', { S: servidor({ lista: 'lista · com quem saiu' }) }, (p) => p.locator(TITULO)],
      ['primeira vez', { S: servidor({ lista: 'lista · primeira vez', datas: 'datas · primeira vez' }) }, (p) => p.getByText('Nenhuma data de exame ainda')],
      ['com erro', { S: servidor({ falhas: [{ rota: `GET ${TELA}`, status: 500, sempre: true }] }), espera: 'main' }, (p) => p.getByText('Não consegui carregar a equipe agora.')],
      ['desligada', { S: servidor({ ligada: false }), espera: 'main' }, (p) => p.getByText('Esta tela não está aberta para você')],
    ]) {
      const v = await abrir(w, opcoes);
      await aTela(v.page, w, nome, peca(v.page).first(), daFoto);
      await fim(`${w}px ${nome}`, v);
    }
  };
  for (const w of larguras) {
    await emTodas(w).catch((e) => ok(false, `${w}px: a largura parou — ${umaLinha(e?.message ?? e, 420)}`));
    if ([320, 375, 768, 1280].includes(w)) await cadaPeca(w).catch((e) => ok(false, `${w}px, cada peça: a largura parou — ${umaLinha(e?.message ?? e, 420)}`));
  }

  // trocar de largura com o diálogo aberto não o fecha (ERR-347)
  const a = await abrir(1440);
  const { page } = a;
  const g = await abrirPessoa(page, 'teo');
  const d = await dialogo(page, g, 'Registrar outro treino', 'Registrar o treino');
  await campo(d, 'Quem ensinou').fill('Rafael');
  for (const w of [375, 1440, 320]) {
    await page.setViewportSize({ width: w, height: 900 });
    await ate(() => page.evaluate((x) => window.innerWidth === x, w));
    await page.waitForTimeout(400);
    ok((await d.isVisible()) && (await campo(d, 'Quem ensinou').inputValue()) === 'Rafael', `de 1440 para ${w}px: o diálogo continua aberto, com o que foi digitado`);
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
  const a = await abrir(1720);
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
  ok(viradas.length > 0, `virada: a tabela vira cartões (em ${viradas.join(', ') || 'nenhuma largura'})`);
  ok(!rolaram.length, `virada: em volta da mudança, 1 px por vez, nenhuma barra ${rolaram.slice(0, 5).join(' | ')}`);
  await fim('virada', a);
}

export default async function roteiroDaSaude({ nav, base, ok, foto, larguras }) {
  /** Abre a página com a API simulada e o relógio parado no dia do exemplo. `S` guarda o que a tela pediu. `token` nulo: sem entrar. */
  async function abrir(w, { S = servidor(), token = PRESIDENTE, caminho = TELA, espera = TITULO } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await comALojaEscolhida(ctx, CENTRO);
    if (token) await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), token);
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
    ok(!S.desconhecidos.length, `${r}: nenhuma chamada sem resposta gravada${S.desconhecidos.length ? ` — ${umaLinha(S.desconhecidos.join(' | '), 400)}` : ''}`);
    await ctx.close();
  }
  const pecas = { abrir, fim, ok, foto, larguras };
  const so = (process.env.ROTEIRO_SO ?? '').split(',').filter(Boolean);
  // O bloco que para vira falha dele e não esconde os outros.
  for (const bloco of [aSimulacao, aLista, osEstados, asGavetas, oExame, aMudanca, osTreinos, oEquipamento, aClinica, asDatas, osGrupos, osAjustes, quemSaiu, emTarefas, aPaginaDoLink, oGerente, oMenu, aVirada, oLayout]) {
    if (so.length && !so.includes(bloco.name)) continue;
    await bloco(pecas).catch((e) => ok(false, `${bloco.name}: o bloco parou — ${umaLinha(e?.message ?? e, 420)}`));
  }
}
