'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiAgenda } from '@/lib/api-agenda-obrigacoes';
import { apiPacote } from '@/lib/api-pacote-contador';
import { corpoDaGuia, faltaNaGuia, formularioDaLeitura, GUIA_EM_BRANCO, type ComGuia, type FormularioDaGuia, type GuiaMandada } from '@/lib/agenda-obrigacoes';
import { nomeQueCabe, pedeReler, type GuiaAberta } from '@/lib/pacote-contador';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { BOTAO_DO_PE, Faixa } from '../contas/pecas';
import { AteQuando, NaoEIsto, verOArquivo } from '../pacote/do-escritorio';
import { CamposDaGuia } from './campos-da-guia';
import { erroAoConferir, OErroDaGuia, useResultadoDaGuia, type ErroDaGuia } from './resultado-da-guia';

// A GUIA QUE O ESCRITÓRIO MANDOU PELA PÁGINA DO PACOTE (PC-11; protótipo `mockups/regem-pacote-do-contador.html`): o arquivo de um lado, os campos lidos do outro e, conferidos,
// a guia contra a agenda, como em "Enviar a guia". A leitura acontece quando a pessoa abre, uma vez por arquivo. Nada é guardado antes de "Conferir e guardar", e lançar
// continua pedindo o PIN.

type Passo = 'lendo' | 'nao_abriu' | 'parou' | 'campos' | 'resultado';
/** O arquivo já não está para conferir: não há o que tentar de novo. */
const ACABOU = ['ARQUIVO_NAO_ENCONTRADO', 'ARQUIVO_APAGADO', 'JA_CONFERIDA'];

/** Quem mandou, quando, e até quando o arquivo fica. */
function OArquivo({ v }: { v: GuiaAberta['volta'] }) {
  return (
    <section aria-label="O arquivo" className="min-w-0 space-y-2 rounded-md border border-border bg-secondary p-3">
      <p title={v.nome} className="[overflow-wrap:anywhere]">
        <b className="font-semibold">{nomeQueCabe(v.nome)}</b> <span className={`text-xs ${texto2}`}>({v.tamanho})</span>
      </p>
      <p className={`break-words text-xs ${texto2}`}>{v.frase}</p>
      <AteQuando sai={v.sai} />
      <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal" onClick={() => void verOArquivo(v)}>
        Abrir o arquivo
      </Button>
      <p className={`break-words text-xs ${texto2}`}>Abre em outra aba. Deixe os dois lado a lado para conferir.</p>
    </section>
  );
}

