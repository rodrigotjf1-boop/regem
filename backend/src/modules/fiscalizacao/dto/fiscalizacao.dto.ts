import { Transform } from 'class-transformer';
import {
  IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, Validate, ValidateIf, type ValidationArguments, ValidatorConstraint, ValidatorConstraintInterface,
} from 'class-validator';
import { ehDia } from '../../../common/regras-escala';
import {
  FOLGAS_DA_CONTADORA, FOLGAS_DO_ADVOGADO, ORGAOS, Orgao, RESPONDEM, Responde, SITUACOES, Situacao, TIPOS_DO_CASO, TipoDoCaso, UNIDADES_DO_PRAZO, UnidadeDoPrazo,
} from '../fiscalizacao.regras';

// AS PORTAS DO PAPEL DE FISCAL (fases QF1 e QF2) — V100 e V158: o corpo e a consulta chegam crus (`any`, que o pipe global não valida) e são conferidos pela classe com
// `forbidNonWhitelisted` (`lerPelaPorta`, `convocacao/dto/oferta.dto.ts`): campo de fora = 400 com o nome dele, nada lido nem gravado. Quem manda cada campo é
// Vencimentos › Fiscalização, pelo protótipo `mockups/regem-quando-o-fiscal-chega.html`.
//
// | Rota                                    | Quem manda (a tela)                   | Campo                       | Regra                                        |
// |-----------------------------------------|---------------------------------------|-----------------------------|----------------------------------------------|
// | GET  /fiscalizacao/papeis (consulta)    | a lista                               | situacao?                   | as 4 situações ou "todos"                    |
// |                                         |                                       | busca?, lojaId?             | texto até 80; uuid                           |
// | POST /fiscalizacao/papeis (formulário)  | "Guardar um papel", "Mandar um papel  | fotos (arquivos)            | até 20, 10 MB na soma; ou um PDF             |
// |                                         | ao presidente", "Sim, fotografar"     | recebidoDia, recebidoHora?  | dia do calendário; "HH:MM"                   |
// |                                         |                                       | lojaId?, visitaId?          | uuid                                         |
// |                                         |                                       | orgao?, orgaoNome?          | a lista; o nome, só no "outro"               |
// | PUT  /fiscalizacao/casos/:id            | "Corrigir"                            | versao                      | a da gaveta; 0 = ninguém mexeu ainda         |
// | POST /fiscalizacao/casos/:id/conferir   | "Conferir o papel" (sem o leitor)     | os mesmos do "Corrigir"     | ausente = não muda; null = volta ao do papel |
// | POST …/:id/protocolo (formulário)       | "Anotar o protocolo"                  | versao, dia                 | como acima; dia                              |
// |                                         |                                       | como?                       | defesa (a de sempre) ou multa                |
// |                                         |                                       | numero? ou semNumero?       | até 60; true                                 |
// |                                         |                                       | quem?                       | advogado, contadora ou loja                  |
// |                                         |                                       | arquivo?                    | a foto do comprovante, até 5 MB              |
// | POST …/:id/decisao (formulário)         | "Chegou a decisão"                    | versao, como, dia           | aceita, multa ou mais_papeis; dia            |
// |                                         |                                       | valor?                      | centavos, só na multa                        |
// |                                         |                                       | prazoComo?, prazoQuantos?,  | como no "Corrigir": o prazo novo             |
// |                                         |                                       | prazoAte?, arquivo?         |                                              |
// | POST …/:id/desfazer, …/:id/descartar    | "Desfazer", "Descartar"               | versao                      |                                              |
// | POST …/:id/pontos                       | "Pôr na lista da loja"                | chave, texto, ate?          | uma por diálogo aberto; uma coisa por linha  |
// | POST /fiscalizacao/pontos/:id/feito     | "Já fiz" (formulário)                 | dia, arquivo?               | dia; a foto de como ficou                    |
// | PUT  /fiscalizacao/ajustes              | Ajustes › "Salvar"                    | versao, e só o que mudou    | as listas; true ou false                     |
// | GET  /fiscalizacao/mostrar (consulta)   | "O fiscal está aqui" › Papéis para    | orgao, lojaId?              | a lista; uuid                                |
// |                                         | mostrar                               |                             |                                              |
// | POST /fiscalizacao/visitas              | "O fiscal está aqui" › Quem veio      | chave, orgao, lojaId?       | uma por toque; a lista; uuid                 |
// | PUT  /fiscalizacao/visitas/:id          | "Era outro órgão"                     | versao, orgao               | a da tela; a lista                           |
// | POST /fiscalizacao/visitas/:id/fiscal   | "Quem é o fiscal"                     | versao, nome?, matricula?   | até 120 e até 40; null = apaga               |
// | POST …/visitas/:id/perguntas            | "Não sabe a resposta?"                | chave, texto                | uma por diálogo aberto; até 300              |
// | POST …/visitas/:id/fotos (formulário)   | "Fotografe o que ele olhar"           | arquivo                     | uma foto, até 5 MB                           |
// | POST …/visitas/:id/saiu                 | "Ele saiu agora", e desfazer          | versao, saiu                | true ou false                                |
// | POST …/visitas/:id/orientou             | "Ele não deixou papel"                | versao, texto?, ate?        | uma coisa por linha; dia                     |
// | POST …/visitas/:id/engano               | "Foi engano"                          | versao                      |                                              |
//
// Num formulário com arquivo todo campo chega como texto: o número e o "sim" são lidos só na forma exata, e o vazio não vira zero.

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
export const CHAVE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** O maior valor de multa que se aceita, em centavos: R$ 100 milhões. Acima disto é engano de digitação. */
const MULTA_MAX = 10_000_000_000;

