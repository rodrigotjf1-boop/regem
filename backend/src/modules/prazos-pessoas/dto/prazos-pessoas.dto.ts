import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, registerDecorator, ValidateIf,
} from 'class-validator';
import { ehDia } from '../../../common/regras-escala';
import { AFASTAMENTO_COM, AVISO_DA_EXPERIENCIA, FERIAS_JUNTAS, PRIMEIRO_AVISO_DE_FERIAS, type AjustesDosPrazos } from '../ajustes';
import { GRUPOS_DE_PRAZO, SITUACOES, type Contrato, type GrupoDePrazo, type SituacaoDoPrazo } from '../linhas-dos-prazos';
import { recusa, UUID } from '../prazos-pessoas.comum';
import { ASSUNTOS_DO_RECADO, type AssuntoDoRecado } from '../recados';
import { FERIAS } from '../regras-dos-prazos';

// AS PORTAS DOS PRAZOS DAS PESSOAS (fase D1) — V100 e V158: o corpo e a consulta chegam crus e são conferidos pela classe, que recusa o campo
// de fora (`lerPelaPorta`, `convocacao/dto/oferta.dto.ts`): 400 com o nome, nada lido nem gravado. Quem manda cada campo é a tela Pessoas ›
// Prazos e sindicato (fase D2), pelo protótipo `mockups/regem-prazos-das-pessoas.html`.
//
// | Rota (sob /prazos-pessoas)           | Quem manda                          | Campo         | Regra                                     |
// |--------------------------------------|-------------------------------------|---------------|-------------------------------------------|
// | POST /dados                          | "Gravar os que preenchi"            | origem?       | informado ou planilha                     |
// |                                      |                                     | pessoas       | 1 a 500 { id, versao, e o que preencheu } |
// |                                      |                                     |  .admissao?   | AAAA-MM-DD, ou nulo (tirar)               |
// |                                      |                                     |  .contrato?   | clt, experiencia, intermitente, ou nulo   |
// |                                      |                                     |  .salarioCentavos? | inteiro, até R$ 100.000, ou nulo (só o presidente) |
// |                                      |                                     |  .ultimasFerias? | o primeiro dia delas, ou nulo          |
// |                                      |                                     |  .nuncaTirou? | sim ou não                                |
// | GET  / (consulta)                    | os filtros da lista                 | situacao?     | passou, chegando, falta ou emdia          |
// |                                      |                                     | tipo?         | ferias, exper, rescisao, afasta, base, falta |
// |                                      |                                     | loja?         | uuid                                      |
// |                                      |                                     | busca?        | até 80 letras                             |
// | POST /prazos/:id/anotar              | os botões "já fiz" da gaveta        | acao          | um dos de ANOTAVEIS                       |
// |                                      |                                     | dia?          | AAAA-MM-DD, quando o diálogo pede         |
// | POST /prazos/:id/adiar               | "Lembrar depois"                    | ate           | AAAA-MM-DD                                |
// | POST /prazos/:id/decidir             | Renovar, Renovou a tempo e Encerrar | decisao       | renovar, renovou_a_tempo ou encerrar      |
// |                                      |                                     | dia?          | o da assinatura, em "Renovou a tempo"     |
// |                                      |                                     | pin           | o PIN de aprovação                        |
// | POST /prazos/:id/pagamento (arquivo) | "Já paguei"                         | dia           | AAAA-MM-DD                                |
// |                                      |                                     | arquivo?      | o comprovante: foto ou PDF, até 10 MB     |
// | POST /prazos/:id/nasceu              | "Nasceu: anotar o dia"              | dia           | AAAA-MM-DD                                |
// | POST /prazos/:id/desfazer-ferias     | "Desfazer" as férias combinadas     | (só o de baixo) |                                         |
// | (as seis de cima)                    |                                     | versao        | a que a tela mostrou                      |
// |                                      |                                     | pedido        | uuid novo a cada toque                    |
// | POST /eventos/:id/desfazer           | "Desfazer", no histórico            | (nada)        | o evento vem no endereço                  |
// | GET  /ferias/:pessoa (consulta)      | "Escolher a data"                   | comeca?       | AAAA-MM-DD                                |
// |                                      |                                     | dias?         | 1 ou 2 algarismos: o jeito de tirar       |
// | POST /ferias/:pessoa/combinar        | "Combinei com…"                     | comeca        | AAAA-MM-DD                                |
// |                                      |                                     | dias          | inteiro, de 5 a 30                        |
// |                                      |                                     | versao, pedido | como na gaveta                           |
// | GET  /antes-de-desligar/:pessoa      | "Quem e quando"                     | dia?          | AAAA-MM-DD, de hoje a um ano              |
// | POST /protecao/:pessoa               | "Anotar uma proteção"               | ate           | AAAA-MM-DD, ou nulo (tirar)               |
// | POST /licenca-pai/:pessoa            | "Anotar a licença do pai"           | dia           | AAAA-MM-DD, ou nulo (tirar)               |
// | (as duas de cima)                    |                                     | versao, pedido | como na gaveta                           |
// | POST /sindicato                      | "Guardar a convenção"               | nome          | até 120 letras                            |
// | POST /sindicato/:id                  | "Mudar"                             | papelId       | uuid do papel de Vencimentos, ou nulo     |
// |                                      |                                     | lojas         | 1 a 200 uuids, sem repetir                |
// |                                      |                                     | itens         | até 60 { chave, partes, clausula, pagina }, conferidos um a um (`convencao.ts`) |
// |                                      |                                     | pedido        | uuid novo a cada toque                    |
// |                                      |                                     | versao        | só a segunda: a que a tela mostrou        |
// | POST /sindicato/:id/conferir         | "Conferi tudo"                      | conferidos    | a chave de cada item marcado              |
// | POST /sindicato/:id/confirmada       | "A contabilidade confirmou"         | (só o de baixo) |                                         |
// | POST /sindicato/:id/apagar           | "Tirar a convenção"                 | (só o de baixo) |                                         |
// | (as três de cima)                    |                                     | versao, pedido | como na gaveta                           |
// | GET  /recado (consulta)              | os botões que falam com a contabilidade | assunto   | um dos de ASSUNTOS_DO_RECADO              |
// | POST /recado                         | "Mandar"                            | de?           | a linha da lista, a pessoa (custo) ou a convenção; só a pergunta "qual é a convenção" vai sem |
// |                                      |                                     | dia?          | AAAA-MM-DD, só na conta da saída          |
// |                                      |                                     | texto         | só no POST: a mensagem, até 1.000 letras  |
// |                                      |                                     | pin           | só no POST: o PIN de aprovação            |
// |                                      |                                     | versao, pedido | só no POST, como na gaveta               |
// | POST /ajustes                        | "Salvar", nos Ajustes               | versao        | a que a tela mostrou                      |
// |                                      |                                     | avisoDaExperiencia? | 15, 10 ou 3                         |
// |                                      |                                     | primeiroAvisoDeFerias? | 120, 90 ou 60                    |
// |                                      |                                     | afastamentoCom? | 10 ou 13                                |
// |                                      |                                     | feriasJuntas? | 0 (sem limite), 1 ou 2                    |
// |                                      |                                     | lembrarDoReajuste?, mostrarOsMeses?, gerenciaVe?, prepararRecado? | sim ou não |
// |                                      |                                     | gorjetaPessoaVe?, gorjetaGerenciaVe? | sim ou não         |

