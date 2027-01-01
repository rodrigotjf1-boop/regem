'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { confirmouEscrevendo, fraseQueConfirma, PEDE_RELER, TOM, type FaixaDoPedido, type LinhaDeDados, type VerboQueConfirma } from '@/lib/dados-da-loja';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { BOTAO_DO_PE, Faixa, Par, Pares } from '@/components/financeiro/contas/pecas';
import type { PinAberto } from '@/components/financeiro/contas/pin';
import { GavetaDoPinDeAprovacao } from '@/components/mister/pin-de-aprovacao';

// As peças das gavetas e dos diálogos dos pedidos de dados: a faixa e os pares com a frase do servidor, o envio que trata cada resposta, o quadro do
// diálogo, as escolhas em cartões, o dia e a frase que confirma o que não tem volta.

/** A data, a hora, o valor em reais e o número com o que ele conta ("3 dias úteis" quebra depois de "dias"). */
const INTEIRO = /(R\$\s?[\d.]+(?:,\d{2})?|\d{1,2}\/\d{2}(?:\/\d{4})?|\d{1,2}:\d{2}|\d[\d.]* \p{L}+)/u;
/** A linha quebra em volta de uma data ou de um valor, nunca no meio dele. */
export const SemPartir = ({ texto }: { texto: string }) => (
  <>
    {texto.split(INTEIRO).map((t, i) =>
      i % 2 ? (
        <span key={i} className="whitespace-nowrap">
          {t}
        </span>
      ) : (
        t
      ),
    )}
  </>
);

export const FaixaDe = ({ faixa, aoVivo }: { faixa: FaixaDoPedido; aoVivo?: boolean }) => (
  <Faixa tom={TOM[faixa.tom]} titulo={faixa.titulo} aoVivo={aoVivo}>
    <SemPartir texto={faixa.texto} />
  </Faixa>
);

export const ParesDe = ({ linhas }: { linhas: readonly LinhaDeDados[] }) => (
  <Pares>
    {linhas.map((l) => (
      <Par key={l.rotulo} rotulo={l.rotulo}>
        <SemPartir texto={l.valor} />
        {l.nota && (
          <span className={`block text-xs ${texto2}`}>
            <SemPartir texto={l.nota} />
          </span>
        )}
      </Par>
    ))}
  </Pares>
);

/** Uma lista de assuntos, cada um com o selo ou o botão dele ao lado. */
export const Linhas = ({ rotulo, itens }: { rotulo?: string; itens: readonly { chave: string; titulo: string; texto?: string; lado: React.ReactNode }[] }) => (
  <ul aria-label={rotulo} className="divide-y divide-border rounded-lg border border-border bg-card text-sm">
    {itens.map((i) => (
      <li key={i.chave} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2">
        <span className="min-w-0 flex-1 basis-44 break-words">
          <b>
            <SemPartir texto={i.titulo} />
          </b>
          {i.texto && (
            <span className={`block text-xs ${texto2}`}>
              <SemPartir texto={i.texto} />
            </span>
          )}
        </span>
        {i.lado}
      </li>
    ))}
  </ul>
);

export const NinguemPediu = ({ botao }: { botao: React.ReactNode }) => (
  <EmptyState
    title="Ninguém pediu nada até agora"
    description="Quando um cliente, um candidato ou alguém da equipe pedir os dados, o pedido entra aqui com o prazo contado."
    action={botao}
  />
);

/** Um quadro com o título, e a frase no lugar da lista vazia. */
export function Quadrinho({ id, titulo, vazio, children }: { id: string; titulo: string; vazio: string | null; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-2">
      <h2 id={id} className="font-display text-base font-bold">
        {titulo}
      </h2>
      {vazio ? <p className={`rounded-lg border border-border bg-card p-3 text-sm ${texto2}`}>{vazio}</p> : children}
    </section>
  );
}

/** O que toda ação leva: qual pedido, e a versão que a pessoa viu. */
export interface Alvo { id: string; numero: number; versao: number }
export interface DoDialogo {
  aoFechar: () => void;
  /** Algo mudou: a lista e a gaveta leem de novo. */
  aoMudar: () => void;
}

/**
 * Manda a ação e trata cada resposta: deu certo, era do PIN, o pedido mudou, ou a resposta não chegou. Todo toque daqui pode ser repetido: o servidor
 * reconhece o mesmo pedido, na mesma versão, e devolve o que já foi feito (V149). Por isso, sem resposta, a tela diz para tocar de novo (V142).
 * `releia`: as recusas de outra área que dizem que a tela está velha.
 */
