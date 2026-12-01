import { IsOptional, IsString, IsUUID } from 'class-validator';

export class AplicarTemplateDto {
  @IsUUID('loose')
  unidadeId!: string;

  @IsOptional()
  @IsString()
  ramo?: string;
}
