'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import { api, getToken } from '@/lib/api';
import { toast } from '@/lib/toast';
import { connectAsGestor, type Socket } from '@/lib/rt';
import { Shell } from '@/components/app-shell/shell';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { SeletorProduto, type SelecaoProduto } from '@/components/pdv/seletor-produto';
import { avisosParaMandar, type AvisoQueSeguiu } from '@/lib/aviso-da-conta';
import { useAvisoDaConta } from '@/components/pdv/aviso-da-conta';
import { ReceberPixTransferido } from '@/components/pdv/receber-pix-transferido';
import { formaDeInicio } from '@/lib/balcao';
import { chaveDoDono } from '@/lib/forma-recebida';
import { ehPixTransferido, type ConferenciaEnviada } from '@/lib/pix-transferido';

/* eslint-disable @typescript-eslint/no-explicit-any */
const brl = (n: number) =>
  Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export default function MesasPage() {
  const router = useRouter();
  const [mesas, setMesas] = useState<any[] | null>(null);
  const [sel, setSel] = useState<any>(null); // mesa aberta (detalhe)
  const [comandaAtiva, setComandaAtiva] = useState<string>('');
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [formas, setFormas] = useState<any[]>([]); // formas de pagamento (cadastro)
  const [forma, setForma] = useState('');
  // O que espera a conferência do Pix transferido: uma comanda (`id`) ou a mesa inteira (`null`).
  const [conferindo, setConferindo] = useState<{ comanda: string | null; valor: number } | null>(null);

  // abrir mesa
  const [novoNum, setNovoNum] = useState('');
  const [novoModo, setNovoModo] = useState('mesa');
  const [remocao, setRemocao] = useState<{ itemId: string; nome?: string } | null>(null); // modal de justificativa
  const [justif, setJustif] = useState('');
  // abrir comanda por cliente
  const [novoIdent, setNovoIdent] = useState('');
  const aviso = useAvisoDaConta();

  const socketRef = useRef<Socket | null>(null);
  const selRef = useRef<any>(null);
  selRef.current = sel;

  const reload = useCallback(async () => {
    try {
      const ms = await api.mesas();
      setMesas(ms as any[]);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro ao carregar');
    }
  }, []);

  const abrirDetalhe = useCallback(async (id: string) => {
    try {
      const m: any = await api.mesa(id);
      setSel(m);
      const abertas = m.comandas ?? [];
      setComandaAtiva(abertas[0]?.id ?? '');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao abrir mesa');
    }
  }, []);

  useEffect(() => {
    if (!getToken()) {
      router.replace('/entrar');
      return;
    }
    reload();
    api.formasPagamento().then((fp: any) => {
      const ativas = (fp as any[]).filter((f) => f.ativo);
      setFormas(ativas);
      setForma((f) => f || formaDeInicio<any>(ativas)?.nome || '');
    }).catch(() => {});
    const socket = connectAsGestor();
    socketRef.current = socket;
    socket.on('mesa:atualizada', (p: any) => {
      reload();
      if (selRef.current && p.mesaId === selRef.current.id) abrirDetalhe(selRef.current.id);
    });
    return () => {
      socket.close();
      socketRef.current = null;
    };
  }, [reload, router, abrirDetalhe]);

  async function abrirMesa() {
    if (!novoNum.trim()) return;
    try {
      const m: any = await api.abrirMesa({ numero: novoNum.trim(), modo: novoModo });
      setNovoNum('');
      await reload();
      await abrirDetalhe(m.id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao abrir mesa');
    }
  }

  function addItem(s: SelecaoProduto) {
    if (!comandaAtiva) {
      toast.error('Abra/escolha uma comanda primeiro.');
      return;
    }
    aviso.doProduto(s.produtoId, (dito) => void lancar(s, dito));
  }
  async function lancar(s: SelecaoProduto, dito?: AvisoQueSeguiu) {
    setEnviando(true);
    try {
      await api.addComandaItem(comandaAtiva, {
        produtoId: s.produtoId,
        variacaoId: s.variacaoId,
        complementos: s.complementos,
        observacao: s.observacao,
        quantidade: 1,
        avisosDaConta: avisosParaMandar([dito]),
      });
      toast.success(`Adicionado: ${s.label}`);
      await abrirDetalhe(sel.id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao adicionar');
    } finally {
      setEnviando(false);
    }
  }

  async function novaComanda() {
    try {
      const c: any = await api.abrirComandaNaMesa(sel.id, { identificador: novoIdent.trim() || undefined });
      setNovoIdent('');
      await abrirDetalhe(sel.id);
      setComandaAtiva(c.id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao abrir comanda');
    }
  }

  // Remoção de item exige justificativa (relatório) e autorização no servidor
  // (atendente só remove se o presidente liberou o cancelamento livre).
  function pedirRemocao(itemId: string, nome?: string) {
    setJustif('');
    setRemocao({ itemId, nome });
  }
  async function confirmarRemocao() {
    if (!justif.trim()) {
      toast.error('Informe a justificativa da remoção.');
      return;
    }
    try {
      await api.removerComandaItem(remocao!.itemId, justif.trim());
      toast.success('Item removido.');
      setRemocao(null);
      await abrirDetalhe(sel.id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao remover');
    }
  }

  async function excluirMesa() {
    if (!confirm(`Excluir a mesa ${sel.numero}? (só se estiver sem itens)`)) return;
    try {
      await api.excluirMesa(sel.id);
      toast.success('Mesa excluída.');
      setSel(null);
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao excluir mesa');
    }
  }

  // Cada mesa e cada comanda dizem a sua forma (ERR-2124): nada vem marcado, e a de quem acabou de pagar não passa para a próxima.
  const faltaForma = formas.length > 0 && !forma;
  const formaDeNovo = () => setForma(formaDeInicio(formas)?.nome ?? '');

  async function fecharComanda(id: string, valor: number, conferencia?: ConferenciaEnviada) {
    if (faltaForma) return void toast.error('Escolha a forma de pagamento antes de fechar.');
    if (!conferencia && ehPixTransferido(forma)) return setConferindo({ comanda: id, valor });
    if (!conferencia && !confirm('Fechar esta comanda para pagamento?')) return;
    try {
      await api.fecharComanda(id, { forma, conferencia });
      setConferindo(null);
      formaDeNovo();
      toast.success('Comanda fechada.');
      await abrirDetalhe(sel.id);
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao fechar');
    }
  }

  async function fecharMesa(valor: number, conferencia?: ConferenciaEnviada) {
    if (faltaForma) return void toast.error('Escolha a forma de pagamento antes de fechar.');
    if (!conferencia && ehPixTransferido(forma)) return setConferindo({ comanda: null, valor });
    if (!conferencia && !confirm('Fechar a mesa inteira? Fecha todas as comandas para pagamento.')) return;
    try {
      const r: any = await api.fecharMesa(sel.id, { forma, conferencia });
      setConferindo(null);
      formaDeNovo();
      toast.success(`Mesa fechada · ${brl(r.total)}`);
      setSel(null);
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao fechar mesa');
    }
  }

  // ---- Detalhe da mesa ----
  if (sel) {
    const totalMesa = (sel.comandas ?? []).reduce((s: number, c: any) => s + Number(c.total || 0), 0);
    return (
      <Shell eyebrow="PDV · mesas" title={`Mesa ${sel.numero}`}>
        <div className="mb-3 flex items-center gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={() => { formaDeNovo(); setSel(null); }}>← mesas</Button>
          <span className="text-sm text-muted-foreground">
            {sel.modo === 'comandas' ? 'Comandas por cliente' : 'Comanda única'}
          </span>
          {totalMesa === 0 && (
            <Button type="button" variant="ghost" size="sm" className="ml-auto text-destructive" onClick={excluirMesa}>
              🗑 Excluir mesa
            </Button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_340px]">
          <SeletorProduto onAdd={addItem} enviando={enviando} />

          <Card className="flex h-fit flex-col gap-3 p-4 lg:sticky lg:top-4">
            {sel.modo === 'comandas' && (
              <div className="flex items-end gap-2">
                <div className="flex-1 space-y-1">
                  <Label htmlFor="mesas-novo-ident" className="text-xs">Nova comanda (cliente/pulseira)</Label>
                  <Input id="mesas-novo-ident" value={novoIdent} onChange={(e) => setNovoIdent(e.target.value)} placeholder="Ex.: João / 07" />
                </div>
                <Button type="button" size="sm" onClick={novaComanda}>Abrir</Button>
              </div>
            )}

            {(sel.comandas ?? []).length === 0 && (
              <p className="py-4 text-center text-sm text-muted-foreground">
                {sel.modo === 'comandas' ? 'Abra uma comanda para começar.' : 'Sem itens ainda.'}
              </p>
            )}

            {(sel.comandas ?? []).map((c: any) => (
              <div
                key={c.id}
                className={`rounded-lg border p-3 ${comandaAtiva === c.id ? 'border-primary' : 'border-border'}`}
              >
                <button
                  type="button"
                  onClick={() => setComandaAtiva(c.id)}
                  className="mb-1 flex w-full items-center justify-between text-left"
                >
                  <span className="text-sm font-semibold">
                    {c.identificador ? c.identificador : sel.modo === 'comandas' ? 'Comanda' : 'Itens'}
                    {comandaAtiva === c.id && <span className="ml-2 text-xs text-primary">(ativa)</span>}
                  </span>
                  <span className="font-mono text-sm font-bold">{brl(Number(c.total))}</span>
                </button>
                <div className="space-y-0.5">
                  {(c.itens ?? []).map((it: any) => (
                    <div key={it.id} className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span className="flex-1">{Number(it.quantidade)}× {it.descricao}</span>
                      <span className="font-mono">{brl(Number(it.precoUnitario) * Number(it.quantidade))}</span>
                      <button
                        type="button"
                        onClick={() => pedirRemocao(it.id, it.descricao)}
                        className="text-destructive hover:opacity-70"
                        aria-label="Remover item"
                        title="Remover item (exige justificativa)"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
                {(c.itens ?? []).length > 0 && (
                  <Button type="button" size="sm" variant="ghost" className="mt-1 h-7 text-xs" onClick={() => void fecharComanda(c.id, Number(c.total || 0))}>
                    Fechar esta comanda
                  </Button>
                )}
              </div>
            ))}

            <div className="space-y-1 border-t border-border pt-2">
              <span className="text-xs text-muted-foreground">Pagamento</span>
              <div className="flex flex-wrap gap-1.5">
                {formas.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={forma === f.nome}
                    onClick={() => setForma(f.nome)}
                    className={`rounded-md border px-2.5 py-1 text-xs font-medium ${forma === f.nome ? 'border-primary bg-primary/15 text-primary' : 'border-border'}`}
                  >
                    {f.nome}
                  </button>
                ))}
                {formas.length === 0 && <span className="text-xs text-muted-foreground">Cadastre formas em Financeiro.</span>}
              </div>
            </div>

            <div className="flex items-baseline justify-between">
              <span className="font-semibold">Total da mesa</span>
              <span className="font-mono text-xl font-bold">{brl(totalMesa)}</span>
            </div>
            <Button type="button" size="lg" onClick={() => void fecharMesa(totalMesa)} disabled={totalMesa <= 0 || faltaForma}>
              {totalMesa > 0 && faltaForma ? 'Escolha a forma de pagamento' : 'Fechar mesa'}
            </Button>
          </Card>
        </div>

        {conferindo && (
          <ReceberPixTransferido
            valor={conferindo.valor}
            chave={chaveDoDono(formas)}
            aoFechar={() => setConferindo(null)}
            aoConfirmar={(c) => void (conferindo.comanda ? fecharComanda(conferindo.comanda, conferindo.valor, c) : fecharMesa(conferindo.valor, c))}
          />
        )}

        {/* Modal: justificativa da remoção (obrigatória, vai para o relatório) */}
        {remocao && (
          <div className="fixed inset-0 z-40 grid place-items-center bg-black/50 p-4" onClick={() => setRemocao(null)}>
            <Card className="w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
              <h3 className="font-display font-semibold">Remover item</h3>
              {remocao.nome && <p className="mt-0.5 text-sm text-muted-foreground">{remocao.nome}</p>}
              <p className="mt-2 text-xs text-muted-foreground">
                A cozinha é avisada e a remoção fica registrada no relatório de retiradas. Informe o motivo:
              </p>
              <Input
                className="mt-3"
                autoFocus
                value={justif}
                onChange={(e) => setJustif(e.target.value)}
                placeholder="Ex.: cliente desistiu / erro do garçom"
              />
              <div className="mt-4 flex gap-2">
                <Button type="button" variant="ghost" className="flex-1" onClick={() => setRemocao(null)}>Cancelar</Button>
                <Button type="button" className="flex-1" onClick={confirmarRemocao} disabled={!justif.trim()}>Remover</Button>
              </div>
            </Card>
          </div>
        )}
        {aviso.dialogo}
      </Shell>
    );
  }

  // ---- Lista de mesas ----
  return (
    <Shell eyebrow="PDV · mesas" title="Mesas e comandas">
      <div className="space-y-4">
        {erro && <p className="text-destructive">{erro}</p>}

        <QrMesaCard />

        <Card className="p-4">
          <h2 className="mb-2 font-display text-sm font-bold">Abrir mesa</h2>
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex-1 space-y-1">
              <Label htmlFor="mesas-novo-num" className="text-xs">Número / nome</Label>
              <Input id="mesas-novo-num" value={novoNum} onChange={(e) => setNovoNum(e.target.value)} placeholder="Ex.: 12" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="mesas-novo-modo" className="text-xs">Modo</Label>
              <select id="mesas-novo-modo"
                className="flex h-11 w-44 rounded-md border border-input bg-card px-3 text-sm"
                value={novoModo}
                onChange={(e) => setNovoModo(e.target.value)}
              >
                <option value="mesa">Comanda única</option>
                <option value="comandas">Comandas por cliente</option>
              </select>
            </div>
            <Button type="button" onClick={abrirMesa}>Abrir</Button>
          </div>
        </Card>

        <Card className="p-4">
          <p className="mb-3 text-sm font-medium text-muted-foreground">
            Mesas abertas {mesas ? `(${mesas.length})` : ''}
          </p>
          {!mesas && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="rounded-xl border border-border bg-card p-3">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="mt-2 h-3 w-1/2" />
                  <Skeleton className="mt-2 h-4 w-1/3" />
                </div>
              ))}
            </div>
          )}
          {mesas?.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma mesa aberta.</p>}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {mesas?.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => abrirDetalhe(m.id)}
                className="flex flex-col items-start gap-1 rounded-xl border border-border bg-card p-3 text-left hover:border-primary/50"
              >
                <span className="font-semibold">Mesa {m.numero}</span>
                <span className="text-xs text-muted-foreground">
                  {Number(m.comandas)} comanda{Number(m.comandas) === 1 ? '' : 's'}
                </span>
                <span className="font-mono text-sm text-primary">{brl(Number(m.total))}</span>
              </button>
            ))}
          </div>
        </Card>
      </div>
    </Shell>
  );
}

