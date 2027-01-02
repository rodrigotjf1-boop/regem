import { IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import { ESCOLHAS_DE_DIAS } from '../o-que-vence';

// AS PORTAS DO LIXO, conferidas campo a campo (`lerPelaPorta`): o campo de fora é recusado com o nome, e nada é lido nem gravado (V100 e V158).
// Quem manda cada campo é o protótipo `mockups/regem-quanto-preparar.html`, aba "O lixo". `loja` é a da linha, nunca a do seletor (V86).
//
// | Rota (sob /lixo)        | Quem manda                                | Campo        | Regra                                                   |
// |-------------------------|-------------------------------------------|--------------|---------------------------------------------------------|
// | GET  /item              | a linha da lista                          | loja, item   | os da linha                                             |
// | GET  /pratos            | "Prato do dia"                            | loja, item   | os do lote                                              |
// | POST /mudancas          | "Testar"                                  | loja, item   | os da gaveta                                            |
// |                         |                                           | menos        | o que a gaveta propôs: mudou, a resposta traz a de agora |
// | POST /mudancas/:id      | "Deixar assim" e "Voltar como era"        | fim          | ficou ou voltou                                         |
// |                         |                                           | versao       | a que a tela mostrava                                   |
// | POST /motivo            | "Já sei o motivo"                         | loja, item   | os da gaveta                                            |
// |                         |                                           | texto        | o que aconteceu, até 200 letras                         |
// | POST /usar-primeiro     | "Avisar a cozinha" e "Voltar atrás"       | loja, lote   | os do lote                                              |
// |                         |                                           | naoPreparar  | só no item que a loja faz                               |
// |                         |                                           | vale         | falso: volta atrás                                      |
// | PUT  /ajustes           | "Salvar", só o que mudou                  | perguntar?, diasAntes?, doar?, naLoja? | os do grupo "O lixo"          |

const MAX_QUANTIDADE = 100_000;

export class DoItemDto {
  @IsUUID('loose', { message: 'loja: a da linha.' })
  loja!: string;

  @IsUUID('loose', { message: 'item: o da linha.' })
  item!: string;
}

export class TestarDto extends DoItemDto {
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: 'menos: quanto fazer a menos.' })
  @Min(0.001, { message: 'menos: quanto fazer a menos.' })
  @Max(MAX_QUANTIDADE, { message: 'menos: quanto fazer a menos.' })
  menos!: number;
}

export class DecidirDto {
  @IsIn(['ficou', 'voltou'], { message: 'fim: ficou ou voltou.' })
  fim!: 'ficou' | 'voltou';

  @IsInt({ message: 'versao: a que a tela mostrava.' })
  @Min(1, { message: 'versao: a que a tela mostrava.' })
  versao!: number;
}

export class SeiOMotivoDto extends DoItemDto {
  @IsString({ message: 'texto: o que aconteceu.' })
  @MinLength(3, { message: 'texto: conte em poucas palavras o que aconteceu.' })
  @MaxLength(200, { message: 'texto: até 200 letras.' })
  texto!: string;
}

export class UsarPrimeiroDto {
  @IsUUID('loose', { message: 'loja: a do lote.' })
  loja!: string;

  @IsUUID('loose', { message: 'lote: o da lista.' })
  lote!: string;

  @IsBoolean({ message: 'naoPreparar: ligado ou desligado.' })
  naoPreparar!: boolean;

  @IsBoolean({ message: 'vale: ligado ou desligado.' })
  vale!: boolean;
}

export class AjustesDoLixoDto {
  @IsOptional()
  @IsBoolean({ message: 'perguntar: ligado ou desligado.' })
  perguntar?: boolean;

  @IsOptional()
  @IsIn(ESCOLHAS_DE_DIAS as unknown as unknown[], { message: `diasAntes: ${ESCOLHAS_DE_DIAS.join(', ')}.` })
  diasAntes?: (typeof ESCOLHAS_DE_DIAS)[number];

  @IsOptional()
  @IsBoolean({ message: 'doar: ligado ou desligado.' })
  doar?: boolean;

  @IsOptional()
  @IsBoolean({ message: 'naLoja: ligado ou desligado.' })
  naLoja?: boolean;
}
