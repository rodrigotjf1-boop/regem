'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { etapaQueFalta, textosDasEscolhas } from '@/lib/adicionais';
import { gruposPorCategoria } from '@/lib/balcao';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { GrupoDeOpcoes } from '@/components/pdv/grupo-de-opcoes';
import { foraDeVenda, recadoForaDeVenda } from '@/lib/fora-de-venda';
import { precoNoCardapioDigital } from '@/lib/preco-do-canal';
import { toast } from '@/lib/toast';

/* eslint-disable @typescript-eslint/no-explicit-any */
const brl = (n: number) =>
  Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export type SelecaoProduto = {
  produtoId: string;
  variacaoId?: string;
  complementos?: string[];
  observacao?: string;
  label: string; // "X-Burger · sem alface + bacon" (para feedback)
  preco?: number; // preço-base NO BALCÃO p/ preview (o servidor recalcula no fim)
  precoCardapio?: number; // o mesmo no cardápio digital (mig 609): a entrega lançada à mão cobra este
};

/** O preço de um produto ou variação no canal (mig 609): o do balcão, ou o do cardápio digital (em branco = o do balcão). */
const precoNoCanal = (x: any, canal: 'balcao' | 'cardapio') =>
  canal === 'cardapio' ? precoNoCardapioDigital(x?.precoVenda, x?.precoCardapio) : Number(x?.precoVenda) || 0;

