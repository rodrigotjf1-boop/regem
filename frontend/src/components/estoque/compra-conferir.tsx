'use client';

import { Fragment, useRef, useState } from 'react';
import { uuid } from '@/lib/uuid';
import { api, getCategoria, podePerm } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Dialogo } from '@/components/ui/sobreposto';
import { Selo, brl, num, texto2 } from '@/components/ui/lista';
import { marcasDe, nomeDeApoio, nomeDeCompra, quantoFaltou, textoDaMarcaPedida } from '@/lib/produto-compra';
import { custoDigitado, resumoDaConferencia } from '@/lib/conferencia-da-compra';
import { comMedida, corpoDaProva, porQueNaoEntra, type VendedorDaLinha } from '@/lib/destilado';
import { numeroComPontos } from '@/lib/notas-compra';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { CampoDeFoto } from '@/components/compras/campo-de-foto';
import { useComprasLigadas } from '@/components/compras/use-compras-ligadas';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import { ProvaDoDestilado } from './destilado/prova-do-destilado';
import { faltaODestilado, useEntradaDoDestilado } from './destilado/usar-entrada-do-destilado';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Conferência: o que de fato chegou, por linha da compra. `recebido` é o MARCADOR — sem ele o
// item fica registrado como "não veio" e nada entra no estoque.
type Conf = {
  recebido: boolean; qtdRecebida: string; custoUnitario: string; validade: string; indefinida: boolean; naoSei: boolean; loteCodigo: string; marcaRecebida: string; deOnde: string;
  /** "Veio com problema?" (compras prontas): vazio é "chegou certo", ou ninguém disse. A foto é a prova da diferença. */
  problema: string; foto: string;
};
// O que só quem viu a mercadoria sabe. A falta e o que veio a mais, o servidor vê pela quantidade (`common/divergencia.ts`).
const PROBLEMAS = [
  { valor: 'danificado', nome: 'Estragado ou amassado' },
  { valor: 'validade_curta', nome: 'Validade curta demais' },
  { valor: 'item_trocado', nome: 'Veio outro item' },
] as const;

// Valor da opção "＋ cadastrar novo" no "De onde veio" (P2, mig 505).
const NOVO_FORNECEDOR = '__novo__';

// Título da coluna escrito em cima do campo: só aparece quando a tabela está empilhada (abaixo
// de 1024 px), em que o cabeçalho some.
function RotuloDaColuna({ children }: { children: React.ReactNode }) {
  return <span className={`block font-sans text-xs font-bold uppercase tracking-wide lg:hidden ${texto2}`}>{children}</span>;
}

// Conferir e receber uma lista de compras (decisão do dono, 09/10/2026): cada item tem um
// MARCADOR de recebido. Marcado, pede a quantidade (vem a pedida; baixar mostra o que faltou), a
// validade e o lote; SEM marcar, é "não veio". Só a quantidade recebida entra no estoque — e o
// estoque é um só por produto: a marca que veio fica no registro da compra.
// VALORES DA NOTA (decisão do dono, 10/10/2026): cada item marcado tem o valor unitário, que vem com
// o do pedido e se corrige pelo que está na nota; é ele que vai para o custo médio e a conta a
// pagar. Qualquer conferente informa: quem não vê valores em R$ recebe o campo vazio (o servidor não
// manda o valor do pedido) e digita o da nota — em branco, vale o do pedido.
// "DE ONDE VEIO" (P2 de "Pedidos e recebimento", PR-4 e PR-5): cada item marcado diz o fornecedor ou o mercado de onde veio —
// vem o do pedido; a lista de compras sem fornecedor escolhe item a item, com "＋ cadastrar novo" (o mercado vira fornecedor). Sai
// uma conta a pagar por fornecedor.
/**
 * "Conferir o que chegou" da nota de compra (NS-11, Estoque › Notas de compra): o MESMO recebimento, já com o que a nota diz em
 * cada linha ligada — a quantidade e o valor na unidade do estoque, e o número da nota. Nada vem marcado: quem confere marca o que
 * chegou de verdade e corrige o número que não bate (a nota pode cobrar a mais).
 */
