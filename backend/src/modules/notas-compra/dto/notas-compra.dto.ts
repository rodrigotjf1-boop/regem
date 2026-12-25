import { ArrayMaxSize, ArrayMinSize, Equals, IsArray, IsIn, IsOptional, IsString, IsUUID, Length, Matches, MaxLength } from 'class-validator';
import { RESPOSTAS_DA_TELA } from '../notas-compra.regras';

// AS PORTAS DAS NOTAS DE COMPRA (fases N1 e N2) — V100 e V158: o corpo e a consulta chegam crus e são conferidos pela classe com
// `forbidNonWhitelisted` (`lerPelaPorta`, `convocacao/dto/oferta.dto.ts`); campo de fora = 400 com o nome, nada lido nem gravado.
// Quem manda cada campo é a tela de Estoque › Notas de compra (`frontend/src/components/estoque/notas-compra-secao.tsx` e as peças
// dela), pelo protótipo `mockups/regem-notas-de-compra-sefaz.html`.
//
// | Rota                                              | Quem manda (a tela)                    | Campo          | Regra                       |
// |---------------------------------------------------|----------------------------------------|----------------|-----------------------------|
// | GET  /notas-compra (consulta)                     | a lista                                | situacao?      | as 7 situações              |
// |                                                   |                                        | busca?         | texto até 80                |
// |                                                   |                                        | unidadeId?     | uuid                        |
// |                                                   |                                        | periodo?       | 7, 30, 90 ou mes (no dia da loja) |
// |                                                   |                                        | de?, ate?      | AAAA-MM-DD (não com periodo)|
// |                                                   |                                        | pagina?        | 1 a 9999                    |
// | POST /notas-compra/lojas/:unidadeId/ligar         | "Ligar" (passo 3, as lojas)            | soORegemBusca  | true (NS-6: o contador antes)|
// | POST /notas-compra/ciencia/autorizar              | "Ligar" (passo 4, a Ciência)           | pin            | o PIN de aprovação          |
// | POST /notas-compra/:id/responder                  | o diálogo de cada resposta             | resposta       | a Ciência e as 3 respostas  |
// |                                                   |                                        | justificativa? | 15 a 255 (só "não realizada")|
// |                                                   |                                        | motivo?        | 5 a 255 (só "não conheço")  |
// |                                                   |                                        | pin            | o PIN de aprovação          |
// | POST /notas-compra/:id/anotar                     | a gaveta do gerente: "Chegou, contei   | anotacao       | chegou ou faltou            |
// |                                                   | errado" e "Não chegou" (NS-5)          | versao         | a que a tela mostrou (V141) |
// | POST /notas-compra/:id/avisar-presidente          | a gaveta do gerente: "Avisar o         | —              | sem corpo                   |
// |                                                   | presidente" (NS-3)                     |                |                             |
// | POST /notas-compra/confirmar-lote                 | "Confirmar as que bateram" (NS-4)      | notas          | 1 a 50 { id, versao }       |
// |                                                   |                                        | pin            | o PIN de aprovação          |
// | POST /notas-compra/buscar-pela-chave              | "Buscar pela chave" (NS-10)            | chave          | 44 posições (com a máscara) |
// |                                                   |                                        | unidadeId?     | uuid                        |

export const SITUACOES_DA_LISTA = ['todas', 'casou', 'diferenca', 'sem_pedido', 'desconhecido', 'prazo_chegando', 'respondidas'] as const;
export type SituacaoDaLista = (typeof SITUACOES_DA_LISTA)[number];
export const PERIODOS_DA_LISTA = ['7', '30', '90', 'mes'] as const;
export type PeriodoDaLista = (typeof PERIODOS_DA_LISTA)[number];
/** Quantas notas a confirmação em lote leva de uma vez (o tempo da SEFAZ: cada uma é um evento). */
export const MAX_NOTAS_DO_LOTE = 50;

const DIA = /^20\d{2}-\d{2}-\d{2}$/;

export class ListarNotasDto {
  @IsOptional()
  @IsIn(SITUACOES_DA_LISTA as unknown as string[], { message: `situacao: uma destas — ${SITUACOES_DA_LISTA.join(', ')}.` })
  situacao?: SituacaoDaLista;

