'use client';

import { useState } from 'react';
import { Lock } from 'lucide-react';
import { apiGorjeta } from '@/lib/api-gorjeta';
import type { ApiError } from '@/lib/api';
import type { GorjetaGravada, GorjetaNaTela, LinhaDaDivisao, LinhaDoQueEntrou, LojaNaTela, OQueEntrou as OQueEntrouNoMes, ParaConferir as Conferencia } from '@/lib/gorjeta';
import { diaBr, reais, type OndeFica, type Tom } from '@/lib/prazos-pessoas';
import { cn } from '@/lib/utils';
import { Historico } from '@/components/financeiro/contas/pecas';
import { Faixa, LinkDoRegem, Quadro } from '@/components/prazos-pessoas/pecas';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Button } from '@/components/ui/button';
import { ListaDados, NomeComApoio, texto2, type Coluna } from '@/components/ui/lista';

// O MÊS DE UMA LOJA NA TELA (protótipo, aba "Gorjeta"): o que entrou, o que falta conferir, a parte de cada um e o que mudou depois de fechar.
// Nenhuma conta aqui: as partes, as horas e os motivos chegam prontos. Quem não vê valores recebe as horas e os pontos, e mais nada.

export const BOTAO = 'h-auto min-h-11 whitespace-normal';
const PEQUENO = 'h-auto min-h-10 whitespace-normal';

/** O nome e o detalhe de um lado, o valor do outro. O sinal e o número não se separam (ERR-2029). */
function LinhaDeValor({ l, forte = false }: { l: LinhaDoQueEntrou; forte?: boolean }) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-2 first:pt-0 last:pb-0">
      <span className="min-w-0 flex-1 basis-44">
        <span className={cn('block break-words', forte ? 'font-bold' : 'font-semibold')}>{l.nome}</span>
        <span className={`block break-words ${texto2}`}>{l.detalhe}</span>
      </span>
      <span className={cn('whitespace-nowrap font-mono', forte && 'font-bold')}>{reais(l.centavos)}</span>
    </li>
  );
}

export function OQueEntrou({ e }: { e: OQueEntrouNoMes }) {
  return (
    <Quadro titulo="O que entrou">
      <ul className="divide-y divide-border text-sm">
        {e.formas.map((f, i) => (
          <LinhaDeValor key={`${i}-${f.nome}`} l={f} />
        ))}
        <LinhaDeValor l={e.total} forte />
        {e.fica && <LinhaDeValor l={e.fica} />}
        {e.dividir && <LinhaDeValor l={e.dividir} forte />}
      </ul>
    </Quadro>
  );
}

// ─── Para conferir ──────────────────────────────────────────────────────────

const NESTA_PAGINA = '/prazos-pessoas?parte=sindicato';
/** O que se resolve mudando a regra ou os pontos, na gaveta desta mesma parte. */
const NA_REGRA: readonly Conferencia['chave'][] = ['reter', 'pontos', 'ninguem'];
const COR: Partial<Record<Conferencia['chave'], Tom>> = { folha: 'ouro', imposto: 'info' };

function Onde({ onde, aoVerSindicato }: { onde: OndeFica; aoVerSindicato: () => void }) {
  if (onde.rota !== NESTA_PAGINA) return <LinkDoRegem onde={onde} />;
  return (
    <button type="button" className="inline-block min-h-6 break-words text-left font-semibold underline" onClick={aoVerSindicato}>
      {onde.texto}
    </button>
  );
}

