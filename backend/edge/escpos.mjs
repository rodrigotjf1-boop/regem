// Construtor de comandos ESC/POS para impressoras termicas (cozinha/cupom).
// Converte o TEXTO do job (renderTicket/renderViaCliente do backend) em bytes
// ESC/POS, interpretando as convencoes que o backend ja emite:
//   '*** ... ***'      -> titulo (centralizado, negrito, fonte dupla)
//   '>>> SENHA n <<<'  -> destaque (centralizado, fonte dupla)
//   '  ** OBS: ...'    -> observacao (negrito)
//   '  >> ...' / '   ' -> complemento/indentado (mantem recuo)
//   '----'             -> separador
// Acentos sao transliterados para ASCII: evita lixo por divergencia de codepage
// entre impressoras (robustez > acento; os tickets ja sao majoritariamente ASCII).

import { spawn } from 'node:child_process';
import { appendFileSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const ESC = 0x1b;
const GS = 0x1d;

// ---- primitivos ESC/POS ----
const init = () => [ESC, 0x40]; // ESC @  (reset)
const boldOn = () => [ESC, 0x45, 1]; // ESC E 1
const boldOff = () => [ESC, 0x45, 0]; // ESC E 0
const align = (n) => [ESC, 0x61, n]; // 0=esq 1=centro 2=dir
const fontA = () => [ESC, 0x4d, 0]; // ESC M 0 (fonte normal ~12x24)
const fontB = () => [ESC, 0x4d, 1]; // ESC M 1 (fonte pequena/condensada ~9x17)
const sizeNormal = () => [GS, 0x21, 0x00]; // GS ! 0
const sizeDouble = () => [GS, 0x21, 0x11]; // GS ! (dupla largura+altura)
// Magnificacao inteira 1..4 (GS ! n = (w-1)<<4 | (h-1)); 1=normal, 2=dupla.
const sizeMag = (n) => {
  const m = Math.max(0, Math.min(3, (Number(n) || 1) - 1));
  return [GS, 0x21, (m << 4) | m];
};
const feed = (n) => [ESC, 0x64, n]; // ESC d n  (avanca n linhas)
const beep = (n = 2, t = 3) => [ESC, 0x42, n, t]; // ESC B n t  (bipe)
// Corte parcial com avanco (compat. Epson/genericas): GS V 66 n
const cut = () => [GS, 0x56, 66, 0x00];
// Abre a gaveta de dinheiro (kick drawer): ESC p m t1 t2 — pino 0, pulso ~50/200ms. Emitido
// quando o conteudo do ticket tem uma linha '@GAVETA' (o gerador do cupom decide quando pedir).
const abrirGaveta = () => [ESC, 0x70, 0x00, 0x19, 0xfa];

// Remove acentos/diacriticos -> ASCII. Mantem legivel em qualquer codepage.
function ascii(s) {
  return String(s == null ? '' : s)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // remove diacriticos
    .replace(/[^\x20-\x7e]/g, ''); // descarta o que nao for ASCII imprimivel
}

// ---- Página de código (acentos) — mig 269, por impressora ----
// Sem página configurada, os acentos viram letra sem acento (seguro em qualquer impressora —
// comportamento de sempre). Com a página, o ticket sai acentuado: ESC t n seleciona a tabela
// (numeração Epson, seguida pelas térmicas ESC/POS nacionais — Elgin, Bematech em modo ESC/POS,
// Epson, Daruma) e cada caractere vira o byte dela. O que não existe na tabela cai na letra
// sem acento, então nunca sai lixo.
const PAGINAS = {
  // PC860 — Português
  cp860: {
    n: 3,
    mapa: {
      'Ç': 0x80, 'ü': 0x81, 'é': 0x82, 'â': 0x83, 'ã': 0x84, 'à': 0x85, 'Á': 0x86, 'ç': 0x87,
      'ê': 0x88, 'Ê': 0x89, 'è': 0x8a, 'Í': 0x8b, 'Ô': 0x8c, 'ì': 0x8d, 'Ã': 0x8e, 'Â': 0x8f,
      'É': 0x90, 'À': 0x91, 'È': 0x92, 'ô': 0x93, 'õ': 0x94, 'ò': 0x95, 'Ú': 0x96, 'ù': 0x97,
      'Ì': 0x98, 'Õ': 0x99, 'Ü': 0x9a, '¢': 0x9b, '£': 0x9c, 'Ù': 0x9d, 'Ó': 0x9f, 'á': 0xa0,
      'í': 0xa1, 'ó': 0xa2, 'ú': 0xa3, 'ñ': 0xa4, 'Ñ': 0xa5, 'ª': 0xa6, 'º': 0xa7, '¿': 0xa8,
      'Ò': 0xa9, '°': 0xf8,
    },
  },
  // PC850 — Multilíngue (Europa ocidental)
  cp850: {
    n: 2,
    mapa: {
      'Ç': 0x80, 'ü': 0x81, 'é': 0x82, 'â': 0x83, 'ä': 0x84, 'à': 0x85, 'ç': 0x87, 'ê': 0x88,
      'ë': 0x89, 'è': 0x8a, 'ï': 0x8b, 'î': 0x8c, 'ì': 0x8d, 'Ä': 0x8e, 'É': 0x90, 'ô': 0x93,
      'ö': 0x94, 'ò': 0x95, 'û': 0x96, 'ù': 0x97, 'Ö': 0x99, 'Ü': 0x9a, '£': 0x9c, 'á': 0xa0,
      'í': 0xa1, 'ó': 0xa2, 'ú': 0xa3, 'ñ': 0xa4, 'Ñ': 0xa5, 'ª': 0xa6, 'º': 0xa7, '¿': 0xa8,
      'Á': 0xb5, 'Â': 0xb6, 'À': 0xb7, 'ã': 0xc6, 'Ã': 0xc7, 'Ê': 0xd2, 'Ë': 0xd3, 'È': 0xd4,
      'Í': 0xd6, 'Î': 0xd7, 'Ï': 0xd8, 'Ì': 0xde, 'Ó': 0xe0, 'Ô': 0xe2, 'Ò': 0xe3, 'õ': 0xe4,
      'Õ': 0xe5, 'Ú': 0xe9, 'Û': 0xea, 'Ù': 0xeb, '°': 0xf8,
    },
  },
};
export function paginaDeCodigo(codepage) {
  return PAGINAS[String(codepage || '').toLowerCase()] ?? null;
}
// Texto → bytes: ASCII imprimível direto; acento pela página (se houver); o resto sem acento.
function codificar(s, pagina) {
  if (!pagina) return [...Buffer.from(ascii(s), 'ascii')];
  const out = [];
  for (const ch of String(s == null ? '' : s).normalize('NFC')) {
    const c = ch.charCodeAt(0);
    if (c >= 0x20 && c <= 0x7e) out.push(c);
    else if (pagina.mapa[ch] != null) out.push(pagina.mapa[ch]);
    else out.push(...Buffer.from(ascii(ch), 'ascii'));
  }
  return out;
}
// Mesmo comprimento que o texto impresso (para alinhar colunas): um caractere = um byte.
function limpo(s, pagina) {
  if (!pagina) return ascii(s);
  let r = '';
  for (const ch of String(s == null ? '' : s).normalize('NFC')) {
    const c = ch.charCodeAt(0);
    r += (c >= 0x20 && c <= 0x7e) || pagina.mapa[ch] != null ? ch : ascii(ch);
  }
  return r;
}

const colsDe = (largura) => (Number(largura) === 58 ? 32 : 48);

// Quebra a linha em varias respeitando a largura e preservando o recuo.
function wrap(texto, cols) {
  const t = texto.replace(/\s+$/,'');
  if (t.length <= cols) return [t];
  const recuo = (t.match(/^\s*/) || [''])[0];
  const palavras = t.trim().split(/\s+/);
  const linhas = [];
  let atual = recuo;
  for (const p of palavras) {
    const cand = atual.trim() ? `${atual} ${p}` : `${recuo}${p}`;
    if (cand.length > cols && atual.trim()) {
      linhas.push(atual);
      atual = `${recuo}${p}`;
    } else {
      atual = cand;
    }
  }
  if (atual.trim()) linhas.push(atual);
  return linhas.length ? linhas : [''];
}

// A linha de duas colunas na largura da bobina (IMP-R1-14): a direita (o valor) nunca é cortada.
// Cabe tudo → uma linha com a direita alinhada. Não cabe → a esquerda quebra em palavras na
// largura que sobra depois do valor; as primeiras linhas levam só a descrição e a última leva o
// valor alinhado à direita. Valor maior que a bobina (não acontece com dinheiro) → o corte antigo.
export function linhasDuasColunas(left, right, cols) {
  if (left.length + right.length < cols) return [left + ' '.repeat(cols - left.length - right.length) + right];
  if (!right) return wrap(left, cols).map((l) => l.slice(0, cols));
  // A direita LONGA (IMP-R2-12, auditoria de Impressão, 29/11/2026): um texto (o endereço agrupado com o nome do cliente) não
  // cabe ao lado da esquerda — reservá-lo cortava o fim ("Rua das Laranjeiras, 12" sem o 0 nem o apartamento). O valor curto
  // (dinheiro) continua reservado à direita (IMP-R1-14); o longo sai INTEIRO nas linhas de baixo, depois da esquerda.
  const largura = cols - right.length - 1;
  if (right.length > Math.floor(cols / 2) || largura < 4) return [...emPedacos(left, cols), ...emPedacos(right, cols)];
  const partes = [];
  for (const l of wrap(left, largura)) {
    // A palavra maior que a largura (sem espaço para quebrar) é cortada em pedaços.
    for (let i = 0; i < l.length || i === 0; i += largura) partes.push(l.slice(i, i + largura));
  }
  const ultima = partes.pop() ?? '';
  return [...partes, ultima + ' '.repeat(cols - ultima.length - right.length) + right];
}

// O texto inteiro em linhas da bobina: quebra nas palavras e corta em pedaços a palavra maior que a linha (nada some).
function emPedacos(texto, cols) {
  const partes = [];
  for (const l of wrap(texto, cols)) {
    for (let i = 0; i < l.length || i === 0; i += cols) partes.push(l.slice(i, i + cols));
  }
  return partes;
}

// Classifica a linha do ticket e devolve o estilo a aplicar.
function estilo(linhaBruta) {
  const l = linhaBruta.trim();
  if (/^\*{2,}.*\*{2,}$/.test(l) || /^\*{3}/.test(l))
    return { align: 1, bold: true, size: 'double' };
  if (/^>>>.*<<<$/.test(l) || /^>>> SENHA/i.test(l))
    return { align: 1, bold: true, size: 'double' };
  if (/^\*\*\s*OBS|OBS:/i.test(l) || /^\*\*/.test(l))
    return { align: 0, bold: true, size: 'normal' };
  return { align: 0, bold: false, size: 'normal' };
}

// ---- Código de barras / QR (etiquetas de validade, mig 136) ----
// Code128 (m=73), code set B: GS k 73 n {B<dados>
function barcode128(data) {
  const d = '{B' + String(data);
  const bytes = [...Buffer.from(ascii(d), 'ascii')];
  return [GS, 0x48, 0x02, GS, 0x77, 0x02, GS, 0x68, 0x50, GS, 0x6b, 73, bytes.length, ...bytes];
}
// EAN-13 (m=67): 12 dígitos (dígito verificador calculado pela impressora).
function barcodeEan13(data) {
  const d = String(data).replace(/\D/g, '').slice(0, 12).padStart(12, '0');
  const bytes = [...Buffer.from(d, 'ascii')];
  return [GS, 0x48, 0x02, GS, 0x77, 0x03, GS, 0x68, 0x50, GS, 0x6b, 67, bytes.length, ...bytes];
}
// O TAMANHO DO QR PELA BOBINA (IMP-R2-11, auditoria de Impressão, 29/11/2026): o módulo era fixo em 6 pontos. O QR da DANFE em
// CONTINGÊNCIA leva a assinatura no endereço (~450 bytes): a matriz passa de 80 módulos e, com 6 pontos cada, fica mais larga
// que o papel inteiro de 58 mm (~384 pontos úteis a 203 dpi). Agora o módulo sai da versão do QR (o que a impressora escolhe
// para esses bytes no nível de correção M) e da largura útil, com 4 módulos de margem de cada lado; teto de 6 (o de antes).
// Capacidade em BYTES do QR modelo 2 no nível M, versões 1 a 40 (ISO/IEC 18004, tabela 7).
const QR_CAPACIDADE_BYTE_M = [
  0, 14, 26, 42, 62, 84, 106, 122, 152, 180, 213, 251, 287, 331, 362, 412, 450, 504, 560, 624, 666, 711, 779, 857, 911, 997,
  1059, 1125, 1190, 1264, 1370, 1452, 1538, 1628, 1722, 1809, 1911, 1989, 2099, 2213, 2331,
];
/** A menor versão do QR (nível M, modo byte) que comporta `nBytes`; null = não cabe em QR nenhum. */
export function versaoDoQr(nBytes) {
  for (let v = 1; v <= 40; v++) if (QR_CAPACIDADE_BYTE_M[v] >= nBytes) return v;
  return null;
}
/** Pontos úteis da cabeça térmica a 203 dpi: 48 mm no papel de 58, 72 mm no de 80. */
export const PONTOS_UTEIS = (largura) => (Number(largura) === 58 ? 384 : 576);
/** O módulo (pontos por quadradinho) que faz o QR caber na bobina com a margem; 0 = não cabe de jeito legível. */
export function moduloDoQr(nBytes, largura) {
  const v = versaoDoQr(nBytes);
  if (!v) return 0;
  const modulos = 17 + 4 * v;
  const m = Math.min(6, Math.floor(PONTOS_UTEIS(largura) / (modulos + 8)));
  return m >= 2 ? m : 0; // com 1 ponto por módulo a térmica não dá leitura confiável
}
// QR Code via GS ( k (modelo 2). Sem `largura` (chamada antiga): o módulo de sempre, 6.
function qrCode(data, largura) {
  const d = [...Buffer.from(ascii(data), 'ascii')];
  const len = d.length + 3;
  const pL = len & 0xff, pH = (len >> 8) & 0xff;
  const model = [GS, 0x28, 0x6b, 4, 0, 0x31, 0x41, 0x32, 0x00];
  const modulo = largura == null ? 6 : moduloDoQr(d.length, largura) || 2;
  const size = [GS, 0x28, 0x6b, 3, 0, 0x31, 0x43, modulo];
  const err = [GS, 0x28, 0x6b, 3, 0, 0x31, 0x45, 0x31];
  const store = [GS, 0x28, 0x6b, pL, pH, 0x31, 0x50, 0x30, ...d];
  const print = [GS, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30];
  return [...model, ...size, ...err, ...store, ...print];
}

// Renderiza uma ETIQUETA de validade (texto + código de barras/QR). O backend emite:
//   '@ETIQUETA' (marcador), '@B<texto>' (negrito), texto puro,
//   '@BARCODE:code128|ean13:<cod>', '@QR:<payload>'.
function renderEtiqueta(conteudo, largura) {
  const moderna = dadosDaEtiqueta(conteudo);
  if (moderna) return renderEtiquetaModernaBobina(moderna, largura);
  const cols = colsDe(largura);
  const out = [];
  const push = (arr) => out.push(...arr);
  const texto = (s) => push([...Buffer.from(ascii(s), 'ascii')]);
  push(init());
  push(align(1)); // etiqueta centralizada
  for (const raw of String(conteudo ?? '').split(/\r?\n/)) {
    if (raw.startsWith('@ETIQUETA')) continue; // header (@ETIQUETA:LxA) — bobina ignora o tamanho
    if (raw.startsWith('@QR:')) { push(qrCode(raw.slice(4), largura)); push([0x0a]); continue; }
    if (raw.startsWith('@BARCODE:')) {
      const [, tipo, cod] = raw.split(':');
      push(tipo === 'ean13' ? barcodeEan13(cod) : barcode128(cod));
      push([0x0a]);
      continue;
    }
    const bold = raw.startsWith('@B');
    const linha = bold ? raw.slice(2) : raw;
    if (bold) push(boldOn());
    for (const parte of wrap(linha, cols)) { texto(parte); push([0x0a]); }
    if (bold) push(boldOff());
  }
  push(sizeNormal()); push(boldOff()); push(align(0));
  push(feed(2));
  push(cut());
  return Buffer.from(out);
}

// Monta o Buffer completo de um ticket a partir do texto do job.
// `linguagem` (mig 180) roteia a ETIQUETA por modelo de impressora:
//   'zpl' (Zebra/Elgin L42/Argox) | 'epl' (EPL2/PPLB) | 'escpos'/undefined (bobina).
export function renderEscpos(conteudo, largura = 80, linguagem, codepage) {
  const s = String(conteudo ?? '');
  // Etiqueta de validade: caminho próprio por MODELO da impressora.
  if (s.startsWith('@ETIQUETA')) {
    const lang = String(linguagem || 'escpos').toLowerCase();
    if (lang === 'zpl') return renderEtiquetaZpl(s);
    if (lang === 'epl') return renderEtiquetaEpl(s);
    return renderEtiqueta(s, largura); // térmica de bobina (ESC/POS)
  }
  const cols = colsDe(largura);
  const out = [];
  const push = (arr) => out.push(...arr);
  const pagina = paginaDeCodigo(codepage);
  const texto = (s) => push(codificar(s, pagina));

  push(init());
  if (pagina) push([ESC, 0x74, pagina.n]); // ESC t n — seleciona a página de código
  const linhas = String(conteudo ?? '').split(/\r?\n/);
  for (const linhaRaw of linhas) {
    // Gaveta de dinheiro (P4): linha '@GAVETA' abre a gaveta (kick drawer) sem imprimir nada.
    if (linhaRaw.trim() === '@GAVETA') {
      push(abrirGaveta());
      continue;
    }
    // QR do cupom por perfil (Fase 3): '@QR:<dados>' vira um QR centralizado.
    if (linhaRaw.startsWith('@QR:')) {
      const dados = linhaRaw.slice(4);
      if (!moduloDoQr(Buffer.byteLength(ascii(dados)), largura)) {
        // Não cabe na bobina de jeito legível (IMP-R2-11): diz isso no papel e imprime o endereço em texto — nunca um QR cortado.
        push(align(0));
        for (const l of [`QR nao cabe no papel de ${Number(largura) === 58 ? 58 : 80} mm. Consulte em:`, ...emPedacos(ascii(dados), cols)]) {
          texto(l);
          push([0x0a]);
        }
        continue;
      }
      push(align(1)); push(qrCode(dados, largura)); push([0x0a]); push(align(0));
      continue;
    }
    // Duas colunas (Fase 4): '@LR<esq>|<dir>' — esquerda + direita alinhada,
    // preenchendo a largura da bobina. Se não couber, a coluna da DIREITA (o valor) é reservada
    // primeiro e a esquerda quebra na largura que sobra — o valor sai na última linha (IMP-R1-14:
    // antes a linha era cortada no fim e o preço da alteração sumia no papel de 58 mm).
    if (linhaRaw.startsWith('@LR')) {
      const body = linhaRaw.slice(3);
      const bar = body.indexOf('|');
      const left = limpo(bar >= 0 ? body.slice(0, bar) : body, pagina);
      const right = limpo(bar >= 0 ? body.slice(bar + 1) : '', pagina);
      push(align(0)); push(fontA()); push(sizeNormal());
      for (const l of linhasDuasColunas(left, right, cols)) { texto(l); push([0x0a]); }
      continue;
    }
    // Marcadores LIMPOS do cupom por perfil (removidos do texto): @C centro, @R
    // direita, @B negrito — combináveis (@CB, @RB). Sem prefixo, cai no estilo()
    // legado (mantém '*** ***'/'** OBS' funcionando).
    let linha = linhaRaw;
    let alignForce = null;
    let boldForce = false;
    let sizeForce = null; // magnificacao 2..4, ou null
    let smallForce = false; // Font B (fonte pequena embutida)
    // Flags: C centro, R direita, B negrito, S fonte pequena (Font B), D fonte
    // grande. D sozinho = 2x (compat.); D3/D4 = 3x/4x. Combinaveis (@CBSD3).
    // Digito so vem depois do D.
    const pm = linha.match(/^@((?:[CRBS]|D[2-4]?)+)(?: |\b)/);
    if (pm) {
      const f = pm[1];
      if (f.includes('C')) alignForce = 1;
      if (f.includes('R')) alignForce = 2;
      if (f.includes('B')) boldForce = true;
      if (f.includes('S')) smallForce = true;
      if (f.includes('D')) { const md = f.match(/D([2-4])/); sizeForce = md ? Number(md[1]) : 2; }
      linha = linha.slice(pm[0].length);
    }
    const st = estilo(linha);
    const al = alignForce != null ? alignForce : st.align;
    const bold = boldForce || st.bold;
    // Normaliza tamanho para magnificacao numerica (estilo() legado usa 'double').
    const mag = sizeForce != null ? sizeForce : st.size === 'double' ? 2 : 1;
    push(align(al));
    push(smallForce ? fontB() : fontA());
    push(sizeMag(mag));
    if (bold) push(boldOn());
    // Font B (~2/3 da largura) cabe mais coluna por linha.
    const colsFonte = smallForce ? Math.floor((cols * 4) / 3) : cols;
    for (const parte of wrap(linha, Math.floor(colsFonte / mag))) {
      texto(parte);
      push([0x0a]); // LF
    }
    if (bold) push(boldOff());
  }
  // rodape: reseta estilo, avanca, bipa e corta
  push(sizeNormal());
  push(fontA());
  push(boldOff());
  push(align(0));
  push(feed(3));
  push(beep(2, 3));
  push(cut());
  return Buffer.from(out);
}

// ---- Etiquetadoras (ZPL / EPL) — mig 180 ----
// Interpreta o MESMO texto do job da etiqueta (@ETIQUETA:LxA, @B<texto>, texto,
// @BARCODE:tipo:cod, @QR:cod) e gera a linguagem da etiquetadora, usando o TAMANHO
// (mm) do header. 203 dpi = 8 dots/mm (padrão Elgin L42/Zebra desktop).
const DPMM = 8;
function parseEtiqueta(conteudo) {
  const linhas = String(conteudo ?? '').split(/\r?\n/);
  let tamanho = '40x40';
  const textos = []; // { texto, bold }
  let code = null; // { tipo:'code128'|'ean13'|'qr'|'plain', valor }
  for (const raw of linhas) {
    if (raw.startsWith('@ETIQUETA')) {
      const m = raw.match(/(\d+)\s*x\s*(\d+)/i);
      if (m) tamanho = `${m[1]}x${m[2]}`;
      continue;
    }
    if (raw.startsWith('@QR:')) { code = { tipo: 'qr', valor: raw.slice(4) }; continue; }
    if (raw.startsWith('@BARCODE:')) {
      const [, tipo, cod] = raw.split(':');
      code = { tipo: tipo || 'code128', valor: cod ?? '' };
      continue;
    }
    const bold = raw.startsWith('@B');
    const texto = bold ? raw.slice(2) : raw;
    if (texto.trim()) textos.push({ texto, bold });
    else if (!code && /^\d{6,}$/.test(raw.trim())) code = { tipo: 'plain', valor: raw.trim() };
  }
  const [w, h] = tamanho.split('x').map((x) => Number(x) || 40);
  return { textos, code, wMm: w, hMm: h };
}
const digits = (s) => String(s ?? '').replace(/\D/g, '').slice(0, 12).padStart(12, '0');
const zplEsc = (s) => ascii(s).replace(/[\^~]/g, ' '); // ^ e ~ são prefixos de comando ZPL
const eplEsc = (s) => ascii(s).replace(/"/g, "'"); // aspas fecham o dado EPL

function renderEtiquetaZpl(conteudo) {
  const { textos, code, wMm, hMm } = parseEtiqueta(conteudo);
  const W = Math.round(wMm * DPMM);
  const L = Math.round(hMm * DPMM);
  const moderna = dadosDaEtiqueta(conteudo);
  if (moderna && W >= MODERNO_MIN_W && L >= MODERNO_MIN_H) return Buffer.from(zplModerno(moderna, W, L), 'utf8');
  const out = ['^XA', '^CI28', `^PW${W}`, `^LL${L}`, '^LH0,0'];
  let y = 12;
  for (const t of textos) {
    const fh = t.bold ? 32 : 26;
    out.push(`^FO14,${y}^A0N,${fh},${fh}^FD${zplEsc(t.texto)}^FS`);
    y += fh + 6;
  }
  if (code) {
    y += 6;
    if (code.tipo === 'qr') out.push(`^FO14,${y}^BQN,2,5^FDLA,${zplEsc(code.valor)}^FS`);
    else if (code.tipo === 'ean13') out.push(`^FO14,${y}^BY2^BEN,60,Y,N^FD${digits(code.valor)}^FS`);
    else out.push(zplCode128(code.valor, y, W));
  }
  out.push('^XZ');
  return Buffer.from(out.join('\n') + '\n', 'utf8');
}

// Code128 na etiquetadora ZPL, sempre dentro da largura do modelo.
//
// A largura das barras é conta fechada: (início + símbolos + verificador) × 11 módulos
// + parada de 13, a 2 pontos por módulo (^BY2). No modo normal do ^BC cada caractere é
// um símbolo: os 12 dígitos do código da etiqueta dão 334 pontos (41,8 mm). No modelo
// de 40 mm (^PW320) a impressora cortava os últimos 28 pontos — a parada inteira — e
// nenhum leitor lia a etiqueta.
//
// Cabe com a margem branca que o leitor exige (10 módulos de cada lado)? A linha sai
// IGUAL à de sempre. Não cabe e o código é só de dígitos em pares? Vai compactado
// ('>;' abre o subconjunto C: um símbolo a cada dois dígitos, 202 pontos), centralizado.
// Nem assim? QR, que é o que cabe.
const C128_MODULO = 2;
const C128_MARGEM = 10 * C128_MODULO;
const c128Largura = (simbolos) => ((simbolos + 2) * 11 + 13) * C128_MODULO;
function zplCode128(valor, y, W) {
  const v = zplEsc(valor);
  if (14 + c128Largura(v.length) + C128_MARGEM <= W) return `^FO14,${y}^BY2^BCN,60,Y,N,N^FD${v}^FS`;
  if (/^(\d\d)+$/.test(v)) {
    const largura = c128Largura(v.length / 2);
    if (largura + 2 * C128_MARGEM <= W) {
      return `^FO${Math.round((W - largura) / 2)},${y}^BY2^BCN,60,Y,N,N^FD>;${v}^FS`;
    }
  }
  return `^FO14,${y}^BQN,2,${W >= 139 ? 5 : 3}^FDLA,${v}^FS`;
}

// ---- Modelo MODERNO da etiqueta de validade (escolha do dono, 06/10/2026) ----
//
// O desenho clássico empilha tudo numa coluna e nunca conferiu a ALTURA: com seis linhas o
// QR passava do fim da etiqueta de 40 mm e saía cortado (ERR-156). O moderno segue o padrão
// dos sistemas de etiqueta de rede: faixa preta com o produto, quem/quando à esquerda, QR
// à direita, e a VALIDADE com o dia da semana em caixa preta ao lado da data grande.
//
// COMO OS DADOS CHEGAM: na própria linha do cabeçalho —
//   '@ETIQUETA:60x40;v=2;d=<JSON em base64url>'
// O servidor de loja ANTIGO lê só o tamanho dessa linha e ignora o resto, e as linhas
// clássicas continuam no corpo do job: versão antiga imprime o clássico, sem erro. Dado
// ausente ou ilegível, etiqueta menor que 40 x 25 mm e etiquetadora EPL → clássico também.
//
// Tudo é posicionado por conta, em pontos (203 dpi = 8 por mm): nada passa da largura nem
// da altura. Sem acento de propósito — sai igual em qualquer etiquetadora.
const MODERNO_MIN_W = 320; // 40 mm
const MODERNO_MIN_H = 200; // 25 mm — menor que isso não cabe o QR
const DIAS_SEMANA = ['DOM', 'SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SAB'];
const dataBr = (s) => /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(s ?? ''));
function diaDaSemana(br) {
  const m = dataBr(br);
  // Meio-dia UTC: o dia da semana não depende do fuso da máquina.
  return m ? DIAS_SEMANA[new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], 12)).getUTCDay()] : '';
}
function dadosDaEtiqueta(conteudo) {
  const cabecalho = String(conteudo ?? '').split(/\r?\n/, 1)[0];
  const m = /;d=([A-Za-z0-9_-]+)/.exec(cabecalho);
  if (!m) return null;
  try {
    const d = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
    if (d?.m !== 'moderno' || !String(d.produto ?? '').trim() || !dataBr(d.validade)) return null;
    return d;
  } catch {
    return null; // cabeçalho estragado nunca derruba a impressão: sai o clássico
  }
}

