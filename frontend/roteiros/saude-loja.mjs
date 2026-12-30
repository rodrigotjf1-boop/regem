// Roteiro da parte LOJA da saúde e segurança do trabalho (mig 642; protótipo `mockups/regem-saude-e-seguranca.html`, "A loja"), contra o app
// buildado, com o servidor simulado de `saude-loja-simulada.mjs`: cada resposta é a que a porta devolveu num banco de teste (ERR-1919), e cada
// gravação só é aceita com o corpo que a porta recebeu.
// - Pessoas › Saúde e segurança › Loja: o que a loja precisa ter, as ações do programa de riscos e "Quando a equipe cresce", na ordem e com as
//   palavras do servidor; a gaveta de CADA item das duas lojas, com os botões e os links dele; trocar de loja; o endereço de um aviso;
// - carregando, erro, releitura que falha, primeira vez, com 51 pessoas, a loja que não é de quem abriu, o gerente e a peça desligada;
// - o programa de riscos (o dia, a saúde mental e o papel), as ações com dono, data e foto, e o que não cabe nelas; a pessoa da prevenção com o
//   PIN, o treino de 12 horas e a confirmação; o treino da máquina, o texto que promete pressa, a foto da saída, a vistoria, o mural e a câmara;
// - o que mudou no meio, a resposta que se perdeu e o botão que não deu; os ajustes da loja, do acidente e do canal de denúncia;
// - o que só a própria pessoa confirma: a nomeação, na página do link, e o aviso do mural, em Tarefas;
// - o layout: nas 16 larguras, o que muda de arranjo; em quatro, CADA gaveta e CADA diálogo aberto, com nomes compridos (V45).
// `ROTEIRO_SO=oPrograma,asAcoes`: só esses blocos (para acertar uma tela).
import { isDeepStrictEqual } from 'node:util';
import { ate, avisou, chega, semAvisos, sumiu } from './medidas.mjs';
import {
  abertura, AJUSTES, aparece, botao, botoesDaLinha, campo, CHAVE, chegaram, DA_REDE, dia, dialogo, elo, emCadaLargura, emOutraAba, envios, escolha, FOTO, guardarOCopiado, inteiro, levou,
  limpo, medidor, oCopiado, osNomes, painel, quadro, rodarBlocos, semEspera, TELA, texto, trocarDeLargura, ultimo,
} from './saude-comum.mjs';
import { NA_LOJA, NOVA, PIN, R, servidor } from './saude-loja-simulada.mjs';
import { CENTRO, CODIGO, EXECUCAO, GERENTE, HOJE, NORTE } from './saude-trabalho-simulada.mjs';

const PARTE = `${TELA}?parte=loja`;
const TITULO = '#saude-loja-titulo';
const CORPO = '#saude-item-corpo';
const LOJA = `GET ${TELA}/loja`;
const NAO_ABRIU = 'Não consegui abrir a loja agora. Nada mudou.';
const [aCentro, aNorte, aNova] = [R.loja, R['loja · norte'], R['loja · primeira vez']];
/** Uma loja que não é de quem abriu. */
const DE_OUTRA = '00000000-0000-4000-8000-0000000000ff';

/** As leituras da loja, sem o PIN nem as fotos, e as da equipe. */
const leituras = (S) => S.pedidos.filter((p) => /^GET \/saude-trabalho\/loja(\?|$)/.test(p));
const daEquipe = (S) => S.pedidos.filter((p) => /^GET \/saude-trabalho(\?|$)/.test(p));
const naLoja = (acao, loja = CENTRO) => `POST ${TELA}/loja/${loja}/${acao}`;
const itemDe = (l, chave) => l.itens.find((i) => i.chave === chave);
/** O alvo de um botão do servidor, no pé ou numa linha do item. */
const alvoDe = (i, fazer) => [...i.gaveta.pe, ...i.gaveta.partes.flatMap((p) => p.linhas.flatMap((l) => l.botoes))].find((b) => b.fazer === fazer)?.alvo;
/** Abre a gaveta de um item, como ele está na loja `l`. */
async function abrirItem(page, l, chave, nome = itemDe(l, chave).nome) {
  await botao(page.locator('main'), `Ver: ${nome}`).click();
  const g = painel(page, nome);
  await g.locator(CORPO).waitFor();
  return g;
}
/** Fecha a gaveta com o Esc. */
const fechar = async (page, g) => {
  await page.keyboard.press('Escape');
  return sumiu(g);
};
/** Gravou: o aviso do servidor aparece, e o diálogo fecha. */
async function gravou(ok, page, nome, d, r) {
  ok((await avisou(page, R[nome].feito)) && (!d || (await sumiu(d))), `${r}: "${R[nome].feito}"${d ? ', e o diálogo fecha' : ''}`);
  await semAvisos(page);
}

// ── a loja, como o servidor mandou ───────────────────────────────────────────────────────
const daLinha = (l) => [l.titulo, l.texto, l.selo?.texto].filter(Boolean);
async function aLojaInteira(ok, page, l, r) {
  const main = page.locator('main');
  const falta = [];
  const tem = async (onde, trechos, de) => {
    const t = await chega(onde, trechos.filter(Boolean), 4000);
    if (!t.ok) falta.push(`${de}: ${t.faltam.join(' | ')}`);
  };
  await tem(page.locator(TITULO), [l.loja.nome], 'título');
  await tem(page.locator(`[data-loja="${l.loja.id}"]`), [l.faixa.titulo, l.faixa.texto], 'faixa');
  const precisa = quadro(page, 'O que a loja precisa ter').locator('li[data-linha]');
  const chaves = await precisa.evaluateAll((els) => els.map((e) => e.getAttribute('data-linha')));
  for (const [i, x] of l.itens.entries()) await tem(precisa.nth(i), [x.nome, x.sub, x.selo], x.chave);
  const acoes = quadro(page, 'As ações do programa de riscos');
  await tem(acoes, [l.acoes.conta, ...l.acoes.linhas.flatMap(daLinha)], 'ações');
  const cresce = quadro(page, 'Quando a equipe cresce');
  await tem(cresce, [l.cresce.texto, ...l.cresce.linhas.flatMap(daLinha), l.cresce.dica, l.cresce.fonte?.nome], 'a equipe cresce');
  const toques = await osNomes(main.locator('[data-loja]').getByRole('button'));
  const devem = [...l.itens.map((x) => `Ver: ${x.nome}`), ...l.acoes.linhas.flatMap(botoesDaLinha), ...(l.acoes.nova ? [l.acoes.nova.rotulo] : []), ...l.cresce.linhas.flatMap(botoesDaLinha)];
  ok(!falta.length && isDeepStrictEqual(chaves, l.itens.map((x) => x.chave)), `${r}: os itens na ordem do servidor, com as frases dele — ${chaves.join(', ')}; faltou ${falta.join(' / ')}`);
  ok(isDeepStrictEqual(toques, devem), `${r}: e os botões dele — ${toques.join(' | ')}`);
}

/** O que a gaveta de um item diz. */
const textosDa = (i, loja) =>
  [
    loja, i.gaveta.topo.titulo, i.gaveta.topo.texto,
    ...i.gaveta.partes.flatMap((p) => [
      p.titulo, p.frase && `"${p.frase.texto}"`, p.frase?.sub, ...p.dados.flatMap((d) => [d.rotulo, d.valor, d.sub]), ...p.linhas.flatMap(daLinha), ...p.pontos, p.dica,
      p.fonte && `A regra: ${p.fonte.nome}`,
    ]),
  ].filter(Boolean);
