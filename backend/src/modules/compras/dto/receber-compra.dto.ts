import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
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

// Conferência de UMA linha da compra: o que de fato chegou.
export class ConferenciaItemDto {
  @IsUUID('loose')
  compraItemId!: string;

  // 0 é válido — é o "não veio": é o que a tela manda para o item que ficou SEM o marcador de
  // recebido (aí validade e lote não são pedidos). O que não pode é entrar no estoque a
  // quantidade PEDIDA quando chegou outra coisa.
  @IsNumber()
  @Min(0)
  qtdRecebida!: number;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'validade deve ser YYYY-MM-DD' })
  validade?: string;

  // Escolha EXPLÍCITA de "este insumo não tem validade" (descartável, material de
  // limpeza). Não é o mesmo que deixar em branco: em branco é o estado de hoje, em
  // que ninguém preenche e o controle de validade morre calado.
  @IsOptional()
  @IsBoolean()
  validadeIndefinida?: boolean;

  // "Não sei" (P1 de "Pedidos e recebimento", mig 504): só no produto com validade obrigatória. O item entra no estoque e a
  // validade fica PENDENTE — Estoque › Pedidos › Validade pendente, até alguém informar.
  @IsOptional()
  @IsBoolean()
  validadePendente?: boolean;

  // "De onde veio" (P2 de "Pedidos e recebimento", mig 505): o fornecedor ou o mercado desta linha, do cadastro. Ausente = o
  // fornecedor do pedido. Cada fornecedor recebe a sua conta a pagar.
  @IsOptional()
  @IsUUID('loose')
  fornecedorId?: string;

  // Código do lote do fabricante — é o que permite separar mercadoria numa troca
  // ou num recall sem abrir embalagem.
  @IsOptional()
  @IsString()
  loteCodigo?: string;

  // A marca que de fato veio (mig 312): a pedida, a 2ª opção ou outra do cadastro do produto.
  // Em branco, vale a pedida. O estoque continua um só — a marca fica no registro da compra.
  @IsOptional()
  @IsString()
  @MaxLength(60)
  marcaRecebida?: string;

  // O valor unitário que veio na NOTA (mig 313). Informado, vira o custo da linha — é o que entra
  // no custo médio e na conta a pagar; em branco, vale o valor do pedido. Qualquer conferente
  // pode informar (decisão do dono): quem não vê valores em R$ digita o que está na nota.
  @IsOptional()
  @IsNumber()
  @Min(0)
  custoUnitario?: number;

  // Opcional: o servidor deduz de qtdRecebida × quantidade pedida. Vem do cliente
  // só para o caso que a conta não enxerga (chegou tudo, mas danificado, com a validade curta demais, ou veio outro item).
  @IsOptional()
  @IsIn(DIVERGENCIAS)
  divergencia?: string;

  // A foto do que veio diferente (mig 635): opcional, a mesma da nota avulsa.
  @IsOptional()
  @IsString()
  @MaxLength(500)
  fotoRef?: string;

  // Só no produto marcado como destilado (mig 635): a chave da nota, as fotos, o lote e as duas pessoas. Sem ela, ele não entra.
  @IsOptional()
  @ValidateNested()
  @Type(() => ProvaDoDestiladoDto)
  destilado?: ProvaDoDestiladoDto;
}

export class ReceberCompraDto {
  // Número ou identificação da nota que veio com a entrega.
  @IsOptional()
  @IsString()
  @MaxLength(60)
  notaRef?: string;

  // Data de pagamento acertada na hora de receber — vence a que veio da criação.
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'vencimento deve ser YYYY-MM-DD' })
  vencimento?: string;

  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => ConferenciaItemDto)
  itens!: ConferenciaItemDto[];
}

// "Informar a validade" (mig 504): a linha recebida com "não sei" ganha a data ou "sem validade" — um dos dois.
export class InformarValidadeDto {
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'validade deve ser YYYY-MM-DD' })
  validade?: string;

  @IsOptional()
  @IsBoolean()
  validadeIndefinida?: boolean;
}
