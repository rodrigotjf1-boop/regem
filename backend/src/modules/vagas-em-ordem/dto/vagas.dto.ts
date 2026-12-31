import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, registerDecorator, ValidateIf,
} from 'class-validator';
import { ehDia } from '../../../common/regras-escala';
import * as cozinha from '../../cozinha/dto/cozinha.dto';
import { DIAS } from '../../vagas/vagas';
import { LETRAS_DO_RECADO, MAIS_CONVITES_POR_VEZ } from '../convites.service';
import { LETRAS_DO_TEXTO } from '../texto-da-vaga';
import { exigirDisponivel } from '../vagas-em-ordem.comum';
import { DIAS_SEM_RESPOSTA, LEMBRETES, MAIS_HORARIOS_POR_VEZ, PESOS, type Lembrete, type Peso } from '../vagas.contas';

// AS PORTAS DAS VAGAS EM ORDEM — V100 e V158: a consulta e o corpo chegam crus e são conferidos pela classe, com o campo de fora recusado: 400 com
// o nome dele, nada lido nem gravado, nem PIN gasto. Desligada, a resposta é sempre a mesma (409 `VAGAS_EM_ORDEM_INDISPONIVEL`), sem dizer se o
// pedido estava certo. Que loja a pessoa alcança, o que mudou no meio tempo e o que a lei não deixa são do serviço.
//
// Quem manda é sempre Pessoas › Candidatos, menos as três do link, que são da página `/h/<código>`.
//
// | Rota (/vagas/em-ordem…)          | Campo              | Regra                                                          |
// |----------------------------------|--------------------|----------------------------------------------------------------|
// | GET  (a tela)                    | (nenhum)           |                                                                |
// | GET  /fichas/:id                 | vaga               | uuid: a conta é a desta vaga                                   |
// | POST /vagas                      | lojaId             | uuid                                                           |
// |                                  | funcao             | o código dela na Página de vagas                               |
// |                                  | dias               | 1 a 7 de seg, ter, qua, qui, sex, sab, dom                     |
// |                                  | entrada, saida     | HH:MM                                                          |
// | POST /vagas/:id                  | versao             | a da tela: mudou no meio tempo, 409                            |
// |                                  | dias, entrada, saida | como acima                                                   |
// | POST /vagas/:id/fechar           | versao             | como acima                                                     |
// | GET  /vagas/:id/texto            | (nenhum)           |                                                                |
// | POST /vagas/:id/texto            | versao, texto      | até 1.200 letras; vazio volta o pronto                         |
// | GET  /vagas/:id/convite          | mudar?             | "sim": o texto para quem já tinha horário                      |
// | POST /vagas/:id/convidar         | pedido             | uuid do toque: repetido, devolve o que já fez                  |
// |                                  | candidatoIds       | 1 a 20 uuids, sem repetir                                      |
// |                                  | mudar?             | true: troca o horário de quem já tinha                         |
// |                                  | mensagem?          | 10 a 600 letras; ausente = a pronta                            |
// | POST /vagas/:id/responder        | pedido, candidatoId | uuids                                                         |
// |                                  | texto?             | 2 a 600 letras; ausente = o pronto                             |
// |                                  | aMao?              | true: a pessoa da loja mandou do WhatsApp dela                 |
// | POST /convites/:id/link, /mandei | (nenhum)           |                                                                |
// | POST /horarios                   | lojaId, dia        | uuid; AAAA-MM-DD                                               |
// |                                  | aPartir, quantas   | HH:MM; 1 a 8 conversas de meia hora                            |
// | POST /horarios/:id/tirar         | (nenhum)           |                                                                |
// | POST /ajustes                    | versao             | a da tela; 0 quando ninguém mexeu ainda                        |
// |                                  | peso?, diasSemResposta?, lembrete? | cada um com o valor da opção                   |
// | GET  /vagas/:id/banco            | (nenhum)           |                                                                |
// | POST /vagas/:id/banco            | pessoas            | quantas a tela mostrou: mudou, 409                             |
// |                                  | frase, pin         | "enviar" e o número de pessoas; o PIN de aprovação             |
// | GET  /publico/entrevista/:codigo | (nenhum)           |                                                                |
// | POST /publico/entrevista/:codigo | horarioId          | uuid                                                           |
// | POST …/:codigo/nao-posso         | (nenhum)           |                                                                |

export function lerPelaPorta<T extends object>(Classe: new () => T, corpo: unknown): T {
  exigirDisponivel();
  return cozinha.lerPelaPorta(Classe, corpo);
}
export function semCampos(corpo: unknown): void {
  exigirDisponivel();
  cozinha.semCampos(corpo);
}
export function idDaRota(id: string): string {
  exigirDisponivel();
  return cozinha.idDaRota(id);
}

const SeVier = () => ValidateIf((_o, v) => v !== undefined);
const DA_TELA = { message: 'versao: a que a tela mostrou.' };
const DO_TOQUE = { message: 'pedido: o toque vem com o id dele.' };
const A_LOJA = { message: 'lojaId: a loja vem pelo id dela.' };
const A_FUNCAO = { message: 'funcao: o código da função na Página de vagas.' };
const OS_DIAS = { message: `dias: um ou mais de ${DIAS.join(', ')}.` };
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const hora = (campo: string) => ({ message: `${campo}: use HH:MM.` });
const quantasLetras = (campo: string, de: number, ate: number) => ({ message: `${campo}: de ${de} a ${ate} letras.` });
const MENSAGEM = quantasLetras('mensagem', 10, LETRAS_DO_RECADO);
const RECADO = quantasLetras('texto', 2, LETRAS_DO_RECADO);
const PESSOAS = { message: 'pessoas: quantas a tela mostrou.' };
const FRASE = { message: 'frase: escreva "enviar" e o número de pessoas.' };
const QUANTAS = { message: `quantas: de 1 a ${MAIS_HORARIOS_POR_VEZ} conversas.` };

