'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Gaveta } from '@/components/ui/sobreposto';
import { texto2 } from '@/components/ui/lista';
import { Numero } from './numero';
import { CAUSAS_DO_EPISODIO, CAUSA_TEXTO_MAX, corpoDaCausa, erroDaCausa, hhmm, minutos, type EpisodioAberto } from '@/lib/tempo-estimado';

const NOME_DO_EPISODIO: Record<string, string> = {
  atraso_fora_padrao: 'Cozinha mais lenta que o normal',
  alta_demanda: 'Cozinha cheia',
  demanda_acima: 'Pedido acima do normal',
  demanda_abaixo_pico: 'Pouco pedido para o horário',
};

/**
 * "Anotar a causa" de um episódio (protótipo `regem-tempo-estimado`, gaveta do painel): os números do episódio, o que
 * aconteceu (a lista fixa do servidor) e o texto (obrigatório em "Outra", até 200 letras). A recusa é a mesma do servidor
 * (`erroDaCausa` × `conferirCausa` — V74); o corpo leva só `causa` e `texto` (V158).
 */
export function GavetaDaCausa({
  episodio,
  esperadoMin,
  aoFechar,
  aoSalvar,
}: {
  episodio: EpisodioAberto;
  /** O normal para o movimento (o preparo esperado pela curva), para o "Pico". */
  esperadoMin: number | null;
  aoFechar: () => void;
  aoSalvar: (causa: string, texto: string | null) => void;
}) {
  const [causa, setCausa] = useState(episodio.causa ?? '');
  const [texto, setTexto] = useState(episodio.causaTexto ?? '');
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const normal = esperadoMin ?? episodio.esperadoMin;

  async function salvar() {
    const e = erroDaCausa(causa, texto);
    if (e) {
      setErro(e);
      document.getElementById(causa ? 'causa-texto' : `causa-${CAUSAS_DO_EPISODIO[0].v}`)?.focus();
      return;
    }
    setSalvando(true);
    try {
      const r = (await api.tempoCausa(episodio.id, corpoDaCausa(causa, texto))) as { causa: string; causaTexto: string | null };
      toast.success('Causa anotada no episódio de hoje.');
      aoSalvar(r.causa, r.causaTexto);
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Não deu para salvar a causa. Tente de novo.');
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Gaveta
      titulo="Anotar a causa"
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={salvando}>
            Cancelar
          </Button>
          <Button type="button" onClick={() => void salvar()} disabled={salvando}>
            {salvando ? 'Salvando…' : 'Salvar a causa'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className={`text-sm ${texto2}`}>
          {NOME_DO_EPISODIO[episodio.tipo] ?? 'Episódio'} · hoje, desde {hhmm(episodio.inicio)}
        </p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Numero rotulo="Pedidos afetados" valor={String(episodio.pedidos)} />
          <Numero rotulo="Atrasados até agora" valor={String(episodio.atrasados)} />
          <Numero
            rotulo="Pico"
            valor={episodio.picoPreparoMin != null ? `${minutos(episodio.picoPreparoMin)} min` : '—'}
            apoio={normal != null ? `o normal é ${minutos(normal)}` : undefined}
          />
        </div>

        <fieldset>
          <legend className="text-sm font-semibold">O que aconteceu?</legend>
          <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Causa">
            {CAUSAS_DO_EPISODIO.map((c) => (
              <button
                key={c.v}
                id={`causa-${c.v}`}
                type="button"
                aria-pressed={causa === c.v}
                onClick={() => {
                  setCausa(c.v);
                  setErro('');
                }}
                className={`rounded-full border px-3 py-1.5 text-sm font-medium ${
                  causa === c.v ? 'border-primary bg-primary/15 font-bold text-foreground' : 'border-border text-foreground hover:border-primary/50'
                }`}
              >
                {c.rotulo}
              </button>
            ))}
          </div>
        </fieldset>

        <div>
          <label htmlFor="causa-texto" className="text-sm font-semibold">
            Conte o que houve (opcional; obrigatório em “Outra”)
          </label>
          <textarea
            id="causa-texto"
            rows={3}
            maxLength={CAUSA_TEXTO_MAX}
            value={texto}
            aria-describedby="causa-conta causa-erro"
            aria-invalid={erro && causa === 'outra' && !texto.trim() ? true : undefined}
            onChange={(e) => {
              setTexto(e.target.value);
              setErro('');
            }}
            className="mt-1 w-full rounded-md border border-input bg-card px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <span id="causa-conta" className={`block text-right font-mono text-xs ${texto2}`}>
            {texto.length}/{CAUSA_TEXTO_MAX}
          </span>
        </div>
        <p id="causa-erro" role="alert" className="min-h-[1rem] text-sm font-semibold text-destructive">
          {erro}
        </p>
        <p className={`text-xs ${texto2}`}>Fica no episódio. O Mister usa quando alguém pergunta por que atrasou. O cliente não vê.</p>
      </div>
    </Gaveta>
  );
}
