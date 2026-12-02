'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, getToken, getCategoria } from '@/lib/api';
import { soAMaisNova, type EstadoDaLeitura } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { Shell } from '@/components/app-shell/shell';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import { dataHoraNaLoja } from '@/lib/hoje-na-loja';

/* eslint-disable @typescript-eslint/no-explicit-any */
const brl = (n: number) =>
  Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
// A hora da transação no fuso da LOJA, não no do computador (FIN-R2-35).
const hora = (d?: string) => dataHoraNaLoja(d, { hour: '2-digit', minute: '2-digit' });

// A cobrança SEM VENDA LIGADA (FIN-R12, rodada 12): ainda apta, sem a chave da venda e sem comanda — de antes da atualização do
// sistema. O servidor não adivinha de qual venda ela é: enquanto houver uma na loja, o PDV não cobra nem fecha venda
// (`TEF_COBRANCA_SEM_VENDA`) e o gestor confere aqui. A mesma regra do servidor (`cobranca-sem-venda.ts`).
const SITUACOES_APTAS = ['pendente', 'processando', 'aprovado'];
const semVendaLigada = (p: any) => !p?.chaveVenda && !p?.comandaId && SITUACOES_APTAS.includes(p?.status);
// O simulador (rodada 13 — a mesma regra do servidor, `TefService.simular`): só a cobrança da maquininha de TESTE ainda em curso; a
// sem venda pendente não recebe resultado nenhum (o gestor a marca cancelada).
const podeSimular = (p: any) =>
  (p?.status === 'pendente' || p?.status === 'processando') && p?.provedor === 'mock' && !(semVendaLigada(p) && p?.status === 'pendente');

const COR: Record<string, string> = {
  aprovado: 'bg-ok/10 text-ok',
  negado: 'bg-destructive/10 text-destructive',
  cancelado: 'bg-secondary text-muted-foreground',
  pendente: 'bg-warn/10 text-warn',
  processando: 'bg-warn/10 text-warn',
};

