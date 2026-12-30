'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Shell } from '@/components/app-shell/shell';
import { Button } from '@/components/ui/button';
import { getToken, handleApiError } from '@/lib/api';
import { apiAvaliacoes } from '@/lib/api-avaliacoes';
import { toast } from '@/lib/toast';

// A VOLTA DO GOOGLE (as avaliações do Google na lista do Regem; mig 647): o Google devolve o presidente aqui com o código, ou com o motivo de não
// ter ligado. O servidor troca o código pelo acesso e diz o que falta. A pessoa nunca vê código nem segredo.

const AVALIACOES = '/delivery/avaliacoes';
const CAMPOS = ['code', 'state', 'error', 'iss'] as const;

export default function VoltaDoGooglePage() {
  const router = useRouter();
  const [falha, setFalha] = useState('');
  const feito = useRef(false);

  useEffect(() => {
    if (feito.current) return; // o pedido vale uma vez: nunca duas trocas
    feito.current = true;
    const q = new URLSearchParams(window.location.search);
    // O código sai do endereço na hora: não fica no histórico do navegador.
    window.history.replaceState(null, '', window.location.pathname);
    if (!getToken()) {
      setFalha('Sua sessão terminou durante a autorização. Entre de novo e comece pelo botão "Ligar o Google", em Delivery › Avaliações.');
      return;
    }
    const volta = Object.fromEntries(CAMPOS.flatMap((c) => (q.get(c) ? [[c, q.get(c)]] : [])));
    apiAvaliacoes.google
      .concluir(volta)
      .then((r) => {
        if (!r.ligada) return setFalha(r.mensagem || 'Não consegui terminar a ligação com o Google agora.');
        if (r.situacao === 'escolher') toast.info(r.mensagem, 9000);
        else toast.success(r.mensagem, 9000);
        router.replace(r.situacao === 'escolher' && r.lojaId ? `${AVALIACOES}?google=${encodeURIComponent(r.lojaId)}` : AVALIACOES);
      })
      .catch((e: unknown) => setFalha(handleApiError(e, 'Não consegui terminar a ligação com o Google agora.')));
  }, [router]);

  return (
    <Shell eyebrow="Avaliações" title="Google">
      <div className="mx-auto grid w-full max-w-lg gap-4 py-6">
        {falha ? (
          <div role="alert" className="grid gap-3 rounded-2xl border border-border bg-card p-5">
            <b className="font-display text-base">O Google não foi ligado</b>
            <p className="m-0 break-words text-sm">{falha}</p>
            <Button className="justify-self-start" onClick={() => router.replace(AVALIACOES)}>
              Voltar às avaliações
            </Button>
          </div>
        ) : (
          <div role="status" className="grid justify-items-center gap-2 rounded-2xl border border-border bg-card p-8 text-center">
            <span className="h-6 w-6 animate-spin rounded-full border-[3px] border-secondary border-t-primary motion-reduce:animate-none" aria-hidden="true" />
            <b>Ligando ao Google…</b>
            <p className="m-0 text-sm">Não feche esta página.</p>
          </div>
        )}
      </div>
    </Shell>
  );
}
