'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InputMoeda } from '@/components/ui/input-moeda';
import { Selo, texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { ApiError } from '@/lib/api';
import {
  DIAS_DA_SEMANA,
  apiVagaClt,
  dataCurta,
  diaMes,
  type ConferenciaDaVaga,
  type DiaDaSemana,
  type EntradaDaVaga,
  type ItemDaConferencia,
  type TurnoEmAberto,
  type VagaClt,
} from '@/lib/api-contratacao';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { folgasDosDias, listaDeDias, nomeDoDia } from './textos-da-vaga';

// A GAVETA "Abrir vaga CLT" (protótipo `mockups/regem-contratacao-intermitente.html`, aba "Vaga CLT"; frente 1 da
// contratação, mig 581). O turno em aberto que se repete vira uma vaga 5x2 ou 12x36 com o salário em NÚMERO. A lista
// "O que o Regem confere" e as contas vêm do servidor (`POST /vagas-clt/conferir`, a cada mudança, só a resposta mais nova
// vale — V64); "Publicar a vaga" só com tudo ✓ — e o servidor confere de novo ao gravar (V74).

type Forma = {
  escala: '5x2' | '12x36';
  dias: DiaDaSemana[];
  primeiroDia: string;
  entrada: string;
  saida: string;
  intervaloMin: number;
  intervaloPago: boolean;
  /** "2100.00" (o do `InputMoeda`); vazio = sem salário ainda. */
  salario: string;
};

const minutos = (h: string) => {
  const [a, b] = h.split(':').map(Number);
  return a * 60 + b;
};
const hhmm = (m: number) => {
  const x = ((m % 1440) + 1440) % 1440;
  return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
};

/** O intervalo do turno da Escala, se ele for um dos da 5x2 (1 h, 1 h 30, 2 h); senão, 1 h. */
function intervaloDoTurno(t: TurnoEmAberto): number {
  if (!t.pausaInicio || !t.pausaFim) return 60;
  const m = (minutos(t.pausaFim) - minutos(t.pausaInicio) + 1440) % 1440;
  return [60, 90, 120].includes(m) ? m : 60;
}

function formaInicial(t: TurnoEmAberto): Forma {
  return {
    escala: '5x2',
    dias: DIAS_DA_SEMANA.filter((d) => t.dias.includes(d)),
    primeiroDia: '',
    entrada: t.entrada,
    saida: t.saida,
    intervaloMin: intervaloDoTurno(t),
    intervaloPago: false,
    salario: '',
  };
}

/** Troca a escala: na 12x36, 12 h a partir da mesma entrada com 1 h de intervalo (a pessoa ajusta); na 5x2, o turno da Escala. */
function comEscala(f: Forma, escala: Forma['escala'], t: TurnoEmAberto): Forma {
  if (escala === f.escala) return { ...f };
  if (escala === '12x36') return { ...f, escala, intervaloMin: 60, intervaloPago: false, saida: hhmm(minutos(f.entrada) + 12 * 60) };
  const ini = formaInicial(t);
  return { ...f, escala, dias: ini.dias, entrada: ini.entrada, saida: ini.saida, intervaloMin: ini.intervaloMin, intervaloPago: false, primeiroDia: '' };
}

function entradaDa(t: TurnoEmAberto, f: Forma): EntradaDaVaga {
  return {
    turnoEmAbertoId: t.id,
    escala: f.escala,
    dias: f.escala === '5x2' ? f.dias : [],
    primeiroDia: f.escala === '12x36' ? f.primeiroDia || null : null,
    entrada: f.entrada,
    saida: f.saida,
    intervaloMin: f.intervaloMin,
    intervaloPago: f.escala === '12x36' ? f.intervaloPago : false,
    salarioMes: f.salario || null,
  };
}

const MARCA: Record<string, { sinal: string; cor: string; rotulo: string }> = {
  ok: { sinal: '✓', cor: 'text-ok', rotulo: 'passa' },
  nao: { sinal: '✕', cor: 'text-destructive', rotulo: 'não passa' },
  aviso: { sinal: '!', cor: 'text-warn', rotulo: 'a confirmar' },
  info: { sinal: 'i', cor: 'text-info', rotulo: 'informação' },
};
const marcaDo = (it: ItemDaConferencia) => (it.tipo === 'info' ? MARCA.info : it.tipo === 'aviso' ? MARCA.aviso : it.ok ? MARCA.ok : MARCA.nao);

/** Botões de escolha única (o intervalo, a escala) com `aria-pressed`. */
function Opcoes<T extends string | number>({
  id,
  rotulo,
  opcoes,
  valor,
  aoMudar,
}: {
  id: string;
  rotulo: string;
  opcoes: { v: T; rotulo: string; apoio?: string }[];
  valor: T;
  aoMudar: (v: T) => void;
}) {
  return (
    <div className="space-y-1.5">
      <p id={id} className="text-sm font-semibold">
        {rotulo}
      </p>
      <div role="group" aria-labelledby={id} className="flex flex-wrap gap-2">
        {opcoes.map((o) => (
          <button
            key={String(o.v)}
            type="button"
            aria-pressed={valor === o.v}
            onClick={() => aoMudar(o.v)}
            className={cn(
              'min-h-11 rounded-md border px-3 py-2 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              valor === o.v ? 'border-primary bg-primary/15 font-bold' : 'border-input bg-card hover:bg-secondary',
            )}
          >
            {o.rotulo}
            {o.apoio && <span className={`block text-xs font-normal ${texto2}`}>{o.apoio}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}

export function GavetaAbrirVagaClt({
  turno,
  aoFechar,
  aoPublicada,
}: {
  turno: TurnoEmAberto;
  aoFechar: () => void;
  aoPublicada: (vaga: VagaClt) => void;
}) {
  const [forma, setForma] = useState<Forma>(() => formaInicial(turno));
  const [conf, setConf] = useState<{ chave: string; dados: ConferenciaDaVaga } | null>(null);
  const [conferindo, setConferindo] = useState(false);
  const [erro, setErro] = useState<{ texto: string; deRede: boolean } | null>(null);
  const [publicando, setPublicando] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  const ler = useRef(soAMaisNova()).current;
  const hoje = useMemo(() => hojeNaLoja(), []);

  const entrada = entradaDa(turno, forma);
  const chave = JSON.stringify(entrada);

  // A conferência a cada mudança (com uma pausa curta para não chamar a cada tecla do salário).
  useEffect(() => {
    const espera = setTimeout(() => {
      setConferindo(true);
      ler(
        () => apiVagaClt.conferir(JSON.parse(chave) as EntradaDaVaga),
        (dados) => {
          setConf({ chave, dados });
          setErro(null);
        },
        (e) => {
          // 400 = a forma não dá para conferir (o motivo é do servidor); o resto é a leitura que falhou.
          const deRede = !(e instanceof ApiError && e.status === 400);
          setErro({ texto: e instanceof Error ? e.message : 'Não deu para conferir agora.', deRede });
          setConf(null);
        },
        () => setConferindo(false),
      );
    }, 350);
    return () => clearTimeout(espera);
  }, [chave, ler, tentativa]);

  const mudar = (m: Partial<Forma>) => setForma((f) => ({ ...f, ...m }));
  const escolherEscala = (escala: Forma['escala']) => setForma((f) => comEscala(f, escala, turno));
  const alternarDia = (d: DiaDaSemana) =>
    setForma((f) => ({ ...f, dias: f.dias.includes(d) ? f.dias.filter((x) => x !== d) : DIAS_DA_SEMANA.filter((x) => x === d || f.dias.includes(x)) }));

  // O botão de conserto de um item ("Usar a 5x2", "Saída às 18:00", "Salário de R$ 1.900,00"): aplica o que o servidor propôs.
  const consertar = (it: ItemDaConferencia) => {
    const m = it.conserto?.muda;
    if (!m) return;
    setForma((antes) => {
      const f = m.escala ? comEscala(antes, m.escala, turno) : { ...antes };
      if (m.dias) f.dias = DIAS_DA_SEMANA.filter((d) => m.dias!.includes(d));
      if (m.primeiroDia !== undefined) f.primeiroDia = m.primeiroDia ?? '';
      if (m.entrada) f.entrada = m.entrada;
      if (m.saida) f.saida = m.saida;
      if (typeof m.intervaloMin === 'number') f.intervaloMin = m.intervaloMin;
      if (typeof m.intervaloPago === 'boolean') f.intervaloPago = m.intervaloPago;
      if (typeof m.salarioCentavos === 'number') f.salario = (m.salarioCentavos / 100).toFixed(2);
      return f;
    });
  };

  // A conferência na tela é a desta forma? (Enquanto a nova não volta, o "Publicar" espera.)
  const atual = conf && conf.chave === chave ? conf.dados : null;
  // Enquanto a conferência da forma nova não volta, a tela mostra a última (esmaecida) — sem piscar a cada tecla.
  const vista = atual ?? conf?.dados ?? null;
  const velha = !atual && !!vista;
  const podePublicar = !!atual?.publicavel && !conferindo && !publicando;
  const semAcordo = forma.escala === '12x36' && !!atual?.itens.some((i) => i.codigo === 'acordo_12x36' && !i.ok);

  const publicar = async () => {
    if (!podePublicar) return;
    setPublicando(true);
    try {
      const r = await apiVagaClt.publicar(entrada);
      toast.success(r.repetido ? 'Essa vaga já estava publicada.' : `Vaga CLT ${r.vaga.escala} publicada.`);
      aoPublicada(r.vaga);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VAGA_NAO_PASSA') {
        // Algo mudou desde a prévia (um piso novo, o acordo excluído): a lista volta com a conta de agora.
        toast.error(e.message);
        setTentativa((n) => n + 1);
      } else {
        toast.error(e instanceof Error ? e.message : 'Não deu para publicar a vaga agora. Tente de novo.');
      }
    } finally {
      setPublicando(false);
    }
  };

  const ID = 'vaga-clt';
  const folgas = folgasDosDias(forma.dias);
  const naoPassa = vista && !vista.publicavel ? vista.motivos : [];

  return (
    <Gaveta
      titulo="Abrir vaga CLT"
      aoFechar={aoFechar}
      media
      rodape={
        <>
          {semAcordo && (
            <Button type="button" variant="outline" onClick={() => escolherEscala('5x2')}>
              Usar a 5x2
            </Button>
          )}
          <Button type="button" variant="outline" onClick={aoFechar}>
            Cancelar
          </Button>
          <Button type="button" onClick={publicar} disabled={!podePublicar} aria-describedby={`${ID}-rodape`}>
            {publicando ? 'Publicando…' : 'Publicar a vaga'}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <Selo tom="info">nasce da Escala</Selo>

        <section aria-labelledby={`${ID}-turno`} className="space-y-1">
          <h3 id={`${ID}-turno`} className="font-display text-base font-bold">
            O turno que se repete
          </h3>
          <p className="text-sm">
            {turno.funcao} · {turno.loja} · em aberto há {turno.semanas} semanas seguidas, de {diaMes(turno.abertoDesde)} a {dataCurta(turno.ate)}.
          </p>
        </section>

        <Opcoes
          id={`${ID}-escala`}
          rotulo="Escala"
          valor={forma.escala}
          aoMudar={escolherEscala}
          opcoes={[
            { v: '5x2', rotulo: '5x2', apoio: '5 dias de trabalho e 2 de folga · até 8 h por dia' },
            { v: '12x36', rotulo: '12x36', apoio: '12 h de trabalho e 36 h de descanso · só com convenção ou acordo coletivo' },
          ]}
        />

        <section aria-labelledby={`${ID}-turno-da-vaga`} className="space-y-3">
          <h3 id={`${ID}-turno-da-vaga`} className="font-display text-base font-bold">
            Turno
          </h3>
          {forma.escala === '5x2' ? (
            <>
              <div className="space-y-1.5">
                <p id={`${ID}-dias`} className="text-sm font-semibold">
                  Dias de trabalho
                </p>
                <div role="group" aria-labelledby={`${ID}-dias`} className="flex flex-wrap gap-2">
                  {DIAS_DA_SEMANA.map((d) => (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={forma.dias.includes(d)}
                      onClick={() => alternarDia(d)}
                      className={cn(
                        'h-11 min-w-[3.25rem] rounded-md border px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        forma.dias.includes(d) ? 'border-primary bg-primary/15 font-bold' : 'border-input bg-card hover:bg-secondary',
                      )}
                    >
                      {nomeDoDia(d)}
                    </button>
                  ))}
                </div>
                <p className={`text-sm ${texto2}`}>Folgas: {folgas.length ? listaDeDias(folgas) : 'nenhuma'}</p>
              </div>
            </>
          ) : (
            <div className="space-y-1.5 sm:max-w-[14rem]">
              <label htmlFor={`${ID}-primeiro-dia`} className="text-sm font-semibold">
                Primeiro dia
              </label>
              <Input id={`${ID}-primeiro-dia`} type="date" min={hoje} value={forma.primeiroDia} onChange={(e) => mudar({ primeiroDia: e.target.value })} />
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor={`${ID}-entrada`} className="text-sm font-semibold">
                Entrada
              </label>
              <Input id={`${ID}-entrada`} type="time" value={forma.entrada} onChange={(e) => e.target.value && mudar({ entrada: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor={`${ID}-saida`} className="text-sm font-semibold">
                Saída
              </label>
              <Input id={`${ID}-saida`} type="time" value={forma.saida} onChange={(e) => e.target.value && mudar({ saida: e.target.value })} />
            </div>
          </div>
          {forma.escala === '5x2' ? (
            <Opcoes
              id={`${ID}-intervalo`}
              rotulo="Intervalo"
              valor={forma.intervaloMin}
              aoMudar={(v) => mudar({ intervaloMin: v })}
              opcoes={[
                { v: 60, rotulo: '1 h' },
                { v: 90, rotulo: '1 h 30 min' },
                { v: 120, rotulo: '2 h' },
              ]}
            />
          ) : (
            <Opcoes
              id={`${ID}-intervalo`}
              rotulo="Intervalo"
              valor={forma.intervaloPago ? 'pago' : 'tirado'}
              aoMudar={(v) => mudar({ intervaloMin: 60, intervaloPago: v === 'pago' })}
              opcoes={[
                { v: 'tirado', rotulo: '1 h' },
                { v: 'pago', rotulo: 'Pago no lugar do descanso' },
              ]}
            />
          )}
          {vista && <p className="text-sm">{vista.contas.trabalho}</p>}
        </section>

        <section aria-labelledby={`${ID}-salario-titulo`} className="space-y-2">
          <h3 id={`${ID}-salario-titulo`} className="font-display text-base font-bold">
            Salário
          </h3>
          <div className="space-y-1.5 sm:max-w-[16rem]">
            <label htmlFor={`${ID}-salario`} className="text-sm font-semibold">
              Salário do mês, em R$
            </label>
            <InputMoeda id={`${ID}-salario`} value={forma.salario} onChange={(v) => mudar({ salario: v })} />
          </div>
          {vista && vista.contas.linhas.length > 0 && (
            <dl className="divide-y divide-border rounded-md border border-border text-sm">
              {vista.contas.linhas.map((l) => (
                <div key={l.rotulo} className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 px-3 py-2">
                  <dt className="min-w-0 break-words">{l.rotulo}</dt>
                  <dd className="font-mono font-bold">{l.valor}</dd>
                </div>
              ))}
            </dl>
          )}
          <p className={`text-xs ${texto2}`}>O salário vai em número, não em texto livre: é assim que o Regem confere o piso e a hora.</p>
        </section>

        <section aria-labelledby={`${ID}-confere`} className="space-y-3" aria-busy={conferindo}>
          <h3 id={`${ID}-confere`} className="font-display text-base font-bold">
            O que o Regem confere
          </h3>
          {erro ? (
            <div className="space-y-2 rounded-md border-l-4 border-destructive bg-destructive/10 px-3 py-2 text-sm" role="alert">
              <p>{erro.deRede ? `Não deu para conferir agora. ${erro.texto}` : erro.texto}</p>
              {erro.deRede && (
                <Button type="button" variant="outline" size="sm" onClick={() => setTentativa((n) => n + 1)}>
                  Tentar de novo
                </Button>
              )}
            </div>
          ) : !vista ? (
            <p className={`text-sm ${texto2}`} role="status">
              Conferindo…
            </p>
          ) : (
            <div className={cn('space-y-3 motion-safe:transition-opacity', velha && 'opacity-60')}>
              {naoPassa.length > 0 && (
                <div className="rounded-md border-l-4 border-destructive bg-destructive/10 px-3 py-2 text-sm" role="status">
                  <p className="font-bold">A vaga não é publicada</p>
                  <p>{naoPassa.join(' ')}</p>
                </div>
              )}
              <ul className="space-y-2">
                {vista.itens.map((it) => {
                  const m = marcaDo(it);
                  return (
                    <li key={it.codigo} className="flex gap-3 rounded-md border border-border px-3 py-2 text-sm">
                      <span className={cn('w-4 flex-none text-center font-bold', m.cor)} aria-hidden="true">
                        {m.sinal}
                      </span>
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="break-words font-semibold">
                          <span className="sr-only">{m.rotulo}: </span>
                          {it.titulo}
                        </p>
                        <p className="break-words">{it.detalhe}</p>
                        {it.conserto && (
                          <Button type="button" variant="outline" size="sm" onClick={() => consertar(it)}>
                            {it.conserto.rotulo}
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
              {semAcordo && (
                <p className="text-sm">
                  O acordo coletivo se cadastra em{' '}
                  <Link href="/contratacao" className="font-semibold text-primary underline-offset-2 hover:underline">
                    Pessoas › Contratação › Ajustes
                  </Link>
                  , com o arquivo assinado.
                </p>
              )}
              <p id={`${ID}-rodape`} className={cn('text-sm font-semibold', vista.publicavel ? 'text-ok' : 'text-destructive')} role="status">
                {vista.rodape}
              </p>
            </div>
          )}
        </section>
      </div>
    </Gaveta>
  );
}
