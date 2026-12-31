import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, Validate, ValidateIf, type ValidationArguments,
  ValidatorConstraint, ValidatorConstraintInterface,
} from 'class-validator';
import { ehDia } from '../../../common/regras-escala';
import { PRIMEIRO_AVISO, RAMOS_DO_SERVICO, TIPOS_DE_CONTRATO, type PrimeiroAviso, type RamoDoServico, type TipoDeContrato } from '../contratos.regras';
import type { QualData } from '../contratos.historia';
import { GARANTIAS, type Garantia } from '../data-que-vale';
import { PECAS_DA_PASTA, type PecaDaPasta } from '../pasta.itens';
import { RESPOSTAS, type Resposta } from '../recados.textos';

// AS PORTAS DOS CONTRATOS (V100 e V158): o corpo chega cru e é conferido pela classe com `lerPelaPorta` (`convocacao/dto/oferta.dto.ts`): campo de
// fora = 400 com o nome, nada lido nem gravado. Quem manda cada campo é a tela de Vencimentos › Contratos (protótipo
// `mockups/regem-caixa-e-contratos.html`). Dinheiro, sempre em centavos inteiros; porcentagem, em centésimos (626 = 6,26%).
//
// | Rota (/contratos-da-loja)           | Quem manda (a tela)          | Campo                         | Regra                                                 |
// |-------------------------------------|------------------------------|-------------------------------|-------------------------------------------------------|
// | POST /                              | "Guardar um contrato"        | id                            | nasce na tela: a repetição não guarda outro           |
// |                                     |                              | tipo, ramo?                   | um dos seis; o ramo é só do serviço                   |
// |                                     |                              | nome                          | 1 a 80 letras                                         |
// |                                     |                              | lojaId                        | a loja, ou nulo = todas                               |
// |                                     |                              | (os dados abaixo)?            | só o que a pessoa preencheu                           |
// | PUT  /:id                           | "Mudar os dados"             | versao                        | a que a tela mostrou                                  |
// |                                     |                              | (os dados abaixo)?            | só o que mudou; nulo = apagar                         |
// | POST /:id/papel (com arquivo ou não)| "Guardar o papel"            | arquivo ou papelId            | um dos dois: a foto ou o PDF, ou um papel já guardado |
// |                                     |                              | lojaId?                       | onde guardar, no contrato que vale para todas         |
// | POST /:id/conferir                  | "Conferir a data"            | versao, dia                   | o dia do papel que a pessoa viu                       |
// | POST /:id/data                      | "Corrigir uma data"          | versao, qual, dia ou mes      | fim e começo levam o dia; o reajuste, o mês           |
// | POST /:id/reajuste                  | "Conferir o boleto"          | id, versao, mes, indiceMes    | AAAA-MM                                               |
// |                                     |                              | baseCentavos, veioCentavos    | maior que zero                                        |
// |                                     |                              | indice, indiceCentesimos, fonte | o nome, a porcentagem e de onde a pessoa a tirou    |
// |                                     |                              | certoCentavos                 | a conta que a tela mostrou: se a daqui é outra, 409   |
// | POST /:id/reajuste/:rid/desfazer    | "Tirar a conta"              | versao                        |                                                       |
// | POST /:id/exclusividade             | "Fazer a conta de um mês"    | versao e os seis da conta     | centavos e centésimos                                 |
// | POST /:id/quedas                    | "Anotar uma queda"           | id, dia, das, ate             | HH:MM; a que passa da meia-noite acaba no outro dia   |
// | POST /:id/quedas/:qid/tirar         | "Tirar"                      | (nenhum)                      |                                                       |
// | POST /:id/certificado               | "O certificado chegou"       | versao, ate                   | de hoje em diante                                     |
// | POST /:id/lembrete                  | "Lembrar num dia"            | versao, dia                   | de amanhã em diante, ou nulo = tirar                  |
// | POST /:id/encerrar, /:id/voltar     | "Acabou para a loja"         | versao                        |                                                       |
// | GET  /:id/resposta (consulta)       | "Responder"                  | qual                          | uma das três                                          |
// | POST /:id/recado/:qual              | "Pedir…", "Escrever…"        | (nenhum)                      | o recado do contrato, pronto para ler                 |
// | POST /recados/compra                | "Mandar pelo Regem", no caixa | chave                        | compra-1 ou compra-2                                  |
// | POST /recados/mandar                | "Mandar"                     | enviar, itens (1), tentativa, pin? | o corpo do envio das compras (`MandarDto`), sem marcas |
// | POST /recados/:envioId/resolver     | "Recebeu" e "Não chegou"     | recebeu                       | sim ou não                                            |
// | POST /recados/:envioId/resposta     | "Responderam"                | texto?                        | o que escreveram, até 4.000 letras                    |
// | POST /:id/pasta/arquivo             | "Baixar a pasta"             | itens                         | 1 a 6 linhas da pasta, cada uma uma vez               |
// | POST /:id/pasta/mandar              | "Mandar a pasta ao advogado" | itens, para, visto            | o que foi marcado, quem recebe e a marca do que a tela mostrou |
// |                                     |                              | escrito, pin, chave           | "enviar N"; o PIN de aprovação; uma por toque         |
// | POST /:id/pasta/:pid/lembrar, /parar | "Lembrar" e "Parar o link" | (nenhum)                      |                                                       |
// | PUT  /ajustes                       | os ajustes                   | versao, primeiroAviso?, conferirReajuste? | só os que mudaram                         |

