'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Parte, SemDados } from '@/components/relatorios/bloco';
import { useLeitura } from '@/components/relatorios/leitura';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Selo, texto2 } from '@/components/ui/lista';
import { apiConferenciaFiscal } from '@/lib/api-conferencia-fiscal';
import { tomDoItem, type Filtros, type ItemDaLoja, type NotaDeMarco } from '@/lib/conferencia-fiscal';
import { cn } from '@/lib/utils';

type Acoes = {
  aoFiltrar: (f: Filtros) => void;
  /** Nula para quem não faz a nota de teste. */
  aoAbrirTeste: ((loja: { id: string; nome: string }) => void) | null;
};

/** "A nota de 01/03/2027": o que cada loja precisa ter até lá. O gerente vê só a loja dele — quem recorta é o servidor. */
export function BlocoNotaDeMarco({ recarga, ...acoes }: Acoes & { recarga: number }) {
  const leitura = useLeitura(() => apiConferenciaFiscal.lojas(), 'lojas', true, recarga);
  return (
    <Card className="min-w-0 space-y-3 p-4">
      <h3 className="font-display text-base font-bold">A nota de 01/03/2027</h3>
      {leitura.semAcesso ? (
        <SemDados>O seu acesso não está ligado a uma loja. Peça ao presidente para ligar.</SemDados>
      ) : (
        <Parte leitura={leitura} oQue="o que falta em cada loja">
          {(d) => <Lojas d={d} {...acoes} />}
        </Parte>
      )}
    </Card>
  );
}

function Lojas({ d, aoFiltrar, aoAbrirTeste }: Acoes & { d: NotaDeMarco }) {
  const [qual, setQual] = useState<string | null>(null);
  const loja = d.lojas.find((l) => l.id === qual) ?? d.lojas[0];
  if (!loja) return <SemDados>Nenhuma loja com a configuração fiscal.</SemDados>;
  return (
    <div className="space-y-3 text-sm">
      <p>{d.marco.texto}</p>
      {d.lojas.length > 1 && (
        <div role="group" aria-label="Loja" className="flex flex-wrap gap-2">
          {d.lojas.map((l) => (
            <button
              key={l.id}
              type="button"
              aria-pressed={l.id === loja.id}
              onClick={() => setQual(l.id)}
              className={cn(
                'min-h-10 max-w-full break-words rounded-md border px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                l.id === loja.id ? 'border-foreground bg-foreground text-background' : `border-input bg-card ${texto2} hover:text-foreground`,
              )}
            >
              {l.nome}
            </button>
          ))}
        </div>
      )}
      <p className={`break-words ${texto2}`}>
        {d.lojas.length === 1 && `${loja.nome} · `}
        {loja.regime.rotulo} · {loja.emiteRotulo}. {loja.regime.detalhe}
      </p>
      <ul className="divide-y divide-border">
        {loja.itens.map((i) => (
          <Item
            key={i.chave}
            i={i}
            aoFiltrar={aoFiltrar}
            aoAbrir={i.chave === 'nota_teste' && i.situacao !== 'nao_vale' && aoAbrirTeste ? () => aoAbrirTeste({ id: loja.id, nome: loja.nome }) : null}
          />
        ))}
      </ul>
    </div>
  );
}

function Item({ i, aoFiltrar, aoAbrir }: { i: ItemDaLoja; aoFiltrar: (f: Filtros) => void; aoAbrir: (() => void) | null }) {
  const lista = i.lista;
  return (
    <li className="py-2" data-item-da-loja={i.chave}>
      {/* A situação fica ao lado do título em toda largura: embaixo do botão, ela parecia ser do item seguinte. */}
      <span className="flex items-start justify-between gap-x-3">
        <b className="min-w-0 break-words">{i.titulo}</b>
        <span className="flex-none">
          <Selo tom={tomDoItem(i)}>{i.rotulo}</Selo>
        </span>
      </span>
      {i.detalhe && <span className={`block break-words ${texto2}`}>{i.detalhe}</span>}
      {i.onde && (
        <Link href={i.onde.rota} className="inline-flex min-h-10 items-center rounded font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {i.onde.texto}
        </Link>
      )}
      {lista && (
        <Button type="button" variant="outline" size="sm" className="mt-1" onClick={() => aoFiltrar({ situacao: lista.situacao, campo: lista.campo ?? '', busca: '' })}>
          Ver os produtos
        </Button>
      )}
      {aoAbrir && (
        <Button type="button" variant="outline" size="sm" className="mt-1" onClick={aoAbrir}>
          Abrir a nota de teste
        </Button>
      )}
    </li>
  );
}
