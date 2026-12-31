import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsString, IsUUID, Matches, Max, MaxLength, Min, registerDecorator, ValidateIf } from 'class-validator';
import { ehDia } from '../../../common/regras-escala';
import * as cozinha from '../../cozinha/dto/cozinha.dto';
import { MARCAS_DO_ITEM, TIPOS_DE_COBRANCA, type MarcaDoItem, type TipoDeCobranca } from '../contas-do-salao';
import { exigirDisponivel } from '../salao.comum';

// AS PORTAS DO SALÃO (fases ST1 e ST2) — V100 e V158: o corpo e a consulta chegam crus e são conferidos pela classe, com o campo de fora
// recusado: 400 com o nome dele, nada lido nem gravado. Que loja a pessoa alcança e o que mudou no meio tempo são do serviço. Quem manda cada
// campo é Checklist & registros › Salão.
//
// | Rota (/regras-do-salao…)            | Quem manda                       | Campo                | Regra                                            |
// |-------------------------------------|----------------------------------|----------------------|--------------------------------------------------|
// | (todas as de gravar)                | a loja que a tela mostra         | lojaId               | uuid                                             |
// | GET  /                              | a aba                            | (nenhum)             |                                                  |
// | GET  /placas/:placa e /arte.pdf     | a gaveta; "Baixar o PDF"         | lojaId               | uuid                                             |
// | POST /respostas                     | "Montar a lista"                 | bebida … ingresso    | as cinco, sim ou não                             |
// |                                     |                                  | lotacao              | 1 a 50.000, ou nulo                              |
// |                                     |                                  | reformaEm            | AAAA-MM-DD, até hoje, ou nulo                    |
// |                                     |                                  | versao               | a que a tela mostrou (0: nunca respondida)       |
// | POST /placas/:placa/foto            | "Guardar", em Mandar a foto      | id                   | uuid criado pela tela: a mesma tentativa         |
// |                                     |                                  | fotoRef              | o endereço que o envio da foto devolveu          |
// | POST /fotos/:id/velha               | "A foto ficou velha"             | motivo               | 3 a 200 letras                                   |
// | POST /fotos/:id/tirar               | "Tirar a foto"                   |                      |                                                  |
// | GET  /noites/:id, /pessoas/:id      | as gavetas                       | lojaId               | uuid                                             |
// | POST /noites                        | "Marcar um show"                 | id, dia              | uuid da tela; de 30 dias atrás a um ano          |
// |                                     |                                  | tocaDe, tocaAte      | HH:MM                                            |
// |                                     |                                  | abre, fecha          | HH:MM                                            |
// |                                     |                                  | couvert              | centavos por pessoa, ou nulo                     |
// | POST /noites/:id                    | "Guardar", em Mudar a noite      | as horas e o couvert, versao                                            |
// | POST /noites/:id/desmarcar          | "Desmarcar", "Não teve show"     | naoTeve, versao      | sim ou não; a que a gaveta mostrou               |
// | POST /noites/:id/na-porta           | "Escolher", em Quem conta        | pessoaId, versao     | uuid, ou nulo                                    |
// | POST /pessoas/:id/curso             | "Guardar", em Guardar um certificado | id, dia          | uuid da tela; AAAA-MM-DD, até hoje               |
// |                                     |                                  | fotoRef?             | o endereço que o envio da foto devolveu          |
// | GET  /curso                         | a aba Treinos                    | (nenhum)             |                                                  |
// | POST /curso/ler                     | "Fotografar o certificado"       | file, lojaId         | uma foto ou um PDF, até 8 MB: só propõe o dia    |
// | POST /pessoas/:id/avisar            | "Mandar", em Avisar              | id, texto            | uuid da tela; 5 a 600 letras                     |
// |                                     |                                  | cursoId              | o que a tela mostrava, ou nulo                   |
// | POST /recados                       | "Mandar a lista", "Mandar as cobranças" | id, tipo, paraId | uuid da tela; lista ou cobrancas; quem recebe |
// |                                     |                                  | noiteId              | a noite, na lista; nulo nas cobranças            |
// | POST /recados/:id/enviar            | "Mandar"                         | escrito              | "enviar" e o número                              |
// | POST /sons                          | "O vizinho reclamou"             | id, hora?            | uuid da tela; HH:MM deste turno (sem ela, agora) |
// | POST /sons/:id/baixou, /desfazer    | "Baixei o som", "Desfazer"       |                      |                                                  |
// | POST /cobrancas/perguntar           | "Mandar", em Perguntar           | id, tipo, chave      | uuid da tela; o caso que a lista mostrou         |
// |                                     |                                  | paraId, texto        | quem recebe; 5 a 600 letras                      |
// | POST /cursos/:id/desfazer           | "Desfazer"                       |                      |                                                  |
// | GET  /cobrancas                     | a aba das cobranças              | (nenhum)             |                                                  |
// | POST /cobrancas                     | "Já resolvi", "Não era erro"     | id, tipo, chave      | uuid da tela; o caso que a lista mostrou         |
// |                                     |                                  | ate                  | o instante que a lista mostrou, ou nulo          |
// |                                     |                                  | situacao             | resolvida ou naoera                              |
// |                                     |                                  | motivo               | 3 a 300 letras; obrigatório em "Não era erro"    |
// | POST /cobrancas/:id/desfazer        | "Desfazer"                       |                      |                                                  |
// | POST /itens                         | "Guardar", em Dizer o que é      | itens                | 1 a 60 { id, tipo }: só os que mudaram           |
// |                                     |                                  |                      | tipo: couvert, minima, multa, nada, ou nulo      |
// |                                     |                                  | versao               | a que a tela mostrou                             |
// | GET  /ajustes                       | os ajustes                       | lojaId?              | uuid                                             |
// | POST /ajustes (só o presidente)     | "Salvar", nos ajustes            | versao               | a que a tela mostrou                             |
// |                                     |                                  | fotoMeses?           | 3 ou 6                                           |
// |                                     |                                  | avisarPreco?, avisarNaComanda? | sim ou não                             |
// |                                     |                                  | listaDaNoite?        | vespera ou dois_dias                             |
// |                                     |                                  | baixarSom?           | 21:00, 22:00 ou 23:00                            |
// |                                     |                                  | recolherVaranda?     | 00:30 ou 00:45                                   |
// |                                     |                                  | avisarCobrancas?     | dia, semana ou tela                              |
// |                                     |                                  | cursoDias?           | 60, 30 ou 15                                     |
// |                                     |                                  | conferirEscala?      | sim ou não                                       |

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

