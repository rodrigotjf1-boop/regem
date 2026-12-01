import { IsDateString, IsIn, IsOptional, IsString, IsUUID } from 'class-validator';

export class CreateOcorrenciaDto {
  @IsUUID('loose')
  colaboradorId!: string;

  @IsUUID('loose')
  tipoId!: string;

  @IsOptional()
  @IsIn(['leve', 'grave'])
  gravidade?: string;

  @IsOptional()
  @IsString()
  descricao?: string;

  @IsOptional()
  @IsUUID('loose')
  setorId?: string;

  @IsOptional()
  @IsDateString()
  data?: string;
}
