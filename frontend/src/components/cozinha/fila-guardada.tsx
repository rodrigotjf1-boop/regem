'use client';

import { Faixa } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { filaDaCozinha } from '@/lib/api-cozinha';
import type { EstadoDaFila } from '@/lib/fila-do-aparelho';
import { ditoDaFila } from './ganchos';

// AS MEDIDAS GUARDADAS NESTE APARELHO: a que foi feita sem conexão aparece com o nome, o grau e a hora de quem mediu, e sobe sozinha. A que
// o servidor recusou fica com o motivo até alguém resolver: nenhuma some calada. A fila só entrega as das lojas de quem está na tela.

export function FaixaDaFila({ fila, lojaId }: { fila: EstadoDaFila; lojaId?: string }) {
  const { recusadas, esperam, titulo, rodape } = ditoDaFila(fila, lojaId);
  return (
    <>
      {recusadas.map((m) => (
        <Faixa key={m.id} tom="critico" aoVivo titulo={m.titulo}>
          <span className="block">{m.motivo}</span>
          <span className="mt-2 flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" disabled={fila.subindo} aria-label={`Tentar de novo: ${m.nome}`} onClick={() => void filaDaCozinha.tentarDeNovo(m.id)}>
              Tentar de novo
            </Button>
            <Button type="button" size="sm" variant="outline" aria-label={`Tirar daqui: ${m.nome}`} onClick={() => void filaDaCozinha.tirarDaqui(m.id)}>
              Tirar daqui
            </Button>
          </span>
        </Faixa>
      ))}
      {esperam.length > 0 && (
        <Faixa tom="aviso" aoVivo titulo={titulo}>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {esperam.map((m) => (
              <li key={m.id} className="break-words">
                <b>{m.nome}</b>: {m.texto}
              </li>
            ))}
          </ul>
          <span className="mt-2 flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 basis-52">{rodape}</span>
            <Button type="button" size="sm" variant="outline" disabled={fila.subindo} onClick={() => void filaDaCozinha.subir()}>
              Tentar agora
            </Button>
          </span>
        </Faixa>
      )}
    </>
  );
}