/** Um dia que existe no calendário (V158). */
const UmDia = () => (alvo: object, campo: string) =>
  registerDecorator({
    name: 'umDia', target: alvo.constructor, propertyName: campo, options: { message: `${campo}: um dia que existe, no formato AAAA-MM-DD.` },
    validator: { validate: (v: unknown) => typeof v === 'string' && ehDia(v) },
  });

export class VagaDaFichaDto {
  @IsUUID('loose', { message: 'vaga: a vaga vem pelo id dela.' }) vaga!: string;
}
export class VersaoDto {
  @IsInt(DA_TELA) @Min(1, DA_TELA) versao!: number;
}
export class HorarioDaVagaDto {
  @IsArray(OS_DIAS) @ArrayMinSize(1, OS_DIAS) @ArrayMaxSize(7, OS_DIAS) @ArrayUnique(OS_DIAS) @IsIn([...DIAS], { each: true, ...OS_DIAS }) dias!: string[];
  @Matches(HORA, hora('entrada')) entrada!: string;
  @Matches(HORA, hora('saida')) saida!: string;
}
export class AbrirVagaDto extends HorarioDaVagaDto {
  @IsUUID('loose', A_LOJA) lojaId!: string;
  @IsString(A_FUNCAO) @MinLength(1, A_FUNCAO) @MaxLength(60, A_FUNCAO) funcao!: string;
}
export class MudarVagaDto extends HorarioDaVagaDto {
  @IsInt(DA_TELA) @Min(1, DA_TELA) versao!: number;
}
export class TextoDaVagaDto extends VersaoDto {
  @IsString({ message: 'texto: o da vaga.' }) @MaxLength(LETRAS_DO_TEXTO, { message: `texto: até ${LETRAS_DO_TEXTO} letras.` }) texto!: string;
}
export class PrepararConviteDto {
  @SeVier() @IsIn(['sim'], { message: 'mudar: "sim", ou nada.' }) mudar?: 'sim';
}
export class ConvidarDto {
  @IsUUID('loose', DO_TOQUE) pedido!: string;
  @IsArray({ message: 'candidatoIds: quem vai ser convidado.' })
  @ArrayMinSize(1, { message: 'candidatoIds: escolha pelo menos uma pessoa.' })
  @ArrayMaxSize(MAIS_CONVITES_POR_VEZ, { message: `candidatoIds: até ${MAIS_CONVITES_POR_VEZ} pessoas por vez.` })
  @ArrayUnique({ message: 'candidatoIds: cada pessoa uma vez só.' })
  @IsUUID('loose', { each: true, message: 'candidatoIds: cada pessoa vem pelo id dela.' })
  candidatoIds!: string[];
  @SeVier() @IsBoolean({ message: 'mudar: true ou false.' }) mudar?: boolean;
  @SeVier() @IsString(MENSAGEM) @MinLength(10, MENSAGEM) @MaxLength(LETRAS_DO_RECADO, MENSAGEM) mensagem?: string;
}
export class ResponderDto {
  @IsUUID('loose', DO_TOQUE) pedido!: string;
  @IsUUID('loose', { message: 'candidatoId: a pessoa vem pelo id dela.' }) candidatoId!: string;
  @SeVier() @IsString(RECADO) @MinLength(2, RECADO) @MaxLength(LETRAS_DO_RECADO, RECADO) texto?: string;
  @SeVier() @IsBoolean({ message: 'aMao: true ou false.' }) aMao?: boolean;
}
export class AbrirHorariosDto {
  @IsUUID('loose', A_LOJA) lojaId!: string;
  @UmDia() dia!: string;
  @Matches(HORA, hora('aPartir')) aPartir!: string;
  @IsInt(QUANTAS) @Min(1, QUANTAS) @Max(MAIS_HORARIOS_POR_VEZ, QUANTAS) quantas!: number;
}
export class AjustesDasVagasDto {
  // Zero: a empresa ainda está com os ajustes de fábrica.
  @IsInt(DA_TELA) @Min(0, DA_TELA) versao!: number;
  @SeVier() @IsIn([...PESOS], { message: `peso: ${PESOS.join(', ')}.` }) peso?: Peso;
  @SeVier() @IsIn([...DIAS_SEM_RESPOSTA], { message: `diasSemResposta: ${DIAS_SEM_RESPOSTA.join(', ')}.` }) diasSemResposta?: number;
  @SeVier() @IsIn([...LEMBRETES], { message: `lembrete: ${LEMBRETES.join(', ')}.` }) lembrete?: Lembrete;
}
export class AvisarOBancoDto {
  @IsInt(PESSOAS) @Min(1, PESSOAS) @Max(100_000, PESSOAS) pessoas!: number;
  @IsString(FRASE) @MaxLength(40, FRASE) frase!: string;
  @IsString({ message: 'pin: digite o PIN de aprovação.' }) pin!: string;
}
/** A página do link confere o corpo sem dizer se o recurso está ligado: a resposta de link que não vale é uma só. */
export class EscolherHorarioDto {
  @IsUUID('loose', { message: 'horarioId: o horário vem pelo id dele.' }) horarioId!: string;
}
