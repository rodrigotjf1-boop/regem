'use client';

import { useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { apiTaxasDoVale } from '@/lib/api-lucro';
import { diaBr, emPorcento, emReais, nomeDoMes } from '@/lib/conciliacao';
import {
  acimaDaMedia, CONTRA_A_MEDIA, filtrarVales, NOME_DA_FORMA, quantosDias, regraDoVale, semOsVales, SITUACAO_DO_VALE, SITUACOES_DO_VALE, TOM_DA_FAIXA, tituloDosVales, vendasDoVale,
  type AntecipacaoNaTela, type Fonte, type SituacaoDoVale, type TelaDasTaxas, type ValeNaTela,
} from '@/lib/taxas-do-vale';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Bloco, CopiarTexto, TextoPronto } from '@/components/conciliacao/quadro';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE, Faixa, Par, Pares } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Filtros, FiltroBusca, ListaDados, NomeComApoio, Selo, SituacoesContadas, texto2, TituloLista } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { GavetaDosAjustes } from '../ajustes-do-lucro';
import { LinhaDoQuadro, Valor } from '../pecas';
import { GavetaDoVale, ID_DE_RECLAMAR } from './gaveta-do-vale';
import { Perguntar } from './perguntar';

// FINANCEIRO › FORMAS DE PAGAMENTO › TAXAS DO MÊS › VALE E MAQUININHA (fase LP3; protótipo `mockups/regem-lucro-do-prato-e-taxas.html`, LP-9 e
// LP-10): o que cada operadora do vale cobrou e em quantos dias pagou, ao lado do limite que a DMS leu na norma; a antecipação que está ligada; e
// a taxa da maquininha ao lado da média do mercado. Só o presidente. Com a conciliação desligada, diz o que falta, sem número nenhum. A falha
// daqui fica aqui: a tela das taxas é de outra peça, e continua.

const ID = 'vale-e-maquininha';
const ID_DA_LISTA = 'vales-titulo';
const FALHA = 'Não consegui ler o vale e a maquininha agora.';

type Aberto = { qual: 'pergunta'; chave: string; de: string } | { qual: 'antecipacao'; loja: string } | { qual: 'proposta' } | { qual: 'ajustes' } | null;

/** `mes` nulo: o servidor escolhe (o mês passado). Quem usa troca a `key` quando o mês ou a loja mudam. */
export function ValeEMaquininha({ mes, loja, aoEscolherMes }: { mes: string | null; loja: string; aoEscolherMes: (mes: string) => void }) {
  const [vez, setVez] = useState(0);
  const { l, carregar } = useLeitura(() => apiTaxasDoVale.tela({ mes, loja }), vez, FALHA);
  const t = l.tipo === 'ok' ? l.v : null;
  let corpo: React.ReactNode;
  if (l.tipo === 'lendo')
    corpo = (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando o vale e a maquininha…
        </p>
        <SkeletonList rows={3} />
      </div>
    );
  else if (l.tipo === 'erro' || !t?.vista)
    corpo = (
      <Card className="p-4">
        <Falhou msg={l.tipo === 'erro' ? l.msg : FALHA} tentar={carregar} />
      </Card>
    );
  else if (t.vista === 'gerente')
    corpo = <Faixa tom="neutro">As taxas ficam com o presidente. Se um cliente reclamar que o vale não passou, anote a operadora e a hora.</Faixa>;
  else
    corpo = (
      <>
        {l.velha && (
          <Card className="p-3">
            <Falhou msg={`${l.velha} O que está aqui é da leitura de antes.`} tentar={carregar} />
          </Card>
        )}
        <DoPresidente t={t} aoReler={() => setVez((n) => n + 1)} aoEscolherMes={aoEscolherMes} />
      </>
    );
  return (
    <section aria-labelledby={ID} className="space-y-4 border-t border-border pt-6" data-parte="vale-e-maquininha">
      <h2 id={ID} tabIndex={-1} className="font-display text-lg font-bold outline-none">
        Vale e maquininha
      </h2>
      {corpo}
    </section>
  );
}

