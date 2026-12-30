import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { Dia, DoToque, lista, Pedido, regra } from './saude-trabalho.dto';

// AS PORTAS DA PARTE "LOJA" (fase SS2) — V100 e V158, como em `saude-trabalho.dto.ts`. A loja de cada gravação vai no endereço, e o que ela
// toca (a ação, a nomeação, o texto) vai pelo id que a tela mostrou.
//
// O que se escreve aqui é da LOJA: o que falta fazer. O serviço recusa o que fala da saúde de alguém, com a palavra que achou.
//
// | Rota (sob /saude-trabalho/loja)     | Quem manda                      | Campo           | Regra                                         |
// |-------------------------------------|---------------------------------|-----------------|-----------------------------------------------|
// | GET  / (consulta)                   | a parte "Loja"                  | loja?           | uuid; sem ela, a do acesso ou a primeira      |
// | POST /:loja/programa (multipart)    | "Já foi revisto"                | feitoEm         | AAAA-MM-DD, até hoje                          |
// |                                     |                                 | saudeMental     | sim, nao ou nao_sei                           |
// |                                     |                                 | versao, pedido  | a que a tela mostrou, e um uuid novo          |
// |                                     |                                 | arquivo?        | a foto ou o PDF do papel, até 10 MB           |
// | POST /:loja/programa/:id/desfazer   | "Anotei errado"                 | (nada)          |                                               |
// | POST /:loja/acoes                   | "Anotar uma ação"               | oQue            | 2 a 160 letras                                |
// |                                     |                                 | quem            | uuid de alguém da loja                        |
// |                                     |                                 | ate             | AAAA-MM-DD, de hoje em diante                 |
// |                                     |                                 | pedido          | uuid novo a cada toque                        |
// | POST /:loja/acoes/:id/feita (multipart) | "Já foi feita"              | dia             | AAAA-MM-DD, até hoje                          |
// |                                     |                                 | arquivo?        | a foto de como ficou, até 10 MB               |
// | POST /:loja/acoes/:id/desfazer      | "Tirar"                         | (nada)          |                                               |
// | GET  /pin                           | "Nomear", ao abrir              | (nada)          |                                               |
// | POST /:loja/nomeacao                | "Nomear"                        | pessoa          | uuid de alguém da loja                        |
// |                                     |                                 | de              | o primeiro dia que a tela mostrou             |
// |                                     |                                 | pin             | o de aprovação                                |
// |                                     |                                 | versao, pedido  | a que a tela mostrou, e um uuid novo          |
// | POST /:loja/nomeacao/:id/treino     | "Anotar o treino de 12 horas"   | dia             | AAAA-MM-DD, até hoje                          |
// | POST /:loja/nomeacao/:id/desfazer   | "Nomeei errado"                 | (nada)          |                                               |
// | POST /:loja/saida/foto              | "Pedir a foto de hoje"          | (nada)          |                                               |
// | POST /:loja/saida/todo-dia          | "Pedir todo dia" e o parar      | ligado          | verdadeiro ou falso                           |
// | POST /:loja/vistoria                | "Pôr na vistoria"               | (nada)          |                                               |
// | POST /:loja/mural                   | "Publicar no mural"             | versao, pedido  | a que a tela mostrou, e um uuid novo          |
// | POST /:loja/mural/:id/lembrar       | "Lembrar quem não leu"          | (nada)          |                                               |
// | POST /:loja/camara                  | "Entraram na câmara"            | quem            | de 1 a 20 pessoas da loja                     |
// |                                     |                                 | hora?           | HH:MM, das últimas 4 horas; sem ela, agora    |
// |                                     |                                 | pedido          | uuid novo a cada toque                        |
// | POST /:loja/camara/:id/sairam       | "Já saíram"                     | (nada)          |                                               |
// | POST /:loja/textos/:id              | "Não vai mais ao ar" e liberar  | decisao         | desistiu ou publicou (só o presidente)        |

export class QualLojaDto {
  @IsOptional()
  @IsUUID('loose', { message: 'loja: a loja vem pelo id dela.' })
  loja?: string;
}

/** Uma frase curta sobre a loja. */
export const Frase = (menor: number, maior: number): PropertyDecorator =>
  regra('frase', (c) => `${c}: de ${menor} a ${maior} letras.`, (v) => typeof v === 'string' && v === v.trim() && v.length >= menor && v.length <= maior && !/[\n\r]/.test(v));

export const DISSE_DA_SAUDE_MENTAL = ['sim', 'nao', 'nao_sei'] as const;
export class ProgramaDto extends DoToque {
  @Dia()
  feitoEm!: string;

  @IsIn(lista(DISSE_DA_SAUDE_MENTAL), { message: 'saudeMental: sim, nao ou nao_sei.' })
  saudeMental!: (typeof DISSE_DA_SAUDE_MENTAL)[number];
}

export class AcaoDto {
  @Frase(2, 160)
  oQue!: string;

  @IsUUID('loose', { message: 'quem: uma pessoa da loja.' })
  quem!: string;

  @Dia()
  ate!: string;

  @Pedido()
  pedido!: string;
}

export class AcaoFeitaDto {
  @Dia()
  dia!: string;
}

/** O PIN de aprovação: a forma dele é conferida onde ele é conferido. */
export const Pin = (): PropertyDecorator => (alvo, campo) => {
  IsString({ message: 'pin: o seu PIN de aprovação.' })(alvo, campo);
  MaxLength(20, { message: 'pin: o seu PIN de aprovação.' })(alvo, campo);
};
export class NomearDto extends DoToque {
  @IsUUID('loose', { message: 'pessoa: uma pessoa da loja.' })
  pessoa!: string;

  @Dia()
  de!: string;

  @Pin()
  pin!: string;
}

export class TreinoDaPrevencaoDto {
  @Dia()
  dia!: string;
}

export class TodoDiaDto {
  @IsBoolean({ message: 'ligado: verdadeiro ou falso.' })
  ligado!: boolean;
}
export class PublicarNoMuralDto extends DoToque {}

export class EntraramDto {
  @IsArray({ message: 'quem: quem entrou na câmara.' })
  @ArrayMinSize(1, { message: 'quem: diga ao menos uma pessoa.' })
  @ArrayMaxSize(20, { message: 'quem: até 20 pessoas por vez.' })
  @IsUUID('loose', { each: true, message: 'quem: pessoas da loja.' })
  quem!: string[];

  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'hora: a hora, no formato HH:MM.' })
  hora?: string;

  @Pedido()
  pedido!: string;
}

export const DECISOES_DO_TEXTO = ['desistiu', 'publicou'] as const;
export class DecidirTextoDto {
  @IsIn(lista(DECISOES_DO_TEXTO), { message: 'decisao: desistiu ou publicou.' })
  decisao!: (typeof DECISOES_DO_TEXTO)[number];
}
