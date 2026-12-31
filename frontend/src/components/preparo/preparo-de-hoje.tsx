'use client';

import { useEffect, useState } from 'react';
import { apiPreparo } from '@/lib/api-quanto-preparar';
import { emLista, naLoja } from '@/lib/conciliacao';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { diaComSemana, paraAbrir, type ListaDoPreparo } from '@/lib/quanto-preparar';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { AbrirOrdens } from './dialogos';
import { GavetaDoItem, type AbertoNaGaveta } from './gaveta-do-item';
import { ID_DO_PREPARO, OQuePreparar } from './lista-do-preparo';
import { useRelerComOFoco } from './pecas';
import { FaixaDasOrdens, LojaFechada, LojaNova, NenhumItem, OQuePesaHoje, TirarHoje } from './quadros';

// TAREFAS › PEDIDOS DE PRODUÇÃO › PREPARO DE HOJE (protótipo `mockups/regem-quanto-preparar.html`, QP-1 a QP-7; mig 653, só nuvem, desligado
// de fábrica): o que fazer hoje, item por item, com a conta aberta, e as ordens com um toque. Quem abre é uma pessoa; a conta e a situação de
// cada linha são do servidor.

/** O saldo e as ordens mudam com a venda e com a cozinha: a lista acompanha enquanto está à vista. */
const RELER_A_CADA = 120_000;
const NAO_DEU = 'Não consegui fazer a conta de hoje. As ordens que já estão abertas continuam valendo.';

export function PreparoDeHoje({ aoAbrirOrdem, aoVerOrdens }: { aoAbrirOrdem: () => void; aoVerOrdens: () => void }) {
  const [vez, setVez] = useState(0);
  const { l, carregar, trocar } = useLeitura(apiPreparo.lista, vez, NAO_DEU);
  useEffect(() => lerComAbaVisivel(carregar, RELER_A_CADA), [carregar]);
  if (l.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Fazendo a conta de hoje
        </p>
        <SkeletonList rows={6} />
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
          <Falhou msg={`${l.velha} A lista abaixo é a da leitura de antes.`} tentar={carregar} />
        </Card>
      )}
      <Vista r={l.v} vez={vez} aoReler={() => setVez((v) => v + 1)} aoVirOutraLista={trocar} aoAbrirOrdem={aoAbrirOrdem} aoVerOrdens={aoVerOrdens} />
    </div>
  );
}

function Vista({ r, vez, aoReler, aoVirOutraLista, aoAbrirOrdem, aoVerOrdens }: {
  r: ListaDoPreparo;
  vez: number;
  aoReler: () => void;
  aoVirOutraLista: (l: ListaDoPreparo) => void;
  aoAbrirOrdem: () => void;
  aoVerOrdens: () => void;
}) {
  const [abrindo, setAbrindo] = useState(false);
  const [item, setItem] = useState<AbertoNaGaveta | null>(null);
  const reler = useRelerComOFoco(r, ID_DO_PREPARO, aoReler);
  const abrir = paraAbrir(r);
  const varias = r.lojas.length > 1;
  // A loja que acabou de começar tem o quadro dela; a que não vende nada feito na loja, o que diz de onde os itens vêm.
  const novas = r.lojas.filter((l) => l.nova && !l.semItens && !l.fechada);
  return (
    <>
      {r.lojas.length > 0 && (
        <p className={`break-words text-sm ${texto2}`}>
          {varias ? `${r.lojas.length} lojas` : r.lojas[0].nome}, {diaComSemana(r.lojas[0].hoje, r.lojas[0].hoje)}
        </p>
      )}
      {r.falharam.length > 0 && (
        <Card className="p-4">
          <Falhou msg={`Não consegui fazer a conta de hoje ${emLista(r.falharam.map((l) => naLoja(l.nome)))}. As ordens que já estão abertas continuam valendo.`} tentar={aoReler} />
        </Card>
      )}
      <FaixaDasOrdens abrir={abrir} lojas={r.lojas} aoAbrir={() => setAbrindo(true)} />
      {r.lojas.filter((l) => l.fechada).map((l) => (
        <LojaFechada key={l.id} loja={l} />
      ))}
      {novas.map((l) => (
        <LojaNova key={l.id} loja={l} varias={varias} />
      ))}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <OQuePesaHoje lojas={r.lojas} aoMudar={reler} />
        <TirarHoje lojas={r.lojas} aoMudar={reler} />
      </div>
      {r.itens.length > 0 ? (
        <OQuePreparar linhas={r.itens} lojas={r.lojas} aoVer={(l) => setItem({ loja: l.loja, item: l.item, nome: l.nome, vista: 'conta' })} />
      ) : (
        r.lojas.some((l) => l.semItens && !l.fechada) && <NenhumItem />
      )}
      {abrindo && (
        <AbrirOrdens
          linhas={abrir}
          lojas={r.lojas}
          aoVirOutraLista={aoVirOutraLista}
          aoAbrir={aoAbrirOrdem}
          aoMudar={reler}
          aoFechar={() => setAbrindo(false)}
        />
      )}
      {item && (
        <GavetaDoItem
          key={`${item.loja}|${item.item}`}
          de={item}
          vez={vez}
          presidente={r.eu.presidente}
          aoTrocarVista={(vista) => setItem({ ...item, vista })}
          aoMudar={aoReler}
          aoAbrirOrdem={aoAbrirOrdem}
          aoVerOrdens={aoVerOrdens}
          aoFechar={() => setItem(null)}
          voltarPara={ID_DO_PREPARO}
        />
      )}
    </>
  );
}
