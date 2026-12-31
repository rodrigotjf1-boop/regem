import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { MOTIVOS_DITOS, type MotivoDito } from './contestar';

// AS PORTAS DE "CANCELAMENTOS PARA CONTESTAR": o corpo chega cru e é conferido pela classe, que recusa o campo de fora (`lerPelaPorta`): 400 com o
// nome, nada lido nem gravado (V100 e V158). O pedido vai no endereço; `versao` é a que a gaveta mostrou.
//
// | Rota (sob /lojas-nos-aplicativos/cancelamentos) | Quem manda                                   | Campo      | Regra                                      |
// |--------------------------------------------------|----------------------------------------------|------------|--------------------------------------------|
// | todas                                            | a gaveta                                     | versao     | zero: ninguém tinha mexido neste pedido    |
// | POST /:id/contestei                              | "Já contestei"                               | dia        | do cancelamento até hoje, dentro do prazo  |
// |                                                  |                                              | protocolo? | até 60 letras                              |
// | POST /:id/respondeu                              | "O iFood respondeu"                          | resposta   | aceitou ou nao_aceitou                     |
// |                                                  |                                              | motivo?    | até 300 letras; só se não aceitou          |
// | POST /:id/voltou                                 | "O dinheiro voltou"                          | dia        | do dia em que contestou até hoje           |
// | POST /:id/largar                                 | "Deixar para lá"                             |            |                                            |
// | POST /:id/motivo                                 | "Já olhei o motivo" e "O botão está cinza"   | motivo     | um dos cinco que a gaveta mostrou          |
// | POST /:id/desfazer                               | "Não contestei", "O motivo não é esse"…      |            | volta um passo                             |

export const PROTOCOLO_MAX = 60;
export const RESPOSTA_MOTIVO_MAX = 300;
const A_VERSAO = { message: 'versao: a que a tela mostrou.' };
const O_DIA = { message: 'dia: um dia do calendário, AAAA-MM-DD.' };

export class SoAVersaoDto {
  @IsInt(A_VERSAO)
  @Min(0, A_VERSAO)
  @Max(1_000_000, A_VERSAO)
  versao!: number;
}

export class ContesteiDto extends SoAVersaoDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/, O_DIA)
  dia!: string;

  @IsOptional()
  @IsString({ message: 'protocolo: o número que o aplicativo deu.' })
  @MaxLength(PROTOCOLO_MAX, { message: `protocolo: até ${PROTOCOLO_MAX} letras.` })
  protocolo?: string;
}

export class VoltouDto extends SoAVersaoDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/, O_DIA)
  dia!: string;
}

export const RESPOSTAS = ['aceitou', 'nao_aceitou'] as const;
export class RespondeuDto extends SoAVersaoDto {
  @IsIn([...RESPOSTAS], { message: `resposta: ${RESPOSTAS.join(' ou ')}.` })
  resposta!: (typeof RESPOSTAS)[number];

  @IsOptional()
  @IsString({ message: 'motivo: o que o aplicativo respondeu.' })
  @MaxLength(RESPOSTA_MOTIVO_MAX, { message: `motivo: até ${RESPOSTA_MOTIVO_MAX} letras.` })
  motivo?: string;
}

export class MotivoDto extends SoAVersaoDto {
  @IsIn([...MOTIVOS_DITOS], { message: 'motivo: um dos que a tela mostrou.' })
  motivo!: MotivoDito;
}
