'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiAgenda } from '@/lib/api-agenda-obrigacoes';
import {
  avisoDoContato,
  faltaNasRespostas,
  quemEQuando,
  RESPOSTAS_DO_CONTADOR,
  respostasDoServidor,
  respostasNovas,
  type Disse,
  type ItemDoMes,
  type MesDoContador,
  type RespostasDoMes,
} from '@/lib/agenda-obrigacoes';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { BOTAO_DO_PE, ComTelefone, Faixa, Par, Pares, Secao } from '../contas/pecas';
import { abrirOWhatsapp } from './abrir-whatsapp';
import { UmaPergunta } from './quadros';

// O MÊS QUE O CONTADOR CONFERE (AO-3): o texto vai pronto pelo WhatsApp da pessoa, sem nenhum valor, e a resposta dele é anotada data por
// data. Cada resposta já muda a agenda. O mês só fica conferido quando não falta nenhuma.

type Estado = { tipo: 'carregando' } | { tipo: 'erro'; msg: string } | { tipo: 'pronto'; m: MesDoContador };

function Resposta({ i, r, id, desligado, aoMudar }: { i: ItemDoMes; r: { disse: Disse | ''; data: string }; id: string; desligado: boolean; aoMudar: (v: { disse: Disse | ''; data: string }) => void }) {
  return (
    <li className="min-w-0 space-y-2 border-t border-border pt-3">
      <div className="min-w-0 text-sm">
        <b className="block break-words font-semibold">
          {i.nome} ({i.escopo})
        </b>
        <span className="block break-words">
          {i.quando}
          {i.porque && <span className={`block text-xs ${texto2}`}>{i.porque}</span>}
        </span>
      </div>
      <div className="flex min-w-0 flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-48 space-y-1">
          <Label htmlFor={`${id}-disse`}>O que o contador disse</Label>
          <Select id={`${id}-disse`} value={r.disse} disabled={desligado} onChange={(e) => aoMudar({ ...r, disse: e.target.value as Disse | '' })}>
            <option value="" disabled={!!i.disse}>
              Ainda não respondeu
            </option>
            {RESPOSTAS_DO_CONTADOR.map((o) => (
              <option key={o.v} value={o.v}>
                {o.rotulo}
              </option>
            ))}
          </Select>
        </div>
        {r.disse === 'outra_data' && (
          <div className="min-w-0 basis-44 space-y-1">
            <Label htmlFor={`${id}-data`}>A data que ele passou</Label>
            <Input id={`${id}-data`} type="date" value={r.data} disabled={desligado} onChange={(e) => aoMudar({ ...r, data: e.target.value })} />
          </div>
        )}
      </div>
      {i.disse && i.contador && <p className={`text-xs ${texto2}`}>Anotado {quemEQuando(i.contador)}</p>}
    </li>
  );
}

