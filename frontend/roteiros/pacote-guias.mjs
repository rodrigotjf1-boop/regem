// Roteiro das guias que voltam pelo pacote do contador (mig 643; protótipo `mockups/regem-pacote-do-contador.html`, PC-11), dos dois lados, contra o app buildado e com as
// respostas GRAVADAS do servidor: as do pacote e da agenda vêm da história "as guias que voltam" (`pacote-telas-pg.spec.ts`), e o que a agenda mostra em volta (13º, caixa e
// ajustes) é de `agenda-obrigacoes-respostas.json`.
// - Na página do escritório (`/k/<endereço>`): o que se espera daquela pessoa, escolher, tirar e mandar; o arquivo que não serve, o repetido e o que passa do limite; o que
//   houve com cada um; o que ela já mandou, sem "lançada" nem "paga"; a pergunta do navegador antes de sair com arquivo por mandar; a página que fecha no meio e devolve os
//   arquivos; cada recusa; a loja que desligou a volta e o papel avulso, sem o lugar delas;
// - no pacote do mês: o que chegou, até quando fica, baixar o contracheque, abrir a guia em outra aba, "Não é isto" com o motivo e "Voltar para conferir"; sem a agenda, com a
//   leitura que falha e com a resposta fora do formato (ERR-2062);
// - em Impostos e obrigações: "O que pede você" com as guias, a gaveta que lê uma vez, o corpo exato do que se guarda, lançar só com o PIN, a guia segurada, a leitura que
//   falhou e se refaz ao abrir de novo, a foto de contracheque que vai para a folha, o papel de saúde, o que mudou no meio e o link `?chegou=`;
// - o gerente não pede nem vê nada disto;
// - em cada largura, com CADA peça aberta: nenhuma barra, nada vazando nem esmagado (V45).
// `ROTEIRO_SO=aPagina,oPacote`: só esses blocos.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { comALojaEscolhida, responder, umaLinha } from './comum.mjs';
import { ate, avisou, chega, conferencias, espacos, relogioEm, semAvisos, sumiu } from './medidas.mjs';
import { AGORA, CENTRO, CODIGO, DO_PAPEL, ENDERECO, GERENTE, PIN, PRESIDENTE, R, comNomesEMilhoes, ligarServidor, servidor } from './pacote-contador-simulada.mjs';

const A = JSON.parse(readFileSync(new URL('./agenda-obrigacoes-respostas.json', import.meta.url), 'utf8'));
const DA_PAGINA = `/publico/pacote/${ENDERECO}`;
const MANDAR = `POST ${DA_PAGINA}/guias`;
const GUIAS = '/pacote-contador/guias';
const SEM_REGEM = 'Sem conexão com o Regem. Confira a internet e tente de novo.';
const NAO_ABRIU = 'Não consegui abrir a guia agora. Nada se perdeu. Tente de novo.';
const [DAS, DARF] = ['feito · guia conferida', 'feito · guia segurada'].map((n) => R[n]);
const LANCAR = R['feito · guia lançada'];
const DO_DAS = DAS.resposta.obrigacao ?? DAS.resposta.guia.obrigacao;
const chegaram = R['guias · chegaram'];
const daQual = (nome) => [...chegaram.guias, ...chegaram.contracheques].find((v) => v.nome === nome);
const mostrar = (x) => umaLinha(JSON.stringify(x) ?? 'nada', 300);
const FOTOS = [375, 1280];

const arquivo = (name, mimeType = 'application/pdf', bytes = 1200) => ({ name, mimeType, buffer: Buffer.alloc(bytes, 'x') });
const escapado = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s');
const inteiro = (t) => new RegExp(`^${escapado(t)}$`);
const botao = (onde, nome) => onde.getByRole('button', { name: inteiro(nome) });
const painel = (page, nome) => page.getByRole('dialog', { name: inteiro(nome) });
const quadro = (page, nome) => page.getByRole('region', { name: inteiro(nome) });
const tela = (page) => page.locator('main');
const envios = (S, rota) => S.envios.filter((e) => e.rota === rota).map((e) => e.corpo);
const levou = (S, rota, corpo) => ate(() => isDeepStrictEqual(envios(S, rota).at(-1), corpo));
const daRota = (S, rota) => S.pedidos.filter((p) => p === rota).length;

// ── a página do escritório ──────────────────────────────────────────────────────────────────────────
const VOLTA = 'Mandar as guias de volta';
const doEscritorio = (page) => page.locator('[data-pagina-do-escritorio]');
const aVolta = (page) => quadro(page, VOLTA);
const seletor = (page) => aVolta(page).locator('input[type="file"]');
const JA = 'O que você já mandou';
async function entrar(page) {
  await page.locator('#pacote-codigo').fill(CODIGO);
  await botao(page, 'Abrir').click();
  await page.waitForSelector('[data-pagina-do-escritorio][data-estado="aberta"]');
}
/** O navegador perguntaria antes de fechar a aba? */
const perguntaAoSair = (page) =>
  page.evaluate(() => {
    const e = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  });
const escolhidos = (page) => aVolta(page).getByRole('button', { name: /^Tirar / }).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label').replace('Tirar ', '')));
const DO_FISCAL = { aberta: 'guias · página do fiscal' };
const DA_FOLHA = { aberta: 'guias · página da folha' };

