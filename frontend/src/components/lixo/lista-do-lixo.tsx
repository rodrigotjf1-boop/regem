'use client';

import { useState } from 'react';
import { Eye } from 'lucide-react';
import { diaBr, emReais } from '@/lib/conciliacao';
import { abre, chaveDaLinha, DA_SITUACAO_DO_LIXO, nomeComALoja, quantasVezes, quantoFoi, SITUACOES_DO_LIXO, tituloDaLista, type LinhaDoLixo, type LixoNaTela } from '@/lib/o-lixo';
import { nomeDaLoja } from '@/lib/quanto-preparar';
import { Numero } from '@/components/preparo/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FiltroBusca, Filtros, ListaDados, NomeComApoio, Selo, semAcento, Situacoes, texto2, TituloLista, type Coluna, type Situacao } from '@/components/ui/lista';

// A LISTA DO QUE FOI PARA O LIXO NO MÊS, no modelo do Estoque: uma linha por item e por loja, na ordem do servidor. Em reais só para quem vê os
// valores: a porta nem os manda para os outros.

export const ID_DO_LIXO = 'lixo-titulo';
const SITUACOES: Situacao<LinhaDoLixo>[] = SITUACOES_DO_LIXO.map((s) => ({ rotulo: DA_SITUACAO_DO_LIXO[s].nome, filtro: (l) => l.situacao === s, tom: s === 'repete' ? ('aviso' as const) : undefined }));
const Apoio = ({ children }: { children: React.ReactNode }) => <span className={`block text-xs ${texto2}`}>{children}</span>;

export function ListaDoLixo({ r, aoVer }: { r: LixoNaTela; aoVer: (l: LinhaDoLixo & { loja: string; item: string }) => void }) {
  const [busca, setBusca] = useState('');
  const [sit, setSit] = useState(-1);
  const procura = semAcento(busca);
  const varias = r.lojas.length > 1;
  const ondeFica = (l: LinhaDoLixo) => (l.loja === null ? 'Sem loja' : nomeDaLoja(l.loja, r.lojas));
  const base = r.linhas.filter((l) => !procura || semAcento(`${l.nome} ${l.motivo} ${varias ? ondeFica(l) : ''}`).includes(procura));
  const vistas = sit < 0 ? base : base.filter(SITUACOES[sit].filtro);
  const colunas: Coluna<LinhaDoLixo>[] = [
    { titulo: 'Item', classe: 'min-w-52', celula: (l) => <NomeComApoio nome={l.nome} apoio={[varias ? ondeFica(l) : '', l.item === null ? 'Anotado sem escolher o produto' : ''].filter(Boolean).join('. ') || undefined} /> },
    {
      titulo: 'Quanto',
      celula: (l) => (
        <span className="inline-block">
          {l.vezes > 0 && l.quanto === null ? 'Em mais de uma unidade' : <Numero>{quantoFoi(l)}</Numero>}
          <Apoio>{quantasVezes(l)}</Apoio>
        </span>
      ),
    },
    {
      titulo: 'Motivo',
      classe: 'min-w-44',
      celula: (l) => (
        <span className="inline-block min-w-0 break-words">
          {l.motivo}
          {l.repete && <Apoio>{l.repete}</Apoio>}
        </span>
      ),
    },
    ...(r.valores ? [{ titulo: 'Valor', celula: (l: LinhaDoLixo) => (!l.vezes ? 'Nada' : l.centavos === null ? 'Sem o custo' : <Numero>{emReais(l.centavos)}</Numero>) }] : []),
    {
      titulo: 'Situação',
      celula: (l) => (
        <span className="inline-block">
          <Selo tom={DA_SITUACAO_DO_LIXO[l.situacao].tom}>{DA_SITUACAO_DO_LIXO[l.situacao].nome}</Selo>
          {l.sabeAte && <Apoio>Já sabem o motivo, até {diaBr(l.sabeAte, r.hoje)}</Apoio>}
        </span>
      ),
    },
  ];
  return (
    <section aria-labelledby={ID_DO_LIXO} className="space-y-3">
      <TituloLista id={ID_DO_LIXO} titulo={tituloDaLista(r)} total={r.linhas.length} mostrando={vistas.length} um="item" varios="itens" />
      <Situacoes base={base} opcoes={SITUACOES} valor={sit} aoMudar={setSit} todas={{ rotulo: 'Todos', filtro: () => true }} />
      <Filtros>
        <FiltroBusca id="lixo-busca" valor={busca} aoMudar={setBusca} placeholder={varias ? 'Buscar pelo item, pelo motivo ou pela loja' : 'Buscar pelo item ou pelo motivo'} />
      </Filtros>
      {vistas.length ? (
        <ListaDados<LinhaDoLixo>
          legenda="O que foi para o lixo no mês, com a quantidade, o motivo e a situação"
          linhas={vistas}
          chave={chaveDaLinha}
          nome={(l) => nomeComALoja(l.nome, l.loja, r.lojas)}
          colunas={colunas}
          // A anotação sem a loja ou sem o produto só entra na soma: não há o que abrir.
          acoes={(l) => (abre(l) ? [{ rotulo: 'Ver', icone: Eye, aoClicar: () => aoVer(l) }] : [])}
        />
      ) : (
        <Card className="flex flex-wrap items-center justify-center gap-3 p-8 text-center text-sm">
          <span>
            <b className="block">{r.linhas.length ? 'Nada com esse filtro' : 'Nada anotado'}</b>
            {r.linhas.length ? 'Mude a busca, o filtro ou a situação.' : 'O que for anotado aparece aqui, item por item.'}
          </span>
          {r.linhas.length > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setBusca('');
                setSit(-1);
              }}
            >
              Limpar filtros
            </Button>
          )}
        </Card>
      )}
    </section>
  );
}
