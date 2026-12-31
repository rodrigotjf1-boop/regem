// Roteiro de tela do CASO "DEVOLVER R$ X NO PIX" na Central de Atendimento (mig 557 — protótipo
// `mockups/regem-estorno-parcial-pix.html`, "Atendimento · o caso quando a devolução não sai", aprovado pelo dono em 05/12/2026).
// A API simulada. Confere, em cada largura:
//  • o bloco da devolução no caso aberto: o valor, o pedido, o que saiu, o banco, o pagamento comprido, a resposta do banco, a
//    situação "Não saiu" e a frase de que o "Já devolvi à mão" só aparece depois da conferência;
//  • "Conferir no <banco>" manda só `{ acao: 'conferir' }`, mostra a frase do servidor e só então o "Já devolvi à mão";
//  • o diálogo "Tentar de novo pelo Regem" ABERTO e o "Já devolvi à mão" ABERTO — com a caixa "Devolvi por outro meio" e o campo
//    da senha — medidos com eles na frente (V45: sem barra para o lado, nada esmagado; Esc fecha só o diálogo — ERR-275);
//  • as recusas DENTRO do diálogo (o banco ainda não mostra; a senha errada) e o corpo de cada envio;
//  • depois de marcar: "Feita", a frase de avisar o cliente e nenhum botão de agir.
// Em duas larguras: "Tentar de novo" confirmado, o caso sem a nova tentativa, a devolução que mudou por outro caminho (409 que
// fecha e relê), a leitura que falha com "Tentar de novo", o presidente sem senha e o caso comum que nem lê a devolução.
import { abrirCaso, abrirDetalhes, pedidoDoCaso, historicoDoCaso, responder, tokenFalso, umaLinha } from './comum.mjs';

const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Ana' });
const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Rui' });
const agora = Date.now();
const em = (min) => new Date(agora + min * 60_000).toISOString();

const caso = (o) => ({
  tipo: 'atendimento',
  canal: 'whatsapp',
  telefone: '5521999990000',
  mensagem: null,
  prioridade: 'urgente',
  status: 'aberto',
  pedidoId: null,
  pedidoNumero: null,
  responsavelId: null,
  responsavelNome: null,
  pegoEm: null,
  aguardandoDesde: null,
  prazoEm: null,
  situacao: 'fila',
  detalhe: null,
  triagem: { nivel: 2, nome: 'Muito urgente', base: 2, ia: null, sinais: [], subiuPelaEspera: 0, alvoEm: em(4), manual: null, porque: '', historico: [] },
  ...o,
});
const CASO_DEV = caso({
  id: 'c-dev',
  cliente: 'Carla Menezes de Albuquerque',
  pedidoId: 'p-123',
  pedidoNumero: '123',
  criadoEm: em(-6),
  posicao: 1,
  mensagem:
    'Devolver R$ 32,00 no Pix do pedido 123: a devolução do item tirado não saiu pelo sistema (o Mercado Pago recusou três vezes). Confira no banco e devolva.',
});
const CASO_COMUM = caso({
  id: 'c-comum',
  tipo: 'humano',
  cliente: 'Rui T.',
  criadoEm: em(-12),
  posicao: 2,
  mensagem: 'Quer saber se a loja aceita vale-refeição.',
  triagem: { nivel: 4, nome: 'Pouco urgente', base: 4, ia: null, sinais: [], subiuPelaEspera: 0, alvoEm: null, manual: null, porque: '', historico: [] },
});
const FILA = {
  casos: [CASO_DEV, CASO_COMUM],
  contagens: { abertos: 2, comPrazo: 0, naFila: 2, comigo: 0, aguardando: 0, resolvidosHoje: 0 },
  eu: 'u1',
  triagem: { alvos: { 2: 5, 3: 15, 4: 30, 5: 'dia' }, subir: true, teto: 2 },
  equipe: null,
};

