'use client';

import { useState } from 'react';
import { Dado, Faixa, Secao, Sinal } from '@/components/convocacao/pecas';
import { texto2 } from '@/components/ui/lista';
import { reais } from '@/lib/api-convocacao';
import type { ContaVista, LinhaDoAcumulado, ParcelaDaConta } from '@/lib/api-conta-do-dia';
import { cn } from '@/lib/utils';

// AS PARTES DA CONTA DO DIA NA GAVETA (protótipo `mockups/regem-contratacao-intermitente.html`, aba "Conta do dia", C:80–152 e
// C:250–258): o turno e as marcações, as parcelas, o INSS pelo acumulado do mês, o vale-transporte e o custo. Tudo escrito pelo
// servidor; a tela só põe o valor em reais e o sinal.

/** "−R$ 41,81" / "R$ 400,00" / "—" (a parcela que não existe neste turno). */
const comSinal = (centavos: number | null, menos: boolean) => (centavos === null ? '—' : `${menos && centavos !== 0 ? '−' : ''}${reais(centavos)}`);
/** "1.114,82" — o valor sem o "R$", nas colunas da tabela. */
const semCifrao = (centavos: number) => reais(centavos).replace('R$ ', '');
/** "devolve 0,01" / "desconta 0,76" — a diferença entre a tabela do mês e os 7,5% de cada dia. */
const acerto = (centavos: number) => (centavos === 0 ? 'nada a acertar' : `${centavos < 0 ? 'devolve' : 'desconta'} ${semCifrao(centavos)}`);

/** Uma linha "rótulo e explicação · valor". */
function LinhaDeValor({ rotulo, apoio, valor, classe }: { rotulo: string; apoio?: string; valor: string; classe?: string }) {
  return (
    <li className={cn('grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 border-t border-border py-2 first:border-t-0', classe)}>
      <span className="min-w-0 break-words">
        <b className="block">{rotulo}</b>
        {apoio && <span className={`block text-xs font-normal ${texto2}`}>{apoio}</span>}
      </span>
      <span className="whitespace-nowrap text-right font-mono text-[13px]">{valor}</span>
    </li>
  );
}

/** O aviso com o "!" e o texto, nunca só a cor. */
export function AvisoComSinal({ texto }: { texto: string }) {
  return (
    <p className="m-0 flex min-w-0 items-start gap-2">
      <Sinal ok="aviso" />
      <span className="min-w-0 flex-1 break-words pt-0.5">{texto}</span>
    </p>
  );
}

const CLASSE_DA_PARCELA: Partial<Record<ParcelaDaConta['codigo'], string>> = {
  bruto: 'border-t-2 border-t-secondary-foreground font-bold first:border-t-2',
  liquido: 'my-1 rounded-lg border-t-0 bg-ok/10 px-2.5 font-bold',
  fgts: texto2,
};

export function TurnoEMarcacoes({ c }: { c: ContaVista }) {
  return (
    <Secao id="conta-turno" titulo="O turno e as marcações do ponto">
      <dl className="m-0 space-y-1.5">
        <Dado rotulo="Função">{c.turno.funcao}</Dado>
        <Dado rotulo="Convocação">{c.turno.convocacao}</Dado>
      </dl>
      {(c.marcacoes.length > 0 || c.faltaNaLista) && (
        <ul className="m-0 grid list-none grid-cols-[repeat(auto-fit,minmax(min(100%,118px),1fr))] gap-1.5 p-0" aria-label="As marcações do ponto">
          {c.marcacoes.map((m, i) => (
            <li key={`${i}-${m.hora}`} className="min-w-0 rounded-lg border border-border bg-card px-2.5 py-1.5">
              <b className="block font-mono text-[15px]">{m.hora}</b>
              <span className={`block break-words text-xs ${texto2}`}>{m.dia ? `${m.rotulo} · ${m.dia}` : m.rotulo}</span>
            </li>
          ))}
          {c.faltaNaLista && (
            <li className="min-w-0 rounded-lg border border-destructive bg-destructive/10 px-2.5 py-1.5">
              <b className="block font-mono text-[15px]">—</b>
              <span className="block break-words text-xs font-bold">{c.faltaNaLista.rotulo}: falta</span>
            </li>
          )}
        </ul>
      )}
      {c.resumoDasHoras && <p className={`m-0 break-words text-xs ${texto2}`}>{c.resumoDasHoras}</p>}
      {c.avisos.length > 0 && (
        <ul className="m-0 list-none space-y-1.5 p-0" aria-label="Avisos da conta">
          {c.avisos.map((a) => (
            <li key={a.codigo}>
              <AvisoComSinal texto={a.texto} />
            </li>
          ))}
        </ul>
      )}
    </Secao>
  );
}

