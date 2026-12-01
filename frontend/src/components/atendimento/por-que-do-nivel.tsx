'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Gaveta } from '@/components/ui/sobreposto';
import { hora, type CasoDaFila } from '@/lib/atendimento';
import {
  CORES_DO_NIVEL,
  NIVEIS,
  NOME_DO_NIVEL,
  alvoTexto,
  minimoDosSinais,
  nivelDoCaso,
  tempoDoAlvo,
  type TriagemDaLoja,
} from '@/lib/triagem';
import { SeloDoNivel } from './selo-do-nivel';
import { MudarONivel } from './mudar-o-nivel';

const TOM: Record<string, string> = { passou: 'text-destructive', perto: 'text-warn', '': 'text-foreground' };

/**
 * "POR QUE <nível>" (o bloco do caso no protótipo da triagem): o alvo e quanto falta, o que a IA propôs, os sinais que o Regem
 * conferiu (cada um com o nível mínimo que pede), a subida pela espera, a mudança à mão e "vale o maior"; "Mudar o nível" e
 * "Como a cor é decidida". Tudo vem decidido do servidor (`caso.triagem`).
 */
export function PorQueDoNivel({
  caso: c,
  agora,
  triagemDaLoja,
  aoMudar,
}: {
  caso: CasoDaFila;
  agora: number | null;
  triagemDaLoja: TriagemDaLoja;
  aoMudar: () => Promise<void>;
}) {
  const [mudando, setMudando] = useState(false);
  const [explicando, setExplicando] = useState(false);
  const t = c.triagem;
  if (!t) return null;
  const nivel = nivelDoCaso(c);
  const minimo = minimoDosSinais(t);
  const tempo = agora ? tempoDoAlvo(c, agora) : null;
  const aberto = c.situacao !== 'resolvido';
  const partes = [
    t.ia ? `IA: ${NOME_DO_NIVEL[t.ia.nivel]}` : 'a IA não propôs',
    minimo ? `sinais: ${NOME_DO_NIVEL[minimo]}` : null,
    t.subiuPelaEspera ? `espera: subiu ${t.subiuPelaEspera === 1 ? 'um nível' : `${t.subiuPelaEspera} níveis`}` : null,
    t.manual?.porNome ? `à mão: ${t.manual.porNome}` : null,
  ].filter(Boolean);
  return (
    <section
      aria-labelledby={`por-que-${c.id}`}
      className={`space-y-2 rounded-lg border border-l-4 border-border bg-card p-3 ${CORES_DO_NIVEL[nivel].faixa}`}
      data-por-que
    >
      <h4 id={`por-que-${c.id}`} className="flex flex-wrap items-center gap-2 font-display text-sm font-bold">
        Por que <SeloDoNivel nivel={nivel} tamanho="grande" />
      </h4>
      <p className="text-sm">
        <b>Alvo:</b>{' '}
        {c.situacao === 'fila' ? (
          <>
            alguém pegar {t.alvoEm ? `até ${hora(t.alvoEm)}` : nivel === 5 ? 'no dia' : 'já'}
            {tempo && (
              <>
                {' · '}
                <span className={`font-semibold ${TOM[tempo.tom]}`}>{tempo.texto}</span>
              </>
            )}
          </>
        ) : c.situacao === 'resolvido' ? (
          'resolvido'
        ) : (
          <>com alguém — o relógio parou{c.pegoEm ? ` (pegou às ${hora(c.pegoEm)})` : ''}</>
        )}
      </p>
      <dl className="grid grid-cols-1 gap-x-3 gap-y-1.5 text-sm sm:grid-cols-[minmax(0,9rem)_minmax(0,1fr)]">
        <dt className="font-semibold text-secondary-foreground">A IA propôs</dt>
        <dd className="min-w-0 break-words">
          {t.ia ? (
            <>
              <SeloDoNivel nivel={t.ia.nivel} tamanho="mini" />
              {t.ia.motivo ? <q className="ml-1">{t.ia.motivo}</q> : null}
            </>
          ) : (
            <span className="text-secondary-foreground">a IA não propôs — vale o padrão do tipo do caso e os sinais</span>
          )}
        </dd>
        <dt className="font-semibold text-secondary-foreground">O Regem conferiu</dt>
        <dd className="min-w-0">
          {t.sinais.length || t.subiuPelaEspera ? (
            <ul className="space-y-1">
              {t.sinais.map((s) => (
                <li key={`sinal-${s.codigo}`} className="flex min-w-0 flex-wrap items-center gap-x-1.5">
                  <span aria-hidden="true">✓</span>
                  <span className="min-w-0 break-words">{s.texto}</span>
                  <span className="text-xs text-secondary-foreground">
                    pede <SeloDoNivel nivel={s.nivel} tamanho="mini" /> no mínimo
                  </span>
                </li>
              ))}
              {t.subiuPelaEspera > 0 && (
                <li className="flex min-w-0 flex-wrap items-center gap-x-1.5">
                  <span aria-hidden="true">⏱</span>
                  <span className="min-w-0 break-words">A espera: passou do tempo-alvo sem ninguém pegar</span>
                  <span className="text-xs text-secondary-foreground">
                    subiu {t.subiuPelaEspera === 1 ? 'um nível' : `${t.subiuPelaEspera} níveis`}
                    {triagemDaLoja.subir ? (
                      <>
                        {' '}
                        · sobe sozinho até <SeloDoNivel nivel={triagemDaLoja.teto} tamanho="mini" />
                      </>
                    ) : null}
                  </span>
                </li>
              )}
            </ul>
          ) : (
            <span className="text-secondary-foreground">nenhum sinal pesa agora</span>
          )}
        </dd>
        {t.manual?.para && (
          <>
            <dt className="font-semibold text-secondary-foreground">Mudado à mão</dt>
            <dd className="min-w-0 break-words">
              {t.manual.porNome ?? 'Alguém da equipe'}
              {t.manual.em ? `, às ${hora(t.manual.em)}` : ''}: <q>{t.manual.motivo}</q>
            </dd>
          </>
        )}
        <dt className="font-semibold text-secondary-foreground">Vale o maior</dt>
        <dd className="min-w-0 break-words">
          <SeloDoNivel nivel={nivel} /> <span className="text-xs text-secondary-foreground">({partes.join(' · ')})</span>
        </dd>
      </dl>
      <div className="flex flex-wrap gap-2 pt-1">
        {aberto && (
          <Button type="button" variant="outline" aria-haspopup="dialog" onClick={() => setMudando(true)}>
            Mudar o nível
          </Button>
        )}
        <Button type="button" variant="ghost" aria-haspopup="dialog" onClick={() => setExplicando(true)}>
          Como a cor é decidida
        </Button>
      </div>
      {mudando && <MudarONivel caso={c} triagemDaLoja={triagemDaLoja} aoFechar={() => setMudando(false)} aoMudar={aoMudar} />}
      {explicando && <ComoACorEDecidida triagemDaLoja={triagemDaLoja} aoFechar={() => setExplicando(false)} />}
    </section>
  );
}

