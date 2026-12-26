'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { FolderOpen, Thermometer } from 'lucide-react';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { Faixa, Par, Pares } from '@/components/financeiro/contas/pecas';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { FiltroSelect, ListaDados, NomeComApoio, Selo, SituacoesContadas, TituloLista, texto2, type Acao, type Coluna } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { handleApiError } from '@/lib/api';
import { apiCozinha } from '@/lib/api-cozinha';
import { TOM_DA_SITUACAO, medirEquipamento, type AbaDaCozinha, type AlvoDeMedir, type EquipamentoNaTela, type Nomeado, type ResumoDaPlanilha } from '@/lib/cozinha';
import { semResposta, type EstadoDaFila } from '@/lib/fila-do-aparelho';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { cn } from '@/lib/utils';
import { DialogoMedir, type OQueFoiAnotado } from './dialogo-medir';
import { FaixaDaFila } from './fila-guardada';
import { grauGuardado, quandoFoi, useFilaDaCozinha } from './ganchos';
import { GavetaDaPlanilha, useBaixarPlanilha } from './gaveta-da-planilha';
import { GavetaDoEquipamento } from './gaveta-do-equipamento';
import { NaCozinhaAgora } from './na-cozinha-agora';
import { FaixaDaCozinha, type OndeSeMede } from './pecas';

// CHECKLIST & REGISTROS › COZINHA (protótipo `mockups/regem-seguranca-dos-alimentos.html`, a aba "Medidas da cozinha"; SA-1 a SA-7): o que
// está fora da faixa primeiro, a temperatura de cada equipamento com quem mediu, o que está na cozinha agora e a planilha do mês. Uma loja
// por vez. Desligada, a aba só diz o que a rotina faz, e a planilha do que já foi medido continua aqui.

const NAO_CARREGOU = 'Não consegui carregar as medidas agora.';
const FICAM_GUARDADAS = 'As medidas feitas sem conexão ficam guardadas neste aparelho e sobem sozinhas.';
/** Outra pessoa mede noutro aparelho: a lista se atualiza sozinha. */
const DE_NOVO_MS = 60_000;

type Estado =
  | { tipo: 'carregando' }
  | { tipo: 'erro'; msg: string }
  /** `loja`: a que foi pedida (vazio = a do alto da tela). `velha`: a releitura falhou, e o que está aqui é da leitura de antes. */
  | { tipo: 'pronto'; dados: AbaDaCozinha; loja: string; velha?: string };

