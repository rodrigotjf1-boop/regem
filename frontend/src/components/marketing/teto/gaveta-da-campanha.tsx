'use client';

import { useState } from 'react';
import { apiCampanhasComTeto } from '@/lib/api-campanhas-com-teto';
import {
  PRECO_DA_MENSAGEM, comQuantosSePaga, deTantos, linhasDeQuemRecebe, lojaDaCampanha, noDia, oQueFaltaParaSair, pessoas, porQueAgora, quandoEscrito, quemEscreveu,
  type CampanhaAberta, type CampanhaAvulsa, type ContaDaCampanha, type Medida, type PropostaAberta, type TelaDasPropostas,
} from '@/lib/campanhas-com-teto';
import { diaBr, emReais, nomeDoMes, quantos } from '@/lib/conciliacao';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE, Faixa, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { Valor } from '@/components/lucro/pecas';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { AgoraNao, MudarOTexto, PedirAoPresidente, UsarEsteTexto } from './decidir';
import { ID_DA_LISTA, SeloDaSituacao } from './lista-das-campanhas';
import { DesistirDaCampanha, MandarACampanha } from './mandar';
import { ANorma, Balao, Dica } from './pecas';
import { OPrecoDaMensagem, QuandoIaSair } from './preco-da-mensagem';
import { OQueFaltaParaSair } from './quadros';

// A GAVETA DE UMA CAMPANHA: a proposta que espera, a que a lei segurou, a marcada, a mandada e a que não saiu. Cada uma lê o detalhe de agora: a conta de quem
// recebe muda quando alguém pede para sair. Os diálogos abrem por cima, e a gaveta fica embaixo.

export const ID_DA_GAVETA = 'campanha-teto-gaveta';
type Dialogo = 'mandar' | 'desistir' | 'texto' | 'usar' | 'nao' | 'pedir';

export function GavetaDaCampanha({ id, nome, t, aoFechar, aoMudou, pedindoModelo, aoPedirModelo, aoVerCampanhas, aoVerResultados }: {
  id: string;
  /** O nome na lista: a gaveta abre com ele, antes de ler o resto. */
  nome: string;
  t: TelaDasPropostas;
  aoFechar: () => void;
  /** Alguma coisa foi decidida: a aba lê de novo. */
  aoMudou: () => void;
  pedindoModelo: boolean;
  aoPedirModelo: () => Promise<void>;
  aoVerCampanhas: () => void;
  aoVerResultados: () => void;
}) {
  const { l, carregar } = useLeitura(() => apiCampanhasComTeto.uma(id), 0, 'Não consegui abrir esta campanha agora.');
  const [dialogo, setDialogo] = useState<Dialogo | null>(null);
  const c = l.tipo === 'ok' ? l.v : null;
  const presidente = t.mudaOTeto;
  const reler = () => {
    setDialogo(null);
    carregar();
    aoMudou();
  };
  const saiu = () => {
    setDialogo(null);
    aoMudou();
    aoFechar();
  };
  const pe = c && <OPe c={c} presidente={presidente} aoAbrir={setDialogo} aoVerCampanhas={aoVerCampanhas} aoVerResultados={aoVerResultados} />;
  // O botão do preço some quando ele resolve: o foco volta para a gaveta.
  const doPreco = {
    presidente,
    aoReler: reler,
    aoFeito: () => {
      reler();
      document.getElementById(ID_DA_GAVETA)?.focus();
    },
  };
  const comum = { hoje: t.hoje, aoFechar: () => setDialogo(null), aoReler: reler, voltarPara: ID_DA_GAVETA };
  return (
    <>
      <Gaveta titulo={c?.nome ?? nome} aoFechar={aoFechar} voltarPara={ID_DA_LISTA} rodape={pe}>
        <div id={ID_DA_GAVETA} tabIndex={-1} className="space-y-4 text-sm outline-none">
          {l.tipo === 'lendo' && (
            <div aria-busy="true">
              <p className="sr-only" role="status">
                Carregando a campanha
              </p>
              <SkeletonList rows={4} />
            </div>
          )}
          {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
          {l.tipo === 'ok' && l.velha && <Falhou msg={`${l.velha} O que está aqui é da leitura de antes.`} tentar={carregar} />}
          {c && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className={`min-w-0 break-words ${texto2}`}>
                  {lojaDaCampanha(c, t.lojas, presidente)}
                  {c.de === 'proposta' && c.conta?.outroMes && `, no teto de ${nomeDoMes(c.conta.mes, t.hoje)}`}
                </p>
                <SeloDaSituacao sit={c.sit} presidente={presidente} />
              </div>
              {c.de === 'proposta' && <OPrecoDaMensagem key={`${c.versao}-${c.sit}`} c={c} {...doPreco} />}
              {c.de === 'campanha' ? (
                <DaAbaCampanhas c={c} hoje={t.hoje} />
              ) : c.sit === 'segurada' ? (
                <Segurada c={c} presidente={presidente} />
              ) : c.sit === 'pedir' ? (
                <Esperando c={c} hoje={t.hoje} presidente={presidente} pedindoModelo={pedindoModelo} aoPedirModelo={presidente ? () => void aoPedirModelo().then(carregar) : null} />
              ) : (
                <JaDecidida c={c} hoje={t.hoje} />
              )}
            </>
          )}
        </div>
      </Gaveta>
      {c?.de === 'proposta' && dialogo === 'mandar' && <MandarACampanha c={c} {...comum} aoFeito={reler} />}
      {c?.de === 'proposta' && dialogo === 'desistir' && <DesistirDaCampanha c={c} {...comum} aoFeito={saiu} />}
      {c?.de === 'proposta' && dialogo === 'texto' && <MudarOTexto c={c} {...comum} aoFeito={reler} />}
      {c?.de === 'proposta' && dialogo === 'usar' && <UsarEsteTexto c={c} {...comum} aoFeito={reler} />}
      {c?.de === 'proposta' && dialogo === 'nao' && <AgoraNao c={c} {...comum} aoFeito={saiu} />}
      {c?.de === 'proposta' && dialogo === 'pedir' && <PedirAoPresidente c={c} {...comum} aoFeito={reler} />}
    </>
  );
}

