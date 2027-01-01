'use client';

import { useState } from 'react';
import { Eye } from 'lucide-react';
import { SemLinha } from '@/components/salao/lista-das-placas';
import { FiltroBusca, Filtros, ListaDados, NomeComApoio, Selo, semAcento, Situacoes, texto2, TituloLista, type Situacao } from '@/components/ui/lista';
import { DO_CASO, naLista, SITUACOES_DO_CASO, textoDoCaso, type CasoNaLista } from '@/lib/caixa-conferido';

// CAIXA E CÂMERA › OS TURNOS QUE FUGIRAM DO COMUM, na ordem do servidor: o que falta olhar vem primeiro. Nenhuma coluna diz quem estava no turno.

const ID = 'caixa-casos';
const SITUACOES: Situacao<CasoNaLista>[] = SITUACOES_DO_CASO.map((s) => ({ rotulo: DO_CASO[s].filtro, filtro: (c) => c.situacao === s, tom: DO_CASO[s].tom === 'aviso' ? 'aviso' : undefined }));

export function OsTurnosQueFugiram({ casos, aoAbrir }: { casos: readonly CasoNaLista[]; aoAbrir: (c: CasoNaLista) => void }) {
  const [busca, setBusca] = useState('');
  const [sit, setSit] = useState(-1);
  const procura = semAcento(busca.trim());
  const base = casos.filter((c) => !procura || semAcento(textoDoCaso(c)).includes(procura));
  const linhas = sit < 0 ? base : base.filter(SITUACOES[sit].filtro);
  return (
    <section aria-labelledby={ID} className="space-y-3">
      <TituloLista id={ID} titulo="Os turnos que fugiram do comum" total={casos.length} mostrando={linhas.length} um="turno" varios="turnos" />
      <Situacoes base={base} opcoes={SITUACOES} valor={sit} aoMudar={setSit} todas={{ rotulo: 'Todos', filtro: () => true }} />
      <Filtros>
        <FiltroBusca id="caixa-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar pela loja ou pelo tipo" />
      </Filtros>
      {linhas.length === 0 ? (
        <SemLinha
          titulo="Nenhum caso com esse filtro"
          aoLimpar={() => {
            setBusca('');
            setSit(-1);
          }}
        />
      ) : (
        <ListaDados
          legenda="Os turnos com cancelamento ou sangria fora do comum, e quanto falta olhar"
          linhas={linhas}
          chave={(c) => c.id}
          nome={(c) => `${naLista(c).titulo}, ${naLista(c).onde}, ${c.quando}`}
          colunas={[
            { titulo: 'O quê', classe: 'min-w-44', celula: (c) => <NomeComApoio nome={naLista(c).titulo} apoio={naLista(c).onde} /> },
            { titulo: 'Quando', classe: 'min-w-36', celula: (c) => <ComApoio texto={naLista(c).quando} apoio={naLista(c).horas} /> },
            { titulo: 'O comum', classe: 'min-w-32', celula: (c) => <span className="break-words">{c.comum}</span> },
            { titulo: 'Falta olhar', classe: 'min-w-36', celula: (c) => <ComApoio texto={naLista(c).falta} apoio={naLista(c).valor} /> },
            { titulo: 'Situação', classe: 'min-w-36', celula: (c) => <ASituacao c={c} /> },
          ]}
          acoes={() => [{ rotulo: 'Abrir', icone: Eye, aoClicar: aoAbrir }]}
        />
      )}
    </section>
  );
}

function ComApoio({ texto, apoio }: { texto: string; apoio: string | null }) {
  return (
    <span className="inline-block min-w-0 break-words">
      {texto}
      {apoio && <span className={`block text-xs ${texto2}`}>{apoio}</span>}
    </span>
  );
}
function ASituacao({ c }: { c: CasoNaLista }) {
  return (
    <span className="inline-flex min-w-0 flex-col items-start gap-1">
      <Selo tom={DO_CASO[c.situacao].tom}>{DO_CASO[c.situacao].rotulo}</Selo>
      {c.deNovo && c.situacao !== 'explicado' && <span className={`text-xs ${texto2}`}>De novo neste caixa</span>}
    </span>
  );
}
