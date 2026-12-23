'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  acrescentarCategoriaNova,
  alternarCategoria,
  aoTrocarPrincipal,
  MAX_CATEGORIAS_EXTRAS,
  type AvisoDaPrincipal,
  type Tirada,
} from '@/lib/produto-varias-categorias';
import { cn } from '@/lib/utils';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "TAMBÉM APARECE EM" (mig 610; protótipo `mockups/regem-produto-varias-categorias.html`, aba "Cadastros", VC-1 a VC-4).
// O MESMO produto em outras categorias, além da principal: mesmo código PDV, preço, estoque, pausa e ficha. A principal aparece
// marcada e travada ("· é a principal"); trocar a principal tira a nova da lista e avisa. "＋ cadastrar nova" cria a categoria e já
// a marca. A lista que a tela LEU vai junto no salvar (`categoriasExtrasAntes`): se outra pessoa mudou no meio, o servidor recusa
// (409) — `AvisoCategoriasAlteradas` mostra o que está salvo.

export function TambemApareceEm({
  categorias,
  principal,
  principalSalva,
  valor,
  aoMudar,
  catLabel,
  aoCriarCategoria,
}: {
  categorias: any[];
  principal: string | null | undefined;
  /**
   * A principal SALVA do produto (null = produto novo; ausente = a primeira que esta peça viu). O aviso "pode entrar na lista"
   * é sobre ela — é dela que o produto sai ao salvar —, nunca sobre a escolhida na troca anterior (2ª revisão).
   */
  principalSalva?: string | null;
  valor: string[];
  aoMudar: (lista: string[]) => void;
  catLabel: (c: any) => string;
  /** Cria a categoria e devolve o id (a tela recarrega a lista de categorias). Sem ele, não há "＋ cadastrar nova". */
  aoCriarCategoria?: (nome: string) => Promise<string | null>;
}) {
  const rotulo = useId();
  const campoNova = useId();
  const [aviso, setAviso] = useState<AvisoDaPrincipal>(null);
  const [recusa, setRecusa] = useState<string | null>(null);
  const [criando, setCriando] = useState(false);
  const [nomeNova, setNomeNova] = useState('');
  const [salvandoNova, setSalvandoNova] = useState(false);
  const principalAntes = useRef(principal ?? null);
  const primeiraVista = useRef(principal ?? null);
  const salvaAgora = useRef<string | null>(null);
  salvaAgora.current = principalSalva !== undefined ? principalSalva : primeiraVista.current;
  const tirada = useRef<Tirada>(null);
  // A lista e a principal de AGORA, para quem lê depois de uma espera (o "＋ cadastrar nova") e para o efeito da troca.
  const valorAgora = useRef(valor);
  const principalAgora = useRef(principal ?? null);
  valorAgora.current = valor;
  principalAgora.current = principal ?? null;

  // A principal mudou (VC-1): a categoria da lista que virou a principal sai dela, a que tinha saído volta quando a principal
  // muda de novo, e o aviso diz o que mudou — com a frase do protótipo para a principal de antes (`aoTrocarPrincipal`).
  useEffect(() => {
    const p = principal ?? null;
    if (p === principalAntes.current) return;
    const r = aoTrocarPrincipal({
      valor: valorAgora.current,
      principalAntes: principalAntes.current,
      principalNova: p,
      principalSalva: salvaAgora.current,
      tirada: tirada.current,
    });
    principalAntes.current = p;
    tirada.current = r.tirada;
    const mudou = r.valor.length !== valorAgora.current.length || r.valor.some((c, i) => c !== valorAgora.current[i]);
    if (mudou) aoMudar(r.valor);
    setAviso(r.aviso);
  }, [principal, aoMudar]);

  const nomeDe = (id: string | null) => {
    const c = categorias.find((x) => x.id === id);
    return c ? catLabel(c) : 'a categoria';
  };
  const alternar = (id: string) => {
    const r = alternarCategoria(valor, id);
    setRecusa(r.recusa);
    if (!r.recusa) aoMudar(r.lista);
  };

  async function criar() {
    const nome = nomeNova.trim();
    if (!nome || !aoCriarCategoria) return;
    setSalvandoNova(true);
    try {
      const id = await aoCriarCategoria(nome);
      // A lista de AGORA (a pessoa pode ter marcado outra enquanto a criação rodava): nunca a lida antes da espera.
      const r = acrescentarCategoriaNova(valorAgora.current, id, principalAgora.current);
      setRecusa(r.recusa);
      if (!r.recusa && r.lista.length !== valorAgora.current.length) aoMudar(r.lista);
      setNomeNova('');
      setCriando(false);
    } finally {
      setSalvandoNova(false);
    }
  }

  return (
    <div className="space-y-1.5">
      <span id={rotulo} className="text-xs font-medium">
        Também aparece em
      </span>
      <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby={rotulo}>
        {categorias.map((c) => {
          const ehPrincipal = c.id === principal;
          const marcada = ehPrincipal || valor.includes(c.id);
          return (
            <button
              key={c.id}
              type="button"
              disabled={ehPrincipal}
              aria-pressed={marcada}
              onClick={() => alternar(c.id)}
              className={cn(
                'inline-flex min-h-9 items-center gap-1 rounded-full border px-3 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                ehPrincipal
                  ? 'cursor-default border-border bg-secondary text-secondary-foreground'
                  : marcada
                    ? 'border-primary bg-primary/15 text-foreground'
                    : 'border-border bg-card text-secondary-foreground hover:border-primary/50',
              )}
            >
              <span className="break-words text-left">{catLabel(c)}</span>
              {ehPrincipal && <span className="font-normal">· é a principal</span>}
              {!ehPrincipal && marcada && <span aria-hidden="true">✓</span>}
            </button>
          );
        })}
        {aoCriarCategoria && !criando && (
          <button
            type="button"
            onClick={() => setCriando(true)}
            className="inline-flex min-h-9 items-center rounded-full border border-dashed border-primary/60 px-3 text-xs font-semibold text-foreground hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            ＋ cadastrar nova
          </button>
        )}
      </div>
      {criando && (
        <div className="flex flex-wrap items-end gap-2 rounded-lg border border-border bg-secondary/50 p-2">
          <div className="min-w-0 flex-1 basis-48 space-y-1">
            <Label htmlFor={campoNova} className="text-xs">
              Nome da categoria nova
            </Label>
            <Input
              id={campoNova}
              value={nomeNova}
              autoFocus
              onChange={(e) => setNomeNova(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void criar();
                }
              }}
              placeholder="Ex.: Sobremesas"
            />
          </div>
          <Button type="button" size="sm" onClick={() => void criar()} disabled={salvandoNova || !nomeNova.trim()}>
            {salvandoNova ? 'Criando…' : 'Criar e marcar'}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setCriando(false);
              setNomeNova('');
            }}
          >
            Cancelar
          </Button>
        </div>
      )}
      {aviso && (
        <p className="rounded-lg border border-info/40 bg-info/10 px-3 py-2 text-xs" role="status">
          {aviso.saiu ? (
            <>
              <b>{nomeDe(aviso.saiu)}</b> virou a principal e saiu de &quot;Também aparece em&quot;.
            </>
          ) : (
            <>
              A principal agora é <b>{nomeDe(principal ?? null)}</b>.
            </>
          )}
          {aviso.antiga && (
            <>
              {' '}
              <b>{nomeDe(aviso.antiga)}</b> pode entrar na lista, se o produto deve continuar lá.
            </>
          )}
        </p>
      )}
      {recusa && (
        <p className="rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-xs" role="alert">
          {recusa}
        </p>
      )}
      <p className="text-[11px] text-muted-foreground">
        Mesmo produto em cada categoria marcada: mesmo código, preço, estoque, pausa e ficha. Os relatórios somam tudo no produto. No
        máximo {MAX_CATEGORIAS_EXTRAS} além da principal.
      </p>
    </div>
  );
}

