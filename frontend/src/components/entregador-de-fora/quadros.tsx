'use client';

import { useState } from 'react';
import { emReais, quantos } from '@/lib/conciliacao';
import { ACAO, ondeEsta, oQueNaoSei, oQuePedeVoce, parteDoDia, type AcaoDoPedido, type LojaNaTela, type PedeVoce, type QuemLeva } from '@/lib/entregador-de-fora';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { Dica, Linha, Linhas, Numero } from '@/components/preparo/pecas';
import { Button } from '@/components/ui/button';
import { Selo } from '@/components/ui/lista';
import { cn } from '@/lib/utils';
import { Contratar } from './dialogos';
import { Painel } from './pecas';

// OS QUADROS DO "QUEM LEVA?": o que pede você, os da casa, o gasto de hoje e o serviço que falta ligar.

const PRINCIPAL: ReadonlySet<AcaoDoPedido> = new Set(['chamar', 'pedir', 'esperar']);

export function OQuePedeVoce({ r, aoAgir }: { r: QuemLeva; aoAgir: (acao: AcaoDoPedido, de: PedeVoce) => void }) {
  const pedem = oQuePedeVoce(r);
  const naoSei = oQueNaoSei(r);
  if (!pedem.length && !naoSei)
    return r.pedidos.length && r.pedidos.every((p) => p.situacao === 'casa' || p.situacao === 'chamada' || p.situacao === 'espera') ? (
      <Faixa tom="ok" titulo="Nada pede você agora">
        Todo pedido pronto tem quem leve. O Painel do Delivery avisa se mudar.
      </Faixa>
    ) : null;
  return (
    <Painel id="defora-pede" titulo="O que pede você" data="pede">
      {pedem.length > 0 && (
        <Linhas>
          {pedem.map((x) => (
            <Linha key={x.pedido.id} titulo={x.titulo} texto={x.texto}>
              <span className="flex flex-wrap gap-2">
                {x.acoes.map((a) => (
                  <Button key={a} type="button" size="sm" variant={PRINCIPAL.has(a) ? 'default' : 'outline'} aria-label={`${ACAO[a]}: ${x.titulo.replace(/^O p/, 'p')}`} onClick={() => aoAgir(a, x)}>
                    {ACAO[a]}
                  </Button>
                ))}
              </span>
            </Linha>
          ))}
        </Linhas>
      )}
      {naoSei && <p className="break-words text-sm">{naoSei}</p>}
    </Painel>
  );
}

export function OsDaCasa({ r }: { r: QuemLeva }) {
  const varias = r.lojas.length > 1;
  const nomeDe = (lojaId: string) => r.lojas.find((l) => l.id === lojaId)!;
  return (
    <Painel id="defora-casa" titulo="Os da casa" data="casa">
      {r.casa.length ? (
        <Linhas>
          {r.casa.map((e) => {
            const { nome, fuso } = nomeDe(e.lojaId);
            const onde = ondeEsta(e, fuso);
            return (
              <Linha key={`${e.lojaId}|${e.id}`} titulo={e.nome} texto={varias ? nome : null}>
                {onde.selo ? <Selo tom={onde.selo}>{onde.texto}</Selo> : <span className="break-words">{onde.texto}</span>}
              </Linha>
            );
          })}
        </Linhas>
      ) : (
        <p className="break-words text-sm">Nenhum entregador da casa hoje. Quem está na escala ou tem entrega na rua aparece aqui.</p>
      )}
      {r.casa.some((e) => e.situacao === 'nao_sei') && <Dica>A hora de volta vem da posição no app do entregador, ou do tempo que as entregas da loja costumam levar.</Dica>}
    </Painel>
  );
}

export function OGastoDeHoje({ r }: { r: QuemLeva }) {
  const { tetoDia } = r.ajustes;
  return (
    <Painel id="defora-gasto" titulo="O gasto de hoje" data="gasto">
      <ul className="space-y-3 text-sm">
        {r.lojas.map((l) => {
          const parte = l.gasto != null && tetoDia != null ? parteDoDia(l.gasto, tetoDia) : null;
          return (
            <li key={l.id} className="space-y-1">
              <p className="break-words">
                {l.nome}:{' '}
                {l.gasto != null && tetoDia != null ? (
                  <b>
                    <Numero>{emReais(l.gasto)}</Numero> de <Numero>{emReais(tetoDia)}</Numero>
                  </b>
                ) : (
                  <b>{quantos(l.corridas, 'corrida', 'corridas')}</b>
                )}
              </p>
              {parte !== null && (
                <span aria-hidden="true" className="block h-2 overflow-hidden rounded-full bg-secondary">
                  <span className={cn('block h-full rounded-full', parte >= 80 ? 'bg-warn' : 'bg-info')} style={{ width: `${parte}%` }} />
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <Dica>O que passa do limite do dia não sai. Quem muda o limite é o presidente, nos ajustes.</Dica>
    </Painel>
  );
}

/** As lojas que ainda não têm de onde chamar. */
export function NenhumServico({ r, aoMudar }: { r: QuemLeva; aoMudar: () => void }) {
  const [loja, setLoja] = useState<LojaNaTela | null>(null);
  const sem = r.lojas.filter((l) => !l.servico.ligado);
  if (!sem.length) return null;
  const todas = sem.length === r.lojas.length;
  return (
    <Painel id="defora-servico" titulo={todas ? 'Nenhum serviço ligado' : 'Lojas sem serviço ligado'} data="servico">
      <p className="break-words text-sm">O iFood Sob Demanda se contrata no Portal do Parceiro, sem mensalidade. Depois, é só ligar aqui.</p>
      {r.podeChamar ? (
        <Linhas>
          {sem.map((l) => (
            <Linha key={l.id} titulo={l.nome} texto={l.servico.motivo}>
              <Button type="button" size="sm" variant="outline" aria-label={`Como contratar: ${l.nome}`} onClick={() => setLoja(l)}>
                Como contratar
              </Button>
            </Linha>
          ))}
        </Linhas>
      ) : (
        <Dica>Quem liga é o presidente{todas ? '' : `: ${sem.map((l) => l.nome).join(', ')}`}.</Dica>
      )}
      {loja && <Contratar loja={loja} aoMudar={aoMudar} aoFechar={() => setLoja(null)} />}
    </Painel>
  );
}
