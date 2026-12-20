import { BadRequestException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { fusoValido } from '../../common/dia-util';
import { ehDia } from '../../common/regras-escala';
import { instanteDoRelogio } from '../../common/relogio-no-fuso';
import { instantesDoTurno } from './batidas-do-regem';
import { linhas, turnoDa, type ContaLida } from './conta-lida';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "QUANDO A LOJA PAGOU" (frente 3 da contratação, fase 8; C:163), conferido do mesmo jeito na prévia, no lançamento e na correção
// (V74): a parede da LOJA, um dia que existe, nem no futuro (a hora do BANCO, com 5 minutos de folga para o relógio do aparelho —
// V144), nem antes do fim do turno (na multa, do desmarcar).

const codigo = 'CONTA_PAGO_EM_INVALIDO';

export async function conferirQuandoPagou(exec: any, c: ContaLida, local: string): Promise<Date> {
  const instante = ehDia(local.slice(0, 10)) ? instanteDoRelogio(local, fusoValido(c.fuso)) : null;
  if (!instante) throw new BadRequestException({ message: 'Informe quando a loja pagou.', code: codigo });
  const [{ futuro }] = linhas(await exec.execute(sql`select ${instante.toISOString()}::timestamptz > now() + interval '5 minutes' as futuro`));
  if (futuro === true) throw new BadRequestException({ message: 'A hora do pagamento está no futuro.', code: codigo });
  const piso = c.tipo === 'multa' ? c.desmarcadaEm : instantesDoTurno(turnoDa(c), c.fuso).fim;
  if (piso && instante.getTime() < Math.floor(piso.getTime() / 60_000) * 60_000)
    throw new BadRequestException({
      message: c.tipo === 'multa' ? 'O pagamento não pode ser de antes do desmarcar.' : 'O pagamento não pode ser de antes do fim do turno.',
      code: codigo,
    });
  return instante;
}
