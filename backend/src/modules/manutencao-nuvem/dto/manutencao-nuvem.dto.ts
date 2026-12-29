import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { idDaRota, lerPelaPorta, LojaDto, semCampos } from '../../cozinha/dto/cozinha.dto';
import { EMPRESAS_DE_CADA_VEZ, type EmpresasDeCadaVez, QUEM_MANDA, type QuemManda } from '../ajustes/ajustes-da-nuvem';
import { LIMITES_DA_CONTA, type LimiteDaConta } from '../consertos/conta-da-troca';
import { TIPOS_DO_PASSO, type TipoDoPasso } from '../luz/casos.leitura';
import { MINUTOS_FORA, type MinutosFora } from '../luz/queda.regras';
import { O_QUE_ATE } from '../orcamentos/orcamentos.regras';

export { idDaRota, lerPelaPorta, LojaDto, semCampos };

// AS PORTAS DA MANUTENÇÃO QUE É SÓ DA NUVEM (M2 a M4) — V100 e V158: o corpo e a consulta chegam crus e são conferidos pela classe, com o campo
// de fora recusado: 400 com o nome dele, nada lido nem gravado. O que depende do aparelho, da loja, do dia ou de quem pede é conferido no
// serviço. "A ficha" = a gaveta do aparelho; "o serviço" = a gaveta da agenda; "o caso" = a gaveta de "Queimou com a luz".
//
// | Rota (depois de /manutencao-nuvem)       | Quem manda                          | Campo                   | Regra                                |
// |------------------------------------------|-------------------------------------|-------------------------|--------------------------------------|
// | GET  /pede, /consertos, /luz             | a agenda, os aparelhos, a luz       | (nenhum)                | a loja é a do seletor do topo        |
// | GET  /consertos/:id                      | a ficha                             | (nenhum)                |                                      |
// | POST /consertos/:id/conserto             | "Anotar um conserto" e "Corrigir"   | id, versao, dia         | uuid (a chave); a lida; AAAA-MM-DD   |
// |                                          |                                     | peca?, valorCentavos?   | 1 a 120 letras; sem o valor = "não sei" |
// |                                          |                                     | pedidoId?, noLugarDe?   | uuid: o pedido; a anotação corrigida |
// | POST /consertos/:id/preco-de-um-novo     | "Quanto custa um novo"              | id, versao, dia, valorCentavos | de 1 para cima                |
// | POST /consertos/:id/decisao              | "Vou consertar", "Vou trocar"       | id, versao, decisao, pct | a porcentagem que a tela mostrou    |
// | POST /consertos/:id/desfazer             | "Desfazer"                          | id, versao, anotacaoId  | uuid                                 |
// | GET  /orcamentos/novo                    | "Pedir orçamento"                   | servicoId? ou aparelhoId? | um dos dois                        |
// | GET  /orcamentos/empresas                | "Outra empresa"                     | busca?                  | até 60 letras                        |
// | GET  /orcamentos/do-servico/:id          | o serviço                           | (nenhum)                |                                      |
// | GET  /orcamentos/:id                     | os orçamentos lado a lado           | (nenhum)                |                                      |
// | POST /orcamentos                         | "Pedir orçamento"                   | id, servicoId? ou aparelhoId?, oQue, ate | 2 a 200 letras; dia ou nulo |
// |                                          |                                     | empresas                | 1 a 3 { id, fornecedorId? ou nome?, precoCentavos?, vemEm?, inclui? } |
// | POST /orcamentos/:id/previa              | o diálogo de mandar                 | empresas                | 1 a 3 ids                            |
// | POST /orcamentos/:id/mandar              | "Mandar"                            | enviar, itens, tentativa, pin? | o corpo do envio das compras   |
// | POST /orcamentos/:id/resolver            | "Ela recebeu", "Não chegou"         | envioId, recebeu        | uuid; sim ou não                     |
// | POST /orcamentos/:id/resposta            | "Anotar o que ela respondeu"        | versao, empresaId, precoCentavos, vemEm, inclui, naoFaz | nulos: ela não disse |
// | POST /orcamentos/:id/escolher            | "Escolher" e "Desfazer a escolha"   | versao, empresaId       | nulo = ninguém                       |
// | POST /orcamentos/:id/encerrar            | "Encerrar"                          | versao                  | a lida                               |
// | GET  /luz/novo                           | "Queimou com a luz", na ficha       | aparelhoId              | uuid                                 |
// | POST /luz/quedas/:id/resposta            | a pergunta da queda                 | versao, resposta        | nada_parou ou nao_foi_luz            |
// | POST /luz/casos                          | "Abrir o caso"                      | id, aparelhoId, quedaId? ou caiuDia e caiuHora, voltouDia?, voltouHora? | |
// |                                          |                                     | oQueHouve, guardaComida, instalacao? | 2 a 300 letras; sim ou não; até 40 |
// | GET  /luz/casos/:id                      | o caso                              | (nenhum)                |                                      |
// | PUT  /luz/casos/:id                      | o caso, só o que mudou              | versao, oQueHouve?, guardaComida?, instalacao?, comida?, caiuDia?, caiuHora?, voltouDia?, voltouHora? | |
// | POST /luz/casos/:id/passo                | os botões de "O que fazer agora"    | id, versao, tipo, dia, hora?, numero?, como?, valorCentavos?, nota?, fotoRef? | por tipo |
// | POST /luz/casos/:id/desfazer             | "Desfazer o último passo"           | id, versao, passoId     | uuid                                 |
// | GET  /ajustes                            | Configurações › Manutenção          | lojaId?                 | uuid                                 |
// | PUT  /ajustes                            | os ajustes, só o que mudou          | versao, lojaId?         | a lida; uuid                         |
// |                                          |                                     | limitePct?, quemManda?, quantasEmpresas?, perguntaQueda?, foraMinutos? | a opção de cada um |

