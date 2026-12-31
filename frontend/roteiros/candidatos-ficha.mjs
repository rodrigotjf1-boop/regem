// Roteiro de tela de Pessoas › Candidatos — a FICHA DA PRÉ-ENTREVISTA e a DECISÃO (frente 1 da contratação, protótipo
// `mockups/regem-contratacao-intermitente.html`, aba "Pré-entrevista"). A API simulada; os dados são de exemplo.
//  • Em cada largura: a lista com a ficha completa, a da pré-entrevista em andamento (sem o nome: o contato mascarado e
//    "parou na Nª pergunta") e as pendências em chip; "Abrir ficha" abre a gaveta com as respostas, o transporte só como
//    informação, as pendências, o resumo da IA desligado, a conversa e a decisão — sem idade, sexo, endereço nem distância
//    (CI-14); "Não seguir" abre o diálogo por cima da gaveta e o Esc fecha só o diálogo (ERR-275); nenhuma barra lateral e
//    nada fora da janela, com a gaveta e com o diálogo abertos; nenhum texto esmagado; a foto da gaveta (V45, ERR-432).
//  • Gravar: o intermitente com o PIN manda `{ decisao, pin }` e a gaveta relida mostra a decisão e o retorno; o PIN errado
//    mostra a recusa do servidor no campo; "Não seguir" manda o motivo da lista e, fora da janela de 24 h, o link do WhatsApp.
//  • A trava dos 18 anos (CI-17): só "Não seguir · motivo: impedimento legal", e no diálogo os outros motivos desligados.
//  • A conversa: "Abrir a conversa" lê as mensagens; a leitura que falha diz que não leu, nunca "vazia" (V37).
import { responder, tokenFalso } from './comum.mjs';
import { esmagados } from './candidatos-conducao.mjs';

const TOKEN = tokenFalso({ cat: 'presidente', perfil: 'presidente', perm: { candidatos: { ver: true, editar: true } } });
const AJUSTES = { pagina: { funcoes: [{ codigo: 'atendimento', nome: 'Atendimento (salão)' }, { codigo: 'chapeiro', nome: 'Chapeiro' }] } };
const agoraMenos = (min) => new Date(Date.now() - min * 60000).toISOString();

// O formato de `CandidatoNaLista` (`lib/api-candidatos.ts`).
export const linha = (id, nome, situacao, extra = {}) => ({
  id, protocolo: `48${id.slice(-1)}215`, situacao, nome, telefone: nome ? '21999990000' : null, contato: null,
  funcoes: ['atendimento'], setores: [], tipoVaga: 'tanto', escala: null, dias: ['sex', 'sab', 'dom'], turno: 'noite', meios: ['publico'], conducoes: 2,
  valorIda: 4.7, valorVolta: 4.7, experiencia: 'sim', estuda: null, turnoEstudo: null, trabalhando: null, comeca: null, origem: 'pre_entrevista', origemNome: null,
  entrevistaEm: null, recebidoEm: agoraMenos(80), unidadeId: 'u1', loja: 'Burger da Praça', comunicacao: false, noBanco: true, preConcluidaEm: agoraMenos(68),
  preIniciadaEm: agoraMenos(80), pessoaPedida: false, decisao: null, vagaId: null, funcaoNome: 'Atendimento (salão)', vagaClt: null, parouNa: null,
  preCompleta: true, pendencias: [], experiencias: 0, temCarteira: false, jaLiderou: false, ...extra,
});
const PENDENCIA = { codigo: 'sem_volta_noite', curto: 'Sem ônibus na volta', rotulo: 'Sem ônibus na volta depois das 3h', fazer: 'Combine a volta antes de convocar.' };
const LISTA = [
  linha('f1', 'Fernanda Exemplo', 'novo', { pendencias: [PENDENCIA] }),
  linha('p2', null, 'pre_entrevista', { contato: '(21) 9****-0000', preConcluidaEm: null, preCompleta: false, parouNa: 3, noBanco: false }),
  linha('j3', 'Joana Exemplo', 'novo', { pendencias: [{ codigo: 'menor_noite', curto: 'Menor de 18 · noite', rotulo: 'Menor de 18 numa vaga da noite', fazer: null }] }),
];

