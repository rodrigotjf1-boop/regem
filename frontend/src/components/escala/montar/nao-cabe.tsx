'use client';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Selo, texto2 } from '@/components/ui/lista';
import { Faixa, Secao } from '@/components/convocacao/pecas';
import { periodo } from '@/lib/regras-da-escala';
import type { Montagem, NaoCabe, RegraQueTrava } from '@/lib/escala-montagem';
import { QuemFicouDeFora } from './quem-ficou-de-fora';

// NÃO CABE DO JEITO QUE ESTÁ (EC-6; protótipo, "Prévia e publicar"): as regras que não cabem juntas, a parte da lei que entra na
// conta e as saídas. A lei não se desliga; a regra é da loja, então quem decide é a pessoa.

export function NaoCabeNaEscala({
  m,
  naoCabe,
  ocupado,
  aoVoltar,
  aoVirarPreferencia,
}: {
  m: Montagem;
  naoCabe: NaoCabe;
  ocupado: boolean;
  aoVoltar: () => void;
  aoVirarPreferencia: (r: RegraQueTrava) => void;
}) {
  const saidas = naoCabe.conflito.filter((r) => r.podeSerPreferencia && r.versao);
  const algumaBasta = saidas.some((r) => r.solta);
  return (
    <Card className="space-y-5 p-4 sm:p-5">
      <div className="space-y-2">
        <h2 className="font-display text-xl font-bold">Não cabe do jeito que está</h2>
        <Faixa tom="critico" titulo={`Nenhuma escala de ${periodo(m.de, m.ate)} cumpre todas as regras obrigatórias juntas.`} alerta>
          Nada foi gravado.
        </Faixa>
      </div>

      <Secao id="nao-cabe-trava" titulo="O que trava">
        {naoCabe.conflito.length === 0 ? (
          <p className="text-sm">O que trava não é uma regra da loja: são os turnos que já estão na escala, ou as férias, junto com a lei. Mude o período ou as pessoas.</p>
        ) : (
          <ul className="space-y-2">
            {naoCabe.conflito.map((r) => (
              <li key={r.regraId} className="min-w-0 rounded-lg border border-border p-3 text-sm">
                {r.frase && <p className="break-words font-semibold">&quot;{r.frase}&quot;</p>}
                <p className="break-words">
                  <b>{r.nomeDoTipo}</b> · {r.resumo}
                </p>
                {r.solta && naoCabe.conflito.length > 1 && (
                  <p className="mt-1">
                    <Selo tom="info" quebrar>
                      sem esta regra, cabe
                    </Selo>
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
        {naoCabe.lei.length > 0 && (
          <p className="break-words text-sm">
            {naoCabe.conflito.length ? 'Junto com a lei e os postos da loja: ' : 'A parte fixa que entra na conta: '}
            <b>{naoCabe.lei.join('; ')}</b>.
          </p>
        )}
        {!naoCabe.exato && <p className={`text-sm ${texto2}`}>O tempo acabou antes de provar que é só isto: pode haver regra a mais nesta lista.</p>}
      </Secao>

      <Secao id="nao-cabe-saidas" titulo="Saídas">
        <p className="text-sm">A lei não se desliga. As saídas mexem na sua regra ou trazem alguém de fora.</p>
        <ul className="space-y-2">
          {saidas.map((r) => (
            <li key={r.regraId} className="flex min-w-0 flex-wrap items-center gap-3 rounded-lg border border-border p-3 text-sm">
              <div className="min-w-0 flex-1 basis-56">
                <p className="break-words font-semibold">Deixar &quot;{r.nomeDoTipo}&quot; como preferência</p>
                <p className="break-words">
                  {r.resumo}. O Regem cumpre quando der e mostra os dias em que não deu.
                  {!r.solta && algumaBasta ? ' Sozinha, esta mudança pode não bastar.' : ''}
                </p>
              </div>
              <Button type="button" size="sm" className="h-auto min-h-11 whitespace-normal" disabled={ocupado} onClick={() => aoVirarPreferencia(r)}>
                {ocupado ? 'Montando…' : 'Ajustar e montar'}
              </Button>
            </li>
          ))}
          <li className="flex min-w-0 flex-wrap items-center gap-3 rounded-lg border border-border p-3 text-sm">
            <div className="min-w-0 flex-1 basis-56">
              <p className="font-semibold">Mudar as regras, o período ou as pessoas</p>
              <p>Volta para a montagem com o mesmo período e as mesmas pessoas.</p>
            </div>
            <Button type="button" size="sm" variant="outline" disabled={ocupado} onClick={aoVoltar}>
              Voltar e mudar
            </Button>
          </li>
        </ul>
      </Secao>
      {naoCabe.fora.length > 0 && (
        <Faixa tom="info" titulo="Quem já estava de fora:">
          <QuemFicouDeFora fora={naoCabe.fora} />
        </Faixa>
      )}
    </Card>
  );
}
