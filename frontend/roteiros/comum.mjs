// Peças comuns dos roteiros de tela (ver README.md): o navegador, a conferência, o login falso e a resposta simulada.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/** As 16 larguras da regra de tela (nenhuma barra de rolagem horizontal em nenhuma delas). */
export const LARGURAS = [320, 360, 375, 390, 414, 480, 540, 600, 640, 720, 768, 834, 1024, 1280, 1440, 1920];
/** `--rapido`: uma de cada faixa — celular pequeno, celular, tablet, notebook, monitor. */
export const LARGURAS_RAPIDO = [320, 375, 768, 1280, 1920];

/** Abre o Chrome instalado no PC (ou o Edge); `ROTEIRO_CHROME` aponta outro executável. Sem janela. */
export async function abrirNavegador() {
  let chromium;
  try {
    ({ chromium } = require('playwright-core'));
  } catch {
    throw new Error('Falta o Playwright dos roteiros: rode "npm ci" dentro de frontend/roteiros (uma vez).');
  }
  if (process.env.ROTEIRO_CHROME) return chromium.launch({ executablePath: process.env.ROTEIRO_CHROME, headless: true });
  for (const channel of ['chrome', 'msedge']) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch {
      /* tenta o próximo */
    }
  }
  throw new Error('Não achei o Chrome nem o Edge neste PC. Aponte o executável em ROTEIRO_CHROME.');
}

/**
 * Uma conferência por roteiro: `ok(condição, mensagem)` anota e SEGUE — o roteiro não para na primeira falha, para a
 * pessoa ver tudo o que quebrou de uma vez.
 */
export function criarConferencia(nome, escrever) {
  const falhas = [];
  let total = 0;
  const ok = (cond, msg) => {
    total++;
    escrever(`${cond ? 'OK   ' : 'FALHA'} [${nome}] ${msg}`, !cond);
    if (!cond) falhas.push(msg);
  };
  return {
    ok,
    falhas,
    get total() {
      return total;
    },
  };
}

/** Login falso: a API é simulada, então ninguém confere a assinatura; a tela só lê o que vem dentro do token. */
export function tokenFalso(dados) {
  const corpo = { sub: 'u1', tenantId: 't1', exp: 4102444800, ...dados };
  return 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify(corpo)).toString('base64url') + '.x';
}

/**
 * A loja já escolhida no aparelho, como depois do primeiro acesso. Sem ela, o app do presidente lê a lista de lojas, grava a
 * matriz e RECARREGA a página uma vez (`unidade-seletor.tsx`): o toque dado antes da recarga se perde, e a tela volta ao começo
 * (ERR-1934: 3 das 16 larguras na máquina do GitHub, mais lenta que o PC). Chamar logo depois do `newContext`.
 */
export const comALojaEscolhida = (ctx, id = 'u1') =>
  ctx.addInitScript((loja) => {
    if (!localStorage.getItem('regen_unidade_atual')) localStorage.setItem('regen_unidade_atual', loja);
  }, id);

/** Responde uma chamada interceptada da API com JSON. */
export const responder = (route, corpo, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(corpo) });

/**
 * Abre um caso da Central pela linha da fila. No estreito a fila sai da vista com o caso aberto: volta-se a ela antes. No largo o primeiro
 * caso já vem aberto sozinho, e o toque na linha dele não muda nada.
 */
export async function abrirCaso(page, id) {
  const linha = page.locator(`[data-caso-da-fila="${id}"]`);
  await linha.waitFor({ state: 'attached', timeout: 30000 });
  if (!(await linha.isVisible())) await page.locator('main').getByRole('button', { name: 'Voltar à fila', exact: true }).click();
  await linha.click();
  await page.locator(`[data-caso-aberto="${id}"]`).waitFor({ timeout: 15000 });
}
/** Com o caso aberto, a gaveta "Detalhes do atendimento": o pedido do cliente, o porquê do nível, o cartão dele e o histórico. */
export async function abrirDetalhes(page) {
  await page.locator('[data-contexto="problema"]').click();
  const gaveta = page.getByRole('dialog', { name: 'Detalhes do atendimento', exact: true });
  await gaveta.waitFor({ timeout: 15000 });
  return gaveta;
}

