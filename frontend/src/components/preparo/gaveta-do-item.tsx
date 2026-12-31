'use client';

import { useState } from 'react';
import { apiPreparo } from '@/lib/api-quanto-preparar';
import { comMaiuscula, quantos } from '@/lib/conciliacao';
import {
  aPassada, barrasDoErro, diaComSemana, DIAS_DA_PROVA, FOLGA_MAXIMA, linhasDaConta, MINIMO, noDia, osDiasDaConta, porQueErra, previEPrecisou, quantidade, quantoDemora, quantoErra,
  quantoFugiu, quantoVai, semanas, topoDaConta, topoDoAcerto, type ItemDoPreparo, type MudancaDoItem,
} from '@/lib/quanto-preparar';
import { toast } from '@/lib/toast';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE, Faixa, Secao } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { AbrirOrdens, AbrirUma, OQueJaTem, type ParaAbrir } from './dialogos';
import { Barras, CampoQueSalva, Conta, Dica, Linha, Linhas, Numero } from './pecas';
import { ehGestao } from './use-preparo-ligado';

// A GAVETA DE UM ITEM, com duas vistas da mesma leitura: a conta de hoje, linha por linha, e o que ela errou. Tudo o que a conta usa está à
// vista: os dias que contaram, os que ficaram de fora e por quê, quem usa e quanto demora.

export type VistaDoItem = 'conta' | 'acerto';
export type AbertoNaGaveta = { loja: string; item: string; nome: string; vista: VistaDoItem };

type DaGaveta = { de: AbertoNaGaveta; vez: number; presidente: boolean; aoTrocarVista: (v: VistaDoItem) => void; aoMudar: () => void; aoAbrirOrdem: () => void; aoVerOrdens: () => void; aoFechar: () => void; voltarPara: string };

