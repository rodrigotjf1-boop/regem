'use client';

import { useEffect, useState } from 'react';
import { Bloco } from '@/components/conciliacao/quadro';
import { Par, Pares } from '@/components/financeiro/contas/pecas';
import { LinhaDoQuadro } from '@/components/lucro/pecas';
import { BotaoDaLinha, Dica, Linha, LINHAS } from '@/components/seguranca-alimentos/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Selo } from '@/components/ui/lista';
import {
  comSemana, dasAs, emLista, faixaDoSalao, fraseDoCouvert, hojeDaLoja, lojasSemResposta, placasQuePedem, plural, quandoComData, type AbaDoSalao, type NoiteNaAba,
} from '@/lib/regras-do-salao';
import { toast } from '@/lib/toast';
import { GavetaDaNoite } from './gaveta-da-noite';
import { GavetaDaPlaca } from './gaveta-da-placa';
import { ListaDasPlacas } from './lista-das-placas';
import { MarcarOShow } from './marcar-o-show';
import { OSom } from './o-som';
import { AFaixa, ID_DO_TITULO } from './pecas';

// SALÃO › PLACAS E NOITES: o que a tela diz primeiro, o que pede a pessoa, o próximo show, a lista das placas e o que não vale para a loja.

type Placa = { placa: string; lojaId: string; nome: string };
type Noite = { id: string; lojaId: string; dia: string };

export function PlacasENoites({ aba, lojaInicial, aoReler, aoContar }: { aba: AbaDoSalao; lojaInicial: string; aoReler: () => void; aoContar: (lojaId?: string) => void }) {
  const [placa, setPlaca] = useState<Placa | null>(null);
  const [noite, setNoite] = useState<Noite | null>(null);
  const [marcando, setMarcando] = useState(false);
  /** A placa mudou com a noite aberta embaixo: ela confere de novo o que falta. */
  const [vez, setVez] = useState(0);
  /** Desmarcado o show, o botão que abriu a gaveta some na leitura seguinte: o cursor vai ao título, e não a ele. */
  const [desmarcadas, setDesmarcadas] = useState(0);
  useEffect(() => {
    if (desmarcadas) document.getElementById(ID_DO_TITULO)?.focus();
  }, [desmarcadas]);
  const contaram = aba.lojas.filter((l) => l.contou);
  const comMusica = contaram.filter((l) => l.respostas?.musica);
  const faixa = faixaDoSalao(aba);

  return (
    <>
      {aba.semCidade && (
        <Card className="space-y-1 p-4 text-sm">
          {aba.lojas.length > 1 && <p className="break-words font-semibold">{emLista(aba.lojas.filter((l) => !l.onde).map((l) => l.nome))}</p>}
          <p className="break-words">{aba.semCidade}</p>
        </Card>
      )}
      {contaram.length === 0 ? (
        <Card className="space-y-3 p-8 text-center text-sm">
          <h2 id={ID_DO_TITULO} tabIndex={-1} className="font-display text-lg font-bold outline-none">
            Nenhuma placa ainda
          </h2>
          <p>Conte o que a loja faz, e eu monto a lista da sua cidade.</p>
          {aba.podeGravar && (
            <Button type="button" onClick={() => aoContar()}>
              Contar
            </Button>
          )}
        </Card>
      ) : (
        <>
          {faixa && <AFaixa faixa={faixa} />}
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            <OQuePedeVoce aba={aba} aoAbrir={setPlaca} aoContar={aoContar} />
            <OProximoShow aba={aba} comMusica={comMusica.length > 0} aoAbrir={setNoite} aoMarcar={aba.podeGravar && comMusica.length > 0 ? () => setMarcando(true) : null} />
          </div>
          {(comMusica.length > 0 || aba.sons.length > 0) && (
            <Bloco titulo="Se o vizinho reclamar do som">
              <OSom sons={aba.sons} lojas={comMusica} hojeDe={(id) => hojeDaLoja(aba, id)} podeGravar={aba.podeGravar} voltarPara={ID_DO_TITULO} aoMudar={aoReler} />
            </Bloco>
          )}
          <ListaDasPlacas aba={aba} lojaInicial={lojaInicial} aoAbrir={setPlaca} />
          {aba.naoVale.length > 0 && (
            <Bloco titulo="O que não vale para vocês">
              <ul className={LINHAS}>
                {aba.naoVale.map((n) => (
                  <Linha key={n.placa} titulo={n.nome} detalhe={n.porque}>
                    <Selo tom="neutro">Não vale aqui</Selo>
                  </Linha>
                ))}
              </ul>
              <Dica>Mudou o jeito de trabalhar? Mude as respostas em &ldquo;O que a loja faz&rdquo;, e a lista muda junto.</Dica>
            </Bloco>
          )}
        </>
      )}
      {marcando && (
        <MarcarOShow
          lojas={comMusica}
          noites={aba.noites}
          voltarPara={ID_DO_TITULO}
          aoFechar={() => setMarcando(false)}
          aoGravar={(g) => {
            setMarcando(false);
            toast.success('Show marcado.');
            aoReler();
            setNoite({ id: g.id, lojaId: g.lojaId, dia: g.dia });
          }}
        />
      )}
      {noite && (
        <GavetaDaNoite
          key={noite.id}
          {...noite}
          hoje={hojeDaLoja(aba, noite.lojaId)}
          vez={vez}
          sons={aba.sons.filter((s) => s.lojaId === noite.lojaId && s.dia === noite.dia)}
          voltarPara={ID_DO_TITULO}
          aoFechar={() => setNoite(null)}
          aoMudar={aoReler}
          aoDesmarcar={() => {
            setNoite(null);
            setDesmarcadas((v) => v + 1);
            aoReler();
          }}
          aoAbrirPlaca={(p, nome) => setPlaca({ placa: p, lojaId: noite.lojaId, nome })}
        />
      )}
      {placa && (
        <GavetaDaPlaca
          key={`${placa.lojaId}:${placa.placa}`}
          placa={placa.placa}
          lojaId={placa.lojaId}
          nome={placa.nome}
          voltarPara={noite ? 'salao-noite' : ID_DO_TITULO}
          aoFechar={() => setPlaca(null)}
          aoMudar={() => {
            aoReler();
            setVez((v) => v + 1);
          }}
        />
      )}
    </>
  );
}

