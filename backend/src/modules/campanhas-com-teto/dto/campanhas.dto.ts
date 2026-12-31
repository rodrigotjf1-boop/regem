import { IsIn, IsInt, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import * as cozinha from '../../cozinha/dto/cozinha.dto';
import { exigirDisponivel } from '../campanhas.comum';
import type { MotivoDoNao } from '../decidir.service';
import { LETRAS_DA_MENSAGEM } from '../proposta.montagem';

// AS PORTAS DAS CAMPANHAS COM TETO — V100 e V158: a consulta e o corpo chegam crus e são conferidos pela classe, com o campo de fora recusado:
// 400 com o nome dele, nada lido nem gravado, nem PIN gasto. Desligada, a resposta é sempre a mesma (409 `CAMPANHAS_INDISPONIVEL`), sem dizer se o
// pedido estava certo. Que loja a pessoa alcança, o que mudou no meio tempo e o que a lei não deixa são do serviço.
//
// Quem manda é sempre Delivery › Marketing: a aba "Propostas" e a aba "Resultados".
//
// | Rota (/campanhas-com-teto…)  | Campo      | Regra                                                              |
// |------------------------------|------------|--------------------------------------------------------------------|
// | GET  (a aba Propostas)       | (nenhum)   |                                                                    |
// | GET  /resultados             | (nenhum)   |                                                                    |
// | GET  /aprovacao              | (nenhum)   | que PIN a pessoa digita, com a frase secreta dela                  |
// | GET  /:id                    | (nenhum)   | a da proposta, ou a de uma campanha da aba Campanhas               |
// | POST /teto                   | versao     | a da tela: mudou no meio tempo, 409                                |
// |                              | centavos   | inteiro, de R$ 10 a R$ 100.000; null = sem teto                    |
// |                              | pin        | o de aprovação                                                     |
// | POST /ajustes                | versao     | como acima                                                         |
// |                              | porSemana? | 1, 2 ou 3                                                          |
// |                              | pctSemReceber? | 10 ou 20                                                       |
// | POST /modelo, POST /montar   | (nenhum)   |                                                                    |
// | POST /conferir               | texto      | até 2.000 letras: a tela pergunta enquanto a pessoa escreve        |
// | POST /pedir                  | pedido     | uuid do toque: vira o id da proposta                               |
// |                              | texto      | 10 a 300 letras                                                    |
// |                              | lojaId?    | uuid; ausente = a da pessoa, ou todas para o presidente            |
// | POST /:id/mandar             | pedido     | uuid do toque: repetido, devolve o que já fez                      |
// |                              | versao     | a da gaveta                                                        |
// |                              | quantos    | quantas pessoas a tela mostrou: ninguém além delas recebe          |
// |                              | frase      | "enviar" e o número da campanha                                    |
// |                              | pin        | o de aprovação                                                     |
// | POST /:id/texto              | versao, texto | como acima                                                      |
// | POST /:id/preco              | versao     | como acima                                                         |
// |                              | para       | o preço novo que a tela mostrou, em centavos: mudou de novo, 409   |
// | POST /:id/agora-nao          | versao, motivo | nao_gostei, hora, por_fora                                     |
// | POST /:id/usar, /desistir    | versao     | como acima                                                         |
// | POST /:id/pedir              | (nenhum)   |                                                                    |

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
const O_PIN = { message: 'pin: digite o PIN de aprovação.' };
const O_TEXTO = { message: `texto: de 10 a ${LETRAS_DA_MENSAGEM} letras.` };
const O_TETO = { message: 'centavos: de R$ 10,00 a R$ 100.000,00, ou nada para ficar sem teto.' };

export class VersaoDto {
  @IsInt(DA_TELA) @Min(1, DA_TELA) versao!: number;
}
export class TetoDto extends VersaoDto {
  // O campo vem sempre: tirar o teto é dizer null, e não esquecer de mandar.
  @ValidateIf((_o, v) => v !== null) @IsInt(O_TETO) @Min(1000, O_TETO) @Max(10_000_000, O_TETO) centavos!: number | null;
  @IsString(O_PIN) pin!: string;
}
export class AjustesDto extends VersaoDto {
  @SeVier() @IsIn([1, 2, 3], { message: 'porSemana: 1, 2 ou 3.' }) porSemana?: number;
  @SeVier() @IsIn([10, 20], { message: 'pctSemReceber: 10 ou 20.' }) pctSemReceber?: number;
}
export class ConferirDto {
  @IsString({ message: 'texto: a mensagem.' }) @MaxLength(2000, { message: 'texto: até 2.000 letras.' }) texto!: string;
}
export class PedirDto {
  @IsUUID('loose', DO_TOQUE) pedido!: string;
  @IsString(O_TEXTO) @MinLength(10, O_TEXTO) @MaxLength(LETRAS_DA_MENSAGEM, O_TEXTO) texto!: string;
  @SeVier() @IsUUID('loose', { message: 'lojaId: a loja vem pelo id dela.' }) lojaId?: string;
}
export class MandarDto extends VersaoDto {
  @IsUUID('loose', DO_TOQUE) pedido!: string;
  @IsInt({ message: 'quantos: quantas pessoas a tela mostrou.' }) @Min(1, { message: 'quantos: quantas pessoas a tela mostrou.' }) @Max(1_000_000, { message: 'quantos: quantas pessoas a tela mostrou.' }) quantos!: number;
  @IsString({ message: 'frase: escreva "enviar" e o número da campanha.' }) @MaxLength(40, { message: 'frase: escreva "enviar" e o número da campanha.' }) frase!: string;
  @IsString(O_PIN) pin!: string;
}
export class TextoDto extends VersaoDto {
  @IsString(O_TEXTO) @MinLength(10, O_TEXTO) @MaxLength(LETRAS_DA_MENSAGEM, O_TEXTO) texto!: string;
}
const O_PRECO = { message: 'para: o preço que a tela mostrou, em centavos.' };
export class PrecoDto extends VersaoDto {
  @IsInt(O_PRECO) @Min(1, O_PRECO) @Max(100_000_000, O_PRECO) para!: number;
}
const MOTIVOS: readonly MotivoDoNao[] = ['nao_gostei', 'hora', 'por_fora'];
export class AgoraNaoDto extends VersaoDto {
  @IsIn([...MOTIVOS], { message: `motivo: ${MOTIVOS.join(', ')}.` }) motivo!: MotivoDoNao;
}
