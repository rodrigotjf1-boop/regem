import { IsBoolean, IsIn, IsInt, IsString, IsUUID, Matches, MaxLength, Min, ValidateIf } from 'class-validator';
import type { Conferencia, Dispensa } from './problemas.leitura';
import { MOTIVOS_DO_PROBLEMA, OPCOES_DO_LIMITE, SITUACOES_DO_PROBLEMA, type MotivoDoProblema, type SituacaoDoProblema } from './problemas.regras';

// AS PORTAS DE QUEM TEVE PROBLEMA (RC3) — V100 e V158, como as das avaliações: o corpo chega cru, e o campo de fora é recusado com o nome dele,
// antes de ler, gravar ou gastar PIN. Quem manda é Atendimento › Mais › Quem teve problema.
//
// | Rota (/quem-teve-problema…)     | Campo      | Regra                                                                    |
// |---------------------------------|------------|--------------------------------------------------------------------------|
// | GET  (a lista)                  | sit?       | mandar, conferir, fechada, mandada, voltou, nao                          |
// |                                 | motivo?    | atraso, faltou, errado, murcha, frio, embalagem, entregador, cobranca    |
// |                                 | busca?     | até 60 letras                                                            |
// |                                 | limite?    | 1 a 500, em texto                                                        |
// | GET  /aprovacao                 | (nenhum)   | que PIN a pessoa digita, com a frase secreta dela                        |
// | GET  /:id, /:id/brindes         | (nenhum)   | o id é o do pedido                                                       |
// | POST /:id/conferir              | versao     | a da gaveta (0: ninguém mexeu ainda). Mudou no meio tempo, 409            |
// |                                 | resposta   | saiu_sem, saiu_certo, ninguem_lembra                                     |
// | POST /:id/nao-mandar            | versao, motivo | falei, nao_foi_erro, outro                                           |
// | POST /:id/voltar-atras          | versao     |                                                                          |
// | POST /:id/esperar               | versao     |                                                                          |
// | POST /:id/pedir-foto            | versao     |                                                                          |
// | POST /:id/pedir-ao-presidente   | versao     |                                                                          |
// | POST /:id/mandar                | pedido     | uuid do toque: repetido, devolve o que já fez                            |
// |                                 | versao     | como acima                                                               |
// |                                 | texto      | até 2.000 letras; vazio na mensagem paga                                 |
// |                                 | brinde     | `premio:<uuid>`, `cupom:<uuid>` ou vazio                                 |
// |                                 | marca      | a do brinde que a tela mostrou; vazio sem brinde                         |
// |                                 | paga       | true: a pessoa viu o preço                                               |
// |                                 | pin?       | o de aprovação, só com brinde                                            |
// | POST /:id/chegou                | versao, chegou | a que o WhatsApp não confirmou: chegou ou não                        |
// | POST /limite                    | caso, dia, mes | em centavos, um dos valores da janela                                |
// |                                 | diasPorCliente | 30, 60, 90                                                           |
// |                                 | versao, pin | a dos ajustes; o PIN de aprovação                                       |
// | POST /modelo                    | (nenhum)   | pede à Meta que libere o texto da mensagem paga                          |

const SeVier = () => ValidateIf((_o, v) => v !== undefined);
const lista = (l: readonly unknown[]): string => l.join(', ');

export class FiltrosDosProblemasDto {
  @SeVier() @IsIn([...SITUACOES_DO_PROBLEMA], { message: `sit: ${lista(SITUACOES_DO_PROBLEMA)}.` }) sit?: SituacaoDoProblema;
  @SeVier() @IsIn([...MOTIVOS_DO_PROBLEMA], { message: `motivo: ${lista(MOTIVOS_DO_PROBLEMA)}.` }) motivo?: MotivoDoProblema;
  @SeVier() @IsString({ message: 'busca: até 60 letras.' }) @MaxLength(60, { message: 'busca: até 60 letras.' }) busca?: string;
  @SeVier() @Matches(/^([1-9]\d?|[1-4]\d\d|500)$/, { message: 'limite: de 1 a 500.' }) limite?: string;
}

const VERSAO = { message: 'versao: a que a tela mostrou.' };
export class VersaoDto {
  @IsInt(VERSAO) @Min(0, VERSAO) versao!: number;
}
const RESPOSTAS: readonly Conferencia[] = ['saiu_sem', 'saiu_certo', 'ninguem_lembra'];
export class ConferirProblemaDto extends VersaoDto {
  @IsIn([...RESPOSTAS], { message: `resposta: ${lista(RESPOSTAS)}.` }) resposta!: Conferencia;
}
const MOTIVOS: readonly Dispensa[] = ['falei', 'nao_foi_erro', 'outro'];
export class NaoMandarDto extends VersaoDto {
  @IsIn([...MOTIVOS], { message: `motivo: ${lista(MOTIVOS)}.` }) motivo!: Dispensa;
}
export class ChegouDto extends VersaoDto {
  @IsBoolean({ message: 'chegou: true ou false.' }) chegou!: boolean;
}

const TEXTO = { message: 'texto: a mensagem, com até 2.000 letras.' };
export class MandarDesculpaDto extends VersaoDto {
  @IsUUID('loose', { message: 'pedido: o toque vem com o id dele.' }) pedido!: string;
  @IsString(TEXTO) @MaxLength(2000, TEXTO) texto!: string;
  @Matches(/^$|^(?:premio|cupom):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, { message: 'brinde: um dos que a tela mostrou, ou vazio.' }) brinde!: string;
  @Matches(/^(?:[0-9a-f]{16})?$/, { message: 'marca: a do brinde que a tela mostrou.' }) marca!: string;
  @IsBoolean({ message: 'paga: true ou false.' }) paga!: boolean;
  @SeVier() @IsString({ message: 'pin: digite o PIN de aprovação.' }) pin?: string;
}
export class LimiteDto extends VersaoDto {
  @IsIn([...OPCOES_DO_LIMITE.caso], { message: `caso: ${lista(OPCOES_DO_LIMITE.caso)}.` }) caso!: number;
  @IsIn([...OPCOES_DO_LIMITE.diasPorCliente], { message: `diasPorCliente: ${lista(OPCOES_DO_LIMITE.diasPorCliente)}.` }) diasPorCliente!: number;
  @IsIn([...OPCOES_DO_LIMITE.dia], { message: `dia: ${lista(OPCOES_DO_LIMITE.dia)}.` }) dia!: number;
  @IsIn([...OPCOES_DO_LIMITE.mes], { message: `mes: ${lista(OPCOES_DO_LIMITE.mes)}.` }) mes!: number;
  @IsString({ message: 'pin: digite o PIN de aprovação.' }) pin!: string;
}
