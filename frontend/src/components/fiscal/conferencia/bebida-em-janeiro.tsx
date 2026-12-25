'use client';

import { useState } from 'react';
import { Parte } from '@/components/relatorios/bloco';
import { useLeitura } from '@/components/relatorios/leitura';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { brl, texto2 } from '@/components/ui/lista';
import { apiConferenciaFiscal } from '@/lib/api-conferencia-fiscal';
import type { BebidaEmJaneiro } from '@/lib/conferencia-fiscal';
import { DialogoDaBebida } from './dialogo-da-bebida';
import { Fontes } from './fontes';

type ComBebida = Extract<BebidaEmJaneiro, { aplica: true }>;

/** "A bebida em janeiro" (FR-10): o que vendeu das que perdem o desconto e o imposto a mais. Só o presidente vê — são valores. */
export function BlocoDaBebida({ recarga }: { recarga: number }) {
  const leitura = useLeitura(() => apiConferenciaFiscal.bebidas(), 'bebidas', true, recarga);
  const [aberta, setAberta] = useState<ComBebida | null>(null);
  return (
    <>
      <Card className="min-w-0 space-y-3 p-4 text-sm lg:col-span-2 2xl:col-span-1">
        <h3 className="font-display text-base font-bold">A bebida em janeiro</h3>
        <Parte leitura={leitura} oQue="a bebida em janeiro">
          {(d) => (d.aplica ? <Numeros d={d} aoAbrir={() => setAberta(d)} /> : <p>{d.motivo}</p>)}
        </Parte>
      </Card>
      {aberta && <DialogoDaBebida d={aberta} aoFechar={() => setAberta(null)} />}
    </>
  );
}

function Numeros({ d, aoAbrir }: { d: ComBebida; aoAbrir: () => void }) {
  const imposto = d.perdem.impostoCentavos;
  return (
    <div className="space-y-3">
      <p>{d.texto}</p>
      <Fontes fontes={d.fontes} />
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Numero rotulo={`Vendeu ${d.periodo.texto}`} valor={brl(d.perdem.vendaCentavos / 100)} />
        <Numero rotulo="Imposto a mais, com a regra de janeiro" valor={imposto == null ? '—' : brl(imposto / 100)} />
      </dl>
      <p className={texto2}>{imposto == null ? 'Sem a alíquota do mês, o Regem não faz a conta do imposto.' : d.conta}</p>
      {imposto != null && d.semAliquota.length > 0 && (
        <p>
          Falta a alíquota do mês em {d.semAliquota.join(', ')}: a venda de lá ficou fora da conta do imposto.
        </p>
      )}
      {d.itens.length > 0 ? (
        <Button type="button" variant="outline" size="sm" onClick={aoAbrir}>
          Ver a lista
        </Button>
      ) : (
        <p>Nenhuma bebida vendida {d.periodo.texto}.</p>
      )}
    </div>
  );
}

const Numero = ({ rotulo, valor }: { rotulo: string; valor: string }) => (
  <div className="min-w-0 rounded-md border border-border p-3">
    <dt className={`break-words text-xs font-bold ${texto2}`}>{rotulo}</dt>
    <dd className="break-words font-mono text-xl font-semibold">{valor}</dd>
  </div>
);
