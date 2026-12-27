import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, MaxLength, Min,
  ValidateBy, ValidateIf,
} from 'class-validator';
import { ehDia } from '../../../common/regras-escala';
import { SITUACOES_DA_CAIXA, type QuemOlha, type ResultadoDaOlhada, type SituacaoDaCaixa } from '../caixas.regras';
import { SITUACOES_DA_CERTIDAO, TIPOS_DE_CERTIDAO, type Modo, type SituacaoDaCertidao, type TipoDeCertidao } from '../certidoes.regras';
import type { ResultadoLido } from '../conferencia-da-certidao';
import { recusa } from '../governo.comum';
import { daPessoa } from '../governo.textos';

// AS PORTAS DAS CERTIDÕES, DAS CAIXAS E DO DIÁRIO (fase G1) — V100 e V158: o corpo e a consulta chegam crus e são conferidos pela classe,
// que recusa o campo de fora (`lerPelaPorta`, `convocacao/dto/oferta.dto.ts`): 400 com o nome, nada lido nem gravado. Quem manda cada campo
// é a tela da fase G2, pelo protótipo `mockups/regem-certidoes-e-caixas.html`. Campo opcional sem valor não vai no pedido.
//
// | Rota (sob /governo)                       | Quem manda                          | Campo             | Regra                                   |
// |-------------------------------------------|-------------------------------------|-------------------|-----------------------------------------|
// | GET  /certidoes (consulta)                | a lista de certidões                | situacao?         | uma das 8                               |
// |                                           |                                     | busca?            | texto até 80                            |
// |                                           |                                     | loja?             | "empresa" ou o id da loja               |
// | POST /certidoes/ler (multipart)           | "Enviar a certidão", ao escolher o  | certidaoId?       | a da gaveta; sem ela, acha pelo arquivo |
// |                                           | `arquivo` (nada se grava)           |                   |                                         |
// | POST /certidoes/:id/enviar (multipart)    | "Enviar a certidão" (+ `arquivo`)   | chave             | uuid da tentativa                       |
// |                                           |                                     | emitidaEm         | AAAA-MM-DD, até hoje                    |
// |                                           |                                     | valeAte?          | AAAA-MM-DD, a escrita no papel          |
// |                                           |                                     | numero?           | 1 a 80                                  |
// |                                           |                                     | tipo?, cnpj?      | o que foi lido no arquivo, para conferir|
// |                                           |                                     | resultado?        | negativa, efeito_negativa ou positiva   |
// | POST …/documentos/:docId/apagar           | "Apagar este arquivo"               | versao            | a que a tela mostrou                    |
// | POST /certidoes/:id/tirando               | "Estou tirando"                     | versao, ate       | o dia, ou nulo (desfazer)               |
// | POST /certidoes/:id/modo                  | "Mudar o modo"                      | versao, modo      | sempre ou pedir                         |
// | POST /certidoes/:id/liberar               | "Liberar ao gerente"                | versao, liberar   | sim ou não                              |
// | POST /certidoes/:id/precisa               | "O que a empresa precisa ter"       | versao, precisa   | sim ou não                              |
// | POST /certidoes/:id/pendencia             | "Não saiu"                          | chave             | uuid da tentativa                       |
// |                                           |                                     | dia               | AAAA-MM-DD, até hoje                    |
// |                                           |                                     | motivo            | 3 a 500                                 |
// |                                           |                                     | unidadeId?        | a loja que segurou (só na da empresa)   |
// | POST /dependencias                        | "Quem depende"                      | chave, nome, ate  | uuid, 3 a 80, AAAA-MM-DD                |
// |                                           |                                     | certidoes         | 1 a 60 ids, sem repetir                 |
// | POST /dependencias/:id/encerrar           | "Não depende mais"                  | versao            | a que a tela mostrou                    |
// | GET  /caixas (consulta)                   | a lista das caixas                  | situacao?, quem?, busca? | uma das 4; quem olha; até 80     |
// | POST /caixas/:caixa/olhada                | "Já olhei"                          | chave, resultado  | uuid; nada, abri ou outro_abre          |
// |                                           |                                     | prazo?            | só com "abri": AAAA-MM-DD               |
// |                                           |                                     | quem?             | presidente (padrão), contador, advogado |
// | POST /banco-central/relatorio             | "Já li o relatório"                 | chave, resultado  | uuid; nada ou estranho                  |
// |                                           |                                     | itens?            | até 200 { especie, banco, tipo, desde?, conhecida? } |
// | GET  /diario (consulta)                   | a lista do Diário                   | situacao?, busca?, dias?, pagina? | uma das 3; até 80; 7 ou 30; 1 a 9999 |
// | POST /diario/:id/da-empresa               | "É da empresa"                      | versao, mandarAoAdvogado | sim ou não                       |
// | POST /diario/:id/nao-e                    | "Não é"                             | versao, motivo    | 3 a 300                                 |
// | POST /diario/:id/perguntar-de-novo        | "Desfazer: perguntar de novo"       | versao            | a que a tela mostrou                    |
// | POST /tarefas/:id/feita                   | "Feita" e "Reabrir"                 | versao, feita     | sim ou não                              |
// | POST /ajustes                             | a barra de alterações, só o que mudou | versao          | a que a tela mostrou                    |
// |                                           |                                     | os ajustes        | cada um com a lista dele (ver a classe) |
// |                                           |                                     | whatsapp?, email? | o contato do advogado: pede o `pin`     |
// | POST …/contador, …/perguntar, …/advogado, …/resolvida | um toque                | (nada)            | o corpo vem vazio                       |