async function aPagina({ abrirPagina, fim, ok, diz }) {
  const a = await abrirPagina(1280, { k: DO_FISCAL });
  const { page, S } = a;
  ok(!espacos(await page.locator('body').textContent()).includes(VOLTA), 'página, antes do código: nem o lugar das guias aparece');
  await entrar(page);
  const d = R[DO_FISCAL.aberta].pagina.deVolta;
  await diz(aVolta(page), [d.espera, 'Arquivos em PDF, JPG ou PNG', 'Até 5 por vez, de até 10 MB cada.', 'Escolha os arquivos.'], 'página do fiscal: o que se espera dela, e o que serve');
  ok((await aVolta(page).getByRole('radio').count()) === 0 && !/contracheque|FGTS/i.test(await aVolta(page).textContent()), 'página do fiscal: nada da folha é pedido nem oferecido');
  ok(await botao(aVolta(page), 'Mandar à loja').isDisabled(), 'página do fiscal: sem arquivo, não há o que mandar');
  ok(!(await perguntaAoSair(page)), 'página do fiscal: sem arquivo escolhido, sair não pergunta nada');

  // escolher: o que serve entra, o que não serve diz por quê, e o repetido não conta duas vezes
  await seletor(page).setInputFiles([arquivo('das-12-2026.pdf'), arquivo('recado.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'), arquivo('vazia.pdf', 'application/pdf', 0), arquivo('gigante.pdf', 'application/pdf', 10 * 1024 * 1024 + 1)]);
  await diz(aVolta(page), ['recado.docx: mande em PDF, JPG ou PNG.', 'vazia.pdf: o arquivo está vazio.', 'gigante.pdf: passa de 10 MB. Mande um menor.'], 'escolher: cada arquivo que não serve diz por quê');
  ok(isDeepStrictEqual(await escolhidos(page), ['das-12-2026.pdf']), `escolher: o que serve entra — ${mostrar(await escolhidos(page))}`);
  await seletor(page).setInputFiles([arquivo('das-12-2026.pdf')]);
  ok((await sumiu(aVolta(page).getByRole('alert'))) && (await escolhidos(page)).length === 1, 'escolher: o mesmo arquivo não entra duas vezes');
  ok((await perguntaAoSair(page)) && !S.envios.some((e) => e.rota === MANDAR), 'escolher: nada saiu ainda, e sair da página agora pergunta antes');
  await botao(aVolta(page), 'Tirar das-12-2026.pdf').click();
  ok((await ate(async () => !(await escolhidos(page)).length)) && !(await perguntaAoSair(page)), 'tirar: o arquivo sai da lista, e a página não pergunta mais');
  await seletor(page).setInputFiles(Array.from({ length: 7 }, (_, i) => arquivo(`guia-${i + 1}.pdf`)));
  await diz(aVolta(page), ['São até 5 arquivos por vez. Mande estes, e depois os 2 que ficaram de fora.'], 'escolher: além de cinco, a página diz');
  ok((await escolhidos(page)).length === 5, 'escolher: os cinco primeiros ficam');
  for (let i = 1; i <= 5; i++) await botao(aVolta(page), `Tirar guia-${i}.pdf`).click();

  // a resposta que não veio: os arquivos continuam lá, e o segundo toque manda
  await seletor(page).setInputFiles([arquivo('das-12-2026.pdf')]);
  S.falhas.push({ rota: MANDAR, semRede: true });
  await botao(aVolta(page), 'Mandar à loja').click();
  ok((await avisou(page, SEM_REGEM)) && isDeepStrictEqual(await escolhidos(page), ['das-12-2026.pdf']), 'mandar: sem resposta, a página diz, e o arquivo continua escolhido');
  await semAvisos(page);
  await botao(aVolta(page), 'Mandar à loja').click();
  const uma = R['guias · uma chegou'];
  await diz(aVolta(page).locator('[data-entregou]'), [uma.frase, ...uma.arquivos.flatMap((x) => [x.nome, x.frase])], 'mandar: chegou, e a loja confere antes de lançar');
  ok(await levou(S, MANDAR, { ordem: ['tipo', 'arquivos'], tipo: 'guia', arquivos: ['das-12-2026.pdf'] }), `mandar: o tipo vai antes do arquivo — ${mostrar(envios(S, MANDAR).at(-1))}`);
  ok(S.envios.filter((e) => e.rota === MANDAR).every((e) => e.cabecalhos['x-pacote-sessao'] === R[DO_FISCAL.aberta].sessao) && !S.comLogin.length, 'mandar: com a sessão da página, e sem o login de ninguém');
  await diz(aVolta(page), [JA, 'Mandado em segunda, 04/01'], 'mandar: o que ela já mandou aparece embaixo, com a hora');
  ok(!(await escolhidos(page)).length && !(await perguntaAoSair(page)), 'mandado: nada fica por mandar, e sair não pergunta');

  // três de uma vez, cada um com o seu fim
  const umas = R['guias · umas chegaram'];
  await seletor(page).setInputFiles([arquivo('das-12-2026 (1).pdf'), arquivo('exame.pdf'), arquivo('darf-12-2026.jpg', 'image/jpeg')]);
  await botao(aVolta(page), 'Mandar à loja').click();
  await diz(aVolta(page).locator('[data-entregou]'), [umas.frase, ...umas.arquivos.flatMap((x) => [x.nome, x.frase]), 'Não chegou'], 'mandar três: o que houve com cada um');
  const escrito = espacos(await aVolta(page).textContent());
  ok(!/lançad|paga\b|pago\b/i.test(escrito), `página: nunca diz que a guia foi lançada nem paga — ${umaLinha(escrito, 200)}`);
  await fim(a, 'a página do fiscal');
}

async function aFolhaNaPagina({ abrirPagina, fim, ok, diz }) {
  const a = await abrirPagina(1280, { k: DA_FOLHA });
  const { page, S } = a;
  await entrar(page);
  const d = R[DA_FOLHA.aberta].pagina.deVolta;
  const nomes = d.tipos.map((t) => t.nome);
  await diz(aVolta(page), [d.espera, 'O que você está mandando', ...nomes, d.dica], 'página da folha: as duas coisas que ela manda, e onde vai o contracheque');
  ok((await aVolta(page).getByRole('radio', { checked: true }).count()) === 0, 'página da folha: nada vem marcado');
  await seletor(page).setInputFiles([arquivo('holerites-12-2026.pdf')]);
  await diz(aVolta(page), ['Diga o que você está mandando.'], 'página da folha: com o arquivo, falta dizer o que é');
  ok(await botao(aVolta(page), 'Mandar à loja').isDisabled(), 'página da folha: sem dizer o que é, não manda');
  await aVolta(page).getByRole('radio', { name: inteiro(nomes[1]) }).check();
  await botao(aVolta(page), 'Mandar à loja').click();
  const v = R['guias · contracheques chegaram'];
  await diz(aVolta(page), [v.frase, v.arquivos[0].nome, v.arquivos[0].frase], 'página da folha: o contracheque chegou, e só a direção vê');
  ok(await levou(S, MANDAR, { ordem: ['tipo', 'arquivos'], tipo: 'contracheques', arquivos: ['holerites-12-2026.pdf'] }), `página da folha: vai como contracheque — ${mostrar(envios(S, MANDAR).at(-1))}`);
  await fim(a, 'a página da folha');
}

