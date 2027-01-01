'use client';

import { Bloco } from '@/components/conciliacao/quadro';
import { LinhaDoQuadro } from '@/components/lucro/pecas';
import { BotaoDaLinha, Dica } from '@/components/seguranca-alimentos/pecas';
import { NADA_PARA_OLHAR, nosTrinta, oQuePede, partesDosTrinta, type CasoNaLista, type OsTrinta } from '@/lib/caixa-conferido';
import { ABarra } from './quadros-das-fotos';

// OS QUADROS DO ALTO DO CAIXA: o que falta olhar e o mês em números. O número está sempre escrito: a barra só ajuda.

/** Mais que isso, o resto está na lista. */
const NO_QUADRO = 5;

export function OQuePedeVoce({ casos, aoAbrir }: { casos: readonly CasoNaLista[]; aoAbrir: (c: CasoNaLista) => void }) {
  const pede = casos.filter((c) => c.situacao === 'olhar');
  return (
    <Bloco titulo="O que pede você">
      {pede.length === 0 ? (
        <p className="text-sm">{NADA_PARA_OLHAR}</p>
      ) : (
        <ol className="divide-y divide-border">
          {pede.slice(0, NO_QUADRO).map((c, i) => {
            const { titulo, texto } = oQuePede(c);
            return (
              <LinhaDoQuadro key={c.id} n={i + 1} titulo={titulo} texto={texto}>
                <BotaoDaLinha rotulo="Ver" de={`${titulo}, ${c.quando}`} tom={i ? 'outline' : 'default'} aoClicar={() => aoAbrir(c)} />
              </LinhaDoQuadro>
            );
          })}
        </ol>
      )}
      {pede.length > NO_QUADRO && <Dica>E mais {pede.length - NO_QUADRO} na lista.</Dica>}
      <Dica>Este quadro não mostra quem estava no turno. Ouça a equipe antes de concluir.</Dica>
    </Bloco>
  );
}

export function NosUltimosTrintaDias({ t }: { t: OsTrinta }) {
  return (
    <Bloco titulo="Nos últimos 30 dias">
      <p className="text-sm">{nosTrinta(t)}</p>
      {t.turnos > 0 && (
        <ul className="space-y-3">
          {partesDosTrinta(t).map((p) => (
            <ABarra key={p.rotulo} rotulo={p.rotulo} valor={String(p.quantos)} detalhe={p.detalhe} parte={p.parte} ruim={p.ruim} />
          ))}
        </ul>
      )}
    </Bloco>
  );
}
