'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiIaDoDono } from '@/lib/api-ia-do-dono';
import { estaFechada } from '@/lib/ia-do-dono';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { GavetaDoPinDeAprovacao } from '@/components/mister/pin-de-aprovacao';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { texto2 } from '@/components/ui/lista';
import { Partes } from '@/components/ui/partes';
import { SkeletonList } from '@/components/ui/skeleton';
import { AjustesDaIa } from './ajustes-da-ia';
import { AsLigacoes, ID_DAS_LIGACOES } from './as-ligacoes';
import { Decisoes, type Decidir } from './dialogos';
import { GavetaDaLigacao } from './gaveta-da-ligacao';
import { OQueElaLeu } from './o-que-ela-leu';

// CONFIGURAÇÕES › APLICATIVOS CONECTADOS › A SUA IA (fase VI3; protótipo `mockups/regem-ia-do-dono.html`): o presidente liga o Claude ou o ChatGPT
// dele ao Regem, só para consultar. A porta nasce fechada: enquanto o servidor responde "não existe", a tela diz que esta parte ainda não abriu.
// A lista dos aplicativos continua como era, na primeira parte.

type Aba = 'aplicativos' | 'ia' | 'lidas' | 'ajustes';
const RELER_MS = 60_000;
const NAO_LI = 'Não consegui ler as ligações agora. Na dúvida, nenhuma IA recebe resposta.';

export function AIaDoDono({ aplicativos }: { aplicativos: React.ReactNode }) {
  const [aba, setAba] = useState<Aba>('aplicativos');
  const [vez, setVez] = useState(0);
  const { l, carregar } = useLeitura(apiIaDoDono.quadro, vez, NAO_LI);
  const [aberta, setAberta] = useState<string | null>(null);
  const [decidir, setDecidir] = useState<Decidir | null>(null);
  const [soDesta, setSoDesta] = useState('');
  const [criandoPin, setCriandoPin] = useState(false);
  const [pendentes, setPendentes] = useState(0);
  const irPara = useLevarOFoco();

  const q = l.tipo === 'ok' && !estaFechada(l.v) && l.v.presidente ? l.v : null;
  const fechada = l.tipo === 'ok' && !q;
  // Fechou com a pessoa numa das partes que somem: ela fica na que explica.
  const parte: Aba = !q && (aba === 'lidas' || aba === 'ajustes') ? 'ia' : aba;

  // O aviso do Mister e a página de autorizar trazem a pessoa direto para cá: `?parte=ia`, ou `?parte=lidas`. Lido depois do 1º desenho (V35).
  useEffect(() => {
    const pedida = new URLSearchParams(window.location.search).get('parte');
    if (pedida === 'ia' || pedida === 'lidas') setAba(pedida);
  }, []);
  // A sua IA consulta a qualquer hora, e a ligação para sozinha: com a parte aberta, ela se relê.
  const ler = useRef(carregar);
  ler.current = carregar;
  const acompanha = !!q && parte === 'ia';
  useEffect(() => (acompanha ? lerComAbaVisivel(() => ler.current(), RELER_MS) : undefined), [acompanha]);

  const reler = useCallback(() => {
    setDecidir(null);
    setVez((v) => v + 1);
  }, []);
  /** `saiu`: a ligação deixou a lista, e a gaveta dela fecha junto. */
  const feito = (texto: string, saiu = false) => {
    toast.success(texto, 7000);
    if (saiu) {
      setAberta(null);
      irPara(ID_DAS_LIGACOES);
    }
    reler();
  };
  const trocar = (nova: Aba) => {
    if (parte === 'ajustes' && nova !== 'ajustes' && pendentes > 0) return toast.error('Salve ou descarte as alterações antes de trocar de parte.');
    if (nova !== 'lidas') setSoDesta('');
    setAba(nova);
  };
  const linha = q?.ligacoes.find((x) => x.id === aberta) ?? null;

  return (
    <div className="space-y-5">
      <Partes
        rotulo="Partes dos aplicativos conectados"
        partes={[
          { key: 'aplicativos', label: 'Aplicativos' },
          { key: 'ia', label: 'A sua IA', conta: q ? q.ligacoes.length : null },
          ...(q ? [{ key: 'lidas' as const, label: 'O que ela leu' }, { key: 'ajustes' as const, label: 'Ajustes' }] : []),
        ]}
        ativa={parte}
        aoEscolher={trocar}
      />
      {parte === 'aplicativos' ? (
        aplicativos
      ) : (
        <>
          <p className={`max-w-3xl text-sm ${texto2}`}>
            {parte === 'lidas'
              ? 'Cada consulta fica anotada por 90 dias: quem, o quê e quando. E o que ficou de fora.'
              : parte === 'ajustes'
                ? 'Até onde vai a sua IA. O que os assistentes leem do cardápio se muda em Delivery › Configurações › Integrações.'
                : 'Você pergunta da loja no ChatGPT ou no Claude que já usa. Só para consultar.'}
          </p>
          {l.tipo === 'lendo' ? (
            <div aria-busy="true">
              <p className="sr-only" role="status">
                Lendo as ligações
              </p>
              <SkeletonList rows={4} />
            </div>
          ) : l.tipo === 'erro' ? (
            <Card className="p-6">
              <Falhou msg={l.msg} tentar={carregar} />
            </Card>
          ) : fechada || !q ? (
            <EmptyState
              title="Esta parte ainda não abriu"
              description="É a primeira porta do Regem para uma IA que não é nossa. Ela abre depois de um teste de segurança feito por gente de fora."
            />
          ) : (
            <>
              {l.velha && (
                <Faixa tom="aviso" titulo={l.velha}>
                  O que está na tela é a leitura de antes.
                </Faixa>
              )}
              {parte === 'ia' && <AsLigacoes q={q} aoAbrir={setAberta} aoDecidir={setDecidir} aoReler={reler} aoCriarPin={() => setCriandoPin(true)} />}
              {parte === 'lidas' && <OQueElaLeu hoje={q.hoje} soDesta={soDesta} aoVerALigacao={(id) => { setSoDesta(''); setAba('ia'); setAberta(id); }} />}
              {parte === 'ajustes' && <AjustesDaIa ajuste={q.ajuste} aoSalvo={reler} aoPendentes={setPendentes} />}
            </>
          )}
        </>
      )}

      {linha && q && (
        <GavetaDaLigacao
          key={linha.id}
          l={linha}
          hoje={q.hoje}
          aoDecidir={setDecidir}
          aoVerOQueLeu={() => {
            setAberta(null);
            setSoDesta(linha.id);
            setAba('lidas');
          }}
          aoFechar={() => setAberta(null)}
        />
      )}
      {decidir && q && <Decisoes key={decidir.o + ('id' in decidir ? decidir.id : '')} d={decidir} q={q} aoFeito={feito} aoReler={reler} aoFechar={() => setDecidir(null)} />}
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