/** O que há para tocar, na ordem da tela. O link da lei abre em outra aba e fica de fora. */
const paraTocar = (g) => g.locator('button, a[href]:not([target])');
const tocaveisDa = (i) => ['Fechar', ...i.gaveta.partes.flatMap((p) => p.linhas.flatMap(botoesDaLinha)), 'Fechar', ...i.gaveta.pe.map((b) => b.rotulo)];
/** O botão que leva a outra tela do Regem é um link. */
const ROTA = { abrir_papel: (b) => `/vencimentos?papel=${b.alvo}`, abrir_aparelhos: () => '/manutencao?parte=aparelhos', abrir_documento: () => '/docs', abrir_texto: (b) => b.alvo };
const linksDa = (i) =>
  [...i.gaveta.partes.flatMap((p) => p.linhas.flatMap((l) => l.botoes.map((b) => [`${b.rotulo}: ${l.titulo}`, b]))), ...i.gaveta.pe.map((b) => [b.rotulo, b])]
    .filter(([, b]) => ROTA[b.fazer])
    .map(([nome, b]) => `${nome} → ${ROTA[b.fazer](b)}`);
async function aGavetaInteira(ok, g, i, loja, r) {
  const t = await chega(g, textosDa(i, loja), 4000);
  const tem = await osNomes(paraTocar(g));
  const links = await g.locator('a[href]:not([target])').evaluateAll((els) => els.map((e) => `${e.getAttribute('aria-label') ?? e.textContent.trim()} → ${e.getAttribute('href')}`));
  ok(t.ok, `${r}: os textos do servidor — faltou ${t.faltam.join(' | ')}`);
  ok(isDeepStrictEqual(tem, tocaveisDa(i)) && isDeepStrictEqual(links, linksDa(i)), `${r}: os botões e os links dele — ${tem.join(' | ')}; ${links.join(' | ')}`);
}

async function aLoja({ abrir, fim, ok }) {
  for (const w of [1280, 375]) {
    const a = await abrir(w);
    const { page, S } = a;
    const r = `${w}px loja`;
    const main = page.locator('main');
    await aLojaInteira(ok, page, aCentro, r);
    ok(leituras(S).join('|') === LOJA && !daEquipe(S).length, `${r}: lê a loja uma vez, sem consulta, e a equipe não é lida — ${leituras(S).join(' | ')}; ${daEquipe(S).join(' | ')}`);
    const partes = main.locator('[aria-label="Partes de Saúde e segurança"]').getByRole('button');
    ok(isDeepStrictEqual(await osNomes(partes), ['Equipe', 'Loja', 'Acidentes']) && (await botao(main, 'Loja').getAttribute('aria-pressed')) === 'true', `${r}: a barra das partes, com a Loja marcada`);

    // a outra loja
    ok(isDeepStrictEqual((await page.locator('#saude-qual-loja option').allTextContents()).map(limpo), aCentro.lojas.map((x) => x.nome)), `${r}: a escolha traz só as lojas, sem uma opção em branco`);
    await page.locator('#saude-qual-loja').selectOption(NORTE);
    await aLojaInteira(ok, page, aNorte, `${w}px loja Norte`);
    ok(leituras(S).at(-1) === `${LOJA}?loja=${NORTE}` && leituras(S).length === 2, `${r}: a loja escolhida vai ao servidor — ${leituras(S).join(' | ')}`);

    // a Equipe entra no lugar, com o endereço limpo, e o filtro dela espera a volta
    await botao(main, 'Equipe').click();
    ok((await aparece(page.locator('#saude-titulo'))) && new URL(page.url()).search === '' && !(await page.locator(TITULO).count()), `${r}: a Equipe abre no lugar da Loja, com o endereço limpo — ${page.url()}`);
    await page.locator('#saude-busca').fill('dora');
    await botao(main, 'Loja').click();
    ok((await aparece(page.locator(TITULO))) && new URL(page.url()).search === '?parte=loja' && !(await page.locator('#saude-titulo').isVisible()), `${r}: e a Loja volta, com o endereço dela — ${page.url()}`);
    await botao(main, 'Equipe').click();
    ok((await page.locator('#saude-busca').inputValue()) === 'dora', `${r}: a busca da Equipe continua como estava`);
    await fim(r, a);
  }

  // o endereço de um aviso abre a loja dele
  const a = await abrir(1280, { caminho: `${PARTE}&loja=${NORTE}` });
  await aLojaInteira(ok, a.page, aNorte, 'o endereço com a loja');
  ok(leituras(a.S).join('|') === `${LOJA}?loja=${NORTE}`, `o endereço com a loja: lê só ela — ${leituras(a.S).join(' | ')}`);
  await fim('o endereço com a loja', a);
  // a loja que não é de quem abriu: fica a dele
  const b = await abrir(1280, { caminho: `${PARTE}&loja=${DE_OUTRA}` });
  await aLojaInteira(ok, b.page, aCentro, 'o endereço da loja de outra empresa');
  ok(leituras(b.S).join('|') === `${LOJA}?loja=${DE_OUTRA}|${LOJA}`, `o endereço da loja de outra empresa: não abre, e fica a dele — ${leituras(b.S).join(' | ')}`);
  await fim('o endereço da loja de outra empresa', b);
}

async function asGavetas({ abrir, fim, ok }) {
  for (const [nome, l] of [['Centro', aCentro], ['Norte', aNorte]]) {
    const a = await abrir(1280, { caminho: `${PARTE}&loja=${l.loja.id}` });
    const { page } = a;
    for (const i of l.itens) {
      const g = await abrirItem(page, l, i.chave);
      await aGavetaInteira(ok, g, i, l.loja.nome, `gaveta, ${nome}, ${i.nome}`);
      ok(await fechar(page, g), `gaveta, ${nome}, ${i.nome}: o Esc fecha`);
    }
    ok(!a.S.envios.length, `gavetas da ${nome}: abrir e fechar não grava nada`);
    await fim(`gavetas da ${nome}`, a);
  }
}

// ── os estados ─────────────────────────────────────────────────────────────────────────
async function osEstados({ abrir, fim, ok }) {
  const noMain = (page, trechos) => chega(page.locator('main'), trechos);
  const a = await abrir(1280, { S: servidor({ atrasos: { [LOJA]: 1500 }, falhas: [{ rota: LOJA, status: 500 }] }), espera: 'main' });
  const { page, S } = a;
  const main = page.locator('main');
  ok((await noMain(page, ['Carregando a loja…'])).ok, 'estados: "Carregando a loja…" enquanto ela não vem');
  ok((await noMain(page, [NAO_ABRIU])).ok, 'estados: a loja que não veio diz isso');
  await botao(main, 'Tentar de novo').click();
  await aLojaInteira(ok, page, aCentro, 'estados, a nova tentativa');
  // a outra loja que não veio: nada da primeira fica como se fosse dela, e a escolha continua na tela
  S.falhas.push({ rota: LOJA, status: 503 });
  await page.locator('#saude-qual-loja').selectOption(NORTE);
  ok((await noMain(page, [NAO_ABRIU])).ok && !(await main.locator('[data-loja]').count()), 'estados: com a outra loja que falhou, a de antes não fica como se fosse ela');
  ok((await page.locator('#saude-qual-loja').inputValue()) === NORTE, 'estados: e a loja escolhida continua escolhida');
  await botao(main, 'Tentar de novo').click();
  ok((await chega(page.locator(TITULO), ['Loja Norte'])).ok, 'estados: a nova tentativa lê a loja escolhida');
  await fim('estados', a);

  // o treino gravado, e a releitura que falhou: fica a loja de antes, com o aviso
  const b = await abrir(1280);
  const g = await abrirItem(b.page, aCentro, 'maquina:moedor');
  const d = await dialogo(b.page, g, 'Registrar o treino');
  await campo(d, 'Quem ensinou').fill('Rafael');
  b.S.falhas.push({ rota: LOJA, status: 503 });
  await botao(d, 'Guardar').click();
  await avisou(b.page, R['feito · treino da máquina'].feito);
  await fechar(b.page, g);
  ok((await noMain(b.page, ['O que está aqui é da leitura de antes.', itemDe(aCentro, 'maquina:moedor').sub])).ok, 'estados: a releitura que falhou guarda a loja de antes, com o aviso');
  await botao(b.page.locator('main'), 'Tentar de novo').click();
  ok((await sumiu(b.page.getByText('O que está aqui é da leitura de antes.'))) && (await noMain(b.page, [itemDe(R['loja · depois do treino'], 'maquina:moedor').sub])).ok, 'estados: e o aviso sai quando a leitura volta');
  await fim('estados, a releitura', b);

  // a loja sem nada anotado, e a que tem 51 pessoas
  for (const nome of ['loja · primeira vez', 'loja · com 51 pessoas']) {
    const v = await abrir(1280, { S: servidor({ lojas: { [NOVA]: nome } }) });
    await aLojaInteira(ok, v.page, R[nome], `estados, ${nome}`);
    for (const i of R[nome].itens) {
      const x = await abrirItem(v.page, R[nome], i.chave);
      await aGavetaInteira(ok, x, i, R[nome].loja.nome, `estados, ${nome}, ${i.nome}`);
      await fechar(v.page, x);
    }
    await fim(`estados, ${nome}`, v);
  }
  const e = await abrir(1280, { S: servidor({ ligada: false }), espera: 'main' });
  ok((await noMain(e.page, ['Esta tela não está aberta para você'])).ok && !leituras(e.S).length, 'estados, desligada: a loja nem é pedida');
  await fim('estados, desligada', e);
}