// QR por mesa: o pedido do QR vai direto para a comanda da mesa (sem checkout).
// Usa o token do cardápio digital (configurado em Delivery → Configurações).
function QrMesaCard() {
  const [token, setToken] = useState<string | null>(null);
  const [base, setBase] = useState('');
  const [num, setNum] = useState('');
  const [qr, setQr] = useState('');
  useEffect(() => {
    api.cardapioConfig().then((c: any) => { setToken(c?.token ?? null); setBase(c?.cardapioBaseUrl ?? ''); }).catch(() => {});
  }, []);
  // QR de mesa também é ONLINE (nuvem): o cliente scaneia com o próprio celular.
  const origin = base || (typeof window !== 'undefined' ? window.location.origin : '');
  const link = token && num.trim() ? `${origin}/c/${token}?mesa=${num.trim()}` : '';
  useEffect(() => {
    if (!link) { setQr(''); return; }
    QRCode.toDataURL(link, { width: 220, margin: 1 }).then(setQr).catch(() => setQr(''));
  }, [link]);

  return (
    <Card className="space-y-3 p-4">
      <div>
        <h2 className="font-display text-sm font-bold">🍽 QR por mesa</h2>
        <p className="text-xs text-muted-foreground">
          Cole em cada mesa. O pedido vai <strong>direto para a comanda da mesa</strong> (sem checkout). Gere um QR por número.
        </p>
      </div>
      {!token ? (
        <p className="text-xs text-muted-foreground">
          Ative o cardápio digital em <strong>Delivery → Configurações → Cardápio digital · QR</strong> para gerar os QRs.
        </p>
      ) : (
        <>
          <div className="flex items-end gap-2">
            <div className="space-y-1">
              <Label htmlFor="mesas-num" className="text-xs">Número da mesa</Label>
              <Input id="mesas-num" value={num} onChange={(e) => setNum(e.target.value)} placeholder="Ex.: 12" className="w-32" />
            </div>
          </div>
          {link ? (
            <div className="flex flex-wrap items-center gap-4">
              {qr && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={qr} alt={`QR mesa ${num}`} width={160} height={160} className="rounded-lg border border-border" />
              )}
              <div className="min-w-0 flex-1 space-y-2">
                <code className="block break-all rounded-md bg-secondary px-3 py-2 text-xs">{link}</code>
                <Button type="button" variant="outline" size="sm" onClick={async () => { await navigator.clipboard.writeText(link); toast.success(`Link da mesa ${num} copiado.`); }}>
                  Copiar link da mesa {num}
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">Digite o número da mesa acima para gerar o QR dela.</p>
          )}
        </>
      )}
    </Card>
  );
}
