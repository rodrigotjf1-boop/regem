'use client';

import { useRef, useState } from 'react';
import { Eye } from 'lucide-react';
import { handleApiError } from '@/lib/api';
import { apiIaDoDono } from '@/lib/api-ia-do-dono';
import {
  dataInteira, deQuem, donoDela, NOME_DA_IA, NUNCA, oQuePede, oQueVe, quando, SITUACOES_DAS_LIGACOES, situacaoDaLigacao, type LigacaoNaTela, type PedidoDeLigacao, type QuadroDoPresidente, type SituacaoDaLigacao,
} from '@/lib/ia-do-dono';
import { toast } from '@/lib/toast';
import { Bloco } from '@/components/conciliacao/quadro';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { Lista, LinhaPronta, Linhas } from '@/components/mister/autorizacoes/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FiltroBusca, Filtros, ListaDados, NomeComApoio, Selo, semAcento, SituacoesContadas, texto2, TituloLista, Vazio } from '@/components/ui/lista';
import type { Decidir } from './dialogos';

// "AS LIGAÇÕES": o que pede você (a que parou, a que vence logo e o pedido de um gerente), o que nunca sai do Regem, e a lista.

export const ID_DAS_LIGACOES = 'ia-do-dono-titulo';

export function AsLigacoes({ q, aoAbrir, aoDecidir, aoReler, aoCriarPin }: { q: QuadroDoPresidente; aoAbrir: (id: string) => void; aoDecidir: (d: Decidir) => void; aoReler: () => void; aoCriarPin: () => void }) {
  const nenhuma = q.ligacoes.length === 0;
  const pedem = q.ligacoes.flatMap((l) => {
    const p = oQuePede(l, q.hoje);
    return p ? [{ l, ...p }] : [];
  });
  return (
    <div className="space-y-5">
      {q.pin.tipo === 'criar' && (
        <Card className="space-y-3 p-6 text-center">
          <div>
            <p className="font-display text-lg font-semibold">Falta o seu PIN de aprovação</p>
            <p className={`mx-auto max-w-xl text-sm ${texto2}`}>É ele que liga uma IA ao Regem. Sem o PIN, nenhuma entra.</p>
          </div>
          <Button type="button" className={BOTAO_DO_PE} onClick={aoCriarPin}>
            Criar o PIN
          </Button>
        </Card>
      )}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        {(!nenhuma || q.pedidos.length > 0) && (
          <Bloco titulo="O que pede você">
            {pedem.length || q.pedidos.length ? (
              <Linhas>
                {pedem.map(({ l, texto, acao }) => (
                  <LinhaPronta key={l.id} titulo={deQuem(l)} texto={texto}>
                    {acao === 'renovar' ? (
                      <Button type="button" size="sm" className={BOTAO_DO_PE} aria-label={`Renovar: ${deQuem(l)}`} onClick={() => aoDecidir({ o: 'renovar', id: l.id })}>
                        Renovar
                      </Button>
                    ) : (
                      <Button type="button" size="sm" className={BOTAO_DO_PE} aria-label={`Ver: ${deQuem(l)}`} onClick={() => aoAbrir(l.id)}>
                        Ver
                      </Button>
                    )}
                  </LinhaPronta>
                ))}
                {q.pedidos.map((p) => (
                  <OPedido key={p.id} p={p} hoje={q.hoje} aoLigar={() => aoDecidir({ o: 'ligar', ia: p.ia, pessoaId: p.pessoaId })} aoReler={aoReler} />
                ))}
              </Linhas>
            ) : (
              <p className="text-sm">Nada agora.</p>
            )}
            {!nenhuma && (
              <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} onClick={() => aoDecidir({ o: 'ligar' })}>
                Ligar outra IA
              </Button>
            )}
          </Bloco>
        )}
        {nenhuma && (
          <Bloco titulo="Como ligar">
            <ComoLigar />
            <Button type="button" className={BOTAO_DO_PE} onClick={() => aoDecidir({ o: 'ligar' })}>
              Ligar a primeira
            </Button>
          </Bloco>
        )}
        <Bloco titulo="O que nunca sai do Regem">
          <Lista itens={NUNCA} />
        </Bloco>
      </div>
      {!nenhuma && <ALista linhas={q.ligacoes} aoAbrir={aoAbrir} />}
    </div>
  );
}

