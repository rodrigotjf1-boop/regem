'use client';

import { useState } from 'react';
import { Eye } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, semAcento, Situacoes, texto2, TituloLista, type Situacao } from '@/components/ui/lista';
import { DA_PLACA, SITUACOES_DA_PLACA, type AbaDoSalao, type PlacaNaTela } from '@/lib/regras-do-salao';
import { ID_DO_TITULO, SeloDaPlaca } from './pecas';

// A LISTA DAS PLACAS, uma linha por placa e por loja: onde fica, a foto e a situação que o servidor decidiu.

const TOM = { falta: 'critico', trocar: 'aviso', foto: undefined, conferindo: undefined, ok: undefined } as const;

export function ListaDasPlacas({ aba, lojaInicial, aoAbrir }: { aba: Pick<AbaDoSalao, 'placas' | 'lojas' | 'semCidade'>; lojaInicial: string; aoAbrir: (p: PlacaNaTela) => void }) {
  const [busca, setBusca] = useState('');
  const [loja, setLoja] = useState(aba.lojas.length > 1 && aba.lojas.some((l) => l.id === lojaInicial) ? lojaInicial : '');
  const [sit, setSit] = useState(-1);
  const situacoes: Situacao<PlacaNaTela>[] = SITUACOES_DA_PLACA.map((s) => ({ rotulo: DA_PLACA[s].rotulo, filtro: (p) => p.situacao === s, tom: TOM[s] }));
  const procura = semAcento(busca.trim());
  const base = aba.placas.filter((p) => (!loja || p.lojaId === loja) && (!procura || semAcento(`${p.nome} ${p.onde}`).includes(procura)));
  const linhas = sit < 0 ? base : base.filter(situacoes[sit].filtro);
  const limpar = () => {
    setBusca('');
    setLoja('');
    setSit(-1);
  };
  // Sem a cidade da loja, nenhuma regra entra na conta: a lista vazia não é "tudo certo", nem um filtro que não achou.
  if (!aba.placas.length)
    return (
      <Card className="space-y-1 p-8 text-center text-sm">
        <h2 id={ID_DO_TITULO} tabIndex={-1} className="font-display text-lg font-bold outline-none">
          Nenhuma placa na lista ainda
        </h2>
        <p>{aba.semCidade ? 'Quando o Regem souber a cidade da loja, as placas dela aparecem aqui.' : 'A DMS ainda está lendo as regras da sua cidade.'}</p>
      </Card>
    );
  return (
    <section aria-labelledby={ID_DO_TITULO} className="space-y-3">
      <TituloLista id={ID_DO_TITULO} titulo="As placas e os avisos" total={aba.placas.length} mostrando={linhas.length} um="placa" varios="placas" />
      <Situacoes base={base} opcoes={situacoes} valor={sit} aoMudar={setSit} todas={{ rotulo: 'Todas', filtro: () => true }} />
      <Filtros>
        <FiltroBusca id="salao-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar pelo nome" />
        {aba.lojas.length > 1 && (
          <FiltroSelect id="salao-loja" rotulo="Loja" todos="Todas as lojas" opcoes={aba.lojas.map((l) => ({ v: l.id, rotulo: l.nome }))} valor={loja} aoMudar={setLoja} />
        )}
      </Filtros>
      {linhas.length === 0 ? (
        <SemLinha titulo="Nenhuma placa com esse filtro" aoLimpar={limpar} />
      ) : (
        <ListaDados
          legenda="As placas e os avisos que a lei pede, com a foto de cada loja"
          linhas={linhas}
          chave={(p) => `${p.lojaId}:${p.placa}`}
          nome={(p) => `${p.nome}, ${p.loja}`}
          colunas={[
            { titulo: 'Placa ou aviso', classe: 'min-w-56', celula: (p) => <NomeComApoio nome={p.nome} apoio={p.loja} /> },
            { titulo: 'Onde fica', classe: 'min-w-44', celula: (p) => <span className="break-words">{p.onde}</span> },
            {
              titulo: 'A foto',
              classe: 'min-w-56',
              celula: (p) => (
                <span className="inline-block min-w-0 break-words">
                  {p.linhas[0]}
                  {p.linhas[1] && <span className={`block text-xs ${texto2}`}>{p.linhas[1]}</span>}
                </span>
              ),
            },
            { titulo: 'Situação', classe: 'min-w-36', celula: (p) => <SeloDaPlaca situacao={p.situacao} /> },
          ]}
          acoes={() => [{ rotulo: 'Abrir', icone: Eye, aoClicar: aoAbrir }]}
        />
      )}
    </section>
  );
}

/** O filtro que não achou nada, com a saída ao lado. */
export function SemLinha({ titulo, aoLimpar }: { titulo: string; aoLimpar: () => void }) {
  return (
    <Card className="flex flex-wrap items-center justify-center gap-3 p-8 text-center text-sm">
      <span>
        <b className="block">{titulo}</b>
        Mude a busca, o filtro ou a situação.
      </span>
      <Button type="button" variant="outline" size="sm" onClick={aoLimpar}>
        Limpar filtros
      </Button>
    </Card>
  );
}
