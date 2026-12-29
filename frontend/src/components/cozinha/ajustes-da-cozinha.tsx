'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { Archive, Pencil, Plus, RotateCcw, X } from 'lucide-react';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { EscolherFuncoes } from '@/components/seguranca-alimentos/escolher-funcoes';
import { BOTAO_DAS_FUNCOES, camposDaPeca, corpoDaPeca, gruposDaPeca, problemaDoEndereco, useAjustesDaPeca } from '@/components/seguranca-alimentos/nos-ajustes';
import { Ajustes, alterados, type Ajuste, type GrupoDeAjustes, type Valores } from '@/components/ui/ajustes';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ListaDados, NomeComApoio, TituloLista, Vazio, dataBr, texto2, type Acao, type Coluna } from '@/components/ui/lista';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SkeletonList } from '@/components/ui/skeleton';
import { ApiError, handleApiError } from '@/lib/api';
import { apiCozinha } from '@/lib/api-cozinha';
import { apiEquipe } from '@/lib/api-seguranca-alimentos';
import {
  corpoDosAjustes,
  dosCampos,
  horasDitas,
  juntarCampos,
  lerLista,
  mesmasHoras,
  nomeDoEscolhido,
  nosCampos,
  problemaDasHoras,
  type AjustesNaTela,
  type EquipamentoNoCadastro,
  type Nomeado,
} from '@/lib/cozinha';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { CamposDeHora } from './campos-de-hora';
import { EscolherDoCadastro, type Escolhido } from './escolher-do-cadastro';
import { GavetaDoCadastro } from './gaveta-do-cadastro';
import { RegraComFonte, soParaLer } from './pecas';

// CONFIGURAÇÕES › COZINHA E ALIMENTOS (protótipo `mockups/regem-seguranca-dos-alimentos.html`, a aba "Ajustes"; SA-2, SA-3, SA-5, SA-7 e
// SA-9): os equipamentos que a equipe mede e, no modelo de Configurações, a rotina, as faixas, o aviso da etiqueta, a frase do pacote e o
// tempo de guardar. Uma loja por vez. O equipamento é gravado na hora, na gaveta; os ajustes, na barra do que ainda não foi salvo, e só o
// que mudou vai ao servidor (V16).

const ID = 'cozinha-ajustes';
const TITULO_DOS_EQUIPAMENTOS = 'cozinha-cadastro';
/** O que a loja pode ter medido por dia em cada geladeira, no máximo. */
const HORAS_DO_FRIO = 6;

type Estado = { tipo: 'lendo' } | { tipo: 'erro'; msg: string } | { tipo: 'pronto'; d: AjustesNaTela };

export function AjustesDaCozinha({ lojaInicial }: { lojaInicial: string }) {
  const campoDaLoja = useId();
  const [lojaId, setLojaId] = useState(lojaInicial);
  const [lojas, setLojas] = useState<Nomeado[]>([]);
  const [estado, setEstado] = useState<Estado>({ tipo: 'lendo' });
  const [pendentes, setPendentes] = useState(0);
  const ler = useRef(soAMaisNova()).current;
  const jaLi = useRef(false);
  const carregar = useCallback(
    () =>
      void ler(
        () => apiCozinha.ajustes(lojaId),
        (d) => {
          jaLi.current = true;
          setLojas(d.lojas);
          setEstado({ tipo: 'pronto', d });
        },
        (e) => {
          const msg = handleApiError(e, 'Não consegui ler os ajustes da cozinha agora.');
          // A releitura que falha não apaga o que a pessoa está mudando.
          if (jaLi.current) toast.error(msg, 9000);
          else setEstado({ tipo: 'erro', msg });
        },
      ),
    [ler, lojaId],
  );
  useEffect(() => {
    jaLi.current = false;
    setEstado({ tipo: 'lendo' });
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);
  const d = estado.tipo === 'pronto' ? estado.d : null;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 max-w-full">
          {lojas.length > 1 ? (
            <div className="space-y-1">
              <Label htmlFor={campoDaLoja}>Loja</Label>
              <Select id={campoDaLoja} value={lojaId || (d?.loja.id ?? '')} disabled={pendentes > 0} onChange={(e) => setLojaId(e.target.value)}>
                {lojas.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.nome}
                  </option>
                ))}
              </Select>
              {pendentes > 0 && <p className={`text-xs ${texto2}`}>Para trocar de loja, resolva antes as alterações que estão na barra do pé da tela.</p>}
            </div>
          ) : (
            d && <p className={`break-words text-sm ${texto2}`}>{d.loja.nome}</p>
          )}
        </div>
        <Link href="/docs?aba=cozinha" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
          Ver as medidas
        </Link>
      </div>
      {estado.tipo === 'lendo' && (
        <div aria-busy="true">
          <p className="sr-only" role="status">
            Carregando os ajustes
          </p>
          <SkeletonList rows={6} />
        </div>
      )}
      {estado.tipo === 'erro' && (
        <Card className="p-4">
          <Falhou msg={estado.msg} tentar={carregar} />
        </Card>
      )}
      {d && <DaLoja key={d.loja.id} d={d} aoMudar={(novo) => setEstado({ tipo: 'pronto', d: novo })} aoReler={carregar} aoMudarPendentes={setPendentes} />}
    </div>
  );
}

