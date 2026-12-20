'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarRange } from 'lucide-react';
import { api } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialogo } from '@/components/ui/sobreposto';
import { JORNADAS } from '@/components/cadastros/constants';
import { MarcasDaPessoa, textoDaMarca } from '@/components/escala/marca-da-pessoa';
import {
  avisosDaGeracao,
  DATA_FIM_44H,
  ehDia,
  folgasSemanais,
  gerarDiasTrabalho,
  motivoDoTipoQueNaoVale,
  pausaSugerida,
  precisaPerguntarFolga,
  regraDaSemana,
  tipoValeNaData,
  type Violacao,
} from '@/lib/regras-escala';

/* eslint-disable @typescript-eslint/no-explicit-any */

const selectCls = 'flex h-10 w-full rounded-md border border-input bg-card px-2 text-sm';
/** Os sinais de cada pessoa que a escala confere (`GET /escala/regras-das-pessoas`). */
type SinaisDaPessoa = { domingoQuinzenal: boolean; menor18: boolean; admissaoPendente: boolean };
const DIAS = [
  { v: 1, l: 'Seg' }, { v: 2, l: 'Ter' }, { v: 3, l: 'Qua' }, { v: 4, l: 'Qui' },
  { v: 5, l: 'Sex' }, { v: 6, l: 'Sáb' }, { v: 0, l: 'Dom' },
];
const PERIODOS = [
  { v: 'dia', l: '1 dia' },
  { v: '1', l: '1 mês' }, { v: '3', l: '3 meses' }, { v: '6', l: '6 meses' }, { v: '12', l: '1 ano' },
];
// Quantos avisos da prévia aparecem antes do "e mais N".
const PREVIA_MAX = 4;

function addMeses(iso: string, m: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + m);
  d.setUTCDate(d.getUTCDate() - 1); // fim inclusivo
  return d.toISOString().slice(0, 10);
}

