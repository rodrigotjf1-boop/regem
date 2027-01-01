'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Download } from 'lucide-react';
import { api, getCategoria, getToken } from '@/lib/api';
import { baixarCsv } from '@/lib/csv';
import { toast } from '@/lib/toast';
import {
  RETIRADAS_POR_VEZ, RETIRADAS_POR_VEZ_NO_CSV, SITUACOES_DAS_RETIRADAS, juntarRetiradas, lerTodasAsRetiradas, opcoesDeQuemRetirou,
  paginaDasRetiradas, parametrosDasRetiradas, type PaginaDasRetiradas,
} from '@/lib/retiradas';
import { Shell } from '@/components/app-shell/shell';
import { Button } from '@/components/ui/button';
import { SkeletonList } from '@/components/ui/skeleton';
import {
  FiltroBusca, FiltroSelect, Filtros, ListaDados, Selo, Situacoes, TituloLista, Vazio, distintos, semAcento, texto2, type Situacao,
} from '@/components/ui/lista';
import { BarraPeriodo, usePeriodo } from '@/components/relatorios/periodo';
import { useEscopoDeLoja } from '@/components/relatorios/escopo';
import { AvisoDeLimite, ErroDeLeitura } from '@/components/relatorios/pecas';
import { SecaoDoCaixa } from '@/components/camera-e-foto/secao-do-caixa';
import { useParteDoCaixa } from '@/components/camera-e-foto/use-parte-do-caixa';
import { Partes } from '@/components/ui/partes';

/* eslint-disable @typescript-eslint/no-explicit-any */

// CANCELAMENTOS DE ITENS — os itens retirados de comandas de mesa depois de lançados, com quem
// retirou e a justificativa. Mockup `mockups/regem-relatorios.html` (aprovado em 07/10/2026).
// A lista vem de `GET /vendas/remocoes` (presidente, gerente e supervisão, permissão
// "Cancelamentos"): são os registros da auditoria, que guardam o item, quem e a justificativa —
// NÃO a mesa, a quantidade nem o valor. A loja é a da comanda de onde o item saiu.
//
// A LISTA INTEIRA (REL-R1-19 da auditoria de Relatórios, 07/12/2026): a rota devolvia só as 300 mais recentes e a busca, as
// contagens e o CSV olhavam só essas — a retirada 301 não se achava. Agora a busca, a situação e quem retirou vão ao SERVIDOR, que
// devolve a página, o total e as contagens; "Mostrar mais" traz as seguintes e o CSV lê todas as páginas com os mesmos filtros
// (`lib/retiradas.ts`). O servidor da loja de versão anterior manda a lista de sempre — aí a tela filtra e conta aqui, como antes.
//
// CAIXA E CÂMERA (31/12/2026, protótipo `mockups/regem-camera-e-foto.html`, OL-1): a segunda parte, só do presidente e só com o recurso ligado.
// Sem ela, a tela é a de sempre, sem a faixa de partes.

const LIMITE_ANTIGO = 300;
const ID_TITULO = 'itens-titulo';
const quando = (iso: unknown) =>
  iso ? new Date(String(iso)).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
const SITUACOES: Situacao<any>[] = [
  { rotulo: 'Sem justificativa', filtro: (r) => !String(r.justificativa ?? '').trim(), tom: 'aviso' },
  { rotulo: 'Com justificativa', filtro: (r) => !!String(r.justificativa ?? '').trim() },
];
const linhaDoCsv = (r: any) => ({ quando: quando(r.data), item: r.descricao ?? '', 'quem retirou': r.ator ?? '', justificativa: r.justificativa ?? '' });
type PaginaVista = Omit<PaginaDasRetiradas, 'itens'>;

