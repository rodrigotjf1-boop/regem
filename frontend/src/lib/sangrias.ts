// SANGRIAS E GASTOS nas telas (pedido do dono, 27/12/2026; protótipo `mockups/regem-sangrias-e-gastos.html`, SG-1 a SG-10; mig 640). Quem
// soma, agrupa e decide o que é gasto é o servidor (`backend/src/modules/financeiro/sangrias.*`); aqui ficam os textos da tela.

/** `centavos` nulo = o perfil não vê valores em reais. */
export interface SomaDeSangrias {
  centavos: number | null;
  n: number;
}
export interface Sangria {
  id: string;
  em: string;
  centavos: number | null;
  situacao: 'gasto' | 'guardado' | 'sem_tipo';
  tipoId: string | null;
  tipo: string | null;
  grupo: string | null;
  /** O que quem retirou escreveu no caixa. */
  texto: string | null;
  caixa: 'Balcão' | 'Delivery' | null;
  loja: string | null;
  quem: string | null;
  /** O "Pagar entregador" do Delivery entra no gasto, mas não se corrige aqui. */
  corrigivel: boolean;
  versao: number;
}
export interface SangriasDoPeriodo {
  periodo: { inicio: string; fim: string };
  verValores: boolean;
  gastos: SomaDeSangrias;
  guardado: SomaDeSangrias;
  semTipo: SomaDeSangrias;
  grupos: (SomaDeSangrias & { grupo: string; tipos: (SomaDeSangrias & { tipoId: string | null; nome: string })[] })[];
  linhas: Sangria[];
}

export interface TipoDeSangria {
  id: string;
  nome: string;
  contaComoGasto: boolean;
  grupo: string;
  pedeDescricao: boolean;
  ativo: boolean;
  versao: number;
  /** Quantas sangrias já feitas são deste tipo. */
  usos: number;
}
export interface ListaDeTipos {
  tipos: TipoDeSangria[];
  grupos: string[];
  sugeridos: number;
  maximo: number;
}
export type CamposDoTipo = Pick<TipoDeSangria, 'nome' | 'contaComoGasto' | 'grupo' | 'pedeDescricao'>;

export const NOME_DO_TIPO_MAXIMO = 40;
export const GRUPO_MAXIMO = 30;

const vezes = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
export const retiradasEm = (n: number) => vezes(n, 'retirada', 'retiradas');
export const sangriasEm = (n: number) => vezes(n, 'sangria', 'sangrias');

/** Embaixo do tipo, na lista: o que a pessoa escreveu. O guardado diz também que não é gasto. */
export function apoioDaSangria(l: Pick<Sangria, 'situacao' | 'texto'>): string {
  if (l.situacao === 'sem_tipo') return l.texto ?? 'sem motivo escrito';
  return [l.situacao === 'guardado' ? 'não é gasto' : null, l.texto].filter(Boolean).join(' · ');
}

/** O que a mudança de um tipo alcança: a sangria guarda o tipo, e não o nome dele (SG-7). */
export const alcanceDaMudanca = (usos: number): string | null =>
  usos ? `Vale também para ${usos === 1 ? 'a sangria já feita' : `as ${usos} sangrias já feitas`} com este tipo.` : null;

/** O que falta para salvar o tipo; vazio = pode. */
export function faltaNoTipo(t: CamposDoTipo): string {
  if (!t.nome.trim()) return 'Escreva o nome do tipo.';
  if (t.contaComoGasto && !t.grupo.trim()) return 'Escolha o grupo do gasto.';
  return '';
}
