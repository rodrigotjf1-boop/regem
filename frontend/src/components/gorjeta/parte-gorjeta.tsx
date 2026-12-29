'use client';

import { useEffect, useRef, useState } from 'react';
import { type ApiError, handleApiError } from '@/lib/api';
import { apiGorjeta } from '@/lib/api-gorjeta';
import { baixarAnexo } from '@/lib/anexo-do-servidor';
import type { GorjetaGravada, GorjetaNaTela, LojaNaTela, PlanilhaMandada } from '@/lib/gorjeta';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { Faixa, LinkDoRegem, Quadro } from '@/components/prazos-pessoas/pecas';
import { doErro } from '@/components/prazos-pessoas/use-envio';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { FiltroSelect, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { FecharOMes, MandarAPlanilha, PerguntarAContabilidade, ReabrirOMes } from './dialogos';
import { GavetaDaRegra } from './gaveta-da-regra';
import { AParteDeCadaUm, BOTAO, ComoSeDivide, ConferenciaDaGerencia, MudouDepois, OQueAconteceuNoMes, OQueEntrou, ParaConferir } from './mes-da-loja';
import { useMesDaGorjeta } from './use-mes';

// PESSOAS › PRAZOS E SINDICATO, parte "Gorjeta" (DP-11 a DP-14; mig 636): o que entrou no mês, a parte de cada um pela regra que o presidente
// confirmou, e o fechamento com o PIN. O Regem nunca escolhe a regra: sem ela, só soma. A gerência confere as horas e os pontos da loja dela.

const TITULO = 'gorjeta-titulo';
const CONFERIR = 'gorjeta-conferir';

type Aberta = 'regra' | 'fechar' | 'reabrir' | 'mandar' | 'perguntar-regra' | 'perguntar-folha';

/** A planilha do mês fechado ou, antes disso, a prévia do que está na tela. */
function BaixarAPlanilha({ loja, mes, fora, ocupada }: { loja: string; mes: string; fora: readonly string[]; ocupada: boolean }) {
  const [baixando, setBaixando] = useState(false);
  const [erro, setErro] = useState('');
  const baixar = async () => {
    setBaixando(true);
    setErro('');
    try {
      const { blob, nome } = await apiGorjeta.planilha({ loja, mes, fora });
      baixarAnexo(blob, nome);
    } catch (e) {
      setErro(handleApiError(e, 'Não deu para baixar a planilha agora. Tente de novo.'));
    } finally {
      setBaixando(false);
    }
  };
  return (
    <>
      <Button type="button" variant="outline" className={BOTAO} disabled={ocupada || baixando} onClick={() => void baixar()}>
        {baixando ? 'Baixando…' : 'Baixar a planilha'}
      </Button>
      {erro && (
        <p role="alert" className="w-full break-words rounded-md bg-destructive/10 px-3 py-2 text-sm">
          {erro}
        </p>
      )}
    </>
  );
}

/** O alto do mês: como ele está, e o que se faz com isso. */
function Alto({ loja, pagina, ocupada, aoAbrir }: { loja: LojaNaTela; pagina: GorjetaNaTela; ocupada: boolean; aoAbrir: (a: Aberta) => void }) {
  const { topo, situacao, envio, fechamento } = loja;
  const semRegra = situacao === 'sem_regra' && pagina.ehPresidente;
  return (
    <Faixa tom={topo.tom} titulo={topo.titulo}>
      <p>{topo.texto}</p>
      {envio?.onde && fechamento && (
        <p className="mt-1">
          <LinkDoRegem onde={envio.onde} />
        </p>
      )}
      {(semRegra || envio?.podeMandar) && (
        <div className="mt-2 flex flex-wrap gap-2">
          {semRegra && (
            <Button type="button" className={BOTAO} disabled={ocupada} onClick={() => aoAbrir('regra')}>
              Dizer como dividir
            </Button>
          )}
          {semRegra && pagina.comRecado && (
            <Button type="button" variant="outline" className={BOTAO} disabled={ocupada} onClick={() => aoAbrir('perguntar-regra')}>
              Perguntar à contabilidade
            </Button>
          )}
          {envio?.podeMandar && (
            <Button type="button" variant={envio.situacao === 'foi' ? 'outline' : 'default'} className={BOTAO} disabled={ocupada} onClick={() => aoAbrir('mandar')}>
              {envio.situacao === 'foi' || envio.situacao === 'incerto' ? 'Mandar de novo' : 'Mandar a planilha'}
            </Button>
          )}
        </div>
      )}
    </Faixa>
  );
}

export function ParteGorjeta({ aoVerSindicato }: { aoVerSindicato: () => void }) {
  const m = useMesDaGorjeta();
  const [aberta, setAberta] = useState<Aberta | null>(null);
  /** O que o servidor recusou porque a tela estava velha: fica escrito no alto, com a página já trocada. */
  const [recusa, setRecusa] = useState('');
  const focoDepois = useRef<string | null>(null);
  const { v } = m;

  // O botão que a pessoa tocou some quando a página nova chega: o cursor vai ao que ficou no lugar (ERR-1993).
  useEffect(() => {
    const id = focoDepois.current;
    focoDepois.current = null;
    if (!id) return;
    document.getElementById(id)?.focus();
    // O quadro pode ter sumido por não ter mais nada a dizer.
    if (document.activeElement?.id !== id) document.getElementById(TITULO)?.focus();
  }, [v]);

  if (!v)
    return m.erro ? (
      <Card className="p-5">
        <Falhou msg={m.erro} tentar={m.deNovo} />
      </Card>
    ) : (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando a gorjeta…
        </p>
        <SkeletonList rows={4} />
      </div>
    );

  const { pagina, fora } = v;
  const { loja, ehPresidente } = pagina;
  const ocupada = m.pedindo !== null;
  const abrir = (q: Parameters<typeof m.abrir>[0]) => {
    focoDepois.current = null;
    setRecusa('');
    m.abrir(q);
  };
  const reler = (foraAgora: readonly string[] = fora) => m.abrir({ mes: pagina.mes, loja: loja?.id, fora: foraAgora });
  const mudarQuemFica = (novos: readonly string[]) => {
    focoDepois.current = CONFERIR;
    setRecusa('');
    reler(novos);
  };
  const gravou = (r: GorjetaGravada) => {
    focoDepois.current = TITULO;
    setAberta(null);
    setRecusa('');
    m.trocar(r.pagina);
    const naoFoi = ['nao_foi', 'incerto'].includes(r.pagina.loja?.envio?.situacao ?? '');
    (naoFoi ? toast.info : toast.success)(r.mensagem);
  };
  const mudou = (e: ApiError): boolean => {
    if (e.status !== 409 && e.status !== 404) return false;
    focoDepois.current = TITULO;
    setAberta(null);
    setRecusa(e.message);
    const nova = doErro<{ pagina: GorjetaNaTela }>(e).pagina;
    // A página que vem com a recusa é a sem ninguém deixado de fora.
    if (nova && !fora.length) m.trocar(nova);
    else reler();
    return true;
  };
  const mandou = (r: PlanilhaMandada) => {
    focoDepois.current = TITULO;
    setAberta(null);
    setRecusa('');
    (r.feito ? toast.success : toast.info)(r.mensagem);
    reler();
  };
  const fechar = () => setAberta(null);
  const doDialogo = { voltarPara: TITULO, aoFechar: fechar, aoMudou: mudou };

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h2 id={TITULO} tabIndex={-1} className="font-display text-xl font-bold focus:outline-none">
          Gorjeta
        </h2>
        <p className={`max-w-3xl break-words text-sm ${texto2}`}>
          {ehPresidente
            ? 'A taxa de serviço é da equipe. O Regem soma o que entrou no mês, divide pela regra que você confirmou e mostra a parte de cada um, no centavo. Quem fecha é você, com o PIN.'
            : 'A taxa de serviço é da equipe. Confira aqui as horas e os pontos da sua loja. Quem fecha o mês é o presidente.'}
        </p>
      </div>

      {/* Um por linha quando os dois não cabem: cortado, "Novembro de…" não diz o ano, nem a loja diz como está. */}
      <Card className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3 p-3">
        <FiltroSelect
          id="gorjeta-mes"
          rotulo="Mês"
          opcoes={pagina.meses.map((x) => ({ v: x.mes, rotulo: x.nome }))}
          valor={m.pedindo?.mes ?? pagina.mes}
          aoMudar={(mes) => abrir({ mes, loja: loja?.id })}
        />
        {pagina.lojas.length > 1 && (
          <FiltroSelect
            id="gorjeta-loja"
            rotulo="Loja"
            opcoes={pagina.lojas.map((x) => ({ v: x.id, rotulo: `${x.nome} · ${x.rotulo}` }))}
            valor={m.pedindo?.loja ?? loja?.id ?? ''}
            aoMudar={(id) => abrir({ mes: pagina.mes, loja: id })}
          />
        )}
      </Card>

      {ocupada && (
        <p className="sr-only" role="status">
          Lendo o mês…
        </p>
      )}
      {recusa && (
        <Faixa tom="warn" titulo="A tela foi atualizada" aoVivo>
          {recusa}
        </Faixa>
      )}
      {m.erro && (
        <Faixa tom="crit" titulo="Não consegui atualizar" aoVivo>
          <p>{m.erro} O que está aqui é a leitura de antes.</p>
          <Button type="button" variant="outline" size="sm" className="mt-2" onClick={m.deNovo}>
            Tentar de novo
          </Button>
        </Faixa>
      )}

      {!loja ? (
        <EmptyState icon="🏬" title="Nenhuma loja neste mês" description="Escolha outro mês para ver a gorjeta." />
      ) : (
        <div className={cn('space-y-5', ocupada && 'opacity-60')} aria-busy={ocupada}>
          <h3 className="break-words font-display text-lg font-bold">
            {loja.nome} · {pagina.nomeDoMes.toLocaleLowerCase('pt-BR')}
          </h3>
          <Alto loja={loja} pagina={pagina} ocupada={ocupada} aoAbrir={setAberta} />
          <MudouDepois mudou={loja.fechamento?.mudou ?? []} ehPresidente={ehPresidente} />
          {pagina.semLoja && <Faixa tom="info">{pagina.semLoja}</Faixa>}

          <div className="grid grid-cols-1 items-start gap-4 empty:hidden lg:grid-cols-2">
            {loja.entrou && <OQueEntrou e={loja.entrou} />}
            <div id={CONFERIR} tabIndex={-1} className="min-w-0 focus:outline-none empty:hidden">
              <ParaConferir
                loja={loja}
                pagina={pagina}
                ocupada={ocupada}
                aoDeixarDeFora={(id) => mudarQuemFica([...fora, id])}
                aoMudarARegra={() => setAberta('regra')}
                aoPerguntar={() => setAberta('perguntar-folha')}
                aoVerSindicato={aoVerSindicato}
                aoGravar={gravou}
                aoMudou={mudou}
              />
            </div>
          </div>

          {!loja.divisao && loja.situacao !== 'sem_regra' && (ehPresidente || loja.regra) && (
            <Quadro titulo="Como a gorjeta se divide">
              <ComoSeDivide loja={loja} ehPresidente={ehPresidente} ocupada={ocupada} aoMudar={() => setAberta('regra')} />
            </Quadro>
          )}
          <AParteDeCadaUm loja={loja} pagina={pagina} ocupada={ocupada} aoMudarARegra={() => setAberta('regra')} aoIncluir={(id) => mudarQuemFica(fora.filter((x) => x !== id))}>
            <ConferenciaDaGerencia loja={loja} pagina={pagina} ocupada={ocupada} aoGravar={gravou} aoMudou={mudou} />
            {ehPresidente && (loja.fechar || loja.fechamento) && (
              <div className="flex flex-wrap items-center gap-2">
                {loja.fechar && (
                  <Button type="button" className={BOTAO} disabled={ocupada} onClick={() => setAberta('fechar')}>
                    Fechar com o PIN
                  </Button>
                )}
                <BaixarAPlanilha loja={loja.id} mes={pagina.mes} fora={loja.fechamento ? [] : fora} ocupada={ocupada} />
                {loja.fechamento?.podeReabrir && (
                  <Button type="button" variant="outline" className={BOTAO} disabled={ocupada} onClick={() => setAberta('reabrir')}>
                    Reabrir o mês
                  </Button>
                )}
              </div>
            )}
            {loja.envio && !loja.fechamento && (
              <p className={`break-words text-sm ${texto2}`}>
                Ao fechar: {loja.envio.texto} {loja.envio.onde && <LinkDoRegem onde={loja.envio.onde} />}
              </p>
            )}
          </AParteDeCadaUm>
          <OQueAconteceuNoMes key={`${loja.id}-${pagina.mes}`} loja={loja} />
        </div>
      )}

      {loja && aberta === 'regra' && (
        <GavetaDaRegra
          loja={loja}
          voltarPara={TITULO}
          aoFechar={fechar}
          aoGravar={(mensagem) => {
            focoDepois.current = TITULO;
            setAberta(null);
            setRecusa('');
            toast.success(mensagem);
            reler();
          }}
        />
      )}
      {loja && aberta === 'fechar' && <FecharOMes loja={loja} pagina={pagina} fora={fora} aoGravar={gravou} {...doDialogo} />}
      {loja && aberta === 'reabrir' && <ReabrirOMes loja={loja} pagina={pagina} aoGravar={gravou} {...doDialogo} />}
      {loja && aberta === 'mandar' && <MandarAPlanilha loja={loja} aoMandar={mandou} {...doDialogo} />}
      {loja && aberta === 'perguntar-regra' && <PerguntarAContabilidade q={{ assunto: 'regra', loja: loja.id }} voltarPara={TITULO} aoFechar={fechar} aoMandar={() => reler()} />}
      {loja && aberta === 'perguntar-folha' && (
        <PerguntarAContabilidade q={{ assunto: 'folha', loja: loja.id, mes: pagina.mes }} voltarPara={TITULO} aoFechar={fechar} aoMandar={() => reler()} />
      )}
    </div>
  );
}
