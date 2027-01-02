'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { PEDE_RELER, type Barra, type ParcelaDaConta } from '@/lib/quanto-preparar';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { cn } from '@/lib/utils';
import { useAberto } from '@/components/cozinha/ganchos';
import { Campo, ligado } from '@/components/dados-da-loja/pecas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { texto2 } from '@/components/ui/lista';
import { useQuantosSobrepostos } from '@/components/ui/sobreposto';

// AS PEÇAS DO QUANTO PREPARAR (protótipo `mockups/regem-quanto-preparar.html`): a linha dos quadros, as barras com o número escrito, a conta
// linha por linha, o campo que se salva sozinho e o envio dos diálogos.

export const Dica = ({ children }: { children: React.ReactNode }) => <p className={`break-words text-xs ${texto2}`}>{children}</p>;

/** Uma linha de quadro: o que é, a frase, e à direita o valor, o selo ou o botão. */
export function Linha({ titulo, texto, children }: { titulo: string; texto?: string | null; children?: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5 text-sm first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1 basis-48">
        <b className="block break-words">{titulo}</b>
        {texto && <span className="block break-words">{texto}</span>}
      </div>
      {children}
    </li>
  );
}
export const Linhas = ({ children }: { children: React.ReactNode }) => <ul className="divide-y divide-border">{children}</ul>;

/** Um número que nunca parte entre o sinal, o valor e a unidade. */
export const Numero = ({ children, forte = false }: { children: React.ReactNode; forte?: boolean }) => (
  <span className={cn('whitespace-nowrap font-mono', forte && 'font-bold')}>{children}</span>
);

