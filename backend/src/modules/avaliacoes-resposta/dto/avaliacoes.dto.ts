import { IsIn, IsInt, IsString, IsUUID, Matches, MaxLength, Min, ValidateIf } from 'class-validator';
import * as cozinha from '../../cozinha/dto/cozinha.dto';
import { exigirDisponivel } from '../avaliacoes.comum';
import type { DispensadaPor } from '../avaliacoes.leitura';
import { LUGARES, SITUACOES, type Lugar, type Situacao } from '../avaliacoes.regras';
import type { FiltroDaNota } from '../avaliacoes.service';
import { FORMATO_DO_PERFIL } from '../google/google-perfil';
import { DECISOES_DO_MOTIVO, MOTIVOS_COM_IDEIA, type DecisaoDoMotivo, type MotivoComIdeia } from '../motivos/motivos.regras';

// AS PORTAS DAS AVALIAÇÕES COM RESPOSTA — V100 e V158: a consulta e o corpo chegam crus e são conferidos pela classe, com o campo de fora
// recusado: 400 com o nome dele, nada lido nem gravado, nem PIN gasto. Desligada, a resposta é sempre a mesma (409
// `AVALIACOES_INDISPONIVEL`), sem dizer se o pedido estava certo. Que loja a pessoa alcança e o que mudou no meio tempo são do serviço.
//
// Quem manda é sempre Delivery › Avaliações; a volta do Google é a página `/integracoes/google/volta`.
//
// | Rota (/avaliacoes…)          | Campo      | Regra                                                              |
// |------------------------------|------------|--------------------------------------------------------------------|
// | GET  (a lista)               | sit?       | responder, conferindo, equipe, respondida, nao                     |
// |                              | lugar?     | regem, ifood, google                                               |
// |                              | nota?      | baixa (1 ou 2), media (3 ou 4), alta (5)                           |
// |                              | busca?     | até 60 letras                                                      |
// |                              | limite?    | 1 a 500, em texto                                                  |
// | GET  /aprovacao              | (nenhum)   | que PIN a pessoa digita, com a frase secreta dela                  |
// | GET  /:id                    | (nenhum)   |                                                                    |
// | POST /:id/conferir           | texto      | até 5.000 letras: o que passa disso nem é resposta                 |
// | POST /:id/escrever           | (nenhum)   |                                                                    |
// | POST /:id/publicar           | pedido     | uuid do toque: repetido, devolve o que já fez                      |
// |                              | versao     | a da gaveta: mudou no meio tempo, 409                              |
// |                              | texto      | o que vai ao ar                                                    |
// |                              | pin        | o de aprovação                                                     |
// | POST /:id/nao-responder      | versao     | como acima                                                         |
// |                              | motivo     | falei, xingamento, deixar                                          |
// | POST /ler                    | lugar      | ifood, google                                                      |
// | POST /motivos/decidir        | lojaId     | uuid, ou nulo: o motivo das notas sem loja                         |
// |                              | motivo     | murcha, faltou, atraso, frio                                       |
// |                              | decisao    | avisada, agora_nao                                                 |
// | POST /google/ligar           | lojaId     | uuid                                                               |
// | POST /google/concluir        | code?, state?, error?, iss? | o que o Google pôs no endereço da volta           |
// | GET  /google/perfis          | lojaId     | uuid                                                               |
// | POST /google/escolher        | lojaId, perfil | uuid; `accounts/…/locations/…`                                 |
// | POST /google/desligar        | lojaId     | uuid                                                               |

export function lerPelaPorta<T extends object>(Classe: new () => T, corpo: unknown): T {
  exigirDisponivel();
  return cozinha.lerPelaPorta(Classe, corpo);
}
export function semCampos(corpo: unknown): void {
  exigirDisponivel();
  cozinha.semCampos(corpo);
}
export function idDaRota(id: string): string {
  exigirDisponivel();
  return cozinha.idDaRota(id);
}

const SeVier = () => ValidateIf((_o, v) => v !== undefined);
const NOTAS: readonly FiltroDaNota[] = ['baixa', 'media', 'alta'];
const TEXTO = { message: 'texto: a resposta, com até 5.000 letras.' };

export class FiltrosDto {
  @SeVier() @IsIn([...SITUACOES], { message: `sit: ${SITUACOES.join(', ')}.` }) sit?: Situacao;
  @SeVier() @IsIn([...LUGARES], { message: `lugar: ${LUGARES.join(', ')}.` }) lugar?: Lugar;
  @SeVier() @IsIn([...NOTAS], { message: `nota: ${NOTAS.join(', ')}.` }) nota?: FiltroDaNota;
  @SeVier() @IsString({ message: 'busca: até 60 letras.' }) @MaxLength(60, { message: 'busca: até 60 letras.' }) busca?: string;
  @SeVier() @Matches(/^([1-9]\d?|[1-4]\d\d|500)$/, { message: 'limite: de 1 a 500.' }) limite?: string;
}

export class ConferirDto {
  @IsString(TEXTO) @MaxLength(5000, TEXTO) texto!: string;
}

class ComVersao {
  @IsInt({ message: 'versao: a que a tela mostrou.' }) @Min(1, { message: 'versao: a que a tela mostrou.' }) versao!: number;
}
export class PublicarDto extends ComVersao {
  @IsUUID('loose', { message: 'pedido: o toque vem com o id dele.' }) pedido!: string;
  @IsString(TEXTO) @MaxLength(5000, TEXTO) texto!: string;
  @IsString({ message: 'pin: digite o PIN de aprovação.' }) pin!: string;
}
const MOTIVOS: readonly DispensadaPor[] = ['falei', 'xingamento', 'deixar'];
export class NaoResponderDto extends ComVersao {
  @IsIn([...MOTIVOS], { message: `motivo: ${MOTIVOS.join(', ')}.` }) motivo!: DispensadaPor;
}

export class LerDto {
  @IsIn(['ifood', 'google'], { message: 'lugar: ifood, google.' }) lugar!: 'ifood' | 'google';
}

export class DecidirMotivoDto {
  @ValidateIf((_o, v) => v !== null) @IsUUID('loose', { message: 'lojaId: a loja do motivo, ou nulo.' }) lojaId!: string | null;
  @IsIn([...MOTIVOS_COM_IDEIA], { message: `motivo: ${MOTIVOS_COM_IDEIA.join(', ')}.` }) motivo!: MotivoComIdeia;
  @IsIn([...DECISOES_DO_MOTIVO], { message: `decisao: ${DECISOES_DO_MOTIVO.join(', ')}.` }) decisao!: DecisaoDoMotivo;
}

export class LojaDto {
  @IsUUID('loose', { message: 'lojaId: a loja vem pelo id dela.' }) lojaId!: string;
}
export class EscolherPerfilDto extends LojaDto {
  @Matches(FORMATO_DO_PERFIL, { message: 'perfil: um dos que o Google mostrou.' }) perfil!: string;
}
const DA_VOLTA = { message: 'a volta do Google veio incompleta.' };
export class VoltaDoGoogleDto {
  @SeVier() @IsString(DA_VOLTA) @MaxLength(400, DA_VOLTA) code?: string;
  @SeVier() @IsString(DA_VOLTA) @MaxLength(400, DA_VOLTA) state?: string;
  @SeVier() @IsString(DA_VOLTA) @MaxLength(400, DA_VOLTA) error?: string;
  @SeVier() @IsString(DA_VOLTA) @MaxLength(400, DA_VOLTA) iss?: string;
}
