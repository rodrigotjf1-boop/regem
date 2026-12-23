// Tipos + constantes compartilhados das telas de produto (extraídos de
// app/produtos/page.tsx sem mudança de comportamento).

export type Variacao = {
  id?: string; // a variação de hoje (a edição casa por ele e muda NO LUGAR — mig 609, V171); a nova não tem
  nome: string;
  codigo: string;
  precoVenda: string; // o preço da variação no balcão
  precoCardapio: string; // o preço da variação no cardápio digital (mig 609): vazio = o do balcão dela
  fatorFicha: string;
  tamanho: string;
  cor: string;
};

export type Combo = { componenteProdutoId: string; quantidade: string };

export const brl = (n: number) =>
  Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export const selectCls =
  'flex h-11 w-full rounded-md border border-input bg-card px-3 text-sm';

export const SELOS = [
  { v: 'mais_pedido', l: '🔥 Mais pedido' },
  { v: 'novo', l: '✨ Novo' },
  { v: 'veg', l: '🌱 Veg' },
  { v: 'sem_gluten', l: '🌾 S/ glúten' },
  { v: 'sem_lactose', l: '🥛 S/ lactose' },
  { v: 'picante', l: '🌶️ Picante' },
  { v: 'promocao', l: '🏷️ Promoção' },
];

export const vazio = () => ({
  codigo: '',
  nome: '',
  descricao: '',
  categoriaId: '',
  categoriasExtras: [] as string[], // "Também aparece em" (mig 610): as categorias além da principal
  fichaId: '',
  itemId: '',
  itemUnidade: '', // unidade em que cada venda baixa o item do estoque ('' = a do estoque)
  tipo: 'simples',
  unidadeMedida: 'un',
  precoVenda: '', // o "Preço no balcão" (PDV, comanda e mesa, QR da mesa, garçom, totem)
  precoCardapio: '', // o "Preço no cardápio digital" (mig 609): vazio = o mesmo do balcão
  precoCusto: '',
  custoEfetivo: null,
  custoEfetivoDelivery: null,
  custoFonte: null,
  itemNome: null,
  controlaEstoque: true,
  validadeDias: '',
  controlaValidade: false,
  validadeFechadoDias: '',
  validadeAbertoDias: '',
  vaiParaProducao: true,
  setorProducaoId: '',
  tempoPreparoMin: '',
  imagemRef: '',
  precoPromocional: '',
  disponivelCardapio: true,
  disponivelBalcao: true,
  destaque: false,
  atacadoAtivo: false,
  selos: [] as string[],
  canaisPausados: [] as string[],
  precoIfood: '', // preço no iFood (mig 369): vazio = o Regem não mexe no preço de lá
  noIfood: false, // está no cardápio do iFood
  sugestoes: [] as string[],
  duracaoMin: '',
  vendaMultiplo: '',
  ncm: '',
  cfop: '',
  origem: '0',
  csosn: '102',
  cstIcms: '',
  gtin: '',
  cstPis: '',
  aliqPis: '',
  cstCofins: '',
  aliqCofins: '',
  ibscbsCClassTrib: '', // IBS/CBS: vazio = a sugestão pela família (mig 601)
  variacoes: [] as Variacao[],
  combo: [] as Combo[],
});