const COR = { alvo: 'bg-ok', ruim: 'bg-warn', comum: 'bg-info' } as const;
/** O gráfico: cada barra com o nome e o número escritos. A cor só reforça. */
export function Barras({ legenda, barras }: { legenda: string; barras: readonly Barra[] }) {
  const maior = Math.max(0, ...barras.map((b) => b.valor));
  return (
    <ul aria-label={legenda} className="space-y-2.5 text-sm">
      {barras.map((b) => (
        <li key={b.chave} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1">
          <span className="min-w-0 break-words">
            {b.nome}
            {b.apoio && <span className={`block text-xs ${texto2}`}>{b.apoio}</span>}
          </span>
          <Numero forte>{b.texto}</Numero>
          <span aria-hidden="true" className="col-span-2 block h-2 overflow-hidden rounded-full bg-secondary">
            <span className={cn('block h-full rounded-full', COR[b.tom ?? 'comum'])} style={{ width: `${maior ? (b.valor / maior) * 100 : 0}%` }} />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** A conta, uma parcela por linha, e o "Fazer" no fim. */
export function Conta({ parcelas }: { parcelas: readonly ParcelaDaConta[] }) {
  return (
    <ul className="text-sm">
      {parcelas.map((p) => (
        <li key={p.nome} className={cn('flex items-baseline justify-between gap-3 border-border py-2', p.total ? 'border-t-2 border-foreground font-bold' : 'border-b last:border-b-0')}>
          <span className="min-w-0 break-words">
            {p.nome}
            <span className={`block text-xs font-normal ${texto2}`}>{p.apoio}</span>
          </span>
          <Numero forte={p.total}>{p.valor}</Numero>
        </li>
      ))}
    </ul>
  );
}

/**
 * Um campo com o seu próprio "Salvar": a hora, a folga e o pacote de um item. Vazio volta ao de antes, quando `podeVazio`. O que a pessoa
 * digita não some quando a tela relê; o que ela ainda não tocou acompanha o que está gravado.
 */
export function CampoQueSalva({ rotulo, dica, tipo, sufixo, gravado, podeVazio = true, ler, aoSalvar }: {
  rotulo: string;
  dica?: string;
  tipo: 'time' | 'numero';
  sufixo?: string;
  gravado: string;
  podeVazio?: boolean;
  /** O que foi escrito, ou por que não serve. */
  ler?: (texto: string) => { erro: string } | object;
  aoSalvar: (texto: string) => Promise<void>;
}) {
  const id = useId();
  const [escrito, setEscrito] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [falha, setFalha] = useState('');
  const valor = escrito ?? gravado;
  // O gravado alcançou o escrito: o campo volta a acompanhar o banco.
  useEffect(() => setEscrito((e) => (e === gravado ? null : e)), [gravado]);
  const lido = escrito === null || (podeVazio && !valor.trim()) ? {} : (ler?.(valor) ?? {});
  const erro = 'erro' in lido ? String(lido.erro) : falha;
  const mudou = escrito !== null && escrito !== gravado;
  const salvar = async () => {
    if (!mudou || salvando || 'erro' in lido || (!podeVazio && !valor)) return;
    setSalvando(true);
    setFalha('');
    try {
      await aoSalvar(valor.trim());
    } catch (e) {
      setFalha(handleApiError(e, 'Não consegui salvar agora. Tente de novo.'));
    } finally {
      setSalvando(false);
    }
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void salvar();
      }}
    >
      <Campo id={id} rotulo={rotulo} dica={dica} erro={erro || undefined}>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id={id}
            type={tipo === 'time' ? 'time' : 'text'}
            inputMode={tipo === 'time' ? undefined : 'decimal'}
            autoComplete="off"
            className="w-32 font-mono"
            value={valor}
            onChange={(e) => {
              setFalha('');
              setEscrito(e.target.value);
            }}
            {...ligado(id, { dica, erro: erro || undefined })}
          />
          {sufixo && <span className="text-sm">{sufixo}</span>}
          <Button type="submit" size="sm" variant="outline" disabled={!mudou || salvando || 'erro' in lido} aria-label={`Salvar: ${rotulo}`}>
            {salvando ? 'Um instante…' : 'Salvar'}
          </Button>
        </div>
      </Campo>
    </form>
  );
}

/**
 * O envio de um diálogo. A recusa que diz que a tela está velha relê e fecha; `perguntou` fica com a que o próprio diálogo sabe responder.
 * Tentar de novo é seguro em todas as portas daqui: a ordem que já existe volta como a mesma. `releia`: as recusas de outra tela.
 */
export function useEnvio({ falha, aoMudar, aoFechar, perguntou, releia: recusas = PEDE_RELER }: {
  falha: string;
  aoMudar: () => void;
  aoFechar: () => void;
  perguntou?: (e: ApiError) => string | null;
  releia?: ReadonlySet<string>;
}) {
  const aberto = useAberto();
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const mandar = async <T,>(chamar: () => Promise<T>, aoDarCerto: (r: T) => 'fica' | void): Promise<void> => {
    if (enviando) return;
    setEnviando(true);
    setErro('');
    try {
      const r = await chamar();
      const fica = aoDarCerto(r) === 'fica';
      aoMudar();
      if (aberto.current && !fica) aoFechar();
    } catch (e) {
      const pergunta = e instanceof ApiError ? perguntou?.(e) : null;
      if (pergunta) return setErro(pergunta);
      const motivo = handleApiError(e, falha);
      const releia = e instanceof ApiError && !!e.code && recusas.has(e.code);
      if (releia) aoMudar();
      if (aberto.current && !releia) return setErro(motivo);
      toast.error(motivo, 9000);
      if (aberto.current) aoFechar();
    } finally {
      setEnviando(false);
    }
  };
  return { enviando, erro, mandar };
}

/**
 * Depois de uma ação a tela relê, e o botão tocado pode sair dela (não há mais ordem para abrir, a data já conta): aí o foco vai para o
 * título da lista, em vez de se perder. A releitura de tempo em tempo não mexe nele. Devolve o reler que as ações usam.
 */
export function useRelerComOFoco(lido: unknown, titulo: string, aoReler: () => void): () => void {
  const agiu = useRef(false);
  const porCima = useQuantosSobrepostos();
  const irPara = useLevarOFoco();
  useEffect(() => {
    if (!agiu.current) return;
    agiu.current = false;
    if (!porCima) irPara(titulo, true);
    // Só quando a leitura nova chega.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lido]);
  return () => {
    agiu.current = true;
    aoReler();
  };
}
