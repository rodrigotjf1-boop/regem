'use client';

import { Fragment, useEffect, useMemo, useState } from 'react';
import { api, getToken, getCategoria, podeVerFinanceiro } from '@/lib/api';
import { atalhoDePeriodoNaLoja } from '@/lib/hoje-na-loja';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useModoDaLista } from '@/components/ui/lista';
import { diasPorExtenso, nomeDoVinculo } from '@/components/entregadores/textos';
import { useEscopoDeLoja } from '@/components/relatorios/escopo';
import { useLeitura } from '@/components/relatorios/leitura';
import { AvisoDeAtualizacao, ErroDeLeitura } from '@/components/relatorios/pecas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DELIVERY › RELATÓRIOS DE ENTREGA › POR ENTREGADOR (Frente 4): as entregas, o tempo médio e os ganhos de cada entregador no
// período. Era a página inteira; com a parte "Pedidos" (AE-15, protótipo `regem-acerto-entregador.html`) virou a 2ª parte,
// com o que a auditoria de Relatórios R1 (#1689) acertou nela: a loja em uso e "Somar todas as lojas" (REL-R1-05), os ganhos
// só com "Ver valores em R$" (L2), carregando × erro × vazio (REL-R1-16) e o período pelo dia da loja (REL-R1-17).

/** Quem abre "Relatórios de entrega" — a página manda os outros embora; esta parte só lê depois de conferir. */
export const PERFIS_DE_ENTREGA = ['presidente', 'gerente', 'supervisao', 'execucao'];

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

/** O vínculo debaixo do nome (o servidor antigo não manda: nada aparece). */
function Vinculo({ l }: { l: any }) {
  const v = nomeDoVinculo(l.vinculo);
  return v ? <span className="block text-xs font-normal text-muted-foreground">{v}</span> : null;
}

/** Os dias um a um, no cartão: "09/01, 16/01 e 23/01". */
function QuaisDias({ l }: { l: any }) {
  if (!l.datas?.length) return null;
  return (
    <div className="min-w-0 basis-full">
      <dt className="font-semibold text-muted-foreground">Quais</dt>
      <dd className="m-0 break-words">{diasPorExtenso(l.datas)}</dd>
    </div>
  );
}

