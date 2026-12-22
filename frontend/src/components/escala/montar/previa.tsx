'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Button, buttonVariants } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { Faixa } from '@/components/convocacao/pecas';
import { cn } from '@/lib/utils';
import { dataCurta, periodo } from '@/lib/regras-da-escala';
import {
  coberturaDoDia,
  contasDaMudanca,
  contasDaPrevia,
  diaCurto,
  domingos,
  faltasPorRegra,
  horasEscritas,
  indexar,
  mudancasPorPessoa,
  semanasDoPeriodo,
  type ModoDaMontagem,
  type Montagem,
  type PreviaDaMontagem,
} from '@/lib/escala-montagem';
import { DialogoPublicar } from './dialogo-publicar';
import { GradeDaSemana } from './grade';
import { OQueMudaNaEscala } from './o-que-muda';
import { QuemFicouDeFora } from './quem-ficou-de-fora';
import { ListaDeQuemPrecisaSaber } from './quem-precisa-saber';

// A PRÉVIA DA ESCALA MONTADA (protótipo, "Prévia e publicar"): o que o servidor montou e conferiu, antes de gravar qualquer coisa.

type Parte = 'grade' | 'cobertura' | 'muda' | 'domingos';
const PARTES: { chave: Parte; rotulo: string }[] = [
  { chave: 'grade', rotulo: 'Grade' },
  { chave: 'cobertura', rotulo: 'Cobertura do dia' },
  { chave: 'muda', rotulo: 'O que muda' },
  { chave: 'domingos', rotulo: 'Domingos' },
];
const DIAS_NA_FAIXA = 8;
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const horaDe = (ts: string | null) => (ts ? new Date(ts).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }) : null);

function Conta({ valor, children }: { valor: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-lg border border-border bg-card p-3">
      <dd className="m-0 font-mono text-xl font-bold">{valor}</dd>
      <dt className={`break-words text-xs ${texto2}`}>{children}</dt>
    </div>
  );
}

