'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { distApi } from '@/lib/api';
import { Gaveta } from '@/components/ui/sobreposto';
import {
  type AchadoAberto,
  type EventoDoAchado,
  type FilaDoHub,
  type SituacaoDoAchado,
  Bloco,
  CAMPO,
  LinkDeFora,
  NEUTRO,
  PRIMARIO,
  ROTULO_DA_SITUACAO,
  Selo,
  SeloDaGravidade,
  SeloDaSituacao,
  TextoDoVigia,
  mensagemDe,
  onde,
  plural,
  quando,
  rotuloDoLink,
} from './comum';

// Um achado do vigia (VG-7): onde, o que acontece, a prova, a correção sugerida, as voltas que o viram, o histórico e a
// decisão — "Virou tarefa" (link opcional), "Corrigido" (link opcional), "Não se aplica" (motivo obrigatório) e
// "Desfazer a decisão". A decisão leva a situação que a gaveta mostrou: se mudou no meio, o servidor recusa (409) e a
// gaveta relê. Com a lista na fila do hub (mig 597), a gaveta só mostra: no lugar dos botões, o código de lá e o atalho.

type Decisao = 'tarefa' | 'corrigido' | 'nao_se_aplica';
const ATENCAO: SituacaoDoAchado[] = ['novo', 'voltou'];
const letras = (t: string) => (t.match(/\p{L}/gu) ?? []).length;

function textoDoEvento(e: EventoDoAchado, voltas: AchadoAberto['voltas']): string {
  const daVolta = e.volta ? voltas.find((v) => v.id === e.volta) : undefined;
  if (e.oque === 'chegou') return daVolta ? `Chegou na volta de ${quando(daVolta.iniciadaEm)}` : 'Chegou numa volta do vigia';
  if (e.oque === 'voltou') return daVolta ? `Voltou: achado de novo na volta de ${quando(daVolta.iniciadaEm)}, depois de corrigido` : 'Voltou: achado de novo depois de corrigido';
  if (e.oque === 'email') return `E-mail à Diretoria (${plural(Number(e.pessoas ?? 0), 'pessoa', 'pessoas')})`;
  if (e.oque === 'desfez') return `${e.quem ?? 'Alguém'} desfez a decisão (voltou a "${ROTULO_DA_SITUACAO[e.para as SituacaoDoAchado] ?? e.para}")`;
  const para = ROTULO_DA_SITUACAO[e.para as SituacaoDoAchado] ?? e.para;
  return `${para} por ${e.quem ?? 'alguém'}${e.motivo ? `: ${e.motivo}` : ''}`;
}