function DoPresidente({ t, aoReler, aoEscolherMes }: { t: TelaDasTaxas; aoReler: () => void; aoEscolherMes: (mes: string) => void }) {
  const [chave, setChave] = useState<string | null>(null);
  const [aberto, setAberto] = useState<Aberto>(null);
  const irPara = useLevarOFoco();
  const fechar = () => setAberto(null);
  const vale = t.vales.find((v) => v.chave === chave);
  const daPergunta = aberto?.qual === 'pergunta' ? t.vales.find((v) => v.chave === aberto.chave) : undefined;
  const daAntecipacao = aberto?.qual === 'antecipacao' ? t.antecipacoes.find((a) => a.unidadeId === aberto.loja) : undefined;
  const falta = semOsVales(t);

  if (t.falta === 'conciliacao')
    return (
      <Faixa tom="info" titulo="Falta ligar a conciliação">
        É ela que lê o relatório da operadora do vale e o da maquininha. Sem ela, não há taxa nem prazo para comparar. Quem liga é a DMS: fale com o suporte.
      </Faixa>
    );
  return (
    <>
      <div className="flex justify-end">
        <Button type="button" size="sm" variant="outline" onClick={() => setAberto({ qual: 'ajustes' })}>
          Ajustes
        </Button>
      </div>
      {t.faixa && (
        <Faixa tom={TOM_DA_FAIXA[t.faixa.tom]} titulo={t.faixa.titulo}>
          {t.faixa.texto}
        </Faixa>
      )}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Bloco titulo="O que pede você">
          {t.pede.length === 0 ? (
            <p className="text-sm">Nada pede você agora.</p>
          ) : (
            <ol className="divide-y divide-border">
              {t.pede.map((p, i) => (
                <LinhaDoQuadro key={`${p.tipo}-${p.alvo}`} n={i + 1} titulo={p.titulo} texto={p.texto}>
                  <Button
                    type="button"
                    id={`vale-pede-${i}`}
                    size="sm"
                    variant="outline"
                    aria-label={`Ver: ${p.titulo}`}
                    onClick={() => {
                      if (p.tipo === 'pergunta') setAberto({ qual: 'pergunta', chave: p.alvo, de: `vale-pede-${i}` });
                      else if (p.tipo === 'resposta') setChave(p.alvo);
                      else setAberto({ qual: 'antecipacao', loja: p.alvo });
                    }}
                  >
                    Ver
                  </Button>
                </LinhaDoQuadro>
              ))}
            </ol>
          )}
        </Bloco>
        {t.norma && <ARegra t={t} />}
      </div>
      {falta ? (
        <Card className="flex flex-col items-center gap-2 p-6 text-center text-sm">
          <b className="break-words">{falta.titulo}</b>
          <span className={`max-w-prose break-words ${texto2}`}>{falta.texto}</span>
          {falta.verMes && (
            <Button type="button" variant="outline" size="sm" onClick={() => aoEscolherMes(falta.verMes!)}>
              Ver {nomeDoMes(falta.verMes, t.hoje)}
            </Button>
          )}
        </Card>
      ) : (
        <ListaDeVales t={t} aoAbrir={setChave} />
      )}
      {(t.antecipacoes.length > 0 || t.maquininha.length > 0 || t.proposta) && (
        // Lado a lado só quando o valor de milhões cabe ao lado do rótulo: em 1024 ele vazava.
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
          {t.antecipacoes.length > 0 && <AAntecipacao t={t} aoPedir={(loja) => setAberto({ qual: 'antecipacao', loja })} />}
          <AMaquininha t={t} aoPedir={() => setAberto({ qual: 'proposta' })} />
        </div>
      )}
      {vale && t.norma && (
        <GavetaDoVale
          vale={vale}
          norma={t.norma}
          mes={t.mes}
          hoje={t.hoje}
          voltarPara={ID_DA_LISTA}
          aoFechar={() => setChave(null)}
          aoReclamar={() => setAberto({ qual: 'pergunta', chave: vale.chave, de: ID_DE_RECLAMAR })}
          aoMudar={aoReler}
        />
      )}
      {daPergunta && aberto?.qual === 'pergunta' && <Perguntar key={daPergunta.chave} vale={daPergunta} mes={t.mes} hoje={t.hoje} voltarPara={aberto.de} aoFechar={fechar} aoMudar={aoReler} />}
      {daAntecipacao && <DesligarAAntecipacao a={daAntecipacao} hoje={t.hoje} aoFechar={fechar} />}
      {aberto?.qual === 'proposta' && t.proposta && (
        <TextoParaCopiar titulo="Pedir duas propostas" id="proposta-texto" texto={t.proposta} aoFechar={fechar}>
          Copie e mande às empresas que você escolher. Compare sempre no mesmo prazo de recebimento.
        </TextoParaCopiar>
      )}
      {aberto?.qual === 'ajustes' && (
        <GavetaDosAjustes
          aoSalvo={aoReler}
          aoFechar={() => {
            fechar();
            irPara(ID);
          }}
          voltarPara={ID}
        />
      )}
    </>
  );
}

