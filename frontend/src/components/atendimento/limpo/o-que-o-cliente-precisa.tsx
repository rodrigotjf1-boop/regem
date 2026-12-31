import { ResumoDoRobo, resumoCurto } from '@/components/atendimento/resumo-do-robo';
import type { CasoDaFila } from '@/lib/atendimento';

/** O resumo do robô, com o texto inteiro a um toque; sem resumo, o que chegou escrito no caso. */
export function OQueOClientePrecisa({ caso: c }: { caso: CasoDaFila }) {
  if (c.detalhe?.robo && resumoCurto(c.detalhe.robo)) {
    return (
      <div className="min-w-0">
        <ResumoDoRobo robo={c.detalhe.robo} />
        {c.mensagem && (
          <details className="mt-1 text-sm">
            <summary className="cursor-pointer py-2.5 text-sm font-semibold text-secondary-foreground">Ver tudo o que o robô anotou</summary>
            <p className="whitespace-pre-line break-words">{c.mensagem}</p>
          </details>
        )}
      </div>
    );
  }
  if (c.tipo === 'chat') return null; // a mensagem dele é a própria conversa
  return (
    <section className="min-w-0 rounded-lg border border-border bg-secondary/40 p-3">
      <h4 className="mb-1 font-display text-sm font-bold">O que o cliente precisa</h4>
      {c.mensagem ? <p className="whitespace-pre-line break-words text-sm">{c.mensagem}</p> : <p className="text-sm text-secondary-foreground">O caso chegou sem descrição.</p>}
    </section>
  );
}
