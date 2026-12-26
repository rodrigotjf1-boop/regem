import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsObject, IsOptional, IsString, Length, Matches, Max, MaxLength, Min, Validate, ValidateIf,
  type ValidationArguments, ValidatorConstraint, ValidatorConstraintInterface,
} from 'class-validator';
import { ehDia } from '../../../common/regras-escala';
import { IsTelefoneBr } from '../../../common/validadores-br';
import { FILTROS, type Situacao } from '../agenda.regras';
import { AVISOS, type ChaveDoAviso, type ValorDoAviso } from '../ajustes-da-agenda';
import { DIAS_DA_GUIA, type DiaDaGuia } from '../datas-das-obrigacoes';
import { PERGUNTAS, QUEM_CURTO, type Pergunta, type QuemFazAObrigacao } from '../obrigacoes';

// AS PORTAS DA AGENDA (V100 e V158): o corpo e a consulta chegam crus e são conferidos pela classe com `lerPelaPorta`
// (`convocacao/dto/oferta.dto.ts`): campo de fora = 400 com o nome, nada lido nem gravado. Quem manda cada campo é a tela de
// Financeiro › Impostos e obrigações (fase O2), pelo protótipo `mockups/regem-agenda-obrigacoes.html`. Dinheiro, sempre em centavos inteiros.
// O objeto dos avisos e cada linha do mês passam pela mesma porta, um a um, com a classe deles: a recusa diz qual campo.
//
// | Rota (/agenda-obrigacoes)             | Quem manda (a tela)                  | Campo                         | Regra                                          |
// |---------------------------------------|--------------------------------------|-------------------------------|------------------------------------------------|
// | GET  / (consulta)                     | a lista                              | busca?                        | texto até 80                                   |
// |                                       |                                      | periodo?                      | AAAA-MM ou "depois"; vazio = o mês e os próximos |
// |                                       |                                      | quem?                         | loja, contador, janela                         |
// |                                       |                                      | loja?                         | "empresa" ou o id da loja                      |
// |                                       |                                      | situacao?, pagina?            | as do filtro ou "todas"; 1 a 9999              |
// | PUT  /ajustes                         | "Ajustes da agenda"                  | versao                        | a da leitura                                   |
// |                                       |                                      | diaDaGuia?                    | 10, 15 ou 18                                   |
// |                                       |                                      | conferirComContador?, misterPergunta? | true ou false                          |
// |                                       |                                      | avisos?                       | só os mudados, cada um com um valor da lista   |
// | PUT  /contador                        | "O contador"                         | nome, quem?                   | 2 a 80; até 60 (vazio = tirar)                 |
// |                                       |                                      | whatsapp, email?              | com DDD; e-mail (vazio = tirar)                |
// |                                       |                                      | pin?                          | na 1ª confirmação e se o telefone ou o e-mail muda |
// |                                       |                                      | versao                        | a da leitura                                   |
// | PUT  /perguntas                       | as perguntas de uma vez só           | lugar, pergunta               | os que vieram na leitura                       |
// |                                       |                                      | resposta                      | "sim" ou "nao"; no regime, o código dele       |
// |                                       |                                      | contadorConfirmou             | true ou false                                  |
// | POST /mes/:mes/mandei                 | "Mandar ao contador"                 | (nenhum)                      |                                                |
// | POST /mes/:mes/conferir               | "O contador conferiu"                | itens[]: id, disse, data?     | confere, outra_data (com o dia), nao_tem       |
// |                                       |                                      | versao                        | a da leitura                                   |
// | POST /guias/ler (multipart)           | "Enviar a guia", ao escolher o arquivo | arquivo                     | foto ou PDF até 8 MB, pelos bytes; nada é guardado |
// |                                       |                                      | obrigacaoId?                  | o da gaveta de onde a pessoa mandou            |
// | POST /arquivos (multipart)            | ao guardar a guia, o comprovante ou o recibo | arquivo               | foto ou PDF até 8 MB, pelos bytes              |
// | POST /guias                           | "Enviar a guia"                      | obrigacaoId                   | o id da linha da agenda                        |
// |                                       |                                      | mes?                          | AAAA-MM, ou AAAA                               |
// |                                       |                                      | documento?, quemRecebe?       | como estão na guia                             |
// |                                       |                                      | vencimento?, valorCentavos?   | dia do calendário; maior que zero              |
// |                                       |                                      | linhaDigitavel?, pixCopiaECola? | o código e o Pix, inteiros                   |
// |                                       |                                      | fotoRef?                      | a referência que `POST /arquivos` devolveu     |
// | POST /guias/:guiaId/lancar            | "Lançar com o PIN"                   | contadorConfirmou?            | true: ele confirmou o que não batia            |
// |                                       |                                      | versao, pin                   | a da guia; o PIN de aprovação                  |
// | POST /guias/:guiaId/descartar         | "Descartar"                          | versao                        | a da guia                                      |
// | PUT  /:id/folha                       | "Informar o total da folha"          | liquidaCentavos?, brutaCentavos? | ausente = fica como está; nulo = tirar      |
// |                                       |                                      | versao                        | a da gaveta                                    |
// | POST /:id/baixa                       | "Dar baixa com o PIN"                | pagoEm                        | dia, até hoje                                  |
// |                                       |                                      | valorCentavos?, comprovanteRef? | sem o valor, vale o que a agenda sabe        |
// |                                       |                                      | versao, pin                   | a da gaveta; o PIN de aprovação                |
// | POST /:id/recibo                      | "Juntar o recibo"                    | entregueEm                    | dia, até hoje                                  |
// |                                       |                                      | recibo?, reciboRef?           | o número até 60, ou a foto: ao menos um dos dois |
// |                                       |                                      | versao                        | a da gaveta                                    |
// | POST /:id/desfazer-baixa, desfazer-recibo | os botões da gaveta              | versao                        | a da gaveta                                    |
// | POST /:id/perguntar                   | "Perguntar ao contador", do WhatsApp dela | texto                    | 1 a 600 letras, o que a pessoa leu e mudou     |
// | POST /:id/mandar-pergunta             | o mesmo, pelo WhatsApp da loja       | texto                         | 1 a 600 letras, o que a pessoa leu e mudou     |
// |                                       |                                      | contato                       | a marca do contato que veio na gaveta          |
// | POST /:id/avisar-presidente           | "Avisar o presidente", o gerente     | (nenhum)                      |                                                |

