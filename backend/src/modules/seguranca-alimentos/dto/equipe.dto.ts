import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsNumber, IsObject, IsString, IsUUID, Matches, Max, MaxLength, Min, registerDecorator, ValidateIf,
} from 'class-validator';
import { ehDia } from '../../../common/regras-escala';
import { falaDeSaude } from '../../saude-trabalho/so-datas';
import { QUEM_CHAMA, type QuemChama } from '../caso-contas';
import { MESES_DO_TREINO, type MesesDoTreino } from '../equipe-contas';

// AS PORTAS DA EQUIPE E DOS PROCEDIMENTOS (fase S3) — V100 e V158: o corpo e a consulta chegam crus e são conferidos pela classe, com o campo
// de fora recusado: 400 com o nome dele, nada lido nem gravado, nem PIN gasto. Que loja a pessoa alcança e o que mudou no meio tempo são do
// serviço. Quem manda cada campo é a aba "Equipe e procedimentos" (Checklist & registros) e Configurações › Cozinha e alimentos.
//
// NENHUM CAMPO DAQUI É LUGAR DE ESCREVER SOBRE A SAÚDE DE ALGUÉM. "Tirar da comida" não tem motivo, e a escola do curso passa por
// `falaDeSaude`. O texto dos procedimentos fala da cozinha, nunca de uma pessoa.
//
// | Rota (/seguranca-alimentos…)        | Quem manda                    | Campo          | Regra                                              |
// |-------------------------------------|-------------------------------|----------------|----------------------------------------------------|
// | (todas as de baixo, salvo a nota)   | a loja que a tela mostra      | lojaId         | uuid; nas de ler, opcional                         |
// | GET  /equipe, /pessoas/:id          | a aba e a gaveta              |                |                                                    |
// | GET  /cartaz.pdf, /pasta.pdf        | "Imprimir", "Abrir a pasta"   |                |                                                    |
// | POST /pessoas/:id/curso             | "Guardar", em Anotar o curso  | dia            | AAAA-MM-DD, até hoje                               |
// |                                     |                               | horas          | maior que 0, até 999, com uma casa                 |
// |                                     |                               | certificado    | "sim" ou "nao"                                     |
// |                                     |                               | escola?        | 2 a 80 letras, um nome                             |
// |                                     |                               | versao, pedido | a que a gaveta mostrou; um código novo por toque   |
// | POST /cursos/ler (com o arquivo)    | a foto, em Anotar o curso     | file           | uma foto ou um PDF, até 8 MB; nada é gravado       |
// | POST /cursos/:id/desfazer           | "Desfazer"                    | versao         | a que a gaveta mostrou                             |
// | POST /pessoas/:id/fora-da-comida    | "Tirar da comida hoje"        | pedido         | um código novo por toque. Sem motivo, de propósito |
// | POST /pessoas/:id/voltou            | "Voltou para a comida"        | fora           | uuid da linha que a gaveta mostrou                 |
// | POST /cursos/mandar                 | "Mandar", em Mandar o curso   | pessoas        | 1 a 50 uuids                                       |
// |                                     |                               | onde           | o endereço do curso, http(s), até 300              |
// |                                     |                               | prazo          | AAAA-MM-DD, de hoje a um ano                       |
// |                                     |                               | pedido         | um código novo por toque                           |
// | GET  /procedimentos/:peca           | a gaveta                      |                |                                                    |
// | POST /procedimentos/:peca/respostas | "Responder"                   | respostas      | { chave da pergunta: texto até 400 }               |
// |                                     |                               | versao         | a que a gaveta mostrou                             |
// | POST /procedimentos/:peca/texto     | "Guardar o texto"             | texto          | as seis partes, ou nulo: volta o pronto            |
// |                                     |                               | versao         | a que a gaveta mostrou                             |
// | POST /procedimentos/:peca/assinar   | "Assinar"                     | versao, pin    | a do texto que a pessoa leu; o PIN de aprovação    |
// |                                     |                               | pedido         | um código novo por toque                           |
// | POST /procedimentos/:peca/mandar    | "Mandar para quem falta"      | pedido         | um código novo por toque                           |
// | POST /pias                          | "Guardar", em Outra pia       | nome           | 2 a 60 letras                                      |
// | POST /pias/:id                      | "Guardar", no nome            | nome, versao   |                                                    |
// | POST /pias/:id/foto                 | a câmera                      | fotoRef        | o endereço que o envio da foto devolveu            |
// |                                     |                               | versao         | a que a tela mostrou                               |
// | POST /pias/:id/tirar                | "Tirar da lista"              | versao         |                                                    |
// | POST /funcoes (sem a loja)          | "Guardar", em Escolher        | funcoes        | 1 a 200 { id, mexe: "sim" ou "nao" }: só as que    |
// |                                     |                               |                | mudaram, as outras ficam como estão                |
// | GET  /ajustes                       | os ajustes                    |                |                                                    |
// | POST /ajustes                       | "Salvar", nos ajustes         | versao         | a que a tela mostrou                               |
// |                                     |                               | responsavelId? | uuid, ou nulo                                      |
// |                                     |                               | repetir?       | 6, 12 ou 24                                        |
// |                                     |                               | cursoOnde?     | o endereço do curso, ou nulo                       |
// |                                     |                               | lerAnvisa?     | sim ou não                                         |
// |                                     |                               | quemChama?     | gerente, presidente ou os_dois                     |
// | POST /para-mim/li (sem a loja)      | "Li e entendi", em Tarefas    | documento      | uuid do que a pessoa leu                           |
// |                                     |                               | versao         | o número da versão que ela leu                     |

