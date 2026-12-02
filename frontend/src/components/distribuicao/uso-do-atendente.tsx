'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { distApi } from '@/lib/api';

// O USO DO ATENDENTE POR EMPRESA no Console (D3 do desempenho; protótipo mockups/regem-desempenho-atendente.html, vista "Console da
// DMS", DS-5, aprovado pelo dono em 01/12/2026): só os números de cada empresa — nunca o texto das conversas —, nos últimos 7 ou 30
// dias. Só a Diretoria (o servidor confere). As conversas, as falhas e o tempo vêm do contador diário (D2); "resolveu sozinho" é a
// conversa do dia em que o atendente não abriu caso para a equipe (DS-2). Lista em cartões que quebram a linha: nenhuma barra de
// rolagem para o lado em largura nenhuma (V45).

type Uso = {
  tenantId: string;
  empresa: string;
  conversas: number;
  passaram: number;
  resolveuSozinhoPct: number | null;
  falhas: number;
  segMediana: number | null;
  custoUsd: number;
};
type Resposta = { dias: 7 | 30; disponivel: boolean; empresas: Uso[] };

const CARTAO = 'rounded-xl border border-slate-800 bg-slate-900/40 p-4';
const BOTAO = 'min-h-10 rounded-md border border-slate-600 px-3 text-sm font-semibold text-slate-100 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50';
const usd = (v: number) => `US$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function UsoDoAtendente() {
  const [dias, setDias] = useState<7 | 30>(7);
  const [dados, setDados] = useState<Resposta | null>(null);
  const [erro, setErro] = useState('');
  const leitura = useRef(0);

  const carregar = useCallback(async (d: 7 | 30) => {
    const vez = ++leitura.current;
    setErro('');
    try {
      const r = (await distApi.usoDoAtendente(d)) as Resposta;
      if (vez === leitura.current) setDados(r);
    } catch (e) {
      if (vez === leitura.current) setErro(e instanceof Error ? e.message : 'Não consegui carregar o uso do atendente.');
    }
  }, []);

  useEffect(() => {
    void carregar(dias);
  }, [carregar, dias]);

  return (
    <section className={`${CARTAO} space-y-3`} aria-labelledby="atendente-uso">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="atendente-uso" className="text-base font-semibold text-slate-100">
            Atendente virtual · uso
          </h2>
          <p className="mt-1 text-sm text-slate-300">Só os números de cada empresa, nunca o texto das conversas. Só a Diretoria.</p>
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="O período">
          {([7, 30] as const).map((d) => (
            <button key={d} type="button" aria-pressed={dias === d} onClick={() => setDias(d)} className={`${BOTAO} ${dias === d ? 'border-amber-500 text-amber-200' : ''}`}>
              {d} dias
            </button>
          ))}
        </div>
      </div>
      {erro && (
        <div className="flex flex-wrap items-center gap-3 text-sm text-red-300" role="alert">
          <span className="min-w-0 flex-1">{erro}</span>
          <button type="button" className={BOTAO} onClick={() => void carregar(dias)}>
            Tentar de novo
          </button>
        </div>
      )}
      {!dados && !erro && <p className="text-sm text-slate-400">Carregando…</p>}
      {dados && !dados.disponivel && <p className="text-sm text-slate-400">O contador do atendente ainda não está disponível neste servidor.</p>}
      {dados && dados.disponivel && dados.empresas.length === 0 && <p className="text-sm text-slate-400">Nenhuma empresa com o atendente respondendo nos últimos {dados.dias} dias.</p>}
      {dados && dados.disponivel && dados.empresas.length > 0 && (
        <>
          <p className="text-xs text-slate-400">Uso do atendente por empresa nos últimos {dados.dias} dias</p>
          <ul className="grid grid-cols-1 gap-2 md:grid-cols-2" aria-label={`Uso do atendente por empresa nos últimos ${dados.dias} dias`}>
            {dados.empresas.map((u) => (
              <li key={u.tenantId} className="rounded-lg border border-slate-800 p-3">
                <p className="break-words text-sm font-semibold text-slate-100">{u.empresa || 'Empresa sem nome'}</p>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs sm:grid-cols-3">
                  <Item rotulo="Conversas" valor={String(u.conversas)} />
                  <Item rotulo="Resolveu sozinho" valor={u.resolveuSozinhoPct == null ? '—' : `${u.resolveuSozinhoPct}%`} />
                  <Item rotulo="Passou à equipe" valor={String(u.passaram)} />
                  <Item rotulo="Falhas" valor={String(u.falhas)} />
                  <Item rotulo="Tempo (mediana)" valor={u.segMediana == null ? '—' : `${u.segMediana} s`} />
                  <Item rotulo="Custo da IA" valor={usd(u.custoUsd)} />
                </dl>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function Item({ rotulo, valor }: { rotulo: string; valor: string }) {
  return (
    <div>
      <dt className="text-slate-400">{rotulo}</dt>
      <dd className="font-mono text-sm text-slate-100">{valor}</dd>
    </div>
  );
}
