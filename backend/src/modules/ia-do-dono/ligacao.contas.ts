import { somarDias } from '../../common/data';

// As contas de uma LIGAÇÃO com a IA do dono (fase VI3; as mesmas do script do protótipo `mockups/regem-ia-do-dono.html`: `fim`, `sitP`,
// `deQuem`, `veOnde`). Funções puras: sem banco, sem relógio e sem segredo.

/** As IAs que podem ser ligadas. "Outra" fica de fora: cada uma entra com o endereço de volta conferido (`clientes.ts`). */
export const IAS = ['claude', 'chatgpt'] as const;
export type Ia = (typeof IAS)[number];
export const NOME_DA_IA: Record<Ia, string> = { claude: 'Claude', chatgpt: 'ChatGPT' };

/** O que uma ligação pode ver. Só leitura: não existe assunto que mude, pague ou aprove. */
export const ASSUNTOS = ['vendas', 'pedidos', 'estoque', 'contas'] as const;
export type Assunto = (typeof ASSUNTOS)[number];
export const PODE: Record<Assunto, { nome: string; oQue: string }> = {
  vendas: { nome: 'Vendas', oQue: 'Por dia, loja e canal. Só os seus canais' },
  pedidos: { nome: 'Pedidos', oQue: 'Quantos, a que horas e o que mais saiu' },
  estoque: { nome: 'Estoque', oQue: 'Saldo, mínimo e o que está acabando' },
  contas: { nome: 'Contas a pagar', oQue: 'Valor, vencimento e situação' },
};
/** As que o diálogo traz marcadas: contas a pagar só entra quando o presidente marca. */
export const ASSUNTOS_DE_INICIO: readonly Assunto[] = ['vendas', 'pedidos', 'estoque'];

/** O que nunca sai por ligação nenhuma. */
export const NUNCA: readonly string[] = [
  'Nome, telefone e endereço de cliente.',
  'Salário e dado da equipe.',
  'O que outra pessoa escreveu: observação, avaliação, e-mail.',
  'A venda do iFood. O termo dele não deixa.',
  'O que veio do Google.',
  'Senha, PIN e chave.',
];

export const VALE_DIAS = [30, 90, 180] as const;
export const LIMITES_POR_HORA = [30, 60, 120] as const;
export const AJUSTE_PADRAO = { valeDias: 90, limiteHora: 60, venda99: false } as const;
/** Quantos dias antes do fim ela pede para renovar. */
export const AVISA_ANTES = 7;

export type SituacaoDaLigacao = 'parada' | 'vencendo' | 'ligada' | 'vencida' | 'sem_acesso';
const ORDEM: Record<SituacaoDaLigacao, number> = { parada: 0, vencendo: 1, ligada: 2, vencida: 3, sem_acesso: 4 };

/** O último dia em que ela lê. */
export const fimDaLigacao = (desde: string, valeDias: number): string => somarDias(desde, valeDias);

/** Quantos dias faltam de `hoje` até `ate` (0 = hoje; negativo = já passou). */
export function diasAte(ate: string, hoje: string): number {
  return Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${hoje}T12:00:00Z`)) / 86_400_000);
}

/** `temAcesso`: a pessoa da ligação ainda entra no Regem com o que ela precisa, lido agora. */
export function situacaoDaLigacao(l: { parou: boolean; ate: string; temAcesso?: boolean }, hoje: string): SituacaoDaLigacao {
  if (l.temAcesso === false) return 'sem_acesso';
  if (l.parou) return 'parada';
  if (l.ate < hoje) return 'vencida';
  return diasAte(l.ate, hoje) <= AVISA_ANTES ? 'vencendo' : 'ligada';
}

/** Renovar soma o prazo ao fim de antes; a que já venceu conta de hoje. */
export const ateDepoisDeRenovar = (ate: string, valeDias: number, hoje: string): string => somarDias(ate < hoje ? hoje : ate, valeDias);

/** As que pedem a pessoa primeiro; no empate, a mais nova. As do mesmo dia ficam como chegam: o banco as manda pela hora em que foram ligadas. */
export function porOrdem<T extends { situacao: SituacaoDaLigacao; desde: string }>(ligacoes: readonly T[]): T[] {
  return [...ligacoes].sort((a, b) => ORDEM[a.situacao] - ORDEM[b.situacao] || (a.desde === b.desde ? 0 : a.desde < b.desde ? 1 : -1));
}

const primeiro = (nome: string): string => nome.trim().split(/\s+/)[0] ?? '';

/** "Seu Claude", ou "Claude de Marina". `dono` nulo = a de quem está olhando. */
export const deQuem = (ia: Ia, dono: string | null): string => (dono ? `${NOME_DA_IA[ia]} de ${primeiro(dono)}` : `Seu ${NOME_DA_IA[ia]}`);

/** Onde ela vê: uma loja só, as duas, ou todas. */
export function veOnde(loja: string | null, lojas: readonly string[]): string {
  if (loja) return `Só a ${loja}`;
  if (lojas.length === 1) return `A ${lojas[0]}`;
  return lojas.length === 2 ? 'As duas lojas' : `As ${lojas.length} lojas`;
}

export const ehIa = (v: unknown): v is Ia => typeof v === 'string' && (IAS as readonly string[]).includes(v);
export const ehAssunto = (v: unknown): v is Assunto => typeof v === 'string' && (ASSUNTOS as readonly string[]).includes(v);
/** Na ordem da casa e sem repetir: o que a tela mostra e o que a IA recebe saem iguais. */
export const naOrdem = (assuntos: readonly string[]): Assunto[] => ASSUNTOS.filter((a) => assuntos.includes(a));