const VERSAO = /^\d{1,20}$/;
/** R$ 99.999.999,99 */
const TETO = 9_999_999_999;

@ValidatorConstraint({ name: 'diaDoCalendario' })
class DiaDoCalendario implements ValidatorConstraintInterface {
  validate(v: unknown) {
    return typeof v === 'string' && ehDia(v);
  }
  defaultMessage(a?: ValidationArguments) {
    return `${a?.property ?? 'dia'}: um dia do calendário, no formato AAAA-MM-DD.`;
  }
}

export class VersaoDto {
  @Matches(VERSAO, { message: 'versao: a que veio com a leitura.' })
  versao!: string;
}
class ComPinEVersao extends VersaoDto {
  @IsString({ message: 'pin: o PIN de aprovação.' })
  @MaxLength(12, { message: 'pin: o PIN de aprovação.' })
  pin!: string;
}

export class ListarAgendaDto {
  @IsOptional()
  @IsString({ message: 'busca: texto.' })
  @MaxLength(80, { message: 'busca: até 80 letras.' })
  busca?: string;

  @IsOptional()
  @Matches(/^(|depois|20\d{2}-(0[1-9]|1[0-2]))$/, { message: 'periodo: um mês (AAAA-MM) ou "depois".' })
  periodo?: string;

  @IsOptional()
  @IsIn(['', ...Object.keys(QUEM_CURTO)], { message: `quem: um destes: ${Object.keys(QUEM_CURTO).join(', ')}.` })
  quem?: QuemFazAObrigacao | '';

  @IsOptional()
  @Matches(/^(|empresa|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i, { message: 'loja: "empresa" ou o id da loja.' })
  loja?: string;

  @IsOptional()
  @IsIn(['', ...FILTROS.map((f) => f.situacao)], { message: `situacao: uma destas: ${FILTROS.map((f) => f.situacao).join(', ')}.` })
  situacao?: Situacao | 'todas' | '';

  @IsOptional()
  @Matches(/^[1-9]\d{0,3}$/, { message: 'pagina: um número de 1 a 9999.' })
  pagina?: string;
}

// ─── Os ajustes, o contador e as perguntas ──────────────────────────────────────────────────────────

const umDe = (chave: ChaveDoAviso) => ({ message: `${chave}: um destes: ${AVISOS[chave].opcoes.map((o) => o.valor).join(', ')}.` });
const valores = (chave: ChaveDoAviso): ValorDoAviso[] => AVISOS[chave].opcoes.map((o) => o.valor);
/** O objeto `avisos` dos ajustes: só os que a pessoa mudou. */
export class AvisosDto {
  @IsOptional()
  @IsIn(valores('das'), umDe('das'))
  das?: ValorDoAviso;

