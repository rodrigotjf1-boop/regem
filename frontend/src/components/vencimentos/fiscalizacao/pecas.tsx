'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { baixarAnexo } from '@/lib/anexo-do-servidor';
import { ApiError, handleApiError } from '@/lib/api';
import { apiFiscal, type Anexo } from '@/lib/api-fiscalizacao';
import { COMO_VEM_O_PRAZO, ehContado, maisDias, soNumeros, type ComoVemOPrazo, type OPrazoNaTela, PEDE_RELER } from '@/lib/fiscalizacao';
import { ACEITA_DA_FOTO, FOTO_NAO_ABRIU, pareceFoto } from '@/lib/foto-para-mandar';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Campo, CampoDoDia, ligado } from '@/components/dados-da-loja/pecas';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import type { PinAberto } from '@/components/financeiro/contas/pin';
import { ehPdf, novaFoto } from '../leitor/fotos';
import { abrirEmOutraAba } from '../pecas';

// As peças da fiscalização: o envio que trata cada resposta, uma foto só com a prévia, o prazo como está escrito no papel e as fotos guardadas.

export interface DaJanela {
  aoFechar: () => void;
  /** Algo mudou: a lista e a gaveta leem de novo. */
  aoMudar: () => void;
}

/** Não chegou a sair daqui: a foto não abriu, por exemplo. A frase vai inteira para a tela. */
export class NaoMandou extends Error {}

/** A resposta não chegou, ou o servidor caiu no meio: ninguém sabe se valeu. */
export const semResposta = (e: unknown): boolean => !(e instanceof ApiError) || e.status === 0 || (e.status >= 500 && (!e.code || e.code === 'INTERNAL_ERROR'));

/**
 * Manda a ação e trata cada resposta: deu certo, o papel já não está como a pessoa viu, ou a resposta não chegou. Todo toque daqui pode ser repetido: o servidor reconhece
 * o mesmo pedido e devolve o que já foi feito (V149). Por isso, sem resposta, a tela diz para tocar de novo (V142). `ficaSeMudou`: outra pessoa mexeu no meio, e o que esta
 * escreveu continua na janela, para o toque seguinte valer sobre o de agora. `p`: a ação pede o PIN de aprovação, que se apaga depois de cada envio.
 */
export function useEnvio({ aoFechar, aoMudar, ficaSeMudou = false }: DaJanela & { ficaSeMudou?: boolean }, p?: PinAberto) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const mandar = async <T,>(chamar: () => Promise<T>, feito: (r: T) => void) => {
    if (enviando) return;
    setEnviando(true);
    setErro('');
    p?.setAviso('');
    try {
      feito(await chamar());
    } catch (e) {
      if (p?.tratarErro(e)) return;
      if (ficaSeMudou && e instanceof ApiError && e.code === 'MUDOU') {
        setErro(handleApiError(e));
        return aoMudar();
      }
      if (e instanceof ApiError && e.code && PEDE_RELER.has(e.code)) {
        toast.error(handleApiError(e), 9000);
        aoMudar();
        aoFechar();
        return;
      }
      if (e instanceof NaoMandou) return setErro(e.message);
      setErro(semResposta(e) ? `Não tive resposta do Regem. Confira a internet e ${p ? 'digite o PIN' : 'toque'} de novo: o que já foi feito não se repete.` : handleApiError(e));
    } finally {
      p?.setPin('');
      setEnviando(false);
    }
  };
  return { enviando, erro, mandar };
}

/** Os erros só aparecem depois do primeiro toque em guardar, e o foco vai para o primeiro campo que falta: no celular, ele pode estar fora da tela. */
export function useTentativa<T extends HTMLElement>() {
  const caixa = useRef<T>(null);
  const [vez, setVez] = useState(0);
  useEffect(() => {
    if (vez) caixa.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-falta]')?.focus();
  }, [vez]);
  return { caixa, tentou: vez > 0, tentar: () => setVez((n) => n + 1) };
}

/** O recado no pé do formulário: há campo marcado, ou o que o servidor respondeu. O dos campos sai sozinho quando a pessoa acerta o último. */
export const recadoDoPe = (marcados: object, erro: string): string => (Object.keys(marcados).length ? 'Confira os campos marcados.' : erro);

/**
 * O botão tocado pode sair da tela com a leitura nova: sem isto, quem usa o teclado ou o leitor de tela voltaria ao começo da página. O foco perdido vai para `id`, sem
 * rolar. A função devolvida diz que a pessoa acabou de agir.
 */
