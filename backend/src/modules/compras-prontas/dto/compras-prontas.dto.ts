import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min,
  ValidateIf, ValidateNested,
} from 'class-validator';
import { FONTES, type Fonte } from '../conab';
import { MINIMOS, type Minimo } from '../entregas/diferenca';

// AS PORTAS DO PEDIDO PRONTO E DOS PREÇOS (fase F1) — V100 e V158: o corpo e a consulta chegam crus e são conferidos pela classe, que
// recusa o campo de fora (`lerPelaPorta`, `convocacao/dto/oferta.dto.ts`): 400 com o nome, nada lido nem gravado. Quem manda cada campo
// é o protótipo `mockups/regem-compras-e-fornecedores.html`.
//
// | Rota (sob /compras-prontas)           | Quem manda                              | Campo          | Regra                                    |
// |---------------------------------------|-----------------------------------------|----------------|------------------------------------------|
// | POST /pedidos/refazer                 | "Refazer a conta agora"                 | (nenhum)       |                                          |
// | POST /pedidos/:id/quantidades         | "Mudar as quantidades"                  | versao         | a que a tela mostrou                     |
// |                                       |                                         | itens          | 1 a 500 { itemId, embalagens 0 a 100.000 } |
// | POST /pedidos/:id/voltar              | "Voltar à conta do Regem"               | versao         | a que a tela mostrou                     |
// | POST /pedidos/:id/abrir               | "Abrir no meu WhatsApp"                 | versao         | a que a tela mostrou                     |
// |                                       |                                         | marcas?        | até 500 { itemId, marca }                |
// | GET  /precos/:itemId/mercado          | "Qual é este produto na Conab?"         | busca?         | texto até 80                             |
// | POST /precos/:itemId/mercado          | "É este", "Não tem preço público" e "Desfazer" | fonte   | semanal, ceasa, nenhum ou nulo (desfaz)  |
// |                                       |                                         | chave?         | a do produto, com semanal e ceasa        |
// | POST /precos/:itemId/de-proposito     | "É de propósito" e "Voltar a avisar"    | vale           | ligado ou desligado                      |
// | POST /ajustes                         | Configurações › Compras, só o que mudou | deixarPronto?, contarEventos? | ligado ou desligado       |
// |                                       |                                         | janelaSemanas? | 2, 4 ou 8                                |
// |                                       |                                         | avisarAcimaPontos? | 3, 5 ou 10                           |
// |                                       |                                         | altasSeguidas? | 0 (não avisar), 3 ou 5                   |
// |                                       |                                         | tetoDiaCentavos? | 0 (sem teto), 100.000, 250.000 ou 500.000 |
// |                                       |                                         | gerenteManda?  | ligado ou desligado                      |
// |                                       |                                         | mandarPor?     | email, whatsapp ou so_email              |
// |                                       |                                         | responderEm?   | 2h, 4h ou 1d                             |
// |                                       |                                         | cotarCom?      | 2 ou 3                                   |
// |                                       |                                         | cobrarDeCentavos? | 0 (qualquer valor), 2.000 ou 5.000    |
// |                                       |                                         | pedirLicenca?  | ligado ou desligado                      |
// |                                       |                                         | pin?           | o de aprovação, quando o teto muda       |
// | POST /fornecedores/:id/entrega        | Cadastros › Fornecedores › "Quando entrega" | versao     | a que a tela mostrou (0 = nada gravado)  |
// |                                       |                                         | dias           | 0 (domingo) a 6 (sábado), sem repetir; vazio = tirar |
// |                                       |                                         | entregaAs, pedeAte | HH:MM ou nulo                        |

/** Folga sobre o maior pedido de um fornecedor só, e o corpo não passa do teto da API. */
export const MAX_ITENS = 500;
/** Mais que isto é dedo a mais no teclado. */
export const MAX_EMBALAGENS = 100_000;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const lista = (l: readonly unknown[]) => l as unknown[];

export class ComVersao {
  @IsInt({ message: 'versao: a que a tela mostrou.' })
  @Min(0, { message: 'versao: a que a tela mostrou.' })
  versao!: number;
}

class QuantoDoItem {
  @IsUUID('loose', { message: 'itens: cada insumo vem pelo id dele.' })
  itemId!: string;

  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 3 }, { message: 'embalagens: um número, com até três casas.' })
  @Min(0, { message: 'embalagens: de zero para cima.' })
  @Max(MAX_EMBALAGENS, { message: `embalagens: até ${MAX_EMBALAGENS.toLocaleString('pt-BR')}.` })
  embalagens!: number;
}

export class QuantidadesDto extends ComVersao {
  @IsArray({ message: 'itens: a lista dos insumos.' })
  @ArrayMinSize(1, { message: 'itens: mude ao menos um.' })
  @ArrayMaxSize(MAX_ITENS, { message: `itens: até ${MAX_ITENS} de uma vez.` })
  @ArrayUnique((i: QuantoDoItem) => i?.itemId, { message: 'itens: cada insumo uma vez só.' })
  @ValidateNested({ each: true })
  @Type(() => QuantoDoItem)
  itens!: QuantoDoItem[];
}

export class VoltarDto extends ComVersao {}

export class MarcaDoItem {
  @IsUUID('loose', { message: 'marcas: cada insumo vem pelo id dele.' })
  itemId!: string;

  @IsString({ message: 'marca: texto.' })
  @Length(1, 120, { message: 'marca: de 1 a 120 letras.' })
  marca!: string;
}

