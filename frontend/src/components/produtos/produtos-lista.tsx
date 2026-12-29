'use client';

import { Pencil, Copy, Eye, Trash2, Link2, Tag } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { KebabMenu } from '@/components/ui/kebab-menu';
import { brl } from '@/components/produtos/types';
import { foraDeVenda, seloForaDeVenda } from '@/lib/fora-de-venda';
import { precoNoCardapioDigital } from '@/lib/preco-do-canal';
import { CampoCodigoPdv } from '@/components/produtos/campo-codigo-pdv';
import type { CodigosPdv } from '@/components/produtos/use-codigos-pdv';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Pausado no Regem = fora do balcão E do cardápio digital (a pausa do Regem da Gestão do catálogo).
const pausado = (p: any) => p.disponivelBalcao === false && p.disponivelCardapio === false;
const SEM_CAT = '__sem_categoria__';

// R3 F7 (protótipo `regem-conciliacao-ifood.html`, "E no Cadastros › Cardápio, como fica"): a chave de pausa e a edição
// de preço saem daqui — o preço e a pausa de cada canal ficam em Delivery › Gestão do catálogo ("Preço e pausa" no menu da
// linha abre lá com o produto na busca). A lista mostra o preço e diz quando o produto está pausado no Regem.
export function ProdutosLista({
  produtos,
  categorias,
  onEditar,
  onRemover,
  onReativar,
  onDuplicar,
  onPrecoEPausa,
  onCopiarLink,
  codigos,
  soNaCategoria,
}: {
  produtos: any[] | null;
  categorias: any[];
  /** A categoria escolhida na barra lateral: só o grupo dela (com os produtos que também aparecem nela — mig 610). */
  soNaCategoria?: string;
  onEditar: (id: string) => void;
  onRemover: (id: string, nome: string) => void;
  onReativar?: (p: any, ativo: boolean) => void;
  onDuplicar?: (p: any) => void;
  onPrecoEPausa?: (p: any) => void;
  onCopiarLink?: (p: any) => void;
  codigos?: CodigosPdv;
}) {
  if (!produtos) {
    return (
      <div className="space-y-2">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="flex items-center gap-3 rounded-xl border border-border p-3">
            <Skeleton className="h-12 w-12 rounded-lg" />
            <div className="min-w-0 flex-1">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="mt-2 h-3 w-1/3" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (produtos.length === 0) {
    return <p className="text-sm text-muted-foreground">Nenhum produto nesta categoria.</p>;
  }

  // Agrupa os produtos por categoria, seguindo a MESMA ordem da barra lateral
  // (campo `ordem`, reordenável por arraste); os sem categoria vão por último.
  const ordenadas = [...categorias].sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0));
  const ordem = [...ordenadas, { id: SEM_CAT, nome: 'Sem categoria' }];
  // Produto vai para "Sem categoria" quando categoriaId é nulo OU aponta para uma
  // categoria que não existe mais (deletada) — senão ele sumiria da tela (não casa
  // com nenhum grupo) mesmo aparecendo no cardápio. Assim dá para editá-lo.
  const idsConhecidos = new Set(ordenadas.map((c) => c.id));
  const grupoDoProduto = (p: any) =>
    p.categoriaId && idsConhecidos.has(p.categoriaId) ? p.categoriaId : SEM_CAT;
  // "Também aparece em" (mig 610): o produto entra também no grupo de cada categoria extra que esta tela conhece, com a marca
  // "também aqui · principal: X"; no grupo da principal, "também em Y". É o mesmo produto: editar numa linha muda nas duas.
  const nomeDaCategoria = new Map(ordenadas.map((c) => [c.id, c.nome as string]));
  const extrasDe = (p: any): string[] =>
    (Array.isArray(p.categoriasExtras) ? p.categoriasExtras : []).filter((c: string) => c !== p.categoriaId && idsConhecidos.has(c));
  const grupos = ordem
    .map((c) => ({
      cat: c,
      itens: produtos.filter((p) => grupoDoProduto(p) === c.id || (c.id !== SEM_CAT && extrasDe(p).includes(c.id))),
    }))
    .filter((g) => g.itens.length > 0 && (!soNaCategoria || g.cat.id === soNaCategoria));
  const marcaDe = (p: any, grupo: string): { texto: string; tambemAqui: boolean } | null => {
    const extras = extrasDe(p);
    if (!extras.length) return null;
    if (grupo !== grupoDoProduto(p)) return { texto: `também aqui · principal: ${nomeDaCategoria.get(p.categoriaId) ?? '—'}`, tambemAqui: true };
    return { texto: `também em ${extras.map((c) => nomeDaCategoria.get(c)).join(', ')}`, tambemAqui: false };
  };

  return (
    <div className="space-y-6">
      {grupos.map(({ cat, itens }) => (
        <section key={cat.id}>
          <div className="mb-2 flex items-center gap-2 px-0.5">
            <h3 className="font-display text-sm font-bold">{cat.nome}</h3>
            <span className="rounded-full bg-secondary px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
              {itens.length} {itens.length === 1 ? 'item' : 'itens'}
            </span>
          </div>

          <div className="overflow-hidden rounded-xl border border-border bg-card">
            {itens.map((p, i) => (
              <ProdutoRow
                key={p.id}
                p={p}
                primeiro={i === 0}
                marca={marcaDe(p, cat.id)}
                onEditar={onEditar}
                onRemover={onRemover}
                onReativar={onReativar}
                onDuplicar={onDuplicar}
                onPrecoEPausa={onPrecoEPausa}
                onCopiarLink={onCopiarLink}
                codigos={codigos}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function ProdutoRow({
  p,
  primeiro,
  onEditar,
  onRemover,
  onReativar,
  onDuplicar,
  onPrecoEPausa,
  onCopiarLink,
  codigos,
  marca,
}: {
  p: any;
  primeiro: boolean;
  /** "também em Sobremesas" (na principal) ou "também aqui · principal: Bebidas" (na extra) — mig 610. */
  marca?: { texto: string; tambemAqui: boolean } | null;
  onEditar: (id: string) => void;
  onRemover: (id: string, nome: string) => void;
  onReativar?: (p: any, ativo: boolean) => void;
  onDuplicar?: (p: any) => void;
  onPrecoEPausa?: (p: any) => void;
  onCopiarLink?: (p: any) => void;
  codigos?: CodigosPdv;
}) {
  const off = pausado(p);
  // Tirado de venda (mig 637): volta só com o PIN, na faixa do alto. O estoque não o devolve, então o selo e o menu são outros.
  const fora = foraDeVenda(p);
  const esgotado = p.pausadoEstoque && !p.permiteNegativo && !fora;
  const promo = p.precoPromocional != null && Number(p.precoPromocional) > 0;
  // Os dois preços (mig 609): o do balcão e o do cardápio digital (em branco = o do balcão). A promoção ("de/por") só vale
  // no cardápio digital e se mede contra o preço dele (P-5).
  const balcao = Number(p.precoVenda ?? 0);
  const cardapio = precoNoCardapioDigital(p.precoVenda, p.precoCardapio);
  const cardapioProprio = cardapio !== balcao;
  const comCodigo = !!codigos?.ligado;

  return (
    <div
      className={`flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-secondary/40 ${
        primeiro ? '' : 'border-t border-border'
      } ${off ? 'opacity-60' : ''} ${comCodigo || fora ? 'flex-wrap' : ''}`}
    >
      {p.imagemRef ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={p.imagemRef} alt="" className="h-11 w-11 flex-none rounded-lg object-cover" />
      ) : (
        <span className="grid h-11 w-11 flex-none place-items-center rounded-lg bg-secondary text-lg text-muted-foreground">🍽</span>
      )}

      <div className={`min-w-0 flex-1 ${comCodigo ? 'basis-40' : ''}`}>
        <p className="truncate text-sm font-semibold" title={p.nome}>{p.nome}</p>
        {p.descricao && (
          <p className="truncate text-xs text-muted-foreground" title={p.descricao}>{p.descricao}</p>
        )}
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
          {p.codigo && !comCodigo && <span className="font-mono text-[11px] text-muted-foreground">#{p.codigo}</span>}
          {marca && (
            <span className="rounded bg-info/10 px-1.5 py-0.5 text-[10px] font-medium text-foreground">{marca.texto}</span>
          )}
          {p.tipo !== 'simples' && (
            <span className="rounded bg-info/10 px-1.5 py-0.5 text-[10px] font-medium text-info">{p.tipo}</span>
          )}
          {!p.fichaId && !p.itemId && p.controlaEstoque && (
            <span className="rounded bg-warn/10 px-1.5 py-0.5 text-[10px] font-medium text-warn">sem ficha</span>
          )}
          {p.ativo === false && (
            // A cópia que o "Juntar ao original" inativou (mig 610): fora de toda venda; o editar mostra o "Reativar".
            <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-bold text-foreground">inativo</span>
          )}
          {off && p.ativo !== false && (
            <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-foreground">pausado no Regem</span>
          )}

          {esgotado && (
            // Em "todas as lojas", diz em quais esgotou (a pausa por estoque é por loja).
            <span className="rounded bg-destructive/10 px-1.5 py-0.5 text-[10px] font-bold text-destructive">
              {p.lojasPausadas?.length ? `esgotado em ${p.lojasPausadas.join(', ')}` : 'esgotado'}
            </span>
          )}
        </div>
      </div>

      {codigos?.ligado && (
        <CampoCodigoPdv codigos={codigos} alvo={{ tipo: 'produto', id: p.id, nome: p.nome, de: p.codigo ?? null }} className="w-32 flex-none" />
      )}

      {/* Preço: o do balcão e, quando o cardápio digital cobra outro (o próprio ou a promoção "de/por"), o dele embaixo. */}
      <div className={`flex-none text-right leading-tight ${comCodigo ? 'ml-auto' : ''}`}>
        {cardapioProprio || promo ? (
          <>
            <span className="block whitespace-nowrap">
              <span className="text-[10px] text-muted-foreground">balcão </span>
              <span className="font-mono text-sm font-bold">{brl(balcao)}</span>
            </span>
            <span className="block whitespace-nowrap text-[11px] text-muted-foreground">
              cardápio{' '}
              {promo && <span className="font-mono line-through">{brl(cardapio)}</span>}{promo ? ' ' : ''}
              <span className="font-mono font-semibold text-foreground">{brl(promo ? Number(p.precoPromocional) : cardapio)}</span>
            </span>
          </>
        ) : (
          <span className="font-mono text-sm font-bold">{brl(balcao)}</span>
        )}
      </div>

      <KebabMenu
        label={`Ações de ${p.nome}`}
        items={[
          { label: 'Editar', icon: <Pencil className="h-4 w-4" />, onClick: () => onEditar(p.id) },
          { label: 'Preço e pausa', icon: <Tag className="h-4 w-4" />, onClick: () => onPrecoEPausa?.(p), hidden: !onPrecoEPausa },
          { label: 'Duplicar', icon: <Copy className="h-4 w-4" />, onClick: () => onDuplicar?.(p), hidden: !onDuplicar },
          { label: 'Reativar estoque', icon: <Eye className="h-4 w-4" />, onClick: () => onReativar?.(p, true), hidden: !(onReativar && esgotado) },
          { label: 'Copiar link', icon: <Link2 className="h-4 w-4" />, onClick: () => onCopiarLink?.(p), hidden: !onCopiarLink },
          { label: 'Excluir', icon: <Trash2 className="h-4 w-4" />, onClick: () => onRemover(p.id, p.nome), destructive: true },
        ]}
      />
      {/* Numa linha só dela: ao lado do preço, no celular, os nomes das lojas viravam uma palavra por linha. */}
      {fora && (
        <p className="basis-full">
          <span className="inline-block break-words rounded bg-destructive/10 px-1.5 py-0.5 text-[10px] font-bold text-destructive">{seloForaDeVenda(p)}</span>
        </p>
      )}
    </div>
  );
}
