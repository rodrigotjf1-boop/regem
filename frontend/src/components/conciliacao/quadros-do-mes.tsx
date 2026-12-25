'use client';

import { useState } from 'react';
import {
  barrasDoCanal,
  comMaiuscula,
  emReais,
  fraseDaConta,
  fraseDoMesAberto,
  nomeDoMes,
  quantos,
  TOM_DA_SITUACAO,
  tituloDoMes,
  type MesDaConciliacao,
  type MesNaLista,
} from '@/lib/conciliacao';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Falhou, type Leitura } from '@/components/financeiro/contas/leitura';
import { Bloco } from './quadro';

// OS QUADROS ACIMA DA LISTA (protótipo `mockups/regem-conciliacao.html`): a conta do mês com as partes da diferença, os meses, o que pede
// a pessoa e o gráfico por canal. Os títulos são os do mês LIDO: enquanto outro carrega, o que está na tela continua dizendo de quando é.

type M = { m: MesDaConciliacao };

/** Um número por linha, com o nome ao lado: quebra em vez de cortar. */
function Linha({ rotulo, valor }: { rotulo: string; valor: number }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-1.5 text-sm">
      <dt className="min-w-0 break-words">{rotulo}</dt>
      <dd className="ml-auto whitespace-nowrap font-mono">{emReais(valor)}</dd>
    </div>
  );
}

export function ContaDoMes({ m }: M) {
  const { deviaCentavos, caiuCentavos, diferencaCentavos, partes } = m.conta;
  const numeros = [
    ['Devia cair', deviaCentavos],
    ['Caiu', caiuCentavos],
    ['Diferença', diferencaCentavos],
  ] as const;
  return (
    <Bloco titulo={tituloDoMes(m)}>
      <p className={`break-words text-sm ${texto2}`}>{fraseDaConta(m)}</p>
      {/* A caixa cabe "−R$ 1.234.567,89" inteiro; sem espaço para as três, a que sobra desce e ocupa a linha. */}
      <dl className="flex flex-wrap gap-2">
        {numeros.map(([rotulo, valor]) => (
          <div key={rotulo} className="min-w-0 flex-[1_1_11.5rem] rounded-lg border border-border px-3 py-2">
            <dt className={`text-xs ${texto2}`}>{rotulo}</dt>
            <dd className="whitespace-nowrap font-mono font-bold">{emReais(valor)}</dd>
          </div>
        ))}
      </dl>
      {partes.length ? (
        <dl className="divide-y divide-border">
          {partes.map((p) => (
            <Linha key={p.chave} rotulo={p.rotulo} valor={-p.centavos} />
          ))}
        </dl>
      ) : (
        <p className="text-sm">Nenhuma diferença.</p>
      )}
    </Bloco>
  );
}

const OS_ULTIMOS = 3;

export function OsMeses({ l, m, carregar, aoVer, aoFechar, aoReabrir }: {
  l: Leitura<{ hoje: string; meses: MesNaLista[] }>;
  /** O mês que está na tela: só dele se sabe se já dá para fechar. */
  m: MesDaConciliacao;
  carregar: () => void;
  aoVer: (mes: string) => void;
  aoFechar: (mes: string) => void;
  aoReabrir: (mes: string) => void;
}) {
  const [todos, setTodos] = useState(false);
  const meses = l.tipo === 'ok' ? l.v.meses : [];
  // O mês da tela aparece sempre, mesmo quando não está entre os últimos.
  const vistos = meses.filter((x, i) => todos || i < OS_ULTIMOS || x.mes === m.mes);
  const outros = meses.length - vistos.length;
  return (
    <Bloco titulo="Os meses">
      {l.tipo === 'lendo' && <SkeletonList rows={2} />}
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
      {l.tipo === 'ok' && l.velha && <Falhou msg={`${l.velha} O quadro é o da leitura de antes.`} tentar={carregar} />}
      {l.tipo === 'ok' && (
        <ul className="divide-y divide-border">
          {vistos.map((x) => (
            <UmMes key={x.mes} x={x} hoje={l.v.hoje} naTela={x.mes === m.mes ? m : null} aoVer={aoVer} aoFechar={aoFechar} aoReabrir={aoReabrir} />
          ))}
        </ul>
      )}
      {(outros > 0 || todos) && (
        <Button type="button" size="sm" variant="ghost" aria-expanded={todos} onClick={() => setTodos((t) => !t)}>
          {todos ? 'Mostrar menos' : `Mostrar mais ${quantos(outros, 'mês', 'meses')}`}
        </Button>
      )}
    </Bloco>
  );
}

