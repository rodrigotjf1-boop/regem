'use client';

import Link from 'next/link';
import { linkDaGestao } from '@/lib/cadastro-onde-vende';

/* eslint-disable @typescript-eslint/no-explicit-any */

const brl = (n: number) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// A 99 no EDITAR do produto (protótipo `mockups/regem-conferir-marcar-pelo-codigo.html`, MP-11) — só com "Preço e pausa
// na 99" ligado na empresa. Antes, os "Canais de delivery" mostravam "Ativo no 99food" (= NÃO pausado na 99): quase todos
// apareciam marcados e parecia que estavam na 99. Agora a 99 tem o bloco dela, como o iFood: "Está no cardápio da 99"
// (`na99`) e "Pausado na 99" (o canal '99food' em `canais_pausados`). O preço da 99 muda na Gestão do catálogo; aqui só
// aparece para ler. Ao CRIAR, a 99 se marca no "Onde vende".
export function Campos99({ f, set }: { f: any; set: (patch: any) => void }) {
  const codigo = String(f.codigo ?? '').trim();
  const precoRegem = Number(String(f.precoVenda ?? '').replace(',', '.'));
  const preco99 = Number(String(f.preco99 ?? '').replace(',', '.'));
  const pausados: string[] = Array.isArray(f.canaisPausados) ? f.canaisPausados : [];
  const pausadoNa99 = pausados.includes('99food');
  const setPausado = (pausar: boolean) =>
    set({ canaisPausados: pausar ? [...pausados.filter((c) => c !== '99food'), '99food'] : pausados.filter((c) => c !== '99food') });
  const valorFixo = (texto: string) => (
    <p className="flex h-11 items-center rounded-md border border-dashed border-border px-3 font-mono text-sm">{texto}</p>
  );
  return (
    <section aria-labelledby="secao-99" className="rounded-xl border border-border bg-card p-4">
      <h3 id="secao-99" className="mb-3 font-display text-sm font-bold">
        99
      </h3>
      <div className="flex flex-wrap gap-x-6 gap-y-1">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={f.na99 === true} onChange={(e) => set({ na99: e.target.checked })} className="h-4 w-4 accent-primary" />
          Está no cardápio da 99
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={pausadoNa99} onChange={(e) => setPausado(e.target.checked)} className="h-4 w-4 accent-primary" />
          Pausado na 99
        </label>
      </div>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-medium">Preço na 99</p>
          {valorFixo(String(f.preco99 ?? '').trim() !== '' && Number.isFinite(preco99) ? brl(preco99) : 'sem preço próprio')}
        </div>
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-medium">No Regem</p>
          {valorFixo(Number.isFinite(precoRegem) && String(f.precoVenda ?? '') !== '' ? brl(precoRegem) : '—')}
        </div>
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">
        O preço da 99 muda em{' '}
        <Link href={linkDaGestao(f.nome)} className="font-semibold text-foreground underline underline-offset-2">
          Delivery › Gestão do catálogo
        </Link>
        , como o do iFood. &quot;Pausado na 99&quot; pausa só lá; esgotar o estoque também pausa na 99.
      </p>
      {f.na99 !== true && (
        <p className="mt-2 text-[11px] text-muted-foreground">
          Marcar &quot;Está no cardápio da 99&quot; aqui manda a situação do Regem à 99. Para trazer da 99 o preço e a pausa de lá, use
          &quot;Marcar os que batem pelo código&quot; em Delivery › Gestão do catálogo › Conferir com os apps.
        </p>
      )}
      {codigo ? (
        <p className="mt-2 break-all text-[11px] text-muted-foreground">
          Ligação com a 99 pelo código PDV <strong className="font-mono text-foreground">{codigo}</strong>.
        </p>
      ) : (
        <p className="mt-2 rounded-lg border border-primary/40 bg-primary/5 p-2.5 text-xs text-foreground">
          Sem código PDV, o Regem não acha este produto na 99. Preencha o &quot;Código / SKU (PDV)&quot; em Identificação.
        </p>
      )}
    </section>
  );
}
