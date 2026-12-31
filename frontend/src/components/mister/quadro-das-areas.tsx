'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api, handleApiError } from '@/lib/api';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Selo, SituacoesContadas, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { semPartirValor } from '@/lib/gorjeta';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { cargaComContinuacao } from '@/lib/leitura-mais-nova';
import { instanteEscrito } from '@/lib/para-voce';
import { FILTROS_DAS_AREAS, ROTULO_DA_AREA, lerQuadro, linhaDeBaixo, oQueQuerDizerEmDia, responderAte, type AreaDoQuadro, type QuadroDasAreas } from '@/lib/quadro-das-areas';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';

// MISTER › PARA VOCÊ — O QUADRO DAS ÁREAS DA LOJA (PV2a; protótipo `mockups/regem-mister-para-voce.html`): cada área com o que ela pede, o
// número da tela dela e a próxima data. Lê sozinho, depois da lista, com o seu carregando e o seu erro: o quadro que falha não leva a
// lista junto. "Sem dado" e "não consegui ler" nunca aparecem como "Em dia".

const DE_QUANTO_EM_QUANTO_MS = 5 * 60_000;
const rota = (loja: string, area = '') => {
  const q = new URLSearchParams({ ...(loja ? { loja } : {}), ...(area ? { area } : {}) }).toString();
  return `/mister/para-voce/areas${q ? `?${q}` : ''}`;
};

