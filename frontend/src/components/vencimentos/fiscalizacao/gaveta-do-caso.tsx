'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiFiscal } from '@/lib/api-fiscalizacao';
import type { MensagemPronta } from '@/lib/api-governo';
import { apiLeitor, type PapelMandado } from '@/lib/api-leitor';
import type { OpcoesDeVencimentos } from '@/lib/api-vencimentos';
import { TOM } from '@/lib/dados-da-loja';
import type { AcaoDoCaso, CasoAberto } from '@/lib/fiscalizacao';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { FaixaDe, Linhas, ParesDe } from '@/components/dados-da-loja/pecas';
import { BOTAO_DO_PE, Faixa, Historico, Secao } from '@/components/financeiro/contas/pecas';
import { JanelaDaMensagem } from '../governo/pecas';
import { GavetaDoLeitor } from '../leitor/gaveta-do-leitor';
import { DadosDoPapel, verOPapel } from './dados-do-papel';
import { JanelaDaDecisao, JanelaDescartar, JanelaDesfazer, JanelaDoProtocolo } from './janelas-do-caso';
import { AsFotos, FonteDaLei, NO_ALTO, useFocoDeVolta, type DaJanela } from './pecas';
import { JanelaDaLista, Pontos } from './pontos';

// A GAVETA DO PAPEL (protótipo `mockups/regem-quando-o-fiscal-chega.html`), que só o presidente e o C&O abrem: o que o papel diz, as duas datas com a conta à mostra, o que
// pesa antes de pagar, o que a loja arruma e o que aconteceu. As frases, as datas e o que dá para fazer saem prontos do servidor. Nada aqui entrega, assina ou paga.

type Estado = { tipo: 'carregando' } | { tipo: 'erro' | 'fora'; msg: string } | { tipo: 'pronto'; g: CasoAberto; velha: string | null };
type Aberta = AcaoDoCaso | 'recado';
const avisarQuem = (m: MensagemPronta) => (m.para.quem === 'contador' ? 'Avisar a contabilidade' : 'Avisar o advogado');

/** O que vai no pé: a ação que o papel espera agora. Com a pasta no pé, é ela que vai em destaque. */
const DO_PE: readonly { a: AcaoDoCaso; rotulo: string }[] = [
  { a: 'conferir', rotulo: 'Conferir o papel' },
  { a: 'protocolo', rotulo: 'Anotar o protocolo' },
  { a: 'decisao', rotulo: 'Chegou a decisão' },
];

