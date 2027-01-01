'use client';

import { apiAutorizacoes } from '@/lib/api-autorizacoes';
import { TOM, escolhaDaOferta, limiteEscrito, limiteNaFrase, tituloDeAssinar, type AutorizacaoAberta, type Escolha, type OpcaoDeAutorizar, type QuePede, type TelaDasAutorizacoes, type UsoNaTela } from '@/lib/autorizacoes';
import { emReais } from '@/lib/conciliacao';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE, Faixa, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { useFrase } from './assinar';
import type { Decidir } from './dialogos';
import { AFrase, Barra, Dica, ID_DO_TITULO, IrPara, LinhaPronta, Linhas, Lista, SeloDito } from './pecas';

// AS DUAS GAVETAS: a da autorização que alguém já deu, e a da que o Mister ofereceu ou o gerente pediu.

const Lendo = () => (
  <div aria-busy="true">
    <p className="sr-only" role="status">
      Carregando a autorização
    </p>
    <SkeletonList rows={4} />
  </div>
);

export function GavetaDaAutorizacao({ id, nome, vez, pedir, aoDecidir, aoFechar }: {
  id: string;
  nome: string;
  vez: number;
  /** O que o gerente ainda pode pedir. */
  pedir: TelaDasAutorizacoes['pedir'];
  aoDecidir: (d: Decidir) => void;
  aoFechar: () => void;
}) {
  const { l, carregar } = useLeitura(() => apiAutorizacoes.uma(id), vez, 'Não consegui ler esta autorização agora.');
  const a = l.tipo === 'ok' ? l.v : null;
  return (
    <Gaveta titulo={a?.nome ?? nome} aoFechar={aoFechar} voltarPara={ID_DO_TITULO} rodape={a ? <OPe a={a} pedir={pedir} aoDecidir={aoDecidir} /> : undefined}>
      {l.tipo === 'lendo' ? <Lendo /> : l.tipo === 'erro' ? <Falhou msg={l.msg} tentar={carregar} /> : <Conteudo a={l.v} velha={l.velha} aoDecidir={aoDecidir} />}
    </Gaveta>
  );
}

function OPe({ a, pedir, aoDecidir }: { a: AutorizacaoAberta; pedir: TelaDasAutorizacoes['pedir']; aoDecidir: (d: Decidir) => void }) {
  const { pode, escolhas } = a;
  const base = { autorizacaoId: a.id, versao: a.versao };
  const assinar = (acao: 'renovar' | 'voltar') => aoDecidir({ o: 'assinar', q: { escolha: { acao, ...base }, acabaA: a.ate.dia } });
  return (
    <>
      {pode.voltar && (
        <Button type="button" className={BOTAO_DO_PE} onClick={() => assinar('voltar')}>
          Fazer valer de novo
        </Button>
      )}
      {pode.pedir && pedir.some((o) => o.tipo === a.tipo) && (
        <Button type="button" className={BOTAO_DO_PE} onClick={() => aoDecidir({ o: 'pedir', opcoes: pedir, tipo: a.tipo })}>
          Pedir ao presidente para voltar
        </Button>
      )}
      {pode.renovar && (
        <Button type="button" className={BOTAO_DO_PE} onClick={() => assinar('renovar')}>
          Renovar
        </Button>
      )}
      {pode.desta && a.proxima && (
        <Button type="button" className={BOTAO_DO_PE} onClick={() => aoDecidir({ o: 'desta', id: a.id, texto: a.proxima!.desta })}>
          Não desta vez
        </Button>
      )}
      {pode.parar && (
        <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => aoDecidir({ o: 'parar', a })}>
          {pode.parar}
        </Button>
      )}
      {pode.mudar && (
        <Button
          type="button" variant="outline" className={BOTAO_DO_PE}
          onClick={() =>
            aoDecidir({
              o: 'assinar',
              q: {
                escolha: { acao: 'mudar', ...base, limite: escolhas.limite, ...(escolhas.valor ? { valor: escolhas.valor } : {}), dias: escolhas.dias },
                limites: { opcoes: escolhas.limites, ...(escolhas.emReais ? { emReais: true as const } : {}), por: escolhas.por, valores: escolhas.valores },
              },
            })
          }
        >
          {tituloDeAssinar('mudar', escolhas.limites.length)}
        </Button>
      )}
    </>
  );
}

