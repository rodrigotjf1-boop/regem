// A TRIAGEM DA CENTRAL DE ATENDIMENTO (Q2 do docs/plano-atendente-qualidade.md; protótipo
// `mockups/regem-triagem-atendimento.html`, aprovado pelo dono em 01/12/2026) — o que a tela precisa para desenhar o nível.
// O NÍVEL é decidido no servidor (`backend/src/common/triagem.ts`: a IA propõe, o Regem confere os sinais, vale o maior; a
// espera sobe; o prazo da plataforma pesa) e chega pronto em `caso.triagem`. Aqui ficam só os nomes, as cores (tokens) e o
// tempo até o alvo — a tela não recalcula o nível.

export type Nivel = 1 | 2 | 3 | 4 | 5;
export const NIVEIS: Nivel[] = [1, 2, 3, 4, 5];
export const ehNivel = (v: unknown): v is Nivel => [1, 2, 3, 4, 5].includes(Number(v)) && Number.isInteger(Number(v));

/** O nome vai SEMPRE escrito junto da cor (TR-1); o emoji é decorativo (escondido do leitor de tela). */
export const NOME_DO_NIVEL: Record<Nivel, string> = {
  1: 'Imediato',
  2: 'Muito urgente',
  3: 'Urgente',
  4: 'Pouco urgente',
  5: 'Não urgente',
};
export const EMOJI_DO_NIVEL: Record<Nivel, string> = { 1: '🔴', 2: '🟠', 3: '🟡', 4: '🟢', 5: '🔵' };

/** As classes de cada nível (tokens `n1`…`n5` do tema — `globals.css`). Escritas inteiras para o Tailwind achar. */
export const CORES_DO_NIVEL: Record<Nivel, { selo: string; faixa: string; contagem: string }> = {
  1: { selo: 'border-n1-faixa bg-n1-bg text-n1-ink', faixa: 'border-l-n1-faixa', contagem: 'bg-n1-bg text-n1-ink' },
  2: { selo: 'border-n2-faixa bg-n2-bg text-n2-ink', faixa: 'border-l-n2-faixa', contagem: 'bg-n2-bg text-n2-ink' },
  3: { selo: 'border-n3-faixa bg-n3-bg text-n3-ink', faixa: 'border-l-n3-faixa', contagem: 'bg-n3-bg text-n3-ink' },
  4: { selo: 'border-n4-faixa bg-n4-bg text-n4-ink', faixa: 'border-l-n4-faixa', contagem: 'bg-n4-bg text-n4-ink' },
  5: { selo: 'border-n5-faixa bg-n5-bg text-n5-ink', faixa: 'border-l-n5-faixa', contagem: 'bg-n5-bg text-n5-ink' },
};

export type SinalDoCaso = { codigo: string; nivel: Nivel; texto: string; em?: string };
export type MarcoDaCor = {
  em: string;
  tipo: 'chegou' | 'nivel' | 'manual' | 'espera' | 'aviso' | 'sinal';
  de: Nivel | null;
  para: Nivel | null;
  texto: string;
};

/** O que o servidor manda de cada caso (`triagemParaATela`). */
export type TriagemDoCaso = {
  nivel: Nivel;
  nome: string;
  base: Nivel;
  ia: { nivel: Nivel; motivo: string | null } | null;
  sinais: SinalDoCaso[];
  subiuPelaEspera: number;
  /** Até quando alguém deve pegar (null = "no dia", ou o caso já está com alguém). */
  alvoEm: string | null;
  manual: { de: Nivel | null; para: Nivel | null; motivo: string | null; porNome: string | null; em: string | null } | null;
  porque: string;
  historico: MarcoDaCor[];
};

/** Os tempos da loja em uso (vêm com a fila): "alvo: 5 min", "sobe sozinho até". */
export type TriagemDaLoja = { alvos: { 2: number; 3: number; 4: number; 5: 'dia' | number }; subir: boolean; teto: 1 | 2 };
export const TRIAGEM_DA_LOJA_PADRAO: TriagemDaLoja = { alvos: { 2: 5, 3: 15, 4: 30, 5: 'dia' }, subir: true, teto: 2 };

/** O nível de um caso (o servidor manda; o servidor antigo, sem a triagem, cai na prioridade de antes). */
export function nivelDoCaso(c: { triagem?: TriagemDoCaso | null; prioridade?: string | null }): Nivel {
  if (c.triagem && ehNivel(c.triagem.nivel)) return c.triagem.nivel;
  return c.prioridade === 'urgente' ? 2 : 4;
}

/** "já", "5 min", "no dia", "2 h". */
export function alvoTexto(n: Nivel, a: TriagemDaLoja = TRIAGEM_DA_LOJA_PADRAO): string {
  if (n === 1) return 'já';
  const v = a.alvos[n as 2 | 3 | 4 | 5];
  if (v === 'dia') return 'no dia';
  const m = Number(v);
  return m >= 60 && m % 60 === 0 ? `${m / 60} h` : `${m} min`;
}

export type TempoDoAlvo = { texto: string; tom: 'passou' | 'perto' | '' };

/**
 * O tempo até o alvo de um caso NA FILA: "faltam 3 min", "vence agora", "passou 5 min do alvo" — e "no dia" no Não urgente
 * sem alvo em minutos. Com alguém ou aguardando, o relógio parou (TR-4): nada.
 */
export function tempoDoAlvo(c: { situacao?: string; triagem?: TriagemDoCaso | null }, agora: number): TempoDoAlvo | null {
  if (c.situacao !== 'fila' || !c.triagem) return null;
  if (!c.triagem.alvoEm) return c.triagem.nivel === 5 ? { texto: 'no dia', tom: '' } : null;
  const ms = new Date(c.triagem.alvoEm).getTime() - agora;
  if (!Number.isFinite(ms)) return null;
  if (ms > 0) {
    const min = Math.ceil(ms / 60_000);
    return { texto: `faltam ${min} min`, tom: min <= 2 ? 'perto' : '' };
  }
  const passou = Math.floor(-ms / 60_000);
  if (passou === 0) return { texto: c.triagem.nivel === 1 ? 'alvo: já' : 'vence agora', tom: 'perto' };
  return { texto: `passou ${passou} min do alvo`, tom: 'passou' };
}

export const passouDoAlvo = (c: { situacao?: string; triagem?: TriagemDoCaso | null }, agora: number) => tempoDoAlvo(c, agora)?.tom === 'passou';

/** O mínimo que os sinais pedem (o mais urgente) — descer abaixo dele só gerente e presidente (TR-5). */
export function minimoDosSinais(t: TriagemDoCaso | null | undefined): Nivel | null {
  const ns = (t?.sinais ?? []).map((s) => s.nivel).filter(ehNivel);
  return ns.length ? (Math.min(...ns) as Nivel) : null;
}
