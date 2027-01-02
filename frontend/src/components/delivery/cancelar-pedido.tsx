'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { toast } from '@/lib/toast';
import { avisarEstornoGogem } from '@/lib/estorno-gogem';
import { avisarComprovante } from '@/lib/comprovante';
import { useSenhaSemSalvar } from '@/lib/use-senha-sem-salvar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AvisoDoPix, useAvisoDoPix } from './aviso-do-pix';
import { ItensDaPerda, type MarcaDaPerda } from './itens-da-perda';
import { MotivoDoCancelamento, useMotivoDoCancelamento } from './motivo-do-cancelamento';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CANCELAMENTO DO PEDIDO EM ANDAMENTO, o mesmo no detalhe do Painel e em Delivery › Cupons: o aviso do Pix que volta, o motivo, a
// senha de quem libera e o destino dos insumos. Quem confere tudo é o servidor (`DeliveryService.cancelar`).

export function CancelarPedido({
  pedido: p,
  motivoInicial = '',
  aoVoltar,
  aoCancelar,
}: {
  pedido: any;
  motivoInicial?: string;
  aoVoltar: () => void;
  aoCancelar: () => void;
}) {
  const motivo = useMotivoDoCancelamento(p, true, motivoInicial); // "Por quê?", com a conta de quem não busca (mig 629)
  const pix = useAvisoDoPix({ valor: p.voltaNoPix, volta: p.pagoNoPix, pedidoId: p.id });
  const [senha, setSenha] = useState('');
  const campoSenha = useSenhaSemSalvar(); // o navegador não oferece guardar a senha do gestor (PC da loja)
  // mig 128 — destino do insumo já baixado ao cancelar: reutilizado x perda.
  const [reaproveitado, setReaproveitado] = useState(true);
  // Perda parcial (28/10/2026): os itens marcados como perdidos (null = a lista ainda não carregou).
  const [perda, setPerda] = useState<MarcaDaPerda[] | null>(null);
  const [busy, setBusy] = useState(false);

  async function confirmar() {
    if (!senha.trim()) return toast.error('Informe a senha do gestor.');
    setBusy(true);
    try {
      const r: any = await api.cancelarDelivery(p.id, motivo.escolha.motivo || undefined, senha, reaproveitado, reaproveitado ? null : perda, motivo.escolha.naoRetirou);
      toast.success(r?.estoqueAviso ? `Pedido cancelado. ${r.estoqueAviso}` : 'Pedido cancelado.');
      avisarEstornoGogem(r);
      avisarComprovante(r);
      aoCancelar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao cancelar');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3">
      <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">
        Confirmar cancelamento? Esta ação não pode ser desfeita: a venda é estornada, a cozinha é avisada e o pedido não pode ser reaberto.
      </p>
      <div className="mt-3 space-y-3">
        <AvisoDoPix id="pedido-cancelar-pix" m={pix} />
        <MotivoDoCancelamento id="pedido-cancelar-motivo" m={motivo} exemplo="Ex.: cliente desistiu" />
        <div className="space-y-1">
          <Label htmlFor="pedido-cancelar-senha" className="text-xs">Senha de quem libera (presidente, gerente ou supervisão)</Label>
          <Input {...campoSenha} id="pedido-cancelar-senha" aria-label="Senha de quem libera (presidente, gerente ou supervisão)" value={senha} onChange={(e) => setSenha(e.target.value)} placeholder="senha de quem libera" />
        </div>
      </div>
      {/* Só o pedido já aceito tem cozinha: perda baixa o insumo do estoque (se a produção
          começou); reutilizado deixa no estoque. O servidor responde o que aconteceu. */}
      {['confirmado', 'pronto', 'despachado', 'entregue'].includes(p.status) && (
        <div className="mt-3 space-y-1.5">
          <p className="text-xs font-medium">O que aconteceu com os insumos deste pedido?</p>
          <div className="flex gap-1.5">
            <button
              type="button"
              aria-pressed={reaproveitado}
              onClick={() => setReaproveitado(true)}
              className={`flex-1 rounded-md border px-2 py-1.5 text-xs font-medium ${reaproveitado ? 'border-primary bg-primary/15 text-primary' : 'border-border text-muted-foreground'}`}
            >
              ♻️ Reutilizados (ficam no estoque)
            </button>
            <button
              type="button"
              aria-pressed={!reaproveitado}
              onClick={() => setReaproveitado(false)}
              className={`flex-1 rounded-md border px-2 py-1.5 text-xs font-medium ${!reaproveitado ? 'border-destructive bg-destructive/10 text-destructive' : 'border-border text-muted-foreground'}`}
            >
              🗑️ Perda (saem do estoque)
            </button>
          </div>
          {/* Perda parcial (dono, 28/10/2026): o que não se perdeu, desmarca-se. */}
          {!reaproveitado && <ItensDaPerda pedidoId={p.id} onChange={setPerda} />}
        </div>
      )}
      <div className="mt-4 flex gap-2">
        <Button type="button" variant="ghost" className="flex-1" onClick={aoVoltar}>Voltar</Button>
        <Button
          type="button"
          className="flex-1 bg-destructive text-destructive-foreground hover:bg-destructive/90"
          onClick={confirmar}
          disabled={busy || !pix.liberado}
        >
          {busy ? '…' : 'Confirmar cancelamento'}
        </Button>
      </div>
    </div>
  );
}
