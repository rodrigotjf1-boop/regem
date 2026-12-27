import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { CCLASSTRIB_ACEITOS } from '../../fiscal/ibscbs-classificacao';
import { FRASE_CATEGORIAS_EXTRAS_DEMAIS, MAX_CATEGORIAS_EXTRAS } from '../categorias-extras';

/** O maior preço que a tela aceita (o mesmo teto do preço no iFood e da promoção). */
const PRECO_MAXIMO = 999_999.99;

export class VariacaoDto {
  // A variação de hoje que a tela leu (mig 609, V171): a edição casa por ele e muda a variação NO LUGAR. Ausente = casa pelo nome.
  @IsOptional()
  @IsUUID('loose')
  id?: string;

  @IsString()
  @MinLength(1)
  nome!: string;

  @IsOptional()
  @IsString()
  codigo?: string;

  // O preço da variação no balcão (mig 609): zero vale, negativo não (V109).
  @IsNumber()
  @Min(0, { message: 'O preço no balcão da variação não pode ser negativo.' })
  @Max(PRECO_MAXIMO, { message: 'O preço no balcão da variação passa de R$ 999.999,99: confira o valor digitado.' })
  precoVenda!: number;

  // O preço da variação no cardápio digital (mig 609, P-11): maior que zero, até 2 casas; vazio (`null`) = o do balcão da variação.
  // O serviço confere de novo (`precoCardapioDoPedido`).
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'O preço no cardápio digital da variação é inválido: use centavos (ex.: 19,90) ou deixe em branco.' })
  @IsPositive({ message: 'O preço no cardápio digital da variação tem de ser maior que zero: sairia de graça. Deixe em branco para valer o do balcão.' })
  @Max(PRECO_MAXIMO, { message: 'O preço no cardápio digital da variação passa de R$ 999.999,99: confira o valor digitado.' })
  precoCardapio?: number | null;

  @IsOptional()
  @IsNumber()
  fatorFicha?: number;

  @IsOptional()
  atributos?: Record<string, string>; // grade: {tamanho, cor}
}

export class ComboItemDto {
  @IsUUID('loose')
  componenteProdutoId!: string;

  @IsOptional()
  @IsNumber()
  quantidade?: number;
}

export class CreateProdutoDto {
  @IsOptional()
  @IsString()
  codigo?: string;

  @IsString()
  @MinLength(1)
  nome!: string;

  @IsOptional()
  @IsString()
  descricao?: string;

  @IsOptional()
  @IsUUID('loose')
  categoriaId?: string;

  @IsOptional()
  @IsUUID('loose')
  fichaId?: string;

  // Item de estoque de revenda (industrializado): fonte de custo (custo médio).
  @IsOptional()
  @IsUUID('loose')
  itemId?: string;

  // Unidade em que cada venda baixa o item do estoque (mig 309): a do estoque (fardo) ou uma
  // convertida do cadastro dele (unidade). Vazio = a do estoque.
  @IsOptional()
  @IsString()
  @MaxLength(40)
  itemUnidade?: string | null;

  @IsOptional()
  @IsIn(['simples', 'variavel', 'combo'])
  tipo?: string;

  @IsOptional()
  @IsString()
  unidadeMedida?: string;

  // O "Preço no balcão" (mig 609, P-1): PDV, comanda e mesa, QR da mesa, garçom, retirada lançada à mão e totem. Zero vale (o
  // brinde), negativo não (V109).
  @IsNumber()
  @Min(0, { message: 'O preço no balcão não pode ser negativo.' })
  @Max(PRECO_MAXIMO, { message: 'O preço no balcão passa de R$ 999.999,99: confira o valor digitado.' })
  precoVenda!: number;

