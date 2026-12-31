'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiCancelamentos } from '@/lib/api-cancelamentos';
import { SEM_FILTRO, type FiltroDaLista, type Pede, type QuadroDosCancelamentos } from '@/lib/cancelamentos-para-contestar';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { Bloco } from '@/components/conciliacao/quadro';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Faixa, Par, Pares } from '@/components/financeiro/contas/pecas';
import { LinhaDoQuadro, Valor } from '@/components/lucro/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { AsDuasSaidas } from './antes-de-aceitar';
import { GavetaDoCancelamento } from './gaveta-do-cancelamento';
import { ID_DA_LISTA, ListaDosCancelamentos } from './lista-dos-cancelamentos';

// ATENDIMENTO › CANCELAMENTOS PARA CONTESTAR (protótipo `mockups/regem-lojas-nos-aplicativos.html`, AP-8 a AP-11; mig 661, só nuvem, desligado de
// fábrica): os cancelados do iFood e da 99 que ainda dá para contestar, na ordem em que vencem, com a prova do que o Regem gravou e o texto pronto.
// Quem contesta é a pessoa, no Portal ou no aplicativo da 99: aqui nada é mandado a eles.

const NAO_DEU = 'Não consegui abrir os cancelamentos agora. Nada mudou.';
const RELE_A_CADA_MS = 5 * 60_000;

export function CancelamentosParaContestar() {
  const { l, carregar } = useLeitura(apiCancelamentos.quadro, 0, NAO_DEU);
  useEffect(() => lerComAbaVisivel(carregar, RELE_A_CADA_MS), [carregar]);

  if (l.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando os cancelamentos
        </p>
        <SkeletonList rows={4} />
      </div>
    );
  if (l.tipo === 'erro')
    return (
      <Card className="p-4">
        <Falhou msg={l.msg} tentar={carregar} />
      </Card>
    );
  return (
    <div className="space-y-4">
      {l.velha && (
        <Card className="p-4">
          <Falhou msg={`${l.velha} A tela é a da leitura de antes.`} tentar={carregar} />
        </Card>
      )}
      <Vista q={l.v} reler={carregar} />
    </div>
  );
}

function Vista({ q, reler }: { q: QuadroDosCancelamentos; reler: () => void }) {
  const [f, setF] = useState<FiltroDaLista>(SEM_FILTRO);
  const filtrar = useCallback((m: Partial<FiltroDaLista>) => setF((a) => ({ ...a, ...m })), []);
  const [aberto, setAberto] = useState<string | null>(null);
  // Vindo do aviso do Mister (`?pedido=…`): abre aquele. O endereço fica limpo, para o recarregar não abrir de novo.
  useEffect(() => {
    const endereco = new URL(window.location.href);
    const pedido = endereco.searchParams.get('pedido');
    if (!pedido) return;
    setAberto(pedido);
    endereco.searchParams.delete('pedido');
    window.history.replaceState(null, '', endereco);
  }, []);
  // Aberto pelo endereço, não há botão a quem devolver o foco: fechada a gaveta, ele vai para a lista.
  const estavaAberto = useRef(false);
  useEffect(() => {
    if (!aberto && estavaAberto.current && document.activeElement === document.body) document.getElementById(ID_DA_LISTA)?.focus();
    estavaAberto.current = !!aberto;
  }, [aberto]);

  return (
    <>
      <p id="cancelamentos-titulo" tabIndex={-1} className={`break-words text-sm outline-none ${texto2}`} role="status">
        {q.titulo}
      </p>
      {q.linhas.length === 0 ? (
        <Faixa tom="ok" titulo="Nenhum cancelamento para contestar">
          Quando o iFood ou a 99 cancelar um pedido sem pagar a loja, ele aparece aqui com o prazo.
        </Faixa>
      ) : (
        <>
          {q.faixa && (
            <Faixa tom="aviso" titulo={q.faixa.titulo}>
              {q.faixa.texto}
            </Faixa>
          )}
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            <OQuePedeVoce pedem={q.pedem} aoTodo={q.aoTodo} aoVer={setAberto} />
            <div className="space-y-4">
              <Bloco titulo="Na hora da disputa">
                <AsDuasSaidas />
                <p className={`break-words text-sm ${texto2}`}>Este aviso aparece em Atendimento, antes do botão de aceitar.</p>
              </Bloco>
              <Bloco titulo="Em 90 dias">
                <Pares>
                  {q.soma.map((s) => (
                    <Par key={s.rotulo} rotulo={s.rotulo}>
                      <Valor forte>{s.valor}</Valor>
                    </Par>
                  ))}
                </Pares>
              </Bloco>
            </div>
          </div>
          <ListaDosCancelamentos q={q} f={f} aoFiltrar={filtrar} aoAbrir={setAberto} />
        </>
      )}
      {aberto && <GavetaDoCancelamento key={aberto} id={aberto} aoFechar={() => setAberto(null)} aoMudar={reler} />}
    </>
  );
}

function OQuePedeVoce({ pedem, aoTodo, aoVer }: { pedem: readonly Pede[]; aoTodo: string | null; aoVer: (id: string) => void }) {
  return (
    <Bloco titulo="O que pede você">
      {pedem.length === 0 ? (
        <p className="break-words text-sm">Nada pede você agora.</p>
      ) : (
        <ol className="divide-y divide-border">
          {pedem.map((p, i) => (
            <LinhaDoQuadro key={`${p.id} ${p.titulo}`} n={i + 1} titulo={p.titulo} texto={p.texto}>
              {p.valor && <Valor forte>{p.valor}</Valor>}
              <Button type="button" size="sm" className="min-h-11" variant={i ? 'outline' : 'default'} aria-label={`Ver: ${p.titulo}`} onClick={() => aoVer(p.id)}>
                Ver
              </Button>
            </LinhaDoQuadro>
          ))}
        </ol>
      )}
      {aoTodo && <p className={`break-words text-sm ${texto2}`}>{aoTodo}</p>}
    </Bloco>
  );
}
