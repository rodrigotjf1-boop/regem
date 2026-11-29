// REGRAS PURAS DA TELA "SERVIDOR LOCAL" (Configurações › Servidor local) — auditoria dos serviços do edge, rodada 2
// (29/11/2026). Ficam aqui, sem React nem API, para o `check:servidor-local` provar cada uma:
//   EDGE-R2-10 — o acompanhamento de "Instalar agora"/"Reverter" só aceita o progresso DESTA tentativa;
//   EDGE-R2-14 — disco sem medição não é "0 MB" nem acende o aviso de falta de espaço;
//   EDGE-R2-15 — leitura que falhou não é "nenhum servidor instalado" (V37: "não li" ≠ "vazio").

/** Abaixo disto o Postgres e o backup começam a falhar (o mesmo corte da tela e do console). */
export const DISCO_BAIXO_MB = 2048;

/** O espaço livre MEDIDO, em MB; null quando não houve medição (null, ausente, vazio) — nunca 0. */
export function discoMedido(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Falta espaço? Só com um número medido. */
export function discoBaixo(v: unknown): boolean {
  const d = discoMedido(v);
  return d !== null && d < DISCO_BAIXO_MB;
}

export type ProgressoDaTela = { fase?: string | null; ts?: string | null } | null | undefined;
export type SituacaoDaTentativa = 'aguardando' | 'em_curso' | 'ok' | 'erro' | 'interrompida';

/** O relógio do PowerShell grava o `ts` com fração de segundo; a folga cobre o arredondamento do mesmo relógio. */
const FOLGA_MS = 2000;

/**
 * Em que pé está a tentativa que a tela acompanha. `pedidoEm` = a hora do servidor no pedido (a API devolve); null =
 * acompanhando uma execução que já estava em curso (outra aba, agendamento) — aí vale qualquer progresso.
 * O progresso gravado ANTES do pedido é o da execução anterior: conta como "aguardando", nunca como o resultado desta
 * (antes, o `ok` antigo ainda no arquivo encerrava a instalação nova no primeiro segundo).
 */
export function situacaoDaTentativa(p: ProgressoDaTela, pedidoEm: string | null): SituacaoDaTentativa {
  if (!p?.fase) return 'aguardando';
  if (pedidoEm) {
    const desde = Date.parse(pedidoEm);
    const ts = p.ts ? Date.parse(p.ts) : NaN;
    if (Number.isFinite(desde) && (!Number.isFinite(ts) || ts < desde - FOLGA_MS)) return 'aguardando';
  }
  if (p.fase === 'ok' || p.fase === 'erro' || p.fase === 'interrompida') return p.fase;
  return 'em_curso';
}

export type CartaoDoServidor = 'saude' | 'atualizacao' | 'restaurar';
export type Verificacao = { nome: string; cartao: CartaoDoServidor; atencao: boolean };

/** As verificações do resumo do topo, a partir das três leituras (null = não lida ou não se aplica). */
export function verificacoesDoServidor(srv: any, atu: any, rest: any): Verificacao[] {
  const v: Verificacao[] = [];
  if (srv?.instalado) {
    const b = srv.backup ?? null;
    const horas = Number(b?.horas);
    v.push({ nome: 'Servidor online', cartao: 'saude', atencao: !srv.online });
    v.push({ nome: 'Backup', cartao: 'saude', atencao: !b || b.ok === false || (b?.horas != null && Number.isFinite(horas) && horas > 48) });
    v.push({ nome: 'Espaço livre', cartao: 'saude', atencao: discoBaixo(srv.discoLivreMb) });
    if (srv.precisaManutencao) v.push({ nome: 'Manutenção', cartao: 'saude', atencao: true });
  }
  if (atu) v.push({ nome: 'Versão do servidor', cartao: 'atualizacao', atencao: !!atu.disponivel || !!atu.versaoAtualRecolhida || atu.progresso?.fase === 'erro' });
  if (rest) v.push({ nome: 'Restauração', cartao: 'restaurar', atencao: !!rest.erro && !rest.restaurando && !rest.solicitado });
  return v;
}

/** O resumo do topo: o resultado das leituras e QUAIS falharam (não lidas ≠ sem servidor). */
export type ResumoDoServidor = { lista: Verificacao[]; naoLidas: string[] };

/** A frase do topo da tela. `null` = ainda conferindo. */
export function textoDoResumo(r: ResumoDoServidor | null): string {
  if (r === null) return 'Conferindo o servidor…';
  const { lista, naoLidas } = r;
  if (!lista.length && naoLidas.length) return `Não deu para conferir o servidor agora (sem resposta: ${naoLidas.join(', ')}).`;
  if (!lista.length) return 'Nenhum servidor local instalado nesta empresa.';
  const atencao = lista.filter((x) => x.atencao);
  const falta = naoLidas.length ? ` · não deu para ler: ${naoLidas.join(', ')}` : '';
  return `${lista.length - atencao.length} de ${lista.length} verificações em dia${atencao.length ? ` · pede atenção: ${atencao.map((x) => x.nome).join(', ')}` : ''}${falta}`;
}
