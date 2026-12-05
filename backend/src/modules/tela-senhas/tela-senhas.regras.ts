// Tela de senhas (Cozinha em estações, entrega 4) — as regras puras: as faixas dos ajustes e a montagem das duas
// colunas (Preparando e Pronto). O servidor decide o que aparece e até quando; a TV só desenha e tira da tela na hora
// que ele mandou. A tela repete as faixas dos ajustes em `frontend/src/lib/tela-senhas.ts` — o `check:tela-senhas`
// compara os dois arquivos.
// Sem import de propósito: o check da tela transpila este arquivo sozinho.

/** Minutos da senha em Pronto, na ordem do seletor. 0 = "até o balcão entregar". */
export const TEMPOS_PRONTO_MIN = [2, 5, 10, 15, 20, 30, 0] as const;
export const TEMPO_PRONTO_PADRAO = 10;
export const SOM_PADRAO = true;

/** Tamanho das letras, em %: de 60 a 160, de 10 em 10. */
export const TAMANHO_MIN = 60;
export const TAMANHO_MAX = 160;
export const TAMANHO_PASSO = 10;
export const TAMANHO_PADRAO = 100;
export const CAMPOS_TAMANHO = ['pronto', 'preparando', 'titulos'] as const;
export type CampoTamanho = (typeof CAMPOS_TAMANHO)[number];
export type Tamanhos = Record<CampoTamanho, number>;

/**
 * Teto de SEGURANÇA de cada coluna (o tamanho da resposta), nunca o que a TV mostra: a TV diminui a letra e depois
 * alterna páginas a cada 8 s até mostrar TODAS (mockup `regem-kds-cozinha.html`, aba 4: "não esconde quem espera").
 * Era 60 — e a 61ª senha de Preparando (a de quem espera há mais tempo) e a 1ª pronta nunca chegavam à TV, em página
 * nenhuma (auditoria do KDS, rodada 2, KDS-R1-13). 500 cobre um pico de 12 h de qualquer balcão.
 */
export const LIMITE_POR_COLUNA = 500;

const tamanhoValido = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= TAMANHO_MIN && n <= TAMANHO_MAX && n % TAMANHO_PASSO === 0;

/** Os tamanhos gravados (ou nada), com o padrão no que falta ou não vale. */
export function tamanhosDaTela(v: unknown): Tamanhos {
  const o = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const t = {} as Tamanhos;
  for (const c of CAMPOS_TAMANHO) t[c] = tamanhoValido(o[c]) ? (o[c] as number) : TAMANHO_PADRAO;
  return t;
}

/**
 * Confere os tamanhos enviados: só os três campos conhecidos, cada um inteiro, de 10 em 10, de 60 a 160. PARCIAL vale
 * (auditoria do KDS, rodada 2, de passagem do KDS-R1-32): a gaveta manda só o tamanho que mudou — mandar os três desfazia
 * o tamanho que outra aba acabara de salvar. A mensagem do erro, ou null.
 */
export function erroDosTamanhos(v: unknown): string | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return 'Tamanhos inválidos.';
  const o = v as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!(CAMPOS_TAMANHO as readonly string[]).includes(k)) return `Tamanho desconhecido: ${k}.`;
  for (const c of CAMPOS_TAMANHO) {
    if (c in o && !tamanhoValido(o[c])) return `O tamanho vai de ${TAMANHO_MIN}% a ${TAMANHO_MAX}%, de ${TAMANHO_PASSO} em ${TAMANHO_PASSO}.`;
  }
  return null;
}

export const tempoProntoValido = (v: unknown): v is number =>
  typeof v === 'number' && (TEMPOS_PRONTO_MIN as readonly number[]).includes(v);

/** Um cartão de KDS, como a consulta da TV o lê. */
export interface CartaoDaTela {
  comandaId: string;
  senha: number | null;
  senhaPrefixo: string | null;
  status: string; // recebido | preparo | pronto | entregue | cancelado
  criadoEm: Date | string;
  prontoEm: Date | string | null;
  /** balcao | mesa | comanda | totem | delivery — a troca de tipo (RE-8) muda a dos cartões em andamento (KDS-R6-05). */
  origem?: string | null;
}

/** O que a TV recebe de cada pedido: só o número e a origem (nada do cliente — LGPD). */
export interface SenhaNaTela {
  id: string; // a venda: chave estável para a tela (não é dado do cliente)
  senha: number;
  prefixo: string | null;
}
export interface SenhaPronta extends SenhaNaTela {
  prontoEm: string;
  /** Quando sai da TV; null = "até o balcão entregar". */
  saiEm: string | null;
}

const ms = (d: Date | string | null | undefined) => (d == null ? NaN : new Date(d).getTime());
const ABERTO = new Set(['recebido', 'preparo']);