/** Ausente = não mexe. Presente tem de valer, e nulo não vale. */
const SeVier = () => ValidateIf((_o, v) => v !== undefined);
/** Ausente = não mexe; nulo = tira o que estava. */
const OuNulo = () => ValidateIf((_o, v) => v !== undefined && v !== null);
/** Sempre vem; nulo = ela não disse. */
const NuloVale = () => ValidateIf((_o, v) => v !== null);

const UM_ID = { message: 'id: a anotação vem com o id dela.' };
const DA_LOJA = { message: 'lojaId: a loja vem pelo id dela.' };
const VERSAO = /^\d{1,20}-\d{1,9}$/;
const A_VERSAO = { message: 'versao: a versão que a tela leu.' };
const DIA = /^\d{4}-\d{2}-\d{2}$/;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const COM_LETRA = /\S/;
const DUAS_LETRAS = /\S[\s\S]*\S/;
/** O mesmo teto da agenda: acima disto, é erro de digitação. */
export const VALOR_MAXIMO = 100_000_000;
const VALOR = { message: 'valorCentavos: em centavos, inteiro.' };
const PRECO = { message: 'precoCentavos: em centavos, inteiro.' };

// ───────────────────────────────────────────── os consertos ─────────────────────────────────

class NaHistoria {
  @IsUUID('loose', UM_ID) id!: string;
  @Matches(VERSAO, A_VERSAO) versao!: string;
}

export class ConsertoDto extends NaHistoria {
  @Matches(DIA, { message: 'dia: use AAAA-MM-DD.' }) dia!: string;
  @SeVier() @IsString({ message: 'peca: até 120 letras.' }) @Length(1, 120, { message: 'peca: até 120 letras.' }) @Matches(COM_LETRA, { message: 'peca: escreva a peça.' }) peca?: string;
  @SeVier() @IsInt(VALOR) @Min(0, VALOR) @Max(VALOR_MAXIMO, { message: 'valorCentavos: confira o valor.' }) valorCentavos?: number;
  @SeVier() @IsUUID('loose', { message: 'pedidoId: o pedido vem pelo id dele.' }) pedidoId?: string;
  @SeVier() @IsUUID('loose', { message: 'noLugarDe: a anotação corrigida vem pelo id dela.' }) noLugarDe?: string;
}

