'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ApiError, getCategoria } from '@/lib/api';
import { apiDados } from '@/lib/api-dados-da-loja';
import { situacao, type PedidoNoAtendimento } from '@/lib/dados-da-loja';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { Selo, texto2 } from '@/components/ui/lista';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { Linhas } from './pecas';

// O PEDIDO DE DADOS NO ATENDIMENTO (CD-1): o que chegou pelo WhatsApp aparece aqui com o mesmo prazo, e abre em Configurações › Dados e câmeras. É o
// mesmo pedido, em dois lugares. Só presidente e gerente; o servidor decide o que cada um lê.

const LER_A_CADA_MS = 5 * 60_000;
const LIGACAO = 'whitespace-nowrap font-semibold text-foreground underline underline-offset-2';

export function PedidosDeDadosNoAtendimento() {
  const [papel, setPapel] = useState<string | null>(null);
  const [itens, setItens] = useState<PedidoNoAtendimento[]>([]);
  const [falhou, setFalhou] = useState(false);
  const ler = useRef(soAMaisNova()).current;
  useEffect(() => setPapel(getCategoria()), []);
  const ve = !NO_SERVIDOR_DA_LOJA && (papel === 'presidente' || papel === 'gerente');

  useEffect(() => {
    if (!ve) return;
    const reler = () =>
      void ler(
        () => apiDados.noAtendimento(),
        (r) => {
          setItens(r.itens ?? []);
          setFalhou(false);
        },
        // A API de antes desta tela responde 404, e quem não alcança a loja, 403: não há o que mostrar. O resto é falha de verdade.
        (e) => setFalhou(!(e instanceof ApiError && (e.status === 404 || e.status === 403))),
      );
    reler();
    const parar = lerComAbaVisivel(reler, LER_A_CADA_MS);
    return () => {
      parar();
      ler.invalidar();
    };
  }, [ler, ve]);

  if (!ve || (!itens.length && !falhou)) return null;
  if (!itens.length)
    return (
      <p role="status" className={`text-sm ${texto2}`}>
        Não consegui ler os pedidos de dados que chegaram pelo WhatsApp. Eles estão em{' '}
        <Link href="/dados-da-loja" className={LIGACAO}>
          Configurações › Dados e câmeras
        </Link>
        .
      </p>
    );
  return (
    <section className="space-y-2" aria-labelledby="atendimento-dados" data-pedidos-de-dados>
      <h3 id="atendimento-dados" className="font-display text-base font-bold">
        Pedidos de dados pelo WhatsApp
      </h3>
      <Linhas
        itens={itens.map((i) => ({
          chave: i.id,
          titulo: i.titulo,
          texto: [i.texto, i.nota].filter(Boolean).join(' · '),
          lado: (
            <span className="flex flex-wrap items-center gap-2">
              <Selo tom={situacao(i.situacao).tom}>{situacao(i.situacao).rotulo}</Selo>
              <Link href={papel === 'presidente' ? `/dados-da-loja?pedido=${encodeURIComponent(i.id)}` : '/dados-da-loja'} className={LIGACAO} aria-label={`Abrir o pedido: ${i.titulo}`}>
                Abrir
              </Link>
            </span>
          ),
        }))}
      />
    </section>
  );
}
