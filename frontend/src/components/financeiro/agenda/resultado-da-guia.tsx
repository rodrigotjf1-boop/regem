'use client';

import { useState, type ReactNode, type RefObject } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { soPorPix, type GuiaMandada } from '@/lib/agenda-obrigacoes';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { BOTAO_DO_PE } from '../contas/pecas';
import { AGuia } from './a-guia';
import { DialogoDaAgenda, type DialogoAberto } from './dialogos';

// A GUIA CONTRA A AGENDA, depois de conferida: a comparação, linha por linha, e o que dá para fazer com ela. A mesma em "Enviar a guia" e na que o escritório mandou pela
// página dele. Lançar continua sendo daqui, com o PIN; a de outro mês, de outra empresa ou repetida fica segurada, com o motivo e sem o botão.

export interface ErroDaGuia {
  texto: string;
  /** A obrigação em que esta mesma guia já está. */
  outra?: string;
}
export function erroAoConferir(e: unknown): ErroDaGuia {
  const outra = e instanceof ApiError && e.code === 'GUIA_DE_OUTRA' ? (e.details as { obrigacaoId?: unknown } | undefined)?.obrigacaoId : undefined;
  return { texto: handleApiError(e, 'Não consegui conferir a guia agora. Nada foi lançado. Tente de novo.'), ...(typeof outra === 'string' ? { outra } : {}) };
}
export function OErroDaGuia({ erro, aoAbrir }: { erro: ErroDaGuia; aoAbrir: (id: string) => void }) {
  const { texto, outra } = erro;
  return (
    <div role="alert" className="space-y-2 rounded-md bg-destructive/10 px-3 py-2">
      <p className="break-words">{texto}</p>
      {outra && (
        <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal" onClick={() => aoAbrir(outra)}>
          Abrir onde ela está
        </Button>
      )}
    </div>
  );
}

export function useResultadoDaGuia({ r, obrigacaoId, alto, enviando, semGuardar = 'Ela não ficou guardada, porque não é desta obrigação.', aoFechar, aoMudar, aoAbrir, aoAjustes, aoConferirLa }: {
  r: GuiaMandada | null;
  /** A que a pessoa escolheu, para quando a resposta não traz a obrigação. */
  obrigacaoId: string;
  alto: RefObject<HTMLHeadingElement | null>;
  enviando: boolean;
  semGuardar?: string;
  aoFechar: () => void;
  aoMudar: () => void;
  aoAbrir: (id: string) => void;
  aoAjustes: () => void;
  /** A guia é de outra obrigação: conferir lá. */
  aoConferirLa: (id: string) => void;
}): { corpo: ReactNode; pe: ReactNode; dialogo: ReactNode } {
  const [dialogo, setDialogo] = useState<DialogoAberto | null>(null);
  if (!r) return { corpo: null, pe: null, dialogo: null };
  const { guia: g, pertenceA, obrigacao: o } = r;
  const lanca = g.acoes.some((a) => a === 'lancar' || a === 'lancar_com_o_contador');
  return {
    corpo: (
      <>
        <h3 ref={alto} tabIndex={-1} className="break-words font-display text-base font-bold outline-none">
          {o ? `${o.nome} (${o.escopo})` : 'A guia contra a agenda'}
        </h3>
        {r.jaEstava && <p className={texto2}>Esta guia já tinha sido mandada. É a mesma, uma vez só.</p>}
        <AGuia g={g} soPix={soPorPix(o?.id ?? obrigacaoId)} />
        {!r.guardada && <p className={texto2}>{semGuardar}</p>}
        {lanca && <p className={texto2}>Lançar põe a guia em Contas a pagar, com os avisos. Não paga.</p>}
      </>
    ),
    pe: (
      <>
        <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={enviando} onClick={aoFechar}>
          {lanca ? 'Agora não' : 'Fechar'}
        </Button>
        {g.acoes.includes('descartar') && o && (
          <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={enviando} onClick={() => setDialogo({ qual: 'descartar', guia: g })}>
            Descartar
          </Button>
        )}
        {o && g.confere !== 'confere' && o.acoes.includes('perguntar') && (
          <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={enviando} onClick={() => setDialogo({ qual: 'perguntar' })}>
            Perguntar ao contador
          </Button>
        )}
        {pertenceA && (
          <Button type="button" className={BOTAO_DO_PE} disabled={enviando} onClick={() => aoConferirLa(pertenceA.id)}>
            {enviando ? 'Conferindo…' : `É de ${pertenceA.nome}: conferir lá`}
          </Button>
        )}
        {lanca && o && (
          <Button type="button" className={BOTAO_DO_PE} disabled={enviando} onClick={() => setDialogo({ qual: 'lancar', guia: g })}>
            {g.acoes.includes('lancar') ? 'Lançar com o PIN' : 'O contador confirmou: lançar'}
          </Button>
        )}
        {!lanca && !pertenceA && o && g.contaId && (
          <Button type="button" className={BOTAO_DO_PE} onClick={() => aoAbrir(o.id)}>
            Abrir a obrigação
          </Button>
        )}
      </>
    ),
    dialogo: dialogo && o && (
      <DialogoDaAgenda
        aberto={dialogo}
        o={o}
        aoFechar={() => setDialogo(null)}
        aoMudar={() => {
          aoMudar();
          aoAbrir(o.id);
        }}
        aoAjustes={aoAjustes}
      />
    ),
  };
}
