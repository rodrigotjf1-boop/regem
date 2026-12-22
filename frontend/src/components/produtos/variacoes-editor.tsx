'use client';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { Variacao } from '@/components/produtos/types';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Cada variação tem os dois preços (mig 609, `regem-preco-balcao-cardapio.html`): o do balcão (PDV, comanda e mesa,
// totem) e o do cardápio digital — vazio = o mesmo do balcão dela. Cada campo com o rótulo à vista, como no protótipo: preenchidos,
// os dois números lado a lado não dizem qual é qual (achado 5 da revisão).
//
// `podeMudarPreco`: criando, ou com "Ver valores em R$". Sem ele, os dois preços ficam só para ler e "＋ variação" fica travado (a
// variação nova nasce com preço) — o servidor recusa do mesmo jeito (achados 3 e 7). Remover continua livre.
export function VariacoesEditor({
  f,
  set,
  podeMudarPreco,
}: {
  f: any;
  set: (patch: any) => void;
  podeMudarPreco: boolean;
}) {
  const mudar = (i: number, v: Variacao, patch: Partial<Variacao>) => {
    const a = [...f.variacoes];
    a[i] = { ...v, ...patch };
    set({ variacoes: a });
  };
  return (
    <div className="rounded-lg border border-border p-3" role="group" aria-labelledby="variacoes-rotulo">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <Label id="variacoes-rotulo" className="text-xs">Variações (tamanho/unidade · grade)</Label>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!podeMudarPreco}
          onClick={() => set({ variacoes: [...f.variacoes, { nome: '', codigo: '', precoVenda: '', precoCardapio: '', fatorFicha: '1', tamanho: '', cor: '' }] })}
        >
          ＋ variação
        </Button>
      </div>
      {!podeMudarPreco && f.variacoes.length > 0 && (
        <p className="mb-2 text-xs text-muted-foreground">Seu perfil não muda preço: pede &quot;Ver valores em R$&quot;.</p>
      )}
      {f.variacoes.length === 0 && (
        <p className="text-xs text-muted-foreground">
          Ex.: 300ml, 500ml — ou grade tamanho×cor (varejo). Cada uma com o preço no balcão, o preço no cardápio digital (em branco = o do balcão) e o SKU.
        </p>
      )}
      {f.variacoes.map((v: Variacao, i: number) => {
        const n = i + 1;
        const id = (campo: string) => `variacao-${i}-${campo}`;
        return (
          <div key={v.id ?? `nova-${i}`} className="mb-3 grid grid-cols-2 gap-2 border-b border-border pb-3 last:border-b-0 sm:grid-cols-4">
            <Input aria-label={`Nome da variação ${n}`} placeholder="Nome" value={v.nome} onChange={(e) => mudar(i, v, { nome: e.target.value })} />
            <Input aria-label={`Tamanho da variação ${n}`} placeholder="Tamanho" value={v.tamanho} onChange={(e) => mudar(i, v, { tamanho: e.target.value })} />
            <Input aria-label={`Cor da variação ${n}`} placeholder="Cor" value={v.cor} onChange={(e) => mudar(i, v, { cor: e.target.value })} />
            <Input aria-label={`SKU da variação ${n}`} placeholder="SKU" value={v.codigo} onChange={(e) => mudar(i, v, { codigo: e.target.value })} />
            <div className="min-w-0">
              <Label htmlFor={id('balcao')} className="text-xs">
                Preço no balcão
              </Label>
              <Input
                id={id('balcao')}
                type="number"
                placeholder="0,00"
                value={v.precoVenda}
                disabled={!podeMudarPreco}
                onChange={(e) => mudar(i, v, { precoVenda: e.target.value })}
              />
            </div>
            <div className="min-w-0">
              <Label htmlFor={id('cardapio')} className="text-xs">
                Preço no cardápio digital
              </Label>
              <Input
                id={id('cardapio')}
                type="number"
                placeholder="igual ao balcão"
                value={v.precoCardapio ?? ''}
                disabled={!podeMudarPreco}
                onChange={(e) => mudar(i, v, { precoCardapio: e.target.value })}
              />
            </div>
            <div className="min-w-0">
              <Label htmlFor={id('fator')} className="text-xs">
                Fator da ficha
              </Label>
              <Input id={id('fator')} type="number" placeholder="1" value={v.fatorFicha} onChange={(e) => mudar(i, v, { fatorFicha: e.target.value })} />
            </div>
            <div className="flex items-end">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Remover a variação ${v.nome || n}`}
                onClick={() => set({ variacoes: f.variacoes.filter((_: any, x: number) => x !== i) })}
              >
                remover
              </Button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
