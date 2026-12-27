import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, MaxLength, Min, ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ComVersao, MarcaDoItem, MAX_ITENS } from './compras-prontas.dto';

// AS PORTAS DO ENVIO AO FORNECEDOR (fase F2), conferidas como as outras (`compras-prontas.dto.ts`): o campo de fora é recusado pelo nome.
//
// | Rota (sob /compras-prontas)           | Quem manda                              | Campo     | Regra                                         |
// |---------------------------------------|-----------------------------------------|-----------|-----------------------------------------------|
// | POST /envios/previa                   | abrir o diálogo "Mandar"                | itens     | 1 a 3 { id, marcas? }                         |
// | POST /envios                          | "Mandar"                                | enviar    | o que a pessoa digitou, 1 a 60 letras         |
// |                                       |                                         | itens     | 1 a 3 { id, versao, canal, para, texto, marcas? }, como ela os viu |
// |                                       |                                         | tentativa | uuid: o mesmo toque repete com o mesmo        |
// |                                       |                                         | pin?      | o de aprovação, quando a prévia pede          |
// | POST /envios/:id/resolver             | "Ele recebeu" e "Não chegou"            | recebeu   | sim ou não                                    |
// | POST /envios/:id/resposta             | "Ele respondeu"                         | texto?    | o que ele escreveu, até 4.000 letras          |
// | POST /pedidos/:id/pedir-ao-presidente | "Pedir ao presidente"                   | versao    | a que a tela mostrou                          |
// | POST /fornecedores/:id/aceite         | "Aceitou receber pelo WhatsApp"         | em        | AAAA-MM-DD, ou nulo para desfazer             |
// |                                       |                                         | telefone  | o do cadastro, como a tela mostrou, ou nulo   |

export const MAX_MENSAGENS = 3;
/** Folga sobre o pedido de 500 produtos: o texto maior que uma mensagem vai em PDF. */
export const MAX_TEXTO = 40_000;

class ItemDaPrevia {
  @IsUUID('loose', { message: 'itens: cada pedido vem pelo id dele.' })
  id!: string;

  @IsOptional()
  @IsArray({ message: 'marcas: a lista das marcas escolhidas.' })
  @ArrayMaxSize(MAX_ITENS, { message: `marcas: até ${MAX_ITENS} de uma vez.` })
  @ArrayUnique((m: MarcaDoItem) => m?.itemId, { message: 'marcas: cada insumo uma vez só.' })
  @ValidateNested({ each: true })
  @Type(() => MarcaDoItem)
  marcas?: MarcaDoItem[];
}

export class PreviaDto {
  @IsArray({ message: 'itens: a lista do que vai.' })
  @ArrayMinSize(1, { message: 'itens: ao menos um.' })
  @ArrayMaxSize(MAX_MENSAGENS, { message: `itens: até ${MAX_MENSAGENS} de uma vez.` })
  @ArrayUnique((i: ItemDaPrevia) => i?.id, { message: 'itens: cada um uma vez só.' })
  @ValidateNested({ each: true })
  @Type(() => ItemDaPrevia)
  itens!: ItemDaPrevia[];
}

class ItemParaMandar extends ItemDaPrevia {
  @IsInt({ message: 'versao: a que a tela mostrou.' })
  @Min(1, { message: 'versao: a que a tela mostrou.' })
  versao!: number;

  @IsIn(['email', 'whatsapp'], { message: 'canal: email ou whatsapp.' })
  canal!: 'email' | 'whatsapp';

  @IsString({ message: 'para: o endereço que a tela mostrou.' })
  @Length(1, 254, { message: 'para: o endereço que a tela mostrou.' })
  para!: string;

  @IsString({ message: 'texto: a mensagem.' })
  @Length(1, MAX_TEXTO, { message: `texto: de 1 a ${MAX_TEXTO.toLocaleString('pt-BR')} letras.` })
  texto!: string;
}

export class MandarDto {
  @IsString({ message: 'enviar: o que você digitou.' })
  @Length(1, 60, { message: 'enviar: de 1 a 60 letras.' })
  enviar!: string;

  @IsArray({ message: 'itens: a lista do que vai.' })
  @ArrayMinSize(1, { message: 'itens: ao menos um.' })
  @ArrayMaxSize(MAX_MENSAGENS, { message: `itens: até ${MAX_MENSAGENS} de uma vez.` })
  @ArrayUnique((i: ItemParaMandar) => i?.id, { message: 'itens: cada um uma vez só.' })
  @ValidateNested({ each: true })
  @Type(() => ItemParaMandar)
  itens!: ItemParaMandar[];

  @IsUUID('loose', { message: 'tentativa: um identificador deste toque.' })
  tentativa!: string;

  @IsOptional()
  @IsString({ message: 'pin: o PIN de aprovação.' })
  @MaxLength(12, { message: 'pin: o PIN de aprovação.' })
  pin?: string;
}

export class ResolverDto {
  @IsBoolean({ message: 'recebeu: sim ou não.' })
  recebeu!: boolean;
}

export class RespostaDto {
  @IsOptional()
  @IsString({ message: 'texto: o que ele escreveu.' })
  @MaxLength(4000, { message: 'texto: até 4.000 letras.' })
  texto?: string;
}

export class PedirDto extends ComVersao {}

export class AceiteDto {
  @ValidateIf((d: AceiteDto) => d.em !== null)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'em: o dia no formato AAAA-MM-DD, ou nulo.' })
  em!: string | null;

  @ValidateIf((d: AceiteDto) => d.telefone !== null)
  @IsString({ message: 'telefone: o do cadastro, como a tela mostrou.' })
  @MaxLength(60, { message: 'telefone: o do cadastro, como a tela mostrou.' })
  telefone!: string | null;
}