// Largura média de um caractere da fonte 0 do ZPL, em fração da altura.
const LARG_MAIUSC = 0.54;
const LARG_MISTA = 0.47;
const LARG_NUM = 0.45;
const cabem = (largura, h, fator = LARG_MISTA) => Math.max(1, Math.floor(largura / (h * fator)));
const cortar = (t, n) => (t.length > n ? t.slice(0, Math.max(1, n - 1)).trimEnd() + '.' : t);
// Corta o texto para caber na largura. Texto todo em maiúsculas (código de lote) é mais
// largo que nome com minúsculas — medir os dois igual deixava o lote invadir o QR. Quem
// decide é o texto JÁ cortado: "LOTE X-77  Fornecedor" cortado vira só maiúsculas.
const caber = (t, largura, h) => {
  const curto = cortar(t, cabem(largura, h, LARG_MISTA));
  return curto === curto.toUpperCase() ? cortar(t, cabem(largura, h, LARG_MAIUSC)) : curto;
};

function zplModerno(d, Wreal, Hreal) {
  // Maior que 60 x 40: o MESMO desenho, ampliado (até 2x). As contas são feitas em pontos
  // "lógicos" e `u()` converte na hora de escrever.
  const s = Math.min(2, Math.max(1, Math.min(Wreal / 480, Hreal / 320)));
  const u = (n) => Math.round(n * s);
  const W = Math.floor(Wreal / s);
  // Etiqueta muito mais alta que larga (100 x 150): o desenho ocupa o topo, não se espalha.
  const H = Math.min(Math.floor(Hreal / s), 330);
  const z = ['^XA', '^CI28', `^PW${Wreal}`, `^LL${Hreal}`, '^LH0,0'];
  const caixa = (x, y, w, h, espessura = Math.min(w, h)) =>
    z.push(`^FO${u(x)},${u(y)}^GB${u(w)},${u(h)},${Math.max(1, u(espessura))}^FS`);
  const texto = (x, y, h, t, o = {}) =>
    z.push(
      `^FO${u(x)},${u(y)}^A0N,${u(h)},${u(o.larg ?? h)}${o.inv ? '^FR' : ''}` +
        `${o.bloco ? `^FB${u(o.bloco)},${o.linhas ?? 1},0,${o.alinha ?? 'L'}` : ''}^FD${t}^FS`,
    );

  const M = 8;
  const X = 12;
  const alta = H >= 300; // 37,5 mm: tem rodapé
  const media = H >= 230; // 29 mm: tem o rótulo VALIDADE
  const status = zplEsc(d.status ?? '').toUpperCase().slice(0, 12);
  const loja = zplEsc(d.loja ?? '');

  // 1) Faixa preta com o produto: a maior letra que couber numa linha; senão, duas linhas.
  const faixaH = alta ? 60 : media ? 46 : 38;
  caixa(M, M, W - 2 * M, faixaH);
  const nome = zplEsc(d.produto).toUpperCase();
  const largNome = W - 2 * M - 20;
  const h1 = (alta ? [44, 38, 32, 28] : media ? [34, 30, 26, 22] : [28, 24, 20]).find(
    (h) => nome.length * h * LARG_MAIUSC <= largNome,
  );
  if (h1) texto(M + 10, M + Math.round((faixaH - h1) / 2) + 2, h1, nome, { inv: true });
  else {
    const h2 = Math.floor((faixaH - 6) / 2);
    // Corta com folga: texto que sobra do bloco de duas linhas seria impresso por cima.
    const limite = Math.floor(cabem(largNome, h2, LARG_MAIUSC) * 1.7);
    texto(M + 10, M + 4, h2, cortar(nome, limite), { inv: true, bloco: largNome, linhas: 2 });
  }

  // 2) Validade, ancorada embaixo: dia da semana em caixa preta + data grande.
  const temRodape = alta && Boolean(status || loja);
  const rodapeH = temRodape ? 34 : 0;
  let caixaH = alta ? 54 : media ? 46 : 40;
  if (W < 400) caixaH = Math.min(caixaH, 46);
  const yCaixa = H - M - rodapeH - caixaH;
  const rotuloH = media ? 18 : 0;
  const yRotulo = yCaixa - rotuloH - 3;
  const yLinha = (rotuloH ? yRotulo : yCaixa) - 7;
  const fonteDia = caixaH - 8;
  const caixaW = Math.round(fonteDia * 2.45);
  const xData = X + caixaW + 12;
  const hData =
    [64, 56, 48, 42, 36, 30].find(
      (h) => h <= caixaH + 10 && 10 * Math.round(h * 0.94) * LARG_NUM <= W - X - xData,
    ) ?? 30;
  caixa(X, yLinha, W - 2 * X, 2, 2);
  if (rotuloH) {
    texto(X, yRotulo, 18, 'VALIDADE');
    // Sem rodapé (etiqueta média), a situação vai na linha do rótulo, à direita.
    if (!alta && status) texto(X, yRotulo, 18, status, { bloco: W - 2 * X, alinha: 'R' });
  }
  caixa(X, yCaixa, caixaW, caixaH);
  texto(X, yCaixa + 7, fonteDia, diaDaSemana(d.validade), { inv: true, bloco: caixaW, alinha: 'C' });
  texto(xData, yCaixa + Math.round((caixaH - hData) / 2) + 3, hData, d.validade, { larg: Math.round(hData * 0.94) });

  // 3) Miolo: QR à direita (com o número embaixo, para digitar se o leitor faltar) e
  //    quem/quando à esquerda. O QR do ZPL desce 10 pontos REAIS a partir do ^FO.
  const yTopo = M + faixaH + 8;
  const area = yLinha - 4 - yTopo;
  const codigo = zplEsc(d.codigo ?? '').trim();
  let larguraTexto = W - 2 * X;
  if (d.cod !== 'nenhum' && codigo) {
    const mag = Math.max(2, Math.round((area >= 94 ? 4 : 3) * s));
    const lado = (21 * mag) / s;
    const recuo = 10 / s;
    const xQr = W - M - 22 - lado;
    z.push(`^FO${u(xQr)},${u(yTopo)}^BQN,2,${mag}^FDLA,${codigo}^FS`);
    if (area >= recuo + lado + 22) {
      texto(xQr - 20, yTopo + recuo + lado + 6, 16, codigo, { bloco: lado + 40, alinha: 'C' });
    }
    larguraTexto = xQr - 20 - X;
  }
  const quando = [d.manip, d.hora].map((v) => zplEsc(v ?? '').trim()).filter(Boolean).join(' ');
  const resp = zplEsc(d.resp ?? '').trim();
  const terceira = zplEsc(
    d.lote ? `LOTE ${d.lote}  ${d.fornecedor ?? ''}` : d.unidade ? `UNID. ${d.unidade}` : '',
  ).trim();
  if (area >= 112) {
    if (quando) {
      texto(X, yTopo + 4, 18, 'MANIPULADO');
      const hQ = [28, 26, 24, 22, 20].find((h) => quando.length * h * LARG_NUM <= larguraTexto) ?? 20;
      texto(X, yTopo + 24 + Math.round((28 - hQ) / 2), hQ, quando);
    }
    if (resp) {
      texto(X, yTopo + 60, 18, 'RESP.');
      texto(X + 58, yTopo + 56, 26, caber(resp, larguraTexto - 58, 26));
    }
    if (terceira) texto(X, yTopo + 88, 22, caber(terceira, larguraTexto, 22));
  } else {
    // Etiqueta baixa: linhas curtas, sem rótulo, quantas couberem.
    const linhas = [quando, resp ? `RESP. ${resp}` : '', media ? '' : status, terceira].filter(Boolean);
    const cabemLinhas = Math.max(1, Math.floor(area / 26));
    linhas.slice(0, cabemLinhas).forEach((t, i) => texto(X, yTopo + 2 + i * 26, 22, caber(t, larguraTexto, 22)));
  }

  // 4) Rodapé (etiqueta alta): situação em caixa preta + nome da loja.
  if (temRodape) {
    const y = H - M - 26;
    let x = X;
    if (status) {
      const larg = status.length * 13 + 22;
      caixa(X, y, larg, 26);
      texto(X, y + 4, 20, status, { inv: true, bloco: larg, alinha: 'C' });
      x = X + larg + 10;
    }
    if (loja) texto(x, y + 4, 20, caber(loja, W - X - x, 20));
  }
  z.push('^XZ');
  return z.join('\n') + '\n';
}

