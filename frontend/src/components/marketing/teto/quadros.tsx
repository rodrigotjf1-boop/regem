'use client';

import {
  SEMANA, comAsPropostas, estadoDasPropostas, fraseDoPedido, lojaDaCampanha, mesEscrito, nomeDoDia, oQueFaltaParaSair, oQuePede, quadroDoPorque, queEsperam, semCentavos,
  type CaminhoDaMensagem, type DiaFraco, type TelaDasPropostas,
} from '@/lib/campanhas-com-teto';
import { diaBr, emReais } from '@/lib/conciliacao';
import { Bloco } from '@/components/conciliacao/quadro';
import { BOTAO_DO_PE, Faixa, Par, Pares } from '@/components/financeiro/contas/pecas';
import { LinhaDoQuadro, Valor } from '@/components/lucro/pecas';
import { Button } from '@/components/ui/button';
import { Dica } from './pecas';

// OS QUADROS do alto da aba Propostas: como o mês está, o que pede uma resposta, o teto e o porquê da primeira que espera.

/** Como o mês está, numa faixa: sem teto, o teto que chegou, a semana sem proposta, a conta que falhou. */
export function ComoOMesEsta({ t, montando, aoMontar, aoMudarOTeto }: { t: TelaDasPropostas; montando: boolean; aoMontar: () => void; aoMudarOTeto: () => void }) {
  const e = estadoDasPropostas(t);
  const montar = (rotulo: string) => (
    <Button type="button" size="sm" variant="outline" className={`mt-2 ${BOTAO_DO_PE}`} disabled={montando} onClick={aoMontar}>
      {montando ? 'Um instante…' : rotulo}
    </Button>
  );
  const teto = (rotulo: string) =>
    t.mudaOTeto && (
      <Button type="button" size="sm" variant="outline" className={`mt-2 ${BOTAO_DO_PE}`} onClick={aoMudarOTeto}>
        {rotulo}
      </Button>
    );
  if (e.tipo === 'normal') return null;
  if (e.tipo === 'chegou')
    return (
      <Faixa tom="aviso" titulo={`O teto de ${e.mes} chegou`}>
        <span className="block">Nada mais sai até {e.volta}, nem as automáticas. As propostas ficam guardadas.</span>
        {teto('Mudar o teto')}
      </Faixa>
    );
  if (e.tipo === 'sem_teto')
    return (
      <Faixa tom="info" titulo={t.mudaOTeto ? 'Você ainda não escolheu o teto' : 'O presidente ainda não escolheu o teto do mês'}>
        <span className="block">Sem ele, as campanhas e as automáticas saem como sempre, e eu não proponho nenhuma.</span>
        {teto('Escolher o teto')}
      </Faixa>
    );
  if (e.tipo === 'falhou')
    return (
      <Faixa tom="critico" titulo="Não consegui montar as propostas agora">
        <span className="block">Nada foi mandado.</span>
        {montar('Tentar de novo')}
      </Faixa>
    );
  if (e.tipo === 'primeira')
    return (
      <Faixa tom="info" titulo="Vou olhar a venda, o estoque e as datas">
        <span className="block">A primeira proposta aparece aqui.</span>
        {montar('Olhar agora')}
      </Faixa>
    );
  // Também é assim depois de "Agora não" e da que já saiu: por isso não se diz que a venda está no costume.
  return (
    <Faixa tom="ok" titulo="Nada a propor agora">
      Olho a venda, o estoque e as datas todo dia. Quando houver motivo, a proposta aparece aqui.
    </Faixa>
  );
}

/** O que falta para a mensagem sair: o número ou a aprovação da Meta. */
export function OQueFaltaParaSair({ w, pedindo, aoPedir }: { w: CaminhoDaMensagem; pedindo: boolean; aoPedir: (() => void) | null }) {
  const falta = oQueFaltaParaSair(w);
  if (!falta) return null;
  return (
    <Faixa tom="aviso" titulo={falta.titulo}>
      <span className="block">{falta.texto}</span>
      {falta.botao && aoPedir && (
        <Button type="button" size="sm" variant="outline" className={`mt-2 ${BOTAO_DO_PE}`} disabled={pedindo} onClick={aoPedir}>
          {pedindo ? 'Um instante…' : falta.botao}
        </Button>
      )}
    </Faixa>
  );
}

