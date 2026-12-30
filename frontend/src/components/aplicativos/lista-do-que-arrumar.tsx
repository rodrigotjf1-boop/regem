'use client';

import { useMemo } from 'react';
import { Eye } from 'lucide-react';
import { filtrar, nivelDe, SEM_FILTRO, situacoesComLinha, type FiltroDaLista, type LinhaDaTela, type Quadro } from '@/lib/lojas-nos-aplicativos';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, Selo, Situacoes, texto2, TituloLista, type Situacao } from '@/components/ui/lista';

export const ID_DA_LISTA = 'aplicativos-lista';

export function SeloDoNivel({ l }: { l: Pick<LinhaDaTela, 'nivel'> }) {
  const n = nivelDe(l.nivel);
  return <Selo tom={n.tom}>{n.selo}</Selo>;
}

export function ListaDoQueArrumar({ q, f, aoFiltrar, aoAbrir }: { q: Quadro; f: FiltroDaLista; aoFiltrar: (m: Partial<FiltroDaLista>) => void; aoAbrir: (l: LinhaDaTela) => void }) {
  const base = useMemo(() => filtrar(q.linhas, f), [q.linhas, f]);
  const niveis = situacoesComLinha(base, f.nivel);
  const situacoes: Situacao<LinhaDaTela>[] = niveis.map((n) => ({ rotulo: n.situacao, filtro: (l) => l.nivel === n.nivel }));
  const linhas = f.nivel ? base.filter((l) => l.nivel === f.nivel) : base;
  const variasLojas = q.agora.length > 1;

  return (
    <section aria-labelledby={ID_DA_LISTA} className="space-y-3">
      <TituloLista id={ID_DA_LISTA} titulo="O que arrumar" total={q.linhas.length} mostrando={linhas.length} um="assunto" varios="assuntos" />
      <Situacoes base={base} opcoes={situacoes} valor={f.nivel ? niveis.findIndex((n) => n.nivel === f.nivel) : -1} aoMudar={(i) => aoFiltrar({ nivel: i < 0 ? null : niveis[i].nivel })} todas={{ rotulo: 'Tudo', filtro: () => true }} />
      <Filtros>
        <FiltroBusca id="aplicativos-busca" valor={f.busca} aoMudar={(busca) => aoFiltrar({ busca })} placeholder="Buscar produto ou assunto" />
        {q.aplicativos.length > 1 && (
          <FiltroSelect
            id="aplicativos-onde"
            rotulo="Aplicativo"
            todos="Todos"
            opcoes={q.aplicativos.map((a) => ({ v: a.aplicativo, rotulo: a.nome }))}
            valor={f.aplicativo}
            aoMudar={(aplicativo) => aoFiltrar({ aplicativo })}
          />
        )}
      </Filtros>
      {linhas.length === 0 ? (
        <Card className="flex flex-wrap items-center justify-center gap-3 p-8 text-center text-sm">
          <span>
            <b className="block">Nada com esse filtro</b>
            Mude a busca, o filtro ou a situação.
          </span>
          <Button type="button" variant="outline" size="sm" onClick={() => aoFiltrar(SEM_FILTRO)}>
            Limpar filtros
          </Button>
        </Card>
      ) : (
        <ListaDados
          legenda="O que está errado em cada aplicativo e como se arruma"
          linhas={linhas}
          chave={(l) => l.id}
          nome={(l) => l.nome}
          colunas={[
            { titulo: 'O quê', classe: 'min-w-44', celula: (l) => <NomeComApoio nome={l.nome} apoio={variasLojas ? l.loja : undefined} /> },
            { titulo: 'Onde', classe: 'min-w-28', celula: (l) => <span className="break-words">{l.ondeTexto}</span> },
            {
              titulo: 'O que está errado',
              classe: 'min-w-52',
              inteira: true,
              celula: (l) => (
                <span className="block min-w-0 break-words">
                  {l.errado}
                  {l.andamento && <b className="block">{l.andamento.frase}</b>}
                </span>
              ),
            },
            { titulo: 'Quanto pesa', classe: 'min-w-36', celula: (l) => <span className={`break-words ${l.peso.escondido ? texto2 : ''}`}>{l.peso.texto || '—'}</span> },
            { titulo: 'Como se arruma', classe: 'min-w-32', celula: (l) => <SeloDoNivel l={l} /> },
          ]}
          acoes={() => [{ rotulo: 'Abrir', icone: Eye, aoClicar: aoAbrir }]}
        />
      )}
    </section>
  );
}
