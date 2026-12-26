// CLIENTES › RETIRADAS NÃO BUSCADAS (mig 629; protótipo `mockups/regem-retirada-nao-buscada.html`, aba "Clientes"): os textos da
// lista — o motivo e onde o bloqueio vale. A situação de cada linha vem pronta do servidor (`GET /delivery/retirada/nao-buscadas`).

export type SituacaoNaRetirada = 'bloqueado' | 'alerta' | 'atencao' | 'liberado';
export type LinhaDaRetirada = {
  chave: string;
  telefone: string;
  nome: string | null;
  clienteId: string | null;
  unidadeId: string | null;
  unidadeNome: string | null;
  situacao: SituacaoNaRetirada;
  /** A situação veio de uma pessoa (bloqueado ou liberado à mão), com o motivo dela. */
  aMao: boolean;
  motivo: string | null;
  decididoPor: string | null;
  decididoEm: string | null;
  /** Quantos pedidos não buscados contam agora. */
  pedidos: number;
  pagaAntes: boolean;
  historico: { id: string; numero: string | null; total: number; em: string; porNome: string | null; conta: boolean }[];
};
export type ListaDaRetirada = { linhas: LinhaDaRetirada[]; cortada: boolean; dias: number };

export const SITUACOES_DA_RETIRADA: { v: SituacaoNaRetirada; rotulo: string; um: string; tom?: 'aviso' | 'critico' }[] = [
  { v: 'bloqueado', rotulo: 'Bloqueados', um: 'Bloqueado', tom: 'critico' },
  { v: 'alerta', rotulo: 'Alerta', um: 'Alerta', tom: 'aviso' },
  { v: 'atencao', rotulo: 'Atenção', um: 'Atenção', tom: 'aviso' },
  { v: 'liberado', rotulo: 'Liberados', um: 'Liberado' },
];

const FUSO = 'America/Sao_Paulo';
/** "26/12", com o ano quando não é o de agora (`hoje`: "AAAA-MM-DD"). */
export function diaDaRetirada(iso: string | null | undefined, hoje: string): string {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  const dia = d.toLocaleDateString('en-CA', { timeZone: FUSO });
  return `${dia.slice(8, 10)}/${dia.slice(5, 7)}${dia.slice(0, 4) === hoje.slice(0, 4) ? '' : `/${dia.slice(0, 4)}`}`;
}

/** "(21) 98765-4321"; o que não tem a cara de um número do Brasil fica como está. */
export function telefoneComDdd(v: string | null | undefined): string {
  let d = String(v ?? '').replace(/\D/g, '');
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return String(v ?? '');
}

const emReais = (n: number) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const meses = (dias: number) => Math.round(dias / 30);

/** O motivo da situação, em até duas linhas: a decisão de uma pessoa ou a conta dos pedidos. */
export function motivoDaLinha(l: LinhaDaRetirada, dias: number, hoje: string): { titulo: string; apoio: string } {
  if (l.aMao && (l.situacao === 'bloqueado' || l.situacao === 'liberado')) {
    const verbo = l.situacao === 'bloqueado' ? 'Bloqueado' : 'Liberado';
    return {
      titulo: `${verbo}${l.decididoPor ? ` por ${l.decididoPor}` : ' por uma pessoa'}`,
      apoio: [l.motivo ? `“${l.motivo}”` : '', diaDaRetirada(l.decididoEm, hoje)].filter(Boolean).join(' · '),
    };
  }
  const ultimo = l.historico.find((h) => h.conta) ?? l.historico[0];
  return {
    titulo: `${l.pedidos} ${l.pedidos === 1 ? 'pedido não buscado' : 'pedidos não buscados'} em ${meses(dias)} meses`,
    apoio: ultimo ? `o último em ${diaDaRetirada(ultimo.em, hoje)}, ${emReais(ultimo.total)}` : '',
  };
}

/** "Bloqueado onde": o que está bloqueado, em que loja e por quais caminhos. */
export function ondeEstaBloqueado(l: LinhaDaRetirada): { titulo: string; apoio: string } {
  if (l.situacao !== 'bloqueado') return { titulo: 'Não está bloqueado', apoio: '' };
  return {
    titulo: l.pagaAntes ? 'Retirada a pagar na loja' : 'Toda retirada',
    apoio: `${l.unidadeNome ?? 'Todas as lojas'} · cardápio online e WhatsApp`,
  };
}

/** O que o cliente ainda pode fazer, na gaveta. */
export function oQueAindaPode(l: LinhaDaRetirada): string {
  if (l.situacao !== 'bloqueado') return 'Tudo: ele pede para retirar e paga na loja.';
  return `${l.pagaAntes ? 'Pedir para entregar, e retirar pagando antes no Pix.' : 'Pedir para entregar.'} No iFood, na 99 e no Anota Aí o bloqueio não alcança: quem recebe o pedido ali é o aplicativo.`;
}

/** Quem é, para os títulos: o nome, ou o telefone. */
export const quemE = (l: Pick<LinhaDaRetirada, 'nome' | 'telefone'>): string => (l.nome ?? '').trim() || telefoneComDdd(l.telefone);
