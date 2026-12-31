'use client';

import { useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { ListaDeConversas } from '@/components/atendimento/lista-de-conversas';
import { relerFila, resumoDasConversas, type useFilaDeAtendimento } from '@/lib/atendimento';
import { cn } from '@/lib/utils';
import { AbasDaFila, BuscaDaFila, OrdemDaLista, TituloDaFila } from './cabecalho-da-fila';
import { EtiquetasDoFiltro, FiltroDaFila } from './filtro-da-fila';
import { SEM_FILTRO, conversasVisiveis, etiquetasDosFiltros, passaNaAba, type VistaDaFila } from './filtros';
import { ListaDaFila } from './lista-da-fila';
import type { ConversasAgora } from './use-conversas-agora';
import type { FilaNaTela } from './use-fila-na-tela';

const LIGACAO =
  'flex min-h-11 w-full items-center justify-between gap-2 px-4 text-left text-sm text-secondary-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-5';

/** A REGIÃO DA FILA: o título, a busca, as três abas e a lista. Rola por dentro; o topo dela e o pé ficam. */
export function FilaDeCasos({
  fila,
  tela,
  agoraMesmo,
  agora,
  escondida,
  larguraInteira,
  casoAberto,
  conversaAberta,
  comRascunho,
  aoAbrirCaso,
  aoAbrirConversa,
  aoIr,
}: {
  fila: ReturnType<typeof useFilaDeAtendimento>;
  tela: FilaNaTela;
  /** As conversas sem caso ("Conversas agora"). */
  agoraMesmo: ConversasAgora;
  agora: number | null;
  escondida: boolean;
  larguraInteira: boolean;
  casoAberto: string | null;
  conversaAberta: string | null;
  comRascunho: ReadonlySet<string>;
  aoAbrirCaso: (id: string) => void;
  aoAbrirConversa: (id: string) => void;
  aoIr: (v: VistaDaFila) => void;
}) {
  const { casos, contagens, recados, paraOResponsavel, eu, triagem } = fila;
  const { vista, filtros } = tela;
  const [filtrando, setFiltrando] = useState(false);

  const responsaveis = useMemo(
    () => [...new Map(casos.filter((c) => c.responsavelId).map((c) => [c.responsavelId!, c.responsavelNome ?? 'Alguém'] as const)).entries()] as [string, string][],
    [casos],
  );
  const etiquetas = etiquetasDosFiltros(filtros, (id) => (id === eu ? 'você' : responsaveis.find(([r]) => r === id)?.[1] ?? 'alguém'));

  const conversas = agoraMesmo.conversas;
  const conversasNaLista = useMemo(() => (conversas ? conversasVisiveis(conversas, tela.busca, filtros.canal) : null), [conversas, tela.busca, filtros.canal]);

  // Antes da 1ª leitura, "…" e nunca 0: não ter lido não é não ter ninguém (V37).
  const conta = (n: number) => (fila.lida ? n : ('…' as const));
  const vistas = [
    { v: 'fila' as const, contagem: conta(casos.length) },
    ...(agoraMesmo.existe ? [{ v: 'conversas' as const, contagem: conversas ? conversas.length : ('…' as const) }] : []),
    ...(recados.length ? [{ v: 'abertura' as const, contagem: recados.length }] : []),
    ...(paraOResponsavel.length ? [{ v: 'responsavel' as const, contagem: paraOResponsavel.length }] : []),
    { v: 'resolvidos' as const, contagem: conta(contagens?.resolvidosHoje ?? 0) },
  ];

  const resumo = conversas ? resumoDasConversas(conversas, agoraMesmo) : '';
  const deOnde = [
    agoraMesmo.comWhatsapp ? 'WhatsApp' : '',
    agoraMesmo.comInstagram ? 'Direct do Instagram' : '',
    agoraMesmo.comMessenger ? 'Messenger' : '',
    agoraMesmo.comPonte ? 'chat do iFood e da 99' : '',
  ].filter(Boolean);

  return (
    <>
      <section
        data-fila
        aria-labelledby="titulo-fila"
        hidden={escondida}
        style={larguraInteira ? undefined : { width: 'clamp(320px, 28vw, 420px)' }}
        className={cn('flex min-h-0 min-w-0 flex-col bg-card', escondida && 'hidden', larguraInteira ? 'w-full' : 'flex-none border-r border-border')}
      >
        <div className="flex-none space-y-2.5 px-4 pb-2 pt-2 sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-x-3">
            <TituloDaFila vista={vista} vistas={vistas} aoIr={aoIr} />
            {vista === 'fila' && <OrdemDaLista ordem={tela.ordem} aoMudar={tela.setOrdem} />}
          </div>
          <BuscaDaFila valor={tela.busca} aoMudar={tela.setBusca} aoFiltrar={() => setFiltrando(true)} filtrando={etiquetas.length} />
          <EtiquetasDoFiltro etiquetas={etiquetas} aoTirar={(chave) => tela.mudarFiltros({ [chave]: SEM_FILTRO[chave] })} />
          {vista === 'conversas' && (
            <p className="break-words text-xs text-secondary-foreground">
              {deOnde.join(', ')} · última hora · sem caso aberto{resumo ? ` · ${resumo}` : ''}
            </p>
          )}
        </div>
        {vista === 'fila' && (
          <AbasDaFila
            aba={tela.aba}
            contagens={{
              abertos: conta(casos.length),
              comigo: conta(casos.filter((c) => passaNaAba(c, 'comigo', eu)).length),
              aguardando: conta(casos.filter((c) => passaNaAba(c, 'aguardando', eu)).length),
            }}
            aoMudar={tela.setAba}
          />
        )}

        <div data-rola className={cn('min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain', vista === 'conversas' && 'px-3 py-2', vista !== 'fila' && 'border-t border-border')}>
          {vista === 'conversas' ? (
            <ListaDeConversas
              conversas={conversasNaLista}
              erro={agoraMesmo.erro}
              vazioPorFiltro={(conversas?.length ?? 0) > 0}
              roboResponde={agoraMesmo.roboResponde}
              comWhatsapp={agoraMesmo.comWhatsapp}
              erroWhatsapp={agoraMesmo.whatsapp?.lida === false}
              selecionada={conversaAberta}
              agora={agora}
              aoAbrir={aoAbrirConversa}
              aoLimpar={() => {
                // Só o que vale aqui: a aba e os filtros da fila esperam a pessoa voltar.
                tela.setBusca('');
                tela.mudarFiltros({ canal: '' });
              }}
            />
          ) : (
            <ListaDaFila
              vista={vista}
              aba={tela.aba}
              casos={tela.visiveis}
              lida={tela.lida}
              erro={tela.erro}
              quantosNaBase={tela.quantosNaBase}
              filtrando={!!tela.busca.trim() || etiquetas.length > 0}
              agora={agora}
              eu={eu}
              aberto={casoAberto}
              comRascunho={comRascunho}
              aoAbrir={aoAbrirCaso}
              aoReler={() => void (vista === 'resolvidos' ? tela.lerResolvidos() : relerFila())}
              aoLimpar={tela.limpar}
            />
          )}
        </div>

        {vista === 'fila' && (recados.length > 0 || paraOResponsavel.length > 0) && (
          <div className="flex-none divide-y divide-border border-t border-border">
            {recados.length > 0 && (
              <button type="button" className={LIGACAO} onClick={() => aoIr('abertura')}>
                <span className="min-w-0 break-words">
                  {recados.length} {recados.length === 1 ? 'recado' : 'recados'} para a abertura
                </span>
                <ChevronRight aria-hidden="true" className="h-4 w-4 flex-none" />
              </button>
            )}
            {paraOResponsavel.length > 0 && (
              <button type="button" className={LIGACAO} onClick={() => aoIr('responsavel')}>
                <span className="min-w-0 break-words">
                  {paraOResponsavel.length} {paraOResponsavel.length === 1 ? 'recado' : 'recados'} para o responsável
                </span>
                <ChevronRight aria-hidden="true" className="h-4 w-4 flex-none" />
              </button>
            )}
          </div>
        )}
      </section>

      {filtrando && (
        <FiltroDaFila
          vista={vista}
          casos={casos}
          filtros={filtros}
          aoMudar={tela.mudarFiltros}
          aoLimpar={() => tela.mudarFiltros(SEM_FILTRO)}
          aoFechar={() => setFiltrando(false)}
          responsaveis={responsaveis}
          eu={eu}
          triagemDaLoja={triagem}
          agora={agora}
          quantos={vista === 'conversas' ? conversasNaLista?.length ?? 0 : tela.visiveis.length}
        />
      )}
    </>
  );
}
