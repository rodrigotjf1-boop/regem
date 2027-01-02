'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { nomeDaVenda, qualAbrir, type CupomDoBalcao } from '@/lib/cupons-do-balcao';
import { AvisoPedidoDelivery } from './aviso-pedido-delivery';
import { CancelarVenda } from './cancelar-venda';
import { LinhaDoCupom } from './linha-do-cupom';

/* eslint-disable @typescript-eslint/no-explicit-any */
const brl = (n: number) =>
  Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// Busca um cupom pela SENHA e permite cancelar (com estorno). Alterar um cupom
// já fechado = cancelar + refazer (decisão de projeto: edita só enquanto aberto).
// Mais de uma venda com a senha digitada: a tela mostra todas e a pessoa escolhe (pedido do dono, 02/01/2027).
export function BuscarCupom() {
  const [aberto, setAberto] = useState(false);
  const [senha, setSenha] = useState('');
  const [achados, setAchados] = useState<CupomDoBalcao[]>([]);
  const [cupom, setCupom] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  function fechar() {
    setAberto(false);
    setSenha('');
    setAchados([]);
    setCupom(null);
  }

  async function reler(id: string) {
    try {
      setCupom(await api.vendasCupom(id));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não consegui reler o cupom.');
    }
  }

  async function buscar() {
    if (!senha.trim()) return;
    setBusy(true);
    setAchados([]);
    setCupom(null);
    try {
      const lista = await api.buscarCuponsSenha(senha.trim());
      const abrir = qualAbrir(lista);
      if (abrir) setCupom(await api.vendasCupom(abrir));
      setAchados(lista);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Cupom não encontrado');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setAberto(true)}>
        🔎 Buscar / cancelar cupom
      </Button>

      {aberto && (
        <div className="fixed inset-0 z-40 grid place-items-center overflow-y-auto bg-black/50 p-4" onClick={fechar}>
          <Card className="w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-display font-semibold">Buscar cupom</h3>
              <button type="button" onClick={fechar} className="text-muted-foreground">✕</button>
            </div>

            <div className="flex gap-2">
              <Input
                aria-label="Senha do cupom"
                value={senha}
                onChange={(e) => setSenha(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') buscar(); }}
                placeholder="Senha do cupom"
                autoFocus
              />
              <Button type="button" onClick={buscar} disabled={busy}>{busy ? '…' : 'Buscar'}</Button>
            </div>

            {!cupom && achados.length > 1 && (
              <div className="mt-4 space-y-2">
                <p className="text-sm font-medium">{achados.length} vendas com essa senha. Qual é?</p>
                {achados.map((c) => (
                  <LinhaDoCupom key={c.id} cupom={c} aoAbrir={(id) => void reler(id)} />
                ))}
              </div>
            )}

            {cupom && (
              <div className="mt-4">
                {achados.length > 1 && (
                  <Button type="button" variant="outline" size="sm" className="mb-3" onClick={() => setCupom(null)}>
                    ‹ Ver as {achados.length} vendas com essa senha
                  </Button>
                )}
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 break-words text-sm font-semibold">{nomeDaVenda(cupom)}</span>
                  <span className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${cupom.status === 'cancelada' ? 'bg-destructive/10 text-destructive' : 'bg-ok/10 text-ok'}`}>
                    {cupom.status}
                  </span>
                </div>
                <div className="mt-2 max-h-48 space-y-1 overflow-y-auto border-y border-border py-2 text-sm">
                  {(cupom.itens ?? []).map((it: any) => (
                    <div key={it.id} className="flex justify-between gap-2">
                      <span className="min-w-0 truncate">{Number(it.quantidade)}× {it.descricao}</span>
                      <span className="font-mono text-xs">{brl(Number(it.precoUnitario) * Number(it.quantidade))}</span>
                    </div>
                  ))}
                </div>
                <div className="mt-2 flex justify-between font-bold">
                  <span>Total</span>
                  <span className="font-mono">{brl(Number(cupom.total))}</span>
                </div>

                {cupom.status !== 'cancelada' && cupom.pedidoDelivery ? (
                  <div className="mt-4">
                    <AvisoPedidoDelivery pedido={cupom.pedidoDelivery} />
                  </div>
                ) : cupom.status !== 'cancelada' ? (
                  <div className="mt-4 space-y-2">
                    <CancelarVenda key={cupom.id} venda={cupom} aoCancelar={fechar} aoMudar={() => void reler(cupom.id)} />
                    <p className="text-center text-[11px] text-muted-foreground">Para alterar, cancele e refaça o cupom.</p>
                  </div>
                ) : (
                  <p className="mt-3 text-center text-xs text-muted-foreground">
                    Cupom já cancelado{cupom.motivoCancelamento ? ` · ${cupom.motivoCancelamento}` : ''}.
                  </p>
                )}
              </div>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
