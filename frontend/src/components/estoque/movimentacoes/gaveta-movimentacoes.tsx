'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { baixarCsv } from '@/lib/csv';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Gaveta } from '@/components/ui/sobreposto';
import {
  FILTROS,
  diaBR,
  numero,
  reais,
  textoDaLinha,
  tituloDaLinha,
  type FiltroDoTipo,
  type LinhaDoMovimento,
  type Movimentacoes,
} from '@/lib/movimentacoes';
import { LinhaMovimento } from './linha-movimento';
import { DialogoCorrigirMovimento, type ProdutoDaGaveta } from './dialogo-corrigir-movimento';
import { DialogoCorrigirContado } from './dialogo-corrigir-contado';
import { DialogoDesfazerMovimento } from './dialogo-desfazer-movimento';

type Periodo = '7' | '30' | '90' | '365' | 'p';
type Aberto = { qual: 'corrigir' | 'contado' | 'desfazer'; linha: LinhaDoMovimento } | null;
type Leitura = { estado: 'carregando' } | { estado: 'erro'; mensagem: string } | { estado: 'loja'; mensagem: string } | { estado: 'ok'; dados: Movimentacoes };

/** Dias de `desde` até hoje (contando hoje), entre 1 e 366 — o que a rota aceita. */
function diasDesde(desde: string): number {
  const hoje = hojeNaLoja();
  const a = Date.parse(`${desde}T12:00:00Z`);
  const b = Date.parse(`${hoje}T12:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 30;
  return Math.min(366, Math.max(1, Math.round((b - a) / 86_400_000) + 1));
}

/**
 * MOVIMENTAÇÕES DO PRODUTO (MV-1, frente "Movimentações do estoque", M2; protótipo `regem-estoque-movimentacoes.html`): a gaveta
 * que o "Movimentações" da linha de Estoque › Produtos abre. A lista do produto na loja (a mais nova primeiro), com o saldo e o
 * custo médio depois de cada linha, o período, os tipos com a contagem, a busca, "Corrigir" e "Desfazer" com a senha, e o
 * "＋ Lançar movimento" de hoje (sem senha, MV-11). Sem "Ver valores em R$", o servidor não manda R$ e a tela não mostra.
 */
export function GavetaMovimentacoes({
  produto,
  verValores,
  podeEditar,
  versao,
  aoFechar,
  aoLancar,
  aoMudou,
}: {
  produto: ProdutoDaGaveta;
  verValores: boolean;
  podeEditar: boolean;
  /** Muda quando algo de fora mexeu no saldo (o lançamento de hoje): a gaveta lê de novo. */
  versao: number;
  aoFechar: () => void;
  aoLancar: () => void;
  /** Uma correção entrou: a lista de produtos lê de novo (saldo e custo). */
  aoMudou: () => void;
}) {
  const [periodo, setPeriodo] = useState<Periodo>('30');
  const [desde, setDesde] = useState('');
  const [tipo, setTipo] = useState<FiltroDoTipo>('todas');
  const [busca, setBusca] = useState('');
  const [leitura, setLeitura] = useState<Leitura>({ estado: 'carregando' });
  const [mais, setMais] = useState<{ carregando: boolean; erro: string | null }>({ carregando: false, erro: null });
  const [aberto, setAberto] = useState<Aberto>(null);
  const [releitura, setReleitura] = useState(0);
  // Só a resposta da leitura MAIS NOVA vale (V64): trocar o período no meio não mistura duas listas.
  const pedido = useRef(0);

  const dias = periodo === 'p' ? (desde ? diasDesde(desde) : null) : Number(periodo);
  const consulta = useCallback(
    (antesDe?: string) =>
      `/estoque/movimentacoes?itemId=${encodeURIComponent(produto.id)}&dias=${dias ?? 30}&tipo=${tipo}${antesDe ? `&antesDe=${encodeURIComponent(antesDe)}` : ''}`,
    [produto.id, dias, tipo],
  );

  useEffect(() => {
    if (dias == null) return;
    const n = ++pedido.current;
    setLeitura({ estado: 'carregando' });
    setMais({ carregando: false, erro: null });
    api
      .get(consulta())
      .then((r: unknown) => {
        if (n === pedido.current) setLeitura({ estado: 'ok', dados: r as Movimentacoes });
      })
      .catch((e: unknown) => {
        if (n !== pedido.current) return;
        const err = e as { code?: string; message?: string } | null;
        if (err?.code === 'LOJA_OBRIGATORIA') setLeitura({ estado: 'loja', mensagem: err.message ?? '' });
        else setLeitura({ estado: 'erro', mensagem: err?.message ?? 'Não consegui ler as movimentações.' });
      });
  }, [consulta, dias, versao, releitura]);

  async function verMais() {
    if (leitura.estado !== 'ok' || !leitura.dados.proximo || mais.carregando) return;
    const n = pedido.current;
    setMais({ carregando: true, erro: null });
    try {
      const r = (await api.get(consulta(leitura.dados.proximo))) as Movimentacoes;
      if (n !== pedido.current) return;
      setLeitura((atual) =>
        atual.estado === 'ok' ? { estado: 'ok', dados: { ...r, linhas: [...atual.dados.linhas, ...r.linhas.filter((x) => !atual.dados.linhas.some((y) => y.id === x.id))] } } : atual,
      );
      setMais({ carregando: false, erro: null });
    } catch (e) {
      if (n === pedido.current) setMais({ carregando: false, erro: e instanceof Error ? e.message : 'Não consegui ler mais.' });
    }
  }

  const dados = leitura.estado === 'ok' ? leitura.dados : null;
  const termo = busca.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const linhas = useMemo(() => (dados ? (termo ? dados.linhas.filter((l) => textoDaLinha(l).includes(termo)) : dados.linhas) : []), [dados, termo]);

  function exportar() {
    if (!dados) return;
    baixarCsv(
      `movimentacoes-${produto.nome}`,
      dados.linhas.map((l) => ({
        Data: diaBR(l.data),
        Movimento: tituloDaLinha(l),
        Documento: l.tipo === 'vendas' ? `${l.vendas ?? 0} vendas` : l.documento ?? '',
        [`Quantidade (${produto.unidade})`]: l.tipo === 'saida' ? -Math.abs(l.quantidade) : l.quantidade,
        ...(verValores ? { 'Custo por unidade': l.custoUnitario ?? '' } : {}),
        [`Saldo depois (${produto.unidade})`]: l.saldoDepois,
        ...(verValores ? { 'Custo médio depois': l.custoMedioDepois ?? '' } : {}),
        Situação: l.correcao ? (l.correcao.estado === 'desfeita' ? 'Desfeita' : 'Corrigida') : '',
        'Autorizada por': l.correcao?.liberadoPor ?? '',
        Motivo: l.correcao?.motivo ?? l.motivo ?? '',
      })),
    );
  }

  const fecharDialogo = (reler: boolean) => {
    setAberto(null);
    if (reler) {
      setReleitura((x) => x + 1);
      aoMudou();
    }
  };
  const feito = () => {
    setAberto(null);
    setReleitura((x) => x + 1);
    aoMudou();
  };

  const contagens = dados?.contagens;
  return (
    <Gaveta
      titulo={`Movimentações · ${produto.nome}`}
      aoFechar={aoFechar}
      media
      rodape={
        <>
          <Button type="button" variant="outline" className="mr-auto" onClick={exportar} disabled={!dados || !dados.linhas.length}>
            <Download className="h-4 w-4" aria-hidden="true" /> Exportar planilha
          </Button>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
          {podeEditar && (
            <Button type="button" onClick={aoLancar}>
              <Plus className="h-4 w-4" aria-hidden="true" /> Lançar movimento
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div className="rounded-md border border-border px-3 py-2">
            <b className="block font-mono text-lg">{dados ? `${numero(dados.saldoAtual)} ${produto.unidade}` : '—'}</b>
            <span className="text-xs text-secondary-foreground">saldo agora</span>
          </div>
          {verValores && (
            <>
              <div className="rounded-md border border-border px-3 py-2">
                <b className="block font-mono text-lg">{dados ? reais(dados.custoMedioAtual ?? null) : '—'}</b>
                <span className="text-xs text-secondary-foreground">custo médio por {produto.unidade}</span>
              </div>
              <div className="rounded-md border border-border px-3 py-2">
                <b className="block font-mono text-lg">
                  {dados && dados.custoMedioAtual != null ? reais(Math.max(0, dados.saldoAtual) * dados.custoMedioAtual) : '—'}
                </b>
                <span className="text-xs text-secondary-foreground">valor em estoque</span>
              </div>
            </>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="mov-periodo">Período</Label>
            <Select id="mov-periodo" value={periodo} onChange={(e) => setPeriodo(e.target.value as Periodo)}>
              <option value="7">Últimos 7 dias</option>
              <option value="30">Últimos 30 dias</option>
              <option value="90">Últimos 90 dias</option>
              <option value="365">Últimos 12 meses</option>
              <option value="p">Personalizar…</option>
            </Select>
          </div>
          {periodo === 'p' && (
            <div className="space-y-1">
              <Label htmlFor="mov-desde">Desde</Label>
              <Input id="mov-desde" type="date" value={desde} max={hojeNaLoja()} onChange={(e) => setDesde(e.target.value)} />
            </div>
          )}
          {/* Uma busca só: com o "Desde" ao lado do período, ela desce para a linha inteira. */}
          <div className={`space-y-1 ${periodo === 'p' ? 'sm:col-span-2' : ''}`}>
            <Label htmlFor="mov-busca">Buscar</Label>
            <Input id="mov-busca" type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nota, contagem, motivo, quem autorizou" />
          </div>
        </div>

        <div className="flex flex-wrap gap-2" role="group" aria-label="Tipo de movimento">
          {FILTROS.map((f) => (
            <button
              key={f.v}
              type="button"
              aria-pressed={tipo === f.v}
              onClick={() => setTipo(f.v)}
              className={`inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                tipo === f.v ? 'border-foreground bg-foreground text-background' : 'border-input bg-card hover:bg-secondary'
              }`}
            >
              {f.rotulo} {contagens && <b className="font-mono">{contagens[f.v]}</b>}
            </button>
          ))}
        </div>

        {periodo === 'p' && !desde && <p className="text-sm text-secondary-foreground">Escolha desde quando ver as movimentações.</p>}
        {leitura.estado === 'loja' && (
          <div role="status" className="rounded-md border-l-4 border-info bg-info/10 px-3 py-2 text-sm">
            <b className="block">Escolha uma loja.</b>
            {leitura.mensagem || 'O saldo e o custo médio são de cada loja, então a lista e a correção também são. Escolha a loja no topo da tela.'}
          </div>
        )}
        {leitura.estado === 'carregando' && dias != null && (
          <div className="space-y-2" aria-busy="true">
            {[0, 1, 2].map((k) => (
              <div key={k} className="h-16 animate-pulse rounded-md bg-secondary motion-reduce:animate-none" />
            ))}
            <span className="sr-only">Carregando as movimentações</span>
          </div>
        )}
        {leitura.estado === 'erro' && (
          <div role="alert" className="space-y-2 rounded-md border-l-4 border-destructive bg-destructive/10 px-3 py-2 text-sm">
            <p>
              <b>Não consegui ler as movimentações.</b> {leitura.mensagem}
            </p>
            <Button type="button" size="sm" variant="outline" onClick={() => setReleitura((x) => x + 1)}>
              Tentar de novo
            </Button>
          </div>
        )}
        {dados && dados.contagens.todas === 0 && (
          <div className="space-y-2 rounded-md border border-dashed border-border px-4 py-6 text-center text-sm">
            <b className="block">Nenhuma movimentação {periodo === 'p' ? 'neste período' : `nos últimos ${dados.dias} dias`}.</b>
            <p className="text-secondary-foreground">Entradas, saídas pelas vendas, ajustes e contagens deste produto aparecem aqui.</p>
            {periodo !== '365' && periodo !== 'p' && (
              <Button type="button" size="sm" variant="outline" onClick={() => setPeriodo(periodo === '90' ? '365' : '90')}>
                Ver {periodo === '90' ? 'os últimos 12 meses' : 'os últimos 90 dias'}
              </Button>
            )}
          </div>
        )}
        {dados && dados.contagens.todas > 0 && !linhas.length && (
          <div className="space-y-2 rounded-md border border-dashed border-border px-4 py-6 text-center text-sm">
            <b className="block">{termo ? 'Nada com essa busca.' : 'Nada nesta situação.'}</b>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setBusca('');
                setTipo('todas');
              }}
            >
              Ver todas
            </Button>
          </div>
        )}
        {dados && linhas.length > 0 && (
          <ul aria-label={`Movimentações de ${produto.nome}, a mais nova primeiro`}>
            {linhas.map((l) => (
              <LinhaMovimento
                key={l.id}
                linha={l}
                unidade={produto.unidade}
                verValores={verValores}
                podeCorrigir={podeEditar}
                aoCorrigir={() => setAberto({ qual: 'corrigir', linha: l })}
                aoCorrigirContado={() => setAberto({ qual: 'contado', linha: l })}
                aoDesfazer={() => setAberto({ qual: 'desfazer', linha: l })}
              />
            ))}
          </ul>
        )}
        {dados?.proximo && (
          <div className="space-y-2 text-center">
            <Button type="button" variant="outline" onClick={verMais} disabled={mais.carregando}>
              {mais.carregando ? 'Carregando…' : 'Ver as mais antigas'}
            </Button>
            {mais.erro && (
              <p role="alert" className="text-sm text-destructive">
                {mais.erro}
              </p>
            )}
          </div>
        )}
      </div>

      {aberto?.qual === 'corrigir' && (
        <DialogoCorrigirMovimento produto={produto} linha={aberto.linha} verValores={verValores} aoFechar={fecharDialogo} aoFeito={feito} />
      )}
      {aberto?.qual === 'contado' && (
        <DialogoCorrigirContado produto={produto} linha={aberto.linha} verValores={verValores} aoFechar={fecharDialogo} aoFeito={feito} />
      )}
      {aberto?.qual === 'desfazer' && (
        <DialogoDesfazerMovimento produto={produto} linha={aberto.linha} verValores={verValores} aoFechar={fecharDialogo} aoFeito={feito} />
      )}
    </Gaveta>
  );
}
