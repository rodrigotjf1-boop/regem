'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, getToken, getCategoria } from '@/lib/api';
import { toast } from '@/lib/toast';
import { recusaPedido } from '@/lib/pedidos-de-cancelamento';
import { Shell } from '@/components/app-shell/shell';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { imprimirCupomNavegador } from '@/lib/print-cupom';
import { ondeSaiu } from '@/lib/reimpressao';
import { AvisoPedidoDelivery } from '@/components/pdv/aviso-pedido-delivery';
import { CancelarVenda } from '@/components/pdv/cancelar-venda';
import { LinhaDoCupom } from '@/components/pdv/linha-do-cupom';
import { PedidosDeCancelamento } from '@/components/pdv/pedidos-de-cancelamento';
import { nomeDaVenda, qualAbrir, type CupomDoBalcao } from '@/lib/cupons-do-balcao';
import { textoDasEscolhasNoItem } from '@/lib/escolha-no-item';

/* eslint-disable @typescript-eslint/no-explicit-any */
const brl = (n: number) =>
  Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const hora = (d?: string) =>
  d ? new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—';
// Texto dos adicionais de um item. O servidor manda pronto em `complementosTexto` (repetido vira
// "+ 2x Bacon"; null = a descrição já traz as escolhas). Sem o campo, monta como sempre montou.
function textoDosAdicionais(it: any): string | null {
  const lista = (it?.complementos ?? []) as any[];
  const texto =
    it?.complementosTexto !== undefined ? it.complementosTexto : lista.map((cp) => (cp.tipo === 'remover' ? `sem ${cp.nome}` : `+ ${cp.nome}`)).join(' · ');
  return textoDasEscolhasNoItem(texto, it?.quantidade) || null;
}