const lista = (l: readonly string[]) => l as unknown as string[];
const VERSAO = 'versao: a que a tela mostrou.';
/** Veio no corpo: o que não veio fica como está (V16), e o nulo não passa por "não veio". */
const veio = (_: unknown, valor: unknown) => valor !== undefined;

/** Um dia que existe no calendário, "2026-12-28". */
const Dia = (campo: string) =>
  ValidateBy({
    name: 'dia',
    validator: { validate: (v: unknown) => ehDia(v), defaultMessage: () => `${campo}: um dia do calendário, no formato AAAA-MM-DD.` },
  });

class ComBuscaDto {
  @IsOptional()
  @IsString({ message: 'busca: texto.' })
  @MaxLength(80, { message: 'busca: até 80 letras.' })
  busca?: string;
}

class ComVersaoDto {
  @IsInt({ message: VERSAO })
  @Min(0, { message: VERSAO })
  versao!: number;
}
/** "Apagar este arquivo", "Não depende mais" e "perguntar de novo": só a versão que a pessoa viu. */
export class SoAVersaoDto extends ComVersaoDto {}

class ComChaveDto {
  @IsUUID('loose', { message: 'chave: a tela manda uma por tentativa.' })
  chave!: string;
}

// ─── As certidões ────────────────────────────────────────────────────────────────────────────────────────────────────────

export class ListarCertidoesDto extends ComBuscaDto {
  @IsOptional()
  @IsIn(lista(SITUACOES_DA_CERTIDAO), { message: `situacao: uma destas: ${SITUACOES_DA_CERTIDAO.join(', ')}.` })
  situacao?: SituacaoDaCertidao;

  /** "empresa" = só as que valem para a empresa toda. */
  @IsOptional()
  @Matches(/^(empresa|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i, { message: 'loja: "empresa" ou o id da loja.' })
  loja?: string;
}

export class LerCertidaoDto {
  @IsOptional()
  @IsUUID('loose', { message: 'certidaoId: a certidão vem pelo id dela.' })
  certidaoId?: string;
}

const RESULTADOS: readonly ResultadoLido[] = ['negativa', 'efeito_negativa', 'positiva'];

export class EnviarCertidaoDto extends ComChaveDto {
  @Dia('emitidaEm')
  emitidaEm!: string;

  @IsOptional()
  @Dia('valeAte')
  valeAte?: string;

  @IsOptional()
  @IsString({ message: 'numero: o número da certidão.' })
  @Length(1, 80, { message: 'numero: até 80 letras.' })
  numero?: string;

  @IsOptional()
  @IsIn(lista(TIPOS_DE_CERTIDAO), { message: `tipo: um destes: ${TIPOS_DE_CERTIDAO.join(', ')}.` })
  tipo?: TipoDeCertidao;

