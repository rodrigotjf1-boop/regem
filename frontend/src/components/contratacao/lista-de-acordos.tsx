'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Selo, texto2 } from '@/components/ui/lista';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { getCategoria } from '@/lib/api';
import { LIMITE_DO_ACORDO, apiContratacao, dataCurta, type AcordoColetivo } from '@/lib/api-contratacao';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';

// A CONVENÇÃO OU O ACORDO COLETIVO em Pessoas › Contratação › Ajustes (frente 1 da contratação, mig 581): o PDF assinado,
// com a vigência e se ele permite a 12x36. A gaveta "Abrir vaga CLT" só publica a 12x36 com um documento que vale hoje e
// permite (CLT, art. 59-A, com a orientação do MTE). O arquivo fica no servidor; baixar passa pela sessão.

type Estado = { tipo: 'carregando' } | { tipo: 'erro' } | { tipo: 'pronto'; acordos: AcordoColetivo[]; presidente: boolean };

const NOME_DO_TIPO: Record<AcordoColetivo['tipo'], string> = { convencao: 'Convenção coletiva', acordo: 'Acordo coletivo' };
const COM_ARTIGO: Record<AcordoColetivo['tipo'], string> = { convencao: 'A convenção coletiva', acordo: 'O acordo coletivo' };

function tamanho(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;
}

