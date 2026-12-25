'use client';

import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { texto2 } from '@/components/ui/lista';
import type { OpcoesDoLeitor, PrecoDaLeitura } from '@/lib/api-leitor';
import type { OpcoesDeVencimentos } from '@/lib/api-vencimentos';
import { Faixa } from '../pecas';
import type { FotoDoPapel } from './fotos';

// LEITOR DE DOCUMENTOS — as etapas de "Guardar um papel" antes e em volta da conferência: as fotos das páginas, lendo, o preço do papel
// grande e que papel é.

/** As páginas já fotografadas, na ordem em que vão. */
export function AsPaginas({ fotos, ocupado, aoTrocar, aoTirar }: { fotos: FotoDoPapel[]; ocupado: boolean; aoTrocar: (pagina: number) => void; aoTirar: (pagina: number) => void }) {
  return (
    <ol className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {fotos.map((f, i) => (
        <li key={f.url} className="flex min-w-0 gap-3 rounded-md border border-border p-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={f.url} alt={`Foto da página ${i + 1}`} className="h-28 w-20 flex-none rounded-sm bg-secondary object-contain" />
          <div className="min-w-0 space-y-1">
            <b className="block text-sm">Página {i + 1}</b>
            <Button type="button" variant="outline" size="sm" disabled={ocupado} aria-label={`Tirar de novo a página ${i + 1}`} onClick={() => aoTrocar(i + 1)}>
              Tirar de novo
            </Button>
            <Button type="button" variant="ghost" size="sm" disabled={ocupado} aria-label={`Tirar da lista a página ${i + 1}`} onClick={() => aoTirar(i + 1)}>
              Tirar da lista
            </Button>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function Lendo() {
  return (
    <div className="space-y-3" aria-busy="true">
      <p role="status">
        <b>Lendo o papel…</b>
      </p>
      <p className="text-sm">
        Vejo que papel é, leio os campos com a página de cada um e leio duas vezes a data que decide o prazo. Papel de muitas páginas leva até um minuto e meio.
      </p>
      <div className="space-y-2" aria-hidden="true">
        <div className="h-4 w-3/4 animate-pulse rounded bg-muted motion-reduce:animate-none" />
        <div className="h-4 w-1/2 animate-pulse rounded bg-muted motion-reduce:animate-none" />
        <div className="h-4 w-2/3 animate-pulse rounded bg-muted motion-reduce:animate-none" />
      </div>
      <p className={`text-sm ${texto2}`}>Nada é guardado antes de você conferir.</p>
    </div>
  );
}

/** O papel grande: quanto custa ler, antes de gastar. */
export function OPreco({
  r,
  escolhidas,
  digitadas,
  erro,
  semLer,
  aoLer,
  aoSemLer,
}: {
  r: PrecoDaLeitura;
  /** As páginas que a pessoa já tinha escolhido ("1-9, 14"): é delas que o preço fala. */
  escolhidas: string;
  /** O que está no campo: as escolhidas, ou as que a pessoa escreveu errado. */
  digitadas: string;
  erro: string | null;
  /** O outro caminho: "Guardar sem ler", "Preencher à mão"… */
  semLer: string;
  aoLer: (q: { paginas?: string; confirmo?: number }) => void;
  aoSemLer: () => void;
}) {
  const id = useId();
  const [paginas, setPaginas] = useState(digitadas);
  const [escolhendo, setEscolhendo] = useState(!r.podeLer || !!digitadas);
  return (
    <div className="space-y-4">
      <Faixa tom="info" titulo={r.paginas === 1 ? 'Este papel tem uma página' : `Este PDF tem ${r.paginas} páginas`}>
        {r.frase}
      </Faixa>
      <div className="flex flex-wrap gap-2">
        {r.podeLer && (
          <Button type="button" className="h-auto min-h-11 whitespace-normal" onClick={() => aoLer({ paginas: escolhidas || undefined, confirmo: r.aLer })}>
            {r.aLer === r.paginas ? `Ler as ${r.paginas} páginas` : r.aLer === 1 ? 'Ler a página escolhida' : `Ler as ${r.aLer} páginas escolhidas`}
          </Button>
        )}
        <Button type="button" variant="outline" aria-expanded={escolhendo} onClick={() => setEscolhendo((v) => !v)}>
          Escolher as páginas
        </Button>
        <Button type="button" variant="outline" onClick={aoSemLer}>
          {semLer}
        </Button>
      </div>
      {escolhendo && (
        <form
          className="space-y-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (paginas.trim()) aoLer({ paginas: paginas.trim() });
          }}
        >
          <Label htmlFor={id}>Que páginas eu leio?</Label>
          <div className="flex flex-wrap gap-2">
            <Input
              id={id}
              className="min-w-0 flex-1 basis-40"
              value={paginas}
              maxLength={80}
              autoComplete="off"
              placeholder="Ex.: 1-9, 14"
              aria-invalid={erro ? true : undefined}
              aria-describedby={erro ? `${id}-erro` : undefined}
              onChange={(e) => setPaginas(e.target.value)}
            />
            <Button type="submit" variant="outline" disabled={!paginas.trim()}>
              Ler só estas
            </Button>
          </div>
          {erro && (
            <p id={`${id}-erro`} role="alert" className="text-sm font-semibold">
              {erro}
            </p>
          )}
          <p className={`text-sm ${texto2}`}>Até {r.ateQuantas > 0 ? `${r.ateQuantas} páginas, eu leio direto. Acima disso, mostro o preço antes.` : `${r.limiteDePaginas} páginas por vez.`}</p>
        </form>
      )}
    </div>
  );
}

const MANDAR = 'mandar:';
export type PapelEscolhido = { tipo: string; mandar: boolean };
export const NENHUM_PAPEL: PapelEscolhido = { tipo: '', mandar: false };

/** "Que papel é este?". Para o gerente, os que ficam com o presidente vêm à parte: ele só manda. */
export function QuePapelE({
  opcoes,
  leitor,
  valor,
  semSaude,
  aoEscolher,
}: {
  opcoes: OpcoesDeVencimentos;
  leitor: OpcoesDoLeitor;
  valor: PapelEscolhido;
  /** O arquivo já está aqui: papel de saúde não entra com arquivo. */
  semSaude: boolean;
  aoEscolher: (p: PapelEscolhido) => void;
}) {
  const id = useId();
  const tipos = opcoes.tipos.filter((t) => !semSaude || t.categoria !== 'saude');
  return (
    <div className="max-w-md space-y-1">
      <Label htmlFor={id}>Que papel é este?</Label>
      <Select
        id={id}
        value={valor.mandar ? `${MANDAR}${valor.tipo}` : valor.tipo}
        onChange={(e) => {
          const v = e.target.value;
          aoEscolher(v.startsWith(MANDAR) ? { tipo: v.slice(MANDAR.length), mandar: true } : { tipo: v, mandar: false });
        }}
      >
        <option value="">Escolha o papel</option>
        {opcoes.categorias.map((c) => {
          const deste = tipos.filter((t) => t.categoria === c.id);
          return deste.length ? (
            <optgroup key={c.id} label={c.nome}>
              {deste.map((t) => (
                <option key={t.tipo} value={t.tipo}>
                  {t.nome}
                </option>
              ))}
            </optgroup>
          ) : null;
        })}
        {leitor.mandaAoPresidente.length > 0 && (
          <optgroup label="Fica com o presidente">
            {leitor.mandaAoPresidente.map((t) => (
              <option key={t.tipo} value={`${MANDAR}${t.tipo}`}>
                {t.nome}
              </option>
            ))}
          </optgroup>
        )}
      </Select>
    </div>
  );
}