/**
 * O pedido ligado ao caso, no formato de `GET /atendimento/:id/pedido` (`backend/src/modules/atendimento/pedido-do-caso.service.ts`):
 * uma entrega na rua, a pagar em dinheiro. `pedidoDoCaso(null)` é a resposta do caso sem pedido.
 */
export function pedidoDoCaso(o = {}) {
  if (o === null) return { pedido: null };
  const ha = (min) => new Date(Date.now() - min * 60_000).toISOString();
  return {
    pedido: {
      id: 'p1', numero: '1204', canal: 'cardapio', tipo: 'entrega', situacao: 'despachado', agendadoPara: null,
      recebidoEm: ha(52), previstoPara: ha(-8), prontoEm: ha(24), saiuEm: ha(18), entregueEm: null, canceladoEm: null, motivoCancelamento: null,
      cliente: 'Joana R.', endereco: 'Rua das Flores, 120 · Centro', referencia: 'Portão azul', observacao: null, entregador: 'Caio Prado',
      itens: [
        { descricao: 'X-salada', quantidade: 2, complementos: null, observacao: 'Sem cebola', valor: 48, temOpcoes: false },
        { descricao: 'Refrigerante 2 L', quantidade: 1, complementos: null, observacao: null, valor: 14, temOpcoes: false },
      ],
      taxaEntrega: 6, descontos: [], total: 68,
      pagamento: { forma: 'Dinheiro', situacao: 'na_entrega', aReceber: 68, trocoPara: 100 },
      ...o,
    },
  };
}

/** O histórico do cliente do caso, no formato de `GET /atendimento/:id/historico` (`backend/src/modules/atendimento/historico-do-cliente.service.ts`): sem nada, o cliente novo. */
export const historicoDoCaso = (o = {}) => ({ pedidos: { total: 0, lista: [] }, reclamacoes: { total: 0, lista: [] }, outrosAtendimentos: 0, soDosUltimosDias: null, ...o });

/** Texto numa linha só, curto (para a mensagem da conferência). */
export const umaLinha = (t, n = 160) => String(t ?? '').replace(/\s*\n\s*/g, ' / ').slice(0, n);

// O foco que a tela põe depois de montar ou de responder (num efeito, num `setTimeout`) chega um instante depois do que
// o `waitForSelector` viu: a conferência espera a condição até o prazo e diz se ela chegou — nunca olha no mesmo
// instante (o KDS falhou 2 de 3 rodadas assim, ERR-1799). A condição roda no navegador.
export const focoChega = (page, condicao, prazo = 3000) =>
  page.waitForFunction(condicao, null, { timeout: prazo }).then(
    () => true,
    () => false,
  );

// O texto que vem da leitura do servidor chega depois do título que a aba mostra de cara: quem só esperou o título
// confere os trechos até o prazo, nunca no mesmo instante (o console do atendente falhou 1 de 3 rodadas assim,
// ERR-1800). `sel` é o mesmo recorte do `texto` dos roteiros (o `main`, com os espaços juntados).
export const textoChega = (page, trechos, sel = 'main', prazo = 5000) =>
  page
    .waitForFunction(
      ([s, ts]) => {
        const t = document.querySelector(s)?.innerText.replace(/\s+/g, ' ') ?? '';
        return ts.every((x) => t.includes(x));
      },
      [sel, trechos],
      { timeout: prazo },
    )
    .then(
      () => true,
      () => false,
    );

// ── M3d: a imagem do "como faço" do Mister ──────────────────────────────────────────────────────────────────────────
// A tela de verdade (com os dados de exemplo do roteiro — nunca dado de loja), com os lugares numerados (1, 2, 3…) num
// contorno dourado, salva em `frontend/public/como-faco/<id>.png`: o servidor manda pelo endereço público. Só gera com
// GERAR_COMO_FACO=1 (a imagem muda só quando a tela muda; o arquivo entra no git). Sem a variável, só confere as marcas.
export const PASTA_DO_COMO_FACO = new URL('../public/como-faco/', import.meta.url);

