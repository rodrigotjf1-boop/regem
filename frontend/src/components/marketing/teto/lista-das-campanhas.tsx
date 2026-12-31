'use client';

import { useState } from 'react';
import { Eye } from 'lucide-react';
import {
  SITUACOES, celulaCusto, celulaQuando, celulaQuantos, lojaDaCampanha, naOrdem, recadoDoPreco, situacaoNaTela, type ItemDaLista, type SituacaoDaCampanha, type TelaDasPropostas,
} from '@/lib/campanhas-com-teto';
import { Card } from '@/components/ui/card';
import { FiltroBusca, Filtros, ListaDados, NomeComApoio, Selo, semAcento, SituacoesContadas, texto2, TituloLista, type Coluna } from '@/components/ui/lista';
import { Button } from '@/components/ui/button';
import { Valor } from '@/components/lucro/pecas';

// A LISTA das campanhas do mês: as propostas, as que alguém escreveu e as da aba Campanhas, que gastam do mesmo teto.

export const ID_DA_LISTA = 'campanhas-teto-titulo';

export function SeloDaSituacao({ sit, presidente }: { sit: SituacaoDaCampanha; presidente: boolean }) {
  const s = situacaoNaTela(sit, presidente);
  return (
    <Selo tom={s.tom} quebrar>
      {s.selo}
    </Selo>
  );
}

export function ListaDasCampanhas({ t, aoAbrir }: { t: TelaDasPropostas; aoAbrir: (id: string) => void }) {
  const [sit, setSit] = useState<SituacaoDaCampanha | null>(null);
  const [busca, setBusca] = useState('');
  const presidente = t.mudaOTeto;
  const procura = semAcento(busca.trim());
  const base = naOrdem(t.campanhas).filter((c) => !procura || semAcento(`${c.nome} ${c.loja ?? ''}`).includes(procura));
  // A situação que ninguém tem some, menos a que está ligada: senão a lista ficaria presa num filtro que não se vê.
  const opcoes = SITUACOES.filter((s) => s.sit === sit || t.campanhas.some((c) => c.sit === s.sit)).map((s) => ({
    sit: s.sit, rotulo: situacaoNaTela(s.sit, presidente).plural, n: base.filter((c) => c.sit === s.sit).length,
    tom: s.tom === 'critico' || s.tom === 'aviso' ? s.tom : undefined,
  }));
  const linhas = sit ? base.filter((c) => c.sit === sit) : base;
  const colunas: Coluna<ItemDaLista>[] = [
    { titulo: 'Campanha', classe: 'min-w-48', celula: (c) => <NomeComApoio nome={c.nome} apoio={lojaDaCampanha(c, t.lojas, presidente)} /> },
    {
      titulo: 'Quando', classe: 'min-w-40',
      celula: (c) => {
        const q = celulaQuando(c, t.hoje);
        return (
          <span className="inline-block min-w-0 break-words">
            {q.linha}
            {q.apoio && <span className={`block text-xs ${texto2}`}>{q.apoio}</span>}
          </span>
        );
      },
    },
    { titulo: 'Para quantos', celula: (c) => <span className="break-words">{celulaQuantos(c)}</span> },
    { titulo: 'Custo', celula: (c) => (presidente && c.custo != null ? <Valor>{celulaCusto(c, presidente)}</Valor> : <span className="break-words">{celulaCusto(c, presidente)}</span>) },
    {
      titulo: 'Situação', classe: 'min-w-36',
      celula: (c) => {
        const recado = recadoDoPreco(c);
        return (
          <span className="inline-block min-w-0 space-y-1">
            <SeloDaSituacao sit={c.sit} presidente={presidente} />
            {recado && <span className={`block break-words text-xs ${texto2}`}>{recado}</span>}
          </span>
        );
      },
    },
  ];
  return (
    <section aria-labelledby={ID_DA_LISTA} className="space-y-3">
      <TituloLista id={ID_DA_LISTA} titulo="As campanhas" total={t.campanhas.length} mostrando={linhas.length} um="campanha" varios="campanhas" />
      {t.campanhas.length === 0 ? (
        <Card className="p-8 text-center text-sm">Nenhuma campanha ainda. As propostas e as campanhas marcadas aparecem aqui.</Card>
      ) : (
        <>
          <SituacoesContadas todas={{ rotulo: 'Todas', n: base.length }} opcoes={opcoes} valor={opcoes.findIndex((o) => o.sit === sit)} aoMudar={(i) => setSit(i < 0 ? null : opcoes[i].sit)} />
          <Filtros>
            <FiltroBusca id="campanhas-teto-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar pelo nome" />
          </Filtros>
          {linhas.length === 0 ? (
            <Card className="flex flex-wrap items-center justify-center gap-3 p-8 text-center text-sm">
              <span>Nenhuma campanha com esse filtro.</span>
              <Button
                type="button" size="sm" variant="outline"
                onClick={() => {
                  setSit(null);
                  setBusca('');
                }}
              >
                Limpar filtros
              </Button>
            </Card>
          ) : (
            <ListaDados
              legenda="As campanhas, com quando saem, para quantas pessoas e a situação"
              linhas={linhas}
              chave={(c) => c.id}
              nome={(c) => c.nome}
              colunas={colunas}
              acoes={() => [{ rotulo: 'Abrir', icone: Eye, aoClicar: (c) => aoAbrir(c.id) }]}
            />
          )}
        </>
      )}
    </section>
  );
}
