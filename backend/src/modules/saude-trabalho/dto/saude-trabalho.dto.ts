import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, registerDecorator, ValidateIf,
} from 'class-validator';
import { ehDia } from '../../../common/regras-escala';
import { lerPelaPorta } from '../../convocacao/dto/oferta.dto';
import { SITUACOES, type Situacao } from '../contas-da-saude';
import {
  ANOS_GUARDADOS, AVISOS, GRUPOS, MAQUINAS, MESES_DO_EXAME, MOTIVOS_DA_TROCA, TIPOS_DE_EXAME, TREINOS, type AjustesDaSaude, type Grupo, type MotivoDaTroca, type OrigemDoPrazo,
  type TipoDeExame, type Treino,
} from '../regras-da-saude';
import { recusa, UUID } from '../saude-trabalho.comum';
import { falaDeSaude } from '../so-datas';

// AS PORTAS DA SAÚDE E SEGURANÇA (fase SS1) — V100 e V158: o corpo e a consulta chegam crus e são conferidos pela classe, que recusa o campo
// de fora com o nome dele (`lerPelaPorta`, `convocacao/dto/oferta.dto.ts`), sem ler nem gravar nada. Quem manda cada campo é a tela Pessoas ›
// Saúde e segurança e a de Configurações, pelo protótipo `mockups/regem-saude-e-seguranca.html`.
//
// NENHUM CAMPO DAQUI É LUGAR DE ESCREVER SOBRE A PESSOA. O que se digita são três coisas: quem ensinou, o nome de um equipamento que o grupo
// pede e o contato da clínica. As duas primeiras passam por `falaDeSaude`.
//
// | Rota (sob /saude-trabalho)          | Quem manda                      | Campo           | Regra                                         |
// |-------------------------------------|---------------------------------|-----------------|-----------------------------------------------|
// | GET  / (consulta)                   | os filtros da lista             | situacao?       | antes, vence, falta ou ok                     |
// |                                     |                                 | loja?           | uuid                                          |
// |                                     |                                 | busca?          | até 80 letras                                 |
// | POST /datas                         | "Salvar", em Preencher as datas | pessoas         | 1 a 500 { id, dia }, só as preenchidas        |
// |                                     |                                 | pedido          | uuid novo a cada toque                        |
// | POST /pessoas/:id/exame             | "Guardar", em Anotar o exame    | dia             | AAAA-MM-DD, até hoje                          |
// |                                     |                                 | tipo            | entrada, rotina, volta, mudanca ou saida      |
// |                                     |                                 | pode            | o papel diz que pode trabalhar na função      |
// | POST /pessoas/:id/mudanca           | "Guardar", em Vai mudar         | dia             | AAAA-MM-DD, de hoje em diante                 |
// |                                     |                                 | funcao          | uuid da função nova                           |
// | POST /pessoas/:id/treino            | "Guardar", em Registrar         | treino          | extintor, moedor, serra_fita ou amaciador     |
// |                                     |                                 | dia             | AAAA-MM-DD, até hoje                          |
// |                                     |                                 | ensinou         | o nome de quem ensinou, 2 a 60 letras         |
// | POST /pessoas/:id/entrega           | "Entregar"                      | peca            | uma das que a gaveta ofereceu                 |
// |                                     |                                 | dia             | AAAA-MM-DD, até hoje                          |
// |                                     |                                 | ca?             | 1 a 6 algarismos                              |
// |                                     |                                 | quantidade      | 1 a 50                                        |
// |                                     |                                 | trocaMotivo?    | um dos de MOTIVOS_DA_TROCA                    |
// | (as quatro de cima)                 |                                 | versao          | a que a gaveta mostrou                        |
// |                                     |                                 | pedido          | uuid novo a cada toque                        |
// | POST /pessoas/:id/trocar            | "Precisa trocar" e              | entrega         | uuid da entrega que a gaveta mostrou          |
// |                                     | "Não precisa mais"              | motivo          | um dos de MOTIVOS_DA_TROCA, ou nulo           |
// |                                     |                                 | versao          | a que a gaveta mostrou                        |
// | POST /pessoas/:id/extintor          | "Mandar"                        | pedido          | uuid novo a cada toque                        |
// | POST /pessoas/:id/pedir             | "Mandar para o celular"         | (nada)          |                                               |
// | POST /pessoas/:id/desfazer          | "Desfazer"                      | que             | exame, mudanca, treino ou entrega             |
// |                                     |                                 | anotacao        | uuid da linha                                 |
// | POST /pessoas/:id/papel/:que/:linha | "Mandar a foto do papel"        | arquivo         | a foto ou o PDF, até 10 MB (multipart)        |
// | GET  /marcar (consulta)             | "Marcar o exame"                | pessoas         | 1 a 30 uuids, separados por vírgula           |
// |                                     |                                 | dia?            | AAAA-MM-DD                                    |
// | POST /marcar                        | "Mandar"                        | pessoas, dia    | como na consulta; as pessoas numa lista       |
// |                                     |                                 | confirmacao     | "enviar" e o número                           |
// |                                     |                                 | versao, pedido  | a da mensagem que a tela mostrou              |
// | POST /funcoes                       | "Dizer o grupo"                 | funcoes         | 1 a 200 { id, grupo }                         |
// | POST /grupos/:grupo                 | "Mudar o que o grupo pede"      | meses           | 1 a 24                                        |
// |                                     |                                 | origem          | programa ou seguro                            |
// |                                     |                                 | maquinas        | das três da norma, sem repetir                |
// |                                     |                                 | equipamento     | até 20 nomes de 2 a 40 letras                 |
// |                                     |                                 | versao          | a que a tela mostrou                          |
// | POST /clinicas/:loja                | "Salvar", na clínica            | nome            | 2 a 80 letras                                 |
// |                                     |                                 | telefone, email | um dos dois, o outro nulo                     |
// |                                     |                                 | versao          | a que a tela mostrou                          |
// | POST /ajustes                       | "Salvar", nos ajustes           | versao          | a que a tela mostrou                          |
// |                                     |                                 | lembrar?        | sim ou não                                    |
// |                                     |                                 | avisar?         | 45_15_3, 30_7 ou 15                           |
// |                                     |                                 | exames?         | programa ou anual                             |
// |                                     |                                 | maquinas?       | anual, dois_anos ou quando_mudar              |
// |                                     |                                 | confirma?       | celular ou papel                              |
// |                                     |                                 | guardarAnos?    | 2, 5 ou 20                                    |
// |                                     |                                 | maquinaSoTreinado?, lembrarPausa?, gerenteVeAcidentes?, segurarPressa? | sim ou não |
// |                                     |                                 | canalDenuncia?  | de 4 a 200 letras, ou nulo                    |
// | POST /minha-saude/:que/:id/confirmar e a da página da pessoa | "Recebi", "Li e entendi" | (nada) |                               |

