'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ConferenciaPixTransferido } from '@/components/pdv/conferencia-pix-transferido';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import {
  chaveDoDono, comecoDoRecebimento, diferenteDoPedido, ehDinheiro, formaParaEnviar, formasParaReceber, textoDoPedido,
  type FormaDoCadastro, type ParteNaPorta,
} from '@/lib/forma-recebida';
import { comAConferencia, conferenciaParaEnviar, CONFERENCIA_VAZIA, ehPixTransferido, faltaNaConferencia, type CorpoDoRecebimento } from '@/lib/pix-transferido';
import { cn } from '@/lib/utils';
import { lerValorDigitado } from '@/lib/valor-digitado';

// RECEBER UM PEDIDO (ERR-2061, 27/12/2026; protótipo `mockups/regem-caixa-que-bate.html`, FT-1): a mesma peça em "Finalizar e pagar" do
// delivery e em "Cobrar e entregar" da retirada. Abre com a forma que o cliente escolheu no pedido, oferece as formas ligadas no
// cadastro e segura o botão enquanto falta alguma coisa — com o que falta escrito.

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const emTexto = (n: number) => n.toFixed(2).replace('.', ',');
const centavos = (texto: string) => {
  const v = lerValorDigitado(texto);
  return v !== null && Number.isFinite(v) ? Math.round(v * 100) : 0;
};

type Linha = { forma: string; valor: string };

/** As formas do cadastro, lidas quando a janela abre. `null` = lendo. Sem o cadastro, as de sempre: não trava o recebimento. */
export function useFormasDoCadastro(ligado: boolean): FormaDoCadastro[] | null {
  const [formas, setFormas] = useState<FormaDoCadastro[] | null>(null);
  useEffect(() => {
    if (!ligado) return;
    let valendo = true;
    api
      .formasPagamento()
      .then((f: any) => valendo && setFormas(Array.isArray(f) ? f : [])) // eslint-disable-line @typescript-eslint/no-explicit-any
      .catch(() => valendo && setFormas([]));
    return () => {
      valendo = false;
    };
  }, [ligado]);
  return formas;
}

/**
 * O estado do recebimento de UM pedido. Quem usa põe `key={pedido.id}` na janela: sem ela, a forma e o valor do pedido anterior
 * ficavam no próximo da fila (ERR-2061).
 */
export function useRecebimento({ naPorta, cadastro, total }: { naPorta?: ParteNaPorta[] | null; cadastro: FormaDoCadastro[]; total: number }) {
  // As formas ficam as da abertura: a lista relida por trás não troca o que a pessoa está escolhendo.
  const [formas] = useState(() => formasParaReceber(cadastro));
  const [comeco] = useState(() => {
    const c = comecoDoRecebimento(naPorta, formas, total);
    return { ...c, linhas: c.linhas.map((l) => ({ ...l, valor: l.valor.replace('.', ',') })) };
  });
  const [dividir, setDividir] = useState(comeco.dividir);
  const [forma, setForma] = useState(comeco.forma);
  const [linhas, setLinhas] = useState<Linha[]>(comeco.linhas);
  const [valor, setValor] = useState(emTexto(total));
  const [pix, setPix] = useState(CONFERENCIA_VAZIA);

  const totalCent = Math.round(total * 100);
  const partes = linhas.filter((l) => l.forma || centavos(l.valor) > 0);
  const restanteCent = totalCent - linhas.reduce((s, l) => s + centavos(l.valor), 0);
  const temPix = dividir ? partes.some((l) => ehPixTransferido(l.forma)) : ehPixTransferido(forma);
  // Dinheiro a menos NÃO quita o pedido (CAR-C-04): o botão espera e o servidor também recusa.
  const faltaDinheiroCent = !dividir && ehDinheiro(forma, formas) ? Math.max(0, totalCent - centavos(valor)) : 0;

  const falta = (() => {
    if (dividir) {
      if (partes.some((l) => !l.forma)) return 'Escolha a forma de cada parte.';
      if (partes.some((l) => centavos(l.valor) <= 0)) return 'Informe o valor de cada parte.';
      if (restanteCent !== 0) return `${restanteCent > 0 ? 'Faltam' : 'Passou'} ${brl(Math.abs(restanteCent) / 100)} para fechar o total.`;
    } else if (!forma) return 'Escolha com que forma o cliente pagou.';
    else if (faltaDinheiroCent > 0) return `Faltam ${brl(faltaDinheiroCent / 100)}.`;
    return temPix ? faltaNaConferencia(pix) : '';
  })();

  /** `comValor`: a conferência do delivery diz quanto o entregador trouxe em dinheiro. */
  const corpo = (comValor: boolean): CorpoDoRecebimento => {
    if (dividir) return { pagamentos: comAConferencia(partes.map((l) => ({ forma: formaParaEnviar(l.forma, formas), valor: centavos(l.valor) / 100 })), pix, false) };
    return {
      forma: formaParaEnviar(forma, formas),
      ...(comValor && ehDinheiro(forma, formas) ? { valorRecebido: centavos(valor) / 100 } : {}),
      ...(temPix ? { conferencia: conferenciaParaEnviar(pix, false) } : {}),
    };
  };

  return { formas, naPorta: naPorta ?? [], grupo: comeco.grupo, totalCent, dividir, setDividir, forma, setForma, linhas, setLinhas, valor, setValor, pix, setPix, temPix, restanteCent, falta, corpo };
}
export type Recebimento = ReturnType<typeof useRecebimento>;