export function useEnvio({ aoFechar, aoMudar }: DoDialogo, p?: PinAberto, releia: ReadonlySet<string> = PEDE_RELER) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  /** `trata`: a recusa que o diálogo resolve sozinho (o código que venceu, o pedido igual que já existe). Devolve `true` quando tratou. */
  const mandar = async <T,>(chamar: () => Promise<T>, feito: (r: T) => void, trata?: (e: ApiError) => boolean) => {
    if (enviando) return;
    setEnviando(true);
    setErro('');
    p?.setAviso('');
    try {
      feito(await chamar());
    } catch (e) {
      if (p?.tratarErro(e)) return;
      if (e instanceof ApiError && trata?.(e)) return;
      if (e instanceof ApiError && e.code && releia.has(e.code)) {
        toast.error(handleApiError(e), 9000);
        aoMudar();
        aoFechar();
        return;
      }
      const semResposta = !(e instanceof ApiError) || e.status === 0 || (e.status >= 500 && (!e.code || e.code === 'INTERNAL_ERROR'));
      setErro(semResposta ? `Não tive resposta do Regem. Confira a internet e ${p ? 'digite o PIN' : 'toque'} de novo: o que já foi feito não se repete.` : handleApiError(e));
    } finally {
      p?.setPin('');
      setEnviando(false);
    }
  };
  return { enviando, erro, setErro, mandar };
}
export type Envio = Pick<ReturnType<typeof useEnvio>, 'enviando' | 'erro'>;

/** O recado no pé de um formulário: há campo marcado, ou o que o servidor respondeu. O dos campos sai sozinho quando a pessoa acerta o último. */
export const recadoDoPe = (marcados: object, erro: string): string => (Object.keys(marcados).length ? 'Confira os campos marcados.' : erro);

/** Os erros aparecem depois do primeiro toque em guardar, e o foco vai para o primeiro campo que falta: no celular, ele pode estar fora da tela. */
export function useTentativa() {
  const formulario = useRef<HTMLFormElement>(null);
  const [vez, setVez] = useState(0);
  useEffect(() => {
    if (vez) formulario.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-falta]')?.focus();
  }, [vez]);
  return { formulario, tentou: vez > 0, tentar: () => setVez((n) => n + 1) };
}

