import { somarDias } from '../../common/data';

// As contas do cartão "Assistentes de IA" (fase VI1; as mesmas do script do protótipo `mockups/regem-ia-do-dono.html`: `sitV`, `peso`,
// `noRegem`, `proxima`). Funções puras. O lado do Google já entra na conta, e nesta fase ninguém o preenche: ele chega com a VI2.

export type ItemDaVitrine = 'horario' | 'feriado' | 'telefone' | 'endereco' | 'link' | 'descricao' | 'alergenos' | 'preco';
/** A tela em que cada item se muda. O caminho escrito mora na tela (`frontend/src/lib/assistentes-de-ia.ts`), conferido contra o menu. */
export type OndeSeMuda = 'horarios' | 'loja' | 'cardapio';

export type Fato = {
  /** `<cardápio>:<item>`: nunca o nome escrito. */
  id: string;
  item: ItemDaVitrine;
  nome: string;
  unidadeId: string | null;
  loja: string;
  muda: OndeSeMuda;
  /** O que o cadastro diz, como o assistente lê. `null` = falta preencher. */
  regem: string | null;
  /** Os itens contados por prato: quantos têm a informação, de quantos. */
  tem?: number;
  de?: number;
  /** O que o Google mostra: ausente = não conferido; `null` = em branco. */
  google?: string | null;
  /** A diferença que o presidente deixou como está: o Google com a hora do balcão, e o cadastro com a da entrega. */
  deixado?: boolean;
  /** Por onde o cliente chega até a loja: errado, ele pode falar com outra pessoa. */
  contato?: boolean;
  /** O que falta, dito para a pessoa, ou o que ela precisa saber deste item. */
  nota?: string;
};

/** O caminho do menu, para quem responde sem tela (o Mister). O `check:assistentes` confere que é o mesmo da tela. */
export function caminhoDoItem(f: Pick<Fato, 'item' | 'muda'>): string {
  if (f.muda === 'horarios') return 'Delivery › Configurações › Horários';
  if (f.muda === 'loja') return 'Configurações › Loja';
  return f.item === 'alergenos' ? 'Cadastros › Cardápio › Avisos ao cliente' : 'Cadastros › Cardápio';
}

export type SituacaoDoFato = 'diferente' | 'branco' | 'preencher' | 'certo';
export function situacaoDoFato(f: Pick<Fato, 'regem' | 'tem' | 'de' | 'google' | 'deixado'>): SituacaoDoFato {
  if (f.de !== undefined) return (f.tem ?? 0) < f.de ? 'preencher' : 'certo';
  if (f.regem === null) return 'preencher';
  if (f.google === undefined) return 'certo';
  if (f.google === null) return 'branco';
  return f.deixado || f.google === f.regem ? 'certo' : 'diferente';
}

/** O telefone errado vem primeiro; depois o que está diferente, em branco e por preencher. */
export function pesoDoFato(f: Pick<Fato, 'regem' | 'tem' | 'de' | 'google' | 'deixado' | 'contato'>): number {
  const s = situacaoDoFato(f);
  if (s === 'certo') return 9;
  if (s === 'diferente') return f.contato ? 0 : 1;
  return s === 'branco' ? 2 : 3;
}

const bytes = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
export const emOrdem = (fatos: readonly Fato[]): Fato[] =>
  [...fatos].sort((a, b) => pesoDoFato(a) - pesoDoFato(b) || bytes(a.loja, b.loja) || bytes(a.nome, b.nome) || bytes(a.id, b.id));

/** "36 de 48 pratos", ou o que o cadastro diz. */
export const noRegem = (f: Pick<Fato, 'regem' | 'tem' | 'de'>): string =>
  f.de !== undefined ? `${f.tem ?? 0} de ${f.de} ${f.de === 1 ? 'prato' : 'pratos'}` : (f.regem ?? 'Falta preencher');

/** O começo do mês que vem, ou uma semana antes do próximo feriado: vale a que vier primeiro. */
export function proximaConferencia(hoje: string, feriado: string | null): { dia: string; porFeriado: boolean } {
  const [ano, mes] = hoje.split('-').map(Number);
  const mesQueVem = mes === 12 ? `${ano + 1}-01-01` : `${ano}-${String(mes + 1).padStart(2, '0')}-01`;
  const antes = feriado ? somarDias(feriado, -7) : null;
  return antes && antes > hoje && antes < mesQueVem ? { dia: antes, porFeriado: true } : { dia: mesQueVem, porFeriado: false };
}
