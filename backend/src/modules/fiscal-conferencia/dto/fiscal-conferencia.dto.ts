import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, IsUUID, Length, Matches, MaxLength, ValidateIf,
} from 'class-validator';
import { CHAVES_DOS_CAMPOS, codigosDoCadastro, type CampoFiscal, type Codigos } from '../../../common/codigos-fiscais';
import { ehDia } from '../../../common/regras-escala';
import { CCLASSTRIB_ACEITOS } from '../../fiscal/ibscbs-classificacao';
import { recusa, UUID } from '../fiscal-conferencia.comum';
import type { Visto } from '../fiscal-conferencia.gravacao';
import { CAMPOS, FILTROS_DE_SITUACAO, type FiltroDeSituacao } from '../fiscal-conferencia.regras';

// AS PORTAS DA CONFERÊNCIA FISCAL (fase FR1) — V100 e V158: o corpo e a consulta chegam crus e são conferidos pela classe, que recusa o
// campo de fora (`lerPelaPorta`, `convocacao/dto/oferta.dto.ts`): 400 com o nome, nada lido nem gravado. Quem manda cada campo é a aba
// "Conferência" de Financeiro › Notas fiscais (fase FR2), pelo protótipo `mockups/regem-fiscal-do-restaurante.html`.
//
// | Rota (sob /fiscal/conferencia)       | Quem manda                          | Campo         | Regra                                     |
// |--------------------------------------|-------------------------------------|---------------|-------------------------------------------|
// | GET  / (consulta)                    | a lista                             | situacao?     | uma das 7 da tela                         |
// |                                      |                                     | campo?        | ncm, cfop, csosn ou cClassTrib            |
// |                                      |                                     | busca?        | texto até 80                              |
// |                                      |                                     | pagina?       | 1 a 9999                                  |
// | GET  /ncm (consulta)                 | "Qual é o NCM?"                     | busca?        | texto até 80                              |
// |                                      |                                     | produtoId?    | uuid (os da mesma categoria na frente)    |
// | POST /contador/planilha              | "Baixar a planilha"                 | itens         | 1 a 3.000 { id, versao }                  |
// | POST /contador/mandar                | "Mandar pelo WhatsApp"              | chave         | uuid da tentativa                         |
// |                                      |                                     | por           | whatsapp ou planilha                      |
// |                                      |                                     | itens         | 1 a 3.000 { id, versao }                  |
// | POST /contador/resposta              | "O que o contador respondeu?"       | respondidoEm  | AAAA-MM-DD, até hoje                      |
// |                                      |                                     | contador?     | o nome, 2 a 120 (sem ele, o do cadastro)  |
// |                                      |                                     | respostas     | 1 a 3.000 { id, versao, resposta, codigos?, observacao? } |
// | POST /produtos/:id/nao-se-aplica     | "Não se aplica"                     | versao        | a que a tela mostrou                      |
// |                                      |                                     | motivo        | 3 a 500                                   |
// | POST /produtos/:id/voltar            | "Voltar a conferir"                 | versao        | a que a tela mostrou                      |
// | POST /produtos/:id/pedir             | "Pedir ao presidente" (o gerente)   | versao        | a que a tela mostrou                      |
// | POST /produtos/:id/corrigir          | "Corrigir com o PIN"                | chave         | uuid da tentativa                         |
// |                                      |                                     | de            | os 4 códigos que a tela mostrou           |
// |                                      |                                     | para          | só os que mudam, 1 a 4                    |
// |                                      |                                     | pin           | o PIN de aprovação                        |
// | POST /corrigir-varios                | "Corrigir os N que ele confirmou"   | chave         | uuid da tentativa                         |
// |                                      |                                     | confirmacao   | "enviar N", digitado                      |
// |                                      |                                     | itens         | os N confirmados { id, versao }           |
// |                                      |                                     | pin           | o PIN de aprovação                        |
// | POST /ajustes                        | a aba "Ajustes", só o que mudou     | avisarTrava?, avisarNaoCombina?, contaDentroFora? | ligado ou desligado |
// |                                      |                                     | lembrarContadorDias? | 3, 5 ou nulo (não lembrar)         |
// |                                      |                                     | lembrarMarco? | semana, mes ou nao                        |
// | POST /lojas/:id/nota-de-teste        | "Fazer a nota de teste"             | chave         | uuid da tentativa                         |

