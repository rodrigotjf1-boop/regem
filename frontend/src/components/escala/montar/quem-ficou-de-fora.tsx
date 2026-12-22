import type { ForaDaMontagem } from '@/lib/escala-montagem';

/** Quem não pôde ser escalado, com os motivos do servidor. */
export function QuemFicouDeFora({ fora }: { fora: ForaDaMontagem[] }) {
  return (
    <ul className="mt-1 list-disc space-y-0.5 pl-5">
      {fora.map((f) => (
        <li key={f.p} className="break-words">
          <b>{f.nome}</b>
          {f.inteiro ? '' : ' (em alguns dias)'}: {f.motivos.join(' ')}
        </li>
      ))}
    </ul>
  );
}
