'use client';

import { useState } from 'react';
import {
  comMaiuscula,
  contaDoRecebivel,
  diaBr,
  diaComSemana,
  ehGolpe,
  emPorcento,
  emReais,
  paraTirar,
  quantos,
  type CreditoACasar,
  type ParaTirar,
  type RecebivelAberto,
} from '@/lib/conciliacao';
import { dataHoraNaLoja } from '@/lib/hoje-na-loja';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { ListaDados, texto2 } from '@/components/ui/lista';
import { Historico, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';

// AS PARTES DA GAVETA DE UM RECEBÍVEL (protótipo `mockups/regem-conciliacao.html`): a conta, o que explica a diferença, a taxa, de onde
// vem cada número, a prova, o crédito que pode ser dele, o que aconteceu e o que dá para desfazer. Os números e as frases são do servidor.

type R = { r: RecebivelAberto };

/** A conta de cima para baixo: cada número numa linha, com o que o explica embaixo do nome. */
export function AConta({ r }: R) {
  return (
    <Secao titulo="A conta">
      <dl className="divide-y divide-border overflow-hidden rounded-md border border-border text-sm">
        {contaDoRecebivel(r).map((p, i) => (
          <div key={i} className={cn('flex flex-wrap items-baseline gap-x-4 gap-y-0.5 px-3 py-2', p.total && 'bg-secondary font-bold')}>
            <dt className="min-w-0 flex-1 basis-40 break-words">
              {p.rotulo}
              {p.apoio && <span className={`block text-xs font-normal ${texto2}`}>{p.apoio}</span>}
            </dt>
            <dd className="ml-auto whitespace-nowrap font-mono">{typeof p.valor === 'number' ? emReais(p.valor) : p.valor}</dd>
          </div>
        ))}
      </dl>
    </Secao>
  );
}

export function OQueExplica({ r }: R) {
  const { situacao, debitos } = r.linha;
  if (situacao !== 'diferenca' || !debitos.length) return null;
  return (
    <Secao titulo="O que explica a diferença">
      <ul className="list-disc space-y-1 pl-5 text-sm">
        {debitos.map((d, i) => (
          <li key={i} className="break-words">
            {d.tipo === 'falta' && <b>Falta entender · </b>}
            {[emReais(-d.centavos), d.texto, d.dia && diaBr(d.dia, r.hoje)].filter(Boolean).join(' · ')}
          </li>
        ))}
      </ul>
    </Secao>
  );
}

export function ATaxa({ r }: R) {
  const { taxa, prazo, debitos } = r.linha;
  if (!taxa && !prazo) return null;
  const aMais = debitos.reduce((t, d) => t + (d.tipo === 'taxa' ? d.centavos : 0), 0);
  return (
    <Secao titulo="A taxa: combinada × cobrada">
      <Pares>
        {taxa && <Par rotulo="Combinada">{taxa.combinada === null ? 'Ninguém informou ainda' : emPorcento(taxa.combinada)}</Par>}
        {taxa && <Par rotulo="Cobrada">{taxa.cobrada === null ? 'Falta o dado' : emPorcento(taxa.cobrada)}</Par>}
        {taxa && aMais > 0 && (
          <Par rotulo="A mais">
            {emReais(aMais)} em {emReais(taxa.baseCentavos)} de vendas
          </Par>
        )}
        {prazo && (
          <Par rotulo="Prazo">
            O combinado é {quantos(prazo.combinado, 'dia', 'dias')}; caiu em {prazo.real}.
          </Par>
        )}
      </Pares>
    </Secao>
  );
}

export function DeOndeVem({ r }: R) {
  if (!r.deOndeVem.length) return null;
  return (
    <Secao titulo="De onde vem cada número">
      <Pares>
        {r.deOndeVem.map((x) => (
          <Par key={x.numero} rotulo={x.numero}>
            {comMaiuscula(x.origem)}
          </Par>
        ))}
      </Pares>
    </Secao>
  );
}

/** O que é comprido fica fechado até a pessoa pedir. */
function VerMais({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  const [aberto, setAberto] = useState(false);
  return (
    <div className="space-y-2">
      <Button type="button" size="sm" variant="outline" aria-expanded={aberto} onClick={() => setAberto((a) => !a)}>
        {aberto ? 'Esconder' : rotulo}
      </Button>
      {aberto && children}
    </div>
  );
}

export function AProva({ r }: R) {
  const { frases, pedidos, porDia, temMais } = r.prova;
  if (!frases.length && !pedidos.length && !porDia.length) return null;
  const reais = (v: number | null) => <span className="whitespace-nowrap font-mono">{v === null ? '—' : emReais(v)}</span>;
  return (
    <Secao titulo="A prova pronta">
      <ul className="list-disc space-y-1 pl-5 text-sm">
        {frases.map((f) => (
          <li key={f} className="break-words">
            {f}
          </li>
        ))}
      </ul>
      {pedidos.length > 0 && (
        <VerMais rotulo={pedidos.length === 1 ? 'Ver o pedido' : `Ver os ${pedidos.length} pedidos`}>
          <ListaDados
            legenda="Os pedidos deste recebível"
            linhas={pedidos.map((p, i) => ({ ...p, i }))}
            chave={(p) => String(p.i)}
            nome={(p) => p.pedido ?? 'sem número'}
            colunas={[
              { titulo: 'Pedido', celula: (p) => <span className="break-words font-semibold">{p.pedido ?? 'Sem número'}</span> },
              { titulo: 'Dia', celula: (p) => (p.dia ? diaBr(p.dia, r.hoje) : '—') },
              { titulo: 'Venda', celula: (p) => reais(p.vendaCentavos) },
              { titulo: 'Repasse', celula: (p) => reais(p.repasseCentavos) },
              ...(pedidos.some((p) => p.texto) ? [{ titulo: 'O que diz', celula: (p: { texto: string | null }) => <span className="break-words">{p.texto ?? '—'}</span> }] : []),
            ]}
          />
          {temMais && <p className={`text-xs ${texto2}`}>A lista para nos {pedidos.length} primeiros: este recebível tem mais pedidos.</p>}
        </VerMais>
      )}
      {porDia.length > 0 && (
        <VerMais rotulo="Ver dia por dia">
          <Pares>
            {porDia.map((d) => (
              <Par key={d.dia} rotulo={diaComSemana(d.dia, r.hoje)}>
                <span className="font-mono">{emReais(d.centavos)}</span>
              </Par>
            ))}
          </Pares>
        </VerMais>
      )}
      {r.pergunta && <p className={`text-xs ${texto2}`}>Vai junto do texto que você manda. O Regem não abre contestação.</p>}
    </Secao>
  );
}

/** Os créditos sem dono que podem ser deste recebível. Casar é decisão da pessoa, com o PIN (CN-7). */
export function ParaCasar({ r, aoCasar }: R & { aoCasar: (c: CreditoACasar) => void }) {
  if (!r.acoes.casar) return null;
  return (
    <Secao titulo="Créditos parecidos no extrato">
      <p className={`break-words text-sm ${texto2}`}>
        {ehGolpe(r.linha) ? 'Se a contestação deu certo e o dinheiro voltou, case com o crédito dele.' : 'Se um destes é o dinheiro deste recebível, case com ele.'} São os créditos sem dono da loja, o
        de valor mais perto primeiro.
      </p>
      {r.creditos.length === 0 ? (
        <p className="text-sm">Nenhum crédito sem dono que sirva no extrato desta loja.</p>
      ) : (
        <ul className="space-y-2">
          {r.creditos.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border border-border p-3 text-sm">
              <span className="min-w-0 flex-1 basis-48">
                <b className="font-mono">{emReais(c.centavos)}</b>
                <span className={`block break-words text-xs ${texto2}`}>{[diaComSemana(c.dia, r.hoje), `conta ${c.conta}`, c.texto].filter(Boolean).join(' · ')}</span>
              </span>
              <Button type="button" size="sm" variant="outline" aria-label={`Casar com este: ${emReais(c.centavos)} de ${diaBr(c.dia, r.hoje)}`} onClick={() => aoCasar(c)}>
                Casar com este
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Secao>
  );
}

export function OQueAconteceu({ r }: R) {
  return (
    <Secao titulo="O que aconteceu">
      {r.aconteceu.length ? (
        <Historico itens={r.aconteceu.map((x) => ({ texto: x.texto, quem: null, quando: x.em ? dataHoraNaLoja(x.em) : diaBr(x.dia, r.hoje) }))} />
      ) : (
        <p className="text-sm">Nada ainda.</p>
      )}
    </Secao>
  );
}

const TIRAR: Record<ParaTirar['que'], string> = { decisao: 'Desfazer', golpe: 'Desmarcar', marca: 'Tirar' };

export function OQueDaParaDesfazer({ r, ocupado, aoTirar }: R & { ocupado: boolean; aoTirar: (x: ParaTirar) => void }) {
  const itens = paraTirar(r);
  if (!itens.length) return null;
  return (
    <Secao titulo="O que dá para desfazer">
      <ul className="space-y-2">
        {itens.map((x, i) => (
          <li key={i} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border border-border p-3 text-sm">
            <span className="min-w-0 flex-1 basis-48 break-words">{x.texto}</span>
            <Button type="button" size="sm" variant="outline" disabled={ocupado} aria-label={`${TIRAR[x.que]}: ${x.texto}`} onClick={() => aoTirar(x)}>
              {TIRAR[x.que]}
            </Button>
          </li>
        ))}
      </ul>
    </Secao>
  );
}