export const SeVier = (): PropertyDecorator => ValidateIf((_o, v) => v !== undefined);
const SeNaoForNulo = (): PropertyDecorator => ValidateIf((_o, v) => v !== undefined && v !== null);
const regra = (name: string, message: string, validate: (v: unknown) => boolean): PropertyDecorator => (alvo, campo) =>
  registerDecorator({ name, target: alvo.constructor, propertyName: String(campo), options: { message: `${String(campo)}: ${message}` }, validator: { validate } });

/** Um dia que existe no calendário (o `Date.parse` aceita 30/02). */
export const Dia = (): PropertyDecorator => regra('dia', 'um dia que existe, no formato AAAA-MM-DD.', (v) => typeof v === 'string' && ehDia(v));
/** Um nome curto, sem quebra de linha nem endereço, e que não fala da saúde de ninguém: nem do que tira uma pessoa da comida por um dia. */
const DE_NOME = /^[\p{L}\p{M}\d][\p{L}\p{M}\d .,'’&/()ºª-]*$/u;
const TIRA_DA_COMIDA = /(?<!\p{L})(?:grip|resfri|febr|toss|ferid|machuc|vomit|vômit|diarr|viros|enjo|mal[ -]estar|dor de)/iu;
export const ehNome = (v: unknown, menor: number, maior: number): v is string =>
  typeof v === 'string' && v === v.trim() && v.length >= menor && v.length <= maior && DE_NOME.test(v) && falaDeSaude(v) === null && !TIRA_DA_COMIDA.test(v);
export const Nome = (menor: number, maior: number): PropertyDecorator => regra('nome', `de ${menor} a ${maior} letras, só o nome.`, (v) => ehNome(v, menor, maior));
export const Versao = (): PropertyDecorator => Matches(/^[0-9a-f]{24}$/, { message: 'versao: a que a tela mostrou.' });
export const Pedido = (): PropertyDecorator => IsUUID('loose', { message: 'pedido: um código novo a cada toque.' });

export class DaLojaDto {
  @IsUUID('loose', { message: 'lojaId: a loja vem pelo id dela.' }) lojaId!: string;
}
/** A consulta das rotas de ler. Sem a loja, a primeira das que a pessoa vê. */
export class LerDaLojaDto {
  @SeVier() @IsUUID('loose', { message: 'lojaId: a loja vem pelo id dela.' }) lojaId?: string;
}

export class CursoDto extends DaLojaDto {
  @Dia() dia!: string;
  @IsNumber({ maxDecimalPlaces: 1 }, { message: 'horas: um número, com até uma casa.' }) @Min(0.5, { message: 'horas: meia hora ou mais.' }) @Max(999, { message: 'horas: até 999.' }) horas!: number;
  @IsIn(['sim', 'nao'], { message: 'certificado: "sim" ou "nao".' }) certificado!: 'sim' | 'nao';
  @SeVier() @Nome(2, 80) escola?: string;
  @Versao() versao!: string;
  @Pedido() pedido!: string;
}
export class ComVersaoDto extends DaLojaDto {
  @Versao() versao!: string;
}
export class ComPedidoDto extends DaLojaDto {
  @Pedido() pedido!: string;
}
export class VoltouDto extends DaLojaDto {
  @IsUUID('loose', { message: 'fora: a linha que a gaveta mostrou.' }) fora!: string;
}
export class MandarCursoDto extends ComPedidoDto {
  @IsArray({ message: 'pessoas: a lista de quem recebe.' })
  @ArrayMinSize(1, { message: 'pessoas: escolha alguém.' })
  @ArrayMaxSize(50, { message: 'pessoas: até 50 por vez.' })
  @ArrayUnique((v) => String(v).toLowerCase(), { message: 'pessoas: cada uma uma vez só.' })
  @IsUUID('loose', { each: true, message: 'pessoas: cada uma vem pelo id dela.' })
  pessoas!: string[];
  @IsString({ message: 'onde: o endereço do curso.' }) @MaxLength(300, { message: 'onde: até 300 letras.' }) onde!: string;
  @Dia() prazo!: string;
}

export class RespostasDto extends ComVersaoDto {
  /** Conferidas pelas perguntas da peça (`lerRespostas`). */
  @IsObject({ message: 'respostas: a resposta de cada pergunta.' }) respostas!: Record<string, unknown>;
}
export class TextoDto extends ComVersaoDto {
  /** Conferido parte por parte (`lerTextoMudado`). Nulo: volta o texto pronto. */
  @ValidateIf((_o, v) => v !== null) @IsArray({ message: 'texto: as partes do texto, ou nulo.' }) texto!: unknown[] | null;
}
export class AssinarDto extends ComVersaoDto {
  @IsString({ message: 'pin: digite o PIN de aprovação.' }) pin!: string;
  @Pedido() pedido!: string;
}

export class PiaNovaDto extends DaLojaDto {
  @Nome(2, 60) nome!: string;
}
export class PiaMudadaDto extends ComVersaoDto {
  @Nome(2, 60) nome!: string;
}
export class FotoDaPiaDto extends ComVersaoDto {
  @IsString({ message: 'fotoRef: a foto vem pelo endereço dela.' }) @MaxLength(500, { message: 'fotoRef: endereço comprido demais.' }) fotoRef!: string;
}

/** Uma linha de "Escolher as funções", conferida à parte (`cadaUma`): o campo de fora volta com o nome. */
export class FuncaoRespondidaDto {
  @IsUUID('loose', { message: 'id: a função vem pelo id dela.' }) id!: string;
  @IsIn(['sim', 'nao'], { message: 'mexe: "sim" ou "nao".' }) mexe!: 'sim' | 'nao';
}
export class FuncoesDto {
  @IsArray({ message: 'funcoes: a lista das funções.' })
  @ArrayMinSize(1, { message: 'funcoes: escolha uma.' })
  @ArrayMaxSize(200, { message: 'funcoes: até 200.' })
  funcoes!: unknown[];
}

export class AjustesDaLojaDto extends ComVersaoDto {
  @SeNaoForNulo() @IsUUID('loose', { message: 'responsavelId: quem responde vem pelo id, ou nulo.' }) responsavelId?: string | null;
  @SeVier() @IsIn([...MESES_DO_TREINO], { message: `repetir: ${MESES_DO_TREINO.join(', ')}.` }) repetir?: MesesDoTreino;
  @SeNaoForNulo() @IsString({ message: 'cursoOnde: o endereço do curso, ou nulo.' }) @MaxLength(300, { message: 'cursoOnde: até 300 letras.' }) cursoOnde?: string | null;
  @SeVier() @IsBoolean({ message: 'lerAnvisa: true ou false.' }) lerAnvisa?: boolean;
  @SeVier() @IsIn([...QUEM_CHAMA], { message: `quemChama: ${QUEM_CHAMA.join(', ')}.` }) quemChama?: QuemChama;
}

export class LiDto {
  @IsUUID('loose', { message: 'documento: o que a pessoa leu.' }) documento!: string;
  @IsNumber({ maxDecimalPlaces: 0 }, { message: 'versao: o número da versão.' }) @Min(1, { message: 'versao: de 1 em diante.' }) versao!: number;
}