export function PreviaDaEscala({
  m,
  previa,
  ocupado,
  aoVoltar,
  aoMontarDeNovo,
  aoVirarPreferencia,
  aoReler,
}: {
  m: Montagem;
  previa: PreviaDaMontagem;
  ocupado: boolean;
  aoVoltar: () => void;
  aoMontarDeNovo: (modo?: ModoDaMontagem) => void;
  aoVirarPreferencia: (r: { regraId: string; versao: string | null }) => void;
  aoReler: () => void;
}) {
  const [parte, setParte] = useState<Parte>('grade');
  const [semana, setSemana] = useState(0);
  const [publicando, setPublicando] = useState(false);
  const indice = useMemo(() => indexar(previa), [previa]);
  const semanas = useMemo(() => semanasDoPeriodo(m.de, m.ate), [m.de, m.ate]);
  const contas = useMemo(() => contasDaPrevia(previa), [previa]);
  const faltas = useMemo(() => faltasPorRegra(previa), [previa]);
  const muda = useMemo(() => mudancasPorPessoa(previa), [previa]);
  const nome = useMemo(() => new Map(previa.pessoas.map((x) => [x.id, x.nome])), [previa]);

  const comFalta = new Set(faltas.map((f) => f.regraId));
  const naoCumpridas = previa.regras.filter((r) => !r.semConferencia && !r.cumprida && !comFalta.has(r.regraId));
  const tudoCabe = faltas.length === 0 && naoCumpridas.length === 0;
  const daMudanca = useMemo(() => contasDaMudanca(previa), [previa]);
  // A escala que já existe já serve: só há o que publicar quando um turno sem gente pode virar vaga.
  const nadaMuda = previa.haviaEscala && daMudanca.dias === 0;
  const semPublicar = nadaMuda && faltas.length === 0;
  const daLoja = contas.obrigatorias + contas.preferencias;
  const atual = semanas[Math.min(semana, semanas.length - 1)];

  return (
    <section className="space-y-4" aria-labelledby="previa-da-escala">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <h2 id="previa-da-escala" className="break-words font-display text-xl font-bold">
            Prévia · {periodo(m.de, m.ate)}
          </h2>
          <p className={`text-sm ${texto2}`}>
            {m.montadaEm ? `Montada às ${horaDe(m.montadaEm)}` : 'Montada'} com {plural(daLoja, 'regra', 'regras')} da loja e {plural(previa.lei.length, 'da lei', 'da lei')}.{' '}
            <b className="text-foreground">Nada está gravado ainda.</b>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={aoVoltar} disabled={ocupado}>
            Voltar e mudar
          </Button>
          {semPublicar ? (
            <Link href="/escala" className={buttonVariants({ variant: 'default' })}>
              Deixar como está
            </Link>
          ) : (
            <Button type="button" onClick={() => setPublicando(true)} disabled={ocupado || !!m.mudou || contas.turnos === 0}>
              Publicar
            </Button>
          )}
        </div>
      </div>

      {m.mudou && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1 basis-64">
            <Faixa
              tom="critico"
              alerta
              titulo={m.mudou === 'escala' ? 'A escala mudou depois desta montagem.' : m.mudou === 'regras' ? 'As regras ou o cadastro mudaram depois desta montagem.' : 'Esta montagem venceu.'}
            >
              {m.textoDoMudou}
            </Faixa>
          </div>
          <Button type="button" onClick={() => aoMontarDeNovo()} disabled={ocupado}>
            {ocupado ? 'Montando…' : 'Montar de novo'}
          </Button>
        </div>
      )}
      {tudoCabe && !m.mudou && (
        <Faixa tom="ok" titulo="Tudo cabe.">
          {daLoja ? `A lei e ${daLoja === 1 ? 'a regra' : `as ${daLoja} regras`} da loja foram cumpridas.` : 'A lei foi cumprida. A loja ainda não tem regras próprias.'}
        </Faixa>
      )}
      {previa.haviaEscala && (
        <OQueMudaNaEscala
          previa={previa}
          contas={daMudanca}
          ocupado={ocupado || !!m.mudou}
          verTroca={() => setParte('muda')}
          aoMontar={aoMontarDeNovo}
        />
      )}
      {faltas.map((f) => (
        <div key={f.regraId} className="flex flex-wrap items-start gap-2" data-faixa="sem-gente">
          <div className="min-w-0 flex-1 basis-64">
            <Faixa tom="aviso" titulo={`${plural(f.falta, 'turno sem gente', 'turnos sem gente')}: ${f.nome}.`}>
              <p>
                {f.dias.slice(0, DIAS_NA_FAIXA).map(diaCurto).join(', ')}
                {f.dias.length > DIAS_NA_FAIXA ? ` e mais ${f.dias.length - DIAS_NA_FAIXA}` : ''}. Ninguém da loja cobre sem quebrar a lei ou outra regra.
              </p>
              {f.porque.length > 0 && (
                <details className="mt-1">
                  <summary className="min-h-6 cursor-pointer font-semibold">Por que ninguém cobre ({diaCurto(f.dias[0])})</summary>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5">
                    {f.porque.map((q) => (
                      <li key={q.nome} className="break-words">
                        <b>{q.nome}</b>: {q.motivo}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <p className="mt-1">Ao publicar, dá para deixar estes turnos como vagas na Escala e oferecer aos intermitentes.</p>
            </Faixa>
          </div>
          {f.forca === 'obrigatoria' && f.versao && !m.mudou && (
            <Button type="button" size="sm" variant="outline" className="h-auto min-h-11 whitespace-normal" disabled={ocupado} onClick={() => aoVirarPreferencia(f)}>
              Virar preferência e montar de novo
            </Button>
          )}
        </div>
      ))}
      {naoCumpridas.length > 0 && (
        <Faixa tom="aviso" titulo={`${plural(naoCumpridas.length, 'regra não deu', 'regras não deram')} para cumprir inteira:`}>
          <ul className="mt-1 space-y-1.5">
            {naoCumpridas.map((r) => (
              <li key={r.regraId} className="break-words">
                <b>{r.nomeDoTipo}</b> · {r.resumo} {r.forca === 'preferencia' && <Selo tom="aviso">preferência</Selo>}
                <ul className="list-disc pl-5">
                  {r.ocorrencias.slice(0, 3).map((o, i) => (
                    <li key={`${o.data ?? ''}-${i}`}>{o.msg}</li>
                  ))}
                  {r.total > 3 && <li>e mais {r.total - 3}</li>}
                </ul>
              </li>
            ))}
          </ul>
        </Faixa>
      )}
      {previa.fora.length > 0 && (
        <Faixa tom="info" titulo="Quem ficou de fora:">
          <QuemFicouDeFora fora={previa.fora} />
        </Faixa>
      )}
      {previa.deAntes.length > 0 && (
        <Faixa tom="info" titulo="O que já vinha da escala de antes (a montagem não muda):">
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {previa.deAntes.map((x) => (
              <li key={x.p} className="break-words">
                <b>{nome.get(x.p) ?? 'Pessoa sem nome'}</b>: {x.avisos.join(' ')}
              </li>
            ))}
          </ul>
        </Faixa>
      )}
      {previa.tipoDiferente.length > 0 && (
        <Faixa tom="info" titulo="O tipo de escala da regra é diferente do cadastro:">
          {previa.tipoDiferente.map((x) => `${nome.get(x.p) ?? 'Pessoa sem nome'} (${x.noCadastro ? `cadastro ${x.noCadastro}` : 'sem tipo no cadastro'}, regra ${x.naRegra})`).join(', ')}. Valeu o da regra.
        </Faixa>
      )}
      {!previa.provada && (
        <Faixa tom="info" titulo="O tempo acabou antes de testar todas as combinações.">
          Esta escala cumpre a lei, mas pode haver uma melhor. Um período menor costuma resolver.
        </Faixa>
      )}

      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
        <Conta valor={String(contas.turnos)}>
          {contas.turnos === 1 ? 'turno' : 'turnos'} de {plural(contas.pessoas, 'pessoa', 'pessoas')}
        </Conta>
        {/* Sempre 0: a escala que a régua da lei não aceita nem chega aqui (o servidor a descarta como "erro"). */}
        <Conta valor="0">avisos da lei no que foi montado</Conta>
        <Conta valor={`${contas.cumpridas} de ${contas.obrigatorias}`}>regras obrigatórias da loja cumpridas</Conta>
        <Conta valor={String(contas.semGente)}>{contas.semGente === 1 ? 'turno sem gente' : 'turnos sem gente'}</Conta>
        <Conta valor={horasEscritas(contas.maiorSemana)}>na semana mais cheia de uma pessoa</Conta>
      </dl>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Partes da prévia">
        {PARTES.map((x) => (
          <button
            key={x.chave}
            type="button"
            aria-pressed={parte === x.chave}
            onClick={() => setParte(x.chave)}
            className={cn(
              'inline-flex min-h-10 items-center rounded-md border px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
              parte === x.chave ? 'border-foreground bg-foreground text-background' : `border-input bg-card ${texto2} hover:border-secondary-foreground hover:text-foreground`,
            )}
          >
            {x.rotulo}
          </button>
        ))}
      </div>

      {(parte === 'grade' || parte === 'cobertura') && semanas.length > 1 && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Semana">
          {semanas.map((s, i) => (
            <button
              key={s.rotulo}
              type="button"
              aria-pressed={i === semana}
              onClick={() => setSemana(i)}
              className={cn(
                'inline-flex min-h-9 items-center rounded-md border px-2.5 font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                i === semana ? 'border-foreground bg-secondary font-bold' : 'border-input bg-card',
              )}
            >
              {s.rotulo}
            </button>
          ))}
        </div>
      )}

      {parte === 'grade' && atual && <GradeDaSemana previa={previa} indice={indice} semana={atual.dias} rotulo={atual.rotulo} />}

      {parte === 'cobertura' && atual && (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {atual.dias
            .filter((d): d is string => d !== null)
            .map((d) => {
              const falta = indice.semGente(d);
              const funcoes = coberturaDoDia(previa, indice, d);
              return (
                <li key={d} className="min-w-0 rounded-lg border border-border p-3 text-sm">
                  <p className="font-mono text-xs font-bold">{diaCurto(d)}</p>
                  {previa.fechados.includes(d) && <p className="mt-1 italic">Loja fechada</p>}
                  {funcoes.length === 0 && !previa.fechados.includes(d) && <p className="mt-1">Ninguém escalado.</p>}
                  <ul className="mt-1 space-y-1">
                    {funcoes.map((f) => (
                      <li key={f.funcao} className="break-words">
                        <b>{f.funcao}:</b> {f.nomes.join(', ')}
                      </li>
                    ))}
                  </ul>
                  {falta.map((f) => (
                    <p key={f.nome} className="mt-1">
                      <Selo tom="aviso" quebrar>
                        falta {f.falta} · {f.nome}
                      </Selo>
                    </p>
                  ))}
                </li>
              );
            })}
        </ul>
      )}

      {parte === 'muda' &&
        (muda.length === 0 ? (
          <p className="text-sm">Nada muda: a escala publicada deste período já é esta.</p>
        ) : (
          <div className="space-y-3">
            <p className="max-w-3xl text-sm">
              {previa.haviaEscala
                ? `${plural(muda.length, 'pessoa tem', 'pessoas têm')} dia diferente do que está na escala hoje.`
                : `Ninguém da montagem tinha escala neste período: ${plural(muda.length, 'pessoa recebe', 'pessoas recebem')} escala nova.`}{' '}
              O Regem não avisa cada uma: depois de publicar, esta lista fica pronta para copiar e mandar.
            </p>
            <ListaDeQuemPrecisaSaber lista={muda} perto={previa.haviaEscala ? previa.perto : null} />
          </div>
        ))}

      {parte === 'domingos' && (
        <ul className="space-y-2">
          {domingos(previa, indice, m.de, m.ate).map((x) => (
            <li key={x.d} className="min-w-0 rounded-lg border border-border p-3 text-sm">
              <p className="font-semibold">Domingo {dataCurta(x.d)}</p>
              {x.fechada ? (
                <p className="italic">Loja fechada</p>
              ) : (
                <>
                  <p className="break-words">
                    <b>Folgam:</b> {x.folgam.join(', ') || 'ninguém'}
                  </p>
                  <p className="break-words">
                    <b>Trabalham:</b> {x.trabalham.join(', ') || 'ninguém'}
                  </p>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      {publicando && (
        <DialogoPublicar
          m={m}
          contas={contas}
          aoFechar={() => setPublicando(false)}
          aoReler={() => {
            setPublicando(false);
            aoReler();
          }}
        />
      )}
    </section>
  );
}
