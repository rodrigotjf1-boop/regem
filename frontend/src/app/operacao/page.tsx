'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, FileText } from 'lucide-react';
import { api, getCategoria, getToken, podeVerFinanceiro } from '@/lib/api';
import {
  ajusteGravado,
  ajusteNaoLido,
  avisoDasLeituras,
  listaNaoLida,
  proximaLista,
  proximoAjuste,
  type AjusteLido,
  type ListaLida,
} from '@/lib/lista-lida';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { lerComprasDisponiveis } from '@/lib/api-compras-prontas';
import { irParaALojaDoEndereco } from '@/lib/loja-do-endereco';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SkeletonList } from '@/components/ui/skeleton';
import { AbasEstoque, ehAbaEstoque, veAsNotas, veOsPrecos, type AbaEstoque } from '@/components/estoque/abas-estoque';
import { NotasCompraSecao } from '@/components/estoque/notas-compra-secao';
import { EmptyState } from '@/components/ui/empty-state';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { ProdutosSecao } from '@/components/estoque/produtos-secao';
import { PainelSecao } from '@/components/estoque/painel-secao';
import { ContagemSecao } from '@/components/estoque/contagem-secao';
import { ComprasSecao } from '@/components/estoque/compras-secao';
import { PrecosSecao } from '@/components/estoque/precos-secao';
import { EtiquetasSecao } from '@/components/estoque/etiquetas-secao';
import { RecebimentoEmPartes } from '@/components/estoque/recebimento-em-partes';
import { ValidadesSecao } from '@/components/estoque/validades-secao';
import { ValidadesERecolhidos } from '@/components/seguranca-alimentos/validades-e-recolhidos';
import { DesperdicioComOLixo } from '@/components/lixo/desperdicio-com-o-lixo';
import { VistoriasSecao } from '@/components/estoque/vistorias-secao';
import { Shell } from '@/components/app-shell/shell';
import { toast } from '@/lib/toast';

/* eslint-disable @typescript-eslint/no-explicit-any */
// As abas que vivem nesta rota. "Fichas técnicas" é aba do Estoque, mas mora em `/fichas`.
type Secao = Exclude<AbaEstoque, 'fichas'>;

