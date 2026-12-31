// Roteiro de tela — Financeiro › Contas a pagar › CAIXA DOS PRÓXIMOS DIAS e QUANTO CUSTA O DINHEIRO (fases CX1 e CX2, mig 648 —
// `mockups/regem-caixa-e-contratos.html`, CX-1 a CX-9), com os ajustes do caixa. Só do presidente, e só com `CAIXA_90_DIAS=1`: sem a chave, a
// página é a de sempre, com o fluxo de 30 dias.
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: o servidor simulado é o de `caixa-dos-dias-simulada.mjs`, com `caixa-dos-dias-respostas.json` gravado e
// conferido pela `caixa-respostas-pg.spec.ts` (V47, ERR-1919). Cada gravação só é aceita com o corpo que a porta aceitou: o que a tela mandar
// diferente reprova no fim da parte, com o corpo dela.
//
//  • Em cada largura, com CADA peça ABERTA: o caixa inteiro, a semana em que falta, cada saída, os diálogos, o custo do dinheiro com as
//    propostas, os ajustes; e tudo outra vez com valores de milhões — sem barra para o lado, nada fora da janela, nenhum texto vazando nem
//    esmagado, nenhum valor partido; o Esc fecha só o painel de cima.
//  • Numa largura: o "E se…" (a resposta atrasada não vence, V64); mudar uma data e voltar; o recado, que a pessoa manda; as retiradas; o saldo
//    dito; as propostas; os lembretes; os ajustes; a falha de dentro, que nunca aparece com o texto dela (V37); o que mudou enquanto a pessoa
//    olhava (V141); a resposta que se perdeu, com a mesma chave (V149); o extrato que não serve, que nunca vira "folga"; o gerente; o caixa
//    desligado; e nenhum botão que paga, antecipa ou contrata.
import { comALojaEscolhida, umaLinha } from './comum.mjs';
import { ligarServidor, servidor as contasDaLoja } from './contas-simuladas.mjs';
import {
  AGORA, AJUSTES, APOIO, CENTRO, DINHEIRO, emMilhoes, GERENTE, LEMBRETE, LER, ligarOCaixa, MUDAR, PRESIDENTE, PREVISAO, PROPOR, R, RETIRADA, SALDO, SALVAR, servidor, TIRAR,
} from './caixa-dos-dias-simulada.mjs';
import { envios as enviosDosContratos, MANDAR as MANDAR_RECADO, PIN, RECADO, servidor as comOsContratos } from './contratos-da-loja-simulada.mjs';
import { alerta, ate, avisou, botao, chega, conferencias, focoEm, igual, painel, relogioEm, semAcento, semAvisos, sumiu, valoresPartidos } from './medidas.mjs';

const TITULO = 'caixa-dos-proximos-dias';
const LARGURAS_DA_FOTO = [375, 1440];
const alturaDe = (w) => (w < 700 ? 820 : 900);

const C = R.caixa;
const FALTA = C.conta.semanas.find((s) => s.situacao === 'falta');
const saida = (chave) => C.conta.opcoes.find((o) => o.chave === chave);
const [CARNE, CARTAO, LIMITE] = [saida('compra-1'), saida('cartao'), saida('limite')];
const [DO_RENATO, DO_PAULO] = R.apoio.socios.retiradas;
const nomeDaRetirada = (r) => `Dizer o que é: ${r.titulo}, ${r.quando}`;
const [BANCO, COOPERATIVA] = R['dinheiro · com propostas'].propostas.linhas;

const DE_DENTRO_NA_TELA = /ocorreu um erro interno|internal_error/i;
const NAO_LEU = 'Não consegui ler as contas agora. Nada mudou.';
const JA_TINHA = 'O que está abaixo é o que eu já tinha lido.';
/** O que nenhum botão deste caixa faz. "Como pedir só esta vez" explica; quem pede é a pessoa, no aplicativo da maquininha. */
const MEXE_COM_DINHEIRO = /^(pagar|antecipar|contratar|transferir|pegar|solicitar|pedir|enviar|autorizar|assinar)\b/i;