/** A página que fecha no meio, as recusas, o que a loja conferiu ou devolveu e as páginas sem o lugar das guias. */
async function aPaginaNoResto({ abrirPagina, fim, ok, diz }) {
  let a = await abrirPagina(1280, { k: DO_FISCAL });
  let { page, S } = a;
  await entrar(page);
  await seletor(page).setInputFiles([arquivo('das-12-2026.pdf')]);
  S.k.caiu = true;
  await botao(aVolta(page), 'Mandar à loja').click();
  await page.waitForSelector('[data-pagina-do-escritorio][data-estado="codigo"]');
  await diz(doEscritorio(page), [R['recusa · sessão vencida'].corpo.message], 'a página que fechou no meio: volta ao código, e diz por quê');
  ok(await perguntaAoSair(page), 'a página que fechou no meio: o arquivo ainda está por mandar');
  await entrar(page);
  ok(isDeepStrictEqual(await escolhidos(page), ['das-12-2026.pdf']), `a página que fechou no meio: com outro código, o arquivo continua escolhido — ${mostrar(await escolhidos(page))}`);

  for (const [nome, falha, frase] of [
    ['o servidor parou', { status: 500 }, 'Não consegui mandar agora. Toque de novo: o que já chegou não entra duas vezes.'],
    ['grande demais', R['recusa · arquivo grande'], R['recusa · arquivo grande'].corpo.message],
    ['recusado antes do Regem', { status: 413, corpo: { code: undefined, message: undefined } }, 'Os arquivos passam do limite. Mande menos de uma vez.'],
    ['muitos envios', R['recusa · muitos envios'], R['recusa · muitos envios'].corpo.message],
  ]) {
    S.falhas.push({ rota: MANDAR, ...falha });
    await botao(aVolta(page), 'Mandar à loja').click();
    ok((await avisou(page, frase)) && (await escolhidos(page)).length === 1, `recusa, ${nome}: a página diz, e o arquivo continua escolhido`);
    await semAvisos(page);
  }
  S.falhas.push({ rota: MANDAR, ...R['recusa · guias desligadas'] });
  S.k.pagina = R['guias · página sem o lugar delas'].pagina;
  await botao(aVolta(page), 'Mandar à loja').click();
  ok((await avisou(page, R['recusa · guias desligadas'].corpo.message)) && (await sumiu(aVolta(page))), 'a loja desligou com a página aberta: ela diz por onde mandar, e o lugar das guias some');
  ok(!(await perguntaAoSair(page)), 'a loja desligou: não há mais o que perder ao sair');
  await fim(a, 'a página que fechou, e as recusas');

  for (const [nome, frases] of [['guias · página com a devolvida', ['Devolvida', 'A loja devolveu.', 'Chegou']], ['guias · página depois de conferir', ['Conferida', 'A loja já conferiu.']]]) {
    a = await abrirPagina(1280, { k: DO_FISCAL });
    a.S.k.pagina = R[nome].pagina;
    await entrar(a.page);
    const lista = R[nome].pagina.deVolta.jaChegou;
    await diz(aVolta(a.page), [JA, ...lista.flatMap((x) => [x.nome, x.frase]), ...frases], `${nome}: em que pé está cada arquivo`);
    ok(!(await aVolta(a.page).textContent()).includes(R['feito · guia devolvida'].corpo.motivo), `${nome}: o motivo da loja não aparece`);
    await fim(a, nome);
  }
  for (const [nome, k] of [['a loja não recebe por aqui', DO_FISCAL], ['o papel avulso', DO_PAPEL]]) {
    a = await abrirPagina(1280, { k });
    if (k === DO_FISCAL) a.S.k.pagina = R['guias · página sem o lugar delas'].pagina;
    await entrar(a.page);
    ok((await aVolta(a.page).count()) === 0 && (await a.page.locator('input[type="file"]').count()) === 0, `${nome}: a página não tem o lugar das guias`);
    await fim(a, nome);
  }
}

