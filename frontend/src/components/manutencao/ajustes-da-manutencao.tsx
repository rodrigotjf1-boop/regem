'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';
import { EscolherDoCadastro } from '@/components/cozinha/escolher-do-cadastro';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { ajusteDaConta, daLoja, FaltaDaNuvem, gruposDaNuvem, useAjustesDaNuvem, type LeituraDosAjustes } from '@/components/manutencao-nuvem/ajustes-da-nuvem';
import { Ajustes, alterados, type GrupoDeAjustes, type Valores } from '@/components/ui/ajustes';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { dataBr, texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { valoresDepoisDeSalvar } from '@/lib/ajustes-depois-de-salvar';
import { ApiError, handleApiError } from '@/lib/api';
import { apiManutencao } from '@/lib/api-manutencao';
import { apiManutencaoNuvem } from '@/lib/api-manutencao-nuvem';
import { corpoDosAjustes, dosCampos, lerLista, nosCampos, type AjustesNaTela } from '@/lib/manutencao';
import { corpoDosAjustesDaNuvem, dosCamposDaNuvem, nosCamposDaNuvem, soOsCampos } from '@/lib/manutencao-nuvem';
import { toast } from '@/lib/toast';
import { Carregando, useTela } from './pecas';

// CONFIGURAÇÕES › MANUTENÇÃO (protótipo `mockups/regem-manutencao-preventiva.html`, a aba "Ajustes"), só do presidente e uma loja por vez: o
// lembrete, a folga da equipe, o que fazer quando o prazo não está dando, quem vê quanto custou e as tarefas de todo dia que a agenda mostra. Os
// que são só da nuvem (a conta, os orçamentos e a queda de luz) entram na mesma lista, e cada lado se salva no lugar dele.

const ID = 'manutencao-ajustes';

export function AjustesDaManutencao() {
  const campoDaLoja = useId();
  const [lojaId, setLojaId] = useState('');
  const [vez, setVez] = useState(0);
  const [pendentes, setPendentes] = useState(0);
  const { l, carregar, aceitar } = useTela(() => apiManutencao.ajustes(lojaId || null), vez, 'Não consegui ler os ajustes da manutenção agora.');
  const nuvem = useAjustesDaNuvem(lojaId, vez);
  const lido = l.tipo === 'ok' ? l.v : null;
  const d = lido && (!lojaId || lido.loja.id === lojaId) ? lido : null;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 max-w-full">
          {lido && lido.lojas.length > 1 ? (
            <div className="space-y-1">
              <Label htmlFor={campoDaLoja}>Loja</Label>
              <Select
                id={campoDaLoja}
                value={lojaId || lido.loja.id}
                disabled={pendentes > 0}
                onChange={(e) => {
                  setLojaId(e.target.value);
                  setVez((v) => v + 1);
                }}
              >
                {lido.lojas.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.nome}
                  </option>
                ))}
              </Select>
              {pendentes > 0 && <p className={`text-xs ${texto2}`}>Para trocar de loja, resolva antes as alterações que estão na barra do pé da tela.</p>}
            </div>
          ) : (
            d && <p className={`break-words text-sm ${texto2}`}>{d.loja.nome}</p>
          )}
        </div>
        <Link href="/manutencao?parte=agenda" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
          Ver a agenda
        </Link>
      </div>
      {l.tipo === 'erro' || (lido && !d && l.tipo === 'ok' && l.velha) ? (
        <Card className="p-4">
          <Falhou msg={l.tipo === 'erro' ? l.msg : l.velha!} tentar={carregar} />
        </Card>
      ) : (
        !d && <Carregando texto="Carregando os ajustes…" linhas={6} />
      )}
      {d && <DaLoja key={d.loja.id} d={d} nuvem={nuvem} aoMudar={aceitar} aoReler={carregar} aoMudarPendentes={setPendentes} />}
    </div>
  );
}

