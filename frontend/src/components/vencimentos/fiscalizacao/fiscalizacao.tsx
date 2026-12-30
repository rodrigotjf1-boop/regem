'use client';

import { useRef, useState } from 'react';
import { apiFiscal } from '@/lib/api-fiscalizacao';
import type { OpcoesDeVencimentos } from '@/lib/api-vencimentos';
import type { FiltroDaSituacao, ListaDoPresidente, LojaNaTela } from '@/lib/fiscalizacao';
import { cn } from '@/lib/utils';
import { uuid } from '@/lib/uuid';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { FiltroBusca, Filtros, FiltroSelect } from '@/components/ui/lista';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { Carregando, DeAntes, NaoAbriu, useBusca, useLista } from '../governo/leitura';
import { APasta } from './a-pasta';
import { AbertasNoAlto } from './abertas';
import type { Inicio } from './comeco-da-visita';
import { GavetaDoCaso } from './gaveta-do-caso';
import { GuardarOPapel } from './guardar-o-papel';
import { PapeisDoFiscal } from './lista-do-presidente';
import { ParteDoGerente } from './parte-do-gerente';
import { useFocoDeVolta } from './pecas';
import { QuemVeio } from './quem-veio';
import { OFiscalEstaAqui, TITULO_DA_VISITA } from './visita';

// VENCIMENTOS › FISCALIZAÇÃO (protótipo `mockups/regem-quando-o-fiscal-chega.html`, "Prazos"; QF-1 a QF-14; mig 633): os papéis que o fiscal deixou, cada um com o último dia
// e o dia seguro. O servidor decide o que cada um vê: a resposta do gerente já vem só com a parte dele, e a tela mostra uma ou outra pelo `papel` que ele devolve. Com o
// fiscal na loja, "O fiscal está aqui" abre a tela da visita no lugar da lista, e não depende de a lista ter carregado.

/** O título da parte: para cá volta o foco quando o que o tinha saiu da tela. */
export const TITULO_DA_PARTE = 'fiscal-titulo';