/**
 * A situação de UM pedido na TV, pelos cartões de KDS dele (o cartão de papel não passa por tela nenhuma e não entra):
 *  · 'preparando' — algum cartão aberto (também o que espera no despacho: a senha só vai para Pronto quando ele chama);
 *  · 'pronto' — nenhum aberto e algum pronto; vale o pronto mais recente;
 *  · null — sai da TV: todos cancelados ou entregues. Um cartão entregue sozinho não tira a senha: numa cozinha em
 *    estações sem despacho, a estação que termina antes pode marcar o dela como entregue — e a senha nunca chegaria
 *    a Pronto quando a última estação terminasse.
 */
export function situacaoDoPedido(cartoes: CartaoDaTela[]): { situacao: 'preparando' | 'pronto'; prontoEm: number } | null {
  const vivos = cartoes.filter((c) => c.status !== 'cancelado');
  if (!vivos.length) return null;
  if (vivos.some((c) => ABERTO.has(c.status))) return { situacao: 'preparando', prontoEm: NaN };
  const prontos = vivos.filter((c) => c.status === 'pronto');
  if (!prontos.length) return null;
  const quando = Math.max(...prontos.map((c) => ms(c.prontoEm)).filter((n) => !Number.isNaN(n)));
  return { situacao: 'pronto', prontoEm: Number.isFinite(quando) ? quando : NaN };
}

const EM_ANDAMENTO = new Set(['recebido', 'preparo', 'pronto']);

/**
 * O pedido é de ENTREGA agora? (auditoria do KDS, rodada 6 — KDS-R6-05.) A TV é a do BALCÃO ("Retire no balcão…", a legenda
 * "B balcão · D retirada"; decisão RE-8 de 01/12: "é a origem que separa o KDS do balcão e a TV de senhas do KDS do
 * delivery"). A retirada B-123 que virou entrega continuava na TV — o quadro lia os cartões sem olhar a origem. Vale o TIPO
 * VIGENTE: a origem do cartão em andamento mais antigo (a troca de tipo muda a origem só deles; o cancelado e o entregue
 * guardam a de antes) — a mesma regra do cartão novo do adicional e do despacho (`producao-pedido/tipo-vigente.ts`), nunca a
 * letra da senha (a B-123 convertida segue "B"; a D-17 de retirada do canal é do balcão). Sem cartão em andamento: não é.
 */
export function pedidoDeEntrega(cartoes: readonly CartaoDaTela[]): boolean {
  let vigente: CartaoDaTela | null = null;
  for (const c of cartoes) {
    if (!EM_ANDAMENTO.has(c.status)) continue;
    if (!vigente || ms(c.criadoEm) < ms(vigente.criadoEm)) vigente = c;
  }
  return vigente?.origem === 'delivery';
}

/**
 * As duas colunas da TV. Preparando: a ordem de chegada (o mais antigo primeiro). Pronto: o mais recente primeiro, e
 * a senha sai `prontoMin` minutos depois do pronto (0 = só quando o balcão entregar). Pedido sem senha (mesa, comanda)
 * não aparece: a TV mostra só números. Cada coluna vai até `limite`.
 */
export function montarQuadro(
  cartoes: CartaoDaTela[],
  agora: Date,
  prontoMin: number,
  limite = LIMITE_POR_COLUNA,
): { preparando: SenhaNaTela[]; pronto: SenhaPronta[] } {
  const porPedido = new Map<string, CartaoDaTela[]>();
  for (const c of cartoes) {
    if (!c.comandaId) continue;
    const g = porPedido.get(c.comandaId);
    if (g) g.push(c);
    else porPedido.set(c.comandaId, [c]);
  }
  const preparando: (SenhaNaTela & { desde: number })[] = [];
  const pronto: (SenhaPronta & { quando: number })[] = [];
  const t = agora.getTime();
  for (const [id, grupo] of porPedido) {
    const comSenha = grupo.find((c) => c.senha != null && Number.isFinite(Number(c.senha)));
    if (!comSenha) continue;
    // O pedido que é de entrega AGORA não é da TV do balcão (KDS-R6-05; RE-8): a retirada que virou entrega sai; a que voltou
    // a retirada volta.
    if (pedidoDeEntrega(grupo)) continue;
    const s = situacaoDoPedido(grupo);
    if (!s) continue;
    const base = { id, senha: Number(comSenha.senha), prefixo: (comSenha.senhaPrefixo ?? '').trim() || null };
    if (s.situacao === 'preparando') {
      preparando.push({ ...base, desde: Math.min(...grupo.map((c) => ms(c.criadoEm)).filter((n) => !Number.isNaN(n))) });
      continue;
    }
    // Pronto sem a hora do pronto (cartão antigo): conta da chegada, para não ficar na TV para sempre.
    const quando = Number.isNaN(s.prontoEm) ? Math.max(...grupo.map((c) => ms(c.criadoEm)).filter((n) => !Number.isNaN(n))) : s.prontoEm;
    if (!Number.isFinite(quando)) continue;
    const sai = prontoMin > 0 ? quando + prontoMin * 60_000 : null;
    if (sai != null && sai <= t) continue;
    pronto.push({ ...base, prontoEm: new Date(quando).toISOString(), saiEm: sai == null ? null : new Date(sai).toISOString(), quando });
  }
  preparando.sort((a, b) => a.desde - b.desde || a.senha - b.senha);
  pronto.sort((a, b) => b.quando - a.quando || b.senha - a.senha);
  return {
    preparando: preparando.slice(0, limite).map(({ desde: _d, ...r }) => r),
    pronto: pronto.slice(0, limite).map(({ quando: _q, ...r }) => r),
  };
}

