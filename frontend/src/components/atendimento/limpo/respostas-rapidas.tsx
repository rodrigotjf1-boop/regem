'use client';

import { Zap } from 'lucide-react';
import type { Copiloto } from '@/components/atendimento/botao-copiloto';
import { MenuDaBarra } from './menu-da-barra';

const ITEM =
  'flex min-h-11 w-full min-w-0 flex-col justify-center rounded-md px-3 py-2 text-left text-sm leading-snug hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:hover:bg-transparent';

/** ⚡ na barra de escrever: as respostas prontas do caso e, com o copiloto ligado, a sugestão dele. Tudo vai para o campo; quem envia é a pessoa. */
export function RespostasRapidas({ prontas, copiloto, aoEscolher }: { prontas: string[]; copiloto?: Copiloto; aoEscolher: (texto: string) => void }) {
  return (
    <MenuDaBarra rotulo="Respostas rápidas" icone={<Zap className="h-5 w-5" aria-hidden="true" />} classeDoMenu="w-[min(22rem,calc(100vw-1rem))]">
      {(fechar) => (
        <>
          {copiloto?.ativo && (
            <>
              <button
                type="button"
                role="menuitem"
                disabled={copiloto.pedindo || !copiloto.temDoCliente}
                onClick={() => {
                  fechar();
                  copiloto.pedir();
                }}
                className={`${ITEM} font-semibold`}
              >
                <span>{copiloto.pedindo ? 'Escrevendo a sugestão…' : copiloto.jaSugeriu ? '✨ Outra sugestão' : '✨ Sugerir resposta'}</span>
                {!copiloto.temDoCliente && <span className="text-xs font-normal text-secondary-foreground">O copiloto sugere quando houver mensagem do cliente.</span>}
              </button>
              <div role="separator" className="mx-2 my-1 h-px bg-border" />
            </>
          )}
          {prontas.map((p) => (
            <button
              key={p}
              type="button"
              role="menuitem"
              onClick={() => {
                fechar();
                aoEscolher(p);
              }}
              className={ITEM}
            >
              <span className="min-w-0 break-words">{p}</span>
            </button>
          ))}
        </>
      )}
    </MenuDaBarra>
  );
}
