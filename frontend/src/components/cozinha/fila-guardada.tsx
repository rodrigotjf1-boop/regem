'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { acertoDoRelogio, filaDaCozinha, ligarAFila } from '@/lib/api-cozinha';
import { grau, lerGrau } from '@/lib/cozinha';
import type { EstadoDaFila, MedidaGuardada } from '@/lib/fila-do-aparelho';
import { quandoDe } from './hora';

// AS MEDIDAS GUARDADAS NESTE APARELHO: a que foi feita sem conexão aparece com o nome, o grau e a hora de quem mediu, e sobe sozinha. A que
// o servidor recusou fica com o motivo até alguém resolver: nenhuma some calada. A fila só entrega as das lojas de quem está na tela.

const NADA: EstadoDaFila = { itens: [], subindo: false, subiram: 0 };

/** O que a fila deste aparelho tem agora. Enquanto a tela estiver aberta, ela tenta mandar. */
export function useFilaDaCozinha(): EstadoDaFila {
  useEffect(() => ligarAFila(), []);
  return useSyncExternalStore(filaDaCozinha.ouvir, filaDaCozinha.estado, () => NADA);
}

/** "3,8 °C". */
export function grauGuardado(m: MedidaGuardada): string {
  const v = lerGrau(m.valor);
  return v === null ? m.valor : grau(v);
}
/** "às 10:41", no relógio da loja da medida. */
export const quandoFoi = (m: MedidaGuardada): string => quandoDe(m.em + ((m.acerto ?? acertoDoRelogio())?.desvio ?? 0), m.loja.fuso);

export function FaixaDaFila({ fila, lojaId }: { fila: EstadoDaFila; lojaId?: string }) {
  const recusadas = fila.itens.filter((m) => m.recusa);
  const esperam = fila.itens.filter((m) => !m.recusa);
  const deOutra = (m: MedidaGuardada) => (lojaId && m.loja.id !== lojaId ? `, ${m.loja.nome}` : '');
  return (
    <>
      {recusadas.map((m) => (
        <Faixa key={m.id} tom="critico" aoVivo titulo={`Esta medida não entrou. ${m.nome}: ${grauGuardado(m)}, ${quandoFoi(m)}${deOutra(m)}`}>
          <span className="block">{m.recusa?.message}</span>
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
        <Faixa tom="aviso" aoVivo titulo={esperam.length === 1 ? '1 medida guardada neste aparelho' : `${esperam.length} medidas guardadas neste aparelho`}>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {esperam.map((m) => (
              <li key={m.id} className="break-words">
                <b>{m.nome}</b>: {grauGuardado(m)}, {quandoFoi(m)}
                {deOutra(m)}
              </li>
            ))}
          </ul>
          <span className="mt-2 flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 basis-52">{fila.subindo ? 'Mandando agora…' : 'Sobem sozinhas quando a conexão voltar.'}</span>
            <Button type="button" size="sm" variant="outline" disabled={fila.subindo} onClick={() => void filaDaCozinha.subir()}>
              Tentar agora
            </Button>
          </span>
        </Faixa>
      )}
    </>
  );
}
