'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { MidiaMsg, legendaDe } from '@/components/whatsapp/midia-msg';
import { mesmoTelefone } from '@/lib/busca-de-conversa';
import { MandarFoto, colarEArrastarFoto, type MandarFotoRef } from '@/components/whatsapp/mandar-foto';
import { useCopiloto } from '@/components/atendimento/botao-copiloto';
import { fraseDoRoboNoCaso, type CasoDaFila } from '@/lib/atendimento';
import { perguntaDoCliente } from '@/lib/treino-do-atendente';
import { AVISO_FORA_DA_JANELA, foraDaJanela, motivoDaFalha, type JanelaDaConversa } from '@/lib/whatsapp-entrega';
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

// A CONVERSA DO WHATSAPP DENTRO DO CASO (Onda 1 da central — o "2B": responder sem sair do caso; na tela limpa,
// `mockups/regem-atendimento-limpo.html`). Usa a MESMA caixa de conversas de Delivery › WhatsApp (as mesmas rotas e travas:
// gestão com a permissão do robô; no servidor da loja, repassa à nuvem). Mostra as últimas mensagens e a barra de escrever
// (as respostas prontas vão para o campo — a pessoa ajusta antes de enviar). Ao responder, o robô fica calado na conversa
// (regra da caixa).

/** Respostas prontas por motivo do caso — ponto de partida para quem atende, nunca enviadas sozinhas. */
const PRONTAS: Record<string, string[]> = {
  geral: ['Oi! Aqui é da equipe da loja, vou te ajudar por aqui.', 'Já estou verificando e te respondo em instantes.', 'Pode me mandar uma foto, por favor?', 'Prontinho, resolvido! Obrigado pela paciência.'],
  erro: ['Sinto muito pelo problema. Vou resolver agora com você.', 'Pode me mandar uma foto do pedido, por favor?', 'Já estou verificando com a cozinha e te respondo em instantes.'],
  mudanca: ['Consigo ver a mudança, sim. Me confirma o que você quer trocar?', 'Já estou verificando se ainda dá para mudar e te respondo em instantes.'],
  humano: ['Oi! Aqui é da equipe da loja. Em que posso ajudar?', 'Já estou verificando e te respondo em instantes.'],
  outro: ['Recebi, obrigado! Já estou verificando e te respondo em instantes.', 'O entregador já foi avisado.'],
  // A retirada que ninguém buscou (mig 629).
  retirada: ['Oi! Seu pedido está pronto aqui na loja. Você ainda vem buscar?', 'Sem problema, guardamos o seu pedido por mais alguns minutos.', 'Conseguimos entregar no seu endereço, se preferir. Quer que eu veja a taxa?'],
};

/**
 * `doRobo` (mig 385, protótipo v16): a mensagem que o ATENDENTE VIRTUAL enviou — só ela tem "Corrigir". `status`: a
 * entrega na API oficial ("failed: 131047 …" = a Meta recusou depois — ERR-1769).
 */
type Mensagem = { id: string; fromMe: boolean; texto?: string; timestamp: number; midia?: string; midiaKey?: any; doRobo?: boolean; status?: string | null };

const MAX_LETRAS = 1000;
/** O texto destas é do sistema (coordenada, emoji da reação): não vira recado ao entregador. */
const SEM_RECADO = new Set(['localizacao', 'reacao', 'nao_suportada']);

const hora = (ts: number) => (ts ? new Date(ts * 1000).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }) : '');
/** O número no formato do WhatsApp (55 + DDD + número). */
const numeroDoWhatsapp = (t: string | null | undefined) => {
  const d = String(t ?? '').replace(/\D/g, '');
  return d.length === 10 || d.length === 11 ? `55${d}` : d;
};

