import { IsDateString, IsIn, IsOptional, IsUUID } from 'class-validator';

export class CreateAlocacaoDto {
  @IsDateString()
  data!: string;

  @IsUUID('loose')
  turnoId!: string;

  @IsUUID('loose')
  etiquetaId!: string;

  @IsOptional()
  @IsUUID('loose')
  colaboradorId?: string;

  @IsOptional()
  @IsIn(['titular', 'diarista', 'cobertura', 'avulso'])
  tipo?: string;
}