/** Quantos produtos cabem num pedido: folga sobre o maior cardápio, e o corpo não passa do teto da API. */
export const MAX_ITENS = 3000;
export const PORTAS_DE_ENVIO = ['whatsapp', 'planilha'] as const;
export type PortaDeEnvio = (typeof PORTAS_DE_ENVIO)[number];
export const RESPOSTAS = ['certo', 'outro', 'fica'] as const;
export type Resposta = (typeof RESPOSTAS)[number];

const VERSAO = /^[0-9a-f]{24}$/;
const lista = (l: readonly string[]) => l as unknown as string[];

export class ListarConferenciaDto {
  @IsOptional()
  @IsIn(lista(FILTROS_DE_SITUACAO), { message: `situacao: uma destas — ${FILTROS_DE_SITUACAO.join(', ')}.` })
  situacao?: FiltroDeSituacao;

  @IsOptional()
  @IsIn(lista(CHAVES_DOS_CAMPOS), { message: `campo: um destes — ${CHAVES_DOS_CAMPOS.join(', ')}.` })
  campo?: CampoFiscal;

  @IsOptional()
  @IsString({ message: 'busca: texto.' })
  @MaxLength(80, { message: 'busca: até 80 letras.' })
  busca?: string;

  @IsOptional()
  @Matches(/^[1-9]\d{0,3}$/, { message: 'pagina: um número de 1 a 9999.' })
  pagina?: string;
}

export class BuscarNcmDto {
  @IsOptional()
  @IsString({ message: 'busca: texto.' })
  @MaxLength(80, { message: 'busca: até 80 letras.' })
  busca?: string;

  @IsOptional()
  @IsUUID('loose', { message: 'produtoId: o produto vem pelo id dele.' })
  produtoId?: string;
}

export class PlanilhaDto {
  @IsArray({ message: 'itens: a lista dos produtos.' })
  @ArrayMinSize(1, { message: 'itens: escolha ao menos um produto.' })
  @ArrayMaxSize(MAX_ITENS, { message: `itens: até ${MAX_ITENS} de uma vez.` })
  itens!: unknown[];
}

export class MandarDto extends PlanilhaDto {
  @IsUUID('loose', { message: 'chave: a tela manda uma por tentativa.' })
  chave!: string;

  @IsIn(lista(PORTAS_DE_ENVIO), { message: `por: ${PORTAS_DE_ENVIO.join(' ou ')}.` })
  por!: PortaDeEnvio;
}

export class RespostaDoContadorDto {
  @IsString({ message: 'respondidoEm: o dia em que ele respondeu.' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'respondidoEm: um dia no formato AAAA-MM-DD.' })
  respondidoEm!: string;

  @IsOptional()
  @IsString({ message: 'contador: o nome de quem respondeu.' })
  @Length(2, 120, { message: 'contador: de 2 a 120 letras.' })
  contador?: string;

  @IsArray({ message: 'respostas: a lista dos produtos respondidos.' })
  @ArrayMinSize(1, { message: 'respostas: marque ao menos um produto.' })
  @ArrayMaxSize(MAX_ITENS, { message: `respostas: até ${MAX_ITENS} de uma vez.` })
  respostas!: unknown[];
}

export class VoltarDto {
  @Matches(VERSAO, { message: 'versao: a que a tela mostrou.' })
  versao!: string;
}

export class PedirDto extends VoltarDto {}

export class NaoSeAplicaDto extends VoltarDto {
  @IsString({ message: 'motivo: diga por quê.' })
  @Length(3, 500, { message: 'motivo: de 3 a 500 letras.' })
  motivo!: string;
}

class ComPinDto {
  @IsUUID('loose', { message: 'chave: a tela manda uma por tentativa.' })
  chave!: string;

  @IsString({ message: 'pin: o PIN de aprovação.' })
  @MaxLength(12, { message: 'pin: o PIN de aprovação.' })
  pin!: string;
}

