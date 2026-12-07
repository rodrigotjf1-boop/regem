'use client';

import { useEffect, useRef, useState } from 'react';
import { avisoDaImportacao, avisoDosNumerosNaoLidos, categoriasQueSeraoCriadas, classificarNaSelecao, contarNaSelecao, linhasEscolhidas, marcacaoInicial, numerosNaoLidos, unidadesPendentes, type NumeroNaoLido } from '@/lib/importar-planilha';
import { api } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Dialogo } from '@/components/ui/sobreposto';
import { useModoDaLista } from '@/components/ui/lista';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Situacao = 'novo' | 'igual' | 'parecido' | 'repetido';
type Linha = {
  linha: number;
  nome: string;
  nomeFormatado: string;
  nomeComercial?: string;
  marcas?: string[];
  unidadeArquivo: string;
  unidade: string | null;
  categoria: string;
  estoqueMinimo: number | null;
  custo: number | null;
  quantidade: number | null;
  // As células de número que não converteram (EST-R1-89): o servidor manda só quando há. Servidor antigo não manda.
  naoLidos?: NumeroNaoLido[];
  situacao: Situacao;
  // Só na `repetido` (EST-R2-14): a linha que a bloqueia e o que ela seria sem o bloqueio. Servidor antigo não manda.
  repetidoDe?: number;
  situacaoSemRepeticao?: 'novo' | 'parecido';
  // O nome e o nome comercial como a gravação compara (conferência da R2): a tela aplica a régua dela. Servidor antigo não manda.
  chaves?: string[];
  // `pelo`: casou pelo nome do produto (o da ficha) ou pelo nome comercial (o da compra). Servidor antigo não manda.
  existente: { id: string; nome: string; pelo?: 'nome' | 'comercial'; nomeComercial?: string | null } | null;
};
type Previa = {
  arquivo: string;
  formato: 'alochefia' | 'regem' | 'generico';
  colunas: Record<'nome' | 'comercial' | 'marcas' | 'unidade' | 'categoria' | 'minimo' | 'custo' | 'quantidade', string | null>;
  // As colunas do arquivo que não entram (decisão do dono, rodada 2 da auditoria do Estoque). Servidor antigo não manda.
  colunasIgnoradas?: string[];
  linhas: Linha[];
  unidades: { noArquivo: string; sugestao: string | null; produtos: number }[];
  categoriasNovas: string[];
  // A coluna de categoria é uma LISTA ("Categorias", a linha fica com a 1ª — EST-R1-28). Servidor antigo não manda.
  categoriaEmLista?: boolean;
  resumo: { total: number; novos: number; parecidos: number; iguais: number; repetidos: number; semNome: number };
};

const FORMATO = {
  alochefia: 'Alô Chefia · Relatório de Estoque',
  regem: 'exportação do Regem',
  generico: 'planilha comum',
} as const;
const SELO: Record<Situacao, { rotulo: string; cls: string }> = {
  novo: { rotulo: 'Novo', cls: 'bg-ok/15 text-foreground' },
  parecido: { rotulo: 'Parecido', cls: 'bg-warn/15 text-foreground' },
  igual: { rotulo: 'Já existe · não importa', cls: 'bg-secondary text-secondary-foreground' },
  repetido: { rotulo: 'Repetido no arquivo · não importa', cls: 'bg-secondary text-secondary-foreground' },
};
const texto2 = 'text-secondary-foreground';
const PASSOS = ['Arquivo', 'Unidades e opções', 'Conferência'];

