'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { SkeletonList } from '@/components/ui/skeleton';
import { CampoDoPin } from '@/components/mister/campo-do-pin';
import { handleApiError } from '@/lib/api';
import { apiConferenciaFiscal, codigoDaRecusa } from '@/lib/api-conferencia-fiscal';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { pinCompleto, podeDigitarOPin, type PinDaPagina } from '@/lib/mister-link';

// O PIN DE APROVAÇÃO na correção fiscal (FR-4): a frase secreta antes do campo, o mesmo campo do Mister e da Escala (`CampoDoPin`). Quem
// ainda não criou o PIN vê o aviso e "Criar o PIN de aprovação". O PIN nunca é guardado: o campo se apaga depois de cada envio.

/** `focar`: o PIN é a primeira coisa que o diálogo pede. Quando há outro campo antes, o foco fica nele. */
export function usePinDaConferencia(focar: boolean) {
  const [qual, setQual] = useState<PinDaPagina | null>(null);
  const [erro, setErro] = useState('');
  const [pin, setPin] = useState('');
  const [aviso, setAviso] = useState('');
  const [travado, setTravado] = useState(false);
  const [criando, setCriando] = useState(false);
  const campo = useRef<HTMLInputElement>(null);
  const leitura = useRef(soAMaisNova()).current;

  const ler = useCallback(() => {
    setErro('');
    void leitura(
      () => apiConferenciaFiscal.pin(),
      setQual,
      (e) => setErro(handleApiError(e, 'Não consegui abrir a autorização agora.')),
    );
  }, [leitura]);
  useEffect(() => {
    ler();
    return () => leitura.invalidar();
  }, [ler, leitura]);

  const semPin = qual?.tipo === 'criar';
  const digita = !!qual && podeDigitarOPin(qual);
  const completo = digita && pinCompleto(pin, qual?.tipo);
  useEffect(() => {
    if (focar && digita && !criando) campo.current?.focus();
  }, [focar, digita, criando]);

  /** A recusa que é do PIN aparece no campo dele, e trava quando ele bloqueou. `true` = era do PIN. */
  const tratarErro = (e: unknown): boolean => {
    const code = codigoDaRecusa(e);
    if (code === 'SEM_PIN') {
      setAviso('');
      ler();
      return true;
    }
    if (code === 'PIN_BLOQUEADO' || code === 'PIN_TRAVADO') setTravado(true);
    else if (code !== 'PIN_ERRADO' && code !== 'PIN_FORMATO') return false;
    setAviso(handleApiError(e));
    campo.current?.focus();
    return true;
  };

  return { qual, erro, ler, pin, setPin, aviso, setAviso, travado, criando, setCriando, campo, semPin, completo, tratarErro };
}

export type PinDaConferencia = ReturnType<typeof usePinDaConferencia>;

/** O bloco do PIN no diálogo: carregando, erro com "Tentar de novo", o aviso de criar o PIN, ou o campo com a frase. */
export function BlocoDoPin({ p, id, aoConfirmar }: { p: PinDaConferencia; id: string; aoConfirmar: () => void }) {
  if (p.erro)
    return (
      <div role="alert" className="rounded-md bg-destructive/10 px-3 py-2">
        <p className="break-words">{p.erro}</p>
        <Button type="button" size="sm" variant="outline" className="mt-2" onClick={p.ler}>
          Tentar de novo
        </Button>
      </div>
    );
  if (!p.qual) return <SkeletonList rows={1} />;
  if (p.semPin)
    return (
      <div className="rounded-lg border border-info/40 bg-info/10 px-3 py-2" role="note" data-crie-o-pin>
        <p className="font-semibold">Corrigir pede o seu PIN de aprovação, e você ainda não criou.</p>
        <p className="mt-1">É um PIN só seu, de 6 a 8 números, que você nunca digita no ponto, na cozinha nem no caixa. Leva um minuto para criar.</p>
      </div>
    );
  return <CampoDoPin id={id} qual={p.qual} valor={p.pin} aoMudar={p.setPin} aoConfirmar={aoConfirmar} aviso={p.aviso || null} campo={p.campo} />;
}
