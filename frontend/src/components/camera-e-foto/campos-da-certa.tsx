'use client';

import { useId } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { LIMITES_DA_CERTA, PONTOS_NA_TELA } from '@/lib/padrao-por-foto';
import { Campo } from './pecas';

const AJUDA = `Até ${LIMITES_DA_CERTA.pontos} pontos. Escreva o que dá para ver na foto.`;
const EXEMPLOS = ['Exemplo: Queijo cobrindo a carne', 'Exemplo: Molho à vista'];

/** Os campos de saída: os escritos, e um vazio a mais enquanto couber. */
export const camposDosPontos = (pontos: readonly string[]): string[] =>
  Array.from({ length: Math.min(LIMITES_DA_CERTA.pontos, Math.max(PONTOS_NA_TELA, pontos.length)) }, (_, i) => pontos[i] ?? '');

/** O que se confere na foto, um ponto por linha. O primeiro é obrigatório; quem recusa o que fala de uma pessoa é o servidor. */
export function CamposDosPontos({ pontos, aoMudar }: { pontos: readonly string[]; aoMudar: (p: string[]) => void }) {
  const id = useId();
  return (
    <div className="space-y-3">
      {pontos.map((p, i) => (
        <Campo key={i} id={`${id}-${i}`} rotulo={i ? `Ponto ${i + 1} (opcional)` : 'Ponto 1'} ajuda={i === pontos.length - 1 ? AJUDA : undefined}>
          <Input
            id={`${id}-${i}`}
            value={p}
            maxLength={LIMITES_DA_CERTA.ponto}
            placeholder={EXEMPLOS[i]}
            autoComplete="off"
            aria-describedby={i === pontos.length - 1 ? `${id}-${i}-ajuda` : undefined}
            onChange={(e) => aoMudar(pontos.map((x, n) => (n === i ? e.target.value : x)))}
          />
        </Campo>
      ))}
      {pontos.length < LIMITES_DA_CERTA.pontos && (
        <Button type="button" size="sm" variant="outline" onClick={() => aoMudar([...pontos, ''])}>
          Mais um ponto
        </Button>
      )}
    </div>
  );
}