// Importar o cadastro de produtos de uma planilha, em três passos: escolher o arquivo; conferir
// para qual unidade do Regem vai cada unidade do arquivo e o que trazer; conferir produto a
// produto. NADA é gravado antes do último botão — e o que já existe não entra de novo.
export function ImportarProdutos({
  unidades,
  aoFechar,
  aoImportar,
}: {
  unidades: string[];
  aoFechar: () => void;
  aoImportar: () => void;
}) {
  const [passo, setPasso] = useState(1);
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [lendo, setLendo] = useState(false);
  const [erro, setErro] = useState('');
  // unidade do arquivo → unidade do Regem ('' = ainda não escolhida)
  const [mapa, setMapa] = useState<Record<string, string>>({});
  const [padronizar, setPadronizar] = useState(true);
  const [trazerMinimo, setTrazerMinimo] = useState(true);
  const [trazerCusto, setTrazerCusto] = useState(true);
  const [trazerSaldo, setTrazerSaldo] = useState(false);
  const [marcados, setMarcados] = useState<Set<number>>(new Set());
  const [ver, setVer] = useState<'todos' | Situacao>('todos');
  const [enviando, setEnviando] = useState(false);
  // Ao trocar de passo o foco vai para o topo do diálogo. Sem isso ele ficaria no botão do
  // rodapé, que o React reaproveita: o Enter de "Conferir" cairia em "Importar" sem conferência.
  const topo = useRef<HTMLOListElement>(null);
  // Se a resposta do envio chegar com o diálogo já fechado (EST-R4-08), o erro vira aviso.
  const montado = useRef(true);
  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
    };
  }, []);
  const passoAnterior = useRef(passo);
  useEffect(() => {
    // Só quando o passo MUDA (não na abertura, em que o foco é do campo do arquivo).
    if (passoAnterior.current === passo) return;
    passoAnterior.current = passo;
    topo.current?.focus();
  }, [passo]);

  async function lerArquivo(file: File | undefined) {
    if (!file || lendo) return;
    setErro('');
    setLendo(true);
    try {
      const p: Previa = await api.importarProdutosPrevia(file);
      setPrevia(p);
      setMapa(Object.fromEntries(p.unidades.map((u) => [u.noArquivo, u.sugestao ?? ''])));
      // Novos já vêm marcados; parecidos, não — a pessoa marca só os que forem outro produto (pela régua da gravação).
      setMarcados(marcacaoInicial(p.linhas));
      setVer('todos');
      setPasso(2);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não consegui ler a planilha.');
    } finally {
      setLendo(false);
    }
  }

  // A situação DE AGORA de cada linha (EST-R2-14) e as unidades que pedem escolha só das linhas que vão entrar (EST-R2-23):
  // as regras ficam em `lib/importar-planilha.ts` (o `check:estoque-telas` confere).
  const classes = classificarNaSelecao(previa?.linhas ?? [], marcados);
  const situacaoDe = (l: Linha): Situacao => classes.get(l.linha)?.situacao ?? l.situacao;
  const bloqueadaPor = (l: Linha): number | undefined => classes.get(l.linha)?.repetidoDe;
  const importaveis = (previa?.linhas ?? []).filter((l) => situacaoDe(l) === 'novo' || situacaoDe(l) === 'parecido');
  const escolhidos = linhasEscolhidas(previa?.linhas ?? [], marcados);
  // As categorias que a importação VAI criar: só as das linhas marcadas (EST-R1-30).
  const categoriasCriadas = categoriasQueSeraoCriadas(previa?.categoriasNovas ?? [], escolhidos);
  const unidadesEscolhidas = new Set(escolhidos.map((l) => l.unidadeArquivo));
  const semUnidade = previa ? unidadesPendentes(previa.unidades, escolhidos, mapa) : [];
  // As células de número que o servidor não leu, das linhas marcadas e das colunas que vão entrar (EST-R1-89): o aviso diz qual
  // célula, ANTES do "Importar" — antes ela ia vazia, calada.
  const trazendo = {
    minimo: trazerMinimo && !!previa?.colunas.minimo,
    custo: trazerCusto && !!previa?.colunas.custo,
    quantidade: trazerSaldo && !!previa?.colunas.quantidade,
  };
  const naoLidos = numerosNaoLidos(escolhidos, trazendo);
  const avisoNaoLidos = naoLidos.length ? (
    <p role="alert" className="rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2">
      {avisoDosNumerosNaoLidos(naoLidos)}
    </p>
  ) : null;
  const alternar = (linha: number) =>
    setMarcados((s) => {
      const n = new Set(s);
      if (n.has(linha)) n.delete(linha);
      else n.add(linha);
      return n;
    });
  const marcarParecidos = (marcar: boolean) =>
    setMarcados((s) => {
      const n = new Set(s);
      for (const l of importaveis) {
        if (situacaoDe(l) !== 'parecido') continue;
        if (marcar) n.add(l.linha);
        else n.delete(l.linha);
      }
      return n;
    });

  async function importar() {
    if (!previa || enviando || !escolhidos.length) return;
    setErro('');
    setEnviando(true);
    try {
      const r: any = await api.importarProdutos({
        arquivo: previa.arquivo,
        itens: escolhidos.map((l) => ({
          nome: padronizar ? l.nomeFormatado : l.nome,
          nomeComercial: l.nomeComercial || undefined,
          marcas: l.marcas?.length ? l.marcas : undefined,
          unidadeMedida: mapa[l.unidadeArquivo],
          categoria: l.categoria || undefined,
          estoqueMinimo: trazerMinimo ? (l.estoqueMinimo ?? undefined) : undefined,
          custo: trazerCusto ? (l.custo ?? undefined) : undefined,
          quantidade: trazerSaldo ? (l.quantidade ?? undefined) : undefined,
        })),
      });
      // O aviso diz a PLANILHA (EST-R4-08): a resposta pode chegar com o diálogo fechado e outra importação aberta.
      toast.success(avisoDaImportacao(previa.arquivo, r));
      aoImportar();
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Erro ao importar';
      // Com o diálogo já fechado, o erro não teria onde aparecer: vira aviso, com o nome da planilha.
      if (!montado.current) toast.error(`Planilha "${previa.arquivo || 'sem nome'}": ${msg}`);
      setErro(msg);
      setEnviando(false);
    }
  }

  const r = previa?.resumo;
  // As contagens do resumo e dos filtros pela seleção DE AGORA (EST-R2-14, rodada 4) — a mesma régua da tabela; o resumo da
  // prévia só dá o total e as linhas sem nome.
  const conta = contarNaSelecao(previa?.linhas ?? [], marcados);
  const visiveis = (previa?.linhas ?? []).filter((l) => ver === 'todos' || situacaoDe(l) === ver);
  const FILTROS: { v: 'todos' | Situacao; rotulo: string; n: number }[] = r
    ? [
        { v: 'todos', rotulo: 'Todos', n: r.total },
        { v: 'novo', rotulo: 'Novos', n: conta.novos },
        { v: 'parecido', rotulo: 'Parecidos', n: conta.parecidos },
        { v: 'igual', rotulo: 'Já existem', n: conta.iguais },
        // O filtro escolhido não some quando a contagem dele zera (a lista vazia diz o porquê pelo próprio filtro).
        ...(conta.repetidos || ver === 'repetido' ? [{ v: 'repetido' as const, rotulo: 'Repetidos no arquivo', n: conta.repetidos }] : []),
      ]
    : [];

  return (
    <Dialogo
      titulo="Importar produtos"
      largura="lg"
      aoFechar={aoFechar}
      fecharNoFundo={false}
      rodape={
        passo === 1 ? (
          <Button type="button" variant="outline" onClick={aoFechar}>Cancelar</Button>
        ) : passo === 2 ? (
          <>
            <Button type="button" variant="outline" onClick={() => { setPasso(1); setErro(''); }}>← Voltar</Button>
            <Button key="conferir" type="button" disabled={semUnidade.length > 0} onClick={() => setPasso(3)}>Conferir →</Button>
          </>
        ) : (
          <>
            <Button type="button" variant="outline" onClick={() => { setPasso(2); setErro(''); }} disabled={enviando}>← Voltar</Button>
            <Button key="importar" type="button" disabled={enviando || !escolhidos.length || semUnidade.length > 0} onClick={importar}>
              {enviando ? 'Importando…' : `Importar ${escolhidos.length} produto(s)`}
            </Button>
          </>
        )
      }
    >
      <div className="space-y-4 text-sm">
        <ol ref={topo} tabIndex={-1} className="flex flex-wrap gap-2 outline-none" aria-label="Passos da importação">
          {PASSOS.map((p, i) => (
            <li key={p} aria-current={passo === i + 1 ? 'step' : undefined}
              className={`rounded-full border px-3 py-1 text-sm font-semibold ${passo === i + 1 ? 'border-foreground bg-foreground text-background' : `border-input ${texto2}`}`}>
              {i + 1} · {p}
            </li>
          ))}
        </ol>

        {passo === 1 && (
          <>
            <p>
              Escolha a planilha com os seus produtos. Aceita <b>Excel (.xlsx)</b> e <b>CSV</b>. O Regem reconhece o relatório de
              estoque do Alô Chefia e a exportação do próprio Regem; em outra planilha, basta a primeira linha ter os títulos
              (Produto, Nome comercial, Marcas, Unidade, Categoria, Estoque mínimo…).
            </p>
            <div className="space-y-1">
              <Label htmlFor="imp-arquivo">Arquivo</Label>
              <input id="imp-arquivo" data-foco-inicial type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                disabled={lendo} onChange={(e) => lerArquivo(e.target.files?.[0])}
                className="block min-h-11 w-full rounded-md border border-input bg-card px-3 py-2 text-sm file:mr-3 file:rounded file:border-0 file:bg-secondary file:px-3 file:py-1 file:font-semibold" />
            </div>
            {lendo && <p className={texto2} role="status">Lendo a planilha…</p>}
            <p className="rounded-md border-l-4 border-info bg-info/10 px-3 py-2">
              Nada é gravado antes da conferência do passo 3. Produto que já existe no Regem não é importado de novo.
            </p>
          </>
        )}

        {passo === 2 && previa && r && (
          <>
            <p>
              <b>{previa.arquivo || 'Planilha'}</b> — reconhecida como <b>{FORMATO[previa.formato]}</b>: {r.total} produto(s)
              {r.semNome ? ` (${r.semNome} linha(s) sem nome ficaram de fora)` : ''}.
            </p>
            <div>
              <p className="mb-1.5 font-semibold">Unidades do arquivo → unidade do Regem</p>
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full border-collapse">
                  <caption className="sr-only">Unidades encontradas no arquivo e a unidade do Regem de cada uma</caption>
                  <thead>
                    <tr className={`border-b border-border bg-secondary text-left text-xs uppercase tracking-wide ${texto2}`}>
                      <th scope="col" className="px-3 py-2">No arquivo</th>
                      <th scope="col" className="px-3 py-2">Produtos</th>
                      <th scope="col" className="px-3 py-2">Vira</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previa.unidades.map((u) => (
                      <tr key={u.noArquivo} className="border-b border-border last:border-b-0">
                        <td className="px-3 py-1.5 font-mono">{u.noArquivo || '(sem unidade)'}</td>
                        <td className="px-3 py-1.5 font-mono">{u.produtos}</td>
                        <td className="px-3 py-1.5">
                          <Select value={mapa[u.noArquivo] ?? ''} onChange={(e) => setMapa((m) => ({ ...m, [u.noArquivo]: e.target.value }))}
                            aria-label={`Unidade do Regem para ${u.noArquivo || 'produtos sem unidade'}`}
                            className={mapa[u.noArquivo] || !unidadesEscolhidas.has(u.noArquivo) ? '' : 'border-destructive'}>
                            <option value="">— escolha —</option>
                            {unidades.map((x) => <option key={x} value={x}>{x}</option>)}
                          </Select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {semUnidade.length > 0 && (
                <p role="alert" className="mt-1.5 font-medium text-destructive">
                  Escolha a unidade de: {semUnidade.map((u) => u.noArquivo || '(sem unidade)').join(', ')}.
                </p>
              )}
            </div>
            <fieldset className="space-y-2">
              <legend className="mb-1 font-semibold">O que trazer</legend>
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={padronizar} onChange={(e) => setPadronizar(e.target.checked)} />
                <span>Padronizar os nomes (primeira letra maiúscula) quando vierem todos em maiúsculas ou minúsculas</span>
              </label>
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={trazerMinimo && !!previa.colunas.minimo} disabled={!previa.colunas.minimo} onChange={(e) => setTrazerMinimo(e.target.checked)} />
                <span>Estoque mínimo{previa.colunas.minimo ? ` (coluna "${previa.colunas.minimo}")` : ' — a planilha não tem essa coluna'}</span>
              </label>
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={trazerCusto && !!previa.colunas.custo} disabled={!previa.colunas.custo} onChange={(e) => setTrazerCusto(e.target.checked)} />
                <span>Custo{previa.colunas.custo ? ` (coluna "${previa.colunas.custo}")` : ' — a planilha não tem essa coluna'}</span>
              </label>
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={trazerSaldo && !!previa.colunas.quantidade} disabled={!previa.colunas.quantidade} onChange={(e) => setTrazerSaldo(e.target.checked)} />
                <span>
                  Quantidade em estoque como saldo inicial{previa.colunas.quantidade ? ` (coluna "${previa.colunas.quantidade}")` : ' — a planilha não tem essa coluna'}
                  <span className={`block text-xs ${texto2}`}>Entra como ajuste de estoque na loja em uso. Deixe desmarcado para começar do zero e fazer a contagem depois.</span>
                </span>
              </label>
            </fieldset>
            {avisoNaoLidos}
            <p className={texto2}>
              {categoriasCriadas.length
                ? `Categorias que serão criadas (${categoriasCriadas.length}): ${categoriasCriadas.join(', ')}. `
                : 'Nenhuma categoria nova. '}
              {/* Só a coluna "Categorias" (uma lista, como no Alô Chefia) fica com a primeira; a "Categoria" do Regem entra inteira
                  (EST-R1-28). Servidor antigo não manda o campo: cortava sempre. */}
              {previa.categoriaEmLista !== false ? 'Quando o produto tem mais de uma categoria na planilha, o Regem usa a primeira.' : ''}
            </p>
            {/* O que entra e o que fica de fora (decisão do dono, rodada 2 da auditoria do Estoque — a recomendada): a exportação
                do Regem traz fornecedores, setores e conversões, que a importação NÃO restaura. */}
            <p className={texto2}>
              Colunas que entram: {Object.values(previa.colunas).filter(Boolean).map((c) => `"${c}"`).join(', ')}.{' '}
              {previa.colunasIgnoradas
                ? previa.colunasIgnoradas.length
                  ? `Ficam de fora: ${previa.colunasIgnoradas.map((c) => `"${c}"`).join(', ')}.`
                  : 'Nenhuma coluna fica de fora.'
                : 'As colunas que o Regem não usa (como ID) ficam de fora.'}
            </p>
            {(previa.colunas.comercial || previa.colunas.marcas) && (
              <p className={texto2}>
                A planilha também traz{' '}
                {[
                  previa.colunas.comercial ? `o nome comercial (coluna "${previa.colunas.comercial}")` : '',
                  previa.colunas.marcas ? `as marcas (coluna "${previa.colunas.marcas}", separadas por ponto e vírgula)` : '',
                ].filter(Boolean).join(' e ')}
                . Eles entram junto com o produto.
              </p>
            )}
          </>
        )}

        {passo === 3 && previa && r && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-full px-2.5 py-0.5 font-bold ${SELO.novo.cls}`}>{conta.novos} novo(s)</span>
              <span className={`rounded-full px-2.5 py-0.5 font-bold ${SELO.parecido.cls}`}>{conta.parecidos} parecido(s) — você decide</span>
              <span className={`rounded-full px-2.5 py-0.5 font-bold ${SELO.igual.cls}`}>{conta.iguais + conta.repetidos} já existe(m) — fica(m) de fora</span>
            </div>
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Mostrar">
              {FILTROS.map((f) => (
                <button key={f.v} type="button" aria-pressed={ver === f.v} onClick={() => setVer(f.v)}
                  className={`min-h-10 rounded-md border px-3 text-sm font-semibold ${ver === f.v ? 'border-foreground bg-foreground text-background' : `border-input bg-card ${texto2} hover:text-foreground`}`}>
                  {f.rotulo} <span className="font-mono">{f.n}</span>
                </button>
              ))}
              {conta.parecidos > 0 && (
                <>
                  <Button type="button" variant="outline" size="sm" onClick={() => marcarParecidos(true)}>Marcar os parecidos</Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => marcarParecidos(false)}>Desmarcar os parecidos</Button>
                </>
              )}
            </div>
            {avisoNaoLidos}
            <CaixaDaConferencia>
              {(empilhada) => (
              <table className={`w-full border-collapse ${empilhada ? '' : 'min-w-[640px]'}`}>
                <caption className="sr-only">Conferência dos produtos do arquivo</caption>
                <thead className="sticky top-0">
                  <tr className={`border-b border-border bg-secondary text-left text-xs uppercase tracking-wide ${texto2}`}>
                    <th scope="col" className="px-3 py-2">Importar</th>
                    <th scope="col" className="px-3 py-2">Produto no arquivo</th>
                    {!empilhada && (
                      <>
                        <th scope="col" className="px-3 py-2">Unidade</th>
                        <th scope="col" className="px-3 py-2">Categoria</th>
                        <th scope="col" className="px-3 py-2">Situação</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {visiveis.map((l) => {
                    const sit = situacaoDe(l);
                    const pode = sit === 'novo' || sit === 'parecido';
                    const nome = padronizar ? l.nomeFormatado : l.nome;
                    const situacao = (
                      <>
                        <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${SELO[sit].cls}`}>{SELO[sit].rotulo}</span>
                        {sit === 'repetido' && bloqueadaPor(l) != null && (
                          <span className={`block text-xs ${texto2}`}>a linha {bloqueadaPor(l)} tem o mesmo nome — desmarque-a para importar esta</span>
                        )}
                        {l.existente && (
                          <span className={`block text-xs ${texto2}`}>
                            no Regem: {l.existente.nome}
                            {l.existente.pelo === 'comercial' && l.existente.nomeComercial ? ` (nome comercial: ${l.existente.nomeComercial})` : ''}
                          </span>
                        )}
                      </>
                    );
                    return (
                      <tr key={l.linha} className="border-b border-border last:border-b-0">
                        <td className="px-3 py-1.5">
                          <input type="checkbox" className="h-5 w-5 accent-primary" aria-label={`Importar ${nome}`}
                            checked={pode && marcados.has(l.linha)} disabled={!pode} onChange={() => alternar(l.linha)} />
                        </td>
                        <td className="px-3 py-1.5">
                          <span className="font-semibold">{nome}</span>
                          {(l.nomeComercial || !!l.marcas?.length) && (
                            <span className={`block break-words text-xs ${texto2}`}>
                              {[l.nomeComercial ? `Na compra: ${l.nomeComercial}` : '', l.marcas?.length ? `${l.marcas.length === 1 ? 'Marca' : 'Marcas'}: ${l.marcas.join('; ')}` : ''].filter(Boolean).join(' · ')}
                            </span>
                          )}
                          {/* A célula de número que não foi lida (EST-R1-89), na própria linha — só das colunas que vão entrar. */}
                          {(l.naoLidos ?? []).filter((c) => trazendo[c.campo]).map((c) => (
                            <span key={c.campo} className="block break-words text-xs font-medium text-foreground">
                              ⚠ {c.coluna}: &quot;{c.valor}&quot; não é número — entra vazio
                            </span>
                          ))}
                          {/* Sem espaço para as colunas, o que seriam as outras colunas vem aqui embaixo. */}
                          {empilhada && (
                            <>
                              <span className={`block text-xs ${texto2}`}>{mapa[l.unidadeArquivo]}{l.categoria ? ` · ${l.categoria}` : ''}</span>
                              <span className="mt-1 block">{situacao}</span>
                            </>
                          )}
                        </td>
                        {!empilhada && (
                          <>
                            <td className="px-3 py-1.5">{mapa[l.unidadeArquivo]}</td>
                            <td className={`px-3 py-1.5 ${texto2}`}>{l.categoria || '—'}</td>
                            <td className="px-3 py-1.5">{situacao}</td>
                          </>
                        )}
                      </tr>
                    );
                  })}
                  {visiveis.length === 0 && (
                    <tr><td colSpan={empilhada ? 2 : 5} className={`px-3 py-6 text-center ${texto2}`}>Nenhum produto nesta situação.</td></tr>
                  )}
                </tbody>
              </table>
              )}
            </CaixaDaConferencia>
            <p className={texto2} role="status" aria-live="polite">
              {escolhidos.length} de {importaveis.length} marcado(s) para importar. Os parecidos vêm desmarcados: marque só os que forem produtos diferentes dos que você já tem.
            </p>
          </>
        )}

        {erro && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 font-medium text-destructive">{erro}</p>}
      </div>
    </Dialogo>
  );
}

/**
 * A caixa da conferência (passo 3). Nunca rola para o lado (V45): a tabela vai em colunas quando cabe no espaço do DIÁLOGO e
 * empilhada (as outras colunas descem para a célula do produto) quando não cabe. Pela largura da tela (`sm:`) ela rolava de
 * 640 a ~704 px — 640 px de tabela no diálogo de 576 (celular deitado). É uma peça à parte porque monta junto com o passo
 * 3: o `useModoDaLista` passa a observar o tamanho dela desde o começo (girar o celular decide de novo).
 */
function CaixaDaConferencia({ children }: { children: (empilhada: boolean) => React.ReactNode }) {
  const { caixa, modo } = useModoDaLista('importar:conferencia');
  return (
    <div ref={caixa} className="max-h-[46vh] overflow-auto rounded-lg border border-border">
      {children(modo === 2)}
    </div>
  );
}
