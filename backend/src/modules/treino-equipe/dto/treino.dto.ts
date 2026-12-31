import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import * as cozinha from '../../cozinha/dto/cozinha.dto';
import { DaLojaDto, DaTela, LerDaLojaDto, SeVier, SimOuNao, Texto, Versao } from '../../regras-do-salao/dto/salao.dto';
import { ORIGENS, type Origem } from '../procedimentos-da-casa';
import { exigirTreino } from '../treino.comum';

// AS PORTAS DOS TREINOS (fase ST3) — V100 e V158: o corpo e a consulta chegam crus e são conferidos pela classe, com o campo de fora recusado:
// 400 com o nome dele, nada lido nem gravado. O tamanho de cada parte da aula, com a frase do que arrumar, é de `lerATexto`: aqui só fica o
// limite de cima. Quem manda cada campo é Checklist & registros › Treinos.
//
// | Rota (/treino-equipe…)              | Quem manda                       | Campo                | Regra                                            |
// |-------------------------------------|----------------------------------|----------------------|--------------------------------------------------|
// | (todas as de gravar)                | a loja que a tela mostra         | lojaId               | uuid                                             |
// | GET  /                              | a aba                            | (nenhum)             |                                                  |
// | GET  /procedimentos                 | "Nova aula"                      | lojaId               | uuid                                             |
// | GET  /aulas/:id                     | a gaveta                         | lojaId               | uuid                                             |
// | POST /aulas                         | "Fazer a aula", em Nova aula     | id                   | uuid criado pela tela: a mesma tentativa         |
// |                                     |                                  | origem               | cozinha, documento ou guia                       |
// |                                     |                                  | procedimentoId       | 1 a 60 letras, o que a lista mostrou             |
// | POST /aulas/:id/texto               | "Guardar", em Mudar o texto      | nome … passoCerto?   | os da aula; o passo é a posição dele             |
// |                                     |                                  | versao               | a que a gaveta mostrou                           |
// | POST /aulas/:id/escrever            | "Escrever a aula"                | versao               |                                                  |
// | POST /aulas/:id/mandar              | "Mandar", "Mandar de novo"       | versao, marca        | as que a gaveta mostrou                          |
// |                                     |                                  | pessoas              | 1 a 300 uuid                                     |
// |                                     |                                  | novos                | sim ou não                                       |
// |                                     |                                  | mesmoAssim?          | sim: ela leu o que não está no procedimento      |
// | POST /aulas/:id/lembrar             | "Lembrar quem falta"             |                      |                                                  |
// | POST /aulas/:id/tirar               | "Tirar a aula"                   | versao               |                                                  |
// | GET  /ajustes                       | os ajustes                       | lojaId?              | uuid                                             |
// | POST /ajustes (só o presidente)     | "Salvar", nos ajustes            | versao               | a que a tela mostrou                             |
// |                                     |                                  | porSemana?           | 1, 2 ou 3                                        |
// |                                     |                                  | porErro?             | 3, 5 ou 8                                        |
// | GET  /para-mim                      | Tarefas e Mural, de cada um      | (nenhum)             |                                                  |
// | POST /para-mim/responder            | a resposta tocada                | aulaId               | uuid                                             |
// |                                     |                                  | resposta             | o texto da resposta, até 60 letras               |

export function lerPelaPorta<T extends object>(Classe: new () => T, corpo: unknown): T {
  exigirTreino();
  return cozinha.lerPelaPorta(Classe, corpo);
}
export function semCampos(corpo: unknown): void {
  exigirTreino();
  cozinha.semCampos(corpo);
}
export function idDaRota(id: string): string {
  exigirTreino();
  return cozinha.idDaRota(id);
}
export { DaLojaDto, LerDaLojaDto };

class NaVersaoDto extends DaLojaDto {
  @Versao() versao!: number;
}
export class EscreverDto extends NaVersaoDto {}
export class TirarDto extends NaVersaoDto {}

export class AulaNovaDto extends DaLojaDto {
  @DaTela() id!: string;
  @IsIn(ORIGENS, { message: 'origem: cozinha, documento ou guia.' }) origem!: Origem;
  @Texto(1, 60) procedimentoId!: string;
}

const Frase = (campo: string, maior: number): PropertyDecorator => (alvo, nome) => {
  IsString({ message: `${campo}: em texto.` })(alvo, nome);
  MaxLength(maior, { message: `${campo}: comprido demais.` })(alvo, nome);
};
const Frases = (campo: string, quantas: number, maior: number): PropertyDecorator => (alvo, nome) => {
  IsArray({ message: `${campo}: uma lista de frases.` })(alvo, nome);
  ArrayMaxSize(quantas, { message: `${campo}: são no máximo ${quantas}.` })(alvo, nome);
  IsString({ each: true, message: `${campo}: cada uma em texto.` })(alvo, nome);
  MaxLength(maior, { each: true, message: `${campo}: comprido demais.` })(alvo, nome);
};
export class TextoDaAulaDto extends NaVersaoDto {
  @Frase('nome', 300) nome!: string;
  @Frases('passos', 20, 1000) passos!: string[];
  @Frase('pergunta', 500) pergunta!: string;
  @Frase('certa', 300) certa!: string;
  @Frases('erradas', 2, 300) erradas!: string[];
  @SeVier() @IsInt({ message: 'passoCerto: a posição do passo.' }) @Min(0, { message: 'passoCerto: a posição do passo.' }) @Max(19, { message: 'passoCerto: a posição do passo.' }) passoCerto?: number;
}

export class MandarDto extends NaVersaoDto {
  @Matches(/^[0-9a-f]{40}$/, { message: 'marca: a do procedimento que a tela mostrou.' }) marca!: string;
  @IsArray({ message: 'pessoas: uma lista.' })
  @ArrayMinSize(1, { message: 'pessoas: escolha pelo menos uma.' })
  @ArrayMaxSize(300, { message: 'pessoas: são no máximo 300.' })
  @IsUUID('loose', { each: true, message: 'pessoas: cada uma vem pelo id dela.' })
  pessoas!: string[];
  @SimOuNao() novos!: boolean;
  @SeVier() @SimOuNao() mesmoAssim?: boolean;
}

export class AjustesDoTreinoDto extends NaVersaoDto {
  @SeVier() @IsIn([1, 2, 3], { message: 'porSemana: 1, 2 ou 3.' }) porSemana?: number;
  @SeVier() @IsIn([3, 5, 8], { message: 'porErro: 3, 5 ou 8.' }) porErro?: number;
}

export class ResponderDto {
  @IsUUID('loose', { message: 'aulaId: a aula vem pelo id dela.' }) aulaId!: string;
  @Texto(1, 60) resposta!: string;
}
