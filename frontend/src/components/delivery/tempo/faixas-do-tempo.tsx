'use client';

import { useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Button, buttonVariants } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import { cn } from '@/lib/utils';
import type { EstadoDasPausas } from '@/lib/pausa-dos-pedidos';
import {
  AJUSTES_DO_TEMPO_PADRAO,
  contaDaFoto,
  corpoDaPausaDoIfood,
  episodioLento,
  episodioPouco,
  hhmm,
  minutos,
  motivoDaFoto,
  pausaDoIfood,
  rotuloDaCausa,
  situacaoDaFaixa,
  textoDaChuva,
  textoDosCanais,
  type EpisodioAberto,
  type TempoAgora,
} from '@/lib/tempo-estimado';
import { marcarChuva } from './botao-da-chuva';
import { GavetaDaCausa } from './gaveta-da-causa';

const AJUSTES = '/delivery/configuracoes?aba=tempo';

/**
 * As faixas do tempo estimado no painel do Delivery (protótipo `regem-tempo-estimado`, aba Painel; F2b — o prazo ainda NÃO é
 * publicado, isso é a F3):
 *  • "Tempo agora" — no modo sombra, o que o Regem publicaria e a conta; aprendendo, o tempo configurado e o que falta; e a
 *    linha da chuva ("Chovendo desde… · vale até…", com "Parou de chover");
 *  • a cozinha mais lenta que o normal (vermelha) — "Anotar a causa" e a sugestão "Pausar o iFood 15 min?" (o Regem nunca
 *    pausa sozinho);
 *  • o pouco pedido para o horário (amarela) — "Ver os canais" e "Ciente" (some só desta tela).
 * A medida suspeita nunca vira faixa (T6). Sem ter lido, diz que não leu (V37).
 */
