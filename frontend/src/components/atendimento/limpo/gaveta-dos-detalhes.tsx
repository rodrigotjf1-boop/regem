'use client';

import type { ReactNode } from 'react';
import { ReceiptText } from 'lucide-react';
import { CartaoDoCliente } from '@/components/atendimento/cartao-do-cliente';
import { FotoDoCaso } from '@/components/atendimento/foto-do-caso';
import { HistoricoDaCor } from '@/components/atendimento/historico-da-cor';
import { PorQueDoNivel } from '@/components/atendimento/por-que-do-nivel';
import { PremioDeDesculpas } from '@/components/atendimento/premio-de-desculpas';
import { Button } from '@/components/ui/button';
import { Gaveta } from '@/components/ui/sobreposto';
import {
  ROTULO_DO_ASSUNTO,
  ROTULO_DO_CANAL,
  STATUS_DO_PEDIDO,
  escaladoDe,
  fraseDoRoboNoCaso,
  hora,
  nomeDoCliente,
  nomeDoProblema,
  numeroDoPedidoDoCaso,
  recadoDe,
  responsavelDe,
  telefoneDoCaso,
  type CasoDaFila,
} from '@/lib/atendimento';
import type { TriagemDaLoja } from '@/lib/triagem';
import { HistoricoDoCaso } from './historico-do-caso';
import { Iniciais } from './iniciais';
import { OQueOClientePrecisa } from './o-que-o-cliente-precisa';
import type { RegrasDoCaso } from './regras-do-caso';

/** Em que pé está o caso, com o que a linha da fila não tem espaço para dizer. */
function situacaoDoCaso(c: CasoDaFila): string {
  const recado = recadoDe(c);
  if (c.situacao === 'resolvido') return 'Resolvido';
  if (c.situacao === 'aguardando') return 'Aguardando o cliente';
  if (c.situacao === 'com_alguem') return 'Em atendimento';
  if (c.situacao === 'abertura') return `Recado das ${hora(recado?.em ?? c.criadoEm)}: entra na fila ${recado?.ate ? `às ${hora(recado.ate)}` : 'na abertura'}. O cliente sabe quando a equipe volta.`;
  if (c.situacao === 'responsavel') return `Recado para o responsável, recebido às ${hora(responsavelDe(c)?.em ?? c.criadoEm)}: o robô segue na conversa.`;
  return c.posicao ? `Na fila, em ${c.posicao}º` : 'Na fila';
}

