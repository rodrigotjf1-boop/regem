// O FORMATO DA RESPOSTA DO ROBÔ (17/11/2026 — pedido do dono: "respostas arrumadas e formatadas com emoticons quando
// necessário"). As instruções do atendente (.f25 — `cardapio/robo-instrucoes.ts`) pedem a formatação do WhatsApp:
// `*negrito*` no produto e no preço, listas uma por linha com o emoji do assunto. O modelo às vezes escreve markdown
// (`**negrito**`, `# título`, tabela, `[texto](link)`), que o WhatsApp mostra com os símbolos. Aqui, na porta única da
// resposta (`robo-resposta.service.ts`), o texto vira o do canal:
//  • WhatsApp (oficial e QR): `*negrito*`, `_itálico_`, `~riscado~` e listas com "•" — o markdown é convertido;
//  • Direct, Messenger, chat do iFood e da 99 e comentário: sem formatação (lá o asterisco aparece escrito).
// E duas linhas de controle que o modelo escreve e o cliente nunca vê: `REACAO: ❤️` (reagir à mensagem do cliente em vez
// de escrever) e `OPCOES: a | b` fora da última linha (o fluxo do n8n só tira a da última linha — com a REACAO depois
// dela, a linha das opções chegaria escrita ao cliente).
// Os links nunca são mexidos: saem do texto antes das trocas e voltam iguais (um `_` no meio do endereço não é itálico).

/**
 * As reações que o robô pode mandar. As instruções citam as de todo dia; o 👋 é o tchau que o modelo manda quando o cliente
 * se despede (ERR-2005 — fora da lista, a linha saía e o cliente ficava sem nada). Outra coisa na linha REACAO: a linha sai
 * e não reage.
 */
export const REACOES = ['❤️', '👍', '😊', '🙏', '😄', '🎉', '😋', '👏', '🔥', '👋'] as const;
export type Reacao = (typeof REACOES)[number];

/** Texto com menos letras que isso vai num balão só (a resposta curta não se parte). */
export const BALAO_MINIMO = 320;
/** Até quantos balões uma resposta vira. */
export const MAX_BALOES = 3;

const INI = '';
const FIM = '';
const LINK = /https?:\/\/[^\s<>"']+/gi;
const LINK_DO_MARKDOWN = /\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)/g;
const SEPARADOR_DE_TABELA = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const LINHA_DE_TABELA = /^\s*\|.*\|\s*$/;
const LINHA_DIVISORIA = /^\s*([-*_])(\s*\1){2,}\s*$/;
const TITULO = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/;
const MARCADOR_DE_LISTA = /^(\s*)[-*+]\s+(?=\S)/;
// Ênfase de markdown/WhatsApp entre limites de palavra (`nome_do_campo` não é itálico; `5*3*2` não é negrito).
const ENFASE = /(?<![\p{L}\p{N}*_~])(\*{1,3}|_{1,3}|~{1,2})(?=[^\s*_~])([^\n]*?[^\s*_~])\1(?![\p{L}\p{N}*_~])/gu;
const LINHA_DA_REACAO = /^[ \t]*REA[CÇ](?:[AÃ]O|[OÕ]ES)[ \t]*:[ \t]*(.*?)[ \t]*$/i;
const LINHA_DAS_OPCOES = /^[ \t]*OP[CÇ][OÕ]ES[ \t]*:(.*)$/i;

