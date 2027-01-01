import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsString, IsUUID, MaxLength } from 'class-validator';
import * as cozinha from '../../cozinha/dto/cozinha.dto';
import { DaTela, SeVier, SimOuNao, Versao } from '../../regras-do-salao/dto/salao.dto';
import { A_PARTIR_DE, MOTIVOS_DITOS, type MotivoDito } from '../contas-do-caixa';
import { exigirCaixa } from '../foto.comum';
import { GUARDAS_DO_RECORTE } from '../recorte-do-caixa';

// AS PORTAS DO CAIXA (fase OL2) — V100 e V158: o corpo e a consulta chegam crus e são conferidos pela classe, com o campo de fora recusado. Só o presidente
// chega aqui. Quem manda cada campo é Relatórios › Cancelamentos de itens › Caixa e câmera.
//
// | Rota (/camera-e-foto/caixa…)   | Quem manda                    | Campo        | Regra                                                      |
// |--------------------------------|-------------------------------|--------------|------------------------------------------------------------|
// | GET  /                         | a parte Caixa e câmera        | (nenhum)     |                                                            |
// | GET  /casos/:id                | a gaveta                      | (nenhum)     |                                                            |
// | POST /casos/:id/explicar       | "Anotar", em O que aconteceu? | id           | uuid criado pela tela: a mesma tentativa                   |
// |                                |                               | versao       | a que a tela mostrou                                       |
// |                                |                               | linhas       | as linhas explicadas, pelo id de cada uma                  |
// |                                |                               | motivo       | devolveu, errado, desistiu ou outro                        |
// |                                |                               | texto?       | até 300 letras                                             |
// | POST /casos/:id/conversa       | "Anotar", em Falei com a equipe | id, versao | como acima                                                 |
// |                                |                               | resultado    | explicado ou acompanha                                     |
// |                                |                               | texto?       | até 300 letras                                             |
// | GET  /ajustes                  | os ajustes e "Antes de ligar" | (nenhum)     |                                                            |
// | POST /ajustes                  | "Salvar" e "Ligar"            | versao       | a que a tela mostrou                                       |
// |                                |                               | ligado?      | sim ou não                                                 |
// |                                |                               | aPartirDe?   | 3, 4, 5 ou 6                                               |
// |                                |                               | guardaRecorteDias? | 15, 30 ou 60                                         |
// |                                |                               | pedeSozinho? | sim ou não                                                 |
// | POST /ciencia                  | "Usar este" e "Publicar"      | versao       | a que a tela mostrou                                       |
// |                                |                               | documentoId? | um documento publicado; ou                                 |
// |                                |                               | id?, texto?  | uuid da tela, e o texto que a equipe vai ler               |
// | POST /impacto                  | "Guardar o relatório"         | arquivo      | a foto ou o PDF, até 8 MB                                  |
// | POST /casos/:id/recortes/:linha | "Ver o recorte"              | (nenhum)     | o caso e a linha vão no caminho: dois toques, um pedido    |
// | GET  /casos/:id/recortes/:linha | o recorte, enquanto espera   | (nenhum)     |                                                            |
// | GET  …/recortes/:linha/imagem  | o recorte, quando chega       | (nenhum)     |                                                            |
// | GET  /camera-e-foto/cameras    | Dados e câmeras › Câmeras     | lojaId?      | uuid; sem ela, a primeira loja que a pessoa vê             |

export function lerPelaPorta<T extends object>(Classe: new () => T, corpo: unknown): T {
  exigirCaixa();
  return cozinha.lerPelaPorta(Classe, corpo);
}
export function semCampos(corpo: unknown): void {
  exigirCaixa();
  cozinha.semCampos(corpo);
}
export function idDaRota(id: string): string {
  exigirCaixa();
  return cozinha.idDaRota(id);
}

class DoCasoDto {
  @DaTela() id!: string;
  @Versao() versao!: number;
  @SeVier() @IsString({ message: 'texto: em texto.' }) @MaxLength(1200, { message: 'texto: comprido demais.' }) texto?: string;
}
export class ExplicarDto extends DoCasoDto {
  @IsArray({ message: 'linhas: o id de cada uma.' })
  @ArrayMinSize(1, { message: 'linhas: pelo menos uma.' })
  @ArrayMaxSize(200, { message: 'linhas: são no máximo 200.' })
  @IsUUID('loose', { each: true, message: 'linhas: o id de cada uma.' })
  linhas!: string[];
  @IsIn(Object.keys(MOTIVOS_DITOS), { message: 'motivo: devolveu, errado, desistiu ou outro.' }) motivo!: MotivoDito;
}
export class ConversaDto extends DoCasoDto {
  @IsIn(['explicado', 'acompanha'], { message: 'resultado: explicado ou acompanha.' }) resultado!: 'explicado' | 'acompanha';
}
export class AjustesDoCaixaDto {
  @Versao() versao!: number;
  @SeVier() @SimOuNao() ligado?: boolean;
  @SeVier() @IsIn(A_PARTIR_DE, { message: 'aPartirDe: 3, 4, 5 ou 6.' }) aPartirDe?: number;
  @SeVier() @IsIn(GUARDAS_DO_RECORTE, { message: 'guardaRecorteDias: 15, 30 ou 60.' }) guardaRecorteDias?: number;
  @SeVier() @SimOuNao() pedeSozinho?: boolean;
}
/** As câmeras de uma loja. Aqui também chega o gerente, que não sabe do resto. */
export class VerAsCamerasDto {
  @SeVier() @IsUUID('loose', { message: 'lojaId: a loja vem pelo id dela.' }) lojaId?: string;
}
export class CienciaDoCaixaDto {
  @Versao() versao!: number;
  @SeVier() @IsUUID('loose', { message: 'documentoId: o documento vem pelo id dele.' }) documentoId?: string;
  @SeVier() @DaTela() id?: string;
  @SeVier() @IsString({ message: 'texto: em texto.' }) @MaxLength(6000, { message: 'texto: comprido demais.' }) texto?: string;
}