/** O que dá para fazer com ela agora, no pé da gaveta. */
function OPe({ c, presidente, aoAbrir, aoVerCampanhas, aoVerResultados }: {
  c: CampanhaAberta;
  presidente: boolean;
  aoAbrir: (d: Dialogo) => void;
  aoVerCampanhas: () => void;
  aoVerResultados: () => void;
}) {
  const botao = (rotulo: string, aoClicar: () => void, principal = false) => (
    <Button type="button" variant={principal ? 'default' : 'outline'} className={BOTAO_DO_PE} onClick={aoClicar}>
      {rotulo}
    </Button>
  );
  const resultado = c.sit === 'mandada' && botao('Ver se valeu', aoVerResultados, true);
  if (c.de === 'campanha')
    return (
      <>
        {botao('Ver em Campanhas', aoVerCampanhas)}
        {resultado}
      </>
    );
  if (c.sit === 'mandada') return resultado;
  if (!presidente) return c.sit === 'pedir' && !c.pedidaPor && !c.passou ? botao('Pedir ao presidente', () => aoAbrir('pedir'), true) : null;
  if (c.sit === 'marcada') return c.podeDesistir ? botao('Desistir', () => aoAbrir('desistir')) : null;
  if (c.sit === 'segurada')
    return (
      <>
        {botao('Escrever outra', () => aoAbrir('texto'))}
        {botao('Usar esta', () => aoAbrir('usar'), true)}
      </>
    );
  const podeMandar = c.sit === 'pedir' && !c.passou && !c.mudou && !!c.quem?.recebem && !oQueFaltaParaSair(c.whatsapp);
  return (
    <>
      {botao('Agora não', () => aoAbrir('nao'))}
      {botao('Mudar o texto', () => aoAbrir('texto'))}
      {podeMandar && botao('Mandar', () => aoAbrir('mandar'), true)}
    </>
  );
}

const QuemNaoQuer = () => <p>Para não receber mais, responda SAIR.</p>;

