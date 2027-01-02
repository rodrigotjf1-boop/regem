'use client';

import { Par, Pares } from '@/components/financeiro/contas/pecas';
import { QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Dica } from '@/components/seguranca-alimentos/pecas';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import { abrirConserto } from '@/lib/api-cozinha';
import { COMO_ACERTAR, DEPOIS_DE_ACERTAR, type CameraNaTela, type CamerasDoFarol } from '@/lib/recorte-do-caixa';
import { toast } from '@/lib/toast';

// OS DIÁLOGOS DE UMA CÂMERA: pedir a manutenção, pelo mesmo serviço de Tarefas › Manutenção, e como acertar o relógio, que só se acerta no gravador.

/** O pedido é da parada: a câmera que já tem um não abre outro, nem com dois toques. */
export function PedirAManutencao({ c, loja, voltarPara, aoFechar, aoPedir }: { c: CameraNaTela; loja: CamerasDoFarol['loja']; voltarPara: string; aoFechar: () => void; aoPedir: () => void }) {
  const envio = useEnvio();
  const m = c.manutencao;
  if (!m) return null;
  const { id, titulo, descricao, equipamentoRef, prioridade } = m;
  const pedido = { id, titulo, descricao, equipamentoRef, prioridade };
  const pedir = () =>
    void envio.mandar(
      pedido,
      () => abrirConserto(loja.id, pedido),
      () => {
        toast.success('Pedido aberto. Acompanhe em Tarefas › Manutenção, em Pedidos.');
        aoPedir();
      },
    );
  return (
    <QuadroDoEnvio titulo="Pedir a manutenção" confirmar="Pedir" pronto voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={pedir}>
      <div tabIndex={-1} data-foco-inicial className="space-y-3 outline-none">
        <p className="break-words font-semibold">
          {c.nome}, {loja.nome}
        </p>
        <Pares>
          <Par rotulo="O que é">{titulo}</Par>
          <Par rotulo="O que se sabe">{descricao}</Par>
          <Par rotulo="Prioridade">Alta</Par>
        </Pares>
        <Dica>{c.parada ? 'Peça para conferir primeiro a tomada, a fonte e o cabo dela.' : 'Peça para conferir no gravador se ela está marcada para gravar e se o disco dele está bom.'}</Dica>
      </div>
    </QuadroDoEnvio>
  );
}

export function ComoAcertarORelogio({ c, voltarPara, aoFechar }: { c: CameraNaTela; voltarPara: string; aoFechar: () => void }) {
  return (
    <Dialogo
      titulo="Como acertar o relógio"
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <Button type="button" variant="outline" data-foco-inicial onClick={aoFechar}>
          Fechar
        </Button>
      }
    >
      <div className="space-y-3 text-sm">
        <p className="break-words">O relógio do gravador está {c.relogio.diz}.</p>
        <ol className="list-decimal space-y-1 pl-5">
          {COMO_ACERTAR(c).map((passo) => (
            <li key={passo} className="break-words">
              {passo}
            </li>
          ))}
        </ol>
        <Dica>{DEPOIS_DE_ACERTAR}</Dica>
      </div>
    </Dialogo>
  );
}