async function oGerente({ abrir, fim, ok }) {
  const l = R['loja · gerente'];
  const a = await abrir(1280, { S: servidor({ nivel: 'gerente' }), token: GERENTE });
  const { page, S } = a;
  const main = page.locator('main');
  await aLojaInteira(ok, page, l, 'gerente');
  ok(!(await page.locator('#saude-qual-loja').count()) && !(await elo(main, 'Ajustes').count()), 'gerente: sem escolher a loja e sem os ajustes');
  let g = await abrirItem(page, l, 'moto');
  await aGavetaInteira(ok, g, itemDe(l, 'moto'), l.loja.nome, 'gerente, o texto segurado');
  ok(!(await g.getByRole('button', { name: /^Publicar assim mesmo/ }).count()), 'gerente: só o presidente libera o texto que promete pressa');
  await fechar(page, g);
  // quem é do nível dele não aparece para nomear nem para o treino
  g = await abrirItem(page, l, 'nomeacao');
  let d = await dialogo(page, g, 'Renovar a nomeação');
  const nomes = (x) => x.locator('option').allTextContents();
  const dele = ['Escolha a pessoa', ...l.dialogos.pessoas.filter((p) => p.anota).map((p) => p.nome)];
  ok(isDeepStrictEqual(await nomes(campo(d, 'Quem')), dele) && !dele.includes('Marina'), `gerente: só nomeia quem é da equipe dele — ${(await nomes(campo(d, 'Quem'))).join(', ')}`);
  await fechar(page, d);
  await fechar(page, g);
  g = await abrirItem(page, l, 'maquina:moedor');
  d = await dialogo(page, g, 'Registrar o treino');
  ok(isDeepStrictEqual(await nomes(campo(d, 'Quem fez')), dele), 'gerente: e só anota o treino de quem é da equipe dele');
  ok(!S.doPresidente.length && !S.envios.length, `gerente: nenhum pedido do que é do presidente — ${[...S.doPresidente, ...S.envios.map((e) => e.rota)].join(' | ')}`);
  await fim('gerente', a);
}

// ── o programa de riscos ─────────────────────────────────────────────────────────────────
async function oPrograma({ abrir, fim, ok }) {
  const a = await abrir(1280);
  const { page, S } = a;
  await guardarOCopiado(page);
  const g = await abrirItem(page, aCentro, 'programa');
  // o recado a quem fez o programa: a pessoa confere, muda e copia, e nada vai ao servidor
  const { escrever, revisto } = aCentro.dialogos;
  let d = await dialogo(page, g, 'Escrever a quem fez', escrever.titulo);
  const oTexto = campo(d, 'O texto');
  ok((await oTexto.inputValue()) === escrever.texto && (await chega(d, ['Você confere e manda.'])).ok, 'recado: o texto pronto, com o que mudou na loja');
  await oTexto.fill(`${escrever.texto}\nObrigada.`);
  await botao(d, 'Copiar').click();
  ok((await avisou(page, 'Texto copiado.')) && (await oCopiado(page)) === `${escrever.texto}\nObrigada.` && !S.envios.length, 'recado: copia o que está escrito, e nada vai ao servidor');
  await semAvisos(page);
  ok((await fechar(page, d)) && (await g.isVisible()), 'recado: o Esc fecha só ele');

  // "Já foi revisto": o dia do papel, a parte da saúde mental e o arquivo
  const rota = naLoja('programa');
  d = await dialogo(page, g, 'Já foi revisto', 'O programa de riscos');
  const oDia = campo(d, 'Dia em que ele foi feito');
  ok((await oDia.inputValue()) === '' && (await semEspera(botao(d, 'Guardar'))) && !(await d.getByRole('radio', { checked: true }).count()), 'programa: o dia e a resposta nascem em branco: estão no papel');
  ok((await chega(d, ['Loja Centro', 'O dia está no próprio papel.', `De ${dia(revisto.de)} a ${dia(revisto.ate)}.`, 'Foto ou PDF do programa (opcional)'])).ok, 'programa: de que loja é, e que o arquivo ajuda');
  await oDia.fill('2027-02-24');
  await escolha(d, 'Está nele').check();
  ok(await semEspera(botao(d, 'Guardar')), 'programa: um dia que ainda não chegou não serve');
  await oDia.fill('2027-02-22');
  await campo(d, 'Foto ou PDF do programa (opcional)').setInputFiles({ ...FOTO, name: 'planilha.xlsx', mimeType: 'application/vnd.ms-excel' });
  ok((await chega(d, ['Este arquivo não é uma foto nem um PDF.'])).ok, 'programa: o arquivo que não serve é recusado antes de ir');
  await campo(d, 'Foto ou PDF do programa (opcional)').setInputFiles(FOTO);
  // a resposta se perde: a nova tentativa leva a mesma chave, e nada grava duas vezes
  S.falhas.push({ rota, semRede: true, aplica: true });
  await botao(d, 'Guardar').click();
  ok((await chega(d.getByRole('alert'), [DA_REDE])).ok, 'programa: a resposta que se perdeu diz isso, com o que foi escrito ainda na tela');
  const chave = ultimo(S, rota)?.pedido;
  await botao(d, 'Guardar').click();
  ok(await levou(S, rota, { feitoEm: '2027-02-22', saudeMental: 'sim', versao: aCentro.versao }), `programa: vai o dia e a resposta — ${texto(ultimo(S, rota))}`);
  ok((await chegaram(S, rota, 2)) && S.arquivo?.nome === FOTO.name && CHAVE.test(chave) && ultimo(S, rota).pedido === chave, 'programa: com o arquivo, e a nova tentativa leva a mesma chave');
  await gravou(ok, page, 'feito · programa', d, 'programa');
  const revista = R['feito · programa'].loja;
  await aGavetaInteira(ok, g, itemDe(revista, 'programa'), 'Loja Centro', 'programa, depois de revisto');

  // com um papel já guardado, o novo entra no lugar dele: o arquivo é obrigatório
  d = await dialogo(page, g, 'Já foi revisto', 'O programa de riscos');
  await campo(d, 'Dia em que ele foi feito').fill(HOJE);
  await escolha(d, 'Não sei').check();
  ok((await chega(d, ['O papel entra em Vencimentos no lugar do anterior.'])).ok && !(await d.getByText('Foto ou PDF do programa (opcional)').count()) && (await semEspera(botao(d, 'Guardar'))), 'programa: com um papel já guardado, a revisão pede o arquivo');
  await campo(d, 'Foto ou PDF do programa').setInputFiles(FOTO);
  // outra pessoa mudou a loja no meio: nada grava, e a tela mostra a de agora, ainda com a escolha das lojas
  S.lojas[CENTRO] = structuredClone({ ...aCentro, versao: '0123456789abcdef01234567' });
  await botao(d, 'Guardar').click();
  ok((await avisou(page, R['recusa · loja mudou'].corpo.message)) && (await sumiu(d)), 'programa: o que mudou no meio não grava, e o diálogo fecha');
  await semAvisos(page);
  ok((await chega(g, [itemDe(aCentro, 'programa').gaveta.topo.titulo])).ok && (await page.locator('#saude-qual-loja option').count()) === aCentro.lojas.length, 'programa: a gaveta mostra a loja de agora, e a escolha das lojas continua');

  // anotei errado
  S.lojas[CENTRO] = structuredClone(revista);
  await fechar(page, g);
  await botao(page.locator('main'), 'Equipe').click();
  await botao(page.locator('main'), 'Loja').click();
  await chega(page.locator('main'), [itemDe(revista, 'programa').sub]);
  const g2 = await abrirItem(page, revista, 'programa');
  d = await dialogo(page, g2, 'Anotei errado', 'Desfazer esta anotação?');
  ok((await chega(d, ['Programa de riscos', itemDe(revista, 'programa').sub, 'O papel continua em Vencimentos.'])).ok, 'desfazer: diz o que sai e o que fica');
  await botao(d, 'Desfazer').click();
  ok(await levou(S, naLoja(`programa/${alvoDe(itemDe(revista, 'programa'), 'desfazer_programa')}/desfazer`), {}), 'desfazer: vai a anotação que estava na tela, sem mais nada');
  await gravou(ok, page, 'desfeito · programa', d, 'desfazer');
  await fechar(page, g2);
  await aLojaInteira(ok, page, R['desfeito · programa'].loja, 'desfazer, a loja');
  await fim('programa', a);
}