export function SecaoDaCozinha() {
  const campoDaLoja = useId();
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [lojaId, setLojaId] = useState('');
  const [vez, setVez] = useState(0);
  const [situacao, setSituacao] = useState('todos');
  const [aberto, setAberto] = useState<Nomeado | null>(null);
  const [medindo, setMedindo] = useState<AlvoDeMedir | null>(null);
  const [planilha, setPlanilha] = useState(false);
  /** As lojas da última leitura boa: com uma leitura que falhou, ainda dá para trocar de loja. */
  const [lojas, setLojas] = useState<Nomeado[]>([]);
  const fila = useFilaDaCozinha();
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(
    () =>
      void ler(
        () => apiCozinha.aba(lojaId),
        (dados) => {
          setLojas(dados.lojas);
          setEstado({ tipo: 'pronto', dados, loja: lojaId });
        },
        (e) => {
          const msg = handleApiError(e, NAO_CARREGOU);
          // Sem resposta, a lista de antes continua, com o aviso. A recusa ("esta loja não é sua") não deixa nada na tela.
          setEstado((antes) => (antes.tipo === 'pronto' && antes.loja === lojaId && semResposta(e) ? { ...antes, velha: msg } : { tipo: 'erro', msg }));
        },
      ),
    [ler, lojaId],
  );
  // Relê ao abrir, ao trocar de loja, depois de cada anotação e quando uma medida guardada sobe.
  useEffect(() => carregar(), [carregar, vez, fila.subiram]);
  useEffect(() => lerComAbaVisivel(carregar, DE_NOVO_MS), [carregar]);
  useEffect(() => () => ler.invalidar(), [ler]);

  const mudou = () => setVez((n) => n + 1);
  function trocarDeLoja(id: string) {
    ler.invalidar();
    setLojaId(id);
    setEstado({ tipo: 'carregando' });
    setSituacao('todos');
    setAberto(null);
    setMedindo(null);
    setPlanilha(false);
  }

  const d = estado.tipo === 'pronto' ? estado.dados : null;
  const onde: OndeSeMede | null = d && { loja: d.loja, eu: d.eu, deNovoMinutos: d.deNovoMinutos };
  return (
    <section className="space-y-4" aria-label="Medidas da cozinha">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 max-w-full">
          {lojas.length > 1 ? (
            <FiltroSelect id={campoDaLoja} rotulo="Loja" opcoes={lojas.map((l) => ({ v: l.id, rotulo: l.nome }))} valor={lojaId || (d?.loja.id ?? '')} aoMudar={trocarDeLoja} />
          ) : (
            d && <p className={`break-words text-sm ${texto2}`}>{d.loja.nome}</p>
          )}
        </div>
        {d?.podeMudar && d.ligada && (
          <Link href={`/config/cozinha?loja=${encodeURIComponent(d.loja.id)}`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            Ajustes
          </Link>
        )}
      </div>

      <FaixaDaFila fila={fila} lojaId={d?.loja.id} />

      {estado.tipo === 'carregando' && (
        <div aria-busy="true">
          <p className="sr-only" role="status">
            Carregando as medidas
          </p>
          <SkeletonList rows={5} />
        </div>
      )}
      {estado.tipo === 'erro' && (
        <Card className="space-y-1 p-4">
          <Falhou msg={estado.msg} tentar={carregar} />
          <p className={`text-sm ${texto2}`}>{FICAM_GUARDADAS}</p>
        </Card>
      )}
      {estado.tipo === 'pronto' && estado.velha && (
        <Card className="space-y-1 p-4">
          <Falhou msg={`${estado.velha} A lista é a da leitura de antes.`} tentar={carregar} />
          <p className={`text-sm ${texto2}`}>{FICAM_GUARDADAS}</p>
        </Card>
      )}
      {d && onde && (
        <>
          {!d.ligada && <Desligada d={d} />}
          {d.faixa && <FaixaDaCozinha faixa={d.faixa} />}
          {d.aviso && (
            <Faixa tom="info">
              <span className="block">{d.aviso.texto}</span>
              <a href={d.aviso.endereco} target="_blank" rel="noopener noreferrer" className="font-semibold underline underline-offset-2">
                {`Abrir a ${d.aviso.norma}`}
              </a>
            </Faixa>
          )}
          {d.avisoDaRotina && <Faixa tom="aviso">{d.avisoDaRotina}</Faixa>}
          {d.equipamentos.length > 0 && <Equipamentos d={d} fila={fila} situacao={situacao} aoFiltrar={setSituacao} aoAbrir={(e) => setAberto({ id: e.id, nome: e.nome })} aoMedir={(e) => setMedindo(medirEquipamento(e))} />}
          <div className={cn('grid grid-cols-1 gap-4', d.naCozinha && d.planilha && 'lg:grid-cols-2')}>
            {d.naCozinha && <NaCozinhaAgora key={d.loja.id} d={d.naCozinha} onde={onde} fila={fila} podeMudar={d.podeMudar} aoMedir={setMedindo} aoMudar={mudou} />}
            {d.planilha && <CartaoDaPlanilha p={d.planilha} lojaId={d.loja.id} aoAbrir={() => setPlanilha(true)} />}
          </div>

          {aberto && (
            <GavetaDoEquipamento
              key={`gaveta-${aberto.id}`}
              id={aberto.id}
              nome={aberto.nome}
              onde={onde}
              fila={fila}
              vez={vez + fila.subiram}
              aoMedir={(e) => setMedindo(medirEquipamento(e))}
              aoMudar={mudou}
              aoFechar={() => setAberto(null)}
            />
          )}
          {planilha && d.planilha && <GavetaDaPlanilha lojaId={d.loja.id} titulo={d.planilha.titulo} vez={vez + fila.subiram} aoFechar={() => setPlanilha(false)} />}
          {medindo && (
            <DialogoMedir
              key={`medir-${medindo.id}`}
              alvo={medindo}
              onde={onde}
              aoFechar={() => setMedindo(null)}
              aoMudar={mudou}
              aoAnotar={(r: OQueFoiAnotado) => {
                // Saiu da faixa: a gaveta diz o que conferir. Sem conexão ela não abriria: o recado já disse a hora de medir de novo.
                if (r.fora && !r.guardada) setAberto({ id: r.alvo.id, nome: r.alvo.nome });
              }}
            />
          )}
        </>
      )}
    </section>
  );
}

function Desligada({ d }: { d: AbaDaCozinha }) {
  return (
    <EmptyState
      icon={<Thermometer className="h-6 w-6" aria-hidden="true" />}
      title="A rotina das medidas está desligada"
      description="Você escolhe os equipamentos e as horas, e quem está no turno mede. Até lá, continua a tarefa de hoje, que só marca feito ou não feito."
      action={
        d.podeMudar ? (
          <Link href={`/config/cozinha?loja=${encodeURIComponent(d.loja.id)}`} className={buttonVariants()}>
            Ligar a rotina
          </Link>
        ) : (
          <p className="text-sm">Quem liga é o gerente da loja ou o presidente.</p>
        )
      }
    />
  );
}

const TITULO = 'cozinha-equipamentos';

function Equipamentos({
  d,
  fila,
  situacao,
  aoFiltrar,
  aoAbrir,
  aoMedir,
}: {
  d: AbaDaCozinha;
  fila: EstadoDaFila;
  situacao: string;
  aoFiltrar: (s: string) => void;
  aoAbrir: (e: EquipamentoNaTela) => void;
  aoMedir: (e: EquipamentoNaTela) => void;
}) {
  // A situação escolhida pode ter ficado sem ninguém depois de uma medida: a lista volta a mostrar todos.
  const opcoes = d.situacoes.filter((s) => s.id !== 'todos');
  const qual = opcoes.findIndex((s) => s.id === situacao);
  const linhas = qual < 0 ? d.equipamentos : d.equipamentos.filter((e) => e.situacao === situacao);
  const guardada = (e: EquipamentoNaTela) => fila.itens.filter((m) => m.alvo === 'aparelho' && m.alvoId === e.id && !m.recusa).at(-1);
  const colunas: Coluna<EquipamentoNaTela>[] = [
    { titulo: 'Equipamento', celula: (e) => <NomeComApoio nome={e.nome} apoio={e.vezes} /> },
    { titulo: 'Tem de ficar', celula: (e) => e.temDeFicar },
    {
      titulo: 'Agora',
      celula: (e) => {
        const m = guardada(e);
        return (
          <>
            {e.grau && <b className="whitespace-nowrap font-mono">{e.grau}</b>}
            <span className={cn('block', e.grau && `text-xs ${texto2}`)}>{e.quem}</span>
            {m && (
              <span className="block text-xs font-semibold">
                {grauGuardado(m)}, guardada neste aparelho, {quandoFoi(m)}
              </span>
            )}
          </>
        );
      },
    },
    {
      titulo: 'Situação',
      celula: (e) => (
        <>
          <Selo tom={TOM_DA_SITUACAO[e.situacao]}>{e.rotulo}</Selo>
          <span className={`mt-0.5 block text-xs ${texto2}`}>{e.detalhe}</span>
        </>
      ),
    },
  ];
  const acoes = (e: EquipamentoNaTela): Acao<EquipamentoNaTela>[] => [
    ...(e.situacao === 'fora' || e.situacao === 'faltou' || e.situacao === 'agora' ? [{ rotulo: 'Anotar', icone: Thermometer, aoClicar: aoMedir, tom: 'primaria' as const }] : []),
    { rotulo: 'Abrir', icone: FolderOpen, aoClicar: aoAbrir },
  ];
  return (
    <div className="space-y-3">
      <TituloLista id={TITULO} titulo="Equipamentos" total={d.equipamentos.length} mostrando={linhas.length} um="equipamento" varios="equipamentos" />
      <SituacoesContadas
        todas={{ rotulo: 'Todos', n: d.equipamentos.length }}
        opcoes={opcoes.map((s) => ({ rotulo: s.nome, n: s.quantos, ...(s.id === 'fora' ? { tom: 'critico' as const } : s.id === 'faltou' ? { tom: 'aviso' as const } : {}) }))}
        valor={qual}
        aoMudar={(i) => aoFiltrar(i < 0 ? 'todos' : opcoes[i].id)}
      />
      <ListaDados legenda="A temperatura de cada equipamento hoje" linhas={linhas} chave={(e) => e.id} nome={(e) => e.nome} colunas={colunas} acoes={acoes} />
    </div>
  );
}

const vezes = (n: number): string => `${n} ${n === 1 ? 'vez' : 'vezes'}`;

function CartaoDaPlanilha({ p, lojaId, aoAbrir }: { p: ResumoDaPlanilha; lojaId: string; aoAbrir: () => void }) {
  const pdf = useBaixarPlanilha();
  return (
    <Card className="min-w-0 space-y-3 p-4">
      <h2 className="break-words font-display text-base font-bold">{p.titulo}</h2>
      <Pares>
        <Par rotulo="Era para medir">{vezes(p.pedidas)}</Par>
        <Par rotulo="Foi medido">{vezes(p.feitas)}</Par>
        <Par rotulo="Em branco">{p.emBranco}</Par>
        <Par rotulo="Fora da faixa">{p.foraDaFaixa}</Par>
        <Par rotulo="Fica guardada">
          {p.guardar.tempo}
          <span className={`block text-xs ${texto2}`}>{p.guardar.regra}</span>
        </Par>
      </Pares>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" onClick={aoAbrir}>
          Ver os brancos e o que saiu
        </Button>
        <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" disabled={pdf.baixando} onClick={() => void pdf.baixar(lojaId, p.mes)}>
          {pdf.baixando ? 'Baixando…' : 'Baixar a planilha'}
        </Button>
      </div>
    </Card>
  );
}
