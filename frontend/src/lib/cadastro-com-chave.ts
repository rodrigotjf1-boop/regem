// O CADASTRO QUE NÃO SE DUPLICA QUANDO A RESPOSTA SE PERDE — EDGE-R1-130 (auditoria do Edge, PDF 345cb252, 07/12/2026; V149).
//
// Configurações › Equipamentos › "Novo equipamento": o servidor gravava e a resposta se perdia (rede da loja, aba que dormiu); o
// formulário mostrava o erro e liberava "Cadastrar equipamento"; a pessoa mandava os MESMOS valores e nasciam dois terminais
// ativos. Agora o envio leva a CHAVE da tentativa (`intencao-pendente.ts`: a mesma até a resposta chegar, também depois de
// recarregar, presa à pessoa e à loja): o reenvio com o mesmo conteúdo leva a mesma chave e o servidor devolve o que a 1ª fez (o
// equipamento e o token). Outro conteúdo é outra tentativa (chave nova) — dois equipamentos de verdade com o mesmo nome seguem
// sendo dois. Só a RESPOSTA libera a chave (o 4xx que decidiu também; sem resposta, 5xx, 429 e afins, a chave fica).

import { chaveDaIntencao, liberarIntencao, respostaDecidiu, type Armazem } from './intencao-pendente';

/** O nome fixo das tentativas de cadastro de equipamento na sessão da aba (o formulário e o "Novo PC com impressora"). */
export const TENTATIVA_DE_CADASTRO_DE_EQUIPAMENTO = 'equipamento-novo';

/** As recusas do servidor que dizem "este cadastro já foi feito" (a chave achou o gravado): a lista da tela está velha. */
export const CADASTRO_JA_FEITO = ['EQUIPAMENTO_JA_CADASTRADO', 'EQUIPAMENTO_REVOGADO'] as const;
export const ehCadastroJaFeito = (erro: unknown): boolean =>
  (CADASTRO_JA_FEITO as readonly string[]).includes(String((erro as { code?: unknown } | null)?.code ?? ''));

/**
 * Envia o cadastro com a chave da tentativa: a chave sai ANTES do envio (e já fica guardada); a resposta libera; o erro libera
 * só se for uma resposta que decidiu (`respostaDecidiu`). O erro sobe como veio.
 */
export async function enviarComChave<T>(o: {
  armazem: Armazem | null;
  tentativa: string;
  dono: string;
  corpo: Record<string, unknown>;
  novaChave: () => string;
  enviar: (corpoComChave: Record<string, unknown>) => Promise<T>;
}): Promise<T> {
  const chave = chaveDaIntencao(o.armazem, o.tentativa, o.dono, o.corpo, o.novaChave);
  try {
    const r = await o.enviar({ ...o.corpo, chave });
    liberarIntencao(o.armazem, o.tentativa, chave);
    return r;
  } catch (e) {
    if (respostaDecidiu(e)) liberarIntencao(o.armazem, o.tentativa, chave);
    throw e;
  }
}
