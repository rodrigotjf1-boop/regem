'use client';

import { useState } from 'react';
import { apiLixo } from '@/lib/api-o-lixo';
import { comMaiuscula, diaBr, emReais } from '@/lib/conciliacao';
import { barrasPorSemana, DA_SITUACAO_DO_LIXO, desdeQuandoMudou, oQueDeu, type ItemDoLixo } from '@/lib/o-lixo';
import { diaComSemana, quantoVai } from '@/lib/quanto-preparar';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE, Faixa, Secao } from '@/components/financeiro/contas/pecas';
import { Barras, Dica, Linha, Linhas, Numero } from '@/components/preparo/pecas';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { JaSeiOMotivo, Testar } from './dialogos';
import { DecidirAMudanca } from './quadros';

// A GAVETA DE UM ITEM: quando foi, o que eu acho (sempre dito como opinião), a mudança que dá para testar e o que ela deu. Nenhuma linha diz quem
// anotou.

export type AbertoNoLixo = { loja: string; item: string; nome: string; lojaNome: string | null };
/** Os dias aparecem até aqui; o resto entra na soma do mês. */
const DIAS_NA_GAVETA = 12;

export function GavetaDoLixo({ de, hoje, vez, aoMudar, aoMudarPedido, aoFechar, voltarPara }: {
  de: AbertoNoLixo;
  hoje: string;
  vez: number;
  aoMudar: () => void;
  aoMudarPedido: () => void;
  aoFechar: () => void;
  voltarPara: string;
}) {
  const { l, carregar } = useLeitura(() => apiLixo.item(de.loja, de.item), vez, 'Não consegui ler este item agora.');
  const [aberto, setAberto] = useState<'testar' | 'motivo' | null>(null);
  const r = l.tipo === 'ok' ? l.v : null;
  return (
    <>
      <Gaveta
        titulo={de.nome}
        aoFechar={aoFechar}
        voltarPara={voltarPara}
        media
        rodape={
          r && (r.proposta || r.podeMudarPedido || (r.podeDizerOMotivo && !r.sabe)) ? (
            <>
              {r.podeDizerOMotivo && !r.sabe && (
                <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setAberto('motivo')}>
                  Já sei o motivo
                </Button>
              )}
              {r.podeMudarPedido && (
                <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoMudarPedido}>
                  Mudar o pedido
                </Button>
              )}
              {r.proposta && (
                <Button type="button" className={BOTAO_DO_PE} onClick={() => setAberto('testar')}>
                  Testar
                </Button>
              )}
            </>
          ) : undefined
        }
      >
        {l.tipo === 'lendo' && (
          <div aria-busy="true">
            <p className="sr-only" role="status">
              Carregando o item
            </p>
            <SkeletonList rows={4} />
          </div>
        )}
        {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
        {l.tipo === 'ok' && (
          <div className="space-y-4 text-sm">
            {l.velha && <Falhou msg={`${l.velha} O que está abaixo é da leitura de antes.`} tentar={carregar} />}
            {de.lojaNome && <p className={`break-words ${texto2}`}>{de.lojaNome}</p>}
            <OItem r={l.v} hoje={hoje} aoMudar={aoMudar} />
          </div>
        )}
      </Gaveta>
      {r?.proposta && aberto === 'testar' && <Testar de={de} proposta={r.proposta} aoMudar={aoMudar} aoFechar={() => setAberto(null)} />}
      {r && aberto === 'motivo' && <JaSeiOMotivo de={de} hoje={hoje} aoMudar={aoMudar} aoFechar={() => setAberto(null)} />}
    </>
  );
}

function OItem({ r, hoje, aoMudar }: { r: ItemDoLixo; hoje: string; aoMudar: () => void }) {
  const { mudanca: m } = r;
  const vistos = r.dias.slice(0, DIAS_NA_GAVETA);
  return (
    <>
      <Faixa tom={DA_SITUACAO_DO_LIXO[r.situacao].tom} titulo={DA_SITUACAO_DO_LIXO[r.situacao].nome}>
        {r.topo}
      </Faixa>
      {r.sabe && (
        <Secao titulo="O que alguém já contou">
          {r.sabe.texto && <p className="break-words">{r.sabe.texto}</p>}
          <Dica>Não aviso deste item até {diaBr(r.sabe.ate, hoje)}.</Dica>
        </Secao>
      )}
      {r.acho.length > 0 && (
        <Secao titulo="O que eu acho">
          {r.acho.map((t) => (
            <p key={t} className="break-words">
              {t}
            </p>
          ))}
        </Secao>
      )}
      {r.proposta && (
        <Secao titulo="A mudança">
          <p className="break-words">{r.proposta.dita}</p>
          {r.proposta.evitaCentavos !== null && <p className="break-words">Evita {emReais(r.proposta.evitaCentavos)} em 4 semanas.</p>}
          <Dica>Se o ritmo subir, aviso a tempo de fazer mais.</Dica>
        </Secao>
      )}
      {m && (
        <Secao titulo={m.ficou ? 'A mudança que ficou' : 'A mudança em teste'}>
          <p className="break-words">{desdeQuandoMudou(m.ficou ? { ...m, datas: 1 } : m, hoje)}</p>
          {m.depois.length > 0 && <Barras legenda="Antes e depois, semana a semana, no lixo" barras={barrasPorSemana(m, hoje)} />}
          {!m.ficou &&
            oQueDeu(m).map((t) => (
              <p key={t} className="break-words">
                {t}
              </p>
            ))}
          <DecidirAMudanca m={m} aoMudar={aoMudar} />
        </Secao>
      )}
      {r.semanas.length > 0 && !m && (
        <Secao titulo="Semana a semana, no lixo">
          <Barras
            legenda="Quanto foi para o lixo em cada semana"
            barras={r.semanas.map((s) => ({ chave: s.dia, nome: comMaiuscula(diaComSemana(s.dia, hoje)), apoio: null, valor: s.quanto ?? 0, texto: s.quanto === null ? 'Sem a quantidade' : quantoVai(s.quanto, r.unidade), tom: 'ruim' as const }))}
          />
        </Secao>
      )}
      <Secao titulo="Quando foi">
        {vistos.length ? (
          <Linhas>
            {vistos.map((d, i) => (
              <Linha key={`${d.dia}-${i}`} titulo={comMaiuscula(diaComSemana(d.dia, hoje))} texto={d.motivo}>
                <span className="text-right">
                  {d.quanto === null ? 'Sem a quantidade' : <Numero forte>{quantoVai(d.quanto, r.unidade)}</Numero>}
                  {d.centavos !== null && (
                    <span className={`block text-xs ${texto2}`}>
                      <Numero>{emReais(d.centavos)}</Numero>
                    </span>
                  )}
                </span>
              </Linha>
            ))}
          </Linhas>
        ) : (
          <p>Ninguém anotou este item neste mês.</p>
        )}
        {r.dias.length > vistos.length && <Dica>Mais {r.dias.length - vistos.length} antes destes. A lista inteira está em "Registros".</Dica>}
      </Secao>
    </>
  );
}
