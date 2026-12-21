import { ApiError, getColaboradorDaSessao, getUnidadeAtual } from '@/lib/api';
import { MUDOU_A_PREVIA } from '@/lib/api-conta-do-dia';
import { chaveDaIntencao, donoDaIntencao, liberarIntencao, respostaDecidiu, sessaoDoNavegador } from '@/lib/intencao-pendente';
import { uuid } from '@/lib/uuid';

// A CHAVE DA TENTATIVA DO PAGAMENTO E DA CORREÇÃO (V149): o reenvio do mesmo lançamento leva a mesma chave, e o servidor devolve
// o que a 1ª gravou em vez de lançar de novo. Ela fica guardada nesta aba antes do envio (também depois de recarregar, pelo
// `intencao-pendente.ts`) e só muda quando um campo muda: outra hora ou outro arquivo. O INSS que mudou no meio
// (`CONTA_INSS_MUDOU`) não é um campo, e a chave continua.

/** O arquivo pelo que não identifica ninguém (o nome dele não se guarda). */
const doArquivo = (f: File | null | undefined) => (f ? `${f.size}-${f.lastModified}-${f.type}` : null);

export async function lancarComChave<T>(
  tipo: 'conta-pagamento' | 'conta-correcao',
  campos: { convocacaoId: string; pagoEm?: string; arquivo?: File | null; motivo?: string; lancamentoVistoId?: string },
  enviar: (chave: string) => Promise<T>,
): Promise<T> {
  const armazem = sessaoDoNavegador();
  const dono = donoDaIntencao(getColaboradorDaSessao(), getUnidadeAtual());
  const chave = chaveDaIntencao(armazem, tipo, dono, { ...campos, arquivo: doArquivo(campos.arquivo) }, uuid);
  try {
    const r = await enviar(chave);
    liberarIntencao(armazem, tipo, chave);
    return r;
  } catch (e) {
    if (respostaDecidiu(e) && !(e instanceof ApiError && MUDOU_A_PREVIA.includes(String(e.code)))) liberarIntencao(armazem, tipo, chave);
    throw e;
  }
}