// Os da casa: a porta dos treinos (fase ST3) confere com os mesmos.
export const SeVier = (): PropertyDecorator => ValidateIf((_o, v) => v !== undefined);
export const SeNaoForNulo = (): PropertyDecorator => ValidateIf((_o, v) => v !== null);
export const Dia = (): PropertyDecorator => (alvo, campo) =>
  registerDecorator({
    name: 'dia', target: alvo.constructor, propertyName: String(campo), options: { message: `${String(campo)}: um dia que existe, no formato AAAA-MM-DD.` },
    validator: { validate: (v: unknown) => typeof v === 'string' && ehDia(v) },
  });
export const Hora = (): PropertyDecorator => Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: '$property: use HH:MM.' });
export const DaTela = (): PropertyDecorator => IsUUID('loose', { message: 'id: um código novo a cada tentativa.' });
export const SimOuNao = (): PropertyDecorator => IsBoolean({ message: '$property: sim ou não.' });
export const Versao = (): PropertyDecorator => (alvo, campo) => {
  IsInt({ message: 'versao: a que a tela mostrou.' })(alvo, campo);
  Min(0, { message: 'versao: a que a tela mostrou.' })(alvo, campo);
};
export const Texto = (menor: number, maior: number): PropertyDecorator => (alvo, campo) =>
  registerDecorator({
    name: 'texto', target: alvo.constructor, propertyName: String(campo), options: { message: `${String(campo)}: de ${menor} a ${maior} letras.` },
    validator: { validate: (v: unknown) => typeof v === 'string' && v.trim().length >= menor && v.length <= maior },
  });

