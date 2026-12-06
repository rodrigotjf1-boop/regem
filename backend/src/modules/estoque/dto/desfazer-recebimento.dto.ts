import { IsBoolean, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

/**
 * Desfazer o recebimento inteiro (MV-9): o pedido recebido (Estoque › Pedidos) ou a nota avulsa conferida (Estoque › Recebimento).
 * Lido por `lerCorpo` (V158: campo a mais é 400, nunca descartado calado).
 */
export class DesfazerRecebimentoDto {
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  motivo!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  senha?: string;

  /** A chave da intenção (V149): o reenvio igual devolve o que o 1º fez. */
  @IsOptional()
  @Matches(/^[A-Za-z0-9_:-]{8,100}$/)
  chave?: string;

  /** Só calcula o que muda (o saldo de cada item) e desfaz; não pede senha nem chave. */
  @IsOptional()
  @IsBoolean()
  previa?: boolean;
}
