'use client';

import { useState } from 'react';
import { ApiError } from '@/lib/api';
import { apiConvocacao, reais, type ConvocacaoVista, type MotivoDoDesmarcar, type ResultadoDoDesmarcar } from '@/lib/api-convocacao';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Dialogo } from '@/components/ui/sobreposto';
import { cn } from '@/lib/utils';
import { deQuem } from '@/components/conta-do-dia/situacao';
import { Faixa, MandarPeloWhatsapp } from './pecas';

// "DESMARCAR O TURNO ACEITO?" (frente 3 da contratação, fase 7; protótipo `mockups/regem-contratacao-intermitente.html`, aba
// "Convocação", seção 5, linhas 4067–4108): o motivo, "Tem justo motivo?" e, sem ele, a conta do turno e a multa de 50% — a
// conta que o SERVIDOR fez (a tela só mostra). O desmarcar não volta atrás; a situação vista vai junto, e a que mudou no meio
// recusa com 409 ("abra de novo" — V141). Depois, o aviso à pessoa (ou o `wa.me` quando ele não saiu pelo WhatsApp da loja).

export function DialogoDesmarcar({
  convocacao,
  aoFechar,
  aoDesmarcada,
  aoVerConta,
}: {
  convocacao: ConvocacaoVista;
  aoFechar: () => void;
  aoDesmarcada: (r: ResultadoDoDesmarcar) => void;
  /** A conta da multa, em Contas do dia (fase 8). */
  aoVerConta: (convocacaoId: string) => void;
}) {
  const conta = convocacao.desmarcar;
  const [motivo, setMotivo] = useState<MotivoDoDesmarcar | ''>('');
  const [texto, setTexto] = useState('');
  const [justo, setJusto] = useState<boolean | null>(null);
  const [gravando, setGravando] = useState(false);
  const [feito, setFeito] = useState<ResultadoDoDesmarcar | null>(null);
  const primeiro = convocacao.nome.split(' ')[0] || convocacao.nome;
  const textoOk = motivo !== 'outro' || (texto.trim().length >= 1 && texto.trim().length <= 300);
  const pronto = !!motivo && textoOk && justo !== null;

  async function desmarcar() {
    if (!motivo || justo === null) return;
    setGravando(true);
    try {
      const r = await apiConvocacao.desmarcar(convocacao.id, {
        motivo,
        ...(motivo === 'outro' ? { texto: texto.trim() } : {}),
        justoMotivo: justo,
        situacaoVista: 'aceita',
      });
      setFeito(r);
      aoDesmarcada(r);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não deu para desmarcar. Tente de novo.');
      // A convocação mudou no meio (outra tela desmarcou, o turno começou): fecha para a lista reler.
      if (e instanceof ApiError && (e.status === 409 || e.status === 404)) aoFechar();
    } finally {
      setGravando(false);
    }
  }

  if (feito)
    return (
      <Dialogo
        titulo="Turno desmarcado"
        aoFechar={aoFechar}
        rodape={
          <>
            {feito.contaDaMulta && (
              <Button type="button" variant="outline" onClick={() => aoVerConta(convocacao.id)}>
                Ver em Contas do dia
              </Button>
            )}
            <Button type="button" onClick={aoFechar} data-foco-inicial>
              Fechar
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm">
          <Faixa tom={feito.envio === 'enviado' ? 'ok' : 'aviso'} titulo={feito.aviso}>
            O motivo, quem desmarcou e a multa, quando houver, ficam na convocação.
            {feito.contaDaMulta
              ? ` A multa entra na conta ${deQuem(primeiro, convocacao.sexo)} para pagar em até 30 dias: ${reais(feito.multaCentavos)}.`
              : feito.multaCentavos
                ? ` A multa é de ${reais(feito.multaCentavos)}, a pagar em até 30 dias.`
                : ''}
          </Faixa>
          {feito.envio !== 'enviado' && <MandarPeloWhatsapp motivo={feito.motivo} waMe={feito.waMe} />}
        </div>
      </Dialogo>
    );

  return (
    <Dialogo
      titulo="Desmarcar o turno aceito?"
      alerta
      fecharNoFundo={false}
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} data-foco-inicial>
            Voltar
          </Button>
          {justo === null ? (
            <Button type="button" disabled>
              Escolha se há justo motivo
            </Button>
          ) : (
            <Button type="button" variant="destructive" disabled={!pronto || gravando} onClick={() => void desmarcar()}>
              {gravando ? 'Desmarcando…' : justo ? 'Desmarcar o turno' : 'Desmarcar e registrar a multa'}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <p className="m-0 break-words">{conta?.texto}</p>
        <div className="space-y-1">
          <Label htmlFor="desmarcar-motivo">Motivo</Label>
          <Select id="desmarcar-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value as MotivoDoDesmarcar | '')} className="w-full min-w-0">
            <option value="">Escolha o motivo</option>
            {(conta?.motivos ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.rotulo}
              </option>
            ))}
          </Select>
        </div>
        {motivo === 'outro' && (
          <div className="space-y-1">
            <Label htmlFor="desmarcar-texto">Escreva o motivo</Label>
            <textarea
              id="desmarcar-texto"
              value={texto}
              maxLength={300}
              onChange={(e) => setTexto(e.target.value)}
              className="min-h-[72px] w-full min-w-0 rounded-md border border-input bg-card px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
        )}
        <div className="space-y-2" role="group" aria-labelledby="desmarcar-justo">
          <p id="desmarcar-justo" className="m-0 font-bold">
            Tem justo motivo?
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {[
              { v: true, titulo: 'Sim, tem justo motivo', apoio: 'sem multa; o motivo fica gravado' },
              { v: false, titulo: 'Não tem justo motivo', apoio: `a loja paga a multa de 50% para ${primeiro}` },
            ].map((o) => (
              <button
                key={String(o.v)}
                type="button"
                aria-pressed={justo === o.v}
                onClick={() => setJusto(o.v)}
                className={cn(
                  'min-h-11 min-w-0 break-words rounded-md border px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  justo === o.v ? 'border-primary bg-primary/15 font-bold' : 'border-input bg-card hover:bg-secondary',
                )}
              >
                {o.titulo}
                <span className={`block text-xs font-normal ${texto2}`}>{o.apoio}</span>
              </button>
            ))}
          </div>
        </div>
        {justo === false && conta && (
          <div className="space-y-2">
            <dl className="m-0 space-y-1 rounded-md border border-border bg-secondary px-3 py-2">
              <div className="flex flex-wrap justify-between gap-x-3">
                <dt className="min-w-0">A conta do turno, a que seria devida</dt>
                <dd className="m-0 font-mono font-semibold">{reais(conta.contaCentavos)}</dd>
              </div>
              <div className="flex flex-wrap justify-between gap-x-3 font-bold">
                <dt className="min-w-0">Multa de 50%, para {primeiro}</dt>
                <dd className="m-0 font-mono">{reais(conta.multaCentavos)}</dd>
              </div>
            </dl>
            <p className={`m-0 text-xs ${texto2}`}>
              Paga em até 30 dias, e a lei permite compensar no mesmo prazo (CLT, art. 452-A §4º). A multa vale para os dois lados. A base
              (a conta inteira do turno ou só as horas e o adicional, {reais(conta.baseAlternativa.centavos)}, que daria{' '}
              {reais(conta.baseAlternativa.multaCentavos)}) fica a confirmar com a contabilidade.
            </p>
          </div>
        )}
        {justo === true && (
          <p className={`m-0 text-xs ${texto2}`}>O que vale como justo motivo fica a confirmar com a contabilidade. O motivo fica gravado com quem desmarcou.</p>
        )}
      </div>
    </Dialogo>
  );
}
