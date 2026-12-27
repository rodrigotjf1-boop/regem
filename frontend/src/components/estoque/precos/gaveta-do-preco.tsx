'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiCompras } from '@/lib/api-compras-prontas';
import type { PrecoNaGaveta, SituacaoDoPreco } from '@/lib/compras-prontas';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Button } from '@/components/ui/button';
import { ListaDados, NomeComApoio, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { Faixa, type TomDaFaixa } from '@/components/fiscal/conferencia/faixa';
import { BOTAO_DO_PE, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { NovaCotacao, type CotacaoAAbrir } from '@/components/compras/cotacao/nova-cotacao';
import { PrecoPublico, type EscolhaNoMercado } from './preco-publico';

// A GAVETA DO PREÇO DE UM INSUMO (protótipo `mockups/regem-compras-e-fornecedores.html`, "Preços e cotação" › Abrir): o que mudou, as
// últimas notas, o preço público, o que isso fez em cada prato e no mês. Daqui a pessoa pede a cotação do insumo; o que ela responde é só
// isto: qual é o produto na Conab, e que um fornecedor só é de propósito.

type Estado = { tipo: 'carregando' } | { tipo: 'erro'; msg: string; sumiu: boolean } | { tipo: 'pronto'; p: PrecoNaGaveta };
const TOM: Record<PrecoNaGaveta['topo']['tom'], TomDaFaixa> = { critico: 'critico', aviso: 'aviso', ouro: 'marca', ok: 'ok' };
/** Nestas, comparar com outro fornecedor é o próximo passo. */
const PEDE_COTACAO: readonly SituacaoDoPreco[] = ['subiu', 'aos_poucos', 'um_so'];

export function GavetaDoPreco({ itemId, nome, podeMudar, voltarPara, aoFechar, aoMudar, aoCotar, aoCriarCotacao }: {
  itemId: string;
  nome: string;
  podeMudar: boolean;
  voltarPara: string;
  aoFechar: () => void;
  aoMudar: () => void;
  /** Abre a cotação deste insumo: a que nasceu agora, ou a que já existia. */
  aoCotar: (c: CotacaoAAbrir) => void;
  /** Uma cotação nasceu depois de a pessoa desistir de esperar: a lista delas relê. */
  aoCriarCotacao: () => void;
}) {
  const idDoTopo = `${useId()}-topo`;
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [ocupado, setOcupado] = useState(false);
  const [cotando, setCotando] = useState(false);
  const irPara = useLevarOFoco();
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    setEstado({ tipo: 'carregando' });
    void ler(
      () => apiCompras.preco(itemId),
      (r) => setEstado({ tipo: 'pronto', p: r }),
      (e) => setEstado({ tipo: 'erro', msg: handleApiError(e, 'Não consegui abrir os preços deste insumo agora.'), sumiu: e instanceof ApiError && e.status === 404 }),
    );
  }, [itemId, ler]);
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);

  /** A resposta da porta já é a gaveta de agora: a conta mudou com a escolha. */
  async function responder(acao: () => Promise<PrecoNaGaveta>, feito: string) {
    if (ocupado) return;
    setOcupado(true);
    try {
      const novo = await acao();
      setEstado({ tipo: 'pronto', p: novo });
      toast.success(feito);
      aoMudar();
      irPara(idDoTopo);
    } catch (e) {
      toast.error(handleApiError(e, 'Não consegui guardar agora. Nada mudou.'));
    } finally {
      setOcupado(false);
    }
  }
  const escolherNoMercado = (escolha: EscolhaNoMercado) =>
    void responder(() => apiCompras.ligarAoMercado(itemId, escolha), escolha.fonte === null ? 'Desfeito.' : escolha.fonte === 'nenhum' ? 'Anotado: ele não tem preço público.' : 'Produto confirmado. O preço público entrou na conta.');
  const deProposito = (vale: boolean) =>
    void responder(() => apiCompras.deProposito(itemId, vale), vale ? 'Anotado: um fornecedor só, por escolha da loja.' : 'Certo: volto a avisar.');

  const p = estado.tipo === 'pronto' ? estado.p : null;
  return (
    <>
      <Gaveta media titulo={p?.nome ?? nome} aoFechar={aoFechar} voltarPara={voltarPara}
        rodape={
          <>
            {p?.situacoes.includes('um_so') && podeMudar && (
              <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={ocupado} onClick={() => deProposito(true)}>É de propósito</Button>
            )}
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoFechar}>Fechar</Button>
            {p && podeMudar && (
              <Button type="button" variant={p.situacoes.some((s) => PEDE_COTACAO.includes(s)) ? 'default' : 'outline'} className={BOTAO_DO_PE} onClick={() => setCotando(true)}>Pedir cotação</Button>
            )}
          </>
        }>
        {estado.tipo === 'carregando' && (
          <div aria-busy="true">
            <p className="sr-only" role="status">Carregando os preços do insumo…</p>
            <SkeletonList rows={5} />
          </div>
        )}
        {estado.tipo === 'erro' && (
          <div role="alert" className="space-y-3 text-sm">
            <p className="break-words">{estado.msg}</p>
            {!estado.sumiu && <Button type="button" variant="outline" onClick={carregar}>Tentar de novo</Button>}
          </div>
        )}
        {p && (
          <div className="space-y-4" data-preco={p.situacoes[0]}>
            <p className={`break-words text-sm ${texto2}`}>{p.fornecedor ? `${p.fornecedor} · ` : ''}Preço d{p.por}</p>
            <Faixa id={idDoTopo} tom={TOM[p.topo.tom]} titulo={p.topo.titulo} texto={p.topo.texto} />
            <Secao titulo={p.notas.length === 1 ? 'A última nota' : 'As últimas notas'}>
              <ul className="space-y-3">
                {p.notas.map((n, i) => (
                  <li key={i} className="text-sm">
                    <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span className="font-mono">{n.dia}</span>
                      <b className="whitespace-nowrap font-mono">{n.preco}</b>
                    </span>
                    <span aria-hidden="true" className="mt-1 block h-2 rounded-full bg-secondary">
                      <span className="block h-2 rounded-full bg-primary" style={{ width: `${n.parte}%` }} />
                    </span>
                    <span className={`mt-0.5 block break-words text-xs ${texto2}`}>
                      {[n.mudou, n.fornecedor, n.aCaminho ? 'a mercadoria ainda não entrou no estoque' : null].filter(Boolean).join(' · ')}
                    </span>
                  </li>
                ))}
              </ul>
              {p.tambem && <p className={`break-words text-sm ${texto2}`}>{p.tambem}</p>}
            </Secao>
            <PrecoPublico preco={p} podeMudar={podeMudar} ocupado={ocupado} aoEscolher={escolherNoMercado} />
            {p.pratos && (
              <Secao titulo="O que pesa no prato">
                <p className={`break-words text-sm ${texto2}`}>{p.pratos.onde}</p>
                <ListaDados
                  legenda={`O custo e a sobra dos pratos com ${p.nome}, antes e agora`}
                  linhas={p.pratos.linhas}
                  chave={(x) => `${x.loja ?? ''} ${x.nome}`}
                  nome={(x) => x.nome}
                  colunas={[
                    { titulo: 'Prato', celula: (x) => <NomeComApoio nome={x.nome} apoio={[x.loja, x.leva, x.vende].filter(Boolean).join(' · ')} /> },
                    { titulo: 'Custo', celula: (x) => <DePara {...x.custo} /> },
                    { titulo: 'Sobra', celula: (x) => <DePara {...x.sobra} /> },
                  ]}
                />
                {p.pratos.outros && <p className={`break-words text-xs ${texto2}`}>{p.pratos.outros}</p>}
              </Secao>
            )}
            <Secao titulo="No mês">
              <Pares>
                {p.mes.aMais && (
                  <Par rotulo={p.mes.aMais.rotulo}>
                    {p.mes.aMais.valor && <span className="block font-mono">{p.mes.aMais.valor}</span>}
                    <span className={p.mes.aMais.valor ? `block text-xs ${texto2}` : 'block'}>{p.mes.aMais.conta}</span>
                  </Par>
                )}
                <Par rotulo="Peso no gasto com insumos">
                  <span className="block font-mono">{p.mes.peso.valor}</span>
                  <span className={`block text-xs ${texto2}`}>{p.mes.peso.conta}</span>
                </Par>
                <Par rotulo="Quem vende">{p.mes.quemVende}</Par>
              </Pares>
            </Secao>
            {p.umSo && (
              <Faixa tom="neutro" texto={p.umSo}>
                {podeMudar && (
                  <Button type="button" variant="outline" size="sm" className={`mt-2 bg-card ${BOTAO_DO_PE}`} disabled={ocupado} onClick={() => deProposito(false)}>Voltar a avisar</Button>
                )}
              </Faixa>
            )}
          </div>
        )}
      </Gaveta>
      {p && cotando && <NovaCotacao itemId={itemId} nome={p.nome} voltarPara={idDoTopo} aoFechar={() => setCotando(false)} aoAbrir={aoCotar} aoCriarSozinha={aoCriarCotacao} />}
    </>
  );
}

const DePara = ({ antes, agora }: { antes: string; agora: string }) => (
  <span className="font-mono">
    <span className="whitespace-nowrap">{antes}</span>
    <span aria-hidden="true"> → </span>
    <span className="sr-only"> passou a </span>
    <b className="whitespace-nowrap">{agora}</b>
  </span>
);