// ── o pacote do mês ─────────────────────────────────────────────────────────────────────────────────
const CHEGOU = 'O que o escritório mandou de volta';
const DEVOLVER = 'Devolver a guia?';
const doMotivo = (d) => d.getByLabel('O que está errado', { exact: true });
async function oPacote({ abrir, fim, ok, diz }) {
  let a = await abrir(1280, { S: { cena: 'mandado', guias: 'guias · chegaram' } });
  let { page, S } = a;
  const q = quadro(page, CHEGOU);
  await diz(q, ['Guias para conferir', 'Nada foi lançado. Você confere a guia com a agenda, e lançar pede o seu PIN.', 'Contracheques da equipe', 'Só você vê.', ...[...chegaram.guias, ...chegaram.contracheques].flatMap((v) => [v.nome, v.frase, v.sai.texto])], 'pacote do mês: o que chegou, de quem, quando e até quando fica');

  // o contracheque só se baixa; a guia se abre em outra aba
  const nome = 'holerites-12-2026.pdf';
  const [baixado] = await Promise.all([page.waitForEvent('download'), botao(q, `Baixar ${nome}`).click()]);
  ok(baixado.suggestedFilename() === nome, `contracheque: baixa com o nome dele — ${baixado.suggestedFilename()}`);
  ok((await botao(q, `Conferir ${nome}`).count()) === 0 && (await botao(q, `Abrir o arquivo ${nome}`).count()) === 0, 'contracheque: não se confere nem se abre como guia');
  const foto = daQual('foto.png');
  const [aba] = await Promise.all([page.context().waitForEvent('page'), botao(q, `Abrir o arquivo ${foto.nome}`).click()]);
  ok(await ate(() => daRota(S, `GET ${GUIAS}/${foto.id}/arquivo`) === 1), 'guia: "Abrir o arquivo" pede o arquivo dela, em outra aba');
  await aba.close();
  ok(!S.pedidos.some((p) => p.endsWith('/abrir')), 'pacote do mês: olhar e baixar não gastam leitura nenhuma');

  // "Não é isto", com o motivo, e a volta
  const fgts = daQual('fgts-12-2026.pdf');
  const devolver = R['feito · guia devolvida'];
  await botao(q, `Não é isto: ${fgts.nome}`).click();
  let d = painel(page, DEVOLVER);
  await diz(d, [fgts.nome, fgts.frase, `Fica só com você. Na página, ${fgts.quem} vê que a loja devolveu, sem o motivo`], '"Não é isto": quem mandou, e o que essa pessoa vai ver');
  ok(await botao(d, 'Devolver').isDisabled(), '"Não é isto": sem o motivo, não devolve');
  await doMotivo(d).pressSequentially(devolver.corpo.motivo);
  S.falhas.push({ rota: `POST ${GUIAS}/${fgts.id}/devolver`, semRede: true });
  await botao(d, 'Devolver').click();
  await diz(d, ['Sem conexão com o servidor. Verifique a internet.'], '"Não é isto": sem resposta, o diálogo diz');
  ok((await doMotivo(d).inputValue()) === devolver.corpo.motivo, '"Não é isto": e o que foi escrito continua lá');
  await botao(d, 'Devolver').click();
  ok((await sumiu(d)) && (await levou(S, `POST ${GUIAS}/${fgts.id}/devolver`, devolver.corpo)), `"Não é isto": a versão que estava na tela, com o motivo — ${mostrar(envios(S, `POST ${GUIAS}/${fgts.id}/devolver`).at(-1))}`);
  await diz(q, ['Devolvidos ao escritório', `Você escreveu: ${devolver.corpo.motivo}`], 'devolvida: fica à parte, com o motivo que ele escreveu');
  ok((await botao(q, `Conferir ${fgts.nome}`).count()) === 0, 'devolvida: não espera mais por ele');
  await semAvisos(page);
  await botao(q, `Voltar para conferir ${fgts.nome}`).click();
  ok((await avisou(page, R['feito · guia de volta'].resposta.frase)) && (await levou(S, `POST ${GUIAS}/${fgts.id}/reabrir`, R['feito · guia de volta'].corpo)), 'devolvida por engano: volta para conferir');
  ok(await ate(async () => (await botao(q, `Conferir ${fgts.nome}`).count()) === 1), 'devolvida por engano: e espera por ele de novo');

  // outra pessoa mexeu no meio
  await semAvisos(page);
  const darf = daQual('darf-12-2026.jpg');
  S.chegou.guias = S.chegou.guias.map((v) => (v.id === darf.id ? { ...v, versao: 7 } : v));
  await botao(q, `Não é isto: ${darf.nome}`).click();
  d = painel(page, DEVOLVER);
  await doMotivo(d).fill('Repetida');
  const antes = daRota(S, `GET ${GUIAS}`);
  await botao(d, 'Devolver').click();
  ok((await avisou(page, R['recusa · o arquivo mudou'].corpo.message)) || (await chega(d, [R['recusa · o arquivo mudou'].corpo.message], 1500)).ok, 'mudou no meio: a tela diz');
  ok(await ate(() => daRota(S, `GET ${GUIAS}`) > antes), 'mudou no meio: e lê de novo');
  await fim(a, 'o pacote do mês');

  // sem a agenda, a guia só se abre; perto de sair, a data vem em destaque
  a = await abrir(1280, { S: { cena: 'mandado', guias: 'guias · sem a agenda' } });
  await diz(quadro(a.page, CHEGOU), ['Impostos e obrigações não está ligado: a guia só se abre daqui.'], 'sem a agenda: a tela diz o que dá para fazer');
  ok((await quadro(a.page, CHEGOU).getByRole('button', { name: /^Conferir / }).count()) === 0, 'sem a agenda: não há onde conferir');
  await fim(a, 'o pacote, sem a agenda');
  a = await abrir(1280, { S: { cena: 'mandado', guias: 'guias · perto de sair' } });
  const perto = R['guias · perto de sair'].guias[0].sai.texto;
  const marca = quadro(a.page, CHEGOU).getByText(perto, { exact: true });
  await marca.waitFor();
  ok(Number(await marca.evaluate((e) => getComputedStyle(e).fontWeight)) >= 600, `perto de sair: a data vem em destaque — ${perto}`);
  await fim(a, 'o pacote, perto de sair');

  // nada chegou, a leitura que falha e a resposta fora do formato
  a = await abrir(1280, { S: { cena: 'mandado' } });
  ok((await ate(() => daRota(a.S, `GET ${GUIAS}`) > 0)) && (await quadro(a.page, CHEGOU).count()) === 0, 'nada chegou: o quadro não aparece');
  await fim(a, 'o pacote, sem nada de volta');
  a = await abrir(1280, { S: { cena: 'mandado', guias: 'guias · chegaram', falhas: [{ rota: `GET ${GUIAS}`, status: 500 }] } });
  await diz(quadro(a.page, CHEGOU), ['Não consegui ver agora o que o escritório mandou de volta. Nada se perdeu.'], 'a leitura que falha não vira "nada chegou"');
  await botao(quadro(a.page, CHEGOU), 'Tentar de novo').click();
  await diz(quadro(a.page, CHEGOU), ['Guias para conferir'], 'e "Tentar de novo" traz o que chegou');
  await fim(a, 'o pacote, com erro');
  for (const [nome, estranha] of [['uma lista solta', []], ['sem os contracheques', { confere: true, guias: [] }], ['nula', null]]) {
    a = await abrir(1280, { S: { cena: 'mandado' } });
    a.S.chegou = estranha;
    await a.page.reload();
    await a.page.waitForSelector('#pacote-partes');
    ok((await quadro(a.page, CHEGOU).count()) === 0 && !/Algo deu errado/.test(await a.page.locator('body').textContent()), `resposta fora do formato (${nome}): a tela continua inteira`);
    await fim(a, `resposta fora do formato: ${nome}`);
  }
}

