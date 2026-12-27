'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { diaBr, type DataDaGaveta, type Fonte, type Historico, type OndeFica, type ParNaTela, type PassoDoHistorico, type Tom } from '@/lib/prazos-pessoas';
import { cn } from '@/lib/utils';
import { Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Selo, texto2, type Tom as TomDoSelo } from '@/components/ui/lista';

// AS PEÇAS DOS PRAZOS DAS PESSOAS: a faixa e o selo com a cor que o servidor manda (o dourado do "falta o dado" não existe no selo comum),
// as datas com quanto falta, a fonte da regra e o que aconteceu. Nenhuma conta aqui: tudo chega pronto.

const DO_SELO: Record<Exclude<Tom, 'ouro'>, TomDoSelo> = { crit: 'critico', warn: 'aviso', ok: 'ok', info: 'info', neu: 'neutro' };

export function SeloDoPrazo({ tom, children }: { tom: Tom; children: React.ReactNode }) {
  if (tom !== 'ouro')
    return (
      <Selo tom={DO_SELO[tom]} quebrar>
        {children}
      </Selo>
    );
  return (
    <span className="inline-flex max-w-full items-start gap-1.5 whitespace-normal rounded-xl bg-primary/15 px-2.5 py-0.5 text-xs font-bold text-foreground">
      <span className="mt-1 h-2 w-2 flex-none rounded-full bg-primary" aria-hidden="true" />
      {children}
    </span>
  );
}

const COR: Record<Tom, string> = {
  crit: 'border-destructive bg-destructive/10',
  warn: 'border-warn bg-warn/10',
  ok: 'border-ok bg-ok/10',
  info: 'border-info bg-info/10',
  ouro: 'border-primary bg-primary/10',
  neu: 'border-border bg-secondary',
};

/** `aoVivo`: a faixa que aparece depois de um toque é anunciada; a que já estava na tela, não. */
export function Faixa({ tom, titulo, children, aoVivo = false }: { tom: Tom; titulo?: string; children?: React.ReactNode; aoVivo?: boolean }) {
  return (
    <div className={cn('min-w-0 break-words rounded-md border-l-4 p-3 text-sm', COR[tom])} role={aoVivo ? (tom === 'crit' ? 'alert' : 'status') : undefined}>
      {titulo && <b className="block">{titulo}</b>}
      {children}
    </div>
  );
}

/** Um quadro da tela, com o título que o nomeia para o leitor de tela. `nivel`: 4 quando ele fica dentro de uma parte que já tem o seu. */
export function Quadro({ titulo, children, className, nivel = 3 }: { titulo: string; children: React.ReactNode; className?: string; nivel?: 3 | 4 }) {
  const id = useId();
  const Titulo = nivel === 4 ? 'h4' : 'h3';
  return (
    <Card role="region" aria-labelledby={id} className={cn('min-w-0 space-y-3 p-4', className)}>
      <Titulo id={id} className="font-display text-base font-bold">
        {titulo}
      </Titulo>
      {children}
    </Card>
  );
}

