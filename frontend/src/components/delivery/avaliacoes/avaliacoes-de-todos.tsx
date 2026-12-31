'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Eye } from 'lucide-react';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { falhaDePassagem } from '@/components/relatorios/leitura';
import { Button } from '@/components/ui/button';
import { FiltroBusca, FiltroSelect, Filtros, ListaDados, Selo, SituacoesContadas, TituloLista, Vazio, texto2, type Coluna } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { idDoEndereco } from '@/components/vencimentos/partes';
import { handleApiError } from '@/lib/api';
import { apiAvaliacoes } from '@/lib/api-avaliacoes';
import {
  LUGARES_DO_FILTRO,
  mesmoMotivo,
  NO_MAXIMO,
  NOME_DO_LUGAR,
  nomeDaAvaliacao,
  nomeDaLinha,
  NOTAS_DO_FILTRO,
  ondeEQuando,
  POR_VEZ,
  prazoDaLinha,
  quandoFoi,
  SEM_FILTRO,
  situacoesNaTela,
  TOM_DA_SITUACAO,
  type FiltrosDaLista,
  type LinhaDaAvaliacao,
  type MotivoQueSeRepete,
  type TelaDasAvaliacoes,
} from '@/lib/avaliacoes';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { GavetaComResposta } from './gaveta-com-resposta';
import { GavetaDoGoogle } from './gaveta-do-google';
import { GavetaDoMotivo } from './gaveta-do-motivo';
import { Faixas, NotaDaAvaliacao, NotaDeCadaLugar, OQuePede } from './quadros';

// DELIVERY › AVALIAÇÕES › TODOS OS LUGARES (fases RC1 e RC2; protótipo `mockups/regem-avaliacoes-e-clientes.html`): as do cardápio, do iFood e do
// Google numa lista só, com o prazo e o motivo de cada uma, e a resposta que a pessoa lê, muda e publica com o PIN. A situação, a contagem e a
// ordem vêm prontas do servidor.

const TITULO = 'avaliacoes-de-todos-titulo';
/** Outra pessoa responde noutro aparelho, e as rotinas trazem avaliações novas. */
const DE_NOVO_MS = 60_000;
/** O tempo de a pessoa terminar de digitar a busca. */
const DIGITANDO_MS = 300;

const COLUNAS: Coluna<LinhaDaAvaliacao>[] = [
  {
    titulo: 'Nota',
    celula: (a) => (
      <>
        <NotaDaAvaliacao nota={a.nota} />
        <span className={`block text-xs ${texto2}`}>{[NOME_DO_LUGAR[a.lugar], a.loja].filter(Boolean).join(' · ')}</span>
      </>
    ),
  },
  { titulo: 'O que o cliente escreveu', inteira: true, classe: 'min-w-56', celula: (a) => (a.texto ? <span className="line-clamp-3 break-words">{a.texto}</span> : <span className={texto2}>Só a nota</span>) },
  {
    titulo: 'Quando',
    celula: (a) => (
      <>
        <span className="whitespace-nowrap">{quandoFoi(a)}</span>
        {a.pedido && <span className={`block text-xs ${texto2}`}>Pedido {a.pedido}</span>}
      </>
    ),
  },
  { titulo: 'Motivo', celula: (a) => a.motivoNome },
  {
    titulo: 'Prazo',
    classe: 'min-w-28',
    celula: (a) => {
      const p = prazoDaLinha(a);
      return (
        <>
          <span className="block">{p.texto}</span>
          {p.sub && <span className={`block text-xs ${texto2}`}>{p.sub}</span>}
        </>
      );
    },
  },
  {
    titulo: 'Situação',
    celula: (a) => (
      <>
        <Selo tom={TOM_DA_SITUACAO[a.sit]} quebrar>
          {a.situacao}
        </Selo>
        {a.naoSaiu ? <span className="mt-1 block text-xs font-semibold">A resposta não saiu</span> : a.pronta && <span className={`mt-1 block text-xs ${texto2}`}>Resposta pronta</span>}
      </>
    ),
  },
];

type Lida = { t: TelaDasAvaliacoes; chave: string; base: string; limite: number };

