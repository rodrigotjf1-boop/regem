import { Transform, Type } from 'class-transformer';
import {
  ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, Validate, ValidateIf, type ValidationArguments, ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import type { Aparelho, AvisouPor, Como } from '../caso-lido';
import { GRUPOS, GrupoDeDado, O_QUE_HOUVE, OQueHouve, PASSOS_DA_LOJA, PERGUNTAS, PassoDaLoja, Resposta } from '../vazamento.regras';
import { DiaDoCalendario, HORA, umDe } from './dados-da-loja.dto';

// AS PORTAS DO CASO DE VAZAMENTO (fase CD3) — como as do pedido (`dados-da-loja.dto.ts`): o corpo chega cru e a classe confere campo a campo, e o
// campo de fora volta 400 com o nome. O que cabe junto do quê (o aparelho só quando um aparelho sumiu) é do serviço, que diz o motivo.
//
// | Rota (sob /dados-da-loja/casos)  | Quem manda (a tela)                 | Campo                       | Regra                                      |
// |----------------------------------|-------------------------------------|-----------------------------|--------------------------------------------|
// | GET  /opcoes (consulta)          | "Sumiu ou vazou" e "Corrigir"       | lojaId?                     | uuid (com mais de uma loja)                |
// | POST /                           | "Sumiu ou vazou" › "Ver os passos"  | chave, lojaId?              | uma por diálogo aberto; uuid               |
// |                                  |                                     | oQue                        | as 4 escolhas                              |
// |                                  |                                     | aparelho?, como?            | qual aparelho; furtado ou perdido          |
// |                                  |                                     | descricao?                  | 3 a 400                                    |
// |                                  |                                     | foiDia?, foiHora?           | dia; "HH:MM"                               |
// |                                  |                                     | soubeDia, soubeHora         | dia; "HH:MM"                               |
// |                                  |                                     | usavaId?, equipamentoId?    | uuid; ausente = ninguém, ou nenhum         |
// |                                  |                                     | whatsappNele?               | true ou false; ausente = não se sabe       |
// |                                  |                                     | dados?, quantas?            | os grupos de dado; 1 ou mais               |
// | POST /:id/passo (com a foto)     | "Já fiz"                            | versao                      | a do caso (em todas as de baixo)           |
// |                                  |                                     | passo, dia, hora            | um dos passos da loja; dia; "HH:MM"        |
// |                                  |                                     | numero?                     | 3 a 40 (o do boletim)                      |
// | POST /:id/desmarcar              | "Desmarcar"                         | passo                       | um dos passos da loja                      |
// | POST /:id/sessoes                | "Perdi o celular"                   | versao                      |                                            |
// | POST /:id/aparelho               | "Desligar"                          | nome?                       | até 120 (só o computador do servidor pede) |
// | POST /:id/pins                   | "Já troquei"                        | versao                      |                                            |
// | POST /:id/fotos                  | "Tinha foto de cliente nele?"       | tem                         | true ou false                              |
// | POST /:id/respostas              | "Responder as perguntas"            | respostas                   | { pergunta: sim, nao ou nulo }, só o que muda |
// | POST /:id/corrigir               | "Corrigir o caso"                   | foiDia, foiHora, soubeDia,  | os fatos inteiros, como vão ficar;         |
// |                                  |                                     | soubeHora, descricao,       | nulo = ninguém sabe, ou nenhum             |
// |                                  |                                     | usavaId, equipamentoId,     |                                            |
// |                                  |                                     | whatsappNele, dados, quantas |                                           |
// | POST /:id/dms                    | "Avisar a DMS"                      | versao                      |                                            |
// | POST /:id/advogado               | "Mandar ao advogado"                | porOnde, texto              | email ou whatsapp; 10 a 3.000              |
// |                                  |                                     | escrito?, pin?              | "enviar N"; o PIN (só por e-mail)          |
// | POST /:id/avisei (com a prova)   | "Já avisei"                         | pessoas, anpd, dia          | true ou false; dia                         |
// |                                  |                                     | numero?                     | 3 a 40 (o que a ANPD deu)                  |
// |                                  |                                     | receberam?, porOnde?        | 0 ou mais; os 5 caminhos                   |
// | POST /:id/nao-avisar             | "Não vou avisar"                    | motivo, quemAjudou?         | 10 a 1.000; 2 a 80                         |
// |                                  |                                     | pin                         | o PIN de aprovação                         |
// | POST /:id/declarei (com a foto)  | "Já disse à ANPD"                   | dia                         | dia                                        |
// | POST /:id/completei              | "Já completei"                      | dia                         | dia                                        |
// | PUT  /dados-da-loja/advogado     | Ajustes › "Ver o contato"           | escritorio, whatsapp, email | 2 a 80; até 30; até 160; nulo = sem        |
// |                                  |                                     | visto, pin                  | o que veio com o contato; o PIN            |

export const APARELHOS: readonly Aparelho[] = ['celular', 'tablet', 'computador'];
export const COMOS: readonly Como[] = ['furtado', 'perdido'];
export const AVISOU_POR: readonly AvisouPor[] = ['whatsapp', 'email', 'telefone', 'pessoalmente', 'varios'];
/** Mais que isto é engano de digitação. */
const MUITA_GENTE = 9_999_999;

/** No formulário com arquivo, todo campo chega como texto. O que não é "true" nem "false" segue como veio, e a conferência recusa. */
const SimOuNao = () => Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value));

