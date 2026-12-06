'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Dialogo } from '@/components/ui/sobreposto';
import { toast } from '@/lib/toast';
import { MOTIVO_DA_PREVIA, RECUSAS_QUE_RELEEM, enviarCorrecao, usePreviaDaCorrecao } from '@/lib/correcao-do-estoque';
import {
  diaBR,
  especieDaLinha,
  lerNumero,
  naUnidadeDoEstoque,
  numero,
  reais,
  tituloDaLinha,
  unidadesDaCorrecao,
  type LinhaParaCorrigir,
  type ResultadoDaCorrecao,
} from '@/lib/movimentacoes';
import type { Conversao } from '@/lib/conversao-unidade';
import { CampoMotivo, MOTIVO_VAZIO, motivoDe } from './campo-motivo';
import { CampoSenhaGestor } from './campo-senha-gestor';
import { PreviaDaCorrecao } from './previa-da-correcao';

export type ProdutoDaGaveta = { id: string; nome: string; unidade: string; conversoes: Conversao[] };

const EPS = 1e-9;
const MOTIVOS_DA_NOTA = ['A nota veio em outra embalagem', 'Quantidade digitada errada', 'Custo digitado errado', 'Lançada no produto errado'];
const MOTIVOS_MANUAIS = ['Quantidade digitada errada', 'Lançada no produto errado', 'Lançada em dobro'];
const SENHA = new Set(['SENHA_ERRADA', 'SENHA_TRAVADA', 'SENHA_OBRIGATORIA']);

/** Texto do número para o campo, como a pessoa lê ("2,75"; custo pequeno com 4 casas). */
const paraCampo = (n: number | null | undefined, casas = 3) =>
  n == null ? '' : Number(n).toLocaleString('pt-BR', { maximumFractionDigits: casas, useGrouping: false });

/**
 * CORRIGIR um lançamento (MV-2): a entrada da nota ou do pedido (quantidade, unidade e custo) e o lançamento à mão (quantidade).
 * Com uma contagem depois (MV-6), só o custo da entrada se corrige. A unidade é o atalho da embalagem: "24 kg" com o estoque em
 * caixa de 6 kg vira 4 caixas. A prévia é a conta do servidor; corrigir pede o motivo e a senha de quem libera.
 */