export class DaLojaDto {
  @IsUUID('loose', { message: 'lojaId: a loja vem pelo id dela.' }) lojaId!: string;
}
export class LerDaLojaDto {
  @SeVier() @IsUUID('loose', { message: 'lojaId: a loja vem pelo id dela.' }) lojaId?: string;
}

export class RespostasDaLojaDto extends DaLojaDto {
  @SimOuNao() bebida!: boolean;
  @SimOuNao() musica!: boolean;
  @SimOuNao() varanda!: boolean;
  @SimOuNao() quilo!: boolean;
  @SimOuNao() ingresso!: boolean;
  @SeNaoForNulo() @IsInt({ message: 'lotacao: um número inteiro.' }) @Min(1, { message: 'lotacao: 1 ou mais.' }) @Max(50_000, { message: 'lotacao: até 50.000.' }) lotacao!: number | null;
  @SeNaoForNulo() @Dia() reformaEm!: string | null;
  @Versao() versao!: number;
}

export class FotoDaPlacaDto extends DaLojaDto {
  @DaTela() id!: string;
  @IsString({ message: 'fotoRef: a foto vem pelo endereço dela.' }) @MaxLength(500, { message: 'fotoRef: endereço comprido demais.' }) fotoRef!: string;
}
export class FotoVelhaDto extends DaLojaDto {
  @Texto(3, 200) motivo!: string;
}

class HorasDaNoiteDto extends DaLojaDto {
  @Hora() tocaDe!: string;
  @Hora() tocaAte!: string;
  @Hora() abre!: string;
  @Hora() fecha!: string;
  @SeNaoForNulo() @IsInt({ message: 'couvert: em centavos.' }) @Min(1, { message: 'couvert: um centavo ou mais.' }) @Max(1_000_000, { message: 'couvert: até R$ 10.000.' }) couvert!: number | null;
}
export class NoiteNovaDto extends HorasDaNoiteDto {
  @DaTela() id!: string;
  @Dia() dia!: string;
}
export class NoiteMudadaDto extends HorasDaNoiteDto {
  @Versao() versao!: number;
}
export class DesmarcarDto extends DaLojaDto {
  @SimOuNao() naoTeve!: boolean;
  @Versao() versao!: number;
}
export class NaPortaDto extends DaLojaDto {
  @SeNaoForNulo() @IsUUID('loose', { message: 'pessoaId: a pessoa vem pelo id dela.' }) pessoaId!: string | null;
  @Versao() versao!: number;
}
export class CursoDto extends DaLojaDto {
  @DaTela() id!: string;
  @Dia() dia!: string;
  @SeVier() @IsString({ message: 'fotoRef: a foto vem pelo endereço dela.' }) @MaxLength(500, { message: 'fotoRef: endereço comprido demais.' }) fotoRef?: string;
}

const O_RECADO: [number, number] = [5, 600];
export class AvisarDoCursoDto extends DaLojaDto {
  @DaTela() id!: string;
  @SeNaoForNulo() @IsUUID('loose', { message: 'cursoId: o que a tela mostrava, ou nulo.' }) cursoId!: string | null;
  @Texto(...O_RECADO) texto!: string;
}
export class RecadoNovoDto extends DaLojaDto {
  @DaTela() id!: string;
  @IsIn(['lista', 'cobrancas'], { message: 'tipo: lista ou cobrancas.' }) tipo!: 'lista' | 'cobrancas';
  @SeNaoForNulo() @IsUUID('loose', { message: 'noiteId: a noite vem pelo id dela.' }) noiteId!: string | null;
  @IsUUID('loose', { message: 'paraId: a pessoa vem pelo id dela.' }) paraId!: string;
}
export class EnviarRecadoDto extends DaLojaDto {
  @Texto(1, 60) escrito!: string;
}
export class SomDto extends DaLojaDto {
  @DaTela() id!: string;
  @SeVier() @Hora() hora?: string;
}

