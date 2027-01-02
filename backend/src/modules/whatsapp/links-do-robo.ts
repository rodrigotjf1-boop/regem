// SÓ O LINK DA LOJA — trava de toda resposta do robô (publico/bot/responder). No teste dos modelos de 29/10/2026 o
// Gemini, com o cardápio do Regem em mãos, escreveu em 4 de 40 respostas o endereço da loja em OUTROS sistemas de
// cardápio (anota.ai, Goomer, Zaply) — tirado da memória dele, não da loja (a base de conhecimento estava vazia). A
// instrução do robô proíbe; aqui o Regem garante: link de fora vira o link do cardápio da loja antes de sair.

const ENDERECO = /\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;
const PONTUACAO_NO_FIM = /[.,;:!?)\]}]+$/;

/** O link público do cardápio da loja (o mesmo do CardapioService.linkDoCardapio). */
export function linkDoCardapioDaLoja(token: string): string {
  const base = (process.env.CARDAPIO_PUBLIC_URL || process.env.APP_URL || 'https://app.dmsregem.com').replace(/\/$/, '');
  return `${base}/c/${token}`;
}

/** "app.dmsregem.com" de "https://www.App.dmsregem.com/c/x" (sem www, minúsculo); null se não der para ler. */
export function hostDe(endereco: unknown): string | null {
  const s = String(endereco ?? '').trim();
  if (!s) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    return u.hostname.toLowerCase().replace(/^www\./, '') || null;
  } catch {
    return null;
  }
}

/** O endereço como se compara: sem o protocolo, o "www." e a barra do fim ("Pedido.site.com/loja/x/" = "pedido.site.com/loja/x"). */
export function enderecoIgual(endereco: unknown): string | null {
  const s = String(endereco ?? '').trim().replace(PONTUACAO_NO_FIM, '');
  if (!s) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    return `${u.hostname.toLowerCase().replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}${u.search}`;
  } catch {
    return null;
  }
}

/** Os endereços escritos num texto, sem a pontuação do fim. */
export function enderecosDoTexto(texto: unknown): string[] {
  return [...String(texto ?? '').matchAll(ENDERECO)].map((m) => m[0].replace(PONTUACAO_NO_FIM, '')).filter(Boolean);
}

/**
 * Troca todo endereço cujo site não seja o do cardápio da loja (ou um dos `outrosPermitidos`, como o site próprio da
 * loja) pelo link do cardápio. Se o link certo já está na mensagem, o de fora sai sem repetir o certo.
 * `ensinados`: os links que a PRÓPRIA LOJA escreveu numa resposta ensinada (29/12/2026, ERR-2086) — passam só pelo endereço
 * inteiro, nunca pelo site: outra página do mesmo site continua sendo invenção da IA.
 */
export function soLinksDaLoja(
  texto: string,
  linkDaLoja: string,
  outrosPermitidos: (string | null | undefined)[] = [],
  ensinados: readonly string[] = [],
): { texto: string; trocados: number } {
  const hostDaLoja = hostDe(linkDaLoja);
  const permitidos = new Set([hostDaLoja, ...outrosPermitidos.map(hostDe)].filter(Boolean) as string[]);
  const daLoja = new Set(ensinados.map(enderecoIgual).filter(Boolean) as string[]);
  const jaTemOCerto = String(texto ?? '').includes(linkDaLoja);
  let trocados = 0;
  let saida = String(texto ?? '').replace(ENDERECO, (achado) => {
    const fim = (achado.match(PONTUACAO_NO_FIM) ?? [''])[0];
    const endereco = fim ? achado.slice(0, -fim.length) : achado;
    const host = hostDe(endereco);
    if (host && permitidos.has(host)) return achado;
    if (daLoja.has(enderecoIgual(endereco) ?? '')) return achado;
    trocados++;
    return (jaTemOCerto ? '' : linkDaLoja) + fim;
  });
  if (trocados && !jaTemOCerto) {
    // Dois endereços de fora na mesma mensagem viram o mesmo link: fica só o primeiro.
    const primeiro = saida.indexOf(linkDaLoja);
    saida = saida.slice(0, primeiro + linkDaLoja.length) + saida.slice(primeiro + linkDaLoja.length).split(linkDaLoja).join('');
  }
  if (trocados) saida = saida.replace(/[ \t]+([.,;:!?])/g, '$1').replace(/[ \t]{2,}/g, ' ').trim();
  return { texto: saida, trocados };
}

