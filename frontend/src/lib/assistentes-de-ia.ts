// O QUE O CARTÃO "ASSISTENTES DE IA" LÊ E DIZ (`GET /assistentes-de-ia`, mig 655; `mockups/regem-ia-do-dono.html`). As contas são do servidor;
// aqui moram os nomes, as frases e a tela em que cada item se preenche. Sem import: o `npm run check:assistentes` roda este arquivo sozinho.
import type { Assistente } from './chegada-do-assistente';

export type ItemDaVitrine = 'horario' | 'feriado' | 'telefone' | 'endereco' | 'link' | 'descricao' | 'alergenos' | 'preco';
export type SituacaoDoFato = 'diferente' | 'branco' | 'preencher' | 'certo';
export type FatoNaTela = {
  id: string;
  item: ItemDaVitrine;
  nome: string;
  unidadeId: string | null;
  loja: string;
  muda: 'horarios' | 'loja' | 'cardapio';
  situacao: SituacaoDoFato;
  noRegem: string;
  tem?: number;
  de?: number;
  contato?: boolean;
  nota?: string;
};
export type CardapioDosAssistentes = { id: string; unidadeId: string | null; loja: string; ativo: boolean; leem: boolean };
export type PedidoDoGerente = { id: string; item: ItemDaVitrine; nome: string; unidadeId: string; loja: string; quem: string; em: string };
export type CartaoDosAssistentes = {
  presidente: boolean;
  hoje: string;
  cardapios: CardapioDosAssistentes[];
  fatos: FatoNaTela[];
  contagem: Record<SituacaoDoFato | 'todos', number>;
  proxima: { dia: string; porFeriado: boolean };
  chegou: { dias: number; desde: string; total: number; por: { assistente: Assistente; nome: string; quantos: number }[] };
  pedidos: PedidoDoGerente[];
};

export const SITUACOES: readonly { id: SituacaoDoFato; aba: string; chip: string; tom: 'critico' | 'aviso' | 'ok' | 'neutro' }[] = [
  { id: 'diferente', aba: 'Diferentes', chip: 'Diferente', tom: 'aviso' },
  { id: 'branco', aba: 'Em branco', chip: 'Em branco', tom: 'aviso' },
  { id: 'preencher', aba: 'Falta preencher', chip: 'Falta preencher', tom: 'aviso' },
  { id: 'certo', aba: 'Certos', chip: 'Certo', tom: 'ok' },
];
export const situacaoDoFato = (id: SituacaoDoFato) => SITUACOES.find((s) => s.id === id)!;

/**
 * A tela em que o item se preenche: o caminho do menu, como a pessoa lê, e o endereço, que já abre no que falta. `horarios` é outra parte da
 * mesma tela do cartão.
 */
export function ondeSePreenche(f: Pick<FatoNaTela, 'item' | 'muda'>): { caminho: string; rota: string } {
  if (f.muda === 'horarios') return { caminho: 'Delivery › Configurações › Horários', rota: '/delivery/configuracoes?aba=horarios' };
  if (f.muda === 'loja') return { caminho: 'Configurações › Loja', rota: '/loja' };
  if (f.item === 'alergenos') return { caminho: 'Cadastros › Cardápio › Avisos ao cliente', rota: '/produtos?aba=avisos&situacao=sem' };
  if (f.item === 'descricao') return { caminho: 'Cadastros › Cardápio', rota: '/produtos?falta=descricao' };
  return { caminho: 'Cadastros › Cardápio', rota: '/produtos' };
}

/** O que falta, dito para a pessoa. `null` = está certo. */
export function oQueFalta(f: FatoNaTela): string | null {
  if (f.situacao !== 'preencher') return f.nota ?? null;
  const faltam = (f.de ?? 0) - (f.tem ?? 0);
  if (f.de !== undefined) return `${faltam} de ${f.de} sem informação. O assistente diz que a loja não informou.`;
  return f.nota ?? null;
}

/**
 * Quem preenche: o presidente, em qualquer tela; o gerente, no horário (é outra parte desta tela) e no cardápio, quando pode mexer nele. O
 * telefone e o endereço ficam em Configurações › Loja, que é só do presidente: o gerente pede.
 */
export const podePreencher = (f: Pick<FatoNaTela, 'muda'>, presidente: boolean, mexeNoCardapio: boolean): boolean =>
  presidente || f.muda === 'horarios' || (f.muda === 'cardapio' && mexeNoCardapio);

const diaEMes = (dia: string): string => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
/** "Vale olhar de novo em 31/08, uma semana antes do feriado." A leitura é feita na hora: a data é a de voltar aqui. */
export const quandoOlhar = (p: CartaoDosAssistentes['proxima']): string => `Vale olhar de novo em ${diaEMes(p.dia)}${p.porFeriado ? ', uma semana antes do feriado' : ''}.`;

export const visitas = (n: number): string => `${n.toLocaleString('pt-BR')} ${n === 1 ? 'visita' : 'visitas'}`;

/** O selo do cartão na grade. O que espera a pessoa vem primeiro. */
export function seloDoCartao(c: CartaoDosAssistentes): { tom: 'ok' | 'off' | 'atencao'; texto: string } {
  const noAr = c.cardapios.filter((k) => k.ativo);
  if (!noAr.length) return { tom: 'off', texto: 'sem cardápio no ar' };
  if (c.presidente && c.pedidos.length) return { tom: 'atencao', texto: c.pedidos.length === 1 ? '1 pedido' : `${c.pedidos.length} pedidos` };
  if (noAr.every((k) => !k.leem)) return { tom: 'off', texto: 'fora dos assistentes' };
  const falta = c.contagem.preencher + c.contagem.branco + c.contagem.diferente;
  return falta ? { tom: 'atencao', texto: `${falta} para acertar` } : { tom: 'ok', texto: 'tudo certo' };
}
