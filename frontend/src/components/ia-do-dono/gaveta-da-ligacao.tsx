'use client';

import { ASSUNTOS, consultas, dataInteira, deQuem, oQuePodeSer, PODE, quando, topoDaLigacao, type LigacaoNaTela } from '@/lib/ia-do-dono';
import { BOTAO_DO_PE, Faixa, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { Dica, Lista, LinhaPronta, Linhas } from '@/components/mister/autorizacoes/pecas';
import { Button } from '@/components/ui/button';
import { Selo } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { ID_DAS_LIGACOES } from './as-ligacoes';
import type { Decidir } from './dialogos';

// UMA LIGAÇÃO: como ela está, o que pode ver, a semana e quem ligou. Desligar está sempre no pé, sem PIN.

export function GavetaDaLigacao({ l, hoje, aoDecidir, aoVerOQueLeu, aoFechar }: { l: LigacaoNaTela; hoje: string; aoDecidir: (d: Decidir) => void; aoVerOQueLeu: () => void; aoFechar: () => void }) {
  const topo = topoDaLigacao(l, hoje);
  const viva = l.situacao === 'ligada' || l.situacao === 'vencendo';
  const quem = l.ligadaPor.eu ? 'Você' : l.ligadaPor.nome || 'Outra pessoa';
  const principal: [string, Decidir] | null =
    l.situacao === 'parada'
      ? ['Fui eu, religar', { o: 'religar', id: l.id }]
      : l.situacao === 'vencida'
        ? ['Ligar de novo', { o: 'renovar', id: l.id }]
        : l.situacao === 'vencendo'
          ? ['Renovar', { o: 'renovar', id: l.id }]
          : l.situacao === 'ligada'
            ? ['Mudar o que ela vê', { o: 'mudar', id: l.id }]
            : null;
  return (
    <Gaveta
      titulo={deQuem(l)}
      aoFechar={aoFechar}
      fecharNoFundo
      voltarPara={ID_DAS_LIGACOES}
      rodape={
        <>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => aoDecidir({ o: 'desligar', id: l.id })}>
            {l.situacao === 'parada' ? 'Não fui eu' : 'Desligar'}
          </Button>
          {l.situacao === 'vencendo' && (
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => aoDecidir({ o: 'mudar', id: l.id })}>
              Mudar o que ela vê
            </Button>
          )}
          {principal && (
            <Button type="button" className={BOTAO_DO_PE} onClick={() => aoDecidir(principal[1])}>
              {principal[0]}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-5">
        <Faixa tom={topo.tom} titulo={topo.titulo}>
          {topo.texto}
        </Faixa>
        {viva && !l.entrou && (
          <Faixa tom="info" titulo="A sua IA ainda não entrou">
            Cole o endereço nela e autorize com a conta {l.eu ? 'que você usa aqui' : `de ${l.dono}`}. Perdeu o endereço? Desligue esta e ligue outra.
          </Faixa>
        )}
        {l.situacao === 'parada' && l.parou && (
          <Secao titulo="O que pode ser">
            <Lista itens={oQuePodeSer(l.parou.por)} />
            <Dica>Ela só leu. Nada mudou na loja.</Dica>
          </Secao>
        )}
        <Secao titulo="O que ela pode ver">
          <Linhas>
            {ASSUNTOS.map((a) => (
              <LinhaPronta key={a} titulo={PODE[a].nome} texto={PODE[a].oQue}>
                {l.assuntos.includes(a) ? <Selo tom="ok">Pode</Selo> : <Selo>Não</Selo>}
              </LinhaPronta>
            ))}
          </Linhas>
          <Dica>{l.onde}.</Dica>
        </Secao>
        <Secao titulo="Nos últimos 7 dias">
          <Pares>
            <Par rotulo="Consultas">{l.semana.consultas ? consultas(l.semana.consultas) : 'Nenhuma'}</Par>
            {l.semana.consultas > 0 && <Par rotulo="Não respondidas">{l.semana.recusadas ? l.semana.recusadas : 'Nenhuma'}</Par>}
            {l.semana.ultima && <Par rotulo="A última">{quando(l.semana.ultima, hoje)}</Par>}
          </Pares>
          <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} onClick={aoVerOQueLeu}>
            Ver o que ela leu
          </Button>
        </Secao>
        <Secao titulo="A ligação">
          <Pares>
            <Par rotulo="Quem ligou">
              {quem}, em {dataInteira(l.desde)}, com o PIN
            </Par>
            <Par rotulo="Vale por">{l.valeDias} dias</Par>
            <Par rotulo="Limite">{l.limiteHora} consultas por hora</Par>
          </Pares>
        </Secao>
      </div>
    </Gaveta>
  );
}
