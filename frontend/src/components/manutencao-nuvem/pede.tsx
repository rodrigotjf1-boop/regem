'use client';

import type { OQueAbre } from '@/components/manutencao/agenda';
import { Cartao, DE_NOVO_MS, nomeDaLinha } from '@/components/manutencao/pecas';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { apiManutencaoNuvem as api } from '@/lib/api-manutencao-nuvem';
import type { ItemQuePede } from '@/lib/manutencao';
import { juntarOQuePede, type LinhaQuePede } from '@/lib/manutencao-nuvem';
import { useDaNuvem, type AoAbrir } from './pecas';

// "O QUE PEDE VOCÊ" (protótipo `mockups/regem-manutencao-preventiva.html`, a aba "Agenda"): o que a agenda pede e o que só a nuvem sabe (a queda de
// luz, os orçamentos e a conta) numa lista só. Se a nuvem não responde, a agenda continua inteira, e a tela diz que falta uma parte.

export function useOQuePede(vez: number) {
  const { l, carregar } = useDaNuvem(api.pede, vez, 'Não consegui ver os orçamentos e os casos da luz que esperam você.', DE_NOVO_MS);
  const v = l.tipo === 'ok' && Array.isArray(l.v?.itens) ? l.v : null;
  return { itens: v?.itens ?? [], mais: v?.mais ?? 0, falha: l.tipo === 'erro' ? l.msg : l.tipo === 'ok' ? (l.velha ?? '') : '', carregar };
}
export type DaNuvemQuePede = ReturnType<typeof useOQuePede>;
export const temOQuePede = (agenda: readonly ItemQuePede[], nuvem: DaNuvemQuePede): boolean => agenda.length > 0 || nuvem.itens.length > 0 || !!nuvem.falha;

const oQueAbre = ({ abre: { que, id }, titulo }: LinhaQuePede): OQueAbre => (que === 'queda' ? { que } : { que, id, nome: titulo });

export function OQuePedeVoce({ agenda = [], mais = 0, nuvem, aoAbrir }: { agenda?: readonly ItemQuePede[]; mais?: number; nuvem: DaNuvemQuePede; aoAbrir: AoAbrir }) {
  if (!temOQuePede(agenda, nuvem)) return null;
  const linhas = juntarOQuePede(agenda, nuvem.itens);
  return (
    <Cartao titulo="O que pede você">
      {nuvem.falha && <Falhou msg={nuvem.falha} tentar={nuvem.carregar} />}
      {linhas.length > 0 && (
        <ul className="divide-y divide-border">
          {linhas.map((x) => (
            <li key={x.chave} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2 text-sm">
              <span className="min-w-0 flex-1 basis-72">
                <b className="block break-words">{x.titulo}</b>
                <span className={`block break-words ${texto2}`}>{[x.loja, x.texto].filter(Boolean).join(' · ')}</span>
              </span>
              <Button type="button" size="sm" variant="outline" aria-label={`Abrir: ${nomeDaLinha(x.titulo, x.loja)}`} onClick={() => aoAbrir(oQueAbre(x))}>
                Abrir
              </Button>
            </li>
          ))}
        </ul>
      )}
      {mais > 0 && <p className={`text-sm ${texto2}`}>E mais {mais}, na lista abaixo.</p>}
      {nuvem.mais > 0 && <p className={`break-words text-sm ${texto2}`}>E mais {nuvem.mais} de orçamentos e consertos: aparecem aqui conforme você resolve estes.</p>}
    </Cartao>
  );
}
