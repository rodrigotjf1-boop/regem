import {
  IsDateString,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MinLength,
} from 'class-validator';

export class CreateDesperdicioDto {
  /**
   * A intenção (uma por gaveta "Registrar desperdício" aberta — EST-R2-10 da auditoria do Estoque, 29/11/2026): a perda
   * nasce com o id dela, e o reenvio depois de a resposta se perder devolve a primeira em vez de baixar outro lote.
   */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_:-]{8,100}$/, { message: 'Chave da operação inválida.' })
  chave?: string;

  // Ponto de registro: o equipamento `ponto_baixa` (leitor óptico) de onde veio a leitura.
  @IsOptional()
  @IsUUID('loose')
  equipamentoId?: string;

  @IsString()
  @MinLength(2)
  descricao!: string;

  @IsOptional()
  @IsUUID('loose')
  itemId?: string;

  /** Lote de onde a perda saiu, quando se sabe (a etiqueta do lote — EST-F-02). Sai dele primeiro; o resto em FEFO. */
  @IsOptional()
  @IsUUID('loose')
  loteId?: string;

  @IsOptional()
  @IsNumber()
  quantidade?: number;

  @IsOptional()
  @IsString()
  unidadeMedida?: string;

  @IsOptional()
  @IsString()
  motivo?: string;

  @IsOptional()
  @IsUUID('loose')
  setorId?: string;

  @IsOptional()
  @IsUUID('loose')
  unidadeId?: string;

  @IsOptional()
  @IsUUID('loose')
  colaboradorId?: string;

  @IsOptional()
  @IsString()
  fotoRef?: string;

  @IsOptional()
  @IsDateString()
  data?: string;
}
