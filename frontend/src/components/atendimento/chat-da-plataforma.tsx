'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { toast } from '@/lib/toast';
import { hora, type CasoDaFila } from '@/lib/atendimento';
import { TEXTO_MAX_DO_CHAT, temContatoProibido } from '@/lib/texto-do-chat';
import { CHAT_DA_99_FORA_30_MIN, CHAT_DA_99_NAO_ABRIU, LOJA_JA_FALOU_PELO_APP } from '@/lib/ponte-do-chat';
import { perguntaAntes } from '@/lib/treino-do-atendente';
import { useCopiloto } from '@/components/atendimento/botao-copiloto';
import { AreaDasMensagens, type AreaDasMensagensRef } from './limpo/area-das-mensagens';
import { Bolha } from './limpo/bolha';
import { Escrever } from './limpo/escrever';
import { LinhaDaConversa } from './limpo/linha-da-conversa';
import { MolduraDaConversa } from './limpo/moldura-da-conversa';
import { SemEscrever } from './limpo/sem-escrever';
import { SeparadorDoDia, diaQueComeca } from './limpo/separador-do-dia';
import type { ConversaNaTela } from './limpo/tipos';
import { useCorrigir } from './limpo/use-corrigir';
import { useTextoDaConversa } from './limpo/use-texto-da-conversa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CHAT DO iFOOD E DA 99 DENTRO DO CASO (ponte do chat, Etapa 2 — protótipo `mockups/regem-central-atendimento.html` v3,
// bloco "Chat do iFood com …"; na tela limpa, `mockups/regem-atendimento-limpo.html`). A conversa do pedido (o cliente, a
// loja pelo Gestor, os avisos automáticos e a equipe) e a resposta: ela entra na fila da PONTE, o programa do PC da loja que
// digita no chat da plataforma. Cada mensagem da loja mostra se saiu (✓ enviada), se está saindo ou esperando a ponte, ou por
// que não saiu. Relê a cada 5 s (como a conversa do WhatsApp do caso). No servidor da loja o servidor busca na nuvem; "não
// li" aparece diferente de "vazio" (V37).

type Mensagem = {
  id: string;
  direcao: 'entrada' | 'saida';
  autor: 'cliente' | 'loja' | 'robo' | 'equipe' | 'aviso';
  texto: string;
  estado: string;
  erro: string | null;
  motivo: string | null;
  quem: string | null;
  em: string;
  enviadoEm: string | null;
  /** F5 (mig 383): a fala é do ATENDENTE VIRTUAL (não uma frase pronta) — só ela tem "Corrigir". */
  roboIa?: boolean;
};
type Conversa = { disponivel: boolean; canal: 'ifood' | '99food' | null; ponte: { ligada: boolean; responde: boolean }; mensagens: Mensagem[] };

/** Pontos de partida para quem atende — vão para o campo; a pessoa ajusta e envia. */
const PRONTAS = [
  'Oi! Aqui é da equipe da loja. Já estamos vendo o seu pedido.',
  'Vou confirmar e já te respondo por aqui.',
  'Sentimos muito pelo transtorno.',
  'O entregador já está a caminho.',
];

const MOTIVO_DO_AVISO: Record<string, string> = { saiu: '"saiu para entrega"', chegando: '"chegando"', obrigado: '"obrigado"' };
const doCliente = (m: Mensagem) => m.direcao === 'entrada' && m.autor === 'cliente';

function rotuloDaLoja(m: Mensagem): string {
  if (m.direcao === 'entrada') return 'loja · pelo app da plataforma';
  if (m.autor === 'aviso') return `aviso automático${m.motivo && MOTIVO_DO_AVISO[m.motivo] ? ` ${MOTIVO_DO_AVISO[m.motivo]}` : ''}`;
  if (m.autor === 'robo') return m.roboIa ? 'atendente virtual' : 'robô';
  return m.quem ?? 'equipe';
}

/** Saiu, está saindo ou por que não saiu. A cor é a do balão; o ✓, o ⏳ e a palavra dizem o estado. */
function situacaoDoEnvio(m: Mensagem, ponteResponde: boolean): { texto: string; falhou: boolean } | null {
  if (m.direcao !== 'saida') return null;
  if (m.estado === 'enviada') return { texto: '✓ enviada', falhou: false };
  if (m.estado === 'enviando') return { texto: '⏳ saindo pela ponte…', falhou: false };
  // a 99 fora do ar (ERR-556): a mensagem não morreu, está esperando o chat voltar
  if (m.estado === 'pendente' && m.erro === CHAT_DA_99_NAO_ABRIU) return { texto: `⏳ ${m.erro}`, falhou: false };
  if (m.estado === 'pendente') return { texto: ponteResponde ? '⏳ na fila da ponte' : '⏳ esperando a ponte', falhou: false };
  const motivoProprio = m.erro === CHAT_DA_99_FORA_30_MIN || m.erro === LOJA_JA_FALOU_PELO_APP;
  const porque = m.estado === 'cancelada' && !motivoProprio ? 'passou da hora (30 min)' : m.erro;
  return { texto: `✕ não saiu${porque ? `: ${porque}` : ''}`, falhou: true };
}

