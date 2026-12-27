import { BadRequestException } from '@nestjs/common';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { lerPelaPorta } from '../../convocacao/dto/oferta.dto';
import { GRAU_MAXIMO, GRAU_MINIMO, TIPOS_DE_EQUIPAMENTO, type TipoDeEquipamento } from '../cozinha-contas';
import type { AlvoDaCozinha } from '../cozinha-pedidos';
import type { DestinoDaComida, TipoDoOleo } from '../cozinha-textos';

// AS PORTAS DA COZINHA — V100 e V158: o corpo e a consulta chegam crus (`any`, que o pipe global não valida) e são conferidos pela classe,
// com o campo de fora recusado: 400 com o nome dele, nada lido nem gravado. O que depende do equipamento, da loja ou da regra (a faixa, a
// hora, o número que parece engano) é conferido no serviço.
//
// "A aba" = Checklist & registros › Cozinha. "Ajustes" = Configurações › Cozinha e alimentos.
//
// | Rota                                          | Quem manda                        | Campo            | Regra                                   |
// |-----------------------------------------------|-----------------------------------|------------------|-----------------------------------------|
// | GET  /cozinha/medidas, /cozinha/ajustes       | a aba, os ajustes                 | lojaId?          | uuid                                    |
// | GET  /cozinha/medidas/planilha (e .pdf)       | a gaveta da planilha              | lojaId?, mes?    | uuid; AAAA-MM                           |
// | GET  /cozinha/ajustes/procurar                | os ajustes, ao marcar os produtos | que, busca?      | 'produto' ou 'insumo'; até 60 letras    |
// |                                               | da fritadeira ou o óleo           | lojaId?          | uuid                                    |
// | POST /cozinha/medidas, /kds/medidas           | a aba e Tarefas; o KDS; a fila do | id               | uuid criado por quem mede (a chave)     |
// |                                               | aparelho (na porta de onde saiu)  | equipamentoId? ou esfriamentoId? | uuid; um dos dois       |
// |                                               |                                   | valor            | o que a pessoa escreveu, até 12 letras  |
// |                                               |                                   | lido?, fotoRef?  | o que a foto propôs; o endereço dela    |
// |                                               |                                   | confirmado?      | true: "é isso mesmo"                    |
// |                                               | só o KDS e a fila                 | quemId?          | uuid de quem mediu                      |
// |                                               | só a fila do aparelho             | medidoEm?, margemMs? | instante (UTC); 0 a 10 min          |
// | POST /cozinha/medidas/:id/corrigir            | a gaveta do equipamento           | id, valor        | como acima                              |
// |                                               |                                   | motivo           | 3 a 200 letras                          |
// |                                               |                                   | confirmado?      | true                                    |
// | POST /cozinha/medidas/decisao,                | a gaveta, o esfriamento; o KDS    | id               | uuid                                    |
// |      /kds/medidas/decisao                     |                                   | medidaId? ou esfriamentoId? | uuid; um dos dois            |
// |                                               |                                   | destino?, nota?  | segue, separei, descartei; 2 a 200 letras |
// |                                               | só o KDS                          | quemId?          | uuid de quem decidiu                    |
// | GET  /kds/medidas/:alvo/:id                   | "Anotar" e "Abrir", no KDS        | (nenhum)         | alvo: aparelho ou esfriamento           |
// | As mesmas três de /kds em                     | o KDS que entra só com o código   | quemId           | obrigatório: não há pessoa na sessão    |
// |      /producao/aparelho/medidas               | do aparelho                       |                  |                                         |
// | POST /cozinha/esfriamentos                    | "Anotar o que está esfriando"     | id, lojaId?      | uuid                                    |
// |                                               |                                   | nome, saiuHora?  | 2 a 60 letras; HH:MM                    |
// | POST /cozinha/oleo                            | o óleo da fritadeira              | id, lojaId?      | uuid                                    |
// |                                               |                                   | tipo             | trocou, filtrou, nada                   |
// |                                               |                                   | quantidade?, unidade? | até 3 casas, só em "trocou"; a que a tela mostrou |
// | POST /cozinha/amostras                        | "Anotar as amostras"              | id, lojaId?      | uuid                                    |
// |                                               |                                   | pratos, gramas?  | 1 a 60 nomes; inteiro                   |
// | POST …/cancelar, …/descartar, …/etiquetas     | os botões da linha                | (nenhum)         |                                         |
// | PUT  /cozinha/ajustes                         | os ajustes, só o que mudou        | versao, lojaId?  | a versão lida; uuid                     |
// |                                               |                                   | os 12 ajustes    | cada um com o valor da opção            |
// | POST /cozinha/equipamentos                    | a gaveta do equipamento (ajustes) | id, lojaId?      | uuid                                    |
// |                                               |                                   | nome, tipo       | 2 a 60 letras; os 4 tipos               |
// |                                               |                                   | horas?, limite?, servicoDe?, servicoAte? | null = o da loja |
// | PUT  /cozinha/equipamentos/:id                | a mesma gaveta, só o que mudou    | versao, emUso? e os de cima | a versão lida; true ou false |

