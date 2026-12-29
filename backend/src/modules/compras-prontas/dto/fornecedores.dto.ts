import { IsEmail, IsIn, IsOptional, IsString, IsUUID, Length, Matches, MaxLength, ValidateIf } from 'class-validator';
import { IsTelefoneBr } from '../../../common/validadores-br';
import { ComVersao } from './compras-prontas.dto';

// AS PORTAS DO FORNECEDOR (fase F4, CF-13 a CF-15), conferidas como as outras (`compras-prontas.dto.ts`): o campo de fora é recusado pelo nome.
//
// | Rota (sob /compras-prontas/fornecedores) | Quem manda                        | Campo         | Regra                                                  |
// |------------------------------------------|-----------------------------------|---------------|--------------------------------------------------------|
// | POST /:id/ficha                          | "Não é alimento" e o critério     | versao        | a da ficha, como a tela a mostrou                      |
// |                                          |                                   | vende?        | alimento ou outro                                      |
// |                                          |                                   | criterio?     | até 500 letras; em branco, tira                        |
// | POST /:id/licenca                        | "Guardar a licença"               | licencaVista  | o id da que a tela mostrava; nulo: nenhuma             |
// |                                          |                                   | numero?       | até 60 letras                                          |
// |                                          |                                   | validade      | o dia, ou nulo: ela não tem prazo escrito              |
// |                                          |                                   | foto          | a que esta empresa enviou                              |
// | POST /:id/licenca/tirar                  | "Tirar esta licença"              | licencaId     | a que a tela mostrava                                  |
// | POST /:id/recado                         | "Pedir a licença" e "outra hora"  | recado        | licenca ou hora                                        |
// |                                          |                                   | pede?         | a hora que a loja quer, só no pedido de outra hora     |
// | POST /:id/contato                        | "Mudar o contato", só o presidente | versao       | a do cadastro, como a tela a mostrou                   |
// |                                          |                                   | nome, email, telefone | em branco, tira                                |
// |                                          |                                   | pin?          | o de aprovação                                         |

/** O campo pode não vir; vindo, tem de estar certo (o nulo não passa por vazio). */
const SeVier = (campo: string): PropertyDecorator => ValidateIf((d: Record<string, unknown>) => d[campo] !== undefined);

export class FichaDto extends ComVersao {
  @SeVier('vende')
  @IsIn(['alimento', 'outro'], { message: 'vende: alimento ou outro.' })
  vende?: 'alimento' | 'outro';

  @SeVier('criterio')
  @IsString({ message: 'criterio: por que a loja compra dele.' })
  @MaxLength(500, { message: 'criterio: até 500 letras.' })
  criterio?: string;
}

export class LicencaDto {
  @ValidateIf((d: LicencaDto) => d.licencaVista !== null)
  @IsUUID('loose', { message: 'licencaVista: a licença que a tela mostrava, ou nulo.' })
  licencaVista!: string | null;

  @IsOptional()
  @IsString({ message: 'numero: o número da licença.' })
  @MaxLength(60, { message: 'numero: até 60 letras.' })
  numero?: string | null;

  @ValidateIf((d: LicencaDto) => d.validade !== null)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'validade: o dia, no formato AAAA-MM-DD, ou nulo.' })
  validade!: string | null;

  @IsString({ message: 'foto: a foto enviada pelo Regem.' })
  @Length(1, 500, { message: 'foto: a foto enviada pelo Regem.' })
  foto!: string;
}

export class TirarLicencaDto {
  @IsUUID('loose', { message: 'licencaId: a licença que a tela mostrava.' })
  licencaId!: string;
}

export class RecadoDto {
  @IsIn(['licenca', 'hora'], { message: 'recado: licenca ou hora.' })
  recado!: 'licenca' | 'hora';

  @SeVier('pede')
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'pede: a hora, no formato HH:MM.' })
  pede?: string;
}

export class ContatoDto {
  @IsString({ message: 'versao: a que a tela mostrou.' })
  @Length(1, 40, { message: 'versao: a que a tela mostrou.' })
  versao!: string;

  @IsString({ message: 'nome: quem atende, ou em branco.' })
  @MaxLength(80, { message: 'nome: até 80 letras.' })
  nome!: string;

  @ValidateIf((d: ContatoDto) => d.email !== '')
  @IsEmail({}, { message: 'email: confira o endereço.' })
  @MaxLength(120, { message: 'email: até 120 letras.' })
  email!: string;

  @IsString({ message: 'telefone: texto.' })
  @IsTelefoneBr({ message: 'telefone: com o DDD (ex.: 11 91234-5678).' })
  telefone!: string;

  @IsOptional()
  @IsString({ message: 'pin: o PIN de aprovação.' })
  @MaxLength(12, { message: 'pin: o PIN de aprovação.' })
  pin?: string;
}
