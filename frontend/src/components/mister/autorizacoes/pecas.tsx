'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { PEDE_RELER, TOM, type TomDoServidor } from '@/lib/autorizacoes';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import type { PinAberto } from '@/components/financeiro/contas/pin';
import { GavetaDoPinDeAprovacao } from '@/components/mister/pin-de-aprovacao';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Selo, texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Dialogo } from '@/components/ui/sobreposto';

// AS PEÇAS das autorizações do Mister: a frase como ela é assinada, a barra do limite, a linha pronta e o quadro de cada decisão.

export const ID_DO_TITULO = 'autorizacoes-titulo';
/** Quando não se sabe se gravou: repetir é seguro, e a tela relida diz como está. */
export const REPETIR = 'Pode tentar de novo: se já valeu, não vale duas vezes.';

export const Dica = ({ children }: { children: React.ReactNode }) => <p className={`break-words text-sm ${texto2}`}>{children}</p>;
export const Lista = ({ itens }: { itens: readonly string[] }) => (
  <ul className="list-disc space-y-1 pl-5 text-sm">
    {itens.map((t) => (
      <li key={t} className="break-words">
        {t}
      </li>
    ))}
  </ul>
);
export const SeloDito = ({ tom, dito }: { tom: TomDoServidor; dito: string }) => <Selo tom={TOM[tom]}>{dito}</Selo>;

/** A frase inteira, com o que continua com a pessoa. É ela que o PIN assina. */
export function AFrase({ frase, fica }: { frase: string; fica: string }) {
  return (
    <blockquote className="space-y-1 rounded-lg border border-border bg-secondary p-3 text-sm" data-a-frase>
      <p className="break-words font-semibold">{frase}</p>
      <p className={`break-words ${texto2}`}>{fica}</p>
    </blockquote>
  );
}

/** Quanto do limite já foi. O número vem escrito ao lado: a barra é só desenho. */
export function Barra({ gasto, teto }: { gasto: number; teto: number }) {
  const parte = teto > 0 ? Math.min(100, Math.round((gasto / teto) * 100)) : 0;
  return (
    <span className="mt-1 block h-1.5 w-full max-w-32 overflow-hidden rounded-full bg-secondary" aria-hidden="true">
      <span className={cn('block h-full rounded-full', parte >= 100 ? 'bg-destructive' : 'bg-primary')} style={{ width: `${parte}%` }} />
    </span>
  );
}

/** Uma linha pronta: o nome, a frase e o que dá para fazer. */
export function LinhaPronta({ titulo, texto, children }: { titulo: string; texto?: string; children?: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 text-sm first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1 basis-56">
        <b className="block break-words">{titulo}</b>
        {texto && <span className="block break-words">{texto}</span>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </li>
  );
}
export const Linhas = ({ children }: { children: React.ReactNode }) => <ul className="divide-y divide-border">{children}</ul>;

// ── os campos ──

export function Escolher<V extends string | number>({ id, rotulo, valor, opcoes, aoMudar, foco = false }: {
  id: string;
  rotulo: string;
  valor: V;
  opcoes: readonly { v: V; rotulo: string }[];
  aoMudar: (v: V) => void;
  foco?: boolean;
}) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{rotulo}</Label>
      <Select id={id} value={String(valor)} data-foco-inicial={foco || undefined} onChange={(e) => aoMudar(opcoes[e.target.selectedIndex].v)}>
        {opcoes.map((o) => (
          <option key={o.v} value={String(o.v)}>
            {o.rotulo}
          </option>
        ))}
      </Select>
    </div>
  );
}