// ── as ações do programa ─────────────────────────────────────────────────────────────────
async function asAcoes({ abrir, fim, ok }) {
  const a = await abrir(1280);
  const { page, S } = a;
  const rota = naLoja('acoes');
  const acoes = quadro(page, 'As ações do programa de riscos');
  let d = await dialogo(page, acoes, 'Anotar uma ação');
  const oQue = campo(d, 'O que falta fazer');
  const { pessoas, acao: janela } = aCentro.dialogos;
  ok(isDeepStrictEqual(await campo(d, 'Quem cuida').locator('option').allTextContents(), ['Escolha a pessoa', ...pessoas.map((p) => p.nome)]), 'ação: cuida alguém da equipe da loja');
  await oQue.fill('Ver o atestado dela');
  await campo(d, 'Quem cuida').selectOption(NA_LOJA['Téo']);
  ok(await semEspera(botao(d, 'Guardar')), 'ação: sem a data, não dá para guardar');
  await campo(d, 'Até quando').fill('2027-02-20');
  ok((await chega(d, [`De ${dia(janela.de)} a ${dia(janela.ate)}.`])).ok && (await semEspera(botao(d, 'Guardar'))), 'ação: a data é de hoje em diante');
  await campo(d, 'Até quando').fill('2027-03-10');
  await botao(d, 'Guardar').click();
  // o que o médico disse não entra: a palavra aparece embaixo do campo, e só ali
  ok((await chega(d, ['Tire "atestado" daqui.', R['recusa · não cabe na ação'].corpo.message])).ok && (await oQue.getAttribute('aria-invalid')) === 'true' && (await oQue.inputValue()) === 'Ver o atestado dela', 'ação: o que é da saúde de alguém não entra, e a tela diz a palavra que tirar');
  await oQue.fill('Trocar o tapete  da entrada ');
  ok(await sumiu(d.getByText('Tire "atestado" daqui.')), 'ação: mudou o texto, o aviso da palavra sai');
  await botao(d, 'Guardar').click();
  ok(await levou(S, rota, { oQue: 'Trocar o tapete da entrada', quem: NA_LOJA['Téo'], ate: '2027-03-10' }), `ação: vai o texto limpo, o dono e a data — ${texto(ultimo(S, rota))}`);
  ok(new Set(envios(S, rota).map((e) => e.corpo.pedido)).size === 2, 'ação: outro texto é outro pedido, com outra chave');
  await gravou(ok, page, 'feito · ação', d, 'ação');
  await aLojaInteira(ok, page, R['feito · ação'].loja, 'ação, a loja');

  // já foi feita, com a foto de como ficou
  const nova = R['feito · ação'].loja.acoes.linhas.find((l) => l.titulo === 'Trocar o tapete da entrada');
  const doBotao = (l, fazer) => `${l.botoes.find((b) => b.fazer === fazer).rotulo}: ${l.titulo}`;
  const id = nova.botoes.find((b) => b.fazer === 'acao_feita').alvo;
  d = await dialogo(page, acoes, doBotao(nova, 'acao_feita'), 'Já foi feita?');
  ok((await campo(d, 'Quando').inputValue()) === HOJE && (await chega(d, [nova.titulo, nova.texto])).ok, 'ação feita: de qual se fala, com o dia de hoje');
  await campo(d, 'Foto de como ficou (opcional)').setInputFiles({ ...FOTO, name: 'recibo.pdf', mimeType: 'application/pdf' });
  ok((await chega(d, ['Este arquivo não é uma foto. Mande JPG, PNG ou WebP.'])).ok, 'ação feita: só foto serve');
  await campo(d, 'Foto de como ficou (opcional)').setInputFiles(FOTO);
  await botao(d, 'Guardar').click();
  ok((await levou(S, naLoja(`acoes/${id}/feita`), { dia: HOJE })) && S.arquivo?.nome === FOTO.name, `ação feita: vai o dia e a foto — ${texto(ultimo(S, naLoja(`acoes/${id}/feita`)))}`);
  await gravou(ok, page, 'feito · ação feita', d, 'ação feita');
  const feita = R['feito · ação feita'].loja.acoes.linhas.find((l) => l.titulo === nova.titulo);
  await aLojaInteira(ok, page, R['feito · ação feita'].loja, 'ação feita, a loja');

  // a foto abre em outra aba
  const foto = feita.botoes.find((b) => b.fazer === 'ver_foto').alvo;
  const url = await emOutraAba(page, () => botao(acoes, doBotao(feita, 'ver_foto')).click());
  ok(url && S.pedidos.includes(`${LOJA}/${CENTRO}/fotos/${foto}`), `ação feita: a foto abre em outra aba — ${url}`);

  // tirar da lista
  d = await dialogo(page, acoes, doBotao(feita, 'desfazer_acao'), 'Tirar esta ação?');
  ok((await chega(d, [feita.titulo, 'Ela sai da lista. Quem tirou e quando ficam na Auditoria.'])).ok, 'tirar a ação: diz qual sai');
  await botao(d, 'Tirar').click();
  ok(await levou(S, naLoja(`acoes/${id}/desfazer`), {}), 'tirar a ação: vai a que estava na tela');
  await gravou(ok, page, 'desfeito · ação', d, 'tirar a ação');
  await aLojaInteira(ok, page, R['desfeito · ação'].loja, 'tirar a ação, a loja');
  await fim('ações', a);
}

