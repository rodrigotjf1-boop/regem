'use client';

import { useId, useState } from 'react';
import { api } from '@/lib/api';
import { Dialogo } from '@/components/ui/sobreposto';
import { Button } from '@/components/ui/button';
import { SkeletonList } from '@/components/ui/skeleton';
import { ErroDeLeitura } from '@/components/relatorios/pecas';
import { numeroDoPedido, type ComandaDoAcerto } from '@/lib/acerto-entregador';

// "NÃO ESTÁ COM CARLOS" / "É DE OUTRO" (AE-9 — `mockups/regem-acerto-entregador.html`, vista "Acerto do entregador"): o pedido a
// receber que já saiu passa para quem o levou. A troca confere quem a tela mostrava (`de`; mudou no meio = 409 com o motivo) e a
// auditoria registra quem mudou. Nada vem marcado. O "Trocar entregador" do Painel usa o mesmo diálogo, com o texto dele.

export function AcertoPassarDialogo({
  comanda,
  de,
  deNome,
  opcoes,
  titulo,
  explicacao,
  falha = null,
  aoFechar,
  aoPassar,
}: {
  comanda: Pick<ComandaDoAcerto, 'pedidoId' | 'numero' | 'displayId'>;
  /** Quem a tela mostrava com o pedido (`null` = saiu sem entregador). */
  de: string | null;
  deNome: string | null;
  /** Os entregadores para escolher (sem quem está com ele agora); `null` = ainda lendo. */
  opcoes: { id: string; nome: string | null }[] | null;
  /** O título e o texto de quem abre fora do acerto (o Painel). */
  titulo?: string;
  explicacao?: string;
  /** A lista de entregadores não veio: diz o motivo e deixa tentar de novo. */
  falha?: { motivo: string; tentar: () => void; ocupado: boolean } | null;
  aoFechar: () => void;
  aoPassar: (nome: string | null) => void;
}) {
  const grupo = useId();
  const legenda = useId();
  const [escolhido, setEscolhido] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const n = numeroDoPedido(comanda);
  const nome = escolhido ? opcoes?.find((o) => o.id === escolhido)?.nome ?? null : null;

  async function passar() {
    if (!escolhido || enviando) return;
    setEnviando(true);
    setErro(null);
    try {
      const r = await api.trocarEntregadorDelivery(comanda.pedidoId, { entregadorId: escolhido, de });
      aoPassar(r?.entregadorNome ?? nome);
    } catch (e) {
      setErro(e instanceof Error && e.message ? e.message : 'Não deu para passar o pedido. Tente de novo.');
      setEnviando(false);
    }
  }

  return (
    <Dialogo
      titulo={titulo ?? `Passar ${n} para quem?`}
      aoFechar={aoFechar}
      fecharNoFundo={!enviando}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={enviando}>
            Cancelar
          </Button>
          <Button type="button" onClick={passar} disabled={!escolhido || enviando}>
            {enviando ? 'Passando…' : escolhido ? `Passar para ${nome ?? 'o escolhido'}` : 'Escolha quem levou'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p className="break-words">
          {explicacao ? `${explicacao} A auditoria registra.` : de
            ? `Escolha quem levou o ${n}. Ele sai do acerto de ${deNome ?? 'quem estava'} e entra no de quem você escolher; a auditoria registra a troca.`
            : `O ${n} saiu sem ninguém marcado. Escolha quem levou: ele entra no acerto dessa pessoa, e a auditoria registra.`}
        </p>
        <fieldset aria-labelledby={legenda} className="space-y-1.5">
          <legend id={legenda} className="sr-only">
            Quem levou
          </legend>
          {falha ? (
            <ErroDeLeitura oQue="os entregadores" motivo={falha.motivo} aoTentar={falha.tentar} ocupado={falha.ocupado} />
          ) : !opcoes ? (
            <SkeletonList rows={2} />
          ) : opcoes.length === 0 ? (
            <p className="text-muted-foreground">Nenhum outro entregador cadastrado.</p>
          ) : (
            <ul className="space-y-1.5">
              {opcoes.map((o) => (
                <li key={`passar-${o.id}`}>
                  <label
                    className={`flex cursor-pointer items-center gap-3 rounded-lg border p-2.5 focus-within:ring-2 focus-within:ring-ring ${
                      escolhido === o.id ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted'
                    }`}
                  >
                    <input
                      type="radio"
                      name={grupo}
                      value={o.id}
                      checked={escolhido === o.id}
                      onChange={() => setEscolhido(o.id)}
                      disabled={enviando}
                      className="h-4 w-4 flex-none accent-primary"
                    />
                    <b className="min-w-0 flex-1 break-words">🛵 {o.nome ?? 'Entregador'}</b>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </fieldset>
        {erro && (
          <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-foreground">
            {erro}
          </p>
        )}
      </div>
    </Dialogo>
  );
}