export function OQuePedeVoce({ t, aoAbrir, aoPedirUma }: { t: TelaDasPropostas; aoAbrir: (id: string) => void; aoPedirUma: () => void }) {
  const pedem = oQuePede(t);
  return (
    <Bloco titulo={t.mudaOTeto ? 'O que pede você' : 'O que espera o presidente'}>
      {pedem.length ? (
        <ol className="divide-y divide-border">
          {pedem.map((c, i) => (
            <LinhaDoQuadro key={c.id} n={i + 1} titulo={c.nome} texto={`${lojaDaCampanha(c, t.lojas, t.mudaOTeto)}. ${fraseDoPedido(c, t.mudaOTeto)}`}>
              <Button type="button" size="sm" variant="outline" aria-label={`Ver: ${c.nome}`} onClick={() => aoAbrir(c.id)}>
                Ver
              </Button>
            </LinhaDoQuadro>
          ))}
        </ol>
      ) : (
        <p className="text-sm">Nada esperando uma resposta.</p>
      )}
      {!t.mudaOTeto && (
        <>
          <Dica>Quem define o teto e manda a campanha é o presidente.{!t.semTeto && ' Você pode pedir uma.'}</Dica>
          {!t.semTeto && (
            <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} onClick={aoPedirUma}>
              Pedir uma campanha
            </Button>
          )}
        </>
      )}
    </Bloco>
  );
}

/** Só o presidente recebe estes números. */
export function OTetoDoMes({ t, aoMudar }: { t: TelaDasPropostas; aoMudar: () => void }) {
  if (!t.teto) return null;
  const juntas = comAsPropostas(t);
  return (
    <Bloco titulo={`O teto de ${mesEscrito(t)}`}>
      <Pares>
        <Par rotulo="O teto">
          <Valor forte>{emReais(t.teto.centavos)}</Valor>
        </Par>
        <Par rotulo="Já saiu">
          <Valor>{emReais(t.teto.saiu)}</Valor>
          <span className="block">As automáticas entram na conta</span>
        </Par>
        <Par rotulo="Marcado">
          <Valor>{emReais(t.teto.marcado)}</Valor>
        </Par>
        <Par rotulo="Ainda cabe">
          <Valor forte>{emReais(t.teto.cabe)}</Valor>
          {juntas && <span className="block">{juntas}</span>}
        </Par>
      </Pares>
      {t.teto.partes.length > 0 && (
        <details className="text-sm">
          <summary className="min-h-11 cursor-pointer content-center font-semibold">Para onde foi</summary>
          <ul className="space-y-1 pt-1">
            {t.teto.partes.map((x) => (
              <li key={`${x.nome}-${x.marcada}`} className="flex flex-wrap justify-between gap-x-3">
                <span className="min-w-0 flex-1 basis-40 break-words">
                  {x.nome}
                  {x.marcada && ' (marcada)'}: {x.mensagens === 1 ? '1 mensagem' : `${x.mensagens} mensagens`}
                </span>
                <Valor>{emReais(x.centavos)}</Valor>
              </li>
            ))}
          </ul>
        </details>
      )}
      <Dica>Quando o teto chega, tudo para até {diaBr(t.volta, t.hoje)}.</Dica>
      <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} onClick={aoMudar}>
        Mudar o teto
      </Button>
    </Bloco>
  );
}

/** As barras da semana, com o valor escrito ao lado: o dia fraco é o que se destaca. O gerente não recebe os valores. */
function BarrasDaSemana({ fraco }: { fraco: DiaFraco }) {
  const dias = fraco.porDia;
  if (!dias?.length) return null;
  const maior = Math.max(1, ...dias.map((d) => d.media));
  const do_dia = new Map(dias.map((d) => [d.diaDaSemana, d.media]));
  return (
    <figure className="space-y-2">
      <ul className="space-y-1.5 text-sm">
        {SEMANA.filter((d) => do_dia.has(d)).map((d) => {
          const media = do_dia.get(d) ?? 0;
          const alvo = d === fraco.diaDaSemana;
          return (
            <li key={d} className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-2">
              <span className={alvo ? 'font-bold' : undefined}>{nomeDoDia(d)}</span>
              <span className="h-3 rounded bg-secondary" aria-hidden="true">
                <span className={`block h-3 rounded ${alvo ? 'bg-primary' : 'bg-secondary-foreground/40'}`} style={{ width: `${Math.max(2, Math.round((media / maior) * 100))}%` }} />
              </span>
              <Valor forte={alvo}>{semCentavos(media)}</Valor>
            </li>
          );
        })}
      </ul>
      <figcaption>
        <Dica>Média das últimas {fraco.semanas} semanas.</Dica>
      </figcaption>
    </figure>
  );
}

/** Por que a primeira que espera foi proposta. */
export function OPorque({ t }: { t: TelaDasPropostas }) {
  const primeira = queEsperam(t).find((c) => quadroDoPorque(c, t.hoje));
  const q = primeira && quadroDoPorque(primeira, t.hoje);
  if (!q) return null;
  return (
    <Bloco titulo={q.titulo}>
      {q.frase && <p className="break-words text-sm">{q.frase}</p>}
      {q.fraco && <BarrasDaSemana fraco={q.fraco} />}
      {q.pares.length > 0 && (
        <Pares>
          {q.pares.map((x) => (
            <Par key={x.rotulo} rotulo={x.rotulo}>
              {x.valor}
            </Par>
          ))}
        </Pares>
      )}
    </Bloco>
  );
}
