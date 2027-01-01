// Roteiro de tela — O QUE O MISTER PODE FAZER SEM PERGUNTAR (AG12, fases SQ1 a SQ3 e o boleto por foto da SQ4, mig 651 — `mockups/regem-mister-autorizacoes.html`): a parte
// "Autorizações" do Mister, os ajustes dela em "Avisos e relatórios" e o limite de cancelamentos do atendente. A parte só existe com
// `MISTER_AUTORIZACOES=1`: sem a chave, a faixa do Mister é a de sempre.
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: o servidor simulado é o de `mister-autorizacoes-simulada.mjs`, com `mister-autorizacoes-respostas.json` gravado e
// conferido pela `autorizacoes-pg.spec.ts` (V47, ERR-1919). O que a tela mandar com outro corpo reprova no fim da parte, com o corpo dela.
//
//  • Em cada largura, com CADA peça ABERTA: a lista, as gavetas (parou sozinha, a próxima vez, acaba logo, valendo, parada, venceu), a oferta e o
//    pedido do gerente, cada diálogo, "Dar uma" nos três passos, "O que já sai sozinho" com a gaveta, a vista do gerente, os vazios, sem o PIN, os
//    nomes mais compridos com os números de uma empresa grande, o boleto por foto (a frase de quem já o usava, a que vale e o valor de cada um), e os
//    ajustes — sem barra para o lado, nada vazando nem esmagado, e o Esc fecha só o de cima.
//  • Numa largura: assinar com a impressão da frase que está na tela; o PIN errado; a frase que mudou no meio; a resposta que se perdeu, repetida com
//    a mesma chave (V149); o que já é outro, relido (V141); renovar, mudar o limite, parar, parar todas, "Não desta vez", "Não era para fazer" e
//    "Agora não", cada um com o corpo inteiro; a frase atrasada da escolha de antes (V64); a falha de dentro sem o texto dela (V37); o gerente, que
//    para e pede e nunca assina; só o ajuste que mudou indo à porta (V16); a página sem a chave; e o limite de cancelamentos, que nasce "Sem limite".
import { comALojaEscolhida, umaLinha } from './comum.mjs';
import { comOFoco, provas } from './cozinha.mjs';
import { ate, avisou, botao, conferencias, dormir, focoEm, painel, PAINEIS, relogioEm, semAvisos, sumiu, valoresPartidos } from './medidas.mjs';
import {
  AGORA, AGORA_NAO, AJUSTES, ASSINAR, CENTRO, DAR, DESTA, DO_ATENDIMENTO, DO_BOLETO, envios, FRASE, ID, LER, ligarServidor, NAO_ERA, osMaiores, PARAR, PARAR_TODAS, PEDIR, PESSOAS, PIN, R, SALVAR, segurar, servidor,
  SOZINHO, UMA, vezes, VILA,
} from './mister-autorizacoes-simulada.mjs';

const LARGURAS_DA_FOTO = [375, 1280];
const alturaDe = (w) => (w < 700 ? 820 : 900);
const TITULO = 'autorizacoes-titulo';
/** Só números, num lugar só: o PIN deste roteiro não abre nada. */
const PIN_ERRADO = '000000';
const DE_DENTRO = 'Ocorreu um erro interno.';

const TELA = R['tela · presidente'];
const DO_GERENTE = R['tela · gerente'];
const quePede = (tela, qual) => tela.pede.find((p) => p.qual === qual);
const [SOZINHA, PROXIMA, ACABA, PEDIDO, OFERTA] = ['sozinha', 'proxima', 'acaba', 'pedido', 'oferta'].map((q) => quePede(TELA, q));
const doTipo = (tela, tipo) => tela.fez.linhas.find((u) => u.tipo === tipo && u.podeNaoEra);
const gaveta = (nome) => R[`gaveta · ${nome}`];
const daLinha = (nome) => `Abrir: ${gaveta(nome).nome}, ${gaveta(nome).onde}`;
const frase = (nome) => R[`frase · ${nome}`];
const TESTE = R['dar · presidente'].opcoes.find((o) => o.tipo === 'teste');
const DO_MES = R['sozinho · presidente'];
const doMes = (tela, trecho) => tela.linhas.find((x) => x.nome.startsWith(trecho));
/** O boleto por foto: a empresa que já o usava, com a frase esperando; e a mesma, com a frase assinada. */
const BOLETO = quePede(R['tela · o boleto espera'], 'oferta');
const ESPERA = { tela: 'o boleto espera', dar: 'o boleto espera' };
const VALE = { tela: 'o boleto vale', dar: 'o boleto espera', sozinho: 'com o boleto' };
const QUANTO = 'Até quanto cada um';