/** Uma escolha entre poucas, com o que cada uma quer dizer. Começa sem nada marcado. */
export function Marcar<V extends string>({ legenda, nome, valor, opcoes, aoMudar }: {
  legenda: string;
  nome: string;
  valor: V | null;
  opcoes: readonly { v: V; rotulo: string; apoio?: string }[];
  aoMudar: (v: V) => void;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="font-semibold">{legenda}</legend>
      {opcoes.map((o, i) => (
        <label key={o.v} htmlFor={`${nome}-${o.v}`} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border border-input bg-card p-3">
          <input
            id={`${nome}-${o.v}`}
            type="radio"
            name={nome}
            checked={valor === o.v}
            data-foco-inicial={i === 0 || undefined}
            onChange={() => aoMudar(o.v)}
            className="mt-0.5 h-5 w-5 flex-none accent-[hsl(var(--primary))]"
          />
          <span className="min-w-0 break-words">
            <span className="block font-semibold">{o.rotulo}</span>
            {o.apoio && <span className={`block ${texto2}`}>{o.apoio}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** Abre outra tela do Regem, sem recarregar a página. */
export function IrPara({ rota, children, principal = false }: { rota: string; children: React.ReactNode; principal?: boolean }) {
  const router = useRouter();
  return (
    <Button type="button" size={principal ? undefined : 'sm'} variant={principal ? undefined : 'outline'} className={BOTAO_DO_PE} onClick={() => router.push(rota)}>
      {children}
    </Button>
  );
}

// ── o envio de cada decisão ──

export type Recusa = { titulo: string; texto: string | null };

/**
 * Manda uma decisão e trata cada resposta do servidor de um jeito só: era do PIN, o que a tela mostrava já é outro, ou a resposta não chegou. O
 * PIN se apaga depois de cada tentativa.
 */
export function useDecisao({ p, aoReler, pedeReler = PEDE_RELER }: { p?: PinAberto; aoReler: () => void; /** Os códigos com que o servidor diz que a tela está velha. */ pedeReler?: ReadonlySet<string> }) {
  const [indo, setIndo] = useState(false);
  const [recusa, setRecusa] = useState<Recusa | null>(null);
  const ocupado = useRef(false);

  /** `antes`: a recusa que o próprio diálogo resolve. Devolve `true` quando resolveu. */
  async function mandar<T>(chamar: () => Promise<T>, aoFeito: (r: T) => void, falha: string, antes?: (e: ApiError) => boolean) {
    if (ocupado.current) return;
    ocupado.current = true;
    setIndo(true);
    setRecusa(null);
    p?.setAviso('');
    try {
      aoFeito(await chamar());
    } catch (e) {
      if (p?.tratarErro(e)) return;
      if (e instanceof ApiError && antes?.(e)) return;
      if (e instanceof ApiError && e.code && pedeReler.has(e.code)) {
        toast.error(handleApiError(e, falha), 9000);
        aoReler();
        return;
      }
      const semResposta = !(e instanceof ApiError) || e.status === 0 || e.status >= 500;
      setRecusa({ titulo: handleApiError(e, falha), texto: semResposta ? REPETIR : null });
    } finally {
      p?.setPin('');
      ocupado.current = false;
      setIndo(false);
    }
  }
  return { indo, recusa, mandar };
}
export type Decisao = ReturnType<typeof useDecisao>;

/** O diálogo de cada decisão: "Voltar" e a ação no pé. Quem ainda não tem o PIN de aprovação cria daqui. */
export function Quadro({
  titulo,
  botao,
  pronto = true,
  d,
  p,
  aoFechar,
  aoMandar,
  voltarPara,
  focoNoCampo = false,
  children,
}: {
  titulo: string;
  botao: string;
  pronto?: boolean;
  d: Decisao;
  p?: PinAberto;
  aoFechar: () => void;
  aoMandar: () => void;
  voltarPara?: string;
  /** O cursor começa no campo que o conteúdo marcou, e não em "Voltar". */
  focoNoCampo?: boolean;
  children: React.ReactNode;
}) {
  if (p?.criando)
    return (
      <GavetaDoPinDeAprovacao
        jaTem={false}
        aoFechar={() => p.setCriando(false)}
        aoSalvar={() => {
          p.setCriando(false);
          p.abrir();
        }}
      />
    );
  return (
    <Dialogo
      titulo={titulo}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} data-foco-inicial={focoNoCampo ? undefined : true} disabled={d.indo} onClick={aoFechar}>
            Voltar
          </Button>
          {p?.semPin ? (
            <Button type="button" className={BOTAO_DO_PE} onClick={() => p.setCriando(true)}>
              Criar o PIN de aprovação
            </Button>
          ) : (
            <Button type="button" className={BOTAO_DO_PE} disabled={!pronto || d.indo} onClick={aoMandar}>
              {d.indo ? 'Um instante…' : botao}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {d.recusa && (
          <Faixa tom="critico" titulo={d.recusa.titulo} aoVivo>
            {d.recusa.texto}
          </Faixa>
        )}
        {children}
      </div>
    </Dialogo>
  );
}
