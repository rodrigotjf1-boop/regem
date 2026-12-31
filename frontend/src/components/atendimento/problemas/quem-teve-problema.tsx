'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Eye } from 'lucide-react';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { SeloDoPrazo } from '@/components/prazos-pessoas/pecas';
import { falhaDePassagem } from '@/components/relatorios/leitura';
import { Button } from '@/components/ui/button';
import { FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, SituacoesContadas, TituloLista, Vazio, texto2, type Coluna } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { idDoEndereco } from '@/components/vencimentos/partes';
import { handleApiError } from '@/lib/api';
import { apiProblemas } from '@/lib/api-problemas';
import { NO_MAXIMO, POR_VEZ } from '@/lib/avaliacoes';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import {
  apoioDaSituacao,
  ehDoPresidente,
  MOTIVOS_DO_FILTRO,
  nomeDaLinha,
  ondeEQuantas,
  ondeFoi,
  quandoFoi,
  SEM_FILTRO,
  situacoesNaTela,
  TOM_DO_PROBLEMA,
  type FiltrosDosProblemas,
  type LinhaDoProblema,
  type TelaDosProblemas,
} from '@/lib/problemas';
import { GavetaDoProblema } from './gaveta-do-problema';
import { LimiteDaDesculpa } from './limite-da-desculpa';
import { Faixas, OLimite, OQuePede, ValeuAPena } from './quadros';

// ATENDIMENTO › QUEM TEVE PROBLEMA (fase RC3; protótipo `mockups/regem-avaliacoes-e-clientes.html`): quem teve o problema confirmado pelo Regem ou
// pela equipe, a desculpa que espera a pessoa, quanto a loja pode dar e quem voltou a pedir. A situação, a ordem e o que vai junto chegam prontos.

const TITULO = 'quem-teve-problema-titulo';
/** O cliente responde, a conversa fecha e outra pessoa manda noutro aparelho. */
const DE_NOVO_MS = 60_000;
const DIGITANDO_MS = 300;

const COLUNAS: Coluna<LinhaDoProblema>[] = [
  { titulo: 'Cliente', celula: (p) => <NomeComApoio nome={p.nome} apoio={ondeFoi(p)} /> },
  {
    titulo: 'O que aconteceu',
    inteira: true,
    classe: 'min-w-56',
    celula: (p) => (
      <>
        <span className="block break-words">{p.oQue}</span>
        <span className={`block text-xs ${texto2}`}>{quandoFoi(p)}</span>
      </>
    ),
  },
  { titulo: 'Quem é', celula: (p) => p.costume ?? <span className={texto2}>Não quer ser analisada</span> },
  { titulo: 'Vai junto', celula: (p) => p.junto },
  {
    titulo: 'Situação',
    celula: (p) => {
      const apoio = apoioDaSituacao(p);
      return (
        <>
          <SeloDoPrazo tom={TOM_DO_PROBLEMA[p.sit]}>{p.situacao}</SeloDoPrazo>
          {apoio && <span className={`mt-1 block text-xs ${texto2}`}>{apoio}</span>}
        </>
      );
    },
  },
];

type Lida = { t: TelaDosProblemas; chave: string; base: string; limite: number };

/** A lista com os filtros de agora. O alto da tela não depende deles: fica da última leitura enquanto a lista nova não chega. */
function useProblemas(f: FiltrosDosProblemas, limite: number) {
  const chave = JSON.stringify([f.sit, f.motivo, f.busca]);
  const base = JSON.stringify([f.motivo, f.busca]);
  const [lida, setLida] = useState<Lida | null>(null);
  const [falha, setFalha] = useState('');
  const ler = useRef(soAMaisNova()).current;
  const pedido = useRef({ f, limite, chave, base });
  pedido.current = { f, limite, chave, base };

  const carregar = useCallback(() => {
    const p = pedido.current;
    void ler(
      async () => {
        const t = await apiProblemas.tela(p.f, p.limite);
        if (!Array.isArray(t?.itens) || !t.contagem || !t.limite) throw new Error('Não consegui ler quem teve problema agora.');
        return t;
      },
      (t) => {
        setLida({ t, chave: p.chave, base: p.base, limite: p.limite });
        setFalha('');
      },
      (e) => {
        // Sem resposta, o que já estava na tela continua, com o aviso. A recusa ("esta loja não é sua") não deixa nada.
        if (!falhaDePassagem(e)) setLida(null);
        setFalha(handleApiError(e, 'Não consegui ler quem teve problema agora.'));
      },
    );
  }, [ler]);
  useEffect(() => {
    setFalha('');
    carregar();
  }, [carregar, chave, limite]);
  useEffect(() => lerComAbaVisivel(carregar, DE_NOVO_MS), [carregar]);
  useEffect(() => () => ler.invalidar(), [ler]);

  return { t: lida?.t ?? null, daqui: lida?.chave === chave, contagemDaqui: lida?.base === base, lendoMais: !!lida && lida.limite !== limite && !falha, falha, carregar };
}