const PASSOS: readonly [string, string][] = [
  ['Escolha a IA e o que ela pode ver', 'Vendas, pedidos, estoque e contas a pagar.'],
  ['Digite o seu PIN de aprovação', 'O Regem cria um endereço só para ela.'],
  ['Cole o endereço na sua IA', 'No Claude, em Conectores. No ChatGPT, pelo computador, em Plugins.'],
  ['Entre com a sua conta do Regem', 'A sua IA nunca vê a senha.'],
];
/** `de`: os passos que ainda faltam. */
export function ComoLigar({ de = 0 }: { de?: number }) {
  return (
    <ol className="space-y-3 text-sm">
      {PASSOS.slice(de).map(([titulo, apoio], i) => (
        <li key={titulo} className="flex items-start gap-3">
          <span className="grid h-7 w-7 flex-none place-items-center rounded-full bg-secondary font-mono text-xs font-bold" aria-hidden="true">
            {i + 1}
          </span>
          <span className="min-w-0 break-words">
            <b className="block">{titulo}</b>
            <span className={`block ${texto2}`}>{apoio}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

function OPedido({ p, hoje, aoLigar, aoReler }: { p: PedidoDeLigacao; hoje: string; aoLigar: () => void; aoReler: () => void }) {
  const [indo, setIndo] = useState(false);
  const ocupado = useRef(false);
  const agoraNao = async () => {
    if (ocupado.current) return;
    ocupado.current = true;
    setIndo(true);
    try {
      await apiIaDoDono.agoraNao(p.id);
      toast.success('Pedido fechado por agora.');
    } catch (e) {
      toast.error(handleApiError(e, 'Não consegui responder ao pedido agora.'), 9000);
    } finally {
      ocupado.current = false;
      setIndo(false);
      aoReler(); // também quando não deu: outra pessoa pode ter respondido
    }
  };
  const nome = `${p.nome}, ${NOME_DA_IA[p.ia]}`;
  return (
    <LinhaPronta titulo={p.nome} texto={`Da ${p.loja}, pediu para ligar o ${NOME_DA_IA[p.ia]}. ${quando(p.em, hoje)}.`}>
      <Button type="button" size="sm" className={BOTAO_DO_PE} aria-label={`Ligar: ${nome}`} disabled={indo} onClick={aoLigar}>
        Ligar
      </Button>
      <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} aria-label={`Agora não: ${nome}`} disabled={indo} onClick={() => void agoraNao()}>
        Agora não
      </Button>
    </LinhaPronta>
  );
}

function ALista({ linhas: todas, aoAbrir }: { linhas: LigacaoNaTela[]; aoAbrir: (id: string) => void }) {
  const [sit, setSit] = useState<SituacaoDaLigacao | null>(null);
  const [busca, setBusca] = useState('');
  const procura = semAcento(busca.trim());
  const base = todas.filter((l) => !procura || semAcento(`${deQuem(l)} ${donoDela(l)} ${l.onde}`).includes(procura));
  // A situação que ninguém tem some, menos a que está ligada: senão a lista ficaria presa num filtro que não se vê.
  const opcoes = SITUACOES_DAS_LIGACOES.filter((s) => s.id === sit || todas.some((l) => l.situacao === s.id)).map((s) => ({ ...s, n: base.filter((l) => l.situacao === s.id).length }));
  const linhas = sit ? base.filter((l) => l.situacao === sit) : base;
  return (
    <section aria-labelledby={ID_DAS_LIGACOES} className="space-y-3">
      <TituloLista id={ID_DAS_LIGACOES} titulo="As ligações" total={todas.length} mostrando={linhas.length} um="ligação" varios="ligações" />
      <SituacoesContadas
        todas={{ rotulo: 'Todas', n: base.length }}
        opcoes={opcoes.map((o) => ({ rotulo: o.aba, n: o.n, tom: o.tom === 'critico' || o.tom === 'aviso' ? o.tom : undefined }))}
        valor={opcoes.findIndex((o) => o.id === sit)}
        aoMudar={(i) => setSit(i < 0 ? null : opcoes[i].id)}
      />
      <Filtros>
        <FiltroBusca id="ia-do-dono-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar pela IA ou pela pessoa" />
      </Filtros>
      {linhas.length === 0 ? (
        <Vazio
          aoLimpar={() => {
            setSit(null);
            setBusca('');
          }}
        />
      ) : (
        <ListaDados
          legenda="As IAs ligadas ao Regem, de quem são, o que veem e até quando"
          linhas={linhas}
          chave={(l) => l.id}
          nome={(l) => `${deQuem(l)}, ${situacaoDaLigacao(l.situacao).chip.toLowerCase()}, até ${dataInteira(l.ate)}`}
          colunas={[
            { titulo: 'IA', classe: 'min-w-36', celula: (l) => <NomeComApoio nome={NOME_DA_IA[l.ia]} apoio={donoDela(l)} /> },
            {
              titulo: 'O que ela vê',
              classe: 'min-w-44',
              inteira: true,
              celula: (l) => (
                <span className="block break-words">
                  {oQueVe(l.assuntos)}
                  <span className={`block text-xs ${texto2}`}>{l.onde}</span>
                </span>
              ),
            },
            { titulo: 'Vale até', celula: (l) => <span className="whitespace-nowrap font-mono">{dataInteira(l.ate)}</span> },
            {
              titulo: 'Situação',
              celula: (l) => {
                const s = situacaoDaLigacao(l.situacao);
                return <Selo tom={s.tom}>{s.chip}</Selo>;
              },
            },
          ]}
          acoes={() => [{ rotulo: 'Abrir', icone: Eye, aoClicar: (l) => aoAbrir(l.id) }]}
        />
      )}
    </section>
  );
}