export async function fotoDoComoFaco(page, id, marcas) {
  // Cada marca rola até a vista (o item do menu pode estar abaixo, na parte do menu que rola) e só vale achada se o
  // centro dela está dentro da janela E é dela mesma: o item cortado pelo menu ou coberto por outro reprova o roteiro,
  // em vez de virar um contorno em cima do que está na frente.
  for (const m of marcas) await m.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
  // A tela pode estar se acomodando (o detalhe do pedido chega e muda a altura do bloco de cima, e os botões descem):
  // medir no meio disso confere um ponto velho e reprova à toa — na rodada de todos os roteiros, com a máquina carregada,
  // o "FINALIZAR" saiu "coberto". Mede de novo até duas medidas seguidas baterem (no máximo ~1,5 s).
  let antes = null;
  for (let tentativa = 0; tentativa < 10; tentativa++) {
    const agora = JSON.stringify(await Promise.all(marcas.map((m) => m.boundingBox().catch(() => null))));
    if (agora === antes) break;
    antes = agora;
    await page.waitForTimeout(150);
  }
  const janela = page.viewportSize() ?? { width: 0, height: 0 };
  const caixas = [];
  const achou = [];
  const motivos = []; // por que cada marca reprovou (para a mensagem do roteiro)
  for (const m of marcas) {
    const c = await m.boundingBox().catch(() => null);
    caixas.push(c);
    if (!c || c.width <= 0 || c.height <= 0) { achou.push(false); motivos.push('não está na página'); continue; }
    const centro = { x: c.x + c.width / 2, y: c.y + c.height / 2 };
    const dentro = centro.x >= 0 && centro.y >= 0 && centro.x <= janela.width && centro.y <= janela.height;
    if (!dentro) { achou.push(false); motivos.push(`fora da janela (${Math.round(centro.x)}, ${Math.round(centro.y)})`); continue; }
    const naFrente = await m.evaluate((el, p) => {
      // Botão desligado tem `pointer-events: none` e o elementFromPoint passa por ele: liga só durante a medida.
      const antes = el.style.pointerEvents;
      el.style.pointerEvents = 'auto';
      const alvo = document.elementFromPoint(p.x, p.y);
      el.style.pointerEvents = antes;
      if (alvo && (el === alvo || el.contains(alvo))) return '';
      return alvo ? `${alvo.tagName.toLowerCase()} "${(alvo.textContent ?? '').trim().slice(0, 30)}"` : 'nada';
    }, centro).catch(() => 'erro ao medir');
    achou.push(naFrente === '');
    motivos.push(naFrente === '' ? '' : `coberta por ${naFrente}`);
  }
  if (process.env.GERAR_COMO_FACO !== '1' || achou.some((x) => !x)) return { gerou: false, achou, motivos };
  await page.evaluate((cx) => {
    const camada = document.createElement('div');
    camada.id = 'marcas-do-como-faco';
    camada.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647';
    cx.forEach((c, i) => {
      const contorno = document.createElement('div');
      contorno.style.cssText = `position:fixed;left:${c.x - 4}px;top:${c.y - 4}px;width:${c.width + 8}px;height:${c.height + 8}px;border:3px solid #E2A340;border-radius:10px`;
      const numero = document.createElement('div');
      numero.textContent = String(i + 1);
      // O selo da marca é navy com número branco e borda dourada: o app tem selos DOURADOS com número (a quantidade no
      // cartão do Balcão, as contagens do painel do Delivery) e um "1" dourado do app se confundia com a marca 1.
      numero.style.cssText = `position:fixed;left:${Math.max(2, c.x - 17)}px;top:${Math.max(2, c.y - 17)}px;width:30px;height:30px;box-sizing:border-box;border-radius:15px;background:#0F2230;border:3px solid #E2A340;color:#fff;font:700 15px/24px Arial,sans-serif;text-align:center;box-shadow:0 1px 4px rgba(0,0,0,.45)`;
      camada.append(contorno, numero);
    });
    document.body.append(camada);
  }, caixas);
  const { fileURLToPath } = await import('node:url');
  const { mkdirSync } = await import('node:fs');
  const pasta = fileURLToPath(PASTA_DO_COMO_FACO);
  mkdirSync(pasta, { recursive: true });
  await page.screenshot({ path: `${pasta}${id}.png` });
  await page.evaluate(() => document.getElementById('marcas-do-como-faco')?.remove());
  return { gerou: true, achou };
}