@ValidatorConstraint({ name: 'diaDoCalendario' })
export class DiaDoCalendario implements ValidatorConstraintInterface {
  validate(v: unknown) {
    return typeof v === 'string' && ehDia(v);
  }
  defaultMessage(a?: ValidationArguments) {
    return `${a?.property ?? 'dia'}: um dia do calendário, no formato AAAA-MM-DD.`;
  }
}

/** Uma lista de escolhas, com a frase da recusa. */
export const umDe = (campo: string, lista: readonly unknown[]) => IsIn(lista as unknown[], { message: `${campo}: use ${lista.join(', ')}.` });
/** Pode faltar, mas não pode vir vazio (`null`): não há o que apagar neste campo. */
export const PodeFaltar = (campo: string) => ValidateIf((o: Record<string, unknown>) => o[campo] !== undefined);
/** O número que veio num formulário, como texto. O que não é só algarismo fica como veio, e a conferência recusa. */
export const NumeroDoFormulario = () => Transform(({ value }) => (typeof value === 'string' && /^\d{1,12}$/.test(value) ? Number(value) : value));
export const SimDoFormulario = () => Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value));

const VERSAO = { message: 'versao: a que a tela mostrou.' };

/** A versão do caso que a pessoa viu. Zero: o papel já estava em Vencimentos, e ninguém tinha mexido nele por aqui. */
export class VersaoDto {
  @IsInt(VERSAO)
  @Min(0, VERSAO)
  versao!: number;
}
/** A mesma, quando o pedido vem num formulário com arquivo. */
export class VersaoDoFormularioDto {
  @NumeroDoFormulario()
  @IsInt(VERSAO)
  @Min(0, VERSAO)
  versao!: number;
}

export class ListarPapeisDto {
  @IsOptional()
  @umDe('situacao', [...SITUACOES, 'todos'])
  situacao?: Situacao | 'todos';

  @IsOptional()
  @IsString({ message: 'busca: texto.' })
  @MaxLength(80, { message: 'busca: até 80 letras.' })
  busca?: string;

  @IsOptional()
  @IsUUID('loose', { message: 'lojaId: a loja vem pelo id dela.' })
  lojaId?: string;
}

export class MandarPapelDto {
  @Validate(DiaDoCalendario)
  recebidoDia!: string;

  @IsOptional()
  @Matches(HORA, { message: 'recebidoHora: a hora, no formato HH:MM.' })
  recebidoHora?: string;

  @IsOptional()
  @IsUUID('loose', { message: 'lojaId: a loja vem pelo id dela.' })
  lojaId?: string;

  @IsOptional()
  @IsUUID('loose', { message: 'visitaId: a visita vem pelo id dela.' })
  visitaId?: string;

  @PodeFaltar('orgao')
  @umDe('orgao', ORGAOS)
  orgao?: Orgao;

  @IsOptional()
  @IsString({ message: 'orgaoNome: o nome do órgão.' })
  @Length(1, 80, { message: 'orgaoNome: de 1 a 80 letras.' })
  orgaoNome?: string;
}

