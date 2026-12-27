import { Type } from 'class-transformer';
import {
  IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, Validate, ValidateIf, type ValidationArguments, ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { ehDia } from '../../../common/regras-escala';
import { IsTelefoneBr } from '../../../common/validadores-br';
import { GUARDAS_DO_COMBINADO, MESES_DE_NOVO } from '../cameras.regras';
import { FECHOS, FOLGAS, Fecho, GUARDA_MAX, POR_ONDE, PorOnde, QUEM, Quem, SITUACOES, SituacaoDoPedido } from '../dados.regras';
import { CHAVES_DA_CONTAGEM, type Contagem } from '../o-que-tem';
import type { OndeFicou } from '../pedido-lido';

// AS PORTAS DO PEDIDO DE DADOS (fase CD1) — V100 e V158: o corpo e a consulta chegam crus (`any`, que o pipe global não valida) e são conferidos
// pela classe com `forbidNonWhitelisted` (`lerPelaPorta`, `convocacao/dto/oferta.dto.ts`): campo de fora = 400 com o nome, nada lido nem
// gravado. Quem manda cada campo é Configurações › Dados e câmeras, pelo protótipo `mockups/regem-dados-da-loja.html`.
//
// | Rota                                       | Quem manda (a tela)                      | Campo                     | Regra                                  |
// |--------------------------------------------|------------------------------------------|---------------------------|----------------------------------------|
// | GET  /dados-da-loja/pedidos (consulta)     | a lista                                  | situacao?                 | as 4 situações ou "todos"              |
// |                                            |                                          | busca?, unidadeId?        | texto até 80; uuid                     |
// |                                            |                                          | pagina?                   | 1 a 9999                               |
// | POST /dados-da-loja/pedidos                | "Alguém pediu"                           | chave                     | uma por diálogo aberto                 |
// |                                            |                                          | nome, quem, quer, porOnde | 2 a 120; as listas do diálogo          |
// |                                            |                                          | dia                       | dia do calendário                      |
// |                                            |                                          | lojaId?                   | uuid (com mais de uma loja)            |
// |                                            |                                          | telefone?                 | com DDD; só para achar, não se guarda  |
// |                                            |                                          | colaboradorId?            | uuid (quem trabalha ou trabalhou)      |
// |                                            |                                          | gravadoDia?, gravadoDe?,  | dia; "HH:MM"                           |
// |                                            |                                          | gravadoAte?               |                                        |
// |                                            |                                          | gravadoOnde?, guardaDias? | 2 a 60; 1 a 365                        |
// | POST /pedidos/:id/cadastro                 | "Achar o cadastro"                       | telefone ou colaboradorId | como acima                             |
// | POST /pedidos/:id/codigo                   | "Mandar o código"                        | versao                    | a da gaveta (em todas as de baixo)     |
// | POST /pedidos/:id/conferir-codigo          | "Conferir"                               | codigo                    | 6 números (sem a versão: o código diz) |
// | POST /pedidos/:id/documento                | "Eu vi o documento"                      | ehEla, dia                | true ou false; dia                     |
// | POST /pedidos/:id/separei                  | "Já separei"                             | onde, dia                 | pendrive ou computador; dia            |
// | POST /pedidos/:id/lembrar                  | "Lembrar a gerência"                     | versao                    |                                        |
// | POST /pedidos/:id/fechar                   | "Encerrar o pedido", "Já corrigi"        | como                      | os 5 jeitos de fechar                  |
// |                                            |                                          | nome?                     | 2 a 120 (só em "corrigido")            |
// | POST /pedidos/:id/cashback                 | "Avisar do cashback"                     | texto, escrito            | 10 a 700; "enviar N"                   |
// | POST /pedidos/:id/apagar                   | "Apagar"                                 | visto                     | a contagem da gaveta, chave a chave    |
// |                                            |                                          | escrito, pin              | "apagar N"; o PIN de aprovação         |
// | POST /pedidos/:id/copia                    | "Entregar a cópia"                       | como                      | impressa ou link                       |
// |                                            |                                          | escrito, pin              | "entregar N"; o PIN de aprovação       |
// | POST /pedidos/:id/entregar-gravacao        | "Entregar a gravação" (com a foto)       | a, papel, recebeu         | policia ou justica; 2 a 60; 2 a 80     |
// |                                            |                                          | dia, pin                  | dia; o PIN de aprovação                |
// | GET  /dados-da-loja/equipe (consulta)      | a lista de quem trabalha ou trabalhou    | busca?                    | texto até 80                           |
// | PUT  /dados-da-loja/ajustes                | Ajustes › "Salvar"                       | porOnde?, folgaDias?,     | as listas; ausente = não muda          |
// |                                            |                                          | oferecerCardapio?, email? | true ou false; e-mail, ou vazio        |
// |                                            |                                          | guardaImagemDias?,        | 15, 30 ou 60; 3, 6 ou 12               |
// |                                            |                                          | perguntarMeses?           |                                        |
// |                                            |                                          | gerenteCameras?           | true ou false                          |
// | POST /publico/dados/:endereco/abrir        | a página da cópia                        | codigo                    | 8 letras e números                     |

export const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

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

export class VersaoDoPedidoDto {
  @IsInt({ message: 'versao: a que veio com o pedido.' })
  @Min(1, { message: 'versao: a que veio com o pedido.' })
  versao!: number;
}
class ComPin extends VersaoDoPedidoDto {
  @IsString({ message: 'pin: o PIN de aprovação.' })
  @MaxLength(12, { message: 'pin: o PIN de aprovação.' })
  pin!: string;
}
class EscritoEPin extends ComPin {
  @IsString({ message: 'escrito: a frase que confirma.' })
  @MaxLength(40, { message: 'escrito: a frase que confirma.' })
  escrito!: string;
}

export class ListarPedidosDto {
  @IsOptional()
  @umDe('situacao', [...SITUACOES, 'todos'])
  situacao?: SituacaoDoPedido | 'todos';

  @IsOptional()
  @IsString({ message: 'busca: texto.' })
  @MaxLength(80, { message: 'busca: até 80 letras.' })
  busca?: string;

  @IsOptional()
  @IsUUID('loose', { message: 'unidadeId: a loja vem pelo id dela.' })
  unidadeId?: string;

  @IsOptional()
  @Matches(/^[1-9]\d{0,3}$/, { message: 'pagina: um número de 1 a 9999.' })
  pagina?: string;
}

export class BuscarEquipeDto {
  @IsOptional()
  @IsString({ message: 'busca: texto.' })
  @MaxLength(80, { message: 'busca: até 80 letras.' })
  busca?: string;
}

/** O que a pessoa pode pedir nesta tela. "Não receber promoção" não passa por aqui: o SAIR para na hora. */
export const QUER_DA_TELA = ['copia', 'apagar', 'corrigir', 'gravacao'] as const;

export class NovoPedidoDto {
  @Matches(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, { message: 'chave: a do diálogo aberto.' })
  chave!: string;

  @IsString({ message: 'nome: o nome da pessoa.' })
  @Length(2, 120, { message: 'nome: de 2 a 120 letras.' })
  nome!: string;

  @umDe('quem', QUEM)
  quem!: Quem;

  @umDe('quer', QUER_DA_TELA)
  quer!: (typeof QUER_DA_TELA)[number];

  @umDe('porOnde', POR_ONDE)
  porOnde!: PorOnde;

  @Validate(DiaDoCalendario)
  dia!: string;

  @IsOptional()
  @IsUUID('loose', { message: 'lojaId: a loja vem pelo id dela.' })
  lojaId?: string;

  @IsOptional()
  @IsString({ message: 'telefone: com o DDD, só o número.' })
  @IsTelefoneBr({ message: 'telefone: com o DDD, só o número.' })
  telefone?: string;

  @IsOptional()
  @IsUUID('loose', { message: 'colaboradorId: a pessoa vem pelo id dela.' })
  colaboradorId?: string;

  @IsOptional()
  @Validate(DiaDoCalendario)
  gravadoDia?: string;

  @IsOptional()
  @Matches(HORA, { message: 'gravadoDe: a hora, no formato HH:MM.' })
  gravadoDe?: string;

  @IsOptional()
  @Matches(HORA, { message: 'gravadoAte: a hora, no formato HH:MM.' })
  gravadoAte?: string;

  @IsOptional()
  @IsString({ message: 'gravadoOnde: o lugar da câmera.' })
  @Length(2, 60, { message: 'gravadoOnde: de 2 a 60 letras.' })
  gravadoOnde?: string;

  @IsOptional()
  @IsInt({ message: 'guardaDias: um número de dias.' })
  @Min(1, { message: 'guardaDias: de 1 a 365.' })
  @Max(GUARDA_MAX, { message: 'guardaDias: de 1 a 365.' })
  guardaDias?: number;
}

export class LigarCadastroDto extends VersaoDoPedidoDto {
  @IsOptional()
  @IsString({ message: 'telefone: com o DDD, só o número.' })
  @IsTelefoneBr({ message: 'telefone: com o DDD, só o número.' })
  telefone?: string;

  @IsOptional()
  @IsUUID('loose', { message: 'colaboradorId: a pessoa vem pelo id dela.' })
  colaboradorId?: string;
}

export class ConferirCodigoDto {
  @Matches(/^\d{6}$/, { message: 'codigo: os 6 números que a pessoa recebeu.' })
  codigo!: string;
}

export class DocumentoVistoDto extends VersaoDoPedidoDto {
  @IsBoolean({ message: 'ehEla: true ou false.' })
  ehEla!: boolean;

  @Validate(DiaDoCalendario)
  dia!: string;
}

export const ONDE_FICOU: readonly OndeFicou[] = ['pendrive', 'computador'];
export class SepareiDto extends VersaoDoPedidoDto {
  @umDe('onde', ONDE_FICOU)
  onde!: OndeFicou;

  @Validate(DiaDoCalendario)
  dia!: string;
}

export class FecharPedidoDto extends VersaoDoPedidoDto {
  @umDe('como', FECHOS)
  como!: Fecho;

  @IsOptional()
  @IsString({ message: 'nome: o nome certo.' })
  @Length(2, 120, { message: 'nome: de 2 a 120 letras.' })
  nome?: string;
}

export class AvisarDoCashbackDto extends VersaoDoPedidoDto {
  @IsString({ message: 'texto: a mensagem.' })
  @Length(10, 700, { message: 'texto: de 10 a 700 letras.' })
  texto!: string;

  @IsString({ message: 'escrito: a frase que confirma.' })
  @MaxLength(40, { message: 'escrito: a frase que confirma.' })
  escrito!: string;
}

/** A contagem que a pessoa viu na gaveta, a mesma que o servidor refaz antes de apagar: as chaves da lista, todas, com números inteiros. */
@ValidatorConstraint({ name: 'contagemDaGaveta' })
class ContagemDaGaveta implements ValidatorConstraintInterface {
  validate(v: unknown) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
    const o = v as Record<string, unknown>;
    return Object.keys(o).length === CHAVES_DA_CONTAGEM.length && CHAVES_DA_CONTAGEM.every((k) => Number.isInteger(o[k]) && Number(o[k]) >= 0);
  }
  defaultMessage() {
    return 'visto: a contagem que está na gaveta.';
  }
}