// Grade de produtos + seletor de variação/opcionais/adicionais. Ao confirmar,
// chama onAdd com a seleção (o chamador decide o que fazer — ex.: lançar na mesa).
// `canalDoPreco` (mig 609): o preço que a grade MOSTRA — o do balcão (mesa, garçom, retirada à mão) ou o do cardápio digital
// (a entrega lançada à mão, o item acrescentado a um pedido do cardápio). A seleção leva os dois; quem cobra é o servidor.
export function SeletorProduto({
  onAdd,
  enviando,
  canalDoPreco = 'balcao',
}: {
  onAdd: (sel: SelecaoProduto) => void;
  enviando?: boolean;
  canalDoPreco?: 'balcao' | 'cardapio';
}) {
  const [produtos, setProdutos] = useState<any[]>([]);
  const [categorias, setCategorias] = useState<any[]>([]);
  const [catAtiva, setCatAtiva] = useState('');
  const [picker, setPicker] = useState<any>(null);
  const [pickVar, setPickVar] = useState<string | undefined>(undefined);
  const [pickOpc, setPickOpc] = useState<string[]>([]);
  const [pickObs, setPickObs] = useState('');
  const [erro, setErro] = useState('');

  const reload = useCallback(async () => {
    try {
      const [ps, cs] = await Promise.all([api.produtos(), api.produtoCategorias()]);
      // Venda física (balcão/garçom): só produtos ativos e marcados p/ o balcão.
      setProdutos(
        (ps as any[]).filter(
          (p) => p.ativo !== false && p.disponivelBalcao !== false,
        ),
      );
      setCategorias(cs as any[]);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro ao carregar');
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  async function tap(p: any) {
    let full: any = p;
    try {
      full = await api.produto(p.id);
    } catch {
      /* usa o resumo */
    }
    // Tirado de venda (mig 637): o detalhe, lido agora, vale mais que a grade, que pode ser de minutos atrás.
    if (foraDeVenda(full)) return void toast.error(recadoForaDeVenda(p.nome), 9000);
    const variacoes = full.variacoes ?? [];
    const complementos = full.complementos ?? [];
    // Produto simples entra em 1 toque (sem abrir o modal) — mais rápido no salão.
    if (variacoes.length === 0 && complementos.length === 0) {
      onAdd({ produtoId: p.id, complementos: [], label: p.nome, preco: precoNoCanal(p, 'balcao'), precoCardapio: precoNoCanal(p, 'cardapio') });
      return;
    }
    setPickVar(undefined);
    setPickOpc([]);
    setPickObs('');
    setPicker({ produto: p, variacoes, complementos });
  }


  function confirmar() {
    const { produto, variacoes, complementos } = picker;
    const v = variacoes.find((x: any) => x.id === pickVar);
    let label = v ? `${produto.nome} · ${v.nome}` : produto.nome;
    const todas = (complementos as any[]).flatMap((g) =>
      (g.opcoes ?? []).map((o: any) => ({ ...o, tipo: g.tipo })),
    );
    const partes = textosDasEscolhas(pickOpc, todas); // repetida vira "+ 2x Bacon"
    const obs = pickObs.trim() || undefined;
    if (partes.length) label += ` (${partes.join(' · ')})`;
    if (obs) label += ` · obs: ${obs}`;
    // Preço = base (da variação escolhida, senão do produto) + deltas dos
    // complementos marcados. Antes lia `v?.preco` (campo inexistente — a variação
    // usa `precoVenda`) e ignorava os deltas, mostrando sempre o preço-base.
    // Os dois canais (mig 609): a base de cada um + os mesmos deltas (o complemento tem um preço só — P-4).
    let deltas = 0;
    for (const id of pickOpc) {
      const o = todas.find((x) => x.id === id);
      if (o) deltas += Number(o.precoDelta) || 0;
    }
    onAdd({
      produtoId: produto.id,
      variacaoId: pickVar,
      complementos: pickOpc,
      observacao: obs,
      label,
      preco: precoNoCanal(v ?? produto, 'balcao') + deltas || 0,
      precoCardapio: precoNoCanal(v ?? produto, 'cardapio') + deltas || 0,
    });
    setPicker(null);
  }

  // Agrupa por categoria (com cabeçalho). O produto com "Também aparece em" (mig 610) entra também no grupo de cada categoria
  // extra dele — e a pílula dela o mostra (`lib/balcao.ts`).
  const nomePorId = new Map<string, string>(categorias.map((c: any) => [c.id, c.nome]));
  const grupos = gruposPorCategoria(produtos, nomePorId, (c) => !catAtiva || c === catAtiva);

  return (
    <div className="space-y-3">
      {erro && <p className="text-destructive">{erro}</p>}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setCatAtiva('')}
          className={`rounded-full border px-3 py-1 text-sm font-semibold ${!catAtiva ? 'border-primary bg-primary/15 text-primary' : 'border-border bg-card text-muted-foreground'}`}
        >
          Todos
        </button>
        {categorias.filter((c) => !c.parentId).map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setCatAtiva(c.id)}
            className={`rounded-full border px-3 py-1 text-sm font-semibold ${catAtiva === c.id ? 'border-primary bg-primary/15 text-primary' : 'border-border bg-card text-muted-foreground'}`}
          >
            {c.nome}
          </button>
        ))}
      </div>

      {produtos.length === 0 && (
        <Card className="p-8 text-center text-sm text-muted-foreground">
          Nenhum produto. Cadastre em Cadastros → Produtos & Catálogo.
        </Card>
      )}
      {grupos.map((g) => (
        <section key={g.nome} className="space-y-2">
          <h3 className="font-display text-xs font-bold uppercase tracking-[.12em] text-muted-foreground">
            {g.nome} <span className="font-mono font-normal">· {g.itens.length}</span>
          </h3>
          {/* Quantos cabem, a grade decide pelo espaço dela (em Mesas, ela é só parte da tela): o cartão nunca fica mais estreito que o preço
              "R$ 1.234,56", e são no máximo 8 por linha. */}
          <div className="grid grid-cols-[repeat(auto-fill,minmax(max(6rem,(100%_-_2.625rem)/8.05),1fr))] gap-1.5">
            {g.itens.map((p) => (
              <button
                key={p.id}
                type="button"
                disabled={enviando}
                onClick={() => tap(p)}
                className="flex flex-col overflow-hidden rounded-xl border border-border bg-card text-left transition hover:border-primary/50 active:scale-95 disabled:opacity-50"
              >
                <div className="grid aspect-square w-full place-items-center overflow-hidden bg-muted/40 text-xl">
                  {p.imagemRef ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.imagemRef} alt={p.nome} className="h-full w-full object-cover" />
                  ) : (
                    <span aria-hidden>🍽️</span>
                  )}
                </div>
                <div className="flex flex-1 flex-col gap-0.5 p-1.5">
                  <span className="line-clamp-2 text-[11px] font-bold leading-tight">{p.nome}</span>
                  {foraDeVenda(p) && <span className="text-[11px] font-bold leading-tight text-destructive">fora de venda</span>}
                  <span className="mt-auto whitespace-nowrap font-mono text-xs font-bold text-primary">{brl(precoNoCanal(p, canalDoPreco))}</span>
                  {p.tipo === 'variavel' && <span className="text-[10px] text-muted-foreground">escolher tamanho</span>}
                </div>
              </button>
            ))}
          </div>
        </section>
      ))}

      {/* Seletor de variação + opcionais/adicionais */}
      {picker && (() => {
        const v = picker.variacoes.find((x: any) => x.id === pickVar);
        const base = precoNoCanal(v ?? picker.produto, canalDoPreco);
        const todas = (picker.complementos as any[]).flatMap((g) =>
          (g.opcoes ?? []).map((o: any) => ({ ...o, tipo: g.tipo })),
        );
        const extra = pickOpc.reduce(
          (s, id) => s + (Number(todas.find((o) => o.id === id)?.precoDelta) || 0),
          0,
        );
        const variacaoObrig = picker.variacoes.length > 0 && !pickVar;
        // A etapa obrigatória ainda sem escolha segura o "Adicionar à mesa" (17/11/2026).
        const faltaEtapa = variacaoObrig ? null : etapaQueFalta(picker.complementos as any[], pickOpc);
        return (
          <div className="fixed inset-0 z-30 grid place-items-center overflow-y-auto bg-black/50 p-4" onClick={() => setPicker(null)}>
            <Card className="w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
              <h3 className="mb-3 font-display font-semibold">{picker.produto.nome}</h3>
              {picker.variacoes.length > 0 && (
                <div className="mb-3">
                  <p className="mb-1.5 text-xs font-semibold text-muted-foreground">Escolha</p>
                  <div className="space-y-1.5">
                    {picker.variacoes.map((vr: any) => (
                      <button
                        key={vr.id}
                        type="button"
                        onClick={() => setPickVar(vr.id)}
                        className={`flex w-full items-center justify-between rounded-lg border p-2.5 text-left ${pickVar === vr.id ? 'border-primary bg-primary/10' : 'border-border'}`}
                      >
                        <span className="font-medium">{vr.nome}</span>
                        <span className="font-mono text-primary">{brl(precoNoCanal(vr, canalDoPreco))}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {(picker.complementos as any[]).map((g) => (
                <GrupoDeOpcoes key={g.id} grupo={g} escolhidas={pickOpc} onMudar={setPickOpc} />
              ))}
              <div className="mt-1">
                <p className="mb-1 text-xs font-semibold text-muted-foreground">Observação (opcional)</p>
                <input
                  type="text"
                  value={pickObs}
                  onChange={(e) => setPickObs(e.target.value)}
                  placeholder="Ex.: sem sal, bem passado"
                  className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm"
                />
              </div>

              <div className="mt-3 flex items-center justify-between border-t border-border pt-3">
                <span className="text-sm text-muted-foreground">Item</span>
                <span className="font-mono text-lg font-bold">{brl(base + extra)}</span>
              </div>
              <Button type="button" className="mt-3 w-full" disabled={variacaoObrig || !!faltaEtapa || enviando} onClick={confirmar}>
                {variacaoObrig ? 'Escolha uma opção' : faltaEtapa ? `Escolha: ${faltaEtapa.nome}` : 'Adicionar à mesa'}
              </Button>
            </Card>
          </div>
        );
      })()}
    </div>
  );
}
