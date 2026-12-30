'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { handleApiError } from '@/lib/api';
import { recusaDoTreino, type PessoaDaTarefa, type TreinoDaTarefa } from '@/lib/tarefa-da-maquina';
import { toast } from '@/lib/toast';

// POR QUE A TAREFA DA MÁQUINA ESTÁ SEM DONO, e a quem dá para passar (SST-8). A frase e os nomes são do servidor; quem escolhe é a pessoa, num
// toque. Aparece ao criar a tarefa, na tarefa aberta e na edição que foi recusada.

const QUE_QUEBRA = 'h-auto min-h-11 flex-1 basis-56 whitespace-normal px-2 py-2 [overflow-wrap:anywhere]';

export function TreinoDaMaquina({ titulo, texto, treino, podePassar = true, alerta = false, focar = false, passar, aoPassar, children }: {
  titulo: string;
  /** O que o servidor disse da recusa. Sem ele, o motivo da tarefa. */
  texto?: string;
  treino: TreinoDaTarefa;
  /** Falso para quem não pode mudar esta tarefa: lê o motivo, sem os botões. */
  podePassar?: boolean;
  /** A recusa de uma gravação: o leitor de tela fala na hora. */
  alerta?: boolean;
  /** O título recebe o foco: a peça tomou o lugar do formulário. */
  focar?: boolean;
  passar: (p: PessoaDaTarefa) => Promise<unknown>;
  aoPassar: () => void;
  /** Os outros botões da peça. */
  children?: ReactNode;
}) {
  const [agora, setAgora] = useState({ texto: texto ?? treino.porque, quem: treino.quem });
  const [passando, setPassando] = useState('');
  const alto = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focar) alto.current?.focus();
  }, [focar]);

  async function passarPara(p: PessoaDaTarefa) {
    if (passando) return;
    setPassando(p.id);
    try {
      await passar(p);
      toast.success(`Tarefa passada para ${p.nome}.`);
      aoPassar();
    } catch (e) {
      // O treino ou o turno mudou enquanto a pessoa lia: vale o motivo de agora.
      const recusa = recusaDoTreino(e);
      if (recusa) setAgora(recusa);
      else toast.error(handleApiError(e, 'Não consegui passar a tarefa agora. Tente de novo.'));
    } finally {
      setPassando('');
    }
  }

  return (
    <section className="space-y-3 rounded-md border border-warn/50 bg-warn/10 p-3" aria-label={titulo} role={alerta ? 'alert' : undefined} data-treino-da-maquina>
      <div className="space-y-1">
        <h3 ref={alto} tabIndex={focar ? -1 : undefined} className="font-display text-sm font-bold outline-none">
          {titulo}
        </h3>
        <p className="text-sm [overflow-wrap:anywhere]">{agora.texto}</p>
        {podePassar && !agora.quem.length && (
          <p className={`text-sm ${texto2}`}>Para dar a tarefa a alguém, ponha no turno quem tem o treino, em Escalas, ou anote o treino em Pessoas › Saúde e segurança.</p>
        )}
      </div>
      {((podePassar && agora.quem.length > 0) || children) && (
        <div className="flex flex-wrap gap-2">
          {podePassar &&
            agora.quem.map((p) => (
              <Button key={p.id} type="button" className={QUE_QUEBRA} disabled={!!passando} onClick={() => void passarPara(p)}>
                {passando === p.id ? 'Passando…' : `Passar para ${p.nome}`}
              </Button>
            ))}
          {children}
        </div>
      )}
    </section>
  );
}

/** O outro botão da peça, na mesma linha: quebra o texto e nunca se espreme. */
export function OutroBotao({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <Button type="button" variant="outline" className={QUE_QUEBRA} onClick={onClick}>
      {children}
    </Button>
  );
}
