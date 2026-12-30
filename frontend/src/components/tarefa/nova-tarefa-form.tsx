'use client';

import { useEffect, useState } from 'react';
import { api, handleApiError } from '@/lib/api';
import { treinoDe, type TreinoDaTarefa } from '@/lib/tarefa-da-maquina';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Card } from '@/components/ui/card';
import { OutroBotao, TreinoDaMaquina } from './treino-da-maquina';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Opt = { id: string; nome: string };

export function NovaTarefaForm({
  data,
  onCreated,
  onCancel,
  onSemDono,
}: {
  data: string;
  onCreated: () => void;
  onCancel: () => void;
  /** A tarefa da máquina foi criada sem dono, e a pergunta continua aberta: a lista de trás já a mostra. */
  onSemDono?: () => void;
}) {
  const [unidades, setUnidades] = useState<Opt[]>([]);
  const [setores, setSetores] = useState<Opt[]>([]);
  const [funcoes, setFuncoes] = useState<Opt[]>([]);
  const [responsaveis, setResponsaveis] = useState<Opt[]>([]);
  const [titulo, setTitulo] = useState('');
  const [unidadeId, setUnidadeId] = useState('');
  const [setorId, setSetorId] = useState('');
  const [funcaoId, setFuncaoId] = useState('');
  const [colaboradorId, setColaboradorId] = useState(''); // '' = em aberto
  const [horario, setHorario] = useState('');
  const [horarioFim, setHorarioFim] = useState('');
  const [prioridade, setPrioridade] = useState('');
  const [erro, setErro] = useState('');
  const [saving, setSaving] = useState(false);
  const [semDono, setSemDono] = useState<{ id: string; treino: TreinoDaTarefa } | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const [u, s, f] = await Promise.all([
          api.unidades(),
          api.get('/setores'),
          api.get('/funcoes'),
        ]);
        setUnidades(u as Opt[]);
        setSetores(s as Opt[]);
        setFuncoes(f as Opt[]);
        if ((u as Opt[])[0]) setUnidadeId((u as Opt[])[0].id);
      } catch (err) {
        setErro(err instanceof Error ? err.message : 'Erro ao carregar opções');
      }
    })();
  }, []);

  // Ao escolher a função (+setor), busca os escalados do dia para o responsável.
  useEffect(() => {
    if (!funcaoId) {
      setResponsaveis([]);
      setColaboradorId('');
      return;
    }
    api
      .tarefaResponsaveis(data, funcaoId, setorId || undefined)
      .then((r: any) => setResponsaveis(Array.isArray(r) ? r : []))
      .catch(() => setResponsaveis([]));
  }, [funcaoId, setorId, data]);

  async function salvar(ev: React.FormEvent) {
    ev.preventDefault();
    setErro('');
    if (!funcaoId) {
      setErro('Selecione a função da tarefa.');
      return;
    }
    setSaving(true);
    try {
      const def: any = await api.criarTarefaDef({
        unidadeId,
        titulo,
        setorId: setorId || undefined,
        funcaoId,
        horario: horario || undefined,
        horarioFim: horarioFim || undefined,
        prioridade: prioridade || undefined,
        origem: 'avulsa',
      });
      const criada: any = await api.instanciarTarefa({
        tarefaDefId: def.id,
        data,
        colaboradorResolvidoId: colaboradorId || undefined,
      });
      // A tarefa da máquina que não pôde ficar com ninguém: já está criada, e o que falta é escolher quem tem o treino.
      const treino = treinoDe(criada);
      if (treino && criada.id) {
        setSemDono({ id: criada.id, treino });
        onSemDono?.();
        return;
      }
      onCreated();
    } catch (err) {
      setErro(handleApiError(err, 'Não consegui salvar a tarefa agora. Tente de novo.'));
    } finally {
      setSaving(false);
    }
  }

  if (semDono)
    return (
      <Card className="p-4">
        <TreinoDaMaquina
          titulo="Tarefa criada, sem dono"
          treino={semDono.treino}
          focar
          passar={(p) => api.editarTarefa(semDono.id, { colaboradorResolvidoId: p.id })}
          aoPassar={onCreated}
        >
          <OutroBotao onClick={onCreated}>Deixar sem dono</OutroBotao>
        </TreinoDaMaquina>
      </Card>
    );

  return (
    <Card className="p-4">
      <form onSubmit={salvar} className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="tt">Título da tarefa</Label>
          <Input
            id="tt"
            value={titulo}
            onChange={(e) => setTitulo(e.target.value)}
            placeholder="Ex.: Conferir validades"
            required
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="un">Unidade</Label>
          <Select id="un" value={unidadeId} onChange={(e) => setUnidadeId(e.target.value)} required>
            {unidades.length === 0 && <option value="">— nenhuma unidade —</option>}
            {unidades.map((u) => (
              <option key={u.id} value={u.id}>{u.nome}</option>
            ))}
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="st">Setor (opcional)</Label>
          <Select id="st" value={setorId} onChange={(e) => setSetorId(e.target.value)}>
            <option value="">Sem setor específico</option>
            {setores.map((s) => (
              <option key={s.id} value={s.id}>{s.nome}</option>
            ))}
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="fn">Função</Label>
          <Select id="fn" value={funcaoId} onChange={(e) => setFuncaoId(e.target.value)} required>
            <option value="">Selecione a função…</option>
            {funcoes.map((f) => (
              <option key={f.id} value={f.id}>{f.nome}</option>
            ))}
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="rp">Responsável (opcional)</Label>
          <Select
            id="rp"
            value={colaboradorId}
            onChange={(e) => setColaboradorId(e.target.value)}
            disabled={!funcaoId}
          >
            <option value="">Em aberto (qualquer um da função)</option>
            {responsaveis.map((c) => (
              <option key={c.id} value={c.id}>{c.nome}</option>
            ))}
          </Select>
          <p className="text-xs text-muted-foreground">
            {funcaoId
              ? responsaveis.length
                ? 'Escalados desta função hoje — ou deixe em aberto.'
                : 'Ninguém escalado nesta função hoje; fica em aberto.'
              : 'Escolha a função para listar os escalados.'}
          </p>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="hr">Horário inicial (opcional)</Label>
            <Input id="hr" type="time" value={horario} onChange={(e) => setHorario(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="hf">Horário final (opcional)</Label>
            <Input id="hf" type="time" value={horarioFim} onChange={(e) => setHorarioFim(e.target.value)} />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pr">Prioridade</Label>
          <Select id="pr" value={prioridade} onChange={(e) => setPrioridade(e.target.value)}>
            <option value="">Sem prioridade</option>
            <option value="alta">Alta</option>
            <option value="media">Média</option>
            <option value="baixa">Baixa</option>
          </Select>
        </div>
        <p className="text-xs text-muted-foreground">O horário inicial posiciona a tarefa na linha do tempo do dia.</p>
        {erro && (
          <p role="alert" className="text-sm text-destructive">{erro}</p>
        )}
        <div className="flex gap-2 pt-1">
          <Button type="submit" className="flex-1" disabled={saving || !titulo || !unidadeId || !funcaoId}>
            {saving ? 'Salvando…' : 'Criar tarefa'}
          </Button>
          <Button type="button" variant="outline" onClick={onCancel}>Cancelar</Button>
        </div>
      </form>
    </Card>
  );
}
