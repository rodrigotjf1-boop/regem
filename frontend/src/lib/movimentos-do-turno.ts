// SANGRIAS E SUPRIMENTOS DO TURNO (pedido do dono, 31/12/2026: "com seus motivos e quem deu a permissão"). A mesma lista em Relatórios ›
// Turnos e na aba Turnos dos Relatórios de vendas; o servidor lê em `common/movimentos-do-turno.ts`. As frases são conferidas por
// `npm run check:movimentos-do-turno`.

export type MovimentoDoTurno = {
  id: string;
  categoria: 'sangria' | 'suprimento';
  /** Vazio para quem não vê valores em R$. */
  valor: number | string | null;
  em: string;
  tipoDaSangria: string | null;
  descricao: string | null;
  quem?: string | null;
  /** A API de antes de 31/12/2026 não manda. */
  permissao?: 'senha' | 'sem_senha' | 'sem_registro';
  autorizadoPor?: string | null;
};

/** "Feira · tomate e alface". Quem não escreveu nada: "sem motivo escrito". */
export const motivoDoMovimento = (m: Pick<MovimentoDoTurno, 'tipoDaSangria' | 'descricao'>): string =>
  [m.tipoDaSangria, m.descricao].map((x) => String(x ?? '').trim()).filter(Boolean).join(' · ') || 'sem motivo escrito';

/** Quem deu a permissão. Vazio só quando a API ainda não diz. */
export function permissaoDoMovimento(m: Pick<MovimentoDoTurno, 'categoria' | 'permissao' | 'autorizadoPor'>): string {
  if (m.permissao === 'senha' && m.autorizadoPor) return `${m.categoria === 'sangria' ? 'autorizada' : 'autorizado'} por ${m.autorizadoPor}, com a senha`;
  if (m.permissao === 'sem_senha') return 'não pediu senha';
  if (m.permissao === 'sem_registro') return 'sem registro de quem autorizou';
  return '';
}

/** "3 sangrias" e o total delas; o mesmo com os suprimentos. Só o que o turno teve. */
export function somaDosMovimentos(lista: readonly MovimentoDoTurno[]): { rotulo: string; valor: number }[] {
  return (['sangria', 'suprimento'] as const).flatMap((c) => {
    const dela = lista.filter((m) => m.categoria === c);
    if (!dela.length) return [];
    const centavos = dela.reduce((s, m) => s + Math.round(Number(m.valor ?? 0) * 100), 0);
    return [{ rotulo: `${dela.length} ${c}${dela.length > 1 ? 's' : ''}`, valor: centavos / 100 }];
  });
}
