'use client';

import { useState } from 'react';
import { Eye } from 'lucide-react';
import { DO_PEDIDO, haQuantoPronto, horaDe, lojaDe, nomeDaLoja, numeroDe, oPedido, ondeVai, quemLeva, SITUACOES_DO_PEDIDO, type PedidoPronto, type QuemLeva, type SituacaoDoPedido } from '@/lib/entregador-de-fora';
import { Numero } from '@/components/preparo/pecas';
import { FiltroBusca, Filtros, ListaDados, NomeComApoio, Selo, semAcento, Situacoes, texto2, TituloLista, Vazio } from '@/components/ui/lista';

// OS PEDIDOS PRONTOS, no modelo do Estoque. A ordem das linhas é a do servidor: o que pede uma pessoa vem primeiro.

export const ID_DOS_PEDIDOS = 'defora-pedidos';
/** As do desenho ficam sempre à vista; as outras, só quando existem. */
const SEMPRE: ReadonlySet<SituacaoDoPedido> = new Set(['fora', 'teto', 'casa']);

export function OsPedidosProntos({ r, aoAbrir }: { r: QuemLeva; aoAbrir: (id: string) => void }) {
  const [busca, setBusca] = useState('');
  // Pela chave, e não pela posição: as situações à vista mudam quando a lista relê.
  const [filtro, setFiltro] = useState<SituacaoDoPedido | null>(null);
  const procura = semAcento(busca);
  const base = r.pedidos.filter((p) => !procura || semAcento(`${p.numero ?? ''} ${p.bairro ?? ''} ${nomeDaLoja(p.lojaId, r.lojas)}`).includes(procura));
  const chaves = SITUACOES_DO_PEDIDO.filter((s) => SEMPRE.has(s) || s === filtro || r.pedidos.some((p) => p.situacao === s));
  const vistas = filtro ? base.filter((p) => p.situacao === filtro) : base;
  const limpar = () => {
    setBusca('');
    setFiltro(null);
  };
  return (
    <section aria-labelledby={ID_DOS_PEDIDOS} className="space-y-3">
      <TituloLista id={ID_DOS_PEDIDOS} titulo="Os pedidos prontos" total={r.pedidos.length} mostrando={vistas.length} um="pedido" varios="pedidos" />
      <Situacoes
        base={base}
        opcoes={chaves.map((s) => ({ rotulo: DO_PEDIDO[s].nome, filtro: (p: PedidoPronto) => p.situacao === s, tom: DO_PEDIDO[s].tom === 'critico' ? ('critico' as const) : DO_PEDIDO[s].tom === 'aviso' ? ('aviso' as const) : undefined }))}
        valor={filtro ? chaves.indexOf(filtro) : -1}
        aoMudar={(i) => setFiltro(i < 0 ? null : chaves[i])}
        todas={{ rotulo: 'Todos', filtro: () => true }}
      />
      <Filtros>
        <FiltroBusca id={`${ID_DOS_PEDIDOS}-busca`} valor={busca} aoMudar={setBusca} placeholder="Buscar pelo número ou pelo bairro" />
      </Filtros>
      {vistas.length ? (
        <ListaDados
          legenda="Os pedidos prontos, a hora prometida e quem pode levar"
          linhas={vistas}
          chave={(p) => p.id}
          nome={oPedido}
          colunas={[
            { titulo: 'Pedido', classe: 'min-w-56', celula: (p) => <NomeComApoio nome={<span className="font-mono">{numeroDe(p)}</span>} apoio={ondeVai(p, r.lojas)} /> },
            {
              titulo: 'Prometido',
              celula: (p) => (
                <span className="inline-block">
                  {p.prometidoEm ? <Numero>{horaDe(p.prometidoEm, lojaDe(p, r).fuso)}</Numero> : 'Sem hora'}
                  <span className={`block text-xs ${texto2}`}>{haQuantoPronto(p, r.agora)}</span>
                </span>
              ),
            },
            { titulo: 'Quem leva', classe: 'min-w-44', celula: (p) => <span className="break-words">{quemLeva(p, r)}</span> },
            { titulo: 'Situação', celula: (p) => <Selo tom={DO_PEDIDO[p.situacao].tom}>{DO_PEDIDO[p.situacao].nome}</Selo> },
          ]}
          acoes={() => [{ rotulo: 'Abrir', icone: Eye, aoClicar: (p) => aoAbrir(p.id) }]}
        />
      ) : (
        <Vazio aoLimpar={limpar} />
      )}
    </section>
  );
}
