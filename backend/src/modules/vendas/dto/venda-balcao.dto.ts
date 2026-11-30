import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  ValidateNested,
} from 'class-validator';

export class VendaItemDto {
  @IsUUID()
  produtoId!: string;

  @IsOptional()
  @IsUUID()
  variacaoId?: string;

  @IsNumber()
  quantidade!: number;

  // Ids das opções de complemento escolhidas (opcionais/adicionais).
  @IsOptional()
  @IsArray()
  @IsUUID('all', { each: true })
  complementos?: string[];

  // Observação livre do item ("sem sal", "bem passado").
  @IsOptional()
  @IsString()
  observacao?: string;
}

export class PagamentoDto {
  @IsString()
  forma!: string; // rótulo/tipo da forma (livre — vem do cadastro)
  @IsNumber()
  valor!: number;
  @IsOptional()
  @IsUUID()
  formaPagamentoId?: string;
  // A aprovação da maquininha DESTA parte (FIN-R5-01): a parte grava o valor aprovado e o servidor confere um contra o outro.
  @IsOptional()
  @IsUUID()
  tefPagamentoId?: string;
}

export class VendaBalcaoDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => VendaItemDto)
  itens!: VendaItemDto[];

  @IsOptional()
  @IsIn(['dinheiro', 'pix', 'cartao', 'transferencia'])
  forma?: string;

  // Multi-pagamento / dividir conta: várias formas somando o total.
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PagamentoDto)
  pagamentos?: PagamentoDto[];

  @IsOptional()
  @IsNumber()
  taxaServicoPct?: number;

  @IsOptional()
  @IsString()
  mesa?: string;

  // 'local' (comer aqui) | 'viagem' — vai para a cozinha: cartão e alto da via impressa (mig 310).
  @IsOptional()
  @IsIn(['local', 'viagem'])
  consumo?: string;

  @IsOptional()
  @IsUUID()
  unidadeId?: string;

  // Chave idempotente do cliente (offline-first): reenvio da mesma venda não duplica.
  @IsOptional()
  @IsString()
  idempotencyKey?: string;

  // As aprovações da maquininha desta venda (FIN-R4-01): ligadas DENTRO da transação da venda. A que já está ligada a outra
  // venda recusa esta (409) — o pedido guardado durante a espera não vira uma segunda venda com o mesmo cartão.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsUUID('all', { each: true })
  tefPagamentoIds?: string[];

  // O total (em centavos) que a tela mostrou quando o recebimento começou (FIN-R5-01, rodada 6): separa o arredondamento da tela
  // de uma mudança de PREÇO durante a cobrança da maquininha.
  @IsOptional()
  @IsInt()
  totalCentavosDaTela?: number;

  // Encomenda de atacado (mig 185): data combinada de entrega/retirada (YYYY-MM-DD).
  // Presente = itens de atacado que passam do estoque disponível têm o excedente
  // agendado como ordem de produção nesta data; ausente = venda normal.
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Data de entrega inválida (use AAAA-MM-DD).' })
  encomendaDataEntrega?: string;
}
