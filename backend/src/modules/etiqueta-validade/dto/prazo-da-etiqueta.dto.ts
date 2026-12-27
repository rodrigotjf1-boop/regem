import { BadRequestException } from '@nestjs/common';
import { IsBoolean, IsIn, IsInt, Max, Min, ValidateIf } from 'class-validator';
import { type TipoDeComida, TIPOS_DE_COMIDA, type UsoDaEtiqueta } from '../prazo-da-etiqueta';

// A PORTA DO PRAZO DA ETIQUETA (mig 628) — V100 e V158: o corpo chega cru e é conferido por esta classe, com o campo de fora recusado.
//
// | Rota                                       | Quem manda                                      | Campo           | Regra                                    |
// |--------------------------------------------|-------------------------------------------------|-----------------|------------------------------------------|
// | GET /etiquetas-validade/prazos             | Estoque › Etiquetas e Cadastros › Cardápio      | (nenhum)        |                                          |
// | PUT /etiquetas-validade/prazos/:fonte/:id  | "Mudar para N dias", na lista e na hora de gerar | uso, de         | 'fechado' ou 'aberto'; os dias que a tela mostrou |
// |                                            |                                                 | para            | os dias que o Regem propôs               |
// |                                            | "O prazo é do fabricante"                       | uso, de         | como acima                               |
// |                                            |                                                 | fabricante      | true = é o dele; false = volta a comparar |
// |                                            | o tipo da comida                                | tipo            | um da lista; nulo = ninguém escolheu     |
//
// Uma mudança por vez: `para`, `fabricante` ou `tipo`.

/** Ausente = não veio. Presente tem de valer, e nulo não vale. */
const SeVier = () => ValidateIf((_o, v) => v !== undefined);
const DIAS = { message: 'número de dias inteiro, de 0 a 3650.' };

export class PrazoDaEtiquetaDto {
  @SeVier() @IsIn(['fechado', 'aberto'], { message: 'uso: "fechado" ou "aberto".' }) uso?: UsoDaEtiqueta;
  @SeVier() @IsInt({ message: `de: ${DIAS.message}` }) @Min(0, { message: `de: ${DIAS.message}` }) @Max(3650, { message: `de: ${DIAS.message}` }) de?: number;
  @SeVier() @IsInt({ message: `para: ${DIAS.message}` }) @Min(0, { message: `para: ${DIAS.message}` }) @Max(3650, { message: `para: ${DIAS.message}` }) para?: number;
  @SeVier() @IsBoolean({ message: 'fabricante: true ou false.' }) fabricante?: boolean;
  @ValidateIf((_o, v) => v !== undefined && v !== null) @IsIn(TIPOS_DE_COMIDA, { message: 'tipo: escolha um tipo de comida da lista.' }) tipo?: TipoDeComida | null;
}

/** De onde vem o prazo: o produto do cardápio ou a ficha técnica. O lote e o insumo têm a data do fabricante e não passam por aqui. */
export type FonteDoPrazo = 'produto' | 'ficha';
export function fonteDaRota(fonte: string): FonteDoPrazo {
  if (fonte !== 'produto' && fonte !== 'ficha') throw new BadRequestException({ message: 'O endereço pedido não existe.', code: 'CORPO_INVALIDO' });
  return fonte;
}
