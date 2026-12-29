import { IsIn, IsInt, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { LOTE_MAXIMO } from '../lote-da-foto';
import { ETIQUETAS_NO_MAXIMO, RESPOSTAS_DO_LOTE, type RespostaDoLote } from '../recolhidos-contas';
import { Pedido, SeVier, Versao } from './equipe.dto';

// AS PORTAS DOS RECOLHIDOS (fase S4) — V100 e V158: o corpo e a consulta chegam crus e são conferidos pela classe, com o campo de fora
// recusado. A loja não vem no corpo: ela sai do próprio aviso, conferida entre as que a pessoa alcança.
//
// | Rota (/seguranca-alimentos…)      | Quem manda                     | Campo     | Regra                                             |
// |-----------------------------------|--------------------------------|-----------|---------------------------------------------------|
// | GET  /recolhidos                  | Estoque › Validades            | lojaId?   | uuid: a loja que a tela mostra                    |
// | GET  /recolhidos/:id              | a gaveta                       |           |                                                   |
// | POST /recolhidos/ler-agora        | "Tentar de novo"               | lojaId?   | uuid: a loja que a tela mostra                    |
// | POST /recolhidos/:id/lote         | "Guardar", em Conferir o lote  | resposta  | recolhido, outro ou ilegivel                      |
// |                                   |                                | lote?     | o código da embalagem, até 40; obrigatório quando |
// |                                   |                                |           | deu para ler                                      |
// |                                   |                                | fotoRef?  | o endereço que o envio da foto devolveu           |
// |                                   |                                | versao    | a que a gaveta mostrou                            |
// |                                   |                                | pedido    | um código novo por toque                          |
// | POST /recolhidos/:id/lote/ler     | a câmera, em Conferir o lote   | file      | uma foto, até 8 MB; guarda a foto e propõe o lote |
// | POST /recolhidos/:id/etiquetas    | 'Imprimir "NÃO USAR"'          | quantas?  | 1 a 30; sem dizer, uma por unidade que sobra      |

export class LoteDto {
  @IsIn(RESPOSTAS_DO_LOTE, { message: 'resposta: "recolhido", "outro" ou "ilegivel".' }) resposta!: RespostaDoLote;
  @SeVier()
  @IsString({ message: 'lote: o código que está na embalagem.' })
  @MaxLength(LOTE_MAXIMO, { message: `lote: até ${LOTE_MAXIMO} letras e números.` })
  @Matches(/[\p{L}\d]/u, { message: 'lote: o código que está na embalagem.' })
  lote?: string;
  @SeVier() @IsString({ message: 'fotoRef: a foto vem pelo endereço dela.' }) @MaxLength(500, { message: 'fotoRef: endereço comprido demais.' }) fotoRef?: string;
  @Versao() versao!: string;
  @Pedido() pedido!: string;
}
export class EtiquetasDto {
  @SeVier()
  @IsInt({ message: 'quantas: um número inteiro.' })
  @Min(1, { message: 'quantas: pelo menos uma.' })
  @Max(ETIQUETAS_NO_MAXIMO, { message: `quantas: até ${ETIQUETAS_NO_MAXIMO}.` })
  quantas?: number;
}