// ── Impostos e obrigações ───────────────────────────────────────────────────────────────────────────
const GAVETA = 'A guia que o escritório mandou';
const PEDE = 'O que pede você';
const campo = (g, nome) => g.getByLabel(nome, { exact: true });
const NA_AGENDA = { caminho: '/financeiro?impostos=lista', espera: '#agenda-titulo' };
const COM_GUIAS = { cena: 'mandado', guias: 'guias · chegaram' };
const passo = (page, nome) => ate(async () => (await painel(page, GAVETA).locator('[data-passo]').getAttribute('data-passo', { timeout: 500 }).catch(() => '')) === nome);
/** Abre uma guia por "O que pede você". */
async function abrirAGuia(page, v) {
  await quadro(page, PEDE).getByRole('button', { name: new RegExp(`^Conferir\\s${escapado(v.nome)}`) }).click();
  const g = painel(page, GAVETA);
  await g.waitFor();
  return g;
}
async function naAgenda({ abrir, fim, ok, diz }) {
  const a = await abrir(1280, { ...NA_AGENDA, S: COM_GUIAS });
  const { page, S } = a;
  const q = quadro(page, PEDE);
  await diz(q, ['O escritório mandou 5 guias. Confira antes de lançar.', ...chegaram.guias.flatMap((v) => [`Conferir ${v.nome}`, v.frase]), 'Fora isso, 1 coisa pede você.'], 'O que pede você: as guias, com quem mandou e quando');
  ok(!(await q.textContent()).includes('holerites'), 'O que pede você: contracheque não é guia, e não aparece aqui');

  const das = daQual('das-12-2026.pdf');
  const lida = R['guia · lida'].lida;
  let g = await abrirAGuia(page, das);
  await diz(g, [das.nome, das.frase, das.sai.texto, 'Abrir o arquivo', 'O que o Regem leu', lida.titulo, lida.texto], 'a guia aberta: o arquivo de um lado, o que foi lido do outro');
  ok(daRota(S, `POST ${GUIAS}/${das.id}/abrir`) === 1, 'a guia aberta: uma leitura, e não duas');
  const veio = { obrigacao: await campo(g, 'De qual obrigação é').inputValue(), mes: await campo(g, 'O mês que a guia diz').inputValue(), vence: await campo(g, 'Vence em').inputValue(), cnpj: await campo(g, 'CNPJ da empresa na guia').inputValue(), quem: await campo(g, 'Quem recebe').inputValue() };
  ok(isDeepStrictEqual(veio, { obrigacao: lida.obrigacao.id, mes: lida.campos.mes, vence: lida.campos.vencimento, cnpj: lida.campos.documento, quem: lida.campos.quemRecebe }), `a guia aberta: os campos com o que foi lido — ${mostrar(veio)}`);
  ok(!S.conferiu.length && !S.lancou.length, 'a guia aberta: nada foi guardado nem lançado');
  S.falhas.push({ rota: `POST ${GUIAS}/${das.id}/conferir`, status: 500 });
  await botao(g, 'Conferir e guardar').click();
  await diz(g, ['Não consegui conferir a guia agora. Nada foi lançado. Tente de novo.'], 'conferir: a falha diz que nada foi lançado');
  await botao(g, 'Conferir e guardar').click();
  await diz(g, [DAS.resposta.frase, `${DO_DAS.nome} (${DO_DAS.escopo})`, 'Bate com a agenda', 'Lançar põe a guia em Contas a pagar, com os avisos. Não paga.'], 'conferida: a guia contra a agenda');
  ok(await levou(S, `POST ${GUIAS}/${das.id}/conferir`, DAS.corpo), `conferida: a versão e os campos da tela — ${mostrar(envios(S, `POST ${GUIAS}/${das.id}/conferir`).at(-1))}`);
  ok(!S.lancou.length, 'conferida: guardar não lança');
  await diz(q, ['O escritório mandou 4 guias.', 'A guia chegou: falta lançar com o PIN'], 'conferida: sai das que chegaram, e a agenda pede o lançamento');

  // lançar é daqui, e só com o PIN
  await botao(g, 'Lançar com o PIN').click();
  const d = painel(page, 'Lançar a guia?');
  await d.waitFor();
  ok(await botao(d, 'Lançar').isDisabled(), 'lançar: sem o PIN, o botão não responde');
  await d.locator('input[id$="-pin"]').fill(PIN);
  await botao(d, 'Lançar').click();
  ok((await sumiu(d)) && (await ate(() => isDeepStrictEqual(S.lancou.at(-1), LANCAR.corpo))), `lançar: a versão da guia e o PIN — ${mostrar(S.lancou.at(-1))}`);
  await diz(painel(page, DO_DAS.nome), ['A guia chegou e está em Contas a pagar', 'Lançar não paga: quem paga é você, no banco.'], 'lançada: a obrigação abre, e diz que ninguém pagou nada');
  await fim(a, 'a guia que bate');
}

