'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { api, type ItemDaPerdaMarcado, type ParteDoItemDaPerda } from '@/lib/api';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Um item marcado como perdido, como a API recebe (`perdaItens`/`itens`): o item inteiro ou só partes dele. */
export type MarcaDaPerda = ItemDaPerdaMarcado;

type Item = { id: string; descricao: string; quantidade: number; partes: ParteDoItemDaPerda[]; soInteiro: string | null };
/** O que se perdeu de um item: o item inteiro (em quantas unidades) ou só partes (cada uma: em quantas unidades). */
type Escolha = { inteiro: number } | { partes: Record<string, number> };

const qtd = (v: unknown) => Math.max(1, Math.floor(Number(v)) || 1);
const comPartes = (l: any[]): Item[] =>
  (l ?? []).map((it) => ({
    id: String(it.id),
    descricao: String(it.descricao ?? ''),
    quantidade: qtd(it.quantidade),
    partes: Array.isArray(it.partes) ? it.partes : [],
    soInteiro: it.soInteiro ?? null,
  }));
/** A lista de antes (sem as partes): o servidor da loja de versão antiga, ou a leitura das partes que falhou. */
const semPartes = (l: any[]): Item[] => comPartes((l ?? []).map((it) => ({ id: it.id, descricao: it.descricao, quantidade: it.quantidade })));
const divide = (it: Item) => it.partes.length >= 2 && !it.soInteiro;

/** Todas as partes marcadas na mesma quantidade = o item inteiro nessa quantidade (a soma das partes é o item). */
function arrumar(it: Item, partes: Record<string, number>): Escolha | null {
  const qs = it.partes.map((p) => partes[p.chave]);
  if (!Object.keys(partes).length) return null;
  if (qs.every((q) => q != null && q === qs[0])) return { inteiro: qs[0] };
  return { partes };
}

/**
 * A lista do que se PERDEU no cancelamento (pedido do dono, 28/10/2026): os itens do pedido, todos marcados; o que não se
 * perdeu, desmarca-se — só o marcado sai do estoque (pela ficha técnica) e vai para Estoque › Desperdício. Item com mais de
 * uma unidade escolhe quantas se perderam. Combo, trio e item com opções (dono, 06/12/2026: "o trio: tem momentos que a
 * perda é somente a batata") abrem em "Escolher as partes": marca-se só o lanche, a batata ou a bebida.
 *
 * As partes vêm do servidor (`pedidoId` no Delivery, `comandaId` na venda do balcão). O servidor de versão antiga não tem a
 * rota: a lista volta a ser a de antes, só com o item inteiro (`itensDelivery` ou os `itens` dados).
 * `onChange(null)` enquanto a lista não carregou (quem chama não manda nada e o servidor faz o de sempre).
 */
