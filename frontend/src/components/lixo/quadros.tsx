'use client';

import { useState } from 'react';
import { apiLixo } from '@/lib/api-o-lixo';
import { emLista, naLoja, type Nomeada } from '@/lib/conciliacao';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import {
  antesDoMes, barrasDaMudanca, barrasDosMotivos, chaveDaLinha, comoEstaOLote, desdeQuandoMudou, nadaVencendo, nomeComALoja, oQueDeu, paraOlhar, PEDE_RELER_O_LIXO, quantoFoi, semValorDito, tituloDoMes,
  totalDoMes, type LinhaDoLixo, type LixoNaTela, type LoteVencendo, type Mudanca, type OQueVence,
} from '@/lib/o-lixo';
import { toast } from '@/lib/toast';
import { Bloco } from '@/components/conciliacao/quadro';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { Barras, Dica, Linha, Linhas, Numero, useEnvio } from '@/components/preparo/pecas';
import { Button } from '@/components/ui/button';
import { Selo } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { PratoDoDia, UsarPrimeiro } from './dialogos';
import { RegistrarDoacao } from './doacoes';

// OS QUATRO QUADROS DO ALTO DE "O QUE VAI PARA O LIXO": o mês, o que a mudança deu, o que se repete e o que vence antes de ser usado. Dia em branco
// é sempre dito: não ter anotação não é não ter tido lixo.

export function OMes({ r, aoRegistrar }: { r: LixoNaTela; aoRegistrar: () => void }) {
  const barras = barrasDosMotivos(r);
  const semValor = r.valores ? semValorDito(r.total.semValor) : null;
  return (
    <Bloco titulo={tituloDoMes(r)}>
      {r.total.vezes ? (
        <>
          <p className="break-words font-mono text-2xl font-bold">{totalDoMes(r)}</p>
          <p className="break-words text-sm">{antesDoMes(r)}</p>
          <Barras legenda="Por motivo" barras={barras} />
          {semValor && <Dica>{semValor}</Dica>}
        </>
      ) : (
        <p className="break-words text-sm">
          <b className="block">Ninguém anotou nada{r.periodo.fechado ? '' : ' neste mês'}</b>
          Isso não quer dizer que não teve lixo. A pergunta do fechamento leva um minuto.
        </p>
      )}
      {r.total.vezes > 0 && r.semRegistro.map((s) => <Dica key={s.loja}>{s.dito}</Dica>)}
      <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoRegistrar}>
        Registrar desperdício
      </Button>
    </Bloco>
  );
}

/** O que se faz com uma mudança: fica, ou volta como era. */
export function DecidirAMudanca({ m, aoMudar }: { m: Pick<Mudanca, 'id' | 'versao' | 'nome' | 'datas' | 'ficou'>; aoMudar: () => void }) {
  const { enviando, erro, mandar } = useEnvio({ falha: 'Não consegui guardar agora. Tente de novo.', aoMudar, aoFechar: () => undefined, releia: PEDE_RELER_O_LIXO });
  const decidir = (fim: 'ficou' | 'voltou') =>
    void mandar(() => apiLixo.decidir(m.id, fim, m.versao), () => void toast.success(fim === 'ficou' ? 'A quantidade menor ficou, neste dia da semana.' : 'Voltou como era. A lista do preparo já pede a quantidade de antes.'));
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {!m.ficou && m.datas > 0 && (
          <Button type="button" size="sm" className={BOTAO_DO_PE} disabled={enviando} onClick={() => decidir('ficou')} aria-label={`Deixar assim: ${m.nome}`}>
            Deixar assim
          </Button>
        )}
        <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} disabled={enviando} onClick={() => decidir('voltou')} aria-label={`Voltar como era: ${m.nome}`}>
          Voltar como era
        </Button>
      </div>
      {erro && (
        <p role="alert" className="break-words text-sm font-semibold text-destructive">
          {erro}
        </p>
      )}
    </div>
  );
}