/** O quadro de todo diálogo: "Voltar" e a ação no pé; quem ainda não tem o PIN de aprovação cria dali mesmo. */
export function Quadro({
  titulo,
  botao,
  pronto,
  perigo = false,
  larga = false,
  envio,
  p,
  aoFechar,
  aoEnviar,
  children,
}: {
  titulo: string;
  botao: string;
  pronto: boolean;
  perigo?: boolean;
  /** Um texto comprido para conferir. */
  larga?: boolean;
  envio: Envio;
  p?: PinAberto;
  aoFechar: () => void;
  aoEnviar: () => void;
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
      largura={larga ? 'lg' : 'md'}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={envio.enviando} onClick={aoFechar}>
            Voltar
          </Button>
          {p?.semPin ? (
            <Button type="button" className={BOTAO_DO_PE} onClick={() => p.setCriando(true)}>
              Criar o PIN de aprovação
            </Button>
          ) : (
            <Button type="button" variant={perigo ? 'destructive' : 'default'} className={BOTAO_DO_PE} disabled={!pronto || envio.enviando} onClick={aoEnviar}>
              {envio.enviando ? 'Um instante…' : botao}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {children}
        {envio.erro && (
          <Faixa tom="critico" aoVivo>
            {envio.erro}
          </Faixa>
        )}
      </div>
    </Dialogo>
  );
}

/** Uma escolha só, em cartões. `foco`: quem abriu a gaveta veio por causa desta pergunta. `erro`: falta escolher. */
export function Escolhas<K extends string>({
  legenda,
  opcoes,
  valor,
  aoMudar,
  foco = false,
  erro,
}: {
  legenda: string;
  opcoes: readonly { v: K; rotulo: string; dica?: string }[];
  valor: K | null;
  aoMudar: (v: K) => void;
  foco?: boolean;
  erro?: string;
}) {
  const nome = useId();
  return (
    <fieldset className="min-w-0 space-y-2" aria-describedby={erro ? `${nome}-erro` : undefined}>
      <legend className="mb-1 text-sm font-semibold">{legenda}</legend>
      {opcoes.map((o, i) => (
        <label
          key={o.v}
          htmlFor={`${nome}-${o.v}`}
          className={cn('flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm', valor === o.v ? 'border-primary bg-primary/10' : 'border-input bg-card')}
        >
          <input
            id={`${nome}-${o.v}`}
            type="radio"
            name={nome}
            checked={valor === o.v}
            data-foco-inicial={foco && (valor === null ? i === 0 : valor === o.v) ? '' : undefined}
            data-falta={erro && i === 0 ? '' : undefined}
            onChange={() => aoMudar(o.v)}
            className="mt-0.5 h-4 w-4 flex-none accent-[hsl(var(--primary))]"
          />
          <span className="min-w-0 break-words font-semibold">
            {o.rotulo}
            {o.dica && <span className={`block text-xs font-normal ${texto2}`}>{o.dica}</span>}
          </span>
        </label>
      ))}
      {erro && (
        <p id={`${nome}-erro`} className="break-words text-xs font-semibold text-destructive">
          {erro}
        </p>
      )}
    </fieldset>
  );
}

/** Um campo com rótulo, dica e erro ligados a ele. */
export function Campo({ id, rotulo, dica, erro, children }: { id: string; rotulo: string; dica?: React.ReactNode; erro?: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{rotulo}</Label>
      {children}
      {dica && (
        <p id={`${id}-dica`} className={`break-words text-xs ${texto2}`}>
          {dica}
        </p>
      )}
      {erro && (
        <p id={`${id}-erro`} className="break-words text-xs font-semibold text-destructive">
          {erro}
        </p>
      )}
    </div>
  );
}
/** O que liga o controle à dica e ao erro dele. */
export const ligado = (id: string, tem: { dica?: unknown; erro?: string }) => ({
  'aria-describedby': [tem.erro ? `${id}-erro` : '', tem.dica ? `${id}-dica` : ''].filter(Boolean).join(' ') || undefined,
  'aria-invalid': tem.erro ? true : undefined,
});

export function CampoDoDia({ id, rotulo, valor, aoMudar, de, ate, dica, erro }: { id: string; rotulo: string; valor: string; aoMudar: (v: string) => void; de: string; ate: string; dica?: string; erro?: string }) {
  return (
    <Campo id={id} rotulo={rotulo} dica={dica} erro={erro}>
      <Input id={id} type="date" className="max-w-52" min={de} max={ate} value={valor} onChange={(e) => aoMudar(e.target.value)} {...ligado(id, { dica, erro })} />
    </Campo>
  );
}
export const diaCabe = (dia: string, de: string, ate: string): boolean => !!dia && dia >= de && dia <= ate;

/** O dia e a hora de uma coisa só: a dica e o erro valem para os dois. */
export function DiaEHora({
  id,
  legenda,
  dia,
  hora,
  aoMudar,
  de,
  ate,
  dica,
  erro,
}: {
  id: string;
  legenda: string;
  dia: string;
  hora: string;
  aoMudar: (v: { dia: string; hora: string }) => void;
  de: string;
  ate: string;
  dica?: string;
  erro?: string;
}) {
  return (
    <fieldset className="min-w-0 space-y-1.5">
      <legend className="mb-1 text-sm font-semibold">{legenda}</legend>
      <div className="grid grid-cols-1 gap-3 min-[380px]:grid-cols-2">
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor={`${id}-dia`}>Dia</Label>
          <Input id={`${id}-dia`} type="date" min={de} max={ate} value={dia} onChange={(e) => aoMudar({ dia: e.target.value, hora })} {...ligado(id, { dica, erro })} />
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor={`${id}-hora`}>Hora</Label>
          <Input id={`${id}-hora`} type="time" value={hora} onChange={(e) => aoMudar({ dia, hora: e.target.value })} {...ligado(id, { dica, erro })} />
        </div>
      </div>
      {dica && (
        <p id={`${id}-dica`} className={`break-words text-xs ${texto2}`}>
          {dica}
        </p>
      )}
      {erro && (
        <p id={`${id}-erro`} className="break-words text-xs font-semibold text-destructive">
          {erro}
        </p>
      )}
    </fieldset>
  );
}

/** "Para apagar, escreva: apagar 51". */
export function EscrevaParaConfirmar({ id, verbo, para, numero, valor, aoMudar, aoEnviar }: { id: string; verbo: VerboQueConfirma; para: string; numero: number; valor: string; aoMudar: (v: string) => void; aoEnviar?: () => void }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>
        Para {para}, escreva: <b className="whitespace-nowrap font-mono">{fraseQueConfirma(verbo, numero)}</b>
      </Label>
      <Input
        id={id}
        className="max-w-64"
        value={valor}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={40}
        onChange={(e) => aoMudar(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && confirmouEscrevendo(verbo, numero, valor)) aoEnviar?.();
        }}
      />
    </div>
  );
}

/** Copia o texto. Sem a permissão do navegador, a pessoa copia da caixa. */
export async function copiar(texto: string, feito: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(texto);
    toast.success(feito);
    return true;
  } catch {
    toast.error('O navegador não deixou copiar. Selecione o texto e copie.', 7000);
    return false;
  }
}