/** A segurada, a leitura que se refaz, a foto da folha e o papel de saúde. */
async function asOutras({ abrir, fim, ok, diz }) {
  let a = await abrir(1280, { ...NA_AGENDA, S: COM_GUIAS });
  let { page, S } = a;
  const darf = daQual('darf-12-2026.jpg');
  const semLeitura = R['guia · não leu'].lida;
  let g = await abrirAGuia(page, darf);
  await diz(g, [semLeitura.titulo, semLeitura.texto, 'Os campos da guia'], 'não deu para ler: os campos ficam em branco, para preencher');
  ok((await campo(g, 'O mês que a guia diz').inputValue()) === '' && (await botao(g, 'Conferir e guardar').isDisabled()), 'não deu para ler: nada é inventado, e sem os campos não se confere');
  await page.keyboard.press('Escape');
  await sumiu(g);
  g = await abrirAGuia(page, darf);
  const { lida } = R['guia · de outro'];
  await diz(g, [lida.titulo, ...lida.avisos], 'aberta de novo: agora leu, e avisa que quem mandou não cuida da folha');
  await botao(g, 'Conferir e guardar').click();
  await diz(g, [DARF.resposta.frase, 'Segurei esta guia', DARF.resposta.guia.guia.texto], 'a que não bate: fica segurada, com o motivo');
  ok(await levou(S, `POST ${GUIAS}/${darf.id}/conferir`, DARF.corpo), `a que não bate: o que foi lido vai como está — ${mostrar(envios(S, `POST ${GUIAS}/${darf.id}/conferir`).at(-1))}`);
  ok((await botao(g, 'Lançar com o PIN').count()) === 0 && (await botao(g, 'O contador confirmou: lançar').count()) === 1 && !S.lancou.length, 'a que não bate: só se lança depois que o contador confirmar');
  await fim(a, 'a guia segurada');

  // a foto de um contracheque mandada como guia
  a = await abrir(1280, { ...NA_AGENDA, S: COM_GUIAS });
  ({ page, S } = a);
  const foto = daQual('foto da folha.jpg');
  g = await abrirAGuia(page, foto);
  const daFolha = R['guia · é da folha'];
  await diz(g, [daFolha.lida.titulo, 'É um contracheque?', daFolha.daFolha], 'a foto de um contracheque: a tela oferece guardar na folha, e diz quem vê');
  await botao(g, 'Preencher à mão').click();
  await diz(g, ['Os campos da guia', 'É um contracheque?'], 'se for uma guia, dá para preencher à mão');
  S.falhas.push({ rota: `POST ${GUIAS}/${foto.id}/da-folha`, semRede: true });
  await botao(g, 'É da folha: guardar como contracheque').click();
  await diz(g, ['Sem conexão com o servidor. Verifique a internet.'], 'guardar na folha: sem resposta, a gaveta diz');
  await botao(g, 'É da folha: guardar como contracheque').click();
  ok((await avisou(page, R['feito · guardada na folha'].resposta.frase)) && (await sumiu(g)), 'guardar na folha: guardado, e a gaveta fecha');
  ok(await levou(S, `POST ${GUIAS}/${foto.id}/da-folha`, R['feito · guardada na folha'].corpo), 'guardar na folha: só a versão que estava na tela');
  await diz(quadro(page, PEDE), ['O escritório mandou 4 guias.'], 'guardar na folha: deixa de ser guia');

  // o papel de saúde: a leitura parou, e o arquivo já saiu
  await semAvisos(page);
  g = await abrirAGuia(page, daQual('foto.png'));
  const saude = R['guia · papel de saúde'].lida;
  await diz(g, [saude.titulo, saude.texto], 'papel de saúde: a leitura para, e o arquivo já foi apagado');
  ok((await g.getByRole('button', { name: /arquivo|Preencher|Não é isto|Conferir/ }).count()) === 0, 'papel de saúde: não há o que abrir, preencher nem devolver');
  await g.getByRole('button', { name: 'Fechar', exact: true }).last().click();
  await diz(quadro(page, PEDE), ['O escritório mandou 3 guias.'], 'papel de saúde: a lista já não o tem');

  // "Não é isto" pela gaveta
  g = await abrirAGuia(page, daQual('das-12-2026.pdf'));
  await passo(page, 'campos');
  await botao(g, 'Não é isto').click();
  const d = painel(page, DEVOLVER);
  await d.waitFor();
  await page.keyboard.press('Escape');
  ok((await sumiu(d)) && (await g.isVisible()), '"Não é isto" pela gaveta: o Esc fecha só o diálogo');
  await botao(g, 'Não é isto').click();
  await doMotivo(d).fill('Valor de outra empresa');
  await botao(d, 'Devolver').click();
  ok((await sumiu(d)) && (await sumiu(g)), '"Não é isto" pela gaveta: devolvida, fecha tudo');
  await diz(quadro(page, PEDE), ['O escritório mandou 2 guias.'], '"Não é isto" pela gaveta: não pede mais nada');
  await fim(a, 'a folha, a saúde e a devolvida');
}

/** O endereço de um aviso, o que mudou no meio e as leituras que falham. */
async function peloEndereco({ abrir, fim, ok, diz }) {
  const das = daQual('das-12-2026.pdf');
  const PELO_LINK = { caminho: `/financeiro?chegou=${das.id}`, espera: '[data-passo]' };
  let a = await abrir(1280, { ...PELO_LINK, S: COM_GUIAS });
  ok(await passo(a.page, 'campos'), 'o link de um aviso: abre direto na guia');
  await a.page.keyboard.press('Escape');
  ok((await sumiu(painel(a.page, GAVETA))) && !new URL(a.page.url()).search, `o link de um aviso: fechada, o endereço fica limpo — ${new URL(a.page.url()).search || 'limpo'}`);
  await fim(a, 'o link de um aviso');

  a = await abrir(1280, { ...PELO_LINK, S: { ...COM_GUIAS, falhas: [{ rota: `POST ${GUIAS}/${das.id}/abrir`, status: 500 }] } });
  await diz(painel(a.page, GAVETA), ['A guia não abriu', NAO_ABRIU], 'não abriu: a gaveta diz');
  await botao(painel(a.page, GAVETA), 'Tentar de novo').click();
  ok(await passo(a.page, 'campos'), 'não abriu: "Tentar de novo" abre');
  // outra pessoa mexeu nela com a gaveta aberta
  a.S.chegou.guias = a.S.chegou.guias.map((v) => (v.id === das.id ? { ...v, versao: 3 } : v));
  await botao(painel(a.page, GAVETA), 'Conferir e guardar').click();
  await diz(painel(a.page, GAVETA), [R['recusa · o arquivo mudou'].corpo.message], 'mudou com a gaveta aberta: a tela diz, e nada é guardado');
  ok(!a.S.conferiu.length, 'mudou com a gaveta aberta: nada foi conferido');
  await fim(a, 'não abriu, e mudou no meio');

  for (const [nome, S, frase] of [
    ['o arquivo já saiu', { cena: 'mandado' }, R['recusa · o arquivo saiu'].corpo.message],
    ['já conferida', { ...COM_GUIAS, falhas: [{ rota: `POST ${GUIAS}/${das.id}/abrir`, ...R['recusa · guia já conferida'] }] }, R['recusa · guia já conferida'].corpo.message],
  ]) {
    a = await abrir(1280, { ...PELO_LINK, S });
    await diz(painel(a.page, GAVETA), ['A guia não abriu', frase], `${nome}: a gaveta diz por quê`);
    ok((await botao(painel(a.page, GAVETA), 'Tentar de novo').count()) === 0, `${nome}: não há o que tentar de novo`);
    await fim(a, nome);
  }

  // a leitura do que chegou falha, e a agenda continua dizendo o que sabe
  a = await abrir(1280, { ...NA_AGENDA, S: { ...COM_GUIAS, falhas: [{ rota: `GET ${GUIAS}`, status: 500 }] } });
  await diz(quadro(a.page, PEDE), ['Não consegui ver agora as guias que o escritório mandou pela página dele.', '1 coisa pede você.'], 'a leitura das guias falhou: a agenda continua inteira');
  await botao(quadro(a.page, PEDE), 'Tentar de novo').click();
  await diz(quadro(a.page, PEDE), ['O escritório mandou 5 guias.'], 'a leitura das guias falhou: "Tentar de novo" as traz');
  await fim(a, 'a agenda sem ler as guias');
  a = await abrir(1280, { ...NA_AGENDA, S: { cena: 'mandado' } });
  a.S.chegou = { erro: true };
  await a.page.reload();
  await diz(quadro(a.page, PEDE), ['1 coisa pede você.'], 'a resposta fora do formato: o quadro é o de sempre');
  ok(!/Algo deu errado|O escritório mandou/.test(await a.page.locator('body').textContent()), 'a resposta fora do formato: nada quebra');
  await fim(a, 'a agenda com a resposta fora do formato');

  // "Conferir" no pacote do mês leva à guia, na agenda
  a = await abrir(1280, { S: COM_GUIAS });
  await botao(quadro(a.page, CHEGOU), `Conferir ${das.nome}`).click();
  ok(await passo(a.page, 'campos'), '"Conferir" no pacote do mês: abre a guia em Impostos e obrigações');
  await fim(a, 'do pacote para a agenda');
}

