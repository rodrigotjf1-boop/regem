import type { AvisoDoPlastico } from '@/lib/compras-prontas';
import { Faixa } from '@/components/fiscal/conferencia/faixa';

/** O plástico que a lei da cidade ou do estado não deixa entregar ao cliente. Avisa antes de pedir, e não trava: quem decide é a pessoa. */
export function FaixaDoPlastico({ aviso }: { aviso: AvisoDoPlastico }) {
  return (
    <Faixa tom="aviso" titulo={aviso.titulo}>
      {aviso.partes.map((p) => (
        <span key={`${p.norma} ${p.itens}`} className="mt-1 block break-words">
          <b>{p.itens}</b> {p.regra}{' '}
          {p.url ? (
            <a href={p.url} target="_blank" rel="noopener noreferrer" className="rounded underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {p.norma}
              <span className="sr-only"> (abre em outra aba)</span>
            </a>
          ) : (
            p.norma
          )}
        </span>
      ))}
    </Faixa>
  );
}
