'use client';

import { ditoDaFila } from '@/components/cozinha/ganchos';
import { getUnidadeAtual } from '@/lib/api';
import { filaDaCozinha } from '@/lib/api-cozinha';
import type { EstadoDaFila } from '@/lib/fila-do-aparelho';

/**
 * As medidas da cozinha feitas sem conexão nesta tela, em faixas claras abaixo do cabeçalho: as que esperam sobem sozinhas, e a que o
 * servidor recusou fica com o motivo até alguém resolver.
 */
export function MedidasGuardadas({ fila }: { fila: EstadoDaFila }) {
  if (!fila.itens.length) return null;
  const { recusadas, esperam, titulo, rodape } = ditoDaFila(fila, getUnidadeAtual() ?? undefined);
  return (
    <>
      {recusadas.map((m) => (
        <div key={m.id} className="k-faixa" role="alert">
          <span className="k-ic" aria-hidden="true">
            ⚠
          </span>
          <span>
            <b>{m.titulo}.</b> {m.motivo}
          </span>
          <span className="k-fbts">
            <button type="button" className="k-fbt" disabled={fila.subindo} aria-label={`Tentar de novo: ${m.nome}`} onClick={() => void filaDaCozinha.tentarDeNovo(m.id)}>
              Tentar de novo
            </button>
            <button type="button" className="k-fbt" aria-label={`Tirar daqui: ${m.nome}`} onClick={() => void filaDaCozinha.tirarDaqui(m.id)}>
              Tirar daqui
            </button>
          </span>
        </div>
      ))}
      {esperam.length > 0 && (
        <div className="k-faixa" role="status">
          <span className="k-ic" aria-hidden="true">
            🌡
          </span>
          <span>
            <b>{titulo}.</b> {esperam.map((m) => `${m.nome}: ${m.texto}`).join('; ')}. {rodape}
          </span>
          <span className="k-fbts">
            <button type="button" className="k-fbt" disabled={fila.subindo} onClick={() => void filaDaCozinha.subir()}>
              Tentar agora
            </button>
          </span>
        </div>
      )}
    </>
  );
}
