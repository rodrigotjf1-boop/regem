import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsNumber,
  IsPositive,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { ConversaoDto } from '../../estoque/dto/create-item.dto';
import { CreateIngredienteDto } from './create-ingrediente.dto';

export class CreateFichaDto {
  @IsString()
  @MinLength(2)
  nome: string;

  @IsOptional()
  @IsString()
  categoria?: string;

  @IsOptional()
  @IsNumber()
  @IsPositive({ message: 'O rendimento tem de ser maior que zero.' })
  rendimento?: number;

  @IsOptional()
  @IsString()
  rendimentoUnidade?: string;

  @IsOptional()
  @IsNumber()
  porcaoTamanho?: number;

  @IsOptional()
  @IsString()
  porcaoUnidade?: string;

  @IsOptional()
  @IsString()
  validade?: string;

  @IsOptional()
  @IsNumber()
  precoVenda?: number;

  @IsOptional()
  @IsNumber()
  metaCmv?: number;

  // Margem de perda em % (mig 318), somada ao custo inteiro da ficha. Vazio/`null` = sem margem.
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  margemPerda?: number | null;

  @IsOptional()
  @IsUUID('loose')
  setorId?: string;

  @IsOptional()
  @IsUUID('loose')
  unidadeId?: string;

  @IsOptional()
  @IsUUID('loose')
  popId?: string;

  // Conversões do RENDIMENTO (mig 319): "1 saco = 1,5 kg", "1 saco = 10 porção". Outra ficha que usa
  // esta como sub-receita informa a quantidade em qualquer dessas unidades. Ausente mantém; [] tira.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ConversaoDto)
  conversoes?: ConversaoDto[];

  // Cada linha passa pelas regras de `CreateIngredienteDto`, como na edição (EST-R1-53: na criação as linhas não eram conferidas e a
  // quantidade negativa entrava).
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateIngredienteDto)
  ingredientes?: CreateIngredienteDto[];
}
