'use client';

import { useState } from 'react';
import { Eye } from 'lucide-react';
import { SemLinha } from '@/components/salao/lista-das-placas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, Selo, semAcento, Situacoes, TituloLista, type Situacao } from '@/components/ui/lista';
import { DA_FOTO, FILTROS_DA_FOTO, type FotoNaLista, type LojaDasFotos, type SituacaoDaFoto } from '@/lib/padrao-por-foto';
import { ID_DAS_FOTOS } from './pecas';

// FOTOS › AS FOTOS: as dos últimos 30 dias, na ordem do que pede atenção. O gerente não vê o filtro de loja: ele só tem a dele.

/** São até 30 dias de fotos: a lista cresce de pouco em pouco. */
const POR_VEZ = 50;

export function AsFotos({ fotos, lojas, lojaInicial, aoAbrir, aoCriar }: { fotos: readonly FotoNaLista[]; lojas: readonly LojaDasFotos[]; lojaInicial: string; aoAbrir: (f: FotoNaLista) => void; aoCriar: (() => void) | null }) {
  const [busca, setBusca] = useState('');
  const [loja, setLoja] = useState(lojas.length > 1 && lojas.some((l) => l.id === lojaInicial) ? lojaInicial : '');
  /** A situação, e não a posição: "Sem leitura" entra e sai da fileira quando a tela relê. */
  const [sit, setSit] = useState<SituacaoDaFoto | ''>('');
  const mostrados = FILTROS_DA_FOTO.filter((f) => f.sempre || f.situacao === sit || fotos.some((x) => x.situacao === f.situacao));
  const situacoes: Situacao<FotoNaLista>[] = mostrados.map((f) => ({ rotulo: f.rotulo, filtro: (x) => x.situacao === f.situacao, tom: DA_FOTO[f.situacao].tom === 'aviso' ? 'aviso' : undefined }));
  const procura = semAcento(busca.trim());
  const base = fotos.filter((f) => (!loja || f.lojaId === loja) && (!procura || semAcento(`${f.nome} ${f.loja}`).includes(procura)));
  const linhas = sit ? base.filter((f) => f.situacao === sit) : base;
  const [ate, setAte] = useState(POR_VEZ);
  const faltam = linhas.length - ate;
  const criar = aoCriar && (
    <Button type="button" size="sm" variant="outline" onClick={aoCriar}>
      Nova foto certa
    </Button>
  );
  if (!fotos.length)
    return (
      <Card className="space-y-3 p-8 text-center text-sm">
        <h2 id={ID_DAS_FOTOS} tabIndex={-1} className="font-display text-lg font-bold outline-none">
          Nenhuma foto comparada ainda
        </h2>
        <p className="break-words">A próxima foto da tarefa que tem foto certa entra aqui em alguns minutos.</p>
        {criar}
      </Card>
    );
  return (
    <section aria-labelledby={ID_DAS_FOTOS} className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <TituloLista id={ID_DAS_FOTOS} titulo="As fotos" total={fotos.length} mostrando={linhas.length} um="foto" varios="fotos" />
        {criar}
      </div>
      <Situacoes base={base} opcoes={situacoes} valor={mostrados.findIndex((f) => f.situacao === sit)} aoMudar={(i) => setSit(mostrados[i]?.situacao ?? '')} todas={{ rotulo: 'Todas', filtro: () => true }} />
      <Filtros>
        <FiltroBusca id="fotos-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar pelo nome ou pela loja" />
        {lojas.length > 1 && <FiltroSelect id="fotos-loja" rotulo="Loja" todos="Todas as lojas" opcoes={lojas.map((l) => ({ v: l.id, rotulo: l.nome }))} valor={loja} aoMudar={setLoja} />}
      </Filtros>
      {linhas.length === 0 ? (
        <SemLinha
          titulo="Nenhuma foto com esse filtro"
          aoLimpar={() => {
            setBusca('');
            setLoja('');
            setSit('');
          }}
        />
      ) : (
        <ListaDados
          legenda="As fotos dos checklists, com o que está igual ou diferente da foto certa"
          linhas={linhas.slice(0, ate)}
          chave={(f) => f.id}
          nome={(f) => `${f.nome}, ${f.loja}, ${f.quando}, às ${f.hora}`}
          colunas={[
            { titulo: 'Foto', classe: 'min-w-44', celula: (f) => <NomeComApoio nome={f.nome} apoio={f.loja} /> },
            { titulo: 'Quando', classe: 'min-w-36', celula: (f) => `${f.quando}, às ${f.hora}` },
            { titulo: 'O que não bate', classe: 'min-w-56', inteira: true, celula: (f) => <span className="break-words">{f.oQueNaoBate}</span> },
            { titulo: 'Situação', classe: 'min-w-40', celula: (f) => <Selo tom={DA_FOTO[f.situacao].tom}>{DA_FOTO[f.situacao].rotulo}</Selo> },
          ]}
          acoes={() => [{ rotulo: 'Abrir', icone: Eye, aoClicar: aoAbrir }]}
        />
      )}
      {faltam > 0 && (
        <Button type="button" variant="outline" className="w-full" onClick={() => setAte((n) => n + POR_VEZ)}>
          Mostrar mais {Math.min(faltam, POR_VEZ)}
        </Button>
      )}
    </section>
  );
}
