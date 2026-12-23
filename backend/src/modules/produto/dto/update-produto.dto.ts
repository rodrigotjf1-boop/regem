import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsISO8601, IsOptional, IsUUID } from 'class-validator';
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

  /**
   * O "Também aparece em" que a tela LEU (mig 610). Vale com `categoriasExtras`: se outra pessoa mudou a lista depois da
   * leitura, a edição volta 409 com a lista de agora em vez de gravar por cima (V171). Ausente: grava a lista mandada.
   */
  @ApiPropertyOptional({ description: '"Também aparece em" lido pela tela (conferência ao trocar a lista)', type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('loose', { each: true })
  categoriasExtrasAntes?: string[];

  // Sem `ativo` de propósito (mig 610): inativar é só pelo "Juntar a cópia ao original" (que confere onde o produto é usado) e
  // reativar é a ação própria e auditada `POST /produtos/:id/reativar`. O `ativo` que chegar aqui é descartado pelo
  // `whitelist` da porta (o PATCH não inativa um produto calado).
}
