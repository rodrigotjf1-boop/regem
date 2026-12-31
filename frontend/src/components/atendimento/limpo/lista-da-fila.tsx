'use client';

import { Button } from '@/components/ui/button';
import type { CasoDaFila } from '@/lib/atendimento';
import type { AbaDaFila, VistaDaFila } from './filtros';
import { LinhaDoCaso } from './linha-do-caso';

function Recado({ titulo, children, acao }: { titulo: string; children?: React.ReactNode; acao?: { nome: string; aoTocar: () => void } }) {
  return (
    <div role="status" className="px-5 py-10 text-center text-sm">
      <p className="font-semibold">{titulo}</p>
      {children && <p className="mt-0.5 text-secondary-foreground">{children}</p>}
      {acao && (
        <Button type="button" variant="outline" className="mt-3" onClick={acao.aoTocar}>
          {acao.nome}
        </Button>
      )}
    </div>
  );
}

/** Os casos da vista de agora, na ordem escolhida — ou por que não há nenhum. Falha de leitura nunca vira "ninguém esperando" (V37). */
export function ListaDaFila({
  vista,
  aba,
  casos,
  lida,
  erro,
  quantosNaBase,
  filtrando,
  agora,
  eu,
  aberto,
  comRascunho,
  aoAbrir,
  aoReler,
  aoLimpar,
}: {
  vista: VistaDaFila;
  aba: AbaDaFila;
  casos: CasoDaFila[];
  lida: boolean;
  erro: boolean;
  quantosNaBase: number;
  /** Há busca ou filtro ligado. */
  filtrando: boolean;
  agora: number | null;
  eu: string | null;
  aberto: string | null;
  comRascunho: ReadonlySet<string>;
  aoAbrir: (id: string) => void;
  aoReler: () => void;
  aoLimpar: () => void;
}) {
  const resolvidos = vista === 'resolvidos';
  if (erro && !quantosNaBase) {
    return (
      <Recado titulo={resolvidos ? 'Não consegui ler os resolvidos de hoje.' : 'Não consegui ler a fila agora.'} acao={{ nome: 'Tentar agora', aoTocar: aoReler }}>
        {resolvidos ? 'Eles continuam guardados.' : 'Os casos continuam guardados. Tento de novo em instantes.'}
      </Recado>
    );
  }
  if (!lida) return <Recado titulo="Carregando…" />;
  if (!casos.length) {
    if (filtrando && quantosNaBase) return <Recado titulo="Nenhum caso com este filtro." acao={{ nome: 'Ver fila completa', aoTocar: aoLimpar }} />;
    if (resolvidos) return <Recado titulo="Nenhum caso resolvido hoje ainda." />;
    if (quantosNaBase && aba === 'comigo') return <Recado titulo="Nenhum caso com você.">Assuma um caso em &quot;Abertos&quot;, ou responda ao cliente: o caso passa a ser seu.</Recado>;
    if (quantosNaBase) return <Recado titulo="Nenhum caso aguardando o cliente." />;
    return <Recado titulo="Ninguém esperando.">Quando alguém precisar de uma pessoa, o caso aparece aqui e o sino toca.</Recado>;
  }
  return (
    <>
      {/* Na fila, o aviso da leitura que falhou está no alto da tela. */}
      {erro && vista !== 'fila' && (
        <p role="status" className="px-5 pt-2 text-xs text-destructive">
          Não consegui atualizar agora; mostrando a última leitura.
        </p>
      )}
      <ul aria-labelledby="titulo-fila">
        {casos.map((c) => (
          <LinhaDoCaso key={`linha-${c.id}`} caso={c} agora={agora} eu={eu} aberto={aberto === c.id} rascunho={comRascunho.has(c.id)} aoAbrir={aoAbrir} />
        ))}
      </ul>
    </>
  );
}
