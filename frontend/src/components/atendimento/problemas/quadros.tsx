'use client';

import Link from 'next/link';
import { LinhaDoQuadro } from '@/components/delivery/avaliacoes/quadros';
import { Par, Pares } from '@/components/financeiro/contas/pecas';
import { LINK_DE_BOTAO } from '@/components/lucro/pecas';
import { Faixa, Quadro } from '@/components/prazos-pessoas/pecas';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { oQueVoltou, paresDoLimite, type TelaDosProblemas } from '@/lib/problemas';
import { cn } from '@/lib/utils';

// O ALTO DE "QUEM TEVE PROBLEMA": o que vence antes, o que pede a pessoa, quanto a loja pode dar e quem voltou. As frases são do servidor.

export function Faixas({ t }: { t: TelaDosProblemas }) {
  return (
    <>
      {t.faixa && (
        <Faixa tom={t.faixa.tom} titulo={t.faixa.titulo}>
          {t.faixa.texto}
        </Faixa>
      )}
      {t.whatsapp === 'sem_whatsapp' && (
        <Faixa tom="warn" titulo="O WhatsApp da loja não está ligado">
          <span className="block">Sem ele, a desculpa não sai por aqui.</span>
          <Link href="/whatsapp" className={cn(LINK_DE_BOTAO, 'mt-2')}>
            Abrir o WhatsApp
          </Link>
        </Faixa>
      )}
      {t.deSaude > 0 && (
        <Faixa tom="warn" titulo={t.deSaude === 1 ? '1 pessoa disse que passou mal' : `${t.deSaude} pessoas disseram que passaram mal`}>
          <span className="block">Isso não se resolve com desculpa nem com brinde, e por isso não entra nesta lista. Quem cuida é a equipe, no caso dela.</span>
          <Link href="/atendimento" className={cn(LINK_DE_BOTAO, 'mt-2')}>
            Abrir o Atendimento
          </Link>
        </Faixa>
      )}
    </>
  );
}

export function OQuePede({ t, aoAbrir }: { t: TelaDosProblemas; aoAbrir: (pedido: string) => void }) {
  return (
    <Quadro titulo="O que pede você">
      {t.pedem.length === 0 ? (
        <p className="text-sm">Ninguém espera uma desculpa agora.</p>
      ) : (
        <ul className="divide-y divide-border">
          {t.pedem.map((p, i) => (
            <LinhaDoQuadro key={p.id} titulo={p.titulo} texto={[p.texto, t.todasAsLojas && p.loja].filter(Boolean).join(' · ')}>
              <Button type="button" size="sm" variant={i ? 'outline' : 'default'} className="h-auto min-h-10 whitespace-normal" aria-label={`Ver: ${p.titulo}`} onClick={() => aoAbrir(p.id)}>
                Ver
              </Button>
            </LinhaDoQuadro>
          ))}
        </ul>
      )}
      {t.outrosPedem > 0 && <p className={`text-sm ${texto2}`}>{t.outrosPedem === 1 ? 'Mais uma pessoa espera. Ela está na lista abaixo.' : `Mais ${t.outrosPedem} pessoas esperam. Elas estão na lista abaixo.`}</p>}
    </Quadro>
  );
}

/** O presidente vê e muda os valores; o gerente vê só se ainda tem espaço. */
export function OLimite({ t, aoMudar }: { t: TelaDosProblemas; aoMudar: () => void }) {
  const { definido } = t.limite;
  return (
    <Quadro titulo="O limite">
      {definido ? (
        <div className="text-sm">
          <Pares>
            {paresDoLimite(t).map(([rotulo, valor]) => (
              <Par key={rotulo} rotulo={rotulo}>
                {valor}
              </Par>
            ))}
          </Pares>
        </div>
      ) : (
        <p className="text-sm">A loja ainda não disse quanto pode dar.{t.ehPresidente ? '' : ' Por enquanto, a desculpa vai sem brinde.'}</p>
      )}
      {!t.podeMandar && <p className={`text-sm ${texto2}`}>Nesta empresa, quem manda a desculpa é o presidente. Você pede a ele por aqui.</p>}
      {t.ehPresidente && (
        <Button type="button" size="sm" variant={definido ? 'outline' : 'default'} className="h-auto min-h-10 whitespace-normal" onClick={aoMudar}>
          {definido ? 'Mudar o limite' : 'Definir o limite'}
        </Button>
      )}
    </Quadro>
  );
}

export function ValeuAPena({ v }: { v: TelaDosProblemas['valeu'] }) {
  return (
    <Quadro titulo="Valeu a pena?">
      <div className="text-sm">
        <Pares>
          <Par rotulo="Com a desculpa">{oQueVoltou(v.com)}</Par>
          <Par rotulo="Sem a desculpa">{oQueVoltou(v.sem)}</Par>
        </Pares>
      </div>
      <p className={`text-sm ${texto2}`}>Nos últimos {v.dias} dias, quem pediu de novo em até 30 dias. É pouca gente, então serve de pista, não de prova.</p>
    </Quadro>
  );
}
