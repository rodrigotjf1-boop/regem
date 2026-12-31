'use client';

import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FiltroSelect } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { ROTULO_DO_CANAL, ROTULO_DO_TIPO, nomeDaOrigem, type CasoDaFila } from '@/lib/atendimento';
import { NIVEIS, alvoTexto, nivelDoCaso, passouDoAlvo, type TriagemDaLoja } from '@/lib/triagem';
import { cn } from '@/lib/utils';
import type { EtiquetaDoFiltro, FiltrosDaFila, VistaDaFila } from './filtros';
import { NivelEscrito } from './nivel-escrito';

const ESCOLHA =
  'flex min-h-11 w-full items-center gap-2 rounded-md border px-3 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function Escolha({ ligada, quantos, aoTocar, children }: { ligada: boolean; quantos: number; aoTocar: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={ligada} onClick={aoTocar} className={cn(ESCOLHA, ligada ? 'border-primary bg-primary/10' : 'border-input bg-card hover:bg-secondary')}>
      <span className="min-w-0 flex-1 break-words">{children}</span>
      <span className="flex-none font-mono text-xs font-bold">{quantos}</span>
    </button>
  );
}

const ateQuando = (alvo: string) => (/\d/.test(alvo) ? `em até ${alvo}` : alvo);

/** O diálogo do botão de filtro. Cada escolha vale na hora: a fila muda por trás, e a etiqueta debaixo da busca lembra o que está ligado. */
export function FiltroDaFila({
  vista,
  casos,
  filtros,
  aoMudar,
  aoLimpar,
  aoFechar,
  responsaveis,
  eu,
  triagemDaLoja,
  agora,
  quantos,
}: {
  vista: VistaDaFila;
  casos: CasoDaFila[];
  filtros: FiltrosDaFila;
  aoMudar: (f: Partial<FiltrosDaFila>) => void;
  aoLimpar: () => void;
  aoFechar: () => void;
  responsaveis: [id: string, nome: string][];
  eu: string | null;
  triagemDaLoja: TriagemDaLoja;
  agora: number | null;
  /** O que sobrou na lista com os filtros de agora. */
  quantos: number;
}) {
  const semNinguem = casos.filter((c) => !c.responsavelId).length;
  const oQue = vista === 'conversas' ? ['conversa', 'conversas'] : ['caso', 'casos'];
  return (
    <Dialogo
      titulo="Filtrar a fila"
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoLimpar}>
            Limpar filtros
          </Button>
          <Button type="button" onClick={aoFechar}>
            {quantos ? `Ver ${quantos} ${oQue[quantos === 1 ? 0 : 1]}` : 'Voltar à fila'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {vista === 'fila' && (
          <div role="group" aria-labelledby="filtro-prioridade" className="space-y-1.5">
            <p id="filtro-prioridade" className="text-sm font-medium">
              Prioridade
            </p>
            {NIVEIS.map((n) => (
              <Escolha
                key={n}
                ligada={filtros.nivel === n}
                quantos={casos.filter((c) => nivelDoCaso(c) === n).length}
                aoTocar={() => aoMudar({ nivel: filtros.nivel === n ? null : n })}
              >
                <NivelEscrito nivel={n} /> <span className="text-xs text-secondary-foreground">· atender {ateQuando(alvoTexto(n, triagemDaLoja))}</span>
              </Escolha>
            ))}
            <Escolha
              ligada={filtros.passou}
              quantos={agora === null ? 0 : casos.filter((c) => passouDoAlvo(c, agora)).length}
              aoTocar={() => aoMudar({ passou: !filtros.passou })}
            >
              <span className="font-semibold">Passou do alvo</span>
            </Escolha>
          </div>
        )}
        <FiltroSelect
          id="filtro-canal"
          rotulo="Canal"
          valor={filtros.canal}
          aoMudar={(canal) => aoMudar({ canal })}
          todos="Todos"
          opcoes={Object.keys(ROTULO_DO_CANAL).map((v) => ({ v, rotulo: nomeDaOrigem(v) }))}
        />
        {vista !== 'conversas' && (
          <>
            <FiltroSelect
              id="filtro-motivo"
              rotulo="Problema"
              valor={filtros.tipo}
              aoMudar={(tipo) => aoMudar({ tipo })}
              todos="Todos"
              opcoes={Object.entries(ROTULO_DO_TIPO).map(([v, rotulo]) => ({ v, rotulo }))}
            />
            <FiltroSelect
              id="filtro-quem"
              rotulo="Com quem"
              valor={filtros.quem}
              aoMudar={(quem) => aoMudar({ quem })}
              todos="Qualquer um"
              opcoes={[
                { v: '-', rotulo: vista === 'fila' ? `Ninguém ainda (${semNinguem})` : 'Ninguém ainda' },
                ...responsaveis.map(([v, nome]) => ({ v, rotulo: v === eu ? `${nome} (você)` : nome })),
              ]}
            />
          </>
        )}
      </div>
    </Dialogo>
  );
}

/** Os filtros ligados, debaixo da busca: cada um sai com um toque. */
export function EtiquetasDoFiltro({ etiquetas, aoTirar }: { etiquetas: EtiquetaDoFiltro[]; aoTirar: (chave: keyof FiltrosDaFila) => void }) {
  if (!etiquetas.length) return null;
  return (
    <ul aria-label="Filtros ligados" className="flex flex-wrap gap-1.5">
      {etiquetas.map((e) => (
        <li key={e.chave} className="max-w-full">
          <button
            type="button"
            data-filtro={e.chave}
            aria-label={`Tirar o filtro ${e.rotulo}`}
            onClick={() => aoTirar(e.chave)}
            className="inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-full bg-[#FFF0D1] px-3 text-left text-xs font-semibold text-[#694318] hover:bg-[#FCE4B4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:min-h-8"
          >
            <span className="min-w-0 break-words">{e.rotulo}</span>
            <X aria-hidden="true" className="h-3.5 w-3.5 flex-none" />
          </button>
        </li>
      ))}
    </ul>
  );
}
