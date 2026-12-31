'use client';

import { Smile } from 'lucide-react';
import { MenuDaBarra } from './menu-da-barra';

const EMOJIS = [
  ['🙂', 'Sorriso'],
  ['😊', 'Sorriso com carinho'],
  ['😉', 'Piscada'],
  ['🤝', 'Combinado'],
  ['👍', 'Joia'],
  ['💛', 'Coração'],
  ['🙏', 'Obrigado'],
  ['🍔', 'Hambúrguer'],
  ['🍟', 'Batata frita'],
  ['🛵', 'Entrega'],
] as const;

/** 🙂 na barra de escrever: o emoji entra onde está o cursor. Some no celular pequeno, onde o teclado já tem os dele. */
export function Emojis({ aoEscolher }: { aoEscolher: (emoji: string) => void }) {
  return (
    <MenuDaBarra rotulo="Inserir emoji" icone={<Smile className="h-5 w-5" aria-hidden="true" />} className="hidden min-[401px]:grid" classeDoMenu="grid grid-cols-5">
      {(fechar) =>
        EMOJIS.map(([emoji, nome]) => (
          <button
            key={emoji}
            type="button"
            role="menuitem"
            aria-label={nome}
            title={nome}
            onClick={() => {
              fechar();
              aoEscolher(emoji);
            }}
            className="grid h-11 w-11 place-items-center rounded-md text-xl hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <span aria-hidden="true">{emoji}</span>
          </button>
        ))
      }
    </MenuDaBarra>
  );
}