export const lista = (l: readonly string[]) => l as unknown as string[];
export const invalido = (message: string) => recusa(message, 'CORPO_INVALIDO');
export const VERSAO = /^[0-9a-f]{24}$/;

/** Um dia que existe no calendário (o `Date.parse` aceita 30/02). */
const Dia = (): PropertyDecorator => (alvo, campo) =>
  registerDecorator({
    name: 'dia', target: alvo.constructor, propertyName: String(campo),
    options: { message: `${String(campo)}: um dia que existe, no formato AAAA-MM-DD.` }, validator: { validate: (v: unknown) => typeof v === 'string' && ehDia(v) },
  });

/** Um dia, ou nulo para tirar o que havia. O que não veio é recusado: nulo é uma escolha. */
const DiaOuNulo = (): PropertyDecorator => (alvo, campo) =>
  registerDecorator({
    name: 'diaOuNulo', target: alvo.constructor, propertyName: String(campo),
    options: { message: `${String(campo)}: um dia que existe, no formato AAAA-MM-DD, ou nulo para tirar.` },
    validator: { validate: (v: unknown) => v === null || (typeof v === 'string' && ehDia(v)) },
  });

// ─── A lista ────────────────────────────────────────────────────────────────────────

export class FiltroDosPrazosDto {
  @IsOptional()
  @IsIn(lista(SITUACOES), { message: `situacao: uma destas: ${SITUACOES.join(', ')}.` })
  situacao?: SituacaoDoPrazo;

  @IsOptional()
  @IsIn(lista(GRUPOS_DE_PRAZO), { message: `tipo: um destes: ${GRUPOS_DE_PRAZO.join(', ')}.` })
  tipo?: GrupoDePrazo;