interface DaTela {
  d: AjustesNaTela;
  nuvem: LeituraDosAjustes;
  aoMudar: (d: AjustesNaTela) => void;
  aoReler: () => void;
  aoMudarPendentes: (n: number) => void;
}
function DaLoja({ d, nuvem, aoMudar, aoReler, aoMudarPendentes }: DaTela) {
  const { ajustes, opcoes } = d;
  const n = daLoja(nuvem, d.loja.id);
  const salvos: Valores = { ...nosCampos(ajustes), ...(n ? nosCamposDaNuvem(n.ajustes) : {}) };
  const [mexidos, setValores] = useState<Valores>(salvos);
  // Os da nuvem chegam depois: até a pessoa mexer, vale o que está gravado.
  const valores: Valores = { ...salvos, ...mexidos };
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [escolhendo, setEscolhendo] = useState(false);

  // Outra pessoa mudou os ajustes, e a tela releu: o que esta pessoa mexeu e ainda não salvou fica.
  const antes = useRef(salvos);
  const gravados = JSON.stringify(salvos);
  useEffect(() => {
    const [de, agora] = [antes.current, JSON.parse(gravados) as Valores];
    antes.current = agora;
    setValores((v) => valoresDepoisDeSalvar(de, v, agora));
  }, [gravados]);

  const mudar = (chave: string, valor: Valores[string]) => {
    setErro('');
    setValores((v) => ({ ...v, [chave]: valor }));
  };
  const grupos: GrupoDeAjustes[] = [
    {
      titulo: 'A agenda',
      itens: [
        {
          id: 'lembrar',
          rotulo: 'Lembrar da manutenção de cada aparelho',
          ajuda: 'O Mister avisa você e o gerente da loja quando chega a hora e se atrasar, e a equipe vê em Tarefas. Nasce desligado.',
          palavras: 'aviso avisar mister lembrete',
          tipo: 'chave',
          ...(d.temDoQueLembrar || ajustes.lembrar ? {} : { travado: 'Ligue depois de cadastrar o primeiro aparelho.' }),
        },
        {
          id: 'folgaEquipe',
          rotulo: 'Avisar a equipe antes',
          ajuda: 'Para o que a própria loja faz, como o degelo.',
          palavras: 'dias folga',
          tipo: 'selecao',
          opcoes: opcoes.folgas.map((o) => ({ v: String(o.dias), rotulo: o.nome })),
        },
        {
          id: 'prazoCurto',
          rotulo: 'Quando o prazo não estiver dando',
          ajuda: 'Entupiu ou quebrou antes da hora por duas vezes.',
          tipo: 'selecao',
          opcoes: opcoes.prazoCurto.map((o) => ({ v: o.id, rotulo: o.nome })),
        },
      ],
    },
    {
      titulo: 'Quanto custou',
      itens: [
        ...(n ? [ajusteDaConta(n)] : []),
        {
          id: 'gerenteVeValor',
          rotulo: 'O gerente vê quanto custou',
          ajuda: 'Sem isso, ele vê a agenda e os pedidos, sem os valores. Vale para o gerente que já vê valores em R$ no perfil dele.',
          palavras: 'valores reais dinheiro',
          tipo: 'chave',
        },
      ],
    },
    ...(n ? gruposDaNuvem(n) : []),
    {
      titulo: 'Todo dia',
      itens: [
        {
          id: 'tarefas',
          rotulo: 'As tarefas de todo dia que a agenda mostra',
          ajuda: 'O filtro da coifa, a borracha da porta. Quem faz continua marcando em Tarefas: a agenda só mostra se foi feito.',
          palavras: 'checklist rotina filtro calha',
          tipo: 'livre',
          largo: true,
          desenhar: (v) => <TarefasEscolhidas nomes={lerLista(v)} aoMudar={(nomes) => mudar('tarefas', JSON.stringify(nomes))} aoEscolher={() => setEscolhendo(true)} />,
        },
      ],
    },
  ];

  const pendentes = alterados(grupos, valores, salvos).length;
  useEffect(() => {
    aoMudarPendentes(pendentes);
    return () => aoMudarPendentes(0);
  }, [pendentes, aoMudarPendentes]);

  const noTitulo = () => document.getElementById(`${ID}-titulo`)?.focus();
  function descartar() {
    setValores(salvos);
    setErro('');
    noTitulo();
  }
  async function salvar() {
    if (salvando) return;
    const enviados = valores;
    const corpo = corpoDosAjustes(d.loja.id, ajustes, dosCampos(ajustes.versao, enviados));
    const corpoDaNuvem = n && corpoDosAjustesDaNuvem(d.loja.id, n.ajustes, dosCamposDaNuvem(n.ajustes.versao, enviados));
    if (!corpo && !corpoDaNuvem) return descartar();
    const foco = document.activeElement;
    setSalvando(true);
    setErro('');
    /** O que a pessoa mexeu enquanto salvava continua na tela, como alteração ainda não salva; o outro lado não muda. */
    const gravou = (gravado: Valores) => {
      const campos = Object.keys(gravado);
      antes.current = { ...antes.current, ...gravado };
      setValores((v) => ({ ...v, ...valoresDepoisDeSalvar(soOsCampos(enviados, campos), soOsCampos(v, campos), gravado) }));
    };
    const falhas: string[] = [];
    let salvou = false;
    const tentar = async (mandar: () => Promise<void>, relerEste: () => void) => {
      try {
        await mandar();
        salvou = true;
      } catch (e) {
        const mudaram = e instanceof ApiError && e.code === 'AJUSTES_MUDARAM';
        falhas.push(mudaram ? 'alguém mudou os ajustes enquanto você estava aqui. O que você mexeu continua na tela: confira e salve de novo.' : handleApiError(e, 'tente de novo.'));
        if (mudaram) relerEste();
      }
    };
    if (corpo)
      await tentar(async () => {
        const novo = await apiManutencao.mudarAjustes(corpo);
        gravou(nosCampos(novo.ajustes));
        aoMudar(novo);
      }, aoReler);
    if (corpoDaNuvem)
      await tentar(async () => {
        const novo = await apiManutencaoNuvem.mudarAjustes(corpoDaNuvem);
        gravou(nosCamposDaNuvem(novo.ajustes));
        nuvem.aceitar(novo);
      }, nuvem.carregar);
    setSalvando(false);
    if (falhas.length) return setErro(`${salvou ? 'uma parte foi salva, e a que ainda está na barra não: ' : ''}${[...new Set(falhas)].join(' ')}`);
    toast.success(corpo?.lembrar === true ? 'Lembrete ligado para esta loja.' : corpo?.lembrar === false ? 'Lembrete desligado. A agenda continua.' : 'Ajustes salvos.');
    if (document.activeElement === foco || document.activeElement === document.body) noTitulo();
  }
  const mudado = [d.mudado, n?.mudado ?? null].filter((m) => m !== null).sort((a, b) => `${b.dia} ${b.hora}`.localeCompare(`${a.dia} ${a.hora}`))[0];

  return (
    <>
      <Ajustes id={ID} titulo="Ajustes" grupos={grupos} valores={valores} salvos={salvos} aoMudar={mudar} aoSalvar={() => void salvar()} aoDescartar={descartar} salvando={salvando} erro={erro} />
      <FaltaDaNuvem n={nuvem} lojaId={d.loja.id} />
      {mudado && <p className={`break-words text-xs ${texto2}`}>{`Última mudança dos ajustes: ${mudado.por ? `${mudado.por}, ` : ''}${dataBr(mudado.dia)}, às ${mudado.hora}.`}</p>}
      {escolhendo && (
        <EscolherDoCadastro
          procurar={async (busca) => {
            const r = await apiManutencao.procurar({ lojaId: d.loja.id, busca });
            return { ...r, itens: r.itens.map((t) => ({ ...t, ...comId(t.nome) })) };
          }}
          vazio="Nenhuma tarefa apareceu nesta loja nos últimos dias."
          maximo={opcoes.tarefasAte}
          feminino
          titulo="As tarefas de todo dia"
          rotulo="Tarefa"
          lojaId={d.loja.id}
          marcados={lerLista(valores.tarefas).map(comId)}
          aoFechar={() => setEscolhendo(false)}
          aoEscolher={(x) => mudar('tarefas', JSON.stringify(x.map((t) => t.nome)))}
        />
      )}
    </>
  );
}

/** A tarefa nasce de novo a cada dia: o que se repete é o nome, com letra maiúscula ou não. */
const comId = (nome: string) => ({ id: nome.trim().toLocaleLowerCase('pt-BR'), nome });

function TarefasEscolhidas({ nomes, aoMudar, aoEscolher }: { nomes: string[]; aoMudar: (nomes: string[]) => void; aoEscolher: () => void }) {
  return (
    <div className="space-y-2">
      {nomes.length ? (
        <ul className="flex flex-wrap gap-2">
          {nomes.map((nome) => (
            <li key={nome} className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-md border border-input bg-card pl-3 text-sm">
              <span className="min-w-0 break-words py-1.5">{nome}</span>
              <Button type="button" variant="ghost" size="icon" className="h-10 w-10 flex-none" aria-label={`Tirar: ${nome}`} onClick={() => aoMudar(nomes.filter((x) => x !== nome))}>
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm">Nenhuma escolhida: o quadro &quot;Todo dia&quot; não aparece na agenda.</p>
      )}
      <Button type="button" variant="outline" size="sm" onClick={aoEscolher}>
        Escolher as tarefas
      </Button>
    </div>
  );
}