export function useFocoDeVolta(id: string, leitura: unknown): () => void {
  const agiu = useRef(false);
  useEffect(() => {
    if (!agiu.current) return;
    agiu.current = false;
    if (!document.activeElement || document.activeElement === document.body) document.getElementById(id)?.focus({ preventScroll: true });
  }, [id, leitura]);
  return useCallback(() => {
    agiu.current = true;
  }, []);
}

/** A lei, com o endereço de onde ela foi lida. */
export const FonteDaLei = ({ lei, link }: { lei: string; link: string }) => (
  <a href={link} target="_blank" rel="noopener noreferrer" className="break-words text-xs font-semibold underline underline-offset-2">
    {lei}
  </a>
);

/** O alto da gaveta do papel: para lá volta o foco quando o botão que abriu a janela saiu com a ação. */
export const NO_ALTO = 'fiscal-caso';

// ── uma foto ─────────────────────────────────────────────────────────────────

/** O limite do servidor para uma foto ou um comprovante. */
const LIMITE_DA_FOTO = 5 * 1024 * 1024;
/** A foto vira um JPG menor; o PDF vai como está. */
export async function abrirAFoto(arquivo: File): Promise<{ arquivo: File; url: string | null }> {
  if (ehPdf(arquivo)) {
    if (arquivo.size > LIMITE_DA_FOTO) throw new Error('O PDF passa de 5 MB. Mande uma foto do papel.');
    return { arquivo, url: null };
  }
  if (!pareceFoto(arquivo)) throw new Error('Mande uma foto ou um PDF.');
  const foto = await novaFoto(arquivo);
  if (foto.arquivo.size <= LIMITE_DA_FOTO) return foto;
  URL.revokeObjectURL(foto.url);
  throw new Error('A foto ficou grande demais. Tire outra, um pouco mais longe.');
}

/** Uma foto só, com a prévia. A que a pessoa escolhe por último é a que vale. */
export function useUmaFoto() {
  const [foto, setFoto] = useState<{ arquivo: File; url: string | null } | null>(null);
  const [lendo, setLendo] = useState(false);
  const [erro, setErro] = useState('');
  const vez = useRef(0);
  const url = useRef<string | null>(null);
  const trocar = (nova: string | null) => {
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = nova;
  };
  useEffect(
    () => () => {
      vez.current += 1;
      if (url.current) URL.revokeObjectURL(url.current);
      url.current = null;
    },
    [],
  );
  const escolher = async (arquivo: File | null) => {
    const minha = ++vez.current;
    trocar(null);
    setFoto(null);
    setErro('');
    setLendo(!!arquivo);
    if (!arquivo) return;
    try {
      const nova = await abrirAFoto(arquivo);
      if (minha !== vez.current) return void (nova.url && URL.revokeObjectURL(nova.url));
      trocar(nova.url);
      setFoto(nova);
    } catch (e) {
      if (minha === vez.current) setErro((e instanceof Error && e.message) || FOTO_NAO_ABRIU);
    } finally {
      if (minha === vez.current) setLendo(false);
    }
  };
  return { arquivo: foto?.arquivo ?? null, url: foto?.url ?? null, lendo, erro, escolher, pronta: !lendo && !erro };
}
export type UmaFoto = ReturnType<typeof useUmaFoto>;

export function CampoDaFoto({ id, rotulo, dica = 'Foto ou PDF, até 5 MB.', falta, foto }: { id: string; rotulo: string; dica?: string; falta?: string; foto: UmaFoto }) {
  const erro = foto.erro || falta;
  return (
    <Campo id={id} rotulo={rotulo} dica={foto.lendo ? 'Um instante, estou abrindo o arquivo.' : dica} erro={erro}>
      <Input id={id} type="file" accept={`${ACEITA_DA_FOTO},application/pdf,.pdf`} onChange={(e) => void foto.escolher(e.target.files?.[0] ?? null)} {...ligado(id, { dica: true, erro })} />
      {foto.url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={foto.url} alt={`Prévia: ${rotulo.toLowerCase()}`} className="max-h-40 max-w-full rounded-md border border-border object-contain" />
      )}
    </Campo>
  );
}