class DoCaso {
  @IsInt({ message: 'versao: a que veio com o caso.' })
  @Min(1, { message: 'versao: a que veio com o caso.' })
  versao!: number;
}
class DoCasoComArquivo {
  @Type(() => Number)
  @IsInt({ message: 'versao: a que veio com o caso.' })
  @Min(1, { message: 'versao: a que veio com o caso.' })
  versao!: number;
}
export class SoAVersaoDto extends DoCaso {}

export class OpcoesDoCasoDto {
  @IsOptional()
  @IsUUID('loose', { message: 'lojaId: a loja vem pelo id dela.' })
  lojaId?: string;
}

export class NovoCasoDto {
  @Matches(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, { message: 'chave: a do diálogo aberto.' })
  chave!: string;

  @IsOptional()
  @IsUUID('loose', { message: 'lojaId: a loja vem pelo id dela.' })
  lojaId?: string;

  @umDe('oQue', O_QUE_HOUVE)
  oQue!: OQueHouve;

  @IsOptional()
  @umDe('aparelho', APARELHOS)
  aparelho?: Aparelho;

  @IsOptional()
  @umDe('como', COMOS)
  como?: Como;

  @IsOptional()
  @IsString({ message: 'descricao: o que houve.' })
  @Length(3, 400, { message: 'descricao: de 3 a 400 letras.' })
  descricao?: string;

  @IsOptional()
  @Validate(DiaDoCalendario)
  foiDia?: string;

  @IsOptional()
  @Matches(HORA, { message: 'foiHora: a hora, no formato HH:MM.' })
  foiHora?: string;

  @Validate(DiaDoCalendario)
  soubeDia!: string;

  @Matches(HORA, { message: 'soubeHora: a hora, no formato HH:MM.' })
  soubeHora!: string;

  @IsOptional()
  @IsUUID('loose', { message: 'usavaId: a pessoa vem pelo id dela.' })
  usavaId?: string;

  @IsOptional()
  @IsUUID('loose', { message: 'equipamentoId: o aparelho vem pelo id dele.' })
  equipamentoId?: string;

  @IsOptional()
  @IsBoolean({ message: 'whatsappNele: true ou false.' })
  whatsappNele?: boolean;

  @IsOptional()
  @IsArray({ message: 'dados: a lista do que dava para ver.' })
  @ArrayUnique({ message: 'dados: cada um uma vez só.' })
  @IsIn(GRUPOS as unknown[], { each: true, message: `dados: use ${GRUPOS.join(', ')}.` })
  dados?: GrupoDeDado[];

  @IsOptional()
  @IsInt({ message: 'quantas: um número de pessoas.' })
  @Min(1, { message: 'quantas: 1 ou mais.' })
  @Max(MUITA_GENTE, { message: 'quantas: confira o número.' })
  quantas?: number;
}