/** A página de vagas da loja (`/v/…`): é do mesmo site do cardápio, e é outra coisa. */
export const PAGINA_DE_VAGAS = /^https?:\/\/[^/\s]+\/v\/[^/?#\s]+/i;

// O LINK VIRA BOTÃO, E A FRASE PASSA A DIZER O BOTÃO (26/12/2026, ERR-2041). O que apresentava o link ("pelo link", "aqui",
// "acesse") era APAGADO, e a frase ficava pela metade: "Quer pedir pelo cardápio online? É só" (era "É só pelo link: …"), "Quando
// quiser pedir, o cardápio está" (era "está no link: …"). Apagar só serve na frase que já terminava antes; trocar serve em todas.
const SETA_NO_FIM = '((?:[ \\t]*👇)*)\\s*$';
/** O rótulo solto que a IA põe na frente do link, como nas linhas de controle: "… acompanha o pedido.\nLINK: https://…". */
const ROTULO_DO_LINK = /(^|[.!?…)\n]|\p{Extended_Pictographic}\uFE0F?)\s*link[ \t]*:\s*$/iu;
/** As palavras que NOMEIAM o link: "pelo link", "por este link abaixo:", "no link", "acesse o link". */
const NOMEIA_O_LINK = new RegExp(
  `(?<!\\p{L})(pelo|por[ \\t]+est[ea]|por[ \\t]+ess[ea]|no|nest[ea]|ness[ea]|acesse[ \\t]+o)[ \\t]+link(?:[ \\t]+(?:abaixo|aqui(?:[ \\t]+embaixo)?|a[ \\t]+seguir))?[ \\t]*:?${SETA_NO_FIM}`,
  'iu',
);
/**
 * As que só APONTAM para ele: "por aqui:", "aqui", "em". Com o link na linha de baixo, só com os dois-pontos ou a seta: em "qualquer
 * dúvida, me chama aqui" e o link embaixo, o "aqui" é a conversa.
 */
const APONTA_O_LINK = /(?<!\p{L})(por[ \t]+aqui|aqui|em|no|pelo)(?:[ \t]*:((?:[ \t]*👇)*)\s*|((?:[ \t]*👇)+)\s*|[ \t]+)$/iu;
/** "Para acompanhar, use este link:" — vira "use o botão abaixo". */
const USA_O_LINK = new RegExp(`(?<!\\p{L})(use|usar)[ \\t]+(?:o|est[ea]|ess[ea])[ \\t]+link(?:[ \\t]+abaixo)?[ \\t]*:?${SETA_NO_FIM}`, 'iu');
/**
 * "É só abrir este link:" vira "é só tocar no botão abaixo". Ficava "é só abrir este link", sem ponto e sem link nenhum à vista, com
 * outra frase embaixo antes do botão (C17 da rodada das 21h49 de 31/12/2026, ERR-2041).
 */
const ABRE_O_LINK = new RegExp(`(?<!\\p{L})(abrir|abra|abre)[ \\t]+(?:o|est[ea]|ess[ea])[ \\t]+link(?:[ \\t]+abaixo)?[ \\t]*:?${SETA_NO_FIM}`, 'iu');
const TOCA: Record<string, string> = { abrir: 'tocar', abra: 'toque', abre: 'toca' };
/** "Se quiser acompanhar, o link é este:" (C18 da mesma rodada) e "Este é o link:" viram "é só tocar no botão abaixo". */
const O_LINK_E_ESTE = new RegExp(
  `(?<!\\p{L})(?:o[ \\t]+link(?:[ \\t]+(?:d[eao]|para|pra)[ \\t]+[^\\n.,;:!?]{1,40}?)?[ \\t]+[eé][ \\t]+es[st][ea]|es[st][ea][ \\t]+[eé][ \\t]+o[ \\t]+link)[ \\t]*:?${SETA_NO_FIM}`,
  'iu',
);
/** O verbo colado no link: "Para ver as fotos, acesse https://…". */
const MANDA_ABRIR = new RegExp(`(?<!\\p{L})(acesse|clique|toque)[ \\t]*:?${SETA_NO_FIM}`, 'iu');
/** Depois destas palavras é "no botão" ("está no botão abaixo", "é só clicar no botão abaixo"); nas outras, "pelo botão". */
const PEDE_NO = /(?<!\p{L})(?:est[aáã]o?|t[aá]|ficam?|segue[m]?|cli(?:que|car|ca)|to(?:que|car|ca)|entr(?:e|ar|a))(?:[ \t]+(?:tudo|tamb[eé]m))?[ \t]+$/iu;

/** O texto novo com a maiúscula do que ele substitui ("Abra" → "Toque"). */
const comACaixaDe = (era: string, novo: string): string => (/^\p{Lu}/u.test(era) ? `${novo[0].toUpperCase()}${novo.slice(1)}` : novo);