// Bobina (ESC/POS) no modelo moderno: a mesma informação, na mesma ordem, empilhada — só
// com os comandos que o resto deste arquivo já usa (negrito, letra dupla, QR).
function renderEtiquetaModernaBobina(d, largura) {
  const cols = colsDe(largura);
  const out = [];
  const push = (arr) => out.push(...arr);
  const escrever = (s, n) => {
    for (const parte of wrap(ascii(s), n)) {
      push([...Buffer.from(parte, 'ascii')]);
      push([0x0a]);
    }
  };
  const linha = (s) => escrever(s, cols);
  const grande = (s) => {
    push(boldOn());
    push(sizeDouble());
    escrever(s, Math.floor(cols / 2));
    push(sizeNormal());
    push(boldOff());
  };
  push(init());
  push(align(1));
  grande(String(d.produto).toUpperCase());
  const quando = [d.manip, d.hora].filter(Boolean).join(' ');
  if (quando) linha(`MANIPULADO ${quando}`);
  if (d.resp) linha(`RESP. ${d.resp}`);
  if (d.lote) linha(`LOTE ${d.lote} ${d.fornecedor ?? ''}`.trim());
  else if (d.unidade) linha(`UNID. ${d.unidade}`);
  linha('VALIDADE');
  grande(`${diaDaSemana(d.validade)} ${d.validade}`);
  if (d.cod !== 'nenhum' && d.codigo) {
    push(qrCode(String(d.codigo)));
    push([0x0a]);
    linha(String(d.codigo));
  }
  const pe = [d.status, d.loja].filter(Boolean).join(' - ');
  if (pe) linha(pe);
  push(sizeNormal());
  push(boldOff());
  push(align(0));
  push(feed(2));
  push(cut());
  return Buffer.from(out);
}