export function GavetaDoCaso({ id, opcoes, comOProtocolo = false, aoVerAPasta, aoAbrir, aoFechar, aoMudar }: DaJanela & {
  id: string;
  /** Quem veio da pasta para anotar o protocolo já encontra a janela aberta. */
  comOProtocolo?: boolean;
  /** `comOTexto`: a loja responde, e o que ela quer ver é o texto. */
  aoVerAPasta: (id: string, comOTexto: boolean) => void;
  /** Com o leitor de documentos ligado, "Conferir o papel" abre na gaveta dele. */
  opcoes: OpcoesDeVencimentos | null;
  /** O papel conferido pode passar a ter outro id. */
  aoAbrir: (id: string) => void;
}) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [aberta, setAberta] = useState<Aberta | null>(comOProtocolo ? 'protocolo' : null);
  const [noLeitor, setNoLeitor] = useState<PapelMandado | null>(null);
  const [buscando, setBuscando] = useState(false);
  const guardou = useRef(false);
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    // Quem já está na tela continua nela enquanto a leitura nova não chega: a janela aberta não se desfaz.
    setEstado((e) => (e.tipo === 'pronto' ? e : { tipo: 'carregando' }));
    void ler(
      () => apiFiscal.abrir(id),
      (g) => setEstado({ tipo: 'pronto', g, velha: null }),
      (e) => {
        if (e instanceof ApiError && [403, 404].includes(e.status)) return setEstado({ tipo: 'fora', msg: handleApiError(e, 'Este papel não está mais aqui.') });
        const msg = handleApiError(e, 'Não consegui abrir este papel agora.');
        setEstado((antes) => (antes.tipo === 'pronto' ? { ...antes, velha: msg } : { tipo: 'erro', msg }));
      },
    );
  }, [id, ler]);
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);

  const vouAgir = useFocoDeVolta(NO_ALTO, estado);
  const mudou = () => {
    vouAgir();
    carregar();
    aoMudar();
  };
  const g = estado.tipo === 'pronto' ? estado.g : null;
  const leitor = (g?.leitor && opcoes?.leitor) || null;

  /** Com o leitor ligado, ele lê o papel e a pessoa confere os campos dele. Se a foto já saiu da caixa, a gaveta lê de novo. */
  const conferirNoLeitor = async (mandadoId: string) => {
    if (buscando) return;
    setBuscando(true);
    try {
      const mandado = (await apiLeitor.mandados()).itens.find((m) => m.id === mandadoId);
      if (mandado) return setNoLeitor(mandado);
      toast.info('Este papel já saiu da sua caixa. Veja como ele ficou.');
      mudou();
    } catch (e) {
      const semMotivo = !(e instanceof ApiError) || e.status >= 500;
      toast.error(semMotivo ? 'Não consegui abrir o papel para conferir agora. Tente de novo.' : handleApiError(e), 8000);
    } finally {
      setBuscando(false);
    }
  };
  /** O papel conferido passa a valer pelo id de Vencimentos: quando ele muda, é outra gaveta. */
  const abrirOGuardado = (novo: string) => {
    guardou.current = false;
    setNoLeitor(null);
    setAberta(null);
    if (novo === id) carregar();
    else aoAbrir(novo);
  };
  const agir = (a: AcaoDoCaso) => (a === 'conferir' && leitor && g?.mandadoId ? void conferirNoLeitor(g.mandadoId) : setAberta(a));

  if (noLeitor && opcoes && leitor)
    return (
      <GavetaDoLeitor
        opcoes={opcoes}
        leitor={leitor}
        origem={{ de: 'mandado', mandado: noLeitor }}
        comFiscalizacao
        aoMudar={() => {
          guardou.current = true;
          aoMudar();
        }}
        aoVer={abrirOGuardado}
        // O papel guardado pode ter outro id: quem fecha volta à lista, que já o mostra.
        aoFechar={() => (guardou.current ? aoFechar() : setNoLeitor(null))}
      />
    );

  const da = (a: AcaoDoCaso) => !!g?.acoes.includes(a);
  // Entregue ou encerrado, a pasta continua guardada, sem destaque: ela se abre em "O que o papel diz".
  const daPasta = da('protocolo') ? g?.pasta : null;
  const janela = g && { g, voltarPara: NO_ALTO, aoFechar: () => setAberta(null), aoMudar: mudou };
  return (
    <>
      <Gaveta
        titulo={g?.titulo ?? 'O papel do fiscal'}
        aoFechar={aoFechar}
        fecharNoFundo
        rodape={
          <>
            {g && daPasta && (
              <Button type="button" className={BOTAO_DO_PE} onClick={() => aoVerAPasta(g.id, daPasta === 'texto')}>
                {daPasta === 'texto' ? 'Ver o texto' : 'Ver a pasta'}
              </Button>
            )}
            {DO_PE.filter((x) => da(x.a)).map((x) => (
              <Button key={x.a} type="button" variant={daPasta && x.a === 'protocolo' ? 'outline' : 'default'} className={BOTAO_DO_PE} disabled={buscando} onClick={() => agir(x.a)}>
                {x.rotulo}
              </Button>
            ))}
            {g?.recado && (
              <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setAberta('recado')}>
                {avisarQuem(g.recado)}
              </Button>
            )}
            <Button type="button" variant="outline" onClick={aoFechar}>
              Fechar
            </Button>
          </>
        }
      >
        {estado.tipo === 'carregando' && (
          <div aria-busy="true">
            <p className="sr-only" role="status">
              Abrindo o papel…
            </p>
            <SkeletonList rows={4} />
          </div>
        )}
        {(estado.tipo === 'erro' || estado.tipo === 'fora') && (
          <Faixa tom={estado.tipo === 'fora' ? 'aviso' : 'critico'} aoVivo>
            <p>{estado.msg}</p>
            {estado.tipo === 'erro' && (
              <Button type="button" size="sm" variant="outline" className="mt-2" onClick={carregar}>
                Tentar de novo
              </Button>
            )}
          </Faixa>
        )}
        {estado.tipo === 'pronto' && g && (
          <div className="space-y-5">
            {estado.velha && (
              <Faixa tom="aviso" aoVivo>
                <p>{estado.velha} O que você vê é da leitura de antes.</p>
                <Button type="button" size="sm" variant="outline" className="mt-2" onClick={carregar}>
                  Tentar de novo
                </Button>
              </Faixa>
            )}
            <p id={NO_ALTO} tabIndex={-1} className={`break-words text-sm outline-none ${texto2}`}>
              {g.sub}
            </p>
            <FaixaDe faixa={g.topo} />
            <OQueDiz g={g} aoAgir={agir} aoVerAPasta={g.pasta && !daPasta ? () => aoVerAPasta(g.id, false) : undefined} />
            {(g.prazo.length > 0 || g.lei) && (
              <Secao titulo="O prazo">
                <div className="space-y-3 text-sm">
                  {g.prazo.length > 0 && <ParesDe linhas={g.prazo} />}
                  {g.lei && (
                    <Faixa tom="aviso">
                      <p>{g.lei.frase}</p>
                      <FonteDaLei lei={g.lei.lei} link={g.lei.link} />
                    </Faixa>
                  )}
                </div>
              </Secao>
            )}
            {g.antesDePagar && <AntesDePagar a={g.antesDePagar} />}
            {g.caixa && (
              <Secao titulo="A caixa do Ministério">
                <p className="break-words text-sm">{g.caixa}</p>
              </Secao>
            )}
            {(g.pontos.length > 0 || da('ponto')) && (
              <Secao titulo="O que a loja arruma">
                <div className="space-y-3 text-sm">
                  {g.pontos.length > 0 ? (
                    <Pontos pontos={g.pontos} hoje={g.agora.dia} pedeFoto={g.pedeFoto} presidente voltarPara={NO_ALTO} aoMudar={mudou} />
                  ) : (
                    <p className={texto2}>Nada na lista ainda. O que você puser aqui vira tarefa da loja, sem o papel do fiscal.</p>
                  )}
                  {da('ponto') && (
                    <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => agir('ponto')}>
                      Pôr na lista da loja
                    </Button>
                  )}
                </div>
              </Secao>
            )}
            {g.fotos.length > 0 && (
              <Secao titulo="As fotos">
                <AsFotos fotos={g.fotos} />
              </Secao>
            )}
            <Secao titulo="O que aconteceu">
              <div className="space-y-3">
                <Historico itens={g.historia.map((h) => ({ texto: h.texto, quem: null, quando: h.quando }))} />
                {da('desfazer') && (
                  <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => agir('desfazer')}>
                    Desfazer o último passo
                  </Button>
                )}
              </div>
            </Secao>
          </div>
        )}
      </Gaveta>
      {janela && (aberta === 'conferir' || aberta === 'editar') && <DadosDoPapel {...janela} aoGuardar={abrirOGuardado} />}
      {janela && aberta === 'protocolo' && da('protocolo') && <JanelaDoProtocolo {...janela} />}
      {janela && aberta === 'decisao' && <JanelaDaDecisao {...janela} />}
      {janela && aberta === 'desfazer' && <JanelaDesfazer {...janela} />}
      {janela && aberta === 'descartar' && <JanelaDescartar {...janela} aoSair={aoFechar} />}
      {janela && aberta === 'ponto' && <JanelaDaLista {...janela} />}
      {g?.recado && aberta === 'recado' && <JanelaDaMensagem titulo={avisarQuem(g.recado)} m={g.recado} aoFechar={() => setAberta(null)} />}
    </>
  );
}

