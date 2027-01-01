'use client';

import { useState } from 'react';
import { apiIaDoDono } from '@/lib/api-ia-do-dono';
import { estaFechada, IAS, NOME_DA_IA, PEDE_RELER, type Ia } from '@/lib/ia-do-dono';
import { toast } from '@/lib/toast';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { Dica, Escolher, Quadro, useDecisao } from '@/components/mister/autorizacoes/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

// O GERENTE não vê as ligações: ele pede a dele, e o presidente liga com o PIN. Com a porta fechada, nada disto aparece.

const TITULO = 'pedir-ligacao-titulo';

export function PedirUmaLigacao() {
  const { l, carregar } = useLeitura(apiIaDoDono.quadro, 0, 'Não consegui ver os seus pedidos agora.');
  const [pedindo, setPedindo] = useState(false);
  if (l.tipo === 'lendo' || (l.tipo === 'ok' && (estaFechada(l.v) || l.v.presidente))) return null;
  const q = l.tipo === 'ok' && !estaFechada(l.v) && !l.v.presidente ? l.v : null;
  const faltam = q ? IAS.filter((ia) => !q.pedidas.includes(ia)) : [];
  const fechar = () => setPedindo(false);
  return (
    <Card className="min-w-0 p-4">
      <section aria-labelledby={TITULO} className="space-y-3">
        <h2 id={TITULO} tabIndex={-1} className="break-words font-display text-base font-bold focus:outline-none">
          A sua IA
        </h2>
        {!q ? (
          <Falhou msg={l.tipo === 'erro' ? l.msg : ''} tentar={carregar} />
        ) : (
          <>
            <p className="text-sm">
              Só o presidente vê esta parte. Se você quer usar a sua IA, peça a ele. {q.loja ? `Ela vai ver só a ${q.loja}.` : 'Antes, peça para ligarem você a uma loja.'}
            </p>
            {q.pedidas.length > 0 && <Dica>Você já pediu para ligar o {q.pedidas.map((ia) => NOME_DA_IA[ia]).join(' e o ')}. O presidente vê o pedido nesta tela.</Dica>}
            {q.loja && faltam.length > 0 && (
              <Button type="button" className={BOTAO_DO_PE} onClick={() => setPedindo(true)}>
                Pedir
              </Button>
            )}
          </>
        )}
      </section>
      {pedindo && q?.loja && faltam.length > 0 && (
        <Pedir
          loja={q.loja}
          ias={faltam}
          aoFechar={fechar}
          aoFeito={() => {
            fechar();
            toast.success('Pedido feito.');
            carregar();
          }}
          aoReler={() => {
            fechar();
            carregar();
          }}
        />
      )}
    </Card>
  );
}

function Pedir({ loja, ias, aoFechar, aoFeito, aoReler }: { loja: string; ias: readonly Ia[]; aoFechar: () => void; aoFeito: () => void; aoReler: () => void }) {
  const [ia, setIa] = useState<Ia>(ias[0]);
  const d = useDecisao({ aoReler, pedeReler: PEDE_RELER });
  return (
    <Quadro
      titulo="Pedir uma ligação"
      botao="Pedir"
      d={d}
      aoFechar={aoFechar}
      aoMandar={() => void d.mandar(() => apiIaDoDono.pedir(ia), aoFeito, 'Não consegui pedir agora.')}
      voltarPara={TITULO}
      focoNoCampo
    >
      <Escolher id="ia-pedida" rotulo="Qual IA você usa" valor={ia} opcoes={ias.map((v) => ({ v, rotulo: NOME_DA_IA[v] }))} aoMudar={setIa} foco />
      <p>Ela vai ver só a {loja}. Quem liga é o presidente.</p>
    </Quadro>
  );
}
