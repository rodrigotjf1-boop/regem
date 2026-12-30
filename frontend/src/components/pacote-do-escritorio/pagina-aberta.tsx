'use client';

import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { quandoFoi, TOM_DA_FAIXA, type PaginaDoEscritorio } from '@/lib/pacote-contador';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { tamanhoDoArquivo } from '@/components/vencimentos/partes';
import { MandarDeVolta, type AcoesDeVolta } from './mandar-de-volta';
import { Mudancas } from './mudancas';

// A PARTE DE CADA PESSOA DO ESCRITÓRIO (protótipo `mockups/regem-pacote-do-contador.html`, "A página do contador"): os arquivos, o que a loja avisou, o "Recebi" e o "Falta
// uma coisa", e as guias que voltam. A mesma peça na página que ela abre com o código e no "Ver como o contador vê" do presidente, que não baixa nem confirma: sem `acoes`, nenhum botão existe.

export interface AcoesDaPagina {
  /** O que está em andamento: o id de um arquivo, "tudo", "recebi", "mandar" ou "ler". */
  ocupado: string | null;
  aoBaixar: (id: string) => void;
  aoBaixarTudo: () => void;
  aoConfirmar: () => void;
  aoPerguntar: () => void;
  /** A resposta da loja aparece aqui, sem recarregar: recarregar pediria outro código. */
  aoLer: () => void;
  deVolta: AcoesDeVolta;
}

const TITULO = 'font-display text-lg font-bold';

export function PaginaAberta({ pagina, acoes }: { pagina: PaginaDoEscritorio; acoes?: AcoesDaPagina }) {
  const hoje = hojeNaLoja();
  const { faixas, correcoes, arquivos, avisos, naoVao, recibo, perguntas } = pagina;
  const comFalta = pagina.partes.filter((p) => p.faltas.length > 0);
  const ocupado = acoes?.ocupado ?? null;
  return (
    <div className="space-y-6">
      {faixas.length > 0 && (
        <div className="space-y-2">
          {faixas.map((f) => (
            <Faixa key={f.titulo} tom={TOM_DA_FAIXA[f.tom]} titulo={f.titulo}>
              {f.texto}
            </Faixa>
          ))}
        </div>
      )}
      {correcoes.map((c) => (
        <section key={c.numero} aria-labelledby={`pacote-correcao-${c.numero}`} className="space-y-2">
          <h2 id={`pacote-correcao-${c.numero}`} className={TITULO}>
            {correcoes.length > 1 ? `Correção ${c.numero}` : 'A correção'}
          </h2>
          <p className={`break-words text-sm ${texto2}`}>
            Mandada em {quandoFoi(c.em, hoje)}.{c.confirmouEm ? ` Você confirmou em ${quandoFoi(c.confirmouEm, hoje)}.` : ''}
          </p>
          <Mudancas linhas={c.linhas} />
        </section>
      ))}
      <section aria-labelledby="pacote-arquivos" className="space-y-3">
        <h2 id="pacote-arquivos" className={TITULO}>
          Arquivos <span className={`font-mono text-sm ${texto2}`}>{arquivos.length}</span>
        </h2>
        <ul className="divide-y divide-border rounded-lg border border-border bg-card">
          {arquivos.map((a) => {
            const { id } = a;
            return (
              <li key={id ?? `${a.parte} ${a.nome}`} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 p-3 text-sm">
                <span className="min-w-0 flex-1 basis-56">
                  <b className="block break-words font-semibold">{a.parte}</b>
                  <span className="block break-words font-mono">{a.nome}</span>
                  <span className={`block break-words text-xs ${texto2}`}>{[a.detalhe, a.bytes !== null && tamanhoDoArquivo(a.bytes)].filter(Boolean).join(' · ')}</span>
                  {a.refeitoEm && <span className={`block break-words text-xs ${texto2}`}>Feito de novo em {quandoFoi(a.refeitoEm, hoje)}</span>}
                </span>
                {acoes && id && (
                  <Button type="button" size="sm" variant="outline" aria-label={`Baixar ${a.nome}`} disabled={!!ocupado} onClick={() => acoes.aoBaixar(id)}>
                    {ocupado === id ? 'Baixando…' : 'Baixar'}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
        {acoes && (
          <div className="flex flex-wrap gap-2">
            {recibo.rotulo && (
              <Button type="button" className={BOTAO_DO_PE} disabled={!!ocupado} onClick={acoes.aoConfirmar}>
                {ocupado === 'recebi' ? 'Um instante…' : recibo.rotulo}
              </Button>
            )}
            {arquivos.length > 0 && (
              <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={!!ocupado} onClick={acoes.aoBaixarTudo}>
                {ocupado === 'tudo' ? 'Baixando…' : 'Baixar tudo'}
              </Button>
            )}
            <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={!!ocupado} onClick={acoes.aoPerguntar}>
              Falta uma coisa
            </Button>
          </div>
        )}
      </section>
      {(perguntas.length > 0 || comFalta.length > 0 || avisos.length > 0 || naoVao) && (
        <section aria-labelledby="pacote-avisos" className="space-y-3">
          <h2 id="pacote-avisos" className={TITULO}>
            O que a loja avisou
          </h2>
          {perguntas.map((p) => (
            <div key={p.em} className="min-w-0 space-y-1 rounded-md border border-border bg-card p-3 text-sm">
              <p className={`break-words text-xs font-bold ${texto2}`}>Você perguntou em {quandoFoi(p.em, hoje)}</p>
              <p className="whitespace-pre-line break-words">{p.texto}</p>
              {p.resposta ? (
                <p className="whitespace-pre-line break-words">
                  <b className="font-semibold">A loja respondeu:</b> {p.resposta}
                </p>
              ) : (
                <p className={`break-words text-xs ${texto2}`}>A loja ainda não respondeu.</p>
              )}
            </div>
          ))}
          {acoes && perguntas.some((p) => !p.resposta) && (
            <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} disabled={!!ocupado} onClick={acoes.aoLer}>
              {ocupado === 'ler' ? 'Um instante…' : 'Ver se a loja respondeu'}
            </Button>
          )}
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {comFalta.map((p) => (
              <li key={p.id} className="break-words">
                <b className="font-semibold">{p.nome}.</b> {p.faltas.join('. ')}.
              </li>
            ))}
            {avisos.map((x) => (
              <li key={x} className="break-words">
                {x}
              </li>
            ))}
            {naoVao && <li className="break-words">{naoVao}</li>}
          </ul>
        </section>
      )}
      {pagina.deVolta && <MandarDeVolta d={pagina.deVolta} hoje={hoje} acoes={acoes?.deVolta} ocupado={ocupado} titulo={TITULO} />}
    </div>
  );
}
