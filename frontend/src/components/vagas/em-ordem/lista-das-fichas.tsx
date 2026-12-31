'use client';

import { useState } from 'react';
import { Eye } from 'lucide-react';
import { SITUACOES, nomeDaVaga, nomeNoFiltro, tomDaSituacao, type FichaNaTela, type SituacaoNaOrdem, type TelaDasVagas } from '@/lib/vagas-em-ordem';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, Selo, semAcento, SituacoesContadas, TituloLista, type Coluna } from '@/components/ui/lista';

// AS FICHAS NA ORDEM PARA OLHAR. A ordem é a do servidor, vaga por vaga: a tela não ordena nada por conta própria.

export const ID_DA_LISTA = 'vagas-em-ordem-titulo';

export const SeloDaFicha = ({ f }: { f: Pick<FichaNaTela, 'situacao' | 'nomeDaSituacao'> }) => (
  <Selo tom={tomDaSituacao(f.situacao)} quebrar>
    {f.nomeDaSituacao}
  </Selo>
);

const COLUNAS: Coluna<FichaNaTela>[] = [
  { titulo: 'Pessoa', classe: 'min-w-40', celula: (f) => <NomeComApoio nome={f.nome} apoio={`${f.vaga}, ${f.loja}`} /> },
  {
    titulo: 'Experiência na função', classe: 'min-w-44', inteira: true,
    celula: (f) => (
      <span className="inline-block min-w-0 space-y-1 break-words">
        <span className="block">{f.experiencia}</span>
        {f.marcada && (
          <Selo tom="aviso" quebrar>
            Tem um texto escrito para a IA
          </Selo>
        )}
      </span>
    ),
  },
  { titulo: 'Horário', classe: 'min-w-32', celula: (f) => <span className="break-words">{f.horario}</span> },
  { titulo: 'Onde está', classe: 'min-w-40', inteira: true, celula: (f) => <span className={f.espera ? 'break-words font-semibold' : 'break-words'}>{f.onde}</span> },
  { titulo: 'Situação', classe: 'min-w-36', celula: (f) => <SeloDaFicha f={f} /> },
];

export function ListaDasFichas({ t, aoAbrir }: { t: TelaDasVagas; aoAbrir: (f: FichaNaTela) => void }) {
  const [sit, setSit] = useState<SituacaoNaOrdem | null>(null);
  const [busca, setBusca] = useState('');
  const [vaga, setVaga] = useState('');
  // A vaga que fechou sai do filtro: ele não fica preso numa que não existe mais.
  const daVaga = t.vagas.some((v) => v.id === vaga) ? vaga : '';
  const procura = semAcento(busca.trim());
  const base = t.fichas.filter((f) => (!daVaga || f.vagaId === daVaga) && (!procura || semAcento(f.nome).includes(procura)));
  const opcoes = SITUACOES.filter((s) => s.sit === sit || t.fichas.some((f) => f.situacao === s.sit)).map((s) => ({
    sit: s.sit, rotulo: nomeNoFiltro(s.sit, t.fichas), n: base.filter((f) => f.situacao === s.sit).length, tom: s.tom === 'critico' || s.tom === 'aviso' ? s.tom : undefined,
  }));
  const linhas = sit ? base.filter((f) => f.situacao === sit) : base;
  return (
    <section aria-labelledby={ID_DA_LISTA} className="space-y-3">
      <TituloLista id={ID_DA_LISTA} titulo="As fichas, na ordem para olhar" total={t.fichas.length} mostrando={linhas.length} um="ficha" varios="fichas" />
      {t.fichas.length === 0 ? (
        <Card className="p-8 text-center text-sm">Nenhuma ficha para as vagas abertas ainda. Copie o texto da vaga e publique onde as pessoas procuram.</Card>
      ) : (
        <>
          <SituacoesContadas todas={{ rotulo: 'Todas', n: base.length }} opcoes={opcoes} valor={opcoes.findIndex((o) => o.sit === sit)} aoMudar={(i) => setSit(i < 0 ? null : opcoes[i].sit)} />
          <Filtros>
            <FiltroBusca id="vagas-em-ordem-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar pelo nome" />
            {t.vagas.length > 1 && (
              <FiltroSelect id="vagas-em-ordem-vaga" rotulo="Vaga" todos="Todas as vagas" opcoes={t.vagas.map((v) => ({ v: v.id, rotulo: nomeDaVaga(v) }))} valor={daVaga} aoMudar={setVaga} />
            )}
          </Filtros>
          {linhas.length === 0 ? (
            <Card className="flex flex-wrap items-center justify-center gap-3 p-8 text-center text-sm">
              <span>Nenhuma ficha com esse filtro.</span>
              <Button
                type="button" size="sm" variant="outline"
                onClick={() => {
                  setSit(null);
                  setBusca('');
                  setVaga('');
                }}
              >
                Limpar filtros
              </Button>
            </Card>
          ) : (
            <ListaDados
              legenda="As fichas de cada vaga, na ordem para olhar"
              linhas={linhas}
              chave={(f) => `${f.vagaId}-${f.id}`}
              nome={(f) => f.nome}
              colunas={COLUNAS}
              acoes={() => [{ rotulo: 'Abrir', icone: Eye, aoClicar: aoAbrir }]}
            />
          )}
        </>
      )}
    </section>
  );
}
