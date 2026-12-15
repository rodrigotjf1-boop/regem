import { IsDateString, IsIn, IsOptional, IsUUID, Matches } from 'class-validator';

export class CreateAlocacaoDto {
  // Só o dia (AAAA-MM-DD), de 2000 a 2099: as regras da escala andam pelo calendário, sem hora nem fuso; o
  // `strict` recusa o dia que não existe (30/02) antes de qualquer gravação.
  @IsDateString({ strict: true }, { message: 'data deve ser um dia que existe' })
  @Matches(/^20\d{2}-\d{2}-\d{2}$/, { message: 'data deve ser um dia de 2000 a 2099, no formato AAAA-MM-DD' })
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
