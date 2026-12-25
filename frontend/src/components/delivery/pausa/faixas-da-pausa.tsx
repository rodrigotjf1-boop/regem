'use client';

import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  NOME_NA_FRASE,
  canalSeguePausado,
  daPraEstender,
  faltamTexto,
  naHoraDoAviso,
  relogioDaPausa,
  segundosAte,
  situacaoDaReabertura,
  situacaoNoCanal,
  textoDaFaixa,
  type EstadoDasPausas,
  type ExternoDaPausa,
} from '@/lib/pausa-dos-pedidos';

const hora = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';

/** A pausa no iFood ou na 99 (F5): a cor fica na bolinha; o texto, em tinta (contraste). O erro é anunciado. */
function SituacaoNoCanal({ canal, externo }: { canal: string; externo: ExternoDaPausa }) {
  const s = situacaoNoCanal(canal, externo);
  return (
    <p role={s.tom === 'erro' ? 'alert' : 'status'} className="mt-1 flex items-start gap-1.5 text-xs font-semibold">
      <span
        aria-hidden="true"
        className={cn('mt-1 h-2 w-2 shrink-0 rounded-full', s.tom === 'ok' ? 'bg-ok' : s.tom === 'erro' ? 'bg-destructive' : 'bg-warn')}
      />
      <span className="min-w-0 break-words">{s.texto}</span>
    </p>
  );
}

/**
 * Uma faixa por canal pausado no painel do Delivery (mig 392; protótipo `mockups/regem-pausa.html`): o motivo, quem
 * pausou e quando, a hora de reabrir e — F2, mig 393 — o CONTADOR REGRESSIVO até a reabertura. Quando faltar o tempo do
 * aviso (Ajustes › Atendimento › "Pausa dos pedidos", padrão 5 min), a faixa fica vermelha e o painel toca o som UMA vez
 * por pausa (com o "🔔 Som" ligado). O gestor reabre na hora ou estende (+10 / +30 min). No fim do tempo a faixa some.
 * O canal que reabriu no aplicativo dele antes do fim (ERR-1939) já está vendendo: a faixa fica neutra e diz isso, sem o contador, sem
 * o som e sem estender — só dá para encerrar a pausa daqui.
 */
