// A RETIRADA DE QUEM NÃO BUSCA (mig 629; protótipo `mockups/regem-retirada-nao-buscada.html`, "Pedir de novo").
// O servidor recusa o fechamento (400) quando o cadastro do telefone está bloqueado para retirar: `RETIRADA_PAGAR_ANTES` (só com o
// Pix pago agora) ou `RETIRADA_INDISPONIVEL`. A recusa vale para AQUELE telefone: trocou o número, some. O texto não conta o motivo
// — quem digitou o telefone pode não ser o dono dele (V79).

export type RetiradaRecusada = { tipo: 'pagar_antes' | 'indisponivel'; telefone: string };

const digitos = (v: unknown) => String(v ?? '').replace(/\D/g, '');

/** A recusa do servidor, ou nada quando o erro é outro. */
export function recusaDaRetirada(e: unknown, telefone: unknown): RetiradaRecusada | null {
  const code = (e as { code?: unknown } | null)?.code;
  if (code === 'RETIRADA_PAGAR_ANTES') return { tipo: 'pagar_antes', telefone: digitos(telefone) };
  if (code === 'RETIRADA_INDISPONIVEL') return { tipo: 'indisponivel', telefone: digitos(telefone) };
  return null;
}

/** A recusa que ainda vale para o que está na tela: a retirada, com o mesmo telefone. */
export function recusaQueVale(
  r: RetiradaRecusada | null,
  chk: { tipo?: unknown; telefone?: unknown },
): RetiradaRecusada['tipo'] | null {
  if (!r || chk.tipo !== 'retirada' || digitos(chk.telefone) !== r.telefone) return null;
  return r.tipo;
}

/** As formas que a tela oferece: com a retirada só paga antes, o Pix. Sem Pix na lista, nada muda (o servidor decide). */
export function formasComARecusa(formas: string[], vale: RetiradaRecusada['tipo'] | null): string[] {
  if (vale !== 'pagar_antes' || !formas.includes('pix')) return formas;
  return formas.filter((f) => f === 'pix');
}

export const TITULO_DA_RECUSA: Record<RetiradaRecusada['tipo'], string> = {
  pagar_antes: 'Para retirar, pague agora no Pix',
  indisponivel: 'A retirada não está disponível neste cadastro',
};

export function textoDaRecusa(tipo: RetiradaRecusada['tipo'], temEntrega: boolean): string {
  if (tipo === 'pagar_antes') return 'Neste cadastro, a retirada é com o pagamento antecipado. Se achar que é engano, fale com a loja.';
  return `${temEntrega ? 'Você pode pedir para entregar. ' : ''}Se achar que é engano, fale com a loja.`;
}
