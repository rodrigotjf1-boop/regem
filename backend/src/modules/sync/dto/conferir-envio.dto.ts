import { ArrayMaxSize, IsArray, IsOptional, IsString, IsUUID, Matches } from 'class-validator';

// A conferência final da descarga (EDGE-R3-01): o servidor da loja manda os ids (e a versão, quando a tabela tem a coluna do
// cursor) de uma página de UMA tabela que sobe; a nuvem devolve os que ela não tem ou tem mais velhos. O teto acompanha o da
// página do servidor da loja (`CONFERENCIA_POR_PAGINA` no sync-daemon). As versões são conferidas no serviço (texto de data
// ou nulo): o `whitelist` não olha dentro da lista.
export const CONFERENCIA_MAX_IDS = 2000;

export class ConferirEnvioDto {
  @IsString()
  @Matches(/^[a-z_][a-z0-9_]*$/)
  tabela!: string;

  @IsOptional()
  @IsString()
  @Matches(/^[a-z_][a-z0-9_]*$/)
  coluna?: string | null;

  @IsArray()
  @ArrayMaxSize(CONFERENCIA_MAX_IDS)
  @IsUUID('loose', { each: true })
  ids!: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(CONFERENCIA_MAX_IDS)
  versoes?: (string | null)[];
}