const MAIOR_VALOR = 100_000_000_000;

@ValidatorConstraint({ name: 'diaDoCalendario' })
class DiaDoCalendario implements ValidatorConstraintInterface {
  validate(v: unknown) {
    return typeof v === 'string' && ehDia(v) && v >= '1950-01-01' && v <= '2100-12-31';
  }
  defaultMessage(a?: ValidationArguments) {
    return `${a?.property ?? 'dia'}: um dia do calendário, no formato AAAA-MM-DD.`;
  }
}
const umDe = (campo: string, L: readonly unknown[]) => ({ message: `${campo}: um destes: ${L.join(', ')}.` });
const naoApaga = (campo: string) => (o: object) => (o as Record<string, unknown>)[campo] !== null && (o as Record<string, unknown>)[campo] !== undefined;
const letras = (campo: string, n: number) => ({ message: `${campo}: de 1 a ${n} letras.` });
const MES = /^20\d{2}-(0[1-9]|1[0-2])$/;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

/** O que a pessoa escreve de um contrato. Nulo apaga; o que não veio fica como está. */
export class DadosDto {
  @ValidateIf(naoApaga('comQuem'))
  @IsString(letras('comQuem', 120))
  @Length(1, 120, letras('comQuem', 120))
  comQuem?: string | null;

  @ValidateIf(naoApaga('fornecedorId'))
  @IsUUID('loose', { message: 'fornecedorId: um dos fornecedores da lista.' })
  fornecedorId?: string | null;

  @ValidateIf(naoApaga('valorCentavos'))
  @IsInt({ message: 'valorCentavos: um número inteiro de centavos.' })
  @Min(1, { message: 'valorCentavos: maior que zero.' })
  @Max(MAIOR_VALOR, { message: 'valorCentavos: confira o valor.' })
  valorCentavos?: number | null;

  @ValidateIf(naoApaga('diaDoMes'))
  @IsInt({ message: 'diaDoMes: de 1 a 31.' })
  @Min(1, { message: 'diaDoMes: de 1 a 31.' })
  @Max(31, { message: 'diaDoMes: de 1 a 31.' })
  diaDoMes?: number | null;

  @ValidateIf(naoApaga('comecaEm'))
  @Validate(DiaDoCalendario)
  comecaEm?: string | null;

  // ── do aluguel ──
  @ValidateIf(naoApaga('indice'))
  @IsString(letras('indice', 40))
  @Length(1, 40, letras('indice', 40))
  indice?: string | null;

  @ValidateIf(naoApaga('mesDoReajuste'))
  @IsInt({ message: 'mesDoReajuste: de 1 a 12.' })
  @Min(1, { message: 'mesDoReajuste: de 1 a 12.' })
  @Max(12, { message: 'mesDoReajuste: de 1 a 12.' })
  mesDoReajuste?: number | null;

