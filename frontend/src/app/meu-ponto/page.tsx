'use client';

import { Shell } from '@/components/app-shell/shell';
import { MinhaGorjeta } from '@/components/ponto/minha-gorjeta';
import { PontoCard } from '@/components/ponto/ponto-card';

// "Meu ponto" — página do colaborador com o registro de ponto (a marcação) e, onde a loja divide a gorjeta pelo Regem, a parte dele em cada mês
// fechado. As tarefas ficam no menu "Tarefas" (separado).
export default function MeuPontoPage() {
  return (
    <Shell eyebrow="Operação diária" title="Meu ponto">
      <div className="max-w-2xl space-y-5">
        <PontoCard />
        <MinhaGorjeta />
      </div>
    </Shell>
  );
}
