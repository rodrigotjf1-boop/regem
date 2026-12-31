'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import { api } from '@/lib/api';
import type { CasoDaFila } from '@/lib/atendimento';
import { toast } from '@/lib/toast';

/** `presenca`: quem está no app de atendimento agora (mig 353, só na nuvem) — "disponível" ou "ocupado: caixa". */
type Pessoa = { id: string; nome: string; eu: boolean; presenca?: { estado: string; motivo: string | null } | null };

const OPCAO = 'flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-border px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/10';

export function PassarCaso({ caso, aoFechar, aoPassar }: { caso: CasoDaFila; aoFechar: () => void; aoPassar: () => Promise<void> }) {
  const [equipe, setEquipe] = useState<Pessoa[] | null>(null);
  const [para, setPara] = useState('');
  const [erro, setErro] = useState('');
  const [naoLi, setNaoLi] = useState(false);
  const [enviando, setEnviando] = useState(false);
  useEffect(() => {
    let vivo = true;
    api
      .atendimentoEquipe()
      .then((r: unknown) => vivo && setEquipe(Array.isArray(r) ? (r as Pessoa[]) : []))
      .catch((e: unknown) => {
        if (!vivo) return;
        setEquipe([]);
        setNaoLi(true);
        setErro(e instanceof Error ? e.message : 'Não consegui ler a equipe.');
      });
    return () => {
      vivo = false;
    };
  }, []);

  async function passar() {
    if (enviando) return;
    setEnviando(true);
    setErro('');
    try {
      await api.atendimentoPassar(caso.id, para === 'fila' ? null : para);
      toast.success(para === 'fila' ? 'O caso voltou para a fila.' : 'Caso passado.');
      aoFechar();
      await aoPassar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível passar o caso.');
    } finally {
      setEnviando(false);
    }
  }

  const opcoes = (equipe ?? []).filter((p) => p.id !== caso.responsavelId);
  return (
    <Dialogo
      titulo="Passar o caso"
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" disabled={!para || enviando} onClick={() => void passar()}>
            Passar
          </Button>
        </>
      }
    >
      <fieldset className="space-y-1.5">
        <legend className="mb-1 text-sm font-semibold">Para quem</legend>
        {equipe === null && <p className="text-sm text-secondary-foreground">Carregando a equipe…</p>}
        {caso.responsavelId && (
          <label className={OPCAO}>
            <input type="radio" name="passar-para" value="fila" checked={para === 'fila'} onChange={() => setPara('fila')} />
            De volta para a fila (ninguém)
          </label>
        )}
        {opcoes.map((p) => (
          <label key={p.id} className={OPCAO}>
            <input type="radio" name="passar-para" value={p.id} checked={para === p.id} onChange={() => setPara(p.id)} />
            <span className="min-w-0 break-words">
              {p.nome}
              {p.eu ? ' (você)' : ''}
              {p.presenca && (
                <span className="text-secondary-foreground">
                  {' · '}
                  {p.presenca.estado === 'disponivel' ? 'disponível' : `ocupado${p.presenca.motivo ? `: ${p.presenca.motivo}` : ''}`}
                </span>
              )}
            </span>
          </label>
        ))}
        {equipe !== null && !naoLi && !opcoes.length && <p className="text-sm text-secondary-foreground">Ninguém mais ativo nesta loja.</p>}
      </fieldset>
      {erro && (
        <p className="mt-2 break-words text-sm text-destructive" role="alert">
          {erro}
        </p>
      )}
    </Dialogo>
  );
}
