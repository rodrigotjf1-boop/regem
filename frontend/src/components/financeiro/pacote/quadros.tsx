'use client';

import { hojeNaLoja } from '@/lib/hoje-na-loja';
import {
  DO_QUE_CUIDA,
  emLista,
  larguraDaBarra,
  quandoFoi,
  quantos,
  TOM_DA_FAIXA,
  type ASoma,
  type FaixaDoMes,
  type LinhaDaSoma,
  type MesDoPresidente,
  type Pergunta,
  type PessoaNoMandado,
  type Valor,
} from '@/lib/pacote-contador';
import { emReais } from '@/lib/contas-a-pagar';
import { Button } from '@/components/ui/button';
import { Selo, texto2, type Tom } from '@/components/ui/lista';
import { Bloco } from '@/components/conciliacao/quadro';
import { BOTAO_DO_PE, Faixa } from '../contas/pecas';

// OS QUADROS DO MÊS (protótipo `mockups/regem-pacote-do-contador.html`, "O pacote do mês"): o que falta ou o que já foi, a soma que confere a venda com a nota e com o
// recebimento, a venda por canal e, depois do envio, em que pé está cada pessoa do escritório. As contas e as frases vêm do servidor.

/** "Notas de compra. Loja Centro: 1 nota só com o resumo." */
export function OQueFalta({ lista }: { lista: FaixaDoMes['lista'] }) {
  return (
    <ul className="mt-1 list-disc space-y-0.5 pl-5">
      {lista.map((x) => (
        <li key={x.parte} className="break-words">
          <b className="font-semibold">{x.nome}.</b> {x.texto}.
        </li>
      ))}
    </ul>
  );
}

export function AsFaixas({ faixas }: { faixas: readonly FaixaDoMes[] }) {
  return faixas.map((f) => (
    <Faixa key={f.titulo} tom={TOM_DA_FAIXA[f.tom]} titulo={f.titulo}>
      {f.lista.length > 0 && <OQueFalta lista={f.lista} />}
      {f.texto && <p className={f.lista.length ? 'mt-1' : ''}>{f.texto}</p>}
    </Faixa>
  ));
}

// ─────────────────────────────── a soma bate? ───────────────────────────────

const deQuanto = (centavos: number): string => `${emReais(Math.abs(centavos))} a ${centavos < 0 ? 'menos' : 'mais'}`;
const vendas = (v: Valor): string => quantos(v.quantos, 'venda', 'vendas');

function LinhaDaConta({ rotulo, centavos, apoio, children }: { rotulo: string; centavos: number; apoio: string; children?: React.ReactNode }) {
  return (
    <li className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-border pb-2 last:border-b-0 last:pb-0">
      <span className="min-w-0 break-words">
        {rotulo}
        <span className={`block text-xs ${texto2}`}>{apoio}</span>
      </span>
      <span className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-1">
        {children}
        <span className="whitespace-nowrap font-mono font-semibold">{emReais(centavos)}</span>
      </span>
    </li>
  );
}