export function ValeuAMudanca({ r, aoMudar }: { r: LixoNaTela; aoMudar: () => void }) {
  return (
    <Bloco titulo="Valeu a mudança?">
      {!r.emTeste.length && !r.ficaram.length && <p className="break-words text-sm">Nenhuma mudança em teste {r.lojas.length > 1 ? 'nas suas lojas' : 'na sua loja'}.</p>}
      {r.emTeste.map((m) => (
        <section key={m.id} aria-label={nomeComALoja(m.nome, m.loja, r.lojas)} className="space-y-3 border-t border-border pt-3 text-sm first-of-type:border-t-0 first-of-type:pt-0">
          <p className="break-words">
            <b className="block">{nomeComALoja(m.nome, m.loja, r.lojas)}</b>
            {desdeQuandoMudou(m, r.hoje)}
          </p>
          {m.datas > 0 && <Barras legenda={`O que foi para o lixo antes e depois: ${m.nome}`} barras={barrasDaMudanca(m)} />}
          {oQueDeu(m).map((t) => (
            <p key={t} className="break-words">
              {t}
            </p>
          ))}
          <DecidirAMudanca m={m} aoMudar={aoMudar} />
        </section>
      ))}
      {r.ficaram.map((m) => (
        <section key={m.id} aria-label={nomeComALoja(m.nome, m.loja, r.lojas)} className="space-y-3 border-t border-border pt-3 text-sm first-of-type:border-t-0 first-of-type:pt-0">
          <p className="break-words">
            <b className="block">{nomeComALoja(m.nome, m.loja, r.lojas)}</b>
            Ficou. {desdeQuandoMudou({ ...m, datas: 1 }, r.hoje)}
          </p>
          <DecidirAMudanca m={m} aoMudar={aoMudar} />
        </section>
      ))}
    </Bloco>
  );
}

export function OQueSeRepete({ r, aoVer }: { r: LixoNaTela; aoVer: (l: LinhaDoLixo) => void }) {
  const linhas = paraOlhar(r);
  return (
    <Bloco titulo="O que se repete">
      {linhas.length ? (
        <Linhas>
          {linhas.map((l) => (
            <Linha key={chaveDaLinha(l)} titulo={nomeComALoja(l.nome, l.loja, r.lojas)} texto={l.repete}>
              <span className="flex flex-wrap items-center gap-3">
                {l.vezes > 0 && <Numero forte>{quantoFoi(l)}</Numero>}
                <Button type="button" size="sm" variant="outline" onClick={() => aoVer(l)} aria-label={`Ver: ${nomeComALoja(l.nome, l.loja, r.lojas)}`}>
                  Ver
                </Button>
              </span>
            </Linha>
          ))}
        </Linhas>
      ) : (
        <p className="break-words text-sm">Não vi nada se repetir nos últimos 30 dias.</p>
      )}
      <Dica>Falo do item, do dia e do motivo. Nunca de quem anotou.</Dica>
    </Bloco>
  );
}

