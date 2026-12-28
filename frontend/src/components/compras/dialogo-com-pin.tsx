'use client';

import { useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiCompras } from '@/lib/api-compras-prontas';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { GavetaDoPinDeAprovacao } from '@/components/mister/pin-de-aprovacao';

/** A recusa é do PIN: quem responde é o campo dele, e o diálogo continua aberto. */
export const ehDoPin = (e: unknown): boolean => e instanceof ApiError && !!e.code && (e.code.startsWith('PIN_') || e.code === 'SEM_PIN' || e.code === 'FALTA_PIN');

/**
 * Um passo das compras que só anda com o PIN de aprovação: abater o crédito na conta, desfazer e mudar o contato do fornecedor. O cursor não
 * começa no PIN: começa no campo que quem usa marcou, ou em "Voltar". O PIN se apaga depois de cada envio.
 */
export function DialogoComPin({ titulo, botao, oQue, pronto = true, voltarPara, aoFechar, aoConfirmar, children }: {
  titulo: string;
  botao: string;
  /** "Abater na conta": quem pede o PIN, para quem ainda não criou o seu. */
  oQue: string;
  /** O que mais falta, além do PIN. */
  pronto?: boolean;
  voltarPara?: string;
  aoFechar: () => void;
  /** Lança a recusa que a pessoa resolve aqui; o resto é de quem abriu, que fecha o diálogo. */
  aoConfirmar: (pin: string) => Promise<void>;
  children: React.ReactNode;
}) {
  const p = usePin(apiCompras.pin);
  const [indo, setIndo] = useState(false);
  const [erro, setErro] = useState('');
  const podeIr = pronto && p.completo && !p.travado && !indo;

  const confirmar = async () => {
    if (!podeIr) return;
    setIndo(true);
    setErro('');
    p.setAviso('');
    try {
      await aoConfirmar(p.pin);
    } catch (e) {
      if (!p.tratarErro(e)) setErro(handleApiError(e, 'Não deu certo agora.'));
    } finally {
      setIndo(false);
      p.setPin('');
    }
  };

  if (p.criando)
    return (
      <GavetaDoPinDeAprovacao
        jaTem={false}
        aoFechar={() => p.setCriando(false)}
        aoSalvar={() => {
          p.setCriando(false);
          p.abrir();
        }}
      />
    );
  return (
    <Dialogo titulo={titulo} aoFechar={aoFechar} fecharNoFundo={false} voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} data-foco-inicial disabled={indo} onClick={aoFechar}>Voltar</Button>
          {p.semPin ? (
            <Button type="button" className={BOTAO_DO_PE} onClick={() => p.setCriando(true)}>Criar o PIN de aprovação</Button>
          ) : (
            <Button type="button" className={BOTAO_DO_PE} disabled={!podeIr} onClick={() => void confirmar()}>{indo ? 'Um instante…' : botao}</Button>
          )}
        </>
      }>
      <div className="space-y-4 text-sm">
        {children}
        {erro && <Faixa tom="critico" alerta titulo={erro} texto="Nada mudou." />}
        <BlocoDoPin p={p} id="compras-pin" oQue={oQue} aoConfirmar={() => void confirmar()} />
      </div>
    </Dialogo>
  );
}
