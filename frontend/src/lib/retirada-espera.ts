// A RETIRADA QUE NINGUÉM BUSCA (pedido do dono, 26/12/2026; mig 629; protótipo `mockups/regem-retirada-nao-buscada.html`).
// O contador do cartão da Retirada, as marcas do cliente e a frase do cancelamento — sem tela, testável
// (`scripts/check-retirada-espera.mjs`). Quem diz DE QUANDO conta é o servidor (`espera.desde`: o "Pronto", ou a hora
// prometida se vier depois; o agendado, do horário marcado); aqui só se compara com o relógio da tela.

export type EsperaDaRetirada = {
  desde: string;
  prazo1Min: number;
  prazo2Min: number;
  avisadoEm: string | null;
  /** O lembrete saiu? `null` = não se aplica (ainda não foi a vez, ou o canal fala com o cliente). */
  avisoSaiu: boolean | null;
  guardadoAte: string | null;
  adiadoPor: 'cliente' | 'loja' | null;
  respondeu: 'a_caminho' | 'nao_vou' | null;
  respondeuEm: string | null;
};

/** O aviso de "pronto para retirar" que saiu ao cliente — o do "Pronto" da cozinha, sozinho, ou o do botão (31/12/2026). */
export type AvisoDoPronto = { em: string; saiu: boolean; motivo: string | null };

export type ClasseDoCliente = 'atencao' | 'alerta' | 'bloqueado';
export type ClienteDaRetirada = { pedidos: number; classe: ClasseDoCliente | null; comMaisUm: ClasseDoCliente | null };

export type NivelDaEspera = 'no_prazo' | 'atencao' | 'nao_buscou';
export type SituacaoDaEspera = {
  nivel: NivelDaEspera;
  minutos: number;
  /** O chip do contador. */
  texto: string;
  /** O segundo chip, quando alguém pediu mais tempo ou o cliente disse que não vem. */
  apoio: string | null;
};

const MIN = 60_000;

const instante = (iso: string | null | undefined): number | null => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : null;
};

/** "19:45", no fuso da operação. */
export const horaDaEspera = (iso: string | null | undefined): string => {
  const t = instante(iso);
  return t === null ? '' : new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
};

