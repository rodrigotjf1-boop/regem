'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { MessageCircle, Send } from 'lucide-react';
import { api, ApiError, handleApiError } from '@/lib/api';
import { Button, buttonVariants } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Label } from '@/components/ui/label';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { MensagemDoMister } from '@/components/mister/conversa-mensagem';
import { DialogoDoPin } from '@/components/mister/para-voce-pin';
import { LETRAS_POR_MENSAGEM, PERGUNTAS_PRONTAS, comAPaginaAntiga, comAPaginaNova, porDia, type ConversaLida, type MensagemDaConversa } from '@/lib/conversa-do-mister';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';

// A CONVERSA COM O MISTER NA TELA (AG2; protótipo `mockups/regem-mister-para-voce.html`, aprovado em 20/12/2026): a mesma conversa do
// WhatsApp, com a mesma memória. O que é perguntado aqui é respondido aqui, e nada vai para o celular. Quem responde é o servidor;
// a tela só mostra, manda e repete a leitura (de perto enquanto espera uma resposta, de longe no resto do tempo).

const ESPERANDO_MS = 2_000;
const PARADA_MS = 15_000;

export type AssuntoDaConversa = { id: string; titulo: string };

export function ConversaDoMister({ sobre, whatsapp, aoFechar, aoMudar, aoIrParaPessoas }: { sobre: AssuntoDaConversa | null; whatsapp: string | null; aoFechar: () => void; aoMudar: () => void; aoIrParaPessoas: () => void }) {
  const [c, setC] = useState<ConversaLida | null>(null);
  const [erro, setErro] = useState('');
  const [texto, setTexto] = useState('');
  const [assunto, setAssunto] = useState(sobre);
  const [mandando, setMandando] = useState(false);
  const [tocando, setTocando] = useState(false);
  const [lendoAntigas, setLendoAntigas] = useState(false);
  const [pin, setPin] = useState<string | null>(null);
  const leitura = useRef(soAMaisNova()).current;
  const campo = useRef<HTMLTextAreaElement>(null);
  const fim = useRef<HTMLDivElement>(null);
  // A tentativa que ainda não teve resposta: mandar de novo o mesmo texto repete a mesma chave, e o servidor não pergunta duas vezes.
  const tentativa = useRef<{ texto: string; sobre: string | null; chave: string } | null>(null);

  const ler = useCallback(
    () =>
      leitura(
        () => api.get('/mister/conversar') as Promise<ConversaLida>,
        (nova) => {
          setErro('');
          setC((atual) => comAPaginaNova(atual, nova));
        },
        (e) => {
          setErro(handleApiError(e, 'Não consegui ler a conversa agora.'));
          // Perdeu o acesso: o que estava na tela sai. Falha de passagem guarda a última leitura.
          if (e instanceof ApiError && (e.status === 403 || e.status === 404)) setC(null);
        },
      ),
    [leitura],
  );

  useEffect(() => {
    void ler();
    return () => leitura.invalidar();
  }, [ler, leitura]);

  const esperando = !!c?.respondendo;
  useEffect(() => lerComAbaVisivel(() => void ler(), esperando ? ESPERANDO_MS : PARADA_MS), [ler, esperando]);

  // Chegou mensagem nova (ou o Mister começou a responder): a conversa desce até ela. Abrir as antigas não move.
  const ultima = c?.mensagens[c.mensagens.length - 1]?.id ?? '';
  useEffect(() => {
    fim.current?.scrollIntoView({ block: 'end' });
  }, [ultima, esperando]);

  const mandar = async (oQue: string) => {
    const t = oQue.trim();
    if (!t || mandando) return;
    const sobreId = assunto?.id ?? null;
    if (tentativa.current?.texto !== t || tentativa.current.sobre !== sobreId) tentativa.current = { texto: t, sobre: sobreId, chave: uuid() };
    setMandando(true);
    leitura.invalidar();
    try {
      await api.post('/mister/conversar', { texto: t, chave: tentativa.current.chave, ...(sobreId ? { sobre: sobreId } : {}) });
      tentativa.current = null;
      // Já espera de perto, mesmo que a leitura logo abaixo falhe.
      setC((atual) => atual && { ...atual, respondendo: true });
      setTexto('');
      setAssunto(null);
    } catch (e) {
      // O texto fica no campo: é só mandar de novo.
      toast.error(handleApiError(e, 'Não consegui mandar. Tente de novo.'));
    } finally {
      await ler();
      setMandando(false);
      campo.current?.focus();
    }
  };

  const tocar = async (m: MensagemDaConversa, botao: string) => {
    if (tocando) return;
    setTocando(true);
    leitura.invalidar();
    try {
      await api.post('/mister/conversar/tocar', { mensagem: m.id, botao });
      aoMudar();
    } catch (e) {
      toast.error(handleApiError(e));
    } finally {
      await ler();
      setTocando(false);
    }
  };

  const verAntigas = async () => {
    const primeira = c?.mensagens[0];
    if (!primeira || lendoAntigas) return;
    setLendoAntigas(true);
    try {
      const antiga = (await api.get(`/mister/conversar?antes=${encodeURIComponent(primeira.em)}`)) as ConversaLida;
      setC((atual) => (atual?.mensagens[0]?.id === primeira.id ? comAPaginaAntiga(atual, antiga) : atual));
    } catch (e) {
      toast.error(handleApiError(e, 'Não consegui ler as mensagens mais antigas.'));
    } finally {
      setLendoAntigas(false);
    }
  };

  const podeEscrever = !!c?.ligado && c.disponivel;

  // O campo só existe depois da 1ª leitura (a gaveta já abriu e pôs o foco no botão de fechar): quando ele aparece, o foco vai para
  // lá, uma vez só — nunca no meio do que a pessoa está fazendo.
  const jaFocou = useRef(false);
  useEffect(() => {
    if (!podeEscrever || jaFocou.current) return;
    jaFocou.current = true;
    campo.current?.focus({ preventScroll: true });
  }, [podeEscrever]);
  const falta = LETRAS_POR_MENSAGEM - texto.trim().length;

  return (
    <>
      <Gaveta
        titulo="Conversa com o Mister"
        aoFechar={aoFechar}
        voltarPara="t-espera"
        media
        rodape={
          podeEscrever ? (
            <form
              className="w-full min-w-0"
              onSubmit={(e) => {
                e.preventDefault();
                void mandar(texto);
              }}
            >
              {assunto && (
                <p className="mb-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <span className="min-w-0 break-words">
                    <b>Sobre:</b> {assunto.titulo}
                  </span>
                  <button type="button" className="min-h-10 font-semibold underline underline-offset-4" onClick={() => setAssunto(null)}>
                    Falar de outra coisa
                  </button>
                </p>
              )}
              <Label htmlFor="conversa-texto">Escreva para o Mister</Label>
              <div className="mt-1 flex flex-wrap items-end gap-2">
                <textarea
                  id="conversa-texto"
                  ref={campo}
                  data-foco-inicial
                  rows={2}
                  value={texto}
                  onChange={(e) => setTexto(e.target.value)}
                  onKeyDown={(e) => {
                    // Enter manda; Shift+Enter quebra a linha. No teclado que ainda monta a letra (acento), o Enter é dele.
                    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
                    e.preventDefault();
                    void mandar(texto);
                  }}
                  placeholder={assunto ? 'Ex.: 30 kg, e junta o presunto' : 'Ex.: quanto vendi ontem?'}
                  aria-describedby={falta < 100 ? 'conversa-falta' : undefined}
                  className="min-h-11 min-w-0 flex-1 basis-60 resize-y rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <Button type="submit" disabled={mandando || !texto.trim() || falta < 0}>
                  <Send className="h-4 w-4" aria-hidden="true" />
                  {mandando ? 'Mandando…' : 'Mandar'}
                </Button>
              </div>
              {falta < 100 && (
                <p id="conversa-falta" className={`mt-1 text-sm ${falta < 0 ? 'font-semibold' : texto2}`}>
                  {falta < 0 ? `Passou ${-falta} letras do limite.` : `Faltam ${falta} letras para o limite.`}
                </p>
              )}
            </form>
          ) : (
            <Button type="button" variant="outline" onClick={aoFechar}>
              Fechar
            </Button>
          )
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <p className={`min-w-0 flex-1 basis-60 text-sm ${texto2}`}>É a mesma conversa do WhatsApp. O que você perguntar aqui, ele responde aqui.</p>
          {whatsapp && (
            <a href={whatsapp} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
              <MessageCircle className="h-4 w-4" aria-hidden="true" />
              Abrir no WhatsApp
            </a>
          )}
        </div>

        {!c ? (
          erro ? (
            <div className="mt-4 rounded-lg border border-border p-5 text-center text-sm" role="alert">
              <p className="break-words">{erro}</p>
              <Button type="button" variant="outline" className="mt-3" onClick={() => void ler()}>
                Tentar de novo
              </Button>
            </div>
          ) : (
            <div className="mt-4" aria-busy="true" aria-label="Carregando a conversa">
              <SkeletonList rows={3} />
            </div>
          )
        ) : !c.ligado ? (
          <div className="mt-4 rounded-lg border border-info/40 bg-info/10 p-5 text-sm" role="status">
            <p className="font-semibold">Falta ligar o seu WhatsApp ao Mister.</p>
            <p className="mt-1">É por ele que o Mister conhece você. Depois de ligado, a conversa funciona aqui e no celular.</p>
            <Button type="button" variant="outline" className="mt-3" onClick={aoIrParaPessoas}>
              Ligar em Pessoas
            </Button>
          </div>
        ) : (
          <>
            {erro && (
              <p className="mt-3 break-words rounded-md bg-warn/10 px-3 py-2 text-sm" role="status">
                Não consegui atualizar agora. {erro}
              </p>
            )}
            {!c.disponivel && (
              <p className="mt-3 rounded-md bg-warn/10 px-3 py-2 text-sm" role="status">
                O Mister está fora do ar agora. O que já foi dito continua aqui.
              </p>
            )}
            {c.haMais && (
              <div className="mt-3 text-center">
                <Button type="button" variant="outline" size="sm" disabled={lendoAntigas} onClick={() => void verAntigas()}>
                  {lendoAntigas ? 'Lendo…' : 'Ver mais antigas'}
                </Button>
              </div>
            )}
            <div className="mt-3 rounded-lg bg-secondary p-3" role="log" aria-label="Mensagens" aria-live="polite" aria-relevant="additions">
              {c.mensagens.length === 0 && !esperando ? (
                <div className="p-3 text-center text-sm">
                  <p className="font-display text-base font-bold">Pergunte o que quiser sobre a loja.</p>
                  <div className="mt-3 flex flex-wrap justify-center gap-2">
                    {podeEscrever &&
                      PERGUNTAS_PRONTAS.map((p) => (
                        <Button key={p} type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" disabled={mandando} onClick={() => void mandar(p)}>
                          {p}
                        </Button>
                      ))}
                  </div>
                </div>
              ) : (
                porDia(c.mensagens).map((d) => (
                  <section key={d.dia} aria-label={d.rotulo}>
                    <p className={`my-2 text-center text-xs font-semibold ${texto2}`}>{d.rotulo}</p>
                    <ul className="grid gap-2">
                      {d.mensagens.map((m) => (
                        <MensagemDoMister key={m.id} mensagem={m} ocupado={tocando} aoTocar={(b) => void tocar(m, b)} aoPedirPin={setPin} />
                      ))}
                    </ul>
                  </section>
                ))
              )}
              {assunto && (
                <div className="mt-2 max-w-[85%] rounded-lg border border-border bg-card px-3 py-2 text-sm">
                  <p className="break-words">Sobre isto: {assunto.titulo}. O que muda?</p>
                </div>
              )}
              {esperando && (
                <p className={`mt-2 text-sm ${texto2}`} role="status">
                  O Mister está respondendo…
                </p>
              )}
              <div ref={fim} />
            </div>
          </>
        )}
      </Gaveta>
      {pin && (
        <DialogoDoPin
          cartao={{ id: pin }}
          aoFechar={() => setPin(null)}
          aoMudar={() => {
            aoMudar();
            void ler();
          }}
        />
      )}
    </>
  );
}
