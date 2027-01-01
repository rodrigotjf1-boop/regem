import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsUUID, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';
import { FOLGAS_EM_TUDO, HORAS_DA_LISTA } from '../preparo.banco';
import { MOTIVOS_DA_QUANTIDADE, MOTIVOS_DO_DIA, PRESIDENTE_RECEBE } from '../preparo.nomes';
import { FOLGA_MAXIMA } from '../quanto-fazer';

// AS PORTAS DO QUANTO PREPARAR: o corpo e a consulta chegam crus e são conferidos pela classe, que recusa o campo de fora (`lerPelaPorta`,
// `convocacao/dto/oferta.dto.ts`): 400 com o nome, nada lido nem gravado (V100 e V158). Quem manda cada campo é o protótipo
// `mockups/regem-quanto-preparar.html`. A quantidade vai na unidade do item; `loja` é sempre a da linha, e nunca a do seletor (V86).
//
// | Rota (sob /quanto-preparar) | Quem manda                                  | Campo      | Regra                                             |
// |-----------------------------|---------------------------------------------|------------|---------------------------------------------------|
// | GET    /item                | "Ver a conta" e o previsto de um item       | loja, item | os da linha                                       |
// | POST   /ordens              | "Abrir as ordens" e "Abrir a ordem"         | itens      | 1 a 200 { loja, item, fazer, quantidade }: `fazer` é o que a lista mostrava |
// | POST   /ordem               | "Abrir uma ordem" e "Mudar a quantidade"    | loja, item | os da linha                                       |
// |                             |                                             | quantidade | a que a pessoa escreveu                           |
// |                             |                                             | motivo     | um de MOTIVOS_DA_QUANTIDADE                       |
// |                             |                                             | soHoje     | ligado: o dia não ensina a conta deste item       |
// | POST   /tem                 | "O que já tem"                              | loja, item | os da linha, ou o insumo do freezer               |
// |                             |                                             | quanto     | zero ou mais; nulo: esquece o que foi dito        |
// | PUT    /item                | "Até que horas", e os ajustes de cada item  | loja, item | os da linha                                       |
// |                             |                                             | prontoAte? | HH:MM, ou nulo                                    |
// |                             |                                             | folga?     | 0 a 50, ou nulo (só o presidente)                 |
// |                             |                                             | pacote?    | o tamanho do pacote congelado, ou nulo (só o presidente) |
// | POST   /dias                | "O que houve?" e "Contar mesmo assim"       | loja, dia  | da lista                                          |
// |                             |                                             | tipo       | fora, acabou ou contar                            |
// |                             |                                             | motivo?    | um de MOTIVOS_DO_DIA, no `fora`                   |
// |                             |                                             | item?, hora? | o que acabou e quando, no `acabou`              |
// | DELETE /dias/:id            | "Desfazer"                                  |            |                                                   |
// | PUT    /ajustes             | "Salvar", só o que mudou                    | prontaAs?, chuvaEDatas?, folga?, freezer? | os do desenho       |
// |                             |                                             | gerenteRecebe?, presidenteRecebe? | "Quem recebe": a regra de cada aviso em Mister › Avisos e relatórios |

export const MAX_ORDENS = 200;
const MAX_QUANTIDADE = 100_000;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const DIA = /^\d{4}-\d{2}-\d{2}$/;
const lista = (l: readonly unknown[]) => l as unknown[];
const quantidade = (campo: string) => ({ message: `${campo}: a quantidade, até ${MAX_QUANTIDADE.toLocaleString('pt-BR')}.` });

export class LinhaDto {
  @IsUUID('loose', { message: 'loja: a da linha.' })
  loja!: string;

  @IsUUID('loose', { message: 'item: o da linha.' })
  item!: string;
}

class OrdemPedida extends LinhaDto {
  @IsNumber({ allowNaN: false, allowInfinity: false }, quantidade('fazer'))
  @Min(0, quantidade('fazer'))
  @Max(MAX_QUANTIDADE, quantidade('fazer'))
  fazer!: number;

