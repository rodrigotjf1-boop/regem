'use client';

import type { ContaDoCaixa, DiaDoCaixa, OpcaoDoCaixa, SaidaDoCaixa, SemanaDoCaixa } from '@/lib/caixa-90-dias';
import { Button } from '@/components/ui/button';
import { ListaDados, NomeComApoio, Selo } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { BOTAO_DO_PE, Par, Pares, Secao } from '../contas/pecas';
import type { DialogoDoCaixa } from './dialogos';
import { FaixaDoServidor, Frase, Reais } from './pecas';

/** A semana aberta: o dia a dia, o que sai com de onde veio, e o que é conta lançada e o que é previsão. */
export function GavetaDaSemana({ s, opcoes, aoFechar, aoVerSaida }: { s: SemanaDoCaixa; opcoes: ContaDoCaixa['opcoes']; aoFechar: () => void; aoVerSaida: (o: OpcaoDoCaixa) => void }) {
  const saida = s.situacao === 'falta' ? opcoes.find((o) => o.naLista) : undefined;
  return (
    <Gaveta
      media
      titulo={s.nome}
      aoFechar={aoFechar}
      rodape={
        saida && (
          <Button type="button" className={BOTAO_DO_PE} onClick={() => aoVerSaida(saida)}>
            Ver o que resolve
          </Button>
        )
      }
    >
      <div className="space-y-5 text-sm">
        <FaixaDoServidor faixa={s.topo} />
        <Secao titulo="O dia a dia">
          <ListaDados<DiaDoCaixa>
            legenda="O caixa previsto, dia por dia"
            linhas={s.dias}
            chave={(d) => d.dia}
            nome={(d) => d.quando}
            colunas={[
              { titulo: 'Dia', celula: (d) => <NomeComApoio nome={d.quando} apoio={d.fechado} />, classe: 'min-w-40' },
              { titulo: 'Entra', celula: (d) => <Reais centavos={d.entraCentavos} /> },
              { titulo: 'Sai', celula: (d) => (d.saiCentavos ? <Reais centavos={d.saiCentavos} /> : 'Nada') },
              { titulo: 'Fica', celula: (d) => <Reais centavos={d.ficaCentavos} forte /> },
            ]}
          />
        </Secao>
        <Secao titulo="O que sai">
          {s.saem.length ? (
            <ListaDados<SaidaDoCaixa>
              legenda="As contas da semana"
              linhas={s.saem}
              chave={(x) => x.chave}
              nome={(x) => x.nome}
              colunas={[
                {
                  titulo: 'Conta', classe: 'min-w-56',
                  celula: (x) => (
                    <NomeComApoio nome={x.nome} apoio={[x.deOnde, x.mudouDe].filter(Boolean).join('. ')}>
                      {x.previsao && <Selo>Previsão</Selo>}
                    </NomeComApoio>
                  ),
                },
                { titulo: 'Dia', celula: (x) => x.quando },
                { titulo: 'Valor', celula: (x) => <Reais centavos={x.centavos} /> },
              ]}
            />
          ) : (
            <p>Nada nesta semana.</p>
          )}
        </Secao>
        <Secao titulo="De onde vem">
          <Pares>
            {s.deOnde.map((d) => (
              <Par key={d.titulo} rotulo={d.titulo}>
                <Reais centavos={d.centavos} />
              </Par>
            ))}
            <Par rotulo="O que entra">A média das últimas 8 semanas, por dia da semana, no dia em que cada forma cai. É previsão.</Par>
          </Pares>
        </Secao>
      </div>
    </Gaveta>
  );
}

/** Uma saída: o que muda no pior dia, quanto custa e como se faz. O botão só anota ou explica: quem combina, pede e contrata é a pessoa. */
export function GavetaDaSaida({ o, aoFechar, abrir, aoDinheiro }: { o: OpcaoDoCaixa; aoFechar: () => void; abrir: (d: DialogoDoCaixa) => void; aoDinheiro: () => void }) {
  return (
    <Gaveta
      titulo={o.nome}
      aoFechar={aoFechar}
      rodape={
        (o.mudanca || o.passos.length || o.chave === 'limite') && (
          <>
            {o.recado && (
              <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => abrir({ qual: 'recado', opcao: o })}>
                Escrever ao fornecedor
              </Button>
            )}
            {o.mudanca && (
              <Button type="button" className={BOTAO_DO_PE} onClick={() => abrir({ qual: 'mudar', opcao: o })}>
                Mudar a data
              </Button>
            )}
            {o.passos.length > 0 && (
              <Button type="button" className={BOTAO_DO_PE} onClick={() => abrir({ qual: 'cartao', opcao: o })}>
                Como pedir só esta vez
              </Button>
            )}
            {o.chave === 'limite' && (
              <Button type="button" className={BOTAO_DO_PE} onClick={aoDinheiro}>
                Ver quanto custa o dinheiro
              </Button>
            )}
          </>
        )
      }
    >
      <div className="space-y-5 text-sm">
        <FaixaDoServidor faixa={o.topo} />
        <Secao titulo="O que muda">
          <Pares>
            {o.oQueMuda.map((x) => (
              <Par key={x.titulo} rotulo={x.titulo}>
                <Frase>{x.valor}</Frase>
                {x.detalhe && <span className="block text-xs">{x.detalhe}</span>}
              </Par>
            ))}
          </Pares>
        </Secao>
        <Secao titulo="Como faz">
          {o.comoFaz.map((t) => (
            <p key={t} className="break-words">
              {t}
            </p>
          ))}
        </Secao>
      </div>
    </Gaveta>
  );
}