export class PrecoDeUmNovoDto extends NaHistoria {
  @Matches(DIA, { message: 'dia: use AAAA-MM-DD.' }) dia!: string;
  @IsInt(VALOR) @Min(1, { message: 'valorCentavos: maior que zero.' }) @Max(VALOR_MAXIMO, { message: 'valorCentavos: confira o valor.' }) valorCentavos!: number;
}

export class DecisaoDto extends NaHistoria {
  @IsIn(['consertar', 'trocar'], { message: 'decisao: "consertar" ou "trocar".' }) decisao!: 'consertar' | 'trocar';
  @IsInt({ message: 'pct: a porcentagem que a tela mostrou.' }) @Min(0, { message: 'pct: a porcentagem que a tela mostrou.' }) @Max(1_000_000, { message: 'pct: a porcentagem que a tela mostrou.' }) pct!: number;
}

export class DesfazerAnotacaoDto extends NaHistoria {
  @IsUUID('loose', { message: 'anotacaoId: a anotação vem pelo id dela.' }) anotacaoId!: string;
}

// ───────────────────────────────────────────── os orçamentos ─────────────────────────────────

/** A versão do orçamento, da queda e do caso é um contador. */
const CONTADOR = { message: 'versao: a versão que a tela leu.' };
export class ComVersao {
  @IsInt(CONTADOR) @Min(1, CONTADOR) versao!: number;
}

const DO_SERVICO = { message: 'servicoId: a manutenção vem pelo id dela.' };
const DO_APARELHO = { message: 'aparelhoId: o aparelho vem pelo id dele.' };
export class DeQueOrcamentoDto {
  @SeVier() @IsUUID('loose', DO_SERVICO) servicoId?: string;
  @SeVier() @IsUUID('loose', DO_APARELHO) aparelhoId?: string;
}

export class ProcurarEmpresaDto {
  @SeVier() @IsString({ message: 'busca: escreva o nome.' }) @MaxLength(60, { message: 'busca: até 60 letras.' }) busca?: string;
}

const INCLUI = { message: 'inclui: de 1 a 300 letras.' };
class EmpresaDoOrcamento {
  @IsUUID('loose', { message: 'empresas: cada empresa vem com o id da linha dela.' }) id!: string;
  @SeVier() @IsUUID('loose', { message: 'fornecedorId: o cadastro vem pelo id dele.' }) fornecedorId?: string;
  @SeVier() @IsString({ message: 'nome: de 2 a 120 letras.' }) @Length(2, 120, { message: 'nome: de 2 a 120 letras.' }) @Matches(DUAS_LETRAS, { message: 'nome: de 2 a 120 letras.' }) nome?: string;
  /** Já veio com a resposta: "Já tenho um orçamento". */
  @SeVier() @IsInt(PRECO) @Min(0, PRECO) @Max(VALOR_MAXIMO, { message: 'precoCentavos: confira o valor.' }) precoCentavos?: number;
  @SeVier() @Matches(DIA, { message: 'vemEm: use AAAA-MM-DD.' }) vemEm?: string;
  @SeVier() @IsString(INCLUI) @Length(1, 300, INCLUI) @Matches(COM_LETRA, INCLUI) inclui?: string;
}

const O_QUE = { message: `oQue: de 2 a ${O_QUE_ATE} letras.` };
export class OrcamentoNovoDto extends DeQueOrcamentoDto {
  @IsUUID('loose', UM_ID) id!: string;
  @IsString(O_QUE) @Length(2, O_QUE_ATE, O_QUE) @Matches(DUAS_LETRAS, O_QUE) oQue!: string;
  @NuloVale() @Matches(DIA, { message: 'ate: use AAAA-MM-DD, ou nulo.' }) ate!: string | null;
  @IsArray({ message: 'empresas: a lista de quem vai orçar.' })
  @ArrayMinSize(1, { message: 'empresas: ao menos uma.' })
  @ArrayMaxSize(3, { message: 'empresas: até 3 de cada vez.' })
  @ArrayUnique((e: EmpresaDoOrcamento) => e?.id, { message: 'empresas: cada uma uma vez só.' })
  @ValidateNested({ each: true })
  @Type(() => EmpresaDoOrcamento)
  empresas!: EmpresaDoOrcamento[];
}