export class PassoFeitoDto extends DoCasoComArquivo {
  @umDe('passo', PASSOS_DA_LOJA)
  passo!: PassoDaLoja;

  @Validate(DiaDoCalendario)
  dia!: string;

  @Matches(HORA, { message: 'hora: a hora, no formato HH:MM.' })
  hora!: string;

  @IsOptional()
  @IsString({ message: 'numero: o número do boletim.' })
  @Length(3, 40, { message: 'numero: de 3 a 40 letras ou números.' })
  numero?: string;
}

export class DesmarcarPassoDto extends DoCaso {
  @umDe('passo', PASSOS_DA_LOJA)
  passo!: PassoDaLoja;
}

export class DesligarAparelhoDto extends DoCaso {
  @IsOptional()
  @IsString({ message: 'nome: o nome do computador.' })
  @MaxLength(120, { message: 'nome: até 120 letras.' })
  nome?: string;
}

export class FotosDoAparelhoDto extends DoCaso {
  @IsBoolean({ message: 'tem: true ou false.' })
  tem!: boolean;
}

/** As respostas que mudaram: a chave de cada pergunta, com "sim", "nao" ou nulo (tira a resposta). */
@ValidatorConstraint({ name: 'respostasDoCaso' })
class RespostasDoCaso implements ValidatorConstraintInterface {
  validate(v: unknown) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
    const l = Object.entries(v);
    return l.length > 0 && l.every(([k, r]) => (PERGUNTAS as readonly string[]).includes(k) && (r === null || r === 'sim' || r === 'nao'));
  }
  defaultMessage(a?: ValidationArguments) {
    return `${a?.property ?? 'respostas'}: cada pergunta com "sim", "nao" ou nulo.`;
  }
}
export class ResponderDto extends DoCaso {
  @Validate(RespostasDoCaso)
  respostas!: Partial<Record<(typeof PERGUNTAS)[number], Resposta | null>>;
}

/** Os fatos inteiros, como vão ficar. Todo campo vem sempre; o nulo é "ninguém sabe", ou "nenhum". */
export class CorrigirCasoDto extends DoCaso {
  @ValidateIf((d: CorrigirCasoDto) => d.foiDia !== null)
  @Validate(DiaDoCalendario)
  foiDia!: string | null;

  @ValidateIf((d: CorrigirCasoDto) => d.foiHora !== null)
  @Matches(HORA, { message: 'foiHora: a hora, no formato HH:MM.' })
  foiHora!: string | null;

  @Validate(DiaDoCalendario)
  soubeDia!: string;

  @Matches(HORA, { message: 'soubeHora: a hora, no formato HH:MM.' })
  soubeHora!: string;

  @ValidateIf((d: CorrigirCasoDto) => d.descricao !== null)
  @IsString({ message: 'descricao: o que houve, ou nulo.' })
  @Length(3, 400, { message: 'descricao: de 3 a 400 letras.' })
  descricao!: string | null;

  @ValidateIf((d: CorrigirCasoDto) => d.usavaId !== null)
  @IsUUID('loose', { message: 'usavaId: a pessoa vem pelo id dela, ou nulo.' })
  usavaId!: string | null;

  @ValidateIf((d: CorrigirCasoDto) => d.equipamentoId !== null)
  @IsUUID('loose', { message: 'equipamentoId: o aparelho vem pelo id dele, ou nulo.' })
  equipamentoId!: string | null;

  @ValidateIf((d: CorrigirCasoDto) => d.whatsappNele !== null)
  @IsBoolean({ message: 'whatsappNele: true, false ou nulo.' })
  whatsappNele!: boolean | null;

  @IsArray({ message: 'dados: a lista do que dava para ver.' })
  @ArrayUnique({ message: 'dados: cada um uma vez só.' })
  @IsIn(GRUPOS as unknown[], { each: true, message: `dados: use ${GRUPOS.join(', ')}.` })
  dados!: GrupoDeDado[];

  @ValidateIf((d: CorrigirCasoDto) => d.quantas !== null)
  @IsInt({ message: 'quantas: um número de pessoas, ou nulo.' })
  @Min(1, { message: 'quantas: 1 ou mais.' })
  @Max(MUITA_GENTE, { message: 'quantas: confira o número.' })
  quantas!: number | null;
}

