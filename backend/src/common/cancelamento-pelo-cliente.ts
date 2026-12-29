/* eslint-disable @typescript-eslint/no-explicit-any */
import { sql } from 'drizzle-orm';
import { SEM_LOGISTICA_DO_CANAL } from '../modules/entregador/modo-entrega';

// O CLIENTE CANCELA PELO ATENDENTE (C12 da Q3 do `docs/plano-atendente-qualidade.md`; protótipo aprovado pelo dono em
// 30/11/2026 com as correções — `mockups/regem-cancelamento-pelo-cliente.html`). A regra aprovada em 29/11 ("sozinho antes do
// preparo") esbarrou num dado: o "iniciar" do KDS foi marcado em 3 de 3.356 cartões em 30 dias — o Regem não sabe quando o
// preparo começa. O dono definiu pela SITUAÇÃO do pedido e por um ajuste ligado de fábrica (`robo_config.cliente_cancela`,
// mig 529):
//   • em análise ou em produção HÁ ATÉ 20 MINUTOS, com o ajuste ligado → o atendente cancela (depois do "Sim, cancelar"), pelo
//     serviço do sistema, com o estorno do Pix pela rotina de sempre e a cozinha avisada "cancelado pelo cliente". Os 20 minutos
//     são regra do dono, de 29/12/2026: "até uns 20 min depois e ainda estar em produção. depois disso só o atendimento";
//   • em produção há mais de 20 minutos, pronto (a comida está feita — CP-3) ou com o ajuste desligado → a cozinha SEGURA o pedido (a trava da mig 517, com o
//     "quer" = QUER_CANCELAR e sem prazo de verdade — CP-4) e o caso vai urgente para a equipe, que cancela ou segue;
//   • em rota → o atendente diz que já saiu, quem leva e a previsão; o "não vou receber" avisa o entregador (aguardar a loja)
//     e vai urgente para a equipe. Cancelado depois, o entregador recebe "desconsidere e siga para a próxima entrega" (ou
//     "volte à loja", se não houver outra na saída) — correção do dono.

/**
 * O "quer" da trava que segura o pedido porque o cliente pediu o cancelamento. A trava é a da mig 517 (sobe e desce pelo
 * sincronismo pela linha inteira): marcá-la pelo texto, e não por uma coluna nova, vale também no servidor da loja de versão
 * anterior — ele mostra "o cliente quer: Cancelar o pedido" na faixa de sempre e segura o pedido do mesmo jeito.
 */
export const QUER_CANCELAR = 'Cancelar o pedido';
export const ehTravaDeCancelar = (quer: unknown): boolean => String(quer ?? '').trim() === QUER_CANCELAR;

/** CP-4: "sem prazo" — a pausa fica até a equipe decidir; o prazo da trava só existe porque a coluna é obrigatória. */
export const HORAS_DA_PAUSA_DE_CANCELAR = 12;

/** O que o atendente faz com o pedido que o cliente quer cancelar. */
export type CaminhoDoCancelamento = 'cancela' | 'pausa' | 'rota' | 'encerrado';

/** Até quantos minutos depois de entrar em produção o cliente cancela sozinho (regra do dono, 29/12/2026). */
export const MINUTOS_QUE_O_CLIENTE_CANCELA = 20;

/**
 * Desde quando o pedido está com a cozinha: a hora em que entrou em produção; sem ela, a do pedido (o que a loja aceitou sem
 * sinal ainda está "em análise" aqui). O que espera o Pix não está com a cozinha: null, sem prazo.
 */
export function naCozinhaDesde(ped: { confirmadoEm?: unknown; criadoEm?: unknown }, esperandoOPix = false): Date | null {
  const quando = ped.confirmadoEm ?? (esperandoOPix ? null : ped.criadoEm);
  const d = quando == null ? null : new Date(quando as string | Date);
  return d && !Number.isNaN(d.getTime()) ? d : null;
}

/** Passou dos 20 minutos? Aos 20 em ponto o cliente ainda cancela. */
export const passouDaHoraDeCancelar = (desde: Date | null, agora: Date = new Date()): boolean =>
  !!desde && agora.getTime() - desde.getTime() > MINUTOS_QUE_O_CLIENTE_CANCELA * 60_000;

