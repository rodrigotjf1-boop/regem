'use client';

import { useCallback, useEffect, useState } from 'react';
import { distApi } from '@/lib/api';

// Console da distribuição → aba Integrações → "Sugestões ao Mister recusadas" (mig 671; só Diretoria). Tela INTERNA da distribuição (sem mockup, como os
// blocos vizinhos): quantas vezes a porta recusou cada produto da DMS, por assunto e motivo. Só contagens, de todas as empresas juntas: a tabela não guarda de
// quem era a loja nem o que veio.

type Recusadas = {
  ligada: boolean;
  dias: number;
  total: number;
  linhas: { sistema: string; assunto: string; porque: string; quantas: number; ultimaEm: string }[];
};

const quando = (ts: string) => new Date(ts).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const vezes = (n: number) => `${n.toLocaleString('pt-BR')} ${n === 1 ? 'vez' : 'vezes'}`;

export function SugestoesRecusadas() {
  const [dados, setDados] = useState<Recusadas | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro('');
    try {
      setDados((await distApi.sugestoesRecusadas()) as Recusadas);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível carregar as sugestões recusadas.');
    } finally {
      setCarregando(false);
    }
  }, []);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  return (
    <section className="space-y-3 border-t border-slate-800 pt-5" aria-labelledby="sugestoes-recusadas" data-sugestoes-recusadas>
      <div>
        <h2 id="sugestoes-recusadas" className="text-sm font-semibold text-slate-100">Sugestões ao Mister recusadas</h2>
        <p className="mt-1 max-w-3xl text-xs text-slate-400">
          O que o Orzuni, o GoGeM, o RegeMBoard e o RegemCast mandaram ao Mister e a porta não aceitou porque o produto pediu o que não é dele. Só a contagem: a
          loja e o conteúdo não ficam guardados. Recusa aqui é conserto no produto que mandou.
        </p>
      </div>

      {erro && (
        <p className="max-w-3xl text-sm text-red-400" role="alert">
          {erro}{' '}
          <button type="button" onClick={() => void carregar()} className="font-semibold text-slate-200 underline underline-offset-2">
            Tentar de novo
          </button>
        </p>
      )}
      {carregando && !dados && <p className="text-sm text-slate-500">Carregando…</p>}

      {dados && (
        <div className="max-w-3xl space-y-3">
          {!dados.ligada && (
            <p className="rounded-xl border border-slate-800 bg-slate-900/40 p-3 text-xs text-slate-300">
              As sugestões dos outros sistemas estão desligadas nesta instalação (variável SUGESTOES_DE_FORA).
            </p>
          )}
          {dados.linhas.length === 0 ? (
            <p className="text-sm text-slate-400">Nenhuma recusa nos últimos {dados.dias} dias.</p>
          ) : (
            <>
              <p className="text-xs text-slate-300">
                Nos últimos {dados.dias} dias: <strong className="text-slate-100">{vezes(dados.total)}</strong>.
              </p>
              <ul className="divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-900/40">
                {dados.linhas.map((l) => (
                  <li key={`${l.sistema}|${l.assunto}|${l.porque}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3 text-sm">
                    <span className="min-w-0 flex-1 basis-72 break-words text-slate-200">
                      <strong className="font-semibold text-slate-100">{l.sistema}</strong> · {l.assunto}
                      <span className="block text-xs text-slate-400">{l.porque}</span>
                    </span>
                    <span className="whitespace-nowrap font-mono text-slate-100">{vezes(l.quantas)}</span>
                    <span className="whitespace-nowrap text-xs text-slate-400">última em {quando(l.ultimaEm)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </section>
  );
}