function DaLoja({ d, aoMudar, aoReler, aoMudarPendentes }: { d: AjustesNaTela; aoMudar: (d: AjustesNaTela) => void; aoReler: () => void; aoMudarPendentes: (n: number) => void }) {
  return (
    <>
      {d.aviso && (
        <Faixa tom="info">
          <span className="block">{d.aviso.texto}</span>
          <a href={d.aviso.endereco} target="_blank" rel="noopener noreferrer" className="font-semibold underline underline-offset-2">
            {`Abrir a ${d.aviso.norma}`}
          </a>
        </Faixa>
      )}
      <Equipamentos d={d} aoMudar={aoMudar} aoReler={aoReler} />
      <Rotina d={d} aoMudar={aoMudar} aoReler={aoReler} aoMudarPendentes={aoMudarPendentes} />
    </>
  );
}

// ───────────────────────────────────────────── os equipamentos ───────────────────────

function Equipamentos({ d, aoMudar, aoReler }: { d: AjustesNaTela; aoMudar: (d: AjustesNaTela) => void; aoReler: () => void }) {
  const [aberto, setAberto] = useState<EquipamentoNoCadastro | 'novo' | null>(null);
  const [mudando, setMudando] = useState<string | null>(null);
  const emUso = d.equipamentos.filter((e) => e.emUso);
  const linhas = [...emUso, ...d.equipamentos.filter((e) => !e.emUso)];

  async function usar(e: EquipamentoNoCadastro) {
    if (mudando) return;
    setMudando(e.id);
    try {
      aoMudar(await apiCozinha.mudarEquipamento(e.id, { versao: e.versao, emUso: !e.emUso }));
      toast.success(e.emUso ? `${e.nome}: fora de uso. As medidas dele continuam na planilha.` : `${e.nome}: em uso.`);
    } catch (x) {
      toast.error(handleApiError(x, 'Não consegui mudar o equipamento agora. Tente de novo.'), 9000);
      if (x instanceof ApiError && x.status >= 400 && x.status < 500) aoReler();
    } finally {
      setMudando(null);
    }
  }

  const colunas: Coluna<EquipamentoNoCadastro>[] = [
    { titulo: 'Equipamento', celula: (e) => <NomeComApoio nome={e.nome} apoio={e.nomeDoTipo} /> },
    { titulo: 'Tem de ficar', celula: (e) => e.temDeFicar },
    { titulo: 'Horas de medir', celula: (e) => (e.horas.length ? <span className="font-mono">{horasDitas(e.horas)}</span> : 'Nenhuma') },
  ];
  const acoes = (e: EquipamentoNoCadastro): Acao<EquipamentoNoCadastro>[] => {
    const ocupada = () => mudando !== null;
    return e.emUso
      ? [
          { rotulo: 'Mudar', icone: Pencil, aoClicar: setAberto, ocupada },
          { rotulo: 'Tirar de uso', icone: Archive, aoClicar: (x) => void usar(x), ocupada },
        ]
      : [{ rotulo: 'Voltar a usar', icone: RotateCcw, aoClicar: (x) => void usar(x), ocupada }];
  };
  return (
    <section className="space-y-3" aria-labelledby={TITULO_DOS_EQUIPAMENTOS}>
      <TituloLista id={TITULO_DOS_EQUIPAMENTOS} titulo="Equipamentos" total={emUso.length} mostrando={emUso.length} um="equipamento em uso" varios="equipamentos em uso">
        <Button type="button" onClick={() => setAberto('novo')}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          Incluir equipamento
        </Button>
      </TituloLista>
      {linhas.length ? (
        <ListaDados
          legenda="Os equipamentos que a equipe mede"
          linhas={linhas}
          chave={(e) => e.id}
          nome={(e) => e.nome}
          colunas={colunas}
          acoes={acoes}
          {...(linhas.length > emUso.length ? { grupoDe: (e: EquipamentoNoCadastro) => (e.emUso ? 'Em uso' : 'Fora de uso') } : {})}
        />
      ) : (
        <Vazio>Nenhum equipamento ainda. Inclua as geladeiras, os freezers e os balcões que a equipe vai medir.</Vazio>
      )}
      {aberto && <GavetaDoCadastro e={aberto === 'novo' ? null : aberto} d={d} aoSalvar={aoMudar} aoReler={aoReler} aoFechar={() => setAberto(null)} />}
    </section>
  );
}

