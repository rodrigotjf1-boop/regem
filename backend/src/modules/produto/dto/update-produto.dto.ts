import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsISO8601, IsOptional } from 'class-validator';
import { CreateProdutoDto } from './create-produto.dto';

/**
 * A EDIÇÃO do produto (`PATCH /produtos/:id`) é PARCIAL: só o que veio muda (o serviço já pula o ausente). Antes o
 * PATCH validava com o DTO de CRIAÇÃO — nome e preço obrigatórios — e recusava (400) toda edição de um campo só: o
 * "Ocultar/Retomar" da lista do Cardápio (desde o #234, 28/07/2026) e a tela de Catálogo. O que vem continua conferido
 * (nome vazio, preço que não é número: recusados).
 */
export class UpdateProdutoDto extends PartialType(CreateProdutoDto) {
  /**
   * A versão (o `updatedAt`) do produto que a tela leu. Vale com o `combo`: se o produto mudou depois da leitura (outra
   * pessoa salvou o combo no meio), a edição é recusada com 409 em vez de gravar por cima (EST-R2-05). Ausente: como antes
   * (o servidor da loja e as integrações não mandam).
   */
  @ApiPropertyOptional({ description: 'updatedAt do produto lido pela tela (conferência da versão ao trocar o combo)' })
  @IsOptional()
  @IsISO8601()
  versao?: string;
}
