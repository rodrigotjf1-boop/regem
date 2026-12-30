import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, MaxLength, Min, Validate, ValidateIf, type ValidationArguments, ValidatorConstraint, ValidatorConstraintInterface } from 'class-validator';
import { ehDia } from '../../../common/regras-escala';
import { AVISAR_ANTES, DIAS_DO_CAIXA, MAIOR_MINIMO, SO_SE_FALTAR, type AjusteDoCaixa } from '../caixa.regras';
import { CHAVES_DO_ESE, type ChaveDoEse } from '../e-se';
import { O_QUE_E_A_RETIRADA, type OQueEARetirada } from '../socios';

// AS PORTAS DO CAIXA (V100 e V158): o corpo e a consulta chegam crus e são conferidos pela classe com `lerPelaPorta`
// (`convocacao/dto/oferta.dto.ts`): campo de fora = 400 com o nome, nada lido nem gravado. Quem manda cada campo é a tela de
// Financeiro › Contas a pagar (protótipo `mockups/regem-caixa-e-contratos.html`). Dinheiro, sempre em centavos inteiros.
//
// | Rota (/caixa-90-dias)            | Quem manda (a tela)               | Campo                  | Regra                                                      |
// |----------------------------------|-----------------------------------|------------------------|------------------------------------------------------------|
// | GET  / (consulta)                | o seletor "E se…"                 | se?                    | uma das saídas; vazio = como está                          |
// | POST /saldo                      | "Dizer o saldo de hoje"           | id                     | nasce na tela: a repetição não grava outra vez             |
// |                                  |                                   | centavos               | inteiro, também negativo                                   |
// | POST /mudancas                   | "Mudar a data"                    | id                     | nasce na tela                                              |
// |                                  |                                   | opcao                  | a saída de onde veio                                       |
// |                                  |                                   | chave, para, centavos  | os que vieram na leitura: se a conta de agora é outra, 409 |
// | POST /mudancas/:id/desfazer      | "Desfazer"                        | (nenhum)               |                                                            |
// | POST /propostas                  | "Pôr outra proposta"              | id, deQuem             | nasce na tela; 1 a 60 letras                               |
// |                                  |                                   | valorCentavos, vezes   | maior que zero; 1 a 120                                    |
// |                                  |                                   | juroMesMilesimos       | 1850 é 1,85% ao mês                                        |
// |                                  |                                   | seguroCentavos, tarifaCentavos, impostoCentavos | nulo = não veio na proposta; zero = ela disse que não tem |
// | POST /propostas/:id/tirar        | "Tirar"                           | (nenhum)               |                                                            |
// | POST /retiradas/:id              | "O que é esta retirada?"          | oQueE                  | um dos quatro                                              |
// |                                  |                                   | quemId ou quem         | um presidente da empresa, ou o nome de outro sócio         |
// |                                  |                                   | versao                 | a da leitura; 0 = ninguém disse ainda                      |
// | POST /lembretes                  | "Já olhei" e "Já liguei"          | qual                   | registrato ou protege                                      |
// | PUT  /ajustes                    | "Ajustes do caixa"                | versao                 | a da leitura                                               |
// |                                  |                                   | (os 8 ajustes)?        | só os que mudaram                                          |

const DE_CEM_MILHOES = 10_000_000_000;

@ValidatorConstraint({ name: 'diaDoCalendario' })
class DiaDoCalendario implements ValidatorConstraintInterface {
  validate(v: unknown) {
    return typeof v === 'string' && ehDia(v);
  }
  defaultMessage(a?: ValidationArguments) {
    return `${a?.property ?? 'dia'}: um dia do calendário, no formato AAAA-MM-DD.`;
  }
}
const inteiro = (campo: string) => ({ message: `${campo}: um número inteiro de centavos.` });
const umDe = (campo: string, L: readonly unknown[]) => ({ message: `${campo}: um destes: ${L.join(', ')}.` });

export class VerCaixaDto {
  @IsOptional()
  @IsIn(['', ...CHAVES_DO_ESE], umDe('se', CHAVES_DO_ESE))
  se?: ChaveDoEse | '';
}

class ComIdDto {
  @IsUUID('loose', { message: 'id: o que nasceu na tela.' })
  id!: string;
}
export class SaldoDto extends ComIdDto {
  @IsInt(inteiro('centavos'))
  @Min(-DE_CEM_MILHOES, { message: 'centavos: confira o valor.' })
  @Max(DE_CEM_MILHOES, { message: 'centavos: confira o valor.' })
  centavos!: number;
}

export class MudancaDto extends ComIdDto {
  @IsIn([...CHAVES_DO_ESE], umDe('opcao', CHAVES_DO_ESE))
  opcao!: ChaveDoEse;

  @IsString({ message: 'chave: a que veio com a leitura.' })
  @Length(1, 200, { message: 'chave: a que veio com a leitura.' })
  chave!: string;