// ───────────────────────────────────────────── a rotina, as faixas e o que se guarda ──────────────


function Rotina({ d, aoMudar, aoReler, aoMudarPendentes }: { d: AjustesNaTela; aoMudar: (d: AjustesNaTela) => void; aoReler: () => void; aoMudarPendentes: (n: number) => void }) {
  const { ajustes, opcoes } = d;
  // A equipe, os recolhidos e o "passei mal" são gravados à parte: com a peça desligada, os grupos deles não existem.
  const peca = useAjustesDaPeca(d.loja.id);
  const [funcoes, setFuncoes] = useState(false);
  const salvos: Valores = { ...nosCampos(ajustes), ...camposDaPeca(peca.a) };
  const [naTela, setValores] = useState<Valores>(salvos);
  // Os da peça chegam depois: até entrarem na tela, valem os gravados, e nada aparece como mexido.
  const valores: Valores = { ...salvos, ...naTela };
  const [outrasHoras, setOutrasHoras] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [escolhendo, setEscolhendo] = useState<'produto' | 'insumo' | null>(null);
  /** Os nomes do que foi escolhido nesta tela e ainda não foi salvo. */
  const [escolhidos, setEscolhidos] = useState<Escolhido[]>([]);

  // Um equipamento salvo na gaveta traz os ajustes de novo: o que a pessoa mexeu e não salvou fica.
  const antes = useRef(salvos);
  const gravados = JSON.stringify(salvos);
  useEffect(() => {
    const agora = JSON.parse(gravados) as Valores;
    const de = antes.current;
    antes.current = agora;
    setValores((v) => juntarCampos(v, de, agora));
  }, [gravados]);

  const horas = lerLista(valores.horasFrio);
  const mexeuNasHoras = !mesmasHoras(horas, ajustes.horasFrio);
  const vaiLigar = valores.ligada === true && !ajustes.ligada;
  const problema = problemaDasHoras(horas, mexeuNasHoras || vaiLigar ? opcoes.minimoDeVezes : null);
  const problemaDoCurso = problemaDoEndereco(valores);
  const temEquipamento = d.equipamentos.some((e) => e.emUso);
  const daGeladeira = opcoes.geladeira.find((o) => (o.valor === null ? '' : String(o.valor)) === valores.frioMax);
  const nomeDo = (id: string) => nomeDoEscolhido(id, escolhidos, d.oleo.produtos, 'Produto fora do cardápio');
  const nomeDoOleo = (id: string) => nomeDoEscolhido(id, escolhidos, d.oleo.insumo ? [d.oleo.insumo] : [], 'O óleo escolhido saiu do estoque');
  const mudar = (chave: string, valor: Valores[string]) => {
    setErro('');
    setValores((v) => ({ ...v, [chave]: valor }));
  };

  const grupos: GrupoDeAjustes[] = [
    {
      titulo: 'A rotina das medidas',
      itens: [
        {
          id: 'ligada',
          rotulo: 'Pedir as medidas',
          ajuda: 'Desligado, continua a tarefa de hoje, que só marca feito ou não feito.',
          tipo: 'chave',
          ...(temEquipamento || ajustes.ligada ? {} : { travado: 'Inclua um equipamento para poder ligar.' }),
        },
        {
          id: 'horasFrio',
          rotulo: 'Geladeira e freezer',
          ajuda: opcoes.minimoDeVezes
            ? `A regra de São Paulo pede pelo menos ${opcoes.minimoDeVezes} medidas por dia.`
            : opcoes.minimoQueVem
              ? `Em São Paulo, a partir de ${dataBr(opcoes.minimoQueVem.desde)}, são no mínimo ${opcoes.minimoQueVem.vezes}.`
              : 'As horas valem para as geladeiras e os freezers que não têm as próprias.',
          palavras: 'horas vezes por dia câmara fria',
          tipo: 'livre',
          desenhar: () => (
            <HorasDaLoja
              horas={horas}
              opcoes={opcoes.vezes}
              minimo={opcoes.minimoDeVezes}
              outras={outrasHoras}
              aoMudar={(h, outras) => {
                setOutrasHoras(outras);
                mudar('horasFrio', JSON.stringify(h));
              }}
            />
          ),
        },
        {
          id: 'expostoMinutos',
          rotulo: 'Comida exposta no balcão',
          ajuda: 'Do começo ao fim do serviço de cada balcão.',
          palavras: 'estufa quente frio',
          tipo: 'selecao',
          opcoes: [{ v: '60', rotulo: 'A cada hora' }, { v: '120', rotulo: 'A cada 2 horas' }],
        },
        {
          id: 'deNovoMinutos',
          rotulo: 'Saiu da faixa, pedir de novo em',
          ajuda: 'Conta a partir da medida que ficou fora.',
          tipo: 'selecao',
          opcoes: [{ v: '15', rotulo: '15 minutos' }, { v: '30', rotulo: '30 minutos' }, { v: '60', rotulo: '1 hora' }],
        },
        soParaLer('branco', 'Medida que ninguém fez', 'Fica em branco', 'Vale para todos, também para o presidente.'),
      ],
    },
    {
      titulo: 'As faixas',
      itens: [
        {
          id: 'frioMax',
          rotulo: 'Geladeira',
          ajuda: daGeladeira?.nota ? `${daGeladeira.nota}.` : 'Mais apertada do que a regra pede.',
          palavras: 'temperatura pescado câmara fria',
          tipo: 'selecao',
          opcoes: [
            ...opcoes.geladeira.map((o) => ({ v: o.valor === null ? '' : String(o.valor), rotulo: o.valor !== null && o.nota ? `${o.nome}, ${o.nota.charAt(0).toLowerCase()}${o.nota.slice(1)}` : o.nome })),
            // A que foi gravada antes de a regra mudar continua à vista até alguém escolher outra.
            ...(ajustes.frioMax !== null && !opcoes.geladeira.some((o) => o.valor === ajustes.frioMax) ? [{ v: String(ajustes.frioMax), rotulo: `Até ${String(ajustes.frioMax).replace('.', ',')} °C` }] : []),
          ],
        },
        soParaLer('frouxa', 'Faixa mais frouxa do que a regra', 'Não aceita', 'Você pode apertar, e não afrouxar.'),
      ],
    },
    {
      titulo: 'O óleo da fritadeira',
      itens: [
        {
          id: 'oleoProdutos',
          rotulo: 'O que vai na fritadeira',
          ajuda: 'Conto as porções vendidas desde a última troca. Marque também os combos que levam fritura.',
          palavras: 'fritura batata porções troca',
          tipo: 'livre',
          largo: true,
          desenhar: (v) => {
            const ids = lerLista(v);
            return (
              <div className="space-y-2">
                {ids.length ? (
                  <ul className="flex flex-wrap gap-2">
                    {ids.map((id) => (
                      <li key={id} className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-md border border-input bg-card pl-3 text-sm">
                        <span className="min-w-0 break-words py-1.5">{nomeDo(id)}</span>
                        <Button type="button" variant="ghost" size="icon" className="h-10 w-10 flex-none" aria-label={`Tirar: ${nomeDo(id)}`} onClick={() => mudar('oleoProdutos', JSON.stringify(ids.filter((x) => x !== id)))}>
                          <X className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm">Nenhum escolhido: o óleo não aparece na aba Cozinha.</p>
                )}
                <Button type="button" variant="outline" size="sm" onClick={() => setEscolhendo('produto')}>
                  Escolher os produtos
                </Button>
              </div>
            );
          },
        },
        {
          id: 'oleoInsumoId',
          rotulo: 'O óleo no estoque',
          ajuda: 'Na troca, quem anota pode dizer quanto entrou, e o estoque baixa.',
          palavras: 'insumo',
          tipo: 'livre',
          desenhar: (v) => (
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1 basis-40 break-words text-sm font-semibold">
                {v ? nomeDoOleo(String(v)) : 'Nenhum: a troca não mexe no estoque'}
              </span>
              <span className="flex gap-2">
                <Button type="button" variant="outline" size="sm" aria-label={v ? 'Trocar o óleo do estoque' : 'Escolher o óleo do estoque'} onClick={() => setEscolhendo('insumo')}>
                  {v ? 'Trocar' : 'Escolher'}
                </Button>
                {v && (
                  <Button type="button" variant="outline" size="sm" aria-label="Tirar o óleo do estoque" onClick={() => mudar('oleoInsumoId', '')}>
                    Tirar
                  </Button>
                )}
              </span>
            </div>
          ),
        },
      ],
    },
    // Só onde a regra do estado pede a amostra, ou vai pedir.
    ...(opcoes.amostra
      ? [
          {
            titulo: 'A amostra do almoço',
            itens: [{ id: 'amostra', rotulo: 'A loja serve por quilo, self-service ou bufê', ajuda: 'Ligado, a aba Cozinha guarda as amostras, com a etiqueta e o dia de descartar.', tipo: 'chave' as const }],
            depois: <RegraComFonte regra={opcoes.amostra} />,
          },
        ]
      : []),
    ...(opcoes.pacote ? [grupoDoPacote(opcoes.pacote, valores)] : []),
    ...(peca.a ? gruposDaPeca(peca.a, () => setFuncoes(true)) : []),
    {
      titulo: 'Guardar e medir sozinho',
      itens: [
        {
          id: 'guardarDias',
          rotulo: 'Guardar as planilhas por',
          ajuda: opcoes.guardarRegra,
          palavras: 'tempo registro anos',
          tipo: 'selecao',
          opcoes: opcoes.guardar.map((o) => ({ v: String(o.dias), rotulo: o.nome })),
        },
        soParaLer('sensor', 'Sensor automático de temperatura', 'Desligado', 'Custa à parte. Por enquanto, quem mede é a equipe.'),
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
    setOutrasHoras(false);
    setErro('');
    noTitulo();
  }
  async function salvar() {
    if (salvando || problema || problemaDoCurso) return;
    const corpo = corpoDosAjustes(d.loja.id, ajustes, dosCampos(ajustes.versao, valores));
    const daPeca = corpoDaPeca(peca.a, valores);
    if (!corpo && !daPeca) return descartar();
    const [enviados, comOutrasHoras, foco] = [valores, outrasHoras, document.activeElement];
    // O que a pessoa mexeu enquanto salvava continua na tela, como alteração ainda não salva.
    const entrou = (gravado: Valores) => {
      const agora = { ...antes.current, ...gravado };
      const de = Object.fromEntries(Object.keys(agora).map((k) => [k, k in gravado ? enviados[k] : antes.current[k]])) as Valores;
      antes.current = agora;
      setValores((v) => juntarCampos(v, de, agora));
    };
    setSalvando(true);
    setErro('');
    let salvouAsMedidas = false;
    try {
      if (corpo) {
        const novo = await apiCozinha.mudarAjustes(corpo);
        entrou(nosCampos(novo.ajustes));
        setOutrasHoras((o) => (o === comOutrasHoras ? false : o));
        aoMudar(novo);
        salvouAsMedidas = true;
      }
      if (daPeca) {
        const { ajustes: novos } = await apiEquipe.mudarAjustes(daPeca);
        entrou(camposDaPeca(novos));
        peca.trocar(novos);
      }
      toast.success(corpo?.ligada === true ? 'Rotina ligada. As medidas aparecem em Checklist & registros › Cozinha.' : 'Ajustes salvos.', 7000);
      if (document.activeElement === foco || document.activeElement === document.body) noTitulo();
    } catch (e) {
      // As duas gravações são à parte: a que entrou sai da barra, e a frase diz qual ficou.
      const ficou = salvouAsMedidas ? 'os ajustes das medidas foram salvos; os da equipe, dos recolhidos e do "passei mal", não. ' : '';
      const codigo = e instanceof ApiError ? e.code : undefined;
      const mudaram = codigo === 'AJUSTES_MUDARAM' || codigo === 'MUDOU';
      setErro(ficou + (mudaram ? 'alguém mudou os ajustes enquanto você estava aqui. O que você mexeu continua na tela: confira e salve de novo.' : handleApiError(e, 'tente de novo.')));
      if (codigo === 'AJUSTES_MUDARAM') aoReler();
      else if (codigo === 'MUDOU' || codigo === 'PESSOA_NAO_ENCONTRADA') peca.carregar();
    } finally {
      setSalvando(false);
    }
  }

  return (
    <>
      <Ajustes
        id={ID}
        titulo="Ajustes"
        grupos={grupos}
        valores={valores}
        salvos={salvos}
        aoMudar={mudar}
        aoSalvar={() => void salvar()}
        aoDescartar={descartar}
        salvando={salvando}
        erro={erro}
        erros={problema || problemaDoCurso ? { horasFrio: problema ?? undefined, cursoOnde: problemaDoCurso } : undefined}
      />
      {peca.msg && (
        <Card className="p-4">
          <Falhou msg={peca.msg} tentar={peca.carregar} />
        </Card>
      )}
      {funcoes && <EscolherFuncoes voltarPara={BOTAO_DAS_FUNCOES} aoFechar={() => setFuncoes(false)} aoMudar={() => undefined} />}
      {d.mudado && (
        <p className={`break-words text-xs ${texto2}`}>
          {`Última mudança dos ajustes: ${d.mudado.por ? `${d.mudado.por}, ` : ''}${dataBr(d.mudado.dia)}, às ${d.mudado.hora}.`}
        </p>
      )}
      {escolhendo === 'produto' && (
        <EscolherDoCadastro
          que="produto"
          titulo="O que vai na fritadeira"
          rotulo="Produto do cardápio"
          lojaId={d.loja.id}
          marcados={lerLista(valores.oleoProdutos).map((id) => ({ id, nome: nomeDo(id) }))}
          aoFechar={() => setEscolhendo(null)}
          aoEscolher={(x) => {
            setEscolhidos((e) => [...e, ...x]);
            mudar('oleoProdutos', JSON.stringify(x.map((p) => p.id)));
          }}
        />
      )}
      {escolhendo === 'insumo' && (
        <EscolherDoCadastro
          que="insumo"
          titulo="O óleo no estoque"
          rotulo="Insumo"
          lojaId={d.loja.id}
          marcados={valores.oleoInsumoId ? [{ id: String(valores.oleoInsumoId), nome: nomeDoOleo(String(valores.oleoInsumoId)) }] : []}
          aoFechar={() => setEscolhendo(null)}
          aoEscolher={([x]) => {
            setEscolhidos((e) => [...e, x]);
            mudar('oleoInsumoId', x.id);
          }}
        />
      )}
    </>
  );
}

/** O aviso da etiqueta, a frase do pacote da entrega e onde ela sai. */
function grupoDoPacote(pacote: NonNullable<AjustesNaTela['opcoes']['pacote']>, valores: Valores): GrupoDeAjustes {
  const escolhida = pacote.impressoras.find((i) => i.id === valores.pacoteImpressoraId);
  const onde: Ajuste = {
    id: 'pacoteImpressoraId',
    rotulo: 'Onde a frase sai',
    ajuda: escolhida && !escolhida.emUso ? 'A impressora escolhida saiu de uso: a frase sai na via do pacote até você escolher outra.' : 'A etiqueta se cola no pacote. A via já vai nele.',
    palavras: 'impressora etiquetadora lacre',
    tipo: 'selecao',
    opcoes: [
      { v: '', rotulo: 'Na via do pacote' },
      ...pacote.impressoras.map((i) => ({ v: i.id, rotulo: i.emUso ? `Numa etiqueta, em ${i.nome}` : `${i.nome} (fora de uso)` })),
    ],
    ...(valores.frasePacote === true ? {} : { travado: 'Ligue a frase para escolher.' }),
  };
  return {
    titulo: 'Cardápio, etiqueta e entrega',
    itens: [
      {
        id: 'avisarEtiqueta',
        rotulo: 'Avisar na impressão da etiqueta',
        ajuda: 'Quando o prazo passa do limite do estado da loja. A etiqueta sai do mesmo jeito.',
        palavras: 'validade vencimento',
        tipo: 'chave',
      },
      { id: 'frasePacote', rotulo: 'Frase do consumo imediato', ajuda: pacote.ajuda, palavras: 'lacre delivery', tipo: 'chave' },
      ...(pacote.impressoras.length ? [onde] : []),
      soParaLer('semInformacao', 'Prato sem informação', 'Sempre "não informado"', 'É o que o cliente e o atendente leem.'),
    ],
    depois: <RegraComFonte regra={pacote} />,
  };
}

/** As horas das geladeiras e dos freezers: as três sugestões, ou as que a loja escrever. */
function HorasDaLoja({
  horas,
  opcoes,
  minimo,
  outras,
  aoMudar,
}: {
  horas: string[];
  opcoes: AjustesNaTela['opcoes']['vezes'];
  minimo: number | null;
  outras: boolean;
  aoMudar: (horas: string[], outras: boolean) => void;
}) {
  const sugerida = outras ? undefined : opcoes.find((o) => mesmasHoras(o.horas, horas));
  return (
    <div className="space-y-2">
      <Select
        aria-label="Quantas vezes por dia"
        value={sugerida ? String(sugerida.vezes) : 'outras'}
        onChange={(e) => {
          const o = opcoes.find((x) => String(x.vezes) === e.target.value);
          aoMudar(o ? o.horas : horas, !o);
        }}
      >
        {opcoes.map((o) => (
          <option key={o.vezes} value={String(o.vezes)} disabled={minimo !== null && o.vezes < minimo}>
            {`${o.vezes} ${o.vezes === 1 ? 'vez' : 'vezes'}: ${horasDitas(o.horas)}`}
          </option>
        ))}
        <option value="outras">Outras horas</option>
      </Select>
      {!sugerida && <CamposDeHora rotulo="As horas das geladeiras e dos freezers" horas={horas} maximo={HORAS_DO_FRIO} aoMudar={(h) => aoMudar(h, true)} />}
    </div>
  );
}
