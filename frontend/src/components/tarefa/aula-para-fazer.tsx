'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialogo } from '@/components/ui/sobreposto';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { ApiError, handleApiError } from '@/lib/api';
import { apiTreino } from '@/lib/api-treino-equipe';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import type { AulaParaMim, AulasParaMim } from '@/lib/treino-equipe';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';

// A AULA DE 2 MINUTOS DE QUEM ENTROU, em Tarefas e no Mural (protótipo `mockups/regem-salao-e-treino.html`, aba "No celular"). Ela só chega dentro
// do turno. Quem erra vê a frase certa e tenta de novo, e só ela sabe: o servidor não guarda a resposta errada. Quase sempre não há nada, e nada
// aparece: nem com a peça desligada, nem no servidor da loja, nem se a leitura falhar. O bloco mora em telas de todos e nunca as derruba.

const DE_NOVO_MS = 60_000;
const BLOCO = 'aula-para-fazer';
const RECADO = `${BLOCO}-recado`;

/** A resposta fora do formato vale como nada esperando. */
const certo = (v: unknown): AulaParaMim[] => {
  const { aulas } = (v ?? {}) as Partial<AulasParaMim>;
  return Array.isArray(aulas) ? aulas.filter((a) => !!a?.id && Array.isArray(a.passos) && Array.isArray(a.opcoes) && a.opcoes.length > 1) : [];
};

export function AulaParaFazer() {
  return NO_SERVIDOR_DA_LOJA ? null : <DaPessoa />;
}

function DaPessoa() {
  const [aulas, setAulas] = useState<AulaParaMim[]>([]);
  const [recado, setRecado] = useState('');
  const [fazendo, setFazendo] = useState<AulaParaMim | null>(null);
  const ler = useRef(soAMaisNova()).current;
  const irPara = useLevarOFoco();
  const carregar = useCallback(() => void ler(apiTreino.paraMim, (r) => setAulas(certo(r)), () => undefined), [ler]);
  useEffect(() => {
    carregar();
    const parar = lerComAbaVisivel(carregar, DE_NOVO_MS);
    return () => {
      parar();
      ler.invalidar();
    };
  }, [carregar, ler]);
  /** O diálogo fecha, e o recado do que aconteceu recebe o cursor. */
  const acabou = (frase: string) => {
    setFazendo(null);
    setRecado(frase);
    irPara(RECADO);
  };

  if (!aulas.length && !recado) return null;
  return (
    <Card id={BLOCO} tabIndex={-1} className="mb-5 space-y-3 p-4 text-sm focus:outline-none" data-aula-para-fazer>
      <h2 className="font-display text-base font-bold">Uma aula de 2 minutos, para você</h2>
      {recado && (
        <p id={RECADO} tabIndex={-1} role="status" className="break-words rounded-lg bg-ok/10 px-3 py-2 font-semibold focus:outline-none">
          {recado}
        </p>
      )}
      {aulas.length > 0 && (
        <ul className="grid gap-2">
          {aulas.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-border bg-card p-4">
              <span className="min-w-0 flex-1 basis-52">
                <b className="block break-words">{a.nome}</b>
                <span className="block break-words text-foreground/75">{a.loja}. Leia e responda uma pergunta.</span>
              </span>
              <Button
                type="button"
                className="h-auto min-h-11 whitespace-normal"
                aria-label={`Fazer a aula: ${a.nome}`}
                onClick={() => {
                  setRecado('');
                  setFazendo(a);
                }}
              >
                Fazer agora
              </Button>
            </li>
          ))}
        </ul>
      )}
      {fazendo && (
        <FazerAAula
          a={fazendo}
          aoFechar={() => setFazendo(null)}
          aoAcertar={(frase, restantes) => {
            ler.invalidar();
            setAulas(certo({ aulas: restantes }));
            acabou(frase);
          }}
          aoMudar={(frase) => {
            acabou(frase);
            carregar();
          }}
        />
      )}
    </Card>
  );
}

function FazerAAula({ a, aoFechar, aoAcertar, aoMudar }: { a: AulaParaMim; aoFechar: () => void; aoAcertar: (frase: string, restantes: AulaParaMim[]) => void; aoMudar: (frase: string) => void }) {
  const id = useId();
  const [resposta, setResposta] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [quase, setQuase] = useState('');
  const [erro, setErro] = useState('');
  async function responder() {
    if (enviando || !resposta) return;
    setEnviando(true);
    setErro('');
    setQuase('');
    try {
      const r = await apiTreino.responder({ aulaId: a.id, resposta });
      if (r.certa) return aoAcertar(r.frase, r.aulas);
      // Errou: a frase diz o que é, e ela tenta de novo aqui mesmo. Ninguém fica sabendo.
      setQuase(r.frase);
      setResposta('');
    } catch (e) {
      if (e instanceof ApiError && (e.code === 'MUDOU' || e.code === 'FORA_DO_TURNO' || e.status === 404)) return aoMudar(handleApiError(e));
      setErro(handleApiError(e, 'Não consegui guardar agora. Tente de novo.'));
    } finally {
      setEnviando(false);
    }
  }
  return (
    <Dialogo
      titulo={a.nome}
      largura="lg"
      fecharNoFundo={false}
      voltarPara={BLOCO}
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={enviando} onClick={aoFechar}>
            Depois
          </Button>
          <Button type="button" className="h-auto min-h-11 whitespace-normal" disabled={enviando || !resposta} onClick={() => void responder()}>
            {enviando ? 'Um instante…' : 'Responder'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <ol className="list-decimal space-y-2 pl-5 text-base">
          {a.passos.map((p, i) => (
            <li key={i} className="break-words">
              {p}
            </li>
          ))}
        </ol>
        <fieldset className="space-y-2" disabled={enviando}>
          <legend className="mb-1 break-words text-base font-bold">{a.pergunta}</legend>
          {a.opcoes.map((o, i) => (
            <label key={o} htmlFor={`${id}-${i}`} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border border-input bg-card p-3">
              <input id={`${id}-${i}`} type="radio" name={id} checked={resposta === o} onChange={() => setResposta(o)} className="mt-0.5 h-5 w-5 flex-none accent-[hsl(var(--primary))]" />
              <span className="min-w-0 break-words font-semibold">{o}</span>
            </label>
          ))}
        </fieldset>
        <div aria-live="polite">{quase && <p className="break-words rounded-md bg-warn/15 px-3 py-2 font-semibold">{quase}</p>}</div>
        {erro && (
          <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
            {erro}
          </p>
        )}
      </div>
    </Dialogo>
  );
}