/** O trecho antes do link com a chamada trocada pelo botão. `trocou` = a frase agora fala do botão. */
function chamadaPeloBotao(antes: string): { texto: string; trocou: boolean } {
  const semRotulo = antes.replace(/\s*🔗\s*$/u, '').replace(ROTULO_DO_LINK, '$1');
  if (semRotulo !== antes) return { texto: semRotulo, trocou: false };
  const usa = USA_O_LINK.exec(antes);
  if (usa) return { texto: `${antes.slice(0, usa.index)}${usa[1]} o botão abaixo${usa[2].trim() ? ` ${usa[2].trim()}` : ''}`, trocou: true };
  const abre = ABRE_O_LINK.exec(antes);
  if (abre) return { texto: `${antes.slice(0, abre.index)}${comACaixaDe(abre[1], TOCA[abre[1].toLowerCase()])} no botão abaixo${abre[2].trim() ? ` ${abre[2].trim()}` : ''}`, trocou: true };
  const este = O_LINK_E_ESTE.exec(antes);
  if (este) return { texto: `${antes.slice(0, este.index)}${comACaixaDe(este[0], 'é só tocar no botão abaixo')}${este[1].trim() ? ` ${este[1].trim()}` : ''}`, trocou: true };
  const nomeia = NOMEIA_O_LINK.exec(antes);
  const aponta = nomeia ? null : APONTA_O_LINK.exec(antes);
  const m = nomeia ?? aponta ?? MANDA_ABRIR.exec(antes);
  if (!m) return { texto: antes, trocou: false };
  const comeco = antes.slice(0, m.index);
  const verbo = /^(?:acesse|clique|toque)(?!\p{L})/iu.exec(m[1])?.[0];
  const no = verbo ? !/^acesse$/i.test(verbo) : nomeia ? /^n/i.test(m[1]) : PEDE_NO.test(comeco);
  let botao = `${verbo ? `${verbo} ` : ''}${no ? 'no' : 'pelo'} botão abaixo`;
  if (!verbo && /^\p{Lu}/u.test(m[1])) botao = `${botao[0].toUpperCase()}${botao.slice(1)}`;
  const seta = (m[2] ?? m[3] ?? '').trim();
  return { texto: `${comeco}${botao}${seta ? ` ${seta}` : ''}`, trocou: true };
}

/**
 * BOTÃO "VER CARDÁPIO" (API oficial, 30/10/2026): acha no texto o primeiro link do site do cardápio da loja (o
 * personalizado também — mesmo site) e devolve o texto SEM ele, para o link ir num botão: a frase que o apresentava passa a falar do
 * botão (`chamadaPeloBotao`). Sem link da loja: null.
 */
export function separarLinkDoCardapio(texto: string, linkDaLoja: string): { corpo: string; url: string } | null {
  const hostDaLoja = hostDe(linkDaLoja);
  if (!hostDaLoja) return null;
  const t = String(texto ?? '');
  let achado: { inicio: number; fim: number; url: string } | null = null;
  for (const m of t.matchAll(ENDERECO)) {
    const bruto = m[0];
    const fimPont = (bruto.match(PONTUACAO_NO_FIM) ?? [''])[0];
    const url = fimPont ? bruto.slice(0, -fimPont.length) : bruto;
    if (hostDe(url) === hostDaLoja) {
      achado = { inicio: m.index ?? 0, fim: (m.index ?? 0) + url.length, url: /^https?:\/\//i.test(url) ? url : `https://${url}` };
      break;
    }
  }
  if (!achado) return null;
  const depois = t.slice(achado.fim);
  // O link no fim da linha: a vírgula ou os dois-pontos que o apresentavam sobram soltos (B9 da 16ª rodada, 04/12/2026: "Se
  // preferir, pode pedir pelo cardápio," e o botão embaixo). Só os que vinham colados no link, na linha dele ou na de cima ("já com os seus dados:\nhttps://…") — os de uma lista em outra linha ficam.
  const linkFechaALinha = /^[ \t]*(?:\n|$)/.test(depois);
  const chamada = chamadaPeloBotao(t.slice(0, achado.inicio));
  const antes = chamada.trocou
    ? `${chamada.texto}${linkFechaALinha && !chamada.texto.endsWith('👇') ? '.' : ''}`
    : chamada.texto.replace(linkFechaALinha ? /[ \t]*[,;:][ \t]*(\n\s*)?$/ : /$^/, '$1');
  const corpo = (antes + depois)
    .replace(/[ \t]*\(\s*\)/g, '')
    .replace(/[ \t]+([.,;:!?])/g, '$1')
    .replace(/,\s*([.!?])/g, '$1')
    .replace(/:\s*([.!?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .replace(/\s*:$/, ''); // "Confira o cardápio: <link>" → "Confira o cardápio"
  return { corpo, url: achado.url.replace(/^http:\/\//i, 'https://') };
}
