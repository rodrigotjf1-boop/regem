'use client';

import { useState } from 'react';
import { Calculator, Eye } from 'lucide-react';
import {
  comALoja, DA_CONTA, DA_SITUACAO, nomeDaLoja, oQueDeveSair, oQueFazer, porcento, quandoComecar, quantidade, SITUACOES_DA_CONTA, SITUACOES_DO_PREPARO,
  type LinhaDoAcerto, type LinhaNaTela, type LojaDoPreparo, type Nomeada,
} from '@/lib/quanto-preparar';
import { diaBr } from '@/lib/conciliacao';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FiltroBusca, Filtros, ListaDados, NomeComApoio, Selo, semAcento, Situacoes, texto2, TituloLista, type Acao, type Coluna, type Situacao } from '@/components/ui/lista';
import { Numero } from './pecas';

// AS DUAS LISTAS, no modelo do Estoque: o que preparar hoje e o erro da conta, item por item. A ordem das linhas é a do servidor.

export const ID_DO_PREPARO = 'preparo-titulo';
export const ID_DO_ACERTO = 'acerto-titulo';

const Apoio = ({ children }: { children: React.ReactNode }) => <span className={`block text-xs ${texto2}`}>{children}</span>;

function Lista<T extends { loja: string; item: string; nome: string }>({ id, titulo, legenda, linhas, lojas, situacoes, colunas, acoes }: {
  id: string;
  titulo: string;
  legenda: string;
  linhas: readonly T[];
  lojas: readonly Nomeada[];
  situacoes: Situacao<T>[];
  colunas: Coluna<T>[];
  acoes: (r: T) => Acao<T>[];
}) {
  const [busca, setBusca] = useState('');
  const [sit, setSit] = useState(-1);
  const procura = semAcento(busca);
  const base = linhas.filter((l) => !procura || semAcento(`${l.nome} ${nomeDaLoja(l.loja, lojas)}`).includes(procura));
  const vistas = sit < 0 ? base : base.filter(situacoes[sit].filtro);
  return (
    <section aria-labelledby={id} className="space-y-3">
      <TituloLista id={id} titulo={titulo} total={linhas.length} mostrando={vistas.length} um="item" varios="itens" />
      <Situacoes base={base} opcoes={situacoes} valor={sit} aoMudar={setSit} todas={{ rotulo: 'Todos', filtro: () => true }} />
      <Filtros>
        <FiltroBusca id={`${id}-busca`} valor={busca} aoMudar={setBusca} placeholder={lojas.length > 1 ? 'Buscar pelo item ou pela loja' : 'Buscar pelo item'} />
      </Filtros>
      {vistas.length ? (
        <ListaDados legenda={legenda} linhas={vistas} chave={(l) => `${l.loja}|${l.item}`} nome={(l) => comALoja(l.nome, l.loja, lojas)} colunas={colunas} acoes={acoes} />
      ) : (
        <Card className="flex flex-wrap items-center justify-center gap-3 p-8 text-center text-sm">
          <span>
            <b className="block">Nada com esse filtro</b>
            Mude a busca, o filtro ou a situação.
          </span>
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
        </Card>
      )}
    </section>
  );
}

const daLinha = <T extends { loja: string; nome: string }>(lojas: readonly Nomeada[], apoio?: (l: T) => string | null): Coluna<T> => ({
  titulo: 'Item',
  classe: 'min-w-56',
  celula: (l) => <NomeComApoio nome={l.nome} apoio={[lojas.length > 1 ? nomeDaLoja(l.loja, lojas) : '', apoio?.(l) ?? ''].filter(Boolean).join('. ') || undefined} />,
});

