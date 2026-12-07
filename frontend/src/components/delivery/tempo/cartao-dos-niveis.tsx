import { Card } from '@/components/ui/card';
import { Selo, texto2 } from '@/components/ui/lista';
import { estadoDosNiveis, progressoDaMedida, unidadeDaMedida, type Medida } from '@/lib/tempo-estimado';

/**
 * "O que o Regem já aprendeu desta loja" (protótipo `regem-tempo-estimado`, aba Ajustes): os seis níveis, cada um pronto ou
 * aprendendo com o que tem, o que precisa e o que falta — das medidas que a rotina das segundas grava (`tempo_loja_aprendizado`).
 */
export function CartaoDosNiveis({ medidas }: { medidas: readonly Medida[] }) {
  const niveis = estadoDosNiveis(medidas);
  const prontas = niveis.filter((n) => n.pronta).length;
  return (
    <Card className="overflow-hidden p-0" id="tempo-niveis">
      <section aria-labelledby="tempo-niveis-titulo">
        <div className="border-b border-border px-4 py-3">
          <h3 id="tempo-niveis-titulo" tabIndex={-1} className="font-display text-base font-bold outline-none">
            O que o Regem já aprendeu desta loja
          </h3>
          <p className={`text-xs ${texto2}`}>
            {prontas} de {niveis.length} prontas · cada análise começa quando os dados desta loja bastam; antes, vale a anterior
          </p>
        </div>
        <ol>
          {niveis.map((n) => (
            <li key={n.nivel} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 border-b border-border px-4 py-3 md:grid-cols-[auto_minmax(0,1fr)_minmax(0,16rem)]">
              <span
                aria-hidden="true"
                className={`grid h-7 w-7 place-items-center rounded-full font-mono text-sm font-bold ${n.pronta ? 'bg-ok/15 text-foreground' : 'bg-secondary'}`}
              >
                {n.nivel}
              </span>
              <div className="min-w-0">
                <b className="text-sm">
                  {n.nivel} · {n.nome}
                </b>
                <span className={`block text-xs ${texto2}`}>Precisa de: {n.precisa}.</span>
                <span className="block text-xs">{n.faz}</span>
              </div>
              <div className="col-span-2 min-w-0 md:col-span-1">
                {n.pronta ? (
                  <Selo tom="ok">✓ pronta</Selo>
                ) : (
                  <div className="space-y-1">
                    <Selo tom="info">aprendendo</Selo>
                    {n.medida && n.medida.precisa > 0 && (
                      <>
                        <div
                          className="h-2 w-full overflow-hidden rounded-full bg-secondary"
                          role="progressbar"
                          aria-label={`${n.nome}: ${n.medida.tem} de ${n.medida.precisa} ${unidadeDaMedida(n.medida)}`}
                          aria-valuemin={0}
                          aria-valuemax={n.medida.precisa}
                          aria-valuenow={Math.min(n.medida.tem, n.medida.precisa)}
                        >
                          <i className="block h-full rounded-full bg-info" style={{ width: `${progressoDaMedida(n.medida)}%` }} />
                        </div>
                        <span className={`block text-xs ${texto2}`}>
                          <b className="font-mono">
                            {n.medida.tem} de {n.medida.precisa}
                          </b>{' '}
                          {unidadeDaMedida(n.medida)}
                          {n.medida.falta ? ` · ${n.medida.falta}` : ''}
                        </span>
                      </>
                    )}
                    {n.chave === 'chuva' && (
                      <span className={`block text-xs ${texto2}`}>
                        Pelo botão “Está chovendo” do painel. Até lá vale o extra do ajuste abaixo.
                      </span>
                    )}
                  </div>
                )}
              </div>
            </li>
          ))}
        </ol>
        <p className={`px-4 py-3 text-xs ${texto2}`}>
          Refeito toda segunda às 5h com as 8 semanas mais recentes; a loja que muda reaprende sozinha. Nenhuma loja usa dado de outra.
        </p>
      </section>
    </Card>
  );
}
