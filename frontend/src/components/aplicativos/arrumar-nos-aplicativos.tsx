'use client';

import { useCallback, useEffect, useState } from 'react';
import { handleApiError } from '@/lib/api';
import { apiAplicativos } from '@/lib/api-aplicativos';
import { acharLinha, SEM_FILTRO, temAlgoIndo, type AcaoDaLinha, type FiltroDaLista, type LinhaDaTela, type PausaDaLoja, type Quadro, type Resposta, type Resultado } from '@/lib/lojas-nos-aplicativos';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { toast } from '@/lib/toast';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { useAcoes, type Acoes } from './acoes';
import { AcertarOPreco, EDeProposito, HojeNaoAbre, ID_DO_TITULO, JaMudei, PausarALoja, PorAFoto } from './dialogos';
import { GavetaDoAchado } from './gaveta-do-achado';
import { ListaDoQueArrumar } from './lista-do-que-arrumar';
import { FaixaDoTopo, NaoRespondeu, OQuePedeVoce, OsAplicativosAgora } from './quadros';

// DELIVERY › GESTÃO DO CATÁLOGO › ARRUMAR NOS APLICATIVOS (protótipo `mockups/regem-lojas-nos-aplicativos.html`, AP-1 a AP-6, AP-14 e AP-15; mig
// 646, só nuvem, desligado de fábrica): o que está diferente do cadastro em cada aplicativo e o botão que resolve. O servidor compara, escreve
// as frases e confere cada ação; "feito" só quando o aplicativo respondeu. Nada daqui entra no Portal do iFood nem da 99.

const NAO_DEU = 'Não consegui abrir esta parte agora. Nada mudou nos aplicativos.';
/** O Regem lê os aplicativos de poucos em poucos minutos; com um pedido a caminho, a tela olha mais vezes. */
const RELE_A_CADA_MS = 60_000;
const COM_ALGO_INDO_MS = 10_000;

type DaPagina = {
  /** A foto do cadastro, pelo produto: a página do catálogo já a tem. */
  fotoDoRegem: (produtoId: string) => string | null;
  relerProdutos: () => void;
};

export function ArrumarNosAplicativos(daPagina: DaPagina) {
  const { l, carregar, trocar } = useLeitura(apiAplicativos.quadro, 0, NAO_DEU);
  const acoes = useAcoes({ aoQuadro: trocar, aoReler: carregar });
  const indo = l.tipo === 'ok' && temAlgoIndo(l.v);
  useEffect(() => lerComAbaVisivel(carregar, indo ? COM_ALGO_INDO_MS : RELE_A_CADA_MS), [carregar, indo]);

  if (l.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando o que está diferente nos aplicativos
        </p>
        <SkeletonList rows={4} />
      </div>
    );
  if (l.tipo === 'erro')
    return (
      <Card className="p-4">
        <Falhou msg={l.msg} tentar={carregar} />
      </Card>
    );
  return (
    <div className="space-y-4">
      {l.velha && (
        <Card className="p-4">
          <Falhou msg={`${l.velha} A tela é a da leitura de antes.`} tentar={carregar} />
        </Card>
      )}
      <Vista q={l.v} acoes={acoes} trocar={trocar} {...daPagina} />
    </div>
  );
}

/** O diálogo aberto por cima da aba ou da gaveta. A linha é a que a pessoa estava vendo: se mudou, o servidor recusa. */
type Aberto = { qual: 'preco' | 'foto' | 'proposito' | 'hoje' | 'mudei'; linha: LinhaDaTela } | { qual: 'pausar'; pausa: PausaDaLoja };
const DIALOGO: Partial<Record<AcaoDaLinha, 'preco' | 'foto' | 'proposito' | 'hoje' | 'mudei'>> = {
  acertar_preco: 'preco', por_foto: 'foto', de_proposito: 'proposito', hoje_nao_abre: 'hoje', ja_mudei: 'mudei',
};
/** Vai direto, sem perguntar nada. */
const DIRETO: Partial<Record<AcaoDaLinha, (ids: readonly string[]) => Promise<Resposta>>> = {
  abrir: apiAplicativos.arrumar, pausar: apiAplicativos.arrumar, religar: apiAplicativos.arrumar, tirar_da_tv: apiAplicativos.arrumar,
  deixar_pausado: (ids) => apiAplicativos.deProposito(ids, 'hoje'), voltar_a_avisar: apiAplicativos.voltarAAvisar, pedir: apiAplicativos.pedir,
};

