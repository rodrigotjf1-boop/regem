'use client';

import { useEffect, useState } from 'react';
import { apiDeFora } from '@/lib/api-entregador-de-fora';
import { fraseDoPainel, ONDE } from '@/lib/entregador-de-fora';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { Ir } from './pecas';
import { useDeForaLigado } from './use-de-fora-ligado';

// A FAIXA DO PAINEL DO DELIVERY: o pedido pronto que ninguém da casa leva a tempo, o que o gerente pediu e a corrida que não se sabe se foi.
// Só lê: nunca pede preço ao serviço. Desligada de fábrica (aí nada é lido); sem nada para dizer, ou sem conseguir ler, ela some: o
// despacho com os da casa é o de sempre.

const A_CADA = 60_000;

export function FaixaDoDeFora() {
  const ligado = useDeForaLigado();
  return ligado ? <Faixa /> : null;
}

function Faixa() {
  const [frase, setFrase] = useState<string | null>(null);
  useEffect(() => {
    let viva = true;
    let ultima = '';
    const ler = () =>
      apiDeFora.lista().then(
        (r) => {
          if (!viva || r.agora < ultima) return; // só a leitura mais nova (V64)
          ultima = r.agora;
          setFrase(fraseDoPainel(r));
        },
        () => viva && setFrase(null),
      );
    void ler();
    const parar = lerComAbaVisivel(() => void ler(), A_CADA);
    return () => {
      viva = false;
      parar();
    };
  }, []);
  if (!frase) return null;
  // No celular, o espaço à esquerda é do botão do menu, que flutua sobre o começo do Painel.
  return (
    <section aria-label="Quem leva os pedidos prontos" data-defora-faixa className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-warn/50 bg-warn/10 px-4 py-2 text-sm max-[859px]:pl-14">
      <p role="status" className="min-w-0 flex-1 basis-60 break-words font-semibold">
        {frase}
      </p>
      <Ir para={ONDE.quemLeva}>Quem leva?</Ir>
    </section>
  );
}
