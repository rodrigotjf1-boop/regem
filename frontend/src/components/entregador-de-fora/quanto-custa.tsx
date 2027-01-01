'use client';

import { useCallback, useState } from 'react';
import { apiDeFora } from '@/lib/api-entregador-de-fora';
import { diaCurto, emReais } from '@/lib/conciliacao';
import { deOndeVeio, diferenca, nomeDoDia, ONDE, poucaHistoria, porDia, quantasDeFora, quantoPos, quantos, SEMANAS_DA_CONTA, SEMANAS_QUE_BASTAM, valeMaisUm, type ContaDaLoja, type QuantoCusta } from '@/lib/entregador-de-fora';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Barras, Dica, Linha, Linhas, Numero } from '@/components/preparo/pecas';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Filtros, FiltroSelect } from '@/components/ui/lista';
import { Ir, Lendo, NaoLeu, Painel } from './pecas';

// DELIVERY › RELATÓRIOS DE ENTREGA › DE FORA (protótipo `mockups/regem-entregador-de-fora.html`, "Quanto custa"): quanto sai cada entrega com
// o de fora e com o da casa, em que dia ele é chamado e a partir de quantas corridas vale ter mais um. Só lê: não mexe na escala (EF-12).

const NAO_LI = 'Não consegui somar agora. Tente de novo.';

export function QuantoCustaDeFora() {
  const [semanas, setSemanas] = useState<number>(SEMANAS_QUE_BASTAM);
  const [vez, setVez] = useState(0);
  const buscar = useCallback(() => apiDeFora.quantoCusta(semanas), [semanas]);
  const { l, carregar } = useLeitura(buscar, vez, NAO_LI);
  if (l.tipo === 'lendo') return <Lendo oQue="Somando as corridas" />;
  if (l.tipo === 'erro') return <NaoLeu msg={l.msg} tentar={carregar} />;
  if (!l.v.valores)
    return <EmptyState title="Você não vê os valores desta loja" description='Quanto custa cada entrega aparece para quem tem "Ver valores em R$".' action={<Ir para={ONDE.corridas}>Ver as corridas</Ir>} />;
  return (
    <div className="space-y-4">
      {l.velha && (
        <Card className="p-4">
          <Falhou msg={`${l.velha} O que está abaixo é da leitura de antes.`} tentar={carregar} />
        </Card>
      )}
      <Filtros>
        <FiltroSelect
          id="defora-semanas"
          rotulo="Período"
          valor={String(semanas)}
          aoMudar={(v) => {
            setSemanas(Number(v));
            setVez((x) => x + 1);
          }}
          opcoes={SEMANAS_DA_CONTA.map((n) => ({ v: String(n), rotulo: `${n} semanas` }))}
        />
      </Filtros>
      <Vista r={l.v} />
    </div>
  );
}

const quaisLojas = (lojas: readonly ContaDaLoja[]): string => (lojas.length === 1 ? lojas[0].nome : lojas.length === 2 ? 'As duas lojas' : `As ${lojas.length} lojas`);

