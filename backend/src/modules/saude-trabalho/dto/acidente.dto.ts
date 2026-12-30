import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateIf } from 'class-validator';
import { COM_O_EQUIPAMENTO, PARTES_DO_CORPO, type ComOEquipamento, type ParteDoCorpo } from '../regras-da-saude';
import { Dia, DoToque, lista, Pedido, regra, Versao } from './saude-trabalho.dto';
import { Pin } from './loja.dto';

// AS PORTAS DO ACIDENTE (fase SS3) — V100 e V158, como em `saude-trabalho.dto.ts`. O caso vai no endereço, pelo id que a tela mostrou.
//
// NÃO HÁ CAMPO para o que o médico disse, o remédio, o código da doença nem a culpa. O que se escreve (onde, o que fazia, quem viu, onde foi
// atendida, o que falhou e o texto do contador) passa por `naoCabeNaFicha` no serviço, que recusa com o motivo antes de gravar.
//
// | Rota (sob /saude-trabalho/acidentes) | Quem manda                     | Campo           | Regra                                         |
// |--------------------------------------|--------------------------------|-----------------|-----------------------------------------------|
// | GET  / (consulta)                    | a parte "Acidentes"            | loja?           | uuid; sem ela, as que a pessoa vê             |
// | GET  /quem (consulta)                | "Alguém se machucou", ao abrir | loja?           | uuid; sem ela, a do acesso ou a primeira      |
// | POST /                               | "Abrir a ficha"                | loja, pessoa    | uuid da loja onde foi e de quem se machucou   |
// |                                      |                                | dia             | AAAA-MM-DD, até hoje                          |
// |                                      |                                | hora?           | HH:MM, ou nulo                                |
// |                                      |                                | pedido          | uuid novo a cada toque                        |
// | POST /:id/ficha                      | "Guardar", nas perguntas       | dia?            | AAAA-MM-DD, até hoje                          |
// |                                      |                                | hora?, atendidaHora? | HH:MM, ou nulo                           |
// |                                      |                                | onde?, fazia?, viu?, atendidaOnde? | o texto, ou nulo           |
// |                                      |                                | parte?          | uma das de PARTES_DO_CORPO, ou nulo           |
// |                                      |                                | atendida?       | sim, não, ou nulo                             |
// |                                      |                                | equipamento?    | estava, sem ou nao_sei, ou nulo               |
// |                                      |                                | versao          | a que a tela mostrou                          |
// | POST /:id/foto (multipart)           | "Mandar a foto do lugar"       | arquivo         | a foto, até 10 MB                             |
// | POST /:id/fotos/:foto/tirar          | "Tirar a foto"                 | (nada)          |                                               |
// | POST /:id/afastamento                | "Dizer os dias parados"        | afastamento     | uuid do que está no ponto, ou nulo            |
// |                                      |                                | versao          | a que a tela mostrou                          |
// | POST /:id/mandar                     | "Mandar ao contador"           | texto           | o que a pessoa conferiu, até 4.000 letras     |
// |                                      |                                | pessoas         | quem recebe, como a tela mostrou              |
// |                                      |                                | pin             | o de aprovação                                |
// |                                      |                                | versao, pedido  | a que a tela mostrou, e um uuid novo          |
// | POST /:id/numero                     | "Guardar o número"             | numero          | 4 a 40, com 4 algarismos ou mais              |
// |                                      |                                | dia             | AAAA-MM-DD, do dia do acidente até hoje       |
// |                                      |                                | versao          | a que a tela mostrou                          |
// | POST /:id/numero/desfazer            | "Anotei errado"                | (nada)          |                                               |
// | POST /:id/causa                      | "Por que aconteceu?"           | oQueFalhou      | 2 a 600 letras                                |
// |                                      |                                | acoes           | até 10 { oQue, quem, ate }                    |
// |                                      |                                | versao, pedido  | a que a tela mostrou, e um uuid novo          |
// | POST /:id/desfazer                   | "Abri errado"                  | (nada)          |                                               |

/** Até onde a ficha escreve cada resposta. São os mesmos limites da mig 642. */
export const TAMANHOS = { onde: 120, fazia: 300, viu: 80, atendidaOnde: 80, oQueFalhou: 600, texto: 4000 } as const;

const HORA = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
/** Ausente, fica como está. Nulo, apaga a resposta. */
const OuNada = (): PropertyDecorator => ValidateIf((_, v) => v !== undefined && v !== null);
const Hora = (): PropertyDecorator => (alvo, campo) => {
  OuNada()(alvo, campo);
  Matches(HORA, { message: `${String(campo)}: a hora, no formato HH:MM.` })(alvo, campo);
};
/** Uma linha do que aconteceu. O que não cabe na ficha é recusado no serviço, com o motivo. */
const Resposta = (maior: number): PropertyDecorator => (alvo, campo) => {
  OuNada()(alvo, campo);
  regra('resposta', (c) => `${c}: de 2 a ${maior} letras.`, (v) => typeof v === 'string' && v === v.trim() && v.length >= 2 && v.length <= maior && !/[\n\r]/.test(v))(alvo, campo);
};
/** O mesmo, com as linhas que a pessoa quiser. */
const Texto = (maior: number): PropertyDecorator =>
  regra('texto', (c) => `${c}: de 2 a ${maior} letras.`, (v) => typeof v === 'string' && v === v.trim() && v.length >= 2 && v.length <= maior);

