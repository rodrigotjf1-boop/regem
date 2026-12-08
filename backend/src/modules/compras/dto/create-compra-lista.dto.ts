import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class CompraItemDto {
  @IsUUID('loose')
  itemId!: string;

  // Nada negativo (EST-R1-41, auditoria do Estoque, prompt único): o custo do pedido vira o custo da linha quando a nota vem em
  // branco — −R$ 30 deixava o custo médio negativo. R$ 0 vale (bonificação).
  @IsNumber()
  @Min(0, { message: 'A quantidade do pedido não pode ser negativa.' })
  quantidade!: number;

  @IsOptional()
  @IsNumber()
  @Min(0, { message: 'O custo unitário não pode ser negativo (R$ 0 vale para bonificação).' })
  custoUnitario?: number;

  // Marca do item (mig 311). Obrigatória quando o produto tem duas ou mais marcas cadastradas.
  @IsOptional()
  @IsString()
  @MaxLength(60)
  marca?: string;

  // 2ª opção de marca, caso a 1ª falte (mig 312). Só vale em produto com duas ou mais marcas e
  // tem de ser diferente da 1ª.
  @IsOptional()
  @IsString()
  @MaxLength(60)
  marcaAlternativa?: string;

  // A unidade que a pessoa VIU na gaveta (EST-R1-72): trocada no cadastro depois de a gaveta abrir, 409 `UNIDADE_MUDOU` (a quantidade e
  // o custo digitados são dela). Ausente, nada a conferir. Não é gravada nem entra na comparação da chave (é a do cadastro).
  @IsOptional()
  @IsString()
  @MaxLength(30)
  unidade?: string;
}

export class CreateCompraListaDto {
  /**
   * A intenção (uma por gaveta "Novo pedido de compra" aberta — EST-R1-44, auditoria do Estoque, prompt único): o pedido nasce com
   * o id dela, e o reenvio depois de a resposta se perder devolve o pedido já criado em vez de criar o segundo (V149).
   */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_:-]{8,100}$/, { message: 'Chave da operação inválida.' })
  chave?: string;

  @IsString()
  @MinLength(2)
  nome!: string;

  @IsOptional()
  @IsUUID('loose')
  fornecedorId?: string;

  // Só usado por quem é REDE (sem unidade no JWT); o usuário de loja tem a dele
  // imposta pelo servidor.
  @IsOptional()
  @IsUUID('loose')
  unidadeId?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dataRecebimento deve ser YYYY-MM-DD' })
  dataRecebimento?: string;

  // Data de PAGAMENTO. Pode ficar para a conferência; sem nenhuma das duas, cai no
  // prazo do fornecedor.
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'vencimento deve ser YYYY-MM-DD' })
  vencimento?: string;

  @IsOptional()
  @IsUUID('loose')
  delegadoId?: string;

  @IsOptional()
  @IsBoolean()
  enviarKds?: boolean;

  @IsOptional()
  @IsBoolean()
  enviarDashboard?: boolean;

  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => CompraItemDto)
  itens!: CompraItemDto[];
}