export function QuadroDasAreasDaLoja({
  presidente,
  loja,
  variasLojas,
  vez,
  aoAbrirCartao,
}: {
  presidente: boolean;
  /** A loja escolhida no filtro da lista; vazio = todas as da pessoa. */
  loja: string;
  variasLojas: boolean;
  /** Muda quando a pessoa responde algo na lista: o quadro relê. */
  vez: number;
  aoAbrirCartao: (id: string) => void;
}) {
  // O que foi lido vai guardado com a loja que o trouxe: o quadro de uma loja nunca aparece sob o nome de outra (V64).
  const [lido, setLido] = useState<{ loja: string; dado: QuadroDasAreas } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [semAcesso, setSemAcesso] = useState(false);
  const [lendo, setLendo] = useState(false);
  const [relendo, setRelendo] = useState<string | null>(null);
  const [filtro, setFiltro] = useState(-1);
  const [aberta, setAberta] = useState<string | null>(null);
  const leitura = useRef(cargaComContinuacao()).current;
  const lojaAgora = useRef(loja);
  lojaAgora.current = loja;

  const ler = useCallback(async () => {
    const pedida = lojaAgora.current;
    setLendo(true);
    await leitura.carregar(
      async () => semPartirValor(lerQuadro(await api.get(rota(pedida)))),
      (dado) => {
        setLido({ loja: pedida, dado });
        setErro(null);
      },
      (e) => {
        setErro(pedida);
        if (e instanceof ApiError && (e.status === 403 || e.status === 404)) setSemAcesso(true);
      },
      () => setLendo(false),
    );
  }, [leitura]);

  useEffect(() => {
    void ler();
  }, [loja, vez, ler]);
  useEffect(() => {
    const parar = lerComAbaVisivel(() => void ler(), DE_QUANTO_EM_QUANTO_MS);
    return () => {
      parar();
      leitura.invalidar();
    };
  }, [ler, leitura]);

  /** "Tentar de novo" de uma área só: troca a linha dela, sem mexer nas outras. A leitura inteira que chegar no meio vale mais. */
  const lerDeNovo = async (area: string) => {
    if (relendo) return;
    setRelendo(area);
    await leitura.continuar(
      async () => semPartirValor(lerQuadro(await api.get(rota(lojaAgora.current, area)))),
      (dado) => {
        const nova = dado.areas.find((a) => a.area === area);
        if (nova) setLido((l) => (l ? { ...l, dado: { ...l.dado, areas: l.dado.areas.map((a) => (a.area === area ? nova : a)) } } : l));
        if (nova?.situacao === 'nao_li') toast.info(`${area} ainda não respondeu. Tente daqui a pouco.`);
      },
      (e) => toast.error(handleApiError(e, 'Não consegui ler agora.')),
    );
    setRelendo(null);
  };

  if (semAcesso) return null;
  const dado = lido?.loja === loja ? lido.dado : null;
  const areas = dado?.areas ?? [];
  const naTela = filtro < 0 ? areas : areas.filter((a) => FILTROS_DAS_AREAS[filtro].tem(a.situacao));
  const daGaveta = areas.find((a) => a.area === aberta) ?? null;

  return (
    <Card className="space-y-4 p-4 sm:p-5" role="region" aria-labelledby="t-areas">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-72">
          <h2 id="t-areas" tabIndex={-1} className="font-display text-xl font-bold outline-none">
            {!dado ? 'As áreas da loja' : presidente ? `As ${areas.length} áreas da loja` : `As ${areas.length} áreas da loja que são com você`}
          </h2>
          {dado && (variasLojas || !presidente) && (
            <p className="mt-1 break-words text-sm">
              <b>{dado.loja ? dado.loja.nome : 'Todas as lojas juntas'}</b>
            </p>
          )}
          <p className={`mt-1 max-w-3xl text-sm ${texto2}`}>
            &quot;Em dia&quot; quer dizer que o Regem não achou nada pendente no que leu{dado ? ` ${instanteEscrito(dado.lidoEm)}` : ''}. Não é atestado: quem diz que a loja está regular é o
            documento.
          </p>
        </div>
        {dado && (
          <Button type="button" variant="outline" disabled={lendo} onClick={() => void ler()}>
            {lendo ? 'Lendo…' : 'Ler de novo'}
          </Button>
        )}
      </div>

      {!dado && erro === loja ? (
        <div className="rounded-lg border border-border p-6 text-center text-sm" role="alert">
          <p className="font-display text-base font-bold">Não consegui ler as áreas agora.</p>
          <p className={`mx-auto mt-1 max-w-xl ${texto2}`}>Isso não quer dizer que está tudo em dia. O que espera por você continua na lista de cima.</p>
          <Button type="button" variant="outline" className="mt-3" disabled={lendo} onClick={() => void ler()}>
            Tentar de novo
          </Button>
        </div>
      ) : !dado ? (
        <div aria-busy="true" aria-label="Lendo as áreas da loja">
          <SkeletonList rows={3} />
        </div>
      ) : (
        <>
          {erro === loja && (
            <p className="rounded-md bg-warn/10 px-3 py-2 text-sm" role="status">
              Não consegui atualizar as áreas agora. O que você vê é de {instanteEscrito(dado.lidoEm)}.
            </p>
          )}
          <SituacoesContadas
            nome="Filtrar as áreas"
            todas={{ rotulo: 'Todas', n: areas.length }}
            opcoes={FILTROS_DAS_AREAS.map((f) => ({ rotulo: f.rotulo, tom: f.tom, n: areas.filter((a) => f.tem(a.situacao)).length }))}
            valor={filtro}
            aoMudar={setFiltro}
          />
          {naTela.length === 0 ? (
            <p className={`rounded-lg border border-dashed border-border p-6 text-center text-sm ${texto2}`}>Nenhuma área nesta situação agora.</p>
          ) : (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-3" aria-label="Áreas da loja">
              {naTela.map((a) => (
                <CartaoDaArea key={a.area} a={a} relendo={relendo === a.area} ocupado={!!relendo || lendo} aoAbrir={() => setAberta(a.area)} aoLerDeNovo={() => void lerDeNovo(a.area)} />
              ))}
            </ul>
          )}
        </>
      )}

      {daGaveta && dado && (
        <GavetaDaArea
          a={daGaveta}
          lidoEm={dado.lidoEm}
          relendo={relendo === daGaveta.area}
          ocupado={!!relendo || lendo}
          aoLerDeNovo={() => void lerDeNovo(daGaveta.area)}
          aoAbrirCartao={(id) => {
            setAberta(null);
            aoAbrirCartao(id);
          }}
          aoFechar={() => setAberta(null)}
        />
      )}
    </Card>
  );
}

function CartaoDaArea({ a, relendo, ocupado, aoAbrir, aoLerDeNovo }: { a: AreaDoQuadro; relendo: boolean; ocupado: boolean; aoAbrir: () => void; aoLerDeNovo: () => void }) {
  const r = ROTULO_DA_AREA[a.situacao];
  return (
    <li data-area={a.area} data-situacao={a.situacao} className="flex min-w-0 flex-col gap-2">
      <button
        type="button"
        onClick={aoAbrir}
        className={cn(
          'flex w-full min-w-0 flex-1 flex-col items-start gap-1 rounded-lg border bg-card p-3 text-left hover:border-secondary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          a.situacao === 'pede' ? 'border-warn' : a.situacao === 'ok' ? 'border-border' : 'border-dashed border-input',
        )}
      >
        <Selo tom={r.tom}>{r.texto}</Selo>
        <span className="max-w-full break-words font-display text-base font-bold">{a.area}</span>
        <span className="max-w-full break-words text-sm">{a.numero}</span>
        <span className={`max-w-full break-words text-sm ${texto2}`}>{linhaDeBaixo(a)}</span>
      </button>
      {a.situacao === 'nao_li' && (
        <Button type="button" variant="outline" className="w-full" disabled={ocupado} aria-label={`Tentar de novo: ${a.area}`} onClick={aoLerDeNovo}>
          {relendo ? 'Lendo…' : 'Tentar de novo'}
        </Button>
      )}
    </li>
  );
}