// ── a pessoa da prevenção ────────────────────────────────────────────────────────────────
const doPin = (d) => campo(d, 'Digite o seu PIN de aprovação');
async function aPrevencao({ abrir, fim, ok }) {
  const a = await abrir(1280);
  const { page, S } = a;
  const rota = naLoja('nomeacao');
  const { nomear } = aCentro.dialogos;
  let g = await abrirItem(page, aCentro, 'nomeacao');
  let d = await dialogo(page, g, 'Renovar a nomeação');
  ok((await campo(d, 'Quem').inputValue()) === nomear.atual && (await chega(d, [nomear.frase, 'O papel fica em Documentos, e a pessoa confirma que leu.', R.pin.frase])).ok, 'nomeação: já vem a pessoa de hoje, o que o papel diz e a frase secreta');
  await doPin(d).fill('111222');
  await botao(d, 'Nomear').click();
  ok((await chega(d.getByRole('alert'), [R['recusa · PIN errado'].corpo.message])).ok && (await doPin(d).inputValue()) === '' && (await ate(() => doPin(d).evaluate((e) => e === document.activeElement))), 'nomeação: o PIN errado diz quantas tentativas restam, e o campo volta vazio, com o cursor');
  await doPin(d).fill(PIN);
  await page.keyboard.press('Enter');
  ok(await levou(S, rota, { pessoa: nomear.atual, de: nomear.de, versao: aCentro.versao, pin: PIN }), `nomeação: vai a pessoa e o dia em que começa, com o PIN — ${texto({ ...ultimo(S, rota), pin: '······' })}`);
  await gravou(ok, page, 'feito · nomeação', d, 'nomeação');
  const nomeada = R['feito · nomeação'].loja;
  await aGavetaInteira(ok, g, itemDe(nomeada, 'nomeacao'), 'Loja Centro', 'nomeação, a gaveta');

  // pedir a confirmação, no celular da pessoa
  await botao(g, 'Pedir a confirmação').click();
  ok((await levou(S, `POST ${TELA}/pessoas/${nomear.atual}/pedir`, {})) && (await avisou(page, R['mandado · pedir a confirmação'].feito)), `nomeação: "${R['mandado · pedir a confirmação'].feito}"`);
  await semAvisos(page);

  // o curso de 12 horas, que pode ser de antes
  const id = alvoDe(itemDe(nomeada, 'nomeacao'), 'treino_prevencao');
  const { de, ate: fimDoDia } = nomeada.dialogos.treinoPrevencao;
  d = await dialogo(page, g, 'Anotar o treino de 12 horas', 'O treino de 12 horas');
  ok((await campo(d, 'Dia em que o curso terminou').inputValue()) === '' && (await chega(d, [`De ${dia(de)} a ${dia(fimDoDia)}.`, 'O curso feito há menos de 2 anos ainda vale.'])).ok, 'curso: o dia está no certificado, e vale o de até 2 anos');
  await campo(d, 'Dia em que o curso terminou').fill('2027-02-20');
  await botao(d, 'Guardar').click();
  ok(await levou(S, naLoja(`nomeacao/${id}/treino`), { dia: '2027-02-20' }), 'curso: vai só o dia');
  await gravou(ok, page, 'feito · treino da prevenção', d, 'curso');
  await aGavetaInteira(ok, g, itemDe(R['feito · treino da prevenção'].loja, 'nomeacao'), 'Loja Centro', 'curso, a gaveta');

  // nomeei errado
  d = await dialogo(page, g, 'Nomeei errado', 'Desfazer a nomeação?');
  ok((await chega(d, [itemDe(R['feito · treino da prevenção'].loja, 'nomeacao').sub, 'O papel sai de Documentos.'])).ok, 'desfazer a nomeação: diz o que sai');
  await botao(d, 'Desfazer').click();
  ok(await levou(S, naLoja(`nomeacao/${id}/desfazer`), {}), 'desfazer a nomeação: vai a que estava na tela');
  await gravou(ok, page, 'desfeito · nomeação', d, 'desfazer a nomeação');
  await fim('nomeação', a);

  // quem ainda não tem o PIN de aprovação cria ali, sem perder o que escolheu
  const b = await abrir(1280, { S: servidor({ pin: 'pin · criar' }) });
  g = await abrirItem(b.page, aCentro, 'nomeacao');
  d = await dialogo(b.page, g, 'Renovar a nomeação');
  ok((await chega(d.locator('[data-crie-o-pin]'), ['Nomear pede o seu PIN de aprovação, e você ainda não criou.'])).ok && !(await botao(d, 'Nomear').count()), 'sem o PIN: a tela diz que falta criar, e não oferece nomear');
  await campo(d, 'Quem').selectOption(NA_LOJA.Rafael);
  await botao(d, 'Criar o PIN de aprovação').click();
  const criar = painel(b.page, 'Criar o PIN de aprovação');
  ok(await aparece(criar), 'sem o PIN: cria ali mesmo');
  await b.page.keyboard.press('Escape');
  await sumiu(criar);
  ok((await aparece(painel(b.page, 'Renovar a nomeação'))) && (await campo(d, 'Quem').inputValue()) === NA_LOJA.Rafael, 'sem o PIN: e a volta guarda o que já estava escolhido');
  await fim('sem o PIN', b);
}