export function ListaDeAcordos() {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [enviando, setEnviando] = useState(false);
  const [excluindo, setExcluindo] = useState<AcordoColetivo | null>(null);
  const [baixando, setBaixando] = useState<string | null>(null);
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    ler(
      () => apiContratacao.acordos(),
      (d) => setEstado({ tipo: 'pronto', acordos: d.acordos ?? [], presidente: getCategoria() === 'presidente' }),
      () => setEstado({ tipo: 'erro' }),
    );
  }, [ler]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const baixar = async (a: AcordoColetivo) => {
    setBaixando(a.id);
    try {
      const blob = await apiContratacao.baixarAcordo(a.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = a.arquivoNome;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não deu para baixar o documento agora. Tente de novo.');
    } finally {
      setBaixando(null);
    }
  };

  if (estado.tipo === 'carregando') return <p className={`text-sm ${texto2}`} role="status">Lendo os documentos…</p>;
  if (estado.tipo === 'erro') {
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
        <span className="min-w-0 flex-1 basis-56">Não deu para ler os documentos agora. Nada se perdeu.</span>
        <Button type="button" variant="outline" size="sm" onClick={carregar}>
          Tentar de novo
        </Button>
      </div>
    );
  }

  const { acordos, presidente } = estado;
  return (
    <div className="space-y-3">
      {acordos.length === 0 ? (
        <p className={`text-sm ${texto2}`}>Nenhum documento enviado. Sem a convenção ou o acordo coletivo que permita, a vaga CLT 12x36 não é publicada.</p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {acordos.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 text-sm">
              <div className="min-w-0 flex-1 basis-56 space-y-0.5">
                <p className="break-words font-semibold">
                  {NOME_DO_TIPO[a.tipo]} · {a.permite12x36 ? 'permite a 12x36' : 'não permite a 12x36'}
                </p>
                <p className={`break-words text-xs ${texto2}`}>
                  {a.vigenciaFim ? `Vale de ${dataCurta(a.vigenciaInicio)} a ${dataCurta(a.vigenciaFim)}` : `Vale desde ${dataCurta(a.vigenciaInicio)}, sem data de fim`}
                  {' · '}
                  {a.unidadeId ? (a.loja ?? 'Esta loja') : 'Empresa toda'}
                </p>
                <p className={`break-all text-xs ${texto2}`}>
                  {a.arquivoNome} · {tamanho(a.arquivoBytes)}
                  {a.enviadoPorNome ? ` · enviado por ${a.enviadoPorNome}` : ''} em {dataCurta(a.enviadoEm)}
                </p>
              </div>
              <Selo tom={a.vigente ? 'ok' : 'neutro'}>{a.vigente ? 'Vale hoje' : 'Fora da vigência'}</Selo>
              <span className="flex flex-wrap gap-1">
                <Button type="button" variant="outline" size="sm" onClick={() => baixar(a)} disabled={baixando === a.id} aria-label={`Baixar ${a.arquivoNome}`}>
                  {baixando === a.id ? 'Baixando…' : 'Baixar'}
                </Button>
                {(a.unidadeId || presidente) && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => setExcluindo(a)} aria-label={`Excluir ${a.arquivoNome}`}>
                    Excluir
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      <Button type="button" variant="outline" size="sm" onClick={() => setEnviando(true)}>
        ＋ Enviar documento
      </Button>

      {enviando && (
        <GavetaEnviarAcordo
          aoFechar={() => setEnviando(false)}
          aoEnviar={() => {
            setEnviando(false);
            carregar();
          }}
        />
      )}
      {excluindo && (
        <DialogoExcluirAcordo
          acordo={excluindo}
          aoFechar={() => setExcluindo(null)}
          aoExcluir={() => {
            setExcluindo(null);
            carregar();
          }}
        />
      )}
    </div>
  );
}

/** Botões de escolha única com `aria-pressed` (nenhum marcado de início: a pessoa escolhe). */
function Escolha<T extends string>({ id, rotulo, opcoes, valor, aoMudar }: { id: string; rotulo: string; opcoes: { v: T; rotulo: string }[]; valor: T | null; aoMudar: (v: T) => void }) {
  return (
    <div className="space-y-1.5">
      <p id={id} className="text-sm font-semibold">
        {rotulo}
      </p>
      <div role="group" aria-labelledby={id} className="flex flex-wrap gap-2">
        {opcoes.map((o) => (
          <button
            key={o.v}
            type="button"
            aria-pressed={valor === o.v}
            onClick={() => aoMudar(o.v)}
            className={cn(
              'min-h-11 rounded-md border px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              valor === o.v ? 'border-primary bg-primary/15 font-bold' : 'border-input bg-card hover:bg-secondary',
            )}
          >
            {o.rotulo}
          </button>
        ))}
      </div>
    </div>
  );
}

const ID = 'acordo';

function GavetaEnviarAcordo({ aoFechar, aoEnviar }: { aoFechar: () => void; aoEnviar: () => void }) {
  const [tipo, setTipo] = useState<AcordoColetivo['tipo'] | null>(null);
  const [permite, setPermite] = useState<'sim' | 'nao' | null>(null);
  const [inicio, setInicio] = useState('');
  const [fim, setFim] = useState('');
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [problemaDoArquivo, setProblemaDoArquivo] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');

  const escolherArquivo = (f: File | null) => {
    setArquivo(null);
    setProblemaDoArquivo('');
    if (!f) return;
    const pdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
    if (!pdf) return setProblemaDoArquivo('O documento vai em PDF. Escolha o arquivo .pdf assinado.');
    if (f.size > LIMITE_DO_ACORDO) return setProblemaDoArquivo('O arquivo passa de 5 MB. Mande o PDF com até 5 MB.');
    setArquivo(f);
  };

  const falta = !tipo
    ? 'Escolha se é convenção ou acordo coletivo.'
    : !permite
      ? 'Diga se o documento permite a 12x36.'
      : !inicio
        ? 'Escolha o início da vigência.'
        : fim && fim < inicio
          ? 'O fim da vigência vem depois do início.'
          : !arquivo
            ? 'Escolha o PDF do documento.'
            : '';

  const enviar = async () => {
    if (falta || salvando || !tipo || !permite || !arquivo) return;
    setSalvando(true);
    setErro('');
    try {
      await apiContratacao.enviarAcordo({ tipo, permite12x36: permite === 'sim', vigenciaInicio: inicio, vigenciaFim: fim || null, arquivo });
      toast.success('Documento enviado. A próxima vaga CLT já confere por ele.');
      aoEnviar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não deu para enviar o documento agora. Tente de novo.');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Gaveta
      titulo="Enviar convenção ou acordo coletivo"
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Cancelar
          </Button>
          <Button type="button" onClick={enviar} disabled={!!falta || salvando}>
            {salvando ? 'Enviando…' : 'Enviar documento'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className={`text-sm ${texto2}`}>O arquivo assinado, em PDF de até 5 MB. Ele vale para esta loja, dentro da vigência escolhida.</p>
        <Escolha
          id={`${ID}-tipo`}
          rotulo="O que é"
          valor={tipo}
          aoMudar={setTipo}
          opcoes={[
            { v: 'convencao', rotulo: 'Convenção coletiva' },
            { v: 'acordo', rotulo: 'Acordo coletivo' },
          ]}
        />
        <Escolha
          id={`${ID}-12x36`}
          rotulo="Permite a 12x36?"
          valor={permite}
          aoMudar={setPermite}
          opcoes={[
            { v: 'sim', rotulo: 'Sim, permite' },
            { v: 'nao', rotulo: 'Não permite' },
          ]}
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor={`${ID}-inicio`} className="text-sm font-semibold">
              Vale a partir de
            </label>
            <Input id={`${ID}-inicio`} type="date" value={inicio} onChange={(e) => setInicio(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor={`${ID}-fim`} className="text-sm font-semibold">
              Vale até (opcional)
            </label>
            <Input id={`${ID}-fim`} type="date" min={inicio || undefined} value={fim} onChange={(e) => setFim(e.target.value)} />
          </div>
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`${ID}-arquivo`} className="text-sm font-semibold">
            Arquivo em PDF
          </label>
          <input
            id={`${ID}-arquivo`}
            type="file"
            accept="application/pdf,.pdf"
            onChange={(e) => escolherArquivo(e.target.files?.[0] ?? null)}
            aria-invalid={problemaDoArquivo ? true : undefined}
            className="block w-full min-w-0 text-sm file:mr-3 file:min-h-11 file:rounded-md file:border file:border-input file:bg-card file:px-3 file:text-sm file:font-semibold"
          />
          {problemaDoArquivo && (
            <p className="text-sm font-semibold text-destructive" role="alert">
              {problemaDoArquivo}
            </p>
          )}
        </div>
        {(erro || (falta && !problemaDoArquivo)) && (
          <p className={erro ? 'text-sm font-semibold text-destructive' : `text-sm ${texto2}`} role={erro ? 'alert' : 'status'}>
            {erro || falta}
          </p>
        )}
      </div>
    </Gaveta>
  );
}

function DialogoExcluirAcordo({ acordo, aoFechar, aoExcluir }: { acordo: AcordoColetivo; aoFechar: () => void; aoExcluir: () => void }) {
  const [excluindo, setExcluindo] = useState(false);
  const excluir = async () => {
    setExcluindo(true);
    try {
      await apiContratacao.excluirAcordo(acordo.id);
      toast.success('Documento excluído.');
      aoExcluir();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não deu para excluir o documento agora. Tente de novo.');
      setExcluindo(false);
    }
  };
  return (
    <Dialogo
      alerta
      titulo="Excluir o documento?"
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" data-foco-inicial onClick={aoFechar}>
            Manter o documento
          </Button>
          <Button type="button" variant="destructive" onClick={excluir} disabled={excluindo}>
            {excluindo ? 'Excluindo…' : 'Excluir o documento'}
          </Button>
        </>
      }
    >
      <p className="break-words text-sm">
        {COM_ARTIGO[acordo.tipo]} (<b>{acordo.arquivoNome}</b>) sai da conferência das próximas vagas CLT
        {acordo.permite12x36 ? ': sem outro documento que permita, a 12x36 não é publicada' : ''}. A vaga já publicada não muda.
      </p>
    </Dialogo>
  );
}