export class AbrirDto extends ComVersao {
  @IsOptional()
  @IsArray({ message: 'marcas: a lista das marcas escolhidas.' })
  @ArrayMaxSize(MAX_ITENS, { message: `marcas: até ${MAX_ITENS} de uma vez.` })
  @ArrayUnique((m: MarcaDoItem) => m?.itemId, { message: 'marcas: cada insumo uma vez só.' })
  @ValidateNested({ each: true })
  @Type(() => MarcaDoItem)
  marcas?: MarcaDoItem[];
}

export class BuscarNoMercadoDto {
  @IsOptional()
  @IsString({ message: 'busca: texto.' })
  @MaxLength(80, { message: 'busca: até 80 letras.' })
  busca?: string;
}

export class LigarAoMercadoDto {
  @ValidateIf((d: LigarAoMercadoDto) => d.fonte !== null)
  @IsIn(lista([...FONTES, 'nenhum']), { message: `fonte: ${FONTES.join(', ')}, nenhum ou nulo para desfazer.` })
  fonte!: Fonte | 'nenhum' | null;

  @ValidateIf((d: LigarAoMercadoDto) => d.fonte === 'semanal' || d.fonte === 'ceasa' || d.chave !== undefined)
  @IsString({ message: 'chave: a do produto escolhido.' })
  @Length(1, 200, { message: 'chave: a do produto escolhido.' })
  chave?: string;
}

export class DePropositoDto {
  @IsBoolean({ message: 'vale: ligado ou desligado.' })
  vale!: boolean;
}

export const JANELAS = [2, 4, 8] as const;
export const PONTOS = [3, 5, 10] as const;
export const ALTAS = [0, 3, 5] as const;
/** Em centavos, por dia e por loja; zero é sem teto. */
export const TETOS = [0, 100_000, 250_000, 500_000] as const;
export const MANDAR_POR = ['email', 'whatsapp', 'so_email'] as const;
export const RESPONDER_EM = ['2h', '4h', '1d'] as const;
export const COTAR_COM = [2, 3] as const;

export class AjustesDasComprasDto {
  @IsOptional()
  @IsBoolean({ message: 'deixarPronto: ligado ou desligado.' })
  deixarPronto?: boolean;

  @IsOptional()
  @IsIn(lista(JANELAS), { message: `janelaSemanas: ${JANELAS.join(', ')}.` })
  janelaSemanas?: (typeof JANELAS)[number];

  @IsOptional()
  @IsBoolean({ message: 'contarEventos: ligado ou desligado.' })
  contarEventos?: boolean;

  @IsOptional()
  @IsIn(lista(PONTOS), { message: `avisarAcimaPontos: ${PONTOS.join(', ')}.` })
  avisarAcimaPontos?: (typeof PONTOS)[number];

  @IsOptional()
  @IsIn(lista(ALTAS), { message: `altasSeguidas: ${ALTAS.join(', ')}.` })
  altasSeguidas?: (typeof ALTAS)[number];

  @IsOptional()
  @IsIn(lista(TETOS), { message: `tetoDiaCentavos: ${TETOS.join(', ')}.` })
  tetoDiaCentavos?: (typeof TETOS)[number];

  @IsOptional()
  @IsBoolean({ message: 'gerenteManda: ligado ou desligado.' })
  gerenteManda?: boolean;

  @IsOptional()
  @IsIn(lista(MANDAR_POR), { message: `mandarPor: ${MANDAR_POR.join(', ')}.` })
  mandarPor?: (typeof MANDAR_POR)[number];

  @IsOptional()
  @IsIn(lista(RESPONDER_EM), { message: `responderEm: ${RESPONDER_EM.join(', ')}.` })
  responderEm?: (typeof RESPONDER_EM)[number];

  @IsOptional()
  @IsIn(lista(COTAR_COM), { message: `cotarCom: ${COTAR_COM.join(', ')}.` })
  cotarCom?: (typeof COTAR_COM)[number];

  @IsOptional()
  @IsIn(lista(MINIMOS), { message: `cobrarDeCentavos: ${MINIMOS.join(', ')}.` })
  cobrarDeCentavos?: Minimo;

  @IsOptional()
  @IsBoolean({ message: 'pedirLicenca: ligado ou desligado.' })
  pedirLicenca?: boolean;

  @IsOptional()
  @IsString({ message: 'pin: o PIN de aprovação.' })
  @MaxLength(12, { message: 'pin: o PIN de aprovação.' })
  pin?: string;
}

export class EntregaDoFornecedorDto extends ComVersao {
  @IsArray({ message: 'dias: a lista dos dias da semana.' })
  @ArrayMaxSize(7, { message: 'dias: até sete.' })
  @ArrayUnique({ message: 'dias: cada dia uma vez só.' })
  @IsInt({ each: true, message: 'dias: de 0 (domingo) a 6 (sábado).' })
  @Min(0, { each: true, message: 'dias: de 0 (domingo) a 6 (sábado).' })
  @Max(6, { each: true, message: 'dias: de 0 (domingo) a 6 (sábado).' })
  dias!: number[];

  @ValidateIf((d: EntregaDoFornecedorDto) => d.entregaAs !== null)
  @Matches(HORA, { message: 'entregaAs: a hora no formato HH:MM, ou nulo.' })
  entregaAs!: string | null;

  @ValidateIf((d: EntregaDoFornecedorDto) => d.pedeAte !== null)
  @Matches(HORA, { message: 'pedeAte: a hora no formato HH:MM, ou nulo.' })
  pedeAte!: string | null;
}