export const lista = (l: readonly unknown[]) => l as unknown as string[];
const VERSAO = /^[0-9a-f]{24}$/;

export const regra = (name: string, message: (campo: string) => string, validate: (v: unknown) => boolean): PropertyDecorator => (alvo, campo) =>
  registerDecorator({ name, target: alvo.constructor, propertyName: String(campo), options: { message: message(String(campo)) }, validator: { validate } });

/** Um dia que existe no calendário (o `Date.parse` aceita 30/02). */
export const Dia = (): PropertyDecorator => regra('dia', (c) => `${c}: um dia que existe, no formato AAAA-MM-DD.`, (v) => typeof v === 'string' && ehDia(v));

/** Letra, espaço e o que um nome de gente ou de peça leva. Nunca uma quebra de linha ou um endereço. */
const DE_NOME = /^[\p{L}\p{M}][\p{L}\p{M} .'’-]*$/u;
const DE_PECA = /^[\p{L}\p{M}\d][\p{L}\p{M}\d .,'’/()°-]*$/u;
/** Um texto curto que dá nome a alguém ou a uma coisa, e que não fala da saúde de ninguém. */
const daNome = (v: unknown, de: RegExp, menor: number, maior: number): boolean =>
  typeof v === 'string' && v === v.trim() && v.length >= menor && v.length <= maior && de.test(v) && falaDeSaude(v) === null;

export const Versao = (): PropertyDecorator => Matches(VERSAO, { message: 'versao: a que a tela mostrou.' });
export const Pedido = (): PropertyDecorator => IsUUID('loose', { message: 'pedido: um código novo a cada toque.' });

/**
 * As linhas de uma lista do corpo, cada uma conferida pela classe dela: o campo de fora volta com o nome, também dentro da lista
 * (`lerPelaPorta` só escreve o motivo do que está no alto do corpo). O mesmo id duas vezes é recusado.
 */
export function cadaUma<T extends { id: string }>(Classe: new () => T, campo: string, dela: readonly unknown[]): T[] {
  const lidas = dela.map((x) => lerPelaPorta(Classe, x));
  for (const x of lidas) x.id = x.id.toLowerCase();
  if (new Set(lidas.map((x) => x.id)).size !== lidas.length) throw recusa(`${campo}: cada linha uma vez só.`, 'CORPO_INVALIDO');
  return lidas;
}

// ─── A lista ─────────────────────────────────────────────────────────────────

export class FiltroDaEquipeDto {
  @IsOptional()
  @IsIn(lista(SITUACOES), { message: `situacao: uma destas: ${SITUACOES.join(', ')}.` })
  situacao?: Situacao;

  @IsOptional()
  @IsUUID('loose', { message: 'loja: a loja vem pelo id dela.' })
  loja?: string;

  @IsOptional()
  @IsString({ message: 'busca: o texto da busca.' })
  @MaxLength(80, { message: 'busca: até 80 letras.' })
  busca?: string;
}

// ─── O que se anota de uma pessoa ────────────────────────────────────────────

export class DoToque {
  @Versao()
  versao!: string;

  @Pedido()
  pedido!: string;
}

export class ExameDto extends DoToque {
  @Dia()
  dia!: string;

  @IsIn(lista(TIPOS_DE_EXAME), { message: `tipo: um destes: ${TIPOS_DE_EXAME.join(', ')}.` })
  tipo!: TipoDeExame;

  @IsBoolean({ message: 'pode: o papel diz que pode trabalhar na função, sim ou não.' })
  pode!: boolean;
}

export class MudancaDto extends DoToque {
  @Dia()
  dia!: string;

  @IsUUID('loose', { message: 'funcao: a função nova vem pelo id dela.' })
  funcao!: string;
}

export class TreinoDto extends DoToque {
  @IsIn(lista(TREINOS), { message: `treino: um destes: ${TREINOS.join(', ')}.` })
  treino!: Treino;

  @Dia()
  dia!: string;

  @regra('nome', () => 'ensinou: o nome de quem ensinou, só com letras, de 2 a 60. Não escreva nada sobre a saúde de alguém.', (v) => daNome(v, DE_NOME, 2, 60))
  ensinou!: string;
}

const MOTIVOS = Object.keys(MOTIVOS_DA_TROCA) as MotivoDaTroca[];
export class EntregaDto extends DoToque {
  @IsString({ message: 'peca: uma das que a gaveta ofereceu.' })
  @MaxLength(60, { message: 'peca: uma das que a gaveta ofereceu.' })
  peca!: string;

  @Dia()
  dia!: string;

  @IsOptional()
  @Matches(/^\d{1,6}$/, { message: 'ca: só os algarismos da etiqueta, até 6.' })
  ca?: string | null;

  @IsInt({ message: 'quantidade: um número de 1 a 50.' })
  @Min(1, { message: 'quantidade: um número de 1 a 50.' })
  @Max(50, { message: 'quantidade: um número de 1 a 50.' })
  quantidade!: number;

  @IsOptional()
  @IsIn(lista(MOTIVOS), { message: `trocaMotivo: um destes: ${MOTIVOS.join(', ')}.` })
  trocaMotivo?: MotivoDaTroca | null;
}

export class TrocarDto {
  @IsUUID('loose', { message: 'entrega: a que a gaveta mostrou.' })
  entrega!: string;

  @ValidateIf((_o, v) => v !== null)
  @IsIn(lista(MOTIVOS), { message: `motivo: um destes: ${MOTIVOS.join(', ')}, ou nulo.` })
  motivo!: MotivoDaTroca | null;

  @Versao()
  versao!: string;
}

export class SoOToqueDto {
  @Pedido()
  pedido!: string;
}

export const O_QUE_SE_DESFAZ = ['exame', 'mudanca', 'treino', 'entrega'] as const;
export class DesfazerDto {
  @IsIn(lista(O_QUE_SE_DESFAZ), { message: `que: um destes: ${O_QUE_SE_DESFAZ.join(', ')}.` })
  que!: (typeof O_QUE_SE_DESFAZ)[number];

  @IsUUID('loose', { message: 'anotacao: a que a gaveta mostrou.' })
  anotacao!: string;
}

// ─── Preencher as datas ──────────────────────────────────────────────────────

export class DataDeUmaPessoaDto {
  @IsUUID('loose', { message: 'id: a pessoa vem pelo id dela.' })
  id!: string;

  @Dia()
  dia!: string;
}
export const PESSOAS_POR_VEZ = 500;
export class DatasDto {
  @IsArray({ message: 'pessoas: as datas preenchidas.' })
  @ArrayMinSize(1, { message: 'pessoas: preencha ao menos uma data.' })
  @ArrayMaxSize(PESSOAS_POR_VEZ, { message: `pessoas: até ${PESSOAS_POR_VEZ} por vez.` })
  pessoas!: unknown[];

  @Pedido()
  pedido!: string;
}

// ─── A mensagem à clínica ────────────────────────────────────────────────────

/** Quantas pessoas cabem numa mensagem. */
export const PESSOAS_NA_MENSAGEM = 30;
export class MarcarDto {
  /** Na consulta os ids vêm separados por vírgula. */
  @regra('pessoas', () => `pessoas: de 1 a ${PESSOAS_NA_MENSAGEM}, pelo id, sem repetir.`, (v) => {
    const ids = typeof v === 'string' ? v.toLowerCase().split(',') : [];
    return ids.length > 0 && ids.length <= PESSOAS_NA_MENSAGEM && ids.every((x) => UUID.test(x)) && new Set(ids).size === ids.length;
  })
  pessoas!: string;

  @IsOptional()
  @Dia()
  dia?: string;
}

export class MandarDto extends DoToque {
  @IsArray({ message: 'pessoas: uma lista.' })
  @ArrayMinSize(1, { message: 'pessoas: ao menos uma.' })
  @ArrayMaxSize(PESSOAS_NA_MENSAGEM, { message: `pessoas: até ${PESSOAS_NA_MENSAGEM} por mensagem.` })
  @ArrayUnique((x: unknown) => String(x).toLowerCase(), { message: 'pessoas: cada uma uma vez só.' })
  @IsUUID('loose', { each: true, message: 'pessoas: pelo id.' })
  pessoas!: string[];

  @Dia()
  dia!: string;

  @IsString({ message: 'confirmacao: escreva "enviar" e o número.' })
  @MaxLength(40, { message: 'confirmacao: escreva "enviar" e o número.' })
  confirmacao!: string;
}

// ─── O que cada função pede ──────────────────────────────────────────────────

export class GrupoDeUmaFuncaoDto {
  @IsUUID('loose', { message: 'id: a função vem pelo id dela.' })
  id!: string;

  @IsIn(lista(GRUPOS), { message: `grupo: um destes: ${GRUPOS.join(', ')}.` })
  grupo!: Grupo;
}
export class FuncoesDto {
  @IsArray({ message: 'funcoes: as que você escolheu.' })
  @ArrayMinSize(1, { message: 'funcoes: escolha ao menos uma.' })
  @ArrayMaxSize(200, { message: 'funcoes: até 200 por vez.' })
  funcoes!: unknown[];
}

const { menor, maior } = MESES_DO_EXAME;
const ORIGENS: OrigemDoPrazo[] = ['programa', 'seguro'];
export class GrupoDto {
  @IsInt({ message: `meses: um número de ${menor} a ${maior}.` })
  @Min(menor, { message: `meses: um número de ${menor} a ${maior}.` })
  @Max(maior, { message: `meses: até ${maior}. A norma não deixa passar de 2 anos.` })
  meses!: number;

  @IsIn(lista(ORIGENS), { message: `origem: ${ORIGENS.join(' ou ')}.` })
  origem!: OrigemDoPrazo;

  @IsArray({ message: 'maquinas: uma lista, que pode ir vazia.' })
  @ArrayUnique({ message: 'maquinas: cada uma uma vez só.' })
  @IsIn(lista(MAQUINAS), { each: true, message: `maquinas: das três da norma: ${MAQUINAS.join(', ')}.` })
  maquinas!: Array<(typeof MAQUINAS)[number]>;

  @regra('nomes', () => 'equipamento: até 20 nomes, de 2 a 40 letras, sem nada sobre a saúde de alguém.', (v) =>
    Array.isArray(v) && v.length <= 20 && v.every((x) => daNome(x, DE_PECA, 2, 40)))
  equipamento!: string[];

  @Versao()
  versao!: string;
}

// ─── Os ajustes e a clínica ──────────────────────────────────────────────────

export class ClinicaDto {
  @regra('clinica', () => 'nome: o nome da clínica, de 2 a 80 letras.', (v) =>
    typeof v === 'string' && v === v.trim() && v.length >= 2 && v.length <= 80 && !/[\u0000-\u001f\u007f<>]/.test(v))
  nome!: string;

  @ValidateIf((_o, v) => v !== null)
  @IsString({ message: 'telefone: o WhatsApp da clínica, ou nulo.' })
  @MaxLength(30, { message: 'telefone: o WhatsApp da clínica, com o DDD.' })
  telefone!: string | null;

  @ValidateIf((_o, v) => v !== null)
  @IsString({ message: 'email: o e-mail da clínica, ou nulo.' })
  @MaxLength(120, { message: 'email: o e-mail da clínica.' })
  email!: string | null;

  @Versao()
  versao!: string;
}

/** O que não veio fica como está; nulo não é um valor (V16). */
const SeVeioUmDe = (valores: readonly unknown[]): PropertyDecorator => (alvo, campo) => {
  ValidateIf((_o, v) => v !== undefined)(alvo, campo);
  IsIn(lista(valores), { message: `${String(campo)}: um destes: ${valores.join(', ')}.` })(alvo, campo);
};
const SimOuNao = (): PropertyDecorator => (alvo, campo) => {
  ValidateIf((_o, v) => v !== undefined)(alvo, campo);
  IsBoolean({ message: `${String(campo)}: sim ou não.` })(alvo, campo);
};
export class AjustesDto implements Partial<AjustesDaSaude> {
  @Versao()
  versao!: string;

  @SimOuNao()
  lembrar?: boolean;

  @SeVeioUmDe(Object.keys(AVISOS))
  avisar?: AjustesDaSaude['avisar'];

  @SeVeioUmDe(['programa', 'anual'])
  exames?: AjustesDaSaude['exames'];

  @SeVeioUmDe(['anual', 'dois_anos', 'quando_mudar'])
  maquinas?: AjustesDaSaude['maquinas'];

  @SeVeioUmDe(['celular', 'papel'])
  confirma?: AjustesDaSaude['confirma'];

  @SeVeioUmDe(ANOS_GUARDADOS)
  guardarAnos?: AjustesDaSaude['guardarAnos'];

  @SimOuNao()
  maquinaSoTreinado?: boolean;

  @SimOuNao()
  lembrarPausa?: boolean;

  @SimOuNao()
  gerenteVeAcidentes?: boolean;

  @SimOuNao()
  segurarPressa?: boolean;

  @ValidateIf((_o, v) => v !== undefined && v !== null)
  @regra('canal', () => 'canalDenuncia: o site, o telefone ou o e-mail do canal, de 4 a 200 letras, ou nulo.', (v) =>
    typeof v === 'string' && v === v.trim() && v.length >= 4 && v.length <= 200 && !/[\u0000-\u001f\u007f<>]/.test(v))
  canalDenuncia?: string | null;
}