// O formato de `FichaDoCandidato` (`lib/api-candidatos.ts`).
export const ficha = (id, nome, extra = {}) => ({
  id, protocolo: '481215', situacao: 'novo', colaboradorId: null, nome, contato: null, telefone: '21999990000', email: null, unidadeId: 'u1',
  loja: 'Burger da Praça', funcaoNome: 'Atendimento (salão)', vagaClt: null, horarioDoIntermitente: { inicio: '19:00', fim: '03:00' }, maiorDe18: true,
  turno: 'noite', tempoAteLoja: '30_60', voltaNoite: 'nao_tem', gastoDia: 9.4, ctpsDigital: 'tem', contaBanco: true, adaptacao: null,
  preRespostas: { volta_turno: 'noite' }, preConcluidaEm: agoraMenos(68), preIniciadaEm: agoraMenos(80), parouNa: null, bairro: 'Penha',
  pendencias: [PENDENCIA], resumo: { ligado: false, texto: null, em: null },
  banco: { aceitoEm: agoraMenos(68), versao: 'v1', canceladoEm: null }, pessoa: { pedidaEm: null, motivo: null, respondidaEm: null, aberta: false },
  decisaoVale: false, decisoes: [],
  vagasAbertas: [{ id: 'v52', funcao: 'Atendimento (salão)', escala: '5x2', dias: ['ter', 'qua', 'qui', 'sex', 'sab'], primeiroDia: null, entrada: '19:00', saida: '03:00', travada: false }],
  travaDoIntermitente: false, meios: ['publico'], conducoes: 2, uberMotivo: null, uberObs: null, valorIda: 4.7, valorVolta: 4.7, funcoes: ['atendimento'],
  setores: [], tipoVaga: 'tanto', escala: null, dias: ['sex', 'sab', 'dom'], obsHorarios: null, experiencia: 'sim', liderou: null, estuda: null,
  grauEstudo: null, escola: null, turnoEstudo: null, cursosSituacao: null, trabalhando: null, comeca: null, respostas: {}, origem: 'pre_entrevista',
  origemNome: null, entrevistaEm: null, comunicacao: { aceitaEm: null, canceladaEm: null }, recebidoEm: agoraMenos(80), expurgoEm: '2027-12-18',
  experiencias: [], cursos: [],
  historico: [{ tipo: 'criado', de: null, para: 'pre_entrevista', texto: 'Começou a pré-entrevista no WhatsApp', autorNome: null, criadoEm: agoraMenos(80) }],
  ...extra,
});
const decidida = (decisao, motivo, retorno, link = null) => ({
  situacao: decisao === 'nao_seguir' ? 'banco' : 'aprovado',
  decisaoVale: true,
  decisoes: [{ id: 'd1', decisao, motivo, vagaId: null, vagaFuncao: null, decididoPorNome: 'Rafael Exemplo', decididoEm: agoraMenos(0), retorno, retornoEm: agoraMenos(0), explicacaoPedidaEm: null, expurgoEm: '2028-12-18', link }],
});
const CONVERSA = {
  lida: true,
  guardaDias: 90,
  mensagens: [
    { id: 'm1', deLoja: false, texto: 'Oi, vi que tem vaga no salão', midia: null, em: Date.now() - 80 * 60000 },
    { id: 'm2', deLoja: true, texto: 'Olá! Eu sou o assistente virtual da Burger da Praça. Posso fazer umas perguntas rápidas?', midia: null, em: Date.now() - 79 * 60000 },
  ],
};

// O texto sem o `uppercase` do CSS (o `innerText` devolve os títulos das seções em caixa alta).
const texto = async (loc) => ((await loc.textContent().catch(() => '')) ?? '');

