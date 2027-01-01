'use client';

import { useEffect, useState } from 'react';
import { fotoNaTela } from '@/lib/api-cozinha';
import { Quadro } from './pedido-de-medida';

// A FOTO CERTA QUE A GERENTE OU O PRESIDENTE MANDOU (OL-10): o "Ver a foto" do aviso no rodapé. O que conferir vem escrito embaixo, e continua valendo
// quando a foto não abre. O "Ciente" é o de todo aviso, e some se outra tela já o deu.

export function FotoCertaNoKds({ titulo, detalhe, foto, fechar, ciente }: { titulo: string; detalhe: string; foto: string; fechar: () => void; ciente?: () => void }) {
  const [naoAbriu, setNaoAbriu] = useState(false);
  // Ao fechar, o foco volta a quem abriu o quadro.
  useEffect(() => {
    const quem = document.activeElement;
    return () => {
      setTimeout(() => {
        if (quem instanceof HTMLElement && quem.isConnected) quem.focus({ preventScroll: true });
      }, 0);
    };
  }, []);
  return (
    <Quadro
      titulo={titulo}
      classe="k-foto-certa"
      pe={
        <>
          <button type="button" className="k-bt" onClick={fechar}>
            Fechar
          </button>
          {ciente && (
            <button type="button" className="k-bt pri" onClick={ciente}>
              Ciente
            </button>
          )}
        </>
      }
    >
      <div className="k-dcorpo">
        {naoAbriu ? (
          <p role="status">A foto não abriu agora. Confira pelo texto.</p>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={fotoNaTela(foto)} alt={titulo} onError={() => setNaoAbriu(true)} />
        )}
        {detalhe && <p className="diz">{detalhe}</p>}
      </div>
    </Quadro>
  );
}
