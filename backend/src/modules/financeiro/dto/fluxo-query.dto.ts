import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

/** O teto do horizonte da projeção de caixa (achado da rodada 3 do Financeiro, 29/11/2026): um ano e um dia. */
export const FLUXO_DIAS_MAX = 366;
export const FLUXO_DIAS_MSG = `O horizonte do fluxo de caixa vai de 1 a ${FLUXO_DIAS_MAX} dias.`;

// GET /financeiro/fluxo?dias= — antes sem teto: `dias=100000` montava uma projeção de 270 anos (e a tela manda 30).
export class FluxoQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: FLUXO_DIAS_MSG })
  @Min(1, { message: FLUXO_DIAS_MSG })
  @Max(FLUXO_DIAS_MAX, { message: FLUXO_DIAS_MSG })
  dias?: number;
}
