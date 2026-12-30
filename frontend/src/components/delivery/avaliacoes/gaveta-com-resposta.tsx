'use client';

import { useState } from 'react';
import Link from 'next/link';
import { BOTAO_DO_PE, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { Faixa } from '@/components/prazos-pessoas/pecas';
import { CorpoDaGaveta, useGaveta } from '@/components/seguranca-alimentos/pecas';
import { Button, buttonVariants } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { apiAvaliacoes } from '@/lib/api-avaliacoes';
import { NA_CENTRAL, nomeDaAvaliacao, NOME_DO_LUGAR, quandoFoi, type AvaliacaoAberta } from '@/lib/avaliacoes';
import { diaCurto } from '@/lib/prazos-pessoas';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { CampoDaResposta, useResposta } from './a-resposta';
import { NaoResponder, PedirParaTirar, Publicar } from './dialogos-da-resposta';
import { NotaDaAvaliacao } from './quadros';

// UMA AVALIAÇÃO ABERTA (protótipo `mockups/regem-avaliacoes-e-clientes.html`): o que o cliente escreveu, o que se conferiu no pedido e a resposta. O que
// ele escreveu aparece sempre como citação, e nada dali vira link nem ação.

const CORPO = 'avaliacao-aberta';
const LIGACAO = cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'h-auto min-h-10 whitespace-normal');

export function GavetaComResposta({ id, nome, voltarPara, aoFechar, aoMudar }: { id: string; nome: string; voltarPara: string; aoFechar: () => void; aoMudar: () => void }) {
  const { estado, g, carregar, trocar } = useGaveta<AvaliacaoAberta>(() => apiAvaliacoes.uma(id), 'Não consegui abrir esta avaliação agora.');
  // Pronta, quem monta a gaveta é a própria avaliação: os botões do pé dependem do texto que a pessoa está escrevendo.
  if (g)
    return (
      <Aberta
        a={g}
        voltarPara={voltarPara}
        aoFechar={aoFechar}
        aoTrocar={(a) => {
          if (a) trocar(a);
          else carregar();
          aoMudar();
        }}
      />
    );
  return (
    <Gaveta titulo={nome} aoFechar={aoFechar} voltarPara={voltarPara} rodape={<Fechar aoFechar={aoFechar} />}>
      <CorpoDaGaveta estado={estado} lendo="Lendo a avaliação" tentar={carregar}>
        {() => null}
      </CorpoDaGaveta>
    </Gaveta>
  );
}

const Fechar = ({ aoFechar }: { aoFechar: () => void }) => (
  <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoFechar}>
    Fechar
  </Button>
);
const Fala = ({ texto }: { texto: string }) => <blockquote className="whitespace-pre-line break-words border-l-4 border-primary pl-3">“{texto}”</blockquote>;

type Aberto = 'publicar' | 'nao_responder' | 'tirar' | null;

