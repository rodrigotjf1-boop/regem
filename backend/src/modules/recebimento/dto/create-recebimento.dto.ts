import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { DIVERGENCIAS } from '../../../common/divergencia';
import { ProvaDoDestiladoDto } from '../../../common/dto/prova-do-destilado.dto';

export class RecebimentoItemDto {
  @IsUUID('loose')
  itemId!: string;

  // Nada negativo (EST-R1-41, auditoria do Estoque, prompt único): a nota com −10 un fechava sem movimento e o custo −R$ 30
  // deixava o custo médio em −R$ 10. Zero continua valendo (o "não veio" e a BONIFICAÇÃO, R$ 0 escrito na nota). O serviço
  // confere de novo (`conferirNumerosDaNota`) — também no rascunho já gravado, na confirmação.
  @IsOptional()
  @IsNumber()
  @Min(0, { message: 'A quantidade esperada não pode ser negativa.' })
  qtdEsperada?: number;

  @IsOptional()
  @IsNumber()
  @Min(0, { message: 'A quantidade recebida não pode ser negativa.' })
  qtdRecebida?: number;

  @IsOptional()
  @IsNumber()
  @Min(0, { message: 'O custo unitário não pode ser negativo (R$ 0 vale para bonificação).' })
  custoUnitario?: number;

  @IsOptional()
  @IsIn(DIVERGENCIAS)
  divergencia?: string;

  @IsOptional()
  @IsDateString()
  validade?: string;

  // A escolha da validade no produto de "Validade obrigatória no recebimento" (EST-R3-01, mig 530): "sem validade" ou "não sei"
  // (a validade fica pendente no lote) — a mesma regra do pedido de compra.
  @IsOptional()
  @IsBoolean()
  validadeIndefinida?: boolean;

  @IsOptional()
  @IsBoolean()
  validadePendente?: boolean;

  // A unidade que a pessoa VIU na gaveta (EST-R1-72): trocada no cadastro depois de a gaveta abrir, 409 `UNIDADE_MUDOU` (a quantidade e
  // o custo digitados são dela). Ausente (o Mister), nada a conferir.
  @IsOptional()
  @IsString()
  @MaxLength(30)
  unidade?: string;

  @IsOptional()
  @IsString()
  fotoRef?: string;

  @IsOptional()
  @IsString()
  obs?: string;
}

export class CreateRecebimentoDto {
  @IsOptional()
  @IsUUID('loose')
  fornecedorId?: string;

  @IsOptional()
  @IsUUID('loose')
  unidadeId?: string;

  @IsOptional()
  @IsDateString()
  data?: string;

  @IsOptional()
  @IsDateString()
  vencimento?: string;

  @IsOptional()
  @IsString()
  notaRef?: string;

  @IsOptional()
  @IsString()
  notaFotoRef?: string;

  @IsOptional()
  @IsString()
  obs?: string;

  /**
   * A intenção (uma por gaveta "Nota avulsa" aberta — EST-R1-87, auditoria do Estoque R1 de 06/12/2026): a nota nasce com o id dela,
   * e o reenvio depois de a resposta se perder devolve a nota já criada em vez de criar o segundo rascunho (V149).
   */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_:-]{8,100}$/, { message: 'Chave da operação inválida.' })
  chave?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RecebimentoItemDto)
  itens!: RecebimentoItemDto[];
}

/** A prova de uma linha da nota: a linha é a do rascunho (`recebimento_item`). */
export class DestiladoDaNotaDto extends ProvaDoDestiladoDto {
  @IsUUID('loose')
  linhaId!: string;

  /** A loja não aceitou esta bebida: ela volta ao vendedor, não entra no estoque, e as outras linhas não esperam por ela. */
  @IsOptional()
  @IsBoolean({ message: 'devolver: sim ou não.' })
  devolver?: boolean;
}

/**
 * "Confirmar" da nota avulsa (POST /recebimentos/:id/confirmar). O corpo só existe quando a nota traz destilado (mig 635): cada linha dele leva a
 * chave da nota, as fotos, o lote e as duas pessoas, ou `devolver`. Sem destilado, a rota continua aceitando o pedido sem corpo.
 */
export class ConfirmarRecebimentoDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => DestiladoDaNotaDto)
  destilados?: DestiladoDaNotaDto[];
}
