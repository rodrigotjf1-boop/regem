import {
  IsIn,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  MinLength,
} from 'class-validator';

export class CreateTituloDto {
  @IsOptional()
  @IsIn(['pagar', 'receber'])
  tipo?: string;

  @IsString()
  @MinLength(2)
  descricao!: string;

  @IsOptional()
  @IsString()
  categoria?: string;

  // FIN-R1-03 (28/11/2026): a tela mandava R$ 0,00 quando a pessoa digitava "1.200,50"; o servidor recusa o valor que não
  // é positivo, em vez de gravar uma conta de zero.
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'O valor precisa ser um número com até 2 casas.' })
  @IsPositive({ message: 'O valor da conta precisa ser maior que zero.' })
  valor!: number;

  @IsOptional()
  @IsString()
  vencimento?: string; // YYYY-MM-DD

  @IsOptional()
  @IsIn(['nenhuma', 'semanal', 'quinzenal', 'mensal'])
  recorrencia?: string;

  @IsOptional()
  @IsUUID()
  fornecedorId?: string;

  @IsOptional()
  @IsUUID()
  unidadeId?: string;

  @IsOptional()
  @IsString()
  fotoRef?: string;
}