// ── o dia a dia ──────────────────────────────────────────────────────────────────────────
async function oDiaADia({ abrir, fim, ok }) {
  const doTreino = `POST ${TELA}/pessoas/${NA_LOJA['Téo']}/treino`;
  let a = await abrir(1280);
  let { page, S } = a;
  // o treino da máquina: a linha de quem usou sem ele já traz a pessoa
  let g = await abrirItem(page, aCentro, 'maquina:moedor');
  let d = await dialogo(page, g, 'Registrar o treino: Téo', 'Registrar o treino');
  ok((await campo(d, 'Quem fez').inputValue()) === NA_LOJA['Téo'] && (await campo(d, 'Dia do treino').inputValue()) === HOJE && (await chega(d, ['Moedor de carne', 'O treino é antes de usar.', 'Téo confirma no celular que fez. Eu não assino por ninguém.'])).ok, 'treino da máquina: já vem quem usou sem ele, com o dia de hoje');
  await campo(d, 'Quem ensinou').fill('R2');
  ok((await chega(d, ['Só o nome de quem ensinou, com letras.'])).ok && (await semEspera(botao(d, 'Guardar'))), 'treino da máquina: quem ensinou é um nome');
  await campo(d, 'Quem ensinou').fill('Rafael');
  await botao(d, 'Guardar').click();
  const teo = aCentro.dialogos.pessoas.find((p) => p.nome === 'Téo');
  ok(await levou(S, doTreino, { treino: 'moedor', dia: HOJE, ensinou: 'Rafael', versao: teo.versao }), `treino da máquina: é o mesmo treino da gaveta da pessoa — ${texto(ultimo(S, doTreino))}`);
  await gravou(ok, page, 'feito · treino da máquina', d, 'treino da máquina');
  const depois = R['loja · depois do treino'];
  await aGavetaInteira(ok, g, itemDe(depois, 'maquina:moedor'), 'Loja Centro', 'treino da máquina, a gaveta relida');
  d = await dialogo(page, g, 'Registrar o treino');
  ok((await campo(d, 'Quem fez').inputValue()) === '' && (await semEspera(botao(d, 'Guardar'))), 'treino da máquina: sem ninguém devendo, a tela pergunta quem fez');
  await fim('treino da máquina', a);

  // o texto que promete pressa: não vai mais ao ar
  const texto1 = alvoDe(itemDe(aCentro, 'moto'), 'desistir_texto');
  const escrito = itemDe(aCentro, 'moto').gaveta.partes.find((p) => p.frase);
  const [linha] = escrito.linhas;
  a = await abrir(1280);
  ({ page, S } = a);
  g = await abrirItem(page, aCentro, 'moto');
  await botao(g, `Não vai mais ao ar: ${linha.titulo}`).click();
  ok(await levou(S, naLoja(`textos/${texto1}`), { decisao: 'desistiu' }), 'texto segurado: "Não vai mais ao ar" vai no toque');
  await gravou(ok, page, 'feito · texto desistido', null, 'texto segurado');
  await aGavetaInteira(ok, g, itemDe(R['feito · texto desistido'].loja, 'moto'), 'Loja Centro', 'texto segurado, a gaveta');
  await fim('texto que não vai ao ar', a);

  // o presidente libera, depois de ler a pergunta; e o resto do dia da loja
  a = await abrir(1280);
  ({ page, S } = a);
  g = await abrirItem(page, aCentro, 'moto');
  d = await dialogo(page, g, `Publicar assim mesmo: ${linha.titulo}`, 'Publicar assim mesmo?');
  ok((await chega(d, [`"${escrito.frase.texto}"`, escrito.frase.sub, escrito.dica, 'Se você liberar, a sua decisão fica na Auditoria'])).ok, 'liberar o texto: mostra o trecho, a lei e o que acontece');
  await botao(d, 'Publicar assim mesmo').click();
  ok(await levou(S, naLoja(`textos/${texto1}`), { decisao: 'publicou' }), 'liberar o texto: vai a decisão dele');
  await gravou(ok, page, 'feito · texto liberado', d, 'liberar o texto');
  await fechar(page, g);

  // a saída livre: a foto que a tarefa trouxe, e pedir a de hoje
  g = await abrirItem(page, aCentro, 'saida');
  d = await dialogo(page, g, 'Ver a foto', 'A saída livre');
  ok((await chega(d, ['Não consegui abrir a foto agora', 'Ela continua na tarefa do dia, no menu Tarefas.'])).ok, 'saída livre: a foto que não abriu diz onde ela está');
  await fechar(page, d);
  await botao(g, 'Pedir a foto de hoje').click();
  ok(await levou(S, naLoja('saida/foto'), {}), 'saída livre: o pedido da foto vai no toque');
  await gravou(ok, page, 'feito · foto pedida', null, 'saída livre');
  await aGavetaInteira(ok, g, itemDe(R['feito · foto pedida'].loja, 'saida'), 'Loja Centro', 'saída livre, a gaveta');
  await fechar(page, g);

  // o banheiro na vistoria: o botão que não deu diz isso na gaveta, e o toque de novo vai
  g = await abrirItem(page, aCentro, 'banheiro');
  S.falhas.push({ rota: naLoja('vistoria'), status: 500 });
  await botao(g, 'Pôr na vistoria').click();
  ok((await chega(g.getByRole('alert'), [DA_REDE])).ok, 'vistoria: o que não deu diz isso na própria gaveta');
  await botao(g, 'Pôr na vistoria').click();
  await gravou(ok, page, 'feito · vistoria', null, 'vistoria');
  ok((await sumiu(g.getByRole('alert'))) && !(await botao(g, 'Pôr na vistoria').count()), 'vistoria: pedida, o botão sai');
  await fechar(page, g);

  // o mural
  g = await abrirItem(page, aCentro, 'mural');
  await botao(g, 'Publicar de novo').click();
  ok((await levou(S, naLoja('mural'), { versao: R['feito · vistoria'].loja.versao })) && CHAVE.test(ultimo(S, naLoja('mural')).pedido), 'mural: publicar leva a versão que estava na tela e a chave do toque');
  await gravou(ok, page, 'feito · mural', null, 'mural');
  const noMural = itemDe(R['feito · mural'].loja, 'mural');
  await aGavetaInteira(ok, g, noMural, 'Loja Centro', 'mural, a gaveta');
  await botao(g, 'Lembrar quem não leu').click();
  ok(await levou(S, naLoja(`mural/${alvoDe(noMural, 'lembrar')}/lembrar`), {}), 'mural: lembra do aviso que está no ar');
  await gravou(ok, page, 'feito · lembrar', null, 'mural, lembrar');
  await fim('o dia da loja', a);

  // a foto da saída que o armazém devolve
  a = await abrir(1280, { S: servidor({ trocas: { [alvoDe(itemDe(aCentro, 'saida'), 'ver_foto_da_saida')]: 'http://localhost/api/v1/publico/midia/saida.png' } }) });
  ({ page, S } = a);
  g = await abrirItem(page, aCentro, 'saida');
  d = await dialogo(page, g, 'Ver a foto', 'A saída livre');
  const imagem = d.getByRole('img', { name: 'Foto da saída livre' });
  ok((await aparece(imagem)) && (await ate(() => imagem.evaluate((e) => e.complete && e.naturalWidth > 0))), 'saída livre: a foto aparece no diálogo');
  await fim('a foto da saída', a);

  // a câmara fria, na Loja Norte
  a = await abrir(1280, { caminho: `${PARTE}&loja=${NORTE}` });
  ({ page, S } = a);
  g = await abrirItem(page, aNorte, 'frio');
  d = await dialogo(page, g, 'Entraram na câmara', 'Quem entrou na câmara?');
  ok(await semEspera(botao(d, 'Guardar')), 'câmara fria: sem ninguém marcado, não dá para guardar');
  for (const nome of ['Diego', 'Sofia', 'Bruna']) await d.getByRole('checkbox', { name: nome, exact: true }).check();
  await d.getByRole('checkbox', { name: 'Bruna', exact: true }).uncheck();
  await botao(d, 'Guardar').click();
  ok(await levou(S, naLoja('camara', NORTE), { quem: [NA_LOJA.Diego, NA_LOJA.Sofia] }), `câmara fria: vai quem entrou, e sem a hora é agora — ${texto(ultimo(S, naLoja('camara', NORTE)))}`);
  await gravou(ok, page, 'feito · entraram', d, 'câmara fria');
  const dentro = itemDe(R['feito · entraram'].loja, 'frio');
  await aGavetaInteira(ok, g, dentro, 'Loja Norte', 'câmara fria, a gaveta');
  await botao(g, 'Já saíram: Diego e Sofia').click();
  ok(await levou(S, naLoja(`camara/${alvoDe(dentro, 'sairam')}/sairam`, NORTE), {}), 'câmara fria: a saída vai no toque');
  await gravou(ok, page, 'feito · saíram', null, 'câmara fria, a saída');
  await fim('câmara fria', a);

  // a foto da saída de todo dia, na loja que ainda não pede
  a = await abrir(1280, { S: servidor({ lojas: { [NOVA]: 'loja · primeira vez' } }) });
  ({ page, S } = a);
  g = await abrirItem(page, aNova, 'saida');
  await botao(g, 'Pedir todo dia').click();
  ok(await levou(S, naLoja('saida/todo-dia', NOVA), { ligado: true }), 'todo dia: liga no toque');
  await gravou(ok, page, 'feito · todo dia', null, 'todo dia');
  await botao(g, 'Parar de pedir todo dia').click();
  ok(await levou(S, naLoja('saida/todo-dia', NOVA), { ligado: false }), 'todo dia: e desliga no toque');
  await gravou(ok, page, 'feito · sem todo dia', null, 'todo dia, parar');
  await fim('todo dia', a);
}

