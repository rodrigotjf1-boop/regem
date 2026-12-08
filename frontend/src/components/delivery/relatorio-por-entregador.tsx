'use client';

import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { diasAtrasNaLoja, hojeNaLoja } from '@/lib/hoje-na-loja';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useModoDaLista } from '@/components/ui/lista';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DELIVERY › RELATÓRIOS DE ENTREGA › POR ENTREGADOR (Frente 4): as entregas, o tempo médio e os ganhos de cada entregador no
// período. Era a página inteira; com a parte "Pedidos" (AE-15, protótipo `regem-acerto-entregador.html`) virou a 2ª parte.
// O "hoje" e a semana saem do dia da loja (V46, ERR-551); só a leitura mais nova pinta a tela (V64); e o "não li" não se
// confunde com "sem entregas" (V37).

const brlC = (centavos: number) =>
  Number((centavos || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dur = (seg?: number | null) => {
  if (seg == null) return '—';
  const m = Math.round(seg / 60);
  if (m < 1) return '<1 min';
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;
};
const dataBR = (s?: string) => {
  if (!s) return '';
  const [y, m, d] = s.split('-');
  return `${d}/${m}/${y}`;
};

type Preset = 'hoje' | 'semana' | 'mes' | 'custom';
const PRESETS: { id: Preset; label: string }[] = [
  { id: 'hoje', label: 'Hoje' },
  { id: 'semana', label: 'Semana' },
  { id: 'mes', label: 'Mês' },
  { id: 'custom', label: 'Personalizado' },
];

/** O período do atalho, pelo dia da loja: a semana começa na segunda; o mês, no dia 1. */
function periodoDoPreset(preset: Preset, inicio: string, fim: string): { inicio: string; fim: string } {
  if (preset === 'custom') return { inicio, fim };
  const hoje = hojeNaLoja();
  if (preset === 'hoje') return { inicio: hoje, fim: hoje };
  if (preset === 'semana') {
    const desdeSegunda = (new Date(`${hoje}T12:00:00Z`).getUTCDay() + 6) % 7; // 0 = segunda
    return { inicio: diasAtrasNaLoja(desdeSegunda), fim: hoje };
  }
  return { inicio: `${hoje.slice(0, 8)}01`, fim: hoje };
}

export function RelatorioPorEntregador() {
  const [preset, setPreset] = useState<Preset>('hoje');
  const [inicio, setInicio] = useState('');
  const [fim, setFim] = useState('');
  const [dados, setDados] = useState<any>(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');
  const [expandido, setExpandido] = useState<string | null>(null);
  const ler = useRef(soAMaisNova()).current;
  // A lista nunca rola para o lado (V45, como o ERR-430): a tabela pede 640 px; sem esse espaço, cartões.
  const { caixa, modo } = useModoDaLista('entregas-por-entregador');

  const periodo = useMemo(() => periodoDoPreset(preset, inicio, fim), [preset, inicio, fim]);

  function carregar() {
    if (!periodo.inicio || !periodo.fim) return;
    setCarregando(true);
    setErro('');
    void ler(
      () => api.relatorioEntregas(periodo.inicio, periodo.fim),
      (r) => setDados(r),
      (e) => {
        setDados(null);
        setErro(e instanceof Error ? e.message : 'A conexão com o servidor falhou.');
      },
      () => setCarregando(false),
    );
  }

  // Recarrega ao trocar o atalho; no personalizado, só com as duas datas.
  useEffect(() => {
    if (preset !== 'custom' || (inicio && fim)) carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [periodo.inicio, periodo.fim, preset]);

  const linhas = (dados?.entregadores ?? []) as any[];
  const tot = dados?.totais ?? {};
  const semLinhas = carregando ? 'Carregando…' : erro ? null : 'Sem entregas no período selecionado.';
  const naoLeu = !carregando && erro && (
    <div role="alert" className="space-y-2">
      <p className="font-semibold text-foreground">Não deu para ler as entregas agora.</p>
      <p className="text-xs">{erro}</p>
      <Button type="button" size="sm" variant="outline" onClick={carregar}>
        Tentar de novo
      </Button>
    </div>
  );

  return (
    <>
      {/* Filtro de período */}
      <Card className="p-3">
        <div className="flex flex-wrap items-center gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={preset === p.id}
              onClick={() => setPreset(p.id)}
              className={`rounded-full px-3 py-1.5 text-sm font-semibold transition ${
                preset === p.id ? 'bg-primary text-primary-foreground' : 'border border-border text-muted-foreground hover:bg-muted'
              }`}
            >
              {p.label}
            </button>
          ))}
          {preset === 'custom' && (
            <div className="flex flex-wrap items-center gap-2">
              <Input
                type="date"
                value={inicio}
                max={fim || undefined}
                onChange={(e) => setInicio(e.target.value)}
                className="h-9 w-auto"
                aria-label="Data inicial"
              />
              <span className="text-muted-foreground">até</span>
              <Input
                type="date"
                value={fim}
                min={inicio || undefined}
                onChange={(e) => setFim(e.target.value)}
                className="h-9 w-auto"
                aria-label="Data final"
              />
            </div>
          )}
          <div className="ml-auto flex items-center gap-2">
            <Button type="button" variant="outline" onClick={carregar} disabled={carregando}>
              {carregando ? 'Carregando…' : 'Atualizar'}
            </Button>
          </div>
        </div>
        {dados?.periodo && (
          <p className="mt-2 text-xs text-muted-foreground">
            Período: {dataBR(dados.periodo.inicio)} a {dataBR(dados.periodo.fim)}
          </p>
        )}
      </Card>

      {/* Totais (as 3 dimensões: entregas · tempo/entrega · ganhos) */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Entregas</p>
          <p className="font-mono text-2xl font-bold">{tot.entregas ?? 0}</p>
          <p className="text-xs text-muted-foreground">{tot.entregadores ?? 0} entregador(es) com movimento</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Tempo médio / entrega</p>
          <p className="font-mono text-2xl font-bold">{dur(tot.tempoMedioSeg)}</p>
          <p className="text-xs text-muted-foreground">ciclo (saída → volta) ÷ entregas</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Ganhos no período</p>
          <p className="font-mono text-2xl font-bold">{brlC(tot.ganhosCentavos ?? 0)}</p>
          <p className="text-xs text-muted-foreground">diária × dias + taxas do modelo</p>
        </Card>
      </div>

      {/* Tabela por entregador */}
      <Card className="p-0">
        <div ref={caixa} className="overflow-x-auto">
          {modo === 2 ? (
            <ul className="divide-y divide-border/60" aria-label="Entregas, tempo médio e ganhos por entregador no período" data-entregadores-cartoes>
              {linhas.length === 0 && (
                <li className="px-4 py-10 text-center text-sm text-muted-foreground">{semLinhas ?? naoLeu}</li>
              )}
              {linhas.map((l) => {
                const aberto = expandido === l.colaboradorId;
                const bairros = (l.bairros ?? []) as any[];
                return (
                  <li key={l.colaboradorId} className="space-y-2 px-4 py-3 text-sm">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <span className="min-w-0 break-words font-medium">{l.nome ?? '—'}</span>
                      <span className="font-mono font-semibold">{brlC(l.ganhosCentavos)}</span>
                    </div>
                    <dl className="grid grid-cols-3 gap-2 text-xs">
                      <div><dt className="font-semibold text-muted-foreground">Entregas</dt><dd className="m-0 font-mono">{l.entregas}</dd></div>
                      <div><dt className="font-semibold text-muted-foreground">Dias</dt><dd className="m-0 font-mono">{l.dias}</dd></div>
                      <div><dt className="font-semibold text-muted-foreground">Tempo médio</dt><dd className="m-0 font-mono">{dur(l.tempoMedioSeg)}</dd></div>
                    </dl>
                    {bairros.length > 0 && (
                      <div className="space-y-1.5">
                        <button
                          type="button"
                          aria-expanded={aberto}
                          onClick={() => setExpandido(aberto ? null : l.colaboradorId)}
                          className="text-xs font-semibold text-primary hover:underline"
                        >
                          {aberto ? 'ocultar os bairros' : `${bairros.length} bairro(s)`}
                        </button>
                        {aberto && (
                          <div className="flex flex-wrap gap-1.5">
                            {bairros.map((b, i) => (
                              <span key={i} className="rounded-full border border-border bg-card px-2.5 py-1 text-xs">
                                {b.bairro} · <span className="font-mono font-semibold">{b.n}</span>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <table className="w-full min-w-[640px] text-sm">
              <caption className="sr-only">Entregas, tempo médio e ganhos por entregador no período</caption>
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-2 font-semibold">Entregador</th>
                  <th className="px-4 py-2 text-right font-semibold">Entregas</th>
                  <th className="px-4 py-2 text-right font-semibold">Dias</th>
                  <th className="px-4 py-2 text-right font-semibold">Tempo médio</th>
                  <th className="px-4 py-2 text-right font-semibold">Ganhos</th>
                  <th className="px-4 py-2 text-right font-semibold">Bairros</th>
                </tr>
              </thead>
              <tbody>
                {linhas.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-muted-foreground">
                      {semLinhas ?? naoLeu}
                    </td>
                  </tr>
                )}
                {linhas.map((l) => {
                  const aberto = expandido === l.colaboradorId;
                  const bairros = (l.bairros ?? []) as any[];
                  return (
                    <Fragment key={l.colaboradorId}>
                      <tr className="border-b border-border/60">
                        <td className="px-4 py-2.5 font-medium">{l.nome ?? '—'}</td>
                        <td className="px-4 py-2.5 text-right font-mono">{l.entregas}</td>
                        <td className="px-4 py-2.5 text-right font-mono text-muted-foreground">{l.dias}</td>
                        <td className="px-4 py-2.5 text-right font-mono">{dur(l.tempoMedioSeg)}</td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold">{brlC(l.ganhosCentavos)}</td>
                        <td className="px-4 py-2.5 text-right">
                          {bairros.length > 0 ? (
                            <button
                              type="button"
                              aria-expanded={aberto}
                              onClick={() => setExpandido(aberto ? null : l.colaboradorId)}
                              className="text-xs font-semibold text-primary hover:underline"
                            >
                              {aberto ? 'ocultar' : `${bairros.length} bairro(s)`}
                            </button>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </td>
                      </tr>
                      {aberto && bairros.length > 0 && (
                        <tr className="border-b border-border/60 bg-muted/40">
                          <td colSpan={6} className="px-4 py-2">
                            <div className="flex flex-wrap gap-1.5">
                              {bairros.map((b, i) => (
                                <span key={i} className="rounded-full border border-border bg-card px-2.5 py-1 text-xs">
                                  {b.bairro} · <span className="font-mono font-semibold">{b.n}</span>
                                </span>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </Card>
    </>
  );
}