  // O "Preço no cardápio digital" (mig 609, P-2/P-11): o cardápio sem mesa, o atendente do WhatsApp e a entrega lançada à mão.
  // Maior que zero, até 2 casas; vazio (`null`) = o do balcão; ausente mantém. O serviço confere de novo (`precoCardapioDoPedido`).
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'O preço no cardápio digital é inválido: use centavos (ex.: 19,90) ou deixe em branco.' })
  @IsPositive({ message: 'O preço no cardápio digital tem de ser maior que zero: sairia de graça. Deixe em branco para valer o do balcão.' })
  @Max(PRECO_MAXIMO, { message: 'O preço no cardápio digital passa de R$ 999.999,99: confira o valor digitado.' })
  precoCardapio?: number | null;

  @IsOptional()
  @IsNumber()
  precoCusto?: number;

  @IsOptional()
  @IsBoolean()
  controlaEstoque?: boolean;

  @IsOptional()
  @IsInt()
  validadeDias?: number;

  // Etiquetas de validade (mig 136)
  @IsOptional()
  @IsBoolean()
  controlaValidade?: boolean;

  @IsOptional()
  @IsInt()
  validadeFechadoDias?: number;

  @IsOptional()
  @IsInt()
  validadeAbertoDias?: number;

  @IsOptional()
  @IsBoolean()
  vaiParaProducao?: boolean;

  @IsOptional()
  @IsUUID('loose')
  setorProducaoId?: string;

  @IsOptional()
  @IsInt()
  tempoPreparoMin?: number;

  // Loja / cardápio (Fase L1)
  // Maior que zero (PROMO-R1-03, V109): o −5 passava e o cardápio tratava o item como crédito. Vazio = `null` (tira a promoção).
  // O serviço confere de novo (`precoPromocionalDoPedido`) e o par com o preço de venda (`recusaDoParDePrecos`).
  @IsOptional()
  @IsNumber({}, { message: 'Preço promocional inválido: informe um valor em reais (ex.: 19,90) ou deixe vazio.' })
  @IsPositive({ message: 'O preço promocional tem de ser maior que zero. Para tirar a promoção, deixe o campo vazio.' })
  precoPromocional?: number;
  @IsOptional() @IsArray() @IsString({ each: true }) selos?: string[];
  // Ajuste à mão dos alérgenos (mig 454, A3): só soma ao que vem da ficha; null limpa, ausente mantém.
  @IsOptional() @IsObject() alergenosAjuste?: Record<string, unknown> | null;
  // As duas marcas do próprio prato (mig 628): ausente mantém; null = ninguém disse (e nunca "sem álcool").
  @IsOptional() @IsIn(['sim', 'nao'], { message: 'Contém álcool: responda sim, não ou deixe sem resposta.' }) alcool?: 'sim' | 'nao' | null;
  @IsOptional() @IsBoolean({ message: 'Cru ou mal passado: responda sim, não ou deixe sem resposta.' }) cru?: boolean | null;
  // Canais de integração (delivery) em que o produto está pausado (mig 150).
  @IsOptional() @IsArray() @IsString({ each: true }) canaisPausados?: string[];
  // iFood pelo Orzuni (mig 369). Conferidos no serviço, com o motivo em pt-BR (`precoIfoodDoPedido`,
  // `exigirBooleano`): ausente mantém; preço null/vazio limpa. Só gravados com o direito ligado.
  @IsOptional() precoIfood?: number | string | null;
  @IsOptional() noIfood?: boolean;
  // A 99 (mig 401). Conferidos no serviço como os do iFood (`preco99DoPedido`, `exigirBooleano`): ausente
  // mantém; preço null/vazio limpa. Só gravados com o direito `precos_na_99` ligado.
  @IsOptional() preco99?: number | string | null;
  @IsOptional() na99?: boolean;
  @IsOptional() @IsBoolean() disponivelCardapio?: boolean;
  @IsOptional() @IsBoolean() disponivelBalcao?: boolean;
  @IsOptional() @IsBoolean() destaque?: boolean;
  @IsOptional() @IsBoolean() atacadoAtivo?: boolean; // liga faixas de atacado (mig 184)
  @IsOptional() @IsInt() vendaMultiplo?: number;
  @IsOptional() @IsInt() duracaoMin?: number;
  @IsOptional() @IsString() gtin?: string;
  @IsOptional() @IsString() cstPis?: string;
  @IsOptional() @IsNumber() aliqPis?: number;
  @IsOptional() @IsString() cstCofins?: string;
  @IsOptional() @IsNumber() aliqCofins?: number;

  // Fiscais (Fase G)
  @IsOptional() @IsString() ncm?: string;
  @IsOptional() @IsString() cfop?: string;
  @IsOptional() @IsString() cest?: string;
  @IsOptional() @IsString() origem?: string;
  @IsOptional() @IsString() csosn?: string;
  @IsOptional() @IsString() cstIcms?: string;
  @IsOptional() @IsString() unidadeTrib?: string;
  @IsOptional() @IsNumber() aliqIcms?: number;
  // IBS/CBS (mig 601): a classificação escolhida pela loja, da lista fechada do Regem. null = voltar à sugestão pela família;
  // ausente = manter (V16). Fora da lista = 400 (V158).
  @IsOptional() @IsIn([...CCLASSTRIB_ACEITOS]) ibscbsCClassTrib?: string | null;

  @IsOptional()
  @IsString()
  imagemRef?: string;

  @IsOptional()
  @IsUUID('loose')
  unidadeId?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => VariacaoDto)
  variacoes?: VariacaoDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ComboItemDto)
  combo?: ComboItemDto[];

  // "Peça também": IDs de produtos sugeridos vinculados a este produto.
  @IsOptional()
  @IsArray()
  @IsUUID('loose', { each: true })
  sugestoes?: string[];

  // "Também aparece em" (mig 610): as OUTRAS categorias em que o mesmo produto aparece — a principal é `categoriaId` e não
  // entra aqui. Ausente = não mexe; lista vazia = nenhuma. O serviço confere o resto (`categorias-extras.ts`).
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_CATEGORIAS_EXTRAS, { message: FRASE_CATEGORIAS_EXTRAS_DEMAIS })
  @ArrayUnique({ message: 'A mesma categoria apareceu duas vezes em "Também aparece em".' })
  @IsUUID('loose', { each: true, message: '"Também aparece em" tem um item que não é uma categoria.' })
  categoriasExtras?: string[];
}
