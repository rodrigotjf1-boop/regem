// Roteiro de tela — Pessoas › Candidatos › VAGAS ABERTAS e a página em que a pessoa escolhe o horário da entrevista (`/h/<código>`): as vagas em
// ordem, fase CV4, mig 664 (`mockups/regem-campanhas-e-vagas.html`, CV-10 a CV-14). A parte só existe com `VAGAS_EM_ORDEM=1`: sem a chave, a página é a
// de sempre.
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: o servidor simulado é o de `vagas-em-ordem-simulada.mjs`, com `vagas-em-ordem-respostas.json` gravado e conferido
// pela `vagas-em-ordem-pg.spec.ts` (V47, ERR-1919). Cada gravação só é aceita com o corpo que a porta lê: o que a tela mandar diferente reprova no
// fim da parte, com o corpo dela.
//
//  • Em cada largura, com CADA peça ABERTA: a parte inteira, a ficha com a conta, a que tem um texto escrito para a IA, a que a lei não deixa, a com
//    entrevista, e cada diálogo; a vista do gerente; os nomes mais compridos; os estados; e a página pública em cada situação — sem barra para o lado,
//    nada fora da janela, nenhum texto vazando nem esmagado; o Esc fecha só o painel de cima.
//  • Numa largura: convidar (o que saiu, o que falta mandar do próprio WhatsApp e quem ficou de fora) e a promessa do aviso só a quem o recebe; a
//    resposta que se perdeu, com a mesma chave (V149); a ordem das fichas, que é a do servidor; responder; o texto que a lei não deixa; os horários;
//    o aviso ao banco com a frase e o PIN; os ajustes; o que mudou no meio (V141); a falha de dentro, que nunca aparece com o texto dela (V37); o
//    gerente, que não gasta nem ajusta; a página sem a chave; e a página pública, com duas pessoas no mesmo horário.
import { comALojaEscolhida, umaLinha } from './comum.mjs';
import {
  ABRIR, AGORA, AJUSTES, AVISAR, BANCO, CENTRO, CODIGO, COMPRIDO, comNomesCompridos, CONVIDAR, CONVITE, ESCOLHER, FECHAR, FICHA, GERENTE, GUARDAR, HORARIOS, LER, ligarServidor, LINK, MANDEI, MUDAR,
  NAO_POSSO, PIN, PRESIDENTE, R, RESPONDER, servidor, TELA, TEXTOS, TIRAR,
} from './vagas-em-ordem-simulada.mjs';
import { alerta, ate, avisou, botao, chega, conferencias, focoEm, igual, painel, relogioEm, semAvisos, sumiu } from './medidas.mjs';

const LARGURAS_DA_FOTO = [375, 1440];
const alturaDe = (w) => (w < 700 ? 820 : 900);
const LISTA = 'vagas-em-ordem-titulo';
/** Só o que é da parte nova: a página de Candidatos tem as abas, que já existiam. */
const PARTE = '#vagas-em-ordem-parte';
const DE_DENTRO_NA_TELA = /ocorreu um erro interno|internal_error/i;
/** Aprovar e recusar são da ficha inteira, com o PIN: nada aqui decide sobre ninguém. */
const DECIDE = /^(aprovar|recusar|reprovar|contratar|não seguir|descartar)\b/i;
const NOMES = TELA.fichas.map((f) => f.nome);