async function oGerente({ abrir, fim, ok }) {
  for (const [onde, opcoes] of [['o pacote do mês', { espera: '#pacote-partes' }], ['o link de uma guia', { caminho: `/financeiro?chegou=${daQual('das-12-2026.pdf').id}`, espera: 'main' }]]) {
    const a = await abrir(1280, { ...opcoes, token: GERENTE, S: { ...COM_GUIAS, nivel: 'gerente' } });
    await a.page.waitForLoadState('networkidle');
    ok(!a.S.pedidos.some((p) => p.includes(GUIAS)) && !a.S.doPresidente.length, `gerente, ${onde}: nada das guias é pedido ao servidor — ${mostrar(a.S.pedidos.filter((p) => p.includes(GUIAS)))}`);
    const t = await a.page.locator('body').textContent();
    ok(!/escritório mandou|contracheque|das-12-2026/i.test(t) && (await a.page.getByRole('dialog').count()) === 0, `gerente, ${onde}: nada delas aparece`);
    await fim(a, `gerente, ${onde}`);
  }
}

// ── o layout: cada peça aberta, em cada largura ─────────────────────────────────────────────────────
async function oLayout({ abrir, abrirPagina, fim, conferir, foto, larguras }) {
  async function percorrer(page, nome, peca, sel) {
    for (const w of larguras) {
      await page.setViewportSize({ width: w, height: w < 700 ? 820 : 900 });
      await conferir(page, `${w}px ${nome}`, peca, sel);
      if (!FOTOS.includes(w)) continue;
      await page.setViewportSize({ width: w, height: 1700 });
      await peca.screenshot({ path: foto(`${nome.normalize('NFD').replace(/[^\w ]/g, '').trim().replace(/\s+/g, '-')}-${w}.png`) }).catch(() => {});
    }
    await page.setViewportSize({ width: 1280, height: 900 });
  }
  const trocar = comNomesEMilhoes;
  const comprido = 'documento-de-arrecadacao-do-simples-nacional-da-empresa-inteira-12-2026.pdf';

  let a = await abrirPagina(1280, { k: DA_FOLHA, trocar });
  a.S.k.pagina = R['guias · página com a devolvida'].pagina;
  await entrar(a.page);
  await percorrer(a.page, 'página, o que já foi mandado', aVolta(a.page), 'main, [data-pagina-do-escritorio]');
  await seletor(a.page).setInputFiles([arquivo(comprido), arquivo('recado-do-escritorio-para-a-loja-sobre-as-guias.docx', 'application/msword'), arquivo('gigante.pdf', 'application/pdf', 10 * 1024 * 1024 + 1)]);
  await percorrer(a.page, 'página, os arquivos escolhidos', aVolta(a.page), 'main, [data-pagina-do-escritorio]');
  await fim(a, 'layout, a página da folha');
  a = await abrirPagina(1280, { k: DO_FISCAL, trocar });
  await entrar(a.page);
  await seletor(a.page).setInputFiles([arquivo('das-12-2026 (1).pdf'), arquivo('exame.pdf'), arquivo('darf-12-2026.jpg', 'image/jpeg')]);
  await botao(aVolta(a.page), 'Mandar à loja').click();
  await a.page.locator('[data-entregou]').waitFor();
  await percorrer(a.page, 'página, o que houve com cada um', aVolta(a.page), 'main, [data-pagina-do-escritorio]');
  await fim(a, 'layout, a página do fiscal');

  a = await abrir(1280, { S: { ...COM_GUIAS, trocar } });
  a.S.chegou.guias[2] = R['feito · guia devolvida'].resposta.chegou.guias[0];
  a.S.chegou.guias[0].sai = R['guias · perto de sair'].guias[0].sai;
  await a.page.reload();
  await quadro(a.page, CHEGOU).waitFor();
  await percorrer(a.page, 'pacote, o que chegou', quadro(a.page, CHEGOU), 'main');
  await quadro(a.page, CHEGOU).getByRole('button', { name: /^Não é isto/ }).last().click();
  await percorrer(a.page, 'devolver o contracheque', a.page.getByRole('dialog'));
  await fim(a, 'layout, o pacote do mês');

  a = await abrir(1280, { ...NA_AGENDA, S: { ...COM_GUIAS, trocar } });
  await quadro(a.page, PEDE).getByRole('button', { name: /^Conferir/ }).first().waitFor();
  await percorrer(a.page, 'O que pede você, com as guias', quadro(a.page, PEDE), 'main');
  const conferirA = (i) => quadro(a.page, PEDE).getByRole('button', { name: /^Conferir/ }).nth(i).click();
  const g = painel(a.page, GAVETA);
  await conferirA(1);
  await passo(a.page, 'parou');
  await percorrer(a.page, 'gaveta, a foto da folha', g);
  await a.page.keyboard.press('Escape');
  await sumiu(g);
  await conferirA(3);
  await passo(a.page, 'campos');
  await a.page.keyboard.press('Escape');
  await sumiu(g);
  await conferirA(3);
  await passo(a.page, 'campos');
  await percorrer(a.page, 'gaveta, os campos lidos', g);
  await botao(g, 'Não é isto').click();
  await percorrer(a.page, 'devolver a guia', painel(a.page, DEVOLVER));
  await a.page.keyboard.press('Escape');
  await botao(g, 'Conferir e guardar').click();
  await passo(a.page, 'resultado');
  await percorrer(a.page, 'gaveta, a guia segurada', g);
  await a.page.keyboard.press('Escape');
  await sumiu(g);
  await conferirA(0);
  await passo(a.page, 'parou');
  await percorrer(a.page, 'gaveta, o papel de saúde', g);
  await fim(a, 'layout, a agenda');
}

