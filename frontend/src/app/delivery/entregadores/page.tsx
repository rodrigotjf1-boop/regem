'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, getCategoria } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Shell } from '@/components/app-shell/shell';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { Dialogo } from '@/components/ui/sobreposto';
import { useModoDaLista } from '@/components/ui/lista';
import { AcertoGaveta } from '@/components/delivery/acerto-gaveta';
import { AjusteDosDocumentos } from '@/components/entregadores/ajuste-dos-documentos';
import { GavetaDoEntregador } from '@/components/entregadores/gaveta-do-entregador';
import { ListaDeEntregadores } from '@/components/entregadores/lista-de-entregadores';
import { AvisoDoIntermitente, FaltaANfse } from '@/components/entregadores/pagar-no-fechamento';
import { useEntregadores } from '@/components/entregadores/use-entregadores';
import { AsCorridasDeFora } from '@/components/entregador-de-fora/corridas';
import { useDeForaLigado } from '@/components/entregador-de-fora/use-de-fora-ligado';
import { Partes } from '@/components/ui/partes';
import { brl as brlReais, fraseDoEmAberto } from '@/lib/acerto-entregador';
import { apiEntregadores } from '@/lib/api-entregadores';

/* eslint-disable @typescript-eslint/no-explicit-any */
const brl = (c: number) =>
  (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const entregasDe = (n: number) => (Number(n) === 1 ? '1 entrega' : `${Number(n) || 0} entregas`);
const comandasDe = (n: number) => (Number(n) === 1 ? '1 comanda' : `${Number(n) || 0} comandas`);

/**
 * "Em aberto com a loja" (AE-10): as comandas que o entregador ainda tem a apresentar, com o "Receber" que abre a gaveta do
 * acerto. `emAberto: null` = o servidor não leu — a tela diz que não leu, nunca "nada em aberto" (V37). O valor vem em reais.
 */
function EmAbertoComALoja({ l, aoReceber }: { l: any; aoReceber: () => void }) {
  if (!l.emAberto) return <span className="text-xs text-muted-foreground">não deu para ler</span>;
  if (!Number(l.emAberto.comandas)) return <span className="text-xs font-medium text-ok">nada em aberto ✓</span>;
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
      <span className="whitespace-nowrap">{comandasDe(l.emAberto.comandas)} ·</span>
      <b className="whitespace-nowrap font-mono">{brlReais(l.emAberto.apresentar)}</b>
      <Button size="sm" variant="outline" onClick={aoReceber}>
        Receber
      </Button>
    </span>
  );
}
const hojeLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Modelos de pagamento e quais campos cada um usa (rótulos claros por modelo).
const MODELOS: {
  k: string;
  t: string;
  campos: { diaria?: boolean; taxa?: boolean; fixa?: boolean; fixaLabel?: string };
}[] = [
  { k: 'diaria_taxas', t: 'Diária + taxa por entrega', campos: { diaria: true, taxa: true } },
  { k: 'so_diaria', t: 'Somente diária', campos: { diaria: true } },
  { k: 'so_taxas', t: 'Somente taxa por entrega', campos: { taxa: true } },
  { k: 'so_taxa_fixa', t: 'Somente valor fixo (por dia)', campos: { fixa: true, fixaLabel: 'Valor fixo por dia' } },
  {
    k: 'diaria_taxas_fixas',
    t: 'Diária + taxa fixa por entrega',
    campos: { diaria: true, fixa: true, fixaLabel: 'Taxa fixa por entrega' },
  },
];

// Input em reais ↔ centavos.
function MoedaInput({ label, centavos, onChange }: { label: string; centavos: number; onChange: (c: number) => void }) {
  const [txt, setTxt] = useState((centavos / 100).toFixed(2).replace('.', ','));
  useEffect(() => setTxt((centavos / 100).toFixed(2).replace('.', ',')), [centavos]);
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground">R$</span>
        <Input
          inputMode="decimal"
          value={txt}
          onChange={(e) => {
            const v = e.target.value.replace(/[^\d,]/g, '');
            setTxt(v);
            const n = Math.round(parseFloat(v.replace(',', '.')) * 100);
            onChange(isFinite(n) ? n : 0);
          }}
        />
      </div>
    </label>
  );
}

