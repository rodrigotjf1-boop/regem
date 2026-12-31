'use client';

import { relerFila, type useFilaDeAtendimento } from '@/lib/atendimento';
import { FaixaDaPonte } from '@/components/atendimento/faixa-da-ponte';
import { AvisoDoChatDoIfood, type ChatOficialDoIfood } from '@/components/atendimento/chat-do-ifood';
import { FaixaDoAtendenteParado } from '@/components/agentes/faixas-dos-agentes';
import { AlertaDoAdicionalPix } from '@/components/atendimento/alerta-do-adicional-pix';
import { PedidosDeDadosNoAtendimento } from '@/components/dados-da-loja/no-atendimento';

type Fila = ReturnType<typeof useFilaDeAtendimento>;

/** O que pede a pessoa agora, acima das regiões. Cada peça decide sozinha se tem algo a dizer; sem nada, a faixa some inteira. */
export function AvisosDoAlto({
  fila: { ponte, equipe, adicionaisPix, erro, casos },
  chatIfood,
  agora,
}: {
  fila: Fila;
  chatIfood: ChatOficialDoIfood['aviso'];
  agora: number | null;
}) {
  return (
    <div data-avisos-do-alto className="flex flex-none flex-col gap-2 border-b border-border px-3 py-2 empty:hidden sm:px-5">
      {/* A leitura falhou com a fila já na tela: o que estava fica. Sem nada na tela, quem diz é a própria fila. */}
      {erro && casos.length > 0 && (
        <p role="status" className="flex flex-wrap items-center gap-x-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-1 text-sm">
          <span className="min-w-0 flex-1 basis-56 break-words py-1">Não consegui atualizar agora; mostrando a última leitura.</span>
          <button
            type="button"
            onClick={() => void relerFila()}
            className="min-h-11 flex-none rounded-md px-1 font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:min-h-8"
          >
            Tentar agora
          </button>
        </p>
      )}

      {/* "Segure o pedido" (mig 373): o robô pôs item num pedido já pago e espera o Pix. Fora da fila; vem com ela. */}
      <AlertaDoAdicionalPix alertas={adicionaisPix} agora={agora} />
      <FaixaDaPonte ponte={ponte} agora={agora} />
      <FaixaDoAtendenteParado />

      {/* Fora do horário da equipe (mig 379): um aviso calmo — o robô segue; o recado espera a abertura. */}
      {equipe?.modo === 'loja' && !equipe.atendendo && (
        <p role="status" data-fora-do-horario className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-info/30 bg-info/10 px-3 py-1.5 text-sm text-foreground">
          <span className="whitespace-nowrap font-bold">🌙 Fora do horário da equipe</span>
          <span className="min-w-0 flex-1 basis-64 break-words">
            O robô segue atendendo. O que ele passaria para a equipe vira recado e entra na fila{' '}
            {equipe.voltaTexto ? `${equipe.voltaTexto}, quando a equipe começa` : 'quando a equipe começa'}, sem tocar nada agora.
          </span>
        </p>
      )}

      {/* Quem pediu os próprios dados pelo WhatsApp (mig 624): o mesmo pedido de Configurações › Dados e câmeras, com o mesmo prazo. */}
      <PedidosDeDadosNoAtendimento />
      <AvisoDoChatDoIfood aviso={chatIfood} />
    </div>
  );
}
