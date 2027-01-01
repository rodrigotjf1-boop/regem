'use client';

import { useId, useState } from 'react';
import { apiAutorizacoes } from '@/lib/api-autorizacoes';
import { limiteEscrito, ondeDaParaDar, rotuloDoLimite, type Escolha, type OpcaoDeAutorizar, type TelaDasAutorizacoes, type TelaDeDar } from '@/lib/autorizacoes';
import { emReais } from '@/lib/conciliacao';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Bloco } from '@/components/conciliacao/quadro';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE, Faixa, Par, Pares } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { useFrase } from './assinar';
import type { Decidir } from './dialogos';
import { AFrase, Barra, Dica, Escolher, LinhaPronta, Linhas, Lista, SeloDito } from './pecas';

// "DAR UMA AUTORIZAÇÃO": o quê, até quanto e a frase. A conta dos últimos 30 dias sai do que aconteceu na loja. Só o último passo pede o PIN.

const TITULO = 'dar-uma-titulo';
const PASSOS = { oque: 1, limite: 2, frase: 3 } as const;
type Passo = keyof typeof PASSOS;
type EscolhaDeAgora = { o: OpcaoDeAutorizar; onde: string; limite: number; valor?: number; dias: number };

export function DarUma({ vez, pedir, aoDecidir }: { vez: number; pedir: TelaDasAutorizacoes['pedir'] | null; aoDecidir: (d: Decidir) => void }) {
  const { l, carregar } = useLeitura(apiAutorizacoes.dar, vez, 'Não consegui ler o que dá para autorizar agora.');
  return (
    <div className="space-y-4">
      <div>
        <h2 id={TITULO} tabIndex={-1} className="font-display text-xl font-bold outline-none">
          Dar uma autorização
        </h2>
        <p className={`max-w-3xl text-sm ${texto2}`}>São três passos: o quê, até quanto, e a frase que você assina com o PIN. Mudou qualquer parte da frase, é outra autorização.</p>
      </div>
      {l.tipo === 'lendo' ? (
        <div aria-busy="true">
          <p className="sr-only" role="status">
            Carregando o que dá para autorizar
          </p>
          <SkeletonList rows={3} />
        </div>
      ) : l.tipo === 'erro' ? (
        <Bloco titulo="O que dá para autorizar">
          <Falhou msg={l.msg} tentar={carregar} />
        </Bloco>
      ) : l.v.nivel === 'gerente' ? (
        <Bloco titulo="Quem autoriza é o presidente">
          <p className="text-sm">Você pode pedir uma para a sua loja, e parar as que já valem nela.</p>
          {!!pedir?.length && (
            <Button type="button" className={BOTAO_DO_PE} onClick={() => aoDecidir({ o: 'pedir', opcoes: pedir })}>
              Pedir uma
            </Button>
          )}
        </Bloco>
      ) : (
        // Assinou: a tela relê o que ainda dá para dar, e volta ao começo.
        <OsPassos key={vez} t={l.v} velha={l.velha} aoDecidir={aoDecidir} />
      )}
    </div>
  );
}

function OsPassos({ t, velha, aoDecidir }: { t: TelaDeDar; velha?: string; aoDecidir: (d: Decidir) => void }) {
  const [passo, setPasso] = useState<Passo>('oque');
  const [e, setE] = useState<EscolhaDeAgora | null>(null);
  const irPara = useLevarOFoco();
  const ir = (p: Passo) => {
    setPasso(p);
    irPara('dar-uma-passo');
  };
  const escolher = (o: OpcaoDeAutorizar) => {
    const lugares = ondeDaParaDar(o, t.todasAsLojas);
    // Vale em todas quando dá; senão, na primeira em que falta.
    setE({ o, onde: lugares.at(-1)!.v, ...o.deInicio });
    ir('limite');
  };
  return (
    <div className="space-y-4">
      {velha && <Faixa tom="aviso" titulo={velha} />}
      <p id="dar-uma-passo" tabIndex={-1} className={`text-sm font-semibold outline-none ${texto2}`}>
        Passo {PASSOS[passo]} de 3{e && passo !== 'oque' ? `. ${e.o.nome}` : ''}
      </p>
      {passo === 'oque' || !e ? <OQue t={t} aoEscolher={escolher} /> : <Montando key={e.o.tipo} t={t} e={e} passo={passo} aoMudar={setE} aoIr={ir} aoDecidir={aoDecidir} />}
    </div>
  );
}

