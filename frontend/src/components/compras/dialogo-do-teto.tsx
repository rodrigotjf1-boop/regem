'use client';

import { useState } from 'react';
import { handleApiError } from '@/lib/api';
import { apiCompras } from '@/lib/api-compras-prontas';
import { rotuloDoTeto } from '@/lib/compras-prontas';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { GavetaDoPinDeAprovacao } from '@/components/mister/pin-de-aprovacao';

/** Mudar o teto muda quanto dinheiro sai sem o PIN: a porta pede o PIN de aprovação, e o que mais mudou na tela é salvo junto. */
export function DialogoDoTeto({ de, para, outras, aoSalvar, aoFechar }: {
  /** Em centavos; zero é sem teto. */
  de: number;
  para: number;
  /** Quantas alterações, além do teto, vão no mesmo salvar. */
  outras: number;
  /** Lança a recusa: o diálogo fica aberto e diz o motivo. */
  aoSalvar: (pin: string) => Promise<void>;
  aoFechar: () => void;
}) {
  const p = usePin(apiCompras.pin);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const pronto = p.completo && !p.travado && !salvando;

  const salvar = async () => {
    if (!pronto) return;
    setSalvando(true);
    setErro('');
    p.setAviso('');
    try {
      await aoSalvar(p.pin);
    } catch (e) {
      if (!p.tratarErro(e)) setErro(handleApiError(e, 'Não consegui salvar agora.'));
      setSalvando(false);
    } finally {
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
    <Dialogo titulo="Mudar o teto de pedidos?" aoFechar={aoFechar} fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} data-foco-inicial disabled={salvando} onClick={aoFechar}>Voltar</Button>
          {p.semPin ? (
            <Button type="button" className={BOTAO_DO_PE} onClick={() => p.setCriando(true)}>Criar o PIN de aprovação</Button>
          ) : (
            <Button type="button" className={BOTAO_DO_PE} disabled={!pronto} onClick={() => void salvar()}>{salvando ? 'Salvando…' : 'Salvar com o PIN'}</Button>
          )}
        </>
      }>
      <div className="space-y-4 text-sm">
        <div className="space-y-1">
          <p className="break-words">
            {para ? <>Cada loja passa a mandar até <b className="whitespace-nowrap">{rotuloDoTeto(para)}</b> por dia com &quot;enviar&quot; e o número. Acima disso, entra o PIN.</> : 'Sem teto, todo pedido passa a pedir o seu PIN.'}
          </p>
          <p className="break-words">{de ? <>Hoje o teto é de <b className="whitespace-nowrap">{rotuloDoTeto(de)}</b>.</> : 'Hoje a loja não tem teto.'}{outras ? ` ${outras === 1 ? 'A outra alteração vai' : `As outras ${outras} alterações vão`} junto.` : ''}</p>
        </div>
        {erro && <Faixa tom="critico" alerta titulo={erro} texto="Nada mudou." />}
        <BlocoDoPin p={p} id="teto-pin" oQue="Mudar o teto" aoConfirmar={() => void salvar()} />
      </div>
    </Dialogo>
  );
}
