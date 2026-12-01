import {
  IsIn,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Matches,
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
  @IsUUID('loose')
  fornecedorId?: string;

  @IsOptional()
  @IsUUID('loose')
  unidadeId?: string;

  @IsOptional()
  @IsString()
  fotoRef?: string;

  // A chave da intenção (FIN-R3-06): uma por formulário aberto — o reenvio depois de a resposta se perder devolve a conta já
  // criada, não cria outra. Decorada (V100): sem o decorador, o `whitelist` da API a descartava calado.
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_:-]{8,100}$/, { message: 'Chave da operação inválida.' })
  chave?: string;
}
