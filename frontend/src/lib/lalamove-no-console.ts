// A LALAMOVE DE CADA LOJA NO CONSOLE DA DMS (EF3): o que a aba "Entregador de fora" lê e diz. Nenhuma conta daqui repete a do servidor: a situação, o
// final da chave e o que falta à loja vêm dele (`entregador-de-fora-console.service.ts`), e o `npm run check:entregador-de-fora` compara.
import { emLista } from './conciliacao';
import { quandoFoi } from './ponto-oficial';

export const SITUACOES_DA_CHAVE = ['sem_chave', 'com_chave', 'ligada'] as const;
export type SituacaoDaChave = (typeof SITUACOES_DA_CHAVE)[number];
export const AMBIENTES = ['producao', 'teste'] as const;
export type Ambiente = (typeof AMBIENTES)[number];

export type LojaNoConsole = {
  id: string;
  loja: string;
  empresa: string;
  situacao: SituacaoDaChave;
  /** Os 4 últimos da chave, para saber qual é. A chave inteira não volta. */
  final: string | null;
  ambiente: Ambiente | null;
  em: string | null;
  por: string | null;
  resposta: 'nao_conferido' | 'pronto' | 'sem_servico' | 'nao_respondeu' | null;
  motivo: string | null;
  cidade: string | null;
  falta: string[];
};
export type LojasNoConsole = { ligado: boolean; busca: string; lojas: LojaNoConsole[]; noMaximo: number };
export type ChaveNova = { chave: string; segredo: string; ambiente: Ambiente };

export const SELO: Record<SituacaoDaChave, { texto: string; cor: 'ok' | 'aviso' | 'neutro' }> = {
  sem_chave: { texto: 'Sem chave', cor: 'neutro' },
  com_chave: { texto: 'Com chave, falta a loja ligar', cor: 'aviso' },
  ligada: { texto: 'Ligada pela loja', cor: 'ok' },
};
export const DO_AMBIENTE: Record<Ambiente, string> = { producao: 'Produção, com corridas de verdade', teste: 'Teste, sem corrida de verdade' };

/** "Chave de produção, final 0000. Guardada por Ana em 17/09 às 20:14." */
export function daChave(l: LojaNoConsole, hoje: string): string | null {
  if (l.situacao === 'sem_chave') return null;
  const quando = l.em ? quandoFoi(l.em, hoje).replace(/^(\d)/, 'em $1').replace(/^[HO]/, (x) => x.toLowerCase()) : '';
  return `Chave de ${l.ambiente === 'teste' ? 'teste' : 'produção'}, final ${l.final ?? '?'}. Guardada${l.por ? ` por ${l.por}` : ''}${quando ? ` ${quando}` : ''}.`;
}
/** O que só a loja preenche, e sem o que a Lalamove não dá preço. */
export const oQueFalta = (l: LojaNoConsole): string | null => (l.falta.length ? `Falta no cadastro da loja: ${emLista(l.falta)}.` : null);
/** O que a Lalamove disse da loja na última conferência, só quando ela não atende. */
export function oQueElaDisse(l: LojaNoConsole): string | null {
  if (l.resposta === 'sem_servico') return l.motivo ?? 'A Lalamove não atende o endereço desta loja.';
  return l.resposta === 'nao_respondeu' ? (l.motivo ?? 'A Lalamove não respondeu na última conferência.') : null;
}

/** As chaves coladas do painel vêm com espaço e quebra de linha em volta. */
export const chaveLimpa = (c: { chave: string; segredo: string; ambiente: Ambiente | '' }): ChaveNova | null => {
  const chave = c.chave.trim();
  const segredo = c.segredo.trim();
  return chave && segredo && c.ambiente ? { chave, segredo, ambiente: c.ambiente } : null;
};
/** A loja respondida pelo servidor entra no lugar da que estava na lista. */
export const comALoja = (d: LojasNoConsole, loja: LojaNoConsole): LojasNoConsole => ({ ...d, lojas: d.lojas.map((l) => (l.id === loja.id ? loja : l)) });
