'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  cabeNaoBuscou,
  fraseDaContagem,
  PORQUES,
  situacaoDaEspera,
  textoDoMotivo,
  type ClienteDaRetirada,
  type EsperaDaRetirada,
  type PorQue,
} from '@/lib/retirada-espera';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O MOTIVO DO CANCELAMENTO (mig 629; protótipo `mockups/regem-retirada-nao-buscada.html`, "Na loja"). A retirada pronta pergunta
// "Por quê?" com três opções, e só "O cliente não veio buscar" conta para a classificação do cliente — a frase embaixo diz a conta
// antes de confirmar. Em qualquer outro pedido, o campo de sempre. Usado no cartão da Retirada, no detalhe do pedido e no caso do
// Atendimento: o que a tela manda é `motivo` (o texto) e `naoRetirou`.

export type MotivoEscolhido = { motivo: string; naoRetirou: boolean };

/**
 * O estado do motivo, para o diálogo que cancela. Depois do segundo prazo, "O cliente não veio buscar" já vem marcado. `aberto`: a
 * leitura do cliente só é feita com o cancelamento na tela (o detalhe do pedido abre antes dele).
 */
export function useMotivoDoCancelamento(p: any, aberto = true, detalheInicial = '') {
  const cabe = cabeNaoBuscou(p);
  const [detalhe, setDetalhe] = useState(detalheInicial);
  const [escolhido, setEscolhido] = useState<PorQue | null>(null); // o que a pessoa tocou; vazio = o sugerido
  const [lido, setLido] = useState<{ espera: EsperaDaRetirada | null; cliente: ClienteDaRetirada | null } | null>(null);
  const [falhou, setFalhou] = useState(false);
  // A lista da Retirada já traz a espera e o cliente; o painel do Delivery e o caso do Atendimento leem o do pedido.
  const jaVeio = p?.naoBusca !== undefined;
  const id = String(p?.id ?? '');
  useEffect(() => {
    if (!cabe || jaVeio || !id || !aberto) return;
    let vale = true;
    setLido(null);
    setFalhou(false);
    api
      .retiradaDoPedido(id)
      .then((r: any) => vale && setLido({ espera: r?.espera ?? null, cliente: r?.cliente ?? null }))
      .catch(() => vale && setFalhou(true));
    return () => {
      vale = false;
    };
  }, [cabe, jaVeio, id, aberto]);
  const espera: EsperaDaRetirada | null = jaVeio ? (p?.espera ?? null) : (lido?.espera ?? null);
  const cliente: ClienteDaRetirada | null = jaVeio ? (p?.naoBusca ?? null) : (lido?.cliente ?? null);
  // O diálogo abre por um clique (sem desenho no servidor), então ler o relógio aqui não muda o primeiro render (V35).
  const sugerido: PorQue | null = cabe && situacaoDaEspera(espera, Date.now())?.nivel === 'nao_buscou' ? 'nao_buscou' : null;
  const porQue = escolhido ?? sugerido;
  const frase = !cabe || porQue !== 'nao_buscou' ? null : !jaVeio && !lido && !falhou ? 'Lendo o histórico do cliente…' : fraseDaContagem(p, cliente, falhou);
  const escolha: MotivoEscolhido = { motivo: textoDoMotivo(cabe ? porQue : null, detalhe), naoRetirou: cabe && porQue === 'nao_buscou' };
  return { cabe, porQue, setPorQue: setEscolhido, detalhe, setDetalhe, frase, escolha };
}

export function MotivoDoCancelamento({ id, m, exemplo = 'Motivo do cancelamento' }: { id: string; m: ReturnType<typeof useMotivoDoCancelamento>; exemplo?: string }) {
  if (!m.cabe)
    return (
      <div className="space-y-1">
        <Label htmlFor={id}>Motivo</Label>
        <Input id={id} value={m.detalhe} onChange={(e) => m.setDetalhe(e.target.value)} placeholder={exemplo} maxLength={200} />
      </div>
    );
  return (
    <div className="space-y-2">
      <fieldset className="space-y-1.5">
        <legend className="mb-1 text-sm font-semibold">Por quê?</legend>
        {PORQUES.map((o) => (
          <label
            key={o.v}
            className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-border px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/10"
          >
            <input type="radio" name={`${id}-porque`} value={o.v} checked={m.porQue === o.v} onChange={() => m.setPorQue(o.v)} />
            {o.rotulo}
          </label>
        ))}
      </fieldset>
      {m.frase && (
        <p role="status" className="rounded-md bg-warn/10 px-3 py-2 text-sm" data-conta-do-cliente>
          {m.frase}
        </p>
      )}
      <div className="space-y-1">
        <Label htmlFor={id}>{m.porQue === 'outro' ? 'Qual?' : 'Detalhe (opcional)'}</Label>
        <Input id={id} value={m.detalhe} onChange={(e) => m.setDetalhe(e.target.value)} placeholder="Ex.: liguei e ninguém atendeu" maxLength={200} />
      </div>
    </div>
  );
}