export function FaixasDoTempo({
  tempo,
  erro,
  recarregar,
  receber,
  isGestor,
  canais,
  aoPausar,
}: {
  tempo: TempoAgora | null;
  erro: string | null;
  recarregar: () => void;
  receber: (t: TempoAgora) => void;
  isGestor: boolean;
  /** Os canais da pausa (`usePausas`): o "Pausar o iFood" só aparece com o iFood ligado nesta loja. */
  canais: EstadoDasPausas['canais'] | null;
  aoPausar: (novo: EstadoDasPausas) => void;
}) {
  const [cientes, setCientes] = useState<Set<string>>(() => new Set());
  const [causaAberta, setCausaAberta] = useState<EpisodioAberto | null>(null);
  // A causa recém-salva vale na faixa até a próxima leitura trazê-la do servidor.
  const [causas, setCausas] = useState<Record<string, string>>({});
  const [pausarAberto, setPausarAberto] = useState<string | null>(null);
  const [pausando, setPausando] = useState(false);
  const [parando, setParando] = useState(false);

  const sit = situacaoDaFaixa(tempo, !!erro);
  if (sit === 'lendo') return null;
  if (sit === 'erro')
    return (
      <Faixa tom="neutra">
        <p className="min-w-0 flex-1 basis-56 text-sm" role="alert">
          Não deu para ler o tempo estimado agora{erro ? `: ${erro}` : '.'}
        </p>
        <Button type="button" size="sm" variant="outline" onClick={recarregar}>
          Tentar de novo
        </Button>
      </Faixa>
    );
  const t = tempo!;
  const f = t.foto;
  const extraChuva = t.ajustes?.extraChuvaMin ?? AJUSTES_DO_TEMPO_PADRAO.extraChuvaMin;
  const configurado = f?.prazoConfiguradoMin ?? null;

  const chuva = t.chuva ? (
    <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-border/70 pt-2 text-sm">
      <span className="min-w-0 flex-1 basis-56">
        <span aria-hidden="true">🌧</span> {textoDaChuva(t.chuva, extraChuva)}
      </span>
      {isGestor && t.chuva.fonte === 'botao' && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={parando}
          onClick={async () => {
            setParando(true);
            await marcarChuva(false, receber);
            setParando(false);
          }}
        >
          Parou de chover
        </Button>
      )}
    </div>
  ) : null;

  let principal: React.ReactNode = null;
  if (sit === 'escolha')
    principal = <Linha>Tempo estimado: escolha a loja no topo da tela — o tempo é de cada loja.</Linha>;
  else if (sit === 'sem_conexao')
    principal = <Linha>Tempo estimado: sem conexão com a nuvem agora. Ele volta quando a internet voltar; a venda continua.</Linha>;
  else if (sit === 'sem_medida')
    principal = (
      <Faixa tom="neutra">
        <p className="min-w-0 flex-1 basis-56 text-sm">Tempo estimado: sem medida desta loja agora. Vale o tempo configurado.</p>
        {chuva}
      </Faixa>
    );
  else if (sit === 'aprendendo')
    principal = (
      <Faixa tom="neutra">
        <div className="min-w-0 flex-1 basis-56">
          <p className="text-sm font-bold">
            Aprendendo: vale o tempo configurado{configurado != null && <>, <span className="font-mono">{configurado} min</span></>}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            A curva da carga desta loja ainda não está pronta{t.aprendizado?.faltaCurva ? `: ${t.aprendizado.faltaCurva}` : ''}. Até lá o
            Regem só mede e o prazo não muda.
          </p>
        </div>
        {isGestor && (
          <Link href={AJUSTES} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            Ver o que falta
          </Link>
        )}
        {chuva}
      </Faixa>
    );
  else if (sit === 'sombra' && f) {
    const conta = contaDaFoto(f);
    principal = (
      <Faixa tom="neutra">
        <div className="min-w-0 flex-1 basis-56">
          <p className="text-sm font-bold">
            Modo sombra: calcula e ainda não publica — publicaria <span className="font-mono">{f.prazoSombraMin} min</span>
            <span className="font-normal text-muted-foreground"> · {motivoDaFoto(f)}</span>
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Os clientes veem o tempo configurado{configurado != null ? `: ${configurado} min` : ''}.{' '}
            {[conta, `${f.carga} ${f.carga === 1 ? 'pedido' : 'pedidos'} nos últimos 30 min`].filter(Boolean).join(' · ')}.
          </p>
        </div>
        {isGestor && (
          <Link href={AJUSTES} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            Ver em Configurações
          </Link>
        )}
        {chuva}
      </Faixa>
    );
  }

  const lento = episodioLento(t);
  const pouco = episodioPouco(t);
  const ifood = pausaDoIfood(canais, Date.now());
  const causaDoLento = lento ? (causas[lento.id] ?? lento.causa) : null;

  async function pausarIfood() {
    setPausando(true);
    try {
      const novo = (await api.deliveryPausar(corpoDaPausaDoIfood())) as EstadoDasPausas;
      aoPausar(novo);
      const volta = novo.canais.find((c) => c.canal === 'ifood')?.pausa?.volta.hora;
      // A pausa foi PEDIDA: quem diz "pausado" é a faixa do painel, depois de conferir no iFood (ERR-1939).
      toast.success(volta ? `Pausa do iFood pedida até ${volta}. Ele reabre sozinho.` : 'Pausa do iFood pedida. Ele reabre sozinho.');
      setPausarAberto(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não deu para pausar o iFood agora.');
    } finally {
      setPausando(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {principal}

      {lento && (
        <Faixa tom="crit">
          <div className="min-w-0 flex-1 basis-56">
            <p className="text-sm font-bold">
              <span aria-hidden="true">⚠ </span>Cozinha mais lenta que o normal para o movimento de agora
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {textoDoLento(t, lento)} · desde {hhmm(lento.inicio)}
              {causaDoLento ? ` · causa anotada: ${rotuloDaCausa(causaDoLento)}` : ''}
            </p>
          </div>
          {isGestor && (
            <div className="flex flex-wrap gap-2">
              {lento.pedeCausa && (
                <Button type="button" size="sm" variant="outline" onClick={() => setCausaAberta(lento)}>
                  {causaDoLento ? 'Mudar a causa' : 'Anotar a causa'}
                </Button>
              )}
              {ifood.mostrar && (
                <Button
                  type="button"
                  size="sm"
                  aria-haspopup="dialog"
                  disabled={!!ifood.impedido}
                  onClick={() => setPausarAberto(hhmm(new Date(Date.now() + 15 * 60000).toISOString()))}
                >
                  {ifood.impedido ?? 'Pausar o iFood 15 min?'}
                </Button>
              )}
            </div>
          )}
        </Faixa>
      )}

      {pouco && !cientes.has(pouco.id) && (
        <Faixa tom="warn">
          <div className="min-w-0 flex-1 basis-56">
            <p className="text-sm font-bold">Pouco pedido para o horário: confira se os aplicativos estão abertos</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t.demanda
                ? `${t.demanda.ultimaHora} ${t.demanda.ultimaHora === 1 ? 'pedido' : 'pedidos'} na última hora; o normal neste dia e horário é de ${t.demanda.normalDe} a ${t.demanda.normalAte}.`
                : 'Menos pedidos que o normal para este dia e horário.'}{' '}
              Desde {hhmm(pouco.inicio)}.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => toast.info(textoDosCanais(canais))}>
              Ver os canais
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setCientes((s) => new Set(s).add(pouco.id));
                toast.info('Ciente: a faixa sai desta tela; volta se o pouco pedido continuar num novo aviso.');
              }}
            >
              Ciente
            </Button>
          </div>
        </Faixa>
      )}

      {pausarAberto && (
        <Dialogo
          alerta
          titulo="Pausar o iFood por 15 min?"
          aoFechar={() => setPausarAberto(null)}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial onClick={() => setPausarAberto(null)} disabled={pausando}>
                Agora não
              </Button>
              <Button type="button" onClick={() => void pausarIfood()} disabled={pausando}>
                {pausando ? 'Pausando…' : 'Pausar o iFood 15 min'}
              </Button>
            </>
          }
        >
          <div className="space-y-3 text-sm">
            <p>
              A loja fica “fechada temporariamente” no iFood e reabre sozinha por volta das <b className="font-mono">{pausarAberto}</b>. É a
              mesma pausa do botão ⏸ Pausar.
            </p>
            <p className="rounded-md bg-secondary px-3 py-2">O Regem nunca pausa sozinho: ele sugere, quem decide é você.</p>
          </div>
        </Dialogo>
      )}

      {causaAberta && (
        <GavetaDaCausa
          episodio={{ ...causaAberta, causa: causas[causaAberta.id] ?? causaAberta.causa }}
          esperadoMin={f?.preparoEsperadoMin ?? null}
          aoFechar={() => setCausaAberta(null)}
          aoSalvar={(causa) => {
            setCausas((s) => ({ ...s, [causaAberta.id]: causa }));
            setCausaAberta(null);
            recarregar();
          }}
        />
      )}
    </div>
  );
}

/** "Os pedidos que saíram nos últimos 45 min levaram 27 min; o normal para este movimento é 12 min". */
function textoDoLento(t: TempoAgora, ep: EpisodioAberto): string {
  const f = t.foto;
  const levou = f?.preparoMedidoMin ?? ep.picoPreparoMin;
  const normal = f?.preparoEsperadoMin ?? ep.esperadoMin;
  const a = levou != null ? `Os pedidos que saíram nos últimos 45 min levaram ${minutos(levou)} min` : 'Os pedidos estão saindo mais devagar';
  return normal != null ? `${a}; o normal para este movimento é ${minutos(normal)} min` : a;
}

function Faixa({ tom, children }: { tom: 'neutra' | 'crit' | 'warn'; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border px-4 py-2',
        tom === 'crit' ? 'border-destructive bg-destructive/10' : tom === 'warn' ? 'border-warn/50 bg-warn/10' : 'border-border bg-card',
      )}
    >
      {children}
    </div>
  );
}

function Linha({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg border border-border bg-card px-4 py-2 text-xs text-muted-foreground">{children}</p>;
}
