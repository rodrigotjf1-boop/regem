import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class CompraItemDto {
  @IsUUID('loose')
  itemId!: string;

  @IsNumber()
  quantidade!: number;

  @IsOptional()
  @IsNumber()
  custoUnitario?: number;

  // Marca do item (mig 311). Obrigatória quando o produto tem duas ou mais marcas cadastradas.
  @IsOptional()
  @IsString()
  @MaxLength(60)
  marca?: string;

  // 2ª opção de marca, caso a 1ª falte (mig 312). Só vale em produto com duas ou mais marcas e
  // tem de ser diferente da 1ª.
  @IsOptional()
  @IsString()
  @MaxLength(60)
  marcaAlternativa?: string;
}

export class CreateCompraListaDto {
  @IsString()
  @MinLength(2)
  nome!: string;

  @IsOptional()
  @IsUUID('loose')
  fornecedorId?: string;

  // Só usado por quem é REDE (sem unidade no JWT); o usuário de loja tem a dele
  // imposta pelo servidor.
  @IsOptional()
  @IsUUID('loose')
  unidadeId?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dataRecebimento deve ser YYYY-MM-DD' })
  dataRecebimento?: string;

  // Data de PAGAMENTO. Pode ficar para a conferência; sem nenhuma das duas, cai no
  // prazo do fornecedor.
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'vencimento deve ser YYYY-MM-DD' })
  vencimento?: string;

  @IsOptional()
  @IsUUID('loose')
  delegadoId?: string;

  @IsOptional()
  @IsBoolean()
  enviarKds?: boolean;

  @IsOptional()
  @IsBoolean()
  enviarDashboard?: boolean;

  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => CompraItemDto)
  itens!: CompraItemDto[];
}