function Vista({ r }: { r: QuantoCusta }) {
  const varias = r.lojas.length > 1;
  const comCorrida = r.lojas.filter((l) => l.deFora.corridas > 0);
  const dias = porDia(r.lojas);
  const comparadas = r.lojas.filter((l) => l.umAMais);
  const aConferir = r.lojas.reduce((s, l) => s + l.deFora.aConferir, 0);
  return (
    <>
      <p role="status" className="break-words text-sm font-semibold" data-topo>
        {quaisLojas(r.lojas)}
        {r.desde ? `, desde ${diaCurto(r.desde)}` : ''}, até ontem
      </p>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Painel id="defora-por-entrega" titulo="Por entrega" data="por-entrega">
          <div className="space-y-5">
            {r.lojas.map((l) => (
              <PorEntrega key={l.id} l={l} varias={varias} />
            ))}
          </div>
          <Dica>O da casa é o que ele ganha, dividido pelas entregas que fez: a diária mais o valor de cada entrega, pela regra de Delivery › Entregadores.</Dica>
        </Painel>
        {dias.length > 0 && (
          <Painel id="defora-em-que-dia" titulo="Em que dia" data="em-que-dia">
            <Barras
              legenda="As corridas de fora em cada dia da semana"
              barras={dias.map((d) => ({ chave: String(d.dia), nome: nomeDoDia(d.dia), apoio: null, valor: d.corridas, texto: quantos(d.corridas, 'corrida', 'corridas') }))}
            />
          </Painel>
        )}
        <Painel id="defora-vale" titulo="Vale ter mais um da casa?" data="vale">
          <div className="space-y-3 text-sm">
            {r.lojas.map((l) => {
              const v = valeMaisUm(l);
              return (
                <p key={l.id} className="break-words">
                  {v ? (
                    <>
                      <b>{v.titulo}</b> {v.texto}
                    </>
                  ) : (
                    <>
                      <b>{l.nome}: ainda é pouco para comparar.</b> {poucaHistoria(l)}
                    </>
                  )}
                </p>
              );
            })}
          </div>
          <Dica>
            {comparadas.length < r.lojas.length ? `Com ${SEMANAS_QUE_BASTAM} semanas de corridas, eu mostro se vale ter mais um da casa. ` : ''}
            {comparadas.length > 0 && comparadas[0].umAMais!.diaria > 0
              ? `Diária de ${emReais(comparadas[0].umAMais!.diaria)} e ${emReais(comparadas[0].umAMais!.porEntrega)} por entrega, pela regra da loja. `
              : ''}
            Eu não mexo na escala.
          </Dica>
        </Painel>
        {comCorrida.length > 0 && (
          <Painel id="defora-pos" titulo="O que a loja pôs" data="pos">
            <Linhas>
              {comCorrida.map((l) => {
                const d = diferenca(l.deFora.centavos, l.deFora.taxa);
                return (
                  <Linha key={l.id} titulo={l.nome} texto={quantoPos(l)}>
                    <span className="text-right">
                      <Numero forte>{emReais(d.centavos)}</Numero>
                      {d.rotulo === 'Sobra' && d.centavos > 0 && <span className="block text-xs">sobrou</span>}
                    </span>
                  </Linha>
                );
              })}
            </Linhas>
            <Dica>É a corrida menos a taxa que o cliente pagou.</Dica>
            {aConferir > 0 && (
              <Dica>
                {quantos(aConferir, 'corrida cancelada', 'corridas canceladas')} depois do aceite {aConferir === 1 ? 'fica' : 'ficam'} fora desta conta: o serviço pode ter cobrado. Confira no Portal do Parceiro ou no painel da Lalamove.
              </Dica>
            )}
          </Painel>
        )}
      </div>
      {!comCorrida.length && (
        <EmptyState title="Nenhuma corrida de fora neste período" description="Quando a loja chamar um de fora, o preço de cada entrega aparece aqui, ao lado do da casa." action={<Ir para={ONDE.corridas}>Ver as corridas</Ir>} />
      )}
    </>
  );
}

/** O preço médio de uma entrega com cada um, lado a lado, e de onde veio o do da casa. */
function PorEntrega({ l, varias }: { l: ContaDaLoja; varias: boolean }) {
  const { deFora, daCasa } = l;
  const barras = [
    ...(deFora.medio == null ? [] : [{ chave: 'fora', nome: 'De fora', apoio: quantasDeFora(l), valor: deFora.medio, texto: emReais(deFora.medio) }]),
    ...(daCasa.porEntrega == null
      ? []
      : [{ chave: 'casa', nome: 'Da casa', apoio: quantos(daCasa.entregas, 'entrega', 'entregas'), valor: daCasa.porEntrega, texto: emReais(daCasa.porEntrega), tom: 'alvo' as const }]),
  ];
  return (
    <section aria-label={l.nome} className="space-y-2">
      {varias && <h3 className="break-words text-sm font-bold">{l.nome}</h3>}
      {barras.length > 0 && <Barras legenda={`Quanto sai cada entrega, ${l.nome}`} barras={barras} />}
      {deFora.medio == null && <p className="break-words text-sm">Nenhuma corrida de fora no período.</p>}
      <Dica>{deOndeVeio(l)}</Dica>
    </section>
  );
}
