'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { pinCompleto, podeDigitarOPin, type PinDaPagina } from '@/lib/mister-link';
import { Button } from '@/components/ui/button';
import { SkeletonList } from '@/components/ui/skeleton';
import { CampoDoPin } from '@/components/mister/campo-do-pin';

// O PIN DE APROVAÇÃO nas contas a pagar: lançar, liberar, dar baixa sem o extrato, mudar como o fornecedor recebe e incluir quem cobra
// (CB-3, CB-4, CB-5, CB-7, CB-14). É o mesmo campo do Mister, com a frase secreta antes. Quem ainda não criou o PIN vê o aviso e
// "Criar o PIN de aprovação". O PIN nunca fica guardado: o campo se apaga depois de cada envio.

const DO_PIN = ['PIN_ERRADO', 'PIN_BLOQUEADO', 'PIN_TRAVADO', 'PIN_FORMATO'];

/** `ler`: a página do PIN. A do Financeiro e a de Fornecedores pedem permissões diferentes. */
export function usePin(ler: () => Promise<PinDaPagina>) {
  const [qual, setQual] = useState<PinDaPagina | null>(null);
  const [erro, setErro] = useState('');
  const [pin, setPin] = useState('');
  const [aviso, setAviso] = useState('');
  const [travado, setTravado] = useState(false);
  const [criando, setCriando] = useState(false);
  const campo = useRef<HTMLInputElement>(null);
  const leitura = useRef(soAMaisNova()).current;
  const buscar = useRef(ler);
  buscar.current = ler;

  const abrir = useCallback(() => {
    setErro('');
    void leitura(
      () => buscar.current(),
      setQual,
      (e) => setErro(handleApiError(e, 'Não consegui abrir a autorização agora.')),
    );
  }, [leitura]);
  useEffect(() => {
    abrir();
    return () => leitura.invalidar();
  }, [abrir, leitura]);

  const semPin = qual?.tipo === 'criar';
  const completo = !!qual && podeDigitarOPin(qual) && pinCompleto(pin, qual.tipo);

  /** O erro do PIN que o servidor devolveu: aparece no campo e trava quando bloqueou. `true` = era do PIN. */
  const tratarErro = (e: unknown): boolean => {
    const code = e instanceof ApiError ? e.code : undefined;
    if (code === 'SEM_PIN') {
      abrir();
      setAviso('');
      return true;
    }
    if (!code || !DO_PIN.includes(code)) return false;
    if (code === 'PIN_BLOQUEADO' || code === 'PIN_TRAVADO') setTravado(true);
    setAviso(handleApiError(e));
    campo.current?.focus();
    return true;
  };

  return { qual, erro, abrir, pin, setPin, aviso, setAviso, travado, criando, setCriando, campo, semPin, completo, tratarErro };
}
export type PinAberto = ReturnType<typeof usePin>;

/** O bloco do PIN no diálogo: carregando, erro com "Tentar de novo", o aviso de criar o PIN, ou o campo com a frase. */
export function BlocoDoPin({ p, id, oQue, aoConfirmar }: { p: PinAberto; id: string; oQue: string; aoConfirmar: () => void }) {
  if (p.erro)
    return (
      <div role="alert" className="rounded-md bg-destructive/10 px-3 py-2">
        <p className="break-words">{p.erro}</p>
        <Button type="button" size="sm" variant="outline" className="mt-2" onClick={p.abrir}>
          Tentar de novo
        </Button>
      </div>
    );
  if (!p.qual) return <SkeletonList rows={1} />;
  if (p.semPin)
    return (
      <div className="rounded-lg border border-info/40 bg-info/10 px-3 py-2" role="note" data-crie-o-pin>
        <p className="font-semibold">{oQue} pede o seu PIN de aprovação, e você ainda não criou.</p>
        <p className="mt-1">É um PIN só seu, de 6 a 8 números, que você nunca digita no ponto, na cozinha nem no caixa. Leva um minuto para criar.</p>
      </div>
    );
  return <CampoDoPin id={id} qual={p.qual} valor={p.pin} aoMudar={p.setPin} aoConfirmar={aoConfirmar} aviso={p.aviso || null} campo={p.campo} />;
}
