'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { api } from '@/lib/api';
import { comSinal, diaCurto, diaInteiro, situacaoDe, type Lancamento, type RepasseDa99 } from '@/lib/banco-repasses';
import { quandoFoiLido } from '@/lib/quando-foi-lido';

// A gaveta do repasse da 99 que ainda não caiu (R4a, mig 549; protótipo `regem-mister-v8.html`, gaveta do "Esperado"): o que a
// plataforma informou — o valor, o dia do depósito, o período de vendas e as partes, somadas da fatura de cada pedido. Só leitura:
// o Regem não calcula, mostra o que a 99 disse. Só "Fechar".
export function GavetaDoRepasse99({ lancamento: l, aoFechar }: { lancamento: Lancamento; aoFechar: () => void }) {
  const [r, setR] = useState<RepasseDa99 | null>(null);
  const [erro, setErro] = useState('');
  const [vez, setVez] = useState(0);
  const s = situacaoDe(l.situacao);
  const id = l.repasse99?.id ?? '';

  useEffect(() => {
    let vivo = true;
    setErro('');
    setR(null);
    api
      .bancoRepasse99(id)
      .then((x) => vivo && setR(x))
      .catch((e) => vivo && setErro(e instanceof Error ? e.message : 'Não consegui ler o repasse.'));
    return () => {
      vivo = false;
    };
  }, [id, vez]);

  return (
    <Gaveta
      titulo={`Repasse da 99 de ${diaCurto(l.data)}`}
      aoFechar={aoFechar}
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar} data-foco-inicial>
          Fechar
        </Button>
      }
    >
      <div className="space-y-3 text-sm">
        <Selo tom={s.tom}>{s.rotulo}</Selo>
        <p className="font-mono text-[26px] font-bold leading-tight tabular-nums text-ok [overflow-wrap:anywhere]">{comSinal(l.valor)}</p>
        <dl className="divide-y divide-border rounded-lg border border-border">
          <div className="flex items-baseline justify-between gap-3 px-3 py-2">
            <dt className={texto2}>Depósito informado para</dt>
            <dd className="font-mono text-[13px] font-bold">{diaInteiro(l.repasse99?.saqueEm ?? l.data)}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-3 px-3 py-2">
            <dt className={texto2}>Vendas de</dt>
            <dd className="font-mono text-[13px] font-bold">
              {l.repasse99?.periodoDe ? `${diaCurto(l.repasse99.periodoDe)} a ${diaCurto(l.repasse99.periodoAte)}` : '—'}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3 px-3 py-2">
            <dt className={texto2}>Fonte</dt>
            <dd className="font-mono text-[13px] font-bold">99, automático</dd>
          </div>
        </dl>

        <div>
          <h3 className="mb-1 font-display text-sm font-bold">O que a plataforma informou</h3>
          {!r && !erro && <p className={`rounded-md bg-secondary px-3 py-2 text-xs ${texto2}`} aria-live="polite">Lendo o que a 99 informou…</p>}
          {erro && (
            <div role="alert" className="space-y-2 rounded-md border-l-4 border-destructive bg-destructive/10 px-3 py-2">
              <p>{erro}</p>
              <Button type="button" variant="outline" size="sm" onClick={() => setVez((v) => v + 1)}>
                Tentar de novo
              </Button>
            </div>
          )}
          {r && r.partes.length > 0 && (
            <>
              <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full border-collapse text-sm">
                <caption className="sr-only">As partes do repasse da 99</caption>
                <tbody>
                  {r.partes.map((p) => (
                    <tr key={p.chave} className="border-b border-border last:border-b-0">
                      <th scope="row" className="px-3 py-2 text-left font-normal">{p.rotulo}</th>
                      <td className={`whitespace-nowrap px-3 py-2 text-right font-mono text-[13px] font-bold tabular-nums ${p.valor > 0 ? 'text-ok' : ''}`}>{comSinal(p.valor)}</td>
                    </tr>
                  ))}
                  <tr className="bg-secondary">
                    <th scope="row" className="px-3 py-2 text-left font-bold">Repasse</th>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-[13px] font-bold tabular-nums">{comSinal(r.valor)}</td>
                  </tr>
                </tbody>
              </table>
              </div>
              <p className={`mt-1 text-xs ${texto2}`}>
                {r.pedidos} {r.pedidos === 1 ? 'pedido' : 'pedidos'}
                {r.estornos ? ` e ${r.estornos} ${r.estornos === 1 ? 'estorno' : 'estornos'}` : ''}. {quandoFoiLido(r.lidoEm)}.
              </p>
            </>
          )}
          {r && r.partes.length === 0 && (
            <p className="rounded-md bg-secondary px-3 py-2">
              A 99 informou só o valor deste repasse. As linhas por pedido ela mostra só dos últimos 3 meses.
            </p>
          )}
        </div>

        <p className={texto2}>
          Este valor ainda não está no banco, por isso não entra no que entrou nem no saldo. O Regem não calcula: mostra o que a plataforma disse.
        </p>
      </div>
    </Gaveta>
  );
}