/** A proposta que espera: por que agora, a mensagem, quem recebe, quando e quanto custa. */
function Esperando({ c, hoje, presidente, pedindoModelo, aoPedirModelo }: { c: PropostaAberta; hoje: string; presidente: boolean; pedindoModelo: boolean; aoPedirModelo: (() => void) | null }) {
  const ninguem = c.quem?.recebem === 0;
  return (
    <>
      {c.passou && (
        <Faixa tom="aviso" titulo="A hora desta campanha já passou">
          Mude o texto para eu marcar outro dia, ou toque em &quot;Agora não&quot;.
        </Faixa>
      )}
      {ninguem && (
        <Faixa tom="aviso" titulo="Ninguém pode receber agora">
          Quem combina com ela pediu para sair, já recebeu oferta há pouco tempo, ou não cabe no teto.
        </Faixa>
      )}
      <OQueFaltaParaSair w={c.whatsapp} pedindo={pedindoModelo} aoPedir={aoPedirModelo} />
      <Faixa tom="info" titulo="Por que agora">
        {porQueAgora(c, hoje)}
      </Faixa>
      {c.pedidaPor && c.motivo !== 'pedida' && <p className="break-words">{presidente ? `${c.pedidaPor} pediu que você mande esta.` : `Já pedida ao presidente por ${c.pedidaPor}.`}</p>}
      <Secao titulo="A mensagem">
        <Balao texto={c.mensagem}>
          <QuemNaoQuer />
        </Balao>
      </Secao>
      {c.quem && (
        <Secao titulo="Quem recebe">
          <Pares>
            {linhasDeQuemRecebe(c).map((x) => (
              <Par key={x.rotulo} rotulo={x.rotulo}>
                {x.total ? <b>{x.valor}</b> : x.valor}
              </Par>
            ))}
          </Pares>
          {c.quem.controle > 0 && <Dica>Quem fica sem receber é sorteado. É a comparação que mostra se a campanha vendeu.</Dica>}
          {c.soMaiores && <Dica>Fala de bebida: só vai para quem disse ter 18 anos ou mais.</Dica>}
        </Secao>
      )}
      <Secao titulo="Quando">
        <p className="break-words">
          {quandoEscrito(c.quando.dia, hoje)}, às {c.quando.hora}.
        </p>
        {c.porque.horaDeCostume && <Dica>É perto da hora em que essas pessoas costumam pedir.</Dica>}
      </Secao>
      {c.conta && <QuantoCusta conta={c.conta} oficial={c.whatsapp.caminho === 'oficial'} />}
    </>
  );
}

/** Só o presidente recebe a conta. */
function QuantoCusta({ conta, oficial }: { conta: ContaDaCampanha; oficial: boolean }) {
  return (
    <Secao titulo="Quanto custa e quanto precisa vender">
      <Pares>
        <Par rotulo="As mensagens">{conta.mensagens ? <Valor>{emReais(conta.mensagens)}</Valor> : 'Nada: pelo QR Code, a Meta não cobra'}</Par>
        {conta.desconto !== null && conta.desconto > 0 && (
          <Par rotulo="O desconto">
            <Valor>{emReais(conta.desconto)}</Valor> por pedido
          </Par>
        )}
        <Par rotulo="O que sobra de cada pedido">
          {conta.pedido?.sobra == null ? (
            'Ainda não sei: falta a ficha técnica do produto'
          ) : (
            <>
              <Valor>{emReais(conta.pedido.sobra)}</Valor>
              <span className="block">Já sem ingredientes, embalagem, imposto e taxa</span>
            </>
          )}
        </Par>
        <Par rotulo="Para se pagar">
          <b>{comQuantosSePaga(conta)}</b>
        </Par>
      </Pares>
      {oficial && <Dica>A Meta cobra R$ {PRECO_DA_MENSAGEM} por mensagem entregue. A quem costuma não ler, ela pode não entregar.</Dica>}
    </Secao>
  );
}

