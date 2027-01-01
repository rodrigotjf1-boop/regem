'use client';

import { useEffect, useRef, useState } from 'react';
import { api, handleApiError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Chave } from '@/components/ui/chave';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { custoDoMes, type OQueOMisterFaz } from '@/lib/para-voce';
import { toast } from '@/lib/toast';

// MISTER › PARA VOCÊ — "O que o Mister faz por você" (só o presidente): ligar e desligar o que ele faz pela loja, pelo MESMO serviço de
// "Avisos e relatórios" (a conferência e a auditoria são as de lá), e a lista dos avisos obrigatórios, que não desligam.

export function OQueOMisterFazPorVoce() {
  const [d, setD] = useState<OQueOMisterFaz | null>(null);
  const [erro, setErro] = useState(false);
  const [gravando, setGravando] = useState<string | null>(null);
  const leitura = useRef(soAMaisNova()).current;

  const ler = () => {
    setErro(false);
    void leitura(() => api.get('/mister/para-voce/faz') as Promise<OQueOMisterFaz>, setD, () => setErro(true));
  };
  useEffect(() => {
    ler();
    return () => leitura.invalidar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const mudar = async (id: string, titulo: string, ligado: boolean) => {
    if (gravando) return;
    setGravando(id);
    leitura.invalidar();
    try {
      setD((await api.patch(`/mister/para-voce/faz/${encodeURIComponent(id)}`, { ligado })) as OQueOMisterFaz);
      toast.success(ligado ? `Ligado: ${titulo.charAt(0).toLowerCase()}${titulo.slice(1)}.` : 'Desligado. Os avisos obrigatórios continuam.');
    } catch (e) {
      toast.error(handleApiError(e));
      ler();
    } finally {
      setGravando(null);
    }
  };

  return (
    <Card className="space-y-3 p-4 sm:p-5" role="region" aria-labelledby="t-faz">
      <div>
        <h2 id="t-faz" className="font-display text-xl font-bold">
          O que o Mister faz por você
        </h2>
        <p className={`max-w-3xl text-sm ${texto2}`}>Desligar vale na hora e fica registrado. {d ? custoDoMes(d.iaDoMesUsd, d.iaDoMesReais) : ''}</p>
      </div>
      {erro && !d ? (
        <div role="alert" className="text-sm">
          <p>Não consegui ler agora o que está ligado.</p>
          <Button type="button" variant="outline" className="mt-2" onClick={ler}>
            Tentar de novo
          </Button>
        </div>
      ) : !d ? (
        <SkeletonList rows={2} />
      ) : (
        <>
          <ul className="divide-y divide-border">
            {d.tarefas.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="break-words font-semibold">{t.titulo}</p>
                  <p className={`break-words text-sm ${texto2}`}>{t.detalhe}</p>
                </div>
                <Chave ligada={t.ligado} rotulo={t.titulo} ocupada={gravando !== null} aoMudar={(l) => void mudar(t.id, t.titulo, l)} />
              </li>
            ))}
          </ul>
          <details className="rounded-lg border border-border px-4 py-1">
            <summary className="flex min-h-11 cursor-pointer items-center font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span>🔒 Avisos obrigatórios ({d.obrigatorios.length}): esses não desligam</span>
            </summary>
            <ul className="grid list-disc gap-1 pb-2 pl-5 text-sm">
              {d.obrigatorios.map((o) => (
                <li key={o.texto} className="break-words">
                  {o.texto}
                  {o.aQualquerHora && <span className={texto2}> (a qualquer hora)</span>}
                </li>
              ))}
            </ul>
            <p className={`pb-3 text-sm ${texto2}`}>Só &quot;PARAR AVISOS&quot; tira esses avisos do WhatsApp. Mesmo assim, eles aparecem aqui e vão ao outro presidente, se houver.</p>
          </details>
        </>
      )}
    </Card>
  );
}
