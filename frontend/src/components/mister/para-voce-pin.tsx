'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, handleApiError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { ESPERANDO, comMaiuscula, linhaDaResposta, pinCompleto, podeDigitarOPin, reais, type VistaDoLinkDoMister } from '@/lib/mister-link';
import { rotaDoItem, type CartaoParaVoce } from '@/lib/para-voce';
import { CampoDoPin } from './campo-do-pin';
import { GavetaDoPinDeAprovacao } from './pin-de-aprovacao';

// MISTER › PARA VOCÊ — AUTORIZAR COM O PIN NA TELA (CP-4 do protótipo: a tela aberta não prova quem está na frente dela). É a mesma
// proposta, o mesmo PIN e as mesmas tentativas da página do link que vai ao WhatsApp: respondeu aqui, o link deixa de valer. O que
// aparece aqui é o que o servidor vai fazer; se o pedido mudar com o diálogo aberto, ele recusa e a pessoa confere de novo.
// Só o PIN de aprovação vale nesta tela (D-AG-63): o computador da loja é de todos. Quem ainda não criou cria daqui mesmo.

type Vista = VistaDoLinkDoMister & { versao: string };

export function DialogoDoPin({ cartao, aoFechar, aoMudar }: { cartao: Pick<CartaoParaVoce, 'id'>; aoFechar: () => void; aoMudar: () => void }) {
  const [v, setV] = useState<Vista | null>(null);
  const [pin, setPin] = useState('');
  const [aviso, setAviso] = useState('');
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState<'autorizar' | 'nao' | null>(null);
  const [criando, setCriando] = useState(false);
  const campo = useRef<HTMLInputElement>(null);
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
  const semPin = pedindo && v?.pin?.tipo === 'criar';
  const digita = pedindo && podeDigitarOPin(v?.pin);
  const completo = digita && pinCompleto(pin, v?.pin?.tipo);
  useEffect(() => {
    if (digita && !criando) campo.current?.focus();
  }, [digita, criando]);

  // Enquanto o Regem faz, acompanha a cada 3 s, só com a aba à vista.
  const fazendo = !!v && ESPERANDO.includes(v.estado);
  useEffect(() => {
    if (fazendo) return lerComAbaVisivel(ler, 3_000);
  }, [fazendo, ler]);

  const responder = async (qual: 'autorizar' | 'nao') => {
    if (!v || enviando || (qual === 'autorizar' && !completo)) return;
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
  if (criando)
    return (
      <GavetaDoPinDeAprovacao
        jaTem={false}
        aoFechar={() => setCriando(false)}
        aoSalvar={() => {
          setCriando(false);
          ler();
        }}
      />
    );
  return (
    <Dialogo
      titulo={semPin ? 'Crie antes o seu PIN de aprovação' : pedindo ? 'Confirme com o seu PIN' : 'Autorização'}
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
            {semPin ? (
              <Button type="button" className="h-auto min-h-11 whitespace-normal" disabled={!!enviando} onClick={() => setCriando(true)}>
                Criar o PIN de aprovação
              </Button>
            ) : (
              <Button type="button" className="h-auto min-h-11 whitespace-normal" disabled={!!enviando || !completo} onClick={() => void responder('autorizar')}>
                {enviando === 'autorizar' ? 'Conferindo o PIN…' : v?.botao}
              </Button>
            )}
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
              {semPin ? (
                <div className="rounded-lg border border-info/40 bg-info/10 px-3 py-2 text-sm" role="note" data-crie-o-pin>
                  <p className="font-semibold">Por esta tela, só o PIN de aprovação autoriza.</p>
                  <p className="mt-1">
                    É um PIN só seu, de 6 a 8 números, que você nunca digita no ponto, na cozinha nem no caixa. Leva um minuto para criar. Se preferir, responda pelo link que
                    chegou no seu WhatsApp.
                  </p>
                  {aviso && (
                    <p className="mt-2 font-semibold text-destructive" role="alert">
                      {aviso}
                    </p>
                  )}
                </div>
              ) : (
                <CampoDoPin id="pv-pin" qual={v.pin} valor={pin} aoMudar={setPin} aoConfirmar={() => void responder('autorizar')} aviso={aviso || null} campo={campo} />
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
