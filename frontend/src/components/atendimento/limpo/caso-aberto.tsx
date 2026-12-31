'use client';

import { useState } from 'react';
import { ArrowRightLeft, ExternalLink, Hand, History, Hourglass, Info, ListOrdered, MessageCircle, Motorbike, ReceiptText } from 'lucide-react';
import { useEntregadorDoCaso } from '@/components/atendimento/avisar-o-entregador';
import { MudarONivel } from '@/components/atendimento/mudar-o-nivel';
import { api } from '@/lib/api';
import { tituloDoCaso, type CasoDaFila, type SituacaoDaPonte } from '@/lib/atendimento';
import { numeroDoWhatsapp } from '@/lib/endereco-do-caso';
import type { TriagemDaLoja } from '@/lib/triagem';
import { cn } from '@/lib/utils';
import { useAcoesDoCaso } from './acoes-do-caso';
import { CabecalhoDoCaso, type Folga } from './cabecalho-do-caso';
import { ConversaEscolhida } from './conversa-escolhida';
import { DecisaoDoCaso } from './decisao-do-caso';
import { FaixaDeContexto } from './faixa-de-contexto';
import { GavetaDoEntregador } from './gaveta-do-entregador';
import { GavetaDoHistorico } from './gaveta-do-historico';
import { GavetaDoPedido } from './gaveta-do-pedido';
import { GavetaDosDetalhes } from './gaveta-dos-detalhes';
import type { ItemDoMenu } from './menu';
import { PassarCaso } from './passar-caso';
import { regrasDoCaso } from './regras-do-caso';
import { ResolverCaso } from './resolver-caso';
import { SemConversa } from './sem-conversa';
import { SemEscrever } from './sem-escrever';
import type { GavetaDoCaso } from './tipos';
import { useHistoricoDoCliente } from './use-historico-do-cliente';
import { useLargura } from './use-largura';
import { usePedidoDoCaso } from './use-pedido-do-caso';
import { useRespostaDoEntregador } from './use-resposta-do-entregador';

const folgaDe = (largura: number | null): Folga => (largura === null || largura >= 660 ? 'larga' : largura >= 520 ? 'media' : 'estreita');

/**
 * A REGIÃO DO CASO: o cabeçalho, do que se trata, o que pede decisão e a conversa ocupando o resto. Quem usa põe `key` com o id do caso:
 * trocar de caso fecha as gavetas do anterior e nunca leva um texto dele junto.
 */
/** As quatro partes da faixa lado a lado, com "2 reclamações" inteiro na dela. */
const CABEM_QUATRO = 760;

