'use client';

import { useId, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { Dialogo } from '@/components/ui/sobreposto';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useSenhaSemSalvar } from '@/lib/use-senha-sem-salvar';
import {
  brl,
  conferenciaDaForma,
  formaDoAcerto,
  fraseDoCodigo,
  somarComandas,
  type ComandaDoAcerto,
  type RespostaDoRecebimento,
} from '@/lib/acerto-entregador';

// A CONFERÊNCIA DO "RECEBER N COMANDAS" (AE-5 e AE-7 — `mockups/regem-acerto-entregador.html`, vista "Acerto do entregador"): a
// soma por forma das comandas MARCADAS, com uma caixa "conferi" em cada forma (nada vem marcado: a pessoa confere com quem
// trouxe e marca), as comandas em rota que pedem o código e, para as que vieram sem ele, a senha de um gerente, digitada uma vez
// (o presidente recebe sem senha, auditado). Vai uma chamada só; cada comanda é gravada por si, e a resposta diz o que foi feito
// com cada uma (V150). A soma da tela é a do servidor (`somarComandas`, V74); o servidor refaz a conta ao receber.

// O teto da porta do servidor (`corpoDoRecebimento`): mais que isso, a porta recusa o pedido inteiro.
const MAX_COMANDAS = 100;

export function AcertoReceberDialogo({
  entregadorId,
  nome,
  comandas,
  codigos,
  presidente,
  aoFechar,
  aoReceber,
}: {
  entregadorId: string;
  nome: string;
  /** As comandas marcadas, como a tela as mostrou (a versão de cada uma vai junto — V141). */
  comandas: ComandaDoAcerto[];
  codigos: Record<string, string>;
  presidente: boolean;
  aoFechar: () => void;
  aoReceber: (r: RespostaDoRecebimento) => void;
}) {
  const base = useId();
  const senhaId = useId();
  const campoSenha = useSenhaSemSalvar();
  const refSenha = useRef<HTMLInputElement | null>(null);
  const soma = useMemo(() => somarComandas(comandas), [comandas]);
  const [conferidas, setConferidas] = useState<Set<string>>(new Set());
  const [senha, setSenha] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const codigoDe = (c: ComandaDoAcerto) => String(codigos[c.pedidoId] ?? '').replace(/\s/g, '');
  const emRota = comandas.filter((c) => c.pedeCodigo);
  const comCodigo = emRota.filter((c) => codigoDe(c));
  const semCodigo = emRota.filter((c) => !codigoDe(c));
  const pedeSenha = !presidente && semCodigo.length > 0;
  const codigo = fraseDoCodigo(emRota, comCodigo, semCodigo, presidente);
  const todasConferidas = soma.formas.every((f) => conferidas.has(f.grupo));
  const demais = comandas.length > MAX_COMANDAS;
  const n = comandas.length;
  const rotulo = `Receber ${n === 1 ? '1 comanda' : `${n} comandas`} · ${brl(soma.total.apresentar)}`;

  const alternar = (g: string) =>
    setConferidas((s) => {
      const x = new Set(s);
      if (x.has(g)) x.delete(g);
      else x.add(g);
      return x;
    });

  async function receber() {
    if (enviando || !todasConferidas || demais || (pedeSenha && !senha.trim())) return;
    setEnviando(true);
    setErro(null);
    try {
      const r = await api.acertoReceber({
        entregadorId,
        comandas: comandas.map((c) => ({ pedidoId: c.pedidoId, versao: c.versao, codigo: c.pedeCodigo ? codigoDe(c) || null : null })),
        senha: pedeSenha ? senha : null,
      });
      aoReceber(r);
    } catch (e) {
      setErro(e instanceof Error && e.message ? e.message : 'Não deu para receber agora. Nada foi recebido. Tente de novo.');
      // Senha recusada: o campo limpa e volta o foco, pronto para digitar de novo.
      if (e instanceof ApiError && e.status === 403) {
        setSenha('');
        setTimeout(() => refSenha.current?.focus(), 0);
      }
      setEnviando(false);
    }
  }

  return (
    <Dialogo
      titulo={`Receber ${n === 1 ? '1 comanda' : `${n} comandas`} de ${nome}`}
      aoFechar={aoFechar}
      fecharNoFundo={!enviando}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={enviando}>
            Voltar
          </Button>
          <Button
            type="button"
            onClick={receber}
            disabled={enviando || !todasConferidas || demais || (pedeSenha && !senha.trim())}
          >
            {enviando ? 'Recebendo…' : rotulo}
          </Button>
        </>
      }
    >
      <form
        className="space-y-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          void receber();
        }}
      >
        <p>Confira com {nome} cada forma e marque:</p>
        <ul className="space-y-1.5">
          {soma.formas.map((f) => {
            const id = `${base}-${f.grupo}`;
            return (
              <li key={`conf-${f.grupo}`} className="flex items-start gap-3 rounded-lg border border-border p-2.5">
                <input
                  type="checkbox"
                  id={id}
                  checked={conferidas.has(f.grupo)}
                  onChange={() => alternar(f.grupo)}
                  disabled={enviando}
                  className="mt-0.5 h-5 w-5 flex-none accent-primary"
                />
                <label htmlFor={id} className="flex min-w-0 flex-1 cursor-pointer flex-wrap items-baseline justify-between gap-x-3">
                  <span className="font-semibold">{formaDoAcerto(f.grupo, f.rotulo)}</span>
                  <span className="whitespace-nowrap font-mono font-semibold">{brl(f.apresentar)}</span>
                  <small className="w-full text-xs text-muted-foreground">{conferenciaDaForma(f)}</small>
                </label>
              </li>
            );
          })}
        </ul>
        {!todasConferidas && <p className="text-xs text-muted-foreground">Marque cada forma depois de conferir com {nome}.</p>}

        {codigo && (
          <div className="space-y-1 rounded-lg bg-secondary p-2.5">
            <p>
              <b>{codigo.titulo}</b>
              {codigo.comCodigo && ` ${codigo.comCodigo}`}
            </p>
            {codigo.semCodigo && <p>{codigo.semCodigo}</p>}
          </div>
        )}

        {pedeSenha && (
          <div className="space-y-1">
            <label htmlFor={senhaId} className="block font-medium">
              Senha de um gerente
            </label>
            <Input
              id={senhaId}
              ref={refSenha}
              {...campoSenha}
              value={senha}
              onChange={(e) => setSenha(e.target.value)}
              disabled={enviando}
              aria-describedby={`${senhaId}-d`}
            />
            <p id={`${senhaId}-d`} className="text-xs text-muted-foreground">
              A senha da supervisão não libera. Nada fica guardado.
            </p>
          </div>
        )}

        {demais && (
          <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-foreground">
            Receba até {MAX_COMANDAS} comandas de uma vez: desmarque algumas e receba o resto depois.
          </p>
        )}
        {erro && (
          <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-foreground">
            {erro}
          </p>
        )}
        {/* O Enter no campo da senha recebe (o botão de verdade fica no rodapé do diálogo). */}
        <button type="submit" className="sr-only" tabIndex={-1} aria-hidden="true">
          Receber
        </button>
      </form>
    </Dialogo>
  );
}
