import { IsEmail, IsOptional, IsString, Matches, MinLength } from 'class-validator';
import { IsCnpj, IsTelefoneBr } from '../../../common/validadores-br';

export class CreateFornecedorDto {
  /**
   * A intenção (uma por rascunho do "Criar" fornecedor na ficha do produto — EST-R2-21 da auditoria do Estoque,
   * 29/11/2026): o 2º clique ou o reenvio com a mesma chave devolve o fornecedor já criado em vez de criar outro.
   * Fornecedores homônimos de verdade seguem possíveis (chaves diferentes).
   */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_:-]{8,100}$/, { message: 'Chave da operação inválida.' })
  chave?: string;

  @IsString()
  @MinLength(2)
  nome!: string;

  @IsOptional()
  @IsString()
  @IsCnpj()
  cnpj?: string;

  @IsOptional()
  @IsString()
  contato?: string;

  @IsOptional()
  @IsString()
  @IsTelefoneBr()
  telefone?: string;

  @IsOptional()
  @IsEmail({}, { message: 'E-mail inválido.' })
  email?: string;

  @IsOptional()
  @IsString()
  obs?: string;
}
