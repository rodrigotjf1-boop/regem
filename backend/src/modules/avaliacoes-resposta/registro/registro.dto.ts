import { IsIn, IsInt, IsString, IsUUID, Matches, MaxLength, Min, ValidateIf } from 'class-validator';
import { NOME_DO_LUGAR_DO_REGISTRO, type LugarDoRegistro } from '../problemas/problemas.textos';
import { LUGARES_DA_ANOTADA, type LugarDaAnotada } from './registro.regras';
import type { QueMes } from './registro.service';

// AS PORTAS DO REGISTRO DO MÊS (RC4) — V100 e V158, como as das avaliações: o corpo chega cru, e o campo de fora é recusado com o nome dele. Quem
// manda é Delivery › Avaliações › Registro do mês. O que depende do dia e da loja (a data que não passou, o nome de alguém no texto) é do serviço.
//
// | Rota (/reclamacoes-do-mes…)   | Campo      | Regra                                                                          |
// |-------------------------------|------------|--------------------------------------------------------------------------------|
// | GET  (a lista)                | mes?       | este, anterior                                                                 |
// |                               | sit?       | aberta, resolvida                                                              |
// |                               | lugar?     | regem, ifood, 99food, google, reclame_aqui, consumidor, balcao, telefone,      |
// |                               |            | outro                                                                          |
// |                               | busca?     | até 60 letras                                                                  |
// |                               | limite?    | 1 a 500, em texto                                                              |
// | GET  /lista.pdf               | mes?       | como acima. O mês inteiro, sem os filtros                                      |
// | GET  /anotadas/:id            | (nenhum)   |                                                                                |
// | POST /anotadas                | tentativa  | uuid do toque: repetido, devolve a que já guardou                              |
// |                               | lojaId     | uuid                                                                           |
// |                               | lugar      | reclame_aqui, consumidor, balcao, telefone, outro                              |
// |                               | dia, hora  | AAAA-MM-DD e HH:MM, no relógio da loja                                         |
// |                               | oQue       | até 1.000 letras aqui; o serviço diz o tamanho que cabe                        |
// |                               | feito      | como acima; vazio: ainda não respondeu                                         |
// |                               | resolvida  | AAAA-MM-DD ou vazio: ainda aberta                                              |
// | POST /anotadas/:id/mudar      | versao     | a da gaveta: mudou no meio tempo, 409                                          |
// |                               | lugar, dia, hora, oQue, feito, resolvida | como acima                                       |
// | POST /anotadas/:id/tirar      | versao     |                                                                                |

const SeVier = () => ValidateIf((_o, v) => v !== undefined);
const lista = (l: readonly unknown[]): string => l.join(', ');
const LUGARES = Object.keys(NOME_DO_LUGAR_DO_REGISTRO) as LugarDoRegistro[];
const MESES: readonly QueMes[] = ['este', 'anterior'];

export class QueMesDto {
  @SeVier() @IsIn([...MESES], { message: `mes: ${lista(MESES)}.` }) mes?: QueMes;
}
export class FiltrosDoRegistroDto extends QueMesDto {
  @SeVier() @IsIn(['aberta', 'resolvida'], { message: 'sit: aberta, resolvida.' }) sit?: 'aberta' | 'resolvida';
  @SeVier() @IsIn(LUGARES, { message: `lugar: ${lista(LUGARES)}.` }) lugar?: LugarDoRegistro;
  @SeVier() @IsString({ message: 'busca: até 60 letras.' }) @MaxLength(60, { message: 'busca: até 60 letras.' }) busca?: string;
  @SeVier() @Matches(/^([1-9]\d?|[1-4]\d\d|500)$/, { message: 'limite: de 1 a 500.' }) limite?: string;
}

const DIA = { message: 'dia: o dia em que ela chegou.' };
const HORA = { message: 'hora: a hora em que ela chegou.' };
const O_QUE = { message: 'oQue: o que aconteceu, em poucas palavras.' };
const FEITO = { message: 'feito: o que a loja fez, em poucas palavras.' };
class ParaAnotarDto {
  @IsIn([...LUGARES_DA_ANOTADA], { message: `lugar: ${lista(LUGARES_DA_ANOTADA)}.` }) lugar!: LugarDaAnotada;
  @Matches(/^\d{4}-\d{2}-\d{2}$/, DIA) dia!: string;
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, HORA) hora!: string;
  @IsString(O_QUE) @MaxLength(1000, O_QUE) oQue!: string;
  @IsString(FEITO) @MaxLength(1000, FEITO) feito!: string;
  @Matches(/^(?:\d{4}-\d{2}-\d{2})?$/, { message: 'resolvida: o dia em que ficou resolvida, ou vazio.' }) resolvida!: string;
}
export class AnotarDto extends ParaAnotarDto {
  @IsUUID('loose', { message: 'tentativa: o toque vem com o id dele.' }) tentativa!: string;
  @IsUUID('loose', { message: 'lojaId: a loja vem pelo id dela.' }) lojaId!: string;
}
const VERSAO = { message: 'versao: a que a tela mostrou.' };
export class MudarAnotadaDto extends ParaAnotarDto {
  @IsInt(VERSAO) @Min(1, VERSAO) versao!: number;
}
export class TirarAnotadaDto {
  @IsInt(VERSAO) @Min(1, VERSAO) versao!: number;
}
