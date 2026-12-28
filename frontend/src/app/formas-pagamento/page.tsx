'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, getCategoria, getToken, getPermissoes } from '@/lib/api';
import { toast } from '@/lib/toast';
import { lerValorDigitado, valorDigitadoValido } from '@/lib/valor-digitado';
import { soAMaisNova, vazioDe, type EstadoDaLeitura } from '@/lib/leitura-mais-nova';
import { mudancasDaForma } from '@/lib/forma-pagamento';
import { BANDEIRA_MAX_LETRAS, bandeirasDoTipo, chaveDaBandeira, porOutraBandeira, textoDasBandeiras } from '@/lib/bandeiras';
import { NOME_DO_PIX_TRANSFERIDO, PIX_TRANSFERIDO } from '@/lib/pix-transferido';
import { uuid } from '@/lib/uuid';
import { Shell } from '@/components/app-shell/shell';
import { AbasDasFormas } from '@/components/conciliacao/abas-das-formas';
import { OCombinadoDaForma } from '@/components/conciliacao/o-combinado-da-forma';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialogo } from '@/components/ui/sobreposto';
import { useModoDaLista } from '@/components/ui/lista';
import { CreditCard, Landmark, Bike, Footprints, Store } from 'lucide-react';

/* eslint-disable @typescript-eslint/no-explicit-any */

const TIPOS = [
  { v: 'dinheiro', l: 'Dinheiro' },
  { v: 'credito', l: 'Cartão de crédito' },
  { v: 'debito', l: 'Cartão de débito' },
  { v: 'pix', l: 'Pix' },
  { v: 'vr', l: 'Vale' },
  { v: 'outro', l: 'Outro' },
];
const TIPO_PIX_TRANSFERIDO = { v: PIX_TRANSFERIDO, l: 'Pix transferido (direto na conta do dono)' };
const TIPOS_PEDIDO = [
  { v: 'delivery', l: 'Delivery', icon: Bike },
  { v: 'retirada', l: 'Retirada', icon: Footprints },
  { v: 'balcao', l: 'Balcão', icon: Store },
];
const brl = (n: any) =>
  Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

function Toggle({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      aria-busy={disabled || undefined}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative inline-flex h-6 w-11 flex-none cursor-pointer items-center rounded-full border transition-colors disabled:cursor-wait disabled:opacity-60 ${
        on ? 'border-primary bg-primary' : 'border-border bg-muted-foreground/25'
      }`}
    >
      <span
        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-md ring-1 ring-black/10 transition-transform ${
          on ? 'translate-x-[22px]' : 'translate-x-0.5'
        }`}
      />
    </button>
  );
}

