'use client';

import type { ListaDeCertidoes } from '@/lib/api-governo';
import { SELO_DA_CERTIDAO, diaBr, nomeComLoja, plural, seloDoQueDepende } from '@/lib/governo';
import { Button } from '@/components/ui/button';
import { Selo, texto2, type Tom } from '@/components/ui/lista';

// OS DOIS QUADROS no alto de Vencimentos: o que pede o presidente, na ordem do servidor, e quem depende das certidões. Eles não seguem os
// filtros da lista: o que pede a pessoa continua pedindo enquanto ela procura outra coisa.

function Quadro({ id, titulo, children }: { id: string; titulo: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="min-w-0 rounded-lg border border-border bg-card p-4 text-sm">
      <h3 id={id} className="font-display text-base font-bold">
        {titulo}
      </h3>
      {children}
    </section>
  );
}

/** Uma certidão do quadro: a linha inteira abre a gaveta dela. */
function LinhaDoQuadro({ nome, frase, selo, aoAbrir }: { nome: string; frase: string; selo: { rotulo: string; tom: Tom }; aoAbrir: () => void }) {
  return (
    <li className="py-1">
      <button
        type="button"
        onClick={aoAbrir}
        className="flex min-h-11 w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-2 py-1.5 text-left hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="min-w-0 flex-1 basis-48">
          <b className="block break-words">{nome}</b>
          <span className={`block break-words ${texto2}`}>{frase}</span>
        </span>
        <Selo tom={selo.tom}>{selo.rotulo}</Selo>
      </button>
    </li>
  );
}

const LISTA = '-mx-2 mt-2 divide-y divide-border';

export function QuadrosDasCertidoes({
  l,
  comecando,
  aoAbrir,
  aoEnviar,
  aoVerOCaminho,
  aoMarcar,
  aoTirar,
}: {
  l: ListaDeCertidoes;
  /** Nada foi guardado ainda. */
  comecando: boolean;
  aoAbrir: (id: string) => void;
  aoEnviar: () => void;
  /** "Como tirar a federal": a primeira da lista de quem está começando. */
  aoVerOCaminho: (id: string) => void;
  aoMarcar: () => void;
  aoTirar: (dependencia: ListaDeCertidoes['dependencias'][number]) => void;
}) {
  const federal = l.itens.find((c) => c.tipo === 'federal');
  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
      {comecando ? (
        <Quadro id="gov-comeco" titulo="Nenhuma certidão guardada ainda">
          <p className={`mt-1 ${texto2}`}>
            Comece pelas três que valem para a empresa toda: a federal, a trabalhista e a do FGTS. Tire no site oficial e mande o PDF; o Regem lê o CNPJ e a validade.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" onClick={aoEnviar}>
              Enviar a primeira certidão
            </Button>
            {federal && (
              <Button type="button" variant="outline" onClick={() => aoVerOCaminho(federal.id)}>
                Como tirar a federal
              </Button>
            )}
          </div>
        </Quadro>
      ) : (
        <Quadro id="gov-pede" titulo="O que pede você">
          <p className={texto2}>{l.pedeVoce.length ? `${plural(l.pedeVoce.length, 'certidão pede', 'certidões pedem')} algo seu, na ordem.` : 'Nada pede você agora.'}</p>
          {l.pedeVoce.length > 0 && (
            <ol className={LISTA}>
              {l.pedeVoce.map((p) => (
                <LinhaDoQuadro key={p.id} nome={nomeComLoja(p)} frase={p.frase} selo={SELO_DA_CERTIDAO[p.situacao]} aoAbrir={() => aoAbrir(p.id)} />
              ))}
            </ol>
          )}
        </Quadro>
      )}
      <Quadro id="gov-depende" titulo="Quem depende das certidões">
        {l.dependencias.length === 0 && (
          <p className={texto2}>Ninguém marcado. O banco ou um contrato pediu uma certidão valendo numa data? Marque aqui: ela fica sempre em dia até lá, e o aviso sai mais cedo.</p>
        )}
        {l.dependencias.map((d) => (
          <div key={d.id} className="mt-2 border-t border-border pt-2 first:mt-0 first:border-t-0 first:pt-0">
            <div className="flex flex-wrap items-start gap-2">
              <p className="min-w-0 flex-1 basis-48">
                <b className="block break-words">{d.nome}</b>
                <span className={`block ${texto2}`}>
                  {plural(d.itens.length, 'certidão', 'certidões')} valendo em {diaBr(d.ate)}. Marcado em {diaBr(d.marcadaEm)}
                  {d.marcadaPor ? ` por ${d.marcadaPor}` : ''}.
                </span>
              </p>
              <Button type="button" variant="outline" size="sm" onClick={() => aoTirar(d)} aria-label={`Não depende mais: ${d.nome}`}>
                Não depende mais
              </Button>
            </div>
            <ol className={LISTA}>
              {d.itens.map((i) => (
                <LinhaDoQuadro key={i.certidaoId} nome={nomeComLoja(i)} frase={i.frase} selo={seloDoQueDepende(i.situacao, d.ate)} aoAbrir={() => aoAbrir(i.certidaoId)} />
              ))}
            </ol>
          </div>
        ))}
        <Button type="button" variant="outline" size="sm" className="mt-3" onClick={aoMarcar}>
          Marcar quem depende
        </Button>
      </Quadro>
    </div>
  );
}
