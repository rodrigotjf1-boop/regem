'use client';

import { useCallback } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SeletorDeUnidade } from '@/components/ui/seletor-de-unidade';
import { Label } from '@/components/ui/label';
import { ImageUpload } from '@/components/ui/image-upload';
import { selectCls, SELOS } from '@/components/produtos/types';
import { chaveUnidade, comoFoiCadastrada, unidadesDoCadastro } from '@/lib/conversao-unidade';
import { VariacoesEditor } from '@/components/produtos/variacoes-editor';
import { ComboEditor } from '@/components/produtos/combo-editor';
import Link from 'next/link';
import { AvisoFiscalDoProduto } from '@/components/produtos/aviso-fiscal-do-produto';
import { FiscalFields } from '@/components/produtos/fiscal-fields';
import { IfoodFields } from '@/components/produtos/ifood-fields';
import { Campos99 } from '@/components/produtos/campos-99';
import { OndeVendeCampos } from '@/components/produtos/onde-vende-campos';
import { linkDaGestao, type OndeVende } from '@/lib/cadastro-onde-vende';
import { AvisoCategoriasAlteradas, DicaDoDuplicar, TambemApareceEm } from '@/components/produtos/tambem-aparece-em';

/* eslint-disable @typescript-eslint/no-explicit-any */

const brl = (n: number) =>
  Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const FONTE_LABEL: Record<string, string> = {
  manual: 'override manual',
  ficha: 'da ficha técnica',
  estoque: 'custo médio do estoque',
  combo: 'soma dos produtos do combo',
};

// Seção com moldura + título (padrão do reprojeto do Cardápio).
function Secao({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <h3 className="mb-3 font-display text-sm font-bold">{titulo}</h3>
      {children}
    </section>
  );
}

// Seção recolhível (fica fechada por padrão p/ não poluir).
function SecaoDobravel({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <details className="group rounded-xl border border-border bg-card">
      <summary className="flex cursor-pointer list-none items-center gap-2 p-4 font-display text-sm font-bold">
        <span className="text-muted-foreground transition-transform group-open:rotate-90">▸</span>
        {titulo}
      </summary>
      <div className="px-4 pb-4">{children}</div>
    </details>
  );
}