export function FaixasDaPausa({
  estado,
  podeReabrir,
  aoMudar,
  aoAvisar,
  aoAcabar,
}: {
  estado: EstadoDasPausas | null;
  podeReabrir: boolean;
  aoMudar: (novo: EstadoDasPausas) => void;
  /** Toca o som do aviso; devolve se tocou (o "🔔 Som" do painel pode estar desligado). */
  aoAvisar?: (som: 'bipe' | 'campainha') => boolean;
  /** O tempo de uma pausa acabou: a tela relê o estado (a faixa some). */
  aoAcabar?: () => void;
}) {
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [agora, setAgora] = useState(() => Date.now());
  // Uma vez por pausa (canal + fim): o aviso toca uma vez, o "acabou" relê uma vez. Estender muda o fim = pausa nova.
  const avisadas = useRef(new Map<string, boolean>());
  const acabadas = useRef(new Set<string>());
  const pausados = (estado?.canais ?? []).filter((c) => c.pausa);
  const temPausa = pausados.length > 0;
  // A pausa acabou mas o iFood ou a 99 ainda não reabriu, ou recusou reabrir (INT-R4-07): também ganha faixa.
  const reabrindo = (estado?.canais ?? []).filter((c) => !c.pausa && situacaoDaReabertura(c.canal, c.reabertura));

  useEffect(() => {
    if (!temPausa) return;
    setAgora(Date.now());
    const t = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(t);
  }, [temPausa]);

  const avisoMin = estado?.aviso?.minutos;
  useEffect(() => {
    for (const c of pausados) {
      const chave = `${c.canal}|${c.pausa!.ate}`;
      const seg = segundosAte(c.pausa!.ate, agora);
      if (canalSeguePausado(c.pausa) && naHoraDoAviso(seg, avisoMin) && !avisadas.current.has(chave)) {
        avisadas.current.set(chave, aoAvisar ? aoAvisar(estado?.aviso?.som ?? 'bipe') : false);
      }
      if (seg === 0 && !acabadas.current.has(chave)) {
        acabadas.current.add(chave);
        aoAcabar?.();
      }
    }
  });

  if (!temPausa && !reabrindo.length) return null;

  async function agir(canal: string, fn: () => Promise<unknown>, ok: string) {
    setOcupado(canal);
    try {
      aoMudar((await fn()) as EstadoDasPausas);
      toast.success(ok);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não deu para fazer isso agora.');
    } finally {
      setOcupado(null);
    }
  }

  const estender = estado?.minutosParaEstender?.length ? estado.minutosParaEstender : [];
  return (
    <div className="flex flex-col gap-2">
      {pausados.map((c) => {
        const p = c.pausa!;
        const seg = segundosAte(p.ate, agora);
        const segue = canalSeguePausado(p);
        const logo = segue && naHoraDoAviso(seg, avisoMin);
        const tocou = avisadas.current.get(`${c.canal}|${p.ate}`) === true;
        const { titulo, detalhe } = textoDaFaixa(c.canal, p, hora);
        return (
          <div
            key={c.canal}
            data-faixa-da-pausa={c.canal}
            className={cn(
              'flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border px-4 py-2',
              !segue ? 'border-border bg-card' : logo ? 'border-destructive bg-destructive/10' : 'border-warn/50 bg-warn/10',
            )}
          >
            <div className="min-w-0 flex-1 basis-56">
              <p className="text-sm font-bold">
                {/* Tinta sobre o laranja: 4,7:1 (o branco ficava em 3,3:1). */}
                <span
                  className={cn(
                    'mr-2 rounded px-1.5 py-0.5 text-xs font-bold text-foreground',
                    segue ? 'bg-warn' : 'border border-border bg-secondary',
                  )}
                >
                  {segue && '⏸ '}
                  {c.nome}
                </span>
                {titulo}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">{detalhe}</p>
              {p.externo && <SituacaoNoCanal canal={c.canal} externo={p.externo} />}
            </div>
            {segue && (
              <div className="text-center">
                <span className="block font-mono text-2xl font-bold leading-none tabular-nums" aria-label={`tempo até reabrir: ${relogioDaPausa(seg)}`}>
                  {relogioDaPausa(seg)}
                </span>
                <small className="text-xs text-muted-foreground">até reabrir</small>
              </div>
            )}
            {podeReabrir && (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={segue ? 'default' : 'outline'}
                  disabled={ocupado === c.canal}
                  onClick={() =>
                    agir(c.canal, () => api.deliveryReabrir(c.canal), segue ? 'Reaberto: o canal voltou a receber pedidos' : 'Pausa encerrada')
                  }
                >
                  {ocupado === c.canal ? 'Aguarde…' : segue ? 'Reabrir agora' : 'Encerrar a pausa'}
                </Button>
                {(segue && daPraEstender(c.canal, seg) ? estender : []).map((m) => (
                  <Button
                    key={m}
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={ocupado === c.canal}
                    onClick={() => agir(c.canal, () => api.deliveryEstender(c.canal, m), `Pausa estendida em ${m} min`)}
                  >
                    +{m} min
                  </Button>
                ))}
              </div>
            )}
            {logo && (
              <p role="alert" className="flex w-full items-center gap-2 text-sm font-semibold">
                <span aria-hidden="true">🔔</span>
                {faltamTexto(seg)} para reabrir {NOME_NA_FRASE[c.canal] ?? 'o canal'}
                {tocou ? ' — o painel tocou o aviso.' : '.'}
                {podeReabrir ? ' Reabra ou estenda.' : ''}
              </p>
            )}
          </div>
        );
      })}
      {/* A reabertura no iFood e na 99 depois que a pausa acabou (INT-R4-07): pedida ao canal, ou a recusa dele — a pausa
          do Regem continua lá. Antes a faixa sumia junto com a pausa e o painel parecia aberto com a loja fechada no canal. */}
      {reabrindo.map((c) => {
        const s = situacaoDaReabertura(c.canal, c.reabertura)!;
        return (
          <div
            key={`reabertura-${c.canal}`}
            className={cn(
              'flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border px-4 py-2',
              s.tom === 'erro' ? 'border-destructive bg-destructive/10' : 'border-warn/50 bg-warn/10',
            )}
          >
            <div className="min-w-0 flex-1 basis-56">
              <p className="text-sm font-bold">
                <span className="mr-2 rounded bg-warn px-1.5 py-0.5 text-xs font-bold text-foreground">{c.nome}</span>
                {s.tom === 'erro'
                  ? 'Continua pausado no canal'
                  : c.reabertura?.situacao === 'conferindo'
                    ? 'Conferindo no canal'
                    : 'Reabrindo no canal'}
              </p>
              <p role={s.tom === 'erro' ? 'alert' : 'status'} className="mt-1 flex items-start gap-1.5 text-xs font-semibold">
                <span aria-hidden="true" className={cn('mt-1 h-2 w-2 shrink-0 rounded-full', s.tom === 'erro' ? 'bg-destructive' : 'bg-warn')} />
                <span className="min-w-0 break-words">{s.texto}</span>
              </p>
            </div>
            {podeReabrir && s.tom === 'erro' && (
              <Button
                type="button"
                size="sm"
                disabled={ocupado === c.canal}
                onClick={() => agir(c.canal, () => api.deliveryReabrir(c.canal), 'Pedimos a reabertura ao canal de novo')}
              >
                {ocupado === c.canal ? 'Aguarde…' : 'Reabrir agora'}
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );
}