function UmMes({ x, hoje, naTela, aoVer, aoFechar, aoReabrir }: {
  x: MesNaLista;
  hoje: string;
  naTela: MesDaConciliacao | null;
  aoVer: (mes: string) => void;
  aoFechar: (mes: string) => void;
  aoReabrir: (mes: string) => void;
}) {
  const nome = nomeDoMes(x.mes, hoje);
  const fechado = x.situacao === 'fechado';
  const fechar = fechado ? null : naTela?.fechar;
  const porQue = `por-que-${x.mes}`;
  return (
    <li className="space-y-2 py-3 text-sm first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <b className="break-words">{comMaiuscula(nome)}</b>
        <Selo tom={fechado ? 'ok' : 'neutro'}>{fechado ? 'Fechado' : 'Em aberto'}</Selo>
      </div>
      {x.fechamento && <p className="break-words">{x.fechamento.texto}</p>}
      {!fechado && !fechar && <p className="break-words">{fraseDoMesAberto(x, hoje)}</p>}
      {fechar?.pode && <p className="break-words">O extrato cobre o mês inteiro, e nada pede você.</p>}
      {fechar && !fechar.pode && (
        <div id={porQue}>
          <p>Ainda não dá para fechar:</p>
          <ul className="list-disc pl-5">
            {fechar.motivos.map((q) => (
              <li key={q.texto} className="break-words">
                {q.texto}
              </li>
            ))}
          </ul>
        </div>
      )}
      {x.reaberturas.map((r) => (
        <p key={r.em} className={`break-words text-xs ${texto2}`}>
          {r.texto}
        </p>
      ))}
      <div className="flex flex-wrap gap-2">
        {!naTela && (
          <Button type="button" size="sm" variant="outline" onClick={() => aoVer(x.mes)}>
            Ver {nome}
          </Button>
        )}
        {fechado && (
          <Button type="button" size="sm" variant="outline" onClick={() => aoReabrir(x.mes)}>
            Reabrir {nome}
          </Button>
        )}
        {fechar && (
          <Button type="button" size="sm" disabled={!fechar.pode} aria-describedby={fechar.pode ? undefined : porQue} onClick={() => aoFechar(x.mes)}>
            Fechar {nome}
          </Button>
        )}
      </div>
    </li>
  );
}

const PRIMEIROS = 8;