// As regras (horas, folgas, teto do dia, 6x1 até 15/12/2026) vêm de `lib/regras-escala.ts`, a cópia do
// arquivo do servidor: aqui são só a PRÉVIA; o servidor confere de novo, com o que a pessoa já tem na escala.
export function GerarEscalaWizard({
  dataInicial,
  colabs,
  etiquetas,
  colaboradorInicial,
  etiquetaInicial,
  colaboradoresDoDia,
  onClose,
  onGenerated,
}: {
  dataInicial: string;
  colabs: any[];
  etiquetas: any[];
  colaboradorInicial?: string;
  etiquetaInicial?: string;
  colaboradoresDoDia?: string[]; // edição: lista os escalados do dia (sem filtro por função)
  onClose: () => void;
  onGenerated: () => void;
}) {
  const colabIni = colabs.find((c) => c.id === colaboradorInicial);
  const [colaboradorId, setColaboradorId] = useState(colaboradorInicial ?? '');
  const [etiquetaId, setEtiquetaId] = useState(etiquetaInicial ?? '');
  // O tipo do cadastro, se ainda vale no dia: a 6x1 e a 5x1 não valem a partir de 16/12/2026 (começa na 5x2).
  const [jornadaTipo, setJornadaTipo] = useState(
    colabIni?.jornadaTipo && colabIni.jornadaTipo !== 'outro' && tipoValeNaData(colabIni.jornadaTipo, dataInicial)
      ? colabIni.jornadaTipo
      : '5x2',
  );
  const [horaInicio, setHoraInicio] = useState('08:00');
  const [horaFim, setHoraFim] = useState('16:00');
  const pausa = useMemo(() => pausaSugerida(horaInicio, horaFim), [horaInicio, horaFim]);
  const [pausaInicio, setPausaInicio] = useState('');
  const [pausaFim, setPausaFim] = useState('');
  const [folgas, setFolgas] = useState<number[]>([0, 6]); // sáb/dom
  const [dataInicio, setDataInicio] = useState(dataInicial);
  const [periodo, setPeriodo] = useState('dia'); // 'dia' | '1' | '3' | '6' | '12'
  const [feriadosFechar, setFeriadosFechar] = useState(true);
  const [respeitarClt, setRespeitarClt] = useState(true);
  const [salvando, setSalvando] = useState(false);
  // O sinal de cada pessoa que a escala confere (mig 577): o domingo a cada 2 semanas das empregadas (CLT, art. 386). A
  // prévia usa a MESMA regra do servidor (V74). Lido ao abrir; só a leitura mais nova vale (V64). A falha guarda a última
  // leitura boa e a tela diz que não leu (V37) — sem ela, a prévia conta os domingos pela regra geral; o servidor confere ao gerar.
  // Frente 2 da contratação: a mesma leitura traz também "menor de 18" e "em admissão" — a marca ao lado do nome e os avisos
  // da prévia (o turno que passa das 22h, a pessoa que ainda não pode trabalhar); o servidor recusa de novo ao gravar.
  const [sinais, setSinais] = useState<{ estado: 'lendo' | 'lido' | 'falhou'; porPessoa: Map<string, SinaisDaPessoa> }>({
    estado: 'lendo',
    porPessoa: new Map(),
  });
  const leituraDosSinais = useRef(0);
  const lerSinais = useCallback(() => {
    const n = ++leituraDosSinais.current;
    setSinais((s) => ({ ...s, estado: 'lendo' }));
    api
      .escalaRegrasDasPessoas()
      .then((lista) => {
        if (n !== leituraDosSinais.current) return;
        if (!Array.isArray(lista)) throw new Error('resposta fora do formato');
        setSinais({
          estado: 'lido',
          porPessoa: new Map(
            lista.map((r) => [
              r.colaboradorId,
              {
                domingoQuinzenal: r.domingoQuinzenal === true,
                menor18: r.menor18 === true,
                admissaoPendente: r.admissaoPendente === true,
              },
            ]),
          ),
        });
      })
      .catch(() => {
        if (n !== leituraDosSinais.current) return;
        setSinais((s) => ({ ...s, estado: 'falhou' }));
      });
  }, []);
  useEffect(() => {
    lerSinais();
  }, [lerSinais]);
  // Depois de gerar com avisos: o resultado fica num diálogo até "Fechar".
  const [resultado, setResultado] = useState<{ criadas: number; avisos: Violacao[]; soEstaLoja: boolean } | null>(null);
  const recorrente = periodo !== 'dia';

  // Pausa efetiva = editada pelo usuário, ou a sugerida pela CLT.
  const pausaIni = pausaInicio || pausa.pausaInicio || '';
  const pausaF = pausaFim || pausa.pausaFim || '';
  // O campo de data pode ficar vazio (apagado) ou com um ano que não serve: aí nada é calculado.
  const diaValido = ehDia(dataInicio);
  const dataFim = useMemo(
    () => (!diaValido ? '' : recorrente ? addMeses(dataInicio, Number(periodo)) : dataInicio),
    [diaValido, dataInicio, periodo, recorrente],
  );
  // A data que decide a regra (a final do período); sem data válida, a do dia em que a janela abriu.
  const dataDaRegra = ehDia(dataFim) ? dataFim : dataInicial;
  const turno = useMemo(
    () => ({ horaInicio, horaFim, pausaInicio: pausaIni || null, pausaFim: pausaF || null }),
    [horaInicio, horaFim, pausaIni, pausaF],
  );

  // O tipo escolhido ainda vale no último dia do período? (6x1 e 5x1: só até 15/12/2026.)
  const tipoVale = tipoValeNaData(jornadaTipo, dataDaRegra);
  const tiposDaLista = JORNADAS.filter(
    (j) => j.value !== 'outro' && (j.value === jornadaTipo || tipoValeNaData(j.value, dataDaRegra)),
  );

  // Folga editável em todo tipo por dia da semana (5x2/4x3, e a 6x1 até 15/12/2026); 5x1 e 12x36 (ciclos)
  // não escolhem os dias. No modo "1 dia" a folga é ignorada na geração.
  const perguntaFolga = precisaPerguntarFolga(jornadaTipo);
  const need = folgasSemanais(jornadaTipo);
  // Horista e outro: a lei pede 2 folgas por semana a partir de 16/12/2026 — menos vira AVISO (como no
  // servidor; os avisos não barram). A tela só não deixa marcar nenhuma.
  const folgasDaLei = regraDaSemana(dataDaRegra).folgasSemana;

  // A prévia dos avisos da lei pelo padrão escolhido (sem o que a pessoa já tem — isso o servidor confere):
  // o teto do dia em cada regra do período, o intervalo, as horas e folgas da semana, os domingos (com o sinal da pessoa).
  const sinaisDaPessoa = sinais.porPessoa.get(colaboradorId);
  const domingoQuinzenal = sinaisDaPessoa?.domingoQuinzenal === true;
  const menor18 = sinaisDaPessoa?.menor18 === true;
  const admissaoPendente = sinaisDaPessoa?.admissaoPendente === true;
  const previa = useMemo(() => {
    if (!respeitarClt || !tipoVale || !diaValido || !ehDia(dataFim)) return [] as Violacao[];
    const dias = gerarDiasTrabalho({
      jornadaTipo,
      dataInicio,
      dataFim,
      folgasSemana: recorrente && perguntaFolga ? folgas : [],
    });
    return avisosDaGeracao({
      jornadaTipo,
      turno,
      dias,
      outras: [],
      de: dataInicio,
      ate: dataFim,
      domingoQuinzenal,
      menor18,
      admissaoPendente,
    });
  }, [
    respeitarClt,
    tipoVale,
    diaValido,
    jornadaTipo,
    dataInicio,
    dataFim,
    recorrente,
    perguntaFolga,
    folgas,
    turno,
    domingoQuinzenal,
    menor18,
    admissaoPendente,
  ]);

  // Filtra colaboradores pela função da vaga (etiqueta) → não mostra gente de
  // outro setor. Vaga sem função selecionada = mostra todos.
  const funcaoDaVaga = useMemo(
    () => etiquetas.find((e) => e.id === etiquetaId)?.funcaoId ?? null,
    [etiquetas, etiquetaId],
  );
  // Edição a partir do card do dia: lista TODOS os escalados daquele dia (sem filtro
  // por função). Caso contrário (nova alocação), filtra pela função da vaga.
  // O MEI prestador não tem escala (frente 5 da contratação; o servidor recusa): sai só da escolha — a grade do mês continua
  // com os turnos de antes de a pessoa virar MEI.
  const colabsElegiveis = useMemo(() => {
    const comEscala = colabs.filter((c) => c.vinculo !== 'mei');
    if (colaboradoresDoDia && colaboradoresDoDia.length)
      return comEscala.filter((c) => colaboradoresDoDia.includes(c.id));
    return funcaoDaVaga ? comEscala.filter((c) => (c.funcaoIds ?? []).includes(funcaoDaVaga)) : comEscala;
  }, [colabs, funcaoDaVaga, colaboradoresDoDia]);
  function escolherEtiqueta(id: string) {
    setEtiquetaId(id);
    // No modo "dia" não reseta o colaborador (os do dia não são presos à função).
    if (colaboradoresDoDia?.length) return;
    const fn = etiquetas.find((e) => e.id === id)?.funcaoId ?? null;
    if (fn && colaboradorId) {
      const c = colabs.find((x) => x.id === colaboradorId);
      if (!(c?.funcaoIds ?? []).includes(fn)) setColaboradorId('');
    }
  }

  // Troca de tipo respeita a regra: apara folgas a mais (ex.: 5x2→4x3 mantém as marcadas, até 3).
  function trocarTipo(t: string) {
    setJornadaTipo(t);
    const n = folgasSemanais(t);
    if (n !== null) setFolgas((f) => f.slice(0, n));
  }
  function escolherColab(id: string) {
    setColaboradorId(id);
    const c = colabs.find((x) => x.id === id);
    if (c?.jornadaTipo && c.jornadaTipo !== 'outro') trocarTipo(tipoValeNaData(c.jornadaTipo, dataDaRegra) ? c.jornadaTipo : '5x2');
  }
  const toggleFolga = (d: number) =>
    setFolgas((f) => {
      if (f.includes(d)) return f.filter((x) => x !== d);
      // Regra inquebrável: não deixa passar do nº de folgas do tipo.
      if (need !== null && f.length >= need) {
        toast.error(`A escala ${jornadaTipo} permite só ${need} dia(s) de folga por semana.`);
        return f;
      }
      return [...f, d];
    });

  // Enquanto grava, a janela não fecha: fechada no meio, a escala saía gravada sem a grade reler nem os avisos.
  const fechar = () => {
    if (!salvando) onClose();
  };

  async function gerar() {
    if (!colaboradorId) return toast.error('Escolha o colaborador.');
    if (!etiquetaId) return toast.error('Escolha a vaga (etiqueta).');
    if (!diaValido || !ehDia(dataFim)) return toast.error('Escolha o dia.');
    if (!tipoVale) return toast.error(motivoDoTipoQueNaoVale(jornadaTipo));
    // Folga só é obrigatória na escala recorrente (semana), não no dia avulso.
    if (recorrente && need !== null && folgas.length !== need) {
      return toast.error(
        folgas.length < need
          ? `Faltam ${need - folgas.length} dia(s) de folga: a escala ${jornadaTipo} exige exatamente ${need}.`
          : `A escala ${jornadaTipo} permite só ${need} folga(s) — remova ${folgas.length - need}.`,
      );
    }
    if (recorrente && perguntaFolga && need === null && folgas.length === 0)
      return toast.error('Marque ao menos 1 dia de folga.');
    setSalvando(true);
    try {
      const r: any = await api.gerarEscala({
        colaboradorId,
        etiquetaId,
        jornadaTipo,
        horaInicio,
        horaFim,
        pausaInicio: pausaIni || undefined,
        pausaFim: pausaF || undefined,
        folgasSemana: perguntaFolga ? folgas : undefined,
        dataInicio,
        dataFim,
        feriadosFechar,
        respeitarClt,
      });
      const avisos: Violacao[] = Array.isArray(r?.avisos) ? r.avisos : [];
      const soEstaLoja = r?.conferiuSoEstaLoja === true;
      if (avisos.length) {
        // Gravou, mas a lei pede atenção: mostra o que o servidor conferiu antes de fechar.
        setResultado({ criadas: Number(r?.criadas) || 0, avisos, soEstaLoja });
        return;
      }
      toast.success(
        `Escala gerada: ${r.criadas} dia(s) preenchido(s).${soEstaLoja ? ' A conferência viu só as escalas desta loja.' : ''}`,
      );
      onGenerated();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao gerar escala');
    } finally {
      setSalvando(false);
    }
  }

  const nomeColab = colabs.find((c) => c.id === colaboradorId)?.nome ?? '';
  const tipoDoCadastro = colabs.find((c) => c.id === colaboradorId)?.jornadaTipo ?? '';
  const cadastroForaDaLei = !!tipoDoCadastro && !tipoValeNaData(tipoDoCadastro, dataDaRegra);
  const fmt = (iso: string) => (ehDia(iso) ? iso.split('-').reverse().join('/') : '—');

  if (resultado) {
    return (
      <Dialogo
        titulo={`Escala gerada: ${resultado.criadas} dia(s)`}
        aoFechar={onGenerated}
        rodape={
          <Button type="button" onClick={onGenerated} data-foco-inicial>
            Fechar
          </Button>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">A escala foi salva. Confira o que a lei pede:</p>
          <ul className="space-y-2">
            {resultado.avisos.map((a, i) => (
              <li key={`${a.regra}-${i}`} className="rounded-md bg-warn/10 px-3 py-2 text-xs text-warn break-words">
                ⚠️ {a.msg}
              </li>
            ))}
          </ul>
          {resultado.soEstaLoja && (
            <p className="text-xs text-muted-foreground">
              A conferência viu só as escalas desta loja: se a pessoa também trabalha em outra loja da empresa, confira
              pelo Regem na nuvem.
            </p>
          )}
        </div>
      </Dialogo>
    );
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={fechar}>
      <Card className="max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2">
          <CalendarRange className="h-5 w-5 text-primary" />
          <h2 className="font-display text-base font-bold">Gerar escala</h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="gerar-escala-colaborador-id" className="text-xs">Colaborador</Label>
            <select id="gerar-escala-colaborador-id" className={selectCls} value={colaboradorId} onChange={(e) => escolherColab(e.target.value)}>
              <option value="">— escolher —</option>
              {colabsElegiveis.map((c) => (
                <option key={c.id} value={c.id}>
                  {`${c.nome}${textoDaMarca(sinais.porPessoa.get(c.id))}`}
                </option>
              ))}
            </select>
            {sinaisDaPessoa && <MarcasDaPessoa marca={sinaisDaPessoa} mini />}
            {funcaoDaVaga && colabsElegiveis.length === 0 && (
              <p className="text-xs text-warn">Nenhum colaborador nesta função/setor.</p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="gerar-escala-etiqueta-id" className="text-xs">Vaga (etiqueta)</Label>
            <select id="gerar-escala-etiqueta-id" className={selectCls} value={etiquetaId} onChange={(e) => escolherEtiqueta(e.target.value)}>
              <option value="">— escolher —</option>
              {etiquetas.map((et) => <option key={et.id} value={et.id}>{et.sigla}{et.setorNome ? ` · ${et.setorNome}` : ''}</option>)}
            </select>
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="gerar-escala-jornada-tipo" className="text-xs">Tipo de escala</Label>
          <select id="gerar-escala-jornada-tipo" className={selectCls} value={jornadaTipo} onChange={(e) => trocarTipo(e.target.value)}>
            {tiposDaLista.map((j) => <option key={j.value} value={j.value}>{j.label}</option>)}
          </select>
          {!tipoVale && (
            <p className="rounded-md bg-warn/10 px-3 py-2 text-xs text-warn break-words">⚠️ {motivoDoTipoQueNaoVale(jornadaTipo)}</p>
          )}
          {tipoVale && cadastroForaDaLei && (
            <p className="text-xs text-muted-foreground break-words">
              {nomeColab} está cadastrado na {tipoDoCadastro}, que só vale até {DATA_FIM_44H}. Troque em Cadastros ›
              Colaboradores › Tipo de escala/jornada.
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="gerar-escala-hora-inicio" className="text-xs">Entrada</Label>
            <Input id="gerar-escala-hora-inicio" type="time" value={horaInicio} onChange={(e) => setHoraInicio(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="gerar-escala-hora-fim" className="text-xs">Saída</Label>
            <Input id="gerar-escala-hora-fim" type="time" value={horaFim} onChange={(e) => setHoraFim(e.target.value)} />
          </div>
        </div>

        <div className="rounded-md border border-border bg-secondary/40 p-3">
          <p className="mb-2 text-xs text-muted-foreground">
            Pausa (intervalo) sugerida pela CLT — editável:
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input type="time" value={pausaIni} onChange={(e) => setPausaInicio(e.target.value)} aria-label="Início da pausa" />
            <Input type="time" value={pausaF} onChange={(e) => setPausaFim(e.target.value)} aria-label="Fim da pausa" />
          </div>
          {!pausaIni && <p className="mt-1 text-xs text-muted-foreground">Jornada ≤ 4h: sem intervalo obrigatório.</p>}
        </div>

        {perguntaFolga ? (
          <div className="space-y-1.5" role="group" aria-labelledby="gerar-escala-folgas-rotulo">
            <Label id="gerar-escala-folgas-rotulo" className="text-xs">
              Dias de folga na semana{need !== null ? ` (${need})` : ` (a lei pede ${folgasDaLei})`}
              {!recorrente && <span className="ml-1 text-muted-foreground">· usados na recorrência</span>}
            </Label>
            <div className="flex flex-wrap gap-1.5">
              {DIAS.map((d) => (
                <button key={d.v} type="button" onClick={() => toggleFolga(d.v)} aria-pressed={folgas.includes(d.v)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium ${folgas.includes(d.v) ? 'border-primary bg-primary/15 text-primary' : 'border-border text-muted-foreground'}`}>
                  {d.l}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <p className="rounded-md bg-secondary/40 px-3 py-2 text-xs text-muted-foreground">
            {jornadaTipo === '12x36'
              ? '12x36: folga automática (trabalha um dia, folga o próximo). O Ministério do Trabalho orienta prever em convenção ou acordo coletivo.'
              : '5x1: folga automática (revezamento de 6 dias).'}
          </p>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="gerar-escala-data-inicio" className="text-xs">{recorrente ? 'Início' : 'Dia'}</Label>
            {/* A mesma faixa que o servidor aceita (2000 a 2099). */}
            <Input id="gerar-escala-data-inicio" type="date" min="2000-01-01" max="2099-12-31" value={dataInicio} onChange={(e) => setDataInicio(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="gerar-escala-periodo" className="text-xs">Recorrência</Label>
            <select id="gerar-escala-periodo" className={selectCls} value={periodo} onChange={(e) => setPeriodo(e.target.value)}>
              {PERIODOS.map((p) => <option key={p.v} value={p.v}>{p.l}</option>)}
            </select>
          </div>
        </div>

        {recorrente && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-primary" checked={feriadosFechar} onChange={(e) => setFeriadosFechar(e.target.checked)} />
            Fechar nos feriados (não escalar nos feriados cadastrados)
          </label>
        )}

        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={respeitarClt} onChange={(e) => setRespeitarClt(e.target.checked)} />
          Levar em conta regras da CLT vigente
        </label>
        {previa.length > 0 && (
          <div className="space-y-1.5 rounded-md bg-warn/10 px-3 py-2 text-xs text-warn">
            <p className="font-medium">A lei pede atenção (prévia pelo padrão escolhido):</p>
            <ul className="list-disc space-y-1 pl-4">
              {previa.slice(0, PREVIA_MAX).map((a, i) => (
                <li key={`${a.regra}-${i}`} className="break-words">{a.msg}</li>
              ))}
            </ul>
            {previa.length > PREVIA_MAX && <p>E mais {previa.length - PREVIA_MAX}.</p>}
          </div>
        )}
        {respeitarClt && sinais.estado === 'falhou' && (
          <div role="status" className="flex flex-wrap items-center gap-2 rounded-md bg-secondary/40 px-3 py-2 text-xs text-muted-foreground">
            <span className="min-w-0 flex-1 break-words">
              Não consegui ler a regra do domingo de cada pessoa: a prévia conta os domingos pela regra geral (a cada 3
              semanas). O servidor confere de novo ao gerar.
            </span>
            <Button type="button" variant="outline" size="sm" onClick={lerSinais}>
              Tentar de novo
            </Button>
          </div>
        )}

        <div className="rounded-md border border-dashed border-primary/40 bg-primary/5 p-3 text-xs">
          {nomeColab ? <><strong>{nomeColab}</strong> · {jornadaTipo} · {horaInicio}–{horaFim}<br /></> : null}
          {recorrente
            ? <>Preenche de <strong>{fmt(dataInicio)}</strong> a <strong>{fmt(dataFim)}</strong>{feriadosFechar ? ', pulando feriados' : ''}.</>
            : <>Aloca no dia <strong>{fmt(dataInicio)}</strong>.</>}
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="outline" onClick={fechar} disabled={salvando}>Cancelar</Button>
          <Button type="button" onClick={gerar} disabled={salvando || !tipoVale}>{salvando ? 'Gerando…' : 'Gerar escala'}</Button>
        </div>
      </Card>
    </div>
  );
}
