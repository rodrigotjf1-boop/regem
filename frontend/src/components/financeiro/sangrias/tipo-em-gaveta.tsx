'use client';

import { useState } from 'react';
import { api, handleApiError } from '@/lib/api';
import { alcanceDaMudanca, faltaNoTipo, GRUPO_MAXIMO, NOME_DO_TIPO_MAXIMO, type CamposDoTipo, type ListaDeTipos, type TipoDeSangria } from '@/lib/sangrias';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Chave } from '@/components/ui/chave';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Gaveta } from '@/components/ui/sobreposto';

const NOVO_GRUPO = '__novo';
const OPCOES = [
  { gasto: true, texto: 'Sim, é gasto', ajuda: 'Entra nos gastos do mês, no grupo que você escolher.' },
  { gasto: false, texto: 'Não, foi guardado', ajuda: 'O dinheiro só mudou de lugar, como no cofre. Não entra nos gastos.' },
];

export function TipoEmGaveta({ tipo, grupos, aoSalvar, aoFechar, aoMudarNoMeio, voltarPara }: {
  /** Nulo = criar. */
  tipo: TipoDeSangria | null;
  grupos: string[];
  aoSalvar: (l: ListaDeTipos) => void;
  aoFechar: () => void;
  /** Outra tela mudou este tipo: a lista precisa ser lida de novo. */
  aoMudarNoMeio: () => void;
  voltarPara: string;
}) {
  const [c, setC] = useState<CamposDoTipo>({
    nome: tipo?.nome ?? '',
    contaComoGasto: tipo?.contaComoGasto ?? true,
    grupo: tipo?.grupo ?? '',
    pedeDescricao: tipo?.pedeDescricao ?? false,
  });
  const [grupoNovo, setGrupoNovo] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const mudar = (p: Partial<CamposDoTipo>) => {
    setErro('');
    setC((a) => ({ ...a, ...p }));
  };

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (salvando) return;
    const falta = faltaNoTipo(c);
    if (falta) return setErro(falta);
    const corpo = { nome: c.nome.trim(), contaComoGasto: c.contaComoGasto, grupo: c.contaComoGasto ? c.grupo.trim() : '', pedeDescricao: c.pedeDescricao };
    setSalvando(true);
    try {
      const l = tipo ? await api.mudarTipoDeSangria(tipo.id, { ...corpo, versao: tipo.versao }) : await api.criarTipoDeSangria(corpo);
      toast.success(tipo ? 'Tipo salvo.' : 'Tipo criado. Já vale no caixa.');
      aoSalvar(l);
    } catch (err) {
      if ((err as { code?: string })?.code === 'TIPO_DE_SANGRIA_MUDOU') {
        aoMudarNoMeio();
        setErro('Este tipo mudou em outra tela. Feche e abra de novo para ver como ele ficou.');
      } else setErro(handleApiError(err, 'Não deu para salvar agora. Tente de novo.'));
    } finally {
      setSalvando(false);
    }
  }

  const alcance = tipo ? alcanceDaMudanca(tipo.usos) : null;
  return (
    <Gaveta
      titulo={tipo ? tipo.nome : 'Novo tipo de sangria'}
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>Cancelar</Button>
          <Button type="submit" form="tipo-sangria" disabled={salvando}>{salvando ? 'Salvando…' : tipo ? 'Salvar tipo' : 'Criar tipo'}</Button>
        </>
      }
    >
      <form id="tipo-sangria" onSubmit={(e) => void salvar(e)} className="space-y-5 text-sm">
        <div className="space-y-1">
          <Label htmlFor="tipo-sangria-nome">Nome</Label>
          <Input id="tipo-sangria-nome" value={c.nome} maxLength={NOME_DO_TIPO_MAXIMO} onChange={(e) => mudar({ nome: e.target.value })} placeholder="Ex.: Feira" />
        </div>
        <fieldset className="space-y-2">
          <legend className="font-semibold">Este dinheiro é um gasto da loja?</legend>
          {OPCOES.map((o) => (
            <label key={o.texto} className={`flex min-h-11 items-start gap-3 rounded-md border px-3 py-2.5 ${c.contaComoGasto === o.gasto ? 'border-primary bg-primary/10' : 'border-border'}`}>
              <input type="radio" name="tipo-sangria-gasto" className="mt-0.5 h-5 w-5 flex-none accent-[hsl(var(--ok))]" checked={c.contaComoGasto === o.gasto} onChange={() => mudar({ contaComoGasto: o.gasto })} />
              <span className="min-w-0">
                <span className="font-semibold">{o.texto}</span>
                <span className={`block text-xs ${texto2}`}>{o.ajuda}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {c.contaComoGasto && (
          <div className="space-y-2">
            <div className="space-y-1">
              <Label htmlFor="tipo-sangria-grupo">Grupo</Label>
              <Select
                id="tipo-sangria-grupo"
                value={grupoNovo ? NOVO_GRUPO : c.grupo}
                onChange={(e) => {
                  setGrupoNovo(e.target.value === NOVO_GRUPO);
                  mudar({ grupo: e.target.value === NOVO_GRUPO ? '' : e.target.value });
                }}
              >
                <option value="">Escolha…</option>
                {grupos.map((g) => <option key={g} value={g}>{g}</option>)}
                <option value={NOVO_GRUPO}>＋ novo grupo</option>
              </Select>
            </div>
            {grupoNovo && (
              <div className="space-y-1">
                <Label htmlFor="tipo-sangria-grupo-novo">Nome do grupo novo</Label>
                <Input id="tipo-sangria-grupo-novo" value={c.grupo} maxLength={GRUPO_MAXIMO} onChange={(e) => mudar({ grupo: e.target.value })} placeholder="Ex.: Manutenção" />
              </div>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 basis-60">
            <p className="font-semibold">Pedir o texto</p>
            <p className={`text-xs ${texto2}`}>Quem retira escreve o que foi antes de confirmar.</p>
          </div>
          <Chave ligada={c.pedeDescricao} aoMudar={(v) => mudar({ pedeDescricao: v })} rotulo="Pedir o texto" />
        </div>
        {alcance && <p role="note" className="rounded-md bg-secondary px-3 py-2">{alcance}</p>}
        {erro && <p role="alert" className="font-semibold text-destructive">{erro}</p>}
      </form>
    </Gaveta>
  );
}
