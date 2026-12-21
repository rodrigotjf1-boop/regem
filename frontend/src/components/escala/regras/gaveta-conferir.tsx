'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { enderecoDaMontagem } from '@/lib/escala-montagem';
import { Button, buttonVariants } from '@/components/ui/button';
import { Gaveta } from '@/components/ui/sobreposto';
import { SkeletonList } from '@/components/ui/skeleton';
import { DeAte } from './campos-da-regra';
import { ResultadoDaConferencia } from './resultado-da-conferencia';
import { MAX_DIAS_DA_CONFERENCIA, type Conferencia } from '@/lib/regras-da-escala';

// "Conferir" na Escala (fase E1; protótipo `mockups/regem-escala-pela-conversa.html`, aba "Mudou alguma coisa"): o período que a
// tela mostra já vem escolhido e pode mudar; o servidor confere a lei e as regras da loja, para todas as pessoas. Só lê.

const diasEntre = (de: string, ate: string) => Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86_400_000) + 1;

export function GavetaConferir({
  de: deInicial,
  ate: ateInicial,
  inicial,
  podeMontar = false,
  aoFechar,
}: {
  de: string;
  ate: string;
  inicial?: Conferencia | null;
  /** Quem pode montar a escala ganha o "Resolver pelo Regem" (fase E3). */
  podeMontar?: boolean;
  aoFechar: () => void;
}) {
  const [de, setDe] = useState(deInicial);
  const [ate, setAte] = useState<string | null>(ateInicial);
  const [c, setC] = useState<Conferencia | null>(inicial ?? null);
  const [lendo, setLendo] = useState(!inicial);
  const [erro, setErro] = useState<string | null>(null);
  // Só a resposta da conferência mais nova vale (o período muda enquanto a anterior ainda vem — V64).
  const vez = useRef(0);

  const conferir = useCallback(async (d: string, a: string) => {
    const minha = ++vez.current;
    setLendo(true);
    setErro(null);
    try {
      const r = await api.escalaConferir(d, a);
      if (minha === vez.current) setC(r);
    } catch (e) {
      if (minha === vez.current) {
        setC(null);
        setErro(e instanceof Error && e.message ? e.message : 'Não deu para conferir agora.');
      }
    } finally {
      if (minha === vez.current) setLendo(false);
    }
  }, []);

  useEffect(() => {
    if (!inicial) void conferir(deInicial, ateInicial);
    return () => {
      vez.current++;
    };
    // Só ao abrir: depois, quem confere é o botão.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fim = ate || de;
  const falta = !de ? 'Escolha o primeiro dia.' : fim < de ? 'O último dia vem antes do primeiro.' : diasEntre(de, fim) > MAX_DIAS_DA_CONFERENCIA ? `Confira até ${MAX_DIAS_DA_CONFERENCIA} dias de cada vez.` : null;
  const doPeriodo = c && c.de === de && c.ate === fim;
  // Só o que ainda vai acontecer muda: de amanhã em diante.
  const resolve = podeMontar && c && !c.resumo.tudoCerto && c.ate > hojeNaLoja();

  return (
    <Gaveta
      titulo="Conferir a escala"
      aoFechar={aoFechar}
      media
      fecharNoFundo
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
          {resolve && (
            <Link href={enderecoDaMontagem({ de: c.de, ate: c.ate })} className={buttonVariants({ variant: 'default' })}>
              Resolver pelo Regem
            </Link>
          )}
        </>
      }
    >
      <div className="space-y-5">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!falta) void conferir(de, fim);
          }}
        >
          <DeAte
            de={de}
            ate={ate}
            aoMudar={(d, a) => {
              setDe(d);
              setAte(a);
            }}
            ajuda="Confere a lei e as regras da loja, para todas as pessoas da escala. Não muda nada."
          />
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={!!falta || lendo}>
              {lendo ? 'Conferindo…' : 'Conferir'}
            </Button>
            {falta && (
              <span role="alert" className="text-sm text-destructive">
                {falta}
              </span>
            )}
          </div>
        </form>

        {erro && (
          <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
            <span className="min-w-0 flex-1 basis-56">{erro}</span>
            <Button type="button" size="sm" variant="outline" disabled={!!falta || lendo} onClick={() => void conferir(de, fim)}>
              Tentar de novo
            </Button>
          </div>
        )}
        {lendo && !c && <SkeletonList rows={4} />}
        {c && (
          <div aria-busy={lendo} className={lendo ? 'opacity-60' : undefined}>
            {!doPeriodo && !lendo && <p className="mb-3 text-sm text-muted-foreground">Você mudou o período. Toque em &quot;Conferir&quot; para ver o novo.</p>}
            <ResultadoDaConferencia c={c} />
          </div>
        )}
      </div>
    </Gaveta>
  );
}
