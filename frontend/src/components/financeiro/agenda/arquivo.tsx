'use client';

import { useId, useRef, useState } from 'react';
import { Camera, FileText, Paperclip } from 'lucide-react';
import { apiAgenda } from '@/lib/api-agenda-obrigacoes';
import { cn } from '@/lib/utils';
import { Button, buttonVariants } from '@/components/ui/button';
import { reduzirImagem } from '@/components/ui/image-upload';
import { texto2 } from '@/components/ui/lista';
import { ACEITA_O_ARQUIVO, tamanhoDoArquivo } from '@/components/vencimentos/partes';

// A FOTO OU O PDF da guia, do comprovante e do recibo. Enquanto a pessoa não confirma, o arquivo só existe no navegador: quem guarda é o
// botão do diálogo, e o que não é guia (o exame que veio por engano) nunca chega ao servidor para ficar.

/** O limite do servidor, conferido aqui antes de mandar: a foto do celular é reduzida e quase nunca chega nele. */
const LIMITE = 8 * 1024 * 1024;
const GRANDE = 'O arquivo passa do limite de 8 MB. Mande uma foto menor, ou o PDF só da guia.';
/** Com 2200 pontos no lado maior, os números do código de barras continuam nítidos. */
const LADO_MAIOR = 2200;
const ehFoto = (f: File): boolean => f.type.startsWith('image/');

/** O arquivo pronto para mandar, ou por que não serve. */
export async function prepararArquivo(f: File): Promise<{ arquivo: File } | { erro: string }> {
  if (!ehFoto(f) && f.type !== 'application/pdf' && !/\.pdf$/i.test(f.name)) return { erro: 'Mande uma foto (JPG, PNG ou WebP) ou o PDF.' };
  const arquivo = ehFoto(f) ? await reduzirImagem(f, LADO_MAIOR) : f;
  return arquivo.size > LIMITE ? { erro: GRANDE } : { arquivo };
}

/** Um arquivo por diálogo. `guardar` manda uma vez só: a segunda tentativa do mesmo diálogo usa o endereço que já veio. */
export function useArquivo() {
  const [arquivo, setArquivo] = useState<File | null>(null);
  const guardado = useRef<{ de: File; ref: string } | null>(null);
  const guardar = async (): Promise<string | null> => {
    if (!arquivo) return null;
    if (guardado.current?.de !== arquivo) guardado.current = { de: arquivo, ref: (await apiAgenda.guardarArquivo(arquivo)).ref };
    return guardado.current.ref;
  };
  return { arquivo, setArquivo, guardar };
}

/** "Tirar foto" (no celular, abre a câmera) e "Escolher arquivo". O nome e o tamanho dizem qual foi. */
export function CampoDeArquivo({ rotulo, ajuda, arquivo, aoMudar, desligado = false, grande = false }: {
  rotulo: string;
  ajuda?: string;
  arquivo: File | null;
  aoMudar: (f: File | null) => void;
  desligado?: boolean;
  /** Os dois botões em destaque, no passo em que o arquivo é a pergunta da tela. */
  grande?: boolean;
}) {
  const id = useId();
  const [erro, setErro] = useState('');
  const [preparando, setPreparando] = useState(false);
  const vez = useRef(0);
  const escolher = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    // O mesmo arquivo escolhido de novo tem de contar.
    e.target.value = '';
    if (!f) return;
    const minha = ++vez.current;
    setErro('');
    setPreparando(true);
    const r = await prepararArquivo(f);
    if (minha !== vez.current) return;
    setPreparando(false);
    if ('erro' in r) setErro(r.erro);
    else aoMudar(r.arquivo);
  };
  const parado = desligado || preparando;
  const botao = cn(buttonVariants({ variant: grande ? 'default' : 'outline' }), 'h-auto min-h-11 cursor-pointer whitespace-normal focus-within:ring-2 focus-within:ring-ring', parado && 'pointer-events-none opacity-60');
  return (
    <div role="group" aria-labelledby={`${id}-rotulo`} aria-describedby={ajuda ? `${id}-ajuda` : undefined} className="min-w-0 space-y-2">
      <p id={`${id}-rotulo`} className="break-words text-sm font-semibold">
        {rotulo}
      </p>
      {ajuda && (
        <p id={`${id}-ajuda`} className={`break-words text-xs ${texto2}`}>
          {ajuda}
        </p>
      )}
      {arquivo && (
        <p className="flex min-w-0 flex-wrap items-center gap-2 rounded-md border border-border bg-secondary px-3 py-2 text-sm">
          {ehFoto(arquivo) ? <Camera className="h-4 w-4 flex-none" aria-hidden="true" /> : <FileText className="h-4 w-4 flex-none" aria-hidden="true" />}
          <span className="min-w-0 flex-1 basis-40 [overflow-wrap:anywhere]">
            {arquivo.name} <span className={`text-xs ${texto2}`}>({tamanhoDoArquivo(arquivo.size)})</span>
          </span>
          <Button type="button" size="sm" variant="ghost" disabled={parado} onClick={() => aoMudar(null)}>
            Tirar
          </Button>
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <label className={botao}>
          <Camera className="mr-2 h-4 w-4 flex-none" aria-hidden="true" />
          {arquivo ? 'Tirar outra foto' : 'Tirar foto'}
          <input type="file" accept="image/*" capture="environment" className="sr-only" disabled={parado} onChange={(e) => void escolher(e)} />
        </label>
        <label className={botao}>
          <Paperclip className="mr-2 h-4 w-4 flex-none" aria-hidden="true" />
          {arquivo ? 'Trocar o arquivo' : 'Escolher arquivo'}
          <input type="file" accept={ACEITA_O_ARQUIVO} className="sr-only" disabled={parado} onChange={(e) => void escolher(e)} />
        </label>
      </div>
      {(erro || preparando) && (
        <p role={erro ? 'alert' : 'status'} className={cn('break-words rounded-md px-3 py-2 text-sm', erro ? 'bg-destructive/10' : 'bg-secondary')}>
          {erro || 'Preparando a foto…'}
        </p>
      )}
    </div>
  );
}

/** A foto ou o PDF que já está guardado, numa aba nova. */
export function VerArquivo({ url, children }: { url: string; children: React.ReactNode }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-2 text-sm font-semibold underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <FileText className="h-4 w-4 flex-none" aria-hidden="true" />
      {children}
    </a>
  );
}
