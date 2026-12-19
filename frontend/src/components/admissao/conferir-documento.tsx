'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiAdmissao, type DocumentoDaAdmissao } from '@/lib/api-admissao';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';

// "CONFERIR O DOCUMENTO" (gaveta da admissão): as fotos (ou o PDF) do documento com foto que a pessoa mandou pelo link, lidas
// pela rota do arquivo — decifrado pelo servidor, sem guardar no aparelho: o endereço local (`blob:`) sai da memória quando o
// diálogo fecha. "Bate" ou "Não bate" grava a conferência; o servidor refaz a lista do que falta.

type Arquivo = { doc: DocumentoDaAdmissao; estado: 'lendo' | 'ok' | 'erro'; url?: string };

const NOME_DO_LADO: Record<string, string> = { doc_frente: 'Frente', doc_verso: 'Verso' };

export function ConferirDocumento({
  admissaoId,
  nome,
  documentos,
  aoFechar,
  aoConferido,
}: {
  admissaoId: string;
  nome: string;
  documentos: DocumentoDaAdmissao[];
  aoFechar: () => void;
  aoConferido: () => void;
}) {
  const lados = documentos.filter((d) => d.tipo === 'doc_frente' || d.tipo === 'doc_verso').sort((a, b) => a.tipo.localeCompare(b.tipo));
  const [arquivos, setArquivos] = useState<Arquivo[]>(() => lados.map((doc) => ({ doc, estado: 'lendo' })));
  const [gravando, setGravando] = useState(false);
  const urls = useRef<string[]>([]);
  const vivo = useRef(true);

  const lerUm = useCallback(
    async (doc: DocumentoDaAdmissao) => {
      setArquivos((xs) => xs.map((a) => (a.doc.id === doc.id ? { doc, estado: 'lendo' } : a)));
      try {
        const url = await apiAdmissao.documentoUrl(admissaoId, doc.id);
        if (!vivo.current) {
          URL.revokeObjectURL(url);
          return;
        }
        urls.current.push(url);
        setArquivos((xs) => xs.map((a) => (a.doc.id === doc.id ? { doc, estado: 'ok', url } : a)));
      } catch {
        if (vivo.current) setArquivos((xs) => xs.map((a) => (a.doc.id === doc.id ? { doc, estado: 'erro' } : a)));
      }
    },
    [admissaoId],
  );

  useEffect(() => {
    vivo.current = true;
    for (const d of lados) void lerUm(d);
    return () => {
      vivo.current = false;
      for (const u of urls.current) URL.revokeObjectURL(u);
      urls.current = [];
    };
    // Lê uma vez ao abrir; a lista de documentos é a da gaveta naquele momento.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [admissaoId]);

  async function conferir(conferencia: 'ok' | 'recusado') {
    setGravando(true);
    try {
      await apiAdmissao.conferirDocumento(admissaoId, conferencia);
      toast.success(conferencia === 'ok' ? 'Documento conferido. Na lista do que falta, o documento ficou feito.' : 'Anotado: o documento não bate. Peça fotos novas com um link novo.');
      aoConferido();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não deu para gravar a conferência. Tente de novo.');
    } finally {
      setGravando(false);
    }
  }

  return (
    <Dialogo
      titulo={`Documento com foto · ${nome}`}
      aoFechar={aoFechar}
      largura="lg"
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} data-foco-inicial>
            Cancelar
          </Button>
          <Button type="button" variant="outline" disabled={gravando || lados.length === 0} onClick={() => void conferir('recusado')}>
            Não bate
          </Button>
          <Button type="button" disabled={gravando || lados.length === 0} onClick={() => void conferir('ok')}>
            Bate
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p className="m-0">Confira se o rosto e o nome batem.</p>
        {lados.length === 0 && <p className={`m-0 ${texto2}`}>O documento ainda não chegou pelo link.</p>}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {arquivos.map((a) => {
            const lado = NOME_DO_LADO[a.doc.tipo] ?? a.doc.tipo;
            const ehPdf = a.doc.mime === 'application/pdf';
            return (
              <figure key={a.doc.id} className="m-0 min-w-0 space-y-1 rounded-lg border border-border p-2">
                <figcaption className="font-bold">{lado}</figcaption>
                {a.estado === 'lendo' && <p className={`m-0 ${texto2}`}>Abrindo…</p>}
                {a.estado === 'erro' && (
                  <p role="alert" className="m-0 flex flex-wrap items-center gap-2">
                    Não deu para abrir o arquivo.
                    <Button type="button" variant="outline" size="sm" onClick={() => void lerUm(a.doc)}>
                      Tentar de novo
                    </Button>
                  </p>
                )}
                {a.estado === 'ok' && a.url && !ehPdf && (
                  // eslint-disable-next-line @next/next/no-img-element -- endereço local (blob:), o otimizador do Next não serve
                  <img src={a.url} alt={`Documento com foto de ${nome}, ${lado.toLowerCase()}`} className="max-h-[60vh] w-full rounded object-contain" />
                )}
                {a.estado === 'ok' && a.url && ehPdf && (
                  <a href={a.url} target="_blank" rel="noopener noreferrer" className="font-semibold underline underline-offset-2">
                    Abrir o PDF ({lado.toLowerCase()})
                  </a>
                )}
              </figure>
            );
          })}
        </div>
      </div>
    </Dialogo>
  );
}
