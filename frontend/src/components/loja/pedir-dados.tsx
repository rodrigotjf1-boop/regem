import { Fragment } from 'react';
import type { OndePedir } from '@/lib/pedir-dados';

/** Os caminhos que a loja escolheu, um ao lado do outro: "WhatsApp da loja ou contato@loja". O texto e a cor são de quem usa. */
export function CaminhosDosDados({ onde, classe }: { onde: readonly OndePedir[]; classe?: string }) {
  return (
    <>
      {onde.map((o, i) => (
        <Fragment key={o.href}>
          {i > 0 && ' ou '}
          <a className={classe} href={o.href} target="_blank" rel="noopener noreferrer" style={{ overflowWrap: 'anywhere' }}>
            {o.rotulo}
          </a>
        </Fragment>
      ))}
    </>
  );
}
