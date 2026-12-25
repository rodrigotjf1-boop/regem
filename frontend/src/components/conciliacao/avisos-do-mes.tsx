'use client';

import { useState } from 'react';
import Link from 'next/link';
import { comMaiuscula, diaBr, enderecoDasFormas, nomeDoMes, type MesDaConciliacao, type Mudaria } from '@/lib/conciliacao';
import { dataHoraNaLoja, hojeNaLoja } from '@/lib/hoje-na-loja';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import { Faixa } from '@/components/financeiro/contas/pecas';

// O QUE A TELA DIZ ANTES DA LISTA (protótipo `mockups/regem-conciliacao.html`): até onde vai cada leitura, por onde começar na primeira
// vez, o que muda sem o extrato, e o mês fechado, que só se lê.

/** "hoje, 08:15" ou "em 21/12, 08:15", no relógio da loja. */
export const quandoFoi = (iso: string, hoje: string): string => {
  const dia = hojeNaLoja(new Date(iso));
  return `${dia === hoje ? 'hoje' : `em ${diaBr(dia, hoje)}`}, ${dataHoraNaLoja(iso, { hour: '2-digit', minute: '2-digit' })}`;
};

const PASSOS = [
  ['Importe o extrato em OFX', 'Uma conta por loja, como em Banco e repasses hoje.'],
  ['Informe a taxa combinada de cada forma', 'Em Financeiro › Formas de pagamento. A do iFood e a da 99 já estão em Taxas e margem.'],
  ['O relatório da maquininha fica para depois', 'O Regem ainda não lê o arquivo dela. Até lá, a conciliação mostra o que caiu, mas não diz a taxa cobrada.'],
];

export function PrimeiraVez({ aoImportar }: { aoImportar: () => void }) {
  return (
    <Card className="space-y-5 p-6 text-sm">
      <div className="text-center">
        <h2 className="font-display text-lg font-bold">Comece pelos três lados</h2>
        <p className={texto2}>A venda o Regem já tem. Faltam o banco e o combinado.</p>
      </div>
      <ol className="mx-auto max-w-xl space-y-3">
        {PASSOS.map(([titulo, apoio], i) => (
          <li key={titulo} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3">
            <span className="grid h-6 w-6 place-items-center rounded-full bg-secondary font-mono text-xs font-bold" aria-hidden="true">
              {i + 1}
            </span>
            <span className="min-w-0 break-words">
              <b className="block">{titulo}</b>
              <span className={texto2}>{apoio}</span>
            </span>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap justify-center gap-2">
        <Button type="button" onClick={aoImportar}>
          Importar o extrato
        </Button>
        <Link href={enderecoDasFormas('taxas')} className={buttonVariants({ variant: 'outline' })}>
          Informar as taxas
        </Link>
      </div>
    </Card>
  );
}

/** Há conta de banco, mas o extrato não chega a este mês: o que se sabe continua na lista, e nada vira "Não caiu". */
export function SemOExtrato({ m, loja, aoImportar }: { m: MesDaConciliacao; loja: string | null; aoImportar: () => void }) {
  return (
    <div className="space-y-3">
      <Faixa tom="aviso" titulo="Sem o extrato, falta um dos três lados">
        O Regem mostra o que devia cair (a venda e o que a 99 informou), mas não sabe o que caiu. Nada vira &quot;Não caiu&quot; sem o extrato.
      </Faixa>
      <Card className="space-y-3 p-6 text-center text-sm">
        <h2 className="break-words font-display text-lg font-bold">
          Importe o extrato de {nomeDoMes(m.mes, m.hoje)}
          {loja ? `, da ${loja}` : ''}
        </h2>
        <p className={`mx-auto max-w-xl ${texto2}`}>Baixe o extrato em OFX no site do seu banco, conta por conta, e importe aqui. O Regem não entra no banco com a sua senha.</p>
        <Button type="button" onClick={aoImportar}>
          Importar o extrato
        </Button>
        <details>
          <summary className="min-h-6 cursor-pointer font-semibold">Como baixar o OFX</summary>
          <p className={`mt-1 ${texto2}`}>No site do banco: Extrato › escolher o período › Exportar › OFX (o nome muda de banco para banco).</p>
        </details>
      </Card>
    </div>
  );
}

const PRIMEIRAS = 5;

/** O mês fechado é o que foi guardado. O que a conta de agora daria de diferente aparece, sem mudar nada. */
export function MesFechado({ m, aoReabrir }: { m: MesDaConciliacao; aoReabrir: () => void }) {
  const [todas, setTodas] = useState(false);
  const nome = nomeDoMes(m.mes, m.hoje);
  return (
    <Card className="space-y-3 p-4 text-sm">
      <h2 className="break-words font-display text-lg font-bold">{comMaiuscula(nome)} está fechado</h2>
      <p className="break-words">
        {m.fechamento?.texto} Nada de {nome} muda sem reabrir; reabrir pede o motivo e o PIN.
      </p>
      {m.fechamento?.resumo && <p className={`break-words ${texto2}`}>{m.fechamento.resumo.texto}</p>}
      {m.mudaria.length > 0 && (
        <div className="space-y-2">
          <p className="font-semibold">O que apareceu depois, e mudaria se você reabrisse:</p>
          <ul className="list-disc space-y-1 pl-5">
            {m.mudaria.slice(0, todas ? undefined : PRIMEIRAS).map((x: Mudaria) => (
              <li key={x.chave} className="break-words">
                <b className="font-semibold">{[x.nome, x.loja].filter(Boolean).join(' · ')}</b>: {x.texto}
              </li>
            ))}
          </ul>
          {m.mudaria.length > PRIMEIRAS && (
            <Button type="button" size="sm" variant="ghost" aria-expanded={todas} onClick={() => setTodas((t) => !t)}>
              {todas ? 'Mostrar menos' : `Mostrar os outros ${m.mudaria.length - PRIMEIRAS}`}
            </Button>
          )}
        </div>
      )}
      <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" onClick={aoReabrir}>
        Reabrir {nome}
      </Button>
    </Card>
  );
}
