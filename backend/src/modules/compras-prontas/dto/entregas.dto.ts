import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { ComVersao } from './compras-prontas.dto';

// AS PORTAS DO QUE CHEGOU DIFERENTE (fase F4), conferidas como as outras (`compras-prontas.dto.ts`): o campo de fora é recusado pelo nome.
//
// | Rota (sob /compras-prontas)          | Quem manda                          | Campo         | Regra                                                 |
// |--------------------------------------|-------------------------------------|---------------|-------------------------------------------------------|
// | (todas)                              |                                     | versao        | a que a tela mostrou                                  |
// | POST /diferencas/:id/conferir        | as perguntas da gaveta, uma por vez | notaIgual?    | pedido ou chegou                                      |
// |                                      |                                     | paraTodas?    | com notaIgual: vale para as outras desta entrega      |
// |                                      |                                     | nota?         | { n, em }: quanto a nota cobrou                       |
// |                                      |                                     | naoServe?     | { n, em }: quantas não servem; zero = tudo serve      |
// |                                      |                                     | preco?        | { centavos, em }: como está na nota                   |
// |                                      |                                     | fornecedorId? | de quem veio                                          |
// | POST /diferencas/:id/foto            | "Pôr a foto" e "Trocar a foto"      | foto          | a que esta empresa enviou                             |
// | POST /diferencas/:id/falo            | "Eu falo com ele"                   |               |                                                       |
// | POST /diferencas/:id/resposta        | o que a resposta dele vale          | diz           | desconto (nesta conta) ou proxima (entrega)           |
// |                                      |                                     | em?           | qual das respostas que chegaram ao Regem              |
// |                                      |                                     | texto?, dia?  | a que ele mandou por fora: o que escreveu, e o dia    |
// |                                      |                                     | paraTodas?    | vale para as outras da mesma mensagem                 |
// | POST /diferencas/:id/acertar         | "Já acertei"                        | texto?        | como foi, até 300 letras                              |
// | POST /diferencas/:id/reabrir         | "Abrir de novo"                     |               |                                                       |
// | POST /diferencas/:id/abater          | "Abater com o PIN"                  | contaId, contaVersao | a conta, como a tela a mostrou                 |
// |                                      |                                     | pin?          | o de aprovação                                        |
// | POST /diferencas/:id/desfazer-abate  | "Desfazer"                          | pin?          | o de aprovação                                        |

/** Folga larga: o que passa disto é dedo a mais no teclado. */
const MAX_QUANTIDADE = 1_000_000;
const MAX_CENTAVOS = 100_000_000;
const EM = { message: 'em: embalagem ou unidade.' };
/** O campo pode não vir; vindo, tem de estar certo (o nulo não passa por vazio). */
const SeVier = (campo: string): PropertyDecorator => ValidateIf((d: Record<string, unknown>) => d[campo] !== undefined);

class QuantidadeDto {
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 3 }, { message: 'n: um número, com até três casas.' })
  @Min(0, { message: 'n: de zero para cima.' })
  @Max(MAX_QUANTIDADE, { message: `n: até ${MAX_QUANTIDADE.toLocaleString('pt-BR')}.` })
  n!: number;

  @IsIn(['embalagem', 'unidade'], EM)
  em!: 'embalagem' | 'unidade';
}

class PrecoDto {
  @IsInt({ message: 'centavos: o preço em centavos.' })
  @Min(1, { message: 'centavos: maior que zero.' })
  @Max(MAX_CENTAVOS, { message: 'centavos: confira o preço.' })
  centavos!: number;

  @IsIn(['embalagem', 'unidade'], EM)
  em!: 'embalagem' | 'unidade';
}

export class ConferirDto extends ComVersao {
  @SeVier('notaIgual')
  @IsIn(['pedido', 'chegou'], { message: 'notaIgual: pedido ou chegou.' })
  notaIgual?: 'pedido' | 'chegou';

  @SeVier('paraTodas')
  @IsBoolean({ message: 'paraTodas: sim ou não.' })
  paraTodas?: boolean;

  @SeVier('nota')
  @IsObject({ message: 'nota: a quantidade e em que medida.' })
  @ValidateNested()
  @Type(() => QuantidadeDto)
  nota?: QuantidadeDto;

  @SeVier('naoServe')
  @IsObject({ message: 'naoServe: a quantidade e em que medida.' })
  @ValidateNested()
  @Type(() => QuantidadeDto)
  naoServe?: QuantidadeDto;

  @SeVier('preco')
  @IsObject({ message: 'preco: os centavos e em que medida.' })
  @ValidateNested()
  @Type(() => PrecoDto)
  preco?: PrecoDto;

  @SeVier('fornecedorId')
  @IsUUID('loose', { message: 'fornecedorId: o fornecedor vem pelo id dele.' })
  fornecedorId?: string;
}

export class FotoDto extends ComVersao {
  @IsString({ message: 'foto: a foto enviada pelo Regem.' })
  @Length(1, 500, { message: 'foto: a foto enviada pelo Regem.' })
  foto!: string;
}

export class SoAVersaoDto extends ComVersao {}

export class RespostaDeleDto extends ComVersao {
  @IsIn(['desconto', 'proxima'], { message: 'diz: desconto ou proxima.' })
  diz!: 'desconto' | 'proxima';

  @SeVier('em')
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, { message: 'em: a resposta, como a tela a mostrou.' })
  em?: string;

  @SeVier('texto')
  @IsString({ message: 'texto: o que ele escreveu.' })
  @Length(3, 4000, { message: 'texto: de 3 a 4.000 letras.' })
  texto?: string;

  @SeVier('dia')
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dia: o dia em que ele escreveu, no formato AAAA-MM-DD.' })
  dia?: string;

  @SeVier('paraTodas')
  @IsBoolean({ message: 'paraTodas: sim ou não.' })
  paraTodas?: boolean;
}

export class AcertarDto extends ComVersao {
  @IsOptional()
  @IsString({ message: 'texto: como foi o acerto.' })
  @MaxLength(300, { message: 'texto: até 300 letras.' })
  texto?: string;
}

class ComPin extends ComVersao {
  @IsOptional()
  @IsString({ message: 'pin: o PIN de aprovação.' })
  @MaxLength(12, { message: 'pin: o PIN de aprovação.' })
  pin?: string;
}

export class AbaterDto extends ComPin {
  @IsUUID('loose', { message: 'contaId: a conta escolhida.' })
  contaId!: string;

  @IsString({ message: 'contaVersao: a que a tela mostrou.' })
  @Length(1, 60, { message: 'contaVersao: a que a tela mostrou.' })
  contaVersao!: string;
}

export class DesfazerAbateDto extends ComPin {}