export function ParaConferir({
  loja,
  pagina,
  ocupada,
  aoDeixarDeFora,
  aoMudarARegra,
  aoPerguntar,
  aoVerSindicato,
  aoGravar,
  aoMudou,
}: {
  loja: LojaNaTela;
  pagina: GorjetaNaTela;
  ocupada: boolean;
  aoDeixarDeFora: (id: string) => void;
  aoMudarARegra: () => void;
  aoPerguntar: () => void;
  aoVerSindicato: () => void;
  aoGravar: (r: GorjetaGravada) => void;
  aoMudou: (e: ApiError) => boolean;
}) {
  const envio = useEnvio();
  const f = loja.fechamento;
  const foiParaAFolha = f?.folha?.foi ? f.folha : null;
  if (!loja.conferir.length && !foiParaAFolha) return null;
  const responder = (foi: boolean) => f && void envio.mandar({ id: f.id, foi }, (pedido) => apiGorjeta.folha(f.id, { foi, pedido }), aoGravar, aoMudou);
  const parado = ocupada || envio.enviando;

  const botoes = (i: Conferencia) => (
    <>
      {pagina.ehPresidente && NA_REGRA.includes(i.chave) && (
        <Button type="button" variant="outline" size="sm" className={PEQUENO} disabled={parado} onClick={aoMudarARegra}>
          Mudar a regra
        </Button>
      )}
      {i.podeFicarFora && i.pessoaId && (
        <Button type="button" variant="outline" size="sm" className={PEQUENO} disabled={parado} onClick={() => aoDeixarDeFora(i.pessoaId!)}>
          Deixar de fora neste mês
        </Button>
      )}
      {i.chave === 'folha' && (
        <>
          <Button type="button" size="sm" className={PEQUENO} disabled={parado} onClick={() => responder(true)}>
            Foi para a folha
          </Button>
          {!f?.folha && (
            <Button type="button" variant="outline" size="sm" className={PEQUENO} disabled={parado} onClick={() => responder(false)}>
              Ainda não foi
            </Button>
          )}
          {pagina.comRecado && (
            <Button type="button" variant="outline" size="sm" className={PEQUENO} disabled={parado} onClick={aoPerguntar}>
              Perguntar à contabilidade
            </Button>
          )}
        </>
      )}
    </>
  );

  return (
    <Quadro titulo="Para conferir">
      {loja.conferir.map((i) => (
        <Faixa key={`${i.chave}-${i.pessoaId ?? ''}`} tom={COR[i.chave] ?? 'warn'} titulo={i.titulo}>
          <p>{i.texto}</p>
          {i.onde && (
            <p className="mt-1">
              <Onde onde={i.onde} aoVerSindicato={aoVerSindicato} />
            </p>
          )}
          {i.fonte && (
            <p className={`mt-1 text-xs ${texto2}`}>
              <a href={i.fonte.url} target="_blank" rel="noopener noreferrer" className="underline">
                {i.fonte.nome}
                <span className="sr-only"> (abre em outra aba)</span>
              </a>
              , lida em {diaBr(i.fonte.lidaEm)}
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-2 empty:hidden">{botoes(i)}</div>
        </Faixa>
      ))}
      {foiParaAFolha && (
        <Faixa tom="ok" titulo="A gorjeta foi para a folha">
          <p>{foiParaAFolha.texto}</p>
          <Button type="button" variant="outline" size="sm" className={cn(PEQUENO, 'mt-2')} disabled={parado} onClick={() => responder(false)}>
            Corrigir: ainda não foi
          </Button>
        </Faixa>
      )}
      {envio.erro && (
        <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2 text-sm">
          {envio.erro}
        </p>
      )}
    </Quadro>
  );
}

// ─── A parte de cada um ────────────────────────────────────────────────────────

/** A regra que a conta usa, e o caminho para mudá-la. No mês fechado, mudar vale só dos próximos em diante. */
export function ComoSeDivide({ loja, ehPresidente, ocupada, aoMudar }: { loja: LojaNaTela; ehPresidente: boolean; ocupada: boolean; aoMudar: () => void }) {
  if (!loja.regra && !ehPresidente) return null;
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 text-sm">
      <p className="min-w-0 flex-1 basis-64 break-words">
        <b className="block">{loja.regra ? loja.regra.texto : 'Falta dizer como a gorjeta se divide'}</b>
        <span className={texto2}>{loja.regra ? loja.regra.detalhe : 'Sem a regra, o Regem só soma o que entrou.'}</span>
      </p>
      {ehPresidente && (
        <Button type="button" variant="outline" className={BOTAO} disabled={ocupada} onClick={aoMudar}>
          {!loja.regra ? 'Dizer como dividir' : loja.fechamento ? 'Mudar para os próximos meses' : 'Mudar a regra'}
        </Button>
      )}
    </div>
  );
}

const Falta = ({ children }: { children: React.ReactNode }) => <span className={`text-sm ${texto2}`}>{children}</span>;

function colunasDe(porHoras: boolean, comValores: boolean): Coluna<LinhaDaDivisao>[] {
  return [
    {
      titulo: 'Pessoa',
      classe: 'min-w-56',
      celula: (p) => (
        <>
          <NomeComApoio nome={p.nome} apoio={p.funcao} />
          {p.nota && <span className="block break-words text-xs font-semibold">{p.nota}</span>}
        </>
      ),
    },
    ...(porHoras
      ? [
          { titulo: 'Pontos', celula: (p: LinhaDaDivisao) => (p.pontos === null ? <Falta>Falta dizer</Falta> : <span className="font-mono">{p.pontos}</span>) },
          { titulo: 'Horas no mês', celula: (p: LinhaDaDivisao) => (p.horas === null ? <Falta>Faltam</Falta> : <span className="whitespace-nowrap font-mono">{p.horas}</span>) },
        ]
      : []),
    {
      titulo: 'Parte',
      celula: (p) =>
        !comValores ? (
          <span className={`inline-flex items-center gap-1.5 text-sm ${texto2}`}>
            <Lock className="h-3.5 w-3.5 flex-none" aria-hidden="true" />
            Só o presidente
          </span>
        ) : p.centavos === null ? (
          <Falta>Ainda não saiu</Falta>
        ) : (
          <b className="whitespace-nowrap font-mono">{reais(p.centavos)}</b>
        ),
    },
  ];
}

export function AParteDeCadaUm({
  loja,
  pagina,
  ocupada,
  aoMudarARegra,
  aoIncluir,
  children,
}: {
  loja: LojaNaTela;
  pagina: GorjetaNaTela;
  ocupada: boolean;
  aoMudarARegra: () => void;
  aoIncluir: (id: string) => void;
  /** Os botões do mês, embaixo da lista. */
  children: React.ReactNode;
}) {
  const d = loja.divisao;
  if (!d) return null;
  return (
    <section aria-labelledby="gorjeta-partes" className="space-y-3">
      <h3 id="gorjeta-partes" className="font-display text-base font-bold">
        A parte de cada um
      </h3>
      <ComoSeDivide loja={loja} ehPresidente={pagina.ehPresidente} ocupada={ocupada} aoMudar={aoMudarARegra} />
      {d.linhas.length > 0 && (
        <ListaDados
          legenda={`A divisão da gorjeta de ${pagina.nomeDoMes.toLocaleLowerCase('pt-BR')}, ${loja.nome}`}
          linhas={d.linhas}
          chave={(p) => p.id}
          nome={(p) => p.nome}
          colunas={colunasDe(d.porHoras, pagina.comValores)}
        />
      )}
      {d.linhas.length > 0 && <p className={`break-words text-sm ${texto2}`}>{d.pe}</p>}
      {d.fora.length > 0 && (
        <div className="space-y-2 text-sm">
          <h4 className="font-bold">Quem não entra na divisão</h4>
          <ul className="space-y-2">
            {d.fora.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 border-l-2 border-border pl-3">
                <span className="min-w-0 flex-1 basis-52 break-words">
                  <b>{p.nome}</b>, {p.funcao}
                  <span className={`block ${texto2}`}>
                    {p.porque}.{p.soPresidente ? ' Só você vê esta linha.' : ''}
                  </span>
                </span>
                {p.porEscolha && pagina.ehPresidente && !loja.fechamento && (
                  <Button type="button" variant="outline" size="sm" className={PEQUENO} disabled={ocupada} aria-label={`Voltar a incluir: ${p.nome}`} onClick={() => aoIncluir(p.id)}>
                    Voltar a incluir
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {children}
    </section>
  );
}

/** "Conferi as horas e os pontos": o gerente diz, e o presidente vê quem disse e se mudou depois. */
export function ConferenciaDaGerencia({
  loja,
  pagina,
  ocupada,
  aoGravar,
  aoMudou,
}: {
  loja: LojaNaTela;
  pagina: GorjetaNaTela;
  ocupada: boolean;
  aoGravar: (r: GorjetaGravada) => void;
  aoMudou: (e: ApiError) => boolean;
}) {
  const envio = useEnvio();
  const c = loja.conferencia;
  if (!c) return null;
  const falta = c.pode && (!c.feita || c.feita.mudou);
  if (!c.feita && !falta) return null;
  const corpo = { loja: loja.id, mes: pagina.mes, versao: c.versao };
  return (
    <div className="space-y-2 text-sm">
      {c.feita && (
        <Faixa tom={c.feita.mudou ? 'warn' : 'ok'} titulo={`${c.feita.texto}.`}>
          {c.feita.mudou && <p>Alguma hora ou algum ponto mudou depois disso.</p>}
        </Faixa>
      )}
      {falta && (
        <Button type="button" className={BOTAO} disabled={ocupada || envio.enviando} onClick={() => void envio.mandar(corpo, (pedido) => apiGorjeta.conferi({ ...corpo, pedido }), aoGravar, aoMudou)}>
          {envio.enviando ? 'Um instante…' : 'Conferi as horas e os pontos'}
        </Button>
      )}
      {envio.erro && (
        <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
          {envio.erro}
        </p>
      )}
    </div>
  );
}

// ─── Depois ─────────────────────────────────────────────────────────────

/** O mês fechado não se mexe: a venda e o ponto corrigidos depois aparecem aqui, e quem decide reabrir é o presidente. */
export function MudouDepois({ mudou, ehPresidente }: { mudou: readonly string[]; ehPresidente: boolean }) {
  if (!mudou.length) return null;
  return (
    <Faixa tom="warn" titulo="Mudou depois de fechar">
      <ul className="list-disc space-y-1 pl-5">
        {mudou.map((x) => (
          <li key={x} className="break-words">
            {x}
          </li>
        ))}
      </ul>
      <p className="mt-2">O mês fechado continua como estava. {ehPresidente ? 'Se quiser refazer a conta, reabra o mês.' : 'Quem reabre é o presidente.'}</p>
    </Faixa>
  );
}

const DE_COMECO = 5;
export function OQueAconteceuNoMes({ loja }: { loja: LojaNaTela }) {
  const [tudo, setTudo] = useState(false);
  const h = loja.historico;
  if (!h.length) return null;
  return (
    <Quadro titulo="O que aconteceu">
      <Historico itens={tudo ? h : h.slice(0, DE_COMECO)} />
      {h.length > DE_COMECO && (
        <Button type="button" variant="outline" size="sm" className={PEQUENO} aria-expanded={tudo} onClick={() => setTudo((v) => !v)}>
          {tudo ? 'Mostrar menos' : 'Mostrar tudo'}
        </Button>
      )}
    </Quadro>
  );
}