/** "4 min", "1 h 05". */
export const duracao = (min: number): string => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`);

/**
 * Em que ponto da espera o pedido está. `null` = não conta (sem espera, ou a tela ainda não tem relógio — V35).
 * Atenção a partir do primeiro prazo; "não buscou" a partir do segundo, ou de até quando ele ficou guardado, se for mais tarde.
 */
export function situacaoDaEspera(e: EsperaDaRetirada | null | undefined, agora: number): SituacaoDaEspera | null {
  const desde = instante(e?.desde);
  if (!e || desde === null || !(agora > 0)) return null;
  if (desde > agora) return { nivel: 'no_prazo', minutos: 0, texto: `Pronto · combinado para ${horaDaEspera(e.desde)}`, apoio: null };
  const minutos = Math.floor((agora - desde) / MIN);
  const guardado = instante(e.guardadoAte);
  const limite = Math.max(desde + e.prazo2Min * MIN, guardado ?? 0);
  const naoVem = e.respondeu === 'nao_vou';
  const nivel: NivelDaEspera = agora >= limite || naoVem ? 'nao_buscou' : agora >= desde + e.prazo1Min * MIN ? 'atencao' : 'no_prazo';
  const texto =
    nivel === 'nao_buscou'
      ? `Não buscou · há ${duracao(minutos)}`
      : nivel === 'atencao'
        ? `Atenção · há ${duracao(minutos)}`
        : minutos < 1
          ? 'Pronto agora'
          : `Pronto há ${duracao(minutos)}`;
  let apoio: string | null = null;
  if (naoVem) apoio = 'Disse que não vem buscar';
  else if (guardado !== null && guardado > agora && e.adiadoPor === 'cliente') apoio = `🚶 A caminho · espera até ${horaDaEspera(e.guardadoAte)}`;
  else if (guardado !== null && guardado > agora && e.adiadoPor === 'loja') apoio = `Esperando até ${horaDaEspera(e.guardadoAte)}`;
  return { nivel, minutos, texto, apoio };
}

/**
 * "🔔 Avisado às 19:35 e lembrado às 19:45 · respondeu …" — ou nada, quando ninguém falou com o cliente. O registro do envio
 * (`aviso`) vale mais do que o toque no botão (`avisadoProntoEm`): diz a hora em que saiu, ou por que não saiu. Sem ele (o pedido
 * de outra plataforma, o registro que não foi lido), a linha é a do botão, como sempre foi.
 */
export function linhaDosAvisos(
  avisadoProntoEm: string | null | undefined,
  e: EsperaDaRetirada | null | undefined,
  aviso?: AvisoDoPronto | null,
): string | null {
  const pronto = horaDaEspera(aviso ? (aviso.saiu ? aviso.em : null) : avisadoProntoEm);
  const lembrado = horaDaEspera(e?.avisadoEm);
  const partes: string[] = [];
  if (aviso && !aviso.saiu) partes.push(`o aviso não saiu${aviso.motivo ? `: ${aviso.motivo}` : ''}`);
  if (pronto && lembrado && e?.avisoSaiu !== false) partes.push(`Avisado às ${pronto} e lembrado às ${lembrado}`);
  else if (pronto) partes.push(`Cliente avisado às ${pronto}`);
  else if (lembrado && e?.avisoSaiu !== false) partes.push(`Lembrado às ${lembrado}`);
  if (lembrado && e?.avisoSaiu === false) partes.push('o lembrete não saiu');
  if (e?.respondeu) {
    const as = horaDaEspera(e.respondeuEm);
    partes.push(`respondeu "${e.respondeu === 'a_caminho' ? 'estou a caminho' : 'não vou buscar'}"${as ? ` às ${as}` : ''}`);
  }
  if (!partes.length) return null;
  const linha = partes.join(' · ');
  return `${aviso && !aviso.saiu ? '⚠' : '🔔'} ${linha.charAt(0).toUpperCase()}${linha.slice(1)}`;
}

/** O cliente já foi avisado que está pronto? Aí o botão é "Avisar de novo". */
export const jaAvisado = (p: { avisadoProntoEm?: string | null; avisoDoPronto?: AvisoDoPronto | null } | null | undefined): boolean =>
  p?.avisoDoPronto ? p.avisoDoPronto.saiu : !!p?.avisadoProntoEm;

/** "⚠ Já deixou 2 pedidos sem buscar", ou o bloqueio. */
export function marcaDoCliente(c: ClienteDaRetirada | null | undefined): string | null {
  if (!c || (!c.classe && !(c.pedidos > 0))) return null;
  const vezes = c.pedidos > 0 ? `já deixou ${c.pedidos} pedido${c.pedidos === 1 ? '' : 's'} sem buscar` : '';
  if (c.classe === 'bloqueado') return `⛔ Bloqueado para retirada${vezes ? ` · ${vezes}` : ''}`;
  return vezes ? `⚠ ${vezes.charAt(0).toUpperCase()}${vezes.slice(1)}` : null;
}

// ───────────────────────── o cancelamento ─────────────────────────

export type PorQue = 'nao_buscou' | 'desistiu' | 'outro';
export const PORQUES: { v: PorQue; rotulo: string }[] = [
  { v: 'nao_buscou', rotulo: 'O cliente não veio buscar' },
  { v: 'desistiu', rotulo: 'O cliente desistiu' },
  { v: 'outro', rotulo: 'Outro motivo' },
];

/** Só a retirada que ficou pronta, fora do totem, pergunta "Por quê?" com essas opções (a mesma trava do servidor). */
export const cabeNaoBuscou = (p: { tipo?: unknown; status?: unknown; canal?: unknown } | null | undefined): boolean =>
  p?.tipo === 'retirada' && p?.status === 'pronto' && !['totem', 'gogem'].includes(String(p?.canal ?? '').toLowerCase());

const CLASSE: Record<ClasseDoCliente, string> = { atencao: 'atenção', alerta: 'alerta', bloqueado: 'bloqueado' };

/** O iFood manda sempre o 0800 da central, e a 99 pode mandar o número virtual: o pedido não diz quem é o cliente (V161). */
const SEM_O_TELEFONE_DELE = ['ifood', '99food', 'keeta', 'rappi'];

/** O que o motivo "O cliente não veio buscar" vai fazer com o cliente — a frase diz a conta do servidor (`comMaisUm`). */
export function fraseDaContagem(
  p: { clienteNome?: string | null; clienteTelefone?: string | null; canal?: unknown },
  c: ClienteDaRetirada | null | undefined,
  falhou = false,
): string {
  if (!c) {
    const semTelefone = !String(p.clienteTelefone ?? '').trim() || SEM_O_TELEFONE_DELE.includes(String(p.canal ?? '').toLowerCase());
    return semTelefone && !falhou
      ? 'Este pedido não traz o telefone do cliente: o motivo fica anotado, e a contagem de ninguém muda.'
      : 'Não consegui ler quantas vezes ele já deixou de buscar. O motivo conta do mesmo jeito.';
  }
  const quem = String(p.clienteNome ?? '').trim().split(/\s+/)[0] || 'o cliente';
  if (c.classe === 'bloqueado') return `Conta para ${quem}: o cadastro já está bloqueado para retirada.`;
  const vez = `é a ${c.pedidos + 1}ª vez`;
  if (c.comMaisUm === 'bloqueado') return `Conta para ${quem}: ${vez}, e o cadastro fica bloqueado para retirada.`;
  return `Conta para ${quem}: ${vez}${c.comMaisUm ? ` (${CLASSE[c.comMaisUm]})` : ''}.`;
}

/** O motivo gravado no pedido: a opção escolhida e o que a pessoa escreveu. */
export function textoDoMotivo(porQue: PorQue | null, detalhe: string): string {
  const d = detalhe.replace(/\s+/g, ' ').trim();
  const base = porQue === 'nao_buscou' ? 'O cliente não veio buscar' : porQue === 'desistiu' ? 'O cliente desistiu' : '';
  return base && d ? `${base}: ${d}` : base || d;
}
