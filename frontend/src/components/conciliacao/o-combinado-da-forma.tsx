'use client';

import { useEffect, useId, useState } from 'react';
import { getCategoria } from '@/lib/api';
import { apiConciliacao, lerConciliacaoDisponivel } from '@/lib/api-conciliacao';
import { FORMAS_DO_TIPO, type FormaCombinada } from '@/lib/conciliacao';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Par, Pares } from '@/components/financeiro/contas/pecas';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { texto2 } from '@/components/ui/lista';

// "O COMBINADO", dentro da janela de editar a forma (CN-4): o que o contrato do cartão, do Pix ou do vale diz, loja por loja. Só para ler:
// mudar é na aba "Taxas do mês", com o PIN. Não aparece com a conciliação desligada, no servidor da loja nem na forma sem contrato.

export function OCombinadoDaForma({ tipo }: { tipo: string | null | undefined }) {
  const [disponivel, setDisponivel] = useState(false);
  useEffect(() => {
    if (NO_SERVIDOR_DA_LOJA || !['presidente', 'gerente'].includes(getCategoria() ?? '')) return;
    let vale = true;
    void lerConciliacaoDisponivel().then((d) => {
      if (vale) setDisponivel(d);
    });
    return () => {
      vale = false;
    };
  }, []);
  const formas = FORMAS_DO_TIPO[tipo ?? ''];
  return disponivel && formas ? <Combinados formas={formas} /> : null;
}

function Combinados({ formas }: { formas: readonly FormaCombinada[] }) {
  const id = useId();
  const { l, carregar } = useLeitura(() => apiConciliacao.taxas({}), 0, 'Não consegui ler o combinado agora.');
  const itens = l.tipo === 'ok' ? l.v.itens.filter((x) => formas.some((f) => f === x.forma) && x.combinado) : [];
  return (
    <div role="group" aria-labelledby={id} className="space-y-1 rounded-md border border-border p-3">
      <p id={id} className="text-sm font-semibold">
        O combinado
      </p>
      {l.tipo === 'lendo' && <p className={`text-sm ${texto2}`}>Lendo…</p>}
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
      {l.tipo === 'ok' &&
        (!l.v.veValores ? (
          <p className="text-sm">O presidente cuida do combinado.</p>
        ) : itens.length ? (
          <Pares>
            {itens.map((x) => (
              <Par key={x.chave} rotulo={formas.length > 1 ? `${x.nome} · ${x.loja}` : x.loja}>
                {x.combinado!.taxa}, {x.combinado!.prazo}, com {x.quemCobra}
              </Par>
            ))}
          </Pares>
        ) : (
          <p className="text-sm">Ninguém informou o contrato desta forma.</p>
        ))}
      <p className={`text-xs ${texto2}`}>É o que quem cobra desconta de você. Para ver o cobrado ou mudar, abra a aba &quot;Taxas do mês&quot;.</p>
    </div>
  );
}
