import type { LinhasDoRecibo } from '@/lib/api-conta-do-dia';
import { cn } from '@/lib/utils';

// O RECIBO DA CONTA DO DIA (protótipo `mockups/regem-contratacao-intermitente.html`, aba "Conta do dia", C:212–249): as mesmas
// linhas do PDF, como o servidor manda (V74), na gaveta da loja e na página da pessoa. Sem conta nenhuma aqui.

const TOTAIS = ['Bruto', 'Líquido, no Pix'];

export function ReciboDaConta({ linhas }: { linhas: LinhasDoRecibo }) {
  return (
    <div className="min-w-0 space-y-3 rounded-lg border border-dashed border-input bg-card p-3 text-sm" data-recibo>
      <div className="space-y-1.5">
        <b className="block break-words font-display">{linhas.titulo}</b>
        {linhas.previa && <p className="m-0 break-words rounded-md bg-warn/15 px-2 py-1 text-xs font-semibold">{linhas.previa}</p>}
      </div>
      <dl className="m-0 space-y-1.5">
        {linhas.campos.map((c) => (
          <div key={c.rotulo} className="grid grid-cols-1 gap-x-3 sm:grid-cols-[minmax(0,7rem)_minmax(0,1fr)]">
            <dt className="text-secondary-foreground">{c.rotulo}</dt>
            <dd className="m-0 min-w-0 break-words font-semibold">{c.valor}</dd>
          </div>
        ))}
      </dl>
      <ul className="m-0 list-none space-y-1 rounded-md bg-secondary px-3 py-2">
        {linhas.parcelas.map(([rotulo, valor]) => (
          <li
            key={rotulo}
            className={cn(
              'grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3',
              TOTAIS.includes(rotulo) && 'border-t border-dashed border-input pt-1 font-bold',
            )}
          >
            <span className="min-w-0 break-words">{rotulo}</span>
            <span className="whitespace-nowrap text-right font-mono text-[13px]">{valor}</span>
          </li>
        ))}
      </ul>
      {linhas.fgts && <p className="m-0 break-words text-xs text-secondary-foreground">{linhas.fgts}</p>}
      {linhas.pago && <p className="m-0 break-words">{linhas.pago}</p>}
      {linhas.confirmado && <p className="m-0 break-words font-bold">{linhas.confirmado}</p>}
      <p className="m-0 break-words border-t border-dashed border-input pt-2 text-xs text-secondary-foreground">{linhas.rodape}</p>
    </div>
  );
}
