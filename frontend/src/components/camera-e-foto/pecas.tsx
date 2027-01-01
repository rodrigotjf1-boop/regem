'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { useQuantosSobrepostos } from '@/components/ui/sobreposto';
import { ApiError, handleApiError } from '@/lib/api';
import { fotoNaTela } from '@/lib/api-cozinha';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';

// AS PEÇAS DA CONFERÊNCIA PELA FOTO E PELO CAIXA (protótipo `mockups/regem-camera-e-foto.html`): a foto com a legenda, a escolha com a explicação
// de cada opção e o que fazer quando alguém mudou no meio.

export const ID_DAS_FOTOS = 'fotos-titulo';

/** O que mudou enquanto a pessoa olhava: o quadro fecha, a tela relê, e o recado diz o que aconteceu. */
const mudouCom =
  (codigos: readonly string[]) =>
  (e: ApiError, { reler, aoFechar }: { reler: () => void; aoFechar: () => void }): boolean => {
    if (!codigos.includes(e.code ?? '') && e.status !== 404) return false;
    toast.error(handleApiError(e, 'Isto mudou depois que você abriu. Confira de novo.'), 9000);
    aoFechar();
    reler();
    return true;
  };
export const mudouNaFoto = mudouCom(['MUDOU_NO_MEIO', 'FOTO_JA_SERVE', 'SEM_FOTO_CERTA', 'NAO_ESTA_DIFERENTE', 'FOTO_COM_GENTE', 'FOTO_SAIU', 'TAREFA_NAO_ENCONTRADA']);
export const mudouNoCaixa = mudouCom(['MUDOU_NO_MEIO', 'CASO_FECHADO', 'LINHA_JA_EXPLICADA', 'NADA_FALTA', 'MUDOU', 'FALTA_PARA_LIGAR', 'FALTA_PARA_O_RECORTE', 'RECORTE_VENCIDO']);

/**
 * Depois de uma ação a tela relê, e o botão tocado pode sair dela: aí o cursor vai ao alto da parte, em vez de se perder. Só quando a leitura nova
 * chega, e só se ninguém ficou com ele (ERR-2157). A releitura de tempo em tempo não mexe nele. Devolve o reler que as ações usam.
 */
export function useRelerComOFoco(lido: unknown, alto: string, aoReler: () => void): () => void {
  const agiu = useRef(false);
  const porCima = useQuantosSobrepostos();
  const irPara = useLevarOFoco();
  useEffect(() => {
    if (!agiu.current) return;
    agiu.current = false;
    if (!porCima) irPara(alto, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só quando a leitura nova chega
  }, [lido]);
  return () => {
    agiu.current = true;
    aoReler();
  };
}

/** Uma foto com a legenda. Ao toque, ela abre inteira. */
export function FotoComLegenda({ url, legenda, aoAbrir }: { url: string; legenda: string; aoAbrir?: () => void }) {
  const [falhou, setFalhou] = useState(false);
  const imagem = (
    // eslint-disable-next-line @next/next/no-img-element -- o endereço é o do armazém de fotos
    <img src={fotoNaTela(url)} alt={legenda} className="aspect-[4/3] w-full rounded-md border border-border bg-secondary object-cover" onError={() => setFalhou(true)} />
  );
  return (
    <figure className="min-w-0 space-y-1">
      {falhou ? (
        <SemFoto>Não consegui abrir a foto agora.</SemFoto>
      ) : aoAbrir ? (
        <button type="button" onClick={aoAbrir} aria-label={`Abrir a foto: ${legenda}`} className="block w-full rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
          {imagem}
        </button>
      ) : (
        imagem
      )}
      <figcaption className={`break-words text-xs ${texto2}`}>{legenda}</figcaption>
    </figure>
  );
}
/** O lugar da foto que não aparece, com o motivo. */
export const SemFoto = ({ children }: { children: React.ReactNode }) => (
  <p className="grid min-h-28 w-full place-items-center break-words rounded-md border border-dashed border-border bg-secondary p-3 text-center text-sm">{children}</p>
);

/** Uma escolha entre poucas, cada uma com a sua explicação. `foco`: o cursor começa na marcada. */
export function Escolhas<V extends string>({
  rotulo,
  opcoes,
  valor,
  aoMudar,
  foco = false,
}: {
  rotulo: string;
  opcoes: readonly { v: V; rotulo: string; ajuda?: string }[];
  valor: V | '';
  aoMudar: (v: V) => void;
  foco?: boolean;
}) {
  const id = useId();
  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="text-sm font-bold">{rotulo}</legend>
      {opcoes.map((o, i) => (
        <label key={o.v} htmlFor={`${id}-${o.v}`} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border border-input bg-card p-3 text-sm focus-within:ring-2 focus-within:ring-ring">
          <input
            id={`${id}-${o.v}`}
            type="radio"
            name={id}
            checked={valor === o.v}
            onChange={() => aoMudar(o.v)}
            className="mt-0.5 h-5 w-5 flex-none accent-[hsl(var(--primary))]"
            data-foco-inicial={(foco && (valor ? valor === o.v : i === 0)) || undefined}
          />
          <span className="min-w-0 break-words">
            <b className="block">{o.rotulo}</b>
            {o.ajuda && <span className={texto2}>{o.ajuda}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** Um campo com o rótulo ligado a ele e a explicação embaixo. */
export function Campo({ id, rotulo, ajuda, children }: { id: string; rotulo: string; ajuda?: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id}>{rotulo}</Label>
      {children}
      {ajuda && (
        <p id={`${id}-ajuda`} className={`break-words text-xs ${texto2}`}>
          {ajuda}
        </p>
      )}
    </div>
  );
}
