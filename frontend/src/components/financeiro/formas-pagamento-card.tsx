'use client';

import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { soAMaisNova, vazioDe, type EstadoDaLeitura } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/* eslint-disable @typescript-eslint/no-explicit-any */
const selectCls = 'h-11 rounded-md border border-input bg-card px-2 text-sm';
const TIPOS = [
  { v: 'dinheiro', l: 'Dinheiro' },
  { v: 'pix', l: 'Pix' },
  { v: 'credito', l: 'Crédito' },
  { v: 'debito', l: 'Débito' },
  { v: 'vr', l: 'Vale-refeição' },
  { v: 'outro', l: 'Outro' },
];

// Cadastro de formas de pagamento (usado pelo PDV e pelo cardápio).
export function FormasPagamentoCard() {
  const [formas, setFormas] = useState<any[]>([]);
  const [nome, setNome] = useState('');
  const [tipo, setTipo] = useState('outro');
  const [busy, setBusy] = useState(false);
  // Carregando, erro e vazio são estados diferentes (FIN-R2-36): a falha de leitura dizia "Nenhuma cadastrada.".
  const [estado, setEstado] = useState<EstadoDaLeitura>('carregando');
  const ler = useRef(soAMaisNova()).current;

  // Leituras da lista no caminho (FIN-R5-09): o ativar que descarta alguma relê a lista inteira no fim.
  const lendo = useRef(0);
  async function carregar() {
    lendo.current++;
    try {
      await ler(
        () => api.formasPagamento() as Promise<any>,
        (r) => {
          setFormas(Array.isArray(r) ? r : []);
          setEstado('ok');
        },
        () => setEstado('erro'),
      );
    } finally {
      lendo.current--;
    }
  }
  useEffect(() => {
    void carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const vazio = vazioDe(estado, formas.length, 'Nenhuma cadastrada.');

  // A chave do "adicionar" (FIN-R3-15): a mesma até dar certo — o clique de novo depois de a resposta se perder não cria
  // uma segunda forma igual.
  const chaveDoAdicionar = useRef(uuid());
  async function adicionar() {
    if (busy) return;
    if (!nome.trim()) return toast.error('Informe o nome.');
    setBusy(true);
    try {
      await api.criarFormaPagamento({ nome: nome.trim(), tipo, chave: chaveDoAdicionar.current });
      chaveDoAdicionar.current = uuid();
      setNome('');
      setTipo('outro');
      await carregar();
      toast.success('Forma de pagamento adicionada.');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao adicionar');
      // A mesma chave já criou a forma com OUTRO conteúdo (FIN-R3-15): o aviso diz o que ficou gravado; a lista relê e o
      // próximo "adicionar" é uma forma nova.
      if ((e as any)?.code === 'FORMA_JA_CRIADA') {
        chaveDoAdicionar.current = uuid();
        await carregar();
      }
    } finally {
      setBusy(false);
    }
  }

  // Ativar/desativar (FIN-R3-16): um pedido por forma de cada vez, e a tela fica com o que o servidor gravou.
  const emCurso = useRef(new Set<string>());
  const [alternando, setAlternando] = useState<Set<string>>(new Set());
  async function alternar(f: any) {
    if (emCurso.current.has(f.id)) return;
    emCurso.current.add(f.id);
    setAlternando(new Set(emCurso.current));
    // A leitura da lista que ainda está no caminho não pinta mais nada (FIN-R3-16, parcial da rodada 4) — antes e depois.
    let descartou = lendo.current > 0;
    ler.invalidar();
    try {
      const r: any = await api.ativarFormaPagamento(f.id, !f.ativo);
      descartou ||= lendo.current > 0;
      ler.invalidar();
      setFormas((arr) => arr.map((x) => (x.id === f.id ? { ...x, ativo: !!(r?.ativo ?? !f.ativo) } : x)));
      setEstado('ok');
      if (descartou) await carregar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro');
      await carregar();
    } finally {
      emCurso.current.delete(f.id);
      setAlternando(new Set(emCurso.current));
    }
  }

  return (
    <Card className="p-4">
      <h2 className="font-display text-sm font-bold">Formas de pagamento</h2>
      <p className="mb-3 mt-0.5 text-xs text-muted-foreground">
        Aparecem no PDV e no cardápio digital. Desative as que não usa.
      </p>
      <div className="flex flex-wrap gap-1.5">
        {formas.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => alternar(f)}
            disabled={alternando.has(f.id)}
            aria-pressed={!!f.ativo}
            className={`rounded-full border px-3 py-1 text-xs font-medium ${f.ativo ? 'border-primary bg-primary/15 text-primary' : 'border-border text-muted-foreground line-through'}`}
            title={f.ativo ? 'Ativa — clique para desativar' : 'Inativa — clique para ativar'}
          >
            {f.nome}
          </button>
        ))}
        {estado === 'carregando' && <span className="text-xs text-muted-foreground">Carregando…</span>}
        {vazio && <span className="text-xs text-muted-foreground">{vazio}</span>}
      </div>
      {estado === 'erro' && (
        <p role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-xs text-destructive">
          Não foi possível ler as formas{formas.length ? ' (mostrando a última lista lida)' : ''}.
          <Button type="button" variant="outline" size="sm" onClick={() => void carregar()}>Tentar de novo</Button>
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Cartão Ame, Vale-refeição" className="max-w-[220px]" />
        <select aria-label="Tipo" value={tipo} onChange={(e) => setTipo(e.target.value)} className={selectCls}>
          {TIPOS.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}
        </select>
        <Button type="button" variant="outline" size="sm" onClick={adicionar} disabled={busy}>＋ adicionar</Button>
      </div>
    </Card>
  );
}
