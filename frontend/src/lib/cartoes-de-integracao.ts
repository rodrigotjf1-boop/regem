// OS CARTÕES DE Delivery › Configurações › Integrações (auditoria de Integrações, rodada 2 — 04/12/2026). Regras puras
// (sem React e sem import), conferidas por `npm run check:integracoes`.

/* eslint-disable @typescript-eslint/no-explicit-any */

/** A integração como a lista (`GET /delivery/integracoes`) devolve — só o que os cartões leem. */
export type IntegracaoDaLista = {
  canal: string;
  ativo?: boolean;
  unidadeId?: string | null;
  merchantId?: string | null;
  temToken?: boolean;
  pedidoStatus?: string | null;
};

/** Já existe a ligação deste canal (a linha da integração com algo gravado), ou é a primeira vez. */
export const ligacaoExiste = (it: IntegracaoDaLista) => !!(it.unidadeId || it.merchantId || it.temToken || it.ativo);

/**
 * O corpo do "Salvar" do cartão do Cardápio Web (modo chave). Antes o cartão mandava SEMPRE `ambiente: 'producao'` (sem a
 * pessoa escolher — a ligação de testes virava produção e o cursor sumia, INT-R1-61) e a loja que a lista de lojas da tela
 * resolvesse (antes de a lista chegar, ou com ela falhando, ia nada — e o servidor gravava a loja do topo, INT-R1-64). O
 * cartão não tem campo de loja nem de ambiente: na EDIÇÃO ele não manda nenhum dos dois (o servidor mantém os gravados —
 * V16); só a ligação NOVA leva produção (a conta real da loja, como antes) e a loja escolhida para ela, se já se sabe.
 */
export function corpoDoSalvarCw(
  it: IntegracaoDaLista,
  campos: { apiKey: string; codigoLoja: string },
  lojaDaLigacaoNova: string | null,
): Record<string, unknown> {
  const corpo: Record<string, unknown> = { apiKey: campos.apiKey, codigoLoja: campos.codigoLoja };
  if (ligacaoExiste(it)) return corpo;
  return { ...corpo, ambiente: 'producao', ...(lojaDaLigacaoNova ? { unidadeId: lojaDaLigacaoNova } : {}) };
}

/**
 * O que o cartão do iFood mostra (INT-R1-67). Depois de "Desativar" dar certo, o cartão seguia "conectado" com "Desativar"
 * habilitado até alguém reabrir a tela: a situação que a ação acabou de gravar (`local`) vale até a lista relida trazer a
 * dela. `pendente_remocao` = a distribuição ainda vai tirar a loja do app.
 */
export function cartaoDoIfood(
  it: IntegracaoDaLista,
  local: string | null,
): { mostra: 'conectado' | 'pendente' | 'remocao' | 'solicitar'; podeDesativar: boolean } {
  const status = local ?? it.pedidoStatus ?? null;
  const ativo = local ? local === 'conectado' : !!it.ativo;
  if (ativo && status === 'conectado') return { mostra: 'conectado', podeDesativar: true };
  if (status === 'pendente') return { mostra: 'pendente', podeDesativar: true };
  if (status === 'pendente_remocao') return { mostra: 'remocao', podeDesativar: false };
  return { mostra: 'solicitar', podeDesativar: false };
}
