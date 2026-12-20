'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FiltroBusca, Filtros, NomeComApoio, Selo, SituacoesContadas, TituloLista, Vazio, semAcento, texto2 } from '@/components/ui/lista';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { SkeletonList } from '@/components/ui/skeleton';
import type { EntregadorNaLista } from '@/lib/api-entregadores';
import { DiasComEntrega } from './dias-com-entrega';
import { linhaDoUltimoTurno, linhaDoVinculo, selosDaLinha } from './textos';
import type { LeituraDosEntregadores } from './use-entregadores';

// DELIVERY › ENTREGADORES, A LISTA (frente 5 da contratação; protótipo `mockups/regem-contratacao-intermitente.html`, aba
// "Entregadores"): o vínculo, o último turno com o km, a pasta do motofrete e a NFS-e de cada um, com a gaveta no "Abrir". A
// lista chega inteira: a busca e as situações filtram na tela, sobre as mesmas linhas que elas contam. "Não li" nunca vira
// "nenhum entregador" (V37). No servidor da loja ela não existe: a tela diz onde abrir.

const SITUACOES: { rotulo: string; filtro: (e: EntregadorNaLista) => boolean; sempre: boolean }[] = [
  { rotulo: 'Intermitente', filtro: (e) => e.vinculo === 'intermitente', sempre: true },
  { rotulo: 'MEI prestador', filtro: (e) => e.vinculo === 'mei', sempre: true },
  { rotulo: 'Outros vínculos', filtro: (e) => e.vinculo !== 'intermitente' && e.vinculo !== 'mei', sempre: false },
];

function Linha({ e, podeAbrir, aoAbrir }: { e: EntregadorNaLista; podeAbrir: boolean; aoAbrir: () => void }) {
  return (
    <li className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-3">
      <div className="min-w-0 flex-1 basis-64 text-sm">
        <NomeComApoio nome={e.nome} apoio={linhaDoVinculo(e)} />
        <span className={`block text-xs ${texto2}`}>{linhaDoUltimoTurno(e)}</span>
      </div>
      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
        {selosDaLinha(e).map((s) => (
          <Selo key={s.texto} tom={s.tom} quebrar>
            {s.texto}
          </Selo>
        ))}
        {podeAbrir && (
          <Button type="button" variant="outline" size="sm" onClick={aoAbrir} aria-label={`Abrir ${e.nome}`}>
            Abrir
          </Button>
        )}
      </div>
    </li>
  );
}

export function ListaDeEntregadores({ leitura, aoAbrir }: { leitura: LeituraDosEntregadores; aoAbrir: (colaboradorId: string) => void }) {
  const { estado, dados, motivo, reler } = leitura;
  const [situacao, setSituacao] = useState(-1);
  const [busca, setBusca] = useState('');

  if (NO_SERVIDOR_DA_LOJA)
    return (
      <Card className="p-4 text-sm" role="note">
        <h2 id="entregadores-titulo" tabIndex={-1} className="font-display text-xl font-bold outline-none">
          Entregadores
        </h2>
        <p className={`mt-1 ${texto2}`}>
          O vínculo, a pasta do motofrete, o km e a NFS-e de cada entregador ficam no Regem na nuvem. Abra esta mesma tela por lá.
        </p>
      </Card>
    );

  const todos = dados?.entregadores ?? [];
  const opcoes = SITUACOES.filter((s) => s.sempre || todos.some(s.filtro));
  const procurado = semAcento(busca);
  const linhas = todos.filter((e) => (situacao < 0 || opcoes[situacao]?.filtro(e) !== false) && (!procurado || semAcento(e.nome).includes(procurado)));
  const limpar = () => {
    setBusca('');
    setSituacao(-1);
  };

  return (
    <div className="space-y-4">
      <section className="space-y-3" aria-labelledby="entregadores-titulo">
        {dados ? (
          <TituloLista id="entregadores-titulo" titulo="Entregadores" total={todos.length} mostrando={linhas.length} um="entregador" varios="entregadores" />
        ) : (
          <h2 id="entregadores-titulo" tabIndex={-1} className="font-display text-xl font-bold outline-none">
            Entregadores
          </h2>
        )}
        {todos.length > 0 && (
          <>
            <Filtros emLinha>
              <FiltroBusca id="entregador-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar entregador" />
            </Filtros>
            <SituacoesContadas
              todas={{ rotulo: 'Todos', n: todos.length }}
              opcoes={opcoes.map((s) => ({ rotulo: s.rotulo, n: todos.filter(s.filtro).length }))}
              valor={situacao}
              aoMudar={setSituacao}
            />
          </>
        )}

        {estado === 'carregando' && !dados && (
          <div role="status" className="space-y-2">
            <p className={`text-sm ${texto2}`}>Lendo os entregadores…</p>
            <SkeletonList rows={3} />
          </div>
        )}
        {estado === 'erro' && (
          <Card className="flex flex-wrap items-center gap-3 border-l-4 border-l-destructive p-4 text-sm" role="alert">
            <span className="min-w-0 flex-1 basis-60 break-words">
              {dados ? 'Não deu para reler os entregadores agora. A lista abaixo é a da última leitura.' : 'Não deu para ler os entregadores agora. Nada foi mexido.'}
              {motivo && <span className={`block text-xs ${texto2}`}>{motivo}</span>}
            </span>
            <Button type="button" variant="outline" size="sm" onClick={reler}>
              Tentar de novo
            </Button>
          </Card>
        )}

        {dados && todos.length === 0 && estado === 'ok' && (
          <Vazio>
            <span>
              <b className="block text-foreground">Nenhum entregador cadastrado</b>
              Cadastre um colaborador com função &quot;entregador&quot; e escolha o vínculo: intermitente ou MEI prestador.
            </span>
          </Vazio>
        )}
        {linhas.length > 0 && (
          <ul className={`m-0 list-none space-y-2 p-0 ${estado === 'ok' ? '' : 'opacity-60'}`} aria-busy={estado === 'carregando'}>
            {linhas.map((e) => (
              <Linha key={e.colaboradorId} e={e} podeAbrir={dados?.podeEditar === true} aoAbrir={() => aoAbrir(e.colaboradorId)} />
            ))}
          </ul>
        )}
        {todos.length > 0 && linhas.length === 0 && <Vazio aoLimpar={limpar} />}
      </section>

      {dados && todos.length > 0 && <DiasComEntrega hoje={dados.hoje} />}
    </div>
  );
}
