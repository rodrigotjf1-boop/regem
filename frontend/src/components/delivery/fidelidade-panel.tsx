'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InputMoeda } from '@/components/ui/input-moeda';
import { brl } from '@/components/ui/lista';
import { ehProdutoDeGraca, produtosDoPremio } from '@/lib/premio-do-plano';

/* eslint-disable @typescript-eslint/no-explicit-any */

const numero = (v: unknown) => Number(String(v ?? '').replace(',', '.')) || 0;

/** O prêmio em palavras, do jeito que ele sai (ERR-1977): "100% % em produtos selecionados" não dizia que o cliente leva UM, nem entre quantos. */
function premioEmPalavras(p: any, produtos: any[]): string {
  if (p.recompensaTipo === 'valor_fixo') return `${brl(numero(p.recompensaValor))} de desconto no próximo pedido`;
  const desconto = `${String(numero(p.recompensaValor)).replace('.', ',')}% de desconto`;
  if (p.recompensaTipo !== 'percentual_produtos') return `${desconto} no próximo pedido`;
  const marcados = produtosDoPremio(p);
  const nome = marcados.length === 1 ? (produtos.find((x) => x.id === marcados[0])?.nome ?? 'o produto marcado') : null;
  if (!ehProdutoDeGraca(p)) return `${desconto} em ${nome ?? `${marcados.length} produtos marcados`}`;
  return nome ? `1 ${nome}, por conta da loja` : `1 produto por conta da loja, à escolha do cliente entre ${marcados.length} marcados`;
}

// Lista com filtro por digitação + seleção múltipla (categorias/produtos).
function ListaFiltravel({
  itens, selecionados, onChange, disabled, placeholder,
}: {
  itens: any[]; selecionados: string[]; onChange: (ids: string[]) => void; disabled?: boolean; placeholder?: string;
}) {
  const [q, setQ] = useState('');
  const filtrados = itens.filter((p) => String(p.nome ?? '').toLowerCase().includes(q.toLowerCase()));
  const toggle = (id: string) =>
    onChange(selecionados.includes(id) ? selecionados.filter((x) => x !== id) : [...selecionados, id]);
  return (
    <div>
      <Input placeholder={placeholder ?? 'Filtrar…'} value={q} onChange={(e) => setQ(e.target.value)} disabled={disabled} className="mb-1" />
      <div className="max-h-40 space-y-1 overflow-y-auto rounded-md border border-input p-2">
        {filtrados.map((p) => (
          <label key={p.id} className="flex cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-primary" checked={selecionados.includes(p.id)} onChange={() => toggle(p.id)} disabled={disabled} />
            <span className="truncate">{p.nome}</span>
          </label>
        ))}
        {filtrados.length === 0 && <p className="text-xs text-muted-foreground">Nada encontrado.</p>}
      </div>
      {selecionados.length > 0 && <p className="mt-1 text-[11px] text-muted-foreground">{selecionados.length} selecionado(s)</p>}
    </div>
  );
}

const PLANO_VAZIO = {
  id: '',
  nome: '',
  ativo: true,
  qualificadorTipo: 'qualquer',
  qualificadorId: '',
  qualificadorIds: [] as string[],
  pontosMeta: 10,
  recompensaTipo: 'percentual_proximo',
  recompensaValor: '',
  recompensaProdutos: [] as string[],
  prazoResgateDias: '',
  semPrazo: true,
};