const Apoio = ({ children }: { children: React.ReactNode }) => <span className={`block break-words text-xs ${texto2}`}>{children}</span>;
const DaFonte = ({ f }: { f: Fonte }) => (
  <p className={`break-words text-xs ${texto2}`}>
    Fonte: {f.nome}, {f.periodo}.{' '}
    <a href={f.url} target="_blank" rel="noopener noreferrer" className="underline">
      Abrir o site
    </a>
  </p>
);

/** De onde vem o limite, e em que dia alguém da DMS leu. */
function ARegra({ t }: { t: TelaDasTaxas }) {
  const n = t.norma!;
  const { linhas, depois } = regraDoVale(n, t.hoje);
  return (
    <Bloco titulo="A regra do vale vale hoje?">
      <Pares>
        {linhas.map(([rotulo, texto]) => (
          <Par key={rotulo} rotulo={rotulo}>
            {texto}
          </Par>
        ))}
        {n.norma && (
          <Par rotulo="A norma">
            {n.url ? (
              <a href={n.url} target="_blank" rel="noopener noreferrer" className="underline">
                {n.norma}
              </a>
            ) : (
              n.norma
            )}
          </Par>
        )}
      </Pares>
      {n.observacao && <p className="break-words text-sm">{n.observacao}</p>}
      <p className={`break-words text-sm ${texto2}`}>{depois}</p>
    </Bloco>
  );
}

