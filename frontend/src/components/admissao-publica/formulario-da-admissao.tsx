'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '@/lib/api';
import { campoDoErro, mandarDados, type PaginaDoLink, type TipoDoDocumentoDaPessoa } from '@/lib/api-admissao-publica';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { CartaoDoPasso } from './campos';
import {
  TITULO_DO_PASSO,
  corpoDoEnvio,
  errosDoPasso,
  formularioVazio,
  passoDoCampo,
  passosDo,
  type Erros,
  type Formulario,
  type Passo,
} from './estado-do-formulario';
import { PassoDados } from './passo-dados';
import { PassoDocumento } from './passo-documento';
import { PassoPix } from './passo-pix';
import { PassoTermo } from './passo-termo';

// O FORMULÁRIO DO LINK SEGURO (protótipo, aba Admissão, linhas 2642–2729): "Passo N de 4" no intermitente, de 3 na CLT
// (sem a chave Pix). Voltar e Continuar; o "Continuar" confere o passo (a régua do servidor, `estado-do-formulario.ts`) e
// leva o foco ao primeiro campo com erro; depois da primeira tentativa, o erro some sozinho quando o campo fica certo. O
// "Mandar tudo para a loja" confere os passos de novo e manda tudo de uma vez — a recusa do servidor volta com o CAMPO, e
// a página vai ao passo dele. Os dados ficam só na memória da página: fechou, perdeu (nada guardado no aparelho).

const TITULO: Record<Passo, string> = {
  dados: 'Seus dados para o registro',
  documento: 'Documento com foto',
  pix: 'Sua chave Pix',
  termo: 'Termo de uso de imagem e voz',
};

type ErroDoServidor = { campo: string; texto: string };

/** O primeiro controle do bloco do campo (`data-campo`) — exato, senão o primeiro que começa pelo nome. */
function focarCampo(campo: string): boolean {
  if (typeof document === 'undefined') return false;
  const bloco =
    document.querySelector<HTMLElement>(`[data-campo="${CSS.escape(campo)}"]`) ??
    document.querySelector<HTMLElement>(`[data-campo^="${CSS.escape(campo)}"]`);
  if (!bloco) return false;
  const controle = bloco.querySelector<HTMLElement>('input:not([disabled]), select:not([disabled]), textarea, button');
  bloco.scrollIntoView({ block: 'center', behavior: 'smooth' });
  (controle ?? bloco).focus({ preventScroll: true });
  return true;
}

