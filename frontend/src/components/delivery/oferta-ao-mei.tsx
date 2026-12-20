'use client';

import { Faixa } from '@/components/convocacao/pecas';
import { Button } from '@/components/ui/button';
import { faixaDaOferta, ofertaNoPedido, type Oferta } from '@/lib/oferta-ao-prestador';

// A OFERTA AO MEI PRESTADOR nas telas da loja (frente 5 da contratação; protótipo, aba "Entregadores", o despacho): a faixa do
// "Quem leva?" e a linha do pedido no Painel.

/** A faixa da oferta no "Quem leva?", com o "Desistir da oferta" enquanto ela espera a resposta. */
export function FaixaDaOferta({
  oferta,
  numero,
  falhou,
  desistindo,
  desligado,
  aoDesistir,
}: {
  oferta: Oferta;
  numero: string;
  /** A última releitura não chegou: a faixa é a da leitura anterior. */
  falhou: boolean;
  desistindo: boolean;
  desligado: boolean;
  aoDesistir: () => void;
}) {
  const f = faixaDaOferta(oferta, numero);
  return (
    <div data-oferta={oferta.situacao}>
      <Faixa tom={f.tom} titulo={f.titulo}>
        {f.linhas.map((l) => (
          <span key={l} className="block">
            {l}
          </span>
        ))}
        {falhou && <span className="block font-semibold">Não deu para ler a resposta agora. O Regem tenta de novo sozinho.</span>}
        {oferta.situacao === 'aberta' && (
          <span className="mt-2 block">
            <Button type="button" variant="outline" size="sm" disabled={desligado} onClick={aoDesistir}>
              {desistindo ? 'Desistindo…' : 'Desistir da oferta'}
            </Button>
          </span>
        )}
      </Faixa>
    </div>
  );
}

/** "Oferecido a Elias às 20h41 · vale até 20h46" no pedido que espera sair. */
export function OfertaNoPedido({ oferta }: { oferta: Oferta | undefined }) {
  const o = ofertaNoPedido(oferta);
  if (!o) return null;
  return (
    <p
      className={`m-0 min-w-0 whitespace-normal break-words rounded-md border px-2 py-1 text-xs ${o.esperando ? 'border-border bg-secondary' : 'border-warn/40 bg-warn/10'}`}
      data-oferta-no-pedido={oferta?.situacao}
    >
      <span aria-hidden="true">🛵 </span>
      {o.texto}
    </p>
  );
}