  @IsOptional()
  @IsString({ message: 'busca: texto.' })
  @MaxLength(80, { message: 'busca: até 80 letras.' })
  busca?: string;

  @IsOptional()
  @IsUUID('loose', { message: 'unidadeId: a loja vem pelo id dela.' })
  unidadeId?: string;

  @IsOptional()
  @IsIn(PERIODOS_DA_LISTA as unknown as string[], { message: `periodo: um destes — ${PERIODOS_DA_LISTA.join(', ')}.` })
  periodo?: PeriodoDaLista;

  @IsOptional()
  @Matches(DIA, { message: 'de: um dia no formato AAAA-MM-DD.' })
  de?: string;

  @IsOptional()
  @Matches(DIA, { message: 'ate: um dia no formato AAAA-MM-DD.' })
  ate?: string;

  @IsOptional()
  @Matches(/^[1-9]\d{0,3}$/, { message: 'pagina: um número de 1 a 9999.' })
  pagina?: string;
}

export class LigarLojaDto {
  @Equals(true, { message: 'soORegemBusca: confirme que só o Regem busca as notas deste CNPJ (se o contador busca, combinem um só).' })
  soORegemBusca!: true;
}

export class AutorizarCienciaDto {
  @IsString({ message: 'pin: o PIN de aprovação.' })
  @MaxLength(12, { message: 'pin: o PIN de aprovação.' })
  pin!: string;
}

export class ResponderNotaDto {
  @IsIn(RESPOSTAS_DA_TELA as unknown as string[], { message: `resposta: uma destas — ${RESPOSTAS_DA_TELA.join(', ')}.` })
  resposta!: (typeof RESPOSTAS_DA_TELA)[number];

  @IsOptional()
  @IsString({ message: 'justificativa: texto.' })
  @Length(15, 255, { message: 'justificativa: de 15 a 255 letras.' })
  justificativa?: string;

  /** O motivo do "Não conheço esta compra": fica no Regem, junto da resposta; não vai à SEFAZ (o evento não tem esse campo). */
  @IsOptional()
  @IsString({ message: 'motivo: texto.' })
  @Length(5, 255, { message: 'motivo: de 5 a 255 letras.' })
  motivo?: string;

  @IsString({ message: 'pin: o PIN de aprovação.' })
  @MaxLength(12, { message: 'pin: o PIN de aprovação.' })
  pin!: string;
}

/** O que a loja diz da nota que cobra mais do que chegou (NS-5): fica no Regem, sem PIN; nada vai à SEFAZ. */
export class AnotarNaNotaDto {
  @IsIn(['chegou', 'faltou'], { message: 'anotacao: "chegou" ou "faltou".' })
  anotacao!: 'chegou' | 'faltou';

  @Matches(/^\d{1,20}$/, { message: 'versao: a versão da nota que a tela mostrou.' })
  versao!: string;
}

/**
 * A confirmação em lote (NS-4): as notas que a pessoa viu na lista, cada uma com a versão que ela viu (V141), e um PIN só. Os
 * elementos da lista são conferidos um a um pelo serviço (`lerNotasDoLote`): só `id` (uuid) e `versao` (números), nada mais.
 */
export class ConfirmarLoteDto {
  @IsArray({ message: 'notas: a lista das notas a confirmar.' })
  @ArrayMinSize(1, { message: 'notas: escolha ao menos uma nota.' })
  @ArrayMaxSize(MAX_NOTAS_DO_LOTE, { message: `notas: até ${MAX_NOTAS_DO_LOTE} de uma vez.` })
  notas!: unknown[];

  @IsString({ message: 'pin: o PIN de aprovação.' })
  @MaxLength(12, { message: 'pin: o PIN de aprovação.' })
  pin!: string;
}

export class BuscarPelaChaveDto {
  @IsString({ message: 'chave: a chave de acesso da nota.' })
  @MaxLength(80, { message: 'chave: a chave de acesso tem 44 posições.' })
  chave!: string;

  @IsOptional()
  @IsUUID('loose', { message: 'unidadeId: a loja vem pelo id dela.' })
  unidadeId?: string;
}
