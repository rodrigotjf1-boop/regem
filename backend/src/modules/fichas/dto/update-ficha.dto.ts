import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsNumber,
  IsPositive,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ConversaoDto } from '../../estoque/dto/create-item.dto';
import { CreateIngredienteDto } from './create-ingrediente.dto';

export class UpdateFichaDto {
  @IsOptional()
  @IsString()
  nome?: string;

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

  // Margem de perda em % (mig 318). Ausente mantém; `null` tira a margem.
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
  popId?: string;

  @IsOptional()
  @IsBoolean()
  ativo?: boolean;

  // Conversões do RENDIMENTO (mig 319): "1 saco = 1,5 kg", "1 saco = 10 porção". Outra ficha que usa
  // esta como sub-receita informa a quantidade em qualquer dessas unidades. Ausente mantém; [] tira.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ConversaoDto)
  conversoes?: ConversaoDto[];

  // Se enviado, SUBSTITUI os ingredientes da ficha pela lista (a linha com o `id` que a tela abriu fica com o mesmo id — EST-R1-76).
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateIngredienteDto)
  ingredientes?: CreateIngredienteDto[];

  // A versão da composição que a tela abriu (`versaoComposicao` de GET /fichas — EST-R1-81). Obrigatória quando os ingredientes vêm:
  // o serviço confere com a gravada, com a ficha travada, e devolve 409 (com a ficha atual) se outra pessoa mudou a composição.
  @ValidateIf((o) => o.ingredientes !== undefined)
  @IsString({ message: 'A tela está desatualizada: recarregue a página e salve a ficha de novo.' })
  @MaxLength(64)
  versaoComposicao?: string;
}