  @IsOptional()
  @IsString({ message: 'cnpj: o CNPJ escrito na certidão.' })
  @Length(1, 40, { message: 'cnpj: o CNPJ escrito na certidão.' })
  cnpj?: string;

  /** A positiva chega aqui para ser recusada com o motivo dela. */
  @IsOptional()
  @IsIn(lista(RESULTADOS), { message: `resultado: um destes: ${RESULTADOS.join(', ')}.` })
  resultado?: ResultadoLido;
}

export class TirandoDto extends ComVersaoDto {
  /** Nulo = não estou mais tirando. */
  @ValidateIf((_, v) => v !== null)
  @Dia('ate')
  ate!: string | null;
}

export class ModoDto extends ComVersaoDto {
  @IsIn(['sempre', 'pedir'], { message: 'modo: sempre ou pedir.' })
  modo!: Modo;
}

export class LiberarDto extends ComVersaoDto {
  @IsBoolean({ message: 'liberar: sim ou não.' })
  liberar!: boolean;
}

export class PrecisaDto extends ComVersaoDto {
  @IsBoolean({ message: 'precisa: sim ou não.' })
  precisa!: boolean;
}

export class PendenciaDto extends ComChaveDto {
  @Dia('dia')
  dia!: string;

  @IsString({ message: 'motivo: escreva o que o órgão ou o contador disse.' })
  @Length(3, 500, { message: 'motivo: de 3 a 500 letras.' })
  motivo!: string;

  @IsOptional()
  @IsUUID('loose', { message: 'unidadeId: a loja vem pelo id dela.' })
  unidadeId?: string;
}

export class DependenciaDto extends ComChaveDto {
  @IsString({ message: 'nome: diga quem depende.' })
  @Length(3, 80, { message: 'nome: de 3 a 80 letras.' })
  nome!: string;

  @Dia('ate')
  ate!: string;

  @IsArray({ message: 'certidoes: a lista das certidões.' })
  @ArrayMinSize(1, { message: 'certidoes: marque ao menos uma.' })
  @ArrayMaxSize(60, { message: 'certidoes: até 60 de uma vez.' })
  @ArrayUnique({ message: 'certidoes: a mesma veio duas vezes.' })
  @IsUUID('loose', { each: true, message: 'certidoes: cada uma vem pelo id dela.' })
  certidoes!: string[];
}

// ─── As caixas ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const QUEM: readonly QuemOlha[] = ['presidente', 'contador', 'advogado'];

export class ListarCaixasDto extends ComBuscaDto {
  @IsOptional()
  @IsIn(lista(SITUACOES_DA_CAIXA), { message: `situacao: uma destas: ${SITUACOES_DA_CAIXA.join(', ')}.` })
  situacao?: SituacaoDaCaixa;

  @IsOptional()
  @IsIn(lista(QUEM), { message: `quem: um destes: ${QUEM.join(', ')}.` })
  quem?: QuemOlha;
}

export class OlhadaDto extends ComChaveDto {
  @IsIn(['nada', 'abri', 'outro_abre'], { message: 'resultado: nada, abri ou outro_abre.' })
  resultado!: Exclude<ResultadoDaOlhada, 'estranho'>;

  @IsOptional()
  @Dia('prazo')
  prazo?: string;

  @IsOptional()
  @IsIn(lista(QUEM), { message: `quem: um destes: ${QUEM.join(', ')}.` })
  quem?: QuemOlha;
}

export const MAX_ITENS_DO_RELATORIO = 200;

export class RelatorioDto extends ComChaveDto {
  @IsIn(['nada', 'estranho'], { message: 'resultado: nada ou estranho.' })
  resultado!: 'nada' | 'estranho';

