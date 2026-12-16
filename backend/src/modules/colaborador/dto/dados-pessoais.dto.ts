import { ArgumentMetadata, BadRequestException, ValidationError, ValidationPipe } from '@nestjs/common';
import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { CAMPOS_DOS_DADOS_PESSOAIS, SEXOS } from '../dados-pessoais';

// O CORPO DO `PUT /colaboradores/:id/dados-pessoais` (mig 576). Só os três campos que a tela manda
// (`components/cadastros/dados-pessoais.tsx`): cada um ausente MANTÉM o gravado e `null` APAGA (V16, V122). O formato se
// confere aqui (V100) e de novo no serviço, com o motivo de cada recusa (o dígito do CPF, o nascimento no futuro — V158).
export class DadosPessoaisDto {
  // Com ou sem a pontuação (000.000.000-00); o serviço grava só os 11 dígitos.
  @IsOptional()
  @IsString({ message: 'O CPF vai como texto (com ou sem a pontuação), ou null para apagar.' })
  @MaxLength(20, { message: 'O CPF tem 11 números (com a pontuação, 14 caracteres).' })
  cpf?: string | null;

  // O "sexo" do S-2200 do eSocial; null = não informado.
  @IsOptional()
  @IsIn([...SEXOS], { message: 'O sexo é "M", "F" ou null (não informado).' })
  sexo?: 'M' | 'F' | null;

  // AAAA-MM-DD (o seletor de data da tela); o serviço confere o dia, o piso de 01/01/1900 e o hoje.
  @IsOptional()
  @IsString({ message: 'A data de nascimento vai como AAAA-MM-DD.' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'A data de nascimento vai como AAAA-MM-DD.' })
  dataNascimento?: string | null;
}

/** O tipo que a rota declara: uma interface (no runtime, `Object`), para o pipe GLOBAL não mexer no corpo — ver o pipe abaixo. */
export interface PedidoDosDadosPessoais {
  cpf?: string | null;
  sexo?: 'M' | 'F' | null;
  dataNascimento?: string | null;
}

function mensagens(erros: ValidationError[]): string[] {
  const fora: string[] = [];
  const outras: string[] = [];
  for (const e of erros) {
    const c = e.constraints ?? {};
    if (c.whitelistValidation) fora.push(e.property);
    else if (c.unknownValue) outras.push('O corpo tem de ser um objeto com cpf, sexo e dataNascimento.');
    else outras.push(...Object.values(c));
  }
  // "cpf, sexo e dataNascimento" — a mesma frase da conferência do serviço (`mudancaDoPedido`).
  const campos = `${CAMPOS_DOS_DADOS_PESSOAIS.slice(0, -1).join(', ')} e ${CAMPOS_DOS_DADOS_PESSOAIS[CAMPOS_DOS_DADOS_PESSOAIS.length - 1]}`;
  return [
    ...(fora.length ? [`Campo não aceito: ${fora.join(', ')}. Os dados pessoais aceitam só ${campos}.`] : []),
    ...new Set(outras),
  ];
}

/** O corpo tem de ser um objeto: uma lista ou um valor solto é recusado antes da validação (senão a lista virava "campo 0"). */
class PipeDosDadosPessoais extends ValidationPipe {
  async transform(value: unknown, metadata: ArgumentMetadata) {
    if (value != null && (typeof value !== 'object' || Array.isArray(value))) {
      throw new BadRequestException({
        message: 'O corpo tem de ser um objeto com cpf, sexo e dataNascimento. Nada foi gravado.',
        code: 'DADOS_PESSOAIS_INVALIDOS',
      });
    }
    return super.transform(value, metadata);
  }
}

/**
 * O pipe da rota (V100, V158): o DTO com `forbidNonWhitelisted` — campo de fora é 400 com o nome, nada gravado. O pipe GLOBAL da
 * API (`whitelist: true`) DESCARTA calado o campo de fora, e os pipes globais rodam antes dos do parâmetro: por isso a rota
 * declara o corpo por uma interface (no runtime, `Object`, que o pipe global não valida) e este pipe valida pelo `expectedType`.
 */
export const PIPE_DOS_DADOS_PESSOAIS = new PipeDosDadosPessoais({
  expectedType: DadosPessoaisDto,
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  exceptionFactory: (erros: ValidationError[]) =>
    new BadRequestException({
      message: `${mensagens(erros).join(' ') || 'Os dados pessoais vieram fora do formato.'} Nada foi gravado.`,
      code: 'DADOS_PESSOAIS_INVALIDOS',
    }),
});
