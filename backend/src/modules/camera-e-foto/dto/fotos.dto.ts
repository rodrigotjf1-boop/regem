import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import * as cozinha from '../../cozinha/dto/cozinha.dto';
import { DaLojaDto, DaTela, SeVier, SimOuNao, Versao } from '../../regras-do-salao/dto/salao.dto';
import { AVISAR_O_GERENTE, type AvisarOGerente } from '../camera.nomes';
import { QUANDO_ACABANDO, TIPOS_DA_FOTO, type QuandoAcabando, type TipoDaFoto } from '../contas-das-fotos';
import { exigirFotos } from '../foto.comum';

// AS PORTAS DAS FOTOS (fase OL1) — V100 e V158: o corpo e a consulta chegam crus e são conferidos pela classe, com o campo de fora recusado: 400
// com o nome dele, nada lido nem gravado. O que cada ponto pode dizer, com a frase do que arrumar, é de `lerPontos`: aqui só fica o limite de
// cima. Quem manda cada campo é Checklist & registros › Fotos.
//
// | Rota (/camera-e-foto/fotos…)        | Quem manda                       | Campo                | Regra                                            |
// |-------------------------------------|----------------------------------|----------------------|--------------------------------------------------|
// | (todas as de gravar, menos ajustes) | a loja da foto                   | lojaId               | uuid                                             |
// | GET  /                              | a parte Fotos                    | (nenhum)             |                                                  |
// | GET  /tarefas                       | "A foto certa"                   | lojaId               | uuid                                             |
// | GET  /:id                           | a gaveta                         | lojaId               | uuid                                             |
// | POST /certas                        | "Salvar", em A foto certa        | id                   | uuid criado pela tela: a mesma tentativa         |
// |                                     |                                  | tarefaId             | uuid                                             |
// |                                     |                                  | nome, tipo           | texto; prato, vitrine, limpeza ou salao          |
// |                                     |                                  | fotoRef              | o endereço que o envio da foto devolveu          |
// |                                     |                                  | pontos               | de 1 a 5 frases                                  |
// |                                     |                                  | versao               | a que a tela mostrou (0: ainda não tem)          |
// | POST /certas/:id/copiar             | "Copiar para outra loja"         | id                   | uuid da tela                                     |
// |                                     |                                  | paraLojaId, paraTarefaId, versao | a de destino, e a versão de lá       |
// | POST /certas/:id/tirar              | "Parar de conferir"              |                      |                                                  |
// | POST /certas/:id/mandar             | "Mandar", em Mandar a foto certa | id                   | uuid da tela                                     |
// |                                     |                                  | quando               | agora ou turno                                   |
// |                                     |                                  | pontos               | a posição dos que faltam, os que a tela mostrou  |
// | POST /:id/outra                     | "Pedir", em Pedir outra foto     |                      |                                                  |
// | POST /:id/certo                     | "Salvar", em Está certo assim    | porque               | leu_errado ou mudou                              |
// |                                     |                                  | id, pontos, versao   | só em "mudou": a certa nova                      |
// | GET  /ajustes                       | os ajustes                       | (nenhum)             |                                                  |
// | POST /ajustes (só o presidente)     | "Salvar", nos ajustes            | versao               | a que a tela mostrou                             |
// |                                     |                                  | compararFoto?, pedirOutra? | sim ou não                                 |
// |                                     |                                  | quandoAcabando?      | prato_vitrine ou parar                           |
// |                                     |                                  | avisarGerente?       | primeira, terceira ou semana (a regra do aviso do Mister, sem versão) |

export function lerPelaPorta<T extends object>(Classe: new () => T, corpo: unknown): T {
  exigirFotos();
  return cozinha.lerPelaPorta(Classe, corpo);
}
export function semCampos(corpo: unknown): void {
  exigirFotos();
  cozinha.semCampos(corpo);
}
export function idDaRota(id: string): string {
  exigirFotos();
  return cozinha.idDaRota(id);
}
export { DaLojaDto };

const Pontos = (): PropertyDecorator => (alvo, nome) => {
  IsArray({ message: 'pontos: uma lista de frases.' })(alvo, nome);
  ArrayMaxSize(10, { message: 'pontos: são no máximo 5.' })(alvo, nome);
  IsString({ each: true, message: 'pontos: cada um em texto.' })(alvo, nome);
  MaxLength(400, { each: true, message: 'pontos: comprido demais.' })(alvo, nome);
};

export class FotoCertaDto extends DaLojaDto {
  @DaTela() id!: string;
  @IsUUID('loose', { message: 'tarefaId: a tarefa vem pelo id dela.' }) tarefaId!: string;
  @IsString({ message: 'nome: em texto.' }) @MaxLength(400, { message: 'nome: comprido demais.' }) nome!: string;
  @IsIn(TIPOS_DA_FOTO, { message: 'tipo: prato, vitrine, limpeza ou salao.' }) tipo!: TipoDaFoto;
  @IsString({ message: 'fotoRef: a foto vem pelo endereço dela.' }) @MaxLength(500, { message: 'fotoRef: endereço comprido demais.' }) fotoRef!: string;
  @Pontos() pontos!: string[];
  @Versao() versao!: number;
}
export class CopiarDto extends DaLojaDto {
  @DaTela() id!: string;
  @IsUUID('loose', { message: 'paraLojaId: a loja vem pelo id dela.' }) paraLojaId!: string;
  @IsUUID('loose', { message: 'paraTarefaId: a tarefa vem pelo id dela.' }) paraTarefaId!: string;
  @Versao() versao!: number;
}
export class MandarACertaDto extends DaLojaDto {
  @DaTela() id!: string;
  @IsIn(['agora', 'turno'], { message: 'quando: agora ou turno.' }) quando!: 'agora' | 'turno';
  @IsArray({ message: 'pontos: a posição de cada um.' })
  @ArrayMinSize(1, { message: 'pontos: pelo menos um.' })
  @ArrayMaxSize(5, { message: 'pontos: são no máximo 5.' })
  @IsInt({ each: true, message: 'pontos: a posição de cada um.' })
  @Min(0, { each: true, message: 'pontos: a posição de cada um.' })
  @Max(4, { each: true, message: 'pontos: a posição de cada um.' })
  pontos!: number[];
}
export class EstaCertoDto extends DaLojaDto {
  @IsIn(['leu_errado', 'mudou'], { message: 'porque: leu_errado ou mudou.' }) porque!: 'leu_errado' | 'mudou';
  @SeVier() @DaTela() id?: string;
  @SeVier() @Pontos() pontos?: string[];
  @SeVier() @Versao() versao?: number;
}
export class AjustesDasFotosDto {
  @Versao() versao!: number;
  @SeVier() @SimOuNao() compararFoto?: boolean;
  @SeVier() @SimOuNao() pedirOutra?: boolean;
  @SeVier() @IsIn(QUANDO_ACABANDO, { message: 'quandoAcabando: prato_vitrine ou parar.' }) quandoAcabando?: QuandoAcabando;
  @SeVier() @IsIn(AVISAR_O_GERENTE, { message: 'avisarGerente: primeira, terceira ou semana.' }) avisarGerente?: AvisarOGerente;
}
