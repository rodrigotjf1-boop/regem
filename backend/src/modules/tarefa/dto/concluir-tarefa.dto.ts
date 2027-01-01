import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

/** A impressão de uma foto (mig 654): o arquivo, como o envio devolveu, e a imagem, como a tela calculou. */
export class MarcaDaFotoDto {
  @IsString()
  @MaxLength(500)
  foto!: string;

  @IsOptional()
  @Matches(/^[0-9a-f]{64}$/)
  arquivo?: string;

  @IsOptional()
  @Matches(/^[0-9a-f]{64}$/)
  imagem?: string;
}

export class ConcluirTarefaDto {
  @IsIn(['em_execucao', 'feita', 'parcial', 'nao_feita', 'impossibilitada'])
  estado!: string;

  @IsOptional()
  @IsString()
  motivo?: string;

  @IsOptional()
  @IsString()
  fotoRef?: string;

  // Fotos de comprovação (até 3). Retenção de 30 dias (expurgo LGPD).
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsString({ each: true })
  fotos?: string[];

  @IsOptional()
  @IsBoolean()
  conclusaoEmMassa?: boolean;

  // Só da tarefa que tem foto certa: com elas, a mesma foto em dois dias responde 409 `FOTO_REPETIDA`.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @ValidateNested({ each: true })
  @Type(() => MarcaDaFotoDto)
  marcas?: MarcaDaFotoDto[];

  // "É esta mesmo": fecha com a foto repetida, que fica marcada. A fila sem internet manda sempre assim, para nunca ficar presa.
  @IsOptional()
  @IsBoolean()
  mesmaFoto?: boolean;
}