export function ChatDaPlataforma({
  caso: c,
  aberto,
  podeResponder,
  rascunho,
  cheia,
  textoGuardado,
  aoMudarTexto,
  antesDeEnviar,
  aoEncaminhar,
}: {
  caso: CasoDaFila;
  aberto: boolean;
  podeResponder: boolean;
  /** Um texto que outro bloco do caso leva ao campo; `n` novo = aplicar de novo. A pessoa confere e envia. */
  rascunho?: { texto: string; n: number } | null;
} & ConversaNaTela) {
  const doCanal = c.canal === 'ifood' ? 'do iFood' : 'da 99';
  const pelo = c.canal === 'ifood' ? 'pelo iFood' : 'pela 99';
  const ondeResponder = c.canal === 'ifood' ? 'Gestor de Pedidos do iFood' : 'portal da 99';
  const numero = c.pedidoNaPlataforma ?? c.detalhe?.chat?.pedidoNumero ?? c.pedidoNumero ?? null;
  const cliente = c.cliente || 'o cliente';
  const [conversa, setConversa] = useState<Conversa | null>(null);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [enviando, setEnviando] = useState(false);
  const corrigir = useCorrigir();
  const escrita = useTextoDaConversa({ textoGuardado, aoMudarTexto, rascunho, max: TEXTO_MAX_DO_CHAT });
  const area = useRef<AreaDasMensagensRef>(null);
  const atual = useRef(c.id);
  // A conversa é lida pelo relógio (5 s) e logo depois de enviar: só a resposta da leitura MAIS NOVA vale (V64) — uma
  // leitura antiga que chega atrasada não volta a mostrar a conversa de antes.
  const ultimaLeitura = useRef(0);

  // O rascunho troca o texto: o aviso era do texto de antes.
  useEffect(() => setAviso(''), [rascunho]);

  const ler = useCallback(async (id: string) => {
    const n = ++ultimaLeitura.current;
    try {
      const r = (await api.atendimentoChat(id)) as Conversa;
      if (atual.current !== id || n !== ultimaLeitura.current) return; // trocou de caso, ou já há leitura mais nova
      setConversa(r);
      setErro('');
    } catch (e: any) {
      // A leitura falhou: o que já estava fica, marcado como "não li agora" — nunca vira "conversa vazia" (V37).
      if (atual.current === id && n === ultimaLeitura.current) setErro(e?.message || 'não foi possível ler o chat agora');
    }
  }, []);

  useEffect(() => {
    atual.current = c.id;
    setConversa(null);
    setErro('');
    setAviso('');
    void ler(c.id);
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void ler(c.id); // a aba escondida não lê (ERR-514)
    }, 5000);
    return () => clearInterval(t);
  }, [c.id, ler]);

  async function enviar() {
    const t = escrita.texto.trim();
    if (!t || enviando) return;
    if (t.length > TEXTO_MAX_DO_CHAT) return setAviso(`No chat da plataforma cabem até ${TEXTO_MAX_DO_CHAT} letras.`);
    if (temContatoProibido(t)) {
      setAviso(`${c.canal === 'ifood' ? 'O iFood' : 'A 99'} proíbe telefone, WhatsApp, Instagram e link no chat. Tire isso da mensagem para enviar.`);
      escrita.campo.current?.focus();
      return;
    }
    setAviso('');
    setEnviando(true);
    try {
      if (antesDeEnviar && !(await antesDeEnviar())) return;
      await api.atendimentoResponderChat(c.id, t);
      escrita.saiu(t);
      toast.success(`Mensagem na fila da ponte: sai ${pelo}.`);
      area.current?.irAoFim();
      await ler(c.id);
    } catch (e: any) {
      setAviso(e?.message || 'Não foi possível enviar agora.');
    } finally {
      setEnviando(false);
    }
  }

  const mensagens = conversa?.mensagens ?? [];
  const copiloto = useCopiloto({
    casoId: c.id,
    mensagens: mensagens.map((m) => ({
      de: m.autor === 'cliente' ? ('cliente' as const) : m.autor === 'robo' ? ('robo' as const) : m.autor === 'aviso' ? ('sistema' as const) : ('loja' as const),
      texto: m.texto,
    })),
    prontas: PRONTAS,
    // A sugestão vai para o campo; o envio segue barrando telefone e link.
    aoSugerir: (t) => {
      setAviso('');
      escrita.trocar(t);
    },
  });

  const ligada = conversa?.ponte.ligada ?? true;
  const responde = conversa?.ponte.responde ?? true;
  const podeEscrever = aberto && podeResponder && !!conversa?.disponivel && ligada;
  // A mudança do pedido que ninguém pegou: a conversa segue com o robô (`estaComAConversaSql`, no servidor). A frase só vale no caso
  // que traz a conversa (`detalhe.chat.chave`): sem ela, o robô não se cala para quem o pega (ERR-1974).
  const quemPega = c.tipo === 'mudanca' && aberto && !c.responsavelId && !!c.detalhe?.chat?.chave;

  const naoLi = erro && conversa && (
    <LinhaDaConversa tom="erro" role="alert">
      Não consegui ler o chat agora ({erro}). Mostrando a última leitura; tentando de novo em instantes.
    </LinhaDaConversa>
  );
  const semPonte = aberto && conversa && !conversa.ponte.ligada && (
    <LinhaDaConversa tom="atencao">A ponte do chat está desligada: as mensagens novas não chegam aqui. Para responder, use o {ondeResponder}.</LinhaDaConversa>
  );
  const ponteSemPc = aberto && conversa?.ponte.ligada && !conversa.ponte.responde && (
    <LinhaDaConversa tom="atencao">
      Nenhum PC da loja está com a ponte {doCanal} agora: o que você escrever sai quando ela voltar (se passar de 30 min, não sai mais). Para responder já,
      use o {ondeResponder}.
    </LinhaDaConversa>
  );
  const fraseDeQuemPega = quemPega && (
    <LinhaDaConversa marca="quem-pega">Quem pega este caso, ou escreve por aqui, fica com a conversa: o robô se cala até o caso ser resolvido.</LinhaDaConversa>
  );
  const quemResponde = aberto && conversa?.disponivel && ligada && !podeResponder && (
    <LinhaDaConversa>Quem responde no chat é a gerência ou a supervisão.</LinhaDaConversa>
  );
  const linhas = (
    <>
      {naoLi}
      {semPonte}
      {ponteSemPc}
      {fraseDeQuemPega}
      {quemResponde}
    </>
  );

  return (
    <MolduraDaConversa cheia={cheia} id={`chat-${c.id}`} nome={`Chat ${doCanal} com ${c.cliente || c.pedidoCliente || 'o cliente'}`} aoLado={`${numero ? `pedido ${numero} · ` : ''}pela ponte`}>
      <AreaDasMensagens
        ref={area}
        cheia={cheia}
        rotulo="Mensagens do chat"
        ultima={mensagens.at(-1)?.id}
        nota={
          <p id={`chat-regra-${c.id}`}>
            Sai pela ponte do PC da loja, como se alguém digitasse no chat {doCanal}. Telefone, WhatsApp, Instagram e link o Regem barra: a plataforma proíbe.
          </p>
        }
      >
        {conversa === null ? (
          <p role={erro ? 'alert' : undefined} className="break-words py-6 text-center text-sm text-secondary-foreground">
            {erro ? `Não consegui ler o chat agora (${erro}). Tentando de novo em instantes.` : 'Carregando o chat…'}
          </p>
        ) : mensagens.length === 0 ? (
          <p className="py-6 text-center text-sm text-secondary-foreground">Ainda não há mensagens deste pedido no chat.</p>
        ) : (
          mensagens.map((m, i) => {
            const daLoja = !doCliente(m);
            const dia = diaQueComeca(m.em, mensagens[i - 1]?.em);
            const envio = situacaoDoEnvio(m, responde);
            return (
              <div key={m.id} className="space-y-3">
                {dia && <SeparadorDoDia rotulo={dia} />}
                <Bolha
                  daLoja={daLoja}
                  quem={daLoja ? rotuloDaLoja(m) : null}
                  hora={hora(m.em)}
                  situacao={envio?.texto}
                  falhou={envio?.falhou}
                  doRobo={m.roboIa === true}
                  acao={
                    m.autor === 'robo' &&
                    m.roboIa === true &&
                    corrigir.naBolha(m.id, m.texto, () => perguntaAntes(mensagens.map((x) => ({ autor: doCliente(x) ? 'cliente' : x.autor, texto: x.texto ?? '' })), i))
                  }
                  aoEncaminhar={!daLoja && aoEncaminhar && m.texto?.trim() ? () => aoEncaminhar(m.texto.trim()) : undefined}
                >
                  <span className="whitespace-pre-wrap break-words">{m.texto}</span>
                </Bolha>
              </div>
            );
          })
        )}
      </AreaDasMensagens>

      {podeEscrever ? (
        <Escrever
          escrita={escrita}
          aoEnviar={() => void enviar()}
          enviando={enviando}
          rotulo={`Escrever para ${cliente} no chat ${doCanal}`}
          exemplo={`Escreva no chat ${doCanal}`}
          enviarPor={`Enviar ${pelo}`}
          prontas={PRONTAS}
          copiloto={copiloto}
          maxLength={TEXTO_MAX_DO_CHAT}
          limite={{ usado: escrita.texto.length, max: TEXTO_MAX_DO_CHAT }}
          descritoPor={`chat-regra-${c.id}`}
          linhas={linhas}
          aviso={aviso}
          aoTirarAviso={() => setAviso('')}
        />
      ) : (
        <SemEscrever caso={c} linhas={naoLi || semPonte || ponteSemPc || fraseDeQuemPega || quemResponde ? linhas : undefined} />
      )}
      {corrigir.dialogo}
    </MolduraDaConversa>
  );
}
