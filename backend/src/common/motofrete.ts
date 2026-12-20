// O MOTOFRETE (frente 5 da contratação, fase 11; protótipo `mockups/regem-contratacao-intermitente.html`, aba "Entregadores"):
// quem tem a periculosidade e a situação da pasta de documentos. Funções PURAS, as mesmas na convocação, na conta do dia, na
// gaveta do entregador, no "Quem leva?" e na oferta de pedido (V74).

/** O adicional de periculosidade de quem trabalha de moto (CLT, art. 193 §§1º e 4º), em %. */
export const PERICULOSIDADE_PCT = 30;

export const VEICULOS = ['moto', 'bicicleta', 'carro', 'a_pe'] as const;
export type Veiculo = (typeof VEICULOS)[number];
export const NOME_DO_VEICULO: Record<Veiculo, string> = { moto: 'Moto', bicicleta: 'Bicicleta', carro: 'Carro', a_pe: 'A pé' };

/** A função é de entregador? A mesma régua do "Quem leva?" (`listarEntregadores`: o nome da função contém "entregador"). */
export function ehFuncaoDeEntregador(funcao: string | null | undefined): boolean {
  return /entregador/i.test(String(funcao ?? ''));
}

/**
 * Com que ele entrega, para a conta: o que está no cadastro ou, sem nada informado, moto — o entregador de moto é o comum, e a
 * falta da informação nunca pode tirar os 30% de quem tem direito. Quem entrega de outro jeito, a loja informa.
 */
export function veiculoQueVale(veiculo: string | null | undefined): Veiculo {
  return (VEICULOS as readonly string[]).includes(String(veiculo)) ? (veiculo as Veiculo) : 'moto';
}

/** A periculosidade do turno, em %: 30 para o entregador de moto; 0 para as outras funções e os outros veículos. */
export function periculosidadeDoTurno(funcao: string | null | undefined, veiculo: string | null | undefined): number {
  return ehFuncaoDeEntregador(funcao) && veiculoQueVale(veiculo) === 'moto' ? PERICULOSIDADE_PCT : 0;
}

// ── A pasta do motofrete (Lei 12.009/2009, art. 2º; CTB, art. 139-A) ──

/** Os itens, na ordem da tela. `cnh` e `inspecao` têm validade obrigatória (o CHECK da mig 594). */
export const ITENS_DA_PASTA = ['idade', 'cnh', 'curso', 'colete', 'moto', 'inspecao'] as const;
export type ItemDaPasta = (typeof ITENS_DA_PASTA)[number];
export const ITENS_COM_VALIDADE: readonly ItemDaPasta[] = ['cnh', 'inspecao'];

export const NOME_DO_ITEM: Record<ItemDaPasta, string> = {
  idade: '21 anos ou mais',
  cnh: 'CNH da moto há 2 anos ou mais',
  curso: 'Curso especializado',
  colete: 'Colete com faixas refletivas',
  moto: 'A moto: autorização do órgão estadual de trânsito, placa de aluguel, protetor de motor e aparador de linha',
  inspecao: 'Inspeção da moto, a cada 6 meses',
};

/** Quantos dias antes do vencimento a pasta já avisa [proposta: o protótipo avisa 7 dias antes, em 25/01 para 01/02]. */
export const DIAS_DE_AVISO = 15;

export type SituacaoDoItem = 'em_dia' | 'vencendo' | 'vencido' | 'falta';
/** Da pasta inteira: a pior situação dos itens; `nao_se_aplica` para quem não entrega de moto (a lei é do motofrete). */
export type SituacaoDaPasta = SituacaoDoItem | 'nao_se_aplica';

export interface DocumentoDaPasta {
  item: ItemDaPasta;
  /** YYYY-MM-DD, ou nulo no item sem validade. */
  venceEm: string | null;
}

export interface ItemConferido {
  item: ItemDaPasta;
  situacao: SituacaoDoItem;
  venceEm: string | null;
}

const diasEntre = (de: string, ate: string): number =>
  Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000);

/** A situação de um item no dia da LOJA (`hoje`, V46). No dia do vencimento ele ainda vale. */
export function situacaoDoItem(doc: DocumentoDaPasta | null | undefined, hoje: string): SituacaoDoItem {
  if (!doc) return 'falta';
  if (!doc.venceEm) return 'em_dia';
  const faltam = diasEntre(hoje, doc.venceEm);
  if (faltam < 0) return 'vencido';
  return faltam <= DIAS_DE_AVISO ? 'vencendo' : 'em_dia';
}

const PIOR: Record<SituacaoDoItem, number> = { em_dia: 0, vencendo: 1, falta: 2, vencido: 3 };

/** A pasta inteira: cada item na ordem da tela, a situação geral e se há algo que impede (vencido ou faltando). */
export function pastaDoMotofrete(
  documentos: DocumentoDaPasta[],
  hoje: string,
  veiculo: string | null | undefined,
): { situacao: SituacaoDaPasta; itens: ItemConferido[]; impede: boolean } {
  if (veiculoQueVale(veiculo) !== 'moto') return { situacao: 'nao_se_aplica', itens: [], impede: false };
  const itens = ITENS_DA_PASTA.map((item) => {
    const doc = documentos.find((d) => d.item === item) ?? null;
    return { item, situacao: situacaoDoItem(doc, hoje), venceEm: doc?.venceEm ?? null };
  });
  const situacao = itens.reduce<SituacaoDoItem>((pior, i) => (PIOR[i.situacao] > PIOR[pior] ? i.situacao : pior), 'em_dia');
  return { situacao, itens, impede: situacao === 'vencido' || situacao === 'falta' };
}
