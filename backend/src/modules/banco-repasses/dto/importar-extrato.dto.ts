import { IsOptional, IsUUID, Matches } from 'class-validator';

// O VÍNCULO DA PRÉVIA na gravação do extrato (FIN-R9-01, rodada 9 do Financeiro): a loja que a prévia conferiu e o resumo dela (a
// loja, a conta e o arquivo). A gravação usa ESSA loja — nunca a do seletor de outra aba — e confere o resumo: mudou (a conta, o
// arquivo, a loja), 409 pedindo nova conferência. Os dois são opcionais (o cliente antigo segue com a loja do cabeçalho). Campos do
// formulário multipart: o `whitelist` da API descarta o que não estiver aqui (V100).
export class ImportarExtratoDto {
  @IsOptional()
  @IsUUID('loose', { message: 'A loja da conferência não veio certa. Confira o arquivo de novo.' })
  loja?: string;

  @IsOptional()
  @Matches(/^[0-9a-f]{64}$/, { message: 'A conferência não veio certa. Confira o arquivo de novo.' })
  vinculo?: string;
}
