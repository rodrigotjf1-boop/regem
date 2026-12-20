'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import { ApiError } from '@/lib/api';

// QUEM ERA EMPREGADO E PASSA A MEI (mig 593, frente 5 da contratação): o servidor recusa com `MEI_FOI_EMPREGADO` até a loja
// confirmar que a pessoa não trabalhou nela com carteira assinada nos últimos 18 meses (Lei 6.019, art. 5º-C). Só essa recusa
// tem confirmação; as outras — o turno na Escala (`MEI_COM_ESCALA`), a função que não é de entregador, a admissão aberta —
// não têm saída aqui: a frase do servidor fica no formulário, sem "confirmar mesmo assim".
const CODIGO = 'MEI_FOI_EMPREGADO';

type Pergunta = { mensagem: string; responder: (sim: boolean) => void };

export function useConfirmarMei() {
  const [pergunta, setPergunta] = useState<Pergunta | null>(null);

  /** Grava; na recusa do MEI, pergunta e, com o "sim", grava de novo com `confirmaMei`. */
  async function comConfirmacao<T>(gravar: (confirma: { confirmaMei?: true }) => Promise<T>): Promise<T> {
    try {
      return await gravar({});
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== CODIGO) throw e;
      const sim = await new Promise<boolean>((responder) => setPergunta({ mensagem: e.message, responder }));
      setPergunta(null);
      if (!sim) throw new Error('Nada foi salvo: o vínculo continua como estava.');
      return gravar({ confirmaMei: true });
    }
  }

  const dialogo = pergunta && (
    <Dialogo
      titulo="Passar um empregado a MEI"
      alerta
      fecharNoFundo={false}
      aoFechar={() => pergunta.responder(false)}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={() => pergunta.responder(false)}>
            Cancelar
          </Button>
          <Button type="button" onClick={() => pergunta.responder(true)}>
            Confirmo que não é o caso
          </Button>
        </>
      }
    >
      <div className="space-y-2 text-sm">
        <p className="m-0 break-words">{pergunta.mensagem}</p>
        <p className="m-0 break-words">A confirmação fica registrada na auditoria, com quem confirmou.</p>
      </div>
    </Dialogo>
  );

  return { comConfirmacao, dialogo };
}
