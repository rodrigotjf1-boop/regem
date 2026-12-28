import type { LinhaDaCorrecao } from '@/lib/pacote-contador';
import { texto2 } from '@/components/ui/lista';

// O QUE MUDOU DEPOIS DO ENVIO, com o antes e o depois lado a lado: a mesma peça na gaveta da parte, no diálogo da correção, no mês já mandado e na página do escritório.

export function Mudancas({ linhas, agora = 'Agora' }: { linhas: readonly LinhaDaCorrecao[]; /** "Depois", no que já ficou para trás. */ agora?: string }) {
  return (
    <ul className="space-y-3">
      {linhas.map((x, i) => (
        <li key={i} className="min-w-0 space-y-1 rounded-md border border-border p-3 text-sm">
          <p className="break-words font-semibold">{x.oQue}</p>
          <dl className="grid grid-cols-2 gap-x-3">
            <div className="min-w-0">
              <dt className={`text-xs font-bold ${texto2}`}>Antes</dt>
              <dd className="break-words">{x.antes ?? 'Não estava no pacote'}</dd>
            </div>
            <div className="min-w-0">
              <dt className={`text-xs font-bold ${texto2}`}>{agora}</dt>
              <dd className="break-words font-semibold">{x.depois ?? 'Não está mais'}</dd>
            </div>
          </dl>
          {x.efeito && <p className={`break-words text-xs ${texto2}`}>{x.efeito}</p>}
        </li>
      ))}
    </ul>
  );
}