/** As fotos guardadas, cada uma aberta em outra aba. */
export function AsFotos({ fotos }: { fotos: readonly { id: string; nome: string }[] }) {
  return (
    <div className="flex flex-wrap gap-2">
      {fotos.map((f) => (
        <Button key={f.id} type="button" variant="outline" size="sm" className={BOTAO_DO_PE} onClick={() => void verAFoto(f.id, f.nome)}>
          {f.nome}
        </Button>
      ))}
    </div>
  );
}
export const verAFoto = (id: string, nome: string) => abrirEmOutraAba(async () => (await apiFiscal.foto(id)).blob, nome);

// ── os arquivos da pasta ─────────────────────────────────────────────────────

/** Traz o arquivo e o entrega com o nome que o servidor deu. Devolve se deu certo. */
export async function baixarDaqui(buscar: () => Promise<Anexo>, falha: string): Promise<boolean> {
  try {
    const { blob, nome } = await buscar();
    baixarAnexo(blob, nome);
    return true;
  } catch (e) {
    toast.error(handleApiError(e, falha), 8000);
    return false;
  }
}
/** O navegador mostra o PDF e a foto; a planilha e os arquivos juntos baixam. A aba nasce no toque: aberta depois da leitura, seria janela que ninguém pediu. */
export async function abrirOuBaixar(buscar: () => Promise<Anexo>): Promise<void> {
  const aba = window.open('', '_blank');
  try {
    const { blob, nome } = await buscar();
    if (!aba || !/^(application\/pdf|image\/)/.test(blob.type)) {
      aba?.close();
      return baixarAnexo(blob, nome);
    }
    const url = URL.createObjectURL(blob);
    aba.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    aba?.close();
    toast.error(handleApiError(e, 'Não consegui abrir o arquivo agora. Tente de novo.'), 8000);
  }
}

// ── o prazo ──────────────────────────────────────────────────────────────────

const COMO_CONTA = { dias: 'Conto do dia seguinte ao que chegou.', dias_uteis: 'Conto sem sábado, domingo e feriado.', horas: 'Conto da hora em que chegou. Sem a hora, conto do começo do dia.' } as const;

/** O prazo, como está escrito. Vale o do papel: nada aqui é preenchido pela lei. */
export function CamposDoPrazo({
  id,
  prazo,
  aoMudar,
  erro,
  hoje,
  desde,
  semPrazo,
}: {
  id: string;
  prazo: OPrazoNaTela;
  aoMudar: (p: OPrazoNaTela) => void;
  erro: Partial<Record<keyof OPrazoNaTela, string>>;
  hoje: string;
  /** O dia de onde o prazo conta. */
  desde: string;
  /** O que acontece quando o papel não diz prazo. */
  semPrazo: string;
}) {
  const como = prazo.prazoComo;
  return (
    <>
      <Campo id={`${id}-como`} rotulo="Prazo escrito no papel" dica={como === 'sem' ? semPrazo : undefined} erro={erro.prazoComo}>
        <Select
          id={`${id}-como`}
          value={como}
          onChange={(e) => {
            const novo = e.target.value as ComoVemOPrazo | '';
            aoMudar({ prazoComo: novo, prazoQuantos: ehContado(novo) && ehContado(como) ? prazo.prazoQuantos : '', prazoAte: '' });
          }}
          {...ligado(`${id}-como`, { dica: como === 'sem', erro: erro.prazoComo })}
        >
          <option value="">Escolha</option>
          {COMO_VEM_O_PRAZO.map((o) => (
            <option key={o.v} value={o.v}>
              {o.rotulo}
            </option>
          ))}
        </Select>
      </Campo>
      {ehContado(como) && (
        <Campo id={`${id}-quantos`} rotulo={como === 'horas' ? 'Quantas horas' : 'Quantos dias'} dica={COMO_CONTA[como]} erro={erro.prazoQuantos}>
          <Input
            id={`${id}-quantos`}
            className="max-w-28"
            inputMode="numeric"
            autoComplete="off"
            maxLength={3}
            value={prazo.prazoQuantos}
            onChange={(e) => aoMudar({ ...prazo, prazoQuantos: soNumeros(e.target.value, 3) })}
            {...ligado(`${id}-quantos`, { dica: true, erro: erro.prazoQuantos })}
          />
        </Campo>
      )}
      {como === 'data' && (
        <CampoDoDia id={`${id}-ate`} rotulo="Até que dia" valor={prazo.prazoAte} aoMudar={(prazoAte) => aoMudar({ ...prazo, prazoAte })} de={desde || maisDias(hoje, -365)} ate={maisDias(hoje, 730)} erro={erro.prazoAte} />
      )}
    </>
  );
}
