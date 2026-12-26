'use client';

import { apiGoverno, type Tarefa } from '@/lib/api-governo';
import { diaBr, faltam } from '@/lib/governo';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { RecadoDoErro, useEnvio } from './pecas';

// O QUE FICOU PARA FAZER: a tarefa que nasceu de uma caixa ("a mensagem pede resposta até…") ou de uma publicação confirmada. O Regem conta
// o prazo e lembra; quem responde ao governo é a pessoa. O alto de cada aba mostra só o que está aberto, e a gaveta mostra também o feito.

function LinhaDaTarefa({ t, hoje, enviando, aoAbrir, aoMarcar }: { t: Tarefa; hoje: string; enviando: boolean; aoAbrir?: () => void; aoMarcar: (feita: boolean) => void }) {
  const feita = t.situacao === 'feita';
  const passou = !feita && !!t.prazo && t.prazo < hoje;
  return (
    <li className="flex flex-wrap items-center gap-2 p-3 text-sm">
      <span className="min-w-0 flex-1 basis-52 break-words">
        <b className="block">{t.titulo}</b>
        <span className={`block text-xs ${texto2}`}>
          {[t.prazo ? `até ${diaBr(t.prazo)}, ${faltam(t.prazo, hoje)}` : 'sem prazo', t.responsavel && `com ${t.responsavel}`].filter(Boolean).join(' · ')}
        </span>
      </span>
      {passou && <Selo tom="critico">Prazo passou</Selo>}
      {feita && <Selo tom="ok">Feita</Selo>}
      {aoAbrir && (
        <Button type="button" size="sm" variant="outline" aria-label={`Ver: ${t.titulo}`} onClick={aoAbrir}>
          Ver
        </Button>
      )}
      <Button type="button" size="sm" variant="outline" disabled={enviando} aria-label={`${feita ? 'Reabrir' : 'Marcar como feita'}: ${t.titulo}`} onClick={() => aoMarcar(!feita)}>
        {feita ? 'Reabrir' : 'Marcar como feita'}
      </Button>
    </li>
  );
}

export function Tarefas({ itens, hoje, aoAbrir, aoMudar }: { itens: readonly Tarefa[]; hoje: string; aoAbrir?: (t: Tarefa) => void; aoMudar: () => void }) {
  const envio = useEnvio(aoMudar);
  return (
    <div className="space-y-2">
      <ul className="divide-y divide-border rounded-md border border-border bg-card">
        {itens.map((t) => (
          <LinhaDaTarefa
            key={t.id}
            t={t}
            hoje={hoje}
            enviando={envio.enviando}
            aoAbrir={aoAbrir && (() => aoAbrir(t))}
            aoMarcar={(feita) =>
              void envio.mandar(
                () => apiGoverno.feita(t.id, { versao: t.versao, feita }),
                () => {
                  toast.success(feita ? 'Anotado: feita.' : 'Tarefa reaberta.');
                  aoMudar();
                },
              )
            }
          />
        ))}
      </ul>
      <RecadoDoErro erro={envio.erro} />
    </div>
  );
}

/** No alto da aba, só o que está aberto. Sem nada para fazer, não aparece. */
export function ParaFazer({ origem, vez, aoAbrir, aoMudar }: { origem: Tarefa['origem']; vez: number; aoAbrir: (t: Tarefa) => void; aoMudar: () => void }) {
  const { l, carregar } = useLeitura(apiGoverno.tarefas, vez, 'Não consegui ler as tarefas agora.');
  const abertas = l.tipo === 'ok' ? l.v.itens.filter((t) => t.origem === origem && t.situacao === 'aberta') : [];
  if (l.tipo === 'lendo' || (l.tipo === 'ok' && !abertas.length)) return null;
  return (
    <section aria-labelledby="gov-fazer" className="space-y-2">
      <h3 id="gov-fazer" className="font-display text-base font-bold">
        Para fazer
      </h3>
      {l.tipo === 'erro' ? <Falhou msg={l.msg} tentar={carregar} /> : <Tarefas itens={abertas} hoje={l.v.hoje} aoAbrir={aoAbrir} aoMudar={aoMudar} />}
    </section>
  );
}