// ── os ajustes da loja, do acidente e do canal de denúncia ───────────────────────────────
const CHAVES = {
  maquinaSoTreinado: 'Não dar a tarefa da máquina a quem não tem o treino', lembrarPausa: 'Lembrar a pausa da câmara fria na tela da cozinha',
  gerenteVeAcidentes: 'O gerente vê os acidentes da loja dele', segurarPressa: 'Segurar texto de promoção que promete pressa',
};
const oCanal = (page) => page.locator('#saude-ajustes-canalDenuncia');
const naTelaDosAjustes = { caminho: AJUSTES, espera: '#saude-ajustes-titulo' };
async function osAjustes({ abrir, fim, ok }) {
  const a = await abrir(1280, naTelaDosAjustes);
  const { page, S } = a;
  const main = page.locator('main');
  const rota = `POST ${TELA}/ajustes`;
  let t = await chega(main, [...Object.values(CHAVES), 'O prazo de comunicar', R.ajustes.prazoDoAcidente.texto, 'Resultado de exame e motivo de afastamento', 'Não guarda', 'Placar ou meta de entregas por pessoa', 'Não existe', 'O canal para reclamar sem dar o nome']);
  ok(t.ok, `ajustes: o que é da loja, do acidente e do canal — faltou ${t.faltam.join(' | ')}`);
  const chaveDe = (k) => main.getByRole('switch', { name: inteiro(CHAVES[k]) });
  for (const k of Object.keys(CHAVES)) ok((await chaveDe(k).getAttribute('aria-checked')) === String(R.ajustes.valores[k]), `ajustes: "${CHAVES[k]}" como está guardado`);
  // o prazo de comunicar é um aviso comum: ligado, sem cadeado, e com o lugar em que se muda
  const grupo = (nome) => main.getByRole('group', { name: inteiro(nome) });
  const { texto: ligado, onde } = R.ajustes.prazoDoAcidente;
  ok((await chega(grupo('O prazo de comunicar'), [ligado])).ok && !(await grupo('O prazo de comunicar').locator('svg').count()), `ajustes: o prazo de comunicar diz "${ligado}", sem cadeado`);
  ok((await elo(main, onde.texto).evaluateAll((els) => els.map((e) => e.getAttribute('href')))).includes(onde.rota), `ajustes: e onde se muda, ${onde.texto}`);
  ok((await grupo('Placar ou meta de entregas por pessoa').locator('svg').count()) === 1, 'ajustes: o que não se liga nem desliga traz o cadeado');
  await oCanal(page).fill('abc');
  for (const k of Object.keys(CHAVES)) await chaveDe(k).click();
  ok(
    (await chega(main, ['Escreva o site, o telefone ou o e-mail do canal.'])).ok && (await botao(main, 'Salvar alterações').isDisabled()) && !envios(S, rota).length,
    'ajustes: o canal que não é um site, telefone nem e-mail trava o Salvar, com o motivo',
  );
  await oCanal(page).fill(' canal@escuta.exemplo ');
  await botao(main, 'Salvar alterações').click();
  ok(
    await levou(S, rota, { versao: R.ajustes.versao, maquinaSoTreinado: false, lembrarPausa: false, gerenteVeAcidentes: false, segurarPressa: false, canalDenuncia: 'canal@escuta.exemplo' }),
    `ajustes: vai só o que mudou — ${texto(ultimo(S, rota))}`,
  );
  ok((await avisou(page, 'Ajustes salvos.')) && (await chaveDe('segurarPressa').getAttribute('aria-checked')) === 'false' && (await oCanal(page).inputValue()) === 'canal@escuta.exemplo', 'ajustes: "Ajustes salvos.", e as escolhas ficam');
  await fim('ajustes', a);

  const b = await abrir(1280, { ...naTelaDosAjustes, S: servidor({ ajustes: 'ajustes · prazo desligado' }) });
  t = await chega(b.page.locator('main'), [R['ajustes · prazo desligado'].prazoDoAcidente.texto]);
  ok(t.ok, `ajustes: com o aviso desligado no Mister, a linha diz "${R['ajustes · prazo desligado'].prazoDoAcidente.texto}"`);
  await fim('ajustes, o prazo desligado', b);
}

// ── o que só a própria pessoa confirma ───────────────────────────────────────────────────
const oBloco = (page) => page.locator('[data-para-confirmar]');
async function aConfirmacao({ abrir, fim, ok }) {
  // a nomeação, na página do link que chegou no celular
  const [nomeacao] = R['página · nomeação'].itens;
  const a = await abrir(375, { S: servidor({ nivel: 'link', pagina: 'página · nomeação', confirmou: R['página · nomeação confirmada'] }), token: null, caminho: `/t/${CODIGO}`, espera: '[data-para-confirmar]' });
  let bloco = oBloco(a.page);
  ok((await chega(bloco, [nomeacao.titulo, nomeacao.texto, ...nomeacao.licao])).ok, 'página do link: a nomeação inteira, com o que a pessoa passa a fazer');
  await botao(bloco, `${nomeacao.botao}: ${nomeacao.titulo}`).click();
  const doLink = `POST /publico/trabalhador/${CODIGO}/saude/nomeacao/${nomeacao.id}/confirmar`;
  ok((await levou(a.S, doLink, {})) && (await chega(bloco.getByRole('status'), [`${nomeacao.titulo}: confirmado.`])).ok, 'página do link: "Li e entendi" confirma a nomeação, sem mais nada');
  await fim('a nomeação na página do link', a);

  // o aviso do mural, em Tarefas
  const [aviso] = R['minha · aviso'].itens;
  const b = await abrir(375, { S: servidor({ nivel: 'execucao', minha: 'minha · aviso', confirmou: R['minha · aviso confirmado'] }), token: EXECUCAO, caminho: '/meu-dia', espera: '[data-para-confirmar]' });
  bloco = oBloco(b.page);
  ok((await chega(bloco, [aviso.titulo, aviso.texto, ...aviso.licao])).ok, 'Tarefas: o aviso da vacina inteiro, para ler ali');
  await botao(bloco, `${aviso.botao}: ${aviso.titulo}`).click();
  ok((await levou(b.S, `POST /minha-saude/aviso/${aviso.id}/confirmar`, {})) && (await chega(bloco.getByRole('status'), [`${aviso.titulo}: obrigado por ler.`])).ok, 'Tarefas: "Li o aviso" conta a leitura');
  await fim('o aviso em Tarefas', b);
}

