'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SkeletonList } from '@/components/ui/skeleton';
import { Faixa } from '@/components/convocacao/pecas';
import { texto2 } from '@/components/ui/lista';
import { periodo } from '@/lib/regras-da-escala';
import { quantosDias, type ModoDaMontagem, type Montagem, type RegraQueTrava } from '@/lib/escala-montagem';
import type { ItemDaConversa } from '@/lib/conversa-da-escala';
import { FormularioDaMontagem, type PedidoDaTela } from './formulario';
import { NaoCabeNaEscala } from './nao-cabe';
import { PreviaDaEscala } from './previa';
import { EscalaPublicada } from './publicada';
import { QuemFicouDeFora } from './quem-ficou-de-fora';

// ESCALAS › MONTAR ESCALA (fase E2 da escala montada pela conversa; protótipo `mockups/regem-escala-pela-conversa.html`, abas
// "Montar pela conversa" — a parte sem IA — e "Prévia e publicar"; aprovado em 21/12/2026; mig 606). O pedido abre uma montagem no
// servidor e a tela acompanha pelo id (que fica no endereço: recarregar a página não perde a prévia). Nada vai para a Escala antes
// do "Publicar", com o PIN de aprovação. Quem decide tudo é o servidor.

const ACOMPANHA_MS = 1_500;
const CONFERE_MS = 60_000;
const mensagem = (e: unknown, padrao: string) => (e instanceof Error && e.message ? e.message : padrao);

export type ErroDoPedido = { texto: string; montagemId?: string; pessoas?: { id: string; nome: string | null; motivo: string }[] };