export function ProdutoForm({
  f,
  set,
  editId,
  salvando,
  categorias,
  fichas,
  insumos,
  setores,
  produtos,
  verFin,
  catLabel,
  canaisAtivos = [],
  ifoodLigado = false,
  com99 = false,
  ondeVende,
  setOndeVende,
  onSubmit,
  conflitoExtras = null,
  aoUsarExtrasSalvas,
  aoCriarCategoria,
  dicaDuplicar = false,
  aoReativar,
  reativando = false,
  principalSalva,
}: {
  f: any;
  set: (patch: any) => void;
  editId: string | null;
  salvando: boolean;
  categorias: any[];
  fichas: any[];
  insumos: any[];
  setores: any[];
  produtos: any[] | null;
  verFin: boolean;
  catLabel: (c: any) => string;
  canaisAtivos?: { canal: string; label: string }[];
  // iFood pelo Orzuni (mig 369): a seção "iFood" só aparece com o direito ligado na empresa.
  ifoodLigado?: boolean;
  // R3 F7: "Preço e pausa na 99" ligado (o "Onde vende" ao criar ganha a 99).
  com99?: boolean;
  // R3 F7: o "Onde vende" do produto NOVO (Regem, iFood, 99); ao editar, a pausa fica nos campos de sempre.
  ondeVende: OndeVende;
  setOndeVende: (o: OndeVende) => void;
  onSubmit: (e: React.FormEvent) => void;
  onCancel: () => void;
  // "Também aparece em" (mig 610): a lista salva por outra pessoa no meio (409), o "Usar o que está salvo", o "＋ cadastrar
  // nova" e a dica do "Duplicar" (VC-7).
  conflitoExtras?: string[] | null;
  aoUsarExtrasSalvas?: () => void;
  aoCriarCategoria?: (nome: string) => Promise<string | null>;
  dicaDuplicar?: boolean;
  // O produto INATIVO (o "Juntar a cópia ao original" inativa a cópia — mig 610): o aviso no alto e o "Reativar", que desfaz.
  aoReativar?: () => void;
  reativando?: boolean;
  /** A principal SALVA do produto (como o servidor mandou; null = novo): o aviso da troca da principal é sobre ela. */
  principalSalva?: string | null;
}) {
  const criando = !editId;
  const inativo = !!editId && f.ativo === false;
  const aoMudarExtras = useCallback((lista: string[]) => set({ categoriasExtras: lista }), [set]);
  // "Ativo no <canal>" = o produto NÃO está na lista de canais pausados.
  const pausados: string[] = Array.isArray(f.canaisPausados) ? f.canaisPausados : [];
  const setCanal = (canal: string, ativo: boolean) => {
    const s = new Set(pausados);
    if (ativo) s.delete(canal);
    else s.add(canal);
    set({ canaisPausados: [...s] });
  };
  // Com o iFood pelo Orzuni ligado, a pausa do iFood fica na seção "iFood" ("Pausado no iFood"): aqui sai, para a
  // mesma chave não aparecer duas vezes com sentidos opostos ("Ativo" × "Pausado"). Com "Preço e pausa na 99" ligado, o
  // "Ativo no 99food" também sai (MP-11 do `regem-conferir-marcar-pelo-codigo.html`): ao criar, a 99 se marca no "Onde
  // vende"; ao editar, a seção "99" tem "Está no cardápio da 99" e "Pausado na 99".
  const canaisDaColuna = canaisAtivos.filter((c) => !(ifoodLigado && c.canal === 'ifood') && !(com99 && c.canal === '99food'));
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {inativo && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-warn/40 bg-warn/10 px-3 py-2 text-sm" role="status">
          <p className="min-w-0 flex-1 basis-64">
            <b>Este produto está inativo.</b> Não aparece no balcão, no garçom, no cardápio digital, no QR da mesa, no atendente nem no
            totem; as vendas dele continuam nos relatórios. É assim que o &quot;Juntar ao original&quot; deixa a cópia. Para vender de
            novo, reative.
          </p>
          {aoReativar && (
            <Button type="button" size="sm" variant="outline" onClick={aoReativar} disabled={reativando}>
              {reativando ? 'Reativando…' : 'Reativar'}
            </Button>
          )}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,240px)_1fr]">
        {/* ---------- Coluna esquerda: foto + status ---------- */}
        <div className="space-y-3">
          <div className="space-y-1.5 rounded-xl border border-border bg-card p-3" role="group" aria-labelledby="produto-foto-rotulo">
            <Label id="produto-foto-rotulo" className="text-xs text-muted-foreground">Foto do produto</Label>
            <ImageUpload value={f.imagemRef || undefined} onChange={(url) => set({ imagemRef: url })} alt={f.nome || 'produto'} />
            <p className="text-[11px] text-muted-foreground">Ideal <strong>quadrada 800×800</strong> (mín. 500×500). O cardápio recorta centralizado.</p>
          </div>

          <div className="rounded-xl border border-border bg-card p-3">
            <p className="mb-2 text-xs font-bold text-muted-foreground">Status</p>
            {/* Ao criar, o Regem (balcão e cardápio digital juntos) se marca no "Onde vende" (R3 F7). */}
            {!criando && (
              <>
                <label className="flex items-center gap-2 py-1 text-sm">
                  <input type="checkbox" checked={!!f.disponivelBalcao} onChange={(e) => set({ disponivelBalcao: e.target.checked })} className="h-4 w-4 accent-primary" />
                  Ativo no balcão (PDV)
                </label>
                <label className="flex items-center gap-2 py-1 text-sm">
                  <input type="checkbox" checked={!!f.disponivelCardapio} onChange={(e) => set({ disponivelCardapio: e.target.checked })} className="h-4 w-4 accent-primary" />
                  Ativo no cardápio digital
                </label>
              </>
            )}
            <label className="flex items-center gap-2 py-1 text-sm">
              <input type="checkbox" checked={!!f.destaque} onChange={(e) => set({ destaque: e.target.checked })} className="h-4 w-4 accent-primary" />
              Destaque no cardápio
            </label>

            {/* Um toggle por integração de delivery ATIVA (ex.: "Ativo no iFood").
                Só aparece quando a integração está ligada em Delivery → Integrações. */}
            {canaisDaColuna.length > 0 && (
              <div className="mt-2 border-t border-border pt-2">
                <p className="mb-1 text-[11px] font-semibold text-muted-foreground">Canais de delivery</p>
                {canaisDaColuna.map(({ canal, label }) => (
                  <label key={canal} className="flex items-center gap-2 py-1 text-sm">
                    <input
                      type="checkbox"
                      checked={!pausados.includes(canal)}
                      onChange={(e) => setCanal(canal, e.target.checked)}
                      className="h-4 w-4 accent-primary"
                    />
                    Ativo no {label}
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* ---------- Coluna direita: campos agrupados ---------- */}
        <div className="min-w-0 space-y-4">
          <Secao titulo="Identificação">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="produto-nome" className="text-xs">Nome</Label>
                <Input id="produto-nome" value={f.nome} onChange={(e) => set({ nome: e.target.value })} required placeholder="Ex.: X-Burger" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="produto-categoria-id" className="text-xs">Categoria *</Label>
                <select id="produto-categoria-id"
                  className={selectCls}
                  required
                  aria-invalid={!f.categoriaId}
                  value={f.categoriaId}
                  onChange={(e) => set({ categoriaId: e.target.value })}
                >
                  <option value="">— selecione a categoria —</option>
                  {categorias.map((c) => (
                    <option key={c.id} value={c.id}>{catLabel(c)}</option>
                  ))}
                </select>
                {!f.categoriaId && (
                  <p className="text-[11px] text-destructive">Obrigatória: organiza o produto no cardápio e no PDV.</p>
                )}
              </div>
              <div className="space-y-1">
                <Label htmlFor="produto-codigo" className="text-xs">Código / SKU (PDV)</Label>
                <Input id="produto-codigo" value={f.codigo} onChange={(e) => set({ codigo: e.target.value })} placeholder="p/ integrações" />
              </div>
              {/* "Também aparece em" (mig 610): o MESMO produto, com o mesmo código PDV, em outras categorias além da principal. */}
              <div className="space-y-2 sm:col-span-2">
                <TambemApareceEm
                  key={editId ?? 'novo'}
                  categorias={categorias}
                  principal={f.categoriaId || null}
                  principalSalva={principalSalva}
                  valor={Array.isArray(f.categoriasExtras) ? f.categoriasExtras : []}
                  aoMudar={aoMudarExtras}
                  catLabel={catLabel}
                  aoCriarCategoria={aoCriarCategoria}
                />
                {conflitoExtras && (
                  <AvisoCategoriasAlteradas
                    atual={conflitoExtras}
                    categorias={categorias}
                    catLabel={catLabel}
                    aoUsar={() => aoUsarExtrasSalvas?.()}
                  />
                )}
                {dicaDuplicar && <DicaDoDuplicar />}
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="produto-descricao" className="text-xs">Descrição</Label>
                <Input id="produto-descricao" value={f.descricao} onChange={(e) => set({ descricao: e.target.value })} placeholder="Aparece no cardápio digital" />
              </div>
            </div>
          </Secao>

          <Secao titulo="Preço e custo">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {/* Os dois preços (mig 609, P-6 do `regem-preco-balcao-cardapio.html` — muda a decisão 14 do
                  `regem-conciliacao-ifood.html`): editáveis ao criar, ao editar e na cópia. Ao editar, só o que mudou vai ao
                  servidor, com a auditoria de → para (a mesma da Gestão). Sem "Ver valores em R$", ao editar, só mostra. */}
              {criando || verFin ? (
                <>
                  <div className="space-y-1">
                    <Label htmlFor="produto-preco-venda" className="text-xs">Preço no balcão (R$)</Label>
                    <Input id="produto-preco-venda" type="number" min="0" step="0.01" value={f.precoVenda} onChange={(e) => set({ precoVenda: e.target.value })} placeholder="0,00" required aria-describedby="produto-preco-venda-ajuda" />
                    <p id="produto-preco-venda-ajuda" className="text-[11px] text-muted-foreground">PDV, comanda e mesa, QR da mesa e totem.</p>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="produto-preco-cardapio" className="text-xs">Preço no cardápio digital (R$, opcional)</Label>
                    <Input id="produto-preco-cardapio" type="number" min="0" step="0.01" value={f.precoCardapio ?? ''} onChange={(e) => set({ precoCardapio: e.target.value })} placeholder="igual ao balcão" aria-describedby="produto-preco-cardapio-ajuda" />
                    <p id="produto-preco-cardapio-ajuda" className="text-[11px] text-muted-foreground">
                      Em branco: o mesmo do balcão. Vale no cardápio digital, no atendente do WhatsApp e no pedido de entrega lançado à mão.
                    </p>
                  </div>
                </>
              ) : (
                <>
                  <div className="space-y-1">
                    <p className="text-xs font-medium">Preço no balcão</p>
                    <p className="flex h-10 items-center rounded-md border border-dashed border-border px-3 font-mono text-sm">
                      {String(f.precoVenda ?? '') !== '' ? brl(Number(String(f.precoVenda).replace(',', '.'))) : '—'}
                    </p>
                  </div>
                  <div className="space-y-1">
                    <p className="text-xs font-medium">Preço no cardápio digital</p>
                    <p className="flex h-10 items-center rounded-md border border-dashed border-border px-3 font-mono text-sm">
                      {String(f.precoCardapio ?? '') !== '' ? brl(Number(String(f.precoCardapio).replace(',', '.'))) : 'igual ao balcão'}
                    </p>
                  </div>
                  <p className="text-[11px] text-muted-foreground sm:col-span-2">Seu perfil não muda preço: pede &quot;Ver valores em R$&quot;.</p>
                </>
              )}
              {!criando && (
                <p className="text-[11px] text-muted-foreground sm:col-span-2">
                  O preço no iFood e na 99 muda em{' '}
                  <Link href={linkDaGestao(f.nome)} className="font-semibold text-foreground underline underline-offset-2">
                    Delivery › Gestão do catálogo
                  </Link>
                  .
                </p>
              )}
              <div className="space-y-1">
                <Label htmlFor="produto-preco-promocional" className="text-xs">Preço promocional &quot;por&quot; (R$)</Label>
                <Input id="produto-preco-promocional" type="number" value={f.precoPromocional} onChange={(e) => set({ precoPromocional: e.target.value })} placeholder="opcional, só no cardápio digital" aria-describedby="produto-preco-promocional-ajuda" />
                <p id="produto-preco-promocional-ajuda" className="text-[11px] text-muted-foreground">
                  Só no cardápio digital; menor que o preço do cardápio digital (em branco, o do balcão).
                </p>
              </div>
              {/* Custo derivado (read-only) — só p/ quem vê financeiro (o servidor
                  nula o valor pros demais). Prioridade override→ficha→estoque. */}
              {verFin && (
                <div className="space-y-1 sm:col-span-2" role="group" aria-labelledby="produto-custo-rotulo">
                  <Label id="produto-custo-rotulo" className="text-xs">Custo (calculado)</Label>
                  {f.custoEfetivo != null ? (
                    <div className="flex h-10 items-center rounded-md border border-border bg-muted/40 px-3 text-sm">
                      <span className="font-mono font-semibold">{brl(Number(f.custoEfetivo))}</span>
                      <span className="ml-2 truncate text-xs text-muted-foreground">{FONTE_LABEL[f.custoFonte] ?? ''}</span>
                    </div>
                  ) : (
                    <div className="flex h-10 items-center rounded-md border border-dashed border-border px-3 text-xs text-muted-foreground">
                      {f.tipo === 'combo' && (f.combo ?? []).length
                        ? 'A soma dos produtos do combo: algum ainda está sem custo'
                        : f.fichaId || f.itemId
                          ? 'Calculado ao salvar'
                          : 'Vincule uma ficha ou item de estoque'}
                    </div>
                  )}
                  <details>
                    <summary className="cursor-pointer text-[11px] text-muted-foreground">Override manual (avançado)</summary>
                    <Input type="number" className="mt-1" value={f.precoCusto} onChange={(e) => set({ precoCusto: e.target.value })} placeholder="vazio = usa o custo calculado" />
                  </details>
                </div>
              )}
            </div>
          </Secao>

          {criando && (
            <OndeVendeCampos valor={ondeVende} aoMudar={setOndeVende} comIfood={ifoodLigado} com99={com99} codigo={String(f.codigo ?? '')} />
          )}

          {ifoodLigado && <IfoodFields f={f} set={set} produtoId={editId} />}
          {com99 && !criando && <Campos99 f={f} set={set} />}

          <Secao titulo="Origem do custo e produção">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="produto-ficha-id" className="text-xs">Ficha técnica (preparado)</Label>
                <select id="produto-ficha-id" className={selectCls} value={f.fichaId} onChange={(e) => set({ fichaId: e.target.value, itemId: e.target.value ? '' : f.itemId })}>
                  <option value="">— sem ficha —</option>
                  {fichas.map((fi) => (
                    <option key={fi.id} value={fi.id}>{fi.nome}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="produto-item-id" className="text-xs">Item de estoque (revenda)</Label>
                <select id="produto-item-id" className={selectCls} value={f.itemId || ''} onChange={(e) => set({ itemId: e.target.value, itemUnidade: '', fichaId: e.target.value ? '' : f.fichaId })}>
                  <option value="">— não é revenda —</option>
                  {insumos.map((it) => (
                    <option key={it.id} value={it.id}>{it.nome}</option>
                  ))}
                </select>
                {/* O item tem conversão no cadastro do estoque (1 fardo = 12 unidade): pergunta em
                    que unidade a venda baixa — é ela que dá o custo de cada unidade vendida. Cada venda
                    baixa 1: a grama e o ml que o sistema converte sozinho só entram se o cadastro os cita. */}
                {(() => {
                  const item = insumos.find((it) => it.id === f.itemId);
                  const unEstoque: string = item?.unidadeMedida ?? 'un';
                  const unidades = item ? unidadesDoCadastro(unEstoque, item.conversoes ?? [], f.itemUnidade) : [];
                  if (unidades.length < 2) return null;
                  const escolhida = unidades.find((u) => chaveUnidade(u.unidade) === chaveUnidade(f.itemUnidade)) ?? unidades[0];
                  const custo = (fator: number) => (verFin && item?.custoMedio != null ? ` · ${brl(Number(item.custoMedio) * fator)}` : '');
                  // A unidade como foi cadastrada no estoque: "1 porção (30 ml)" (pedido do dono, 16/10/2026).
                  const cadastrada = (unidade: string) => {
                    const cad = comoFoiCadastrada(unidade, unEstoque, item?.conversoes ?? []);
                    const texto = cad && (cad.equivale ?? (chaveUnidade(unidade) === chaveUnidade(unEstoque) ? null : cad.frase));
                    return texto ? ` (${texto})` : '';
                  };
                  return (
                    <select className={selectCls} aria-label="Unidade que cada venda baixa do estoque" value={escolhida.unidade} onChange={(e) => set({ itemUnidade: e.target.value })}>
                      {unidades.map((u) => (
                        <option key={u.unidade} value={u.unidade}>
                          Cada venda baixa 1 {u.unidade}{cadastrada(u.unidade)}{custo(u.fator)}
                        </option>
                      ))}
                    </select>
                  );
                })()}
                <p className="text-[11px] text-muted-foreground">Industrializado (ex.: lata): custo e baixa vêm do estoque.</p>
              </div>
              <div className="space-y-1">
                <Label htmlFor="produto-tipo" className="text-xs">Tipo</Label>
                <select id="produto-tipo" className={selectCls} value={f.tipo} onChange={(e) => set({ tipo: e.target.value })}>
                  <option value="simples">Simples</option>
                  <option value="variavel">Variável (tamanhos)</option>
                  <option value="combo">Combo</option>
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="produto-unidade" className="text-xs">Unidade</Label>
                <SeletorDeUnidade id="produto-unidade" value={f.unidadeMedida} onChange={(u) => set({ unidadeMedida: u })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="produto-setor-producao-id" className="text-xs">Setor de produção (KDS)</Label>
                <select id="produto-setor-producao-id" className={selectCls} value={f.setorProducaoId} onChange={(e) => set({ setorProducaoId: e.target.value })}>
                  <option value="">— nenhum —</option>
                  {setores.map((s) => (
                    <option key={s.id} value={s.id}>{s.nome}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="produto-tempo-preparo-min" className="text-xs">Tempo de preparo (min)</Label>
                <Input id="produto-tempo-preparo-min" type="number" value={f.tempoPreparoMin} onChange={(e) => set({ tempoPreparoMin: e.target.value })} placeholder="p/ cores do KDS" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="produto-validade-dias" className="text-xs">Validade (dias)</Label>
                <Input id="produto-validade-dias" type="number" value={f.validadeDias} onChange={(e) => set({ validadeDias: e.target.value })} placeholder="opcional" />
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-4">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={f.controlaEstoque} onChange={(e) => set({ controlaEstoque: e.target.checked })} className="h-4 w-4 accent-primary" />
                Controla estoque
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={f.vaiParaProducao} onChange={(e) => set({ vaiParaProducao: e.target.checked })} className="h-4 w-4 accent-primary" />
                Vai para produção (KDS)
              </label>
            </div>
          </Secao>

          <VariacoesEditor f={f} set={set} podeMudarPreco={criando || verFin} />

          {f.tipo === 'combo' && (
            <ComboEditor f={f} set={set} produtos={produtos} editId={editId} />
          )}

          <SecaoDobravel titulo="Cardápio digital (selos e opções)">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="produto-duracao-min" className="text-xs">Duração (min) — serviços</Label>
                <Input id="produto-duracao-min" type="number" value={f.duracaoMin} onChange={(e) => set({ duracaoMin: e.target.value })} placeholder="—" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="produto-venda-multiplo" className="text-xs">Vende em múltiplos de (B2B)</Label>
                <Input id="produto-venda-multiplo" type="number" value={f.vendaMultiplo} onChange={(e) => set({ vendaMultiplo: e.target.value })} placeholder="1" />
              </div>
            </div>
            <label className="mt-3 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={f.atacadoAtivo} onChange={(e) => set({ atacadoAtivo: e.target.checked })} className="h-4 w-4 accent-primary" />
              Ativar preço de atacado (desconto por volume)
            </label>
            <p className="mt-1 text-xs text-muted-foreground">
              Com o atacado ligado, as faixas de desconto por quantidade (definidas ao editar o produto) valem no PDV e no cardápio.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {SELOS.map((s) => {
                const on = f.selos.includes(s.v);
                return (
                  <button
                    key={s.v}
                    type="button"
                    onClick={() => set({ selos: on ? f.selos.filter((x: string) => x !== s.v) : [...f.selos, s.v] })}
                    className={`rounded-full border px-3 py-1 text-xs font-medium ${on ? 'border-primary bg-primary/15 text-primary' : 'border-border text-muted-foreground'}`}
                  >
                    {s.l}
                  </button>
                );
              })}
            </div>
          </SecaoDobravel>

          {/* Peça também: sugestões vinculadas (prioridade sobre o automático). */}
          <SecaoDobravel titulo="Peça também (sugestões no cardápio)">
            <p className="mb-2 text-[11px] text-muted-foreground">
              Produtos sugeridos quando este entra no carrinho. Vazio → o cardápio sugere os mais pedidos automaticamente.
            </p>
            {(f.sugestoes ?? []).length > 0 && (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {(f.sugestoes ?? []).map((id: string) => {
                  const p = (produtos ?? []).find((x: any) => x.id === id);
                  return (
                    <span key={id} className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
                      {p?.nome ?? 'Produto'}
                      <button
                        type="button"
                        aria-label="Remover sugestão"
                        onClick={() => set({ sugestoes: (f.sugestoes ?? []).filter((s: string) => s !== id) })}
                        className="text-primary/70 hover:text-primary"
                      >
                        ×
                      </button>
                    </span>
                  );
                })}
              </div>
            )}
            <select
              className={selectCls}
              aria-label="Adicionar produto sugerido"
              value=""
              onChange={(e) => {
                const id = e.target.value;
                if (id && !(f.sugestoes ?? []).includes(id)) set({ sugestoes: [...(f.sugestoes ?? []), id] });
              }}
            >
              <option value="">＋ Adicionar sugestão…</option>
              {(produtos ?? [])
                .filter((p: any) => p.id !== editId && !(f.sugestoes ?? []).includes(p.id))
                .map((p: any) => (
                  <option key={p.id} value={p.id}>{p.nome}</option>
                ))}
            </select>
          </SecaoDobravel>

          {editId && <AvisoFiscalDoProduto produtoId={editId} />}
          <SecaoDobravel titulo="Fiscal (NCM, CFOP, PIS/COFINS…)">
            <FiscalFields f={f} set={set} />
          </SecaoDobravel>

          <div className="flex justify-end">
            <Button type="submit" disabled={salvando}>
              {salvando ? 'Salvando…' : editId ? 'Salvar alterações' : 'Cadastrar produto'}
            </Button>
          </div>
        </div>
      </div>
    </form>
  );
}