/** Ausente = não mexe. Presente tem de valer, e nulo não vale. */
const SeVier = () => ValidateIf((_o, v) => v !== undefined);
/** Ausente = não mexe; nulo = volta ao da loja (ou ao da regra). */
const OuNulo = () => ValidateIf((_o, v) => v !== undefined && v !== null);

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const UM_ID = { message: 'id: a anotação vem com o id dela.' };
const SEM_TEXTO = /\S/;

export class LojaDto {
  @SeVier() @IsUUID('loose', { message: 'lojaId: a loja vem pelo id dela.' }) lojaId?: string;
}

export class PlanilhaDto extends LojaDto {
  @SeVier() @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'mes: use AAAA-MM.' }) mes?: string;
}

export class ProcurarDto extends LojaDto {
  @IsIn(['produto', 'insumo'], { message: 'que: "produto" ou "insumo".' }) que!: 'produto' | 'insumo';
  @SeVier() @IsString({ message: 'busca: escreva o nome.' }) @MaxLength(60, { message: 'busca: até 60 letras.' }) busca?: string;
}

/** As rotas sem corpo: qualquer campo volta recusado. (Sem classe: a que não tem campo nenhum reprova até o pedido vazio.) */
export function semCampos(corpo: unknown): void {
  const [campo] = corpo && typeof corpo === 'object' ? Object.keys(corpo) : [];
  if (campo !== undefined) throw new BadRequestException({ message: `Campo que a tela não manda: "${campo.slice(0, 40)}".`, code: 'CORPO_INVALIDO' });
}

export class AnotarMedidaDto {
  @IsUUID('loose', UM_ID) id!: string;
  @SeVier() @IsUUID('loose', { message: 'equipamentoId: o equipamento vem pelo id dele.' }) equipamentoId?: string;
  @SeVier() @IsUUID('loose', { message: 'esfriamentoId: o que está esfriando vem pelo id dele.' }) esfriamentoId?: string;
  @IsString({ message: 'valor: escreva o número do visor.' }) @MaxLength(12, { message: 'valor: escreva só o número do visor.' }) valor!: string;
  @SeVier() @IsNumber({ maxDecimalPlaces: 1 }, { message: 'lido: número com até uma casa.' }) @Min(GRAU_MINIMO, { message: `lido: de ${GRAU_MINIMO} a ${GRAU_MAXIMO}.` }) @Max(GRAU_MAXIMO, { message: `lido: de ${GRAU_MINIMO} a ${GRAU_MAXIMO}.` }) lido?: number;
  @SeVier() @IsString({ message: 'fotoRef: a foto vem pelo endereço dela.' }) @MaxLength(500, { message: 'fotoRef: endereço comprido demais.' }) fotoRef?: string;
  @SeVier() @IsBoolean({ message: 'confirmado: true ou false.' }) confirmado?: boolean;
  @SeVier() @IsUUID('loose', { message: 'quemId: quem mediu vem pelo id.' }) quemId?: string;
  @SeVier() @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/, { message: 'medidoEm: a hora da medida, em UTC.' }) medidoEm?: string;
  @SeVier() @IsInt({ message: 'margemMs: número inteiro.' }) @Min(0, { message: 'margemMs: de 0 a 600000.' }) @Max(600_000, { message: 'margemMs: de 0 a 600000.' }) margemMs?: number;
}

export class CorrigirMedidaDto {
  @IsUUID('loose', UM_ID) id!: string;
  @IsString({ message: 'valor: escreva o número do visor.' }) @MaxLength(12, { message: 'valor: escreva só o número do visor.' }) valor!: string;
  @IsString({ message: 'motivo: escreva o que aconteceu.' }) @Length(3, 200, { message: 'motivo: de 3 a 200 letras.' }) @Matches(SEM_TEXTO, { message: 'motivo: escreva o que aconteceu.' }) motivo!: string;
  @SeVier() @IsBoolean({ message: 'confirmado: true ou false.' }) confirmado?: boolean;
}

