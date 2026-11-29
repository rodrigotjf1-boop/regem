import { IsIn, IsNumber, IsOptional, IsPositive, IsString, IsUUID, Matches } from 'class-validator';

/** A chave da intenção que a tela manda: um id curto (a tela usa uuid). FIN-R2-05 e 06. */
const CHAVE = /^[A-Za-z0-9_:-]{8,100}$/;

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

  // A intenção (uma por diálogo de pagar): o reenvio com a mesma chave devolve o resultado da primeira baixa (FIN-R2-05).
  @IsOptional()
  @IsString()
  @Matches(CHAVE, { message: 'Chave da operação inválida.' })
  chave?: string;
}

export class EstornarTituloDto {
  // A intenção (uma por clique em "Estornar"): o reenvio com a mesma chave devolve o resultado do primeiro (FIN-R2-06).
  @IsOptional()
  @IsString()
  @Matches(CHAVE, { message: 'Chave da operação inválida.' })
  chave?: string;

  // A baixa escolhida: se ela já foi estornada, nada se lança de novo.
  @IsOptional()
  @IsUUID('all', { message: 'Pagamento inválido.' })
  lancamentoId?: string;
}