export function RelatorioPorEntregador() {
  const [preset, setPreset] = useState<Preset>('hoje');
  const [inicio, setInicio] = useState('');
  const [fim, setFim] = useState('');
  const [expandido, setExpandido] = useState<string | null>(null);
  // A lista nunca rola para o lado (V45, como o ERR-430): a tabela pede 640 px; sem esse espaço, cartões.
  const { caixa, modo } = useModoDaLista('entregas-por-entregador');
  // De qual loja são os números (REL-R1-05): a loja em uso; o presidente com mais de uma loja pode somar todas.
  const loja = useEscopoDeLoja();
  // Quem é o usuário e que horas são só se sabem no navegador (V35): até lá, nada é pedido.
  const [acesso, setAcesso] = useState({ pode: false, verFin: false });
  const [agora, setAgora] = useState<Date | null>(null);
  const [versao, setVersao] = useState(0);

  // Hoje, Semana e Mês pelo DIA DA LOJA (REL-R1-17, V46) — nunca pelo relógio do computador: num navegador em UTC, às
  // 22h30 de São Paulo o "Hoje" já pedia o dia seguinte. "Atualizar" lê o relógio de novo (passou da meia-noite: o dia novo).
  const periodo = useMemo(
    () => (preset === 'custom' ? { inicio, fim } : agora ? atalhoDePeriodoNaLoja(preset, agora) : { inicio: '', fim: '' }),
    [preset, inicio, fim, agora],
  );

  useEffect(() => {
    // A página leva a `/entrar` ou ao `/painel` quem não pode estar aqui; esta parte só confere antes de pedir.
    if (!getToken() || !PERFIS_DE_ENTREGA.includes(getCategoria() ?? '')) return;
    setAcesso({ pode: true, verFin: podeVerFinanceiro() });
    setAgora(new Date());
  }, []);

  // Uma leitura por recorte (período + loja), só a mais nova vale (V64). Carregando, erro e vazio são três estados (REL-R1-16,
  // V37): a falha da primeira leitura mostra o erro com "Tentar de novo" — nunca "Sem entregas" nem indicadores zerados; a
  // falha de um "Atualizar" do mesmo recorte mantém os números da última leitura com o aviso. No personalizado, só com as
  // duas datas.
  const chave = periodo.inicio && periodo.fim ? `${periodo.inicio}|${periodo.fim}|${loja.total ? 'total' : 'loja'}` : '';
  const leitura = useLeitura<any>(() => api.relatorioEntregas(periodo.inicio, periodo.fim, loja.total), chave, acesso.pode, versao);
  const atualizar = () => {
    setAgora(new Date());
    setVersao((v) => v + 1);
  };

  const dados = leitura.dados;
  // "Ganhos" em R$ só para quem tem "Ver valores em R$" — o servidor já manda nulo para os outros (L2 da auditoria R1).
  const veValores = acesso.verFin && dados?.verFinanceiro !== false;
  const linhas = (dados?.entregadores ?? []) as any[];
  const tot = dados?.totais ?? {};
  const semLinhas = !chave
    ? 'Escolha as duas datas do período.'
    : dados === null
      ? leitura.erro || leitura.semAcesso
        ? 'O relatório não carregou.'
        : 'Carregando…'
      : 'Sem entregas no período selecionado.';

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
          {loja.opcao && (
            <label className="flex min-h-10 items-center gap-2 text-sm font-semibold">
              <input id="entregas-total" type="checkbox" className="h-5 w-5 flex-none accent-[hsl(var(--ok))]" checked={loja.opcao.ligado} onChange={(e) => loja.opcao?.aoMudar(e.target.checked)} />
              Somar todas as lojas
            </label>
          )}
          <div className="ml-auto flex items-center gap-2">
            <Button type="button" variant="outline" onClick={atualizar} disabled={leitura.carregando || !chave}>
              {leitura.carregando ? 'Carregando…' : 'Atualizar'}
            </Button>
          </div>
        </div>
        {dados?.periodo && (
          <p className="mt-2 text-xs text-muted-foreground">
            Período: {dataBR(dados.periodo.inicio)} a {dataBR(dados.periodo.fim)} · {loja.texto}
          </p>
        )}
      </Card>

      {/* Não leu ≠ vazio (REL-R1-16): o erro com "Tentar de novo"; a atualização que falhou fica com os números de antes. */}
      {leitura.semAcesso ? (
        <p className="rounded-md border border-dashed border-input bg-card px-4 py-6 text-center text-sm text-muted-foreground">
          Seu perfil não tem acesso ao relatório de entregas: ele pede a permissão “Delivery”.
        </p>
      ) : leitura.erro ? (
        <ErroDeLeitura oQue="o relatório de entregas" motivo={leitura.erro} aoTentar={leitura.recarregar} ocupado={leitura.carregando} />
      ) : leitura.falhaAoAtualizar ? (
        <AvisoDeAtualizacao oQue="o relatório de entregas" motivo={leitura.falhaAoAtualizar} aoTentar={leitura.recarregar} ocupado={leitura.carregando} />
      ) : null}

      {/* Totais (as 3 dimensões: entregas · tempo/entrega · ganhos). Sem a leitura confirmada, "—" — nunca um zero de mentira. */}
      <div className={`grid grid-cols-1 gap-3 ${veValores ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
        <Card className="p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Entregas</p>
          <p className="font-mono text-2xl font-bold">{dados ? tot.entregas : '—'}</p>
          <p className="text-xs text-muted-foreground">{dados ? `${tot.entregadores} entregador(es) com movimento` : 'entregadores com movimento'}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Tempo médio / entrega</p>
          <p className="font-mono text-2xl font-bold">{dados ? dur(tot.tempoMedioSeg) : '—'}</p>
          <p className="text-xs text-muted-foreground">ciclo (saída → volta) ÷ entregas</p>
        </Card>
        {veValores && (
          <Card className="p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Ganhos no período</p>
            <p className="font-mono text-2xl font-bold">{dados ? brlC(tot.ganhosCentavos) : '—'}</p>
            <p className="text-xs text-muted-foreground">diária × dias + taxas do modelo</p>
          </Card>
        )}
      </div>

      {/* Tabela por entregador: "Dias com entrega" é só a contagem e as datas (frente 5 da contratação, CI-10) — a ordem vem
          alfabética do servidor, nunca pelas entregas nem pelo valor. */}
      {linhas.length > 0 && <p className="m-0 text-xs text-muted-foreground">Em ordem alfabética: sem ranking.</p>}
      <Card className="p-0">
        <div ref={caixa} className="overflow-x-auto">
          {modo === 2 ? (
            <ul className="divide-y divide-border/60" aria-label={veValores ? 'Entregas, tempo médio e ganhos por entregador no período' : 'Entregas e tempo médio por entregador no período'} data-entregadores-cartoes>
              {linhas.length === 0 && (
                <li className="px-4 py-10 text-center text-sm text-muted-foreground">{semLinhas}</li>
              )}
              {linhas.map((l) => {
                const aberto = expandido === l.colaboradorId;
                const bairros = (l.bairros ?? []) as any[];
                return (
                  <li key={l.colaboradorId} className="space-y-2 px-4 py-3 text-sm">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <span className="min-w-0 break-words font-medium">
                        {l.nome ?? '—'}
                        <Vinculo l={l} />
                      </span>
                      {veValores && <span className="font-mono font-semibold">{brlC(l.ganhosCentavos)}</span>}
                    </div>
                    <dl className="m-0 flex flex-wrap gap-x-5 gap-y-2 text-xs">
                      <div><dt className="font-semibold text-muted-foreground">Entregas</dt><dd className="m-0 font-mono">{l.entregas}</dd></div>
                      <div><dt className="font-semibold text-muted-foreground">Dias com entrega</dt><dd className="m-0 font-mono">{l.dias}</dd></div>
                      <div><dt className="font-semibold text-muted-foreground">Tempo médio</dt><dd className="m-0 font-mono">{dur(l.tempoMedioSeg)}</dd></div>
                      <QuaisDias l={l} />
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
              <caption className="sr-only">{veValores ? 'Entregas, tempo médio e ganhos por entregador no período' : 'Entregas e tempo médio por entregador no período'}</caption>
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-2 font-semibold">Entregador</th>
                  <th className="px-4 py-2 text-right font-semibold">Entregas</th>
                  <th className="px-4 py-2 text-right font-semibold">Dias com entrega</th>
                  <th className="px-4 py-2 text-right font-semibold">Tempo médio</th>
                  {veValores && <th className="px-4 py-2 text-right font-semibold">Ganhos</th>}
                  <th className="px-4 py-2 text-right font-semibold">Bairros</th>
                </tr>
              </thead>
              <tbody>
                {linhas.length === 0 && (
                  <tr>
                    <td colSpan={veValores ? 6 : 5} className="px-4 py-10 text-center text-muted-foreground">
                      {semLinhas}
                    </td>
                  </tr>
                )}
                {linhas.map((l) => {
                  const aberto = expandido === l.colaboradorId;
                  const bairros = (l.bairros ?? []) as any[];
                  return (
                    <Fragment key={l.colaboradorId}>
                      <tr className="border-b border-border/60">
                        <td className="px-4 py-2.5 font-medium">
                          {l.nome ?? '—'}
                          <Vinculo l={l} />
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono">{l.entregas}</td>
                        <td className="px-4 py-2.5 text-right">
                          <span className="font-mono">{l.dias}</span>
                          {l.datas?.length > 0 && <span className="block text-xs text-muted-foreground">{diasPorExtenso(l.datas)}</span>}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono">{dur(l.tempoMedioSeg)}</td>
                        {veValores && <td className="px-4 py-2.5 text-right font-mono font-semibold">{brlC(l.ganhosCentavos)}</td>}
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
                          <td colSpan={veValores ? 6 : 5} className="px-4 py-2">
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