export default async function roteiroDasAutorizacoes({ nav, base, ok, foto, larguras }) {
  const { conferir, esc } = conferencias(ok);
  const { mostra, semOTrecho, foi, mandou } = provas(ok);

  async function abrir(w, { S = servidor(), rota = '/mister?parte=autorizacoes', espera = `#${TITULO}` } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await comALojaEscolhida(ctx, S.quem === 'gerente' ? VILA.id : CENTRO.id);
    await relogioEm(ctx, AGORA);
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), PESSOAS[S.quem]);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await ligarServidor(page, S);
    await page.goto(`${base}${rota}`);
    const main = page.locator('main');
    await main.locator(espera).first().waitFor({ state: 'visible', timeout: 20000 });
    return { ctx, page, erros, S, main };
  }
  /** O fim de cada parte: a tela não caiu, e nada foi pedido fora das rotas nem com outro corpo. */
  async function fim({ ctx, page, erros, S }, onde) {
    ok(!erros.length, `${onde}: sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '), 300)})` : ''}`);
    ok(!(await page.getByText('Algo deu errado', { exact: true }).count()), `${onde}: a tela não caiu`);
    ok(!S.desconhecidos.length, `${onde}: nada pedido fora das rotas nem com outro corpo${S.desconhecidos.length ? ` (${umaLinha(S.desconhecidos.join(', '), 500)})` : ''}`);
    await page.close();
    await ctx.close();
  }
  const tirar = async (page, w, nome, altura) => {
    if (!LARGURAS_DA_FOTO.includes(w)) return;
    if (altura) await page.setViewportSize({ width: w, height: altura });
    await page.screenshot({ path: foto(`${nome}-${w}.png`) });
    if (altura) await page.setViewportSize({ width: w, height: alturaDe(w) });
  };
  /** Abre um painel pelo botão e devolve o painel já na tela. */
  async function pelo(onde, nome, titulo) {
    const b = typeof nome === 'string' ? botao(onde, nome) : nome;
    await semAvisos(b.page());
    await b.click();
    const p = painel(b.page(), titulo);
    await p.waitFor({ state: 'visible', timeout: 8000 });
    return p;
  }
  /** A peça aberta, com o que diz e medida; e o Esc de volta ao que está embaixo. */
  async function medida(page, p, rotulo, { trechos, deBaixo = null, sair = true } = {}) {
    if (trechos) await mostra(p, trechos, `${rotulo}: o que diz`);
    await conferir(page, rotulo, p);
    if (sair) await esc(page, p, deBaixo, rotulo);
  }
  const aba = (main, nome) => main.locator('[aria-label="Partes das autorizações"]').getByRole('button', { name: new RegExp(`^${nome}`) });
  const oPin = (d) => d.getByLabel('Digite o seu PIN de aprovação');
  const digitar = async (d, pin = PIN) => {
    await oPin(d).waitFor({ state: 'visible', timeout: 8000 });
    await oPin(d).fill(pin);
  };
  const comPin = [frase('mudar').pin.frase, 'Digite o seu PIN de aprovação'];
  const dito = (nome) => [frase(nome).frase, frase(nome).fica];

  // ── em cada largura, cada peça aberta ────────────────────────────────────────────────────────────────────────────────
  for (const w of larguras) {
    // 1. a lista do presidente, com cada gaveta e cada diálogo
    {
      const t = await abrir(w);
      const { page, main } = t;
      await mostra(
        main,
        ['O que você deixou o Mister fazer sem perguntar.', 'O que pede você', ...TELA.pede.flatMap((p) => [p.nome, p.texto]), 'O que ele fez hoje', ...TELA.fez.linhas.flatMap((u) => [u.oQue, u.texto, u.dito]), TELA.fez.resumo, 'Precisou parar?',
          'Vale na hora, sem o PIN.', `${TELA.lista.length} autorizações`, ...TELA.lista.flatMap((a) => [a.nome, a.onde, a.limite, a.usou, a.ate.titulo, a.ate.dia, a.situacaoDita])],
        `${w}: a lista inteira, como o servidor a escreve`,
      );
      await conferir(page, `${w}: as autorizações`, main, 'main');
      await tirar(page, w, 'lista', w < 700 ? 4600 : 1700);

      for (const [nome, trechos] of [
        ['parou sozinha', ['O que aconteceu', 'Ver as notas', 'Fazer valer de novo']], ['a próxima vez', ['A próxima vez', 'Não desta vez', 'Mudar por quantos dias vale']], ['acaba logo', ['Quanto usou', 'As últimas vezes', 'Renovar']],
        ['parada', ['Fazer valer de novo']], ['venceu', ['Fazer valer de novo']],
      ]) {
        const v = gaveta(nome);
        const g = await pelo(main, daLinha(nome), v.nome);
        if (nome === 'acaba logo') await tirar(page, w, 'gaveta', w < 700 ? 2000 : 1300);
        await medida(page, g, `${w}: a que ${nome}`, { trechos: [v.topo.titulo, v.topo.texto, v.assinou.titulo, v.assinou.frase, v.assinou.fica, v.assinou.quem, ...v.usos.map((u) => u.valor), ...v.confere, ...trechos] });
      }
      const v = gaveta('valendo');
      const g = await pelo(main, daLinha('valendo'), v.nome);
      await mostra(g, [v.assinou.frase, 'Mudar o limite', 'Parar'], `${w}: a que vale, aberta`);
      const mudar = await pelo(g, 'Mudar o limite', 'Mudar o limite');
      await mostra(mudar, [...dito('mudar'), 'Mudou o limite, mudou a frase.', ...comPin], `${w}: mudar o limite: a frase nova e o PIN`);
      await tirar(page, w, 'mudar');
      await medida(page, mudar, `${w}: mudar o limite`, { deBaixo: g });
      await medida(page, await pelo(g, 'Parar', 'Parar esta autorização?'), `${w}: parar`, { trechos: [v.nome, 'O motivo (opcional)', 'Daqui para a frente, ele pergunta.'], deBaixo: g });
      await esc(page, g, null, `${w}: a gaveta`);

      const parou = await pelo(main, `Ver: ${SOZINHA.nome}`, gaveta('parou sozinha').nome);
      await medida(page, await pelo(parou, 'Fazer valer de novo', 'Fazer valer de novo'), `${w}: fazer valer de novo`, { trechos: [...dito('voltar'), 'É uma autorização nova, por 90 dias, a partir de hoje.', ...comPin], deBaixo: parou });
      await esc(page, parou, null, `${w}: a que parou sozinha`);
      await medida(page, await pelo(main, `Não desta vez: ${PROXIMA.nome}`, 'Não desta vez?'), `${w}: não desta vez`, { trechos: [`${PROXIMA.texto}, ele não pede o plano.`, 'continua valendo para o mês que vem'] });
      await medida(page, await pelo(main, `Renovar: ${ACABA.nome}`, 'Renovar a autorização'), `${w}: renovar`, { trechos: [...dito('renovar'), 'A nova vale por 90 dias, a partir de hoje.', ...comPin] });
      const pedido = await pelo(main, `Ver: ${PEDIDO.nome}`, PEDIDO.nome);
      await medida(page, pedido, `${w}: o pedido do gerente`, { trechos: ['O gerente pediu', PEDIDO.texto, ...dito('a que o gerente pediu'), 'Assinar com o PIN'], sair: false });
      await medida(page, await pelo(pedido, 'Agora não', 'Agora não'), `${w}: agora não, ao gerente`, { trechos: ['O pedido sai daqui'], deBaixo: pedido });
      await esc(page, pedido, null, `${w}: o pedido do gerente`);
      const oferta = await pelo(main, `Ver: ${OFERTA.nome}`, OFERTA.nome);
      await medida(page, oferta, `${w}: a oferta`, { trechos: [`Você aprovou ${OFERTA.respostas.length} vezes seguidas`, ...dito('nova, numa loja'), `As ${OFERTA.respostas.length} vezes`, 'Ele pergunta, e você responde toda vez'], sair: false });
      await tirar(page, w, 'oferta', w < 700 ? 1900 : 1300);
      await medida(page, await pelo(oferta, 'Assinar com o PIN', 'Assinar a autorização'), `${w}: assinar a oferta`, { trechos: [...dito('nova, numa loja'), ...comPin], deBaixo: oferta });
      const agoraNao = await pelo(oferta, 'Agora não', 'Agora não');
      await medida(page, agoraNao, `${w}: agora não`, { trechos: ['Em 30 dias', 'Não ofereça mais esta'], deBaixo: oferta });
      await esc(page, oferta, null, `${w}: a oferta`);
      const religou = doTipo(TELA, 'religar');
      await medida(page, await pelo(main, `Não era para fazer: ${religou.oQue}`, 'Não era para fazer'), `${w}: não era para fazer`, { trechos: [religou.texto, 'Eu não queria vender hoje', `Pausar de novo: ${religou.oQue}`, 'No segundo em 30 dias'] });
      await medida(page, await pelo(main, TELA.parar.botao, `${TELA.parar.botao}?`), `${w}: parar todas`, { trechos: [...TELA.parar.quais, 'O atendente e o andamento dos pedidos são ajustes da loja e continuam.', 'No WhatsApp, é só escrever "para tudo".'] });

      // 2. "Dar uma", passo a passo
      await aba(main, 'Dar uma autorização').click();
      const D = R['dar · presidente'];
      await mostra(main, ['Passo 1 de 3', ...D.opcoes.flatMap((o) => [o.nome, o.volta]), 'Falta ligar', 'Ainda não', ...D.aindaNao.linhas.map((x) => x.nome), D.aindaNao.texto, 'Nunca', ...D.nunca], `${w}: o que dá, o que ainda não e o que nunca`);
      await conferir(page, `${w}: dar uma, passo 1`, main, 'main');
      await tirar(page, w, 'dar-1', w < 700 ? 2600 : 1200);
      await botao(main, `Escolher: ${TESTE.nome}`).click();
      await mostra(main, [`Passo 2 de 3. ${TESTE.nome}`, ...dito('nova, nas duas'), frase('nova, nas duas').previa.texto, frase('nova, nas duas').acaba], `${w}: até quanto, com a conta dos últimos 30 dias`);
      await conferir(page, `${w}: dar uma, passo 2`, main, 'main');
      await botao(main, 'Ver a frase').click();
      await mostra(main, ['Passo 3 de 3', 'A frase que você assina', ...dito('nova, nas duas'), TESTE.avisaAntes, D.contaDepois, 'Um toque, sem o PIN', ...TESTE.confere, ...TESTE.paraSozinha], `${w}: a frase, o que ele confere e o que faz parar`);
      await conferir(page, `${w}: dar uma, passo 3`, main, 'main');
      await tirar(page, w, 'dar-3', w < 700 ? 1700 : 1000);
      await medida(page, await pelo(main, 'Assinar com o PIN', 'Assinar a autorização'), `${w}: assinar a nova`, { trechos: [...dito('nova, nas duas'), frase('nova, nas duas').acaba, ...comPin] });

      // 3. o que já sai sozinho
      await aba(main, 'O que já sai sozinho').click();
      const cancela = doMes(DO_MES, 'Cancelar o pedido');
      await mostra(main, [`Em ${DO_MES.mes}, sem perguntar`, 'O que mexe com dinheiro', 'R$ 1.323,90', 'No limite', 'Desligado agora', cancela.cheio.texto, ...DO_MES.linhas.flatMap((x) => [x.nome, x.limite])], `${w}: o que já sai sozinho, com quanto saiu e o limite`);
      await conferir(page, `${w}: o que já sai sozinho`, main, 'main');
      await tirar(page, w, 'sozinho', w < 700 ? 3300 : 1500);
      for (const x of [cancela, doMes(DO_MES, 'Cashback')]) await medida(page, await pelo(main, `Abrir: ${x.nome}`, x.nome), `${w}: ${x.nome}`, { trechos: [x.regra, x.onde, x.cheio ? x.cheio.texto : x.faz, ...(x.abrir ? ['Abrir o ajuste'] : [])] });
      await fim(t, `${w}: o presidente`);
    }

    // 4. a vista do gerente
    {
      const t = await abrir(w, { S: servidor({ quem: 'gerente' }) });
      const { page, main } = t;
      await mostra(
        main,
        ['O que o presidente deixou o Mister fazer sem perguntar.', ...DO_GERENTE.pede.flatMap((p) => [p.nome, p.texto, p.selo.dito]), 'Para voltar, só com o PIN do presidente.', DO_GERENTE.parar.botao, ...DO_GERENTE.lista.flatMap((a) => [a.nome, a.situacaoDita])],
        `${w}: a lista do gerente`,
      );
      await conferir(page, `${w}: a lista do gerente`, main, 'main');
      await tirar(page, w, 'gerente', w < 700 ? 3000 : 1300);
      for (const nome of ['acaba logo', 'parada']) {
        const v = gaveta(`gerente, ${nome}`);
        const g = await pelo(main, `Abrir: ${v.nome}`, v.nome);
        await medida(page, g, `${w}: a gaveta do gerente (${nome})`, { trechos: ['O que o presidente assinou', v.assinou.quem], sair: false });
        ok(!(await g.getByRole('button', { name: /Renovar|Mudar|Fazer valer|Assinar/ }).count()), `${w}: a gaveta do gerente (${nome}): nada que se assina`);
        if (nome === 'parada') await medida(page, await pelo(g, 'Pedir ao presidente para voltar', 'Pedir uma autorização'), `${w}: pedir para voltar`, { trechos: [`Só para ${VILA.nome}.`, 'Quem assina é o presidente, com o PIN.'], deBaixo: g });
        await esc(page, g, null, `${w}: a gaveta do gerente (${nome})`);
      }
      await aba(main, 'Dar uma autorização').click();
      await mostra(main, ['Quem autoriza é o presidente', 'Pedir uma'], `${w}: "Dar uma" do gerente`);
      await conferir(page, `${w}: "Dar uma" do gerente`, main, 'main');
      await aba(main, 'O que já sai sozinho').click();
      await mostra(main, R['sozinho · gerente'].linhas.map((x) => x.nome), `${w}: o que já sai sozinho, do gerente`);
      ok(!/R\$/.test(await main.innerText()), `${w}: o gerente não vê valor em reais`);
      await conferir(page, `${w}: o que já sai sozinho, do gerente`, main, 'main');
      await fim(t, `${w}: o gerente`);
    }

    // 5. como a tela pode estar
    for (const [tela, trechos, S = {}] of [
      ['nenhuma ainda', ['Você ainda não autorizou nada', 'Hoje o Mister pergunta toda vez.', 'Dar uma autorização', 'Nenhuma autorização ainda.']],
      ['nenhuma ainda, gerente', ['Nenhuma autorização na sua loja', 'Você pode pedir uma.', 'Pedir uma autorização'], { quem: 'gerente' }],
      ['sem o PIN', ['Falta o seu PIN de aprovação', 'Criar o PIN']],
      ['depois das decisões', R['tela · depois das decisões'].lista.map((a) => a.usou)],
      ['todas paradas', ['Parada', 'Parou sozinha']],
    ]) {
      const t = await abrir(w, { S: servidor({ tela, ...S }) });
      await mostra(t.main, trechos, `${w}: ${tela}`);
      await conferir(t.page, `${w}: ${tela}`, t.main, 'main');
      await fim(t, `${w}: ${tela}`);
    }

    // 6. os nomes mais compridos, e os números de uma empresa grande
    {
      const t = await abrir(w, { S: servidor({ aoLer: osMaiores }) });
      const { page, main } = t;
      await mostra(main, ['Restaurante e Lanchonete Demonstração do Aeroporto Internacional', 'Hambúrguer artesanal duplo com queijo'], `${w}: os nomes mais compridos`);
      await conferir(page, `${w}: a lista com os nomes compridos`, main, 'main');
      const v = osMaiores(gaveta('valendo'));
      const g = await pelo(main, `Abrir: ${v.nome}, ${v.onde}`, v.nome);
      await medida(page, g, `${w}: a gaveta com os nomes compridos`, { trechos: [v.assinou.frase], sair: false });
      await medida(page, await pelo(g, 'Mudar o limite', 'Mudar o limite'), `${w}: mudar o limite com os nomes compridos`, { trechos: [v.onde], deBaixo: g });
      await esc(page, g, null, `${w}: a gaveta com os nomes compridos`);
      const u = osMaiores(doTipo(TELA, 'religar'));
      await medida(page, await pelo(main, `Não era para fazer: ${u.oQue}`, 'Não era para fazer'), `${w}: não era para fazer, com o produto comprido`, { trechos: [`Pausar de novo: ${u.oQue}`] });
      await aba(main, 'O que já sai sozinho').click();
      await mostra(main, ['R$ 11.234.567,89', '123.456', '234.567 vezes'], `${w}: os números de uma empresa grande`);
      await conferir(page, `${w}: o que já sai sozinho, com os números grandes`, main, 'main');
      const x = doMes(DO_MES, 'Cancelar o pedido');
      await medida(page, await pelo(main, `Abrir: ${x.nome}`, x.nome), `${w}: a gaveta com os números grandes`, { trechos: ['R$ 11.234.567,89'], sair: false });
      let partidos = [];
      await ate(async () => !(partidos = await valoresPartidos(page, `main, ${PAINEIS}`)).length, 3000);
      ok(!partidos.length, `${w}: nenhum valor partido${partidos.length ? ` (${umaLinha(partidos.join('; '), 300)})` : ''}`);
      await fim(t, `${w}: os nomes compridos`);
    }

    // o boleto por foto: a frase de quem já o usava, e a que vale, com o valor de cada um
    {
      const t = await abrir(w, { S: servidor(ESPERA) });
      const { page, main } = t;
      await mostra(main, ['Você ainda não autorizou nada', BOLETO.nome, BOLETO.texto], `${w}: a frase do boleto espera a assinatura`);
      await semOTrecho(main, 'Hoje o Mister pergunta toda vez.', `${w}: quem já o usava não lê que ele pergunta toda vez`);
      await conferir(page, `${w}: a frase do boleto espera`, main, 'main');
      const g = await pelo(main, `Ver: ${BOLETO.nome}`, BOLETO.nome);
      await medida(page, g, `${w}: a frase do boleto`, {
        trechos: ['Falta a sua assinatura', BOLETO.texto, ...dito('boleto'), frase('boleto').previa.texto, 'Sem a assinatura', 'Ele faz na hora, até 10 por mês, de até R$ 2.000,00 cada, e conta depois'], sair: false,
      });
      await semOTrecho(g, 'seguidas', `${w}: sem dizer que a pessoa aprovou várias vezes`);
      await tirar(page, w, 'boleto', w < 700 ? 1700 : 1100);
      await medida(page, await pelo(g, 'Agora não', 'Agora não'), `${w}: agora não, ao boleto`, { trechos: ['Em 30 dias', 'O que vale hoje não muda com isto.', 'Não ofereça mais esta'], deBaixo: g });
      await esc(page, g, null, `${w}: a frase do boleto`);
      await aba(main, 'Dar uma autorização').click();
      await botao(main, `Escolher: ${BOLETO.nome}`).click();
      await mostra(main, [QUANTO, ...dito('boleto'), frase('boleto').previa.texto], `${w}: dar a do boleto, com o valor de cada um`);
      await conferir(page, `${w}: dar a do boleto, passo 2`, main, 'main');
      await fim(t, `${w}: o boleto espera`);
    }
    {
      const v = gaveta('boleto');
      const t = await abrir(w, { S: servidor(VALE) });
      const { page, main } = t;
      await mostra(main, [v.nome, v.limite, v.cada, v.usou], `${w}: a do boleto na lista, com o valor de cada um`);
      await conferir(page, `${w}: a lista com a do boleto`, main, 'main');
      const g = await pelo(main, `Abrir: ${v.nome}, ${v.onde}`, v.nome);
      await medida(page, g, `${w}: a do boleto, aberta`, { trechos: ['Até 10 por mês, de até R$ 2.000,00 cada.', v.assinou.frase, v.assinou.fica, ...v.usos.map((u) => u.valor), ...v.ultimas.flatMap((u) => [u.oQue, u.texto])], sair: false });
      await medida(page, await pelo(g, 'Mudar o limite', 'Mudar o limite'), `${w}: mudar o limite do boleto`, { trechos: [QUANTO, ...dito('boleto, mudar')], deBaixo: g });
      await esc(page, g, null, `${w}: a do boleto`);
      await aba(main, 'O que já sai sozinho').click();
      const s = R['sozinho · com o boleto'];
      await mostra(main, ['O que mexe com dinheiro', s.boleto.nome, '2 vezes, R$ 1.723,10. Nada é pago', 'Com autorização'], `${w}: o boleto em "O que já sai sozinho"`);
      await conferir(page, `${w}: o que já sai sozinho, com o boleto`, main, 'main');
      await fim(t, `${w}: o boleto vale`);
    }

    // 7. os ajustes, em "Avisos e relatórios"
    {
      const t = await abrir(w, { rota: '/mister?parte=avisos', espera: '#autorizacoes-ajustes-titulo' });
      const bloco = t.main.locator('[aria-labelledby="autorizacoes-ajustes-titulo"]');
      await mostra(bloco, ['Quando ele oferece', 'Os avisos', 'Quem pode', 'O que não muda', 'Só o presidente, com o PIN', 'Duas falhas seguidas', 'Pagar, publicar e mandar dado para fora'], `${w}: os ajustes`);
      await t.page.locator('#autorizacoes-ajustes-diasNova').selectOption('60');
      await mostra(bloco, ['Salvar alterações'], `${w}: a barra do que mudou`);
      await conferir(t.page, `${w}: os ajustes`, bloco, '[aria-labelledby="autorizacoes-ajustes-titulo"]');
      if (LARGURAS_DA_FOTO.includes(w)) await bloco.screenshot({ path: foto(`ajustes-${w}.png`) });
      await fim(t, `${w}: os ajustes`);
    }
  }

  // ── numa largura, o que cada toque faz ───────────────────────────────────────────────────────────────────────────────
  const W = 1280;
  const daEscolha = (nome, escolha, pin = PIN) => ({ ...escolha, marca: frase(nome).marca, pin });
  const nova = (mais) => ({ acao: 'nova', tipo: 'teste', limite: 3, dias: 90, ...mais });

  // 8. dar uma: a frase acompanha a escolha, e o PIN assina a que está na tela
  {
    const DEPOIS = 'depois das decisões';
    const t = await abrir(W, { S: servidor({ tela: 'nenhuma ainda', depois: { [ASSINAR]: [{ tela: DEPOIS }] } }) });
    const { page, main, S } = t;
    await botao(main, 'Dar uma autorização').last().click();
    await botao(main, `Escolher: ${TESTE.nome}`).click();
    ok(await focoEm(page, 'dar-uma-passo'), 'dar uma: ao mudar de passo, o foco vai ao nome do passo');
    await mostra(main, dito('nova, nas duas'), 'dar uma: começa em todas as lojas, com o limite e a data de fábrica');
    // A frase da escolha de antes chega atrasada: ela nunca aparece no lugar da de agora.
    const soltar = segurar(S, FRASE);
    await main.getByLabel('Quantas vezes por dia').selectOption({ label: 'Até 5' });
    await main.getByLabel('Por quantos dias vale').selectOption({ label: '30 dias' });
    await mostra(main, dito('nova, nas duas, até 5 por 30 dias'), 'a frase acompanha o limite e a data');
    soltar();
    await dormir(400);
    await mostra(main, dito('nova, nas duas, até 5 por 30 dias'), 'e a resposta atrasada da escolha de antes não a troca');
    await main.getByLabel('Por quantos dias vale').selectOption({ label: '90 dias' });
    await main.getByLabel('Quantas vezes por dia').selectOption({ label: 'Até 3' });
    await main.getByLabel('Onde').selectOption({ label: CENTRO.nome });
    await mostra(main, dito('nova, numa loja'), 'e a loja');
    await main.getByLabel('Onde').selectOption({ label: R['dar · presidente'].todasAsLojas.nome });
    await botao(main, 'Ver a frase').click();
    await mostra(main, dito('nova, nas duas'), 'o último passo mostra a mesma frase');

    const d = await pelo(main, 'Assinar com o PIN', 'Assinar a autorização');
    ok(await comOFoco(botao(d, 'Voltar')), 'assinar: o foco começa em "Voltar"');
    ok(await botao(d, 'Assinar').isDisabled(), 'sem o PIN, "Assinar" não acende');
    await digitar(d, PIN_ERRADO);
    await botao(d, 'Assinar').click();
    await mostra(d, [R['recusa · PIN errado'].corpo.message], 'o PIN errado, com quantas tentativas restam');
    const porTodas = nova({ lojas: R['dar · presidente'].todasAsLojas.ids });
    const errada = await mandou(() => envios(S, ASSINAR), daEscolha('nova, nas duas', porTodas, PIN_ERRADO), 'o corpo inteiro: a escolha, a impressão da frase, o PIN e a chave');
    ok(await ate(async () => (await oPin(d).inputValue()) === ''), 'o PIN errado se apaga do campo');
    // A frase mudou no servidor enquanto a pessoa lia: a nova aparece, e o PIN tem de ser digitado de novo.
    S.recusas[ASSINAR] = ['a frase mudou'];
    await digitar(d);
    await botao(d, 'Assinar').click();
    await mostra(d, ['A frase mudou enquanto você lia.', 'Leia a nova.', R['recusa · a frase mudou'].corpo.details.frase], 'a frase que mudou no meio é lida de novo antes do PIN');
    ok((await oPin(d).inputValue()) === '' && (await botao(d, 'Assinar').isDisabled()), 'e o PIN digitado antes não a assina');
    // A resposta se perde depois de gravada: repetir é a mesma tentativa, e assina uma vez só.
    S.perdidas[ASSINAR] = 1;
    await digitar(d);
    await botao(d, 'Assinar').click();
    await mostra(d, ['Pode tentar de novo: se já valeu, não vale duas vezes.'], 'a resposta que se perdeu');
    await semOTrecho(d, 'Failed to fetch', 'sem o texto do navegador');
    await digitar(d);
    await botao(d, 'Assinar').click();
    ok(await avisou(page, R['feito · assinou'].texto), 'assinou, com até quando vale');
    ok(await sumiu(d), 'o diálogo fecha');
    const corpos = envios(S, ASSINAR);
    ok(corpos.length === 4 && new Set(corpos.map((c) => c.id)).size === 1 && corpos[0].id === errada && S.assinadas.size === 1, `a mesma frase é sempre a mesma tentativa, e valeu uma vez (${corpos.length} envios, ${S.assinadas.size} assinada)`);
    ok(await focoEm(page, TITULO), 'a tela volta à lista, com o foco no título');
    await mostra(main, R[`tela · ${DEPOIS}`].lista.map((a) => a.nome), 'e a lista mostra a nova');
    await fim(t, 'dar uma');
  }

  // 9. renovar, mudar o limite, voltar e parar
  {
    const t = await abrir(W, { S: servidor({ depois: { [ASSINAR]: [{}, {}], [PARAR]: [{ tela: 'parou uma' }], [PARAR_TODAS]: [{ tela: 'todas paradas' }] } }) });
    const { page, main, S } = t;
    const renovar = await pelo(main, `Renovar: ${ACABA.nome}`, 'Renovar a autorização');
    await digitar(renovar);
    await oPin(renovar).press('Enter');
    ok(await avisou(page, R['feito · renovou'].texto), 'renovou, com o Enter no PIN');
    await mandou(() => envios(S, ASSINAR), daEscolha('renovar', { acao: 'renovar', autorizacaoId: ID['acaba logo'], versao: gaveta('acaba logo').versao }), 'renovar: a autorização e a versão que a tela mostrou');

    const g = await pelo(main, daLinha('valendo'), gaveta('valendo').nome);
    const mudar = await pelo(g, 'Mudar o limite', 'Mudar o limite');
    await mudar.getByLabel('Quantas vezes por dia').selectOption({ label: 'Até 2' });
    await mostra(mudar, dito('mudar para 2'), 'mudar o limite: a frase muda junto');
    await digitar(mudar);
    await botao(mudar, 'Assinar').click();
    ok(await sumiu(mudar), 'mudou o limite');
    await mandou(() => envios(S, ASSINAR), daEscolha('mudar para 2', { acao: 'mudar', autorizacaoId: ID.valendo, versao: gaveta('valendo').versao, limite: 2, dias: 90 }), 'mudar: o limite novo, com a versão vista', 2);
    await mostra(g, [gaveta('mudou o limite').assinou.frase, gaveta('mudou o limite').limite], 'a gaveta passa a mostrar a que vale');
    S.gavetas[ID['mudou o limite']] = 'parou uma';
    const parar = await pelo(g, 'Parar', 'Parar esta autorização?');
    await parar.getByLabel('O motivo (opcional)').fill('  Vou trocar a impressora ');
    await botao(parar, 'Parar').click();
    ok(await avisou(page, R['feito · parou uma'].texto), 'parou, na hora e sem o PIN');
    await foi(() => envios(S, PARAR), [{ motivo: 'Vou trocar a impressora' }], 'parar: só o motivo, sem os espaços das pontas');
    await mostra(g, ['Parada', 'Vou trocar a impressora', 'Fazer valer de novo'], 'a gaveta relida diz que parou, e por quê');
    await esc(page, g, null, 'a gaveta da que parou');
    const todas = await pelo(main, 'Parar todas', 'Parar todas?');
    await mostra(todas, R['tela · parou uma'].parar.quais, 'parar todas diz quais');
    await botao(todas, 'Parar todas').click();
    ok(await avisou(page, R['feito · parou todas'].texto), 'parou todas');
    await foi(() => envios(S, PARAR_TODAS), [{}], 'parar todas, sem motivo');
    ok(await ate(async () => (await main.getByText('Precisou parar?', { exact: true }).count()) === 0), 'e o bloco de parar sai quando nenhuma vale');
    await fim(t, 'renovar, mudar e parar');
  }

  // 10. as respostas sem o PIN, e a que o gerente pediu
  {
    const t = await abrir(W);
    const { page, main, S } = t;
    const desta = await pelo(main, `Não desta vez: ${PROXIMA.nome}`, 'Não desta vez?');
    await botao(desta, 'Não desta vez').click();
    ok(await avisou(page, R['feito · não desta vez'].texto), 'não desta vez');
    const religou = doTipo(TELA, 'religar');
    const naoEra = await pelo(main, `Não era para fazer: ${religou.oQue}`, 'Não era para fazer');
    ok(await botao(naoEra, 'Guardar').isDisabled(), 'não era para fazer: sem o porquê, não guarda');
    await naoEra.getByLabel('Eu não queria vender hoje').check();
    await naoEra.getByLabel(`Pausar de novo: ${religou.oQue}`).check();
    await botao(naoEra, 'Guardar').click();
    ok(await avisou(page, R['feito · não era para fazer'].texto), 'guardou');
    await foi(() => envios(S, NAO_ERA), [{ porque: 'nao_queria', pausar: true }], 'não era para fazer: o porquê e pausar de novo');
    const reiniciou = doTipo(TELA, 'impressao');
    const outro = await pelo(main, main.getByRole('button', { name: `Não era para fazer: ${reiniciou.oQue}`, exact: true }).first(), 'Não era para fazer');
    ok(!(await outro.getByRole('radio').count()) && !(await outro.getByRole('checkbox').count()), 'a que não é de produto não pergunta de estoque nem de pausa');
    await botao(outro, 'Guardar').click();
    await foi(() => envios(S, NAO_ERA).at(-1), { porque: 'outro' }, 'e vai só o porquê');
    ok(await sumiu(outro), 'e fecha');

    const oferta = await pelo(main, `Ver: ${OFERTA.nome}`, OFERTA.nome);
    const agoraNao = await pelo(oferta, 'Agora não', 'Agora não');
    ok(await botao(agoraNao, 'Guardar').isDisabled(), 'agora não: sem dizer até quando, não guarda');
    await agoraNao.getByLabel('Em 30 dias').check();
    await botao(agoraNao, 'Guardar').click();
    ok((await sumiu(agoraNao)) && (await sumiu(oferta)), 'a oferta respondida fecha');
    const pedido = await pelo(main, `Ver: ${PEDIDO.nome}`, PEDIDO.nome);
    await botao(await pelo(pedido, 'Agora não', 'Agora não'), 'Agora não').click();
    ok(await avisou(page, R['feito · agora não, ao gerente'].texto), 'agora não, ao gerente');
    await foi(
      () => envios(S, AGORA_NAO),
      [{ de: 'mister', tipo: 'teste', loja: CENTRO.id, quando: 'depois' }, { de: 'gerente', tipo: 'impressao', loja: VILA.id, quando: 'depois' }],
      'cada "agora não" diz de quem era, o quê e onde',
    );
    await foi(() => envios(S, DESTA), [{}], 'e o "não desta vez", nada a mais');
    // Assinar a que o gerente pediu: a mesma porta, com o limite de fábrica.
    const outra = await pelo(main, `Ver: ${PEDIDO.nome}`, PEDIDO.nome);
    const assinar = await pelo(outra, 'Assinar com o PIN', 'Assinar a autorização');
    await digitar(assinar);
    await botao(assinar, 'Assinar').click();
    ok((await sumiu(assinar)) && (await sumiu(outra)), 'assinou a que o gerente pediu');
    await mandou(() => envios(S, ASSINAR), daEscolha('a que o gerente pediu', nova({ tipo: 'impressao', lojas: [VILA.id], limite: 2 })), 'só na loja que pediu');
    await fim(t, 'as respostas');
  }

  // o boleto por foto: assinar em todas as lojas, o valor de cada um, e o "agora não" da empresa inteira
  {
    const t = await abrir(W, { S: servidor(ESPERA) });
    const { page, main, S } = t;
    const g = await pelo(main, `Ver: ${BOLETO.nome}`, BOLETO.nome);
    const agoraNao = await pelo(g, 'Agora não', 'Agora não');
    await agoraNao.getByLabel('Em 30 dias').check();
    await botao(agoraNao, 'Guardar').click();
    ok(await avisou(page, R['feito · agora não, ao boleto'].texto), 'agora não, ao boleto: diz até quando continua como está');
    await foi(() => envios(S, AGORA_NAO), [{ de: 'mister', tipo: 'boleto', quando: 'depois' }], 'sem loja: a frase é da empresa inteira');
    const outra = await pelo(main, `Ver: ${BOLETO.nome}`, BOLETO.nome);
    const assinar = await pelo(outra, 'Assinar com o PIN', 'Assinar a autorização');
    await digitar(assinar);
    await botao(assinar, 'Assinar').click();
    ok((await sumiu(assinar)) && (await sumiu(outra)), 'assinou a do boleto');
    await mandou(() => envios(S, ASSINAR), daEscolha('boleto', DO_BOLETO), 'em todas as lojas, com o valor em centavos');

    await aba(main, 'Dar uma autorização').click();
    await botao(main, `Escolher: ${BOLETO.nome}`).click();
    await main.getByLabel(QUANTO).selectOption({ label: 'R$\u00a0500,00' });
    await mostra(main, [...dito('boleto, até R$ 500 cada'), frase('boleto, até R$ 500 cada').previa.texto], 'a frase e a conta acompanham o valor de cada um');
    await botao(main, 'Ver a frase').click();
    const nova500 = await pelo(main, 'Assinar com o PIN', 'Assinar a autorização');
    await digitar(nova500);
    await botao(nova500, 'Assinar').click();
    ok(await sumiu(nova500), 'assinou com o valor menor');
    await mandou(() => envios(S, ASSINAR), daEscolha('boleto, até R$ 500 cada', { ...DO_BOLETO, valor: 50_000 }), 'o valor que a pessoa escolheu', 2);
    await fim(t, 'o boleto espera');
  }
  {
    const t = await abrir(W, { S: servidor(VALE) });
    const { main, S } = t;
    const v = gaveta('boleto');
    const g = await pelo(main, `Abrir: ${v.nome}, ${v.onde}`, v.nome);
    const mudar = await pelo(g, 'Mudar o limite', 'Mudar o limite');
    await mudar.getByLabel(QUANTO).selectOption({ label: 'R$\u00a0500,00' });
    await mostra(mudar, dito('boleto, mudar o valor'), 'mudar o valor: a frase muda junto');
    await digitar(mudar);
    await botao(mudar, 'Assinar').click();
    ok(await sumiu(mudar), 'mudou o valor');
    await mandou(() => envios(S, ASSINAR), daEscolha('boleto, mudar o valor', { acao: 'mudar', autorizacaoId: ID.boleto, versao: v.versao, limite: 10, valor: 50_000, dias: 90 }), 'só o valor mudou, com a versão vista');
    await fim(t, 'o boleto vale');
  }

  // 11. o que já é outro, e as falhas
  {
    const t = await abrir(W, { S: servidor({ falhas: { [LER]: 1 } }), espera: 'button:has-text("Tentar de novo")' });
    const { page, main, S } = t;
    await mostra(main, ['Não consegui ler as autorizações agora.', 'As que valem continuam valendo, dentro do limite.'], 'a leitura que falhou diz o que continua valendo');
    await semOTrecho(main, DE_DENTRO, 'sem o texto de dentro');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, [TELA.lista[0].nome], 'e tenta de novo');

    S.falhas[UMA] = 1;
    const g = await pelo(main, daLinha('valendo'), gaveta('valendo').nome);
    await mostra(g, ['Não consegui ler esta autorização agora.'], 'a gaveta que não leu');
    ok(!(await botao(g, 'Parar').count()), 'e sem ler, não oferece o que fazer');
    await botao(g, 'Tentar de novo').click();
    await mostra(g, [gaveta('valendo').assinou.frase], 'e lê de novo');
    // Já é outra: fecha a decisão, avisa e lê tudo de novo.
    const antes = vezes(S, UMA);
    S.recusas[PARAR] = ['já é outra'];
    const parar = await pelo(g, 'Parar', 'Parar esta autorização?');
    await botao(parar, 'Parar').click();
    ok(await avisou(page, R['recusa · já é outra'].corpo.message), 'a que mudou no meio avisa');
    ok((await sumiu(parar)) && (await ate(() => vezes(S, UMA) > antes)), 'fecha a decisão e lê de novo');
    // A falha de dentro numa decisão: o que não deu, sem o texto dela, e o diálogo continua.
    S.falhas[PARAR] = 1;
    const outra = await pelo(g, 'Parar', 'Parar esta autorização?');
    await outra.getByLabel('O motivo (opcional)').fill('A bobina acabou');
    await botao(outra, 'Parar').click();
    await mostra(outra, ['Não consegui parar agora.', 'Pode tentar de novo'], 'a decisão que não foi');
    await semOTrecho(outra, DE_DENTRO, 'sem o texto de dentro');
    ok((await outra.getByLabel('O motivo (opcional)').inputValue()) === 'A bobina acabou', 'com o que foi escrito guardado');
    await esc(page, outra, g, 'a decisão que não foi');
    // A frase que não veio: sem ela não há o que assinar.
    S.falhas[FRASE] = 1;
    const mudar = await pelo(g, 'Mudar o limite', 'Mudar o limite');
    await mostra(mudar, ['Não consegui montar a frase agora.'], 'a frase que não veio');
    ok((await botao(mudar, 'Assinar').isDisabled()) && !(await oPin(mudar).count()), 'sem a frase, não pede o PIN nem assina');
    await botao(mudar, 'Tentar de novo').click();
    await mostra(mudar, [...dito('mudar'), ...comPin], 'e volta com a frase e o PIN');
    await esc(page, mudar, g, 'mudar o limite');
    await esc(page, g, null, 'a gaveta');
    for (const [rota, nome, frases] of [[DAR, 'Dar uma autorização', 'Não consegui ler o que dá para autorizar agora.'], [SOZINHO, 'O que já sai sozinho', 'Não consegui somar o mês agora. Os ajustes continuam como estão.']]) {
      S.falhas[rota] = 1;
      await aba(main, nome).click();
      await mostra(main, [frases], `${nome}: a leitura que falhou`);
      await semOTrecho(main, DE_DENTRO, `${nome}: sem o texto de dentro`);
    }
    await fim(t, 'as falhas');
  }

  // 12. a lista: as situações, a busca e o que não achou
  {
    const t = await abrir(W);
    const { page, main } = t;
    const linhas = () => main.getByRole('button', { name: /^Abrir: / }).count();
    const situacao = (nome) => main.locator('[role="group"][aria-label="Situação"]').getByRole('button', { name: new RegExp(`^${nome}`) });
    ok(await ate(async () => (await linhas()) === TELA.lista.length), 'todas na lista');
    await situacao('Valendo').click();
    ok(await ate(async () => (await linhas()) === TELA.lista.filter((a) => a.situacao === 'valendo').length), 'a situação filtra');
    await page.locator('#autorizacoes-busca').fill('via de teste');
    await mostra(main, [`0 de ${TELA.lista.length} autorizações`], 'a busca soma com a situação');
    await main.getByRole('button', { name: /[Ll]impar/ }).first().click();
    ok(await ate(async () => (await linhas()) === TELA.lista.length), 'e limpar mostra todas');
    await aba(main, 'O que já sai sozinho').click();
    await main.locator('#sozinho-titulo').waitFor({ state: 'visible', timeout: 8000 });
    await main.locator('[role="group"][aria-label="Tipo"]').getByRole('button', { name: /^Com dinheiro/ }).click();
    ok(await ate(async () => (await linhas()) === DO_MES.linhas.filter((x) => x.tipo === 'dinheiro').length), 'o que já sai sozinho filtra pelo tipo');
    await fim(t, 'a lista');
  }

  // 13. o gerente: pede e para, e nunca pede nada que é do presidente
  {
    const t = await abrir(W, { S: servidor({ quem: 'gerente' }) });
    const { page, main, S } = t;
    const pedir = await pelo(main, 'Pedir uma autorização', 'Pedir uma autorização');
    ok(await comOFoco(pedir.getByLabel('O quê')), 'pedir: o cursor começa no que se quer');
    await pedir.getByLabel('O quê').selectOption({ label: TESTE.nome });
    await pedir.getByLabel('Por quê (opcional)').fill('Ela volta e ninguém vê');
    await botao(pedir, 'Pedir').click();
    ok(await avisou(page, R['feito · o gerente pediu'].texto), 'pediu ao presidente');
    await foi(() => envios(S, PEDIR), [{ tipo: 'teste', loja: VILA.id, porque: 'Ela volta e ninguém vê' }], 'o pedido: o quê, onde e por quê');
    const parar = await pelo(main, DO_GERENTE.parar.botao, `${DO_GERENTE.parar.botao}?`);
    await botao(parar, DO_GERENTE.parar.botao).click();
    ok(await avisou(page, R['feito · parou todas'].texto), 'parou as da loja dele');
    ok(!vezes(S, FRASE) && !vezes(S, AJUSTES) && !envios(S, ASSINAR).length, 'e nada do que é só do presidente foi pedido');
    await fim(t, 'o gerente');
  }

  // 14. os ajustes: só o que mudou vai à porta, e a falha guarda o que a pessoa escolheu
  {
    const t = await abrir(W, { S: servidor({ falhas: { [SALVAR]: 1 } }), rota: '/mister?parte=avisos', espera: '#autorizacoes-ajustes-titulo' });
    const { page, main, S } = t;
    const bloco = main.locator('[aria-labelledby="autorizacoes-ajustes-titulo"]');
    await page.locator('#autorizacoes-ajustes-contar').selectOption({ label: 'Na hora e no resumo' });
    await page.locator('#autorizacoes-ajustes-diasNova').selectOption({ label: '60 dias' });
    await botao(bloco, 'Salvar alterações').click();
    await mostra(bloco, ['Não foi possível salvar'], 'o ajuste que não salvou diz');
    await semOTrecho(bloco, DE_DENTRO, 'sem o texto de dentro');
    ok((await page.locator('#autorizacoes-ajustes-diasNova').inputValue()) === '60', 'e a escolha continua na tela');
    await botao(bloco, 'Salvar alterações').click();
    ok(await avisou(page, 'Ajustes salvos.'), 'salvou');
    await foi(() => envios(S, SALVAR).at(-1), { contar: 'os_dois', diasNova: 60 }, 'só o que mudou, com o número como número');
    ok(!(await botao(bloco, 'Salvar alterações').count()), 'a barra sai');
    await fim(t, 'os ajustes');
  }

  // 15. sem a chave: a faixa de sempre, sem a parte nem os ajustes, e nada pedido
  {
    const t = await abrir(W, { S: servidor({ ligada: false }), espera: '[aria-label="Partes do Mister"]' });
    const { page, main, S } = t;
    const partes = await main.locator('[aria-label="Partes do Mister"]').getByRole('button').allInnerTexts();
    ok(partes.length === 11 && !partes.some((p) => p.includes('Autorizações')), `sem a chave: a faixa de sempre (${partes.length} partes)`);
    await main.locator('[aria-label="Partes do Mister"]').getByRole('button', { name: 'Avisos e relatórios' }).click();
    await dormir(600);
    ok(!(await page.locator('#autorizacoes-ajustes-titulo').count()), 'sem os ajustes');
    ok(!S.pedidos.length, `e nada das autorizações foi pedido${S.pedidos.length ? ` (${S.pedidos.join(', ')})` : ''}`);
    await fim(t, 'sem a chave');
  }

  // 16. o limite de cancelamentos do atendente (SQ-12), em Delivery › Configurações › Atendimento
  {
    const DO_LIMITE = '#atend-ajustes-alteradoCancelaPorDia';
    const NO_ATENDIMENTO = { rota: '/delivery/configuracoes?aba=atendimento', espera: '#atend-ajustes-titulo' };
    for (const w of larguras) {
      const t = await abrir(w, NO_ATENDIMENTO);
      await t.page.locator(DO_LIMITE).waitFor({ state: 'visible', timeout: 8000 });
      await conferir(t.page, `${w}: o limite de cancelamentos`, t.page.locator(DO_LIMITE), 'main');
      await fim(t, `${w}: o limite de cancelamentos`);
    }
    const t = await abrir(W, NO_ATENDIMENTO);
    const { page, S } = t;
    const campo = page.locator(DO_LIMITE);
    ok((await campo.locator('option:checked').innerText()) === 'Sem limite, como hoje', 'o limite de cancelamentos nasce "Sem limite, como hoje"');
    for (const [rotulo, valor] of [['Até 5 por dia', 5], ['Sem limite, como hoje', null]]) {
      await campo.selectOption({ label: rotulo });
      await botao(page.locator('main'), 'Salvar alterações').click();
      await foi(() => envios(S, DO_ATENDIMENTO).at(-1), { alterado: { cancelaPorDia: valor } }, `"${rotulo}": só este ajuste vai à porta`);
      ok(await ate(async () => !(await botao(page.locator('main'), 'Salvar alterações').count())), `"${rotulo}": a barra sai`);
    }
    await fim(t, 'o limite de cancelamentos');
    // O servidor que não conhece o limite: a tela é a de antes.
    const antes = await abrir(W, { S: servidor({ cancelaPorDia: undefined }), ...NO_ATENDIMENTO });
    ok(!(await antes.page.locator(DO_LIMITE).count()), 'sem a chave, o ajuste não aparece');
    await fim(antes, 'o atendimento sem a chave');
  }
}