export function GavetaDoEscritorio({ id, comGuia, hoje, aoFechar, aoMudar, aoAbrir, aoAjustes }: {
  id: string;
  comGuia: readonly ComGuia[];
  hoje: string;
  aoFechar: () => void;
  /** A agenda ou o que chegou mudou: ler de novo. */
  aoMudar: () => void;
  aoAbrir: (id: string) => void;
  aoAjustes: () => void;
}) {
  const [passo, setPasso] = useState<Passo>('lendo');
  const [aberta, setAberta] = useState<GuiaAberta | null>(null);
  const [f, setF] = useState<FormularioDaGuia>(GUIA_EM_BRANCO);
  const [r, setR] = useState<GuiaMandada | null>(null);
  const [frase, setFrase] = useState('');
  const [erro, setErro] = useState<ErroDaGuia | null>(null);
  const [acabou, setAcabou] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [devolvendo, setDevolvendo] = useState(false);
  const mudou = useRef(aoMudar);
  mudou.current = aoMudar;

  const viva = useRef(true);
  useEffect(() => {
    viva.current = true;
    return () => {
      viva.current = false;
    };
  }, []);
  const abrir = useCallback(async () => {
    setErro(null);
    setPasso('lendo');
    try {
      const a = await apiPacote.abrirGuia(id);
      if (!viva.current) return;
      setAberta(a);
      setF(formularioDaLeitura(a.lida, GUIA_EM_BRANCO));
      setPasso(a.lida.especie === 'guia' || a.lida.especie === 'sem_leitura' ? 'campos' : 'parou');
      // Era papel de saúde: o arquivo já saiu, e a lista o perdeu.
      if (a.apagou) mudou.current();
    } catch (e) {
      if (!viva.current) return;
      setErro({ texto: handleApiError(e, 'Não consegui abrir a guia agora. Nada se perdeu. Tente de novo.') });
      setPasso('nao_abriu');
      const code = e instanceof ApiError ? e.code : undefined;
      setAcabou(!!code && ACABOU.includes(code));
      if (pedeReler(code)) mudou.current();
    }
  }, [id]);
  // Uma abertura é uma leitura: ela não se pede duas vezes.
  const pediu = useRef(false);
  useEffect(() => {
    if (pediu.current) return;
    pediu.current = true;
    void abrir();
  }, [abrir]);

  // O foco acompanha o passo: quem usa leitor de tela ouve onde está.
  const alto = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (passo !== 'lendo') alto.current?.focus();
  }, [passo]);

  const conferir = async (obrigacaoId = f.obrigacaoId) => {
    if (enviando || !aberta) return;
    setEnviando(true);
    setErro(null);
    try {
      const corpo = { ...f, obrigacaoId };
      // Depois de guardada, a guia é da agenda, com o arquivo: mudar de obrigação já é pelo caminho dela.
      const c = r?.guardada ? { guia: await apiAgenda.registrarGuia(corpoDaGuia(corpo, r.guia.fotoRef)), frase: '' } : await apiPacote.conferirGuia(id, { versao: aberta.volta.versao, guia: corpoDaGuia(corpo, null) });
      setF(corpo);
      setR(c.guia);
      setFrase(c.frase);
      setPasso('resultado');
      aoMudar();
    } catch (e) {
      setErro(erroAoConferir(e));
      if (pedeReler(e instanceof ApiError ? e.code : undefined)) aoMudar();
    } finally {
      setEnviando(false);
    }
  };
  const guardarNaFolha = async () => {
    if (enviando || !aberta) return;
    setEnviando(true);
    setErro(null);
    try {
      const feito = await apiPacote.guardarNaFolha(id, aberta.volta.versao);
      toast.success(feito.frase, 6000);
      aoMudar();
      aoFechar();
    } catch (e) {
      setErro({ texto: handleApiError(e, 'O Regem não respondeu agora. Tente de novo.') });
      if (pedeReler(e instanceof ApiError ? e.code : undefined)) aoMudar();
    } finally {
      setEnviando(false);
    }
  };
  const resultado = useResultadoDaGuia({ r, obrigacaoId: f.obrigacaoId, alto, enviando, semGuardar: frase || undefined, aoFechar, aoMudar, aoAbrir, aoAjustes, aoConferirLa: (outra) => void conferir(outra) });

  const lida = aberta?.lida;
  const opcoes = [...comGuia];
  if (lida?.obrigacao && !opcoes.some((c) => c.id === lida.obrigacao?.id)) opcoes.push(lida.obrigacao);
  const falta = faltaNaGuia(f);
  const naoEIsto = (
    <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={enviando} onClick={() => setDevolvendo(true)}>
      Não é isto
    </Button>
  );
  const fechar = (
    <Button type="button" variant="outline" onClick={aoFechar}>
      Fechar
    </Button>
  );
  const seForDaFolha = aberta?.daFolha && (
    <div className="min-w-0 space-y-2 rounded-md border border-border p-3">
      <p className="break-words">
        <b className="font-semibold">É um contracheque?</b> {aberta.daFolha}
      </p>
      <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal" disabled={enviando} onClick={() => void guardarNaFolha()}>
        É da folha: guardar como contracheque
      </Button>
    </div>
  );

  let corpo: React.ReactNode = null;
  let pe: React.ReactNode = fechar;
  if (passo === 'lendo')
    corpo = (
      <div aria-busy="true" className="space-y-4">
        <p role="status">Lendo a guia… Leva alguns segundos. Nada é guardado agora.</p>
        <SkeletonList rows={3} />
      </div>
    );
  else if (passo === 'nao_abriu') {
    corpo = (
      <h3 ref={alto} tabIndex={-1} className="font-display text-base font-bold outline-none">
        A guia não abriu
      </h3>
    );
    if (!acabou)
      pe = (
        <>
          {fechar}
          <Button type="button" onClick={() => void abrir()}>
            Tentar de novo
          </Button>
        </>
      );
  } else if (passo === 'resultado') {
    corpo = (
      <>
        {r?.guardada && frase && (
          <p role="status" className="break-words font-semibold">
            {frase}
          </p>
        )}
        {resultado.corpo}
      </>
    );
    pe = (
      <>
        {!r?.guardada && (
          <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={enviando} onClick={() => setPasso('campos')}>
            Voltar aos campos
          </Button>
        )}
        {resultado.pe}
      </>
    );
  } else if (aberta && lida) {
    const campos = passo === 'campos';
    corpo = (
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        {!aberta.apagou && <OArquivo v={aberta.volta} />}
        <div className={`min-w-0 space-y-4 ${aberta.apagou ? 'lg:col-span-2' : ''}`}>
          <h3 ref={alto} tabIndex={-1} className={campos ? 'font-display text-base font-bold outline-none' : 'sr-only'}>
            {!campos ? lida.titulo : lida.especie === 'guia' ? 'O que o Regem leu' : 'Os campos da guia'}
          </h3>
          <Faixa tom={lida.especie === 'guia' ? 'info' : 'aviso'} titulo={lida.titulo}>
            {lida.texto}
          </Faixa>
          {lida.avisos.map((a) => (
            <Faixa key={a} tom="aviso">
              {a}
            </Faixa>
          ))}
          {seForDaFolha}
          {campos && (
            <CamposDaGuia
              f={f}
              opcoes={opcoes}
              hoje={hoje}
              aoMudar={(novos) => {
                setErro(null);
                setF((a) => ({ ...a, ...novos }));
              }}
            />
          )}
        </div>
      </div>
    );
    if (campos)
      pe = (
        <>
          {naoEIsto}
          <Button type="button" className={BOTAO_DO_PE} disabled={!!falta || enviando} onClick={() => void conferir()}>
            {enviando ? 'Conferindo…' : 'Conferir e guardar'}
          </Button>
        </>
      );
    else if (!aberta.apagou)
      pe = (
        <>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={enviando} onClick={() => setPasso('campos')}>
            Preencher à mão
          </Button>
          {naoEIsto}
        </>
      );
  }

  return (
    <>
      <Gaveta titulo="A guia que o escritório mandou" aoFechar={aoFechar} voltarPara="agenda-titulo" larga rodape={pe}>
        <div className="space-y-4 text-sm" data-passo={passo}>
          {corpo}
          {erro && <OErroDaGuia erro={erro} aoAbrir={aoAbrir} />}
        </div>
      </Gaveta>
      {resultado.dialogo}
      {devolvendo && aberta && (
        <NaoEIsto
          v={aberta.volta}
          voltarPara="agenda-titulo"
          aoFechar={() => setDevolvendo(false)}
          aoFeito={() => {
            aoMudar();
            aoFechar();
          }}
          aoReler={() => {
            aoMudar();
            aoFechar();
          }}
        />
      )}
    </>
  );
}
