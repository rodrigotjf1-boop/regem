import type { SemPronto } from '../../common/pelo-mister';
import { ehDia } from '../../common/regras-escala';
import { horaDita } from '../dados-da-loja/ditado-na-conversa';
import { escrito, umDe } from '../manutencao-nuvem/mister/ditado-da-manutencao';
import { ASSUNTOS_DAS_CAMERAS, ASSUNTOS_DAS_FOTOS, ASSUNTOS_DO_CAIXA } from './camera.nomes';
import { junta } from './contas-das-fotos';

// A PERGUNTA SOBRE A CONFERÊNCIA (OL4) — sem banco. A mesma consulta serve às fotos, às câmeras e ao caixa, e quem não é o presidente não fica sabendo que
// a do caixa existe: o assunto dela tem, para ele, a resposta de um assunto que ninguém inventou.

type Assunto = (typeof ASSUNTOS_DAS_FOTOS)[number] | (typeof ASSUNTOS_DO_CAIXA)[number] | (typeof ASSUNTOS_DAS_CAMERAS)[number];
export interface PerguntaDaConferencia {
  assunto: Assunto;
  /** O prato, a tarefa, a câmera ou o caixa, com as palavras da pessoa. */
  qual: string;
  dia: string | null;
  hora: string | null;
}
/** O que existe para quem pergunta: as fotos, com a chave delas; o caixa, com a dele e só para o presidente; as câmeras, com a chave do caixa. */
export interface OQueTem {
  fotos: boolean;
  caixa: boolean;
  cameras: boolean;
}

export const AINDA_NAO_DISPONIVEL: SemPronto = { erro: 'A conferência pela foto ainda não está disponível neste servidor.' };

export function lerPergunta(pedido: Record<string, unknown>, tem: OQueTem): PerguntaDaConferencia | SemPronto {
  const assuntos: Assunto[] = [...(tem.fotos ? ASSUNTOS_DAS_FOTOS : []), ...(tem.caixa ? ASSUNTOS_DO_CAIXA : []), ...(tem.cameras ? ASSUNTOS_DAS_CAMERAS : [])];
  if (!assuntos.length) return AINDA_NAO_DISPONIVEL;
  const dito = escrito(pedido.assuntoDaConferencia, 40);
  const assunto = dito ? umDe(assuntos, dito) : assuntos[0];
  if (!assunto) return { erro: `Este assunto não existe nesta consulta. O que há aqui: ${junta(assuntos)}.` };
  const pergunta: PerguntaDaConferencia = { assunto, qual: escrito(pedido.qual, 80), dia: null, hora: null };
  if (!tem.caixa) return pergunta;
  const dia = escrito(pedido.dia, 20);
  const hora = horaDita(pedido.hora);
  if (dia && !ehDia(dia)) return { erro: 'Esse dia não existe. Confirme com a pessoa e mande como AAAA-MM-DD.' };
  if (hora === 'invalida') return { erro: 'Essa hora não existe. Confirme com a pessoa e mande como HH:MM.' };
  return { ...pergunta, dia: dia || null, hora };
}
