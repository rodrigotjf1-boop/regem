'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiNotasCompra } from '@/lib/api-notas-compra';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { pinCompleto, podeDigitarOPin, type PinDaPagina } from '@/lib/mister-link';
import { Button } from '@/components/ui/button';
import { SkeletonList } from '@/components/ui/skeleton';
import { CampoDoPin } from '@/components/mister/campo-do-pin';

// O PIN DE APROVAÇÃO nas notas de compra: as respostas à SEFAZ, a confirmação em lote e a autorização da Ciência pedem o PIN de
// aprovação do presidente (NS-3, D-AG-47), com a frase secreta antes do campo — o mesmo campo do Mister e da Escala
// (`CampoDoPin`). Quem ainda não criou o PIN vê o aviso e "Criar o PIN de aprovação" (a gaveta do Mister). O PIN nunca é guardado:
// o campo se apaga depois de cada envio.

/** `focar`: o PIN é a primeira coisa que o diálogo pede. Com um texto a escrever antes, o cursor começa nele, e o PIN, que chega depois, não o puxa. */
export function usePinDasNotas(focar = true) {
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
      () => apiNotasCompra.pin(),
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

  /** O erro do PIN que o servidor devolveu: mostra no campo e trava quando bloqueou. `true` = era do PIN. */
  const tratarErro = (e: unknown): boolean => {
    const code = e instanceof ApiError ? e.code : undefined;
    if (code === 'SEM_PIN') {
      ler();
      setAviso('');
      return true;
    }
    if (code === 'PIN_BLOQUEADO' || code === 'PIN_TRAVADO') setTravado(true);
    if (code === 'PIN_ERRADO' || code === 'PIN_BLOQUEADO' || code === 'PIN_TRAVADO' || code === 'PIN_FORMATO') {
      setAviso(handleApiError(e));
      campo.current?.focus();
      return true;
    }
    return false;
  };

  return { qual, erro, ler, pin, setPin, aviso, setAviso, travado, criando, setCriando, campo, semPin, digita, completo, tratarErro };
}

export type PinDasNotas = ReturnType<typeof usePinDasNotas>;

/** O bloco do PIN no diálogo: carregando, erro com "Tentar de novo", o aviso de criar o PIN, ou o campo com a frase. */
export function BlocoDoPin({ p, id, oQue, aoConfirmar }: { p: PinDasNotas; id: string; oQue: string; aoConfirmar: () => void }) {
  if (!p.qual && !p.erro) return <SkeletonList rows={1} />;
  if (p.erro)
    return (
      <div role="alert" className="rounded-md bg-destructive/10 px-3 py-2">
        <p className="break-words">{p.erro}</p>
        <Button type="button" size="sm" variant="outline" className="mt-2" onClick={p.ler}>
          Tentar de novo
        </Button>
      </div>
    );
  if (p.semPin)
    return (
      <div className="rounded-lg border border-info/40 bg-info/10 px-3 py-2" role="note" data-crie-o-pin>
        <p className="font-semibold">{oQue} pede o seu PIN de aprovação, e você ainda não criou.</p>
        <p className="mt-1">É um PIN só seu, de 6 a 8 números, que você nunca digita no ponto, na cozinha nem no caixa. Leva um minuto para criar.</p>
      </div>
    );
  return <CampoDoPin id={id} qual={p.qual} valor={p.pin} aoMudar={p.setPin} aoConfirmar={aoConfirmar} aviso={p.aviso || null} campo={p.campo} />;
}