/** A marcação que falta: o que falta, onde incluir e o que acontece depois. */
export function FaltaDaMarcacao({ falta }: { falta: NonNullable<ContaVista['falta']> }) {
  return (
    <div className="space-y-2">
      <Faixa tom="aviso" titulo={falta.titulo}>
        {falta.texto}
        {falta.avisoDoMister ? ` ${falta.avisoDoMister}` : ''}
      </Faixa>
      <p className={`m-0 break-words text-xs ${texto2}`}>{falta.depois}</p>
    </div>
  );
}

export function Parcelas({ c }: { c: ContaVista }) {
  if (!c.parcelas.length) return null;
  return (
    <Secao id="conta-parcelas" titulo="As parcelas">
      {c.horaNoturna && (
        <Faixa tom="info" titulo={c.horaNoturna.titulo}>
          {c.horaNoturna.texto}
        </Faixa>
      )}
      <ul className="m-0 list-none p-0" aria-labelledby="conta-parcelas">
        {c.parcelas.map((p) => (
          <LinhaDeValor key={p.codigo} rotulo={p.rotulo} apoio={p.conta} valor={comSinal(p.valorCentavos, p.sinal === '-')} classe={CLASSE_DA_PARCELA[p.codigo]} />
        ))}
      </ul>
      {c.notaDasParcelas && <p className={`m-0 break-words text-xs ${texto2}`}>{c.notaDasParcelas}</p>}
    </Secao>
  );
}

const COLUNAS = ['Convocações no mês', 'Bruto do mês', 'INSS do mês pela tabela', 'Soma dos 7,5% de cada dia', 'Acerto'];
const celulas = (l: LinhaDoAcumulado) => [String(l.n), semCifrao(l.brutoDoMes), semCifrao(l.inssDoMes), semCifrao(l.somaDosDias), acerto(l.acerto)];