function OQuePedeVoce({ aba, aoAbrir, aoContar }: { aba: AbaDoSalao; aoAbrir: (p: Placa) => void; aoContar: (lojaId?: string) => void }) {
  const pedem = placasQuePedem(aba);
  const semResposta = aba.podeGravar ? lojasSemResposta(aba) : [];
  return (
    <Bloco titulo="O que pede você">
      {pedem.length + semResposta.length === 0 ? (
        <p className="text-sm">Nenhuma placa pede nada agora.</p>
      ) : (
        <ol className="divide-y divide-border">
          {semResposta.map((l, i) => (
            <LinhaDoQuadro key={l.id} n={i + 1} titulo={l.nome} texto="Conte o que a loja faz, para eu montar a lista dela.">
              <BotaoDaLinha rotulo="Contar" de={l.nome} tom={i ? 'outline' : 'default'} aoClicar={() => aoContar(l.id)} />
            </LinhaDoQuadro>
          ))}
          {pedem.map((p, i) => (
            <LinhaDoQuadro key={`${p.lojaId}:${p.placa}`} n={semResposta.length + i + 1} titulo={aba.lojas.length > 1 ? `${p.nome}, ${p.loja}` : p.nome} texto={p.linhas[0]}>
              <BotaoDaLinha rotulo="Ver" de={`${p.nome}, ${p.loja}`} tom={semResposta.length + i ? 'outline' : 'default'} aoClicar={() => aoAbrir(p)} />
            </LinhaDoQuadro>
          ))}
        </ol>
      )}
    </Bloco>
  );
}

