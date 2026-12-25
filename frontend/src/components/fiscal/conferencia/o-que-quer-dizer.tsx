import { Card } from '@/components/ui/card';
import { Selo } from '@/components/ui/lista';
import { TOM_DA_SITUACAO, type Conferencia } from '@/lib/conferencia-fiscal';

/** As duas explicações do fim da tela: cada situação e cada código. Fechadas, para não competir com a lista. */
export function OQueQuerDizer({ situacoes, campos }: Pick<Conferencia, 'situacoes' | 'campos'>) {
  return (
    <div className="space-y-2">
      <Explicacao titulo="O que cada situação quer dizer">
        {situacoes.map((s) =>
          s.chave === 'todos' ? null : (
            <li key={s.chave}>
              <Selo tom={TOM_DA_SITUACAO[s.chave]}>{s.rotulo}</Selo>
              <span className="mt-1 block">{s.dica}</span>
            </li>
          ),
        )}
      </Explicacao>
      <Explicacao titulo="O que é cada código">
        {campos.map((c) => (
          <li key={c.chave}>
            <b className="block">{c.rotulo}</b>
            {c.oQueE}
          </li>
        ))}
      </Explicacao>
    </div>
  );
}

function Explicacao({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <Card className="p-0 text-sm">
      <details>
        <summary className="flex min-h-11 cursor-pointer items-center rounded-lg px-4 py-2 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {titulo}
        </summary>
        <ul className="space-y-3 px-4 pb-4">{children}</ul>
      </details>
    </Card>
  );
}
