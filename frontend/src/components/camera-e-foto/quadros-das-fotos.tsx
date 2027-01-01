'use client';

import { Bloco } from '@/components/conciliacao/quadro';
import { LinhaDoQuadro } from '@/components/lucro/pecas';
import { BotaoDaLinha, Dica } from '@/components/seguranca-alimentos/pecas';
import { aQueCai, doMes, PARTE_RUIM, parteIgual, type FotosDoMes, type PedeVoce, type QuandoAcabando, type SemanasDaLoja } from '@/lib/padrao-por-foto';
import { cn } from '@/lib/utils';

// OS QUADROS DO ALTO DAS FOTOS: o que pede a pessoa, a semana e as fotos do mês. O número está sempre escrito: a barra só ajuda.

/** Mais que isso, o resto está na lista. */
const NO_QUADRO = 5;

export function OQuePedeVoce({ pede, podeGravar, aoFazer }: { pede: readonly PedeVoce[]; podeGravar: boolean; aoFazer: (p: PedeVoce) => void }) {
  return (
    <Bloco titulo="O que pede você">
      {pede.length === 0 ? (
        <p className="text-sm">Nada agora.</p>
      ) : (
        <ol className="divide-y divide-border">
          {pede.slice(0, NO_QUADRO).map((p, i) => (
            <LinhaDoQuadro key={`${p.faz}:${p.id}`} n={i + 1} titulo={p.nome} texto={p.texto}>
              {podeGravar && <BotaoDaLinha rotulo={p.faz === 'mandar' ? 'Mandar a certa' : 'Pedir outra'} de={p.nome} tom={i ? 'outline' : 'default'} aoClicar={() => aoFazer(p)} />}
            </LinhaDoQuadro>
          ))}
        </ol>
      )}
      {pede.length > NO_QUADRO && <Dica>E mais {pede.length - NO_QUADRO} na lista.</Dica>}
      <Dica>A foto certa aparece na tela da cozinha. Ninguém é apontado.</Dica>
    </Bloco>
  );
}

/** O nome, o número escrito e a barra embaixo. */
export function ABarra({ rotulo, valor, detalhe, parte, ruim = false }: { rotulo: string; valor: string; detalhe?: string; parte: number; ruim?: boolean }) {
  return (
    <li className="space-y-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
        <span className="min-w-0 break-words font-semibold">{rotulo}</span>
        <span className="font-mono font-bold">{valor}</span>
      </div>
      {detalhe && <p className="break-words text-sm">{detalhe}</p>}
      <div className="h-2 rounded-full bg-secondary" aria-hidden="true">
        <div className={cn('h-2 rounded-full', ruim ? 'bg-destructive' : 'bg-[hsl(var(--dado))]')} style={{ width: `${parte > 0 ? Math.min(100, Math.max(2, parte)) : 0}%` }} />
      </div>
    </li>
  );
}

export function SemanaASemana({ semanas }: { semanas: readonly SemanasDaLoja[] }) {
  return (
    <Bloco titulo="Semana a semana">
      <p className="text-sm">Quantas fotos ficaram iguais à certa:</p>
      <ul className="space-y-3">
        {semanas.map((l) => {
          const esta = l.semanas[l.semanas.length - 1];
          const parte = parteIgual(esta);
          return parte === null ? (
            <li key={l.lojaId} className="break-words text-sm">
              <b>{l.loja}</b>: nenhuma foto lida nesta semana.
            </li>
          ) : (
            <ABarra key={l.lojaId} rotulo={l.loja} valor={`${parte}%`} detalhe={`${esta.iguais} de ${esta.total} nesta semana`} parte={parte} ruim={parte < PARTE_RUIM} />
          );
        })}
      </ul>
      {semanas.map((l) => {
        const cai = aQueCai(l);
        return cai && <Dica key={l.lojaId}>{cai}</Dica>;
      })}
    </Bloco>
  );
}

export function AsFotosDoMes({ mes, quando }: { mes: FotosDoMes; quando: QuandoAcabando }) {
  return (
    <Bloco titulo="As fotos deste mês">
      <ul>
        <ABarra rotulo="Usadas" valor={`${mes.usadas.toLocaleString('pt-BR')} de ${mes.total.toLocaleString('pt-BR')}`} parte={mes.total ? (mes.usadas / mes.total) * 100 : 100} ruim={mes.lendo === 'nada'} />
      </ul>
      <Dica>{doMes(mes, quando)}</Dica>
    </Bloco>
  );
}
