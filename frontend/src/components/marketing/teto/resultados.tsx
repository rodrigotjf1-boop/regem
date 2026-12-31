'use client';

import { useState } from 'react';
import Link from 'next/link';
import { apiCampanhasComTeto } from '@/lib/api-campanhas-com-teto';
import {
  O_QUE_FALTA_DO_LIAME, SELO_DO_ANUNCIO, VEREDITO, custoDoPedidoEscrito, deTantos, estadoDoAnuncio, fimDaVerba, fraseDasJuntas, lojaDaCampanha, lojasDaTela,
  type Anuncio, type ResultadoDaCampanha, type TelaDosResultados,
} from '@/lib/campanhas-com-teto';
import { diaBr, diaComSemana, emReais, nomeDoMes } from '@/lib/conciliacao';
import { Bloco } from '@/components/conciliacao/quadro';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { LINK_DE_BOTAO, Valor } from '@/components/lucro/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ListaDados, NomeComApoio, Selo, texto2, TituloLista, type Coluna } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { GavetaDoAnuncio } from './gaveta-do-anuncio';
import { Dica } from './pecas';

// A ABA RESULTADOS: quem recebeu contra quem ficou sem receber, as campanhas somadas e, para o presidente, o que sobrou e o anúncio pago.
// O número pequeno é dito como "é só uma pista": com pouca gente do outro lado, um pedido a mais muda tudo.

const ID = 'campanhas-resultados-titulo';
const ID_DO_ANUNCIO = 'campanhas-anuncio';

export function AbaDosResultados() {
  const { l, carregar } = useLeitura(apiCampanhasComTeto.resultados, 0, 'Não consegui ler os resultados agora.');
  if (l.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando os resultados
        </p>
        <SkeletonList rows={4} />
      </div>
    );
  if (l.tipo === 'erro')
    return (
      <Card className="p-4">
        <Falhou msg={l.msg} tentar={carregar} />
      </Card>
    );
  return (
    <div id="campanhas-teto-aba" className="space-y-4">
      {l.velha && (
        <Card className="p-4">
          <Falhou msg={`${l.velha} A tela é a da leitura de antes.`} tentar={carregar} />
        </Card>
      )}
      <OsResultados t={l.v} />
    </div>
  );
}

function OsResultados({ t }: { t: TelaDosResultados }) {
  const [aberto, setAberto] = useState<{ a: Anuncio; loja: string } | null>(null);
  return (
    <>
      <p className={`break-words text-sm ${texto2}`}>
        {lojasDaTela(t.lojas)}
        {t.desde && ` · desde ${nomeDoMes(t.desde, t.hoje)}`}
      </p>
      <AsCampanhas t={t} />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        {t.juntas && (
          <Bloco titulo="Todas juntas">
            {t.juntas.em100Com !== null && t.juntas.em100Sem !== null && (
              <p className="break-words text-sm">
                De cada 100 pessoas, <b>{t.juntas.em100Com}</b> pediram com a mensagem e <b>{t.juntas.em100Sem}</b> sem.
              </p>
            )}
            <p className="break-words text-sm">{fraseDasJuntas(t.juntas)}</p>
          </Bloco>
        )}
        <OAnuncioPago t={t} aoAbrir={(a, loja) => setAberto({ a, loja })} />
      </div>
      {aberto && <GavetaDoAnuncio a={aberto.a} loja={aberto.loja} t={t} aoFechar={() => setAberto(null)} voltarPara={ID_DO_ANUNCIO} />}
    </>
  );
}

