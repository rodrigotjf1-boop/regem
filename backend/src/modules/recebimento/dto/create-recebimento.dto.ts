import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  ValidateNested,
} from 'class-validator';

export class RecebimentoItemDto {
  @IsUUID('loose')
  itemId!: string;

  @IsOptional()
  @IsNumber()
  qtdEsperada?: number;

  @IsOptional()
  @IsNumber()
  qtdRecebida?: number;

  @IsOptional()
  @IsNumber()
  custoUnitario?: number;

  @IsOptional()
  @IsIn(['ok', 'parcial', 'nao_veio', 'danificado', 'excedente'])
  divergencia?: string;

  @IsOptional()
  @IsDateString()
  validade?: string;

  // A escolha da validade no produto de "Validade obrigatória no recebimento" (EST-R3-01, mig 530): "sem validade" ou "não sei"
  // (a validade fica pendente no lote) — a mesma regra do pedido de compra.
  @IsOptional()
  @IsBoolean()
  validadeIndefinida?: boolean;

  @IsOptional()
  @IsBoolean()
  validadePendente?: boolean;

  @IsOptional()
  @IsString()
  fotoRef?: string;

  @IsOptional()
  @IsString()
  obs?: string;
}

export class CreateRecebimentoDto {
  @IsOptional()
  @IsUUID('loose')
  fornecedorId?: string;

  @IsOptional()
  @IsUUID('loose')
  unidadeId?: string;

  @IsOptional()
  @IsDateString()
  data?: string;

  @IsOptional()
  @IsDateString()
  vencimento?: string;

  @IsOptional()
  @IsString()
  notaRef?: string;

  @IsOptional()
  @IsString()
  notaFotoRef?: string;

  @IsOptional()
  @IsString()
  obs?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RecebimentoItemDto)
  itens!: RecebimentoItemDto[];
}