export function GavetaDoItem({ de, vez, presidente, aoTrocarVista, aoMudar, aoAbrirOrdem, aoVerOrdens, aoFechar, voltarPara }: DaGaveta) {
  const { l, carregar } = useLeitura(() => apiPreparo.item(de.loja, de.item), vez, 'Não consegui ler a conta deste item agora.');
  const [aberto, setAberto] = useState<'abrir' | 'mudar' | 'tem' | null>(null);
  const fechar = () => setAberto(null);
  const r = l.tipo === 'ok' ? l.v : null;
  const linha = r?.linha;
  const botao = (rotulo: string, aoTocar: () => void, principal = false) => (
    <Button key={rotulo} type="button" variant={principal ? 'default' : 'outline'} className={BOTAO_DO_PE} onClick={aoTocar}>
      {rotulo}
    </Button>
  );
  const daConta = linha && [
    // A receita que rende noutra unidade não tem a quantidade desta porta: a ordem é pela "Nova ordem".
    linha.situacao === 'abrir' && botao('Abrir a ordem', () => setAberto('abrir'), true),
    linha.situacao === 'abrir' && botao('Mudar a quantidade', () => setAberto('mudar')),
    (linha.situacao === 'mostra' || linha.situacao === 'cedo') && linha.passo !== null && botao('Abrir uma ordem', () => setAberto('mudar'), true),
    (linha.situacao === 'aberta' || ((linha.situacao === 'mostra' || linha.situacao === 'cedo') && linha.passo === null)) && botao('Ir para as ordens', aoVerOrdens),
    botao('O que já tem', () => setAberto('tem')),
  ];

  return (
    <>
      <Gaveta
        titulo={de.nome}
        aoFechar={aoFechar}
        voltarPara={voltarPara}
        media
        rodape={r && (de.vista === 'conta' ? <>{daConta}</> : botao('Ver a conta de hoje', () => aoTrocarVista('conta')))}
      >
        {l.tipo === 'lendo' && (
          <div aria-busy="true">
            <p className="sr-only" role="status">
              Carregando a conta
            </p>
            <SkeletonList rows={4} />
          </div>
        )}
        {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
        {r && (
          <div className="space-y-4 text-sm">
            {l.tipo === 'ok' && l.velha && <Falhou msg={`${l.velha} A conta abaixo é a da leitura de antes.`} tentar={carregar} />}
            <p className={`break-words ${texto2}`}>{r.loja.nome}</p>
            {de.vista === 'conta' ? <AConta r={r} presidente={presidente} aoMudar={aoMudar} aoVerAcerto={() => aoTrocarVista('acerto')} /> : <OAcerto r={r} />}
          </div>
        )}
      </Gaveta>
      {r && linha && aberto === 'abrir' && (
        <AbrirOrdens
          unica
          linhas={linha.situacao === 'abrir' && linha.fazer !== null ? [linha as ParaAbrir] : []}
          lojas={[r.loja]}
          aoAbrir={aoAbrirOrdem}
          aoMudar={aoMudar}
          aoFechar={fechar}
        />
      )}
      {r && linha && aberto === 'mudar' && <AbrirUma linha={linha} hoje={r.hoje} nome={linha.nome} aoAbrir={aoAbrirOrdem} aoMudar={aoMudar} aoFechar={fechar} />}
      {r && linha && aberto === 'tem' && (
        <OQueJaTem
          de={{ loja: linha.loja, item: linha.item, nome: linha.nome, unidade: linha.unidade, tem: linha.tem, dito: linha.temDeQuem === 'pessoa' }}
          aoMudar={aoMudar}
          aoFechar={fechar}
        />
      )}
    </>
  );
}

function AConta({ r, presidente, aoMudar, aoVerAcerto }: { r: ItemDoPreparo; presidente: boolean; aoMudar: () => void; aoVerAcerto: () => void }) {
  const { linha: l, hoje, conta } = r;
  const topo = topoDaConta(r);
  const parcelas = linhasDaConta(r);
  const dias = osDiasDaConta(r);
  const mudar = async (m: Omit<MudancaDoItem, 'loja' | 'item'>, feito: string) => {
    await apiPreparo.mudarItem({ loja: l.loja, item: l.item, ...m });
    toast.success(feito);
    aoMudar();
  };
  return (
    <>
      <Faixa tom={topo.tom} titulo={topo.titulo}>
        {topo.texto}
      </Faixa>
      {l.situacao === 'mostra' && l.conta === 'mostra' && l.semanaPassada && (
        <Secao titulo={comMaiuscula(aPassada(hoje))}>
          <p className="break-words">Saíram {quantidade(l.semanaPassada.saiu, l.unidade)}. Neste item, é o número que menos erra.</p>
        </Secao>
      )}
      {!conta && l.semanaPassada && (
        <Secao titulo="O que eu tenho">
          <p className="break-words">
            {comMaiuscula(noDia(l.semanaPassada.dia, hoje))}, saíram {quantidade(l.semanaPassada.saiu, l.unidade)}.
          </p>
          <Dica>Um dia só não é conta. Se fizer o mesmo, olhe o movimento no meio do dia.</Dica>
        </Secao>
      )}
      {parcelas.length > 0 && (
        <Secao titulo="A conta">
          <Conta parcelas={parcelas} />
        </Secao>
      )}
      <Secao titulo={`${comMaiuscula(semanas(hoje))} que contaram`}>
        {dias.barras.length ? <Barras legenda={`O que a loja precisou, ${semanas(hoje)}`} barras={dias.barras} /> : <p>Ainda não há dia que conte. Preciso de {MINIMO}.</p>}
        {dias.completei.map((t) => (
          <Dica key={t}>{t}</Dica>
        ))}
        {dias.fora && <Dica>{dias.fora}</Dica>}
      </Secao>
      {r.quemUsa.length > 0 && (
        <Secao titulo="Quem usa">
          <Linhas>
            {r.quemUsa.map((u) => (
              <Linha key={u.nome} titulo={u.nome}>
                <Numero>{quantoVai(u.quanto, l.unidade)}</Numero>
              </Linha>
            ))}
          </Linhas>
          <Dica>Vem da ficha técnica de cada produto.{r.pelaReceita && ' O que saiu nos outros dias é a venda de cada um deles vezes a receita de hoje.'}</Dica>
        </Secao>
      )}
      <Secao titulo="Demora para ficar pronta">
        <p className="break-words">{quantoDemora(r)}</p>
        {ehGestao() ? (
          <CampoQueSalva
            key={`hora-${l.item}`}
            rotulo="Até que horas precisa ficar pronto"
            dica="Vale todo dia, nesta loja. Com a hora e o tempo medido, a lista diz quando começar."
            tipo="time"
            gravado={l.prontoAte ?? ''}
            aoSalvar={(hora) => mudar({ prontoAte: hora || null }, hora ? 'Hora guardada.' : 'Hora apagada.')}
          />
        ) : (
          l.prontoAte && <p>Precisa ficar pronto às {l.prontoAte}.</p>
        )}
      </Secao>
      {presidente && conta && (
        <Secao titulo="A folga">
          {conta.folgaEmTudo ? (
            <p className="break-words">Os ajustes pedem a mesma folga em tudo. Para mudar só a deste item, escolha "De cada item" lá.</p>
          ) : (
            <CampoQueSalva
              key={`folga-${l.item}`}
              rotulo="Folga deste item, em %"
              dica={`A sugerida é ${conta.folgaDeFabrica}%, pela validade e pelo custo. Vazio, vale a sugerida.`}
              tipo="numero"
              sufixo="%"
              gravado={conta.folgaDoItem === null ? '' : String(conta.folgaDoItem)}
              ler={(t) => (/^\d{1,2}$/.test(t.trim()) && Number(t) <= FOLGA_MAXIMA ? {} : { erro: `De 0 a ${FOLGA_MAXIMA}, sem vírgula.` })}
              aoSalvar={(t) => mudar({ folga: t ? Number(t) : null }, 'Conta refeita.')}
            />
          )}
        </Secao>
      )}
      {r.prova && (
        <Secao titulo="Quanto esta conta erra">
          <p className="break-words">{quantoErra(r.prova)}</p>
          <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} onClick={aoVerAcerto}>
            Ver o previsto e o real
          </Button>
        </Secao>
      )}
    </>
  );
}

