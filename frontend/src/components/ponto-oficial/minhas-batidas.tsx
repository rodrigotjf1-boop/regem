'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiPontoOficial } from '@/lib/api-ponto-oficial';
import { diaCurto, diaEHora, fraseDoMotivo, horaCurta, quandoFoi, ROTULO_DA_BATIDA, type MinhasBatidas } from '@/lib/ponto-oficial';
import { Button } from '@/components/ui/button';

// O "MEU PONTO" NA LOJA DA SECULLUM (protótipo `regem-ponto-secullum.html`, aba "Terminal do Regem" › "Meu ponto", aprovado
// pelo dono em 19/12/2026): no lugar das marcações do Regem (a loja não marca no Regem), a pessoa confere as PRÓPRIAS batidas
// da Secullum — hoje em destaque, com a escala, e os 6 dias antes —, separando "não li" de "não bateu" (V37). Só na nuvem: no
// servidor da loja (NEXT_PUBLIC_EDGE=1) as cópias da Secullum não existem, e a tela diz onde ver.

const NO_SERVIDOR_DA_LOJA = process.env.NEXT_PUBLIC_EDGE === '1';

function textoDoDia(d: MinhasBatidas['dias'][number]): string {
  if (d.situacao === 'nao_lido') return 'Ainda não lido da Secullum';
  if (d.situacao === 'sem_batida') return d.escala ? 'Sem batida na Secullum' : 'Sem batida (sem escala)';
  return d.batidas.map((b) => `${ROTULO_DA_BATIDA[b.tipo]} ${diaEHora(b.instante)?.hora ?? '—'}`).join(' · ');
}

export function MinhasBatidasDaSecullum({ hoje }: { hoje: string }) {
  const [dados, setDados] = useState<MinhasBatidas | null>(null);
  const [erro, setErro] = useState('');
  const pedido = useRef(0);

  const ler = useCallback(async () => {
    const meu = ++pedido.current;
    setErro('');
    try {
      const r = await apiPontoOficial.minhasBatidas();
      if (meu === pedido.current) setDados(r);
    } catch (e) {
      if (meu === pedido.current) setErro(e instanceof Error ? e.message : 'Não deu para ler as suas batidas.');
    }
  }, []);

  useEffect(() => {
    if (!NO_SERVIDOR_DA_LOJA) void ler();
  }, [ler]);

  if (NO_SERVIDOR_DA_LOJA)
    return (
      <p className="text-xs text-muted-foreground">
        As suas batidas da Secullum aparecem no Regem da nuvem (app.dmsregem.com), em Tarefas › Meu ponto.
      </p>
    );
  if (erro)
    return (
      <div className="space-y-2" role="alert">
        <p className="text-sm text-destructive">{erro}</p>
        <Button type="button" variant="outline" size="sm" onClick={() => void ler()}>
          Tentar de novo
        </Button>
      </div>
    );
  if (!dados) return <p className="text-xs text-muted-foreground">Carregando as suas batidas da Secullum…</p>;
  if (!dados.ligado) return <p className="text-sm text-muted-foreground">{fraseDoMotivo(dados.motivo)}</p>;
  const [deHoje, ...antes] = dados.dias;
  return (
    <div className="space-y-3">
      {deHoje && (
        <section aria-labelledby="minhas-batidas-hoje" className="rounded-lg border border-border p-3">
          <h3 id="minhas-batidas-hoje" className="font-display text-sm font-bold">
            Hoje · {diaCurto(deHoje.data, true)}
          </h3>
          <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Escala</dt>
            <dd className="min-w-0">{deHoje.escala ? `${horaCurta(deHoje.escala.inicio)} às ${horaCurta(deHoje.escala.fim)}` : 'Sem escala hoje'}</dd>
            {deHoje.batidas.length ? (
              deHoje.batidas.map((b, i) => (
                <div key={`${b.tipo}-${b.instante}-${i}`} className="contents">
                  <dt className="text-muted-foreground">{ROTULO_DA_BATIDA[b.tipo]}</dt>
                  <dd className="font-mono">{diaEHora(b.instante)?.hora ?? '—'}</dd>
                </div>
              ))
            ) : (
              <>
                <dt className="text-muted-foreground">Batidas</dt>
                <dd className="min-w-0">{textoDoDia(deHoje)}</dd>
              </>
            )}
          </dl>
          <p className="mt-2 text-xs text-muted-foreground">
            {dados.lidoEm ? `Lido da Secullum ${quandoFoi(dados.lidoEm, hoje).toLowerCase()}.` : 'A Secullum ainda não foi lida.'} O comprovante de cada
            batida é o do aparelho em que você bateu.
          </p>
        </section>
      )}
      {antes.length > 0 && (
        <section aria-labelledby="minhas-batidas-antes">
          <h3 id="minhas-batidas-antes" className="mb-1.5 text-xs font-medium text-muted-foreground">
            Os dias anteriores
          </h3>
          <ul className="space-y-1 text-sm">
            {antes.map((d) => (
              <li key={d.data} className="flex flex-wrap gap-x-2 border-b border-border/60 pb-1 last:border-0">
                <span className="font-mono text-xs text-muted-foreground">{diaCurto(d.data, true)}</span>
                <span className="min-w-0 break-words">{textoDoDia(d)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