/** A que a lei não deixa: o que estava escrito, por quê e o que dá para mandar no lugar. */
function Segurada({ c, presidente }: { c: PropostaAberta; presidente: boolean }) {
  const lei = c.lei;
  return (
    <>
      <Faixa tom="critico" titulo="Segurei esta mensagem">
        {lei?.motivo}
        {lei && <ANorma lei={lei.lei} />}
      </Faixa>
      <p className="break-words">{quemEscreveu(c)}.</p>
      <Secao titulo="O que estava escrito">
        <Balao texto={c.mensagem} trecho={lei?.trecho} />
      </Secao>
      {lei && (
        <Secao titulo="O que dá para mandar">
          <Balao texto={lei.troca}>
            <QuemNaoQuer />
          </Balao>
          <Dica>{lei.como}</Dica>
          {!presidente && <Dica>Quem escolhe o texto e manda é o presidente.</Dica>}
        </Secao>
      )}
      {c.idade && (
        <Secao titulo="Quem pode receber">
          <Pares>
            <Par rotulo="Combinam com a oferta">{pessoas(c.idade.combinam)}</Par>
            <Par rotulo="Informaram a idade e têm 18 anos ou mais">{pessoas(c.idade.disseram)}</Par>
          </Pares>
        </Secao>
      )}
    </>
  );
}

/** Quem pediu em até 7 dias, com e sem a mensagem. */
function QuemPediu({ m, hoje }: { m: Medida; hoje: string }) {
  return (
    <Secao titulo="Quem pediu em até 7 dias">
      <Pares>
        <Par rotulo="Com a mensagem">{deTantos({ pessoas: m.r, pediram: m.p })}</Par>
        <Par rotulo="Sem a mensagem">{deTantos(m.c ? { pessoas: m.c, pediram: m.q } : null)}</Par>
      </Pares>
      {m.contaAte && <Dica>A conta fecha em {diaBr(m.contaAte, hoje)}. Até lá, o número ainda muda.</Dica>}
    </Secao>
  );
}

function QuandoSai({ c, hoje }: { c: PropostaAberta | CampanhaAvulsa; hoje: string }) {
  const quantas = c.medida?.r ?? c.quantos;
  if (c.sit === 'mandada')
    return (
      <Faixa tom="ok">
        {quantas === null ? 'Mandada' : quantos(quantas, 'pessoa recebeu', 'pessoas receberam')}
        {`, ${noDia(c.quando.dia, hoje)}, às ${c.quando.hora}.`}
      </Faixa>
    );
  return (
    <Faixa tom="info">
      Sai {noDia(c.quando.dia, hoje)}, às {c.quando.hora}
      {c.quantos !== null && `, para ${pessoas(c.quantos)}`}.
    </Faixa>
  );
}

/** A marcada, a mandada e a que não saiu. */
function JaDecidida({ c, hoje }: { c: PropostaAberta; hoje: string }) {
  return (
    <>
      {c.sit === 'nao_saiu' ? <QuandoIaSair c={c} hoje={hoje} /> : <QuandoSai c={c} hoje={hoje} />}
      {c.decididaPor && <p className="break-words">Quem mandou: {c.decididaPor}.</p>}
      {c.sit === 'marcada' && <Dica>Quem pedir para sair até lá não recebe.</Dica>}
      <Secao titulo="A mensagem">
        <Balao texto={c.mensagem}>
          <QuemNaoQuer />
        </Balao>
      </Secao>
      {c.sit === 'mandada' && c.medida && <QuemPediu m={c.medida} hoje={hoje} />}
    </>
  );
}

/** A da aba Campanhas gasta do mesmo teto, e é lá que se pausa ou se apaga. */
function DaAbaCampanhas({ c, hoje }: { c: CampanhaAvulsa; hoje: string }) {
  return (
    <>
      <QuandoSai c={c} hoje={hoje} />
      <Dica>Criada na aba Campanhas: é lá que se pausa ou se apaga. Ela gasta do mesmo teto.</Dica>
      <Secao titulo="A mensagem">
        <Balao texto={c.mensagem} />
      </Secao>
      {c.sit === 'mandada' && c.medida && <QuemPediu m={c.medida} hoje={hoje} />}
    </>
  );
}