  @IsOptional()
  @IsIn(valores('fgtsInss'), umDe('fgtsInss'))
  fgtsInss?: ValorDoAviso;

  @IsOptional()
  @IsIn(valores('salario'), umDe('salario'))
  salario?: ValorDoAviso;

  @IsOptional()
  @IsIn(valores('semGuia'), umDe('semGuia'))
  semGuia?: ValorDoAviso;

  @IsOptional()
  @IsIn(valores('janelas'), umDe('janelas'))
  janelas?: ValorDoAviso;

  @IsOptional()
  @IsIn(valores('decimo'), umDe('decimo'))
  decimo?: ValorDoAviso;

  @IsOptional()
  @IsIn(valores('caixa'), umDe('caixa'))
  caixa?: ValorDoAviso;
}

export class AjustesDto extends VersaoDto {
  @IsOptional()
  @IsIn(DIAS_DA_GUIA as unknown as number[], { message: `diaDaGuia: um destes: ${DIAS_DA_GUIA.join(', ')}.` })
  diaDaGuia?: DiaDaGuia;

  @IsOptional()
  @IsBoolean({ message: 'conferirComContador: true ou false.' })
  conferirComContador?: boolean;

  @IsOptional()
  @IsBoolean({ message: 'misterPergunta: true ou false.' })
  misterPergunta?: boolean;

  /** Conferido à parte, pela `AvisosDto`. */
  @IsOptional()
  @IsObject({ message: 'avisos: um objeto com os que mudaram.' })
  avisos?: object;
}

export class ContadorDto {
  @IsString({ message: 'nome: o escritório ou o contador.' })
  @Length(2, 80, { message: 'nome: de 2 a 80 letras.' })
  nome!: string;

  @IsOptional()
  @IsString({ message: 'quem: quem atende você.' })
  @MaxLength(60, { message: 'quem: até 60 letras.' })
  quem?: string;

  @IsString({ message: 'whatsapp: texto.' })
  @IsTelefoneBr()
  whatsapp!: string;

  @IsOptional()
  @ValidateIf((o: ContadorDto) => o.email !== '')
  @IsEmail({}, { message: 'email: confira o endereço.' })
  @MaxLength(120, { message: 'email: até 120 letras.' })
  email?: string;

  @IsOptional()
  @IsString({ message: 'pin: o PIN de aprovação.' })
  @MaxLength(12, { message: 'pin: o PIN de aprovação.' })
  pin?: string;

  @Matches(/^\d{1,20}\.\d{1,20}$/, { message: 'versao: a que veio com a leitura.' })
  versao!: string;
}

export class RespostaDto {
  @Matches(/^(empresa|[0-9A-Z]{8}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/, { message: 'lugar: o que veio com a pergunta.' })
  lugar!: string;

  @IsIn(['regime', ...PERGUNTAS], { message: `pergunta: uma destas: ${['regime', ...PERGUNTAS].join(', ')}.` })
  pergunta!: Pergunta | 'regime';

  @Matches(/^[a-z_]{3,30}$/, { message: 'resposta: "sim" ou "nao"; no regime, o que veio na leitura.' })
  resposta!: string;

  @IsBoolean({ message: 'contadorConfirmou: true ou false.' })
  contadorConfirmou!: boolean;
}

// ─── O mês com o contador ───────────────────────────────────────────────────────────────────────────

export const RESPOSTAS_DO_CONTADOR = ['confere', 'outra_data', 'nao_tem'] as const;
/** Cada linha de `itens`. */
export class ItemDoMesDto {
  @IsString({ message: 'id: o da linha.' })
  @MaxLength(80, { message: 'id: o da linha.' })
  id!: string;

  @IsIn(RESPOSTAS_DO_CONTADOR as unknown as string[], { message: `disse: um destes: ${RESPOSTAS_DO_CONTADOR.join(', ')}.` })
  disse!: (typeof RESPOSTAS_DO_CONTADOR)[number];

  @ValidateIf((o: ItemDoMesDto) => o.disse === 'outra_data' || o.data !== undefined)
  @Validate(DiaDoCalendario)
  data?: string;
}
export class ConferirMesDto extends VersaoDto {
  @IsArray({ message: 'itens: a lista das que ele respondeu.' })
  @ArrayMinSize(1, { message: 'itens: marque ao menos uma.' })
  @ArrayMaxSize(200, { message: 'itens: até 200.' })
  itens!: unknown[];
}

// ─── A guia ─────────────────────────────────────────────────────────────────────────────────────────

/** O que vai junto do arquivo, para ler. */
export class LerGuiaDto {
  @IsOptional()
  @IsString({ message: 'obrigacaoId: o da linha da agenda.' })
  @MaxLength(80, { message: 'obrigacaoId: o da linha da agenda.' })
  obrigacaoId?: string;
}

export class GuiaDto {
  @IsString({ message: 'obrigacaoId: o da linha da agenda.' })
  @MaxLength(80, { message: 'obrigacaoId: o da linha da agenda.' })
  obrigacaoId!: string;

