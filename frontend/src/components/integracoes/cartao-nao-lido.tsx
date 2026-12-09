'use client';

import { Button } from '@/components/ui/button';

/**
 * O cartão da grade das integrações quando a primeira leitura da situação falhou de passagem (INT-R1-92): não é "o recurso
 * não está liberado" — diz que não leu e oferece "Tentar de novo". Usado pelo DMS Graph e pelo Orzuni.
 */
export function CartaoNaoLido({ nome, logo, aoTentarDeNovo }: { nome: string; logo: React.ReactNode; aoTentarDeNovo: () => void }) {
  return (
    <div
      role="status"
      aria-label={`${nome}: não deu para ler a situação`}
      className="flex w-[200px] max-w-full flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border bg-card px-4 py-5 text-center"
    >
      <span className="inline-flex items-center gap-1 rounded-full bg-warn/15 px-2 py-0.5 text-[11px] font-semibold text-foreground">
        <span className="h-2 w-2 flex-none rounded-full bg-warn" />
        não lido
      </span>
      {logo}
      <span className="text-center text-base font-semibold leading-tight">{nome}</span>
      <small className="text-xs text-muted-foreground">Não deu para ler a situação agora.</small>
      <Button type="button" size="sm" variant="outline" onClick={aoTentarDeNovo}>
        Tentar de novo
      </Button>
    </div>
  );
}
