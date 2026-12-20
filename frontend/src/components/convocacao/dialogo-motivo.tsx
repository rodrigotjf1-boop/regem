'use client';

import { useState } from 'react';
import { ApiError } from '@/lib/api';
import { apiConvocacao } from '@/lib/api-convocacao';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';

// "REGISTRAR O MOTIVO" da mesma pessoa nos mesmos dias (frente 3 da contratação, fase 7; protótipo
// `mockups/regem-contratacao-intermitente.html`, aba "Convocação", linhas 4110–4121): o motivo de cada convocação da
// sequência fica gravado (de 3 a 500 letras), só onde ainda não tem — a que já tem recusa com 409 ("Já tem motivo.").

export function DialogoMotivo({
  convocacaoId,
  titulo,
  aoFechar,
  aoGravado,
}: {
  convocacaoId: string;
  /** "Ana Lima · sáb., 23/01/2027 · 19h às 3h". */
  titulo: string;
  aoFechar: () => void;
  aoGravado: () => void;
}) {
  const [motivo, setMotivo] = useState('');
  const [gravando, setGravando] = useState(false);
  const texto = motivo.trim();
  const pronto = texto.length >= 3 && texto.length <= 500;

  async function gravar() {
    setGravando(true);
    try {
      await apiConvocacao.motivo(convocacaoId, texto);
      toast.success('Motivo gravado na convocação.');
      aoGravado();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não deu para gravar o motivo. Tente de novo.');
      if (e instanceof ApiError && (e.status === 409 || e.status === 404)) aoGravado();
    } finally {
      setGravando(false);
    }
  }

  return (
    <Dialogo
      titulo="Registrar o motivo"
      fecharNoFundo={false}
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Cancelar
          </Button>
          <Button type="button" disabled={!pronto || gravando} onClick={() => void gravar()}>
            {gravando ? 'Gravando…' : 'Gravar o motivo'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p className="m-0 break-words font-semibold">{titulo}</p>
        <div className="space-y-1">
          <Label htmlFor="motivo-repeticao">Por que a mesma pessoa de novo neste dia? (fica gravado)</Label>
          <textarea
            id="motivo-repeticao"
            value={motivo}
            maxLength={500}
            onChange={(e) => setMotivo(e.target.value)}
            data-foco-inicial
            placeholder="Ex.: reforço do verão; é a única da função que pode à noite"
            className="min-h-[88px] w-full min-w-0 rounded-md border border-input bg-card px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
        <p className={`m-0 text-xs ${texto2}`}>
          Escala fixa com o rótulo de intermitente já anulou contrato na Justiça do Trabalho (TRT15, 2025). A alternância tem de ser real.
        </p>
      </div>
    </Dialogo>
  );
}