export function ASomaBate({ soma, aoVerSemNota }: { soma: ASoma; aoVerSemNota: () => void }) {
  const { venda, notas, semNota, formas, notaBate, diferencaDaNota, taxaDeServico } = soma;
  return (
    <Bloco titulo="A soma bate?">
      <ul className="space-y-2 text-sm">
        <LinhaDaConta rotulo="Venda no Regem" centavos={venda.centavos} apoio={vendas(venda)} />
        {notas && <LinhaDaConta rotulo="Notas autorizadas" centavos={notas.centavos} apoio={quantos(notas.quantos, 'nota', 'notas')} />}
        {semNota && semNota.quantos > 0 && (
          <LinhaDaConta rotulo="Vendas sem nota" centavos={semNota.centavos} apoio={vendas(semNota)}>
            <Button type="button" size="sm" variant="outline" aria-label="Ver quais vendas estão sem nota" onClick={aoVerSemNota}>
              Ver quais
            </Button>
          </LinhaDaConta>
        )}
        {notaBate === false && (
          <LinhaDaConta rotulo="As notas e a venda não batem" centavos={Math.abs(diferencaDaNota ?? 0)} apoio={(diferencaDaNota ?? 0) < 0 ? 'A menos nas notas' : 'A mais nas notas'}>
            <Selo tom="aviso">Não bate</Selo>
          </LinhaDaConta>
        )}
        <LinhaDaConta rotulo="Formas de pagamento" centavos={formas.centavos} apoio={formas.bate ? 'Bate com a venda' : `Não bate com a venda: ${deQuanto(formas.diferenca)}`}>
          <Selo tom={formas.bate ? 'ok' : 'aviso'}>{formas.bate ? 'Bate' : 'Não bate'}</Selo>
        </LinhaDaConta>
      </ul>
      {!notas && <p className={`break-words text-xs ${texto2}`}>A emissão de notas não está ligada, e não há com o que comparar a venda.</p>}
      {taxaDeServico > 0 && <p className={`break-words text-xs ${texto2}`}>A taxa de serviço, de {emReais(taxaDeServico)}, vai em linha à parte.</p>}
    </Bloco>
  );
}

/** "6 vendas · 4 sem nota, R$ 157,00 · recebido: R$ 33,00 a menos" */
const doCanal = (c: LinhaDaSoma, comNota: boolean): string[] => [
  vendas(c.venda),
  ...(comNota && c.semNota.quantos ? [`${quantos(c.semNota.quantos, 'sem nota', 'sem nota')}, ${emReais(c.semNota.centavos)}`] : []),
  ...(c.diferencaDoRecebido ? [`recebido: ${deQuanto(c.diferencaDoRecebido)}`] : []),
];

