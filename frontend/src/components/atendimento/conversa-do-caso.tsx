'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api, getCategoria } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { MidiaMsg } from '@/components/whatsapp/midia-msg';
import { mesmoTelefone } from '@/lib/busca-de-conversa';
import { MandarFoto, colarEArrastarFoto, type MandarFotoRef } from '@/components/whatsapp/mandar-foto';
import { BotaoCopiloto } from '@/components/atendimento/botao-copiloto';
import { CorrigirResposta } from '@/components/atendimento/corrigir-resposta';
import { fraseDoRoboNoCaso, type CasoDaFila } from '@/lib/atendimento';
import { perguntaDoCliente } from '@/lib/treino-do-atendente';
import { AVISO_FORA_DA_JANELA, foraDaJanela, motivoDaFalha, type JanelaDaConversa } from '@/lib/whatsapp-entrega';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONVERSA DO WHATSAPP DENTRO DO CASO (Onda 1 da central — o "2B": responder sem sair do caso; protótipo
// `mockups/regem-central-atendimento.html`, bloco "Conversa no WhatsApp"). Usa a MESMA caixa de conversas de Delivery ›
// WhatsApp (as mesmas rotas e travas: gestão com a permissão do robô; no servidor da loja, repassa à nuvem). Mostra as
// últimas mensagens, respostas prontas (vão para o campo — a pessoa ajusta antes de enviar) e o campo de escrever (Enter
// envia; Shift+Enter quebra a linha). Ao responder, o robô fica calado na conversa (regra da caixa).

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
/** Quem ensina o atendente (o servidor confere): gerente e presidente. */
const QUEM_ENSINA = ['presidente', 'gerente'];

const hora = (ts: number) => (ts ? new Date(ts * 1000).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }) : '');
/** O número no formato do WhatsApp (55 + DDD + número). */
const numeroDoWhatsapp = (t: string | null | undefined) => {
  const d = String(t ?? '').replace(/\D/g, '');
  return d.length === 10 || d.length === 11 ? `55${d}` : d;
};

