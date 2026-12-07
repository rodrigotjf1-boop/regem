import { IsDateString, IsIn, IsOptional, IsString, IsUUID, Matches } from 'class-validator';

export class CreateVistoriaDto {
  @IsIn(['abertura', 'fechamento', 'padrao'])
  tipo!: string;

  @IsOptional()
  @IsUUID('loose')
  setorId?: string;

  @IsOptional()
  @IsUUID('loose')
  unidadeId?: string;

  @IsOptional()
  @IsString()
  observacao?: string;

  @IsOptional()
  @IsString()
  fotoRef?: string;

  @IsOptional()
  @IsDateString()
  data?: string;

  // A intenção (uma por gaveta "Registrar vistoria" — EST-R1-57, auditoria do Estoque, 2º PDF da rodada 1): o reenvio depois de a
  // resposta se perder devolve a mesma vistoria. Fora do formato → 400 (V158); sem ela, cada envio é uma vistoria nova.
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_:-]{8,100}$/, { message: 'Chave da intenção inválida. Feche a gaveta e registre de novo.' })
  chave?: string;
}
