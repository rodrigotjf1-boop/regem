'use client';

import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialogo } from '@/components/ui/sobreposto';
import { ApiError } from '@/lib/api';
import { apiLeitor } from '@/lib/api-leitor';
import type { PapelDetalhe } from '@/lib/api-vencimentos';
import { toast } from '@/lib/toast';
import { mensagemDoErro } from '../partes';

// LEITOR DE DOCUMENTOS — o auto de infração resolvido: a defesa entregue ou a multa paga, com o dia e o protocolo. O Regem não entrega
// nem paga: ele anota, e os avisos param. Dá para desfazer na gaveta do papel.

export type ComoResolveu = 'defesa' | 'multa';

export function DialogoEncerrar({ p, como, aoFechar, aoMudar }: { p: PapelDetalhe; como: ComoResolveu; aoFechar: () => void; aoMudar: () => void }) {
  const [dia, setDia] = useState(p.hoje);
  const [protocolo, setProtocolo] = useState('');
  const [semNumero, setSemNumero] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const id = useId();
  const defesa = como === 'defesa';
  const desconto = p.leitura?.situacao === 'lida' ? p.leitura.ficha?.campos.find((c) => c.chave === 'desc') : undefined;
  const falta = !dia
    ? 'Escolha o dia.'
    : dia > p.hoje
      ? 'O dia é hoje ou antes.'
      : defesa && !semNumero && !protocolo.trim()
        ? 'Escreva o número do protocolo, ou marque que não tem.'
        : null;

  const anotar = async () => {
    if (falta || enviando) return;
    setEnviando(true);
    setErro(null);
    try {
      const numero = protocolo.trim();
      const r = await apiLeitor.encerrar(p.id, { como, dia, ...(defesa && semNumero ? { semProtocolo: true } : numero ? { protocolo: numero } : {}) });
      toast.success(`${r.encerrado.frase}.`);
      aoMudar();
    } catch (e) {
      const msg = mensagemDoErro(e, 'Não deu para anotar agora. Tente de novo.');
      // Alguém já resolveu, ou o papel mudou: a gaveta mostra como ele está agora.
      if (e instanceof ApiError && (e.code === 'LEITOR_JA_ENCERRADO' || e.code === 'VENCIMENTO_MUDOU')) {
        toast.error(msg);
        aoMudar();
      } else setErro(msg);
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Dialogo
      titulo={defesa ? 'Já entreguei a defesa' : 'Já paguei a multa'}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Cancelar
          </Button>
          <Button type="button" disabled={!!falta || enviando} onClick={() => void anotar()}>
            {enviando ? 'Anotando…' : 'Anotar'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="break-words text-sm">
          {p.nome}
          {p.numero ? ` ${p.numero}` : ''} · {p.loja}
        </p>
        <div className="max-w-60 space-y-1">
          <Label htmlFor={`${id}-dia`}>{defesa ? 'Em que dia foi entregue' : 'Em que dia foi paga'}</Label>
          <Input id={`${id}-dia`} type="date" max={p.hoje} value={dia} onChange={(e) => setDia(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-protocolo`}>{defesa ? 'Número do protocolo' : 'Número do protocolo (opcional)'}</Label>
          <Input
            id={`${id}-protocolo`}
            value={protocolo}
            maxLength={60}
            autoComplete="off"
            disabled={defesa && semNumero}
            onChange={(e) => setProtocolo(e.target.value)}
          />
          {defesa && (
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="h-5 w-5 accent-primary"
                checked={semNumero}
                onChange={(e) => {
                  setSemNumero(e.target.checked);
                  if (e.target.checked) setProtocolo('');
                }}
              />
              Não tenho o número
            </label>
          )}
        </div>
        {!defesa && desconto?.partes.desiste === true && <p className="text-sm">O papel diz que pagar com o desconto é desistir da defesa.</p>}
        <p className="text-sm">{falta ?? 'Os avisos deste papel param. Dá para desfazer depois.'}</p>
        {erro && (
          <p role="alert" className="break-words text-sm font-semibold">
            {erro}
          </p>
        )}
      </div>
    </Dialogo>
  );
}