export type ConferenciaDaNota = { numero: string | null; itens: { compraItemId: string; quantidade: number; custoUnitario: number | null }[] };

export function ConferirCompra({
  lista,
  fornecedores = [],
  daNota,
  aoFechar,
  aoReceber,
}: {
  lista: any;
  fornecedores?: any[];
  daNota?: ConferenciaDaNota;
  aoFechar: () => void;
  aoReceber: (itensComFalta: number) => void;
}) {
  const itens: any[] = lista.itens ?? [];
  const daNotaPorLinha = new Map((daNota?.itens ?? []).map((x) => [x.compraItemId, x]));
  const doPedido: string = lista.fornecedorId ?? '';
  // Os fornecedores do cadastro; o do pedido entra mesmo se a lista não o trouxer (quem não lê o cadastro).
  const [forns, setForns] = useState<{ id: string; nome: string; cnpj?: string | null }[]>(() => {
    const l = fornecedores.map((f: any) => ({ id: f.id as string, nome: f.nome as string, cnpj: f.cnpj as string | null | undefined }));
    return doPedido && !l.some((f) => f.id === doPedido) ? [{ id: doPedido, nome: lista.fornecedorNome ?? 'Fornecedor do pedido' }, ...l] : l;
  });
  // Cadastrar fornecedor é de presidente e gerente (a rota confere): os outros escolhem só do cadastro.
  const podeCadastrar = ['presidente', 'gerente', 'suporte'].includes(getCategoria() ?? '') && podePerm('cadastros');
  const [novoPara, setNovoPara] = useState<string | null>(null); // o item com o "＋ cadastrar novo" aberto
  const [nomeNovo, setNomeNovo] = useState('');
  const [criando, setCriando] = useState(false);
  const [conf, setConf] = useState<Record<string, Conf>>(() =>
    Object.fromEntries(
      itens.map((it) => {
        const nota = daNotaPorLinha.get(it.id);
        return [
        it.id,
        {
          recebido: false, // nada entra sem alguém confirmar que chegou
          // Parte-se do pedido (ou do que a nota diz, NS-11); corrige quem confere.
          qtdRecebida: nota ? String(Number(nota.quantidade.toPrecision(12))) : String(it.quantidade ?? ''),
          // O do pedido (ou o da nota); a nota pode trazer outro.
          custoUnitario: nota?.custoUnitario != null ? String(nota.custoUnitario) : it.custoUnitario != null ? String(Number(it.custoUnitario)) : '',
          validade: '',
          // Memória por insumo: como ele foi conferido da última vez. A decisão continua na
          // tela para ser confirmada — só não se redigita.
          indefinida: !!it.sugestao?.validadeIndefinida,
          naoSei: false, // "não sei" (mig 504): só no produto com validade obrigatória
          loteCodigo: '',
          marcaRecebida: it.marca ?? '', // vem a pedida; troca quem recebe, se veio a 2ª opção
          deOnde: doPedido, // vem o fornecedor do pedido; a lista de compras escolhe item a item
          problema: '',
          foto: '',
        },
        ];
      }),
    ),
  );
  const [vencimento, setVencimento] = useState(lista.vencimento ? String(lista.vencimento).slice(0, 10) : '');
  const [notaRef, setNotaRef] = useState(daNota?.numero ?? '');
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const mudar = (id: string, patch: Partial<Conf>) => setConf((c) => ({ ...c, [id]: { ...c[id], ...patch } }));
  // Com as compras prontas, quem confere diz o que veio com problema: é daí que nasce a diferença a acertar com o fornecedor.
  const comprasLigadas = useComprasLigadas();
  const levarOFoco = useLevarOFoco();
  // A bebida destilada só entra com a chave da nota, as fotos, o lote e as duas pessoas (mig 635). Pedido sem ela: nada muda aqui.
  const bebida = useEntradaDoDestilado('compra', lista.id, itens.some((it) => it.destilado));
  const provaDe = (it: any) => (bebida.linhas.some((l) => l.linhaId === it.id) ? bebida.provas[it.id] : undefined);

  const marcados = itens.filter((it) => conf[it.id]?.recebido);
  const naoVieram = itens.length - marcados.length;
  const comFalta = marcados.filter((it) => conf[it.id].qtdRecebida !== '' && quantoFaltou(it.quantidade, conf[it.id].qtdRecebida) > 0).length;
  const todos = marcados.length === itens.length;
  // O que a nota soma e as contas a pagar, pela REGRA DO SERVIDOR (EST-R1-62, V74): o valor digitado vale (R$ 0 também); em
  // branco, o do pedido; em centavos, linha a linha (EST-R4-01: 0,500 kg a R$ 19,99 = R$ 10,00); uma conta por fornecedor com
  // total positivo. Antes o campo vazio somava 0 (a tela dizia R$ 3 e o servidor gravava R$ 23) e a bonificação a R$ 0
  // anunciava uma conta que o servidor não cria.
  const resumo = resumoDaConferencia(
    marcados.map((it) => ({
      quantidade: conf[it.id].qtdRecebida,
      custo: conf[it.id].custoUnitario,
      custoDoPedido: it.custoUnitario,
      temCustoNoPedido: !!it.temCustoNoPedido,
      fornecedor: conf[it.id].deOnde,
    })),
  );
  const totalConferido = resumo.totalCentavos / 100;
  const marcarTodos = (v: boolean) => setConf((c) => Object.fromEntries(Object.entries(c).map(([id, x]) => [id, { ...x, recebido: v }])));
  const nomeDoFornecedor = (id: string) => forns.find((f) => f.id === id)?.nome ?? 'Fornecedor';
  const semFornecedor = resumo.semFornecedor;
  const textoDasContas = resumo.contas
    .map((c) => `${nomeDoFornecedor(c.fornecedor)}${resumo.contas.length > 1 ? ` (${c.itens} ${c.itens === 1 ? 'item' : 'itens'})` : ''}`)
    .join(', ');
  const comValorDoPedido = resumo.contas.some((c) => c.comValorDoPedido);

  // DP-13 da conferência da R2 (30/11/2026), o padrão do EST-R2-21: a criação em andamento trava na hora (ref, não estado — o
  // 2º clique chega antes de a tela redesenhar) e o pedido leva a chave da intenção, presa ao nome: a resposta perdida seguida
  // de nova tentativa devolve o MESMO fornecedor, em vez de criar o segundo cadastro.
  const criandoForn = useRef(false);
  const intencaoForn = useRef<{ nome: string; chave: string } | null>(null);
  async function cadastrarFornecedor(itemId: string) {
    const nome = nomeNovo.trim();
    if (!nome || criando || criandoForn.current) return;
    criandoForn.current = true;
    setCriando(true);
    if (intencaoForn.current?.nome !== nome) intencaoForn.current = { nome, chave: uuid() };
    try {
      const f: any = await api.post('/fornecedores', { nome, chave: intencaoForn.current.chave });
      setForns((l) => (l.some((x) => x.id === f.id) ? l : [...l, { id: f.id, nome: f.nome, cnpj: f.cnpj }]));
      mudar(itemId, { deOnde: f.id });
      setNovoPara(null);
      setNomeNovo('');
      intencaoForn.current = null;
      toast.success(`Fornecedor "${f.nome}" cadastrado.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao cadastrar o fornecedor');
    } finally {
      criandoForn.current = false;
      setCriando(false);
    }
  }

  async function confirmar() {
    if (salvando || !marcados.length) return;
    const semQtd = marcados.find((it) => !(Number(conf[it.id].qtdRecebida) > 0));
    if (semQtd) {
      setErro(`Confira "${nomeDeCompra(semQtd)}": informe a quantidade que chegou — ou tire o marcador, se não veio.`);
      return;
    }
    const valorRuim = marcados.find((it) => conf[it.id].custoUnitario.trim() !== '' && !((custoDigitado(conf[it.id].custoUnitario) ?? -1) >= 0));
    if (valorRuim) {
      setErro(`Confira "${nomeDeCompra(valorRuim)}": o valor unitário não pode ser negativo.`);
      return;
    }
    // P1 (mig 504): a validade só é exigida no produto com validade obrigatória — a data, "sem validade" ou "não sei".
    const semValidade = marcados.find((it) => it.validadeObrigatoria && !conf[it.id].validade && !conf[it.id].indefinida && !conf[it.id].naoSei);
    if (semValidade) {
      setErro(`"${nomeDeCompra(semValidade)}" tem validade obrigatória: informe a validade, marque "sem validade" ou "não sei".`);
      return;
    }
    const semProva = marcados.filter((it) => provaDe(it)).map((it) => porQueNaoEntra(nomeDeCompra(it), provaDe(it))).find(Boolean);
    if (semProva) {
      setErro(semProva);
      return;
    }
    setErro('');
    setSalvando(true);
    try {
      const r: any = await api.receberCompra(lista.id, {
        vencimento: vencimento || undefined,
        notaRef: notaRef.trim() || undefined,
        itens: itens.map((it) => {
          const c = conf[it.id];
          if (!c.recebido) return { compraItemId: it.id, qtdRecebida: 0 }; // não veio
          return {
            compraItemId: it.id,
            qtdRecebida: Number(c.qtdRecebida),
            custoUnitario: custoDigitado(c.custoUnitario), // em branco, vale o do pedido (a mesma leitura do resumo)
            validade: c.indefinida || c.naoSei ? undefined : c.validade || undefined,
            validadeIndefinida: c.indefinida || undefined,
            validadePendente: (it.validadeObrigatoria && c.naoSei) || undefined,
            loteCodigo: c.loteCodigo.trim() || undefined,
            marcaRecebida: marcasDe(it).length >= 2 ? c.marcaRecebida || undefined : undefined,
            // Só o que difere do pedido viaja: o do pedido é o padrão do servidor.
            fornecedorId: c.deOnde && c.deOnde !== doPedido ? c.deOnde : undefined,
            divergencia: (comprasLigadas && c.problema) || undefined,
            fotoRef: (comprasLigadas && c.problema && c.foto) || undefined,
            destilado: provaDe(it) && corpoDaProva(provaDe(it)!),
          };
        }),
      });
      const contas = Number(r?.contasAPagar) || 0;
      toast.success(`Compra conferida e recebida — estoque atualizado${contas > 1 ? `, com ${contas} contas a pagar` : ''}.`);
      aoReceber(Number(r?.itensComFalta) || 0);
    } catch (e) {
      if (faltaODestilado(e)) bebida.reler(); // alguém marcou o produto como destilado com o recebimento aberto
      setErro(e instanceof Error ? e.message : 'Erro ao receber');
      setSalvando(false);
    }
  }

  return (
    <Dialogo largura="lg" titulo={`Conferir e receber: ${lista.nome}`} aoFechar={aoFechar} fecharNoFundo={false}
      rodape={
        <>
          <span className={`mr-auto self-center text-sm ${texto2}`} role="status" aria-live="polite">
            {marcados.length === 0
              ? 'Marque o que chegou para confirmar.'
              : `${marcados.length} de ${itens.length} marcado(s)${comFalta ? ` · ${comFalta} com falta` : ''}${naoVieram ? ` · ${naoVieram} sem marcar (não veio)` : ''}`}
            {(totalConferido > 0 || resumo.peloValorDoPedido > 0) && (
              <b className="block text-foreground">
                {totalConferido > 0 ? `Total conferido: ${brl(totalConferido)}` : 'Total conferido:'}
                {resumo.peloValorDoPedido > 0
                  ? `${totalConferido > 0 ? ' +' : ''} ${resumo.peloValorDoPedido} ${resumo.peloValorDoPedido === 1 ? 'item' : 'itens'} pelo valor do pedido`
                  : ''}
              </b>
            )}
            {resumo.contas.length > 0 && (
              <span className="block">
                Contas a pagar: <b className="text-foreground">{resumo.contas.length}</b> — {textoDasContas}
                {comValorDoPedido ? ' (com o valor do pedido)' : ''}
                {semFornecedor ? ` · ${semFornecedor} sem fornecedor (sem conta)` : ''}
              </span>
            )}
          </span>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={salvando}>Cancelar</Button>
          <Button type="button" onClick={confirmar} disabled={salvando || marcados.length === 0}>{salvando ? 'Recebendo…' : 'Confirmar recebimento'}</Button>
        </>
      }>
      <div className="space-y-3 text-sm">
        {daNota && (
          <p className="rounded-md border-l-4 border-info bg-info/10 px-3 py-2" role="note">
            <b className="block">
              {daNota.numero ? `As quantidades e os valores vêm da nota ${numeroComPontos(daNota.numero)}` : 'As quantidades e os valores vêm da nota'}
            </b>
            {daNota.itens.length
              ? `${daNota.itens.length === 1 ? 'Um item veio preenchido' : `${daNota.itens.length} itens vieram preenchidos`} com o que a nota cobra. Confira o que chegou de verdade e corrija o que não bate antes de marcar.`
              : 'Nenhum item do pedido casou com a nota: confira item a item.'}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className={`min-w-0 flex-1 basis-64 ${texto2}`}>
            Marque cada item que chegou. O que ficar sem marcar é registrado como <b className="text-foreground">não veio</b> e não entra no estoque.
            Acerte o valor unitário pelo que está na nota e diga <b className="text-foreground">de onde veio</b> cada item: sai uma conta a pagar por fornecedor.
            A validade só é exigida no produto com <b className="text-foreground">validade obrigatória</b>; quem não souber marca “não sei” e ela fica pendente.
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => marcarTodos(!todos)}>{todos ? 'Desmarcar todos' : 'Marcar todos'}</Button>
        </div>
        <div className="overflow-x-auto rounded-lg border border-border">
          {/* Abaixo de 1024 px a tabela vira blocos — um por item, com o título de cada coluna em
              cima do campo: nada rola para o lado. */}
          <table className="block w-full border-collapse lg:table lg:min-w-[800px]">
            <caption className="sr-only">Conferência dos itens da compra</caption>
            <thead className="hidden lg:table-header-group">
              <tr className={`border-b border-border bg-secondary text-left text-xs uppercase tracking-wide ${texto2}`}>
                <th scope="col" className="px-3 py-2">Recebido · item</th>
                <th scope="col" className="px-3 py-2">Pedido</th>
                <th scope="col" className="px-3 py-2">Chegou *</th>
                <th scope="col" className="px-3 py-2">Valor un.</th>
                <th scope="col" className="px-3 py-2">Validade</th>
                <th scope="col" className="px-3 py-2">Lote</th>
              </tr>
            </thead>
            <tbody className="block lg:table-row-group">
              {itens.map((it, n) => {
                const c = conf[it.id];
                const pedida = Number(it.quantidade);
                const rec = Number(c.qtdRecebida);
                const faltou = c.qtdRecebida !== '' ? quantoFaltou(pedida, rec) : 0;
                const veioMais = c.qtdRecebida !== '' && rec > pedida;
                const titulo = nomeDeCompra(it); // o que vem escrito na caixa e na nota
                const marcas = marcasDe(it);
                const pedido = textoDaMarcaPedida(it);
                // O valor do pedido só vem para quem vê valores em R$: é contra ele que a tela avisa a mudança.
                const valorDoPedido = it.custoUnitario != null ? Number(it.custoUnitario) : null;
                const valorMudou = valorDoPedido != null && c.custoUnitario !== '' && Math.abs(Number(c.custoUnitario) - valorDoPedido) > 1e-9;
                // Sem o marcador, os campos da mercadoria somem (empilhado) ou viram traço (tabela):
                // não há o que conferir. Empilhado: quantidade e validade lado a lado a partir de 640 px.
                const fora = 'hidden lg:table-cell lg:px-3 lg:py-2';
                const meia = c.recebido ? 'col-span-2 sm:col-span-1 lg:px-3 lg:py-2' : fora;
                const daBebida = c.recebido ? bebida.linhas.find((l) => l.linhaId === it.id) : undefined;
                const esperaABebida = c.recebido && !!it.destilado && !bebida.entrada;
                // Embaixo do item, na largura toda: se veio com problema (compras prontas) e a prova da bebida. A divisa vem depois da última.
                const daGarrafa = !!daBebida || esperaABebida;
                const perguntaDoProblema = c.recebido && comprasLigadas;
                const divisa = 'border-b border-border last:border-b-0';
                // Do fornecedor do pedido, o servidor já disse o CNPJ e se ele já vendeu; de outro, a tela sabe o que está no cadastro.
                const vendedor: VendedorDaLinha | null = !c.deOnde
                  ? null
                  : c.deOnde === doPedido && bebida.entrada?.vendedor
                    ? bebida.entrada.vendedor
                    : { nome: nomeDoFornecedor(c.deOnde), cnpj: forns.find((f) => f.id === c.deOnde)?.cnpj };
                return (
                  <Fragment key={it.id}>
                  <tr className={`grid grid-cols-2 gap-x-3 gap-y-2 p-3 align-top lg:table-row lg:p-0 ${c.recebido ? 'bg-ok/10' : ''} ${daGarrafa || perguntaDoProblema ? '' : divisa}`}>
                    <td className="col-span-2 lg:px-3 lg:py-2">
                      <label className="flex min-h-11 cursor-pointer items-start gap-3">
                        <input id={`recebido-${it.id}`} type="checkbox" className="mt-0.5 h-6 w-6 flex-none accent-primary" checked={c.recebido}
                          {...(n === 0 ? { 'data-foco-inicial': true } : {})}
                          aria-label={`Recebido: ${titulo}`} onChange={(e) => mudar(it.id, { recebido: e.target.checked })} />
                        <span className="min-w-0">
                          <span className="block break-words font-semibold">{titulo}</span>
                          {pedido && <span className="block break-words text-xs font-semibold">{pedido}</span>}
                          {it.validadeObrigatoria && <span className="mt-0.5 block"><Selo tom="aviso">validade obrigatória</Selo></span>}
                          <span className={`block break-words text-xs ${texto2}`}>{nomeDeApoio(it) ? `No estoque: ${nomeDeApoio(it)} · ` : ''}{it.unidadeMedida}</span>
                          <span className="block text-xs font-bold">{c.recebido ? '✓ Recebido' : 'Não marcado'}</span>
                        </span>
                      </label>
                      {c.recebido && marcas.length >= 2 && (
                        <div className="mt-1.5 space-y-1 pl-9">
                          <Label htmlFor={`veio-${it.id}`} className="text-xs">Marca que veio</Label>
                          <Select id={`veio-${it.id}`} className="w-full max-w-60" value={c.marcaRecebida} onChange={(e) => mudar(it.id, { marcaRecebida: e.target.value })}>
                            {!it.marca && <option value="">— não informada —</option>}
                            {marcas.map((m) => (
                              <option key={m} value={m}>{m}{m === it.marca ? ' (pedida)' : m === it.marcaAlternativa ? ' (2ª opção)' : ''}</option>
                            ))}
                          </Select>
                        </div>
                      )}
                      {c.recebido && (
                        <div className="mt-1.5 space-y-1 pl-9">
                          <Label htmlFor={`de-onde-${it.id}`} className="text-xs">De onde veio</Label>
                          <Select id={`de-onde-${it.id}`} className="w-full max-w-60" value={c.deOnde}
                            onChange={(e) => {
                              if (e.target.value === NOVO_FORNECEDOR) { setNovoPara(it.id); setNomeNovo(''); return; }
                              mudar(it.id, { deOnde: e.target.value });
                            }}>
                            {!doPedido && <option value="">— não informado (sem conta a pagar) —</option>}
                            {forns.map((f) => <option key={f.id} value={f.id}>{f.nome}{f.id === doPedido ? ' (do pedido)' : ''}</option>)}
                            {podeCadastrar && <option value={NOVO_FORNECEDOR}>＋ cadastrar novo</option>}
                          </Select>
                          {novoPara === it.id && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Input value={nomeNovo} onChange={(e) => setNomeNovo(e.target.value)} placeholder="Nome do fornecedor ou mercado" maxLength={120}
                                aria-label={`Nome do novo fornecedor de ${titulo}`} className="min-w-0 flex-1 basis-40 text-sm" autoFocus
                                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); cadastrarFornecedor(it.id); } }} />
                              <Button type="button" variant="outline" size="sm" onClick={() => cadastrarFornecedor(it.id)} disabled={criando || !nomeNovo.trim()}>
                                {criando ? 'Cadastrando…' : 'Cadastrar'}
                              </Button>
                              <Button type="button" variant="ghost" size="sm" onClick={() => setNovoPara(null)} disabled={criando}>Cancelar</Button>
                            </div>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="col-span-2 font-mono lg:px-3 lg:py-2"><RotuloDaColuna>Pedido</RotuloDaColuna>{num(pedida)} <span className="font-sans lg:hidden">{it.unidadeMedida}</span></td>
                    <td className={meia}>
                      {c.recebido ? (
                        <>
                          <RotuloDaColuna>Chegou *</RotuloDaColuna>
                          <Input type="number" min={0} step="any" inputMode="decimal" className={`w-full lg:w-28 ${faltou > 0 || veioMais ? 'border-warn' : ''}`} value={c.qtdRecebida}
                            aria-label={`Quantidade que chegou de ${titulo}`} onChange={(e) => mudar(it.id, { qtdRecebida: e.target.value })} />
                          {faltou > 0 && <span className="mt-0.5 block text-xs font-bold">faltaram {num(faltou)}</span>}
                          {veioMais && <span className="mt-0.5 block text-xs font-bold">veio a mais</span>}
                        </>
                      ) : <span className={texto2}>—</span>}
                    </td>
                    <td className={meia}>
                      {c.recebido ? (
                        <>
                          <RotuloDaColuna>Valor unitário (R$)</RotuloDaColuna>
                          <Input type="number" min={0} step="any" inputMode="decimal" className={`w-full lg:w-28 ${valorMudou ? 'border-warn' : ''}`} value={c.custoUnitario} placeholder="da nota"
                            aria-label={`Valor unitário de ${titulo}, pela nota`} onChange={(e) => mudar(it.id, { custoUnitario: e.target.value })} />
                          {valorMudou && <span className="mt-0.5 block text-xs font-bold">pedido: {brl(valorDoPedido)}</span>}
                        </>
                      ) : <span className={texto2}>—</span>}
                    </td>
                    <td className={meia}>
                      {c.recebido ? (
                        <>
                          <RotuloDaColuna>{it.validadeObrigatoria ? 'Validade *' : 'Validade (opcional)'}</RotuloDaColuna>
                          <Input type="date" className="w-full lg:w-44" value={c.validade} disabled={c.indefinida || c.naoSei} aria-label={`Validade de ${titulo}`} onChange={(e) => mudar(it.id, { validade: e.target.value })} />
                          <label className={`mt-1 flex min-h-8 items-center gap-1.5 text-xs ${texto2}`}>
                            <input type="checkbox" className="h-4 w-4 accent-primary" checked={c.indefinida} aria-label={`Sem validade: ${titulo}`} onChange={(e) => mudar(it.id, { indefinida: e.target.checked, naoSei: false, validade: '' })} />
                            sem validade
                          </label>
                          {it.validadeObrigatoria && (
                            <label className={`flex min-h-8 items-center gap-1.5 text-xs ${texto2}`}>
                              <input type="checkbox" className="h-4 w-4 accent-primary" checked={c.naoSei} aria-label={`Não sei a validade: ${titulo}`} onChange={(e) => mudar(it.id, { naoSei: e.target.checked, indefinida: false, validade: '' })} />
                              não sei
                            </label>
                          )}
                          {c.naoSei && <span className="mt-0.5 block text-xs font-bold">a validade fica pendente: o item entra no estoque e o pedido mostra “validade pendente”</span>}
                        </>
                      ) : <span className={texto2}>—</span>}
                    </td>
                    <td className={meia}>
                      {daBebida || esperaABebida ? (
                        <>
                          <RotuloDaColuna>Lote</RotuloDaColuna>
                          <span className={`block text-xs lg:w-24 ${texto2}`}>o do rótulo, abaixo</span>
                        </>
                      ) : c.recebido ? (
                        <>
                          <RotuloDaColuna>Lote</RotuloDaColuna>
                          <Input className="w-full lg:w-36" value={c.loteCodigo} placeholder="opcional" aria-label={`Código do lote de ${titulo}`} onChange={(e) => mudar(it.id, { loteCodigo: e.target.value })} />
                        </>
                      ) : <span className={texto2}>—</span>}
                    </td>
                  </tr>
                  {perguntaDoProblema && (
                    <tr className={`block bg-ok/10 lg:table-row ${daGarrafa ? '' : divisa}`}>
                      <td colSpan={6} className="block space-y-1 px-3 pb-3 lg:table-cell lg:pl-12">
                        <Label htmlFor={`problema-${it.id}`} className="text-xs">Veio com problema?</Label>
                        <Select id={`problema-${it.id}`} className="w-full max-w-60" value={c.problema} onChange={(e) => mudar(it.id, { problema: e.target.value })}>
                          <option value="">Não, chegou certo</option>
                          {PROBLEMAS.map((p) => <option key={p.valor} value={p.valor}>{p.nome}</option>)}
                        </Select>
                        {c.problema && (
                          <CampoDeFoto nome={`foto de ${titulo}`} endereco={c.foto || null} ocupado={salvando} semFoto="Dá para receber sem ela."
                            dica="Com a foto, a conversa com o fornecedor fica mais curta."
                            aoChegar={(foto) => mudar(it.id, { foto })} aoTirar={() => mudar(it.id, { foto: '' })} />
                        )}
                      </td>
                    </tr>
                  )}
                  {daGarrafa && (
                    <tr className={`block bg-ok/10 lg:table-row ${divisa}`}>
                      <td colSpan={6} className="block p-3 pt-0 lg:table-cell">
                        {daBebida && bebida.entrada ? (
                          <ProvaDoDestilado id={`bebida-${it.id}`} linha={daBebida} quantidade={rec > 0 ? rec : pedida} custo={custoDigitado(c.custoUnitario) ?? valorDoPedido}
                            vendedor={vendedor} pessoas={bebida.entrada.pessoas} campos={bebida.provas[it.id]} ocupado={salvando}
                            seDevolver="O item fica como não veio neste pedido: não entra no estoque nem na conta. Separe tudo até a coleta."
                            aoMudar={(novo) => {
                              setErro('');
                              // A mesma nota costuma trazer as outras bebidas do mesmo vendedor.
                              bebida.mudar(it.id, novo, itens.filter((o) => conf[o.id].deOnde === c.deOnde).map((o) => o.id));
                            }}
                            aoDevolver={() => {
                              setErro('');
                              mudar(it.id, { recebido: false });
                              levarOFoco(`recebido-${it.id}`);
                              toast.success(`${comMedida(rec > 0 ? rec : pedida, it.unidadeMedida ?? '')} de ${titulo} fora deste recebimento. Separe até a coleta.`);
                            }} />
                        ) : bebida.falhou ? (
                          <Faixa tom="critico" texto={bebida.falhou} alerta>
                            <Button type="button" variant="outline" className="mt-2" onClick={bebida.reler}>Tentar de novo</Button>
                          </Faixa>
                        ) : (
                          <p role="status" className={texto2}>Abrindo a conferência da bebida…</p>
                        )}
                      </td>
                    </tr>
                  )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className={`text-xs ${texto2}`}>O código do lote é opcional, mas é ele que permite separar a mercadoria numa troca ou num recall sem abrir embalagem.</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="conf-nota">Número da nota (opcional)</Label>
          <Input id="conf-nota" value={notaRef} onChange={(e) => setNotaRef(e.target.value)} maxLength={60} placeholder="Ex.: NF 4471" autoComplete="off" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="conf-venc">Data de pagamento</Label>
          <Input id="conf-venc" type="date" value={vencimento} onChange={(e) => setVencimento(e.target.value)} aria-describedby="conf-venc-ajuda" />
          <p id="conf-venc-ajuda" className={`text-xs ${texto2}`}>Gera a conta a pagar de cada fornecedor pelo valor CONFERIDO. Em branco, usa o prazo cadastrado de cada um.</p>
        </div>
        </div>
        {erro && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 font-medium">{erro}</p>}
      </div>
    </Dialogo>
  );
}