  @ValidateIf(naoApaga('garantias'))
  @IsArray({ message: 'garantias: a lista das garantias; vazia = nenhuma.' })
  @ArrayMaxSize(GARANTIAS.length, { message: 'garantias: cada uma uma vez só.' })
  @ArrayUnique({ message: 'garantias: cada uma uma vez só.' })
  @IsIn([...GARANTIAS], { each: true, ...umDe('garantias', GARANTIAS) })
  garantias?: Garantia[] | null;

  @ValidateIf(naoApaga('naMatricula'))
  @IsBoolean({ message: 'naMatricula: sim ou não.' })
  naMatricula?: boolean | null;

  // ── do seguro ──
  @ValidateIf(naoApaga('incendioCentavos'))
  @IsInt({ message: 'incendioCentavos: um número inteiro de centavos.' })
  @Min(1, { message: 'incendioCentavos: maior que zero.' })
  @Max(MAIOR_VALOR, { message: 'incendioCentavos: confira o valor.' })
  incendioCentavos?: number | null;

  @ValidateIf(naoApaga('equipamentosCentavos'))
  @IsInt({ message: 'equipamentosCentavos: um número inteiro de centavos.' })
  @Min(1, { message: 'equipamentosCentavos: maior que zero.' })
  @Max(MAIOR_VALOR, { message: 'equipamentosCentavos: confira o valor.' })
  equipamentosCentavos?: number | null;

  // ── dos serviços, do emprestado e da proposta ──
  @ValidateIf(naoApaga('sobre'))
  @IsString(letras('sobre', 200))
  @Length(1, 200, letras('sobre', 200))
  sobre?: string | null;

  @ValidateIf(naoApaga('onde'))
  @IsString(letras('onde', 80))
  @Length(1, 80, letras('onde', 80))
  onde?: string | null;

  @ValidateIf(naoApaga('meses'))
  @IsInt({ message: 'meses: de 1 a 120.' })
  @Min(1, { message: 'meses: de 1 a 120.' })
  @Max(120, { message: 'meses: de 1 a 120.' })
  meses?: number | null;

  @ValidateIf(naoApaga('menosComissaoCentesimos'))
  @IsInt({ message: 'menosComissaoCentesimos: 300 são 3 pontos.' })
  @Min(0, { message: 'menosComissaoCentesimos: de 0 a 100 pontos.' })
  @Max(10_000, { message: 'menosComissaoCentesimos: de 0 a 100 pontos.' })
  menosComissaoCentesimos?: number | null;

  @ValidateIf(naoApaga('seSairAntes'))
  @IsString(letras('seSairAntes', 200))
  @Length(1, 200, letras('seSairAntes', 200))
  seSairAntes?: string | null;
}
/** Os que ficam em `contrato_loja.dados`, e de que contrato cada um é. */
export const DOS_DADOS = {
  indice: ['aluguel'], mesDoReajuste: ['aluguel'], garantias: ['aluguel'], naMatricula: ['aluguel'],
  incendioCentavos: ['seguro'], equipamentosCentavos: ['seguro'],
  sobre: ['servico', 'emprestado', 'proposta'], onde: ['emprestado'],
  meses: ['proposta'], menosComissaoCentesimos: ['proposta'], seSairAntes: ['proposta'],
} as const satisfies Partial<Record<keyof DadosDto, readonly TipoDeContrato[]>>;
export type CampoDosDados = keyof typeof DOS_DADOS;

export class GuardarDto extends DadosDto {
  @IsUUID('loose', { message: 'id: o que nasceu na tela.' })
  id!: string;

  @IsIn([...TIPOS_DE_CONTRATO], umDe('tipo', TIPOS_DE_CONTRATO))
  tipo!: TipoDeContrato;

  @ValidateIf((o: GuardarDto) => o.tipo === 'servico' || o.ramo !== undefined)
  @IsIn([...RAMOS_DO_SERVICO], umDe('ramo', RAMOS_DO_SERVICO))
  ramo?: RamoDoServico;

  @IsString(letras('nome', 80))
  @Length(1, 80, letras('nome', 80))
  nome!: string;

  @ValidateIf((o: GuardarDto) => o.lojaId !== null)
  @IsUUID('loose', { message: 'lojaId: a loja do contrato, ou nulo para todas.' })
  lojaId!: string | null;

