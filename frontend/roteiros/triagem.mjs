// Roteiro de tela da TRIAGEM DA CENTRAL (Q2, T2 — protótipo `mockups/regem-triagem-atendimento.html`, aprovado pelo dono em
// 01/12/2026). A API simulada. Confere, em cada largura:
//  • a fila com o nível de cada caso (o nome sempre escrito junto da cor), o tempo até o alvo ("passou 1 min do alvo",
//    "faltam 3 min"), o "Por quê" curto, os grupos por nível e as situações por nível com a contagem;
//  • o caso com o bloco "Por que <nível>" (a IA, os sinais, a espera, "vale o maior") e o histórico da cor;
//  • o diálogo "Mudar o nível" ABERTO e a gaveta "Como a cor é decidida" ABERTA (V45: medidos com eles na frente; Esc fecha só
//    o de cima — ERR-275), nenhuma barra de rolagem para o lado e nenhum texto esmagado;
//  • o motivo obrigatório e o corpo que vai ao servidor (o nível, o motivo e o nível que o diálogo mostrou — `visto`);
//  • os quatro grupos da triagem nos ajustes do Atendimento, e o "ninguém pegar em N min" fora da tela.
import { responder, tokenFalso, umaLinha } from './comum.mjs';

const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Ana' });
const agora = Date.now();
const em = (min) => new Date(agora + min * 60_000).toISOString();
const TRIAGEM_DA_LOJA = { alvos: { 2: 5, 3: 15, 4: 30, 5: 'dia' }, subir: true, teto: 2 };

const caso = (o) => ({
  tipo: 'humano',
  canal: 'whatsapp',
  telefone: '5521999990000',
  mensagem: null,
  prioridade: 'normal',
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
  ...o,
});
const CASOS = [
  caso({
    id: 'c-imediato',
    cliente: 'Joana R.',
    pedidoNumero: '1204',
    criadoEm: em(-3),
    posicao: 1,
    detalhe: { escalado: { em: em(-3), minutos: 0, nivel: 1 } },
    triagem: {
      nivel: 1,
      nome: 'Imediato',
      base: 1,
      ia: { nivel: 1, motivo: 'O filho ficou com a boca inchada depois de comer o X-salada' },
      sinais: [{ codigo: 'alergia_com_pedido', nivel: 2, texto: 'Alergia citada com o pedido na cozinha' }],
      subiuPelaEspera: 0,
      alvoEm: em(-1),
      manual: null,
      porque: 'O filho ficou com a boca inchada depois de comer o X-salada',
      historico: [
        { em: em(-3), tipo: 'chegou', de: null, para: 1, texto: 'Entrou na fila' },
        { em: em(-3), tipo: 'aviso', de: null, para: 1, texto: 'O gerente foi avisado' },
        { em: em(-1), tipo: 'sinal', de: null, para: 2, texto: '3 mensagens seguidas sem resposta' },
      ],
    },
  }),
  caso({
    id: 'c-subiu',
    cliente: 'Juliana Costa Albuquerque de Souza',
    pedidoNumero: '1176',
    tipo: 'erro',
    criadoEm: em(-17),
    posicao: 2,
    triagem: {
      nivel: 2,
      nome: 'Muito urgente',
      base: 3,
      ia: { nivel: 3, motivo: 'Faltou o refrigerante' },
      sinais: [{ codigo: 'problema_depois_da_entrega', nivel: 3, texto: 'Item faltando, errado, frio ou derramado depois da entrega' }],
      subiuPelaEspera: 1,
      alvoEm: em(3),
      manual: null,
      porque: 'subiu: passou do alvo do Urgente',
      historico: [
        { em: em(-17), tipo: 'chegou', de: null, para: 3, texto: 'Entrou na fila' },
        { em: em(-2), tipo: 'espera', de: 3, para: 2, texto: 'passou do tempo-alvo (15 min) sem ninguém pegar' },
      ],
    },
  }),
  caso({
    id: 'c-comigo',
    cliente: 'Bia M.',
    criadoEm: em(-40),
    situacao: 'com_alguem',
    responsavelId: 'u1',
    responsavelNome: 'Ana',
    pegoEm: em(-35),
    triagem: {
      nivel: 4,
      nome: 'Pouco urgente',
      base: 4,
      ia: null,
      sinais: [],
      subiuPelaEspera: 0,
      alvoEm: null,
      manual: null,
      porque: '',
      historico: [{ em: em(-40), tipo: 'chegou', de: null, para: 4, texto: 'Entrou na fila' }],
    },
  }),
  caso({
    id: 'c-dia',
    tipo: 'avaliacao',
    cliente: 'Rui',
    criadoEm: em(-90),
    posicao: 3,
    triagem: { nivel: 5, nome: 'Não urgente', base: 5, ia: null, sinais: [], subiuPelaEspera: 0, alvoEm: null, manual: null, porque: '', historico: [] },
  }),
];
const FILA = { casos: CASOS, contagens: { abertos: 4, comPrazo: 0, naFila: 3, comigo: 1, aguardando: 0, resolvidosHoje: 0 }, eu: 'u1', triagem: TRIAGEM_DA_LOJA, equipe: null };