/**
 * A decisão pela situação do pedido, pelo tempo na cozinha e pelo ajuste (o fluxo do dono). `encerrado` = entregue, concluído ou
 * já cancelado: não há o que cancelar por aqui.
 */
export function caminhoDoCancelamento(
  status: unknown,
  tipo: unknown,
  clienteCancela: boolean,
  desde: Date | null = null,
  agora: Date = new Date(),
): CaminhoDoCancelamento {
  const s = String(status ?? '');
  if (['entregue', 'concluido', 'cancelado'].includes(s)) return 'encerrado';
  if (s === 'despachado' && String(tipo ?? '') !== 'retirada') return 'rota';
  if (s === 'pronto' || s === 'despachado') return 'pausa'; // pronto (CP-3); retirada "despachada" = na mão da loja
  if (['novo', 'confirmado'].includes(s)) return clienteCancela && !passouDaHoraDeCancelar(desde, agora) ? 'cancela' : 'pausa';
  return 'pausa'; // situação que o atendente não conhece: a equipe decide
}

/** As situações em que o atendente pode cancelar sozinho — a gravação confere de novo (o pronto que chega no meio vence). */
export const SITUACOES_QUE_O_CLIENTE_CANCELA = ['novo', 'confirmado'] as const;

/** O começo do motivo do cancelamento pelo WhatsApp. As contas do atendente procuram por ele: o que a pessoa escreveu vem depois. */
export const CANCELADO_PELO_CLIENTE = 'Cancelado pelo cliente (WhatsApp)';

/** O motivo gravado no pedido (aparece no painel, no relatório e no aviso do KDS). */
export function motivoDoCancelamentoPeloCliente(dito: unknown): string {
  const t = String(dito ?? '').replace(/\s+/g, ' ').trim().slice(0, 140);
  return t ? `${CANCELADO_PELO_CLIENTE}: ${t}` : CANCELADO_PELO_CLIENTE;
}
export const ehCanceladoPeloCliente = (motivo: unknown): boolean => /^cancelado pelo cliente\b/i.test(String(motivo ?? '').trim());

/** O motivo PARA A TRILHA, que não se apaga: do cancelamento pelo WhatsApp vai o fato, e as palavras da pessoa ficam no pedido. */
export const motivoDoCancelamentoNaTrilha = <T>(motivo: T): T | string => (String(motivo ?? '').startsWith(CANCELADO_PELO_CLIENTE) ? CANCELADO_PELO_CLIENTE : motivo);

/**
 * "Seguir com o pedido" (CP-5): a equipe não cancelou — o cliente recebe a mensagem que ela escreveu no "Liberar o pedido"
 * (o motivo, até 200 letras). Sem mensagem, a frase padrão.
 */
