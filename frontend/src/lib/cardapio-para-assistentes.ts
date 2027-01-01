// O cabeçalho do cardápio público (`/c/<token>`) que já chega pronto do servidor: o título, a descrição, a imagem da prévia
// do link e os dados schema.org (`Restaurant` + `Menu` + `OrderAction`). É a fase P1 do protótipo
// `mockups/regem-assistentes-ia-muse.html` (PO-1 recomendada e revista depois do teste de 09/12/2026: o Muse da Meta roda o
// JavaScript e já lê a página; o cabeçalho serve à prévia do link no WhatsApp e no Instagram — que hoje mostra só "Regem" —
// e aos rastreadores que montam índices sem rodar o JavaScript).
//
// Funções PURAS: recebem o cardápio público — o MESMO JSON de `GET /publico/cardapio/:token` que a página já lê no navegador
// — e devolvem o texto. Entra só o que a página mostra a quem abre o link; nunca o documento da empresa, o responsável, nada
// de cliente, pedido, custo, equipe ou configuração. O que está vazio fica de fora (nunca "a combinar").

export const ENDERECO_DO_APP = 'https://app.dmsregem.com';
/** Teto de itens nos dados schema.org: a loja com um cardápio enorme não pesa a página de todos. */
export const MAXIMO_DE_ITENS = 300;

type Valor = unknown;
type Endereco = { rua?: Valor; numero?: Valor; bairro?: Valor; cidade?: Valor; estado?: Valor; cep?: Valor };
type Loja = {
  nome?: Valor;
  subtitulo?: Valor;
  logoRef?: Valor;
  endereco?: Endereco | null;
  whatsapp?: Valor;
  contatoLoja?: Valor;
  instagram?: Valor;
  site?: Valor;
  lojaLat?: Valor;
  lojaLng?: Valor;
  /** As frases que acompanham os avisos dos pratos: a cautela da loja (mig 454) e a do asterisco (mig 628). */
  fraseDeCautela?: Valor;
  asterisco?: Valor;
  /** A loja que tirou a bebida alcoólica do cardápio digital diz onde ela está. */
  bebidaSoNaLoja?: Valor;
};
type Horario = { dia?: Valor; abre?: Valor; fecha?: Valor; ativo?: Valor };
type DiaEspecial = { data?: Valor; dataFim?: Valor; funcionamento?: Valor; abre?: Valor; fecha?: Valor; conjunto?: Valor };
type Categoria = { id?: Valor; nome?: Valor };
type Produto = {
  nome?: Valor;
  descricao?: Valor;
  precoVenda?: Valor;
  categoriaId?: Valor;
  /** "Também aparece em" (mig 610): as outras categorias abertas em que o mesmo produto aparece. */
  categoriasExtras?: Valor[] | null;
  imagemRef?: Valor;
  esgotado?: Valor;
  alergenos?: { gluten?: Valor; lactose?: Valor } | null;
  /** O que o cliente lê do prato (mig 628): só na loja que marcou algum aviso. */
  avisos?: { texto?: Valor; aConferir?: Valor; cru?: Valor } | null;
  /** A bebida alcoólica (mig 666): a idade e o documento, como na página. */
  bebidaAlcoolica?: { aviso?: Valor } | null;
};
export type CardapioPublico = {
  loja?: Loja | null;
  tipos?: { delivery?: Valor; retirada?: Valor; local?: Valor } | null;
  horarios?: Horario[] | null;
  diasEspeciais?: { proximos?: DiaEspecial[] | null } | null;
  categorias?: Categoria[] | null;
  produtos?: Produto[] | null;
  /** A loja tirou o cardápio dos assistentes (mig 655): a página sai das buscas e perde os dados schema.org. Só vem quando é `true`. */
  foraDosAssistentes?: Valor;
};

/** Os assistentes leem este cardápio? Sem a resposta, sim: é como sempre foi. */
export const lidoPelosAssistentes = (m: CardapioPublico): boolean => m.foraDosAssistentes !== true;

const DIAS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function texto(v: Valor, max = 300): string {
  if (typeof v !== 'string') return '';
  const t = v.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

function hora(v: Valor): string {
  return typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : '';
}

function dataIso(v: Valor): string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '';
}