const AJUSTES = {
  conectado99: false,
  ajuste99: null,
  fila: { avisarGerenteMin: 3, dizerPosicao: true, tempoMedioMin: null },
  triagem: {
    alvos: { 2: 5, 3: 15, 4: 30, 5: 'dia' },
    subir: true,
    teto: 2,
    avisar: { 1: 'hora', 2: 'alvo', 3: 'nao', 4: 'nao', 5: 'nao' },
    mensagensSeguidas: 3,
    janelaMin: 2,
    pertoM: 500,
  },
};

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
    for (const el of document.querySelectorAll('main p, main li, main dd, main h4, [role="dialog"] p, [role="dialog"] dd, [role="dialog"] li, [role="dialog"] label')) {
      const r = el.getBoundingClientRect();
      const lh = parseFloat(getComputedStyle(el).lineHeight) || 20;
      if (r.width > 0 && r.width < 60 && r.height > lh * 3.2 && (el.textContent || '').trim().length > 12)
        achados.push(`esmagado ${el.tagName.toLowerCase()} ${Math.round(r.width)}px: ${(el.textContent || '').trim().slice(0, 24)}`);
    }
    return achados;
  });
const texto = (page, sel = 'main') => page.evaluate((s) => document.querySelector(s)?.innerText.replace(/\s+/g, ' ') ?? '', sel);
const dialogos = (page) => page.locator('[role="dialog"]').count();

