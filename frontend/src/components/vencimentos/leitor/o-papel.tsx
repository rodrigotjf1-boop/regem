'use client';

import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import type { FichaNaTela } from '@/lib/api-leitor';
import { trechosDoPapel, type ItemDaFicha } from '@/lib/ficha-do-papel';
import { cn } from '@/lib/utils';

// LEITOR DE DOCUMENTOS — "O papel", ao lado dos campos (protótipo `mockups/regem-leitor-de-documentos.html`, "Ler um papel"): o que foi
// citado de cada página, com o trecho do campo escolhido marcado, e a foto da página quando ela está aqui. O PDF abre em outra aba, na
// página: a política da tela não deixa um arquivo dentro dela.

export type PapelNaTela = {
  /** As fotos das páginas, na ordem (endereços locais). Vazio no PDF e no papel que já estava guardado. */
  fotos: string[];
  /** Abre o arquivo em outra aba, na página. `null` = não há arquivo. */
  abrir: ((pagina: number | null) => void) | null;
};

/** O que está marcado: o trecho de um campo ou uma página inteira (a do que não deu para ler). */
export type Marcado = { campo: string } | { pagina: number } | null;

export type VerNoPapel = { rotulo: string; marca: Marcado; acao: () => void };

/** Onde a pessoa confere um campo: o trecho marcado; sem ele, a foto da página; sem a foto, o arquivo aberto naquela página. */
export function ondeConferir(item: ItemDaFicha, papel: PapelNaTela, marcar: (m: Marcado) => void): VerNoPapel | null {
  if (item.lido?.trecho) return { rotulo: 'Ver no papel', marca: { campo: item.chave }, acao: () => marcar({ campo: item.chave }) };
  const pagina = item.lido?.pagina ?? item.pergunta?.pagina ?? null;
  if (pagina && papel.fotos[pagina - 1]) return { rotulo: 'Ver no papel', marca: { pagina }, acao: () => marcar({ pagina }) };
  const { abrir } = papel;
  if (!abrir || (!pagina && !item.pergunta)) return null;
  return { rotulo: pagina ? `Abrir na página ${pagina}` : 'Abrir o papel', marca: null, acao: () => abrir(pagina) };
}

export const mesmaMarca = (a: Marcado, b: Marcado): boolean =>
  !!a && !!b && ('campo' in a ? 'campo' in b && a.campo === b.campo : 'pagina' in b && a.pagina === b.pagina);

export function OPapel({ ficha, papel, marcado, aoVoltar }: { ficha: FichaNaTela; papel: PapelNaTela; marcado: Marcado; aoVoltar: () => void }) {
  const marcada = useRef<HTMLLIElement>(null);
  // "Ver no papel" leva até lá: no estreito, o papel fica acima dos campos.
  useEffect(() => {
    if (marcado) marcada.current?.scrollIntoView({ block: 'nearest' });
  }, [marcado]);

  const citadas = trechosDoPapel(ficha);
  const paginas = papel.fotos.length
    ? papel.fotos.map((_, i) => citadas.find((c) => c.pagina === i + 1) ?? { pagina: i + 1, trechos: [] })
    : citadas;

  /** De volta ao campo: no largo, os dois estão à vista. */
  const voltar = (
    <button type="button" onClick={aoVoltar} className="min-h-11 rounded-sm text-sm font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden">
      Voltar ao campo
    </button>
  );

  return (
    <div className="space-y-3">
      {papel.abrir && (
        <Button type="button" variant="outline" size="sm" onClick={() => papel.abrir!(null)}>
          Abrir o arquivo
        </Button>
      )}
      {paginas.length === 0 && (
        <p className={`text-sm ${texto2}`}>
          {ficha.campos.length ? 'Nenhum trecho citado. Confira os campos com o papel na mão.' : papel.abrir ? 'Abra o arquivo para ler enquanto preenche.' : 'Preencha com o papel na mão.'}
        </p>
      )}
      {paginas.map((p) => {
        const daPagina = !!marcado && 'pagina' in marcado && marcado.pagina === p.pagina;
        const foto = p.pagina ? papel.fotos[p.pagina - 1] : undefined;
        return (
          <section key={p.pagina ?? 'sem'} className="space-y-2">
            <h4 className={`text-sm font-bold ${texto2}`}>{p.pagina ? `Página ${p.pagina}` : 'Sem a página'}</h4>
            <ul className="space-y-2">
              {(foto || daPagina) && (
                <li ref={daPagina ? marcada : undefined} className={cn('scroll-my-4 rounded-md', daPagina && 'ring-2 ring-ring ring-offset-2')}>
                  {foto ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={foto} alt={`Foto da página ${p.pagina}`} className="max-h-96 w-full rounded-md border border-border bg-secondary object-contain" />
                  ) : null}
                  {daPagina && voltar}
                </li>
              )}
              {p.trechos.map((t) => {
                const este = !!marcado && 'campo' in marcado && marcado.campo === t.chave;
                return (
                  <li
                    key={t.chave}
                    ref={este ? marcada : undefined}
                    className={cn('scroll-my-4 break-words rounded-md border-l-4 px-3 py-2 text-sm', este ? 'border-primary bg-primary/15' : 'border-border bg-secondary/60')}
                  >
                    {t.clausula && <span className={`block text-xs ${texto2}`}>Cláusula {t.clausula}</span>}
                    {este ? <mark className="bg-transparent font-semibold text-foreground">{t.trecho}</mark> : t.trecho}
                    {este && <span className="block">{voltar}</span>}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