// Editor do perfil de pagamento de UM entregador (expansível). proprio=false → herda o padrão.
function PerfilEntregadorRow({ ent, onSalvo }: { ent: any; onSalvo: () => void }) {
  const [aberto, setAberto] = useState(false);
  const [d, setD] = useState({
    modelo: ent.modelo,
    diariaCentavos: ent.diariaCentavos,
    taxaEntregaCentavos: ent.taxaEntregaCentavos,
    taxaFixaCentavos: ent.taxaFixaCentavos,
  });
  const [salvando, setSalvando] = useState(false);
  const m = MODELOS.find((x) => x.k === d.modelo) ?? MODELOS[0];
  // O MEI prestador recebe só por entrega: a diária e o valor fixo são de quem tem jornada (o servidor recusa).
  const modelos = ent.vinculo === 'mei' ? MODELOS.filter((x) => x.k === 'so_taxas') : MODELOS;

  const salvar = async (usarPadrao = false) => {
    setSalvando(true);
    try {
      await api.entregadorPerfilSalvar({ colaboradorId: ent.colaboradorId, usarPadrao, ...d });
      toast.success(usarPadrao ? 'Voltou ao padrão da loja.' : 'Perfil salvo.');
      setAberto(false);
      onSalvo();
    } catch (e: any) {
      toast.error(e?.message ?? 'Erro ao salvar.');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="rounded-lg border">
      <button
        type="button"
        className="flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 text-left"
        onClick={() => setAberto((v) => !v)}
        aria-expanded={aberto}
      >
        <span className="min-w-0 break-words text-sm font-medium">🛵 {ent.nome}</span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span
            className={
              'rounded-full px-2 py-0.5 text-xs ' +
              (ent.proprio ? 'bg-amber-100 text-amber-800' : 'bg-muted text-muted-foreground')
            }
          >
            {ent.proprio ? 'perfil próprio' : 'padrão da loja'}
          </span>
          <span className="text-xs text-muted-foreground">{MODELOS.find((x) => x.k === ent.modelo)?.t}</span>
        </span>
      </button>
      {aberto && (
        <div className="border-t p-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm sm:col-span-2">
              <span className="text-muted-foreground">Como este entregador é pago</span>
              <Select value={d.modelo} onChange={(e) => setD({ ...d, modelo: e.target.value })}>
                {modelos.map((x) => (
                  <option key={x.k} value={x.k}>
                    {x.t}
                  </option>
                ))}
              </Select>
              {ent.vinculo === 'mei' && <span className="text-xs text-muted-foreground">O MEI prestador recebe só por entrega, contra a NFS-e.</span>}
            </label>
            {m.campos.diaria && (
              <MoedaInput label="Diária" centavos={d.diariaCentavos} onChange={(c) => setD({ ...d, diariaCentavos: c })} />
            )}
            {m.campos.taxa && (
              <MoedaInput
                label="Taxa por entrega"
                centavos={d.taxaEntregaCentavos}
                onChange={(c) => setD({ ...d, taxaEntregaCentavos: c })}
              />
            )}
            {m.campos.fixa && (
              <MoedaInput
                label={m.campos.fixaLabel ?? 'Valor fixo'}
                centavos={d.taxaFixaCentavos}
                onChange={(c) => setD({ ...d, taxaFixaCentavos: c })}
              />
            )}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" onClick={() => salvar(false)} disabled={salvando}>
              {salvando ? 'Salvando…' : 'Salvar perfil'}
            </Button>
            {ent.proprio && (
              <Button size="sm" variant="outline" onClick={() => salvar(true)} disabled={salvando}>
                Voltar ao padrão da loja
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function EntregadoresPage() {
  // A categoria vem do token no navegador: lida no desenho, o servidor (sem token) desenhava sem o aviso de cima e o
  // navegador com ele — a hidratação quebrava (React #418, V35). Lida depois de montar, os dois começam iguais.
  const [podeConfig, setPodeConfig] = useState(false);
  useEffect(() => setPodeConfig(['presidente', 'gerente'].includes(getCategoria() ?? '')), []);
  const [cfg, setCfg] = useState<any>(null);
  const [salvando, setSalvando] = useState(false);
  const [fech, setFech] = useState<any>(null);
  const [carregando, setCarregando] = useState(true);
  const [fechando, setFechando] = useState<string | null>(null);
  const [perfis, setPerfis] = useState<any>(null);
  const router = useRouter();
  // A gaveta do acerto (AE-1), aberta no entregador da linha pelo "Receber".
  const [acertoDe, setAcertoDe] = useState<string | null>(null);
  // O aviso antes do "Finalizar e pagar" de quem ainda tem comandas em aberto (AE-10).
  const [avisoPagar, setAvisoPagar] = useState<any | null>(null);
  // Frente 5 da contratação: a lista por vínculo, a gaveta de um entregador e o aviso antes de pagar o intermitente por aqui.
  const entregadores = useEntregadores();
  const [gavetaDe, setGavetaDe] = useState<string | null>(null);
  const [versaoDaGaveta, setVersaoDaGaveta] = useState(0);
  const [avisoIntermitente, setAvisoIntermitente] = useState<any | null>(null);
  const [documentosTravam, setDocumentosTravam] = useState<boolean | null>(null);
  // A tabela que não cabe vira cartões: a lista nunca rola para o lado (V45).
  const { caixa, modo } = useModoDaLista('entregadores-fechamento:entregador|entregas|diaria|taxas|total|em-aberto|acao');
  // "De fora" (mig 656): as corridas dos serviços de entrega. Só com a peça ligada; sem ela, a tela é a de sempre.
  const deFora = useDeForaLigado() === true;
  const [parte, setParte] = useState<'casa' | 'defora'>('casa');
  useEffect(() => {
    if (deFora && new URLSearchParams(window.location.search).get('parte') === 'defora') setParte('defora');
  }, [deFora]);

  const carregarCfg = useCallback(async () => {
    if (!podeConfig) return;
    try {
      setCfg(await api.entregadorPagamentoConfig());
      setPerfis(await api.entregadorPerfisPagamento());
    } catch {
      /* sem permissão / vazio */
    }
  }, [podeConfig]);

  const carregarFech = useCallback(async () => {
    setCarregando(true);
    try {
      setFech(await api.entregadorFechamento());
    } catch (e: any) {
      toast.error(e?.message ?? 'Erro ao carregar fechamento.');
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    carregarCfg();
  }, [carregarCfg]);
  useEffect(() => {
    carregarFech();
  }, [carregarFech]);

  // O pagamento muda a nota do MEI e o que falta pagar: a lista e a gaveta aberta se releem junto.
  const relerOsEntregadores = entregadores.reler;
  const depoisDoPagamento = () => {
    void carregarFech();
    relerOsEntregadores();
    setVersaoDaGaveta((v) => v + 1);
  };

  /** O ajuste dos documentos mora em outra porta: só vai quando mudou, e a falha dele não esconde que o modelo já foi salvo. */
  const salvarOsDocumentos = async () => {
    if (documentosTravam === null || documentosTravam === entregadores.dados?.documentosTravam) return;
    try {
      await apiEntregadores.salvarAjuste(documentosTravam);
      setDocumentosTravam(null);
      relerOsEntregadores();
    } catch (e: any) {
      toast.error(`O modelo de pagamento foi salvo. "Documento vencido ou faltando", não: ${e?.message ?? 'tente de novo.'}`);
    }
  };

  const salvarCfg = async () => {
    setSalvando(true);
    try {
      await api.entregadorPagamentoConfigSalvar({
        modelo: cfg.modelo,
        diariaCentavos: cfg.diariaCentavos,
        taxaEntregaCentavos: cfg.taxaEntregaCentavos,
        taxaFixaCentavos: cfg.taxaFixaCentavos,
        raioChegadaM: cfg.raioChegadaM ?? 70,
        baseTaxa: cfg.baseTaxa ?? 'real',
        periodicidade: cfg.periodicidade ?? 'dia',
        maxPedidosEntregador: cfg.maxPedidosEntregador ?? 1,
        // Ausente o servidor mantém o que estava; aqui vai sempre o que a tela mostra (o que veio da leitura).
        ...(cfg.avisoPortariaMin != null ? { avisoPortariaMin: Number(cfg.avisoPortariaMin) } : {}),
      });
      toast.success('Modelo de pagamento salvo.');
      carregarFech();
      await salvarOsDocumentos();
    } catch (e: any) {
      toast.error(e?.message ?? 'Erro ao salvar.');
    } finally {
      setSalvando(false);
    }
  };

  const fechar = async (colaboradorId: string) => {
    setFechando(colaboradorId);
    try {
      const r: any = await api.entregadorFechar({ colaboradorId });
      toast.success(`Entregador pago — sangria de R$ ${((r?.total ?? 0) / 100).toFixed(2)} no caixa de entregas.`);
      depoisDoPagamento();
    } catch (e: any) {
      toast.error(e?.message ?? 'Erro ao pagar entregador.');
      // A nota do MEI saiu ou uma entrega entrou depois que a tela leu: ela volta a mostrar o que vale agora.
      if (String(e?.code ?? '').startsWith('NFSE_')) depoisDoPagamento();
    } finally {
      setFechando(null);
    }
  };

  // "Finalizar e pagar": do intermitente, primeiro o aviso da conta do dia; com comandas em aberto, o aviso (AE-10); sem elas,
  // paga como sempre.
  const pedirPagar = (l: any, jaAvisou = false) => {
    if (l.vinculo === 'intermitente' && !jaAvisou) {
      setAvisoIntermitente(l);
      return;
    }
    if (l.emAberto && Number(l.emAberto.comandas) > 0) {
      setAvisoPagar(l);
      return;
    }
    void fechar(l.colaboradorId);
  };

  const modelo = MODELOS.find((m) => m.k === cfg?.modelo) ?? MODELOS[0];
  // fechamentoEntregadores retorna um ARRAY (uma linha por entregador, valores em centavos).
  const linhas: any[] = Array.isArray(fech) ? fech : (fech?.entregadores ?? []);
  const totalGeral = linhas.reduce((s, l) => s + Number(l.total ?? l.totalCentavos ?? 0), 0);
  // O total em aberto com a loja (em reais, somado em centavos); sem a leitura de alguma linha, a tela diz que não leu (V37).
  const naoLeuEmAberto = linhas.some((l) => !l.emAberto);
  const emAbertoCentavos = linhas.reduce((s, l) => s + Math.round(Number(l.emAberto?.apresentar ?? 0) * 100), 0);
  const emAbertoComandas = linhas.reduce((s, l) => s + Number(l.emAberto?.comandas ?? 0), 0);
  const emAbertoIncompleto = linhas.some((l) => l.emAberto?.incompleto);

  // O "Finalizar e pagar" da gaveta é o mesmo da linha, com os mesmos avisos.
  const pagarPelaGaveta = () => {
    const l = linhas.find((x) => x.colaboradorId === gavetaDe);
    if (l) pedirPagar(l);
    else {
      toast.error('O fechamento ainda não foi lido. Tente de novo em alguns segundos.');
      void carregarFech();
    }
  };

  const botaoPagar = (l: any) => l.nfse === 'falta' && !l.pagoNoTurno && Number(l.total ?? l.totalCentavos ?? 0) > 0 ? (
    <FaltaANfse nome={l.nome} aoAbrir={() => setGavetaDe(l.colaboradorId)} />
  ) : (
    <Button
      size="sm"
      variant="outline"
      onClick={() => pedirPagar(l)}
      disabled={l.pagoNoTurno || fechando === l.colaboradorId || Number(l.total ?? l.totalCentavos ?? 0) <= 0}
    >
      {l.pagoNoTurno ? '✓ Pago' : fechando === l.colaboradorId ? '…' : 'Finalizar e pagar'}
    </Button>
  );

  return (
    <Shell>
      <div className="mx-auto w-full max-w-5xl px-4 py-6">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Delivery</p>
        <h1 className="text-2xl font-bold">Entregadores · pagamento</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Modelo de pagamento da loja e fechamento do dia (quanto pagar por entregador).
        </p>
        {deFora && (
          <div className="mt-4 space-y-4">
            <Partes partes={[{ key: 'casa', label: 'Entregadores' }, { key: 'defora', label: 'De fora' }]} ativa={parte} aoEscolher={setParte} rotulo="Partes de Entregadores" />
            {parte === 'defora' && <AsCorridasDeFora />}
          </div>
        )}

        {/* Escondida, e não desmontada: o que a pessoa mudou no modelo de pagamento não se perde ao olhar as corridas. */}
        <div hidden={parte === 'defora'}>
        {podeConfig && (
          <p className="mt-2 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
            O que o entregador vê no app (pedidos, ganhos, etc.) é configurado em{' '}
            <a href="/config/acessos" className="font-medium underline">
              Configurações → Acessos e perfis
            </a>{' '}
            → grupo <span className="font-medium">“Entregador (app)”</span>, no perfil que o entregador usa.
          </p>
        )}

        {/* Quem entrega, pelo vínculo: a pasta do motofrete, o km, os dias com entrega e a NFS-e (frente 5 da contratação). */}
        <div className="mt-5">
          <ListaDeEntregadores leitura={entregadores} aoAbrir={setGavetaDe} />
        </div>

        {/* Config = PADRÃO da loja — só presidente/gerente (valores = financeiro). */}
        {podeConfig && cfg && (
          <Card className="mt-4 p-4">
            <h2 className="mb-1 text-sm font-semibold">Modelo de pagamento — padrão da loja</h2>
            <p className="mb-3 text-xs text-muted-foreground">
              Vale para todo entregador que não tiver perfil próprio abaixo.
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-sm sm:col-span-2">
                <span className="text-muted-foreground">Como o entregador é pago</span>
                <Select value={cfg.modelo} onChange={(e) => setCfg({ ...cfg, modelo: e.target.value })}>
                  {MODELOS.map((m) => (
                    <option key={m.k} value={m.k}>
                      {m.t}
                    </option>
                  ))}
                </Select>
              </label>
              {modelo.campos.diaria && (
                <MoedaInput
                  label="Diária"
                  centavos={cfg.diariaCentavos}
                  onChange={(c) => setCfg({ ...cfg, diariaCentavos: c })}
                />
              )}
              {modelo.campos.taxa && (
                <MoedaInput
                  label="Taxa por entrega"
                  centavos={cfg.taxaEntregaCentavos}
                  onChange={(c) => setCfg({ ...cfg, taxaEntregaCentavos: c })}
                />
              )}
              {modelo.campos.fixa && (
                <MoedaInput
                  label={modelo.campos.fixaLabel ?? 'Valor fixo'}
                  centavos={cfg.taxaFixaCentavos}
                  onChange={(c) => setCfg({ ...cfg, taxaFixaCentavos: c })}
                />
              )}
              {modelo.campos.taxa && (
                <label className="flex flex-col gap-1 text-sm">
                  <span className="text-muted-foreground">Base da taxa por entrega</span>
                  <Select
                    value={cfg.baseTaxa ?? 'real'}
                    onChange={(e) => setCfg({ ...cfg, baseTaxa: e.target.value })}
                  >
                    <option value="real">Taxa real do pedido</option>
                    <option value="fixa">Valor fixo por entrega (campo acima)</option>
                  </Select>
                  <span className="text-xs text-muted-foreground">
                    “Real” repassa a taxa que o cliente pagou naquele pedido; “fixo” usa o valor de “Taxa por entrega”.
                  </span>
                </label>
              )}
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-muted-foreground">Período de fechamento</span>
                <Select
                  value={cfg.periodicidade ?? 'dia'}
                  onChange={(e) => setCfg({ ...cfg, periodicidade: e.target.value })}
                >
                  <option value="dia">Diário</option>
                  <option value="semana">Semanal (seg–dom)</option>
                  <option value="quinzena">Quinzenal (1–15 / 16–fim)</option>
                </Select>
              </label>
              {/* "Máx. de pedidos por entregador (saída)" foi movido para o painel de
                  Delivery (stepper "Lote/entregador", ao lado do Aceitar automaticamente),
                  para ajuste rápido por demanda. O valor continua salvo aqui (preservado). */}
              <label className="flex flex-col gap-1 text-sm sm:col-span-2">
                <span className="text-muted-foreground">Raio do aviso de chegada</span>
                <Select
                  value={String(cfg.raioChegadaM ?? 70)}
                  onChange={(e) => setCfg({ ...cfg, raioChegadaM: Number(e.target.value) })}
                >
                  {[70, 60, 40, 30, 20].map((m) => (
                    <option key={m} value={m}>
                      {m} metros
                    </option>
                  ))}
                </Select>
                <span className="text-xs text-muted-foreground">
                  Ao entrar nesse raio do endereço, o cliente é avisado automaticamente que o entregador está chegando.
                </span>
              </label>
              <label className="flex flex-col gap-1 text-sm sm:col-span-2">
                <span className="text-muted-foreground">Aviso antes para apartamento e condomínio</span>
                <Select
                  value={String(cfg.avisoPortariaMin ?? 0)}
                  onChange={(e) => setCfg({ ...cfg, avisoPortariaMin: Number(e.target.value) })}
                >
                  <option value={0}>Desligado</option>
                  {[2, 3, 5].map((m) => (
                    <option key={m} value={m}>
                      {m} minutos antes
                    </option>
                  ))}
                </Select>
                <span className="text-xs text-muted-foreground">
                  Quando o complemento indica apartamento, bloco ou condomínio, o cliente recebe o aviso esses minutos antes,
                  com a pergunta &quot;Você pode aguardar na portaria?&quot; — no lugar do aviso de chegada. A resposta vai ao app do
                  entregador. Vale para os pedidos do cardápio e do WhatsApp com entregador da loja.
                </span>
              </label>
              <AjusteDosDocumentos leitura={entregadores} travam={documentosTravam} desligado={salvando} aoMudar={setDocumentosTravam} />
            </div>
            <div className="mt-4">
              <Button onClick={salvarCfg} disabled={salvando}>
                {salvando ? 'Salvando…' : 'Salvar configurações'}
              </Button>
            </div>
          </Card>
        )}

        {/* Pagamento POR entregador — sobrepõe o padrão da loja. */}
        {podeConfig && perfis && (
          <Card className="mt-4 p-4">
            <h2 className="mb-1 text-sm font-semibold">Pagamento por entregador</h2>
            <p className="mb-3 text-xs text-muted-foreground">
              Cada entregador pode ter seu próprio modelo (ex.: um só diária, outro só taxas). Sem perfil
              próprio, herda o padrão da loja.
            </p>
            {(perfis.entregadores ?? []).length === 0 ? (
              <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                Nenhum entregador cadastrado. Cadastre um colaborador com função “entregador”.
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {(perfis.entregadores ?? []).map((ent: any) => (
                  <PerfilEntregadorRow key={ent.colaboradorId} ent={ent} onSalvo={carregarCfg} />
                ))}
              </div>
            )}
          </Card>
        )}

        {/* Fechamento do período (dia/semana/quinzena, conforme cada entregador). */}
        <Card className="mt-4 p-4">
          <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold">Fechamento e pagamento</h2>
              <p className="text-xs text-muted-foreground">
                Entregas concluídas e ainda não acertadas, no período de cada entregador (dia/semana/quinzena).
                Pagar registra o fechamento e gera a <span className="font-medium">sangria no caixa de entregas</span>.{' '}
                <span className="font-medium">Em aberto com a loja</span>: as comandas que cada entregador ainda tem a apresentar.
              </p>
            </div>
          </div>

          {/* A caixa que mede a largura fica sempre montada (o observador de tamanho a acompanha desde o primeiro desenho). */}
          <div ref={caixa} className="min-w-0">
          {carregando && !fech ? (
            <p className="text-sm text-muted-foreground">Carregando…</p>
          ) : linhas.length === 0 ? (
            <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
              Nenhuma entrega pendente de acerto.
            </div>
          ) : (
            <>
              <div className="min-w-0 overflow-x-auto">
                {modo === 2 ? (
                  <ul className="space-y-2">
                    {linhas.map((l) => (
                      <li key={`fech-${l.colaboradorId}`} className="space-y-1 rounded-lg border p-3 text-sm">
                        <p className="break-words font-medium">🛵 {l.nome}</p>
                        <p className="flex justify-between gap-3">
                          <span className="text-muted-foreground">Entregas</span>
                          <span className="font-mono">{l.entregas}</span>
                        </p>
                        <p className="flex justify-between gap-3">
                          <span className="text-muted-foreground">Diária</span>
                          <span className="font-mono">{brl(l.diaria ?? l.diariaCentavos)}</span>
                        </p>
                        <p className="flex justify-between gap-3">
                          <span className="text-muted-foreground">Taxas</span>
                          <span className="font-mono">{brl(l.taxas ?? l.taxasCentavos)}</span>
                        </p>
                        <p className="flex justify-between gap-3">
                          <span className="text-muted-foreground">Total</span>
                          <span className="font-mono font-semibold">{brl(l.pagoNoTurno ? l.pagoCentavos : (l.total ?? l.totalCentavos))}</span>
                        </p>
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
                          <span className="text-xs text-muted-foreground">Em aberto com a loja</span>
                          <EmAbertoComALoja l={l} aoReceber={() => setAcertoDe(l.colaboradorId)} />
                        </div>
                        <div className="flex justify-end pt-1">{botaoPagar(l)}</div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <table className="w-full text-sm">
                    <caption className="sr-only">Fechamento de pagamento dos entregadores, com o que está em aberto com a loja</caption>
                    <thead>
                      <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                        <th scope="col" className="py-2 pr-3">Entregador</th>
                        <th scope="col" className="py-2 pr-3 text-right">Entregas</th>
                        <th scope="col" className="py-2 pr-3 text-right">Diária</th>
                        <th scope="col" className="py-2 pr-3 text-right">Taxas</th>
                        <th scope="col" className="py-2 pr-3 text-right">Total</th>
                        <th scope="col" className="py-2 pr-3 text-right">Em aberto com a loja</th>
                        <th scope="col" className="py-2 pl-3 text-right">Ação</th>
                      </tr>
                    </thead>
                    <tbody>
                      {linhas.map((l) => (
                        <tr key={l.colaboradorId} className="border-b last:border-0">
                          <td className="py-2 pr-3 font-medium">🛵 {l.nome}</td>
                          <td className="py-2 pr-3 text-right font-mono">{l.entregas}</td>
                          <td className="py-2 pr-3 text-right font-mono">{brl(l.diaria ?? l.diariaCentavos)}</td>
                          <td className="py-2 pr-3 text-right font-mono">{brl(l.taxas ?? l.taxasCentavos)}</td>
                          <td className="py-2 pr-3 text-right font-mono font-semibold">{brl(l.pagoNoTurno ? l.pagoCentavos : (l.total ?? l.totalCentavos))}</td>
                          <td className="py-2 pr-3 text-right">
                            <EmAbertoComALoja l={l} aoReceber={() => setAcertoDe(l.colaboradorId)} />
                          </td>
                          <td className="py-2 pl-3 text-right">{botaoPagar(l)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
              <div className="mt-3 flex flex-col items-end gap-1 text-sm">
                <p>
                  <span className="text-muted-foreground">A pagar (pendente):&nbsp;</span>
                  <span className="font-mono font-semibold">{brl(totalGeral)}</span>
                </p>
                <p>
                  <span className="text-muted-foreground">Em aberto com a loja:&nbsp;</span>
                  {naoLeuEmAberto ? (
                    <span className="text-muted-foreground">não deu para ler agora</span>
                  ) : (
                    <>
                      <span className="font-mono font-semibold">{brlReais(emAbertoCentavos / 100)}</span>
                      <span className="text-muted-foreground"> ({comandasDe(emAbertoComandas)}{emAbertoIncompleto ? ', pode haver mais' : ''})</span>
                    </>
                  )}
                </p>
              </div>
            </>
          )}
          </div>
        </Card>
        </div>
      </div>

      {gavetaDe && (
        <GavetaDoEntregador
          id={gavetaDe}
          verFinanceiro={entregadores.dados?.verFinanceiro === true}
          versao={versaoDaGaveta}
          pagando={fechando === gavetaDe}
          aoPagar={pagarPelaGaveta}
          aoFechar={() => setGavetaDe(null)}
          aoMudar={() => {
            relerOsEntregadores();
            void carregarFech();
          }}
        />
      )}

      {avisoIntermitente && (
        <AvisoDoIntermitente
          nome={avisoIntermitente.nome}
          valor={brl(avisoIntermitente.total ?? avisoIntermitente.totalCentavos)}
          aoFechar={() => setAvisoIntermitente(null)}
          aoPagar={() => {
            const l = avisoIntermitente;
            setAvisoIntermitente(null);
            pedirPagar(l, true);
          }}
        />
      )}

      {/* AE-10: "Finalizar e pagar" de quem ainda tem comandas em aberto — pagar só as recebidas ou receber antes. */}
      {avisoPagar && (
        <Dialogo
          titulo={`${avisoPagar.nome} ainda tem ${comandasDe(avisoPagar.emAberto?.comandas)} em aberto`}
          alerta
          aoFechar={() => setAvisoPagar(null)}
          rodape={
            <>
              <Button
                type="button"
                variant="outline"
                disabled={!!fechando}
                onClick={() => {
                  const l = avisoPagar;
                  setAvisoPagar(null);
                  void fechar(l.colaboradorId);
                }}
              >
                Pagar só as recebidas
              </Button>
              <Button
                type="button"
                onClick={() => {
                  const l = avisoPagar;
                  setAvisoPagar(null);
                  setGavetaDe(null);
                  setAcertoDe(l.colaboradorId);
                }}
              >
                Receber as comandas
              </Button>
            </>
          }
        >
          <div className="space-y-2 text-sm">
            <p>
              <b className="whitespace-nowrap">{brlReais(avisoPagar.emAberto?.apresentar ?? 0)}</b> a apresentar
              {fraseDoEmAberto(avisoPagar.emAberto?.formas ?? []) ? `: ${fraseDoEmAberto(avisoPagar.emAberto?.formas ?? [])}.` : '.'}
            </p>
            <div className="space-y-1 rounded-lg bg-secondary p-2.5">
              <p>O pagamento conta só as entregas já recebidas.</p>
              <p>
                <b>Pagar agora:</b> {brl(avisoPagar.total ?? avisoPagar.totalCentavos)} ({entregasDe(avisoPagar.entregas)}).
              </p>
              {avisoPagar.depoisDeReceber && (
                <p>
                  <b>Depois de receber as comandas:</b> {brl(avisoPagar.depoisDeReceber.total)} ({entregasDe(avisoPagar.depoisDeReceber.entregas)}).
                </p>
              )}
              <p>As que ficarem em aberto entram no pagamento do período em que forem recebidas.</p>
            </div>
          </div>
        </Dialogo>
      )}

      {/* A gaveta do acerto, no entregador da linha (AE-1). "Conferir esta" abre a conferência de hoje no Painel. */}
      {acertoDe && (
        <AcertoGaveta
          entregadorId={acertoDe}
          comSeletor={false}
          aoFechar={() => setAcertoDe(null)}
          aoConferir={(id) => router.push(`/delivery?conferir=${encodeURIComponent(id)}`)}
          aoMudar={() => void carregarFech()}
        />
      )}
    </Shell>
  );
}