  /** O fim do contrato, a data de responder, o fim da fidelidade ou até quando a marca vale: a pessoa leu no papel. */
  @ValidateIf(naoApaga('acabaEm'))
  @Validate(DiaDoCalendario)
  acabaEm?: string | null;
}

export class ComVersao {
  @IsInt({ message: 'versao: a que a tela mostrou.' })
  @Min(0, { message: 'versao: a que a tela mostrou.' })
  versao!: number;
}
export class MudarDto extends DadosDto {
  @IsInt({ message: 'versao: a que a tela mostrou.' })
  @Min(0, { message: 'versao: a que a tela mostrou.' })
  versao!: number;

  @IsOptional()
  @IsString(letras('nome', 80))
  @Length(1, 80, letras('nome', 80))
  nome?: string;
}

/** Num formulário com arquivo tudo chega em texto: o papel já guardado, ou a loja onde guardar o de um contrato de todas elas. */
export class PapelDto {
  @IsOptional()
  @IsUUID('loose', { message: 'lojaId: a loja onde o papel fica guardado.' })
  lojaId?: string;

  @IsOptional()
  @IsUUID('loose', { message: 'papelId: um papel guardado em Vencimentos.' })
  papelId?: string;
}

export class ConferirDto extends ComVersao {
  @Validate(DiaDoCalendario)
  dia!: string;
}

const QUAIS_DATAS = ['fim', 'comeco', 'mes_reajuste'] as const satisfies readonly QualData[];
export class DataDto extends ComVersao {
  @IsIn([...QUAIS_DATAS], umDe('qual', QUAIS_DATAS))
  qual!: QualData;

  @ValidateIf((o: DataDto) => o.qual !== 'mes_reajuste' || o.dia !== undefined)
  @Validate(DiaDoCalendario)
  dia?: string;

  @ValidateIf((o: DataDto) => o.qual === 'mes_reajuste' || o.mes !== undefined)
  @IsInt({ message: 'mes: de 1 a 12.' })
  @Min(1, { message: 'mes: de 1 a 12.' })
  @Max(12, { message: 'mes: de 1 a 12.' })
  mes?: number;
}

export class ReajusteDto extends ComVersao {
  @IsUUID('loose', { message: 'id: o que nasceu na tela.' })
  id!: string;

  @Matches(MES, { message: 'mes: no formato AAAA-MM.' })
  mes!: string;

  @IsInt({ message: 'baseCentavos: um número inteiro de centavos.' })
  @Min(1, { message: 'baseCentavos: maior que zero.' })
  @Max(MAIOR_VALOR, { message: 'baseCentavos: confira o valor.' })
  baseCentavos!: number;

  @IsInt({ message: 'veioCentavos: um número inteiro de centavos.' })
  @Min(1, { message: 'veioCentavos: maior que zero.' })
  @Max(MAIOR_VALOR, { message: 'veioCentavos: confira o valor.' })
  veioCentavos!: number;

  @IsString(letras('indice', 40))
  @Length(1, 40, letras('indice', 40))
  indice!: string;

  @IsInt({ message: 'indiceCentesimos: 626 é 6,26%.' })
  @Min(-5000, { message: 'indiceCentesimos: de -50% a 100%.' })
  @Max(10_000, { message: 'indiceCentesimos: de -50% a 100%.' })
  indiceCentesimos!: number;

  @Matches(MES, { message: 'indiceMes: no formato AAAA-MM.' })
  indiceMes!: string;

  @IsString(letras('fonte', 120))
  @Length(1, 120, letras('fonte', 120))
  fonte!: string;

  @IsInt({ message: 'certoCentavos: a conta que a tela mostrou.' })
  certoCentavos!: number;
}

export class ExclusividadeDto extends ComVersao {
  @IsString(letras('ondeFica', 40))
  @Length(1, 40, letras('ondeFica', 40))
  ondeFica!: string;

  @IsInt({ message: 'vendeOndeFicaCentavos: um número inteiro de centavos.' })
  @Min(0, { message: 'vendeOndeFicaCentavos: zero ou mais.' })
  @Max(MAIOR_VALOR, { message: 'vendeOndeFicaCentavos: confira o valor.' })
  vendeOndeFicaCentavos!: number;

