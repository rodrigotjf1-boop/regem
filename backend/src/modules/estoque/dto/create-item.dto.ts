import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
  IsBoolean,
} from 'class-validator';

export class ConversaoDto {
  @IsString()
  unidadeDe!: string;

  @IsNumber()
  fator!: number;

  @IsString()
  unidadePara!: string;
}

export class CreateItemDto {
  @IsString()
  @MinLength(1)
  nome!: string;
  // Nome comercial (mig 311): como o produto é COMPRADO — lista de compras, pedido e conferência.
  // Vazio = usa o nome do produto (que é o da ficha técnica).
  @IsOptional()
  @IsString()
  @MaxLength(120)
  nomeComercial?: string;
  // Marcas (mig 311). Quando enviado, substitui a lista. O estoque continua um só.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  marcas?: string[];

  // Alérgenos pelo rótulo (mig 454): { conferido, contem[], podeConter[], gluten, lactose }. `null` limpa (ninguém
  // conferiu); ausente mantém. Conferido no serviço por `lerMarcacaoDeAlergenos` (common/alergenos.ts).
  @IsOptional()
  @IsObject()
  alergenos?: Record<string, unknown> | null;

  // Contém álcool (mig 628): 'sim' ou 'nao'; `null` = ninguém disse (e nunca "sem álcool"); ausente mantém.
  @IsOptional()
  @IsIn(['sim', 'nao'], { message: 'Contém álcool: responda sim, não ou deixe sem resposta.' })
  alcool?: 'sim' | 'nao' | null;

  // Destilado (mig 635): cachaça, gin, vodca, uísque, rum e licor. Só vale no produto que contém álcool; `null` = ninguém disse; ausente
  // mantém. Com 'sim', o produto só entra no estoque com a chave da nota.
  @IsOptional()
  @IsIn(['sim', 'nao'], { message: 'Destilado: responda sim, não ou deixe sem resposta.' })
  destilado?: 'sim' | 'nao' | null;

  // "Conferi com o rótulo novo" (mig 628): a pessoa olhou o rótulo da marca ou do fornecedor que entrou, e a marcação vale para ele.
  @IsOptional()
  @IsBoolean()
  rotuloConferido?: boolean;

  // FEITO NA LOJA (mig 314): a ficha técnica que produz este produto. `null` desfaz a ligação;
  // ausente mantém. A ficha tem de render na unidade principal do produto.
  @IsOptional()
  @IsUUID('loose')
  fichaId?: string | null;

  @IsOptional()
  @IsString()
  unidadeMedida?: string;

  @IsOptional()
  @IsNumber()
  estoqueMinimo?: number;

  @IsOptional()
  @IsUUID('loose')
  unidadeId?: string;

  // Categoria como texto livre (compat) — a UI usa categoriaItemId.
  @IsOptional()
  @IsString()
  categoria?: string;

  @IsOptional()
  @IsUUID('loose')
  fornecedorId?: string;

  // Múltiplos fornecedores (N:N). Quando enviado, substitui a lista; o 1º vira o principal.
  @IsOptional()
  @IsArray()
  @IsUUID('loose', { each: true })
  fornecedorIds?: string[];

  @IsOptional()
  @IsUUID('loose')
  categoriaItemId?: string;

  // Setor de estoque onde o insumo fica guardado (mig 178).
  @IsOptional()
  @IsUUID('loose')
  setorId?: string;

  // Setores onde o produto fica guardado (mig 307). Quando enviado, substitui a lista; o 1º
  // vira o principal (`setor_id`), os demais vão para `setores_extras`.
  @IsOptional()
  @IsArray()
  @IsUUID('loose', { each: true })
  setorIds?: string[];

  // Data de validade opcional (ISO yyyy-mm-dd do seletor nativo).
  @IsOptional()
  @IsString()
  validade?: string;

  // Validade após aberto, em DIAS (mig 182). Vazio = abrir não muda a validade.
  @IsOptional()
  @IsNumber()
  validadeAbertoDias?: number;

  // "Validade obrigatória no recebimento" (mig 504): ausente mantém. Conferido no serviço por `exigirBooleano` (V15).
  @IsOptional()
  @IsBoolean()
  validadeObrigatoria?: boolean;

  // Conversões personalizadas: 1 unidadeDe = fator unidadePara.
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ConversaoDto)
  conversoes?: ConversaoDto[];
}