export class PreviaDoOrcamentoDto {
  @IsArray({ message: 'empresas: a lista de para quem vai.' })
  @ArrayMinSize(1, { message: 'empresas: ao menos uma.' })
  @ArrayMaxSize(3, { message: 'empresas: até 3 de cada vez.' })
  @ArrayUnique({ message: 'empresas: cada uma uma vez só.' })
  @IsUUID('loose', { each: true, message: 'empresas: cada empresa vem pelo id da linha dela.' })
  empresas!: string[];
}

export class ResolverEnvioDto {
  @IsUUID('loose', { message: 'envioId: a mensagem vem pelo id dela.' }) envioId!: string;
  @IsBoolean({ message: 'recebeu: sim ou não.' }) recebeu!: boolean;
}

const DA_EMPRESA = { message: 'empresaId: a empresa vem pelo id da linha dela.' };
export class RespostaDaEmpresaDto extends ComVersao {
  @IsUUID('loose', DA_EMPRESA) empresaId!: string;
  @NuloVale() @IsInt(PRECO) @Min(0, PRECO) @Max(VALOR_MAXIMO, { message: 'precoCentavos: confira o valor.' }) precoCentavos!: number | null;
  @NuloVale() @Matches(DIA, { message: 'vemEm: use AAAA-MM-DD, ou nulo.' }) vemEm!: string | null;
  @NuloVale() @IsString(INCLUI) @Length(1, 300, INCLUI) @Matches(COM_LETRA, INCLUI) inclui!: string | null;
  @IsBoolean({ message: 'naoFaz: sim ou não.' }) naoFaz!: boolean;
}

export class EscolherDto extends ComVersao {
  @NuloVale() @IsUUID('loose', DA_EMPRESA) empresaId!: string | null;
}

// ───────────────────────────────────────────── a luz ──────────────────────────────────────

export class CasoDeQuemDto {
  @IsUUID('loose', DO_APARELHO) aparelhoId!: string;
}

export class QuedaRespondidaDto extends ComVersao {
  @IsIn(['nada_parou', 'nao_foi_luz'], { message: 'resposta: "nada_parou" ou "nao_foi_luz".' }) resposta!: 'nada_parou' | 'nao_foi_luz';
}

const O_QUE_HOUVE = { message: 'oQueHouve: de 2 a 300 letras.' };
const INSTALACAO = { message: 'instalacao: de 1 a 40 letras.' };
export class CasoNovoDto {
  @IsUUID('loose', UM_ID) id!: string;
  @IsUUID('loose', DO_APARELHO) aparelhoId!: string;
  /** Uma das quedas que o servidor da loja mostrou. Sem ela, a pessoa informa a hora. */
  @SeVier() @IsUUID('loose', { message: 'quedaId: a queda vem pelo id dela.' }) quedaId?: string;
  @SeVier() @Matches(DIA, { message: 'caiuDia: use AAAA-MM-DD.' }) caiuDia?: string;
  @SeVier() @Matches(HORA, { message: 'caiuHora: use HH:MM.' }) caiuHora?: string;
  @SeVier() @Matches(DIA, { message: 'voltouDia: use AAAA-MM-DD.' }) voltouDia?: string;
  @SeVier() @Matches(HORA, { message: 'voltouHora: use HH:MM.' }) voltouHora?: string;
  @IsString(O_QUE_HOUVE) @Length(2, 300, O_QUE_HOUVE) @Matches(DUAS_LETRAS, O_QUE_HOUVE) oQueHouve!: string;
  @IsBoolean({ message: 'guardaComida: sim ou não.' }) guardaComida!: boolean;
  @SeVier() @IsString(INSTALACAO) @Length(1, 40, INSTALACAO) @Matches(COM_LETRA, INSTALACAO) instalacao?: string;
}