/** A lista com os filtros de agora. O alto da tela não muda com o filtro: ele fica da última leitura enquanto a lista nova não chega. */
function useAvaliacoes(f: FiltrosDaLista, limite: number) {
  const chave = JSON.stringify([f.sit, f.lugar, f.nota, f.busca]);
  const base = JSON.stringify([f.lugar, f.nota, f.busca]);
  const [lida, setLida] = useState<Lida | null>(null);
  const [falha, setFalha] = useState('');
  const ler = useRef(soAMaisNova()).current;
  const pedido = useRef({ f, limite, chave, base });
  pedido.current = { f, limite, chave, base };

  const carregar = useCallback(() => {
    const p = pedido.current;
    void ler(
      async () => {
        const t = await apiAvaliacoes.tela(p.f, p.limite);
        if (!Array.isArray(t?.itens) || !t.contagem || !t.leituras) throw new Error('Não consegui ler as avaliações agora.');
        return t;
      },
      (t) => {
        setLida({ t, chave: p.chave, base: p.base, limite: p.limite });
        setFalha('');
      },
      (e) => {
        // Sem resposta, o que já estava na tela continua, com o aviso. A recusa ("esta loja não é sua") não deixa nada.
        if (!falhaDePassagem(e)) setLida(null);
        setFalha(handleApiError(e, 'Não consegui ler as avaliações agora.'));
      },
    );
  }, [ler]);
  useEffect(() => {
    setFalha('');
    carregar();
  }, [carregar, chave, limite]);
  useEffect(() => lerComAbaVisivel(carregar, DE_NOVO_MS), [carregar]);
  useEffect(() => () => ler.invalidar(), [ler]);

  return {
    t: lida?.t ?? null,
    /** As linhas da tela são as deste filtro? */
    daqui: lida?.chave === chave,
    /** A quantidade de cada situação depende do lugar, da nota e da busca, e não da situação escolhida. */
    contagemDaqui: lida?.base === base,
    lendoMais: !!lida && lida.limite !== limite && !falha,
    falha,
    carregar,
  };
}

type Aberta = { tipo: 'avaliacao'; id: string; nome: string } | { tipo: 'motivo'; m: MotivoQueSeRepete } | { tipo: 'google'; lojaId?: string } | null;

