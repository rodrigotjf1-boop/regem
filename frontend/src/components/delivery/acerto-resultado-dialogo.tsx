'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Dialogo } from '@/components/ui/sobreposto';
import { Button } from '@/components/ui/button';
import {
  fraseDaGaveta,
  fraseDoAgora,
  fraseDoCaixa,
  linhaDoResultado,
  numeroDoPedido,
  tituloDoResultado,
  type AcertoDoEntregador,
  type RespostaDoRecebimento,
} from '@/lib/acerto-entregador';

// O RESULTADO DO "RECEBER N COMANDAS" (AE-5 — `mockups/regem-acerto-entregador.html`, vista "Acerto do entregador", "recebido" e
// "uma mudou no meio"): o que foi feito com cada comanda (V150) — as recebidas, as que já tinham sido recebidas, as que mudaram no
// meio e ficam no débito, com "Conferir a #N" —, o que entrou no caixa de entregas, o que vai para a gaveta e o que ficou em aberto.
// "Imprimir o acerto" manda a folha do lote à impressora do caixa (opcional).

export function AcertoResultadoDialogo({
  resposta,
  nome,
  pagos,
  aoFechar,
  aoConferir,
}: {
  resposta: RespostaDoRecebimento;
  nome: string;
  /** Os pagos online com o entregador (a gaveta já os leu): entram no pagamento quando finalizam sozinhos. */
  pagos: AcertoDoEntregador['pagosComEle'];
  aoFechar: () => void;
  aoConferir: (pedidoId: string) => void;
}) {
  const [imprimindo, setImprimindo] = useState(false);
  const r = resposta;
  const fora = r.resultados.filter((x) => x.situacao !== 'recebida');
  const recebidas = r.recebidas;
  const gaveta = recebidas > 0 ? fraseDaGaveta(r.soma) : null;

  async function imprimir() {
    if (!r.lote || imprimindo) return;
    setImprimindo(true);
    try {
      const x = await api.acertoImprimir(r.lote);
      if (x.aviso) toast.info(x.aviso);
      else if (x.enfileirados > 0) toast.success('O acerto foi para a impressora do caixa.');
      else toast.info('Nenhuma impressora do caixa recebeu o acerto. Confira em Configurações › Impressoras e cupons.');
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : 'Não deu para imprimir o acerto agora. Tente de novo.');
    } finally {
      setImprimindo(false);
    }
  }

  return (
    <Dialogo
      titulo={tituloDoResultado(nome, r.recebidoEm)}
      aoFechar={aoFechar}
      rodape={
        <>
          {r.lote && recebidas > 0 && (
            <Button type="button" variant="outline" onClick={imprimir} disabled={imprimindo}>
              {imprimindo ? 'Enviando…' : 'Imprimir o acerto'}
            </Button>
          )}
          <Button type="button" onClick={aoFechar}>
            Fechar
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm" role="status">
        <ul className="space-y-1.5">
          {recebidas > 0 ? (
            <li className="font-semibold text-ok">
              ✓ {recebidas === 1 ? '1 comanda recebida' : `${recebidas} comandas recebidas`}
              {fora.length ? ' agora' : ''}.
            </li>
          ) : (
            <li className="font-semibold text-destructive">Nenhuma comanda foi recebida.</li>
          )}
          {fora.map((x) => {
            const l = linhaDoResultado(x, nome);
            return (
              <li
                key={`res-${x.pedidoId}`}
                className={
                  l.tom === 'critico'
                    ? 'rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-foreground'
                    : 'rounded-lg bg-secondary p-2.5 text-foreground'
                }
              >
                {l.texto}
                {l.conferir && (
                  <div className="mt-1.5">
                    <Button type="button" size="sm" variant="outline" onClick={() => aoConferir(x.pedidoId)}>
                      Conferir a {numeroDoPedido(x)}
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <div className="space-y-1.5 rounded-lg bg-secondary p-2.5">
          {recebidas > 0 && (
            <p>
              <b>No caixa de entregas:</b> {fraseDoCaixa(r.soma)}
            </p>
          )}
          {gaveta && (
            <p>
              <b>Na gaveta:</b> {gaveta}
            </p>
          )}
          <p>
            <b>Agora:</b> {fraseDoAgora(r.emAberto, pagos, nome, recebidas)}
          </p>
        </div>
      </div>
    </Dialogo>
  );
}