function renderEtiquetaEpl(conteudo) {
  const { textos, code, wMm, hMm } = parseEtiqueta(conteudo);
  const W = Math.round(wMm * DPMM);
  const L = Math.round(hMm * DPMM);
  // N=limpa buffer; q=largura; Q=altura,gap(~3mm). A=texto; B=código; P1=imprime 1.
  const out = ['', 'N', `q${W}`, `Q${L},24`];
  let y = 12;
  for (const t of textos) {
    out.push(`A14,${y},0,3,1,1,N,"${eplEsc(t.texto)}"`);
    y += 30;
  }
  if (code) {
    y += 8;
    if (code.tipo === 'ean13') out.push(`B14,${y},0,E30,2,4,60,N,"${digits(code.valor)}"`);
    else out.push(`B14,${y},0,1,2,4,60,N,"${eplEsc(code.valor)}"`); // Code128 (QR/plain caem aqui)
  }
  out.push('P1');
  return Buffer.from(out.join('\n') + '\n', 'ascii');
}

// O resultado do raw-print.ps1 (a impressora USB pelo spooler do Windows — IMP-R1-08, auditoria de Impressão, 28/11/2026).
// Fica aqui porque o servidor, a estação e o agente (que é copiado com o escpos.mjs e o raw-print.ps1) leem o mesmo código:
//  • 0 → saiu (o Windows confirmou o trabalho inteiro);
//  • 3 → saiu, mas INCERTA: os bytes chegaram inteiros ao spooler e o fim da página ou do documento falhou — a via conta como
//        saída e fica o aviso "confira a via" (decisão do dono: entrega incerta não se repete sozinha);
//  • outro → não saiu (o trabalho começado foi abortado no spooler); `erro` traz a saída de erro do PowerShell.
export const RAW_PRINT_INCERTA = 3;
export function resultadoDoRawPrint(codigo, saidaDeErro) {
  if (codigo === 0) return { saiu: true, incerta: false };
  if (codigo === RAW_PRINT_INCERTA) {
    return { saiu: true, incerta: true, detalhe: 'o Windows não confirmou o fim do trabalho de impressão — confira se a via saiu' };
  }
  return { saiu: false, erro: String(saidaDeErro || '').trim().slice(0, 200) || `powershell saiu com código ${codigo}` };
}