export default async function roteiroTriagem({ nav, base, ok, foto: arquivoFoto, larguras }) {
  async function abrir(w, h, caminho, o = {}) {
    const mudancas = [];
    const salvos = [];
    const ctx = await nav.newContext({ viewport: { width: w, height: h }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), GERENTE);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      const p = u.pathname.replace(/^.*\/api\/v1/, '');
      if (p === '/atendimento/fila') return responder(route, FILA);
      if (p === '/atendimento/c-imediato/nivel' && req.method() === 'POST') {
        mudancas.push(JSON.parse(req.postData() || '{}'));
        if (o.mudouNoMeio) return responder(route, { statusCode: 409, code: 'NIVEL_MUDOU', message: 'O nível deste caso mudou agora há pouco: está em Muito urgente. Confira antes de mudar.' }, 409);
        return responder(route, { ok: true, id: 'c-imediato' });
      }
      if (p === '/atendimento/ajustes' && req.method() === 'PUT') {
        salvos.push(JSON.parse(req.postData() || '{}'));
        return responder(route, AJUSTES);
      }
      if (p === '/atendimento/ajustes') return responder(route, AJUSTES);
      if (p === '/atendimento/conversas-agora') return responder(route, { conversas: [], roboResponde: false });
      return responder(route, {});
    });
    await page.goto(base + caminho);
    return { ctx, page, erros, mudancas, salvos };
  }

  for (const w of larguras) {
    const { ctx, page, erros, mudancas } = await abrir(w, 900, '/atendimento');
    await page.waitForSelector('[data-nivel="1"]', { timeout: 30000 });
    const t = await texto(page);
    ok(t.includes('Abertos') && t.includes('Fila'), `${w}px · a tela da Central abre ("Abertos" e "Fila")`);
    ok(
      t.includes('Imediato') && t.includes('passou 1 min do alvo') && t.includes('faltam 3 min') && t.includes('Por quê:') && t.includes('alvo: 5 min'),
      `${w}px · a fila com o nível, o tempo até o alvo, o "Por quê" e o grupo com o alvo`,
    );
    ok(t.includes('2 pedem atenção agora (Imediato e Muito urgente)') && t.includes('1 passou do alvo'), `${w}px · o resumo do topo pela triagem`);
    let achados = await medir(page);
    ok(achados.length === 0, `${w}px · fila: sem barra para o lado nem texto esmagado${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);

    // A situação "Imediato" filtra a lista (a contagem do nível).
    // (o emoji é escondido do leitor de tela: o nome do botão é "Imediato 1")
    await page.getByRole('group', { name: 'Situação' }).getByRole('button', { name: /^Imediato\s*1$/ }).click();
    const soImediato = await texto(page, 'section[aria-labelledby="titulo-fila"]');
    ok(soImediato.includes('Joana R.') && !soImediato.includes('Juliana'), `${w}px · a situação "Imediato" filtra a fila`);
    await page.getByRole('button', { name: /^Abertos/ }).click();

    // O caso: na tela larga, ao lado; na estreita, por cima (a folha).
    await page.getByRole('button', { name: /Joana R\./ }).first().click();
    await page.waitForSelector('[data-por-que]', { timeout: 10000 });
    const c = await texto(page, '[data-por-que]');
    ok(c.includes('Por que') && c.includes('A IA propôs') && c.includes('O Regem conferiu') && c.includes('Vale o maior') && c.includes('Alergia citada'), `${w}px · o bloco "Por que" com a IA, os sinais e "vale o maior"`);
    ok((await page.locator('text=Histórico da cor').count()) > 0, `${w}px · o histórico da cor`);
    ok((await page.locator('text=Sinal: 3 mensagens seguidas sem resposta').count()) > 0, `${w}px · o histórico mostra o sinal que chegou com o caso aberto`);
    achados = await medir(page);
    ok(achados.length === 0, `${w}px · caso aberto: sem barra para o lado${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);
    const antes = await dialogos(page);

    // "Mudar o nível" ABERTO (V45) — o motivo é obrigatório; o corpo leva o nível que o diálogo mostrou.
    await page.locator('[data-por-que]').getByRole('button', { name: 'Mudar o nível' }).click();
    await page.waitForSelector('text=O nível novo', { timeout: 10000 });
    achados = await medir(page);
    ok(achados.length === 0, `${w}px · "Mudar o nível" aberto: sem barra para o lado nem texto esmagado${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);
    if (w === 390 || w === 1440) await page.locator('[role="dialog"]').last().screenshot({ path: arquivoFoto(`triagem-mudar-${w}.png`) });
    await page.locator('[role="dialog"]').last().locator('label', { hasText: 'Pouco urgente' }).click();
    await page.locator('[role="dialog"]').last().getByRole('button', { name: 'Mudar o nível' }).click();
    ok((await page.locator('text=Escreva o motivo').count()) > 0 && mudancas.length === 0, `${w}px · sem motivo, não manda e avisa`);
    await page.fill('#nivel-motivo', 'Falei com a cliente: era dúvida do cardápio');
    await page.locator('[role="dialog"]').last().getByRole('button', { name: 'Mudar o nível' }).click();
    await page.waitForTimeout(300);
    ok(
      mudancas.length === 1 && mudancas[0].nivel === 4 && mudancas[0].visto === 1 && mudancas[0].motivo === 'Falei com a cliente: era dúvida do cardápio',
      `${w}px · o corpo que vai ao servidor (${umaLinha(JSON.stringify(mudancas[0] ?? {}))})`,
    );
    ok((await dialogos(page)) === antes, `${w}px · depois de mudar, o diálogo fecha e o caso fica`);

    // "Como a cor é decidida" ABERTA (gaveta) — Esc fecha só ela (ERR-275).
    await page.locator('[data-por-que]').getByRole('button', { name: 'Como a cor é decidida' }).click();
    await page.waitForSelector('text=Quem decide: a IA propõe', { timeout: 10000 });
    achados = await medir(page);
    ok(achados.length === 0, `${w}px · "Como a cor é decidida" aberta: sem barra para o lado${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    ok((await dialogos(page)) === antes && (await page.locator('[data-por-que]').count()) > 0, `${w}px · Esc fecha só a gaveta de cima`);
    if (w === 390 || w === 1440) await page.screenshot({ path: arquivoFoto(`triagem-${w}.png`) });
    ok(erros.length === 0, `${w}px · nenhum erro de script${erros.length ? ` (${umaLinha(erros.join(' | '))})` : ''}`);
    await ctx.close();
  }

  // O caso mudou de nível com o diálogo aberto: o servidor recusa (409 NIVEL_MUDOU), a tela avisa e fecha.
  for (const w of [390, 1366]) {
    const { ctx, page, mudancas } = await abrir(w, 900, '/atendimento', { mudouNoMeio: true });
    await page.waitForSelector('[data-nivel="1"]', { timeout: 30000 });
    await page.getByRole('button', { name: /Joana R\./ }).first().click();
    await page.waitForSelector('[data-por-que]', { timeout: 10000 });
    await page.locator('[data-por-que]').getByRole('button', { name: 'Mudar o nível' }).click();
    await page.waitForSelector('text=O nível novo', { timeout: 10000 });
    await page.locator('[role="dialog"]').last().locator('label', { hasText: 'Muito urgente' }).click();
    await page.fill('#nivel-motivo', 'teste');
    await page.locator('[role="dialog"]').last().getByRole('button', { name: 'Mudar o nível' }).click();
    await page.waitForTimeout(400);
    ok(mudancas.length === 1 && (await page.locator('text=O nível novo').count()) === 0, `${w}px · 409 "o nível mudou": o diálogo fecha e a tela relê`);
    await ctx.close();
  }

  // Os ajustes: os quatro grupos da triagem; o "ninguém pegar em N min" saiu; salvar manda só o que mudou, no grupo `triagem`.
  for (const w of larguras) {
    const { ctx, page, erros, salvos } = await abrir(w, 900, '/delivery/configuracoes?aba=atendimento');
    await page.waitForSelector('text=Triagem · tempos-alvo', { timeout: 30000 });
    const t = await texto(page);
    ok(
      t.includes('Triagem · subir com a espera') && t.includes('Triagem · avisar o gerente') && t.includes('Triagem · sinais') && !t.includes('Avisar o gerente se ninguém pegar'),
      `${w}px · os quatro grupos da triagem; o aviso de antes saiu`,
    );
    const achados = await medir(page);
    ok(achados.length === 0, `${w}px · ajustes: sem barra para o lado nem texto esmagado${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);
    if (w === 1440) {
      await page.fill('#atend-ajustes-triagemA2', '4');
      await page.getByRole('button', { name: /Salvar/ }).first().click();
      await page.waitForTimeout(400);
      ok(
        salvos.length === 1 && JSON.stringify(salvos[0]) === JSON.stringify({ triagem: { alvos: { 2: 4 } } }),
        `${w}px · salvar manda só o tempo que mudou, no grupo da triagem (${umaLinha(JSON.stringify(salvos[0] ?? {}))})`,
      );
      // Q7: "Responder em áudio ao cliente impaciente" nasce desligado (a voz gasta a franquia); ligar manda só ele.
      const audio = page.getByRole('switch', { name: /Responder em áudio ao cliente impaciente/ });
      ok((await audio.count()) === 1 && (await audio.getAttribute('aria-checked')) === 'false', `${w}px · Q7: o áudio ao impaciente nasce desligado`);
      await audio.click();
      await page.getByRole('button', { name: /Salvar/ }).first().click();
      await page.waitForTimeout(400);
      ok(
        salvos.length === 2 && JSON.stringify(salvos[1]) === JSON.stringify({ triagem: { impacienteEmAudio: true } }),
        `${w}px · Q7: ligar o áudio ao impaciente manda só ele (${umaLinha(JSON.stringify(salvos[1] ?? {}))})`,
      );
    }
    ok(erros.length === 0, `${w}px · ajustes: nenhum erro de script${erros.length ? ` (${umaLinha(erros.join(' | '))})` : ''}`);
    await ctx.close();
  }
}
