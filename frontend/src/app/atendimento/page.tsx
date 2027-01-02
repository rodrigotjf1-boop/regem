'use client';

import { useCallback, useEffect, useState } from 'react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { getCategoria } from '@/lib/api';
import { idDaConversa, relerFila, useFilaDeAtendimento } from '@/lib/atendimento';
import { cn } from '@/lib/utils';
import { Shell } from '@/components/app-shell/shell';
import { ComoFuncionaOChatDoIfood, useChatDoIfood } from '@/components/atendimento/chat-do-ifood';
import { ComentariosDoInstagram } from '@/components/atendimento/comentarios-do-instagram';
import { ConversaDoPedido } from '@/components/atendimento/conversa-do-pedido';
import { porOndeOChatPassa } from '@/components/atendimento/faixa-da-ponte';
import { TestarAtendente } from '@/components/atendimento/testar-atendente';
import { AvisosDoAlto } from '@/components/atendimento/limpo/avisos-do-alto';
import { CasoAberto } from '@/components/atendimento/limpo/caso-aberto';
import { CasoDoEndereco } from '@/components/atendimento/limpo/caso-do-endereco';
import { ConversaSemCaso } from '@/components/atendimento/limpo/conversa-sem-caso';
import { FilaDeCasos } from '@/components/atendimento/limpo/fila-de-casos';
import { itensDoMais } from '@/components/atendimento/limpo/itens-do-mais';
import { MenuMais } from '@/components/atendimento/limpo/menu-mais';
import { NadaAberto } from '@/components/atendimento/limpo/nada-aberto';
import { PorOndeOChatPassa } from '@/components/atendimento/limpo/por-onde-o-chat-passa';
import { useAberto } from '@/components/atendimento/limpo/use-aberto';
import { useCancelamentosParaContestar } from '@/components/atendimento/limpo/use-cancelamentos-para-contestar';
import { useComentariosDoInstagram } from '@/components/atendimento/limpo/use-comentarios-do-instagram';
import { useConversasAgora } from '@/components/atendimento/limpo/use-conversas-agora';
import { useFilaNaTela } from '@/components/atendimento/limpo/use-fila-na-tela';
import { useQuemTeveProblema } from '@/components/atendimento/limpo/use-quem-teve-problema';
import { useRascunhos } from '@/components/atendimento/limpo/use-rascunhos';

// CENTRAL DE ATENDIMENTO: a fila de um lado, o caso do outro, e o resto em gavetas, menus e filtros (desenho do dono, 30/12/2026).
// A fila vem do alerta do Shell (uma leitura só); o que cada perfil pode é o servidor que confere, a tela só esconde.

/** Quem responde ao cliente e assume a conversa do robô. */
const GESTAO = ['presidente', 'gerente', 'supervisao'];

