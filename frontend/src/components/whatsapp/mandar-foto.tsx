'use client';

import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import { ImageIcon, Paperclip } from 'lucide-react';
import { api } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import {
  ACEITA_DA_FOTO,
  DICA_DE_COLAR,
  FOTO_NAO_ABRIU,
  MAX_LEGENDA_DA_FOTO,
  QUALIDADE_DA_FOTO,
  avisoDaJanelaDaFoto,
  avisoDeNaoEFoto,
  fraseDoTamanho,
  medidaReduzida,
  motivoDoEnvioDaFoto,
  pareceFoto,
} from '@/lib/foto-para-mandar';

// MANDAR FOTO AO CLIENTE (Fase 2 do protótipo `mockups/regem-foto-na-conversa.html`, aba "Mandar foto", aprovado pelo dono em
// 11/12/2026 com as recomendadas): o 📎 ao lado do campo de escrever, em Delivery › WhatsApp e na conversa do caso no
// Atendimento. Escolher no computador, colar (Ctrl+V) ou arrastar → a prévia com a legenda → "Mandar foto". A foto vai reduzida
// a JPG de até 1600 px (FC-2); fora da janela de 24 h da API oficial, a prévia avisa e não deixa mandar (FC-3 — o servidor
// confere de novo); mandada, o robô fica calado como depois do texto (FC-4, no servidor). A recusa diz que nada saiu e deixa
// tentar de novo; a resposta que não veio diz para conferir na conversa antes de mandar de novo (a foto pode ter saído).

export type MandarFotoRef = {
  /** Abre a prévia com o arquivo colado ou arrastado para a conversa. */
  abrirCom: (arquivo: File) => void;
};

type FotoReduzida = { dataUrl: string; bytes: number; largura: number; altura: number };
type Etapa =
  | { tipo: 'lendo'; nome: string }
  | { tipo: 'naoserve'; nome: string; motivo: string }
  | { tipo: 'previa'; nome: string; foto: FotoReduzida }
  | { tipo: 'mandando'; nome: string; foto: FotoReduzida }
  | { tipo: 'recusou'; nome: string; foto: FotoReduzida; motivo: string }
  | { tipo: 'incerta'; nome: string; foto: FotoReduzida; motivo: string };

/** A foto do arquivo, reduzida a JPG (FC-2), com fundo branco (o PNG transparente não fica preto). */
async function reduzirFoto(arquivo: Blob): Promise<FotoReduzida> {
  const url = URL.createObjectURL(arquivo);
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((ok, falhou) => {
      img.onload = () => ok();
      img.onerror = () => falhou(new Error(FOTO_NAO_ABRIU));
      img.src = url;
    });
    if (!img.naturalWidth || !img.naturalHeight) throw new Error(FOTO_NAO_ABRIU);
    const { largura, altura } = medidaReduzida(img.naturalWidth, img.naturalHeight);
    const tela = document.createElement('canvas');
    tela.width = largura;
    tela.height = altura;
    const ctx = tela.getContext('2d');
    if (!ctx) throw new Error(FOTO_NAO_ABRIU);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, largura, altura);
    ctx.drawImage(img, 0, 0, largura, altura);
    const blob = await new Promise<Blob | null>((ok) => tela.toBlob(ok, 'image/jpeg', QUALIDADE_DA_FOTO));
    if (!blob) throw new Error(FOTO_NAO_ABRIU);
    const dataUrl = await new Promise<string>((ok, falhou) => {
      const leitor = new FileReader();
      leitor.onload = () => ok(String(leitor.result ?? ''));
      leitor.onerror = () => falhou(new Error(FOTO_NAO_ABRIU));
      leitor.readAsDataURL(blob);
    });
    return { dataUrl, bytes: blob.size, largura, altura };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** O primeiro arquivo de uma lista colada ou arrastada (o que tiver cara de foto primeiro). */
export function arquivoDaLista(lista: FileList | null | undefined): File | null {
  const arquivos = Array.from(lista ?? []);
  return arquivos.find((a) => pareceFoto(a)) ?? arquivos[0] ?? null;
}

/**
 * Colar (Ctrl+V) e arrastar a foto para a conversa: os eventos que abrem a prévia do 📎. Colar texto segue como sempre (só
 * o arquivo colado vira foto); arrastar só aceita arquivo.
 */