export class CasoMudadoDto extends ComVersao {
  @SeVier() @IsString(O_QUE_HOUVE) @Length(2, 300, O_QUE_HOUVE) @Matches(DUAS_LETRAS, O_QUE_HOUVE) oQueHouve?: string;
  @SeVier() @IsBoolean({ message: 'guardaComida: sim ou não.' }) guardaComida?: boolean;
  @OuNulo() @IsString(INSTALACAO) @Length(1, 40, INSTALACAO) @Matches(COM_LETRA, INSTALACAO) instalacao?: string | null;
  /** As linhas do desperdício que entram no texto da comida. */
  @SeVier()
  @IsArray({ message: 'comida: a lista do que se perdeu.' })
  @ArrayMaxSize(200, { message: 'comida: até 200 linhas.' })
  @ArrayUnique({ message: 'comida: cada linha uma vez só.' })
  @IsUUID('loose', { each: true, message: 'comida: cada linha vem pelo id dela.' })
  comida?: string[];
  @SeVier() @Matches(DIA, { message: 'caiuDia: use AAAA-MM-DD.' }) caiuDia?: string;
  @SeVier() @Matches(HORA, { message: 'caiuHora: use HH:MM.' }) caiuHora?: string;
  @SeVier() @Matches(DIA, { message: 'voltouDia: use AAAA-MM-DD.' }) voltouDia?: string;
  @SeVier() @Matches(HORA, { message: 'voltouHora: use HH:MM.' }) voltouHora?: string;
}

const NUMERO = { message: 'numero: de 1 a 60 letras.' };
const NOTA = { message: 'nota: de 1 a 300 letras.' };
export class PassoDto extends ComVersao {
  @IsUUID('loose', UM_ID) id!: string;
  @IsIn([...TIPOS_DO_PASSO], { message: `tipo: ${TIPOS_DO_PASSO.join(', ')}.` }) tipo!: TipoDoPasso;
  @Matches(DIA, { message: 'dia: use AAAA-MM-DD.' }) dia!: string;
  @SeVier() @Matches(HORA, { message: 'hora: use HH:MM.' }) hora?: string;
  @SeVier() @IsString(NUMERO) @Length(1, 60, NUMERO) @Matches(COM_LETRA, NUMERO) numero?: string;
  @SeVier() @IsString({ message: 'como: uma das opções da tela.' }) @MaxLength(20, { message: 'como: uma das opções da tela.' }) como?: string;
  @SeVier() @IsInt(VALOR) @Min(0, VALOR) @Max(VALOR_MAXIMO, { message: 'valorCentavos: confira o valor.' }) valorCentavos?: number;
  @SeVier() @IsString(NOTA) @Length(1, 300, NOTA) @Matches(COM_LETRA, NOTA) nota?: string;
  @SeVier() @IsString({ message: 'fotoRef: a foto vem pelo endereço dela.' }) @MaxLength(500, { message: 'fotoRef: endereço comprido demais.' }) fotoRef?: string;
}

export class DesfazerPassoDto extends ComVersao {
  @IsUUID('loose', UM_ID) id!: string;
  @IsUUID('loose', { message: 'passoId: o passo vem pelo id dele.' }) passoId!: string;
}

// ───────────────────────────────────────────── os ajustes ──────────────────────────────────

export class AjustesDaNuvemDto {
  /** "0" = nunca mudaram: valem os de fábrica. */
  @Matches(/^\d{1,20}(-\d{1,9})?$/, A_VERSAO) versao!: string;
  @SeVier() @IsUUID('loose', DA_LOJA) lojaId?: string;
  @SeVier() @IsIn([...LIMITES_DA_CONTA], { message: `limitePct: ${LIMITES_DA_CONTA.join(', ')}.` }) limitePct?: LimiteDaConta;
  @SeVier() @IsIn([...QUEM_MANDA], { message: 'quemManda: "gerente" ou "presidente".' }) quemManda?: QuemManda;
  @SeVier() @IsIn([...EMPRESAS_DE_CADA_VEZ], { message: 'quantasEmpresas: 1, 2 ou 3.' }) quantasEmpresas?: EmpresasDeCadaVez;
  @SeVier() @IsBoolean({ message: 'perguntaQueda: sim ou não.' }) perguntaQueda?: boolean;
  @SeVier() @IsIn([...MINUTOS_FORA], { message: `foraMinutos: ${MINUTOS_FORA.join(', ')}.` }) foraMinutos?: MinutosFora;
}