/** O "outra pessoa mudou as categorias deste produto" do salvar (409 `CATEGORIAS_EXTRAS_ALTERADAS`). */
export function AvisoCategoriasAlteradas({
  atual,
  categorias,
  catLabel,
  aoUsar,
}: {
  atual: string[];
  categorias: any[];
  catLabel: (c: any) => string;
  aoUsar: () => void;
}) {
  const nomes = atual.map((id) => {
    const c = categorias.find((x) => x.id === id);
    return c ? catLabel(c) : 'uma categoria';
  });
  return (
    <div className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm" role="alert">
      <p>
        <b>Outra pessoa mudou as categorias deste produto enquanto você editava.</b>{' '}
        {nomes.length ? (
          <>
            Agora está salvo: também em <b>{nomes.join(', ')}</b>.
          </>
        ) : (
          <>Agora está salvo: sem outras categorias.</>
        )}{' '}
        Nada do que você mudou foi gravado.
      </p>
      <Button type="button" size="sm" variant="outline" onClick={aoUsar}>
        Usar o que está salvo
      </Button>
    </div>
  );
}

/** A dica do "Duplicar" (VC-7): para o MESMO produto em outra categoria, o "Também aparece em". */
export function DicaDoDuplicar() {
  return (
    <p className="flex gap-2 rounded-lg border border-border bg-secondary/60 px-3 py-2 text-xs">
      <span aria-hidden="true">💡</span>
      <span>
        <b>Quer o MESMO produto em outra categoria?</b> Use &quot;Também aparece em&quot;, junto da categoria. O &quot;Duplicar&quot;
        cria outro produto, sem código PDV, que vende e conta separado.
      </span>
    </p>
  );
}
