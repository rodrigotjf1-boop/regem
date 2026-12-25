'use client';

import { texto2 } from '@/components/ui/lista';
import { toast } from '@/lib/toast';
import { apiVencimentos } from '@/lib/api-vencimentos';
import { mensagemDoErro } from './partes';

// VENCIMENTOS — as peças que a gaveta do papel e o leitor de documentos dividem: a linha "nome: valor", a seção, a faixa da
// situação e abrir um arquivo em outra aba.

/**
 * Abre os bytes numa aba nova (o PDF e a foto o navegador mostra); bloqueada a aba, baixa o arquivo. A aba nasce no clique, antes da
 * leitura: aberta depois, o navegador a trataria como janela que ninguém pediu.
 */
export async function abrirEmOutraAba(buscar: () => Promise<Blob>, nome: string, pagina?: number | null) {
  const aba = window.open('', '_blank');
  try {
    const blob = await buscar();
    const url = URL.createObjectURL(blob);
    // O leitor de PDF do navegador entende `#page=N`; na foto, ele ignora.
    if (aba) aba.location.href = pagina ? `${url}#page=${pagina}` : url;
    else {
      const link = document.createElement('a');
      link.href = url;
      link.download = nome;
      document.body.appendChild(link);
      link.click();
      link.remove();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    aba?.close();
    toast.error(mensagemDoErro(e, 'Não consegui abrir o arquivo agora. Tente de novo.'));
  }
}

/** O arquivo do papel guardado. A abertura fica anotada no servidor. */
export const abrirArquivo = (id: string, nome: string, pagina?: number | null) => abrirEmOutraAba(() => apiVencimentos.arquivo(id), nome, pagina);

export function Linha({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="contents">
      <dt className={`text-sm font-bold ${texto2}`}>{rotulo}</dt>
      <dd className="min-w-0 break-words text-sm">{children}</dd>
    </div>
  );
}

export function Secao({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 border-t border-border pt-4 first:border-t-0 first:pt-0">
      <h3 className="font-display text-base font-bold">{titulo}</h3>
      {children}
    </section>
  );
}

const COR_DA_FAIXA = {
  critico: 'border-destructive bg-destructive/10',
  aviso: 'border-warn bg-warn/10',
  info: 'border-info bg-info/10',
  ok: 'border-ok bg-ok/10',
  neutro: 'border-input bg-secondary',
};

export function Faixa({ tom, titulo, children }: { tom: keyof typeof COR_DA_FAIXA; titulo: string; children?: React.ReactNode }) {
  return (
    <div className={`rounded-md border-l-4 p-3 text-sm ${COR_DA_FAIXA[tom]}`} role={tom === 'critico' || tom === 'aviso' ? 'alert' : 'status'}>
      <b className="block">{titulo}</b>
      {children && <span className="block">{children}</span>}
    </div>
  );
}
