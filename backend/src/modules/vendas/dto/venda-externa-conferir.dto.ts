import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsInt, IsNumber, IsOptional, Min, ValidateNested } from 'class-validator';
import { VendaExternaPdvItemDto } from './venda-externa-pdv.dto';

/** A venda que o totem está PARA cobrar (`POST /vendas/externa-pdv/conferir`): nada é gravado. */
export class VendaExternaConferirDto {
  /** As mesmas linhas da venda: o produto e, em seguida, uma linha por adicional. */
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => VendaExternaPdvItemDto)
  itens!: VendaExternaPdvItemDto[];

  /** O que vai ser cobrado, em CENTAVOS (a venda leva os pagamentos em reais). */
  @IsInt()
  @Min(0)
  totalCentavos!: number;

  @IsOptional()
  @IsNumber()
  taxaServicoPct?: number;
}
