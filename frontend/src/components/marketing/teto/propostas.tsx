'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { handleApiError } from '@/lib/api';
import { apiCampanhasComTeto } from '@/lib/api-campanhas-com-teto';
import { lojasDaTela, mesEscrito, type TelaDasPropostas } from '@/lib/campanhas-com-teto';
import { toast } from '@/lib/toast';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { GavetaDosAjustes } from './ajustes-das-campanhas';
import { PedirUmaCampanha } from './decidir';
import { GavetaDaCampanha } from './gaveta-da-campanha';
import { ID_DA_LISTA, ListaDasCampanhas } from './lista-das-campanhas';
import { MudarOTeto } from './mudar-o-teto';
import { ComoOMesEsta, OPorque, OQueFaltaParaSair, OQuePedeVoce, OTetoDoMes } from './quadros';

// A ABA PROPOSTAS de Delivery › Marketing (protótipo `mockups/regem-campanhas-e-vagas.html`): o teto do mês, a proposta da semana com o porquê e a
// lista de tudo que gasta dele. O presidente decide e manda; o gerente vê sem dinheiro e pede.

type DaPagina = {
  /** A campanha que a página mandou abrir: a que a lei segurou na aba Campanhas. */
  abrir: string | null;
  aoAberta: () => void;
  aoVerCampanhas: () => void;
  aoVerResultados: () => void;
};

export function AbaDasPropostas(pagina: DaPagina) {
  const { l, carregar, trocar } = useLeitura(apiCampanhasComTeto.tela, 0, 'Não consegui ler as campanhas agora. Nada foi mandado.');
  if (l.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando as propostas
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
    <div id="campanhas-teto-aba" className="space-y-4">
      {l.velha && (
        <Card className="p-4">
          <Falhou msg={`${l.velha} A tela é a da leitura de antes.`} tentar={carregar} />
        </Card>
      )}
      <AsPropostas t={l.v} aoReler={carregar} aoTrocar={trocar} pagina={pagina} />
    </div>
  );
}

function AsPropostas({ t, aoReler, aoTrocar, pagina }: { t: TelaDasPropostas; aoReler: () => void; aoTrocar: (t: TelaDasPropostas) => void; pagina: DaPagina }) {
  const [campanha, setCampanha] = useState<{ id: string; nome: string } | null>(null);
  const [aberto, setAberto] = useState<'teto' | 'ajustes' | 'pedir' | null>(null);
  const [indo, setIndo] = useState<'montar' | 'modelo' | null>(null);
  const ocupado = useRef(false);
  const fechar = () => setAberto(null);
  const abrir = useCallback((id: string) => setCampanha({ id, nome: t.campanhas.find((c) => c.id === id)?.nome ?? 'A campanha' }), [t]);

  // A página mandou abrir uma: só depois de a tela estar lida, e uma vez.
  const { abrir: daPagina, aoAberta } = pagina;
  useEffect(() => {
    if (!daPagina) return;
    abrir(daPagina);
    aoAberta();
  }, [daPagina, abrir, aoAberta]);

  const fazer = async (qual: 'montar' | 'modelo', chamar: () => Promise<void>, falha: string) => {
    if (ocupado.current) return;
    ocupado.current = true;
    setIndo(qual);
    try {
      await chamar();
    } catch (e) {
      toast.error(handleApiError(e, falha), 8000);
    } finally {
      ocupado.current = false;
      setIndo(null);
    }
  };
  const montar = () => void fazer('montar', async () => aoTrocar(await apiCampanhasComTeto.montar()), 'Não consegui montar as propostas agora. Nada foi mandado.');
  const pedirOModelo = () =>
    fazer(
      'modelo',
      async () => {
        const { whatsapp } = await apiCampanhasComTeto.pedirOModelo();
        if (whatsapp.modelo === 'aprovado') toast.success('A Meta aprovou. Já dá para mandar.', 6000);
        else if (whatsapp.modelo === 'recusado') toast.error('A Meta recusou a mensagem.', 8000);
        else toast.info('A Meta ainda não respondeu. Costuma levar menos de um dia.', 6000);
        aoReler();
      },
      'Não consegui falar com a Meta agora.',
    );

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className={`min-w-0 break-words text-sm ${texto2}`}>
          {lojasDaTela(t.lojas)} · {mesEscrito(t)}
        </p>
        {t.mudaOTeto && (
          <Button type="button" size="sm" variant="outline" onClick={() => setAberto('ajustes')}>
            Ajustes
          </Button>
        )}
      </div>
      <ComoOMesEsta t={t} montando={indo === 'montar'} aoMontar={montar} aoMudarOTeto={() => setAberto('teto')} />
      {!t.semTeto && <OQueFaltaParaSair w={t.whatsapp} pedindo={indo === 'modelo'} aoPedir={t.mudaOTeto ? () => void pedirOModelo() : null} />}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <OQuePedeVoce t={t} aoAbrir={abrir} aoPedirUma={() => setAberto('pedir')} />
        <OTetoDoMes t={t} aoMudar={() => setAberto('teto')} />
        <OPorque t={t} />
      </div>
      <ListaDasCampanhas t={t} aoAbrir={abrir} />
      {campanha && (
        <GavetaDaCampanha
          key={campanha.id}
          id={campanha.id}
          nome={campanha.nome}
          t={t}
          aoFechar={() => setCampanha(null)}
          aoMudou={aoReler}
          pedindoModelo={indo === 'modelo'}
          aoPedirModelo={pedirOModelo}
          aoVerCampanhas={pagina.aoVerCampanhas}
          aoVerResultados={pagina.aoVerResultados}
        />
      )}
      {aberto === 'teto' && (
        <MudarOTeto
          t={t}
          voltarPara={ID_DA_LISTA}
          aoFechar={fechar}
          aoFeito={() => {
            fechar();
            aoReler();
          }}
          aoReler={() => {
            fechar();
            aoReler();
          }}
        />
      )}
      {aberto === 'ajustes' && (
        <GavetaDosAjustes
          ajustes={t.ajustes}
          voltarPara={ID_DA_LISTA}
          aoSalvo={aoReler}
          aoFechar={fechar}
          aoReler={() => {
            fechar();
            aoReler();
          }}
        />
      )}
      {aberto === 'pedir' && (
        <PedirUmaCampanha
          lojas={t.lojas}
          voltarPara={ID_DA_LISTA}
          aoFechar={fechar}
          aoFeito={() => {
            fechar();
            aoReler();
          }}
          aoReler={() => {
            fechar();
            aoReler();
          }}
        />
      )}
    </>
  );
}