  @Validate(DiaDoCalendario)
  para!: string;

  @IsInt(inteiro('centavos'))
  @Min(1, { message: 'centavos: maior que zero.' })
  @Max(DE_CEM_MILHOES, { message: 'centavos: confira o valor.' })
  centavos!: number;
}

const naoVeio = (_o: unknown, v: unknown) => v !== null;
export class PropostaDto extends ComIdDto {
  @IsString({ message: 'deQuem: de quem é a proposta.' })
  @MaxLength(60, { message: 'deQuem: até 60 letras.' })
  deQuem!: string;

  @IsInt(inteiro('valorCentavos'))
  @Min(1, { message: 'valorCentavos: maior que zero.' })
  @Max(DE_CEM_MILHOES, { message: 'valorCentavos: confira o valor.' })
  valorCentavos!: number;

  @IsInt({ message: 'vezes: de 1 a 120.' })
  @Min(1, { message: 'vezes: de 1 a 120.' })
  @Max(120, { message: 'vezes: de 1 a 120.' })
  vezes!: number;

  @IsInt({ message: 'juroMesMilesimos: 1850 é 1,85% ao mês.' })
  @Min(0, { message: 'juroMesMilesimos: de 0 a 100% ao mês.' })
  @Max(100_000, { message: 'juroMesMilesimos: de 0 a 100% ao mês.' })
  juroMesMilesimos!: number;

  @ValidateIf(naoVeio)
  @IsInt(inteiro('seguroCentavos'))
  @Min(0, { message: 'seguroCentavos: zero ou mais.' })
  @Max(DE_CEM_MILHOES, { message: 'seguroCentavos: confira o valor.' })
  seguroCentavos!: number | null;

  @ValidateIf(naoVeio)
  @IsInt(inteiro('tarifaCentavos'))
  @Min(0, { message: 'tarifaCentavos: zero ou mais.' })
  @Max(DE_CEM_MILHOES, { message: 'tarifaCentavos: confira o valor.' })
  tarifaCentavos!: number | null;

  @ValidateIf(naoVeio)
  @IsInt(inteiro('impostoCentavos'))
  @Min(0, { message: 'impostoCentavos: zero ou mais.' })
  @Max(DE_CEM_MILHOES, { message: 'impostoCentavos: confira o valor.' })
  impostoCentavos!: number | null;
}

export class RetiradaDto {
  @IsIn([...O_QUE_E_A_RETIRADA], umDe('oQueE', O_QUE_E_A_RETIRADA))
  oQueE!: OQueEARetirada;

  @IsOptional()
  @IsUUID('loose', { message: 'quemId: um presidente da empresa.' })
  quemId?: string | null;

  @IsOptional()
  @IsString({ message: 'quem: o nome do sócio.' })
  @MaxLength(80, { message: 'quem: até 80 letras.' })
  quem?: string | null;

  @IsInt({ message: 'versao: a que veio com a leitura.' })
  @Min(0, { message: 'versao: a que veio com a leitura.' })
  versao!: number;
}

export const LEMBRETES = ['registrato', 'protege'] as const;
export class LembreteDto {
  @IsIn([...LEMBRETES], umDe('qual', LEMBRETES))
  qual!: (typeof LEMBRETES)[number];
}

const simOuNao = (campo: string) => ({ message: `${campo}: true ou false.` });
export class AjustesDoCaixaDto {
  @IsInt({ message: 'versao: a que veio com a leitura.' })
  @Min(0, { message: 'versao: a que veio com a leitura.' })
  versao!: number;

  @IsOptional()
  @IsIn([...DIAS_DO_CAIXA], umDe('dias', DIAS_DO_CAIXA))
  dias?: AjusteDoCaixa['dias'];

  @IsOptional()
  @IsIn([...AVISAR_ANTES], umDe('avisarAntes', AVISAR_ANTES))
  avisarAntes?: AjusteDoCaixa['avisarAntes'];

  @IsOptional()
  @IsInt(inteiro('minimoCentavos'))
  @Min(0, { message: 'minimoCentavos: zero ou mais.' })
  @Max(MAIOR_MINIMO, { message: 'minimoCentavos: até R$ 1.000.000,00.' })
  minimoCentavos?: number;

  @IsOptional()
  @IsIn([...SO_SE_FALTAR], umDe('soSeFaltarCentavos', SO_SE_FALTAR))
  soSeFaltarCentavos?: AjusteDoCaixa['soSeFaltarCentavos'];

  @IsOptional()
  @IsBoolean(simOuNao('costume'))
  costume?: boolean;

  @IsOptional()
  @IsBoolean(simOuNao('perguntarRetirada'))
  perguntarRetirada?: boolean;

  @IsOptional()
  @IsBoolean(simOuNao('avisarJuro'))
  avisarJuro?: boolean;

  @IsOptional()
  @IsBoolean(simOuNao('lembrarRegistrato'))
  lembrarRegistrato?: boolean;
}