export default function CuponsPage() {
  const router = useRouter();
  // cat resolvido no cliente (evita divergência de hidratação: no SSR o token
  // é null e viraria presidente só depois de montar).
  const [cat, setCat] = useState<string | null>(null);
  const isPresidente = cat === 'presidente';
  const [cupons, setCupons] = useState<CupomDoBalcao[] | null>(null);
  // O resultado da busca pela senha: todas as vendas com ela (pedido do dono, 02/01/2027).
  const [achados, setAchados] = useState<{ senha: string; lista: CupomDoBalcao[] } | null>(null);
  const [erro, setErro] = useState('');
  const [sel, setSel] = useState<any>(null); // cupom detalhado (com itens)
  const [cancelLivre, setCancelLivre] = useState<boolean | null>(null);
  const [busca, setBusca] = useState('');
  const [buscando, setBuscando] = useState(false);
  const [reimprimindo, setReimprimindo] = useState(false);

  const reload = useCallback(async () => {
    setErro('');
    try {
      const [cs, cfg] = await Promise.all([
        api.vendasCupons(),
        api.vendasConfig().catch(() => ({ cancelamentoLivre: false })),
      ]);
      setCupons(cs);
      setCancelLivre(!!(cfg as any).cancelamentoLivre);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro ao carregar');
    }
  }, []);

  useEffect(() => {
    if (!getToken()) {
      router.replace('/entrar');
      return;
    }
    setCat(getCategoria());
    reload();
  }, [reload, router]);

  async function abrir(id: string) {
    try {
      const c: any = await api.vendasCupom(id);
      setSel(c);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao abrir cupom');
    }
  }

  async function buscarPorSenha() {
    const n = busca.trim();
    if (!n) return;
    setBuscando(true);
    try {
      const lista = await api.buscarCuponsSenha(n);
      setAchados({ senha: n.toUpperCase(), lista });
      const unico = qualAbrir(lista);
      if (unico) await abrir(unico);
    } catch (e) {
      setAchados(null);
      toast.error(e instanceof Error ? e.message : 'Nenhum cupom com essa senha.');
    } finally {
      setBuscando(false);
    }
  }

  async function reimprimir() {
    if (!sel) return;
    setReimprimindo(true);
    try {
      const res: any = await api.reimprimirCupom(sel.id);
      if (res && typeof res === 'object' && res.enfileirados === 0) toast.error(res.aviso || 'Nenhuma impressora disponível.');
      else if (res?.aviso) toast.info(res.aviso);
      else toast.success(`2ª via enviada.${ondeSaiu(res)}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao reimprimir');
    } finally {
      setReimprimindo(false);
    }
  }

  async function toggleLivre(ativo: boolean) {
    try {
      await api.setCancelamentoLivre(ativo);
      setCancelLivre(ativo);
      toast.success(ativo ? 'Atendente pode cancelar sem autorização.' : 'Cancelamento exige gerente.');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao salvar');
    }
  }

  const naTela = achados?.lista ?? cupons;

  return (
    <Shell eyebrow="PDV · vendas" title="Cupons">
      <div className="space-y-4">
        {erro && <p className="text-destructive">{erro}</p>}

        {cat && <PedidosDeCancelamento responde={recusaPedido(cat)} aoAbrir={abrir} />}

        {isPresidente && (
          <Card className="p-4">
            <h2 className="mb-1 font-display text-sm font-bold">Cancelamento pelo atendente</h2>
            <p className="mb-2 text-xs text-muted-foreground">
              Defina se o atendente pode cancelar vendas sem autorização de um gerente. Desligado, ele pede o cancelamento e você autoriza.
            </p>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={!!cancelLivre}
                onChange={(e) => toggleLivre(e.target.checked)}
                className="h-4 w-4 accent-primary"
                aria-label="Permitir cancelamento livre pelo atendente"
              />
              Atendente pode cancelar sem autorização
            </label>
          </Card>
        )}

        <Card className="p-3">
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex-1 space-y-1">
              <Label htmlFor="cupons-busca" className="text-xs">Buscar por senha/nº</Label>
              <Input id="cupons-busca"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') buscarPorSenha();
                }}
                placeholder="Ex.: 42 ou B-42"
              />
            </div>
            <Button type="button" variant="outline" disabled={buscando} onClick={buscarPorSenha}>
              {buscando ? 'Buscando…' : 'Buscar'}
            </Button>
          </div>
        </Card>

        <Card className="p-4">
          {achados ? (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">
                {achados.lista.length === 1 ? '1 venda' : `${achados.lista.length} vendas`} com a senha {achados.senha}
              </p>
              <Button type="button" variant="outline" size="sm" onClick={() => { setAchados(null); setBusca(''); }}>
                Voltar às últimas vendas
              </Button>
            </div>
          ) : (
            <div className="mb-3">
              <p className="text-sm font-medium text-muted-foreground">Últimas vendas {cupons ? `(${cupons.length})` : ''}</p>
              <p className="text-xs text-muted-foreground">Balcão, mesa, totem e retirada. As entregas ficam em Delivery › Cupons.</p>
            </div>
          )}
          {!cupons && !achados && !erro && <p className="text-sm text-muted-foreground">Carregando…</p>}
          {!achados && cupons?.length === 0 && (
            <p className="text-sm text-muted-foreground">Nenhuma venda registrada ainda.</p>
          )}
          <div className="space-y-2">
            {naTela?.map((c) => (
              <LinhaDoCupom key={c.id} cupom={c} aoAbrir={(id) => void abrir(id)} />
            ))}
          </div>
        </Card>
      </div>

      {/* Detalhe do cupom */}
      {sel && (
        <div className="fixed inset-0 z-30 grid place-items-center overflow-y-auto bg-black/50 p-4" onClick={() => setSel(null)}>
          <Card className="w-full max-w-md p-5" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="min-w-0 break-words font-display font-semibold">
                {nomeDaVenda(sel)} · <span className="whitespace-nowrap">{brl(Number(sel.total))}</span>
              </h3>
              <Button type="button" variant="ghost" size="sm" onClick={() => setSel(null)}>fechar</Button>
            </div>

            <div className="mb-3 space-y-1">
              {(sel.itens ?? []).map((it: any) => (
                <div key={it.id} className="text-sm">
                  <div className="flex justify-between">
                    <span>{it.quantidade}× {it.descricao ?? it.nome}</span>
                    <span className="font-mono">{brl(Number(it.precoUnitario ?? it.preco ?? 0) * Number(it.quantidade))}</span>
                  </div>
                  {/* O servidor manda o texto pronto ("+ 2x Bacon · sem Cebola"); null = a descrição
                      do item já traz as escolhas (pedido do cardápio). */}
                  {textoDosAdicionais(it) && (
                    <p className="pl-4 text-[11px] text-muted-foreground">{textoDosAdicionais(it)}</p>
                  )}
                </div>
              ))}
              {/* A taxa que está dentro do total: sem esta linha, a soma dos itens não fecha com ele. */}
              {sel.taxaNaVia && (
                <div className="flex justify-between text-sm text-muted-foreground">
                  <span>Taxa de serviço {Number(sel.taxaNaVia.pct).toLocaleString('pt-BR')}% (opcional)</span>
                  <span className="font-mono">{brl(Number(sel.taxaNaVia.valor))}</span>
                </div>
              )}
            </div>

            <div className="mb-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={reimprimindo}
                onClick={reimprimir}
                title="Reenvia para a impressora térmica pelo servidor local"
              >
                {reimprimindo ? 'Enviando…' : '🖨 Reimprimir (térmica)'}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => imprimirCupomNavegador(sel)}
                title="Imprime pelo navegador — use no modo nuvem ou se o servidor local estiver fora"
              >
                🌐 Imprimir (navegador)
              </Button>
            </div>

            {sel.status === 'cancelada' ? (
              <p className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
                Venda cancelada em {hora(sel.canceladaEm)}
                {sel.motivoCancelamento ? ` · ${sel.motivoCancelamento}` : ''}
              </p>
            ) : sel.status === 'falha' ? (
              // Falha de pagamento do totem: informativo, sem cancelar/estornar
              // (não movimentou estoque nem caixa).
              <p className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
                Pedido não pago — falha no totem
                {sel.motivoCancelamento ? ` · ${sel.motivoCancelamento}` : ''}
                <span className="mt-1 block text-xs text-muted-foreground">
                  Registro só para controle — não baixou estoque nem entrou no caixa.
                </span>
              </p>
            ) : sel.pedidoDelivery ? (
              <div className="border-t border-border pt-3">
                <AvisoPedidoDelivery pedido={sel.pedidoDelivery} />
              </div>
            ) : (
              <div className="border-t border-border pt-3">
                <CancelarVenda
                  key={sel.id}
                  venda={sel}
                  aoCancelar={() => {
                    setSel(null);
                    setAchados(null); // a lista da busca mostrava a venda valendo
                    void reload();
                  }}
                  aoMudar={() => {
                    void abrir(sel.id);
                    void reload();
                  }}
                />
              </div>
            )}
          </Card>
        </div>
      )}
    </Shell>
  );
}