function OQue({ t, aoEscolher }: { t: TelaDeDar; aoEscolher: (o: OpcaoDeAutorizar) => void }) {
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      <Bloco titulo="Dá para autorizar">
        <Linhas>
          {t.opcoes.map((o) => (
            <LinhaPronta key={o.tipo} titulo={o.nome} texto={[o.volta, o.nota].filter(Boolean).join(' ')}>
              {o.situacao === 'livre' ? (
                <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} aria-label={`Escolher: ${o.nome}`} onClick={() => aoEscolher(o)}>
                  Escolher
                </Button>
              ) : (
                <SeloDito {...(o.situacao === 'ja_vale' ? { tom: 'ok', dito: 'Já vale' } : { tom: 'neu', dito: 'Falta ligar' })} />
              )}
            </LinhaPronta>
          ))}
        </Linhas>
      </Bloco>
      <div className="space-y-4">
        <Bloco titulo="Ainda não">
          <Linhas>
            {t.aindaNao.linhas.map((x) => (
              <LinhaPronta key={x.nome} titulo={x.nome} texto={x.como} />
            ))}
          </Linhas>
          <p className="text-sm">{t.aindaNao.texto}</p>
          {t.nivel === 'presidente' && <Barra gasto={t.aindaNao.dias} teto={t.aindaNao.de} />}
          <Dica>{t.aindaNao.dica}</Dica>
        </Bloco>
        <Bloco titulo="Nunca">
          <Lista itens={t.nunca} />
        </Bloco>
      </div>
    </div>
  );
}

function Montando({ t, e, passo, aoMudar, aoIr, aoDecidir }: {
  t: TelaDeDar;
  e: EscolhaDeAgora;
  passo: Passo;
  aoMudar: (e: EscolhaDeAgora) => void;
  aoIr: (p: Passo) => void;
  aoDecidir: (d: Decidir) => void;
}) {
  const id = useId();
  const { o } = e;
  const lugares = ondeDaParaDar(o, t.todasAsLojas);
  const lugar = lugares.find((x) => x.v === e.onde) ?? lugares[0];
  const escolha: Escolha = { acao: 'nova', tipo: o.tipo, lojas: lugar.lojas, limite: e.limite, ...(e.valor ? { valor: e.valor } : {}), dias: e.dias };
  const f = useFrase(escolha);
  const semFrase = f.erro ? <Falhou msg={f.erro} tentar={() => void f.pedir().catch(() => undefined)} /> : <SkeletonList rows={1} />;

  if (passo === 'limite')
    return (
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Bloco titulo="Até quanto e até quando">
          {lugares.length > 1 && <Escolher id={`${id}-onde`} rotulo="Onde" valor={lugar.v} opcoes={lugares} aoMudar={(onde) => aoMudar({ ...e, onde })} />}
          {o.limites.length > 1 && (
            <Escolher id={`${id}-limite`} rotulo={rotuloDoLimite(o.por, o.emReais)} valor={e.limite} opcoes={o.limites.map((n) => ({ v: n, rotulo: `Até ${limiteEscrito(n, o.emReais)}` }))} aoMudar={(limite) => aoMudar({ ...e, limite })} />
          )}
          {e.valor !== undefined && <Escolher id={`${id}-valor`} rotulo="Até quanto cada um" valor={e.valor} opcoes={o.valores.map((v) => ({ v, rotulo: emReais(v) }))} aoMudar={(valor) => aoMudar({ ...e, valor })} />}
          <Escolher id={`${id}-dias`} rotulo="Por quantos dias vale" valor={e.dias} opcoes={t.dias.map((n) => ({ v: n, rotulo: `${n} dias` }))} aoMudar={(dias) => aoMudar({ ...e, dias })} />
          {(lugares.length < 2 || o.limites.length < 2) && (
            <Pares>
              {lugares.length < 2 && <Par rotulo="Onde">{lugar.rotulo}</Par>}
              {o.limites.length < 2 && <Par rotulo="Quantas vezes">{`${e.limite} por ${o.por}`}</Par>}
            </Pares>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" className={BOTAO_DO_PE} onClick={() => aoIr('frase')}>
              Ver a frase
            </Button>
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => aoIr('oque')}>
              Voltar
            </Button>
          </div>
        </Bloco>
        <Bloco titulo="A frase fica assim">
          {f.frase ? (
            <div className="space-y-3" role="status">
              <AFrase frase={f.frase.frase} fica={f.frase.fica} />
              <p className="break-words text-sm">{f.frase.previa.texto}</p>
              <Dica>{f.frase.acaba}</Dica>
            </div>
          ) : (
            semFrase
          )}
        </Bloco>
      </div>
    );
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      <Bloco titulo="A frase que você assina">
        {f.frase ? <AFrase frase={f.frase.frase} fica={f.frase.fica} /> : semFrase}
        <Pares>
          <Par rotulo="Avisa antes">{o.avisaAntes}</Par>
          <Par rotulo="Conta depois">{t.contaDepois}</Par>
          <Par rotulo="Para parar">Um toque, sem o PIN</Par>
        </Pares>
        <div className="flex flex-wrap gap-2">
          <Button type="button" className={BOTAO_DO_PE} disabled={!f.frase} onClick={() => aoDecidir({ o: 'assinar', q: { escolha } })}>
            Assinar com o PIN
          </Button>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => aoIr('limite')}>
            Voltar
          </Button>
        </div>
      </Bloco>
      <div className="space-y-4">
        <Bloco titulo="O que ele confere antes de cada vez">
          <Lista itens={o.confere} />
        </Bloco>
        <Bloco titulo="O que faz parar sozinha">
          <Lista itens={o.paraSozinha} />
          <Dica>Para voltar, só com o PIN de novo.</Dica>
        </Bloco>
      </div>
    </div>
  );
}
