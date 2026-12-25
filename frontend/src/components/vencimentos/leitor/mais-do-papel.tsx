'use client';

import { useId } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import type { OpcoesDeVencimentos } from '@/lib/api-vencimentos';

// LEITOR DE DOCUMENTOS — o que não está escrito no papel: o nome que a loja dá, quem cuida, quem abre e uma observação. Tudo opcional.

export type MaisDoPapel = { nome: string; quemCuidaId: string; quemAbre: 'loja' | 'presidente'; observacao: string };
export const SEM_MAIS: MaisDoPapel = { nome: '', quemCuidaId: '', quemAbre: 'loja', observacao: '' };

export function MaisSobreOPapel({ valor, aoMudar, opcoes, unidadeId, tipo }: { valor: MaisDoPapel; aoMudar: (v: MaisDoPapel) => void; opcoes: OpcoesDeVencimentos; unidadeId: string; tipo: string }) {
  const base = useId();
  const t = opcoes.tipos.find((x) => x.tipo === tipo);
  const loja = opcoes.lojas.find((l) => l.id === unidadeId)?.nome;
  const pessoas = opcoes.pessoas.filter((p) => !p.unidadeId || p.unidadeId === unidadeId);
  return (
    <details className="rounded-md border border-border">
      <summary className="flex min-h-11 cursor-pointer items-center px-3 py-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Nome, quem cuida e observação (opcional)</summary>
      <div className="grid grid-cols-1 gap-3 border-t border-border p-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={`${base}-nome`}>Nome do papel</Label>
          <Input id={`${base}-nome`} value={valor.nome} maxLength={120} placeholder={t?.nome} onChange={(e) => aoMudar({ ...valor, nome: e.target.value })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${base}-quem`}>Quem cuida</Label>
          <Select id={`${base}-quem`} value={valor.quemCuidaId} onChange={(e) => aoMudar({ ...valor, quemCuidaId: e.target.value })}>
            <option value="">Ninguém escolhido</option>
            {pessoas.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nome}
              </option>
            ))}
          </Select>
        </div>
        {opcoes.nivel === 'presidente' && !t?.soPresidente && (
          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor={`${base}-abre`}>Quem abre o arquivo</Label>
            <Select id={`${base}-abre`} value={valor.quemAbre} onChange={(e) => aoMudar({ ...valor, quemAbre: e.target.value === 'presidente' ? 'presidente' : 'loja' })}>
              <option value="loja">{loja ? `Presidente, C&O e o gerente da ${loja}` : 'Presidente, C&O e o gerente da loja'}</option>
              <option value="presidente">Só presidente e C&amp;O</option>
            </Select>
          </div>
        )}
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor={`${base}-obs`}>Observação</Label>
          <textarea
            id={`${base}-obs`}
            value={valor.observacao}
            maxLength={1000}
            rows={3}
            onChange={(e) => aoMudar({ ...valor, observacao: e.target.value })}
            className="w-full rounded-md border border-input bg-card px-3 py-2 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
      </div>
    </details>
  );
}
