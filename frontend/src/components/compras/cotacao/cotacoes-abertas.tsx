'use client';

import { ChevronRight } from 'lucide-react';
import type { CotacaoNaLista } from '@/lib/cotacoes';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import type { Leitura } from '@/components/relatorios/leitura';
import type { CotacaoAAbrir } from './nova-cotacao';

/** As cotações abertas, em cima da lista dos preços. A leitura delas falha sozinha: os preços continuam na tela. */
export function CotacoesAbertas({ leitura, podeCotar, aoAbrir }: {
  leitura: Leitura<CotacaoNaLista[]>;
  podeCotar: boolean;
  aoAbrir: (c: CotacaoAAbrir) => void;
}) {
  const { dados, erro, falhaAoAtualizar, carregando, recarregar } = leitura;
  const falhou = erro || falhaAoAtualizar;
  const variasLojas = new Set(dados?.map((c) => c.loja.id)).size > 1;
  return (
    <>
      {falhou && (
        <Faixa tom="aviso" alerta titulo={dados ? 'Não consegui atualizar as cotações.' : 'Não consegui carregar as cotações agora.'} texto={falhou}>
          <Button type="button" variant="outline" size="sm" className="mt-2 bg-card" onClick={recarregar} disabled={carregando}>{carregando ? 'Tentando…' : 'Tentar de novo'}</Button>
        </Faixa>
      )}
      {dados && dados.length > 0 && (
        <div className="space-y-2" role="group" aria-labelledby="cotacoes-abertas">
          <h3 id="cotacoes-abertas" className="font-display text-base font-bold">{dados.length === 1 ? 'Uma cotação aberta' : `${dados.length} cotações abertas`}</h3>
          <ul className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
            {dados.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => aoAbrir(c)}
                  className="flex min-h-11 w-full items-center gap-2 rounded-md border border-primary bg-card p-3 text-left text-sm hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <span className="min-w-0 flex-1">
                    <b className="block break-words">{c.titulo}</b>
                    <span className="block break-words">{c.andamento}</span>
                    <span className={`block break-words text-xs ${texto2}`}>{[variasLojas && c.loja.nome, `Aberta ${c.quando}`].filter(Boolean).join(' · ')}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 flex-none" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {dados?.length === 0 && podeCotar && <p className={`break-words text-sm ${texto2}`}>Nenhuma cotação aberta. Para pedir uma, abra um insumo na lista.</p>}
    </>
  );
}