export function ItensDaPerda({
  pedidoId,
  comandaId,
  itens: dados,
  onChange,
}: {
  pedidoId?: string;
  comandaId?: string;
  itens?: { id: string; descricao: string; quantidade: number | string }[];
  onChange: (marcados: MarcaDaPerda[] | null) => void;
}) {
  const base = useId();
  const leParte = !!(pedidoId || comandaId);
  const [itens, setItens] = useState<Item[] | null>(!leParte && dados ? semPartes(dados) : null);
  const [erro, setErro] = useState(false);
  // o que se perdeu de cada item (ausente = desmarcado)
  const [escolha, setEscolha] = useState<Record<string, Escolha>>({});
  const [aberto, setAberto] = useState<Record<string, boolean>>({});

  // Os `itens` dados chegam como lista nova a cada render de quem chama: a leitura depende dos ids, não da lista.
  const dadosRef = useRef(dados);
  dadosRef.current = dados;
  const idsDados = dados?.map((it) => it.id).join(',') ?? '';

  useEffect(() => {
    if (!leParte) {
      if (dadosRef.current) setItens(semPartes(dadosRef.current));
      return;
    }
    let vivo = true;
    const ler = pedidoId ? api.partesDaPerdaDelivery(pedidoId) : api.partesDaPerdaVenda(comandaId as string);
    ler
      .then((l) => vivo && setItens(comPartes(l as any[])))
      .catch(async () => {
        if (!vivo) return;
        if (dadosRef.current) return setItens(semPartes(dadosRef.current));
        if (!pedidoId) return setErro(true);
        try {
          const l: any = await api.itensDelivery(pedidoId);
          if (vivo) setItens(semPartes(l));
        } catch {
          if (vivo) setErro(true);
        }
      });
    return () => {
      vivo = false;
    };
  }, [leParte, pedidoId, comandaId, idsDados]);

  // Todos marcados, no inteiro, quando a lista chega.
  useEffect(() => {
    if (itens) setEscolha(Object.fromEntries(itens.map((it) => [it.id, { inteiro: it.quantidade } as Escolha])));
  }, [itens]);

  // Avisa quem chama a cada mudança (pela referência: uma função nova a cada render não refaz o aviso).
  const avisar = useRef(onChange);
  avisar.current = onChange;
  useEffect(() => {
    avisar.current(
      itens
        ? Object.entries(escolha).map(([comandaItemId, e]) =>
            'inteiro' in e
              ? { comandaItemId, quantidade: e.inteiro }
              : { comandaItemId, partes: Object.entries(e.partes).map(([chave, quantidade]) => ({ chave, quantidade })) },
          )
        : null,
    );
  }, [escolha, itens]);

  if (erro) return <p className="text-xs text-destructive">Não deu para ler os itens: o pedido inteiro conta como perdido.</p>;
  if (!itens) return <p className="text-xs text-muted-foreground">Carregando os itens…</p>;
  if (!itens.length) return <p className="text-xs text-muted-foreground">Este pedido não tem itens na venda.</p>;

  const mudar = (id: string, e: Escolha | null) =>
    setEscolha((m) => {
      const n = { ...m };
      if (e == null) delete n[id];
      else n[id] = e;
      return n;
    });
  /** Marca ou desmarca uma parte (ou muda em quantas unidades ela se perdeu). */
  const marcarParte = (it: Item, chave: string, q: number | null) => {
    const e = escolha[it.id];
    const partes: Record<string, number> = !e
      ? {}
      : 'inteiro' in e
        ? Object.fromEntries(it.partes.map((p) => [p.chave, e.inteiro]))
        : { ...e.partes };
    if (q == null) delete partes[chave];
    else partes[chave] = q;
    mudar(it.id, arrumar(it, partes));
  };
  const quantas = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

  const marcados = Object.keys(escolha).length;
  const soEmParte = Object.values(escolha).filter((e) => 'partes' in e).length;
  const algumDivide = itens.some(divide);

  return (
    <fieldset className="min-w-0 space-y-1.5 rounded-md border border-border p-2.5">
      <legend className="px-1 text-xs font-bold">O que se perdeu?</legend>
      <p className="text-xs text-muted-foreground">
        Desmarque o que <strong className="text-foreground">não</strong> se perdeu. Só o marcado sai do estoque, pela ficha
        técnica, e vai para Estoque › Desperdício.
        {algumDivide && (
          <>
            {' '}
            Num combo ou trio, toque em <strong className="text-foreground">Escolher as partes</strong> para marcar só o que se
            perdeu (só a batata, por exemplo).
          </>
        )}
      </p>
      <ul className="space-y-1.5">
        {itens.map((it, i) => {
          const e = escolha[it.id];
          const inteiro = !!e && 'inteiro' in e;
          const parcial = !!e && 'partes' in e;
          const marcado = inteiro || parcial;
          const idItem = `${base}-item-${i}`;
          const idPartes = `${base}-partes-${i}`;
          const estaAberto = divide(it) && !!aberto[it.id];
          const nomesParciais = parcial
            ? it.partes.filter((p) => (e as { partes: Record<string, number> }).partes[p.chave] != null).map((p) => p.descricao)
            : [];
          return (
            <li key={it.id} className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <label htmlFor={idItem} className="flex min-w-0 flex-1 items-center gap-2">
                  <input
                    id={idItem}
                    type="checkbox"
                    className="h-4 w-4 shrink-0 accent-destructive"
                    checked={inteiro}
                    // só parte marcada: o traço do "meio marcado" (o leitor de tela anuncia "parcialmente marcado")
                    ref={(el) => {
                      if (el) el.indeterminate = parcial;
                    }}
                    onChange={() => mudar(it.id, inteiro ? null : { inteiro: it.quantidade })}
                  />
                  <span className={`min-w-0 break-words ${marcado ? 'font-semibold text-foreground' : 'text-muted-foreground line-through'}`}>
                    {it.quantidade}× {it.descricao}
                  </span>
                </label>
                {inteiro && it.quantidade > 1 && (
                  <span className="flex items-center gap-1 text-xs">
                    <label htmlFor={`${idItem}-qtd`}>perdeu</label>
                    <select
                      id={`${idItem}-qtd`}
                      className="rounded-md border border-input bg-card px-1.5 py-1 text-xs"
                      value={(e as { inteiro: number }).inteiro}
                      onChange={(ev) => mudar(it.id, { inteiro: Number(ev.target.value) })}
                      aria-label={`Quantos de ${it.descricao} se perderam`}
                    >
                      {quantas(it.quantidade).map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </span>
                )}
                {divide(it) && (
                  <button
                    type="button"
                    className="rounded-md border border-border px-2 py-1 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-expanded={estaAberto}
                    aria-controls={idPartes}
                    onClick={() => setAberto((a) => ({ ...a, [it.id]: !a[it.id] }))}
                  >
                    {estaAberto ? 'Fechar as partes' : 'Escolher as partes'}
                  </button>
                )}
              </div>
              {parcial && !estaAberto && (
                <p className="pl-6 text-xs text-foreground">Só {nomesParciais.join(', ')}.</p>
              )}
              {it.soInteiro && it.partes.length >= 2 && <p className="pl-6 text-xs text-muted-foreground">{it.soInteiro}</p>}
              {estaAberto && (
                <ul id={idPartes} aria-label={`Partes de ${it.descricao}`} className="ml-2 space-y-1 border-l-2 border-border pl-4">
                  {it.partes.map((p, j) => {
                    const qParte = !e ? null : 'inteiro' in e ? e.inteiro : e.partes[p.chave] ?? null;
                    const idParte = `${base}-parte-${i}-${j}`;
                    return (
                      <li key={p.chave} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                        <label htmlFor={idParte} className="flex min-w-0 flex-1 items-center gap-2">
                          <input
                            id={idParte}
                            type="checkbox"
                            className="h-4 w-4 shrink-0 accent-destructive"
                            checked={qParte != null}
                            onChange={(ev) => marcarParte(it, p.chave, ev.target.checked ? it.quantidade : null)}
                          />
                          <span className={`min-w-0 break-words ${qParte != null ? 'font-semibold text-foreground' : 'text-muted-foreground line-through'}`}>
                            {p.quantidade}× {p.descricao}
                          </span>
                        </label>
                        {qParte != null && it.quantidade > 1 && (
                          <span className="flex items-center gap-1 text-xs">
                            <label htmlFor={`${idParte}-qtd`}>em</label>
                            <select
                              id={`${idParte}-qtd`}
                              className="rounded-md border border-input bg-card px-1.5 py-1 text-xs"
                              value={qParte}
                              onChange={(ev) => marcarParte(it, p.chave, Number(ev.target.value))}
                              aria-label={`Em quantos de ${it.descricao} ${p.descricao} se perdeu`}
                            >
                              {quantas(it.quantidade).map((n) => (
                                <option key={n} value={n}>
                                  {n}
                                </option>
                              ))}
                            </select>
                            de {it.quantidade}
                          </span>
                        )}
                        {!p.baixa && (
                          <span className="w-full pl-6 text-xs text-muted-foreground">Sem baixa no estoque: fica só o registro.</span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      <p className="text-xs font-medium text-foreground" aria-live="polite">
        {marcados === 0
          ? 'Nada marcado: o estoque não muda.'
          : `${marcados} de ${itens.length} ${itens.length === 1 ? 'item' : 'itens'} marcados como perdidos${soEmParte ? ` · ${soEmParte} só em parte` : ''}.`}
      </p>
    </fieldset>
  );
}
