'use client';

import { useId, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiCompras } from '@/lib/api-compras-prontas';
import { entregaDaRecusa, type EntregaDoFornecedor } from '@/lib/compras-prontas';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { dataCompleta } from '@/lib/notas-compra';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import { BOTAO_DO_PE, Secao } from '@/components/financeiro/contas/pecas';

// "PELO WHATSAPP DA LOJA", no cadastro do fornecedor: o Regem só escreve a ele por ali depois de ele dizer que aceita, e a pessoa anota o
// dia. O sim é daquele telefone: se o número do cadastro muda, pergunta-se de novo.

export function AceiteDoWhatsapp({ fornecedorId, e, aoMudar }: {
  fornecedorId: string;
  e: Pick<EntregaDoFornecedor, 'telefone' | 'aceite'>;
  aoMudar: (e: EntregaDoFornecedor) => void;
}) {
  const base = useId();
  const [dia, setDia] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [erro, setErro] = useState('');
  const irPara = useLevarOFoco();
  const { telefone, aceite } = e;

  async function guardar(em: string | null) {
    if (guardando) return;
    if (em !== null && (!em || em > hojeNaLoja())) {
      setErro('Diga o dia em que ele aceitou: hoje ou antes.');
      return irPara(`${base}-dia`);
    }
    setGuardando(true);
    setErro('');
    try {
      aoMudar(await apiCompras.anotarAceite(fornecedorId, em, telefone));
      setDia('');
      toast.success(em ? 'Anotado: ele aceita receber pelo WhatsApp da loja.' : 'Desfeito: o Regem não escreve mais a ele pelo WhatsApp.');
      irPara(`${base}-topo`);
    } catch (x) {
      // O telefone mudou enquanto a pessoa olhava: aparece o de agora.
      const agora = entregaDaRecusa(x instanceof ApiError ? x.details : null);
      if (agora) aoMudar(agora);
      setErro(handleApiError(x, 'Não consegui guardar agora. Nada mudou.'));
    } finally {
      setGuardando(false);
    }
  }

  const numero = telefone && <span className="whitespace-nowrap">{telefone}</span>;
  return (
    <Secao titulo="Pelo WhatsApp da loja">
      <div id={`${base}-topo`} tabIndex={-1} className="space-y-3 text-sm outline-none" data-aceite={!telefone ? 'sem-telefone' : aceite?.vale ? 'vale' : aceite ? 'de-outro-numero' : 'falta'}>
        {!telefone ? (
          <p className="break-words">Falta o telefone dele no cadastro. Até lá, o pedido vai por e-mail.</p>
        ) : aceite?.vale ? (
          <>
            <p className="break-words">
              Aceitou receber no {numero} em <span className="whitespace-nowrap">{dataCompleta(aceite.em)}</span>.{aceite.quem ? ` Quem anotou foi ${aceite.quem}.` : ''}
            </p>
            <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={guardando} onClick={() => void guardar(null)}>{guardando ? 'Desfazendo…' : 'Ele não aceita mais'}</Button>
          </>
        ) : (
          <>
            {aceite ? (
              <Faixa tom="aviso" titulo="O telefone dele mudou depois que ele aceitou." texto={`O sim de ${dataCompleta(aceite.em)} era de outro número. Confirme com ele no de agora e anote de novo.`} />
            ) : (
              <p className={`break-words ${texto2}`}>O Regem só escreve a ele pelo WhatsApp da loja depois de ele dizer que aceita.</p>
            )}
            <p className="break-words">Telefone do cadastro: {numero}</p>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-0 flex-1 basis-44 space-y-1">
                <Label htmlFor={`${base}-dia`}>O dia em que ele aceitou</Label>
                <Input id={`${base}-dia`} type="date" value={dia} max={hojeNaLoja()} aria-invalid={erro ? 'true' : undefined} aria-describedby={erro ? `${base}-erro` : undefined}
                  onChange={(x) => {
                    setDia(x.target.value);
                    setErro('');
                  }} />
              </div>
              <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={guardando} onClick={() => void guardar(dia)}>{guardando ? 'Guardando…' : 'Anotar que ele aceitou'}</Button>
            </div>
          </>
        )}
        {erro && <p id={`${base}-erro`} role="alert" className="break-words font-semibold text-destructive">{erro}</p>}
      </div>
    </Secao>
  );
}