export class DecisaoDto extends DaLojaDto {
  @DaTela() id!: string;
  @IsIn([...TIPOS_DE_COBRANCA], { message: 'tipo: o que a lista mostrou.' }) tipo!: TipoDeCobranca;
  @IsString({ message: 'chave: a que a lista mostrou.' }) @Matches(/^[\w:.-]{1,200}$/, { message: 'chave: a que a lista mostrou.' }) chave!: string;
  @SeNaoForNulo() @IsISO8601({ strict: true }, { message: 'ate: o instante que a lista mostrou.' }) ate!: string | null;
  @IsIn(['resolvida', 'naoera'], { message: 'situacao: "resolvida" ou "naoera".' }) situacao!: 'resolvida' | 'naoera';
  @SeVier() @Texto(3, 300) motivo?: string;
}

export class PerguntarDto extends DaLojaDto {
  @DaTela() id!: string;
  @IsIn([...TIPOS_DE_COBRANCA], { message: 'tipo: o que a lista mostrou.' }) tipo!: TipoDeCobranca;
  @IsString({ message: 'chave: a que a lista mostrou.' }) @Matches(/^[\w:.-]{1,200}$/, { message: 'chave: a que a lista mostrou.' }) chave!: string;
  @IsUUID('loose', { message: 'paraId: a pessoa vem pelo id dela.' }) paraId!: string;
  @Texto(...O_RECADO) texto!: string;
}

/** Uma linha de "Dizer o que é", conferida à parte: o campo de fora volta com o nome. */
export class ItemMarcadoDto {
  @IsUUID('loose', { message: 'id: o item vem pelo id dele.' }) id!: string;
  @SeNaoForNulo() @IsIn([...MARCAS_DO_ITEM], { message: 'tipo: couvert, minima, multa, nada, ou nulo.' }) tipo!: MarcaDoItem | null;
}
export class ItensDto extends DaLojaDto {
  @Versao() versao!: number;
  @IsArray({ message: 'itens: a lista dos itens.' }) @ArrayMinSize(1, { message: 'itens: diga ao menos um.' }) @ArrayMaxSize(60, { message: 'itens: até 60 por vez.' }) itens!: unknown[];
}
export const cadaItem = (d: ItensDto): ItemMarcadoDto[] => d.itens.map((x) => lerPelaPorta(ItemMarcadoDto, x));

export class AjustesDoSalaoDto extends DaLojaDto {
  @Versao() versao!: number;
  @SeVier() @IsIn([3, 6], { message: 'fotoMeses: 3 ou 6.' }) fotoMeses?: 3 | 6;
  @SeVier() @SimOuNao() avisarPreco?: boolean;
  @SeVier() @SimOuNao() avisarNaComanda?: boolean;
  @SeVier() @IsIn(['vespera', 'dois_dias'], { message: 'listaDaNoite: vespera ou dois_dias.' }) listaDaNoite?: 'vespera' | 'dois_dias';
  @SeVier() @IsIn(['21:00', '22:00', '23:00'], { message: 'baixarSom: 21:00, 22:00 ou 23:00.' }) baixarSom?: string;
  @SeVier() @IsIn(['00:30', '00:45'], { message: 'recolherVaranda: 00:30 ou 00:45.' }) recolherVaranda?: string;
  @SeVier() @IsIn(['dia', 'semana', 'tela'], { message: 'avisarCobrancas: dia, semana ou tela.' }) avisarCobrancas?: 'dia' | 'semana' | 'tela';
  @SeVier() @IsIn([60, 30, 15], { message: 'cursoDias: 60, 30 ou 15.' }) cursoDias?: 60 | 30 | 15;
  @SeVier() @SimOuNao() conferirEscala?: boolean;
}
