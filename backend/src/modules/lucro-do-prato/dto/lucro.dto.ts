import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested,
} from 'class-validator';
import { LUGARES, type Lugar } from '../conta-do-prato';
import { REGIOES_DO_INDICE } from '../regioes-do-indice';

// AS PORTAS DO LUCRO DE CADA PRATO: o corpo e a consulta chegam crus e são conferidos pela classe, que recusa o campo de fora
// (`lerPelaPorta`, `convocacao/dto/oferta.dto.ts`): 400 com o nome, nada lido nem gravado (V100 e V158). Quem manda cada campo é o protótipo
// `mockups/regem-lucro-do-prato-e-taxas.html`. Dinheiro é centavo inteiro; `prato` é o id do produto, ou `produto:variação`.
//
// | Rota (sob /lucro-do-prato)      | Quem manda                                   | Campo      | Regra                                          |
// |---------------------------------|----------------------------------------------|------------|------------------------------------------------|
// | POST /previa                    | "Mudar o preço"                              | mudancas   | 1 a 1.000 { prato, lugar, para }               |
// | POST /mudancas                  | "Mudar com o PIN", de um ou do reajuste      | chave      | uuid: o mesmo toque repete com o mesmo         |
// |                                 |                                              | mudancas   | { prato, lugar, de, para }, como a prévia as deu |
// |                                 |                                              | frase?     | "mudar 6", quando são vários                   |
// |                                 |                                              | pin?       | o de aprovação; sem ele, a tela abre o campo   |
// | GET  /mudancas                  | "Preços mudados por aqui"                    | antes?     | a última que a tela mostrou, para ver mais     |
// | POST /mudancas/:id/volta/previa | "Voltar ao preço de antes"                   | pratos?    | só alguns; sem ela, todos os que ainda dá      |
// | POST /mudancas/:id/volta        | "Voltar com o PIN"                           | (as de /mudancas, com a frase "voltar 6")                   |
// | POST /deixar                    | "Deixar assim"                               | prato      | o da tela                                      |
// | POST /notas/conferir            | "Está certo", na nota que subiu              | itemId, dia | os da tarefa, como a tela os recebeu          |
// | PUT  /ajustes                   | Mister › Avisos e relatórios, só o que mudou | avisarPrejuizo?, mostrarTipos?, gerenteVe? | ligado ou desligado |
// |                                 |                                              | limiteCusto? | 5, 10 ou 15                                  |
// |                                 |                                              | inflacao?  | cidade, pais ou o código de uma das regiões    |
// |                                 |                                              | conferirVales?, avisarAntecipacao?, aguaSemanal?, somarQuedas? | ligado ou desligado |
// |                                 |                                              | reclamarDesde? | 0, 2000 ou 5000 centavos                    |
// |                                 |                                              | consumoAcima? | 10, 20 ou 30                                 |

export const PRATO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$/;
/** Todo o cardápio de uma loja grande, em cada lugar, de uma vez. */
export const MAX_MUDANCAS = 1_000;
/** R$ 999.999,99: o mesmo teto da Gestão do catálogo. */
const MAX_CENTAVOS = 99_999_999;
const O_PRATO = { message: 'prato: o que a tela mostrou.' };
const lista = (l: readonly unknown[]) => l as unknown[];

class PrecoPedido {
  @Matches(PRATO, O_PRATO)
  prato!: string;

  @IsIn(lista(LUGARES), { message: `lugar: ${LUGARES.join(', ')}.` })
  lugar!: Lugar;

  @ValidateIf((m: PrecoPedido) => m.para !== null)
  @IsInt({ message: 'para: o preço novo, em centavos.' })
  @Min(1, { message: 'para: um preço maior que zero.' })
  @Max(MAX_CENTAVOS, { message: 'para: até R$ 999.999,99. Confira o valor digitado.' })
  para!: number | null;
}

class PrecoVisto extends PrecoPedido {
  @ValidateIf((m: PrecoVisto) => m.de !== null)
  @IsInt({ message: 'de: o preço que a tela mostrou, em centavos.' })
  @Min(0, { message: 'de: o preço que a tela mostrou, em centavos.' })
  @Max(MAX_CENTAVOS, { message: 'de: o preço que a tela mostrou, em centavos.' })
  de!: number | null;
}

const cadaLugarUmaVez = (m: PrecoPedido) => `${m?.prato}|${m?.lugar}`;
const A_LISTA = { message: 'mudancas: a lista dos preços.' };
const AO_MENOS_UM = { message: 'mudancas: ao menos um preço.' };
const ATE = { message: `mudancas: até ${MAX_MUDANCAS.toLocaleString('pt-BR')} de uma vez.` };
const SEM_REPETIR = { message: 'mudancas: um preço só para cada prato em cada lugar.' };

