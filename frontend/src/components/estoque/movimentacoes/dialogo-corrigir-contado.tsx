'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialogo } from '@/components/ui/sobreposto';
import { toast } from '@/lib/toast';
import { MOTIVO_DA_PREVIA, RECUSAS_QUE_RELEEM, enviarCorrecao, usePreviaDaCorrecao } from '@/lib/correcao-do-estoque';
import { comSinal, diaBR, lerNumero, numero, type LinhaParaCorrigir, type ResultadoDaCorrecao } from '@/lib/movimentacoes';
import { CampoMotivo, MOTIVO_VAZIO, motivoDe } from './campo-motivo';
import { CampoSenhaGestor } from './campo-senha-gestor';
import { PreviaDaCorrecao } from './previa-da-correcao';
import type { ProdutoDaGaveta } from './dialogo-corrigir-movimento';

const EPS = 1e-9;
const MOTIVOS = ['Quantidade digitada errada', 'Unidade errada (contou em outra medida)', 'Esqueceram uma parte do estoque'];
const SENHA = new Set(['SENHA_ERRADA', 'SENHA_TRAVADA', 'SENHA_OBRIGATORIA']);

/**
 * CORRIGIR O CONTADO (MV-5): o ajuste da contagem (ou do acerto pelo saldo contado) se corrige pelo número que foi contado, nunca
 * pela diferença — o servidor refaz o ajuste a partir do saldo de antes. Só a última contagem do produto se corrige (MV-6).
 * Na gaveta da contagem (M3) a rota é a do item da contagem (`url`), que também corrige o item que BATEU (sem lançamento).
 */
export function DialogoCorrigirContado({
  produto,
  linha,
  verValores,
  url: urlDaOrigem,
  aoFechar,
  aoFeito,
}: {
  produto: ProdutoDaGaveta;
  linha: LinhaParaCorrigir;
  verValores: boolean;
  /** A rota da correção; sem ela, a do lançamento (`/estoque/movimentos/:id/corrigir`). */
  url?: string;
  aoFechar: (reler: boolean) => void;
  aoFeito: (r: ResultadoDaCorrecao) => void;
}) {
  const contadoAntes = Number(linha.contado ?? 0);
  const [kTexto, setKTexto] = useState(contadoAntes.toLocaleString('pt-BR', { maximumFractionDigits: 3, useGrouping: false }));
  const [motivo, setMotivo] = useState(MOTIVO_VAZIO);
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [erroSenha, setErroSenha] = useState<string | null>(null);
  const [reler, setReler] = useState(false);
  const [enviando, setEnviando] = useState(false);

  const k = lerNumero(kTexto);
  const valido = Number.isFinite(k) && k >= 0;
  const mudou = valido && Math.abs(k - contadoAntes) > EPS;
  const motivoEscrito = motivoDe(motivo);
  const base = (m: string) => ({ contado: k, motivo: m, linhaVista: linha.linhaViva, unidade: produto.unidade });
  const url = urlDaOrigem ?? `/estoque/movimentos/${linha.id}/corrigir`;
  const previa = usePreviaDaCorrecao(url, mudou ? base(motivoEscrito.length >= 3 ? motivoEscrito : MOTIVO_DA_PREVIA) : null);
  const pode = mudou && motivoEscrito.length >= 3 && senha.length > 0 && !enviando && !!previa.resultado;

  async function corrigir(e: React.FormEvent) {
    e.preventDefault();
    if (!pode) return;
    setErro(null);
    setErroSenha(null);
    setEnviando(true);
    try {
      const r = await enviarCorrecao(url, `corrigir-movimento:${linha.id}`, base(motivoEscrito), senha);
      toast.success(r.repetido ? 'Esta correção já tinha entrado.' : 'Contado corrigido.');
      aoFeito(r);
    } catch (err) {
      const codigo = String((err as { code?: unknown } | null)?.code ?? '');
      const msg = err instanceof Error ? err.message : 'Não consegui corrigir.';
      if (SENHA.has(codigo)) setErroSenha(msg);
      else setErro(msg);
      if (RECUSAS_QUE_RELEEM.has(codigo)) setReler(true);
    } finally {
      setEnviando(false);
    }
  }

  const id = `contado-${linha.id}`;
  const ajuste = Number(linha.quantidade);
  return (
    <Dialogo
      titulo={`Corrigir o contado · ${produto.nome}`}
      aoFechar={() => aoFechar(reler)}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={() => aoFechar(reler)}>
            Cancelar
          </Button>
          <Button type="submit" form={id} disabled={!pode}>
            {enviando ? 'Corrigindo…' : 'Corrigir o contado'}
          </Button>
        </>
      }
    >
      <form id={id} onSubmit={corrigir} className="space-y-4">
        <div className="rounded-md border border-border px-3 py-2 text-sm">
          <b className="block font-display">Na contagem</b>
          <span className="block">
            {linha.documento ?? 'Contagem'} · {diaBR(linha.data)}
          </span>
          <span className="block font-mono">
            o sistema tinha {numero(contadoAntes - ajuste)} {produto.unidade} · contaram {numero(contadoAntes)} {produto.unidade} · ajuste {comSinal(ajuste)}{' '}
            {produto.unidade}
          </span>
        </div>
        <div className="max-w-xs space-y-1">
          <Label htmlFor={`${id}-k`}>Contado certo, em {produto.unidade}</Label>
          <Input id={`${id}-k`} inputMode="decimal" value={kTexto} onChange={(e) => setKTexto(e.target.value)} />
        </div>
        <CampoMotivo id={id} opcoes={MOTIVOS} valor={motivo} aoMudar={setMotivo} />
        <PreviaDaCorrecao
          estado={previa}
          unidade={produto.unidade}
          rotuloDaLinha="Ajuste da contagem"
          verValores={verValores}
          porContado
          vazio={valido ? 'Nada mudou ainda: troque o número contado.' : 'Informe o contado (zero vale).'}
        />
        <CampoSenhaGestor id={`${id}-senha`} valor={senha} aoMudar={setSenha} erro={erroSenha} />
        {erro && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">
            {erro}
          </p>
        )}
      </form>
    </Dialogo>
  );
}