export function AvaliacoesDeTodos() {
  const id = useId();
  const [f, setF] = useState<FiltrosDaLista>(SEM_FILTRO);
  const [digitada, setDigitada] = useState('');
  const [limite, setLimite] = useState(POR_VEZ);
  const [aberta, setAberta] = useState<Aberta>(null);
  const [tentando, setTentando] = useState(false);
  const l = useAvaliacoes(f, limite);

  const filtrar = useCallback((muda: Partial<FiltrosDaLista>) => {
    setLimite(POR_VEZ);
    setF((antes) => ({ ...antes, ...muda }));
  }, []);
  useEffect(() => {
    const busca = digitada.trim();
    if (busca === f.busca) return;
    const relogio = setTimeout(() => filtrar({ busca }), DIGITANDO_MS);
    return () => clearTimeout(relogio);
  }, [digitada, f.busca, filtrar]);

  // O endereço que abre uma avaliação (um aviso), ou o Google de uma loja (a volta da página dele).
  useEffect(() => {
    const avaliacao = idDoEndereco('avaliacao');
    const google = idDoEndereco('google');
    if (avaliacao) setAberta({ tipo: 'avaliacao', id: avaliacao, nome: 'Avaliação' });
    else if (google) setAberta({ tipo: 'google', lojaId: google });
    if (avaliacao || google) window.history.replaceState(null, '', window.location.pathname);
  }, []);

  const { t } = l;
  const abrir = (a: LinhaDaAvaliacao) => setAberta({ tipo: 'avaliacao', id: a.id, nome: nomeDaAvaliacao(a) });
  const abrirPeloId = (avaliacao: string) => {
    const a = t && [...t.pedem, ...t.itens].find((x) => x.id === avaliacao);
    setAberta({ tipo: 'avaliacao', id: avaliacao, nome: a ? nomeDaAvaliacao(a) : 'Avaliação' });
  };
  const limpar = () => {
    setDigitada('');
    setLimite(POR_VEZ);
    setF(SEM_FILTRO);
  };

  async function lerDeNovo(lugar: 'ifood' | 'google') {
    if (tentando) return;
    setTentando(true);
    try {
      const { vaiLer } = await apiAvaliacoes.lerDeNovo(lugar);
      if (vaiLer) toast.success(`Vou ler o ${NOME_DO_LUGAR[lugar]} de novo. Leva alguns minutos.`);
      else toast.info(`O ${NOME_DO_LUGAR[lugar]} já voltou a responder.`);
      l.carregar();
    } catch (e) {
      toast.error(handleApiError(e, 'Não consegui pedir a leitura agora. Tente de novo.'));
    } finally {
      setTentando(false);
    }
  }

  if (!t)
    return (
      <section className="space-y-4" aria-labelledby={TITULO}>
        <TituloLista id={TITULO} titulo="As avaliações" total={0} mostrando={0} um="avaliação" varios="avaliações" semLeitura />
        {l.falha ? <Falhou msg={l.falha} tentar={l.carregar} /> : <Lendo />}
      </section>
    );

  const situacoes = situacoesNaTela(t.contagem, f.sit);
  const filtrando = !!(f.sit || f.lugar || f.nota || f.busca);
  const google = aberta?.tipo === 'google';
  return (
    <div className="space-y-5">
      <p className={`break-words text-sm ${texto2}`}>{ondeEQuando(t)}</p>
      <Faixas t={t} tentando={tentando} aoTentar={() => void lerDeNovo('ifood')} />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <OQuePede t={t} aoAbrir={abrirPeloId} aoVerMotivo={(m) => setAberta({ tipo: 'motivo', m })} />
        <NotaDeCadaLugar t={t} aoVerGoogle={() => setAberta({ tipo: 'google' })} />
      </div>

      <section className="space-y-4" aria-labelledby={TITULO}>
        <TituloLista id={TITULO} titulo="As avaliações" total={t.contagem.todas} mostrando={t.total} um="avaliação" varios="avaliações" semLeitura={!l.daqui} />
        {(l.contagemDaqui || !l.falha) && (
          <SituacoesContadas
            todas={{ rotulo: 'Todas', n: t.contagem.todas }}
            opcoes={situacoes}
            valor={situacoes.findIndex((s) => s.sit === f.sit)}
            aoMudar={(i) => filtrar({ sit: situacoes[i]?.sit ?? '' })}
          />
        )}
        <Filtros>
          <FiltroBusca id={`${id}-busca`} valor={digitada} aoMudar={(v) => setDigitada(v.slice(0, 60))} placeholder="Buscar no texto ou pelo pedido" />
          <FiltroSelect id={`${id}-lugar`} rotulo="Lugar" todos="Todos os lugares" opcoes={LUGARES_DO_FILTRO} valor={f.lugar} aoMudar={(v) => filtrar({ lugar: v as FiltrosDaLista['lugar'] })} />
          <FiltroSelect id={`${id}-nota`} rotulo="Nota" todos="Todas as notas" opcoes={NOTAS_DO_FILTRO} valor={f.nota} aoMudar={(v) => filtrar({ nota: v as FiltrosDaLista['nota'] })} />
        </Filtros>
        {l.falha && <Falhou msg={l.daqui ? `${l.falha} O que está aqui é da leitura de antes.` : l.falha} tentar={l.carregar} />}
        {l.daqui ? (
          t.itens.length > 0 ? (
            <>
              <ListaDados
                legenda="Avaliações, com o prazo e a situação de cada uma"
                linhas={t.itens}
                chave={(a) => a.id}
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
                <b className="block text-foreground">Nenhuma avaliação ainda</b>
                <span className="block">As notas chegam depois da entrega, pelo WhatsApp e pela página do pedido.</span>
              </span>
            </Vazio>
          )
        ) : (
          !l.falha && <Lendo />
        )}
      </section>

      {aberta?.tipo === 'avaliacao' && <GavetaComResposta key={aberta.id} id={aberta.id} nome={aberta.nome} voltarPara={TITULO} aoFechar={() => setAberta(null)} aoMudar={l.carregar} />}
      {aberta?.tipo === 'motivo' && (
        <GavetaDoMotivo
          m={t.motivos.find((m) => mesmoMotivo(m, aberta.m)) ?? aberta.m}
          voltarPara={TITULO}
          aoAbrir={abrirPeloId}
          aoFechar={() => setAberta(null)}
          aoDecidir={(diz) => {
            setAberta(null);
            toast.success(diz, 6000);
            l.carregar();
          }}
          aoMudar={(agora, recado) => {
            if (!agora) setAberta(null);
            toast.info(recado, 6000);
            l.carregar();
          }}
        />
      )}
      {google && (
        <GavetaDoGoogle
          google={t.leituras.google}
          hoje={t.hoje}
          pode={t.podeLigarGoogle}
          lojaInicial={aberta.lojaId}
          voltarPara={TITULO}
          aoFechar={() => setAberta(null)}
          aoMudar={l.carregar}
          aoLerDeNovo={() => void lerDeNovo('google')}
        />
      )}
    </div>
  );
}

const Lendo = () => (
  <div aria-busy="true">
    <p className="sr-only" role="status">
      Lendo as avaliações
    </p>
    <SkeletonList rows={5} />
  </div>
);
