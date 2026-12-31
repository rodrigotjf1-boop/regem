'use client';

import { AvaliacaoIfood } from '@/components/atendimento/avaliacao-ifood';
import { DecidirCancelamento } from '@/components/atendimento/decidir-cancelamento';
import { DevolucaoPixDoCaso } from '@/components/atendimento/devolucao-pix-do-caso';
import { DisputaIfood } from '@/components/atendimento/disputa-ifood';
import { EnderecoDepoisQueSaiu } from '@/components/atendimento/endereco-depois-que-saiu';
import { PassouMalDoCaso } from '@/components/atendimento/passou-mal/painel';
import { Pedido99 } from '@/components/atendimento/pedido-99';
import { RetiradaDoCaso } from '@/components/atendimento/retirada-do-caso';
import { hora, type CasoDaFila } from '@/lib/atendimento';
import { BlocoDaDecisao } from './bloco-da-decisao';
import type { RegrasDoCaso } from './regras-do-caso';

/** As peças que pedem decisão, inteiras, dentro do bloco que recolhe. CHAVE ÚNICA por peça: são irmãs (ERR-514). */
export function DecisaoDoCaso({
  caso: c,
  regras: r,
  agora,
  podeResponder,
  aoMudar,
  aoFalar,
  aoFicarSemPainel,
}: {
  caso: CasoDaFila;
  regras: RegrasDoCaso;
  agora: number | null;
  podeResponder: boolean;
  aoMudar: () => Promise<void>;
  /** Leva o texto ao campo da conversa: a pessoa confere e envia. */
  aoFalar: (texto: string) => void;
  /** O painel do "passei mal" disse que não vale para este caso ou para esta pessoa. */
  aoFicarSemPainel: () => void;
}) {
  if (!r.decisao) return null;
  const peloWhatsapp = r.noWhatsapp && r.aberto && podeResponder ? aoFalar : undefined;
  return (
    <BlocoDaDecisao titulo={r.decisao} pede={r.aberto} prazoEm={r.aberto ? c.prazoEm : null} agora={agora} comConversa={r.conversa !== null}>
      {r.passouMal && (
        <PassouMalDoCaso
          key={`passou-mal-${c.id}`}
          casoId={c.id}
          aoFicarDeFora={aoFicarSemPainel}
          aoFalar={r.aberto && podeResponder && (r.noWhatsapp || r.comChat) ? aoFalar : undefined}
        />
      )}
      {r.naPlataforma === 'disputa' && <DisputaIfood key={`disputa-${c.id}`} caso={c} agora={agora} aoMudar={aoMudar} />}
      {r.naPlataforma === 'avaliacao' && <AvaliacaoIfood key={`avaliacao-${c.id}`} caso={c} aoMudar={aoMudar} />}
      {r.naPlataforma === 'pedido99' && <Pedido99 key={`pedido99-${c.id}`} caso={c} agora={agora} aoMudar={aoMudar} />}
      {r.prazoPorFora && (
        <p key={`prazo-${c.id}`} className="break-words text-sm">
          Até {hora(c.prazoEm)}{' '}
          {c.detalhe?.mudancaPeloApp
            ? 'para aceitar ou recusar no Gestor do iFood. Sem resposta, o pedido segue como estava.'
            : 'para responder. Passado o prazo, a plataforma decide sozinha.'}
        </p>
      )}
      {r.cancelamento && <DecidirCancelamento key={`cancelamento-${c.id}`} caso={c} aoDecidir={() => void aoMudar()} />}
      {/* A retirada que ninguém buscou (mig 629): falar, ligar, esperar mais 10 minutos ou cancelar com o motivo que conta. */}
      {r.retirada && <RetiradaDoCaso key={`retirada-${c.id}`} caso={c} agora={agora ?? 0} aoMudar={aoMudar} aoFalar={peloWhatsapp} />}
      {/* A devolução no Pix que não saiu (mig 557): conferir no banco, "Já devolvi à mão" e "Tentar de novo pelo Regem". */}
      {r.devolucao && <DevolucaoPixDoCaso key={`devolucao-pix-${c.id}`} casoId={c.id} aoMudar={aoMudar} />}
      {/* O endereço novo do pedido que já saiu: o robô anotou; a equipe muda e avisa o entregador. */}
      {r.endereco && (
        <EnderecoDepoisQueSaiu key={`endereco-${c.id}`} caso={c} endereco={r.endereco} aberto={r.aberto} aoMudar={aoMudar} aoResponder={peloWhatsapp} />
      )}
    </BlocoDaDecisao>
  );
}
