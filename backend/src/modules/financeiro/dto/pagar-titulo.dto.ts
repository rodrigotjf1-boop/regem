import { IsIn, IsNumber, IsOptional, IsPositive, IsString } from 'class-validator';

export class PagarTituloDto {
  @IsOptional()
  @IsString()
  data?: string; // data do pagamento (default hoje)

  @IsOptional()
  @IsIn(['dinheiro', 'pix', 'cartao', 'transferencia'])
  forma?: string;

  // Menor que o saldo = baixa parcial (a conta segue aberta); igual ou maior = quita. Sem valor = o saldo inteiro.
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'O valor da baixa precisa ser um número com até 2 casas.' })
  @IsPositive({ message: 'O valor da baixa precisa ser maior que zero.' })
  valor?: number; // default = o saldo do título
}