export function FormularioDaAdmissao({
  codigo,
  pagina,
  aoReler,
  aoEnviado,
}: {
  codigo: string;
  pagina: PaginaDoLink;
  /** Relê a página (depois de cada documento; e quando o servidor diz que venceu ou que os dados já chegaram). */
  aoReler: () => Promise<PaginaDoLink | null>;
  aoEnviado: (primeiroNome: string | null) => void;
}) {
  const passos = useMemo(() => passosDo(pagina.vinculo), [pagina.vinculo]);
  const [i, setI] = useState(0);
  const [f, setF] = useState<Formulario>(formularioVazio);
  const [tentou, setTentou] = useState<Passo[]>([]);
  const [doServidor, setDoServidor] = useState<ErroDoServidor | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [documentos, setDocumentos] = useState<TipoDoDocumentoDaPessoa[]>(pagina.documentosEnviados);
  const [frenteEmPdf, setFrenteEmPdf] = useState(pagina.frenteEmPdf);
  const [focar, setFocar] = useState<{ campo: string; vez: number; texto?: string } | null>(null);
  // O "hoje" da loja (V46): o formulário só aparece depois da leitura no navegador, nunca no primeiro desenho (V35).
  const [hoje] = useState(() => hojeNaLoja());
  const topo = useRef<HTMLDivElement>(null);

  const passo = passos[Math.min(i, passos.length - 1)];
  // Decidido ao abrir: a página relida depois de um documento não tira as perguntas do meio do preenchimento.
  const [pedeConducao] = useState(pagina.pedeConducao === true);
  const ctx = { hoje, documentos, frenteEmPdf, pedeConducao };

  const mudar = useCallback((p: Partial<Formulario>) => {
    setF((antes) => ({ ...antes, ...p }));
    setDoServidor(null);
    setAviso(null);
  }, []);

  // Os erros na tela: os da conferência (só depois da 1ª tentativa no passo, e atualizados a cada mudança) + o do servidor.
  const erros: Erros = {
    ...(tentou.includes(passo) ? errosDoPasso(passo, f, ctx) : {}),
    ...(doServidor && passoDoCampo(doServidor.campo) === passo ? { [doServidor.campo]: doServidor.texto } : {}),
  };

  // O foco vai ao campo com erro depois do desenho (o passo pode ter acabado de trocar). A recusa do servidor num campo que
  // a página não mostra fica no aviso de baixo — nunca uma recusa calada.
  useEffect(() => {
    if (!focar) return;
    if (!focarCampo(focar.campo) && focar.texto) setAviso(focar.texto);
  }, [focar]);

  const irPara = (n: number) => {
    setI(n);
    setAviso(null);
    topo.current?.scrollIntoView({ block: 'start' });
  };

  /** Confere o passo; com erro, marca a tentativa e leva o foco ao primeiro. */
  const conferir = (p: Passo): boolean => {
    const e = errosDoPasso(p, f, ctx);
    const primeiro = Object.keys(e)[0];
    if (!primeiro) return true;
    setTentou((t) => (t.includes(p) ? t : [...t, p]));
    setFocar({ campo: primeiro, vez: Date.now() });
    return false;
  };

  const continuar = () => {
    if (conferir(passo)) irPara(i + 1);
  };

  const mandarTudo = async () => {
    if (enviando) return;
    for (let n = 0; n < passos.length; n++) {
      if (!conferir(passos[n])) {
        if (n !== i) setI(n);
        return;
      }
    }
    setEnviando(true);
    setAviso(null);
    try {
      const r = await mandarDados(codigo, corpoDoEnvio(f, pagina.vinculo, pedeConducao));
      aoEnviado(r.primeiroNome);
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      const code = e instanceof ApiError ? e.code : undefined;
      const texto = e instanceof Error && e.message ? e.message : 'Não consegui mandar. Tente de novo.';
      if (code === 'LINK_VENCIDO' || code === 'DADOS_JA_ENVIADOS') {
        await aoReler();
        return;
      }
      const campo = code === 'CPF_JA_CADASTRADO' ? 'cpf' : status === 400 ? campoDoErro(e) : null;
      if (campo) {
        const destino = passos.indexOf(passoDoCampo(campo));
        setDoServidor({ campo, texto });
        if (destino >= 0 && destino !== i) setI(destino);
        setFocar({ campo, vez: Date.now(), texto });
      } else {
        setAviso(texto);
      }
    } finally {
      setEnviando(false);
    }
  };

  const aoEnviarDocumento = async (tipo: TipoDoDocumentoDaPessoa, ehPdf: boolean) => {
    // O que a resposta confirmou já vale; a releitura traz o que o servidor decidiu pelos bytes (a frente em PDF).
    setDocumentos((d) => (d.includes(tipo) ? d : [...d, tipo]));
    if (tipo === 'doc_frente') setFrenteEmPdf(ehPdf);
    setDoServidor(null);
    const p = await aoReler();
    if (p && p.situacao === 'aberto') {
      setDocumentos(p.documentosEnviados);
      setFrenteEmPdf(p.frenteEmPdf);
    }
  };

  const ultimo = i >= passos.length - 1;
  const idDoTitulo = `ad-passo-${passo}`;

  return (
    <div ref={topo} className="grid scroll-mt-4 gap-3" data-passo={passo}>
      <CartaoDoPasso id={idDoTitulo} rotulo={`Passo ${i + 1} de ${passos.length} · ${TITULO_DO_PASSO[passo]}`} titulo={TITULO[passo]}>
        {passo === 'dados' && <PassoDados f={f} mudar={mudar} erros={erros} hoje={hoje} pedeConducao={pedeConducao} />}
        {passo === 'documento' && (
          <PassoDocumento codigo={codigo} documentos={documentos} frenteEmPdf={frenteEmPdf} aoEnviar={aoEnviarDocumento} erros={erros} />
        )}
        {passo === 'pix' && <PassoPix f={f} mudar={mudar} erros={erros} />}
        {passo === 'termo' && <PassoTermo f={f} mudar={mudar} erros={erros} />}
      </CartaoDoPasso>

      {aviso && (
        <p className="break-words rounded-xl border border-destructive/50 bg-destructive/10 p-3 text-sm font-semibold" role="alert">
          {aviso}
        </p>
      )}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {i > 0 ? (
          <button
            type="button"
            className="min-h-12 rounded-lg border border-border bg-card px-4 font-semibold disabled:opacity-60"
            disabled={enviando}
            onClick={() => irPara(i - 1)}
          >
            Voltar
          </button>
        ) : (
          <span aria-hidden="true" className="hidden sm:block" />
        )}
        {ultimo ? (
          <button
            type="button"
            className="min-h-12 rounded-lg bg-primary px-4 font-semibold text-primary-foreground disabled:opacity-60"
            disabled={enviando}
            onClick={() => void mandarTudo()}
          >
            {enviando ? 'Mandando…' : 'Mandar tudo para a loja'}
          </button>
        ) : (
          <button type="button" className="min-h-12 rounded-lg bg-primary px-4 font-semibold text-primary-foreground" onClick={continuar}>
            Continuar
          </button>
        )}
      </div>
    </div>
  );
}
