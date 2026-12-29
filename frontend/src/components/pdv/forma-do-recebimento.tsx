'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Users } from 'lucide-react';
import { IconeDaForma } from '@/components/pdv/balcao/icone-da-forma';
import { ConferenciaPixTransferido } from '@/components/pdv/conferencia-pix-transferido';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InputMoeda } from '@/components/ui/input-moeda';
import { api } from '@/lib/api';
import { notasSugeridas } from '@/lib/balcao';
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
//
// NA RETIRADA a janela é a do balcão (pedido do dono, 29/12/2026: "deveria ter as mesmas opções do PDV, formas de pagamento, quando
// dinheiro colocar valor e informar troco, opção de dividir conta"): os botões grandes com o ícone, o dinheiro recebido com as notas e o
// troco, e o "Dividir conta" do balcão (`aoDividirConta`). No delivery continua a conferência do que o entregador trouxe.

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const emTexto = (n: number) => n.toFixed(2).replace('.', ',');
const centavos = (texto: string) => {
  const v = lerValorDigitado(texto);
  return v !== null && Number.isFinite(v) ? Math.round(v * 100) : 0;
};

type Linha = { forma: string; valor: string };

const BOTAO_DA_FORMA =
  'flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-lg border-2 px-2 py-1.5 text-center text-base font-bold leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
/** O botão "Dividir conta" da janela: é para ele que o foco volta quando a divisão fecha. */
export const ID_DIVIDIR_CONTA = 'dividir-a-conta-do-pedido';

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
export function useRecebimento({ naPorta, cadastro, total, recebidoOpcional = false }: {
  naPorta?: ParteNaPorta[] | null;
  cadastro: FormaDoCadastro[];
  total: number;
  /** Como no balcão: o dinheiro recebido começa em branco, e em branco é o valor certo (sem troco). */
  recebidoOpcional?: boolean;
}) {
  // As formas ficam as da abertura: a lista relida por trás não troca o que a pessoa está escolhendo.
  const [formas] = useState(() => formasParaReceber(cadastro));
  const [comeco] = useState(() => {
    const c = comecoDoRecebimento(naPorta, formas, total);
    return { ...c, linhas: c.linhas.map((l) => ({ ...l, valor: l.valor.replace('.', ',') })) };
  });
  const [dividir, setDividir] = useState(comeco.dividir);
  const [forma, setForma] = useState(comeco.forma);
  const [linhas, setLinhas] = useState<Linha[]>(comeco.linhas);
  const [valor, setValor] = useState(recebidoOpcional ? '' : emTexto(total));
  const [pix, setPix] = useState(CONFERENCIA_VAZIA);

  const totalCent = Math.round(total * 100);
  const partes = linhas.filter((l) => l.forma || centavos(l.valor) > 0);
  const restanteCent = totalCent - linhas.reduce((s, l) => s + centavos(l.valor), 0);
  const temPix = dividir ? partes.some((l) => ehPixTransferido(l.forma)) : ehPixTransferido(forma);
  // Dinheiro a menos NÃO quita o pedido (CAR-C-04): o botão espera e o servidor também recusa.
  const emBranco = recebidoOpcional && !valor.trim();
  const emDinheiro = !dividir && ehDinheiro(forma, formas);
  const faltaDinheiroCent = emDinheiro && !emBranco ? Math.max(0, totalCent - centavos(valor)) : 0;
  const trocoCent = emDinheiro && !emBranco ? Math.max(0, centavos(valor) - totalCent) : 0;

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

  return { formas, naPorta: naPorta ?? [], grupo: comeco.grupo, totalCent, dividir, setDividir, forma, setForma, linhas, setLinhas, valor, setValor, pix, setPix, temPix, restanteCent, trocoCent, falta, corpo };
}
export type Recebimento = ReturnType<typeof useRecebimento>;

export function FormaDoRecebimento({ r, comValor = false, aoDividirConta }: {
  r: Recebimento;
  comValor?: boolean;
  /** Ligado = a janela do balcão (a retirada): quem usa abre o "Dividir conta" do balcão. */
  aoDividirConta?: () => void;
}) {
  const id = useId();
  const { formas, linhas, setLinhas } = r;
  const dinheiro = ehDinheiro(r.forma, formas);
  const comoNoBalcao = !!aoDividirConta;
  // As notas de sempre e a que o cliente disse no pedido ("troco para R$ 100,00").
  const totalDoPedido = r.totalCent / 100;
  const disse = r.naPorta.map((p) => Number(p.trocoPara) || 0).filter((v) => v > totalDoPedido);
  const notas = [...new Set([...notasSugeridas(totalDoPedido), ...disse])].sort((a, b) => a - b);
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
            {comoNoBalcao ? (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,7rem),1fr))] gap-2">
                {formas.map((f) => (
                  <button key={f.nome} type="button" onClick={() => r.setForma(f.nome)} aria-pressed={r.forma === f.nome} className={cn(BOTAO_DA_FORMA, r.forma === f.nome ? 'border-primary bg-primary/15 text-foreground' : 'border-input bg-card hover:bg-secondary')}>
                    <IconeDaForma tipo={f.tipo} />
                    <span className="max-w-full break-words">{f.nome}</span>
                  </button>
                ))}
                <button id={ID_DIVIDIR_CONTA} type="button" onClick={aoDividirConta} className={cn(BOTAO_DA_FORMA, 'border-dashed border-input bg-card hover:bg-secondary')}>
                  <Users className="h-5 w-5 flex-none" aria-hidden="true" />
                  <span className="max-w-full break-words">Dividir conta</span>
                </button>
              </div>
            ) : (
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
            )}
          </div>
          {diferenteDoPedido(r.grupo, r.forma, formas) && (
            <p className="text-sm" role="status">Diferente do pedido. O caixa registra <b>{r.forma}</b>.</p>
          )}
          {comoNoBalcao && dinheiro && (
            <div role="group" aria-label="Dinheiro recebido" className="flex flex-wrap items-center gap-2">
              {/* O campo guarda "100.00"; a janela lê "100,00", como o digitado. */}
              <InputMoeda ariaLabel="Valor recebido em dinheiro" value={r.valor ? centavos(r.valor) / 100 : ''} onChange={(v) => r.setValor(v ? emTexto(Number(v)) : '')} placeholder="recebido" className="w-36" />
              {notas.map((nota) => (
                <button key={nota} type="button" onClick={() => r.setValor(emTexto(nota))} className="min-h-12 rounded-full border border-input bg-card px-3 font-mono text-base font-bold hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  {brl(nota)}
                </button>
              ))}
            </div>
          )}
          {comValor && dinheiro && (
            <div>
              <label htmlFor={`${id}-valor`} className="mb-1 block text-sm font-medium">Valor recebido</label>
              <Input id={`${id}-valor`} value={r.valor} inputMode="decimal" onChange={(e) => r.setValor(e.target.value)} />
              <p className="mt-1 text-sm">Troco: <span className="font-mono">{brl(r.trocoCent / 100)}</span></p>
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
      {/* No balcão quem divide é o "Dividir conta"; o pedido que já chegou em duas formas abre dividido, e aqui dá para desfazer. */}
      {(!comoNoBalcao || r.dividir) && (
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5 flex-none accent-primary" checked={r.dividir} onChange={(e) => dividir(e.target.checked)} />
          Dividir pagamento (mais de uma forma)
        </label>
      )}
      {/* O que falta do Pix a conferência já escreve. */}
      {r.falta && !(r.temPix && r.falta === faltaNaConferencia(r.pix)) && <p className="text-sm font-semibold" role="status">{r.falta}</p>}
    </div>
  );
}