function AsCampanhas({ t }: { t: TelaDosResultados }) {
  const colunas: Coluna<ResultadoDaCampanha>[] = [
    {
      titulo: 'Campanha', classe: 'min-w-48',
      celula: (c) => <NomeComApoio nome={c.nome} apoio={`${lojaDaCampanha(c, t.lojas, t.veDinheiro)}, ${diaComSemana(c.dia, t.hoje)}`} />,
    },
    { titulo: 'Com a mensagem', classe: 'min-w-32', celula: (c) => deTantos(c.recebeu) },
    { titulo: 'Sem a mensagem', classe: 'min-w-32', celula: (c) => deTantos(c.ficouSem) },
    { titulo: 'A mais', celula: (c) => (c.aMais === null ? 'Não dá para dizer' : c.aMais === 1 ? '1 pedido' : `${c.aMais} pedidos`) },
    ...(t.veDinheiro
      ? [{ titulo: 'Sobrou', inteira: true, celula: (c: ResultadoDaCampanha) => (c.sobrou == null ? <span className="break-words">Não dá para dizer</span> : <Valor forte>{emReais(c.sobrou)}</Valor>) }]
      : []),
    {
      titulo: 'Resultado', classe: 'min-w-36',
      celula: (c) => (
        <span className="inline-block min-w-0 space-y-1">
          <Selo tom={VEREDITO[c.veredito].tom} quebrar>
            {VEREDITO[c.veredito].nome}
          </Selo>
          {c.contaAte && <span className={`block break-words text-xs ${texto2}`}>Fecha em {diaBr(c.contaAte, t.hoje)}</span>}
        </span>
      ),
    },
  ];
  return (
    <section aria-labelledby={ID} className="space-y-3">
      <TituloLista id={ID} titulo="Quem recebeu e quem não recebeu" total={t.campanhas.length} mostrando={t.campanhas.length} um="campanha" varios="campanhas" />
      {t.campanhas.length === 0 ? (
        <Card className="p-8 text-center text-sm">
          <b className="block">Nenhuma campanha para comparar ainda</b>
          Depois que a primeira sair, aparece aqui quem pediu com a mensagem e quem pediu sem ela.
        </Card>
      ) : (
        <>
          <ListaDados
            legenda="As campanhas, com quem pediu com a mensagem e quem pediu sem ela" linhas={t.campanhas} chave={(c) => c.id} nome={(c) => c.nome} colunas={colunas}
          />
          <Dica>
            {t.veDinheiro ? 'Sobrou é o que ficou dos pedidos a mais, já sem o custo das mensagens. ' : ''}
            Conta quem pediu em até 7 dias.
          </Dica>
        </>
      )}
    </section>
  );
}

/** Só leitura: o que o Liame mandou. O gerente não recebe nenhum número daqui. */
function OAnuncioPago({ t, aoAbrir }: { t: TelaDosResultados; aoAbrir: (a: Anuncio, loja: string) => void }) {
  const x = t.anuncio;
  const comLoja = t.lojas.length > 1;
  return (
    <Bloco titulo="O anúncio pago">
      <div id={ID_DO_ANUNCIO} tabIndex={-1} className="space-y-3 text-sm outline-none">
        {!x ? (
          <p>O anúncio pago aparece só para o presidente.</p>
        ) : x.naoLi ? (
          <p role="status">Não consegui ler o que o Liame mandou. As campanhas acima estão certas.</p>
        ) : (
          <>
            {x.lojas.map((loja) => {
              const falta = O_QUE_FALTA_DO_LIAME[loja.situacao];
              return (
                <section key={loja.id} className="space-y-2" aria-label={comLoja ? loja.nome : undefined}>
                  {comLoja && <h3 className="break-words font-semibold">{loja.nome}</h3>}
                  {falta ? (
                    <>
                      <p className="break-words">{falta}</p>
                      {loja.situacao !== 'esperando_primeiro' && (
                        <Link href="/integracoes" className={LINK_DE_BOTAO}>
                          {loja.situacao === 'sem_liame' ? 'Ligar o Liame' : 'Ver em Aplicativos conectados'}
                        </Link>
                      )}
                    </>
                  ) : loja.anuncios.length === 0 ? (
                    <p>Nenhum anúncio pago agora.</p>
                  ) : (
                    <ul className="divide-y divide-border">
                      {loja.anuncios.map((a) => (
                        <li key={`${a.nome}-${a.desde}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
                          <UmAnuncio a={a} t={t} />
                          <Button type="button" size="sm" variant="outline" aria-label={`Abrir: ${a.nome}`} onClick={() => aoAbrir(a, loja.nome)}>
                            Abrir
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {loja.velho && loja.lidoEm && <p className="break-words">O Liame não manda novidade desde {diaBr(loja.lidoEm.slice(0, 10), t.hoje)}. O número pode ser outro.</p>}
                </section>
              );
            })}
            {x.lojas.some((loja) => loja.anuncios.length > 0) && <Dica>Quem muda a verba ou pausa é você, no Liame, com o código do aplicativo.</Dica>}
          </>
        )}
      </div>
    </Bloco>
  );
}

function UmAnuncio({ a, t }: { a: Anuncio; t: TelaDosResultados }) {
  const deixa = t.anuncio?.deixa ?? null;
  const selo = SELO_DO_ANUNCIO[estadoDoAnuncio(a, deixa?.centavos ?? null)];
  const fim = fimDaVerba(a, t.hoje);
  return (
    <div className="min-w-0 flex-1 basis-56 space-y-1">
      <b className="block break-words">{a.nome}</b>
      <Selo tom={selo.tom} quebrar>
        {selo.nome}
      </Selo>
      <span className="block break-words">{custoDoPedidoEscrito(a, deixa)}</span>
      {fim && <span className="block break-words">{fim}</span>}
    </div>
  );
}