export function MontarEscala() {
  const [id, setId] = useState<string | null>(null);
  const [busca, setBusca] = useState<string | null>(null); // o endereço, lido só no navegador
  const [m, setM] = useState<Montagem | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [inicial, setInicial] = useState<Omit<PedidoDaTela, 'lojaId'> | null>(null);
  const [pedindo, setPedindo] = useState(false);
  const [erroDoPedido, setErroDoPedido] = useState<ErroDoPedido | null>(null);
  // A conversa mora aqui: ir à prévia e voltar não a perde. Ela é de uma loja, e só da memória desta tela.
  const [conversa, setConversa] = useState<{ lojaId: string; itens: ItemDaConversa[] }>({ lojaId: '', itens: [] });
  const leitura = useRef(soAMaisNova()).current;
  const tentativa = useRef<{ assinatura: string; chave: string } | null>(null);
  const topo = useRef<HTMLDivElement>(null);

  const mostrar = useCallback((novo: string | null) => {
    window.history.replaceState(null, '', novo ? `${window.location.pathname}?montagem=${encodeURIComponent(novo)}` : window.location.pathname);
    setErro(null);
    setErroDoPedido(null);
    setM(null);
    setId(novo);
  }, []);

  useEffect(() => {
    setId(new URLSearchParams(window.location.search).get('montagem'));
    setBusca(window.location.search);
  }, []);

  const ler = useCallback(() => {
    if (!id) return;
    void leitura(
      () => api.escalaMontagem(id),
      (r) => {
        setErro(null);
        setM(r);
      },
      (e) => {
        if (e instanceof ApiError && e.code === 'MONTAGEM_NAO_ENCONTRADA') {
          toast.info('Esta montagem não está mais guardada. Monte de novo.');
          mostrar(null);
        } else setErro(mensagem(e, 'Não deu para ler a montagem agora.'));
      },
    );
  }, [id, leitura, mostrar]);
  useEffect(() => {
    ler();
    return () => leitura.invalidar();
  }, [ler, leitura]);

  // Montando: acompanha. Pronta: de minuto em minuto, para avisar se alguém mudou a escala enquanto a prévia estava aberta.
  const situacao = m?.situacao ?? null;
  useEffect(() => {
    if (situacao === 'montando') return lerComAbaVisivel(ler, ACOMPANHA_MS);
    if (situacao === 'pronta') return lerComAbaVisivel(ler, CONFERE_MS);
  }, [situacao, ler]);
  // O resultado chegou: o leitor de tela e quem rolou a página voltam ao começo dele.
  const antes = useRef<string | null>(null);
  useEffect(() => {
    if (antes.current === 'montando' && situacao && situacao !== 'montando') topo.current?.focus();
    antes.current = situacao;
  }, [situacao]);

  const montar = useCallback(
    async (p: PedidoDaTela) => {
      // O mesmo pedido sem resposta (a rede caiu) vai de novo com a mesma chave: não monta duas vezes (V149).
      const assinatura = JSON.stringify(p);
      const chave = tentativa.current?.assinatura === assinatura ? tentativa.current.chave : uuid();
      tentativa.current = { assinatura, chave };
      setInicial({ de: p.de, ate: p.ate, pessoas: p.pessoas, modo: p.modo });
      setPedindo(true);
      setErroDoPedido(null);
      try {
        const r = await api.escalaMontar({ ...p, chave });
        tentativa.current = null;
        mostrar(r.id);
      } catch (e) {
        const semResposta = !(e instanceof ApiError) || e.status === 0 || e.status >= 500;
        if (!semResposta) tentativa.current = null;
        const d = (e instanceof ApiError ? e.details : null) as { montagemId?: string; pessoas?: ErroDoPedido['pessoas'] } | null;
        setErroDoPedido({ texto: mensagem(e, 'Não deu para montar agora.'), montagemId: d?.montagemId ?? undefined, pessoas: d?.pessoas });
      } finally {
        setPedindo(false);
      }
    },
    [mostrar],
  );

  const doMesmo = (x: Montagem, modo: ModoDaMontagem = x.modo): PedidoDaTela => ({ lojaId: x.loja.id, de: x.de, ate: x.ate, pessoas: x.pessoas, modo });
  const deNovo = (x: Montagem, modo?: ModoDaMontagem) => void montar(doMesmo(x, modo));
  const voltar = (x: Montagem | null) => {
    if (x) setInicial({ de: x.de, ate: x.ate, pessoas: x.pessoas, modo: x.modo });
    mostrar(null);
  };
  /** A saída "Virar preferência": muda a regra (com a versão que a montagem leu) e monta de novo o mesmo período. */
  const virarPreferencia = async (x: Montagem, r: Pick<RegraQueTrava, 'regraId' | 'versao'>) => {
    if (!r.versao || pedindo) return;
    setPedindo(true);
    setErroDoPedido(null);
    try {
      await api.escalaMudarRegra(r.regraId, { versao: r.versao, forca: 'preferencia' });
      toast.success('A regra virou preferência. Montando de novo…');
    } catch (e) {
      setErroDoPedido({ texto: mensagem(e, 'Não deu para mudar a regra agora.') });
      setPedindo(false);
      return;
    }
    await montar(doMesmo(x));
  };

  if (busca === null) return <SkeletonList rows={4} />;
  if (!id)
    return (
      <FormularioDaMontagem
        inicial={inicial}
        busca={busca}
        montando={pedindo}
        erro={erroDoPedido}
        conversa={conversa}
        aoConversar={(lojaId, f) => setConversa((c) => ({ lojaId, itens: f(c.lojaId === lojaId ? c.itens : []) }))}
        aoMontar={(p) => void montar(p)}
        aoAbrir={mostrar}
      />
    );
  if (!m)
    return erro ? (
      <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm">
        <span className="min-w-0 flex-1 basis-56">
          <b className="block">Não deu para ler a montagem agora.</b>
          {erro}
        </span>
        <Button variant="outline" onClick={ler}>
          Tentar de novo
        </Button>
        <Button variant="outline" onClick={() => voltar(null)}>
          Voltar
        </Button>
      </div>
    ) : (
      <SkeletonList rows={4} />
    );

  const recusa = erroDoPedido && (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
      <span className="min-w-0 flex-1 basis-56 break-words">
        {erroDoPedido.texto}
        {erroDoPedido.pessoas?.map((x) => (
          <span key={x.id} className="block">
            <b>{x.nome ?? 'Uma pessoa'}</b>: {x.motivo}
          </span>
        ))}
      </span>
      {erroDoPedido.montagemId && (
        <Button size="sm" variant="outline" onClick={() => mostrar(erroDoPedido.montagemId as string)}>
          Acompanhar
        </Button>
      )}
    </div>
  );
  return (
    <div ref={topo} tabIndex={-1} className="space-y-4 outline-none" data-situacao={m.situacao}>
      {recusa}
      {erro && m.situacao === 'montando' && (
        <p role="status" className={`text-sm ${texto2}`}>
          Sem resposta do servidor. Continuo tentando…
        </p>
      )}

      {m.situacao === 'montando' && (
        <Card className="space-y-3 p-5" role="status">
          <p className="font-display text-lg font-bold">Montando a escala…</p>
          <p className="text-sm">
            Testando as combinações de {m.pessoas.length} {m.pessoas.length === 1 ? 'pessoa' : 'pessoas'} em {quantosDias(m.de, m.ate)} dias ({periodo(m.de, m.ate)}). Leva alguns segundos;
            com muita gente, até um minuto.
          </p>
          <div className="h-2 overflow-hidden rounded-full bg-secondary" aria-hidden="true">
            <div className="h-full w-1/3 animate-pulse rounded-full bg-primary motion-reduce:animate-none" />
          </div>
          <p className={`text-sm ${texto2}`}>Nada muda na escala enquanto isso. Pode sair desta tela: a montagem fica guardada.</p>
        </Card>
      )}

      {m.situacao === 'erro' && (
        <Card className="space-y-3 p-5">
          <Faixa tom="critico" titulo="A escala não foi montada" alerta>
            {m.texto}
            {m.fora && m.fora.length > 0 && <QuemFicouDeFora fora={m.fora} />}
          </Faixa>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => deNovo(m)} disabled={pedindo}>
              {pedindo ? 'Montando…' : 'Tentar de novo'}
            </Button>
            <Button variant="outline" onClick={() => voltar(m)}>
              Mudar o período ou as pessoas
            </Button>
          </div>
        </Card>
      )}

      {m.situacao === 'nao_cabe' && m.naoCabe && (
        <NaoCabeNaEscala m={m} naoCabe={m.naoCabe} ocupado={pedindo} aoVoltar={() => voltar(m)} aoVirarPreferencia={(r) => void virarPreferencia(m, r)} />
      )}

      {m.situacao === 'pronta' && m.previa && (
        <PreviaDaEscala
          m={m}
          previa={m.previa}
          ocupado={pedindo}
          aoVoltar={() => voltar(m)}
          aoMontarDeNovo={(modo) => deNovo(m, modo)}
          aoVirarPreferencia={(r) => void virarPreferencia(m, r)}
          aoReler={ler}
        />
      )}

      {m.situacao === 'publicada' && m.publicacao && <EscalaPublicada m={m} p={m.publicacao} aoMontarOutro={() => mostrar(null)} />}

      {((m.situacao === 'pronta' && !m.previa) || (m.situacao === 'nao_cabe' && !m.naoCabe) || (m.situacao === 'publicada' && !m.publicacao)) && (
        <Card className="space-y-3 p-5">
          <Faixa tom="aviso" titulo="Esta montagem foi feita por uma versão diferente do Regem." alerta>
            Monte de novo para ver a prévia.
          </Faixa>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => voltar(m)}>Montar de novo</Button>
            <Link href="/escala" className={buttonVariants({ variant: 'outline' })}>
              Ver a Escala
            </Link>
          </div>
        </Card>
      )}
    </div>
  );
}