export default function TefPage() {
  const router = useRouter();
  // cat resolvido no cliente (evita divergência de hidratação com o SSR).
  const [cat, setCat] = useState<string | null>(null);
  const isGestor = ['presidente', 'gerente', 'supervisao'].includes(cat ?? '');
  const [pagamentos, setPagamentos] = useState<any[] | null>(null);
  // A configuração LIDA do servidor; `null` = ainda não lida. A falha da leitura não vira "TEF desligado, provedor mock"
  // (FIN-R2-30): antes, com a leitura falhando, a tela mostrava desligado e o clique gravava `provedor: 'mock'` por cima do
  // provedor de verdade. Agora o interruptor fica travado até ler, e o clique manda só o `ativo`.
  const [cfg, setCfg] = useState<{ ativo?: boolean; provedor?: string } | null>(null);
  const [erroCfg, setErroCfg] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');

  // A leitura automática (a cada 10 s) e o "ligar/desligar" passam pela MESMA fila da leitura mais nova (FIN-R3-17 da
  // auditoria de 29/11/2026): a leitura que saiu ANTES do clique e voltou depois dele pintava "desligado" por cima do "TEF
  // ligado" já confirmado. Agora a resposta do clique é a mais nova (a velha não pinta), e nenhuma leitura sai enquanto ele
  // grava (`gravando`).
  const filaDaConfig = useRef(soAMaisNova()).current;
  const gravando = useRef(false);
  const lerConfig = useCallback(async () => {
    if (gravando.current) return;
    await filaDaConfig(
      () => api.tefConfig() as Promise<any>,
      (c) => {
        setCfg(c);
        setErroCfg('');
      },
      (e) => setErroCfg(e instanceof Error ? e.message : 'Não deu para ler a configuração do TEF.'),
    );
  }, [filaDaConfig]);

  // As TRANSAÇÕES têm a fila delas (FIN-R4-10, auditoria do Financeiro, rodada 4): a leitura de 10 s que saiu antes e voltou
  // depois de uma mais nova pintava de novo "pendente" por cima do "aprovado" já mostrado (a fila da configuração não cobria a
  // lista). Agora só a resposta da leitura mais nova pinta a lista — e o erro de uma leitura velha também não.
  const filaDasTransacoes = useRef(soAMaisNova()).current;
  // Os estados da LISTA separados (FIN-R6-09, rodada 6): "carregando" só enquanto a consulta corre; a falha mostra o erro com
  // "Tentar de novo" (e a última lista boa, se houver) — antes, sem lista anterior, a tela dizia "Resposta indisponível" e
  // "Carregando…" ao mesmo tempo.
  const [estadoLista, setEstadoLista] = useState<EstadoDaLeitura>('carregando');
  const lerTransacoes = useCallback(() => {
    setEstadoLista('carregando');
    return filaDasTransacoes(
      () => api.tefListar() as Promise<any[]>,
      (ps) => {
        setPagamentos(ps);
        setErro('');
        setEstadoLista('ok');
      },
      (e) => {
        setErro(e instanceof Error ? e.message : 'Erro ao carregar');
        setEstadoLista('erro');
      },
    );
  }, [filaDasTransacoes]);

  const reload = useCallback(async () => {
    await Promise.allSettled([lerTransacoes(), lerConfig()]);
  }, [lerConfig, lerTransacoes]);

  useEffect(() => {
    if (!getToken()) {
      router.replace('/entrar');
      return;
    }
    setCat(getCategoria());
    reload();
    const t = setInterval(reload, 10000);
    return () => clearInterval(t);
  }, [reload, router]);

  async function toggleAtivo(ativo: boolean) {
    if (!cfg || erroCfg || salvando || gravando.current) return;
    gravando.current = true;
    setSalvando(true);
    try {
      // Só o que a pessoa mudou: o provedor fica o que está gravado.
      await filaDaConfig(
        () => api.setTefConfig({ ativo }) as Promise<any>,
        (c) => {
          setCfg(c);
          toast.success(ativo ? 'TEF ligado.' : 'TEF desligado.');
        },
        (e) => {
          throw e;
        },
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao salvar');
    } finally {
      gravando.current = false;
      setSalvando(false);
    }
  }

  // Marcar cancelada (o caminho manual do gestor, `POST /tef/pagamentos/:id/cancelar`): o estorno de verdade é feito NA
  // maquininha; aqui só se registra. O servidor grava só se a situação ainda é a lida (a que mudou no meio volta com o motivo).
  const [cancelando, setCancelando] = useState<any | null>(null);
  const [marcando, setMarcando] = useState(false);
  async function marcarCancelada(p: any) {
    if (marcando) return;
    setMarcando(true);
    try {
      await api.tefCancelar(p.id, {});
      toast.success('Cobrança marcada como cancelada.');
      setCancelando(null);
      await lerTransacoes();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não deu para marcar como cancelada.');
    } finally {
      setMarcando(false);
    }
  }
  const semVenda = (pagamentos ?? []).filter(semVendaLigada);

  async function simular(p: any, status: string) {
    try {
      await api.tefSimular(p.id, status);
      toast.success(status === 'aprovado' ? 'Aprovado (simulado).' : 'Negado (simulado).');
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro');
    }
  }

  return (
    <Shell eyebrow="Pagamentos · TEF" title="TEF / Maquininha">
      <div className="max-w-3xl space-y-4">
        {/* O erro da lista mora no cartão das transações (FIN-R6-09). */}

        {semVenda.length > 0 && (
          <Card className="border-warn/60 p-4" role="region" aria-labelledby="tef-sem-venda-titulo">
            <h2 id="tef-sem-venda-titulo" className="font-display text-base font-bold">
              Cobrança na maquininha sem venda ligada ({semVenda.length})
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {semVenda.length === 1 ? 'Esta cobrança é' : 'Estas cobranças são'} de antes da atualização do sistema e não têm venda
              ligada. Enquanto houver uma delas, o PDV desta loja não cobra na maquininha nem fecha venda. Confira cada uma na
              maquininha: se foi aprovada, estorne lá; depois marque aqui como cancelada.
            </p>
            <ul className="mt-3 space-y-2">
              {semVenda.map((p) => (
                <li key={`sem-venda-${p.id}`} className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-3">
                  <span className="font-mono text-sm font-bold">{brl(Number(p.valor))}</span>
                  <span className="text-xs capitalize text-muted-foreground">{p.forma}</span>
                  <span className={`rounded px-1.5 py-0.5 text-xs ${COR[p.status] ?? ''}`}>{p.status}</span>
                  {p.nsu && <span className="font-mono text-[11px] text-muted-foreground">NSU {p.nsu}</span>}
                  <span className="ml-auto text-xs text-muted-foreground">{dataHoraNaLoja(p.criadoEm)}</span>
                  <div className="flex w-full flex-wrap items-center gap-2 pt-1">
                    {isGestor ? (
                      <Button type="button" size="sm" variant="outline" onClick={() => setCancelando(p)}>
                        Marcar cancelada
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">Só um gestor marca como cancelada.</span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        )}

        {isGestor && (
          <Card className="p-4">
            {erroCfg && (
              <div role="alert" className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-2 text-sm text-destructive">
                <span>Não deu para ler a configuração do TEF ({erroCfg}). Nada foi mudado.</span>
                <Button type="button" size="sm" variant="outline" onClick={() => lerConfig()}>
                  Tentar de novo
                </Button>
              </div>
            )}
            <label htmlFor="tef-ativo" className="flex items-center gap-2 text-sm font-medium">
              <input
                id="tef-ativo"
                type="checkbox"
                checked={!!cfg?.ativo}
                disabled={!cfg || !!erroCfg || salvando}
                onChange={(e) => toggleAtivo(e.target.checked)}
                className="h-4 w-4 accent-primary"
              />
              TEF ativo (cobrança de cartão/pix na maquininha)
            </label>
            <p className="mt-2 text-xs text-muted-foreground">
              {cfg
                ? <>A maquininha é operada pelo agente TEF no servidor local (edge). Sem o agente/pinpad, use “simular” abaixo para aprovar uma cobrança pendente (teste). Provedor: {cfg.provedor}.</>
                : erroCfg ? 'A situação do TEF só aparece depois de ler a configuração.' : 'Lendo a configuração…'}
            </p>
          </Card>
        )}

        <Card className="p-4">
          <p className="mb-3 text-sm font-medium text-muted-foreground">
            Transações {pagamentos ? `(${pagamentos.length})` : ''}
          </p>
          {estadoLista === 'erro' && (
            <div role="alert" className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-2 text-sm text-destructive">
              <span>
                Não deu para ler as transações ({erro}).{pagamentos ? ' Mostrando a última lista lida.' : ''}
              </span>
              <Button type="button" size="sm" variant="outline" onClick={() => lerTransacoes()}>
                Tentar de novo
              </Button>
            </div>
          )}
          {!pagamentos && estadoLista === 'carregando' && <p className="text-sm text-muted-foreground">Carregando…</p>}
          {estadoLista === 'ok' && pagamentos?.length === 0 && (
            <p className="text-sm text-muted-foreground">Nenhuma transação ainda.</p>
          )}
          <div className="space-y-2">
            {pagamentos?.map((p) => (
              <div key={p.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-3">
                <span className="font-mono text-sm font-bold">{brl(Number(p.valor))}</span>
                <span className="text-xs capitalize text-muted-foreground">{p.forma}</span>
                <span className={`rounded px-1.5 py-0.5 text-xs ${COR[p.status] ?? ''}`}>{p.status}</span>
                {p.nsu && <span className="font-mono text-[11px] text-muted-foreground">NSU {p.nsu}</span>}
                {p.bandeira && <span className="text-[11px] text-muted-foreground">{p.bandeira}</span>}
                {semVendaLigada(p) && (
                  <span className="rounded bg-warn/10 px-1.5 py-0.5 text-xs text-warn">Sem venda ligada</span>
                )}
                <span className="ml-auto text-xs text-muted-foreground">{hora(p.criadoEm)}</span>
                {podeSimular(p) && isGestor && (
                  <div className="flex w-full gap-2 pt-1">
                    <Button type="button" size="sm" onClick={() => simular(p, 'aprovado')}>Simular aprovado</Button>
                    <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => simular(p, 'negado')}>Simular negado</Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </Card>
      </div>

      {cancelando && (
        <Dialogo
          titulo="Marcar a cobrança como cancelada?"
          alerta
          aoFechar={() => {
            if (!marcando) setCancelando(null);
          }}
          rodape={
            <>
              <Button type="button" variant="outline" disabled={marcando} onClick={() => setCancelando(null)}>
                Voltar
              </Button>
              <Button type="button" disabled={marcando} onClick={() => marcarCancelada(cancelando)}>
                {marcando ? 'Marcando…' : 'Marcar cancelada'}
              </Button>
            </>
          }
        >
          <p className="text-sm">
            <span className="font-mono font-bold">{brl(Number(cancelando.valor))}</span> · {cancelando.forma} ·{' '}
            {dataHoraNaLoja(cancelando.criadoEm)}
            {cancelando.nsu ? ` · NSU ${cancelando.nsu}` : ''}
          </p>
          <p className="mt-2 text-sm text-muted-foreground">
            Confira na maquininha antes: se esta cobrança foi aprovada, estorne lá. Aqui o Regem só registra que ela foi cancelada —
            nenhum estorno sai daqui.
          </p>
        </Dialogo>
      )}
    </Shell>
  );
}