export class PreviaDto {
  @IsArray(A_LISTA)
  @ArrayMinSize(1, AO_MENOS_UM)
  @ArrayMaxSize(MAX_MUDANCAS, ATE)
  @ArrayUnique(cadaLugarUmaVez, SEM_REPETIR)
  @ValidateNested({ each: true })
  @Type(() => PrecoPedido)
  mudancas!: PrecoPedido[];
}

/** Mudar e voltar chegam iguais: o que a prévia devolveu em `gravar`, com o que a pessoa digitou. */
export class MudarDto {
  @IsUUID('loose', { message: 'chave: um identificador deste toque.' })
  chave!: string;

  @IsArray(A_LISTA)
  @ArrayMinSize(1, AO_MENOS_UM)
  @ArrayMaxSize(MAX_MUDANCAS, ATE)
  @ArrayUnique(cadaLugarUmaVez, SEM_REPETIR)
  @ValidateNested({ each: true })
  @Type(() => PrecoVisto)
  mudancas!: PrecoVisto[];

  @IsOptional()
  @IsString({ message: 'frase: o que você escreveu.' })
  @MaxLength(60, { message: 'frase: até 60 letras.' })
  frase?: string;

  @IsOptional()
  @IsString({ message: 'pin: o PIN de aprovação.' })
  @MaxLength(12, { message: 'pin: o PIN de aprovação.' })
  pin?: string;
}

export class PreviaDaVoltaDto {
  @IsOptional()
  @IsArray({ message: 'pratos: a lista dos pratos.' })
  @ArrayMinSize(1, { message: 'pratos: ao menos um.' })
  @ArrayMaxSize(MAX_MUDANCAS, { message: `pratos: até ${MAX_MUDANCAS.toLocaleString('pt-BR')} de uma vez.` })
  @Matches(PRATO, { each: true, message: 'pratos: os que a tela mostrou.' })
  pratos?: string[];
}

export class ListaDeMudancasDto {
  @IsOptional()
  @IsUUID('loose', { message: 'antes: a última que a tela mostrou.' })
  antes?: string;
}

export class DeixarDto {
  @Matches(PRATO, O_PRATO)
  prato!: string;
}

export class ConferirNotaDto {
  @IsUUID('loose', { message: 'itemId: o insumo que a tela mostrou.' })
  itemId!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dia: o da nota, AAAA-MM-DD.' })
  dia!: string;
}

export const LIMITES_DO_CUSTO = [5, 10, 15] as const;
/** A partir de quanto vale reclamar com a operadora do vale, em centavos; zero: qualquer valor. */
export const RECLAMAR_DESDE = [0, 2_000, 5_000] as const;
/** Quanto o consumo por dia tem de subir para o Regem avisar, em %. */
export const CONSUMO_ACIMA = [10, 20, 30] as const;
const INFLACOES = ['cidade', 'pais', ...REGIOES_DO_INDICE.map((r) => r.codigo)];
const LIGADO = (campo: string) => ({ message: `${campo}: ligado ou desligado.` });

export class AjustesDoLucroDto {
  @IsOptional()
  @IsBoolean(LIGADO('avisarPrejuizo'))
  avisarPrejuizo?: boolean;

  @IsOptional()
  @IsIn(lista(LIMITES_DO_CUSTO), { message: 'limiteCusto: 5, 10 ou 15.' })
  limiteCusto?: (typeof LIMITES_DO_CUSTO)[number];

  @IsOptional()
  @IsBoolean(LIGADO('mostrarTipos'))
  mostrarTipos?: boolean;

  @IsOptional()
  @IsIn(INFLACOES, { message: 'inflacao: a da cidade da loja, a do país ou uma das regiões do IBGE.' })
  inflacao?: string;

  @IsOptional()
  @IsBoolean(LIGADO('gerenteVe'))
  gerenteVe?: boolean;

  @IsOptional()
  @IsBoolean(LIGADO('conferirVales'))
  conferirVales?: boolean;

  @IsOptional()
  @IsIn(lista(RECLAMAR_DESDE), { message: 'reclamarDesde: 0, 2000 ou 5000 centavos.' })
  reclamarDesde?: (typeof RECLAMAR_DESDE)[number];

  @IsOptional()
  @IsBoolean(LIGADO('avisarAntecipacao'))
  avisarAntecipacao?: boolean;

  @IsOptional()
  @IsIn(lista(CONSUMO_ACIMA), { message: 'consumoAcima: 10, 20 ou 30.' })
  consumoAcima?: (typeof CONSUMO_ACIMA)[number];

  @IsOptional()
  @IsBoolean(LIGADO('aguaSemanal'))
  aguaSemanal?: boolean;

  @IsOptional()
  @IsBoolean(LIGADO('somarQuedas'))
  somarQuedas?: boolean;
}
