'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Gaveta } from '@/components/ui/sobreposto';
import { Selo, texto2 } from '@/components/ui/lista';
import { NOME_DO_REGIME, ddmm, faixaDeMinutos, porcento, type RelatorioDaSombra } from '@/lib/tempo-estimado';
import { Numero } from './numero';

const MINIMO = 20;

/**
 * O cartão "Modo sombra" (protótipo `regem-tempo-estimado`, aba Ajustes) e a gaveta "Relatório do modo sombra": nas últimas 4
 * semanas, o que o Regem prometeria em cada situação da cozinha e quantas entregas chegariam no prazo se estivesse ligado,
 * contra o tempo configurado de hoje (`GET /tempo-estimado/sombra`). Só contagens e tempos. Cada leitura com o seu erro (V37).
 */
export function CartaoDaSombra({
  relatorio,
  erro,
  aoTentarDeNovo,
  configuradoMin,
}: {
  relatorio: RelatorioDaSombra | null;
  erro: boolean;
  aoTentarDeNovo: () => void;
  configuradoMin: number | null;
}) {
  const [aberto, setAberto] = useState(false);
  const r = relatorio;
  const tranquila = r?.situacoes.find((s) => s.regime === 'normal');
  const cheia = r?.situacoes.find((s) => s.regime === 'alta');
  const configurado = configuradoMin != null ? ` (${configuradoMin} min)` : '';

  let corpo: React.ReactNode;
  if (erro)
    corpo = (
      <div className="flex flex-wrap items-center gap-3 text-sm" role="alert">
        <span>Não foi possível carregar o modo sombra. O resto da tela não depende disto.</span>
        <Button type="button" size="sm" variant="outline" onClick={aoTentarDeNovo}>
          Tentar de novo
        </Button>
      </div>
    );
  else if (!r)
    corpo = (
      <p className={`text-sm ${texto2}`} role="status">
        Carregando o modo sombra…
      </p>
    );
  else if (!r.suficiente)
    corpo = (
      <>
        <p className="text-sm">
          Ainda poucas entregas para comparar: <b className="font-mono">{r.entregas}</b> de {MINIMO} nas últimas 4 semanas. O relatório sai
          quando {MINIMO} entregas com a conta feita tiverem terminado.
        </p>
        <p className={`text-xs ${texto2}`}>Os clientes continuam vendo o tempo configurado{configurado}.</p>
      </>
    );
  else
    corpo = (
      <>
        <p className="text-sm">
          Nas últimas 4 semanas, se estivesse ligado: prometeria{' '}
          {tranquila ? (
            <>
              <b>{faixaDeMinutos(tranquila.prometeriaDe, tranquila.prometeriaAte)}</b> com a cozinha tranquila
            </>
          ) : null}
          {tranquila && cheia ? ' e ' : null}
          {cheia ? (
            <>
              <b>{faixaDeMinutos(cheia.prometeriaDe, cheia.prometeriaAte)}</b> com a cozinha cheia
            </>
          ) : null}
          {!tranquila && !cheia ? 'o tempo de cada momento' : null}; <b>{porcento(r.noPrazoSeLigado)}</b> chegariam dentro do prazo (hoje:{' '}
          {porcento(r.noPrazoHoje)}).
        </p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Numero rotulo="Cozinha tranquila" valor={tranquila ? faixaDeMinutos(tranquila.prometeriaDe, tranquila.prometeriaAte) : '—'} apoio="o que prometeria" />
          <Numero rotulo="Cozinha cheia" valor={cheia ? faixaDeMinutos(cheia.prometeriaDe, cheia.prometeriaAte) : '—'} apoio="o que prometeria" />
          <Numero rotulo="Dentro do prazo" valor={porcento(r.noPrazoSeLigado)} apoio={`hoje: ${porcento(r.noPrazoHoje)}, com o tempo configurado`} />
        </div>
        <div>
          <Button type="button" size="sm" variant="outline" aria-haspopup="dialog" onClick={() => setAberto(true)}>
            Ver o relatório
          </Button>
        </div>
        <p className={`text-xs ${texto2}`}>Os clientes continuam vendo o tempo configurado{configurado}: publicar o prazo chega na próxima etapa.</p>
      </>
    );

  return (
    <Card className="overflow-hidden p-0">
      <section aria-labelledby="tempo-sombra-titulo">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border px-4 py-3">
          <div className="min-w-0">
            <h3 id="tempo-sombra-titulo" className="font-display text-base font-bold">
              Modo sombra
            </h3>
            <p className={`text-xs ${texto2}`}>Calcula a cada 5 min, compara com o que aconteceu e não publica nada</p>
          </div>
          <Selo tom="info">calculando</Selo>
        </div>
        <div className="space-y-3 px-4 py-3">{corpo}</div>
      </section>

      {aberto && r && (
        <Gaveta titulo="Relatório do modo sombra" larga aoFechar={() => setAberto(false)} rodape={<Button type="button" variant="outline" onClick={() => setAberto(false)}>Fechar</Button>}>
          <div className="space-y-4">
            <p className={`text-sm ${texto2}`}>
              Últimas 4 semanas{r.desde && r.ate ? ` (${ddmm(r.desde)} a ${ddmm(r.ate)})` : ''} · {r.entregas.toLocaleString('pt-BR')} entregas comparadas
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Numero rotulo="No prazo, se estivesse ligado" valor={porcento(r.noPrazoSeLigado)} apoio="a conta de cada 5 min × o que aconteceu" />
              <Numero rotulo="No prazo hoje" valor={porcento(r.noPrazoHoje)} apoio={`com o tempo configurado${configurado}`} />
              <Numero rotulo="Entregas comparadas" valor={r.entregas.toLocaleString('pt-BR')} apoio="a retirada fica fora" />
            </div>
            <section aria-labelledby="sombra-situacoes">
              <h4 id="sombra-situacoes" className="mb-2 font-display text-sm font-bold">
                Como a conta se sairia em cada situação da cozinha
              </h4>
              <ul className="space-y-2">
                {r.situacoes.map((s) => (
                  <li key={s.regime} className="rounded-lg border border-border px-3 py-2">
                    <b className="text-sm">{NOME_DO_REGIME[s.regime]}</b>
                    <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1 text-sm sm:grid-cols-4">
                      <Par rotulo="Entregas" valor={s.entregas.toLocaleString('pt-BR')} />
                      <Par rotulo="Prometeria" valor={faixaDeMinutos(s.prometeriaDe, s.prometeriaAte)} />
                      <Par rotulo="No prazo, ligado" valor={porcento(s.noPrazoSeLigado)} forte />
                      <Par rotulo="No prazo, hoje" valor={porcento(s.noPrazoHoje)} />
                    </dl>
                  </li>
                ))}
              </ul>
            </section>
            <p className={`text-xs ${texto2}`}>
              Nada disso foi publicado: os clientes viram o tempo configurado{configurado}. “Prometeria” é a faixa do meio (de 1 em 4 a 3
              em 4 entregas). O relatório soma as entregas que já terminaram.
            </p>
          </div>
        </Gaveta>
      )}
    </Card>
  );
}

function Par({ rotulo, valor, forte = false }: { rotulo: string; valor: string; forte?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className={`text-xs ${texto2}`}>{rotulo}</dt>
      <dd className={`font-mono ${forte ? 'font-bold' : ''}`}>{valor}</dd>
    </div>
  );
}
