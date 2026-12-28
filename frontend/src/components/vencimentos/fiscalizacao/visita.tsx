'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { apiFiscal } from '@/lib/api-fiscalizacao';
import { ORGAOS, type LojaNaTela, type Orgao } from '@/lib/fiscalizacao';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { uuid } from '@/lib/uuid';
import { momentoDe, type Momento, type VisitaNaTela } from '@/lib/visita-do-fiscal';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { texto2 } from '@/components/ui/lista';
import { FaixaDe, Quadrinho } from '@/components/dados-da-loja/pecas';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import { Carregando, DeAntes, NaoAbriu, useLista } from '../governo/leitura';
import { JanelaDaMensagem, RecadoDoErro } from '../governo/pecas';
import { OComeco, useComeco, type Inicio } from './comeco-da-visita';
import { FotosPorMandar, useFotosDaVisita } from './fotos-da-visita';
import { GuardarOPapel } from './guardar-o-papel';
import { CorrigirQuemVeio, JanelaDaPergunta, JanelaFoiEngano, JanelaNaoDeixou, JanelaQuemE } from './janelas-da-visita';
import { Agora, NaoFaca, OQueFicouAnotado, OsMomentos, type JanelaDaVisita } from './o-que-fazer';
import { PapeisParaMostrar } from './papeis-para-mostrar';
import { useEnvio, useFocoDeVolta } from './pecas';
import { QuemVeio } from './quem-veio';

// "O FISCAL ESTÁ AQUI" (fase QF2; protótipo `mockups/regem-quando-o-fiscal-chega.html`; QF-1, QF-2 e QF-12): a tela que a loja usa com o fiscal ao lado. Ela diz se o
// presidente já sabe, o que fazer e o que não fazer em cada momento, e os papéis para mostrar. Nada do que orienta espera o servidor: sem internet, os textos continuam.

export const TITULO_DA_VISITA = 'fiscal-visita-titulo';
/** O aviso ao presidente sai em até um minuto: a tela confere sozinha. */
const DE_NOVO_MS = 15_000;
/** Os papéis mudam pouco durante a visita. Na volta de outra aba, eles leem na hora. */
const PAPEIS_DE_NOVO_MS = 120_000;
const SEM_FILTRO = {};

