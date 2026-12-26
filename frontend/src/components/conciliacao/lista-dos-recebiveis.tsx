'use client';

import { FolderOpen } from 'lucide-react';
import {
  CANAIS,
  celulaCaiu,
  celulaDevia,
  celulaDiferenca,
  extratoDaLoja,
  LEGENDA,
  nomeDaLinha,
  nomeDoMes,
  ROTULO_DO_CANAL,
  temFiltroDeLista,
  TOM_DA_SITUACAO,
  type Celula,
  type FiltroDoMes,
  type LinhaDaTela,
  type MesDaConciliacao,
  type Situacao,
} from '@/lib/conciliacao';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Filtros, FiltroBusca, FiltroSelect, ListaDados, NomeComApoio, Selo, SituacoesContadas, TituloLista, texto2 } from '@/components/ui/lista';
import { OQueQuerDizer } from './o-que-quer-dizer';

// A LISTA DOS RECEBÍVEIS DO MÊS, no modelo do Estoque. As situações vêm contadas do servidor, já com a busca e o canal: cada ficha diz
// quantas linhas ela mostra. O mês e a loja ficam no alto da tela, porque valem também para os quadros.

/** O valor e, embaixo, o que o explica. */
export const Duas = ({ c }: { c: Celula }) => (
  <span className="block min-w-0">
    <span className="whitespace-nowrap font-mono">{c.valor}</span>
    {c.apoio && <span className={`block break-words text-xs ${texto2}`}>{c.apoio}</span>}
  </span>
);

export function ListaDosRecebiveis({ m, f, texto, aoTexto, aoFiltrar, aoLimpar, aoAbrir, children }: {
  m: MesDaConciliacao;
  f: FiltroDoMes;
  texto: string;
  aoTexto: (v: string) => void;
  aoFiltrar: (campos: Partial<FiltroDoMes>) => void;
  aoLimpar: () => void;
  aoAbrir: (chave: string) => void;
  /** As ações ao lado do título. */
  children?: React.ReactNode;
}) {
  const { itens, total, pagina, porPagina, contagem } = m.lista;
  const opcoes = contagem.filter((c): c is typeof c & { situacao: Situacao } => c.situacao !== 'todas' && (c.n > 0 || c.situacao === f.situacao));
  const todas = contagem.find((c) => c.situacao === 'todas')?.n ?? 0;
  const mes = nomeDoMes(m.mes, m.hoje);
  const semNada = todas === 0 && !temFiltroDeLista(f);
  return (
    <section className="space-y-3" aria-labelledby="conciliacao-lista">
      <TituloLista id="conciliacao-lista" titulo={`Recebíveis de ${mes}`} total={todas} mostrando={total} um="recebível" varios="recebíveis">
        {children}
      </TituloLista>
      {semNada ? (
        <Card className={`flex flex-col items-center gap-2 p-8 text-center text-sm ${texto2}`}>
          <b className="text-foreground">Nenhum recebível em {mes}</b>
          Quando houver venda ou crédito no extrato deste mês, eles aparecem aqui.
        </Card>
      ) : (
        <>
          <SituacoesContadas
            todas={{ rotulo: 'Todas', n: todas }}
            opcoes={opcoes.map((o) => {
              const tom = TOM_DA_SITUACAO[o.situacao];
              return { rotulo: o.rotulo, n: o.n, tom: tom === 'critico' || tom === 'aviso' ? tom : undefined };
            })}
            valor={opcoes.findIndex((o) => o.situacao === f.situacao)}
            aoMudar={(i) => aoFiltrar({ situacao: i < 0 ? 'todas' : opcoes[i].situacao })}
          />
          <Filtros>
            <FiltroBusca id="conciliacao-busca" valor={texto} aoMudar={aoTexto} placeholder="Canal, loja ou pedido" />
            <FiltroSelect
              id="conciliacao-canal"
              rotulo="Canal"
              todos="Todos os canais"
              opcoes={CANAIS.map((c) => ({ v: c, rotulo: ROTULO_DO_CANAL[c] }))}
              valor={f.canal}
              aoMudar={(canal) => aoFiltrar({ canal: canal as FiltroDoMes['canal'] })}
            />
          </Filtros>
          {itens.length === 0 ? (
            <Card className={`flex flex-col items-center gap-2 p-8 text-center text-sm ${texto2}`}>
              <b className="text-foreground">Nenhum recebível nesta situação</b>
              Mude a situação, a busca, o canal ou a loja.
              <Button type="button" variant="outline" size="sm" onClick={aoLimpar}>
                Limpar os filtros
              </Button>
            </Card>
          ) : (
            <ListaDados<LinhaDaTela>
              legenda={`Recebíveis de ${mes}`}
              linhas={itens}
              chave={(l) => l.chave}
              nome={nomeDaLinha}
              colunas={[
                { titulo: 'Recebível', celula: (l) => <NomeComApoio nome={l.nome} apoio={[l.loja, l.detalhe].filter(Boolean).join(' · ')} /> },
                {
                  titulo: 'Situação',
                  celula: (l) => (
                    <Selo tom={TOM_DA_SITUACAO[l.situacao]} quebrar>
                      {l.situacaoRotulo}
                    </Selo>
                  ),
                },
                { titulo: 'Devia cair', celula: (l) => <Duas c={celulaDevia(l, m.hoje)} /> },
                { titulo: 'Caiu', celula: (l) => <Duas c={celulaCaiu(l, extratoDaLoja(m.leitura.contas, l.unidadeId), m.hoje)} /> },
                { titulo: 'Diferença', celula: (l) => <Duas c={celulaDiferenca(l)} /> },
              ]}
              acoes={() => [{ rotulo: 'Abrir', icone: FolderOpen, aoClicar: (l) => aoAbrir(l.chave), tom: 'primaria' }]}
            />
          )}
          {total > porPagina && (
            <nav className="flex flex-wrap items-center justify-between gap-2 text-sm" aria-label="Páginas dos recebíveis">
              <span className={texto2}>
                Página {pagina} de {Math.ceil(total / porPagina)}
              </span>
              <span className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" disabled={pagina <= 1} onClick={() => aoFiltrar({ pagina: pagina - 1 })}>
                  Anterior
                </Button>
                <Button type="button" variant="outline" size="sm" disabled={pagina * porPagina >= total} onClick={() => aoFiltrar({ pagina: pagina + 1 })}>
                  Próxima
                </Button>
              </span>
            </nav>
          )}
        </>
      )}
      <OQueQuerDizer itens={LEGENDA.map((x) => ({ ...x, tom: TOM_DA_SITUACAO[x.situacao] }))} />
    </section>
  );
}
