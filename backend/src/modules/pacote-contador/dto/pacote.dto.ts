import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsString, IsUUID, Matches, MaxLength, Min, ValidateIf } from 'class-validator';
import { FILTROS_DOS_MESES, type FiltroDosMeses } from '../pacote.meses';
import { CUIDA, PARTES, REGIMES, SITUACOES, type Cuida, type Lado, type ParteId, type Regime, type Situacao } from '../pacote.partes';
import { COBRANCAS, DIAS_DE_MONTAR, VALIDADES, type Cobranca } from '../pacote.prazos';
import { TIPOS_DA_VOLTA, type TipoDaVolta } from '../pacote.volta';

// AS PORTAS DO PACOTE DO CONTADOR (fase P1) — V100 e V158: o corpo e a consulta chegam crus e são conferidos pela classe, que recusa o campo de fora
// (`lerPelaPorta`, `convocacao/dto/oferta.dto.ts`): 400 com o nome, nada lido nem gravado. Quem manda cada campo é a tela da fase P2 e a página da fase
// P3, pelo protótipo `mockups/regem-pacote-do-contador.html`. Campo opcional sem valor não vai no pedido.
//
// | Rota (sob /pacote-contador)               | Quem manda                          | Campo             | Regra                                   |
// |-------------------------------------------|-------------------------------------|-------------------|-----------------------------------------|
// | PATCH  /ajustes                           | a barra de alterações, só o que mudou | versao          | a que a tela mostrou                    |
// |                                           |                                     | diaDeMontar?, cobranca?, validade?, regime? | um valor da lista de cada um |
// |                                           |                                     | pedirGerencia?, compra?, bebida?, extrato?, ponto?, guias? | sim ou não    |
// | POST   /pessoas                           | "Conferir com o PIN" (contato novo) | chave             | uuid da tentativa                       |
// |                                           |                                     | cuida             | fiscal, folha ou tudo                   |
// |                                           |                                     | nome              | 2 a 80                                  |
// |                                           |                                     | email, whatsapp   | o contato; com `cadastro`, só o que falta nele |
// |                                           |                                     | cadastro?         | a marca do contador que a tela mostrou  |
// |                                           |                                     | pin               | o de aprovação                          |
// | PATCH  /pessoas/:id                       | "Mudar", só o que mudou             | versao            | a que a tela mostrou                    |
// |                                           |                                     | nome?, cuida?, email?, whatsapp? | como acima               |
// |                                           |                                     | pin?              | menos quando só o nome muda             |
// | POST   /pessoas/:id/codigos               | "Mandar os códigos de novo"         | versao            | a que a tela mostrou                    |
// | POST   /pessoas/:id/remover               | "Tirar da lista"                    | versao            | a que a tela mostrou                    |
// | GET    /mes                               | a lista das partes                  | mes?              | ano e mês; sem ele, o último que fechou |
// |                                           | os filtros                          | situacao?, lado?  | um valor da lista de cada um            |
// |                                           | a busca                             | busca?            | até 60                                  |
// | GET    /mes/:mes/sem-nota                 | "Ver quais"                         | pagina?           | a partir de 1                           |
// | POST   /mes/:mes/mandar                   | "Mandar com o PIN" e "Mandar assim mesmo" | chave       | uuid da tentativa                       |
// |                                           |                                     | versao            | a do envio que a tela mostrou           |
// |                                           |                                     | pin               | o de aprovação                          |
// |                                           | só no primeiro envio da empresa     | confirmacao?      | "enviar" e o número de partes           |
// | POST   /mes/:mes/link                     | "Mandar outro"                      | chave, pessoaId   | uuid da tentativa; quem recebe          |
// |                                           |                                     | partes            | as que a tela mostrou                   |
// |                                           | quando vai parte que ela ainda não recebeu | pin?       | o de aprovação                          |
// | POST   /mes/:mes/cobrar                   | "Cobrar"                            | chave, pessoaId   | como acima                              |
// |                                           |                                     | texto             | até 600                                 |
// | POST   /mes/:mes/correcao                 | "Mandar a correção"                 | chave             | uuid da tentativa                       |
// |                                           |                                     | versao            | a da correção que a tela mostrou        |
// |                                           |                                     | pin               | o de aprovação                          |
// | POST   /mes/:mes/pedir                    | "Pedir à gerência"                  | chave             | uuid da tentativa                       |
// | POST   /mes/:mes/perguntas/:id/responder  | "Responder"                         | versao            | a da pergunta que a tela mostrou        |
// |                                           |                                     | texto             | até 1.000                               |
// | GET    /meses                             | os filtros dos meses                | situacao?         | um valor da lista                       |
// | POST   /guias/:id/conferir                | "Conferir e guardar", em Impostos e obrigações | versao | a do arquivo que a tela mostrou         |
// |                                           |                                     | guia              | os campos de "Enviar a guia" (`GuiaDto`), menos o arquivo |
// | POST   /guias/:id/devolver                | "Não é isto"                        | versao, motivo    | a do arquivo; 3 a 300 letras            |
// | POST   /guias/:id/da-folha                | "É da folha: guardar como contracheque" | versao        | a do arquivo                            |
// | POST   /guias/:id/reabrir                 | "Voltar para conferir"              | versao            | a do arquivo                            |
//
// | Rota (sob /publico/pacote/:endereco)      | Quem manda                          | Campo             | Regra                                   |
// |-------------------------------------------|-------------------------------------|-------------------|-----------------------------------------|
// | POST   /contato                           | "Confirmar", na página do contato   | codigoEmail, codigoWhatsapp | seis números cada             |
// | POST   /abrir                             | "Abrir", com o código               | codigo            | seis números                            |
// | POST   /pergunta                          | "Falta uma coisa"                   | chave             | uuid da tentativa                       |
// |                                           |                                     | texto             | até 1.000                               |
// | POST   /guias (multipart)                 | "Mandar à loja"                     | tipo              | guia ou contracheques                   |
// |                                           |                                     | arquivos          | até 5, de até 10 MB: PDF, JPG ou PNG, pelos bytes |
//
// Sem corpo: POST /codigo, /recebi e /outro-link. Com a página aberta, todo pedido leva a sessão no cabeçalho `x-pacote-sessao`: nunca no endereço.