export const COMO_VEM_O_PRAZO = [...UNIDADES_DO_PRAZO, 'data', 'sem'] as const;
type ComoVemOPrazo = UnidadeDoPrazo | 'data' | 'sem';

/** O que se corrige num papel, e o que se confere quando o leitor de documentos está desligado. `null` volta a valer o que está escrito no papel. */
export class CorrigirDto extends VersaoDto {
  @PodeFaltar('orgao')
  @umDe('orgao', ORGAOS)
  orgao?: Orgao;

  @IsOptional()
  @IsString({ message: 'orgaoNome: o nome do órgão.' })
  @Length(1, 80, { message: 'orgaoNome: de 1 a 80 letras.' })
  orgaoNome?: string | null;

  @PodeFaltar('tipo')
  @umDe('tipo', TIPOS_DO_CASO)
  tipo?: TipoDoCaso;

  @PodeFaltar('responde')
  @umDe('responde', RESPONDEM)
  responde?: Responde;

  @IsOptional()
  @IsString({ message: 'assunto: em uma linha, o que ele aponta.' })
  @Length(1, 160, { message: 'assunto: de 1 a 160 letras.' })
  assunto?: string | null;

  @IsOptional()
  @IsString({ message: 'numero: o número do papel.' })
  @Length(1, 80, { message: 'numero: de 1 a 80 letras ou números.' })
  numero?: string | null;

  @IsOptional()
  @Validate(DiaDoCalendario)
  recebidoDia?: string | null;

  @IsOptional()
  @Matches(HORA, { message: 'recebidoHora: a hora, no formato HH:MM.' })
  recebidoHora?: string | null;

  @IsOptional()
  @Validate(DiaDoCalendario)
  caixaDia?: string | null;

  @IsOptional()
  @umDe('prazoComo', COMO_VEM_O_PRAZO)
  prazoComo?: ComoVemOPrazo | null;

  @IsOptional()
  @IsInt({ message: 'prazoQuantos: um número inteiro.' })
  @Min(1, { message: 'prazoQuantos: de 1 em diante.' })
  @Max(9999, { message: 'prazoQuantos: este número é grande demais.' })
  prazoQuantos?: number | null;

  @IsOptional()
  @Validate(DiaDoCalendario)
  prazoAte?: string | null;

  @IsOptional()
  @IsInt({ message: 'multa: o valor em centavos.' })
  @Min(0, { message: 'multa: o valor em centavos.' })
  @Max(MULTA_MAX, { message: 'multa: este valor é grande demais.' })
  multa?: number | null;
}

export const COMO_ENTREGOU = ['defesa', 'multa'] as const;
export type ComoEntregou = (typeof COMO_ENTREGOU)[number];
export class ProtocoloDto extends VersaoDoFormularioDto {
  /** `defesa` é a resposta entregue, seja defesa ou não; `multa`, a que foi paga sem defesa. */
  @PodeFaltar('como')
  @umDe('como', COMO_ENTREGOU)
  como?: ComoEntregou;

  @IsOptional()
  @IsString({ message: 'numero: o número do protocolo.' })
  @Length(1, 60, { message: 'numero: de 1 a 60 letras ou números.' })
  numero?: string;

  @IsOptional()
  @SimDoFormulario()
  @IsBoolean({ message: 'semNumero: true ou false.' })
  semNumero?: boolean;

  @Validate(DiaDoCalendario)
  dia!: string;

  @PodeFaltar('quem')
  @umDe('quem', RESPONDEM)
  quem?: Responde;
}

export const COMO_DECIDIU = ['aceita', 'multa', 'mais_papeis'] as const;
export type ComoDecidiu = (typeof COMO_DECIDIU)[number];
export class DecisaoDto extends VersaoDoFormularioDto {
  @umDe('como', COMO_DECIDIU)
  como!: ComoDecidiu;

  @Validate(DiaDoCalendario)
  dia!: string;

  @IsOptional()
  @NumeroDoFormulario()
  @IsInt({ message: 'valor: o valor em centavos.' })
  @Min(0, { message: 'valor: o valor em centavos.' })
  @Max(MULTA_MAX, { message: 'valor: este valor é grande demais.' })
  valor?: number;

