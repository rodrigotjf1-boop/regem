import { hora } from '@/lib/atendimento';
import type { MarcoDaCor } from '@/lib/triagem';
import { SeloDoNivel } from './selo-do-nivel';

/**
 * O HISTÓRICO DA COR do caso (TR-11): o que o próprio caso guarda — a chegada, cada sinal que chegou com o caso já aberto (com a
 * hora e o nível mínimo que ele pede), a mudança de nível (a volta para a fila ou a mudança à mão, com quem e o motivo), cada
 * subida pela espera com a hora em que o alvo venceu e o aviso ao gerente.
 */
export function HistoricoDaCor({ historico }: { historico: MarcoDaCor[] }) {
  if (!historico.length) return null;
  return (
    <section aria-labelledby="historico-da-cor" className="space-y-2 rounded-lg border border-border bg-card p-3">
      <h4 id="historico-da-cor" className="font-display text-sm font-bold">
        Histórico da cor
      </h4>
      <ol className="space-y-1.5 text-sm">
        {historico.map((h, i) => (
          <li key={`${h.tipo}-${h.em}-${i}`} className="flex min-w-0 gap-2">
            <span className="shrink-0 font-mono text-xs text-secondary-foreground">{hora(h.em)}</span>
            <span className="min-w-0 break-words">
              {h.tipo === 'sinal' && h.para ? (
                <>
                  Sinal: {h.texto} — pede no mínimo <SeloDoNivel nivel={h.para} tamanho="mini" />
                </>
              ) : h.de && h.para ? (
                <>
                  {h.tipo === 'manual' ? 'Mudou' : 'Subiu'} de <SeloDoNivel nivel={h.de} tamanho="mini" /> para{' '}
                  <SeloDoNivel nivel={h.para} tamanho="mini" /> — {h.texto}
                </>
              ) : h.para ? (
                <>
                  {h.tipo === 'aviso' ? 'Em' : 'Entrou em'} <SeloDoNivel nivel={h.para} tamanho="mini" /> — {h.texto}
                </>
              ) : (
                h.texto
              )}
            </span>
          </li>
        ))}
      </ol>
      <p className="text-xs text-secondary-foreground">A mudança à mão também fica na auditoria, com quem mudou e o motivo.</p>
    </section>
  );
}