function OAcerto({ r }: { r: ItemDoPreparo }) {
  const { linha: l, hoje, prova, ultimos } = r;
  const topo = topoDoAcerto(r);
  return (
    <>
      <Faixa tom={topo.tom} titulo={topo.titulo}>
        {topo.texto}
      </Faixa>
      {prova && (
        <Secao titulo="Os dois erros">
          <Barras legenda="O erro médio da conta e o de repetir a semana passada" barras={barrasDoErro(prova)} />
          <Dica>
            {prova.dias < DIAS_DA_PROVA ? `Em ${quantos(prova.dias, 'dia medido', 'dias medidos')} dos últimos ${DIAS_DA_PROVA}` : `Nos últimos ${DIAS_DA_PROVA} dias`}. Por dia, a conta erra {quantidade(prova.porDia, l.unidade)}.
          </Dica>
        </Secao>
      )}
      {l.conta === 'mostra' && (
        <Secao titulo="Por que ela erra aqui">
          {porQueErra(r).map((t) => (
            <p key={t} className="break-words">
              {t}
            </p>
          ))}
          <Dica>Continuo tentando. Quando ela ganhar, passo a oferecer a ordem.</Dica>
        </Secao>
      )}
      <Secao titulo="Os últimos 7 dias">
        {ultimos.length ? (
          <Linhas>
            {ultimos.map((d) => (
              <Linha key={d.dia} titulo={comMaiuscula(diaComSemana(d.dia, hoje))} texto={previEPrecisou(d, l.unidade)}>
                <Numero forte>{quantoFugiu(d)}</Numero>
              </Linha>
            ))}
          </Linhas>
        ) : (
          <p>Ainda não há dia para comparar.</p>
        )}
        {ultimos.some((d) => !d.gravada) && <Dica>O dia em que a lista ainda não existia foi refeito só com o que se sabia na véspera.</Dica>}
      </Secao>
    </>
  );
}