  @IsString(letras('ondeSai', 40))
  @Length(1, 40, letras('ondeSai', 40))
  ondeSai!: string;

  @IsInt({ message: 'vendeOndeSaiCentavos: um número inteiro de centavos.' })
  @Min(0, { message: 'vendeOndeSaiCentavos: zero ou mais.' })
  @Max(MAIOR_VALOR, { message: 'vendeOndeSaiCentavos: confira o valor.' })
  vendeOndeSaiCentavos!: number;

  @IsInt({ message: 'sobraCentesimos: 2200 é 22%.' })
  @Min(0, { message: 'sobraCentesimos: de 0 a 100%.' })
  @Max(10_000, { message: 'sobraCentesimos: de 0 a 100%.' })
  sobraCentesimos!: number;

  @IsInt({ message: 'menosComissaoCentesimos: 300 são 3 pontos.' })
  @Min(0, { message: 'menosComissaoCentesimos: de 0 a 100 pontos.' })
  @Max(10_000, { message: 'menosComissaoCentesimos: de 0 a 100 pontos.' })
  menosComissaoCentesimos!: number;
}

export class QuedaDto {
  @IsUUID('loose', { message: 'id: o que nasceu na tela.' })
  id!: string;

  @Validate(DiaDoCalendario)
  dia!: string;

  @Matches(HORA, { message: 'das: a hora em que caiu, HH:MM.' })
  das!: string;

  @Matches(HORA, { message: 'ate: a hora em que voltou, HH:MM.' })
  ate!: string;
}

export class CertificadoDto extends ComVersao {
  @Validate(DiaDoCalendario)
  ate!: string;
}
export class LembreteDto extends ComVersao {
  @ValidateIf((o: LembreteDto) => o.dia !== null)
  @Validate(DiaDoCalendario)
  dia!: string | null;
}

export class RespostaDto {
  @IsIn([...RESPOSTAS], umDe('qual', RESPOSTAS))
  qual!: Resposta;
}

const DO_CAIXA = ['compra-1', 'compra-2'] as const;
export class QualDaCompraDto {
  @IsIn([...DO_CAIXA], umDe('chave', DO_CAIXA))
  chave!: (typeof DO_CAIXA)[number];
}

const MARCA = /^[0-9a-f]{64}$/;
export class ArquivoDaPastaDto {
  @IsArray({ message: 'itens: o que foi marcado.' })
  @ArrayMinSize(1, { message: 'itens: marque pelo menos um.' })
  @ArrayMaxSize(PECAS_DA_PASTA.length, { message: 'itens: cada um uma vez.' })
  @ArrayUnique({ message: 'itens: cada um uma vez.' })
  @IsIn([...PECAS_DA_PASTA], { each: true, ...umDe('itens', PECAS_DA_PASTA) })
  itens!: PecaDaPasta[];
}
export class MandarPastaDto extends ArquivoDaPastaDto {
  @Matches(MARCA, { message: 'para: o advogado, como a tela o mostrou.' })
  para!: string;

  @Matches(MARCA, { message: 'visto: o que veio com a pasta.' })
  visto!: string;

  @IsString({ message: 'escrito: a palavra e o número, como a tela pede.' })
  @MaxLength(40, { message: 'escrito: a palavra e o número, como a tela pede.' })
  escrito!: string;

  @Matches(/^\d{4,8}$/, { message: 'pin: o PIN de aprovação.' })
  pin!: string;

  @IsUUID('loose', { message: 'chave: a deste toque.' })
  chave!: string;
}

export class AjustesDto {
  @IsInt({ message: 'versao: a que a tela mostrou.' })
  @Min(0, { message: 'versao: a que a tela mostrou.' })
  versao!: number;

  @IsOptional()
  @IsIn([...PRIMEIRO_AVISO], umDe('primeiroAviso', PRIMEIRO_AVISO))
  primeiroAviso?: PrimeiroAviso;

  @IsOptional()
  @IsBoolean({ message: 'conferirReajuste: sim ou não.' })
  conferirReajuste?: boolean;
}