export class ApagarDadosDto extends EscritoEPin {
  @Validate(ContagemDaGaveta)
  visto!: Contagem;
}

export const COMO_ENTREGA = ['impressa', 'link'] as const;
export class EntregarCopiaDto extends EscritoEPin {
  @umDe('como', COMO_ENTREGA)
  como!: (typeof COMO_ENTREGA)[number];
}

/** Vem num formulário com a foto do pedido assinado (opcional): ali todo campo chega como texto. */
export class EntregarGravacaoDto {
  @Type(() => Number)
  @IsInt({ message: 'versao: a que veio com o pedido.' })
  @Min(1, { message: 'versao: a que veio com o pedido.' })
  versao!: number;

  @umDe('a', ['policia', 'justica'])
  a!: 'policia' | 'justica';

  @IsString({ message: 'papel: o número do papel.' })
  @Length(2, 60, { message: 'papel: de 2 a 60 letras ou números.' })
  papel!: string;

  @IsString({ message: 'recebeu: quem recebeu.' })
  @Length(2, 80, { message: 'recebeu: de 2 a 80 letras.' })
  recebeu!: string;

  @Validate(DiaDoCalendario)
  dia!: string;

  @IsString({ message: 'pin: o PIN de aprovação.' })
  @MaxLength(12, { message: 'pin: o PIN de aprovação.' })
  pin!: string;
}

