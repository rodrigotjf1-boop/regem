import {
  IsIn,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Matches,
  Validate,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { hojeISO, somarDias } from '../../../common/data';

/** A chave da intenção que a tela manda: um id curto (a tela usa uuid). FIN-R2-05 e 06. */
const CHAVE = /^[A-Za-z0-9_:-]{8,100}$/;

/**
 * A data da baixa não passa de hoje (FIN-R5-05 da auditoria de 30/11/2026): com data de daqui a um mês, a conta quitava na hora
 * e o dinheiro entrava no saldo de hoje. Aqui a régua é larga (o dia de hoje no fuso mais adiantado de uma loja: até amanhã em
 * São Paulo); o serviço confere o dia EXATO no fuso gravado da loja da conta.
 */
@ValidatorConstraint({ name: 'dataNaoFutura' })
export class DataNaoFutura implements ValidatorConstraintInterface {
  validate(v: unknown) {
    return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && v <= somarDias(hojeISO(), 1);
  }
  defaultMessage() {
    return 'A data do pagamento não pode ser depois de hoje.';
  }
}

export class PagarTituloDto {
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Data do pagamento inválida: use AAAA-MM-DD.' })
  @Validate(DataNaoFutura)
  data?: string; // data do pagamento (default hoje na loja), nunca depois de hoje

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
  @IsUUID('loose', { message: 'Pagamento inválido.' })
  lancamentoId?: string;
}