export function GavetaDoMes({ mes, nome, aoFechar, aoMudar, aoAjustes }: {
  mes: string;
  nome: string;
  aoFechar: () => void;
  aoMudar: () => void;
  aoAjustes: () => void;
}) {
  const id = useId();
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [r, setR] = useState<RespostasDoMes>({});
  const [enviando, setEnviando] = useState<'' | 'mandar' | 'guardar'>('');
  const [erro, setErro] = useState('');
  /** O que a pessoa já marcou e não guardou fica, mesmo quando a agenda muda no meio e o mês é lido de novo. */
  const mexidas = useRef(new Set<string>());
  const ler = useRef(soAMaisNova()).current;
  const chegou = useCallback((m: MesDoContador) => {
    setEstado({ tipo: 'pronto', m });
    setR((antes) => ({ ...respostasDoServidor(m.itens), ...Object.fromEntries(Object.entries(antes).filter(([k]) => mexidas.current.has(k))) }));
  }, []);
  const carregar = useCallback(() => {
    setEstado((e) => (e.tipo === 'pronto' ? e : { tipo: 'carregando' }));
    void ler(
      () => apiAgenda.mes(mes),
      chegou,
      (e) => setEstado((antes) => (antes.tipo === 'pronto' ? antes : { tipo: 'erro', msg: handleApiError(e, 'Não consegui abrir este mês agora.') })),
    );
  }, [mes, ler, chegou]);
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);

  const m = estado.tipo === 'pronto' ? estado.m : null;
  const novas = m ? respostasNovas(m.itens, r) : [];
  const falta = faltaNasRespostas(novas);
  const aviso = m ? avisoDoContato(m.contato) : null;
  const semResposta = m ? m.itens.filter((i) => !r[i.id]?.disse) : [];

  const mandar = async () => {
    if (enviando) return;
    setEnviando('mandar');
    setErro('');
    try {
      chegou(await abrirOWhatsapp(() => apiAgenda.mandeiOMes(mes)));
      toast.success('O texto está pronto no WhatsApp. Falta você enviar.', 7000);
      aoMudar();
    } catch (e) {
      setErro(handleApiError(e, 'Não consegui preparar a mensagem agora. Tente de novo.'));
      if (e instanceof ApiError && e.status === 409) carregar();
    } finally {
      setEnviando('');
    }
  };
  const guardar = async () => {
    if (!m || enviando || falta || !novas.length) return;
    setEnviando('guardar');
    setErro('');
    try {
      const s = await apiAgenda.conferirOMes(mes, novas, m.versao);
      mexidas.current.clear();
      chegou(s);
      toast.success(s.concluida ? `O mês de ${s.nome} está conferido.` : `Anotado. ${s.faltam === 1 ? 'Falta 1 resposta' : `Faltam ${s.faltam} respostas`}.`);
      aoMudar();
    } catch (e) {
      setErro(handleApiError(e, 'Não consegui anotar agora. Nada foi mudado. Tente de novo.'));
      // A agenda do mês mudou no meio: ela é lida de novo, e o que a pessoa marcou continua marcado.
      if (e instanceof ApiError && e.status === 409) carregar();
    } finally {
      setEnviando('');
    }
  };
  const mudar = (item: string, v: { disse: Disse | ''; data: string }) => {
    mexidas.current.add(item);
    setErro('');
    setR((a) => ({ ...a, [item]: v }));
  };
  const tudoCerto = () => {
    for (const i of semResposta) mexidas.current.add(i.id);
    setR((a) => ({ ...a, ...Object.fromEntries(semResposta.map((i) => [i.id, { disse: 'confere' as const, data: '' }])) }));
  };

  return (
    <Gaveta
      titulo={`O mês com o contador: ${m?.nome ?? nome}`}
      aoFechar={aoFechar}
      voltarPara="agenda-titulo"
      media
      rodape={
        <>
          <Button type="button" variant="outline" disabled={!!enviando} onClick={aoFechar}>
            Fechar
          </Button>
          {!!m?.itens.length && (
            <Button type="button" className={BOTAO_DO_PE} disabled={!novas.length || !!falta || !!enviando} onClick={() => void guardar()}>
              {enviando === 'guardar' ? 'Um instante…' : novas.length > 1 ? `Guardar as ${novas.length} respostas` : 'Guardar a resposta'}
            </Button>
          )}
        </>
      }
    >
      {estado.tipo === 'carregando' && (
        <div aria-busy="true">
          <p className="sr-only" role="status">
            Carregando o mês…
          </p>
          <SkeletonList rows={4} />
        </div>
      )}
      {estado.tipo === 'erro' && (
        <div role="alert" className="space-y-3 text-sm">
          <p className="break-words">{estado.msg}</p>
          <Button type="button" variant="outline" onClick={carregar}>
            Tentar de novo
          </Button>
        </div>
      )}
      {m && (
        <div className="space-y-4 text-sm" data-mes={m.mes}>
          {m.conferida ? (
            <Faixa tom="ok" titulo="Conferido com o contador">
              Anotado {quemEQuando(m.conferida)}
            </Faixa>
          ) : (
            <p className="break-words">
              O contador confere as datas do mês antes de cada uma chegar. {m.mandada ? `Mandado ${quemEQuando(m.mandada)}. ` : ''}
              {m.faltam > 0 && (m.faltam === 1 ? 'Falta 1 resposta.' : `Faltam ${m.faltam} respostas.`)}
            </p>
          )}
          <Secao titulo="A mensagem para ele">
            {aviso && (
              <Faixa tom={aviso.tom} titulo={aviso.titulo}>
                {aviso.texto}
              </Faixa>
            )}
            <Pares>
              <Par rotulo="Para">
                {m.para ?? 'Contador'}
                {m.numero && (
                  <span className="block font-semibold">
                    <ComTelefone texto={m.numero} />
                  </span>
                )}
              </Par>
              <Par rotulo="Por onde">Pelo seu WhatsApp, com o texto pronto. Quem envia é você.</Par>
            </Pares>
            <details className="rounded-md border border-border bg-secondary px-3 py-2">
              <summary className="min-h-9 cursor-pointer py-1 font-semibold">Ler a mensagem</summary>
              <p className="whitespace-pre-wrap break-words py-2 text-xs">{m.mensagem}</p>
            </details>
            {m.contato === 'mudou' || m.contato === 'falta' ? (
              <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoAjustes}>
                Ir aos ajustes
              </Button>
            ) : (
              <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={!!enviando} onClick={() => void mandar()}>
                {enviando === 'mandar' ? 'Um instante…' : m.mandada ? 'Mandar de novo pelo WhatsApp' : 'Abrir o WhatsApp'}
              </Button>
            )}
          </Secao>
          {m.perguntas.length > 0 && (
            <Secao titulo="As perguntas de uma vez só">
              <p className={texto2}>Vão junto com o mês. Anote aqui o que o contador respondeu.</p>
              <div className="space-y-4">
                {m.perguntas.map((p) => (
                  <UmaPergunta
                    key={`${p.lugar}-${p.pergunta}`}
                    p={p}
                    varias={new Set(m.perguntas.map((x) => x.lugar)).size > 1}
                    doContador
                    aoResponder={() => {
                      aoMudar();
                      carregar();
                    }}
                  />
                ))}
              </div>
            </Secao>
          )}
          <Secao titulo="O que ele respondeu">
            {m.itens.length ? (
              <>
                {semResposta.length > 1 && (
                  <Button type="button" variant="outline" size="sm" className="h-auto min-h-9 whitespace-normal" disabled={!!enviando} onClick={tudoCerto}>
                    Ele disse que as {semResposta.length} datas conferem
                  </Button>
                )}
                <ul className="space-y-3">
                  {m.itens.map((i, n) => (
                    <Resposta key={i.id} i={i} r={r[i.id] ?? { disse: '', data: '' }} id={`${id}-${n}`} desligado={!!enviando} aoMudar={(v) => mudar(i.id, v)} />
                  ))}
                </ul>
              </>
            ) : (
              <p className={texto2}>Nenhuma data neste mês.</p>
            )}
            {falta && <p className={`text-xs ${texto2}`}>{falta}</p>}
          </Secao>
          {erro && (
            <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
              {erro}
            </p>
          )}
        </div>
      )}
    </Gaveta>
  );
}