/** Tudo o que se sabe do caso e não precisa estar à vista a cada mensagem. */
export function GavetaDosDetalhes({
  caso: c,
  regras,
  agora,
  eu,
  triagemDaLoja,
  aoMudar,
  aoVerPedido,
  aoFechar,
}: {
  caso: CasoDaFila;
  regras: RegrasDoCaso;
  agora: number | null;
  eu: string | null;
  triagemDaLoja: TriagemDaLoja;
  aoMudar: () => Promise<void>;
  aoVerPedido?: () => void;
  aoFechar: () => void;
}) {
  const nome = nomeDoCliente(c);
  const telefone = telefoneDoCaso(c);
  const numero = numeroDoPedidoDoCaso(c);
  const plataforma = c.canal === 'ifood' || c.canal === '99food';
  const recado = recadoDe(c);
  const assunto = responsavelDe(c)?.assunto;
  const escalado = escaladoDe(c);
  return (
    <Gaveta
      titulo="Detalhes do atendimento"
      aoFechar={aoFechar}
      fecharNoFundo
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          {regras.conversa ? 'Voltar à conversa' : 'Voltar ao caso'}
        </Button>
      }
    >
      <div className="space-y-4">
        <div className="flex min-w-0 items-center gap-3">
          <Iniciais nome={nome} />
          <div className="min-w-0">
            <p className="break-words font-display text-base font-bold leading-tight">{nome}</p>
            <p className="break-words text-sm text-secondary-foreground">{nomeDoProblema(c)}</p>
          </div>
        </div>

        {!regras.naPlataforma && (
          <>
            <OQueOClientePrecisa caso={c} />
            {/* "O que a foto mostra" (mig 442): a foto que a IA leu antes de o robô chamar a equipe. */}
            <FotoDoCaso foto={c.detalhe?.foto} />
          </>
        )}

        {aoVerPedido && (
          <Button type="button" variant="outline" className="h-auto min-h-11 w-full whitespace-normal" onClick={aoVerPedido}>
            <ReceiptText aria-hidden="true" className="h-4 w-4 flex-none" />
            <span className="min-w-0 break-words">
              Pedido {numero ?? ''}
              {c.pedidoStatus ? ` · ${STATUS_DO_PEDIDO[c.pedidoStatus] ?? c.pedidoStatus}` : ''}
            </span>
          </Button>
        )}

        {/* A TRIAGEM: por que este nível — a IA, os sinais, a espera, a mudança à mão — com "Mudar o nível". */}
        {c.triagem && <PorQueDoNivel key={`por-que-${c.id}`} caso={c} agora={agora} triagemDaLoja={triagemDaLoja} aoMudar={aoMudar} />}

        {!regras.naPlataforma && (
          <>
            {/* O cartão do cliente: só com o módulo "Perfil do cliente" ligado. */}
            <CartaoDoCliente casoId={c.id} />
            {/* O prêmio de desculpas do Clube. No "passei mal", com o painel na tela, não: parece admitir, e quem decide isso é o dono. */}
            {!regras.passouMal && <PremioDeDesculpas casoId={c.id} />}
          </>
        )}

        <dl className="text-sm">
          <Linha rotulo="Situação">{situacaoDoCaso(c)}</Linha>
          <Linha rotulo="Responsável">{c.responsavelId ? (c.responsavelId === eu ? 'Você' : c.responsavelNome ?? 'Alguém da equipe') : 'Ninguém ainda'}</Linha>
          <Linha rotulo="Canal">{ROTULO_DO_CANAL[c.canal ?? ''] ?? 'Atendimento'}</Linha>
          {telefone && (
            <Linha rotulo={plataforma ? 'Telefone da central' : 'Telefone'}>
              <span className="font-mono">{telefone}</span>
            </Linha>
          )}
          {plataforma && c.pedidoNaPlataforma && c.pedidoNumero && (
            <Linha rotulo="Número na loja">
              <span className="font-mono">#{c.pedidoNumero.replace(/^#/, '')}</span>
            </Linha>
          )}
          {assunto && (
            <Linha rotulo="Assunto">
              <span data-responsavel>{ROTULO_DO_ASSUNTO[assunto] ?? 'Recado'}</span>
            </Linha>
          )}
          {/* O recado da noite que já entrou na fila: a hora em que o cliente escreveu, não a da abertura. */}
          {recado && c.situacao !== 'abertura' && (
            <Linha rotulo="Recado da noite">
              <span data-recado>deixado às {hora(recado.em)}</span>
            </Linha>
          )}
          {escalado && <Linha rotulo="Gerente avisado">às {hora(escalado.em)}, porque ninguém pegou</Linha>}
        </dl>
        {regras.noWhatsapp && regras.aberto && <p className="break-words text-xs text-secondary-foreground">{fraseDoRoboNoCaso(c)}</p>}

        {/* O histórico da cor (TR-11): a chegada, a mudança de nível, a subida pela espera, o aviso ao gerente. */}
        {c.triagem?.historico?.length ? <HistoricoDaCor key={`cor-${c.id}`} historico={c.triagem.historico} /> : null}
        <HistoricoDoCaso caso={c} eu={eu} />
      </div>
    </Gaveta>
  );
}

function Linha({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-4 py-1.5">
      <dt className="flex-none text-secondary-foreground">{rotulo}</dt>
      <dd className="min-w-0 break-words text-right font-semibold">{children}</dd>
    </div>
  );
}
