import { hora, type CasoDaFila } from '@/lib/atendimento';

/** O que aconteceu com o caso, com a hora. */
export function HistoricoDoCaso({ caso: c, eu }: { caso: CasoDaFila; eu: string | null }) {
  const marcos = [
    { chave: 'chegou', em: c.criadoEm, texto: 'chegou o caso' },
    c.pegoEm && c.responsavelId && { chave: 'pegou', em: c.pegoEm, texto: `com ${c.responsavelId === eu ? 'você' : c.responsavelNome ?? 'alguém'}` },
    c.aguardandoDesde && { chave: 'aguardando', em: c.aguardandoDesde, texto: 'aguardando o cliente' },
    c.resolvidoEm && {
      chave: 'resolvido',
      em: c.resolvidoEm,
      texto: `resolvido${c.resolvidoPorNome ? ` por ${c.resolvidoPorNome}` : ''}${c.decisao ? ` (cancelamento ${c.decisao})` : ''}`,
    },
  ].filter((m): m is { chave: string; em: string; texto: string } => !!m);
  return (
    <section aria-label="Histórico do caso" className="text-sm">
      <h4 className="mb-1 font-display text-sm font-bold">Histórico do caso</h4>
      <ol className="space-y-0.5 text-secondary-foreground">
        {marcos.map((m) => (
          <li key={m.chave} className="break-words">
            <span className="font-mono">{hora(m.em)}</span> · {m.texto}
          </li>
        ))}
      </ol>
    </section>
  );
}