export default async function roteiroCaixaDosDias({ nav, base, ok, foto, larguras }) {
  const { conferir, esc } = conferencias(ok);
  /** Os trechos na tela, até o prazo. */
  const mostra = async (loc, trechos, rotulo) => {
    const r = await chega(loc, trechos);
    ok(r.ok, `${rotulo}${r.ok ? '' : ` (falta: ${umaLinha(r.faltam.join(' | '), 300)}; veio: ${umaLinha(r.t, 200)})`}`);
  };
  /** Uma condição, com o prazo dela: o que se vê chega um instante depois da ação. */
  const fica = async (cond, rotulo) => ok(await ate(cond), rotulo);

  /** `contas`: a conferência das contas ligada junto, com a lista nova embaixo do caixa. Desligada, embaixo fica a lista de sempre. */
  async function abrir(w, { S = servidor(), token = PRESIDENTE, caminho = '/financeiro', espera, contas = false } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await comALojaEscolhida(ctx, CENTRO);
    await relogioEm(ctx, AGORA);
    await ctx.addInitScript((jwt) => {
      localStorage.setItem('regen_token', jwt);
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => void (window.copiado = t) } });
    }, token);
    // O WhatsApp abre numa janela à parte: aqui, ela só anota o endereço.
    const zaps = [];
    await ctx.route('https://wa.me/**', (r) => {
      zaps.push(r.request().url());
      return r.fulfill({ status: 200, contentType: 'text/html', body: '<title>WhatsApp de exemplo</title>' });
    });
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await ligarServidor(page, contasDaLoja({ ligada: contas }));
    await ligarOCaixa(page, S);
    await page.goto(base + caminho);
    const main = page.locator('main');
    const bloco = main.locator(`section[aria-labelledby="${TITULO}"]`);
    await (espera ? main.getByText(espera, { exact: true }) : bloco).first().waitFor({ state: 'visible', timeout: 20000 });
    return { ctx, page, erros, zaps, S, main, bloco };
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
  const semBotaoDeBanco = async (loc, onde) => {
    const nomes = await loc.getByRole('button').evaluateAll((L) => L.map((b) => (b.getAttribute('aria-label') || b.textContent || '').trim()));
    const demais = nomes.filter((n) => MEXE_COM_DINHEIRO.test(n));
    ok(nomes.length > 0 && !demais.length, `${onde}: nenhum botão paga, antecipa nem contrata${demais.length ? ` (${demais.join(' | ')})` : ''}`);
  };
  const inteiros = async (page, sel, rotulo) => {
    let achados = [];
    await ate(async () => !(achados = await valoresPartidos(page, sel)).length, 3000);
    ok(!achados.length, `${rotulo}: nenhum valor partido${achados.length ? ` (${umaLinha(achados.join('; '), 300)})` : ''}`);
  };
  const envios = (S, rota) => S.envios.filter((e) => e.rota === rota);

  // ── onde se toca ──
  const parte = (bloco, nome) => bloco.getByRole('group', { name: 'Partes do caixa', exact: true }).getByRole('button', { name: nome, exact: true });
  const situacao = (bloco, nome) => bloco.locator('[role="group"][aria-label="Situação"]').getByRole('button', { name: new RegExp(`^${nome} \\d+$`) });
  const semanas = (bloco) => bloco.getByRole('button', { name: /^Abrir: De / });
  const eSe = (bloco) => bloco.getByLabel('E se…', { exact: true });
  /** Abre um painel pelo botão e devolve o painel já na tela. */
  async function pelo(onde, nome, titulo) {
    await botao(onde, nome).click();
    const p = painel(onde.page(), titulo);
    await p.waitFor({ state: 'visible', timeout: 8000 });
    return p;
  }
  /** A peça aberta, medida, com os valores inteiros; e o Esc de volta ao que está embaixo. */
  async function medida(page, p, rotulo, deBaixo, sair = true) {
    await conferir(page, rotulo, p);
    await inteiros(page, '[role="dialog"], [role="alertdialog"]', rotulo);
    if (sair) await esc(page, p, deBaixo, rotulo);
  }
  const preencher = async (d, campos) => {
    for (const [rotulo, v] of Object.entries(campos)) await d.getByLabel(rotulo, { exact: true }).fill(v);
  };
  const DA_COOPERATIVA = { 'De quem é': 'Cooperativa Exemplo', 'Quanto emprestam': '3000000', 'Juro por mês, em %': '1,85', 'Em quantas vezes': '12', Seguro: '78000', Tarifa: '45000', Imposto: '000' };
  const DO_BANCO = { 'De quem é': 'Banco Exemplo', 'Quanto emprestam': '3000000', 'Juro por mês, em %': '2,3', 'Em quantas vezes': '12', Seguro: '000', Tarifa: '000' };

  // ── em cada largura, cada peça aberta ────────────────────────────────────────────────────────────────────────
  // 1024 também no modo rápido: é a primeira largura com o menu do lado, e a que deixa menos espaço para a lista.
  for (const w of new Set([...larguras, 1024])) {
    const tirar = async (page, nome, altura) => {
      if (!LARGURAS_DA_FOTO.includes(w)) return;
      if (altura) await page.setViewportSize({ width: w, height: altura });
      await page.screenshot({ path: foto(`${nome}-${w}.png`) });
      if (altura) await page.setViewportSize({ width: w, height: alturaDe(w) });
    };

    // 1. o caixa do desenho: falta dinheiro no Carnaval
    {
      const t = await abrir(w, { contas: true });
      const { page, bloco } = t;
      await mostra(
        bloco,
        [C.conta.faixa.titulo, C.conta.faixa.texto, C.saldo.texto, 'R$ 28.140,00', ...C.avisos, 'O que resolve', CARNE.nome, CARNE.frase, 'Por que acontece', ...C.conta.porque, 'Semana a semana', 'Retiradas dos sócios', DO_RENATO.texto, 'A reserva de dezembro', R.apoio.reserva.linhas[0].falta, 'Esta conta tem acertado?', R['previsao · o mês inteiro'].faixa.titulo],
        `${w}: o caixa inteiro, com as frases do servidor`,
      );
      await conferir(page, `${w}: o caixa`, bloco, 'main');
      await inteiros(page, 'main', `${w}: o caixa`);
      ok((await semanas(bloco).count()) === C.conta.semanas.length, `${w}: as ${C.conta.semanas.length} semanas, uma vez cada`);
      await tirar(page, 'caixa', w < 700 ? 3600 : 1800);

      const g = await pelo(bloco, `Abrir: ${FALTA.nome}`, FALTA.nome);
      await mostra(g, [FALTA.topo.titulo, 'Banco fechado, Carnaval', 'Carne', 'Compra de costume', 'Previsão', 'Já em Contas a pagar', 'É previsão.'], `${w}: a semana em que falta, dia a dia, com o que é previsão`);
      await tirar(page, 'semana', w < 700 ? 2600 : 1500);
      await medida(page, g, `${w}: a semana`, null, false);
      await botao(g, 'Ver o que resolve').click();
      const s = painel(page, CARNE.nome);
      await mostra(s, [CARNE.topo.titulo, ...CARNE.oQueMuda.map((x) => x.valor), ...CARNE.comoFaz], `${w}: a saída, com o que muda`);
      await medida(page, s, `${w}: a saída`, null, false);
      await medida(page, await pelo(s, 'Mudar a data', 'Mudar a data: Carne'), `${w}: mudar a data`, s);
      await medida(page, await pelo(s, 'Escrever ao fornecedor', 'Escrever ao fornecedor'), `${w}: o recado`, s);
      await esc(page, s, bloco, `${w}: a saída`);

      const c = await pelo(bloco, `Ver: ${CARTAO.nome}`, CARTAO.nome);
      await medida(page, c, `${w}: antecipar o cartão`, null, false);
      await medida(page, await pelo(c, 'Como pedir só esta vez', 'Pedir só esta vez'), `${w}: como pedir`, c);
      await esc(page, c, bloco, `${w}: antecipar o cartão`);
      await medida(page, await pelo(bloco, `Ver: ${LIMITE.nome}`, LIMITE.nome), `${w}: o cheque especial`, bloco);

      const r = await pelo(bloco, nomeDaRetirada(DO_RENATO), 'O que é esta retirada?');
      await r.getByRole('radio', { name: /^Outro sócio/ }).check();
      await r.getByLabel('Nome do sócio', { exact: true }).waitFor({ state: 'visible' });
      await medida(page, r, `${w}: a retirada`, bloco);
      await fim(t, `${w}: o caixa`);
    }

    // 2. com a data mudada, e o custo do dinheiro com as propostas
    {
      const t = await abrir(w, { contas: true, S: servidor({ caixa: 'caixa · com a data mudada', dinheiro: 'dinheiro · com propostas' }) });
      const { page, bloco } = t;
      const mudada = R['caixa · com a data mudada'];
      await mostra(bloco, [mudada.conta.faixa.titulo, 'Datas que você mudou', mudada.combinadas[0].texto], `${w}: a data que a pessoa mudou`);
      await conferir(page, `${w}: o caixa com a data mudada`, bloco, 'main');
      await medida(page, await pelo(bloco, 'Voltar a data: Carne', 'Voltar para a data de antes?'), `${w}: voltar a data`, bloco);

      await parte(bloco, 'Quanto custa o dinheiro').click();
      const v = R['dinheiro · com propostas'];
      await mostra(
        bloco,
        ['Quanto sai do bolso', v.bolso.topo, 'R$ 243,47', '217%', v.bolso.dica, v.propostas.frase, BANCO.etiqueta, BANCO.falta, 'R$ 34.958,64', v.semVer[0].texto, 'No nome da empresa', v.pronampe.falta],
        `${w}: o custo do dinheiro, em reais`,
      );
      await conferir(page, `${w}: o custo do dinheiro`, bloco, 'main');
      await inteiros(page, 'main', `${w}: o custo do dinheiro`);
      await tirar(page, 'dinheiro', w < 700 ? 3800 : 1900);

      const d = await pelo(bloco, 'Pôr outra proposta', 'Pôr uma proposta');
      await botao(d, 'Comparar').click();
      await mostra(d, ['Diga de quem é.', 'Diga quanto emprestam.', 'De 1 a 120 vezes.'], `${w}: a proposta em branco diz o que falta`);
      await medida(page, d, `${w}: a proposta`, bloco);
      await medida(page, await pelo(bloco, 'Ver os papéis do pedido', 'Os papéis do pedido'), `${w}: os papéis`, bloco);
      await medida(page, await pelo(bloco, 'Como olhar', 'Como olhar o Registrato'), `${w}: o Registrato`, bloco);
      await medida(page, await pelo(bloco, 'Como ligar', 'Como ligar o BC Protege+'), `${w}: o BC Protege+`, bloco);
      await fim(t, `${w}: o custo do dinheiro`);
    }

    // 3. sem extrato, e os ajustes; embaixo, a lista de sempre das contas, medida junto
    {
      const t = await abrir(w, { S: servidor({ caixa: 'caixa · sem extrato' }) });
      const { page, bloco } = t;
      await mostra(bloco, ['Falta o saldo de hoje', 'Ainda não há extrato do banco.', 'Sem o saldo, a conta não começa.'], `${w}: sem extrato, a conta não começa`);
      await conferir(page, `${w}: sem extrato`, bloco, 'main');
      await medida(page, await pelo(bloco, 'Dizer o saldo', 'Dizer o saldo de hoje'), `${w}: dizer o saldo`, bloco);

      await botao(bloco, 'Ajustes do caixa').click();
      await bloco.getByLabel('Quantos dias olhar', { exact: true }).selectOption('60');
      await mostra(bloco, ['1 alteração ainda não salva', 'O mínimo na conta', 'Só você, no banco'], `${w}: os ajustes, com a mudança por salvar`);
      await conferir(page, `${w}: os ajustes`, bloco, 'main');
      await tirar(page, 'ajustes', w < 700 ? 1900 : 1100);
      await botao(bloco, 'Voltar ao caixa').click();
      const a = alerta(page, 'Sair sem salvar?');
      await medida(page, a, `${w}: sair sem salvar`, bloco);
      await fim(t, `${w}: os ajustes`);
    }

    // 4. a empresa grande: os mesmos quadros com milhões
    {
      const t = await abrir(w, { contas: true, S: servidor({ dinheiro: 'dinheiro · com o Pronampe', aoLer: emMilhoes }) });
      const { page, bloco } = t;
      await mostra(bloco, ['R$ 11.234.567,89', '-R$ 11.234.567,89'], `${w}: os valores de milhões`);
      await conferir(page, `${w}: o caixa com milhões`, bloco, 'main');
      await inteiros(page, 'main', `${w}: o caixa com milhões`);
      await medida(page, await pelo(bloco, `Abrir: ${FALTA.nome}`, FALTA.nome), `${w}: a semana com milhões`, bloco);
      const s = await pelo(bloco, `Ver: ${CARNE.nome}`, CARNE.nome);
      await medida(page, s, `${w}: a saída com milhões`, null, false);
      await medida(page, await pelo(s, 'Mudar a data', 'Mudar a data: Carne'), `${w}: mudar a data com milhões`, s);
      await esc(page, s, bloco, `${w}: a saída com milhões`);
      await parte(bloco, 'Quanto custa o dinheiro').click();
      await mostra(bloco, ['Até quanto dá para pedir', COOPERATIVA.nome], `${w}: o Pronampe com milhões`);
      await conferir(page, `${w}: o custo do dinheiro com milhões`, bloco, 'main');
      await inteiros(page, 'main', `${w}: o custo do dinheiro com milhões`);
      await medida(page, await pelo(bloco, `Tirar: ${COOPERATIVA.nome}`, 'Tirar esta proposta?'), `${w}: tirar a proposta com milhões`, bloco);
      await fim(t, `${w}: com milhões`);
    }
  }

  // ── o que cada botão faz, numa largura ───────────────────────────────────────────────────────────────────────
  const W = 1280;

  // O "E se…": cada opção refaz a conta no servidor, a resposta atrasada não vence, e nada é gravado.
  {
    const t = await abrir(W);
    const { page, bloco, S } = t;
    await semBotaoDeBanco(bloco, 'o caixa');
    for (const o of C.conta.opcoes.filter((x) => x.noESe)) {
      await eSe(bloco).selectOption({ label: o.noSeletor });
      const { titulo, texto } = R[`caixa · e se ${o.chave}`].conta.faixa;
      await mostra(bloco, [titulo, texto], `E se… "${o.noSeletor}": a conta refeita`);
    }
    let soltar;
    S.portoes[LER] = new Promise((r) => (soltar = r));
    await eSe(bloco).selectOption('retirada');
    await eSe(bloco).selectOption('compra-1');
    await mostra(bloco, [R['caixa · e se compra-1'].conta.faixa.texto], 'E se…: a última escolha');
    const lidas = S.pedidos.length;
    soltar();
    await page.waitForTimeout(400);
    ok((await eSe(bloco).inputValue()) === 'compra-1' && S.pedidos.length === lidas, 'E se…: a resposta atrasada da escolha de antes não vence');
    await mostra(bloco, [R['caixa · e se compra-1'].conta.faixa.texto], 'E se…: a conta continua a da última escolha');
    await eSe(bloco).selectOption('');
    await mostra(bloco, [C.conta.faixa.titulo], 'E se…: "Como está" volta à conta de agora');
    ok(!S.envios.length, 'E se…: nada é gravado');

    // As situações, a busca e o prazo escolhem entre as semanas que já vieram.
    for (const [nome, v] of [['Falta dinheiro', 'falta'], ['Aperta', 'aperta'], ['Com folga', 'folga']]) {
      await situacao(bloco, nome).click();
      const quantas = C.conta.semanas.filter((s) => s.situacao === v).length;
      await fica(async () => (await semanas(bloco).count()) === quantas, `a situação "${nome}" deixa ${quantas}`);
      await situacao(bloco, nome).click();
    }
    const busca = bloco.getByPlaceholder('Buscar pelo nome da conta');
    await busca.fill('aluguel da loja norte');
    const comEle = C.conta.semanas.filter((s) => s.saem.some((x) => semAcento(x.nome).includes('aluguel da loja norte'))).length;
    ok(comEle > 0 && comEle < C.conta.semanas.length, 'a busca de exemplo escolhe algumas semanas');
    await fica(async () => (await semanas(bloco).count()) === comEle, `a busca pelo nome da conta deixa ${comEle}`);
    await busca.fill('nada com este nome');
    await mostra(bloco, ['Nada com esses filtros.', 'Limpar filtros'], 'a busca sem resultado diz');
    await busca.fill('');
    await bloco.getByLabel('Mostrar', { exact: true }).selectOption('30');
    await fica(async () => (await semanas(bloco).count()) === em30Dias(), `"Mostrar" 30 dias deixa ${em30Dias()} semanas`);
    await mostra(bloco, ['os próximos 30 dias', C.conta.faixa.titulo], 'em 30 dias, a faixa continua a mesma');
    await fim(t, 'E se…');
  }

  // Mudar uma data muda só a previsão, e volta.
  {
    const t = await abrir(W);
    const { page, bloco, S } = t;
    const g = await pelo(bloco, `Ver: ${CARNE.nome}`, CARNE.nome);
    await semBotaoDeBanco(g, 'a saída');
    const d = await pelo(g, 'Mudar a data', 'Mudar a data: Carne');
    await mostra(d, ['Quinta, 11/02', 'R$ 8.200,00', 'Muda só a previsão deste caixa.', 'Mude depois que o fornecedor disser que sim.'], 'mudar a data: diz o que muda e o que não muda');
    await botao(d, 'Mudar').click();
    ok(await avisou(page, 'Mudada. O caixa já foi refeito.'), 'mudar a data: o aviso');
    const { corpo } = envios(S, MUDAR)[0] ?? {};
    const m = CARNE.mudanca;
    ok(igual({ ...corpo, id: 1 }, { id: 1, opcao: 'compra-1', chave: m.chave, para: m.para, centavos: m.centavos }), 'mudar a data: vai a que estava na tela, com o dia e o valor');
    ok((await sumiu(d)) && (await sumiu(g)), 'mudar a data: os painéis fecham');
    await mostra(bloco, ['O caixa não fica negativo', 'Datas que você mudou', 'de terça, 09/02 para quinta, 11/02', 'Em Contas a pagar, cada conta continua na data dela.'], 'mudar a data: o caixa refeito, com a data dita');
    ok((await eSe(bloco).count()) === 0, 'mudar a data: sem falta, não há o "E se…"');
    const v = await pelo(bloco, 'Voltar a data: Carne', 'Voltar para a data de antes?');
    await botao(v, 'Voltar a data').click();
    ok(await avisou(page, 'Desfeita. O caixa já foi refeito.'), 'voltar a data: o aviso');
    await mostra(bloco, [C.conta.faixa.titulo], 'voltar a data: o caixa como era');
    await fica(async () => (await bloco.getByText('Datas que você mudou').count()) === 0, 'voltar a data: o quadro sai');

    // O caixa mudou enquanto a pessoa olhava: a tela lê de novo, e nada é gravado.
    S.recusas[MUDAR] = ['o caixa mudou'];
    await botao(await pelo(await pelo(bloco, `Ver: ${CARNE.nome}`, CARNE.nome), 'Mudar a data', 'Mudar a data: Carne'), 'Mudar').click();
    ok(await avisou(page, R['recusa · o caixa mudou'].resposta.message), 'o caixa mudou: a tela diz');
    ok(await sumiu(page.getByRole('dialog')), 'o caixa mudou: os painéis fecham');
    await mostra(bloco, [C.conta.faixa.titulo], 'o caixa mudou: a conta de agora');
    await fim(t, 'mudar a data');
  }

  // A prova: o que a conta disse contra o que o extrato mostrou. Sem nada para comparar, diz isso; e a falha dela não tira o caixa.
  {
    const S = servidor({ previsao: 'previsao' });
    const t = await abrir(W, { S });
    const { page, bloco } = t;
    const prova = bloco.getByRole('region', { name: 'Esta conta tem acertado?', exact: true });
    await mostra(prova, [R.previsao.dica], 'a prova: ainda sem nada para comparar');
    ok(!(await prova.getByText('Eu disse', { exact: true }).count()), 'a prova: sem comparação, nenhum número');
    S.previsao = 'previsao · pela metade';
    await page.reload();
    const meio = R['previsao · pela metade'];
    await mostra(prova, [meio.faixa.titulo, meio.faixa.texto, 'Eu disse', meio.disse.quando, 'O extrato mostrou', meio.mostrou.quando, 'em média, para mais ou para menos'], 'a prova: o mês pela metade');
    S.falhas[PREVISAO] = 1;
    await page.reload();
    await mostra(bloco, [C.conta.faixa.titulo, 'Não consegui conferir as previsões guardadas agora.'], 'a prova que falhou: o caixa continua na tela');
    await fim(t, 'a prova');
  }

  // O recado: a pessoa copia, ou abre a conversa dela com o texto escrito. Nada sai daqui: os contratos, que mandam pelo Regem, estão desligados.
  {
    const S = servidor();
    const t = await abrir(W, { S });
    const { page, bloco, ctx, zaps } = t;
    let d = await pelo(await pelo(bloco, `Ver: ${CARNE.nome}`, CARNE.nome), 'Escrever ao fornecedor', 'Escrever ao fornecedor');
    await mostra(d, ['Este fornecedor está sem telefone em Cadastros › Fornecedores'], 'o recado sem telefone: diz que é para copiar');
    ok((await d.getByRole('link', { name: 'Abrir no WhatsApp' }).count()) === 0, 'o recado sem telefone: não oferece o WhatsApp');
    const escrito = d.getByLabel('Pode mudar antes de mandar', { exact: true });
    ok((await escrito.inputValue()) === CARNE.recado, 'o recado: o texto do servidor');
    await escrito.fill(`${CARNE.recado} Obrigado.`);
    await botao(d, 'Copiar').click();
    ok((await avisou(page, 'Copiado. Cole na conversa com o fornecedor.')) && (await page.evaluate(() => window.copiado)) === `${CARNE.recado} Obrigado.`, 'o recado: copia o que a pessoa deixou escrito');
    // Com o telefone no cadastro do fornecedor.
    S.aoLer = (x) => (x.conta?.opcoes ? { ...x, conta: { ...x.conta, opcoes: x.conta.opcoes.map((o) => (o.recado ? { ...o, telefone: '5511900000000' } : o)) } } : x);
    await page.reload();
    d = await pelo(await pelo(bloco, `Ver: ${CARNE.nome}`, CARNE.nome), 'Escrever ao fornecedor', 'Escrever ao fornecedor');
    await mostra(d, ['Quem manda é você, do seu WhatsApp.'], 'o recado com telefone: diz quem manda');
    const [aba] = await Promise.all([ctx.waitForEvent('page', { timeout: 8000 }), d.getByRole('link', { name: 'Abrir no WhatsApp' }).click()]);
    await fica(() => zaps.length === 1, 'o recado: abre a conversa uma vez');
    const u = new URL(zaps[0] ?? 'https://wa.me/');
    ok(u.pathname === '/5511900000000' && u.searchParams.get('text') === CARNE.recado, 'o recado: a conversa certa, com o texto escrito');
    await aba.close();
    ok(!S.envios.length, 'o recado: nada vai ao servidor');
    await fim(t, 'o recado');
  }

  // O mesmo recado com os contratos ligados: o Regem manda, com "enviar", o número e o PIN. A data do caixa é a pessoa que muda, quando o fornecedor disser que sim.
  {
    const contratos = comOsContratos();
    const t = await abrir(W, { S: servidor({ contratos, desconhecidos: contratos.desconhecidos }) });
    const { page, bloco, S } = t;
    const g = await pelo(bloco, `Ver: ${CARNE.nome}`, CARNE.nome);
    const { previa, texto } = RECADO('compra');
    const d = await pelo(g, 'Escrever ao fornecedor', 'Pedir outra data de entrega');
    await mostra(d, [previa.mensagens[0].fornecedor.nome, previa.mensagens[0].onde, `Para mandar, digite ${previa.frase}`], 'o recado pelo Regem: para quem vai, e a frase');
    ok((await d.getByLabel('Pode mudar antes de mandar', { exact: true }).inputValue()) === texto, 'o recado pelo Regem: o texto do servidor');
    await medida(page, d, 'o recado pelo Regem', g, false);
    await d.getByLabel(/^Para mandar, digite/).fill(previa.frase);
    await d.getByLabel('Digite o seu PIN de aprovação', { exact: true }).fill(PIN);
    await botao(d, 'Mandar').click();
    ok(await avisou(page, 'Mandado. Quando o fornecedor disser que sim, mude a data no caixa.'), 'o recado pelo Regem: mandado, e diz o que fazer depois');
    ok((await sumiu(d)) && (await g.isVisible()), 'o recado pelo Regem: volta para a saída');
    ok(enviosDosContratos(contratos, MANDAR_RECADO).length === 1 && !S.envios.length, 'o recado pelo Regem: um envio só, e o caixa não muda nada sozinho');
    await fim(t, 'o recado pelo Regem');
  }

  // As retiradas: a do sócio de fora, a de quem está usando, e a que outra pessoa já disse.
  {
    const t = await abrir(W, { S: servidor({ recusas: { [RETIRADA]: ['retirada mudou'] } }) });
    const { page, bloco, S } = t;
    const dizer = async (r, quem, oQue, nome) => {
      const d = await pelo(bloco, nomeDaRetirada(r), 'O que é esta retirada?');
      ok(await botao(d, 'Anotar').isDisabled(), 'a retirada: só anota com quem é e o que é');
      await d.getByRole('radio', { name: quem }).check();
      if (nome) await d.getByLabel('Nome do sócio', { exact: true }).fill(nome);
      await d.getByRole('radio', { name: oQue }).check();
      await botao(d, 'Anotar').click();
      return d;
    };
    const recusada = await dizer(DO_RENATO, /^Outro sócio/, /^Adiantamento/, 'Renato');
    ok((await avisou(page, R['recusa · retirada mudou'].resposta.message)) && (await sumiu(recusada)), 'a retirada que outra pessoa já disse: a tela diz e lê de novo');
    await dizer(DO_RENATO, /^Outro sócio/, /^Adiantamento/, 'Renato');
    ok(await avisou(page, 'Anotada.'), 'a retirada do sócio de fora: o aviso');
    const [renato, paulo] = R['apoio · as duas anotadas'].socios.retiradas;
    await mostra(bloco, [renato.titulo, renato.texto, 'Anotada'], 'a retirada do sócio de fora: anotada');
    await dizer(DO_PAULO, 'Paulo', /^Salário de sócio/);
    await mostra(bloco, [paulo.titulo, paulo.texto, R['apoio · as duas anotadas'].socios.resumo], 'as duas ditas: o resumo do mês');
    const c = await pelo(bloco, `Corrigir: ${renato.titulo}, ${renato.quando}`, 'O que é esta retirada?');
    ok((await c.getByRole('radio', { name: /^Outro sócio/ }).isChecked()) && (await c.getByLabel('Nome do sócio', { exact: true }).inputValue()) === 'Renato', 'corrigir: abre com o que estava anotado');
    await esc(page, c, bloco, 'corrigir');
    ok(envios(S, RETIRADA).length === 3, 'as retiradas: um envio por vez');
    await fim(t, 'as retiradas');
  }

  // Sem o extrato que serve: a tela diz até quando ele vai, nunca "folga"; o saldo dito começa a conta.
  {
    for (const [nome, ateQuando] of [['caixa · sem extrato', 'Ainda não há extrato do banco.'], ['caixa · extrato velho', 'O último extrato é de sexta, 15/01.']]) {
      const t = await abrir(W, { S: servidor({ caixa: nome }) });
      await mostra(t.bloco, ['Sem o saldo de hoje', 'Falta o saldo de hoje', ateQuando], `${nome}: diz o que falta`);
      const escrito = await t.bloco.innerText();
      ok(!/folga|não fica negativo|semana a semana/i.test(escrito) && (await semanas(t.bloco).count()) === 0, `${nome}: nenhuma conta e nenhuma "folga"`);
      await fim(t, nome);
    }
    // Com o saldo dito e a venda faltando, a conta não começa, e o número digitado ainda se corrige.
    {
      const nome = 'caixa · saldo dito, sem a venda';
      const t = await abrir(W, { S: servidor({ caixa: nome }) });
      await mostra(t.bloco, ['R$ 12.345,00', R[nome].faltam[0].texto, 'Sem isso, a conta não começa.'], `${nome}: diz o que falta`);
      ok((await semanas(t.bloco).count()) === 0 && (await botao(t.bloco, 'Dizer o saldo').count()) === 0, `${nome}: nenhuma conta, e não pede o saldo outra vez`);
      await esc(t.page, await pelo(t.bloco, 'Dizer outro saldo', 'Dizer o saldo de hoje'), t.bloco, nome);
      await fim(t, nome);
    }
    const S = servidor({ caixa: 'caixa · extrato velho', falhas: { [SALDO]: 1 }, perdidas: { [SALDO]: 1 } });
    const t = await abrir(W, { S });
    const { page, bloco } = t;
    const d = await pelo(bloco, 'Dizer o saldo', 'Dizer o saldo de hoje');
    ok(await botao(d, 'Guardar').isDisabled(), 'o saldo: em branco não vai');
    await d.getByLabel('Quanto tem na conta da empresa agora', { exact: true }).fill('1234500');
    const guardar = botao(d, 'Guardar');
    await guardar.click();
    await mostra(d, ['Não consegui falar com o Regem. Confira a internet e tente de novo: não grava duas vezes.'], 'o saldo: a falha de dentro fica no diálogo');
    await guardar.click();
    await mostra(d, ['Sem conexão com o servidor.'], 'o saldo: a resposta que se perdeu');
    await guardar.click();
    ok(await avisou(page, 'Guardado. O caixa foi refeito.'), 'o saldo: guardado');
    const idas = envios(S, SALDO).map((e) => e.corpo);
    ok(idas.length === 3 && new Set(idas.map((c) => c.id)).size === 1 && idas.every((c) => c.centavos === 1234500), 'o saldo: as três tentativas com a mesma chave');
    const dito = R['caixa · saldo dito'];
    await mostra(bloco, ['R$ 12.345,00', dito.saldo.texto, dito.conta.faixa.titulo, dito.avisos[0]], 'o saldo dito: a conta começa, e continua dizendo até quando o extrato vai');
    // No vermelho, o valor vai com o sinal.
    const o = await pelo(bloco, 'Dizer outro saldo', 'Dizer o saldo de hoje');
    await o.getByLabel('Quanto tem na conta da empresa agora', { exact: true }).fill('50000');
    await o.getByRole('checkbox', { name: 'A conta está no vermelho' }).check();
    await botao(o, 'Guardar').click();
    await fica(() => envios(S, SALDO).at(-1)?.corpo.centavos === -50000, 'o saldo no vermelho: vai com o sinal');
    await chega(o, ['Ninguém gravou esta chamada.']);
    S.desconhecidos.length = 0; // este corpo, de propósito, não está entre os gravados
    await fim(t, 'o saldo');
  }

  // As propostas: o que falta, o em branco e o zero, as duas lado a lado, e tirar.
  {
    const t = await abrir(W, { caminho: '/financeiro?caixa=dinheiro' });
    const { page, bloco, S } = t;
    await mostra(bloco, ['Quanto custa o dinheiro', 'Nenhuma ainda. Ponha a que o banco mandou'], 'o link de um aviso abre no custo do dinheiro');
    ok(await focoEm(page, TITULO), 'o link de um aviso leva o foco ao título');
    await semBotaoDeBanco(bloco, 'o custo do dinheiro');
    let d = await pelo(bloco, 'Pôr uma proposta', 'Pôr uma proposta');
    await botao(d, 'Comparar').click();
    await mostra(d, ['Diga de quem é.', 'Diga quanto emprestam.', 'Diga o juro por mês. Sem juro, ponha 0.', 'De 1 a 120 vezes.'], 'a proposta em branco: o que falta em cada campo');
    await preencher(d, { ...DA_COOPERATIVA, 'Juro por mês, em %': 'um e meio' });
    await mostra(d, ['Escreva só o número, como 1,85.'], 'o juro por extenso: diz como escrever');
    ok(!S.envios.length, 'a proposta com erro não vai');
    await preencher(d, DA_COOPERATIVA);
    S.recusas[PROPOR] = ['propostas demais', 'chave usada'];
    await botao(d, 'Comparar').click();
    await mostra(d, [R['recusa · propostas demais'].resposta.message], 'propostas demais: diz no diálogo, com o que foi escrito');
    ok((await d.getByLabel('De quem é', { exact: true }).inputValue()) === 'Cooperativa Exemplo', 'propostas demais: o que foi escrito continua');
    await botao(d, 'Comparar').click();
    ok((await avisou(page, R['recusa · chave usada'].resposta.message)) && (await sumiu(d)), 'a chave usada: fecha, diz e lê de novo');
    await semAvisos(page);
    d = await pelo(bloco, 'Pôr uma proposta', 'Pôr uma proposta');
    await preencher(d, DA_COOPERATIVA);
    await botao(d, 'Comparar').click();
    ok(await avisou(page, 'Posta na comparação.'), 'a primeira proposta: posta');
    await mostra(bloco, [R['dinheiro · tirada e lembretes'].propostas.frase, 'Cooperativa Exemplo'], 'com uma só, a tela pede a outra');
    d = await pelo(bloco, 'Pôr outra proposta', 'Pôr uma proposta');
    await preencher(d, DO_BANCO);
    await botao(d, 'Comparar').click();
    const { frase } = R['dinheiro · com propostas'].propostas;
    await mostra(bloco, [frase, BANCO.falta, BANCO.etiqueta], 'as duas: pelo total pago, e o imposto em branco aparece como falta');
    const [, , , ultima] = envios(S, PROPOR);
    ok(ultima?.corpo.impostoCentavos === null && ultima?.corpo.seguroCentavos === 0, 'em branco vai como "não veio", e o zero como zero');
    const nomes = await bloco.getByRole('button', { name: /^Tirar: / }).evaluateAll((L) => L.map((b) => b.getAttribute('aria-label')));
    ok(igual(nomes, [`Tirar: ${BANCO.nome}`, `Tirar: ${COOPERATIVA.nome}`]), 'as duas na ordem do servidor, da mais barata à mais cara');
    const x = await pelo(bloco, `Tirar: ${BANCO.nome}`, 'Tirar esta proposta?');
    await mostra(x, [BANCO.nome, 'R$ 34.671,72', 'Com o banco, nada muda.'], 'tirar: diz qual e que o banco não fica sabendo');
    await botao(x, 'Tirar').click();
    ok((await avisou(page, 'Tirada da comparação.')) && envios(S, TIRAR).at(-1)?.p.includes(BANCO.id), 'tirar: a que estava aberta');
    await fica(async () => (await bloco.getByRole('button', { name: `Tirar: ${BANCO.nome}`, exact: true }).count()) === 0, 'tirar: ela sai da lista');

    // Quanto sai do bolso: a conta de cada valor e prazo já veio do servidor.
    const antes = S.pedidos.length;
    await bloco.getByLabel('Preciso de', { exact: true }).selectOption({ label: 'R$ 20 mil' });
    await bloco.getByLabel('Por', { exact: true }).selectOption({ label: '90 dias' });
    await mostra(bloco, ['R$ 789,45', 'R$ 6.581,46'], 'quanto sai do bolso: R$ 20 mil por 90 dias');
    ok(S.pedidos.length === antes, 'quanto sai do bolso: sem pedir outra vez');
    await fim(t, 'as propostas');
  }

  // O nome da empresa no Banco Central: a pessoa olha lá e diz aqui.
  {
    const t = await abrir(W, { caminho: '/financeiro?caixa=dinheiro' });
    const { page, bloco, S } = t;
    const feitos = R['dinheiro · tirada e lembretes'].noNome;
    for (const [i, [abre, titulo, feito, aviso]] of [
      ['Como olhar', 'Como olhar o Registrato', 'Já olhei', 'Anotado. Olhe de novo daqui a 3 meses.'],
      ['Como ligar', 'Como ligar o BC Protege+', 'Já liguei', 'Anotado.'],
    ].entries()) {
      await botao(await pelo(bloco, abre, titulo), feito).click();
      ok(await avisou(page, aviso), `${titulo}: o aviso`);
      await mostra(bloco, [feitos[i].texto], `${titulo}: a data de quando foi`);
      await semAvisos(page);
    }
    ok(igual(envios(S, LEMBRETE).map((e) => e.corpo), [{ qual: 'registrato' }, { qual: 'protege' }]), 'os dois lembretes: só o nome de cada um');
    await fim(t, 'no nome da empresa');
  }

  // Os ajustes: só o que mudou, com a versão que a pessoa viu.
  {
    const S = servidor({ falhas: { [SALVAR]: 1 }, recusas: { [SALVAR]: ['os ajustes mudaram'] } });
    const t = await abrir(W, { S, caminho: '/financeiro?caixa=ajustes' });
    const { page, bloco } = t;
    await mostra(bloco, ['Ajustes do caixa', 'O caixa', 'O dinheiro', 'Só você, no banco'], 'os ajustes: abrem pelo link');
    ok(await focoEm(page, 'caixa-ajustes-titulo'), 'os ajustes: o foco no título');
    const minimo = bloco.getByLabel('O mínimo na conta', { exact: true }).last();
    await minimo.fill('10000000001');
    await mostra(bloco, ['Até R$ 1.000.000,00.', 'corrija o campo marcado'], 'o mínimo acima do limite: diz embaixo do campo');
    ok(await botao(bloco, 'Salvar alterações').isDisabled(), 'o mínimo acima do limite: não salva');
    await minimo.fill('500000');
    await bloco.getByLabel('Quantos dias olhar', { exact: true }).selectOption('30');
    await bloco.getByRole('switch', { name: 'Contar as compras de costume' }).click();
    await mostra(bloco, ['3 alterações ainda não salvas'], 'os ajustes: conta o que falta salvar');
    const salvar = botao(bloco, 'Salvar alterações');
    await salvar.click();
    await mostra(bloco, ['Não foi possível salvar: não consegui falar com o Regem.'], 'os ajustes: a falha de dentro');
    await salvar.click();
    await mostra(bloco, [`Não foi possível salvar: ${R['recusa · os ajustes mudaram'].resposta.message}`, '3 alterações ainda não salvas'], 'os ajustes que outra pessoa mudou: diz, e o que esta mudou continua');
    await fica(() => S.pedidos.filter((x) => x === AJUSTES).length === 2, 'os ajustes que outra pessoa mudou: lê de novo');
    await salvar.click();
    ok(await avisou(page, 'Ajustes salvos.'), 'os ajustes: salvos');
    await fica(async () => (await salvar.count()) === 0, 'os ajustes: a barra sai');
    await botao(bloco, 'Voltar ao caixa').click();
    ok(await focoEm(page, TITULO), 'de volta ao caixa: o foco no título');
    await fica(async () => (await semanas(bloco).count()) === em30Dias(), 'com 30 dias: só as semanas até lá');
    ok((await bloco.getByLabel('Mostrar', { exact: true }).count()) === 0, 'com 30 dias: não há outro prazo para escolher');
    // Mexeu e desistiu.
    await botao(bloco, 'Ajustes do caixa').click();
    await bloco.getByLabel('Avisar antes do aperto', { exact: true }).selectOption('15');
    await botao(bloco, 'Voltar ao caixa').click();
    await botao(alerta(page, 'Sair sem salvar?'), 'Continuar editando').click();
    ok((await bloco.getByLabel('Avisar antes do aperto', { exact: true }).inputValue()) === '15', 'continuar editando: o que mudou continua');
    await botao(bloco, 'Voltar ao caixa').click();
    await botao(alerta(page, 'Sair sem salvar?'), 'Sair sem salvar').click();
    await mostra(bloco, ['Semana a semana'], 'sair sem salvar: volta ao caixa');
    ok(envios(S, SALVAR).length === 3, 'sair sem salvar: nada é gravado');
    await fim(t, 'os ajustes');
  }

  // A falha de dentro, quadro por quadro: cada um diz o que não leu, e um não derruba o outro.
  {
    let t = await abrir(W, { S: servidor({ falhas: { [LER]: 1 } }) });
    await mostra(t.bloco, [NAO_LEU], 'a primeira leitura que falha: a tela diz');
    ok((await t.main.getByText('Resultado do mês').count()) + (await t.main.getByText('A pagar (aberto)').count()) > 0, 'a primeira leitura que falha: o resto da página continua');
    await botao(t.bloco, 'Tentar de novo').click();
    await mostra(t.bloco, [C.conta.faixa.titulo], 'a primeira leitura: "Tentar de novo" traz o caixa');
    t.S.falhas[LER] = 1;
    await eSe(t.bloco).selectOption('cartao');
    await mostra(t.bloco, [`${NAO_LEU} ${JA_TINHA}`, C.conta.faixa.titulo], 'o "E se…" que falha: a conta de antes continua, com o aviso');
    ok((await eSe(t.bloco).inputValue()) === '', 'o "E se…" que falha: o seletor volta ao que está na tela');
    await botao(t.bloco, 'Tentar de novo').click();
    await fica(async () => (await t.bloco.getByText(JA_TINHA).count()) === 0, 'o "E se…" que falha: "Tentar de novo" tira o aviso');
    await fim(t, 'a leitura que falha');

    t = await abrir(W, { S: servidor({ falhas: { [APOIO]: 1, [DINHEIRO]: 1, [AJUSTES]: 1 } }) });
    const { bloco } = t;
    await mostra(bloco, [C.conta.faixa.titulo, 'Não consegui ler as retiradas e a reserva agora.'], 'as retiradas que falham não tiram o caixa');
    await botao(bloco, 'Tentar de novo').click();
    await mostra(bloco, ['Retiradas dos sócios', DO_RENATO.texto], 'as retiradas: "Tentar de novo"');
    await parte(bloco, 'Quanto custa o dinheiro').click();
    await mostra(bloco, ['Não consegui ler o custo do dinheiro agora. Nada mudou.'], 'o custo do dinheiro que falha');
    await botao(bloco, 'Tentar de novo').click();
    await mostra(bloco, ['Quanto sai do bolso'], 'o custo do dinheiro: "Tentar de novo"');
    await botao(bloco, 'Ajustes do caixa').click();
    await mostra(bloco, ['Não consegui ler os ajustes agora.'], 'os ajustes que falham');
    await botao(bloco, 'Tentar de novo').click();
    await mostra(bloco, ['O mínimo na conta'], 'os ajustes: "Tentar de novo"');
    await fim(t, 'cada quadro que falha');
  }

  // Quem não é o presidente, e o caixa desligado: a página de sempre.
  {
    let t = await abrir(W, { token: GERENTE, S: servidor({ gerente: true }) });
    await mostra(t.bloco, ['O caixa é só do presidente', 'sem o saldo do banco'], 'o gerente, com o caixa ligado: diz de quem é');
    ok(!/R\$/.test(await t.bloco.innerText()) && (await t.main.getByText('Fluxo de caixa projetado').count()) === 0, 'o gerente: nenhum valor do caixa');
    await fim(t, 'o gerente');
    for (const [quem, token] of [['o presidente', PRESIDENTE], ['o gerente', GERENTE]]) {
      t = await abrir(W, { token, S: servidor({ ligada: false }), espera: 'Fluxo de caixa projetado' });
      await mostra(t.main, ['próximos 30 dias', 'Saldo de caixa', 'Conta de luz'], `desligado, ${quem}: o fluxo de 30 dias de sempre`);
      ok((await t.bloco.count()) === 0 && igual(t.S.pedidos, [LER]), `desligado, ${quem}: nada do caixa, com uma pergunta só`);
      await fim(t, `desligado, ${quem}`);
    }
    // Desligaram com a página aberta: a próxima leitura traz a tela de sempre.
    t = await abrir(W);
    await mostra(t.bloco, [C.conta.faixa.titulo], 'ligado');
    t.S.ligada = false;
    await eSe(t.bloco).selectOption('compra-1');
    await mostra(t.main, ['Fluxo de caixa projetado'], 'desligado com a página aberta: volta o fluxo de 30 dias');
    ok((await t.bloco.count()) === 0, 'desligado com a página aberta: o caixa sai');
    await fim(t, 'desligado com a página aberta');
  }
}

/** As semanas que começam nos próximos 30 dias (até 28/02). */
const em30Dias = () => R['caixa · em 30 dias'].conta.semanas.filter((s) => s.id <= '2027-02-28').length;
