'use client';

import { useEffect, useRef, useState } from 'react';
import { api, handleApiError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Chave } from '@/components/ui/chave';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { instanteEscrito, type QuandoPodeFalar } from '@/lib/para-voce';
import { toast } from '@/lib/toast';

// MISTER › JEITO E MEMÓRIA — "Quando ele pode falar" (protótipo `mockups/regem-mister-para-voce.html`): o horário de ficar quieto e o que a
// pessoa pediu para não mandar. É de quem está logado e só dele (nem o presidente vê o do gerente). É ordem, não palpite: fora do
// horário o Mister guarda e entrega depois, numa mensagem só.

/** `aoMudar`: o horário foi gravado. O perfil, em volta, relê (é a resposta da primeira pergunta do começo). */
export function QuandoElePodeFalar({ aoMudar }: { aoMudar?: () => void } = {}) {
  const [d, setD] = useState<QuandoPodeFalar | null>(null);
  const [erro, setErro] = useState(false);
  const [horas, setHoras] = useState({ das: '', as: '' });
  const [gravando, setGravando] = useState<string | null>(null);
  const leitura = useRef(soAMaisNova()).current;

  const receber = (v: QuandoPodeFalar) => {
    setD(v);
    setHoras(v.quieto ?? v.sugerido);
  };
  const ler = () => {
    setErro(false);
    void leitura(() => api.get('/mister/para-voce/quando') as Promise<QuandoPodeFalar>, receber, () => setErro(true));
  };
  useEffect(() => {
    ler();
    return () => leitura.invalidar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const gravar = async (oque: string, fazer: () => Promise<unknown>, dito: string, aplicar: (v: QuandoPodeFalar) => void) => {
    if (gravando) return false;
    setGravando(oque);
    leitura.invalidar();
    try {
      aplicar((await fazer()) as QuandoPodeFalar);
      toast.success(dito);
      return true;
    } catch (e) {
      toast.error(handleApiError(e));
      return false;
    } finally {
      setGravando(null);
    }
  };
  const salvar = async (ligado: boolean) => {
    const dito = ligado ? `Certo. Fico quieto das ${horas.das} às ${horas.as}.` : 'Certo. Posso falar a qualquer hora.';
    if (await gravar('quieto', () => api.patch('/mister/para-voce/quieto', ligado ? { ligado, ...horas } : { ligado }), dito, receber)) aoMudar?.();
  };

  const ligado = !!d?.quieto;
  const completas = /^\d{2}:\d{2}$/.test(horas.das) && /^\d{2}:\d{2}$/.test(horas.as);
  const iguais = completas && horas.das === horas.as;
  const mudou = !!d?.quieto && (horas.das !== d.quieto.das || horas.as !== d.quieto.as);

  return (
    <Card className="space-y-4 p-4 sm:p-5" role="region" aria-labelledby="t-hora">
      <div>
        <h2 id="t-hora" tabIndex={-1} className="font-display text-xl font-bold outline-none">
          Quando ele pode falar
        </h2>
        <p className={`max-w-3xl text-sm ${texto2}`}>
          Vale só para você. Isto é ordem sua, não palpite dele: fora do horário, ele guarda e entrega depois. Só dois avisos passam a qualquer hora: o computador da loja que parou
          de responder e um celular novo ligado ao Mister.
        </p>
      </div>
      {erro && !d ? (
        <div role="alert" className="text-sm">
          <p>Não consegui ler agora o seu horário.</p>
          <Button type="button" variant="outline" className="mt-2" onClick={ler}>
            Tentar de novo
          </Button>
        </div>
      ) : !d ? (
        <SkeletonList rows={1} />
      ) : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 border-t border-border pt-3">
            <div className="min-w-0 flex-1 basis-56">
              <p className="font-semibold">Ficar quieto</p>
              <p className={`text-sm ${texto2}`}>{d.quieto ? `Das ${d.quieto.das} às ${d.quieto.as}, todos os dias` : 'Desligado: ele fala a qualquer hora'}</p>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <Label htmlFor="pv-das">Das</Label>
                <Input id="pv-das" type="time" className="w-32" value={horas.das} disabled={!!gravando} onChange={(e) => setHoras((h) => ({ ...h, das: e.target.value }))} />
              </div>
              <div>
                <Label htmlFor="pv-as">Às</Label>
                <Input id="pv-as" type="time" className="w-32" value={horas.as} disabled={!!gravando} aria-describedby={iguais ? 'pv-horas-erro' : undefined} onChange={(e) => setHoras((h) => ({ ...h, as: e.target.value }))} />
              </div>
              {mudou && (
                <Button type="button" disabled={!!gravando || !completas || iguais} onClick={() => void salvar(true)}>
                  Salvar o horário
                </Button>
              )}
              <Chave ligada={ligado} rotulo="Ficar quieto" ocupada={!!gravando || (!ligado && (!completas || iguais))} aoMudar={(l) => void salvar(l)} />
            </div>
          </div>
          {iguais && (
            <p id="pv-horas-erro" className="text-sm font-semibold text-destructive" role="alert">
              A hora de começar e a de terminar precisam ser diferentes.
            </p>
          )}
          {!d.whatsapp.ligado && <p className={`text-sm ${texto2}`}>Vale assim que você ligar o seu WhatsApp, em Mister › Pessoas.</p>}

          <section aria-labelledby="t-calados" className="border-t border-border pt-3">
            <h3 id="t-calados" className="font-semibold">
              O que você pediu para ele não mandar <span className={`font-mono text-sm ${texto2}`}>({d.calados.length})</span>
            </h3>
            {d.calados.length === 0 ? (
              <p className={`text-sm ${texto2}`}>Nada. Em &quot;Para você&quot;, cada aviso tem &quot;Não me mande isso&quot; e &quot;Agora não&quot;.</p>
            ) : (
              <ul className="divide-y divide-border">
                {d.calados.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
                    <div className="min-w-0 flex-1 basis-56">
                      <p className="break-words font-semibold">{c.texto}</p>
                      <p className={`break-words text-sm ${texto2}`}>
                        {c.ate ? `volta ${instanteEscrito(c.ate)}` : c.motivo === 'agora_nao' ? 'não fala mais deste caso' : 'só na tela, até você mudar'} · desde {instanteEscrito(c.desde)}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!!gravando}
                      aria-label={`Voltar a mandar: ${c.texto}`}
                      onClick={() => void gravar(c.id, () => api.post(`/mister/para-voce/calados/${c.id}/voltar`, {}), 'Certo. Volto a mandar isso.', (v) => setD((antes) => (antes ? { ...antes, calados: v.calados } : v)))}
                    >
                      Voltar a mandar
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </Card>
  );
}
