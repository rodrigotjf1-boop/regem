'use client';

import { useEffect, useState } from 'react';
import type { EnvioNaTela } from '@/lib/envio-ao-fornecedor';
import { Button } from '@/components/ui/button';
import { Gaveta } from '@/components/ui/sobreposto';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { OEnvio } from './envio';

// "O CAMINHO" do pedido que o Regem mandou (protótipo `mockups/regem-compras-e-fornecedores.html`, "O que pedir" › um pedido já mandado):
// quando foi, para quem, o que ele respondeu e o que fazer agora. Aparece na linha do pedido em Estoque › Pedidos, até ele chegar.

export function GavetaDoCaminho({ nome, envio, manda, voltarPara, aoFechar, aoMudar, aoReceber, aoEscrever }: {
  /** O nome do pedido em Estoque › Pedidos. */
  nome: string;
  envio: EnvioNaTela;
  /** Quem manda pedido também diz se a mensagem chegou. */
  manda: boolean;
  voltarPara: string;
  aoFechar: () => void;
  aoMudar: () => void;
  /** Ausente para quem não recebe mercadoria. */
  aoReceber?: () => void;
  /** Ele não respondeu, ou não recebeu: a mensagem pronta, para a pessoa mandar do WhatsApp ou do e-mail dela. */
  aoEscrever?: () => void;
}) {
  // O que a pessoa acabou de marcar aparece já; a lista relê, e o que ela trouxer vale.
  const [e, setE] = useState(envio);
  useEffect(() => setE(envio), [envio]);
  const semNoticia = e.situacao === 'sem_resposta' || e.situacao === 'nao_entregue';
  return (
    <Gaveta titulo={nome} aoFechar={aoFechar} voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoFechar}>Fechar</Button>
          {semNoticia && aoEscrever && <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoEscrever}>Enviar ao fornecedor</Button>}
          {aoReceber && <Button type="button" className={BOTAO_DO_PE} onClick={aoReceber}>Conferir e receber</Button>}
        </>
      }>
      <div data-caminho={e.situacao}>
        <OEnvio e={e} manda={manda} marca
          aoMudar={(novo) => {
            setE(novo);
            aoMudar();
          }} />
      </div>
    </Gaveta>
  );
}