export function FormaDoRecebimento({ r, comValor = false }: { r: Recebimento; comValor?: boolean }) {
  const id = useId();
  const { formas, linhas, setLinhas } = r;
  const dinheiro = ehDinheiro(r.forma, formas);
  const trocoCent = dinheiro ? Math.max(0, centavos(r.valor) - r.totalCent) : 0;
  const mudarLinha = (i: number, parte: Partial<Linha>) => setLinhas(linhas.map((l, j) => (j === i ? { ...l, ...parte } : l)));

  // Dividir começa do que já estava escolhido; a parte que falta entra na linha nova.
  const jaDividiu = useRef(r.dividir);
  const dividir = (ligado: boolean) => {
    if (ligado && !jaDividiu.current && r.forma) setLinhas([{ forma: r.forma, valor: emTexto(r.totalCent / 100) }]);
    if (ligado) jaDividiu.current = true;
    r.setDividir(ligado);
  };

  return (
    <div className="space-y-3">
      {r.naPorta.length > 0 && (
        <p className="rounded-md bg-secondary px-3 py-2 text-sm">
          <b>No pedido:</b> {r.naPorta.map((p) => (r.naPorta.length > 1 ? `${textoDoPedido(p)} (${brl(p.valor)})` : textoDoPedido(p))).join(' + ')}
        </p>
      )}
      {!r.dividir ? (
        <>
          <div role="group" aria-labelledby={`${id}-forma`}>
            <p id={`${id}-forma`} className="mb-1 text-sm font-medium">Forma recebida</p>
            <div className="flex flex-wrap gap-2">
              {formas.map((f) => (
                <button
                  key={f.nome}
                  type="button"
                  onClick={() => r.setForma(f.nome)}
                  aria-pressed={r.forma === f.nome}
                  className={cn('min-h-11 max-w-full break-words rounded-lg border px-3 py-1.5 text-left text-sm', r.forma === f.nome ? 'border-primary bg-primary/10 font-semibold' : 'border-border')}
                >
                  {f.nome}
                </button>
              ))}
            </div>
          </div>
          {diferenteDoPedido(r.grupo, r.forma, formas) && (
            <p className="text-sm" role="status">Diferente do pedido. O caixa registra <b>{r.forma}</b>.</p>
          )}
          {comValor && dinheiro && (
            <div>
              <label htmlFor={`${id}-valor`} className="mb-1 block text-sm font-medium">Valor recebido</label>
              <Input id={`${id}-valor`} value={r.valor} inputMode="decimal" onChange={(e) => r.setValor(e.target.value)} />
              <p className="mt-1 text-sm">Troco: <span className="font-mono">{brl(trocoCent / 100)}</span></p>
            </div>
          )}
        </>
      ) : (
        <div className="space-y-2">
          {linhas.map((l, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <select
                className="h-11 min-w-0 flex-[2] basis-40 rounded-md border border-input bg-card px-2 text-sm"
                value={l.forma}
                onChange={(e) => mudarLinha(i, { forma: e.target.value })}
                aria-label={`Forma da parte ${i + 1}`}
              >
                <option value="">Escolha a forma…</option>
                {formas.map((f) => <option key={f.nome} value={f.nome}>{f.nome}</option>)}
              </select>
              {/* O valor e o "×" quebram juntos: no celular, os dois ficam embaixo da forma. */}
              <div className="flex min-w-0 flex-1 basis-40 items-center gap-2">
                <Input className="min-w-0 flex-1 text-right" inputMode="decimal" placeholder="0,00" value={l.valor} onChange={(e) => mudarLinha(i, { valor: e.target.value })} aria-label={`Valor da parte ${i + 1}`} />
                {linhas.length > 1 && (
                  <button type="button" onClick={() => setLinhas(linhas.filter((_, j) => j !== i))} className="grid h-11 w-11 flex-none place-items-center rounded-md text-destructive hover:bg-secondary" aria-label={`Tirar a parte ${i + 1}`}>×</button>
                )}
              </div>
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <Button type="button" variant="outline" size="sm" onClick={() => setLinhas([...linhas, { forma: '', valor: r.restanteCent > 0 ? emTexto(r.restanteCent / 100) : '' }])}>
              ＋ adicionar forma
            </Button>
            {r.restanteCent === 0 && <span className="text-ok">fecha o total ✓</span>}
          </div>
        </div>
      )}
      {r.temPix && <ConferenciaPixTransferido valor={r.pix} aoMudar={r.setPix} chave={chaveDoDono(formas)} />}
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" className="h-5 w-5 flex-none accent-primary" checked={r.dividir} onChange={(e) => dividir(e.target.checked)} />
        Dividir pagamento (mais de uma forma)
      </label>
      {/* O que falta do Pix a conferência já escreve. */}
      {r.falta && !(r.temPix && r.falta === faltaNaConferencia(r.pix)) && <p className="text-sm font-semibold" role="status">{r.falta}</p>}
    </div>
  );
}