export default function CancelamentosDeItensPage() {
  const router = useRouter();
  const periodo = usePeriodo('30');
  const loja = useEscopoDeLoja();
  const doCaixa = useParteDoCaixa();
  const [rows, setRows] = useState<any[] | null>(null);
  // `pagina` null = servidor antigo (a lista de sempre, filtrada aqui).
  const [pagina, setPagina] = useState<PaginaVista | null>(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(false);
  const [lendoMais, setLendoMais] = useState(false);
  const [exportando, setExportando] = useState(false);
  const [atualizadoEm, setAtualizadoEm] = useState<Date | null>(null);
  const [busca, setBusca] = useState('');
  const [buscaFirme, setBuscaFirme] = useState('');
  const [sit, setSit] = useState(-1);
  const [quem, setQuem] = useState('');
  const leitura = useRef(0); // só a leitura mais nova vale (V64)
  useEffect(() => {
    const t = setTimeout(() => setBuscaFirme(busca.trim()), 300);
    return () => clearTimeout(t);
  }, [busca]);

  const { de, ate, pronto } = periodo;
  const consulta = useCallback(
    (apos?: string, limite = RETIRADAS_POR_VEZ) =>
      parametrosDasRetiradas({ busca: buscaFirme, situacao: sit >= 0 ? SITUACOES_DAS_RETIRADAS[sit] : undefined, operador: quem || undefined, apos, limite }),
    [buscaFirme, sit, quem],
  );
  const carregar = useCallback(async () => {
    if (!pronto) return;
    const n = ++leitura.current;
    setCarregando(true);
    try {
      const r: any = await api.remocoesItens(de, ate, loja.total, consulta());
      if (n !== leitura.current) return; // outro período, busca ou filtro já pediu uma leitura mais nova
      const p = paginaDasRetiradas(r);
      if (p) {
        setRows(p.itens);
        setPagina({ total: p.total, filtrados: p.filtrados, contagens: p.contagens, operadores: p.operadores, proxima: p.proxima });
      } else {
        setRows(Array.isArray(r) ? r : []);
        setPagina(null);
      }
      setErro('');
      setAtualizadoEm(new Date());
    } catch (e) {
      // A lista que estava na tela fica (ou nenhuma, na 1ª leitura): "não li" ≠ "vazio" (V37).
      if (n === leitura.current) setErro(e instanceof Error ? e.message : 'Tente de novo em instantes.');
    } finally {
      if (n === leitura.current) setCarregando(false);
    }
  }, [de, ate, pronto, loja.total, consulta]);

  useEffect(() => {
    if (!getToken()) {
      router.replace('/entrar');
      return;
    }
    // Só a gestão vê (o servidor também barra, com a permissão "Cancelamentos").
    if (!['presidente', 'gerente', 'supervisao'].includes(getCategoria() ?? '')) {
      router.replace('/meu-dia');
      return;
    }
    void carregar();
  }, [router, carregar]);

  async function verMais() {
    if (!pagina?.proxima || lendoMais) return;
    const n = leitura.current;
    setLendoMais(true);
    try {
      const p = paginaDasRetiradas(await api.remocoesItens(de, ate, loja.total, consulta(pagina.proxima)));
      if (!p || n !== leitura.current) return; // a lista foi relida no meio: esta página não emenda na nova
      setRows((atual) => juntarRetiradas((atual ?? []) as { id: string }[], p.itens));
      setPagina({ total: p.total, filtrados: p.filtrados, contagens: p.contagens, operadores: p.operadores, proxima: p.proxima });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não consegui ler mais retiradas. Tente de novo.');
    } finally {
      setLendoMais(false);
    }
  }

  const doServidor = pagina !== null;
  const todos = rows ?? [];
  const b = semAcento(busca);
  // Com o servidor novo a lista já vem buscada e filtrada; com o antigo, a busca, quem retirou e a situação são daqui.
  const base = doServidor
    ? todos
    : todos.filter((r) => (!b || semAcento(`${r.descricao ?? ''} ${r.ator ?? ''} ${r.justificativa ?? ''}`).includes(b)) && (!quem || r.ator === quem));
  const linhas = doServidor || sit < 0 ? base : base.filter(SITUACOES[sit].filtro);
  const total = pagina ? pagina.total : todos.length;
  const mostrando = pagina ? pagina.filtrados : linhas.length;
  const filtrando = !!(busca.trim() || quem || sit >= 0);
  const limpar = () => { setBusca(''); setBuscaFirme(''); setQuem(''); setSit(-1); };

  async function exportar() {
    if (!doServidor) {
      baixarCsv('itens-retirados', linhas.map(linhaDoCsv));
      return;
    }
    if (exportando) return;
    setExportando(true);
    try {
      // O arquivo leva TODAS as retiradas com os filtros da tela, não só a página que está aqui.
      const r = await lerTodasAsRetiradas((apos) => api.remocoesItens(de, ate, loja.total, consulta(apos ?? undefined, RETIRADAS_POR_VEZ_NO_CSV)));
      const itens = r ? r.itens : linhas;
      if (!itens.length) {
        toast.info('Nenhuma retirada para exportar com estes filtros.');
        return;
      }
      baixarCsv('itens-retirados', itens.map(linhaDoCsv));
      if (r && !r.completo) toast.info(`O arquivo saiu com ${itens.length} de ${r.filtrados} retiradas. Escolha um período menor para o resto.`, 8000);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não consegui montar o arquivo. Tente de novo.');
    } finally {
      setExportando(false);
    }
  }

  const partes = doCaixa.existe && (
    <Partes
      partes={[{ key: 'itens', label: 'Itens retirados' }, { key: 'caixa', label: 'Caixa e câmera' }]}
      ativa={doCaixa.aberta ? 'caixa' : 'itens'}
      aoEscolher={(p) => doCaixa.abrir(p === 'caixa')}
      rotulo="Partes de Cancelamentos de itens"
    />
  );
  if (doCaixa.aberta)
    return (
      <Shell eyebrow="Cancelamentos de itens" title="Caixa e câmera">
        <div className="space-y-4">
          {partes}
          <SecaoDoCaixa />
        </div>
      </Shell>
    );

  return (
    <Shell eyebrow="Relatórios" title="Cancelamentos de itens">
      <div className="space-y-4">
        {partes}
        <p className={`text-sm ${texto2}`}>Itens retirados de comandas de mesa depois de lançados, com quem retirou e a justificativa.</p>
        <BarraPeriodo periodo={periodo} escopo={loja.texto} total={loja.opcao} atualizadoEm={atualizadoEm} carregando={carregando} aoAtualizar={() => void carregar()} />

        {erro && rows === null ? (
          <ErroDeLeitura oQue="os itens retirados" motivo={erro} aoTentar={() => void carregar()} ocupado={carregando} />
        ) : rows === null ? (
          <SkeletonList rows={4} />
        ) : (
          <section className="space-y-3" aria-labelledby={ID_TITULO}>
            <TituloLista id={ID_TITULO} titulo="Itens retirados" total={total} mostrando={mostrando} um="item retirado" varios="itens retirados">
              {mostrando > 0 && (
                <Button type="button" variant="outline" onClick={() => void exportar()} disabled={exportando}>
                  <Download className="h-4 w-4" aria-hidden="true" /> {exportando ? 'Montando o arquivo…' : 'Exportar CSV'}
                </Button>
              )}
            </TituloLista>
            {erro && (
              <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1">Não consegui atualizar a lista ({erro}) — mostrando a última leitura.</span>
                <Button type="button" variant="outline" size="sm" onClick={() => void carregar()} disabled={carregando}>{carregando ? 'Tentando…' : 'Tentar de novo'}</Button>
              </div>
            )}
            {!doServidor && <AvisoDeLimite linhas={todos.length} limite={LIMITE_ANTIGO} oQue="as retiradas" />}
            <Situacoes
              base={base}
              opcoes={SITUACOES}
              valor={sit}
              aoMudar={setSit}
              contagens={pagina ? { todas: pagina.contagens.todas, porOpcao: [pagina.contagens.semJustificativa, pagina.contagens.comJustificativa] } : undefined}
            />
            <Filtros>
              <FiltroBusca id="itens-busca" valor={busca} aoMudar={setBusca} placeholder="Item, quem retirou ou justificativa" />
              <FiltroSelect
                id="itens-quem"
                rotulo="Quem retirou"
                todos="Todos"
                opcoes={pagina ? opcoesDeQuemRetirou(pagina.operadores) : distintos(todos, (r) => r.ator)}
                valor={quem}
                aoMudar={setQuem}
              />
            </Filtros>

            {total === 0 ? (
              <Vazio>Nenhum item retirado neste período. Um item aparece aqui quando é tirado de uma comanda de mesa depois de lançado.</Vazio>
            ) : linhas.length === 0 ? (
              <Vazio aoLimpar={limpar} />
            ) : (
              <ListaDados
                legenda="Itens retirados de comandas de mesa"
                linhas={linhas}
                chave={(r) => r.id}
                nome={(r) => r.descricao ?? 'item'}
                colunas={[
                  { titulo: 'Item', celula: (r) => <span className="break-words font-bold">{r.descricao ?? '—'}</span> },
                  { titulo: 'Quando', celula: (r) => <span className="whitespace-nowrap font-mono">{quando(r.data)}</span> },
                  { titulo: 'Quem retirou', celula: (r) => r.ator ?? '—' },
                  { titulo: 'Justificativa', celula: (r) => (String(r.justificativa ?? '').trim() ? <span className="break-words">{r.justificativa}</span> : <Selo tom="aviso">sem justificativa</Selo>) },
                ]}
              />
            )}
            {pagina?.proxima && linhas.length > 0 && (
              <div className={`flex flex-wrap items-center gap-3 text-sm ${texto2}`}>
                <span>Mostrando {linhas.length} de {pagina.filtrados}</span>
                <Button type="button" variant="outline" onClick={() => void verMais()} disabled={lendoMais}>
                  {lendoMais ? 'Lendo…' : `Mostrar mais ${Math.min(RETIRADAS_POR_VEZ, Math.max(1, pagina.filtrados - linhas.length))}`}
                </Button>
              </div>
            )}
            {filtrando && linhas.length > 0 && (
              <p><Button type="button" variant="outline" size="sm" onClick={limpar}>Limpar filtros</Button></p>
            )}
          </section>
        )}
      </div>
    </Shell>
  );
}