/**
 * A página que a TV pediu (`?pagina=`): inteiro ≥ 0; o resto vale a 0. SEM teto (auditoria do KDS, rodada 1 do prompt único,
 * KDS-R1-42): o teto de 20 páginas (`MAX_PAGINAS_DO_QUADRO`) fazia a 21ª voltar como a 0 — com 10.001 senhas em Preparando o
 * servidor anunciava 21 páginas e a TV montava só as 10.000 primeiras. A página além da última volta vazia (`paginaDoQuadro`).
 */
export function paginaPedida(v: unknown): number {
  const p = Number(v);
  return Number.isSafeInteger(p) && p > 0 ? p : 0;
}

/** Resumo curto de um texto (cyrb53, 53 bits): sem import de propósito — o check da tela transpila este arquivo sozinho. */
function resumoDoTexto(texto: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/**
 * A REVISÃO do quadro inteiro (auditoria do KDS, rodada 5, KDS-R5-01): o retrato das duas colunas, na ordem, com o pronto e
 * a saída de cada senha. Duas páginas com a mesma revisão vêm do MESMO quadro; se o quadro mudou entre a página 0 e a 1
 * (o balcão entregou a B-501), a revisão muda e a TV refaz a leitura inteira — antes ela juntava a página 0 do quadro velho
 * com a 1 do recalculado: guardava a B-501 entregue, perdia a B-1 ainda pronta e, na leitura seguinte, a B-1 "chamava" de novo.
 */
export function revisaoDoQuadro(q: { preparando: readonly SenhaNaTela[]; pronto: readonly SenhaPronta[] }, prontoMin: number): string {
  const prep = q.preparando.map((s) => s.id).join(',');
  const pront = q.pronto.map((s) => `${s.id}@${s.prontoEm}@${s.saiEm ?? ''}`).join(',');
  return resumoDoTexto(`${prontoMin}|${prep}|${pront}`);
}

/**
 * Uma PÁGINA do quadro (auditoria do KDS, rodada 4, KDS-R1-13): com "Até o balcão entregar", 500 senhas prontas e a 501ª
 * entrando, o corte de 500 tirava a mais antiga (B-1, ainda pronta) de todas as páginas da TV. Agora o servidor também
 * pagina: cada resposta leva até `limite` de cada coluna (o teto de segurança do tamanho) e diz quantas páginas há; a TV lê
 * as seguintes na mesma leitura e junta (`juntarPaginasDoQuadro`, na tela). A página 0 é a de sempre (a TV antiga lê só ela).
 * Cada página leva a `revisao` do quadro inteiro (rodada 5, KDS-R5-01): a TV só junta páginas da MESMA revisão.
 */
export function paginaDoQuadro(
  cartoes: CartaoDaTela[],
  agora: Date,
  prontoMin: number,
  pagina = 0,
  limite = LIMITE_POR_COLUNA,
): { preparando: SenhaNaTela[]; pronto: SenhaPronta[]; pagina: number; paginas: number; revisao: string } {
  const tudo = montarQuadro(cartoes, agora, prontoMin, Number.POSITIVE_INFINITY);
  const paginas = Math.max(1, Math.ceil(tudo.preparando.length / limite), Math.ceil(tudo.pronto.length / limite));
  // Página além da última (o quadro encolheu entre as leituras da TV): colunas vazias — e a revisão diferente faz a TV
  // refazer a leitura.
  const p = Number.isInteger(pagina) && pagina > 0 ? pagina : 0;
  return {
    preparando: tudo.preparando.slice(p * limite, (p + 1) * limite),
    pronto: tudo.pronto.slice(p * limite, (p + 1) * limite),
    pagina: p,
    paginas,
    revisao: revisaoDoQuadro(tudo, prontoMin),
  };
}
