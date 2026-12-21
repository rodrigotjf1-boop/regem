// Roteiro de tela do VALE-TRANSPORTE DO MÊS de quem é CLT (mig 600) — Pessoas › Contratação › Vale-transporte. A API
// simulada devolve os corpos no formato do servidor (`backend/src/modules/conta-do-dia/vale-do-mes.service.ts`); os dados são
// de exemplo (a "Burger da Praça · Centro"), nenhum dado real.
//  • Em cada uma das 16 larguras: o título do mês, o seletor nativo, os totais, cada linha (a conta do crédito e do desconto,
//    a origem do valor do dia, "Falta o valor do dia") e a nota com as fontes; o diálogo "Valor do dia do vale-transporte"
//    ABERTO; cada um medido (V45): nenhuma barra para o lado, nada fora da janela, nenhum texto vazando ou esmagado (o
//    `Range`, ERR-1822), e o Esc fechando só o diálogo (ERR-275).
//  • Os corpos EXATOS: `{"valorDiaCentavos":800}` ao gravar e `{"valorDiaCentavos":null}` no "Usar o da ficha"; o mês pedido
//    pelo "Mês anterior" e pelo seletor.
//  • Os blocos: o valor fora da faixa que não sai; o 409 que relê (a admissão encerrada); a leitura que falha (com "Tentar de
//    novo" e sem virar "ninguém"); o vazio; o módulo desligado; o gerente sem "Admissões".
// Nenhuma resposta 401/429 (V47); nenhum erro de página.
import { responder, tokenFalso, umaLinha } from './comum.mjs';
import { chega, medir } from './contratacao-admissoes.mjs';
import { esmagadosPeloTexto } from './contratacao-trabalhador.mjs';

const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', perm: { admissoes: { ver: true, editar: true }, candidatos: { ver: true, editar: true } } });
const GERENTE_SEM = tokenFalso({ cat: 'gerente', perfil: 'gerente', perm: { candidatos: { ver: true } } });
const A_JOANA = 'a2222222-2222-4222-8222-222222222222';
const A_BRUNO = 'a3333333-3333-4333-8333-333333333333';
const NOTA =
  'O crédito vai no cartão de transporte antes do mês e só para o caminho de casa ao trabalho (Lei 7.418/1985, art. 1º), nunca em dinheiro (Decreto 10.854/2021, art. 110). As faltas do mês anterior saem do crédito: o vale daqueles dias ficou no cartão. O desconto vai na folha do mês, que a contabilidade fecha: até 6% do salário básico, sem os adicionais, e nunca mais que o vale (arts. 114, 116 e 117); quem começou no mês desconta pelo salário dos dias dele (CLT, art. 64).';