/** A tabela do acumulado: tabela onde cabe; na tela estreita, um cartão por linha (sem barra para o lado — V45). */
function TabelaDoAcumulado({ linhas }: { linhas: LinhaDoAcumulado[] }) {
  const legenda = 'O INSS do mês pela tabela contra a soma de 7,5% de cada dia';
  return (
    <>
      <table className="hidden w-full border-collapse text-xs sm:table">
        <caption className="sr-only">{legenda}</caption>
        <thead>
          <tr className="border-b border-border text-left">
            {COLUNAS.map((t, i) => (
              <th key={t} scope="col" className={cn('px-2 py-1.5 align-bottom font-bold', i > 0 && i < 4 && 'text-right')}>
                {t}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {linhas.map((l) => (
            <tr key={l.n} className="border-b border-border last:border-b-0">
              {celulas(l).map((v, i) => (
                <td key={COLUNAS[i]} className={cn('px-2 py-1.5', i > 0 && i < 4 && 'text-right font-mono')}>
                  {v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="m-0 list-none space-y-2 p-0 sm:hidden" aria-label={legenda}>
        {linhas.map((l) => (
          <li key={l.n} className="rounded-md border border-border px-3 py-2 text-xs">
            <dl className="m-0 space-y-1">
              {celulas(l).map((v, i) => (
                <div key={COLUNAS[i]} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3">
                  <dt className={cn('min-w-0 break-words', texto2)}>{COLUNAS[i]}</dt>
                  <dd className="m-0 whitespace-nowrap text-right font-mono font-semibold">{v}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </>
  );
}

export function InssDoMes({ inss }: { inss: NonNullable<ContaVista['inss']> }) {
  const [aberto, setAberto] = useState(false);
  return (
    <Secao id="conta-inss" titulo="O INSS pelo acumulado do mês">
      <ul className="m-0 list-none rounded-md bg-secondary px-3 py-1" aria-labelledby="conta-inss">
        {inss.linhas.map((l, i) => (
          <li
            key={l.rotulo}
            className={cn('grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 py-1', i === inss.linhas.length - 1 && 'border-t border-dashed border-input font-bold')}
          >
            <span className="min-w-0 break-words">{l.rotulo}</span>
            <span className="whitespace-nowrap text-right font-mono text-[13px]">{comSinal(l.valorCentavos, l.valorCentavos < 0)}</span>
          </li>
        ))}
      </ul>
      {inss.ir.aConfirmar && <AvisoComSinal texto={inss.ir.texto} />}
      <p className={`m-0 break-words text-xs ${texto2}`}>{inss.nota}</p>
      {inss.abaixoDoMinimo && <p className={`m-0 break-words text-xs ${texto2}`}>{inss.abaixoDoMinimo}</p>}
      <details className="rounded-md border border-border" open={aberto} onToggle={(e) => setAberto(e.currentTarget.open)}>
        <summary
          aria-expanded={aberto}
          className="min-h-11 cursor-pointer break-words px-3 py-2.5 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Por que o INSS vai pelo acumulado do mês
        </summary>
        <div className="space-y-2 px-3 pb-3 text-xs">
          <p className="m-0 break-words">{inss.porQue.texto}</p>
          <TabelaDoAcumulado linhas={inss.porQue.tabela} />
          <p className="m-0 break-words">{inss.porQue.frase}</p>
        </div>
      </details>
    </Secao>
  );
}

export function ValeDaConta({ vale }: { vale: NonNullable<ContaVista['vale']> }) {
  return (
    <Secao id="conta-vale" titulo="Vale-transporte">
      <p className="m-0 break-words">{vale.texto}</p>
      <p className={`m-0 break-words text-xs ${texto2}`}>{vale.nota}</p>
    </Secao>
  );
}

export function CustoDaConta({ custo }: { custo: NonNullable<ContaVista['custo']> }) {
  return (
    <Secao id="conta-custo" titulo="O custo para a loja">
      <dl className="m-0 space-y-1.5">
        <Dado rotulo="Bruto + FGTS">{custo.brutoMaisFgts}</Dado>
        <Dado rotulo={custo.rotuloPorHora}>{custo.porHora}</Dado>
      </dl>
      <p className={`m-0 break-words text-xs ${texto2}`}>
        Fora desta conta: o vale acima dos 6%, a contribuição da empresa ao INSS se a loja não estiver no Simples Nacional e as cobranças por pessoa da
        convenção coletiva, se valerem para o intermitente. Tudo a confirmar com a contabilidade.
      </p>
    </Secao>
  );
}

export function HistoricoDaConta({ c }: { c: ContaVista }) {
  if (!c.historico.length) return null;
  return (
    <Secao id="conta-historico" titulo="Histórico">
      <ol className="m-0 list-none space-y-1.5 p-0">
        {c.historico.map((h, i) => (
          <li key={`${i}-${h.em}`} className="grid min-w-0 grid-cols-[minmax(0,5.5rem)_minmax(0,1fr)] gap-2">
            <span className={`font-mono text-xs ${texto2}`}>{h.em}</span>
            <span className="min-w-0 break-words">{h.texto}</span>
          </li>
        ))}
      </ol>
      {c.notaDoHistorico && <p className={`m-0 break-words text-xs ${texto2}`}>{c.notaDoHistorico}</p>}
    </Secao>
  );
}