export function FidelidadePanel({ pode }: { pode: boolean }) {
  const [planos, setPlanos] = useState<any[]>([]);
  const [produtos, setProdutos] = useState<any[]>([]);
  const [categorias, setCategorias] = useState<any[]>([]);
  const [form, setForm] = useState<any>({ ...PLANO_VAZIO });
  const [aba, setAba] = useState<'planos' | 'participantes' | 'relatorio'>('planos');
  const [salvando, setSalvando] = useState(false);

  async function recarregar() {
    try {
      setPlanos((await api.fidelidadePlanos()) as any[]);
    } catch {
      /* ignore */
    }
  }
  useEffect(() => {
    recarregar();
    api.produtos().then((p: any) => setProdutos((p as any[]) ?? [])).catch(() => {});
    api.produtoCategorias().then((c: any) => setCategorias((c as any[]) ?? [])).catch(() => {});
  }, []);

  const set = (patch: any) => setForm((s: any) => ({ ...s, ...patch }));

  function editar(p: any) {
    setForm({
      id: p.id,
      nome: p.nome,
      ativo: p.ativo,
      qualificadorTipo: p.qualificadorTipo,
      qualificadorId: p.qualificadorId ?? '',
      qualificadorIds: (p.qualificadorIds?.length ? p.qualificadorIds : (p.qualificadorId ? [p.qualificadorId] : [])) as string[],
      pontosMeta: p.pontosMeta,
      recompensaTipo: p.recompensaTipo,
      recompensaValor: String(p.recompensaValor ?? ''),
      recompensaProdutos: p.recompensaProdutos ?? [],
      prazoResgateDias: p.prazoResgateDias ? String(p.prazoResgateDias) : '',
      semPrazo: !p.prazoResgateDias,
    });
    setAba('planos');
  }

  async function salvar() {
    if (!form.nome.trim()) return toast.error('Informe o nome do plano.');
    if (form.qualificadorTipo === 'produto' && !form.qualificadorId)
      return toast.error('Escolha o produto que dá ponto.');
    if (form.qualificadorTipo === 'categoria' && !(form.qualificadorIds?.length))
      return toast.error('Escolha ao menos uma categoria que dá ponto.');
    // As recusas do prêmio são as do servidor (`salvarPlano`), com as mesmas frases.
    const recompensaValor = numero(form.recompensaValor);
    if (recompensaValor <= 0) return toast.error('Informe quanto o prêmio dá de desconto.');
    if (form.recompensaTipo !== 'valor_fixo' && recompensaValor > 100) return toast.error('O desconto em porcentagem vai até 100%.');
    if (form.recompensaTipo === 'percentual_produtos' && !form.recompensaProdutos.length)
      return toast.error('Marque ao menos um produto para o prêmio.');
    setSalvando(true);
    try {
      await api.salvarFidelidadePlano({
        id: form.id || undefined,
        nome: form.nome.trim(),
        ativo: form.ativo,
        qualificadorTipo: form.qualificadorTipo,
        qualificadorId:
          form.qualificadorTipo === 'produto'
            ? form.qualificadorId
            : form.qualificadorTipo === 'categoria'
              ? (form.qualificadorIds[0] ?? null)
              : null,
        qualificadorIds:
          form.qualificadorTipo === 'categoria'
            ? form.qualificadorIds
            : form.qualificadorTipo === 'produto' && form.qualificadorId
              ? [form.qualificadorId]
              : [],
        pontosMeta: Number(form.pontosMeta) || 1,
        recompensaTipo: form.recompensaTipo,
        recompensaValor,
        recompensaProdutos: form.recompensaTipo === 'percentual_produtos' ? form.recompensaProdutos : [],
        prazoResgateDias: form.semPrazo ? null : Number(form.prazoResgateDias) || null,
      });
      toast.success(form.id ? 'Plano atualizado.' : 'Plano criado.');
      setForm({ ...PLANO_VAZIO });
      recarregar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao salvar');
    } finally {
      setSalvando(false);
    }
  }

  async function excluir(p: any) {
    if (!confirm(`Excluir o plano "${p.nome}"? TODOS os clientes perderão os pontos acumulados nele.`)) return;
    try {
      await api.removerFidelidadePlano(p.id);
      toast.success('Plano excluído.');
      recarregar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro');
    }
  }

  async function finalizar(p: any) {
    if (!confirm(`Finalizar "${p.nome}"? Não gera mais pontos, mas os prêmios já conquistados seguem válidos até os clientes resgatarem.`)) return;
    try {
      await api.finalizarFidelidadePlano(p.id);
      toast.success('Plano finalizado (sem novos pontos).');
      recarregar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro');
    }
  }

  const deGraca = ehProdutoDeGraca({ recompensaTipo: form.recompensaTipo, recompensaValor: numero(form.recompensaValor) });

  return (
    <div className="space-y-4">
      <div className="flex gap-2 border-b border-border">
        {([
          ['planos', 'Planos'],
          ['participantes', 'Participantes'],
          ['relatorio', 'Prêmios resgatados'],
        ] as const).map(([k, l]) => (
          <button
            key={k}
            type="button"
            onClick={() => setAba(k)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${aba === k ? 'border-primary text-primary' : 'border-transparent text-muted-foreground'}`}
          >
            {l}
          </button>
        ))}
      </div>

      {aba === 'planos' && (
        <div className="space-y-4">
          {/* Formulário do plano */}
          <div className="max-w-2xl space-y-3 rounded-lg border border-border p-3">
            <p className="text-sm font-semibold">{form.id ? 'Editar plano' : 'Novo plano de fidelidade'}</p>
            <Input placeholder="Nome do plano (ex: Clube do Burger)" value={form.nome} onChange={(e) => set({ nome: e.target.value })} disabled={!pode} />

            <div className="grid gap-2 sm:grid-cols-2">
              <div>
                <label htmlFor="fidelidade-qualificador-tipo" className="mb-1 block text-xs text-muted-foreground">Ganha 1 ponto por pedido com…</label>
                <select id="fidelidade-qualificador-tipo" className="flex h-11 w-full rounded-md border border-input bg-card px-2 text-sm" value={form.qualificadorTipo} onChange={(e) => set({ qualificadorTipo: e.target.value, qualificadorId: '' })} disabled={!pode}>
                  <option value="qualquer">Qualquer pedido</option>
                  <option value="categoria">Item de uma categoria</option>
                  <option value="produto">Um produto específico</option>
                </select>
              </div>
              {form.qualificadorTipo === 'categoria' && (
                <div role="group" aria-labelledby="fidelidade-categorias-rotulo">
                  <label id="fidelidade-categorias-rotulo" className="mb-1 block text-xs text-muted-foreground">Categorias (uma ou mais)</label>
                  <ListaFiltravel itens={categorias} selecionados={form.qualificadorIds} onChange={(ids) => set({ qualificadorIds: ids })} disabled={!pode} placeholder="Filtrar categoria…" />
                </div>
              )}
              {form.qualificadorTipo === 'produto' && (
                <div>
                  <label htmlFor="fidelidade-qualificador-id" className="mb-1 block text-xs text-muted-foreground">Produto</label>
                  <select id="fidelidade-qualificador-id" className="flex h-11 w-full rounded-md border border-input bg-card px-2 text-sm" value={form.qualificadorId} onChange={(e) => set({ qualificadorId: e.target.value })} disabled={!pode}>
                    <option value="">Selecione…</option>
                    {produtos.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
                  </select>
                </div>
              )}
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <div>
                <label htmlFor="fidelidade-pontos-meta" className="mb-1 block text-xs text-muted-foreground">Pontos para ganhar o prêmio</label>
                <Input id="fidelidade-pontos-meta" type="number" min={1} value={form.pontosMeta} onChange={(e) => set({ pontosMeta: e.target.value })} disabled={!pode} />
              </div>
              <div>
                <label htmlFor="fidelidade-recompensa-tipo" className="mb-1 block text-xs text-muted-foreground">Tipo de prêmio</label>
                <select id="fidelidade-recompensa-tipo" className="flex h-11 w-full rounded-md border border-input bg-card px-2 text-sm" value={form.recompensaTipo} onChange={(e) => set({ recompensaTipo: e.target.value })} disabled={!pode}>
                  <option value="percentual_proximo">% de desconto no próximo pedido</option>
                  <option value="percentual_produtos">% de desconto em produtos selecionados</option>
                  <option value="valor_fixo">R$ fixo no próximo pedido</option>
                </select>
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <div>
                {/* um dos dois campos de cada vez: os dois com o mesmo id, e o rótulo aponta para o que estiver na tela */}
                <label htmlFor="fidelidade-recompensa-valor" className="mb-1 block text-xs text-muted-foreground">{form.recompensaTipo === 'valor_fixo' ? 'Valor do desconto' : '% de desconto'}</label>
                {form.recompensaTipo === 'valor_fixo' ? (
                  <InputMoeda id="fidelidade-recompensa-valor" value={form.recompensaValor} onChange={(v) => set({ recompensaValor: v })} disabled={!pode} ariaLabel="Valor do desconto" />
                ) : (
                  <div className="relative">
                    <Input id="fidelidade-recompensa-valor" type="number" className="pr-6" value={form.recompensaValor} onChange={(e) => set({ recompensaValor: e.target.value })} disabled={!pode} />
                    <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">%</span>
                  </div>
                )}
                {deGraca && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    O cliente leva 1 dos produtos marcados, à escolha dele. Com mais de um no pedido, sai o mais caro; os adicionais pagos continuam cobrados.
                  </p>
                )}
              </div>
              {form.recompensaTipo === 'percentual_produtos' && (
                <div role="group" aria-labelledby="fidelidade-produtos-rotulo">
                  <label id="fidelidade-produtos-rotulo" className="mb-1 block text-xs text-muted-foreground">{deGraca ? 'Produtos que o cliente pode escolher' : 'Produtos com desconto'}</label>
                  <ListaFiltravel itens={produtos} selecionados={form.recompensaProdutos} onChange={(ids) => set({ recompensaProdutos: ids })} disabled={!pode} placeholder="Filtrar produto…" />
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4 accent-primary" checked={form.semPrazo} onChange={(e) => set({ semPrazo: e.target.checked })} disabled={!pode} />
                Sem prazo para resgate (indeterminado)
              </label>
              {!form.semPrazo && (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">Prazo (dias):</span>
                  <Input className="w-24" type="number" min={1} value={form.prazoResgateDias} onChange={(e) => set({ prazoResgateDias: e.target.value })} disabled={!pode} />
                </div>
              )}
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4 accent-primary" checked={form.ativo} onChange={(e) => set({ ativo: e.target.checked })} disabled={!pode} />
                Ativo
              </label>
            </div>

            {pode && (
              <div className="flex gap-2">
                <Button type="button" onClick={salvar} disabled={salvando}>{form.id ? 'Salvar alterações' : 'Criar plano'}</Button>
                {form.id && <Button type="button" variant="outline" onClick={() => setForm({ ...PLANO_VAZIO })}>Cancelar</Button>}
              </div>
            )}
          </div>

          {/* Lista de planos */}
          <div className="space-y-2">
            {planos.length === 0 && <p className="text-sm text-muted-foreground">Nenhum plano cadastrado.</p>}
            {planos.map((p) => (
              <div key={p.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">
                    {p.nome}{' '}
                    {p.status === 'finalizando' && <span className="rounded bg-warn/15 px-1.5 py-0.5 text-[10px] text-warn">finalizando</span>}
                    {!p.ativo && p.status !== 'finalizando' && <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] text-muted-foreground">inativo</span>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {p.pontosMeta} {p.pontosMeta === 1 ? 'ponto' : 'pontos'} · {premioEmPalavras(p, produtos)}
                    {p.prazoResgateDias ? ` · resgate em até ${p.prazoResgateDias} dias` : ' · sem prazo'}
                  </p>
                </div>
                {pode && (
                  <div className="flex gap-1">
                    <button type="button" onClick={() => editar(p)} className="rounded border border-border px-2 py-1 text-xs">editar</button>
                    {p.status !== 'finalizando' && <button type="button" onClick={() => finalizar(p)} className="rounded border border-border px-2 py-1 text-xs">finalizar</button>}
                    <button type="button" onClick={() => excluir(p)} className="rounded border border-border px-2 py-1 text-xs text-destructive">excluir</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {aba === 'participantes' && <Participantes planos={planos} pode={pode} />}
      {aba === 'relatorio' && <Relatorio />}
    </div>
  );
}

// Lista de participantes de um plano + ajuste manual de pontos por telefone.
function Participantes({ planos, pode }: { planos: any[]; pode: boolean }) {
  const [planoId, setPlanoId] = useState('');
  const [busca, setBusca] = useState('');
  const [lista, setLista] = useState<any[]>([]);
  const [ajuste, setAjuste] = useState({ telefone: '', delta: '' });

  async function carregar() {
    if (!planoId) return setLista([]);
    try {
      setLista((await api.fidelidadeParticipantes(planoId, busca)) as any[]);
    } catch {
      setLista([]);
    }
  }
  useEffect(() => {
    carregar();

  }, [planoId]);

  async function aplicar() {
    if (!planoId || !ajuste.telefone.trim() || !ajuste.delta) return;
    try {
      await api.ajustarFidelidadePontos(planoId, {
        telefone: ajuste.telefone.trim(),
        delta: Number(ajuste.delta),
      });
      toast.success('Pontos ajustados.');
      setAjuste({ telefone: '', delta: '' });
      carregar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro');
    }
  }

  return (
    <div className="space-y-3">
      <select aria-label="Plano" className="flex h-11 w-full max-w-md rounded-md border border-input bg-card px-2 text-sm" value={planoId} onChange={(e) => setPlanoId(e.target.value)}>
        <option value="">Selecione um plano…</option>
        {planos.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
      </select>

      {planoId && (
        <>
          <div className="flex flex-wrap items-end gap-2">
            <Input className="w-52" placeholder="Buscar por telefone" value={busca} onChange={(e) => setBusca(e.target.value)} />
            <Button type="button" variant="outline" onClick={carregar}>Buscar</Button>
          </div>

          {pode && (
            <div className="flex flex-wrap items-end gap-2 rounded-lg border border-border p-3">
              <div>
                <label htmlFor="fidelidade-telefone" className="mb-1 block text-xs text-muted-foreground">Telefone do cliente</label>
                <Input id="fidelidade-telefone" className="w-52" placeholder="(DDD) número" value={ajuste.telefone} onChange={(e) => setAjuste((s) => ({ ...s, telefone: e.target.value }))} />
              </div>
              <div>
                <label htmlFor="fidelidade-delta" className="mb-1 block text-xs text-muted-foreground">Pontos (+ adiciona / − retira)</label>
                <Input id="fidelidade-delta" className="w-28" type="number" placeholder="ex: 1 ou -1" value={ajuste.delta} onChange={(e) => setAjuste((s) => ({ ...s, delta: e.target.value }))} />
              </div>
              <Button type="button" onClick={aplicar}>Aplicar</Button>
            </div>
          )}

          <div className="space-y-1.5">
            {lista.length === 0 && <p className="text-sm text-muted-foreground">Nenhum participante.</p>}
            {lista.map((c) => (
              <div key={c.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-sm">
                <span>{c.nome || 'Cliente'} · <span className="font-mono text-muted-foreground">{c.telefone}</span></span>
                <span className="font-mono font-semibold">{c.pontos} pts</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// Relatório de prêmios resgatados por dia/semana/mês.
function Relatorio() {
  const [periodo, setPeriodo] = useState('dia');
  const [dados, setDados] = useState<any[]>([]);
  useEffect(() => {
    api.fidelidadeRelatorio(periodo).then((d: any) => setDados((d as any[]) ?? [])).catch(() => setDados([]));
  }, [periodo]);
  const total = dados.reduce((a, x) => a + Number(x.total), 0);
  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        {[['dia', 'Por dia'], ['semana', 'Por semana'], ['mes', 'Por mês']].map(([k, l]) => (
          <button key={k} type="button" onClick={() => setPeriodo(k)} className={`rounded-full border px-3 py-1 text-xs font-medium ${periodo === k ? 'border-primary text-primary' : 'border-border text-muted-foreground'}`}>{l}</button>
        ))}
      </div>
      <p className="text-sm text-muted-foreground">Total de prêmios resgatados: <strong className="text-foreground">{total}</strong></p>
      <div className="space-y-1">
        {dados.length === 0 && <p className="text-sm text-muted-foreground">Nenhum resgate no período.</p>}
        {dados.map((x) => (
          <div key={x.periodo} className="flex items-center justify-between rounded border border-border px-3 py-1.5 text-sm">
            <span className="font-mono">{x.periodo}</span>
            <span className="font-semibold">{x.total}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