// A devolução como o servidor a mostra (`DevolucaoDoCaso`): o pagamento comprido testa a quebra no estreito.
const DEVOLUCAO = {
  id: 'd-1',
  pedidoId: 'p-123',
  numero: '123',
  descricao: '1× Batata frita média (R$ 22,00) e 1× Refrigerante lata 350 ml (R$ 10,00)',
  valor: 32,
  provedor: 'mercadopago',
  nomeDoBanco: 'Mercado Pago',
  pagamento: '01JFZ8K3M9Q2W7XR4T6Y1B5N0C-PAGAMENTO-PIX-123',
  situacao: 'falhou',
  erro: 'refund_rejected: insufficient_funds (saldo insuficiente na conta do recebedor)',
  bancoLe: true,
  semTentarDeNovo: null,
};
const BANCO_NAO_MOSTRA = { lido: true, devolvidoNoPagamento: 0, esperado: 32, jaSaiu: false, motivo: null };

const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1)
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
    }
    for (const el of document.querySelectorAll('main p, main dd, main dt, main h4, main button, [role="dialog"] p, [role="dialog"] dd, [role="dialog"] dt, [role="dialog"] h4, [role="dialog"] label, [role="dialog"] button, [role="alertdialog"] p, [role="alertdialog"] button')) {
      const r = el.getBoundingClientRect();
      const lh = parseFloat(getComputedStyle(el).lineHeight) || 20;
      if (r.width > 0 && r.width < 60 && r.height > lh * 3.2 && (el.textContent || '').trim().length > 12)
        achados.push(`esmagado ${el.tagName.toLowerCase()} ${Math.round(r.width)}px: ${(el.textContent || '').trim().slice(0, 24)}`);
      // Nada passa da janela (o pagamento comprido, a resposta do banco).
      if (r.width > 0 && r.right > window.innerWidth + 1) achados.push(`fora da janela ${el.tagName.toLowerCase()}: ${(el.textContent || '').trim().slice(0, 24)}`);
    }
    return achados;
  });
const limpo = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
// Conta os dois papéis: o "Tentar de novo" é `alertdialog` — contar só `dialog` deixaria o "Esc fecha" passar com ele aberto.
const dialogos = (page) => page.locator('[role="dialog"], [role="alertdialog"]').count();
const TITULO = /^Devolver R\$\s32,00 no Pix · pedido 123$/;