function ListaDeVales({ t, aoAbrir }: { t: TelaDasTaxas; aoAbrir: (chave: string) => void }) {
  const [busca, setBusca] = useState('');
  const [situacao, setSituacao] = useState<SituacaoDoVale | 'todas'>('todas');
  const { base, vistos } = filtrarVales(t.vales, { busca, situacao });
  const quantas = (s: SituacaoDoVale) => base.filter((v) => v.situacao === s).length;
  const opcoes = SITUACOES_DO_VALE.filter((s) => t.vales.some((v) => v.situacao === s) || s === situacao);
  const variasLojas = new Set(t.vales.map((v) => v.unidadeId)).size > 1;
  const limite = t.norma?.limite ?? null;
  return (
    <section aria-labelledby={ID_DA_LISTA} className="space-y-3">
      <TituloLista id={ID_DA_LISTA} titulo={tituloDosVales(t.mes, t.hoje)} total={t.vales.length} mostrando={vistos.length} um="operadora" varios="operadoras" />
      <SituacoesContadas
        todas={{ rotulo: 'Todas', n: base.length }}
        opcoes={opcoes.map((s) => ({ rotulo: SITUACAO_DO_VALE[s].rotulo, n: quantas(s), tom: s === 'taxa' ? ('critico' as const) : s === 'prazo' ? ('aviso' as const) : undefined }))}
        valor={situacao === 'todas' ? -1 : opcoes.indexOf(situacao)}
        aoMudar={(i) => setSituacao(i < 0 ? 'todas' : opcoes[i])}
      />
      <Filtros>
        <FiltroBusca id="vales-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar operadora" />
      </Filtros>
      {vistos.length === 0 ? (
        <Card className="flex flex-wrap items-center justify-center gap-3 p-8 text-center text-sm">
          <b>Nenhuma operadora com esse filtro</b>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setBusca('');
              setSituacao('todas');
            }}
          >
            Limpar os filtros
          </Button>
        </Card>
      ) : (
        <ListaDados<ValeNaTela>
          legenda={`${tituloDosVales(t.mes, t.hoje)}, com a taxa e o prazo`}
          linhas={vistos}
          chave={(v) => v.chave}
          nome={(v) => (variasLojas ? `${v.operadora}, ${v.loja}` : v.operadora)}
          colunas={[
            { titulo: 'Operadora', classe: 'min-w-44', celula: (v) => <NomeComApoio nome={v.operadora} apoio={[variasLojas ? v.loja : null, vendasDoVale(v)].filter(Boolean).join(' · ')} /> },
            { titulo: 'Vendeu', celula: (v) => <Valor>{emReais(v.vendeuCentavos)}</Valor> },
            {
              titulo: 'Cobrou',
              classe: 'min-w-36',
              celula: (v) => (
                <span className="block">
                  {v.taxaCentesimos === null ? <Valor>{emReais(v.cobrouCentavos)}</Valor> : emPorcento(v.taxaCentesimos)}
                  {v.outras.length > 0 && <Apoio>Mais outra cobrança</Apoio>}
                  {limite && <Apoio>O limite é {emPorcento(limite.tetoCentesimos)}</Apoio>}
                </span>
              ),
            },
            {
              titulo: 'Levou',
              classe: 'min-w-32',
              celula: (v) => (
                <span className="block">
                  {v.demora ? quantosDias(v.demora.dias) : 'O relatório não diz'}
                  {limite && <Apoio>O limite é {limite.prazoDias}</Apoio>}
                </span>
              ),
            },
            ...(limite ? [{ titulo: 'A mais', celula: (v: ValeNaTela) => (v.aMaisCentavos ? <Valor forte>{emReais(v.aMaisCentavos)}</Valor> : 'Nada') }] : []),
            {
              titulo: 'Situação',
              classe: 'min-w-36',
              celula: (v) => (
                <Selo tom={SITUACAO_DO_VALE[v.situacao].tom} quebrar>
                  {SITUACAO_DO_VALE[v.situacao].rotulo}
                </Selo>
              ),
            },
          ]}
          acoes={() => [{ rotulo: 'Abrir', icone: FolderOpen, aoClicar: (v) => aoAbrir(v.chave) }]}
        />
      )}
    </section>
  );
}

function AAntecipacao({ t, aoPedir }: { t: TelaDasTaxas; aoPedir: (loja: string) => void }) {
  const mercado = t.mercado?.antecipacao;
  return (
    <Bloco titulo="A antecipação ligada">
      {t.antecipacoes.map((a) => (
        <div key={a.unidadeId} className="space-y-3 border-b border-border pb-3 last:border-0 last:pb-0">
          <Pares>
            <Par rotulo="Onde">Maquininha, {a.loja}</Par>
            <Par rotulo={`Antecipou em ${nomeDoMes(t.mes, t.hoje)}`}>
              <Valor>{emReais(a.valorCentavos)}</Valor>
            </Par>
            <Par rotulo="Custou">
              <Valor forte>{emReais(a.custoCentavos)}</Valor>
              {a.taxaCentesimos !== null && <Apoio>{emPorcento(a.taxaCentesimos)} do que antecipou</Apoio>}
            </Par>
            <Par rotulo="Se pedir hoje">Desliga até {diaBr(a.desligaAte, t.hoje)}</Par>
          </Pares>
          <Button type="button" size="sm" variant="outline" aria-label={`Ver como desligar a antecipação, ${a.loja}`} onClick={() => aoPedir(a.unidadeId)}>
            Ver como desligar
          </Button>
        </div>
      ))}
      {mercado && (
        <>
          <p className="break-words text-sm">
            No mercado, antecipar custa de {emPorcento(mercado.menor)} a {emPorcento(mercado.maior)} ao mês. O meio é {emPorcento(mercado.meio)}.
          </p>
          <DaFonte f={mercado} />
        </>
      )}
      <p className={`break-words text-sm ${texto2}`}>Desligar vale para as vendas feitas depois. As de antes já foram.</p>
    </Bloco>
  );
}

