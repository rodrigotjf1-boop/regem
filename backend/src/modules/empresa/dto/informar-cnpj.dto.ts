import { IsString, MaxLength } from 'class-validator';

/**
 * O CNPJ que o presidente informa quando a empresa está sem (GR-8 do DMS Graph). Sem ou com a máscara, numérico ou com
 * letras (o CNPJ alfanumérico); o serviço tira a pontuação, põe as letras em maiúscula e confere os dígitos (`common/cnpj.ts`).
 * Declarado aqui: o `ValidationPipe` da API (`whitelist: true`) descarta o que não está no DTO (V100).
 */
export class InformarCnpjDto {
  @IsString()
  @MaxLength(20)
  cnpj!: string;
}
