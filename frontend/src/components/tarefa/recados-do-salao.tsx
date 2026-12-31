'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { ApiError, handleApiError } from '@/lib/api';
import { apiSalao } from '@/lib/api-regras-do-salao';
import type { RecadoParaMim, RecadosParaMim } from '@/lib/curso-e-recados';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';

// OS RECADOS QUE UM COLEGA MANDOU, em Tarefas (protótipo `mockups/regem-salao-e-treino.html`): a lista da noite de show, as cobranças para conferir,
// uma pergunta e o aviso do curso. "Vi" tira o recado daqui e diz a quem mandou que chegou. Sem recado, nada aparece, e a falha da leitura nunca
// derruba a tela.

const DE_NOVO_MS = 60_000;
const BLOCO = 'recados-do-salao';
const RECADO = `${BLOCO}-feito`;

/** A resposta fora do formato vale como nenhum recado. */
const certo = (v: unknown): RecadoParaMim[] => {
  const { recados } = (v ?? {}) as Partial<RecadosParaMim>;
  return Array.isArray(recados) ? recados.filter((r) => !!r?.id && typeof r.texto === 'string') : [];
};

export function RecadosDoSalao() {
  return NO_SERVIDOR_DA_LOJA ? null : <DaPessoa />;
}

function DaPessoa() {
  const [recados, setRecados] = useState<RecadoParaMim[]>([]);
  const [feito, setFeito] = useState('');
  const [indo, setIndo] = useState('');
  const [erro, setErro] = useState('');
  const ler = useRef(soAMaisNova()).current;
  const irPara = useLevarOFoco();
  const carregar = useCallback(() => void ler(apiSalao.paraMim, (r) => setRecados(certo(r)), () => undefined), [ler]);
  useEffect(() => {
    carregar();
    const parar = lerComAbaVisivel(carregar, DE_NOVO_MS);
    return () => {
      parar();
      ler.invalidar();
    };
  }, [carregar, ler]);

  async function vi(r: RecadoParaMim) {
    if (indo) return;
    setIndo(r.id);
    setErro('');
    try {
      const novos = await apiSalao.vi(r.id);
      ler.invalidar();
      setRecados(certo(novos));
      setFeito(r.de ? `Certo. ${r.de} sabe que você viu.` : 'Certo.');
      irPara(RECADO);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return carregar();
      setErro(handleApiError(e, 'Não consegui guardar agora. Tente de novo.'));
    } finally {
      setIndo('');
    }
  }

  if (!recados.length && !feito) return null;
  return (
    <Card id={BLOCO} tabIndex={-1} className="mb-5 space-y-3 p-4 text-sm focus:outline-none" data-recados-do-salao>
      <h2 className="font-display text-base font-bold">Um recado para você</h2>
      {feito && (
        <p id={RECADO} tabIndex={-1} role="status" className="break-words rounded-lg bg-ok/10 px-3 py-2 font-semibold focus:outline-none">
          {feito}
        </p>
      )}
      {erro && (
        <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
          {erro}
        </p>
      )}
      {recados.length > 0 && (
        <ul className="grid gap-2">
          {recados.map((r) => (
            <li key={r.id} className="space-y-2 rounded-xl border border-border bg-card p-4">
              <b className="block break-words">{r.titulo}</b>
              <span className="block break-words text-foreground/75">{[r.loja, r.de && `de ${r.de}`].filter(Boolean).join(', ')}</span>
              <p className="whitespace-pre-line break-words">{r.texto}</p>
              <Button type="button" className="h-auto min-h-11 whitespace-normal" disabled={!!indo} aria-label={`Vi: ${r.titulo}`} onClick={() => void vi(r)}>
                {indo === r.id ? 'Um instante…' : 'Vi'}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