function AMaquininha({ t, aoPedir }: { t: TelaDasTaxas; aoPedir: () => void }) {
  const variasLojas = new Set(t.maquininha.map((m) => m.unidadeId)).size > 1;
  const aMais = acimaDaMedia(t.maquininha);
  return (
    <Bloco titulo="A maquininha e a média do mercado">
      {t.maquininha.length === 0 ? (
        <p className="break-words text-sm">Falta a taxa do cartão. Informe o combinado de cada forma em Taxas do mês, aqui em cima, e a comparação aparece.</p>
      ) : (
        <ul className="divide-y divide-border">
          {t.maquininha.map((m) => (
            <li key={`${m.unidadeId}-${m.forma}`} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm first:pt-0">
              <div className="min-w-0 flex-1 basis-56">
                <b className="block break-words">
                  {NOME_DA_FORMA[m.forma]}
                  {variasLojas && `, ${m.loja}`}
                </b>
                <span className="block break-words">
                  Você paga {emPorcento(m.taxaCentesimos)}. A média é {emPorcento(m.mediaCentesimos)}.
                </span>
                {m.deOnde === 'combinada' && <Apoio>A sua é a combinada. O relatório deste mês não trouxe a cobrada.</Apoio>}
              </div>
              <Selo tom={CONTRA_A_MEDIA[m.situacao].tom} quebrar>
                {CONTRA_A_MEDIA[m.situacao].rotulo}
              </Selo>
            </li>
          ))}
        </ul>
      )}
      {aMais > 0 && (
        <p className="break-words text-sm">
          Em {nomeDoMes(t.mes, t.hoje)}, a diferença para a média deu <Valor forte>{emReais(aMais)}</Valor>.
        </p>
      )}
      {t.maquininha.length > 0 && <p className={`break-words text-sm ${texto2}`}>A média conta redes grandes, que pagam menos.</p>}
      {t.mercado && t.maquininha.length > 0 && <DaFonte f={t.mercado.media} />}
      {t.proposta && (
        <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} onClick={aoPedir}>
          Pedir duas propostas
        </Button>
      )}
    </Bloco>
  );
}

/** O pedido à maquininha é da pessoa: o Regem escreve o texto, e não desliga nada. */
function DesligarAAntecipacao({ a, hoje, aoFechar }: { a: AntecipacaoNaTela; hoje: string; aoFechar: () => void }) {
  return (
    <TextoParaCopiar titulo="Desligar a antecipação" id="antecipacao-texto" texto={a.texto} aoFechar={aoFechar}>
      Quem pede é você, no aplicativo ou no telefone da maquininha. Pedindo hoje, desliga até {diaBr(a.desligaAte, hoje)}. O caixa da loja {a.loja.replace(/^loja\s+/i, '')} fica alguns dias mais curto no começo.
    </TextoParaCopiar>
  );
}

export function TextoParaCopiar({ titulo, id, texto, aoFechar, children }: { titulo: string; id: string; texto: string; aoFechar: () => void; children: React.ReactNode }) {
  return (
    <Dialogo
      titulo={titulo}
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} data-foco-inicial onClick={aoFechar}>
            Fechar
          </Button>
          <CopiarTexto texto={texto} principal />
        </>
      }
    >
      <div className="space-y-4">
        <TextoPronto id={id} texto={texto} />
        <p className="break-words text-sm">{children}</p>
      </div>
    </Dialogo>
  );
}
