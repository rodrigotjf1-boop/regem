import { IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf } from 'class-validator';

// AS PORTAS DE "CONTAS DE CONSUMO" (LP4), conferidas como as do lucro de cada prato (`lucro.dto.ts`): o campo de fora é recusado pelo nome, e nada
// se lê nem se grava.
//
// | Rota (sob /lucro-do-prato/consumo) | Quem manda                               | Campo         | Regra                                      |
// |------------------------------------|------------------------------------------|---------------|--------------------------------------------|
// | GET  /                             | a aba "Contas de consumo"                | loja?         | uma das lojas à vista                      |
// | POST /iluminacao                   | "Iluminação da rua", na gaveta da luz    | loja, mes     | a conta de luz que a tela mostrou          |
// |                                    |                                          | centavos      | de 0 a R$ 1 milhão, ou nulo para apagar    |
// | POST /internet                     | "Salvar", na gaveta da internet          | loja          | a loja da gaveta                           |
// |                                    |                                          | mensalCentavos | de 1 a R$ 100 mil, ou nulo               |
// |                                    |                                          | fidelidadeAte | AAAA-MM-DD, ou nulo                        |
// |                                    |                                          | versao        | a que a tela mostrou (0 na primeira vez)   |
// | POST /relogio                      | "Pedir as duas fotos"                    | loja          | a loja da gaveta                           |
// | POST /relogio/:id/foto             | a foto escolhida                         | file          | JPG, PNG ou WebP, até 8 MB                 |
// | POST /relogio/:id/fechou, /abriu   | "É isso", ao fechar e ao abrir           | numero        | como está no relógio ("1.284,60")          |
// |                                    |                                          | versao        | a que a tela mostrou                       |
// | POST /relogio/:id/cancelar, /resolver | "Não precisa mais" e "Já resolvi"     | versao        | a que a tela mostrou                       |

const LOJA = { message: 'loja: uma das suas lojas.' };
const VERSAO = { message: 'versao: a que a tela mostrou.' };

export class ConsultaDoConsumoDto {
  @IsOptional()
  @IsUUID('loose', LOJA)
  loja?: string;
}

export class IluminacaoDto {
  @IsUUID('loose', LOJA)
  loja!: string;

  @Matches(/^20\d{2}-(0[1-9]|1[0-2])$/, { message: 'mes: um mês no formato AAAA-MM.' })
  mes!: string;

  @ValidateIf((d: IluminacaoDto) => d.centavos !== null)
  @IsInt({ message: 'centavos: o valor em centavos, ou nulo.' })
  @Min(0, { message: 'centavos: o valor não pode ser negativo.' })
  @Max(100_000_000, { message: 'centavos: um valor até R$ 1 milhão.' })
  centavos!: number | null;
}

export class InternetDto {
  @IsUUID('loose', LOJA)
  loja!: string;

  @ValidateIf((d: InternetDto) => d.mensalCentavos !== null)
  @IsInt({ message: 'mensalCentavos: o valor em centavos, ou nulo.' })
  @Min(1, { message: 'mensalCentavos: um valor maior que zero, ou nulo.' })
  @Max(10_000_000, { message: 'mensalCentavos: um valor até R$ 100 mil.' })
  mensalCentavos!: number | null;

  @ValidateIf((d: InternetDto) => d.fidelidadeAte !== null)
  @Matches(/^20\d{2}-\d{2}-\d{2}$/, { message: 'fidelidadeAte: um dia no formato AAAA-MM-DD, ou nulo.' })
  fidelidadeAte!: string | null;

  @IsInt(VERSAO)
  @Min(0, VERSAO)
  versao!: number;
}

export class PedirRelogioDto {
  @IsUUID('loose', LOJA)
  loja!: string;
}

export class LeituraDoRelogioDto {
  @IsString({ message: 'numero: o que está no relógio.' })
  @Length(1, 20, { message: 'numero: o que está no relógio.' })
  numero!: string;

  @IsInt(VERSAO)
  @Min(1, VERSAO)
  versao!: number;
}

export class VersaoDoRelogioDto {
  @IsInt(VERSAO)
  @Min(1, VERSAO)
  versao!: number;
}