export class DecisaoDto {
  @IsUUID('loose', UM_ID) id!: string;
  @SeVier() @IsUUID('loose', { message: 'medidaId: a medida vem pelo id dela.' }) medidaId?: string;
  @SeVier() @IsUUID('loose', { message: 'esfriamentoId: o que esfriou vem pelo id dele.' }) esfriamentoId?: string;
  @SeVier() @IsIn(['segue', 'separei', 'descartei'], { message: 'destino: "segue", "separei" ou "descartei".' }) destino?: DestinoDaComida;
  @SeVier() @IsString({ message: 'nota: escreva o que foi feito.' }) @Length(2, 200, { message: 'nota: de 2 a 200 letras.' }) @Matches(SEM_TEXTO, { message: 'nota: escreva o que foi feito.' }) nota?: string;
  @SeVier() @IsUUID('loose', { message: 'quemId: quem decidiu vem pelo id.' }) quemId?: string;
}

export class EsfriamentoDto extends LojaDto {
  @IsUUID('loose', UM_ID) id!: string;
  @IsString({ message: 'nome: o que está esfriando?' }) @Length(2, 60, { message: 'nome: de 2 a 60 letras.' }) @Matches(SEM_TEXTO, { message: 'nome: o que está esfriando?' }) nome!: string;
  @SeVier() @Matches(HORA, { message: 'saiuHora: use HH:MM.' }) saiuHora?: string;
}

export class OleoDto extends LojaDto {
  @IsUUID('loose', UM_ID) id!: string;
  @IsIn(['trocou', 'filtrou', 'nada'], { message: 'tipo: "trocou", "filtrou" ou "nada".' }) tipo!: TipoDoOleo;
  @SeVier() @IsNumber({ maxDecimalPlaces: 3 }, { message: 'quantidade: número com até 3 casas.' }) @Min(0.001, { message: 'quantidade: maior que zero.' }) @Max(100_000, { message: 'quantidade: confira o número.' }) quantidade?: number;
  @SeVier() @IsString({ message: 'unidade: a unidade que a tela mostrou.' }) @MaxLength(40, { message: 'unidade: comprida demais.' }) unidade?: string;
}

export class AmostraDto extends LojaDto {
  @IsUUID('loose', UM_ID) id!: string;
  @IsArray({ message: 'pratos: a lista de pratos.' })
  @ArrayMinSize(1, { message: 'pratos: escreva pelo menos um prato.' })
  @ArrayMaxSize(60, { message: 'pratos: até 60 por vez.' })
  @IsString({ each: true, message: 'pratos: cada prato é um texto.' })
  @Length(2, 60, { each: true, message: 'pratos: cada nome tem de 2 a 60 letras.' })
  @Matches(SEM_TEXTO, { each: true, message: 'pratos: há um prato sem nome.' })
  pratos!: string[];
  @SeVier() @IsInt({ message: 'gramas: número inteiro.' }) @Min(1, { message: 'gramas: confira o número.' }) @Max(5000, { message: 'gramas: confira o número.' }) gramas?: number;
}