export function ListaDeDatas({ datas }: { datas: readonly DataDaGaveta[] }) {
  return (
    <ul className="divide-y divide-border">
      {datas.map((d) => (
        <li key={`${d.nome}-${d.dia}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 first:pt-0 last:pb-0">
          <span className="min-w-0 flex-1 basis-52">
            <span className="block break-words font-semibold">{d.nome}</span>
            {d.nota && <span className={`block break-words text-sm ${texto2}`}>{d.nota}</span>}
          </span>
          <span className="flex flex-wrap items-center gap-2">
            <b className="whitespace-nowrap font-mono text-sm">{diaBr(d.dia)}</b>
            <SeloDoPrazo tom={d.tom ?? 'neu'}>{d.quando}</SeloDoPrazo>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function ListaDePares({ pares }: { pares: readonly ParNaTela[] }) {
  return (
    <Pares>
      {pares.map((p) => (
        <Par key={p.nome} rotulo={p.nome}>
          <span className="block break-words">{p.valor}</span>
          {p.nota && <span className={`block break-words text-xs ${texto2}`}>{p.nota}</span>}
        </Par>
      ))}
    </Pares>
  );
}

/** O endereço da fonte só abre se for uma página da internet: o texto vem do servidor, e a tela não confia nele para montar um link. */
const ehPagina = (url: string): boolean => /^https?:\/\//i.test(url);

export function Fontes({ fontes }: { fontes: readonly Fonte[] }) {
  if (!fontes.length) return null;
  return (
    <Secao titulo="De onde vem a regra">
      <ul className="space-y-2 text-sm">
        {fontes.map((f) => (
          <li key={f.nome} className="break-words">
            {ehPagina(f.url) ? (
              <a href={f.url} target="_blank" rel="noopener noreferrer" className="inline-block min-h-6 underline">
                {f.nome}
                <span className="sr-only"> (abre em outra aba)</span>
              </a>
            ) : (
              f.nome
            )}
            <span className={`block text-xs ${texto2}`}>Lida em {diaBr(f.lidaEm)}</span>
          </li>
        ))}
      </ul>
    </Secao>
  );
}

/** O que aconteceu, do mais novo ao mais antigo. "Desfazer" só no que o servidor deixa. */
export function OQueAconteceu({ historico, aoDesfazer }: { historico: Historico; aoDesfazer?: (p: PassoDoHistorico) => void }) {
  if (!historico.itens.length) return null;
  return (
    <Secao titulo="O que aconteceu">
      <ol className="space-y-2 text-sm">
        {historico.itens.map((p) => (
          <li key={p.id} className="flex flex-wrap items-start justify-between gap-2 border-l-2 border-border pl-3">
            <span className="min-w-0 flex-1 basis-52">
              <span className="block break-words">{p.texto}</span>
              <span className={`block break-words text-xs ${texto2}`}>{[p.quem, p.quando].filter(Boolean).join(' · ')}</span>
            </span>
            {p.podeDesfazer && aoDesfazer && (
              <Button type="button" variant="outline" size="sm" aria-label={`Desfazer: ${p.texto}`} onClick={() => aoDesfazer(p)}>
                Desfazer
              </Button>
            )}
          </li>
        ))}
      </ol>
      {historico.total > historico.itens.length && (
        <p className={`text-xs ${texto2}`}>
          Os {historico.itens.length} últimos de {historico.total}. O resto fica na Auditoria.
        </p>
      )}
    </Secao>
  );
}

/** O alto de uma tela de dentro de Prazos: o caminho, o botão de voltar e o que ela faz. O foco vai ao caminho quando ela abre. */
export function TopoDeDentro({ caminho, voltar, aoVoltar, children }: { caminho: string; voltar: string; aoVoltar: () => void; children?: React.ReactNode }) {
  const titulo = useRef<HTMLHeadingElement>(null);
  useEffect(() => titulo.current?.focus(), []);
  return (
    <div className="space-y-2">
      <Button type="button" variant="outline" size="sm" className="h-auto min-h-11 whitespace-normal" onClick={aoVoltar}>
        <ArrowLeft className="mr-1.5 h-4 w-4 flex-none" aria-hidden="true" />
        {voltar}
      </Button>
      <h2 ref={titulo} tabIndex={-1} className="break-words font-display text-lg font-bold focus:outline-none">
        {caminho}
      </h2>
      {children && <p className={`max-w-3xl break-words text-sm ${texto2}`}>{children}</p>}
    </div>
  );
}

/** Um link para outra tela do Regem, pelo caminho do menu. */
export function LinkDoRegem({ onde, children }: { onde: OndeFica; children?: React.ReactNode }) {
  return (
    <Link href={onde.rota} className="inline-block min-h-6 break-words font-semibold underline">
      {children ?? onde.texto}
    </Link>
  );
}

/** O dia de hoje na loja só existe depois de a tela montar: nada de data no primeiro desenho. */
export function useDepoisDeMontar(): boolean {
  const [pronto, setPronto] = useState(false);
  useEffect(() => setPronto(true), []);
  return pronto;
}