const VERSAO = 'versao: a que a tela mostrou.';
const CHAVE = 'chave: o id desta tentativa.';
const PIN = 'pin: o seu PIN de aprovação.';
const CONFIRMACAO = 'confirmacao: "enviar" e o número de partes.';
const PESSOA = 'pessoaId: quem recebe.';
const AS_PARTES = 'partes: as que a tela mostrou.';
const SEIS_NUMEROS = 'codigo: os seis números.';
const lista = <T>(l: readonly T[]): T[] => l as T[];
const simOuNao = (campo: string) => ({ message: `${campo}: sim ou não.` });
/** Sem o campo, nada a conferir. Mandado em branco (`null`), é recusado: ele chegaria a uma coluna que não aceita vazio. */
const Opcional = () => ValidateIf((_o, v) => v !== undefined);

export class VersaoDto {
  @IsInt({ message: VERSAO })
  @Min(0, { message: VERSAO })
  versao!: number;
}

export class AjustesDto extends VersaoDto {
  @Opcional()
  @IsIn(lista<number>(DIAS_DE_MONTAR), { message: 'diaDeMontar: 1, 2 ou 3.' })
  diaDeMontar?: number;

  @Opcional()
  @IsIn(lista(COBRANCAS), { message: 'cobranca: 3_e_7, 5 ou nunca.' })
  cobranca?: Cobranca;

  @Opcional()
  @IsIn(lista<number>(VALIDADES), { message: 'validade: 3, 7 ou 15 dias.' })
  validade?: number;

  @Opcional()
  @IsIn(lista(REGIMES), { message: 'regime: caixa, competencia ou nao_sei.' })
  regime?: Regime;

  @Opcional()
  @IsBoolean(simOuNao('pedirGerencia'))
  pedirGerencia?: boolean;

  @Opcional()
  @IsBoolean(simOuNao('compra'))
  compra?: boolean;

  @Opcional()
  @IsBoolean(simOuNao('bebida'))
  bebida?: boolean;

  @Opcional()
  @IsBoolean(simOuNao('extrato'))
  extrato?: boolean;

  @Opcional()
  @IsBoolean(simOuNao('ponto'))
  ponto?: boolean;

  @Opcional()
  @IsBoolean(simOuNao('guias'))
  guias?: boolean;
}

class DaPessoaDto {
  @Opcional()
  @IsString({ message: 'nome: texto.' })
  @MaxLength(120, { message: 'nome: até 80 letras.' })
  nome?: string;

  @Opcional()
  @IsString({ message: 'email: texto.' })
  @MaxLength(200, { message: 'email: até 160 letras.' })
  email?: string;

  @Opcional()
  @IsString({ message: 'whatsapp: texto.' })
  @MaxLength(30, { message: 'whatsapp: o número com o DDD.' })
  whatsapp?: string;
}

export class PessoaNovaDto extends DaPessoaDto {
  @IsUUID('loose', { message: CHAVE })
  chave!: string;

  @IsIn(lista(CUIDA), { message: 'cuida: fiscal, folha ou tudo.' })
  cuida!: Cuida;

  @Opcional()
  @Matches(/^[0-9a-f]{12}$/, { message: 'cadastro: a marca do contador que a tela mostrou.' })
  cadastro?: string;

  @IsString({ message: PIN })
  @MaxLength(20, { message: PIN })
  pin!: string;
}