export function ConversaDoCaso({
  caso: c,
  rascunho,
  cheia,
  textoGuardado,
  aoMudarTexto,
  antesDeEnviar,
  aoEncaminhar,
}: {
  caso: CasoDaFila;
  /** Um texto que outro bloco do caso leva ao campo (ex.: "Não dá: responder ao cliente"); `n` novo = aplicar de novo. */
  rascunho?: { texto: string; n: number } | null;
} & ConversaNaTela) {
  const numero = numeroDoWhatsapp(c.telefone);
  const cliente = c.cliente || 'o cliente';
  const resolvido = c.situacao === 'resolvido';
  const [jids, setJids] = useState<string | null>(null);
  // A janela de 24 h da API oficial como a lista de conversas trouxe ao abrir (ERR-1769); quem escreve depois a reabre.
  const [janela, setJanela] = useState<JanelaDaConversa>(null);
  const [msgs, setMsgs] = useState<Mensagem[] | null>(null);
  /** A conversa não abriu (sem ela, não há para onde ler). */
  const [erro, setErro] = useState('');
  /** Uma releitura falhou: o que já estava fica à vista (V37). */
  const [naoLi, setNaoLi] = useState('');
  const [tentativa, setTentativa] = useState(0);
  const [enviando, setEnviando] = useState(false);
  const corrigir = useCorrigir();
  const atual = useRef('');
  const area = useRef<AreaDasMensagensRef>(null);
  const escrita = useTextoDaConversa({ textoGuardado, aoMudarTexto, rascunho, max: MAX_LETRAS });
  // O 📎 (Fase 2 do protótipo `regem-foto-na-conversa.html`): colar no campo e arrastar sobre a conversa abrem a prévia dele.
  const fotoRef = useRef<MandarFotoRef>(null);
  const soltarFoto = colarEArrastarFoto(fotoRef);

  // A conversa do cliente na caixa (os jids dela: com ou sem o 9, ou o identificador novo do WhatsApp); sem conversa
  // anterior, o número dele — dá para escrever assim mesmo.
  useEffect(() => {
    let vivo = true;
    setJids(null);
    setMsgs(null);
    setErro('');
    setNaoLi('');
    setJanela(null);
    api
      // Pelo número do cliente em TODO o histórico (22/12/2026): a lista de sempre só traz as conversas recentes, e o
      // cliente de um caso pode ter falado pela última vez há semanas (a busca acha também com ou sem o 9 e o 55).
      .whatsappConversas(numero)
      .then((lista: any) => {
        if (!vivo) return;
        // O MESMO número (com ou sem o 55 e o 9º dígito), nunca os 8 últimos: outro DDD com o mesmo final é OUTRA pessoa — o
        // "Enviar" do caso mandaria a mensagem para ela (revisão de 22/12/2026).
        const achou = (Array.isArray(lista) ? lista : []).find((x: any) => mesmoTelefone(x?.telefone, numero));
        setJids((achou?.jids?.length ? achou.jids : [`${numero}@s.whatsapp.net`]).join(','));
        setJanela(achou ? { janela: achou.janela, ultimaEntrada: achou.ultimaEntrada } : null);
      })
      .catch((e: any) => vivo && setErro(e?.message || 'Não foi possível abrir a conversa.'));
    return () => {
      vivo = false;
    };
  }, [numero, tentativa]);

  // A resposta atrasada não pinta por cima da mais nova (V64), nem apaga a mensagem que acabou de sair e ela ainda não trazia.
  const pedidas = useRef(0);
  const valeDepoisDe = useRef(0);
  const ler = useCallback(async (j: string) => {
    const n = ++pedidas.current;
    const vale = () => atual.current === j && n > valeDepoisDe.current;
    try {
      const m = await api.whatsappMensagens(j);
      if (!vale()) return;
      valeDepoisDe.current = n;
      setMsgs(Array.isArray(m) ? (m as Mensagem[]).slice(-40) : []);
      setNaoLi('');
    } catch (e: any) {
      if (vale()) setNaoLi(e?.message || 'não foi possível ler a conversa');
    }
  }, []);

  useEffect(() => {
    if (!jids) return;
    atual.current = jids;
    void ler(jids);
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void ler(jids); // a aba escondida não lê (ERR-514)
    }, 5000);
    return () => {
      atual.current = '';
      clearInterval(t);
    };
  }, [jids, ler]);

  async function enviar() {
    const t = escrita.texto.trim();
    if (!t || enviando) return;
    setEnviando(true);
    let provisoria = '';
    try {
      if (antesDeEnviar && !(await antesDeEnviar())) return;
      provisoria = `tmp-${Date.now()}`;
      valeDepoisDe.current = Infinity; // as leituras no caminho não têm esta mensagem
      escrita.saiu(t);
      setMsgs((m) => [...(m ?? []), { id: provisoria, fromMe: true, texto: t, timestamp: Math.floor(Date.now() / 1000) }]);
      area.current?.irAoFim();
      await api.whatsappEnviar(numero, t);
      setTimeout(() => jids && void ler(jids), 800);
    } catch (e: any) {
      toast.error(e?.message || 'Não foi possível enviar.');
      if (provisoria) {
        setMsgs((m) => m?.filter((x) => x.id !== provisoria) ?? m);
        escrita.voltou(t);
      }
    } finally {
      if (provisoria) valeDepoisDe.current = pedidas.current;
      setEnviando(false);
    }
  }

  const prontas = PRONTAS[c.tipo] ?? PRONTAS.geral;
  const jid = (jids ?? '').split(',')[0];
  const copiloto = useCopiloto({
    casoId: c.id,
    mensagens: (msgs ?? [])
      .filter((m) => !m.midia && (m.texto ?? '').trim())
      .map((m) => ({ de: m.fromMe ? ('loja' as const) : ('cliente' as const), texto: m.texto ?? '' })),
    prontas,
    aoSugerir: escrita.trocar,
  });

  // Com o recado, o robô SEGUE respondendo: quem vai escrever precisa saber disso agora, não no alto da conversa.
  const roboSegue = c.situacao === 'responsavel' || c.situacao === 'abertura';
  const linhas = (
    <>
      {naoLi && msgs !== null && (
        <LinhaDaConversa tom="erro" role="alert">
          Não consegui ler a conversa agora ({naoLi}). Mostrando a última leitura; tentando de novo em instantes.
        </LinhaDaConversa>
      )}
      {c.situacao === 'aguardando' && <LinhaDaConversa>Aguardando {cliente} · volta para a fila quando responder.</LinhaDaConversa>}
      {roboSegue && <LinhaDaConversa>{fraseDoRoboNoCaso(c)}</LinhaDaConversa>}
      {msgs && foraDaJanela(janela, msgs) && (
        <LinhaDaConversa tom="atencao" role="status">
          {AVISO_FORA_DA_JANELA}
        </LinhaDaConversa>
      )}
    </>
  );

  return (
    <MolduraDaConversa
      cheia={cheia}
      id={`conversa-${c.id}`}
      nome="Conversa no WhatsApp"
      onDragOver={erro ? undefined : soltarFoto.onDragOver}
      onDrop={erro ? undefined : soltarFoto.onDrop}
    >
      <AreaDasMensagens
        ref={area}
        cheia={cheia}
        rotulo="Mensagens"
        ultima={msgs?.at(-1)?.id}
        nota={
          !erro && (
            <>
              {!roboSegue && !resolvido && <p>{fraseDoRoboNoCaso(c)}</p>}
              <p>
                <Link href={`/whatsapp?numero=${numero}`} className="font-semibold text-foreground underline underline-offset-2">
                  Ver em Delivery › WhatsApp
                </Link>
              </p>
            </>
          )
        }
      >
        {erro ? (
          <div role="alert" className="space-y-3 py-6 text-center text-sm">
            <p className="break-words">{erro}</p>
            <p>
              <Link href={`/whatsapp?numero=${numero}`} className="font-semibold underline underline-offset-2">
                Abrir em Delivery › WhatsApp
              </Link>
            </p>
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setTentativa((n) => n + 1)}>
              Tentar de novo
            </Button>
          </div>
        ) : msgs === null ? (
          <p role={naoLi ? 'alert' : undefined} className="break-words py-6 text-center text-sm text-secondary-foreground">
            {naoLi ? `Não consegui ler a conversa agora (${naoLi}). Tentando de novo em instantes.` : 'Carregando a conversa…'}
          </p>
        ) : msgs.length === 0 ? (
          <p className="py-6 text-center text-sm text-secondary-foreground">Ainda não há mensagens com este cliente.{resolvido ? '' : ' Você pode escrever a primeira.'}</p>
        ) : (
          msgs.map((m, i) => {
            const dia = diaQueComeca(m.timestamp * 1000, i ? msgs[i - 1].timestamp * 1000 : null);
            // A recusa que a Meta devolveu depois (ERR-1769): a bolha deixa de parecer enviada e diz o motivo.
            const falha = m.fromMe ? motivoDaFalha(m.status) : null;
            const recado = m.fromMe || SEM_RECADO.has(m.midia ?? '') ? '' : legendaDe(m.texto);
            return (
              <div key={m.id} className="space-y-3">
                {dia && <SeparadorDoDia rotulo={dia} />}
                <Bolha
                  daLoja={m.fromMe}
                  quem={m.fromMe && m.doRobo ? 'atendente virtual' : null}
                  hora={hora(m.timestamp)}
                  falhou={!!falha}
                  situacao={falha && <>✕ não saiu: {falha}</>}
                  doRobo={!!m.doRobo}
                  acao={m.fromMe && m.doRobo && corrigir.naBolha(m.id, m.texto, () => perguntaDoCliente(msgs, i))}
                  aoEncaminhar={aoEncaminhar && recado ? () => aoEncaminhar(recado) : undefined}
                >
                  {m.midia ? <MidiaMsg m={m} jid={jid} auto={false} /> : <span className="whitespace-pre-wrap break-words">{m.texto}</span>}
                </Bolha>
              </div>
            );
          })
        )}
      </AreaDasMensagens>

      {erro || resolvido ? (
        <SemEscrever caso={c} linhas={!erro && naoLi && msgs !== null ? linhas : undefined} />
      ) : (
        <Escrever
          escrita={escrita}
          aoEnviar={() => void enviar()}
          enviando={enviando}
          rotulo={`Escrever para ${cliente}`}
          exemplo="Escreva uma mensagem"
          prontas={prontas}
          copiloto={copiloto}
          onPaste={soltarFoto.onPaste}
          maxLength={MAX_LETRAS}
          limite={{ usado: escrita.texto.length, max: MAX_LETRAS }}
          linhas={linhas}
          foto={
            <MandarFoto
              ref={fotoRef}
              numero={numero}
              nome={cliente}
              foraDaJanela={!!msgs && foraDaJanela(janela, msgs)}
              aoMandar={() => setTimeout(() => jids && void ler(jids), 800)}
              medida="h-11 w-11"
              naBarra
              antesDeMandar={antesDeEnviar}
              desligado={!numero}
            />
          }
        />
      )}
      {corrigir.dialogo}
    </MolduraDaConversa>
  );
}