  /** Conferidos um a um por `lerItensDoRelatorio`. Sem a lista, a de antes continua valendo. */
  @IsOptional()
  @IsArray({ message: 'itens: a lista das contas e das dívidas.' })
  @ArrayMaxSize(MAX_ITENS_DO_RELATORIO, { message: `itens: até ${MAX_ITENS_DO_RELATORIO}.` })
  itens?: unknown[];
}

// ─── O Diário ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type SituacaoDaPublicacao = 'a_confirmar' | 'da_empresa' | 'nao_e';
export const SITUACOES_DA_PUBLICACAO: readonly SituacaoDaPublicacao[] = ['a_confirmar', 'da_empresa', 'nao_e'];

export class ListarDiarioDto extends ComBuscaDto {
  @IsOptional()
  @IsIn(lista(SITUACOES_DA_PUBLICACAO), { message: `situacao: uma destas: ${SITUACOES_DA_PUBLICACAO.join(', ')}.` })
  situacao?: SituacaoDaPublicacao;

  @IsOptional()
  @IsIn(['7', '30'], { message: 'dias: 7 ou 30.' })
  dias?: '7' | '30';

  @IsOptional()
  @Matches(/^[1-9]\d{0,3}$/, { message: 'pagina: um número de 1 a 9999.' })
  pagina?: string;
}

export class DaEmpresaDto extends ComVersaoDto {
  @IsBoolean({ message: 'mandarAoAdvogado: sim ou não.' })
  mandarAoAdvogado!: boolean;
}

export class NaoEDto extends ComVersaoDto {
  @IsString({ message: 'motivo: diga por quê.' })
  @Length(3, 300, { message: 'motivo: de 3 a 300 letras.' })
  motivo!: string;
}

export class FeitaDto extends ComVersaoDto {
  @IsBoolean({ message: 'feita: sim ou não.' })
  feita!: boolean;
}

// ─── Os ajustes ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const PRESIDENTE_OU_CONTADOR: readonly QuemOlha[] = ['presidente', 'contador'];

/** Só o que mudou vem. O nulo tem sentido nos nomes (não procurar aquele) e no advogado (tirar). */
export class AjustesDto extends ComVersaoDto {
  @ValidateIf(veio)
  @IsIn([15, 30, 45], { message: 'folgaLonga: 15, 30 ou 45.' })
  folgaLonga?: number;

  @ValidateIf(veio)
  @IsIn([3, 5, 7], { message: 'folgaCurta: 3, 5 ou 7.' })
  folgaCurta?: number;

  @ValidateIf(veio)
  @IsIn(['sempre', 'pedir'], { message: 'modoFgts: sempre ou pedir.' })
  modoFgts?: Modo;

  @ValidateIf(veio)
  @IsIn(['sempre', 'pedir'], { message: 'modoEstado: sempre ou pedir.' })
  modoEstado?: Modo;

  @ValidateIf(veio)
  @IsIn(['sempre', 'pedir'], { message: 'modoCidade: sempre ou pedir.' })
  modoCidade?: Modo;

  @ValidateIf(veio)
  @IsIn(lista(PRESIDENTE_OU_CONTADOR), { message: 'quemReceita: presidente ou contador.' })
  quemReceita?: QuemOlha;

  @ValidateIf(veio)
  @IsIn(lista(PRESIDENTE_OU_CONTADOR), { message: 'quemSimples: presidente ou contador.' })
  quemSimples?: QuemOlha;

  @ValidateIf(veio)
  @IsIn(['presidente', 'advogado'], { message: 'quemJustica: presidente ou advogado.' })
  quemJustica?: QuemOlha;

  @ValidateIf(veio)
  @IsIn(lista(PRESIDENTE_OU_CONTADOR), { message: 'quemTrabalho: presidente ou contador.' })
  quemTrabalho?: QuemOlha;

  @ValidateIf(veio)
  @IsIn(['tem', 'nao_tem', 'nao_sei'], { message: 'domicilio: tem, nao_tem ou nao_sei.' })
  domicilio?: 'tem' | 'nao_tem' | 'nao_sei';

  @ValidateIf(veio)
  @IsBoolean({ message: 'respostaDoContador: ligado ou desligado.' })
  respostaDoContador?: boolean;

  @ValidateIf(veio)
  @IsBoolean({ message: 'diarioLigado: ligado ou desligado.' })
  diarioLigado?: boolean;

  @IsOptional()
  @IsString({ message: 'razaoSocial: o nome que a tela mostrou, ou nulo.' })
  @MaxLength(150, { message: 'razaoSocial: até 150 letras.' })
  razaoSocial?: string | null;