/** `de` e `para` são conferidos um a um por `lerCodigosVistos` e `lerCodigosNovos`. */
export class CorrigirDto extends ComPinDto {
  @IsOptional()
  de?: unknown;

  @IsOptional()
  para?: unknown;
}

export class CorrigirVariosDto extends ComPinDto {
  @IsString({ message: 'confirmacao: digite "enviar" e o número de produtos.' })
  @MaxLength(20, { message: 'confirmacao: digite "enviar" e o número de produtos.' })
  confirmacao!: string;

  @IsArray({ message: 'itens: a lista dos produtos confirmados.' })
  @ArrayMinSize(1, { message: 'itens: a lista dos produtos confirmados.' })
  @ArrayMaxSize(MAX_ITENS, { message: `itens: até ${MAX_ITENS} de uma vez.` })
  itens!: unknown[];
}

export class FazerNotaDeTesteDto {
  @IsUUID('loose', { message: 'chave: a tela manda uma por tentativa.' })
  chave!: string;
}

export const LEMBRAR_CONTADOR = [3, 5] as const;
export const LEMBRAR_MARCO = ['semana', 'mes', 'nao'] as const;

/** Veio no corpo: o que não veio fica como está (V16), e o nulo não passa por "não veio". */
const veio = (_: unknown, valor: unknown) => valor !== undefined;

export class AjustesDto {
  @ValidateIf(veio)
  @IsBoolean({ message: 'avisarTrava: ligado ou desligado.' })
  avisarTrava?: boolean;

  @ValidateIf(veio)
  @IsBoolean({ message: 'avisarNaoCombina: ligado ou desligado.' })
  avisarNaoCombina?: boolean;

  /** Nulo = não lembrar. */
  @IsOptional()
  @IsIn([...LEMBRAR_CONTADOR], { message: 'lembrarContadorDias: 3, 5 ou nulo (não lembrar).' })
  lembrarContadorDias?: (typeof LEMBRAR_CONTADOR)[number] | null;

  @ValidateIf(veio)
  @IsIn([...LEMBRAR_MARCO], { message: `lembrarMarco: um destes — ${LEMBRAR_MARCO.join(', ')}.` })
  lembrarMarco?: (typeof LEMBRAR_MARCO)[number];

  @ValidateIf(veio)
  @IsBoolean({ message: 'contaDentroFora: ligado ou desligado.' })
  contaDentroFora?: boolean;
}

// ─── O que a classe não alcança: os elementos de uma lista e os códigos ──────────────────────────────────────────────────

const invalido = (message: string) => recusa(message, 'CORPO_INVALIDO');

/** Um objeto só com estes campos: o de fora volta com o nome, como na classe. */
function objetoCom(v: unknown, onde: string, campos: readonly string[]): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw invalido(`${onde}: cada um é um objeto.`);
  const fora = Object.keys(v).find((k) => !campos.includes(k));
  if (fora) throw invalido(`Campo que a tela não manda: "${onde}.${fora}".`);
  return v as Record<string, unknown>;
}

function lerVisto(o: Record<string, unknown>, onde: string): Visto {
  if (typeof o.id !== 'string' || !UUID.test(o.id)) throw invalido(`${onde}.id: o produto vem pelo id dele.`);
  if (typeof o.versao !== 'string' || !VERSAO.test(o.versao)) throw invalido(`${onde}.versao: a que a tela mostrou.`);
  return { id: o.id.toLowerCase(), versao: o.versao };
}

function semRepetir<T extends Visto>(l: T[], onde: string): T[] {
  if (new Set(l.map((v) => v.id)).size !== l.length) throw invalido(`${onde}: o mesmo produto veio duas vezes.`);
  return l;
}

/** Os produtos que a tela mostrou, cada um com a versão que a pessoa viu. */
export const lerVistos = (itens: unknown[]): Visto[] =>
  semRepetir(itens.map((i) => lerVisto(objetoCom(i, 'itens', ['id', 'versao']), 'itens')), 'itens');