function Vista({ q, acoes, trocar, fotoDoRegem, relerProdutos }: DaPagina & { q: Quadro; acoes: Acoes; trocar: (q: Quadro) => void }) {
  const [f, setF] = useState<FiltroDaLista>(SEM_FILTRO);
  const filtrar = useCallback((m: Partial<FiltroDaLista>) => setF((a) => ({ ...a, ...m })), []);
  const [ids, setIds] = useState<string[] | null>(null);
  const [aberto, setAberto] = useState<Aberto | null>(null);
  const [olhando, setOlhando] = useState(false);
  const linha = ids && acharLinha(q.linhas, ids);

  // A linha aberta saiu da lista sozinha: o aplicativo voltou, ou outra pessoa arrumou.
  const sumiu = !!ids && !linha;
  const { acabouDeFalar } = acoes;
  useEffect(() => {
    if (!sumiu) return;
    setIds(null);
    if (!acabouDeFalar()) toast.info('Isso já se resolveu, e saiu da lista.');
  }, [sumiu, acabouDeFalar]);

  const olhar = async () => {
    if (olhando) return;
    setOlhando(true);
    try {
      trocar(await apiAplicativos.reler());
    } catch (e) {
      toast.error(handleApiError(e, 'Não consegui olhar os aplicativos agora. O que está na tela é da última leitura.'), 9000);
    } finally {
      setOlhando(false);
    }
  };

  /** Deu certo: a gaveta fecha. Enquanto o aplicativo não responde, ou se ele recusou, ela fica com o que ele disse. */
  const terminou = (como: Resultado['como'] | null) => {
    if (como === 'feito') setIds(null);
  };
  const agir = async (l: LinhaDaTela, acao: AcaoDaLinha) => {
    const qual = DIALOGO[acao];
    if (qual) return setAberto({ qual, linha: l });
    const chamar = DIRETO[acao];
    if (chamar) terminou(await acoes.mandar(l.id, () => chamar(l.ids)));
  };
  const porId = (id: string) => q.linhas.find((l) => l.id === id);
  const arrumar = (id: string) => {
    const l = porId(id);
    const b = l?.gaveta.botoes.find((x) => x.principal);
    if (l && b) void agir(l, b.acao);
  };
  const fecharDialogo = (como: Resultado['como'] | null) => {
    setAberto(null);
    terminou(como);
  };
  const doDialogo = { acoes, aoFechar: fecharDialogo };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={ID_DO_TITULO} tabIndex={-1} className={`min-w-0 flex-1 basis-56 break-words text-sm outline-none ${texto2}`}>
          {q.titulo}
          {q.olhei && ` · olhei ${q.olhei}`}
        </h2>
        {!q.nenhumAplicativo && (
          <Button type="button" size="sm" variant="outline" disabled={olhando} onClick={() => void olhar()}>
            {olhando ? 'Olhando…' : 'Olhar agora'}
          </Button>
        )}
      </div>
      <NaoRespondeu avisos={q.avisos} lendo={olhando} aoOlhar={() => void olhar()} />
      {q.nenhumAplicativo ? (
        <Faixa tom="info" titulo="Nenhum aplicativo ligado">
          Ligue o iFood ou a 99 em Delivery › Configurações › Integrações, e eu passo a conferir por aqui.
        </Faixa>
      ) : (
        <>
          <FaixaDoTopo q={q} />
          {q.tudoCerto && (
            <Faixa tom="ok" titulo="Tudo certo nos aplicativos">
              Preço, pausa e horário estão iguais ao cadastro.{q.olhei && ` Olhei ${q.olhei}.`}
            </Faixa>
          )}
          {!q.olhei && !q.avisos.length && (
            <Faixa tom="info" titulo="Ainda não olhei os aplicativos">
              A primeira leitura acontece sozinha em alguns minutos. Para ver já, toque em &quot;Olhar agora&quot;.
            </Faixa>
          )}
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            <OQuePedeVoce q={q} ocupada={acoes.ocupada} aoVer={(id) => setIds(porId(id)?.ids ?? null)} aoArrumar={arrumar} />
            <OsAplicativosAgora
              q={q}
              ocupada={acoes.ocupada}
              aoReabrir={(p) => void acoes.mandar(`reabrir ${p.aplicativo}`, () => apiAplicativos.reabrirLoja(p.aplicativo))}
              aoPausar={(pausa) => setAberto({ qual: 'pausar', pausa })}
            />
          </div>
          {q.linhas.length > 0 && <ListaDoQueArrumar q={q} f={f} aoFiltrar={filtrar} aoAbrir={(l) => setIds(l.ids)} />}
        </>
      )}
      {linha && <GavetaDoAchado linha={linha} ocupada={acoes.ocupada(linha.id)} aoFechar={() => setIds(null)} aoAgir={(a) => void agir(linha, a)} />}
      {aberto?.qual === 'preco' && <AcertarOPreco {...doDialogo} linha={aberto.linha} />}
      {aberto?.qual === 'foto' && <PorAFoto {...doDialogo} linha={aberto.linha} fotoDoRegem={aberto.linha.produtoId ? fotoDoRegem(aberto.linha.produtoId) : null} relerProdutos={relerProdutos} />}
      {aberto?.qual === 'proposito' && <EDeProposito {...doDialogo} linha={aberto.linha} perguntoEm={q.perguntoEm} />}
      {aberto?.qual === 'hoje' && <HojeNaoAbre {...doDialogo} linha={aberto.linha} />}
      {aberto?.qual === 'mudei' && <JaMudei {...doDialogo} linha={aberto.linha} />}
      {aberto?.qual === 'pausar' && <PausarALoja {...doDialogo} loja={q.titulo} pausa={aberto.pausa} />}
    </>
  );
}
