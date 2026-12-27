'use client';

import { FolderOpen } from 'lucide-react';
import {
  comFiltro,
  DO_QUE_CUIDA,
  opcoesDeQuemRecebe,
  SITUACOES,
  soOMes,
  TOM_DA_SITUACAO,
  type FiltroDoMes,
  type Lado,
  type MesNaTela,
  type ParteNaLista,
} from '@/lib/pacote-contador';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Filtros, FiltroBusca, FiltroSelect, ListaDados, NomeComApoio, Selo, SituacoesContadas, texto2, TituloLista, type Coluna } from '@/components/ui/lista';
import { VOLTAR_AS_PARTES } from './gaveta-da-parte';

// AS PARTES DO PACOTE, no modelo do Estoque: as situações contadas no servidor, a busca, quem recebe e "Abrir". O gerente vê as quatro da loja dele, sem quem recebe.

/** O que quem busca vê enquanto digita, e o que a porta já filtrou. */
export interface AFiltragem {
  f: FiltroDoMes;
  texto: string;
  aoEscrever: (texto: string) => void;
  aoMudar: (campos: Partial<FiltroDoMes>) => void;
  aoLimpar: () => void;
}

export function FiltrosDasPartes({ d, f, texto, aoEscrever, aoMudar }: { d: MesNaTela } & AFiltragem) {
  const quem = d.quem === 'presidente' ? (d.mandado?.pessoas ?? d.envio?.pessoas ?? []) : null;
  return (
    <Filtros>
      <FiltroBusca id="pacote-busca" valor={texto} aoMudar={aoEscrever} placeholder="Buscar parte" />
      {quem && <FiltroSelect id="pacote-lado" rotulo="Quem recebe" todos="Para todos do escritório" opcoes={opcoesDeQuemRecebe(quem)} valor={f.lado} aoMudar={(lado) => aoMudar({ lado: lado as Lado | '' })} />}
    </Filtros>
  );
}

const colunas = (presidente: boolean): Coluna<ParteNaLista>[] => [
  { titulo: 'Parte', celula: (p) => <NomeComApoio nome={p.nome} /> },
  {
    titulo: 'O que vai',
    celula: (p) => (
      <>
        <span className="block break-words">{p.vai[0]}</span>
        {p.vai[1] && <span className={`block break-words text-xs ${texto2}`}>{p.vai[1]}</span>}
      </>
    ),
  },
  {
    titulo: 'Situação',
    inteira: true,
    celula: (p) => (
      <>
        <Selo tom={TOM_DA_SITUACAO[p.situacao]} quebrar>
          {p.rotulo}
        </Selo>
        {p.porque && <span className={`mt-1 block break-words text-xs ${texto2}`}>{p.porque}</span>}
      </>
    ),
  },
  ...(presidente
    ? [
        {
          titulo: 'Quem recebe',
          celula: (p: ParteNaLista) =>
            p.para.length ? (
              p.para.map((q) => (
                <span key={q.id} className="block break-words">
                  {q.nome}, <span className={texto2}>{DO_QUE_CUIDA[q.cuida]}</span>
                </span>
              ))
            ) : (
              <span className={texto2}>Ninguém ainda</span>
            ),
        },
      ]
    : []),
];

export function ListaDasPartes({ d, aoAbrir, ...filtragem }: { d: MesNaTela; aoAbrir: (p: ParteNaLista) => void } & AFiltragem) {
  const { f, aoMudar, aoLimpar } = filtragem;
  // A situação sem nenhuma parte some; a escolhida fica, para dar como voltar.
  const opcoes = SITUACOES.filter((s) => d.contagens[s.situacao] > 0 || s.situacao === f.situacao);
  return (
    <div className="space-y-3">
      <TituloLista id={VOLTAR_AS_PARTES} titulo="Partes" total={d.contagens.todas} mostrando={d.partes.length} um="parte" varios="partes" />
      <SituacoesContadas
        todas={{ rotulo: 'Todas', n: d.contagens.todas }}
        opcoes={opcoes.map((s) => ({ rotulo: s.rotulo, n: d.contagens[s.situacao], tom: s.tom }))}
        valor={opcoes.findIndex((s) => s.situacao === f.situacao)}
        aoMudar={(i) => aoMudar({ situacao: i < 0 ? '' : opcoes[i].situacao })}
      />
      <FiltrosDasPartes d={d} {...filtragem} />
      {d.partes.length === 0 ? (
        <Card className={`flex flex-col items-center gap-2 p-8 text-center text-sm ${texto2}`}>
          <b className="text-foreground">Nada com esse filtro</b>
          {d.quem === 'presidente' ? 'Mude a busca, a situação ou quem recebe.' : 'Mude a busca ou a situação.'}
          {comFiltro(f) && (
            <Button type="button" variant="outline" size="sm" onClick={aoLimpar}>
              Limpar filtros
            </Button>
          )}
        </Card>
      ) : (
        <ListaDados<ParteNaLista>
          legenda={`As partes do pacote de ${soOMes(d.nome)}`}
          linhas={d.partes}
          chave={(p) => p.id}
          nome={(p) => p.nome}
          colunas={colunas(d.quem === 'presidente')}
          acoes={() => [{ rotulo: 'Abrir', icone: FolderOpen, aoClicar: aoAbrir, tom: 'primaria' }]}
        />
      )}
    </div>
  );
}