/** Os quatro códigos que a tela mostrou, todos presentes: o em branco vem nulo. */
export function lerCodigosVistos(v: unknown): Codigos {
  const o = objetoCom(v, 'de', CHAVES_DOS_CAMPOS);
  for (const c of CHAVES_DOS_CAMPOS)
    if (!(c in o) || (o[c] !== null && (typeof o[c] !== 'string' || (o[c] as string).length > 40)))
      throw invalido(`de.${c}: o código que a tela mostrou, ou nulo.`);
  return codigosDoCadastro(o as Codigos);
}

const FORMATO: Record<CampoFiscal, { vale: (v: string) => boolean; como: string }> = {
  ncm: { vale: (v) => /^\d{8}$/.test(v), como: 'os 8 números' },
  cfop: { vale: (v) => /^5\d{3}$/.test(v), como: '4 números, começando com 5' },
  csosn: { vale: (v) => /^\d{3}$/.test(v), como: '3 números' },
  cClassTrib: { vale: (v) => (CCLASSTRIB_ACEITOS as readonly string[]).includes(v), como: CCLASSTRIB_ACEITOS.join(' ou ') },
};

/** Os códigos novos, só os que mudam. O NCM pode vir com os pontos; é gravado só com os números. */
export function lerCodigosNovos(v: unknown, onde: string): Partial<Record<CampoFiscal, string>> {
  const o = objetoCom(v, onde, CHAVES_DOS_CAMPOS);
  const novos: Partial<Record<CampoFiscal, string>> = {};
  for (const { chave, rotulo } of CAMPOS) {
    if (!(chave in o)) continue;
    const cru = typeof o[chave] === 'string' ? (o[chave] as string).trim() : '';
    const valor = chave === 'ncm' ? cru.replace(/[.\s]/g, '') : cru;
    if (!FORMATO[chave].vale(valor)) throw recusa(`${rotulo}: ${FORMATO[chave].como}.`, 'CODIGO_INVALIDO', { campo: chave });
    novos[chave] = valor;
  }
  if (!Object.keys(novos).length) throw invalido(`${onde}: diga ao menos um código.`);
  return novos;
}

export type RespostaDoProduto = Visto & {
  resposta: Resposta;
  /** Só em "outro": os códigos que ele deu. */
  codigos: Partial<Record<CampoFiscal, string>> | null;
  observacao: string | null;
};

export const lerRespostas = (respostas: unknown[]): RespostaDoProduto[] =>
  semRepetir(
    respostas.map((r) => {
      const o = objetoCom(r, 'respostas', ['id', 'versao', 'resposta', 'codigos', 'observacao']);
      const visto = lerVisto(o, 'respostas');
      const resposta = o.resposta as Resposta;
      if (!RESPOSTAS.includes(resposta)) throw invalido(`respostas.resposta: uma destas — ${RESPOSTAS.join(', ')}.`);
      if ((resposta === 'outro') !== (o.codigos !== undefined && o.codigos !== null))
        throw invalido('respostas.codigos: só com a resposta "outro", com os códigos que ele deu.');
      const obs = o.observacao ?? '';
      if (typeof obs !== 'string' || obs.length > 500) throw invalido('respostas.observacao: até 500 letras.');
      return {
        ...visto, resposta, codigos: resposta === 'outro' ? lerCodigosNovos(o.codigos, 'respostas.codigos') : null, observacao: obs.trim() || null,
      };
    }),
    'respostas',
  );

/** O dia existe no calendário e não é depois de hoje. */
export function lerDiaDaResposta(dia: string, hoje: string): string {
  if (!ehDia(dia)) throw invalido('respondidoEm: este dia não existe.');
  if (dia > hoje) throw recusa('O dia da resposta não pode ser depois de hoje.', 'DIA_DEPOIS_DE_HOJE');
  return dia;
}

/** O N do `enviar N`. */
export function lerConfirmacao(texto: string): number {
  const n = /^\s*enviar\s+(\d{1,4})\s*$/i.exec(texto)?.[1];
  if (!n) throw recusa('Para continuar, digite "enviar" e o número de produtos.', 'CONFIRMACAO_INVALIDA');
  return Number(n);
}
