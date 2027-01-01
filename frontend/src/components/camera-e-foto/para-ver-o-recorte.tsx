'use client';

import Link from 'next/link';
import { Bloco } from '@/components/conciliacao/quadro';
import { LINK_DE_BOTAO } from '@/components/lucro/pecas';
import { BotaoDaLinha, Dica, Linha, LINHAS } from '@/components/seguranca-alimentos/pecas';
import { Selo } from '@/components/ui/lista';
import type { LigarOCaixa } from '@/lib/caixa-conferido';
import { paraVerORecorte } from '@/lib/recorte-do-caixa';

// CAIXA E CÂMERA › PARA VER O RECORTE DO BALCÃO (OL-8): o que o recorte pede a mais. A conferência do caixa liga sem nada daqui. Quem recusa, antes de
// pedir, é o servidor.

export function ParaVerORecorte({ l, aoTrocarOAviso }: { l: LigarOCaixa; aoTrocarOAviso: () => void }) {
  const temAviso = !!l.ciencia.titulo;
  return (
    <Bloco titulo="Para ver o recorte do balcão">
      <ul className={LINHAS}>
        {paraVerORecorte(l.recorte, temAviso).map((p) => (
          <Linha
            key={p.o}
            titulo={p.titulo}
            detalhe={
              <>
                {p.texto}
                {p.como && <span className="block">{p.como}</span>}
              </>
            }
          >
            <Selo tom={p.pronta ? 'ok' : 'aviso'}>{p.pronta ? 'Pronto' : 'Falta'}</Selo>
            {p.o === 'aviso' && (!p.pronta || p.como) && temAviso && <BotaoDaLinha rotulo="Trocar o aviso" de={p.titulo} aoClicar={aoTrocarOAviso} />}
            {p.o === 'placa' && !p.pronta && (
              <Link href="/dados-da-loja?parte=cameras" className={LINK_DE_BOTAO}>
                Abrir as câmeras
              </Link>
            )}
          </Linha>
        ))}
      </ul>
      <Dica>Sem isso, a conferência funciona igual e mostra só a hora.</Dica>
    </Bloco>
  );
}