type Aberto = { qual: 'primeiro' | 'prato' | 'doar'; lote: LoteVencendo };
/** Lê por si: se falhar, o resto da tela continua. */
export function VenceAntes({ vez, aoMudar }: { vez: number; aoMudar: () => void }) {
  const { l, carregar } = useLeitura(apiLixo.vencendo, vez, 'Não consegui ver o que está para vencer agora. Os lotes estão em Estoque › Validades.');
  const [aberto, setAberto] = useState<Aberto | null>(null);
  const fechar = () => setAberto(null);
  const hoje = hojeNaLoja();
  return (
    <Bloco titulo="Vence antes de ser usado">
      {l.tipo === 'lendo' && (
        <div aria-busy="true">
          <p className="sr-only" role="status">
            Vendo o que está para vencer
          </p>
          <SkeletonList rows={2} />
        </div>
      )}
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
      {l.tipo === 'ok' && (
        <>
          {l.velha && <Falhou msg={`${l.velha} A lista abaixo é a da leitura de antes.`} tentar={carregar} />}
          <OsLotes v={l.v} tentar={carregar} aoMudar={aoMudar} aoAbrir={setAberto} />
        </>
      )}
      {aberto?.qual === 'primeiro' && <UsarPrimeiro lote={aberto.lote} hoje={hoje} aoMudar={aoMudar} aoFechar={fechar} />}
      {aberto?.qual === 'prato' && <PratoDoDia lote={aberto.lote} hoje={hoje} aoFechar={fechar} />}
      {aberto?.qual === 'doar' && (
        <RegistrarDoacao
          de={{ loja: aberto.lote.loja, item: aberto.lote.item, nome: aberto.lote.nome, unidade: aberto.lote.unidade, lote: { id: aberto.lote.id, quanto: aberto.lote.sobra ?? aberto.lote.resta } }}
          aoMudar={aoMudar}
          aoFechar={fechar}
        />
      )}
    </Bloco>
  );
}

function OsLotes({ v, tentar, aoMudar, aoAbrir }: { v: OQueVence; tentar: () => void; aoMudar: () => void; aoAbrir: (a: Aberto) => void }) {
  const lotes = v.lotes ?? [];
  const falharam = v.falharam ?? [];
  return (
    <>
      {falharam.length > 0 && <Falhou msg={`Não consegui ver os lotes ${emLista(falharam.map((x) => naLoja(x.nome)))}.`} tentar={tentar} />}
      {lotes.length ? (
        <ul className="divide-y divide-border">
          {lotes.map((l) => (
            <UmLote key={l.id} l={l} lojas={v.lojas} doar={v.doar} aoMudar={aoMudar} aoAbrir={aoAbrir} />
          ))}
        </ul>
      ) : (
        !falharam.length && <p className="break-words text-sm">{nadaVencendo(v.dias)}</p>
      )}
      <Dica>O que já passou da data vai para o lixo. Cara e cheiro bons não garantem.</Dica>
    </>
  );
}

function UmLote({ l, lojas, doar, aoMudar, aoAbrir }: { l: LoteVencendo; lojas: readonly Nomeada[]; doar: boolean; aoMudar: () => void; aoAbrir: (a: Aberto) => void }) {
  const { enviando, mandar } = useEnvio({ falha: 'Não consegui voltar atrás agora. Tente de novo.', aoMudar, aoFechar: () => undefined, releia: PEDE_RELER_O_LIXO });
  const nome = nomeComALoja(l.nome, l.loja, lojas);
  return (
    <li className="space-y-2 py-3 text-sm first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-48">
          <b className="block break-words">{nome}</b>
          <span className="block break-words">{comoEstaOLote(l)}</span>
          {l.codigo && <Dica>Lote {l.codigo}</Dica>}
        </div>
        {l.primeiro && <Selo tom="ok">A cozinha já sabe</Selo>}
      </div>
      <div role="group" aria-label={`O que fazer com ${nome}`} className="flex flex-wrap gap-2">
        {l.primeiro ? (
          <Button
            type="button" size="sm" variant="outline" className={BOTAO_DO_PE} disabled={enviando}
            onClick={() => void mandar(() => apiLixo.usarPrimeiro(l.loja, l.id, false, false), () => void toast.success('Voltou atrás. A lista do preparo volta a pedir o de sempre.'))}
          >
            Voltar atrás
          </Button>
        ) : (
          <Button type="button" size="sm" className={BOTAO_DO_PE} onClick={() => aoAbrir({ qual: 'primeiro', lote: l })}>
            Usar primeiro
          </Button>
        )}
        <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} onClick={() => aoAbrir({ qual: 'prato', lote: l })}>
          Prato do dia
        </Button>
        {doar && (
          <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} onClick={() => aoAbrir({ qual: 'doar', lote: l })}>
            Doar
          </Button>
        )}
      </div>
    </li>
  );
}