const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      if (!el.getClientRects().length) continue;
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1) {
        if (el.classList.contains('faixa-abas') && window.innerWidth < 640 && el.offsetHeight === el.clientHeight + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0)) continue;
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
      }
    }
    for (const el of document.querySelectorAll('main button, main td, [role="dialog"] *')) {
      if (el.closest('.faixa-abas') && window.innerWidth < 640) continue;
      if (!el.getClientRects().length) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 1 && r.right > window.innerWidth + 1) achados.push(`passa ${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 20)}" ${Math.round(r.right)}>${window.innerWidth}`);
      // V45 (ERR-1748): a palavra comprida que vaza da própria caixa, com a caixa cabendo
      if (
        /^(SPAN|P|B|STRONG|DD|DT|TD|LABEL|H2|H3|A|LI|LEGEND)$/.test(el.tagName) &&
        el.children.length === 0 &&
        el.scrollWidth > el.clientWidth + 1 &&
        getComputedStyle(el).overflowX === 'visible' &&
        getComputedStyle(el).display !== 'inline' &&
        el.clientWidth > 0 &&
        (el.textContent ?? '').trim()
      )
        achados.push(`vaza "${(el.textContent ?? '').trim().slice(0, 20)}" ${el.scrollWidth}>${el.clientWidth}`);
    }
    return achados;
  });