export function OQuePreparar({ linhas, lojas, aoVer }: { linhas: readonly LinhaNaTela[]; lojas: readonly LojaDoPreparo[]; aoVer: (l: LinhaNaTela) => void }) {
  const hoje = (l: LinhaNaTela) => lojas.find((x) => x.id === l.loja)!.hoje;
  return (
    <Lista
      id={ID_DO_PREPARO}
      titulo="O que preparar"
      legenda="O que preparar hoje, com a quantidade, a hora de começar e a situação"
      linhas={linhas}
      lojas={lojas}
      situacoes={SITUACOES_DO_PREPARO.map((s) => ({ rotulo: DA_SITUACAO[s].filtro, filtro: (l: LinhaNaTela) => l.situacao === s, tom: s === 'abrir' ? 'aviso' as const : undefined }))}
      colunas={[
        daLinha(lojas),
        {
          titulo: 'Fazer',
          celula: (l) => {
            const f = oQueFazer(l);
            return (
              <span className="inline-block">
                <Numero forte={f.forte}>{f.texto}</Numero>
                {f.apoio && <Apoio>{f.apoio}</Apoio>}
              </span>
            );
          },
        },
        {
          titulo: 'Começar',
          celula: (l) => {
            const c = quandoComecar(l);
            return (
              <span className="inline-block">
                <Numero>{c.texto}</Numero>
                {c.apoio && <Apoio>{c.apoio}</Apoio>}
              </span>
            );
          },
        },
        {
          titulo: 'Deve sair',
          classe: 'min-w-44',
          celula: (l) => {
            const d = oQueDeveSair(l, hoje(l));
            return (
              <span className="inline-block min-w-0">
                <Numero>{d.texto}</Numero>
                {d.apoio && <Apoio>{d.apoio}</Apoio>}
              </span>
            );
          },
        },
        { titulo: 'Situação', celula: (l) => <Selo tom={DA_SITUACAO[l.situacao].tom}>{DA_SITUACAO[l.situacao].nome}</Selo> },
      ]}
      acoes={() => [{ rotulo: 'Ver a conta', icone: Calculator, aoClicar: aoVer }]}
    />
  );
}

export function ItemPorItem({ linhas, lojas, hoje, aoVer }: { linhas: readonly LinhaDoAcerto[]; lojas: readonly Nomeada[]; hoje: string; aoVer: (l: LinhaDoAcerto) => void }) {
  return (
    <Lista
      id={ID_DO_ACERTO}
      titulo="Item por item"
      legenda="O erro da conta e o erro de repetir a semana passada, por item"
      linhas={linhas}
      lojas={lojas}
      situacoes={SITUACOES_DA_CONTA.map((s) => ({ rotulo: DA_CONTA[s].nome, filtro: (l: LinhaDoAcerto) => l.situacao === s, tom: s === 'mostra' ? 'aviso' as const : undefined }))}
      colunas={[
        daLinha(lojas, (l: LinhaDoAcerto) => (l.prova ? null : `A primeira saída que vi foi em ${diaBr(l.desdeQuando, hoje)}`)),
        {
          titulo: 'Esta conta erra',
          celula: (l) =>
            l.prova ? (
              <span className="inline-block">
                <Numero forte>{porcento(l.prova.conta)}</Numero>
                <Apoio>{quantidade(l.prova.porDia, l.unidade)} por dia</Apoio>
              </span>
            ) : (
              'Ainda não medi'
            ),
        },
        { titulo: 'A semana passada erra', celula: (l) => (l.prova ? <Numero>{porcento(l.prova.semana)}</Numero> : 'Ainda não medi') },
        {
          titulo: 'Situação',
          celula: (l) => (
            <span className="inline-block">
              <Selo tom={DA_CONTA[l.situacao].tom}>{DA_CONTA[l.situacao].nome}</Selo>
              {l.situacao === 'vivo' && l.emTesteAte && <Apoio>Até {diaBr(l.emTesteAte, hoje)}</Apoio>}
            </span>
          ),
        },
      ]}
      acoes={() => [{ rotulo: 'Abrir', icone: Eye, aoClicar: aoVer }]}
    />
  );
}
