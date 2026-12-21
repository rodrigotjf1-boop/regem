'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { enderecoDaMontagem } from '@/lib/escala-montagem';
import { Button, buttonVariants } from '@/components/ui/button';
import { Faixa } from '@/components/convocacao/pecas';
import { periodo, resumoDaConferencia, type Conferencia } from '@/lib/regras-da-escala';

// A MUDANÇA À MÃO CONFERIDA NA HORA (EC-11, fase E1; protótipo `mockups/regem-escala-pela-conversa.html`, aba "Mudou alguma
// coisa"): depois de gerar ou de remover, o Regem confere o período que a tela mostra — a lei e as regras da loja, para todas as
// pessoas, não só para quem mudou. O texto diz o que há AGORA no período conferido, sem afirmar que foi a mudança que causou.

export type MudancaNaEscala = { vez: number; de: string; ate: string };

export function ConferenciaDaMudanca({
  mudanca,
  podeMontar = false,
  aoVer,
  aoFechar,
}: {
  mudanca: MudancaNaEscala;
  podeMontar?: boolean;
  aoVer: (c: Conferencia) => void;
  aoFechar: () => void;
}) {
  const [estado, setEstado] = useState<{ tipo: 'lendo' } | { tipo: 'pronta'; c: Conferencia } | { tipo: 'erro' } | { tipo: 'nada' }>({ tipo: 'lendo' });
  const [tentativa, setTentativa] = useState(0);
  const vez = useRef(0);

  useEffect(() => {
    const minha = ++vez.current;
    setEstado({ tipo: 'lendo' });
    api
      .escalaConferir(mudanca.de, mudanca.ate)
      .then((c) => {
        if (minha === vez.current) setEstado({ tipo: 'pronta', c });
      })
      .catch((e) => {
        if (minha !== vez.current) return;
        // Em "Todas as lojas" não há uma loja a conferir: o botão "Conferir" é quem pede a escolha.
        setEstado(e instanceof ApiError && e.code === 'ESCOLHA_A_LOJA' ? { tipo: 'nada' } : { tipo: 'erro' });
      });
    return () => {
      vez.current++;
    };
  }, [mudanca.vez, mudanca.de, mudanca.ate, tentativa]);

  if (estado.tipo === 'nada') return null;
  const fechar = (
    <Button type="button" variant="outline" size="sm" onClick={aoFechar}>
      Fechar o aviso
    </Button>
  );
  if (estado.tipo === 'lendo')
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Conferindo a escala de {periodo(mudanca.de, mudanca.ate)}…
      </p>
    );
  if (estado.tipo === 'erro')
    return (
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1 basis-64">
          <Faixa tom="aviso" titulo="Não deu para conferir a escala agora." alerta>
            A mudança foi salva.
          </Faixa>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => setTentativa((n) => n + 1)}>
          Tentar de novo
        </Button>
        {fechar}
      </div>
    );
  const { c } = estado;
  const grave = c.resumo.bloqueios > 0 || c.resumo.regrasNaoCumpridas > 0;
  return (
    <div className="flex flex-wrap items-start gap-2">
      <div className="min-w-0 flex-1 basis-64">
        {c.resumo.tudoCerto ? (
          <Faixa tom="ok" titulo="Conferi a escala: tudo certo.">
            {periodo(c.de, c.ate)}: a lei e as regras da loja foram cumpridas, para todas as pessoas.
          </Faixa>
        ) : (
          <Faixa tom={grave ? 'critico' : 'aviso'} titulo={`Conferi a escala: há ${resumoDaConferencia(c)}.`} alerta={grave}>
            {periodo(c.de, c.ate)}, para todas as pessoas da loja.
          </Faixa>
        )}
      </div>
      {!c.resumo.tudoCerto && (
        <Button type="button" size="sm" onClick={() => aoVer(c)}>
          Ver o que é
        </Button>
      )}
      {!c.resumo.tudoCerto && podeMontar && c.ate > hojeNaLoja() && (
        <Link href={enderecoDaMontagem({ de: c.de, ate: c.ate })} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
          Resolver pelo Regem
        </Link>
      )}
      {fechar}
    </div>
  );
}
