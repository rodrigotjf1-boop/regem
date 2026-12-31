import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { ESCOLHAS_DA_BEBIDA, RESPOSTAS_DA_BEBIDA, type EscolhaDaBebida, type RespostaDaBebida } from '../../../common/bebida-pela-internet';

// AS PORTAS DE "BEBIDA ALCOÓLICA PELA INTERNET": o corpo chega cru e é conferido pela classe, que recusa o campo de fora (`lerPelaPorta`): 400 com
// o nome, nada lido nem gravado (V100 e V158).
//
// | Rota (sob /lojas-nos-aplicativos/bebida) | Quem manda                          | Campo    | Regra                                        |
// |-------------------------------------------|-------------------------------------|----------|----------------------------------------------|
// | POST /escolha                             | "Guardar a escolha"                 | escolha  | tirar, retirada ou seguir                    |
// |                                           |                                     | versao   | a que a tela mostrou; zero = ninguém escolheu |
// |                                           |                                     | pin?     | o de aprovação; sem ele, a tela abre o campo |
// | POST /produtos/:id                        | "Marcar" e "Mudar"                  | resposta | tem, comida ou nao                           |
// |                                           |                                     | visto?   | a que a tela mostrou; sem ela, nenhuma       |
// | POST /via                                 | "Escrever 'pedir documento'"        | ligado   | sim ou não                                   |

const A_VERSAO = { message: 'versao: a que a tela mostrou.' };
const O_PIN = { message: 'pin: o PIN de aprovação.' };

export class EscolhaDto {
  @IsIn([...ESCOLHAS_DA_BEBIDA], { message: `escolha: ${ESCOLHAS_DA_BEBIDA.join(', ')}.` })
  escolha!: EscolhaDaBebida;

  @IsInt(A_VERSAO)
  @Min(0, A_VERSAO)
  @Max(1_000_000, A_VERSAO)
  versao!: number;

  @IsOptional()
  @IsString(O_PIN)
  @MaxLength(12, O_PIN)
  pin?: string;
}

export class MarcarBebidaDto {
  @IsIn([...RESPOSTAS_DA_BEBIDA], { message: `resposta: ${RESPOSTAS_DA_BEBIDA.join(', ')}.` })
  resposta!: RespostaDaBebida;

  @IsOptional()
  @IsIn([...RESPOSTAS_DA_BEBIDA], { message: 'visto: a resposta que a tela mostrou.' })
  visto?: RespostaDaBebida | null;
}

export class ViaDto {
  @IsBoolean({ message: 'ligado: sim ou não.' })
  ligado!: boolean;
}
