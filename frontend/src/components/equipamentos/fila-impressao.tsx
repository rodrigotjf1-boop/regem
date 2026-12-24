'use client';

import { useId, useState } from 'react';
import { RefreshCw, RotateCw } from 'lucide-react';
import { ApiError, api } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Dialogo } from '@/components/ui/sobreposto';
import {
  FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, Selo, Situacoes, TituloLista, Vazio, distintos, semAcento, texto2, type Situacao, type Tom,
} from '@/components/ui/lista';
import { alvoValido, daLoja } from './equipamento';
import { resumoDaFila, type TotaisDaFila } from '@/lib/resumo-da-fila';
import {
  impressoraRecebeProducao,
  impressoraServeAoDocumento,
  motivoDaImpressoraQueNaoServe,
  motivoDaImpressoraSemProducao,
  nomeDoDocumento,
} from '@/lib/documento-da-impressora';

/* eslint-disable @typescript-eslint/no-explicit-any */
const ID_TITULO = 'fila-titulo';
// `descartado` (mig 326): o cupom antigo que quem estava no PC da estação mandou descartar.
const naFila = (j: any) => j.status !== 'impresso' && j.status !== 'erro' && j.status !== 'descartado';
const SELO: Record<string, [Tom, string]> = { erro: ['critico', 'falhou'], impresso: ['ok', 'impresso'], descartado: ['neutro', 'descartado na estação'] };
const SITUACOES: Situacao<any>[] = [
  { rotulo: 'Na fila', filtro: naFila, tom: 'aviso' },
  { rotulo: 'Falharam', filtro: (j) => j.status === 'erro', tom: 'critico' },
  { rotulo: 'Impressas', filtro: (j) => j.status === 'impresso' },
];
const impressoraDe = (j: any) => j.impressora ?? 'Sem impressora';
const quando = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