export function DialogoCorrigirMovimento({
  produto,
  linha,
  verValores,
  aoFechar,
  aoFeito,
}: {
  produto: ProdutoDaGaveta;
  linha: LinhaParaCorrigir;
  verValores: boolean;
  /** `reler` = a recusa mudou o que a gaveta mostra (alguém corrigiu antes, a unidade mudou). */
  aoFechar: (reler: boolean) => void;
  aoFeito: (r: ResultadoDaCorrecao) => void;
}) {
  const especie = especieDaLinha(linha);
  const daNota = especie === 'nota';
  const soCusto = linha.acoes.soCusto && !linha.acoes.desfazer;
  const ajuste = linha.tipo === 'ajuste';
  const unidades = useMemo(() => unidadesDaCorrecao(produto.unidade, produto.conversoes), [produto.unidade, produto.conversoes]);
  const [unidadeId, setUnidadeId] = useState(unidades[0]?.id ?? produto.unidade);
  const [qTexto, setQTexto] = useState(paraCampo(linha.quantidade));
  const custoDaLinha = linha.custoUnitario ?? null;
  const [cTexto, setCTexto] = useState(paraCampo(custoDaLinha, custoDaLinha != null && custoDaLinha < 1 ? 4 : 2));
  const [motivo, setMotivo] = useState(MOTIVO_VAZIO);
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [erroSenha, setErroSenha] = useState<string | null>(null);
  const [reler, setReler] = useState(false);
  const [enviando, setEnviando] = useState(false);

  const u = unidades.find((x) => x.id === unidadeId) ?? unidades[0];
  const comCusto = daNota && verValores;
  const q = lerNumero(qTexto);
  const c = comCusto ? lerNumero(cTexto) : null;
  const qValida = soCusto || (Number.isFinite(q) && (ajuste ? Math.abs(q) > EPS : q > 0));
  const cValido = !comCusto || (c != null && Number.isFinite(c) && c >= 0);
  const conta = qValida && cValido && u ? naUnidadeDoEstoque(soCusto ? linha.quantidade / u.fator : q, comCusto ? c : null, u) : null;
  const mudouQ = !!conta && !soCusto && Math.abs(conta.quantidade - linha.quantidade) > EPS;
  const mudouC = !!conta && comCusto && conta.custo != null && Math.abs(conta.custo - (custoDaLinha ?? 0)) > EPS;
  const mudou = mudouQ || mudouC;

  const motivoEscrito = motivoDe(motivo);
  const base = (m: string) =>
    conta
      ? {
          ...(soCusto ? {} : { quantidade: conta.quantidade }),
          ...(comCusto && conta.custo != null ? { custoUnitario: conta.custo } : {}),
          motivo: m,
          linhaVista: linha.linhaViva,
          unidade: produto.unidade,
        }
      : null;
  const url = `/estoque/movimentos/${linha.id}/corrigir`;
  const previa = usePreviaDaCorrecao(url, mudou ? base(motivoEscrito.length >= 3 ? motivoEscrito : MOTIVO_DA_PREVIA) : null);
  const pode = mudou && motivoEscrito.length >= 3 && senha.length > 0 && !enviando && !!previa.resultado;

  async function corrigir(e: React.FormEvent) {
    e.preventDefault();
    const corpo = base(motivoEscrito);
    if (!pode || !corpo) return;
    setErro(null);
    setErroSenha(null);
    setEnviando(true);
    try {
      const r = await enviarCorrecao(url, `corrigir-movimento:${linha.id}`, corpo, senha);
      toast.success(r.repetido ? 'Esta correção já tinha entrado.' : daNota ? 'Entrada corrigida.' : 'Lançamento corrigido.');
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

  const id = `corrigir-${linha.id}`;
  return (
    <Dialogo
      titulo={`${daNota ? 'Corrigir a entrada' : 'Corrigir o lançamento'} · ${produto.nome}`}
      aoFechar={() => aoFechar(reler)}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={() => aoFechar(reler)}>
            Cancelar
          </Button>
          <Button type="submit" form={id} disabled={!pode}>
            {enviando ? 'Corrigindo…' : daNota ? 'Corrigir a entrada' : 'Corrigir o lançamento'}
          </Button>
        </>
      }
    >
      <form id={id} onSubmit={corrigir} className="space-y-4">
        <div className="rounded-md border border-border px-3 py-2 text-sm">
          <b className="block font-display">Como está</b>
          <span className="block">
            {tituloDaLinha(linha)} · {diaBR(linha.data)}
            {linha.documento ? ` · ${linha.documento}` : ''}
          </span>
          <span className="block font-mono">
            {numero(linha.quantidade)} {produto.unidade}
            {verValores && custoDaLinha != null ? ` × ${reais(custoDaLinha)} = ${reais(linha.quantidade * custoDaLinha)}` : ''}
          </span>
        </div>
        {soCusto && (
          <p className="rounded-md border-l-4 border-info bg-info/10 px-3 py-2 text-sm">{linha.acoes.bloqueio ?? 'A quantidade não se corrige mais.'}</p>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor={`${id}-q`}>{ajuste ? 'Diferença certa' : 'Quantidade certa'}</Label>
            <Input id={`${id}-q`} inputMode="decimal" value={qTexto} disabled={soCusto} onChange={(e) => setQTexto(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${id}-u`}>Unidade</Label>
            <Select id={`${id}-u`} value={unidadeId} disabled={soCusto} onChange={(e) => setUnidadeId(e.target.value)}>
              {unidades.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.rotulo}
                </option>
              ))}
            </Select>
          </div>
          {comCusto && (
            <div className="space-y-1">
              <Label htmlFor={`${id}-c`}>Custo por {u?.curta ?? produto.unidade}</Label>
              <Input id={`${id}-c`} inputMode="decimal" value={cTexto} onChange={(e) => setCTexto(e.target.value)} />
            </div>
          )}
        </div>
        {daNota && !verValores && (
          <p className="text-sm text-secondary-foreground">O custo só muda com quem vê valores em R$. A quantidade pode ser corrigida, e o custo acompanha a unidade.</p>
        )}
        {conta && u && u.fator !== 1 && !soCusto && (
          <p className="text-sm text-secondary-foreground">
            = <b className="font-mono text-foreground">{numero(conta.quantidade)} {produto.unidade}</b>
            {comCusto && conta.custo != null ? <> a <b className="font-mono text-foreground">{reais(conta.custo)}</b> por {produto.unidade}</> : null}
          </p>
        )}
        <CampoMotivo id={id} opcoes={daNota ? MOTIVOS_DA_NOTA : MOTIVOS_MANUAIS} valor={motivo} aoMudar={setMotivo} />
        <PreviaDaCorrecao
          estado={previa}
          unidade={produto.unidade}
          rotuloDaLinha={daNota ? 'Esta entrada' : 'Este lançamento'}
          verValores={verValores}
          vazio={
            !qValida || !cValido
              ? `Informe ${ajuste ? 'uma diferença diferente de zero' : 'uma quantidade maior que zero'}${comCusto ? ' e o custo' : ''}.`
              : 'Nada mudou ainda: troque a quantidade, a unidade ou o custo.'
          }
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
