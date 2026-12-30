'use client';

import { useState } from 'react';
import { handleApiError } from '@/lib/api';
import { apiContas } from '@/lib/api-contas-a-pagar';
import { emReais, type ContaQueFalta, type Primeiro } from '@/lib/contas-a-pagar';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { Frase } from '../caixa/pecas';
import { Falhou, useLeitura } from './leitura';
import { BOTAO_DO_PE } from './pecas';

// OS DOIS QUADROS ACIMA DA LISTA: "O que paga primeiro" (CB-9: o que corta a loja, com o aviso de corte antes de tudo, e depois a data) e
// as contas de todo mês que ainda não chegaram (CB-8). A ordem, as frases e quem falta são do servidor. Cada quadro lê por si: a falha de
// um não esconde o outro nem a lista.

const PRIMEIRAS = 5;

function Quadro({ id, titulo, children }: { id: string; titulo: string; children: React.ReactNode }) {
  return (
    <Card className="min-w-0 space-y-2 p-4">
      <section aria-labelledby={id} className="space-y-2">
        <h2 id={id} className="font-display text-base font-bold">
          {titulo}
        </h2>
        {children}
      </section>
    </Card>
  );
}

export function OQuePagaPrimeiro({ vez, aoAbrir }: { vez: number; aoAbrir: (id: string) => void }) {
  const { l, carregar } = useLeitura<Primeiro>(apiContas.primeiro, vez, 'Não consegui ver o que paga primeiro agora.');
  const [todas, setTodas] = useState(false);
  return (
    <Quadro id="contas-primeiro" titulo="O que paga primeiro">
      {l.tipo === 'lendo' && <SkeletonList rows={2} />}
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
      {l.tipo === 'ok' && (
        <>
          {l.velha && <Falhou msg={`${l.velha} O quadro é o da leitura de antes.`} tentar={carregar} />}
          <p className={`break-words text-sm ${texto2}`}><Frase>{l.v.frase}</Frase></p>
          {l.v.contas.length > 0 && (
            <ol className="space-y-1">
              {l.v.contas.slice(0, todas ? undefined : PRIMEIRAS).map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => aoAbrir(c.id)}
                    className="block min-h-11 w-full min-w-0 rounded-md border border-transparent px-2 py-1.5 text-left text-sm hover:border-input hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="block break-words">
                      <b className="font-semibold">{c.nome}</b>
                      {c.valorCentavos != null && <> · {emReais(c.valorCentavos)}</>}
                    </span>
                    <span className={`block break-words text-xs ${texto2}`}>{[c.loja, c.porque].filter(Boolean).join(' · ')}</span>
                  </button>
                </li>
              ))}
            </ol>
          )}
          {l.v.contas.length > PRIMEIRAS && (
            <Button type="button" size="sm" variant="ghost" aria-expanded={todas} onClick={() => setTodas((t) => !t)}>
              {todas ? 'Mostrar menos' : `Mostrar as ${l.v.contas.length}`}
            </Button>
          )}
          {todas && l.v.total > l.v.contas.length && (
            <p className={`text-xs ${texto2}`}>
              São {l.v.total} contas. As outras estão na lista, em &quot;Vencidas&quot; e &quot;Vencem logo&quot;.
            </p>
          )}
        </>
      )}
    </Quadro>
  );
}

/** "Luz · Loja Centro" → "a luz da Loja Centro": só para as quatro de fábrica; as outras vão entre aspas. */
const DE_FABRICA: Record<string, string> = { Luz: 'a luz', Água: 'a água', Gás: 'o gás', Internet: 'a internet' };
export function tituloDoTirar(titulo: string): string {
  const [nome, ...loja] = titulo.split(' · ');
  return `Tirar ${DE_FABRICA[nome] ?? `"${nome}"`}${loja.length ? ` da ${loja.join(' · ')}` : ''} das contas de todo mês?`;
}

/** "Não vem mais": o Regem para de perguntar por ela. O gerente tira a da loja dele; o servidor confere de novo. */
export function TirarDeTodoMes({ id, titulo, aoFechar, aoTirar }: { id: string; titulo: string; aoFechar: () => void; aoTirar: () => void }) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const tirar = async () => {
    if (enviando) return;
    setEnviando(true);
    setErro('');
    try {
      await apiContas.naoVemMais(id);
      toast.success('Tirada da lista: o Regem não pergunta mais por ela.');
      aoTirar();
      aoFechar();
    } catch (e) {
      setErro(handleApiError(e, 'Não consegui tirar agora. Tente de novo.'));
    } finally {
      setEnviando(false);
    }
  };
  return (
    <Dialogo
      titulo={titulo}
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={enviando} onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" className={BOTAO_DO_PE} disabled={enviando} onClick={() => void tirar()}>
            {enviando ? 'Um instante…' : 'Tirar da lista'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p>O Regem para de perguntar por ela. Use quando a loja trocou de empresa ou cancelou o serviço.</p>
        <p>Se for só débito automático, ela continua na lista: a conta ainda chega, e o débito precisa aparecer no extrato.</p>
        {erro && (
          <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
            {erro}
          </p>
        )}
      </div>
    </Dialogo>
  );
}

export function AindaNaoChegaram({ vez, aoEnviar }: { vez: number; aoEnviar: (c: ContaQueFalta) => void }) {
  const { l, carregar } = useLeitura<{ contas: ContaQueFalta[] }>(apiContas.naoChegaram, vez, 'Não consegui ver as contas que faltam agora.');
  const [tirar, setTirar] = useState<ContaQueFalta | null>(null);
  return (
    <Quadro id="contas-faltam" titulo="Contas de todo mês que ainda não chegaram">
      <p className={`break-words text-sm ${texto2}`}>Nenhum caminho traz a conta que não veio. O Regem sabe em que dia cada uma costuma chegar e pergunta 3 dias depois.</p>
      {l.tipo === 'lendo' && <SkeletonList rows={1} />}
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
      {l.tipo === 'ok' && (
        <>
          {l.velha && <Falhou msg={`${l.velha} O quadro é o da leitura de antes.`} tentar={carregar} />}
          {l.v.contas.length === 0 ? (
            <p className="text-sm">Todas as contas de todo mês chegaram.</p>
          ) : (
            <ul className="space-y-3">
              {l.v.contas.map((c) => (
                <li key={c.id} className="space-y-1.5 border-l-2 border-warn pl-3 text-sm">
                  <b className="block break-words font-semibold">{c.titulo}</b>
                  <span className={`block break-words text-xs ${texto2}`}>{c.texto}</span>
                  <span className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant="outline" aria-label={`Enviar a conta: ${c.titulo}`} onClick={() => aoEnviar(c)}>
                      Enviar a conta
                    </Button>
                    <Button type="button" size="sm" variant="ghost" aria-label={`Não vem mais: ${c.titulo}`} onClick={() => setTirar(c)}>
                      Não vem mais
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {tirar && <TirarDeTodoMes id={tirar.id} titulo={tituloDoTirar(tirar.titulo)} aoFechar={() => setTirar(null)} aoTirar={carregar} />}
    </Quadro>
  );
}
