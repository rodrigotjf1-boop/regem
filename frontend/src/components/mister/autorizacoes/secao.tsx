'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiAutorizacoes } from '@/lib/api-autorizacoes';
import type { QuePede } from '@/lib/autorizacoes';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { GavetaDoPinDeAprovacao } from '@/components/mister/pin-de-aprovacao';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import { Partes } from '@/components/ui/partes';
import { SkeletonList } from '@/components/ui/skeleton';
import { AsAutorizacoes } from './as-autorizacoes';
import { DarUma } from './dar-uma';
import { Decisoes, type Decidir } from './dialogos';
import { GavetaDaAutorizacao, GavetaDaOferta } from './gavetas';
import { ID_DO_TITULO } from './pecas';
import { JaSaiSozinho } from './ja-sai-sozinho';

// MISTER › AUTORIZAÇÕES (AG12, fase SQ2; protótipo `mockups/regem-mister-autorizacoes.html`): o que o presidente deixou o Mister fazer sem
// perguntar, com limite, data para acabar e um botão de parar. Só nuvem e desligada de fábrica. O gerente vê as da loja dele, pode parar e pedir.

type Aba = 'lista' | 'dar' | 'sozinho';
type Aberta = { o: 'uma'; id: string; nome: string } | { o: 'oferta'; item: QuePede };
/** O Mister age a qualquer hora: com a tela aberta, ela se relê. */
const RELER_MS = 60_000;

export function AutorizacoesDoMister() {
  const [aba, setAba] = useState<Aba>('lista');
  // Cada decisão relê tudo o que está na tela.
  const [vez, setVez] = useState(0);
  const { l, carregar } = useLeitura(apiAutorizacoes.tela, vez, 'Não consegui ler as autorizações agora. As que valem continuam valendo, dentro do limite.');
  const [aberta, setAberta] = useState<Aberta | null>(null);
  const [decidir, setDecidir] = useState<Decidir | null>(null);
  const [criandoPin, setCriandoPin] = useState(false);
  const irPara = useLevarOFoco();
  const t = l.tipo === 'ok' ? l.v : null;

  const ler = useRef(carregar);
  ler.current = carregar;
  useEffect(() => lerComAbaVisivel(() => ler.current(), RELER_MS), []);

  const reler = useCallback(() => {
    setDecidir(null);
    setVez((v) => v + 1);
  }, []);
  const feito = (texto: string, nova?: string) => {
    toast.success(texto, 7000);
    setAberta((a) => {
      if (!a) return null;
      // A oferta e o pedido já foram respondidos. A autorização assinada de novo é outra linha: a gaveta passa a mostrar a que vale.
      if (a.o === 'oferta') return null;
      return nova ? { ...a, id: nova } : a;
    });
    // Assinou em "Dar uma": a tela mostra a que passou a valer, na lista.
    if (nova && aba === 'dar') {
      setAba('lista');
      irPara(ID_DO_TITULO);
    }
    reler();
  };

  return (
    <div className="space-y-5">
      <p className={`max-w-3xl text-sm ${texto2}`}>O que {t?.nivel === 'gerente' ? 'o presidente' : 'você'} deixou o Mister fazer sem perguntar. Cada uma tem limite, data para acabar e um botão de parar.</p>
      <Partes
        rotulo="Partes das autorizações"
        partes={[
          { key: 'lista', label: 'As autorizações', conta: t?.lista.length ?? null },
          { key: 'dar', label: 'Dar uma autorização' },
          { key: 'sozinho', label: 'O que já sai sozinho' },
        ]}
        ativa={aba}
        aoEscolher={setAba}
      />
      {aba === 'dar' ? (
        <DarUma vez={vez} pedir={t?.pedir ?? null} aoDecidir={setDecidir} />
      ) : aba === 'sozinho' ? (
        <JaSaiSozinho vez={vez} />
      ) : l.tipo === 'lendo' ? (
        <div aria-busy="true">
          <p className="sr-only" role="status">
            Carregando as autorizações
          </p>
          <SkeletonList rows={4} />
        </div>
      ) : l.tipo === 'erro' ? (
        <Card className="p-6">
          <Falhou msg={l.msg} tentar={carregar} />
        </Card>
      ) : (
        <>
          {l.velha && <Faixa tom="aviso" titulo={l.velha} />}
          <AsAutorizacoes
            t={l.v}
            aoAbrir={(id, nome) => setAberta({ o: 'uma', id, nome })}
            aoVerOferta={(item) => setAberta({ o: 'oferta', item })}
            aoDecidir={setDecidir}
            aoDarUma={() => setAba('dar')}
            aoCriarPin={() => setCriandoPin(true)}
          />
        </>
      )}

      {aberta?.o === 'uma' && <GavetaDaAutorizacao key={aberta.id} id={aberta.id} nome={aberta.nome} vez={vez} pedir={t?.pedir ?? []} aoDecidir={setDecidir} aoFechar={() => setAberta(null)} />}
      {aberta?.o === 'oferta' && <GavetaDaOferta item={aberta.item} vez={vez} aoDecidir={setDecidir} aoFechar={() => setAberta(null)} />}
      {decidir && <Decisoes d={decidir} aoFeito={feito} aoReler={reler} aoFechar={() => setDecidir(null)} voltarPara={aba === 'dar' ? 'dar-uma-titulo' : ID_DO_TITULO} />}
      {criandoPin && (
        <GavetaDoPinDeAprovacao
          jaTem={false}
          aoFechar={() => setCriandoPin(false)}
          aoSalvar={() => {
            setCriandoPin(false);
            reler();
          }}
        />
      )}
    </div>
  );
}