const MESES = { '2027-01': 'janeiro de 2027', '2027-02': 'fevereiro de 2027', '2027-03': 'março de 2027' };
const vizinho = (mes, n) => {
  const [a, m] = mes.split('-').map(Number);
  const d = new Date(Date.UTC(a, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

function joana(S) {
  const daLoja = S.valorJoana;
  const valor = daLoja ?? 1100;
  const credito = 14 * valor;
  const desconto = Math.min(11400, credito);
  return {
    admissaoId: A_JOANA, nome: 'Joana Ribeiro', sexo: 'F', loja: null, vinculo: 'CLT 12x36', diasEscalados: 15, faltasAntes: 1, diasACreditar: 14,
    valorDiaCentavos: valor, creditoCentavos: credito, baseCentavos: 190000, percentual: 6, descontoCentavos: desconto, lojaCentavos: credito - desconto,
    valorDiaOrigem: daLoja === null ? 'ficha' : 'loja', valorDiaDaLojaCentavos: daLoja, salarioMesCentavos: 190000, diasDeContrato: 30,
    contaDoCredito: `15 dias na Escala de fevereiro, menos 1 falta de janeiro: 14 dias × R$ ${(valor / 100).toFixed(2).replace('.', ',')} = R$ ${(credito / 100).toFixed(2).replace('.', ',')}`,
    contaDoDesconto: '6% de R$ 1.900,00 (o salário)', origem: daLoja === null ? 'pelo que a pessoa disse na ficha' : 'informado pela loja', faltaOValor: false,
  };
}
function bruno(S) {
  const v = S.valorBruno;
  const credito = v === null ? null : 7 * v;
  return {
    admissaoId: A_BRUNO, nome: 'Bruno Teixeira', sexo: 'M', loja: null, vinculo: 'CLT 5x2', diasEscalados: 7, faltasAntes: 0, diasACreditar: 7,
    valorDiaCentavos: v, creditoCentavos: credito, baseCentavos: 86666, percentual: 6, descontoCentavos: credito === null ? null : Math.min(5199, credito),
    lojaCentavos: credito === null ? null : credito - Math.min(5199, credito), valorDiaOrigem: v === null ? null : 'loja', valorDiaDaLojaCentavos: v, salarioMesCentavos: 200000,
    diasDeContrato: 13,
    contaDoCredito: v === null ? '7 dias na Escala de fevereiro; falta o valor do dia' : `7 dias na Escala de fevereiro: 7 dias × R$ ${(v / 100).toFixed(2).replace('.', ',')} = R$ ${(credito / 100).toFixed(2).replace('.', ',')}`,
    contaDoDesconto: v === null ? 'sai com o crédito' : '6% de R$ 866,66 (13 dias do salário de R$ 2.000,00), até o crédito de R$ 56,00',
    origem: v === null ? 'sem o valor do dia' : 'informado pela loja', faltaOValor: v === null,
  };
}
function listaDeExemplo(mes, S) {
  const linhas = S.vazia ? [] : [bruno(S), joana(S)];
  const comConta = linhas.filter((l) => l.creditoCentavos !== null);
  const soma = (k) => comConta.reduce((s, l) => s + l[k], 0);
  return {
    mes, titulo: `Vale-transporte de ${MESES[mes] ?? mes}`, anterior: vizinho(mes, -1), seguinte: vizinho(mes, 1), linhas,
    totais: { pessoas: linhas.length, creditoCentavos: soma('creditoCentavos'), descontoCentavos: soma('descontoCentavos'), lojaCentavos: soma('lojaCentavos'), semValor: linhas.length - comConta.length },
    cortada: false, nota: NOTA,
  };
}

export default async function roteiroContratacaoVale({ nav, base, ok, foto, larguras }) {
  async function abrir(w, { token = PRESIDENTE, modulos = { contratacao: true }, espera = '#vale-mes-titulo', inicio = {} } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), token);
    const page = await ctx.newPage();
    const erros = [];
    const S = { pedidos: [], recusas: 0, modulos, valorJoana: null, valorBruno: null, vazia: false, falha: false, recusa: null, corpos: [], ...inicio };
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    page.on('response', (r) => {
      if ([401, 429].includes(r.status())) S.recusas++;
    });
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      const p = u.pathname.replace(/^.*\/api\/v1/, '');
      const metodo = req.method();
      S.pedidos.push(`${metodo} ${p}${u.search}`);
      if (p === '/modulos/meus') return responder(route, S.modulos);
      if (p === '/contas-do-dia/vale-do-mes' && metodo === 'GET') {
        if (S.falha) return responder(route, { message: 'Falha de exemplo' }, 500);
        return responder(route, listaDeExemplo(u.searchParams.get('mes') || '2027-02', S));
      }
      const m = p.match(/^\/contas-do-dia\/vale-do-mes\/([0-9a-f-]+)$/);
      if (m && metodo === 'POST') {
        S.corpos.push({ id: m[1], corpo: req.postData() });
        if (S.recusa) return responder(route, S.recusa, 409);
        const { valorDiaCentavos } = JSON.parse(req.postData() || '{}');
        if (m[1] === A_BRUNO) S.valorBruno = valorDiaCentavos;
        if (m[1] === A_JOANA) S.valorJoana = valorDiaCentavos;
        return responder(route, { valorDiaCentavos, repetido: false });
      }
      return responder(route, metodo === 'GET' ? [] : {});
    });
    await page.goto(base + '/contratacao?parte=vale');
    await page.waitForSelector(espera, { timeout: 20000 });
    return { ctx, page, erros, S };
  }

  const dlg = (page) => page.getByRole('dialog', { name: 'Valor do dia do vale-transporte', exact: true });
  const pedidosDe = (S) => S.pedidos.filter((x) => x.includes('/vale-do-mes'));
  async function medirAberto(page, w, rotulo, raiz) {
    const m = await medir(page);
    ok(m.length === 0, `${w}: ${rotulo} — nenhuma barra lateral, nada fora da janela, nenhum texto vazando ${m.slice(0, 3).join(' | ')}`);
    const e = await esmagadosPeloTexto(page, raiz);
    ok(e.length === 0, `${w}: ${rotulo} — nenhum texto esmagado ${e.slice(0, 3).join(' | ')}`);
  }

  // ══ 1. A lista, os totais e o diálogo aberto, nas 16 larguras ═══════════════════════════════════════════════════════
  for (const w of larguras) {
    const { ctx, page, erros, S } = await abrir(w);
    const main = page.locator('main');
    let r = await chega(main, [
      'Admissões', 'Convocações', 'Contas do dia', 'Vale-transporte', 'Ajustes', 'Vale-transporte de fevereiro de 2027', '2 pessoas com o vale',
      'Crédito nos cartões', 'R$ 154,00', 'Desconto nas folhas', 'R$ 114,00', 'A loja paga', 'R$ 40,00', 'Sem o valor do dia', 'fora das somas até a loja informar',
      'Joana Ribeiro', 'CLT 12x36', '15 dias na Escala de fevereiro, menos 1 falta de janeiro: 14 dias × R$ 11,00 = R$ 154,00', '6% de R$ 1.900,00 (o salário)',
      'Valor do dia: R$ 11,00, pelo que a pessoa disse na ficha.', 'Bruno Teixeira', 'CLT 5x2', 'Falta o valor do dia', '7 dias na Escala de fevereiro; falta o valor do dia',
      'Sem o valor do dia: informe o que a passagem custa, ida e volta.', 'Informar o valor do dia', 'Decreto 10.854/2021, art. 110',
    ], 8000);
    ok(r.ok, `${w}: o mês, os totais, cada linha e a nota (falta: ${r.faltam.join(' | ')}) ${r.ok ? '' : umaLinha(r.t)}`);
    ok(pedidosDe(S)[0] === 'GET /contas-do-dia/vale-do-mes', `${w}: a primeira leitura vai sem o mês — o servidor escolhe o que vem (${pedidosDe(S).join(' | ')})`);
    ok((await page.locator('#vale-mes-escolha').getAttribute('type')) === 'month' && (await page.locator('#vale-mes-escolha').inputValue()) === '2027-02', `${w}: o seletor nativo do mês mostra o mês lido`);
    await medirAberto(page, w, 'a lista do vale do mês', 'main');
    if (w === larguras[0] || w === 1280) await main.screenshot({ path: foto(`vale-do-mes-${w}.png`) });

    // o valor do dia do Bruno: aberto, medido; fora da faixa não sai; o valor vai em centavos e a lista relê
    await page.getByRole('button', { name: 'Informar o valor do dia de Bruno Teixeira', exact: true }).click();
    const d = dlg(page);
    await d.waitFor({ state: 'visible', timeout: 6000 }).catch(() => null);
    r = await chega(d, ['Bruno Teixeira · CLT 5x2', 'Quanto custa o dia (ida e volta)', 'O valor da loja vence o que a pessoa disse na', 'Voltar', 'Gravar o valor'], 6000);
    ok(r.ok && (await d.getByRole('button', { name: 'Usar o da ficha' }).count()) === 0, `${w}: o diálogo aberto, sem "Usar o da ficha" (falta: ${r.faltam.join(' | ')})`);
    ok(await d.getByRole('button', { name: 'Gravar o valor', exact: true }).isDisabled(), `${w}: "Gravar o valor" espera o valor`);
    await medirAberto(page, w, 'o diálogo do valor do dia', '[role="dialog"]');
    if (w === larguras[0] || w === 1280) await d.screenshot({ path: foto(`vale-do-mes-dialogo-${w}.png`) });
    await page.keyboard.press('Escape');
    await d.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);
    ok(!(await d.isVisible()) && (await page.locator('#vale-mes-titulo').isVisible()), `${w}: o Esc fecha só o diálogo`);
    await page.getByRole('button', { name: 'Informar o valor do dia de Bruno Teixeira', exact: true }).click();
    await d.locator('#vale-do-mes-valor').fill('800');
    ok((await d.locator('#vale-do-mes-valor').inputValue()) === '8,00', `${w}: o campo de moeda mostra R$ 8,00`);
    await d.getByRole('button', { name: 'Gravar o valor', exact: true }).click();
    r = await chega(main, ['7 dias na Escala de fevereiro: 7 dias × R$ 8,00 = R$ 56,00', 'Valor do dia: R$ 8,00, informado pela loja.', 'Mudar o valor do dia'], 8000);
    ok(r.ok && S.corpos[0]?.id === A_BRUNO && S.corpos[0]?.corpo === '{"valorDiaCentavos":800}', `${w}: o valor vai em centavos e a lista relê (${JSON.stringify(S.corpos)}) ${r.ok ? '' : umaLinha(r.t)}`);
    ok(!(await d.isVisible()), `${w}: o diálogo fecha ao gravar`);
    await medirAberto(page, w, 'a lista depois de gravar', 'main');

    // "Mês anterior" pede o mês de antes
    await page.getByRole('button', { name: 'Mês anterior', exact: true }).click();
    r = await chega(main, ['Vale-transporte de janeiro de 2027'], 6000);
    ok(r.ok && pedidosDe(S).includes('GET /contas-do-dia/vale-do-mes?mes=2027-01'), `${w}: "Mês anterior" pede janeiro (${pedidosDe(S).join(' | ')})`);
    ok(S.recusas === 0 && erros.length === 0, `${w}: sem 401/429 e sem erro de página (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 2. Os blocos ════════════════════════════════════════════════════════════════════════════════════════════════════
  {
    // "Usar o da ficha" manda null; o seletor do mês pede o escolhido
    const { ctx, page, erros, S } = await abrir(375, { inicio: { valorJoana: 1200 } });
    const main = page.locator('main');
    let r = await chega(main, ['Valor do dia: R$ 12,00, informado pela loja.'], 8000);
    ok(r.ok, `"Usar o da ficha": a Joana com o valor da loja (${umaLinha(r.t)})`);
    await page.getByRole('button', { name: 'Mudar o valor do dia de Joana Ribeiro', exact: true }).click();
    const d = dlg(page);
    ok((await d.locator('#vale-do-mes-valor').inputValue()) === '12,00', '"Usar o da ficha": o campo nasce com o valor da loja');
    await d.getByRole('button', { name: 'Usar o da ficha', exact: true }).click();
    r = await chega(main, ['Valor do dia: R$ 11,00, pelo que a pessoa disse na ficha.'], 8000);
    ok(r.ok && S.corpos[0]?.corpo === '{"valorDiaCentavos":null}', `"Usar o da ficha" manda null (${JSON.stringify(S.corpos)})`);
    await page.locator('#vale-mes-escolha').fill('2027-03');
    r = await chega(main, ['Vale-transporte de março de 2027'], 6000);
    ok(r.ok && pedidosDe(S).includes('GET /contas-do-dia/vale-do-mes?mes=2027-03'), `o seletor nativo pede o mês escolhido (${pedidosDe(S).join(' | ')})`);
    ok(erros.length === 0, `"Usar o da ficha": sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    // o valor fora da faixa não sai; o 409 avisa e relê
    const { ctx, page, erros, S } = await abrir(1280, { inicio: { recusa: { message: 'Esta admissão está encerrada.', code: 'VALE_ADMISSAO_ENCERRADA' } } });
    await page.getByRole('button', { name: 'Informar o valor do dia de Bruno Teixeira', exact: true }).click();
    const d = dlg(page);
    await d.locator('#vale-do-mes-valor').fill('25000');
    ok((await d.getByRole('button', { name: 'Gravar o valor', exact: true }).isDisabled()) && S.corpos.length === 0, 'o valor acima de R$ 200,00 não sai');
    await d.locator('#vale-do-mes-valor').fill('');
    await d.locator('#vale-do-mes-valor').fill('900');
    const antes = pedidosDe(S).filter((x) => x.startsWith('GET')).length;
    await d.getByRole('button', { name: 'Gravar o valor', exact: true }).click();
    const r = await chega(page.locator('body'), ['Esta admissão está encerrada.'], 6000);
    // A tela mostra o aviso ANTES de fechar e de reler (a releitura sai no efeito seguinte): espera os dois, com prazo,
    // nunca o retrato do instante do aviso — era a falha intermitente da primeira volta.
    await d.waitFor({ state: 'hidden', timeout: 6000 }).catch(() => {});
    const aberto = await d.isVisible();
    const lidas = () => pedidosDe(S).filter((x) => x.startsWith('GET')).length;
    for (let fim = Date.now() + 6000; lidas() <= antes && Date.now() < fim; ) await page.waitForTimeout(50);
    const depois = lidas();
    ok(
      r.ok && !aberto && depois > antes,
      `o 409 avisa, fecha e relê (aviso ${r.ok}, diálogo aberto ${aberto}, leituras ${antes} → ${depois}, corpos ${JSON.stringify(S.corpos)}, fim da página: ${umaLinha(r.t.slice(-200))})`,
    );
    ok(erros.length === 0, `409: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    // a leitura que falha: o aviso com "Tentar de novo", nunca "ninguém"; depois, a lista
    const { ctx, page, erros, S } = await abrir(375, { inicio: { falha: true }, espera: 'main' });
    const main = page.locator('main');
    let r = await chega(main, ['Não deu para ler o vale-transporte do mês.', 'Tentar de novo'], 8000);
    ok(r.ok && !r.t.includes('Ninguém com o vale-transporte'), `a falha avisa e não vira vazio (${umaLinha(r.t)})`);
    await medirAberto(page, 375, 'o erro da leitura', 'main');
    S.falha = false;
    await page.getByRole('button', { name: 'Tentar de novo', exact: true }).click();
    r = await chega(main, ['Vale-transporte de fevereiro de 2027', 'Joana Ribeiro'], 8000);
    ok(r.ok && !r.t.includes('Não deu para ler'), `"Tentar de novo" lê de novo (${umaLinha(r.t)})`);
    ok(erros.length === 0, `falha: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const { ctx, page, erros } = await abrir(375, { inicio: { vazia: true } });
    const r = await chega(page.locator('main'), ['Ninguém com o vale-transporte neste mês', 'com a admissão pronta pelo Regem e o vale pedido na admissão', 'Decreto 10.854/2021'], 8000);
    ok(r.ok && !r.t.includes('Crédito nos cartões'), `o vazio diz quem aparece, sem totais (${umaLinha(r.t)})`);
    await medirAberto(page, 375, 'o vazio', 'main');
    ok(erros.length === 0, `vazio: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const { ctx, page, erros, S } = await abrir(375, { modulos: { contratacao: false }, espera: 'main' });
    const r = await chega(page.locator('main'), ['O vale-transporte pelo Regem está desligado nesta empresa.'], 8000);
    ok(r.ok && pedidosDe(S).length === 0, `módulo desligado: a parte diz que está desligada e não pede a lista (${umaLinha(r.t)})`);
    ok(erros.length === 0, `módulo desligado: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const { ctx, page, erros, S } = await abrir(1280, { token: GERENTE_SEM, espera: 'main' });
    const r = await chega(page.locator('main'), ['Esta área é só do presidente e do gerente'], 8000);
    ok(r.ok && pedidosDe(S).length === 0, `gerente sem "Admissões": o cartão, sem pedir o vale (${umaLinha(r.t)})`);
    ok(erros.length === 0, `gerente sem "Admissões": sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
}