/** Tira do texto as linhas que casam com `linha` (a linha inteira, sem deixar linha em branco no lugar). */
function tirarLinhas(texto: unknown, linha: RegExp, achou: (m: RegExpExecArray) => void): string {
  return String(texto ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((l) => {
      const m = linha.exec(l);
      if (m) achou(m);
      return !m;
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function guardarLinks(texto: string): { texto: string; links: string[] } {
  const links: string[] = [];
  const t = texto.replace(LINK, (u) => {
    links.push(u);
    return `${INI}${links.length - 1}${FIM}`;
  });
  return { texto: t, links };
}

function devolverLinks(texto: string, links: string[]): string {
  return texto.replace(/(\d+)/g, (_m, i) => links[Number(i)] ?? '');
}

/** `[o cardápio](https://…)` → `o cardápio: https://…` (nenhum dos canais mostra o link do markdown). */
function linksDoMarkdown(texto: string): string {
  return texto.replace(LINK_DO_MARKDOWN, (_m, rotulo: string, url: string) => {
    const r = String(rotulo).trim();
    return !r || r === url ? url : `${r}: ${url}`;
  });
}

/** Tira as marcas de ênfase (negrito, itálico, riscado), deixando o texto. */
function semEnfase(texto: string): string {
  let t = texto;
  for (let i = 0; i < 3; i++) {
    const antes = t;
    t = t.replace(ENFASE, '$2');
    if (t === antes) break;
  }
  return t;
}

/** As linhas, com tabela virando lista, título virando negrito (ou texto) e a linha divisória fora. */
function arrumarLinhas(texto: string, negrito: boolean): string[] {
  const linhas = texto.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  for (let i = 0; i < linhas.length; i++) {
    const l = linhas[i];
    if (l.includes('|') && SEPARADOR_DE_TABELA.test(l)) continue;
    if (LINHA_DIVISORIA.test(l)) continue;
    if (LINHA_DE_TABELA.test(l)) {
      const celulas = l
        .trim()
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((c) => semEnfase(c.trim()))
        .filter(Boolean);
      if (!celulas.length) continue;
      const proxima = linhas[i + 1] ?? '';
      const cabeca = proxima.includes('|') && SEPARADOR_DE_TABELA.test(proxima);
      const juntas = celulas.join(' — ');
      out.push(cabeca ? (negrito ? `*${juntas}*` : juntas) : `• ${juntas}`);
      continue;
    }
    const titulo = TITULO.exec(l);
    if (titulo) {
      const t = semEnfase(titulo[1]).trim();
      out.push(negrito ? `*${t}*` : t);
      continue;
    }
    out.push(l.replace(MARCADOR_DE_LISTA, '$1• '));
  }
  return out;
}

function acabamento(linhas: string[]): string {
  return linhas
    .map((l) => l.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * O texto para o WhatsApp: o markdown que o modelo escreveu vira a formatação do WhatsApp (`**x**` → `*x*`, `__x__` →
 * `_x_`, `~~x~~` → `~x~`, título → negrito, tabela → lista, `- ` → `• `, `[texto](link)` → `texto: link`). O que já
 * está no jeito do WhatsApp fica como está.
 */
export function paraOWhatsapp(texto: unknown): string {
  const bruto = String(texto ?? '');
  if (!bruto.trim()) return '';
  const { texto: semLinks, links } = guardarLinks(linksDoMarkdown(bruto));
  const t = acabamento(arrumarLinhas(semLinks, true))
    .replace(/\*\*\*(?=\S)([^\n]*?\S)\*\*\*/g, '*_$1_*')
    .replace(/\*\*(?=\S)([^\n]*?\S)\*\*/g, '*$1*')
    .replace(/(?<![\p{L}\p{N}])__(?=\S)([^\n]*?\S)__(?![\p{L}\p{N}])/gu, '_$1_')
    .replace(/~~(?=\S)([^\n]*?\S)~~/g, '~$1~');
  return devolverLinks(t, links);
}

/**
 * O texto para um canal sem formatação (Direct, Messenger, chat do iFood e da 99, comentário, título de botão): sem as
 * marcas de negrito, itálico e riscado, título e tabela em texto, listas com "•".
 */
export function semFormatacao(texto: unknown): string {
  const bruto = String(texto ?? '');
  if (!bruto.trim()) return '';
  const { texto: semLinks, links } = guardarLinks(linksDoMarkdown(bruto));
  return devolverLinks(semEnfase(acabamento(arrumarLinhas(semLinks, false))), links);
}

/** "❤" sem o seletor de emoji é o mesmo coração. */
function normalizarEmoji(e: string): string {
  const t = String(e ?? '').trim();
  return t === '❤' ? '❤️' : t;
}

// As reações na ordem de procura: o "❤" sem o seletor depois do "❤️" (senão o seletor sobraria no texto).
const REACOES_NA_PROCURA: readonly string[] = [...REACOES, '❤'];
const EMOJI_NO_COMECO = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u{FE0F}|\u{200D}|\u{20E3})+/u;
// O que gruda num emoji e faz dele outro ("👍🏽", "❤️‍🔥"): a reação só vale inteira, sem isso colado.
const COLA_DEPOIS = /^[\u{1F3FB}-\u{1F3FF}\u{FE0F}\u{200D}\u{20E3}]/u;
const COLA_ANTES = /\u{200D}$/u;

/** O que sobra da linha da reação: sem o separador que o modelo põe entre o emoji e a frase ("😊 — Que bom!"). */
function arrumarResto(resto: string): string {
  return resto.replace(/^[\s\-–—:|,.]+/, '').replace(/[\s\-–—:|]+$/, '').trim();
}

/**
 * O que vem depois de `REACAO:` (19ª rodada da avaliação, D9 — ERR-1398): o modelo às vezes escreve a frase na MESMA
 * linha ("REACAO: 😊 Que bom que gostou!"). Antes a linha inteira saía e nada reagia (o emoji não era só um dos
 * permitidos): o cliente ficava sem resposta nenhuma — na loja real, 2 das 3 reações desde 29/11. Agora:
 *  • a reação permitida no começo (ou, se não houver, no fim) da linha vira a reação, e o resto é texto;
 *  • um emoji fora da lista no começo não reage, e a frase depois dele fica;
 *  • sem emoji no começo nem reação no fim ("REACAO: nenhuma"), a linha sai inteira, como sempre.
 */
export function partirAReacao(conteudo: unknown): { reacao: Reacao | null; resto: string } {
  const c = String(conteudo ?? '').trim();
  for (const r of REACOES_NA_PROCURA) {
    const depois = c.slice(r.length);
    if (c.startsWith(r) && !COLA_DEPOIS.test(depois)) return { reacao: normalizarEmoji(r) as Reacao, resto: arrumarResto(depois) };
  }
  for (const r of REACOES_NA_PROCURA) {
    const antes = c.slice(0, c.length - r.length);
    if (c.endsWith(r) && !COLA_ANTES.test(antes)) return { reacao: normalizarEmoji(r) as Reacao, resto: arrumarResto(antes) };
  }
  const emoji = EMOJI_NO_COMECO.exec(c);
  if (emoji) return { reacao: null, resto: arrumarResto(c.slice(emoji[0].length)) };
  return { reacao: null, resto: '' };
}

/**
 * A linha `REACAO: ❤️` que o modelo escreve: sai do texto (o cliente nunca a vê, em canal nenhum) e, se o emoji é um
 * dos permitidos, vira a reação. Mais de uma linha: vale a primeira que serve. A frase escrita na mesma linha
 * ("REACAO: 😊 Que bom!") fica no texto, no lugar da linha (`partirAReacao`).
 */
export function separarReacao(texto: unknown): { texto: string; reacao: Reacao | null } {
  let reacao: Reacao | null = null;
  const linhas: string[] = [];
  for (const l of String(texto ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    const m = LINHA_DA_REACAO.exec(l);
    if (!m) {
      linhas.push(l);
      continue;
    }
    const partida = partirAReacao(m[1]);
    if (!reacao && partida.reacao) reacao = partida.reacao;
    if (partida.resto) linhas.push(partida.resto);
  }
  return { texto: linhas.join('\n').replace(/\n{3,}/g, '\n\n').trim(), reacao };
}

/**
 * A resposta que é SÓ uma reação que não vale ("REACAO: 🤝", "REACAO: nenhuma"): tirada a linha, não sobra nada para mandar.
 * Quem responde encerra a vez sem texto — antes o envio recusava com "Nada para enviar" e virava erro no registro (ERR-2005).
 */
export function soReacaoQueNaoVale(texto: unknown): boolean {
  if (!String(texto ?? '').trim()) return false;
  const { texto: resto, reacao } = separarReacao(texto);
  return !resto && !reacao;
}

/**
 * A linha `OPCOES: a | b | c` que ficou no meio do texto (o fluxo do n8n só tira a da ÚLTIMA linha): sai do texto e
 * vira as opções (até 10). Mais de uma linha: vale a última.
 */
export function separarOpcoesSoltas(texto: unknown): { texto: string; opcoes: Array<{ titulo: string }> } {
  let opcoes: Array<{ titulo: string }> = [];
  const t = tirarLinhas(texto, LINHA_DAS_OPCOES, (m) => {
    const achadas = String(m[1] ?? '')
      .split('|')
      .map((s) => semFormatacao(s).trim())
      .filter(Boolean)
      .slice(0, 10)
      .map((titulo) => ({ titulo }));
    if (achadas.length) opcoes = achadas;
  });
  return { texto: t, opcoes };
}

/**
 * Os passos do PRINT DE AJUDA (D3 — protótipo `regem-atendente-alergenos-agendado.html`, parte 3, F2 opção A): uma imagem
 * pronta por passo do cardápio, com uma loja de demonstração, em `frontend/public/ajuda/print-<passo>.png`.
 */
export const PASSOS_DO_PRINT = ['produto', 'adicionais', 'carrinho', 'endereco', 'pagamento', 'acompanhar'] as const;
export type PassoDoPrint = (typeof PASSOS_DO_PRINT)[number];
const LINHA_DO_PRINT = /^[ \t]*PRINT[ \t]*:[ \t]*(.*?)[ \t]*$/i;
const semAcentoMinusculo = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * A linha `PRINT: carrinho` que o robô escreve: sai do texto em todo canal (o cliente nunca a vê) e, se o passo é um dos
 * seis, vira o print daquele passo (só no WhatsApp, só com a loja com o ajuste ligado — quem decide é a porta da
 * resposta). Mais de uma linha: vale a primeira que serve (F3: um print por resposta).
 */
export function separarPrint(texto: unknown): { texto: string; print: PassoDoPrint | null } {
  let print: PassoDoPrint | null = null;
  const t = tirarLinhas(texto, LINHA_DO_PRINT, (m) => {
    const p = semAcentoMinusculo(semFormatacao(m[1] ?? '').trim()).replace(/[^a-z]/g, '');
    if (!print && (PASSOS_DO_PRINT as readonly string[]).includes(p)) print = p as PassoDoPrint;
  });
  return { texto: t, print };
}

const LINHA_DO_LOCAL = /^[ \t]*LOCAL(?:IZA[CÇ][AÃ]O)?[ \t]*:[ \t]*(.*?)[ \t]*$/i;

/**
 * A linha `LOCAL: loja` que o robô escreve quando perguntam onde fica a loja (D5): sai do texto em todo canal e, no
 * WhatsApp, vira a localização da loja (o alfinete 📍 do mapa) — só com as coordenadas cadastradas.
 */
export function separarLocal(texto: unknown): { texto: string; local: boolean; pedirLocal: boolean } {
  let local = false;
  // `LOCAL: pedir` (22/12/2026, ERR-1873): o atendente PEDE a localização do cliente — na API oficial a mensagem vai com o
  // botão "Enviar localização" (`location_request_message`); na conexão por QR, só o texto (ela não tem o botão).
  let pedirLocal = false;
  const linhas: string[] = [];
  for (const l of String(texto ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    const m = LINHA_DO_LOCAL.exec(l);
    if (!m) {
      linhas.push(l);
      continue;
    }
    const valor = semAcentoMinusculo(semFormatacao(m[1] ?? '').trim());
    if (valor.replace(/[^a-z]/g, '') === 'loja') local = true;
    // "LOCAL: pedir" — o que veio na MESMA linha depois do valor é texto do cliente e fica (ERR-1398).
    const pedir = /^[*_]*pedir(?![A-Za-zÀ-ÿ])[*_]*(?:[ \t]+localiza[cç][aã]o)?[ \t]*[.,;!]?[ \t]*(.*)$/i.exec(semFormatacao(m[1] ?? '').trim());
    if (pedir) {
      pedirLocal = true;
      if (pedir[1].trim()) linhas.push(pedir[1].trim());
    }
  }
  return { texto: linhas.join('\n').replace(/\n{3,}/g, '\n\n').trim(), local, pedirLocal };
}

/** Na conexão por QR Code (Evolution) não há o botão "Enviar localização": o caminho no WhatsApp vai escrito (ERR-1873). */
export const CAMINHO_DA_LOCALIZACAO = 'Para mandar: toque no clipe 📎 (no iPhone, no ＋) → Localização → Enviar localização atual.';

/**
 * O texto do pedido de localização SEM o botão (a conexão por QR Code): o atendente diz "toque no botão" — o caminho escrito
 * diz onde ele fica. Garantido no envio, não na instrução (V133). Já escrito → não repete.
 */
export function comOCaminhoDaLocalizacao(texto: string, semBotao: boolean): string {
  const t = String(texto ?? '').trim();
  if (!semBotao || t.includes(CAMINHO_DA_LOCALIZACAO)) return t;
  return t ? `${t}\n\n${CAMINHO_DA_LOCALIZACAO}` : CAMINHO_DA_LOCALIZACAO;
}

// `CARDAPIO: imagem` (também "imagens", "foto", "fotos", "em imagens"; negrito e itálico do WhatsApp tolerados). Só a
// linha com esse valor é de controle — "Cardápio: lanches e porções" é texto do cliente e fica.
const LINHA_DO_CARDAPIO = /^[ \t]*[*_]*CARD[AÁ]PIO[*_]*[ \t]*:[ \t]*[*_]*(?:em[ \t]+)?(?:imagens|imagem|fotos?)(?![\p{L}\d])[*_]*[ \t]*[.,;!]?[ \t]*(.*)$/iu;

/**
 * A linha `CARDAPIO: imagem` que o atendente escreve quando o cliente pede o cardápio em foto/imagem, diz que o link não
 * abre ou que está sem internet (PC-4, pedido do dono de 11/12/2026): sai do texto em todo canal e, no WhatsApp, vira as
 * folhas do cardápio em imagem (`cardapio-em-imagem`). O que veio na MESMA linha depois do valor é texto do cliente e fica
 * (ERR-1398).
 */
export function separarCardapio(texto: unknown): { texto: string; cardapio: boolean } {
  let cardapio = false;
  const linhas: string[] = [];
  for (const l of String(texto ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    const m = LINHA_DO_CARDAPIO.exec(l);
    if (!m) {
      linhas.push(l);
      continue;
    }
    cardapio = true;
    if (m[1].trim()) linhas.push(m[1].trim());
  }
  return { texto: linhas.join('\n').replace(/\n{3,}/g, '\n\n').trim(), cardapio };
}

/**
 * A localização da loja para mandar (D5): as coordenadas do cadastro (Delivery › Configurações › Dados da loja), o nome e o
 * endereço em texto. Sem coordenadas que sirvam (vazias, fora do mapa ou 0,0): null — não manda nada.
 */
export function localizacaoDaLoja(cfg: any): { latitude: number; longitude: number; nome: string; endereco: string } | null {
  const lat = Number(cfg?.endLat);
  const lng = Number(cfg?.endLng);
  if (cfg?.endLat == null || cfg?.endLng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return null;
  const endereco = [
    [cfg?.endRua, cfg?.endNumero].filter(Boolean).join(', '),
    cfg?.endBairro,
    [cfg?.endCidade, cfg?.endEstado].filter(Boolean).join(' - '),
  ]
    .filter(Boolean)
    .join(' · ');
  return { latitude: lat, longitude: lng, nome: String(cfg?.nomePublico ?? '').trim() || 'Nossa loja', endereco };
}

/** O endereço público da imagem do passo (o app da nuvem serve `public/ajuda/`). */
export function urlDoPrint(passo: PassoDoPrint, env: NodeJS.ProcessEnv = process.env): string {
  // O app que serve `public/` (o mesmo endereço das imagens do "como faço" do Mister — `enderecoDoApp`).
  const base = (env.APP_URL || env.CARDAPIO_PUBLIC_URL || 'https://app.dmsregem.com').replace(/\/+$/, '');
  return `${base}/ajuda/print-${passo}.png`;
}

/** Os balões da resposta estão ligados nesta instalação (`ROBO_BALOES=1` — nasce desligado; o dono liga). */
export function baloesLigados(env: NodeJS.ProcessEnv = process.env): boolean {
  return /^(1|true|sim|ligado)$/i.test(String(env.ROBO_BALOES ?? '').trim());
}

/**
 * A resposta em balões, como uma pessoa escreve no WhatsApp: a resposta longa (a partir de `BALAO_MINIMO` letras) com
 * parágrafos vira até `MAX_BALOES` mensagens, pelas linhas em branco. O bloco que termina em ":" (o que apresenta uma
 * lista) fica junto do seguinte; com blocos demais, os do meio se juntam. Curta ou sem parágrafo: um balão só.
 */
export function emBaloes(texto: unknown, max = MAX_BALOES): string[] {
  const t = String(texto ?? '').trim();
  if (!t) return [];
  if (t.length < BALAO_MINIMO || max < 2) return [t];
  const blocos: string[] = [];
  for (const b of t.split(/\n[ \t]*\n+/).map((x) => x.trim()).filter(Boolean)) {
    const ultimo = blocos.length - 1;
    if (ultimo >= 0 && /:\s*$/.test(blocos[ultimo])) blocos[ultimo] = `${blocos[ultimo]}\n${b}`;
    else blocos.push(b);
  }
  if (blocos.length < 2) return [t];
  if (blocos.length <= max) return blocos;
  return [...blocos.slice(0, max - 2), blocos.slice(max - 2, -1).join('\n\n'), blocos[blocos.length - 1]];
}

/** Quanto esperar (com o "digitando…") antes do próximo balão: pelo tamanho dele, entre 0,8 s e 2,2 s. */
export function pausaAntesDoBalao(balao: string): number {
  return Math.min(2200, 800 + 8 * String(balao ?? '').length);
}
