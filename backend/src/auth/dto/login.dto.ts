import { IsOptional, IsString, IsUUID, MinLength } from 'class-validator';

// Login por E-MAIL (gestão, como sempre foi) ou por USUÁRIO/apelido (mig 141),
// que é o caminho de quem não tem e-mail — atendente, estoquista, garçom.
// `identificador` é o campo novo; `email` continua aceito para não quebrar
// clientes já publicados.
export class LoginDto {
  @IsOptional()
  @IsString()
  identificador?: string;

  @IsOptional()
  @IsString()
  email?: string;

  @IsString()
  @MinLength(1)
  senha!: string;

  // O primeiro acesso com a senha provisória (mig 593): a senha que a pessoa está criando, na mesma chamada que confere a
  // provisória. Sem ela, quem tem senha provisória recebe 403 `SENHA_PROVISORIA` e nenhuma sessão é aberta.
  @IsOptional()
  @IsString()
  novaSenha?: string;

  // Escopo do workspace: com ele o usuário é procurado só nesta empresa — é o
  // que permite um "joao" em cada loja sem colidir.
  @IsOptional()
  @IsUUID('loose')
  tenantId?: string;
}