/** A gaveta "Como a cor é decidida" — a regra do protótipo, com os tempos da loja em uso. */
export function ComoACorEDecidida({ triagemDaLoja, aoFechar }: { triagemDaLoja: TriagemDaLoja; aoFechar: () => void }) {
  return (
    <Gaveta titulo="Como a cor é decidida" aoFechar={aoFechar}>
      <div className="space-y-4 text-sm">
        <p>
          Como na classificação de risco de um pronto-socorro: quem está mais grave passa na frente, e cada cor tem um tempo-alvo
          para alguém da equipe pegar o caso. O que o atendente virtual resolve sozinho não vira caso e não ganha cor.
        </p>
        <section aria-labelledby="regra-niveis" className="space-y-1.5">
          <h4 id="regra-niveis" className="font-display font-bold">
            Os 5 níveis
          </h4>
          <ul className="space-y-1">
            {NIVEIS.map((n) => (
              <li key={`regra-${n}`} className="flex flex-wrap items-center gap-2">
                <SeloDoNivel nivel={n} />
                <span className="text-secondary-foreground">alvo: {alvoTexto(n, triagemDaLoja)}</span>
              </li>
            ))}
          </ul>
        </section>
        <section aria-labelledby="regra-quem" className="space-y-1.5">
          <h4 id="regra-quem" className="font-display font-bold">
            Quem decide: a IA propõe, o Regem confere, vale o maior
          </h4>
          <p>
            <b>A IA propõe.</b> Ao chamar a equipe, o atendente virtual lê a conversa e diz o nível e o motivo: o tom, o que o
            cliente quer, se fala de saúde ou de dinheiro.
          </p>
          <p>
            <b>O Regem confere</b> os sinais que não dependem da IA acertar: o pedido e a previsão, o endereço com o pedido na rua,
            a alergia citada com o pedido na cozinha, as mensagens seguidas sem resposta, o prazo da plataforma.
          </p>
          <p>
            <b>Vale o maior.</b> A IA nunca baixa o que os sinais pedem, e o sinal nunca baixa o que a IA viu. Sem a IA, valem os
            sinais e o tipo do caso.
          </p>
        </section>
        <section aria-labelledby="regra-espera" className="space-y-1.5">
          <h4 id="regra-espera" className="font-display font-bold">
            A espera sobe o nível
          </h4>
          <p>
            {triagemDaLoja.subir ? (
              <>
                Passou do tempo-alvo e ninguém pegou: sobe um nível de cada vez, até <SeloDoNivel nivel={triagemDaLoja.teto} />. O
                alvo do nível novo conta de quando subiu.
              </>
            ) : (
              'A subida pela espera está desligada nesta loja: a cor só muda pelos sinais ou à mão.'
            )}
          </p>
          <p>O alvo é até alguém pegar o caso: pegou, o relógio para; em &quot;Aguardando o cliente&quot;, também.</p>
          <p>Fora do horário da equipe nada toca: vira recado e entra na fila na abertura, com o alvo contando da abertura.</p>
          <p>
            Quem muda o nível à mão escreve o motivo; descer abaixo do que os sinais pedem é só para gerente e presidente. Depois
            disso, o Regem só sobe de novo por um sinal novo ou pela espera.
          </p>
        </section>
        <section aria-labelledby="regra-nao-muda" className="space-y-1.5">
          <h4 id="regra-nao-muda" className="font-display font-bold">
            O que não muda o nível
          </h4>
          <p>
            Cliente da casa e valor do pedido aparecem no caso como informação, mas a triagem é pela gravidade. O canal (WhatsApp,
            iFood, 99, cardápio, Instagram, Messenger) entra na mesma fila, pela mesma régua.
          </p>
        </section>
      </div>
    </Gaveta>
  );
}