  @IsOptional()
  @IsUUID('loose', { message: 'loja: a loja vem pelo id dela.' })
  loja?: string;

  @IsOptional()
  @IsString({ message: 'busca: o texto da busca.' })
  @MaxLength(80, { message: 'busca: até 80 letras.' })
  busca?: string;
}

// ─── O recado à contabilidade ───────────────────────────────────────────────────────────

/** O começo é o tipo da linha: `rescisao_<pessoa>`. A conta da saída e a convenção vêm só com o id. */
const DE_QUEM = /^(?:[a-z]+_)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const LETRAS_DO_RECADO = 1000;

export class RecadoDto {
  @IsIn(lista(ASSUNTOS_DO_RECADO), { message: `assunto: um destes: ${ASSUNTOS_DO_RECADO.join(', ')}.` })
  assunto!: AssuntoDoRecado;

  @ValidateIf((o: RecadoDto) => o.assunto !== 'convencao' || o.de !== undefined)
  @Matches(DE_QUEM, { message: 'de: de qual prazo, pessoa ou convenção é o recado.' })
  de?: string;

  @IsOptional()
  @Dia()
  dia?: string;
}

export class MandarRecadoDto extends RecadoDto {
  @IsString({ message: 'texto: a mensagem.' })
  @MaxLength(LETRAS_DO_RECADO, { message: `texto: a mensagem tem até ${LETRAS_DO_RECADO.toLocaleString('pt-BR')} letras.` })
  texto!: string;

  @IsString({ message: 'pin: o seu PIN de aprovação.' })
  @MaxLength(20, { message: 'pin: o seu PIN de aprovação.' })
  pin!: string;

  @Matches(VERSAO, { message: 'versao: a que a tela mostrou.' })
  versao!: string;

  @IsUUID('loose', { message: 'pedido: um código novo a cada toque.' })
  pedido!: string;
}

// ─── Os ajustes ─────────────────────────────────────────────────────────────────────────

/** O que não veio fica como está; nulo não é um valor (V16). */
const SeVeio = (): PropertyDecorator => ValidateIf((_o, v) => v !== undefined);
const UmDe = (campo: string, valores: readonly number[]): PropertyDecorator => (alvo, nome) => {
  SeVeio()(alvo, nome);
  IsIn(valores as unknown as number[], { message: `${campo}: um destes: ${valores.join(', ')}.` })(alvo, nome);
};
const SimOuNao = (campo: string): PropertyDecorator => (alvo, nome) => {
  SeVeio()(alvo, nome);
  IsBoolean({ message: `${campo}: sim ou não.` })(alvo, nome);
};

export class SalvarAjustesDto implements Partial<AjustesDosPrazos> {
  @Matches(VERSAO, { message: 'versao: a que a tela mostrou.' })
  versao!: string;

  @UmDe('avisoDaExperiencia', AVISO_DA_EXPERIENCIA)
  avisoDaExperiencia?: AjustesDosPrazos['avisoDaExperiencia'];

  @UmDe('primeiroAvisoDeFerias', PRIMEIRO_AVISO_DE_FERIAS)
  primeiroAvisoDeFerias?: AjustesDosPrazos['primeiroAvisoDeFerias'];

  @UmDe('afastamentoCom', AFASTAMENTO_COM)
  afastamentoCom?: AjustesDosPrazos['afastamentoCom'];

  @UmDe('feriasJuntas', FERIAS_JUNTAS)
  feriasJuntas?: AjustesDosPrazos['feriasJuntas'];

  @SimOuNao('lembrarDoReajuste')
  lembrarDoReajuste?: boolean;

  @SimOuNao('mostrarOsMeses')
  mostrarOsMeses?: boolean;

  @SimOuNao('gerenciaVe')
  gerenciaVe?: boolean;

  @SimOuNao('prepararRecado')
  prepararRecado?: boolean;

  @SimOuNao('gorjetaPessoaVe')
  gorjetaPessoaVe?: boolean;

  @SimOuNao('gorjetaGerenciaVe')
  gorjetaGerenciaVe?: boolean;
}

// ─── O que se faz na gaveta ─────────────────────────────────────────────────────────────

/** Os que gravam na hora, sem o PIN. */
export const ANOTAVEIS = [
  'ja_avisei', 'turnos_cobertos', 'salario_certo', 'reajuste_feito', 'papel_entregue', 'ferias_pagas', 'segue', 'fica', 'virou_normal', 'conta_chegou', 'exame_feito', 'papeis_entregues',
] as const;
export const DECISOES = ['renovar', 'renovou_a_tempo', 'encerrar'] as const;
export type DecisaoDaExperiencia = (typeof DECISOES)[number];