export default function FormasPagamentoPage() {
  const router = useRouter();
  const [formas, setFormas] = useState<any[]>([]);
  const [edit, setEdit] = useState<any>(null); // forma em edição (ou {} para nova)
  // A lista nunca rola para o lado (V45, como o ERR-430): a tabela pede 720 px; sem esse espaço, cartões.
  const { caixa, modo } = useModoDaLista('formas-pagamento');
  const chipCardapio = (f: any) => (
    <span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${f.cardapio ? 'bg-ok/15 text-ok' : 'bg-secondary text-muted-foreground'}`}>
      {f.cardapio ? 'Habilitado' : 'Desabilitado'}
    </span>
  );
  const tiposDoPedido = (f: any) => (
    <div className="flex items-center gap-1.5 text-muted-foreground">
      {TIPOS_PEDIDO.map((t) => {
        const on = (f.tiposPedido ?? []).includes(t.v);
        return <t.icon key={t.v} className={`h-4 w-4 ${on ? 'text-foreground' : 'opacity-25'}`} aria-label={t.l} />;
      })}
    </div>
  );
  const metodo = (f: any) => (
    <div className="flex min-w-0 items-center gap-2.5">
      <Toggle on={!!f.ativo} onChange={() => alternar(f)} label={`ativar ${f.nome}`} disabled={alternando.has(f.id)} />
      <span className={`min-w-0 break-words font-medium ${f.ativo ? '' : 'text-muted-foreground line-through'}`}>{f.nome}</span>
    </div>
  );
  const editar = (f: any) => (
    <button type="button" onClick={() => setEdit(f)} className="text-sm font-semibold text-primary hover:underline">Editar</button>
  );

  // Carregando, erro e vazio são estados diferentes (FIN-R2-36): a falha de leitura virava lista vazia e a tela dizia
  // "Nenhuma forma cadastrada." No erro fica a última lista boa (se houver) com o aviso e o "Tentar de novo".
  const [estado, setEstado] = useState<EstadoDaLeitura>('carregando');
  const [motivo, setMotivo] = useState('');
  const ler = useRef(soAMaisNova()).current;
  // Quantas leituras da lista estão no caminho agora (FIN-R5-09): o ativar descarta as que estão no caminho e, se descartou
  // alguma, relê a lista inteira no fim — senão a forma criada logo antes sumia da tela.
  const lendo = useRef(0);
  const carregar = useCallback(async () => {
    lendo.current++;
    try {
      await ler(
        () => api.formasPagamento() as Promise<any>,
        (r) => {
          setFormas(Array.isArray(r) ? r : []);
          setEstado('ok');
        },
        (e) => {
          setMotivo(e instanceof Error ? e.message : 'Tente de novo em instantes.');
          setEstado('erro');
        },
      );
    } finally {
      lendo.current--;
    }
  }, [ler]);
  const vazio = vazioDe(estado, formas.length, 'Nenhuma forma cadastrada.');
  const temPixTransferido = formas.some((f) => f.tipo === PIX_TRANSFERIDO);
  useEffect(() => {
    if (!getToken()) {
      router.replace('/entrar');
      return;
    }
    if (!getPermissoes()?.formas_pagamento && getPermissoes() !== undefined) {
      // presidente não tem o objeto? bypass via servidor; aqui só oculta se claramente sem perm
    }
    carregar();
  }, [carregar, router]);

  // Ativar/desativar (FIN-R3-16): o interruptor fica travado enquanto o pedido vai, e a tela mostra o que o SERVIDOR gravou.
  // Antes, dois cliques rápidos invertiam a tela duas vezes (de volta a "ativa") e mandavam "desativar" duas vezes — ativa
  // na tela, inativa no banco.
  const [alternando, setAlternando] = useState<Set<string>>(new Set());
  const emCurso = useRef(new Set<string>());
  async function alternar(f: any) {
    if (emCurso.current.has(f.id)) return;
    emCurso.current.add(f.id);
    setAlternando(new Set(emCurso.current));
    // A leitura da lista que ainda está no caminho não pinta mais nada (FIN-R3-16, parcial da rodada 4): a que saiu antes do
    // clique voltava depois da gravação e mostrava a forma desativada como ativa. Antes e depois da gravação.
    let descartou = lendo.current > 0;
    ler.invalidar();
    try {
      const r: any = await api.ativarFormaPagamento(f.id, !f.ativo);
      descartou ||= lendo.current > 0;
      ler.invalidar();
      setFormas((arr) => arr.map((x) => (x.id === f.id ? { ...x, ...(r && typeof r === 'object' ? r : {}), ativo: !!(r?.ativo ?? !f.ativo) } : x)));
      setEstado('ok');
      // Uma leitura da lista foi descartada (FIN-R5-09: a de depois de criar outra forma): relê a lista INTEIRA agora, depois
      // da gravação — a forma nova aparece e a desativada vem como o servidor gravou.
      if (descartou) await carregar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro');
      await carregar();
    } finally {
      emCurso.current.delete(f.id);
      setAlternando(new Set(emCurso.current));
    }
  }
  // Salvar (FIN-R3-15): um envio por vez — dois cliques em "Salvar" criavam duas formas iguais — e a forma nova vai com a
  // chave da janela (o reenvio depois de a resposta se perder devolve a mesma). Editar manda só o que mudou e a versão lida
  // (FIN-R3-11): salvar a observação numa aba não traz de volta a taxa que outra aba mudou.
  const [salvando, setSalvando] = useState(false);
  async function salvar(dto: any) {
    if (salvando) return;
    // A taxa extra vai como NÚMERO lido do jeito brasileiro (FIN-R2-29): "2,50" virava 0 no servidor e "1.200", 1,2.
    const taxa = lerValorDigitado(dto.taxaExtra);
    if (taxa !== null && !valorDigitadoValido(taxa)) {
      toast.error('Confira a taxa extra: digite em reais, como 2,50.');
      return;
    }
    // Comparado com a forma como a janela a leu (a mesma da versão que vai junto).
    const original = dto.id ? edit ?? {} : {};
    const mudou = mudancasDaForma(original, { ...dto, taxaExtra: taxa });
    if (dto.id && Object.keys(mudou).length === 0) {
      setEdit(null);
      toast.info('Nada mudou.');
      return;
    }
    setSalvando(true);
    try {
      if (dto.id) await api.atualizarFormaPagamento(dto.id, { ...mudou, versao: edit?.versao ?? undefined });
      else await api.criarFormaPagamento({ ...mudou, chave: dto.chave });
      setEdit(null);
      await carregar();
      toast.success('Forma de pagamento salva.');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao salvar');
      const code = (e as any)?.code;
      // Outra tela mudou esta forma depois que a janela abriu, ou esta tela é de antes da atualização (sem versão): fecha e
      // relê — a pessoa vê o que está gravado.
      if (code === 'FORMA_MUDOU' || code === 'FORMA_RELER') {
        setEdit(null);
        await carregar();
      }
      // A mesma janela já criou a forma com OUTRO conteúdo (FIN-R3-15, parcial da rodada 4): abre a forma GRAVADA para
      // corrigir pela edição — nunca "salvo" com o valor de antes.
      if (code === 'FORMA_JA_CRIADA') {
        const gravada = (e as any)?.details?.forma;
        await carregar();
        setEdit(gravada && gravada.id ? gravada : null);
      }
    } finally {
      setSalvando(false);
    }
  }
  async function remover(f: any) {
    if (!confirm(`Remover "${f.nome}"?`)) return;
    try {
      await api.removerFormaPagamento(f.id);
      // Removida de fato: a janela de edição DESTA forma fecha (FIN-R5-10 — ficava aberta, e o "Salvar" respondia "Forma não
      // encontrada"). Só a dela (FIN-R6-06): se a resposta demorou e a pessoa já abriu outra forma (ou uma nova), essa fica.
      setEdit((atual: any) => (atual && atual.id === f.id ? null : atual));
      toast.success('Forma de pagamento removida.');
      await carregar();
    } catch (e) {
      // A remoção falhou: a janela continua aberta para tentar de novo.
      toast.error(e instanceof Error ? e.message : 'Erro ao remover');
    }
  }

  return (
    <Shell eyebrow="Financeiro" title="Formas de pagamento">
      <AbasDasFormas temPixTransferido={temPixTransferido}>
      <div className="space-y-6">
        {/* ── Pagamento online (vitrine — integração em breve) ── */}
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <h2 className="font-display text-lg font-semibold">Pagamento online</h2>
            <span className="rounded bg-ok/15 px-2 py-0.5 text-xs font-semibold text-ok">Preferido dos clientes</span>
          </div>
          <p className="text-sm text-muted-foreground">
            Formas que trazem mais agilidade no atendimento e recebimento automático.
          </p>
          <div className="grid gap-3 md:grid-cols-2">
            <CardOnline
              icon={CreditCard}
              titulo="Cartão de crédito online"
              sub="(Mercado Pago ou Cielo)"
              linhas={[
                ['Automação total', 'Reconhecimento de pagamentos e estornos automáticos.'],
                ['Regras de aceite', 'Pedidos com cartão online aceitos em até 3 dias.'],
              ]}
              botao="Usar integração de pagamento"
            />
            <CardOnline
              icon={Landmark}
              titulo="Pix automático online"
              sub="(Mercado Pago)"
              linhas={[
                ['Agilidade', 'Pagamento identificado na hora, sem comprovante.'],
                ['Fluxo de caixa', 'Dinheiro na conta em 1 dia útil.'],
              ]}
              botao="Cadastrar conta de repasse"
            />
          </div>
        </section>

        {/* ── Pré-definidas ── */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-lg font-semibold">Formas pré-definidas</h2>
            <Button type="button" size="sm" onClick={() => setEdit({ tipo: 'outro', tiposPedido: ['delivery', 'retirada', 'balcao'], bandeiras: [], chave: uuid() })}>
              ＋ Nova forma
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">
            Valem para <strong>delivery e balcão</strong>. Desative as que não usa.
          </p>

          {estado === 'erro' && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm">
              <span className="min-w-0 break-words">
                Não foi possível ler as formas de pagamento{formas.length ? ' — a lista abaixo é a última lida' : ''}. {motivo}
              </span>
              <Button type="button" size="sm" variant="outline" onClick={() => void carregar()}>Tentar de novo</Button>
            </div>
          )}
          <Card className="p-0">
            <div ref={caixa} className="overflow-x-auto">
            {modo === 2 ? (
              <ul className="divide-y divide-border/60" aria-label="Formas de pagamento pré-definidas" data-formas-cartoes>
                {estado === 'carregando' && <li className="px-4 py-6 text-center text-sm text-muted-foreground">Carregando as formas…</li>}
                {vazio && <li className="px-4 py-6 text-center text-sm text-muted-foreground">{vazio}</li>}
                {formas.map((f) => (
                  <li key={f.id} className="space-y-2 px-4 py-3 text-sm">
                    <div className="flex items-center justify-between gap-3">
                      {metodo(f)}
                      {editar(f)}
                    </div>
                    <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 text-xs">
                      <dt className="font-semibold text-muted-foreground">Cardápio digital</dt>
                      <dd className="m-0">{chipCardapio(f)}</dd>
                      <dt className="font-semibold text-muted-foreground">Tipo de pedido</dt>
                      <dd className="m-0">{tiposDoPedido(f)}</dd>
                      <dt className="font-semibold text-muted-foreground">Taxa extra</dt>
                      <dd className="m-0 text-muted-foreground">{f.taxaExtra != null ? brl(f.taxaExtra) : '—'}</dd>
                      <dt className="font-semibold text-muted-foreground">Obs.</dt>
                      <dd className="m-0 break-words text-muted-foreground">{f.obs || '—'}</dd>
                      <dt className="font-semibold text-muted-foreground">Bandeiras</dt>
                      <dd className="m-0 break-words text-muted-foreground">{textoDasBandeiras(f)}</dd>
                    </dl>
                  </li>
                ))}
              </ul>
            ) : (
            <table className="w-full min-w-[720px] text-sm">
              <caption className="sr-only">Formas de pagamento pré-definidas</caption>
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-2.5 font-medium">Método</th>
                  <th className="px-3 py-2.5 font-medium">Cardápio digital</th>
                  <th className="px-3 py-2.5 font-medium">Tipo de pedido</th>
                  <th className="px-3 py-2.5 font-medium">Taxa extra</th>
                  <th className="px-3 py-2.5 font-medium">Obs.</th>
                  <th className="px-3 py-2.5 font-medium">Bandeiras</th>
                  <th className="px-3 py-2.5 font-medium"></th>
                </tr>
              </thead>
              <tbody>
                {estado === 'carregando' && (
                  <tr><td colSpan={7} className="px-4 py-6 text-center text-muted-foreground">Carregando as formas…</td></tr>
                )}
                {vazio && (
                  <tr><td colSpan={7} className="px-4 py-6 text-center text-muted-foreground">{vazio}</td></tr>
                )}
                {formas.map((f) => (
                  <tr key={f.id} className="border-b border-border/50">
                    <td className="px-4 py-2.5">{metodo(f)}</td>
                    <td className="px-3 py-2.5">{chipCardapio(f)}</td>
                    <td className="px-3 py-2.5">{tiposDoPedido(f)}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">{f.taxaExtra != null ? brl(f.taxaExtra) : '—'}</td>
                    <td className="px-3 py-2.5 max-w-[140px] truncate text-muted-foreground" title={f.obs ?? ''}>{f.obs || '—'}</td>
                    <td className="max-w-[220px] break-words px-3 py-2.5 text-muted-foreground">{textoDasBandeiras(f)}</td>
                    <td className="px-3 py-2.5 text-right">{editar(f)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            )}
            </div>
          </Card>
        </section>
      </div>
      </AbasDasFormas>

      {/* A chave remonta a janela quando ela troca de forma (a gravada que volta no FORMA_JA_CRIADA abre limpa). */}
      {edit && <ModalForma key={edit.id ?? edit.chave ?? 'nova'} forma={edit} onFechar={() => !salvando && setEdit(null)} onSalvar={salvar} onRemover={remover} salvando={salvando} temPixTransferido={temPixTransferido} />}
    </Shell>
  );
}

function CardOnline({ icon: Icon, titulo, sub, linhas, botao }: any) {
  return (
    <Card className="flex flex-col gap-3 p-4">
      {/* Quebra no estreito: em 320 px o botão passava da tela ao lado do título (ERR-476). */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <Icon className="h-5 w-5 text-primary" />
          <div>
            <p className="font-semibold leading-tight">{titulo}</p>
            <p className="text-xs text-muted-foreground">{sub}</p>
          </div>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => toast.info('Pagamento online se configura em Delivery · Integrações (Mercado Pago).')}>
          {botao}
        </Button>
      </div>
      <div className="grid gap-1.5 text-xs">
        {linhas.map(([k, v]: [string, string]) => (
          <p key={k}><strong>{k}:</strong> <span className="text-muted-foreground">{v}</span></p>
        ))}
      </div>
    </Card>
  );
}

function ModalForma({ forma, onFechar, onSalvar, onRemover, salvando, temPixTransferido }: any) {
  const [f, setF] = useState<any>({
    ...forma,
    // A taxa gravada aparece do jeito brasileiro ("2,50"), o mesmo que se digita (FIN-R2-29).
    taxaExtra:
      forma.taxaExtra != null && forma.taxaExtra !== ''
        ? Number(forma.taxaExtra).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        : '',
    tiposPedido: forma.tiposPedido ?? ['delivery', 'retirada', 'balcao'],
    bandeiras: forma.bandeiras ?? [],
  });
  const set = (p: any) => setF((x: any) => ({ ...x, ...p }));
  const toggleArr = (campo: string, v: string) =>
    set({ [campo]: (f[campo] ?? []).includes(v) ? f[campo].filter((x: string) => x !== v) : [...(f[campo] ?? []), v] });
  // O PIX TRANSFERIDO (protótipo `regem-caixa-que-bate.html`, PX-1 e PX-5): direto na conta do dono, fora do caixa. Uma forma só, com o nome
  // fixo, criada pelo presidente; o tipo não muda depois, porque as vendas já recebidas nela contariam no caixa. Quem confere é o servidor.
  const transferido = f.tipo === PIX_TRANSFERIDO;
  const presidente = getCategoria() === 'presidente';
  const tipos = forma.id
    ? transferido ? [TIPO_PIX_TRANSFERIDO] : TIPOS
    : presidente && !temPixTransferido ? [...TIPOS, TIPO_PIX_TRANSFERIDO] : TIPOS;
  const escolherTipo = (tipo: string) => {
    if (tipo === PIX_TRANSFERIDO) set({ tipo, nome: NOME_DO_PIX_TRANSFERIDO, cardapio: false, taxaExtra: '', bandeiras: [] });
    else set({ tipo, ...(transferido ? { nome: '' } : {}) });
  };
  // As bandeiras (protótipo `regem-bandeiras-pagamento.html`, aprovado em 03/12/2026): o cartão (crédito e débito) e o Vale — o
  // refeição e o alimentação, os dois do tipo "Vale" — com a lista do tipo, as outras que a loja escreveu e o "＋ Outra bandeira".
  const oferecidas = bandeirasDoTipo(f.tipo);
  const temBandeiras = oferecidas.length > 0;
  const marcadas: string[] = Array.isArray(f.bandeiras) ? f.bandeiras : [];
  const marcada = (b: string) => marcadas.some((x) => chaveDaBandeira(x) === chaveDaBandeira(b));
  const alternarBandeira = (b: string) =>
    set({ bandeiras: marcada(b) ? marcadas.filter((x) => chaveDaBandeira(x) !== chaveDaBandeira(b)) : [...marcadas, b] });
  const outras = marcadas.filter((x) => !oferecidas.some((b) => chaveDaBandeira(b) === chaveDaBandeira(x)));
  const [outra, setOutra] = useState('');
  const [erroOutra, setErroOutra] = useState<string | null>(null);
  const idBandeiras = useId();
  const idOutra = useId();
  const idErroOutra = useId();
  const adicionarOutra = () => {
    const r = porOutraBandeira(marcadas, outra, oferecidas);
    if (!r.ok) {
      setErroOutra(r.erro);
      return;
    }
    set({ bandeiras: r.lista });
    setOutra('');
    setErroOutra(null);
  };

  // A janela pela peça comum (FIN-R6-07 da auditoria de 30/11/2026): role="dialog" com rótulo, o foco no Nome ao abrir, o Tab
  // preso dentro, o Esc fecha e o foco volta para quem abriu. A janela de antes era um <div> solto: o Tab saía para o
  // interruptor "ativar" da lista atrás, e o Espaço desativava uma forma sem a pessoa ver.
  return (
    <Dialogo
      titulo={f.id ? 'Editar forma' : 'Nova forma'}
      aoFechar={onFechar}
      fecharNoFundo={false}
      rodape={
        <div className="flex w-full items-center justify-between gap-2">
          {f.id && !transferido ? (
            <Button type="button" variant="ghost" size="sm" className="text-destructive" onClick={() => onRemover(f)}>Remover</Button>
          ) : <span />}
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={onFechar} disabled={salvando}>Cancelar</Button>
            <Button type="button" onClick={() => onSalvar(f)} disabled={!f.nome?.trim() || salvando}>{salvando ? 'Salvando…' : 'Salvar'}</Button>
          </div>
        </div>
      }
    >
      <div className="space-y-3">
        <label className="block space-y-1">
          <span className="text-xs text-muted-foreground">Nome</span>
          <Input data-foco-inicial value={f.nome ?? ''} readOnly={transferido} onChange={(e) => set({ nome: e.target.value })} placeholder="Ex.: Cartão de crédito" />
        </label>
        <label className="block space-y-1">
          <span className="text-xs text-muted-foreground">Tipo</span>
          <select value={f.tipo ?? 'outro'} disabled={!!forma.id && transferido} onChange={(e) => escolherTipo(e.target.value)} className="h-11 w-full rounded-md border border-input bg-card px-2 text-sm">
            {tipos.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}
          </select>
        </label>

        {transferido ? (
          <>
            <label className="block space-y-1">
              <span className="text-xs text-muted-foreground">Chave que o cliente usa (opcional)</span>
              <Input value={f.obs ?? ''} readOnly={!presidente} onChange={(e) => set({ obs: e.target.value })} placeholder="Ex.: (21) 90000-0000" />
              <span className="block text-xs text-muted-foreground">
                {presidente ? 'Aparece para quem atende, na hora de receber.' : 'Só o presidente muda a chave.'}
              </span>
            </label>
            <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
              O dinheiro vai direto para a conta do dono e fica fora da contagem do caixa. Não aparece no cardápio digital, no totem nem no atendente do WhatsApp.
            </p>
          </>
        ) : (
          <>

        <div className="flex items-center justify-between">
          <span className="text-sm">Mostrar no cardápio digital</span>
          <Toggle on={!!f.cardapio} onChange={(v) => set({ cardapio: v })} label="cardápio digital" />
        </div>

        <div className="space-y-1">
          <span className="text-xs text-muted-foreground">Tipo de pedido que aceita</span>
          <div className="flex flex-wrap gap-2">
            {TIPOS_PEDIDO.map((t) => {
              const on = (f.tiposPedido ?? []).includes(t.v);
              return (
                <button key={t.v} type="button" aria-pressed={on} onClick={() => toggleArr('tiposPedido', t.v)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${on ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground'}`}>
                  <t.icon className="h-3.5 w-3.5" />{t.l}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="text-xs text-muted-foreground">Taxa extra (R$)</span>
            <Input inputMode="decimal" value={f.taxaExtra ?? ''} onChange={(e) => set({ taxaExtra: e.target.value })} placeholder="0,00" />
          </label>
          <label className="space-y-1">
            <span className="text-xs text-muted-foreground">Observação</span>
            <Input value={f.obs ?? ''} onChange={(e) => set({ obs: e.target.value })} placeholder="opcional" />
          </label>
        </div>

        {temBandeiras && (
          <div className="space-y-3">
            <div role="group" aria-labelledby={idBandeiras} className="space-y-1">
              <span id={idBandeiras} className="text-xs text-muted-foreground">Bandeiras aceitas</span>
              <div className="flex flex-wrap gap-2">
                {oferecidas.map((b) => {
                  const on = marcada(b);
                  return (
                    <button key={b} type="button" aria-pressed={on} onClick={() => alternarBandeira(b)}
                      className={`rounded-full border px-3 py-1 text-xs font-medium ${on ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground'}`}>
                      {b}
                    </button>
                  );
                })}
                {outras.map((b) => (
                  <span key={`outra-${chaveDaBandeira(b)}`} className="inline-flex max-w-full items-center gap-1 rounded-full border border-primary bg-primary/10 py-1 pl-3 pr-1 text-xs font-medium text-primary">
                    <span className="min-w-0 break-words">{b}</span>
                    <button type="button" aria-label={`Tirar ${b}`} onClick={() => set({ bandeiras: marcadas.filter((x) => x !== b) })}
                      className="inline-flex h-6 w-6 flex-none items-center justify-center rounded-full hover:bg-primary/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
                      <span aria-hidden="true">✕</span>
                    </button>
                  </span>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-0 flex-1 space-y-1">
                <label htmlFor={idOutra} className="block text-xs text-muted-foreground">＋ Outra bandeira</label>
                <Input
                  id={idOutra}
                  value={outra}
                  maxLength={BANDEIRA_MAX_LETRAS}
                  placeholder={f.tipo === 'vr' ? 'Ex.: Up Brasil' : 'Ex.: Cabal'}
                  aria-invalid={erroOutra ? true : undefined}
                  aria-describedby={erroOutra ? idErroOutra : undefined}
                  onChange={(e) => {
                    setOutra(e.target.value);
                    setErroOutra(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      adicionarOutra();
                    }
                  }}
                />
                <div className="flex items-start justify-between gap-2">
                  {erroOutra ? <p id={idErroOutra} role="alert" className="text-xs text-destructive">{erroOutra}</p> : <span />}
                  <span className="flex-none font-mono text-[11px] text-muted-foreground">{outra.length}/{BANDEIRA_MAX_LETRAS}</span>
                </div>
              </div>
              <Button type="button" variant="outline" size="sm" className="mb-6" onClick={adicionarOutra} disabled={!outra.trim()}>Adicionar</Button>
            </div>

            <p className="flex items-start gap-2 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
              <span aria-hidden="true">💬</span>
              <span>
                {marcadas.length
                  ? 'O atendente do WhatsApp usa esta lista para responder se a bandeira passa.'
                  : 'Sem nenhuma bandeira marcada, o atendente responde que não tem essa informação.'}
              </span>
            </p>
          </div>
        )}

        <OCombinadoDaForma tipo={f.tipo} />
          </>
        )}
      </div>
    </Dialogo>
  );
}
