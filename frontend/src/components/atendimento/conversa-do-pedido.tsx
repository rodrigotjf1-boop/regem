'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, getCategoria } from '@/lib/api';
import { relerFila, tituloDaConversa, type ConversaAgora } from '@/lib/atendimento';
import { Gaveta } from '@/components/ui/sobreposto';
import { Button } from '@/components/ui/button';
import { ConversaDoRobo } from '@/components/atendimento/conversa-do-robo';

/** O que `GET /atendimento/conversa-do-pedido/:id` devolve. */
type Resposta = {
  disponivel: boolean;
  casoId: string | null;
  ponte: { ligada: boolean; responde: boolean };
  aberta: boolean;
  conversa: ConversaAgora | null;
};

const QUEM_RESPONDE = ['presidente', 'gerente', 'supervisao'];

/** Tira o `?pedido=` do endereço: recarregar a página não reabre a conversa que a pessoa já fechou. */
function limparEndereco() {
  const u = new URL(window.location.href);
  u.searchParams.delete('pedido');
  window.history.replaceState(window.history.state, '', u.pathname + u.search + u.hash);
}

/**
 * A CONVERSA DO PEDIDO (`/atendimento?pedido=<id>`, o botão do iFood e da 99 no Painel do Delivery). Com caso aberto do pedido, a
 * tela vai a ele (`aoAbrirCaso`); sem caso, a conversa abre aqui, numa gaveta, e "Assumir a conversa" (ou "Escrever ao cliente",
 * quando ninguém escreveu ainda) abre o caso. Fica à parte da fila: a página só monta a peça e diz como abrir um caso.
 */
export function ConversaDoPedido({ aoAbrirCaso }: { aoAbrirCaso: (casoId: string) => void }) {
  const [pedidoId, setPedidoId] = useState<string | null>(null);
  const [resposta, setResposta] = useState<Resposta | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [podeResponder, setPodeResponder] = useState(false);
  const abrirCaso = useRef(aoAbrirCaso);
  abrirCaso.current = aoAbrirCaso;
  const leitura = useRef(0);

  // O endereço e o perfil só depois de montar (V35).
  useEffect(() => {
    setPodeResponder(QUEM_RESPONDE.includes(getCategoria() ?? ''));
    setPedidoId(new URLSearchParams(window.location.search).get('pedido'));
  }, []);

  const fechar = useCallback(() => {
    leitura.current++;
    setPedidoId(null);
    setResposta(null);
    setErro(null);
    limparEndereco();
  }, []);

  const irAoCaso = useCallback(
    async (id: string) => {
      fechar();
      await relerFila();
      abrirCaso.current(id);
    },
    [fechar],
  );

  const ler = useCallback(async () => {
    if (!pedidoId) return;
    const n = ++leitura.current;
    setErro(null);
    try {
      const r = (await api.atendimentoConversaDoPedido(pedidoId)) as Resposta;
      if (n !== leitura.current) return;
      if (r?.casoId) return void irAoCaso(r.casoId);
      setResposta(r);
    } catch (e) {
      if (n === leitura.current) setErro(e instanceof Error ? e.message : 'Não consegui abrir a conversa do pedido.');
    }
  }, [pedidoId, irAoCaso]);
  useEffect(() => void ler(), [ler]);

  if (!pedidoId) return null;
  const c = resposta?.conversa ?? null;
  const noApp = c?.canal === '99food' ? 'portal da 99' : 'Gestor de Pedidos do iFood';
  const doCanal = c?.canal === '99food' ? 'da 99' : 'do iFood';
  const fechada = c && !resposta?.ponte.ligada ? 'desligada' : c && !resposta?.aberta ? 'antiga' : null;

  return (
    <Gaveta titulo={c ? tituloDaConversa(c) : 'Conversa do pedido'} media aoFechar={fechar} fecharNoFundo>
      <div data-conversa-do-pedido-aberta={c?.canal ?? ''}>
        {erro ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
            <span className="min-w-0 flex-1 basis-64">{erro}</span>
            <Button type="button" variant="outline" onClick={() => void ler()}>
              Tentar de novo
            </Button>
          </div>
        ) : !resposta ? (
          <p className="py-10 text-center text-sm text-secondary-foreground">Abrindo a conversa…</p>
        ) : !c ? (
          <p className="py-10 text-center text-sm text-secondary-foreground">Este pedido não tem chat do iFood nem da 99.</p>
        ) : (
          <>
            {fechada && (
              <p role="status" className="mb-3 rounded-lg border border-input bg-secondary p-3 text-sm">
                {fechada === 'desligada'
                  ? `A ponte do chat está desligada. Para falar com o cliente, use o ${noApp}.`
                  : `Este pedido tem mais de um dia. Para falar com o cliente, use o ${noApp}.`}
              </p>
            )}
            {!fechada && podeResponder && !resposta.ponte.responde && (
              <p role="status" className="mb-3 rounded-lg border border-input bg-secondary p-3 text-sm">
                Nenhum PC da loja está com a ponte {doCanal} agora. O que você escrever sai quando ela voltar; se passar de 30 min, não sai mais.
              </p>
            )}
            <ConversaDoRobo
              conversa={c}
              roboResponde={c.comRobo === true}
              podeAssumir={podeResponder}
              fechada={!!fechada}
              aoAssumir={async (casoId) => (casoId ? irAoCaso(casoId) : ler())}
              semTitulo
            />
          </>
        )}
      </div>
    </Gaveta>
  );
}