export function Fiscalizacao({ presidente, opcoes, inicial, visitaInicial, pastaInicial, aoMudarPapel, aoAjustar, aoIrAoAdvogado }: {
  presidente: boolean;
  /** Com o leitor de documentos ligado, é ele que lê o prazo no papel. */
  opcoes: OpcoesDeVencimentos | null;
  /** O papel que o endereço pediu para abrir. */
  inicial: string | null;
  /** A visita que o endereço pediu para abrir. */
  visitaInicial: string | null;
  /** A pasta que o endereço pediu para abrir. */
  pastaInicial: string | null;
  /** Algo mudou num papel: a lista de Vencimentos lê de novo. */
  aoMudarPapel: () => void;
  aoAjustar: () => void;
  /** Onde o contato do advogado se muda, com as caixas do governo ligadas. */
  aoIrAoAdvogado?: () => void;
}) {
  const [situacao, setSituacao] = useState<FiltroDaSituacao>('todos');
  const [lojaId, setLojaId] = useState('');
  const { busca, setBusca, aplicada, limpar: limparBusca } = useBusca();
  const [vez, setVez] = useState(0);
  const [aberto, setAberto] = useState<string | null>(presidente ? inicial : null);
  const [pasta, setPasta] = useState<{ id: string; comOTexto: boolean } | null>(presidente && pastaInicial ? { id: pastaInicial, comOTexto: false } : null);
  const [paraOProtocolo, setParaOProtocolo] = useState(false);
  const [mandando, setMandando] = useState(false);
  const [perguntando, setPerguntando] = useState(false);
  const [visita, setVisita] = useState<Inicio | null>(visitaInicial ? { tipo: 'aberta', id: visitaInicial } : null);
  const { l, carregar } = useLista((f) => apiFiscal.listar(f), { situacao, busca: aplicada, lojaId }, vez);
  // Os filtros continuam na tela, com as lojas da última leitura boa, quando uma leitura falha.
  const ultima = useRef<ListaDoPresidente | null>(null);

  const reler = () => setVez((n) => n + 1);
  const vouAgir = useFocoDeVolta(TITULO_DA_PARTE, l);
  const mudou = () => {
    vouAgir();
    reler();
    aoMudarPapel();
  };
  const irAVisita = (inicio: Inicio) => {
    setPerguntando(false);
    setVisita(inicio);
  };
  const verAVisita = (id: string) => irAVisita({ tipo: 'aberta', id });
  const abrirOPapel = (id: string | null, comOProtocolo = false) => {
    setParaOProtocolo(comOProtocolo);
    setAberto(id);
  };
  const verAPasta = (id: string, comOTexto = false) => {
    abrirOPapel(null);
    setPasta({ id, comOTexto });
  };
  /** A pasta não muda o prazo nem a lista, e a volta lê de novo: outra pessoa pode ter mexido no papel. */
  const sairDaPasta = () => {
    setPasta(null);
    vouAgir();
    reler();
  };
  const limpar = () => {
    setSituacao('todos');
    setLojaId('');
    limparBusca();
  };

  const lida = l.tipo === 'ok' ? l.v : null;
  const doPresidente = lida?.papel === 'presidente' ? lida : null;
  const doGerente = lida?.papel === 'gerente' ? lida : null;
  if (doPresidente) ultima.current = doPresidente;
  const conhecida = doPresidente ?? ultima.current;
  const lidas = doPresidente ?? doGerente ?? conhecida;
  // Sem a lista, valem as lojas que Vencimentos já conhece: a visita e o papel não esperam por ela.
  const lojas: readonly LojaNaTela[] = lidas?.lojas ?? opcoes?.lojas.map((x) => ({ id: x.id, nome: x.nome, hoje: x.hoje, agora: '' })) ?? [];
  const abertas = lidas?.abertas ?? [];
  // A resposta que não é de nenhum dos dois não é lista vazia: ninguém pode achar que não há papel.
  const falhou = l.tipo === 'erro' || (l.tipo === 'ok' && !doPresidente && !doGerente);

  const filtros = conhecida && (
    <Filtros>
      <FiltroBusca id="fiscal-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar órgão, número ou assunto" />
      {conhecida.lojas.length > 1 && (
        <FiltroSelect id="fiscal-filtro-loja" rotulo="Loja" todos="Todas as lojas" opcoes={conhecida.lojas.map((x) => ({ v: x.id, rotulo: x.nome }))} valor={lojaId} aoMudar={setLojaId} />
      )}
    </Filtros>
  );

  if (visita)
    return (
      <OFiscalEstaAqui
        key={visita.tipo === 'nova' ? visita.chave : visita.id}
        presidente={presidente}
        inicio={visita}
        lojas={lojas}
        aoIr={setVisita}
        aoAbrirOPapel={setAberto}
        aoMudar={reler}
        aoSair={() => {
          setVisita(null);
          mudou();
        }}
      />
    );

  if (pasta && presidente)
    return (
      <APasta
        key={pasta.id}
        id={pasta.id}
        comOTexto={pasta.comOTexto}
        aoSair={sairDaPasta}
        aoAnotarOProtocolo={() => {
          sairDaPasta();
          abrirOPapel(pasta.id, true);
        }}
        aoIrAoAdvogado={aoIrAoAdvogado}
      />
    );

  return (
    <div className="space-y-5">
      <h2 id={TITULO_DA_PARTE} tabIndex={-1} className="sr-only">
        Fiscalização
      </h2>
      <div className="flex flex-wrap gap-2">
        <Button type="button" className={BOTAO_DO_PE} onClick={() => setPerguntando(true)}>
          O fiscal está aqui
        </Button>
        <Button
          type="button"
          variant="outline"
          className={BOTAO_DO_PE}
          disabled={!lojas.length}
          onClick={() => {
            // O dia e a hora da loja são os da última leitura: ela é refeita aqui.
            reler();
            setMandando(true);
          }}
        >
          {presidente ? 'Guardar um papel' : 'Mandar um papel ao presidente'}
        </Button>
        {presidente && (
          <Button type="button" variant="outline" onClick={aoAjustar}>
            Ajustes
          </Button>
        )}
      </div>

      {l.tipo === 'lendo' && <Carregando oQue={presidente ? 'Carregando os papéis do fiscal…' : 'Carregando a sua parte…'} />}
      {falhou && (
        <div className="space-y-3">
          {filtros}
          <NaoAbriu tentar={carregar}>
            {presidente
              ? 'Não consegui carregar os papéis agora. Os prazos seguem contando, e o aviso do dia seguro sai do mesmo jeito.'
              : 'Não consegui carregar a sua parte agora. Tente de novo em um minuto.'}
          </NaoAbriu>
        </div>
      )}
      {l.tipo === 'ok' && !falhou && (
        <div className={cn('space-y-4', JSON.stringify(l.filtros) !== JSON.stringify({ situacao, busca: aplicada, lojaId }) && 'opacity-70')}>
          {l.velha && <DeAntes tentar={carregar} />}
          <AbertasNoAlto abertas={abertas} aoVer={verAVisita} />
          {doPresidente &&
            (doPresidente.faixa ? (
              <PapeisDoFiscal d={doPresidente} situacao={situacao} filtros={filtros} aoEscolher={setSituacao} aoLimpar={limpar} aoAbrir={abrirOPapel} aoVerAPasta={verAPasta} />
            ) : (
              <EmptyState title="Nenhum fiscal por aqui ainda" description={'Quando ele chegar, toque em "O fiscal está aqui". Já tem um papel guardado na gaveta? Fotografe, e eu conto o prazo.'} />
            ))}
          {doGerente && <ParteDoGerente d={doGerente} voltarPara={TITULO_DA_PARTE} aoMudar={mudou} />}
        </div>
      )}

      {aberto && presidente && (
        <GavetaDoCaso key={aberto} id={aberto} opcoes={opcoes} comOProtocolo={paraOProtocolo} aoVerAPasta={verAPasta} aoAbrir={abrirOPapel} aoFechar={() => abrirOPapel(null)} aoMudar={mudou} />
      )}
      {perguntando && (
        <QuemVeio
          titulo="Quem veio?"
          aviso={presidente ? 'Toque em quem veio.' : 'Toque em quem veio. Na tela seguinte você vê se o presidente já foi avisado.'}
          lojas={lojas}
          abertas={abertas}
          voltarPara={TITULO_DA_VISITA}
          aoEscolher={(orgao, lojaId) => irAVisita({ tipo: 'nova', chave: uuid(), orgao, lojaId })}
          aoVerAVisita={verAVisita}
          aoFechar={() => setPerguntando(false)}
        />
      )}
      {mandando && (
        <GuardarOPapel presidente={presidente} lojas={lojas} voltarPara={TITULO_DA_PARTE} aoAbrir={setAberto} aoFechar={() => setMandando(false)} aoMudar={mudou} />
      )}
    </div>
  );
}
