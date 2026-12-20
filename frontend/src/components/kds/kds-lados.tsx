'use client';

import type { ReactNode } from 'react';

// A TELA DIVIDIDA EM PARES E ÍMPARES (pedido do dono, 20/12/2026): uma tela para duas pessoas montando — as senhas pares à
// esquerda e as ímpares à direita, cada metade com a sua rolagem e a sua contagem. Liga e desliga pelo código do teclado
// (5555 de fábrica), pelo ⚙ ou pela abertura configurada em Produção & KDS. O lado sai do número GRANDE do cartão
// (`ladoDaSenha`, em `lib/kds-fila`). No celular as metades ficam uma embaixo da outra.

export type MetadeDaTela = { quantos: number; corpo: ReactNode };

export function KdsLados({ par, impar, unidade = ['pedido', 'pedidos'] }: { par: MetadeDaTela; impar: MetadeDaTela; unidade?: [string, string] }) {
  return (
    <div className="k-lados" data-kds-dividida>
      {(
        [
          ['par', 'Senhas pares', 'Nenhuma senha par agora', par],
          ['impar', 'Senhas ímpares', 'Nenhuma senha ímpar agora', impar],
        ] as const
      ).map(([lado, titulo, vazio, m]) => (
        <section key={lado} className="k-metade" aria-labelledby={`kds-lado-${lado}`} data-kds-lado={lado}>
          <h2 id={`kds-lado-${lado}`} className="k-metade-tit">
            <span>{titulo}</span>
            <span className="k-metade-n">{m.quantos}</span>
            <span className="k-sr">{m.quantos === 1 ? unidade[0] : unidade[1]}</span>
          </h2>
          <div className="k-metade-rolagem">{m.quantos > 0 ? m.corpo : <p className="k-metade-vazia">{vazio}</p>}</div>
        </section>
      ))}
    </div>
  );
}