const horas = (n: Pick<NoiteNaAba, 'tocaDe' | 'tocaAte'>): string => `Música ${dasAs(n.tocaDe, n.tocaAte)}`;
const comMaiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

function OProximoShow({ aba, comMusica, aoAbrir, aoMarcar }: { aba: AbaDoSalao; comMusica: boolean; aoAbrir: (n: Noite) => void; aoMarcar: (() => void) | null }) {
  const [proximo, ...outras] = aba.noites;
  const variasLojas = aba.lojas.length > 1;
  const nome = (n: { loja: string; lojaId: string; dia: string }): string => [quandoComData(n.dia, hojeDaLoja(aba, n.lojaId)), variasLojas && n.loja].filter(Boolean).join(', ');
  return (
    <Bloco titulo="O próximo show">
      {proximo ? (
        <>
          <Pares>
            {variasLojas && <Par rotulo="Loja">{proximo.loja}</Par>}
            <Par rotulo="Quando">{quandoComData(proximo.dia, hojeDaLoja(aba, proximo.lojaId))}</Par>
            <Par rotulo="Aberto">{comMaiuscula(dasAs(proximo.abre, proximo.fecha))}</Par>
            <Par rotulo="Música">{comMaiuscula(dasAs(proximo.tocaDe, proximo.tocaAte))}</Par>
            <Par rotulo="Lotação">{proximo.lotacao === null ? 'Falta dizer, em "O que a loja faz"' : plural(proximo.lotacao, 'pessoa', 'pessoas')}</Par>
            <Par rotulo="Couvert">{fraseDoCouvert(proximo.couvert)}</Par>
          </Pares>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={() => aoAbrir(proximo)}>
              Ver a noite
            </Button>
            {aoMarcar && (
              <Button type="button" size="sm" variant="outline" onClick={aoMarcar}>
                Marcar um show
              </Button>
            )}
          </div>
        </>
      ) : (
        <>
          <p className="break-words text-sm">
            {comMusica ? `Nenhum show marcado${variasLojas ? '' : ` na ${aba.lojas[0].nome}`}.` : 'Nenhuma loja daqui tem música ao vivo. Se passar a ter, mude em "O que a loja faz".'}
          </p>
          {comMusica && <Dica>Quando houver, o que falta para a noite aparece aqui.</Dica>}
          {aoMarcar && (
            <Button type="button" size="sm" onClick={aoMarcar}>
              Marcar um show
            </Button>
          )}
        </>
      )}
      {outras.length > 0 && (
        <div className="border-t border-border pt-3">
          <h3 className="text-sm font-bold">Os outros marcados</h3>
          <ul className={LINHAS}>
            {outras.map((n) => (
              <Linha key={n.id} titulo={nome(n)} detalhe={n.chegando && n.faltam.length ? plural(n.faltam.length, 'coisa falta', 'coisas faltam') : horas(n)}>
                <BotaoDaLinha rotulo="Ver" de={nome(n)} aoClicar={() => aoAbrir(n)} />
              </Linha>
            ))}
          </ul>
          {aba.outrasNoites > 0 && <Dica>E mais {plural(aba.outrasNoites, 'show marcado', 'shows marcados')} para depois.</Dica>}
        </div>
      )}
      {aba.passadas.length > 0 && (
        <details className="border-t border-border pt-3">
          <summary className="min-h-10 cursor-pointer py-2 text-sm font-bold">Os dos últimos 30 dias ({aba.passadas.length})</summary>
          <ul className={LINHAS}>
            {aba.passadas.map((n) => {
              const titulo = [comSemana(n.dia, hojeDaLoja(aba, n.lojaId)), variasLojas && n.loja].filter(Boolean).join(', ');
              return (
                <Linha key={n.id} titulo={titulo} detalhe={n.naoTeve ? 'Não teve show' : 'Teve show'}>
                  {!n.naoTeve && <BotaoDaLinha rotulo="Ver" de={titulo} aoClicar={() => aoAbrir(n)} />}
                </Linha>
              );
            })}
          </ul>
        </details>
      )}
    </Bloco>
  );
}