  @IsNumber({ allowNaN: false, allowInfinity: false }, quantidade('quantidade'))
  @Min(0.001, quantidade('quantidade'))
  @Max(MAX_QUANTIDADE, quantidade('quantidade'))
  quantidade!: number;
}
export class AbrirOrdensDto {
  @IsArray({ message: 'itens: a lista das ordens.' })
  @ArrayMinSize(1, { message: 'itens: ao menos um.' })
  @ArrayMaxSize(MAX_ORDENS, { message: `itens: até ${MAX_ORDENS} de uma vez.` })
  @ArrayUnique((o: LinhaDto) => `${o?.loja}|${o?.item}`, { message: 'itens: cada item uma vez só em cada loja.' })
  @ValidateNested({ each: true })
  @Type(() => OrdemPedida)
  itens!: OrdemPedida[];
}

export class AbrirUmaDto extends LinhaDto {
  @IsNumber({ allowNaN: false, allowInfinity: false }, quantidade('quantidade'))
  @Min(0.001, quantidade('quantidade'))
  @Max(MAX_QUANTIDADE, quantidade('quantidade'))
  quantidade!: number;

  @IsIn(lista(MOTIVOS_DA_QUANTIDADE), { message: `motivo: ${MOTIVOS_DA_QUANTIDADE.join(', ')}.` })
  motivo!: (typeof MOTIVOS_DA_QUANTIDADE)[number];

  @IsBoolean({ message: 'soHoje: ligado ou desligado.' })
  soHoje!: boolean;
}

export class OQueTemDto extends LinhaDto {
  @ValidateIf((o: OQueTemDto) => o.quanto !== null)
  @IsNumber({ allowNaN: false, allowInfinity: false }, quantidade('quanto'))
  @Min(0, quantidade('quanto'))
  @Max(MAX_QUANTIDADE, quantidade('quanto'))
  quanto!: number | null;
}

export class MudarItemDto extends LinhaDto {
  @IsOptional()
  @Matches(HORA, { message: 'prontoAte: a hora, HH:MM.' })
  prontoAte?: string | null;

  @IsOptional()
  @IsInt({ message: `folga: de 0 a ${FOLGA_MAXIMA}, em %.` })
  @Min(0, { message: `folga: de 0 a ${FOLGA_MAXIMA}, em %.` })
  @Max(FOLGA_MAXIMA, { message: `folga: de 0 a ${FOLGA_MAXIMA}, em %.` })
  folga?: number | null;

  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: 'pacote: o tamanho do pacote.' })
  @Min(0.001, { message: 'pacote: o tamanho do pacote.' })
  @Max(MAX_QUANTIDADE, { message: 'pacote: o tamanho do pacote.' })
  pacote?: number | null;
}

export class DiaDaLojaDto {
  @IsUUID('loose', { message: 'loja: a da linha.' })
  loja!: string;

  @Matches(DIA, { message: 'dia: AAAA-MM-DD.' })
  dia!: string;

  @IsIn(['fora', 'acabou', 'contar'], { message: 'tipo: fora, acabou ou contar.' })
  tipo!: 'fora' | 'acabou' | 'contar';

  @IsOptional()
  @IsIn(lista(MOTIVOS_DO_DIA), { message: `motivo: ${MOTIVOS_DO_DIA.join(', ')}.` })
  motivo?: (typeof MOTIVOS_DO_DIA)[number];

  @IsOptional()
  @IsUUID('loose', { message: 'item: o que acabou.' })
  item?: string;

  @IsOptional()
  @Matches(HORA, { message: 'hora: a hora em que acabou, HH:MM.' })
  hora?: string;
}

export class AjustesDoPreparoDto {
  @IsOptional()
  @IsIn(lista(HORAS_DA_LISTA), { message: `prontaAs: ${HORAS_DA_LISTA.join(', ')}.` })
  prontaAs?: string;

  @IsOptional()
  @IsBoolean({ message: 'chuvaEDatas: ligado ou desligado.' })
  chuvaEDatas?: boolean;

  /** Nula: a de cada item. */
  @IsOptional()
  @IsIn(lista(FOLGAS_EM_TUDO), { message: `folga: ${FOLGAS_EM_TUDO.join(', ')}, ou nula para a de cada item.` })
  folga?: number | null;

  @IsOptional()
  @IsBoolean({ message: 'freezer: ligado ou desligado.' })
  freezer?: boolean;

  @IsOptional()
  @IsBoolean({ message: 'gerenteRecebe: ligado ou desligado.' })
  gerenteRecebe?: boolean;

  @IsOptional()
  @IsIn(lista(PRESIDENTE_RECEBE), { message: `presidenteRecebe: ${PRESIDENTE_RECEBE.join(', ')}.` })
  presidenteRecebe?: (typeof PRESIDENTE_RECEBE)[number];
}