// ── o layout ─────────────────────────────────────────────────────────────────────────�
const COMPRIDOS = {
  'Loja Centro': 'Loja Centro, Rua Marechal Deodoro', 'Loja Norte': 'Loja Norte, Avenida Juscelino Kubitschek', Téo: 'Wanderleia Albuquerque de Figueiredo',
  Marina: 'Maria Aparecida da Conceição Vasconcelos', Chapeiro: 'Auxiliar de cozinha e de reposição do estoque', 'Fritadeira nova': 'Fritadeira elétrica de duas cubas com temporizador',
};
const comprido = (t) => Object.entries(COMPRIDOS).reduce((s, [de, para]) => s.replaceAll(de, para), t);
async function oLayout({ abrir, fim, ok, foto, larguras }) {
  const { conferir, guardar, aTela, medirDialogo } = medidor({ ok, foto });

  /** O que muda de arranjo, em todas as larguras: a parte inteira, a gaveta mais cheia e um diálogo com data e arquivo. */
  const emTodas = async (w) => {
    const a = await abrir(w);
    const { page } = a;
    await chega(page.locator(TITULO), ['Loja Centro']);
    await aTela(page, w, 'loja', page.locator('[data-loja]'), 'saude-loja');
    const g = await abrirItem(page, aCentro, 'programa');
    await conferir(page, `${w}px gaveta do programa`, g);
    await guardar(page, w, 'saude-loja-gaveta');
    await medirDialogo(page, w, g, g, 'Já foi revisto', 'O programa de riscos', { arrumar: (d) => campo(d, 'Dia em que ele foi feito').fill('2027-02-22'), nome: 'saude-loja-programa' });
    await fechar(page, g);
    ok(!a.S.envios.length, `${w}px: abrir e fechar as peças não grava nada — ${a.S.envios.map((e) => e.rota).join(' | ')}`);
    await fim(`${w}px`, a);
    const b = await abrir(w, naTelaDosAjustes);
    await oCanal(b.page).fill('https://canal-de-escuta-da-empresa.exemplo/reclamacoes');
    await chega(b.page.locator('main'), ['1 alteração ainda não salva']);
    await aTela(b.page, w, 'ajustes', oCanal(b.page), 'saude-loja-ajustes');
    await fim(`${w}px ajustes`, b);
  };

  /** Cada gaveta e cada diálogo aberto, com nomes compridos. */
  const comFoto = (rotulo) => (d) => campo(d, rotulo).setInputFiles({ ...FOTO, name: 'foto-da-lista-assinada-do-treino-do-moedor-de-carne.jpg' });
  const cadaPeca = async (w) => {
    const compridos = (campos = {}) => servidor({ trocas: COMPRIDOS, ...campos });
    const naGaveta = {
      programa: async (page, g) => {
        await medirDialogo(page, w, g, g, 'Escrever a quem fez', aCentro.dialogos.escrever.titulo);
        await medirDialogo(page, w, g, g, 'Já foi revisto', 'O programa de riscos', { arrumar: comFoto('Foto ou PDF do programa (opcional)') });
        await medirDialogo(page, w, g, g, 'Anotei errado', 'Desfazer esta anotação?');
      },
      'maquina:moedor': (page, g) => medirDialogo(page, w, g, g, 'Registrar o treino', undefined, { arrumar: comFoto('Foto da lista assinada (opcional)') }),
      nomeacao: async (page, g) => {
        await medirDialogo(page, w, g, g, 'Renovar a nomeação', undefined, { espera: '[data-frase-secreta]', nome: 'saude-loja-nomeacao' });
        await medirDialogo(page, w, g, g, 'Anotar o treino de 12 horas', 'O treino de 12 horas', { arrumar: (d) => campo(d, 'Dia em que o curso terminou').fill('2027-02-20') });
        await medirDialogo(page, w, g, g, 'Nomeei errado', 'Desfazer a nomeação?');
      },
      moto: (page, g) => medirDialogo(page, w, g, g, comprido('Publicar assim mesmo: Escrito por Marina'), 'Publicar assim mesmo?', { nome: 'saude-loja-pressa' }),
      saida: (page, g) => medirDialogo(page, w, g, g, 'Ver a foto', 'A saída livre'),
      frio: (page, g) => medirDialogo(page, w, g, g, 'Entraram na câmara', 'Quem entrou na câmara?'),
    };
    for (const l of [aCentro, aNorte]) {
      const a = await abrir(w, { S: compridos(), caminho: `${PARTE}&loja=${l.loja.id}` });
      const { page } = a;
      await chega(page.locator(TITULO), [comprido(l.loja.nome)]);
      await aTela(page, w, `${l.loja.nome}, nomes compridos`, page.locator('[data-loja]'));
      for (const i of l.itens) {
        const g = await abrirItem(page, l, i.chave, comprido(i.nome));
        await conferir(page, `${w}px ${l.loja.nome}, ${i.nome}`, g);
        // As duas lojas têm o programa e a nomeação: os diálogos deles se medem numa só.
        if (l === aCentro || i.chave === 'frio') await naGaveta[i.chave]?.(page, g);
        await fechar(page, g);
      }
      if (l === aCentro) {
        const acoes = quadro(page, 'As ações do programa de riscos');
        const main = page.locator('main');
        const d = await dialogo(page, acoes, 'Anotar uma ação');
        await campo(d, 'O que falta fazer').fill('Ver o atestado dela');
        await campo(d, 'Quem cuida').selectOption(NA_LOJA['Téo']);
        await campo(d, 'Até quando').fill('2027-03-10');
        await botao(d, 'Guardar').click();
        await chega(d, ['Tire "atestado" daqui.']);
        await conferir(page, `${w}px "Anotar uma ação", com a palavra que não cabe`, d);
        await guardar(page, w, 'saude-loja-acao');
        await fechar(page, d);
        const [primeira] = l.acoes.linhas;
        const doBotao = (fazer) => comprido(`${primeira.botoes.find((b) => b.fazer === fazer).rotulo}: ${primeira.titulo}`);
        await medirDialogo(page, w, acoes, main, doBotao('acao_feita'), 'Já foi feita?', { arrumar: comFoto('Foto de como ficou (opcional)') });
        await medirDialogo(page, w, acoes, main, doBotao('desfazer_acao'), 'Tirar esta ação?');
      }
      await fim(`${w}px ${l.loja.nome}, cada peça`, a);
    }
    for (const [nome, opcoes, peca, daFoto] of [
      ['primeira vez', { S: servidor({ lojas: { [NOVA]: 'loja · primeira vez' } }) }, (p) => p.locator('[data-loja]')],
      ['com 51 pessoas', { S: servidor({ lojas: { [NOVA]: 'loja · com 51 pessoas' } }) }, (p) => p.locator('[data-loja]')],
      ['gerente', { S: servidor({ nivel: 'gerente' }), token: GERENTE }, (p) => p.locator('[data-loja]')],
      ['com erro', { S: servidor({ falhas: [{ rota: LOJA, status: 500, sempre: true }] }), espera: 'main' }, (p) => p.getByText(NAO_ABRIU)],
      ['nomeação no link', { S: servidor({ nivel: 'link', pagina: 'página · nomeação' }), token: null, caminho: `/t/${CODIGO}`, espera: '[data-para-confirmar]' }, oBloco, 'saude-loja-link'],
      ['aviso em Tarefas', { S: servidor({ nivel: 'execucao', minha: 'minha · aviso' }), token: EXECUCAO, caminho: '/meu-dia', espera: '[data-para-confirmar]' }, oBloco],
    ]) {
      const v = await abrir(w, opcoes);
      await aTela(v.page, w, nome, peca(v.page).first(), daFoto);
      await fim(`${w}px ${nome}`, v);
    }
    const s = await abrir(w, { S: servidor({ pin: 'pin · criar' }) });
    const g = await abrirItem(s.page, aCentro, 'nomeacao');
    await medirDialogo(s.page, w, g, g, 'Renovar a nomeação', undefined, { espera: '[data-crie-o-pin]' });
    await fim(`${w}px sem o PIN`, s);
  };
  await emCadaLargura(ok, larguras, emTodas);
  await emCadaLargura(ok, larguras.filter((w) => [320, 375, 768, 1280].includes(w)), cadaPeca, ', cada peça');

  // trocar de largura com o diálogo aberto não o fecha (ERR-347)
  const a = await abrir(1440);
  const g = await abrirItem(a.page, aCentro, 'maquina:moedor');
  const d = await dialogo(a.page, g, 'Registrar o treino');
  await campo(d, 'Quem ensinou').fill('Rafael');
  await trocarDeLargura(ok, a.page, d, campo(d, 'Quem ensinou'), 'Rafael');
  await fim('trocar de largura', a);
}

export default async function roteiroDaLoja({ nav, base, ok, foto, larguras }) {
  const pecas = { ...abertura({ nav, base, ok }, { servidor, caminho: PARTE, espera: TITULO }), ok, foto, larguras };
  await rodarBlocos([aLoja, asGavetas, osEstados, oGerente, oPrograma, asAcoes, aPrevencao, oDiaADia, osAjustes, aConfirmacao, oLayout], pecas);
}
