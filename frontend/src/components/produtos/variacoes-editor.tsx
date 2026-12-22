'use client';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { Variacao } from '@/components/produtos/types';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Cada variação tem os dois preços (mig 609, `regem-preco-balcao-cardapio.html`): o do balcão (PDV, comanda e mesa,
// totem) e o do cardápio digital — vazio = o mesmo do balcão dela.
export function VariacoesEditor({
  f,
  set,
}: {
  f: any;
  set: (patch: any) => void;
}) {
  const mudar = (i: number, v: Variacao, patch: Partial<Variacao>) => {
    const a = [...f.variacoes];
    a[i] = { ...v, ...patch };
    set({ variacoes: a });
  };
  return (
    <div className="rounded-lg border border-border p-3" role="group" aria-labelledby="variacoes-rotulo">
      <div className="mb-2 flex items-center justify-between">
        <Label id="variacoes-rotulo" className="text-xs">Variações (tamanho/unidade · grade)</Label>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => set({ variacoes: [...f.variacoes, { nome: '', codigo: '', precoVenda: '', precoCardapio: '', fatorFicha: '1', tamanho: '', cor: '' }] })}
        >
          ＋ variação
        </Button>
      </div>
      {f.variacoes.length === 0 && (
        <p className="text-xs text-muted-foreground">
          Ex.: 300ml, 500ml — ou grade tamanho×cor (varejo). Cada uma com o preço no balcão, o preço no cardápio digital (em branco = o do balcão) e o SKU.
        </p>
      )}
      {f.variacoes.map((v: Variacao, i: number) => {
        const n = i + 1;
        return (
          <div key={i} className="mb-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Input aria-label={`Nome da variação ${n}`} placeholder="Nome" value={v.nome} onChange={(e) => mudar(i, v, { nome: e.target.value })} />
            <Input aria-label={`Tamanho da variação ${n}`} placeholder="Tamanho" value={v.tamanho} onChange={(e) => mudar(i, v, { tamanho: e.target.value })} />
            <Input aria-label={`Cor da variação ${n}`} placeholder="Cor" value={v.cor} onChange={(e) => mudar(i, v, { cor: e.target.value })} />
            <Input aria-label={`SKU da variação ${n}`} placeholder="SKU" value={v.codigo} onChange={(e) => mudar(i, v, { codigo: e.target.value })} />
            <Input
              type="number"
              aria-label={`Preço no balcão da variação ${n} (R$)`}
              placeholder="Preço no balcão"
              value={v.precoVenda}
              onChange={(e) => mudar(i, v, { precoVenda: e.target.value })}
            />
            <Input
              type="number"
              aria-label={`Preço no cardápio digital da variação ${n} (R$) — em branco vale o do balcão`}
              placeholder="Cardápio digital (opcional)"
              value={v.precoCardapio ?? ''}
              onChange={(e) => mudar(i, v, { precoCardapio: e.target.value })}
            />
            <Input type="number" aria-label={`Fator da ficha da variação ${n}`} placeholder="Fator ficha" value={v.fatorFicha} onChange={(e) => mudar(i, v, { fatorFicha: e.target.value })} />
            <Button type="button" variant="ghost" size="sm" onClick={() => set({ variacoes: f.variacoes.filter((_: any, x: number) => x !== i) })}>
              remover
            </Button>
          </div>
        );
      })}
    </div>
  );
}