  @PodeFaltar('prazoComo')
  @umDe('prazoComo', COMO_VEM_O_PRAZO)
  prazoComo?: ComoVemOPrazo;

  @IsOptional()
  @NumeroDoFormulario()
  @IsInt({ message: 'prazoQuantos: um número inteiro.' })
  @Min(1, { message: 'prazoQuantos: de 1 em diante.' })
  @Max(9999, { message: 'prazoQuantos: este número é grande demais.' })
  prazoQuantos?: number;

  @IsOptional()
  @Validate(DiaDoCalendario)
  prazoAte?: string;
}

export class NovosPontosDto {
  @Matches(CHAVE, { message: 'chave: a do diálogo aberto.' })
  chave!: string;

  @IsString({ message: 'texto: o que ele pediu para arrumar.' })
  @Length(1, 2200, { message: 'texto: de 1 a 2.200 letras.' })
  texto!: string;

  @IsOptional()
  @Validate(DiaDoCalendario)
  ate?: string;
}

export class FeitoDto {
  @Validate(DiaDoCalendario)
  dia!: string;
}

// ── "O fiscal está aqui" (fase QF2) ──

const LOJA_PELO_ID = { message: 'lojaId: a loja vem pelo id dela.' };

export class MostrarDto {
  @umDe('orgao', ORGAOS)
  orgao!: Orgao;

  @IsOptional()
  @IsUUID('loose', LOJA_PELO_ID)
  lojaId?: string;
}

export class ComecarVisitaDto {
  @Matches(CHAVE, { message: 'chave: a deste toque.' })
  chave!: string;

  @umDe('orgao', ORGAOS)
  orgao!: Orgao;

  @IsOptional()
  @IsUUID('loose', LOJA_PELO_ID)
  lojaId?: string;
}

export class CorrigirVisitaDto extends VersaoDto {
  @umDe('orgao', ORGAOS)
  orgao!: Orgao;
}

/** O que não veio fica como está; `null` apaga. */
export class FiscalDto extends VersaoDto {
  @IsOptional()
  @IsString({ message: 'nome: o nome do fiscal.' })
  @Length(1, 120, { message: 'nome: de 1 a 120 letras.' })
  nome?: string | null;

  @IsOptional()
  @IsString({ message: 'matricula: a matrícula do fiscal.' })
  @Length(1, 40, { message: 'matricula: de 1 a 40 letras ou números.' })
  matricula?: string | null;
}

export class PerguntaDto {
  @Matches(CHAVE, { message: 'chave: a do diálogo aberto.' })
  chave!: string;

  @IsString({ message: 'texto: o que ele perguntou.' })
  @Length(1, 300, { message: 'texto: de 1 a 300 letras.' })
  texto!: string;
}

export class SaiuDto extends VersaoDto {
  @IsBoolean({ message: 'saiu: true ou false.' })
  saiu!: boolean;
}

/** Sem texto: ele só olhou e foi embora. */
export class OrientouDto extends VersaoDto {
  @PodeFaltar('texto')
  @IsString({ message: 'texto: o que ele pediu para arrumar.' })
  @Length(1, 2200, { message: 'texto: de 1 a 2.200 letras.' })
  texto?: string;

  @IsOptional()
  @Validate(DiaDoCalendario)
  ate?: string;
}

export class SalvarAjustesDto {
  @IsInt({ message: 'versao: a que veio com os ajustes.' })
  @Min(1, { message: 'versao: a que veio com os ajustes.' })
  versao!: number;

  @PodeFaltar('advogado')
  @umDe('advogado', FOLGAS_DO_ADVOGADO)
  advogado?: number;

  @PodeFaltar('contadora')
  @umDe('contadora', FOLGAS_DA_CONTADORA)
  contadora?: number;

  @PodeFaltar('avisarAdvogado')
  @IsBoolean({ message: 'avisarAdvogado: true ou false.' })
  avisarAdvogado?: boolean;

  @PodeFaltar('gerentePapeis')
  @IsBoolean({ message: 'gerentePapeis: true ou false.' })
  gerentePapeis?: boolean;

  @PodeFaltar('lembrarFotos')
  @IsBoolean({ message: 'lembrarFotos: true ou false.' })
  lembrarFotos?: boolean;

  @PodeFaltar('gerenteVisitas')
  @IsBoolean({ message: 'gerenteVisitas: true ou false.' })
  gerenteVisitas?: boolean;
}