export class QualLojaDoAcidenteDto {
  @IsOptional()
  @IsUUID('loose', { message: 'loja: a loja vem pelo id dela.' })
  loja?: string;
}

export class AbrirAcidenteDto {
  @IsUUID('loose', { message: 'loja: a loja onde aconteceu.' })
  loja!: string;

  @IsUUID('loose', { message: 'pessoa: quem se machucou.' })
  pessoa!: string;

  @Dia()
  dia!: string;

  @Hora()
  hora?: string | null;

  @Pedido()
  pedido!: string;
}

export class FichaDto {
  @IsOptional()
  @Dia()
  dia?: string;

  @Hora()
  hora?: string | null;

  @Resposta(TAMANHOS.onde)
  onde?: string | null;

  @Resposta(TAMANHOS.fazia)
  fazia?: string | null;

  @Resposta(TAMANHOS.viu)
  viu?: string | null;

  @OuNada()
  @IsIn(Object.keys(PARTES_DO_CORPO), { message: 'parte: uma das partes do corpo da lista.' })
  parte?: ParteDoCorpo | null;

  @OuNada()
  @IsBoolean({ message: 'atendida: sim ou não.' })
  atendida?: boolean | null;

  @Resposta(TAMANHOS.atendidaOnde)
  atendidaOnde?: string | null;

  @Hora()
  atendidaHora?: string | null;

  @OuNada()
  @IsIn(Object.keys(COM_O_EQUIPAMENTO), { message: 'equipamento: estava, sem ou nao_sei.' })
  equipamento?: ComOEquipamento | null;

  @Versao()
  versao!: string;
}

export class AfastamentoDoAcidenteDto {
  @ValidateIf((_, v) => v !== null)
  @IsUUID('loose', { message: 'afastamento: um dos que estão no ponto, ou nulo.' })
  afastamento!: string | null;

  @Versao()
  versao!: string;
}

export class MandarAoContadorDto extends DoToque {
  @Texto(TAMANHOS.texto)
  texto!: string;

  @IsArray({ message: 'pessoas: quem recebe no escritório.' })
  @ArrayMinSize(1, { message: 'pessoas: quem recebe no escritório.' })
  @ArrayMaxSize(20, { message: 'pessoas: até 20 por vez.' })
  @ArrayUnique({ message: 'pessoas: cada uma, uma vez.' })
  @IsUUID('loose', { each: true, message: 'pessoas: quem a tela mostrou.' })
  pessoas!: string[];

  @Pin()
  pin!: string;
}

/** O número vem do contador. "Pendente" ou "não sei" não é um número. */
const ehNumeroDaComunicacao = (v: unknown): boolean => typeof v === 'string' && /^[\p{L}\d][\p{L}\d./-]{3,39}$/u.test(v) && v.replace(/\D/g, '').length >= 4;
export class NumeroDaComunicacaoDto {
  @regra('numero', (c) => `${c}: como o contador mandou, com 4 a 40 letras e números.`, ehNumeroDaComunicacao)
  numero!: string;

  @Dia()
  dia!: string;

  @Versao()
  versao!: string;
}

export class AcaoDaCausaDto {
  @regra('oQue', (c) => `${c}: de 2 a 160 letras.`, (v) => typeof v === 'string' && v === v.trim() && v.length >= 2 && v.length <= 160 && !/[\n\r]/.test(v))
  oQue!: string;

  @IsUUID('loose', { message: 'quem: uma pessoa da loja.' })
  quem!: string;

  @Dia()
  ate!: string;
}
export const ACOES_POR_VEZ = 10;
export class CausaDto extends DoToque {
  @Texto(TAMANHOS.oQueFalhou)
  oQueFalhou!: string;

  @IsArray({ message: 'acoes: o que muda, com quem cuida e até quando.' })
  @ArrayMaxSize(ACOES_POR_VEZ, { message: `acoes: até ${ACOES_POR_VEZ} por vez.` })
  acoes!: unknown[];
}

/** As situações da lista, na ordem dela. */
export class ListaDosAcidentesDto extends QualLojaDoAcidenteDto {
  @IsOptional()
  @IsIn(lista(['comunicar', 'com_contador', 'comunicado', 'desfeito']), { message: 'situacao: comunicar, com_contador, comunicado ou desfeito.' })
  situacao?: 'comunicar' | 'com_contador' | 'comunicado' | 'desfeito';

  @IsOptional()
  @IsString({ message: 'busca: o nome procurado.' })
  @MaxLength(80, { message: 'busca: até 80 letras.' })
  busca?: string;
}
