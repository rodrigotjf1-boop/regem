'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, handleApiError } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { texto2 } from '@/components/ui/lista';
import { CampoDoPin } from '@/components/mister/campo-do-pin';
import { GavetaDoPinDeAprovacao } from '@/components/mister/pin-de-aprovacao';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { pinCompleto, podeDigitarOPin, type PinDaPagina } from '@/lib/mister-link';
import { periodo } from '@/lib/regras-da-escala';
import type { ContasDaPrevia, Montagem } from '@/lib/escala-montagem';

// PUBLICAR A ESCALA MONTADA (EC-8): o que vai ser gravado, a escolha das vagas e o PIN de aprovação (com a frase secreta antes do
// campo). Se a escala ou as regras mudaram no meio, o servidor recusa e a prévia mostra o porquê.

/** A montagem não vale mais como a tela mostrou: o diálogo fecha e ela é lida de novo. */
const RELER = ['ESCALA_MUDOU', 'REGRAS_MUDARAM', 'MONTAGEM_VENCEU', 'NAO_PRONTA', 'MONTAGEM_NAO_ENCONTRADA', 'LOJA_NAO_ENCONTRADA'];

export function DialogoPublicar({ m, contas, aoFechar, aoReler }: { m: Montagem; contas: ContasDaPrevia; aoFechar: () => void; aoReler: () => void }) {
  const [qual, setQual] = useState<PinDaPagina | null>(null);
  const [erro, setErro] = useState('');
  const [pin, setPin] = useState('');
  const [aviso, setAviso] = useState('');
  const [travado, setTravado] = useState(false);
  const [vagas, setVagas] = useState(true);
  const [enviando, setEnviando] = useState(false);
  const [criando, setCriando] = useState(false);
  const campo = useRef<HTMLInputElement>(null);
  const leitura = useRef(soAMaisNova()).current;

  const ler = useCallback(() => {
    setErro('');
    void leitura(() => api.escalaPinDaMontagem(m.id), setQual, (e) => setErro(handleApiError(e, 'Não consegui abrir a autorização agora.')));
  }, [m.id, leitura]);
  useEffect(() => {
    ler();
    return () => leitura.invalidar();
  }, [ler, leitura]);

  const semPin = qual?.tipo === 'criar';
  const digita = !!qual && podeDigitarOPin(qual);
  const completo = digita && pinCompleto(pin, qual?.tipo);
  useEffect(() => {
    if (digita && !criando) campo.current?.focus();
  }, [digita, criando]);

  const publicar = async () => {
    if (enviando || !completo || travado) return;
    setEnviando(true);
    setAviso('');
    try {
      const r = await api.escalaPublicarMontagem(m.id, { pin, criarVagas: contas.semGente > 0 && vagas });
      toast.success(r.repetido ? 'Esta escala já tinha sido publicada.' : 'Escala publicada.');
      aoReler();
      return;
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined;
      if (code && RELER.includes(code)) {
        toast.error(handleApiError(e, 'A montagem mudou. Confira de novo.'));
        aoReler();
        return;
      }
      if (code === 'SEM_PIN') ler();
      if (code === 'PIN_BLOQUEADO' || code === 'PIN_TRAVADO') setTravado(true);
      // Sem resposta não se sabe se gravou: pergunta ao servidor antes de dizer que não deu.
      if (!(e instanceof ApiError) || e.status === 0 || e.status >= 500) {
        const agora = await api.escalaMontagem(m.id).catch(() => null);
        if (agora?.situacao === 'publicada') {
          toast.success('Escala publicada.');
          aoReler();
          return;
        }
      }
      setAviso(handleApiError(e, 'Não consegui falar com o Regem. Confira a internet e tente de novo.'));
      campo.current?.focus();
    } finally {
      setPin('');
      setEnviando(false);
    }
  };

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
      titulo={`Publicar a escala de ${periodo(m.de, m.ate)}?`}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={enviando} onClick={aoFechar}>
            Cancelar
          </Button>
          {semPin ? (
            <Button type="button" className="h-auto min-h-11 whitespace-normal" onClick={() => setCriando(true)}>
              Criar o PIN de aprovação
            </Button>
          ) : (
            <Button type="button" disabled={enviando || !completo || travado} onClick={() => void publicar()}>
              {enviando ? 'Publicando…' : 'Publicar'}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <p>
          <b>
            {contas.turnos} {contas.turnos === 1 ? 'turno' : 'turnos'} de {contas.pessoas} {contas.pessoas === 1 ? 'pessoa' : 'pessoas'}
          </b>{' '}
          entram na Escala de {m.loja.nome}. Os turnos de antes dessas pessoas, neste período, saem se forem diferentes; o que já tem presença marcada fica.
        </p>
        {contas.semGente > 0 && (
          <label className="flex items-start gap-3 rounded-lg border border-border p-3">
            <input type="checkbox" className="mt-0.5 h-5 w-5 flex-none accent-primary" checked={vagas} onChange={(e) => setVagas(e.target.checked)} />
            <span className="min-w-0">
              <b className="block">
                Deixar {contas.semGente === 1 ? 'o turno sem gente como vaga' : `os ${contas.semGente} turnos sem gente como vagas`} na Escala
              </b>
              <span className={texto2}>Na vaga, o botão &quot;Oferecer o turno&quot; chama os intermitentes.</span>
            </span>
          </label>
        )}
        <p className={texto2}>Dá para mudar depois, dia a dia na Escala ou montando de novo.</p>
        {!qual && !erro && <SkeletonList rows={1} />}
        {erro && (
          <div role="alert">
            <p className="break-words">{erro}</p>
            <Button type="button" size="sm" variant="outline" className="mt-2" onClick={ler}>
              Tentar de novo
            </Button>
          </div>
        )}
        {semPin && (
          <div className="rounded-lg border border-info/40 bg-info/10 px-3 py-2" role="note" data-crie-o-pin>
            <p className="font-semibold">Publicar pede o seu PIN de aprovação, e você ainda não criou.</p>
            <p className="mt-1">É um PIN só seu, de 6 a 8 números, que você nunca digita no ponto, na cozinha nem no caixa. Leva um minuto para criar.</p>
          </div>
        )}
        {qual && !semPin && <CampoDoPin id="escala-pin" qual={qual} valor={pin} aoMudar={setPin} aoConfirmar={() => void publicar()} aviso={aviso || null} campo={campo} />}
      </div>
    </Dialogo>
  );
}