export function QuemTeveProblema() {
  const id = useId();
  const [f, setF] = useState<FiltrosDosProblemas>(SEM_FILTRO);
  const [digitada, setDigitada] = useState('');
  const [limite, setLimite] = useState(POR_VEZ);
  const [aberto, setAberto] = useState<{ id: string; nome: string } | null>(null);
  const [noLimite, setNoLimite] = useState(false);
  const l = useProblemas(f, limite);

  const filtrar = useCallback((muda: Partial<FiltrosDosProblemas>) => {
    setLimite(POR_VEZ);
    setF((antes) => ({ ...antes, ...muda }));
  }, []);
  useEffect(() => {
    const busca = digitada.trim();
    if (busca === f.busca) return;
    const relogio = setTimeout(() => filtrar({ busca }), DIGITANDO_MS);
    return () => clearTimeout(relogio);
  }, [digitada, f.busca, filtrar]);

  // O endereço que abre uma pessoa: um aviso do Mister.
  useEffect(() => {
    const pedido = idDoEndereco('pedido');
    if (!pedido) return;
    setAberto({ id: pedido, nome: 'Quem teve problema' });
    window.history.replaceState(null, '', window.location.pathname);
  }, []);

  const { t } = l;
  const abrir = (p: LinhaDoProblema) => setAberto({ id: p.id, nome: p.nome });
  const limpar = () => {
    setDigitada('');
    setLimite(POR_VEZ);
    setF(SEM_FILTRO);
  };

  if (!t)
    return (
      <section className="space-y-4" aria-labelledby={TITULO}>
        <TituloLista id={TITULO} titulo="Quem teve problema" total={0} mostrando={0} um="pessoa" varios="pessoas" semLeitura />
        {l.falha ? <Falhou msg={l.falha} tentar={l.carregar} /> : <Lendo />}
      </section>
    );

  const situacoes = situacoesNaTela(t.contagem);
  const filtrando = !!(f.sit || f.motivo || f.busca);
  return (
    <div className="space-y-5">
      <p className={`break-words text-sm ${texto2}`}>{ondeEQuantas(t)}</p>
      <Faixas t={t} />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <OQuePede t={t} aoAbrir={(pedido) => setAberto({ id: pedido, nome: t.itens.find((p) => p.id === pedido)?.nome ?? 'Quem teve problema' })} />
        <div className="space-y-4">
          <OLimite t={t} aoMudar={() => setNoLimite(true)} />
          <ValeuAPena v={t.valeu} />
        </div>
      </div>

      <section className="space-y-4" aria-labelledby={TITULO}>
        <TituloLista id={TITULO} titulo="Quem teve problema" total={t.contagem.todos} mostrando={t.total} um="pessoa" varios="pessoas" extra={`últimos ${t.valeu.dias} dias`} semLeitura={!l.daqui} />
        {(l.contagemDaqui || !l.falha) && (
          <SituacoesContadas
            todas={{ rotulo: 'Todos', n: t.contagem.todos }}
            opcoes={situacoes}
            valor={situacoes.findIndex((s) => s.sit === f.sit)}
            aoMudar={(i) => filtrar({ sit: situacoes[i]?.sit ?? '' })}
          />
        )}
        <Filtros>
          <FiltroBusca id={`${id}-busca`} valor={digitada} aoMudar={(v) => setDigitada(v.slice(0, 60))} placeholder="Buscar pelo nome ou pedido" />
          <div className="col-span-2 md:col-span-1">
            <FiltroSelect id={`${id}-motivo`} rotulo="Motivo" todos="Todos os motivos" opcoes={MOTIVOS_DO_FILTRO} valor={f.motivo} aoMudar={(v) => filtrar({ motivo: v as FiltrosDosProblemas['motivo'] })} />
          </div>
        </Filtros>
        {l.falha && <Falhou msg={l.daqui ? `${l.falha} O que está aqui é da leitura de antes.` : l.falha} tentar={l.carregar} />}
        {l.daqui ? (
          t.itens.length > 0 ? (
            <>
              <ListaDados
                legenda="Os clientes que tiveram problema, com o que foi feito"
                linhas={t.itens}
                chave={(p) => p.id}
                nome={nomeDaLinha}
                colunas={COLUNAS}
                acoes={() => [{ rotulo: 'Abrir', icone: Eye, aoClicar: abrir }]}
              />
              {t.mais &&
                (limite < NO_MAXIMO ? (
                  <div className="flex justify-center">
                    <Button type="button" variant="outline" disabled={l.lendoMais} onClick={() => setLimite((n) => Math.min(NO_MAXIMO, n + POR_VEZ))}>
                      {l.lendoMais ? 'Lendo…' : 'Mostrar mais'}
                    </Button>
                  </div>
                ) : (
                  <p className={`text-center text-sm ${texto2}`}>A lista mostra até {NO_MAXIMO} de uma vez. Use a busca ou os filtros para achar as outras.</p>
                ))}
            </>
          ) : filtrando ? (
            <Vazio aoLimpar={limpar} />
          ) : (
            <Vazio>
              <span className="w-full space-y-1">
                <b className="block text-foreground">Ninguém teve problema nos últimos {t.valeu.dias} dias</b>
                <span className="block">Entra aqui quem o Regem viu que teve um atraso, e quem a equipe marcou com erro da loja em Atendimento.</span>
              </span>
            </Vazio>
          )
        ) : (
          !l.falha && <Lendo />
        )}
      </section>

      {aberto && <GavetaDoProblema key={aberto.id} id={aberto.id} nome={aberto.nome} voltarPara={TITULO} aoFechar={() => setAberto(null)} aoMudar={l.carregar} />}
      {noLimite && ehDoPresidente(t.limite) && (
        <LimiteDaDesculpa
          l={t.limite}
          varias={t.lojas.length > 1}
          voltarPara={TITULO}
          aoFechar={() => setNoLimite(false)}
          aoGravar={() => {
            setNoLimite(false);
            l.carregar();
          }}
          aoReler={l.carregar}
        />
      )}
    </div>
  );
}

const Lendo = () => (
  <div aria-busy="true">
    <p className="sr-only" role="status">
      Lendo quem teve problema
    </p>
    <SkeletonList rows={5} />
  </div>
);
