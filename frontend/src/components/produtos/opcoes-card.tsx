'use client';

import { useCallback, useEffect, useState } from 'react';
import { Pencil, Copy, PauseCircle, PlayCircle, HelpCircle, Trash2 } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ImageUpload } from '@/components/ui/image-upload';
import { KebabMenu } from '@/components/ui/kebab-menu';
import { selectCls } from '@/components/produtos/types';
import { api, podeVerFinanceiro } from '@/lib/api';
import { chaveUnidade, comoFoiCadastrada, unidadesDoCadastro } from '@/lib/conversao-unidade';
import { toast } from '@/lib/toast';
import { avisoDosLotes, emLotesDeOpcoes, type ResultadoEmLotes } from '@/lib/opcoes-em-massa';
import { destinosParaEscolher, foraDeUso } from '@/components/equipamentos/equipamento';
import { UltimoEnvioIfood } from '@/components/produtos/ultimo-envio-ifood';
import { CampoCodigoPdv } from '@/components/produtos/campo-codigo-pdv';
import type { CodigosPdv } from '@/components/produtos/use-codigos-pdv';

/* eslint-disable @typescript-eslint/no-explicit-any, @next/next/no-img-element */

const TIPO_LABEL: Record<string, string> = {
  simples: 'Produto simples',
  ficha: 'Preparado (ficha técnica)',
  insumo: 'Insumo comprado pronto',
};
const brl = (v: any) => Number(v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// "A ficha é o custo": a opção ligada a uma ficha técnica custa uma porção dela. `custoFicha`
// vem do servidor só para quem pode ver custo de ficha; sem ele, a linha diz de onde o custo vem.
function custoDaOpcao(o: any): string {
  if (o.tipo === 'ficha' && o.fichaNome) return o.custoFicha != null ? `custo ${brl(o.custoFicha)} (da ficha)` : 'custo pela ficha';
  if (o.tipo === 'insumo' && o.itemNome) return o.custoItem != null ? `custo ${brl(o.custoItem)} (do estoque)` : 'custo pelo estoque';
  // Sem a permissão de ver valores o servidor manda o custo nulo: a linha não escreve custo.
  return o.precoCusto != null ? `custo ${brl(o.precoCusto)}` : '';
}

// Opções reutilizáveis do catálogo (Fase 2): produto simples / preparado c/ ficha /
// insumo. Reaproveitadas pelos complementos (ligação vem na Fase 3).
// `ifoodLigado`: direito `ifood_pelo_orzuni` da empresa (mig 369) — a janela da opção ganha o "Preço no iFood".
export function OpcoesCard({ ifoodLigado = false, codigos }: { ifoodLigado?: boolean; codigos?: CodigosPdv } = {}) {
  const [opcoes, setOpcoes] = useState<any[]>([]);
  const [fichas, setFichas] = useState<any[]>([]);
  const [itens, setItens] = useState<any[]>([]);
  const [complementos, setComplementos] = useState<any[]>([]); // p/ "onde é usado"
  const [editar, setEditar] = useState<any>(null); // objeto opção ou {} para novo
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState('todas'); // todas | em_uso | sem_uso | valor(ordena)
  const [sel, setSel] = useState<Set<string>>(new Set()); // seleção em massa
  const [bulkValor, setBulkValor] = useState(''); // novo preço de custo em massa
  const [aplicando, setAplicando] = useState(false);
  // Valores em R$ (custo): só para quem tem a permissão. Lida depois de montar (vem do token).
  const [verFin, setVerFin] = useState(false);
  useEffect(() => { setVerFin(podeVerFinanceiro()); }, []);

  const carregar = useCallback(async () => {
    const [o, f, i, c] = await Promise.all([
      api.opcoesCatalogo().catch(() => []),
      api.fichasLista().catch(() => []),
      api.estoqueItens().catch(() => []),
      api.complementosCatalogo().catch(() => []),
    ]);
    setOpcoes(o as any[]);
    setFichas(f as any[]);
    setItens(i as any[]);
    setComplementos(c as any[]);
  }, []);
  const versaoDosCodigos = codigos?.versao;
  useEffect(() => { carregar(); }, [carregar, versaoDosCodigos]);

  // Complementos que usam esta opção (ligação por opcaoId nos itens do complemento).
  const usosDe = (o: any) =>
    complementos.filter((c) => (c.itens ?? []).some((i: any) => i.opcaoId === o.id)).map((c) => c.nome);

  const filtradas = opcoes
    .filter((o) => o.nome.toLowerCase().includes(busca.trim().toLowerCase()))
    .filter((o) => (filtro === 'em_uso' ? usosDe(o).length > 0 : filtro === 'sem_uso' ? usosDe(o).length === 0 : true))
    .sort((a, b) => (filtro === 'valor' ? Number(b.precoCusto ?? 0) - Number(a.precoCusto ?? 0) : 0));

  // Seleção em massa (opera sobre as filtradas).
  const idsFiltrados = filtradas.map((o) => o.id);
  const todasSel = idsFiltrados.length > 0 && idsFiltrados.every((id) => sel.has(id));
  const toggleSel = (id: string) =>
    setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleTodas = () =>
    setSel((s) => { const n = new Set(s); if (todasSel) idsFiltrados.forEach((id) => n.delete(id)); else idsFiltrados.forEach((id) => n.add(id)); return n; });
  const limparSel = () => setSel(new Set());

  async function toggleEsgotado(o: any) {
    try {
      await api.atualizarOpcaoCatalogo(o.id, { ...o, esgotado: !o.esgotado });
      await carregar();
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Erro'); }
  }
  async function duplicar(o: any) {
    try {
      await api.criarOpcaoCatalogo({
        nome: `${o.nome} (cópia)`,
        tipo: o.tipo,
        precoCusto: o.precoCusto != null ? Number(o.precoCusto) : undefined,
        imagemRef: o.imagemRef || undefined,
        fichaId: o.fichaId || undefined,
        itemId: o.itemId || undefined,
        itemUnidade: o.itemUnidade || undefined,
      });
      toast.success('Opção duplicada.');
      await carregar();
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Erro ao duplicar'); }
  }
  function ondeUsado(o: any) {
    const nomes = usosDe(o);
    if (!nomes.length) { toast.info?.(`"${o.nome}" ainda não é usada em nenhum complemento.`); return; }
    toast.info?.(`"${o.nome}" usada em: ${nomes.join(', ')}`);
  }
  async function excluir(o: any) {
    if (!confirm(`Excluir a opção "${o.nome}"?`)) return;
    try { await api.excluirOpcaoCatalogo(o.id); toast.success('Opção excluída.'); await carregar(); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Erro'); }
  }
  const idsSelecionados = () => opcoes.filter((o) => sel.has(o.id)).map((o) => o.id);
  // Massa: uma requisição por LOTE de até 5.000 (o backend faz um único UPDATE + rematerializa 1× cada complemento afetado).
  // Nada de excluir 1-a-1. O servidor recusa a lista acima do teto sem alterar nada (EST-R1-49): antes ele cortava calado em
  // 5.000, a tela dizia sucesso e limpava a seleção com a 5.001ª intacta. Parou no meio: o aviso diz o que foi feito e o que
  // faltou, e o que faltou segue selecionado.
  const depoisDosLotes = (r: ResultadoEmLotes, feito: string) => {
    const aviso = avisoDosLotes(r, feito);
    if (aviso.ok) toast.success(aviso.texto);
    else toast.error(aviso.texto);
    setSel((s) => { const n = new Set(s); r.enviados.forEach((id) => n.delete(id)); return n; });
  };
  async function excluirSel() {
    const ids = idsSelecionados();
    if (!ids.length) return;
    if (!confirm(`Excluir ${ids.length} opção(ões) selecionada(s)? Não dá pra desfazer.`)) return;
    setAplicando(true);
    try {
      const r = await emLotesDeOpcoes(ids, async (lote) => {
        const x: any = await api.excluirOpcoesMassa(lote);
        return Number(x?.excluidas ?? 0);
      });
      depoisDosLotes(r, 'excluída(s)');
      await carregar();
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Erro ao excluir'); }
    finally { setAplicando(false); }
  }
  async function aplicarValorSel() {
    const ids = idsSelecionados();
    if (!ids.length) return;
    const v = Number(String(bulkValor).replace(',', '.'));
    if (!Number.isFinite(v) || v < 0) { toast.error('Informe um preço de custo válido.'); return; }
    setAplicando(true);
    try {
      const r = await emLotesDeOpcoes(ids, async (lote) => {
        const x: any = await api.precoCustoOpcoesMassa(lote, v);
        return Number(x?.atualizadas ?? 0);
      });
      depoisDosLotes(r, 'com o preço de custo aplicado');
      if (!r.erro) setBulkValor('');
      await carregar();
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Erro ao aplicar'); }
    finally { setAplicando(false); }
  }

  return (
    <Card className="p-4">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="font-display text-sm font-bold">Opções</h2>
        <span className="font-mono text-xs text-muted-foreground">{opcoes.length}</span>
        <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar opção…" className="h-8 w-40" />
        <select aria-label="Filtro" value={filtro} onChange={(e) => setFiltro(e.target.value)}
          className="h-8 rounded-md border border-input bg-card px-2 text-xs">
          <option value="todas">Todas</option>
          <option value="em_uso">Em uso (algum complemento)</option>
          <option value="sem_uso">Sem uso</option>
          {verFin && <option value="valor">Ordenar por valor</option>}
        </select>
        <Button type="button" size="sm" className="ml-auto" onClick={() => setEditar({})}>＋ Nova opção</Button>
      </div>
      <p className="mb-3 text-[11px] text-muted-foreground">Item reutilizável (bebida, adicional, acompanhamento…). Depois é usado nos complementos/etapas dos produtos.</p>

      {/* Barra de ações em massa (aparece com seleção) */}
      {sel.size > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-primary/40 bg-primary/5 p-2 text-xs">
          <span className="font-semibold">{sel.size} selecionada(s)</span>
          <button type="button" onClick={limparSel} className="text-muted-foreground underline">limpar</button>
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            {verFin && (
              <>
                <Input type="number" inputMode="decimal" value={bulkValor} onChange={(e) => setBulkValor(e.target.value)} placeholder="preço de custo" className="h-8 w-28" />
                <Button type="button" size="sm" variant="outline" disabled={aplicando} onClick={aplicarValorSel}>Aplicar preço</Button>
              </>
            )}
            <button type="button" disabled={aplicando} onClick={excluirSel} className="rounded-md border border-destructive/50 px-2.5 py-1.5 font-semibold text-destructive disabled:opacity-40">Excluir</button>
          </div>
        </div>
      )}

      {filtradas.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{opcoes.length === 0 ? 'Nenhuma opção ainda.' : 'Nada encontrado.'}</p>
      ) : (
        <>
        <label className="mb-1.5 flex w-fit items-center gap-1.5 text-[11px] text-muted-foreground">
          <input type="checkbox" className="h-3.5 w-3.5 accent-primary" checked={todasSel} onChange={toggleTodas} />
          Selecionar todas ({filtradas.length})
        </label>
        <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {filtradas.map((o) => {
            const usos = usosDe(o);
            // "Bacon (1 porção = 30 ml)": a unidade da baixa como foi cadastrada no estoque.
            const unidadeDaBaixa = o.itemUnidade || o.itemUnidadeEstoque || 'un';
            const insumo = o.tipo === 'insumo' ? itens.find((x) => x.id === o.itemId) : null;
            const cadastrada = insumo ? comoFoiCadastrada(unidadeDaBaixa, insumo.unidadeMedida ?? 'un', insumo.conversoes ?? []) : null;
            const textoDaBaixa = cadastrada?.equivale ? `1 ${unidadeDaBaixa} = ${cadastrada.equivale}` : `1 ${unidadeDaBaixa}`;
            return (
              <li key={o.id} className={`flex min-w-0 items-center gap-2.5 rounded-lg border bg-card p-2 ${codigos?.ligado ? 'flex-wrap' : ''} ${o.ativo === false ? 'opacity-50' : ''} ${sel.has(o.id) ? 'border-primary bg-primary/5' : 'border-border'}`}>
                <input type="checkbox" className="h-4 w-4 flex-none accent-primary" checked={sel.has(o.id)} onChange={() => toggleSel(o.id)} aria-label={`Selecionar ${o.nome}`} />
                {o.imagemRef ? (
                  <img src={o.imagemRef} alt={o.nome} className="h-9 w-9 flex-none rounded-md object-cover" />
                ) : (
                  <span className="grid h-9 w-9 flex-none place-items-center rounded-md bg-secondary text-sm text-muted-foreground">🍽</span>
                )}
                <div className={`min-w-0 flex-1 ${codigos?.ligado ? 'basis-36' : ''}`}>
                  <p className="truncate text-sm font-medium">{o.nome} {o.esgotado && <span className="rounded bg-destructive/10 px-1 text-[10px] font-bold text-destructive">esgotado</span>}</p>
                  <p className="truncate text-[11px] text-muted-foreground">{TIPO_LABEL[o.tipo] ?? o.tipo}{o.fichaNome ? ` · ${o.fichaNome}` : o.itemNome ? ` · ${o.itemNome}${o.tipo === 'insumo' ? ` (${textoDaBaixa})` : ''}` : ''}{custoDaOpcao(o) ? ` · ${custoDaOpcao(o)}` : ''}</p>
                  {usos.length > 0 && (
                    <p className="truncate text-[10px] text-muted-foreground">Usado {usos.length}×: {usos.join(', ')}</p>
                  )}
                </div>
                {codigos?.ligado && (
                  <CampoCodigoPdv codigos={codigos} alvo={{ tipo: 'opcao', id: o.id, nome: o.nome, de: o.codigoPdv ?? null }} className="ml-auto w-32 flex-none" />
                )}
                <KebabMenu
                  label={`Ações de ${o.nome}`}
                  items={[
                    { label: 'Editar', icon: <Pencil className="h-4 w-4" />, onClick: () => setEditar(o) },
                    o.esgotado
                      ? { label: 'Repor (voltar)', icon: <PlayCircle className="h-4 w-4" />, onClick: () => toggleEsgotado(o) }
                      : { label: 'Em falta', icon: <PauseCircle className="h-4 w-4" />, onClick: () => toggleEsgotado(o) },
                    { label: 'Duplicar', icon: <Copy className="h-4 w-4" />, onClick: () => duplicar(o) },
                    { label: 'Onde é usado?', icon: <HelpCircle className="h-4 w-4" />, onClick: () => ondeUsado(o) },
                    { label: 'Excluir', icon: <Trash2 className="h-4 w-4" />, onClick: () => excluir(o), destructive: true },
                  ]}
                />
              </li>
            );
          })}
        </ul>
        </>
      )}

      {editar && (
        <OpcaoModal opcao={editar} fichas={fichas} itens={itens} verFin={verFin} ifoodLigado={ifoodLigado} onFechar={() => setEditar(null)} onSalvo={async () => { setEditar(null); await carregar(); }} />
      )}
    </Card>
  );
}

function OpcaoModal({ opcao, fichas, itens, verFin, ifoodLigado, onFechar, onSalvo }: { opcao: any; fichas: any[]; itens: any[]; verFin: boolean; ifoodLigado: boolean; onFechar: () => void; onSalvo: () => void }) {
  const novo = !opcao?.id;
  const [f, setF] = useState<any>({
    nome: opcao.nome ?? '',
    codigoPdv: opcao.codigoPdv ?? '',
    // Preço no iFood (mig 369): só vai ao servidor com o direito ligado; vazio = sem preço próprio
    // (o servidor limpa). Desligado, o campo nem entra no pedido — ausente mantém o que está gravado.
    // O banco devolve "4.50"; no campo, com vírgula (o servidor aceita as duas).
    ...(ifoodLigado ? { precoIfood: opcao.precoIfood != null ? String(opcao.precoIfood).replace('.', ',') : '' } : {}),
    precoCusto: opcao.precoCusto ?? '',
    descricao: opcao.descricao ?? '',
    imagemRef: opcao.imagemRef ?? '',
    tipo: opcao.tipo ?? 'simples',
    fichaId: opcao.fichaId ?? '',
    itemId: opcao.itemId ?? '',
    itemUnidade: opcao.itemUnidade ?? '', // unidade em que cada escolha baixa o insumo ('' = a do estoque)
    controlaEstoque: opcao.controlaEstoque ?? false,
    padraoMarcada: opcao.padraoMarcada ?? false,
    ativo: opcao.ativo ?? true,
    esgotado: opcao.esgotado ?? false,
  });
  const up = (patch: any) => setF((s: any) => ({ ...s, ...patch }));
  const [busy, setBusy] = useState(false);
  // Destino de produção próprio (mig 127). Vazio = herda do produto.
  const [equipamentos, setEquipamentos] = useState<any[]>([]);
  const [destinos, setDestinos] = useState<string[]>([]);
  // Só KDS e impressoras em uso (antes vinha TODO equipamento: PDV, ponto, servidor da loja); o
  // revogado ainda marcado aparece para ser desmarcado — o servidor recusa salvar com ele.
  const opcoesDeDestino = destinosParaEscolher(equipamentos, destinos);
  useEffect(() => {
    api.equipamentos().then((e: any) => setEquipamentos(Array.isArray(e) ? e : [])).catch(() => setEquipamentos([]));
    if (!novo) api.opcaoDestinos(opcao.id).then((d: any) => setDestinos(Array.isArray(d) ? d : [])).catch(() => {});
  }, [novo, opcao.id]);

  async function salvar() {
    if (!f.nome.trim()) { toast.error('Informe o nome.'); return; }
    setBusy(true);
    try {
      const salva: any = novo ? await api.criarOpcaoCatalogo(f) : await api.atualizarOpcaoCatalogo(opcao.id, f);
      const id = novo ? salva?.id : opcao.id;
      if (id) await api.setOpcaoDestinos(id, destinos).catch(() => {});
      toast.success('Opção salva.');
      onSalvo();
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Erro ao salvar'); }
    finally { setBusy(false); }
  }

  const fichaEscolhida = f.tipo === 'ficha' ? fichas.find((x) => x.id === f.fichaId) : null;
  const temCodigo = !!(f.codigoPdv ?? '').trim();
  // Ligação direta com o insumo: a unidade do estoque e as convertidas do cadastro dele (cada escolha
  // baixa 1 — por isso a grama e o ml que o sistema converte sozinho só entram se o cadastro os cita).
  const insumoEscolhido = f.tipo === 'insumo' ? itens.find((x) => x.id === f.itemId) : null;
  const unEstoque: string = insumoEscolhido?.unidadeMedida ?? 'un';
  const unidadesDoInsumo = insumoEscolhido ? unidadesDoCadastro(unEstoque, insumoEscolhido.conversoes ?? [], f.itemUnidade) : [];
  const vinculo = unidadesDoInsumo.find((u) => chaveUnidade(u.unidade) === chaveUnidade(f.itemUnidade)) ?? unidadesDoInsumo[0] ?? { unidade: unEstoque, fator: 1 };
  const custoDoInsumo = insumoEscolhido?.custoMedio != null ? Number(insumoEscolhido.custoMedio) * vinculo.fator : null;
  const custoDerivado = f.tipo === 'ficha' ? fichaEscolhida?.custoPorcao ?? null : custoDoInsumo;
  const qtdEstoque = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
  // Cada unidade dita como foi cadastrada no estoque ("1 porção (30 ml)", pedido do dono, 16/10/2026);
  // sem conversão própria, a conta na unidade do estoque, como antes.
  const ehDoEstoque = (unidade: string) => chaveUnidade(unidade) === chaveUnidade(unEstoque);
  const cadastradaDe = (unidade: string) => comoFoiCadastrada(unidade, unEstoque, insumoEscolhido?.conversoes ?? []);
  const rotuloDaUnidade = (u: { unidade: string; fator: number }) => {
    const cad = cadastradaDe(u.unidade);
    if (ehDoEstoque(u.unidade)) return `1 ${u.unidade}${cad?.equivale ? ` (${cad.equivale})` : ''} — a unidade do estoque`;
    return `1 ${u.unidade} (${cad ? cad.equivale ?? cad.frase : `${qtdEstoque(u.fator)} ${unEstoque}`})`;
  };
  const vinculoCadastrado = cadastradaDe(vinculo.unidade);

  const Toggle = ({ label, on, set }: { label: string; on: boolean; set: (v: boolean) => void }) => (
    <label className="flex items-center justify-between rounded-lg border border-border p-2.5 text-sm">
      <span>{label}</span>
      <button type="button" onClick={() => set(!on)} className={`relative h-6 w-11 flex-none rounded-full transition-colors ${on ? 'bg-primary' : 'bg-muted'}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? 'left-[22px]' : 'left-0.5'}`} />
      </button>
    </label>
  );

  return (
    <div className="fixed inset-0 z-[60] grid place-items-center bg-black/50 p-4" onClick={onFechar}>
      <Card className="max-h-[88vh] w-full max-w-md overflow-y-auto p-5" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center gap-2">
          <h3 className="font-display text-base font-bold">{novo ? 'Nova opção' : 'Editar opção'}</h3>
          <button type="button" onClick={onFechar} className="ml-auto text-sm text-muted-foreground hover:underline">Fechar ✕</button>
        </div>

        {/* A foto ocupa a coluna dela (o texto de ajuda quebra embaixo); em celular fica em cima
            dos campos. Sem isso a foto espremia os campos e a janela rolava para o lado. */}
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="sm:w-28 sm:flex-none">
            <ImageUpload value={f.imagemRef} onChange={(url) => up({ imagemRef: url })} id={`opcao-${opcao.id ?? 'novo'}`} alt="Opção" maxDim={512} accept="image/png,image/jpeg" />
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            <div className="space-y-1"><Label htmlFor="opcao-nome" className="text-xs">Nome</Label><Input id="opcao-nome" value={f.nome} onChange={(e) => up({ nome: e.target.value })} placeholder="Ex.: Coca-Cola Lata" /></div>
            <div className="flex flex-wrap gap-2">
              <div className="min-w-[6.5rem] flex-1 space-y-1"><Label htmlFor="opcao-codigo-pdv" className="text-xs">Código PDV</Label><Input id="opcao-codigo-pdv" value={f.codigoPdv} onChange={(e) => up({ codigoPdv: e.target.value })} placeholder="opcional" /></div>
              {(f.tipo === 'ficha' || f.tipo === 'insumo') && !verFin && custoDerivado == null ? null : f.tipo === 'ficha' || f.tipo === 'insumo' ? (
                <div className="min-w-[6.5rem] flex-1 space-y-1" role="group" aria-labelledby="opcao-custo-rotulo">
                  <Label id="opcao-custo-rotulo" className="text-xs">Custo</Label>
                  <p id={f.tipo === 'ficha' ? 'opcao-custo-da-ficha' : 'opcao-custo-do-insumo'} className="flex h-11 items-center rounded-md border border-dashed border-border px-3 font-mono text-sm">
                    {custoDerivado != null ? brl(custoDerivado) : '—'}
                  </p>
                </div>
              ) : verFin ? (
                <div className="min-w-[6.5rem] flex-1 space-y-1"><Label htmlFor="opcao-preco-custo" className="text-xs">Preço de custo</Label><Input id="opcao-preco-custo" type="number" value={f.precoCusto} onChange={(e) => up({ precoCusto: e.target.value })} placeholder="0,00" /></div>
              ) : null}
            </div>
            {/* iFood pelo Orzuni (mig 369): um preço no iFood por opção = por código PDV. O envio (R2a, mig 370)
                vai a todas as opções com o código no iFood das lojas ligadas; "Em falta" pausa lá também (V39). */}
            {ifoodLigado && (
              <div className="space-y-1">
                <Label htmlFor="opcao-preco-ifood" className="text-xs">Preço no iFood (R$)</Label>
                <Input
                  id="opcao-preco-ifood"
                  inputMode="decimal"
                  value={f.precoIfood ?? ''}
                  onChange={(e) => up({ precoIfood: e.target.value })}
                  placeholder="em branco = sem preço próprio"
                  aria-describedby="opcao-preco-ifood-ajuda"
                />
                <p id="opcao-preco-ifood-ajuda" className="text-[11px] text-muted-foreground">
                  Um preço por código PDV, à parte do preço das etapas. Ao salvar, vai ao iFood das lojas ligadas ao Orzuni
                  (em todos os grupos com este código); &quot;Em falta&quot; também pausa lá.
                  {!temCodigo && ' Sem código PDV, o Regem não acha esta opção no iFood.'}
                </p>
                {/* R2b: o "último envio ao iFood" desta opção, por loja (opção já salva). */}
                {!novo && <UltimoEnvioIfood alvo="opcao" id={opcao.id} />}
              </div>
            )}
          </div>
        </div>

        <div className="mt-3 space-y-1">
          <Label htmlFor="opcao-descricao" className="text-xs">Descrição</Label>
          <textarea id="opcao-descricao" value={f.descricao} onChange={(e) => up({ descricao: e.target.value })} placeholder="Opcional" className="min-h-[48px] w-full rounded-md border border-input bg-card px-3 py-2 text-sm" />
        </div>

        <div className="mt-3 space-y-1">
          <Label htmlFor="opcao-tipo" className="text-xs">Tipo</Label>
          <select id="opcao-tipo" className={selectCls} value={f.tipo} onChange={(e) => up({ tipo: e.target.value })}>
            <option value="simples">Produto simples</option>
            <option value="ficha">Preparado na loja (ficha técnica)</option>
            <option value="insumo">Insumo comprado pronto</option>
          </select>
        </div>

        {f.tipo === 'ficha' && (
          <div className="mt-2 space-y-1">
            <Label htmlFor="opcao-ficha-id" className="text-xs">Ficha técnica</Label>
            <select id="opcao-ficha-id" className={selectCls} value={f.fichaId} onChange={(e) => up({ fichaId: e.target.value })}>
              <option value="">Escolha a ficha…</option>
              {fichas.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
            </select>
            <p id="opcao-ficha-explica" className="text-[11px] leading-snug text-muted-foreground">
              {!f.fichaId ? (
                <>A ficha diz o que sai do estoque e quanto o adicional custa. O preço de venda fica no complemento do produto.</>
              ) : temCodigo && f.controlaEstoque ? (
                <>Cada vez que este adicional é vendido, <strong>uma porção</strong> da ficha sai do estoque (escolhido duas vezes, duas porções). O custo é o da ficha.</>
              ) : (
                <>
                  O custo é o da ficha. <strong>Ainda não baixa estoque:</strong>{' '}
                  {!temCodigo && !f.controlaEstoque ? 'informe o código PDV e ligue “Controlar estoque desta opção”.' : !temCodigo ? 'informe o código PDV.' : 'ligue “Controlar estoque desta opção”.'}
                </>
              )}
            </p>
          </div>
        )}
        {f.tipo === 'insumo' && (
          <div className="mt-2 space-y-1">
            <Label htmlFor="opcao-item-id" className="text-xs">Insumo (estoque)</Label>
            <select id="opcao-item-id" className={selectCls} value={f.itemId} onChange={(e) => up({ itemId: e.target.value, itemUnidade: '' })}>
              <option value="">Escolha o insumo…</option>
              {itens.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
            </select>
            {/* O insumo tem conversão no cadastro do estoque: pergunta em que unidade o adicional baixa. */}
            {unidadesDoInsumo.length > 1 && (
              <div className="space-y-1 pt-1">
                <Label htmlFor="opcao-item-unidade" className="text-xs">Cada escolha baixa do estoque</Label>
                <select id="opcao-item-unidade" className={selectCls} aria-label="Unidade que cada escolha baixa do estoque" value={vinculo.unidade} onChange={(e) => up({ itemUnidade: e.target.value })}>
                  {unidadesDoInsumo.map((u) => (
                    <option key={u.unidade} value={u.unidade}>{rotuloDaUnidade(u)}</option>
                  ))}
                </select>
              </div>
            )}
            <p id="opcao-insumo-explica" className="text-[11px] leading-snug text-muted-foreground">
              {!insumoEscolhido ? (
                <>O insumo é o que sai do estoque e dá o custo do adicional. O preço de venda fica no complemento do produto.</>
              ) : temCodigo && f.controlaEstoque ? (
                <>
                  Cada vez que este adicional é vendido, <strong>1 {vinculo.unidade}</strong>
                  {vinculoCadastrado?.equivale ? ` (${vinculoCadastrado.equivale})` : ''} sai do estoque
                  {ehDoEstoque(vinculo.unidade) ? '' : `, que conta em ${unEstoque}: ${qtdEstoque(vinculo.fator)} ${unEstoque}`}. O custo é o do estoque.
                </>
              ) : (
                <>
                  O custo é o do estoque. <strong>Ainda não baixa estoque:</strong>{' '}
                  {!temCodigo && !f.controlaEstoque ? 'informe o código PDV e ligue “Controlar estoque desta opção”.' : !temCodigo ? 'informe o código PDV.' : 'ligue “Controlar estoque desta opção”.'}
                </>
              )}
            </p>
          </div>
        )}

        {/* Sem código PDV a opção vira INFORMATIVA (observação de preparo). */}
        <div className={`mt-3 rounded-lg border p-2.5 text-xs ${(f.codigoPdv ?? '').trim() ? 'border-border text-muted-foreground' : 'border-primary/40 bg-primary/5 text-foreground'}`}>
          {(f.codigoPdv ?? '').trim() ? (
            <>Com <strong>código PDV</strong>: opção real — soma preço e pode baixar estoque.</>
          ) : (
            <>Sem <strong>código PDV</strong>: opção <strong>informativa</strong> (observação tipo &quot;ponto de carne&quot; ou &quot;talheres&quot;) — não soma preço nem baixa estoque; vai como nota para o preparo.</>
          )}
        </div>

        <div className="mt-3 space-y-2">
          <Toggle label="Controlar estoque desta opção" on={f.controlaEstoque} set={(v) => up({ controlaEstoque: v })} />
          <Toggle label="Já vem marcada por padrão" on={f.padraoMarcada} set={(v) => up({ padraoMarcada: v })} />
          <Toggle label="Visível no catálogo" on={f.ativo} set={(v) => up({ ativo: v })} />
          <Toggle label="Esgotado (pausar)" on={f.esgotado} set={(v) => up({ esgotado: v })} />
        </div>

        {/* Destino de produção próprio — vazio herda o do produto (mig 127). */}
        {opcoesDeDestino.length > 0 && (
          <div className="mt-3 space-y-1.5" role="group" aria-labelledby="opcao-destino-rotulo">
            <Label id="opcao-destino-rotulo" className="text-xs">Destino de produção desta opção</Label>
            <p className="text-[11px] text-muted-foreground">
              Sem seleção, herda o destino do produto. Marque para mandar esta opção a um KDS/impressora específico.
            </p>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {opcoesDeDestino.map((e: any) => (
                <label key={e.id} className={`flex cursor-pointer items-center gap-2 rounded-lg border p-2 text-xs ${destinos.includes(e.id) ? 'border-primary bg-primary/10' : 'border-border'}`}>
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 accent-primary"
                    checked={destinos.includes(e.id)}
                    onChange={() => setDestinos((s) => (s.includes(e.id) ? s.filter((x) => x !== e.id) : [...s, e.id]))}
                  />
                  <span className="flex-1">{e.nome}</span>
                  <span className="rounded bg-secondary px-1 py-0.5 text-[10px] text-muted-foreground">
                    {foraDeUso(e) ? 'fora de uso — desmarque' : e.tipo === 'impressora' ? 'impressora' : 'KDS'}
                  </span>
                </label>
              ))}
            </div>
          </div>
        )}

        <Button type="button" className="mt-5 w-full" disabled={busy} onClick={salvar}>{busy ? 'Salvando…' : 'Salvar opção'}</Button>
      </Card>
    </div>
  );
}
