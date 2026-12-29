import { ArrayMaxSize, IsArray, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

/**
 * O que a entrada de um destilado traz (`common/destilado.ts`): a mesma no recebimento do pedido e na nota avulsa. Nada aqui é obrigatório para o
 * formato: quem diz o que falta, com o nome do produto, é a conferência, e a tela mostra uma coisa de cada vez.
 */
export class ProvaDoDestiladoDto {
  /** Os 44 números, com ou sem espaço, e as letras do CNPJ de quem vendeu, quando ele as tem. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  chave?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  fotoLacre?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  fotoRotulo?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  lote?: string;

  /** Quem abriu a caixa: duas pessoas da equipe. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2)
  @IsUUID('loose', { each: true })
  pessoas?: string[];
}