export default async function roteiroVagasEmOrdem({ nav, base, ok, foto, larguras }) {
  const { conferir, esc } = conferencias(ok);
  /** Os trechos na tela, até o prazo. */
  const mostra = async (loc, trechos, rotulo) => {
    const r = await chega(loc, trechos);
    ok(r.ok, `${rotulo}${r.ok ? '' : ` (falta: ${umaLinha(r.faltam.join(' | '), 300)}; veio: ${umaLinha(r.t, 200)})`}`);
  };
  /** Uma condição, com o prazo dela: o que se vê chega um instante depois da ação. */
  const fica = async (cond, rotulo) => ok(await ate(cond), rotulo);

  async function contexto(w, S) {
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900, permissions: ['clipboard-read', 'clipboard-write'] });
    await relogioEm(ctx, AGORA);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await ligarServidor(ctx, page, S);
    return { ctx, page, erros, S, main: page.locator('main') };
  }
  async function abrir(w, { S = servidor(), espera = `#${LISTA}` } = {}) {
    const t = await contexto(w, S);
    await comALojaEscolhida(t.ctx, CENTRO);
    await t.ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), S.gerente ? GERENTE : PRESIDENTE);
    await t.page.goto(`${base}/candidatos`);
    await t.main.locator(espera).first().waitFor({ state: 'visible', timeout: 20000 });
    return t;
  }
  /** A página pública: sem login, e com o aparelho guardando o de outra pessoa, que ela não pode mandar. */
  async function aPublica(w, { S = servidor(), codigo = CODIGO, comLogin = false } = {}) {
    const t = await contexto(w, S);
    if (comLogin) await t.ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), PRESIDENTE);
    await t.page.goto(`${base}/h/${codigo}`);
    await t.page.locator('main[data-entrevista]:not([data-entrevista="lendo"])').waitFor({ state: 'visible', timeout: 20000 });
    return t;
  }
  /** O fim de cada parte: a tela não caiu, nada pedido com outro corpo, e a falha de dentro nunca com o texto dela. */
  async function fim({ ctx, page, erros, S }, onde) {
    ok(!erros.length, `${onde}: sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '), 300)})` : ''}`);
    ok(!(await page.getByText('Algo deu errado', { exact: true }).count()), `${onde}: a tela não caiu`);
    ok(!S.desconhecidos.length, `${onde}: nada pedido fora das rotas nem com outro corpo${S.desconhecidos.length ? ` (${umaLinha(S.desconhecidos.join(', '), 500)})` : ''}`);
    ok(!DE_DENTRO_NA_TELA.test(await page.locator('body').innerText()), `${onde}: a falha de dentro não aparece com o texto dela`);
    await ctx.close();
  }
  const envios = (S, rota) => S.envios.filter((e) => e.rota === rota);
  const corpo = (S, rota) => envios(S, rota).at(-1)?.corpo ?? {};

  // ── onde se toca ──
  const parte = (main, nome) => main.getByRole('button', { name: nome, exact: true });
  const situacao = (main, nome) => main.locator('[role="group"][aria-label="Situação"]').getByRole('button', { name: new RegExp(`^${nome} \\d+$`) });
  /** Os nomes das fichas, na ordem em que a lista as mostra. */
  const naLista = (main) => main.getByRole('button', { name: /^Abrir: / }).evaluateAll((L) => L.map((b) => b.getAttribute('aria-label').replace('Abrir: ', '')));
  /** Abre um painel pelo botão e devolve o painel já na tela. */
  async function pelo(onde, nome, titulo) {
    await botao(onde, nome).first().click();
    const p = painel(onde.page(), titulo);
    await p.waitFor({ state: 'visible', timeout: 8000 });
    return p;
  }
  /** A gaveta de uma ficha, lida. */
  async function aFicha(main, nome) {
    const g = await pelo(main, `Abrir: ${nome}`, nome);
    await g.getByText('Por que está nesta ordem', { exact: true }).waitFor({ state: 'visible', timeout: 8000 });
    return g;
  }
  const semDecisao = async (loc, onde) => {
    const nomes = await loc.getByRole('button').evaluateAll((L) => L.map((b) => (b.getAttribute('aria-label') || b.textContent || '').trim()));
    const demais = nomes.filter((n) => DECIDE.test(n));
    ok(!demais.length, `${onde}: nenhum botão aprova nem recusa${demais.length ? ` (${demais.join(' | ')})` : ''}`);
  };

  // ── em cada largura, cada peça aberta ──────────────────────────────────────────────────────────────────
  for (const w of larguras) {
    const tirar = async (page, nome, altura) => {
      if (!LARGURAS_DA_FOTO.includes(w)) return;
      if (altura) await page.setViewportSize({ width: w, height: altura });
      await page.screenshot({ path: foto(`vagas-em-ordem-${nome}-${w}.png`) });
      if (altura) await page.setViewportSize({ width: w, height: alturaDe(w) });
    };
    /** A peça aberta, medida; e o Esc de volta ao que está embaixo. */
    const medida = async (page, p, rotulo, deBaixo, sair = true) => {
      await conferir(page, rotulo, p);
      if (sair) await esc(page, p, deBaixo, rotulo);
    };

    // 1. o dia do desenho, para o presidente
    {
      const t = await abrir(w);
      const { page, main } = t;
      ok((await parte(main, 'Vagas abertas').getAttribute('aria-pressed')) === 'true', `${w}: a página abre em Vagas abertas`);
      await mostra(
        main,
        ['As duas lojas', 'A vaga aberta', 'Chapa, Loja Centro', 'Sexta a domingo, das 18:00 às 02:00', 'há 14 dias', '5 pessoas têm experiência e podem no horário inteiro.', 'Falta chamar 4.', 'Os horários de entrevista',
          'Quarta, 14/04, às 15:00', 'Cris Souza', '4 livres. Um horário é de uma pessoa só.', 'Onde a vaga está', 'Página da loja', '9 fichas', 'No ar', 'Catho', 'InfoJobs', 'Sine', '34 pessoas que aceitaram receber',
          'Onde as pessoas desistem', 'Abriram a página', '212', 'Contratadas', '17 pararam nas perguntas da condução', 'As fichas, na ordem para olhar', 'Ver primeiro', 'Tem um texto escrito para a IA', 'A lei não deixa'],
        `${w}: a parte inteira, com os números do servidor`,
      );
      ok(igual(await naLista(main), NOMES), `${w}: as fichas na ordem do servidor`);
      await conferir(page, `${w}: a parte Vagas abertas`, main, PARTE);
      await semDecisao(main, `${w}: a parte`);
      await tirar(page, 'parte', w < 700 ? 6200 : 2300);

      const ariel = await aFicha(main, 'Ariel Souza');
      await mostra(ariel, ['Chapa, Loja Centro', 'Sem resposta há 4 dias', 'Experiência na função', 'Mais de 2 anos', '3 de 3', 'Horário da vaga', 'Quando começa', '1 de 1', '7 de 7', 'Empatou, vem primeiro quem chegou antes.', 'O que nunca conta', 'Sexo, idade, raça, estado civil, filhos, deficiência, foto, bairro e saúde.'], `${w}: a ficha com a conta`);
      await semDecisao(ariel, `${w}: a ficha`);
      await tirar(page, 'ficha', w < 700 ? 1500 : undefined);
      await medida(page, ariel, `${w}: a ficha`, null, false);
      const umaSo = await pelo(ariel, 'Convidar', 'Convidar para a entrevista');
      await mostra(umaSo, ['Ariel Souza, para a vaga de Chapa, Loja Centro.', 'Vão junto os 4 horários livres.'], `${w}: convidar uma pessoa, de dentro da ficha`);
      await medida(page, umaSo, `${w}: convidar uma pessoa`, ariel);
      const responder = await pelo(ariel, 'Responder', 'Responder');
      await fica(async () => (await responder.locator('#resposta-texto').inputValue()) === R['ficha · ariel'].resposta, `${w}: a resposta já vem escrita`);
      await medida(page, responder, `${w}: responder`, ariel);
      await esc(page, ariel, null, `${w}: a ficha`);

      const kim = await aFicha(main, 'Kim Souza');
      await mostra(kim, ['Tem um texto escrito para a IA', 'Ele não muda nada na ordem.', 'O que a pessoa escreveu', 'Aprendo rápido.', '4 de 7'], `${w}: a ficha com um texto escrito para a IA`);
      const { texto, marcas } = R['ficha · kim'].escreveu[0];
      ok((await kim.locator('mark').textContent()) === texto.slice(marcas[0].de, marcas[0].ate), `${w}: só o trecho escrito para a IA está marcado`);
      await tirar(page, 'texto-para-a-ia', w < 700 ? 1500 : undefined);
      await medida(page, kim, `${w}: o texto escrito para a IA`);

      const juci = await aFicha(main, 'Juci Souza');
      await mostra(juci, ['A lei não deixa nesta vaga', 'Quem tem menos de 18 anos não trabalha depois das 22:00.', 'Não entra na ordem desta vaga.'], `${w}: a que a lei não deixa`);
      ok((await botao(juci, 'Convidar').count()) === 0, `${w}: a que a lei não deixa não tem "Convidar"`);
      await medida(page, juci, `${w}: a que a lei não deixa`);

      const cris = await aFicha(main, 'Cris Souza');
      await mostra(cris, ['Entrevista marcada', 'Quarta, 14/04, às 15:00.'], `${w}: a com entrevista`);
      await medida(page, cris, `${w}: a com entrevista`, null, false);
      const outro = await pelo(cris, 'Mudar o horário', 'Mudar o horário da entrevista');
      await mostra(outro, ['O horário de antes fica livre assim que você mandar.'], `${w}: mudar o horário diz o que acontece com o de antes`);
      await medida(page, outro, `${w}: mudar o horário`, cris);
      await esc(page, cris, null, `${w}: a com entrevista`);

      const convidar = await pelo(main, 'Convidar para a entrevista', 'Convidar para a entrevista');
      await mostra(convidar, ['Para a vaga de Chapa, Loja Centro.', 'Ariel Souza, mais de 2 anos', 'Tai Souza, até 6 meses', 'Vão junto os 4 horários livres. Quem responde primeiro escolhe primeiro.'], `${w}: convidar quem está pronto`);
      await tirar(page, 'convidar');
      await medida(page, convidar, `${w}: convidar`);

      for (const [nome, titulo, trechos] of [
        ['Mudar os dias e o horário', 'Mudar a vaga', ['Chapa, Loja Centro.', 'Do dia seguinte.', 'Quem já tem entrevista continua com o horário dela.']],
        ['Fechar a vaga', 'Fechar a vaga', ['Ela sai da Página de vagas', 'É a última vaga da loja']],
        ['Abrir mais horários', 'Abrir mais horários', ['Na Loja Centro.', 'Cada conversa tem 30 minutos.']],
        ['Tirar: quarta, 14/04, às 15:30', 'Tirar este horário', ['quarta, 14/04, às 15:30', 'Ninguém escolheu este horário.']],
        ['Copiar o texto: Catho', 'O texto para Catho', ['Pode mudar antes de copiar', 'a lei proíbe', 'com a marca de Catho']],
        ['Avisar: o banco de talentos', 'Avisar o banco de talentos', ['34 pessoas que aceitaram receber', 'R$ 10,94', 'R$ 300,00', 'enviar 34']],
        ['Abrir uma vaga', 'Abrir uma vaga', ['A loja', 'Os dias', 'A ordem das fichas sai destes dias e deste horário.']],
        ['Ajustes', 'Ajustes das vagas', ['O que pesa mais na ordem', 'Avisar de ficha sem resposta', 'Lembrar a pessoa da entrevista', 'Só uma pessoa, com o PIN', 'Nunca contam']],
        ['Ver o que mudou', 'A conversa pergunta menos', ['Cinco das 16 perguntas eram sobre a condução', 'a conversa tem 11 perguntas']],
      ]) {
        const d = await pelo(main, nome, titulo);
        if (titulo === 'Avisar o banco de talentos') await d.locator('#banco-pin').waitFor({ state: 'visible', timeout: 8000 });
        await mostra(d, trechos, `${w}: ${titulo}`);
        await tirar(page, titulo.toLowerCase().normalize('NFD').replace(/[^a-z]+/g, '-'));
        await medida(page, d, `${w}: ${titulo}`);
      }
      await fim(t, `${w}: o presidente`);
    }

    // 2. a vista do gerente
    {
      const t = await abrir(w, { S: servidor({ gerente: true }) });
      const { page, main } = t;
      await mostra(main, ['Loja Centro', 'Só o presidente', 'Este quadro soma as lojas. Só o presidente vê.'], `${w}: a parte do gerente`);
      ok((await botao(main, 'Ajustes').count()) + (await botao(main, 'Avisar: o banco de talentos').count()) === 0, `${w}: o gerente não ajusta nem gasta`);
      ok(!/R\$|teto/i.test(await main.innerText()), `${w}: o gerente não vê dinheiro nem o teto`);
      await conferir(page, `${w}: a parte do gerente`, main, PARTE);
      await tirar(page, 'gerente', w < 700 ? 5200 : 2000);
      const g = await aFicha(main, 'Ariel Souza');
      await medida(page, g, `${w}: a ficha do gerente`);
      await fim(t, `${w}: o gerente`);
    }

    // 3. o nome mais comprido
    {
      const t = await abrir(w, { S: servidor({ aoLer: comNomesCompridos }) });
      const { page, main } = t;
      await conferir(page, `${w}: a parte com nomes compridos`, main, PARTE);
      await tirar(page, 'nomes', w < 700 ? 7200 : 2600);
      const g = await aFicha(main, COMPRIDO);
      await medida(page, g, `${w}: a ficha com o nome comprido`);
      const c = await pelo(main, 'Convidar para a entrevista', 'Convidar para a entrevista');
      await c.locator('#convite-mensagem').waitFor({ state: 'visible', timeout: 8000 });
      await medida(page, c, `${w}: convidar com nomes compridos`);
      await fim(t, `${w}: nomes compridos`);
    }

    // 4. como a loja pode estar
    for (const [tela, trechos] of [
      ['convidou', ['Convite mandado hoje', 'Convite pronto, falta mandar', 'Falta chamar 2.']],
      ['sem horário', ['0 livres']],
      ['falta dizer os dias', ['Chapa, Loja Centro: faltam os dias e o horário', 'Dizer os dias e o horário']],
      ['nenhuma ficha', ['Nenhuma ficha', 'Nenhuma ficha para as vagas abertas ainda.', 'Ninguém abriu a Página de vagas nos últimos 30 dias.']],
      ['nenhuma vaga', ['Nenhuma vaga aberta', 'Abrir uma vaga']],
      ['sem a página', ['Loja Centro e Loja Norte ainda não têm a Página de vagas.', 'Montar a página']],
    ]) {
      const t = await abrir(w, { S: servidor({ tela }), espera: PARTE });
      await mostra(t.main, trechos, `${w}: ${tela}`);
      await conferir(t.page, `${w}: ${tela}`, t.main, PARTE);
      await fim(t, `${w}: ${tela}`);
    }

    // 5. a página em que a pessoa escolhe
    for (const [pagina, trechos] of [
      ['escolher', ['Escolha o horário da entrevista', 'Para a vaga de Chapa, na Loja Centro.', 'Que horas é melhor para você?', 'Quarta, 14/04, às 15:30', 'Quinta, 15/04, às 15:30', 'Marcar este horário', 'Não posso em nenhum deles']],
      ['marcado', ['Entrevista marcada', 'Quarta, 14/04, às 15:30, na Loja Centro.', 'Ao chegar, fale com Gil.', 'Não vou poder ir']],
      ['avisado', ['Aviso recebido', 'responda a mensagem dela no WhatsApp']],
      ['encerrado', ['O link venceu', 'Este link não vale mais.']],
    ]) {
      const t = await aPublica(w, { S: servidor({ pagina }) });
      await mostra(t.main, trechos, `${w}: a página, ${pagina}`);
      await conferir(t.page, `${w}: a página, ${pagina}`, t.main, 'body');
      await tirar(t.page, `pagina-${pagina}`);
      if (pagina === 'marcado') {
        await botao(t.main, 'Não vou poder ir').click();
        await conferir(t.page, `${w}: a página pergunta antes de desmarcar`, t.main.getByRole('group', { name: 'Avisar a loja que você não vai poder ir?' }), 'body');
      }
      await fim(t, `${w}: a página, ${pagina}`);
    }
  }

  // ── numa largura, o que cada toque faz ─────────────────────────────────────────────────────────────────
  const W = 1280;

  // 6. convidar: o que saiu, o que falta mandar e quem ficou de fora
  {
    const t = await abrir(W);
    const { ctx, page, main, S } = t;
    const d = await pelo(main, 'Convidar para a entrevista', 'Convidar para a entrevista');
    await d.locator('#convite-mensagem').waitFor({ state: 'visible', timeout: 8000 });
    const [ariel, jaci, rafa, tai] = TELA.vagas[0].chamar;
    await d.getByLabel(/^Tai Souza/).uncheck();
    await botao(d, 'Convidar').click();
    const falta = painel(page, 'Falta mandar do seu WhatsApp');
    await falta.waitFor({ state: 'visible', timeout: 8000 });
    const foi = corpo(S, CONVIDAR);
    ok(igual([...foi.candidatoIds].sort(), [ariel.id, jaci.id, rafa.id].sort()) && !foi.candidatoIds.includes(tai.id), 'vai só quem ficou marcado');
    ok(foi.mensagem === R['convite · chapa'].mensagem && !('mudar' in foi), 'com a mensagem que a tela mostrou');
    await mostra(falta, ['2 convites mandados. Eu aviso no WhatsApp quando escolherem.', 'Rafa Souza', 'Ficou de fora', 'Juci Souza: a lei não deixa nesta vaga.'], 'o que saiu, o que falta e quem ficou de fora');
    await conferir(page, 'o que falta mandar', falta);
    const link = falta.getByRole('link', { name: /^Abrir a conversa/ });
    ok(/^https:\/\/wa\.me\/\d+\?text=.*%2Fh%2F/.test((await link.getAttribute('href')) ?? ''), 'a conversa vai com a mensagem e o link do horário');
    const nova = ctx.waitForEvent('page');
    await link.click();
    await (await nova).close();
    await fica(async () => envios(S, MANDEI).length === 1 && envios(S, MANDEI)[0].p.includes(R['feito · convidou'].convites[2].id), 'o toque no link anota que o convite foi mandado');
    await botao(falta, 'Pronto').click();
    ok(await sumiu(falta), '"Pronto" fecha');
    await mostra(main, ['Convite mandado hoje', 'Convite pronto, falta mandar', 'Falta chamar 2.'], 'e a lista já é a de depois do convite');

    // O que ficou pronto e ninguém mandou se manda pela ficha, com um link novo.
    const g = await aFicha(main, 'Rafa Souza');
    await mostra(g, ['Convite pronto, falta mandar'], 'a ficha diz que falta mandar');
    const mandar = await pelo(g, 'Mandar o convite', 'Mandar do seu WhatsApp');
    const outra = ctx.waitForEvent('page');
    await mandar.getByRole('link', { name: /^Abrir a conversa/ }).click();
    await (await outra).close();
    await fica(async () => envios(S, LINK).length === 1 && envios(S, MANDEI).length === 2, 'com o link novo, e o toque anotado');
    await botao(mandar, 'Pronto').click();
    ok(await sumiu(mandar), 'e fecha');
    await fim(t, 'convidar');
  }

  // 6b. a promessa do aviso, só a quem o recebe
  for (const [avisa, frase] of [[true, 'Convite mandado. Eu aviso no WhatsApp quando a pessoa escolher.'], [false, 'O horário que a pessoa escolher aparece aqui, em "Os horários de entrevista".']]) {
    const t = await abrir(W, { S: servidor({ convidou: { ...R['feito · convidou'], convites: [R['feito · convidou'].convites[1]], fora: [], avisa } }) });
    const g = await aFicha(t.main, 'Ariel Souza');
    const d = await pelo(g, 'Convidar', 'Convidar para a entrevista');
    await d.locator('#convite-mensagem').waitFor({ state: 'visible', timeout: 8000 });
    await botao(d, 'Convidar').click();
    ok(await avisou(t.page, frase), `quem ${avisa ? 'recebe o aviso' : 'não recebe o aviso'} lê: ${frase}`);
    if (!avisa) ok(!(await t.page.getByText('Eu aviso', { exact: false }).count()), 'e a tela não promete o que não faz');
    await fim(t, `a promessa, ${avisa ? 'com' : 'sem'} o aviso`);
  }

  // 7. a resposta que se perdeu: o mesmo toque não convida duas vezes
  {
    const S = servidor({ perdidas: { [CONVIDAR]: 1 } });
    const t = await abrir(W, { S });
    const d = await pelo(t.main, 'Convidar para a entrevista', 'Convidar para a entrevista');
    await d.locator('#convite-mensagem').waitFor({ state: 'visible', timeout: 8000 });
    await botao(d, 'Convidar').click();
    await mostra(d, ['Toque de novo: se o convite já saiu, não vai duas vezes.'], 'a resposta que se perdeu diz o que fazer');
    await botao(d, 'Convidar').click();
    await painel(t.page, 'Falta mandar do seu WhatsApp').waitFor({ state: 'visible', timeout: 8000 });
    const [um, dois] = envios(S, CONVIDAR).map((e) => e.corpo.pedido);
    ok(um && um === dois, 'o segundo toque leva a mesma chave');
    await fim(t, 'a resposta que se perdeu');
  }

  // 8. a ordem é a do servidor, com e sem filtro, e o texto escrito para a IA não a muda
  {
    const t = await abrir(W);
    const { main } = t;
    const da = (sit) => TELA.fichas.filter((f) => f.situacao === sit).map((f) => f.nome);
    for (const [nome, sit] of [['Ver primeiro', 'ver'], ['Sem experiência', 'semexp'], ['Só parte dos dias', 'parte'], ['Não pode no horário', 'fora'], ['A lei não deixa', 'trava']]) {
      await situacao(main, nome).click();
      await fica(async () => igual(await naLista(main), da(sit)), `a situação "${nome}" mostra só as dela, na mesma ordem`);
    }
    await situacao(main, 'Todas').click();
    await fica(async () => igual(await naLista(main), NOMES), 'sem o filtro, volta a ordem inteira');
    const quatro = TELA.fichas.filter((f) => f.vagaId === TELA.vagas[0].id && f.nota === 4 && f.situacao === 'semexp').map((f) => f.nome);
    ok(quatro.indexOf('Kim Souza') > 0, 'a ficha com o texto escrito para a IA fica no lugar da conta dela, atrás de quem chegou antes');
    await main.locator('#vagas-em-ordem-busca').fill('ari');
    await fica(async () => igual(await naLista(main), ['Ariel Souza']), 'a busca pelo nome');
    await main.locator('#vagas-em-ordem-busca').fill('ninguém');
    await botao(main, 'Limpar filtros').click();
    await main.locator('#vagas-em-ordem-vaga').selectOption(TELA.vagas[1].id);
    await fica(async () => igual(await naLista(main), TELA.fichas.filter((f) => f.vagaId === TELA.vagas[1].id).map((f) => f.nome)), 'o filtro da vaga');
    await main.locator('#vagas-em-ordem-qual').selectOption(TELA.vagas[1].id);
    await mostra(main, ['Salão, Loja Norte', 'das 17:00 às 23:00', '1 pessoa tem experiência e pode no horário inteiro.', 'Falta chamar 1.', 'Ninguém para avisar agora'], 'a outra vaga, com os números dela');
    await fim(t, 'a ordem');
  }

  // 9. responder, pelo número da loja e do próprio WhatsApp; e a ficha inteira, onde se decide
  {
    const S = servidor({ conversaAberta: true });
    const t = await abrir(W, { S });
    const { ctx, page, main } = t;
    const tai = await aFicha(main, 'Tai Souza');
    let d = await pelo(tai, 'Responder', 'Responder');
    ok(await focoEm(page, 'resposta-texto'), 'responder: o cursor começa no texto');
    await d.locator('#resposta-texto').fill('Oi, Tai. Falamos amanhã.');
    await botao(d, 'Mandar').click();
    ok(await avisou(page, 'Mandada.'), 'com a conversa aberta, sai pelo número da loja');
    ok(igual({ ...corpo(S, RESPONDER), pedido: 0 }, { pedido: 0, candidatoId: R['ficha · tai'].id, texto: 'Oi, Tai. Falamos amanhã.' }), 'com o texto que a pessoa escreveu');
    S.conversaAberta = false;
    d = await pelo(tai, 'Responder', 'Responder');
    await botao(d, 'Mandar').click();
    await mostra(d, ['Falta mandar do seu WhatsApp'], 'sem a conversa aberta, a mensagem vai pronta para o WhatsApp de quem responde');
    const nova = ctx.waitForEvent('page');
    await d.getByRole('link', { name: /^Abrir a conversa/ }).click();
    await (await nova).close();
    await fica(async () => corpo(S, RESPONDER).aMao === true, 'e o toque anota que foi à mão');
    ok(await sumiu(d), 'o diálogo fecha');
    ok(new Set(envios(S, RESPONDER).map((e) => e.corpo.pedido)).size === 3, 'cada recado com a sua chave');
    await semAvisos(page);
    await botao(tai, 'Ver a ficha inteira').click();
    const inteira = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Contratar', exact: true }) });
    await inteira.waitFor({ state: 'visible', timeout: 8000 });
    await page.keyboard.press('Escape');
    ok((await sumiu(inteira)) && (await tai.isVisible()), 'a ficha inteira, onde se decide, abre por cima e fecha sozinha');
    await fim(t, 'responder');
  }

  // 10. a vaga: abrir, mudar e fechar
  {
    const S = servidor({ tela: 'falta dizer os dias' });
    const t = await abrir(W, { S });
    const { page, main } = t;
    let d = await pelo(main, 'Dizer os dias e o horário', 'Abrir uma vaga');
    ok((await d.locator('#vaga-funcao').inputValue()) === 'chapa', 'a função que falta já vem escolhida');
    ok(await botao(d, 'Abrir').isDisabled(), 'sem os dias, "Abrir" não acende');
    for (const dia of ['domingo', 'sexta', 'sábado']) await botao(d, dia).click();
    await d.locator('#vaga-entrada').fill('18:00');
    await d.locator('#vaga-saida').fill('02:00');
    await mostra(d, ['Do dia seguinte.'], 'a saída de madrugada é do dia seguinte');
    await botao(d, 'Abrir').click();
    ok(await avisou(page, 'Vaga aberta. Ela já está na sua Página de vagas.'), 'a vaga abriu');
    ok(igual(corpo(S, ABRIR), { lojaId: CENTRO, funcao: 'chapa', dias: ['sex', 'sab', 'dom'], entrada: '18:00', saida: '02:00' }), 'com os dias na ordem da semana');
    await mostra(main, ['5 pessoas têm experiência'], 'e as fichas já estão na ordem');
    await semAvisos(page);

    d = await pelo(main, 'Mudar os dias e o horário', 'Mudar a vaga');
    ok(await botao(d, 'Mudar').isDisabled(), 'sem mudar nada, "Mudar" não acende');
    await d.locator('#vaga-saida').fill('01:00');
    S.recusas[MUDAR] = ['a vaga mudou'];
    await botao(d, 'Mudar').click();
    ok((await sumiu(d)) && (await avisou(page, 'A vaga mudou desde que você abriu.')), 'alguém mudou a vaga no meio: o diálogo fecha e a tela relê');
    await semAvisos(page);
    d = await pelo(main, 'Mudar os dias e o horário', 'Mudar a vaga');
    await d.locator('#vaga-saida').fill('01:00');
    await botao(d, 'Mudar').click();
    ok(await avisou(page, 'A ordem das fichas já é a do horário novo.'), 'mudada');
    ok(corpo(S, MUDAR).versao === TELA.vagas[0].versao && corpo(S, MUDAR).saida === '01:00', 'com a versão que a tela mostrou');
    await semAvisos(page);

    d = await pelo(main, 'Fechar a vaga', 'Fechar a vaga');
    await botao(d, 'Fechar a vaga').click();
    ok((await avisou(page, 'Vaga fechada.')) && igual(corpo(S, FECHAR), { versao: 1 }), 'fechada');
    await mostra(main, ['Nenhuma vaga aberta'], 'e a tela já diz');
    await fim(t, 'a vaga');
  }

  // 11. o texto da vaga: a lei antes de copiar
  {
    const S = servidor();
    const t = await abrir(W, { S });
    const { page, main } = t;
    let d = await pelo(main, 'Copiar o texto: Catho', 'O texto para Catho');
    const area = d.locator('#vaga-texto');
    await area.waitFor({ state: 'visible', timeout: 8000 });
    await area.fill('Procuro rapaz até 30 anos, boa aparência.');
    ok((await botao(d, 'Copiar').count()) === 0, 'o texto mudado se guarda antes de copiar');
    await botao(d, 'Guardar o texto').click();
    await mostra(d, ['Não dá para escolher por sexo.', 'Tire do texto: "rapaz", "até 30 anos", "boa aparência".'], 'o que a lei não deixa, com cada trecho');
    await conferir(page, 'o texto que a lei não deixa', d);
    await page.screenshot({ path: foto('vagas-em-ordem-a-lei.png') });
    await botao(d, 'Voltar ao texto pronto').click();
    await fica(async () => (await area.inputValue()) === R['textos · chapa'].pronto, 'volta ao texto pronto');
    const meu = `${R['textos · chapa'].pronto}\nVenha conhecer a nossa equipe.`;
    await area.fill(meu);
    await botao(d, 'Guardar o texto').click();
    ok(await avisou(page, 'Guardado. Agora é só copiar.'), 'o texto que a lei deixa se guarda');
    ok(igual(corpo(S, GUARDAR), { versao: 1, texto: meu }), 'com a versão do texto');
    d = painel(page, 'O texto para Catho');
    await botao(d, 'Copiar').click();
    ok(await avisou(page, 'Copiado. Agora cole no site.'), 'copiado');
    const copiado = await page.evaluate(() => navigator.clipboard.readText());
    ok(copiado.replace(/\r/g, '').includes(meu) && copiado.includes('?o=catho'), `com o texto novo e o link da Catho (${umaLinha(copiado, 200)})`);
    await fim(t, 'o texto da vaga');
  }

  // 12. os horários
  {
    const S = servidor({ tela: 'sem horário' });
    const t = await abrir(W, { S });
    const { page, main } = t;
    S.aoLer = (r) => ('mensagem' in r && S.tela === 'sem horário' ? { ...r, livres: 0 } : r);
    let d = await pelo(main, 'Convidar para a entrevista', 'Convidar para a entrevista');
    await mostra(d, ['Nenhum horário livre', 'Sem ele, a pessoa não tem o que escolher.'], 'sem horário livre, não há o que convidar');
    ok(await botao(d, 'Convidar').isDisabled(), 'e "Convidar" não acende');
    await botao(d, 'Abrir horários').click();
    d = painel(page, 'Abrir mais horários');
    await d.waitFor({ state: 'visible', timeout: 8000 });
    ok(await focoEm(page, 'horarios-dia'), 'abrir horários: o cursor começa no dia');
    ok((await d.locator('#horarios-dia').inputValue()) === '2027-04-13', 'o dia já vem com o de amanhã, o da loja');
    await d.locator('#horarios-quantas').selectOption('4');
    await botao(d, 'Abrir').click();
    ok(await avisou(page, 'Abertos. Entram nos próximos convites.'), 'abertos');
    ok(igual(corpo(S, HORARIOS), { lojaId: CENTRO, dia: '2027-04-13', aPartir: '14:00', quantas: 4 }), 'na loja da vaga');
    await semAvisos(page);
    d = await pelo(main, 'Tirar: quarta, 14/04, às 15:30', 'Tirar este horário');
    S.recusas[TIRAR] = ['tirar o horário de alguém'];
    await botao(d, 'Tirar').click();
    ok((await sumiu(d)) && (await avisou(page, 'Alguém acabou de escolher este horário.')), 'o horário que alguém acabou de escolher não se tira');
    await semAvisos(page);
    d = await pelo(main, 'Tirar: quarta, 14/04, às 16:00', 'Tirar este horário');
    await botao(d, 'Tirar').click();
    ok(await avisou(page, 'Tirado.'), 'o livre se tira');
    await fim(t, 'os horários');
  }

  // 13. avisar o banco: a frase, o PIN e o teto
  {
    const S = servidor();
    const t = await abrir(W, { S });
    const { page, main } = t;
    let d = await pelo(main, 'Avisar: o banco de talentos', 'Avisar o banco de talentos');
    await d.locator('#banco-pin').waitFor({ state: 'visible', timeout: 8000 });
    await d.locator('#banco-frase').fill('enviar 35');
    await d.locator('#banco-pin').fill(PIN);
    await mostra(d, ['Escreva a palavra e o número'], 'o número errado não serve');
    ok(await botao(d, 'Mandar').isDisabled(), 'e "Mandar" não acende');
    await d.locator('#banco-frase').fill('Enviar 34');
    await d.locator('#banco-pin').fill('111111');
    await botao(d, 'Mandar').click();
    await mostra(d, ['PIN incorreto. Restam 4 tentativas.'], 'o PIN errado, com quantas tentativas restam');
    await d.locator('#banco-pin').fill(PIN);
    await botao(d, 'Mandar').click();
    ok((await sumiu(d)) && (await avisou(page, 'Mandada para 34 pessoas.')), 'com a frase e o PIN, foi');
    ok(igual(corpo(S, AVISAR), { pessoas: 34, frase: 'enviar 34', pin: PIN }), 'com o número de pessoas que a tela mostrou');
    await semAvisos(page);
    for (const [muda, trecho, onde] of [
      [{ livreCentavos: 500 }, 'Não cabe no teto deste mês', 'o que não cabe no teto não se manda'],
      [{ motivo: 'A loja não tem número de marketing.' }, 'Não dá para mandar todas de uma vez agora', 'sem o número de marketing, avisa-se um por um'],
    ]) {
      S.aoLer = (r) => ('custoCentavos' in r ? { ...r, ...muda } : r);
      d = await pelo(main, 'Avisar: o banco de talentos', 'Avisar o banco de talentos');
      await mostra(d, [trecho], onde);
      ok((await d.locator('#banco-pin').count()) === 0 && (await botao(d, 'Mandar').isDisabled()), `${onde}: sem PIN a pedir`);
      if (muda.motivo) {
        await botao(d, 'Ver a lista').click();
        await page.locator('[data-gaveta-avisar]').waitFor({ state: 'visible', timeout: 8000 });
        ok(true, 'e "Ver a lista" abre a de avisar uma por uma');
      } else await esc(page, d, null, onde);
    }
    await fim(t, 'avisar o banco');
  }

  // 14. os ajustes
  {
    const S = servidor();
    const t = await abrir(W, { S });
    const { page, main } = t;
    let g = await pelo(main, 'Ajustes', 'Ajustes das vagas');
    await g.getByLabel('O que pesa mais na ordem', { exact: true }).selectOption('experiencia');
    await g.getByLabel('Avisar de ficha sem resposta', { exact: true }).selectOption('5');
    await page.keyboard.press('Escape');
    const sair = alerta(page, 'Sair sem salvar?');
    await sair.waitFor({ state: 'visible', timeout: 5000 });
    await botao(sair, 'Continuar editando').click();
    await botao(g, 'Salvar alterações').click();
    ok(await avisou(page, 'Ajustes salvos.'), 'os ajustes salvos');
    ok(igual(corpo(S, AJUSTES), { versao: 0, peso: 'experiencia', diasSemResposta: 5 }), 'só o que mudou foi à porta');
    await semAvisos(page);
    await esc(page, g, null, 'os ajustes');
    g = await pelo(main, 'Ajustes', 'Ajustes das vagas');
    S.recusas[AJUSTES] = ['os ajustes mudaram'];
    await g.getByLabel('Lembrar a pessoa da entrevista', { exact: true }).selectOption('vespera');
    await botao(g, 'Salvar alterações').click();
    ok((await sumiu(g)) && (await avisou(page, 'Os ajustes mudaram enquanto a tela estava aberta.')), 'outra pessoa mudou no meio: a gaveta fecha e a tela relê');
    await fim(t, 'os ajustes');
  }

  // 15. a falha de dentro em cada leitura e na gravação
  {
    const S = servidor({ falhas: { [LER]: 1, [FICHA]: 1, [CONVITE]: 1, [CONVIDAR]: 1, [TEXTOS]: 1, [BANCO]: 1 } });
    const t = await abrir(W, { S, espera: 'text=Não consegui ler as fichas agora' });
    const { page, main } = t;
    await botao(main, 'Tentar de novo').click();
    await main.locator(`#${LISTA}`).waitFor({ state: 'visible', timeout: 8000 });
    ok(true, 'a parte que não leu diz isso, e "Tentar de novo" lê');
    const g = await pelo(main, 'Abrir: Ariel Souza', 'Ariel Souza');
    await mostra(g, ['Não consegui abrir esta ficha agora.'], 'a ficha que não abriu');
    await botao(g, 'Tentar de novo').click();
    await mostra(g, ['Por que está nesta ordem'], 'e abre');
    const c = await pelo(g, 'Convidar', 'Convidar para a entrevista');
    await mostra(c, ['Não consegui preparar o convite agora.'], 'o convite que não se preparou');
    await botao(c, 'Tentar de novo').click();
    await c.locator('#convite-mensagem').waitFor({ state: 'visible', timeout: 8000 });
    await botao(c, 'Convidar').click();
    await mostra(c, ['Não consegui convidar agora.', 'Toque de novo'], 'a gravação que falhou');
    await esc(page, c, g, 'o convite');
    await esc(page, g, null, 'a ficha');
    const x = await pelo(main, 'Copiar o texto: Sine', 'O texto para Sine');
    await mostra(x, ['Não consegui ler o texto da vaga agora.'], 'o texto que não leu');
    await esc(page, x, null, 'o texto');
    // A releitura que falha não apaga o que já estava na tela.
    S.falhas[LER] = 1;
    const h = await pelo(main, 'Tirar: quarta, 14/04, às 16:00', 'Tirar este horário');
    await botao(h, 'Tirar').click();
    await mostra(main, ['A tela é a da leitura de antes.', 'As fichas, na ordem para olhar'], 'a releitura que falhou guarda a tela de antes, e avisa');
    await fim(t, 'a falha de dentro');
  }

  // 16. sem a chave, a página é a de sempre
  {
    const t = await abrir(W, { S: servidor({ ligada: false }), espera: 'text=Fichas recebidas' });
    ok((await parte(t.main, 'Vagas abertas').count()) === 0, 'sem a chave, a parte não existe');
    ok(!t.S.pedidos.length, 'e nenhuma rota nova é chamada');
    await fim(t, 'sem a chave');
  }

  // 17. a página pública: a pessoa escolhe, outra escolhe antes, e avisa que não pode
  {
    const S = servidor();
    const t = await aPublica(W, { S, comLogin: true });
    const { page, main } = t;
    ok((await page.locator('meta[name="robots"]').getAttribute('content'))?.includes('noindex'), 'a página fica fora das buscas');
    ok((await page.title()) === 'Entrevista', 'e o título não diz de quem é');
    const corpoDaPagina = await page.locator('body').innerText();
    ok(!NOMES.some((n) => corpoDaPagina.includes(n.split(' ')[0])), 'nenhum nome de candidato aparece');
    ok(await botao(main, 'Marcar este horário').isDisabled(), 'sem escolher, não se marca');
    S.recusas[ESCOLHER] = ['o horário já é de outra pessoa'];
    await main.getByLabel('Quarta, 14/04, às 15:30', { exact: true }).check();
    await botao(main, 'Marcar este horário').click();
    await mostra(main, ['Este horário acabou de ser escolhido por outra pessoa. Escolha outro.'], 'duas pessoas no mesmo horário: a segunda escolhe outro');
    ok((await main.getByRole('radio').count()) === 3 && (await main.getByRole('radio', { checked: true }).count()) === 0, 'o horário que já é de alguém sai da lista, e a marca sai com ele');
    await conferir(page, 'a página com a recusa', main, 'body');
    await main.getByLabel('Quarta, 14/04, às 16:00', { exact: true }).check();
    await botao(main, 'Marcar este horário').click();
    await mostra(main, ['Entrevista marcada', 'Ao chegar, fale com Gil.'], 'marcada');
    ok(corpo(S, ESCOLHER).horarioId === R['página · escolher'].horarios[1].id, 'com o horário escolhido');
    await botao(main, 'Não vou poder ir').click();
    await botao(main, 'Voltar').click();
    ok(!envios(S, NAO_POSSO).length, 'o primeiro toque só pergunta');
    await botao(main, 'Não vou poder ir').click();
    await botao(main, 'Avisar a loja').click();
    await mostra(main, ['Aviso recebido'], 'a loja foi avisada');
    ok(S.autorizacoes.length > 3 && S.autorizacoes.every((a) => a === null), 'a página nunca manda o login que estiver no aparelho');
    await fim(t, 'a página pública');
  }
  {
    const S = servidor({ falhas: { 'GET /publico/entrevista': 1 } });
    const t = await aPublica(W, { S });
    await mostra(t.main, ['Não deu certo agora. Tente de novo em um instante.'], 'a página que não leu');
    await botao(t.main, 'Tentar de novo').click();
    await mostra(t.main, ['Escolha o horário da entrevista'], 'e lê de novo');
    await fim(t, 'a página que não leu');
    const u = await aPublica(W, { codigo: 'nao-existe' });
    await mostra(u.main, ['O link venceu'], 'o código que não existe diz o mesmo que o vencido');
    await fim(u, 'o código que não existe');
  }
}
