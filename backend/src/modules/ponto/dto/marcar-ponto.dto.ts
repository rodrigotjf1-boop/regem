import { IsBoolean, IsIn, IsOptional, IsString, IsUUID } from 'class-validator';

export class MarcarPontoDto {
  @IsIn(['entrada', 'saida', 'intervalo_inicio', 'intervalo_fim'])
  tipo!: string;

  // Foto opcional (terminal). Só é gravada com consentimento LGPD explícito.
  @IsOptional()
  @IsString()
  fotoRef?: string;

  @IsOptional()
  @IsBoolean()
  consentimentoLgpd?: boolean;

  @IsOptional()
  @IsIn(['web', 'terminal', 'app'])
  origem?: string;

  // Para terminal/gestor marcar por outro colaborador; ausente = o próprio.
  @IsOptional()
  @IsUUID('loose')
  colaboradorId?: string;

  @IsOptional()
  @IsUUID('loose')
  unidadeId?: string;

  @IsOptional()
  @IsString()
  obs?: string;
}
