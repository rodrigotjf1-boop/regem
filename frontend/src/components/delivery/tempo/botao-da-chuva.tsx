'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Selo } from '@/components/ui/lista';
import { hhmm, type TempoAgora } from '@/lib/tempo-estimado';

/**
 * "Está chovendo" / "Parou de chover" (POST /tempo-estimado/chuva): devolve o tempo de depois (a marca nova já vale). Nunca
 * rejeita: a falha vira o aviso com o motivo do servidor ("Sem conexão com a nuvem agora…").
 */
export async function marcarChuva(chovendo: boolean, receber: (t: TempoAgora) => void): Promise<boolean> {
  try {
    const t = (await api.tempoChuva(chovendo)) as TempoAgora;
    receber(t);
    if (chovendo) {
      const extra = t.ajustes?.extraChuvaMin;
      const ate = t.chuva?.ate ? ` até ${hhmm(t.chuva.ate)}` : '';
      toast.success(`Chuva anotada: ${extra != null ? `+${extra} min no trajeto` : 'o extra da chuva entra no trajeto'}${ate}. O atendente passa a explicar a demora pela chuva.`);
    } else {
      toast.success('Sem chuva. O extra sai da conta na próxima leitura.');
    }
    return true;
  } catch (e) {
    toast.error(e instanceof Error ? e.message : 'Não deu para marcar a chuva agora.');
    return false;
  }
}

/**
 * O botão "🌧 Está chovendo" da barra do painel (protótipo `regem-tempo-estimado`, aba Painel): soma o extra da chuva ao trajeto
 * por 2 horas; apertado, mostra-se ligado (`aria-pressed`) e o toque desliga ("Parou de chover"). Com a chuva medida pela
 * estação do INMET, vira um selo (a marca é da estação, não de quem está no painel). Só presidente, gerente e supervisão.
 */
export function BotaoDaChuva({ tempo, receber }: { tempo: TempoAgora | null; receber: (t: TempoAgora) => void }) {
  const [ocupado, setOcupado] = useState(false);
  // Sem loja escolhida ou sem a nuvem, não há onde marcar: o botão some (a faixa diz o porquê).
  if (!tempo || tempo.escolhaALoja || !tempo.unidadeId || tempo.semConexao) return null;
  if (tempo.chuva?.fonte === 'inmet')
    return (
      <Selo tom="info">
        <span aria-hidden="true">🌧</span> Chuva pela estação do INMET
      </Selo>
    );
  const ligado = !!tempo.chuva;
  return (
    <button
      type="button"
      aria-pressed={ligado}
      disabled={ocupado}
      title={ligado ? `Chovendo desde ${hhmm(tempo.chuva!.desde)} · vale até ${hhmm(tempo.chuva!.ate)} — toque se parou de chover` : 'Soma o extra da chuva ao trajeto por 2 horas'}
      onClick={async () => {
        setOcupado(true);
        await marcarChuva(!ligado, receber);
        setOcupado(false);
      }}
      className={`flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md border px-2 text-sm font-medium disabled:opacity-60 ${
        ligado ? 'border-info bg-info/15 text-foreground' : 'border-border text-foreground hover:border-primary/50'
      }`}
    >
      <span aria-hidden="true">🌧</span> Está chovendo
    </button>
  );
}
