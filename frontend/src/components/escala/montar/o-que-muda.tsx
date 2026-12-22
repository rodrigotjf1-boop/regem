'use client';

import { Button } from '@/components/ui/button';
import { Selo } from '@/components/ui/lista';
import { Faixa } from '@/components/convocacao/pecas';
import { diaCurto, type ContasDaMudanca, type ModoDaMontagem, type PreviaDaMontagem } from '@/lib/escala-montagem';

// QUANTO A ESCALA QUE JÁ EXISTE MUDA (fase E3, EC-7; protótipo, "Mudou alguma coisa"): a menor mudança primeiro; a troca que cumpre a
// preferência, mexendo em mais gente, só quando a loja pede para ver.

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

export function OQueMudaNaEscala({
  previa,
  contas,
  ocupado,
  verTroca,
  aoMontar,
}: {
  previa: PreviaDaMontagem;
  contas: ContasDaMudanca;
  ocupado: boolean;
  verTroca: () => void;
  aoMontar: (modo: ModoDaMontagem) => void;
}) {
  const preferencias = previa.regras.filter((r) => r.forca === 'preferencia' && !r.semConferencia && !r.cumprida);
  const troca = `${plural(contas.pessoas, 'pessoa muda', 'pessoas mudam')}, em ${plural(contas.dias, 'dia', 'dias')}`;
  const naHora = contas.emCimaDaHora > 0 && (
    <p>
      {plural(contas.emCimaDaHora, 'mudança cai', 'mudanças caem')} em cima da hora, até {diaCurto(previa.perto)}.
    </p>
  );
  return (
    <div className="space-y-2" data-muda={contas.dias}>
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1 basis-64">
          {contas.dias === 0 ? (
            <Faixa tom="ok" titulo="Nada precisa mudar.">
              A escala que já existe fica como está.
            </Faixa>
          ) : previa.modo === 'menor_mudanca' ? (
            <Faixa tom="info" titulo={`A menor mudança que resolve: ${troca}.`}>
              O resto da escala fica como está. {naHora}
            </Faixa>
          ) : previa.modo === 'preferencias' ? (
            <Faixa tom="aviso" titulo={`Cumprindo também as preferências: ${troca}.`}>
              {preferencias.length > 0 && <p>Nem assim todas cabem: cumprir a que falta quebraria a lei ou outra regra, ou deixaria um turno sem gente.</p>}
              {naHora}
            </Faixa>
          ) : (
            <Faixa tom="aviso" titulo={`Refazendo do zero: ${troca}.`}>
              {naHora}
            </Faixa>
          )}
        </div>
        {contas.dias > 0 && (
          <Button type="button" size="sm" variant="outline" onClick={verTroca}>
            Ver quem muda
          </Button>
        )}
        {previa.modo !== 'menor_mudanca' && (
          <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal" disabled={ocupado} onClick={() => aoMontar('menor_mudanca')}>
            Voltar à menor mudança
          </Button>
        )}
      </div>
      {previa.modo === 'menor_mudanca' && preferencias.length > 0 && (
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2" role="group" aria-label={`${plural(preferencias.length, 'preferência não cumprida', 'preferências não cumpridas')}: o que fazer`}>
          <div className="min-w-0 space-y-1 rounded-lg border-2 border-ok p-3 text-sm">
            <p className="flex flex-wrap items-center gap-2 font-semibold">
              {contas.dias === 0 ? 'Deixar como está' : 'Só a menor mudança'} <Selo tom="ok">recomendado</Selo>
            </p>
            <p className="break-words">
              A lei e as regras obrigatórias valem. {preferencias.length === 1 ? 'A preferência fica' : `As ${preferencias.length} preferências ficam`} sem cumprir desta vez.
            </p>
          </div>
          <div className="min-w-0 space-y-2 rounded-lg border border-border p-3 text-sm">
            <p className="font-semibold">{preferencias.length === 1 ? 'Cumprir a preferência' : 'Cumprir as preferências'}</p>
            <ul className="list-disc space-y-0.5 pl-5">
              {preferencias.slice(0, 3).map((r) => (
                <li key={r.regraId} className="break-words">
                  {r.resumo}
                </li>
              ))}
              {preferencias.length > 3 && <li>e mais {preferencias.length - 3}</li>}
            </ul>
            <p className="break-words">Mexe em mais gente. O Regem monta outra prévia e mostra quem muda antes de você decidir.</p>
            <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal" disabled={ocupado} onClick={() => aoMontar('preferencias')}>
              Ver a troca que cumpre
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