// Equipamentos → Fila de impressão: o que está esperando, o que falhou (com "Reimprimir", na mesma
// impressora ou em outra da loja) e as impressas mais recentes. O servidor manda TODAS as que
// esperam e as que falharam; das impressas e das descartadas, só as últimas (com os totais reais).
export function FilaDeImpressao({
  fila, totais = null, erro, impressoras, podeReimprimir, recarregar,
}: {
  /** `null` = carregando. */
  fila: any[] | null;
  /** Os totais reais de cada situação (o servidor antigo não manda: `null`). */
  totais?: TotaisDaFila | null;
  /** Motivo de a fila não ter vindo (leitura que falha não vira "nenhuma impressão"). */
  erro: string;
  impressoras: any[];
  podeReimprimir: boolean;
  recarregar: () => Promise<void>;
}) {
  const [busca, setBusca] = useState('');
  const [sit, setSit] = useState(-1);
  const [filtroImp, setFiltroImp] = useState('');
  const [reimprimindo, setReimprimindo] = useState<any | null>(null);
  const [atualizando, setAtualizando] = useState(false);

  async function atualizar() {
    setAtualizando(true);
    await recarregar();
    setAtualizando(false);
  }
  if (erro)
    return (
      <Card className="space-y-3 p-5 text-sm">
        <p className="font-display text-base font-bold">Fila de impressão</p>
        <p role="alert">{erro}</p>
        <Button type="button" variant="outline" size="sm" onClick={() => void atualizar()}>Tentar de novo</Button>
      </Card>
    );
  const lista = fila ?? [];
  const b = semAcento(busca);
  const base = lista.filter((j) => (!b || semAcento(`${impressoraDe(j)} ${j.via}`).includes(b)) && (!filtroImp || impressoraDe(j) === filtroImp));
  const linhas = sit < 0 ? base : base.filter(SITUACOES[sit].filtro);
  const filtrando = !!(busca.trim() || filtroImp || sit >= 0);
  const limpar = () => { setBusca(''); setFiltroImp(''); setSit(-1); };
  const resumo = resumoDaFila(lista, totais);

  return (
    <section className="space-y-3" aria-labelledby={ID_TITULO}>
      <TituloLista id={ID_TITULO} titulo="Fila de impressão" total={resumo.total} mostrando={linhas.length} um="impressão" varios="impressões"
        extra={resumo.extra}>
        <Button type="button" variant="outline" onClick={() => void atualizar()} disabled={atualizando}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> {atualizando ? 'Atualizando…' : 'Atualizar'}
        </Button>
      </TituloLista>
      <Situacoes base={base} opcoes={SITUACOES} valor={sit} aoMudar={setSit} />
      <Filtros>
        <FiltroBusca id="fila-busca" valor={busca} aoMudar={setBusca} placeholder="Impressora ou via" />
        <FiltroSelect id="fila-impressora" rotulo="Impressora" todos="Todas as impressoras" opcoes={distintos(lista, impressoraDe)} valor={filtroImp} aoMudar={setFiltroImp} />
      </Filtros>
      {fila === null ? (
        <p className={`text-sm ${texto2}`} role="status">Carregando…</p>
      ) : lista.length === 0 ? (
        <Vazio>Nenhuma impressão ainda. Confirme um pedido ou use “Imprimir teste”.</Vazio>
      ) : linhas.length === 0 ? (
        <Vazio aoLimpar={limpar} />
      ) : (
        <ListaDados
          legenda="Fila de impressão"
          linhas={linhas}
          chave={(j) => j.id}
          nome={(j) => `${impressoraDe(j)}, ${j.via}, ${quando(j.criadoEm)}`}
          colunas={[
            { titulo: 'Impressora', celula: (j) => <NomeComApoio nome={impressoraDe(j)} apoio={j.status === 'erro' ? `falhou (${j.tentativas}×)${j.erro ? `: ${j.erro}` : ''}` : undefined} /> },
            { titulo: 'Via', celula: (j) => j.via },
            { titulo: 'Quando', celula: (j) => <span className="whitespace-nowrap font-mono">{quando(j.criadoEm)}</span> },
            { titulo: 'Situação', celula: (j) => { const [tom, rotulo] = SELO[j.status] ?? ['aviso', 'na fila']; return <Selo tom={tom}>{rotulo}</Selo>; } },
          ]}
          acoes={(j) => (podeReimprimir && j.status === 'erro' ? [{ rotulo: 'Reimprimir', icone: RotateCw, aoClicar: setReimprimindo, tom: 'primaria' as const }] : [])}
        />
      )}
      {filtrando && linhas.length > 0 && (
        <p><Button type="button" variant="outline" size="sm" onClick={limpar}>Limpar filtros</Button></p>
      )}
      {reimprimindo && (
        <Reimprimir job={reimprimindo} impressoras={impressoras} aoFechar={() => setReimprimindo(null)} aoEnviar={async () => { setReimprimindo(null); await recarregar(); }} />
      )}
    </section>
  );
}