function Aberta({ a, voltarPara, aoFechar, aoTrocar }: { a: AvaliacaoAberta; voltarPara: string; aoFechar: () => void; aoTrocar: (a: AvaliacaoAberta | null) => void }) {
  const [dialogo, setDialogo] = useState<Aberto>(null);
  const e = useResposta(a);
  const lugar = NOME_DO_LUGAR[a.lugar];
  const responde = a.sit === 'responder' && a.podePublicar;
  const doDialogo = {
    a,
    voltarPara: CORPO,
    aoFechar: () => setDialogo(null),
    aoMudar: (nova: AvaliacaoAberta | null, recado: string) => {
      setDialogo(null);
      toast.error(recado, 9000);
      aoTrocar(nova);
    },
  };

  return (
    <Gaveta
      titulo={nomeDaAvaliacao(a)}
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <>
          <Fechar aoFechar={aoFechar} />
          {responde && a.lugar === 'google' && (
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setDialogo('tirar')}>
              Pedir para tirar
            </Button>
          )}
          {responde && (
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setDialogo('nao_responder')}>
              Não responder
            </Button>
          )}
          {responde && (
            <Button type="button" className={BOTAO_DO_PE} disabled={!e.pode} onClick={() => setDialogo('publicar')}>
              Publicar
            </Button>
          )}
        </>
      }
    >
      <div id={CORPO} className="space-y-4 text-sm focus:outline-none" tabIndex={-1} data-foco-inicial data-avaliacao={a.sit}>
        <p className={`break-words ${texto2}`}>{[a.loja, a.motivoNome].filter(Boolean).join(' · ')}</p>
        <Faixa tom={a.topo.tom} titulo={a.topo.titulo}>
          {a.topo.texto}
        </Faixa>
        {a.envio?.diz && (
          <Faixa tom={a.envio.situacao === 'recusada' ? 'crit' : 'info'} titulo={a.envio.situacao === 'recusada' ? 'A resposta não saiu' : undefined} aoVivo>
            {a.envio.diz}
          </Faixa>
        )}

        <Secao titulo="O que o cliente escreveu">
          {a.texto ? <Fala texto={a.texto} /> : <p>Só a nota, sem texto.</p>}
          <Pares>
            <Par rotulo="Nota">
              <NotaDaAvaliacao nota={a.nota} />
            </Par>
            <Par rotulo="Quando">{quandoFoi(a)}</Par>
            {a.pedido && <Par rotulo="Pedido">{a.pedido}</Par>}
            {a.pesou.length > 0 && <Par rotulo="O que pesou">{a.pesou.join(', ')}</Par>}
          </Pares>
        </Secao>

        {(a.fatos.length > 0 || a.porQue) && (
          <Secao titulo="O que eu conferi">
            <Pares>
              {a.fatos.map(([quando, oque], i) => (
                <Par key={i} rotulo={quando}>
                  {oque}
                </Par>
              ))}
            </Pares>
            {a.porQue && <p className="break-words font-semibold">{a.porQue}.</p>}
          </Secao>
        )}

        {a.delicada && (
          <Faixa tom="warn" titulo={a.delicada.titulo}>
            <span className="block">{a.delicada.texto}</span>
            <Link href={a.delicada.leva === 'dados' ? '/dados-da-loja' : NA_CENTRAL(a.casoId)} className={cn(LIGACAO, 'mt-2')}>
              {a.delicada.leva === 'dados' ? 'Abrir Dados e câmeras' : 'Abrir em Atendimento'}
            </Link>
          </Faixa>
        )}

        {responde && <CampoDaResposta a={a} e={e} aoEscrever={aoTrocar} />}
        {a.sit === 'responder' && !a.podePublicar && (
          <Secao titulo="A resposta">
            {a.proposta?.texto && <Fala texto={a.proposta.texto} />}
            <p>O seu perfil só lê. Quem publica é o gerente da loja ou o presidente.</p>
          </Secao>
        )}
        {a.sit === 'conferindo' && a.envio?.texto && (
          <Secao titulo="O que foi mandado">
            <Fala texto={a.envio.texto} />
          </Secao>
        )}
        {a.sit === 'equipe' && (
          <Secao titulo="Por que não se responde aqui">
            <p>Esta nota veio do cardápio, em particular. Quem cuida dela é a equipe, em Atendimento.</p>
            <Link href={NA_CENTRAL(a.casoId)} className={LIGACAO}>
              Abrir em Atendimento
            </Link>
          </Secao>
        )}
        {a.sit === 'respondida' && (
          <Secao titulo="A resposta">
            {a.resposta?.texto ? <Fala texto={a.resposta.texto} /> : <p>{a.lugar === 'regem' ? 'O obrigado de sempre, na hora.' : `O ${lugar} mostra que ela foi respondida.`}</p>}
            {(a.resposta?.dia || a.resposta?.por || a.lugar === 'regem') && (
              <Pares>
                {a.resposta?.dia && <Par rotulo="Mandada em">{diaCurto(a.resposta.dia)}</Par>}
                <Par rotulo="Por">{a.lugar === 'regem' ? 'O Regem, sozinho' : (a.resposta?.por ?? `Alguém da loja, direto no ${lugar}`)}</Par>
              </Pares>
            )}
          </Secao>
        )}
        {a.sit === 'nao' && a.por && (
          <Secao titulo="Por que não dá">
            <p className="break-words">{a.por}</p>
          </Secao>
        )}
      </div>

      {dialogo === 'publicar' && (
        <Publicar
          {...doDialogo}
          texto={e.vai}
          aoRecusar={(diz) => {
            setDialogo(null);
            e.recusar(diz);
          }}
          aoGravar={(nova) => {
            setDialogo(null);
            if (nova.sit === 'respondida') toast.success(`Publicada no ${lugar}.`);
            aoTrocar(nova);
          }}
        />
      )}
      {dialogo === 'nao_responder' && (
        <NaoResponder
          {...doDialogo}
          aoGravar={(nova) => {
            setDialogo(null);
            toast.success('Guardado. A nota continua na lista.');
            aoTrocar(nova);
          }}
        />
      )}
      {dialogo === 'tirar' && <PedirParaTirar voltarPara={CORPO} aoFechar={() => setDialogo(null)} />}
    </Gaveta>
  );
}