const HORAS_DO_FRIO = { minimo: 1, maximo: 6 } as const;
export class AjustesDto extends LojaDto {
  @Matches(/^\d{1,20}$/, { message: 'versao: a versão dos ajustes que a tela leu.' }) versao!: string;
  @SeVier() @IsBoolean({ message: 'ligada: true ou false.' }) ligada?: boolean;
  @SeVier()
  @IsArray({ message: 'horasFrio: a lista de horas.' })
  @ArrayMinSize(HORAS_DO_FRIO.minimo, { message: 'horasFrio: pelo menos uma hora.' })
  @ArrayMaxSize(HORAS_DO_FRIO.maximo, { message: `horasFrio: até ${HORAS_DO_FRIO.maximo} horas.` })
  @ArrayUnique({ message: 'horasFrio: há uma hora repetida.' })
  @Matches(HORA, { each: true, message: 'horasFrio: use HH:MM.' })
  horasFrio?: string[];
  @SeVier() @IsIn([60, 120], { message: 'expostoMinutos: 60 ou 120.' }) expostoMinutos?: 60 | 120;
  @SeVier() @IsIn([15, 30, 60], { message: 'deNovoMinutos: 15, 30 ou 60.' }) deNovoMinutos?: 15 | 30 | 60;
  @OuNulo() @IsNumber({ maxDecimalPlaces: 1 }, { message: 'frioMax: número com até uma casa.' }) @Min(GRAU_MINIMO, { message: 'frioMax: confira a faixa.' }) @Max(GRAU_MAXIMO, { message: 'frioMax: confira a faixa.' }) frioMax?: number | null;
  @SeVier() @IsIn([180, 365, 1825], { message: 'guardarDias: 180, 365 ou 1825.' }) guardarDias?: 180 | 365 | 1825;
  @SeVier()
  @IsArray({ message: 'oleoProdutos: a lista de produtos.' })
  @ArrayMaxSize(200, { message: 'oleoProdutos: até 200 produtos.' })
  @ArrayUnique({ message: 'oleoProdutos: há um produto repetido.' })
  @IsUUID('loose', { each: true, message: 'oleoProdutos: cada produto vem pelo id dele.' })
  oleoProdutos?: string[];
  @OuNulo() @IsUUID('loose', { message: 'oleoInsumoId: o insumo vem pelo id dele.' }) oleoInsumoId?: string | null;
  @SeVier() @IsBoolean({ message: 'amostra: true ou false.' }) amostra?: boolean;
  @SeVier() @IsBoolean({ message: 'avisarEtiqueta: true ou false.' }) avisarEtiqueta?: boolean;
  @SeVier() @IsBoolean({ message: 'frasePacote: true ou false.' }) frasePacote?: boolean;
  @OuNulo() @IsUUID('loose', { message: 'pacoteImpressoraId: a impressora vem pelo id dela.' }) pacoteImpressoraId?: string | null;
}

class DoEquipamento extends LojaDto {
  @OuNulo()
  @IsArray({ message: 'horas: a lista de horas, ou nulo para as da loja.' })
  @ArrayMinSize(1, { message: 'horas: pelo menos uma hora.' })
  @ArrayMaxSize(24, { message: 'horas: até 24 horas.' })
  @ArrayUnique({ message: 'horas: há uma hora repetida.' })
  @Matches(HORA, { each: true, message: 'horas: use HH:MM.' })
  horas?: string[] | null;
  @OuNulo() @IsNumber({ maxDecimalPlaces: 1 }, { message: 'limite: número com até uma casa.' }) @Min(GRAU_MINIMO, { message: 'limite: confira a faixa.' }) @Max(GRAU_MAXIMO, { message: 'limite: confira a faixa.' }) limite?: number | null;
  @OuNulo() @Matches(HORA, { message: 'servicoDe: use HH:MM.' }) servicoDe?: string | null;
  @OuNulo() @Matches(HORA, { message: 'servicoAte: use HH:MM.' }) servicoAte?: string | null;
}

const UM_NOME = { message: 'nome: de 2 a 60 letras.' };
export class EquipamentoNovoDto extends DoEquipamento {
  @IsUUID('loose', UM_ID) id!: string;
  @IsString(UM_NOME) @Length(2, 60, UM_NOME) @Matches(SEM_TEXTO, UM_NOME) nome!: string;
  @IsIn([...TIPOS_DE_EQUIPAMENTO], { message: `tipo: ${TIPOS_DE_EQUIPAMENTO.join(', ')}.` }) tipo!: TipoDeEquipamento;
}
export class EquipamentoMudadoDto extends DoEquipamento {
  @Matches(/^\d{1,20}-[0-9a-f]{8}$/, { message: 'versao: a versão do equipamento que a tela leu.' }) versao!: string;
  @SeVier() @IsString(UM_NOME) @Length(2, 60, UM_NOME) @Matches(SEM_TEXTO, UM_NOME) nome?: string;
  @SeVier() @IsIn([...TIPOS_DE_EQUIPAMENTO], { message: `tipo: ${TIPOS_DE_EQUIPAMENTO.join(', ')}.` }) tipo?: TipoDeEquipamento;
  @SeVier() @IsBoolean({ message: 'emUso: true ou false.' }) emUso?: boolean;
}

export { lerPelaPorta };

const enderecoErrado = () => new BadRequestException({ message: 'O endereço pedido não existe.', code: 'CORPO_INVALIDO' });

/** O id que vem no endereço. */
export function idDaRota(id: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id ?? ''))) throw enderecoErrado();
  return id.toLowerCase();
}

/** O que o KDS abre, no endereço. */
export function alvoDaRota(alvo: string): AlvoDaCozinha {
  if (alvo !== 'aparelho' && alvo !== 'esfriamento') throw enderecoErrado();
  return alvo;
}