// A LISTA DAS IMPRESSORAS DO WINDOWS (IMP-R1-18, auditoria de Impressão, 28/11/2026): a saída do PowerShell redirecionada vem
// na página de código do console (CP850 no Windows em português) e era lida como UTF-8 — "Impressora Térmica" chegava como
// "Impressora T�rmica": o nome não batia com o cadastro, o cupom da USB falhava com "não está instalada neste PC" e a lista
// mandada ao servidor saía torta. Agora cada nome sai em base64 do UTF-8 (só ASCII na saída, seja qual for a página de
// código). Fica aqui pelo mesmo motivo do `resultadoDoRawPrint`: a estação e o agente (copiado só com este arquivo) usam.
export const LISTAR_IMPRESSORAS_PS =
  'Get-Printer | ForEach-Object { [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes([string]$_.Name)) }';
export function nomesDasImpressoras(saida) {
  return String(saida ?? '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => /^[A-Za-z0-9+/]+={0,2}$/.test(s)) // aviso ou lixo na saída não vira nome
    .map((b) => Buffer.from(b, 'base64').toString('utf8').trim())
    .filter(Boolean);
}

// Pagina de teste (botao "imprimir teste" do painel).
export function paginaTeste(nomeImpressora, largura = 80) {
  const linha = '-'.repeat(colsDe(largura));
  const txt = [
    '*** TESTE REGEM ***',
    linha,
    `Impressora: ${nomeImpressora || '-'}`,
    `Largura: ${largura}mm`,
    `Data: ${new Date().toLocaleString('pt-BR')}`,
    linha,
    'Acentuacao: cafe, acai, pao',
    '1x X-Salada',
    '  >> sem cebola',
    '  ** OBS: ponto da carne',
    linha,
    'Se leu isto, a impressora esta OK.',
  ].join('\n');
  return renderEscpos(txt, largura);
}

// =====================================================================================================================
// PEÇAS DO PC DA LOJA que a ESTAÇÃO, o AGENTE e o DAEMON dividem (auditoria de Impressão, rodada 2, 29/11/2026). Ficam neste
// arquivo pelo mesmo motivo do `resultadoDoRawPrint`: o agente das lojas em modo nuvem é copiado à mão só com
// print-agent.mjs + escpos.mjs + raw-print.ps1 — um arquivo novo quebraria essas cópias.
// =====================================================================================================================

/** A marca de reimpressão que o servidor põe no topo do cupom que volta (a mesma de `impressao-fila.mjs`). */
export const MARCA_DE_REIMPRESSAO = '@CB *** REIMPRESSÃO ***';

/**
 * A MEMÓRIA DO QUE JÁ SAIU neste PC (`id\tquando`, uma linha por cupom; `id\tquando\tparcial:N` = N vias saíram e o resto
 * falhou). O papel sai e a confirmação falha: a reserva vence, o cupom volta e aqui ele só é confirmado, sem sair de novo.
 *  - IMP-R2-07: a compactação guardava só os 5.000 mais novos — o cupom de antes (ainda dentro das 48 h, ainda reentregável)
 *    saía do arquivo e, depois de reiniciar, imprimia de novo. Agora a compactação só tira o que passou da janela; o arquivo é
 *    reescrito a cada `limiteDoArquivo` linhas acrescentadas (nunca a cada cupom; o arquivo fica no que vale + o limite).
 *  - IMP-R1-07: guarda QUANTAS vias já saíram quando o resto falha (`lembrarParcial`) — se as três notificações ao servidor se
 *    perdem e o cupom volta sem a marca de reimpressão, só sai o que faltava (`viasDaRetomada`).
 *  - IMP-R2-07 (conferência da rodada 2, 30/11/2026): a janela fixa de 48 h valia para TODOS os ids, mas a reentrega dura mais —
 *    o cupom impresso cujo "impresso" se perdeu vira fila antiga na estação e espera até 30 dias (+2 depois de liberado), e o
 *    pendente sem estação só sai da fila na limpeza das 04:17 (~72 h). Agora a memória separa: o id cujo "impresso" o servidor
 *    ACEITOU (`confirmado`, linha `id\tquando\tok`) sai com 48 h — ele não volta; o que ficou SEM confirmação (a linha
 *    `id\tquando`, também o formato de antes) e o parcial ficam 35 dias, mais que a maior reentrega.
 *
 * Rodada 4 (30/11/2026):
 *  - IMP-R4-06 — a entrega INCERTA (a impressora recebeu e não confirmou) não ficava no recibo: as três confirmações à nuvem
 *    falhavam, o programa reiniciava e, ao reler o mesmo id, a única confirmação aceita ia SEM a incerteza — a nuvem voltava a
 *    impressora a "pronta". Agora `lembrar(id, { incerta })` grava o detalhe (`id\tquando\tincerta:<detalhe>`) e `incerta(id)` o
 *    devolve para repetir junto da confirmação.
 *  - IMP-R2-07 — a gravação ORDINÁRIA (o acréscimo de cada linha) engolia a falha do disco: o id ficava só na memória do processo e,
 *    com a confirmação também perdida, o reinício imprimia de novo. Agora toda gravação diz se ficou no disco (true/false), tenta
 *    uma 2ª vez, e a linha depois de uma falha começa numa linha nova (o pedaço escrito pela metade não estraga a seguinte).
 *  - IMP-R1-07 — o progresso só era gravado no fim da série ou na falha: o programa morto entre a 1ª e a 2ª via imprimia as duas de
 *    novo. Agora, ANTES de cada via, `comecarVia(id, n)` grava `id\tquando\tenviando:n` (e quem chama NÃO envia se a gravação falhou)
 *    e, depois dela, `lembrarParcial(id, n)`. Na volta, `interrompida(id)` diz a via que começou e não se sabe se saiu: ela conta
 *    como saída INCERTA (não se repete — a regra da entrega incerta) — ver `retomadaDoCupom`.
 *  Versão anterior lendo o arquivo novo (volta de versão): as linhas `incerta:`/`enviando:` contam como impressas (não repete).
 */
export const JANELA_SEM_CONFIRMACAO_MS = 35 * 24 * 60 * 60 * 1000;
/** O detalhe da entrega incerta numa linha do arquivo (sem tabulação nem quebra; até 200 caracteres). */
const textoDaIncerta = (t) => String(t ?? '').replace(/[\t\r\n]+/g, ' ').trim().slice(0, 200) || 'entrega sem confirmação — confira a via';
export function memoriaDeImpressos(
  arquivo,
  {
    janelaMs = 2 * 24 * 60 * 60 * 1000, janelaSemConfirmacaoMs = JANELA_SEM_CONFIRMACAO_MS, agora = () => Date.now(), limiteDoArquivo = 10_000,
    fs = { appendFileSync, readFileSync, writeFileSync, renameSync, unlinkSync }, // o teste passa um disco que enche no meio
  } = {},
) {
  const impressos = new Map(); // id → { em, ok, incerta } (ok = o servidor aceitou o "impresso"; incerta = o detalhe, ou null)
  const parciais = new Map(); // id → { vias, em, enviando } (enviando = a via que começou e não se sabe se saiu; 0 = nenhuma)
  const vale = (em, ok) => agora() - em < (ok ? janelaMs : janelaSemConfirmacaoMs);
  let linhas = 0;
  let proximaCompactacao = limiteDoArquivo; // arquivo grande herdado: compacta no primeiro cupom
  try {
    for (const l of fs.readFileSync(arquivo, 'utf8').split('\n')) {
      if (!l) continue;
      linhas++;
      const [id, em, extra, extra2] = l.split('\t');
      const quando = Number(em);
      if (!id || !Number.isFinite(quando)) continue;
      if (extra && extra.startsWith('parcial:')) {
        if (vale(quando, false) && !impressos.has(id)) parciais.set(id, { vias: Math.max(0, Number(extra.slice(8)) || 0), em: quando, enviando: 0 });
      } else if (extra && extra.startsWith('enviando:')) {
        // A via N começou a sair (as anteriores da série já tinham saído); sem a linha seguinte, não se sabe se ela saiu.
        const n = Math.max(1, Math.floor(Number(extra.slice(9))) || 1);
        if (vale(quando, false) && !impressos.has(id)) parciais.set(id, { vias: n - 1, em: quando, enviando: n });
      } else if (extra === 'ok') {
        // A confirmação (sempre depois da linha do impresso): com 48 h, o id sai — o servidor já o tem como impresso.
        const antes = impressos.get(id);
        parciais.delete(id);
        const incerta = antes?.incerta ?? (extra2 && extra2.startsWith('incerta:') ? textoDaIncerta(extra2.slice(8)) : null);
        if (vale(quando, true)) impressos.set(id, { em: quando, ok: true, incerta });
        else impressos.delete(id);
      } else {
        parciais.delete(id);
        const incerta = extra && extra.startsWith('incerta:') ? textoDaIncerta(extra.slice(8)) : null;
        if (vale(quando, false) && !impressos.get(id)?.ok) impressos.set(id, { em: quando, ok: false, incerta });
      }
    }
  } catch { /* primeira vez: começa vazia */ }

  // Toda gravação diz se ficou no disco (IMP-R2-07, rodada 4). Depois de uma falha, a próxima linha começa com uma quebra: o
  // pedaço que o disco cheio deixou pela metade vira uma linha à parte (o leitor a pula) em vez de estragar a seguinte.
  let quebrarAntes = false;
  const acrescentar = (linha) => {
    let erro = null;
    for (let i = 0; i < 2; i++) {
      try {
        fs.appendFileSync(arquivo, (quebrarAntes ? '\n' : '') + linha + '\n');
        quebrarAntes = false;
        linhas++;
        return true;
      } catch (e) {
        erro = e;
        quebrarAntes = true;
      }
    }
    console.error(`  ! não gravei a memória do que saiu (${erro?.code ?? erro?.message ?? erro}) — ${linha.split('\t')[0]}`);
    return false;
  };
  // IMP-R2-07 (rodada 3, 30/11/2026): a compactação reescrevia o PRÓPRIO arquivo — com o disco cheio depois de 5 linhas
  // escritas, o arquivo ficava com 5 linhas; reiniciado o serviço, a memória lia 5 e o cupom J9999 saía de novo. Agora escreve num
  // arquivo AO LADO, confere que ele tem tudo e só então troca (renomear é atômico no mesmo disco). Falhou: o arquivo de antes
  // fica inteiro, o pedaço ao lado sai, a falha vai para o log e a próxima tentativa espera mais 1.000 linhas (não a cada cupom).
  const compactar = () => {
    for (const [k, v] of impressos) if (!vale(v.em, v.ok)) impressos.delete(k);
    for (const [k, p] of parciais) if (!vale(p.em, false)) parciais.delete(k);
    const comIncerta = (v) => (v.incerta ? `incerta:${textoDaIncerta(v.incerta)}` : '');
    const texto = [
      ...[...impressos].map(([k, v]) =>
        v.ok ? `${k}\t${v.em}\tok${v.incerta ? `\t${comIncerta(v)}` : ''}` : `${k}\t${v.em}${v.incerta ? `\t${comIncerta(v)}` : ''}`,
      ),
      ...[...parciais].map(([k, p]) => (p.enviando ? `${k}\t${p.em}\tenviando:${p.enviando}` : `${k}\t${p.em}\tparcial:${p.vias}`)),
    ].join('\n');
    const conteudo = texto ? texto + '\n' : '';
    const novo = `${arquivo}.novo`;
    try {
      fs.writeFileSync(novo, conteudo);
      if (fs.readFileSync(novo, 'utf8') !== conteudo) throw new Error('o arquivo compactado não confere com a memória');
      fs.renameSync(novo, arquivo);
      linhas = impressos.size + parciais.size;
      proximaCompactacao = linhas + limiteDoArquivo;
      return true;
    } catch (e) {
      try { fs.unlinkSync(novo); } catch { /* não chegou a existir */ }
      proximaCompactacao = linhas + Math.min(1000, limiteDoArquivo);
      console.error(`  ! não consegui compactar a memória do que saiu (${e?.code ?? e?.message ?? e}) — o arquivo de antes continua inteiro`);
      return false;
    }
  };
  const talvezCompactar = () => {
    if (linhas >= proximaCompactacao) compactar();
  };
  // Cada gravação devolve true quando a linha ficou no DISCO (IMP-R2-07, rodada 4); a memória do processo muda sempre.
  const gravar = (linha) => {
    const ok = acrescentar(linha);
    talvezCompactar();
    return ok;
  };
  return {
    tem: (id) => impressos.has(String(id)),
    /** Quantas vias deste cupom já saíram num envio que parou no meio (0 = nenhuma anotada). */
    parcial: (id) => parciais.get(String(id))?.vias ?? 0,
    /** A via que COMEÇOU a sair e não se sabe se saiu (o programa parou no meio) — 0 = nenhuma (IMP-R1-07, rodada 4). */
    interrompida: (id) => parciais.get(String(id))?.enviando ?? 0,
    /** O detalhe da entrega incerta guardado com o recibo (IMP-R4-06), ou null. */
    incerta: (id) => impressos.get(String(id))?.incerta ?? null,
    /** O papel saiu (ANTES de avisar o servidor): fica como "sem confirmação" — 35 dias — até `confirmado`. Com `incerta` (o
     * detalhe da entrega sem confirmação da impressora), o recibo a guarda (IMP-R4-06). Devolve se ficou no disco. */
    lembrar(id, { incerta = null } = {}) {
      const em = agora();
      const det = incerta ? textoDaIncerta(incerta) : null;
      impressos.set(String(id), { em, ok: false, incerta: det });
      parciais.delete(String(id));
      return gravar(`${id}\t${em}${det ? `\tincerta:${det}` : ''}`);
    },
    /** O servidor ACEITOU o "impresso" (IMP-R2-07): o id não volta mais — sai com a janela curta (48 h). A incerteza fica. */
    confirmado(id) {
      const em = agora();
      const incerta = impressos.get(String(id))?.incerta ?? null;
      impressos.set(String(id), { em, ok: true, incerta });
      parciais.delete(String(id));
      return gravar(`${id}\t${em}\tok`);
    },
    /** Ainda sem a confirmação do servidor? (só para o teste e o log) */
    semConfirmacao: (id) => impressos.get(String(id))?.ok === false,
    /** `vias` saíram (contagem da série; 0 = a via que começou NÃO saiu — desfaz o `comecarVia`). Devolve se ficou no disco. */
    lembrarParcial(id, vias) {
      const em = agora();
      parciais.set(String(id), { vias, em, enviando: 0 });
      return gravar(`${id}\t${em}\tparcial:${vias}`);
    },
    /** A via `n` vai começar a sair (IMP-R1-07/IMP-R2-07, rodada 4). false = não ficou no disco: quem chama NÃO envia. */
    comecarVia(id, n) {
      const em = agora();
      const via = Math.max(1, Math.floor(Number(n)) || 1);
      parciais.set(String(id), { vias: via - 1, em, enviando: via });
      return gravar(`${id}\t${em}\tenviando:${via}`);
    },
    tamanho: () => impressos.size + parciais.size,
    compactar,
  };
}

/** O motivo que vai ao servidor quando a via não saiu porque a anotação dela não ficou no disco (IMP-R2-07, rodada 4). */
export const SEM_RECIBO_NO_DISCO =
  'não imprimi: este PC não conseguiu gravar o recibo da via (disco cheio ou sem permissão na pasta do Regem) — sem ele, um reinício poderia imprimir de novo; libere espaço';

/**
 * A RETOMADA DE UM CUPOM que volta à fila deste PC (IMP-R1-07, rodada 4) — uma regra para a estação e o agente:
 *  - com a MARCA de reimpressão (o servidor soube que parte saiu): o conjunto inteiro, marcado (decisão do dono) — base 0;
 *  - sem a marca: o que faltava. A via que começou e não se sabe se saiu (`interrompida`, o programa parou no meio) conta como
 *    SAÍDA INCERTA — não se repete (duas vias iguais são piores) — e o aviso "confira a via" vai junto da confirmação.
 * Devolve `{ base, vias, incerta }`: `base` = quantas vias da série já contam como saídas (a contagem das anotações seguintes),
 * `vias` = quantas imprimir agora (pode ser 0: tudo já saiu), `incerta` = o aviso, ou null.
 */
export function retomadaDoCupom({ conteudo, vias, jaSairam = 0, interrompida = 0 }) {
  if (String(conteudo ?? '').startsWith(MARCA_DE_REIMPRESSAO)) return { base: 0, vias: viasDaRetomada(conteudo, vias, jaSairam), incerta: null };
  const saidas = Math.max(Number(jaSairam) || 0, Number(interrompida) || 0);
  return {
    base: saidas,
    vias: viasDaRetomada(conteudo, vias, saidas),
    incerta: interrompida > jaSairam ? `a via ${interrompida} foi interrompida no meio do envio (o programa parou) — confira se ela saiu` : null,
  };
}

/**
 * Quantas vias imprimir quando o cupom volta (IMP-R1-07). Com a marca de reimpressão, o servidor recebeu o aviso de que parte
 * saiu e o conjunto volta marcado (decisão do dono) — sai inteiro. SEM a marca (os avisos se perderam), sai só o que faltava.
 */
export function viasDaRetomada(conteudo, vias, jaSairam) {
  const total = Math.max(1, Number(vias) || 1);
  if (!jaSairam) return total;
  if (String(conteudo ?? '').startsWith(MARCA_DE_REIMPRESSAO)) return total;
  return Math.max(0, total - jaSairam);
}

/**
 * O RELÓGIO DA RESERVA (IMP-R2-10): "há quanto tempo o cupom chegou" medido pelo relógio do sistema errava quando o Windows
 * ajustava a hora para trás — 125 s de espera viravam 35 s e o agente imprimia um cupom cuja reserva já tinha passado a outro
 * PC. `performance.now()` só anda para a frente.
 */
export const relogioMonotono = () => performance.now();

/**
 * Imprime bytes crus numa impressora do WINDOWS (USB/local) pelo spooler em modo RAW (raw-print.ps1), COM PRAZO (IMP-R2-09):
 * um PowerShell que nunca terminava prendia a fila daquela impressora para sempre (os cupons seguintes esperando). Passado o
 * prazo, o processo é encerrado e a via conta como SAÍDA INCERTA — não repete sozinha (a regra da entrega incerta, IMP-R1-08:
 * duas vias iguais são piores) e fica o aviso "confira a via"; a fila segue. Devolve o mesmo que `resultadoDoRawPrint` (rejeita
 * quando não saiu).
 */
export function enviarRawWindows({ ps1, dispositivo, buffer, limiteMs = Number(process.env.PRINT_USB_LIMITE_MS || 60_000), iniciar = spawn, pasta = tmpdir() }) {
  return new Promise((resolve, reject) => {
    const tmp = join(pasta, `regem-print-${Date.now()}-${randomUUID().slice(0, 8)}.bin`);
    try {
      writeFileSync(tmp, buffer);
    } catch (e) {
      return reject(e);
    }
    let acabou = false;
    const limpar = () => {
      try {
        unlinkSync(tmp);
      } catch { /* já removido, ou ainda preso pelo processo encerrado */ }
    };
    const child = iniciar(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps1, '-PrinterName', dispositivo, '-FilePath', tmp],
      { windowsHide: true },
    );
    const prazo = setTimeout(() => {
      if (acabou) return;
      acabou = true;
      try {
        child.kill();
      } catch { /* já saiu */ }
      limpar();
      resolve({
        saiu: true,
        incerta: true,
        travou: true,
        detalhe: `o Windows não terminou o envio em ${Math.max(1, Math.round(limiteMs / 1000))} s — a fila seguiu; confira se a via saiu`,
      });
    }, limiteMs);
    let err = '';
    child.stderr?.on('data', (d) => (err += d.toString()));
    child.on('error', (e) => {
      if (acabou) return;
      acabou = true;
      clearTimeout(prazo);
      limpar();
      reject(e);
    });
    child.on('close', (code) => {
      if (acabou) return;
      acabou = true;
      clearTimeout(prazo);
      limpar();
      // IMP-R1-08: código 3 = os bytes chegaram e o Windows não confirmou o fim — saiu, mas "confira a via".
      const r = resultadoDoRawPrint(code, err);
      r.saiu ? resolve(r) : reject(new Error(r.erro));
    });
  });
}

