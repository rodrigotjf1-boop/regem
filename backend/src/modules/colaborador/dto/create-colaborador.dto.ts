import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { TIPOS_DE_ESCALA } from '../../../common/regras-escala';
import { VINCULOS_DO_CADASTRO } from '../vinculo';

export class CreateColaboradorDto {
  @IsString()
  @MinLength(2)
  nome!: string;

  // E-mail de CONTATO (opcional). Desde a mig 141 quem entra é o `usuario`
  // (apelido) — o e-mail deixou de ser o identificador de login. Ao editar um
  // colaborador cadastrado sem e-mail, o form manda a string vazia `''`; como
  // `@IsOptional()` só pula null/undefined, um `@IsEmail()` cru rejeitava o `''`
  // ("email must be an email") e travava a edição. Validamos o formato só quando
  // há e-mail de fato; `''` passa e o service normaliza para null (limpa).
  @ValidateIf((o) => o.email !== undefined && o.email !== null && o.email !== '')
  @IsEmail()
  email?: string;

  // Senha de login (email+senha). Só para gestão (presidente/gerente/supervisão);
  // execução acessa por PIN no terminal de ponto. Validação de quem pode criar
  // qual nível fica no servidor.
  @IsOptional()
  @IsString()
  @MinLength(6, { message: 'Senha deve ter ao menos 6 caracteres' })
  senha?: string;

  // Celular de contato (WhatsApp). Usado no aviso de chegada do entregador.
  @IsOptional()
  @IsString()
  telefone?: string;

  @IsOptional()
  @IsString()
  fotoRef?: string;

  // Função principal (compat). Se vazia, assume a 1ª de funcaoIds.
  @IsOptional()
  @IsUUID('loose')
  funcaoId?: string;

  // Perfil de acesso (RBAC). Se vazio, resolve pelo nível da função principal.
  @IsOptional()
  @IsUUID('loose')
  perfilAcessoId?: string;

  // Funções que o colaborador cobre (N:N). Uma ou mais.
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID('loose', { each: true })
  funcaoIds?: string[];

  // `intermitente` (mig 582, frente 2 da contratação). `diarista` continua aceito aqui só para quem já é salvar o cadastro: o
  // serviço recusa criar ou passar a diarista (`colaborador/vinculo.ts`). `mei` = o entregador prestador (mig 596).
  @IsOptional()
  @IsIn(VINCULOS_DO_CADASTRO)
  vinculo?: string;

  // A loja confirma que quem era empregado não trabalhou com carteira assinada nela nos últimos 18 meses (o 409
  // `MEI_FOI_EMPREGADO`). Só `true` de verdade vale (V15), e a confirmação fica na auditoria.
  @IsOptional()
  @IsBoolean()
  confirmaMei?: boolean;

  // Os mesmos tipos da escala. 6x1 e 5x1 ficam aceitos para o cadastro antigo salvar — a escala não os
  // gera a partir de 16/12/2026 (regras-escala, tipoValeNaData).
  @IsOptional()
  @IsIn(TIPOS_DE_ESCALA)
  jornadaTipo?: string;

  @IsOptional()
  @Matches(/^\d{4,6}$/, { message: 'PIN deve ter de 4 a 6 dígitos' })
  pin?: string;

  // Loja do colaborador. Omitido = a loja em que o gestor está (ou a matriz).
  @IsOptional()
  @IsUUID('loose')
  unidadeId?: string;

  // Apelido de login (mig 141) — para quem não tem e-mail. Único na empresa.
  // Como o e-mail: o formulário manda `''` de quem não tem usuário (a pessoa que veio do "Contratar"), e o `@IsOptional()` só
  // pula null e undefined — a edição de qualquer outro campo parava aqui (ERR-1835). `''` passa e o serviço trata como sem usuário.
  @ValidateIf((o) => o.usuario !== undefined && o.usuario !== null && o.usuario !== '')
  @IsString()
  @Matches(/^[A-Za-z0-9._-]{3,32}$/, {
    message: 'Usuário: 3 a 32 caracteres, sem espaço nem acento (letras, números, . _ -)',
  })
  usuario?: string;
}
