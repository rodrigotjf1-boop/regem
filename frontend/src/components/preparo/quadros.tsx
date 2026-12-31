'use client';

import { useState } from 'react';
import { apiPreparo } from '@/lib/api-quanto-preparar';
import {
  aindaNaoDaHoje, comALoja, faixaDasOrdens, oQuePesa, oQueSei, porqueFechada, quantidade, type DataNaTela, type LinhaNaTela, type LojaDoPreparo, type TirarDoFreezer,
} from '@/lib/quanto-preparar';
import { toast } from '@/lib/toast';
import { Bloco } from '@/components/conciliacao/quadro';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Selo } from '@/components/ui/lista';
import { ContarAData, OQueJaTem } from './dialogos';
import { Dica, Linha, Linhas, Numero, useEnvio } from './pecas';
import { ehGestao } from './use-preparo-ligado';

// OS QUADROS DO ALTO DE "PREPARO DE HOJE": as ordens para abrir, o que pesa hoje, o que tirar do freezer para amanhã, a loja que acabou de
// começar e a que não abre hoje.

export function FaixaDasOrdens({ abrir, lojas, aoAbrir }: { abrir: readonly LinhaNaTela[]; lojas: readonly LojaDoPreparo[]; aoAbrir: () => void }) {
  const f = faixaDasOrdens(abrir, lojas);
  if (!f) return null;
  return (
    <Faixa tom="aviso">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-60">
          <b className="block">{f.titulo}</b>
          <span className="break-words">{f.texto}</span>
        </div>
        <Button type="button" className={BOTAO_DO_PE} onClick={aoAbrir}>
          {f.botao}
        </Button>
      </div>
    </Faixa>
  );
}

type AContar = { loja: LojaDoPreparo; data: DataNaTela; exemplo: { nome: string; unidade: string; de: number; para: number } | null };
export function OQuePesaHoje({ lojas, aoMudar }: { lojas: readonly LojaDoPreparo[]; aoMudar: () => void }) {
  const [contando, setContando] = useState<AContar | null>(null);
  const { enviando, mandar } = useEnvio({ falha: 'Não consegui desfazer agora. Tente de novo.', aoMudar, aoFechar: () => undefined });
  const linhas = oQuePesa(lojas);
  if (!linhas.length) return null;
  const abrir = (loja: string, dia: string) => {
    const l = lojas.find((x) => x.id === loja);
    const data = l && [l.dataDeHoje, l.dataDeAmanha].find((d) => d?.dia === dia);
    if (l && data) setContando({ loja: l, data, exemplo: l.dataDeAmanha?.dia === dia ? l.dataDeAmanha.exemplo : null });
  };
  return (
    <Bloco titulo="O que pesa hoje">
      <Linhas>
        {linhas.map((x) => {
          const { contar } = x;
          return (
            <Linha key={x.chave} titulo={x.titulo} texto={x.texto}>
              <span className="flex flex-wrap items-center gap-2">
                {x.naConta ? <Selo tom="ok">Na conta</Selo> : !(contar && ehGestao()) && <Selo>Fora da conta</Selo>}
                {contar && ehGestao() && (contar.mandou ? (
                  <Button type="button" size="sm" variant="outline" disabled={enviando} onClick={() => void mandar(() => apiPreparo.desfazerDia(contar.mandou!), () => void toast.success('A data saiu da conta.'))} aria-label={`Desfazer: ${x.titulo}`}>
                    Desfazer
                  </Button>
                ) : (
                  <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} onClick={() => abrir(contar.loja, contar.dia)}>
                    Contar mesmo assim
                  </Button>
                ))}
              </span>
            </Linha>
          );
        })}
      </Linhas>
      {contando && <ContarAData {...contando} lojas={lojas} aoMudar={aoMudar} aoFechar={() => setContando(null)} />}
    </Bloco>
  );
}

/** Só o insumo com o tamanho do pacote marcado nos ajustes aparece. */
export function TirarHoje({ lojas, aoMudar }: { lojas: readonly LojaDoPreparo[]; aoMudar: () => void }) {
  const [qual, setQual] = useState<{ loja: string; insumo: TirarDoFreezer } | null>(null);
  const linhas = lojas.flatMap((l) => l.freezer.map((insumo) => ({ loja: l.id, insumo })));
  if (!linhas.length) return null;
  return (
    <Bloco titulo="Tirar do freezer, para amanhã">
      <Linhas>
        {linhas.map(({ loja, insumo: g }) => {
          const nome = comALoja(g.nome, loja, lojas);
          return (
            <Linha
              key={`${loja}-${g.item}`}
              titulo={nome}
              texto={[g.pacotes ? `${quantidade(g.pacotes, 'pacote')} de ${quantidade(g.pacote, g.unidade)}.` : 'O que já está descongelado dá.', g.tem === null ? '' : `Já descongelado: ${quantidade(g.tem, g.unidade)}.`].filter(Boolean).join(' ')}
            >
              <span className="flex flex-wrap items-center gap-3">
                <Numero forte>{g.pacotes ? quantidade(g.quanto, g.unidade) : 'Nada'}</Numero>
                <Button type="button" size="sm" variant="outline" onClick={() => setQual({ loja, insumo: g })} aria-label={`O que já tem: ${nome}`}>
                  O que já tem
                </Button>
              </span>
            </Linha>
          );
        })}
      </Linhas>
      <Dica>Até as 22:00, para a geladeira. Nunca em cima da pia.</Dica>
      {qual && (
        <OQueJaTem
          congelado
          de={{ loja: qual.loja, item: qual.insumo.item, nome: qual.insumo.nome, unidade: qual.insumo.unidade, tem: qual.insumo.tem, dito: qual.insumo.tem !== null }}
          aoMudar={aoMudar}
          aoFechar={() => setQual(null)}
        />
      )}
    </Bloco>
  );
}

/** A loja que acabou de começar, ou que ainda não tem dia parecido que valha: o que já se sabe, dia da semana por dia da semana. */
export function LojaNova({ loja, varias }: { loja: LojaDoPreparo; varias: boolean }) {
  return (
    <div className="space-y-4">
      <Faixa tom="info" titulo={varias ? `${loja.nome}: hoje ainda não dá` : 'Hoje ainda não dá'}>
        {aindaNaoDaHoje(loja)}
      </Faixa>
      <Bloco titulo={varias ? `O que já sei: ${loja.nome}` : 'O que já sei desta loja'}>
        <Linhas>
          {loja.sei.map((s) => {
            const x = oQueSei(s, loja.hoje);
            return (
              <Linha key={s.diaDaSemana} titulo={x.titulo} texto={x.texto}>
                <Selo tom={x.tom}>{x.selo}</Selo>
              </Linha>
            );
          })}
        </Linhas>
        <Dica>Enquanto isso, a lista mostra o que saiu na semana passada, sem conta nenhuma. Quem decide é você.</Dica>
      </Bloco>
    </div>
  );
}

export const LojaFechada = ({ loja }: { loja: LojaDoPreparo }) => (
  <Faixa tom="neutro" titulo={`${loja.nome}: nada para preparar hoje`}>
    {porqueFechada(loja)}
  </Faixa>
);

/** Nenhum item de preparo saiu: a tela diz de onde eles vêm. */
export const NenhumItem = () => (
  <Bloco titulo="Nenhum item para preparar ainda">
    <p className="break-words text-sm">
      Entra aqui o que a loja faz antes de vender: o produto do estoque com a ficha técnica escolhida em "Feito na loja" e que saiu nas últimas 8 semanas. O campo fica em Estoque › Produtos, ao editar o produto.
    </p>
  </Bloco>
);