function Reimprimir({ job, impressoras, aoFechar, aoEnviar }: { job: any; impressoras: any[]; aoFechar: () => void; aoEnviar: () => void }) {
  const idSel = useId();
  // Só impressoras ativas, com para onde imprimir e da loja do job (o servidor recusa a de outra loja) — e que imprimem ESTE
  // documento (IMP-R5-01): a etiquetadora ZPL/EPL não imprime o cupom nem a produção. A regra é a MESMA do servidor
  // (`lib/documento-da-impressora.ts`). Servidor antigo (sem `documento`): não filtra — o servidor confere.
  const doc: string | null = typeof job.documento === 'string' ? job.documento : null;
  const serve = (e: any) => !doc || impressoraServeAoDocumento(doc, e.linguagemEtiqueta);
  const daLojaAtivas = impressoras.filter((e) => e.ativo && alvoValido(e) && daLoja(job.unidadeId)(e));
  // A via de produção só em impressora de produção (pedido do dono, 24/12/2026): a do caixa não aparece para ela — a mesma
  // regra do servidor (`impressoraRecebeProducao`, que recusa com 409); a loja sem nenhuma de produção oferece todas.
  const lojaTemProducao = impressoras.some((e) => e.ativo && e.tipo === 'impressora' && daLoja(job.unidadeId)(e) && e.fazProducao === true);
  const recebe = (e: any) => doc !== 'producao' || impressoraRecebeProducao(e.fazProducao, lojaTemProducao);
  const peloFormato = daLojaAtivas.filter(serve);
  const opcoes = peloFormato.filter(recebe);
  const foraPeloFormato = daLojaAtivas.length - peloFormato.length;
  const foraPorSerDeCaixa = peloFormato.length - opcoes.length;
  // A impressora em que falhou também pode não servir (o cupom foi parar na etiquetadora; a via de produção, no caixa): "a mesma"
  // fica de fora.
  const atual = job.equipamentoId ? impressoras.find((e) => e.id === job.equipamentoId) : null;
  const atualNaoServe = !!atual && (!serve(atual) || !recebe(atual));
  const [destino, setDestino] = useState(() => (atualNaoServe ? opcoes[0]?.id ?? '' : ''));
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const semDestino = atualNaoServe && !opcoes.length;
  async function confirmar() {
    if (enviando || semDestino) return;
    setErro('');
    setEnviando(true);
    try {
      // Só o erro que este diálogo mostra (IMP-R3-01): se outro operador já retomou o cupom, o servidor recusa (409). A VERSÃO do
      // trabalho (rodada 4) separa o erro novo com o mesmo número de tentativas (a reimpressão zera e a falha seguinte conta 1).
      const visto = { tentativas: Number(job.tentativas), ...(typeof job.versao === 'string' ? { versao: job.versao } : {}) };
      const r: any = await api.reimprimir(job.id, destino || null, visto);
      // Com servidor local, quem reimprime é ele — e a resposta diz isso.
      if (r?.edge) toast.info(r.aviso || 'Reimpressão feita no servidor local.');
      else toast.success('Reenviado para a impressora.');
      aoEnviar();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.code === 'IMPRESSORA_NAO_SERVE') {
        // A impressora não imprime este documento (IMP-R5-01): o trabalho segue com erro; o diálogo fica aberto para escolher outra.
        setErro(e.message);
        setEnviando(false);
        return;
      }
      if (e instanceof ApiError && e.status === 409) {
        // Outro operador retomou: fecha e relê a fila (a linha mostra a situação de agora).
        toast.info(e.message || 'Outro operador já retomou esta impressão. A fila foi atualizada.');
        aoEnviar();
        return;
      }
      setErro(e instanceof Error ? e.message : 'Erro ao reimprimir');
      setEnviando(false);
    }
  }
  return (
    <Dialogo titulo="Reimprimir" aoFechar={aoFechar} voltarPara={ID_TITULO}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={enviando}>Cancelar</Button>
          <Button type="button" onClick={confirmar} disabled={enviando || semDestino}>{enviando ? 'Enviando…' : 'Reimprimir'}</Button>
        </>
      }>
      <div className="space-y-3 text-sm">
        <p>Via de <b>{job.via}</b>, de {quando(job.criadoEm)}, que falhou na <b>{impressoraDe(job)}</b>.</p>
        {atualNaoServe && (
          <p role="note" className="rounded-md bg-muted px-3 py-2">
            {serve(atual) ? motivoDaImpressoraSemProducao(atual.nome) : motivoDaImpressoraQueNaoServe(doc, atual.nome, atual.linguagemEtiqueta)}
          </p>
        )}
        <div className="space-y-1.5">
          <Label htmlFor={idSel}>Enviar para</Label>
          <Select id={idSel} data-foco-inicial value={destino} onChange={(e) => setDestino(e.target.value)} disabled={semDestino}>
            <option value="" disabled={atualNaoServe}>A mesma impressora</option>
            {opcoes.map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}
          </Select>
          {semDestino ? (
            <p className={texto2}>Nenhuma impressora ativa desta loja imprime {nomeDoDocumento(doc)}. Cadastre uma impressora de cupom (ESC/POS) em “Novo equipamento”.</p>
          ) : (
            <>
              {foraPeloFormato > 0 && (
                <p className={texto2}>Só aparecem as que imprimem {nomeDoDocumento(doc)}: {foraPeloFormato === 1 ? 'a etiquetadora (ZPL/EPL) desta loja fica' : `${foraPeloFormato} etiquetadoras (ZPL/EPL) desta loja ficam`} de fora.</p>
              )}
              {foraPorSerDeCaixa > 0 && (
                <p className={texto2}>A via de produção sai só nas impressoras de produção: {foraPorSerDeCaixa === 1 ? 'a de caixa desta loja fica' : `${foraPorSerDeCaixa} de caixa desta loja ficam`} de fora.</p>
              )}
            </>
          )}
        </div>
        {erro && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 font-medium">{erro}</p>}
      </div>
    </Dialogo>
  );
}
