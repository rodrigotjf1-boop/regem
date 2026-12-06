'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import { toast } from '@/lib/toast';
import { MOTIVO_DA_PREVIA, RECUSAS_QUE_RELEEM, enviarCorrecao, usePreviaDaCorrecao } from '@/lib/correcao-do-estoque';
import { numero, reais, type ResultadoDoDesfazerRecebimento } from '@/lib/movimentacoes';
import { CampoMotivo, MOTIVO_VAZIO, motivoDe } from './campo-motivo';
import { CampoSenhaGestor } from './campo-senha-gestor';

const SENHA = new Set(['SENHA_ERRADA', 'SENHA_TRAVADA', 'SENHA_OBRIGATORIA']);
const MOTIVOS = ['Nota recebida no lugar errado', 'Vários itens com a embalagem errada', 'Nota lançada em dobro'];
const EPS = 1e-9;
/** Quantos itens a prévia mostra antes do "ver todos" (o protótipo: três e "e mais N itens"). */
const PRIMEIROS = 3;

/**
 * DESFAZER O RECEBIMENTO INTEIRO (MV-9, M3): cada entrada viva do pedido ou da nota é estornada (o lote zera, o custo médio é
 * refeito) e o documento volta a "A conferir" para ser recebido de novo. A conta a pagar não muda (MV-8). Recusa com uma
 * contagem posterior de qualquer item (MV-6). A prévia é a conta do servidor; desfazer pede o motivo e a senha de quem libera.
 */
export function DialogoDesfazerRecebimento({
  tipo,
  id,
  nome,
  verValores,
  aoFechar,
  aoFeito,
}: {
  tipo: 'pedido' | 'nota';
  id: string;
  /** Como o documento aparece no título ("NF 1.832", "Compras de sexta"). */
  nome: string;
  verValores: boolean;
  aoFechar: (reler: boolean) => void;
  aoFeito: (r: ResultadoDoDesfazerRecebimento) => void;
}) {
  const ePedido = tipo === 'pedido';
  const [motivo, setMotivo] = useState(MOTIVO_VAZIO);
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [erroSenha, setErroSenha] = useState<string | null>(null);
  const [reler, setReler] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [todos, setTodos] = useState(false);

  const motivoEscrito = motivoDe(motivo);
  const url = `/estoque/recebimento/${ePedido ? 'pedidos' : 'notas'}/${id}/desfazer`;
  // A prévia sai na hora (não depende do que a pessoa digita).
  const previa = usePreviaDaCorrecao<ResultadoDoDesfazerRecebimento>(url, { motivo: MOTIVO_DA_PREVIA });
  const pode = motivoEscrito.length >= 3 && senha.length > 0 && !enviando && !!previa.resultado;
  const itens = previa.resultado?.itens ?? [];
  const visiveis = todos ? itens : itens.slice(0, PRIMEIROS);

  async function desfazer(e: React.FormEvent) {
    e.preventDefault();
    if (!pode) return;
    setErro(null);
    setErroSenha(null);
    setEnviando(true);
    try {
      const r = await enviarCorrecao<ResultadoDoDesfazerRecebimento>(url, `desfazer-recebimento:${id}`, { motivo: motivoEscrito }, senha);
      toast.success(r.repetido ? 'Já estava desfeito por este pedido.' : ePedido ? 'Recebimento do pedido desfeito.' : 'Recebimento da nota desfeito.');
      aoFeito(r);
    } catch (err) {
      const codigo = String((err as { code?: unknown } | null)?.code ?? '');
      const msg = err instanceof Error ? err.message : 'Não consegui desfazer.';
      if (SENHA.has(codigo)) setErroSenha(msg);
      else setErro(msg);
      if (RECUSAS_QUE_RELEEM.has(codigo)) setReler(true);
    } finally {
      setEnviando(false);
    }
  }

  const form = `desfazer-receb-${id}`;
  const n = itens.length;
  return (
    <Dialogo
      titulo={`Desfazer o recebimento · ${nome}`}
      aoFechar={() => aoFechar(reler)}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={() => aoFechar(reler)}>
            Cancelar
          </Button>
          <Button type="submit" form={form} variant="destructive" disabled={!pode}>
            {enviando ? 'Desfazendo…' : 'Desfazer o recebimento'}
          </Button>
        </>
      }
    >
      <form id={form} onSubmit={desfazer} className="space-y-4">
        <p className="rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2 text-sm">
          {previa.resultado
            ? n
              ? `${n === 1 ? 'O item sai' : `Os ${n} itens saem`} do estoque, os lotes ${ePedido ? 'deste pedido' : 'desta nota'} zeram e o custo médio de cada um é refeito. `
              : ''
            : 'Os itens que entraram saem do estoque, os lotes zeram e o custo médio de cada um é refeito. '}
          {ePedido ? 'O pedido' : 'A nota'} volta para <b>A conferir</b>: {ePedido ? 'confira de novo' : 'confirme de novo'} em Estoque › Recebimento, item a item.
        </p>

        <section aria-label="O que muda" className="space-y-2 rounded-md border border-border px-3 py-2 text-sm">
          <b className="block font-display">O que muda no saldo</b>
          {previa.carregando && !previa.resultado && (
            <p className="text-secondary-foreground" aria-busy="true">
              Calculando o que muda…
            </p>
          )}
          {previa.erro && (
            <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 font-medium text-destructive">
              {previa.erro}
            </p>
          )}
          {previa.resultado && !n && <p className="text-secondary-foreground">Nenhum item está mais no estoque: o documento só volta a poder ser recebido.</p>}
          {visiveis.length > 0 && (
            <ul className="divide-y divide-border">
              {visiveis.map((it) => {
                const un = it.unidade ?? '';
                const negativo = it.saldo.depois < -EPS;
                return (
                  <li key={it.id} className="grid grid-cols-1 gap-x-3 gap-y-0.5 py-1.5 sm:grid-cols-[minmax(0,1fr)_auto]">
                    <span className="min-w-0 break-words">
                      {it.nome} <span className="text-secondary-foreground">· sai {numero(it.quantidade)} {un}</span>
                    </span>
                    <span className="font-mono">
                      {numero(it.saldo.antes)} → <b className={negativo ? 'text-destructive' : ''}>{numero(it.saldo.depois)}</b> {un}
                    </span>
                    {verValores && it.custoMedio && (
                      <span className="text-xs text-secondary-foreground sm:col-span-2">
                        custo médio {reais(it.custoMedio.antes)} → {reais(it.custoMedio.depois)}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {n > PRIMEIROS && (
            <button
              type="button"
              className="text-sm font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-expanded={todos}
              onClick={() => setTodos((x) => !x)}
            >
              {todos ? 'Ver menos' : `e mais ${n - PRIMEIROS} ${n - PRIMEIROS === 1 ? 'item' : 'itens'} · ver todos`}
            </button>
          )}
          {(previa.resultado?.avisos ?? []).map((a) => (
            <p key={a} className="rounded-md bg-warn/10 px-3 py-1.5">
              {a}
            </p>
          ))}
        </section>

        <CampoMotivo id={form} opcoes={MOTIVOS} valor={motivo} aoMudar={setMotivo} />
        <CampoSenhaGestor id={`${form}-senha`} valor={senha} aoMudar={setSenha} erro={erroSenha} />
        {erro && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">
            {erro}
          </p>
        )}
      </form>
    </Dialogo>
  );
}
