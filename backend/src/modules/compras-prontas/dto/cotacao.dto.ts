import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf,
} from 'class-validator';
import { ComVersao, COTAR_COM, MAX_EMBALAGENS } from './compras-prontas.dto';

// AS PORTAS DA COTAÇÃO (fase F3), conferidas como as outras (`compras-prontas.dto.ts`): o campo de fora é recusado pelo nome.
//
// | Rota (sob /compras-prontas)            | Quem manda                         | Campo         | Regra                                          |
// |----------------------------------------|------------------------------------|---------------|------------------------------------------------|
// | GET  /cotacoes/preparar/:itemId        | "Pedir cotação"                    | (nenhum)      |                                                |
// | POST /cotacoes                         | "Escrever o texto"                 | itemId        | uuid                                           |
// |                                        |                                    | quantidade    | acima de 0, na medida que a tela mostrou       |
// |                                        |                                    | unidade       | essa medida ("kg", "caixa")                    |
// |                                        |                                    | fornecedores  | 1 a 3, até o ajuste "Cotar com"                |
// |                                        |                                    | chave         | uuid: o mesmo toque repete com o mesmo         |
// | POST /cotacoes/:id/propostas/:texto/ler | "Ler a resposta"                  | texto?        | o que ele escreveu, colado, até 4.000 letras   |
// | POST /cotacoes/:id/propostas/:texto    | "Anotar o preço"                   | versao        | a do texto, que a tela mostrou                 |
// |                                        |                                    | precoCentavos | de 1 a 100.000.000, de uma `unidade`           |
// |                                        |                                    | unidade       | uma das medidas da tela, ou o nome de outra    |
// |                                        |                                    | traz          | só da outra: quanto vem dentro dela; ou nulo   |
// |                                        |                                    | freteCentavos | de 0 a 10.000.000, ou nulo: ele não disse      |
// |                                        |                                    | chegaEm       | AAAA-MM-DD, ou nulo                            |
// |                                        |                                    | pagaDias      | de 0 (à vista) a 180, ou nulo                  |
// |                                        |                                    | texto?        | o que ele escreveu, colado, até 4.000 letras   |
// | POST /cotacoes/:id/pedir               | "Deixar pronto"                    | versao        | a da cotação                                   |
// |                                        |                                    | rascunhoId    | o texto do fornecedor escolhido                |
// | POST /cotacoes/:id/encerrar            | "Encerrar a cotação"               | versao        | a da cotação                                   |

const MAX_COM = COTAR_COM[COTAR_COM.length - 1];
const TRES_CASAS = { allowNaN: false, allowInfinity: false, maxDecimalPlaces: 3 };

export class CriarCotacaoDto {
  @IsUUID('loose', { message: 'itemId: o produto vem pelo id dele.' })
  itemId!: string;

  @IsNumber(TRES_CASAS, { message: 'quantidade: um número, com até três casas.' })
  @Min(0.001, { message: 'quantidade: acima de zero.' })
  @Max(MAX_EMBALAGENS, { message: `quantidade: até ${MAX_EMBALAGENS.toLocaleString('pt-BR')}.` })
  quantidade!: number;

  @IsString({ message: 'unidade: a medida que a tela mostrou.' })
  @Length(1, 60, { message: 'unidade: a medida que a tela mostrou.' })
  unidade!: string;

  @IsArray({ message: 'fornecedores: a lista de quem recebe.' })
  @ArrayMinSize(1, { message: 'fornecedores: escolha ao menos um.' })
  @ArrayMaxSize(MAX_COM, { message: `fornecedores: até ${MAX_COM}.` })
  @ArrayUnique({ message: 'fornecedores: cada um uma vez só.' })
  @IsUUID('loose', { each: true, message: 'fornecedores: cada um vem pelo id dele.' })
  fornecedores!: string[];

  @IsUUID('loose', { message: 'chave: um identificador deste toque.' })
  chave!: string;
}

export class LerRespostaDto {
  @IsOptional()
  @IsString({ message: 'texto: o que ele escreveu.' })
  @MaxLength(4000, { message: 'texto: até 4.000 letras.' })
  texto?: string;
}

export class PropostaDto extends ComVersao {
  @IsInt({ message: 'precoCentavos: o preço, em centavos.' })
  @Min(1, { message: 'precoCentavos: acima de zero.' })
  @Max(100_000_000, { message: 'precoCentavos: até R$ 1.000.000,00.' })
  precoCentavos!: number;

  @IsString({ message: 'unidade: de que é o preço ("kg", "caixa").' })
  @Length(1, 60, { message: 'unidade: de 1 a 60 letras.' })
  @Matches(/\S/, { message: 'unidade: de que é o preço ("kg", "caixa").' })
  unidade!: string;

  @ValidateIf((d: PropostaDto) => d.traz !== null)
  @IsNumber(TRES_CASAS, { message: 'traz: quanto vem dentro da embalagem, com até três casas, ou nulo.' })
  @Min(0.001, { message: 'traz: acima de zero.' })
  @Max(MAX_EMBALAGENS, { message: `traz: até ${MAX_EMBALAGENS.toLocaleString('pt-BR')}.` })
  traz!: number | null;

  @ValidateIf((d: PropostaDto) => d.freteCentavos !== null)
  @IsInt({ message: 'freteCentavos: o frete em centavos; zero, sem frete; nulo, ele não disse.' })
  @Min(0, { message: 'freteCentavos: de zero para cima.' })
  @Max(10_000_000, { message: 'freteCentavos: até R$ 100.000,00.' })
  freteCentavos!: number | null;

  @ValidateIf((d: PropostaDto) => d.chegaEm !== null)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'chegaEm: o dia no formato AAAA-MM-DD, ou nulo.' })
  chegaEm!: string | null;

  @ValidateIf((d: PropostaDto) => d.pagaDias !== null)
  @IsInt({ message: 'pagaDias: quantos dias depois da entrega; zero, à vista; nulo, ele não disse.' })
  @Min(0, { message: 'pagaDias: de zero para cima.' })
  @Max(180, { message: 'pagaDias: até 180.' })
  pagaDias!: number | null;

  @IsOptional()
  @IsString({ message: 'texto: o que ele escreveu.' })
  @MaxLength(4000, { message: 'texto: até 4.000 letras.' })
  texto?: string;
}

export class PedirComDto extends ComVersao {
  @IsUUID('loose', { message: 'rascunhoId: o texto do fornecedor escolhido.' })
  rascunhoId!: string;
}

export class EncerrarDto extends ComVersao {}