/**
 * O alvo do "Reimprimir o último" da estação (IMP-R2-08): a CONEXÃO vem da configuração atual da impressora (trocada a fila do
 * Windows de USB-A para USB-B, a reimpressão ia para a USB-A guardada junto do cupom); o formato do papel, se a configuração
 * não trouxer, do cupom guardado.
 */
export function alvoDaReimpressao(ultimo, atual) {
  return {
    conexao: atual.conexao,
    dispositivo: atual.dispositivo,
    host: atual.host,
    porta: atual.porta,
    impressora: atual.nome ?? ultimo.impressora,
    largura: atual.largura ?? ultimo.largura,
    linguagem: atual.linguagem ?? ultimo.linguagem,
    codepage: atual.codepage ?? ultimo.codepage,
  };
}

/** Quanto tempo a lista de impressoras da última batida vale para o "Reimprimir o último" quando a batida de agora falha. */
export const LISTA_DA_ESTACAO_VALE_MS = 2 * 60_000;

/**
 * "Reimprimir o último" CONFERIDO NO SERVIDOR (IMP-R2-08, conferência da rodada 2, 30/11/2026): o destino vinha da lista da
 * última batida — até 1 min atrás, ou sem limite quando a batida falhava —, e a impressora desativada, tirada da estação ou com
 * o IP trocado havia pouco ainda recebia a reimpressão. Agora a estação bate ANTES de reimprimir (`batidaOk`) e:
 *  - a impressora que não está na lista (desativada, tirada desta estação) ou marcada `ativo: false` → recusa;
 *  - a batida falhou e a lista tem mais de 2 min → recusa ("tente de novo"), nunca a lista velha;
 *  - senão, o alvo com a conexão ATUAL (fila do Windows, IP e porta de agora).
 * Devolve `{ alvo }` ou `{ recusa: 'motivo' }`.
 */