/** Endereço de imagem que outro site consegue abrir: só http(s) absoluto. */
function urlPublica(v: Valor): string {
  const t = texto(v, 2000);
  if (!t) return '';
  try {
    const u = new URL(t);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : '';
  } catch {
    return '';
  }
}

/** O código do link do cardápio (`/c/<token>`): só letras, números, hífen e sublinhado. */
export function tokenDoCardapioValido(token: string): boolean {
  return /^[A-Za-z0-9_-]{4,80}$/.test(token);
}

export function linkDoCardapio(token: string): string {
  return `${ENDERECO_DO_APP}/c/${encodeURIComponent(token)}`;
}

function nomeDaLoja(m: CardapioPublico): string {
  return texto(m.loja?.nome, 120);
}

function lugar(e: Endereco | null | undefined): { bairro: string; cidade: string; uf: string } {
  return { bairro: texto(e?.bairro, 80), cidade: texto(e?.cidade, 80), uf: texto(e?.estado, 2).toUpperCase() };
}

/** "Mister Burguer Steakhouse — cardápio e pedido · Rio de Janeiro"; sem o nome da loja, `null` (fica o título padrão). */
export function tituloDoCardapio(m: CardapioPublico): string | null {
  const nome = nomeDaLoja(m);
  if (!nome) return null;
  const { cidade } = lugar(m.loja?.endereco);
  return cidade ? `${nome} — cardápio e pedido · ${cidade}` : `${nome} — cardápio e pedido`;
}

function juntarComE(partes: string[]): string {
  if (partes.length <= 1) return partes.join('');
  return `${partes.slice(0, -1).join(', ')} e ${partes[partes.length - 1]}`;
}

/**
 * A descrição da prévia do link: o subtítulo da loja, o bairro e a cidade, como o cliente pede e o convite.
 * Sem o horário de "hoje": o WhatsApp e o Instagram guardam a prévia por dias — o horário vai nos dados schema.org.
 */
export function descricaoDoCardapio(m: CardapioPublico): string {
  const frases: string[] = [];
  const sub = texto(m.loja?.subtitulo, 140).replace(/[.!]+$/, '');
  if (sub) frases.push(`${sub}.`);
  const { bairro, cidade, uf } = lugar(m.loja?.endereco);
  const onde = [bairro, cidade ? (uf ? `${cidade} – ${uf}` : cidade) : ''].filter(Boolean).join(', ');
  if (onde) frases.push(`${onde}.`);
  const modos = [m.tipos?.delivery !== false ? 'entrega' : '', m.tipos?.retirada ? 'retirada' : '', m.tipos?.local ? 'consumo no local' : ''].filter(Boolean);
  if (modos.length) {
    const t = juntarComE(modos);
    frases.push(`${t.charAt(0).toUpperCase()}${t.slice(1)}.`);
  }
  frases.push('Peça pelo cardápio digital.');
  return frases.join(' ');
}

/** A imagem da prévia: a logo da loja, quando é um endereço público. */
export function imagemDoCardapio(m: CardapioPublico): string | null {
  return urlPublica(m.loja?.logoRef) || null;
}

function telefone(v: Valor): string {
  const t = texto(v, 40).replace(/[\s().-]/g, '');
  return /^\+?\d{10,14}$/.test(t) ? t : '';
}

function instagram(v: Valor): string {
  const t = texto(v, 200);
  if (!t) return '';
  const handle = t.replace(/^@/, '');
  if (/^[A-Za-z0-9._]{1,30}$/.test(handle)) return `https://www.instagram.com/${handle}`;
  const u = urlPublica(t);
  return u && /(^|\.)instagram\.com$/i.test(new URL(u).hostname) ? u : '';
}