/** O que a pessoa viu, e a chave deste toque: a rede que repete não grava duas vezes (V141, V149). */
export class DoToque {
  @Matches(VERSAO, { message: 'versao: a que a tela mostrou.' })
  versao!: string;

  @IsUUID('loose', { message: 'pedido: um código novo a cada toque.' })
  pedido!: string;
}

export class AnotarDto extends DoToque {
  @IsIn(lista(ANOTAVEIS), { message: `acao: uma destas: ${ANOTAVEIS.join(', ')}.` })
  acao!: (typeof ANOTAVEIS)[number];

  @IsOptional()
  @Dia()
  dia?: string;
}

export class AdiarDto extends DoToque {
  @Dia()
  ate!: string;
}

export class DecidirDto extends DoToque {
  @IsIn(lista(DECISOES), { message: `decisao: uma destas: ${DECISOES.join(', ')}.` })
  decisao!: DecisaoDaExperiencia;

  @IsOptional()
  @Dia()
  dia?: string;

  @IsString({ message: 'pin: o seu PIN de aprovação.' })
  @MaxLength(20, { message: 'pin: o seu PIN de aprovação.' })
  pin!: string;
}

export class PagamentoDto extends DoToque {
  @Dia()
  dia!: string;
}

export class NasceuDto extends DoToque {
  @Dia()
  dia!: string;
}

/** Só a versão e o toque: o que desfazer vem no endereço. */
export class DesfazerFeriasDto extends DoToque {}

// ─── As férias ──────────────────────────────────────────────────────────────────────

/** A consulta chega em texto: o número é conferido como texto. */
export class EscolhaDasFeriasDto {
  @IsOptional()
  @Dia()
  comeca?: string;

  @IsOptional()
  @Matches(/^\d{1,2}$/, { message: 'dias: quantos dias de uma vez.' })
  dias?: string;
}

export class CombinarFeriasDto extends DoToque {
  @Dia()
  comeca!: string;

  @IsInt({ message: 'dias: quantos dias, de 5 a 30.' })
  @Min(FERIAS.menorParte, { message: 'dias: quantos dias, de 5 a 30.' })
  @Max(FERIAS.dias, { message: 'dias: quantos dias, de 5 a 30.' })
  dias!: number;
}

// ─── Antes de desligar, a proteção e a licença do pai ────────────────────────────────

export class SaidaDto {
  @IsOptional()
  @Dia()
  dia?: string;
}

/** Só a data. Não há campo para o motivo, e o de fora é recusado. */
export class ProtecaoDto extends DoToque {
  @DiaOuNulo()
  ate!: string | null;
}

export class LicencaDoPaiDto extends DoToque {
  @DiaOuNulo()
  dia!: string | null;
}

// ─── A convenção do sindicato ──────────────────────────────────────────────────────────

/** Os itens são conferidos um a um por `lerItensDigitados`, que diz qual campo não cabe. */
export class GuardarConvencaoDto {
  @IsString({ message: 'nome: o nome da convenção.' })
  @MaxLength(120, { message: 'nome: até 120 letras.' })
  nome!: string;

  @ValidateIf((o: { papelId?: unknown }) => o.papelId !== null)
  @IsUUID('loose', { message: 'papelId: o papel de Vencimentos vem pelo id dele, ou nulo.' })
  papelId!: string | null;

  @IsArray({ message: 'lojas: as lojas que a seguem.' })
  @ArrayMinSize(1, { message: 'lojas: marque ao menos uma.' })
  @ArrayMaxSize(200, { message: 'lojas: até 200.' })
  @ArrayUnique({ message: 'lojas: a mesma loja veio duas vezes.' })
  @IsUUID('loose', { each: true, message: 'lojas: cada uma vem pelo id dela.' })
  lojas!: string[];

  @IsArray({ message: 'itens: o que você preencheu.' })
  itens!: unknown[];

  @IsUUID('loose', { message: 'pedido: um código novo a cada toque.' })
  pedido!: string;
}

export class MudarConvencaoDto extends GuardarConvencaoDto {
  @Matches(VERSAO, { message: 'versao: a que a tela mostrou.' })
  versao!: string;
}

export class ConferirConvencaoDto extends DoToque {
  @IsArray({ message: 'conferidos: os itens que você conferiu.' })
  @ArrayMaxSize(80, { message: 'conferidos: até 80.' })
  @ArrayUnique({ message: 'conferidos: o mesmo item veio duas vezes.' })
  @IsString({ each: true, message: 'conferidos: cada item vem pela chave dele.' })
  @MaxLength(60, { each: true, message: 'conferidos: cada item vem pela chave dele.' })
  conferidos!: string[];
}

