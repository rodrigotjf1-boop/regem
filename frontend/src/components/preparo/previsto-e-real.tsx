'use client';

import { useState } from 'react';
import { apiPreparo } from '@/lib/api-quanto-preparar';
import { comMaiuscula, emLista, naLoja, quantos } from '@/lib/conciliacao';
import { barrasDoErro, comALoja, comoFoiOntem, diaComSemana, DIAS_DA_PROVA, MINIMO, MINIMO_DA_PROVA, porcento, previEPrecisou, quantoFugiu, type PrevistoEReal } from '@/lib/quanto-preparar';
import { toast } from '@/lib/toast';
import { Bloco } from '@/components/conciliacao/quadro';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SkeletonList } from '@/components/ui/skeleton';
import { OQueHouve, type DiaQueHouve } from './dialogos';
import { GavetaDoItem, type AbertoNaGaveta } from './gaveta-do-item';
import { ID_DO_ACERTO, ItemPorItem } from './lista-do-preparo';
import { NenhumItem } from './quadros';
import { Barras, Dica, Linha, Linhas, Numero, useEnvio, useRelerComOFoco } from './pecas';
import { ehGestao } from './use-preparo-ligado';

// PREVISTO E REAL (QP-5): ontem, o erro da conta contra o de repetir a semana passada, os dias em que ela mais errou e o acerto de cada item.
// O erro é sempre da conta, e fica à vista: nenhum quadro diz quem errou.

export function OPrevistoEOReal({ presidente, aoAbrirOrdem, aoVerOrdens }: { presidente: boolean; aoAbrirOrdem: () => void; aoVerOrdens: () => void }) {
  const [vez, setVez] = useState(0);
  const { l, carregar } = useLeitura(apiPreparo.previstoEReal, vez, 'Não consegui ler o previsto e o real agora.');
  if (l.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando o previsto e o real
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
          <Falhou msg={`${l.velha} O que está abaixo é da leitura de antes.`} tentar={carregar} />
        </Card>
      )}
      <Vista r={l.v} vez={vez} presidente={presidente} aoReler={() => setVez((v) => v + 1)} aoAbrirOrdem={aoAbrirOrdem} aoVerOrdens={aoVerOrdens} />
    </div>
  );
}

type AContar = { dias: DiaQueHouve[]; ontem: boolean };
function Vista({ r, vez, presidente, aoReler, aoAbrirOrdem, aoVerOrdens }: { r: PrevistoEReal; vez: number; presidente: boolean; aoReler: () => void; aoAbrirOrdem: () => void; aoVerOrdens: () => void }) {
  const [contando, setContando] = useState<AContar | null>(null);
  const [item, setItem] = useState<AbertoNaGaveta | null>(null);
  const reler = useRelerComOFoco(r, ID_DO_ACERTO, aoReler);
  const hoje = r.lojas[0]?.ontem ?? '';
  const gestao = ehGestao();
  return (
    <>
      {r.falharam.length > 0 && (
        <Card className="p-4">
          <Falhou msg={`Não consegui refazer a conta ${emLista(r.falharam.map((l) => naLoja(l.nome)))}. O que está abaixo é das outras lojas.`} tentar={aoReler} />
        </Card>
      )}
      {r.itens.length > 0 && (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          <Ontem r={r} aoContar={gestao ? (dias) => setContando({ dias, ontem: true }) : null} aoMudar={reler} />
          <Erro r={r} />
          <OsPiores r={r} hoje={hoje} aoContar={gestao ? (dia) => setContando({ dias: [dia], ontem: false }) : null} />
        </div>
      )}
      {r.itens.length > 0 ? (
        <ItemPorItem linhas={r.itens} lojas={r.lojas} hoje={hoje} aoVer={(l) => setItem({ loja: l.loja, item: l.item, nome: l.nome, vista: 'acerto' })} />
      ) : (
        r.lojas.length > 0 && <NenhumItem />
      )}
      {contando && <OQueHouve {...contando} itens={r.itens} hoje={hoje} aoMudar={reler} aoFechar={() => setContando(null)} />}
      {item && (
        <GavetaDoItem
          key={`${item.loja}|${item.item}`}
          de={item}
          vez={vez}
          presidente={presidente}
          aoTrocarVista={(vista) => setItem({ ...item, vista })}
          aoMudar={aoReler}
          aoAbrirOrdem={aoAbrirOrdem}
          aoVerOrdens={aoVerOrdens}
          aoFechar={() => setItem(null)}
          voltarPara={ID_DO_ACERTO}
        />
      )}
    </>
  );
}

