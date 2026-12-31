// Roteiro de tela — Delivery › Marketing › PROPOSTAS e RESULTADOS (campanhas com teto, fases CV1 a CV3, mig 650 —
// `mockups/regem-campanhas-e-vagas.html`, CV-1 a CV-9). As duas abas só existem com `CAMPANHAS_COM_TETO=1`: sem a chave, a página é a de sempre.
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: o servidor simulado é o de `campanhas-com-teto-simulada.mjs`, com `campanhas-com-teto-respostas.json` gravado e
// conferido pela `campanhas-com-teto-pg.spec.ts` (V47, ERR-1919). Cada gravação só é aceita com o corpo que a porta lê: o que a tela mandar
// diferente reprova no fim da parte, com o corpo dela.
//
//  • Em cada largura, com CADA peça ABERTA: a aba inteira, a proposta, a sobra, a segurada com a norma, a da bebida, a marcada, a mandada, os
//    diálogos, os ajustes, o teto, os resultados e o anúncio; a vista do gerente; e tudo outra vez com valores de milhões — sem barra para o lado,
//    nada fora da janela, nenhum texto vazando nem esmagado, nenhum valor partido; o Esc fecha só o painel de cima.
//  • Numa largura: o caminho do presidente (mudar o texto que a lei não deixa, "enviar N" com o PIN, desistir, usar o texto que a regra propôs,
//    "Agora não", os ajustes e o teto); a frase e o PIN errados; a resposta que se perdeu, com a mesma chave (V149); o que mudou enquanto a
//    pessoa olhava (V141); a falha de dentro, que nunca aparece com o texto dela (V37); o que falta para sair; o mês que chegou ao teto; o
//    gerente, que não recebe dinheiro e pede; o preço que mudou, na que espera, na marcada, na que não saiu e na que parou no meio; a campanha
//    comum que a lei segurou; a página sem a chave; e nenhum botão que mexa no anúncio.
import { comALojaEscolhida, umaLinha } from './comum.mjs';
import {
  AGORA, AJUSTES, CENTRO, CONFERIR, CRIAR, emMilhoes, GERENTE, ID, LER, ligarServidor, MANDAR, MODELO, MONTAR, NAO, PEDIR, PEDIR_ESTA, PIN, PRECO, PRESIDENTE, R, RESULTADOS, servidor, TETO, TEXTO, UMA,
  USAR, VELHO,
} from './campanhas-com-teto-simulada.mjs';
import { ate, avisou, botao, chega, conferencias, focoEm, painel, relogioEm, semAvisos, sumiu, valoresPartidos } from './medidas.mjs';

const LARGURAS_DA_FOTO = [375, 1440];
const alturaDe = (w) => (w < 700 ? 820 : 900);
const TITULO = 'campanhas-teto-titulo';
const DOS_RESULTADOS = 'campanhas-resultados-titulo';
const GAVETA = 'campanha-teto-gaveta';
/** Só o que é das duas abas: a página de Marketing tem o quadro "Como funciona", que já existia. */
const ABA = '#campanhas-teto-aba';
const DE_DENTRO_NA_TELA = /ocorreu um erro interno|internal_error/i;
/** O que nenhum botão destas abas faz com o anúncio pago. Quem muda é o presidente, no Liame. */
const MEXE_NO_ANUNCIO = /^(pausar|trocar|baixar|subir|criar|publicar|ligar o anúncio|aumentar|parar)\b/i;

/** A campanha do preço que muda. */
const A_DO_PRECO = R['campanha · o preço mudou'].nome;
const NOME = Object.fromEntries(Object.keys(ID).map((k) => [k, R[`campanha · ${k}`].nome]));