export const POR_ONDE_PEDEM = ['whatsapp', 'email', 'dois'] as const;
const EMAIL_OU_VAZIO = /^(?:[^\s@"'<>]+@[^\s@"'<>]+\.[^\s@"'<>]{2,})?$/;
export class SalvarAjustesDto {
  @IsInt({ message: 'versao: a que veio com os ajustes.' })
  @Min(1, { message: 'versao: a que veio com os ajustes.' })
  versao!: number;

  @IsOptional()
  @umDe('porOnde', POR_ONDE_PEDEM)
  porOnde?: (typeof POR_ONDE_PEDEM)[number];

  /** Vazio tira o e-mail. */
  @ValidateIf((o: SalvarAjustesDto) => o.email !== undefined)
  @IsString({ message: 'email: o e-mail da loja, ou vazio.' })
  @MaxLength(120, { message: 'email: até 120 letras.' })
  @Matches(EMAIL_OU_VAZIO, { message: 'email: o e-mail da loja, ou vazio.' })
  email?: string;

  @IsOptional()
  @IsBoolean({ message: 'oferecerCardapio: true ou false.' })
  oferecerCardapio?: boolean;

  @IsOptional()
  @umDe('folgaDias', FOLGAS)
  folgaDias?: number;

  @IsOptional()
  @umDe('guardaImagemDias', GUARDAS_DO_COMBINADO)
  guardaImagemDias?: number;

  @IsOptional()
  @umDe('perguntarMeses', MESES_DE_NOVO)
  perguntarMeses?: number;

  @IsOptional()
  @IsBoolean({ message: 'gerenteCameras: true ou false.' })
  gerenteCameras?: boolean;
}

/** O código da página da cópia: 8 letras e números, sem os que se confundem (0, O, 1, I, L). */
export const CODIGO_DA_COPIA = /^[2-9A-HJKMNP-Z]{8}$/;
export class AbrirCopiaDto {
  @IsString({ message: 'codigo: o código da cópia.' })
  @MaxLength(20, { message: 'codigo: o código da cópia.' })
  codigo!: string;
}
