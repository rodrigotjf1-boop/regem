import { IsOptional, IsString, IsUUID, MinLength } from 'class-validator';

export class CreateChecklistDto {
  @IsUUID('loose')
  unidadeId!: string;

  @IsOptional()
  @IsUUID('loose')
  setorId?: string;

  @IsString()
  @MinLength(2)
  nome!: string;
}