export function OQuePede({ m, aoAbrir }: M & { aoAbrir: (chave: string) => void }) {
  const [todos, setTodos] = useState(false);
  const { itens, total } = m.pedeVoce;
  return (
    <Bloco titulo="O que pede você">
      <p className={`text-sm ${texto2}`}>{total ? 'Na ordem do que custa mais esperar.' : 'Nada pede você agora.'}</p>
      {total > 0 && (
        <ol className="divide-y divide-border">
          {itens.slice(0, todos ? undefined : PRIMEIROS).map((l, i) => (
            <li key={l.chave} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 py-3 text-sm first:pt-0 last:pb-0">
              <span className="grid h-6 w-6 place-items-center rounded-full bg-secondary font-mono text-xs font-bold" aria-hidden="true">
                {i + 1}
              </span>
              <span className="min-w-0 space-y-1.5">
                <b className="block break-words">
                  {l.nome} · {l.loja}
                </b>
                <span className="block break-words">{l.frase}</span>
                <span className="flex flex-wrap items-center gap-2">
                  <Selo tom={TOM_DA_SITUACAO[l.situacao]} quebrar>
                    {l.situacaoRotulo}
                  </Selo>
                  <Button type="button" size="sm" variant="outline" aria-label={`Abrir: ${l.nome}, ${l.loja}`} onClick={() => aoAbrir(l.chave)}>
                    Abrir
                  </Button>
                </span>
              </span>
            </li>
          ))}
        </ol>
      )}
      {itens.length > PRIMEIROS && (
        <Button type="button" size="sm" variant="ghost" aria-expanded={todos} onClick={() => setTodos((t) => !t)}>
          {todos ? 'Mostrar menos' : `Mostrar os outros ${itens.length - PRIMEIROS}`}
        </Button>
      )}
      {total > itens.length && (todos || itens.length <= PRIMEIROS) && <p className={`text-xs ${texto2}`}>São {total}. Os outros estão na lista, mais abaixo.</p>}
    </Bloco>
  );
}

export function PorCanal({ m }: M) {
  const barras = barrasDoCanal(m.canais);
  const semIfood = !m.canais.some((c) => c.canal === 'ifood') && !m.leitura.informados.some((i) => i.canal === 'ifood');
  const cor = { devia: 'bg-secondary-foreground/60', caiu: 'bg-ok' };
  return (
    <Bloco titulo="Devia cair × caiu, por canal" className="lg:col-span-2">
      <p className={`flex flex-wrap gap-x-4 gap-y-1 text-xs ${texto2}`}>
        <span className="inline-flex items-center gap-1.5">
          <i className={`h-2.5 w-2.5 rounded-sm ${cor.devia}`} aria-hidden="true" /> Devia cair
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i className={`h-2.5 w-2.5 rounded-sm ${cor.caiu}`} aria-hidden="true" /> Caiu
        </span>
      </p>
      {m.canais.length === 0 && <p className="text-sm">Nenhum canal com o prazo dentro do extrato neste mês.</p>}
      <ul className="grid grid-cols-1 gap-x-6 gap-y-4 md:grid-cols-2">
        {m.canais.map((c, i) => {
          const dif = c.caiuCentavos - c.deviaCentavos;
          return (
            <li key={c.canal} className="min-w-0 space-y-1 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                <b className="min-w-0 break-words font-semibold">{c.rotulo}</b>
                <span className="whitespace-nowrap font-mono">{dif ? emReais(dif) : 'igual'}</span>
              </div>
              <p className={`flex flex-wrap gap-x-3 text-xs ${texto2}`}>
                <span className="whitespace-nowrap">devia {emReais(c.deviaCentavos)}</span>
                <span className="whitespace-nowrap">caiu {emReais(c.caiuCentavos)}</span>
              </p>
              <div className="space-y-1" aria-hidden="true">
                {(['devia', 'caiu'] as const).map((qual) => (
                  <div key={qual} className="h-2 rounded-full bg-secondary">
                    <div className={`h-2 rounded-full ${cor[qual]}`} style={{ width: `${barras[i][qual]}%` }} />
                  </div>
                ))}
              </div>
            </li>
          );
        })}
      </ul>
      {semIfood && <p className={`break-words text-sm ${texto2}`}>iFood: sem a porta financeira, o Regem não sabe o que devia cair.</p>}
      {m.vendas.porForma.length > 0 && (
        <details className="text-sm">
          <summary className="min-h-6 cursor-pointer font-semibold">
            As vendas de {nomeDoMes(m.mes, m.hoje)} por forma de pagamento: <span className="whitespace-nowrap font-mono">{emReais(m.vendas.totalCentavos)}</span>
          </summary>
          <dl className="mt-2 divide-y divide-border">
            {m.vendas.porForma.map((f) => (
              <Linha key={f.grupo} rotulo={f.rotulo} valor={f.centavos} />
            ))}
          </dl>
        </details>
      )}
    </Bloco>
  );
}
