// AS BANDEIRAS ACEITAS NA TELA (protótipo `mockups/regem-bandeiras-pagamento.html`, aprovado pelo dono em 03/12/2026, BP-1 a
// BP-7, com o vale alimentação também no grupo do Vale). As listas e os limites são os do servidor
// (`backend/src/common/bandeiras-de-pagamento.ts`), que confere de novo antes de gravar (400 com o motivo).

/** As bandeiras de cartão (crédito e débito). */
export const BANDEIRAS_DE_CARTAO = ['Visa', 'Mastercard', 'Elo', 'Amex', 'Hipercard'] as const;
/** As bandeiras de vale (o tipo "Vale" vale para o refeição e para o alimentação). */
export const BANDEIRAS_DE_VALE = ['Alelo', 'Pluxee (antiga Sodexo)', 'Ticket', 'VR', 'Ben', 'Caju', 'Flash', 'iFood Benefícios', 'Swile', 'VeroCard'] as const;
/** "＋ Outra bandeira": até 30 letras e até 30 bandeiras por forma. */
export const BANDEIRA_MAX_LETRAS = 30;
export const BANDEIRAS_MAX_POR_FORMA = 30;

/** O grupo do tipo da forma: crédito e débito = cartão; vr = vale; o resto não tem bandeira. */
export function grupoDoTipo(tipo: unknown): 'cartao' | 'vale' | null {
  return tipo === 'credito' || tipo === 'debito' ? 'cartao' : tipo === 'vr' ? 'vale' : null;
}

/** As bandeiras que a tela oferece para o tipo da forma (vazio = o tipo não tem bandeira). */
export function bandeirasDoTipo(tipo: unknown): readonly string[] {
  const g = grupoDoTipo(tipo);
  return g === 'cartao' ? BANDEIRAS_DE_CARTAO : g === 'vale' ? BANDEIRAS_DE_VALE : [];
}

/** A chave para conferir a repetida: sem acento, sem maiúscula, só as palavras ("alelo" = "Alelo", "Tícket" = "ticket"). */
export function chaveDaBandeira(nome: unknown): string {
  return String(nome ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .join(' ');
}

/** O nome como vai à lista: sem espaço sobrando. */
export const nomeDaBandeira = (nome: unknown) => String(nome ?? '').trim().replace(/\s+/g, ' ');

/**
 * O que a coluna "Bandeiras" mostra: a lista; vazia numa forma de cartão ou de vale = "— (não informado)" (o mesmo que o
 * atendente entende); nos outros tipos, "—".
 */
export function textoDasBandeiras(f: { tipo?: unknown; bandeiras?: unknown }): string {
  const lista = Array.isArray(f.bandeiras) ? f.bandeiras.filter((b): b is string => typeof b === 'string' && !!b.trim()) : [];
  if (lista.length) return lista.join(', ');
  return grupoDoTipo(f.tipo) ? '— (não informado)' : '—';
}

/**
 * Pôr uma "outra bandeira" na lista: o nome que casa com uma bandeira da lista do tipo marca a dela; a que já está marcada
 * (sem acento e sem maiúscula) volta com o erro; passou de 30 letras ou da 30ª bandeira, também.
 */
export function porOutraBandeira(
  marcadas: readonly string[],
  digitada: string,
  oferecidas: readonly string[],
): { ok: true; lista: string[] } | { ok: false; erro: string } {
  const nome = nomeDaBandeira(digitada);
  if (!nome) return { ok: false, erro: 'Escreva o nome da bandeira.' };
  if (nome.length > BANDEIRA_MAX_LETRAS) return { ok: false, erro: `Até ${BANDEIRA_MAX_LETRAS} letras.` };
  const chave = chaveDaBandeira(nome);
  if (marcadas.some((b) => chaveDaBandeira(b) === chave)) return { ok: false, erro: 'Essa bandeira já está na lista.' };
  if (marcadas.length >= BANDEIRAS_MAX_POR_FORMA) return { ok: false, erro: `Até ${BANDEIRAS_MAX_POR_FORMA} bandeiras por forma de pagamento.` };
  const daLista = oferecidas.find((b) => chaveDaBandeira(b) === chave);
  return { ok: true, lista: [...marcadas, daLista ?? nome] };
}