  @IsOptional()
  @Matches(/^20\d{2}(-(0[1-9]|1[0-2]))?$/, { message: 'mes: AAAA-MM, ou só o ano.' })
  mes?: string;

  @IsOptional()
  @IsString({ message: 'documento: o CNPJ que está na guia.' })
  @MaxLength(20, { message: 'documento: o CNPJ que está na guia.' })
  documento?: string;

  @IsOptional()
  @IsString({ message: 'quemRecebe: texto.' })
  @MaxLength(80, { message: 'quemRecebe: até 80 letras.' })
  quemRecebe?: string;

  @IsOptional()
  @Validate(DiaDoCalendario)
  vencimento?: string;

  @IsOptional()
  @IsInt({ message: 'valorCentavos: um número inteiro de centavos.' })
  @Min(1, { message: 'valorCentavos: maior que zero.' })
  @Max(TETO, { message: 'valorCentavos: até R$ 99.999.999,99.' })
  valorCentavos?: number;

  @IsOptional()
  @Matches(/^[\d .-]{44,80}$/, { message: 'linhaDigitavel: os números do código.' })
  linhaDigitavel?: string;

  @IsOptional()
  @IsString({ message: 'pixCopiaECola: texto.' })
  @Length(30, 700, { message: 'pixCopiaECola: o texto inteiro do Pix copia e cola.' })
  pixCopiaECola?: string;

  @IsOptional()
  @IsString({ message: 'fotoRef: a referência da foto.' })
  @Length(1, 300, { message: 'fotoRef: a referência da foto.' })
  fotoRef?: string;
}

export class LancarGuiaDto extends ComPinEVersao {
  @IsOptional()
  @IsBoolean({ message: 'contadorConfirmou: true ou false.' })
  contadorConfirmou?: boolean;
}

// ─── A obrigação ────────────────────────────────────────────────────────────────────────────────────

export class FolhaDto extends VersaoDto {
  @IsOptional()
  @IsInt({ message: 'liquidaCentavos: um número inteiro de centavos.' })
  @Min(1, { message: 'liquidaCentavos: maior que zero.' })
  @Max(TETO, { message: 'liquidaCentavos: até R$ 99.999.999,99.' })
  liquidaCentavos?: number | null;

  @IsOptional()
  @IsInt({ message: 'brutaCentavos: um número inteiro de centavos.' })
  @Min(1, { message: 'brutaCentavos: maior que zero.' })
  @Max(TETO, { message: 'brutaCentavos: até R$ 99.999.999,99.' })
  brutaCentavos?: number | null;
}

export class BaixaDto extends ComPinEVersao {
  @Validate(DiaDoCalendario)
  pagoEm!: string;

  @IsOptional()
  @IsInt({ message: 'valorCentavos: um número inteiro de centavos.' })
  @Min(1, { message: 'valorCentavos: maior que zero.' })
  @Max(TETO, { message: 'valorCentavos: até R$ 99.999.999,99.' })
  valorCentavos?: number;

  @IsOptional()
  @IsString({ message: 'comprovanteRef: a referência da foto.' })
  @Length(1, 300, { message: 'comprovanteRef: a referência da foto.' })
  comprovanteRef?: string;
}

export class ReciboDto extends VersaoDto {
  @Validate(DiaDoCalendario)
  entregueEm!: string;

  @IsOptional()
  @IsString({ message: 'recibo: o número do recibo.' })
  @MaxLength(60, { message: 'recibo: até 60 letras.' })
  recibo?: string;

  @IsOptional()
  @IsString({ message: 'reciboRef: a referência da foto.' })
  @Length(1, 300, { message: 'reciboRef: a referência da foto.' })
  reciboRef?: string;
}

export class PerguntarDto {
  @IsString({ message: 'texto: a pergunta.' })
  @Length(1, 600, { message: 'texto: de 1 a 600 letras.' })
  texto!: string;
}

export class MandarPerguntaDto extends PerguntarDto {
  @IsString({ message: 'contato: a marca que veio na gaveta.' })
  @Matches(/^[0-9a-f]{12}$/, { message: 'contato: a marca que veio na gaveta.' })
  contato!: string;
}