export function OFiscalEstaAqui({ presidente, inicio, lojas, aoIr, aoAbrirOPapel, aoMudar, aoSair }: {
  presidente: boolean;
  inicio: Inicio;
  /** Para dizer o nome da loja antes de a visita responder. */
  lojas: readonly { id: string; nome: string }[];
  /** Chegou outro fiscal: a visita dele entra no lugar desta, que continua aberta. */
  aoIr: (inicio: Inicio) => void;
  aoAbrirOPapel: (id: string) => void;
  /** A visita começou: as listas leem de novo. */
  aoMudar: () => void;
  aoSair: () => void;
}) {
  const [id, setId] = useState(inicio.tipo === 'aberta' ? inicio.id : null);
  const [momento, setMomento] = useState<Momento | null>(inicio.tipo === 'nova' ? 'chegou' : null);
  const [janela, setJanela] = useState<JanelaDaVisita | null>(null);
  // O papel fotografado não se perde se outra pessoa disser, no meio, como a visita terminou.
  const [oPapelDe, setOPapelDe] = useState<{ v: VisitaNaTela; lojas: LojaNaTela[] } | null>(null);
  const comeco = useComeco(inicio, (nova) => {
    setId(nova);
    aoMudar();
  });

  // A leitura leva a visita que a tela conhecia ao pedir: uma lista pedida antes não prova que ela acabou.
  const conhecida = useRef(id);
  conhecida.current = id;
  const { l, carregar } = useLista(
    async () => {
      const sabia = conhecida.current;
      return { ...(await apiFiscal.visitas()), sabia };
    },
    SEM_FILTRO,
    0,
    !!id,
  );
  useEffect(() => (id ? lerComAbaVisivel(carregar, DE_NOVO_MS) : undefined), [id, carregar]);
  const lida = l.tipo === 'ok' ? l.v : null;
  const v = lida?.visitas.find((x) => x.id === id) ?? null;
  const acabou = !!lida && !!id && lida.sabia === id && !v;
  const [naoLeu, setNaoLeu] = useState(false);
  useEffect(() => {
    if (l.tipo !== 'lendo') setNaoLeu(l.tipo === 'erro');
  }, [l]);
  // Quem volta a uma visita entra no momento em que ela está. Depois disso, quem escolhe é a pessoa.
  useEffect(() => {
    if (v) setMomento((m) => m ?? momentoDe(v));
  }, [v]);
  useEffect(() => document.getElementById(TITULO_DA_VISITA)?.focus(), []);

  const vouAgir = useFocoDeVolta(TITULO_DA_VISITA, l);
  const reler = () => {
    vouAgir();
    carregar();
  };
  const orgao: Orgao | null = v?.orgao ?? (inicio.tipo === 'nova' ? inicio.orgao : null);
  const lojaId = v?.lojaId ?? (inicio.tipo === 'nova' ? inicio.lojaId : null) ?? '';
  const { l: papeis, carregar: relerPapeis } = useLista((f) => apiFiscal.mostrar(f.orgao as Orgao, f.lojaId || null), { orgao: orgao ?? '', lojaId }, 0, !!orgao);
  useEffect(() => (orgao ? lerComAbaVisivel(relerPapeis, PAPEIS_DE_NOVO_MS) : undefined), [orgao, relerPapeis]);
  const fotos = useFotosDaVisita(id, reler);
  const envio = useEnvio({ aoFechar: () => undefined, aoMudar: reler });

  const agora = momento ?? 'chegou';
  const loja = v?.loja ?? lojas.find((x) => x.id === lojaId)?.nome;
  const nome = v?.nome ?? ORGAOS.find((o) => o.v === orgao)?.rotulo;
  const daJanela = v && { v, voltarPara: TITULO_DA_VISITA, aoFechar: () => setJanela(null), aoMudar: reler };
  const abrindo = !v && inicio.tipo === 'aberta' && !naoLeu;
  const deAntes = papeis.tipo === 'ok' && papeis.velha;

  return (
    <div className="space-y-4">
      <Button type="button" variant="outline" size="sm" onClick={aoSair}>
        <ArrowLeft className="mr-1 h-4 w-4" aria-hidden="true" />
        Voltar à Fiscalização
      </Button>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <h2 id={TITULO_DA_VISITA} tabIndex={-1} className="font-display text-xl font-bold outline-none">
            O fiscal está aqui
          </h2>
          <p className={`break-words text-sm ${texto2}`}>{[nome, loja].filter(Boolean).join(' · ')}</p>
        </div>
        {v && (
          <Button type="button" variant="outline" size="sm" className={BOTAO_DO_PE} onClick={() => setJanela('corrigir')}>
            Corrigir quem veio
          </Button>
        )}
      </div>

      {acabou ? (
        <EmptyState
          title="Esta visita já acabou"
          description="Outra pessoa já disse como ela terminou."
          action={
            <Button type="button" className={BOTAO_DO_PE} onClick={aoSair}>
              Voltar à Fiscalização
            </Button>
          }
        />
      ) : (
        <>
          <OsMomentos valor={agora} aoMudar={setMomento} />
          <div className="space-y-2">
            {v ? (
              <AsFaixas
                v={v}
                momento={agora}
                presidente={presidente}
                velha={l.tipo === 'ok' && l.velha}
                deAntes={deAntes}
                tentar={() => {
                  carregar();
                  if (deAntes) relerPapeis();
                }}
              />
            ) : naoLeu ? (
              <NaoAbriu tentar={carregar}>Não consegui ver a visita agora. O que fazer continua nesta tela.{!presidente && ' Se o presidente ainda não sabe, ligue para ele e diga quem veio.'}</NaoAbriu>
            ) : (
              inicio.tipo === 'nova' && <OComeco comeco={comeco} presidente={presidente} />
            )}
            <FotosPorMandar fotos={fotos} />
            {v && (v.advogado || (agora === 'foi' && v.deHoje)) && (
              <div className="flex flex-wrap gap-2">
                {agora === 'foi' && v.deHoje && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className={BOTAO_DO_PE}
                    disabled={envio.enviando}
                    onClick={() => void envio.mandar(() => apiFiscal.saiu(v.id, v.versao, !v.saiu), reler)}
                  >
                    {v.saiu ? 'Ele ainda está aqui' : 'Ele saiu agora'}
                  </Button>
                )}
                {v.advogado && (
                  <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} onClick={() => setJanela('advogado')}>
                    Avisar o advogado
                  </Button>
                )}
              </div>
            )}
            <RecadoDoErro erro={envio.erro} />
          </div>
          <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
            <div className="min-w-0 space-y-5">
              {abrindo ? (
                <Carregando oQue="Abrindo a visita…" />
              ) : (
                <Agora
                  momento={agora}
                  orgao={orgao ?? 'outro'}
                  lembrarFotos={lida?.lembrarFotos ?? true}
                  v={v}
                  papeis={papeis.tipo === 'ok' ? papeis.v : null}
                  mede={!!v && !!lida?.medir.includes(v.lojaId)}
                  fotos={fotos}
                  aoAbrir={setJanela}
                  aoFotografarOPapel={() => v && lida && setOPapelDe({ v, lojas: lida.lojas })}
                />
              )}
              <NaoFaca />
            </div>
            <div className="min-w-0 space-y-5">
              <Quadrinho id="fiscal-visita-papeis" titulo="Papéis para mostrar" vazio={null}>
                <PapeisParaMostrar l={!orgao && naoLeu ? { tipo: 'erro' } : papeis} tentar={orgao ? relerPapeis : carregar} />
              </Quadrinho>
              {v && <OQueFicouAnotado v={v} />}
            </div>
          </div>
          {v && (
            <div className="flex flex-wrap gap-2 border-t border-border pt-4">
              <Button type="button" variant="outline" size="sm" className={BOTAO_DO_PE} onClick={() => setJanela('outro')}>
                Chegou outro fiscal
              </Button>
              <Button type="button" variant="outline" size="sm" className={BOTAO_DO_PE} onClick={() => setJanela('engano')}>
                Foi engano
              </Button>
            </div>
          )}
        </>
      )}

      {janela === 'quem' && daJanela && <JanelaQuemE {...daJanela} />}
      {janela === 'pergunta' && daJanela && <JanelaDaPergunta {...daJanela} />}
      {janela === 'corrigir' && daJanela && <CorrigirQuemVeio {...daJanela} />}
      {janela === 'engano' && daJanela && <JanelaFoiEngano {...daJanela} presidente={presidente} aoAcabar={aoSair} />}
      {janela === 'sem_papel' && daJanela && <JanelaNaoDeixou {...daJanela} hoje={lida?.lojas.find((x) => x.id === daJanela.v.lojaId)?.hoje ?? ''} aoAcabar={aoSair} />}
      {janela === 'advogado' && v?.advogado && <JanelaDaMensagem titulo="Avisar o advogado" m={v.advogado} aoFechar={() => setJanela(null)} />}
      {janela === 'outro' && v && (
        <QuemVeio
          titulo="Chegou outro fiscal"
          aviso="Toque em quem chegou. A visita de agora continua aberta."
          lojas={[{ id: v.lojaId, nome: v.loja }]}
          voltarPara={TITULO_DA_VISITA}
          aoEscolher={(quem) => aoIr({ tipo: 'nova', chave: uuid(), orgao: quem, lojaId: v.lojaId })}
          aoFechar={() => setJanela(null)}
        />
      )}
      {oPapelDe && (
        <GuardarOPapel
          presidente={presidente}
          lojas={oPapelDe.lojas}
          visita={oPapelDe.v}
          voltarPara={TITULO_DA_VISITA}
          aoAbrir={aoAbrirOPapel}
          aoFechar={() => setOPapelDe(null)}
          aoMudar={aoSair}
        />
      )}
    </div>
  );
}

/** Se o presidente já sabe, e a faixa do momento. Quando o aviso não saiu, a tela diz isso em todos os momentos, para quem está na loja. */
function AsFaixas({ v, momento, presidente, velha, deAntes, tentar }: {
  v: VisitaNaTela;
  momento: Momento;
  presidente: boolean;
  /** A visita que está na tela é da leitura anterior. */
  velha: boolean;
  /** Os papéis é que são. */
  deAntes: boolean;
  tentar: () => void;
}) {
  const naLoja = !presidente && v.deHoje;
  const naoSei = naLoja && velha && v.aviso === 'avisando';
  return (
    <>
      {naoSei && (
        <Faixa tom="critico" titulo="Não sei se o aviso ao presidente saiu" aoVivo>
          Estou sem resposta do Regem. Ligue para ele agora e diga quem veio.
        </Faixa>
      )}
      {(velha || deAntes) && !naoSei && <DeAntes tentar={tentar} />}
      {naLoja && v.aviso === 'nao_saiu' && momento !== 'chegou' && <FaixaDe faixa={v.faixas.chegou} aoVivo />}
      {!(naoSei && momento === 'chegou') && <FaixaDe faixa={v.faixas[momento]} aoVivo />}
    </>
  );
}