function Ontem({ r, aoContar, aoMudar }: { r: PrevistoEReal; aoContar: ((dias: DiaQueHouve[]) => void) | null; aoMudar: () => void }) {
  const { enviando, mandar } = useEnvio({ falha: 'Não consegui desfazer agora. Tente de novo.', aoMudar, aoFechar: () => undefined });
  const { ontem } = r;
  // O servidor manda alguns dos que fugiram; os outros, a frase conta.
  const outros = ontem.itens - ontem.acertos - ontem.fugiram.length;
  const comMotivo = r.lojas.flatMap((l) => (l.motivo ? [{ loja: l, motivo: l.motivo }] : []));
  return (
    <Bloco titulo="Ontem">
      <p className="break-words text-sm">{comoFoiOntem(ontem)}</p>
      {ontem.fugiram.length > 0 && (
        <Linhas>
          {ontem.fugiram.map((f) => (
            <Linha key={`${f.loja}|${f.item}`} titulo={comALoja(f.nome, f.loja, r.lojas)} texto={previEPrecisou(f, f.unidade)}>
              <Numero forte>{quantoFugiu(f)}</Numero>
            </Linha>
          ))}
        </Linhas>
      )}
      {outros > 0 && <Dica>E mais {quantos(outros, 'item', 'itens')}. Veja cada um na lista abaixo.</Dica>}
      {comMotivo.map(({ loja, motivo }) => (
        <div key={loja.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
          <p className="min-w-0 flex-1 basis-56 break-words">
            O motivo {naLoja(loja.nome)}: <b>{motivo.motivo}</b>. O dia ficou fora da conta.
          </p>
          {aoContar && (
            <Button type="button" size="sm" variant="outline" disabled={enviando} onClick={() => void mandar(() => apiPreparo.desfazerDia(motivo.id), () => void toast.success('O dia voltou para a conta.'))} aria-label={`Desfazer o motivo ${naLoja(loja.nome)}`}>
              Desfazer
            </Button>
          )}
        </div>
      ))}
      {aoContar && (
        <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} onClick={() => aoContar(r.lojas.map((l) => ({ loja: l.id, nome: l.nome, dia: l.ontem })))}>
          Contar o que houve
        </Button>
      )}
    </Bloco>
  );
}

function Erro({ r: { erro } }: { r: PrevistoEReal }) {
  return (
    <Bloco titulo={`Nos últimos ${DIAS_DA_PROVA} dias`}>
      {erro ? (
        <>
          <Barras legenda="O erro médio da conta e o de repetir a semana passada" barras={barrasDoErro(erro)} />
          <Dica>
            É o erro médio. A conta erra menos em {erro.ganhaEm} de {quantos(erro.itens, 'item', 'itens')}. Cada dia foi refeito só com o que se sabia na véspera.
          </Dica>
        </>
      ) : (
        <p className="break-words text-sm">Ainda não dá para dizer. Preciso de {MINIMO_DA_PROVA} dias medidos de pelo menos um item.</p>
      )}
    </Bloco>
  );
}

function OsPiores({ r, hoje, aoContar }: { r: PrevistoEReal; hoje: string; aoContar: ((dia: DiaQueHouve) => void) | null }) {
  if (!r.piores.length) return null;
  return (
    <Bloco titulo="Os dias em que mais errei">
      <Linhas>
        {r.piores.map((p) => {
          const loja = r.lojas.find((l) => l.id === p.loja);
          const dia = comMaiuscula(diaComSemana(p.dia, hoje));
          return (
            <Linha key={`${p.loja}|${p.dia}`} titulo={comALoja(dia, p.loja, r.lojas)} texto={p.porque ?? 'Sem motivo anotado'}>
              <span className="flex flex-wrap items-center gap-3">
                <Numero forte>{porcento(p.erro)}</Numero>
                {aoContar && loja && !p.porque && (
                  <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} onClick={() => aoContar({ loja: p.loja, nome: loja.nome, dia: p.dia })} aria-label={`Contar o que houve: ${comALoja(dia, p.loja, r.lojas)}`}>
                    Contar o que houve
                  </Button>
                )}
              </span>
            </Linha>
          );
        })}
      </Linhas>
      <Dica>Data que a loja viveu menos de {MINIMO} vezes não entra na conta. É nela que mais se erra.</Dica>
    </Bloco>
  );
}