export function CasoAberto({
  caso: c,
  agora,
  eu,
  ponte,
  triagemDaLoja,
  podeResponder,
  escondido,
  textoGuardado,
  aoMudarTexto,
  aoMexer,
  aoMudar,
  aoVoltar,
}: {
  caso: CasoDaFila;
  agora: number | null;
  eu: string | null;
  ponte: SituacaoDaPonte | null;
  triagemDaLoja: TriagemDaLoja;
  /** A gestão responde ao cliente (o servidor confere). */
  podeResponder: boolean;
  escondido: boolean;
  textoGuardado?: string;
  aoMudarTexto: (texto: string) => void;
  /** A pessoa tocou no caso: ele deixa de ser "o primeiro da fila" e passa a ser o escolhido. */
  aoMexer: () => void;
  aoMudar: () => Promise<void>;
  /** Só com uma região por vez. */
  aoVoltar?: () => void;
}) {
  const [regiao, largura] = useLargura<HTMLElement>();
  const folga = folgaDe(largura);
  const [gaveta, setGaveta] = useState<GavetaDoCaso | null>(null);
  const [paraOEntregador, setParaOEntregador] = useState('');
  const [dialogo, setDialogo] = useState<'passar' | 'resolver' | 'nivel' | null>(null);
  const [semPainel, setSemPainel] = useState(false);
  const [rascunho, setRascunho] = useState<{ texto: string; n: number } | null>(null);

  const leitura = usePedidoDoCaso(c.id, !!c.pedidoId, c.pedidoStatus);
  const pedido = leitura.pedido;
  const historico = useHistoricoDoCliente(c.id);
  const r = regrasDoCaso(c, { ponteLigada: ponte?.ligada === true, podeResponder, semPainel });
  const acoes = useAcoesDoCaso(c, { eu, aoMudar, abrirPassar: () => setDialogo('passar'), abrirResolver: () => setDialogo('resolver') });

  // Com o pedido na rua, a leitura do entregador corre sozinha: a troca de quem leva e a resposta dele aparecem sem abrir a gaveta.
  const naRua = !!c.pedidoId && (c.pedidoStatus ?? pedido?.situacao) === 'despachado' && pedido?.tipo !== 'retirada';
  const doEntregador = useEntregadorDoCaso(c.id, naRua || gaveta === 'entregador');
  const quemLeva = doEntregador.dados ? doEntregador.dados.entregador && (doEntregador.dados.entregador.nome ?? 'Entregador') : pedido?.entregador ?? null;
  const entregadorNaRua = naRua ? quemLeva : null;
  const respondeu = useRespostaDoEntregador(c.id, doEntregador.dados, gaveta === 'entregador');
  const falarComOEntregador = (texto = '') => {
    setParaOEntregador(texto);
    setGaveta('entregador');
    if (naRua) doEntregador.ler(); // já estava lendo de tempo em tempo: quem abre vê o de agora
  };
  const abrir = (g: GavetaDoCaso) => (g === 'entregador' ? falarComOEntregador() : setGaveta(g));

  const podeMudarONivel = r.aberto && !!c.triagem;
  const numeroNoWhatsapp = r.noWhatsapp && podeResponder ? numeroDoWhatsapp(c.telefone) : '';
  const itens: ItemDoMenu[] = [
    ...(acoes.pode.assumirOuPassar && !c.responsavelId ? [{ chave: 'assumir', rotulo: 'Assumir', icone: <Hand />, desligado: acoes.enviando, aoTocar: acoes.assumir }] : []),
    ...(acoes.pode.assumirOuPassar ? [{ chave: 'passar', rotulo: 'Passar o caso', icone: <ArrowRightLeft />, desligado: acoes.enviando, aoTocar: acoes.passar }] : []),
    ...(acoes.pode.aguardar
      ? [
          c.situacao === 'aguardando'
            ? { chave: 'aguardar', rotulo: 'Parar de aguardar', icone: <Hourglass />, desligado: acoes.enviando, aoTocar: acoes.pararDeAguardar }
            : { chave: 'aguardar', rotulo: 'Aguardar o cliente', icone: <Hourglass />, desligado: acoes.enviando, aoTocar: acoes.aguardar },
        ]
      : []),
    ...(podeMudarONivel ? [{ chave: 'nivel', rotulo: 'Mudar o nível', icone: <ListOrdered />, aoTocar: () => setDialogo('nivel') }] : []),
    { chave: 'detalhes', rotulo: 'Ver detalhes do atendimento', icone: <Info />, aoTocar: () => abrir('problema') },
    // Sempre aqui, mesmo sem nada para mostrar: a faixa só o mostra quando há, e quem procura precisa saber que não há.
    { chave: 'historico', rotulo: 'Histórico do cliente', icone: <History />, aoTocar: () => abrir('historico') },
    ...(c.pedidoId ? [{ chave: 'pedido', rotulo: 'Ver o pedido', icone: <ReceiptText />, aoTocar: () => abrir('pedido') }] : []),
    // O caso resolvido e o pedido que já voltou da rua guardam a conversa com quem levou.
    ...(c.pedidoId && pedido?.tipo !== 'retirada'
      ? [{ chave: 'entregador', rotulo: r.aberto ? 'Falar com o entregador' : 'Avisos ao entregador', icone: <Motorbike />, aoTocar: () => abrir('entregador') }]
      : []),
    ...(c.pedidoNumero || c.pedidoNaPlataforma ? [{ chave: 'delivery', rotulo: 'Abrir no Delivery', icone: <ExternalLink />, href: '/delivery', separador: true }] : []),
    ...(numeroNoWhatsapp
      ? [{ chave: 'whatsapp', rotulo: 'Abrir no WhatsApp', icone: <MessageCircle />, href: `/whatsapp?numero=${numeroNoWhatsapp}`, separador: !(c.pedidoNumero || c.pedidoNaPlataforma) }]
      : []),
  ];

  return (
    <>
      <section
        ref={regiao}
        data-caso-aberto={c.id}
        aria-label={tituloDoCaso(c)}
        tabIndex={-1}
        hidden={escondido}
        onPointerDownCapture={aoMexer}
        onFocusCapture={aoMexer}
        className={cn('flex min-h-0 min-w-0 flex-1 flex-col bg-card outline-none', escondido && 'hidden')}
      >
        <CabecalhoDoCaso caso={c} folga={folga} acoes={acoes} itens={itens} eu={eu} aoVoltar={aoVoltar} />
        <FaixaDeContexto caso={c} situacaoDoPedido={c.pedidoStatus ?? pedido?.situacao ?? null} entregador={entregadorNaRua} respondeu={respondeu} historico={historico.dados} folga={folga} cabemQuatro={largura === null || largura >= CABEM_QUATRO} aoAbrir={abrir} />
        <div data-rola={r.conversa ? undefined : ''} className={cn('flex min-h-0 min-w-0 flex-1 flex-col', !r.conversa && 'overflow-y-auto overflow-x-hidden overscroll-contain')}>
          <DecisaoDoCaso
            caso={c}
            regras={r}
            agora={agora}
            podeResponder={podeResponder}
            aoMudar={aoMudar}
            aoFalar={(texto) => setRascunho((antes) => ({ texto, n: (antes?.n ?? 0) + 1 }))}
            aoFicarSemPainel={() => setSemPainel(true)}
          />
          {r.conversa ? (
            <ConversaEscolhida
              caso={c}
              regras={r}
              podeResponder={podeResponder}
              rascunho={rascunho}
              textoGuardado={textoGuardado}
              aoMudarTexto={aoMudarTexto}
              antesDeEnviar={acoes.assumirAntesDeEnviar}
              aoEncaminhar={entregadorNaRua && r.aberto ? falarComOEntregador : undefined}
            />
          ) : (
            <SemConversa caso={c} regras={r} />
          )}
        </div>
        {!r.conversa && <SemEscrever caso={c} />}
      </section>

      {/* Fora da região: escondida no estreito, ela levaria junto o que estivesse aberto por cima. */}
      {gaveta === 'problema' && (
        <GavetaDosDetalhes
          caso={c}
          regras={r}
          agora={agora}
          eu={eu}
          triagemDaLoja={triagemDaLoja}
          aoMudar={aoMudar}
          aoVerPedido={c.pedidoId ? () => abrir('pedido') : undefined}
          aoFechar={() => setGaveta(null)}
        />
      )}
      {gaveta === 'pedido' && (
        <GavetaDoPedido leitura={leitura} aoFechar={() => setGaveta(null)} aoFalarComOEntregador={entregadorNaRua && r.aberto ? () => falarComOEntregador() : undefined} />
      )}
      {gaveta === 'historico' && <GavetaDoHistorico caso={c} leitura={historico} aoFechar={() => setGaveta(null)} />}
      {gaveta === 'entregador' && <GavetaDoEntregador caso={c} leitura={doEntregador} aberto={r.aberto} texto={paraOEntregador || undefined} aoFechar={() => setGaveta(null)} />}
      {dialogo === 'passar' && <PassarCaso caso={c} aoFechar={() => setDialogo(null)} aoPassar={aoMudar} />}
      {dialogo === 'nivel' && podeMudarONivel && <MudarONivel caso={c} triagemDaLoja={triagemDaLoja} aoFechar={() => setDialogo(null)} aoMudar={aoMudar} />}
      {dialogo === 'resolver' && (
        <ResolverCaso
          caso={c}
          enviando={acoes.enviando}
          aoFechar={() => setDialogo(null)}
          aoResolver={(marca) => {
            setDialogo(null);
            void acoes.fazer(() => api.resolverAtendimento(c.id, marca), marca ? 'Caso resolvido. O motivo entra nos Números do atendimento.' : 'Caso resolvido.');
          }}
        />
      )}
    </>
  );
}