export class MudarPessoaDto extends DaPessoaDto {
  @IsInt({ message: VERSAO })
  @Min(0, { message: VERSAO })
  versao!: number;

  @Opcional()
  @IsIn(lista(CUIDA), { message: 'cuida: fiscal, folha ou tudo.' })
  cuida?: Cuida;

  @Opcional()
  @IsString({ message: PIN })
  @MaxLength(20, { message: PIN })
  pin?: string;
}

export class ConsultaDoMesDto {
  @Opcional()
  @Matches(/^20\d{2}-(0[1-9]|1[0-2])$/, { message: 'mes: o ano e o mês, como em 2026-12.' })
  mes?: string;

  @Opcional()
  @IsIn(['todas', ...SITUACOES], { message: `situacao: todas, ${SITUACOES.slice(0, -1).join(', ')} ou ${SITUACOES[SITUACOES.length - 1]}.` })
  situacao?: Situacao | 'todas';

  @Opcional()
  @IsString({ message: 'busca: texto.' })
  @MaxLength(60, { message: 'busca: até 60 letras.' })
  busca?: string;

  @Opcional()
  @IsIn(['fiscal', 'folha'], { message: 'lado: fiscal ou folha.' })
  lado?: Lado;
}

export class ConsultaDosMesesDto {
  @Opcional()
  @IsIn(lista(FILTROS_DOS_MESES), { message: `situacao: ${FILTROS_DOS_MESES.slice(0, -1).join(', ')} ou ${FILTROS_DOS_MESES[FILTROS_DOS_MESES.length - 1]}.` })
  situacao?: FiltroDosMeses;
}

export class PaginaDto {
  @Opcional()
  @Matches(/^[1-9]\d{0,3}$/, { message: 'pagina: um número, a partir de 1.' })
  pagina?: string;
}

export class ChaveDto {
  @IsUUID('loose', { message: CHAVE })
  chave!: string;
}

export class CorrecaoDto extends ChaveDto {
  @Matches(/^[0-9a-f]{32}$/, { message: VERSAO })
  versao!: string;

  @IsString({ message: PIN })
  @MaxLength(20, { message: PIN })
  pin!: string;
}

export class MandarDto extends CorrecaoDto {
  @Opcional()
  @IsString({ message: CONFIRMACAO })
  @MaxLength(40, { message: CONFIRMACAO })
  confirmacao?: string;
}

export class OutroLinkDto extends ChaveDto {
  @IsUUID('loose', { message: PESSOA })
  pessoaId!: string;

  @IsArray({ message: AS_PARTES })
  @ArrayNotEmpty({ message: AS_PARTES })
  @ArrayMaxSize(PARTES.length, { message: AS_PARTES })
  @IsIn(lista(PARTES), { each: true, message: AS_PARTES })
  partes!: ParteId[];

  @Opcional()
  @IsString({ message: PIN })
  @MaxLength(20, { message: PIN })
  pin?: string;
}

export class CobrarDto extends ChaveDto {
  @IsUUID('loose', { message: PESSOA })
  pessoaId!: string;

  @IsString({ message: 'texto: a mensagem.' })
  @MaxLength(600, { message: 'texto: até 600 letras.' })
  texto!: string;
}

export class ResponderDto extends VersaoDto {
  @IsString({ message: 'texto: a resposta.' })
  @MaxLength(1000, { message: 'texto: até 1.000 letras.' })
  texto!: string;
}

export class ConferirGuiaDto extends VersaoDto {
  @IsObject({ message: 'guia: os campos da guia.' })
  guia!: Record<string, unknown>;
}

export class DevolverDto extends VersaoDto {
  @IsString({ message: 'motivo: o que está errado.' })
  @MaxLength(300, { message: 'motivo: até 300 letras.' })
  motivo!: string;
}

export class AbrirDto {
  @IsString({ message: SEIS_NUMEROS })
  @MaxLength(20, { message: SEIS_NUMEROS })
  codigo!: string;
}

export class PerguntarDto extends ChaveDto {
  @IsString({ message: 'texto: o que falta.' })
  @MaxLength(1000, { message: 'texto: até 1.000 letras.' })
  texto!: string;
}

export class MandarDeVoltaDto {
  @IsIn(lista(TIPOS_DA_VOLTA), { message: 'tipo: guia ou contracheques.' })
  tipo!: TipoDaVolta;
}

export class ConfirmarContatoDto {
  @IsString({ message: 'codigoEmail: os seis números do e-mail.' })
  @MaxLength(20, { message: 'codigoEmail: os seis números do e-mail.' })
  codigoEmail!: string;

  @IsString({ message: 'codigoWhatsapp: os seis números do WhatsApp.' })
  @MaxLength(20, { message: 'codigoWhatsapp: os seis números do WhatsApp.' })
  codigoWhatsapp!: string;
}
