'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiLucro } from '@/lib/api-lucro';
import { ondePreencher, textoDaTarefa, type Tarefa } from '@/lib/lucro-do-prato';
import { toast } from '@/lib/toast';
import { Bloco } from '@/components/conciliacao/quadro';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { LinhaDoQuadro, LINK_DE_BOTAO } from './pecas';

// O QUE O GERENTE TEM PARA FAZER (LP-14): completar a ficha que falta e conferir a nota em que o insumo subiu. Nenhum custo, sobra nem taxa.

export function TarefasDoGerente({ tarefas, hoje, aoConferir }: { tarefas: readonly Tarefa[]; hoje: string; aoConferir: () => void }) {
  const [indo, setIndo] = useState<string | null>(null);

  const estaCerto = async (chave: string, t: Extract<Tarefa, { tipo: 'nota' }>) => {
    if (indo) return;
    setIndo(chave);
    try {
      await apiLucro.conferirNota(t.itemId, t.dia);
      toast.success('Guardado. O custo dos pratos fica como está.');
      aoConferir();
    } catch (e) {
      toast.error(handleApiError(e, 'Não consegui guardar agora. Tente de novo.'));
      // Outra pessoa já conferiu, ou a nota saiu: a lista de agora diz.
      if (e instanceof ApiError && e.status === 404) aoConferir();
    } finally {
      setIndo(null);
    }
  };

  return (
    <Bloco titulo="O que pede você">
      {tarefas.length === 0 ? (
        <p className="text-sm">Nada pede você agora: as fichas estão completas, e nenhuma nota espera conferência.</p>
      ) : (
        <>
          <ol className="divide-y divide-border">
            {tarefas.map((t, i) => {
              const { chave, titulo, texto } = textoDaTarefa(t, hoje);
              if (t.tipo === 'nota')
                return (
                  <LinhaDoQuadro key={chave} n={i + 1} titulo={titulo} texto={texto}>
                    <Button type="button" size="sm" variant="outline" disabled={indo === chave} aria-label={`Está certo: ${titulo}`} onClick={() => void estaCerto(chave, t)}>
                      {indo === chave ? 'Um instante…' : 'Está certo'}
                    </Button>
                  </LinhaDoQuadro>
                );
              const onde = ondePreencher(t.falta);
              return (
                <LinhaDoQuadro key={chave} n={i + 1} titulo={titulo} texto={`${texto} ${onde.dica}`}>
                  <Link href={onde.href} className={LINK_DE_BOTAO} aria-label={`${onde.rotulo}: ${t.nome}`}>
                    {onde.rotulo}
                  </Link>
                </LinhaDoQuadro>
              );
            })}
          </ol>
          {tarefas.some((t) => t.tipo === 'nota') && <p className={`break-words text-sm ${texto2}`}>A nota entrou errada? Corrija em Estoque › Recebimento, e o custo se refaz.</p>}
        </>
      )}
    </Bloco>
  );
}