function OQueDiz({ g, aoAgir, aoVerAPasta }: { g: CasoAberto; aoAgir: (a: AcaoDoCaso) => void; aoVerAPasta?: () => void }) {
  const da = (a: AcaoDoCaso) => g.acoes.includes(a);
  const visita = g.papel === 'sem_papel';
  if (!g.diz.linhas.length && !g.temArquivo && !da('editar') && !da('descartar')) return null;
  return (
    <Secao titulo={g.diz.titulo}>
      <div className="space-y-3">
        {g.diz.linhas.length > 0 && <ParesDe linhas={g.diz.linhas} />}
        <div className="flex flex-wrap gap-2">
          {g.temArquivo && (
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => void verOPapel(g.id)}>
              Ver o papel
            </Button>
          )}
          {aoVerAPasta && (
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoVerAPasta}>
              Ver a pasta
            </Button>
          )}
          {da('editar') && (
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => aoAgir('editar')}>
              Corrigir
            </Button>
          )}
          {da('descartar') && (
            <Button type="button" variant="ghost" className={BOTAO_DO_PE} onClick={() => aoAgir('descartar')}>
              {visita ? 'Foi engano' : 'Descartar'}
            </Button>
          )}
        </div>
      </div>
    </Secao>
  );
}

/** O que ajuda, o que atrapalha e o preço do desconto. O Regem não recomenda pagar nem brigar. */
function AntesDePagar({ a }: { a: NonNullable<CasoAberto['antesDePagar']> }) {
  return (
    <Secao titulo="Antes de pagar">
      <div className="space-y-3 text-sm">
        <Linhas
          itens={a.itens.map((i, n) => ({
            chave: String(n),
            titulo: i.titulo,
            texto: i.detalhe,
            lado: (
              <span className="flex min-w-0 flex-wrap items-center gap-2">
                <Selo tom={TOM[i.tom]} quebrar>
                  {i.rotulo}
                </Selo>
                {i.fonte && <FonteDaLei lei={i.fonte.lei} link={i.fonte.link} />}
              </span>
            ),
          }))}
        />
        <p className={`text-xs ${texto2}`}>{a.dica}</p>
      </div>
    </Secao>
  );
}