export function textoDoSeguirComOPedido(numero: unknown, mensagemDaEquipe: unknown): string {
  const n = String(numero ?? '').replace(/^#/, '').trim();
  const m = String(mensagemDaEquipe ?? '').replace(/\s+/g, ' ').trim();
  const ref = n ? ` nº ${n}` : '';
  return m
    ? `Sobre o cancelamento do seu pedido${ref}: ${m}`
    : `A loja não conseguiu cancelar o seu pedido${ref}: ele segue para você. Se precisar, fale com a gente por aqui.`;
}

// ─── os avisos ao entregador (origem "atendimento", motivo "outro": a 391 só aceita os cinco motivos — trocar a regra do
// banco pelo MCP seria apagá-la; o rótulo sai do começo do texto, `rotuloDoAvisoPeloTexto`) ───

const COMECO_NAO_VAI_RECEBER = 'O cliente disse pelo WhatsApp que não vai receber';
const COMECO_PEDIDO_CANCELADO = 'Pedido cancelado';

/** "Não vou receber" (em rota): segurar e aguardar a loja — correção do dono ("se estiver em tratativas, pede o aguardo"). */
export function textoDoNaoVaiReceber(numero: unknown): string {
  const n = String(numero ?? '').replace(/^#/, '').trim();
  return `${COMECO_NAO_VAI_RECEBER} o pedido${n ? ` #${n}` : ''} e pediu o cancelamento. Segure o pedido e aguarde a loja decidir antes de seguir.`;
}

/** Cancelado com ele na rua: desconsiderar e seguir para a próxima entrega, ou voltar à loja (correção do dono). */
export function textoDoPedidoCanceladoAoEntregador(numero: unknown, temOutraEntrega: boolean): string {
  const n = String(numero ?? '').replace(/^#/, '').trim();
  return `${COMECO_PEDIDO_CANCELADO}${n ? ` #${n}` : ''}: desconsidere este pedido e ${temOutraEntrega ? 'siga para a próxima entrega' : 'volte à loja'}.`;
}

const COMECO_RECADO_DO_CLIENTE = 'Recado do cliente';

/**
 * C9 (RE-7, protótipo `mockups/regem-retirada-entrega.html`): a observação que o cliente pede DEPOIS que o pedido saiu vai ao
 * app do entregador como recado — "Recado do cliente do pedido #57: não buzinar".
 */
export function textoDoRecadoDoCliente(numero: unknown, recado: string): string {
  const n = String(numero ?? '').replace(/^#/, '').trim();
  return `${COMECO_RECADO_DO_CLIENTE}${n ? ` do pedido #${n}` : ''}: ${recado}`;
}

/** O rótulo dos avisos acima (app e Atendimento); outro texto = null (vale o rótulo do motivo). */
export function rotuloDoAvisoPeloTexto(texto: unknown): string | null {
  const t = String(texto ?? '');
  if (t.startsWith(COMECO_NAO_VAI_RECEBER)) return 'Cliente não vai receber';
  if (t.startsWith(COMECO_PEDIDO_CANCELADO)) return 'Pedido cancelado';
  if (t.startsWith(COMECO_RECADO_DO_CLIENTE)) return 'Recado do cliente';
  return null;
}

/**
 * O aviso "pedido cancelado" ao entregador da LOJA que estava com o pedido numa saída (o `pedido.cancelado` de qualquer
 * caminho). "Siga para a próxima" quando há outra parada ainda por entregar na mesma saída; senão, "volte à loja". Uma vez
 * por pedido (o mesmo texto aberto não repete). Só a nuvem tem a tabela (mig 391): no servidor da loja não faz nada. Nunca
 * rejeita (V3). Devolve se avisou.
 */
export async function avisarEntregadorDoCancelado(db: any, tenantId: string, pedidoId: string): Promise<boolean> {
  try {
    const r: any = await db.execute(sql`
      with p as (
        select pe.id, pe.tenant_id, pe.entregador_id, pe.saida_id, coalesce(pe.display_id, pe.numero::text) as numero
          from pedido_externo pe
         where pe.tenant_id = ${tenantId}::uuid and pe.id = ${pedidoId}::uuid and pe.status = 'cancelado'
           and pe.entregador_id is not null and pe.saida_id is not null and pe.despachado_em is not null
           and pe.tipo <> 'retirada' and ${SEM_LOGISTICA_DO_CANAL}
      ), outra as (
        select exists (select 1 from pedido_externo o, p
                        where o.tenant_id = p.tenant_id and o.saida_id = p.saida_id and o.id <> p.id
                          and o.status not in ('entregue', 'concluido', 'cancelado')) as tem
      )
      insert into entregador_aviso (tenant_id, pedido_id, colaborador_id, origem, motivo, texto)
      select p.tenant_id, p.id, p.entregador_id, 'atendimento', 'outro',
             case when (select tem from outra)
                  then ${COMECO_PEDIDO_CANCELADO} || ' #' || regexp_replace(coalesce(p.numero, ''), '^#', '') || ': desconsidere este pedido e siga para a próxima entrega.'
                  else ${COMECO_PEDIDO_CANCELADO} || ' #' || regexp_replace(coalesce(p.numero, ''), '^#', '') || ': desconsidere este pedido e volte à loja.' end
        from p
       where not exists (select 1 from entregador_aviso a
                          where a.pedido_id = p.id and a.motivo = 'outro' and a.texto like ${COMECO_PEDIDO_CANCELADO + '%'})
      returning id`);
    return (r?.rows ?? r ?? []).length > 0;
  } catch {
    return false; // sem a tabela (servidor da loja) ou falha: o roteiro anda do mesmo jeito
  }
}