function Conteudo({ a, velha, aoDecidir }: { a: AutorizacaoAberta; velha?: string; aoDecidir: (d: Decidir) => void }) {
  return (
    <div className="space-y-4">
      {velha && <Faixa tom="aviso" titulo={velha} />}
      <p className={`text-sm ${texto2}`}>
        {a.onde}. {limiteNaFrase(a.limite, a.cada)}.
      </p>
      <Faixa tom={TOM[a.topo.tom]} titulo={a.topo.titulo}>
        {a.topo.texto}
      </Faixa>
      {a.parouEm && <Dica>{a.parouEm}</Dica>}
      {a.aconteceu && (
        <Secao titulo="O que aconteceu">
          <p className="break-words text-sm">{a.aconteceu.texto}</p>
          {a.aconteceu.abrir && <IrPara rota={a.aconteceu.abrir.rota}>{a.aconteceu.abrir.texto}</IrPara>}
        </Secao>
      )}
      {a.proxima && (
        <Secao titulo="A próxima vez">
          <p className="break-words text-sm">{a.proxima.texto}</p>
        </Secao>
      )}
      {a.repare && (
        <Secao titulo="Repare nisto">
          <p className="break-words text-sm">{a.repare.texto}</p>
          <IrPara rota={a.repare.abrir.rota}>{a.repare.abrir.texto}</IrPara>
        </Secao>
      )}
      <Secao titulo={a.assinou.titulo}>
        <AFrase frase={a.assinou.frase} fica={a.assinou.fica} />
        <Dica>{a.assinou.quem}</Dica>
      </Secao>
      {a.usos.length > 0 && (
        <Secao titulo="Quanto usou">
          <Pares>
            {a.usos.map((u) => (
              <Par key={u.rotulo} rotulo={u.rotulo}>
                {u.valor}
                {u.barra && <Barra gasto={u.barra.gasto} teto={u.barra.teto} />}
              </Par>
            ))}
          </Pares>
        </Secao>
      )}
      {a.naoEra && (
        <Secao titulo='"Não era para fazer"'>
          <p className="break-words text-sm">{a.naoEra.texto}</p>
          <Dica>{a.naoEra.dica}</Dica>
        </Secao>
      )}
      {a.ultimas.length > 0 && (
        <Secao titulo="As últimas vezes">
          <OsUsos usos={a.ultimas} aoDizer={(u) => aoDecidir({ o: 'naoEra', u })} />
        </Secao>
      )}
      <Secao titulo="O que ele confere antes de cada vez">
        <Lista itens={a.confere} />
      </Secao>
    </div>
  );
}

/** O que ele fez, com o desfecho e o "Não era para fazer". */
export function OsUsos({ usos, aoDizer }: { usos: readonly UsoNaTela[]; aoDizer: (u: UsoNaTela) => void }) {
  return (
    <Linhas>
      {usos.map((u) => (
        <LinhaPronta key={u.usoId} titulo={u.oQue} texto={u.texto}>
          <SeloDito tom={u.tom} dito={u.dito} />
          {u.podeNaoEra && (
            <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} aria-label={`Não era para fazer: ${u.oQue}`} onClick={() => aoDizer(u)}>
              Não era para fazer
            </Button>
          )}
        </LinhaPronta>
      ))}
    </Linhas>
  );
}

// ── a oferta do Mister, e o pedido do gerente ──