export function PorCanal({ mes, soma }: { mes: string; soma: ASoma }) {
  const maior = Math.max(0, ...soma.canais.map((c) => c.venda.centavos));
  return (
    <Bloco titulo={`A venda de ${mes}, por canal`}>
      <p className={`break-words text-xs ${texto2}`}>Da empresa inteira, sem a taxa de serviço.</p>
      {soma.canais.length ? (
        <ul className="space-y-4">
          {soma.canais.map((c) => (
            <li key={c.canal} className="min-w-0 space-y-1 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                <span className="min-w-0 break-words font-semibold">{c.nome}</span>
                <span className="ml-auto whitespace-nowrap font-mono">{emReais(c.venda.centavos)}</span>
              </div>
              <div className="h-2 rounded-full bg-secondary" aria-hidden="true">
                <div className="h-2 rounded-full bg-primary" style={{ width: `${larguraDaBarra(c.venda.centavos, maior)}%` }} />
              </div>
              <p className={`flex flex-wrap gap-x-3 text-xs ${texto2}`}>
                {doCanal(c, !!soma.notas).map((t) => (
                  <span key={t} className="min-w-0 break-words">
                    {t}
                  </span>
                ))}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm">Nenhuma venda no mês.</p>
      )}
    </Bloco>
  );
}

// ─────────────────────────────── depois do envio ───────────────────────────────

const emQuePe = (p: PessoaNoMandado): { tom: Tom; texto: string } =>
  p.espera === 'correcao' ? { tom: 'aviso', texto: 'Falta confirmar a correção' } : p.confirmouEm ? { tom: 'ok', texto: 'Confirmou' } : { tom: 'aviso', texto: 'Falta confirmar' };

export function QuemRecebeu({ mandado, chamar, aoMandarLink }: { mandado: NonNullable<MesDoPresidente['mandado']>; chamar: (id: string) => string; aoMandarLink: (pessoaId: string) => void }) {
  const hoje = hojeNaLoja();
  return (
    <Bloco titulo="Quem recebeu">
      {mandado.por && <p className={`break-words text-xs ${texto2}`}>Mandado por {mandado.por}.</p>}
      <ul className="space-y-4 text-sm">
        {mandado.pessoas.map((p) => {
          const pe = emQuePe(p);
          return (
            <li key={p.id} className="min-w-0 space-y-2 border-b border-border pb-4 last:border-b-0 last:pb-0">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <span className="min-w-0 break-words">
                  <b className="font-semibold">{p.nome}</b>, {p.naLista ? DO_QUE_CUIDA[p.cuida] : 'que saiu da lista'}
                </span>
                <Selo tom={pe.tom} quebrar>
                  {pe.texto}
                </Selo>
              </div>
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
                <dt className={`text-xs font-bold ${texto2}`}>Abriu</dt>
                <dd className="break-words">{p.abriu ? `${quantos(p.abriu.vezes, 'vez', 'vezes')}${p.abriu.vezes > 1 ? ', a última' : ''} em ${quandoFoi(p.abriu.em, hoje)}` : 'Ainda não'}</dd>
                <dt className={`text-xs font-bold ${texto2}`}>Recebi</dt>
                <dd className="break-words">{p.confirmouEm ? `Em ${quandoFoi(p.confirmouEm, hoje)}` : 'Ainda não'}</dd>
                <dt className={`text-xs font-bold ${texto2}`}>O link</dt>
                <dd className="break-words">{[p.link.frase, p.link.recado].filter(Boolean).join('. ')}</dd>
              </dl>
              {p.cobrar?.porque && <p className={`break-words text-xs ${texto2}`}>{p.cobrar.porque}</p>}
              {p.outro ? (
                <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} onClick={() => aoMandarLink(p.id)}>
                  Mandar outro link a {chamar(p.id)}
                </Button>
              ) : (
                p.naLista && <p className={`break-words text-xs ${texto2}`}>Outro link só sai depois que {chamar(p.id)} digitar os dois códigos do contato novo.</p>
              )}
            </li>
          );
        })}
      </ul>
      {mandado.faltaMandar.length > 0 && (
        <div className="space-y-3 border-t border-border pt-3 text-sm">
          <p className="break-words">
            <b className="font-semibold">Ainda não recebeu:</b> {emLista(mandado.faltaMandar.map((p) => p.nome))}. O contato foi conferido depois do envio.
          </p>
          {mandado.faltaMandar.map((p) => (
            <Button key={p.id} type="button" size="sm" className={BOTAO_DO_PE} onClick={() => aoMandarLink(p.id)}>
              Mandar a {chamar(p.id)}
            </Button>
          ))}
        </div>
      )}
    </Bloco>
  );
}

export function OQuePerguntou({ perguntas, aoResponder }: { perguntas: readonly Pergunta[]; aoResponder: (id: string) => void }) {
  const hoje = hojeNaLoja();
  return (
    <Bloco titulo="O que o escritório escreveu">
      <ul className="space-y-4 text-sm">
        {perguntas.map((p) => (
          <li key={p.id} className="min-w-0 space-y-2 border-b border-border pb-4 last:border-b-0 last:pb-0">
            <p className={`break-words text-xs ${texto2}`}>
              {p.nome}, em {quandoFoi(p.em, hoje)}
            </p>
            <blockquote className="whitespace-pre-line break-words border-l-2 border-border pl-3">{p.texto}</blockquote>
            {p.resposta ? (
              <div className="min-w-0">
                <p className={`break-words text-xs ${texto2}`}>
                  {[p.respondidaPor ?? 'A loja', p.respondidaEm && `respondeu em ${quandoFoi(p.respondidaEm, hoje)}`].filter(Boolean).join(' ')}
                </p>
                <p className="whitespace-pre-line break-words">{p.resposta}</p>
              </div>
            ) : (
              <Button type="button" size="sm" aria-label={`Responder a ${p.nome}`} onClick={() => aoResponder(p.id)}>
                Responder
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Bloco>
  );
}
