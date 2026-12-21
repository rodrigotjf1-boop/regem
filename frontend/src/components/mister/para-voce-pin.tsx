'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, handleApiError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Label } from '@/components/ui/label';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { ESPERANDO, comMaiuscula, linhaDaResposta, pinCompleto, reais, soDigitosDoPin, type VistaDoLinkDoMister } from '@/lib/mister-link';
import { rotaDoItem, type CartaoParaVoce } from '@/lib/para-voce';
import { useSenhaSemSalvar } from '@/lib/use-senha-sem-salvar';

// MISTER › PARA VOCÊ — AUTORIZAR COM O PIN NA TELA (CP-4 do protótipo: a tela aberta não prova quem está na frente dela). É a mesma
// proposta, o mesmo PIN e as mesmas tentativas da página do link que vai ao WhatsApp: respondeu aqui, o link deixa de valer. O que
// aparece aqui é o que o servidor vai fazer; se o pedido mudar com o diálogo aberto, ele recusa e a pessoa confere de novo.

type Vista = VistaDoLinkDoMister & { versao: string };

export function DialogoDoPin({ cartao, aoFechar, aoMudar }: { cartao: Pick<CartaoParaVoce, 'id'>; aoFechar: () => void; aoMudar: () => void }) {
  const [v, setV] = useState<Vista | null>(null);
  const [pin, setPin] = useState('');
  const [aviso, setAviso] = useState('');
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState<'autorizar' | 'nao' | null>(null);
  const campo = useRef<HTMLInputElement>(null);
  const campoPin = useSenhaSemSalvar();
  const leitura = useRef(soAMaisNova()).current;

  const ler = useCallback(() => {
    void leitura(
      () => api.get(rotaDoItem(cartao.id, 'pin')) as Promise<Vista>,
      (r) => {
        setErro('');
        setV(r);
      },
      (e) => setErro(handleApiError(e, 'Não consegui abrir esta autorização.')),
    );
  }, [cartao.id, leitura]);

  useEffect(() => {
    ler();
    return () => leitura.invalidar();
  }, [ler, leitura]);

  // O foco vai para o PIN quando a conferência chega (o diálogo abriu antes dela).
  const pedindo = v?.estado === 'proposta';
  useEffect(() => {
    if (pedindo) campo.current?.focus();
  }, [pedindo]);

  // Enquanto o Regem faz, acompanha a cada 3 s, só com a aba à vista.
  const fazendo = !!v && ESPERANDO.includes(v.estado);
  useEffect(() => {
    if (fazendo) return lerComAbaVisivel(ler, 3_000);
  }, [fazendo, ler]);

  const responder = async (qual: 'autorizar' | 'nao') => {
    if (!v || enviando || (qual === 'autorizar' && !pinCompleto(pin))) return;
    setEnviando(qual);
    setAviso('');
    leitura.invalidar();
    try {
      const r = (qual === 'autorizar' ? await api.post(rotaDoItem(cartao.id, 'pin'), { versao: v.versao, pin }) : await api.post(rotaDoItem(cartao.id, 'pin/nao'), {})) as Vista;
      setV(r);
      if (r.erro) {
        setAviso(r.erro);
        campo.current?.focus();
      } else aoMudar();
    } catch (e) {
      setAviso(handleApiError(e, 'Não consegui falar com o Regem. Confira a internet e tente de novo.'));
      // O pedido pode ter mudado, vencido ou sido respondido pelo WhatsApp: a conferência é lida de novo.
      ler();
    } finally {
      setPin('');
      setEnviando(null);
    }
  };

  const resposta = v ? linhaDaResposta(v) : null;
  return (
    <Dialogo
      titulo={pedindo ? 'Confirme com o seu PIN' : 'Autorização'}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      voltarPara="t-espera"
      rodape={
        pedindo ? (
          <>
            <Button type="button" variant="outline" disabled={!!enviando} onClick={aoFechar}>
              Voltar
            </Button>
            <Button type="button" variant="outline" disabled={!!enviando} onClick={() => void responder('nao')}>
              {enviando === 'nao' ? 'Enviando…' : 'Não autorizar'}
            </Button>
            <Button type="button" className="h-auto min-h-11 whitespace-normal" disabled={!!enviando || !pinCompleto(pin)} onClick={() => void responder('autorizar')}>
              {enviando === 'autorizar' ? 'Conferindo o PIN…' : v?.botao}
            </Button>
          </>
        ) : (
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
        )
      }
    >
      <div data-estado-do-pin={v?.estado ?? (erro ? 'erro' : 'carregando')}>
        {!v && !erro && <SkeletonList rows={1} />}
        {!v && erro && (
          <div role="alert">
            <p className="break-words text-sm">{erro}</p>
            <Button type="button" variant="outline" className="mt-2" onClick={ler}>
              Tentar de novo
            </Button>
          </div>
        )}

        {v && pedindo && (
          <>
            <p className="break-words font-display text-base font-bold">{v.titulo}</p>
            {(v.detalhe || v.valor != null) && (
              <p className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                {v.detalhe && <span className={`min-w-0 break-words text-sm ${texto2}`}>{v.detalhe}</span>}
                {v.valor != null && <span className="font-mono text-xl font-bold">{reais(v.valor)}</span>}
              </p>
            )}
            {v.itens.length > 0 && (
              <ul className="mt-2 grid gap-1.5 text-sm" aria-label="O que vai acontecer">
                {v.itens.map((i) => (
                  <li key={i} className="flex gap-2">
                    <span aria-hidden="true">•</span>
                    <span className="min-w-0 break-words">{i}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className={`mt-2 break-words text-sm ${texto2}`}>{v.pedidoPor}</p>
            <p className="mt-2 text-sm">
              Vale até <b className="font-mono">{v.valeAteHora}</b>.
            </p>
            <div className="mt-4">
              <Label htmlFor="pv-pin">Digite o seu PIN do Regem</Label>
              <input
                id="pv-pin"
                ref={campo}
                {...campoPin}
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(soDigitosDoPin(e.target.value))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void responder('autorizar');
                }}
                aria-describedby="pv-pin-nota"
                aria-invalid={aviso ? true : undefined}
                className="mt-1 min-h-12 w-full max-w-56 rounded-md border border-input bg-background px-3 text-center font-mono text-2xl tracking-[0.35em]"
              />
              {aviso ? (
                <p id="pv-pin-nota" className="mt-2 break-words text-sm font-semibold text-destructive" role="alert">
                  {aviso}
                </p>
              ) : (
                <p id="pv-pin-nota" className={`mt-2 text-sm ${texto2}`}>
                  O mesmo PIN que você usa para entrar no Regem e no PDV.
                </p>
              )}
            </div>
          </>
        )}

        {v && !pedindo && (
          <div className="grid gap-1.5 text-sm" role="status">
            {v.estado === 'fazendo' && (
              <>
                <p className="font-display text-base font-bold">Fazendo agora…</p>
                <p>O PIN conferiu e o Regem está fazendo o que você autorizou. Pode fechar: o resultado também chega no WhatsApp.</p>
              </>
            )}
            {v.estado === 'feito' && (
              <>
                <p className="font-display text-base font-bold">Feito{v.concluidaHora ? ` às ${v.concluidaHora}` : ''}</p>
                {v.resultado && <p className="break-words">{comMaiuscula(v.resultado)}</p>}
              </>
            )}
            {v.estado === 'naodeu' && (
              <>
                <p className="font-display text-base font-bold">Não deu</p>
                {v.resultado && <p className="break-words">{comMaiuscula(v.resultado)}</p>}
              </>
            )}
            {v.estado === 'recusou' && (
              <>
                <p className="font-display text-base font-bold">Você não autorizou</p>
                <p>Nada foi feito. Se mudar de ideia, peça de novo ao Mister.</p>
              </>
            )}
            {v.estado === 'venceu' && (
              <>
                <p className="font-display text-base font-bold">Este pedido venceu</p>
                <p>Ele valia até {v.valeAteHora}. Nada foi feito. Se ainda precisar, peça de novo ao Mister.</p>
              </>
            )}
            {v.estado === 'bloqueado' && (
              <>
                <p className="font-display text-base font-bold">Bloqueado por segurança</p>
                <p>O PIN foi digitado errado 5 vezes. Nada foi feito. Para tentar de novo, peça ao Mister outra vez.</p>
              </>
            )}
            {resposta && <p className={`break-words ${texto2}`}>{resposta}</p>}
          </div>
        )}
      </div>
    </Dialogo>
  );
}