export function colarEArrastarFoto(ref: React.RefObject<MandarFotoRef | null>) {
  const temArquivo = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  return {
    onPaste: (e: React.ClipboardEvent) => {
      const a = arquivoDaLista(e.clipboardData?.files);
      if (!a) return;
      e.preventDefault();
      ref.current?.abrirCom(a);
    },
    onDragOver: (e: React.DragEvent) => {
      if (!temArquivo(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    },
    onDrop: (e: React.DragEvent) => {
      const a = arquivoDaLista(e.dataTransfer?.files);
      if (!a) return;
      e.preventDefault();
      ref.current?.abrirCom(a);
    },
  };
}

export const MandarFoto = forwardRef<
  MandarFotoRef,
  {
    /** O número da conversa (como o texto manda). */
    numero: string;
    /** Quem está na conversa, no título da prévia ("Mandar foto para Marina S."). */
    nome: string;
    /** A janela de 24 h da API oficial fechada (a mesma régua do aviso acima do campo — `foraDaJanela`). */
    foraDaJanela: boolean;
    /** Depois de mandar (e quando não deu para confirmar): reler a conversa. */
    aoMandar: () => void;
    /** O botão some quando não há o que mandar (sem conversa, desconectado). */
    desligado?: boolean;
    /** A medida do 📎, a mesma do campo ao lado (40 px em Delivery › WhatsApp, 44 px na conversa do caso). */
    medida?: 'h-10 w-10' | 'h-11 w-11';
    /** Dentro da barra única do caso (Atendimento): o 📎 sem borda, como os botões vizinhos, e o menu mais estreito (ele nasce depois do ⚡). */
    naBarra?: boolean;
    /** Antes de mandar (o caso que ninguém pegou é assumido). `false` = nada sai e a prévia fica como estava. */
    antesDeMandar?: () => Promise<boolean>;
  }
>(function MandarFoto({ numero, nome, foraDaJanela, aoMandar, desligado, medida = 'h-10 w-10', naBarra = false, antesDeMandar }, ref) {
  const [menu, setMenu] = useState(false);
  const [etapa, setEtapa] = useState<Etapa | null>(null);
  const [legenda, setLegenda] = useState('');
  const entrada = useRef<HTMLInputElement>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const caixa = useRef<HTMLDivElement>(null);
  const idBotao = useId();
  const idMenu = useId();
  const idLegenda = useId();
  // A leitura mais nova vence (V64): escolher outra foto no meio da redução descarta a anterior.
  const vez = useRef(0);

  async function abrir(arquivo: File) {
    setMenu(false);
    // O foco no 📎 antes de a prévia abrir: ao fechar, ele volta aqui (o item do menu já não existe).
    if (!document.activeElement || document.activeElement === document.body) botao.current?.focus();
    const minha = ++vez.current;
    const nomeDoArquivo = arquivo.name || 'foto';
    setLegenda('');
    if (!pareceFoto(arquivo)) {
      setEtapa({ tipo: 'naoserve', nome: nomeDoArquivo, motivo: avisoDeNaoEFoto(nomeDoArquivo) });
      return;
    }
    setEtapa({ tipo: 'lendo', nome: nomeDoArquivo });
    try {
      const foto = await reduzirFoto(arquivo);
      if (vez.current === minha) setEtapa({ tipo: 'previa', nome: nomeDoArquivo, foto });
    } catch {
      if (vez.current === minha) setEtapa({ tipo: 'naoserve', nome: nomeDoArquivo, motivo: FOTO_NAO_ABRIU });
    }
  }

  useImperativeHandle(ref, () => ({ abrirCom: (a: File) => void abrir(a) }));

  // O menu fecha com Esc (o foco volta ao 📎) e com o clique fora dele. O Esc é ouvido no `window`, antes do `document`
  // dos diálogos (`sobreposto.tsx`): dentro da gaveta do caso, o Esc fecha só o menu.
  useEffect(() => {
    if (!menu) return;
    const tecla = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setMenu(false);
        botao.current?.focus();
      }
    };
    const fora = (e: MouseEvent) => {
      if (!caixa.current?.contains(e.target as Node)) setMenu(false);
    };
    window.addEventListener('keydown', tecla, true);
    document.addEventListener('mousedown', fora);
    return () => {
      window.removeEventListener('keydown', tecla, true);
      document.removeEventListener('mousedown', fora);
    };
  }, [menu]);

  function fechar() {
    if (etapa?.tipo === 'mandando') return; // o envio já saiu daqui: a resposta decide o que fica
    vez.current++;
    setEtapa(null);
    setLegenda('');
  }

  async function mandar() {
    if (!etapa || !('foto' in etapa) || etapa.tipo === 'mandando' || foraDaJanela) return;
    const { foto, nome: nomeDoArquivo } = etapa;
    setEtapa({ tipo: 'mandando', nome: nomeDoArquivo, foto });
    if (antesDeMandar) {
      const pode = await antesDeMandar().catch((e: unknown) => {
        toast.error(e instanceof Error && e.message ? e.message : 'A foto não foi mandada. Tente de novo.');
        return false;
      });
      if (!pode) return setEtapa({ tipo: 'previa', nome: nomeDoArquivo, foto });
    }
    try {
      await api.whatsappEnviarFoto(numero, foto.dataUrl, legenda.trim() || undefined);
      setEtapa(null);
      setLegenda('');
      toast.success('Foto mandada.');
      aoMandar();
    } catch (e) {
      const m = motivoDoEnvioDaFoto(e);
      setEtapa({ tipo: m.incerta ? 'incerta' : 'recusou', nome: nomeDoArquivo, foto, motivo: m.texto });
      if (m.incerta) aoMandar(); // a conversa relida mostra se a foto saiu
    }
  }

  const foto = etapa && 'foto' in etapa ? etapa.foto : null;
  const mandando = etapa?.tipo === 'mandando';
  const podeMandar = !!foto && !mandando && !foraDaJanela;
  const rotulo = etapa?.tipo === 'recusou' ? 'Tentar de novo' : etapa?.tipo === 'incerta' ? 'Mandar de novo' : 'Mandar foto';

  if (desligado) return null;
  return (
    <div ref={caixa} className="relative shrink-0">
      <Button
        ref={botao}
        id={idBotao}
        type="button"
        variant={naBarra ? 'ghost' : 'outline'}
        size="icon"
        className={naBarra ? `${medida} text-secondary-foreground hover:text-foreground` : medida}
        aria-label="Mandar foto"
        title="Mandar foto"
        aria-haspopup="menu"
        aria-expanded={menu}
        aria-controls={menu ? idMenu : undefined}
        onClick={() => setMenu((m) => !m)}
      >
        <Paperclip className={naBarra ? 'h-5 w-5' : 'h-4 w-4'} aria-hidden="true" />
      </Button>
      {menu && (
        // O menu nasce no 📎 e cresce para a direita: na gaveta do caso a 320 px o 📎 fica a ~50 px da borda — a largura
        // "tela − 4rem" cabe (o roteiro `mandar-foto` mede nas 16 larguras).
        <div
          id={idMenu}
          role="menu"
          aria-labelledby={idBotao}
          className={`absolute bottom-full left-0 z-30 mb-2 rounded-lg border border-border bg-card p-1.5 shadow-lg ${
            naBarra ? 'w-[min(18rem,calc(100vw-6rem))]' : 'w-[min(18rem,calc(100vw-4rem))]'
          }`}
        >
          <button
            type="button"
            role="menuitem"
            autoFocus
            className="flex min-h-10 w-full items-center gap-2 rounded-md px-2.5 text-left text-sm font-semibold hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => {
              setMenu(false);
              entrada.current?.click();
            }}
          >
            <ImageIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
            Escolher foto no computador
          </button>
          <p className="px-2.5 pb-1 pt-1.5 text-xs text-secondary-foreground">{DICA_DE_COLAR}</p>
        </div>
      )}
      <input
        ref={entrada}
        type="file"
        accept={ACEITA_DA_FOTO}
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const a = e.target.files?.[0];
          e.target.value = ''; // a mesma foto escolhida de novo dispara outra vez
          if (a) void abrir(a);
        }}
      />

      {etapa && (
        <Dialogo
          titulo={`Mandar foto para ${nome}`}
          aoFechar={fechar}
          fecharNoFundo={false}
          voltarPara={idBotao}
          rodape={
            <>
              <Button type="button" variant="outline" onClick={fechar} disabled={mandando}>
                Cancelar
              </Button>
              <Button type="button" onClick={() => void mandar()} disabled={!podeMandar} data-foco-inicial>
                {mandando ? 'Mandando…' : rotulo}
              </Button>
            </>
          }
        >
          <div className="flex min-w-0 flex-col gap-3">
            {etapa.tipo === 'lendo' && <p className="text-sm text-secondary-foreground" role="status">Preparando a foto…</p>}
            {foto && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={foto.dataUrl}
                alt="A foto que vai para o cliente"
                className="mx-auto h-auto max-h-[min(40dvh,22rem)] w-auto max-w-full rounded-md object-contain"
              />
            )}
            {etapa.tipo === 'naoserve' && (
              <p role="alert" className="flex gap-2 rounded-md bg-destructive/10 px-3 py-2 text-sm text-foreground">
                <span aria-hidden="true">⚠</span>
                <span className="min-w-0 break-words">{etapa.motivo}</span>
              </p>
            )}
            {foto && (
              <>
                <div className="flex min-w-0 flex-col gap-1">
                  <label htmlFor={idLegenda} className="text-sm font-semibold">
                    Legenda (opcional)
                  </label>
                  <textarea
                    id={idLegenda}
                    value={legenda}
                    onChange={(e) => setLegenda(e.target.value)}
                    rows={2}
                    maxLength={MAX_LEGENDA_DA_FOTO}
                    disabled={mandando}
                    className="min-h-11 w-full min-w-0 resize-y rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </div>
                <p className="text-xs text-secondary-foreground">{fraseDoTamanho(foto.largura, foto.altura, foto.bytes)}</p>
              </>
            )}
            {foto && foraDaJanela && (
              <p role="alert" className="flex gap-2 rounded-md bg-warn/10 px-3 py-2 text-sm text-warn">
                <span aria-hidden="true">⏱</span>
                <span className="min-w-0 break-words">{avisoDaJanelaDaFoto(nome)}</span>
              </p>
            )}
            {(etapa.tipo === 'recusou' || etapa.tipo === 'incerta') && (
              <p role="alert" className="flex gap-2 rounded-md bg-destructive/10 px-3 py-2 text-sm text-foreground">
                <span aria-hidden="true">⚠</span>
                <span className="min-w-0 break-words">{etapa.motivo}</span>
              </p>
            )}
          </div>
        </Dialogo>
      )}
    </div>
  );
});