export function ConversaDoCaso({
  caso: c,
  rascunho,
}: {
  caso: CasoDaFila;
  /** Um texto que outro bloco do caso leva ao campo (ex.: "Não dá: responder ao cliente"); `n` novo = aplicar de novo. */
  rascunho?: { texto: string; n: number } | null;
}) {
  const numero = numeroDoWhatsapp(c.telefone);
  const [jids, setJids] = useState<string | null>(null);
  // A janela de 24 h da API oficial como a lista de conversas trouxe ao abrir (ERR-1769); quem escreve depois a reabre.
  const [janela, setJanela] = useState<JanelaDaConversa>(null);
  const [msgs, setMsgs] = useState<Mensagem[] | null>(null);
  const [erro, setErro] = useState('');
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);
  // "Corrigir" nas falas do atendente virtual (v16): gerente e presidente ensinam — o perfil só depois de montar (V35).
  const [ensina, setEnsina] = useState(false);
  useEffect(() => setEnsina(QUEM_ENSINA.includes(getCategoria() ?? '')), []);
  const [corrigindo, setCorrigindo] = useState<{ id: string; pergunta: string; resposta: string } | null>(null);
  const [corrigidas, setCorrigidas] = useState<Set<string>>(() => new Set());
  const atual = useRef('');
  const fim = useRef<HTMLDivElement>(null);
  const campo = useRef<HTMLTextAreaElement>(null);
  // O 📎 (Fase 2 do protótipo `regem-foto-na-conversa.html`): colar no campo e arrastar sobre a conversa abrem a prévia dele.
  const fotoRef = useRef<MandarFotoRef>(null);
  const soltarFoto = colarEArrastarFoto(fotoRef);
  // O rascunho vai para o campo (nunca é enviado sozinho): só o que chegou DEPOIS de abrir esta conversa.
  const rascunhoAplicado = useRef(rascunho?.n ?? 0);
  useEffect(() => {
    if (!rascunho || rascunho.n === rascunhoAplicado.current) return;
    rascunhoAplicado.current = rascunho.n;
    setTexto(rascunho.texto);
    campo.current?.focus();
    campo.current?.scrollIntoView({ block: 'nearest' });
  }, [rascunho]);

  // A conversa do cliente na caixa (os jids dela: com ou sem o 9, ou o identificador novo do WhatsApp); sem conversa
  // anterior, o número dele — dá para escrever assim mesmo.
  useEffect(() => {
    let vivo = true;
    setJids(null);
    setMsgs(null);
    setErro('');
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
  }, [numero]);

  const ler = useCallback(async (j: string) => {
    try {
      const m = await api.whatsappMensagens(j);
      if (atual.current !== j) return; // trocou de caso durante a leitura
      setMsgs(Array.isArray(m) ? (m as Mensagem[]).slice(-40) : []);
    } catch (e: any) {
      if (atual.current === j) setErro(e?.message || 'Não foi possível ler a conversa.');
    }
  }, []);

  useEffect(() => {
    if (!jids) return;
    atual.current = jids;
    void ler(jids);
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void ler(jids); // a aba escondida não lê (ERR-514)
    }, 5000);
    return () => clearInterval(t);
  }, [jids, ler]);

  // Desce até a última mensagem quando chega uma nova — só dentro da caixa da conversa (a página não pula).
  useEffect(() => {
    const el = fim.current?.parentElement;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs?.length]);

  async function enviar() {
    const t = texto.trim();
    if (!t || enviando) return;
    setEnviando(true);
    setTexto('');
    setMsgs((m) => [...(m ?? []), { id: `tmp-${Date.now()}`, fromMe: true, texto: t, timestamp: Math.floor(Date.now() / 1000) }]);
    try {
      await api.whatsappEnviar(numero, t);
      setTimeout(() => jids && void ler(jids), 800);
    } catch (e: any) {
      toast.error(e?.message || 'Não foi possível enviar.');
      setTexto(t);
      if (jids) void ler(jids);
    } finally {
      setEnviando(false);
    }
  }

  const prontas = PRONTAS[c.tipo] ?? PRONTAS.geral;
  const jid = (jids ?? '').split(',')[0];

  return (
    <section
      className="rounded-lg border border-border p-3 text-sm"
      aria-labelledby={`conversa-${c.id}`}
      onDragOver={erro ? undefined : soltarFoto.onDragOver}
      onDrop={erro ? undefined : soltarFoto.onDrop}
    >
      <h4 id={`conversa-${c.id}`} className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 font-display text-sm font-bold">
        Conversa no WhatsApp
        {c.situacao === 'aguardando' && (
          <span className="font-body text-xs font-semibold text-secondary-foreground">
            aguardando {c.cliente || 'o cliente'} · volta para a fila quando responder
          </span>
        )}
      </h4>

      {erro ? (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm">
          {erro}{' '}
          <Link href={`/whatsapp?numero=${numero}`} className="font-semibold underline">
            Abrir em Delivery › WhatsApp
          </Link>
        </p>
      ) : (
        <>
          <div className="max-h-80 min-h-24 space-y-1.5 overflow-y-auto overflow-x-hidden rounded-md bg-secondary/40 p-2" aria-live="polite" aria-label="Mensagens">
            {msgs === null ? (
              <p className="py-6 text-center text-xs text-secondary-foreground">Carregando a conversa…</p>
            ) : msgs.length === 0 ? (
              <p className="py-6 text-center text-xs text-secondary-foreground">Ainda não há mensagens com este cliente. Você pode escrever a primeira.</p>
            ) : (
              msgs.map((m, i) => {
                // A recusa que a Meta devolveu depois (ERR-1769): a bolha deixa de parecer enviada e diz o motivo.
                const falha = m.fromMe ? motivoDaFalha(m.status) : null;
                return (
                <div key={m.id} className={`flex ${m.fromMe ? 'justify-end' : 'justify-start'}`} data-do-robo={m.doRobo ? '' : undefined}>
                  <div
                    className={`max-w-[85%] min-w-0 rounded-lg px-2.5 py-1.5 ${
                      falha
                        ? 'border border-destructive/40 bg-destructive/10 text-foreground'
                        : m.fromMe
                          ? 'border border-ok/30 bg-ok/15 text-foreground'
                          : 'border border-border bg-card text-foreground'
                    }`}
                  >
                    {m.midia ? <MidiaMsg m={m} jid={jid} auto={false} /> : <span className="whitespace-pre-wrap break-words">{m.texto}</span>}
                    <span className="ml-2 align-bottom font-mono text-[11px] text-secondary-foreground">{hora(m.timestamp)}</span>
                    {falha && <span className="block break-words text-[11px] font-semibold text-destructive">✕ não saiu: {falha}</span>}
                    {m.fromMe && m.doRobo && <span className="block text-[11px] text-secondary-foreground">atendente virtual</span>}
                    {ensina && m.fromMe && m.doRobo && m.texto &&
                      (corrigidas.has(m.id) ? (
                        <span className="block pt-0.5 text-xs font-semibold text-ok">✏️ Corrigida — o atendente já usa a resposta nova</span>
                      ) : (
                        <button
                          type="button"
                          className="mt-0.5 min-h-6 text-xs font-semibold text-info underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          onClick={() => setCorrigindo({ id: m.id, pergunta: perguntaDoCliente(msgs, i), resposta: m.texto ?? '' })}
                        >
                          Corrigir
                        </button>
                      ))}
                  </div>
                </div>
                );
              })
            )}
            <div ref={fim} />
          </div>

          <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Respostas prontas">
            {prontas.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setTexto(p)}
                className="min-h-9 min-w-0 max-w-full rounded-full border border-input bg-card px-3 py-1 text-left text-xs hover:border-secondary-foreground"
              >
                {p}
              </button>
            ))}
          </div>

          {/* O copiloto (mig 376): a sugestão vai para o campo; quem envia é a pessoa. */}
          <BotaoCopiloto
            casoId={c.id}
            mensagens={(msgs ?? [])
              .filter((m) => !m.midia && (m.texto ?? '').trim())
              .map((m) => ({ de: m.fromMe ? ('loja' as const) : ('cliente' as const), texto: m.texto ?? '' }))}
            prontas={prontas}
            aoSugerir={(t) => {
              setTexto(t);
              campo.current?.focus();
            }}
          />

          {msgs && foraDaJanela(janela, msgs) && (
            <p role="status" className="mt-2 rounded-md bg-warn/10 px-3 py-1.5 text-xs text-warn">
              {AVISO_FORA_DA_JANELA}
            </p>
          )}
          <form
            className="mt-2 flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void enviar();
            }}
          >
            <MandarFoto
              ref={fotoRef}
              numero={numero}
              nome={c.cliente || 'o cliente'}
              foraDaJanela={!!msgs && foraDaJanela(janela, msgs)}
              aoMandar={() => setTimeout(() => jids && void ler(jids), 800)}
              medida="h-11 w-11"
              desligado={!numero}
            />
            <textarea
              ref={campo}
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              onPaste={soltarFoto.onPaste}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void enviar();
                }
              }}
              rows={2}
              maxLength={1000}
              aria-label={`Escrever para ${c.cliente || 'o cliente'}`}
              placeholder="Escreva a resposta (Enter envia)"
              className="min-h-11 w-full min-w-0 flex-1 resize-y rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <Button type="submit" disabled={enviando || !texto.trim()} className="min-h-11 shrink-0">
              {enviando ? 'Enviando…' : 'Enviar'}
            </Button>
          </form>
        </>
      )}
      <p className="mt-2 text-xs text-secondary-foreground">
        {fraseDoRoboNoCaso(c)}{' '}
        <Link href={`/whatsapp?numero=${numero}`} className="font-semibold text-foreground underline underline-offset-2">
          Ver em Delivery › WhatsApp
        </Link>
      </p>
      {corrigindo && (
        <CorrigirResposta
          origem="caso"
          pergunta={corrigindo.pergunta}
          resposta={corrigindo.resposta}
          aoFechar={() => setCorrigindo(null)}
          aoSalvar={() => {
            setCorrigidas((s) => new Set(s).add(corrigindo.id));
            setCorrigindo(null);
          }}
        />
      )}
    </section>
  );
}
