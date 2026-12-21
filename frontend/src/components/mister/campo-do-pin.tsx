'use client';

import type { RefObject } from 'react';
import { PIN_DA_PAGINA_ANTIGA, podeDigitarOPin, soDigitosDoPin, type PinDaPagina } from '@/lib/mister-link';
import { useSenhaSemSalvar } from '@/lib/use-senha-sem-salvar';

// O CAMPO DO PIN de quem autoriza pelo Mister, o mesmo na página do link e na tela "Para você" (D-AG-63). Quem criou o PIN de
// aprovação vê antes a frase secreta dela: é a prova de que a página é do Regem. Sem a frase, o campo não abre.

export function CampoDoPin({
  id,
  qual,
  valor,
  aoMudar,
  aoConfirmar,
  aviso,
  campo,
}: {
  id: string;
  qual: PinDaPagina | null | undefined;
  valor: string;
  aoMudar: (pin: string) => void;
  aoConfirmar: () => void;
  aviso: string | null;
  campo: RefObject<HTMLInputElement | null>;
}) {
  const mascara = useSenhaSemSalvar();
  const q = qual ?? PIN_DA_PAGINA_ANTIGA;
  const deAprovacao = q.tipo === 'aprovacao';

  if (!podeDigitarOPin(q))
    return (
      <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm" role="alert" data-sem-frase>
        <p className="font-semibold">A sua frase secreta não apareceu. Não digite o PIN.</p>
        <p className="mt-1">No computador, entre no Regem e troque o PIN em Mister › Pessoas. Se não resolver, fale com o suporte.</p>
      </div>
    );

  return (
    <div>
      {deAprovacao && (
        <div className="mb-4 rounded-lg border border-info/40 bg-info/10 px-3 py-2" data-frase-secreta>
          <p className="text-sm text-foreground/80">A sua frase secreta</p>
          <p className="break-words font-display text-lg font-bold">{q.frase}</p>
          <p className="mt-1 text-sm">Se esta não for a sua frase, não digite o PIN.</p>
        </div>
      )}
      <label htmlFor={id} className="block font-display font-semibold">
        {deAprovacao ? 'Digite o seu PIN de aprovação' : 'Digite o seu PIN do Regem'}
      </label>
      <input
        id={id}
        ref={campo}
        {...mascara}
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={8}
        value={valor}
        onChange={(e) => aoMudar(soDigitosDoPin(e.target.value, q.tipo))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') aoConfirmar();
        }}
        aria-describedby={`${id}-nota`}
        aria-invalid={aviso ? true : undefined}
        className="mt-2 min-h-12 w-full max-w-64 rounded-lg border border-input bg-background px-3 text-center font-mono text-2xl tracking-[0.3em]"
      />
      {aviso ? (
        <p id={`${id}-nota`} className="mt-2 break-words text-sm font-semibold text-destructive" role="alert">
          {aviso}
        </p>
      ) : (
        <p id={`${id}-nota`} className="mt-2 text-sm text-foreground/75">
          {deAprovacao
            ? 'De 6 a 8 números. É o que você criou em Mister › Pessoas; o do ponto e do caixa não vale aqui.'
            : 'O mesmo PIN que você usa para entrar no Regem e no PDV. Para ter um só para aprovar, crie em Mister › Pessoas.'}
        </p>
      )}
    </div>
  );
}