export default async function roteiroCandidatosFicha({ nav, base, ok, foto, larguras }) {
  async function abrir(w, { fichaDe = () => ficha('f1', 'Fernanda Exemplo'), decidir = null, conversa = () => CONVERSA } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), TOKEN);
    const page = await ctx.newPage();
    const erros = [];
    const S = { corpos: [], gravada: null };
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const p = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '');
      const metodo = route.request().method();
      if (p === '/vagas/candidatos') return responder(route, LISTA);
      if (p === '/vagas/candidatos/conducao') return responder(route, { pessoas: [], porMes: 0, porDia: 0, somadas: 0, foraDaSoma: 0 });
      if (p === '/vagas/pagina') return responder(route, AJUSTES);
      const m = p.match(/^\/vagas\/candidatos\/([^/]+)(\/[a-z-]+)?$/);
      if (m && m[2] === '/decisao' && metodo === 'POST') {
        const corpo = JSON.parse(route.request().postData() || '{}');
        S.corpos.push(corpo);
        const r = decidir ? decidir(corpo) : { status: 200, gravada: decidida(corpo.decisao, corpo.motivo ?? null, 'enviado') };
        if (r.status !== 200) return responder(route, r.corpo, r.status);
        S.gravada = r.gravada;
        return responder(route, { ok: true, repetida: false, decisao: { id: 'd1', decisao: corpo.decisao, motivo: corpo.motivo ?? null, vagaId: corpo.vagaId ?? null, situacao: r.gravada.situacao, decididoPorNome: 'Rafael Exemplo', retorno: r.gravada.decisoes[0].retorno } });
      }
      if (m && m[2] === '/conversa') return responder(route, conversa());
      if (m && !m[2] && metodo === 'GET') return responder(route, { ...fichaDe(m[1]), ...(S.gravada ?? {}) });
      return responder(route, metodo === 'GET' ? [] : {});
    });
    await page.goto(base + '/candidatos');
    await page.waitForSelector('#candidatos-titulo', { timeout: 20000 });
    await page.waitForTimeout(300);
    return { ctx, page, erros, S };
  }
  const gaveta = (page) => page.locator('[role="dialog"]').filter({ hasText: 'Respostas da pré-entrevista' }).first();
  async function abrirFicha(page, nome = 'Fernanda Exemplo') {
    await page.click(`button[aria-label="Abrir ficha: ${nome}"]`);
    await page.waitForSelector('[role="dialog"] >> text=Respostas da pré-entrevista', { timeout: 8000 }).catch(() => null);
    await page.waitForTimeout(200);
  }

  for (const w of larguras) {
    const { ctx, page, erros } = await abrir(w);
    const lista = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
    ok(
      lista.includes('Fernanda Exemplo') && lista.includes('Sem ônibus na volta') && lista.includes('Contato (21) 9****-0000') && lista.includes('parou na 3ª pergunta') && lista.includes('Menor de 18 · noite'),
      `${w}: a lista com a ficha completa, a pré-entrevista em andamento sem o nome e as pendências (${lista.slice(0, 200)})`,
    );
    ok(!/Distância|distância até a loja|\bkm\b|anos de idade/i.test(lista), `${w}: a lista sem distância nem idade (CI-14)`);
    let m = await medir(page);
    ok(m.length === 0, `${w}: lista — nenhuma barra lateral e nada fora da janela ${m.slice(0, 3).join(' | ')}`);

    await abrirFicha(page);
    const g = gaveta(page);
    ok(await g.isVisible(), `${w}: "Abrir ficha" abre a gaveta`);
    const t = (await texto(g)).replace(/\s+/g, ' ');
    ok(
      t.includes('Respostas da pré-entrevista') && t.includes('Transporte · só informação') && t.includes('Pendências') && t.includes('Sem ônibus na volta depois das 3h') &&
        t.includes('Resumo IA') && t.includes('A conversa') && t.includes('Decisão') && t.includes('Quis, por 12 meses') && t.includes('Penha'),
      `${w}: a gaveta com as respostas, o transporte, as pendências, o resumo, a conversa e a decisão (${t.slice(0, 200)})`,
    );
    ok(!/Distância|Medir de novo|Idade|Sexo|CEP|Endereço/.test(t), `${w}: a gaveta sem idade, sexo, endereço nem distância (CI-14)`);
    m = await medir(page);
    ok(m.length === 0, `${w}: com a gaveta aberta, nenhuma barra lateral e nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    let e = await esmagados(page, '[role="dialog"]');
    ok(e.length === 0, `${w}: nenhum texto esmagado na gaveta ${e.slice(0, 3).join(' | ')}`);

    // a escolha do intermitente abre o PIN; a gaveta segue sem barra
    await g.locator('[role="group"][aria-label="Decisão"] button:has-text("Intermitente")').click();
    await page.waitForSelector('#decisao-pin', { timeout: 3000 }).catch(() => null);
    ok(await page.locator('#decisao-pin').isVisible(), `${w}: "Intermitente" mostra o "Seu PIN"`);
    ok((await page.locator('#decisao-pin').getAttribute('type')) !== 'password', `${w}: o PIN não é campo de senha do navegador (V54)`);
    m = await medir(page);
    ok(m.length === 0, `${w}: com o PIN à mostra, nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    if ([320, 375, 768, 1920].includes(w)) {
      const secoes = g.locator('section');
      const n = await secoes.count();
      for (let i = 0; i < n; i++) {
        await secoes.nth(i).scrollIntoViewIfNeeded();
        await secoes.nth(i).screenshot({ path: foto(`gaveta-${w}-${i + 1}.png`) });
      }
    }

    // "Não seguir": o diálogo por cima da gaveta; o Esc fecha só ele (ERR-275)
    await g.locator('[role="group"][aria-label="Decisão"] button:has-text("Não seguir")').click();
    const dlg = page.locator('[role="dialog"], [role="alertdialog"]').filter({ hasText: 'Não seguir com Fernanda Exemplo?' }).last();
    await dlg.waitFor({ state: 'visible', timeout: 3000 }).catch(() => null);
    const td = (await texto(dlg)).replace(/\s+/g, ' ');
    ok(td.includes('Horário não combina') && td.includes('Vaga preenchida') && td.includes('Impedimento legal') && td.includes('Encerrar com o motivo'), `${w}: o diálogo com os três motivos (${td.slice(0, 160)})`);
    m = await medir(page);
    ok(m.length === 0, `${w}: com o diálogo aberto, nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    e = await esmagados(page, '[role="dialog"], [role="alertdialog"]');
    ok(e.length === 0, `${w}: nenhum texto esmagado no diálogo ${e.slice(0, 3).join(' | ')}`);
    if ([320, 375, 768, 1920].includes(w)) await page.screenshot({ path: foto(`nao-seguir-${w}.png`) });
    await page.keyboard.press('Escape');
    await dlg.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => null);
    ok(!(await dlg.isVisible()) && (await g.isVisible()), `${w}: o Esc fecha o diálogo e a gaveta fica`);
    ok(erros.length === 0, `${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── gravar o intermitente com o PIN: o corpo vai como a porta pede e a gaveta relida mostra a decisão e o retorno ──
  {
    const { ctx, page, erros, S } = await abrir(375);
    await abrirFicha(page);
    const g = gaveta(page);
    await g.locator('[role="group"][aria-label="Decisão"] button:has-text("Intermitente")').click();
    await page.fill('#decisao-pin', '12a34');
    ok((await page.inputValue('#decisao-pin')) === '1234', 'gravar: o PIN só aceita dígitos');
    await g.locator('button:has-text("Gravar a decisão")').click();
    await page.waitForSelector('[role="dialog"] >> text=Seguir no intermitente', { timeout: 6000 }).catch(() => null);
    const t = (await texto(g)).replace(/\s+/g, ' ');
    ok(JSON.stringify(S.corpos) === JSON.stringify([{ decisao: 'intermitente', pin: '1234' }]), `gravar: o corpo é { decisao, pin } (${JSON.stringify(S.corpos)})`);
    ok(t.includes('Seguir no intermitente') && t.includes('com o nome de Rafael Exemplo e o PIN') && t.includes('Resposta mandada no WhatsApp'), `gravar: a gaveta mostra a decisão e o retorno (${t.slice(-240)})`);
    ok(erros.length === 0, `gravar: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── o PIN errado: a recusa do servidor aparece no campo; nada se grava ──
  {
    const { ctx, page, erros } = await abrir(375, { decidir: () => ({ status: 403, corpo: { message: 'PIN errado. Restam 4 tentativas.', code: 'PIN_INVALIDO' } }) });
    await abrirFicha(page);
    const g = gaveta(page);
    await g.locator('[role="group"][aria-label="Decisão"] button:has-text("Intermitente")').click();
    await page.fill('#decisao-pin', '9999');
    await g.locator('button:has-text("Gravar a decisão")').click();
    await page.waitForSelector('[role="dialog"] >> text=PIN errado. Restam 4 tentativas.', { timeout: 6000 }).catch(() => null);
    ok(await g.locator('[role="alert"]:has-text("PIN errado. Restam 4 tentativas.")').isVisible(), 'PIN errado: a recusa aparece no campo');
    ok((await page.inputValue('#decisao-pin')) === '', 'PIN errado: o campo se limpa');
    ok(erros.length === 0, `PIN errado: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── "Não seguir" com o motivo: fora da janela de 24 h, o link para mandar pelo WhatsApp ──
  {
    const link = 'https://wa.me/5521999990000?text=Ol%C3%A1';
    const { ctx, page, erros, S } = await abrir(375, { decidir: (c) => ({ status: 200, gravada: decidida(c.decisao, c.motivo, 'fora_da_janela', link) }) });
    await abrirFicha(page);
    const g = gaveta(page);
    await g.locator('[role="group"][aria-label="Decisão"] button:has-text("Não seguir")').click();
    const dlg = page.locator('[role="dialog"], [role="alertdialog"]').filter({ hasText: 'Não seguir com Fernanda Exemplo?' }).last();
    await dlg.waitFor({ state: 'visible', timeout: 3000 });
    ok(await dlg.locator('button:has-text("Encerrar com o motivo")').isDisabled(), 'não seguir: sem motivo e sem PIN, "Encerrar" trava');
    await dlg.locator('label:has-text("Horário não combina") input').check();
    await dlg.locator('input[inputmode="numeric"]').fill('1234');
    await dlg.locator('button:has-text("Encerrar com o motivo")').click();
    await page.waitForSelector('[role="dialog"] >> text=Candidatura encerrada', { timeout: 6000 }).catch(() => null);
    const t = (await texto(g)).replace(/\s+/g, ' ');
    ok(JSON.stringify(S.corpos) === JSON.stringify([{ decisao: 'nao_seguir', motivo: 'horario', pin: '1234' }]), `não seguir: o corpo leva o motivo da lista (${JSON.stringify(S.corpos)})`);
    ok(t.includes('Candidatura encerrada: horário não combina') && t.includes('Não saiu: já passou de 24 horas') && t.includes('A pessoa segue no banco de talentos'), `não seguir: a decisão, o retorno e o banco (${t.slice(-260)})`);
    ok((await g.locator('a:has-text("Mandar a resposta pelo WhatsApp")').getAttribute('href')) === link, 'não seguir: o link leva o texto pronto');
    ok(!(await g.locator('button:has-text("Contratar")').isEnabled().catch(() => false)), 'não seguir: "Contratar" trava com a candidatura encerrada');
    ok(erros.length === 0, `não seguir: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── a trava dos 18 anos (CI-17): só "Não seguir · motivo: impedimento legal" ──
  {
    const { ctx, page, erros } = await abrir(375, { fichaDe: (id) => ficha(id, 'Joana Exemplo', { maiorDe18: false, travaDoIntermitente: true, pendencias: [{ codigo: 'menor_noite', curto: 'Menor de 18 · noite', rotulo: 'Menor de 18 numa vaga da noite', fazer: null }], vagasAbertas: [] }) });
    await abrirFicha(page, 'Joana Exemplo');
    const g = gaveta(page);
    const t = (await texto(g)).replace(/\s+/g, ' ');
    ok(t.includes('Travado: esta vaga pede 18 anos ou mais') && t.includes('Menor de 18') && (await g.locator('[role="group"][aria-label="Decisão"]').count()) === 0, `trava: só o encerramento (${t.slice(0, 200)})`);
    await g.locator('button:has-text("Não seguir · motivo: impedimento legal")').click();
    const dlg = page.locator('[role="dialog"], [role="alertdialog"]').filter({ hasText: 'Não seguir com Joana Exemplo?' }).last();
    await dlg.waitFor({ state: 'visible', timeout: 3000 });
    ok(
      (await dlg.locator('label:has-text("Impedimento legal") input').isChecked()) &&
        (await dlg.locator('label:has-text("Horário não combina") input').isDisabled()) &&
        (await dlg.locator('label:has-text("Vaga preenchida") input').isDisabled()),
      'trava: no diálogo, só o impedimento legal',
    );
    const m = await medir(page);
    ok(m.length === 0, `trava: nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    ok(erros.length === 0, `trava: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── a conversa: "Abrir a conversa" lê as mensagens; a leitura que falha não vira "vazia" ──
  {
    const { ctx, page, erros } = await abrir(375);
    await abrirFicha(page);
    const g = gaveta(page);
    await g.locator('button:has-text("Abrir a conversa")').click();
    await page.waitForSelector('[role="dialog"] >> text=Oi, vi que tem vaga no salão', { timeout: 6000 }).catch(() => null);
    const t = (await texto(g)).replace(/\s+/g, ' ');
    ok(t.includes('Oi, vi que tem vaga no salão') && t.includes('Eu sou o assistente virtual'), 'conversa: as mensagens aparecem');
    ok(erros.length === 0, `conversa: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const { ctx, page, erros } = await abrir(375, { conversa: () => ({ lida: false, guardaDias: 90, mensagens: [] }) });
    await abrirFicha(page);
    const g = gaveta(page);
    await g.locator('button:has-text("Abrir a conversa")').click();
    await page.waitForSelector('[role="dialog"] >> text=Não deu para ler a conversa', { timeout: 6000 }).catch(() => null);
    const t = (await texto(g)).replace(/\s+/g, ' ');
    ok(t.includes('Não deu para ler a conversa no WhatsApp agora') && !t.includes('Nenhuma mensagem') && t.includes('Tentar de novo'), `conversa: a falha diz que não leu, com "Tentar de novo" (${t.slice(-200)})`);
    ok(erros.length === 0, `conversa falha: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
}