export function alvoDaReimpressaoOuRecusa(ultimo, lista, id, { batidaOk, listaEm, agora, valeMs = LISTA_DA_ESTACAO_VALE_MS }) {
  if (!batidaOk && !(Number.isFinite(listaEm) && agora - listaEm <= valeMs)) {
    return { recusa: 'Não consegui conferir a impressora no servidor agora — tente de novo em instantes.' };
  }
  const atual = (Array.isArray(lista) ? lista : []).find((i) => i?.id === id);
  if (!atual || atual.ativo === false) return { recusa: 'Esta impressora não está mais ligada nesta estação (ou foi desativada).' };
  // IMP-R6-03 (auditoria da Impressão, rodada 6, 01/12/2026): o cupom guardado e a impressora que DEPOIS passou a ser etiquetadora
  // ZPL/EPL — a reimpressão mandava os bytes ESC/POS à Zebra/Argox e o histórico dizia "reimpresso". A capacidade de AGORA (a
  // linguagem da batida) é conferida: cupom e produção só em ESC/POS; a etiqueta (`@ETIQUETA`) em qualquer uma — a matriz da API
  // (`documento-da-impressora.ts`), comparada pelo `impressao-r6-edge.spec.ts`.
  // Só vale para um documento GUARDADO (o "Reimprimir o último"): o "Testar" (IMP-R6-06) chama com `{}` só para escolher o destino
  // e monta o conteúdo pela linguagem da impressora (`conteudoDoTesteDaEstacao`) — sem documento, não há o que recusar (a junção
  // das frentes D e E da rodada 6 recusava o teste da etiquetadora com 400).
  const lingua = String(atual.linguagem ?? 'escpos').toLowerCase();
  const guardado = typeof ultimo?.conteudo === 'string' && ultimo.conteudo.length > 0;
  if (guardado && !ultimo.conteudo.startsWith('@ETIQUETA') && (lingua === 'zpl' || lingua === 'epl')) {
    return {
      recusa: `${atual.nome ? `A ${atual.nome}` : 'Esta impressora'} agora é etiquetadora (${lingua.toUpperCase()}) e não imprime o cupom guardado. Reimprima a venda numa impressora de cupom (ESC/POS).`,
    };
  }
  return { alvo: alvoDaReimpressao(ultimo, atual) };
}

/**
 * SÓ A LEITURA MAIS NOVA VALE (IMP-R2-08, rodada 4 — V64): o "Reimprimir o último" bate antes de reimprimir, e a batida de
 * minuto em minuto corre ao mesmo tempo. A consulta manual que trouxe a lista ANTIGA (a USB-A ainda ligada) terminava depois de
 * uma batida que já trazia a lista vazia e a repunha — a estação imprimia na USB-A. Cada leitura pega a sua vez ao COMEÇAR
 * (`comecar()`); a resposta só é aplicada se nenhuma leitura pedida depois dela já foi aplicada (`aplicar(vez)`).
 */
export function leituraMaisNova() {
  let pedidas = 0;
  let aplicada = 0;
  return {
    comecar: () => ++pedidas,
    aplicar(vez) {
      if (!(vez > aplicada)) return false;
      aplicada = vez;
      return true;
    },
  };
}