export function GavetaDoAchado({ id, tituloDaLista, fila, aoFechar, aoMudar }: { id: string; tituloDaLista: string; fila: FilaDoHub | null; aoFechar: () => void; aoMudar: () => void }) {
  const idLink = useId();
  const idMotivo = useId();
  const idDicaMotivo = useId();
  const [a, setA] = useState<AchadoAberto | null>(null);
  const [erroLeitura, setErroLeitura] = useState('');
  const [escolha, setEscolha] = useState<Decisao | null>(null);
  const [link, setLink] = useState('');
  const [motivo, setMotivo] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');
  const [feito, setFeito] = useState('');
  const leitura = useRef(0);

  const ler = useCallback(async () => {
    const vez = ++leitura.current;
    setErroLeitura('');
    try {
      const r = (await distApi.vigiaCodigoAchado(id)) as AchadoAberto;
      if (vez === leitura.current) setA(r);
    } catch (e) {
      if (vez === leitura.current) setErroLeitura(mensagemDe(e, 'Não consegui abrir o achado.'));
    }
  }, [id]);

  useEffect(() => {
    void ler();
  }, [ler]);

  function escolher(d: Decisao | null) {
    setEscolha(d);
    setLink('');
    setMotivo('');
    setErro('');
    setFeito('');
  }

  async function enviar(decisao: Decisao | 'desfazer') {
    if (!a) return;
    setOcupado(true);
    setErro('');
    setFeito('');
    try {
      const corpo: { decisao: string; de: string; link?: string; motivo?: string } = { decisao, de: a.situacao };
      if ((decisao === 'tarefa' || decisao === 'corrigido') && link.trim()) corpo.link = link.trim();
      if (decisao === 'nao_se_aplica') corpo.motivo = motivo.trim();
      await distApi.decidirAchadoDoVigia(a.id, corpo);
      setFeito(decisao === 'desfazer' ? 'Decisão desfeita: o achado voltou a pedir atenção.' : `Gravado: ${ROTULO_DA_SITUACAO[decisao]}.`);
      setEscolha(null);
      setLink('');
      setMotivo('');
      aoMudar();
      await ler();
    } catch (e) {
      setErro(mensagemDe(e, 'Não consegui gravar a decisão.'));
      // Mudou no meio (409) ou outra recusa: relê para a gaveta mostrar como está agora.
      await ler();
    } finally {
      setOcupado(false);
    }
  }

  const atencao = a ? ATENCAO.includes(a.situacao) : false;
  const opcoes: Decisao[] = a ? (['tarefa', 'corrigido', 'nao_se_aplica'] as Decisao[]).filter((d) => d !== a.situacao) : [];
  const motivoOk = letras(motivo.trim()) >= 10;
  const linkOk = !link.trim() || /^https:\/\/\S+$/.test(link.trim());
  const primeiraNaNuvem = a?.voltas.find((v) => v.linkDaSessao)?.linkDaSessao ?? null;

  const atalho = a && fila && (
    <>
      <span className="text-xs text-slate-300">A decisão é na fila do hub{a.hubCodigo ? `: achado ${a.hubCodigo}` : ''}.</span>
      {fila.endereco && (
        <a href={fila.endereco} target="_blank" rel="noopener noreferrer" className={NEUTRO}>
          Abrir a fila de achados ↗
        </a>
      )}
    </>
  );
  const rodape = a && !escolha && (
    <>
      {!atencao && (
        <button type="button" className={NEUTRO} disabled={ocupado} onClick={() => void enviar('desfazer')}>
          Desfazer a decisão
        </button>
      )}
      {opcoes.map((d) => (
        <button key={d} type="button" className={NEUTRO} disabled={ocupado} onClick={() => escolher(d)}>
          {ROTULO_DA_SITUACAO[d]}
        </button>
      ))}
    </>
  );

  return (
    <Gaveta titulo={a?.titulo ?? tituloDaLista} aoFechar={aoFechar} rodape={(fila ? atalho : rodape) || undefined}>
      <div className="space-y-4 text-sm">
        {!a && !erroLeitura && <p className="text-slate-400">Abrindo o achado…</p>}
        {erroLeitura && (
          <div className="space-y-2" role="alert">
            <p className="text-red-300">{erroLeitura}</p>
            <button type="button" className={NEUTRO} onClick={() => void ler()}>
              Tentar de novo
            </button>
          </div>
        )}
        {a && (
          <>
            <p className="flex flex-wrap gap-2">
              <SeloDaGravidade g={a.gravidade} />
              {a.tipo === 'suspeita' && <Selo tom="neutro">Suspeita</Selo>}
              <SeloDaSituacao s={a.situacao} />
              <span className="text-xs text-slate-400">{plural(a.vezes, 'vez', 'vezes')} · desde {quando(a.primeiroEm)}</span>
            </p>
            <Bloco titulo="Onde">
              <p className="break-all font-mono text-xs text-slate-200">{onde(a)}</p>
              {a.regra && <p className="mt-1 text-slate-300">Regra: {a.regra}</p>}
            </Bloco>
            {a.cenario && (
              <Bloco titulo="O que acontece">
                <p className="whitespace-pre-wrap break-words text-slate-200">{a.cenario}</p>
              </Bloco>
            )}
            <Bloco titulo={a.tipo === 'suspeita' ? 'Por que é suspeita' : 'A prova'}>
              {a.prova ? <TextoDoVigia texto={a.prova} /> : <p className="text-slate-400">{a.tipo === 'suspeita' ? 'O vigia não conseguiu provar: confira à mão antes de corrigir.' : 'O vigia não mandou a prova.'}</p>}
            </Bloco>
            {a.correcao && (
              <Bloco titulo="A correção sugerida">
                <p className="whitespace-pre-wrap break-words text-slate-200">{a.correcao}</p>
              </Bloco>
            )}
            <Bloco titulo="Visto nas voltas">
              {a.voltas.length ? (
                <ul className="space-y-1 text-slate-200">
                  {a.voltas.map((v) => (
                    <li key={v.id} className="break-words">
                      <span className="font-mono">{quando(v.iniciadaEm)}</span> · {v.tipo === 'funda' ? 'funda' : 'curta'}
                      {v.commits.length ? ` · ${v.commits.map((c) => c.sha.slice(0, 7)).join(', ')}` : ' · sem commit novo'}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-slate-400">Nenhuma volta guardada.</p>
              )}
              {primeiraNaNuvem && (
                <p className="mt-1.5 text-xs">
                  <LinkDeFora href={primeiraNaNuvem}>Abrir a volta mais nova na nuvem da Anthropic ↗</LinkDeFora>
                </p>
              )}
            </Bloco>
            {a.decididoEm && (
              <Bloco titulo="Decisão">
                <p className="text-slate-200">
                  {ROTULO_DA_SITUACAO[a.situacao]}
                  {a.decididoPor ? ` por ${a.decididoPor}` : ''} em {quando(a.decididoEm)}.
                </p>
                {a.decisaoLink && (
                  <p className="text-xs">
                    <LinkDeFora href={a.decisaoLink}>{rotuloDoLink(a.decisaoLink)} ↗</LinkDeFora>
                  </p>
                )}
                {a.decisaoMotivo && <p className="whitespace-pre-wrap break-words text-xs text-slate-300">{a.decisaoMotivo}</p>}
              </Bloco>
            )}
            <Bloco titulo="Histórico">
              {a.historico.length ? (
                <ul className="space-y-1 text-slate-200">
                  {[...a.historico].reverse().map((e, i) => (
                    <li key={`${e.em}-${e.oque}-${i}`} className="break-words">
                      {textoDoEvento(e, a.voltas)} · <span className="font-mono text-xs text-slate-400">{quando(e.em)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-slate-400">Sem histórico.</p>
              )}
            </Bloco>
            {escolha && !fila && (
              <div className="space-y-3 rounded-xl border border-slate-700 p-3">
                <p className="font-semibold text-slate-100">{ROTULO_DA_SITUACAO[escolha]}</p>
                {escolha !== 'nao_se_aplica' ? (
                  <div>
                    <label htmlFor={idLink} className="text-xs text-slate-300">
                      {escolha === 'tarefa' ? 'Link do PR ou da tarefa (opcional)' : 'Link do PR que corrigiu (opcional)'}
                    </label>
                    <input id={idLink} type="url" inputMode="url" value={link} onChange={(e) => setLink(e.target.value)} maxLength={300} placeholder="https://github.com/…/pull/1702" className={`${CAMPO} mt-1`} />
                    {escolha === 'corrigido' && <p className="mt-1 text-xs text-slate-400">Se o vigia achar o mesmo de novo, ele volta como &quot;Voltou&quot; e avisa.</p>}
                    {!linkOk && <p className="mt-1 text-xs text-red-300">O link tem de começar com https://</p>}
                  </div>
                ) : (
                  <div>
                    <label htmlFor={idMotivo} className="text-xs text-slate-300">
                      Por que não se aplica (obrigatório)
                    </label>
                    <textarea id={idMotivo} value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={1000} rows={3} aria-describedby={idDicaMotivo} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 p-2.5 text-sm text-slate-100" />
                    <p id={idDicaMotivo} className="mt-1 text-xs text-slate-400">
                      No mínimo 10 letras. O vigia pode achar o mesmo de novo: aqui ele conta as vezes, mas não avisa mais.
                    </p>
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={PRIMARIO} disabled={ocupado || !linkOk || (escolha === 'nao_se_aplica' && !motivoOk)} onClick={() => void enviar(escolha)}>
                    {ocupado ? 'Gravando…' : 'Salvar a decisão'}
                  </button>
                  <button type="button" className={NEUTRO} disabled={ocupado} onClick={() => escolher(null)}>
                    Cancelar
                  </button>
                </div>
              </div>
            )}
            {erro && (
              <p className="text-red-300" role="alert">
                {erro}
              </p>
            )}
            {feito && (
              <p className="text-emerald-300" role="status">
                {feito}
              </p>
            )}
          </>
        )}
      </div>
    </Gaveta>
  );
}
