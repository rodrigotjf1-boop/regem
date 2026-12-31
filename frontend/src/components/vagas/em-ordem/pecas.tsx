'use client';

import { DIAS_DA_SEMANA, PEDE_RELER, naOrdemDaSemana } from '@/lib/vagas-em-ordem';
import { cn } from '@/lib/utils';
import type { PinAberto } from '@/components/financeiro/contas/pin';
import { useEnvioDaCampanha } from '@/components/marketing/teto/envio';
import { LINK_DE_BOTAO } from '@/components/lucro/pecas';
import { texto2 } from '@/components/ui/lista';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

// AS PEÇAS das vagas em ordem: o envio de cada decisão, a conversa pronta no WhatsApp, a área de texto com a conta das letras e o horário da vaga.

/** O envio das vagas: o mesmo das campanhas, com as recusas daqui. */
export const useEnvioDasVagas = (o: { p?: PinAberto; aoReler: () => void; explicar?: Parameters<typeof useEnvioDaCampanha>[0]['explicar'] }) =>
  useEnvioDaCampanha({ ...o, pedeReler: PEDE_RELER, mudou: 'A vaga mudou. Confira de novo.' });

/** A conversa pronta no WhatsApp de quem está na tela. É um link, e não uma janela aberta por programa: o navegador não a bloqueia. */
export function AbrirAConversa({ waMe, rotulo, aoAbrir }: { waMe: string; rotulo: string; aoAbrir: () => void }) {
  return (
    <a href={waMe} target="_blank" rel="noopener noreferrer" className={LINK_DE_BOTAO} onClick={aoAbrir}>
      {rotulo}
      <span className="sr-only"> (abre o WhatsApp)</span>
    </a>
  );
}

const AREA =
  'flex w-full rounded-md border border-input bg-card px-3 py-2 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2';

/** Um texto que a pessoa pode mudar antes de mandar. A conta das letras aparece quando o fim está perto. */
export function AreaDeTexto({ id, rotulo, valor, aoMudar, linhas, maximo, foco = false }: {
  id: string;
  rotulo: string;
  valor: string;
  aoMudar: (v: string) => void;
  linhas: number;
  maximo: number;
  /** O cursor começa aqui quando o diálogo abre. */
  foco?: boolean;
}) {
  const perto = valor.length > maximo - 100;
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{rotulo}</Label>
      <textarea
        id={id} rows={linhas} maxLength={maximo} value={valor} onChange={(e) => aoMudar(e.target.value)} className={AREA} data-foco-inicial={foco || undefined}
        aria-describedby={perto ? `${id}-letras` : undefined}
      />
      {perto && (
        <p id={`${id}-letras`} className={`text-xs ${texto2}`}>
          {valor.length} de {maximo} letras.
        </p>
      )}
    </div>
  );
}

export type HorarioNoFormulario = { dias: string[]; entrada: string; saida: string };

/** Os dias da semana e as horas de entrar e de sair. A saída antes da entrada é do dia seguinte. */
export function DiasEHoras({ id, v, aoMudar }: { id: string; v: HorarioNoFormulario; aoMudar: (v: HorarioNoFormulario) => void }) {
  const doDiaSeguinte = !!v.entrada && !!v.saida && v.saida < v.entrada;
  return (
    <>
      <div className="space-y-1" role="group" aria-labelledby={`${id}-dias`}>
        <p id={`${id}-dias`} className="text-sm font-medium">
          Os dias
        </p>
        <div className="flex flex-wrap gap-2">
          {DIAS_DA_SEMANA.map((d) => {
            const ligado = v.dias.includes(d.dia);
            return (
              <button
                key={d.dia}
                type="button"
                aria-pressed={ligado}
                aria-label={d.nome}
                className={cn(
                  'min-h-11 min-w-12 rounded-md border px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                  ligado ? 'border-foreground bg-foreground text-background' : `border-input bg-card ${texto2}`,
                )}
                onClick={() => aoMudar({ ...v, dias: naOrdemDaSemana(ligado ? v.dias.filter((x) => x !== d.dia) : [...v.dias, d.dia]) })}
              >
                {d.curto}
              </button>
            );
          })}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="min-w-0 space-y-1">
          <Label htmlFor={`${id}-entrada`}>Entra às</Label>
          <Input id={`${id}-entrada`} type="time" value={v.entrada} onChange={(e) => aoMudar({ ...v, entrada: e.target.value })} />
        </div>
        <div className="min-w-0 space-y-1">
          <Label htmlFor={`${id}-saida`}>Sai às</Label>
          <Input id={`${id}-saida`} type="time" value={v.saida} onChange={(e) => aoMudar({ ...v, saida: e.target.value })} aria-describedby={doDiaSeguinte ? `${id}-seguinte` : undefined} />
          {doDiaSeguinte && (
            <p id={`${id}-seguinte`} className={`text-xs ${texto2}`}>
              Do dia seguinte.
            </p>
          )}
        </div>
      </div>
    </>
  );
}