/** Por e-mail, quem manda é o Regem: pede a frase escrita e o PIN. Pelo WhatsApp, só abre a conversa de quem clica. */
export class MandarAoAdvogadoDto extends DoCaso {
  @umDe('porOnde', ['email', 'whatsapp'])
  porOnde!: 'email' | 'whatsapp';

  @IsString({ message: 'texto: o que vai escrito.' })
  @Length(10, 3000, { message: 'texto: de 10 a 3.000 letras.' })
  texto!: string;

  @ValidateIf((d: MandarAoAdvogadoDto) => d.porOnde === 'email')
  @IsString({ message: 'escrito: a frase que confirma.' })
  @MaxLength(40, { message: 'escrito: a frase que confirma.' })
  escrito?: string;

  @ValidateIf((d: MandarAoAdvogadoDto) => d.porOnde === 'email')
  @IsString({ message: 'pin: o PIN de aprovação.' })
  @MaxLength(12, { message: 'pin: o PIN de aprovação.' })
  pin?: string;
}

export class JaAviseiDto extends DoCasoComArquivo {
  @SimOuNao()
  @IsBoolean({ message: 'pessoas: true ou false.' })
  pessoas!: boolean;

  @SimOuNao()
  @IsBoolean({ message: 'anpd: true ou false.' })
  anpd!: boolean;

  @Validate(DiaDoCalendario)
  dia!: string;

  @IsOptional()
  @IsString({ message: 'numero: o número que a ANPD deu.' })
  @Length(3, 40, { message: 'numero: de 3 a 40 letras ou números.' })
  numero?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'receberam: um número de pessoas.' })
  @Min(0, { message: 'receberam: 0 ou mais.' })
  @Max(MUITA_GENTE, { message: 'receberam: confira o número.' })
  receberam?: number;

  @IsOptional()
  @umDe('porOnde', AVISOU_POR)
  porOnde?: AvisouPor;
}

export class NaoAvisarDto extends DoCaso {
  @IsString({ message: 'motivo: por que a loja decidiu assim.' })
  @Length(10, 1000, { message: 'motivo: de 10 a 1.000 letras.' })
  motivo!: string;

  @IsOptional()
  @IsString({ message: 'quemAjudou: o nome de quem ajudou.' })
  @Length(2, 80, { message: 'quemAjudou: de 2 a 80 letras.' })
  quemAjudou?: string;

  @IsString({ message: 'pin: o PIN de aprovação.' })
  @MaxLength(12, { message: 'pin: o PIN de aprovação.' })
  pin!: string;
}

export class DeclareiDto extends DoCasoComArquivo {
  @Validate(DiaDoCalendario)
  dia!: string;
}
export class CompleteiDto extends DoCaso {
  @Validate(DiaDoCalendario)
  dia!: string;
}

/** O contato inteiro, como vai ficar. */
export class SalvarAdvogadoDto {
  @ValidateIf((d: SalvarAdvogadoDto) => d.escritorio !== null)
  @IsString({ message: 'escritorio: o nome, ou nulo.' })
  @Length(2, 80, { message: 'escritorio: de 2 a 80 letras.' })
  escritorio!: string | null;

  @ValidateIf((d: SalvarAdvogadoDto) => d.whatsapp !== null)
  @IsString({ message: 'whatsapp: com o DDD, ou nulo.' })
  @Length(8, 30, { message: 'whatsapp: com o DDD, ou nulo.' })
  whatsapp!: string | null;

  @ValidateIf((d: SalvarAdvogadoDto) => d.email !== null)
  @IsString({ message: 'email: o e-mail, ou nulo.' })
  @Length(5, 160, { message: 'email: de 5 a 160 letras.' })
  email!: string | null;

  @Matches(/^[0-9a-f]{32}$/, { message: 'visto: o que veio com o contato.' })
  visto!: string;

  @IsString({ message: 'pin: o PIN de aprovação.' })
  @MaxLength(12, { message: 'pin: o PIN de aprovação.' })
  pin!: string;
}
