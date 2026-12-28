'use client';

import { useId } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { faltaNaConferencia, PAGADOR_MAX_LETRAS, type ConferenciaDoPix } from '@/lib/pix-transferido';

const RESPOSTAS: [boolean, string][] = [[true, 'Sim, confirmou'], [false, 'Ainda não respondeu']];

/**
 * O que se confere antes de receber em Pix transferido (PX-2 e PX-3): o comprovante no celular do cliente é obrigatório; o dono
 * pode confirmar na hora ou depois — a venda fecha e fica "Esperando você" para ele. Igual no balcão, nas mesas e comandas, na
 * retirada e no delivery. `comNome`: só onde a venda ainda não tem cliente.
 */
export function ConferenciaPixTransferido({ valor, aoMudar, chave, comNome = false }: {
  valor: ConferenciaDoPix;
  aoMudar: (c: ConferenciaDoPix) => void;
  /** A chave do dono, do cadastro da forma: quem atende dita ou mostra ao cliente. */
  chave?: string | null;
  comNome?: boolean;
}) {
  const id = useId();
  const falta = faltaNaConferencia(valor);
  return (
    <div className="space-y-3" data-conferencia-pix>
      {chave && (
        <p className="rounded-md bg-secondary px-3 py-2 text-sm">
          Chave para o cliente: <b className="break-all font-mono">{chave}</b>
        </p>
      )}
      <div>
        <p className="mb-1 text-sm font-medium">Confira antes de entregar</p>
        <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
          <input
            type="checkbox"
            className="h-5 w-5 flex-none accent-primary"
            checked={valor.viuComprovante}
            onChange={(e) => aoMudar({ ...valor, viuComprovante: e.target.checked })}
          />
          Vi o comprovante no celular do cliente
        </label>
      </div>
      <fieldset>
        <legend className="mb-1 text-sm font-medium">O dono confirmou que caiu na conta?</legend>
        <div className="flex flex-wrap gap-2">
          {RESPOSTAS.map(([resposta, rotulo]) => (
            <label
              key={rotulo}
              className={cn(
                'flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm',
                valor.donoConfirmou === resposta ? 'border-primary bg-primary/10 font-semibold' : 'border-border',
              )}
            >
              <input
                type="radio"
                name={`${id}-dono`}
                className="h-4 w-4 flex-none accent-primary"
                checked={valor.donoConfirmou === resposta}
                onChange={() => aoMudar({ ...valor, donoConfirmou: resposta })}
              />
              {rotulo}
            </label>
          ))}
        </div>
      </fieldset>
      {comNome && (
        <div>
          <label htmlFor={`${id}-nome`} className="mb-1 block text-sm font-medium">Nome de quem pagou (opcional)</label>
          <Input id={`${id}-nome`} value={valor.pagador} maxLength={PAGADOR_MAX_LETRAS} autoComplete="off" onChange={(e) => aoMudar({ ...valor, pagador: e.target.value })} />
        </div>
      )}
      <p className={cn('text-sm', !valor.viuComprovante && 'font-semibold text-destructive')} role="status">
        {falta || (valor.donoConfirmou ? '' : 'A venda fecha e fica em "Esperando você" para o dono.')}
      </p>
    </div>
  );
}