export function GavetaDaOferta({ item, vez, aoDecidir, aoFechar }: { item: QuePede; vez: number; aoDecidir: (d: Decidir) => void; aoFechar: () => void }) {
  // O limite com que ela começa vem de "Dar uma", que sabe também onde ainda dá para autorizar.
  const { l, carregar } = useLeitura(apiAutorizacoes.dar, vez, 'Não consegui ler esta autorização agora.');
  const o = l.tipo === 'ok' ? l.v.opcoes.find((x) => x.tipo === item.tipo) : undefined;
  const escolha = l.tipo === 'ok' ? escolhaDaOferta(item, o, l.v.todasAsLojas) : null;
  const n = item.respostas.length;
  // Quem já tinha o boleto por foto entrando sozinho não aprovou nada aqui: falta a assinatura, e até quando nada muda vem escrito.
  const semLoja = item.qual === 'oferta' && !item.loja;
  return (
    <Gaveta
      titulo={item.nome}
      aoFechar={aoFechar}
      voltarPara={ID_DO_TITULO}
      rodape={
        <>
          {escolha && (
            <Button type="button" className={BOTAO_DO_PE} onClick={() => aoDecidir({ o: 'assinar', q: { escolha } })}>
              Assinar com o PIN
            </Button>
          )}
          <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => aoDecidir({ o: 'agoraNao', item })}>
            Agora não
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {semLoja ? (
          <Faixa tom="info" titulo="Falta a sua assinatura">
            {item.texto}
          </Faixa>
        ) : item.qual === 'oferta' ? (
          <Faixa tom="info" titulo={`Você aprovou ${n === 1 ? '1 vez' : `${n} vezes`} seguidas`}>
            Nenhuma deu errado. Se você quiser, ele faz sozinho.
          </Faixa>
        ) : (
          <Faixa tom="info" titulo="O gerente pediu">
            {item.texto}
          </Faixa>
        )}
        {l.tipo === 'lendo' ? (
          <Lendo />
        ) : l.tipo === 'erro' ? (
          <Falhou msg={l.msg} tentar={carregar} />
        ) : escolha ? (
          <DaEscolha escolha={escolha} o={o!} semLoja={semLoja} />
        ) : (
          <Faixa tom="aviso" titulo="Ainda não dá para autorizar">
            {o?.nota ?? (semLoja ? 'Esta já vale.' : 'Esta já vale nesta loja.')}
          </Faixa>
        )}
        {n > 0 && (
          <Secao titulo={n === 1 ? 'A vez' : `As ${n} vezes`}>
            <Linhas>
              {item.respostas.map((r, i) => (
                <LinhaPronta key={`${i}-${r.quando}`} titulo={r.oQue} texto={r.quando}>
                  <SeloDito tom="ok" dito="Você aprovou" />
                </LinhaPronta>
              ))}
            </Linhas>
          </Secao>
        )}
      </div>
    </Gaveta>
  );
}

function DaEscolha({ escolha, o, semLoja }: { escolha: Escolha; o: OpcaoDeAutorizar; semLoja: boolean }) {
  const f = useFrase(escolha);
  const limite = limiteNaFrase(`até ${limiteEscrito(o.deInicio.limite, o.emReais)} por ${o.por}`, o.deInicio.valor ? `de até ${emReais(o.deInicio.valor)} cada` : null);
  return (
    <>
      <Secao titulo="A frase que você assinaria">
        {f.erro ? <Falhou msg={f.erro} tentar={() => void f.pedir().catch(() => undefined)} /> : f.frase ? <AFrase frase={f.frase.frase} fica={f.frase.fica} /> : <SkeletonList rows={1} />}
        {f.frase && <Dica>{f.frase.previa.texto}</Dica>}
      </Secao>
      <Secao titulo="O que muda">
        <Pares>
          <Par rotulo={semLoja ? 'Sem a assinatura' : 'Hoje'}>Ele pergunta, e você responde toda vez</Par>
          <Par rotulo="Com a autorização">
            Ele faz na hora, {limite}, e conta depois
          </Par>
        </Pares>
      </Secao>
      <Secao titulo="O que ele confere antes de cada vez">
        <Lista itens={o.confere} />
      </Secao>
    </>
  );
}
