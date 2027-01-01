'use client';

import { useEffect, useState } from 'react';
import { api, handleApiError } from '@/lib/api';
import { recusaDoTreino, treinoDe } from '@/lib/tarefa-da-maquina';
import { toast } from '@/lib/toast';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { ImageUpload } from '@/components/ui/image-upload';
import { AvisoDaFotoRepetida, fotoRepetidaDe, useMarcasDasFotos, type FotoRepetida } from './foto-repetida';
import { TreinoDaMaquina } from './treino-da-maquina';

/* eslint-disable @typescript-eslint/no-explicit-any */

const ESTADO_LABEL: Record<string, string> = {
  feita: 'Concluída',
  parcial: 'Parcialmente concluída',
  nao_feita: 'Não concluída',
  pendente: 'Pendente',
  em_execucao: 'Em execução',
};

type Modo = 'view' | 'feita' | 'parcial' | 'nao_feita' | 'editar' | 'excluir';

// Dispositivo móvel (Android/iOS): a comprovação é tirada NA HORA pela câmera
// (sem galeria), evitando enviar fotos antigas de conclusões passadas.
const ehMobile =
  typeof navigator !== 'undefined' &&
  /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent);

// Modal (toast) de controle da tarefa: infos + status (com foto conforme política),
// editar e excluir (com motivo). Fotos de conclusão/parcial: até 3, expurgo 30d.
export function TarefaModal({
  tarefa,
  politica,
  data,
  podeEditar = true,
  onClose,
  onChanged,
}: {
  tarefa: any;
  politica: { conclusao: boolean; parcial: boolean };
  data: string;
  podeEditar?: boolean; // permissão de editar/excluir (por nível de quem criou)
  onClose: () => void;
  onChanged: () => void;
}) {
  const [modo, setModo] = useState<Modo>('view');
  const [busy, setBusy] = useState(false);
  const [fotos, setFotos] = useState<string[]>(
    Array.isArray(tarefa.fotos) ? tarefa.fotos.slice(0, 3) : [],
  );
  const [motivo, setMotivo] = useState('');
  // A mesma foto de outro dia (mig 654): só na tarefa que tem foto certa.
  const marcas = useMarcasDasFotos();
  const [repetida, setRepetida] = useState<FotoRepetida | null>(null);

  // Edição
  const [titulo, setTitulo] = useState(tarefa.titulo ?? '');
  const [horario, setHorario] = useState((tarefa.horario ?? '').slice(0, 5));
  const [horarioFim, setHorarioFim] = useState((tarefa.horarioFim ?? '').slice(0, 5));
  const [prioridade, setPrioridade] = useState(tarefa.prioridade ?? '');
  const [setorId, setSetorId] = useState(tarefa.setorId ?? '');
  const [funcaoId, setFuncaoId] = useState(tarefa.funcaoId ?? '');
  const [colaboradorId, setColaboradorId] = useState(tarefa.colaboradorId ?? '');
  const [setores, setSetores] = useState<any[]>([]);
  const [funcoes, setFuncoes] = useState<any[]>([]);
  const [responsaveis, setResponsaveis] = useState<any[]>([]);
  // A máquina da tarefa pede um treino: o motivo de ela estar sem dono e a edição recusada. Fora disso, nulos.
  const treino = treinoDe(tarefa);
  const [recusada, setRecusada] = useState<ReturnType<typeof recusaDoTreino>>(null);

  useEffect(() => {
    if (modo !== 'editar') return;
    Promise.all([api.get('/setores'), api.get('/funcoes')])
      .then(([s, f]) => {
        setSetores(s as any[]);
        setFuncoes(f as any[]);
      })
      .catch(() => {});
  }, [modo]);

  useEffect(() => {
    if (modo !== 'editar' || !funcaoId) return;
    api
      .tarefaResponsaveis(data, funcaoId, setorId || undefined)
      .then((r: any) => setResponsaveis(Array.isArray(r) ? r : []))
      .catch(() => setResponsaveis([]));
  }, [modo, funcaoId, setorId, data]);

  const fotosLimpas = fotos.filter(Boolean);
  const exigeFotoFeita = politica.conclusao;
  const exigeFotoParcial = politica.parcial;

  async function mudarStatus(estado: 'feita' | 'parcial' | 'nao_feita', mesmaFoto = false) {
    if (estado === 'nao_feita' && !motivo.trim())
      return toast.error('Informe o motivo da não conclusão.');
    if (estado === 'feita' && exigeFotoFeita && fotosLimpas.length === 0)
      return toast.error('Foto de comprovação é obrigatória na conclusão.');
    if (estado === 'parcial' && exigeFotoParcial && fotosLimpas.length === 0)
      return toast.error('Foto de comprovação é obrigatória na conclusão parcial.');
    setBusy(true);
    try {
      await api.concluirTarefa(
        tarefa.id,
        estado,
        estado === 'nao_feita' ? motivo.trim() : undefined,
        estado === 'nao_feita' ? undefined : fotosLimpas,
        estado === 'nao_feita' ? undefined : await marcas.das(fotosLimpas),
        mesmaFoto,
      );
      toast.success('Status atualizado.');
      onChanged();
    } catch (e) {
      const repete = fotoRepetidaDe(e);
      if (repete) return setRepetida(repete);
      toast.error(e instanceof Error ? e.message : 'Erro ao atualizar');
    } finally {
      setBusy(false);
    }
  }

  /** Abre a câmera, ou o arquivo, no lugar da repetida. Ela só sai quando a outra chegar. */
  function tirarOutra() {
    const vaga = Math.max(0, fotos.findIndex((f) => repetida?.fotos.includes(f)));
    document.getElementById(`tarefa-foto-${tarefa.id}-${vaga}`)?.click();
  }

  const gravarEdicao = (quem: string | null) =>
    api.editarTarefa(tarefa.id, {
      titulo: titulo.trim(),
      horario: horario || null,
      horarioFim: horarioFim || null,
      prioridade: prioridade || null,
      setorId: setorId || null,
      funcaoId,
      colaboradorResolvidoId: quem,
    });

  async function salvarEdicao() {
    if (!funcaoId) return toast.error('Selecione a função.');
    setBusy(true);
    setRecusada(null);
    try {
      await gravarEdicao(colaboradorId || null);
      toast.success('Tarefa atualizada.');
      onChanged();
    } catch (e) {
      const semTreino = recusaDoTreino(e);
      if (semTreino) setRecusada(semTreino);
      else toast.error(handleApiError(e, 'Não consegui salvar a tarefa agora. Tente de novo.'));
    } finally {
      setBusy(false);
    }
  }

  async function excluir() {
    if (!motivo.trim()) return toast.error('Informe o motivo da exclusão.');
    setBusy(true);
    try {
      await api.excluirTarefa(tarefa.id, motivo.trim());
      toast.success('Tarefa excluída.');
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao excluir');
    } finally {
      setBusy(false);
    }
  }

  function FotoSlots({ exige }: { exige: boolean }) {
    return (
      <div className="space-y-1.5" role="group" aria-labelledby="tarefa-fotos-rotulo">
        <Label id="tarefa-fotos-rotulo" className="text-xs">
          Fotos de comprovação {exige ? '(obrigatória)' : '(opcional)'} — até 3
        </Label>
        <div className="flex flex-wrap gap-2">
          {[0, 1, 2].map((i) => (
            <ImageUpload
              key={i}
              value={fotos[i] ?? ''}
              aoEnviar={marcas.anotar}
              onChange={(url) => {
                setRepetida(null);
                setFotos((f) => {
                  const cp = [...f];
                  cp[i] = url;
                  return cp;
                });
              }}
              id={`tarefa-foto-${tarefa.id}-${i}`}
              alt="Comprovação"
              capture={ehMobile}
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[60] grid place-items-center bg-black/40 p-4" onClick={onClose}>
      <Card className="max-h-[88dvh] w-full max-w-md space-y-4 overflow-y-auto p-5" onClick={(e) => e.stopPropagation()}>
        <div>
          <h2 className="font-display text-base font-bold">{tarefa.titulo}</h2>
          <p className="text-xs text-muted-foreground">
            {[tarefa.setorNome, tarefa.funcaoNome, tarefa.colaboradorNome ?? 'em aberto']
              .filter(Boolean)
              .join(' · ')}
            {tarefa.horario ? ` · ${String(tarefa.horario).slice(0, 5)}${tarefa.horarioFim ? `–${String(tarefa.horarioFim).slice(0, 5)}` : ''}` : ''}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <span className="inline-block rounded-md bg-secondary px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
              {ESTADO_LABEL[tarefa.estado] ?? tarefa.estado}
            </span>
            {tarefa.prioridade && (
              <span className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-semibold ${tarefa.prioridade === 'alta' ? 'bg-destructive/15 text-destructive' : tarefa.prioridade === 'media' ? 'bg-warn/15 text-warn' : 'bg-secondary text-muted-foreground'}`}>
                Prioridade {tarefa.prioridade === 'media' ? 'média' : tarefa.prioridade}
              </span>
            )}
          </div>
        </div>

        {/* Fotos já registradas */}
        {modo === 'view' && Array.isArray(tarefa.fotos) && tarefa.fotos.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {tarefa.fotos.map((u: string, i: number) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={i} src={u} alt="Comprovação" className="h-16 w-16 rounded-md object-cover" />
            ))}
          </div>
        )}
        {modo === 'view' && tarefa.motivo && (
          <p className="rounded-md bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
            Motivo: {tarefa.motivo}
          </p>
        )}

        {/* A tarefa da máquina que espera quem tem o treino */}
        {modo === 'view' && treino && (
          <TreinoDaMaquina
            titulo={tarefa.colaboradorId ? 'Quem está com ela não tem o treino em dia' : 'Esta tarefa está sem dono'}
            treino={treino}
            podePassar={podeEditar}
            passar={(p) => api.editarTarefa(tarefa.id, { colaboradorResolvidoId: p.id })}
            aoPassar={onChanged}
          />
        )}

        {/* VIEW: ações */}
        {modo === 'view' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Button type="button" size="sm" onClick={() => setModo('feita')}>Concluída</Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setModo('parcial')}>Parcial</Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setModo('nao_feita')}>Não concluída</Button>
            </div>
            {podeEditar && (
              <div className="flex gap-2 border-t border-border pt-3">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="flex-1"
                  onClick={() => {
                    setRecusada(null);
                    setModo('editar');
                  }}
                >
                  Editar
                </Button>
                <Button type="button" size="sm" variant="ghost" className="flex-1 text-destructive" onClick={() => setModo('excluir')}>Excluir</Button>
              </div>
            )}
          </div>
        )}

        {/* CONCLUÍDA / PARCIAL: foto conforme política */}
        {(modo === 'feita' || modo === 'parcial') && (
          <div className="space-y-3">
            <FotoSlots exige={modo === 'feita' ? exigeFotoFeita : exigeFotoParcial} />
            {repetida ? (
              <AvisoDaFotoRepetida texto={repetida.texto} salvando={busy} tirarOutra={tirarOutra} ehEsta={() => void mudarStatus(modo, true)} />
            ) : (
              <div className="flex gap-2">
                <Button type="button" className="flex-1" disabled={busy} onClick={() => mudarStatus(modo)}>
                  {busy ? 'Salvando…' : modo === 'feita' ? 'Marcar concluída' : 'Marcar parcial'}
                </Button>
                <Button type="button" variant="outline" onClick={() => setModo('view')}>Voltar</Button>
              </div>
            )}
          </div>
        )}

        {/* NÃO CONCLUÍDA: só motivo */}
        {modo === 'nao_feita' && (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="mv" className="text-xs">Motivo da não conclusão</Label>
              <textarea id="mv" value={motivo} onChange={(e) => setMotivo(e.target.value)}
                className="min-h-[72px] w-full rounded-md border border-border bg-card px-3 py-2 text-sm outline-none"
                placeholder="Ex.: faltou material / sem tempo no turno" />
            </div>
            <div className="flex gap-2">
              <Button type="button" className="flex-1" disabled={busy} onClick={() => mudarStatus('nao_feita')}>
                {busy ? 'Salvando…' : 'Marcar não concluída'}
              </Button>
              <Button type="button" variant="outline" onClick={() => setModo('view')}>Voltar</Button>
            </div>
          </div>
        )}

        {/* EDITAR */}
        {modo === 'editar' && (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="et" className="text-xs">Título</Label>
              <Input id="et" value={titulo} onChange={(e) => setTitulo(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="es" className="text-xs">Setor (opcional)</Label>
              <Select id="es" value={setorId} onChange={(e) => setSetorId(e.target.value)}>
                <option value="">Sem setor específico</option>
                {setores.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ef" className="text-xs">Função</Label>
              <Select id="ef" value={funcaoId} onChange={(e) => setFuncaoId(e.target.value)} required>
                <option value="">Selecione…</option>
                {funcoes.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="er" className="text-xs">Responsável</Label>
              <Select
                id="er"
                value={colaboradorId}
                onChange={(e) => {
                  setColaboradorId(e.target.value);
                  setRecusada(null);
                }}
                disabled={!funcaoId}
              >
                <option value="">Em aberto</option>
                {/* Quem está com ela pode ser de outra função (a máquina pede o treino, não a função). */}
                {tarefa.colaboradorId && tarefa.colaboradorNome && !responsaveis.some((c) => c.id === tarefa.colaboradorId) && (
                  <option value={tarefa.colaboradorId}>{tarefa.colaboradorNome}</option>
                )}
                {responsaveis.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5">
                <Label htmlFor="eh" className="text-xs">Horário inicial</Label>
                <Input id="eh" type="time" value={horario} onChange={(e) => setHorario(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ehf" className="text-xs">Horário final</Label>
                <Input id="ehf" type="time" value={horarioFim} onChange={(e) => setHorarioFim(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="epr" className="text-xs">Prioridade</Label>
              <Select id="epr" value={prioridade} onChange={(e) => setPrioridade(e.target.value)}>
                <option value="">Sem prioridade</option>
                <option value="alta">Alta</option>
                <option value="media">Média</option>
                <option value="baixa">Baixa</option>
              </Select>
            </div>
            {recusada && (
              <TreinoDaMaquina
                key={recusada.texto}
                titulo="A tarefa não mudou"
                texto={recusada.texto}
                treino={recusada}
                alerta
                passar={(p) => gravarEdicao(p.id)}
                aoPassar={onChanged}
              />
            )}
            <div className="flex gap-2">
              <Button type="button" className="flex-1" disabled={busy} onClick={salvarEdicao}>
                {busy ? 'Salvando…' : 'Salvar'}
              </Button>
              <Button type="button" variant="outline" onClick={() => setModo('view')}>Voltar</Button>
            </div>
          </div>
        )}

        {/* EXCLUIR */}
        {modo === 'excluir' && (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="xm" className="text-xs">Motivo da exclusão</Label>
              <textarea id="xm" value={motivo} onChange={(e) => setMotivo(e.target.value)}
                className="min-h-[72px] w-full rounded-md border border-border bg-card px-3 py-2 text-sm outline-none"
                placeholder="Por que esta tarefa está sendo excluída?" />
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="destructive" className="flex-1" disabled={busy} onClick={excluir}>
                {busy ? 'Excluindo…' : 'Excluir tarefa'}
              </Button>
              <Button type="button" variant="outline" onClick={() => setModo('view')}>Voltar</Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