  @IsOptional()
  @IsString({ message: 'fantasia: o nome que a tela mostrou, ou nulo.' })
  @MaxLength(150, { message: 'fantasia: até 150 letras.' })
  fantasia?: string | null;

  @IsOptional()
  @IsString({ message: 'outroNome: um nome, ou nulo.' })
  @MaxLength(150, { message: 'outroNome: até 150 letras.' })
  outroNome?: string | null;

  @ValidateIf(veio)
  @IsIn([3, 6], { message: 'bcMeses: 3 ou 6.' })
  bcMeses?: number;

  /** "Você disse: ligado". Quem liga o BC Protege+ é a pessoa, no site do Banco Central. */
  @ValidateIf(veio)
  @IsBoolean({ message: 'bcProtege: ligado ou desligado.' })
  bcProtege?: boolean;

  @IsOptional()
  @IsString({ message: 'escritorio: o nome do escritório, ou nulo.' })
  @Length(2, 80, { message: 'escritorio: de 2 a 80 letras.' })
  escritorio?: string | null;

  @IsOptional()
  @IsString({ message: 'whatsapp: o número do advogado, ou nulo.' })
  @MaxLength(30, { message: 'whatsapp: o número do advogado, com o DDD.' })
  whatsapp?: string | null;

  @IsOptional()
  @IsString({ message: 'email: o e-mail do advogado, ou nulo.' })
  @MaxLength(160, { message: 'email: até 160 letras.' })
  email?: string | null;

  /** Só quando muda o WhatsApp ou o e-mail do advogado (CG-10). */
  @ValidateIf(veio)
  @IsString({ message: 'pin: o PIN de aprovação.' })
  @MaxLength(12, { message: 'pin: o PIN de aprovação.' })
  pin?: string;
}

// ─── O que a classe não alcança ──────────────────────────────────────────────────────────────────────────────────────────

const invalido = (message: string) => recusa(message, 'CORPO_INVALIDO');

/** As ações de um toque só: o corpo vem vazio. */
export function nadaNoCorpo(corpo: unknown): void {
  const [fora] = Object.keys((corpo ?? {}) as object);
  if (fora !== undefined) throw invalido(`Campo que a tela não manda: "${fora}".`);
}

export type ItemDoRelatorio = { especie: 'conta' | 'divida'; banco: string; tipo: string; desde: string | null; conhecida: boolean };
const CAMPOS_DO_ITEM = ['especie', 'banco', 'tipo', 'desde', 'conhecida'];

/** CG-11: o banco, o tipo e desde quando. O saldo e o valor não têm onde entrar: o campo a mais recusa o pedido inteiro. */
export function lerItensDoRelatorio(itens: readonly unknown[], hoje: string): ItemDoRelatorio[] {
  return itens.map((cru) => {
    if (!cru || typeof cru !== 'object' || Array.isArray(cru)) throw invalido('itens: cada um é um objeto.');
    const o = cru as Record<string, unknown>;
    const fora = Object.keys(o).find((k) => !CAMPOS_DO_ITEM.includes(k));
    if (fora) throw invalido(`Campo que a tela não manda: "itens.${fora}". O Regem guarda só o banco, o tipo e desde quando.`);
    if (o.especie !== 'conta' && o.especie !== 'divida') throw invalido('itens.especie: conta ou divida.');
    const texto = (campo: 'banco' | 'tipo'): string => {
      const v = typeof o[campo] === 'string' ? daPessoa(o[campo], 200) : '';
      if (v.length < 2 || v.length > 80) throw invalido(`itens.${campo}: de 2 a 80 letras.`);
      return v;
    };
    const desde = o.desde ?? null;
    if (desde !== null && (!ehDia(desde) || desde > hoje)) throw invalido('itens.desde: um dia até hoje, no formato AAAA-MM-DD.');
    const conhecida = o.conhecida ?? true;
    if (typeof conhecida !== 'boolean') throw invalido('itens.conhecida: sim ou não.');
    return { especie: o.especie, banco: texto('banco'), tipo: texto('tipo'), desde: desde as string | null, conhecida };
  });
}
