'use client';

import { useState } from 'react';
import { FileText, Paperclip } from 'lucide-react';
import { ACEITA_DE_VOLTA, juntarArquivos, nomeQueCabe, quandoFoi, type DeVolta, type Entregou, type TipoDaVolta } from '@/lib/pacote-contador';
import { cn } from '@/lib/utils';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { Button, buttonVariants } from '@/components/ui/button';
import { Selo, texto2, type Tom } from '@/components/ui/lista';
import { tamanhoDoArquivo } from '@/components/vencimentos/partes';

// "MANDAR AS GUIAS DE VOLTA" (protótipo `mockups/regem-pacote-do-contador.html`, "A página do contador"; PC-11): o imposto, o FGTS e os contracheques voltam pela página que a
// pessoa já abriu com o código. Os arquivos escolhidos ficam só na memória da aba até "Mandar à loja", e o que houve com cada um aparece embaixo. A página diz que chegou, e
// se a loja conferiu ou devolveu; nunca que foi lançado ou pago, porque isso é da loja. Quem confere o arquivo é o servidor, pelo conteúdo.

export interface ParaMandar {
  /** Nulo: quem manda os dois ainda não disse o que é. */
  tipo: TipoDaVolta | null;
  arquivos: File[];
}
export const NADA_PARA_MANDAR: ParaMandar = { tipo: null, arquivos: [] };

export interface AcoesDeVolta {
  escolha: ParaMandar;
  aoEscolher: (e: ParaMandar) => void;
  /** O que houve com o último envio. */
  entregou: Pick<Entregou, 'frase' | 'arquivos'> | null;
  aoMandar: (tipo: TipoDaVolta, arquivos: readonly File[]) => void;
}

const TOM: Record<DeVolta['jaChegou'][number]['situacao'], { tom: Tom; texto: string }> = {
  chegou: { tom: 'info', texto: 'Chegou' },
  conferida: { tom: 'ok', texto: 'Conferida' },
  devolvida: { tom: 'aviso', texto: 'Devolvida' },
};

function UmArquivo({ nome, frase, children }: { nome: string; frase: string; children?: React.ReactNode }) {
  return (
    <li className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 p-3 text-sm">
      <span className="flex min-w-0 flex-1 basis-56 items-start gap-2">
        <FileText className="mt-0.5 h-4 w-4 flex-none" aria-hidden="true" />
        <span className="min-w-0">
          <span title={nome} className="block font-semibold [overflow-wrap:anywhere]">
            {nomeQueCabe(nome)}
          </span>
          <span className={`block break-words text-xs ${texto2}`}>{frase}</span>
        </span>
      </span>
      {children}
    </li>
  );
}