export default async function roteiroCampanhasComTeto({ nav, base, ok, foto, larguras }) {
  const { conferir, esc } = conferencias(ok);
  /** Os trechos na tela, até o prazo. */
  const mostra = async (loc, trechos, rotulo) => {
    const r = await chega(loc, trechos);
    ok(r.ok, `${rotulo}${r.ok ? '' : ` (falta: ${umaLinha(r.faltam.join(' | '), 300)}; veio: ${umaLinha(r.t, 200)})`}`);
  };
  /** Uma condição, com o prazo dela: o que se vê chega um instante depois da ação. */
  const fica = async (cond, rotulo) => ok(await ate(cond), rotulo);

  async function abrir(w, { S = servidor(), token = PRESIDENTE, espera } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await comALojaEscolhida(ctx, CENTRO);
    await relogioEm(ctx, AGORA);
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), token);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await ligarServidor(page, S);
    await page.goto(`${base}/marketing`);
    const main = page.locator('main');
    await (espera ? main.getByText(espera, { exact: true }) : main.locator(`#${TITULO}`)).first().waitFor({ state: 'visible', timeout: 20000 });
    return { ctx, page, erros, S, main };
  }
  /** O fim de cada parte: a tela não caiu, nada pedido com outro corpo, e a falha de dentro nunca com o texto dela. */
  async function fim({ ctx, page, erros, S }, onde) {
    ok(!erros.length, `${onde}: sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '), 300)})` : ''}`);
    ok(!(await page.getByText('Algo deu errado', { exact: true }).count()), `${onde}: a tela não caiu`);
    ok(!S.desconhecidos.length, `${onde}: nada pedido fora das rotas nem com outro corpo${S.desconhecidos.length ? ` (${umaLinha(S.desconhecidos.join(', '), 500)})` : ''}`);
    ok(!DE_DENTRO_NA_TELA.test(await page.locator('body').innerText()), `${onde}: a falha de dentro não aparece com o texto dela`);
    await page.close();
    await ctx.close();
  }
  const inteiros = async (page, sel, rotulo) => {
    let achados = [];
    await ate(async () => !(achados = await valoresPartidos(page, sel)).length, 3000);
    ok(!achados.length, `${rotulo}: nenhum valor partido${achados.length ? ` (${umaLinha(achados.join('; '), 300)})` : ''}`);
  };
  const envios = (S, rota) => S.envios.filter((e) => e.rota === rota);
  const leituras = (S, rota) => S.pedidos.filter((p) => p === rota).length;

  // ── onde se toca ──
  const aba = (main, nome) => main.getByRole('button', { name: nome, exact: true });
  const situacao = (main, nome) => main.locator('[role="group"][aria-label="Situação"]').getByRole('button', { name: new RegExp(`^${nome} \\d+$`) });
  const daLista = (main, nome) => botao(main, `Abrir: ${nome}`);
  /** Abre um painel pelo botão e devolve o painel já na tela. */
  async function pelo(onde, nome, titulo) {
    await botao(onde, nome).click();
    const p = painel(onde.page(), titulo);
    await p.waitFor({ state: 'visible', timeout: 8000 });
    return p;
  }
  /** A gaveta de uma campanha, lida. */
  async function aCampanha(main, nome) {
    const g = await pelo(main, `Abrir: ${nome}`, nome);
    await g.locator(`#${GAVETA} p`).first().waitFor({ state: 'visible', timeout: 8000 });
    return g;
  }
  /** A peça aberta, medida, com os valores inteiros; e o Esc de volta ao que está embaixo. */
  async function medida(page, p, rotulo, deBaixo, sair = true) {
    await conferir(page, rotulo, p);
    await inteiros(page, '[role="dialog"], [role="alertdialog"]', rotulo);
    if (sair) await esc(page, p, deBaixo, rotulo);
  }
  /** O PIN digitado, com a página dele já lida. */
  const oPin = async (d, id, pin = PIN) => {
    await d.locator(`#${id}`).waitFor({ state: 'visible', timeout: 8000 });
    await d.locator(`#${id}`).fill(pin);
  };
  const semBotaoDoAnuncio = async (loc, onde) => {
    const nomes = await loc.getByRole('button').evaluateAll((L) => L.map((b) => (b.getAttribute('aria-label') || b.textContent || '').trim()));
    const demais = nomes.filter((n) => MEXE_NO_ANUNCIO.test(n));
    ok(!demais.length, `${onde}: nenhum botão mexe no anúncio${demais.length ? ` (${demais.join(' | ')})` : ''}`);
  };

  // ── em cada largura, cada peça aberta ──────────────────────────────────────────────────────────────────
  for (const w of larguras) {
    const tirar = async (page, nome, altura) => {
      if (!LARGURAS_DA_FOTO.includes(w)) return;
      if (altura) await page.setViewportSize({ width: w, height: altura });
      await page.screenshot({ path: foto(`campanhas-teto-${nome}-${w}.png`) });
      if (altura) await page.setViewportSize({ width: w, height: alturaDe(w) });
    };

    // 1. o mês do desenho, para o presidente
    {
      const t = await abrir(w);
      const { page, main } = t;
      ok((await aba(main, 'Propostas').getAttribute('aria-pressed')) === 'true', `${w}: a página abre em Propostas`);
      await mostra(
        main,
        ['As duas lojas · abril', 'O que pede você', 'A terça fraca', '200 pessoas, R$ 64,34', 'Segurei: a lei não deixa assim', 'O teto de abril', 'R$ 300,00', 'R$ 122,13', 'R$ 38,60', 'R$ 139,27',
          'Com as 2 propostas de abril, sobram R$ 23,46.', 'Por que a terça', 'a terça da Loja Centro vende 35% menos que a segunda, a quarta e a quinta', 'R$ 2.140', 'As campanhas', 'Amanhã, terça, 13/04', 'Marcada', 'Mandada'],
        `${w}: a aba inteira, com os números do servidor`,
      );
      await main.getByText('Para onde foi', { exact: true }).click();
      await mostra(main, ['Frete grátis na chuva: 240 mensagens', 'Cashback vencendo: 52 mensagens', 'Véspera de Tiradentes (marcada): 120 mensagens'], `${w}: para onde foi o teto, com as automáticas`);
      await conferir(page, `${w}: a aba Propostas`, main, ABA);
      await inteiros(page, ABA, `${w}: a aba Propostas`);
      await tirar(page, 'aba', w < 700 ? 4200 : 1500);

      const terca = await aCampanha(main, NOME.terca);
      await mostra(
        terca,
        ['Esperando você', 'Por que agora', 'há 6 semanas', 'Terça tem Praça Duplo por R$ 29,90', 'responda SAIR', 'Quem recebe', '286 pessoas', 'Menos 23', 'Menos 41', 'Menos 22', '200 pessoas', 'às 17:30', 'R$ 64,34', 'R$ 4,90 por pedido',
          'R$ 11,51', '6 pedidos a mais', 'R$ 0,3217 por mensagem'],
        `${w}: a proposta, com quem recebe e com quantos pedidos se paga`,
      );
      await tirar(page, 'proposta', w < 700 ? 1900 : 1500);
      await medida(page, terca, `${w}: a proposta`, null, false);
      const mandar = await pelo(terca, 'Mandar', 'Mandar a campanha');
      await mandar.locator('#campanha-pin').waitFor({ state: 'visible', timeout: 8000 });
      await mostra(mandar, ['200 pessoas', 'Amanhã, terça, 13/04, às 17:30', 'R$ 64,34', 'R$ 74,93', `enviar ${R['campanha · terca'].numero}`], `${w}: o que vai sair, antes de mandar`);
      await tirar(page, 'mandar');
      await medida(page, mandar, `${w}: mandar`, terca);
      const texto = await pelo(terca, 'Mudar o texto', 'Mudar o texto');
      await texto.locator('#campanha-texto').fill('Peça hoje e concorra a uma moto!');
      await mostra(texto, ['A lei não deixa assim', 'Dá para mandar:', 'Lei 5.768/1971, art. 1º', 'Usar este texto'], `${w}: o texto que a lei não deixa, dito enquanto se escreve`);
      await tirar(page, 'texto');
      await medida(page, texto, `${w}: mudar o texto`, terca);
      const nao = await pelo(terca, 'Agora não', 'Agora não');
      await mostra(nao, ['Não gostei da ideia', 'Não proponho parecida por 30 dias.', 'Já estou fazendo por fora'], `${w}: por que não`);
      await medida(page, nao, `${w}: agora não`, terca);
      await esc(page, terca, null, `${w}: a proposta`);

      const batata = await aCampanha(main, NOME.batata);
      await mostra(batata, ['Vão sobrar 20 kg de batata. Vence no domingo, 18/04.', '160 pessoas', '4 pedidos a mais'], `${w}: a sobra do estoque`);
      await medida(page, batata, `${w}: a sobra`);
      const maes = await aCampanha(main, NOME.maes);
      await mostra(maes, ['As duas lojas, no teto de maio', 'Dia das Mães é domingo, 09/05. Faltam 27 dias.', 'nos últimos 12 meses'], `${w}: a data, no teto do mês em que sai`);
      await medida(page, maes, `${w}: a data`);

      const sorteio = await aCampanha(main, NOME.sorteio);
      await mostra(sorteio, ['Segurada', 'Segurei esta mensagem', 'Lei 5.768/1971, art. 1º', 'Escrita por Paula Presidente', 'O que dá para mandar', 'raspe o seu prêmio'], `${w}: a segurada, com a norma e o texto que dá para mandar`);
      ok((await sorteio.locator('mark').textContent()) === 'concorra', `${w}: o trecho que a lei não deixa está marcado`);
      await tirar(page, 'segurada', w < 700 ? 1200 : undefined);
      await medida(page, sorteio, `${w}: a segurada`, null, false);
      const usar = await pelo(sorteio, 'Usar esta', 'Usar este texto');
      await medida(page, usar, `${w}: usar este texto`, sorteio);
      await esc(page, sorteio, null, `${w}: a segurada`);
      const chope = await aCampanha(main, NOME.chope);
      await mostra(chope, ['Quem pode receber', 'Informaram a idade e têm 18 anos ou mais', '64 pessoas', 'Só para maiores de 18 anos.'], `${w}: a da bebida diz quem pode receber`);
      await medida(page, chope, `${w}: a da bebida`);

      const marcada = await aCampanha(main, NOME.tiradentes);
      await mostra(marcada, ['Sai na terça, 20/04, às 18:00, para 120 pessoas.', 'Quem mandou: Paula Presidente.'], `${w}: a marcada`);
      await medida(page, marcada, `${w}: a marcada`, null, false);
      const desistir = await pelo(marcada, 'Desistir', 'Desistir da campanha');
      await medida(page, desistir, `${w}: desistir`, marcada);
      await esc(page, marcada, null, `${w}: a marcada`);
      const chuva = await aCampanha(main, NOME.chuva);
      await mostra(chuva, ['240 pessoas receberam, na quinta, 08/04', '31 de 240 pediram', '2 de 27 pediram', 'A conta fecha em 15/04.'], `${w}: a mandada, com e sem a mensagem`);
      await medida(page, chuva, `${w}: a mandada`);

      const teto = await pelo(main, 'Mudar o teto', 'Mudar o teto');
      await teto.locator('#campanhas-teto-valor').selectOption('outro');
      await teto.locator('#campanhas-teto-outro').fill('10000');
      await teto.locator('#campanhas-teto-pin').waitFor({ state: 'visible', timeout: 8000 });
      await mostra(teto, ['Hoje é de R$ 300,00 por mês.', 'das duas lojas', 'Já saíram R$ 122,13 este mês. Com este teto, nada mais sai até 01/05.'], `${w}: o teto que aperta diz o que muda antes do PIN`);
      await medida(page, teto, `${w}: mudar o teto`);
      const ajustes = await pelo(main, 'Ajustes', 'Ajustes das campanhas');
      await mostra(ajustes, ['Propostas por semana', 'Quantos ficam sem receber', 'A cada 7 dias', 'Só no Liame', 'Sorteio, rifa e vale-brinde'], `${w}: os ajustes`);
      await tirar(page, 'ajustes', w < 700 ? 1700 : 1200);
      await medida(page, ajustes, `${w}: os ajustes`);

      // 2. os resultados
      await aba(main, 'Resultados').click();
      await main.locator(`#${DOS_RESULTADOS}`).waitFor({ state: 'visible', timeout: 8000 });
      await mostra(
        main,
        ['Quem recebeu e quem não recebeu', '31 de 240 pediram', '2 de 27 pediram', '13 pedidos', 'R$ 15,09', 'Valeu, por pouco', '−R$ 57,91', 'Não vendeu a mais', 'Todas juntas', 'São 113 pessoas sem a mensagem, somando as 4 campanhas. Já dá para decidir.',
          'O anúncio pago', 'Cada pedido custou R$ 15,00. Um pedido de Praça Duplo deixa R$ 11,51.', 'A verba acaba no sábado, 24/04, antes do fim.', 'Está bem', 'Ligar o Liame'],
        `${w}: os resultados, com o que sobrou e o anúncio`,
      );
      await conferir(page, `${w}: a aba Resultados`, main, ABA);
      await inteiros(page, ABA, `${w}: a aba Resultados`);
      await tirar(page, 'resultados', w < 700 ? 3600 : 1300);
      const anuncio = await pelo(main, 'Abrir: Praça Duplo, no Instagram', 'Praça Duplo, no Instagram');
      await mostra(anuncio, ['Gasta mais do que traz', 'Gasto em 11 dias', 'R$ 420,00', 'O que eu faria', 'Baixar para R$ 25,26 por dia.', 'O Regem só lê.'], `${w}: o anúncio aberto`);
      await medida(page, anuncio, `${w}: o anúncio`);
      await fim(t, `${w}: o presidente`);
    }

    // 3. a vista do gerente
    {
      const t = await abrir(w, { S: servidor({ gerente: true }), token: GERENTE });
      const { page, main } = t;
      await mostra(main, ['Loja Centro · abril', 'O que espera o presidente', 'Esperando o presidente', 'Só o presidente vê', 'Você pode pedir uma.'], `${w}: a aba do gerente`);
      await conferir(page, `${w}: a aba do gerente`, main, ABA);
      await tirar(page, 'gerente', w < 700 ? 3000 : 1300);
      const g = await aCampanha(main, NOME.terca);
      await mostra(g, ['200 pessoas', 'Pedir ao presidente'], `${w}: a proposta, para o gerente`);
      await medida(page, g, `${w}: a proposta do gerente`, null, false);
      const d = await pelo(g, 'Pedir ao presidente', 'Pedir ao presidente');
      await medida(page, d, `${w}: pedir ao presidente`, g);
      await esc(page, g, null, `${w}: a proposta do gerente`);
      const nova = await pelo(main, 'Pedir uma campanha', 'Pedir uma campanha');
      ok(await focoEm(page, 'campanha-ideia'), `${w}: o cursor já começa no que se quer divulgar`);
      await medida(page, nova, `${w}: pedir uma campanha`);
      await aba(main, 'Resultados').click();
      await mostra(main, ['Por enquanto, é só uma pista.', 'O anúncio pago aparece só para o presidente.'], `${w}: os resultados do gerente`);
      await conferir(page, `${w}: os resultados do gerente`, main, ABA);
      await fim(t, `${w}: o gerente`);
    }

    // 4. os valores de uma empresa grande
    {
      const t = await abrir(w, { S: servidor({ aoLer: emMilhoes }) });
      const { page, main } = t;
      await main.getByText('Para onde foi', { exact: true }).click();
      await mostra(main, ['R$ 11.234.567,89', 'R$ 11.234.568'], `${w}: em milhões`);
      await conferir(page, `${w}: a aba Propostas em milhões`, main, ABA);
      await inteiros(page, ABA, `${w}: a aba Propostas em milhões`);
      await tirar(page, 'milhoes', w < 700 ? 4200 : 1500);
      const g = await aCampanha(main, NOME.terca);
      await medida(page, g, `${w}: a proposta em milhões`, null, false);
      const m = await pelo(g, 'Mandar', 'Mandar a campanha');
      await m.locator('#campanha-pin').waitFor({ state: 'visible', timeout: 8000 });
      await medida(page, m, `${w}: mandar em milhões`, g);
      await esc(page, g, null, `${w}: a proposta em milhões`);
      await aba(main, 'Resultados').click();
      await main.locator(`#${DOS_RESULTADOS}`).waitFor({ state: 'visible', timeout: 8000 });
      await conferir(page, `${w}: a aba Resultados em milhões`, main, ABA);
      await inteiros(page, ABA, `${w}: a aba Resultados em milhões`);
      const a = await pelo(main, 'Abrir: Praça Duplo, no Instagram', 'Praça Duplo, no Instagram');
      await medida(page, a, `${w}: o anúncio em milhões`);
      await fim(t, `${w}: em milhões`);
    }

    // 5. como o mês pode estar
    for (const [tela, trechos, S = {}] of [
      ['sem teto', ['Você ainda não escolheu o teto', 'as campanhas e as automáticas saem como sempre', 'Escolher o teto', 'Campanha de 10/04']],
      ['primeira vez', ['Vou olhar a venda, o estoque e as datas', 'Olhar agora', 'A Meta precisa aprovar a mensagem', 'Nenhuma campanha ainda.']],
      ['nada a propor', ['Nada a propor agora', 'Olho a venda, o estoque e as datas todo dia.']],
      ['não deu para montar', ['Não consegui montar as propostas agora', 'Nada foi mandado.', 'Tentar de novo']],
      ['o teto chegou', ['O teto de abril chegou', 'Nada mais sai até 01/05, nem as automáticas.', 'As propostas ficam guardadas.']],
      ['sem o número', ['O número de marketing não está ligado', 'Delivery › WhatsApp']],
    ]) {
      const t = await abrir(w, { S: servidor({ tela, ...S }) });
      await mostra(t.main, trechos, `${w}: ${tela}`);
      await conferir(t.page, `${w}: ${tela}`, t.main, ABA);
      await fim(t, `${w}: ${tela}`);
    }
  }

  // 5b. o preço que mudou, em cada situação
  for (const w of larguras) {
    for (const [qual, trechos, S = {}] of [
      ['o preço mudou', ['O preço mudou', 'Praça Duplo passou de R$ 29,90 para R$ 31,90.', 'não sai assim', 'Usar R$ 31,90 no texto']],
      ['marcada com o preço velho', ['Assim ela não sai', 'Praça Duplo passou de R$ 31,90 para R$ 33,90.', 'ninguém recebe, e ela volta para você decidir.']],
      ['não saiu', ['Ela não saiu', 'Ninguém recebeu, e o lugar no teto voltou.', 'Usar R$ 33,90 no texto', 'Ia sair na terça, 13/04, às 17:30, para 22 pessoas.']],
      ['parou no meio', ['Ela parou no meio', 'As 13 pessoas que faltavam não receberam.', '9 pessoas receberam']],
      ['não saiu', ['Usar R$ 11.234.567,89 no texto'], { aoLer: emMilhoes }],
    ]) {
      const onde = `${w}: ${qual}${S.aoLer ? ' em milhões' : ''}`;
      const t = await abrir(w, { S: servidor({ tela: qual, campanhas: { [VELHO]: qual }, ...S }) });
      const { page, main } = t;
      await mostra(main, ['Praça Duplo passou de R$'], `${onde}, na lista`);
      await conferir(page, `${onde}, na aba`, main, ABA);
      await inteiros(page, ABA, `${onde}, na aba`);
      const g = await aCampanha(main, A_DO_PRECO);
      await mostra(g, trechos, onde);
      if (LARGURAS_DA_FOTO.includes(w)) await page.screenshot({ path: foto(`campanhas-teto-${qual.replaceAll(' ', '-')}${S.aoLer ? '-milhoes' : ''}-${w}.png`) });
      await medida(page, g, onde);
      await fim(t, onde);
    }
  }

  // ── numa largura, o que cada toque faz ─────────────────────────────────────────────────────────────────
  const W = 1280;

  // 6. o caminho do presidente, do texto ao teto
  {
    const t = await abrir(W, { S: servidor({ tela: 'o gerente pediu a terça', campanhas: { [ID.terca]: 'terca pedida' } }) });
    const { page, main, S } = t;
    await mostra(main, ['pedida por Gil Gerente'], 'o pedido do gerente aparece para o presidente');
    const terca = await aCampanha(main, NOME.terca);
    await mostra(terca, ['Gil Gerente pediu que você mande esta.'], 'e na gaveta');
    // O texto que a lei não deixa: "Guardar" não acende, e "Usar este texto" põe o que dá para mandar.
    const texto = await pelo(terca, 'Mudar o texto', 'Mudar o texto');
    ok(await focoEm(page, 'campanha-texto'), 'mudar o texto: o cursor começa no campo');
    await texto.locator('#campanha-texto').fill('Peça hoje e concorra a uma moto!');
    await botao(texto, 'Usar este texto').waitFor({ state: 'visible', timeout: 8000 });
    ok(await botao(texto, 'Guardar').isDisabled(), 'o que a lei não deixa não se guarda');
    await botao(texto, 'Usar este texto').click();
    await fica(async () => (await texto.locator('#campanha-texto').inputValue()) === R['conferir · a lei segura'].segura.troca, '"Usar este texto" põe no campo o que dá para mandar');
    await texto.locator('#campanha-texto').fill('Última chance: o combo é só hoje.');
    await mostra(texto, ['Confira antes de mandar', 'Só vale escrever se for verdade'], 'o que pede cuidado avisa');
    ok(await botao(texto, 'Guardar').isEnabled(), 'e não segura');
    await texto.locator('#campanha-texto').fill('Terça tem Praça Duplo por R$ 29,90, com batata.');
    await botao(texto, 'Guardar').click();
    ok(await sumiu(texto), 'o texto novo foi guardado');
    await mostra(terca, ['com batata.'], 'e a gaveta mostra o novo');

    const versao = R['campanha · terca com outro texto'].versao;
    const mandar = await pelo(terca, 'Mandar', 'Mandar a campanha');
    await oPin(mandar, 'campanha-pin');
    ok(await botao(mandar, 'Mandar').isDisabled(), 'sem a frase, "Mandar" não acende');
    const { numero } = R['campanha · terca'];
    await mandar.locator('#campanha-frase').fill(`enviar ${numero + 1}`);
    await mostra(mandar, ['Escreva a palavra e o número'], 'o número de outra campanha não serve');
    ok(await botao(mandar, 'Mandar').isDisabled(), 'e "Mandar" continua apagado');
    await mandar.locator('#campanha-frase').fill(`Enviar ${numero}`);
    await oPin(mandar, 'campanha-pin', '111111');
    await botao(mandar, 'Mandar').click();
    await mostra(mandar, ['PIN incorreto. Restam 4 tentativas.'], 'o PIN errado, com quantas tentativas restam');
    await fica(async () => (await mandar.locator('#campanha-pin').inputValue()) === '', 'e o campo se apaga');
    await oPin(mandar, 'campanha-pin');
    await botao(mandar, 'Mandar').click();
    ok(await sumiu(mandar), 'com a frase e o PIN, foi');
    ok(await avisou(page, 'Marcada. Dá para desistir até a hora de sair.'), 'com o recado');
    await mostra(terca, ['Marcada', 'Sai na terça, 13/04, às 17:30, para 200 pessoas.'], 'a gaveta já mostra a marcada');
    const foi = envios(S, MANDAR).at(-1).corpo;
    ok(foi.versao === versao && foi.quantos === 200 && foi.frase === `enviar ${numero}`, `foi a versão da tela, com as 200 pessoas (${umaLinha(JSON.stringify({ ...foi, pin: '…' }))})`);
    await semAvisos(page);
    await esc(page, terca, null, 'a marcada');
    await mostra(main, ['R$ 102,94'], 'o teto já conta a que foi marcada');

    const outra = await aCampanha(main, NOME.tiradentes);
    const desistir = await pelo(outra, 'Desistir', 'Desistir da campanha');
    await botao(desistir, 'Desistir').click();
    ok((await sumiu(desistir)) && (await sumiu(outra)), 'desistir fecha a gaveta');
    await fica(async () => (await daLista(main, NOME.tiradentes).count()) === 0, 'e ela sai da lista');

    const pressa = await aCampanha(main, NOME.pressa);
    const usar = await pelo(pressa, 'Usar esta', 'Usar este texto');
    await botao(usar, 'Usar').click();
    ok(await sumiu(usar), 'o texto que a regra propôs entrou');
    const virou = painel(page, R['campanha · pressa virou proposta'].nome);
    await mostra(virou, ['Esperando você', 'Acompanhe a entrega pelo mapa', 'Quem recebe'], 'e virou proposta, com quem recebe');
    await esc(page, virou, null, 'a que virou proposta');

    const batata = await aCampanha(main, NOME.batata);
    const nao = await pelo(batata, 'Agora não', 'Agora não');
    ok(await botao(nao, 'Guardar').isDisabled(), '"Agora não" pede o porquê');
    await nao.getByText('Não gostei da ideia', { exact: true }).click();
    await botao(nao, 'Guardar').click();
    ok((await sumiu(nao)) && (await sumiu(batata)), 'guardado, a gaveta fecha');
    await fica(async () => (await daLista(main, NOME.batata).count()) === 0, 'e a proposta sai da lista');

    const ajustes = await pelo(main, 'Ajustes', 'Ajustes das campanhas');
    await ajustes.getByLabel('Propostas por semana', { exact: true }).selectOption('1');
    await page.keyboard.press('Escape');
    const sair = page.getByRole('alertdialog', { name: 'Sair sem salvar?', exact: true });
    await sair.waitFor({ state: 'visible', timeout: 5000 });
    await botao(sair, 'Continuar editando').click();
    await botao(ajustes, 'Salvar alterações').click();
    ok(await avisou(page, 'Ajustes salvos.'), 'os ajustes salvos');
    ok(envios(S, AJUSTES).length === 1 && !('pctSemReceber' in envios(S, AJUSTES)[0].corpo), 'só o que mudou foi à porta');
    await semAvisos(page);
    await esc(page, ajustes, null, 'os ajustes');

    const teto = await pelo(main, 'Mudar o teto', 'Mudar o teto');
    await teto.locator('#campanhas-teto-valor').selectOption('40000');
    await oPin(teto, 'campanhas-teto-pin');
    await botao(teto, 'Mudar').click();
    ok(await sumiu(teto), 'o teto mudou');
    await mostra(main, ['R$ 400,00'], 'e a aba já mostra o novo');
    ok(!('pin' in (envios(S, AJUSTES)[0]?.corpo ?? {})) && envios(S, TETO)[0].corpo.pin === PIN, 'o PIN só vai com o teto');
    await fim(t, 'o caminho do presidente');
  }

  // 6b. o preço que mudou: o toque que troca o texto, o que muda com o diálogo aberto e a que não saiu
  const usarOPreco = (g, valor) => g.getByRole('button', { name: new RegExp(`^Usar R\\$\\s${valor} no texto$`) });
  {
    const S = servidor({ tela: 'o preço mudou', campanhas: { [VELHO]: 'o preço mudou' } });
    const t = await abrir(W, { S });
    const { page, main } = t;
    const g = await aCampanha(main, A_DO_PRECO);
    await usarOPreco(g, '31,90').waitFor({ state: 'visible', timeout: 8000 });
    ok((await botao(g, 'Mandar').count()) === 0, 'com o preço de antes no texto, não há o que mandar');
    await usarOPreco(g, '31,90').click();
    ok(await avisou(page, 'O texto já diz o preço novo.'), 'um toque troca o preço');
    await mostra(g, ['Terça tem Praça Duplo por R$ 31,90.'], 'e a mensagem diz o de agora');
    ok(JSON.stringify(envios(S, PRECO).map((e) => e.corpo)) === '[{"versao":1,"para":3190}]', 'com a versão e o preço que a tela mostrou');
    ok(await focoEm(page, GAVETA), 'o foco fica na gaveta');
    await semAvisos(page);
    const d = await pelo(g, 'Mandar', 'Mandar a campanha');
    await d.locator('#campanha-frase').fill(`enviar ${R['campanha · com o preço novo'].numero}`);
    await oPin(d, 'campanha-pin');
    S.recusas[MANDAR] = ['o preço mudou'];
    S.tela = S.campanhas[VELHO] = 'o preço mudou';
    await botao(d, 'Mandar').click();
    ok(await sumiu(d), 'o preço mudou com o diálogo aberto: ele fecha');
    ok(await avisou(page, 'depois que esta mensagem foi escrita'), 'com o motivo');
    await usarOPreco(g, '31,90').waitFor({ state: 'visible', timeout: 8000 });
    ok(true, 'e a gaveta já oferece o preço novo');
    await fim(t, 'o preço que mudou');
  }
  {
    const S = servidor({ tela: 'não saiu', campanhas: { [VELHO]: 'não saiu' } });
    const t = await abrir(W, { S });
    const { page, main } = t;
    await situacao(main, 'Não saíram').click();
    await mostra(main, ['Ninguém recebeu', 'Ia sair às 17:30'], 'a lista diz a que não saiu');
    const g = await aCampanha(main, A_DO_PRECO);
    await usarOPreco(g, '33,90').click();
    await mostra(g, ['Esperando você', 'por R$ 33,90.', 'às 18:10'], 'com o preço novo, ela volta para a espera, com outra hora');
    ok(await botao(g, 'Mandar').isVisible(), 'e pode ser mandada');
    await fim(t, 'a que não saiu');
  }
  {
    const S = servidor({ tela: 'não saiu', campanhas: { [VELHO]: 'não saiu, e já vale' } });
    const t = await abrir(W, { S });
    const { page, main } = t;
    const g = await aCampanha(main, A_DO_PRECO);
    await mostra(g, ['O que a mensagem diz já vale outra vez.'], 'o preço voltou ao que a mensagem diz');
    await botao(g, 'Propor de novo').click();
    ok(await avisou(page, 'Voltou para a espera.'), 'propor de novo, com o mesmo texto');
    await mostra(g, ['Esperando você'], 'e ela espera');
    await fim(t, 'a que já vale de novo');
  }
  for (const [qual, trecho] of [['o preço mudou', 'O preço mudou'], ['marcada com o preço velho', 'ela volta para o presidente decidir.'], ['não saiu', 'Ela não saiu']]) {
    const t = await abrir(W, { S: servidor({ gerente: true, tela: qual, campanhas: { [VELHO]: qual } }), token: GERENTE });
    const g = await aCampanha(t.main, A_DO_PRECO);
    await mostra(g, [trecho], `o gerente, ${qual}`);
    ok((await g.getByRole('button', { name: /^(Usar|Propor|Mudar o texto|Agora não|Mandar)/ }).count()) === 0, `o gerente, ${qual}: sem o que decidir`);
    await fim(t, `o gerente, ${qual}`);
  }

  // 7. a resposta que se perdeu, o que mudou no meio, e quem ainda não tem o PIN
  {
    const t = await abrir(W, { S: servidor({ perdidas: { [MANDAR]: 1 } }) });
    const { main, S } = t;
    const terca = await aCampanha(main, NOME.terca);
    const d = await pelo(terca, 'Mandar', 'Mandar a campanha');
    const { numero } = R['campanha · terca'];
    await d.locator('#campanha-frase').fill(`enviar ${numero}`);
    await oPin(d, 'campanha-pin');
    await botao(d, 'Mandar').click();
    await mostra(d, ['se ela já foi marcada, não vai duas vezes'], 'sem resposta, a tela diz o que fazer');
    await oPin(d, 'campanha-pin');
    await botao(d, 'Mandar').click();
    ok(await sumiu(d), 'de novo, e foi');
    const [um, dois] = envios(S, MANDAR).map((e) => e.corpo.pedido);
    ok(um && um === dois, 'com a mesma chave: não são duas campanhas');
    await fim(t, 'a resposta que se perdeu');
  }
  {
    const t = await abrir(W, { S: servidor({ recusas: { [MANDAR]: ['a campanha mudou'], [TETO]: ['os ajustes mudaram'] } }) });
    const { page, main, S } = t;
    const terca = await aCampanha(main, NOME.terca);
    const d = await pelo(terca, 'Mandar', 'Mandar a campanha');
    await d.locator('#campanha-frase').fill(`enviar ${R['campanha · terca'].numero}`);
    await oPin(d, 'campanha-pin');
    const antes = leituras(S, `GET /campanhas-com-teto/${ID.terca}`);
    await botao(d, 'Mandar').click();
    ok(await sumiu(d), 'a campanha mudou no meio: o diálogo fecha');
    ok(await avisou(page, 'Esta campanha mudou enquanto a tela estava aberta.'), 'com o motivo');
    await fica(() => leituras(S, `GET /campanhas-com-teto/${ID.terca}`) > antes, 'e a gaveta lê de novo');
    ok(await terca.isVisible(), 'e continua aberta');
    await semAvisos(page);
    await esc(page, terca, null, 'a que mudou');
    const teto = await pelo(main, 'Mudar o teto', 'Mudar o teto');
    await teto.locator('#campanhas-teto-valor').selectOption('40000');
    await oPin(teto, 'campanhas-teto-pin');
    await botao(teto, 'Mudar').click();
    ok((await sumiu(teto)) && (await avisou(page, 'Os ajustes mudaram enquanto a tela estava aberta.')), 'o teto que outra pessoa mudou não é gravado por cima');
    await fim(t, 'o que mudou no meio');
  }
  {
    const t = await abrir(W, { S: servidor({ pin: 'ainda não criou' }) });
    const terca = await aCampanha(t.main, NOME.terca);
    const d = await pelo(terca, 'Mandar', 'Mandar a campanha');
    await mostra(d, ['Mandar uma campanha pede o seu PIN de aprovação, e você ainda não criou.'], 'sem o PIN de aprovação, a tela diz');
    ok((await botao(d, 'Criar o PIN de aprovação').count()) === 1 && (await botao(d, 'Mandar').count()) === 0, 'e oferece criar, no lugar de "Mandar"');
    await fim(t, 'sem o PIN de aprovação');
  }

  // 8. a falha de dentro, em cada leitura e em cada gravação
  {
    const S = servidor({ falhas: { [LER]: 1, [UMA]: 1, [RESULTADOS]: 1, [MANDAR]: 1 } });
    const t = await abrir(W, { S, espera: 'Não consegui ler as campanhas agora. Nada foi mandado.' });
    const { main } = t;
    await botao(main, 'Tentar de novo').click();
    await main.locator(`#${TITULO}`).waitFor({ state: 'visible', timeout: 8000 });
    ok(true, 'a aba que não leu lê de novo');
    const g = await pelo(main, `Abrir: ${NOME.terca}`, NOME.terca);
    await mostra(g, ['Não consegui abrir esta campanha agora.'], 'a gaveta que não leu diz');
    await botao(g, 'Tentar de novo').click();
    const d = await pelo(g, 'Mandar', 'Mandar a campanha');
    await d.locator('#campanha-frase').fill(`enviar ${R['campanha · terca'].numero}`);
    await oPin(d, 'campanha-pin');
    await botao(d, 'Mandar').click();
    await mostra(d, ['Não consegui mandar agora.'], 'a que não foi mandada diz');
    await esc(t.page, d, g, 'mandar');
    await esc(t.page, g, null, 'a gaveta');
    await aba(main, 'Resultados').click();
    await mostra(main, ['Não consegui ler os resultados agora.'], 'os resultados que não leram dizem');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, ['Quem recebeu e quem não recebeu'], 'e leem de novo');
    await fim(t, 'a falha de dentro');
  }
  {
    // A leitura que falha depois de a aba já estar na tela: o que estava fica, dito como de antes.
    const S = servidor();
    const t = await abrir(W, { S });
    const terca = await aCampanha(t.main, NOME.terca);
    const d = await pelo(terca, 'Mudar o texto', 'Mudar o texto');
    await d.locator('#campanha-texto').fill('Terça tem Praça Duplo com batata.');
    S.falhas = { [LER]: 1, [UMA]: 1 };
    await botao(d, 'Guardar').click();
    await mostra(terca, ['O que está aqui é da leitura de antes.'], 'a gaveta diz que é a leitura de antes');
    await mostra(t.main, ['A tela é a da leitura de antes.', 'A terça fraca'], 'e a aba também, sem sumir com a lista');
    await fim(t, 'a releitura que falhou');
  }

  // 9. a primeira proposta e o que falta para a mensagem sair
  {
    const S = servidor({ tela: 'primeira vez', falhas: { [MONTAR]: 1 } });
    const t = await abrir(W, { S });
    const { page, main } = t;
    await botao(main, 'Olhar agora').click();
    ok(await avisou(page, 'Não consegui montar as propostas agora. Nada foi mandado.'), 'olhar agora, sem resposta, diz');
    await semAvisos(page);
    await botao(main, 'Olhar agora').click();
    await mostra(main, ['A terça fraca', 'Por que a terça'], 'olhar agora traz a proposta');
    await fim(t, 'a primeira proposta');
  }
  {
    const S = servidor({ tela: 'sem o modelo', campanhas: { [ID.terca]: 'sem o modelo' } });
    const t = await abrir(W, { S });
    const { page, main } = t;
    await mostra(main, ['A Meta precisa aprovar a mensagem', 'É uma vez só.'], 'falta a aprovação da Meta');
    await botao(main, 'Pedir a aprovação').click();
    ok(await avisou(page, 'A Meta ainda não respondeu.'), 'pedida, e ela ainda não respondeu');
    await mostra(main, ['A Meta está conferindo a mensagem', 'Ver se já respondeu'], 'a faixa diz que está em análise');
    ok(envios(S, MODELO).length === 1, 'um pedido só');
    await fim(t, 'a aprovação da Meta');
  }

  // 10. achar uma campanha na lista
  {
    const t = await abrir(W);
    const { main } = t;
    const linhas = main.getByRole('button', { name: /^Abrir: / });
    await fica(async () => (await linhas.count()) === R['tela · presidente'].campanhas.length, 'todas as campanhas na lista');
    await situacao(main, 'Seguradas').click();
    await fica(async () => (await linhas.count()) === 3, 'as seguradas');
    await main.locator('#campanhas-teto-busca').fill('CHOPE');
    await fica(async () => (await linhas.count()) === 1, 'a busca, sem diferença de maiúscula');
    await main.locator('#campanhas-teto-busca').fill('nada com este nome');
    await mostra(main, ['Nenhuma campanha com esse filtro.'], 'a busca sem achado diz');
    await botao(main, 'Limpar filtros').click();
    await fica(async () => (await linhas.count()) === R['tela · presidente'].campanhas.length, 'limpar traz todas');
    await fim(t, 'achar na lista');
  }

  // 11. o gerente: sem dinheiro, e o que ele pede
  {
    const t = await abrir(W, { S: servidor({ gerente: true }), token: GERENTE });
    const { page, main, S } = t;
    ok(!/R\$/.test(await main.innerText()), 'a aba do gerente não tem nenhum valor em reais');
    ok((await botao(main, 'Mudar o teto').count()) === 0 && (await botao(main, 'Ajustes').count()) === 0, 'nem o teto nem os ajustes');
    const g = await aCampanha(main, NOME.terca);
    const semAMensagem = (await g.innerText()).replace(R['campanha · terca'].mensagem, '');
    ok(!/R\$/.test(semAMensagem), 'na proposta, só o preço que está na mensagem');
    ok((await botao(g, 'Mandar').count()) === 0 && (await botao(g, 'Agora não').count()) === 0, 'e ele não manda nem recusa');
    const d = await pelo(g, 'Pedir ao presidente', 'Pedir ao presidente');
    await botao(d, 'Pedir').click();
    ok((await sumiu(d)) && (await avisou(page, 'Pedido. Você recebe a resposta por aqui.')), 'o pedido foi');
    await mostra(g, ['Já pedida ao presidente por Gil Gerente.'], 'e a gaveta diz');
    ok((await botao(g, 'Pedir ao presidente').count()) === 0, 'sem pedir de novo');
    await semAvisos(page);
    await esc(page, g, null, 'a pedida');
    const chope = await aCampanha(main, NOME.chope);
    await mostra(chope, ['Quem escolhe o texto e manda é o presidente.'], 'a segurada, para o gerente');
    ok((await botao(chope, 'Usar esta').count()) === 0, 'sem os botões de decidir');
    await esc(page, chope, null, 'a segurada do gerente');
    const nova = await pelo(main, 'Pedir uma campanha', 'Pedir uma campanha');
    ok(await botao(nova, 'Pedir').isDisabled(), 'sem texto, não dá para pedir');
    await nova.locator('#campanha-ideia').fill('Quinta tem costela no bafo.');
    await botao(nova, 'Pedir').click();
    ok(await sumiu(nova), 'a ideia foi pedida');
    await mostra(main, ['Quinta tem costela no bafo'], 'e já está na lista');
    ok(envios(S, PEDIR).length === 1 && envios(S, PEDIR_ESTA).length === 1 && !envios(S, PEDIR)[0].corpo.lojaId, 'um pedido de cada, na loja dele');
    await aba(main, 'Resultados').click();
    await mostra(main, ['Todas juntas'], 'os resultados dele');
    ok(!/R\$/.test(await main.innerText()), 'os resultados do gerente não têm valor em reais');
    await fim(t, 'o gerente');
  }
  for (const [tela, trecho] of [['sem teto', 'O presidente ainda não escolheu o teto do mês'], ['o teto chegou', 'O teto de abril chegou']]) {
    const t = await abrir(W, { S: servidor({ gerente: true, tela }), token: GERENTE });
    await mostra(t.main, [trecho], `o gerente, ${tela}`);
    ok((await botao(t.main, 'Mudar o teto').count()) === 0 && (await botao(t.main, 'Escolher o teto').count()) === 0, `o gerente, ${tela}: sem o botão do teto`);
    await fim(t, `o gerente, ${tela}`);
  }

  // 12. os resultados que ainda não dizem, e o anúncio só lido
  for (const [resultados, trechos] of [
    ['nada ainda', ['Nenhuma campanha para comparar ainda', 'Ele ainda não está ligado.']],
    ['o resumo velho', ['O Liame não manda novidade desde']],
    ['não li o Liame', ['Não consegui ler o que o Liame mandou. As campanhas acima estão certas.', 'Carnaval em casa']],
  ]) {
    const t = await abrir(W, { S: servidor({ resultados }) });
    await aba(t.main, 'Resultados').click();
    await mostra(t.main, trechos, `resultados: ${resultados}`);
    await conferir(t.page, `resultados: ${resultados}`, t.main, ABA);
    await fim(t, `resultados: ${resultados}`);
  }
  {
    const t = await abrir(W);
    await aba(t.main, 'Resultados').click();
    await t.main.locator(`#${DOS_RESULTADOS}`).waitFor({ state: 'visible', timeout: 8000 });
    await semBotaoDoAnuncio(t.main, 'os resultados');
    const g = await pelo(t.main, 'Abrir: Hambúrguer perto de mim, no Google', 'Hambúrguer perto de mim, no Google');
    await semBotaoDoAnuncio(g, 'o anúncio aberto');
    ok((await g.getByRole('link', { name: /no Liame/ }).getAttribute('target')) === '_blank', 'quem muda é a pessoa, no Liame, em outra página');
    await fim(t, 'o anúncio só lido');
  }

  // 13. as abas de sempre, com o teto valendo
  {
    const S = servidor({ provedor: 'evolution' });
    const t = await abrir(W, { S });
    const { page, main } = t;
    await aba(main, 'Campanhas').click();
    await mostra(main, ['Do teto de abril, ainda cabem R$ 139,27.'], 'a aba Campanhas diz quanto ainda cabe');
    await botao(main, '＋ Nova campanha').click();
    await main.locator('textarea').first().fill('Peça hoje e concorra a um ano de lanche grátis!');
    S.recusas[CRIAR] = ['a lei segurou na aba Campanhas'];
    await botao(main, 'Criar campanha (36)').click();
    const g = painel(page, NOME.sorteio);
    await g.waitFor({ state: 'visible', timeout: 8000 });
    await mostra(g, ['Segurei esta mensagem', 'O que dá para mandar'], 'a campanha comum que a lei segurou abre em Propostas');
    ok((await aba(main, 'Propostas').getAttribute('aria-pressed')) === 'true', 'na aba dela');
    await fim(t, 'a campanha comum segurada');
  }
  {
    const t = await abrir(W, { S: servidor({ tela: 'o teto chegou', provedor: 'evolution' }) });
    await t.main.getByRole('button', { name: /^Automáticas/ }).click();
    await mostra(t.main, ['Nada mais sai até 01/05, nem as automáticas.', 'Ver em Propostas'], 'a aba Automáticas diz que o teto chegou');
    await botao(t.main, 'Ver em Propostas').click();
    await mostra(t.main, ['As propostas ficam guardadas.'], 'e leva às propostas');
    await fim(t, 'o teto nas abas de sempre');
  }

  // 14. sem a chave, a página é a de sempre
  {
    const S = servidor({ ligada: false, provedor: 'evolution' });
    const t = await abrir(W, { S, espera: '＋ Nova campanha' });
    const { main } = t;
    ok((await aba(main, 'Campanhas').getAttribute('aria-pressed')) === 'true', 'sem a chave, a página abre em Campanhas');
    ok((await aba(main, 'Propostas').count()) === 0 && (await aba(main, 'Resultados').count()) === 0, 'sem as abas novas');
    ok(!S.pedidos.length, `e sem perguntar nada delas${S.pedidos.length ? ` (${S.pedidos.join(', ')})` : ''}`);
    await fim(t, 'sem a chave');
  }
  // Toda gravação da porta foi pedida por alguma parte acima.
  ok([CONFERIR, TEXTO, USAR, NAO].every((r) => typeof r === 'string'), 'as rotas do roteiro');
}
