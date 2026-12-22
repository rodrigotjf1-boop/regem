'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { cn } from '@/lib/utils';
import { falasDeAntes, juntarLeitura, marcar, marcarGuardado, MAX_LETRAS_DA_MENSAGEM, type FalaDoRegem, type Guardado, type ItemDaConversa } from '@/lib/conversa-da-escala';
import { CartoesDaFala } from './cartoes-da-fala';

// A CONVERSA DA ESCALA (fase E4): a pessoa escreve, o Regem mostra "Entendi assim" em cartões. A mesma peça serve em "Montar escala"
// (ao lado do que vai ser montado) e na gaveta "Nova regra". A mensagem que não foi continua escrita na caixa; uma por vez.

const POUCAS = 10;

export function ConversaDaEscala({
  lojaId,
  itens,
  aoMudar,
  restam,
  aoRestar,
  periodo,
  rotulo,
  exemplo,
  enviar: textoDoEnviar,
  aoPreencher,
  aoGuardar,
  aoFecharPorta,
}: {
  lojaId: string;
  itens: ItemDaConversa[];
  aoMudar: (f: (itens: ItemDaConversa[]) => ItemDaConversa[]) => void;
  restam: number;
  aoRestar: (n: number) => void;
  /** O período da tela, para a IA entender "na segunda semana". */
  periodo?: { de: string; ate: string };
  rotulo: string;
  exemplo: string;
  enviar: string;
  /** O período e quem fica de fora vão para o formulário (só em "Montar escala"). */
  aoPreencher?: (periodo: { de: string; ate: string } | null, semEstas: string[]) => void;
  /** Guardou: a fala vem como estava antes (o que foi marcado nela). */
  aoGuardar: (g: Guardado, fala: FalaDoRegem) => void;
  /** A conversa foi desligada ou a empresa ficou sem IA no meio: a tela relê o estado. */
  aoFecharPorta: () => void;
}) {
  const id = useId();
  const [texto, setTexto] = useState('');
  const [lendo, setLendo] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const caixa = useRef<HTMLTextAreaElement>(null);
  const lista = useRef<HTMLDivElement>(null);
  const acabou = restam <= 0;

  useEffect(() => {
    const l = lista.current;
    if (l) l.scrollTop = l.scrollHeight;
  }, [itens.length, lendo]);

  async function mandar() {
    const t = texto.trim();
    if (!t || lendo || acabou) return;
    setLendo(t);
    setErro(null);
    try {
      const r = await api.escalaEntender({ lojaId, texto: t, antes: falasDeAntes(itens), ...(periodo?.de && periodo.ate ? periodo : {}) });
      aoMudar((i) => juntarLeitura(i, t, r));
      setTexto('');
      aoRestar(r.restam);
      if (r.periodo || r.semEstas.length) aoPreencher?.(r.periodo, r.semEstas.map((x) => x.id));
    } catch (e) {
      setErro(e instanceof Error && e.message ? e.message : 'A conversa não respondeu agora. Tente de novo.');
      if (e instanceof ApiError) {
        if (e.code === 'LIMITE_DO_DIA') aoRestar(0);
        if (e.code === 'CONVERSA_DESLIGADA' || e.code === 'IA_SEM_ACESSO') aoFecharPorta();
      }
    } finally {
      setLendo(null);
      caixa.current?.focus({ preventScroll: true });
    }
  }

  const ultima = itens[itens.length - 1]?.n;
  return (
    <div className="space-y-3">
      {(itens.length > 0 || lendo) && (
        <div
          ref={lista}
          role="log"
          aria-label="Conversa da escala"
          tabIndex={0}
          className="max-h-[60vh] space-y-3 overflow-y-auto rounded-lg border border-border bg-background p-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {itens.map((i) =>
            i.de === 'eu' ? (
              <Balao key={i.n} meu>
                {i.texto}
              </Balao>
            ) : (
              <Balao key={i.n}>
                {i.texto}
                <CartoesDaFala
                  fala={i}
                  lojaId={lojaId}
                  ultima={i.n === ultima}
                  comPeriodo={!!aoPreencher}
                  aoMarcar={(qual, marcado) => aoMudar((x) => marcar(x, i.n, qual, marcado))}
                  aoGuardar={(g) => {
                    aoMudar((x) => marcarGuardado(x, i.n, g));
                    aoGuardar(g, i);
                  }}
                  aoCorrigir={() => caixa.current?.focus()}
                />
              </Balao>
            ),
          )}
          {lendo && (
            <>
              <Balao meu>{lendo}</Balao>
              <p role="status" className={`text-sm ${texto2}`}>
                O Regem está lendo…
              </p>
            </>
          )}
        </div>
      )}
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          void mandar();
        }}
      >
        <Label htmlFor={`${id}-texto`}>{rotulo}</Label>
        <textarea
          ref={caixa}
          id={`${id}-texto`}
          rows={itens.length ? 3 : 5}
          maxLength={MAX_LETRAS_DA_MENSAGEM}
          value={texto}
          readOnly={!!lendo}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              void mandar();
            }
          }}
          placeholder={exemplo}
          aria-describedby={erro ? `${id}-erro` : undefined}
          className={cn(
            'flex w-full rounded-md border border-input bg-card px-3 py-2 text-base placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
            lendo && 'opacity-60',
          )}
        />
        {erro && (
          <p role="alert" id={`${id}-erro`} className="break-words rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
            {erro}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" className="h-auto min-h-11 whitespace-normal" disabled={!!lendo || !texto.trim() || acabou}>
            {lendo ? 'Lendo…' : textoDoEnviar}
          </Button>
          {acabou ? (
            <span className="min-w-0 break-words text-sm">As mensagens de hoje acabaram: amanhã a conversa volta. Até lá, use o formulário.</span>
          ) : (
            restam <= POUCAS && (
              <span className={`text-sm ${texto2}`}>
                {restam === 1 ? 'Resta 1 mensagem' : `Restam ${restam} mensagens`} hoje.
              </span>
            )
          )}
        </div>
      </form>
    </div>
  );
}

function Balao({ meu = false, children }: { meu?: boolean; children: React.ReactNode }) {
  return (
    <div className={cn('flex', meu && 'justify-end')}>
      <div className={cn('min-w-0 whitespace-pre-line break-words rounded-xl px-3 py-2 text-sm', meu ? 'max-w-[92%] rounded-tr-sm bg-foreground text-card' : 'w-full rounded-tl-sm bg-secondary')}>
        <span className="block font-display text-xs font-bold">{meu ? 'Você' : 'Regem'}</span>
        {children}
      </div>
    </div>
  );
}