function Enviar({ d, a, ocupado, mandando }: { d: DeVolta; a: AcoesDeVolta; ocupado: boolean; mandando: boolean }) {
  const [fora, setFora] = useState<string[]>([]);
  const { escolha, aoEscolher, entregou, aoMandar } = a;
  const tipo = d.tipos.length === 1 ? d.tipos[0].tipo : escolha.tipo;
  const { arquivos } = escolha;
  const escolher = (e: React.ChangeEvent<HTMLInputElement>) => {
    const novos = [...(e.target.files ?? [])];
    // O mesmo arquivo escolhido de novo tem de contar.
    e.target.value = '';
    if (!novos.length) return;
    const r = juntarArquivos(arquivos, novos, d);
    setFora(r.fora);
    aoEscolher({ ...escolha, arquivos: r.arquivos });
  };
  const falta = !arquivos.length ? 'Escolha os arquivos.' : !tipo ? 'Diga o que você está mandando.' : null;
  return (
    <div className="space-y-4 rounded-lg border border-border bg-card p-3">
      {d.tipos.length > 1 && (
        <fieldset className="min-w-0 space-y-2" disabled={ocupado} aria-describedby={d.dica ? 'pacote-volta-dica' : undefined}>
          <legend className="text-sm font-semibold">O que você está mandando</legend>
          <div className="flex flex-wrap gap-2">
            {d.tipos.map((t) => (
              <label key={t.tipo} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-input bg-card px-3 py-2 text-sm focus-within:ring-2 focus-within:ring-ring">
                <input
                  type="radio"
                  name="pacote-volta-tipo"
                  value={t.tipo}
                  checked={tipo === t.tipo}
                  onChange={() => aoEscolher({ ...escolha, tipo: t.tipo })}
                  className="h-5 w-5 flex-none accent-[hsl(var(--primary))]"
                />
                <span className="min-w-0 break-words">{t.nome}</span>
              </label>
            ))}
          </div>
          {d.dica && (
            <p id="pacote-volta-dica" className={`break-words text-xs ${texto2}`}>
              {d.dica}
            </p>
          )}
        </fieldset>
      )}
      <div role="group" aria-labelledby="pacote-volta-arquivos" aria-describedby="pacote-volta-limite" className="min-w-0 space-y-2">
        <p id="pacote-volta-arquivos" className="text-sm font-semibold">
          Arquivos em PDF, JPG ou PNG
        </p>
        <p id="pacote-volta-limite" className={`break-words text-xs ${texto2}`}>
          Até {d.porVez} por vez, de até {d.megas} MB cada.
        </p>
        {arquivos.length > 0 && (
          <ul className="divide-y divide-border rounded-md border border-border">
            {arquivos.map((x, i) => (
              <UmArquivo key={`${x.name} ${x.size}`} nome={x.name} frase={tamanhoDoArquivo(x.size)}>
                <Button type="button" size="sm" variant="ghost" aria-label={`Tirar ${x.name}`} disabled={ocupado} onClick={() => aoEscolher({ ...escolha, arquivos: arquivos.filter((_, j) => j !== i) })}>
                  Tirar
                </Button>
              </UmArquivo>
            ))}
          </ul>
        )}
        {fora.length > 0 && (
          <ul role="alert" className="space-y-1 rounded-md bg-destructive/10 px-3 py-2 text-sm">
            {fora.map((x) => (
              <li key={x} className="[overflow-wrap:anywhere]">
                {x}
              </li>
            ))}
          </ul>
        )}
        <label className={cn(buttonVariants({ variant: 'outline' }), 'h-auto min-h-11 cursor-pointer whitespace-normal focus-within:ring-2 focus-within:ring-ring', ocupado && 'pointer-events-none opacity-60')}>
          <Paperclip className="mr-2 h-4 w-4 flex-none" aria-hidden="true" />
          {arquivos.length ? 'Escolher mais arquivos' : 'Escolher os arquivos'}
          <input type="file" multiple accept={ACEITA_DE_VOLTA} className="sr-only" disabled={ocupado} onChange={escolher} />
        </label>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <Button type="button" className={BOTAO_DO_PE} disabled={!!falta || ocupado} aria-describedby={falta ? 'pacote-volta-falta' : undefined} onClick={() => tipo && aoMandar(tipo, arquivos)}>
          {mandando ? 'Mandando…' : 'Mandar à loja'}
        </Button>
        {falta && (
          <span id="pacote-volta-falta" className={`min-w-0 break-words text-xs ${texto2}`}>
            {falta}
          </span>
        )}
        {mandando && (
          <span role="status" className={`min-w-0 break-words text-xs ${texto2}`}>
            Não feche a página até terminar.
          </span>
        )}
      </div>
      {entregou && (
        <div role="status" className="space-y-2" data-entregou>
          <p className="break-words text-sm font-semibold">{entregou.frase}</p>
          <ul className="divide-y divide-border rounded-md border border-border">
            {entregou.arquivos.map((x, i) => (
              <UmArquivo key={`${i} ${x.nome}`} nome={x.nome} frase={x.frase}>
                <Selo tom={x.chegou ? 'ok' : 'critico'}>{x.chegou ? 'Chegou' : 'Não chegou'}</Selo>
              </UmArquivo>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Sem `acoes`, é o "Ver como o contador vê" do presidente: o que se espera e o que já chegou, sem nada para mandar. */
export function MandarDeVolta({ d, hoje, acoes, ocupado = null, titulo }: { d: DeVolta; hoje: string; acoes?: AcoesDeVolta; ocupado?: string | null; titulo: string }) {
  return (
    <section aria-labelledby="pacote-volta" className="space-y-3">
      <h2 id="pacote-volta" className={titulo}>
        Mandar as guias de volta
      </h2>
      <p className="break-words text-sm">{d.espera}</p>
      {acoes ? <Enviar d={d} a={acoes} ocupado={!!ocupado} mandando={ocupado === 'mandar'} /> : <p className={`break-words text-sm ${texto2}`}>É aqui que a pessoa escolhe os arquivos e manda à loja.</p>}
      {d.jaChegou.length > 0 && (
        <div className="space-y-2">
          <h3 className="font-display text-base font-bold">O que você já mandou</h3>
          <ul className="divide-y divide-border rounded-lg border border-border bg-card">
            {d.jaChegou.map((x) => (
              <UmArquivo key={`${x.em} ${x.nome}`} nome={x.nome} frase={`${x.frase} Mandado em ${quandoFoi(x.em, hoje)}.`}>
                <Selo tom={TOM[x.situacao].tom}>{TOM[x.situacao].texto}</Selo>
              </UmArquivo>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
