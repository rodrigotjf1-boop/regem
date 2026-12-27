'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Lock } from 'lucide-react';
import type { Ajuste } from '@/components/ui/ajustes';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';

// VENCIMENTOS › AJUSTES — o que as vistas de ajuste dividem (a leitura dos papéis e as certidões): a volta à lista, o caminho para a outra
// vista e a pergunta antes de sair com alteração que ainda não foi salva.

/** O que não muda por aqui: a frase no lugar do controle. */
export const fixo = (id: string, rotulo: string, valor: string, ajuda?: string): Ajuste => ({
  id,
  rotulo,
  ajuda,
  tipo: 'livre',
  desenhar: () => (
    <span className="flex items-center gap-2 text-sm font-semibold">
      <Lock className="h-4 w-4 flex-none" aria-hidden="true" />
      <span className="min-w-0">{valor}</span>
    </span>
  ),
});

export type OutraVista = { rotulo: string; aoIr: () => void };

export function VistaDosAjustes({ voltar = 'Voltar aos papéis', aoVoltar, outra, children }: {
  voltar?: string;
  aoVoltar: () => void;
  outra?: OutraVista;
  /** O formulário diz quantas alterações ainda não foram salvas. */
  children: (aoMudarPendentes: (n: number) => void) => React.ReactNode;
}) {
  const [pendentes, setPendentes] = useState(0);
  const [saindo, setSaindo] = useState<(() => void) | null>(null);
  const topo = useRef<HTMLDivElement>(null);
  // O botão que abriu esta vista saiu da tela: o teclado e o leitor de tela começam daqui.
  useEffect(() => {
    topo.current?.focus();
  }, []);
  const sair = (para: () => void) => (pendentes ? setSaindo(() => para) : para());

  return (
    <div ref={topo} tabIndex={-1} className="space-y-4 outline-none">
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => sair(aoVoltar)}>
          <ArrowLeft className="mr-1 h-4 w-4" aria-hidden="true" />
          {voltar}
        </Button>
        {outra && (
          <Button type="button" variant="outline" size="sm" onClick={() => sair(outra.aoIr)}>
            {outra.rotulo}
          </Button>
        )}
      </div>
      {children(setPendentes)}
      {saindo && (
        <Dialogo
          alerta
          titulo="Sair sem salvar?"
          aoFechar={() => setSaindo(null)}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial onClick={() => setSaindo(null)}>
                Continuar editando
              </Button>
              <Button type="button" variant="destructive" onClick={saindo}>
                Sair sem salvar
              </Button>
            </>
          }
        >
          <p className="text-sm">{pendentes === 1 ? 'Uma alteração ainda não foi salva e se perde.' : `${pendentes} alterações ainda não foram salvas e se perdem.`}</p>
        </Dialogo>
      )}
    </div>
  );
}
