'use client';

import { useState } from 'react';
import { toast } from '@/lib/toast';
import { api } from '@/lib/api';
import { entregaDaPlataforma, numeroDoPedido } from '@/lib/acerto-entregador';
import { useLeitura } from '@/components/relatorios/leitura';
import { AcertoPassarDialogo } from './acerto-passar-dialogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// TROCAR O ENTREGADOR DEPOIS QUE O PEDIDO SAIU — pedido do dono em 29/12/2026: "depois de liberar o pedido a um entregador, ter a opção
// de alterar… em situações de erro ou selecionar errado". O mesmo diálogo e a mesma rota do acerto; o pago também troca (o app dos dois
// entregadores e os relatórios seguem quem levou de verdade). Antes de sair, quem leva se escolhe no "Quem leva?" do despacho.

/** O pedido da loja que já saiu e ainda não foi finalizado — a régua do servidor (`trocarEntregador`). */
export const podeTrocarEntregador = (p: any): boolean =>
  !!p && ['despachado', 'entregue'].includes(p.status) && p.tipo !== 'retirada' && !entregaDaPlataforma(p);

export function TrocarEntregador({ pedido: p, aoTrocar }: { pedido: any; aoTrocar: () => void }) {
  const [aberto, setAberto] = useState(false);
  if (!podeTrocarEntregador(p)) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setAberto(true)}
        className="inline-flex min-h-8 items-center rounded-md border border-border bg-card px-2.5 text-xs font-semibold hover:bg-muted"
      >
        {p.entregadorId ? 'Trocar entregador' : 'Informar quem levou'}
      </button>
      {aberto && <Dialogo pedido={p} aoFechar={() => setAberto(false)} aoTrocar={aoTrocar} />}
    </>
  );
}

function Dialogo({ pedido: p, aoFechar, aoTrocar }: { pedido: any; aoFechar: () => void; aoTrocar: () => void }) {
  // Quem a tela mostrava ao abrir: o Painel se atualiza sozinho por baixo, e a troca vai conferida contra isto (409 se mudou).
  const [de] = useState<{ id: string | null; nome: string | null }>({ id: p.entregadorId ?? null, nome: p.entregadorNome ?? null });
  const lida = useLeitura(() => api.entregadoresParaDespacho(), 'entregadores');
  const n = numeroDoPedido(p);
  return (
    <AcertoPassarDialogo
      comanda={{ pedidoId: p.id, numero: p.numero, displayId: p.displayId }}
      de={de.id}
      deNome={de.nome}
      titulo={de.id ? `Trocar o entregador do ${n}` : `Quem levou o ${n}?`}
      explicacao={
        de.id
          ? `O ${n} saiu com ${de.nome ?? 'outro entregador'}. Escolha quem levou de verdade: o pedido sai do app e do acerto de um e entra nos do outro.`
          : `O ${n} saiu sem ninguém marcado. Escolha quem levou: ele entra no app e no acerto dessa pessoa.`
      }
      opcoes={lida.dados ? lida.dados.filter((e) => e.id !== de.id).map((e) => ({ id: e.id, nome: e.nome })) : null}
      falha={lida.erro ? { motivo: lida.erro, tentar: lida.recarregar, ocupado: lida.carregando } : null}
      aoFechar={aoFechar}
      aoPassar={(novo) => {
        toast.success(`${n} agora está com ${novo || 'quem levou'}.`);
        aoFechar();
        aoTrocar();
      }}
    />
  );
}