/**
 * Os ids de uma decisão da FILA ANTIGA pelo ícone (IMP-R2-04, rodada 4): a estação mandava a decisão SEM ids quando o ícone não
 * os dava (o ícone antigo) — o servidor decidia pela última lista que a estação LEU, e a leitura de 30 em 30 s, com a confirmação
 * aberta, trocava essa lista (o 101º, que ninguém viu, era descartado junto). Agora a estação só manda a decisão com os ids que o
 * diálogo mostrou; sem eles, recusa sem fazer nada. Devolve `{ ids }` (sem repetidos, só ids válidos) ou `{ recusa }`.
 */
const ID_DE_CUPOM = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function idsDaDecisaoDaFilaAntiga(ids) {
  const lista = Array.isArray(ids) ? [...new Set(ids.filter((x) => typeof x === 'string' && ID_DE_CUPOM.test(x)))] : [];
  if (!lista.length || lista.length > 200) {
    return {
      recusa:
        'Nada foi feito: o ícone não disse quais cupons você viu. Marque os cupons na lista (ou use "Imprimir todos"/"Descartar todos") e, se continuar, atualize o Regem neste PC.',
    };
  }
  return { ids: lista };
}

/**
 * O QUE A FILA DE UMA IMPRESSORA FAZ DEPOIS DE CADA CUPOM — uma regra para o servidor da loja, a estação e o agente (DP-2 da
 * conferência da rodada 2, 30/11/2026). A via USB que estoura o prazo do Windows (`enviarRawWindows` → `travou`) contava como
 * "ok": FECHAVA a pausa e o cupom seguinte ia na hora para o mesmo spooler preso — cada um levava 60 s por via e terminava
 * "impresso (incerto)", a fila "andando" e consumindo cupons que talvez nunca saíssem.
 *  - 'ok'     → a impressora está bem: a pausa fecha;
 *  - 'travou' → o cupom conta como saído, incerto (não repete — regra do dono), mas a impressora PAUSA como a que não respondeu
 *               (30 s, dobrando até 5 min) e o resto da fila dela volta sem gastar tentativa; vencida a pausa, UM cupom testa;
 *  - 'falha'  → a mesma pausa de quem não respondeu, o resto volta;
 *  - 'parada' → pausa curta (respondeu: sem papel, tampa aberta), o resto volta;
 *  - outro ('config', 'pulado', 'perdida') → nada muda.
 */
export function depoisDoCupom(resultado) {
  if (resultado === 'ok') return { fecharPausa: true, pausa: null, devolverResto: false };
  if (resultado === 'travou' || resultado === 'falha') return { fecharPausa: false, pausa: 'sem_resposta', devolverResto: true };
  if (resultado === 'parada') return { fecharPausa: false, pausa: 'parada', devolverResto: true };
  return { fecharPausa: false, pausa: null, devolverResto: false };
}

/**
 * A RESERVA CONFERIDA NO SERVIDOR antes de enviar (IMP-R2-10, conferência da rodada 2, 30/11/2026). O tempo de espera medido no
 * PC (`relogioMonotono`) não via três casos: a resposta da fila que demorou (a reserva começou no servidor ANTES de ela chegar),
 * o cupom de várias vias que começa perto do fim da reserva e termina depois dela, e a reserva já passada a outro PC. Agora, antes
 * da 1ª via e de novo a cada 60 s, o PC pede `POST /impressao/:id/renovar` — o servidor só renova se o trabalho ainda está
 * `enviando`, com a reserva DESTE PC e ainda válida (a mesma regra do `SQL_RENOVAR` do servidor da loja).
 *  - `renovar()` → `{ status, ok }` (ok = o corpo disse `ok: true`); lança na falha de rede;
 *  - `{ ok: false }`, outro status ou rede → não envia (o cupom volta quando a reserva vencer; o dono dela imprime);
 *  - 404/405 (servidor antigo, sem a rota) → o relógio monotônico de antes (`compat.semRotaEm`), conferido de novo a cada 10 min.
 * Devolve `conferir()` → true (pode enviar) | false.
 */
export function reservaConferida({ renovar, recebidoEm, compat, relogio = relogioMonotono, utilMs = 100_000, renovarACadaMs = 60_000, esperaMs = 300 }) {
  let renovadaEm = null;
  const peloRelogio = () => relogio() - recebidoEm <= utilMs;
  return async function conferir() {
    if (compat?.semRotaEm != null && relogio() - compat.semRotaEm < 10 * 60_000) return peloRelogio();
    if (renovadaEm !== null && relogio() - renovadaEm < renovarACadaMs) return true;
    let r;
    try {
      r = await renovar();
    } catch {
      // Um soluço de rede: uma 2ª tentativa curta (sem ela, o cupom esperaria a reserva vencer e sairia marcado).
      try {
        await new Promise((ok) => setTimeout(ok, esperaMs));
        r = await renovar();
      } catch {
        return false; // sem conferir, não envia
      }
    }
    if (r?.status === 404 || r?.status === 405) {
      if (compat) compat.semRotaEm = relogio();
      return peloRelogio();
    }
    if (compat) compat.semRotaEm = null;
    if (r && r.status >= 200 && r.status < 300 && r.ok === true) {
      renovadaEm = relogio();
      return true;
    }
    return false;
  };
}

/**
 * O corpo dos avisos do AGENTE das lojas em modo nuvem (IMP-R1-04, conferência da rodada 2, 30/11/2026): o aviso de ERRO ia sem
 * `maquina` e o servidor não sabia de quem era — o erro atrasado do agente que perdeu a reserva soltava a reserva vigente de
 * outro e um terceiro imprimia de novo. Agora o "impresso" e o "erro" dizem a máquina (a mesma com que ela reservou).
 * Rodada 3 (IMP-R3-02, IMP-R1-04, 30/11/2026): e a TENTATIVA — a marca que a reserva trouxe na fila (`job.tentativa`). O erro
 * repetido (a resposta do 1º se perdeu) contava de novo a cada POST e esgotava as tentativas; o erro tardio da tentativa antiga
 * soltava a reserva nova do mesmo PC. Com a marca, o servidor aceita só a transição daquela tentativa. Servidor antigo: ignora.
 */
export function corpoDoAvisoDoAgente({ ok, maquina, erro = null, definitivo = false, parcial = false, tentativa = null, incerta = null }) {
  const marca = typeof tentativa === 'string' && tentativa ? { tentativa } : {};
  // `incerta` (IMP-R3-03): a via saiu sem confirmação da impressora — a nuvem anota "confira a via".
  if (ok) return { maquina, ...marca, ...(incerta ? { incerta: String(incerta).slice(0, 200) } : {}) };
  return { maquina, ...marca, erro: erro || null, definitivo: !!definitivo, ...(parcial ? { parcial: true } : {}) };
}

/** O servidor ACEITOU o "impresso"? (2xx e não "ignorado" — a reserva era de outro) — então a memória o dá por confirmado. */
export function avisoAceito(status, corpo) {
  return Number(status) >= 200 && Number(status) < 300 && !corpo?.ignorado;
}

/**
 * ENVIO PELA REDE do agente das lojas em modo nuvem, separando "não entregou" de "entregou e não confirmou" (IMP-R3-03 da
 * auditoria da Impressão, rodada 3, 30/11/2026). A impressora aceitava os bytes e segurava a conexão aberta; a espera pelo
 * fechamento estourava o prazo e o envio REJEITAVA — o agente tentava de novo e a mesma via saía 3 vezes, terminando em falha e
 * sem recibo local. Agora:
 *  - rejeita só quando nada foi entregue (não conectou, recusou, caiu antes de a escrita terminar) — aí a nova tentativa é segura;
 *  - depois da escrita aceita, qualquer fim que não seja o fechamento normal (prazo, conexão cortada) resolve
 *    `{ incerta: true, detalhe }` — a via conta como saída e NÃO se repete (a regra da entrega incerta, como a estação faz com o
 *    `sem_resposta`): o PC guarda o recibo e o painel pede "confira a via".
 * `conectar` = `net.createConnection` (o teste passa um falso).
 */
export function enviarTcpComEntrega({ host, porta, buffer, conectarMs = 3000, enviarMs = 8000, conectar }) {
  return new Promise((resolve, reject) => {
    const sock = conectar({ host, port: porta || 9100 });
    let feito = false;
    let escrito = false; // a escrita inteira foi aceita (os bytes saíram deste PC)
    const fim = (err) => {
      if (feito) return;
      feito = true;
      clearTimeout(tConectar);
      sock.destroy();
      if (!err) return resolve({ incerta: false });
      if (escrito) {
        return resolve({
          incerta: true,
          detalhe: `a impressora recebeu a via e não fechou a conexão (${String(err?.message ?? err).slice(0, 80)}) — confira se a via saiu`,
        });
      }
      reject(err);
    };
    const tConectar = setTimeout(() => fim(new Error(`impressora não respondeu (sem conexão em ${conectarMs / 1000} s)`)), conectarMs);
    sock.setTimeout(enviarMs);
    sock.on('connect', () => {
      clearTimeout(tConectar);
      sock.write(buffer, (e) => {
        if (e) return fim(e);
        escrito = true;
        sock.end();
      });
    });
    // Fechou antes de a escrita terminar: nada foi entregue por inteiro (nova tentativa segura).
    sock.on('close', () => fim(escrito ? undefined : new Error('a impressora fechou a conexão antes de receber a via')));
    sock.on('timeout', () => fim(new Error('timeout na conexao com a impressora')));
    sock.on('error', (e) => fim(e));
  });
}

/** A marca da tentativa para os avisos da ESTAÇÃO (rodada 3): `{ tentativa }` quando a reserva a trouxe; senão nada. */
export function daTentativa(job) {
  return typeof job?.tentativa === 'string' && job.tentativa ? { tentativa: job.tentativa } : {};
}
