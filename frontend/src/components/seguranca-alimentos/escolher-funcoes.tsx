'use client';

import { useId, useState } from 'react';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { apiEquipe } from '@/lib/api-seguranca-alimentos';
import type { FuncaoNaTela } from '@/lib/seguranca-alimentos';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';

// QUE FUNÇÕES MEXEM COM A COMIDA: é o presidente quem diz, uma vez, e vale para a empresa inteira. Quem está nessas funções entra na aba, com
// o curso e a data do exame. Só as que mudaram vão; a que ficou sem resposta continua aparecendo como pergunta.

export function EscolherFuncoes({ voltarPara, aoFechar, aoMudar }: { voltarPara: string; aoFechar: () => void; aoMudar: () => void }) {
  const envio = useEnvio();
  const { l, carregar } = useLeitura(() => apiEquipe.funcoes(), 0, 'Não consegui ler as funções do cadastro agora.');
  const [disse, setDisse] = useState<Record<string, boolean>>({});
  const funcoes = l.tipo === 'ok' ? l.v.funcoes : [];
  const mudaram = funcoes.filter((f) => f.id in disse && disse[f.id] !== f.mexe);

  const enviar = () => {
    if (!mudaram.length) return;
    const oQue = { funcoes: mudaram.map((f) => ({ id: f.id, mexe: disse[f.id] ? ('sim' as const) : ('nao' as const) })) };
    void envio.mandar(oQue, () => apiEquipe.responderFuncoes(oQue), (r) => {
      toast.success(r.feito);
      aoMudar();
      aoFechar();
    });
  };
  return (
    <QuadroDoEnvio titulo="Que funções mexem com a comida?" confirmar="Guardar" pronto={mudaram.length > 0} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <p className="break-words focus:outline-none" tabIndex={-1} data-foco-inicial>
        Quem prepara, monta, embala ou serve a comida. Vale para todas as lojas.
      </p>
      {l.tipo === 'lendo' && <SkeletonList rows={4} />}
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
      {l.tipo === 'ok' && funcoes.length === 0 && <p className="break-words">Nenhuma função no cadastro ainda. Elas ficam em Cadastros › Funções.</p>}
      {funcoes.length > 0 && (
        <ul className="divide-y divide-border">
          {funcoes.map((f) => (
            <UmaFuncao key={f.id} f={f} valor={f.id in disse ? disse[f.id] : f.mexe} aoMudar={(v) => setDisse((d) => ({ ...d, [f.id]: v }))} />
          ))}
        </ul>
      )}
    </QuadroDoEnvio>
  );
}

function UmaFuncao({ f, valor, aoMudar }: { f: FuncaoNaTela; valor: boolean | null; aoMudar: (v: boolean) => void }) {
  const id = useId();
  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <fieldset className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <legend className="float-left min-w-0 flex-1 basis-48 break-words font-semibold">
          {f.nome}
          <span className={`block text-xs font-normal ${texto2}`}>{f.pessoas === 1 ? '1 pessoa' : `${f.pessoas} pessoas`}</span>
        </legend>
        <span className="flex gap-2">
          {[true, false].map((v) => (
            <label
              key={String(v)}
              htmlFor={`${id}-${v}`}
              className={cn('flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3', valor === v ? 'border-primary bg-primary/10' : 'border-input bg-card')}
            >
              <input id={`${id}-${v}`} type="radio" name={id} checked={valor === v} onChange={() => aoMudar(v)} className="h-4 w-4 accent-[hsl(var(--primary))]" />
              {v ? 'Mexe' : 'Não mexe'}
            </label>
          ))}
        </span>
      </fieldset>
    </li>
  );
}
