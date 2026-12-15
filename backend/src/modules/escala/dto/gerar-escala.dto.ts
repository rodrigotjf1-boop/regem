import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { TIPOS_DE_ESCALA } from '../../../common/regras-escala';

const HORA = /^\d{2}:\d{2}(:\d{2})?$/;
// Só o dia (AAAA-MM-DD), de 2000 a 2099: as contas da escala andam pelo calendário, sem hora nem fuso, e uma
// data perto do ano 9999 fazia a conta das semanas não parar. O `strict` recusa o dia que não existe
// (30/02) antes de qualquer gravação.
const DIA = /^20\d{2}-\d{2}-\d{2}$/;

// Geração recorrente da escala: cria a regra e preenche o período.
export class GerarEscalaDto {
  @IsUUID('loose')
  colaboradorId!: string;

  @IsUUID('loose')
  etiquetaId!: string;

  // 6x1 e 5x1 só para dias até 15/12/2026 — o serviço recusa depois (regras-escala, tipoValeNaData).
  @IsIn(TIPOS_DE_ESCALA, { message: `jornadaTipo deve ser um destes: ${TIPOS_DE_ESCALA.join(', ')}` })
  jornadaTipo!: string;

  @Matches(HORA)
  horaInicio!: string;

  @Matches(HORA)
  horaFim!: string;

  @IsOptional()
  @Matches(HORA)
  pausaInicio?: string | null;

  @IsOptional()
  @Matches(HORA)
  pausaFim?: string | null;

  // Dias da semana de folga (0=domingo..6=sábado) — só tipos por dia da semana. Sem repetir: [0, 0] não
  // são duas folgas.
  @IsOptional()
  @IsArray()
  @ArrayUnique({ message: 'folgasSemana não pode repetir o mesmo dia' })
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  folgasSemana?: number[];

  @IsDateString({ strict: true }, { message: 'dataInicio deve ser um dia que existe' })
  @Matches(DIA, { message: 'dataInicio deve ser um dia de 2000 a 2099, no formato AAAA-MM-DD' })
  dataInicio!: string;

  @IsDateString({ strict: true }, { message: 'dataFim deve ser um dia que existe' })
  @Matches(DIA, { message: 'dataFim deve ser um dia de 2000 a 2099, no formato AAAA-MM-DD' })
  dataFim!: string;

  @IsOptional()
  @IsBoolean()
  feriadosFechar?: boolean;

  // "Levar em conta regras da CLT vigente" (padrão ligado) — controla os avisos.
  @IsOptional()
  @IsBoolean()
  respeitarClt?: boolean;
}
