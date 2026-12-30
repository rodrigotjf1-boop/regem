'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { handleApiError } from '@/lib/api';
import { apiLucro } from '@/lib/api-lucro';
import { diaBr } from '@/lib/conciliacao';
import { deParaPorLugar, nomeDaMudanca, porPrato, quando, type Mudanca, type MudancaVista, type Textos } from '@/lib/lucro-do-prato';
import { cargaComContinuacao } from '@/lib/leitura-mais-nova';
import { Falhou, useLeitura, type Leitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { ID_DA_LISTA } from './lista-de-pratos';
import { ComoFoi } from './resultado';
import { VoltarAoDeAntes } from './voltar';

// PREÇOS MUDADOS POR AQUI (LP-5): o que mudou nos últimos 30 dias, quem mudou, o que cada aplicativo fez e a volta ao preço de antes. São as
// mudanças desta tela: a de "Produtos e preços" fica no histórico de lá.

const NAO_DEU = 'Não consegui ler os preços mudados agora.';
const ID = 'lucro-mudados';
/** Com mais do que isto, os preços ficam recolhidos: o reajuste do ano muda dezenas de uma vez. */
const PRATOS_A_VISTA = 3;

type Pagina = { mudancas: Mudanca[]; haMais: boolean };

function Precos({ m, textos }: { m: Mudanca; textos: Textos }) {
  const pratos = porPrato(m.precos);
  const lista = (
    <ul className="space-y-2">
      {pratos.map((x) => (
        <li key={x.prato} className="min-w-0">
          {pratos.length > 1 && <span className="block break-words font-semibold">{x.nome}</span>}
          {deParaPorLugar(x.precos, textos).map((linha) => (
            <span key={linha} className="block break-words">
              {linha}
            </span>
          ))}
        </li>
      ))}
    </ul>
  );
  if (pratos.length <= PRATOS_A_VISTA) return lista;
  return (
    <details>
      <summary className="cursor-pointer py-1 font-semibold">Ver os {pratos.length} preços</summary>
      <div className="pt-2">{lista}</div>
    </details>
  );
}

function UmaMudanca({ m, textos, hoje, aoVer, aoVoltar }: { m: Mudanca; textos: Textos; hoje: string; aoVer: () => void; aoVoltar: () => void }) {
  const nome = nomeDaMudanca(m.precos);
  const foiAoAplicativo = m.precos.some((p) => p.lugar === 'ifood' || p.lugar === '99food');
  const quantos = porPrato(m.precos).length;
  // Numa volta, a frase de cima já diz; nas outras, cada motivo uma vez só.
  const porques = m.voltaDe ? [] : [...new Set(m.precos.map((p) => p.porque).filter(Boolean))];
  return (
    <li className="space-y-3 rounded-lg border border-border p-3 text-sm">
      <div className="min-w-0">
        <b className="block break-words">{nome}</b>
        <span className={`block break-words text-xs ${texto2}`}>
          {quando(m.em)}
          {m.quem && `, por ${m.quem}`}
          {m.voltaDe && '. Voltou ao preço de antes'}
        </span>
      </div>
      <Precos m={m} textos={textos} />
      {m.podemVoltar > 0 && <p className={`break-words text-xs ${texto2}`}>Dá para voltar até {diaBr(m.voltaAte, hoje)}.</p>}
      {porques.length > 0 && (
        <p className={`break-words text-xs ${texto2}`}>
          {m.podemVoltar > 0 ? 'O que não volta: ' : ''}
          {porques.join(' ')}
        </p>
      )}
      {(m.podemVoltar > 0 || foiAoAplicativo) && (
        <div className="flex flex-wrap gap-2">
          {foiAoAplicativo && (
            <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} aria-label={`Como foi nos aplicativos: ${nome}, ${quando(m.em)}`} onClick={aoVer}>
              Como foi nos aplicativos
            </Button>
          )}
          {m.podemVoltar > 0 && (
            <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} aria-label={`Voltar ao preço de antes: ${nome}, ${quando(m.em)}`} onClick={aoVoltar}>
              {quantos === 1 ? 'Voltar ao preço de antes' : `Voltar os ${m.podemVoltar}`}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

function NosAplicativos({ id, textos, hoje, aoFechar }: { id: string; textos: Textos; hoje: string; aoFechar: () => void }) {
  const { l, carregar } = useLeitura(() => apiLucro.mudanca(id), 0, 'Não consegui ler esta mudança agora.');
  return (
    <Dialogo
      titulo="Como foi nos aplicativos"
      aoFechar={aoFechar}
      voltarPara={ID}
      rodape={
        <Button type="button" className={BOTAO_DO_PE} data-foco-inicial onClick={aoFechar}>
          Fechar
        </Button>
      }
    >
      {l.tipo === 'lendo' && <SkeletonList rows={2} />}
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
      {l.tipo === 'ok' && <ComoFoi mudanca={l.v} textos={textos} hoje={hoje} deAntes />}
    </Dialogo>
  );
}

export function PrecosMudados({ textos, hoje, seguemOBalcao, aoFeito, aoReler, aoFechar }: {
  textos: Textos;
  hoje: string;
  seguemOBalcao: readonly string[];
  aoFeito: (m: MudancaVista) => void;
  aoReler: () => void;
  aoFechar: () => void;
}) {
  const [l, setL] = useState<Leitura<Pagina>>({ tipo: 'lendo' });
  const [mais, setMais] = useState({ indo: false, erro: '' });
  const [aberta, setAberta] = useState<{ id: string; como: 'ver' | 'voltar' } | null>(null);
  const ler = useRef(cargaComContinuacao()).current;

  const carregar = useCallback(
    () =>
      void ler.carregar(
        () => apiLucro.mudancas(),
        (v) => {
          setL({ tipo: 'ok', v });
          setMais({ indo: false, erro: '' });
        },
        (e) => setL((antes) => (antes.tipo === 'ok' ? { ...antes, velha: handleApiError(e, NAO_DEU) } : { tipo: 'erro', msg: handleApiError(e, NAO_DEU) })),
      ),
    [ler],
  );
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);

  const verMais = (ultima: string) => {
    setMais({ indo: true, erro: '' });
    void ler.continuar(
      () => apiLucro.mudancas(ultima),
      (v) => setL((antes) => (antes.tipo === 'ok' ? { ...antes, v: { mudancas: [...antes.v.mudancas, ...v.mudancas], haMais: v.haMais } } : antes)),
      (e) => setMais({ indo: false, erro: handleApiError(e, 'Não consegui ler as outras agora. Tente de novo.') }),
      () => setMais((m) => ({ ...m, indo: false })),
    );
  };

  const fechar = () => setAberta(null);
  const v = l.tipo === 'ok' ? l.v : null;
  return (
    <>
      <Gaveta titulo="Preços mudados por aqui" aoFechar={aoFechar} voltarPara={ID_DA_LISTA} media>
        <div id={ID} tabIndex={-1} className="space-y-4 outline-none">
          <p className={`break-words text-sm ${texto2}`}>Os últimos 30 dias, com quem mudou. Voltar ao preço de antes pede o seu PIN.</p>
          {l.tipo === 'lendo' && (
            <div aria-busy="true">
              <p className="sr-only" role="status">
                Carregando os preços mudados
              </p>
              <SkeletonList rows={3} />
            </div>
          )}
          {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
          {l.tipo === 'ok' && l.velha && <Falhou msg={`${l.velha} A lista é a da leitura de antes.`} tentar={carregar} />}
          {v?.mudancas.length === 0 && <p className="text-sm">Nenhum preço mudou por aqui nos últimos 30 dias.</p>}
          {!!v?.mudancas.length && (
            <ul className="space-y-3">
              {v.mudancas.map((m) => (
                <UmaMudanca key={m.id} m={m} textos={textos} hoje={hoje} aoVer={() => setAberta({ id: m.id, como: 'ver' })} aoVoltar={() => setAberta({ id: m.id, como: 'voltar' })} />
              ))}
            </ul>
          )}
          {mais.erro && (
            <p role="alert" className="break-words text-sm">
              {mais.erro}
            </p>
          )}
          {v?.haMais && (
            <Button type="button" variant="outline" disabled={mais.indo} onClick={() => verMais(v.mudancas[v.mudancas.length - 1].id)}>
              {mais.indo ? 'Um instante…' : 'Ver mais'}
            </Button>
          )}
        </div>
      </Gaveta>
      {aberta?.como === 'ver' && <NosAplicativos id={aberta.id} textos={textos} hoje={hoje} aoFechar={fechar} />}
      {aberta?.como === 'voltar' && (
        <VoltarAoDeAntes
          alvo={{ mudanca: aberta.id, de: ID }}
          textos={textos}
          hoje={hoje}
          seguemOBalcao={seguemOBalcao}
          aoFeito={(m) => {
            aoFeito(m);
            carregar();
          }}
          aoReler={() => {
            aoReler();
            carregar();
          }}
          aoFechar={fechar}
        />
      )}
    </>
  );
}