// ── a ordem ─────────────────────────────────────────────────────────────────────────────────────────
const BLOCOS = { aPagina, aFolhaNaPagina, aPaginaNoResto, oPacote, naAgenda, asOutras, peloEndereco, oGerente, oLayout };

/** Impostos e obrigações por cima do servidor do pacote: a lista é a de antes ou a de depois de conferir o DAS. */
async function ligarAAgenda(page, S) {
  await page.route('**/api/v1/agenda-obrigacoes**', (route) => aAgenda(route, S).catch(() => {}));
  await page.route('**/api/v1/agenda-obrigacoes/**', (route) => aAgenda(route, S).catch(() => {}));
}
async function aAgenda(route, S) {
  const req = route.request();
  const caminho = decodeURIComponent(new URL(req.url()).pathname.replace(/^.*\/api\/v1\/agenda-obrigacoes/, ''));
  const rota = `${req.method()} ${caminho}`;
  const responda = (r) => responder(route, S.trocar(structuredClone(r)));
  if (S.nivel === 'gerente') return responder(route, A['lista · gerente'] ?? A['lista · desligada']);
  switch (rota) {
    case 'GET ':
      return responda(R[S.conferiu.includes(DO_DAS.id) ? 'agenda · lista depois' : 'agenda · lista']);
    case 'GET /decimo-terceiro':
      return responda(A['13º · falta']);
    case 'GET /caixa':
      return responda(A['caixa · falta']);
    case 'GET /pin':
      return responda(A.pin);
    case 'GET /ajustes':
      return responda(A['ajustes · começo']);
    case `GET /${DO_DAS.id}`:
      return responda(S.lancou.length ? LANCAR.resposta.obrigacao : R['agenda · o DAS com a guia']);
    case `POST /guias/${DAS.resposta.guia.guia.id}/lancar`: {
      const corpo = req.postDataJSON();
      if (corpo.pin !== PIN || !isDeepStrictEqual(corpo, LANCAR.corpo)) break;
      S.lancou.push(corpo);
      return responda(LANCAR.resposta);
    }
  }
  S.desconhecidos.push(`agenda: ${rota} ${umaLinha(req.postData() ?? '', 200)}`);
  return responder(route, { statusCode: 500, message: 'Ninguém gravou esta resposta.' }, 500);
}

export default async function roteiroPacoteGuias({ nav, base, ok, foto, larguras }) {
  const abertos = new Set();
  async function preparar(w, campos) {
    const S = Object.assign(servidor(campos), { lancou: [] });
    const ctx = await nav.newContext({ viewport: { width: w, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900, acceptDownloads: true });
    abertos.add(ctx);
    await relogioEm(ctx, AGORA);
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    const erros = [];
    page.on('pageerror', (e) => erros.push(e.message));
    await ligarServidor(page, S);
    await ligarAAgenda(page, S);
    return { ctx, page, erros, S };
  }
  /** O Financeiro de quem está logado: na aba do pacote, ou onde o endereço levar. */
  async function abrir(w, { token = PRESIDENTE, caminho = '/financeiro?pacote=mes', espera = '#pacote-partes', S: campos = {} } = {}) {
    const a = await preparar(w, campos);
    await comALojaEscolhida(a.ctx, CENTRO);
    await a.ctx.addInitScript((t) => localStorage.setItem('regen_token', t), token);
    await a.page.goto(base + caminho, { waitUntil: 'domcontentloaded' });
    await a.page.waitForSelector(espera);
    return a;
  }
  async function abrirPagina(w, campos) {
    const a = await preparar(w, campos);
    await a.page.goto(`${base}/k/${ENDERECO}`, { waitUntil: 'domcontentloaded' });
    await a.page.waitForSelector('[data-pagina-do-escritorio]:not([data-estado="lendo"])');
    return a;
  }
  async function fim({ ctx, page, erros, S }, rotulo) {
    const quebrou = /Algo deu errado/.test((await page.locator('body').textContent().catch(() => '')) ?? '');
    const achados = [...erros, ...S.desconhecidos.map((x) => `sem resposta gravada: ${x}`), ...(quebrou ? ['a tela mostrou "Algo deu errado"'] : [])];
    ok(!achados.length, `${rotulo}: sem erro na página, e nada pedido que o servidor não conheça — ${umaLinha(achados.join(' | '), 400) || 'nada'}`);
    abertos.delete(ctx);
    await ctx.close();
  }
  async function diz(loc, trechos, rotulo, prazo) {
    const v = await chega(loc, trechos.filter(Boolean), prazo);
    ok(v.ok, `${rotulo}${v.ok ? '' : ` — faltou ${umaLinha(v.faltam.join(' | '), 400)}`}`);
  }
  const C = { abrir, abrirPagina, fim, ok, diz, foto, larguras, conferir: conferencias(ok).conferir };
  const so = (process.env.ROTEIRO_SO ?? '').split(',').filter(Boolean);
  const desconhecido = so.find((n) => !BLOCOS[n]);
  if (desconhecido) throw new Error(`Não existe o bloco "${desconhecido}". Existem: ${Object.keys(BLOCOS).join(', ')}.`);
  for (const [nome, bloco] of Object.entries(BLOCOS)) {
    if (so.length && !so.includes(nome)) continue;
    try {
      await bloco(C);
    } catch (e) {
      ok(false, `${nome}: o bloco parou — ${umaLinha(e?.stack ?? e, 700)}`);
    } finally {
      for (const ctx of abertos) await ctx.close().catch(() => {});
      abertos.clear();
    }
  }
}
