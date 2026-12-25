'use client';

import { Button, buttonVariants } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import type { ContaPronta } from '@/lib/conferencia-fiscal';
import { Faixa } from './faixa';
import { QuemEOContador } from './quem-e-o-contador';
import type { BaixarPlanilha } from './use-baixar-planilha';

/** "Mandar a conta ao contador?": a pergunta pronta e a planilha. Nada é marcado: a conta é refeita cada vez que a tela abre. */
export function DialogoDaConta({ d, planilha, aoFechar }: { d: ContaPronta; planilha: BaixarPlanilha; aoFechar: () => void }) {
  const comprido = 'h-auto min-h-11 whitespace-normal';
  return (
    <Dialogo
      titulo="Mandar a conta ao contador?"
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
          <Button type="button" variant="outline" className={comprido} disabled={planilha.baixando} onClick={planilha.baixar}>
            {planilha.baixando ? 'Baixando…' : 'Baixar a planilha'}
          </Button>
          <a href={d.whatsapp} target="_blank" rel="noopener noreferrer" className={buttonVariants({ className: comprido })}>
            Abrir o WhatsApp
            <span className="sr-only"> (abre em outra aba)</span>
          </a>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <QuemEOContador contador={d.contador} />
        <p>
          <b>Vai junto:</b> {d.contador.vaiJunto}
        </p>
        <div className="space-y-1">
          <label htmlFor="conta-mensagem" className="text-sm font-medium text-foreground">
            A mensagem
          </label>
          <textarea
            id="conta-mensagem"
            readOnly
            rows={5}
            value={d.mensagem}
            className="w-full rounded-md border border-input bg-secondary px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <p className={texto2}>O WhatsApp abre com a mensagem escrita. Baixe a planilha antes e anexe na conversa.</p>
        </div>
        {planilha.erro && <Faixa tom="critico" texto={planilha.erro} alerta />}
      </div>
    </Dialogo>
  );
}
