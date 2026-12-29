import { IsIn, IsInt, Max, Min } from 'class-validator';
import { PASSOS_MARCADOS } from '../caso-contas';
import { Pedido, SeVier } from './equipe.dto';

// AS PORTAS DO CASO "PASSEI MAL" (fase S4) — V100 e V158: o corpo e a consulta chegam crus e são conferidos pela classe, com o campo de fora
// recusado. A loja não vem no corpo: ela é a do caso, ou a do pedido dele. Nenhum campo é de texto: o que a pessoa sentiu fica na conversa.
//
// | Rota (/seguranca-alimentos…)            | Quem manda                      | Campo   | Regra                                          |
// |-----------------------------------------|---------------------------------|---------|------------------------------------------------|
// | GET  /casos/:id                         | o painel do caso, no Atendimento |        |                                                |
// | GET  /casos/:id/pdf                     | "Baixar tudo"                   |         |                                                |
// | POST /casos/:id/passos                  | "Já falei", "Já separei", "Já   | passo   | responder, separar, vigilancia ou mais_de_uma  |
// |                                         | avisei", "Mais de uma pessoa"   | pedido  | um código novo por toque                       |
// | POST /casos/:id/passos/:marca/desfazer  | "Desfazer"                      |         | a marca que a tela mostrou                     |
// | POST /casos/:id/etiquetas               | "Etiquetas"                     | copias? | 1 a 10 de cada; sem dizer, uma                 |

export const MARCAS_DO_CASO = [...PASSOS_MARCADOS, 'mais_de_uma'] as const;
export type MarcaDoCaso = (typeof MARCAS_DO_CASO)[number];
export const COPIAS_NO_MAXIMO = 10;

export class PassoDto {
  @IsIn([...MARCAS_DO_CASO], { message: `passo: ${MARCAS_DO_CASO.join(', ')}.` }) passo!: MarcaDoCaso;
  @Pedido() pedido!: string;
}
export class CopiasDto {
  @SeVier()
  @IsInt({ message: 'copias: um número inteiro.' })
  @Min(1, { message: 'copias: pelo menos uma.' })
  @Max(COPIAS_NO_MAXIMO, { message: `copias: até ${COPIAS_NO_MAXIMO} de cada.` })
  copias?: number;
}