/** Só a versão e o toque: a convenção vem no endereço. */
export class PassoDaConvencaoDto extends DoToque {}

/** A porta que não recebe nada: um campo no corpo é engano de quem chamou. */
export function exigirSemCorpo(corpo: unknown): void {
  if (corpo != null && (typeof corpo !== 'object' || Object.keys(corpo).length > 0)) throw invalido('Esta porta não recebe nada no corpo.');
}

// ─── Os dados de cada pessoa ──────────────────────────────────────────────────────

export const MAX_PESSOAS = 500;
export const CONTRATOS: readonly Contrato[] = ['clt', 'experiencia', 'intermitente'];
export const SALARIO_MAXIMO = 10_000_000;

export class GravarDadosDto {
  @IsOptional()
  @IsIn(['informado', 'planilha'], { message: 'origem: informado ou planilha.' })
  origem?: 'informado' | 'planilha';

  @IsArray({ message: 'pessoas: a lista de quem você preencheu.' })
  @ArrayMinSize(1, { message: 'pessoas: preencha ao menos uma.' })
  @ArrayMaxSize(MAX_PESSOAS, { message: `pessoas: até ${MAX_PESSOAS} de uma vez.` })
  pessoas!: unknown[];
}

/** O que a pessoa preencheu: o que não veio fica como está, e o nulo tira o que havia. */
export interface DadosDitos {
  id: string;
  versao: string;
  admissao?: string | null;
  contrato?: Contrato | null;
  salarioCentavos?: number | null;
  ultimasFerias?: string | null;
  nuncaTirou?: boolean;
}

/** Um objeto só com estes campos: o de fora volta com o nome, como na classe. */
function objetoCom(v: unknown, onde: string, campos: readonly string[]): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw invalido(`${onde}: cada um é um objeto.`);
  const fora = Object.keys(v).filter((k) => !campos.includes(k));
  if (fora.length) throw invalido(`${onde}: campo que não existe aqui: ${fora.join(', ').slice(0, 80)}.`);
  return v as Record<string, unknown>;
}

const CAMPOS_DOS_DADOS = ['admissao', 'contrato', 'salarioCentavos', 'ultimasFerias', 'nuncaTirou'] as const;
export function lerDadosDitos(pessoas: readonly unknown[]): DadosDitos[] {
  const lidas = pessoas.map((v): DadosDitos => {
    const x = objetoCom(v, 'pessoas', ['id', 'versao', ...CAMPOS_DOS_DADOS]);
    if (typeof x.id !== 'string' || !UUID.test(x.id)) throw invalido('pessoas: cada uma vem pelo id dela.');
    if (typeof x.versao !== 'string' || !VERSAO.test(x.versao)) throw invalido('pessoas: a versão é a que a tela mostrou.');
    if (!CAMPOS_DOS_DADOS.some((c) => x[c] !== undefined)) throw invalido('pessoas: preencha ao menos um dado de cada uma.');
    for (const c of ['admissao', 'ultimasFerias'] as const)
      if (x[c] !== undefined && x[c] !== null && !(typeof x[c] === 'string' && ehDia(x[c]))) throw invalido(`${c}: um dia que existe, no formato AAAA-MM-DD.`);
    if (x.contrato !== undefined && x.contrato !== null && !lista(CONTRATOS).includes(x.contrato as string)) throw invalido(`contrato: um destes: ${CONTRATOS.join(', ')}.`);
    const s = x.salarioCentavos;
    if (s !== undefined && s !== null && !(Number.isInteger(s) && (s as number) >= 1 && (s as number) <= SALARIO_MAXIMO))
      throw invalido('salarioCentavos: o salário do mês em centavos, sem vírgula, até R$ 100.000,00.');
    if (x.nuncaTirou !== undefined && typeof x.nuncaTirou !== 'boolean') throw invalido('nuncaTirou: sim ou não.');
    if (x.nuncaTirou === true && x.ultimasFerias) throw invalido('ultimasFerias: ou o dia das últimas férias, ou "ainda não tirou".');
    return x as unknown as DadosDitos;
  });
  if (new Set(lidas.map((x) => x.id.toLowerCase())).size !== lidas.length) throw invalido('pessoas: a mesma pessoa veio duas vezes.');
  return lidas.map((x) => ({ ...x, id: x.id.toLowerCase() }));
}
