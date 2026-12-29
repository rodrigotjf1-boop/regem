'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ClipboardList, Eye, Pencil, Plus } from 'lucide-react';
import { api, getCategoria, handleApiError, podePerm, podeVerFinanceiro } from '@/lib/api';
import { semFraseInterna } from '@/lib/api-compras-prontas';
import { corpoDaNota, porQueNaoEntra } from '@/lib/destilado';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { RecebimentoForm } from '@/components/recebimento/recebimento-form';
import { abertaAinda, doDocumento, type DiferencaNaLista } from '@/lib/diferencas-da-entrega';
import { mensagemDaConfirmacao, notaParecida, seloDaValidadeNaNota } from '@/lib/recebimento-avulso';
import {
  SITUACOES_DO_RECEBIMENTO, acoesDoRecebimento, linhaDaNota, linhaDoPedido, ordenarRecebimentos, seloDoRecebimento, textoDaDivergencia,
  type LinhaDoRecebimento,
} from '@/lib/recebimento-lista';
import { nomeDeApoio, nomeDeCompra } from '@/lib/produto-compra';
import { ConferirCompra } from './compra-conferir';
import { DestiladosDaNota } from './destilado/destilados-da-nota';
import { faltaODestilado, useEntradaDoDestilado } from './destilado/usar-entrada-do-destilado';
import { GavetaDoDocumento } from './movimentacoes/gaveta-do-documento';
import { GerarListaDoQueFaltou, VerItensDaCompra } from './compra-itens';
import {
  FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, PERIODOS, PERIODO_PADRAO, Selo, Situacoes, TituloLista, Vazio,
  consultaDoPeriodo, dataBr, diasAte, distintos, num, semAcento, texto2, type Acao, type Situacao,
} from '@/components/ui/lista';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Uma linha da aba: um PEDIDO de compra (o que foi pedido na aba Pedidos e está para chegar, ou já
// chegou) ou uma NOTA AVULSA (mercadoria que chegou sem pedido). As duas se conferem aqui. A linha, o selo, as ações e as
// situações saem de `lib/recebimento-lista.ts` (EST-R1-84: "recebido" não é "conferido" — o servidor diz se houve conferência).
type Linha = LinhaDoRecebimento;
const ORIGEM = { pedido: 'Pedido', nota: 'Nota avulsa' } as const;
const SITUACOES: Situacao<Linha>[] = SITUACOES_DO_RECEBIMENTO;
const DIVERGENCIA: Record<string, string> = {
  ok: 'ok', parcial: 'parcial / faltou', nao_veio: 'não veio', danificado: 'danificado', excedente: 'excedente', validade_curta: 'validade curta', item_trocado: 'veio outro produto',
};
const ID_TITULO = 'recebimento-titulo';
export const ID_DO_RECEBIMENTO = ID_TITULO;
const SEM_DIFERENCAS: readonly DiferencaNaLista[] = [];

// Aba Recebimento: TUDO o que chega na loja, numa lista só (decisão do dono, 10/10/2026) — os pedidos
// de compra que aguardam conferência (e os já conferidos no período) e as notas avulsas. O pedido se
// confere aqui, com o marcador e os valores da nota (`compra-conferir.tsx`); a nota avulsa abre na
// gaveta e confirmar pede a confirmação num diálogo (é o passo que entra no estoque e gera a conta).
export function RecebimentoSecao({ itens, fornecedores, aoMudarEstoque, diferencas = SEM_DIFERENCAS, aoVerDiferenca }: {
  itens: any[]; fornecedores: any[]; aoMudarEstoque: () => void;
  /** O que chegou diferente do pedido ou da nota (compras prontas): a linha recebida que tem uma abre a gaveta dela. */
  diferencas?: readonly DiferencaNaLista[];
  aoVerDiferenca?: (id: string) => void;
}) {
  const [lista, setLista] = useState<Linha[] | null>(null);
  const [erro, setErro] = useState('');
  const [periodo, setPeriodo] = useState<string>(PERIODO_PADRAO);
  const [busca, setBusca] = useState('');
  const [sit, setSit] = useState(-1);
  const [fornecedor, setFornecedor] = useState('');
  const [origem, setOrigem] = useState('');
  const [novo, setNovo] = useState(false);
  const [confirmar, setConfirmar] = useState<any>(null);
  const [confirmando, setConfirmando] = useState(false);
  // A bebida destilada da nota que se confirma entra com a chave, as fotos e o lote, ou volta ao vendedor (mig 635).
  const bebida = useEntradaDoDestilado('recebimento', confirmar?.id ?? null);
  const temBebida = bebida.linhas.length > 0;
  const [erroDaBebida, setErroDaBebida] = useState('');
  const [ver, setVer] = useState<any>(null);
  // Pedido aberto para conferir, para ver os itens ou para gerar o pedido do que faltou.
  const [conferindo, setConferindo] = useState<any>(null);
  const [vendoPedido, setVendoPedido] = useState<any>(null);
  const [faltou, setFaltou] = useState<any>(null);
  // O recebimento conferido aberto item a item, para corrigir ou desfazer (M3 das Movimentações do estoque).
  const [corrigindo, setCorrigindo] = useState<{ tipo: 'pedido' | 'nota'; id: string } | null>(null);
  const pedido = useRef(0);
  const verFin = podeVerFinanceiro();

  const carregar = useCallback(async () => {
    const meu = ++pedido.current; // trocar o período depressa: só a última resposta vale
    setErro('');
    // As duas listas são independentes: uma que falhe não esconde a outra (e a falha é dita).
    const [notas, pedidos] = await Promise.allSettled([
      api.get(`/recebimentos${consultaDoPeriodo(periodo)}`),
      api.get(`/compras/listas${consultaDoPeriodo(periodo)}`),
    ]);
    if (meu !== pedido.current) return;
    const lidas = (r: PromiseSettledResult<unknown>) => (r.status === 'fulfilled' && Array.isArray(r.value) ? (r.value as any[]) : []);
    setLista([...lidas(pedidos).map((l) => linhaDoPedido(l, diasAte)), ...lidas(notas).map(linhaDaNota)].sort(ordenarRecebimentos));
    const falhas = [pedidos.status === 'rejected' ? 'os pedidos' : '', notas.status === 'rejected' ? 'as notas avulsas' : ''].filter(Boolean);
    if (falhas.length) setErro(`Não consegui carregar ${falhas.join(' nem ')}. Recarregue a tela.`);
  }, [periodo]);
  useEffect(() => { carregar(); }, [carregar]);

  async function abrirPedido(l: { id: string }, para: 'conferir' | 'ver' | 'faltou') {
    try {
      const det: any = await api.compraLista(l.id);
      if (para === 'conferir') setConferindo(det);
      else if (para === 'faltou') setFaltou(det);
      else setVendoPedido(det);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao abrir o pedido');
    }
  }
  // Trava de duplo clique: confirmar duas vezes dava entrada em dobro no estoque E criava
  // duas contas a pagar. O servidor recusa a segunda, mas o botão não pode nem deixar tentar.
  async function confirmarRecebimento() {
    if (!confirmar || confirmando) return;
    const falta = bebida.linhas.filter((l) => !bebida.devolvidas.includes(l.linhaId)).map((l) => porQueNaoEntra(l.nome, bebida.provas[l.linhaId])).find(Boolean);
    setErroDaBebida(falta ?? '');
    if (falta) return;
    setConfirmando(true);
    try {
      const r: any = await api.confirmarRecebimento(confirmar.id, corpoDaNota(bebida.linhas, bebida.provas, bebida.devolvidas));
      // A frase pelo que o servidor gravou (EST-R2-19): com zero entradas, nada mudou no estoque.
      toast.success(mensagemDaConfirmacao(r?.entradas, r?.devolvidas));
      setConfirmar(null);
      await carregar();
      // O botão "Confirmar" da linha deixou de existir: o foco vai para o título.
      document.getElementById(ID_TITULO)?.focus();
      aoMudarEstoque();
    } catch (e) {
      // A recusa da bebida diz o produto e o que falta: fica no diálogo, ao lado do que a pessoa vai corrigir.
      if (temBebida || faltaODestilado(e)) {
        setErroDaBebida(handleApiError(semFraseInterna(e), 'Não consegui confirmar agora. Tente de novo.'));
        if (faltaODestilado(e)) bebida.reler();
      } else toast.error(e instanceof Error ? e.message : 'Erro ao confirmar');
    } finally {
      setConfirmando(false);
    }
  }

  if (lista === null) return <SkeletonList rows={5} />;

  const nomeForn = (r: Linha) => r.fornecedorNome ?? 'Sem fornecedor';
  const b = semAcento(busca);
  const base = lista.filter(
    (r) => (!b || semAcento(`${r.titulo} ${nomeForn(r)}`).includes(b)) && (!fornecedor || nomeForn(r) === fornecedor) && (!origem || ORIGEM[r.tipo] === origem),
  );
  const linhas = sit < 0 ? base : base.filter(SITUACOES[sit].filtro);
  const filtrando = !!(busca.trim() || fornecedor || origem || sit >= 0);
  const limpar = () => { setBusca(''); setFornecedor(''); setOrigem(''); setSit(-1); };
  const rotuloPeriodo = PERIODOS.find((p) => p.v === periodo)?.rotulo.toLowerCase() ?? '';
  const aConferir = linhas.filter((r) => !r.recebido).length;
  // O servidor é quem autoriza; aqui só não se oferece o que ele recusaria.
  const gestao = ['presidente', 'gerente', 'supervisao', 'suporte'].includes(getCategoria() ?? '');
  const podeLancar = podePerm('estoque', 'criar');
  const podeConfirmar = ['presidente', 'gerente', 'suporte'].includes(getCategoria() ?? '') && podePerm('estoque', 'editar');
  const podeConferirPedido = podePerm('estoque', 'editar');
  const podeGerarPedido = gestao && podePerm('estoque', 'criar');
  // A que mais pede alguém vem primeiro; as outras da mesma entrega aparecem dentro da gaveta.
  const verDiferenca = (r: Linha): Acao<Linha>[] => {
    const [primeira] = r.recebido ? doDocumento(diferencas, r.tipo, r.id) : SEM_DIFERENCAS;
    return primeira && aoVerDiferenca ? [{ rotulo: 'Ver a diferença', icone: ClipboardList, aoClicar: () => aoVerDiferenca(primeira.id), tom: abertaAinda(primeira) ? 'primaria' : undefined }] : [];
  };
  const prazo = (r: Linha) => {
    if (!r.data) return 'sem data marcada';
    const d = diasAte(r.data);
    return d === 0 ? 'hoje' : d > 0 ? `em ${d} dia(s)` : `atrasado ${-d} dia(s)`;
  };

  return (
    <section className="space-y-3" aria-labelledby={ID_TITULO}>
      <TituloLista id={ID_TITULO} titulo="Recebimento" total={lista.length} mostrando={linhas.length} um="recebimento" varios="recebimentos"
        extra={[rotuloPeriodo ? `conferidos nos ${rotuloPeriodo}` : 'todo o período', `${aConferir} a conferir`].join(' · ')}>
        {podeLancar && (
          <Button type="button" onClick={() => setNovo(true)}><Plus className="h-4 w-4" aria-hidden="true" /> Nota avulsa</Button>
        )}
      </TituloLista>
      <p className={`text-sm ${texto2}`}>Os pedidos feitos na aba Pedidos aparecem aqui para conferir quando chegam. Mercadoria que chegou sem pedido entra como nota avulsa.</p>
      {erro && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm font-medium">{erro}</p>}
      <Situacoes base={base} opcoes={SITUACOES} valor={sit} aoMudar={setSit} />
      <Filtros>
        <FiltroBusca id="recebimento-busca" valor={busca} aoMudar={setBusca} placeholder="Pedido, fornecedor ou número da nota" />
        <FiltroSelect id="recebimento-periodo" rotulo="Conferidos no período" opcoes={PERIODOS} valor={periodo} aoMudar={setPeriodo} />
        <FiltroSelect id="recebimento-origem" rotulo="Origem" todos="Pedidos e notas avulsas" opcoes={Object.values(ORIGEM)} valor={origem} aoMudar={setOrigem} />
        <FiltroSelect id="recebimento-fornecedor" rotulo="Fornecedor" todos="Todos os fornecedores" opcoes={distintos(lista, nomeForn)} valor={fornecedor} aoMudar={setFornecedor} />
      </Filtros>

      {lista.length === 0 ? (
        <Vazio>Nenhum pedido para conferir e nenhuma nota {periodo ? `nos ${rotuloPeriodo}` : 'registrada'}.</Vazio>
      ) : linhas.length === 0 ? (
        <Vazio aoLimpar={limpar} />
      ) : (
        <ListaDados
          legenda="Pedidos e notas para receber"
          linhas={linhas}
          chave={(r) => r.chave}
          nome={(r) => (r.tipo === 'pedido' ? `o pedido ${r.titulo}` : `${r.titulo} de ${nomeForn(r)}`)}
          colunas={[
            { titulo: 'Origem', celula: (r) => <Selo>{ORIGEM[r.tipo]}</Selo> },
            {
              titulo: 'O quê',
              celula: (r) => <NomeComApoio nome={r.titulo} apoio={[nomeForn(r), r.conferenteNome ? `conferente: ${r.conferenteNome}` : ''].filter(Boolean).join(' · ')} />,
            },
            {
              titulo: 'Data',
              celula: (r) => (
                <>
                  <span className="font-mono">{r.data ? dataBr(r.data) : '—'}</span>
                  {r.tipo === 'pedido' && !r.recebido && <span className={`block text-xs ${r.atrasado ? 'font-semibold text-foreground' : texto2}`}>{prazo(r)}</span>}
                </>
              ),
            },
            { titulo: 'Itens', celula: (r) => <span className="font-mono">{r.itens}</span> },
            {
              titulo: 'Situação',
              celula: (r) => {
                const selo = seloDoRecebimento(r);
                const divergencia = textoDaDivergencia(r);
                return (
                  <>
                    {/* "recebido sem conferência" não cabe numa linha no celular: quebra. */}
                    <Selo tom={selo.tom} quebrar={!r.conferido && r.recebido}>{selo.texto}</Selo>
                    {divergencia && <span className="mt-0.5 block text-xs font-semibold">{divergencia}</span>}
                  </>
                );
              },
            },
          ]}
          acoes={(r) => [
            ...verDiferenca(r),
            // As ações pelo estado que o SERVIDOR devolveu (EST-R1-84): "Corrigir" só existe com conferência.
            ...acoesDoRecebimento(r, { conferirPedido: podeConferirPedido, confirmarNota: podeConfirmar }).map((a): Acao<Linha> =>
              a === 'conferir'
                ? { rotulo: 'Conferir', icone: Check, aoClicar: (x: Linha) => abrirPedido(x, 'conferir'), tom: 'primaria' as const }
                : a === 'confirmar'
                  ? { rotulo: 'Confirmar', icone: Check, aoClicar: (x: Linha) => { setErroDaBebida(''); setConfirmar(x.bruto); }, tom: 'primaria' as const }
                  : a === 'ver'
                    ? { rotulo: 'Ver', icone: Eye, aoClicar: (x: Linha) => (x.tipo === 'pedido' ? abrirPedido(x, 'ver') : setVer(x.bruto)) }
                    : { rotulo: 'Corrigir', icone: Pencil, aoClicar: (x: Linha) => setCorrigindo({ tipo: x.tipo, id: x.id }) },
            ),
          ]}
        />
      )}
      {filtrando && linhas.length > 0 && (
        <p><Button type="button" variant="outline" size="sm" onClick={limpar}>Limpar filtros</Button></p>
      )}

      {novo && (
        <RecebimentoForm fornecedores={fornecedores} itens={itens} onCancel={() => setNovo(false)} onCreated={() => { setNovo(false); carregar(); }} />
      )}
      {conferindo && (
        // Com as diferenças ligadas, cada item precisa dizer de quem veio: é a ele que a loja cobra.
        <ConferirCompra lista={conferindo} fornecedores={aoVerDiferenca ? fornecedores : undefined} aoFechar={() => setConferindo(null)}
          aoReceber={async (itensComFalta) => {
            const recebidoAgora = conferindo;
            setConferindo(null);
            await carregar();
            document.getElementById(ID_TITULO)?.focus(); // o botão "Conferir" da linha deixou de existir
            aoMudarEstoque();
            // Veio a menos: a falta fica no pedido e a tela já oferece pedir de novo.
            if (itensComFalta > 0 && podeGerarPedido) abrirPedido(recebidoAgora, 'faltou');
          }} />
      )}
      {vendoPedido && (
        <VerItensDaCompra lista={vendoPedido} verFin={verFin} podeGerar={podeGerarPedido} aoFechar={() => setVendoPedido(null)}
          aoGerar={() => { setFaltou(vendoPedido); setVendoPedido(null); }} />
      )}
      {faltou && (
        <GerarListaDoQueFaltou lista={faltou} voltarPara={ID_TITULO} aoFechar={() => setFaltou(null)}
          aoGerar={async () => { setFaltou(null); await carregar(); document.getElementById(ID_TITULO)?.focus(); }} />
      )}
      {confirmar && (
        // Com a bebida, o diálogo tem campos: fica largo, e um toque fora não apaga o que já foi mostrado.
        <Dialogo alerta={!temBebida} largura={temBebida ? 'lg' : undefined} fecharNoFundo={!temBebida} titulo="Confirmar o recebimento" aoFechar={() => setConfirmar(null)}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial onClick={() => setConfirmar(null)} disabled={confirmando}>Cancelar</Button>
              <Button type="button" onClick={confirmarRecebimento} disabled={confirmando}>{confirmando ? 'Confirmando…' : 'Confirmar recebimento'}</Button>
            </>
          }>
          <div className="space-y-3 text-sm">
            <p>Confirmar o recebimento de <b>{confirmar.fornecedorNome ?? 'Sem fornecedor'}</b> de {dataBr(confirmar.data)} ({confirmar.itens} {Number(confirmar.itens) === 1 ? 'item' : 'itens'})?</p>
            {(() => {
              // A mesma nota digitada duas vezes (decisão do dono "Nota avulsa repetida"): o número à mão não é chave
              // inequívoca — mostra a coincidência, não bloqueia. Quem acha é o servidor (EST-R1-42): em qualquer data, pelo id
              // do fornecedor — a lista da tela é a do período e só tem o nome.
              const igual = notaParecida(confirmar);
              return igual ? (
                <p role="status" className="rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2">
                  Já existe a nota {igual.notaRef} deste fornecedor, de {dataBr(igual.data ?? null)} ({igual.status === 'conferido' ? 'já conferida' : 'ainda a conferir'}). Confira se não é a mesma nota antes de dar entrada de novo.
                </p>
              ) : null;
            })()}
            <p className="rounded-md border-l-4 border-info bg-info/10 px-3 py-2">
              A quantidade recebida entra no estoque, os lotes com validade são criados e a conta a pagar do fornecedor é gerada. Para corrigir depois, use "Corrigir" na linha da nota: pede a senha de quem libera.
            </p>
            <DestiladosDaNota bebida={bebida} temOutros={Number(confirmar.itens) > bebida.linhas.length} ocupado={confirmando} aoMexer={() => setErroDaBebida('')} />
            {erroDaBebida && <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2 font-medium">{erroDaBebida}</p>}
          </div>
        </Dialogo>
      )}
      {ver && <VerRecebimento resumo={ver} aoFechar={() => setVer(null)} />}
      {corrigindo && (
        <GavetaDoDocumento tipo={corrigindo.tipo} id={corrigindo.id} verValores={verFin} podeEditar={podeConferirPedido}
          aoFechar={() => setCorrigindo(null)}
          aoMudou={() => { carregar(); aoMudarEstoque(); }} />
      )}
    </section>
  );
}

// Título da coluna antes do valor: só aparece quando a tabela está empilhada (abaixo de 640 px).
function RotuloNaLinha({ children }: { children: React.ReactNode }) {
  return <><span className={`font-sans text-xs font-bold sm:hidden ${texto2}`}>{children}:</span>{' '}</>;
}

function VerRecebimento({ resumo, aoFechar }: { resumo: any; aoFechar: () => void }) {
  const [det, setDet] = useState<any>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    let vivo = true;
    api.recebimento(resumo.id)
      .then((r: any) => { if (vivo) setDet(r); })
      .catch((e: unknown) => { if (vivo) setErro(e instanceof Error ? e.message : 'Não consegui abrir o recebimento.'); });
    return () => { vivo = false; };
  }, [resumo.id]);
  // O cabeçalho vem direto da tabela (nomes do banco): aceita os dois jeitos de escrever.
  const campo = (a: string, b: string) => det?.[a] ?? det?.[b];
  const foto = campo('notaFotoRef', 'nota_foto_ref');
  const itens: any[] = det?.itens ?? [];
  return (
    <Dialogo largura="lg" titulo={`${resumo.fornecedorNome ?? 'Sem fornecedor'} · ${dataBr(resumo.data)}`} aoFechar={aoFechar}
      rodape={<Button type="button" data-foco-inicial onClick={aoFechar}>Fechar</Button>}>
      <div className="space-y-3 text-sm">
        {erro && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 font-medium">{erro}</p>}
        {!det && !erro && <p className={texto2}>Abrindo o recebimento…</p>}
        {det && (
          <>
            <p className={texto2}>
              {resumo.notaRef ? `Nota ${resumo.notaRef}` : 'Sem nota informada'} · {resumo.status === 'conferido' ? 'conferido' : 'a conferir'}
              {campo('obs', 'observacao') ? ` · ${campo('obs', 'observacao')}` : ''}
            </p>
            {foto && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={foto} alt="Foto da nota" className="max-h-64 rounded-lg object-contain" />
            )}
            <div className="overflow-x-auto rounded-lg border border-border">
              {/* Abaixo de 640 px cada item vira um bloco, com o título da coluna antes do valor. */}
              <table className="block w-full border-collapse sm:table sm:min-w-[520px]">
                <caption className="sr-only">Itens do recebimento</caption>
                <thead className="hidden sm:table-header-group">
                  <tr className={`border-b border-border bg-secondary text-left text-xs uppercase tracking-wide ${texto2}`}>
                    <th scope="col" className="px-3 py-2">Produto</th>
                    <th scope="col" className="px-3 py-2">Esperado</th>
                    <th scope="col" className="px-3 py-2">Recebido</th>
                    <th scope="col" className="px-3 py-2">Validade</th>
                    <th scope="col" className="px-3 py-2">Conferência</th>
                  </tr>
                </thead>
                <tbody className="block sm:table-row-group">
                  {itens.map((i) => (
                    <tr key={i.id} className="block space-y-1 border-b border-border p-3 last:border-b-0 sm:table-row sm:space-y-0 sm:p-0">
                      {/* EST-R1-71 (V119): o nome de compra (o comercial, senão o nome) e, embaixo, o do estoque quando difere — como no pedido. */}
                      <td className="block break-words sm:table-cell sm:px-3 sm:py-2">
                        <span className="block font-semibold">{nomeDeCompra({ nome: i.itemNome, nomeComercial: i.nomeComercial })}</span>
                        {nomeDeApoio({ nome: i.itemNome, nomeComercial: i.nomeComercial }) && (
                          <span className={`block text-xs ${texto2}`}>No estoque: {nomeDeApoio({ nome: i.itemNome, nomeComercial: i.nomeComercial })}</span>
                        )}
                      </td>
                      <td className="block font-mono sm:table-cell sm:px-3 sm:py-2"><RotuloNaLinha>Esperado</RotuloNaLinha>{num(i.qtdEsperada)} {i.unidade}</td>
                      <td className="block font-mono sm:table-cell sm:px-3 sm:py-2"><RotuloNaLinha>Recebido</RotuloNaLinha>{num(i.qtdRecebida)} {i.unidade}</td>
                      <td className="block font-mono sm:table-cell sm:px-3 sm:py-2">
                        <RotuloNaLinha>Validade</RotuloNaLinha>
                        {/* EST-R1-86: "não sei" e "sem validade" não são o mesmo traço — o item que ainda precisa da data tem o selo. */}
                        {i.validade ? dataBr(i.validade) : (() => {
                          const selo = seloDaValidadeNaNota(i);
                          return selo ? <span className="font-sans"><Selo tom={selo.tom} quebrar>{selo.texto}</Selo></span> : '—';
                        })()}
                      </td>
                      <td className="block sm:table-cell sm:px-3 sm:py-2"><RotuloNaLinha>Conferência</RotuloNaLinha>{i.divergencia && i.divergencia !== 'ok' ? <Selo tom="critico">{DIVERGENCIA[i.divergencia] ?? i.divergencia}</Selo> : <Selo tom="ok">ok</Selo>}
                        {i.obs && <span className={`mt-0.5 block break-words text-xs ${texto2}`}>{i.obs}</span>}
                      </td>
                    </tr>
                  ))}
                  {itens.length === 0 && <tr className="block sm:table-row"><td colSpan={5} className={`block px-3 py-6 text-center sm:table-cell ${texto2}`}>Sem itens.</td></tr>}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Dialogo>
  );
}
