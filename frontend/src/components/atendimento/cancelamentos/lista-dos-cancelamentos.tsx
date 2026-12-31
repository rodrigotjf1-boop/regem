'use client';

import { useMemo } from 'react';
import { Eye } from 'lucide-react';
import { filtrar, SEM_FILTRO, situacoesComLinha, type Chip, type FiltroDaLista, type LinhaDoCancelamento, type QuadroDosCancelamentos } from '@/lib/cancelamentos-para-contestar';
import { Valor } from '@/components/lucro/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, Selo, Situacoes, texto2, TituloLista, type Situacao } from '@/components/ui/lista';

export const ID_DA_LISTA = 'cancelamentos-lista';
export const TOM_DO_CHIP: Readonly<Record<Chip['tom'], 'ok' | 'aviso' | 'info' | 'neutro'>> = { ok: 'ok', warn: 'aviso', info: 'info', neu: 'neutro' };

export function ListaDosCancelamentos({ q, f, aoFiltrar, aoAbrir }: { q: QuadroDosCancelamentos; f: FiltroDaLista; aoFiltrar: (m: Partial<FiltroDaLista>) => void; aoAbrir: (id: string) => void }) {
  const base = useMemo(() => filtrar(q.linhas, f), [q.linhas, f]);
  const quais = situacoesComLinha(base, f.situacao);
  const situacoes: Situacao<LinhaDoCancelamento>[] = quais.map((s) => ({ rotulo: s.rotulo, filtro: (l) => l.situacao === s.situacao }));
  const linhas = f.situacao ? base.filter((l) => l.situacao === f.situacao) : base;
  const canais = [...new Map(q.linhas.map((l) => [l.canal, l.app])).entries()];
  const variasLojas = new Set(q.linhas.map((l) => l.loja)).size > 1;

  return (
    <section aria-labelledby={ID_DA_LISTA} className="space-y-3">
      <TituloLista id={ID_DA_LISTA} titulo="Os cancelamentos" total={q.linhas.length} mostrando={linhas.length} um="pedido" varios="pedidos" />
      <Situacoes
        base={base}
        opcoes={situacoes}
        valor={f.situacao ? quais.findIndex((s) => s.situacao === f.situacao) : -1}
        aoMudar={(i) => aoFiltrar({ situacao: i < 0 ? null : quais[i].situacao })}
        todas={{ rotulo: 'Todos', filtro: () => true }}
      />
      <Filtros>
        <FiltroBusca id="cancelamentos-busca" valor={f.busca} aoMudar={(busca) => aoFiltrar({ busca })} placeholder="Buscar pelo número ou motivo" />
        {canais.length > 1 && (
          <FiltroSelect id="cancelamentos-canal" rotulo="Aplicativo" todos="iFood e 99" opcoes={canais.map(([v, rotulo]) => ({ v, rotulo }))} valor={f.canal} aoMudar={(canal) => aoFiltrar({ canal })} />
        )}
      </Filtros>
      {linhas.length === 0 ? (
        <Card className="flex flex-wrap items-center justify-center gap-3 p-8 text-center text-sm">
          <span>
            <b className="block">Nenhum cancelamento com esse filtro</b>
            Mude a busca, o filtro ou a situação.
          </span>
          <Button type="button" variant="outline" size="sm" onClick={() => aoFiltrar(SEM_FILTRO)}>
            Limpar filtros
          </Button>
        </Card>
      ) : (
        <ListaDados
          legenda="Os cancelamentos, com o motivo e o prazo para contestar"
          linhas={linhas}
          chave={(l) => l.id}
          nome={(l) => `pedido ${l.numero}`}
          colunas={[
            { titulo: 'Pedido', classe: 'min-w-28', celula: (l) => <NomeComApoio nome={l.numero} apoio={variasLojas ? `${l.app} · ${l.loja}` : l.app} /> },
            { titulo: 'Cancelado', classe: 'min-w-28', celula: (l) => <span className="whitespace-nowrap">{l.cancelado}</span> },
            { titulo: 'Motivo', classe: 'min-w-44', inteira: true, celula: (l) => <span className="break-words">{l.motivo}</span> },
            { titulo: 'Valor', classe: 'min-w-28', celula: (l) => (l.valor ? <Valor>{l.valor}</Valor> : <span className={texto2}>Com o presidente</span>) },
            {
              titulo: 'Prazo',
              classe: 'min-w-36',
              celula: (l) => (
                <span className="break-words">
                  {l.prazo.texto}
                  {l.prazo.nota && <span className={`block text-xs ${texto2}`}>{l.prazo.nota}</span>}
                </span>
              ),
            },
            {
              titulo: 'Situação',
              classe: 'min-w-36',
              celula: (l) => (
                <span className="flex flex-wrap items-center gap-1">
                  <Selo tom={TOM_DO_CHIP[l.chip.tom]}>{l.chip.texto}</Selo>
                  {l.largado && <span className={`text-xs ${texto2}`}>Deixado para lá</span>}
                </span>
              ),
            },
          ]}
          acoes={() => [{ rotulo: 'Abrir', icone: Eye, aoClicar: (l) => aoAbrir(l.id) }]}
        />
      )}
    </section>
  );
}
