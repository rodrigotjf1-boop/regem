import { sql, type SQL } from 'drizzle-orm';
import { horaNoFuso, dataNoFuso, somarDias } from './data';
import { FUSO_SQL } from './fuso-sql';

// O EXPEDIENTE: o dia de trabalho da loja vai das 06:00 às 05:59 do dia seguinte. A venda da 01:00 de sábado é da noite de sexta.
//
// Nasceu nas análises do Mister (`mister-analises.ts`, que segue exportando as duas primeiras) e, em 02/01/2027, passou a valer também
// para os NÚMEROS QUE A LOJA CHAMA: o número do pedido do delivery (que é a senha D), o do cartão da cozinha e as senhas do balcão e do
// totem. Pedido do dono: "ao passar de meia noite nao resetar a senha do delivery, tem momentos que ficam mais de um pedido com a mesma
// senha isso pode acarretar em erros". Os três contadores viravam à meia-noite, no meio do turno de quem vende até as 2h ou 3h: o pedido
// nº 1 das 00:05 saía com o nº 1 das 18h ainda na rua.

/** A hora em que o dia de trabalho vira. */
export const VIRADA_DO_DIA = 6;

/** O dia de trabalho de um instante dito em dia e hora da loja: até as 05:59, ainda é a noite do dia anterior. */
export const diaDeTrabalho = (dia: string, hora: number): string => (hora < VIRADA_DO_DIA ? somarDias(dia, -1) : dia);

/** O dia de trabalho de agora ('AAAA-MM-DD'), no relógio da operação. */
export const expedienteDeHoje = (agora: Date = new Date()): string => diaDeTrabalho(dataNoFuso(agora), Number(horaNoFuso(agora).slice(0, 2)));

/** O horário do relógio da operação em que o dia de trabalho começa ('AAAA-MM-DD 06:00:00'), para o `instanteDe`. */
export const comecoDoExpediente = (dia: string): string => `${String(dia).slice(0, 10)} ${String(VIRADA_DO_DIA).padStart(2, '0')}:00:00`;

/** O INSTANTE em que começou o expediente de um instante do banco: um limite fixo, que o índice por data usa. */
export const inicioDoExpedienteSql = (instante: SQL): SQL =>
  sql`((((${instante} at time zone ${FUSO_SQL}) - ${sql.raw(`interval '${VIRADA_DO_DIA} hours'`)})::date + ${sql.raw(`time '${String(VIRADA_DO_DIA).padStart(2, '0')}:00'`)}) at time zone ${FUSO_SQL})`;

/** O de agora, pelo relógio do BANCO (`now()` da transação é o `criado_em` que a gravação vai ter). */
export const INICIO_DO_EXPEDIENTE_SQL: SQL = inicioDoExpedienteSql(sql`now()`);
