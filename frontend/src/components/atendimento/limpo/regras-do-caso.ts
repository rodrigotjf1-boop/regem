import { ehCasoDaDevolucaoPix } from '@/components/atendimento/devolucao-pix-do-caso';
import { CASO_DA_PLATAFORMA, CASO_DO_CHAT, nomeDoProblema, type CasoDaFila } from '@/lib/atendimento';
import { enderecoDoCaso } from '@/lib/endereco-do-caso';
import { SINAL_DO_PAINEL } from '@/lib/seguranca-alimentos';

/** O que aparece em cada caso: qual conversa abre, o que pede decisão e quem pode falar. São as condições de sempre, num lugar só. */
export function regrasDoCaso(c: CasoDaFila, { ponteLigada, podeResponder, semPainel }: { ponteLigada: boolean; podeResponder: boolean; semPainel: boolean }) {
  const aberto = c.situacao !== 'resolvido';
  // O chat do iFood e da 99 pela ponte: no caso que nasceu de uma mensagem no chat, sempre; na disputa e no pedido da 99, com a ponte
  // ligada (a conversa do mesmo pedido). Na fila do servidor da loja a situação da ponte não vem — só os do chat.
  const daPlataforma = c.canal === 'ifood' || c.canal === '99food';
  const comChat = daPlataforma && (CASO_DO_CHAT.has(c.tipo) || (CASO_DA_PLATAFORMA.has(c.tipo) && ponteLigada));
  const noWhatsapp = !!c.telefone && c.canal === 'whatsapp';

  const conversa = comChat
    ? ('chat' as const)
    : c.tipo === 'instagram'
      ? ('instagram' as const)
      : c.tipo === 'instagram_comentario'
        ? ('comentario' as const)
        : c.tipo === 'messenger'
          ? ('messenger' as const)
          : noWhatsapp && podeResponder // quem responde pelo WhatsApp é a gestão: a caixa de conversas confere
            ? ('whatsapp' as const)
            : null;

  // Estas três trazem o pedido, o prazo e a resposta dentro delas: o resumo, a foto e o cartão do cliente não se repetem.
  const naPlataforma =
    c.tipo === 'disputa' && c.detalhe?.disputa
      ? ('disputa' as const)
      : c.tipo === 'avaliacao' && c.detalhe?.avaliacao
        ? ('avaliacao' as const)
        : (c.tipo === 'cancelamento_99' || c.tipo === 'reembolso_99') && c.detalhe?.pedido99
          ? ('pedido99' as const)
          : null;

  // "Passei mal" (mig 637). `semPainel`: a peça está desligada ou a pessoa não alcança, e o caso fica o de sempre.
  const passouMal = !semPainel && !!c.triagem?.sinais?.some((s) => s.codigo === SINAL_DO_PAINEL);
  const cancelamento = c.tipo === 'cancelamento' && aberto;
  const retirada = c.tipo === 'retirada' && aberto && !!c.pedidoId;
  const devolucao = aberto && ehCasoDaDevolucaoPix(c);
  const endereco = c.tipo === 'mudanca' ? enderecoDoCaso(c.detalhe) : null;
  const prazoPorFora = !!c.prazoEm && aberto && !naPlataforma;

  // O nome do bloco: o do que pesa mais, quando há mais de um.
  const decisao = passouMal
    ? 'O cliente disse que passou mal'
    : naPlataforma === 'disputa'
      ? 'Responder à disputa do iFood'
      : naPlataforma === 'avaliacao'
        ? 'Avaliação do iFood'
        : naPlataforma === 'pedido99'
          ? nomeDoProblema(c)
          : cancelamento
            ? 'Responder ao pedido de cancelamento'
            : retirada
              ? 'O cliente não veio buscar'
              : devolucao
                ? 'Devolução no Pix'
                : endereco
                  ? 'Endereço depois que o pedido saiu'
                  : prazoPorFora
                    ? c.detalhe?.mudancaPeloApp
                      ? 'Responder no Gestor do iFood'
                      : 'Tem prazo para responder'
                    : null;

  return { aberto, comChat, noWhatsapp, conversa, naPlataforma, passouMal, cancelamento, retirada, devolucao, endereco, prazoPorFora, decisao };
}
export type RegrasDoCaso = ReturnType<typeof regrasDoCaso>;
