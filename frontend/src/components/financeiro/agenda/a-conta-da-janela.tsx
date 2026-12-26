'use client';

import { useCallback } from 'react';
import Link from 'next/link';
import { apiAgenda } from '@/lib/api-agenda-obrigacoes';
import type { ContaDaJanela, Onde } from '@/lib/agenda-obrigacoes';
import { emReais } from '@/lib/contas-a-pagar';
import { cn } from '@/lib/utils';
import { buttonVariants } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Falhou, useLeitura } from '../contas/leitura';
import { Faixa, Secao } from '../contas/pecas';

// OS NÚMEROS DA JANELA DO IBS E DA CBS (AO-4): a conta "por dentro × por fora" que já existe em Notas fiscais, com o que ela não sabe. A
// agenda não faz uma segunda conta: com a conferência fiscal desligada, ficam só as perguntas para o contador.

const NAO_LI = 'Não consegui ler a conta agora. As perguntas para o contador continuam abaixo.';
const Abrir = ({ onde, children }: { onde: Onde; children: React.ReactNode }) => (
  <Link href={onde.rota} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'h-auto min-h-9 whitespace-normal')}>
    {children}
  </Link>
);

function Pronta({ c }: { c: Extract<ContaDaJanela, { situacao: 'pronta' }> }) {
  return (
    <div className="space-y-3 text-sm">
      <p className={`break-words text-xs ${texto2}`}>
        {c.quem} · {c.periodo}
      </p>
      <dl className="space-y-1.5">
        {[{ nome: 'Por dentro do DAS, como hoje', centavos: c.dentroCentavos }, ...c.fora.map((x) => ({ nome: `Por fora, ${x.nome.charAt(0).toLowerCase()}${x.nome.slice(1)}`, centavos: x.centavos }))].map((x) => (
          <div key={x.nome} className="flex flex-wrap items-baseline justify-between gap-x-3 border-t border-border pt-1.5">
            <dt className="min-w-0 break-words font-semibold">{x.nome}</dt>
            <dd className="font-mono">{emReais(x.centavos)}</dd>
          </div>
        ))}
      </dl>
      <Faixa tom="info" titulo={c.titulo}>
        {c.texto}
      </Faixa>
      {c.naoSabe.length > 0 && (
        <div>
          <p className="font-semibold">O que a conta não sabe</p>
          <ul className="list-disc space-y-1 pl-5">
            {c.naoSabe.map((t) => (
              <li key={t} className="break-words">
                {t}
              </li>
            ))}
          </ul>
        </div>
      )}
      <Abrir onde={c.onde}>Ver a conta inteira</Abrir>
    </div>
  );
}

export function AContaDaJanela({ id }: { id: string }) {
  const buscar = useCallback(() => apiAgenda.conta(id), [id]);
  const { l, carregar } = useLeitura(buscar, 0, NAO_LI);
  if (l.tipo === 'ok' && !l.v.conta) return null;
  return (
    <Secao titulo="Por dentro × por fora, com os números da loja">
      {l.tipo === 'lendo' && <SkeletonList rows={2} />}
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
      {l.tipo === 'ok' && l.v.conta?.situacao === 'pronta' && <Pronta c={l.v.conta} />}
      {l.tipo === 'ok' && l.v.conta && l.v.conta.situacao !== 'pronta' && (
        <div className="space-y-2">
          <Faixa tom="neutro" titulo={l.v.conta.titulo}>
            {l.v.conta.texto}
          </Faixa>
          {l.v.conta.onde && <Abrir onde={l.v.conta.onde}>Abrir {l.v.conta.onde.texto}</Abrir>}
        </div>
      )}
    </Secao>
  );
}
