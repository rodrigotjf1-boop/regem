import { ArrayMaxSize, ArrayUnique, IsArray, IsIn, IsString, IsUUID, Matches, ValidateIf } from 'class-validator';
import { ORIGENS_DA_RETIRADA, type OrigemDaRetirada } from '../fora-de-venda.service';

// AS PORTAS DO "TIRAR DE VENDA" E DO "VOLTAR A VENDER" — V100 e V158: a consulta e o corpo chegam crus e são conferidos pela classe, com o
// campo de fora recusado: 400 com o nome dele, nada lido nem gravado, nem PIN gasto. Que loja a pessoa alcança e o que mudou no meio tempo
// são do serviço.
//
// | Rota (/seguranca-alimentos/fora-de-venda…) | Quem manda                                   | Campo      | Regra                                          |
// |--------------------------------------------|----------------------------------------------|------------|------------------------------------------------|
// | GET  (a lista)                             | Cadastros › Cardápio                         | (nenhum)   |                                                |
// | GET  /aprovacao                            | o diálogo do PIN                             | (nenhum)   |                                                |
// | GET  /:produtoId                           | o diálogo "Tirar de venda"                   | origem     | caso, recolhido, a_mao                         |
// |                                            |                                              | origemId?  | uuid; obrigatório no caso e no recolhido       |
// |                                            |                                              | lojaId?    | uuid; só à mão                                 |
// |                                            |                                              | todas?     | "sim"; só à mão, só o presidente               |
// | POST (tirar)                               | o mesmo diálogo, e o Mister                  | os de cima |                                                |
// |                                            |                                              | produtoId  | uuid                                           |
// |                                            |                                              | pedido     | uuid do toque: repetido, devolve o que já fez  |
// | POST /:produtoId/voltar                    | Cadastros › Cardápio                         | lojaIds    | as lojas em que volta; vazia na empresa sem loja |
// |                                            |                                              | visto      | o da lista: mudou no meio tempo, 409           |
// |                                            |                                              | pin        | o de aprovação                                 |

const SeVier = () => ValidateIf((_o, v) => v !== undefined);

export class DeOndeDto {
  @IsIn([...ORIGENS_DA_RETIRADA], { message: `origem: ${ORIGENS_DA_RETIRADA.join(', ')}.` }) origem!: OrigemDaRetirada;
  /** À mão não há de onde vir: o id que chegar com ela é engano de quem chamou. */
  @ValidateIf((o: DeOndeDto, v) => o.origem !== 'a_mao' || v !== undefined)
  @IsUUID('loose', { message: 'origemId: o caso ou o aviso vem pelo id dele.' })
  origemId?: string;
  @SeVier() @IsUUID('loose', { message: 'lojaId: a loja vem pelo id dela.' }) lojaId?: string;
  @SeVier() @IsIn(['sim'], { message: 'todas: "sim", ou nada.' }) todas?: 'sim';
}

export class TirarDto extends DeOndeDto {
  @IsUUID('loose', { message: 'produtoId: o prato vem pelo id dele.' }) produtoId!: string;
  @IsUUID('loose', { message: 'pedido: o toque vem com o id dele.' }) pedido!: string;
}

export class VoltarDto {
  @IsArray({ message: 'lojaIds: a lista das lojas.' })
  @ArrayMaxSize(200, { message: 'lojaIds: até 200 lojas.' })
  @ArrayUnique({ message: 'lojaIds: há uma loja repetida.' })
  @IsUUID('loose', { each: true, message: 'lojaIds: cada loja vem pelo id dela.' })
  lojaIds!: string[];
  @Matches(/^[0-9a-f]{24}$/, { message: 'visto: o que a lista mostrou.' }) visto!: string;
  @IsString({ message: 'pin: digite o PIN de aprovação.' }) pin!: string;
}
