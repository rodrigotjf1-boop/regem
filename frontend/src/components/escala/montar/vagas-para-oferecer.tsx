'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Selo } from '@/components/ui/lista';
import { Faixa, Secao } from '@/components/convocacao/pecas';
import { GavetaOferecer } from '@/components/convocacao/gaveta-oferecer';
import { usePodeConvocar } from '@/components/convocacao/use-pode-convocar';
import { diaCurto, type Publicacao } from '@/lib/escala-montagem';

// OS TURNOS SEM GENTE DEPOIS DE PUBLICAR (fase E3): cada um virou uma vaga na Escala, e quem convoca oferece dali mesmo, pela gaveta de
// sempre (`GavetaOferecer`) — é ela que diz se o turno já foi oferecido, já tem gente ou não dá para oferecer.

export function VagasParaOferecer({ vagas }: { vagas: Publicacao['vagasAbertas'] }) {
  const podeConvocar = usePodeConvocar();
  const [aberta, setAberta] = useState<string | null>(null);
  const [oferecidas, setOferecidas] = useState<Set<string>>(new Set());
  const [faixa, setFaixa] = useState<string | null>(null);
  return (
    <Secao id="vagas-para-oferecer" titulo="Turnos sem gente, abertos na Escala">
      {!podeConvocar && <p className="max-w-3xl text-sm">Cada um está na Escala como vaga: abra a vaga e escolha quem trabalha.</p>}
      {faixa && (
        <Faixa tom="ok" titulo="Turno oferecido.">
          {faixa}
        </Faixa>
      )}
      <ul className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
        {vagas.map((v) => (
          <li key={v.id} className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-border p-3 text-sm">
            <span className="min-w-0 flex-1 basis-40 break-words">
              <b className="font-mono text-xs">{diaCurto(v.d)}</b> · {v.funcao}
              {v.horario && <span className="block font-mono text-xs">{v.horario}</span>}
            </span>
            {podeConvocar &&
              (oferecidas.has(v.id) ? (
                <Selo tom="ok">oferecido</Selo>
              ) : (
                <Button type="button" size="sm" variant="outline" aria-label={`Oferecer o turno de ${diaCurto(v.d)}, ${v.funcao}`} onClick={() => setAberta(v.id)}>
                  Oferecer o turno
                </Button>
              ))}
          </li>
        ))}
      </ul>
      {aberta && (
        <GavetaOferecer
          alocacaoId={aberta}
          aoFechar={() => setAberta(null)}
          aoOferecido={(r) => {
            setFaixa(r.faixa);
            setOferecidas((s) => new Set(s).add(aberta));
          }}
        />
      )}
    </Secao>
  );
}