function site(v: Valor): string {
  const t = texto(v, 200);
  if (!t) return '';
  const u = urlPublica(/^https?:\/\//i.test(t) ? t : `https://${t}`);
  return u && new URL(u).hostname.includes('.') ? u : '';
}

function preco(v: Valor): string {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? (Math.round(n * 100) / 100).toFixed(2) : '';
}

/** A semana: os dias com o mesmo horário juntos. Passar da meia-noite vale como no cadastro (abre 19:00, fecha 00:30). */
function semana(horarios: Horario[] | null | undefined) {
  const grupos = new Map<string, { dayOfWeek: string[]; opens: string; closes: string }>();
  for (const h of horarios ?? []) {
    const dia = typeof h?.dia === 'number' ? h.dia : NaN;
    const abre = hora(h?.abre);
    const fecha = hora(h?.fecha);
    if (h?.ativo === false || !DIAS[dia] || !abre || !fecha) continue;
    const chave = `${abre}-${fecha}`;
    const g = grupos.get(chave) ?? { dayOfWeek: [], opens: abre, closes: fecha };
    g.dayOfWeek.push(DIAS[dia]);
    grupos.set(chave, g);
  }
  return [...grupos.values()].map((g) => ({ '@type': 'OpeningHoursSpecification', ...g }));
}

/** Os dias especiais dos próximos 30 dias que valem para a entrega (o horário da semana é o dela). Fechada = 00:00–00:00. */
function diasEspeciais(proximos: DiaEspecial[] | null | undefined) {
  const saida: Record<string, string>[] = [];
  for (const d of proximos ?? []) {
    const de = dataIso(d?.data);
    if (!de || d?.conjunto === 'retirada') continue;
    const ate = dataIso(d?.dataFim) || de;
    if (d?.funcionamento === 'fechada') {
      saida.push({ '@type': 'OpeningHoursSpecification', opens: '00:00', closes: '00:00', validFrom: de, validThrough: ate });
    } else if (d?.funcionamento === 'horario' && hora(d?.abre) && hora(d?.fecha)) {
      saida.push({ '@type': 'OpeningHoursSpecification', opens: hora(d.abre), closes: hora(d.fecha), validFrom: de, validThrough: ate });
    }
  }
  return saida;
}

/** A descrição e, na loja que marcou algum aviso, o mesmo texto que a página escreve — nunca cortado, com o ponto que os separa. */
function descricaoDoItem(p: Produto): string {
  const desc = texto(p?.descricao, 300);
  const avisos = [texto(p?.avisos?.texto, 2000), texto(p?.avisos?.aConferir, 300), texto(p?.bebidaAlcoolica?.aviso, 300)].filter(Boolean).join(' ');
  if (!desc || !avisos) return desc || avisos;
  return `${/[.!?…]$/.test(desc) ? desc : `${desc}.`} ${avisos}`;
}

function item(p: Produto) {
  const nome = texto(p?.nome, 160);
  if (!nome) return null;
  // O asterisco do prato cru ou mal passado, como na página: a frase dele vai na descrição do cardápio.
  const out: Record<string, unknown> = { '@type': 'MenuItem', name: p?.avisos?.cru === true ? `${nome} *` : nome };
  const desc = descricaoDoItem(p);
  if (desc) out.description = desc;
  const img = urlPublica(p?.imagemRef);
  if (img) out.image = img;
  const valor = preco(p?.precoVenda);
  if (valor) {
    out.offers = {
      '@type': 'Offer',
      price: valor,
      priceCurrency: 'BRL',
      availability: p?.esgotado === true ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock',
    };
  }
  // Só o alérgeno INFORMADO chega aqui (a API manda `null` no não informado): "não" vira a dieta; o "sim" e o "pode conter"
  // não têm campo no schema.org e vão no texto dos avisos, na descrição.
  const dietas = [p?.alergenos?.gluten === 'nao' ? 'https://schema.org/GlutenFreeDiet' : '', p?.alergenos?.lactose === 'nao' ? 'https://schema.org/LowLactoseDiet' : ''].filter(Boolean);
  if (dietas.length) out.suitableForDiet = dietas;
  return out;
}

/** O que vale para todos os avisos dos pratos: os adicionais, a cautela da loja, a frase do asterisco e onde está a bebida que saiu. Sem nada, nada. */
function notaDosAvisos(m: CardapioPublico): string {
  const soNaLoja = texto(m.loja?.bebidaSoNaLoja, 300);
  const bebida = soNaLoja ? `Bebidas alcoólicas. ${soNaLoja}` : '';
  if (!(m.produtos ?? []).some((p) => texto(p?.avisos?.texto))) return bebida;
  const asterisco = texto(m.loja?.asterisco, 1000);
  return ['Os avisos valem para o produto como vem; os adicionais podem mudar.', texto(m.loja?.fraseDeCautela, 400), asterisco ? `* ${asterisco}` : '', bebida].filter(Boolean).join(' ');
}

function cardapio(m: CardapioPublico) {
  const produtos = m.produtos ?? [];
  let restam = MAXIMO_DE_ITENS;
  const secoes: Record<string, unknown>[] = [];
  for (const c of m.categorias ?? []) {
    if (restam <= 0) break;
    const nome = texto(c?.nome, 120);
    if (!nome || c?.id == null) continue;
    const itens = produtos
      .filter((p) => p?.categoriaId === c.id || (Array.isArray(p?.categoriasExtras) && p.categoriasExtras.includes(c.id)))
      .map(item)
      .filter((x): x is Record<string, unknown> => !!x)
      .slice(0, restam);
    if (!itens.length) continue;
    restam -= itens.length;
    secoes.push({ '@type': 'MenuSection', name: nome, hasMenuItem: itens });
  }
  const nota = notaDosAvisos(m);
  return secoes.length ? { '@type': 'Menu', name: 'Cardápio', ...(nota ? { description: nota } : {}), hasMenuSection: secoes } : null;
}

/** Os dados schema.org da loja. Sem o nome da loja, `null` (nada sai). */
export function dadosSchemaOrg(m: CardapioPublico, token: string): Record<string, unknown> | null {
  const nome = nomeDaLoja(m);
  if (!nome) return null;
  const url = linkDoCardapio(token);
  const out: Record<string, unknown> = { '@context': 'https://schema.org', '@type': 'Restaurant', name: nome, url };
  const img = imagemDoCardapio(m);
  if (img) out.image = img;
  const sub = texto(m.loja?.subtitulo, 200);
  if (sub) out.description = sub;

  const e = m.loja?.endereco;
  const { bairro, cidade, uf } = lugar(e);
  const rua = texto(e?.rua, 120);
  const numero = texto(e?.numero, 20);
  const cep = texto(e?.cep, 12).replace(/\D/g, '');
  if (rua || cidade) {
    const end: Record<string, string> = { '@type': 'PostalAddress', addressCountry: 'BR' };
    // O `PostalAddress` não tem campo de bairro: ele vai junto da rua ("Carlos Lacerda, 02 – Penha").
    if (rua) end.streetAddress = [numero ? `${rua}, ${numero}` : rua, bairro].filter(Boolean).join(' – ');
    if (cidade) end.addressLocality = cidade;
    if (uf) end.addressRegion = uf;
    if (cep.length === 8) end.postalCode = `${cep.slice(0, 5)}-${cep.slice(5)}`;
    out.address = end;
  }
  const lat = typeof m.loja?.lojaLat === 'number' ? m.loja.lojaLat : NaN;
  const lng = typeof m.loja?.lojaLng === 'number' ? m.loja.lojaLng : NaN;
  if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)) {
    out.geo = { '@type': 'GeoCoordinates', latitude: lat, longitude: lng };
  }
  const fone = telefone(m.loja?.whatsapp) || telefone(m.loja?.contatoLoja);
  if (fone) out.telephone = fone;
  const perfis = [instagram(m.loja?.instagram), site(m.loja?.site)].filter(Boolean);
  if (perfis.length) out.sameAs = perfis;

  const horarios = semana(m.horarios);
  if (horarios.length) out.openingHoursSpecification = horarios;
  const especiais = diasEspeciais(m.diasEspeciais?.proximos);
  if (especiais.length) out.specialOpeningHoursSpecification = especiais;

  const menu = cardapio(m);
  if (menu) out.hasMenu = menu;
  out.potentialAction = { '@type': 'OrderAction', target: url };
  return out;
}

// Os separadores de linha e de parágrafo (U+2028 e U+2029) pelo código do caractere: o arquivo não leva o invisível.
const SEPARADOR_DE_LINHA = new RegExp(String.fromCharCode(0x2028), 'g');
const SEPARADOR_DE_PARAGRAFO = new RegExp(String.fromCharCode(0x2029), 'g');

/**
 * O JSON dentro de `<script type="application/ld+json">`: o nome de um produto com `</script>` (ou `<!--`) não pode fechar a
 * tag e virar código na página — `<`, `>` e `&` saem escapados, e os dois separadores também (o JSON continua o mesmo para
 * quem lê).
 */
export function jsonLdSeguro(dados: unknown): string {
  return JSON.stringify(dados)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(SEPARADOR_DE_LINHA, '\\u2028')
    .replace(SEPARADOR_DE_PARAGRAFO, '\\u2029');
}