export default function AtendimentoPage() {
  const fila = useFilaDeAtendimento();
  const { casos, eu, ponte } = fila;

  // A hora e o perfil só depois de montar (V35). `undefined` = ainda não li o perfil.
  const [agora, setAgora] = useState<number | null>(null);
  const [categoria, setCategoria] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    setCategoria(getCategoria());
    setAgora(Date.now());
    const relogio = setInterval(() => setAgora(Date.now()), 1000);
    void relerFila();
    return () => clearInterval(relogio);
  }, []);
  const podeResponder = GESTAO.includes(categoria ?? '');
  const gestao = categoria === 'presidente' || categoria === 'gerente';

  const chatIfood = useChatDoIfood();
  const { comentarios, ler: lerComentarios, contar: contarComentarios } = useComentariosDoInstagram(gestao);
  const cancelamentos = useCancelamentosParaContestar();
  const problemas = useQuemTeveProblema();
  const agoraMesmo = useConversasAgora(casos, ponte?.ligada === true);
  const tela = useFilaNaTela(fila, agoraMesmo.existe, agora);
  const aberto = useAberto(fila, tela, agoraMesmo);
  const rascunhos = useRascunhos();
  const [janela, setJanela] = useState<'comentarios' | 'testar' | 'chat-ifood' | 'ponte' | null>(null);
  const fecharJanela = () => setJanela(null);

  const { caso, conversa, duplo, naConversa, irPara, escolherCaso } = aberto;
  const abrirDoEndereco = useCallback(
    (id: string) => {
      irPara('fila');
      escolherCaso(id);
    },
    [irPara, escolherCaso],
  );
  const abrirNaAba = (id: string, aba: 'abertos' | 'comigo') => {
    irPara('fila');
    tela.setAba(aba);
    aberto.abrirCaso(id);
  };

  const depoisDeMudar = async () => {
    await relerFila();
    if (tela.vista === 'resolvidos') await tela.lerResolvidos();
  };
  // `null` = não deu (outra pessoa assumiu, a conversa saiu do chat): só relê as duas listas.
  const depoisDeAssumir = async (casoId: string | null) => {
    await relerFila();
    void agoraMesmo.ler();
    if (casoId) abrirNaAba(casoId, 'comigo');
  };

  const passagem = porOndeOChatPassa(ponte, agora);
  const aoVoltar = duplo === false ? aberto.voltar : aberto.soOCaso ? () => aberto.setSoOCaso(false) : undefined;
  const lista = naConversa ? { lida: agoraMesmo.conversas !== null, erro: agoraMesmo.erro } : tela;

  return (
    <Shell
      title="Atendimento"
      compacto
      alturaCheia
      actions={
        <>
          {aberto.podeEsconderAFila && (
            <button
              type="button"
              aria-pressed={aberto.soOCaso}
              onClick={() => aberto.setSoOCaso(!aberto.soOCaso)}
              className="inline-flex h-11 items-center gap-2 rounded-md px-3 text-sm font-semibold hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {aberto.soOCaso ? <PanelLeftOpen aria-hidden="true" className="h-5 w-5" /> : <PanelLeftClose aria-hidden="true" className="h-5 w-5" />}
              <span className="max-[1279px]:sr-only">Só o atendimento</span>
            </button>
          )}
          <MenuMais
            itens={itensDoMais({
              gestao,
              comentarios,
              cancelamentos,
              problemas,
              chatIfood,
              ponte: passagem,
              aoAbrirComentarios: () => setJanela('comentarios'),
              aoTestar: () => setJanela('testar'),
              aoExplicarOChat: () => setJanela('chat-ifood'),
              aoExplicarAPonte: () => setJanela('ponte'),
            })}
          />
        </>
      }
    >
      <CasoDoEndereco aoPedir={abrirDoEndereco} />
      {/* `?pedido=…`: a conversa do pedido do iFood e da 99, pelo botão do Painel do Delivery e da Retirada. */}
      <ConversaDoPedido aoAbrirCaso={abrirDoEndereco} textoDe={rascunhos.textoDe} guardarTexto={rascunhos.guardar} />
      <AvisosDoAlto fila={fila} chatIfood={chatIfood.aviso} agora={agora} />

      {/* O botão do chat oficial do iFood fica no canto de baixo, por cima da tela: com ele aberto, o Enviar e o fim do que rola saem de lá. */}
      <div
        ref={aberto.corpo}
        className={cn(
          'flex min-h-[22rem] w-full min-w-0 flex-1 basis-0 overflow-hidden',
          chatIfood.aberto && 'max-[859px]:pb-9 min-[860px]:[&_[data-escrever]]:pr-24 [&_[data-rola]]:pb-24',
        )}
      >
        <FilaDeCasos
          fila={fila}
          tela={tela}
          agoraMesmo={agoraMesmo}
          agora={agora}
          escondida={aberto.filaEscondida}
          larguraInteira={duplo === false}
          casoAberto={caso?.id ?? null}
          conversaAberta={conversa ? idDaConversa(conversa) : null}
          comRascunho={rascunhos.comRascunho}
          aoAbrirCaso={aberto.abrirCaso}
          aoAbrirConversa={aberto.abrirConversa}
          aoIr={irPara}
        />

        {!naConversa && caso && categoria !== undefined && (
          <CasoAberto
            key={`caso-${caso.id}`}
            caso={caso}
            agora={agora}
            eu={eu}
            ponte={ponte}
            triagemDaLoja={fila.triagem}
            podeResponder={podeResponder}
            escondido={aberto.direitaEscondida}
            textoGuardado={rascunhos.textoDe(caso.id)}
            aoMudarTexto={(texto) => rascunhos.guardar(caso.id, texto)}
            aoMexer={() => escolherCaso(caso.id)}
            aoMudar={depoisDeMudar}
            aoVoltar={aoVoltar}
          />
        )}
        {naConversa && conversa && categoria !== undefined && (
          <ConversaSemCaso
            conversa={conversa}
            roboResponde={agoraMesmo.roboResponde}
            podeAssumir={podeResponder}
            escondida={aberto.direitaEscondida}
            aoAssumir={depoisDeAssumir}
            aoMexer={() => aberto.escolherConversa(idDaConversa(conversa))}
            aoVoltar={aoVoltar}
          />
        )}
        {duplo && !(naConversa ? conversa : caso) && <NadaAberto naConversa={naConversa} lida={lista.lida} erro={lista.erro} />}
      </div>

      {janela === 'testar' && <TestarAtendente aoFechar={fecharJanela} />}
      {janela === 'comentarios' && (
        <ComentariosDoInstagram
          podeAgir={gestao}
          aoContar={contarComentarios}
          aoFechar={() => {
            fecharJanela();
            void lerComentarios();
          }}
          aoAbrirCaso={(id) => {
            fecharJanela();
            abrirNaAba(id, 'abertos');
          }}
        />
      )}
      {janela === 'chat-ifood' && <ComoFuncionaOChatDoIfood aoFechar={fecharJanela} />}
      {janela === 'ponte' && passagem && <PorOndeOChatPassa texto={passagem.texto} aoFechar={fecharJanela} />}
    </Shell>
  );
}