export default function EstoquePage() {
  const router = useRouter();
  const [secao, setSecao] = useState<Secao>('painel');
  // Lote escolhido em Validades para virar etiqueta: a aba Etiquetas abre a gaveta com ele.
  const [gerarPara, setGerarPara] = useState<string | null>(null);
  const esquecerGerarPara = useCallback(() => setGerarPara(null), []);
  // Cada leitura com o seu estado (EST-R1-45, auditoria do Estoque, prompt único — V37): a falha passageira guarda a ÚLTIMA lista
  // boa e a página diz qual leitura falhou; só a leitura que deu certo e veio vazia mostra "Nenhum produto cadastrado". Antes, um
  // 503 só nos produtos (categorias e fornecedores ok) trocava a lista com o "Queijo" por vazia, sem aviso.
  const [itensLidos, setItensLidos] = useState<ListaLida<any>>(listaNaoLida);
  const [categoriasLidas, setCategoriasLidas] = useState<ListaLida<any>>(listaNaoLida);
  const [fornecedoresLidos, setFornecedoresLidos] = useState<ListaLida<any>>(listaNaoLida);
  const itens = itensLidos.linhas;
  const categorias = categoriasLidas.linhas;
  const fornecedores = fornecedoresLidos.linhas;
  const [pronto, setPronto] = useState(false);
  // Várias abas recarregam depois de uma ação: só a leitura mais nova pinta (V64).
  const lerListas = useRef(soAMaisNova()).current;

  // O que VÁRIAS abas usam: produtos, categorias e fornecedores. As listas de cada aba
  // (recebimentos, lotes, desperdícios, vistorias…) cada seção carrega a sua, com o período.
  const reload = useCallback(async () => {
    // allSettled, NÃO all: o perfil de supervisão não tem permissão em tudo. Com
    // `Promise.all`, um único 403 (ex.: /fornecedores) rejeitava tudo e a tela inteira
    // ficava VAZIA — o operador achava que não havia estoque cadastrado. A recusa (403/404) segue silenciosa (`proximaLista`).
    await lerListas(
      () => Promise.allSettled([api.get('/estoque/itens'), api.estoqueCategorias(), api.fornecedores()]),
      (r) => {
        setItensLidos((a) => proximaLista(a, r[0]));
        setCategoriasLidas((a) => proximaLista(a, r[1]));
        setFornecedoresLidos((a) => proximaLista(a, r[2]));
      },
      undefined,
      () => setPronto(true),
    );
  }, [lerListas]);
  const avisoDaLeitura = avisoDasLeituras([
    { nome: 'os produtos', lista: itensLidos },
    { nome: 'as categorias', lista: categoriasLidas },
    { nome: 'os fornecedores', lista: fornecedoresLidos },
  ]);

  // Pausar automaticamente o item no cardápio ao esgotar o estoque (config global).
  // Só o valor CONFIRMADO pelo servidor aparece (EST-R1-46, variante — auditoria do Estoque R1b, V37): o interruptor nascia "ligado"
  // e a falha ao ler o ajuste deixava assim — a tela dizia "ligado" sem o servidor ter dito. Agora, lendo: "Lendo…"; falhou: "Não
  // consegui ler esta configuração agora" com "Tentar de novo"; recusado (o perfil não vê o ajuste): o cartão não aparece.
  const [pausaLida, setPausaLida] = useState<AjusteLido>(ajusteNaoLido);
  const autoPausa = pausaLida.valor;
  const setAutoPausa = (v: boolean) => setPausaLida(ajusteGravado(v));
  // Só a leitura mais nova pinta, e a GRAVAÇÃO descarta a que ainda está no caminho (EST-R1-46, auditoria do Estoque, prompt único
  // — V64): com a leitura inicial (ligada) em andamento, desligar e a gravação terminar, a resposta antiga chegava depois e a tela
  // voltava a "ligado" com o servidor desligado. O interruptor trava enquanto grava e mostra o que o servidor gravou.
  const lerPausa = useRef(soAMaisNova()).current;
  const [salvandoPausa, setSalvandoPausa] = useState(false);
  const lerAutoPausa = useCallback(() => {
    setPausaLida(ajusteNaoLido());
    void lerPausa(
      () => api.autoPausaCardapio() as Promise<any>,
      (r) => setPausaLida(proximoAjuste({ status: 'fulfilled', value: r })),
      (e) => setPausaLida(proximoAjuste({ status: 'rejected', reason: e })),
    );
  }, [lerPausa]);
  useEffect(() => {
    if (!getToken()) {
      router.replace('/entrar');
      return;
    }
    // O aviso do Mister traz a loja dele: a página recarrega já nela, e lê tudo de uma vez só.
    if (irParaALojaDoEndereco()) return;
    // Quem vem de `/fichas` (ou de um link) chega com a aba na URL: `/operacao?aba=validades`.
    const pedida = new URLSearchParams(window.location.search).get('aba');
    // "Notas de compra" só para quem a porta deixa ler (presidente e gerente); os outros ficam no Painel.
    // "Preços", só depois de o servidor dizer que a parte existe aqui; quem já trocou de aba fica onde está.
    if (pedida === 'precos') {
      if (veOsPrecos()) void lerComprasDisponiveis().then((d) => d && setSecao((s) => (s === 'painel' ? 'precos' : s)));
    } else if (ehAbaEstoque(pedida) && pedida !== 'fichas' && (pedida !== 'notas' || veAsNotas(getCategoria()))) setSecao(pedida);
    reload();
    lerAutoPausa();
  }, [reload, router, lerAutoPausa]);

  if (!pronto) {
    return (
      <Shell eyebrow="Insumos & produção" title="Estoque">
        <div>
          <SkeletonList rows={6} />
        </div>
      </Shell>
    );
  }

  const optCat: { id: string; nome: string }[] = categorias.map((c: any) => ({ id: c.id, nome: c.nome }));
  const optForn: { id: string; nome: string }[] = fornecedores.map((f: any) => ({ id: f.id, nome: f.nome }));

  const verFin = podeVerFinanceiro(); // valor do estoque (R$) conforme permissão do perfil

  return (
    <Shell
      eyebrow="Insumos & produção"
      title="Estoque"
      actions={
        <div className="flex flex-wrap gap-2">
          {/* Fichas técnicas desceu para a linha de seções (entre Produtos e Contagem). */}
          {/* Inteligência de estoque = motor de custo (financeiro) → só presidente/C&O */}
          {verFin && (
            <Button size="sm" variant="outline" onClick={() => router.push('/estoque')}>
              Inteligência <ArrowRight className="h-4 w-4" />
            </Button>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        {/* Config global: pausa automática no cardápio ao esgotar o estoque — só o valor confirmado pelo servidor (EST-R1-46) */}
        {pausaLida.estado !== 'recusada' && (
        <Card className="p-3">
          <label className="flex flex-wrap items-center justify-between gap-3">
            <span className="min-w-0 flex-1 text-sm">
              <span className="font-semibold">Pausar no cardápio ao esgotar o estoque</span>
              <span className="block text-xs text-secondary-foreground">
                Produto com estoque controlado vira &quot;Esgotado&quot; no cardápio quando o insumo acaba; volta sozinho ao repor.
              </span>
            </span>
            {autoPausa === null ? (
              pausaLida.estado === 'erro' ? null : (
                <span className="flex-none text-xs text-secondary-foreground" aria-live="polite">Lendo…</span>
              )
            ) : (
            <input
              type="checkbox"
              className="h-5 w-5 flex-none accent-primary"
              checked={autoPausa}
              disabled={salvandoPausa}
              aria-busy={salvandoPausa}
              onChange={async (e) => {
                const v = e.target.checked;
                lerPausa.invalidar(); // a leitura que saiu antes do clique não pinta mais nada
                setAutoPausa(v);
                setSalvandoPausa(true);
                try {
                  const r: any = await api.setAutoPausaCardapio(v);
                  lerPausa.invalidar();
                  setAutoPausa(typeof r?.ativo === 'boolean' ? r.ativo : v);
                  toast.success('Configuração salva.');
                } catch {
                  setAutoPausa(!v);
                  toast.error('Erro ao salvar.');
                } finally {
                  setSalvandoPausa(false);
                }
              }}
            />
            )}
          </label>
          {pausaLida.estado === 'erro' && (
            <div role="alert" className="mt-2 flex flex-wrap items-center gap-3 rounded-md bg-destructive/10 px-3 py-2 text-sm font-medium">
              <span className="min-w-0 flex-1">Não consegui ler esta configuração agora ({pausaLida.motivo}).</span>
              <Button type="button" size="sm" variant="outline" onClick={() => lerAutoPausa()}>Tentar de novo</Button>
            </div>
          )}
        </Card>
        )}

        <AbasEstoque ativa={secao} aoEscolher={(a) => (a === 'fichas' ? router.push('/fichas') : setSecao(a))} />

        {avisoDaLeitura && (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md bg-destructive/10 px-3 py-2 text-sm font-medium">
            <span className="min-w-0 flex-1">{avisoDaLeitura}</span>
            <Button type="button" size="sm" variant="outline" onClick={() => reload()}>Tentar de novo</Button>
          </div>
        )}

        {/* ---------- PAINEL (E4) ---------- */}
        {secao === 'painel' && <PainelSecao itens={itens} />}

        {/* ---------- PRODUTOS (o cadastro do estoque) ---------- */}
        {secao === 'produtos' && (
          <ProdutosSecao itens={itens} leitura={itensLidos} categorias={optCat} fornecedores={optForn} verFin={verFin} reload={reload} />
        )}

        {/* ---------- CONTAGEM (E2) ---------- */}
        {secao === 'contagem' && <ContagemSecao itens={itens} aoMudarEstoque={reload} />}

        {/* ---------- COMPRAS (E3) ---------- */}
        {secao === 'compras' && (
          <ComprasSecao itens={itens} fornecedores={fornecedores} aoMudarEstoque={reload}
            aoIrPara={(onde) => (onde === 'minimo' ? setSecao('produtos') : router.push(onde === 'ficha' ? '/fichas' : '/cadastros?secao=fornecedor'))} />
        )}

        {/* ---------- PREÇOS (compras prontas) — a aba só aparece com a chave ligada ---------- */}
        {secao === 'precos' && <PrecosSecao />}

        {/* ---------- RECEBIMENTO ---------- */}
        {secao === 'recebimento' && <RecebimentoEmPartes itens={itens} fornecedores={fornecedores} aoMudarEstoque={reload} />}

        {/* ---------- NOTAS DE COMPRA (SEFAZ) — só na nuvem (NS-12) ---------- */}
        {secao === 'notas' &&
          (NO_SERVIDOR_DA_LOJA ? (
            <EmptyState
              icon={<FileText className="h-6 w-6" aria-hidden="true" />}
              title="As notas de compra ficam na nuvem"
              description="A busca na SEFAZ e as respostas saem do Regem na nuvem. Abra esta mesma tela pelo Regem na nuvem."
            />
          ) : (
            <NotasCompraSecao fornecedores={fornecedores} aoMudarEstoque={reload} />
          ))}

        {/* ---------- VALIDADES ---------- */}
        {secao === 'validades' && (
          <ValidadesERecolhidos>
            <ValidadesSecao
              itens={itens}
              aoMudarEstoque={reload}
              aoEtiquetar={(l) => {
                setGerarPara(`lote:${l.id}`);
                setSecao('etiquetas');
              }}
            />
          </ValidadesERecolhidos>
        )}

        {/* ---------- ETIQUETAS DE VALIDADE ---------- */}
        {secao === 'etiquetas' && <EtiquetasSecao gerarPara={gerarPara} aoAbrirGerar={esquecerGerarPara} aoMudarEstoque={reload} />}

        {/* ---------- DESPERDÍCIO ---------- */}
        {secao === 'desperdicio' && <DesperdicioComOLixo itens={itens} aoMudarEstoque={reload} aoIrParaPedidos={() => setSecao('compras')} />}

        {/* ---------- VISTORIAS ---------- */}
        {secao === 'vistorias' && <VistoriasSecao />}
      </div>
    </Shell>
  );
}
