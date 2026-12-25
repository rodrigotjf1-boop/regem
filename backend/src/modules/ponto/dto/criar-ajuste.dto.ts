import {
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  MinLength,
} from 'class-validator';

export class CriarAjusteDto {
  @IsUUID('loose')
  colaboradorId!: string;

  @IsDateString()
  data!: string; // dia a que o ajuste se refere

  @IsIn(['desconsideracao', 'abono', 'atestado', 'justificativa'])
  tipo!: string;

  // Para desconsideracao: a marcação a ignorar no espelho.
  @IsOptional()
  @IsUUID('loose')
  marcacaoId?: string;

  // Crédito em minutos (abono/atestado). Ausente = abona a jornada esperada do dia.
  @IsOptional()
  @IsInt()
  @Min(0)
  minutos?: number;

  @IsString()
  @MinLength(3)
  justificativa!: string;

  // A foto do atestado saiu daqui (LD-9): mandada, a rota recusa com o motivo (`recusarFotoDoAtestado`). O afastamento de vários
  // dias se anota em `POST ponto/afastamentos`, sem papel e sem motivo.
}