export default async function roteiroDevolucaoPixCaso({ nav, base, ok, foto: arquivoFoto, larguras }) {
  /**
   * Abre a Central com o caso da devolução. `o.devolucao` muda a devolução lida; `o.lerFalha` faz a 1ª leitura falhar;
   * `o.mudouPorFora` faz o "Já devolvi" voltar 409 DEVOLUCAO_NAO_FALHOU e a leitura seguinte trazer "feito".
   */
  async function abrir(w, h, o = {}) {
    const envios = [];
    const leituras = [];
    const estado = { ...DEVOLUCAO, ...(o.devolucao ?? {}) };
    let mudouPorFora = false;
    const ctx = await nav.newContext({ viewport: { width: w, height: h }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), o.token ?? GERENTE);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      const p = u.pathname.replace(/^.*\/api\/v1/, '');
      if (/^\/atendimento\/[^/]+\/historico$/.test(p)) return responder(route, historicoDoCaso());
      if (p === '/atendimento/fila') return responder(route, FILA);
      const m = /^\/atendimento\/([^/]+)\/devolucao-pix$/.exec(p);
      if (m && req.method() === 'GET') {
        leituras.push(m[1]);
        if (m[1] !== 'c-dev') return responder(route, { devolucao: null });
        if (o.lerFalha && leituras.length === 1) return responder(route, { statusCode: 500, message: 'Erro interno.' }, 500);
        if (mudouPorFora) return responder(route, { devolucao: { ...estado, situacao: 'feito', erro: null } });
        return responder(route, { devolucao: estado });
      }
      if (m && req.method() === 'POST') {
        const corpo = JSON.parse(req.postData() || '{}');
        envios.push(corpo);
        if (corpo.acao === 'conferir')
          return responder(route, { ok: true, feito: 'O Mercado Pago ainda não mostra a devolução de R$ 32,00.', banco: BANCO_NAO_MOSTRA, devolucao: estado });
        if (corpo.acao === 'tentar_de_novo') {
          estado.situacao = 'processando';
          estado.erro = null;
          return responder(route, {
            ok: true,
            feito: 'O Regem pediu de novo ao Mercado Pago: o desfecho aparece aqui (a conferência é a cada 30 minutos enquanto o banco processa).',
            devolucao: estado,
          });
        }
        // ja_devolvi
        if (o.mudouPorFora) {
          mudouPorFora = true;
          return responder(route, { statusCode: 409, code: 'DEVOLUCAO_NAO_FALHOU', message: 'Esta devolução já está feita.' }, 409);
        }
        if (!corpo.outroMeio)
          return responder(
            route,
            {
              statusCode: 409,
              code: 'BANCO_SEM_A_DEVOLUCAO',
              message:
                'O Mercado Pago ainda não mostra a devolução de R$ 32,00 neste pagamento. Se você devolveu por outro meio (um Pix da conta da loja, por exemplo), marque "Devolvi por outro meio" e confirme com a senha de um gerente.',
              banco: BANCO_NAO_MOSTRA,
            },
            409,
          );
        if (o.token !== PRESIDENTE && corpo.senha !== 'senha-do-gerente') return responder(route, { statusCode: 403, message: 'Senha de gestor inválida.' }, 403);
        estado.situacao = 'feito';
        estado.erro = null;
        return responder(route, { ok: true, feito: 'Marcada como devolvida por outro meio. Avise o cliente pela conversa e resolva o caso.', banco: BANCO_NAO_MOSTRA, devolucao: estado });
      }
      if (p === '/atendimento/conversas-agora') return responder(route, { conversas: [], roboResponde: false });
      if (p === '/atendimento/c-dev/pedido')
        return responder(route, pedidoDoCaso({ id: 'p-123', numero: '123', situacao: 'entregue', cliente: 'Carla M.', pagamento: { forma: 'Pix', situacao: 'pago', aReceber: 0, trocoPara: null } }));
      return responder(route, {});
    });
    await page.goto(base + '/atendimento');
    await page.waitForSelector('[data-nivel="2"]', { timeout: 30000 });
    // `semAbrir`: a Central como ela abre (no largo, o primeiro da fila já vem aberto).
    if (!o.semAbrir) await abrirCaso(page, 'c-dev');
    // A de dentro: a região do caso e o que pede decisão também são seções, com o bloco dentro delas.
    const bloco = page.locator('section', { has: page.locator('h4', { hasText: TITULO }) }).last();
    return { ctx, page, erros, envios, leituras, bloco };
  }

  for (const w of larguras) {
    const { ctx, page, erros, envios, bloco } = await abrir(w, 900);
    await bloco.waitFor({ timeout: 15000 });
    let t = limpo(await bloco.innerText());
    ok(
      t.includes('Não saiu') &&
        t.includes('O que saiu do pedido') &&
        t.includes('Batata frita média') &&
        t.includes('Banco do Pix') &&
        t.includes('01JFZ8K3M9Q2W7XR4T6Y1B5N0C-PAGAMENTO-PIX-123') &&
        t.includes('Resposta do Mercado Pago: refund_rejected'),
      `${w}px · o bloco com o valor, o pedido, o que saiu, o banco, o pagamento e a resposta do banco`,
    );
    ok(
      t.includes('confira no Mercado Pago se a devolução já saiu') && (await bloco.getByRole('button', { name: 'Já devolvi à mão' }).count()) === 0,
      `${w}px · antes da conferência, a frase e nenhum "Já devolvi à mão"`,
    );
    let achados = await medir(page);
    ok(achados.length === 0, `${w}px · o bloco: sem barra para o lado, nada esmagado nem fora da janela${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);
    const antes = await dialogos(page);

    // "Tentar de novo pelo Regem" ABERTO — medido; Esc fecha só o diálogo e não manda nada.
    await bloco.getByRole('button', { name: 'Tentar de novo pelo Regem' }).click();
    await page.waitForSelector('text=nunca devolve duas vezes', { timeout: 10000 });
    achados = await medir(page);
    ok(achados.length === 0, `${w}px · "Tentar de novo" aberto: sem barra para o lado nem texto esmagado${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);
    // O "Tentar de novo" é um alerta (role="alertdialog"), não um diálogo comum: a foto pega ELE, não o caso.
    const dlgTentar = page.getByRole('alertdialog', { name: 'Tentar de novo pelo Regem' });
    ok((await dlgTentar.count()) === 1, `${w}px · "Tentar de novo" abre como alerta, com o título`);
    if (w === 390 || w === 1440) await dlgTentar.screenshot({ path: arquivoFoto(`devolucao-pix-tentar-${w}.png`) });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    ok((await dialogos(page)) === antes && (await bloco.count()) === 1 && envios.length === 0, `${w}px · Esc fecha só o diálogo e nada vai ao servidor`);

    // A conferência: o corpo, a frase do servidor e o "Já devolvi à mão" que aparece só agora.
    await bloco.getByRole('button', { name: 'Conferir no Mercado Pago' }).click();
    await bloco.getByRole('button', { name: 'Já devolvi à mão' }).waitFor({ timeout: 10000 });
    t = limpo(await bloco.innerText());
    ok(
      envios.length === 1 && JSON.stringify(envios[0]) === JSON.stringify({ acao: 'conferir' }) && t.includes('O Mercado Pago ainda não mostra a devolução de R$ 32,00.'),
      `${w}px · "Conferir" manda só a ação e mostra a frase do servidor (${umaLinha(JSON.stringify(envios[0] ?? {}))})`,
    );
    achados = await medir(page);
    ok(achados.length === 0, `${w}px · depois da conferência: sem barra para o lado${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);

    // "Já devolvi à mão" ABERTO: sem "outro meio", a recusa do banco fica DENTRO do diálogo.
    await bloco.getByRole('button', { name: 'Já devolvi à mão' }).click();
    await page.waitForSelector('text=O Regem confere no Mercado Pago de novo', { timeout: 10000 });
    const dlg = page.getByRole('dialog', { name: 'Já devolvi à mão' });
    achados = await medir(page);
    ok(achados.length === 0, `${w}px · "Já devolvi à mão" aberto: sem barra para o lado nem texto esmagado${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);
    await dlg.getByRole('button', { name: 'Marcar como devolvida' }).click();
    await dlg.getByRole('alert').waitFor({ timeout: 10000 });
    ok(
      envios.length === 2 && JSON.stringify(envios[1]) === JSON.stringify({ acao: 'ja_devolvi' }) && limpo(await dlg.getByRole('alert').innerText()).includes('ainda não mostra a devolução'),
      `${w}px · sem "outro meio", a recusa do banco aparece no diálogo (${umaLinha(JSON.stringify(envios[1] ?? {}))})`,
    );

    // "Devolvi por outro meio": a senha do gerente (sem o navegador guardar — V54); sem ela, o botão não libera.
    await dlg.getByLabel(/Devolvi por outro meio/).check();
    const senha = dlg.getByLabel('Senha de um gerente (ou do presidente)');
    ok((await senha.count()) === 1 && (await senha.getAttribute('type')) !== 'password', `${w}px · o campo da senha aparece, sem ser "password" (V54)`);
    ok(await dlg.getByRole('button', { name: 'Marcar como devolvida' }).isDisabled(), `${w}px · sem a senha, "Marcar como devolvida" não libera`);
    achados = await medir(page);
    ok(achados.length === 0, `${w}px · com a senha e a recusa no diálogo: sem barra para o lado${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);
    if (w === 390 || w === 1440) await dlg.screenshot({ path: arquivoFoto(`devolucao-pix-ja-devolvi-${w}.png`) });
    await senha.fill('senha-errada');
    await dlg.getByRole('button', { name: 'Marcar como devolvida' }).click();
    await page.waitForFunction(() => /Senha de gestor inválida/.test(document.querySelector('[role="dialog"]:last-of-type')?.textContent ?? '') || /Senha de gestor inválida/.test(document.body.innerText), null, { timeout: 10000 });
    ok(
      envios.length === 3 && envios[2].acao === 'ja_devolvi' && envios[2].outroMeio === true && envios[2].senha === 'senha-errada' && (await dlg.count()) === 1,
      `${w}px · a senha errada: o diálogo fica e mostra a recusa`,
    );
    await senha.fill('senha-do-gerente');
    await dlg.getByRole('button', { name: 'Marcar como devolvida' }).click();
    await bloco.locator('text=A devolução está feita').waitFor({ timeout: 10000 });
    // O bloco muda com a resposta; o diálogo sai no desenho seguinte. Contar no mesmo instante pegava o diálogo saindo.
    const fechou = await dlg.waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false);
    t = limpo(await bloco.innerText());
    ok(
      JSON.stringify(envios[3] ?? {}) === JSON.stringify({ acao: 'ja_devolvi', outroMeio: true, senha: 'senha-do-gerente' }),
      `${w}px · com a senha certa, o corpo leva a senha (${umaLinha(JSON.stringify(envios[3] ?? {}))})`,
    );
    const abertos = await dialogos(page);
    ok(fechou && abertos === antes, `${w}px · com a senha certa, o diálogo fecha (${abertos} aberto(s), eram ${antes})`);
    ok(
      t.includes('Feita') &&
        t.includes('Avise o cliente pela conversa e resolva o caso') &&
        (await bloco.getByRole('button', { name: 'Tentar de novo pelo Regem' }).count()) === 0 &&
        (await bloco.getByRole('button', { name: 'Já devolvi à mão' }).count()) === 0,
      `${w}px · feita: o selo, a frase e nenhum botão de agir`,
    );
    if (w === 390 || w === 1440) await bloco.screenshot({ path: arquivoFoto(`devolucao-pix-feita-${w}.png`) });
    ok(erros.length === 0, `${w}px · nenhum erro de script${erros.length ? ` (${umaLinha(erros.join(' | '))})` : ''}`);
    await ctx.close();
  }

  for (const w of [390, 1366]) {
    // "Tentar de novo" confirmado: o corpo e a situação "No banco" (sem os botões de agir).
    {
      const { ctx, page, envios, bloco } = await abrir(w, 900);
      await bloco.waitFor({ timeout: 15000 });
      const antes = await dialogos(page);
      await bloco.getByRole('button', { name: 'Tentar de novo pelo Regem' }).click();
      await page.getByRole('alertdialog', { name: 'Tentar de novo pelo Regem' }).getByRole('button', { name: /^Pedir R\$\s32,00 de novo$/ }).click();
      await bloco.locator('text=o banco está processando').waitFor({ timeout: 10000 });
      const t = limpo(await bloco.innerText());
      ok(
        JSON.stringify(envios) === JSON.stringify([{ acao: 'tentar_de_novo' }]) &&
          t.includes('No banco') &&
          (await bloco.getByRole('button', { name: 'Tentar de novo pelo Regem' }).count()) === 0 &&
          (await dialogos(page)) === antes,
        `${w}px · "Tentar de novo" confirmado: o corpo, "No banco" e o diálogo fechado (${umaLinha(JSON.stringify(envios))})`,
      );
      await ctx.close();
    }
    // Sem a nova tentativa (o prazo do Pix passou): o botão desligado e o motivo escrito.
    {
      const motivo = 'O Pix só aceita devolução até 90 dias depois do pagamento.';
      const { ctx, bloco } = await abrir(w, 900, { devolucao: { semTentarDeNovo: motivo } });
      await bloco.waitFor({ timeout: 15000 });
      ok(
        (await bloco.getByRole('button', { name: 'Tentar de novo pelo Regem' }).isDisabled()) && limpo(await bloco.innerText()).includes(motivo),
        `${w}px · sem a nova tentativa: o botão desligado e o motivo escrito`,
      );
      await ctx.close();
    }
    // A devolução mudou por outro caminho com o diálogo aberto: 409 DEVOLUCAO_NAO_FALHOU fecha o diálogo e relê ("Feita").
    {
      const { ctx, page, leituras, bloco } = await abrir(w, 900, { mudouPorFora: true });
      await bloco.waitFor({ timeout: 15000 });
      const antes = await dialogos(page);
      await bloco.getByRole('button', { name: 'Conferir no Mercado Pago' }).click();
      await bloco.getByRole('button', { name: 'Já devolvi à mão' }).click();
      await page.getByRole('dialog', { name: 'Já devolvi à mão' }).getByRole('button', { name: 'Marcar como devolvida' }).click();
      await bloco.locator('text=A devolução está feita').waitFor({ timeout: 10000 });
      ok(
        (await dialogos(page)) === antes && leituras.filter((x) => x === 'c-dev').length >= 2,
        `${w}px · 409 "a devolução mudou": o diálogo fecha e a tela relê (${leituras.length} leituras)`,
      );
      await ctx.close();
    }
    // A leitura que falha: o erro com "Tentar de novo", que lê outra vez.
    {
      const { ctx, leituras, bloco: _b, page } = await abrir(w, 900, { lerFalha: true });
      const carregando = page.locator('section', { has: page.locator('h4', { hasText: /^Devolução no Pix$/ }) }).last();
      await carregando.getByRole('button', { name: 'Tentar de novo' }).waitFor({ timeout: 15000 });
      ok((await carregando.getByRole('alert').count()) === 1, `${w}px · a leitura que falha mostra o erro, nunca um bloco vazio`);
      await carregando.getByRole('button', { name: 'Tentar de novo' }).click();
      await _b.waitFor({ timeout: 10000 });
      ok(leituras.filter((x) => x === 'c-dev').length === 2, `${w}px · "Tentar de novo" lê outra vez e mostra a devolução`);
      await ctx.close();
    }
    // O presidente libera "outro meio" sem senha: a frase, nenhum campo e o corpo sem `senha`.
    {
      const { ctx, page, envios, bloco } = await abrir(w, 900, { token: PRESIDENTE });
      await bloco.waitFor({ timeout: 15000 });
      await bloco.getByRole('button', { name: 'Conferir no Mercado Pago' }).click();
      await bloco.getByRole('button', { name: 'Já devolvi à mão' }).click();
      const dlg = page.getByRole('dialog', { name: 'Já devolvi à mão' });
      await dlg.getByLabel(/Devolvi por outro meio/).check();
      ok(
        limpo(await dlg.innerText()).includes('Como presidente, você libera sem senha') && (await dlg.getByLabel('Senha de um gerente (ou do presidente)').count()) === 0,
        `${w}px · o presidente: a frase e nenhum campo de senha`,
      );
      await dlg.getByRole('button', { name: 'Marcar como devolvida' }).click();
      await bloco.locator('text=A devolução está feita').waitFor({ timeout: 10000 });
      ok(
        JSON.stringify(envios[envios.length - 1] ?? {}) === JSON.stringify({ acao: 'ja_devolvi', outroMeio: true }),
        `${w}px · o presidente manda sem senha (${umaLinha(JSON.stringify(envios[envios.length - 1] ?? {}))})`,
      );
      await ctx.close();
    }
    // O caso comum (não é de devolução): nem lê a devolução, nem mostra o bloco.
    {
      const { ctx, page, leituras } = await abrir(w, 900, { semAbrir: true });
      await abrirCaso(page, 'c-comum');
      await (await abrirDetalhes(page)).getByText('Quer saber se a loja aceita vale-refeição.').first().waitFor({ timeout: 10000 });
      await page.waitForTimeout(300);
      ok(!leituras.includes('c-comum') && (await page.locator('h4', { hasText: /^Devolver R\$/ }).count()) === 0, `${w}px · o caso comum não lê a devolução nem mostra o bloco`);
      await ctx.close();
    }
  }
}
