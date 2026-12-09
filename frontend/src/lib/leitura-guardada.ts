// A RELEITURA QUE FALHA NÃO APAGA O QUE JÁ ESTAVA NA TELA (INT-R1-92, auditoria de Integrações R1, 09/12/2026; V37, LIC-852:
// falha de passagem guarda, recusa invalida). Em Configurações › Aplicativos conectados, revogar o acesso A e ver a releitura
// falhar trocava a página inteira pelo erro — sumia também o B, que seguia ativo. Na grade de Delivery › Configurações ›
// Integrações, a releitura da janela do DMS Graph ou do Orzuni que falhava fazia o cartão sumir, sem aviso nem "Tentar de
// novo": a falha passageira ficava com a cara de "o recurso não está liberado". Regras puras (sem React e sem import),
// conferidas por `npm run check:integracoes`.

/** O status da falha (o do `ApiError`); `null` = não veio do servidor (sem rede, erro de código). */
export function statusDaFalha(e: unknown): number | null {
  const s = (e as { status?: unknown } | null)?.status;
  return typeof s === 'number' ? s : null;
}

/** Falha de PASSAGEM (vale guardar a última leitura boa): sem rede, 408, 429 e 5xx. O resto do 4xx é recusa. */
export function ehDePassagem(status: number | null): boolean {
  return status === null || status === 0 || status === 408 || status === 429 || status >= 500;
}

/**
 * A lista de Aplicativos conectados depois de uma leitura que falhou:
 *  • `sessao` (401): a sessão terminou — o app leva ao login; nada muda aqui;
 *  • `sem_acesso` (403) e `so_nuvem` (404): RECUSA — o que estava na tela deixa de valer;
 *  • `guarda`: falha de passagem com uma lista boa já lida — fica a lista, com o aviso e "Tentar de novo";
 *  • `erro`: sem lista boa (ou outra recusa) — a página do erro, com "Tentar de novo".
 */
export function listaDepoisDaFalha(status: number | null, temListaBoa: boolean): 'sessao' | 'sem_acesso' | 'so_nuvem' | 'guarda' | 'erro' {
  if (status === 401) return 'sessao';
  if (status === 403) return 'sem_acesso';
  if (status === 404) return 'so_nuvem';
  return ehDePassagem(status) && temListaBoa ? 'guarda' : 'erro';
}

/**
 * Os acessos que mudaram nesta tela (revogar, revogar em todas as lojas, parar de receber) e cuja releitura falhou: a lista
 * guardada ainda os mostra como antes, então ficam "a conferir" (sem as ações) até uma leitura dar certo. `acessoId` nulo =
 * todos os acessos ativos do aplicativo.
 */
export function idsAConferir(app: { acessos: { id: string; ativo: boolean }[] }, acessoId: string | null): string[] {
  if (acessoId) return [acessoId];
  return app.acessos.filter((a) => a.ativo).map((a) => a.id);
}

/**
 * O cartão de um recurso liberado por empresa (DMS Graph, Orzuni) na grade das integrações. `liberado` = o da última situação
 * boa (`null` = nunca lida); `falha` = a da leitura mais recente (`null` = deu certo ou ainda lendo); `aConferir` = uma mudança
 * feita nesta tela (ligar, desligar, informar o CNPJ) e a releitura dela falhou. O cartão SOME só quando o servidor diz que o
 * recurso não está liberado (`liberado` falso) ou recusa (403/404).
 *  • `nada`: lendo pela primeira vez, recusado ou não liberado;
 *  • `nao_lido`: a primeira leitura falhou — o cartão diz que não deu para ler, com "Tentar de novo";
 *  • `cartao`: a situação; `aviso` = `desatualizado` (a releitura falhou, vale a última) ou `a_conferir` (mudou e não foi relida).
 */
export function cartaoDoRecurso(
  liberado: boolean | null,
  falha: { recusada: boolean } | null,
  aConferir = false,
): { mostra: 'nada' | 'nao_lido' | 'cartao'; aviso: null | 'desatualizado' | 'a_conferir' } {
  if (falha?.recusada) return { mostra: 'nada', aviso: null };
  if (liberado === null) return { mostra: falha ? 'nao_lido' : 'nada', aviso: null };
  if (!liberado) return { mostra: 'nada', aviso: null };
  return { mostra: 'cartao', aviso: !falha ? null : aConferir ? 'a_conferir' : 'desatualizado' };
}

/** A frase do aviso do cartão e da janela (o mesmo texto nos dois). */
export function fraseDoAviso(aviso: 'desatualizado' | 'a_conferir', nome: string): string {
  return aviso === 'a_conferir'
    ? `A mudança foi feita, mas não deu para reler a situação do ${nome}. O que aparece é a leitura de antes da mudança — confira com "Tentar de novo".`
    : `Não deu para atualizar a situação do ${nome} agora. O que aparece é a última leitura.`;
}
