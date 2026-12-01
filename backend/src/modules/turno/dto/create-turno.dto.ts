import { IsOptional, IsString, IsUUID, Matches, MinLength } from 'class-validator';

export class CreateTurnoDto {
  @IsUUID('loose')
  unidadeId!: string;

  @IsOptional()
  @IsUUID('loose')
  setorId?: string;

  @IsString()
  @MinLength(2)
  nome!: string;

  @Matches(/^\d{2}:\d{2}(:\d{2})?$/, { message: 'horaInicio deve ser HH:MM' })
  horaInicio!: string;

  @Matches(/^\d{2}:\d{2}(:\d{2})?$/, { message: 'horaFim deve ser HH:MM' })
  horaFim!: string;

  @IsOptional()
  @Matches(/^\d{2}:\d{2}(:\d{2})?$/, { message: 'pausaInicio deve ser HH:MM' })
  pausaInicio?: string;

  @IsOptional()
  @Matches(/^\d{2}:\d{2}(:\d{2})?$/, { message: 'pausaFim deve ser HH:MM' })
  pausaFim?: string;
}