/** O endereço que volta ao próprio Mister abre inteiro: a parte pedida no link só é lida quando a página nasce. */
function IrPara({ href, principal, children }: { href: string; principal: boolean; children: React.ReactNode }) {
  const classe = cn(buttonVariants({ variant: principal ? 'default' : 'outline' }), 'h-auto min-h-11 whitespace-normal py-2 text-center');
  return href.startsWith('/mister') ? (
    <a href={href} className={classe}>
      {children}
    </a>
  ) : (
    <Link href={href} className={classe}>
      {children}
    </Link>
  );
}

function GavetaDaArea({
  a,
  lidoEm,
  relendo,
  ocupado,
  aoLerDeNovo,
  aoAbrirCartao,
  aoFechar,
}: {
  a: AreaDoQuadro;
  lidoEm: string;
  relendo: boolean;
  ocupado: boolean;
  aoLerDeNovo: () => void;
  aoAbrirCartao: (id: string) => void;
  aoFechar: () => void;
}) {
  const r = ROTULO_DA_AREA[a.situacao];
  const titulo = 'font-display text-sm font-bold';
  const completar = a.situacao === 'sem' ? (a.falta?.completar ?? null) : null;
  return (
    <Gaveta
      titulo={a.area}
      aoFechar={aoFechar}
      fecharNoFundo
      voltarPara="t-areas"
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
          {a.incompleta && (
            <Button type="button" variant="outline" disabled={ocupado} onClick={aoLerDeNovo}>
              {relendo ? 'Lendo…' : 'Tentar de novo'}
            </Button>
          )}
          {completar ? (
            <IrPara href={completar.href} principal>
              Completar agora
            </IrPara>
          ) : (
            a.href && (
              <IrPara href={a.href} principal={!a.incompleta}>
                Abrir a tela da área
              </IrPara>
            )
          )}
        </>
      }
    >
      <Selo tom={r.tom}>{r.texto}</Selo>
      <div className="mt-4 grid gap-5 text-sm">
        {a.situacao === 'nao_li' && <p>Não consegui ler esta área agora. Não quer dizer que está em dia.</p>}
        {a.situacao === 'sem' && a.falta && (
          <section>
            <h3 className={titulo}>O que falta</h3>
            <p className="mt-1 break-words">{a.falta.texto.replace(/\.$/, '')}.</p>
            <p className={`mt-1 ${texto2}`}>{completar ? 'Sem isso, o' : 'Enquanto for assim, o'} Mister não olha esta área, e ela nunca aparece como &quot;em dia&quot;.</p>
            {completar && (
              <p className="mt-2 break-words">
                <b>Completar agora:</b> {completar.rotulo.charAt(0).toLowerCase() + completar.rotulo.slice(1)}.
              </p>
            )}
          </section>
        )}
        {a.leu.length > 0 && (
          <section>
            <h3 className={titulo}>O que o Regem leu</h3>
            <ul className="mt-1 grid list-disc gap-1 pl-5">
              {a.leu.map((t, i) => (
                <li key={i} className="break-words">
                  {t}
                </li>
              ))}
            </ul>
            <p className={`mt-1 ${texto2}`}>lido {instanteEscrito(lidoEm)}</p>
          </section>
        )}
        {(a.situacao === 'pede' || a.situacao === 'ok' || a.proxima) && (
          <section>
            <h3 className={titulo}>A próxima data</h3>
            <p className="mt-1 break-words">{a.proxima?.texto ?? 'Nenhuma marcada.'}</p>
          </section>
        )}
        {a.esperando.length > 0 && (
          <section>
            <h3 className={titulo}>Esperando você</h3>
            <ul className="mt-2 grid gap-2">
              {a.esperando.map((c) => (
                <li key={c.id} className="min-w-0">
                  <button
                    type="button"
                    onClick={() => aoAbrirCartao(c.id)}
                    className="flex min-h-11 w-full min-w-0 flex-col items-start gap-0.5 rounded-lg border border-border p-3 text-left hover:border-secondary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="max-w-full break-words font-semibold">{c.titulo}</span>
                    <span className={`max-w-full break-words ${texto2}`}>{responderAte(c.ate)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {a.situacao === 'ok' && <p className={texto2}>{oQueQuerDizerEmDia(lidoEm)}</p>}
      </div>
    </Gaveta>
  );
}
